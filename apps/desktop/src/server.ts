// Manages the exxperts web server as a child process of the desktop app.
//
// The shell stays additive: it launches the exact same server the `exxperts
// web` launcher runs (the bundled apps/web-server/dist/server.mjs, or tsx over
// apps/web-server/src/index.ts in a tree without the bundle, with EXXETA_HOME,
// NODE_ENV=production and PORT), waits for /healthz, and reads the minted auth
// token from the app state dir. Nothing server-side changes for the app.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";

export const PORT = Number(process.env.EXXPERTS_DESKTOP_PORT ?? 8787);
export const SERVER_ORIGIN = `http://localhost:${PORT}`;

const LOG_LINES_KEPT = 300;

// The stop message's type; apps/web-server/src/server-stop.ts takes it as a stop.
const SERVER_STOP_MESSAGE = "exxperts:stop";
/** What the server says as its rooms do something else (apps/web-server/src/tell-desktop.ts). */
const ROOMS_CHANGED_MESSAGE = "exxperts:rooms-changed";
// The server's own stop ends within about 3.5 s (its 2 s wait, then its endings and its close).
const STOP_LIMIT_MS = 5000;
const SIGNAL_LIMIT_MS = 1000;
const KILL_LIMIT_MS = 2000;

// Packaged: the release-archive tree (app/ + vendor/) ships as an
// extraResource next to the asar, so the payload is exactly what the prebuilt
// archives install. Dev: the repo checkout three levels up from dist/.
export function serverRoot(): string {
  const override = process.env.EXXPERTS_DESKTOP_SERVER_ROOT;
  if (override && override.trim()) return path.resolve(override.trim());
  if (app.isPackaged) return path.join(process.resourcesPath, "server", "app");
  return path.resolve(__dirname, "..", "..", "..");
}

// The server must run under a real Node, not under Electron via
// ELECTRON_RUN_AS_NODE: the runtime's native modules (koffi, clipboard) are
// built for the plain-node ABI. Packaged builds will point this at the
// vendored node from the release archive.
export function nodeBinary(): string {
  const override = process.env.EXXPERTS_DESKTOP_NODE;
  if (override && override.trim()) return override.trim();
  if (app.isPackaged) {
    const vendored = process.platform === "win32"
      ? path.join(process.resourcesPath, "server", "vendor", "node", "node.exe")
      : path.join(process.resourcesPath, "server", "vendor", "node", "bin", "node");
    if (fs.existsSync(vendored)) return vendored;
    throw new Error(`The bundled Node runtime is missing at ${vendored}; the app package is incomplete.`);
  }
  const probe = process.platform === "win32"
    ? spawnSync("where", ["node"], { encoding: "utf8" })
    : spawnSync("/bin/sh", ["-lc", "command -v node"], { encoding: "utf8" });
  const found = probe.status === 0 ? (probe.stdout.split(/\r?\n/)[0] ?? "").trim() : "";
  if (found) return found;
  for (const candidate of ["/opt/homebrew/bin/node", "/usr/local/bin/node"]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("Could not find a Node runtime to start the exxperts server. Install Node or set EXXPERTS_DESKTOP_NODE.");
}

// Scratch mode: relocate ALL exxperts state (app + agent) under a scratch
// folder so dev runs never touch the real ~/.exxperts. Only the state moves:
// the server and everything it spawns resolve it via EXXPERTS_STATE_HOME and
// EXXPERTS_CODING_AGENT_DIR, while HOME stays the login home, so a dev run
// keeps the machine's downloaded browser, dotfiles and shared skills folder.
export function stateHome(): string {
  const scratch = process.env.EXXPERTS_DESKTOP_SCRATCH_HOME;
  if (scratch && scratch.trim()) return path.resolve(scratch.trim());
  // The exxperts home can be relocated: EXXPERTS_DATA_DIR pins it for
  // operators; otherwise the pointer written by Settings → Profiles → Move
  // names it, the same contract as the CLI/web launchers (state-profiles.cjs).
  const dataDir = process.env.EXXPERTS_DATA_DIR;
  if (dataDir && dataDir.trim()) return path.resolve(dataDir.trim());
  try {
    const pointed = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".exxperts.home.json"), "utf8")) as { dir?: unknown };
    if (typeof pointed.dir === "string" && pointed.dir.trim()) return path.resolve(pointed.dir.trim());
  } catch {
    // No pointer: the login home.
  }
  return os.homedir();
}

// Data-profile helpers shared with the CLI launcher (plain CJS in the server
// payload). Lazy: an older payload without the module only matters when a
// profile is actually in play.
type StateProfilesModule = {
  SWITCH_EXIT_CODE: number;
  readActiveProfile: (home: string) => string | null;
  writeActiveProfile: (home: string, name: string | null) => void;
  profileProblem?: (home: string) => { message: string; what: string; profiles: string[] } | null;
  serverEnvForProfile: (home: string, name: string | null) => Record<string, string>;
  activeTokenPath: (home: string) => string;
  adoptStateHome?: (loginHome: string, env: NodeJS.ProcessEnv) => { home: string; source: string };
  performPendingHomeMove?: (loginHome: string) => { to: string; mode: string } | null;
};
export function stateProfilesModule(): StateProfilesModule {
  return require(path.join(serverRoot(), "bin", "lib", "state-profiles.cjs")) as StateProfilesModule;
}

// Sign-in links and the server's proof that it is ours, shared with the CLI launcher.
type SignInLinkModule = {
  heldOnIpv6: (port: number) => Promise<boolean>;
  pageAddress: (port: number) => Promise<string>;
  provesItself: (port: number, token: string) => Promise<boolean>;
  /** Missing in a payload from before it. */
  runningOn?: (folder: string, token: string) => Promise<{ port: number } | null>;
  signInPath: (token: string) => string;
};
function signInLinkModule(): SignInLinkModule {
  return require(path.join(serverRoot(), "bin", "lib", "sign-in-link.cjs")) as SignInLinkModule;
}

/** Signs the app's own window in, once. */
export const windowSignIn = (token: string): string => `${SERVER_ORIGIN}${signInLinkModule().signInPath(token)}`;

/** The same for the person's browser, which every account of this computer can see being started with it. */
export async function browserSignIn(token: string): Promise<string> {
  return `${await signInLinkModule().pageAddress(PORT)}${signInLinkModule().signInPath(token)}`;
}

// Which entry starts the server, shared with the CLI launcher (plain CJS in
// the server payload, which always ships with this shell).
type ServerEntryModule = {
  serverLaunchArgs: (root: string, options?: { tsxLoader?: boolean }) => string[];
};

export function serverEnv(): NodeJS.ProcessEnv {
  const root = serverRoot();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    EXXETA_HOME: root,
    NODE_ENV: process.env.NODE_ENV || "production",
    PORT: String(PORT),
    // The desktop shell performs profile switches (main.ts watchdog); the
    // switch route refuses on servers that run without a supervisor.
    EXXPERTS_SWITCH_SUPERVISED: "1",
  };
  const scratch = process.env.EXXPERTS_DESKTOP_SCRATCH_HOME;
  if (scratch && scratch.trim()) {
    const home = path.resolve(scratch.trim());
    env.EXXPERTS_STATE_HOME = home;
    env.EXXPERTS_CODING_AGENT_DIR = path.join(home, ".exxperts", "agent");
  }
  // Exxperts home and data profiles, resolved on every start: a pending home
  // move (recorded by the server before it exited) is executed first, while
  // nothing has the trees open; then the active-profile pointer decides
  // which state tree inside the home the server runs against.
  let profiles: StateProfilesModule | null = null;
  try {
    profiles = stateProfilesModule();
  } catch {
    // Payload without the module: standard profile at the login home only.
  }
  if (profiles) {
    // Scratch mode (dev/tests) already relocated everything above and wins;
    // it must never execute a real pending move or adopt the real home.
    if (!(scratch && scratch.trim())) {
      // A move that cannot run must not keep the app from starting: it left
      // the old home whole and the pointer still names it, so the server
      // comes up there and the reason is logged.
      try {
        profiles.performPendingHomeMove?.(os.homedir());
      } catch (err) {
        console.error(`Could not move the exxperts data: ${(err as Error).message}. Continuing with the current location.`);
      }
      // Points the server CHILD at the resolved home (the shell's own env
      // stays untouched); a bad location throws its actionable message here
      // rather than silently starting against the login home.
      profiles.adoptStateHome?.(os.homedir(), env);
      env.EXXPERTS_HOME_MOVE_SUPERVISED = "1";
      env.EXXPERTS_LOGIN_HOME = os.homedir();
    }
    env.EXXPERTS_REAL_HOME = stateHome();
    const unsure = profiles.profileProblem?.(stateHome());
    if (unsure) throw new Error(unsure.message);
    Object.assign(env, profiles.serverEnvForProfile(stateHome(), profiles.readActiveProfile(stateHome())));
  }
  // The packaged app ships ripgrep as the "tools" extraResource; pointing the
  // server at it makes a fresh install grep-ready without a runtime download.
  // Guarded on existence so a package built without the resource (and every
  // dev run) behaves exactly as before.
  if (app.isPackaged) {
    const bundledTools = path.join(process.resourcesPath, "tools");
    if (fs.existsSync(bundledTools)) env.EXXETA_BUNDLED_TOOLS_DIR = bundledTools;
  }
  return env;
}

// The server tree's own version (in a packaged app: the bundled payload,
// which can differ from the shell version between releases).
export function payloadVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(serverRoot(), "package.json"), "utf8")) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "unknown";
  } catch {
    return "unknown";
  }
}

function tokenFile(): string {
  try {
    // The token belongs to the ACTIVE profile's tree, standard or named.
    return stateProfilesModule().activeTokenPath(stateHome());
  } catch {
    // Payload without the module: standard profile only.
    return path.join(stateHome(), ".exxperts", "app", "auth-token");
  }
}

export type PortState =
  | { kind: "free" }
  | { kind: "exxperts" }
  | { kind: "other"; detail: string };

// Classifies what (if anything) is listening on our port before we spawn.
export async function probePort(): Promise<PortState> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(1500) });
    const body = await res.text();
    try {
      // The real /healthz answers {ok:true, persona:"..."}; require both so a
      // random local service echoing {"ok":true} is never offered for takeover.
      const parsed = JSON.parse(body) as { ok?: unknown; persona?: unknown };
      if (parsed && parsed.ok === true && typeof parsed.persona === "string") return { kind: "exxperts" };
    } catch {
      // fall through: something non-exxperts answered
    }
    return { kind: "other", detail: `HTTP ${res.status} from an unrecognized service` };
  } catch (err) {
    const code = (err as { cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code;
    // The app's window goes to "localhost", which may lead to [::1] first; the server never listens there.
    if (code === "ECONNREFUSED") return (await signInLinkModule().heldOnIpv6(PORT)) ? { kind: "other", detail: "a service on [::1]" } : { kind: "free" };
    if (err instanceof Error && err.name === "TimeoutError") return { kind: "other", detail: "a service that did not answer /healthz in time" };
    // ECONNRESET and friends: something owns the socket but is not speaking
    // plain HTTP to us; treat as an unrecognized occupant.
    return { kind: "other", detail: code ? String(code) : "an unrecognized service" };
  }
}

/** The port of an exxperts that a terminal started on another port with this same data folder, or null: two would write over each other's notes. Whatever fails here keeps nothing from starting. */
export async function runningElsewhere(): Promise<number | null> {
  try {
    const file = tokenFile();
    const token = process.env.EXXPERTS_AUTH_TOKEN?.trim() || fs.readFileSync(file, "utf8").trim();
    return (await signInLinkModule().runningOn?.(path.dirname(file), token))?.port ?? null;
  } catch {
    return null;
  }
}

function pidsOnPort(port: number): number[] {
  if (process.platform === "win32") {
    const out = spawnSync("netstat", ["-ano"], { encoding: "utf8" });
    if (out.status !== 0) return [];
    const pids = new Set<number>();
    for (const line of out.stdout.split(/\r?\n/)) {
      if (new RegExp(`:${port}\\s`).test(line) && /LISTENING/i.test(line)) {
        const pid = Number(line.trim().split(/\s+/).pop());
        if (Number.isFinite(pid) && pid > 0) pids.add(pid);
      }
    }
    return [...pids];
  }
  const out = spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  if (out.status !== 0) return [];
  return out.stdout.split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Stops whatever is listening on the port (used after the user confirms the
// takeover dialog): polite signal first, escalate only if it lingers.
export async function takeOverPort(port = PORT): Promise<void> {
  for (const escalate of [false, true]) {
    const pids = pidsOnPort(port);
    if (pids.length === 0) return;
    for (const pid of pids) {
      try {
        if (process.platform === "win32") {
          spawnSync("taskkill", escalate ? ["/PID", String(pid), "/T", "/F"] : ["/PID", String(pid), "/T"]);
        } else {
          process.kill(pid, escalate ? "SIGKILL" : "SIGTERM");
        }
      } catch {
        // already gone
      }
    }
    for (let i = 0; i < 12; i++) {
      await sleep(250);
      if (pidsOnPort(port).length === 0) return;
    }
  }
  if (pidsOnPort(port).length > 0) throw new Error(`Could not free port ${port}; the existing server refused to stop.`);
}

export class ServerHandle {
  private child: ChildProcess | null = null;
  private logLines: string[] = [];
  private exited: { code: number | null; signal: string | null } | null = null;
  private stopping = false;
  private roomsChanged: (() => void) | null = null;
  private unexpectedExit: ((code: number | null, signal: string | null) => void) | null = null;

  get running(): boolean {
    return this.child !== null && this.exited === null;
  }

  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  // Fired when the child dies WITHOUT stop() having been asked for - the
  // watchdog signal. Survives restarts (start() re-arms it on the new child).
  onRoomsChanged(cb: () => void): void {
    this.roomsChanged = cb;
  }

  onUnexpectedExit(cb: (code: number | null, signal: string | null) => void): void {
    this.unexpectedExit = cb;
  }

  logTail(lines = 40): string {
    return this.logLines.slice(-lines).join("\n");
  }

  /** `sameSitting`: it is started again by itself, so what goes when the person closes exxperts stays. */
  start({ sameSitting = false } = {}): void {
    const root = serverRoot();
    // The child must BE the server - one process, exact signals, exact
    // watchdog: the bundled server with plain node, or the source with tsx's
    // loader flags, deliberately NOT tsx/cli: that is a wrapper which spawns
    // the real server as a grandchild, so signals to our child hit the
    // wrapper and a SIGKILL orphans the actual server (found live: the orphan
    // kept answering /healthz and faked out the watchdog).
    const serverEntry = require(path.join(root, "bin", "lib", "server-entry.cjs")) as ServerEntryModule;
    const serverArgs = serverEntry.serverLaunchArgs(root, { tsxLoader: true });
    // The IPC channel carries the stop message (stop()), and word of the rooms.
    const child = spawn(nodeBinary(), serverArgs, {
      cwd: root,
      env: { ...serverEnv(), ...(sameSitting ? { EXXPERTS_SAME_SITTING: "1" } : {}) },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    const keep = (chunk: Buffer, sink: NodeJS.WriteStream) => {
      const text = chunk.toString("utf8");
      sink.write(text);
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) this.logLines.push(line);
      }
      if (this.logLines.length > LOG_LINES_KEPT) this.logLines = this.logLines.slice(-LOG_LINES_KEPT);
    };
    child.stdout?.on("data", (c: Buffer) => keep(c, process.stdout));
    child.stderr?.on("data", (c: Buffer) => keep(c, process.stderr));
    child.on("message", (message: { type?: unknown } | null) => {
      if (message?.type === ROOMS_CHANGED_MESSAGE) this.roomsChanged?.();
    });
    child.on("exit", (code, signal) => {
      this.exited = { code, signal };
      if (!this.stopping) this.unexpectedExit?.(code, signal);
    });
    // A spawn failure fires "error" and never "exit"; without a listener it
    // is an uncaught exception that kills the whole app with no window.
    // Recording it as an exit makes waitReady bail immediately with the
    // message in the log tail instead of polling to its timeout.
    child.on("error", (err) => {
      this.logLines.push(`Could not start the server process: ${err.message}`);
      if (this.exited) return;
      this.exited = { code: null, signal: null };
      if (!this.stopping) this.unexpectedExit?.(null, null);
    });
    this.child = child;
    this.exited = null;
    this.stopping = false;
  }

  // Mirrors web-launcher.cjs: poll /healthz, but bail out the moment the
  // child dies so a crash surfaces its log instead of a timeout.
  async waitReady(timeoutMs = 60_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.exited) {
        throw new Error(`The exxperts server exited during startup (code ${this.exited.code ?? "?"}${this.exited.signal ? `, signal ${this.exited.signal}` : ""}).`);
      }
      try {
        // Something may have taken the port before the server did: only the
        // server that knows the token gets a sign-in link.
        const token = this.tokenNow();
        if (token && await signInLinkModule().provesItself(PORT, token)) return;
      } catch {
        // not up yet
      }
      await sleep(250);
    }
    throw new Error(`The exxperts server did not become ready on port ${PORT} within ${Math.round(timeoutMs / 1000)}s.`);
  }

  // The server mints the token before listen(), so after /healthz answers the
  // file exists; the short retry covers filesystem lag only. An exported
  // EXXPERTS_AUTH_TOKEN wins: the server then uses the env value and never
  // writes the file, so reading a (possibly stale) file would 403.
  async authToken(): Promise<string> {
    for (let i = 0; i < 20; i++) {
      const token = this.tokenNow();
      if (token) return token;
      await sleep(150);
    }
    throw new Error(`No auth token appeared at ${tokenFile()}; cannot sign the window in.`);
  }

  private tokenNow(): string | null {
    const envToken = process.env.EXXPERTS_AUTH_TOKEN?.trim();
    if (envToken) return envToken;
    try {
      return fs.readFileSync(tokenFile(), "utf8").trim() || null;
    } catch {
      return null;
    }
  }

  // The server's own stop first, through the stop message: on Windows a
  // signal is a forced kill, which skips the server's stop (the cut answer and
  // its line are lost, the room's lock is left behind). A signal comes only
  // once the stop's time limit has passed, or at once when the channel is gone.
  async stop(): Promise<void> {
    const child = this.child;
    this.stopping = true;
    if (!child || this.exited) return;
    const asked = this.sendStopMessage(child);
    if (!asked) child.kill("SIGTERM");
    await this.waitExit(STOP_LIMIT_MS);
    if (asked && !this.exited) {
      child.kill("SIGTERM");
      await this.waitExit(SIGNAL_LIMIT_MS);
    }
    if (!this.exited) {
      child.kill("SIGKILL");
      // Wait for the kill to land so quit cannot exit above a live child.
      await this.waitExit(KILL_LIMIT_MS);
    }
  }

  // With a callback, a failed send reaches it instead of the child's "error"
  // listener, which would record a live server as exited; the time limit's
  // signal then stops it.
  private sendStopMessage(child: ChildProcess): boolean {
    if (!child.connected) return false;
    child.send({ type: SERVER_STOP_MESSAGE }, () => {});
    return true;
  }

  private async waitExit(limitMs: number): Promise<void> {
    const deadline = Date.now() + limitMs;
    while (Date.now() < deadline && !this.exited) {
      await sleep(50);
    }
  }
}
