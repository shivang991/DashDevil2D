import { useEffect, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";

import { adminAPI, type AnalyticsData, type Mode, type Rank } from "@/transport/account";
import {
  adminButton,
  adminInput,
  adminBack,
  adminEmpty,
  adminError,
  adminHeader,
} from "@/lib/uiUtils";
import { downloadAnalyticsCsv } from "@/lib/analyticsCsv";
import { Health, Players, Player, Social } from "./AnalyticsDetails";
import { EngagementReport, Summary } from "./AnalyticsCharts";

type Selection = {
  range: "today" | "7d" | "30d" | "all" | "custom";
  from: string;
  to: string;
  mode: "all" | Mode;
  opponent: "all" | "pvp" | "bots";
  admins: boolean;
};

type View = AnalyticsData["view"];
type FailureHandler = (error: unknown) => void;

const filterLabel = "grid gap-1 text-sm text-neutral-300 max-md:min-w-0 max-md:flex-auto";
const tabs = {
  overview: "Overview",
  engagement: "Engagement",
  health: "Game health",
  players: "Players",
  social: "Social",
};
const defaults: Selection = {
  range: "7d",
  from: "",
  to: "",
  mode: "all",
  opponent: "all",
  admins: false,
};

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
    <div className="flex flex-wrap items-end gap-3 border-b border-neutral-700 py-5">
      <label className={filterLabel}>
        Date range
        <select
          className={adminInput}
          value={filters.range}
          onChange={(e) => change({ range: e.target.value as Selection["range"] })}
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
          <label className={filterLabel}>
            From
            <input
              className={adminInput}
              type="date"
              value={filters.from}
              onChange={(e) => change({ from: e.target.value })}
            />
          </label>
          <label className={filterLabel}>
            To
            <input
              className={adminInput}
              type="date"
              value={filters.to}
              onChange={(e) => change({ to: e.target.value })}
            />
          </label>
        </>
      )}
      {!social && (
        <>
          <label className={filterLabel}>
            Mode
            <select
              className={adminInput}
              value={filters.mode}
              onChange={(e) => change({ mode: e.target.value as Selection["mode"] })}
            >
              <option value="all">All modes</option>
              <option value="drag-race">Drag Race</option>
              <option value="road-rage">Road Rage</option>
            </select>
          </label>
          <label className={filterLabel}>
            Opponent
            <select
              className={adminInput}
              value={filters.opponent}
              onChange={(e) => change({ opponent: e.target.value as Selection["opponent"] })}
            >
              <option value="all">All</option>
              <option value="pvp">PvP</option>
              <option value="bots">Bots</option>
            </select>
          </label>
        </>
      )}
      <label className="flex min-h-11 items-center gap-2 text-sm text-white">
        <input
          className="size-4 accent-blue-200"
          type="checkbox"
          checked={filters.admins}
          onChange={(e) => change({ admins: e.target.checked })}
        />{" "}
        Include admins
      </label>
      <button className={`${adminBack} ml-auto underline underline-offset-4`} onClick={reset}>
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
  onFailure,
  query,
  cache,
  children,
}: {
  onFailure: FailureHandler;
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
        onFailure(failure);
        if (active)
          setError(failure instanceof Error ? failure.message : "Unable to load analytics");
      },
    );
    return () => {
      active = false;
    };
  }, [query, cache, attempt, onFailure]);
  const refresh = () => {
    cache.delete(query);
    setResult(undefined);
    setError("");
    setAttempt((n) => n + 1);
  };
  return (
    <>
      <div className="my-4 flex flex-wrap items-center gap-2 md:justify-end">
        {result && (
          <span className="mr-auto text-sm text-neutral-400 max-md:w-full">
            Last updated {new Date(result.at).toLocaleTimeString()} · {result.data.zone}
          </span>
        )}
        <button className={adminButton} disabled={!result && !error} onClick={refresh}>
          <RefreshCw size={15} />
          Refresh
        </button>
        {result && (
          <button
            type="button"
            className={adminButton}
            onClick={() => downloadAnalyticsCsv(result.data)}
          >
            Export CSV
          </button>
        )}
      </div>
      {error ? (
        <p className={adminError} role="alert">
          {error}
        </p>
      ) : result ? (
        children(result.data)
      ) : (
        <p className={adminEmpty} role="status">
          Loading analytics…
        </p>
      )}
    </>
  );
}

export default function Analytics({
  active,
  onFailure,
}: {
  active: boolean;
  onFailure: FailureHandler;
}) {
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
    <section className="pb-18 tabular-nums">
      <header className={adminHeader}>
        <h1 className="flex items-center gap-3 font-sans text-2xl font-semibold tracking-tight md:text-3xl">
          Analytics
        </h1>
      </header>
      <nav className="flex flex-wrap items-center gap-2" aria-label="Analytics views">
        {Object.entries(tabs).map(([key, label]) => (
          <button
            key={key}
            className={`${adminButton} aria-pressed:bg-blue-200! aria-pressed:text-blue-950 aria-pressed:font-bold aria-pressed:enabled:hover:bg-blue-100!`}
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
        <Report key={query} query={query} cache={cache} onFailure={onFailure}>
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
