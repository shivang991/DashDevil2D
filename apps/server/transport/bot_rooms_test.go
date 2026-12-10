package transport_test

import (
	"sync"
	"testing"
	"time"

	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
	appserver "github.com/shivang991/DashDevil2D/apps/server/server"
)

func TestGuestPracticeBotLobby(t *testing.T) {
	s, signedIn, roots := configuredServer(t, appserver.Config{
		RoomLimit: 1,
		CodeStart: func() (uint16, error) { return 42, nil },
	})
	guest := independentClient(signedIn)
	status, value, code := admitWithCode(t, s, guest, p.AdmissionRequest{Version: p.ProtocolVersion, Name: "Spoofed"}, origin, uint8(p.ModeRoadRage))
	if status != 201 || code != "" {
		t.Fatalf("guest creation returned %d, room code %q", status, code)
	}
	join := p.AdmissionRequest{Version: p.ProtocolVersion, Operation: p.AdmissionOperationJoin, Code: "0042"}
	if status, _ := admit(t, s, guest, join, origin); status != 401 {
		t.Fatalf("guest join returned %d", status)
	}
	if status, _ := admit(t, s, signedIn, join, origin); status != 404 {
		t.Fatalf("guest room join by code returned %d", status)
	}
	if status, _ := admit(t, s, signedIn, p.AdmissionRequest{Version: p.ProtocolVersion}, origin); status != 503 {
		t.Fatalf("guest room did not count against capacity: %d", status)
	}

	a := value.(p.Admission)
	socket, game := initializedPair(t, s, roots, a, true)
	roomSend(t, socket, a, 1, p.RoomState{}, uint8(p.RoomCommandCodeFocus), 1, 1)
	state := roomState(t, socket, func(r p.RoomState) bool { return r.Seats[a.Identity.Seat].Flags&p.SeatFlagsConnected != 0 })
	if state.Mode != p.ModeRoadRage || state.Seats[a.Identity.Seat].Name != "Guest" {
		t.Fatalf("guest room used incorrect identity or mode: %+v", state)
	}
	roomSend(t, socket, a, 2, state, uint8(p.RoomCommandCodeSummonBot), uint8(p.ModeRoadRage), 0)
	state = roomState(t, socket, func(r p.RoomState) bool { return r.Seats[1].Flags&p.SeatFlagsBot != 0 })
	bot := state.Seats[1]
	if bot.Name == "" || bot.Avatar == "" || bot.Flags&p.SeatFlagsConnectedReady != p.SeatFlagsConnectedReady {
		t.Fatalf("summoned bot not identified and ready: %+v", bot)
	}

	roomSend(t, socket, a, 3, state, uint8(p.RoomCommandCodeSelectMode), uint8(p.ModeDragRace), 0)
	state = roomState(t, socket, func(r p.RoomState) bool { return r.Mode == p.ModeDragRace })
	if state.Seats[1] != bot {
		t.Fatalf("mode switch changed bot: %+v", state.Seats[1])
	}
	socket.Close()
	game.CloseWithError(1, "disconnect")
	status, value, code = admitWithCode(t, s, guest, p.AdmissionRequest{Version: p.ProtocolVersion, Operation: p.AdmissionOperationResume, Credential: a.Credential}, origin)
	if status != 201 || code != "" {
		t.Fatalf("guest reconnection at capacity returned %d, code %q", status, code)
	}
	a = value.(p.Admission)
	socket, _ = initializedPair(t, s, roots, a, true)
	roomSend(t, socket, a, 1, p.RoomState{}, uint8(p.RoomCommandCodeFocus), 1, 1)
	state = roomState(t, socket, func(r p.RoomState) bool { return r.Seats[a.Identity.Seat].Flags&p.SeatFlagsConnected != 0 })
	if state.Seats[1] != bot {
		t.Fatalf("reconnection changed bot: %+v", state.Seats[1])
	}
	roomSend(t, socket, a, 2, state, uint8(p.RoomCommandCodeStart), uint8(p.ModeDragRace), 0)
	state = roomState(t, socket, func(r p.RoomState) bool { return r.Phase == p.RoomPhaseCountdown })
	if state.Racers[1].Bot != p.WireBooleanTrue || state.Racers[1].Name != bot.Name {
		t.Fatalf("round did not preserve bot identity: %+v", state.Racers)
	}
}

func TestSignedInSeatClaimsSerializeAndReserveOpponent(t *testing.T) {
	s, client, roots := configuredServer(t, appserver.Config{})
	_, value, code := admitWithCode(t, s, client, p.AdmissionRequest{Version: p.ProtocolVersion}, origin)
	a := value.(p.Admission)
	socket, _ := initializedPair(t, s, roots, a, true)
	roomSend(t, socket, a, 1, p.RoomState{}, uint8(p.RoomCommandCodeFocus), 1, 1)
	state := roomState(t, socket, func(r p.RoomState) bool { return r.Seats[0].Flags&p.SeatFlagsConnected != 0 })
	join := p.AdmissionRequest{Version: p.ProtocolVersion, Operation: p.AdmissionOperationJoin, Code: code}
	var wg sync.WaitGroup
	var joinStatus int
	var joinValue any
	wg.Add(1)
	go func() {
		defer wg.Done()
		joinStatus, joinValue = admit(t, s, client, join, origin)
	}()
	roomSend(t, socket, a, 2, state, uint8(p.RoomCommandCodeSummonBot), uint8(p.ModeDragRace), 0)
	reply := roomReply(t, socket, 2)
	wg.Wait()

	switch {
	case reply.Accepted == p.WireBooleanTrue && joinStatus == 409:
		roomSend(t, socket, a, 3, p.RoomState{}, uint8(p.RoomCommandCodeFocus), 1, 1)
		state = roomState(t, socket, func(r p.RoomState) bool { return r.Seats[1].Flags&p.SeatFlagsBot != 0 })
		roomSend(t, socket, a, 4, state, uint8(p.RoomCommandCodeRemoveBot), uint8(p.ModeDragRace), 0)
		roomState(t, socket, func(r p.RoomState) bool { return r.Seats[1].Session == 0 })
		joinStatus, joinValue = admit(t, s, client, join, origin)
	case reply.Accepted == p.WireBooleanFalse && joinStatus == 201:
	default:
		t.Fatalf("exactly one claim must succeed: bot accepted %d, join status %d", reply.Accepted, joinStatus)
	}
	if joinStatus != 201 {
		t.Fatalf("human could not join after bot removal: %d", joinStatus)
	}
	b := joinValue.(p.Admission)
	opponent, opponentGame := initializedPair(t, s, roots, b, true)
	roomState(t, socket, func(r p.RoomState) bool { return r.Seats[1].Flags&p.SeatFlagsConnected != 0 })
	opponent.Close()
	opponentGame.CloseWithError(1, "disconnect")
	state = roomState(t, socket, func(r p.RoomState) bool { return r.Seats[1].Flags&p.SeatFlagsReserved != 0 })
	roomSend(t, socket, a, 5, state, uint8(p.RoomCommandCodeSummonBot), uint8(p.ModeDragRace), 0)
	if roomReply(t, socket, 5).Accepted != p.WireBooleanFalse {
		t.Fatal("bot replaced a reserved human")
	}
}

func TestGuestCreationRateLimitDoesNotBlockRecovery(t *testing.T) {
	now, advance := lifecycleClock()
	s, client, _ := configuredServer(t, appserver.Config{Now: now})
	guest := independentClient(client)
	create := p.AdmissionRequest{Version: p.ProtocolVersion}
	_, first := admit(t, s, guest, create, origin)
	for i := 0; i < 11; i++ {
		if status, _ := admit(t, s, guest, create, origin); status != 201 {
			t.Fatalf("guest room %d failed before rate limit: %d", i, status)
		}
	}
	if status, _ := admit(t, s, guest, create, origin); status != 429 {
		t.Fatalf("guest room rate limit returned %d", status)
	}
	if status, _ := admit(t, s, guest, p.AdmissionRequest{Version: p.ProtocolVersion, Operation: p.AdmissionOperationResume, Credential: first.(p.Admission).Credential}, origin); status != 201 {
		t.Fatalf("rate-limited guest could not recover: %d", status)
	}
	advance(time.Minute)
	if status, _ := admit(t, s, guest, create, origin); status != 201 {
		t.Fatalf("guest creation rate limit did not reset: %d", status)
	}
}
