import { duration, percent } from "./format";
import type { Metrics, Overview } from "./types";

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
    <div className="analytics-metric">
      <div>{label}</div>
      <strong>{value.toLocaleString()}</strong>
      {trend !== undefined && (
        <span title="Change from previous period">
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
      <div className="analytics-cards analytics-summary">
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
        <p className="analytics-note">Changes compare the same portion of the previous period.</p>
      )}
      <section className="analytics-panel">
        <h2>Accounts seen</h2>
        <p className="analytics-note">
          Latest authenticated activity, independent of date and race filters.
        </p>
        <div className="analytics-cards">
          <Metric label="Last 24 hours" value={seen.day} />
          <Metric label="Last 7 days" value={seen.week} />
          <Metric label="Last 30 days" value={seen.month} />
        </div>
      </section>
    </>
  );
}
