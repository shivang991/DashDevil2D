package transport_test

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/shivang991/DashDevil2D/apps/server/accounts"
	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
	appserver "github.com/shivang991/DashDevil2D/apps/server/server"
)

func challengeLobby(t *testing.T) (*appserver.Server, *http.Client, *http.Client, float64, p.Admission) {
	t.Helper()
	_, s, host := accountFixture(t)
	loginAccount(t, s, host, "Case_Admin", "a long password with spaces")
	_, _, _ = accountRequest(t, s, host, "POST", "/admin/users", `{"username":"Challenge_Driver","password":"123456"}`, origin)
	peer := independentClient(host)
	loginAccount(t, s, peer, "Challenge_Driver", "123456")
	accountRequest(t, s, peer, "POST", "/password", `{"currentPassword":"123456","password":"replacement password"}`, origin)
	_, people, _ := accountRequest(t, s, host, "GET", "/chat/search?q=Challenge_Driver", "", origin)
	peerID := people["users"].([]any)[0].(map[string]any)["id"]
	_, value, _ := admitWithCode(t, s, host, p.AdmissionRequest{Operation: p.AdmissionOperationCreate, Version: p.ProtocolVersion}, origin)
	admission := value.(p.Admission)
	initializedPair(t, s, host.Transport.(*http.Transport).TLSClientConfig.RootCAs, admission, true)
	return s, host, peer, peerID.(float64), admission
}

func TestChallengeConcurrentSends(t *testing.T) {
	for _, scenario := range []string{"same direction", "reciprocal", "same key"} {
		t.Run(scenario, func(t *testing.T) {
			s, host, peer, peerID, _ := challengeLobby(t)
			path := fmt.Sprintf("/chat/thread/%.0f", peerID)
			second, target, key := host, path, "second"
			if scenario == "reciprocal" {
				_, state, _ := accountRequest(t, s, host, "POST", "/chat/sync", `{"activity":"Active"}`, origin)
				second, target = peer, fmt.Sprintf("/chat/thread/%.0f", state["self"])
				_, value, _ := admitWithCode(t, s, peer, p.AdmissionRequest{Operation: p.AdmissionOperationCreate, Version: p.ProtocolVersion}, origin)
				initializedPair(t, s, host.Transport.(*http.Transport).TLSClientConfig.RootCAs, value.(p.Admission), true)
			} else if scenario == "same key" {
				key = "first"
			}
			type response struct {
				status int
				body   map[string]any
			}
			results := make(chan response, 2)
			send := func(c *http.Client, thread, key string) {
				var r response
				defer func() { results <- r }()
				r.status, r.body, _ = accountRequest(t, s, c, "POST", thread+"/challenge", fmt.Sprintf(`{"key":%q}`, key), origin)
			}
			go send(host, path, "first")
			go send(second, target, key)
			a, b := <-results, <-results
			if b.status == 200 {
				a, b = b, a
			}
			if a.status != 200 {
				t.Fatalf("missing winner: %v %v", a, b)
			}
			if scenario == "same key" {
				if b.status != 200 || b.body["id"] != a.body["id"] {
					t.Fatalf("replay: %v %v", a, b)
				}
			} else if b.status != 409 || b.body["error"] != "A challenge is already pending." {
				t.Fatalf("expected conflict: %v %v", a, b)
			}
			_, thread, _ := accountRequest(t, s, host, "GET", path, "", origin)
			if len(thread["messages"].([]any)) != 1 || len(thread["challenges"].([]any)) != 1 {
				t.Fatalf("thread: %v", thread)
			}
		})
	}
}

func TestChallengeDeliveredOfflineAndRequiresExplicitAcceptance(t *testing.T) {
	s, host, peer, peerID, admission := challengeLobby(t)
	status, invitation, _ := accountRequest(t, s, host, "POST", fmt.Sprintf("/chat/thread/%.0f/challenge", peerID), `{"roomID":0,"key":"challenge-one"}`, origin)
	if status != 200 {
		t.Fatalf("invite: %d %v", status, invitation)
	}
	_, state, _ := accountRequest(t, s, peer, "POST", "/chat/sync", `{"activity":"Active"}`, origin)
	if state["unread"] != float64(1) {
		t.Fatalf("offline delivery: %v", state)
	}
	sender := state["acquaintances"].([]any)[0].(map[string]any)["id"]
	_, thread, _ := accountRequest(t, s, peer, "GET", fmt.Sprintf("/chat/thread/%.0f", sender), "", origin)
	challenge := thread["challenges"].([]any)[0].(map[string]any)
	if challenge["status"] != "Pending" {
		t.Fatalf("invitation: %v", challenge)
	}
	_, delta, _ := accountRequest(t, s, peer, "GET", fmt.Sprintf("/chat/thread/%.0f?after=%.0f", sender, challenge["id"]), "", origin)
	if delta["pendingChallengeExpiresAt"] != challenge["expiresAt"] || len(delta["challenges"].([]any)) != 0 {
		t.Fatalf("pending outside page: %v", delta)
	}
	accountRequest(t, s, host, "POST", "/admin/users", `{"username":"Other_Driver","password":"123456"}`, origin)
	_, people, _ := accountRequest(t, s, host, "GET", "/chat/search?q=Other_Driver", "", origin)
	otherID := people["users"].([]any)[0].(map[string]any)["id"]
	if code, body, _ := accountRequest(t, s, host, "POST", fmt.Sprintf("/chat/thread/%.0f/challenge", otherID), `{"key":"other-driver"}`, origin); code != 200 {
		t.Fatalf("independent conversation: %d %v", code, body)
	}
	// Merely receiving/reading the invitation leaves the recipient outside the room.
	_, state, _ = accountRequest(t, s, peer, "POST", "/chat/sync", `{"activity":"Active"}`, origin)
	if state["pinned"] != nil {
		t.Fatal("invitation auto-joined recipient")
	}
	status, accepted := acceptChallenge(t, s, peer, int64(challenge["id"].(float64)))
	if status != 201 {
		t.Fatalf("accept: %d %v", status, accepted)
	}
	guestAdmission := accepted.(p.Admission)
	if guestAdmission.Identity.RoomId != admission.Identity.RoomId {
		t.Fatal("accepted wrong room")
	}
	initializedPair(t, s, host.Transport.(*http.Transport).TLSClientConfig.RootCAs, guestAdmission, true)
	status, retry, _ := accountRequest(t, s, host, "POST", fmt.Sprintf("/chat/thread/%.0f/challenge", peerID), `{"roomID":0,"key":"challenge-one"}`, origin)
	if status != 200 || retry["id"] != invitation["id"] {
		t.Fatalf("retry after acceptance: %d %v", status, retry)
	}
	_, updates, _ := accountRequest(t, s, host, "GET", fmt.Sprintf("/chat/thread/%.0f?after=%.0f&watch=%.0f", peerID, invitation["id"], invitation["id"]), "", origin)
	if updates["pendingChallengeExpiresAt"] != float64(0) || len(updates["messages"].([]any)) != 0 || updates["challenges"].([]any)[0].(map[string]any)["status"] != "Accepted" {
		t.Fatalf("terminal update: %v", updates)
	}
	challengeAgain(t, s, host, peerID)
}

func challengeAgain(t *testing.T, s *appserver.Server, host *http.Client, peerID float64) {
	t.Helper()
	_, value, _ := admitWithCode(t, s, host, p.AdmissionRequest{Operation: p.AdmissionOperationCreate, Version: p.ProtocolVersion}, origin)
	a := value.(p.Admission)
	initializedPair(t, s, host.Transport.(*http.Transport).TLSClientConfig.RootCAs, a, true)
	status, body, _ := accountRequest(t, s, host, "POST", fmt.Sprintf("/chat/thread/%.0f/challenge", peerID), fmt.Sprintf(`{"key":"new-challenge","roomID":%d}`, a.Identity.RoomId), origin)
	if status != 200 {
		t.Fatalf("new challenge: %d %v", status, body)
	}
}

func acceptChallenge(t *testing.T, s *appserver.Server, c *http.Client, id int64) (int, any) {
	t.Helper()
	wire, err := p.EncodeMessage(p.AdmissionRequest{Version: p.ProtocolVersion, Operation: p.AdmissionOperationJoin}, 65536)
	if err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest("POST", fmt.Sprintf("%s/admission?challenge=%d", s.URL(), id), bytes.NewReader(wire))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Origin", origin)
	req.Header.Set("Authorization", testAuthorization(c))
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	value, err := p.DecodeMessage(body, 65536)
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, value
}

func TestChallengeAdmissionEligibility(t *testing.T) {
	for _, scenario := range []string{"expired", "full", "bot summoned and removed", "closed", "another room", "concurrent acceptance", "accept versus join", "unauthorized", "playing"} {
		t.Run(scenario, func(t *testing.T) {
			now, advance := lifecycleClock()
			store, err := accounts.Open(filepath.Join(t.TempDir(), "challenges.sqlite"))
			if err != nil {
				t.Fatal(err)
			}
			defer store.Close()
			if err = store.Bootstrap("Challenge_Admin", "original password"); err != nil {
				t.Fatal(err)
			}
			s, host, roots := configuredServer(t, appserver.Config{Accounts: store, Now: now})
			host.Jar, _ = cookiejar.New(nil)
			loginAccount(t, s, host, "Challenge_Admin", "original password")
			_, _, _ = accountRequest(t, s, host, "POST", "/admin/users", `{"username":"Challenge_Guest","password":"123456"}`, origin)
			peer := independentClient(host)
			loginAccount(t, s, peer, "Challenge_Guest", "123456")
			accountRequest(t, s, peer, "POST", "/password", `{"currentPassword":"123456","password":"replacement password"}`, origin)
			_, people, _ := accountRequest(t, s, host, "GET", "/chat/search?q=Challenge_Guest", "", origin)
			peerID := people["users"].([]any)[0].(map[string]any)["id"]
			_, value, code := admitWithCode(t, s, host, p.AdmissionRequest{Operation: p.AdmissionOperationCreate, Version: p.ProtocolVersion}, origin)
			a := value.(p.Admission)
			socket, _ := initializedPair(t, s, roots, a, true)
			status, message, _ := accountRequest(t, s, host, "POST", fmt.Sprintf("/chat/thread/%.0f/challenge", peerID), fmt.Sprintf(`{"roomID":%d,"key":"test-invite"}`, a.Identity.RoomId), origin)
			if status != 200 {
				t.Fatalf("invite %d %v", status, message)
			}
			id := int64(message["id"].(float64))
			expected := "Unavailable"
			switch scenario {
			case "expired":
				advance(5*time.Minute - time.Millisecond)
				if status, body, _ := accountRequest(t, s, host, "POST", fmt.Sprintf("/chat/thread/%.0f/challenge", peerID), `{"key":"just-before-expiry"}`, origin); status != 409 || body["error"] != "A challenge is already pending." {
					t.Fatalf("before expiry: %d %v", status, body)
				}
				advance(time.Millisecond)
				for _, browser := range []*http.Client{host, peer} {
					if status := renewTestGrant(t, s, browser, origin); status != 200 {
						t.Fatalf("renew throughout challenge lifetime: %d", status)
					}
				}
				expected = "Expired"
			case "full":
				admit(t, s, host, p.AdmissionRequest{Operation: p.AdmissionOperationJoin, Version: p.ProtocolVersion, Code: code}, origin)
			case "bot summoned and removed":
				roomSend(t, socket, a, 1, p.RoomState{}, uint8(p.RoomCommandCodeFocus), uint8(p.ModeDragRace), 1)
				state := roomState(t, socket, func(r p.RoomState) bool { return r.Seats[0].Flags&p.SeatFlagsConnected != 0 })
				roomSend(t, socket, a, 2, state, uint8(p.RoomCommandCodeSummonBot), uint8(p.ModeDragRace), 0)
				state = roomState(t, socket, func(r p.RoomState) bool { return r.Seats[1].Flags&p.SeatFlagsBot != 0 })
				if status, _ := acceptChallenge(t, s, peer, id); status != 409 {
					t.Fatalf("challenge accepted with a bot seated: %d", status)
				}
				roomSend(t, socket, a, 3, state, uint8(p.RoomCommandCodeRemoveBot), uint8(p.ModeDragRace), 0)
				roomState(t, socket, func(r p.RoomState) bool { return r.Seats[1].Session == 0 })
			case "closed":
				roomSend(t, socket, a, 1, p.RoomState{}, 3, 1, 0)
				socket.SetReadDeadline(time.Now().Add(time.Second))
				for {
					if _, _, err := socket.ReadMessage(); err != nil {
						break
					}
				}
			case "another room":
				admit(t, s, peer, p.AdmissionRequest{Operation: p.AdmissionOperationCreate, Version: p.ProtocolVersion}, origin)
				expected = "Pending"
			case "playing":
				_, v, otherCode := admitWithCode(t, s, peer, p.AdmissionRequest{Operation: p.AdmissionOperationCreate, Version: p.ProtocolVersion}, origin)
				b := v.(p.Admission)
				guestSocket, _ := initializedPair(t, s, roots, b, true)
				_, v = admit(t, s, host, p.AdmissionRequest{Operation: p.AdmissionOperationJoin, Version: p.ProtocolVersion, Code: otherCode}, origin)
				c := v.(p.Admission)
				opponent, _ := initializedPair(t, s, roots, c, true)
				state := roomState(t, guestSocket, func(r p.RoomState) bool { return r.Seats[1].Flags&1 != 0 })
				roomSend(t, guestSocket, b, 1, state, 1, 1, 1)
				state = roomState(t, opponent, func(r p.RoomState) bool { return r.Seats[0].Flags&2 != 0 })
				roomSend(t, opponent, c, 1, state, 1, 1, 1)
				state = roomState(t, guestSocket, func(r p.RoomState) bool { return r.Seats[1].Flags&2 != 0 })
				roomSend(t, guestSocket, b, 2, state, 2, 1, 0)
				roomState(t, guestSocket, func(r p.RoomState) bool { return r.Phase == p.RoomPhaseCountdown })
				expected = "Pending"
			case "unauthorized":
				if status, _ := acceptChallenge(t, s, host, id); status != 404 {
					t.Fatalf("sender accepted %d", status)
				}
				if status, _ := acceptChallenge(t, s, independentClient(host), id); status != 401 {
					t.Fatalf("guest accepted %d", status)
				}
				return
			case "concurrent acceptance", "accept versus join":
				results := make(chan int, 2)
				go func() { status, _ := acceptChallenge(t, s, peer, id); results <- status }()
				go func() {
					if scenario == "accept versus join" {
						status, _ := admit(t, s, host, p.AdmissionRequest{Operation: p.AdmissionOperationJoin, Version: p.ProtocolVersion, Code: code}, origin)
						results <- status
					} else {
						status, _ := acceptChallenge(t, s, peer, id)
						results <- status
					}
				}()
				first, second := <-results, <-results
				if (first == 201) == (second == 201) {
					t.Fatalf("race winners: %d %d", first, second)
				}
				return
			}
			status, result := acceptChallenge(t, s, peer, id)
			if status != 409 {
				t.Fatalf("accepted %s: %d %v", scenario, status, result)
			}
			if scenario == "playing" && !strings.Contains(result.(p.ProtocolError).Detail, "Finish your game") {
				t.Fatalf("gameplay rejection: %v", result)
			}
			_, thread, _ := accountRequest(t, s, host, "GET", fmt.Sprintf("/chat/thread/%.0f", peerID), "", origin)
			invitation := thread["challenges"].([]any)[0].(map[string]any)
			if thread["serverNow"] != float64(now().UnixMilli()) || invitation["status"] != expected {
				t.Fatalf("offline status: %v", invitation)
			}
			if scenario == "expired" || scenario == "closed" {
				challengeAgain(t, s, host, peerID.(float64))
			}
		})
	}
}
