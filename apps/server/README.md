# Server module ownership

`cmd/diagnostic` constructs `server`, the process owner. `server` wires `transport`,
`accounthttp`, `multiplayer` and `accounts`, starts/stops their listeners and workers,
and combines listener, drain and history health for private operator readiness.
The loopback operator listener closes with the process; no operator routes are public.

- `transport`: HTTPS/WebSocket/WebTransport, wire/origin validation, single-use
  channel tickets, paired teardown and shared queue/in-flight budgets.
- `multiplayer`: one serialized owner for rooms, seats, admission, reconnect,
  countdown, simulation, authority, outcomes and draining. `Handle` binds a seat
  to one connection generation; baselines, authority and presence are copies.
  `Advance` uses the injected clock, also used by the periodic worker.
- `accounthttp`: account/admin/chat routes, request validation, cookies and HTTP
  responses. Its multiplayer interface exposes room-derived values and identity
  publication/revocation; conversation and suggestion rules stay in `accounts`.
- `accounts`: durable accounts, sessions, profiles, conversations, messages,
  read positions, finished-round facts and race history.

The process supplies one authentication mutex to admission, ticket consumption,
HTTP auth/profile mutations and private history persistence. Durable auth changes
complete before multiplayer revocation/publication, under that ordering lock.
Gameplay never holds this lock. No SQLite or socket I/O holds the multiplayer mutex.
The transport connection factory allocates delivery state only; `Delivery.Room`
only enqueues copied snapshots. Paired closure reports disconnection via its handle,
and replaced handles cannot affect current seats.

History and finished-round retry workers are private to `multiplayer`. Work carries
immutable values and room/round identities, survives room removal, and applies
completion only to its original round. Profile cleanup is coordinated by `server`
using copied live/captured avatar references under the authentication mutex.

Existing real-transport regressions remain in `transport/*_test.go` and instantiate
`server`. Ownership-specific regressions moved to `multiplayer` with their assertions
preserved; interface regressions use a controlled clock. Browser evidence hashes
all production Go files in the four extracted modules.

# Native Go server mechanics and transport diagnostic

`simulation` is a serialized headless round owner for common multiplayer movement, shifts, NOS, next-tick authenticated-intent admission, control freshness and lag abandonment. `configuration` captures canonical JSON settings with semantic/resource validation and private value-owned state. `track` shares xorshift32 and lane/type selection with TypeScript, supports Long Drive anchors and chronological multiplayer placement, and retains stable identities through extension/retirement.

Use Go 1.26.0 from `.go-version`. `go vet ./...`, `go test ./...` and `go build ./...` remain mandatory workspace checks. Native tests consume shared configuration, timeline, geometry, seeded-placement and wire fixtures. Continuous position tolerance is `0.000001 + 1e-12 * abs(expected)`; decisions, integer event times, seed words and identities match exactly.

Call `configuration.Capture` with the canonical `packages/contracts/configuration/defaults.json` definition and optional JSON overrides before creating a round. Pass authenticated seat identities to `simulation.New` and separately to `Submit`; payload identities never authenticate themselves. Call `AdvanceTo` with monotonic seconds since announced round zero. The coordinator must exclude countdown and call `Disconnect` immediately on pair loss. Snapshots/events expose copies. Submit traffic-limit errors require explicit paired failure/recovery by the transport adapter.

Protocol version 1 provides generated binary contracts and handwritten wire-state/resource validation in `protocol/`. Run `pnpm generate` and `pnpm check:generated` from the root after schema changes. Contact/blocking/returns, object interactions and outcomes remain later gameplay slices; this module does not yet implement a complete multiplayer game. See [the #28 checkpoint](../../docs/preservation/mechanics-checkpoint.md).

The workspace build uses `go build -buildvcs=false ./...` so compilation does not depend on access to Git metadata in linked worktrees or restricted build environments. This disables automatic Git revision/dirty-state stamping in Go binaries; acceptance evidence records the tested revision separately. When building directly from this module in the same environment, use that command too.

Stage 4/#29 supplies real HTTPS/WebSocket and HTTP/3 UDP listeners in `transport/`, with executable `cmd/diagnostic` and `cmd/devcert` commands. See [transport setup, contracts and limitations](transport/README.md). Run `pnpm test:transport` from the root in addition to the existing checks. The diagnostic fixture does not start multiplayer gameplay; Stage 4 exit still requires #28 parity and the applicable supported-browser/certificate evidence.

#30 adds product rooms as the executable's default mode. Run `pnpm dev:transport` for the React room UI, `pnpm test:rooms` for its mandatory two-browser scenarios, and `--diagnostic` for the retained Stage 4 fixture. The slice ends at shared round zero; movement is #31. See [room checkpoint](../../docs/preservation/rooms-checkpoint.md) for the owner's completed Stage 4 entry confirmation, evidence and remaining acceptance boundaries.

Persistent username/password accounts, setup, session/security boundaries and authenticated multiplayer are documented in [accounts](accounts/README.md). Product admission fails closed without an account store. The executable opens SQLite through `--database`; Docker mounts the persistent accounts volume. Run `pnpm test:accounts` for the actual login-to-gameplay/logout browser path.

### Bot playtesting

Drag Race and Road Rage use the `bots` section of the shared
[configuration defaults](../../packages/contracts/configuration/defaults.json).
To override it, save the contents of `bots` as a standalone JSON object and pass
`-bot-tuning /path/to/bot-tuning.json` or set `DASHDEVIL_BOT_TUNING` to that path.
For Docker, mount the containing directory and use the path inside the container.
The server reads the override on Start Round and captures its settings for that
round. Edit or atomically replace the file between rounds. If it cannot be read
or validated, the server logs `bot_tuning_invalid` and keeps the last valid
settings, using the shared defaults until a valid override is read.

| Setting | Range | Effect |
| --- | --- | --- |
| `reactionMs` | 100–1500 ms, whole milliseconds | Delay from observation to a planned action, with up to 15% jitter and execution on the next available simulation tick. |
| `accuracy` | 0–1 | Probability of noticing each visible obstacle, heart or opponent when planning. |
| `aggression` | 0–1 | How readily the Road Rage bot takes contact opportunities. |
| `mistakeProbability` | 0–1 | Probability of substituting a random action for the planned one. |

Use the same tuning across both modes. Play several rounds per mode against
experienced players before adjusting the defaults, and assess each mode's
results separately.
