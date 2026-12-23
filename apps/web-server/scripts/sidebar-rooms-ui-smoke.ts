// The one sidebar, in the browser against a real spawned server on this
// computer, with a synthetic model: one of its answers asks to open a site,
// so the room waits for the person, and another is held until the smoke lets
// it go, so the room answers while the person is elsewhere.
//
// - On Home, All rooms, Scheduled, Usage and in a room: the pages on top with the
//   current one marked, then Rooms with ⇅ and + New room, each room a link to
//   its address in the Rooms page's order. A row opens its room as the address
//   does, Back included; Tab reaches each row and Enter opens it.
// - ⇅: none below two rooms; the orders with the current one ticked, Custom
//   only once the person has one, Arrange… only on a touch screen; a choice is one save and shows in both views; a failed save's
//   sentence shows in the menu; Escape and a click outside close it. A row
//   or + New room clicked while All rooms is being arranged keeps the moves. A
//   room dragged, or moved with Alt and an arrow, is one save of the person's
//   own order. Rooms folds, stays folded over a reload, and then carries the
//   mark its rows would.
// - The marks, one per row, none on the open room's row: Needs your input an
//   orange dot with its words as its tooltip, Answering a
//   grey dot that pulses (still for less motion), Answer ready a lilac dot with the name in
//   bold until the room is opened, also when a read of the rooms answered
//   before the opening reaches the page after it; the card says Answer ready too. From inside
//   another room no notice says it finished; the desktop app's system
//   notification still names the room. Hidden, the
//   sidebar's Show sidebar button carries the orange dot while another room
//   waits, else the lilac dot of one whose answer is ready until it is opened,
//   the phone's drawer button too, its name saying which; none while only
//   the open room waits, its question on screen, and none once neither is so.
// - The width: the right edge, dragged or moved 16 at a time by the arrow keys,
//   stays between 232 and 420, is kept after a reload and through Hide and
//   Show sidebar; the phone's drawer has no edge.
// - + New room opens Create a room; the room made opens and is listed, from a
//   room, with no entry for All rooms on the way.
//   A dialog closed before the server answers leaves the room the person went
//   on to as it was, and a dialog opened again stays open; a row or a card's
//   Enter clicked while the room made is opening leaves that room and its
//   draft as they were.
// - Archived, folded with its count: a row opens All rooms with Archived open
//   at that room, also while arranging, which keeps the moves. It is read
//   again when the person comes to All rooms, not on a pass through it.
// - A row to a room that can't open (its model left the AI setup) leaves All
//   rooms at its own address, with Archived read again.
// - A view-only device sees the rooms, with no + New room and no ⇅.
// - At phone width the sidebar is a drawer on All rooms and in a room: the
//   button at the top left opens it; the dim, Escape, a row and a link close it.
//   The drawer's button, ⇅, the Archived fold, the rows, New room and the
//   links are a finger's size, and ⇅ takes no tap meant for the first row.
// - In light and dark, the archived row's name reads 4.5:1 at rest and under
//   the pointer, the orange dot stands 3:1, and a row under the pointer is
//   filled lighter than the current one.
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
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { openAppHome } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { keepARoute } from "./smoke-keep-route.js";
import { ROOM_ORDER_MODES, type RoomOrderMode } from "../src/room-order.js";
import { ROOM_ORDER_SAVE_FAILED_SENTENCE } from "../src/room-order-store.js";
import { NOT_NOW } from "../src/room-box/card-text.js";
import { ANSWER_READY_MARK, ANSWERING_MARK, INPUT_NEEDED_DOT } from "../../web-ui/src/turn-running-words.js";

// The orders' names as the person reads them, written here by hand: the
// control that names them is a page component the scripts' typecheck can't load.
const ROOM_ORDER_LABELS: Record<RoomOrderMode, string> = { recent: "Last used", "name-asc": "Name A→Z", "name-desc": "Name Z→A", custom: "Custom" };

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
		const messages: any[] = Array.isArray(parsed.messages) ? parsed.messages : [];
		// The person's newest message with the word (the room adds notes of its own after it), and whether the model has
		// spoken since: each is answered that way once.
		const newestWith = (word: string) => {
			const at = messages.map((message) => message?.role === "user" && JSON.stringify(message?.content ?? "").includes(word)).lastIndexOf(true);
			return at >= 0 && !messages.slice(at + 1).some((message) => message?.role === "assistant");
		};
		const asks = newestWith(ASK_WORD) && (parsed.tools ?? []).length > 0;
		const holds = newestWith(HOLD_WORD);
		const base = { id: "cmpl_sidebar", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
		const answer = () => {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			if (asks) {
				res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `call_site_${Date.now()}`, type: "function", function: { name: "fetch_url", arguments: JSON.stringify({ url: "https://sidebar-asks.example.com/page" }) } }] }, finish_reason: null }] }));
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
/** The rooms' names in the sidebar's Rooms group, top to bottom. */
const sidebarOrder = (page: Page) => side(page).getByRole("navigation", { name: "Rooms" }).locator(".rooms-sidebar-name").allTextContents();
/** The rooms' names on the Rooms page, in its order. */
const pageOrder = (page: Page) => page.locator(".landing-grid .persistent-agent-card h2").allTextContents();
const sortButton = (page: Page) => side(page).getByRole("button", { name: "Order of your rooms" });
const sortMenu = (page: Page) => side(page).getByRole("menu", { name: "Order of your rooms" });
const pageLink = (page: Page, name: "Home" | "All rooms" | "Scheduled" | "Usage") => side(page).getByRole("navigation", { name: "Pages" }).getByRole("button", { name, exact: true });
const marksOf = (page: Page, room: string) => rowOf(page, room).locator(".rooms-sidebar-mark");
/** A row's one mark as a person meets it: the pill's words, or the dot's name. */
async function markOf(page: Page, room: string): Promise<string | null> {
	const marks = marksOf(page, room);
	const count = await marks.count();
	if (count === 0) return null;
	if (count > 1) return `${count} marks`;
	return (await marks.getAttribute("aria-label")) ?? (await marks.innerText()).trim();
}
const cardOf = (page: Page, room: string) => page.locator(".persistent-agent-card").filter({ has: page.getByRole("heading", { name: room, exact: true }) });
const atRooms = (page: Page) => page.getByRole("heading", { name: "All rooms", exact: true }).waitFor({ timeout: SHORT });
/** The room's own screen: its address, and its own box, not the box of the room before it nor the box its frame draws
 *  while it still opens (RoomFrame in in-room-chat.tsx). */
const inRoom = async (page: Page, room: string, id: string | undefined) => {
	await waitUntil(() => location(page) === `#/room/${id}`, `the address is ${room}'s`, SHORT);
	await page.locator(`.workbench:not(.room-frame) textarea[placeholder*="${room}"]`).waitFor({ timeout: SHORT });
};
const arranging = (page: Page) => page.locator(".room-arrange-done").waitFor({ timeout: SHORT });
const collapsed = (page: Page) => page.evaluate(() => document.documentElement.classList.contains("sidebar-collapsed"));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** A failed step's own first line with what the page showed, so a failure names its cause: row() keeps only one line. */
const showing = (error: unknown, shown: unknown) => new Error(`${String(error instanceof Error ? error.message : error).split("\n")[0]}; the page showed ${JSON.stringify(shown)}`);
/** What the page shows: the address, the room's card with its buttons (greyed ones marked), and the open dialogs. */
const cardScene = (page: Page, room: string) => page.evaluate((room) => {
	const card = [...document.querySelectorAll(".persistent-agent-card")].find((element) => element.querySelector("h2")?.textContent?.trim() === room);
	const buttons = card ? [...card.querySelectorAll("button")].map((button) => `${button.getAttribute("aria-label") ?? button.textContent?.trim()}${button.disabled ? " (greyed)" : ""}`) : "no card";
	const dialogs = [...document.querySelectorAll('[role="dialog"]')].map((dialog) => dialog.getAttribute("aria-label") ?? dialog.textContent?.trim().slice(0, 40));
	return { address: window.location.hash, card: buttons, dialogs };
}, room);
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
		await keepARoute(context);
		const page = await context.newPage();
		const saves: { mode: string; customOrder?: string[] }[] = [];
		page.on("request", (request) => {
			if (request.method() === "PUT" && new URL(request.url()).pathname === "/api/settings/room-order") saves.push(JSON.parse(request.postData() ?? "{}"));
		});
		await openAppHome(page, baseUrl);

		// --- One room: no ⇅; + New room makes the second.
		await row("with one room, the sidebar lists it under Rooms with no ⇅", async () => {
			await rowOf(page, FIRST).waitFor({ timeout: SHORT });
			const heading = await side(page).getByRole("heading", { name: "Rooms", exact: true }).count();
			const sort = await sortButton(page).count();
			return heading === 1 && sort === 0 ? null : `${heading} Rooms headings, ${sort} ⇅ buttons`;
		});
		await row("+ New room opens Create a room; the room made opens and is listed, its row the current one", async () => {
			await side(page).getByRole("button", { name: "New room", exact: true }).click();
			const dialog = page.getByRole("dialog", { name: "Create room" });
			await dialog.waitFor({ timeout: SHORT });
			await dialog.getByRole("textbox", { name: "Room name" }).fill(MADE);
			await dialog.getByRole("textbox", { name: "Your name" }).fill("Synthetic User");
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
		});
		const ROOMS = [FIRST, MADE, ASKS, HELD];
		const AZ = [...ROOMS].sort((a, b) => a.localeCompare(b));

		await row("on All rooms: + New room, Rooms with ⇅, each room a link to its address in the page's order, All rooms marked", async () => {
			// The page draws its cards only once its own read of the order is back, which can come after the sidebar lists the rooms.
			await waitUntil(async () => (await sidebarOrder(page)).length === ROOMS.length && (await pageOrder(page)).length === ROOMS.length, "the sidebar and the page list the four rooms", SHORT).catch(() => undefined);
			const names = await sidebarOrder(page);
			if (!same(names, await pageOrder(page)) || !same(names, AZ)) return `the sidebar reads ${JSON.stringify(names)}, the page ${JSON.stringify(await pageOrder(page))}`;
			for (const room of ROOMS) {
				const href = await rowOf(page, room).getAttribute("href");
				if (href !== `#/room/${ids[room]}`) return `${room}'s row goes to ${href}`;
			}
			if ((await side(page).getByRole("button", { name: "New room", exact: true }).count()) !== 1) return "no + New room";
			if ((await sortButton(page).count()) !== 1) return "no ⇅";
			const pages = await side(page).getByRole("navigation", { name: "Pages" }).getByRole("button").allTextContents();
			if (!same(pages, ["Home", "All rooms", "Scheduled", "Usage"])) return `the pages read ${JSON.stringify(pages)}`;
			return (await pageLink(page, "All rooms").getAttribute("aria-current")) === "page" ? null : "All rooms is not marked";
		});
		await row("Home, Scheduled and Usage show the sidebar with the rooms, their own link marked", async () => {
			for (const name of ["Home", "Scheduled", "Usage"] as const) {
				await pageLink(page, name).click();
				await waitUntil(async () => (await pageLink(page, name).getAttribute("aria-current")) === "page", `${name} is marked`, SHORT).catch(() => undefined);
				if ((await pageLink(page, name).getAttribute("aria-current")) !== "page") return `${name} is not marked`;
				if (!same(await sidebarOrder(page), AZ)) return `on ${name} the sidebar reads ${JSON.stringify(await sidebarOrder(page))}`;
			}
			await pageLink(page, "All rooms").click();
			await atRooms(page);
			return null;
		});
		await row("a row opens its room at its address, its row current, no page marked; Back returns to All rooms", async () => {
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			if (location(page) !== `#/room/${ids[FIRST]}`) return `the address is ${location(page)}`;
			if ((await rowOf(page, FIRST).getAttribute("aria-current")) !== "page") return "its row is not current";
			const marked = await side(page).getByRole("navigation", { name: "Pages" }).locator('[aria-current="page"]').count();
			if (marked !== 0) return `${marked} pages marked in a room`;
			await page.goBack();
			await atRooms(page);
			return null;
		});
		await row("Tab goes from Rooms to ⇅, New room and then each row in order, and Enter opens the focused row's room", async () => {
			await side(page).getByRole("button", { name: "Rooms", exact: true }).focus();
			const reached: string[] = [];
			for (let i = 0; i < ROOMS.length + 2; i++) {
				await page.keyboard.press("Tab");
				reached.push(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("href") ?? (document.activeElement as HTMLElement | null)?.getAttribute("aria-label") ?? ""));
			}
			const expected = ["Order of your rooms", "New room", ...AZ.map((room) => `#/room/${ids[room]}`)];
			if (!same(reached, expected)) return `Tab reached ${JSON.stringify(reached)}`;
			await page.keyboard.press("Enter");
			await inRoom(page, AZ[AZ.length - 1]!, ids[AZ[AZ.length - 1]!]);
			return location(page) === `#/room/${ids[AZ[AZ.length - 1]!]}` ? null : `Enter opened ${location(page)}`;
		});

		// --- ⇅, from inside a room.
		await row("⇅ opens the orders, the current one ticked (Last used, as nobody chose one yet), with no Custom before there is one and no Arrange… with a mouse", async () => {
			await sortButton(page).click();
			await sortMenu(page).waitFor({ timeout: SHORT });
			const orders = await sortMenu(page).getByRole("menuitemradio").allTextContents();
			const ticked = await sortMenu(page).getByRole("menuitemradio", { checked: true }).allTextContents();
			const arrange = await sortMenu(page).getByRole("menuitem", { name: "Arrange…" }).count();
			const want = ROOM_ORDER_MODES.filter((mode) => mode !== "custom").map((mode) => ROOM_ORDER_LABELS[mode]);
			return same(orders.map((text) => text.replace("✓", "").trim()), want) && same(ticked.map((text) => text.replace("✓", "").trim()), [ROOM_ORDER_LABELS.recent]) && arrange === 0 ? null : `the menu reads ${JSON.stringify({ orders, ticked, arrange })}`;
		});
		await row("Escape closes the menu and gives ⇅ the focus; a click outside closes it", async () => {
			await page.keyboard.press("Escape");
			await sortMenu(page).waitFor({ state: "detached", timeout: SHORT });
			const focused = await sortButton(page).evaluate((button) => button === document.activeElement);
			if (!focused) return "⇅ does not have the focus";
			await sortButton(page).click();
			await sortMenu(page).waitFor({ timeout: SHORT });
			await page.mouse.click(900, 450);
			await sortMenu(page).waitFor({ state: "detached", timeout: SHORT });
			return null;
		});
		await row("Name Z→A is one save, and the sidebar and All rooms show it", async () => {
			const before = saves.length;
			await sortButton(page).click();
			await sortMenu(page).getByRole("menuitemradio", { name: ROOM_ORDER_LABELS["name-desc"] }).click();
			const ZA = [...AZ].reverse();
			await waitUntil(async () => same(await sidebarOrder(page), ZA), "the sidebar reads Z to A", SHORT).catch(() => undefined);
			if (!same(await sidebarOrder(page), ZA)) return `the sidebar reads ${JSON.stringify(await sidebarOrder(page))}`;
			if (!same(saves.slice(before), [{ mode: "name-desc" }])) return `the saves were ${JSON.stringify(saves.slice(before))}`;
			if ((await savedMode())?.mode !== "name-desc") return "the server keeps another order";
			await pageLink(page, "All rooms").click();
			await atRooms(page);
			await waitUntil(async () => same(await pageOrder(page), ZA), "All rooms reads Z to A", SHORT).catch(() => undefined);
			return same(await pageOrder(page), ZA) ? null : `All rooms reads ${JSON.stringify(await pageOrder(page))}`;
		});
		await row("a failed save shows the server's sentence in the menu, and the order stays", async () => {
			await page.route("**/api/settings/room-order", (route) => route.request().method() === "PUT" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: ROOM_ORDER_SAVE_FAILED_SENTENCE }) }) : route.fallback());
			try {
				await sortButton(page).click();
				await sortMenu(page).getByRole("menuitemradio", { name: ROOM_ORDER_LABELS.recent }).click();
				const alert = sortMenu(page).getByRole("alert");
				await alert.waitFor({ timeout: SHORT });
				const said = (await alert.innerText()).trim();
				const ticked = (await sortMenu(page).getByRole("menuitemradio", { checked: true }).innerText()).replace("✓", "").trim();
				return said === ROOM_ORDER_SAVE_FAILED_SENTENCE && ticked === ROOM_ORDER_LABELS["name-desc"] ? null : `the menu says ${JSON.stringify(said)}, ticked ${ticked}`;
			} finally {
				await page.unroute("**/api/settings/room-order");
				await page.keyboard.press("Escape");
			}
		});
		await row("All rooms being arranged for the first time, a row clicked keeps the move with one save", async () => {
			await pageLink(page, "All rooms").click();
			await atRooms(page);
			const before = saves.length;
			await page.locator(".room-sort-btn").click();
			await page.locator(".room-sort-menu").getByRole("menuitemradio", { name: ROOM_ORDER_LABELS.custom }).click();
			await arranging(page);
			if (saves.length !== before) return `opening arranging sent ${JSON.stringify(saves.slice(before))}`;
			const shown = await pageOrder(page);
			await page.locator("[data-arrange-slot]").filter({ has: page.locator("h2", { hasText: shown[0]! }) }).focus();
			await page.keyboard.press("ArrowRight");
			const moved = [shown[1]!, shown[0]!, ...shown.slice(2)];
			await waitUntil(async () => same(await pageOrder(page), moved), "the move shows", SHORT);
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			await waitUntil(() => saves.length > before, "the arrangement is saved", SHORT).catch(() => undefined);
			const sent = saves.slice(before);
			if (sent.length !== 1 || sent[0]!.mode !== "custom" || !same(sent[0]!.customOrder, moved.map((room) => ids[room]))) return `the saves were ${JSON.stringify(sent)}`;
			await waitUntil(async () => same(await sidebarOrder(page), moved), "the sidebar shows the move", SHORT).catch(() => undefined);
			return same(await sidebarOrder(page), moved) ? null : `the sidebar reads ${JSON.stringify(await sidebarOrder(page))}`;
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
		await row("All rooms being arranged, + New room clicked keeps the move, with Create a room open", async () => {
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

		/** Null when one save put the sidebar's rooms in the order `moved`, which it shows, with Custom ticked in ⇅. */
		const movedInSidebar = async (before: number, moved: string[]): Promise<RowResult> => {
			await waitUntil(() => saves.length > before, "the move is saved", SHORT).catch(() => undefined);
			const sent = saves.slice(before);
			if (sent.length !== 1 || sent[0]!.mode !== "custom" || !same(sent[0]!.customOrder, moved.map((room) => ids[room]))) return `the saves were ${JSON.stringify(sent)}`;
			await waitUntil(async () => same((await savedMode())?.customOrder, moved.map((room) => ids[room])), "the server keeps the move", SHORT).catch(() => undefined);
			await waitUntil(async () => same(await sidebarOrder(page), moved), "the sidebar shows the move", SHORT).catch(() => undefined);
			return same(await sidebarOrder(page), moved) ? null : `the sidebar reads ${JSON.stringify(await sidebarOrder(page))}`;
		};
		await row("a room dragged under another in the sidebar is one save, and ⇅ ticks Custom", async () => {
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
			await sortButton(page).click();
			const ticked = (await sortMenu(page).getByRole("menuitemradio", { checked: true }).innerText()).replace("✓", "").trim();
			await page.keyboard.press("Escape");
			return ticked === ROOM_ORDER_LABELS.custom ? null : `⇅ ticks ${ticked}`;
		});
		await row("Alt and an arrow on a room's row move it with one save, and the row keeps the focus", async () => {
			const shown = await sidebarOrder(page);
			const before = saves.length;
			await rowOf(page, shown[0]!).focus();
			await page.keyboard.press("Alt+ArrowDown");
			const wrong = await movedInSidebar(before, [shown[1]!, shown[0]!, ...shown.slice(2)]);
			if (wrong) return wrong;
			return (await rowOf(page, shown[0]!).evaluate((link) => link === document.activeElement)) ? null : "the focus left the row";
		});
		await row("Rooms folds and unfolds, and stays folded over a reload", async () => {
			const fold = side(page).getByRole("button", { name: "Rooms", exact: true });
			await fold.click();
			if ((await sidebarOrder(page)).length !== 0 || (await sortButton(page).count()) !== 0) return "folded, the rooms or ⇅ still show";
			await page.reload();
			await fold.waitFor({ timeout: 20_000 });
			await waitUntil(async () => (await fold.getAttribute("aria-expanded")) === "false" && (await fold.isEnabled()), "Rooms is still folded", SHORT).catch(() => undefined);
			const kept = await sidebarOrder(page);
			await fold.click();
			await waitUntil(async () => (await sidebarOrder(page)).length === ROOMS.length, "the rooms show again", SHORT).catch(() => undefined);
			return kept.length === 0 && (await sidebarOrder(page)).length === ROOMS.length ? null : `after the reload it listed ${kept.length} rooms, unfolded ${(await sidebarOrder(page)).length}`;
		});

		// --- The marks: one room waits for the person, another answers while the person is elsewhere.
		// The rooms open by their address here, as a row opens them, so what follows does not lean on the rows.
		const openByAddress = (target: Page, room: string) => target.evaluate((hash) => { window.location.hash = hash; }, `#/room/${ids[room]}`);
		await step("the room that asks", async () => {
			await openByAddress(page, ASKS);
			await inRoom(page, ASKS, ids[ASKS]);
			await page.locator("textarea").first().fill(`Please read the page. ${ASK_WORD}`);
			await sendFromBox(page);
			await page.locator(".ask-panel").waitFor({ timeout: 20_000 });
		});
		/** The dots on the button that shows the hidden sidebar: how many, whichever they are. */
		const toggleDots = (target: Page) => target.getByRole("button", { name: "Show sidebar" }).getByRole("img").count();
		/** The same button as a screen reader names it: the dot inside a named button is not read out. */
		const toggleName = async (target: Page) => (await target.getByRole("button", { name: "Show sidebar" }).getAttribute("aria-label")) ?? "";
		/** What the hidden sidebar's button shows, wide and at phone width, where it opens the drawer. */
		const toggleBoth = async (target: Page) => {
			const seen: { wide?: string; phone?: string } = {};
			await side(target).getByRole("button", { name: "Hide sidebar" }).click();
			try {
				await waitUntil(() => collapsed(target), "the sidebar hides", SHORT);
				seen.wide = `${await toggleDots(target)} dots, named ${JSON.stringify(await toggleName(target))}`;
			} finally {
				await target.getByRole("button", { name: "Show sidebar" }).click();
				await waitUntil(async () => !(await collapsed(target)), "the sidebar shows again", SHORT).catch(() => undefined);
			}
			await target.setViewportSize({ width: 390, height: 844 });
			try {
				await waitUntil(() => collapsed(target), "the drawer is closed", SHORT);
				await target.getByRole("button", { name: "Show sidebar" }).waitFor({ timeout: SHORT });
				seen.phone = `${await toggleDots(target)} dots, named ${JSON.stringify(await toggleName(target))}`;
			} finally {
				await target.setViewportSize({ width: 1440, height: 900 });
				await waitUntil(async () => !(await collapsed(target)), "the sidebar is back", SHORT).catch(() => undefined);
			}
			return seen;
		};
		await row("the open room's row shows no mark, even while it waits for the person", async () => {
			if ((await rowOf(page, ASKS).getAttribute("aria-current", { timeout: SHORT })) !== "page") return "the open room has no current row";
			const mark = await markOf(page, ASKS);
			return mark === null ? null : `it shows ${mark}`;
		});
		await row("while only the open room waits, its question is on screen: the Show sidebar button, wide and on the phone's drawer, carries no dot and no words of one", async () => {
			const seen = await toggleBoth(page);
			const want = `0 dots, named ${JSON.stringify("Show sidebar")}`;
			return seen.wide === want && seen.phone === want ? null : `the button reads ${JSON.stringify(seen)}`;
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
		await row("elsewhere: Needs your input on the waiting room's row, Answering on the answering one's, nothing on the open one's", async () => {
			await waitUntil(async () => (await markOf(page, ASKS)) === INPUT_NEEDED_DOT && (await markOf(page, HELD)) === ANSWERING_MARK, "the two marks show", 20_000).catch(() => undefined);
			const marks = { asks: await markOf(page, ASKS), held: await markOf(page, HELD), open: await markOf(page, FIRST), other: await markOf(page, MADE) };
			return same(marks, { asks: INPUT_NEEDED_DOT, held: ANSWERING_MARK, open: null, other: null }) ? null : `the rows read ${JSON.stringify(marks)}`;
		});
		await row("Answering is a grey dot that pulses, held still for a person who asks for less motion", async () => {
			const mark = rowOf(page, HELD).locator(".rooms-sidebar-mark");
			const drawn = () => mark.evaluate((element) => ({ animation: getComputedStyle(element).animationName, size: element.getBoundingClientRect().width, grey: getComputedStyle(element).backgroundColor !== "rgba(0, 0, 0, 0)" }));
			const moving = await drawn();
			let still: Awaited<ReturnType<typeof drawn>>;
			try {
				await page.emulateMedia({ reducedMotion: "reduce" });
				still = await drawn();
			} finally {
				await page.emulateMedia({ reducedMotion: null });
			}
			return moving.animation === "room-answering" && still.animation === "none" && [moving, still].every((dot) => dot.size === 8 && dot.grey) ? null : `it is drawn ${JSON.stringify({ moving, still })}`;
		});
		await row("folded, Rooms carries the waiting room's mark", async () => {
			const fold = side(page).getByRole("button", { name: "Rooms", exact: true });
			await fold.click();
			const mark = await side(page).locator(".rooms-sidebar-head .rooms-sidebar-mark").getAttribute("aria-label", { timeout: SHORT }).catch(() => null);
			await fold.click();
			return mark === INPUT_NEEDED_DOT ? null : `it carries ${JSON.stringify(mark)}`;
		});
		await row("the waiting room's dot is orange, says Needs your input as its tooltip, and stands 3:1 on the sidebar, light and dark", async () => {
			await page.evaluate(CONTRAST_SCRIPT);
			const dot = rowOf(page, ASKS).locator(".rooms-sidebar-mark");
			const title = await dot.getAttribute("title");
			if (title !== INPUT_NEEDED_DOT) return `its tooltip is ${JSON.stringify(title)}`;
			const wrong: string[] = [];
			try {
				for (const colorScheme of ["light", "dark"] as const) {
					await page.emulateMedia({ colorScheme });
					await settle(page, colorScheme);
					const { fill, stands } = await dot.evaluate((element) => ({ fill: getComputedStyle(element).backgroundColor, stands: (window as any).__sidebarContrast(element, "fill", 1) as number }));
					const [r, g, b] = (fill.match(/[\d.]+/g) ?? []).map(Number);
					const orange = r! > g! && g! > b! && r! - b! > 100;
					if (!orange || stands < 3) wrong.push(`${colorScheme}: ${fill}, ${stands.toFixed(2)}:1`);
				}
			} finally {
				await page.emulateMedia({ colorScheme: null });
			}
			return wrong.length ? `the dot is ${wrong.join("; ")}` : null;
		});
		await row("hidden, the Show sidebar button, wide and on the phone's drawer, carries the orange dot while another room waits, and its name says so", async () => {
			const seen = await toggleBoth(page);
			const right = (said?: string) => said?.startsWith("1 dots, named \"Show sidebar") && said.includes(INPUT_NEEDED_DOT);
			return right(seen.wide) && right(seen.phone) ? null : `the button reads ${JSON.stringify(seen)}`;
		});
		await row("a row under the pointer has a fill between the sidebar's and the current row's, light and dark", async () => {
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
					// Per channel, the hover fill sits between the sidebar and the current fill, moved off the sidebar toward the current fill and short of it.
					const between = [0, 1, 2].every((i) => Math.abs(hoverFill[i]! - sidebar[i]!) + 2 <= Math.abs(currentFill[i]! - sidebar[i]!)) && [0, 1, 2].reduce((moved, i) => moved + (hoverFill[i]! - sidebar[i]!) * Math.sign(currentFill[i]! - sidebar[i]!), 0) >= 3;
					if (!between) wrong.push(`${colorScheme}: sidebar ${sidebar.map(Math.round)}, current ${currentFill.map(Math.round)}, under the pointer ${hoverFill.map(Math.round)}`);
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
			window.Notification = class { static permission = "granted"; onclick = null; constructor(title) { window.__notified.push(title); } };
			document.hasFocus = () => false;
			document.documentElement.classList.add("desktop-app");
		})()`);
		const landed = waitUntil(async () => (await api("/api/persistent-agents")).body?.find?.((room: any) => room.id === ids[HELD])?.activeThread?.inFlight === false, "the held answer has landed", 30_000).then(() => null, (error: Error) => error.message);
		for (const answer of held.splice(0)) answer();
		/** A row's name weight and its mark's fill, as drawn. */
		const unseenLook = (room: string) => rowOf(page, room).evaluate((element) => ({ weight: Number(getComputedStyle(element.querySelector(".rooms-sidebar-name")!).fontWeight), dot: element.querySelector(".rooms-sidebar-mark") ? getComputedStyle(element.querySelector(".rooms-sidebar-mark")!).backgroundColor : null }));
		await row("once the answer lands unseen, its row says Answer ready: a lilac dot that stands 3:1 on the sidebar, light and dark, the room's name in bold", async () => {
			await waitUntil(async () => (await markOf(page, HELD)) === ANSWER_READY_MARK, "the row says Answer ready", 30_000).catch(() => undefined);
			const mark = await markOf(page, HELD);
			if (mark !== ANSWER_READY_MARK) return `the row reads ${mark}`;
			const look = await unseenLook(HELD);
			const lilac = look.dot === "rgb(104, 126, 213)";
			const plain = (await unseenLook(MADE)).weight;
			await page.evaluate(CONTRAST_SCRIPT);
			const dot = rowOf(page, HELD).locator(".rooms-sidebar-mark");
			const faint: string[] = [];
			try {
				for (const colorScheme of ["light", "dark"] as const) {
					await page.emulateMedia({ colorScheme });
					await settle(page, colorScheme);
					const stands = await dot.evaluate((element) => (window as any).__sidebarContrast(element, "fill", 1) as number);
					if (stands < 3) faint.push(`${colorScheme}: ${stands.toFixed(2)}:1`);
				}
			} finally {
				await page.emulateMedia({ colorScheme: null });
			}
			if (faint.length) return `the dot stands ${faint.join("; ")} on the sidebar`;
			return lilac && look.weight >= 600 && plain < 600 ? null : `the row is drawn ${JSON.stringify(look)}, a plain row's name weighs ${plain}`;
		});
		await row("inside another room no notice says it finished, and the system notification still names the room", async () => {
			try {
				const notices = await page.locator(".room-toast").allInnerTexts();
				const notified = await page.evaluate(() => (window as any).__notified as string[]);
				const said = notices.filter((notice) => notice.includes(HELD));
				return said.length === 0 && notified.some((title) => title.startsWith(HELD)) ? null : `the notices read ${JSON.stringify(notices)}, the system notified ${JSON.stringify(notified)}`;
			} finally {
				await page.evaluate(() => {
					document.hasFocus = (window as any).__hasFocus;
					document.documentElement.classList.remove("desktop-app");
				});
			}
		});
		await row("and its card on All rooms says Answer ready", async () => {
			const late = await landed;
			if (late) return late;
			await page.evaluate(() => { window.location.hash = "#/rooms"; });
			await atRooms(page);
			// The card's own words: what this row pins is the word itself.
			await waitUntil(async () => (await cardOf(page, HELD).locator(".door-handle .sr-only").allTextContents()).some((badge) => /ready/i.test(badge)), "the card is marked", 20_000).catch(() => undefined);
			const badges = await cardOf(page, HELD).locator(".door-handle .sr-only").allTextContents();
			return badges.includes("Answer ready") ? null : `the card reads ${JSON.stringify(badges)}`;
		});
		await row("while one room waits and another's answer is ready, the Show sidebar button says Needs your input", async () => {
			const seen = await toggleBoth(page);
			const want = `1 dots, named ${JSON.stringify(`Show sidebar. ${INPUT_NEEDED_DOT}`)}`;
			return seen.wide === want && seen.phone === want ? null : `the button reads ${JSON.stringify(seen)}`;
		});
		await step("answer the waiting room's question", async () => {
			await openByAddress(page, ASKS);
			await page.locator(".ask-panel").getByRole("button", { name: new RegExp(`^${NOT_NOW}`) }).click();
			await page.locator(".ask-panel").waitFor({ state: "detached", timeout: SHORT });
		});
		await row("hidden, the Show sidebar button, wide and on the phone's drawer, carries the lilac dot of a room whose answer is ready, and its name says so", async () => {
			await waitUntil(async () => (await markOf(page, ASKS)) === null && (await markOf(page, HELD)) === ANSWER_READY_MARK, "only the ready room is marked", SHORT).catch(() => undefined);
			const seen = await toggleBoth(page);
			const want = `1 dots, named ${JSON.stringify(`Show sidebar. ${ANSWER_READY_MARK}`)}`;
			if (seen.wide !== want || seen.phone !== want) return `the button reads ${JSON.stringify(seen)}`;
			// The button's dot is the row's own lilac.
			await side(page).getByRole("button", { name: "Hide sidebar" }).click();
			try {
				const fill = await page.getByRole("button", { name: "Show sidebar" }).getByRole("img").evaluate((element) => getComputedStyle(element).backgroundColor);
				const own = (await unseenLook(HELD)).dot;
				return fill === own ? null : `the button's dot is ${fill}, the row's ${own}`;
			} finally {
				await page.getByRole("button", { name: "Show sidebar" }).click();
				await waitUntil(async () => !(await collapsed(page)), "the sidebar shows again", SHORT).catch(() => undefined);
			}
		});
		await row("opened, the room's lilac dot and bold name are gone, and stay gone once the person leaves it, also when a read of the rooms the server answered before the opening reaches the page only then", async () => {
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
				return mark === null && look.weight < 600 ? null : `the row reads ${mark}, drawn ${JSON.stringify(look)}`;
			} finally {
				letGo();
				looked();
				// A read still held when its handler goes is let through by the browser, and answering it then fails.
				over = true;
				await Promise.allSettled(answering);
				await page.unroute(rooms, throughRooms);
			}
		});
		await row("with no room waiting and the ready one opened, the Show sidebar button carries no dot", async () => {
			await waitUntil(async () => (await markOf(page, ASKS)) !== INPUT_NEEDED_DOT, "the waiting room's dot goes", SHORT).catch(() => undefined);
			await side(page).getByRole("button", { name: "Hide sidebar" }).click();
			try {
				await waitUntil(() => collapsed(page), "the sidebar hides", SHORT);
				const dots = await toggleDots(page);
				return dots === 0 ? null : `the button carries ${dots} dots`;
			} finally {
				await page.getByRole("button", { name: "Show sidebar" }).click();
				await waitUntil(async () => !(await collapsed(page)), "the sidebar shows again", SHORT).catch(() => undefined);
			}
		});

		// --- Archived.
		await row("Archived is folded with its count; its row opens All rooms with Archived open at that room, focused", async () => {
			const fold = side(page).getByRole("navigation", { name: "Archived" }).getByRole("button");
			const folded = await fold.getAttribute("aria-expanded");
			const count = (await fold.innerText()).replace(/\s+/g, " ").trim();
			if (folded !== "false" || count !== "Archived 1") return `the fold reads ${JSON.stringify(count)}, expanded ${folded}`;
			await fold.click();
			await rowOf(page, GONE).click();
			await atRooms(page);
			const archivedRow = page.locator(`.archived-room-row[data-room-id="${ids[GONE]}"]`);
			await archivedRow.waitFor({ timeout: SHORT });
			await waitUntil(() => archivedRow.evaluate((element) => element === document.activeElement), "the archived row takes the focus", SHORT).catch(() => undefined);
			return (await archivedRow.evaluate((element) => element === document.activeElement)) ? null : "the archived row does not have the focus";
		});
		await row("on a slow computer, the archived row still opens All rooms with Archived open at that room, focused", async () => {
			await rowOf(page, FIRST).click();
			await inRoom(page, FIRST, ids[FIRST]);
			const fold = side(page).getByRole("navigation", { name: "Archived" }).getByRole("button");
			if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
			// Chromium's CPU slowed six times from the click until All rooms shows, as a busy computer draws the page.
			const cdp = await context.newCDPSession(page);
			try {
				await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
				await rowOf(page, GONE).click();
				await atRooms(page);
			} finally {
				await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
				await cdp.detach();
			}
			const archivedRow = page.locator(`.archived-room-row[data-room-id="${ids[GONE]}"]`);
			await archivedRow.waitFor({ timeout: SHORT });
			await waitUntil(() => archivedRow.evaluate((element) => element === document.activeElement), "the archived row takes the focus", SHORT).catch(() => undefined);
			return (await archivedRow.evaluate((element) => element === document.activeElement)) ? null : "the archived row does not have the focus";
		});
		await row("the archived row's name reads 4.5:1 at rest and under the pointer, light and dark", async () => {
			await page.evaluate(CONTRAST_SCRIPT);
			const archived = side(page).locator(".rooms-sidebar-row.is-archived").first();
			const low: string[] = [];
			try {
				for (const colorScheme of ["light", "dark"] as const) {
					await page.emulateMedia({ colorScheme });
					await page.mouse.move(800, 5);
					await settle(page, colorScheme);
					const rest = await archived.evaluate((element) => (window as any).__sidebarContrast(element, "text") as number);
					await archived.hover();
					await settle(page);
					const pointed = await archived.evaluate((element) => (window as any).__sidebarContrast(element, "text") as number);
					if (rest < 4.5) low.push(`${colorScheme} at rest ${rest.toFixed(2)}`);
					if (pointed < 4.5) low.push(`${colorScheme} under the pointer ${pointed.toFixed(2)}`);
				}
			} finally {
				await page.emulateMedia({ colorScheme: null });
				await page.mouse.move(800, 5);
			}
			return low.length ? `it reads ${low.join(", ")}` : null;
		});
		await row("an archived row clicked while arranging keeps the moves and opens Archived at that room", async () => {
			const before = tsaves.length;
			await arrangeAgain();
			await arranging(tp);
			const shown = await pageOrder(tp);
			await tp.locator("[data-arrange-slot]").filter({ has: tp.locator("h2", { hasText: shown[0]! }) }).focus();
			await tp.keyboard.press("ArrowRight");
			const moved = [shown[1]!, shown[0]!, ...shown.slice(2)];
			await waitUntil(async () => same(await pageOrder(tp), moved), "the move shows", SHORT);
			const fold = side(tp).getByRole("navigation", { name: "Archived" }).getByRole("button");
			if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
			await rowOf(tp, GONE).click();
			await waitUntil(() => tsaves.length > before, "the arrangement is saved", SHORT).catch(() => undefined);
			const sent = tsaves.slice(before);
			if (sent.length !== 1 || !same(sent[0]!.customOrder, moved.map((room) => ids[room]))) return `the saves were ${JSON.stringify(sent)}`;
			await waitUntil(async () => (await tp.locator(".room-arrange-done").count()) === 0, "arranging ends", SHORT).catch(() => undefined);
			if ((await tp.locator(".room-arrange-done").count()) !== 0) return "arranging is still open";
			const archivedRow = tp.locator(`.archived-room-row[data-room-id="${ids[GONE]}"]`);
			return (await archivedRow.waitFor({ timeout: SHORT }).then(() => true, () => false)) ? null : "Archived does not open at the room";
		});
		await closeContext(touchContext);
		/** Makes a room through the sidebar's + New room and returns its id once the server lists it. */
		const madeFromSidebar = async (name: string, submit: () => Promise<void> = async () => {}) => {
			await side(page).getByRole("button", { name: "New room", exact: true }).click();
			const dialog = page.getByRole("dialog", { name: "Create room" });
			await dialog.waitFor({ timeout: SHORT });
			await dialog.getByRole("textbox", { name: "Room name" }).fill(name);
			await dialog.getByRole("textbox", { name: "Your name" }).fill("Synthetic User");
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
		await row("a card's Enter clicked while the room made is opening leaves that room and its draft as they were", async () => {
			await pageLink(page, "All rooms").click();
			await atRooms(page);
			const hold = await holdNewRoomSave(Object.values(ids));
			const draft = "a draft the late room must not take either";
			try {
				await madeFromSidebar(CARDED, async () => {
					await hold.reached();
					await cardOf(page, MADE).getByRole("link").click().catch(async (error) => { throw showing(error, await cardScene(page, MADE)); });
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
		await row("a row from a room to a room that can't open now leaves All rooms at its own address", async () => {
			await rowOf(page, MADE).click();
			await inRoom(page, MADE, ids[MADE]);
			// The late room's model leaves the AI setup, so the room can't open until another is chosen.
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
				// Ending on All rooms is coming there: Archived is read again.
				const archivedRead = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/persistent-agents/archived", { timeout: SHORT }).then(() => true, () => false);
				await rowOf(page, LATE).click();
				await atRooms(page);
				await waitUntil(() => location(page) === "#/rooms", "the address follows to All rooms", SHORT).catch(() => undefined);
				if (location(page) !== "#/rooms") return `All rooms shows at ${location(page)}`;
				return (await archivedRead) ? null : "Archived was not read on ending at All rooms";
			} finally {
				writeModels(agentDir, appRoot, gatewayPort, true);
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
		await row("dragged, the sidebar's right edge sets its width, never under 232 or over 420", async () => {
			await openByAddress(page, FIRST);
			await inRoom(page, FIRST, ids[FIRST]);
			const widths = { at: await width(page), narrowest: await dragTo(100), widest: await dragTo(700), between: await dragTo(330) };
			const main = await page.locator("main.main").boundingBox();
			return widths.at === 260 && widths.narrowest === 232 && widths.widest === 420 && Math.abs(widths.between - 330) <= 1 && main !== null && Math.abs(main.x - widths.between) <= 1 ? null : `the widths were ${JSON.stringify(widths)}, the room starts at ${main?.x}`;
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
		await closeContext(context);

		// --- A view-only device.
		const viewOnly = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await viewOnly.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "read-only", sharedServer: false }) }));
		const viewPage = await viewOnly.newPage();
		await openAppHome(viewPage, baseUrl);
		await row("a view-only device sees the rooms with no + New room and no ⇅", async () => {
			await rowOf(viewPage, FIRST).waitFor({ timeout: SHORT });
			const listed = (await sidebarOrder(viewPage)).length;
			const rooms = ((await api("/api/persistent-agents")).body ?? []).length;
			const made = await side(viewPage).getByRole("button", { name: "New room", exact: true }).count();
			const sort = await sortButton(viewPage).count();
			return listed === rooms && made === 0 && sort === 0 ? null : `${listed} rows of ${rooms} rooms, ${made} + New room, ${sort} ⇅`;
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
			if (!box || box.x < -1 || box.width < 200) return `the open drawer sits at ${JSON.stringify(box)}`;
			await close();
			await waitUntil(() => collapsed(phonePage), `${how} closes the drawer`, SHORT).catch(() => undefined);
			return (await collapsed(phonePage)) ? null : `${how} leaves the drawer open`;
		};
		const dim = () => phonePage.mouse.click(375, 600);
		for (const where of ["All rooms", "a room"] as const) {
			if (where === "a room") await step("into a room on the phone", async () => {
				await drawerCloses("a row", () => rowOf(phonePage, FIRST).click());
				await inRoom(phonePage, FIRST, ids[FIRST]);
			});
			await row(`phone, ${where}: the drawer starts closed, opens from the top left, and the dim closes it`, () => drawerCloses("the dim", dim));
			await row(`phone, ${where}: Escape closes it`, () => drawerCloses("Escape", () => phonePage.keyboard.press("Escape")));
		}
		await row("phone: the drawer's button, ⇅, the fold, the rows and New room are a finger's size, and ⇅ takes no tap meant for the first row", async () => {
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
			await phonePage.getByRole("button", { name: "Show sidebar" }).first().click();
			try {
				await side(phonePage).getByRole("button", { name: "Order of your rooms" }).waitFor({ timeout: SHORT });
				await waitUntil(async () => (await side(phonePage).boundingBox())?.x === 0, "the drawer has slid fully in", SHORT);
				// No named functions in here: the script's loader would name them with a helper the page doesn't have.
				const sizes = await phonePage.evaluate(() => {
					const sortBox = document.querySelector(".rooms-sidebar-sort-btn")?.getBoundingClientRect();
					const foldBox = document.querySelector('nav[aria-label="Archived"] .rooms-sidebar-fold')?.getBoundingClientRect();
					const short = [...document.querySelectorAll("aside.rooms-sidebar a.rooms-sidebar-row, aside.rooms-sidebar .rooms-sidebar-sort-btn, aside.rooms-sidebar .product-nav .list-btn")].map((element) => [String(element.textContent).trim() || String(element.getAttribute("aria-label")), element.getBoundingClientRect().height] as const).filter(([, height]) => height < 44);
					const first = document.querySelector('aside.rooms-sidebar nav[aria-labelledby="rooms-sidebar-rooms"] a.rooms-sidebar-row');
					const at = first?.getBoundingClientRect();
					const hit = at ? document.elementFromPoint(at.right - 4, at.top + 4) : null;
					return { sort: sortBox ? [sortBox.width, sortBox.height] : null, fold: foldBox ? foldBox.height : null, cornerTap: !hit ? "nothing" : first!.contains(hit) ? "the row" : String(hit.className || hit.tagName), short };
				});
				if (!sizes.sort || sizes.sort[0]! < 44 || sizes.sort[1]! < 44) return `⇅ is ${sizes.sort?.join("x")}`;
				if (sizes.fold === null || sizes.fold < 44) return `the Archived fold is ${sizes.fold} high`;
				if (sizes.short.length) return `under 44 high: ${sizes.short.map(([what, height]) => `${what} ${height}`).join(", ")}`;
				const openMiss = await missed("Hide sidebar");
				if (openMiss) return openMiss;
				return sizes.cornerTap === "the row" ? null : `a tap on the first row's top right corner lands on ${sizes.cornerTap}`;
			} finally {
				await phonePage.keyboard.press("Escape");
			}
		});
		await row("phone: Arrange… in ⇅'s menu, in a room, closes the drawer and opens All rooms arranging", async () => {
			await phonePage.evaluate((hash) => { window.location.hash = hash; }, `#/room/${ids[FIRST]}`);
			await inRoom(phonePage, FIRST, ids[FIRST]);
			await phonePage.getByRole("button", { name: "Show sidebar" }).first().click();
			await sortButton(phonePage).click();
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
