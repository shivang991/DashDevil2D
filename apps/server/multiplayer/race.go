package multiplayer

import (
	"fmt"
	"math"
	"time"

	"github.com/shivang991/DashDevil2D/apps/server/accounts"
	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
	"github.com/shivang991/DashDevil2D/apps/server/simulation"
)

type raceRecord struct {
	authority uint32
	value     any
}

func cloneBaseline(b p.Baseline) p.Baseline {
	b.Windows = append([]p.Window(nil), b.Windows...)
	for i := range b.Windows {
		b.Windows[i].Objects = append([]p.ObjectState{}, b.Windows[i].Objects...)
	}
	return b
}
func (s *Server) finalizeRaceLocked(r *room, result p.OutcomeResult, reason p.OutcomeReason, tick uint32, timeUs uint64) {
	if r.outcome != nil || r.phase != p.RoomPhaseActive {
		return
	}
	b := r.zero
	outcome := p.Outcome{RoundId: r.roundID, OutcomeId: 1, Tick: tick, TimeUs: timeUs, Result: result, Reason: reason, Progress: b.Progress}
	for seat, car := range b.Cars {
		outcome.Cars[seat] = p.FinalCar{Progress: car.Progress, Lateral: car.Lateral, Hp: car.Hp, Score: car.Score}
	}
	for i, seat := range r.seats {
		if seat != nil {
			r.outcomeSessions[i] = seat.session
		}
	}
	r.idle = s.nowTime().Add(time.Duration(r.settings.Value("room", "idleExpiry") * float64(time.Second)))
	s.finishHistoryLocked(r, outcome)
	r.outcome = &outcome
	s.recordChatRoundLocked(r)
	r.phase = p.RoomPhaseEnded
	r.revision++
	s.config.Logger.Info("race_finalized", "room", r.id, "round", r.roundID, "time_us", timeUs, "server_us", s.nowUs(), "result", result, "reason", reason)
}

// A lifecycle terminal instant cannot overtake gameplay in an unfinished group.
// StopAt resolves the exact partial interval without advancing past the cutoff.
func (s *Server) finalizeLifecycleLocked(r *room, result p.OutcomeResult, reason p.OutcomeReason, cutoffUs uint64) {
	if r.phase != p.RoomPhaseActive || r.outcome != nil || r.historyStarting {
		return
	}
	if r.engine != nil {
		elapsed := uint64(0)
		if cutoffUs > r.startUs {
			elapsed = cutoffUs - r.startUs
		}
		events, err := r.engine.StopAt(float64(elapsed) / 1e6)
		if err != nil {
			s.finalizeRaceLocked(r, p.OutcomeResultAbandoned, p.OutcomeReasonServerLag, r.zero.Tick, r.zero.TimeUs)
			return
		}
		lag := false
		halted := false
		for _, event := range events {
			if event.Type == "abandoned" {
				lag = true
			}
			if event.Type == "maintenance" {
				halted = true
			}
			s.recordRaceLocked(r, event)
		}
		state := r.engine.Snapshot()
		r.zero.Cars = state.Cars
		r.zero.Contact = state.Contact
		r.zero.Tick = state.Tick
		r.zero.TimeUs = state.TimeUs
		if state.Finish != nil {
			s.finalizeRaceLocked(r, state.Finish.Result, state.Finish.Reason, state.Finish.Tick, state.Finish.TimeUs)
			return
		}
		if lag || state.Abandoned && !halted {
			result = p.OutcomeResultAbandoned
			reason = p.OutcomeReasonServerLag
		}
	}
	if r.engine == nil {
		r.zero.TimeUs = cutoffUs - min(cutoffUs, r.startUs)
	}
	s.finalizeRaceLocked(r, result, reason, r.zero.Tick, r.zero.TimeUs)
}

// One room owner advances both cars. Per-connection loops only drain records.
func (s *Server) advanceRacesLocked() []*room {
	var changed []*room
	for _, r := range s.rooms {
		if r.phase != p.RoomPhaseActive || r.engine == nil || r.historyStarting {
			continue
		}
		targetUs := s.nowUs()
		stopping := false
		if s.draining {
			deadlineUs := uint64(s.drainDeadline.Sub(s.start).Microseconds())
			if targetUs >= deadlineUs {
				targetUs = deadlineUs
				stopping = true
			}
		}
		wasPending := r.engine.PendingGroup()
		// A grace deadline also caps catch-up, so a later finish cannot replace
		// the already-due lifecycle result. Maintenance wins equal cutoffs.
		cutoff := earliestDeparture(r)
		if !cutoff.IsZero() {
			cutoffUs := uint64(max(0, cutoff.Sub(s.start).Microseconds()))
			if cutoffUs <= targetUs && (!stopping || cutoffUs < targetUs) {
				if s.resolveDeparturesLocked(r, s.nowTime()) {
					changed = append(changed, r)
				}
				// Do not simulate past a departure group that is still open.
				continue
			}
		}
		var events []simulation.Observation
		var err error
		if stopping {
			events, err = r.engine.StopAt(float64(targetUs-r.startUs) / 1e6)
		} else {
			events, err = r.engine.AdvanceTo(float64(targetUs-r.startUs) / 1e6)
		}
		if err != nil {
			s.finalizeRaceLocked(r, p.OutcomeResultAbandoned, p.OutcomeReasonServerLag, r.zero.Tick, r.zero.TimeUs)
			changed = append(changed, r)
			continue
		}
		if !wasPending && r.engine.PendingGroup() {
			s.config.Logger.Info("race_group_pending", "room", r.id, "round", r.roundID)
		}
		maintenanceEnded := false
		for _, event := range events {
			if event.Type == "maintenance" {
				maintenanceEnded = true
			}
			s.recordRaceLocked(r, event)
		}
		state := r.engine.Snapshot()
		r.zero.Cars = state.Cars
		r.zero.Contact = state.Contact
		r.zero.Tick = state.Tick
		r.zero.TimeUs = state.TimeUs
		if state.Abandoned {
			reason := p.OutcomeReasonServerLag
			if maintenanceEnded {
				reason = p.OutcomeReasonMaintenance
			}
			s.finalizeRaceLocked(r, p.OutcomeResultAbandoned, reason, state.Tick, state.TimeUs)
			changed = append(changed, r)
		} else if state.Finish != nil {
			s.finalizeRaceLocked(r, state.Finish.Result, state.Finish.Reason, state.Finish.Tick, state.Finish.TimeUs)
			changed = append(changed, r)
		}
		// Retain enough ordered history for the bounded replay window. A lagging
		// receiver fails explicitly rather than dropping essential records.
		if len(r.history) > 1024 {
			r.history = append([]raceRecord(nil), r.history[len(r.history)-1024:]...)
		}
	}
	return changed
}
func (s *Server) recordRaceLocked(r *room, event simulation.Observation) {
	// A canonical group can contact several tightly spaced slices. The wire
	// Event bounds its object section at three records; publish every change
	// in ordered records with the same canonical time and resulting car state.
	// Never truncate a group or fail valid gameplay because it spans slices.
	if len(event.Objects) > 3 {
		for start := 0; start < len(event.Objects); start += 3 {
			part := event
			part.Objects = event.Objects[start:min(start+3, len(event.Objects))]
			s.recordRaceLocked(r, part)
		}
		return
	}
	b := r.zero
	if event.Car != nil || event.Type == "contact" || event.Type == "objects" {
		b.Contact = event.Contact
	}
	b.Progress.Authority++
	if event.Type == "input" {
		seat := *event.Seat
		sequence := *event.Sequence
		disposition := p.DispositionCodeRejected
		if event.Disposition == "accepted" {
			disposition = p.DispositionCodeAccepted
		}
		if event.Disposition == "ignored" {
			disposition = p.DispositionCodeIgnored
		}
		if seat == p.SeatIndexPlayer1 {
			b.Progress.Processed1 = sequence
			b.Progress.Disposed1 = sequence
		} else {
			b.Progress.Processed2 = sequence
			b.Progress.Disposed2 = sequence
		}
		// Release queue accounting once the engine publishes the disposition.
		s.config.Logger.Info("race_input_applied", "room", r.id, "round", r.roundID, "seat", seat, "sequence", sequence, "time_us", event.TimeUs, "server_application_us", r.startUs+event.TimeUs, "server_record_us", s.nowUs(), "disposition", disposition)
		input := event.Input
		delete(r.inputs[seat], sequence)
		value := p.Disposition{Authority: b.Progress.Authority, Tick: event.Tick, TimeUs: event.TimeUs, Seat: seat, Sequence: sequence, Processed: sequence, Disposition: disposition, Intent: input.Intent, Control: input.Control, Car: *event.Car, Contact: b.Contact}
		r.history = append(r.history, raceRecord{b.Progress.Authority, value})
	} else if event.Car != nil || (event.Type == "objects" || event.Type == "contact") {
		if event.Car != nil && event.Seat != nil && event.Car.InputGeneration != b.Cars[*event.Seat].InputGeneration {
			if *event.Seat == p.SeatIndexPlayer1 {
				b.Progress.Processed1 = event.Car.LastInput
				b.Progress.Disposed1 = event.Car.LastInput
			} else {
				b.Progress.Processed2 = event.Car.LastInput
				b.Progress.Disposed2 = event.Car.LastInput
			}
		}
		b.Progress.Event++
		cars := event.Cars
		kind := p.EventKindRoundEvent
		if event.Type == "expiry" {
			kind = p.EventKindFreshnessExpiry
		}
		if event.Type == "release" {
			kind = p.EventKindControlRelease
		}
		mask := uint8(p.SeatMaskAll)
		if event.Seat != nil {
			mask = p.SeatMaskPlayer1 << *event.Seat
		}
		if event.Type == "objects" {
			kind = p.EventKindHPScoreProtection
		}
		value := p.Event{Authority: b.Progress.Authority, EventId: b.Progress.Event, Tick: event.Tick, TimeUs: event.TimeUs, Kind: kind, SeatMask: mask, Cars: cars, Contact: b.Contact, Objects: append([]p.ObjectState{}, event.Objects...)}
		r.history = append(r.history, raceRecord{b.Progress.Authority, value})
	} else {
		b.Progress.Authority--
	}
}
func (connection *connection) submitRace(input p.Input) error {
	s := connection.server
	s.mu.Lock()
	defer s.mu.Unlock()
	r := connection.seat.room
	if connection.seat.connection != connection || r.seats[connection.identity.Seat] != connection.seat || !connection.seat.connected || !connection.seat.leaving.IsZero() || !connection.seat.accountLive(s.nowTime()) || r.phase != p.RoomPhaseActive || r.engine == nil || r.outcome != nil || !connection.seat.focused {
		return nil
	}
	if input.Round.RoundId != r.roundID || input.Round.InputGeneration != connection.seat.inputGeneration {
		return nil
	}
	if !r.primed[connection.identity.Seat] {
		r.engine.ResetSeat(connection.identity, connection.seat.inputGeneration, input.Sequence-1, connection.connectionLimits())
		r.primed[connection.identity.Seat] = true
	}
	if r.inputs[connection.identity.Seat] == nil {
		r.inputs[connection.identity.Seat] = map[uint32]p.Input{}
	}
	if len(r.inputs[connection.identity.Seat]) >= 120 {
		return fmt.Errorf("input disposition backlog")
	}
	r.inputs[connection.identity.Seat][input.Sequence] = input
	accepted, err := r.engine.Submit(connection.identity, input)
	if accepted && input.Intent == p.InputIntentPress && connection.seat.accountSession != "" && s.config.Accounts != nil {
		now := s.nowTime()
		expires := now.Add(accounts.Lifetime).Truncate(time.Second)
		if connection.seat.accountExpires.Before(expires) {
			s.browserActivity[connection.seat.accountSession] = now
			s.refreshSessionLocked(connection.seat.accountSession, expires)
		}
	}
	return err
}

// Track coverage is reliable mutable continuation, independent of verification.
// Stable placement and complete mutable consumption cover both reachable windows.
func raceCoverage(b p.Baseline, state simulation.State) (p.Generator, []p.Window) {
	g := b.Context.Gameplay
	extent := (g.CarHeight + math.Max(g.ObstacleH, math.Max(g.CoinSize, g.HeartSize))) / 2
	// One movement tick of headroom covers reconstruction at canonical boundaries.
	padding := g.MaxRoadSpeed * g.AccelSpeedMultiplier / g.TickRate
	windows := []p.Window{}
	for _, car := range state.Cars {
		w := p.Window{Start: car.Progress - extent - padding, End: car.Progress + g.MaxRoadSpeed*g.AccelSpeedMultiplier + extent + g.SliceSpacing + padding, Objects: []p.ObjectState{}}
		windows = append(windows, w)
	}
	if windows[0].Start > windows[1].Start {
		windows[0], windows[1] = windows[1], windows[0]
	}
	if windows[1].Start <= windows[0].End {
		windows[0].End = math.Max(windows[0].End, windows[1].End)
		windows = windows[:1]
	}
	for i := range windows {
		w := &windows[i]
		for _, slice := range state.Track.Slices {
			if slice.Distance < w.Start || slice.Distance > w.End {
				continue
			}
			if w.FirstSlice == 0 {
				w.FirstSlice = uint32(slice.ID)
			}
			w.LastSlice = uint32(slice.ID)
			for _, object := range state.Objects {
				if object.SliceId == uint32(slice.ID) {
					w.Objects = append(w.Objects, object)
				}
			}
		}
	}
	generator := p.Generator{RandomState: state.Track.RandomState, NextSlice: uint32(state.Track.NextID), NextObject: uint32(state.Track.NextID)*3 + 1, Cursor: state.Track.Through, ReservedCursor: uint32(state.Track.HeartIndex)}
	return generator, windows
}
