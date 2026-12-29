import { useEffect, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { adminAPI } from "@/transport/account";
import type { AnalyticsData, Filters, View, Rank } from "./types";
import { Health, Players, Player, Social } from "./Details";
import { EngagementReport } from "./Engagement";
import { Summary } from "./Metrics";
import { CsvExport } from "./CsvExport";
import "./Analytics.css";

const tabs = {
  overview: "Overview",
  engagement: "Engagement",
  health: "Game health",
  players: "Players",
  social: "Social",
};
const defaults: Omit<Filters, "zone"> = {
  range: "7d",
  from: "",
  to: "",
  mode: "all",
  opponent: "all",
  admins: false,
};
type Selection = typeof defaults;

function FilterBar({
  filters,
  social,
  change,
  reset,
}: {
  filters: Selection;
  social: boolean;
  change: (patch: Partial<Selection>) => void;
  reset: () => void;
}) {
  return (
    <div className="analytics-filters">
      <label>
        Date range
        <select
          value={filters.range}
          onChange={(e) => change({ range: e.target.value as Filters["range"] })}
        >
          <option value="today">Today</option>
          <option value="7d">7D</option>
          <option value="30d">30D</option>
          <option value="all">All time</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {filters.range === "custom" && (
        <>
          <label>
            From
            <input
              type="date"
              value={filters.from}
              onChange={(e) => change({ from: e.target.value })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={filters.to}
              onChange={(e) => change({ to: e.target.value })}
            />
          </label>
        </>
      )}
      {!social && (
        <>
          <label>
            Mode
            <select
              value={filters.mode}
              onChange={(e) => change({ mode: e.target.value as Filters["mode"] })}
            >
              <option value="all">All modes</option>
              <option value="drag-race">Drag Race</option>
              <option value="road-rage">Road Rage</option>
            </select>
          </label>
          <label>
            Opponent
            <select
              value={filters.opponent}
              onChange={(e) => change({ opponent: e.target.value as Filters["opponent"] })}
            >
              <option value="all">All</option>
              <option value="pvp">PvP</option>
              <option value="bots">Bots</option>
            </select>
          </label>
        </>
      )}
      <label className="analytics-toggle">
        <input
          type="checkbox"
          checked={filters.admins}
          onChange={(e) => change({ admins: e.target.checked })}
        />{" "}
        Include admins
      </label>
      <button className="admin-text-button" onClick={reset}>
        Reset filters
      </button>
    </div>
  );
}

type Snapshot = { data: AnalyticsData; at: number };
type Cache = Map<string, { expires: number; pending: Promise<Snapshot> }>;

// Shared by the tabs in one mounted AdminScreen. The account-keyed App subtree
// drops this map on sign-out, account switch or loss of admin privileges.
function read(cache: Cache, query: string) {
  const now = Date.now();
  for (const [key, item] of cache) if (item.expires <= now) cache.delete(key);
  const hit = cache.get(query);
  if (hit) return hit.pending;
  const pending = adminAPI.analytics(query).then((data) => ({ data, at: Date.now() }));
  const item = { pending, expires: Infinity };
  cache.set(query, item);
  pending.then(
    ({ at }) => {
      item.expires = at + 60_000;
    },
    () => cache.delete(query),
  );
  return pending;
}

function Report({
  query,
  cache,
  children,
}: {
  query: string;
  cache: Cache;
  children: (data: AnalyticsData) => ReactNode;
}) {
  const [result, setResult] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    read(cache, query).then(
      (response) => {
        if (active) setResult(response);
      },
      (failure) => {
        if (active)
          setError(failure instanceof Error ? failure.message : "Unable to load analytics");
      },
    );
    return () => {
      active = false;
    };
  }, [query, cache, attempt]);
  const refresh = () => {
    cache.delete(query);
    setResult(undefined);
    setError("");
    setAttempt((n) => n + 1);
  };
  return (
    <>
      <div className="analytics-actions">
        {result && (
          <span>
            Last updated {new Date(result.at).toLocaleTimeString()} · {result.data.zone}
          </span>
        )}
        <button className="admin-button" disabled={!result && !error} onClick={refresh}>
          <RefreshCw size={15} />
          Refresh
        </button>
        {result && <CsvExport data={result.data} />}
      </div>
      {error ? (
        <p className="admin-error" role="alert">
          {error}
        </p>
      ) : result ? (
        children(result.data)
      ) : (
        <p className="admin-empty" role="status">
          Loading analytics…
        </p>
      )}
    </>
  );
}

export default function Analytics({ active }: { active: boolean }) {
  const [cache] = useState<Cache>(() => new Map());
  const [view, setView] = useState<View>("overview");
  const [filters, setFilters] = useState(defaults);
  const [rank, setRank] = useState<Rank>("races");
  const [page, setPage] = useState(1);
  const [player, setPlayer] = useState<number>();
  if (!active) return null;
  function change(patch: Partial<Selection>) {
    setFilters({ ...filters, ...patch });
    setPage(1);
  }
  const { range, from, to, mode, opponent, admins } = filters;
  function onDate(start: string, end: string) {
    const today = new Date().toLocaleDateString("sv-SE");
    const upper = range === "custom" ? to : today;
    change({
      range: "custom",
      from: range === "custom" && start < from ? from : start,
      to: end > upper ? upper : end,
    });
  }
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const params = new URLSearchParams({ range, zone, admins: String(admins) });
  if (range === "custom") {
    params.set("from", from);
    params.set("to", to);
  }
  if (view !== "social") {
    params.set("mode", mode);
    params.set("opponent", opponent);
  }
  if (view === "players") params.set("rank", rank);
  if (view === "player") params.set("page", String(page));
  const query = (view === "player" ? "players/" + player : view) + "?" + params;
  return (
    <section className="analytics">
      <header className="admin-header">
        <h1>Analytics</h1>
      </header>
      <nav aria-label="Analytics views">
        {Object.entries(tabs).map(([key, label]) => (
          <button
            key={key}
            className="admin-button"
            aria-pressed={view === key || (view === "player" && key === "players")}
            onClick={() => setView(key as View)}
          >
            {label}
          </button>
        ))}
      </nav>
      <FilterBar
        filters={filters}
        social={view === "social"}
        change={change}
        reset={() => {
          change(defaults);
          setRank("races");
          setPlayer(undefined);
          if (view === "player") setView("players");
        }}
      />
      {range === "custom" && (!from || !to || from > to) ? (
        <p role="status">Select a start and end date in order.</p>
      ) : (
        <Report key={query} query={query} cache={cache}>
          {(data) => {
            switch (data.view) {
              case "overview":
                return <Summary data={data} />;
              case "engagement":
                return (
                  <EngagementReport
                    data={data}
                    onMode={(mode) => change({ mode })}
                    onDate={onDate}
                  />
                );
              case "social":
                return <Social data={data} onDate={onDate} />;
              case "health":
                return <Health data={data} onDate={onDate} />;
              case "players":
                return (
                  <Players
                    data={data}
                    rank={rank}
                    onRank={setRank}
                    onPlayer={(id) => {
                      setPlayer(id);
                      setPage(1);
                      setView("player");
                    }}
                  />
                );
              case "player":
                return (
                  <Player
                    data={data}
                    page={page}
                    onPage={setPage}
                    onDate={onDate}
                    onMode={(mode) => change({ mode })}
                    onBack={() => setView("players")}
                  />
                );
              default:
                return null;
            }
          }}
        </Report>
      )}
    </section>
  );
}
