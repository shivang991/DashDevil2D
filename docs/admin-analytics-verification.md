# Admin analytics verification

Run `go test ./analytics ./accounthttp -run 'TestDashboard|TestAdminAnalyticsAccess'` from `apps/server` to verify counts, filters and access.

## Performance

Apple M2, Go 1.27.4, file-backed SQLite with WAL and one connection. Each run seeds 5,000 accounts, 100,000 two-seat rounds over about 694 days and 100,000 messages including 20,000 challenges. The table shows mean milliseconds per analytics read across three iterations, excluding seeding, HTTP, JSON encoding and browser rendering.

| View           |    7D | All time |
| -------------- | ----: | -------: |
| Overview       |  39.9 |    490.3 |
| Engagement     | 475.9 |    583.8 |
| Game health    |  41.6 |    551.3 |
| Players        |  39.8 |    468.7 |
| Player details |   8.2 |     24.7 |
| Social         |  26.7 |    171.3 |

Engagement reads earlier starts even for 7D to find each racer's first recorded race. Batches release SQLite between reads. Under continuous All time Engagement queries, mean session lookup including activity update rose from 0.031 to 1.022 ms and race start from 0.132 to 0.610 ms over 200 pairs. Earlier larger batches measured 26.7 and 12.2 ms under load. Machine load varied between runs. These local averages do not bound tail latency. Concurrent writes may appear between batches.

Run from `apps/server`.

```sh
go test ./analytics -run '^$' -bench 'BenchmarkAnalytics/(7d|all)' -benchtime=3x
go test ./analytics -run '^$' -bench 'BenchmarkAnalytics/concurrent' -benchtime=200x
```

## Browser checks

- Run `pnpm exec playwright test analytics` from `apps/client`. Sixteen Chrome checks passed with fixture responses, including ranking, details, history pagination, filters, refresh, cache isolation, denied access and CSV downloads. Reviewed Overview at 1280 and 375 pixels. At 375 pixels cards wrap and the leaderboard scrolls horizontally.
- Run `node apps/client/scripts/transport.mjs --test --admin` from the root for the live Go and Chrome checks. The analytics scenario signs in and downloads CSV from all five tabs. Seeded Go tests cover the calculations independently.
- CSV uses the loaded report without another request. Time series show local bucket starts. Repeated hours include offsets. Rates are fractions, durations are seconds and blank fields indicate unavailable values. Player detail exports the activity chart and both mode totals across the selected range. Leaderboards include every ranked row.
- Both live admin checks passed. The password-reset check verifies sign-out directly because signed-out drivers can still practice against bots.
- Build Storybook with `pnpm build:storybook` at the root. From `apps/client`, `pnpm exec playwright test -c playwright.storybook.config.ts -g 'Admin|Analytics|empty analytics'` passed 26 checks.
