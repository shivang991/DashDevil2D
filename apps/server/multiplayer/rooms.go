package multiplayer

import (
	"errors"
	"time"

	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
	"github.com/shivang991/DashDevil2D/apps/server/simulation"
)

// Called only under the room owner mutex. Countdown never calls AdvanceTo.
func (s *Server) prepareRoundLocked(r *room) error {
	var ids [2]p.Identity
	for i, seat := range r.seats {
		ids[i] = p.Identity{RoomId: r.id, SeatSession: 1, PairGeneration: 1, Seat: p.SeatIndex(i)}
		if seat != nil {
			ids[i].SeatSession = seat.session
			ids[i].PairGeneration = seat.generation
		}
	}
	engine, err := simulation.New(r.settings, r.seed, ids, r.roundID)
	if err != nil {
		return err
	}
	for i, seat := range r.seats {
		if seat != nil {
			limits := r.settings.Context(r.seed).Connection
			if seat.connection != nil {
				limits = seat.connection.connectionLimits()
			}
			engine.ResetSeat(ids[i], seat.inputGeneration, 0, limits)
		}
	}
	r.engine = engine
	r.history = nil
	r.outcome = nil
	r.primed = [2]bool{}
	r.inputs = [2]map[uint32]p.Input{}
	state, err := engine.Coverage()
	if err != nil {
		return err
	}
	context := r.settings.Context(r.seed)
	context.StartUs = r.startUs
	b := p.Baseline{Round: p.Round{RoundId: r.roundID, InputGeneration: r.roundID}, Epoch: 1, Context: context, Cars: state.Cars}
	for i := range b.Cars {
		b.Cars[i].InputGeneration = 1
		if r.seats[i] != nil {
			b.Cars[i].InputGeneration = r.seats[i].inputGeneration
		}
	}
	b.Generator, b.Windows = raceCoverage(b, state)
	r.zero = &b
	return nil
}
func (s *Server) cancelCountdownLocked(r *room) {
	if r.phase != p.RoomPhaseCountdown {
		return
	}
	r.phase = p.RoomPhaseLobby
	s.refreshRoomIdentityLocked(r)
	s.cleanupAvatarsLocked()
	r.startUs = 0
	r.zero = nil
	r.revision++
	for _, seat := range r.seats {
		if seat != nil && !seat.bot {
			seat.ready = false
			seat.installedRound = 0
		}
	}
}
func (s *Server) advanceCountdownsLocked() []*room {
	var changed []*room
	for _, r := range s.rooms {
		if r.phase != p.RoomPhaseCountdown || s.nowUs() < r.startUs {
			continue
		}
		valid := true
		for _, seat := range r.seats {
			if seat == nil || !seat.connected || (!seat.bot && seat.installedRound != r.roundID) {
				valid = false
			}
		}
		if valid {
			r.phase = p.RoomPhaseActive
			s.startHistoryLocked(r)
			r.revision++
		} else {
			s.cancelCountdownLocked(r)
		}
		changed = append(changed, r)
	}
	return changed
}
func (connection *connection) roomBaseline() (p.Baseline, error) {
	s := connection.server
	deadline := time.NewTimer(time.Second)
	defer deadline.Stop()
	waiting := false
	for {
		s.mu.Lock()
		r := connection.seat.room
		if r.engine == nil || !r.engine.PendingGroup() {
			defer s.mu.Unlock()
			return connection.roomBaselineLocked()
		}
		if !waiting {
			s.config.Logger.Info("baseline_waiting_group", "room", r.id, "seat", connection.identity.Seat)
			waiting = true
		}
		s.mu.Unlock()
		select {
		case <-connection.done:
			return p.Baseline{}, errors.New("connection closed while waiting for committed baseline")
		case <-deadline.C:
			return p.Baseline{}, errors.New("committed baseline capture timed out")
		case <-time.After(time.Millisecond):
		}
	}
}
func (connection *connection) roomBaselineLocked() (p.Baseline, error) {
	s := connection.server
	r := connection.seat.room
	if connection.seat.connection != connection || r.seats[connection.identity.Seat] != connection.seat || !connection.seat.leaving.IsZero() || !connection.seat.accountLive(s.nowTime()) {
		return p.Baseline{}, errors.New("superseded room seat")
	}
	if r.zero == nil || r.zero.Context.Mode != r.mode {
		if err := s.prepareRoundLocked(r); err != nil {
			return p.Baseline{}, err
		}
	}
	b := cloneBaseline(*r.zero)
	b.Context.Connection = connection.connectionLimits()
	if r.engine != nil {
		state, err := r.engine.Coverage()
		if err != nil {
			return p.Baseline{}, err
		}
		b.Generator, b.Windows = raceCoverage(b, state)
	}
	b.Identity = connection.identity
	for i, seat := range r.seats {
		if seat != nil {
			b.Cars[i].InputGeneration = seat.inputGeneration
		}
	}
	b.Round.InputGeneration = b.Cars[connection.identity.Seat].InputGeneration
	return b, p.ValidateBaseline(b, b.Context)
}

// Room timers use the immutable configuration captured for the selected mode.
func roomDuration(r *room, key string) time.Duration {
	return time.Duration(r.settings.Value("room", key) * float64(time.Second))
}

// The room owner resolves one earliest departure group, after gameplay at that
// instant. Explicit leaves stay queued for the rest of their clock instant so
// two same-time commands cannot choose a winner by arrival/seat iteration order.
func departureAt(participant *seat) time.Time {
	if participant == nil {
		return time.Time{}
	}
	if !participant.leaving.IsZero() && (participant.deadline.IsZero() || participant.leaving.Before(participant.deadline)) {
		return participant.leaving
	}
	return participant.deadline
}
func earliestDeparture(r *room) time.Time {
	var earliest time.Time
	for _, participant := range r.seats {
		at := departureAt(participant)
		if !at.IsZero() && (earliest.IsZero() || at.Before(earliest)) {
			earliest = at
		}
	}
	return earliest
}
func (s *Server) resolveDeparturesLocked(r *room, now time.Time) bool {
	if r.phase != p.RoomPhaseActive || r.historyStarting {
		return false
	}
	at := earliestDeparture(r)
	if at.IsZero() || !now.After(at) {
		return false
	}
	survivors := -1
	reason := p.OutcomeReasonGraceExpiry
	for i, participant := range r.seats {
		if participant == nil {
			continue
		}
		if !participant.leaving.IsZero() && participant.leaving.Equal(at) {
			reason = p.OutcomeReasonExplicitLeave
		}
		cutoff := departureAt(participant)
		if participant.connected && (cutoff.IsZero() || cutoff.After(at)) {
			survivors = i
		}
	}
	result := p.OutcomeResultAbandoned
	if survivors >= 0 {
		result = p.OutcomeResult(survivors)
	} else {
		reason = p.OutcomeReasonBothDisconnected
	}
	s.finalizeLifecycleLocked(r, result, reason, uint64(max(0, at.Sub(s.start).Microseconds())))
	return true
}
func (s *Server) removeSeatLocked(r *room, index p.SeatIndex) {
	participant := r.seats[index]
	if participant == nil {
		return
	}
	delete(s.credentials, token(participant.credential))
	r.seats[index] = nil
	if !participant.bot && r.seats[1-index] != nil && r.seats[1-index].bot {
		r.seats[1-index] = nil
	}
	r.invitationEpoch++
	s.cleanupAvatarsLocked()
	s.cancelCountdownLocked(r)
	if r.phase == p.RoomPhaseEnded && r.seats[1-index] != nil && r.seats[1-index].returned {
		r.phase = p.RoomPhaseLobby
		s.refreshRoomIdentityLocked(r)
		s.cleanupAvatarsLocked()
	}
	for _, other := range r.seats {
		if other != nil && !other.bot {
			other.ready = false
		}
	}
}
