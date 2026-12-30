import type { Engagement, Overview } from "@/transport/account";

export const overview: Overview = {
  view: "overview",
  zone: "UTC",
  group: "day",
  current: {
    accounts: 120,
    active: 20,
    registrations: 4,
    races: 120,
    completion: 0.75,
    averageDuration: 62,
  },
  previous: {
    accounts: 116,
    active: 10,
    registrations: 2,
    races: 80,
    completion: 0.5,
    averageDuration: null,
  },
  seen: { day: 4, week: 24, month: 48 },
};
export const engagement: Engagement = {
  view: "engagement",
  zone: "UTC",
  group: "day",
  series: [12, 8, 29, 15, 22, 24, 10].map((races, i) => {
    const active = Math.ceil(races / 3);
    const newRacers = i % 3;
    return {
      at: new Date(2026, 0, 5 + i).getTime(),
      active,
      races,
      newRacers,
      returning: active - newRacers,
      registrations: i % 2,
      guestRaces: 2,
      perRacer: (races - 2) / active,
    };
  }),
  retention: [
    { day: 1, eligible: 12, returned: 6 },
    { day: 7, eligible: 4, returned: 1 },
    { day: 30, eligible: 0, returned: 0 },
  ],
  modes: { "drag-race": 91, "road-rage": 29 },
  pvp: 40,
  bots: 80,
  botWinRate: 0.625,
  guests: {
    races: 14,
    completed: 12,
    forfeits: 1,
    disconnects: 1,
    winRate: 0.5,
    averageDuration: 42,
    modes: { "drag-race": 9, "road-rage": 5 },
  },
  heatmap: Array.from({ length: 24 }, (_, i) => ({ weekday: i % 7, hour: i, races: 5 })),
};
