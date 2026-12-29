export type Mode = "drag-race" | "road-rage";
export type Rank = "races" | "wins" | "winRate" | "duration";
export type Filters = {
  range: "today" | "7d" | "30d" | "all" | "custom";
  from: string;
  to: string;
  zone: string;
  mode: "all" | Mode;
  opponent: "all" | "pvp" | "bots";
  admins: boolean;
};
// Absolute timestamps are Unix milliseconds. Rates are fractions. Durations are seconds.
type Base = { group: "hour" | "day" | "week" | "month"; zone: string };
export type Metrics = {
  accounts: number;
  active: number;
  registrations: number;
  races: number;
  completion: number | null;
  averageDuration: number | null;
};
export type Overview = Base & {
  view: "overview";
  current: Metrics;
  previous: Metrics | null;
  seen: { day: number; week: number; month: number };
};
export type Engagement = Base & {
  view: "engagement";
  series: {
    at: number;
    active: number;
    races: number;
    newRacers: number;
    returning: number;
    registrations: number;
    perRacer: number | null;
  }[];
  retention: { day: number; eligible: number; returned: number }[];
  modes: Record<Mode, number>;
  pvp: number;
  bots: number;
  botWinRate: number | null;
  heatmap: { weekday: number; hour: number; races: number }[];
};
export type Endings = {
  normal: number;
  forfeits: number;
  abandoned: number;
  pending: number;
  completion: number | null;
};
export type Health = Base &
  Endings & {
    view: "health";
    reasons: Record<string, number>;
    series: ({ at: number } & Endings)[];
  };
export type Performance = {
  races: number;
  wins: number;
  losses: number;
  ties: number;
  winRate: number | null;
};
export type Racer = Performance & { id: number; name: string; duration: number | null };
export type Players = Base & { view: "players"; rank: Rank; players: Racer[] };
export type Player = Base &
  Racer & {
    view: "player";
    createdAt: number | null;
    lastSeen: number | null;
    forfeits: number;
    series: { at: number; races: number }[];
    modes: Record<Mode, number>;
    pvp: Performance;
    bots: Performance;
    opponents: { name: string; races: number }[];
    page: number;
    total: number;
    history: {
      at: number;
      mode: Mode;
      opponent: string;
      result: string;
      duration: number | null;
    }[];
  };
export type SocialCounts = {
  messages: number;
  senders: number;
  challenges: number;
  acceptance: number | null;
};
export type Social = Base &
  SocialCounts & { view: "social"; series: ({ at: number } & SocialCounts)[] };
export type AnalyticsData = Overview | Engagement | Health | Players | Player | Social;
export type View = AnalyticsData["view"];
