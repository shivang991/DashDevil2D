# Accounts and sessions

Accounts and sessions live in one SQLite database, including its WAL files. The server uses a named persistent Docker volume, or an explicit local `--database` path. Login survives a backend restart. Room simulations remain in memory, so a backend restart clears them.

Usernames are 3–24 ASCII letters, digits or underscores, stored with original capitalization and SQLite `NOCASE` uniqueness. Passwords contain 6–1024 Unicode characters, including spaces. Argon2id uses a random 16-byte salt, 64 MiB, three passes and four threads. SQLite stores password hashes and SHA-256 digests of the browser cookie and tokens. Browser sessions use random 256-bit credentials and expire after 30 days of inactivity.

The `__Host-dashdevil-session` cookie is persistent, Secure, HttpOnly, SameSite=Lax and host-only with Path=/, allowing top-level restoration across unrelated sites. The server applies the sliding deadline independently of the cookie expiry. It counts top-level restoration, a visible frontend visit or gameplay input as activity. Polling, presence heartbeats and grant renewal leave that deadline untouched. Login attempts are bounded per case-insensitive username (10/15 minutes) and TCP peer (100/15 minutes). Successful login clears that username’s failure budget. Behind nginx, the TCP peer budget is shared. Counters reset when the process restarts.

## Operator setup

No public registration exists. Set credentials in `infra/.env` before deploying:

```dotenv
ADMIN_USERNAME=Site_Admin
ADMIN_PASSWORD='your-strong-password'
```

Compose passes these to the server. First startup creates the single admin in the mounted database. Subsequent starts preserve existing credentials, including password changes made in the app. Changing these variables does not reset an existing admin. Use 3–24 ASCII letters, digits or underscores in the username and 6–1024 characters in the password. Keep `infra/.env` private and untracked.

For Docker secrets, leave `ADMIN_PASSWORD` empty, mount a Compose secret on the server and set `ADMIN_PASSWORD_FILE=/run/secrets/admin_password`. The path is inside the container; setting the variable alone does not mount the file. Never set both password sources.

Local development accepts the same environment variables with `pnpm dev:transport`, using `.local/transport/accounts.sqlite`. Direct server launches use their `--database` path. `pnpm dev` alone retains guest Long Drive. Set `ADMIN_TEMPORARY_PASSWORD=true` to require first-login replacement. With no credentials configured, startup preserves the existing behavior without creating an admin.

The `accounts` volume retains the database across server/container replacement. Preserve that volume during deployments and back up the database consistently with its WAL (or stop the server before copying the volume). Nginx forwards `/api/auth` and `/api/account` to the private TLS server. The private readiness/drain listener has no account-administration routes.

## HTTP and multiplayer boundaries

- `GET /api/auth/authorize` redirects interactive sign-in to the client’s `/login?transaction=…` route on the API origin or restores a browser session and redirects to its registered callback with transaction state and a two-minute, single-use PKCE S256 code.
- `POST /api/auth/exchange` and `POST /api/auth/refresh` return an origin-bound bearer access token and rotating refresh token. Each tab keeps its own grant in memory.
- `POST /api/auth/activity` records a visible visit or local play using the tab’s bearer token.
- `GET /api/account` returns the current account and session deadline. Account, chat, admin and authenticated room admission requests send the bearer token.
- `POST /api/account/password` checks the password and returns a short-lived continuation. A top-level visit from the initiating browser commits the password change, replaces its cookie and revokes the other browsers and their multiplayer connections.
- `POST /api/account/logout` revokes all grants and multiplayer access for this browser.

Temporary accounts can retrieve their login state, replace their password or log out. Multiplayer becomes available after password replacement. `Store.CreateTemporary` creates a first-login credential, not public registration. Normal profile/password editing is described below.

Every authenticated product seat records its owning account and browser session. Names come from the account. Admission/recovery requires a live non-temporary session, and recovery must match the original session. One-use room and gameplay tickets verify their issuing origin and validate the browser session when consumed. Expiry revokes active seats at the session deadline. `Server.RevokeSession` combines durable revocation with removal of all corresponding reconnect credentials, tickets and seats, using existing forfeit/abandonment rules. Admin reset/deletion holds the same authentication lock, atomically changes durable credentials and revokes account seats through the shared lifecycle path. A separate authentication mutex orders admission, ticket consumption and revocation. SQLite writes run outside gameplay ownership, so a blocked write leaves unrelated rooms running. Ticket consumption revalidates its in-memory ownership and expiry after the database lookup. Multiple devices, sessions and independent seats per account are allowed.

Logout clears tab reconnect state and revokes active game connections across registered origins. The browser’s other tabs detect revocation through their next server request or through the same-origin BroadcastChannel notification. Separate browser sessions stay signed in. The explicit `--diagnostic` mode retains its stationary guest transport fixture.

## Verification

`go test ./transport -run 'TestAccount|TestGuests|TestCredentialRules|TestTemporaryPassword|TestLogout|TestSessionExpiry|TestSessionRevocation'` exercises real HTTPS, SQLite reopen, rules, first-login replacement, session expiry, cross-site rejection, throttling, identity binding and seat/ticket revocation. `pnpm test:accounts` bootstraps a temporary admin through server startup environment, replaces its password in Chrome, reloads its durable login, plays Drag Race with an independent session, and verifies cross-tab logout/forfeit while the other session remains usable. `accounts-guest.spec.ts` covers guest gating, login Back and playable Long Drive. Existing multiplayer browser suites now obtain real independent logins through the same UI.

## Player profiles

Normal sessions can `POST /api/account/profile` with `{avatar?}`. Omit `avatar` to retain it, send an empty string to remove, or send base64 file bytes to replace. Username changes require the admin users endpoint, including for the admin’s own account. For older clients, a supplied unchanged username is accepted; a changed username returns 403 without changing the avatar. The store’s self-service update cannot rename accounts.

Uploads accept decoded JPEG, PNG and WebP, at most 0.5 MiB and 16 megapixels. The server downsizes to at most 512 pixels per side and re-encodes pixels as PNG, discarding metadata and trailing content. Immutable random avatar IDs reference BLOBs in the existing private SQLite database; the same persistent volume/backups cover profiles. `GET /api/account/avatars/:id` serves only stored PNG with nosniff and restrictive CSP. Successful responses use a one-day public immutable cache and an avatar-ID ETag; matching conditional requests return 304. Missing avatars use no-store. Removed avatars may remain in browser caches until expiry. Old images are deleted after current profiles and live room snapshots release them; startup removes orphaned snapshots because rooms do not survive a restart. Run one room-owner server per database, as with existing multiplayer ownership.

`POST /api/account/password` requires the current credential for normal sessions. The existing password and sessions stay valid until the initiating browser opens the continuation. Rotation rebinds that browser’s grants and seats to its fresh session, so its other tabs can keep playing. Temporary-password accounts complete the same handoff after choosing a new password.

The menu profile displays a read-only username and opens the avatar picker from a pencil icon. It supports explicit Save, discard on close, avatar preview/replace/remove and current-password changes. The shared player/admin avatar editor uses `browser-image-compression` with a locally bundled worker to resize images to at most 512 pixels per side and target 0.5 MiB PNG output before upload. Source files over 0.5 MiB are processed instead of rejected; final output is checked against the server’s 0.5 MiB limit. Replacement, removal and closing invalidate pending processing; failures retain the previous selection. Active rounds retain their starting username/avatar through their result; returning to the lobby and starting new rounds refresh saved account identity. Protocol 4 adds immutable avatar IDs to room seats; deploy client and server together. Proxy/server accept 3 MiB JSON bodies to accommodate base64-encoded uploads (now limited to 0.5 MiB); binary admission still enforces its own frame limit.

`go test ./transport -run TestProfile` covers avatar-only updates, rejected self-service renames without partial mutation, authorized admin renames and concurrent case-insensitive conflicts, rename login, persistence/restart, upload decoding/size/cleanup, frozen race identities and cross-device session/gameplay revocation. `pnpm test:accounts` covers explicit avatar Save/discard, keyboard picker access and focus return, retained server errors, compression of oversized valid images, avatar removal, password verification and other-device logout in Chrome.

## Admin users panel

Only the configured admin with a normal session can reach the users panel. Every `/api/account/admin` endpoint independently requires that authorization through shared middleware. Writes also require a registered Origin and JSON. The private readiness/drain listener stays separate.

- `GET /api/account/admin/users`: `{users}` with username, avatar, creation and last-observed authenticated activity timestamps. Migrated accounts have unknown creation times; an unobserved last-seen time is null. Activity is observed at successful login, authenticated HTTP requests and ticket consumption, not exact live presence.
- `POST /api/account/admin/users`: `{username,password}` creates a non-admin with the admin-chosen password (6–1024 characters), immediately eligible to play. Changing it later is optional.
- `POST /api/account/admin/users/:id/profile`: `{username,avatar?}` uses the same validation, atomic save, lobby refresh and frozen race/result snapshots as player edits, including for accounts still using temporary passwords.
- `POST /api/account/admin/users/:id/reset`: generates a temporary password and atomically revokes all sessions before removing seats, tickets and reconnect access. A fresh password change is required.
- `POST /api/account/admin/users/:id/delete`: requires `{confirm:true}` and permanently deletes a non-admin account and its sessions/profile. SQL and HTTP both protect the configured admin. Existing explicit-departure forfeit/abandonment semantics apply. Unreferenced avatars are removed; immutable avatars still referenced by active/result snapshots retain the existing snapshot lifetime.

Create returns only the user. Reset returns `temporaryPassword` only in that successful response. Only its Argon2id hash is persisted. The panel keeps the response in memory for copying and manual sharing, with dismissal; reload/navigation cannot reveal it. There is no password retrieval, email, role editing, history.

`node apps/client/scripts/transport.mjs --test --admin` exercises the admin UI in Chrome against real HTTPS/SQLite. `go test ./transport -run 'TestAdmin|TestEveryAdmin'` covers authorization, first login, profiles, metadata/restart, concurrent sessions/rooms, active forfeits, cleanup and rejected stale/authenticated recovery.

## Persistent chat

Normal authenticated accounts use `/api/account/chat`. Chat requires a regular account credential. Mutations also require a registered Origin and JSON. Search (`GET /search?q=...`) returns up to 50 case-insensitive substring matches plus the exact match count, excluding self. `POST /sync` receives a per-tab `client`, `activity` (`Active`, `Playing`, or `Offline`), and optional current `roomID` and selected `peerID`; it returns the pinned lobby opponent, message-ordered Acquaintances, ranked Suggested accounts and durable unread counts plus the selected account’s live identity/presence (including empty conversations). The server verifies lobby membership against the caller's session. No room transcript is created.

`GET /thread/:peer?after=0` reads only the caller's direct transcript in ascending pages of 200 messages. Opening it creates no messages or acquaintance. `POST /thread/:peer` accepts `{text,key}`: nonblank plain text of at most 2,000 Unicode characters and a caller-generated retry key. Keys are unique per sender; exact retries return the stored message, while conflicting reuse fails. The durable limit is 30 new messages per account per rolling minute (429, Retry-After 60). Retry keys remain reusable for their original messages even at the limit. `POST /thread/:peer/read` accepts `{through}` and monotonically advances only the caller's read position, capped to that pair's stored transcript. Read positions are never exposed to senders.

The client polls lists/presence every two seconds and the selected transcript every 1.5 seconds; offline recipients retrieve the same persisted history on return. Presence aggregates per-tab heartbeats and all live account sessions with priority Playing > Lobby > Active > Offline. Long Drive reports Playing even with chat hidden. Authoritative connected multiplayer seats supply Lobby/Playing. Heartbeats expire after **45 seconds** without renewal; revoked/expired sessions cease contributing immediately. A lost browser connection can therefore retain its last heartbeat status for at most 45 seconds. Presence itself is ephemeral; messages, retry keys and read positions survive restart. Gameplay ownership never waits on chat SQLite work.

Chat identities are separate, non-reusable IDs. Account deletion clears the identity's account link, removing its username/avatar/presence while preserving shared messages indefinitely. A replacement account with the same username or reused account row ID receives a fresh chat identity. Current profiles supply names and avatars for all surviving accounts.

Every authoritative finished/forfeited multiplayer round queues one idempotent history record with stable chat identity IDs captured at admission for the off-thread writer (250 ms flush interval, retry on database failure, final flush on graceful shutdown). Abandoned rounds, cancelled countdowns, same-account pairs and Long Drive never qualify. Suggestions sort by shared-round count, then newest shared round, then chat identity ID; exclude deleted accounts, self, the current lobby opponent and any exchanged-message pair. History before this feature's deployment is unavailable because prior releases did not persist rounds.

`go test ./transport -run TestChat` checks real HTTPS authorization, offline/retry delivery, monotonic reads, validation/throttling, deletion/restart retention, identity reuse isolation, multi-tab/session presence and stale timeout, lobby pinning and suggestions from actual forfeited rounds. `node apps/client/scripts/transport.mjs --test --chat` checks real-account browser messaging, unread badges, responsive layout, saved preferences and gameplay/result visibility.

## Multiplayer race history

The same SQLite volume retains Drag Race and Road Rage history indefinitely.
`race_history` has one cryptographically
namespaced round ID, mode, UTC microsecond start/end timestamps, gameplay duration,
authoritative outcome and end reason. `race_participant` identifies each of the two
seats independently, including two seats owned by one account. `drag_race_result`
and `road_rage_result` contain only final HP, score and road progress for each seat.
`race_bot` records the bot seat and its round-start name for signed-in practice.
Human names come from the current profile. Deleting an account sets its participant
references to NULL while preserving shared results. Race History reads the signed-in
player’s completed results via `GET /history` and badges bot opponents.

Only a successfully installed countdown crossing its gameplay start creates a
record. Cancelled countdowns, guest practice and Long Drive are excluded. Each
recorded rematch gets a new ID. A persistence worker commits the start before simulation advancement, outside
the gameplay mutex. Active publication and recovery admission wait for that start
barrier, so recovery cannot overtake a pending departure. Final results and the terminal outcome commit in one
transaction; duplicate writes preserve the first outcome. Failed writes remain
queued, log `race_history_retry`, disable readiness and prevent new round starts
until retry succeeds. A room cannot rematch while its preceding result is pending.
Shutdown waits for gameplay ownership to stop, then attempts to flush pending writes.
If storage remains unavailable, `race_history_shutdown_pending` reports that fact.

Before serving on startup, unfinished durable starts are marked abandoned with
`server_restart`. Recovery time is stored as the end timestamp; duration and final
car statistics remain unknown (NULL duration, no result rows). Other end reasons
are the authoritative protocol OutcomeReason codes, stored as decimal text. A
crash or unrecoverable storage outage can therefore recover an unfinished round
as abandoned, without claiming an uncommitted final result. Continue running one
room-owner process per database.

`go test ./accounts ./transport -run TestRaceHistory` covers both modes, rematches,
same-account seats, exact authoritative finals, duplicate writes, atomic rollback,
retry, cancellation, forfeits, abandonment, restart recovery, deletion and a blocked
SQLite writer without blocking gameplay ownership.

DM challenges use `POST /thread/:peer/challenge` with a retry `key` and optional `roomID` (zero reuses an eligible lobby belonging to the session). When no eligible lobby exists, the UI offers explicit room creation. The invitation is stored atomically with a real conversation message, sharing unread counts, rate limits and authenticated access. The chat authentication lock serializes retry lookup, pending checks and insertion. The same key replays the original message. A new key in either direction returns HTTP 409 while a challenge is pending. Each thread response reports the conversation-wide `pendingChallengeExpiresAt` (zero when clear) and `serverNow` in Unix milliseconds, independent of pagination. Subtract the timestamps to avoid depending on the browser clock. Thread responses include `challenges` for the current page plus at most 300 explicitly watched invitation IDs (`watch=1,2,...`). The client watches pending invitations until a terminal status arrives, even when no new messages follow the cursor. Historical metadata stays paginated; polling does not repeatedly scan every old invitation.

Invitations expire after five minutes. Room identity includes a server-run identifier and membership epoch: closing or filling a room invalidates its invitations permanently, including after a seat becomes free or a room code is reused. Restarted rooms cannot revive persisted invitations. Acceptance submits normal binary Join admission with `?challenge=<message-id>`; the server verifies the authenticated recipient, expiry, room eligibility and existing account seats under the same mutex as ordinary admission. Existing seats are never silently removed. Multiplayer gameplay/countdown prohibits acceptance; Long Drive hides the control. Admission retains host, mode selection and explicit readiness rules. Presence is never an authorization input.

`go test ./transport -run TestChallenge` covers concurrent sends in both directions, retries, independent conversations, offline delivery, eligible-room reuse, explicit acceptance, expiry, full/closed rooms, competing accepts/joins, gameplay, other-room membership and authentication. The chat browser scenario also creates a room from a DM, sends a challenge, accepts it and proceeds through ordinary lobby readiness. Client invitation tests cover disabled and terminal states.
