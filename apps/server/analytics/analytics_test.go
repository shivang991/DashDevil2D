package analytics_test

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/shivang991/DashDevil2D/apps/server/accounts"
	"github.com/shivang991/DashDevil2D/apps/server/analytics"
)

// Sunday of the US spring-forward change, 15:00 local.
var dashboardNow = time.Date(2026, 3, 8, 19, 0, 0, 0, time.UTC)

type fixture struct {
	*accounts.Store
	seed *sql.DB
}

func newFixture(t testing.TB) *fixture {
	t.Helper()
	path := filepath.Join(t.TempDir(), "data.sqlite")
	s, err := accounts.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	seed, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { seed.Close() })
	return &fixture{s, seed}
}

func dashboardStore(t *testing.T) *fixture {
	t.Helper()
	s := newFixture(t)
	_, err := s.seed.Exec(`
 INSERT INTO accounts(id,username,password_hash,admin) VALUES (1,'Admin','',1),(2,'Red','',0),(3,'Blue','',0),(4,'Grey','',0);
 INSERT INTO account_activity(account_id,created_at,last_seen_at) VALUES (1,0,NULL),(2,unixepoch('2026-03-08 05:00'),unixepoch('2026-03-07 19:00')),(3,unixepoch('2026-03-07 18:00'),unixepoch('2026-03-03')),(4,NULL,NULL)`)
	if err != nil {
		t.Fatal(err)
	}
	return s
}
func dashboardRace(t *testing.T, s *fixture, id, start string, a, b int64, final *accounts.RaceFinal) {
	t.Helper()
	at, err := time.Parse("2006-01-02 15:04", start)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.StartRace(id, "drag-race", at, [2]int64{a, b}); err != nil {
		t.Fatal(err)
	}
	if final != nil {
		if err = s.FinishRace(id, *final); err != nil {
			t.Fatal(err)
		}
	}
}
func assertDashboard(t *testing.T, s *fixture, q analytics.Query, want string) {
	t.Helper()
	result, err := s.Analytics().Read(q, dashboardNow)
	if err != nil {
		t.Fatal(err)
	}
	got, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	var expected, actual any
	if err = json.Unmarshal([]byte(want), &expected); err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(got, &actual); err != nil {
		t.Fatal(err)
	}
	a, _ := json.Marshal(actual)
	b, _ := json.Marshal(expected)
	if string(a) != string(b) {
		t.Fatalf("got %s\nwant %s", got, b)
	}
}
func TestDashboardOverviewLocalPeriods(t *testing.T) {
	s := dashboardStore(t)
	dashboardRace(t, s, "previous", "2026-03-07 19:59", 2, 2, nil)
	dashboardRace(t, s, "cutoff", "2026-03-07 20:00", 2, 3, nil)
	dashboardRace(t, s, "mixed", "2026-03-08 05:00", 1, 2, &accounts.RaceFinal{DurationUs: 1250000})
	dashboardRace(t, s, "deleted", "2026-03-08 06:00", 0, 0, &accounts.RaceFinal{DurationUs: 750000, Outcome: 3, Reason: 6})
	dashboardRace(t, s, "admin", "2026-03-08 07:00", 1, 1, nil)
	assertDashboard(t, s, analytics.Query{View: "overview", Range: "today", TimeZone: "America/New_York"}, `{
 "view":"overview","group":"hour","zone":"America/New_York",
 "current":{"accounts":3,"active":1,"registrations":1,"races":2,"completion":0.5,"averageDuration":1},
 "previous":{"accounts":2,"active":1,"registrations":1,"races":1,"completion":null,"averageDuration":null},
 "seen":{"day":1,"week":2,"month":2}}`)
}

func TestDashboardHealthAndDateGrouping(t *testing.T) {
	s := dashboardStore(t)
	dashboardRace(t, s, "restart", "2026-03-07 05:00", 3, 2, nil)
	if err := s.RecoverRaces(dashboardNow); err != nil {
		t.Fatal(err)
	}
	dashboardRace(t, s, "lag", "2026-03-07 06:00", 3, 2, &accounts.RaceFinal{Outcome: 3, Reason: 6})
	dashboardRace(t, s, "normal", "2026-03-08 01:00", 3, 2, &accounts.RaceFinal{})
	dashboardRace(t, s, "leave", "2026-03-08 03:00", 2, 3, &accounts.RaceFinal{Outcome: 1, Reason: 3})
	dashboardRace(t, s, "pending", "2026-03-08 04:00", 2, 3, nil)
	assertDashboard(t, s, analytics.Query{View: "health", Range: "custom", From: "2026-03-07", To: "2026-03-08", Mode: "all", Opponent: "pvp"}, `{
 "view":"health","zone":"UTC","group":"day","normal":1,"forfeits":1,"pending":1,"abandoned":2,"completion":0.25,
 "reasons":{"Server restart":1,"Server lag":1,"Explicit leave":1,"Finish":1},
 "series":[{"at":1772841600000,"normal":0,"forfeits":0,"abandoned":2,"pending":0,"completion":0},
 {"at":1772928000000,"normal":1,"forfeits":1,"abandoned":0,"pending":1,"completion":0.5}]}`)
}

func TestDashboardSocialCountsBySendDate(t *testing.T) {
	s := dashboardStore(t)
	_, err := s.seed.Exec(`
 INSERT INTO chat_messages(id,sender,recipient,text,request_key,created_at) VALUES
 (1,1,2,'private','a',1772841600000),
 (2,2,1,'private','a',1772841600001),
 (3,2,3,'private','b',1772841600002),
 (4,3,2,'private','a',1772841600003),
 (5,3,2,'private','b',1772841600004),
 (6,3,2,'private','c',1772928000000);
 INSERT INTO chat_challenges(message,run,room,epoch,expires,accepted) VALUES (4,'',1,0,0,1),(5,'',1,0,0,0)`)
	if err != nil {
		t.Fatal(err)
	}
	assertDashboard(t, s, analytics.Query{View: "social", Range: "custom", From: "2026-03-07", To: "2026-03-07", Mode: "road-rage", Opponent: "bots"}, `{
 "view":"social","zone":"UTC","group":"day","messages":2,"senders":1,"challenges":2,"acceptance":0.5,
 "series":[{"at":1772841600000,"messages":2,"senders":1,"challenges":2,"acceptance":0.5}]}`)
}

func TestDashboardEngagementExactDays(t *testing.T) {
	s := dashboardStore(t)
	dashboardRace(t, s, "long-ago", "2026-02-25 00:01", 3, 3, nil)
	dashboardRace(t, s, "start", "2026-02-28 23:50", 2, 3, nil)
	dashboardRace(t, s, "tomorrow", "2026-03-01 00:01", 2, 3, nil)
	dashboardRace(t, s, "day-7", "2026-03-07 01:01", 2, 2, nil)
	err := s.StartRaceWithParticipants("bot", "road-rage", time.Date(2026, 2, 28, 23, 55, 0, 0, time.UTC), [2]accounts.RaceParticipant{{BotName: "Pace"}, {AccountID: 2}})
	if err != nil {
		t.Fatal(err)
	}
	if err = s.FinishRace("bot", accounts.RaceFinal{Outcome: 1}); err != nil {
		t.Fatal(err)
	}
	if err = s.StartRaceWithParticipants("guest", "drag-race", time.Date(2026, 2, 28, 23, 59, 0, 0, time.UTC), [2]accounts.RaceParticipant{{Guest: true}, {BotName: "Pace"}}); err != nil {
		t.Fatal(err)
	}
	if err = s.FinishRace("guest", accounts.RaceFinal{Outcome: 0, DurationUs: 9000000}); err != nil {
		t.Fatal(err)
	}
	assertDashboard(t, s, analytics.Query{View: "engagement", Range: "custom", From: "2026-02-28", To: "2026-02-28"}, `{
 "view":"engagement","zone":"UTC","group":"day","modes":{"drag-race":2,"road-rage":1},"pvp":1,"bots":2,"botWinRate":1,
 "guests":{"races":1,"completed":1,"forfeits":0,"disconnects":0,"winRate":1,"averageDuration":9,"modes":{"drag-race":1,"road-rage":0}},
 "heatmap":[{"weekday":6,"hour":23,"races":3}],
 "retention":[{"day":1,"eligible":1,"returned":1},{"day":7,"eligible":1,"returned":1},{"day":30,"eligible":0,"returned":0}],
 "series":[{"at":1772236800000,"active":2,"newRacers":1,"returning":1,"registrations":0,"races":3,"guestRaces":1,"perRacer":1}]}`)
}

func TestDashboardRankAndHistory(t *testing.T) {
	s := dashboardStore(t)
	for i := range 20 {
		var final *accounts.RaceFinal
		if i < 10 {
			final = &accounts.RaceFinal{Outcome: 0, DurationUs: 500000}
			if i == 0 {
				final.Outcome = 1
				final.Reason = 4
			}
			if i == 1 {
				final.Outcome = 2
			}
		}
		dashboardRace(t, s, fmt.Sprintf("race-%02d", i), "2026-03-07 00:00", 2, 3, final)
	}
	dashboardRace(t, s, "self", "2026-03-07 01:00", 3, 3, &accounts.RaceFinal{Outcome: 1, DurationUs: 1000000})
	q := analytics.Query{View: "players", Range: "custom", From: "2026-03-07", To: "2026-03-07", Rank: "winRate"}
	assertDashboard(t, s, q, `{"view":"players","group":"day","zone":"UTC","rank":"winRate","players":[
 {"id":2,"name":"Red","races":20,"wins":8,"losses":1,"ties":1,"duration":5,"winRate":0.8},
 {"id":3,"name":"Blue","races":21,"wins":1,"losses":8,"ties":1,"duration":6,"winRate":0.1}]}`)
	q.View = "player"
	q.PlayerID = 3
	q.Page = 2
	assertDashboard(t, s, q, `{"view":"player","group":"day","zone":"UTC","id":3,"name":"Blue","races":21,
 "wins":1,"losses":8,"ties":1,"duration":6,"winRate":0.1,"createdAt":1772906400000,"lastSeen":1772496000000,"forfeits":0,
 "series":[{"at":1772841600000,"races":21}],"modes":{"drag-race":21,"road-rage":0},
 "pvp":{"races":21,"wins":1,"losses":8,"ties":1,"winRate":0.1},
 "bots":{"races":0,"wins":0,"losses":0,"ties":0,"winRate":null},"opponents":[{"name":"Red","races":20}],
 "page":2,"total":21,"history":[{"at":1772841600000,"mode":"drag-race","opponent":"Red","result":"Win by forfeit","duration":0.5}]}`)
}

func TestDashboardAllTimeFiltersIgnoreExcludedAdminRegistration(t *testing.T) {
	s := dashboardStore(t)
	for id, human := range map[string]int64{"admin": 1, "normal": 2, "deleted": 0} {
		if err := s.StartRaceWithParticipants(id, "road-rage", dashboardNow.Add(-time.Hour), [2]accounts.RaceParticipant{{AccountID: human}, {BotName: "Bot"}}); err != nil {
			t.Fatal(err)
		}
	}
	dashboardRace(t, s, "drag", "2026-03-08 02:00", 2, 3, &accounts.RaceFinal{})
	q := analytics.Query{View: "overview", Range: "all", Mode: "road-rage", Opponent: "bots"}
	assertDashboard(t, s, q, `{"view":"overview","group":"day","zone":"UTC","previous":null,
 "current":{"accounts":3,"registrations":2,"races":2,"active":1,"completion":null,"averageDuration":null},
 "seen":{"day":1,"week":2,"month":2}}`)
	q.IncludeAdmins = true
	assertDashboard(t, s, q, `{"view":"overview","group":"month","zone":"UTC","previous":null,
 "current":{"accounts":4,"registrations":3,"races":3,"active":2,"completion":null,"averageDuration":null},
 "seen":{"day":1,"week":2,"month":2}}`)
	q.View = "players"
	q.Rank = "winRate"
	assertDashboard(t, s, q, `{"view":"players","group":"day","zone":"UTC","rank":"winRate","players":[]}`)
}

func TestDashboardCalendarEdges(t *testing.T) {
	s := dashboardStore(t)
	dashboardRace(t, s, "first", "2026-11-01 05:30", 3, 2, nil)
	dashboardRace(t, s, "second", "2026-11-01 06:30", 3, 2, nil)
	now := time.Date(2026, 11, 2, 4, 59, 0, 0, time.UTC)
	q := analytics.Query{View: "health", TimeZone: "America/New_York", Range: "today"}
	result, err := s.Analytics().Read(q, now)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(result)
	var response struct {
		Group  string
		Series []struct {
			At      int64
			Pending int
		}
	}
	if err = json.Unmarshal(data, &response); err != nil {
		t.Fatal(err)
	}
	if response.Group != "hour" || len(response.Series) != 25 || response.Series[1].Pending != 1 || response.Series[2].Pending != 1 || response.Series[2].At-response.Series[1].At != 3600000 {
		t.Fatalf("repeated 1 AM: %s", data)
	}
	// At midnight a closed 31-day custom range is still 31 days.
	q.Range = "custom"
	q.From = "2026-10-02"
	q.To = "2026-11-01"
	result, err = s.Analytics().Read(q, now.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	data, _ = json.Marshal(result)
	if err = json.Unmarshal(data, &response); err != nil {
		t.Fatal(err)
	}
	if response.Group != "day" || len(response.Series) != 31 {
		t.Fatalf("31 days: %s", data)
	}
}

func TestDashboardMidnightTransition(t *testing.T) {
	s := dashboardStore(t)
	// São Paulo skipped from 23:59 to 01:00 on November 4, 2018.
	dashboardRace(t, s, "late", "2018-11-04 02:30", 2, 3, nil)
	dashboardRace(t, s, "early", "2018-11-05 02:30", 2, 3, nil)
	result, err := s.Analytics().Read(analytics.Query{View: "health", Range: "custom", From: "2018-11-03", To: "2018-11-05", TimeZone: "America/Sao_Paulo"}, dashboardNow)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(result)
	var report struct {
		Series []struct {
			Pending int
			At      int64
		}
	}
	if err = json.Unmarshal(data, &report); err != nil {
		t.Fatal(err)
	}
	if len(report.Series) != 3 || report.Series[0].Pending != 1 || report.Series[1].Pending != 0 || report.Series[2].Pending != 1 || report.Series[1].At != time.Date(2018, 11, 4, 3, 0, 0, 0, time.UTC).UnixMilli() {
		t.Fatalf("midnight transition: %s", data)
	}
}
