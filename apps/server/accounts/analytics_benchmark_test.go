package accounts

import (
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

// BenchmarkAnalytics uses the production connection limit and file-backed WAL.
func BenchmarkAnalytics(b *testing.B) {
	s, err := Open(filepath.Join(b.TempDir(), "bench.sqlite"))
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	_, err = s.db.Exec(`
 CREATE TEMP TABLE sequence(n INTEGER PRIMARY KEY);
 INSERT INTO sequence WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<100000) SELECT n FROM seq;
 INSERT INTO accounts(id,username,password_hash) SELECT n,'Driver'||n,'unused' FROM sequence WHERE n<=5000;
 INSERT INTO account_activity SELECT id,1700000000+id,1797700000 FROM accounts;
 INSERT INTO sessions VALUES('benchmark',1,1900000000);
 INSERT INTO race_history SELECT n,CASE WHEN n%2=0 THEN 'drag-race' ELSE 'road-rage' END,1797768000000000-n*600000000,1797768060000000-n*600000000,60000000,0,'0' FROM sequence;
 INSERT INTO race_participant SELECT n,0,1+n%5000 FROM sequence;
 INSERT INTO race_participant SELECT n,1,CASE WHEN n%3!=0 THEN 1+(n+1)%5000 END FROM sequence;
 INSERT INTO race_bot SELECT n,1,'Bot' FROM sequence WHERE n%3=0;
 INSERT INTO chat_messages SELECT n,1+n%5000,1+(n+1)%5000,'test',n,1797768000000-n*600000 FROM sequence;
 INSERT INTO chat_challenges SELECT n,'run',n,n,1797768000000,n%2 FROM sequence WHERE n%5=0;
 `)
	if err != nil {
		b.Fatal(err)
	}
	for _, period := range []string{"7d", "all"} {
		for _, view := range []string{"overview", "engagement", "health", "players", "player", "social"} {
			q := AnalyticsQuery{View: view, Range: period, TimeZone: "America/New_York"}
			if view == "player" {
				q.PlayerID = 1
			}
			b.Run(period+"/"+view, func(b *testing.B) {
				for b.Loop() {
					if _, err := s.Analytics(q, now); err != nil {
						b.Fatal(err)
					}
				}
			})
		}
	}
	for _, load := range []bool{false, true} {
		b.Run(fmt.Sprintf("concurrent_%t", load), func(b *testing.B) {
			done := make(chan struct{})
			if load {
				stop := make(chan struct{})
				go func() {
					defer close(done)
					for {
						select {
						case <-stop:
							return
						default:
						}
						if _, err := s.Analytics(AnalyticsQuery{View: "engagement", Range: "all", TimeZone: "America/New_York"}, now); err != nil {
							b.Error(err)
							return
						}
					}
				}()
				defer func() { close(stop); <-done }()
				time.Sleep(10 * time.Millisecond)
			}
			var auth, write time.Duration
			for i := 0; b.Loop(); i++ {
				start := time.Now()
				if _, err := s.Session("benchmark", now); err != nil {
					b.Fatal(err)
				}
				auth += time.Since(start)
				start = time.Now()
				if err := s.StartRace(fmt.Sprintf("live-%t-%d", load, i), "drag-race", now, [2]int64{1, 2}); err != nil {
					b.Fatal(err)
				}
				write += time.Since(start)
			}
			b.ReportMetric(float64(auth.Microseconds())/float64(b.N), "us/auth")
			b.ReportMetric(float64(write.Microseconds())/float64(b.N), "us/start")
		})
	}
}
