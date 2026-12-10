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
  const configured = import.meta.env.VITE_BACKEND_ORIGIN;
  if (configured !== undefined) {
    const error = "VITE_BACKEND_ORIGIN must be a bare HTTPS origin";
    if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(configured)) throw new Error(error);
    try {
      const { origin } = new URL(configured);
      return { server: origin };
    } catch {
      throw new Error(error);
    }
  }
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
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Login unavailable. Try again shortly");
  const result = await response.json();
  if (!response.ok)
    throw new AccountError(result.error ?? "Request failed. Try again", response.status);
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
export const adminAPI = {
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
