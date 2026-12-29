import { Chart, type DateSelection } from "./Chart";
import { Metric } from "./Metrics";
import { percent } from "./format";
import type { Engagement, Mode } from "./types";

function Heatmap({ cells }: { cells: Engagement["heatmap"] }) {
  const counts = new Map(cells.map((cell) => [cell.weekday * 24 + cell.hour, cell.races]));
  const peak = Math.max(0, ...counts.values());
  const hours = Array.from({ length: 24 }, (_, i) => i);
  return (
    <section className="analytics-panel">
      <h2>Race starts by local time</h2>
      <p className="analytics-note">
        Darker cells mean fewer races. Peak {peak.toLocaleString()} races.
      </p>
      <div className="analytics-scroll">
        <table className="analytics-heatmap" aria-label="Races by weekday and hour">
          <thead>
            <tr>
              <th scope="col">Day</th>
              {hours.map((hour) => (
                <th key={hour} scope="col">
                  {hour}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, i) => (
              <tr key={day}>
                <th scope="row">{day}</th>
                {hours.map((hour) => {
                  const races = counts.get(i * 24 + hour) ?? 0;
                  return (
                    <td
                      key={hour}
                      title={`${day} ${hour}:00 · ${races} races`}
                      style={{
                        backgroundColor: `rgb(122 188 255 / ${peak ? (0.85 * races) / peak : 0})`,
                        color: races > peak * 0.6 ? "#071525" : "#ddd",
                      }}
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
    </section>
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
      {!total && <p className="analytics-note">No races for these filters.</p>}
      <div className="analytics-grid">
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
      <section className="analytics-panel">
        <h2>Racer retention</h2>
        <p className="analytics-note">
          Racers who returned exactly 1, 7 or 30 days after their first race. Only complete return
          days count.
        </p>
        <div className="analytics-cards">
          {data.retention.map(({ day, eligible, returned }) => (
            <div key={day}>
              <Metric label={"D" + day} value={percent(eligible ? returned / eligible : null)} />
              <small>{eligible.toLocaleString()} eligible</small>
            </div>
          ))}
        </div>
      </section>
      <div className="analytics-grid">
        <ModePopularity modes={data.modes} onMode={onMode} />
        <section className="analytics-panel">
          <h2>Opponents</h2>
          <div className="analytics-cards">
            <Metric label="PvP races" value={data.pvp} />
            <Metric label="Bot races" value={data.bots} />
            <Metric label="Human win rate vs bots" value={percent(data.botWinRate)} />
          </div>
        </section>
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
    <section className="analytics-panel">
      <h2>Mode popularity</h2>
      {(["drag-race", "road-rage"] as const).map((mode) => {
        const count = modes[mode];
        return (
          <button key={mode} className="analytics-mode" onClick={() => onMode(mode)}>
            <span>{mode === "drag-race" ? "Drag Race" : "Road Rage"}</span>
            <span>{count.toLocaleString()} races</span>
            <span className="analytics-bar">
              <span style={{ width: (total ? (100 * count) / total : 0) + "%" }} />
            </span>
          </button>
        );
      })}
    </section>
  );
}
