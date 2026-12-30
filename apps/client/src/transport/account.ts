import type { ConnectionOptions } from "../game/multiplayer/PairedConnection";

export interface Account {
  id: number;
  username: string;
  avatar?: string;
  admin: boolean;
  mustChangePassword: boolean;
  expires: string;
}
export async function connectionOptions(signal?: AbortSignal): Promise<ConnectionOptions> {
  if (!import.meta.env.DEV) return { server: location.origin };
  const response = await fetch("/__transport-config", { signal });
  if (!response.ok) throw new Error("Login unavailable. Try again shortly");
  return response.json() as Promise<ConnectionOptions>;
}
export class AccountError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
async function request<T>(path: string, body?: object): Promise<T> {
  const { server } = await connectionOptions();
  const response = await fetch(`${server}/api/account${path}`, {
    method: body ? "POST" : "GET",
    credentials: "include",
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new AccountError(body?.error ?? "Request failed. Try again", response.status);
  }
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Login unavailable. Try again shortly");
  const result = await response.json();
  return result as T;
}
export interface RaceHistoryEntry {
  id: string;
  seat: number;
  mode: "drag-race" | "road-rage";
  startedAt: string;
  result: "win" | "loss" | "tie";
  opponent: string;
  opponentBot?: boolean;
}
export interface RaceHistoryPage {
  races: RaceHistoryEntry[];
  hasNext: boolean;
}
export const accountAPI = {
  history: (page: number) => request<RaceHistoryPage>(`/history?page=${page}`),
  current: () => request<Account>(""),
  login: (username: string, password: string) => request<Account>("/login", { username, password }),
  changeTemporaryPassword: (password: string) => request<Account>("/password", { password }),
  updateProfile: (avatar?: string) => request<Account>("/profile", { avatar }),
  changePassword: (currentPassword: string, password: string) =>
    request<Account>("/password", { currentPassword, password }),
  logout: () => request<{ ok: boolean }>("/logout", {}),
};
export function clearReconnectState() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith("dashdevil-seat:")) sessionStorage.removeItem(key);
  } catch {
    /* storage optional */
  }
}

export interface ManagedUser extends Omit<Account, "expires"> {
  createdAt: string | null;
  lastSeenAt: string | null;
}

export type Mode = "drag-race" | "road-rage";
export type Rank = "races" | "wins" | "winRate" | "duration";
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
    guestRaces: number;
    perRacer: number | null;
  }[];
  retention: { day: number; eligible: number; returned: number }[];
  modes: Record<Mode, number>;
  pvp: number;
  bots: number;
  guests: {
    races: number;
    completed: number;
    forfeits: number;
    disconnects: number;
    winRate: number | null;
    averageDuration: number | null;
    modes: Record<Mode, number>;
  };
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

export const adminAPI = {
  analytics: (query: string) => request<AnalyticsData>(`/admin/analytics/${query}`),
  users: () => request<{ users: ManagedUser[] }>("/admin/users"),
  create: (username: string, password: string) =>
    request<{ user: Omit<Account, "expires"> }>("/admin/users", {
      username,
      password,
    }),
  update: (id: number, username: string, avatar?: string) =>
    request<Account>(`/admin/users/${id}/profile`, { username, avatar }),
  reset: (id: number) => request<{ temporaryPassword: string }>(`/admin/users/${id}/reset`, {}),
  delete: (id: number) => request<{ ok: boolean }>(`/admin/users/${id}/delete`, { confirm: true }),
};
