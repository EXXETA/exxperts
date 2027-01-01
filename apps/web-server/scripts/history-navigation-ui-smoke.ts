// Back and Forward, in the browser: they move between All rooms and a room as on
// a normal website, each screen has its own address, and a
// reload on a room's address opens that room again, and so does an address
// followed before the first list of rooms has come. The desktop apps' keys
// make the same moves: room to All rooms to Scheduled and back, nowhere to go at each
// end, also in a narrow window; nothing moves behind Settings, the Shortcuts window or
// text being composed; All rooms' arrangement is kept on a history move, with no
// question; a slow Forward into a room followed by
// Back ends on All rooms and deletes nothing, a slow leave followed by Back keeps
// every entry, and a screen the person picks meanwhile is the later move. A
// browser adds no key.
//
// Offline: no model is called; the room's model points at a closed port.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type Request, type Route } from "playwright";
import { SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { clickInSidebar, openAppHome, withPanelClosed } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const MAC_APP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 ExxpertsDesktop/0.14.3";
const WINDOWS_APP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 ExxpertsDesktop/0.14.3";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("history navigation ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-history-ui-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

async function openApp(browser: Browser, userAgent: string, viewport = { width: 1280, height: 900 }): Promise<Page> {
	const page = await (await browser.newContext({ viewport, userAgent })).newPage();
	await openAppHome(page, baseUrl);
	await page.locator(".persistent-agent-card").first().waitFor({ timeout: 20_000 });
	return page;
}

const shownHash = (page: Page) => page.evaluate(() => window.location.hash);

/** A move that must not happen has no state to wait on: the page gets time to make it, and each such check has a neighbour where the same input moves. */
const notMoved = async (page: Page, hash: string, label: string) => {
	await page.waitForTimeout(300);
	const now = await shownHash(page);
	assert(now === hash, `${label}: the page stays on ${hash}, got ${now}`);
};
const atHash = (page: Page, hash: string, label: string) => waitUntil(async () => (await shownHash(page)) === hash, `${label} (${hash})`);

// What each screen alone draws: ROOM its message box, once the room itself stands: its frame comes before it, while the
// opening still runs, and a key pressed then overtakes that. The sidebar's See all and Scheduled are on every
// screen, in a narrow window in its drawer.
const [ROOMS, ROOM, SCHEDULED, SEE_ALL, SCHEDULED_LINK] = [".home-page", ".workbench:not(.room-frame, .page-left, .page-left *) .composer textarea", ".sched-lists, .sched-page", ".rooms-sidebar .sidebar-home-btn", ".rooms-sidebar-foot .side-line:has-text('Scheduled')"];

/** Back and Forward by the desktop app's keys, and the waits on where it is. */
function arrowControls(page: Page, agentId: string, mac = false) {
	const back = { click: () => page.keyboard.press(mac ? "Meta+[" : "Alt+ArrowLeft") };
	const forward = { click: () => page.keyboard.press(mac ? "Meta+]" : "Alt+ArrowRight") };
	const state = () => page.evaluate(() => { const { canGoBack, canGoForward } = (window as unknown as { navigation: { canGoBack: boolean; canGoForward: boolean } }).navigation; return [canGoBack, canGoForward].join(); });
	return {
		room: `#/room/${agentId}`,
		back,
		forward,
		card: page.locator(".persistent-agent-card").filter({ hasText: "History Room" }),
		arrows: (expected: string, label: string) => waitUntil(async () => (await state()) === expected, `${label}: Back and Forward can go ${expected}`),
		on: async (hash: string, shown: string, label: string) => {
			await atHash(page, hash, label);
			await page.locator(shown).first().waitFor({ timeout: 15_000 });
		},
	};
}

/** From a fresh start, room to All rooms to Scheduled, then Back twice and Forward twice by clicks: it ends on Scheduled. The way home: the sidebar's See all, in a narrow window from its drawer. */
async function walkRoomAllRoomsScheduled({ room, back, forward, card, arrows, on }: ReturnType<typeof arrowControls>, page: Page): Promise<void> {
	// Room to All rooms to Scheduled: entries All rooms, the room, All rooms, Scheduled.
	await arrows("false,false", "a fresh start has nowhere to go");
	// Enter while the room has no conversation yet, Resume once an earlier check left one.
	await card.getByRole("link").click();
	await on(room, ROOM, "the room opens");
	await arrows("true,false", "in the room");
	await clickInSidebar(page, page.locator(SEE_ALL));
	await on("#/rooms", ROOMS, "All rooms");
	await clickInSidebar(page, page.locator(SCHEDULED_LINK));
	await on("#/scheduled", SCHEDULED, "Scheduled");
	await arrows("true,false", "on Scheduled, Forward is grey");
	await back.click();
	await on("#/rooms", ROOMS, "the first Back lands on All rooms");
	await arrows("true,true", "in the middle");
	await back.click();
	await on(room, ROOM, "the second Back lands in the room");
	await forward.click();
	await on("#/rooms", ROOMS, "the first Forward lands on All rooms");
	await forward.click();
	await on("#/scheduled", SCHEDULED, "the second Forward lands on Scheduled");
	await arrows("true,false", "at the end, Forward is grey");
}

/** On a Mac whose keyboard has no [ and ] the page names the keys that move there, and answers to them. */
async function checkOtherKeyboards(browser: Browser): Promise<void> {
	for (const [letters, listed] of [["öäü", "⌘Ö,⌘Ä"], ["ñç", ""]] as const) {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: MAC_APP });
		await context.addInitScript(`Object.defineProperty(navigator, "keyboard", { value: { getLayoutMap: async () => new Map([..."${letters}"].map((letter, at) => ["Key" + at, letter])) } });`);
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await page.locator(SCHEDULED_LINK).click();
		await atHash(page, "#/scheduled", "Scheduled");
		await page.keyboard.press("Meta+/");
		const list = page.getByRole("dialog", { name: "Shortcuts" });
		await list.getByText("New room").first().waitFor({ timeout: 10_000 });
		const row = await list.locator("tr").filter({ hasText: "Back, Forward" }).locator("kbd").allTextContents();
		assert(row.join() === listed, `with the letters ${letters} the list names "${listed}", got ${JSON.stringify(row)}`);
		await page.keyboard.press("Escape");
		await list.waitFor({ state: "detached", timeout: 10_000 });
		if (listed) {
			const press = (key: string) => page.evaluate((pressed) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: pressed, metaKey: true, bubbles: true, cancelable: true })), key);
			await press("ö");
			await atHash(page, "#/rooms", "⌘Ö moves back");
			await press("ä");
			await atHash(page, "#/scheduled", "⌘Ä moves forward");
		}
		await context.close();
	}
	console.log("  ok  a German keyboard has ⌘Ö and ⌘Ä, and one without keys for the two has none listed");
}

/** The mac app: its keys, in the moves a person makes. */
async function checkMacApp(browser: Browser, agentId: string): Promise<void> {
	const page = await openApp(browser, MAC_APP);
	const controls = arrowControls(page, agentId, true);
	const { room, back, forward, card, arrows, on } = controls;
	await walkRoomAllRoomsScheduled(controls, page);
	console.log("  ok  ⌘[ and ⌘] go room to All rooms to Scheduled and back, Forward with nowhere to go at its end");

	// The keys make the same moves, Back grey at the first entry.
	for (const [hash, shown] of [["#/rooms", ROOMS], [room, ROOM], ["#/rooms", ROOMS]] as const) {
		await page.keyboard.press("Meta+[");
		await on(hash, shown, "⌘[ moves back");
	}
	await arrows("false,true", "at the first entry, Back has nowhere to go");
	await page.keyboard.press("Meta+[");
	await notMoved(page, "#/rooms", "⌘[ at the first entry");
	for (const [hash, shown] of [[room, ROOM], ["#/rooms", ROOMS], ["#/scheduled", SCHEDULED]] as const) {
		await page.keyboard.press("Meta+]");
		await on(hash, shown, "⌘] moves forward");
	}
	await page.keyboard.press("Alt+ArrowLeft");
	await notMoved(page, "#/scheduled", "the Windows keys on the mac app");
	console.log("  ok  ⌘[ and ⌘] go on to the first entry and the last");

	// Nothing moves behind a dialog or during text composition; the same key moves once they are gone.
	await page.keyboard.press("Meta+,");
	const settings = page.locator('.settings-dialog[aria-modal="true"], [aria-modal="true"]:has(.settings-dialog)').first();
	await settings.waitFor({ timeout: 10_000 });
	await page.keyboard.press("Meta+[");
	await notMoved(page, "#/scheduled", "⌘[ with Settings open");
	await page.keyboard.press("Escape");
	await settings.waitFor({ state: "detached", timeout: 10_000 });
	const composedKey = (composing: boolean) => page.evaluate((isComposing) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "[", metaKey: true, isComposing, bubbles: true, cancelable: true })), composing);
	await composedKey(true);
	await notMoved(page, "#/scheduled", "⌘[ during text composition");
	await composedKey(false);
	await on("#/rooms", ROOMS, "⌘[ once composition is over");
	await page.keyboard.press("Meta+/");
	const keys = page.getByRole("dialog", { name: "Shortcuts" });
	await keys.waitFor({ timeout: 10_000 });
	const row = await keys.locator("tr").filter({ hasText: "Back, Forward" }).locator("kbd").allTextContents();
	assert(row.join() === "⌘[,⌘]", `the keys list names the mac keys, got ${JSON.stringify(row)}`);
	await page.keyboard.press("Meta+]");
	await notMoved(page, "#/rooms", "⌘] with the keys list open");
	await page.keyboard.press("Escape");
	await keys.waitFor({ state: "detached", timeout: 10_000 });
	console.log("  ok  the keys do nothing behind Settings or the keys list, or during text composition, and the keys are listed");

	// At rest, a history move out of All rooms sends no order (arranging is a touch screen's: checkArrangeKept).
	const orderSaves: unknown[] = [];
	page.on("request", (request) => {
		if (request.method() === "PUT" && request.url().endsWith("/api/settings/room-order")) orderSaves.push(request.postData());
	});
	await back.click();
	await on(room, ROOM, "at rest, Back just goes");
	assert(orderSaves.length === 0, "at rest, leaving sends nothing");
	console.log("  ok  at rest, Back out of All rooms sends no order");

	// A slow Forward into a room, then Back: All rooms stays, on a fresh conversation and on a waiting one.
	await back.click();
	await on("#/rooms", ROOMS, "All rooms again");
	const roomStatus = () => page.evaluate(async (id) => (await (await fetch(`/api/persistent-agents/${encodeURIComponent(id)}/status`)).json()) as { runtime: { state: string; activeThreadId: string | null } }, agentId);
	const threadSave = /\/api\/persistent-agents\/[^/]+\/threads\/[^/]+$/;
	const slowForward = async (label: string) => {
		let held: Route | undefined;
		await page.route(threadSave, (route) => {
			if (route.request().method() === "PUT" && !held) held = route;
			else void route.continue();
		});
		await forward.click();
		await waitUntil(() => !!held, `${label}: the room's opening reaches the server`);
		await back.click();
		await atHash(page, "#/rooms", `${label}: Back is on All rooms`);
		await held!.continue();
		await page.unroute(threadSave);
		await notMoved(page, "#/rooms", `${label}: the slow opening finishing`);
		assert(await page.locator(ROOMS).isVisible() && await page.locator(".workbench").count() === 0, `${label}: All rooms stays on screen`);
		await arrows("false,true", `${label}: back on the first entry`);
	};
	// A move that made a request and was overtaken before it answered: the room is not taken up.
	const overtakenAfter = async (label: string, held: (request: Request) => boolean) => {
		let waiting: Route | undefined;
		const opened: string[] = [];
		await page.route(threadSave, (route) => {
			if (route.request().method() === "PUT" && route.request().postData()?.includes('"state":"active"')) opened.push(route.request().url());
			void route.fallback();
		});
		await page.route(/\/api\/persistent-agents\//, (route) => {
			if (!waiting && held(route.request())) waiting = route;
			else void route.fallback();
		});
		await forward.click();
		await waitUntil(() => !!waiting, `${label}: the request reaches the server`);
		await back.click();
		await atHash(page, "#/rooms", `${label}: Back is on All rooms`);
		await waiting!.continue();
		await notMoved(page, "#/rooms", `${label}: its answer arriving`);
		await page.unrouteAll();
		assert(opened.length === 0, `${label}: the room is not taken up, got ${opened.join()}`);
		assert(await page.locator(ROOMS).isVisible(), `${label}: All rooms stays on screen`);
	};
	let deletes = 0;
	const countDelete = (request: Request) => { if (request.method() === "DELETE" && threadSave.test(request.url())) deletes += 1; };
	page.on("request", countDelete);
	await slowForward("a fresh conversation");
	await waitUntil(async () => !!(await roomStatus()).runtime.activeThreadId, "the conversation the overtaken opening made waits in the room");
	await notMoved(page, "#/rooms", "the overtaken opening let go");
	page.off("request", countDelete);
	assert(deletes === 0, `nothing deletes what an overtaken opening made, got ${deletes}`);
	await forward.click();
	await on(room, ROOM, "Forward, now not overtaken, opens the room");
	await back.click();
	await on("#/rooms", ROOMS, "All rooms again");
	await waitUntil(async () => (await roomStatus()).runtime.state === "idle", "leaving the empty conversation discards it");
	console.log("  ok  an overtaken opening deletes nothing, and a normal leave discards the empty conversation it left");

	// An empty conversation a save prepared is retired on the way in: a Back during that leaves the room alone.
	await page.evaluate(async (id) => {
		const res = await fetch(`/api/persistent-agents/${encodeURIComponent(id)}/threads/postcp_overtaken`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "standby", origin: "checkpoint", model: { provider: "fake-gpt", model: "gpt-fake", label: "GPT Fake" }, items: [] }) });
		if (!res.ok) throw new Error(`seeding the prepared conversation: ${res.status}`);
	}, agentId);
	await page.reload();
	await page.locator(ROOMS).waitFor({ timeout: 15_000 });
	await arrows("false,true", "the prepared conversation seeded");
	await overtakenAfter("retiring a prepared conversation", (request) => request.url().endsWith("/runtime/discard-empty-prepared-boundary"));
	await waitUntil(async () => (await roomStatus()).runtime.state === "idle", "the prepared conversation is retired");
	console.log("  ok  a Back while a prepared conversation is retired opens nothing");

	// The server took the opening, but its answer comes late: a Forward after the Back takes that conversation up, and the late answer leaves it alone.
	let lateAnswer: (() => Promise<void>) | undefined;
	let saves = 0;
	await page.route(threadSave, async (route) => {
		if (route.request().method() === "PUT") saves += 1;
		if (route.request().method() === "PUT" && !lateAnswer) {
			const response = await route.fetch();
			lateAnswer = () => route.fulfill({ response });
		} else await route.continue();
	});
	await forward.click();
	await waitUntil(() => !!lateAnswer, "the opening reaches the server");
	await back.click();
	await on("#/rooms", ROOMS, "Back while its answer is late");
	// The room was left before it opened: the page saves nothing more of it (the debounce is half a second).
	const quietUntil = Date.now() + 1500;
	while (Date.now() < quietUntil && saves < 2) await new Promise((resolve) => setTimeout(resolve, 100));
	assert(saves === 1, `the overtaken opening was saved ${saves} times, after the Back too`);
	await forward.click();
	await on(room, ROOM, "Forward takes the conversation up");
	const takenUp = (await roomStatus()).runtime.activeThreadId;
	await lateAnswer!();
	await page.unroute(threadSave);
	await notMoved(page, room, "the late answer");
	assert(await page.locator(ROOM).isVisible() && (await roomStatus()).runtime.activeThreadId === takenUp && takenUp, `the late answer leaves the room and its conversation, got ${JSON.stringify((await roomStatus()).runtime)}, had ${takenUp}`);
	console.log("  ok  a late answer to an overtaken opening leaves the conversation a later Forward took up");
	await back.click();
	await on("#/rooms", ROOMS, "All rooms again");
	await page.evaluate(async (id) => {
		const res = await fetch(`/api/persistent-agents/${encodeURIComponent(id)}/threads/waiting-conversation`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "standby", origin: "home", model: { provider: "fake-gpt", model: "gpt-fake", label: "GPT Fake" }, items: [{ kind: "user", id: "u1", text: "Plan the launch." }, { kind: "assistant", id: "a1", text: "Noted." }] }) });
		if (!res.ok) throw new Error(`seeding the conversation: ${res.status}`);
	}, agentId);
	await page.reload();
	await card.getByRole("link").waitFor({ timeout: 15_000 });
	await slowForward("a waiting conversation");
	await overtakenAfter("reading a waiting conversation", (request) => request.method() === "GET" && threadSave.test(request.url()));
	await forward.click();
	await on(room, ROOM, "Forward, now not overtaken, opens the waiting conversation");
	await page.getByText("Plan the launch.").first().waitFor({ timeout: 10_000 });
	console.log("  ok  a slow Forward into a room followed by Back ends on All rooms, and the next Forward opens the room");

	// An overtaken opening that fails stays quiet: the screen the person went on to keeps them.
	await back.click();
	await on("#/rooms", ROOMS, "All rooms again");
	let failing: Route | undefined;
	await page.route(threadSave, (route) => {
		if (route.request().method() === "PUT" && !failing) failing = route;
		else void route.continue();
	});
	await forward.click();
	await waitUntil(() => !!failing, "the opening reaches the server");
	await back.click();
	await on("#/rooms", ROOMS, "Back while the opening waits");
	await page.locator(SCHEDULED_LINK).click();
	await on("#/scheduled", SCHEDULED, "Scheduled, while the opening still waits");
	await failing!.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "synthetic failure" }) });
	await page.unroute(threadSave);
	await notMoved(page, "#/scheduled", "the overtaken opening failing");
	await page.locator(SCHEDULED).first().waitFor({ timeout: 5_000 });
	console.log("  ok  an overtaken opening that fails leaves the screen the person went on to");
	await back.click();
	await on("#/rooms", ROOMS, "All rooms again");
	await page.reload();
	await card.getByRole("link").waitFor({ timeout: 15_000 });
	await card.getByRole("link").click();
	await on(room, ROOM, "the room again");

	// Leaving a room slowly for Scheduled, then Back again: the later move wins, so All rooms stays when the leave finishes.
	await back.click();
	await on("#/rooms", ROOMS, "All rooms again");
	await page.locator(SCHEDULED_LINK).click();
	await on("#/scheduled", SCHEDULED, "Scheduled");
	await page.evaluate((address) => { window.location.hash = address; }, room);
	await on(room, ROOM, "the room's address followed from Scheduled");
	let heldLeave: Route | undefined;
	await page.route(threadSave, (route) => {
		if (!heldLeave && route.request().postData()?.includes('"state":"standby"')) heldLeave = route;
		else void route.continue();
	});
	await back.click();
	await waitUntil(() => !!heldLeave, "the room's leave reaches the server");
	await back.click();
	await atHash(page, "#/rooms", "the later Back's address");
	await heldLeave!.continue();
	await page.unroute(threadSave);
	await on("#/rooms", ROOMS, "the later Back lands on All rooms once the leave is done");
	await notMoved(page, "#/rooms", "the slow leave finishing");
	assert(await page.locator(ROOMS).isVisible(), "the slow leave does not take the screen to Scheduled");
	console.log("  ok  a slow leave for Scheduled followed by Back ends on All rooms");

	// Leaving a room slowly, then Back into it: the later move wins here too, and the room is open again.
	await forward.click();
	await on("#/scheduled", SCHEDULED, "Scheduled");
	await forward.click();
	await on(room, ROOM, "the room again");
	await page.locator(".sidebar-home-btn").click();
	await on("#/rooms", ROOMS, "All rooms, a new entry after the room");
	await back.click();
	await on(room, ROOM, "Back into the room");
	let heldReturn: Route | undefined;
	await page.route(threadSave, (route) => {
		if (!heldReturn && route.request().postData()?.includes('"state":"standby"')) heldReturn = route;
		else void route.continue();
	});
	await forward.click();
	await waitUntil(() => !!heldReturn, "the room's leave reaches the server");
	await back.click();
	await atHash(page, room, "Back while the leave waits");
	await heldReturn!.continue();
	await page.unroute(threadSave);
	await on(room, ROOM, "the room opens again once the leave is done");
	await page.getByText("Plan the launch.").first().waitFor({ timeout: 10_000 });
	await notMoved(page, room, "after the slow leave");
	await arrows("true,true", "the entry after the room is kept");
	await forward.click();
	await on("#/rooms", ROOMS, "Forward to the entry after the room");
	await back.click();
	await on(room, ROOM, "Back into the room again");
	console.log("  ok  a slow leave followed by Back into the same room ends in the room, every entry kept");

	// A screen the person goes to while a move passes All rooms is the later move: it gets an entry of its own, and the move stops.
	let heldPassing: Route | undefined;
	const passingLists: Route[] = [];
	let holdingPassing = true;
	await page.route(threadSave, (route) => {
		if (!heldPassing && route.request().postData()?.includes('"state":"standby"')) heldPassing = route;
		else void route.continue();
	});
	await forward.click();
	await waitUntil(() => !!heldPassing, "the room's leave reaches the server");
	await back.click();
	await atHash(page, room, "Back while the leave waits");
	await page.route(/\/api\/persistent-agents(\?.*)?$/, (route) => {
		if (holdingPassing && route.request().method() === "GET") passingLists.push(route);
		else void route.continue();
	});
	await heldPassing!.continue();
	await waitUntil(() => passingLists.length > 0, "the move back reads the room list");
	// The leave has ended: the room's frame stands where All rooms was, its name at the top and the room's own box not yet there.
	await waitUntil(async () => (await page.locator(".topbar .title").allInnerTexts()).join() === "History Room" && (await page.locator(".room-frame").count()) === 1 && (await page.locator(".workbench:not(.room-frame) textarea").count()) === 0, "the room's frame shows while the move reads the list");
	assert(await page.locator(ROOMS).count() === 0, "All rooms is not on screen on the way back into the room");
	await page.locator(SCHEDULED_LINK).click();
	await atHash(page, "#/scheduled", "Scheduled's address, with the move still reading the list");
	holdingPassing = false;
	for (const list of passingLists) await list.continue();
	await page.unrouteAll();
	await notMoved(page, "#/scheduled", "the move's late room list");
	assert(await page.locator(SCHEDULED).first().isVisible(), "Scheduled stays on screen");
	await back.click();
	await on(room, ROOM, "Back to the room the person was going to");
	await page.getByText("Plan the launch.").first().waitFor({ timeout: 10_000 });
	await arrows("true,true", "Scheduled's entry follows the room's");
	await forward.click();
	await on("#/scheduled", SCHEDULED, "Forward to Scheduled");
	await back.click();
	await on(room, ROOM, "Back to the room again");
	console.log("  ok  a screen the person goes to while a move passes All rooms has its own entry, and the move stops");

	// An older read settling says nothing of a newer move still reading: the newer move opens the room, every entry kept.
	await page.locator(".sidebar-home-btn").click();
	await on("#/rooms", ROOMS, "All rooms before the room");
	await card.getByRole("link").click();
	await on(room, ROOM, "the room");
	await page.locator(".sidebar-home-btn").click();
	await on("#/rooms", ROOMS, "All rooms after the room");
	await page.locator(SCHEDULED_LINK).click();
	await on("#/scheduled", SCHEDULED, "Scheduled after that");
	await back.click();
	await on("#/rooms", ROOMS, "Back to All rooms");
	await back.click();
	await on(room, ROOM, "Back to the room");
	await back.click();
	await on("#/rooms", ROOMS, "Back to All rooms before the room");
	await notMoved(page, "#/rooms", "All rooms settled");
	const heldReads: Route[] = [];
	let holdingReads = true;
	await page.route(threadSave, (route) => {
		if (holdingReads && route.request().method() === "GET") heldReads.push(route);
		else void route.continue();
	});
	await forward.click();
	await waitUntil(() => heldReads.length === 1, "the first Forward reads the conversation");
	await back.click();
	await atHash(page, "#/rooms", "Back while it reads");
	await forward.click();
	await waitUntil(() => heldReads.length === 2, "the next Forward reads it too");
	await heldReads[0].continue();
	await notMoved(page, room, "the older read settling");
	holdingReads = false;
	for (const read of heldReads.slice(1)) await read.continue();
	await page.unrouteAll();
	await on(room, ROOM, "the newer Forward opens the room");
	await page.getByText("Plan the launch.").first().waitFor({ timeout: 10_000 });
	await arrows("true,true", "the entries after the room are kept");
	await forward.click();
	await on("#/rooms", ROOMS, "Forward to the All rooms after the room");
	await forward.click();
	await on("#/scheduled", SCHEDULED, "Forward to Scheduled, the last entry");
	await back.click();
	await on("#/rooms", ROOMS, "Back to All rooms");
	await back.click();
	await on(room, ROOM, "Back to the room");
	console.log("  ok  an older read settling leaves a newer Forward to open the room, every entry kept");

	// Two quick Backs out of a room run one leave: the room is closed once.
	await page.locator(".sidebar-home-btn").click();
	await on("#/rooms", ROOMS, "All rooms");
	await page.locator(SCHEDULED_LINK).click();
	await on("#/scheduled", SCHEDULED, "Scheduled");
	await page.evaluate(() => { window.location.hash = "#/rooms"; });
	await on("#/rooms", ROOMS, "All rooms by its address");
	await page.locator(".persistent-agent-card").filter({ hasText: "Other Room" }).getByRole("link").click();
	await waitUntil(async () => (await shownHash(page)).startsWith("#/room/other"), "the empty room opens");
	await page.locator(ROOM).waitFor({ timeout: 15_000 });
	const leaves: string[] = [];
	page.on("response", (response) => { if (response.request().method() === "DELETE" && threadSave.test(response.url())) leaves.push(String(response.status())); });
	await page.evaluate(() => { window.history.back(); window.history.back(); });
	await on("#/scheduled", SCHEDULED, "two quick Backs land two entries back");
	await waitUntil(() => leaves.length > 0, "the empty conversation is discarded");
	await notMoved(page, "#/scheduled", "after the two Backs");
	assert(leaves.join() === "200", `one leave, which worked, got ${leaves.join()}`);
	console.log("  ok  two quick Backs out of an empty room run one leave");

	// A move overtaken while it reads the room list after a leave never opens its room over the one the person went on to.
	await page.evaluate((address) => { window.location.hash = address; }, room);
	await on(room, ROOM, "the room with a conversation");
	await page.locator(".sidebar-home-btn").click();
	await on("#/rooms", ROOMS, "All rooms");
	await page.locator(".persistent-agent-card").filter({ hasText: "Other Room" }).getByRole("link").click();
	await waitUntil(async () => (await shownHash(page)).startsWith("#/room/other"), "the empty room opens");
	await page.locator(ROOM).waitFor({ timeout: 15_000 });
	const other = await shownHash(page);
	await page.locator(".sidebar-home-btn").click();
	await on("#/rooms", ROOMS, "All rooms after the empty room");
	const saved = page.waitForResponse((response) => response.request().method() === "PUT" && threadSave.test(response.url()));
	await back.click();
	await on(other, ROOM, "Back into the empty room");
	// The room shows a moment before its conversation is there: left within that moment, it has nothing to discard.
	await saved;
	let heldDiscard: Route | undefined;
	const heldLists: Route[] = [];
	let holdingLists = true;
	await page.route(threadSave, (route) => {
		if (!heldDiscard && route.request().method() === "DELETE") heldDiscard = route;
		else void route.continue();
	});
	await forward.click();
	await waitUntil(() => !!heldDiscard, "the empty room's leave reaches the server");
	await back.click();
	await atHash(page, other, "Back while the leave waits");
	await page.route(/\/api\/persistent-agents(\?.*)?$/, (route) => {
		if (holdingLists && route.request().method() === "GET") heldLists.push(route);
		else void route.continue();
	});
	await heldDiscard!.continue();
	await waitUntil(() => heldLists.length > 0, "the returning move reads the room list");
	await back.click();
	await on("#/rooms", ROOMS, "on through All rooms");
	await back.click();
	await on(room, ROOM, "on to the room with a conversation");
	await page.getByText("Plan the launch.").first().waitFor({ timeout: 10_000 });
	holdingLists = false;
	for (const list of heldLists) await list.continue();
	await page.unrouteAll();
	await notMoved(page, room, "the late room list");
	assert(await page.getByText("Plan the launch.").first().isVisible(), "the late room list leaves the room's conversation on screen");
	console.log("  ok  a late room list from an overtaken move leaves the room the person went on to");
	await page.context().close();
}

/** On to All rooms the moment a room opened: the opening has ended and the page hasn't drawn that yet. The address stays at All rooms, never put back to the room on the way. */
async function checkMoveAsRoomOpens(browser: Browser, agentId: string): Promise<void> {
	const page = await openApp(browser, MAC_APP);
	const { card, on } = arrowControls(page, agentId, true);
	for (let round = 0; round < 3; round += 1) {
		await page.evaluate(([shown, list]) => {
			const moved = window as unknown as { went: boolean; putBack: number };
			moved.went = false;
			moved.putBack = 0;
			window.history.go = (by) => { moved.putBack += 1; History.prototype.go.call(window.history, by); };
			const seen = new MutationObserver(async () => {
				if (!document.querySelector(shown)) return;
				seen.disconnect();
				// After what the opening still does in this same turn, before the page draws again.
				for (let turn = 0; turn < 200; turn += 1) await null;
				moved.went = true;
				window.location.hash = list;
			});
			seen.observe(document.body, { attributes: true, childList: true, subtree: true });
		}, [ROOM, "#/rooms"] as const);
		await card.getByRole("link").click();
		await waitUntil(() => page.evaluate(() => (window as unknown as { went: boolean }).went), "the room opens, and the person goes on at once");
		await on("#/rooms", ROOMS, "All rooms, where the person went as the room opened");
		const putBack = await page.evaluate(() => (window as unknown as { putBack: number }).putBack);
		assert(putBack === 0, `the move is not taken for one the room refused: the address was put back ${putBack} times`);
	}
	console.log("  ok  a move made the moment a room opened goes through, its address never put back to the room");
	await page.context().close();
}

async function checkReturnAsRoomCloses(browser: Browser, agentId: string): Promise<void> {
	const page = await openApp(browser, MAC_APP);
	const { room, card, on } = arrowControls(page, agentId, true);
	await card.getByRole("link").click();
	await on(room, ROOM, "the room opens");
	await page.getByText("Plan the launch.").first().waitFor({ timeout: 10_000 });
	await page.evaluate(([row, shown]) => {
		const seen = window as unknown as { leaves: number; returns: number };
		seen.leaves = 0;
		seen.returns = 0;
		const send = window.fetch;
		window.fetch = async (...asked) => {
			const answer = await send(...asked);
			if (asked[1]?.method !== "PUT" || !String(asked[1].body).includes('"state":"standby"')) return answer;
			seen.leaves += 1;
			const read = answer.json.bind(answer);
			answer.json = () => read().then((body) => {
				void Array.from({ length: 200 }).reduce<Promise<void>>((turn) => turn.then(() => {}), Promise.resolve()).then(() => {
					if (!document.querySelector(shown)) return;
					seen.returns += 1;
					document.querySelector<HTMLElement>(row)!.click();
				});
				return body;
			});
			return answer;
		};
	}, [`.rooms-sidebar a[href="${room}"]`, ROOM] as const);
	for (let round = 1; round <= 3; round += 1) {
		await page.locator(SEE_ALL).click();
		await waitUntil(() => page.evaluate((times) => (window as unknown as { returns: number }).returns === times, round), "the leave ends, and the person goes back before the page draws it");
		await notMoved(page, room, "the return as the room closed");
		await on(room, ROOM, "the room is open again");
		await page.getByText("Plan the launch.").first().waitFor({ timeout: 10_000 });
		const leaves = await page.evaluate(() => (window as unknown as { leaves: number }).leaves);
		assert(leaves === round, `each leave is saved once, got ${leaves} saves for ${round}`);
	}
	console.log("  ok  a return into a room the moment its leave ended opens it again");
	await page.context().close();
}

/** All rooms' arrangement, on a touch screen (where the sort menu has Arrange…): kept on a history move, Back or Forward, and nothing is asked. */
async function checkArrangeKept(browser: Browser): Promise<void> {
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: MAC_APP, hasTouch: true })).newPage();
	await openAppHome(page, baseUrl);
	const { back, forward } = arrowControls(page, "", true);
	const on = async (hash: string, shown: string, label: string) => {
		await atHash(page, hash, label);
		await page.locator(shown).first().waitFor({ timeout: 15_000 });
	};
	const boxes: string[] = [];
	page.on("dialog", (dialog) => { boxes.push(dialog.message()); void dialog.dismiss(); });
	const orderSaves: { mode: string; customOrder?: string[] }[] = [];
	page.on("request", (request) => {
		if (request.method() === "PUT" && request.url().endsWith("/api/settings/room-order")) orderSaves.push(JSON.parse(request.postData() ?? "{}"));
	});
	const slotIds = () => page.locator("[data-arrange-slot]").evaluateAll((slots) => slots.map((slot) => (slot as HTMLElement).dataset.arrangeSlot ?? ""));
	const names = () => page.locator(".room-rows .persistent-agent-card h2").allTextContents();
	// Entries All rooms, Scheduled, All rooms: Back from the last, then Forward from the first, each leaves while arranging.
	await page.locator(SCHEDULED_LINK).click();
	await on("#/scheduled", SCHEDULED, "Scheduled");
	await page.locator(SEE_ALL).click();
	await on("#/rooms", ROOMS, "All rooms, a second entry");
	for (const [move, name, returning] of [[back, "Back", forward], [forward, "Forward", back]] as const) {
		if (name === "Forward") {
			await back.click();
			await on("#/scheduled", SCHEDULED, "Scheduled");
			await back.click();
			await on("#/rooms", ROOMS, "the first entry");
		}
		await page.locator(".room-sort-btn").first().click();
		await page.getByRole("menuitem", { name: "Arrange…", exact: true }).click();
		await page.locator(".room-arrange-done").waitFor({ timeout: 10_000 });
		const before = (await slotIds()).join();
		await page.locator("[data-arrange-slot]").first().focus();
		await page.keyboard.press("ArrowRight");
		await waitUntil(async () => (await slotIds()).join() !== before, "the arrangement moved");
		const arranged = { ids: await slotIds(), shown: await names() };
		const sent = orderSaves.length;
		await move.click();
		await on("#/scheduled", SCHEDULED, `${name} leaves All rooms while arranging`);
		await waitUntil(() => orderSaves.length === sent + 1, `${name} keeps the order: one request`);
		assert(orderSaves.at(-1)?.mode === "custom" && orderSaves.at(-1)?.customOrder?.join() === arranged.ids.join(), `${name} sends the whole order, got ${JSON.stringify(orderSaves.at(-1))}`);
		await returning.click();
		await on("#/rooms", ROOMS, `back on All rooms after ${name}`);
		await waitUntil(async () => (await names()).join() === arranged.shown.join(), `after ${name}, All rooms shows the order kept`);
		assert(await page.locator(".room-arrange-done").count() === 0, `after ${name}, arranging is over`);
	}
	assert(boxes.length === 0, `a history move while arranging asks nothing, got ${JSON.stringify(boxes)}`);
	await page.context().close();
	console.log("  ok  All rooms' arrangement is kept on a history move, Back or Forward, and nothing is asked");
}

/** The Windows app: its keys, also in a narrow window. */
async function checkWindowsApp(browser: Browser, agentId: string): Promise<void> {
	const narrow = await openApp(browser, WINDOWS_APP, { width: 700, height: 900 });
	await walkRoomAllRoomsScheduled(arrowControls(narrow, agentId), narrow).catch((caught: Error) => { throw new Error(`in a narrow window: ${caught.message}`); });
	await narrow.context().close();
	console.log("  ok  Alt+Left and Alt+Right go room to All rooms to Scheduled and back in a narrow window");
	const page = await openApp(browser, WINDOWS_APP);
	await page.locator(SCHEDULED_LINK).click();
	await atHash(page, "#/scheduled", "Scheduled");
	await page.keyboard.press("Alt+ArrowLeft");
	await atHash(page, "#/rooms", "Alt+Left moves back");
	await page.keyboard.press("Alt+ArrowRight");
	await atHash(page, "#/scheduled", "Alt+Right moves forward");
	await page.keyboard.press("Meta+[");
	await notMoved(page, "#/scheduled", "the mac keys on the Windows app");
	await page.keyboard.press("Control+Alt+ArrowLeft");
	await notMoved(page, "#/scheduled", "AltGr with an arrow");
	await page.keyboard.press("Control+,");
	await page.locator('[aria-modal="true"]').first().waitFor({ timeout: 10_000 });
	await page.keyboard.press("Alt+ArrowLeft");
	await notMoved(page, "#/scheduled", "Alt+Left with Settings open");
	await page.keyboard.press("Escape");
	await page.locator('[aria-modal="true"]').first().waitFor({ state: "detached", timeout: 10_000 });
	await page.keyboard.press("Control+/");
	const row = await page.getByRole("dialog", { name: "Shortcuts" }).locator("tr").filter({ hasText: "Back, Forward" }).locator("kbd").allTextContents();
	assert(row.join() === "Alt+Left,Alt+Right", `the keys list names the Windows keys, got ${JSON.stringify(row)}`);
	await page.context().close();
	console.log("  ok  the Windows app has the keys");
}

try {
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: { "fake-gpt": { name: "Fake GPT", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } },
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-gpt": { type: "api_key", key: "synthetic-gpt" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" },
	] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-gpt" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: "History Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	// A second room, so All rooms can be arranged.
	agents.createPersistentAgentFromScaffoldInput({ displayName: "Other Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	roomModels.writeRoomModels(agentId, { conversation: { provider: "fake-gpt", model: "gpt-fake" } });

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	const browser = withPanelClosed(await chromium.launch());
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await ctx.newPage();
		await openAppHome(page, baseUrl);
		const card = page.locator(".persistent-agent-card").filter({ hasText: "History Room" });
		// The room's own box: its frame, which shows from the press, has one too.
		const composer = page.locator(".workbench:not(.room-frame) textarea").first();
		const hash = () => page.evaluate(() => window.location.hash);
		const onHome = async () => (await card.count()) > 0 && (await card.isVisible());
		const inRoom = async () => (await composer.count()) > 0 && (await composer.isVisible()) && !(await onHome());

		// All rooms, then the room: the room has its own address.
		await card.waitFor({ timeout: 20000 });
		await card.getByRole("link").click();
		await waitUntil(inRoom, "the room is open");
		assert((await hash()) === `#/room/${agentId}`, `the room's address names it, got ${await hash()}`);
		console.log("  ok  a room has its own address");

		// Back to All rooms, Forward into the room again.
		await page.goBack();
		await waitUntil(onHome, "Back returns to All rooms");
		await page.goForward();
		await waitUntil(inRoom, "Forward opens the room again");
		assert((await hash()) === `#/room/${agentId}`, `Forward lands on the room's address, got ${await hash()}`);
		console.log("  ok  Back returns to All rooms, and Forward opens the room again");

		// A reload on the room's address opens the room, with no All rooms shown on the way.
		await page.addInitScript(() => {
			(window as any).__homeShown = false;
			(window as any).__openingLines = [];
			new MutationObserver(() => {
				if (document.querySelector(".persistent-agent-card")) (window as any).__homeShown = true;
				const opening = document.querySelector(".app-opening-room > p");
				if (opening) (window as any).__openingLines.push(opening.textContent ?? "");
			}).observe(document, { childList: true, subtree: true, characterData: true });
		});
		await page.reload({ waitUntil: "domcontentloaded" });
		await waitUntil(inRoom, "a reload on the room's address opens the room");
		assert(!(await page.evaluate(() => (window as any).__homeShown)), "All rooms is not shown for a moment before the room opens");
		const openingLines: string[] = await page.evaluate(() => (window as any).__openingLines);
		assert(openingLines.length > 0 && openingLines.every((line) => /^Opening (the room|.+)…$/.test(line)), `while the room opens, the page says so, never blank, got ${JSON.stringify(openingLines)}`);
		console.log("  ok  a reload on a room's address opens that room, with no All rooms on the way");

		// A room's address followed on Scheduled before the page has its first list of rooms waits for it, and Back is Scheduled.
		await page.evaluate(() => { location.hash = "#/scheduled"; });
		await waitUntil(async () => !(await inRoom()), "Scheduled is open");
		let giveList = () => {};
		const listWaits = new Promise<void>((resolve) => { giveList = resolve; });
		const roomList = /\/api\/persistent-agents(\?.*)?$/;
		await page.route(roomList, async (route) => { await listWaits; await route.continue().catch(() => {}); });
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.locator(SCHEDULED).first().waitFor();
		await page.evaluate((id) => { location.hash = `#/room/${id}`; }, agentId);
		await page.locator(".app-opening-room").waitFor();
		await page.waitForTimeout(300);
		giveList();
		await waitUntil(inRoom, "the address followed early opens its room");
		assert((await hash()) === `#/room/${agentId}`, `and names it, got ${await hash()}`);
		await page.unroute(roomList);
		await page.goBack();
		await page.locator(SCHEDULED).first().waitFor();
		assert((await hash()) === "#/scheduled", `Back is Scheduled, got ${await hash()}`);
		await page.goForward();
		await waitUntil(inRoom, "Forward is the room again");
		console.log("  ok  a room's address followed before the first list of rooms opens that room, Back is Scheduled");

		// A browser has its own Back and Forward: the app adds no key.
		const inBrowser = await hash();
		for (const key of ["Alt+ArrowLeft", "Meta+["]) {
			await page.keyboard.press(key);
			await notMoved(page, inBrowser, `${key} in a browser`);
		}
		console.log("  ok  a browser gets no keys");
		await ctx.close();

		await checkMacApp(browser, agentId);
		await checkMoveAsRoomOpens(browser, agentId);
		await checkReturnAsRoomCloses(browser, agentId);
		await checkOtherKeyboards(browser);
		await checkArrangeKept(browser);
		await checkWindowsApp(browser, agentId);
	} finally {
		await browser.close();
	}
	console.log("history-navigation-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-4000));
	throw error;
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
