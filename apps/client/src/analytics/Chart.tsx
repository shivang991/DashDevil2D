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
import { percent as rate } from "./format";
import type { AnalyticsData } from "./types";

export type DateSelection = (from: string, to: string) => void;
type Group = AnalyticsData["group"];
const colors = ["#b6d7ff", "#73dfb1", "#ffb776", "#e2a8fc"];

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
  percent = false,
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
    percent ? rate(n) : (n?.toLocaleString(undefined, { maximumFractionDigits: 2 }) ?? "—");
  function select(at: number) {
    const day = new Date(at);
    const from = localDate(day);
    if (group === "week") day.setDate(day.getDate() + ((7 - day.getDay()) % 7));
    if (group === "month") day.setMonth(day.getMonth() + 1, 0);
    onDate(from, localDate(day));
  }
  return (
    <section className="analytics-panel" aria-label={title}>
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="analytics-note">No data for this period.</p>
      ) : (
        <ResponsiveContainer width="100%" height={250}>
          <LineChart
            data={rows}
            style={{ cursor: "pointer", fontSize: 12 }}
            margin={{ top: 12, right: 18, bottom: 4 }}
            onClick={({ activeLabel }) => {
              if (typeof activeLabel === "number") select(activeLabel);
            }}
          >
            <CartesianGrid vertical={false} stroke="var(--admin-border)" />
            <XAxis
              dataKey="at"
              minTickGap={20}
              stroke="var(--admin-muted)"
              tickLine={false}
              tickFormatter={(at) => tick.format(at)}
              onClick={({ value }) => select(Number(value))}
            />
            <YAxis
              width="auto"
              stroke="var(--admin-muted)"
              axisLine={false}
              tickLine={false}
              allowDecimals={percent || fractional}
              tickFormatter={value}
              domain={percent ? [0, 1] : [0, "auto"]}
            />
            <Tooltip
              isAnimationActive={false}
              filterNull={false}
              labelFormatter={(at) => full.format(Number(at))}
              formatter={(n) => value(typeof n === "number" ? n : null)}
              contentStyle={{
                background: "var(--admin-surface)",
                border: "1px solid var(--admin-border)",
                borderRadius: 6,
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
    </section>
  );
}
