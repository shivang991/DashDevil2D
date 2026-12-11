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
  if (!response.ok) throw new Error("Sign-in unavailable. Try again shortly");
  return response.json() as Promise<ConnectionOptions>;
}
export class AccountError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface GrantResponse {
  session: Account;
  accessToken: string;
  refreshToken: string;
  accessExpiresInMs: number;
}
interface Grant extends GrantResponse {
  accessDeadline: number;
}
interface SignInTransaction {
  callback: string;
  state: string;
  verifier: string;
  challenge: string;
  returnTo: string;
  menuPath?: "/" | "/admin";
  intent: "restore" | "login" | "password" | "temporary-password";
}
interface SignInResult {
  account?: Account;
  returnTo?: string;
  menuPath?: "/" | "/admin";
  error?: string;
  passwordChanged?: boolean;
  redirecting?: boolean;
}

const transactionKey = "dashdevil-sign-in";
const refreshMarginMs = 5_000;
const sessionExpired = "dashdevil-session-expired";
let grant: Grant | undefined;
let renewal: Promise<void> | undefined;
let bootstrap: Promise<SignInResult> | undefined;

function callbackURL() {
  const callback = new URL(import.meta.env.VITE_AUTH_CALLBACK_URL ?? "/", location.origin);
  if (
    callback.origin !== location.origin ||
    callback.hash ||
    callback.username ||
    callback.password
  )
    throw new Error("The sign-in callback must be on this site");
  return callback;
}
function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
async function createTransaction(
  intent: SignInTransaction["intent"],
  menuPath?: SignInTransaction["menuPath"],
): Promise<SignInTransaction> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return {
    callback: callbackURL().href,
    state: base64url(crypto.getRandomValues(new Uint8Array(32))),
    verifier,
    challenge: base64url(new Uint8Array(challenge)),
    returnTo:
      location.pathname === "/login" ? "/" : location.pathname + location.search + location.hash,
    menuPath,
    intent,
  };
}
async function startSignIn(intent: "restore" | "login", menuPath?: SignInTransaction["menuPath"]) {
  const { server } = await connectionOptions(AbortSignal.timeout(5000));
  const available = await apiFetch(
    server,
    "/api/ping",
    { signal: AbortSignal.timeout(3000) },
    false,
  ).then(
    (response) => response.status === 204,
    () => false,
  );
  if (!available) throw new Error("Sign-in unavailable. Try again shortly");
  const transaction = await createTransaction(intent, menuPath);
  sessionStorage.setItem(transactionKey, JSON.stringify(transaction));
  const url = new URL("/api/auth/authorize", server);
  url.search = new URLSearchParams({
    callback: transaction.callback,
    state: transaction.state,
    challenge: transaction.challenge,
    prompt: intent === "restore" ? "none" : "login",
  }).toString();
  location.replace(url.href);
}

async function finishSignIn(menuPath?: SignInTransaction["menuPath"]): Promise<SignInResult> {
  // A frontend without local transport tooling can still run the solo game.
  if (!window.isSecureContext) return {};
  const url = new URL(location.href);
  const callback = callbackURL();
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (url.pathname !== callback.pathname || (!code && !error)) {
    return startSignIn("restore", menuPath).then(
      () => ({ redirecting: true }),
      () => ({}),
    );
  }
  const state = url.searchParams.get("state");
  // Strip redirect parameters before the exchange and before rendering the app.
  history.replaceState(history.state, "", callback.href);
  const stored = sessionStorage.getItem(transactionKey);
  sessionStorage.removeItem(transactionKey);
  const transaction: SignInTransaction | undefined = stored ? JSON.parse(stored) : undefined;
  if (!transaction || transaction.state !== state || transaction.callback !== callback.href)
    return { returnTo: "/", error: "Sign-in could not be verified. Try again." };
  const returnURL = new URL(transaction.returnTo, location.origin);
  const returnTo =
    returnURL.origin === location.origin
      ? returnURL.pathname + returnURL.search + returnURL.hash
      : "/";
  if (!code)
    return {
      returnTo,
      error:
        error === "login_required" || error === "access_denied"
          ? undefined
          : "Sign-in failed. Try again.",
    };
  try {
    grant = await requestGrant("/api/auth/exchange", {
      code,
      callback: transaction.callback,
      verifier: transaction.verifier,
    });
    return {
      account: grant.session,
      returnTo,
      menuPath: transaction.menuPath,
      passwordChanged: transaction.intent === "password",
    };
  } catch {
    return { returnTo, error: "Sign-in failed. Try again." };
  }
}

export function restoreSignIn(menuPath?: SignInTransaction["menuPath"]) {
  bootstrap ??= finishSignIn(menuPath);
  return bootstrap;
}

export function forgetSignIn() {
  grant = undefined;
}
function expireSignIn(previous: Grant) {
  if (grant !== previous) return;
  forgetSignIn();
  window.dispatchEvent(new Event(sessionExpired));
}

async function accessToken(force = false): Promise<string | undefined> {
  if (!grant) return;
  const previous = grant;
  if (!force && previous.accessDeadline - performance.now() > refreshMarginMs)
    return previous.accessToken;
  renewal ??= requestGrant("/api/auth/refresh", { refreshToken: previous.refreshToken })
    .then((next) => {
      if (grant === previous) grant = next;
    })
    .catch((error: unknown) => {
      if (error instanceof AccountError && error.status === 401) expireSignIn(previous);
      else throw error;
    })
    .finally(() => {
      renewal = undefined;
    });
  try {
    await renewal;
  } catch (error) {
    if (force || previous.accessDeadline <= performance.now()) throw error;
  }
  return grant?.accessToken;
}

export function maintainSignIn() {
  return accessToken();
}

export async function apiFetch(
  server: string,
  path: string,
  init: RequestInit = {},
  authenticated = true,
) {
  const token = authenticated ? await accessToken() : undefined;
  const previous = grant;
  const headers = new Headers(init.headers);
  const send = (bearer: string | undefined) => {
    if (bearer) headers.set("Authorization", `Bearer ${bearer}`);
    return fetch(`${server}${path}`, { ...init, headers, credentials: "omit", cache: "no-store" });
  };
  const response = await send(token);
  if (!token || response.status !== 401 || previous?.accessToken !== token) return response;

  // An in-flight request can reach the server just after its access token expires.
  const replacement = grant !== previous ? grant?.accessToken : await accessToken(true);
  if (replacement && replacement !== token) {
    const renewed = grant;
    const retry = await send(replacement);
    if (retry.status === 401 && renewed) expireSignIn(renewed);
    return retry;
  }
  expireSignIn(previous);
  return response;
}
async function request<T>(path: string, body?: object, authenticated = true): Promise<T> {
  const { server } = await connectionOptions();
  const response = await apiFetch(
    server,
    path,
    {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    },
    authenticated,
  );
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Account service unavailable. Try again shortly");
  const result = await response.json();
  if (!response.ok)
    throw new AccountError(result.error ?? "Request failed. Try again", response.status);
  return result as T;
}
async function requestGrant(path: string, body: object): Promise<Grant> {
  const requestedAt = performance.now();
  const response = await request<GrantResponse>(path, body, false);
  return { ...response, accessDeadline: requestedAt + response.accessExpiresInMs };
}

async function changePassword(password: string, currentPassword?: string) {
  const transaction = await createTransaction(
    currentPassword === undefined ? "temporary-password" : "password",
  );
  // Persist the verifier before changing the password, so storage failure cannot strand a session.
  sessionStorage.setItem(transactionKey, JSON.stringify(transaction));
  try {
    const { server } = await connectionOptions();
    const { callback, state, challenge } = transaction;
    const { continueUrl } = await request<{ continueUrl: string }>("/api/account/password", {
      password,
      currentPassword,
      callback,
      state,
      challenge,
    });
    const destination = new URL(continueUrl, server);
    if (destination.origin !== new URL(server).origin)
      throw new Error("Invalid sign-in continuation");
    location.replace(destination.href);
  } catch (error) {
    sessionStorage.removeItem(transactionKey);
    throw error;
  }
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
  history: (page: number) => request<RaceHistoryPage>(`/api/account/history?page=${page}`),
  current: () => request<Account>("/api/account"),
  login: () => startSignIn("login"),
  activity: () => (grant ? request<{ ok: boolean }>("/api/auth/activity", {}) : Promise.resolve()),
  changeTemporaryPassword: (password: string) => changePassword(password),
  updateProfile: (avatar?: string) => request<Account>("/api/account/profile", { avatar }),
  changePassword: (currentPassword: string, password: string) =>
    changePassword(password, currentPassword),
  logout: () => request<{ ok: boolean }>("/api/account/logout", {}),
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
  users: () => request<{ users: ManagedUser[] }>("/api/account/admin/users"),
  create: (username: string, password: string) =>
    request<{ user: Omit<Account, "expires"> }>("/api/account/admin/users", {
      username,
      password,
    }),
  update: (id: number, username: string, avatar?: string) =>
    request<Account>(`/api/account/admin/users/${id}/profile`, { username, avatar }),
  reset: (id: number) =>
    request<{ temporaryPassword: string }>(`/api/account/admin/users/${id}/reset`, {}),
  delete: (id: number) =>
    request<{ ok: boolean }>(`/api/account/admin/users/${id}/delete`, { confirm: true }),
};
