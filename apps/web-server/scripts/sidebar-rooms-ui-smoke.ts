// The one sidebar, in the browser against a real spawned server on this
// computer, with a synthetic model: one of its answers asks to open a site,
// so the room waits for the person, and another is held until the smoke lets
// it go, so the room answers while the person is elsewhere.
//
// - On All rooms, Scheduled and in a room: Search and New room on
//   top, the rooms, and Scheduled, All rooms and Settings at the foot, the
//   current page marked; Usage is a page of the Settings window. Each room
//   is a link to its address in the Rooms page's order. A row opens its room as
//   the address does, Back included; Tab reaches each row, then the foot, and
//   Enter opens a row's room.
// - ⇅, on All rooms: none below two rooms. Who never chose an order keeps the one
//   on screen as their own. Arrange… only on a touch screen; a choice is one save
//   and shows in both views; a failed save's sentence shows in the menu, and
//   under ⇅ once it is closed; Escape and a click outside close it. A row or New
//   room clicked while All rooms is being arranged keeps the moves. A room
//   dragged, moved with Alt, Shift and an arrow, or with Move to the top is one
//   save of the person's own order.
// - What a room is doing, in a few words under its name, or in grey its last
//   words or what it holds: one that waits has the orange dot, a new answer the
//   blue one with the name in bold until the room is opened, also when a read of
//   the rooms answered before the opening reaches the page after it; at work a
//   ring turns on its door (still for less motion). A button over the pages says
//   it, in sight, only while the waiting room is out of view, and brings it there. From inside another room no notice says it finished;
//   the desktop app's system notification still names the room.
//   Hidden on a wide window the sidebar is a strip of doors with those dots; on
//   a phone the Show sidebar button carries the number of the other rooms that
//   wait, else a dot, its name saying which, and the way back to the rooms
//   counts the ones that wait. None of it while only the open room waits.
// - The width: 264 to begin with; the right edge, dragged or moved 16 at a time
//   by the arrow keys, stays between 220 and 420, is kept after a reload and
//   through Hide and Show sidebar, and a double click puts it back. Dragged in
//   as far as the doors it folds, dragged out it opens, and that is kept; the
//   phone's drawer has no edge. Folded, the doors stand at the top, and New room
//   and Search begin its foot.
// - New room opens Create a room; the room made opens and is listed, from a
//   room, with no entry for All rooms on the way.
//   A dialog closed before the server answers leaves the room the person went
//   on to as it was, and a dialog opened again stays open; a row
//   clicked while the room made is opening leaves that room and its draft as
//   they were.
// - An archived room is not in it. All rooms reads them when the person comes
//   there, not on a pass through it.
// - A row to a room whose model left the AI setup opens it all the same, with
//   the notice that asks for another model. A row to a room the server refuses
//   to open leaves All rooms at its own address, with Archived read again.
// - A view-only device sees the rooms, with no New room, no ⇅ and no menu on a row.
// - At phone width the sidebar is a screen of its own on All rooms and in a
//   room: the button at the top left opens it; Hide sidebar, Escape, a row and
//   a link close it. The drawer's button, ⇅ on All rooms, Search, New room,
//   the rows and the pages are a finger's size, and none takes a tap meant for
//   its neighbour.
// - In light and dark the words under a room's name read 4.5:1, and the current row,
//   a row under the pointer and the sidebar are three grounds.
//
// Every row runs and reports, so a run against an older page shows each one
// that fails.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type Page, type Request, type Route } from "playwright";
import { withoutNotOpenedYet } from "./not-opened-yet.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { menuByKeyboard } from "./smoke-mac-keys.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { closeSettings, openAppHome, openUsageFromSidebar } from "./smoke-open-app.js";
import { stateOf } from "./smoke-all-rooms.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { ROOM_ORDER_MODES, type RoomOrderMode } from "../src/room-order.js";
import { ROOM_ORDER_SAVE_FAILED_SENTENCE } from "../src/room-order-store.js";
import { NOT_NOW } from "../src/room-box/card-text.js";
import { ANSWER_READY_MARK, ANSWERING_MARK, INPUT_NEEDED_MARK, roomsWaitWords } from "../../web-ui/src/turn-running-words.js";
import { BACK_TO_ROOMS_LABEL } from "../../web-ui/src/back-to-rooms-label.js";

// The orders' names as the person reads them, written here by hand: the
// control that names them is a page component the scripts' typecheck can't load.
const ROOM_ORDER_LABELS: Record<RoomOrderMode, string> = { recent: "Last used first", "name-asc": "Name A→Z", "name-desc": "Name Z→A", custom: "My own order" };

const waitUntil = waitEvery(100, 30_000);

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("sidebar rooms ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-sidebar-rooms-ui-")));

const MODEL = { provider: "openai-compatible", model: "room-model" };
// A second model a room can be given, and that the AI setup can then lose.
const SPARE = { provider: MODEL.provider, model: "spare-model" };
// A newest message with this word makes the model ask to open a site; with the other, its answer waits until the smoke lets it go.
const ASK_WORD = "open-the-asked-site";
const HOLD_WORD = "hold-this-answer";

const FIRST = "Alder Notes";
const MADE = "Birch Plans";
const ASKS = "Cedar Asks for Sign-off";
const HELD = "Dune Drafts";
const GONE = "Elm Archive";
const LATE = "Gale Late";
const OVERTAKEN = "Hazel Overtaken";
const REOPENED = "Iris Reopened";
const PASSED = "Juniper Passed";
const CARDED = "Kestrel Carded";

const sse = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
const held: (() => void)[] = [];
const gateway = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		const parsed = JSON.parse(body || "{}");
		const messages: any[] = withoutNotOpenedYet(Array.isArray(parsed.messages) ? parsed.messages : []);
		// The person's newest message with the word (the room adds notes of its own after it), and whether the model has
		// spoken since: each is answered that way once.
		const newestWith = (word: string) => {
			const at = messages.map((message) => message?.role === "user" && JSON.stringify(message?.content ?? "").includes(word)).lastIndexOf(true);
			return at >= 0 && !messages.slice(at + 1).some((message) => message?.role === "assistant");
		};
		const asks = newestWith(ASK_WORD) && (parsed.tools ?? []).length > 0;
		// The held answer looks in the room's memory first, so its row has a step to name while its words are held.
		const steps = newestWith(HOLD_WORD) && (parsed.tools ?? []).some((tool: any) => tool?.function?.name === "memory_recall");
		const holdsAt = messages.map((message) => message?.role === "user" && JSON.stringify(message?.content ?? "").includes(HOLD_WORD)).lastIndexOf(true);
		const holds = !steps && holdsAt >= 0 && !messages.slice(holdsAt + 1).some((message) => message?.role === "assistant" && message.content);
		const base = { id: "cmpl_sidebar", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		const answer = () => {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			if (asks || steps) {
				const call = asks ? { name: "fetch_url", arguments: JSON.stringify({ url: "https://sidebar-asks.example.com/page" }) } : { name: "memory_recall", arguments: JSON.stringify({ query: "the plan" }) };
				res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_site_${Date.now()}`, type: "function", function: call }] }, finish_reason: null }] }));
				res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
			} else {
				res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Done." }, finish_reason: null }] }));
				res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 4, total_tokens: 154 } }));
			}
			res.end("data: [DONE]\n\n");
		};
		if (holds) held.push(answer);
		else answer();
	});
});

/** The AI setup's models: the room model, and the spare one while `spare`. */
function writeModels(agentDir: string, appRoot: string, gatewayPort: number, spare: boolean): void {
	const models = [{ id: MODEL.model, name: "Room Model" }, ...(spare ? [{ id: SPARE.model, name: "Spare Model" }] : [])];
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { [MODEL.provider]: { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: models.map((model) => ({ ...model, contextWindow: 200000, maxTokens: 4096 })) } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appRoot, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: MODEL.provider, label: "Synthetic Gateway", roomModels: models.map((model) => ({ modelId: model.id, label: model.name })), maintenanceModel: MODEL.model }, null, 2), { mode: 0o600 });
}

/** A home whose AI setup is the synthetic gateway. */
function prepareHome(gatewayPort: number): { home: string; agentDir: string; appRoot: string; env: Record<string, string> } {
	const home = path.join(tempRoot, "home");
	const agentDir = path.join(home, ".exxperts", "agent");
	const appRoot = path.join(home, ".exxperts", "app");
	const agentsRoot = path.join(appRoot, "personalized-agents");
	for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	writeModels(agentDir, appRoot, gatewayPort, true);
	write(path.join(agentDir, "auth.json"), { [MODEL.provider]: { type: "api_key", key: "synthetic-sidebar" } });
	write(path.join(agentDir, "settings.json"), { retry: { baseDelayMs: 1000, provider: { maxRetries: 0 } } });
	write(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
	return { home, agentDir, appRoot, env: { ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" } };
}

/** A row's outcome: null when it holds, else what went wrong. */
type RowResult = string | null;
const failures: string[] = [];
async function row(name: string, run: () => Promise<RowResult>): Promise<void> {
	let failed: RowResult;
	try {
		failed = await run();
	} catch (error) {
		failed = error instanceof Error ? error.message.split("\n")[0]! : String(error);
	}
	if (failed === null) console.log(`  ok  ${name}`);
	else {
		console.log(`  FAIL  ${name}: ${failed}`);
		failures.push(name);
	}
}
/** A step between rows: a failure is reported and the run goes on, so the rows after it still say what they find. */
async function step(name: string, run: () => Promise<unknown>): Promise<void> {
	try {
		await run();
	} catch (error) {
		console.log(`  (step "${name}" failed: ${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
	}
}

const SHORT = 8_000;
// Contrast as drawn, as a script string: the loader names functions with a helper the page lacks.
// `__sidebarContrast(element, "text")` is a word's colour on its ground; `(element, "fill", opacity)`
// is the element's fill at that opacity on its parent's ground; `(element, "ground")` is the colour
// drawn behind the element, as [r, g, b].
const CONTRAST_SCRIPT = `window.__sidebarContrast = (element, what, opacity) => {
	const rgba = (value) => { const n = (value.match(/[\\d.]+/g) || []).map(Number); const scale = value.startsWith("color(") ? 255 : 1; return [n[0] * scale, n[1] * scale, n[2] * scale, n.length > 3 ? n[3] : 1]; };
	const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
	const ground = (from) => { const layers = []; for (let e = from; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } } return layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255]); };
	const lum = (c) => { const [r, g, b] = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
	const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
	const style = getComputedStyle(element);
	if (what === "ground") return ground(element);
	if (what === "text") { const back = ground(element); return ratio(over(rgba(style.color), back), back); }
	const back = ground(element.parentElement); const fill = rgba(style.backgroundColor); fill[3] *= opacity; return ratio(over(fill, back), back);
};`;
const side = (page: Page) => page.locator("aside.rooms-sidebar");
/** Once the page shows `theme` (when given), waits for the sidebar's colour changes to end; the Answering spinner never does. */
const settle = async (page: Page, theme?: "light" | "dark") => {
	if (theme) await waitUntil(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === theme, `the page is ${theme}`, SHORT);
	// A change cut short by a newer one is cancelled and its promise refused: the newer one is then waited for in turn.
	const settled = await side(page).evaluate(async (element) => {
		for (let round = 0; round < 20; round++) {
			const running = element.getAnimations({ subtree: true }).filter((animation) => animation.effect?.getTiming().iterations !== Infinity);
			if (running.length === 0) return true;
			await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)));
		}
		return false;
	});
	if (!settled) throw new Error("the sidebar's colours never settled");
};
const rowOf = (page: Page, room: string) => side(page).locator("a.rooms-sidebar-row").filter({ has: page.locator(".rooms-sidebar-name", { hasText: new RegExp(`^${room}$`) }) });
/** The rooms' names in the sidebar, top to bottom. */
const sidebarOrder = (page: Page) => side(page).getByRole("navigation", { name: "Rooms" }).locator(".rooms-sidebar-name").allTextContents();
/** The rooms' names on the Rooms page, in its order. */
const pageOrder = (page: Page) => page.locator(".room-rows .persistent-agent-card h2").allTextContents();
/** ⇅, beside All rooms' title. Looked for on the whole page: there is one, and none in the sidebar. */
const sortButton = (page: Page) => page.getByRole("button", { name: "Order of your rooms" });
const sortMenu = (page: Page) => page.getByRole("menu", { name: "Order of your rooms" });
/** The way to a page, at the sidebar's foot. */
const pageLink = (page: Page, name: "All rooms" | "Scheduled") => name === "All rooms" ? side(page).getByRole("link", { name, exact: true }) : side(page).getByRole("button", { name, exact: true });
/** ⇅'s menu, opened from wherever the page is: All rooms, then the button. */
const openSort = async (page: Page) => {
	await pageLink(page, "All rooms").click();
	await atRooms(page);
	await sortButton(page).click();
	await sortMenu(page).waitFor({ timeout: SHORT });
};
/** The order ⇅'s open menu ticks. */
const tickedOrder = async (page: Page) => (await sortMenu(page).getByRole("menuitemradio", { checked: true }).allInnerTexts()).map((text) => text.replace("✓", "").trim()).join(" and ");
/** The words a row is drawn with under its room's name: null where it has none. */
async function markOf(page: Page, room: string): Promise<string | null> {
	const words = await rowOf(page, room).locator(".rooms-sidebar-line").evaluateAll((lines) => lines.map((line) => (line as HTMLElement).dataset.words ?? ""));
	return words.length ? words.join(" | ") : null;
}
/** The same words where they are only the grey ones of a room that wants nothing (its last words, or what it holds): null where the row has a tone or a sign. */
const quietOf = async (page: Page, room: string) => (await rowOf(page, room).locator(".rooms-sidebar-line:is(.is-waits, .is-news, .is-bad)").count()) || (await signOf(page, room)) ? null : markOf(page, room);
/** What a row's door shows: "waits", "news", "works", or null for a shut one. */
const signOf = (page: Page, room: string) => rowOf(page, room).locator(".room-mark > svg").getAttribute("data-says");
const WAITS = "Waits for you", LOOKS = "Looking in its memory";
/** The rooms whose rows say that they wait for the person. */
const waitingRooms = (page: Page) => side(page).locator("a.is-asking .rooms-sidebar-name").allTextContents();
const cardOf = (page: Page, room: string) => page.locator(".persistent-agent-card").filter({ has: page.getByRole("heading", { name: room, exact: true }) });
const atRooms = (page: Page) => page.getByRole("heading", { name: "All rooms", exact: true }).waitFor({ timeout: SHORT });
/** The room's own screen: its address, and its own box, not the box of the room before it nor the box its frame draws
 *  while it still opens (RoomFrame in in-room-chat.tsx). */
const inRoom = async (page: Page, room: string, id: string | undefined) => {
	await waitUntil(() => location(page) === `#/room/${id}`, `the address is ${room}'s`, SHORT);
	await page.locator(".workbench:not(.room-frame) .topbar .room-name-button").filter({ hasText: room }).waitFor({ timeout: SHORT });
};
const arranging = (page: Page) => page.locator(".room-arrange-done").waitFor({ timeout: SHORT });
const collapsed = (page: Page) => page.evaluate(() => document.documentElement.classList.contains("sidebar-collapsed"));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** A failed step's own first line with what the page showed, so a failure names its cause: row() keeps only one line. */
const showing = (error: unknown, shown: unknown) => new Error(`${String(error instanceof Error ? error.message : error).split("\n")[0]}; the page showed ${JSON.stringify(shown)}`);
/** What Create a room shows: its error line, the two names typed, and whether Create room is greyed. Named functions can't go in: the loader names them with a helper the page lacks. */
const createRoomScene = (page: Page) => page.evaluate(() => {
	const dialog = document.querySelector('[role="dialog"][aria-label="Create room"]');
	if (!dialog) return { dialog: "closed" };
	const fields = [...dialog.querySelectorAll(".create-room-field")];
	const [roomName, yourName] = ["Room name", "Your name"].map((label) => fields.find((element) => element.querySelector("strong")?.textContent === label)?.querySelector("input")?.value ?? null);
	const create = dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
	return { error: dialog.querySelector(".create-room-message.error")?.textContent ?? null, roomName, yourName, create: create ? `${create.textContent}${create.disabled ? " (greyed)" : ""}` : null };
});

const servers: ChildProcessWithoutNullStreams[] = [];
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	const { home, agentDir, appRoot, env } = prepareHome(gatewayPort);
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	const child = startSmokeServer({ env: smokeHomeEnv(home, { ...env, PORT: String(port) }) as NodeJS.ProcessEnv });
	servers.push(child);
	child.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	child.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const api = async (pathname: string, init?: { method: string; body?: unknown }) => {
		const response = await authedFetch(`${baseUrl}${pathname}`, init ? { method: init.method, headers: { "content-type": "application/json" }, body: JSON.stringify(init.body ?? {}) } : {});
		return { status: response.status, body: (await response.json().catch(() => null)) as any };
	};
	const ids: Record<string, string> = {};
	const makeRoom = async (displayName: string) => {
		const created = await api("/api/persistent-agents", { method: "POST", body: { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" } });
		const id = String(created.body?.agent?.id ?? "");
		if (created.status !== 201 || !id) throw new Error(`${displayName} was not made: ${created.status}`);
		const picked = await api(`/api/persistent-agents/${id}/models`, { method: "PUT", body: { conversation: MODEL } });
		if (picked.status !== 200) throw new Error(`${displayName} did not take the model: ${picked.status}`);
		ids[displayName] = id;
	};
	const savedMode = async () => (await api("/api/settings/room-order")).body?.order as { mode: RoomOrderMode; customOrder: string[] } | undefined;
	await makeRoom(FIRST);

	const browser: Browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		const saves: { mode: string; customOrder?: string[] }[] = [];
		page.on("request", (request) => {
			if (request.method() === "PUT" && new URL(request.url()).pathname === "/api/settings/room-order") saves.push(JSON.parse(request.postData() ?? "{}"));
		});
		await openAppHome(page, baseUrl);

		// --- One room: no ⇅; New room makes the second.
		await row("with one room, the sidebar lists it in its list named Rooms, and All rooms has no ⇅", async () => {
			await rowOf(page, FIRST).waitFor({ timeout: SHORT });
			// The page draws its card once it has the order, and would draw ⇅ with it.
			await cardOf(page, FIRST).waitFor({ timeout: SHORT });
			const listed = await sidebarOrder(page), sort = await sortButton(page).count();
			return same(listed, [FIRST]) && sort === 0 ? null : `Rooms lists ${JSON.stringify(listed)}, ${sort} ⇅ buttons`;
		});
		await row("New room opens Create a room; the room made opens and is listed, its row the current one", async () => {
			await side(page).getByRole("button", { name: "New room", exact: true }).click();
			const dialog = page.getByRole("dialog", { name: "Create room" });
			await dialog.waitFor({ timeout: SHORT });
			await dialog.getByRole("textbox", { name: "Room name" }).fill(MADE);
			await dialog.getByRole("button", { name: "Create room", exact: true }).click();
			await page.locator(`textarea[placeholder*="${MADE}"]`).waitFor({ timeout: SHORT });
			await rowOf(page, MADE).waitFor({ timeout: SHORT });
			const made = (await api("/api/persistent-agents")).body?.find?.((room: any) => room.displayName === MADE);
			if (!made) return "the server has no such room";
			ids[MADE] = made.id;
			const current = await rowOf(page, MADE).getAttribute("aria-current");
			return location(page) === `#/room/${made.id}` && current === "page" ? null : `the address is ${location(page)}, the row's aria-current ${current}`;
		});

		// --- More rooms, one archived; the page reads them again on its way back to All rooms.
		await makeRoom(ASKS);
		await makeRoom(HELD);
		await makeRoom(GONE);
		const archived = await api(`/api/persistent-agents/${ids[GONE]}/archive`, { method: "POST", body: { confirmation: `DELETE ${ids[GONE]}` } });
		if (archived.status !== 200) throw new Error(`${GONE} was not archived: ${archived.status}`);
		await step("back to All rooms", async () => {
			await page.evaluate(() => window.dispatchEvent(new Event("focus")));
			await pageLink(page, "All rooms").click();
			await atRooms(page);
			// The rooms keep their places while the pointer is over them: rooms that arrive then stand last until it leaves.
			await page.mouse.move(800, 5);
		});
		const ROOMS = [FIRST, MADE, ASKS, HELD];
		const AZ = [...ROOMS].sort((a, b) => a.localeCompare(b));
		// None was used yet: the newest is first.
		const NEWEST = [...ROOMS].reverse();

		await row("on All rooms: New room, ⇅ beside the title, each room a link to its address in the page's order with the newest first, All rooms marked", async () => {
			// The page draws its cards only once its own read of the order is back, which can come after the sidebar lists the rooms.
			await waitUntil(async () => (await sidebarOrder(page)).length === ROOMS.length && (await pageOrder(page)).length === ROOMS.length, "the sidebar and the page list the four rooms", SHORT).catch(() => undefined);
			const names = await sidebarOrder(page);
			if (!same(names, await pageOrder(page)) || !same(names, NEWEST)) return `the sidebar reads ${JSON.stringify(names)}, the page ${JSON.stringify(await pageOrder(page))}`;
			for (const room of ROOMS) {
				const href = await rowOf(page, room).getAttribute("href");
				if (href !== `#/room/${ids[room]}`) return `${room}'s row goes to ${href}`;
			}
			if ((await side(page).getByRole("button", { name: "New room", exact: true }).count()) !== 1) return "no New room";
			const sorts = await sortButton(page).count(), besideTitle = await page.locator(".landing-hero-actions").getByRole("button", { name: "Order of your rooms" }).count();
			if (sorts !== 1 || besideTitle !== 1) return `${sorts} ⇅ buttons, ${besideTitle} beside the title`;
			const pages = await side(page).locator(".side-line").allInnerTexts();
			if (!same(pages.map((text) => text.trim()), ["All rooms", "Scheduled", "Settings"])) return `the pages read ${JSON.stringify(pages)}`;
			return (await pageLink(page, "All rooms").getAttribute("aria-current")) === "page" ? null : "All rooms is not marked";
		});
		await row("a right click on a door opens the menu of its room's row", async () => {
			const menu = page.getByRole("menu", { name: `More for ${NEWEST[1]}` });
			await page.locator(".home-page .room-row").filter({ hasText: NEWEST[1] }).locator(".door-link").click({ button: "right" });
			await menu.getByRole("menuitem", { name: "Room settings" }).waitFor({ timeout: SHORT });
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "detached", timeout: SHORT });
			return null;
		});
		await row("Scheduled shows the sidebar with the rooms, its own line marked, and Usage opens inside the Settings window over it", async () => {
			for (const name of ["Scheduled"] as const) {
				await pageLink(page, name).click();
				await waitUntil(async () => (await pageLink(page, name).getAttribute("aria-current")) === "page", `${name} is marked`, SHORT).catch(() => undefined);
				if ((await pageLink(page, name).getAttribute("aria-current")) !== "page") return `${name} is not marked`;
				if (!same(await sidebarOrder(page), NEWEST)) return `on ${name} the sidebar reads ${JSON.stringify(await sidebarOrder(page))}`;
			}
			await openUsageFromSidebar(page);
			await page.locator(".settings-overlay").getByRole("heading", { name: "Usage", exact: true }).first().waitFor({ timeout: SHORT });
			if (!same(await sidebarOrder(page), NEWEST)) return `on Usage the sidebar reads ${JSON.stringify(await sidebarOrder(page))}`;
			if (location(page) !== "#/scheduled") return `under Usage the address is ${location(page)}`;
			await closeSettings(page);
			await pageLink(page, "All rooms").click();
			await atRooms(page);
			return null;
		});
		await row("a row opens its room at its address, its row current, no page marked; Back returns to All rooms", async () => {
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			if (location(page) !== `#/room/${ids[FIRST]}`) return `the address is ${location(page)}`;
			if ((await rowOf(page, FIRST).getAttribute("aria-current")) !== "page") return "its row is not current";
			const marked = await side(page).locator('.side-line[aria-current="page"]').count();
			if (marked !== 0) return `${marked} pages marked in a room`;
			await page.goBack();
			await atRooms(page);
			return null;
		});
		await row("Tab goes from New room to each row in order and then to All rooms, Scheduled and Settings, and Enter opens the focused row's room", async () => {
			await side(page).getByRole("button", { name: "New room", exact: true }).focus();
			const reached: string[] = [];
			const expected = [...NEWEST.map((room) => `#/room/${ids[room]}`), "#/rooms", "Scheduled", "Settings"];
			for (let i = 0; i < expected.length; i++) {
				await page.keyboard.press("Tab");
				reached.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("href") ?? (document.activeElement as HTMLElement | null)?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? ""));
			}
			if (!same(reached, expected)) return `Tab reached ${JSON.stringify(reached)}`;
			// Back to the last row, the first room's.
			for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+Tab");
			await page.keyboard.press("Enter");
			await inRoom(page, FIRST, ids[FIRST]);
			return location(page) === `#/room/${ids[FIRST]}` ? null : `Enter opened ${location(page)}`;
		});

		// --- ⇅, on All rooms.
		await row("who never chose an order has the one they saw, kept as their own: ⇅ ticks it, and shows no Arrange… with a mouse", async () => {
			await openSort(page);
			const orders = await sortMenu(page).getByRole("menuitemradio").allTextContents();
			const ticked = await tickedOrder(page);
			const arrange = await sortMenu(page).getByRole("menuitem", { name: "Arrange…" }).count();
			const words = orders.map((text) => text.replace("✓", "").trim()), kept = await savedMode();
			if (kept?.mode !== "custom" || !same(kept.customOrder.slice(-2), [ids[MADE], ids[FIRST]])) return `the server keeps ${JSON.stringify(kept)}`;
			return same([...words].sort(), ROOM_ORDER_MODES.map((mode) => ROOM_ORDER_LABELS[mode]).sort()) && ticked === ROOM_ORDER_LABELS.custom && arrange === 0 ? null : `the menu reads ${JSON.stringify({ orders, ticked, arrange })}`;
		});
		await row("Escape closes the menu and gives ⇅ the focus; a click outside closes it", async () => {
			await page.keyboard.press("Escape");
			await sortMenu(page).waitFor({ state: "detached", timeout: SHORT });
			const focused = await sortButton(page).evaluate((button) => button === document.activeElement);
			if (!focused) return "⇅ does not have the focus";
			await sortButton(page).click();
			await sortMenu(page).waitFor({ timeout: SHORT });
			// The page's title, where there is nothing to press.
			await page.getByRole("heading", { name: "All rooms", exact: true }).click();
			await sortMenu(page).waitFor({ state: "detached", timeout: SHORT });
			return null;
		});
		await row("Name A→Z is one save, and All rooms and the sidebar show it, in a room too", async () => {
			const before = saves.length;
			await openSort(page);
			await sortMenu(page).getByRole("menuitemradio", { name: ROOM_ORDER_LABELS["name-asc"] }).click();
			await waitUntil(async () => same(await sidebarOrder(page), AZ), "the sidebar reads A to Z", SHORT).catch(() => undefined);
			if (!same(await sidebarOrder(page), AZ)) return `the sidebar reads ${JSON.stringify(await sidebarOrder(page))}`;
			if (!same(saves.slice(before), [{ mode: "name-asc" }])) return `the saves were ${JSON.stringify(saves.slice(before))}`;
			if ((await savedMode())?.mode !== "name-asc") return "the server keeps another order";
			await waitUntil(async () => same(await pageOrder(page), AZ), "All rooms reads A to Z", SHORT).catch(() => undefined);
			if (!same(await pageOrder(page), AZ)) return `All rooms reads ${JSON.stringify(await pageOrder(page))}`;
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			return same(await sidebarOrder(page), AZ) ? null : `in a room the sidebar reads ${JSON.stringify(await sidebarOrder(page))}`;
		});
		await row("a failed save shows the server's sentence in the menu, and under ⇅ once it is closed, and the order stays", async () => {
			await page.route("**/api/settings/room-order", (route) => route.request().method() === "PUT" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: ROOM_ORDER_SAVE_FAILED_SENTENCE }) }) : route.fallback());
			try {
				await openSort(page);
				await sortMenu(page).getByRole("menuitemradio", { name: ROOM_ORDER_LABELS.recent }).click();
				const alert = sortMenu(page).getByRole("alert");
				await alert.waitFor({ timeout: SHORT });
				const said = (await alert.innerText()).trim();
				const ticked = await tickedOrder(page);
				if (said !== ROOM_ORDER_SAVE_FAILED_SENTENCE || ticked !== ROOM_ORDER_LABELS["name-asc"]) return `the menu says ${JSON.stringify(said)}, ticked ${ticked}`;
				await page.keyboard.press("Escape");
				await sortMenu(page).waitFor({ state: "detached", timeout: SHORT });
				const after = (await page.locator(".landing-hero-actions").getByRole("alert").allInnerTexts()).map((text) => text.trim());
				const orders = [await pageOrder(page), await sidebarOrder(page)];
				return same(after, [ROOM_ORDER_SAVE_FAILED_SENTENCE]) && same(orders, [AZ, AZ]) ? null : `closed, ⇅ says ${JSON.stringify(after)}, the page and the sidebar read ${JSON.stringify(orders)}`;
			} finally {
				await page.unroute("**/api/settings/room-order");
				await page.keyboard.press("Escape");
			}
		});
		await row("My own order, chosen in ⇅, brings back the order from before A→Z with one save", async () => {
			const before = saves.length;
			await openSort(page);
			await sortMenu(page).getByRole("menuitemradio", { name: ROOM_ORDER_LABELS.custom }).click();
			await waitUntil(async () => same(await sidebarOrder(page), NEWEST), "the sidebar reads the own order", SHORT).catch(() => undefined);
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			const sent = saves.slice(before);
			return same(await sidebarOrder(page), NEWEST) && sent.length === 1 && sent[0]!.mode === "custom" ? null : `the sidebar reads ${JSON.stringify(await sidebarOrder(page))}, the saves were ${JSON.stringify(sent)}`;
		});
		// Arrange… is in the sort menu on a touch screen only (a mouse drags a door): the rows that arrange again
		// run in a page of their own on a wide touch screen, with what it saves.
		const touchContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: true });
		const tp = await touchContext.newPage();
		const tsaves: { mode: string; customOrder?: string[] }[] = [];
		tp.on("request", (request) => {
			if (request.method() === "PUT" && new URL(request.url()).pathname === "/api/settings/room-order") tsaves.push(JSON.parse(request.postData() ?? "{}"));
		});
		await openAppHome(tp, baseUrl);
		const arrangeAgain = async () => {
			await pageLink(tp, "All rooms").click();
			await atRooms(tp);
			await tp.locator(".landing-hero-actions .room-sort-btn").click();
			await tp.getByRole("menuitem", { name: "Arrange…", exact: true }).click();
		};
		await row("All rooms being arranged, a row clicked keeps the move with one save", async () => {
			await arrangeAgain();
			await arranging(tp);
			const before = tsaves.length, shown = await pageOrder(tp);
			await tp.locator("[data-arrange-slot]").filter({ has: tp.locator("h2", { hasText: shown[0]! }) }).focus();
			await tp.keyboard.press("ArrowRight");
			const moved = [shown[1]!, shown[0]!, ...shown.slice(2)];
			await waitUntil(async () => same(await pageOrder(tp), moved), "the move shows", SHORT);
			await rowOf(tp, FIRST).click();
			await inRoom(tp, FIRST, ids[FIRST]);
			await waitUntil(() => tsaves.length > before, "the arrangement is saved", SHORT).catch(() => undefined);
			const sent = tsaves.slice(before);
			if (sent.length !== 1 || sent[0]!.mode !== "custom" || !same(sent[0]!.customOrder, moved.map((room) => ids[room]))) return `the saves were ${JSON.stringify(sent)}`;
			await waitUntil(async () => same(await sidebarOrder(tp), moved), "the sidebar shows the move", SHORT).catch(() => undefined);
			return same(await sidebarOrder(tp), moved) ? null : `the sidebar reads ${JSON.stringify(await sidebarOrder(tp))}`;
		});
		await row("All rooms being arranged, New room clicked keeps the move, with Create a room open", async () => {
			const before = tsaves.length;
			await arrangeAgain();
			await arranging(tp);
			const shown = await pageOrder(tp);
			await tp.locator("[data-arrange-slot]").filter({ has: tp.locator("h2", { hasText: shown[0]! }) }).focus();
			await tp.keyboard.press("ArrowRight");
			const moved = [shown[1]!, shown[0]!, ...shown.slice(2)];
			await waitUntil(async () => same(await pageOrder(tp), moved), "the move shows", SHORT);
			await side(tp).getByRole("button", { name: "New room", exact: true }).click();
			const dialog = tp.getByRole("dialog", { name: "Create room" });
			await dialog.waitFor({ timeout: SHORT });
			await waitUntil(() => tsaves.length > before, "the arrangement is saved", SHORT).catch(() => undefined);
			const sent = tsaves.slice(before);
			await tp.keyboard.press("Escape");
			await dialog.waitFor({ state: "detached", timeout: SHORT });
			if (sent.length !== 1 || !same(sent[0]!.customOrder, moved.map((room) => ids[room]))) return `the saves were ${JSON.stringify(sent)}`;
			await waitUntil(async () => (await tp.locator(".room-arrange-done").count()) === 0, "arranging ends", SHORT).catch(() => undefined);
			return (await tp.locator(".room-arrange-done").count()) === 0 ? null : "arranging is still open";
		});

		/** Null when one save put the sidebar's rooms in the order `moved`, which it shows. */
		const movedInSidebar = async (before: number, moved: string[]): Promise<RowResult> => {
			await waitUntil(() => saves.length > before, "the move is saved", SHORT).catch(() => undefined);
			const sent = saves.slice(before);
			if (sent.length !== 1 || sent[0]!.mode !== "custom" || !same(sent[0]!.customOrder, moved.map((room) => ids[room]))) return `the saves were ${JSON.stringify(sent)}`;
			await waitUntil(async () => same((await savedMode())?.customOrder, moved.map((room) => ids[room])), "the server keeps the move", SHORT).catch(() => undefined);
			await waitUntil(async () => same(await sidebarOrder(page), moved), "the sidebar shows the move", SHORT).catch(() => undefined);
			return same(await sidebarOrder(page), moved) ? null : `the sidebar reads ${JSON.stringify(await sidebarOrder(page))}`;
		};
		await step("the page reads the order the touch screen saved", async () => {
			await page.reload();
			await rowOf(page, FIRST).waitFor({ timeout: SHORT });
			const kept = (await savedMode())!.customOrder;
			await waitUntil(async () => same((await sidebarOrder(page)).map((room) => ids[room]), kept.filter((id) => id !== ids[GONE])), "the sidebar shows it", SHORT);
		});
		await row("a room dragged under another in the sidebar is one save, and ⇅ ticks My own order", async () => {
			const shown = await sidebarOrder(page);
			const before = saves.length;
			const from = (await rowOf(page, shown[0]!).boundingBox())!;
			const to = (await rowOf(page, shown[1]!).boundingBox())!;
			await page.mouse.move(from.x + 40, from.y + from.height / 2);
			await page.mouse.down();
			await page.mouse.move(to.x + 40, to.y + to.height / 2 + 4, { steps: 6 });
			await page.mouse.move(to.x + 40, to.y + to.height - 3, { steps: 3 });
			await waitUntil(async () => (await sidebarOrder(page))[1] === shown[0], "the room moves under the pointer", SHORT).catch(() => undefined);
			await page.mouse.up();
			const wrong = await movedInSidebar(before, [shown[1]!, shown[0]!, ...shown.slice(2)]);
			if (wrong) return wrong;
			await openSort(page);
			const ticked = await tickedOrder(page);
			await page.keyboard.press("Escape");
			return ticked === ROOM_ORDER_LABELS.custom ? null : `⇅ ticks ${ticked}`;
		});
		await row("Alt, Shift and an arrow on a room's row move it with one save, and the row keeps the focus", async () => {
			const shown = await sidebarOrder(page);
			const before = saves.length;
			await rowOf(page, shown[0]!).focus();
			await page.keyboard.press("Alt+Shift+ArrowDown");
			const wrong = await movedInSidebar(before, [shown[1]!, shown[0]!, ...shown.slice(2)]);
			if (wrong) return wrong;
			return (await rowOf(page, shown[0]!).evaluate((link) => link === document.activeElement)) ? null : "the focus left the row";
		});

		// --- The marks: one room waits for the person, another answers while the person is elsewhere.
		// The rooms open by their address here, as a row opens them, so what follows does not lean on the rows.
		// The pointer leaves the sidebar first: the rooms keep their places while it rests there.
		const openByAddress = async (target: Page, room: string) => {
			await target.mouse.move(800, 5);
			await target.evaluate((hash) => { window.location.hash = hash; }, `#/room/${ids[room]}`);
		};
		await step("the room that asks", async () => {
			await openByAddress(page, ASKS);
			await inRoom(page, ASKS, ids[ASKS]);
			await page.locator("textarea").first().fill(`Please read the page. ${ASK_WORD}`);
			await sendFromBox(page);
			await page.locator(".ask-panel").waitFor({ timeout: 20_000 });
		});
		/** What the button that shows the hidden sidebar is seen to carry: the number of rooms that wait, or a dot. Nothing beside the strip, whose doors have their own. */
		const toggleDots = async (target: Page) => {
			const button = target.getByRole("button", { name: "Show sidebar" });
			return [...(await button.locator(".sidebar-waiting").filter({ visible: true }).allInnerTexts()), ...(await button.locator(".room-dot").filter({ visible: true }).evaluateAll((dots) => dots.map(() => "a dot")))].join(" and ") || "nothing";
		};
		/** The same button as a screen reader names it: what a named button holds is not read out. */
		const toggleName = async (target: Page) => (await target.getByRole("button", { name: "Show sidebar" }).getAttribute("aria-label")) ?? "";
		/** What the hidden sidebar's button shows, and at phone width the way back to the rooms, by its name: it counts the other rooms that wait. */
		const toggleBoth = async (target: Page) => {
			const seen: { wide?: string; phone?: string } = {};
			await side(target).getByRole("button", { name: "Hide sidebar" }).click();
			try {
				await waitUntil(() => collapsed(target), "the sidebar hides", SHORT);
				seen.wide = `${await toggleDots(target)}, named ${JSON.stringify(await toggleName(target))}`;
			} finally {
				await target.getByRole("button", { name: "Show sidebar" }).click();
				await waitUntil(async () => !(await collapsed(target)), "the sidebar shows again", SHORT).catch(() => undefined);
			}
			await target.setViewportSize({ width: 390, height: 844 });
			try {
				await waitUntil(() => collapsed(target), "the drawer is closed", SHORT);
				// In a room the way back, on All rooms the drawer's own button.
				await target.locator(".topbar-home-btn").or(target.getByRole("button", { name: "Show sidebar" }).filter({ visible: true })).first().waitFor({ timeout: SHORT });
				seen.phone = (await target.locator(".topbar-home-btn").count()) ? (await target.locator(".topbar-home-btn").getAttribute("aria-label")) ?? "" : `${await toggleDots(target)}, named ${JSON.stringify(await toggleName(target))}`;
			} finally {
				await target.setViewportSize({ width: 1440, height: 900 });
				await waitUntil(async () => !(await collapsed(target)), "the sidebar is back", SHORT).catch(() => undefined);
			}
			return seen;
		};
		await row("the open room's own row says that it waits for the person, and stays in its place", async () => {
			if ((await rowOf(page, ASKS).getAttribute("aria-current", { timeout: SHORT })) !== "page") return "the open room has no current row";
			const mark = await markOf(page, ASKS);
			const onTop = await waitingRooms(page);
			return mark === WAITS && same(onTop, [ASKS]) ? null : `it shows ${mark}, on top ${JSON.stringify(onTop)}`;
		});
		await row("while only the open room waits, its question is on screen: the Show sidebar button carries no number and no words of one, and a phone's way back no count", async () => {
			const seen = await toggleBoth(page);
			const want = `nothing, named ${JSON.stringify("Show sidebar")}`;
			return seen.wide === want && seen.phone === BACK_TO_ROOMS_LABEL ? null : `the button reads ${JSON.stringify(seen)}`;
		});
		await step("the room whose answer waits", async () => {
			await openByAddress(page, HELD);
			await inRoom(page, HELD, ids[HELD]);
			await page.locator("textarea").first().fill(`Write it out. ${HOLD_WORD}`);
			await sendFromBox(page);
			await page.locator(".composer-box .stop-btn").waitFor({ timeout: SHORT });
			await waitUntil(() => held.length > 0, "the answer reaches the model", SHORT);
			await openByAddress(page, FIRST);
			await inRoom(page, FIRST, ids[FIRST]);
		});
		await row("elsewhere: the waiting room says so in its row with its sign, the one at work names its step with its own, and nothing is said of the open one and one nobody wrote in", async () => {
			await waitUntil(async () => (await waitingRooms(page)).length === 1 && (await markOf(page, HELD)) === LOOKS, "the two rows say so", 20_000).catch(() => undefined);
			const marks = { asks: await markOf(page, ASKS), held: await markOf(page, HELD), open: await markOf(page, FIRST), other: await markOf(page, MADE), signs: [await signOf(page, ASKS), await signOf(page, HELD), await signOf(page, MADE)] };
			const onTop = await waitingRooms(page), below = await sidebarOrder(page);
			return same(marks, { asks: WAITS, held: LOOKS, open: null, other: null, signs: ["waits", "works", null] }) && same(onTop, [ASKS]) && below.includes(ASKS) ? null : `the rows read ${JSON.stringify(marks)}, on top ${JSON.stringify(onTop)}, below ${JSON.stringify(below)}`;
		});
		await row("the open room's row stays in the list's view when the list gets shorter, unless the person scrolled it away", async () => {
			const inView = () => side(page).locator(".rooms-sidebar-scroll").evaluate((list) => {
				const at = list.querySelector("a[aria-current=page]")!.getBoundingClientRect(), view = list.getBoundingClientRect();
				return at.top >= view.top - 1 && at.bottom <= view.bottom + 1;
			});
			if (!(await inView())) return "the row needs the open room in view";
			try {
				await page.setViewportSize({ width: 1440, height: 260 });
				if (!(await waitUntil(inView, "the open room's row is in view", SHORT).then(() => true, () => false))) return "it slipped out of view";
				const away = await side(page).locator(".rooms-sidebar-scroll").evaluate((list) => { list.scrollTop = list.scrollTop > (list.scrollHeight - list.clientHeight) / 2 ? 0 : list.scrollHeight; return list.scrollTop; });
				await page.setViewportSize({ width: 1440, height: 250 });
				await settle(page);
				const now = await side(page).locator(".rooms-sidebar-scroll").evaluate((list) => list.scrollTop);
				return Math.abs(now - away) <= 10 ? null : `scrolled to ${away} by the person, the list went to ${now}`;
			} finally {
				await page.setViewportSize({ width: 1440, height: 900 });
			}
		});
		await row("a room opened from under the list's edge stands clear of the fade there", async () => {
			const names = await sidebarOrder(page);
			try {
				await page.setViewportSize({ width: 1440, height: 300 });
				for (const name of [names[0]!, names.at(-1)!, names[0]!]) {
					await side(page).locator(".rooms-sidebar-scroll").evaluate((list, top) => { list.scrollTop = top ? 0 : list.scrollHeight; }, name !== names[0]);
					await openByAddress(page, name);
					await inRoom(page, name, ids[name]);
					await settle(page);
					const at = await side(page).locator(".rooms-sidebar-scroll").evaluate((list) => {
						const row = list.querySelector("a[aria-current=page]")!.getBoundingClientRect(), view = list.getBoundingClientRect();
						return { above: list.hasAttribute("data-above") ? Math.round(row.top - view.top) : 28, below: list.hasAttribute("data-below") ? Math.round(view.bottom - row.bottom) : 28 };
					});
					if (at.above < 27 || at.below < 27) return `${name} stands ${JSON.stringify(at)} from the list's edges`;
				}
				return null;
			} finally {
				await page.setViewportSize({ width: 1440, height: 900 });
				await openByAddress(page, FIRST);
				await inRoom(page, FIRST, ids[FIRST]);
			}
		});
		await row("a button says that a room waits only while that room is out of the list's view, and a press brings it there", async () => {
			const more = side(page).getByRole("button", { name: roomsWaitWords(1), exact: true });
			await settle(page);
			if (await more.count()) return "it shows while the room is in view";
			const at = (await sidebarOrder(page)).indexOf(ASKS), last = (await sidebarOrder(page)).length - 1;
			try {
				// So low a window that the list shows few rows: scrolled to its other end, the waiting one is out of it.
				await page.setViewportSize({ width: 1440, height: 160 });
				await side(page).locator(".rooms-sidebar-scroll").evaluate((list, top) => { list.scrollTop = top ? 0 : list.scrollHeight; }, at > last / 2);
				await waitUntil(async () => (await more.count()) === 1, "the button shows", SHORT);
				// Drawn is not yet seen: nothing lies over it or cuts it off.
				const seen = await more.evaluate((button) => { const box = button.getBoundingClientRect(); return box.width > 0 && button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)); });
				if (!seen) return "it is not to be seen";
				await more.click();
				await waitUntil(async () => (await more.count()) === 0, "a press brings the room into view", SHORT);
			} finally {
				await page.setViewportSize({ width: 1440, height: 900 });
			}
			return null;
		});
		await row("the finder's list says in words that the room waits, before what it asks, and that the other works", async () => {
			await page.keyboard.press("ControlOrMeta+k");
			try {
				const found = async (room: string) => (await page.locator(".finder-row").filter({ has: page.locator(".finder-title", { hasText: room }) }).locator(".finder-under").allInnerTexts()).join(" | ");
				const seen = { asks: await found(ASKS), held: await found(HELD) };
				return seen.asks.startsWith(`${INPUT_NEEDED_MARK} · `) && seen.asks.includes("sidebar-asks.example.com") && seen.held === `${ANSWERING_MARK} · Looking in its memory` ? null : `it reads ${JSON.stringify(seen)}`;
			} finally {
				await page.keyboard.press("Escape");
			}
		});
		await row("a light runs round the door of a room at work, held still for a person who asks for less motion", async () => {
			const light = rowOf(page, HELD).locator(".door-run"), moving = await light.evaluate((each) => each.getAnimations().map((run) => run.playState).join());
			let still: boolean;
			try {
				await page.emulateMedia({ reducedMotion: "reduce" });
				still = !await light.isVisible();
			} finally {
				await page.emulateMedia({ reducedMotion: null });
			}
			return moving === "running" && still ? null : `it is drawn ${JSON.stringify({ moving, still })}`;
		});
		await row("hidden on a wide window, the sidebar is a strip of the rooms' doors: the waiting one and the one at work with their signs, each named, with what it does, in its hint", async () => {
			await side(page).getByRole("button", { name: "Hide sidebar" }).click();
			try {
				await waitUntil(() => collapsed(page), "the sidebar hides", SHORT);
				await waitUntil(async () => ((await side(page).boundingBox())?.width ?? 0) < 60, "the strip shows", SHORT);
				const names = await sidebarOrder(page), signs = [await signOf(page, ASKS), await signOf(page, HELD)];
				const hints = [await rowOf(page, ASKS).getAttribute("title"), await rowOf(page, HELD).getAttribute("title"), await rowOf(page, MADE).getAttribute("title")];
				const seen = await rowOf(page, ASKS).locator(".room-mark").isVisible();
				return seen && names.length === ROOMS.length && same(signs, ["waits", "works"]) && same(hints, [`${ASKS}, ${WAITS}`, `${HELD}, ${LOOKS}`, MADE]) ? null : `it holds ${JSON.stringify({ seen, names, signs, hints })}`;
			} finally {
				await page.getByRole("button", { name: "Show sidebar" }).click();
				await waitUntil(async () => !(await collapsed(page)), "the sidebar shows again", SHORT).catch(() => undefined);
			}
		});
		await row("the waiting room's words, and the grey ones of the one at work, read 4.5:1, light and dark", async () => {
			await page.evaluate(CONTRAST_SCRIPT);
			const wrong: string[] = [];
			try {
				for (const colorScheme of ["light", "dark"] as const) {
					await page.emulateMedia({ colorScheme });
					await settle(page, colorScheme);
					const reads: number[] = [];
					for (const room of [ASKS, HELD]) reads.push(await rowOf(page, room).locator(".rooms-sidebar-line").evaluate((element) => (window as any).__sidebarContrast(element, "text") as number));
					if (Math.min(...reads) < 4.5) wrong.push(`${colorScheme}: the words ${reads.map((one) => one.toFixed(2)).join(", ")}:1`);
				}
			} finally {
				await page.emulateMedia({ colorScheme: null });
			}
			return wrong.length ? wrong.join("; ") : null;
		});
		await row("hidden, the Show sidebar button says that another room waits, the strip's door showing it, and a phone's way back counts it", async () => {
			const seen = await toggleBoth(page);
			const right = (said?: string) => said === `nothing, named ${JSON.stringify(`Show sidebar. ${roomsWaitWords(1)}`)}`;
			return right(seen.wide) && seen.phone === `${BACK_TO_ROOMS_LABEL}. Another room waits for you` ? null : `the button reads ${JSON.stringify(seen)}`;
		});
		await row("the sidebar, a row under the pointer and the current row are three grounds, light and dark", async () => {
			await page.evaluate(CONTRAST_SCRIPT);
			const current = side(page).locator("a.rooms-sidebar-row.is-current");
			const other = rowOf(page, MADE);
			const wrong: string[] = [];
			try {
				for (const colorScheme of ["light", "dark"] as const) {
					await page.emulateMedia({ colorScheme });
					await page.mouse.move(800, 5);
					await settle(page, colorScheme);
					const sidebar = await other.evaluate((element) => (window as any).__sidebarContrast(element.parentElement, "ground") as number[]);
					const currentFill = await current.evaluate((element) => (window as any).__sidebarContrast(element, "ground") as number[]);
					await other.hover();
					await settle(page);
					const hoverFill = await other.evaluate((element) => (window as any).__sidebarContrast(element, "ground") as number[]);
					const apart = (a: number[], b: number[]) => a.reduce((sum, channel, at) => sum + Math.abs(channel - b[at]!), 0) >= 9;
					if (!apart(sidebar, currentFill) || !apart(sidebar, hoverFill) || !apart(currentFill, hoverFill)) wrong.push(`${colorScheme}: sidebar ${sidebar.map(Math.round)}, current ${currentFill.map(Math.round)}, under the pointer ${hoverFill.map(Math.round)}`);
				}
			} finally {
				await page.emulateMedia({ colorScheme: null });
				await page.mouse.move(800, 5);
			}
			return wrong.length ? wrong.join("; ") : null;
		});
		// The desktop app's system notifications, recorded as a window in the background raises them, until the row on
		// the landing has read them.
		await page.evaluate(`(() => {
			window.__notified = [];
			window.__hasFocus = document.hasFocus;
			window.Notification = class { static permission = "granted"; onclick = null; constructor(title, options) { window.__notified.push({ title, ...options }); } };
			document.hasFocus = () => false;
			document.documentElement.classList.add("desktop-app");
		})()`);
		const landed = waitUntil(async () => (await api("/api/persistent-agents")).body?.find?.((room: any) => room.id === ids[HELD])?.activeThread?.inFlight === false, "the held answer has landed", 30_000).then(() => null, (error: Error) => error.message);
		for (const answer of held.splice(0)) answer();
		/** A row's name weight, and what its door shows. */
		const unseenLook = (room: string) => rowOf(page, room).evaluate((element) => ({ weight: Number(getComputedStyle(element.querySelector(".rooms-sidebar-name")!).fontWeight), door: element.querySelector(".room-mark > svg")!.getAttribute("data-says") }));
		await row("once the answer lands unseen, its row says New answer, readable at 4.5:1 in light and dark, with its door ajar and the room's name in bold", async () => {
			await waitUntil(async () => (await markOf(page, HELD)) === ANSWER_READY_MARK, "the row says New answer", 30_000).catch(() => undefined);
			const mark = await markOf(page, HELD);
			if (mark !== ANSWER_READY_MARK) return `the row reads ${mark}`;
			const look = await unseenLook(HELD);
			const plain = (await unseenLook(MADE)).weight;
			await page.evaluate(CONTRAST_SCRIPT);
			const words = rowOf(page, HELD).locator(".rooms-sidebar-line");
			const faint: string[] = [];
			try {
				for (const colorScheme of ["light", "dark"] as const) {
					await page.emulateMedia({ colorScheme });
					await settle(page, colorScheme);
					const reads = await words.evaluate((element) => (window as any).__sidebarContrast(element, "text") as number);
					if (reads < 4.5) faint.push(`${colorScheme}: ${reads.toFixed(2)}:1`);
				}
			} finally {
				await page.emulateMedia({ colorScheme: null });
			}
			if (faint.length) return `it reads ${faint.join("; ")}`;
			return look.door === "news" && look.weight >= 600 && plain < 600 ? null : `the row is drawn ${JSON.stringify(look)}, a plain row's name weighs ${plain}`;
		});
		await row("inside another room no notice says it finished, and the one system notification names the room, without a sound", async () => {
			try {
				const notices = await page.locator(".room-toast").allInnerTexts();
				const notified = await page.evaluate(() => (window as any).__notified as { title: string; silent?: boolean }[]);
				const said = notices.filter((notice) => notice.includes(HELD)), its = notified.filter(({ title }) => title.startsWith(HELD));
				return said.length === 0 && its.length === 1 && its[0]!.silent === true ? null : `the notices read ${JSON.stringify(notices)}, the system notified ${JSON.stringify(notified)}`;
			} finally {
				await page.evaluate(() => {
					document.hasFocus = (window as any).__hasFocus;
					document.documentElement.classList.remove("desktop-app");
				});
			}
		});
		await row("and its card on All rooms says New answer", async () => {
			const late = await landed;
			if (late) return late;
			await page.evaluate(() => { window.location.hash = "#/rooms"; });
			await atRooms(page);
			// The card's own words: what this row pins is the word itself.
			await waitUntil(async () => (await stateOf(cardOf(page, HELD))).includes(ANSWER_READY_MARK), "the card is marked", 20_000).catch(() => undefined);
			const badges = await stateOf(cardOf(page, HELD));
			return badges.includes(ANSWER_READY_MARK) ? null : `the card reads ${JSON.stringify(badges)}`;
		});
		await row("while one room waits and another's answer is ready, the Show sidebar button says that a room waits", async () => {
			const seen = await toggleBoth(page);
			const named = `named ${JSON.stringify(`Show sidebar. ${roomsWaitWords(1)}`)}`;
			return seen.wide === `nothing, ${named}` && seen.phone === `1, ${named}` ? null : `the button reads ${JSON.stringify(seen)}`;
		});
		await step("answer the waiting room's question", async () => {
			await openByAddress(page, ASKS);
			await page.locator(".ask-panel").getByRole("button", { name: new RegExp(`^${NOT_NOW}`) }).click();
			await page.locator(".ask-panel").waitFor({ state: "detached", timeout: SHORT });
		});
		await row("hidden, the Show sidebar button's name says that an answer is ready, and its door in the strip has the blue dot; a phone's way back counts only what waits", async () => {
			await waitUntil(async () => (await quietOf(page, ASKS)) !== null && (await markOf(page, HELD)) === ANSWER_READY_MARK, "only the ready room is marked", SHORT).catch(() => undefined);
			const seen = await toggleBoth(page);
			const want = `nothing, named ${JSON.stringify(`Show sidebar. ${ANSWER_READY_MARK}`)}`;
			if (seen.wide !== want || seen.phone !== BACK_TO_ROOMS_LABEL) return `the button reads ${JSON.stringify(seen)}`;
			await side(page).getByRole("button", { name: "Hide sidebar" }).click();
			try {
				await waitUntil(() => collapsed(page), "the sidebar hides", SHORT);
				const sign = await signOf(page, HELD);
				return sign === "news" ? null : `the door has ${sign}`;
			} finally {
				await page.getByRole("button", { name: "Show sidebar" }).click();
				await waitUntil(async () => !(await collapsed(page)), "the sidebar shows again", SHORT).catch(() => undefined);
			}
		});
		await row("opened, the room's New answer and bold name are gone, its last words in grey in their place, and stay gone once the person leaves it, also when a read of the rooms the server answered before the opening reaches the page only then", async () => {
			// A slow read: the server answers it while the answer is still unseen, and the page gets it after the person
			// has opened the room and left it, with no later read on the page yet that would put the row right again.
			// It names another room its own way, so the row is read once the page has drawn what that read says.
			const rooms = (url: URL) => url.pathname === "/api/persistent-agents";
			const SLOW_NAME = `${MADE} as the slow read says`;
			let letGo = () => {};
			const slowReadGoes = new Promise<void>((resolve) => { letGo = resolve; });
			let looked = () => {};
			const rowLookedAt = new Promise<void>((resolve) => { looked = resolve; });
			// Set from the route's handler, which the compiler does not follow: hence the casts.
			let slow = null as Request | null;
			let later = false as boolean;
			let passing = 0;
			let over = false as boolean;
			const answerRooms = async (route: Route) => {
				if (over || route.request().method() !== "GET") return route.fallback();
				if (later) await rowLookedAt;
				else if (!slow) {
					slow = route.request();
					const response = await route.fetch();
					const listed = await response.json();
					await slowReadGoes;
					return route.fulfill({ response, json: listed.map((room: any) => (room.id === ids[MADE] ? { ...room, displayName: SLOW_NAME } : room)) });
				}
				passing++;
				try {
					await route.fulfill({ response: await route.fetch() });
				} finally {
					passing--;
				}
			};
			const answering: Array<Promise<void>> = [];
			const throughRooms = (route: Route) => {
				const answered = answerRooms(route);
				answering.push(answered);
				return answered;
			};
			await page.route(rooms, throughRooms);
			try {
				await page.evaluate(() => window.dispatchEvent(new Event("focus")));
				await waitUntil(() => slow !== null, "a read of the rooms begins", SHORT);
				await openByAddress(page, HELD);
				await inRoom(page, HELD, ids[HELD]);
				await openByAddress(page, FIRST);
				await inRoom(page, FIRST, ids[FIRST]);
				later = true;
				await waitUntil(() => passing === 0, "the reads begun meanwhile have reached the page", SHORT);
				letGo();
				await rowOf(page, SLOW_NAME).waitFor({ timeout: SHORT });
				const look = await unseenLook(HELD);
				const mark = await markOf(page, HELD);
				return mark === "Done." && (await quietOf(page, HELD)) === mark && look.weight < 600 ? null : `the row reads ${mark}, drawn ${JSON.stringify(look)}`;
			} finally {
				letGo();
				looked();
				// A read still held when its handler goes is let through by the browser, and answering it then fails.
				over = true;
				await Promise.allSettled(answering);
				await page.unroute(rooms, throughRooms);
			}
		});
		await step("a read of the rooms gives the room its name back", async () => {
			await page.evaluate(() => window.dispatchEvent(new Event("focus")));
			await rowOf(page, MADE).waitFor({ timeout: SHORT });
		});
		await row("with no room waiting and the ready one opened, neither the strip nor the Show sidebar button says anything", async () => {
			await waitUntil(async () => (await markOf(page, ASKS)) !== WAITS, "the waiting room's words go", SHORT).catch(() => undefined);
			await side(page).getByRole("button", { name: "Hide sidebar" }).click();
			try {
				await waitUntil(() => collapsed(page), "the sidebar hides", SHORT);
				const signs = await side(page).locator(".side-dot, .room-mark > svg[data-says]").count(), name = await toggleName(page);
				return signs === 0 && name === "Show sidebar" ? null : `the strip has ${signs} signs, the button is named ${name}`;
			} finally {
				await page.getByRole("button", { name: "Show sidebar" }).click();
				await waitUntil(async () => !(await collapsed(page)), "the sidebar shows again", SHORT).catch(() => undefined);
			}
		});

		// --- Archived.
		await row("an archived room is not in the sidebar, and All rooms says no number of them there", async () => {
			const names = await side(page).locator(".rooms-sidebar-name").allTextContents(), all = (await pageLink(page, "All rooms").innerText()).trim();
			return !names.includes(GONE) && all === "All rooms" ? null : `the sidebar lists ${JSON.stringify(names)}, the line reads ${JSON.stringify(all)}`;
		});
		await closeContext(touchContext);
		/** Makes a room through the sidebar's New room and returns its id once the server lists it. */
		const madeFromSidebar = async (name: string, submit: () => Promise<void> = async () => {}) => {
			await side(page).getByRole("button", { name: "New room", exact: true }).click();
			const dialog = page.getByRole("dialog", { name: "Create room" });
			await dialog.waitFor({ timeout: SHORT });
			await dialog.getByRole("textbox", { name: "Room name" }).fill(name);
			await dialog.getByRole("button", { name: "Create room", exact: true }).click();
			await submit();
			let id = "";
			await waitUntil(async () => !!(id = (await api("/api/persistent-agents")).body?.find?.((room: any) => room.displayName === name)?.id ?? ""), `${name} is made`, SHORT);
			ids[name] = id;
			return id;
		};
		await row("a Create a room closed before its answer leaves the room the person went on to as it was", async () => {
			let heldCreate: Route | undefined;
			await page.route("**/api/persistent-agents", (route) => {
				if (route.request().method() === "POST" && !heldCreate) heldCreate = route;
				else void route.fallback();
			});
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			const firstThread = (await api("/api/persistent-agents")).body?.find?.((room: any) => room.id === ids[FIRST])?.runtime?.activeThreadId as string | undefined;
			const savesToFirst: string[] = [];
			const watch = (request: Request) => { if (request.method() === "PUT" && request.url().includes(`/api/persistent-agents/${encodeURIComponent(ids[FIRST]!)}/threads/`)) savesToFirst.push(request.url()); };
			try {
				await madeFromSidebar(LATE, async () => {
					await waitUntil(() => !!heldCreate, "the room's making reaches the server", SHORT).catch(async (error) => { throw showing(error, await createRoomScene(page)); });
					await page.getByRole("dialog", { name: "Create room" }).getByRole("button", { name: "Close" }).click();
					await rowOf(page, MADE).click();
					await inRoom(page, MADE, ids[MADE]);
					page.on("request", watch);
					await heldCreate!.continue();
				});
				await page.evaluate(() => window.dispatchEvent(new Event("focus")));
				await rowOf(page, LATE).waitFor({ timeout: SHORT });
				const now = location(page);
				if (now !== `#/room/${ids[MADE]}`) return `the address went to ${now}`;
				if (savesToFirst.length) return `${FIRST}'s conversation was saved again: ${savesToFirst.join(" ")} (it had ${firstThread})`;
				return null;
			} finally {
				page.off("request", watch);
				await page.unroute("**/api/persistent-agents");
			}
		});
		/** Holds the page's first save of a new conversation in a room other than `known`, until the returned release. */
		const holdNewRoomSave = async (known: string[]) => {
			let heldSave: Route | undefined;
			const saves = /\/api\/persistent-agents\/[^/]+\/threads\/[^/?]+$/;
			const handler = (route: Route) => {
				const request = route.request();
				const mine = request.method() === "PUT" && !known.some((id) => request.url().includes(`/persistent-agents/${encodeURIComponent(id)}/`)) && (request.postData() ?? "").includes('"state":"active"');
				if (mine && !heldSave) heldSave = route;
				else void route.fallback();
			};
			await page.route(saves, handler);
			return {
				reached: () => waitUntil(() => !!heldSave, "the room made's first save reaches the server", SHORT),
				/** Lets the save go and waits until the page has its answer and has drawn since. */
				release: async () => {
					const url = heldSave!.request().url();
					const answered = page.waitForResponse((response) => response.url() === url && response.request().method() === "PUT");
					await heldSave!.continue();
					await answered;
					await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
				},
				stop: () => page.unroute(saves, handler),
			};
		};
		await row("a row clicked while the room made is opening leaves that room and its draft as they were", async () => {
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			const hold = await holdNewRoomSave([ids[FIRST]!, ids[MADE]!]);
			const draft = "a draft the late room must not take";
			try {
				await madeFromSidebar(OVERTAKEN, async () => {
					await hold.reached();
					await rowOf(page, MADE).click();
					await inRoom(page, MADE, ids[MADE]);
					await page.locator(`textarea[placeholder*="${MADE}"]`).fill(draft);
					await hold.release();
				});
			} finally {
				await hold.stop();
			}
			if (location(page) !== `#/room/${ids[MADE]}`) return `the address went to ${location(page)}`;
			const box = page.locator(`textarea[placeholder*="${MADE}"]`);
			if ((await box.count()) === 0) return `${MADE}'s box is gone`;
			const kept = await box.inputValue();
			return kept === draft ? null : `the draft reads "${kept}"`;
		});
		await row("another room's row clicked while the room made is opening leaves that room and its draft as they were", async () => {
			await pageLink(page, "All rooms").click();
			await atRooms(page);
			const hold = await holdNewRoomSave(Object.values(ids));
			const draft = "a draft the late room must not take either";
			try {
				await madeFromSidebar(CARDED, async () => {
					await hold.reached();
					// The room made shows its frame while it opens, in place of the cards.
					await rowOf(page, MADE).click();
					await inRoom(page, MADE, ids[MADE]);
					await page.locator(`textarea[placeholder*="${MADE}"]`).fill(draft);
					await hold.release();
				});
			} finally {
				await hold.stop();
			}
			if (location(page) !== `#/room/${ids[MADE]}`) return `the address went to ${location(page)}`;
			const box = page.locator(`textarea[placeholder*="${MADE}"]`);
			if ((await box.count()) === 0) return `${MADE}'s box is gone`;
			const kept = await box.inputValue();
			return kept === draft ? null : `the draft reads "${kept}"`;
		});
		await row("a Create a room closed and opened again before its answer stays open, with the screen as it was", async () => {
			let heldCreate: Route | undefined;
			await page.route("**/api/persistent-agents", (route) => {
				if (route.request().method() === "POST" && !heldCreate) heldCreate = route;
				else void route.fallback();
			});
			const dialog = page.getByRole("dialog", { name: "Create room" });
			try {
				await madeFromSidebar(REOPENED, async () => {
					await waitUntil(() => !!heldCreate, "the room's making reaches the server", SHORT).catch(async (error) => { throw showing(error, await createRoomScene(page)); });
					await dialog.getByRole("button", { name: "Close" }).click();
					await side(page).getByRole("button", { name: "New room", exact: true }).click();
					await dialog.waitFor({ timeout: SHORT });
					await heldCreate!.continue();
				});
				await page.evaluate(() => window.dispatchEvent(new Event("focus")));
				await rowOf(page, REOPENED).waitFor({ timeout: SHORT });
				if (!(await dialog.isVisible())) return "the form opened again was closed";
				if (location(page) !== `#/room/${ids[MADE]}`) return `the address went to ${location(page)}`;
				return null;
			} finally {
				await page.unroute("**/api/persistent-agents");
				if (await dialog.isVisible()) await dialog.getByRole("button", { name: "Close" }).click();
			}
		});
		await row("a room made from a room leaves no entry for All rooms: Back goes to the room it was made from", async () => {
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			const hold = await holdNewRoomSave(Object.values(ids));
			try {
				await madeFromSidebar(PASSED, async () => {
					await hold.reached();
					await hold.release();
				});
			} finally {
				await hold.stop();
			}
			await inRoom(page, PASSED, ids[PASSED]);
			await page.goBack();
			return await inRoom(page, FIRST, ids[FIRST]).then(() => null, () => `Back went to ${location(page)}`);
		});
		await row("a row from a room to another reads Archived only once the person comes to All rooms", async () => {
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			const reads: string[] = [];
			const watch = (request: Request) => { if (request.method() === "GET" && new URL(request.url()).pathname === "/api/persistent-agents/archived") reads.push(location(page)); };
			page.on("request", watch);
			try {
				await rowOf(page, MADE).click();
				await inRoom(page, MADE, ids[MADE]);
				const read = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/persistent-agents/archived");
				await pageLink(page, "All rooms").click();
				await atRooms(page);
				await read;
				await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			} finally {
				page.off("request", watch);
			}
			return reads.length === 1 ? null : `Archived was read ${reads.length} times (at ${reads.join(", ")})`;
		});
		await row("a row to a room whose model left the AI setup opens it, and the room says its model is gone", async () => {
			await rowOf(page, MADE).click();
			await inRoom(page, MADE, ids[MADE]);
			// The late room's model leaves the AI setup, so the room can't answer until another is chosen.
			const picked = await api(`/api/persistent-agents/${ids[LATE]}/models`, { method: "PUT", body: { conversation: SPARE } });
			if (picked.status !== 200) return `the late room did not take the spare model: ${picked.status}`;
			writeModels(agentDir, appRoot, gatewayPort, false);
			try {
				const unrunnable = async () => (await api("/api/persistent-agents")).body?.find?.((room: any) => room.id === ids[LATE])?.models?.conversation?.effective === null;
				await waitUntil(unrunnable, "the server says the late room's model can't run", SHORT);
				// The page reads the rooms again, as it does on coming back to the window.
				const read = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/persistent-agents" && response.request().method() === "GET");
				await page.evaluate(() => window.dispatchEvent(new Event("focus")));
				await read;
				await rowOf(page, LATE).click();
				await inRoom(page, LATE, ids[LATE]);
				const notice = page.getByText("is no longer offered.");
				return (await notice.first().waitFor({ timeout: SHORT }).then(() => true, () => false)) ? null : "the room opens without the notice";
			} finally {
				writeModels(agentDir, appRoot, gatewayPort, true);
			}
		});
		await row("a row from a room to a room the server refuses to open leaves All rooms at its own address, with the reason", async () => {
			await rowOf(page, MADE).click();
			await inRoom(page, MADE, ids[MADE]);
			const REASON = "The room is busy with something else.";
			const saves = (url: URL) => url.pathname.startsWith(`/api/persistent-agents/${ids[CARDED]}/threads/`);
			const refuse = (route: Route) => route.request().method() === "PUT" ? route.fulfill({ status: 409, json: { error: REASON } }) : route.fallback();
			await page.route(saves, refuse);
			try {
				// Ending on All rooms is coming there: Archived is read again.
				const archivedRead = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/persistent-agents/archived", { timeout: SHORT }).then(() => true, () => false);
				await rowOf(page, CARDED).click();
				await atRooms(page);
				await waitUntil(() => location(page) === "#/rooms", "the address follows to All rooms", SHORT).catch(() => undefined);
				if (location(page) !== "#/rooms") return `All rooms shows at ${location(page)}`;
				if (!(await page.getByText(REASON).first().waitFor({ timeout: SHORT }).then(() => true, () => false))) return "All rooms doesn't say why";
				return (await archivedRead) ? null : "Archived was not read on ending at All rooms";
			} finally {
				await page.unroute(saves, refuse);
			}
		});

		// --- The width: the sidebar's right edge, dragged or moved by the arrow keys, kept on this device.
		const edge = (target: Page) => side(target).getByRole("separator", { name: "Resize sidebar" });
		const width = async (target: Page) => Math.round((await side(target).boundingBox())?.width ?? 0);
		/** Drags the edge until the pointer is at `x`, and gives the sidebar's width once the drag ends. */
		const dragTo = async (x: number) => {
			const box = await edge(page).boundingBox();
			if (!box) throw new Error("no edge to drag");
			await page.mouse.move(box.x + box.width / 2, box.y + 200);
			await page.mouse.down();
			await page.mouse.move(x, box.y + 260, { steps: 6 });
			await page.mouse.up();
			return width(page);
		};
		await row("dragged, the sidebar's right edge sets its width, 264 to begin with, never under 220 while it is open, or over 420", async () => {
			await openByAddress(page, FIRST);
			await inRoom(page, FIRST, ids[FIRST]);
			const widths = { at: await width(page), narrowest: await dragTo(150), widest: await dragTo(700), between: await dragTo(330) };
			const main = await page.locator("main.main").boundingBox();
			return widths.at === 264 && widths.narrowest === 220 && widths.widest === 420 && Math.abs(widths.between - 330) <= 1 && main !== null && Math.abs(main.x - widths.between) <= 1 ? null : `the widths were ${JSON.stringify(widths)}, the room starts at ${main?.x}`;
		});
		await row("dragged in as far as the doors it folds, dragged out it opens, and what stands there is kept", async () => {
			const before = await width(page), folded = await dragTo(70), isFolded = await collapsed(page);
			await page.reload();
			await rowOf(page, FIRST).waitFor({ timeout: SHORT });
			const kept = await collapsed(page), nudged = await dragTo(90), stillFolded = await collapsed(page), opened = await dragTo(300), isOpen = !(await collapsed(page));
			await dragTo(70);
			await page.getByRole("button", { name: "Show sidebar" }).click();
			await waitUntil(async () => !(await collapsed(page)), "the sidebar shows again", SHORT);
			const again = await width(page);
			await dragTo(before);
			return folded === 56 && isFolded && kept && nudged === 56 && stillFolded && Math.abs(opened - 300) <= 1 && isOpen && again === opened ? null : JSON.stringify({ before, folded, isFolded, kept, nudged, stillFolded, opened, isOpen, again });
		});
		await row("folded, no button stands over the doors: what opens the list, New room and Search begin its foot, over the pages, which stays whole in a low window, and in a browser the first door stands on the line of the room's name", async () => {
			const size = page.viewportSize()!;
			// While the list still slides open its edge can't be taken.
			await waitUntil(async () => await dragTo(70) === 56, "the list folds", SHORT);
			try {
				const look = () => page.evaluate(() => {
					const list = document.querySelector("aside.rooms-sidebar")!, doors = list.querySelector(".rooms-sidebar-scroll")!.getBoundingClientRect();
					const marks = [...list.querySelectorAll("button, a.side-line")].filter((one) => one.checkVisibility() && !one.closest(".rooms-sidebar-scroll")).map((one) => ({ is: one.getAttribute("aria-label")!, at: one.getBoundingClientRect() }));
					return { over: marks.filter(({ at }) => at.top < doors.bottom).map(({ is }) => is), foot: marks.map(({ is }) => is), steps: [...new Set(marks.slice(1).map(({ at }, before) => Math.round(at.top - marks[before]!.at.top)))], doors: doors.height, ends: marks.at(-1)!.at.bottom <= innerHeight };
				});
				const high = await look(), first = (await side(page).locator("a.rooms-sidebar-row").first().boundingBox())!, apart = first.y + first.height / 2 - 30;
				await page.setViewportSize({ width: size.width, height: 360 });
				const low = await look();
				await page.setViewportSize(size);
				for (const look of [high, low]) if (look.over.length || look.foot.slice(0, 3).join() !== "Show sidebar,New room,Search" || look.foot.length !== 6 || look.steps.length !== 1 || !look.ends || look.doors < 90) return JSON.stringify(look);
				if (Math.abs(apart) > 1) return `the first door stands ${apart} px under the line of a room's name`;
				for (const name of ["New room", "Search"]) {
					await side(page).getByRole("button", { name, exact: true }).click();
					await page.getByRole("dialog").waitFor({ timeout: SHORT });
					await page.keyboard.press("Escape");
					await page.getByRole("dialog").waitFor({ state: "detached", timeout: SHORT });
				}
				return null;
			} finally {
				await page.setViewportSize(size);
				await dragTo(264);
			}
		});
		await row("the arrow keys on the edge move it 16 at a time, within the same limits, and it says its width", async () => {
			await edge(page).focus();
			const start = await width(page);
			await page.keyboard.press("ArrowLeft");
			const left = await width(page);
			await page.keyboard.press("ArrowRight");
			await page.keyboard.press("ArrowRight");
			const right = await width(page);
			for (let press = 0; press < 12; press++) await page.keyboard.press("ArrowRight");
			const widest = await width(page);
			const said = Number(await edge(page).getAttribute("aria-valuenow"));
			return left === start - 16 && right === start + 16 && widest === 420 && said === 420 ? null : `from ${start}: ${left} after ←, ${right} after → →, ${widest} at the end, saying ${said}`;
		});
		await row("the width is kept after a reload, and Hide and Show sidebar keep it", async () => {
			await page.reload();
			await rowOf(page, FIRST).waitFor({ timeout: SHORT });
			const reloaded = await width(page);
			await side(page).getByRole("button", { name: "Hide sidebar" }).click();
			await waitUntil(() => collapsed(page), "the sidebar hides", SHORT);
			await page.getByRole("button", { name: "Show sidebar" }).click();
			await waitUntil(async () => !(await collapsed(page)), "the sidebar shows again", SHORT);
			const shown = await width(page);
			return reloaded === 420 && shown === 420 ? null : `after the reload ${reloaded}, shown again ${shown}`;
		});
		await row("a double click on the edge puts the width back, and nothing is kept of the old one", async () => {
			await edge(page).dblclick({ position: { x: 3, y: 300 } });
			const back = await width(page);
			await page.reload();
			await rowOf(page, FIRST).waitFor({ timeout: SHORT });
			const reloaded = await width(page);
			return back === 264 && reloaded === 264 ? null : `${back} after the double click, ${reloaded} after a reload`;
		});
		await closeContext(context);

		// --- A view-only device.
		const viewOnly = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await viewOnly.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "read-only", sharedServer: false }) }));
		const viewPage = await viewOnly.newPage();
		await openAppHome(viewPage, baseUrl);
		await row("a view-only device sees the rooms with no New room, no ⇅ and no menu on a row", async () => {
			await rowOf(viewPage, FIRST).waitFor({ timeout: SHORT });
			const listed = (await sidebarOrder(viewPage)).length;
			const rooms = ((await api("/api/persistent-agents")).body ?? []).length;
			const made = await side(viewPage).getByRole("button", { name: "New room", exact: true }).count();
			const sort = await sortButton(viewPage).count();
			const menus = await side(viewPage).getByRole("button", { name: /^More for / }).count();
			await rowOf(viewPage, FIRST).focus();
			await menuByKeyboard(viewPage);
			const opened = await side(viewPage).getByRole("menu").count();
			return listed === rooms && made === 0 && sort === 0 && menus === 0 && opened === 0 ? null : `${listed} rows of ${rooms} rooms, ${made} New room, ${sort} ⇅, ${menus} row menus, ${opened} opened by the key`;
		});
		await closeContext(viewOnly);

		// --- At phone width.
		const phone: BrowserContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
		const phonePage = await phone.newPage();
		await openAppHome(phonePage, baseUrl);
		/** Null when the drawer opens from the top left button and `close` closes it, else what happened. */
		const drawerCloses = async (how: string, close: () => Promise<void>): Promise<RowResult> => {
			if (!(await collapsed(phonePage))) return `before ${how}, the drawer is already open`;
			await phonePage.getByRole("button", { name: "Show sidebar" }).first().click();
			await waitUntil(async () => !(await collapsed(phonePage)), "the drawer opens", SHORT).catch(() => undefined);
			if (await collapsed(phonePage)) return `the drawer does not open (before ${how})`;
			const box = await side(phonePage).boundingBox();
			if (!box || box.x < -1 || box.width !== 390) return `the open drawer sits at ${JSON.stringify(box)}`;
			await close();
			await waitUntil(() => collapsed(phonePage), `${how} closes the drawer`, SHORT).catch(() => undefined);
			return (await collapsed(phonePage)) ? null : `${how} leaves the drawer open`;
		};
		const hide = () => side(phonePage).getByRole("button", { name: "Hide sidebar" }).click();
		for (const where of ["All rooms", "a room"] as const) {
			if (where === "a room") await step("into a room on the phone", async () => {
				await drawerCloses("a row", () => rowOf(phonePage, FIRST).click());
				await inRoom(phonePage, FIRST, ids[FIRST]);
			});
			// In a room the way back to the list stands where the drawer's button would: the drawer is the list's.
			if (where === "a room") {
				await row("phone, a room: the way back to the rooms stands at the top left, and the drawer's button doesn't", async () => {
					if (await phonePage.getByRole("button", { name: "Show sidebar" }).filter({ visible: true }).count()) return "the drawer's button shows in a room";
					await phonePage.locator(".topbar-home-btn").click();
					await atRooms(phonePage);
					return null;
				});
				continue;
			}
			await row(`phone, ${where}: the drawer starts closed, opens over the whole screen from the top left, and Hide sidebar closes it`, () => drawerCloses("Hide sidebar", hide));
			await row(`phone, ${where}: Escape closes it`, () => drawerCloses("Escape", () => phonePage.keyboard.press("Escape")));
		}
		await row("phone: the drawer's button, All rooms' ⇅, the drawer's Search, New room, rows and pages are a finger's size, and none takes a tap meant for its neighbour", async () => {
			// On All rooms, where the drawer's button is the only way to the other screens (a room's top bar keeps it at 28).
			await phonePage.evaluate(() => { window.location.hash = "#/rooms"; });
			await atRooms(phonePage);
			// The drawer's button keeps its 28 px look: a tap anywhere in the 44 px square around its centre reaches it.
			const missed = (label: string) => phonePage.evaluate((name) => {
				const button = [...document.querySelectorAll(`button[aria-label="${name}"]`)].find((element) => element.getClientRects().length > 0);
				if (!button) return `no ${name} button`;
				const box = button.getBoundingClientRect();
				if (box.width > 30 || box.height > 30) return `${name} is drawn ${box.width}x${box.height}, not at its 28 px`;
				const x = box.left + box.width / 2, y = box.top + box.height / 2;
				const off = [[0, 0], [-21, -21], [21, -21], [-21, 21], [21, 21]].filter(([dx, dy]) => !button.contains(document.elementFromPoint(x + dx!, y + dy!)));
				return off.length ? `a tap ${off.map(([dx, dy]) => `${dx},${dy}`).join(" ")} px from ${name}'s centre misses it` : null;
			}, label);
			const closedMiss = await missed("Show sidebar");
			if (closedMiss) return closedMiss;
			await sortButton(phonePage).waitFor({ timeout: SHORT });
			const page = await phonePage.evaluate(() => {
				const sort = document.querySelector(".landing-hero-actions .room-sort-btn")!.getBoundingClientRect(), made = document.querySelector(".room-rows > .home-new-room")!.getBoundingClientRect();
				return { sort: [sort.width, sort.height], made: Math.min(made.width, made.height) };
			});
			if (page.sort[0]! < 44 || page.sort[1]! < 44 || page.made < 44) return `⇅ is ${page.sort.join("x")}, the doorway for a new room ${page.made}`;
			const rooms = ((await api("/api/persistent-agents")).body ?? []).length;
			await phonePage.getByRole("button", { name: "Show sidebar" }).first().click();
			try {
				await waitUntil(async () => (await side(phonePage).boundingBox())?.x === 0, "the drawer has slid fully in", SHORT);
				// No named functions in here: the script's loader would name them with a helper the page doesn't have.
				const sizes = await phonePage.evaluate(() => {
					const all = [...document.querySelectorAll("aside.rooms-sidebar a.rooms-sidebar-row, aside.rooms-sidebar .rooms-sidebar-search, aside.rooms-sidebar .rooms-sidebar-new, aside.rooms-sidebar .side-line")].map((element) => [String(element.textContent).trim() || String(element.getAttribute("aria-label")), element.getBoundingClientRect().height] as const);
					const first = document.querySelector('aside.rooms-sidebar nav[aria-label="Rooms"] a.rooms-sidebar-row');
					const at = first?.getBoundingClientRect();
					const hit = at ? document.elementFromPoint(at.right - 4, at.top + 4) : null;
					return { cornerTap: !hit ? "nothing" : first!.contains(hit) ? "the row" : String(hit.className || hit.tagName), count: all.length, short: all.filter(([, height]) => height < 44) };
				});
				// Search, New room, every room and the three pages.
				if (sizes.count !== rooms + 5) return `the drawer shows ${sizes.count} things to press, not Search, New room, ${rooms} rooms and three pages`;
				if (sizes.short.length) return `under 44 high: ${sizes.short.map(([what, height]) => `${what} ${height}`).join(", ")}`;
				const openMiss = await missed("Hide sidebar");
				if (openMiss) return openMiss;
				return sizes.cornerTap === "the row" ? null : `a tap on the first row's top right corner lands on ${sizes.cornerTap}`;
			} finally {
				await phonePage.keyboard.press("Escape");
			}
		});
		await row("phone: come to All rooms through the drawer, Arrange… in ⇅'s menu arranges the rooms with the drawer closed, and Done ends it", async () => {
			await phonePage.getByRole("button", { name: "Show sidebar" }).first().click();
			await pageLink(phonePage, "All rooms").click();
			await sortButton(phonePage).click({ timeout: SHORT });
			await sortMenu(phonePage).getByRole("menuitem", { name: "Arrange…" }).click({ timeout: SHORT });
			await arranging(phonePage);
			const open = !(await collapsed(phonePage));
			await phonePage.locator(".room-arrange-done").click();
			await phonePage.locator(".room-arrange-done").waitFor({ state: "detached", timeout: SHORT });
			return open ? "the drawer stays open" : null;
		});
		await row("phone: the open drawer has no edge to drag", async () => {
			await phonePage.getByRole("button", { name: "Show sidebar" }).first().click();
			try {
				await waitUntil(async () => !(await collapsed(phonePage)), "the drawer opens", SHORT);
				const shown = await edge(phonePage).isVisible();
				return shown ? "the drawer shows a Resize sidebar edge" : null;
			} finally {
				await phonePage.keyboard.press("Escape");
				await waitUntil(() => collapsed(phonePage), "the drawer closes", SHORT).catch(() => undefined);
			}
		});
		await row("phone: a row closes the drawer and opens its room", async () => {
			const closed = await drawerCloses("a row", () => rowOf(phonePage, MADE).click());
			if (closed) return closed;
			await inRoom(phonePage, MADE, ids[MADE]);
			return location(phonePage) === `#/room/${ids[MADE]}` ? null : `the address is ${location(phonePage)}`;
		});
		await row("phone: a link closes the drawer and opens its page", async () => {
			await phonePage.locator(".topbar-home-btn").click();
			await atRooms(phonePage);
			const closed = await drawerCloses("All rooms", () => pageLink(phonePage, "All rooms").click());
			if (closed) return closed;
			await atRooms(phonePage);
			return null;
		});
		await closeContext(phone);
	} finally {
		await closeBrowser(browser);
	}
	if (failures.length) throw new Error(`sidebar-rooms ui smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log("sidebar-rooms ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	for (const answer of held.splice(0)) answer();
	try { (gateway as any).closeAllConnections?.(); } catch {}
	try { gateway.close(); } catch {}
	for (const server of servers) await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

function location(page: Page): string {
	return new URL(page.url()).hash;
}
