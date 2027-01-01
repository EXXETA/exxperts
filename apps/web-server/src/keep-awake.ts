/**
 * Keeps this computer from going to sleep by itself while a room works, and while phone access asks for it. Only sleep
 * for want of use is held off: the screen still goes dark, and closing the lid or choosing Sleep works as ever.
 *
 * Each system's own tool holds it, as a child of this process that ends when this process does, however that comes about:
 * nothing can leave a computer awake for good. On battery it is let go, unless the person wants it there too.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { encodedCommand } from "./room-box/windows/command-line.js";
import { systemPowerShell } from "./room-box/windows/windows-places.js";
import { isSharedServer } from "./server-hooks.js";

export interface KeepAwakeSettings {
	/** Whether a room at work keeps this computer awake. */
	whileWorking: boolean;
	/** Also on battery. Off until the person wants it. */
	onBattery: boolean;
}

/** What it does now: `battery` when something works and the computer may sleep, for it runs on battery; `cannot` when this system has no way. */
export type KeepAwakeNow = "resting" | "awake" | "battery" | "cannot";

const FILE = () => productAppStatePath("keep-awake.json");
/** How often what works is looked at, and what the computer runs on. */
const LOOK_MS = 5_000;
const POWER_MS = 30_000;
/** Between two steps nothing works for a moment: it is let go only after this long. */
const LET_GO_MS = 30_000;
/** A tool that would not start is tried again after this long. */
const TRY_AGAIN_MS = 10 * 60_000;

let settings: KeepAwakeSettings | undefined;

export function readKeepAwakeSettings(): KeepAwakeSettings {
	return (settings ??= readFile());
}

function readFile(): KeepAwakeSettings {
	try {
		const kept = JSON.parse(fs.readFileSync(FILE(), "utf8")) as Partial<KeepAwakeSettings>;
		return { whileWorking: kept.whileWorking !== false, onBattery: kept.onBattery === true };
	} catch {
		return { whileWorking: true, onBattery: false };
	}
}

export function writeKeepAwakeSettings(change: Partial<KeepAwakeSettings>): KeepAwakeSettings {
	const next = { ...readKeepAwakeSettings(), ...change };
	ensureProductAppStateRoot();
	writeFileAtomic(FILE(), `${JSON.stringify(next, null, "\t")}\n`, { mode: 0o600 });
	settings = next;
	look();
	return next;
}

/**
 * Windows lets a thread say that the system is needed, for as long as the thread lives. This one says it on mains power,
 * and on battery where the person wants it; prints which of the two it is; and ends when exxperts has.
 */
export const windowsScript = (pid: number, onBattery: boolean): string => `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Exxperts -Name Power -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
[StructLayout(LayoutKind.Sequential)] public struct Status { public byte Mains; public byte Flag; public byte Percent; public byte Saver; public uint Left; public uint Full; }
[DllImport("kernel32.dll")] public static extern bool GetSystemPowerStatus(out Status status);
'@
$was = ''
while (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) {
  $power = New-Object 'Exxperts.Power+Status'
  [void][Exxperts.Power]::GetSystemPowerStatus([ref]$power)
  $now = if ($power.Mains -eq 0) { 'battery' } else { 'mains' }
  if ($now -ne $was) {
    $flags = if ($now -eq 'mains' -or ${onBattery ? "$true" : "$false"}) { [uint32]2147483649 } else { [uint32]2147483648 }
    [void][Exxperts.Power]::SetThreadExecutionState($flags)
    [Console]::Out.WriteLine($now)
    [Console]::Out.Flush()
    $was = $now
  }
  Wait-Process -Id ${pid} -Timeout 20 -ErrorAction SilentlyContinue
}
`;

export interface Holder { command: string; args: string[] }

/** The tools that hold sleep off here. More than one where the desktop doesn't listen to the system's own. */
export function holdersFor(platform: NodeJS.Platform, { pid, onBattery, env }: { pid: number; onBattery: boolean; env: NodeJS.ProcessEnv }): Holder[] {
	// -s counts on mains power alone, -i on both; -w ends it with this process, whatever ended that.
	if (platform === "darwin") return [{ command: "/usr/bin/caffeinate", args: [...(onBattery ? ["-i"] : []), "-s", "-w", String(pid)] }];
	if (platform === "win32") {
		const powerShell = systemPowerShell(env);
		return powerShell ? [{ command: powerShell, args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodedCommand(windowsScript(pid, onBattery))] }] : [];
	}
	if (platform !== "linux") return [];
	// `cat` reads the pipe this process holds open: it ends with it, and what was held ends with `cat`.
	const why = "A room is working";
	const own: Holder = { command: "systemd-inhibit", args: ["--what=idle", "--mode=block", "--who=exxperts", `--why=${why}`, "cat"] };
	// GNOME sends a computer to sleep by its own clock, and asks its own list first.
	return /gnome|unity/i.test(env.XDG_CURRENT_DESKTOP ?? "") ? [own, { command: "gnome-session-inhibit", args: ["--app-id", "exxperts", "--reason", why, "--inhibit", "suspend", "cat"] }] : [own];
}

/** Whether a Linux computer runs on battery: one of its own batteries gives power and no mains does. A mouse's battery isn't the computer's. */
export function linuxOnBattery(folder = "/sys/class/power_supply"): boolean {
	const read = (name: string, what: string): string => {
		try { return fs.readFileSync(path.join(folder, name, what), "utf8").trim(); } catch { return ""; }
	};
	let supplies: string[];
	try { supplies = fs.readdirSync(folder).filter((name) => read(name, "scope") !== "Device"); } catch { return false; }
	if (supplies.some((name) => read(name, "type") !== "Battery" && read(name, "online") === "1")) return false;
	return supplies.some((name) => read(name, "type") === "Battery" && read(name, "status") === "Discharging");
}

/** `pmset -g batt` names what the Mac draws from. */
export const macOnBattery = (said: string): boolean => /drawing from 'Battery Power'/i.test(said);

/** Set only by a smoke, which has no battery to pull a plug from. */
const TEST_POWER = "EXXPERTS_TEST_POWER_SUPPLY";

let works: () => boolean = () => false;
/** Phone access wants the computer reachable for as long as it is on. */
let phoneAsks = false;
let timer: ReturnType<typeof setInterval> | undefined;
let held: { children: Set<ChildProcess>; onBattery: boolean } | undefined;
let onBatteryNow = false;
let powerReadAt = 0;
let lastWorked = 0;
let failedAt = 0;

function letGo(): void {
	const { children } = held ?? {};
	held = undefined;
	for (const child of children ?? []) {
		// `cat` ends as its pipe closes, and with it what was held; the others by the signal.
		child.stdin?.end();
		if (process.platform !== "linux") child.kill();
	}
}

function hold(onBattery: boolean): void {
	if (held?.onBattery === onBattery && held.children.size > 0) return;
	letGo();
	const children = new Set<ChildProcess>();
	const mine = held = { children, onBattery };
	const gone = (child: ChildProcess): void => {
		if (!children.delete(child) || held !== mine || children.size > 0) return;
		// None of them could, or all ended by themselves: not tried again at every look.
		held = undefined;
		failedAt = Date.now();
	};
	for (const { command, args } of holdersFor(process.platform, { pid: process.pid, onBattery, env: process.env })) {
		const child = spawn(command, args, { stdio: [process.platform === "linux" ? "pipe" : "ignore", process.platform === "win32" ? "pipe" : "ignore", "ignore"], windowsHide: true });
		children.add(child);
		child.on("error", () => gone(child));
		child.on("exit", () => gone(child));
		child.stdin?.on("error", () => {});
		// Windows' own answer to what the computer runs on.
		child.stdout?.setEncoding("utf8").on("data", (said: string) => { onBatteryNow = said.trim().split(/\s+/).at(-1) === "battery"; });
		child.unref();
	}
	if (children.size === 0) {
		held = undefined;
		failedAt = Date.now();
	}
}

function readPower(): void {
	if (Date.now() - powerReadAt < POWER_MS) return;
	powerReadAt = Date.now();
	if (process.platform === "linux") onBatteryNow = linuxOnBattery(process.env[TEST_POWER]);
	else if (process.platform === "darwin") execFile("/usr/bin/pmset", ["-g", "batt"], { timeout: 5_000 }, (error, said) => { if (!error) onBatteryNow = macOnBattery(said); });
}

const wanted = (chosen: KeepAwakeSettings): boolean => phoneAsks || (chosen.whileWorking && Date.now() - lastWorked < LET_GO_MS);

function look(): void {
	if (!timer) return;
	if (works()) lastWorked = Date.now();
	const chosen = readKeepAwakeSettings();
	if (!wanted(chosen)) return letGo();
	readPower();
	// Linux holds without asking what the computer runs on; the other two leave it to their own tool.
	if (process.platform === "linux" && onBatteryNow && !chosen.onBattery) return letGo();
	if (failedAt && Date.now() - failedAt < TRY_AGAIN_MS) return;
	failedAt = 0;
	hold(chosen.onBattery);
}

export function keepAwakeNow(): KeepAwakeNow {
	const chosen = readKeepAwakeSettings();
	if (!timer || !wanted(chosen)) return "resting";
	if (onBatteryNow && !chosen.onBattery) return "battery";
	return held ? "awake" : failedAt ? "cannot" : "resting";
}

/** Phone access is on and wants the computer awake, or no longer. */
export function keepAwakeForPhone(on: boolean): void {
	phoneAsks = on;
	look();
}

/** `atWork`: whether anything works for the person now that no card of theirs holds up. */
export function startKeepAwake(atWork: () => boolean): { stop(): void } {
	// A server that several people share is its admin's to run.
	if (isSharedServer()) return { stop: () => {} };
	works = atWork;
	timer = setInterval(look, LOOK_MS);
	timer.unref?.();
	look();
	return {
		stop: () => {
			clearInterval(timer);
			timer = undefined;
			letGo();
		},
	};
}
