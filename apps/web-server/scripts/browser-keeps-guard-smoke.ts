// The browser a room or the page reader gets is one that starts and keeps to its guard. A company's rules for Chrome and
// Edge can pass over the way to the internet that a browser is started with, for all addresses, for some, or for calls,
// and can change while it runs. Real browsers play each of those here: the rules themselves need an administrator.
//
// Run: node scripts/run-smokes.mjs browser-keeps-guard
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Playwright settles on its folder as it loads: a process of its own has the one of this check from the start.
if (!process.env.REAL_BROWSER) {
	const real = (await import("playwright")).chromium.executablePath(), root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-keeps-guard-"));
	if (!fs.existsSync(real)) {
		console.log("browser keeps guard smoke skipped (needs Playwright's Chromium)");
		process.exit(0);
	}
	const { status } = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url)], { stdio: "inherit", env: { ...process.env, REAL_BROWSER: real, PLAYWRIGHT_BROWSERS_PATH: root, EXXPERTS_ROOM_BROWSER: "own" } });
	fs.rmSync(root, { recursive: true, force: true });
	process.exit(status ?? 1);
}
const real = process.env.REAL_BROWSER, folder = path.join(process.env.PLAYWRIGHT_BROWSERS_PATH!, "exxperts");
fs.mkdirSync(folder);

const { chromium } = await import("playwright");
const { browserGoesPast, endRoomBrowserEngine, roomBrowserEngine, roomBrowserRunsHere, startBrowser } = await import("../src/room-browser/engine.js");

/** The rules changed: what the browser opens no longer comes to its guard. */
let elsewhere = false;
const relay = (guard: URL) => new Promise<string>((resolve) => {
	const server = net.createServer((line) => {
		line.on("error", () => {});
		if (elsewhere) return void line.end("HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n");
		const on = net.connect(Number(guard.port), guard.hostname).on("error", () => line.destroy());
		line.pipe(on).pipe(line);
	}).listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}`)).unref();
});
const started: string[] = [];
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
	const { proxy, args = [], executablePath, ...rest } = options!;
	const name = path.basename(executablePath!).replace(/-\d+$/, "");
	started.push(name);
	if (name === "broken") throw new Error("this one doesn't start");
	return launch({
		...rest, executablePath: real,
		...(name === "ignores" ? {} : name === "some" ? { proxy: { ...proxy!, bypass: "127.0.0.1" } } : name === "changes" ? { proxy: { ...proxy!, server: await relay(new URL(proxy!.server)) } } : { proxy }),
		args: name === "calls" ? args.filter((each) => !each.includes("webrtc")) : args,
	});
};
let made = 0;
/** These browsers are on this computer, best first. Each time new ones: the app remembers the ones it couldn't use. */
const there = (...names: string[]): void => {
	started.length = 0;
	const files = names.map((name) => path.join(folder, `${name}-${++made}`));
	for (const file of files) fs.writeFileSync(file, "");
	fs.writeFileSync(path.join(folder, "programs.json"), JSON.stringify(files));
};

try {
	for (const [name, what] of [["broken", "one that doesn't start"], ["ignores", "one that ignores the way it is given"], ["some", "one that sends only this computer's own address directly"], ["calls", "one that lets calls out by themselves"]] as const) {
		there(name, "good");
		const browser = await startBrowser();
		assert.deepEqual(started.filter((each, at) => each !== started[at - 1]), [name, "good"], `${what}: the next one is taken`);
		await browser.close();
		started.length = 0;
		await (await startBrowser()).close();
		assert.deepEqual([...new Set(started)], ["good"], `${what}: not tried again at each page`);
		assert.equal(browserGoesPast(), name !== "broken", what);
		console.log(`ok - ${what} is not used, and the next one is`);
	}

	there("ignores");
	assert.equal(await roomBrowserRunsHere(), true);
	await assert.rejects(roomBrowserEngine(), /rules of this computer .* Download in the Browser tab/, "the room hears why");
	assert.equal(await roomBrowserRunsHere(), false, "none is offered any more, and the person can download one");
	console.log("ok - where no other one is, there is none, and the room says why");

	there("changes", "good");
	const browser = await roomBrowserEngine(), page = await browser.newPage();
	assert.equal(await roomBrowserEngine(), browser, "one that keeps to its guard stays");
	elsewhere = true;
	const next = await roomBrowserEngine();
	assert.ok(!browser.isConnected() && page.isClosed(), "the one the rules changed for is ended, with every room's pages");
	assert.ok(next !== browser && started.at(-1) === "good", "the next room gets the next one");
	console.log("ok - rules that change while a room's browser is open end it");
} finally {
	await endRoomBrowserEngine().catch(() => undefined);
}
process.exit(0);
