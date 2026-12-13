import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams, SpawnOptions } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SMOKE_SERVER_SPAWN_TREE_OPTIONS } from "./smoke-server-process.js";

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

// The node arguments that run the server's source under `root`. A smoke tests
// the source as it stands, never a bundle: EXXPERTS_SERVER_BUNDLE is dropped
// from `env`, and a folder without .git, where the launcher picks the bundle
// whenever one is built, is refused.
export function smokeServerArgs(root: string, env: NodeJS.ProcessEnv): string[] {
	const sourceEnv = { ...env };
	delete sourceEnv.EXXPERTS_SERVER_BUNDLE;
	const args = serverLaunchArgs(root, { tsxLoader: true, env: sourceEnv });
	const source = path.join(root, "apps", "web-server", "src", "index.ts");
	if (args.at(-1) !== source) throw new Error(`a smoke server runs ${source}, but the launcher picked ${args.at(-1)}: ${root} has no .git`);
	return args;
}

// Starts the smoke's server with `options` as spawn takes them (env, cwd,
// stdio), in its own process group as smoke-server-process.ts's stop needs. The
// server runs in the web server's folder unless `cwd` says otherwise. Its login
// home, where a data folder move is written, is the home its env gives it,
// unless the smoke names another: unnamed, the server takes the account's own
// home, whatever HOME says (smokeHomeEnv in smoke-server-process.ts says why).
// A login home equal to the one this process inherited counts as unnamed.
// `shared` makes it a shared server: kill-at-write-shared-server.ts registers
// the hooks before the server's own entry. Its pages have a person, as a shared
// server's always do: without one, a message whose page saved it first is
// refused as someone else's. `imports` load before that entry.
export function startSmokeServer(options: Omit<SpawnOptions, "shell" | "detached"> = {}, { shared = false, imports = [] }: { shared?: boolean; imports?: string[] } = {}): ChildProcessWithoutNullStreams {
	const env = { ...(options.env ?? process.env) };
	delete env.EXXPERTS_SERVER_BUNDLE;
	if (!env.EXXPERTS_LOGIN_HOME || env.EXXPERTS_LOGIN_HOME === process.env.EXXPERTS_LOGIN_HOME) env.EXXPERTS_LOGIN_HOME = process.platform === "win32" ? env.USERPROFILE : env.HOME;
	const args = smokeServerArgs(repoRoot, env);
	args.splice(args.length - 1, 0, ...imports.flatMap((entry) => ["--import", entry]));
	if (shared) {
		args.splice(args.length - 1, 0, "--import", pathToFileURL(path.join(scriptDir, "kill-at-write-shared-server.ts")).href);
		env.SMOKE_PERSON ??= "smoke-person";
	}
	return spawn(process.execPath, args, { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: webServerDir, ...options, env }) as ChildProcessWithoutNullStreams;
}
