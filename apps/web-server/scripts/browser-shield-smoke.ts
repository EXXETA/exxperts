// Every browser the app starts, to read a page or to work for a room, keeps the page's own programs in
// Chromium's sandbox. Only on Linux, where some systems can't start that sandbox, a browser that then runs without it is
// used without, and the room is told. No browser is needed here: what is looked at is the command each start gives.
//
// Run: node scripts/run-smokes.mjs browser-shield
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
// One program, not the next after the first failed.
process.env.EXXPERTS_ROOM_BROWSER = "checks";
delete process.env.EXXETA_FETCH_URL_BROWSER;

const { default: factory } = await import("../../../pi-package/extensions/fetch_url/index.js");
const { endRoomBrowserEngine, pagesUnshielded, roomBrowserEngine } = await import("../src/room-browser/engine.js");

// In place of the browser stands a program that stops at once, and Playwright says with which command it was started.
const commands: string[] = [];
let runsWithout = false;
const launch = chromium.launch.bind(chromium);
// Each time another name: the app leaves one that didn't start alone for a while.
const links = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-shield-"));
let starts = 0;
chromium.executablePath = () => {
	const link = path.join(links, String(++starts));
	fs.symlinkSync(process.execPath, link);
	return link;
};
chromium.launch = async (options) => {
	try {
		return await launch({ ...options, executablePath: process.execPath });
	} catch (error) {
		const command = /<launching> (.*)/.exec(String(error))?.[1];
		if (!command?.includes("--headless")) throw new Error(`No browser was started: ${error}`);
		commands.push(command);
		if (runsWithout && command.includes("--no-sandbox")) return { once() {}, async close() {}, async newPage() { throw new Error("no page here"); }, async newContext() { throw new Error("no page here"); } } as any;
		throw error;
	}
};

const site = http.createServer((_request, response) => {
	response.setHeader("content-type", "text/html");
	response.end(`<!doctype html><div id="root"></div><script>root.textContent = "The pool is open from 9 to 21."</script>`);
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
let reader: any;
factory({ registerTool: (given: any) => { reader = given; } } as any);

const ways: Record<string, () => Promise<unknown>> = {
	"a page read": () => reader.execute("t", { url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/` }),
	"a room's browser": () => roomBrowserEngine(),
};
const commandsOf = async (start: () => Promise<unknown>): Promise<string[]> => {
	commands.length = 0;
	await start().catch(() => undefined);
	return [...commands];
};
const platform = process.platform;
const onSystem = (name: NodeJS.Platform) => Object.defineProperty(process, "platform", { value: name });

try {
	onSystem("darwin");
	runsWithout = true;
	for (const [what, start] of Object.entries(ways)) {
		const given = await commandsOf(start);
		assert.equal(given.length, 1, `${what}: started once, ${given.length} times`);
		assert.ok(!given[0]!.includes("--no-sandbox"), `${what} is started with the sandbox on: ${given[0]}`);
	}
	onSystem("linux");
	runsWithout = false;
	for (const [what, start] of Object.entries(ways)) {
		const given = await commandsOf(start);
		assert.ok(given.length === 2 && !given[0]!.includes("--no-sandbox"), `${what} is tried with the sandbox first, also after a browser that can't run at all`);
	}
	assert.equal(pagesUnshielded(), false, "a browser that can't run at all says nothing about the sandbox");
	runsWithout = true;
	assert.deepEqual((await commandsOf(ways["a page read"]!)).map((command) => command.includes("--no-sandbox")), [false, true], "with the sandbox first, then without");
	assert.equal(pagesUnshielded(), true, "the room is told that pages run without it");
	console.log("ok - every browser starts with its sandbox, and goes without only where Linux can't start it");

	// A new place that starts one goes through the one way above.
	const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
	const shipped = ["apps/web-server/src", "apps/desktop/src", "pi-package"].flatMap((folder) => (fs.readdirSync(path.join(root, folder), { recursive: true, encoding: "utf-8" }) as string[]).filter((name) => /\.(ts|mjs|cjs|js)$/.test(name) && !name.includes("node_modules")).map((name) => path.join(root, folder, name)));
	const starting = shipped.filter((file) => /chromium\s*\.\s*(launch|connect)\w*\s*\(\s*[^)\s]/.test(fs.readFileSync(file, "utf-8"))).map((file) => path.relative(root, file).split(path.sep).join("/"));
	assert.deepEqual(starting, ["apps/web-server/src/room-browser/engine.ts"]);
	console.log("ok - only one place in the app starts a browser");
} finally {
	onSystem(platform);
	await endRoomBrowserEngine().catch(() => undefined);
	fs.rmSync(links, { recursive: true, force: true });
	site.close();
	site.closeAllConnections();
}
