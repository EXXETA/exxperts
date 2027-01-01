// The finder as a person uses it, in a real page against a real server with a synthetic model.
//
// U1  Ctrl+K while typing in a room opens it; Esc closes it, and the cursor and the words typed are where they were
// U2  Ctrl+K then Enter goes to the room before, ready to type in, and the same keys go back again
// U3  a note found in another room opens that room's Memory tab at the note, its folded topic opened and the note lit
// U4  a message found opens its room at the message: far up, in an answer's folded steps, and above a cleared screen
// U5  the arrows, Home and End move the mark; a list that changes under a resting mouse leaves it; a late answer for
//     fewer letters is dropped; Enter pressed before the answer opens the first thing found
// U6  nothing found says so; a search the server fails says so and is tried again; New room called … opens the form with the name in it; Ask all rooms fills its window's box and sends nothing
// U7  a question on screen keeps its keys: the finder does not open over it; over Settings it opens, and a room chosen there closes Settings
// U8  on a phone it fills the screen, has a Close, and a message found shows in place of the panel over the chat; a phone that may only look finds rooms and notes, whose memory it opens, and is offered nothing it can't do
// U10 a day typed beside the words finds what was said then, under that day's name; from the place found a button leads back to where the person was reading, in this room and in another
// U11 one window in place of another (the search and its question, Settings, New room) leaves the page behind them dimmed in every frame
// U9  what is typed in the finder, in New room and in Settings while a room is still opening stays when that room takes the screen
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome } from "./smoke-open-app.js";
import { freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("finder UI smoke skipped (Chromium not installed)");
	process.exit(0);
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-finder-ui-"));
const agentsRoot = path.join(tempHome, "rooms");
const agentDir = path.join(tempHome, ".exxperts", "agent");
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.HOME = process.env.USERPROFILE = tempHome;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
const ok = (row: string, what: string) => console.log(`  ok  ${row}: ${what}`);
const until = waitEvery(50, 15_000);

async function ask(method: string, target: string, body?: unknown): Promise<any> {
	const res = await fetch(`${base}${target}`, { method, headers: { ...SMOKE_AUTH_HEADERS, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
	const text = await res.text();
	assert.ok(res.ok, `${method} ${target}: ${res.status} ${text.slice(0, 300)}`);
	return text ? JSON.parse(text) : null;
}

const box = (page: Page) => page.getByRole("combobox", { name: "Find", exact: true });
const rows = (page: Page) => page.locator(".finder-row");
const marked = (page: Page) => page.locator('.finder-row[aria-selected="true"]');
const composer = (page: Page) => page.locator(".composer textarea").first();
const inRoom = (page: Page, name: string) => page.locator(".topbar").getByText(name, { exact: true }).first().waitFor();
const openFinder = async (page: Page) => { await page.keyboard.press("ControlOrMeta+k"); await box(page).waitFor(); };
const group = (page: Page, name: string) => page.locator(`.finder-group[aria-label="${name}"] .finder-row`);
/** Lit, and in the part of its list that shows. */
const showsLit = (page: Page, words: string) => until(() => page.evaluate((words) => {
	const lit = document.querySelector("[data-found]");
	const view = lit?.closest(".messages, .memory-panel-body")?.getBoundingClientRect();
	const at = lit?.getBoundingClientRect();
	return !!lit && !!at && !!view && lit.textContent!.includes(words) && at.bottom > view.top && at.top < view.bottom && at.width > 0;
}, words), `"${words}" is on screen and lit`);
const focusIsInBox = (page: Page) => until(() => composer(page).evaluate((area) => document.activeElement === area), "the message box has the focus");

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
try {
	const write = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
	write(path.join(agentDir, "models.json"), { providers: { fake: { name: "Fake", baseUrl: "http://127.0.0.1:9", api: "anthropic-messages", apiKey: "synthetic", models: [{ id: "fake", name: "Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } } });
	write(path.join(tempHome, ".exxperts", "app", "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake", providerId: "fake", label: "Fake", roomModels: ["fake"], learnModel: "fake", reviewMemoryModel: "fake" }] });
	write(path.join(tempHome, ".exxperts", "app", "persistent-agent-ai-profile.json"), { profileId: "custom-fake" });
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	await waitEvery(150)(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server has started", 60_000);

	const threads = await import("../src/persistent-agent-threads.js");
	const model = { provider: "fake", model: "fake" };
	const newRoom = async (displayName: string): Promise<string> => (await ask("POST", "/api/persistent-agents", { displayName, userName: "Synthetic User" })).agent.agentId;
	const chat = (room: string, thread: string, items: unknown[]) => {
		threads.writePersistentAgentThread(room, thread, { state: "standby", origin: "home", model, items } as any);
		threads.writePersistentAgentRuntimeState(room, { state: "standby", activeThreadId: thread, model } as any);
	};
	const note = (room: string, kind: "fact" | "item", text: string) => ask("POST", `/api/persistent-agents/${room}/memory/entries`, { kind, text });
	const desk = await newRoom("Desk"), trip = await newRoom("Lisbon trip"), archive = await newRoom("Old plans");
	await newRoom("Reading list");
	const talk = (from: number, to: number) => Array.from({ length: to - from }, (_, at) => [
		{ kind: "user", id: `u${from + at}`, text: `Question number ${from + at}?`, ts: 1_000 * (from + at) },
		{ kind: "assistant", id: `a${from + at}`, text: `Answer number ${from + at}. ${"It goes on for a while. ".repeat(12)}`, ts: 1_000 * (from + at) + 500 },
	]).flat();
	const step = (id: string, details?: object) => ({ kind: "tool", id, name: "read", callId: `call_${id}`, args: { path: `${id}.md` }, status: "done", result: "ok", details });
	chat(desk, "pi_desk_chat", [{ kind: "user", id: "q1", text: "Hello desk", ts: 1 }, { kind: "assistant", id: "r1", text: "Hello.", ts: 2 }]);
	chat(trip, "pi_trip_chat", [
		...talk(1, 4),
		{ kind: "user", id: "far", text: "Which tram goes to the aquarium?", ts: 5_000 },
		{ kind: "assistant", id: "far-answer", text: "Number 15.", ts: 5_100 },
		{ kind: "user", id: "steps", text: "Look it all up", ts: 6_000 },
		step("s1"), { kind: "assistant", id: "between", text: "First the timetable, then the funicular.", ts: 6_100 }, step("s2", { saidBefore: true }),
		{ kind: "assistant", id: "looked", text: "All looked up, and the boat goes every ten minutes.", ts: 6_200 },
		...talk(10, 24),
	]);
	chat(archive, "pi_plans_chat", [{ kind: "user", id: "p1", text: "The walrus plan", ts: 1 }, { kind: "assistant", id: "p2", text: "Noted.", ts: 2 }]);
	await ask("PUT", `/api/persistent-agents/${archive}/cleared-screen`, { upTo: "p2" });
	const zoo = await newRoom("Zoo");
	chat(zoo, "pi_zoo_chat", [{ kind: "user", id: "z1", text: "The narwhal asks again", ts: new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 1, 12).getTime() }, { kind: "assistant", id: "z2", text: "Give it a fish.", ts: Date.now() - 86_400_000 }]);
	for (let at = 0; at < 8; at++) await note(trip, "fact", `Packing list part ${at + 1}: socks`);
	await note(trip, "fact", "The hotel has a yellow door");
	await note(desk, "item", "Order the paperclips");
	await note(desk, "fact", "The tiler starts on Monday");

	browser = await chromium.launch();
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await openAppHome(page, base);
	await page.locator(".landing").getByRole("link", { name: "Open Lisbon trip" }).first().click();
	await inRoom(page, "Lisbon trip");
	// The room shows a moment before the address names it; until then, setting the old address again changes nothing.
	await page.waitForURL(/#\/room\//);
	await page.evaluate(() => { location.hash = "#/rooms"; });
	await page.locator(".landing").getByRole("link", { name: "Open Desk" }).first().click();
	await inRoom(page, "Desk");

	await composer(page).fill("half a sentence");
	await composer(page).evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(4, 4));
	await openFinder(page);
	assert.ok(await box(page).evaluate((input) => document.activeElement === input), "U1 the finder takes what is typed next");
	assert.match(await rows(page).first().innerText(), /Lisbon trip/, "U1 the room before stands first");
	assert.equal(await rows(page).filter({ hasText: "Desk" }).count(), 0, "U1 the room one is in is not offered");
	await page.keyboard.press("Escape");
	await box(page).waitFor({ state: "detached" });
	await page.keyboard.type("way ");
	assert.equal(await composer(page).inputValue(), "halfway  a sentence", "U1 the words and the cursor are where they were");
	ok("U1", "opens while typing, and Esc gives the cursor back");

	await openFinder(page);
	await page.keyboard.press("Enter");
	await inRoom(page, "Lisbon trip");
	await focusIsInBox(page);
	await openFinder(page);
	await page.keyboard.press("Enter");
	await inRoom(page, "Desk");
	await focusIsInBox(page);
	assert.equal(await composer(page).inputValue(), "halfway  a sentence", "U2 the words begun there are kept");
	ok("U2", "back and forth between two rooms with the same keys");

	await openFinder(page);
	await box(page).pressSequentially("yell");
	await group(page, "Notes and things to do").first().waitFor();
	// The rows for "y" stand there while the search for all four letters runs.
	await marked(page).locator("mark").filter({ hasText: /^yell$/ }).waitFor();
	assert.equal(await marked(page).locator("mark").innerText(), "yell", "U3 the letters typed are marked");
	assert.match(await marked(page).innerText(), /Lisbon trip · Note/, "U3 the row says where it is");
	await page.keyboard.press("Enter");
	await inRoom(page, "Lisbon trip");
	await showsLit(page, "yellow door");
	assert.ok(await page.locator(".memory-panel").isVisible(), "U3 on the Memory tab");
	ok("U3", "a note opens at its place in its room's memory");

	const toMessage = async (words: string, whole: string) => {
		await openFinder(page);
		await box(page).fill(words);
		await group(page, "Messages").first().waitFor();
		await until(async () => (await group(page, "Messages").first().innerText()).toLowerCase().includes(words), `"${words}" is found`);
		await group(page, "Messages").first().click();
		await showsLit(page, whole);
	};
	await toMessage("aquarium", "Which tram goes to the aquarium?");
	await page.waitForTimeout(1_200);
	assert.ok(await page.locator('.messages [data-item="far"]').evaluate((row) => { const at = row.getBoundingClientRect(), view = row.closest(".messages")!.getBoundingClientRect(); return at.top >= view.top && at.bottom <= view.bottom; }), "U4 it stays in view");
	assert.equal(await page.locator('.messages [data-item="between"]').count(), 0, "U4 what it said too early is folded");
	await toMessage("funicular", "then the funicular");
	await toMessage("walrus", "The walrus plan");
	await inRoom(page, "Old plans");
	ok("U4", "a message opens at its place, also folded or above a cleared screen");

	// Not the one in the copy of the room just left, which stands until the next is whole.
	const back = page.locator(".way-back:not(.page-left *)");
	/** The message at the chat's top edge, and how far from it. */
	const reading = () => page.evaluate(() => {
		const chat = document.querySelector(".messages")!, top = chat.getBoundingClientRect().top;
		const row = [...chat.querySelectorAll<HTMLElement>("[data-item]")].find((each) => each.getBoundingClientRect().bottom > top + 8)!;
		return { id: row.dataset.item!, at: Math.round(row.getBoundingClientRect().top - top) };
	});
	const isThere = (was: { id: string; at: number }, what: string) => { let now = was; return until(async () => { now = await reading(); return now.id === was.id && Math.abs(now.at - was.at) < 6; }, what).catch((error: Error) => { throw new Error(`${error.message}: ${JSON.stringify(now)}, not ${JSON.stringify(was)}`); }); };
	await openFinder(page);
	await box(page).fill("narwhal yesterday");
	await group(page, "Yesterday").first().waitFor();
	assert.match(await marked(page).innerText(), /The narwhal asks again/, "U10 what was said that day comes first");
	assert.equal(await group(page, "Messages").filter({ hasText: "asks again" }).count(), 0, "U10 and stands there once");
	assert.equal(await group(page, "Messages").count(), 0, "U10 what doesn't hold the day's name isn't among the words found");
	await box(page).fill("socks today");
	await group(page, "Today").nth(5).waitFor();
	await page.getByRole("option", { name: "Show 2 more" }).first().click();
	await group(page, "Today").nth(7).waitFor();
	assert.equal(await page.getByRole("option", { name: /^Show / }).count(), 0, "U10 a day's notes that didn't fit are counted, and one press brings them");
	await until(async () => (await marked(page).innerText()).includes("socks") && await marked(page).evaluate((row) => [...row.parentElement!.querySelectorAll('[role="option"]')].indexOf(row)) === 6, "the mark is on the first new one");
	await box(page).fill("narwhal yesterday");
	await group(page, "Yesterday").first().waitFor();
	await page.keyboard.press("Enter");
	await inRoom(page, "Zoo");
	await showsLit(page, "The narwhal asks again");
	assert.equal(await back.textContent(), "Back to Lisbon trip", "U10 found one after the other, the way back leads to where the search began");
	await back.click();
	await inRoom(page, "Lisbon trip");
	assert.equal(await back.count(), 0, "U10 back there it is gone");
	await page.waitForTimeout(300);
	const was = await reading();
	await toMessage("aquarium", "Which tram goes to the aquarium?");
	await page.waitForTimeout(1_200);
	await toMessage("number 23", "number 23");
	assert.equal(await back.textContent(), "Back to where you were", "U10 the same after a jump within the chat");
	await back.click();
	await isThere(was, "U10 back at the message that was being read");
	await toMessage("narwhal", "The narwhal asks again");
	await inRoom(page, "Zoo");
	await page.locator(".rooms-sidebar").getByText("Reading list", { exact: true }).first().click();
	await inRoom(page, "Reading list");
	await page.locator(".rooms-sidebar").getByText("Zoo", { exact: true }).first().click();
	await inRoom(page, "Zoo");
	assert.equal(await back.count(), 0, "U10 gone somewhere else by themselves, the person isn't led back");
	await openFinder(page);
	await page.keyboard.press("Escape");
	ok("U10", "a day narrows a search, and what it leads to has a way back");

	await openFinder(page);
	await rows(page).nth(1).waitFor();
	const count = await rows(page).count();
	await page.keyboard.press("ArrowDown");
	assert.equal(await marked(page).getAttribute("id"), await rows(page).nth(1).getAttribute("id"), "U5 down");
	assert.equal(await box(page).getAttribute("aria-activedescendant"), await marked(page).getAttribute("id"), "U5 a screen reader is told");
	await page.keyboard.press("End");
	assert.equal(await marked(page).getAttribute("id"), await rows(page).nth(count - 1).getAttribute("id"), "U5 End");
	await page.keyboard.press("ArrowDown");
	assert.equal(await marked(page).getAttribute("id"), await rows(page).first().getAttribute("id"), "U5 round to the first");
	const third = (await rows(page).nth(2).boundingBox())!;
	await page.mouse.move(third.x + 60, third.y + 10);
	await page.mouse.move(third.x + 64, third.y + 12);
	assert.equal(await marked(page).getAttribute("id"), await rows(page).nth(2).getAttribute("id"), "U5 the mouse marks as it moves");
	await box(page).fill("pack");
	await group(page, "Notes and things to do").nth(5).waitFor();
	assert.equal(await marked(page).getAttribute("id"), await rows(page).first().getAttribute("id"), "U5 new results under a resting mouse start at the first");
	await rows(page).filter({ hasText: "Show 2 more" }).click();
	await group(page, "Notes and things to do").nth(7).waitFor();
	assert.equal(await group(page, "Notes and things to do").count(), 8, "U5 all of them");
	assert.equal(await marked(page).getAttribute("id"), await rows(page).nth(6).getAttribute("id"), "U5 the first of the new ones is marked");

	let letGo = () => {};
	const held = new Promise<void>((resolve) => { letGo = resolve; });
	await page.route("**/api/find?q=pap*", async (route) => { if (new URL(route.request().url()).searchParams.get("q") === "pap") await held; await route.continue().catch(() => {}); });
	await box(page).fill("pap");
	await box(page).fill("yellow");
	await until(async () => /yellow/.test(await rows(page).first().innerText()), "the newer answer shows");
	letGo();
	await page.waitForTimeout(300);
	assert.match(await rows(page).first().innerText(), /yellow/, "U5 the late answer is dropped");
	let slow = () => {};
	const waits = new Promise<void>((resolve) => { slow = resolve; });
	await page.route("**/api/find?q=paperclips*", async (route) => { await waits; await route.continue(); });
	await box(page).fill("paperclips");
	await page.keyboard.press("Enter");
	await page.waitForTimeout(200);
	assert.ok(await box(page).isVisible(), "U5 Enter ahead of the answer opens nothing that was found before");
	slow();
	await inRoom(page, "Desk");
	await showsLit(page, "Order the paperclips");
	await page.unrouteAll({ behavior: "ignoreErrors" });
	ok("U5", "the keyboard, the mouse and slow answers never fight over the marked row");

	const own = group(page, "In exxperts");
	for (const [typed, name] of [["settings", "Settings"], ["setings", "Settings"], ["all rooms", "All rooms"], ["shortcuts", "Shortcuts"], ["keys", "Shortcuts"], ["usage", "Usage"], ["cost", "Usage"], ["scheduled", "Scheduled"], ["dark", "Dark theme"], ["new room", "New room"], ["connect mail", "Connect mail or calendar"]] as const) {
		await openFinder(page);
		await box(page).fill(typed);
		await own.first().waitFor();
		assert.equal((await own.first().innerText()).trim(), name, `U6 "${typed}" finds ${name}`);
		await page.keyboard.press("Escape");
	}
	// "tiler" is one slip from "timer", which is Scheduled: the note that has the word stands first, and Enter waits for it.
	await openFinder(page);
	await box(page).fill("tiler");
	await own.first().waitFor();
	assert.match(await rows(page).first().innerText(), /The tiler starts on Monday/, "U6 a page that is only guessed stands after what has the word");
	await page.keyboard.press("Escape");
	await openFinder(page);
	await page.keyboard.type("setings");
	await page.keyboard.press("Enter");
	await page.getByRole("heading", { name: "Settings", exact: true }).first().waitFor();
	await page.keyboard.press("Escape");
	await openFinder(page);
	await box(page).fill("dark");
	await own.first().click();
	await until(() => page.evaluate(() => document.documentElement.dataset.theme !== "light"), "Dark theme makes it dark");
	await openFinder(page);
	await box(page).fill("keys");
	await own.first().click();
	await page.getByRole("dialog", { name: "Shortcuts" }).waitFor();
	await page.keyboard.press("Escape");
	await openFinder(page);
	await box(page).fill("zanzibar");
	await page.locator(".finder-line").filter({ hasText: "Nothing found for zanzibar." }).waitFor();
	await rows(page).filter({ hasText: "New room called zanzibar" }).click();
	const form = page.getByRole("dialog", { name: "Create room" });
	assert.equal(await form.getByLabel("Room name").inputValue(), "zanzibar", "U6 the name is filled in");
	await form.getByRole("button", { name: "Cancel" }).click();
	const asked: string[] = [];
	page.on("request", (request) => { if (request.method() !== "GET" && /ask|table/.test(new URL(request.url()).pathname)) asked.push(request.url()); });
	await openFinder(page);
	await box(page).fill("zanzibar");
	await rows(page).filter({ hasText: "Ask all rooms: zanzibar" }).click();
	const home = page.locator(".memory-ask-box textarea");
	await home.waitFor();
	await until(() => home.evaluate((area: HTMLTextAreaElement) => document.activeElement === area && area.value === "zanzibar"), "the window's box holds the words, ready");
	await page.waitForTimeout(300);
	assert.deepEqual(asked, [], "U6 nothing is sent");
	await openFinder(page);
	await page.route("**/api/find?q=paper*", (route) => route.fulfill({ status: 500, json: { error: "Synthetic" } }));
	await box(page).fill("paper");
	await page.locator(".finder-line").filter({ hasText: "can't be searched right now" }).waitFor();
	await page.unrouteAll({ behavior: "ignoreErrors" });
	await rows(page).filter({ hasText: "Try again" }).click();
	await group(page, "Notes and things to do").filter({ hasText: "paperclips" }).waitFor();
	await page.keyboard.press("Escape");
	// A whole question is for the rooms: they come first, before the notes that have its words.
	await openFinder(page);
	await box(page).fill("the tiler starts?");
	await group(page, "Notes and things to do").filter({ hasText: "The tiler starts on Monday" }).waitFor();
	assert.match(await rows(page).first().innerText(), /^Ask all rooms: the tiler starts\?/, "U6 a question has Ask all rooms on top");
	await page.keyboard.press("Escape");
	ok("U6", "nothing found, a room by that name, and the question left for the person to send");

	// How dimmed the page is in every frame from the press until long after both windows would have moved.
	const dimmedThrough = async (from: string, to: Locator, press: () => Promise<void>) => {
		await page.waitForTimeout(300);
		await page.evaluate(() => {
			const seen = ((window as any).dimmed = [] as number[]);
			(window as any).look = () => {
				seen.push(Math.max(0, ...[...document.querySelectorAll(".finder-veil, .settings-dialog-backdrop, .room-settings-overlay")].map((veil) => Number(getComputedStyle(veil).opacity))));
				if ((window as any).dimmed === seen) requestAnimationFrame((window as any).look);
			};
			(window as any).look();
		});
		await press();
		await to.waitFor();
		await page.waitForTimeout(400);
		const seen = await page.evaluate(() => { const all = (window as any).dimmed as number[]; (window as any).dimmed = null; return all; });
		assert.ok(seen.length > 5 && Math.min(...seen) === 1, `U11 from ${from} the page stays dimmed in every frame, got ${JSON.stringify(seen)}`);
	};
	const asksAll = page.getByRole("dialog", { name: "Ask all rooms" }), config = page.getByRole("dialog", { name: "Settings", exact: true });
	await openFinder(page);
	await box(page).fill("zanzibar");
	const askRow = rows(page).filter({ hasText: "Ask all rooms: zanzibar" });
	await askRow.waitFor();
	await dimmedThrough("the search to its question", asksAll, () => askRow.click());
	await page.keyboard.press("Escape");
	await openFinder(page);
	await dimmedThrough("the search to Settings", config, () => rows(page).filter({ hasText: "Settings" }).first().click());
	await openFinder(page);
	await dimmedThrough("the search over Settings to all rooms", asksAll, () => rows(page).filter({ hasText: "Ask all rooms" }).first().click());
	await page.keyboard.press("Escape");
	await openFinder(page);
	await dimmedThrough("the search to New room", form, () => rows(page).filter({ hasText: "New room" }).first().click());
	await form.getByRole("button", { name: "Cancel" }).click();
	await form.waitFor({ state: "detached" });
	await page.evaluate(() => { const began = ((window as any).began = [] as string[]); document.addEventListener("animationstart", (event) => { began.push(event.animationName); }); });
	await page.waitForTimeout(100);
	await openFinder(page);
	await until(() => page.evaluate(() => (window as any).began.includes("finder-dims")), "opened by itself, the search still fades in");
	await page.keyboard.press("Escape");
	ok("U11", "from one window to the next the page stays dimmed");

	await openFinder(page);
	await box(page).fill("new");
	await page.keyboard.press("Escape");
	await page.evaluate(() => { location.hash = "#/rooms"; });
	await page.locator(".sidebar").getByRole("button", { name: "New room" }).click();
	await form.waitFor();
	await page.keyboard.press("ControlOrMeta+k");
	await page.waitForTimeout(150);
	assert.equal(await box(page).count(), 0, "U7");
	await page.keyboard.press("Escape");
	await page.keyboard.press("ControlOrMeta+,");
	const settings = page.getByRole("dialog", { name: "Settings", exact: true });
	await settings.waitFor();
	await openFinder(page);
	await page.keyboard.press("Escape");
	await box(page).waitFor({ state: "detached" });
	assert.ok(await settings.isVisible(), "U7 one Esc closes one window");
	await openFinder(page);
	await box(page).fill("desk");
	await page.keyboard.press("Enter");
	await inRoom(page, "Desk");
	assert.equal(await settings.count(), 0, "U7 Settings has closed");
	ok("U7", "a window that asks something keeps its keys");
	assert.deepEqual(errors, [], "no page errors");

	const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
	await openAppHome(phone, base);
	await openFinder(phone);
	await until(async () => { const at = await phone.locator(".finder").boundingBox(); return at?.x === 0 && at.y === 0 && at.width === 390 && at.height === 844; }, "U8 it fills the screen");
	await phone.getByRole("button", { name: "Close", exact: true }).tap();
	await box(phone).waitFor({ state: "detached" });
	await openFinder(phone);
	await box(phone).fill("yellow");
	await group(phone, "Notes and things to do").first().tap();
	await showsLit(phone, "yellow door");
	await openFinder(phone);
	await box(phone).fill("aquarium");
	await group(phone, "Messages").first().tap();
	await showsLit(phone, "Which tram goes to the aquarium?");
	assert.equal(await phone.locator(".memory-panel").count(), 0, "U8 the chat is in the open");
	// What the server lets such a phone find is find-api-smoke's; here, what the page offers it.
	const view = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
	await view.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "read-only", sharedServer: false }) }));
	await openAppHome(view, base);
	await view.evaluate(() => { location.hash = "#/scheduled"; });
	await view.getByRole("heading", { level: 1 }).first().waitFor();
	await openFinder(view);
	assert.equal(await rows(view).filter({ hasText: "New room" }).count(), 0, "U8 no New room");
	await box(view).fill("lisbon");
	await group(view, "Rooms").first().waitFor();
	await box(view).fill("yellow");
	await group(view, "Notes and things to do").first().waitFor();
	assert.equal(await rows(view).filter({ hasText: /Ask all rooms|New room/ }).count(), 0, "U8 nothing it can't do");
	await group(view, "Notes and things to do").first().tap();
	await showsLit(view, "yellow door");
	await openFinder(view);
	await box(view).fill("aquarium");
	await view.locator(".finder-line").filter({ hasText: "Nothing found" }).waitFor();
	ok("U8", "a phone's whole screen, and only what a phone that looks can open");

	const early = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" })).newPage();
	await openAppHome(early, base);
	/** Presses the room, does `type` while its frame shows, then lets it open and waits until it has. */
	const whileOpening = async (id: string, name: string, type: () => Promise<void>) => {
		await early.evaluate(() => { location.hash = "#/rooms"; });
		const door = early.locator(".landing").getByRole("link", { name: `Open ${name}` }).first();
		await door.waitFor();
		let open = () => {};
		const held = new Promise<void>((resolve) => { open = resolve; });
		const ofRoom = (url: URL) => url.pathname.startsWith(`/api/persistent-agents/${id}`);
		await early.route(ofRoom, async (route) => { await held; await route.continue().catch(() => {}); });
		await door.click();
		await inRoom(early, name);
		assert.ok(!early.url().includes("/room/"), "U9 the room is still opening");
		await type();
		open();
		await early.waitForURL(new RegExp(`#/room/${id}$`));
		await early.unroute(ofRoom);
	};
	await whileOpening(desk, "Desk", async () => { await openFinder(early); await box(early).pressSequentially("yell"); });
	assert.equal(await box(early).inputValue(), "yell", "U9 the finder keeps its words");
	assert.ok(await box(early).evaluate((input) => document.activeElement === input), "U9 and the keys");
	await group(early, "Notes and things to do").first().waitFor();
	await early.keyboard.press("Escape");
	const making = early.getByRole("dialog").filter({ has: early.getByLabel("Room name") });
	await whileOpening(trip, "Lisbon trip", async () => {
		await openFinder(early);
		await rows(early).filter({ hasText: "New room" }).click();
		await making.getByLabel("Room name").fill("Garden");
	});
	assert.equal(await making.getByLabel("Room name").inputValue(), "Garden", "U9 the new room keeps its name");
	await early.keyboard.press("Escape");
	await making.waitFor({ state: "detached" });
	const opened = early.locator(".settings-dialog");
	await whileOpening(desk, "Desk", async () => {
		await early.keyboard.press("ControlOrMeta+,");
		await opened.waitFor();
		await opened.evaluate((dialog) => { (dialog as HTMLElement).dataset.same = "yes"; });
	});
	assert.equal(await opened.getAttribute("data-same"), "yes", "U9 Settings is the window that was opened");
	ok("U9", "windows opened while a room is opening stay as they are");
	console.log("finder UI smoke passed");
} catch (error) {
	for (const [at, page] of (browser?.contexts().flatMap((each) => each.pages()) ?? []).entries()) await page.screenshot({ path: path.join(os.tmpdir(), `finder-ui-smoke-${at}.png`) }).catch(() => {});
	throw error;
} finally {
	if (browser) await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
