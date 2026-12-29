package accounts

import (
	"database/sql"
	"sort"
	"time"
)

type performance struct {
	Races   int      `json:"races"`
	Wins    int      `json:"wins"`
	Losses  int      `json:"losses"`
	Ties    int      `json:"ties"`
	WinRate *float64 `json:"winRate"`
}

func (p *performance) decided() int { return p.Wins + p.Losses + p.Ties }
func (p *performance) finish()      { p.WinRate = ratio(p.Wins, p.decided()) }
func (p *performance) add(r raceSample, seat int) string {
	p.Races++
	switch {
	case r.seats[0] == r.seats[1]:
		return "Self-race"
	case !r.outcome.Valid:
		return "Pending"
	case r.outcome.Int64 == 3:
		return "Abandoned"
	case r.outcome.Int64 == 2:
		p.Ties++
		return "Tie"
	case int(r.outcome.Int64) == seat:
		p.Wins++
		if r.forfeit() {
			return "Win by forfeit"
		}
		return "Win"
	default:
		p.Losses++
		if r.forfeit() {
			return "Forfeit"
		}
		return "Loss"
	}
}

type racer struct {
	performance
	ID       int64    `json:"id"`
	Name     string   `json:"name"`
	Duration *float64 `json:"duration"`
	micros   int64
}

func (r *racer) record(sample raceSample, seat int) string {
	if sample.duration.Valid {
		r.micros += sample.duration.Int64
		if r.Duration == nil {
			r.Duration = new(float64)
		}
		*r.Duration = float64(r.micros) / 1e6
	}
	return r.add(sample, seat)
}
func (r racer) score(rank string) float64 {
	switch rank {
	case "duration":
		if r.Duration == nil {
			return -1
		}
		return *r.Duration
	case "winRate":
		return *r.WinRate
	case "wins":
		return float64(r.Wins)
	default:
		return float64(r.Races)
	}
}

type playersData struct {
	analyticsBase
	Rank    string   `json:"rank"`
	Players []*racer `json:"players"`
}

func (d dashboard) players(s *Store) (playersData, error) {
	out := playersData{analyticsBase: d.analyticsBase, Rank: d.query.Rank, Players: []*racer{}}
	if out.Rank == "" {
		out.Rank = "races"
	}
	all := map[int64]*racer{}
	err := d.eachRace(s, d.start, func(r raceSample) {
		for seat, id := range r.seats {
			u, ok := d.users[id]
			if !ok || seat == 1 && r.seats[0] == id {
				continue
			}
			if all[id] == nil {
				all[id] = &racer{ID: id, Name: u.Username}
			}
			all[id].record(r, seat)
		}
	})
	if err != nil {
		return out, err
	}
	for _, p := range all {
		p.finish()
		if out.Rank == "winRate" && p.decided() < 10 {
			continue
		}
		out.Players = append(out.Players, p)
	}
	sort.Slice(out.Players, func(i, j int) bool {
		a, b := out.Players[i], out.Players[j]
		if a.score(out.Rank) == b.score(out.Rank) {
			return a.Name < b.Name
		}
		return a.score(out.Rank) > b.score(out.Rank)
	})
	return out, nil
}

type activityPoint struct {
	At    int64 `json:"at"`
	Races int   `json:"races"`
}
type opponentCount struct {
	Name  string `json:"name"`
	Races int    `json:"races"`
}
type historyItem struct {
	At       int64    `json:"at"`
	Mode     string   `json:"mode"`
	Opponent string   `json:"opponent"`
	Result   string   `json:"result"`
	Duration *float64 `json:"duration"`
	id       string
	micro    int64
}
type playerData struct {
	analyticsBase
	racer
	CreatedAt *int64          `json:"createdAt"`
	LastSeen  *int64          `json:"lastSeen"`
	Forfeits  int             `json:"forfeits"`
	Series    []activityPoint `json:"series"`
	Modes     map[string]int  `json:"modes"`
	PvP       performance     `json:"pvp"`
	Bots      performance     `json:"bots"`
	Opponents []opponentCount `json:"opponents"`
	Page      int             `json:"page"`
	Total     int             `json:"total"`
	History   []historyItem   `json:"history"`
}

func millis(t *time.Time) *int64 {
	if t == nil {
		return nil
	}
	ms := t.UnixMilli()
	return &ms
}
func (d dashboard) player(s *Store) (playerData, error) {
	u, ok := d.users[d.query.PlayerID]
	if !ok {
		return playerData{}, sql.ErrNoRows
	}
	out := playerData{analyticsBase: d.analyticsBase, racer: racer{ID: u.ID, Name: u.Username},
		CreatedAt: millis(u.CreatedAt), LastSeen: millis(u.LastSeenAt), Page: max(1, d.query.Page),
		Modes: map[string]int{"drag-race": 0, "road-rage": 0}, Series: make([]activityPoint, len(d.dates)),
		Opponents: []opponentCount{}, History: []historyItem{}}
	for i, t := range d.dates {
		out.Series[i].At = t.UnixMilli()
	}
	opponents := map[string]int{}
	err := d.eachRace(s, d.start, func(r raceSample) {
		seat := 0
		if r.seats[0] != u.ID {
			seat = 1
		}
		other := r.seats[1-seat]
		out.Series[d.bucket(r.at)].Races++
		out.Modes[r.mode]++
		result := out.record(r, seat)
		if result == "Forfeit" {
			out.Forfeits++
		}
		name := r.bot
		if name != "" {
			out.Bots.add(r, seat)
		} else {
			out.PvP.add(r, seat)
			name = d.users[other].Username
		}
		if name == "" {
			if other == 0 {
				name = "Anonymous"
			} else {
				name = "Admin"
			}
		} else if other != u.ID {
			opponents[name]++
		}
		item := historyItem{id: r.id, micro: r.at.UnixMicro(), At: r.at.UnixMilli(), Mode: r.mode, Opponent: name, Result: result}
		if r.duration.Valid {
			v := float64(r.duration.Int64) / 1e6
			item.Duration = &v
		}
		out.History = append(out.History, item)
	})
	if err != nil {
		return out, err
	}
	out.finish()
	out.PvP.finish()
	out.Bots.finish()
	for name, n := range opponents {
		out.Opponents = append(out.Opponents, opponentCount{name, n})
	}
	sort.Slice(out.Opponents, func(i, j int) bool {
		a, b := out.Opponents[i], out.Opponents[j]
		if a.Races == b.Races {
			return a.Name < b.Name
		}
		return a.Races > b.Races
	})
	sort.Slice(out.History, func(i, j int) bool {
		a, b := out.History[i], out.History[j]
		if a.micro == b.micro {
			return a.id > b.id
		}
		return a.micro > b.micro
	})
	out.Total = len(out.History)
	start := min((out.Page-1)*20, out.Total)
	out.History = out.History[start:min(start+20, out.Total)]
	return out, nil
}
