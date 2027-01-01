import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { productAppStatePath } from "../../../../pi-package/product-state-paths.js";
import { computerPlatform } from "../room-box/box-available.js";
import type { PythonNotReady } from "../room-box/card-text.js";
import { isSharedServer } from "../server-hooks.js";
import pin from "./pin.json" with { type: "json" };
import { FONT_LIST_FOLDER, ROOM_STEP_FILE, ROOM_STEP_SCRIPT, STARTER_FOLDER } from "./room-step.js";
import { FIND_SCRIPT, lockId, STARTER_IMPORTS, STARTER_LOCKS, starterInstall, starterRequirements } from "./starter-set.js";

/**
 * The app's own Python store, which only the app writes: `<app data>/python`,
 * one per data profile. It holds `builds/<id>`, each Python with its starter
 * set (starter-set.ts) and Matplotlib's font list, made in a `.tmp-*` folder beside it, made read-only and
 * renamed into place only when whole; `current.json`,
 * naming the build rooms use; `lease`, held and renewed while a build is made
 * or old ones removed, so two servers on one profile make it once; and
 * `failure.json`, why the last try
 * failed, so the next one waits a while. Commands read and run the current
 * build and never write it.
 */

export type PythonTarget = "mac-arm64" | "win-x64" | "linux-x64";

type Failure = Exclude<PythonNotReady, "preparing">;

export interface StoreBuild {
	id: string;
	/** The build's folder, by its real path: commands read and run it. */
	root: string;
	/** Its Python program. */
	python: string;
	/** The step every room's setup is made by (room-step.ts). */
	step: string;
	/** The starter set's folder, which each room's setup points at. */
	starter: string;
}

export type StoreView = { state: "ready"; build: StoreBuild } | { state: "preparing" } | { state: "failed"; reason: Failure } | { state: "none" };

const isWindows = () => process.platform === "win32";

/** The target whose starter set uv installs: the computer it runs on, also where a smoke acts as the other one. */
export const installTarget = (): PythonTarget => (isWindows() ? "win-x64" : process.platform === "linux" ? "linux-x64" : "mac-arm64");

/** The build this release wants: Python's version, and its starter set's lock. */
export const BUILD_ID = `python-${pin.python.version}-${lockId(STARTER_LOCKS[installTarget()])}`;

/** How long a failed try keeps the next one back: an offline laptop doesn't try at every answer. */
export const RETRY_AFTER_MS = 10 * 60_000;
/** A lease older than this is a server that was cut off mid-build. */
const LEASE_LIMIT_MS = 15 * 60_000;
/** How often a held lease looks at the clock, so a computer waking from sleep renews it within a second. */
const LEASE_LOOK_MS = 1_000;
/** How old a held lease gets before it is written again: well inside its limit, however long uv takes. */
const LEASE_RENEW_MS = 60_000;
/** How long each of uv's runs may take, Python's install and then the starter set's, past which the try fails. */
const INSTALL_LIMIT_MS = 10 * 60_000;
/** How often a wait looks again while another server makes the build. */
const POLL_MS = 500;
/** What is kept of uv's output, to tell why it failed. */
const OUTPUT_KEPT = 16 * 1024;

/**
 * Who gets the app's Python: a person's own Mac with Apple silicon, 64-bit
 * Windows PC or 64-bit Linux computer (x64), protected or not, whose app carries uv. A server acting as
 * another platform is that platform's computer. Never a shared server.
 */
export function pythonTarget(): PythonTarget | null {
	if (isSharedServer()) return null;
	const platform = computerPlatform();
	const acted = platform !== process.platform;
	const arch = acted ? (platform === "darwin" ? "arm64" : "x64") : process.arch;
	if (platform === "darwin" && arch === "arm64") return "mac-arm64";
	if (platform === "win32" && arch === "x64") return "win-x64";
	if (platform === "linux" && arch === "x64") return "linux-x64";
	return null;
}

/** The app's bundled uv, by its real path, or null where the app carries none (a checkout, the launcher archives). */
export function bundledUv(): string | null {
	const folder = process.env.EXXETA_BUNDLED_TOOLS_DIR?.trim();
	if (!folder) return null;
	try {
		const uv = fs.realpathSync.native(path.join(folder, isWindows() ? "uv.exe" : "uv"));
		return fs.statSync(uv).isFile() ? uv : null;
	} catch {
		return null;
	}
}

/** Whether this computer gets the app's Python. */
export function pythonOffered(): boolean {
	return pythonTarget() !== null && bundledUv() !== null;
}

export function storeFolder(): string {
	return productAppStatePath("python");
}

const buildsFolder = () => path.join(storeFolder(), "builds");
const currentFile = () => path.join(storeFolder(), "current.json");
const leaseFile = () => path.join(storeFolder(), "lease");
const failureFile = () => path.join(storeFolder(), "failure.json");

/** A build's Python program, by where uv's archive puts it. */
const pythonIn = (root: string) => (isWindows() ? path.join(root, "python", "python.exe") : path.join(root, "python", "bin", `python${pin.python.version.split(".").slice(0, 2).join(".")}`));

/** Reads a small JSON file we wrote; null when it is missing or not ours. */
function readOwn(file: string): Record<string, unknown> | null {
	try {
		const value = JSON.parse(fs.readFileSync(file, "utf8"));
		return value && typeof value === "object" && !Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}

/** Writes a small JSON file: a temporary file, then a rename. */
function writeOwn(file: string, value: unknown): void {
	const aside = `${file}.${randomBytes(6).toString("hex")}`;
	fs.writeFileSync(aside, JSON.stringify(value));
	fs.renameSync(aside, file);
}

/**
 * The build `current.json` names, when it is there whole, its starter set
 * included: rooms keep it until a newer one is complete. A build of Python
 * alone, without the set, is not ready: no room sees Python without its
 * libraries.
 */
function currentBuild(): StoreBuild | null {
	const id = readOwn(currentFile())?.build;
	if (typeof id !== "string" || !/^[\w.-]+$/.test(id)) return null;
	try {
		const root = fs.realpathSync.native(path.join(buildsFolder(), id));
		const python = pythonIn(root);
		const step = path.join(root, ROOM_STEP_FILE);
		const starter = path.join(root, STARTER_FOLDER);
		return fs.statSync(python).isFile() && fs.statSync(step).isFile() && fs.statSync(starter).isDirectory() ? { id, root, python, step, starter } : null;
	} catch {
		return null;
	}
}

function readFailure(): { reason: Failure; at: number } | null {
	const record = readOwn(failureFile());
	const reasons: Failure[] = ["offline", "blocked", "checksum", "start"];
	const reason = reasons.find((each) => each === record?.reason);
	return reason && typeof record?.at === "number" ? { reason, at: record.at } : null;
}

const alive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
};

/**
 * Whether another live server holds the lease now. A lease of this process is
 * the flight's own. One that can't be read is held while it is fresh: another
 * server has just made it and not yet written it whole.
 */
function leaseHeldElsewhere(): boolean {
	const lease = readOwn(leaseFile());
	if (!lease) {
		const made = fs.statSync(leaseFile(), { throwIfNoEntry: false });
		return made !== undefined && Date.now() - made.mtimeMs < LEASE_LIMIT_MS;
	}
	if (lease.pid === process.pid) return false;
	return typeof lease.pid === "number" && typeof lease.at === "number" && Date.now() - lease.at < LEASE_LIMIT_MS && alive(lease.pid);
}

/** Takes the lease: false while another live server holds it. A cut-off server's lease is taken over. */
function takeLease(): boolean {
	fs.mkdirSync(storeFolder(), { recursive: true });
	for (let attempt = 0; attempt < 2; attempt += 1) {
		try {
			fs.writeFileSync(leaseFile(), JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: "wx" });
			return true;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			if (leaseHeldElsewhere()) return false;
			fs.rmSync(leaseFile(), { force: true });
		}
	}
	return false;
}

function dropLease(): void {
	if (readOwn(leaseFile())?.pid === process.pid) fs.rmSync(leaseFile(), { force: true });
}

/**
 * Runs `work` under the lease this server has just taken, renewing it while
 * the work runs, so another server never counts it dead however long uv
 * takes; then drops it.
 */
async function underLease<T>(work: () => Promise<T>): Promise<T> {
	let renewed = Date.now();
	const renew = setInterval(() => {
		const now = Date.now();
		if (now - renewed < LEASE_RENEW_MS) return;
		try {
			if (readOwn(leaseFile())?.pid === process.pid) writeOwn(leaseFile(), { pid: process.pid, at: now });
			renewed = now;
		} catch {
			// The next look tries again.
		}
	}, LEASE_LOOK_MS);
	try {
		return await work();
	} finally {
		clearInterval(renew);
		dropLease();
	}
}

/**
 * Sets every file and folder in a tree read-only, or writable again; links are
 * left alone. Off the server's thread: a build with its set is some 14,000
 * entries.
 */
async function setWritable(root: string, writable: boolean): Promise<void> {
	const walk = async (place: string): Promise<void> => {
		const stat = await fs.promises.lstat(place).catch((error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return undefined;
			throw error;
		});
		if (!stat || stat.isSymbolicLink()) return;
		const run = stat.mode & 0o111;
		if (stat.isDirectory()) {
			if (writable) await fs.promises.chmod(place, 0o755);
			for (const name of await fs.promises.readdir(place)) await walk(path.join(place, name));
			if (!writable) await fs.promises.chmod(place, 0o555);
		} else await fs.promises.chmod(place, writable ? 0o644 | run : 0o444 | run);
	};
	await walk(root);
}

/** Removes a build or a cut one, off the server's thread: made writable again only to go. */
async function removeBuild(root: string): Promise<void> {
	await setWritable(root, true).catch(() => {
		// What can't be made writable fails the removal below, which is left for the next start.
	});
	await fs.promises.rm(root, { recursive: true, force: true });
}

let sweeping: Promise<void> | null = null;

/**
 * Once per server, at its first look at the store: removes cut builds and
 * every build but the current one, while no other server builds, and without
 * holding up rooms, which use only the current one. This server's own build
 * waits for it. Rooms whose setup pointed at a removed build are set up again
 * at their next command.
 */
function sweepOnce(): Promise<void> {
	sweeping ??= (async () => {
		try {
			if (!fs.existsSync(buildsFolder()) || !takeLease()) return;
		} catch {
			return;
		}
		await underLease(async () => {
			const current = readOwn(currentFile())?.build;
			// A current.json that is there but can't be read names no build to keep: then nothing goes.
			if (current === undefined && fs.existsSync(currentFile())) return;
			for (const name of await fs.promises.readdir(buildsFolder())) if (name !== current) await removeBuild(path.join(buildsFolder(), name));
		}).catch(() => {
			// Tidying only: what is left goes at a later start.
		});
	})();
	return sweeping;
}

/** The store as rooms see it now. */
export function storeView(): StoreView {
	void sweepOnce();
	const build = currentBuild();
	if (build) return { state: "ready", build };
	if (flight || leaseHeldElsewhere()) return { state: "preparing" };
	const failure = readFailure();
	return failure ? { state: "failed", reason: failure.reason } : { state: "none" };
}

/** A program's run: its exit code (null when it couldn't start or was ended), and the start of what it printed. */
function runProgram(program: string, args: string[], env: NodeJS.ProcessEnv, limitMs: number): Promise<{ code: number | null; output: string }> {
	return new Promise((resolve) => {
		let output = "";
		const keep = (chunk: Buffer) => {
			if (output.length < OUTPUT_KEPT) output += chunk.toString("utf8").slice(0, OUTPUT_KEPT - output.length);
		};
		const child = spawn(program, args, { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
		const limit = setTimeout(() => child.kill("SIGKILL"), limitMs);
		child.stdout.on("data", keep);
		child.stderr.on("data", keep);
		child.on("error", (error) => {
			clearTimeout(limit);
			resolve({ code: null, output: `${output}${error.message}` });
		});
		child.on("close", (code) => {
			clearTimeout(limit);
			resolve({ code, output });
		});
	});
}

// The names uv may read from the person's environment: how to reach the internet through a company's network, and a mirror IT set. Nothing else.
const PASSED_NAMES = ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR", "UV_PYTHON_INSTALL_MIRROR", "UV_DEFAULT_INDEX", "UV_INDEX"];
// What a program needs from the system to start and reach the network, on a Mac and on Windows.
const SYSTEM_NAMES = ["PATH", "LANG", "SystemRoot", "windir", "SystemDrive", "COMPUTERNAME", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"];

/**
 * uv's environment for the app's own runs: no settings file of anyone's
 * (`UV_NO_CONFIG`, which also drops a downloads list named there), the
 * system's certificates, every folder of its own inside `work`, and from the
 * person's environment only the proxy, certificate and mirror names, in
 * either case. Every other uv setting is left out, the downloads list's
 * among them; the checksums still hold whatever a mirror serves.
 */
export function uvEnvironment(base: NodeJS.ProcessEnv, work: string): NodeJS.ProcessEnv {
	const wanted = new Set([...PASSED_NAMES, ...SYSTEM_NAMES].map((name) => name.toUpperCase()));
	const kept = Object.fromEntries(Object.entries(base).filter(([name]) => wanted.has(name.toUpperCase())));
	const home = path.join(work, "home");
	const temp = path.join(work, "temp");
	for (const folder of [home, temp]) fs.mkdirSync(folder, { recursive: true });
	return {
		...kept,
		HOME: home,
		USERPROFILE: home,
		APPDATA: home,
		LOCALAPPDATA: home,
		XDG_CONFIG_HOME: home,
		XDG_DATA_HOME: home,
		XDG_CACHE_HOME: home,
		TMPDIR: temp,
		TEMP: temp,
		TMP: temp,
		UV_NO_CONFIG: "1",
		UV_SYSTEM_CERTS: "1",
		UV_NO_CACHE: "1",
		UV_CACHE_DIR: path.join(work, "cache"),
		UV_PYTHON_CACHE_DIR: path.join(work, "cache"),
		UV_PYTHON_DOWNLOADS: "automatic",
	};
}

/**
 * Why uv's try failed, from what it printed: its own words for a checksum that
 * didn't match or an archive it couldn't unpack (a page in its place), a site
 * that refused or a certificate it couldn't trust, and a network it couldn't
 * reach. Anything else is Python that couldn't be set up.
 */
export function failureOf(output: string): Failure {
	const text = output.toLowerCase();
	if (/hash mismatch|checksum|failed to extract archive/.test(text)) return "checksum";
	if (/\b40[37]\b|certificate|invalid peer|tls|ssl/.test(text)) return "blocked";
	if (/dns error|failed to lookup|connection refused|network is unreachable|timed out|error sending request|failed to download|connect error|no route to host/.test(text)) return "offline";
	return "start";
}

/** Matplotlib's name for its list of fonts, by its own version: the name a room's Matplotlib reads first. */
const FONT_LIST_NAME = /^fontlist-v[\w.]+\.json$/;
const FONT_LIST_SCRIPT = "import sys\nsys.path.insert(0, sys.argv[1])\nimport matplotlib.font_manager\n";

/**
 * On a Mac and on Linux, makes Matplotlib's list of the computer's fonts in the build, as a
 * room's Matplotlib would at its first chart, so each new room starts from a
 * copy (the room step, room-step.ts). Made from the system's font folders
 * alone: without the person's own fonts, which a room's commands can't read,
 * and without system_profiler and fc-list, which take seconds and add only
 * those. Not on Windows, whose list names the person's fonts by full path,
 * which nobody has checked a room can open. A list that can't be made is left
 * out and the build goes on: rooms then make their own, as before.
 */
async function makeFontList(work: string, warn: (detail: Record<string, unknown>, message: string) => void): Promise<void> {
	if (isWindows()) return;
	const folder = path.join(work, FONT_LIST_FOLDER);
	const nowhere = path.join(work, "no-home");
	const made = await runProgram(pythonIn(work), ["-I", "-B", "-c", FONT_LIST_SCRIPT, path.join(work, STARTER_FOLDER)], { PATH: "/usr/bin:/bin", HOME: nowhere, MPLCONFIGDIR: folder }, 60_000);
	const names = fs.existsSync(folder) ? fs.readdirSync(folder) : [];
	if (made.code === 0 && names.length === 1 && FONT_LIST_NAME.test(names[0])) return;
	fs.rmSync(folder, { recursive: true, force: true });
	warn({ detail: made.output.slice(0, 2_000) }, "the list of fonts for charts could not be made");
}

class BuildFailed extends Error {
	constructor(readonly reason: Failure, detail: string) {
		super(detail);
	}
}

/**
 * Makes this release's build, under the lease: Python, then its starter set
 * installed by that Python, in a temporary folder, checked, read-only, then
 * renamed into place and named current. Either failing keeps nothing.
 */
async function makeBuild(uv: string, warn: (detail: Record<string, unknown>, message: string) => void): Promise<void> {
	fs.mkdirSync(buildsFolder(), { recursive: true });
	const work = path.join(buildsFolder(), `.tmp-${randomBytes(6).toString("hex")}`);
	fs.mkdirSync(work);
	try {
		const uvWork = path.join(work, "uv-work");
		const uvEnv = uvEnvironment(process.env, uvWork);
		const installs = path.join(work, "uv");
		const args = ["python", "install", pin.python.request, "--install-dir", installs, "--no-bin", "--compile-bytecode", ...(isWindows() ? ["--no-registry"] : [])];
		const installed = await runProgram(uv, args, uvEnv, INSTALL_LIMIT_MS);
		if (installed.code !== 0) throw new BuildFailed(failureOf(installed.output), installed.output);
		const folder = fs.readdirSync(installs, { withFileTypes: true }).find((entry) => entry.isDirectory() && entry.name.startsWith(`${pin.python.request}-`));
		if (!folder) throw new BuildFailed("start", `uv put no ${pin.python.request} in its folder`);
		fs.renameSync(path.join(installs, folder.name), path.join(work, "python"));
		fs.rmSync(installs, { recursive: true, force: true });
		fs.writeFileSync(path.join(work, ROOM_STEP_FILE), ROOM_STEP_SCRIPT);
		const started = await runProgram(pythonIn(work), ["-I", "-B", "-c", "import sys; print(sys.version)"], { PATH: process.env.PATH ?? "" }, 60_000);
		if (started.code !== 0 || !started.output.startsWith(pin.python.version)) throw new BuildFailed("start", `the new Python did not start: ${started.output}`);
		const target = installTarget();
		const requirements = path.join(uvWork, "starter.txt");
		fs.writeFileSync(requirements, starterRequirements(STARTER_LOCKS[target]));
		const starter = starterInstall(target, pythonIn(work), path.join(work, STARTER_FOLDER), requirements);
		const set = await runProgram(uv, starter.args, { ...uvEnv, ...starter.env }, INSTALL_LIMIT_MS);
		if (set.code !== 0) throw new BuildFailed(failureOf(set.output), set.output);
		fs.rmSync(uvWork, { recursive: true, force: true });
		const found = await runProgram(pythonIn(work), ["-I", "-B", "-c", FIND_SCRIPT, path.join(work, STARTER_FOLDER), ...Object.values(STARTER_IMPORTS)], { PATH: process.env.PATH ?? "" }, 60_000);
		if (found.code !== 0) throw new BuildFailed("start", `the starter set lacks ${found.output}`);
		await makeFontList(work, warn);
		await setWritable(work, false);
		// Another server that took a dead lease at the same moment made it first: rooms may be using it, so this one goes.
		if (currentBuild()?.id === BUILD_ID) {
			await removeBuild(work);
			return;
		}
		const root = path.join(buildsFolder(), BUILD_ID);
		// A build renamed into place by a server cut off before it named it current: it can't be told complete.
		if (fs.existsSync(root)) await removeBuild(root);
		fs.renameSync(work, root);
		writeOwn(currentFile(), { build: BUILD_ID });
		fs.rmSync(failureFile(), { force: true });
	} catch (error) {
		await removeBuild(work);
		const reason = error instanceof BuildFailed ? error.reason : "start";
		writeOwn(failureFile(), { reason, at: Date.now() });
		warn({ reason, detail: (error as Error).message.slice(0, 2_000) }, "the app's Python could not be set up");
	}
}

/** The one preparation running in this server, if any. */
let flight: Promise<void> | null = null;

/**
 * Starts making this release's build in the background, unless it is the
 * current one, a try failed a short while ago, or one is under way, here or in
 * another server on the same data: then this one waits for that one and makes
 * nothing. Never on a computer that doesn't get the app's Python.
 */
export function prepareStore(warn: (detail: Record<string, unknown>, message: string) => void = () => {}): void {
	const uv = bundledUv();
	if (flight || !uv || !pythonTarget()) return;
	if (currentBuild()?.id === BUILD_ID) return;
	const failure = readFailure();
	if (failure && Date.now() - failure.at < RETRY_AFTER_MS) return;
	flight = (async () => {
		await sweepOnce();
		for (;;) {
			if (currentBuild()?.id === BUILD_ID) return;
			if (takeLease()) break;
			await new Promise((resolve) => setTimeout(resolve, POLL_MS));
		}
		// Another server may have made it between the look above and the lease.
		await underLease(async () => {
			if (currentBuild()?.id !== BUILD_ID) await makeBuild(uv, warn);
		});
	})().catch((error) => warn({ err: (error as Error).message }, "the app's Python could not be set up")).finally(() => {
		flight = null;
	});
}

/** Resolves once the store is no longer being prepared, at `limitMs`, or at `signal`'s abort, whichever comes first. */
export async function storeSettled(limitMs: number, signal?: AbortSignal): Promise<void> {
	const until = Date.now() + limitMs;
	while (storeView().state === "preparing" && Date.now() < until && !signal?.aborted) {
		const left = until - Date.now();
		await new Promise<void>((resolve) => {
			const done = () => {
				clearTimeout(timer);
				signal?.removeEventListener("abort", done);
				resolve();
			};
			const timer = setTimeout(done, flight ? left : Math.min(POLL_MS, left));
			signal?.addEventListener("abort", done, { once: true });
			void flight?.then(done);
		});
	}
}
