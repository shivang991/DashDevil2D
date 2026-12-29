# Admin analytics

Draft · Agreed scope

Prioritize engagement, retention and player preferences. Show game health second.
Use existing data only. No new tracking, migrations or external analytics.

- Add Analytics beside Users in Admin. Users remains the default.
- Open a player's race history, performance and activity from their name.
- Offer Today, 7D (default), 30D, All time and custom dates. Compare with the previous period where available.
- Exclude admins by default. Provide an Include admins toggle.

Race history covers Drag Race and Road Rage, including bot opponents. Long Drive has no recorded race history. Last seen only captures the latest authenticated activity.

## Counting rules

- Use the browser's local time zone for date boundaries and chart labels.
- Count distinct accounts starting a round as active racers. Show accounts seen separately.
- Split active racers into new and returning racers. Measure returns on local calendar days 1, 7 and 30 after the first recorded race.
- Include bot races by default. Offer All, PvP and Bots filters.
- Keep mixed admin and regular player races when excluding admins. Count only the regular player's statistics.
- Retain deleted accounts' races in aggregate totals. Omit anonymous participants from unique racer counts and leaderboards.
- Separate normal endings, forfeits, abandoned and ongoing rounds. Divide normal endings by all concluded rounds for completion rate.
- Divide wins by wins plus losses plus ties. Include forfeit results. Exclude abandoned and ongoing rounds.

## Dashboard

| Tab | Contents |
| --- | --- |
| Overview | Six cards showing total accounts, active racers, new accounts, races played, completion rate and average race duration. Show percentage changes where supported. |
| Engagement | Daily active racers and races, new vs returning racers, account growth, races per active racer, retention, mode popularity, PvP vs bots, human win rate against bots and a weekday × hour activity heatmap. |
| Game health | Completion and breakdown of round endings, with ongoing rounds separate. |
| Players | Rank by races, wins, win rate or total racing time. Require at least 10 decided or tied races for the win rate ranking. |
| Social | Message volume, unique senders, challenges sent and acceptance rate. Never expose message contents. |

Selecting a player opens a dedicated view with account age, last seen, wins, losses, ties, forfeits, race activity timeline, mode preferences, PvP and bot performance, frequent opponents, total racing time and paginated race history.

## Interaction and layout

- Match existing game typography, colors and controls in a denser desktop-first layout. Apply state changes immediately. Keep phones usable with wrapping cards, stacked charts and horizontally scrollable tables. No dedicated mobile layout.
- Lazy-load Recharts with Analytics. Use responsive charts, legends and tooltips. Disable chart animations.
- Preserve date, opponent, mode and admin filters across tabs and player details. Apply only relevant filters. Select a date or mode on a chart to filter. Provide a reset button.
- Fetch on opening and filter changes. Show last updated and manual refresh. No polling.
- Group Today by hour, other ranges through 31 days by day, through one year by week and longer ranges by month.
- Export filtered charts and leaderboards as CSV.

## Data accuracy

- Count a self-race once for engagement. Exclude it from competitive statistics.
- For each retention interval, include only cohorts whose return day has fully elapsed. Show the eligible sample size.
- Chart registrations with known creation dates. Omit unknown dates and show no deleted-data tooltip.
- Show accounts seen in rolling 24-hour, 7-day and 30-day windows, independent of the date picker. No historical comparisons for these counts.
- Include known durations from forfeits and abandonments in racing time. Exclude unknown durations from averages.
- Count ordinary messages and challenges separately. Group acceptance by the challenge send date.
- Compare equivalent elapsed portions of adjacent periods in browser-local time. Today at 3 PM compares with yesterday through 3 PM. Skip All time comparisons.
- Display measured zero as 0 and unavailable values as an em dash.

## Architecture

- Give all existing admins the same access. Reuse admin authorization on every request. Release the shared authentication lock before aggregation, preserving existing protections for admin mutations.
- Fetch each tab and player detail on demand through separate read-only endpoints. Pass the browser's time zone so local calendar boundaries follow daylight saving changes.
- Cache responses in memory for 60 seconds per admin, view, filter set, time zone and page. Clear on sign-out or loss of access. Manual refresh bypasses the cache. No server cache.
- Keep the SQLite schema unchanged, including indexes. Benchmark large datasets and check contention with authentication and race writes on the shared connection.

## Delivery

1. Build aggregation and admin endpoints. Test counts, outcomes, missing data, authorization, time zones and daylight saving boundaries.
2. Build the dashboard shell, Overview and Engagement. Cover filters and loading, empty, error and populated states in Storybook and browser tests.
3. Add Game health, Players, Social and player details. Verify rankings, pagination, drill-downs and filter persistence.
4. Add and test CSV exports. Benchmark queries and polish desktop layouts. Check basic phone usability.
