import type { Health, Racer, Player } from "@/transport/account";
const base = { zone: "UTC", group: "day" } as const;
const at = Date.UTC(2026, 9, 5);
const totals = { normal: 6, forfeits: 1, abandoned: 3, pending: 2, completion: 0.6 };
export const health: Health = {
  ...base,
  view: "health",
  ...totals,
  reasons: {
    Finish: 6,
    "Explicit leave": 1,
    "Both disconnected": 1,
    "Server lag": 1,
    "Server restart": 1,
  },
  series: [{ at, ...totals }],
};
export const racer: Racer = {
  id: 7,
  name: "Driver_Seven",
  races: 21,
  wins: 8,
  losses: 11,
  ties: 1,
  winRate: 0.4,
  duration: 300,
};
export const rookie: Racer = {
  id: 8,
  name: "Newcomer",
  races: 1,
  wins: 0,
  losses: 0,
  ties: 0,
  winRate: null,
  duration: null,
};
export const player: Player = {
  ...base,
  ...racer,
  view: "player",
  createdAt: null,
  lastSeen: at,
  forfeits: 2,
  series: [{ at, races: 21 }],
  modes: { "drag-race": 21, "road-rage": 0 },
  pvp: { races: 21, wins: 8, losses: 11, ties: 1, winRate: 0.4 },
  bots: { races: 0, wins: 0, losses: 0, ties: 0, winRate: null },
  opponents: [{ name: "Rival", races: 20 }],
  page: 1,
  total: 21,
  history: Array.from({ length: 20 }, (_, i) => ({
    at: at - i * 60000,
    mode: "drag-race",
    opponent: "Rival",
    result: i < 8 ? "Win" : i < 17 ? "Loss" : i < 19 ? "Forfeit" : "Tie",
    duration: 15,
  })),
};
