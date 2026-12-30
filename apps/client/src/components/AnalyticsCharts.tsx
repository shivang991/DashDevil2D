import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import type { ReactNode } from "react";
import { duration, percent } from "@/lib/formatUtils";
import type { AnalyticsData, Engagement, Mode, Metrics, Overview } from "@/transport/account";

const card = "min-w-0 rounded-lg border border-neutral-700 bg-neutral-900 p-3.5 md:p-5";

export function Panel({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} data-panel className={card}>
      <header className="mb-2 flex flex-wrap items-center justify-between gap-2.5">
        <h2 className="font-sans text-lg font-semibold wrap-anywhere">{title}</h2>
        {actions}
      </header>
      {children}
    </section>
  );
}

export type DateSelection = (from: string, to: string) => void;
type Group = AnalyticsData["group"];
const colors = [
  "var(--color-blue-200)",
  "var(--color-emerald-300)",
  "var(--color-orange-300)",
  "var(--color-purple-300)",
];

function localDate(day: Date) {
  return [
    day.getFullYear(),
    String(day.getMonth() + 1).padStart(2, "0"),
    String(day.getDate()).padStart(2, "0"),
  ].join("-");
}

export function Chart<T extends { at: number }>({
  title,
  rows,
  series,
  group,
  onDate,
  percent: showPercent = false,
  fractional = false,
}: {
  title: string;
  rows: T[];
  series: Partial<Record<Exclude<keyof T, "at">, string>>;
  group: Group;
  onDate: DateSelection;
  percent?: boolean;
  fractional?: boolean;
}) {
  const tick = new Intl.DateTimeFormat(
    undefined,
    group === "hour"
      ? { hour: "numeric" }
      : group === "month"
        ? { month: "short", year: "2-digit" }
        : { month: "short", day: "numeric" },
  );
  const full = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    ...(group === "hour" ? { timeStyle: "long" } : {}),
  });
  const value = (n: number | null) =>
    showPercent ? percent(n) : (n?.toLocaleString(undefined, { maximumFractionDigits: 2 }) ?? "—");
  function select(at: number) {
    const day = new Date(at);
    const from = localDate(day);
    if (group === "week") day.setDate(day.getDate() + ((7 - day.getDay()) % 7));
    if (group === "month") day.setMonth(day.getMonth() + 1, 0);
    onDate(from, localDate(day));
  }
  return (
    <Panel title={title}>
      {rows.length === 0 ? (
        <p className="mb-5 text-sm text-neutral-400">No data for this period.</p>
      ) : (
        <ResponsiveContainer width="100%" height={250}>
          <LineChart
            data={rows}
            className="cursor-pointer text-xs"
            margin={{ top: 12, right: 18, bottom: 4 }}
            onClick={({ activeLabel }) => {
              if (typeof activeLabel === "number") select(activeLabel);
            }}
          >
            <CartesianGrid vertical={false} stroke="var(--color-neutral-700)" />
            <XAxis
              dataKey="at"
              minTickGap={20}
              stroke="var(--color-neutral-400)"
              tickLine={false}
              tickFormatter={(at) => tick.format(at)}
              onClick={({ value }) => select(Number(value))}
            />
            <YAxis
              width="auto"
              stroke="var(--color-neutral-400)"
              axisLine={false}
              tickLine={false}
              allowDecimals={showPercent || fractional}
              tickFormatter={value}
              domain={showPercent ? [0, 1] : [0, "auto"]}
            />
            <Tooltip
              isAnimationActive={false}
              filterNull={false}
              labelFormatter={(at) => full.format(Number(at))}
              formatter={(n) => value(typeof n === "number" ? n : null)}
              contentStyle={{
                background: "var(--color-neutral-900)",
                border: "1px solid var(--color-neutral-700)",
                borderRadius: "var(--radius-md)",
              }}
            />
            <Legend iconType="plainline" />
            {Object.keys(series).map((key, i) => (
              <Line
                key={key}
                dataKey={key}
                name={series[key as Exclude<keyof T, "at">]}
                stroke={colors[i]}
                strokeWidth={2}
                dot={rows.length <= 31 ? { r: 2 } : false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}
    </Panel>
  );
}

export function Metric({
  label,
  value,
  trend,
}: {
  label: string;
  value: string | number;
  trend?: number | null;
}) {
  return (
    <div
      className={`${card} wrap-anywhere text-neutral-300 in-data-panel:border-0 in-data-panel:p-0`}
    >
      <div>{label}</div>
      <strong className="mt-2 mr-3 inline-block text-xl font-semibold tracking-tight text-white md:text-2xl">
        {value.toLocaleString()}
      </strong>
      {trend !== undefined && (
        <span className="text-sm text-blue-200" title="Change from previous period">
          {trend !== null && trend > 0 ? "+" : ""}
          {percent(trend)}
        </span>
      )}
    </div>
  );
}

export function Summary({ data }: { data: Overview }) {
  const { current, previous, seen } = data;
  function change(key: keyof Metrics) {
    if (!previous) return undefined;
    const before = previous[key],
      after = current[key];
    return before && after !== null ? (after - before) / before : null;
  }
  return (
    <>
      <div className="my-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Metric label="Total accounts" value={current.accounts} trend={change("accounts")} />
        <Metric label="Active racers" value={current.active} trend={change("active")} />
        <Metric
          label="New accounts"
          value={current.registrations}
          trend={change("registrations")}
        />
        <Metric label="Races played" value={current.races} trend={change("races")} />
        <Metric
          label="Completion rate"
          value={percent(current.completion)}
          trend={change("completion")}
        />
        <Metric
          label="Average race duration"
          value={duration(current.averageDuration)}
          trend={change("averageDuration")}
        />
      </div>
      {previous && (
        <p className="mb-5 text-sm text-neutral-400">
          Changes compare the same portion of the previous period.
        </p>
      )}
      <Panel title="Accounts seen">
        <p className="mb-5 text-sm text-neutral-400">
          Latest authenticated activity, independent of date and race filters.
        </p>
        <div className="my-4 grid grid-cols-2 gap-3 last:mb-0 md:grid-cols-3">
          <Metric label="Last 24 hours" value={seen.day} />
          <Metric label="Last 7 days" value={seen.week} />
          <Metric label="Last 30 days" value={seen.month} />
        </div>
      </Panel>
    </>
  );
}
const heatColors = [
  "text-neutral-200",
  "bg-blue-300/20 text-neutral-200",
  "bg-blue-300/40 text-white",
  "bg-blue-300/60 text-neutral-950",
  "bg-blue-300/80 text-neutral-950",
  "bg-blue-300 text-neutral-950",
];

function Heatmap({ cells }: { cells: Engagement["heatmap"] }) {
  const counts = new Map(cells.map((cell) => [cell.weekday * 24 + cell.hour, cell.races]));
  const peak = Math.max(0, ...counts.values());
  const hours = Array.from({ length: 24 }, (_, i) => i);
  return (
    <Panel title="Race starts by local time">
      <p className="mb-5 text-sm text-neutral-400">
        Darker cells mean fewer races. Peak {peak.toLocaleString()} races.
      </p>
      <div className="max-w-full overflow-x-auto">
        <table
          className="w-full border-collapse text-center text-xs whitespace-nowrap"
          aria-label="Races by weekday and hour"
        >
          <thead>
            <tr className="*:min-w-8 *:border-2 *:border-neutral-900 *:px-1 *:py-2">
              <th className="text-left text-neutral-400 font-normal" scope="col">
                Day
              </th>
              {hours.map((hour) => (
                <th className="text-neutral-400 font-normal" key={hour} scope="col">
                  {hour}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, i) => (
              <tr className="*:min-w-8 *:border-2 *:border-neutral-900 *:px-1 *:py-2" key={day}>
                <th className="text-left text-neutral-400 font-normal" scope="row">
                  {day}
                </th>
                {hours.map((hour) => {
                  const races = counts.get(i * 24 + hour) ?? 0;
                  return (
                    <td
                      key={hour}
                      title={`${day} ${hour}:00 · ${races} races`}
                      className={
                        heatColors[peak ? Math.ceil((races / peak) * (heatColors.length - 1)) : 0]
                      }
                    >
                      {races}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

export function EngagementReport({
  data,
  onMode,
  onDate,
}: {
  data: Engagement;
  onMode: (mode: Mode) => void;
  onDate: DateSelection;
}) {
  const chart = { rows: data.series, group: data.group, onDate };
  const total = data.pvp + data.bots;
  return (
    <>
      {!total && <p className="mb-5 text-sm text-neutral-400">No races for these filters.</p>}
      <div className="my-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <Chart
          {...chart}
          title="Racing activity"
          series={{ active: "Active racers", races: "Races" }}
        />
        <Chart
          {...chart}
          title="New vs returning racers"
          series={{ newRacers: "New", returning: "Returning" }}
        />
        <Chart {...chart} title="Account growth" series={{ registrations: "New accounts" }} />
        <Chart
          {...chart}
          title="Races per active racer"
          series={{ perRacer: "Races per active racer" }}
          fractional
        />
      </div>
      <Panel title="Racer retention">
        <p className="mb-5 text-sm text-neutral-400">
          Racers who returned exactly 1, 7 or 30 days after their first race. Only complete return
          days count.
        </p>
        <div className="my-4 grid grid-cols-2 gap-3 last:mb-0 md:grid-cols-3">
          {data.retention.map(({ day, eligible, returned }) => (
            <div key={day}>
              <Metric label={"D" + day} value={percent(eligible ? returned / eligible : null)} />
              <small>{eligible.toLocaleString()} eligible</small>
            </div>
          ))}
        </div>
      </Panel>
      <div className="my-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <ModePopularity modes={data.modes} onMode={onMode} />
        <Panel title="Opponents">
          <div className="my-4 grid grid-cols-2 gap-3 last:mb-0 md:grid-cols-3">
            <Metric label="PvP races" value={data.pvp} />
            <Metric label="Bot races" value={data.bots} />
            <Metric label="Human win rate vs bots" value={percent(data.botWinRate)} />
          </div>
        </Panel>
      </div>
      <div className="my-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel title="Guest vs bot">
          <div className="grid grid-cols-2 gap-3">
            <Metric label="Total races" value={data.guests.races} />
            <Metric label="Completed" value={data.guests.completed} />
            <Metric label="Forfeits" value={data.guests.forfeits} />
            <Metric label="Disconnects" value={data.guests.disconnects} />
            <Metric label="Guest win rate" value={percent(data.guests.winRate)} />
            <Metric label="Average duration" value={duration(data.guests.averageDuration)} />
            <Metric label="Drag Race" value={data.guests.modes["drag-race"]} />
            <Metric label="Road Rage" value={data.guests.modes["road-rage"]} />
          </div>
        </Panel>
        <Chart {...chart} title="Guest races over time" series={{ guestRaces: "Guest races" }} />
      </div>
      <Heatmap cells={data.heatmap} />
    </>
  );
}

export function ModePopularity({
  modes,
  onMode,
}: {
  modes: Record<Mode, number>;
  onMode: (mode: Mode) => void;
}) {
  const total = modes["drag-race"] + modes["road-rage"];
  return (
    <Panel title="Mode popularity">
      {(["drag-race", "road-rage"] as const).map((mode) => {
        const count = modes[mode];
        return (
          <button
            key={mode}
            className="flex w-full cursor-pointer flex-wrap justify-between gap-2 py-3 text-left hover:text-blue-200"
            onClick={() => onMode(mode)}
          >
            <span>{mode === "drag-race" ? "Drag Race" : "Road Rage"}</span>
            <span>{count.toLocaleString()} races</span>
            <span className="w-full bg-neutral-700">
              <span
                className={
                  mode === "drag-race" ? "block h-2 bg-blue-200" : "block h-2 bg-emerald-300"
                }
                style={{ width: (total ? (100 * count) / total : 0) + "%" }}
              />
            </span>
          </button>
        );
      })}
    </Panel>
  );
}
