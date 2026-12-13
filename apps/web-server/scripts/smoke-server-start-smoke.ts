// The smokes' server start (smoke-server-start.ts) runs the server's source
// even where the launcher would pick the bundle, and refuses a folder where it
// cannot; the server it starts is the spawned process itself, so a stop sent
// to that process alone ends it through its own graceful stop.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { smokeServerArgs, startSmokeServer } from "./smoke-server-start.js";
import { SMOKE_SERVER_AUTH_ENV, freePort, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const { serverLaunchArgs } = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "server-entry.cjs")) as {
	serverLaunchArgs: (root: string, options?: { tsxLoader?: boolean; env?: NodeJS.ProcessEnv }) => string[];
};

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-server-start-"));
let server: ReturnType<typeof startSmokeServer> | undefined;
const output: string[] = [];
try {
	// An app root with a built bundle beside the source, and the repo's packages.
	const root = path.join(tempRoot, "root");
	const bundle = path.join(root, "apps", "web-server", "dist", "server.mjs");
	const source = path.join(root, "apps", "web-server", "src", "index.ts");
	fs.mkdirSync(path.dirname(bundle), { recursive: true });
	fs.writeFileSync(bundle, "");
	fs.writeFileSync(path.join(root, "package.json"), "{}");
	fs.symlinkSync(path.join(repoRoot, "node_modules"), path.join(root, "node_modules"), "junction");
	const askingForBundle = { ...process.env, EXXPERTS_SERVER_BUNDLE: "1" };

	// In a checkout the launcher takes the bundle when asked; the smokes' start never does.
	fs.writeFileSync(path.join(root, ".git"), "gitdir: elsewhere\n");
	assert.equal(serverLaunchArgs(root, { tsxLoader: true, env: askingForBundle }).at(-1), bundle, "the launcher picks the bundle when EXXPERTS_SERVER_BUNDLE=1 asks for it");
	const args = smokeServerArgs(root, askingForBundle);
	assert.equal(args.at(-1), source, `the smokes' start runs the source with EXXPERTS_SERVER_BUNDLE=1 set, got ${JSON.stringify(args)}`);
	assert.ok(args.includes("--import"), `the source runs through tsx's loader in node itself, got ${JSON.stringify(args)}`);
	console.log("  ok  in a checkout with a bundle built and EXXPERTS_SERVER_BUNDLE=1, the start runs the source");

	// Without .git the launcher takes the bundle whatever is set: the start refuses.
	fs.rmSync(path.join(root, ".git"));
	assert.equal(serverLaunchArgs(root, { tsxLoader: true, env: {} }).at(-1), bundle, "without .git the launcher picks the bundle");
	assert.throws(() => smokeServerArgs(root, {}), /has no \.git/, "the start refuses a folder where the launcher picks the bundle");
	console.log("  ok  in a folder without .git, where the launcher picks the bundle, the start refuses");

	// A real start, with the bundle asked for: the source answers, and a SIGTERM
	// to the spawned process alone ends it with the graceful stop's exit code
	// (not on Windows, as server-stop-smoke.ts says).
	const port = await freePort();
	const home = path.join(tempRoot, "home");
	fs.mkdirSync(home);
	server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_SERVER_BUNDLE: "1" }) });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	assert.equal(server.spawnfile, process.execPath, "the spawned process is node itself");
	assert.equal(server.spawnargs.at(-1), path.join(repoRoot, "apps", "web-server", "src", "index.ts"), `the spawned process runs the source, got ${JSON.stringify(server.spawnargs)}`);
	await waitForServer(server, `http://127.0.0.1:${port}`, 60_000);
	console.log("  ok  the started server is node itself, running the source, and answers");
	if (process.platform === "win32") {
		console.log("smoke-server-start smoke: the stop row skipped on Windows: a signal sent from another process is a forced kill there, so the server's stop cannot run");
	} else {
		const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => server!.once("exit", (code, signal) => resolve({ code, signal })));
		process.kill(server.pid!, "SIGTERM");
		const end = await exited;
		assert.deepEqual(end, { code: 0, signal: null }, `the server ends its own graceful stop, got ${JSON.stringify(end)}:\n${output.join("")}`);
		console.log("  ok  the started server is the spawned process: a SIGTERM to it alone ends it through its graceful stop");
	}
	console.log("smoke-server-start smoke passed");
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
