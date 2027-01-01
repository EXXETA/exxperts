/**
 * Whether this computer shows its times on 12 or on 24 hours, from its own settings. The page asks it, for a browser goes
 * by its language alone: in English (US) it says "5:54 PM" to someone whose menu bar says 17:54.
 *
 * Only that one setting is read, with the system's own tool. No answer leaves it to the browser.
 */
import { execFile } from "node:child_process";
import path from "node:path";

export type ComputerClock = "12" | "24";

/** What a program printed, or null where it didn't run or found nothing. */
export type Asked = (command: string, args: string[]) => Promise<string | null>;
const ask: Asked = (command, args) => new Promise((resolve) => {
	execFile(command, args, { timeout: 5_000, windowsHide: true, encoding: "utf8", maxBuffer: 64 * 1024 }, (error, said) => resolve(error ? null : said.trim()));
});

/** A place's clock by its locale as the system writes it: "en_CH", "en_US.UTF-8", "en_US@rg=chzzzz" (English, as in Switzerland). */
export function clockOfLocale(written: string | null | undefined): ComputerClock | null {
	const [, language, region] = /^([a-z]{2,3})(?:[_-][A-Z][a-z]{3})?[_-]([A-Z]{2}|\d{3})\b/.exec(written ?? "") ?? [];
	if (!language) return null;
	const place = /[@;]rg=([a-z]{2})/i.exec(written!)?.[1]?.toUpperCase() ?? region;
	try {
		return /^h1[12]$/.test(new Intl.DateTimeFormat(`${language}-${place}`, { hour: "numeric" }).resolvedOptions().hourCycle ?? "") ? "12" : "24";
	} catch {
		return null;
	}
}

async function onMac(asked: Asked): Promise<ComputerClock | null> {
	const setting = (name: string) => asked("/usr/bin/defaults", ["read", "-g", name]);
	// The switch in System Settings writes one of these two, and nothing where the region's own clock was left.
	if (await setting("AppleICUForce24HourTime") === "1") return "24";
	if (await setting("AppleICUForce12HourTime") === "1") return "12";
	return clockOfLocale(await setting("AppleLocale"));
}

async function onWindows(asked: Asked, environment: NodeJS.ProcessEnv): Promise<ComputerClock | null> {
	const system = environment.SystemRoot ?? environment.SYSTEMROOT;
	if (!system || !path.win32.isAbsolute(system)) return null;
	const said = await asked(path.win32.join(system, "System32", "reg.exe"), ["query", "HKCU\\Control Panel\\International", "/v", "sShortTime"]);
	const [, format] = /sShortTime\s+REG_SZ\s+(.+)/.exec(said ?? "") ?? [];
	return !format ? null : format.includes("H") ? "24" : format.includes("h") ? "12" : null;
}

async function onLinux(asked: Asked, environment: NodeJS.ProcessEnv): Promise<ComputerClock | null> {
	if (/gnome|unity/i.test(environment.XDG_CURRENT_DESKTOP ?? "")) {
		const [, chosen] = /^'(12|24)h'$/.exec(await asked("gsettings", ["get", "org.gnome.desktop.interface", "clock-format"]) ?? "") ?? [];
		if (chosen) return chosen as ComputerClock;
	}
	return clockOfLocale(environment.LC_ALL || environment.LC_TIME || environment.LANG);
}

export async function readComputerClock(platform: NodeJS.Platform = process.platform, environment: NodeJS.ProcessEnv = process.env, asked: Asked = ask): Promise<ComputerClock | null> {
	// The page checks need one clock on every computer they run on.
	const set = environment.EXXPERTS_CLOCK;
	if (set) return set === "12" || set === "24" ? set : null;
	return platform === "darwin" ? onMac(asked) : platform === "win32" ? onWindows(asked, environment) : onLinux(asked, environment);
}

/** So long the last answer stands: the setting is changed once in years. */
const STANDS_MS = 60_000;
let known: ComputerClock | null = null, readAt = Number.NEGATIVE_INFINITY;

/** The last answer, at once; a new one is read behind it, for the next time a page asks. */
export function computerClock(): ComputerClock | null {
	if (performance.now() - readAt > STANDS_MS) {
		readAt = performance.now();
		void readComputerClock().then((clock) => { known = clock; });
	}
	return known;
}
