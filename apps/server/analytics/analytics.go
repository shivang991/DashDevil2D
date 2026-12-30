// Package analytics calculates admin dashboard reports over the account database.
package analytics

import (
	"database/sql"
	"errors"
	"sort"
	"strconv"
	"time"
	_ "time/tzdata" // Minimal server images may not include the browser's IANA zone.

	p "github.com/shivang991/DashDevil2D/apps/server/protocol"
)

type Reader struct{ db *sql.DB }

func New(db *sql.DB) Reader { return Reader{db} }

type user struct {
	ID                    int64
	Username              string
	CreatedAt, LastSeenAt *time.Time
}

type Query struct {
	View, Range, TimeZone          string
	From, To, Mode, Opponent, Rank string
	IncludeAdmins                  bool
	PlayerID                       int64
	Page                           int
}

var ErrQuery = errors.New("invalid analytics filters")

type base struct {
	View  string `json:"view"`
	Group string `json:"group"`
	Zone  string `json:"zone"`
}
type dashboard struct {
	dates []time.Time
	base
	query                                       Query
	now, start, end, previousStart, previousEnd time.Time
	users                                       map[int64]user
}

func midnight(t time.Time) time.Time {
	return dayStart(t, 0)
}

// Resolve each civil date independently. A missing midnight can normalize
// backwards into the prior evening. The next zone boundary starts the day.
func dayStart(t time.Time, days int) time.Time {
	y, m, d := t.Date()
	target := time.Date(y, m, d+days, 0, 0, 0, 0, time.UTC)
	start := time.Date(y, m, d+days, 0, 0, 0, 0, t.Location())
	if calendarDay(start) < calendarDay(target) {
		_, next := start.ZoneBounds()
		return next
	}
	return start
}
func calendarDay(t time.Time) int64 {
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC).Unix() / 86400
}
func (s Reader) Read(q Query, now time.Time) (any, error) {
	if q.TimeZone == "" {
		q.TimeZone = "UTC"
	}
	if q.Mode == "all" {
		q.Mode = ""
	}
	if q.Mode != "" && q.Mode != "drag-race" && q.Mode != "road-rage" || q.Opponent != "" && q.Opponent != "all" && q.Opponent != "bots" && q.Opponent != "pvp" {
		return nil, ErrQuery
	}
	switch q.Rank {
	case "", "races", "wins", "winRate", "duration":
	default:
		return nil, ErrQuery
	}
	if q.Page < 0 || q.Page > 1000000 {
		return nil, ErrQuery
	}
	loc, err := time.LoadLocation(q.TimeZone)
	if err != nil || q.TimeZone == "Local" {
		return nil, ErrQuery
	}
	d := dashboard{base: base{q.View, "day", q.TimeZone}, query: q, now: now.In(loc), users: make(map[int64]user)}
	if err = d.loadAccounts(s); err != nil {
		return nil, err
	}
	if err = d.period(s); err != nil {
		return nil, err
	}
	switch q.View {
	case "players":
		return d.players(s)
	case "player":
		return d.player(s)
	case "engagement":
		return d.engagement(s)
	case "social":
		return d.social(s)
	case "health":
		return d.health(s)
	case "overview":
		return d.overview(s)
	}
	return nil, ErrQuery
}

func (d *dashboard) period(s Reader) error {
	q := d.query
	today := midnight(d.now)
	d.end = d.now
	includesToday := true
	switch q.Range {
	case "today":
		d.start = today
		d.Group = "hour"
	case "7d", "":
		d.start = dayStart(today, -6)
	case "30d":
		d.start = dayStart(today, -29)
	case "custom":
		from, e1 := time.Parse(time.DateOnly, q.From)
		to, e2 := time.Parse(time.DateOnly, q.To)
		if e1 != nil || e2 != nil || from.After(to) || calendarDay(to) > calendarDay(today) || from.Year() < 1 {
			return ErrQuery
		}
		d.start = dayStart(today, int(calendarDay(from)-calendarDay(today)))
		if calendarDay(to) < calendarDay(today) {
			d.end = dayStart(today, int(calendarDay(to)-calendarDay(today))+1)
			includesToday = false
		}
	case "all":
		d.start = today
		if err := d.firstDate(s); err != nil {
			return err
		}
	default:
		return ErrQuery
	}
	days := int(calendarDay(d.end) - calendarDay(d.start))
	if includesToday {
		days++
	}
	if q.Range != "all" {
		d.previousStart = dayStart(d.start, -days)
		d.previousEnd = dayStart(d.end, -days)
		if includesToday {
			d.previousEnd = d.end.AddDate(0, 0, -days)
		}
	}
	if days > 31 {
		d.Group = "week"
	}
	if d.start.AddDate(1, 0, 0).Before(d.start.AddDate(0, 0, days)) {
		d.Group = "month"
	}
	for t := d.start; t.Before(d.end); {
		d.dates = append(d.dates, t)
		switch d.Group {
		case "hour":
			t = t.Add(time.Hour)
		case "day":
			t = dayStart(t, 1)
		case "week":
			t = dayStart(t, 7-(int(t.Weekday())+6)%7)
		case "month":
			t = midnight(time.Date(t.Year(), t.Month()+1, 1, 12, 0, 0, 0, t.Location()))
		}
	}
	return nil
}

type raceSample struct {
	guest             bool
	botSeat           int
	id, mode          string
	at                time.Time
	seats             [2]int64
	bot               string
	outcome, duration sql.NullInt64
	reason            string
}

// Historical reasons are decimal wire codes except for server restarts.
func reasonKey(reason p.OutcomeReason) string { return strconv.Itoa(int(reason)) }

var endReasons = map[string]string{
	reasonKey(p.OutcomeReasonFinish):           "Finish",
	reasonKey(p.OutcomeReasonHP):               "HP",
	reasonKey(p.OutcomeReasonDeadline):         "Deadline",
	reasonKey(p.OutcomeReasonExplicitLeave):    "Explicit leave",
	reasonKey(p.OutcomeReasonGraceExpiry):      "Disconnect",
	reasonKey(p.OutcomeReasonBothDisconnected): "Both disconnected",
	reasonKey(p.OutcomeReasonServerLag):        "Server lag",
	reasonKey(p.OutcomeReasonMaintenance):      "Maintenance",
	"server_restart":                           "Server restart",
}

func (r raceSample) forfeit() bool {
	return r.reason == reasonKey(p.OutcomeReasonExplicitLeave) || r.reason == reasonKey(p.OutcomeReasonGraceExpiry)
}
func (r raceSample) abandoned() bool {
	return r.outcome.Valid && r.outcome.Int64 == int64(p.OutcomeResultAbandoned)
}
func (r raceSample) tied() bool {
	return r.outcome.Valid && r.outcome.Int64 == int64(p.OutcomeResultTie)
}
func (r raceSample) won(seat int) bool {
	return r.outcome.Valid && (seat == 0 && r.outcome.Int64 == int64(p.OutcomeResultPlayer1Win) || seat == 1 && r.outcome.Int64 == int64(p.OutcomeResultPlayer2Win))
}
func (q Query) matches(r raceSample) bool {
	return (q.Mode == "" || q.Mode == r.mode) && (q.Opponent != "bots" || r.bot != "") && (q.Opponent != "pvp" || r.bot == "")
}

// Seek in bounded chunks. race_history is append-only. Releasing SQLite
// between chunks lets queued session lookups and race writes make progress.
func (d dashboard) eachRace(s Reader, from time.Time, accept func(raceSample)) error {
	const chunk = 128
	var cursor int64
	for {
		onlyPlayer := ""
		args := []any{cursor, from.UnixMicro(), d.end.UnixMicro(), d.query.Mode, d.query.Mode}
		if d.View == "player" {
			onlyPlayer = " AND h.id IN (SELECT race_id FROM race_participant WHERE account_id=?)"
			args = append(args, d.query.PlayerID)
		}
		rows, err := s.db.Query(`SELECT h.rowid,h.id,h.mode,h.started_at,h.duration_us,h.outcome,COALESCE(h.end_reason,''),
 COALESCE(a.account_id,0),COALESCE(b.account_id,0),COALESCE(bot.name,''),COALESCE(bot.seat,-1),guest.race_id IS NOT NULL
 FROM race_history h
 CROSS JOIN race_participant a ON a.race_id=h.id AND a.seat=0
 CROSS JOIN race_participant b ON b.race_id=h.id AND b.seat=1
 LEFT JOIN race_bot bot ON bot.race_id=h.id
 LEFT JOIN race_guest guest ON guest.race_id=h.id
 WHERE h.rowid>? AND h.started_at>=? AND h.started_at<? AND (?='' OR h.mode=?)
 `+onlyPlayer+` ORDER BY h.rowid LIMIT ?`, append(args, chunk)...)
		if err != nil {
			return err
		}
		count := 0
		for rows.Next() {
			var r raceSample
			var us int64
			if err = rows.Scan(&cursor, &r.id, &r.mode, &us, &r.duration, &r.outcome, &r.reason, &r.seats[0], &r.seats[1], &r.bot, &r.botSeat, &r.guest); err != nil {
				rows.Close()
				return err
			}
			count++
			if !d.query.matches(r) {
				continue
			}
			a, b := r.seats[0], r.seats[1]
			if d.users[a].ID == 0 && d.users[b].ID == 0 && (r.bot != "" && (a != 0 || b != 0) || a != 0 && b != 0) {
				continue
			}
			r.at = time.UnixMicro(us).In(d.now.Location())
			accept(r)
		}
		if err = rows.Err(); err != nil {
			return err
		}
		if count < chunk {
			return nil
		}
	}
}

func ratio(n, d int) *float64 {
	if d == 0 {
		return nil
	}
	v := float64(n) / float64(d)
	return &v
}

type metrics struct {
	Accounts             int      `json:"accounts"`
	Active               int      `json:"active"`
	Registrations        int      `json:"registrations"`
	Races                int      `json:"races"`
	Completion           *float64 `json:"completion"`
	AverageDuration      *float64 `json:"averageDuration"`
	racers               map[int64]bool
	normal, ended, timed int
	micros               int64
}

func (m *metrics) add(r raceSample, users map[int64]user) {
	m.Races++
	for _, id := range r.seats {
		if users[id].ID != 0 {
			m.racers[id] = true
		}
	}
	if r.outcome.Valid {
		m.ended++
		if !r.abandoned() && !r.forfeit() {
			m.normal++
		}
	}
	if r.duration.Valid {
		m.micros += r.duration.Int64
		m.timed++
	}
}
func (m *metrics) finish() {
	m.Active = len(m.racers)
	m.Completion = ratio(m.normal, m.ended)
	if m.timed > 0 {
		v := float64(m.micros) / 1e6 / float64(m.timed)
		m.AverageDuration = &v
	}
}
func (m *metrics) account(created *time.Time, start, end time.Time) {
	if created == nil || created.Before(end) {
		m.Accounts++
		if created != nil && !created.Before(start) {
			m.Registrations++
		}
	}
}

type overviewData struct {
	base
	Current  metrics  `json:"current"`
	Previous *metrics `json:"previous"`
	Seen     struct {
		Day   int `json:"day"`
		Week  int `json:"week"`
		Month int `json:"month"`
	} `json:"seen"`
}

func (d dashboard) overview(s Reader) (overviewData, error) {
	out := overviewData{base: d.base, Current: metrics{racers: map[int64]bool{}}}
	if d.query.Range != "all" {
		out.Previous = &metrics{racers: map[int64]bool{}}
	}
	for _, u := range d.users {
		out.Current.account(u.CreatedAt, d.start, d.end)
		if out.Previous != nil {
			out.Previous.account(u.CreatedAt, d.previousStart, d.previousEnd)
		}
		if u.LastSeenAt != nil {
			age := d.now.Truncate(time.Second).Sub(*u.LastSeenAt)
			if age <= 24*time.Hour {
				out.Seen.Day++
			}
			if age <= 7*24*time.Hour {
				out.Seen.Week++
			}
			if age <= 30*24*time.Hour {
				out.Seen.Month++
			}
		}
	}
	err := d.eachRace(s, d.previousStart, func(r raceSample) {
		if !r.at.Before(d.start) {
			out.Current.add(r, d.users)
		} else if out.Previous != nil && r.at.Before(d.previousEnd) {
			out.Previous.add(r, d.users)
		}
	})
	out.Current.finish()
	if out.Previous != nil {
		out.Previous.finish()
	}
	return out, err
}

func (d dashboard) bucket(t time.Time) int {
	return sort.Search(len(d.dates), func(i int) bool { return t.Before(d.dates[i]) }) - 1
}

// Avoid holding the sole connection for a full scan of unindexed dates.
func (d *dashboard) firstDate(s Reader) error {
	source := "SELECT rowid AS id,started_at AS us FROM race_history"
	if d.View == "social" {
		source = "SELECT id,created_at*1000 AS us FROM chat_messages"
	}
	var cursor int64
	for {
		var next, first sql.NullInt64
		if err := s.db.QueryRow("SELECT max(id),min(us) FROM ("+source+" WHERE rowid>? ORDER BY rowid LIMIT 4096)", cursor).Scan(&next, &first); err != nil {
			return err
		}
		if !next.Valid {
			break
		}
		cursor = next.Int64
		if t := time.UnixMicro(first.Int64).In(d.now.Location()); t.Before(d.start) {
			d.start = midnight(t)
		}
	}
	if d.View == "engagement" || d.View == "overview" {
		for _, user := range d.users {
			if t := user.CreatedAt; t != nil && t.Before(d.start) {
				d.start = midnight(t.In(d.now.Location()))
			}
		}
	}
	return nil
}

func (d *dashboard) loadAccounts(s Reader) error {
	const chunk = 128
	var cursor int64
	for {
		rows, err := s.db.Query(`SELECT a.id,a.username,m.created_at,m.last_seen_at
 FROM accounts a LEFT JOIN account_activity m ON m.account_id=a.id
 WHERE a.id>? AND (? OR a.admin=0) ORDER BY a.id LIMIT ?`, cursor, d.query.IncludeAdmins, chunk)
		if err != nil {
			return err
		}
		n := 0
		for rows.Next() {
			var u user
			var created, seen sql.NullInt64
			if err = rows.Scan(&u.ID, &u.Username, &created, &seen); err != nil {
				rows.Close()
				return err
			}
			if created.Valid {
				t := time.Unix(created.Int64, 0)
				u.CreatedAt = &t
			}
			if seen.Valid {
				t := time.Unix(seen.Int64, 0)
				u.LastSeenAt = &t
			}
			d.users[u.ID] = u
			cursor = u.ID
			n++
		}
		if err = rows.Err(); err != nil {
			return err
		}
		if n < chunk {
			return nil
		}
	}
}
