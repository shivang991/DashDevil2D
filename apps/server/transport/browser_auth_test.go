package transport_test

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	ws "github.com/fasthttp/websocket"
	wt "github.com/quic-go/webtransport-go"
	"github.com/shivang991/DashDevil2D/apps/server/accounts"
	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
	appserver "github.com/shivang991/DashDevil2D/apps/server/server"
)

type browserAuthorization struct {
	callback, state, verifier string
}

func newBrowserAuthorization(callback string) browserAuthorization {
	return browserAuthorization{callback: callback, state: strings.Repeat("a", 43), verifier: strings.Repeat("b", 43)}
}

func (a browserAuthorization) values() url.Values {
	challenge := sha256.Sum256([]byte(a.verifier))
	return url.Values{"callback": {a.callback}, "state": {a.state}, "challenge": {base64.RawURLEncoding.EncodeToString(challenge[:])}}
}

func noRedirect(client *http.Client) *http.Client {
	navigate := *client
	navigate.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &navigate
}

func TestBrowserAuthorizationRequiresAnExactRegisteredCallback(t *testing.T) {
	_, s, c := accountFixture(t)
	for _, tc := range []struct {
		name, callback string
		want           int
	}{
		{"registered", origin + "/", http.StatusFound},
		{"other path", origin + "/wrong", http.StatusBadRequest},
		{"other origin", "https://other.example/", http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := newBrowserAuthorization(tc.callback)
			query := a.values()
			query.Set("prompt", "none")
			response, err := noRedirect(c).Get(s.URL() + "/api/auth/authorize?" + query.Encode())
			if err != nil {
				t.Fatal(err)
			}
			response.Body.Close()
			if response.StatusCode != tc.want {
				t.Fatalf("authorization status = %d, want %d", response.StatusCode, tc.want)
			}
			if tc.want == http.StatusFound {
				location, err := response.Location()
				if err != nil || location.Query().Get("state") != a.state || location.Query().Get("error") != "login_required" {
					t.Fatalf("authorization callback = %v, %v", location, err)
				}
			}
		})
	}
}

const secondOrigin = "https://games.other-site.example"
const secondCallback = secondOrigin + "/callback"

func browserFixture(t *testing.T, now func() time.Time) (*appserver.Server, *http.Client) {
	t.Helper()
	store, err := accounts.Open(filepath.Join(t.TempDir(), "browser.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	if err := store.Bootstrap("Browser_Admin", "browser test password"); err != nil {
		t.Fatal(err)
	}
	s, browser, _ := configuredServer(t, appserver.Config{
		Accounts: store,
		Frontends: map[string]string{
			origin:       origin + "/",
			secondOrigin: secondCallback,
		},
		AccessTokenLifetime: 5 * time.Second,
		Now:                 now,
	})
	browser.Jar, _ = cookiejar.New(nil)
	return s, browser
}

func TestBrowserAuthorizationCodeRequiresVerifierOriginAndFreshness(t *testing.T) {
	now, advance := lifecycleClock()
	s, browser := browserFixture(t, now)
	a := newBrowserAuthorization(origin + "/")
	response, body := submitSignIn(t, s, browser, a, "Browser_Admin", "browser test password")
	if response.StatusCode != http.StatusFound {
		t.Fatalf("hosted sign-in: %d %s", response.StatusCode, body)
	}
	code := callbackCode(t, response, a)
	for _, attempt := range []struct {
		from, callback, verifier string
		want                     int
	}{
		{"https://untrusted.example", a.callback, a.verifier, 403},
		{secondOrigin, a.callback, a.verifier, 400},
		{origin, secondCallback, a.verifier, 400},
		{origin, a.callback, strings.Repeat("c", 43), 400},
	} {
		status, _ := grantRequest(t, s, browser, "exchange", attempt.from, map[string]string{"code": code, "callback": attempt.callback, "verifier": attempt.verifier})
		if status != attempt.want {
			t.Fatalf("exchange status = %d, want %d for %+v", status, attempt.want, attempt)
		}
	}
	exchangeCode(t, s, browser, a, code, origin)
	status, _ := grantRequest(t, s, browser, "exchange", origin, map[string]string{"code": code, "callback": a.callback, "verifier": a.verifier})
	if status != 400 {
		t.Fatalf("code replay: %d", status)
	}
	query := a.values()
	query.Set("prompt", "none")
	response, _ = navigate(t, browser, s.URL()+"/api/auth/authorize?"+query.Encode())
	code = callbackCode(t, response, a)
	advance(2 * time.Minute)
	status, _ = grantRequest(t, s, browser, "exchange", origin, map[string]string{"code": code, "callback": a.callback, "verifier": a.verifier})
	if status != 400 {
		t.Fatalf("expired code: %d", status)
	}
}

func TestBrowserGrantsRenewIndependentlyAndRevokeAcrossFrontends(t *testing.T) {
	now, advance := lifecycleClock()
	s, first := browserFixture(t, now)
	second := independentClient(first)
	second.Jar = first.Jar
	device := independentClient(first)
	loginAccount(t, s, first, "Browser_Admin", "browser test password")
	browserRestore(t, s, second, newBrowserAuthorization(secondCallback), secondOrigin)
	loginAccount(t, s, device, "Browser_Admin", "browser test password")
	if status, _, _ := accountRequest(t, s, second, "GET", "/admin/users", "", secondOrigin); status != 200 {
		t.Fatalf("administration on second frontend: %d", status)
	}
	if status, _, _ := accountRequest(t, s, second, "GET", "", "", origin); status != 401 {
		t.Fatalf("bearer accepted from the wrong registered origin: %d", status)
	}
	if status, _, _ := accountRequest(t, s, noRedirect(first), "GET", "", "", origin); status != 401 {
		t.Fatalf("cookie authenticated an API request: %d", status)
	}
	req, _ := http.NewRequest("OPTIONS", s.URL()+"/api/account", nil)
	req.Header.Set("Origin", secondOrigin)
	req.Header.Set("Access-Control-Request-Headers", "authorization")
	req.Header.Set("Access-Control-Request-Method", "GET")
	preflight, err := first.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	preflight.Body.Close()
	if preflight.StatusCode != 204 || preflight.Header.Get("Access-Control-Allow-Origin") != secondOrigin || !strings.Contains(preflight.Header.Get("Access-Control-Allow-Headers"), "Authorization") {
		t.Fatalf("bearer preflight refused: %d %v", preflight.StatusCode, preflight.Header)
	}
	makeRoom := func(browser *http.Client, from string) p.Admission {
		t.Helper()
		status, value := admit(t, s, browser, p.AdmissionRequest{Version: p.ProtocolVersion}, from)
		if status != 201 {
			t.Fatalf("admission from %s: %d", from, status)
		}
		admission := value.(p.Admission)
		if admission.Origin != from {
			t.Fatalf("admission origin: %q", admission.Origin)
		}
		return admission
	}
	one, two := makeRoom(first, origin), makeRoom(second, secondOrigin)
	pending := makeRoom(second, secondOrigin)
	tlsConfig := first.Transport.(*http.Transport).TLSClientConfig
	room := "wss" + strings.TrimPrefix(s.URL(), "https") + "/room?ticket=" + base64.RawURLEncoding.EncodeToString(two.RoomTicket)
	wsDialer := ws.Dialer{TLSClientConfig: tlsConfig}
	socket, rejected, err := wsDialer.Dial(room, http.Header{"Origin": {origin}})
	if socket != nil {
		socket.Close()
	}
	if err == nil || rejected == nil || rejected.StatusCode != 403 {
		t.Fatalf("room ticket accepted on another approved origin: %v", err)
	}
	wtDialer := wt.Transport{TLSClientConfig: &tls.Config{RootCAs: tlsConfig.RootCAs}}
	t.Cleanup(func() { wtDialer.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	game := s.URL() + "/gameplay?ticket=" + base64.RawURLEncoding.EncodeToString(two.GameplayTicket)
	rejected, session, err := wtDialer.Dial(ctx, game, http.Header{"Origin": {origin}})
	if session != nil {
		session.CloseWithError(0, "test")
	}
	if err == nil || rejected == nil || rejected.StatusCode != 403 {
		t.Fatalf("gameplay ticket accepted on another approved origin: %v", err)
	}
	_, firstGame := initializedPair(t, s, tlsConfig.RootCAs, one, true)
	_, secondGame := initializedPair(t, s, tlsConfig.RootCAs, two, true)
	advance(5 * time.Second)
	if status, _, _ := accountRequest(t, s, first, "GET", "", "", origin); status != 401 {
		t.Fatalf("expired access token: %d", status)
	}
	select {
	case <-firstGame.Context().Done():
		t.Fatal("access expiry interrupted gameplay")
	default:
	}
	previousSecond, _ := testGrants.Load(second)
	// Both tabs renew after their shared browser's access tokens expired.
	done := make(chan int, 2)
	for _, tab := range []struct {
		client *http.Client
		from   string
	}{{first, origin}, {second, secondOrigin}} {
		go func() {
			status := 0
			defer func() { done <- status }()
			status = renewTestGrant(t, s, tab.client, tab.from)
		}()
	}
	for range 2 {
		if status := <-done; status != 200 {
			t.Errorf("tab renewal: %d", status)
		}
	}
	// Renewal credentials are one-use within each grant.
	status, _ := grantRequest(t, s, second, "refresh", secondOrigin, map[string]string{"refreshToken": previousSecond.(testGrant).RefreshToken})
	if status != 401 {
		t.Fatalf("previous refresh token replay: %d", status)
	}
	if status, _, _ := accountRequest(t, s, first, "POST", "/logout", `{}`, origin); status != 200 {
		t.Fatalf("logout: %d", status)
	}
	for _, game := range []*wt.Session{firstGame, secondGame} {
		select {
		case <-game.Context().Done():
		case <-time.After(time.Second):
			t.Fatal("revoked browser gameplay remained open")
		}
	}
	if status := renewTestGrant(t, s, second, secondOrigin); status != 401 {
		t.Fatalf("refresh survived logout on the other frontend: %d", status)
	}
	if status := renewTestGrant(t, s, device, origin); status != 200 {
		t.Fatalf("logout revoked an independent browser: %d", status)
	}
	endpoint := "wss" + strings.TrimPrefix(s.URL(), "https") + "/room?ticket=" + base64.RawURLEncoding.EncodeToString(pending.RoomTicket)
	socket, rejected, err = wsDialer.Dial(endpoint, http.Header{"Origin": {secondOrigin}})
	if socket != nil {
		socket.Close()
	}
	if err == nil || rejected == nil || rejected.StatusCode != 403 {
		t.Fatalf("pending browser room ticket survived logout: %v", err)
	}
}

func TestBrowserSessionSlidesOnlyWithActivity(t *testing.T) {
	for _, activity := range []string{"background", "uncompleted authorization", "visible visit", "top-level restoration"} {
		t.Run(activity, func(t *testing.T) {
			now, advance := lifecycleClock()
			s, browser := browserFixture(t, now)
			loginAccount(t, s, browser, "Browser_Admin", "browser test password")
			advance(29 * 24 * time.Hour)
			if status := renewTestGrant(t, s, browser, origin); status != 200 {
				t.Fatalf("refresh before inactivity deadline: %d", status)
			}
			if status, _, _ := accountRequest(t, s, browser, "POST", "/chat/sync", `{"client":"background","activity":"Playing"}`, origin); status != 200 {
				t.Fatalf("background heartbeat: %d", status)
			}
			if status, _, _ := accountRequest(t, s, browser, "GET", "", "", origin); status != 200 {
				t.Fatalf("background poll: %d", status)
			}
			if activity == "visible visit" {
				status, _ := grantRequest(t, s, browser, "activity", origin, map[string]string{})
				if status != 200 {
					t.Fatalf("visit: %d", status)
				}
			}
			if activity == "uncompleted authorization" {
				a := newBrowserAuthorization(secondCallback)
				query := a.values()
				query.Set("prompt", "none")
				response, _ := navigate(t, browser, s.URL()+"/api/auth/authorize?"+query.Encode())
				callbackCode(t, response, a)
			}
			if activity == "top-level restoration" {
				browserRestore(t, s, browser, newBrowserAuthorization(secondCallback), secondOrigin)
			}
			advance(2 * 24 * time.Hour)
			want, from := 200, origin
			if activity == "background" || activity == "uncompleted authorization" {
				want = 401
			}
			if activity == "top-level restoration" {
				from = secondOrigin
			}
			if status := renewTestGrant(t, s, browser, from); status != want {
				t.Fatalf("after 31 days, %s grant status = %d, want %d", activity, status, want)
			}
		})
	}
}

func TestAcceptedGameInputSlidesBrowserSession(t *testing.T) {
	f := activeLifecycle(t, `{"gameplay":{"obstacleWeight":0,"emptyWeight":1}}`)
	status, session, _ := accountRequest(t, f.server, f.client, "GET", "", "", origin)
	if status != 200 {
		t.Fatalf("pre-race session: %d", status)
	}
	before := session["expires"]
	sendRecord(t, f.inputs[0], p.Input{
		Identity: f.admissions[0].Identity,
		Round:    p.Round{RoundId: f.state.RoundId, InputGeneration: 2},
		Sequence: 1,
		Intent:   p.InputIntentPress,
		Control:  p.ControlNOS,
		HeldMask: p.HeldControlsNOS,
	})
	deadline := time.Now().Add(time.Second)
	for {
		status, session, _ = accountRequest(t, f.server, f.client, "GET", "", "", origin)
		if status != 200 {
			t.Fatalf("session while playing: %d", status)
		}
		if session["expires"] != before {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("accepted game input did not extend browser session")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if status := renewTestGrant(t, f.server, f.client, origin); status != 200 {
		t.Fatalf("renewal after play: %d", status)
	}
	f.advance(accounts.Lifetime - time.Second)
	if status := renewTestGrant(t, f.server, f.client, origin); status != 200 {
		t.Fatalf("play did not keep the browser signed in past its old deadline: %d", status)
	}
}

func TestPreparedPasswordChangeRequiresTheInitiatingBrowser(t *testing.T) {
	now, advance := lifecycleClock()
	s, first := browserFixture(t, now)
	other := independentClient(first)
	loginAccount(t, s, first, "Browser_Admin", "browser test password")
	loginAccount(t, s, other, "Browser_Admin", "browser test password")
	a := newBrowserAuthorization(origin + "/")
	prepare := func() string {
		t.Helper()
		values := map[string]string{"currentPassword": "browser test password", "password": "new browser test password"}
		for key, value := range a.values() {
			values[key] = value[0]
		}
		body, err := json.Marshal(values)
		if err != nil {
			t.Fatal(err)
		}
		req, _ := http.NewRequest("POST", s.URL()+"/api/account/password", strings.NewReader(string(body)))
		req.Header.Set("Origin", origin)
		req.Header.Set("Authorization", testAuthorization(first))
		req.Header.Set("Content-Type", "application/json")
		frontend := &http.Client{Transport: first.Transport, Timeout: first.Timeout}
		response, err := frontend.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		var result struct{ ContinueURL string }
		if err := json.NewDecoder(response.Body).Decode(&result); err != nil || response.StatusCode != 200 || result.ContinueURL == "" {
			t.Fatalf("prepare password change: status=%d decode=%v", response.StatusCode, err)
		}
		return s.URL() + result.ContinueURL
	}
	interrupted := prepare()
	advance(2 * time.Minute)
	expired, _ := navigate(t, first, interrupted)
	if expired.StatusCode != 400 {
		t.Fatalf("expired continuation: %d", expired.StatusCode)
	}
	for _, browser := range []*http.Client{first, other} {
		if status := renewTestGrant(t, s, browser, origin); status != 200 {
			t.Fatalf("interrupted password change revoked a browser: %d", status)
		}
	}
	next := prepare()
	rejected, _ := navigate(t, other, next)
	if rejected.StatusCode != 400 {
		t.Fatalf("different browser continued password change: %d", rejected.StatusCode)
	}
	completed, _ := navigate(t, first, next)
	exchangeCode(t, s, first, a, callbackCode(t, completed, a), origin)
	if status := renewTestGrant(t, s, other, origin); status != 401 {
		t.Fatalf("completed password change left other browser signed in: %d", status)
	}
	repeated, _ := navigate(t, first, next)
	exchangeCode(t, s, first, a, callbackCode(t, repeated, a), origin)
	if status, _, _ := accountRequest(t, s, first, "POST", "/logout", `{}`, origin); status != 200 {
		t.Fatalf("logout after password change: %d", status)
	}
	rejected, _ = navigate(t, first, next)
	location, err := rejected.Location()
	if err != nil || location.Query().Get("error") != "login_required" {
		t.Fatalf("continuation restored a revoked browser: %v, %v", location, err)
	}
}
