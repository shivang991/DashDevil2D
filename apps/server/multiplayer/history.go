package multiplayer

import (
	"strconv"
	"time"

	"github.com/shivang991/DashDevil2D/apps/server/accounts"
	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
)

// Immutable work survives room removal/rematches until its transaction succeeds.
// Only the persistence loop does I/O; gameplay merely appends under mu.
type historyWrite struct {
	roomID   uint32
	roundID  uint32
	id, mode string
	started  time.Time
	accounts [2]int64
	bots     [2]string
	final    *accounts.RaceFinal
}

func (s *Server) startHistoryLocked(r *room) {
	if s.config.Accounts == nil || s.config.Diagnostic {
		return
	}
	w := historyWrite{roomID: r.id, roundID: r.roundID, mode: "drag-race", started: s.start.Add(time.Duration(r.startUs) * time.Microsecond)}
	if r.mode == p.ModeRoadRage {
		w.mode = "road-rage"
	}
	for i, seat := range r.seats {
		if seat.bot {
			w.bots[i] = seat.name
		} else {
			w.accounts[i] = seat.accountID
		}
	}
	if w.accounts == [2]int64{} {
		return
	}
	// The random process prefix plus monotonic round counter survives restarts
	// without depending on reusable room codes or protocol IDs.
	s.historySequence++
	w.id = s.historyPrefix + "-" + strconv.FormatUint(s.historySequence, 10)
	r.historyID = w.id
	r.historyStarting = true
	s.historyWrites = append(s.historyWrites, w)
}

func (s *Server) finishHistoryLocked(r *room, outcome p.Outcome) {
	if r.historyID == "" {
		return
	}
	final := accounts.RaceFinal{DurationUs: outcome.TimeUs, Outcome: outcome.Result, Reason: outcome.Reason}
	for i, car := range outcome.Cars {
		final.Cars[i] = accounts.RaceCar{HP: car.Hp, Score: car.Score, Progress: car.Progress}
	}
	r.historyFinishing = true
	s.historyWrites = append(s.historyWrites, historyWrite{roomID: r.id, roundID: r.roundID, id: r.historyID, final: &final})
}

func (s *Server) flushHistory() bool {
	for {
		s.config.Auth.Lock()
		s.mu.Lock()
		if len(s.historyWrites) == 0 {
			s.mu.Unlock()
			s.config.Auth.Unlock()
			return true
		}
		w := s.historyWrites[0]
		s.mu.Unlock()
		var err error
		if w.final == nil {
			var participants [2]accounts.RaceParticipant
			for i := range participants {
				participants[i] = accounts.RaceParticipant{AccountID: w.accounts[i], BotName: w.bots[i]}
			}
			err = s.config.Accounts.StartRaceWithParticipants(w.id, w.mode, w.started, participants)
		} else {
			err = s.config.Accounts.FinishRace(w.id, *w.final)
		}
		s.mu.Lock()
		s.historyFailed = err != nil
		if err == nil {
			s.historyWrites[0] = historyWrite{}
			s.historyWrites = s.historyWrites[1:]
			for _, r := range s.rooms {
				if r.id == w.roomID && r.roundID == w.roundID && r.historyID == w.id {
					if w.final == nil {
						r.historyStarting = false
					} else {
						r.historyFinishing = false
					}
				}
			}
		}
		s.mu.Unlock()
		s.config.Auth.Unlock()
		if err == nil && w.final == nil {
			s.broadcastRound(w.roomID, w.roundID)
		}
		if err != nil {
			s.config.Logger.Error("race_history_retry", "race", w.id, "error", err)
			return false
		}
	}
}

func (s *Server) historyLoop() {
	defer close(s.historyDone)
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-s.stop:
			return
		case <-ticker.C:
			if !s.flushHistory() {
				// Avoid busy retries/logging while storage is unavailable.
				select {
				case <-s.stop:
					continue
				case <-time.After(time.Second):
				}
			}
		}
	}
}

func (s *Server) broadcastRound(roomID, roundID uint32) {
	s.mu.Lock()
	var found *room
	for _, r := range s.rooms {
		if r.id == roomID && r.roundID == roundID {
			found = r
			break
		}
	}
	s.mu.Unlock()
	if found != nil {
		s.broadcast(found)
	}
}
