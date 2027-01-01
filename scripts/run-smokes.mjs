#!/usr/bin/env node
// Runs the web-server smoke suite: every apps/web-server/scripts/*-smoke.ts.
// Usage: npm run smokes [-- [--small] [--jobs N] [--group I/N] [--packed | --source] [--list] <filter>...].
// Filters are substrings of the smoke file name; any match includes the
// smoke. --small runs the few of scripts/small-set.txt, the ones every change
// runs; all of them run before a release. N smokes run at once, the slowest of
// the last run first (of those that run several servers inside them, at most
// one for every four lanes, so a run of only those runs them one after another
// below eight); N defaults to half the machine's cores, at most 6, and --jobs 1
// runs them one after another in name order. --group I/N shares the matching
// smokes out to N runs, I from 1 to N, that together run each smoke exactly
// once: GitHub runs the suite as such groups side by side. --packed packs the
// server into one file first, as the app ships, and the smokes start that: the
// same source, up in a third of the time. A run of twenty or more does so by
// itself, unless --source says to start the source. --list prints the names it
// would run and runs none. Each smoke has its own temp HOME and USERPROFILE and
// asks the system for free ports, so they do not collide.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { noFlushNodeOptions } from "../apps/web-server/scripts/smoke-no-flush-preload.mjs";
import { stayLocalEnv } from "../apps/web-server/scripts/smoke-stay-local-preload.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const smokeDir = path.join(repoRoot, "apps", "web-server", "scripts");
const require = createRequire(import.meta.url);
// --import needs a URL, not a bare path — a Windows drive-letter path would be misparsed.
const tsxLoader = pathToFileURL(require.resolve("tsx/esm")).href;
const standsStill = pathToFileURL(path.join(smokeDir, "smoke-stands-still.mjs")).href;
const pageEvidence = pathToFileURL(path.join(smokeDir, "smoke-page-evidence.mjs")).href;

const USAGE = "Usage: npm run smokes [-- [--small] [--jobs N] [--group I/N] [--packed | --source] [--list] <filter>...]";
const args = process.argv.slice(2);
let jobs = Math.max(1, Math.min(6, Math.floor(os.availableParallelism() / 2)));
let group;
let listOnly = false;
let packed;
let small = false;
const filters = [];
for (let i = 0; i < args.length; i++) {
	if (args[i] === "--jobs" || args[i].startsWith("--jobs=")) {
		const jobsArg = args[i] === "--jobs" ? args[++i] : args[i].slice("--jobs=".length);
		jobs = Number(jobsArg);
		if (jobsArg === undefined || !Number.isInteger(jobs) || jobs < 1) {
			console.error(`--jobs needs a whole number of at least 1, got: ${jobsArg ?? "nothing"}`);
			process.exit(1);
		}
	} else if (args[i] === "--group" || args[i].startsWith("--group=")) {
		const groupArg = args[i] === "--group" ? args[++i] : args[i].slice("--group=".length);
		const match = /^(\d+)\/(\d+)$/.exec(groupArg ?? "");
		group = match && { index: Number(match[1]), count: Number(match[2]) };
		if (!group || group.index < 1 || group.index > group.count) {
			console.error(`--group needs I/N, two whole numbers with I from 1 to N, got: ${groupArg ?? "nothing"}\n${USAGE}`);
			process.exit(1);
		}
	} else if (args[i] === "--packed" || args[i] === "--source") {
		packed = args[i] === "--packed";
	} else if (args[i] === "--small") {
		small = true;
	} else if (args[i] === "--list") {
		listOnly = true;
	} else if (args[i].startsWith("-")) {
		console.error(`unknown option: ${args[i]}\n${USAGE}`);
		process.exit(1);
	} else filters.push(args[i]);
}
const everySmoke = fs.readdirSync(smokeDir).filter((name) => name.endsWith("-smoke.ts")).sort();
const smallSet = () => fs.readFileSync(path.join(repoRoot, "scripts", "small-set.txt"), "utf8").split("\n").filter((line) => line && !line.startsWith("#")).map((line) => `${line.trim()}-smoke.ts`);
const picked = small ? new Set(smallSet()) : undefined;
const gone = [...(picked ?? [])].filter((name) => !everySmoke.includes(name));
if (gone.length > 0) {
	console.error(`scripts/small-set.txt names what isn't there: ${gone.join(", ")}`);
	process.exit(1);
}
const matching = everySmoke
	.filter((name) => !picked || picked.has(name))
	.filter((name) => filters.length === 0 || filters.some((f) => name.includes(f)));
const smokes = group ? matching.filter((_, at) => at % group.count === group.index - 1) : matching;

if (smokes.length === 0) {
	console.error(matching.length > 0 ? `Group ${group.index}/${group.count} holds none of the ${matching.length} matching smokes`
		: filters.length ? `No smokes match: ${filters.join(", ")}` : `No smokes found in ${smokeDir}`);
	process.exit(1);
}
if (listOnly) {
	for (const name of smokes) console.log(name);
	process.exit(0);
}

// Each smoke's time in the last run, so a parallel run starts the slow ones
// first and does not end waiting on one long smoke. It lives in the system's
// temp folder, never in the checkout; a missing or broken file only costs the
// order.
const timingsFile = path.join(os.tmpdir(), "exxperts-smoke-timings.json");
function readTimings() {
	try {
		const timings = JSON.parse(fs.readFileSync(timingsFile, "utf8"));
		return timings && typeof timings === "object" ? timings : {};
	} catch {
		return {};
	}
}
function saveTimings(timings, results) {
	for (const result of results) timings[result.name] = result.seconds;
	try {
		const next = `${timingsFile}.${process.pid}`;
		fs.writeFileSync(next, JSON.stringify(timings));
		fs.renameSync(next, timingsFile);
	} catch {}
}

// Hard ceiling per smoke: a wedged smoke (or a server process it failed to
// tear down) must fail loudly instead of eating the CI job's entire timeout.
// Ten minutes, unless SMOKE_TIMEOUT_SECONDS gives a longer one, a whole number
// from 600 to 3600: GitHub's machines run the longest smokes several times
// slower than a developer's, so its workflow (.github/workflows/full.yml) sets
// it. Any other value stops the run before a smoke starts, so a mistyped
// value never makes the ceiling silently shorter.
const SMOKE_TIMEOUT_MS = ((seconds = process.env.SMOKE_TIMEOUT_SECONDS) => {
	if (seconds === undefined) return 600_000;
	if (/^\d+$/.test(seconds) && Number(seconds) >= 600 && Number(seconds) <= 3600) return Number(seconds) * 1000;
	console.error(`SMOKE_TIMEOUT_SECONDS needs a whole number from 600 to 3600, got: ${JSON.stringify(seconds)}`);
	process.exit(1);
})();
// One that prints nothing for ten minutes stands still, and is ended then: it says first what it waits for
// (smoke-stands-still.mjs). A smoke with the kill harness's servers may be silent for longer, so only the ceiling ends it.
const SILENT_SECONDS = Number(process.env.SMOKE_SILENT_SECONDS) || 600;

function killSmokeTree(child) {
	if (child.pid == null) return;
	if (process.platform === "win32") {
		spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
		return;
	}
	try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch {} }
}

// A smoke runs in its own process group, so Ctrl-C on the terminal does not
// reach it: the runner passes the stop on to every smoke still running.
const runningSmokes = new Set();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
	process.on(signal, () => {
		for (const child of runningSmokes) killSmokeTree(child);
		process.exit(130);
	});
}

// Playwright finds its browsers under the home on macOS and Linux (on Windows
// under LOCALAPPDATA), so the smokes' own homes would hide the installed ones.
const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH
	?? (process.platform === "darwin" ? path.join(os.homedir(), "Library", "Caches", "ms-playwright")
		: process.platform === "linux" ? path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "ms-playwright")
		: undefined);

// The installed fd and rg live under the real home too; they are only read.
const realToolsDir = path.join(process.env.EXXPERTS_STATE_HOME || os.homedir(), ".exxperts", "agent", "bin");
const bundledToolsDir = process.env.EXXETA_BUNDLED_TOOLS_DIR || (fs.existsSync(realToolsDir) ? realToolsDir : undefined);

// A smoke that sets no home, or HOME without USERPROFILE (the home on
// Windows), still never writes into the real one. The data-folder settings
// that win over the home go too, and the folder a server moves the data out of
// (EXXPERTS_REAL_HOME), as in smokeHomeEnv
// (apps/web-server/scripts/smoke-server-process.ts), and the temp home is the
// login home too, where a server it starts writes a data folder move: unnamed,
// that is the account's own home, whatever HOME says. A smoke that reads the
// real rooms, read-only, finds them under SMOKE_LOGIN_HOME. The drive flush
// is skipped but for a few smokes (smoke-no-flush-preload.mjs says why).
function smokeEnv(home, name) {
	const env = { ...process.env, HOME: home, USERPROFILE: home, SMOKE_LOGIN_HOME: os.homedir() };
	env.EXXPERTS_LOGIN_HOME = home;
	const nodeOptions = noFlushNodeOptions(process.env.NODE_OPTIONS, name, os.tmpdir());
	if (nodeOptions) env.NODE_OPTIONS = nodeOptions;
	if (browsersPath) env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
	if (bundledToolsDir) env.EXXETA_BUNDLED_TOOLS_DIR = bundledToolsDir;
	// A Linux computer has the room's box only with bubblewrap installed: a smoke that means it switches it on, so the others read the same everywhere.
	env.EXXPERTS_LINUX_BOX = "off";
	// Rooms start without a folder of their own: the smokes of a room with none, and of its first folder, mean that room.
	env.EXXPERTS_OWN_FOLDERS ??= "off";
	// Nothing of a test goes into the person's own key store: a smoke that means one plays it.
	env.EXXPERTS_KEY_STORE ??= "off";
	// The rooms' browser is Playwright's where it is there, the same on every computer, and not the Chrome of whoever runs this.
	if (hasBrowser) env.EXXPERTS_ROOM_BROWSER ??= "checks";
	// A failure nobody caught ends a server a smoke starts, so the smoke fails on it (apps/web-server/src/stray-failures.ts).
	env.EXXPERTS_STRAY_FAILURES ??= "end";
	// A due task starts within a second, not with the next full minute, for which a smoke would only sit and wait.
	env.EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS ??= "1000";
	env.EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS ??= "1000";
	delete env.EXXPERTS_DATA_DIR;
	delete env.EXXPERTS_STATE_HOME;
	delete env.EXXPERTS_CODING_AGENT_DIR;
	delete env.EXXPERTS_REAL_HOME;
	// No smoke reaches a real service, whatever key or account it makes up.
	return stayLocalEnv(env);
}

function runSmoke(name) {
	return new Promise((resolve) => {
		const startedAt = Date.now();
		const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-smoke-home-"));
		// An installed Chrome refuses to be driven when it can't tell its own default folder, which Windows looks for here.
		if (process.platform === "win32") fs.mkdirSync(path.join(home, "AppData", "Local"), { recursive: true });
		const file = path.join(smokeDir, name);
		// Only a smoke that opens a browser itself: the package costs each process that loads it a moment.
		const evidence = fs.readFileSync(file, "utf8").includes("chromium") ? fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-smoke-pages-")) : undefined;
		const silentSeconds = sideBySide.has(name) ? 0 : SILENT_SECONDS;
		const child = spawn(process.execPath, ["--import", tsxLoader, "--import", standsStill, ...(evidence ? ["--import", pageEvidence] : []), file], {
			cwd: repoRoot,
			env: { ...smokeEnv(home, name), SMOKE_SILENT_SECONDS: String(silentSeconds), ...(evidence ? { SMOKE_EVIDENCE_DIR: evidence } : {}) },
			stdio: ["ignore", "pipe", "pipe"],
			...(process.platform === "win32" ? {} : { detached: true }),
		});
		runningSmokes.add(child);
		let output = "";
		let timedOut = false;
		const end = (why) => {
			timedOut = true;
			output += `\n[run-smokes] ${why}; killing the smoke's process tree\n`;
			killSmokeTree(child);
		};
		const timer = setTimeout(end, SMOKE_TIMEOUT_MS, `timed out after ${SMOKE_TIMEOUT_MS / 1000}s`);
		const silence = silentSeconds > 0 ? setTimeout(end, silentSeconds * 1000, `stood still: nothing printed for ${silentSeconds}s`) : undefined;
		const heard = (chunk) => {
			output += chunk;
			if (!String(chunk).startsWith("[stands still]")) silence?.refresh();
		};
		child.stdout.on("data", heard);
		child.stderr.on("data", heard);
		child.on("close", (code) => {
			runningSmokes.delete(child);
			clearTimeout(timer);
			clearTimeout(silence);
			// A file still held open on Windows only leaves the folder behind.
			try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }); } catch {}
			const failed = timedOut || code !== 0;
			if (evidence) keepPages(name, evidence, failed);
			resolve({ name, code: timedOut ? 1 : (code ?? 1), output, seconds: (Date.now() - startedAt) / 1000 });
		});
	});
}

// The server packed for this run alone, in folders of its own beside
// apps/web-server/dist, where the packed file finds the app's own files as the
// shipped one does. Always packed anew: a smoke never meets an older source.
// smoke-server-start.ts says which servers start from it. A run that was
// killed leaves its folders behind, and the next one clears them.
const webServerDir = path.join(repoRoot, "apps", "web-server");
const packedFolder = `dist-smokes-${process.pid}`;
function clearPacked() {
	for (const name of fs.readdirSync(webServerDir)) {
		const owner = Number(/^dist-smokes-(\d+)(?:-shared)?$/.exec(name)?.[1]);
		if (!owner) continue;
		if (owner !== process.pid) {
			try {
				process.kill(owner, 0);
				continue;
			} catch (error) {
				if (error.code === "EPERM") continue;
			}
		}
		try { fs.rmSync(path.join(webServerDir, name), { recursive: true, force: true, maxRetries: 3 }); } catch {}
	}
}
async function packServer() {
	const { bundleServer } = await import("./bundle-server.mjs");
	const packInto = async (folder, entry) => (await bundleServer({ root: repoRoot, out: `apps/web-server/${folder}`, entry, log: () => {} })).outFile;
	process.env.EXXPERTS_SMOKE_PACKED_SERVER = await packInto(packedFolder);
	process.env.EXXPERTS_SMOKE_PACKED_SHARED_SERVER = await packInto(`${packedFolder}-shared`, "apps/web-server/scripts/smoke-packed-shared-server.ts");
}

// Endpoint-security tooling on a workstation can deny a file open at random
// (EPERM on our own node_modules), killing a smoke that has nothing wrong
// with it. That exact signature gets one retry; a genuine failure repeats
// and still fails, and the retry is said out loud rather than hidden.
function isInterferenceFailure(result) {
	if (result.code === 0) return false;
	if (result.output.includes("EPERM: operation not permitted, open")) return true;
	// The same agent can also deny process.cwd() at spawn, so a smoke's server
	// never comes up. uv_cwd only ever fails when something outside us blocks it.
	return result.output.includes("process.cwd failed with error operation not permitted");
}

// A free port can still be taken between the smoke asking for it and its
// server or fake binding it. The server says so on exit
// (apps/web-server/src/index.ts), a fake throws Node's own error, and the
// smoke gets one more try with new ports, said out loud like the above. Only
// a clash on a port the smoke was handed counts: freePort prints each one
// ("smoke port N"), so an assertion that quotes the phrase does not. A clash
// after the smoke stopped a server of its own ("smoke server stopped") may be
// a restart finding the old server still there, a real fault, so it is never
// retried. Returns the port that clashed.
function portTakenFailure(result) {
	if (result.code === 0) return undefined;
	const given = new Set(Array.from(result.output.matchAll(/^smoke port (\d+)$/gm), (match) => match[1]));
	const stopped = result.output.indexOf("smoke server stopped");
	for (const match of result.output.matchAll(/Port (\d+) is already in use|listen EADDRINUSE: address already in use \S*:(\d+)/g)) {
		if (stopped !== -1 && match.index > stopped) break;
		const port = match[1] ?? match[2];
		if (given.has(port)) return port;
	}
	return undefined;
}

// A smoke that could not exercise part of itself (no browser installed, say)
// says so on a line of its own, and the run repeats it next to the "ok". What is
// skipped was not checked, so such a run ends red, unless scripts/known-skips.txt
// says why it may be (skipIsKnown below). Only the smoke's own notice counts:
// "... smoke skipped ...", "... (SKIPPED: ...)", a line that starts with "skip" or
// "skipped", or one that says there is no browser. An assertion that merely
// mentions skipping does not.
const SKIP_NOTICE = [/\bsmoke\b.*\bskipped\b/i, /\(SKIPPED\b/, /^[-( ]*(?:skip|skipped|SKIP|SKIPPED)\b/, /\bChromium (?:is )?not installed\b/i];
function skipLines(output) {
	return output.split("\n").map((line) => line.trim()).filter((line) => SKIP_NOTICE.some((notice) => notice.test(line)));
}

// Root may read and write every file, so a smoke can't make one it is refused.
// Their rows about that are left out for root, most of them without a word:
// said here for all of them. An ordinary user's run has the rows.
const NOT_FOR_ROOT = /process\.getuid(?:\?\.)?\(\) (?:!==|===) 0/;
const asRoot = process.platform !== "win32" && process.getuid?.() === 0;
function skipAsRoot(name) {
	return asRoot && NOT_FOR_ROOT.test(fs.readFileSync(path.join(smokeDir, name), "utf8")) ? ["SKIPPED: what a file or folder refuses (root is refused nothing: run this as an ordinary user)"] : [];
}

// scripts/known-skips.txt, one a line: the system, the smoke or *, words of its notice, why it may be.
const SYSTEMS = { darwin: "mac", linux: "linux" };
const knownSkips = fs.readFileSync(path.join(repoRoot, "scripts", "known-skips.txt"), "utf8").split("\n").filter((line) => line.trim() && !line.startsWith("#")).map((line) => {
	const [system, smoke, words, why] = line.split(" | ").map((part) => part.trim());
	if (![...Object.values(SYSTEMS), "any"].includes(system) || !why || (smoke !== "*" && !everySmoke.includes(`${smoke}-smoke.ts`))) {
		console.error(`scripts/known-skips.txt has a line that fits no check, or gives no reason: ${line}`);
		process.exit(1);
	}
	return { system, smoke, words: words.toLowerCase() };
});
function skipIsKnown(name, line) {
	if (process.platform !== "linux" || forAnotherSystem(line)) return true;
	return knownSkips.some((known) => (known.system === "any" || known.system === SYSTEMS[process.platform]) && (known.smoke === "*" || name === `${known.smoke}-smoke.ts`) && line.toLowerCase().includes(known.words));
}

// Most smokes that open a page look first whether there is a browser. One that
// doesn't, on a computer without Playwright's, ends in Playwright's own error:
// it is skipped, and said so, like the others. With a browser installed the same
// error is a failure.
if (browsersPath) process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
const hasBrowser = (() => { try { return fs.existsSync(require("playwright").chromium.executablePath()); } catch { return false; } })();
function skipWithoutBrowser(result) {
	if (result.code === 0 || hasBrowser || !result.output.includes("Executable doesn't exist at")) return;
	result.code = 0;
	result.output += "\nSKIPPED: it opens a page (Chromium not installed)\n";
}

// An ordinary Windows account, with Developer Mode off, may not make links to files. A smoke whose own script fails on one
// there is skipped, and said so; GitHub's Windows may make them and runs it whole. The app's own code failing on a link
// stays a failure everywhere.
const mayLink = (() => {
	if (process.platform !== "win32") return true;
	const link = path.join(os.tmpdir(), `exxperts-link-${process.pid}`);
	try { fs.symlinkSync(`${link}-nowhere`, link, "file"); fs.rmSync(link); return true; } catch (error) { return error.code !== "EPERM"; }
})();
function skipWithoutLinks(result) {
	if (result.code === 0 || mayLink) return;
	const lines = result.output.split("\n");
	const refused = lines.findIndex((line) => line.includes("Error: EPERM: operation not permitted, symlink "));
	const from = refused < 0 ? undefined : lines.slice(refused + 1).find((line) => /^\s+at /.test(line) && !line.includes("(node:"));
	if (!from || !/[\\/]apps[\\/]web-server[\\/]scripts[\\/]/.test(from)) return;
	result.code = 0;
	result.output += "\nSKIPPED: from its first link to a file on (this Windows account may not make one; Developer Mode allows it)\n";
}

// A part that only another system can run (its reason says "only Windows",
// "macOS only", "only on Linux" or "needs a Mac") is no gap in this run: that
// system's own run has it. It is listed under its smoke all the same.
const ONLY_ON = [
	{ platforms: ["win32"], words: /\bonly (?:on )?Windows\b|\(Windows only\b/i },
	{ platforms: ["darwin", "linux"], words: /\bneeds? (?:a Mac|macOS)\b.*\bor Linux\b/i },
	{ platforms: ["darwin"], words: /\bonly (?:on )?macOS\b|\(macOS only\b|\bneeds? (?:a Mac|macOS)\b(?!.*\bor Linux\b)/i },
	{ platforms: ["linux"], words: /\bonly (?:on )?Linux\b|\(Linux only\)|\bneeds? Linux\b/i },
];
function forAnotherSystem(line) {
	return ONLY_ON.some((rule) => !rule.platforms.includes(process.platform) && rule.words.test(line));
}

// The whole output of a failed try goes to a file in the system's temp
// folder, since the tail alone often cannot say why a smoke failed next to
// others. Not having the file never stops the run.
const failureDir = path.join(os.tmpdir(), "exxperts-smoke-failures");
function saveOutput(name, attempt, output) {
	try {
		fs.mkdirSync(failureDir, { recursive: true });
		const file = path.join(failureDir, `${name.replace(/\.ts$/, "")}.${process.pid}.${attempt}.log`);
		fs.writeFileSync(file, output);
		return file;
	} catch {
		return null;
	}
}

// What the pages showed when a wait of a failed smoke ran out (smoke-page-evidence.mjs), beside its output.
function keepPages(name, evidence, failed) {
	try {
		if (failed && fs.readdirSync(evidence).length > 0) {
			const kept = path.join(failureDir, `${name.replace(/\.ts$/, "")}.${process.pid}.pages`);
			fs.rmSync(kept, { recursive: true, force: true });
			fs.cpSync(evidence, kept, { recursive: true });
		}
	} catch {}
	try { fs.rmSync(evidence, { recursive: true, force: true, maxRetries: 3 }); } catch {}
}

// Last lines carry the assertion message; full logs would drown the summary, and so would the server's line for each request.
function failureTail(result) {
	const saved = result.savedTo ? ` (whole output: ${result.savedTo})` : "";
	return `\n--- ${result.name} (exit ${result.code})${saved} ---\n${result.output.split("\n").filter((line) => !line.startsWith('{"level":30,')).slice(-25).join("\n")}`;
}

// One run alone writes each smoke's name before it starts, so a smoke that
// hangs is plain to see. Smokes running side by side each get one whole line
// when they end, so their lines never mix.
async function runAndReport(name) {
	let note = "";
	if (jobs === 1) process.stdout.write(`  ${name} … `);
	let result = await runSmoke(name);
	const interference = isInterferenceFailure(result);
	const takenPort = interference ? undefined : portTakenFailure(result);
	const retry = interference ? "retrying after a file-permission denial outside the smoke … "
		: takenPort ? `retrying after its port ${takenPort} was taken before its server bound it … ` : "";
	if (retry) {
		const firstTry = saveOutput(name, "first-try", result.output);
		const kept = firstTry ? `(first try: ${firstTry}) ` : "";
		if (jobs === 1) process.stdout.write(`${retry}${kept}`);
		else note = `${retry}${kept}`;
		result = await runSmoke(name);
		result.retried = true;
	}
	skipWithoutBrowser(result);
	skipWithoutLinks(result);
	// Every smoke says what it checked. One that ends well without a word came to nothing: an import that failed under a handler of its own, say.
	if (result.code === 0 && result.output.trim() === "") {
		result.code = 1;
		result.output = "[run-smokes] it ended without a word, so nothing shows that it checked anything\n";
	}
	if (result.code !== 0) result.savedTo = saveOutput(name, `failed-${Date.now()}`, result.output);
	result.skips = result.code === 0 ? [...skipLines(result.output), ...skipAsRoot(name)] : [];
	const verdict = result.code === 0 ? `ok (${result.seconds.toFixed(1)}s)${result.skips.map((line) => `\n      ${forAnotherSystem(line) ? "NOT HERE" : skipIsKnown(name, line) ? "SKIP" : "NOT CHECKED"}: ${line}`).join("")}` : `FAIL (${result.seconds.toFixed(1)}s)`;
	console.log(jobs === 1 ? verdict : `  ${name} … ${note}${verdict}`);
	// Printed at once as well as in the summary: a run cut off by a CI time
	// limit still shows why the smoke failed.
	if (result.code !== 0) console.log(failureTail(result));
	return result;
}

// A smoke that runs the kill harness's servers side by side inside it (its
// pool, KILL_LANES of them at once: apps/web-server/scripts/kill-at-write-harness.ts)
// loads the machine like several smokes. Being slow, these all lead the
// slowest-first order, and started together they slowed each other and every
// smoke beside them; so at most one runs for every four lanes, and a lane that
// would take another runs the next smoke in the order instead.
const HARNESS_IMPORT = /from "\.\/kill-at-write-harness\.js"|import\("\.\/kill-at-write-harness\.js"\)/;
const HARNESS_LANES = /\b(?:pool|runKillMatrix|lockParts)\(/;
function runsServersSideBySide(name) {
	const text = fs.readFileSync(path.join(smokeDir, name), "utf8");
	return HARNESS_IMPORT.test(text) && HARNESS_LANES.test(text);
}
const sideBySide = new Set(smokes.filter(runsServersSideBySide));
const sideBySideAtOnce = Math.max(1, Math.floor(jobs / 4));
let sideBySideRunning = 0;
function nextSmoke() {
	const at = queue.findIndex((name) => !sideBySide.has(name) || sideBySideRunning < sideBySideAtOnce);
	return at === -1 ? undefined : queue.splice(at, 1)[0];
}

const timings = readTimings();
const queue = jobs === 1 ? [...smokes] : [...smokes].sort((a, b) => (timings[b] ?? 0) - (timings[a] ?? 0));
const results = [];
const startedAt = Date.now();
if (packed ?? smokes.length >= 20) {
	process.on("exit", clearPacked);
	clearPacked();
	await packServer();
	console.log(`The server is packed (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
}
console.log(`Running ${smokes.length} smoke${smokes.length === 1 ? "" : "s"}${jobs > 1 ? `, ${jobs} at a time` : ""}…\n`);
// A lane that finds only such smokes left, with their share running, ends: the lanes running them take the rest.
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
	for (let name = nextSmoke(); name !== undefined; name = nextSmoke()) {
		const heavy = sideBySide.has(name);
		if (heavy) sideBySideRunning += 1;
		results.push(await runAndReport(name));
		if (heavy) sideBySideRunning -= 1;
	}
}));
// GitHub's machines are so slow that about one page check in a hundred fails there and nowhere else. Only on such a
// machine, and only where few failed, a page check or one whose wait ran out gets one more try, alone. One that passes
// then is named at the end with why it failed first: it is to be read, and one that fails twice is red. Any other failure
// is red at once, and so are the kill harness's: what needs two things at the same moment passes alone.
const SECOND_TRIES = 10;
const RAN_OUT = /timed out|\bTimeout \d+ ?ms exceeded|stood still: |did not become ready/;
const mayBeSlowness = ({ name, output }) => !sideBySide.has(name) && (name.endsWith("-ui-smoke.ts") || RAN_OUT.test(output.split("\n").slice(-40).join("\n")));
const secondTime = [];
const failedAtAll = results.filter((result) => result.code !== 0), failedFirst = failedAtAll.filter(mayBeSlowness);
if (Number(process.env.SMOKE_SLOW_MACHINE_FACTOR) > 1 && failedFirst.length > 0 && failedAtAll.length <= SECOND_TRIES) {
	jobs = 1;
	console.log(`\n${failedAtAll.length} failed. Once more, one at a time, those that slowness may explain:`);
	for (const first of failedFirst) {
		const second = await runAndReport(first.name);
		if (second.code === 0) secondTime.push(first);
		results[results.indexOf(first)] = second;
	}
}
results.sort((a, b) => a.name.localeCompare(b.name));
saveTimings(timings, results);

const failed = results.filter((result) => result.code !== 0);
const total = results.reduce((sum, result) => sum + result.seconds, 0);
const skipped = results.filter((result) => result.skips.some((line) => !forAnotherSystem(line)));
const elsewhere = results.filter((result) => result.skips.some(forAnotherSystem));
const unchecked = results.filter((result) => result.skips.some((line) => !skipIsKnown(result.name, line)));
const retried = results.filter((result) => result.retried);
// The summary line keeps its exact form: the GitHub sync accepts a SMOKES
// stamp only as "N/N passed in Ns" (scripts/sync-github.mjs). The time on the
// clock of a parallel run goes on its own line.
console.log(`\n${results.length - failed.length}/${results.length} passed in ${Math.round(total)}s`);
if (jobs > 1) console.log(`${Math.round((Date.now() - startedAt) / 1000)}s on the clock, ${jobs} at a time`);
if (group) console.log(`Group ${group.index}/${group.count}: ${smokes.length} of ${matching.length} smokes`);
if (small) console.log(`The small set, ${matching.length} of ${everySmoke.length} smokes. All of them run before a release.`);
if (skipped.length > 0) console.log(`${skipped.length} passed with parts SKIPPED: ${skipped.map((result) => result.name).join(", ")}`);
if (elsewhere.length > 0) console.log(`${elsewhere.length} passed with parts only another system runs: ${elsewhere.map((result) => result.name).join(", ")}`);
if (retried.length > 0) console.log(`${retried.length} retried once (reasons above): ${retried.map((result) => result.name).join(", ")}`);
if (secondTime.length > 0) console.log(`${secondTime.length} passed only on the second try: ${secondTime.map((result) => result.name).join(", ")}`);
for (const first of secondTime) {
	console.log(`\nThe first try of${failureTail(first)}`);
	if (process.env.GITHUB_ACTIONS) console.log(`::warning title=Passed only on the second try::${first.name}`);
}
for (const result of failed) console.log(failureTail(result));
if (unchecked.length > 0) {
	console.log(`\nNOT CHECKED, so this run is red: ${unchecked.length} skipped a part that this computer should have run. Give it what the reason above asks for, or, if it can't have that, add a line with why to scripts/known-skips.txt.`);
	for (const result of unchecked) console.log(`  ${result.name}`);
}
process.exit(failed.length === 0 && unchecked.length === 0 ? 0 : 1);
