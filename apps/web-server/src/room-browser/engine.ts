import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser, LaunchOptions } from "playwright";

import { isSharedServer } from "../server-hooks.js";
import { downloadBrowser } from "./browser-download.js";
import { type GuardProxy, startGuardProxy } from "./guard-proxy.js";

/**
 * The one Chromium every room's browser runs in. Rooms never share anything in
 * it: each has a context of its own (room-browser.ts), with its own cookies and
 * storage. The program is the Chrome or Edge on the computer, which Windows
 * always has and which keep themselves up to date, else the one the app
 * downloaded, with an empty profile of its own either way.
 */

const setting = (): string => String(process.env.EXXPERTS_ROOM_BROWSER ?? "").trim().toLowerCase();

function systemBrowsers(): string[] {
	if (process.platform === "darwin") {
		return ["/Applications", path.join(os.homedir(), "Applications")].flatMap((folder) => [
			path.join(folder, "Google Chrome.app/Contents/MacOS/Google Chrome"),
			path.join(folder, "Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
			path.join(folder, "Chromium.app/Contents/MacOS/Chromium"),
		]);
	}
	if (process.platform === "win32") {
		const folders = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter((folder): folder is string => !!folder);
		return folders.flatMap((folder) => [path.join(folder, "Google/Chrome/Application/chrome.exe"), path.join(folder, "Microsoft/Edge/Application/msedge.exe")]);
	}
	return ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/microsoft-edge", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
}

// A computer whose own browsers are left alone: a shared server's, and one where the setting says so.
const leftAlone = (): boolean => isSharedServer() || ["own", "off", "checks"].includes(setting());

/** A browser the app downloaded looks for a newer one when it starts and the last look is this long ago. */
const RENEW_MS = 7 * 24 * 60 * 60_000;

/** The browsers the app downloaded, the newest first, and when it last looked for a newer one (get-browser.mjs). */
async function downloaded(): Promise<{ programs: string[]; at: number }> {
	try {
		const { registry } = (await import("playwright-core/lib/coreBundle" as string)) as { registry: { registryDirectory: string } };
		const list = path.join(registry.registryDirectory, "exxperts", "programs.json");
		return { programs: (JSON.parse(fs.readFileSync(list, "utf-8")) as unknown[]).map(String), at: fs.statSync(list).mtimeMs };
	} catch {
		return { programs: [], at: Date.now() };
	}
}

/** Browsers that couldn't be used: when, and whether they went past the guard. */
const unfit = new Map<string, { at: number; past: boolean }>();
// One that didn't start may be in the middle of its own update. One that goes past the guard follows the computer's rules, which mostly stay.
const TRY_AGAIN_MS = 5 * 60_000, PAST_AGAIN_MS = 60 * 60_000;
const fit = (program: string): boolean => {
	const was = unfit.get(program);
	return fs.existsSync(program) && !(was && Date.now() - was.at < (was.past ? PAST_AGAIN_MS : TRY_AGAIN_MS));
};
/** A browser is there, and this computer's rules would lead its pages past the guard. */
export const browserGoesPast = (): boolean => [...unfit.values()].some(({ past }) => past);

/** What may run, best first. The app's checks run in the Chromium that Playwright was tested with, which nothing else does: it is months old. */
async function* programs(): AsyncGenerator<string> {
	if (setting() === "checks") {
		const theirs = (await import("playwright")).chromium.executablePath();
		if (fit(theirs)) yield theirs;
		return;
	}
	const there = leftAlone() ? [] : systemBrowsers(), old = (program: string) => /chromium/i.test(program);
	// Every room that opens asks for the first: Chrome or Edge answers without loading Playwright, only to learn where a browser of its own is.
	for (const program of there) if (!old(program) && fit(program)) yield program;
	for (const program of (await downloaded()).programs) if (fit(program)) yield program;
	for (const program of there) if (old(program) && fit(program)) yield program;
}

/** Never on a shared server, whose people don't share a computer; `EXXPERTS_ROOM_BROWSER=off` turns it off everywhere, and `own` leaves the computer's Chrome and Edge alone. */
export async function roomBrowserRunsHere(): Promise<boolean> {
	if (isSharedServer() || setting() === "off") return false;
	return !(await programs().next()).done;
}

// Asked of the system once: it doesn't change its answer while the app runs.
let sandboxed = true;
/** Whether pages had to be opened without Chromium's own sandbox. Known once the browser ran. */
export const pagesUnshielded = (): boolean => !sandboxed;

/** A page's own programs are kept in Chromium's sandbox. */
async function startChromium(options: LaunchOptions): Promise<Browser> {
	const { chromium } = await import("playwright");
	return chromium.launch({ ...options, chromiumSandbox: sandboxed }).catch(async (error: unknown) => {
		// Some Linux systems, and every container run as root, can't start Chromium's own sandbox.
		if (process.platform !== "linux" || !sandboxed) throw error;
		const browser = await chromium.launch({ ...options, chromiumSandbox: false });
		// Known only now: a browser that isn't there fails both ways, and the next one is tried with its sandbox again.
		sandboxed = false;
		console.warn("[browser] Chromium's sandbox can't start on this system; pages run without it.");
		return browser;
	});
}

/** How a browser is started so that the guard is its only way out, web sockets and calls included. */
const behindGuard = (proxy: GuardProxy) => ({
	// `<-loopback>`: Chromium otherwise leaves addresses on this computer out of any proxy, and so out of the guard.
	proxy: { server: proxy.address, bypass: "<-loopback>" },
	// Calls: the first is the switch's name in today's Chrome, the second in older ones.
	args: ["--webrtc-ip-handling-policy=disable_non_proxied_udp", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic"],
});

/** A browser never outlives its guard, nor the guard its browser: on the port of one that is gone another program could listen. */
function endTogether(browser: Browser, proxy: GuardProxy): void {
	browser.once("disconnected", () => proxy.close());
	void proxy.ended.then(() => browser.close().catch(() => {}));
}

// A browser that starts at all does so well within this.
const START_LIMIT_MS = 60_000, LOOK_LIMIT_MS = 15_000;

/** Runs in a page: whether a call would go out by itself, for which the guard has no way. */
const callsGoOut = (limit: number): Promise<boolean> => new Promise((resolve) => {
	const call = new RTCPeerConnection();
	call.onicecandidate = ({ candidate }) => resolve(!!candidate?.candidate);
	call.createDataChannel("");
	void call.createOffer().then((offer) => call.setLocalDescription(offer));
	setTimeout(() => resolve(false), limit);
});

/**
 * Whether this browser keeps to its guard. A company's rules for Chrome and Edge can name the way to the internet, or
 * leave calls their own, and then they pass over what it is started with: a page could reach the person's own network.
 */
async function keeps(browser: Browser, proxy: GuardProxy): Promise<boolean> {
	const page = await browser.newPage();
	try {
		return !(await page.evaluate(callsGoOut, LOOK_LIMIT_MS)) && await proxy.keptBy((address) => page.goto(address, { timeout: LOOK_LIMIT_MS }).catch(() => {}));
	} finally {
		await page.close().catch(() => {});
	}
}

/** The one way the app starts a browser, whatever for: the first one here that starts and keeps to the guard. */
export const startBrowser = async (): Promise<Browser> => (await start()).browser;

interface Started { browser: Browser; proxy: GuardProxy; program: string }

async function start(more: { args?: string[]; ignoreDefaultArgs?: string[] } = {}): Promise<Started> {
	for await (const program of programs()) {
		const proxy = await startGuardProxy();
		let browser: Browser | undefined;
		let why = "it goes past the guard";
		try {
			const guarded = behindGuard(proxy);
			browser = await startChromium({ ...guarded, ...more, args: [...guarded.args, ...(more.args ?? [])], executablePath: program, headless: true, timeout: START_LIMIT_MS });
			if (await keeps(browser, proxy)) {
				endTogether(browser, proxy);
				const own = await downloaded();
				if (own.programs.includes(program) && Date.now() - own.at > RENEW_MS) downloadBrowser();
				return { browser, proxy, program };
			}
		} catch (error) {
			why = String(error).slice(0, 300);
			if (browser?.isConnected()) await browser.close().catch(() => {});
			browser = undefined;
		}
		unfit.set(program, { at: Date.now(), past: browser !== undefined });
		console.warn(`[browser] ${program} isn't used: ${why}`);
		await browser?.close().catch(() => {});
		proxy.close();
	}
	throw new Error(browserGoesPast()
		? "The rules of this computer lead Chrome or Edge past what keeps websites away from the user's own network, so no website is opened with them. The user can press Download in the Browser tab for a browser of exxperts' own."
		: "No browser was found on this computer. The person can download one in the Browser tab, or install Chrome or Edge.");
}

// Chrome takes up new rules while it runs.
const KEPT_FOR_MS = 5 * 60_000;

let running: Promise<Started & { stillKeeps(): Promise<void> }> | null = null;

async function launch(): Promise<Started & { stillKeeps(): Promise<void> }> {
	const started = await start({
		// Playwright mutes a browser without a window. Here every page is silent until someone listens (quietUntilHeard).
		// It also takes off Chrome's own brake on a page that changes its address without end, which then fills the memory of the app.
		ignoreDefaultArgs: ["--mute-audio", "--disable-ipc-flooding-protection"],
		// Drawn at twice the size: the live picture is taken from what is drawn, and at once the size its words are blurred on a sharp screen.
		args: ["--force-device-scale-factor=2"],
	});
	const { browser, proxy, program } = started;
	let looking: Promise<void> | null = null;
	/** Looks again, and ends the browser with every room's pages where it no longer keeps to the guard. */
	const stillKeeps = (): Promise<void> => looking ??= keeps(browser, proxy).catch(() => false).then(async (kept) => {
		if (kept || !browser.isConnected()) return;
		unfit.set(program, { at: Date.now(), past: true });
		console.warn(`[browser] ${program} went past the guard and is ended`);
		await browser.close().catch(() => {});
	}).finally(() => { looking = null; });
	const again = setInterval(() => void stillKeeps(), KEPT_FOR_MS);
	again.unref();
	browser.once("disconnected", () => clearInterval(again));
	return { ...started, stillKeeps };
}

/** The browser for a room's pages. Each room that opens them has it looked at again. */
export async function roomBrowserEngine(): Promise<Browser> {
	if (running) {
		const before = running, { browser, stillKeeps } = await before;
		await stillKeeps();
		if (browser.isConnected()) return browser;
		if (running === before) running = null;
	}
	if (!running) {
		const mine = running = launch();
		// By then the next one may run, as when a room opens a website while the last browser closes: forgotten here, nothing would ever end it.
		const over = () => { if (running === mine) running = null; };
		void mine.then(({ browser }) => (browser.isConnected() ? void browser.once("disconnected", over) : over()), over);
	}
	return (await running).browser;
}

/** Ends the program when no room has a browser open. */
export async function endRoomBrowserEngine(): Promise<void> {
	const ending = running;
	running = null;
	await ending?.then(({ browser }) => browser.close(), () => undefined);
}
