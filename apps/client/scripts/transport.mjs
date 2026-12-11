import fs from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import os from "node:os";
import { isIPv4 } from "node:net";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const test = process.argv.includes("--test");
const crossSite = test && process.argv.includes("--cross-site");
const sameOrigin = test && process.argv.includes("--same-origin");
const split = crossSite || (test && process.argv.includes("--split"));
if (sameOrigin && split) throw new Error("Choose one hosting mode");
const chat = process.argv.includes("--chat");
const admin = process.argv.includes("--admin");
const accounts = process.argv.includes("--accounts");
const bots = process.argv.includes("--bots");
const dense = process.argv.includes("--dense");
const failures = process.argv.includes("--failures");
const responsibility = process.argv.includes("--responsibility");
const rage = process.argv.includes("--rage");
const rageDefault = process.argv.includes("--rage-default");
const groups = process.argv.includes("--groups");
const finality = process.argv.includes("--finality");
const maintenance = process.argv.includes("--maintenance");
const lifecycle = process.argv.includes("--lifecycle");
const boundaries = process.argv.includes("--boundaries");
const hearts = process.argv.includes("--hearts");
const objects = hearts || process.argv.includes("--objects");
const contacts = process.argv.includes("--contacts");
const race = groups || finality || contacts || process.argv.includes("--race");
const rooms =
  chat ||
  admin ||
  accounts ||
  bots ||
  dense ||
  failures ||
  responsibility ||
  rage ||
  rageDefault ||
  boundaries ||
  maintenance ||
  lifecycle ||
  objects ||
  race ||
  process.argv.includes("--rooms");
const diagnostic = process.argv.includes("--diagnostic") || (test && !rooms);
const args = process.argv.slice(2);
const ipIndex = args.indexOf("--ip");
const lan = args.includes("--lan") || ipIndex !== -1;
if (args.includes("--help")) {
  console.log("Usage: pnpm dev:transport [--lan] [--ip IPv4] [--renew]");
  process.exit(0);
}
if (test && lan) throw new Error("LAN options cannot be used with browser tests");
const addresses = [
  ...new Set(
    Object.values(os.networkInterfaces())
      .flat()
      .filter((entry) => entry && entry.family === "IPv4" && !entry.internal)
      .map((entry) => entry.address),
  ),
];
if (ipIndex !== -1 && !isIPv4(args[ipIndex + 1] ?? ""))
  throw new Error("--ip requires an IPv4 address");
if (lan && ipIndex === -1 && addresses.length !== 1)
  throw new Error(`Select your Wi-Fi IP with --ip. Available: ${addresses.join(", ") || "none"}`);
const host = lan ? (ipIndex === -1 ? addresses[0] : args[ipIndex + 1]) : "127.0.0.1";
if (lan && !addresses.includes(host)) throw new Error("--ip must belong to this computer");
const bindHost = lan ? "0.0.0.0" : "127.0.0.1";
const origin = `https://${split ? "play.dashdevil.test" : host}:${sameOrigin ? 8443 : 4173}`;
const secondOrigin = crossSite ? "https://play.dashdevil-alt.test:4173" : undefined;
const directory = test
  ? fs.mkdtempSync(path.join(os.tmpdir(), "dashdevil-transport-"))
  : path.join(root, ".local/transport");
fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
const serverDirectory = path.join(root, "apps/server");
function run(command, args, cwd = serverDirectory) {
  const result = spawnSync(command, args, { cwd, env: process.env, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
}
run("go", [
  "run",
  "./cmd/devcert",
  "--dir",
  directory,
  "--server",
  `https://${host}:8443`,
  ...(process.argv.includes("--renew") ? ["--renew"] : []),
]);
const configPath = path.join(directory, "config.json");
const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
let httpsCert = path.join(directory, "webtransport.pem"),
  httpsKey = path.join(directory, "webtransport-key.pem");
if (!test) {
  const check = spawnSync("mkcert", ["-CAROOT"], { encoding: "utf8" });
  if (check.status !== 0)
    throw new Error(
      "Trusted local HTTPS requires mkcert. Install mkcert, run mkcert -install, then rerun pnpm dev:transport. The test harness uses a certificate-scoped Chrome trust pin only.",
    );
  httpsCert = path.join(directory, "https.pem");
  httpsKey = path.join(directory, "https-key.pem");
  run(
    "mkcert",
    [
      "-cert-file",
      httpsCert,
      "-key-file",
      httpsKey,
      "localhost",
      "127.0.0.1",
      "::1",
      ...(lan ? [host] : []),
    ],
    root,
  );
}
run("go", ["build", "-o", path.join(directory, "diagnostic-server"), "./cmd/diagnostic"]);
const backend = crossSite
  ? "https://api.dashdevil-services.test:8443"
  : split
    ? "https://api.dashdevil.test:8443"
    : config.server;
const builtClient = path.join(directory, "client");
if (sameOrigin) {
  const build = spawnSync("pnpm", ["exec", "vite", "build", "--outDir", builtClient], {
    cwd: path.join(root, "apps/client"),
    env: { ...process.env, VITE_MULTIPLAYER_DEBUG: "true" },
    stdio: "inherit",
  });
  if (build.status !== 0) throw new Error(`Same-origin client build failed (${build.status})`);
}

const database = path.join(directory, "accounts.sqlite");
// Test credentials stay in the test-process environment, never the browser config.
const testPassword = test && !diagnostic ? randomBytes(24).toString("base64url") : "";

const children = [];
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill(test && child === children[0] ? "SIGKILL" : "SIGTERM");
}
function retainEvidence(code) {
  const output = path.join(
    root,
    "apps/client/test-results",
    `transport-${new Date().toISOString().replaceAll(":", "-")}`,
  );
  fs.mkdirSync(output, { recursive: true });
  for (const name of fs.readdirSync(directory)) {
    if (name === "config.json" || name === "server.log" || name.startsWith("browser-"))
      fs.cpSync(path.join(directory, name), path.join(output, name), { recursive: true });
  }
  const revision = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).stdout.trim();
  const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout;
  const hashes = Object.fromEntries(
    [
      "apps/client/tests/browser/fixtures/dense-drag-race.json",
      "apps/client/tests/browser/fixtures/dense-road-rage.json",
      "apps/client/tests/browser/dense.spec.ts",
      "apps/client/tests/browser/fixtures/failures-drag-race.json",
      "apps/client/tests/browser/fixtures/failures-road-rage.json",
      "apps/client/tests/browser/failures.spec.ts",
      "apps/client/tests/browser/fixtures/responsibility-track.json",
      "packages/contracts/race/responsibility.json",
      "apps/client/tests/browser/responsibility.spec.ts",
      "apps/client/tests/browser/responsibility.html",
      "apps/server/simulation/contacts.go",
      "apps/client/src/game/multiplayer/RaceSession.ts",
      "apps/client/tests/browser/fixtures/road-rage-track.json",
      "packages/contracts/race/road-rage.json",
      "apps/client/tests/browser/road-rage.spec.ts",
      "apps/client/tests/browser/fixtures/lifecycle-boundaries.json",
      "apps/client/tests/browser/boundaries.spec.ts",
      ...["multiplayer", "accounthttp", "server", "transport"].flatMap((directory) =>
        fs
          .readdirSync(path.join(serverDirectory, directory))
          .sort()
          .filter((name) => name.endsWith(".go") && !name.endsWith("_test.go"))
          .map((name) => `apps/server/${directory}/${name}`),
      ),
      "apps/client/tests/browser/groups.spec.ts",
      "apps/client/tests/browser/fixtures/finality-track.json",
      "apps/client/tests/browser/finality.spec.ts",
      "packages/simulation/multiplayer.ts",
      "apps/server/simulation/simulation.go",
      "apps/server/simulation/objects.go",
      "apps/client/src/game/multiplayer/PairedConnection.ts",
      "apps/client/src/screens/MultiplayerScreen.tsx",
      "apps/client/playwright.transport.config.ts",
      "apps/server/go.mod",
      "apps/server/go.sum",
      "apps/server/transport/diagnostic.json",
      "packages/contracts/protocol/fixtures.json",
      "packages/contracts/race/fixtures.json",
      "packages/contracts/race/objects.json",
      "packages/contracts/race/contacts.json",
      "apps/client/tests/browser/fixtures/contacts-track.json",
      "apps/client/tests/browser/fixtures/hearts-track.json",
      "apps/client/tests/browser/fixtures/clear-track.json",
      "packages/contracts/configuration/defaults.json",
      "pnpm-lock.yaml",
    ].map((file) => [
      file,
      createHash("sha256")
        .update(fs.readFileSync(path.join(root, file)))
        .digest("hex"),
    ]),
  );
  const go = spawnSync("go", ["version"], {
    cwd: serverDirectory,
    env: process.env,
    encoding: "utf8",
  }).stdout.trim();
  const pnpm = spawnSync("pnpm", ["--version"], {
    env: process.env,
    encoding: "utf8",
  }).stdout.trim();
  fs.writeFileSync(
    path.join(output, "manifest.json"),
    JSON.stringify(
      {
        version: 1,
        fixture: dense
          ? "validated maximum-speed/density separated state in both modes; bounded native baseline drain and authority reader stall"
          : failures
            ? "validated empty long rounds in both modes; 60s application bandwidth, stalled input writer and paired fresh-control recovery"
            : responsibility
              ? "validated apps/client/tests/browser/fixtures/responsibility-track.json; empty track, 6HP, 15s; native contact damage and application-delayed authority reversal"
              : rage
                ? "validated apps/client/tests/browser/fixtures/road-rage-track.json: 8s, 6HP, 200-unit slices; mode changes, deadline and rematch"
                : rageDefault
                  ? "shipped default Road Rage; obstacle survival and HP elimination"
                  : boundaries
                    ? "default Drag Race with validated apps/client/tests/browser/fixtures/lifecycle-boundaries.json: 2s grace, 2s idle, 1s warning; native room actions and transport loss"
                    : groups
                      ? "validated apps/client/tests/browser/fixtures/finality-track.json; 1Hz test tick-boundary finish, pending-group recovery baseline capture"
                      : finality
                        ? "validated apps/client/tests/browser/fixtures/clear-track.json; delayed room state, outcome before incomplete recovery baseline, swapped seats"
                        : maintenance
                          ? "default Drag Race; completed and active rooms under a two-second test maintenance deadline"
                          : lifecycle
                            ? "shipped default Drag Race; menu/focus, paired recovery, shared results and reused-connection rematch"
                            : contacts
                              ? "validated apps/client/tests/browser/fixtures/contacts-track.json; swept returns, overtaking and persistent tailgating"
                              : objects
                                ? hearts
                                  ? "validated apps/client/tests/browser/fixtures/hearts-track.json; reserved heart contention and confirmed finish"
                                  : "shipped default Drag Race configuration; random server seed; obstacles and HP elimination"
                                : race
                                  ? "validated apps/client/tests/browser/fixtures/clear-track.json; real room driving and confirmed finish"
                                  : rooms
                                    ? "React private rooms; random server seed; round zero and released controls"
                                    : "current-protocol diagnostic continuation, seed 1, frozen positions 100.125/20000.5, released controls",
        revision,
        dirty,
        worktreeDiffSha256: createHash("sha256")
          .update(
            spawnSync("git", ["diff", "HEAD", "--binary"], {
              cwd: root,
              maxBuffer: 128 * 1024 * 1024,
            }).stdout,
          )
          .digest("hex"),
        hashes,
        go,
        pnpm,
        node: process.version,
        platform: process.platform,
        architecture: process.arch,
        cpu: os.cpus()[0]?.model,
        release: os.release(),
        trust:
          "Chrome process-scoped HTTPS SPKI pin; WebTransport certificate SHA-256 pin; no global trust bypass",
        exitCode: code,
        originalDirectory: directory,
      },
      null,
      2,
    ),
  );
  console.log(`Retained transport evidence: ${output}`);
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stop();
    process.exitCode = 1;
  });
const serverLog = fs.openSync(path.join(directory, "server.log"), "a", 0o600);
const server = spawn(
  path.join(directory, "diagnostic-server"),
  [
    ...(dense
      ? [
          "--drag-race-config",
          path.join(root, "apps/client/tests/browser/fixtures/dense-drag-race.json"),
          "--road-rage-config",
          path.join(root, "apps/client/tests/browser/fixtures/dense-road-rage.json"),
        ]
      : []),
    ...(failures
      ? [
          "--drag-race-config",
          path.join(root, "apps/client/tests/browser/fixtures/failures-drag-race.json"),
          "--road-rage-config",
          path.join(root, "apps/client/tests/browser/fixtures/failures-road-rage.json"),
        ]
      : []),
    ...(responsibility
      ? [
          "--road-rage-config",
          path.join(root, "apps/client/tests/browser/fixtures/responsibility-track.json"),
        ]
      : []),
    ...(rage || bots
      ? [
          "--road-rage-config",
          path.join(root, "apps/client/tests/browser/fixtures/road-rage-track.json"),
          "--drag-race-config",
          path.join(root, "apps/client/tests/browser/fixtures/clear-track.json"),
        ]
      : []),
    ...(maintenance ? ["--admin-address", "127.0.0.1:8444", "--drain-timeout", "2s"] : []),
    ...(diagnostic ? ["--diagnostic"] : []),
    ...(boundaries || hearts || race
      ? [
          "--drag-race-config",
          path.join(
            root,
            boundaries
              ? "apps/client/tests/browser/fixtures/lifecycle-boundaries.json"
              : groups
                ? "apps/client/tests/browser/fixtures/finality-track.json"
                : hearts
                  ? "apps/client/tests/browser/fixtures/hearts-track.json"
                  : contacts
                    ? "apps/client/tests/browser/fixtures/contacts-track.json"
                    : "apps/client/tests/browser/fixtures/clear-track.json",
          ),
        ]
      : []),
    "--address",
    `${bindHost}:8443`,
    "--origin",
    origin,
    ...(secondOrigin
      ? [
          "--frontends",
          JSON.stringify({ [origin]: `${origin}/`, [secondOrigin]: `${secondOrigin}/` }),
        ]
      : []),
    ...(crossSite && accounts ? ["--access-token-lifetime", "12s"] : []),
    ...(sameOrigin ? ["--static", builtClient] : []),
    "--database",
    database,
    "--cert",
    httpsCert,
    "--key",
    httpsKey,
    "--quic-cert",
    path.join(directory, "webtransport.pem"),
    "--quic-key",
    path.join(directory, "webtransport-key.pem"),
  ],
  {
    cwd: root,
    env: {
      ...process.env,
      ...(testPassword
        ? {
            ADMIN_USERNAME: "Test_Driver",
            ADMIN_PASSWORD: testPassword,
            ADMIN_PASSWORD_FILE: "",
            ADMIN_TEMPORARY_PASSWORD: accounts ? "true" : "false",
          }
        : {}),
    },
    stdio: ["ignore", serverLog, serverLog],
  },
);
children.push(server);
const env = {
  ...process.env,
  // Transport acceptance tests inspect diagnostics hidden from normal play.
  VITE_MULTIPLAYER_DEBUG: test ? "true" : process.env.VITE_MULTIPLAYER_DEBUG,
  DASHDEVIL_DENSE_TESTS: dense ? "1" : "",
  DASHDEVIL_FAILURE_TESTS: failures ? "1" : "",
  DASHDEVIL_RESPONSIBILITY_TESTS: responsibility ? "1" : "",
  DASHDEVIL_RAGE_TESTS: rage || rageDefault ? "1" : "",
  DASHDEVIL_RAGE_DEFAULT: rageDefault ? "1" : "",
  DASHDEVIL_BOUNDARY_TESTS: boundaries ? "1" : "",
  DASHDEVIL_GROUP_TESTS: groups ? "1" : "",
  DASHDEVIL_SERVER_LOG: path.join(directory, "server.log"),
  DASHDEVIL_FINALITY_TESTS: finality ? "1" : "",
  DASHDEVIL_MAINTENANCE_TESTS: maintenance ? "1" : "",
  DASHDEVIL_ADMIN_URL: maintenance ? "http://127.0.0.1:8444" : "",
  DASHDEVIL_LIFECYCLE_TESTS: lifecycle ? "1" : "",
  DASHDEVIL_CONTACT_TESTS: contacts ? "1" : "",
  DASHDEVIL_OBJECT_TESTS: objects ? "1" : "",
  DASHDEVIL_HEART_TESTS: hearts ? "1" : "",
  DASHDEVIL_RACE_TESTS: race ? "1" : "",
  DASHDEVIL_ROOM_TESTS: rooms && !bots ? "1" : "",
  DASHDEVIL_CHAT_TESTS: chat ? "1" : "",
  DASHDEVIL_ADMIN_TESTS: admin ? "1" : "",
  DASHDEVIL_ACCOUNT_TESTS: accounts ? "1" : "",
  DASHDEVIL_BOT_TESTS: bots ? "1" : "",
  DASHDEVIL_TEST_BACKEND: backend,
  DASHDEVIL_TEST_SECOND_ORIGIN: secondOrigin ?? "",
  DASHDEVIL_SAME_ORIGIN: sameOrigin ? origin : "",
  DASHDEVIL_TEST_ACCOUNT_PASSWORD: testPassword,
  DASHDEVIL_TRANSPORT_CONFIG: configPath,
  ...(split && {
    DASHDEVIL_SPLIT_ORIGIN: origin,
    VITE_BACKEND_ORIGIN: backend,
  }),
  DASHDEVIL_HTTPS_CERT: httpsCert,
  DASHDEVIL_HTTPS_KEY: httpsKey,
};
console.log(`Transport evidence directory: ${directory}`);
console.log(
  `HTTPS ${diagnostic ? "diagnostic page" : "private rooms"}: ${origin}/${diagnostic ? "transport.html" : ""}; certificate expires ${config.expires}`,
);
if (test) {
  const command = spawn(
    "pnpm",
    ["exec", "playwright", "test", "-c", "playwright.transport.config.ts"],
    { cwd: path.join(root, "apps/client"), env, stdio: "inherit" },
  );
  children.push(command);
  server.on("exit", (code) => {
    if (!stopping) {
      console.error(`Transport server exited early (${code})`);
      command.kill("SIGTERM");
    }
  });
  command.on("exit", (code) => {
    stop();
    retainEvidence(code ?? 1);
    process.exitCode = code ?? 1;
  });
} else {
  const appUrl = `${origin}/${diagnostic ? "transport.html" : ""}`;
  console.log(
    `\n${lan ? "Wi-Fi / LAN — open on your phone or Cmd+click on this Mac" : "Local app — Cmd+click to open"}:`,
  );
  console.log(`  ${appUrl}\n`);
  if (lan)
    console.log(
      "Phone: same Wi-Fi, trust mkcert rootCA.pem, allow TCP 4173 and TCP/UDP 8443. Use this same URL on the Mac to match CORS.",
    );
  const vite = spawn(
    "pnpm",
    ["exec", "vite", "--host", bindHost, "--port", "4173", "--strictPort"],
    { cwd: path.join(root, "apps/client"), env, stdio: "inherit" },
  );
  children.push(vite);
  for (const child of children)
    child.on("exit", () => {
      if (!stopping) {
        stop();
        process.exitCode = 1;
      }
    });
}
// A new invocation renews certificates within two days of expiry. --renew forces
// rotation and restarts both listeners, so old sessions cannot retain a stale pin.
