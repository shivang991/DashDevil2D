import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ModePopularity, Chart, Metric, Panel, type DateSelection } from "./AnalyticsCharts";
import { adminInput, adminPagination, adminButton, adminBack, adminEmpty } from "@/lib/uiUtils";
import { duration, percent } from "@/lib/formatUtils";
import type * as Data from "@/transport/account";

const table = "w-full border-collapse text-right whitespace-nowrap tabular-nums";
const row = "*:px-3 *:py-2.5 *:first:pl-0 *:first:text-left *:last:pr-0";
export function Health({ data, onDate }: { data: Data.Health; onDate: DateSelection }) {
  const reasons = Object.entries(data.reasons).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <div className="my-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Metric label="Completion rate" value={percent(data.completion)} />
        <Metric label="Normal endings" value={data.normal} />
        <Metric label="Forfeits" value={data.forfeits} />
        <Metric label="Abandoned" value={data.abandoned} />
        <Metric label="Pending" value={data.pending} />
      </div>
      <p className="mb-5 text-sm text-neutral-400">
        Completion measures normal endings across concluded rounds. Pending rounds are excluded.
      </p>
      <div className="my-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <Chart
          title="Concluded rounds"
          rows={data.series}
          group={data.group}
          onDate={onDate}
          series={{ normal: "Normal", forfeits: "Forfeits", abandoned: "Abandoned" }}
        />
        <Panel title="Why rounds ended">
          {reasons.length === 0 ? (
            <p className="mb-5 text-sm text-neutral-400">No concluded rounds for these filters.</p>
          ) : (
            <div className="max-w-full overflow-x-auto">
              <table className={table} aria-label="End reasons">
                <thead className="border-b border-neutral-700 text-neutral-400">
                  <tr className={row}>
                    <th className="font-normal">Reason</th>
                    <th className="font-normal">Rounds</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-700 *:hover:bg-white/5">
                  {reasons.map(([name, count]) => (
                    <tr className={row} key={name}>
                      <td>{name}</td>
                      <td>{count.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

function PerformanceColumns() {
  return (
    <>
      <th className="font-normal">Races</th>
      <th className="font-normal">Wins</th>
      <th className="font-normal">Losses</th>
      <th className="font-normal">Ties</th>
      <th className="font-normal">Win rate</th>
    </>
  );
}
function PerformanceCells({ stats }: { stats: Data.Performance }) {
  return (
    <>
      <td>{stats.races.toLocaleString()}</td>
      <td>{stats.wins.toLocaleString()}</td>
      <td>{stats.losses.toLocaleString()}</td>
      <td>{stats.ties.toLocaleString()}</td>
      <td>{percent(stats.winRate)}</td>
    </>
  );
}

export function Players({
  data,
  rank,
  onRank,
  onPlayer,
}: {
  data: Data.Players;
  rank: Data.Rank;
  onRank: (rank: Data.Rank) => void;
  onPlayer: (id: number) => void;
}) {
  return (
    <Panel
      title="Leaderboard"
      actions={
        <label className="flex items-center gap-2.5">
          Rank by
          <select
            className={adminInput}
            value={rank}
            onChange={(e) => onRank(e.target.value as Data.Rank)}
          >
            <option value="races">Races</option>
            <option value="wins">Wins</option>
            <option value="winRate">Win rate</option>
            <option value="duration">Racing time</option>
          </select>
        </label>
      }
    >
      {rank === "winRate" && (
        <p className="mb-5 text-sm text-neutral-400">
          Requires at least 10 decided or tied rounds for these filters.
        </p>
      )}
      {data.players.length === 0 ? (
        <p className="mb-5 text-sm text-neutral-400">
          No racers qualify. Try a longer date range or reset the filters.
        </p>
      ) : (
        <div className="max-w-full overflow-x-auto">
          <table className={table} aria-label="Leaderboard">
            <thead className="border-b border-neutral-700 text-neutral-400">
              <tr className={row}>
                <th className="font-normal">Rank</th>
                <th className="text-left font-normal">Player</th>
                <PerformanceColumns />
                <th className="font-normal">Racing time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-700 *:hover:bg-white/5">
              {data.players.map((racer, i) => (
                <tr className={row} key={racer.id}>
                  <td>{(i + 1).toLocaleString()}</td>
                  <td className="text-left">
                    <button
                      className="min-h-8 cursor-pointer text-blue-200 underline-offset-4 hover:underline"
                      onClick={() => onPlayer(racer.id)}
                    >
                      {racer.name}
                    </button>
                  </td>
                  <PerformanceCells stats={racer} />
                  <td>{duration(racer.duration)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function RaceHistory({
  data,
  page,
  onPage,
}: {
  data: Data.Player;
  page: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.ceil(data.total / 20);
  return (
    <Panel title="Race history">
      {data.history.length === 0 ? (
        <p className="mb-5 text-sm text-neutral-400">No races on this page.</p>
      ) : (
        <div className="max-w-full overflow-x-auto">
          <table className={table} aria-label="Race history">
            <thead className="border-b border-neutral-700 text-neutral-400">
              <tr className={row}>
                <th className="font-normal">Start time</th>
                <th className="font-normal">Mode</th>
                <th className="font-normal">Opponent</th>
                <th className="font-normal">Result</th>
                <th className="font-normal">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-700 *:hover:bg-white/5">
              {data.history.map((race, i) => (
                <tr className={row} key={i}>
                  <td>{new Date(race.at).toLocaleString()}</td>
                  <td>{race.mode === "drag-race" ? "Drag Race" : "Road Rage"}</td>
                  <td>{race.opponent}</td>
                  <td>{race.result}</td>
                  <td>{duration(race.duration)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(pages > 1 || page > 1) && (
        <div className={adminPagination}>
          <span>
            Page {page} of {pages} · {data.total.toLocaleString()} races
          </span>
          <div className="flex items-center gap-3 max-md:w-full max-md:justify-between">
            <button className={adminButton} disabled={page === 1} onClick={() => onPage(page - 1)}>
              Previous
            </button>
            <button
              className={adminButton}
              disabled={page >= pages}
              onClick={() => onPage(page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </Panel>
  );
}

export function Player({
  data,
  page,
  onPage,
  onDate,
  onMode,
  onBack,
}: {
  data: Data.Player;
  page: number;
  onPage: (page: number) => void;
  onDate: DateSelection;
  onMode: (mode: Data.Mode) => void;
  onBack: () => void;
}) {
  const [now] = useState(Date.now);
  const days =
    data.createdAt === null ? null : Math.max(0, Math.floor((now - data.createdAt) / 86400000));
  return (
    <>
      <button className={adminBack} onClick={onBack}>
        <ArrowLeft size={16} />
        Back to players
      </button>
      <Panel title={data.name}>
        <dl className="flex flex-wrap gap-x-4 gap-y-1.5 *:flex *:flex-wrap *:gap-2">
          <div>
            <dt className="text-neutral-400">Account age</dt>
            <dd>{days === null ? "—" : days + " day" + (days === 1 ? "" : "s")}</dd>
          </div>
          <div>
            <dt className="text-neutral-400">Last seen</dt>
            <dd>{data.lastSeen === null ? "—" : new Date(data.lastSeen).toLocaleString()}</dd>
          </div>
        </dl>
        <div className="my-4 grid grid-cols-2 gap-3 last:mb-0 md:grid-cols-3">
          <Metric label="Wins" value={data.wins} />
          <Metric label="Losses" value={data.losses} />
          <Metric label="Ties" value={data.ties} />
          <Metric label="Forfeits" value={data.forfeits} />
          <Metric label="Win rate" value={percent(data.winRate)} />
          <Metric label="Racing time" value={duration(data.duration)} />
        </div>
      </Panel>
      <div className="my-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <Chart
          title="Race activity"
          rows={data.series}
          group={data.group}
          series={{ races: "Races" }}
          onDate={onDate}
        />
        <ModePopularity modes={data.modes} onMode={onMode} />
        <Panel title="Performance">
          <div className="max-w-full overflow-x-auto">
            <table className={table} aria-label="Performance">
              <thead className="border-b border-neutral-700 text-neutral-400">
                <tr className={row}>
                  <th className="font-normal">Opponent</th>
                  <PerformanceColumns />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-700 *:hover:bg-white/5">
                <tr className={row}>
                  <td>PvP</td>
                  <PerformanceCells stats={data.pvp} />
                </tr>
                <tr className={row}>
                  <td>Bots</td>
                  <PerformanceCells stats={data.bots} />
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Frequent opponents">
          {!data.opponents.length ? (
            <p className="mb-5 text-sm text-neutral-400">No named opponents for these filters.</p>
          ) : (
            <div className="max-w-full overflow-x-auto">
              <table className={table} aria-label="Frequent opponents">
                <thead className="border-b border-neutral-700 text-neutral-400">
                  <tr className={row}>
                    <th className="font-normal">Opponent</th>
                    <th className="font-normal">Races</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-700 *:hover:bg-white/5">
                  {data.opponents.slice(0, 5).map((o) => (
                    <tr className={row} key={o.name}>
                      <td>{o.name}</td>
                      <td>{o.races.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
      <RaceHistory data={data} page={page} onPage={onPage} />
    </>
  );
}

export function Social({ data, onDate }: { data: Data.Social; onDate: DateSelection }) {
  const chart = { rows: data.series, group: data.group, onDate };
  return (
    <>
      <div className="my-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Metric label="Messages" value={data.messages} />
        <Metric label="Unique senders" value={data.senders} />
        <Metric label="Challenges sent" value={data.challenges} />
        <Metric label="Acceptance rate" value={percent(data.acceptance)} />
      </div>
      <p className="mb-5 text-sm text-neutral-400">
        Message counts exclude challenges. Acceptance is grouped by challenge send date.
      </p>
      {data.messages === 0 && data.challenges === 0 ? (
        <p className={adminEmpty}>No activity for these filters.</p>
      ) : (
        <div className="my-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <Chart
            {...chart}
            title="Messaging activity"
            series={{ messages: "Messages", senders: "Unique senders" }}
          />
          <Chart {...chart} title="Challenge volume" series={{ challenges: "Challenges sent" }} />
          <Chart
            {...chart}
            title="Challenge acceptance"
            series={{ acceptance: "Acceptance rate" }}
            percent
          />
        </div>
      )}
    </>
  );
}
