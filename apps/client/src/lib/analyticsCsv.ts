import type { AnalyticsData } from "@/transport/account";

type Cell = string | number | null;

function escapeCell(value: Cell) {
  if (typeof value !== "string") return String(value ?? "");
  const safe = /^\s*[=+@-]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return /[",\r\n]/u.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}

function rows(data: AnalyticsData): Cell[][] {
  if (data.view === "overview") {
    const { current: c, previous: p, seen } = data;
    return [
      ["Metric", "Current", "Previous"],
      ["Total accounts", c.accounts, p?.accounts ?? null],
      ["Active racers", c.active, p?.active ?? null],
      ["New accounts", c.registrations, p?.registrations ?? null],
      ["Races played", c.races, p?.races ?? null],
      ["Completion rate", c.completion, p?.completion ?? null],
      ["Average duration (seconds)", c.averageDuration, p?.averageDuration ?? null],
      ["Accounts seen (24h)", seen.day, null],
      ["Accounts seen (7d)", seen.week, null],
      ["Accounts seen (30d)", seen.month, null],
    ];
  }
  if (data.view === "players") {
    return [
      ["Rank", "Player", "Races", "Wins", "Losses", "Ties", "Win rate", "Seconds"],
      ...data.players.map((p, i) => [
        i + 1,
        p.name,
        p.races,
        p.wins,
        p.losses,
        p.ties,
        p.winRate,
        p.duration,
      ]),
    ];
  }
  const header = data.group + " (" + data.zone + ")";
  const dates = new Intl.DateTimeFormat("sv-SE", {
    timeZone: data.zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  // The offset keeps repeated local hours distinct at the autumn DST boundary.
  const hours = new Intl.DateTimeFormat("en-GB", {
    timeZone: data.zone,
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "longOffset",
  });
  const label = (at: number) =>
    dates.format(at) + (data.group === "hour" ? " " + hours.format(at) : "");
  if (data.view === "social") {
    return [
      [header, "Messages", "Unique senders", "Challenges", "Acceptance rate"],
      ...data.series.map((s) => [label(s.at), s.messages, s.senders, s.challenges, s.acceptance]),
    ];
  }
  if (data.view === "health") {
    return [
      [header, "Normal", "Forfeits", "Abandoned", "Pending", "Completion rate"],
      ...data.series.map((s) => [
        label(s.at),
        s.normal,
        s.forfeits,
        s.abandoned,
        s.pending,
        s.completion,
      ]),
    ];
  }
  if (data.view === "player")
    return [
      [header + " or mode", "Player", "Races"],
      ["Drag Race", data.name, data.modes["drag-race"]],
      ["Road Rage", data.name, data.modes["road-rage"]],
      ...data.series.map((s) => [label(s.at), data.name, s.races]),
    ];
  const output: Cell[][] = [[header + " or category", "Metric", "Value"]];
  for (const s of data.series) {
    const at = label(s.at);
    output.push(
      [at, "Races", s.races],
      [at, "Guest races", s.guestRaces],
      [at, "Active racers", s.active],
      [at, "New racers", s.newRacers],
      [at, "Returning racers", s.returning],
      [at, "Registrations", s.registrations],
      [at, "Races per active racer", s.perRacer],
    );
  }
  for (const r of data.retention) {
    const day = "D" + r.day;
    output.push(
      [day, "Eligible", r.eligible],
      [day, "Returned", r.returned],
      [day, "Retention", r.eligible ? r.returned / r.eligible : null],
    );
  }
  output.push(
    ["Mode", "Drag Race", data.modes["drag-race"]],
    ["Mode", "Road Rage", data.modes["road-rage"]],
    ["Opponent", "PvP", data.pvp],
    ["Opponent", "Bots", data.bots],
    ["Bots", "Human win rate", data.botWinRate],
    ["Guests", "Total races", data.guests.races],
    ["Guests", "Completed", data.guests.completed],
    ["Guests", "Forfeits", data.guests.forfeits],
    ["Guests", "Disconnects", data.guests.disconnects],
    ["Guests", "Guest win rate", data.guests.winRate],
    ["Guests", "Average duration", data.guests.averageDuration],
    ["Guests", "Drag Race", data.guests.modes["drag-race"]],
    ["Guests", "Road Rage", data.guests.modes["road-rage"]],
  );
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const heat = new Map(data.heatmap.map((h) => [h.weekday * 24 + h.hour, h.races]));
  weekdays.forEach((day, i) => {
    for (let h = 0; h < 24; h++)
      output.push([
        day + " " + String(h).padStart(2, "0") + ":00",
        "Races",
        heat.get(i * 24 + h) ?? 0,
      ]);
  });
  return output;
}

export function downloadAnalyticsCsv(data: AnalyticsData) {
  const csv =
    rows(data)
      .map((row) => row.map(escapeCell).join(","))
      .join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "analytics-" + data.view + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
