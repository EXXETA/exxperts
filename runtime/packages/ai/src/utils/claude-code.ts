/**
 * The person's own Claude Code on this computer: where it is, whether it is new
 * enough, and whether it is signed in to a Claude plan.
 *
 * A Claude plan is used only through this program, unmodified, because Anthropic
 * lets a plan sign in to its own apps and to no other. The sign-in happens in
 * Claude Code and stays there: nothing here reads, asks for or keeps a token.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, sep } from "node:path";

/** Anthropic refuses its newest models on a plan to anything older. */
export const CLAUDE_CODE_MINIMUM_VERSION = "2.1.290";

/** Names the program where it is not in a usual place. */
const CLAUDE_CODE_PATH_VARIABLE = "EXXPERTS_CLAUDE_CODE";

export type ClaudeCodeState =
	/** Signed in. `billed` says whether to a plan or not. */
	| "ready"
	| "missing"
	| "outdated"
	| "signed-out"
	/** It is there but did not answer. */
	| "no-answer";

export interface ClaudeCodeStatus {
	state: ClaudeCodeState;
	version?: string;
	/** The folder of one that is too old, since a terminal may start another. */
	place?: string;
	/** Signed in with a key or a cloud account, where every message is billed. */
	billed?: true;
	/** The plan's name as Claude Code gives it, such as "max". */
	plan?: string;
	/** The account Claude Code is signed in to, so a person with two can tell which. */
	account?: string;
}

/** One of a plan's limits: how much of it is used, from 0 to 1, since when, and when it starts anew. */
export interface PlanWindow {
	used: number;
	startsAt: number;
	resetsAt: number;
}

/** What Claude says is used of the plan, by everything the person does with it and not by Exxperts alone. */
export interface ClaudePlanUse {
	fiveHours?: PlanWindow;
	week?: PlanWindow;
}

let hearsPlanUse: ((use: ClaudePlanUse) => void) | undefined;

/** Told after an answer how much of the plan is used. Without a listener nobody waits for it. */
export function onClaudePlanUse(listener: ((use: ClaudePlanUse) => void) | undefined): void {
	hearsPlanUse = listener;
}

let hearsOnPlan: (() => void) | undefined;

/** Told as an answer begins that was chosen as a billed one, where Claude Code has just said that it is signed in to a plan. */
export function onClaudeCodeOnPlan(listener: (() => void) | undefined): void {
	hearsOnPlan = listener;
}

export const tellOnPlan = (): void => hearsOnPlan?.();

export const isPlanUseHeard = (): boolean => hearsPlanUse !== undefined;

function windowOf(told: unknown, hours: number): PlanWindow | undefined {
	const { utilization, resetsAt } = (told ?? {}) as { utilization?: unknown; resetsAt?: unknown };
	if (typeof utilization !== "number" || !(utilization >= 0) || typeof resetsAt !== "number" || !(resetsAt > 0)) return undefined;
	return { used: Math.min(1, utilization), startsAt: resetsAt * 1000 - hours * 3_600_000, resetsAt: resetsAt * 1000 };
}

/** Passes on what Claude Code's `rate_limit_info` says; versions that don't name the windows say nothing. */
export function tellPlanUse(info: unknown): void {
	const windows = (info as { unifiedWindows?: { five_hour?: unknown; seven_day?: unknown } } | undefined)?.unifiedWindows;
	const fiveHours = windowOf(windows?.five_hour, 5);
	const week = windowOf(windows?.seven_day, 7 * 24);
	if (fiveHours || week) hearsPlanUse?.({ ...(fiveHours ? { fiveHours } : {}), ...(week ? { week } : {}) });
}

/** The program and what to put before its own arguments. */
export interface ClaudeCodeProgram {
	file: string;
	args: string[];
	/** Goes first on the child's PATH: a desktop app starts with a short one, and an npm install needs its node. */
	folder: string;
}

// Only what the program needs to find its own sign-in, its network and its
// folders. Keys Exxperts holds, and any setting that would send the program to
// another address or bill a key instead of the plan, stay out.
const PASSED_ON =
	/^(?:PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_\w+|TZ|TMPDIR|TEMP|TMP|XDG_\w+|DISPLAY|WAYLAND_DISPLAY|DBUS_SESSION_BUS_ADDRESS|BROWSER|HTTPS?_PROXY|NO_PROXY|ALL_PROXY|NODE_EXTRA_CA_CERTS|SSL_CERT_(?:FILE|DIR)|CLAUDE_CONFIG_DIR|DISABLE_UPDATES|CLAUDE_CODE_GIT_BASH_PATH|SYSTEMROOT|SYSTEMDRIVE|WINDIR|PROCESSOR_ARCHIT\w+|COMSPEC|PATHEXT|APPDATA|LOCALAPPDATA|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|PROGRAMFILES(?:\(X86\))?|PROGRAMDATA)$/i;

export function claudeCodeEnvironment(program: ClaudeCodeProgram | undefined, own: Record<string, string> = {}): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [name, value] of Object.entries(process.env)) {
		if (value !== undefined && PASSED_ON.test(name)) env[name] = value;
	}
	const pathName = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
	env[pathName] = [program?.folder, env[pathName]].filter(Boolean).join(delimiter);
	return { ...env, ...own };
}

function isFile(path: string): boolean {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

function folders(parent: string, child: string): string[] {
	try {
		return readdirSync(parent)
			.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
			.map((name) => join(parent, name, child));
	} catch {
		return [];
	}
}

/** Where the installer, npm, Homebrew and the usual node managers put it. */
function usualFolders(): string[] {
	const home = homedir();
	if (process.platform === "win32") {
		return [
			join(home, ".local", "bin"),
			...(process.env.APPDATA ? [join(process.env.APPDATA, "npm")] : []),
			join(home, ".bun", "bin"),
			join(home, "scoop", "shims"),
			// WinGet's: a program that was open when it installed doesn't have it on its PATH yet.
			...(process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links")] : []),
		];
	}
	return [
		join(home, ".local", "bin"),
		join(home, ".claude", "local"),
		"/opt/homebrew/bin",
		"/usr/local/bin",
		join(home, ".npm-global", "bin"),
		join(home, ".bun", "bin"),
		join(home, ".volta", "bin"),
		...folders(join(home, ".nvm", "versions", "node"), "bin"),
	];
}

function programIn(folder: string): ClaudeCodeProgram | undefined {
	if (process.platform !== "win32") {
		const file = join(folder, "claude");
		return isFile(file) ? { file, args: [], folder } : undefined;
	}
	const file = join(folder, "claude.exe");
	if (isFile(file)) return { file, args: [], folder };
	// npm leaves a script Windows can only run through a shell, so what the script starts is started here.
	if (!isFile(join(folder, "claude.cmd"))) return undefined;
	const installed = join(folder, "node_modules", "@anthropic-ai", "claude-code");
	if (isFile(join(installed, "bin", "claude.exe"))) return { file: join(installed, "bin", "claude.exe"), args: [], folder };
	const node = join(folder, "node.exe");
	if (isFile(join(installed, "cli.js"))) return { file: isFile(node) ? node : "node", args: [join(installed, "cli.js")], folder };
	return undefined;
}

function programs(): ClaudeCodeProgram[] {
	const named = process.env[CLAUDE_CODE_PATH_VARIABLE]?.trim();
	if (named) {
		if (!isFile(named)) return [];
		// The scripts npm puts there are what `where claude` names on Windows, which can't start them.
		const beside = process.platform === "win32" && !/\.exe$/i.test(named) ? programIn(dirname(named)) : undefined;
		return [beside ?? { file: named, args: [], folder: dirname(named) }];
	}
	const found = new Map<string, ClaudeCodeProgram>();
	for (const folder of [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), ...usualFolders()]) {
		const program = programIn(folder);
		if (program && !found.has(program.file)) found.set(program.file, program);
	}
	return [...found.values()];
}

/** Ends it with everything it started: what is found may be a launcher that keeps the real program as its child. */
export function endClaudeCode(child: ChildProcess): void {
	try {
		if (process.platform !== "win32" && child.pid && child.exitCode === null && child.signalCode === null) process.kill(-child.pid, "SIGKILL");
	} catch {
		// It leads no group of its own any more.
	}
	child.kill("SIGKILL");
}

/** So that `endClaudeCode` reaches them all. On Windows this would open a console window instead. */
export const OWN_GROUP = { detached: process.platform !== "win32" };

/** Runs it for one short question. Resolves with what it printed, whatever it ended with; undefined when it could not start or took too long. */
function ask(program: ClaudeCodeProgram, args: string[]): Promise<string | undefined> {
	return new Promise((resolve) => {
		let child: ChildProcess;
		try {
			child = spawn(program.file, [...program.args, ...args], {
				env: claudeCodeEnvironment(program),
				stdio: ["ignore", "pipe", "ignore"],
				windowsHide: true,
				...OWN_GROUP,
			});
		} catch {
			resolve(undefined);
			return;
		}
		let printed = "";
		const timer = setTimeout(() => {
			endClaudeCode(child);
			resolve(undefined);
		}, 15_000);
		child.stdout?.on("data", (chunk) => {
			if (printed.length < 100_000) printed += String(chunk);
		});
		child.on("error", () => {
			clearTimeout(timer);
			resolve(undefined);
		});
		child.on("close", () => {
			clearTimeout(timer);
			resolve(printed);
		});
	});
}

function isAtLeast(version: string, minimum: string): boolean {
	const wanted = minimum.split(".").map(Number);
	const has = version.split(".").map(Number);
	for (let i = 0; i < wanted.length; i++) {
		if ((has[i] ?? 0) !== wanted[i]) return (has[i] ?? 0) > wanted[i];
	}
	return true;
}

/** Versions already asked for, by file, size and time: an update changes those. */
const versions = new Map<string, string>();

async function versionOf(program: ClaudeCodeProgram): Promise<string | undefined> {
	let key: string;
	try {
		const { mtimeMs, size } = statSync(program.args[0] ?? program.file);
		key = `${program.file} ${mtimeMs} ${size}`;
	} catch {
		return undefined;
	}
	const known = versions.get(key);
	if (known) return known;
	const version = /(\d+\.\d+\.\d+)/.exec((await ask(program, ["--version"])) ?? "")?.[1];
	if (version) versions.set(key, version);
	return version;
}

/** Whether it is there at all, from its files alone: nothing is started, so a page can ask while it opens. */
export function hasClaudeCode(): boolean {
	return process.env.EXXPERTS_SHARED_SERVER !== "1" && programs().length > 0;
}

export type FoundClaudeCode =
	| { state: "found"; program: ClaudeCodeProgram; version: string }
	| { state: "missing" }
	| { state: "outdated"; program: ClaudeCodeProgram; version: string }
	| { state: "no-answer" };

/** The first one new enough. A second, older install earlier on the PATH does not stand in its way. */
export async function findClaudeCode(): Promise<FoundClaudeCode> {
	// Not on a shared server: the plan is one person's, and so is the computer it is signed in on.
	if (process.env.EXXPERTS_SHARED_SERVER === "1") return { state: "missing" };
	const all = programs();
	let old: { program: ClaudeCodeProgram; version: string } | undefined;
	for (const program of all) {
		const version = await versionOf(program);
		if (!version) continue;
		if (isAtLeast(version, CLAUDE_CODE_MINIMUM_VERSION)) return { state: "found", program, version };
		old ??= { program, version };
	}
	if (old) {
		// Asked again the next time: some installs start through a small script, which an update leaves as it was.
		versions.clear();
		return { state: "outdated", ...old };
	}
	return all.length > 0 ? { state: "no-answer" } : { state: "missing" };
}

async function signInOf(program: ClaudeCodeProgram, version: string): Promise<ClaudeCodeStatus> {
	const printed = await ask(program, ["auth", "status"]);
	let answer: Record<string, unknown>;
	try {
		answer = JSON.parse(printed ?? "") as Record<string, unknown>;
	} catch {
		return { state: "no-answer", version };
	}
	const text = (name: string) => {
		const value = answer[name];
		return typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : undefined;
	};
	if (answer.loggedIn !== true) return { state: "signed-out", version };
	const account = text("email");
	const plan = text("subscriptionType");
	// A login this doesn't know is taken for a billed one: a wrong yes would spend the person's money.
	const onPlan = (text("apiProvider") ?? "firstParty") === "firstParty" && text("authMethod") === "claude.ai";
	return { state: "ready", version, ...(onPlan ? {} : { billed: true as const }), ...(plan ? { plan } : {}), ...(account ? { account } : {}) };
}

export async function claudeCodeStatus(): Promise<ClaudeCodeStatus> {
	const found = await findClaudeCode();
	if (found.state === "outdated") {
		const { folder } = found.program;
		const home = homedir();
		return { state: "outdated", version: found.version, place: folder.startsWith(home + sep) ? `~${folder.slice(home.length)}` : folder };
	}
	if (found.state !== "found") return { state: found.state };
	return signInOf(found.program, found.version);
}

/**
 * Asks Claude Code to sign in. It opens its own page in the browser and keeps
 * what comes back; this only waits for it to end and then asks how it stands.
 */
export async function signInToClaudeCode(signal: AbortSignal): Promise<ClaudeCodeStatus> {
	const found = await findClaudeCode();
	if (found.state !== "found") return claudeCodeStatus();
	await runToItsEnd(found.program.file, [...found.program.args, "auth", "login", "--claudeai"], signal, found.program);
	return signInOf(found.program, found.version);
}

/** Runs a program until it ends or is stopped. What Claude Code's sign-in prints holds an address meant for the person alone, so nothing printed is read. Resolves with what it ended with. */
function runToItsEnd(file: string, args: string[], signal: AbortSignal, program?: ClaudeCodeProgram): Promise<number | null> {
	return new Promise((resolve) => {
		const child = spawn(file, args, {
			env: claudeCodeEnvironment(program),
			stdio: "ignore",
			windowsHide: true,
			...OWN_GROUP,
		});
		const stop = () => endClaudeCode(child);
		if (signal.aborted) stop();
		signal.addEventListener("abort", stop, { once: true });
		const ended = (code: number | null) => {
			signal.removeEventListener("abort", stop);
			resolve(code);
		};
		child.on("error", () => ended(null));
		child.on("close", ended);
	});
}

const INSTALLER = "https://claude.ai/install.sh";

/** A fresh Ubuntu has none, only wget, and Anthropic's installer is content with that. */
const hasCurl = (): boolean => (process.env.PATH ?? "").split(delimiter).some((folder) => folder && isFile(join(folder, "curl")));

/** The install command Anthropic's setup page gives first. It installs for this account alone and asks for no administrator. */
export const CLAUDE_CODE_INSTALL = process.platform === "win32" ? "irm https://claude.ai/install.ps1 | iex" : hasCurl() ? `curl -fsSL ${INSTALLER} | bash` : `wget -qO- ${INSTALLER} | bash`;

/** What the commands below end with when Anthropic's installer itself didn't come: no internet, or a network that blocks it. */
const NOT_REACHED = 90;

/** The installer, where there is no curl to get it. As with curl, no step on the way to it may leave https. */
async function installerWithoutCurl(signal: AbortSignal): Promise<string | undefined> {
	try {
		let page = new URL(INSTALLER);
		for (let step = 0; step < 10 && page.protocol === "https:"; step++) {
			const answer = await fetch(page, { redirect: "manual", signal });
			if (answer.ok) return await answer.text();
			const next = answer.headers.get("location");
			if (!next) return undefined;
			page = new URL(next, page);
		}
	} catch {
		// No internet, or a network that blocks it.
	}
	return undefined;
}

async function runInstaller(signal: AbortSignal): Promise<number | null> {
	if (hasCurl()) return runToItsEnd("bash", ["-c", `script="$(curl -fsSL --proto =https ${INSTALLER})" || exit ${NOT_REACHED}; exec bash -c "$script"`], signal);
	const script = await installerWithoutCurl(signal);
	return script ? runToItsEnd("bash", ["-c", script], signal) : NOT_REACHED;
}

/** Gets Claude Code from Anthropic with that command, unchanged in what it installs, and says how it stands then. */
export async function installClaudeCode(signal: AbortSignal): Promise<ClaudeCodeStatus & { notReached?: true }> {
	if (process.env.EXXPERTS_SHARED_SERVER === "1") return { state: "missing" };
	// The script is run only once it is here whole: piped, one that breaks off would run up to there. No step on the way to it may leave https.
	const code = process.platform === "win32"
		? await runToItsEnd("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$ProgressPreference = 'SilentlyContinue'; try { $script = irm https://claude.ai/install.ps1 -ErrorAction Stop } catch { exit ${NOT_REACHED} }; iex $script`], signal)
		: await runInstaller(signal);
	return { ...(await claudeCodeStatus()), ...(code === NOT_REACHED ? { notReached: true as const } : {}) };
}

/** Has a Claude Code that is too old update itself. One that a package manager or an administrator installed may stay as it was; `installClaudeCode` then puts a new one beside it. */
export async function updateClaudeCode(signal: AbortSignal): Promise<ClaudeCodeStatus> {
	const found = await findClaudeCode();
	if (found.state === "outdated") await runToItsEnd(found.program.file, [...found.program.args, "update"], signal, found.program);
	return claudeCodeStatus();
}
