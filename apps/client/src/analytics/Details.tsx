import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ModePopularity } from "./Engagement";
import { Chart, type DateSelection } from "./Chart";
import { Metric } from "./Metrics";
import { duration, percent } from "./format";
import type * as Data from "./types";
import "./Details.css";

export function Health({ data, onDate }: { data: Data.Health; onDate: DateSelection }) {
  const reasons = Object.entries(data.reasons).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <div className="analytics-cards">
        <Metric label="Completion rate" value={percent(data.completion)} />
        <Metric label="Normal endings" value={data.normal} />
        <Metric label="Forfeits" value={data.forfeits} />
        <Metric label="Abandoned" value={data.abandoned} />
        <Metric label="Pending" value={data.pending} />
      </div>
      <p className="analytics-note">
        Completion measures normal endings across concluded rounds. Pending rounds are excluded.
      </p>
      <div className="analytics-grid">
        <Chart
          title="Concluded rounds"
          rows={data.series}
          group={data.group}
          onDate={onDate}
          series={{ normal: "Normal", forfeits: "Forfeits", abandoned: "Abandoned" }}
        />
        <section className="analytics-panel">
          <h2>Why rounds ended</h2>
          {reasons.length === 0 ? (
            <p className="analytics-note">No concluded rounds for these filters.</p>
          ) : (
            <div className="analytics-scroll">
              <table aria-label="End reasons">
                <thead>
                  <tr>
                    <th>Reason</th>
                    <th>Rounds</th>
                  </tr>
                </thead>
                <tbody>
                  {reasons.map(([name, count]) => (
                    <tr key={name}>
                      <td>{name}</td>
                      <td>{count.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function PerformanceColumns() {
  return (
    <>
      <th>Races</th>
      <th>Wins</th>
      <th>Losses</th>
      <th>Ties</th>
      <th>Win rate</th>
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
    <section className="analytics-panel">
      <header className="analytics-standings">
        <h2>Leaderboard</h2>
        <label>
          Rank by
          <select
            className="admin-input"
            value={rank}
            onChange={(e) => onRank(e.target.value as Data.Rank)}
          >
            <option value="races">Races</option>
            <option value="wins">Wins</option>
            <option value="winRate">Win rate</option>
            <option value="duration">Racing time</option>
          </select>
        </label>
      </header>
      {rank === "winRate" && (
        <p className="analytics-note">
          Requires at least 10 decided or tied rounds for these filters.
        </p>
      )}
      {data.players.length === 0 ? (
        <p className="analytics-note">
          No racers qualify. Try a longer date range or reset the filters.
        </p>
      ) : (
        <div className="analytics-scroll">
          <table aria-label="Leaderboard">
            <thead>
              <tr>
                <th>Rank</th>
                <th className="analytics-name">Player</th>
                <PerformanceColumns />
                <th>Racing time</th>
              </tr>
            </thead>
            <tbody>
              {data.players.map((racer, i) => (
                <tr key={racer.id}>
                  <td>{(i + 1).toLocaleString()}</td>
                  <td className="analytics-name">
                    <button onClick={() => onPlayer(racer.id)}>{racer.name}</button>
                  </td>
                  <PerformanceCells stats={racer} />
                  <td>{duration(racer.duration)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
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
    <section className="analytics-panel">
      <h2>Race history</h2>
      {data.history.length === 0 ? (
        <p className="analytics-note">No races on this page.</p>
      ) : (
        <div className="analytics-scroll">
          <table aria-label="Race history">
            <thead>
              <tr>
                <th>Start time</th>
                <th>Mode</th>
                <th>Opponent</th>
                <th>Result</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              {data.history.map((race, i) => (
                <tr key={i}>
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
        <div className="admin-pagination">
          <span>
            Page {page} of {pages} · {data.total.toLocaleString()} races
          </span>
          <div>
            <button className="admin-button" disabled={page === 1} onClick={() => onPage(page - 1)}>
              Previous
            </button>
            <button
              className="admin-button"
              disabled={page >= pages}
              onClick={() => onPage(page + 1)}
            >
              Next
            </button>
          </div>
        </div>
      )}
    </section>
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
      <button className="admin-back" onClick={onBack}>
        <ArrowLeft size={16} />
        Back to players
      </button>
      <section className="analytics-panel">
        <h2 className="analytics-player">{data.name}</h2>
        <dl className="analytics-dates">
          <div>
            <dt>Account age</dt>
            <dd>{days === null ? "—" : days + " day" + (days === 1 ? "" : "s")}</dd>
          </div>
          <div>
            <dt>Last seen</dt>
            <dd>{data.lastSeen === null ? "—" : new Date(data.lastSeen).toLocaleString()}</dd>
          </div>
        </dl>
        <div className="analytics-cards">
          <Metric label="Wins" value={data.wins} />
          <Metric label="Losses" value={data.losses} />
          <Metric label="Ties" value={data.ties} />
          <Metric label="Forfeits" value={data.forfeits} />
          <Metric label="Win rate" value={percent(data.winRate)} />
          <Metric label="Racing time" value={duration(data.duration)} />
        </div>
      </section>
      <div className="analytics-grid">
        <Chart
          title="Race activity"
          rows={data.series}
          group={data.group}
          series={{ races: "Races" }}
          onDate={onDate}
        />
        <ModePopularity modes={data.modes} onMode={onMode} />
        <section className="analytics-panel">
          <h2>Performance</h2>
          <div className="analytics-scroll">
            <table aria-label="Performance">
              <thead>
                <tr>
                  <th>Opponent</th>
                  <PerformanceColumns />
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>PvP</td>
                  <PerformanceCells stats={data.pvp} />
                </tr>
                <tr>
                  <td>Bots</td>
                  <PerformanceCells stats={data.bots} />
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <section className="analytics-panel">
          <h2>Frequent opponents</h2>
          {!data.opponents.length ? (
            <p className="analytics-note">No named opponents for these filters.</p>
          ) : (
            <div className="analytics-scroll">
              <table aria-label="Frequent opponents">
                <thead>
                  <tr>
                    <th>Opponent</th>
                    <th>Races</th>
                  </tr>
                </thead>
                <tbody>
                  {data.opponents.slice(0, 5).map((o) => (
                    <tr key={o.name}>
                      <td>{o.name}</td>
                      <td>{o.races.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      <RaceHistory data={data} page={page} onPage={onPage} />
    </>
  );
}

export function Social({ data, onDate }: { data: Data.Social; onDate: DateSelection }) {
  const chart = { rows: data.series, group: data.group, onDate };
  return (
    <>
      <div className="analytics-cards">
        <Metric label="Messages" value={data.messages} />
        <Metric label="Unique senders" value={data.senders} />
        <Metric label="Challenges sent" value={data.challenges} />
        <Metric label="Acceptance rate" value={percent(data.acceptance)} />
      </div>
      <p className="analytics-note">
        Message counts exclude challenges. Acceptance is grouped by challenge send date.
      </p>
      {data.messages === 0 && data.challenges === 0 ? (
        <p className="admin-empty">No activity for these filters.</p>
      ) : (
        <div className="analytics-grid">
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
