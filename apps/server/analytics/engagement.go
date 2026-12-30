package analytics

import (
	"time"

	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
)

type engagementPoint struct {
	At            int64    `json:"at"`
	GuestRaces    int      `json:"guestRaces"`
	Active        int      `json:"active"`
	Races         int      `json:"races"`
	New           int      `json:"newRacers"`
	Returning     int      `json:"returning"`
	Registrations int      `json:"registrations"`
	PerRacer      *float64 `json:"perRacer"`
	racers        map[int64]bool
}
type retention struct {
	Day      int `json:"day"`
	Eligible int `json:"eligible"`
	Returned int `json:"returned"`
}
type hourCount struct {
	Weekday int `json:"weekday"`
	Hour    int `json:"hour"`
	Races   int `json:"races"`
}
type guestStats struct {
	Races           int            `json:"races"`
	Completed       int            `json:"completed"`
	Forfeits        int            `json:"forfeits"`
	Disconnects     int            `json:"disconnects"`
	WinRate         *float64       `json:"winRate"`
	AverageDuration *float64       `json:"averageDuration"`
	Modes           map[string]int `json:"modes"`
}
type engagementData struct {
	Guests guestStats `json:"guests"`
	base
	Series     []engagementPoint `json:"series"`
	Retention  []retention       `json:"retention"`
	Modes      map[string]int    `json:"modes"`
	PvP        int               `json:"pvp"`
	Bots       int               `json:"bots"`
	BotWinRate *float64          `json:"botWinRate"`
	Heatmap    []hourCount       `json:"heatmap"`
}

func (d dashboard) engagement(s Reader) (engagementData, error) {
	out := engagementData{base: d.base,
		Series: make([]engagementPoint, len(d.dates)), Retention: []retention{{Day: 1}, {Day: 7}, {Day: 30}},
		Modes: map[string]int{"drag-race": 0, "road-rage": 0}, Heatmap: []hourCount{}}
	for i, t := range d.dates {
		out.Series[i] = engagementPoint{At: t.UnixMilli(), racers: map[int64]bool{}}
	}
	for _, u := range d.users {
		if t := u.CreatedAt; t != nil && !t.Before(d.start) && t.Before(d.end) {
			out.Series[d.bucket(*t)].Registrations++
		}
	}
	// First race is lifetime, even under filters. Return days can fall
	// beyond the selected cohort window, but never include a partial day.
	history := d
	history.query.Mode = ""
	history.query.Opponent = ""
	history.end = d.now
	first := map[int64]time.Time{}
	days := map[int64]map[int64]bool{}
	heat := [7][24]int{}
	wins, decided := 0, 0
	out.Guests.Modes = map[string]int{"drag-race": 0, "road-rage": 0}
	var guestMetrics metrics
	guestWins, guestDecided := 0, 0
	err := history.eachRace(s, time.Time{}, func(r raceSample) {
		for _, id := range r.seats {
			if d.users[id].ID != 0 && (first[id].IsZero() || r.at.Before(first[id])) {
				first[id] = r.at
			}
		}
		if r.at.Before(d.start) || !d.query.matches(r) {
			return
		}
		for _, id := range r.seats {
			if d.users[id].ID == 0 {
				continue
			}
			if days[id] == nil {
				days[id] = map[int64]bool{}
			}
			days[id][calendarDay(r.at)] = true
		}
		if !r.at.Before(d.end) {
			return
		}
		point := &out.Series[d.bucket(r.at)]
		point.Races++
		if r.guest {
			point.GuestRaces++
			guestMetrics.add(r, nil)
			out.Guests.Modes[r.mode]++
			switch r.reason {
			case reasonKey(p.OutcomeReasonExplicitLeave):
				out.Guests.Forfeits++
			case reasonKey(p.OutcomeReasonGraceExpiry), reasonKey(p.OutcomeReasonBothDisconnected):
				out.Guests.Disconnects++
			}
		}
		for _, id := range r.seats {
			if d.users[id].ID != 0 {
				point.racers[id] = true
			}
		}
		heat[r.at.Weekday()][r.at.Hour()]++
		out.Modes[r.mode]++
		if r.bot == "" {
			out.PvP++
		} else {
			out.Bots++
			if r.outcome.Valid && !r.abandoned() {
				decided++
				humanWon := r.won(1 - r.botSeat)
				if r.guest {
					guestDecided++
					if humanWon {
						guestWins++
					}
				}
				if humanWon {
					wins++
				}
			}
		}
	})
	if err != nil {
		return out, err
	}
	guestMetrics.finish()
	out.Guests.Races = guestMetrics.Races
	out.Guests.Completed = guestMetrics.normal
	out.Guests.AverageDuration = guestMetrics.AverageDuration
	out.Guests.WinRate = ratio(guestWins, guestDecided)
	out.BotWinRate = ratio(wins, decided)
	for i := range out.Series {
		point := &out.Series[i]
		point.Active = len(point.racers)
		point.PerRacer = ratio(point.Races-point.GuestRaces, point.Active)
		for id := range point.racers {
			if first[id].Before(d.dates[i]) {
				point.Returning++
			} else {
				point.New++
			}
		}
	}
	today := calendarDay(d.now)
	for id, active := range days {
		start := first[id]
		if start.Before(d.start) || !start.Before(d.end) || !active[calendarDay(start)] {
			continue
		}
		for i := range out.Retention {
			cohort := &out.Retention[i]
			target := calendarDay(start) + int64(cohort.Day)
			if target < today {
				cohort.Eligible++
				if active[target] {
					cohort.Returned++
				}
			}
		}
	}
	for weekday, hours := range heat {
		for hour, races := range hours {
			if races > 0 {
				out.Heatmap = append(out.Heatmap, hourCount{weekday, hour, races})
			}
		}
	}
	return out, nil
}
