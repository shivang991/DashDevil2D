package transport_test

import (
	"testing"

	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
)

func TestGuestPracticeBotLobby(t *testing.T) {
	_, s, client := accountFixture(t)
	status, value, code := admitWithCode(t, s, client, p.AdmissionRequest{Version: p.ProtocolVersion, Name: "Spoofed"}, origin)
	if status != 201 || code != "" {
		t.Fatalf("guest creation returned %d, room code %q", status, code)
	}
	if status, _ := admit(t, s, client, p.AdmissionRequest{Version: p.ProtocolVersion, Operation: p.AdmissionOperationJoin, Code: "0000"}, origin); status != 401 {
		t.Fatalf("guest join returned %d", status)
	}
	_ = value
}
