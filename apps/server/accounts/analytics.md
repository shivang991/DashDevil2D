# Admin analytics API

Each read under `/api/account/admin/analytics/` checks the session and existing admin permission. A missing session returns 401. Non-admin and temporary-password sessions get 403. Invalid filters return 400. A hidden or unknown player returns 404. The server sends `Cache-Control: no-store`. It releases the authentication lock before aggregation and yields the single SQLite connection between batches. Concurrent writes may appear between batches. Refresh after a round finishes to see its final status.

Example request

```http
GET /api/account/admin/analytics/players?range=7d&zone=America%2FNew_York&mode=drag-race&opponent=pvp&admins=false&rank=wins
```

| Query | Values |
| --- | --- |
| `zone` | Browser IANA time zone. Defaults to UTC. |
| `range` | `today`, `7d` (default), `30d`, `all`, `custom`. Presets include today. Custom requires inclusive local `from` and `to` dates in YYYY-MM-DD format through today. |
| `mode` | `all` (default), `drag-race`, `road-rage`. Applies to races only. |
| `opponent` | `all` (default), `pvp`, `bots`. Applies to races only. |
| `admins` | `false` (default) excludes admin accounts, their sent messages and rounds without other human participants. `true` includes admins. |
| `rank` | Players only. `races` (default), `wins`, `winRate`, `duration`. |
| `page` | Player history only. One-based, 20 per page. |

## Responses

[TypeScript definitions](../../client/src/analytics/types.ts) describe every JSON field. [Go fixtures](analytics_test.go) include seeded data and example JSON for all six responses. [Overview and Engagement](../../client/src/stories/analyticsFixtures.ts) and [detail fixtures](../../client/src/stories/analyticsDetailsFixtures.ts) exercise the client.

All responses include `view`, `zone` and `group`. Series points carry `at`, the inclusive start of the bucket. Times use Unix milliseconds, durations use seconds and rates are fractions. Missing values use JSON null. Empty counts use zero. Today uses absolute hours so repeated hours have separate timestamps. Other ranges group by day through 31 days, then Monday weeks through one calendar year, then calendar months. The first bucket starts at the selected range boundary.

| GET suffix | Returned data |
| --- | --- |
| `overview` | `current` and `previous` each give accounts at period end, distinct active racers, known registrations, race starts, completion and average known duration. Unknown creation dates contribute only to account totals. Previous compares the same local cutoff one window earlier or is null for All time. `seen` counts latest authenticated activity in rolling 24-hour, 7-day and 30-day windows. |
| `engagement` | `series` gives active, new and returning racers per bucket, races, known registrations and races per active racer. First recorded activity is lifetime. `retention` gives eligible and returned counts for exact local days 1, 7 and 30 after first activity. Only completed return days qualify. `modes`, `pvp`, `bots`, human `botWinRate` and sparse `heatmap` use filtered starts. Sunday is weekday 0. Missing cells have zero races. |
| `health` | Totals and `series` split normal, forfeits, abandoned and pending. Completion divides normal endings by all concluded rounds. `reasons` counts terminal reasons across the selection. |
| `players` | `rank` and all matching `players`, descending then by name. Each has id, name, races, wins, losses, ties, win rate and known duration. Win rate ranking requires ten wins, losses or ties combined. Forfeits contribute wins and losses. Self-races contribute one start and duration only. |
| `players/:id` | `view` is `player`. Extends a ranked row with creation and last seen times, own forfeits, starts by bucket, mode preferences, PvP and bot performance, frequent opponents, page, total and history ordered by start then race ID descending. History includes start, mode, opponent, result and known duration. |
| `social` | Totals and `series` count ordinary messages and their unique senders separately from challenges. Acceptance divides accepted challenges by challenges sent in each interval. Message bodies never enter the query. |

Race timestamps and durations originate in microseconds, chat in milliseconds and account activity in seconds. Deleted racers remain in aggregate starts and known outcomes, without individual rankings or distinct account counts. Missing restart durations never become zero-duration races.

Run `go test ./accounts ./accounthttp -run 'TestDashboard|TestAdminAnalyticsAccess'` from `apps/server`.
