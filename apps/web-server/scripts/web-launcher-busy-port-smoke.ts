// Web-launcher busy-port pre-flight: when the chosen port is already held,
// `exxperts web` must say so up front with actionable guidance and exit,
// instead of spawning a server child that only dies with EADDRINUSE after its
// slow TypeScript startup — while the readiness poll, answered by the OLD
// listener, prints a false "running" banner and opens a browser at stale code.
// Covers both holder shapes: one that answers HTTP on /healthz (an earlier
// exxperts web server) and one that accepts connections but never replies (a
// wedged process). A free port must NOT trip the pre-flight (the launcher gets
// as far as spawning the real server, which the release-archive smoke boots
// for real; here the child is killed as soon as it appears).
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { killSmokeServer, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, withoutSignInTokens } from "./smoke-server-process.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxeta-web-launcher-busy-port-home-"));

// Every failure message here can carry the launcher's output.
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(withoutSignInTokens(message));
}

function assertIncludes(haystack: string, needle: string, label: string): void {
	assert(haystack.includes(needle), `${label}: expected output to include ${JSON.stringify(needle)}; got:\n${haystack}`);
}

function assertNotIncludes(haystack: string, needle: string, label: string): void {
	assert(!haystack.includes(needle), `${label}: expected output not to include ${JSON.stringify(needle)}; got:\n${haystack}`);
}

// spawn, not spawnSync: the holder listeners live in THIS process, and a
// blocked event loop could never answer the launcher's pre-flight probe.
function runLauncher(port: number): Promise<{ status: number | null; output: string }> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [path.join(repoRoot, "bin", "exxperts.cjs"), "web", "--no-open", "--port", String(port)], {
			cwd: tempHome,
			env: smokeHomeEnv(tempHome),
			stdio: ["ignore", "pipe", "pipe"],
		});
		let output = "";
		child.stdout.on("data", (chunk) => { output += chunk; });
		child.stderr.on("data", (chunk) => { output += chunk; });
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error(`launcher did not exit within 30s; output so far:\n${withoutSignInTokens(output)}`));
		}, 30_000);
		child.on("error", (err) => { clearTimeout(timer); reject(err); });
		child.on("close", (status) => { clearTimeout(timer); resolve({ status, output }); });
	});
}

// The smoke prints only at its end, so every wait has a limit: one that never
// settles fails the smoke saying what it waited for, never holds it silent.
const STEP_LIMIT_MS = 10_000;
async function within<T>(what: string, promise: Promise<T>): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	const late = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => reject(new Error(`${what}: not within ${STEP_LIMIT_MS / 1000} s`)), STEP_LIMIT_MS);
	});
	try {
		return await Promise.race([promise, late]);
	} finally {
		clearTimeout(timer);
	}
}

async function listenOnLoopback(server: http.Server | net.Server, what: string): Promise<number> {
	await within(`${what} listening on 127.0.0.1`, new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	}));
	const address = server.address();
	assert(address && typeof address === "object", `${what} has no bound address`);
	return address.port;
}

// 1. A holder that answers /healthz — the earlier-exxperts-server shape. The
//    launcher must name the conflict, and never print the running banner.
{
	const holder = http.createServer((_req, res) => res.end(JSON.stringify({ ok: true })));
	const port = await listenOnLoopback(holder, "the responding holder");
	const { status, output } = await runLauncher(port);
	holder.close();
	assert(status === 1, `responding holder: expected exit 1, got ${status}:\n${output}`);
	assertIncludes(output, `Port ${port} is already in use`, "responding holder");
	assertIncludes(output, `Or, to keep using the already-running server, open http://localhost:${port} in your browser.\n    A browser that isn't signed in needs the sign-in link its terminal printed.`, "responding holder (reuse hint)");
	assertNotIncludes(output, "exxperts running at", "responding holder (no false success)");
}

// 2. A holder that accepts the connection but never replies — the wedged
//    process shape. Same exit, "not responding" wording, no reuse hint.
{
	const holder = net.createServer(() => { /* accept and stay silent */ });
	const port = await listenOnLoopback(holder, "the unresponsive holder");
	const { status, output } = await runLauncher(port);
	holder.close();
	assert(status === 1, `unresponsive holder: expected exit 1, got ${status}:\n${output}`);
	assertIncludes(output, `Port ${port} is held by a process that is not responding`, "unresponsive holder");
	assertIncludes(output, `--port ${port + 1}`, "unresponsive holder (alternate-port suggestion)");
	assertNotIncludes(output, "in your browser", "unresponsive holder (no reuse hint for a wedged holder)");
	assertNotIncludes(output, "exxperts running at", "unresponsive holder (no false success)");
}

// The pids of the processes `parent` started, but its start checks: a launcher
// that cannot start runs scripts/doctor.mjs before it exits. The list is read
// synchronously, so its own limit ends a lister that never returns.
function childPids(parent: number): number[] {
	const options = { encoding: "utf8", timeout: STEP_LIMIT_MS, killSignal: "SIGKILL" } as const;
	const listed = process.platform === "win32"
		? spawnSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "ParentProcessId=${parent}" | Where-Object { $_.CommandLine -notmatch 'doctor\\.mjs' } | ForEach-Object { $_.ProcessId }`], options)
		: spawnSync("ps", ["-A", "-o", "pid=,ppid=,command="], options);
	const failed = listed.error as NodeJS.ErrnoException | undefined;
	assert(!failed, `the list of the launcher's child processes: ${failed?.code === "ETIMEDOUT" ? `not within ${STEP_LIMIT_MS / 1000} s` : failed?.message}`);
	if (process.platform === "win32") return String(listed.stdout ?? "").split(/\s+/).filter(Boolean).map(Number);
	return String(listed.stdout ?? "").split("\n").map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter((row): row is RegExpMatchArray => !!row && Number(row[2]) === parent && !row[3]!.includes("doctor.mjs")).map((row) => Number(row[1]));
}

// 3. A free port must pass the pre-flight: the launcher survives it and spawns
//    the server child (proven by the child appearing while the launcher still
//    runs), then the whole tree is torn down without waiting for a full server boot.
//    Torn down by SIGKILL to its process group, never by a stop: a SIGTERM went
//    through the launcher, tsx and the server, each ending through process.exit,
//    which on this Node can hang after the work is done, and the smoke waited
//    for good on the output the tree held.
{
	const probe = net.createServer();
	const port = await listenOnLoopback(probe, "the free-port probe");
	await within("the free-port probe closing", new Promise<void>((resolve) => probe.close(() => resolve())));

	const child = spawn(process.execPath, [path.join(repoRoot, "bin", "exxperts.cjs"), "web", "--no-open", "--port", String(port)], {
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: tempHome,
		env: smokeHomeEnv(tempHome),
		stdio: ["ignore", "pipe", "pipe"],
	});
	// Listened for from the start: a launcher that exits early has closed before it is killed.
	const closed = new Promise((resolve) => child.on("close", resolve));
	let output = "";
	child.stdout.on("data", (chunk) => { output += chunk; });
	child.stderr.on("data", (chunk) => { output += chunk; });
	// The launcher starts the server child only after the pre-flight: the child
	// there, with the launcher still running, means the pre-flight did not misfire.
	// A failed list still ends the launcher's tree before the smoke fails.
	let survivedPreflight = false;
	try {
		const spawnedBy = Date.now() + 15_000;
		while (child.exitCode === null && child.signalCode === null && childPids(child.pid!).length === 0 && Date.now() < spawnedBy) await new Promise((resolve) => setTimeout(resolve, 50));
		survivedPreflight = child.exitCode === null && childPids(child.pid!).length > 0;
	} finally {
		await killSmokeServer(child);
	}
	await within("the launcher's output closing once its process group was killed", closed);
	assert(survivedPreflight, `free port: launcher exited early (code ${child.exitCode}):\n${output}`);
	assertNotIncludes(output, "already in use", "free port (pre-flight must not misfire)");
	assertNotIncludes(output, "not responding", "free port (pre-flight must not misfire)");
}

fs.rmSync(tempHome, { recursive: true, force: true });
console.log("web-launcher-busy-port-smoke: OK");
