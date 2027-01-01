// The desktop app's window zoomed in, step by step to the last one the shell allows (zoomIn in apps/desktop/src/app-menu.ts):
// it stays the app, only bigger, and never turns into a phone's page. As zooming does it, the page gets narrower and lower
// in its own pixels.
//
// - The room's name and its three places stand in the bar at every step, whole and to be pressed, in the same size; the
//   phone's row of places never shows. The rooms are there, as a list or as its strip of doors.
// - The window's first row holds together, from the smallest step to the largest: the list's three buttons, the room's name
//   and the panel's button on one line, alike in size and as far from each other, none on the window's own buttons. Folded,
//   the list has none of them over its doors.
// - What the person opened beside the chat is still there a step out and back.
// - What opens beside the chat stands beside it, or over it where there is no room for both, and its icon closes it again.
// - The narrowest window can be moved by its bar at every step.
// - Where the list gave its place it opens for whoever asks for it, and is back as before once there is room.
// - A browser as narrow, and a room's own window, keep the page they have there.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome } from "./smoke-open-app.js";
import { freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { standInShell } from "./smoke-shell-stand-in.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { waitEvery } from "./smoke-wait.js";

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("zoomed app ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}
const until = waitEvery(50, 10_000);
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-zoomed-app-")));
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const memory = await import("../src/memory-entries-api.js");
const ids = ["Alder", "Birch and everything that still has to be planned for it"].map((displayName) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId);
memory.addMemoryEntry(ids[0] as never, { kind: "fact", text: "The Alder plan is ready" });

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
const browser = await chromium.launch();
/** tsx wraps the functions of a function in a helper that the page does not have. */
const NAMES = "globalThis.__name = globalThis.__name || ((each) => each)";

/** Two windows as people have them, each with its last step. */
const WINDOWS = [{ width: 1728, height: 996, last: 6 }, { width: 1440, height: 860, last: 5 }];
const agent = (system: string) => `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 ExxpertsDesktop/0.18.0`;

async function room(page: Page, id = ids[0]!): Promise<void> {
	await page.evaluate(NAMES);
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, id);
	await page.locator(".workbench:not(.room-frame) .composer textarea:enabled").waitFor();
}

/** What a person sees of the bar, the rooms and the phone's row. */
const look = (page: Page) => page.evaluate(() => {
	const shown = (query: string) => [...document.querySelectorAll<HTMLElement>(query)].filter((each) => each.checkVisibility({ visibilityProperty: true }) && each.getBoundingClientRect().width > 0);
	const whole = (each: HTMLElement) => {
		const at = each.getBoundingClientRect(), hit = document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2);
		return at.left >= 0 && at.top >= 0 && at.right <= innerWidth && at.bottom <= innerHeight && !!hit && each.contains(hit);
	};
	const places = shown(".workbench .side-button"), name = shown(".topbar .room-name-button"), box = shown(".composer textarea")[0];
	return {
		phone: shown(".room-places, .sidebar-drawer-backdrop").length,
		places: places.map((each) => `${each.offsetWidth}x${each.offsetHeight} ${whole(each)}`).join(", "),
		name: name.map((each) => `${each.offsetHeight} ${whole(each)}`).join(", "),
		words: box ? getComputedStyle(box).fontSize : "",
		rooms: shown(".rooms-sidebar .rooms-sidebar-row").length > 0,
		folded: document.documentElement.classList.contains("sidebar-collapsed"),
		panel: shown(".workbench > .attachments-panel").length, chat: shown(".workbench > .main").length,
	};
});

const fails: string[] = [];
async function step(name: string, does: () => Promise<void>): Promise<void> {
	try { await does(); console.log(`ok   ${name}`); } catch (error) { fails.push(name); console.log(`FAIL ${name}\n${(error as Error).stack}`); }
}

try {
	await waitForServer(server, baseUrl, 30_000);
	for (const [name, system] of [["Mac", "Macintosh; Intel Mac OS X 10_15_7"], ["Windows", "Windows NT 10.0; Win64; x64"]] as const) for (const { width, height, last } of WINDOWS) {
		await step(`${name}, ${width} wide: the same app at every step`, async () => {
			const page = await browser.newPage({ viewport: { width, height }, userAgent: agent(system), serviceWorkers: "block" });
			await standInShell(page);
			await openAppHome(page, baseUrl);
			await room(page);
			const zoom = async (level: number) => { await page.setViewportSize({ width: Math.round(width / 1.2 ** level), height: Math.round(height / 1.2 ** level) }); await page.waitForTimeout(350); };
			const usual = await look(page);
			assert.match(usual.places, /^36x36 true$/);
			for (let level = 0.5; level <= last; level += 0.5) {
				await zoom(level);
				// The panel that stands open by itself is gone, or on its way.
				await until(async () => { const now = await look(page); return now.panel === 0 || now.chat === 1; }, `the bar at step ${level}`);
				const now = await look(page);
				assert.deepEqual({ phone: now.phone, places: now.places, name: now.name, words: now.words, rooms: now.rooms }, { phone: 0, places: usual.places, name: usual.name, words: usual.words, rooms: true }, `step ${level}`);
			}

			const place = page.locator(".workbench .side-button:not(.panel-picture *, .still-picture *, .page-left *)").filter({ visible: true });
			await place.first().click();
			await until(async () => { const now = await look(page); return now.panel === 1 && now.chat === 0; }, "the memory over the chat");
			assert.match((await look(page)).places, /^36x36 true$/, "its button in its head");
			await place.click();
			await until(async () => { const now = await look(page); return now.panel === 0 && now.chat === 1; }, "the chat again");

			assert.equal((await look(page)).folded, true, "the list gave its place");
			await page.locator(".product-sidebar-footer").getByRole("button", { name: "Show sidebar" }).click();
			await until(async () => !(await look(page)).folded, "the list, asked for");
			await page.locator(".sidebar-header .sidebar-toggle").click();
			await until(async () => (await look(page)).folded, "folded again");
			await zoom(1);
			await until(async () => !(await look(page)).folded, "the list as it was");

			const both = async () => { const now = await look(page); return now.panel === 1 && now.chat === 1; };
			if (!await both()) await place.first().click();
			await until(both, "the memory beside the chat");
			await zoom(last);
			await until(async () => { const now = await look(page); return now.panel === 0 && now.chat === 1; }, "the memory giving way to the chat");
			await zoom(1);
			await until(both, "the memory back beside it");
			await page.locator(".workbench > .attachments-panel").getByText("The Alder plan is ready").click();
			const note = page.locator(".workbench > .attachments-panel textarea").first();
			await note.fill("The Alder plan is nearly ready");
			await zoom(last);
			await page.waitForTimeout(400);
			assert.equal(await note.inputValue(), "The Alder plan is nearly ready", "a note being written stays");
			await page.close();
		});
	}

	for (const [name, system] of [["Mac", "Macintosh; Intel Mac OS X 10_15_7"], ["Windows", "Windows NT 10.0; Win64; x64"]] as const) await step(`${name}, the narrowest window at every step: its bar can be taken to move it, however long the room's name`, async () => {
		const page = await browser.newPage({ viewport: { width: 720, height: 560 }, userAgent: agent(system), serviceWorkers: "block" });
		await standInShell(page);
		await openAppHome(page, baseUrl);
		for (const id of ids) {
			await room(page, id);
			for (const width of [720, 600, 500, 417, 347]) {
				// Windows' own three buttons are as wide on the screen at every step.
				const taken = name === "Windows" ? Math.round(138 * width / 720) : 0;
				await page.setViewportSize({ width, height: Math.round(width * 0.78) });
				await page.addStyleTag({ content: `html.desktop-app-win.desktop-app-win { --win-right: ${taken}px !important; }` });
				await page.waitForTimeout(350);
				// Of all that moves the window or doesn't at one point, the last in the page counts (page-faults.ts).
				const free = await page.evaluate((end) => {
					const strips = [...document.querySelectorAll("*")].flatMap((each) => {
						const does = getComputedStyle(each).getPropertyValue("-webkit-app-region");
						return (does === "drag" || does === "no-drag") && each.checkVisibility() ? [{ does, box: each.getBoundingClientRect() }] : [];
					});
					let most = 0, run = 0;
					for (let x = 0; x < end; x++) {
						run = strips.filter(({ box }) => x >= box.left && x < box.right && 24 >= box.top && 24 < box.bottom).at(-1)?.does === "drag" ? run + 1 : 0;
						most = Math.max(most, run);
					}
					return most;
				}, width - taken);
				assert.ok(free >= 60, `${width} wide, in ${id}: ${free} of the bar move the window`);
			}
		}
		await page.close();
	});

	for (const [name, system] of [["Mac", "Macintosh; Intel Mac OS X 10_15_7"], ["Windows", "Windows NT 10.0; Win64; x64"]] as const) await step(`${name}, the first row at every step: one line, one size, even gaps`, async () => {
		const width = 1728, height = 996, page = await browser.newPage({ viewport: { width, height }, userAgent: agent(system), serviceWorkers: "block", reducedMotion: "reduce" });
		await standInShell(page);
		await openAppHome(page, baseUrl);
		await room(page);
		for (let level = -3; level <= 4; level += 0.5) {
			const zoom = 1.2 ** level;
			await page.setViewportSize({ width: Math.round(width / zoom), height: Math.round(height / zoom) });
			// The window's own buttons are as large at every step: the shell says in the page's pixels how far they reach.
			await page.evaluate(([zoom, mac]) => {
				const root = document.documentElement;
				root.classList.remove("mac-fullscreen");
				for (const [name, is] of mac ? [["--mac-lights", 88 / zoom], ["--mac-row-height", Math.max(46, 50 / zoom)]] as const : [["--win-right", 138 / zoom]] as const) root.style.setProperty(name, `${is}px`, "important");
			}, [zoom, name === "Mac"] as const);
			await page.waitForTimeout(350);
			const row = await page.evaluate(() => {
				const seen = (query: string) => [...document.querySelectorAll<HTMLElement>(query)].filter((each) => each.checkVisibility({ visibilityProperty: true }) && each.getBoundingClientRect().width > 0).map((each) => each.getBoundingClientRect());
				const list = document.querySelector(".rooms-sidebar")!.getBoundingClientRect(), menu = seen(".app-menu-button")[0];
				const three = [".sidebar-header .sidebar-toggle", ".rooms-sidebar-search", ".rooms-sidebar-new"].flatMap(seen), all = [...three, ...seen(".topbar > .left"), ...seen(".side-button"), ...(menu ? [menu] : [])];
				return { list: list.right, start: menu?.right, three: three.map(({ left, right }) => [left, right]), middles: all.map(({ top, bottom }) => (top + bottom) / 2), heights: all.map(({ height }) => height), firstDoor: seen(".rooms-sidebar-row")[0]!.top, foot: seen(".product-sidebar-footer button")[0]?.top ?? 0, folded: document.documentElement.classList.contains("sidebar-collapsed") };
			});
			const says = `step ${level}: ${JSON.stringify(row)}`, near = (one: number, other: number) => Math.abs(one - other) <= 0.75;
			assert.ok(row.middles.every((one) => near(one, row.middles[0]!)), `on one line, ${says}`);
			assert.ok(row.heights.every((one) => near(one, 36)), `one size, ${says}`);
			if (row.folded) {
				assert.deepEqual(row.three, [], `nothing over the doors, ${says}`);
				assert.ok(row.foot > row.firstDoor, `the way back in the foot, ${says}`);
				continue;
			}
			assert.equal(row.three.length, 3, says);
			const [toggle, search, add] = row.three as [number, number][];
			assert.ok(near(search[0] - toggle[1], 10) && near(add[0] - search[1], 10) && Math.abs(row.list - add[1] - 12) <= 1.1, `even gaps, ${says}`);
			assert.ok(toggle[0] - (row.start ?? 74 / zoom) >= 8, `clear of the window's own buttons, ${says}`);
		}
		await page.close();
	});

	await step("a panel opened in a middling window stays, a step out and back", async () => {
		const page = await browser.newPage({ viewport: { width: 1120, height: 760 }, userAgent: agent("Macintosh; Intel Mac OS X 10_15_7"), serviceWorkers: "block" });
		await standInShell(page);
		await openAppHome(page, baseUrl);
		await room(page);
		const shown = async () => (await look(page)).panel === 1;
		assert.equal(await shown(), false, "it doesn't stand open by itself there");
		await page.locator(".workbench .side-button").filter({ visible: true }).first().click();
		await until(shown, "the memory");
		for (const width of [1227, 1120, 1022, 1120]) {
			await page.setViewportSize({ width, height: 760 });
			await page.waitForTimeout(350);
			assert.equal(await shown(), true, `${width} wide`);
		}
		await page.close();
	});

	await step("a browser as narrow keeps the phone's page", async () => {
		const page = await browser.newPage({ viewport: { width: 700, height: 420 }, serviceWorkers: "block" });
		await openAppHome(page, baseUrl);
		await room(page);
		await until(async () => (await look(page)).phone === 1, "its row of places");
		await page.close();
	});
} finally {
	await closeBrowser(browser);
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
if (fails.length > 0) { console.log(`\n${fails.length} failed`); process.exit(1); }
console.log("\nzoomed app ui smoke passed");
