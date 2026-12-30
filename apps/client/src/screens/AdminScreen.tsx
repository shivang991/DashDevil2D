import { lazy, useCallback, Suspense, useEffect, useRef, useState } from "react";
import { AlertDialog, Dialog, DropdownMenu } from "radix-ui";
import { ArrowLeft, ChevronDown, MoreHorizontal, Plus, RefreshCw, Search, X } from "lucide-react";
import { AvatarEditor, type AvatarDraft } from "@/components/AvatarEditor";
import { Avatar } from "@/components/Avatar";
import {
  accountAPI,
  adminAPI,
  AccountError,
  type Account,
  type ManagedUser,
} from "@/transport/account";
import {
  adminButton,
  adminInput,
  adminBack,
  adminEmpty,
  adminError,
  adminShell,
  adminDirectory,
  adminPagination,
  adminHeader,
} from "@/lib/uiUtils";

const tab =
  "min-h-11 cursor-pointer border-b-2 border-transparent font-semibold text-neutral-400 hover:text-white aria-pressed:border-current aria-pressed:text-blue-200";
const iconButton =
  "compact-action arcade-icon inline-flex size-11 cursor-pointer items-center justify-center disabled:opacity-50";
const primary =
  "stepped-panel inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 whitespace-nowrap bg-blue-200 px-3.5 py-2 font-semibold text-blue-950 enabled:hover:bg-blue-100 disabled:cursor-default disabled:opacity-50";
const destructive =
  "stepped-panel min-h-11 cursor-pointer bg-red-700 px-3.5 py-2 text-white enabled:hover:bg-red-600 disabled:opacity-50";
const closeButton =
  "absolute top-5 right-5 flex size-11 cursor-pointer items-center justify-center";
const panel =
  "stepped-panel fixed z-51 overflow-y-auto bg-neutral-900 p-6 font-sans text-sm text-neutral-100 scheme-dark md:p-8";
const dialog = panel + " inset-4 m-auto h-fit max-h-11/12 max-w-md";
const menuItem =
  "min-h-11 cursor-pointer rounded px-3 py-2.5 outline-none data-highlighted:bg-neutral-700 data-disabled:cursor-default data-disabled:opacity-40";
const formActions = "mt-5 flex flex-wrap justify-end gap-2.5";
const dateCell = "col-start-1 text-xs text-neutral-400 md:px-5 md:py-4 md:text-sm";

const Analytics = lazy(() => import("@/components/Analytics"));

const usernameHint = "3–24 letters, digits, or underscores";
const pageSize = 20;
const exactDate = (value: string | null) => (value ? new Date(value).toLocaleString() : "Unknown");
function relativeDate(value: string | null) {
  if (!value) return "Unknown";
  const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
  if (seconds < 60) return "Just now";
  for (const [unit, length] of [
    ["year", 31536000],
    ["month", 2592000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ] as const) {
    if (seconds >= length)
      return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
        -Math.floor(seconds / length),
        unit,
      );
  }
}
type Confirmation = { user: ManagedUser; action: "reset" | "delete" };
type Sort = "username" | "createdAt" | "lastSeenAt";

export function AdminScreen({
  onBack,
  onAccessDenied,
  onAccountSaved,
}: {
  onBack: () => void;
  onAccessDenied: () => void;
  onAccountSaved: (account: Account) => void;
}) {
  const [analytics, setAnalytics] = useState(false);
  const [opened, setOpened] = useState(false);
  const mounted = useRef(false);
  const onFailure = useCallback(
    (failure: unknown) => {
      if (
        mounted.current &&
        failure instanceof AccountError &&
        (failure.status === 401 || failure.status === 403)
      )
        onAccessDenied();
    },
    [onAccessDenied],
  );
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ManagedUser>();
  const [secret, setSecret] = useState<{
    username: string;
    password: string;
    temporary: boolean;
  }>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("username");
  const [page, setPage] = useState(0);
  const inFlight = useRef(false);
  const panelOrigin = useRef<HTMLButtonElement | null>(null);
  const busy = Boolean(pending);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    adminAPI
      .users()
      .then(({ users }) => {
        if (active) {
          setUsers(users);
          setLoaded(true);
        }
      })
      .catch((failure: unknown) => {
        if (!active) return;
        onFailure(failure);
        setListError(failure instanceof Error ? failure.message : "Unable to list users");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      mounted.current = false;
      active = false;
    };
  }, [onFailure]);
  async function refresh() {
    setLoading(true);
    setListError("");
    try {
      setUsers((await adminAPI.users()).users);
      setLoaded(true);
    } catch (failure) {
      onFailure(failure);
      setListError(failure instanceof Error ? failure.message : "Unable to list users");
    } finally {
      setLoading(false);
    }
  }
  async function run(label: string, action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(label);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (failure) {
      onFailure(failure);
      setError(failure instanceof Error ? failure.message : "Request failed. Try again");
    } finally {
      inFlight.current = false;
      setPending("");
    }
  }
  function showSecret(username: string, password: string, temporary = true) {
    setSecret({ username, password, temporary });
    setCopyStatus("");
  }
  const filtered = users
    .filter((user) => user.username.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => {
      if (sort === "username") return a.username.localeCompare(b.username);
      return (
        (b[sort] ? new Date(b[sort]).getTime() : 0) - (a[sort] ? new Date(a[sort]).getTime() : 0) ||
        a.id - b.id
      );
    });
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const visible = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  return (
    <main className={adminShell}>
      <div className={adminDirectory}>
        <button className={adminBack} onClick={onBack} disabled={busy}>
          <ArrowLeft size={16} /> Back to game
        </button>
        <nav aria-label="Admin" className="mt-3 flex gap-6 border-b border-neutral-700">
          <button
            disabled={busy}
            className={tab}
            aria-pressed={!analytics}
            onClick={() => setAnalytics(false)}
          >
            Users
          </button>
          <button
            disabled={busy}
            className={tab}
            aria-pressed={analytics}
            onClick={() => {
              setOpened(true);
              setAnalytics(true);
            }}
          >
            Analytics
          </button>
        </nav>
        {opened && (
          <Suspense fallback={<p role="status">Loading analytics…</p>}>
            <Analytics onFailure={onFailure} active={analytics} />
          </Suspense>
        )}
      </div>
      <div className={adminDirectory} hidden={analytics}>
        <header className={adminHeader}>
          <div>
            <h1 className="flex items-center gap-3 font-sans text-2xl font-semibold tracking-tight md:text-3xl">
              Users{" "}
              <span className="rounded-md border border-neutral-700 px-2 py-px text-sm font-normal tracking-normal text-neutral-400">
                {loaded ? users.length : "—"}
              </span>
            </h1>
          </div>
          <button
            className={primary}
            disabled={busy || loading || !loaded}
            onClick={(event) => {
              panelOrigin.current = event.currentTarget;
              setError("");
              setCreating(true);
            }}
          >
            <Plus size={17} /> Create user
          </button>
        </header>
        <p className="mb-5 text-green-200 empty:hidden" role="status">
          {notice}
        </p>
        {secret && (
          <section className="stepped-panel mb-6 bg-slate-900 p-5" aria-label="User credential">
            <div>
              <h2 className="wrap-anywhere font-sans text-base font-semibold text-neutral-100">
                {secret.temporary ? "Temporary password" : "Password"} for {secret.username}
              </h2>
              <p className="mt-1 text-slate-300">
                Copy now and share manually. It cannot be revealed later.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2.5">
              <label className="sr-only" htmlFor="temporary-password">
                {secret.temporary ? "Temporary password" : "Password"}
              </label>
              <input
                id="temporary-password"
                className={adminInput + " min-w-0 flex-1 font-mono max-md:basis-full"}
                readOnly
                autoComplete="off"
                value={secret.password}
                onFocus={(event) => event.target.select()}
              />
              <button
                className={adminButton}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(secret.password);
                    setCopyStatus("Password copied");
                  } catch {
                    setCopyStatus("Couldn't copy. Select the password and copy manually.");
                  }
                }}
              >
                Copy password
              </button>
              <button
                className={iconButton}
                aria-label="Dismiss password"
                onClick={() => setSecret(undefined)}
              >
                <X size={18} />
              </button>
            </div>
            {copyStatus && <p role="status">{copyStatus}</p>}
          </section>
        )}
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label className="relative flex min-h-11 flex-1 items-center max-md:basis-full md:max-w-md">
            <Search className="pointer-events-none absolute left-3 text-neutral-400" size={17} />
            <span className="sr-only">Search users</span>
            <input
              className="min-h-11 min-w-0 w-full bg-transparent pl-10 pr-3"
              placeholder="Search users…"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(0);
              }}
            />
          </label>
          <label className="relative mr-auto flex items-center gap-2 text-xs text-neutral-400 md:mr-0 md:ml-auto md:text-sm">
            Sort by{" "}
            <select
              className="appearance-none rounded bg-neutral-950 py-2.5 pr-7 pl-2 text-neutral-100"
              value={sort}
              onChange={(event) => {
                setSort(event.target.value as Sort);
                setPage(0);
              }}
            >
              <option value="username">Username</option>
              <option value="createdAt">Newest created</option>
              <option value="lastSeenAt">Recently seen</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5" size={14} />
          </label>
          <button className={adminButton} disabled={loading || busy} onClick={() => void refresh()}>
            <RefreshCw size={15} />
            {loading && loaded ? "Refreshing…" : "Refresh users"}
          </button>
        </div>
        {listError && (
          <div className={adminError} role="alert">
            {listError}{" "}
            <button className={adminBack} disabled={loading || busy} onClick={() => void refresh()}>
              Retry
            </button>
          </div>
        )}
        <div className="stepped-panel" aria-busy={loading}>
          {loading && !loaded ? (
            <p className={adminEmpty} role="status">
              Loading users…
            </p>
          ) : !loaded ? (
            <p className={adminEmpty}>Users couldn't be loaded. Retry to reconnect.</p>
          ) : (
            <>
              <table className="w-full border-collapse text-left max-md:block">
                <thead className="border-b border-neutral-700 text-neutral-400 max-md:hidden">
                  <tr>
                    <th className="px-5 py-3.5 font-normal" scope="col">
                      User
                    </th>
                    <th className="px-5 py-3.5 font-normal" scope="col">
                      Created
                    </th>
                    <th className="px-5 py-3.5 font-normal" scope="col">
                      Last seen{" "}
                      <span
                        className="group relative ml-1 inline-flex size-4 cursor-help items-center justify-center rounded-full border border-neutral-500 text-xs"
                        tabIndex={0}
                        aria-label="Last seen reflects observed authenticated activity, not live presence."
                      >
                        ?
                        <span
                          className="absolute top-6 right-0 z-10 hidden w-60 rounded-md border border-neutral-700 bg-neutral-800 p-2.5 text-xs group-hover:block group-focus:block"
                          role="tooltip"
                        >
                          Last seen reflects observed authenticated activity, not live presence.
                        </span>
                      </span>
                    </th>
                    <th className="px-5 py-3.5 font-normal" scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800 max-md:block">
                  {visible.map((user) => (
                    <tr
                      className="max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2 max-md:p-4"
                      key={user.id}
                    >
                      <td className="col-span-full flex min-h-11 flex-wrap items-center gap-3 text-neutral-100 max-md:mb-1.5 md:min-h-20 md:px-5 md:py-4">
                        <Avatar username={user.username} avatar={user.avatar} />
                        <span className="wrap-anywhere">{user.username}</span>
                        {user.admin && (
                          <span className="rounded border border-slate-600 bg-slate-800 px-2 py-px text-xs text-blue-200">
                            Admin
                          </span>
                        )}
                      </td>
                      <td className={dateCell}>
                        <span className="md:hidden">Created: </span>
                        <time
                          title={exactDate(user.createdAt)}
                          dateTime={user.createdAt ?? undefined}
                        >
                          {user.createdAt
                            ? new Date(user.createdAt).toLocaleDateString(undefined, {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              })
                            : "Unknown"}
                        </time>
                      </td>
                      <td className={dateCell}>
                        <span className="md:hidden">Last seen: </span>
                        <time
                          title={exactDate(user.lastSeenAt)}
                          dateTime={user.lastSeenAt ?? undefined}
                        >
                          {relativeDate(user.lastSeenAt)}
                        </time>
                      </td>
                      <td className="col-start-2 row-start-2 row-end-4 space-x-1.5 self-center text-right whitespace-nowrap md:px-5 md:py-4">
                        <button
                          className={adminButton}
                          aria-label={`Edit ${user.username}`}
                          disabled={busy || loading}
                          onClick={(event) => {
                            panelOrigin.current = event.currentTarget;
                            setError("");
                            setEditing(user);
                          }}
                        >
                          Edit
                        </button>
                        <DropdownMenu.Root>
                          <DropdownMenu.Trigger
                            className={iconButton}
                            disabled={busy || loading}
                            aria-label={`More actions for ${user.username}`}
                          >
                            <MoreHorizontal size={20} />
                          </DropdownMenu.Trigger>
                          <DropdownMenu.Portal>
                            <DropdownMenu.Content
                              className="stepped-panel z-60 min-w-48 max-w-screen bg-neutral-800 p-1.5 font-sans text-sm text-neutral-100 shadow-lg scheme-dark"
                              align="end"
                              sideOffset={6}
                            >
                              <DropdownMenu.Item
                                className={menuItem}
                                onSelect={() => {
                                  setError("");
                                  setConfirmation({ user, action: "reset" });
                                }}
                              >
                                Reset password
                              </DropdownMenu.Item>
                              <DropdownMenu.Separator className="my-1 h-px bg-neutral-700" />
                              <DropdownMenu.Item
                                className={menuItem + " text-red-300"}
                                disabled={user.admin}
                                onSelect={() => {
                                  setError("");
                                  setConfirmation({ user, action: "delete" });
                                }}
                              >
                                Delete user
                              </DropdownMenu.Item>
                              {user.admin && (
                                <p className="max-w-48 px-3 py-1.5 text-xs text-neutral-400">
                                  The configured admin cannot be deleted.
                                </p>
                              )}
                            </DropdownMenu.Content>
                          </DropdownMenu.Portal>
                        </DropdownMenu.Root>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filtered.length === 0 && (
                <div className={adminEmpty}>
                  <h2 className="wrap-anywhere font-sans text-base font-semibold text-neutral-100">
                    {users.length ? "No matching users" : "No users yet"}
                  </h2>
                  <p>
                    {users.length
                      ? "Try another username or clear your search."
                      : "Create a user to give a driver access."}
                  </p>
                  {users.length > 0 && (
                    <button
                      className={adminButton}
                      onClick={() => {
                        setQuery("");
                        setPage(0);
                      }}
                    >
                      Clear search
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
        {loaded && (
          <footer className={adminPagination}>
            <span>
              {filtered.length
                ? `${currentPage * pageSize + 1}–${Math.min((currentPage + 1) * pageSize, filtered.length)} of ${filtered.length} users`
                : "0 users"}
            </span>
            <div className="flex items-center gap-3 max-md:w-full max-md:justify-between">
              <button
                className={adminButton}
                disabled={currentPage === 0}
                onClick={() => setPage(currentPage - 1)}
              >
                Previous
              </button>
              <span>
                Page {currentPage + 1} of {pages}
              </span>
              <button
                className={adminButton}
                disabled={currentPage + 1 >= pages}
                onClick={() => setPage(currentPage + 1)}
              >
                Next
              </button>
            </div>
          </footer>
        )}
      </div>
      <Dialog.Root
        open={creating}
        onOpenChange={(open) => {
          if (!busy) setCreating(open);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
          <Dialog.Content
            className={dialog}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              panelOrigin.current?.focus();
            }}
          >
            <Dialog.Title className="mr-8 font-sans text-xl font-semibold">
              Create user
            </Dialog.Title>
            <Dialog.Description className="mt-1 text-neutral-400">
              Choose a password. The driver can keep it or change it later.
            </Dialog.Description>
            <CreateUserForm
              busy={busy}
              error={error}
              onSubmit={(username, password) =>
                void run("create", async () => {
                  const result = await adminAPI.create(username, password);
                  setUsers((current) => [
                    ...current,
                    { ...result.user, createdAt: null, lastSeenAt: null },
                  ]);
                  showSecret(result.user.username, password, false);
                  setCreating(false);
                  setQuery("");
                  setPage(0);
                  setNotice(`User ${result.user.username} created`);
                  await refresh();
                })
              }
            />
            <Dialog.Close className={closeButton} aria-label="Close create user" disabled={busy}>
              <X size={20} />
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open && !busy) setEditing(undefined);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
          <Dialog.Content
            className={panel + " inset-y-0 right-0 w-full max-w-md"}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              panelOrigin.current?.focus();
            }}
          >
            <Dialog.Title className="mr-8 font-sans text-xl font-semibold">Edit user</Dialog.Title>
            <Dialog.Description className="mt-1 text-neutral-400">
              Update {editing?.username}'s profile.
            </Dialog.Description>
            {editing && (
              <ProfileEditor
                key={editing.id}
                user={editing}
                busy={busy}
                error={error}
                onError={setError}
                onCancel={() => setEditing(undefined)}
                onSave={(name, avatar) =>
                  void run("save", async () => {
                    const next = await adminAPI.update(editing.id, name, avatar);
                    setUsers((current) =>
                      current.map((item) => (item.id === editing.id ? { ...item, ...next } : item)),
                    );
                    setEditing(undefined);
                    setNotice("Profile saved");
                    if (editing.admin) {
                      try {
                        onAccountSaved(await accountAPI.current());
                      } catch (failure) {
                        onFailure(failure);
                        setNotice("Profile saved. Reload to update your account details.");
                      }
                    }
                  })
                }
              />
            )}
            <Dialog.Close className={closeButton} disabled={busy} aria-label="Close editor">
              <X size={20} />
            </Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <AlertDialog.Root
        open={Boolean(confirmation)}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirmation(undefined);
        }}
      >
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
          <AlertDialog.Content className={dialog}>
            <AlertDialog.Title className="mr-8 font-sans text-xl font-semibold">
              {confirmation?.action === "delete" ? "Delete user permanently?" : "Reset password?"}
            </AlertDialog.Title>
            <AlertDialog.Description className="mt-1 text-neutral-400">
              <strong>{confirmation?.user.username}</strong>:{" "}
              {confirmation?.action === "delete"
                ? "Permanently removes this account and avatar."
                : "Generates a new temporary password."}{" "}
              All devices will be logged out and multiplayer participation will end.
            </AlertDialog.Description>
            {error && (
              <p className={adminError} role="alert">
                {error}
              </p>
            )}
            <div className={formActions}>
              <AlertDialog.Cancel className={adminButton} disabled={busy}>
                Cancel
              </AlertDialog.Cancel>
              <button
                className={confirmation?.action === "delete" ? destructive : primary}
                disabled={busy}
                onClick={() => {
                  if (!confirmation) return;
                  void run(confirmation.action, async () => {
                    const { user, action } = confirmation;
                    if (action === "delete") {
                      await adminAPI.delete(user.id);
                      setUsers((current) => current.filter((item) => item.id !== user.id));
                      setNotice(`User ${user.username} deleted`);
                    } else {
                      const result = await adminAPI.reset(user.id);
                      showSecret(user.username, result.temporaryPassword);
                    }
                    setConfirmation(undefined);
                  });
                }}
              >
                {busy
                  ? pending === "delete"
                    ? "Deleting…"
                    : "Resetting…"
                  : confirmation?.action === "delete"
                    ? "Permanently delete"
                    : "Confirm reset"}
              </button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </main>
  );
}

function CreateUserForm({
  busy,
  error,
  onSubmit,
}: {
  busy: boolean;
  error: string;
  onSubmit: (username: string, password: string) => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  return (
    <form
      className="mt-7 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(username, password);
      }}
    >
      <label className="flex flex-col gap-2">
        New username
        <input
          className={adminInput}
          value={username}
          disabled={busy}
          required
          pattern="[A-Za-z0-9_]{3,24}"
          minLength={3}
          maxLength={24}
          aria-describedby="create-username-hint"
          onChange={(event) => setUsername(event.target.value)}
        />
      </label>
      <p id="create-username-hint" className="-mt-1.5 text-xs text-neutral-400">
        {usernameHint}
      </p>
      <label className="flex flex-col gap-2">
        Password
        <input
          className={adminInput}
          value={password}
          disabled={busy}
          required
          minLength={6}
          maxLength={1024}
          autoComplete="new-password"
          aria-describedby="create-password-hint"
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      <button
        type="button"
        className={adminButton}
        disabled={busy}
        onClick={() => {
          // Rejection sampling avoids modulo bias while preserving leading zeros.
          let value: number;
          do {
            value = crypto.getRandomValues(new Uint32Array(1))[0];
          } while (value >= 4294000000);
          setPassword(String(value % 1000000).padStart(6, "0"));
        }}
      >
        Auto Generate
      </button>
      <p id="create-password-hint" className="-mt-1.5 text-xs text-neutral-400">
        At least 6 characters. Share with the driver; no password change required.
      </p>
      {error && (
        <p className={adminError} role="alert">
          {error}
        </p>
      )}
      <div className={formActions}>
        <Dialog.Close className={adminButton} disabled={busy}>
          Cancel
        </Dialog.Close>
        <button className={primary} disabled={busy}>
          {busy ? "Creating…" : "Create user"}
        </button>
      </div>
    </form>
  );
}

function ProfileEditor({
  user,
  busy,
  error,
  onSave,
  onCancel,
  onError,
}: {
  user: ManagedUser;
  busy: boolean;
  error: string;
  onSave: (username: string, avatar?: string) => void;
  onCancel: () => void;
  onError: (error: string) => void;
}) {
  const [username, setUsername] = useState(user.username);
  const [{ value: avatar, reading }, setAvatarDraft] = useState<AvatarDraft>({ reading: false });
  return (
    <form
      className="mt-7 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (reading) return;
        if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
          onError(`Username must contain ${usernameHint}`);
          return;
        }
        onSave(username, avatar);
      }}
    >
      <div className="mb-4 flex flex-col items-start gap-3.5">
        <AvatarEditor
          username={username}
          avatar={user.avatar}
          disabled={busy}
          onChange={setAvatarDraft}
          onError={onError}
        />
      </div>
      <label className="flex flex-col gap-2">
        Username
        <input
          className={adminInput}
          value={username}
          disabled={busy}
          maxLength={24}
          aria-describedby="edit-username-hint"
          onChange={(event) => setUsername(event.target.value)}
        />
      </label>
      <p className="-mt-1.5 text-xs text-neutral-400" id="edit-username-hint">
        {usernameHint}
      </p>
      {error && (
        <p className={adminError} role="alert">
          {error}
        </p>
      )}
      <div className={formActions}>
        <button type="button" className={adminButton} disabled={busy} onClick={onCancel}>
          Cancel edit
        </button>
        <button className={primary} disabled={busy || reading}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
