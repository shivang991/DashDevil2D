package accounts

import (
	"database/sql"
	"errors"
	"time"

	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
)

const historySchema = `
 CREATE TABLE IF NOT EXISTS race_history(
 id TEXT PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('drag-race','road-rage')),
 started_at INTEGER NOT NULL, ended_at INTEGER, duration_us INTEGER,
 outcome INTEGER, end_reason TEXT);
 CREATE TABLE IF NOT EXISTS race_participant(
 race_id TEXT NOT NULL REFERENCES race_history(id), seat INTEGER NOT NULL CHECK(seat IN (0,1)),
 account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
 PRIMARY KEY(race_id,seat));
 CREATE INDEX IF NOT EXISTS participant_account ON race_participant(account_id);
 CREATE TABLE IF NOT EXISTS race_bot(
 race_id TEXT PRIMARY KEY, seat INTEGER NOT NULL, name TEXT NOT NULL,
 FOREIGN KEY(race_id,seat) REFERENCES race_participant(race_id,seat));
 CREATE TABLE IF NOT EXISTS race_guest(
 race_id TEXT PRIMARY KEY, seat INTEGER NOT NULL,
 FOREIGN KEY(race_id,seat) REFERENCES race_participant(race_id,seat));
 CREATE TABLE IF NOT EXISTS drag_race_result(
 race_id TEXT NOT NULL, seat INTEGER NOT NULL, hp INTEGER NOT NULL, score INTEGER NOT NULL, progress REAL NOT NULL,
 PRIMARY KEY(race_id,seat), FOREIGN KEY(race_id,seat) REFERENCES race_participant(race_id,seat));
 CREATE TABLE IF NOT EXISTS road_rage_result(
 race_id TEXT NOT NULL, seat INTEGER NOT NULL, hp INTEGER NOT NULL, score INTEGER NOT NULL, progress REAL NOT NULL,
 PRIMARY KEY(race_id,seat), FOREIGN KEY(race_id,seat) REFERENCES race_participant(race_id,seat));`

type RaceCar struct {
	HP       uint32
	Score    uint32
	Progress float64
}
type RaceFinal struct {
	DurationUs uint64
	Outcome    p.OutcomeResult
	Reason     p.OutcomeReason
	Cars       [2]RaceCar
}

// RaceParticipant identifies a seat. Human display names come from accounts.
type RaceParticipant struct {
	AccountID int64
	BotName   string
	Guest     bool
}

func (s *Store) StartRace(id, mode string, at time.Time, accounts [2]int64) error {
	return s.StartRaceWithParticipants(id, mode, at, [2]RaceParticipant{
		{AccountID: accounts[0]}, {AccountID: accounts[1]},
	})
}

// StartRaceWithParticipants is the durable start barrier. Retrying the same
// ID is harmless. Missing and deleted accounts remain anonymous.
func (s *Store) StartRaceWithParticipants(id, mode string, at time.Time, participants [2]RaceParticipant) error {
	if id == "" {
		return errors.New("race ID required")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	result, err := tx.Exec(`INSERT INTO race_history(id,mode,started_at) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING`, id, mode, at.UnixMicro())
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return tx.Commit()
	}
	for seat, participant := range participants {
		if _, err = tx.Exec(`INSERT INTO race_participant(race_id,seat,account_id) VALUES(?,?,(SELECT id FROM accounts WHERE id=?))`, id, seat, participant.AccountID); err != nil {
			return err
		}
		if participant.Guest {
			if _, err = tx.Exec(`INSERT INTO race_guest(race_id,seat) VALUES(?,?)`, id, seat); err != nil {
				return err
			}
		}
		if participant.BotName != "" {
			if _, err = tx.Exec(`INSERT INTO race_bot(race_id,seat,name) VALUES(?,?,?)`, id, seat, participant.BotName); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

// FinishRace commits both mode results and the terminal outcome together.
// First terminal result wins, even after an ambiguous commit and retry.
func (s *Store) FinishRace(id string, final RaceFinal) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var mode string
	var ended sql.NullInt64
	if err = tx.QueryRow(`SELECT mode,ended_at FROM race_history WHERE id=?`, id).Scan(&mode, &ended); err != nil {
		return err
	}
	if ended.Valid {
		return tx.Commit()
	}
	table := "drag_race_result"
	if mode == "road-rage" {
		table = "road_rage_result"
	}
	for seat, car := range final.Cars {
		if _, err = tx.Exec(`INSERT INTO `+table+`(race_id,seat,hp,score,progress) VALUES(?,?,?,?,?)`, id, seat, car.HP, car.Score, car.Progress); err != nil {
			return err
		}
	}
	if _, err = tx.Exec(`UPDATE race_history SET ended_at=started_at+?,duration_us=?,outcome=?,end_reason=? WHERE id=?`, final.DurationUs, final.DurationUs, final.Outcome, final.Reason, id); err != nil {
		return err
	}
	return tx.Commit()
}

// RecoverRaces runs before accepting rooms, once per room-owner startup.
// A crash gives no authoritative terminal instant or final car statistics.
// ended_at records recovery time; duration and mode results stay unknown.
func (s *Store) RecoverRaces(at time.Time) error {
	_, err := s.db.Exec(`UPDATE race_history SET ended_at=MAX(started_at,?),outcome=?,end_reason='server_restart' WHERE ended_at IS NULL`, at.UnixMicro(), p.OutcomeResultAbandoned)
	return err
}

// RaceHistoryEntry represents one participating seat, including self-races.
type RaceHistoryEntry struct {
	ID          string    `json:"id"`
	Seat        int       `json:"seat"`
	Mode        string    `json:"mode"`
	StartedAt   time.Time `json:"startedAt"`
	Result      string    `json:"result"`
	Opponent    string    `json:"opponent"`
	OpponentBot bool      `json:"opponentBot,omitempty"`
}
type RaceHistoryPage struct {
	Races   []RaceHistoryEntry `json:"races"`
	HasNext bool               `json:"hasNext"`
}

func (s *Store) RaceHistory(accountID int64, page int) (RaceHistoryPage, error) {
	result := RaceHistoryPage{Races: []RaceHistoryEntry{}}
	rows, err := s.db.Query(`SELECT h.id,me.seat,h.mode,h.started_at,h.outcome,COALESCE(bot.name,a.username,'Anonymous'),bot.race_id IS NOT NULL
 FROM race_participant me JOIN race_history h ON h.id=me.race_id
 JOIN race_participant opponent ON opponent.race_id=h.id AND opponent.seat<>me.seat
 LEFT JOIN accounts a ON a.id=opponent.account_id
 LEFT JOIN race_bot bot ON bot.race_id=opponent.race_id AND bot.seat=opponent.seat
 WHERE me.account_id=? AND h.ended_at IS NOT NULL AND h.outcome IN (0,1,2)
 ORDER BY h.started_at DESC,h.id DESC,me.seat ASC LIMIT 21 OFFSET ?`, accountID, page*20)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		var entry RaceHistoryEntry
		var started int64
		var outcome int
		if err := rows.Scan(&entry.ID, &entry.Seat, &entry.Mode, &started, &outcome, &entry.Opponent, &entry.OpponentBot); err != nil {
			return result, err
		}
		entry.StartedAt = time.UnixMicro(started).UTC()
		entry.Result = "loss"
		if outcome == 2 {
			entry.Result = "tie"
		} else if outcome == entry.Seat {
			entry.Result = "win"
		}
		result.Races = append(result.Races, entry)
	}
	if err := rows.Err(); err != nil {
		return result, err
	}
	if len(result.Races) > 20 {
		result.HasNext = true
		result.Races = result.Races[:20]
	}
	return result, nil
}
