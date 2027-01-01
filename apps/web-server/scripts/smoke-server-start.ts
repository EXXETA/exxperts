import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams, SpawnOptions } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { followServer, SMOKE_SERVER_SPAWN_TREE_OPTIONS } from "./smoke-server-process.js";

// How a smoke starts the web server: node itself with tsx's loader, the start
// the launcher and the desktop app use (bin/lib/server-entry.cjs). Through npx
// and tsx's CLI a start cost two more processes and up to two seconds, and
// tsx's relay passed a stop on and killed a server that had not ended 30 ms
// later; here a stop reaches the server, which runs its own graceful stop.

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const { serverLaunchArgs } = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "server-entry.cjs")) as {
	serverLaunchArgs: (root: string, options?: { tsxLoader?: boolean; env?: NodeJS.ProcessEnv }) => string[];
};

// What the runner packed for this run (scripts/run-smokes.mjs --packed): the
// source as it stood when the run began, as one file, and the same with
// kill-at-write-shared-server.ts before it. Such a server is up in a third of
// the processor time, and is how the app ships.
export const PACKED_SERVER = "EXXPERTS_SMOKE_PACKED_SERVER";
export const PACKED_SHARED_SERVER = "EXXPERTS_SMOKE_PACKED_SHARED_SERVER";
const codeCache = path.join(scriptDir, "smoke-code-cache.cjs");
const sharedServerEntry = pathToFileURL(path.join(scriptDir, "kill-at-write-shared-server.ts")).href;

export interface ServerExtras {
	/** A shared server: kill-at-write-shared-server.ts registers the hooks before the server's own entry. */
	shared?: boolean;
	/** Files loaded before that entry. */
	imports?: string[];
	/** The same, for files that touch nothing but Node's own modules. */
	nodeOnlyImports?: string[];
}

// The node arguments that run the server's source under `root`. A smoke tests
// the source as it stands, never a bundle somebody built earlier:
// EXXPERTS_SERVER_BUNDLE is dropped from `env`, and a folder without .git,
// where the launcher picks the bundle whenever one is built, is refused. The
// runner's own packed server stands in for the source, but not where the smoke
// loads a file of its own first (`imports`, or a NODE_OPTIONS of its own): that
// file changes the app's or a package's module, and the packed server holds its
// own copy of each.
export function smokeServerArgs(root: string, env: NodeJS.ProcessEnv, { shared = false, imports = [], nodeOnlyImports = [] }: ServerExtras = {}): string[] {
	const packed = process.env[shared ? PACKED_SHARED_SERVER : PACKED_SERVER];
	const load = (entries: string[]) => entries.flatMap((entry) => ["--import", entry]);
	if (packed && root === repoRoot && imports.length === 0 && env.NODE_OPTIONS === process.env.NODE_OPTIONS) return ["--require", codeCache, ...load(nodeOnlyImports), packed];
	const sourceEnv = { ...env };
	delete sourceEnv.EXXPERTS_SERVER_BUNDLE;
	const args = serverLaunchArgs(root, { tsxLoader: true, env: sourceEnv });
	const source = path.join(root, "apps", "web-server", "src", "index.ts");
	if (args.at(-1) !== source) throw new Error(`a smoke server runs ${source}, but the launcher picked ${args.at(-1)}: ${root} has no .git`);
	args.splice(args.length - 1, 0, ...load([...imports, ...(shared ? [sharedServerEntry] : []), ...nodeOnlyImports]));
	return args;
}

// Starts the smoke's server with `options` as spawn takes them (env, cwd,
// stdio), in its own process group as smoke-server-process.ts's stop needs. The
// server runs in the web server's folder unless `cwd` says otherwise. Its login
// home, where a data folder move is written, is the home its env gives it,
// unless the smoke names another: unnamed, the server takes the account's own
// home, whatever HOME says (smokeHomeEnv in smoke-server-process.ts says why).
// A login home equal to the one this process inherited counts as unnamed.
// A `shared` server's pages have a person, as a shared server's always do:
// without one, a message whose page saved it first is refused as someone else's.
// A page reads its times on 24 hours whatever computer the smoke runs on, unless
// EXXPERTS_CLOCK says otherwise; "browser" there leaves it to the page's own
// language.
export function startSmokeServer(options: Omit<SpawnOptions, "shell" | "detached"> = {}, extras: ServerExtras = {}): ChildProcessWithoutNullStreams {
	const env = { ...(options.env ?? process.env) };
	delete env.EXXPERTS_SERVER_BUNDLE;
	if (!env.EXXPERTS_LOGIN_HOME || env.EXXPERTS_LOGIN_HOME === process.env.EXXPERTS_LOGIN_HOME) env.EXXPERTS_LOGIN_HOME = process.platform === "win32" ? env.USERPROFILE : env.HOME;
	env.EXXPERTS_CLOCK ??= "24";
	// A failure nobody caught ends the server here, so the smoke fails on it; the app goes on after one (stray-failures.ts).
	env.EXXPERTS_STRAY_FAILURES ??= "end";
	if (extras.shared) env.SMOKE_PERSON ??= "smoke-person";
	// A smoke that still starts Remember, Memorize or Review on a server like a person's own says so, whatever env it hands on (memory-by-hand.ts).
	if (process.env.EXXPERTS_TEST_MEMORY_BY_HAND) env.EXXPERTS_TEST_MEMORY_BY_HAND ??= process.env.EXXPERTS_TEST_MEMORY_BY_HAND;
	const server = spawn(process.execPath, smokeServerArgs(repoRoot, env, extras), { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: webServerDir, ...options, env }) as ChildProcessWithoutNullStreams;
	followServer(server);
	return server;
}
