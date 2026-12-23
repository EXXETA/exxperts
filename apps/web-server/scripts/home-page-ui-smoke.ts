// Home in the browser, as a person uses it with a mouse, the keyboard and a
// finger:
// P1  a room with an answer waiting heads Home ("One room is waiting for you") with its last line; every open item
//     shows under its room, counted; the coming task shows with its room
// P2  a tick marks an item done where it is saved and the count drops; a second tick opens it again
// P4  with one room picked, the box writes into that room: the message is sent there and answered
// P5  the keyboard: Space on a tick marks it, and a second Space opens it again
// P6  a finger: a tap on a tick does what a click does
// P7  the waiting row and the coming task each open their room
// P8  Ask your rooms: opening Home and picking a model send nothing; the model picked answers the question and its
//     follow-up, also when its save is still on its way as the chat opens and reads the model saved before it
//     [control: the model saved before the pick is another one, which the read brings back]
// P9  a device that can only view, where entering a room is refused: Home's waiting row opens that room's notes to
//     read and sends nothing [control: P7, this computer enters the room from it]
// P10 the same device: a door on All rooms opens that room's notes to read, for a room with notes and nothing on Home,
//     and sends nothing [control: this computer enters the room]
// P11 a phone's keyboard open under Ask your rooms on Home leaves its box and Send on the screen, where the box sits
//     near the top [control: the box is where it was before the keyboard]
// P12 two picks of Ask your rooms' model, the first one's save held until the second is made: the model kept, after a
//     reload, is the second [control: the first pick's save, held, is on its way when the second is made]
// P13 a second tick on an item while its first one's save is on its way changes nothing and sends nothing: the item
//     shows and is kept as that save made it, and once it answers a tick opens it again [control: the first tick's
//     save, held, is on its way when the second is made, and the tick says it can't be changed]
// P14 an item ticked done here and opened again elsewhere shows open and counted, once Home reads again
//     [control: it showed done until then]
// P15 a kept model for Ask your rooms that can't be read: the menu asks to pick a model, and a pick is kept
// P16 while the kept model is still being read, or its read failed, the menu stays out: it never asks for a pick
//     the server didn't ask for, and the model kept shows once its read answers
//     [control: the menu named the model kept before the damage]
// P20 Home's words sent into a room whose box asks another room: they go to the room, and the draft comes back
//     whole, its room on its label
// P21 the same, left before the words can go: back in the room, the draft is whole with its label and nothing was
//     sent; Home's words wait for the room, and land in its box once it no longer asks another room
// P21b the same, the page hidden while the words wait for the room: they still go, and the draft comes back whole
// P22 Home's words sent into a room that fails to open: they wait for it, and its next open puts them in its box
//     unsent
// P23 Home's words sent into a room whose box asks another room, and the room's new conversation can't be saved:
//     its next open shows the draft whole, a leave keeps what its box holds then, and Home's words land there
// P24 on a 360px phone, "Rooms to ask" with a room whose name is long stays on the screen within the page's side
//     margins, the mark of the room picked included
// P25 two picks of Ask your rooms' model, the first one's answer read only after the second's save has answered: the
//     menu names the second, the server keeps it, and the next question goes to it [control: the first pick's answer,
//     held, is being read when the second is made]
// P26 two picks of Ask your rooms' model whose saves are both refused, the first held until the second is made: the menu
//     names the model the server keeps, and the next question goes to it [control: the first pick's save, held, is on
//     its way when the second is made]
// P27 a pick whose save the server keeps but whose answer never reaches the page: the menu names the model the server
//     keeps, and the next question goes to it [control: the server kept the pick]
// P28 Home's words waiting for a room whose open failed, the room archived elsewhere and deleted forever from this
//     page's archive: a new room made in another window that takes its name and address opens with an empty box
//     [control: P22]
// P29 with one room picked, a suggested question goes into that room and leaves another draft in Home's box
//     [control: the room gets the suggestion alone]
// P30 ticks on an item while its first one's save is held, Home left and opened again between them: only the first
//     is sent, the item is kept done, as Home showed it, and Home read again lists it no more [control: the first
//     save, held, is on its way when the second and third ticks are made]
// P31 a Home read held with what the server had before a tick lands after newer reads: the done item stays off the
//     list, not counted [control: the newer reads took it off]
// P32 a room deleted forever from this page's archive and made again at its address elsewhere: back on Home, while
//     Home's read is held and after one fails, none of the old room's open items shows under the new room
//     [control: they showed before, and another room's items still show from Home's last read]
// P34 Delete forever asks with what goes and what stays: the room and everything in it, while answers in Ask your rooms
//     can stay until Clear chat
// P33 ticks on an item made while a save whose answer is held is on its way, the room then deleted forever and made
//     again at its address with an item of the same id: once the answer comes, no tick is sent, and the new item stays open
//     [control: the first tick's save reached the old room and its answer was held]
// P35 an open item Home has shown, forgotten while the page is in its room: back on Home, while Home's read is held
//     and after one fails, the item's words show nowhere [control: they showed before, and another room's item still
//     shows from Home's last read]
// P36 an item ticked while its last save is on its way, its answer held, then the page loaded again: the server keeps
//     what the tick showed [control: the first tick's save reached the server and the server keeps it done]
// P37 an item ticked done, then ticked open again while Home reads again before that save reaches the server: once
//     the save has answered, the item shows open on Home with no other read [control: Home's read without the item
//     answered first, and the server keeps the item open]
// P38 Delete forever's answer held until a new room made here has taken the deleted room's name and address, and words
//     were left unsent in it: once the answer comes, the new room opens with those words in its box
//     [control: they were there when it opened again before the answer came]
// P39 the mac app: an Ask your rooms chat scrolled to its end keeps "← Home" and "Clear chat" where a click presses
//     them, not where it drags the window [control: the chat has scrolled under its head]
// P40 on All rooms a room used here says when under its name ("Used just now"), and a room never used says nothing;
//     a door's room name is in Sen, the app's text face
//     [control: the server has a last use for the first and none for the second]
// P41 back on Home after questions in Ask your rooms, nothing under the box shows the last one; the next question
//     opens the same chat with the earlier ones above it [control: the kept chat holds them, and Home has read it]
// P42 on a shared server at 320px with a finger, a tap on the right edge of a door's Maintain opens Maintain and a tap
//     on its Room settings gear opens Room settings; the gear sits in a row of its own, under Maintain and the memory
//     meter [control: Maintain can be pressed]
// P43 words left unsent in a room, the room archived elsewhere, Delete forever from here done on the server with its
//     answer lost, and a room made again elsewhere at the same address: that room opens with an empty box
//     [control: the words waited in the box before]
// P44 the same words, the room archived and then restored elsewhere: it opens with the words left in it
//     [control: as P43's]
// P45 the page loaded at an address that names no page ("#/constructor" too), or moved to one ("#/valueOf"), shows Home,
//     and the address stays as typed until the person moves on: moved to from Home or from an open room, Back finds it
//     there, and Back from it reopens the room [control: the old name "#/memory" becomes Home's own address, "#/"]
// P46 an item on Home carries its tick and its words and nothing else, no "Start": with the mouse over it, with the
//     keyboard on it, done, and on a phone [control: its tick and words are there]
//
// Browser smoke: a real server, a synthetic provider, Chromium.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type Request, type Route } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { waitEvery } from "./smoke-wait.js";
import { keepARoute } from "./smoke-keep-route.js";
import { DELETE_FOREVER_WHAT_GOES } from "../../web-ui/src/memory-surface-copy.js";
import { OPEN_EVERY_TOPIC } from "./memory-panel-smoke-parts.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
function ok(id: string, what: string): void {
	console.log(`  ok  ${id}: ${what}`);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("home page ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-home-page-ui-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
// Every product file this script writes goes into the test home, never into a state folder the shell names.
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

// The model: every call answers the same words, and is counted.
const calls: string[] = [];
const provider = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		calls.push(body);
		const sse = (event: string, payload: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse("message_start", { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-fake", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
		sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Answer from the model." } });
		sse("content_block_stop", { type: "content_block_stop", index: 0 });
		sse("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
		sse("message_stop", { type: "message_stop" });
		res.end();
	});
});
await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
const MODEL = { provider: "fake-claude", model: "claude-fake" };
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
	providers: { "fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`, api: "anthropic-messages", models: ["claude-fake", "claude-fake-two"].map((id) => ({ id, name: id === "claude-fake" ? "Claude Fake" : "Claude Fake Two", input: ["text"], contextWindow: 200000, maxTokens: 16000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })) } },
}), { mode: 0o600 });
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }), { mode: 0o600 });
fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake", "claude-fake-two"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" }] }), { mode: 0o600 });
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }), { mode: 0o600 });

const agents = await import("../src/persistent-agents.js");
const roomModels = await import("../src/room-models.js");
const threads = await import("../src/persistent-agent-threads.js");
const turns = await import("../src/persistent-agent-turns.js");
const room = (name: string): string => {
	const id = agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(id, { conversation: MODEL });
	return id;
};
const brief = room("Client Brief");
const harbor = room("Harbor");
// Garden has a note, and nothing that Home lists.
const garden = room("Garden");
const GARDEN_NOTE = "The hedge is cut in March.";
// Harbor's answer landed while nobody was in it: it waits for the person.
threads.writePersistentAgentThread(harbor, "pi_harbor", { state: "standby", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: "Is the berth free?", ts: 1 }, { kind: "assistant", id: "a1", text: "The berth is free on Friday.", ts: 2 }] } as any);
threads.writePersistentAgentRuntimeState(harbor, { state: "standby", activeThreadId: "pi_harbor", model: MODEL } as any);
turns.recordPersistentAgentUnseenLandedAnswer(harbor, { threadId: "pi_harbor", turnId: "t1", terminalReason: "completed", origin: "detached-turn" });

// P47 with no open item in any room, Home shows no Open items card and Coming up takes the row's whole width
//     [control: with items, Open items shows and Coming up stands beside it]
let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
const ask = async (method: string, route: string, body?: unknown): Promise<any> => {
	const res = await authedFetch(`${baseUrl}${route}`, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
	const text = await res.text();
	assert(res.ok, `${method} ${route}: ${res.status} ${text}`);
	return text ? JSON.parse(text) : null;
};
const ITEMS = ["Send Anna the budget", "Book the kickoff", "Draft the venue plan"];
const openItems = async (): Promise<string[]> => ((await ask("GET", "/api/home")).open.find((one: any) => one.roomId === brief)?.items ?? []).map((item: any) => item.text);
const boxOf = (page: Page) => page.locator(".composer-box textarea").first();
const inRoom = async (page: Page, id: string, label: string) => {
	await waitUntil(async () => (await page.evaluate(() => location.hash)) === `#/room/${id}`, `${label}: the room's address`);
	await boxOf(page).waitFor({ timeout: 20_000 });
};
/** Home on a fresh page, its cards read. */
async function openHome(page: Page): Promise<void> {
	await openAppHome(page, baseUrl);
	await page.evaluate(() => { location.hash = "#/"; });
	await page.locator(".home-open .home-group").first().waitFor({ timeout: 20_000 });
}
const item = (page: Page, text: string) => page.locator(".home-group li").filter({ hasText: text });
const count = (page: Page) => page.locator(".home-open h2 span").textContent().then((text) => Number(text ?? 0));
/** P46: an item shows its tick and its words, and nothing else rides on it. */
const itemsCarryOnlyTickAndWords = async (page: Page, label: string) => {
	const rows = await page.locator(".home-open .home-group li").evaluateAll((items) => items.map((one) => ({
		words: one.querySelector(".home-item-words")?.textContent ?? "",
		tick: one.querySelector(".home-tick") !== null,
		other: [...one.children].filter((child) => !child.matches(".home-tick, .home-item-words")).map((child) => child.outerHTML),
		start: /\bStart\b/.test(`${(one as HTMLElement).innerText} ${[...one.querySelectorAll("[aria-label], [title]")].map((child) => `${child.getAttribute("aria-label")} ${child.getAttribute("title")}`).join(" ")}`),
	})));
	assert(rows.length > 0 && rows.every((row) => row.words !== "" && row.tick), `[control] P46: ${label}: each item shows its tick and its words, got ${JSON.stringify(rows)}`);
	const carried = rows.filter((row) => row.other.length > 0 || row.start);
	assert(carried.length === 0, `P46: ${label}: an item carries nothing but its tick and its words, no Start, got ${JSON.stringify(carried)}`);
};

/** A paired phone that can only view: the server refuses what it would write, as it refuses every write from it. */
async function viewOnlyPhone() {
	const phone = await browser!.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	// The notes it opens show under topics that start folded: it opens each, as a reader does.
	await phone.addInitScript(OPEN_EVERY_TOPIC);
	const viewer = await phone.newPage();
	await viewer.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "read-only", sharedServer: false }) }));
	const writes: string[] = [];
	await viewer.route("**/api/**", (route) => {
		const method = route.request().method();
		if (method === "GET" || new URL(route.request().url()).pathname === "/api/whats-new/seen") return route.fallback();
		writes.push(`${method} ${new URL(route.request().url()).pathname}`);
		return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ code: "remote_read_only", error: "This device can only view." }) });
	});
	return { phone, viewer, writes };
}

try {
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	await waitForServer(server, baseUrl, { tries: 100 });
	for (const text of ITEMS) await ask("POST", `/api/persistent-agents/${brief}/memory/entries`, { kind: "item", text });
	await ask("POST", `/api/persistent-agents/${garden}/memory/entries`, { topic: "Garden", kind: "fact", text: GARDEN_NOTE, newTopic: true });
	await ask("POST", `/api/persistent-agents/${brief}/schedules`, { name: "Weekly summary", type: "once", schedule: "+30m", prompt: "Write the weekly summary.", enabled: true });
	browser = await chromium.launch();

	// --- A device that can only view, on Home ------------------------------------------
	{
		const { phone, viewer, writes } = await viewOnlyPhone();
		await openHome(viewer);
		const harborRow = viewer.locator(".home-waiting .home-waits").filter({ hasText: "Harbor" });
		await harborRow.tap();
		await viewer.locator(".memory-panel-alone").waitFor({ timeout: 15_000 }).catch(() => { throw new Error(`P9: Harbor's notes are not open to read, at ${viewer.url()}`); });
		assert((await viewer.evaluate(() => location.hash)) === "#/", "P9: the phone stays on Home");
		assert(writes.length === 0, `P9: opening the notes sends no write, got ${JSON.stringify(writes)}`);
		ok("P9", "a device that can only view opens a waiting room's notes from Home, sending nothing");
		await closeContext(phone);
	}

	// --- A mouse -----------------------------------------------------------------
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await keepARoute(context);
		const page = await context.newPage();
		await openHome(page);
		await page.getByRole("heading", { level: 1, name: "One room is waiting for you" }).waitFor({ timeout: 15_000 });
		const waiting = page.locator(".home-waiting .home-waits");
		assert(await waiting.count() === 1 && (await waiting.locator("strong").textContent()) === "Harbor" && (await waiting.locator("span").textContent()) === "The berth is free on Friday.", `the waiting row: Harbor and its last line, got ${JSON.stringify(await waiting.allTextContents())}`);
		assert((await page.locator(".home-group-room").allTextContents()).join() === "Client Brief", "the items stand under their room's name");
		assert((await page.locator(".home-group .home-item-words").allTextContents()).sort().join() === [...ITEMS].sort().join() && await count(page) === 3, "the three items, counted");
		const coming = page.locator(".home-coming-run");
		assert(await coming.count() === 1 && (await coming.locator("strong").textContent()) === "Weekly summary" && (await coming.locator("span").textContent()) === "Client Brief" && /^Today at \d\d:\d\d$|^Tomorrow at \d\d:\d\d$/.test((await coming.locator("small").textContent()) ?? ""), `the coming task, its time and its room, got ${JSON.stringify(await coming.textContent())}`);
		assert(calls.length === 0, `opening Home asks no model, got ${calls.length} calls`);
		ok("P1", "a waiting room heads Home with its last line; the open items under their room, counted; the coming task with its room");

		const budget = item(page, ITEMS[0]);
		await budget.hover();
		await itemsCarryOnlyTickAndWords(page, "the mouse over an open item, at desktop width");
		await budget.locator(".home-tick").click();
		await waitUntil(async () => (await budget.locator(".home-tick").getAttribute("aria-checked")) === "true" && await count(page) === 2, "the tick marks it done and the count drops");
		await itemsCarryOnlyTickAndWords(page, "a done item, the mouse over it");
		await waitUntil(async () => !(await openItems()).includes(ITEMS[0]), "the item is saved as done");
		await budget.locator(".home-tick").click();
		await waitUntil(async () => (await budget.locator(".home-tick").getAttribute("aria-checked")) === "false" && await count(page) === 3, "a second tick opens it again");
		await waitUntil(async () => (await openItems()).includes(ITEMS[0]), "the item is saved as open again");
		ok("P2", "a tick marks an item done where it is saved and the count drops; a second tick opens it again");

		// The first tick's save held; a tick made meanwhile is not taken.
		{
			let heldTick: Route | undefined;
			let ticksDone = 0;
			const isTick = (request: { method(): string; url(): string }) => request.method() === "PUT" && /\/memory\/entries\/[^/]+$/.test(new URL(request.url()).pathname);
			await page.route(/\/memory\/entries\/[^/?]+$/, (route) => (isTick(route.request()) && !heldTick ? void (heldTick = route) : route.fallback()));
			// Only this row's saves count: a save P2 made may still be answering.
			const ticks = new Set<Request>();
			const sent = (request: Request) => { if (isTick(request)) ticks.add(request); };
			const answered = (response: { request(): Request }) => { if (ticks.has(response.request())) ticksDone += 1; };
			page.on("response", answered);
			page.on("request", sent);
			await budget.locator(".home-tick").click();
			await waitUntil(() => heldTick !== undefined, "[control] P13: the first tick's save is on its way");
			await waitUntil(async () => (await budget.locator(".home-tick").getAttribute("aria-disabled")) === "true", "[control] P13: while its save is on its way, the tick says it can't be changed");
			// A click on the tick while it waits reaches the page as a person's would: the test does not wait for it to clear.
			await budget.locator(".home-tick").click({ force: true });
			await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
			assert((await budget.locator(".home-tick").getAttribute("aria-checked")) === "true" && ticks.size === 1, `P13: a second tick while the first one's save is on its way changes nothing and sends nothing, got ${await budget.locator(".home-tick").getAttribute("aria-checked")} and ${ticks.size} sent`);
			await heldTick!.continue();
			await waitUntil(() => ticksDone === 1, "P13: the first tick's save has answered");
			await waitUntil(async () => (await budget.locator(".home-tick").getAttribute("aria-disabled")) === null, "P13: once its save has answered, the item can be ticked again");
			assert((await budget.locator(".home-tick").getAttribute("aria-checked")) === "true" && !(await openItems()).includes(ITEMS[0]), "P13: the item is kept done, as Home shows it");
			await budget.locator(".home-tick").click();
			await waitUntil(async () => (await openItems()).includes(ITEMS[0]) && (await budget.locator(".home-tick").getAttribute("aria-checked")) === "false", "P13: the next tick opens it again, shown and kept");
			page.off("response", answered);
			page.off("request", sent);
			await page.unroute(/\/memory\/entries\/[^/?]+$/);
			ok("P13", "a second tick on an item while its first one's save is on its way changes nothing and sends nothing: the item shows and is kept as that save made it, and once it answers a tick opens it again");
		}

		{
			const id = ((await ask("GET", "/api/home")).open.find((one: any) => one.roomId === brief)?.items ?? []).find((one: any) => one.text === ITEMS[0])?.id as string;
			assert(id, "[setup] P14: the item's id");
			await budget.locator(".home-tick").click();
			await waitUntil(async () => !(await openItems()).includes(ITEMS[0]), "[setup] P14: the item is saved as done");
			// Done here, too: until the tick's answer reaches this page, Home keeps it over a read sent before that answer.
			await waitUntil(async () => (await budget.locator(".home-tick").getAttribute("aria-disabled")) === null, "[setup] P14: the tick's save has answered here");
			await ask("PUT", `/api/persistent-agents/${brief}/memory/entries/${encodeURIComponent(id)}`, { status: "open" });
			assert((await budget.locator(".home-tick").getAttribute("aria-checked")) === "true", "[control] P14: until Home reads again, it shows done");
			// Home reads again as the tab is shown.
			await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
			await waitUntil(async () => (await budget.locator(".home-tick").getAttribute("aria-checked")) === "false" && await count(page) === 3 && await budget.locator(".home-item-words").count() === 1, "P14: opened again elsewhere, it shows open and counted");
			ok("P14", "an item ticked done here and opened again elsewhere shows open and counted once Home reads again");
		}

		// P30: the first tick's save held; a second tick, Home left and opened again, and a third tick.
		{
			const budgetId = ((await ask("GET", "/api/home")).open.find((one: any) => one.roomId === brief)?.items ?? []).find((one: any) => one.text === ITEMS[0])?.id as string;
			assert(budgetId, "[setup] P30: the item's id");
			let heldTick: Route | undefined;
			let ticksDone = 0;
			const isTick = (request: { method(): string; url(): string }) => request.method() === "PUT" && /\/memory\/entries\/[^/]+$/.test(new URL(request.url()).pathname);
			await page.route(/\/memory\/entries\/[^/?]+$/, (route) => (isTick(route.request()) && !heldTick ? void (heldTick = route) : route.fallback()));
			const ticks = new Set<Request>();
			const sent = (request: Request) => { if (isTick(request)) ticks.add(request); };
			const answered = (response: { request(): Request }) => { if (ticks.has(response.request())) ticksDone += 1; };
			page.on("response", answered);
			page.on("request", sent);
			await budget.locator(".home-tick").click();
			await waitUntil(() => heldTick !== undefined, "[control] P30: the first tick's save is on its way");
			await budget.locator(".home-tick").click({ force: true });
			await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
			assert((await budget.locator(".home-tick").getAttribute("aria-checked")) === "true", "P30: the second tick is not taken while the first one's save is on its way");
			await page.evaluate(() => { location.hash = "#/rooms"; });
			await page.locator(".landing").first().waitFor({ timeout: 15_000 });
			await page.evaluate(() => { location.hash = "#/"; });
			await budget.locator(".home-tick").waitFor({ timeout: 15_000 });
			assert((await budget.locator(".home-tick").getAttribute("aria-disabled")) === "true", "P30: back on Home, the tick still waits for the first one's save");
			await budget.locator(".home-tick").click({ force: true });
			await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
			assert((await budget.locator(".home-tick").getAttribute("aria-checked")) === "true", "P30: the third tick is not taken either");
			await heldTick!.continue();
			await waitUntil(() => ticksDone === 1, "P30: the first tick's save has answered").catch((error) => {
				throw new Error(`${(error as Error).message}; ${ticks.size} sent, ${ticksDone} answered`);
			});
			assert(ticks.size === 1, `P30: only the first tick's save was sent, got ${ticks.size}`);
			page.off("response", answered);
			page.off("request", sent);
			await page.unroute(/\/memory\/entries\/[^/?]+$/);
			assert(!(await openItems()).includes(ITEMS[0]), "P30: the item is kept done, as Home showed it");
			await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
			// Home lists open items: read again, a done one is gone.
			await waitUntil(async () => await budget.count() === 0 && await count(page) === 2, "P30: Home, read again, lists it no more");
			// The item open again, as the next rows find it.
			await ask("PUT", `/api/persistent-agents/${brief}/memory/entries/${encodeURIComponent(budgetId)}`, { status: "open" });
			await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
			await waitUntil(async () => (await budget.locator(".home-tick").getAttribute("aria-checked")) === "false" && await count(page) === 3, "[setup] P30: the item shows open again");
			ok("P30", "ticks on an item while its first one's save is held, Home left and opened again between them: only the first is sent, and the item is kept done, as Home showed it");
		}

		// P36: the first tick's save reaches the server and its answer is held; the item is ticked again, and the page is
		// loaded again before that answer comes.
		{
			const budgetId = ((await ask("GET", "/api/home")).open.find((one: any) => one.roomId === brief)?.items ?? []).find((one: any) => one.text === ITEMS[0])?.id as string;
			assert(budgetId, "[setup] P36: the item's id");
			const isTick = (request: Request) => request.method() === "PUT" && /\/memory\/entries\/[^/]+$/.test(new URL(request.url()).pathname);
			let held: Route | undefined;
			await page.route(/\/memory\/entries\/[^/?]+$/, async (route) => {
				if (!isTick(route.request()) || held) return route.fallback();
				await route.fetch();
				held = route;
			});
			await budget.locator(".home-tick").click();
			await waitUntil(() => held !== undefined, "[control] P36: the first tick's save reached the server, its answer held");
			assert(!(await openItems()).includes(ITEMS[0]), "[control] P36: the server keeps the item done");
			await budget.locator(".home-tick").click({ force: true });
			// What the page shows once it has drawn the tick.
			await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
			const shown = await budget.locator(".home-tick").getAttribute("aria-checked");
			// Loaded again while the answer is still held, as a reload before a slow answer comes.
			await page.reload();
			await page.locator(".home-open h2").waitFor({ timeout: 15_000 });
			await page.unroute(/\/memory\/entries\/[^/?]+$/);
			const keptOpen = (await openItems()).includes(ITEMS[0]);
			assert(keptOpen === (shown === "false"), `P36: what the tick showed before the page was loaded again is what the server keeps: it showed ${shown === "false" ? "open" : "done"}, the server keeps it ${keptOpen ? "open" : "done"}`);
			if (!keptOpen) await ask("PUT", `/api/persistent-agents/${brief}/memory/entries/${encodeURIComponent(budgetId)}`, { status: "open" });
			await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
			await waitUntil(async () => (await budget.locator(".home-tick").getAttribute("aria-checked")) === "false" && await count(page) === 3, "[setup] P36: the item shows open again");
			ok("P36", "a tick made while the item's last save is on its way, then the page loaded again: the server keeps what the tick showed");
		}

		// P37: the item ticked done and its save answered; ticked open again with that save held before the server has it,
		// Home reads again, then the save goes on.
		{
			const isTick = (request: Request) => request.method() === "PUT" && /\/memory\/entries\/[^/]+$/.test(new URL(request.url()).pathname);
			await budget.locator(".home-tick").click();
			await waitUntil(async () => !(await openItems()).includes(ITEMS[0]) && (await budget.locator(".home-tick").getAttribute("aria-disabled")) === null, "[setup] P37: the item is saved as done and its save has answered");
			let held: Route | undefined;
			await page.route(/\/memory\/entries\/[^/?]+$/, (route) => (isTick(route.request()) && !held ? void (held = route) : route.fallback()));
			let readsAnswered = 0, ticksAnswered = 0;
			const answered = (response: { url(): string; request(): Request }) => {
				if (new URL(response.url()).pathname === "/api/home") readsAnswered += 1;
				else if (isTick(response.request())) ticksAnswered += 1;
			};
			page.on("response", answered);
			await budget.locator(".home-tick").click();
			await waitUntil(() => held !== undefined, "[control] P37: the reopening save is held before the server has it");
			await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
			await waitUntil(() => readsAnswered > 0, "[control] P37: Home's new read, without the item, has answered");
			await held!.continue();
			await waitUntil(() => ticksAnswered > 0, "[setup] P37: the reopening save has answered");
			await waitUntil(async () => (await openItems()).includes(ITEMS[0]), "[control] P37: the server keeps the item open");
			const reads = readsAnswered;
			// What Home shows once it has drawn the answer, with no read after it.
			await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
			const listed = await budget.count() === 1 && (await budget.locator(".home-tick").getAttribute("aria-checked")) === "false";
			assert(listed && readsAnswered === reads, `P37: the item opened again shows open on Home without waiting for another read, got ${await budget.count()} listed`);
			page.off("response", answered);
			await page.unroute(/\/memory\/entries\/[^/?]+$/);
			await waitUntil(async () => (await budget.locator(".home-tick").getAttribute("aria-checked")) === "false" && await count(page) === 3, "[setup] P37: the item shows open and counted");
			ok("P37", "an item ticked open again while Home reads again before its save reaches the server: it stays on Home, open, once the save has answered");
		}

		// P31: a Home read held with what the server had before a tick lands after a newer read.
		{
			const id = ((await ask("GET", "/api/home")).open.find((one: any) => one.roomId === brief)?.items ?? []).find((one: any) => one.text === ITEMS[1])?.id as string;
			assert(id, "[setup] P31: the item's id");
			const kickoff = item(page, ITEMS[1]);
			let readsAnswered = 0;
			let holding = false;
			let held: { route: Route; response: Awaited<ReturnType<Route["fetch"]>> } | undefined;
			// The first read is answered by the server at once and held back from the page; every later one goes on.
			await page.route(/\/api\/home$/, async (route) => {
				if (holding) return route.fallback();
				holding = true;
				held = { route, response: await route.fetch() };
			});
			const isRead = (response: { url(): string }) => new URL(response.url()).pathname === "/api/home";
			const answered = (response: { url(): string }) => { if (isRead(response)) readsAnswered += 1; };
			page.on("response", answered);
			await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
			await waitUntil(() => held !== undefined, "[control] P31: the older read is held with what the server had");
			await kickoff.locator(".home-tick").click();
			await waitUntil(async () => !(await openItems()).includes(ITEMS[1]), "[setup] P31: the tick is saved as done");
			// Two newer reads, one after the other: the second starts after the tick's answer has reached the page.
			for (const which of ["first", "second"]) {
				const before = readsAnswered;
				await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
				await waitUntil(() => readsAnswered > before, `[control] P31: the ${which} newer read has answered`);
			}
			await waitUntil(async () => await kickoff.count() === 0 && await count(page) === 2, "[control] P31: after the newer reads, Home lists the done item no more");
			const late = readsAnswered;
			await held!.route.fulfill({ response: held!.response });
			await waitUntil(() => readsAnswered > late, "[setup] P31: the older read has answered");
			await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
			assert(await kickoff.count() === 0 && await count(page) === 2, `P31: the older read lands after the newer ones, and the done item stays off the list, not counted; got ${await kickoff.count()} listed, ${await count(page)} counted`);
			page.off("response", answered);
			await page.unroute(/\/api\/home$/);
			// The item open again, as the next rows find it.
			await ask("PUT", `/api/persistent-agents/${brief}/memory/entries/${encodeURIComponent(id)}`, { status: "open" });
			await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
			await waitUntil(async () => (await kickoff.locator(".home-tick").getAttribute("aria-checked")) === "false" && await count(page) === 3, "[setup] P31: the item shows open again");
			ok("P31", "a Home read held with what the server had before a tick lands after newer reads: the done item stays off the list, not counted");
		}

		const before = calls.length;
		await page.locator(".memory-ask-home").waitFor({ timeout: 15_000 });
		await page.getByRole("button", { name: /^Rooms to ask: / }).click();
		await page.getByRole("menuitemcheckbox", { name: "Client Brief" }).click();
		await page.keyboard.press("Escape");
		const one = page.getByRole("textbox", { name: "Write to Client Brief" });
		await one.fill("Plan the week.");
		await page.locator(".memory-ask-home").getByRole("button", { name: "Send" }).click();
		await inRoom(page, brief, "writing into one room");
		await page.getByText("Answer from the model.").first().waitFor({ timeout: 30_000 });
		assert(calls.length === before + 1 && calls.at(-1)!.includes("Plan the week."), `one call, with the words, got ${calls.length - before}`);
		ok("P4", "with one room picked, the box writes into that room, where it is answered");

		// P29: a suggested question with one room picked goes into that room, and leaves another draft in Home's box.
		{
			await page.evaluate(() => { location.hash = "#/"; });
			await page.locator(".memory-ask-home").waitFor({ timeout: 15_000 });
			const rooms = page.getByRole("button", { name: /^Rooms to ask: / });
			await rooms.click();
			await page.getByRole("menuitemradio", { name: "All rooms" }).click();
			await rooms.click();
			await page.getByRole("menuitemcheckbox", { name: "Client Brief" }).click();
			await page.keyboard.press("Escape");
			await page.getByRole("textbox", { name: "Write to Client Brief" }).fill("Keep these words for later.");
			const sentBefore = calls.length;
			// A room keeps no record of what changed in it, so no suggestion asks that.
			const ideas = await page.locator(".memory-ask-ideas").getByRole("button").allInnerTexts();
			assert(ideas.length > 0 && !ideas.some((idea) => /changed lately/i.test(idea)), `P29: no suggestion asks what changed lately, got ${JSON.stringify(ideas)}`);
			await page.locator(".memory-ask-ideas").getByRole("button", { name: "What is still open this week?" }).click();
			await inRoom(page, brief, "P29: the suggestion");
			await waitUntil(async () => calls.length === sentBefore + 1, "[control] P29: the suggestion is sent into the room");
			assert(calls.at(-1)!.includes("What is still open this week?") && !calls.at(-1)!.includes("Keep these words"), "[control] P29: the room gets the suggestion alone");
			await waitUntil(async () => (await ask("GET", `/api/persistent-agents/${brief}/status`)).activeThread?.inFlight !== true, "[setup] P29: the room's answer has landed", 30_000);
			await page.evaluate(() => { location.hash = "#/"; });
			// Home asks all rooms again when it opens; the draft stays.
			const kept = page.locator(".memory-ask-home textarea");
			await kept.waitFor({ timeout: 15_000 });
			assert((await kept.inputValue()) === "Keep these words for later.", `P29: Home's box keeps the other draft, got ${JSON.stringify(await kept.inputValue())}`);
			ok("P29", "with one room picked, a suggested question goes into that room and leaves another draft in Home's box");
		}
		await closeContext(context);
	}

	// --- The keyboard ------------------------------------------------------------
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openHome(page);
		const draft = item(page, ITEMS[2]);
		await draft.locator(".home-tick").focus();
		await itemsCarryOnlyTickAndWords(page, "the keyboard on an item");
		await page.keyboard.press("Space");
		await waitUntil(async () => (await draft.locator(".home-tick").getAttribute("aria-checked")) === "true", "Space marks it done");
		await waitUntil(async () => (await draft.locator(".home-tick").getAttribute("aria-disabled")) === null, "its save has answered");
		await page.keyboard.press("Space");
		await waitUntil(async () => (await draft.locator(".home-tick").getAttribute("aria-checked")) === "false", "a second Space opens it again");
		await waitUntil(async () => (await openItems()).includes(ITEMS[2]), "saved as open again");
		await page.keyboard.press("Tab");
		const left = await draft.evaluate((row) => !row.contains(document.activeElement) && document.activeElement !== document.body);
		assert(left, `P46: Tab from an item's tick goes on past the item, got ${JSON.stringify(await page.evaluate(() => document.activeElement?.outerHTML))}`);
		ok("P5", "Space on a tick marks it, and a second Space opens it again");
		await closeContext(context);
	}

	// --- A finger ------------------------------------------------------------------
	{
		const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
		const page = await context.newPage();
		await openHome(page);
		const kickoff = item(page, ITEMS[1]);
		await itemsCarryOnlyTickAndWords(page, "a phone");
		await kickoff.locator(".home-tick").tap();
		await waitUntil(async () => (await kickoff.locator(".home-tick").getAttribute("aria-checked")) === "true", "a tap marks it done");
		await kickoff.locator(".home-tick").tap();
		await waitUntil(async () => (await kickoff.locator(".home-tick").getAttribute("aria-checked")) === "false", "a second tap opens it again");
		await waitUntil(async () => (await openItems()).includes(ITEMS[1]), "saved as open again");
		ok("P6", "a tap on a tick does what a click does");
		ok("P46", "an item on Home carries its tick and its words and nothing else, no Start: with the mouse over it, with the keyboard on it, done, and on a phone");
		await closeContext(context);
	}

	// --- Nothing open anywhere ---------------------------------------------------------
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		const ids = ((await ask("GET", "/api/home")).open.find((one: any) => one.roomId === brief)?.items ?? []).map((one: any) => String(one.id));
		assert(ids.length === ITEMS.length, `[setup] P47: the room's items, got ${JSON.stringify(ids)}`);
		/** Coming up's width as a share of the cards' row. */
		const comingShare = () => page.evaluate(() => (document.querySelector(".home-coming")?.getBoundingClientRect().width ?? 0) / (document.querySelector(".home-cards")?.getBoundingClientRect().width ?? 1));
		await openHome(page);
		await page.locator(".home-coming-run").waitFor({ timeout: 15_000 });
		const beside = await comingShare();
		assert(await page.locator(".home-open").count() === 1 && beside < 0.5, `[control] P47: with items, Open items shows and Coming up stands beside it, got a share of ${beside.toFixed(2)}`);
		for (const id of ids) await ask("PUT", `/api/persistent-agents/${brief}/memory/entries/${encodeURIComponent(id)}`, { status: "done" });
		await page.reload();
		await page.evaluate(() => { location.hash = "#/"; });
		await page.locator(".home-coming-run").waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await page.locator(".home-open").count()) === 0, "P47: with nothing open, Home shows no Open items card").catch(async (error) => {
			throw new Error(`${(error as Error).message}, got ${JSON.stringify((await page.locator(".home-cards").innerText()).slice(0, 300))}`);
		});
		const whole = await comingShare();
		assert(whole > 0.99, `P47: Coming up takes the row's whole width, got a share of ${whole.toFixed(2)}`);
		for (const id of ids) await ask("PUT", `/api/persistent-agents/${brief}/memory/entries/${encodeURIComponent(id)}`, { status: "open" });
		await waitUntil(async () => (await openItems()).length === ITEMS.length, "[setup] P47: the items are open again");
		ok("P47", "with no open item in any room, Home shows no Open items card and Coming up takes the row's whole width");
		await closeContext(context);
	}

	// --- The ways into a room --------------------------------------------------------
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openHome(page);
		await page.locator(".home-coming-run").click();
		await inRoom(page, brief, "the coming task");
		await page.evaluate(() => { location.hash = "#/"; });
		await page.locator(".home-waiting .home-waits").click();
		await inRoom(page, harbor, "the waiting row");
		await page.getByText("The berth is free on Friday.").first().waitFor({ timeout: 15_000 });
		ok("P7", "the waiting row and the coming task each open their room");
		await closeContext(context);
	}
	// --- A device that can only view --------------------------------------------------
	{
		const door = (page: Page) => page.locator(".persistent-agent-card").filter({ hasText: "Garden" }).locator(".door-link");
		// [control] this computer: the door enters the room.
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await door(page).click();
		await inRoom(page, garden, "[control] P10: this computer enters Garden");
		await closeContext(context);
		const { phone, viewer, writes } = await viewOnlyPhone();
		await openAppHome(viewer, baseUrl);
		await door(viewer).tap();
		const notes = viewer.locator(".memory-panel-alone");
		await notes.getByText(GARDEN_NOTE).waitFor({ timeout: 15_000 }).catch(() => { throw new Error(`P10: Garden's notes are not open to read, at ${viewer.url()}`); });
		assert((await viewer.evaluate(() => location.hash)) === "#/rooms", "P10: the phone stays on All rooms");
		assert(writes.length === 0, `P10: opening the notes sends no write, got ${JSON.stringify(writes)}`);
		await notes.getByRole("button", { name: "Close memory" }).tap();
		await notes.waitFor({ state: "detached", timeout: 5000 });
		ok("P10", "a device that can only view opens a room's notes from its door on All rooms, sending nothing; this computer enters the room");
		await closeContext(phone);
	}

	// --- A phone's keyboard under Ask your rooms -----------------------------------------
	{
		const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
		const page = await context.newPage();
		await openHome(page);
		const box = page.getByRole("textbox", { name: "Ask your rooms" });
		const send = page.locator(".memory-ask-box .send-btn");
		await box.tap();
		const before = await box.boundingBox();
		assert(before && before.y >= 0 && before.y < 844, `[control] P11: the box is on the screen, got ${JSON.stringify(before)}`);
		// A keyboard covering the lower 400 px, as the page measures it while the box has the focus (phone-viewport.ts).
		await page.evaluate(() => document.documentElement.style.setProperty("--phone-keyboard-lift", "400px"));
		await waitUntil(async () => {
			const one = await box.boundingBox();
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			const two = await box.boundingBox();
			return one?.y === two?.y;
		}, "P11: the box has settled");
		const [after, button] = [await box.boundingBox(), await send.boundingBox()];
		assert(after && button && after.y >= 0 && button.y >= 0 && after.y + after.height <= 844 - 400 && button.y + button.height <= 844 - 400, `P11: the box and Send stay on the screen above the keyboard, got box ${JSON.stringify(after)}, Send ${JSON.stringify(button)}`);
		ok("P11", "a phone's keyboard under Ask your rooms on Home leaves its box and Send on the screen");
		await closeContext(context);
	}

	// --- The model picked for Ask your rooms ----------------------------------------------
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openHome(page);
		const modelButton = page.getByRole("button", { name: /^Model: / });
		await modelButton.waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake", "[control] P8: the model saved before the pick");
		// The pick's save held on its way: the chat that opens draws the menu again, whose read finds Claude Fake saved.
		let heldSave: Route | undefined;
		await page.route("**/api/memory/ask/model", (route) => (route.request().method() === "PUT" ? void (heldSave = route) : route.fallback()));
		const before = calls.length;
		await modelButton.click();
		await page.getByRole("menuitemradio", { name: "Claude Fake Two" }).click();
		await waitUntil(() => heldSave !== undefined, "[setup] P8: the pick's save is on its way");
		await page.waitForTimeout(500);
		assert(calls.length === before, `picking a model asks no model, got ${calls.length - before} calls`);
		const asked = (question: string) => page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/memory/ask" && request.postDataJSON()?.question === question, { timeout: 15_000 });
		const sendAsk = async (question: string) => {
			const box = page.getByRole("textbox", { name: "Ask your rooms" });
			await box.fill(question);
			const sent = asked(question);
			await page.getByRole("button", { name: "Ask", exact: true }).click();
			return (await sent).postDataJSON().model as { provider: string; model: string } | undefined;
		};
		// Answered: that many questions in the chat, none still being answered.
		const answered = async (n: number) => (await page.locator(".memory-chat-thread .memory-chat-turn").count()) === n && (await page.locator(".memory-chat-thread .is-asking, .memory-chat-thread [data-streaming]").count()) === 0 && (await page.locator(".memory-chat-thread").getByText("Answer from the model.").count()) === n;
		// Reads of the saved model the page sends, and those answered: the chat that opens may read it again.
		const modelRead = (request: { method(): string; url(): string }) => request.method() === "GET" && new URL(request.url()).pathname === "/api/memory/ask/model";
		let reads = 0;
		let readsDone = 0;
		page.on("request", (request) => { if (modelRead(request)) reads += 1; });
		const done = (request: { method(): string; url(): string }) => { if (modelRead(request)) readsDone += 1; };
		page.on("requestfinished", done);
		page.on("requestfailed", done);
		const first = await sendAsk("What is open this week?");
		await waitUntil(() => answered(1), "P8: the question is answered");
		await waitUntil(() => reads === readsDone, "P8: every read of the saved model has answered");
		const followUp = await sendAsk("And next week?");
		await waitUntil(() => answered(2), "P8: the follow-up is answered");
		const answeredBy = calls.slice(before).map((body) => (JSON.parse(body) as { model?: string }).model);
		assert(first?.model === "claude-fake-two" && followUp?.model === "claude-fake-two", `P8: the question and its follow-up ask the model picked, got ${JSON.stringify([first, followUp])}`);
		assert(answeredBy.length === 2 && answeredBy.every((model) => model === "claude-fake-two"), `P8: only the model picked is called, got ${JSON.stringify(answeredBy)}`);
		// The pick's save answered before the page closes: P12 starts from it.
		const saved = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === "/api/memory/ask/model", { timeout: 15_000 });
		await heldSave!.continue();
		assert((await saved).ok(), "[setup] P8: the pick's save is kept");
		ok("P8", "opening Home and picking a model send nothing; the model picked answers the question and its follow-up, also while its save is on its way");
		await closeContext(context);
	}
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openHome(page);
		const modelButton = page.getByRole("button", { name: /^Model: / });
		await modelButton.waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake Two", "[setup] P12: P8's pick is the model saved");
		// The first pick's save held; every later one goes on.
		let heldSave: Route | undefined;
		await page.route("**/api/memory/ask/model", (route) => (route.request().method() === "PUT" && !heldSave ? void (heldSave = route) : route.fallback()));
		let savesDone = 0;
		const isSave = (request: { method(): string; url(): string }) => request.method() === "PUT" && new URL(request.url()).pathname === "/api/memory/ask/model";
		// Only this row's saves count; one has answered once its response is in.
		const saves = new Set<Request>();
		page.on("request", (request) => { if (isSave(request)) saves.add(request); });
		page.on("response", (response) => { if (saves.has(response.request())) savesDone += 1; });
		await modelButton.click();
		await page.getByRole("menuitemradio", { name: "Claude Fake", exact: true }).click();
		await waitUntil(() => heldSave !== undefined, "[control] P12: the first pick's save is on its way");
		await modelButton.click();
		await page.getByRole("menuitemradio", { name: "Claude Fake Two" }).click();
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake Two", "[control] P12: the menu names the second pick");
		// A second save the page sent at once lands before the first, as a slow network can deliver them.
		if (saves.size > 1) await waitUntil(() => savesDone === 1, "[setup] P12: the second pick's save has answered first");
		await heldSave!.continue();
		await waitUntil(() => savesDone === 2, "P12: both picks' saves have answered");
		await page.reload();
		await modelButton.waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake Two", "P12: the model kept is the second pick");
		ok("P12", "two picks of Ask your rooms' model, the first one's save held until the second is made: the model kept is the second");
		await closeContext(context);
	}
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await keepARoute(context);
		const page = await context.newPage();
		await openHome(page);
		const modelButton = page.getByRole("button", { name: /^Model: / });
		await waitUntil(async () => await modelButton.count() === 1 && (await modelButton.textContent()) === "Claude Fake Two", "[control] P16: the model kept shows");
		const modelRead = (url: URL) => url.pathname === "/api/memory/ask/model";
		const modelsShown = () => page.waitForResponse((response) => new URL(response.url()).pathname === "/api/web-chat/model-status", { timeout: 15_000 });
		// The read held while the models to pick from have come.
		const held: Route[] = [];
		await page.route(modelRead, (route) => (route.request().method() === "GET" ? void held.push(route) : route.fallback()));
		let shown = modelsShown();
		await page.reload();
		await shown;
		await waitUntil(() => held.length > 0, "[setup] P16: the read of the kept model is on its way");
		await page.evaluate(() => new Promise(requestAnimationFrame));
		assert(await modelButton.count() === 0, `P16: while the kept model is being read, the menu stays out, got ${JSON.stringify(await modelButton.allTextContents())}`);
		for (const route of held) await route.continue();
		await page.unroute(modelRead);
		await waitUntil(async () => await modelButton.count() === 1 && (await modelButton.textContent()) === "Claude Fake Two", "P16: the model kept shows once its read answers");
		// A read that fails.
		await page.route(modelRead, (route) => (route.request().method() === "GET" ? route.fulfill({ status: 500, json: { error: "down" } }) : route.fallback()));
		const failed = page.waitForResponse((response) => modelRead(new URL(response.url())) && response.request().method() === "GET", { timeout: 15_000 });
		shown = modelsShown();
		await page.reload();
		await Promise.all([failed, shown]);
		await page.evaluate(() => new Promise(requestAnimationFrame));
		assert(await modelButton.count() === 0, `P16: after a failed read of the kept model, the menu stays out, got ${JSON.stringify(await modelButton.allTextContents())}`);
		await page.unroute(modelRead);
		ok("P16", "while the kept model is being read, or its read failed, the menu stays out; the model kept shows once its read answers");
		await closeContext(context);
	}
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openHome(page);
		const modelButton = page.getByRole("button", { name: /^Model: / });
		await modelButton.waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake Two", "[control] P15: the model kept");
		fs.writeFileSync(path.join(appDir, "ask-your-rooms-model.json"), "{ not json");
		await page.reload();
		await waitUntil(async () => await modelButton.count() === 1 && (await modelButton.textContent()) === "Pick a model", "P15: the menu asks to pick a model");
		await modelButton.click();
		await page.getByRole("menuitemradio", { name: "Claude Fake", exact: true }).click();
		await waitUntil(async () => (await ask("GET", "/api/memory/ask/model")).model?.model === "claude-fake", "P15: the pick is kept");
		assert((await modelButton.textContent()) === "Claude Fake", "P15: the menu names the pick");
		ok("P15", "a kept model that can't be read: the menu asks to pick a model, and a pick is kept");
		await closeContext(context);
	}
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		// The page's reading of the next answer to a model save, held until let go: its headers are in, its body not yet read.
		// As text: the script runner's helpers for compiled functions don't exist in the page.
		await context.addInitScript({ content: `{
			const hold = { armed: false, held: false, release: () => {} };
			window.__saveAnswer = hold;
			const json = Response.prototype.json;
			Response.prototype.json = function () {
				const body = json.call(this);
				if (!hold.armed || new URL(this.url).pathname !== "/api/memory/ask/model") return body;
				hold.armed = false;
				hold.held = true;
				return new Promise((resolve) => { hold.release = () => resolve(body); });
			};
		}` });
		const page = await context.newPage();
		await openHome(page);
		const modelButton = page.getByRole("button", { name: /^Model: / });
		await modelButton.waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake", "[setup] P25: P15's pick is the model kept");
		const saveAnswered = () => page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === "/api/memory/ask/model", { timeout: 15_000 });
		await page.evaluate(() => { (window as unknown as { __saveAnswer: { armed: boolean } }).__saveAnswer.armed = true; });
		const firstAnswered = saveAnswered();
		await modelButton.click();
		await page.getByRole("menuitemradio", { name: "Claude Fake Two" }).click();
		await firstAnswered;
		await waitUntil(() => page.evaluate(() => (window as unknown as { __saveAnswer: { held: boolean } }).__saveAnswer.held), "[control] P25: the first pick's answer is being read");
		const secondAnswered = saveAnswered();
		await modelButton.click();
		await page.getByRole("menuitemradio", { name: "Claude Fake", exact: true }).click();
		await secondAnswered;
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake", "[setup] P25: the menu names the second pick once its save has answered");
		await page.evaluate(() => (window as unknown as { __saveAnswer: { release: () => void } }).__saveAnswer.release());
		// The first answer's reading has gone on by the next frame.
		await page.evaluate(() => new Promise(requestAnimationFrame));
		await page.evaluate(() => new Promise(requestAnimationFrame));
		assert((await modelButton.textContent()) === "Claude Fake", `P25: the menu names the last pick after the first one's answer, got ${JSON.stringify(await modelButton.textContent())}`);
		assert((await ask("GET", "/api/memory/ask/model")).model?.model === "claude-fake", "P25: the server keeps the last pick");
		const question = "Which room holds the receipts?";
		const asked = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/memory/ask" && request.postDataJSON()?.question === question, { timeout: 15_000 });
		await page.getByRole("textbox", { name: "Ask your rooms" }).fill(question);
		await page.getByRole("button", { name: "Ask", exact: true }).click();
		const sentTo = (await asked).postDataJSON().model as { model?: string } | undefined;
		assert(sentTo?.model === "claude-fake", `P25: the next question goes to the last pick, got ${JSON.stringify(sentTo)}`);
		ok("P25", "two picks of Ask your rooms' model, the first one's answer read after the second's save: the menu names the second, the server keeps it, and the next question goes to it");
		await closeContext(context);
	}
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await keepARoute(context);
		const page = await context.newPage();
		await openHome(page);
		const modelButton = page.getByRole("button", { name: /^Model: / });
		await modelButton.waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake", "[setup] P26: P25's pick is the model kept");
		// Every save refused as the server refuses a model that can't answer; the first one held until the second pick is made.
		let heldSave: Route | undefined;
		let refusedSaves = 0;
		const refuse = (route: Route) => { refusedSaves += 1; return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "refused by the smoke" }) }); };
		await page.route("**/api/memory/ask/model", (route) => (route.request().method() !== "PUT" ? route.fallback() : heldSave ? refuse(route) : void (heldSave = route)));
		let refusalsHeard = 0;
		page.on("response", (response) => { if (response.request().method() === "PUT" && new URL(response.url()).pathname === "/api/memory/ask/model" && response.status() === 400) refusalsHeard += 1; });
		await modelButton.click();
		await page.getByRole("menuitemradio", { name: "Claude Fake Two" }).click();
		await waitUntil(() => heldSave !== undefined, "[control] P26: the first pick's save is on its way");
		await modelButton.click();
		await page.getByRole("menuitemradio", { name: "Claude Fake", exact: true }).click();
		await refuse(heldSave!);
		await waitUntil(() => refusedSaves === 2 && refusalsHeard === 2, "[setup] P26: both picks' saves are refused, and the page has their answers");
		await page.evaluate(() => new Promise(requestAnimationFrame));
		await page.evaluate(() => new Promise(requestAnimationFrame));
		await page.unroute("**/api/memory/ask/model");
		assert((await ask("GET", "/api/memory/ask/model")).model?.model === "claude-fake", "[setup] P26: the server still keeps P25's pick");
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake", "P26: the menu names the model the server keeps").catch(async (error) => {
			throw new Error(`${(error as Error).message}; it names ${JSON.stringify(await modelButton.textContent())}`);
		});
		const question = "Where are the receipts filed?";
		const asked = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/memory/ask" && request.postDataJSON()?.question === question, { timeout: 15_000 });
		await page.getByRole("textbox", { name: "Ask your rooms" }).fill(question);
		await page.getByRole("button", { name: "Ask", exact: true }).click();
		const sentTo = (await asked).postDataJSON().model as { model?: string } | undefined;
		assert(sentTo?.model === "claude-fake", `P26: the next question goes to the model the server keeps, got ${JSON.stringify(sentTo)}`);
		ok("P26", "two picks of Ask your rooms' model, both saves refused: the menu names the model the server keeps, and the next question goes to it");
		await closeContext(context);
	}
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await keepARoute(context);
		const page = await context.newPage();
		await openHome(page);
		const modelButton = page.getByRole("button", { name: /^Model: / });
		await modelButton.waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake", "[setup] P27: the model kept");
		// The save reaches the server, and its answer is cut off on the way back.
		let cut = false;
		await page.route("**/api/memory/ask/model", async (route) => {
			if (route.request().method() !== "PUT" || cut) return route.fallback();
			await route.fetch();
			cut = true;
			await route.abort("connectionreset");
		});
		let failedHeard = false;
		page.on("requestfailed", (request) => { if (request.method() === "PUT" && new URL(request.url()).pathname === "/api/memory/ask/model") failedHeard = true; });
		await modelButton.click();
		await page.getByRole("menuitemradio", { name: "Claude Fake Two" }).click();
		await waitUntil(() => cut && failedHeard, "[setup] P27: the save's answer is cut off, and the page has heard so");
		await page.evaluate(() => new Promise(requestAnimationFrame));
		await page.evaluate(() => new Promise(requestAnimationFrame));
		await page.unroute("**/api/memory/ask/model");
		assert((await ask("GET", "/api/memory/ask/model")).model?.model === "claude-fake-two", "[control] P27: the server kept the pick");
		await waitUntil(async () => (await modelButton.textContent()) === "Claude Fake Two", "P27: the menu names the model the server keeps").catch(async (error) => {
			throw new Error(`${(error as Error).message}; it names ${JSON.stringify(await modelButton.textContent())}`);
		});
		const question = "Who files the receipts?";
		const asked = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/memory/ask" && request.postDataJSON()?.question === question, { timeout: 15_000 });
		await page.getByRole("textbox", { name: "Ask your rooms" }).fill(question);
		await page.getByRole("button", { name: "Ask", exact: true }).click();
		const sentTo = (await asked).postDataJSON().model as { model?: string } | undefined;
		assert(sentTo?.model === "claude-fake-two", `P27: the next question goes to the model the server keeps, got ${JSON.stringify(sentTo)}`);
		ok("P27", "a pick the server keeps whose answer never reaches the page: the menu names the model the server keeps, and the next question goes to it");
		await closeContext(context);
		// The rows after this one start from the model kept before it.
		await ask("PUT", "/api/memory/ask/model", { provider: "fake-claude", model: "claude-fake" });
	}

	// --- Home's words and a draft left in the room -------------------------------------
	{
		const made = await ask("POST", "/api/persistent-agents", { displayName: "Desk", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		const desk = String(made.agent?.agentId ?? made.agent?.id ?? "");
		assert(desk, "[setup] Desk's id");
		roomModels.writeRoomModels(desk, { conversation: MODEL });
		const DESK_ITEM = "File the receipts";
		await ask("POST", `/api/persistent-agents/${desk}/memory/entries`, { kind: "item", text: DESK_ITEM });
		const DRAFT = "Is Friday free?";
		const go = (page: Page, hash: string) => page.evaluate((to) => { location.hash = to; }, hash);
		const toHome = async (page: Page) => {
			await go(page, "#/");
			await item(page, DESK_ITEM).locator(".home-item-words").waitFor({ timeout: 20_000 });
		};
		const asking = (page: Page) => page.locator(".composer-asking-name").textContent({ timeout: 1_000 }).catch(() => null);
		const settled = async (label: string) => waitUntil(async () => (await ask("GET", `/api/persistent-agents/${desk}/status`)).activeThread?.inFlight !== true, label, 30_000);
		// Each row says how it went, and the next runs: a failure is reported with the others at the end.
		const failed: string[] = [];
		const row = async (id: string, what: string, check: () => Promise<void>) => {
			try {
				await check();
				ok(id, what);
			} catch (error) {
				failed.push(`${id}: ${(error as Error).message}`);
				console.log(`  FAILED ${id}: ${(error as Error).message}`);
			}
		};

		// P20-P21: a draft in Desk that asks Harbor.
		{
			const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
			await keepARoute(context);
			const page = await context.newPage();
			// The room's connection can be held at its ready, so Home's words wait to go.
			let holdReady = false;
			const heldReady: Array<() => void> = [];
			await context.routeWebSocket(/\/ws(\?|$)/, (ws) => {
				const room = ws.url().includes("persistentAgentId=");
				const toServer = ws.connectToServer();
				let holding = false;
				toServer.onMessage((message) => {
					if (room && holdReady && String(message).includes('"type":"ready"')) holding = true;
					if (holding) heldReady.push(() => ws.send(message));
					else ws.send(message);
				});
				ws.onMessage((message) => toServer.send(message));
				toServer.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
				ws.onClose((code, reason) => { void toServer.close({ code, reason }).catch(() => {}); });
			});
			const draftIsWhole = async (label: string) => {
				await waitUntil(async () => (await boxOf(page).inputValue()) === DRAFT && (await asking(page))?.includes("Harbor") === true, label, 15_000).catch(async (error) => {
					throw new Error(`${(error as Error).message}; the box holds ${JSON.stringify(await boxOf(page).inputValue())}, its label ${JSON.stringify(await asking(page))}`);
				});
			};
			const askHarbor = async (label: string) => {
				await boxOf(page).click();
				await boxOf(page).pressSequentially(`@Harbor ${DRAFT}`);
				await waitUntil(async () => (await asking(page))?.includes("Harbor") === true && (await boxOf(page).inputValue()) === DRAFT, `${label}: the box asks Harbor`).catch(async (error) => {
					throw new Error(`${(error as Error).message}; the box holds ${JSON.stringify(await boxOf(page).inputValue())}, its label ${JSON.stringify(await asking(page))}`);
				});
			};
			await openHome(page);
			await go(page, `#/room/${desk}`);
			await inRoom(page, desk, "[setup] P20");
			// The room is open once it names the model that answers in it; what is typed before may be reset as it opens.
			await page.getByRole("button", { name: "Model: Claude Fake", exact: true }).waitFor({ timeout: 15_000 });
			await page.waitForLoadState("networkidle");
			await askHarbor("[setup] P20");

			// Home's Send into one room: All rooms first, then that room alone ticked.
			const writeFromHome = async (words: string, name = "Desk") => {
				await toHome(page);
				const rooms = page.getByRole("button", { name: /^Rooms to ask: / });
				await rooms.click();
				await page.getByRole("menuitemradio", { name: "All rooms" }).click();
				await rooms.click();
				await page.getByRole("menuitemcheckbox", { name }).click();
				await page.keyboard.press("Escape");
				await page.getByRole("textbox", { name: `Write to ${name}` }).fill(words);
				await page.locator(".memory-ask-home").getByRole("button", { name: "Send" }).click();
			};
			const sendFromHome = async (words: string) => {
				await writeFromHome(words);
				await inRoom(page, desk, `sending ${words}`);
			};
			const homeBox = () => page.locator(".memory-ask-home textarea").inputValue();
			const boxIs = async (label: string, words: string) => {
				await waitUntil(async () => (await boxOf(page).inputValue()) === words && (await asking(page)) === null, label, 15_000).catch(async (error) => {
					throw new Error(`${(error as Error).message}; the box holds ${JSON.stringify(await boxOf(page).inputValue())}, its label ${JSON.stringify(await asking(page))}`);
				});
			};
			const stopAskingHarbor = async (label: string) => {
				await page.getByRole("button", { name: "Don't ask Harbor" }).click();
				await boxIs(label, DRAFT);
			};
			const THREADS = /\/api\/persistent-agents\/[^/]+\/threads\/[^/?]+$/;
			// The first request of `method` to one room's conversation answers 500, so the room does not open.
			const refuseOnce = async (method: string, roomId: string): Promise<() => boolean> => {
				let refused = false;
				await page.route(THREADS, (route) => {
					if (refused || route.request().method() !== method || !route.request().url().includes(roomId)) return route.fallback();
					refused = true;
					return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "refused by the smoke" }) });
				});
				return () => refused;
			};
			const before = calls.length;
			await sendFromHome("Plan the filing.");
			await row("P20", "Home's words sent into a room whose box asks another room go to the room, and the draft comes back whole", async () => {
				await waitUntil(() => calls.length === before + 1, "P20: the words are sent", 30_000);
				assert(calls.at(-1)!.includes("Plan the filing.") && !calls.at(-1)!.includes(DRAFT), "P20: only Home's words go, to Desk");
				await settled("P20: the answer has landed");
				await draftIsWhole("P20: the draft comes back whole, asking Harbor");
			});

			holdReady = true;
			const sentBefore = calls.length;
			await sendFromHome("Sort the invoices.");
			await waitUntil(() => heldReady.length > 0, "[setup] P21: the room's ready is held");
			await toHome(page);
			holdReady = false;
			for (const send of heldReady.splice(0)) send();
			const leftHome = await homeBox();
			await go(page, `#/room/${desk}`);
			await row("P21", "left before Home's words can go: the draft is whole with its label and nothing was sent; Home's words land once the box no longer asks another room", async () => {
				await inRoom(page, desk, "P21: back in Desk");
				await page.waitForTimeout(800);
				await draftIsWhole("P21: back in the room, the draft is whole, asking Harbor");
				assert(calls.length === sentBefore, `P21: nothing was sent, got ${calls.length - sentBefore} calls`);
				assert(leftHome === "", `P21: Home's box stays empty, got ${JSON.stringify(leftHome)}`);
				await stopAskingHarbor("P21: the box no longer asks Harbor");
				await toHome(page);
				await go(page, `#/room/${desk}`);
				await inRoom(page, desk, "P21: Desk once more");
				await boxIs("P21: Home's words are in the box, above the draft", `Sort the invoices.\n\n${DRAFT}`);
				assert(calls.length === sentBefore, `P21: still nothing was sent, got ${calls.length - sentBefore} calls`);
			});
			await boxOf(page).fill("");

			// P21b: the page is hidden while Home's words wait for the room's ready (a phone puts the tab away): the words still
			// go, and the draft that asks Harbor comes back after them.
			await askHarbor("[setup] P21b");
			holdReady = true;
			const hiddenBefore = calls.length;
			await sendFromHome("File the receipts.");
			await waitUntil(() => heldReady.length > 0, "[setup] P21b: the room's ready is held");
			// Text, as tsx adds a helper the page doesn't have to a function given to it.
			await page.evaluate(`for (const state of ["hidden", "visible"]) {
				Object.defineProperty(document, "visibilityState", { configurable: true, get() { return state; } });
				document.dispatchEvent(new Event("visibilitychange"));
			}`);
			holdReady = false;
			for (const send of heldReady.splice(0)) send();
			await row("P21b", "the page hidden while Home's words wait for the room: they still go, and the draft that asks another room comes back whole", async () => {
				await waitUntil(() => calls.length === hiddenBefore + 1, "P21b: the words are sent", 30_000);
				assert(calls.at(-1)!.includes("File the receipts.") && !calls.at(-1)!.includes(DRAFT), "P21b: only Home's words go, to Desk");
				await settled("P21b: the answer has landed");
				await draftIsWhole("P21b: the draft comes back whole, asking Harbor");
			});
			await stopAskingHarbor("[cleanup] P21b: the box no longer asks Harbor");
			await boxOf(page).fill("");

			// P22: Desk's conversation can't be read when Send opens it. Every read of it is refused until the page shows the
			// open failed: another read of the same conversation may come first, and the open's own read must fail too.
			{
				await page.route(THREADS, (route) => (route.request().method() === "GET" && route.request().url().includes(desk) ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "refused by the smoke" }) }) : route.fallback()));
				const sentBefore = calls.length;
				await writeFromHome("Check the ledger.");
				await page.getByText("refused by the smoke").first().waitFor({ timeout: 15_000 });
				await page.unroute(THREADS);
				await toHome(page);
				await go(page, `#/room/${desk}`);
				await row("P22", "Home's words sent into a room that fails to open wait for it, and its next open puts them in its box unsent", async () => {
					await inRoom(page, desk, "P22: Desk opened again");
					await boxIs("P22: Home's words are in the box", "Check the ledger.");
					await page.waitForTimeout(800);
					assert(calls.length === sentBefore, `P22: nothing was sent, got ${calls.length - sentBefore} calls`);
				});
				await boxOf(page).fill("");
			}

			// P23: a room with no conversation yet, its box asking Harbor; the save of the conversation Send opens is refused.
			{
				const made = await ask("POST", "/api/persistent-agents", { displayName: "Ledger", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
				const ledger = String(made.agent?.agentId ?? made.agent?.id ?? "");
				assert(ledger, "[setup] P23: Ledger's id");
				roomModels.writeRoomModels(ledger, { conversation: MODEL });
				await toHome(page);
				await page.reload();
				await toHome(page);
				await go(page, `#/room/${ledger}`);
				await inRoom(page, ledger, "[setup] P23");
				await page.getByRole("button", { name: "Model: Claude Fake", exact: true }).waitFor({ timeout: 15_000 });
				await page.waitForLoadState("networkidle");
				await askHarbor("[setup] P23");
				await toHome(page);
				await waitUntil(async () => !(await ask("GET", `/api/persistent-agents/${ledger}/status`)).runtime?.activeThreadId, "[setup] P23: Ledger has no conversation");
				const refused = await refuseOnce("PUT", ledger);
				const sentBefore = calls.length;
				await writeFromHome("Check the ledger.", "Ledger");
				await waitUntil(refused, "[setup] P23: the new conversation's save is refused");
				await page.unroute(THREADS);
				await toHome(page);
				await go(page, `#/room/${ledger}`);
				await row("P23", "after a refused save, the room's next open shows its draft whole, a leave keeps what its box holds then, and Home's words land there", async () => {
					await inRoom(page, ledger, "P23: Ledger opened again");
					await page.waitForTimeout(800);
					await draftIsWhole("P23: the draft is whole, asking Harbor");
					await stopAskingHarbor("P23: the box no longer asks Harbor");
					await toHome(page);
					const onHome = await homeBox();
					assert(onHome === "", `P23: Home's box stays empty, got ${JSON.stringify(onHome)}`);
					await go(page, `#/room/${ledger}`);
					await inRoom(page, ledger, "P23: Ledger once more");
					await boxIs("P23: Home's words are in the box, above the draft", `Check the ledger.\n\n${DRAFT}`);
					assert(calls.length === sentBefore, `P23: nothing was sent, got ${calls.length - sentBefore} calls`);
				});
			}

			// P28: Home's words wait for a room whose open failed; the room is archived elsewhere, then deleted forever from
			// this page's archive. A new room that takes the freed name, and with it the same address, opens with nothing in
			// its box. P22 is its control: words that wait for a room that is still there land on its next open.
			{
				const make = async (label: string) => {
					const made = await ask("POST", "/api/persistent-agents", { displayName: "Quill", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
					const id = String(made.agent?.agentId ?? made.agent?.id ?? "");
					assert(id, `[setup] P28: ${label}'s id`);
					roomModels.writeRoomModels(id, { conversation: MODEL });
					return id;
				};
				const quill = await make("Quill");
				await toHome(page);
				await page.reload();
				await toHome(page);
				// A room with no conversation yet: the save of the one Send opens is refused, and the words wait for the room.
				const refused = await refuseOnce("PUT", quill);
				const sentBefore = calls.length;
				await writeFromHome("Sign the lease.", "Quill");
				await waitUntil(refused, "[setup] P28: the new conversation's save is refused");
				await page.unroute(THREADS);
				await toHome(page);
				assert((await authedFetch(`${baseUrl}/api/persistent-agents/${encodeURIComponent(quill)}/archive`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmation: `DELETE ${quill}` }) })).ok, "[setup] P28: Quill archived elsewhere");
				await go(page, "#/rooms");
				const archivedRooms = page.locator(".archived-rooms");
				await archivedRooms.locator(".archived-rooms-summary").click();
				const archivedRow = archivedRooms.locator(`.archived-room-row[data-room-id="${quill}"]`);
				await archivedRow.getByRole("button", { name: "Delete forever" }).click();
				await archivedRow.getByRole("button", { name: "Delete forever" }).click();
				await archivedRooms.getByText("Quill was deleted from this machine.").waitFor({ timeout: 15_000 });
				// The new room is made in another window; coming back to this one reads the room list again.
				const again = await make("the new Quill");
				assert(again === quill, `[setup] P28: the new room takes the freed address, got ${again} for ${quill}`);
				await page.evaluate(() => window.dispatchEvent(new Event("focus")));
				await page.locator(".persistent-agent-card").filter({ hasText: "Quill" }).waitFor({ timeout: 15_000 });
				await go(page, `#/room/${again}`);
				await row("P28", "Home's words for a room deleted forever never reach a new room that takes its name and address", async () => {
					await inRoom(page, again, "P28: the new Quill opened");
					await page.getByRole("button", { name: "Model: Claude Fake", exact: true }).waitFor({ timeout: 15_000 });
					await page.waitForLoadState("networkidle");
					await page.waitForTimeout(800);
					const box = await boxOf(page).inputValue();
					assert(box === "", `P28: the new room's box is empty, got ${JSON.stringify(box)}`);
					assert(calls.length === sentBefore, `P28: nothing was sent, got ${calls.length - sentBefore} calls`);
				});
			}
			await closeContext(context);
		}
		if (failed.length) throw new Error(`home-page-ui smoke: ${failed.length} row(s) failed: ${failed.join("; ")}`);
	}

	// P32: Home's last read holds a room's items; the room is deleted forever here and made again at its address elsewhere.
	{
		const made = async (name: string, text: string) => {
			const answer = await ask("POST", "/api/persistent-agents", { displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
			const id = String(answer.agent?.agentId ?? answer.agent?.id ?? "");
			assert(id, `[setup] P32: ${name}'s id`);
			if (text) await ask("POST", `/api/persistent-agents/${id}/memory/entries`, { kind: "item", text });
			return id;
		};
		const OLD = "Feed the kestrel", STAYS = "Water the wren";
		const kestrel = await made("Kestrel", OLD);
		await made("Wren", STAYS);
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openHome(page);
		await item(page, OLD).waitFor({ timeout: 15_000 }).catch(() => { throw new Error("[control] P32: Kestrel's item shows on Home"); });
		await item(page, STAYS).waitFor({ timeout: 15_000 });
		await ask("POST", `/api/persistent-agents/${encodeURIComponent(kestrel)}/archive`, { confirmation: `DELETE ${kestrel}` });
		await page.evaluate(() => { location.hash = "#/rooms"; });
		const archivedRooms = page.locator(".archived-rooms");
		await archivedRooms.locator(".archived-rooms-summary").click();
		const archivedRow = archivedRooms.locator(`.archived-room-row[data-room-id="${kestrel}"]`);
		await archivedRow.getByRole("button", { name: "Delete forever" }).click();
		const asked = await archivedRow.locator(".archived-room-armed").innerText();
		assert(asked.startsWith("Delete Kestrel forever?") && asked.endsWith(DELETE_FOREVER_WHAT_GOES), `P34: Delete forever says what goes and what stays, got ${JSON.stringify(asked)}`);
		ok("P34", "Delete forever asks with what goes and what stays in Ask your rooms");
		await archivedRow.getByRole("button", { name: "Delete forever" }).click();
		await archivedRooms.getByText("Kestrel was deleted from this machine.").waitFor({ timeout: 15_000 });
		const again = await made("Kestrel", "");
		assert(again === kestrel, `[setup] P32: the new room takes the freed address, got ${again} for ${kestrel}`);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await page.locator(".persistent-agent-card").filter({ hasText: "Kestrel" }).waitFor({ timeout: 15_000 });
		// Every Home read is held, then every one fails.
		const heldReads: Route[] = [];
		let failing = false;
		await page.route(/\/api\/home$/, (route) => (failing ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : void heldReads.push(route)));
		await page.evaluate(() => { location.hash = "#/"; });
		await waitUntil(() => heldReads.length > 0, "[setup] P32: Home's read is held");
		await item(page, STAYS).waitFor({ timeout: 15_000 }).catch(() => { throw new Error("[control] P32: Wren's item shows from Home's last read while the read is held"); });
		assert(await item(page, OLD).count() === 0, "P32: while Home's read is held, the deleted room's item does not show under the new room");
		failing = true;
		const failed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/home" && response.status() === 500);
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		await failed;
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		assert(await item(page, OLD).count() === 0, "P32: after Home's read fails, the deleted room's item does not show under the new room");
		for (const route of heldReads.splice(0)) await route.abort().catch(() => {});
		await page.unroute(/\/api\/home$/);
		await closeContext(context);
		ok("P32", "a room deleted forever and made again at its address shows none of the old room's open items while Home's read is held or fails");
	}

	// P33: ticks made for a room that is then deleted forever never reach a new room at its address.
	{
		const made = async (name: string, text: string) => {
			const answer = await ask("POST", "/api/persistent-agents", { displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
			const id = String(answer.agent?.agentId ?? answer.agent?.id ?? "");
			assert(id, `[setup] P33: ${name}'s id`);
			const entry = await ask("POST", `/api/persistent-agents/${id}/memory/entries`, { kind: "item", text });
			return { id, entryId: String(entry.entry?.id ?? "") };
		};
		const OLD = "Ring the osprey", NEW = "Feed the new osprey";
		const first = await made("Osprey", OLD);
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openHome(page);
		const old = item(page, OLD);
		await old.waitFor({ timeout: 15_000 });
		const isTick = (request: Request) => request.method() === "PUT" && request.url().includes(`/persistent-agents/${first.id}/memory/entries/`);
		let held: { route: Route; response: Awaited<ReturnType<Route["fetch"]>> } | undefined;
		const ticksSent: string[] = [];
		page.on("request", (request) => { if (isTick(request)) ticksSent.push(String(request.postData())); });
		// The first tick's save reaches the server; its answer is held, so the next ticks are not taken.
		await page.route(/\/memory\/entries\/[^/?]+$/, async (route) => (isTick(route.request()) && !held ? void (held = { route, response: await route.fetch() }) : route.fallback()));
		await old.locator(".home-tick").click();
		await waitUntil(() => held !== undefined, "[control] P33: the first tick's save reached the server, its answer held");
		await old.locator(".home-tick").click({ force: true });
		await old.locator(".home-tick").click({ force: true });
		await ask("POST", `/api/persistent-agents/${encodeURIComponent(first.id)}/archive`, { confirmation: `DELETE ${first.id}` });
		await page.evaluate(() => { location.hash = "#/rooms"; });
		const archivedRooms = page.locator(".archived-rooms");
		await archivedRooms.locator(".archived-rooms-summary").click();
		const archivedRow = archivedRooms.locator(`.archived-room-row[data-room-id="${first.id}"]`);
		await archivedRow.getByRole("button", { name: "Delete forever" }).click();
		await archivedRow.getByRole("button", { name: "Delete forever" }).click();
		await archivedRooms.getByText("Osprey was deleted from this machine.").waitFor({ timeout: 15_000 });
		const again = await made("Osprey", NEW);
		assert(again.id === first.id && again.entryId === first.entryId, `[setup] P33: the new room and its item take the old address and id, got ${JSON.stringify(again)} for ${JSON.stringify(first)}`);
		const sentBefore = ticksSent.length;
		await held!.route.fulfill({ response: held!.response });
		// The check itself: a tick waiting in the page would go out at once after the answer; none may go in this time.
		const late = await page.waitForRequest(isTick, { timeout: 3000 }).then(() => true, () => false);
		const openNow = ((await ask("GET", "/api/home")).open.find((one: any) => one.roomId === again.id)?.items ?? []).map((one: any) => one.text);
		assert(!late && ticksSent.length === sentBefore, `P33: no tick is sent once the held answer comes, got ${JSON.stringify(ticksSent.slice(sentBefore))}`);
		assert(openNow.includes(NEW), `P33: the new room's item stays open, got ${JSON.stringify(openNow)}`);
		await page.unroute(/\/memory\/entries\/[^/?]+$/);
		await closeContext(context);
		ok("P33", "ticks made for a room deleted forever never reach a new room at its address, and its item stays open");
	}

	// P35: an open item Home has shown is forgotten while the page is in its room; Home's next read is held, then fails.
	{
		const made = async (name: string, text: string) => {
			const answer = await ask("POST", "/api/persistent-agents", { displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
			const id = String(answer.agent?.agentId ?? answer.agent?.id ?? "");
			assert(id, `[setup] P35: ${name}'s id`);
			const entry = await ask("POST", `/api/persistent-agents/${id}/memory/entries`, { kind: "item", text });
			roomModels.writeRoomModels(id, { conversation: MODEL });
			return { id, entryId: String(entry.entry?.id ?? "") };
		};
		const GOES = "Hood the falcon", STAYS = "Wade with the heron";
		const falcon = await made("Falcon", GOES);
		await made("Heron", STAYS);
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		// What the room's live connection says: its ready frame, and that the room's notes changed.
		let ready = false, told = false;
		page.on("websocket", (socket) => socket.on("framereceived", (frame) => {
			const said = (() => { try { return JSON.parse(String(frame.payload)); } catch { return null; } })();
			if (said?.type === "ready") ready = true;
			if (said?.type === "memory_changed" && said.agentId === falcon.id) told = true;
		}));
		await openHome(page);
		await item(page, GOES).waitFor({ timeout: 15_000 }).catch(() => { throw new Error("[control] P35: Falcon's item shows on Home"); });
		await item(page, STAYS).waitFor({ timeout: 15_000 });
		await page.evaluate((id) => { location.hash = `#/room/${id}`; }, falcon.id);
		await inRoom(page, falcon.id, "[setup] P35");
		await waitUntil(() => ready, "[setup] P35: Falcon's live connection is ready");
		const forgot = await ask("POST", `/api/persistent-agents/${encodeURIComponent(falcon.id)}/memory/entries/${encodeURIComponent(falcon.entryId)}/forget`, { alsoIds: [], requestId: "p35-forget" });
		await waitUntil(() => told, "[setup] P35: the page is told Falcon's notes changed").catch((error) => { throw new Error(`${error.message}; the forget answered ${JSON.stringify(forgot)}`); });
		assert(!((await ask("GET", "/api/home")).open.find((one: any) => one.roomId === falcon.id)?.items ?? []).some((one: any) => one.text === GOES), "[setup] P35: the server lists the forgotten item no more");
		// Every Home read is held, then every one fails.
		const heldReads: Route[] = [];
		let failing = false;
		await page.route(/\/api\/home$/, (route) => (failing ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : void heldReads.push(route)));
		await page.evaluate(() => { location.hash = "#/"; });
		await waitUntil(() => heldReads.length > 0, "[setup] P35: Home's read is held");
		await item(page, STAYS).waitFor({ timeout: 15_000 }).catch(() => { throw new Error("[control] P35: Heron's item shows from Home's last read while the read is held"); });
		assert(await page.getByText(GOES).count() === 0, "P35: while Home's read is held, the forgotten item's words show nowhere");
		failing = true;
		const failed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/home" && response.status() === 500);
		await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
		await failed;
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		assert(await page.getByText(GOES).count() === 0, "P35: after Home's read fails, the forgotten item's words show nowhere");
		for (const route of heldReads.splice(0)) await route.abort().catch(() => {});
		await page.unroute(/\/api\/home$/);
		await closeContext(context);
		ok("P35", "an open item forgotten while the page is in its room shows nowhere on Home while Home's read is held or fails");
	}

	// P38: Delete forever is done on the server but its answer is held; meanwhile a new room made on this page takes the
	// deleted room's name and address, and words are left unsent in it.
	{
		const NAME = "Plover", WORDS = "Ring the plover's leg.";
		const made = await ask("POST", "/api/persistent-agents", { displayName: NAME, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		const plover = String(made.agent?.agentId ?? made.agent?.id ?? "");
		assert(plover, "[setup] P38: Plover's id");
		await ask("POST", `/api/persistent-agents/${encodeURIComponent(plover)}/archive`, { confirmation: `DELETE ${plover}` });
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openHome(page);
		let release: (() => Promise<void>) | undefined;
		await page.route(`**/api/persistent-agents/${encodeURIComponent(plover)}/purge`, async (route) => {
			const answer = await route.fetch();
			release = () => route.fulfill({ response: answer });
		});
		await page.evaluate(() => { location.hash = "#/rooms"; });
		const archivedRooms = page.locator(".archived-rooms");
		await archivedRooms.locator(".archived-rooms-summary").click();
		const archivedRow = archivedRooms.locator(`.archived-room-row[data-room-id="${plover}"]`);
		await archivedRow.getByRole("button", { name: "Delete forever" }).click();
		await archivedRow.getByRole("button", { name: "Delete forever" }).click();
		await waitUntil(() => release !== undefined, "[setup] P38: Delete forever is done on the server, its answer held");
		await page.locator(".home-new-room").click();
		const form = page.locator(".create-room-overlay .create-room-form");
		await form.locator(".create-room-field").filter({ hasText: "Room name" }).locator("input").fill(NAME);
		await form.locator(".create-room-field").filter({ hasText: "Your name" }).locator("input").fill("Synthetic User");
		await form.getByRole("button", { name: "Create room" }).click();
		await inRoom(page, plover, "[setup] P38: the new Plover opened at the deleted room's address");
		await boxOf(page).fill(WORDS);
		const leave = async () => {
			await page.locator("aside.rooms-sidebar").getByRole("navigation", { name: "Pages" }).getByRole("button", { name: "All rooms", exact: true }).click();
			await page.getByRole("heading", { name: "All rooms", exact: true }).waitFor({ timeout: 15_000 });
		};
		const openPlover = async (label: string) => {
			await page.locator(".persistent-agent-card").filter({ hasText: NAME }).getByRole("link").click();
			await inRoom(page, plover, label);
		};
		await leave();
		await openPlover("[control] P38: the new Plover opened again");
		await waitUntil(async () => (await boxOf(page).inputValue()) === WORDS, "[control] P38: the words left in the new Plover are in its box before the answer comes");
		await leave();
		const answered = page.waitForResponse((response) => response.url().endsWith(`/api/persistent-agents/${encodeURIComponent(plover)}/purge`));
		await release!();
		assert((await answered).ok(), "[setup] P38: Delete forever's held answer says it was done");
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		await openPlover("P38: the new Plover opened after the answer");
		await waitUntil(async () => (await boxOf(page).inputValue()) === WORDS, "P38: the new Plover's box holds the words left in it once Delete forever's answer has come").catch(async (error) => { throw new Error(`${error.message}, got ${JSON.stringify(await boxOf(page).inputValue())}`); });
		await closeContext(context);
		ok("P38", "Delete forever's late answer leaves a new room made at the deleted room's address its unsent words");
	}

	// P43 and P44: words left unsent in a room here, then the room archived elsewhere. P43: Delete forever from here is
	// done on the server but its answer never comes, and a room is made again at the same address elsewhere. P44: the
	// room is restored elsewhere instead.
	for (const [row, NAME, WORDS, ending] of [["P43", "Avocet", "Count the avocets.", "made again"], ["P44", "Godwit", "Ring the godwits.", "restored"]] as const) {
		const made = await ask("POST", "/api/persistent-agents", { displayName: NAME, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		const room = String(made.agent?.agentId ?? made.agent?.id ?? "");
		assert(room, `[setup] ${row}: ${NAME}'s id`);
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openHome(page);
		await page.evaluate(() => { location.hash = "#/rooms"; });
		const door = page.locator(".persistent-agent-card").filter({ hasText: NAME });
		const toAllRooms = async () => {
			await page.locator("aside.rooms-sidebar").getByRole("navigation", { name: "Pages" }).getByRole("button", { name: "All rooms", exact: true }).click();
			await page.getByRole("heading", { name: "All rooms", exact: true }).waitFor({ timeout: 15_000 });
		};
		// Back from the other window: coming back to this one reads the rooms again.
		const cameBack = () => page.evaluate(() => { window.dispatchEvent(new Event("focus")); });
		const openRoom = async (label: string) => {
			await door.getByRole("link").click();
			await inRoom(page, room, label);
			await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		};
		await openRoom(`[setup] ${row}: ${NAME} opened`);
		await boxOf(page).fill(WORDS);
		await toAllRooms();
		await openRoom(`[control] ${row}: ${NAME} opened again`);
		assert((await boxOf(page).inputValue()) === WORDS, `[control] ${row}: the words left in ${NAME} wait in its box`);
		await toAllRooms();
		await ask("POST", `/api/persistent-agents/${encodeURIComponent(room)}/archive`, { confirmation: `DELETE ${room}` });
		await cameBack();
		await waitUntil(async () => (await door.count()) === 0, `[setup] ${row}: this page sees ${NAME} archived elsewhere`);
		if (ending === "made again") {
			let purged = false;
			await page.route(`**/api/persistent-agents/${encodeURIComponent(room)}/purge`, async (route) => {
				await route.fetch();
				purged = true;
				await route.abort("connectionreset");
			});
			const archivedRooms = page.locator(".archived-rooms");
			await archivedRooms.locator(".archived-rooms-summary").click();
			const archivedRow = archivedRooms.locator(`.archived-room-row[data-room-id="${room}"]`);
			await archivedRow.getByRole("button", { name: "Delete forever" }).click();
			await archivedRow.getByRole("button", { name: "Delete forever" }).click();
			await waitUntil(() => purged, `[setup] ${row}: Delete forever is done on the server, its answer lost`);
			const again = await ask("POST", "/api/persistent-agents", { displayName: NAME, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
			assert(String(again.agent?.agentId ?? again.agent?.id ?? "") === room, `[setup] ${row}: the new ${NAME} takes the deleted room's address`);
		} else {
			await ask("POST", `/api/persistent-agents/${encodeURIComponent(room)}/restore`, {});
		}
		await cameBack();
		await waitUntil(async () => (await door.count()) === 1, `[setup] ${row}: this page sees ${NAME} ${ending} elsewhere`);
		await openRoom(`${row}: ${NAME} opened once ${ending}`);
		const expected = ending === "made again" ? "" : WORDS;
		const got = await boxOf(page).inputValue();
		assert(got === expected, `${row}: ${ending === "made again" ? "the room made again at the address opens with an empty box" : "the restored room opens with the words left in it"}, got ${JSON.stringify(got)}`);
		await closeContext(context);
		ok(row, ending === "made again" ? "Delete forever's answer lost, a room made again elsewhere at the same address opens with an empty box" : "a room archived and restored elsewhere opens with the words left in it");
	}

	// P39: the mac app's window drags from a strip along its top, in the page's order: what comes last at a point decides.
	{
		const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36 ExxpertsDesktop/0.14.5";
		const context = await browser.newContext({ viewport: { width: 1280, height: 520 }, userAgent: MAC });
		const page = await context.newPage();
		await openHome(page);
		assert(await page.evaluate(() => document.documentElement.classList.contains("desktop-app-mac")), "[setup] P39: the mac app's look is on");
		const turns = page.locator(".memory-chat-thread .memory-chat-turn");
		// The chat Ask your rooms keeps may hold earlier rows' questions: each one asked here adds an answer to it.
		const answers = page.locator(".memory-chat-thread").getByText("Answer from the model.");
		for (const [n, question] of ["What is open this week?", "And next week?", "Who asked for the budget?", "When is the kickoff?"].entries()) {
			const had = await answers.count();
			await page.getByRole("textbox", { name: "Ask your rooms" }).fill(question);
			await page.getByRole("button", { name: "Ask", exact: true }).click();
			await waitUntil(async () => (await answers.count()) > had && (await page.locator(".memory-chat-thread .is-asking, .memory-chat-thread [data-streaming]").count()) === 0, `[setup] P39: question ${n + 1} is answered`);
		}
		await turns.last().scrollIntoViewIfNeeded();
		await waitUntil(async () => (await turns.first().evaluate((turn) => turn.getBoundingClientRect().top)) < (await page.locator(".memory-chat-head").evaluate((head) => head.getBoundingClientRect().top)), "[control] P39: the chat has scrolled under its head");
		const [headTop, stripBottom] = await page.evaluate(() => [document.querySelector(".memory-chat-head")!.getBoundingClientRect().top, document.querySelector(".desktop-drag-strip")!.getBoundingClientRect().bottom]);
		assert(stripBottom > 0 && headTop >= stripBottom, `P39: the chat's head stays below the window's drag strip, head at ${headTop}, strip ending at ${stripBottom}`);
		for (const name of ["← Home", "Clear chat"]) {
			const drags = await page.locator(".memory-chat-head").getByRole("button", { name, exact: true }).evaluate((button) => {
				const box = button.getBoundingClientRect();
				const x = box.left + box.width / 2, y = box.top + box.height / 2;
				const regions = [...document.querySelectorAll("*")]
					.filter((el) => ["drag", "no-drag"].includes(getComputedStyle(el).getPropertyValue("-webkit-app-region")))
					.filter((el) => { const at = el.getBoundingClientRect(); return at.left <= x && x <= at.right && at.top <= y && y <= at.bottom; });
				return regions.length > 0 && getComputedStyle(regions[regions.length - 1]!).getPropertyValue("-webkit-app-region") === "drag";
			});
			assert(!drags, `P39: a click on ${name} presses it, not dragging the mac app's window`);
		}
		await closeContext(context);
		ok("P39", "the mac app: an Ask your rooms chat scrolled to its end keeps its head's buttons where a click presses them");
	}

	// P24: Ask your rooms' room menu on a narrow phone.
	{
		const LONG = "The quarterly planning room for the northern region's client contracts";
		await ask("POST", "/api/persistent-agents", { displayName: LONG, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		const context = await browser.newContext({ viewport: { width: 360, height: 844 }, hasTouch: true, isMobile: true });
		const page = await context.newPage();
		await openHome(page);
		const rooms = page.getByRole("button", { name: /^Rooms to ask: / });
		await rooms.click();
		const menu = page.getByRole("menu", { name: "Rooms to ask" });
		await menu.getByRole("menuitemcheckbox", { name: LONG }).click();
		await waitUntil(async () => (await menu.getByRole("menuitemcheckbox", { name: LONG }).getAttribute("aria-checked")) === "true", "[control] P24: the long-named room is picked");
		const seen = await menu.evaluate((list) => {
			const picked = [...list.querySelectorAll('[role="menuitemcheckbox"][aria-checked="true"]')].map((row) => row.lastElementChild!.getBoundingClientRect());
			const box = list.getBoundingClientRect();
			return { left: box.left, right: box.right, width: window.innerWidth, marks: picked.map((mark) => ({ left: mark.left, right: mark.right })), sideways: document.documentElement.scrollWidth - window.innerWidth };
		});
		// The page's own side margin, the menu's left, is kept on its right too: a menu at the very edge is one letter from cut off.
		assert(seen.left >= 8 && seen.right <= seen.width - seen.left && seen.sideways <= 0, `P24: the room menu stays on the screen within its margins, got ${JSON.stringify(seen)}`);
		assert(seen.marks.length === 1 && seen.marks[0]!.right <= seen.right && seen.marks[0]!.left >= seen.left, `P24: the picked room's mark shows inside the menu, got ${JSON.stringify(seen)}`);
		await closeContext(context);
		ok("P24", "on a 360px phone the room menu, with a long room name picked, stays within the page's margins with its mark");
	}
	const roomNamed = async (name: string) => ((await ask("GET", "/api/persistent-agents")) as Array<{ id: string; displayName: string; lastUsedAt: string | null }>).find((room) => room.displayName === name);
	const doorOf = (page: Page, name: string) => page.locator(".room-door").filter({ has: page.locator("h2", { hasText: new RegExp(`^${name}$`) }) });

	// P40: when a room was last used, on its door.
	{
		const used = await roomNamed("Desk"), unused = await roomNamed("The quarterly planning room for the northern region's client contracts");
		assert(used?.lastUsedAt && unused && !unused.lastUsedAt, `[control] P40: Desk was used here and the long-named room never was, got ${JSON.stringify([used, unused])}`);
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		await doorOf(page, "Desk").waitFor({ timeout: 20_000 });
		const line = (await doorOf(page, "Desk").locator(".door-used").textContent({ timeout: 5_000 }).catch(() => null)) ?? "";
		assert(/^Used (just now|\d+ min ago)$/.test(line), `P40: Desk's door says when it was used, got ${JSON.stringify(line)}`);
		const face = await doorOf(page, "Desk").locator("h2").evaluate((name) => getComputedStyle(name).fontFamily.split(",")[0]!.trim().replace(/^["']|["']$/g, ""));
		assert(face === "Sen", `P40: a door's room name is in the app's text face, Sen, got ${JSON.stringify(face)}`);
		const quiet = doorOf(page, unused.displayName);
		await quiet.waitFor({ timeout: 10_000 });
		assert(await quiet.locator(".door-used").count() === 0 && !/Used /.test(await quiet.innerText()), `P40: a room never used says nothing of it, got ${JSON.stringify(await quiet.innerText())}`);
		await closeContext(context);
		ok("P40", "a room used here says when on its door, and a room never used says nothing");
	}

	// P41: no row under Ask your rooms' box for the last question.
	{
		const kept = (await ask("GET", "/api/memory/ask/chat")) as { chat?: { exchanges?: Array<{ question: string }> } };
		const earlier = (kept.chat?.exchanges ?? []).map((one) => one.question);
		assert(earlier.includes("When is the kickoff?"), `[control] P41: the kept chat holds the earlier questions, got ${JSON.stringify(earlier)}`);
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		const read = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/memory/ask/chat" && response.request().method() === "GET", { timeout: 20_000 });
		await openHome(page);
		await read;
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		const under = await page.locator(".memory-ask-home").innerText();
		assert(!earlier.some((question) => under.includes(question)) && await page.locator(".memory-ask-home button").filter({ hasText: /You asked|couldn't be loaded/ }).count() === 0, `P41: nothing under the box shows an earlier question, got ${JSON.stringify(under)}`);
		await page.getByRole("textbox", { name: "Ask your rooms" }).fill("Anything new on the kickoff?");
		await page.getByRole("button", { name: "Ask", exact: true }).click();
		const questions = page.locator(".memory-chat-turn .bubble.user");
		await waitUntil(async () => (await questions.allInnerTexts()).at(-1) === "Anything new on the kickoff?", "P41: the question opens the chat");
		const shown = await questions.allInnerTexts();
		assert(shown.includes("When is the kickoff?") && shown.indexOf("When is the kickoff?") < shown.length - 1, `P41: the earlier questions are above it, got ${JSON.stringify(shown)}`);
		await closeContext(context);
		ok("P41", "Home shows no row for the last question, and the next question opens the same chat with the earlier ones above");
	}

	// P42: Maintain and the gear on a 320px door, by touch.
	{
		const desk = await roomNamed("Desk");
		assert(desk, "[setup] P42: Desk");
		const context = await browser.newContext({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });
		await context.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: "synthetic-owner", name: "Synthetic User", admin: true }, signOut: null, publicPages: null }) }));
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		const door = doorOf(page, "Desk");
		const maintain = door.getByRole("button", { name: "Maintain", exact: true });
		await maintain.waitFor({ timeout: 20_000 });
		assert(await maintain.isEnabled(), "[control] P42: Desk's Maintain can be pressed");
		// Measured once the browser has drawn the door: before, a door sized by its insides has no height (content-visibility: auto), so a scroll or a tap would land elsewhere.
		await maintain.scrollIntoViewIfNeeded();
		await waitUntil(() => maintain.evaluate((button) => button.checkVisibility({ contentVisibilityAuto: true })), "[setup] P42: Desk's door is drawn");
		await maintain.scrollIntoViewIfNeeded();
		// No function by name in here: the smokes' compiler would wrap it in a helper the page doesn't have.
		const [maintainBox, gearBox, trackBox] = await door.evaluate((element) => [[...element.querySelectorAll("button")].find((button) => button.textContent === "Maintain"), element.querySelector(".card-gear-btn"), element.querySelector(".memory-meter-track") ?? element.querySelector(".door-memory")]
			.map((el) => { const r = el!.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; }));
		const boxes = { maintain: maintainBox!, gear: gearBox!, track: trackBox! };
		assert(boxes.gear.top >= boxes.maintain.bottom && boxes.gear.top >= boxes.track.bottom, `P42: the gear is in a row of its own, under Maintain and the meter, got ${JSON.stringify(boxes)}`);
		const chooser = page.locator('[aria-label="Memory maintenance chooser"]');
		await page.touchscreen.tap(boxes.maintain.right - 3, (boxes.maintain.top + boxes.maintain.bottom) / 2);
		await chooser.or(page.locator(".rs-shell")).first().waitFor({ timeout: 10_000 });
		assert(await chooser.count() === 1 && await page.locator(".rs-shell").count() === 0, "P42: a tap on Maintain's right edge opens Maintain, not Room settings");
		await closeContext(context);
		const second = await browser.newContext({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });
		await second.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true, person: { id: "synthetic-owner", name: "Synthetic User", admin: true }, signOut: null, publicPages: null }) }));
		const again = await second.newPage();
		await openAppHome(again, baseUrl);
		const gearAgain = doorOf(again, "Desk").getByRole("button", { name: "Room settings", exact: true });
		await gearAgain.scrollIntoViewIfNeeded({ timeout: 20_000 });
		await waitUntil(() => gearAgain.evaluate((button) => button.checkVisibility({ contentVisibilityAuto: true })), "[setup] P42: Desk's door is drawn again");
		await gearAgain.scrollIntoViewIfNeeded();
		const at = (await gearAgain.boundingBox())!;
		await again.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
		await again.locator(".rs-shell").or(again.locator('[aria-label="Memory maintenance chooser"]')).first().waitFor({ timeout: 10_000 });
		assert(await again.locator(".rs-shell").count() === 1 && await again.locator('[aria-label="Memory maintenance chooser"]').count() === 0, "P42: a tap on the gear opens Room settings");
		await closeContext(second);
		ok("P42", "at 320px by touch, Maintain's right edge opens Maintain and the gear, in its own row, opens Room settings");
	}

	// P45: an address that names no page, loaded: Home under it, the address as typed. Read once Home has its read's
	// answer: the address is written, if at all, as the page starts, before that answer.
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		await openAppHome(page, baseUrl);
		// Whichever page shows first, Home, another or the error page, so a wrong one fails on what it shows.
		const homeHeading = page.locator(".home-view h1");
		const shown = async (label: string) => {
			await homeHeading.or(page.locator(".landing h1")).or(page.getByText("Something went wrong on this page")).first().waitFor({ timeout: 20_000 });
			assert(await homeHeading.isVisible() && await page.getByText("Something went wrong on this page").count() === 0, `${label}: Home shows, got ${JSON.stringify(await page.locator("h1").first().textContent().catch(() => null))}`);
		};
		const loadedAt = async (address: string) => {
			await page.goto("about:blank");
			const read = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/home", { timeout: 20_000 });
			// Handled here too, so a page that fails first fails on what it shows.
			read.catch(() => {});
			await page.goto(`${baseUrl}/${address}`);
			await shown(`P45 ${address}`);
			await read;
			return page.evaluate(() => location.hash);
		};
		const toAllRooms = async (label: string) => {
			await page.getByRole("button", { name: "All rooms", exact: true }).click();
			await waitUntil(async () => (await page.evaluate(() => location.hash)) === "#/rooms", label);
		};
		const old = await loadedAt("#/memory");
		assert(old === "#/", `[control] P45: the old name "#/memory" becomes Home's address, got ${JSON.stringify(old)}`);
		const typed = await loadedAt("#/nowhere/at-all");
		assert(typed === "#/nowhere/at-all", `P45: an address that names no page stays as typed under Home, got ${JSON.stringify(typed)}`);
		// Moved to after load, from Home: Home shows nothing new, so the address is read where Back finds it.
		await page.evaluate(() => { location.hash = "#/nowhere/else"; });
		await toAllRooms("P45: a move from there writes its own address");
		await page.goBack();
		await waitUntil(async () => (await page.evaluate(() => location.hash)) === "#/nowhere/else" && await homeHeading.isVisible(), "P45: Back returns to the address moved to from Home, under Home");
		// And from an open room: Home shows under the address as typed, and Back reopens the room.
		const desk = await roomNamed("Desk");
		assert(desk, "[setup] P45: Desk");
		await page.evaluate((id) => { location.hash = `#/room/${id}`; }, desk.id);
		await inRoom(page, desk.id, "[setup] P45: Desk opens");
		await page.evaluate(() => { location.hash = "#/nowhere/third"; });
		await shown("P45 #/nowhere/third from a room");
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		const fromRoom = await page.evaluate(() => location.hash);
		assert(fromRoom === "#/nowhere/third", `P45: an address moved to from a room stays as typed under Home, got ${JSON.stringify(fromRoom)}`);
		await page.goBack();
		await inRoom(page, desk.id, "P45: Back reopens the room");
		// Names every object holds by itself are no page's either, loaded or moved to.
		const inherited = await loadedAt("#/constructor");
		assert(inherited === "#/constructor", `P45: "#/constructor" stays as typed under Home, got ${JSON.stringify(inherited)}`);
		await toAllRooms("[setup] P45: All rooms after #/constructor");
		await page.evaluate(() => { location.hash = "#/valueOf"; });
		await shown("P45 #/valueOf from All rooms");
		// The address is written, if at all, as the screen changes: read once the page has drawn the change.
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		const moved = await page.evaluate(() => location.hash);
		assert(moved === "#/valueOf", `P45: "#/valueOf" moved to stays as typed under Home, got ${JSON.stringify(moved)}`);
		await closeContext(context);
		ok("P45", "an address that names no page shows Home and stays as typed until the person moves on, names every object holds included; an old page name becomes today's");
	}
	console.log("home-page-ui smoke: ok");
} finally {
	if (browser) await closeBrowser(browser);
	await stopSmokeServer(server);
	provider.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
