import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess, ChildProcessByStdio, ChildProcessWithoutNullStreams } from "node:child_process";
import diagnosticsChannel from "node:diagnostics_channel";
import fs from "node:fs";
import net from "node:net";
import type { AddressInfo, Socket } from "node:net";
import path from "node:path";
import type { Writable } from "node:stream";
// @ts-expect-error -- a plain JavaScript preload, without type declarations
import { stayLocalEnv } from "./smoke-stay-local-preload.mjs";

// A smoke started by hand stays off the internet as one the runner starts does, with every process it starts.
const local = stayLocalEnv(process.env) as Record<string, string>;
for (const name of Object.keys(process.env)) if (!(name in local)) delete process.env[name];
process.env.NODE_OPTIONS = local.NODE_OPTIONS;

// Server-spawning smokes authenticate like a programmatic caller: the smoke
// pins the client auth token by putting EXXPERTS_AUTH_TOKEN in the server env
// (the server then uses the pinned value instead of minting one; enforcement
// is identical) and sends the same value back in the X-Exxperts-Auth header.
export const SMOKE_AUTH_TOKEN = "exxperts-smoke-pinned-auth-token";
export const SMOKE_SERVER_AUTH_ENV = { EXXPERTS_AUTH_TOKEN: SMOKE_AUTH_TOKEN } as const;
export const SMOKE_AUTH_HEADERS = { "X-Exxperts-Auth": SMOKE_AUTH_TOKEN } as const;

// A launcher's output with every sign-in token replaced, for a failure
// message: the launcher prints the sign-in link at every start, and a
// smoke's output lands in logs.
export function withoutSignInTokens(text: string): string {
	return text.replace(/token=[^\s"'&]+/g, "token=<token>");
}

// The environment for a launcher or server a smoke starts against a temp home.
// A temp HOME alone is not enough: the launchers resolve the exxperts data
// folder from EXXPERTS_DATA_DIR and EXXPERTS_STATE_HOME ahead of the home, so
// a developer who has either exported would otherwise have the smoke write
// into their real data folder. Both are dropped here, along with the agent dir
// the supervisors derive from them, and so is an inherited EXXPERTS_REAL_HOME,
// the folder a server moves the data out of (`extra` may still name one). And
// a server writes a data folder move, and reads which data folder to open, in
// its login home, which is the account's own home whatever HOME says unless
// EXXPERTS_LOGIN_HOME names one: there the person's installed app would carry
// the smoke's move out.
export function smokeHomeEnv(tempHome: string, extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
	// An installed Chrome refuses to be driven when it can't tell its own default folder, which Windows looks for here.
	if (process.platform === "win32") fs.mkdirSync(path.join(tempHome, "AppData", "Local"), { recursive: true });
	const env: Record<string, string | undefined> = { ...process.env, HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_LOGIN_HOME: tempHome };
	// One clock on every computer; smoke-server-start.ts says more.
	env.EXXPERTS_CLOCK ??= "24";
	// Nothing of a test goes into the person's own key store.
	env.EXXPERTS_KEY_STORE ??= "off";
	delete env.EXXPERTS_REAL_HOME;
	Object.assign(env, extra);
	delete env.EXXPERTS_DATA_DIR;
	delete env.EXXPERTS_STATE_HOME;
	delete env.EXXPERTS_CODING_AGENT_DIR;
	return env;
}

// A normal Windows account (Developer Mode off) may not make links: the
// smoke skips that case and says so, and any other failure still fails.
// Returns whether the link was made.
export function symlinkOrSkip(target: string, linkPath: string, smoke: string, what: string, type?: "dir" | "file"): boolean {
	try {
		fs.symlinkSync(target, linkPath, type);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
		console.log(`${smoke}: ${what} skipped (EPERM)`);
		return false;
	}
}

// A port nothing listens on, for a server or fake a smoke starts: the system
// picks it, and the probe closes before the smoke binds it. A random pick
// from a fixed range can clash with another smoke running alongside. Another
// process can still take the port in that short gap, so the runner retries a
// smoke once when its server or fake finds the port taken. A smoke that
// needs two ports asks twice and never gets the same one back. The remote
// smokes' tunnel listener binds the same port on ::1 later, so the port must
// be free there too (a system without IPv6 skips that half). The server
// itself never gets PORT=0: PORT also sets its allowed origins, remote mode
// and the live-connection origin. Each port handed out is printed ("smoke
// port N"), so the runner retries only a clash on one of them.
const portsGiven = new Set<number>();
// The bound port, or the listen error's code.
function probePort(port: number, host: string): Promise<number | string> {
	return new Promise((resolve) => {
		const probe = net.createServer();
		probe.once("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? error.message));
		probe.listen(port, host, () => {
			const { port: bound } = probe.address() as AddressInfo;
			probe.close(() => resolve(bound));
		});
	});
}
export async function freePort(): Promise<number> {
	let lastError = "";
	for (let tries = 0; tries < 20; tries++) {
		const port = await probePort(0, "127.0.0.1");
		if (typeof port === "string") {
			lastError = `127.0.0.1: ${port}`;
			continue;
		}
		if (portsGiven.has(port)) continue;
		const v6 = await probePort(port, "::1");
		if (typeof v6 === "string" && v6 !== "EADDRNOTAVAIL" && v6 !== "EAFNOSUPPORT") {
			lastError = `::1: ${v6}`;
			continue;
		}
		portsGiven.add(port);
		console.error(`smoke port ${port}`);
		return port;
	}
	throw new Error(`freePort found no port free on 127.0.0.1 and ::1 in 20 tries${lastError ? ` (last error: ${lastError})` : ""}`);
}

// A port for a server a smoke ends and starts again on the same address. The
// system hands a port nobody listens on to the next process that asks for any
// port, so a neighbour's fake can be answering there by the time the second
// server binds. These ports lie below the range the system hands out (from
// 32768 on Linux, 49152 on a Mac), in blocks: a smoke has a block to itself
// while it listens on the block's first port, until it ends.
const BLOCKS_FROM = 20_000;
const BLOCKS_TO = 30_000;
const BLOCK_SIZE = 500;
let block: Promise<{ next: number; end: number }> | undefined;
async function claimBlock(): Promise<{ next: number; end: number }> {
	for (let first = BLOCKS_FROM; first < BLOCKS_TO; first += BLOCK_SIZE) {
		const claim = net.createServer().unref();
		const claimed = await new Promise<boolean>((resolve) => {
			claim.once("error", () => resolve(false));
			claim.listen(first, "127.0.0.1", () => resolve(true));
		});
		if (claimed) return { next: first + 1, end: first + BLOCK_SIZE };
	}
	throw new Error(`no block of ports is free between ${BLOCKS_FROM} and ${BLOCKS_TO}`);
}
export async function keptPort(): Promise<number> {
	const mine = await (block ??= claimBlock());
	while (mine.next < mine.end) {
		const port = mine.next++;
		if ((await probePort(port, "127.0.0.1")) !== port) continue;
		console.error(`smoke port ${port}`);
		return port;
	}
	throw new Error(`keptPort has given out every port of its block, up to ${mine.end}`);
}

// init.headers is deliberately narrowed to a plain object: a Headers instance
// would spread to {} and silently drop the auth header. Explicit caller
// headers win over the auth header, which is what a negative test wants.
// Smokes wrapping authedFetch should type their init as AuthedFetchInit, not
// RequestInit, so the narrowing carries through when scripts are typechecked.
export type AuthedFetchInit = Omit<RequestInit, "headers"> & { headers?: Record<string, string> };
export function authedFetch(url: string | URL, init: AuthedFetchInit = {}): Promise<Response> {
	return fetch(url, { ...init, headers: { ...SMOKE_AUTH_HEADERS, ...init.headers } }).catch((error: Error & { cause?: { code?: string; message?: string } }) => {
		// "fetch failed" alone says nothing about why.
		if (error.cause) error.message += ` (${error.cause.code ?? error.cause.message}${serversNow()})`;
		throw error;
	});
}

const followed: Array<{ server: ChildProcess; words: string }> = [];
const serversNow = (): string => followed.map(({ server, words }) => `; the server ${server.exitCode ?? server.signalCode ?? "still runs"}, its last words: ${words.trim().slice(-1000) || "none"}`).join("");

/**
 * Reads what a server prints where the smoke itself doesn't: a pipe that nobody reads is full after some 64 KB, and the
 * server then stands still in the middle of its next line, for good. What it said last goes into the line of a request
 * that fails.
 */
export function followServer(server: ChildProcess): void {
	const one = { server, words: "" };
	followed.push(one);
	// A smoke that reads for itself does so from the start on.
	setTimeout(() => {
		for (const stream of [server.stdout, server.stderr]) {
			if (stream && stream.listenerCount("data") + stream.listenerCount("readable") === 0) stream.on("data", (part) => { one.words = (one.words + String(part)).slice(-4000); });
		}
	}, 1_000).unref();
}

// A room's Run without asking, set as the room's chip sets it: read first,
// then sent back with the protection that read named, which the server
// requires. `url` is the room's bash-settings address.
export async function putRunWithoutAsking(url: string, autoApprove: boolean): Promise<Response> {
	const { protection } = (await (await authedFetch(url)).json()) as { protection?: unknown };
	return authedFetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ autoApprove, protection }) });
}

// Forget as the page sends it (apps/web-ui/src/forget-clears.ts): its question first, then the yes with the key of
// what the question counted, which the server checks again. On the desktop that is the chat's earlier chats and saved
// summaries, so a Forget without it is refused once earlier chats are in view; on a shared server, the notes it clears.
// `url` is the room's memento address. Gives the yes, for the smoke to send when it chooses; a key the question did not
// give is sent as none, as the page sends it.
export async function askForget(url: string, conversationId: string): Promise<() => Promise<Response>> {
	const post = (body: Record<string, unknown>) => authedFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const asked = await post({ conversationId, preview: true });
	const counted = (asked.ok ? await asked.json() : {}) as { questionKey?: unknown; clears?: { key?: unknown } | null };
	const key = typeof counted.questionKey === "string" ? counted.questionKey : typeof counted.clears?.key === "string" ? counted.clears.key : null;
	return () => post({ conversationId, clears: key });
}

// Wait until the smoke's server answers /healthz, asking every 150 ms. A
// server that exits first fails at once; one still not ready fails with the
// last error seen. The wait ends at a deadline in milliseconds, or after a
// number of tries for the smokes that always counted tries: a try that is
// slow to fail then still leaves every try its turn, as those smokes had.
export async function waitForServer(server: Pick<ChildProcess, "exitCode"> & Partial<Pick<ChildProcess, "signalCode">>, baseUrl: string, limit: number | { tries: number }): Promise<void> {
	const deadline = typeof limit === "number" ? Date.now() + limit : Infinity;
	const tries = typeof limit === "number" ? Infinity : limit.tries;
	let lastError = "server did not respond";
	for (let tried = 0; tried < tries && Date.now() < deadline; tried += 1) {
		if (server.exitCode != null) throw new Error(`server exited before startup with code ${server.exitCode}`);
		// Ended by a signal, a process has no exit code.
		if (server.signalCode != null) throw new Error(`server was ended before startup by ${server.signalCode}`);
		try {
			const response = await fetch(`${baseUrl}/healthz`);
			if (response.ok) return;
			lastError = `healthz returned ${response.status}`;
		} catch (error) {
			lastError = (error as Error).message;
		}
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
	throw new Error(`server did not become ready: ${lastError}`);
}

// Smokes spawn the web server as npx → tsx → node, so a plain SIGTERM to the
// npx process leaves the actual server running on Linux and Windows (macOS
// happens to tear the tree down). On POSIX the server must therefore run in
// its own process group (detached) so the whole tree can be signalled at once.
export const SMOKE_SERVER_SPAWN_TREE_OPTIONS: { detached?: boolean } =
	process.platform === "win32" ? {} : { detached: true };

// That group also keeps the server out of reach of whatever ends the smoke
// itself: the runner's timeout (SIGKILL to the smoke's process group,
// scripts/run-smokes.mjs), Ctrl-C, SIGTERM, or an exit that skips the smoke's
// clean-up would leave it running with its temp HOME. No handler can catch
// SIGKILL, so the first process a smoke starts also starts a watchdog: node in
// a session of its own, told through a pipe that only the smoke holds which
// children are running ("+pid" when one starts, "-pid" when it exits). When the
// smoke is gone, however it went, the pipe closes and the watchdog stops every
// child still listed (SIGTERM to its process group, SIGKILL after 10 s), then
// exits; after a clean run the list is empty and it exits at once. The smoke's
// children are seen through Node's child_process channel, so no smoke changes.
// POSIX only: on Windows the runner's taskkill /T ends the smoke's whole tree.
const WATCHDOG_SOURCE = [
	"const pids = new Set();",
	"let rest = '';",
	"process.stdin.setEncoding('utf8');",
	"process.stdin.on('data', (chunk) => {",
	"	const lines = (rest + chunk).split('\\n');",
	"	rest = lines.pop();",
	"	for (const line of lines) (line[0] === '+' ? pids.add(Number(line.slice(1))) : pids.delete(Number(line.slice(1))));",
	"});",
	"process.stdin.on('error', () => {});",
	"const signal = (pid, name) => {",
	"	try { process.kill(-pid, name); return true; } catch {}",
	"	try { process.kill(pid, name); return true; } catch { return false; }",
	"};",
	"process.stdin.on('close', () => {",
	"	for (const pid of pids) if (!signal(pid, 'SIGTERM')) pids.delete(pid);",
	"	const until = Date.now() + 10000;",
	"	const check = () => {",
	"		for (const pid of pids) if (!signal(pid, 0)) pids.delete(pid);",
	"		if (pids.size > 0 && Date.now() < until) return void setTimeout(check, 100);",
	"		for (const pid of pids) signal(pid, 'SIGKILL');",
	"		process.exit(0);",
	"	};",
	"	check();",
	"});",
].join("\n");

let watchdog: ChildProcessByStdio<Writable, null, null> | null | undefined;
let startingWatchdog = false;

function tellWatchdog(line: string): void {
	if (watchdog === undefined) {
		startingWatchdog = true;
		try {
			// Detached: a kill of the smoke's process group does not reach it. The
			// label names the smoke it watches, for ps and the smoke-server-process smoke.
			watchdog = spawn(process.execPath, ["-e", WATCHDOG_SOURCE, "exxperts-smoke-watchdog", String(process.pid)], { detached: true, stdio: ["pipe", "ignore", "ignore"], env: {} });
			watchdog.on("error", () => {
				watchdog = null;
			});
			watchdog.stdin.on("error", () => {});
			// Neither the watchdog nor its pipe keeps the smoke running.
			watchdog.unref();
			(watchdog.stdin as Socket).unref();
		} catch {
			watchdog = null;
		} finally {
			startingWatchdog = false;
		}
	}
	watchdog?.stdin.write(`${line}\n`);
}

if (process.platform !== "win32") {
	diagnosticsChannel.subscribe("child_process", (message) => {
		if (startingWatchdog) return;
		const child = (message as { process: ChildProcess }).process;
		child.once("spawn", () => {
			const pid = child.pid;
			if (pid === undefined) return;
			tellWatchdog(`+${pid}`);
			child.once("exit", () => tellWatchdog(`-${pid}`));
		});
	});
}

function killTree(pid: number, signal: NodeJS.Signals): void {
	if (process.platform === "win32") {
		spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
		return;
	}
	try {
		process.kill(-pid, signal);
	} catch {
		try { process.kill(pid, signal); } catch {}
	}
}

// Whether the spawned tree has ended: npx has exited, by a code or by a
// signal, and on POSIX no process of its group is left. npx's exit alone is
// not the server's: on Linux, sh (dash) runs tsx as a child instead of
// exec'ing it, so npx dies by the SIGTERM at once while the server is still
// running its graceful stop.
export function treeEnded(server: ChildProcessWithoutNullStreams): boolean {
	if (server.exitCode == null && server.signalCode == null) return false;
	if (process.platform === "win32") return true;
	try {
		process.kill(-server.pid!, 0);
		return false;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== "EPERM";
	}
}

// Stop the smoke's server without ever hanging: SIGTERM the tree, wait
// bounded for the whole tree to end, escalate to SIGKILL. An unbounded wait
// here is exactly what turned one leaked server process into a 45-minute CI
// timeout. Escalating as soon as npx alone exits would kill a server in the
// middle of its own stop. The wait polls, so no timer is left pending after a
// clean stop to keep the smoke alive. A stop is printed: a port clash after
// it may be a restart finding the old server still there, which the runner
// must not retry away.
export async function stopSmokeServer(server: ChildProcessWithoutNullStreams | null | undefined): Promise<void> {
	if (!server || server.pid == null) return;
	const tree = server as ChildProcessWithoutNullStreams & { pid: number };
	if (treeEnded(tree)) return;
	console.error("smoke server stopped");
	const waitUpTo = async (ms: number) => {
		const until = Date.now() + ms;
		while (!treeEnded(tree) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
	};
	killTree(tree.pid, "SIGTERM");
	await waitUpTo(10_000);
	if (!treeEnded(tree)) {
		killTree(tree.pid, "SIGKILL");
		await waitUpTo(5_000);
	}
}

// Kill the smoke's server outright, so no stop runs: for a row that needs the
// connection lost the way a crash or a power cut loses it. The tree gets
// SIGKILL (taskkill /F on Windows), and the wait for its exit is bounded,
// its timer cleared. Printed as a stop too, so the runner
// never retries a port clash after it.
export async function killSmokeServer(server: ChildProcessWithoutNullStreams | null | undefined): Promise<void> {
	if (!server || server.exitCode != null || server.pid == null) return;
	console.error("smoke server stopped (killed)");
	const exited = new Promise<void>((resolve) => server.once("exit", () => resolve()));
	let timer: NodeJS.Timeout | undefined;
	killTree(server.pid, "SIGKILL");
	await Promise.race([exited, new Promise<void>((resolve) => { timer = setTimeout(resolve, 5_000); })]);
	clearTimeout(timer);
}
