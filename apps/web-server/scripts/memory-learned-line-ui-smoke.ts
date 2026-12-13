// A learn's line in the chat, driven in the real page as a person does, on a served room whose chat model and
// learn calls go to a local stand-in (smoke-learn-model.ts):
// - learn now's step shows in the answer that asked;
// - the line lands while the page is open, with no reload, right after the last message the learn read, not at the
//   end, and the page is told its memory changed; a reload, and a save from a second open window that missed it, keep
//   it where it was;
// - the line opens nothing in the chat: a press opens the Memory tab's history beside the chat at that learn alone, with
//   Undo all and no Pin, shows it again after she went back to the notes, and still shows it once newer changes pushed
//   it past the first page;
// - Undo all is off while an answer runs; once the answer ends, it takes the learn back and the line says so;
// - a Forget made elsewhere takes the note's words off a line that shows them, at once and with no reload, also in a
//   window whose room a second window took since;
// - a learn's line shows in every open window of the room, each told once, and still in the first once the second
//   window closes;
// - a window that lost its connection shows how many notes, not a note's words, while it has none; back, the line
//   shows no note forgotten meanwhile;
// - at phone width a page that may only look gets the learn in History with no Undo all; one with full access gets it;
// - a room's old summaries that became notes after her answer get a line that says so, and pressed it lists the new
//   notes alone, none of the summaries that went;
// - a move's line says what it did, with or without saved summaries and older notes; History's row says the same, and
//   once the line's Undo is pressed, History's Undo row names what it took back in the line's words.
// Offline: the stand-in answers on this computer. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page, type WebSocketRoute } from "playwright";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { markWhatsNewSeen } from "./smoke-open-app.js";
import { SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { factsReply, OLD_NOTES_TASK, oldNotesSplitReply, plantLearnStart, plantMemoryOn, plantOldNotes, startLearnModel, SUMMARIES_TASK, summariesFactsReply, writeLearnModelSettings } from "./smoke-learn-model.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { desktop, phone } from "./settings-look-smoke-parts.js";
import { PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../src/persistent-room-tool-policy.js";
import { changeWords, searchBox, toView } from "./memory-panel-smoke-parts.js";
import * as surfaceCopy from "../../web-ui/src/memory-surface-copy.js";
import { HISTORY_UNDO_ALL_LABEL, LEARN_NOW_STEP, LEARNED_ONE_ADDED_LEAD, UPGRADE_DONE_LINE, UPGRADE_UNDONE_LINE } from "../../web-ui/src/memory-surface-copy.js";
import { MEMORY_EDIT_BLOCKED_SENTENCE } from "../../web-ui/src/memory-v2-copy.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// The line's words once Undo took the learn back: "New notes undone" only where it added notes and nothing else, so the
// line stays true for a learn that changed or archived a note.
{
	const words = (surfaceCopy as Record<string, unknown>).learnedLineWords as ((save: { counts: { added: number; changed: number; movedOut: number }; undone?: boolean }) => string | null) | undefined;
	assert(typeof words === "function", "the line's words live with the page's other sentences");
	const undone = (added: number, changed: number, movedOut: number) => words({ counts: { added, changed, movedOut }, undone: true });
	assert(undone(2, 0, 0) === "New notes undone", `a learn that only added notes, undone, got ${undone(2, 0, 0)}`);
	assert(undone(0, 1, 0) === "1 note changed · Undone", `a learn that only changed a note, undone, got ${undone(0, 1, 0)}`);
	assert(undone(2, 1, 0) === "2 new notes, 1 changed · Undone", `a learn that added and changed, undone, got ${undone(2, 1, 0)}`);
	assert(undone(0, 0, 1) === "1 note archived · Undone", `a learn that only archived, undone, got ${undone(0, 0, 1)}`);
	assert(words({ counts: { added: 0, changed: 1, movedOut: 0 } }) === "1 note changed", "the same learn not undone reads as before");
	console.log("  ok  an undone line names what it took back: New notes undone only where it only added notes");
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("memory learned line ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const ROOM = "Learning Line Room";
const MODEL_ID = "room-model";
const waitUntil = waitEvery(100, 20_000);

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-learned-line-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });

const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: MODEL_ID, contextWindow: 128_000 }] });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: { ...process.env, ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot } });
const output: string[] = [];
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

async function api(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** A window's connections, passed through to the server, which a row cuts as a lost network would and keeps cut until it mends them. */
type Cuttable = { cut(): Promise<void>; mend(): void };
async function cuttable(context: BrowserContext): Promise<Cuttable> {
	let down = false;
	const open: WebSocketRoute[] = [];
	await context.routeWebSocket(/\/ws(\?|$)/, (ws) => {
		if (down) return void ws.close({ code: 1001, reason: "network lost" }).catch(() => {});
		open.push(ws);
		const server = ws.connectToServer();
		server.onMessage((message) => ws.send(message));
		ws.onMessage((message) => server.send(message));
		server.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
		ws.onClose((code, reason) => { void server.close({ code, reason }).catch(() => {}); });
	});
	return {
		cut: async () => {
			down = true;
			for (const ws of open.splice(0)) await ws.close({ code: 1001, reason: "network lost" }).catch(() => {});
		},
		mend: () => { down = false; },
	};
}

type Opening = {
	/** Answers who the page is, as a phone's would be told. */
	capability?: "read-only" | "full";
	/** Runs on the new context before the page opens. */
	prepare?: (context: BrowserContext) => Promise<void>;
	/** A second window of that page's browser, which opens the room by its address while that page holds it. */
	beside?: { window: Page; roomId: string };
	/** The room's name on its card, when not ROOM. */
	room?: string;
};

/** A signed-in page in its own context, in the room. */
async function openRoom(browser: Browser, options: BrowserContextOptions, { capability, prepare, beside, room = ROOM }: Opening = {}): Promise<{ page: Page; frames: string[] }> {
	await markWhatsNewSeen(baseUrl);
	const context = beside?.window.context() ?? await browser.newContext(options);
	if (!beside) await context.addInitScript("globalThis.__name = (target) => target");
	await prepare?.(context);
	const page = await context.newPage();
	if (capability) await page.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability, sharedServer: false }) }));
	// The frames the room's live connection sends this page.
	const frames: string[] = [];
	page.on("websocket", (socket) => socket.on("framereceived", (frame) => { if (typeof frame.payload === "string") frames.push(frame.payload); }));
	if (beside) await page.goto(`${baseUrl}/#/room/${beside.roomId}`);
	else {
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		const door = page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link");
		// A device that may only look gets a room's notes from its door, so it goes in by the room's address.
		if (capability === "read-only") await page.goto(new URL((await door.getAttribute("href")) ?? "", page.url()).href);
		else await door.click();
	}
	await page.locator("textarea").first().waitFor({ timeout: 15_000 });
	return { page, frames };
}

const lines = (page: Page) => page.locator(".learned-line");
/** A line's words as it reads closed. */
const closedWords = async (line: Locator) => (await line.locator(".memory-line-words").innerText()).replace(/\s+/g, " ").trim();
/** History beside the chat, showing one learn alone. */
const learnAlone = (page: Page) => page.locator(".memory-panel .memory-changes:has(.memory-see-head)");
/** Presses a line, which opens nothing in the chat and shows its learn alone in History; returns that learn's rows. */
async function seeLearn(page: Page, at: number): Promise<Locator> {
	const head = lines(page).nth(at).locator("button.learned-line-head");
	assert(await head.getAttribute("aria-expanded") === null, "the line has nothing to unfold");
	await head.click();
	const rows = learnAlone(page).locator(".memory-change");
	await rows.first().waitFor({ timeout: 15_000 });
	assert(await lines(page).nth(at).locator(".learned-notes").count() === 0, "a press opens nothing in the chat");
	return rows;
}

async function send(page: Page, text: string): Promise<void> {
	await page.locator("textarea").first().fill(text);
	await sendFromBox(page);
}

/** Whether the element `first` matches comes before the one `second` matches, in the page's order. */
async function comesBefore(page: Page, first: string, second: string): Promise<boolean> {
	return page.evaluate(([a, b]) => {
		const one = document.querySelector(a);
		const other = [...document.querySelectorAll(".bubble.user")].find((node) => node.textContent?.includes(b));
		return !!one && !!other && (one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
	}, [first, second] as const);
}

/** Forgets, as another window would, the note whose words hold `words`. */
async function forgetNote(agentId: string, words: string): Promise<void> {
	const entries = await api(`/api/persistent-agents/${agentId}/memory/entries`);
	const note = (entries.body?.topics ?? []).flatMap((topic: { entries: { id: string; text?: string }[] }) => topic.entries).find((entry: { text?: string }) => entry.text?.includes(words));
	assert(note, `the note is in Memory, got ${JSON.stringify(entries.body).slice(0, 300)}`);
	const forgot = await api(`/api/persistent-agents/${agentId}/memory/entries/${encodeURIComponent(note.id)}/forget`, { method: "POST", body: JSON.stringify({ alsoIds: [] }) });
	assert(forgot.status === 200, `the Forget is taken, got ${forgot.status} ${JSON.stringify(forgot.body)}`);
}

/** Learns a fact asked for in an answer; resolves once the page shows its line as the `count`th. */
async function learn(page: Page, fact: string, count: number): Promise<void> {
	model.roomLegs.push([{ name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} }]);
	await send(page, `FACT ${fact}`);
	await waitUntil(async () => (await lines(page).count()) === count, `the line of "${fact}" lands`);
}

const SUMMARIES_ROOM = "Summaries Line Room";
/** Saved summaries, oldest first, in the room's memory file as an older version kept them: each a title and one fact. */
function plantSummaries(file: string, summaries: Array<[string, string]>): void {
	const before = fs.readFileSync(file, "utf-8");
	const at = before.search(/^## Recent Context\s*$/m);
	assert(at >= 0, "the memory file has Recent Context");
	const blocks = summaries.map(([title, fact], i) => [`### RC-${String(i + 1).padStart(4, "0")} | 2026-0${i + 2}-10 | ${title}`, `<!-- rc_metadata: checkpoint_id=cp_${i + 1}; session_id=s_${i + 1}; conversation_id=gone_${i + 1}; density=normal; model=x/y -->`, "", "**Session arc:** We went through the list.", "", "**Body:**", `- FACT ${fact}.`, "", "**Parked:** None"].join("\n"));
	const rest = before.slice(at).replace(/^## Recent Context\s*$/m, "");
	const next = rest.search(/^## /m);
	fs.writeFileSync(file, `${before.slice(0, at)}## Recent Context\n\n${blocks.join("\n\n")}\n${next >= 0 ? `\n${rest.slice(next)}` : ""}`);
}

const l1b = (agentId: string) => fs.readFileSync(path.join(agentsRoot, agentId, "L1b", "current.md"), "utf-8");
let passed = 0;
let shown: Page | null = null;
const pass = (label: string) => { passed += 1; console.log(`  ok  ${label}`); };

try {
	await waitForServer(server, baseUrl, 30_000);
	const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(created.status === 201, `the room is created, got ${created.status}`);
	const agentId = String(created.body.agent.id);
	plantLearnStart(path.join(agentsRoot, agentId), null);
	plantMemoryOn(path.join(agentsRoot, agentId), new Date(Date.now() - 60 * 60 * 1000));

	const browser = await chromium.launch();
	try {
		const { page, frames } = await openRoom(browser, desktop(1280));
		shown = page;

		// Learn now, asked in an answer; the learn waits at the stand-in while she sends her next message.
		model.holdIf = () => true;
		model.roomLegs.push([{ name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} }]);
		await send(page, "FACT the courier is Hermes. Please remember that.");
		await page.getByText(LEARN_NOW_STEP.done).first().waitFor({ state: "attached", timeout: 20_000 });
		pass("learn now's step shows in the answer that asked");
		await waitForTurnSettled(api, agentId, "the answer that asked ends");
		// What the step gave back is for the model: the step's words show, and nothing opens to it.
		await page.getByText(LEARN_NOW_STEP.done).first().waitFor({ state: "visible", timeout: 10_000 });
		assert((await page.locator("button", { hasText: LEARN_NOW_STEP.done }).count()) === 0, "learn now's step does not open");
		pass("learn now's step does not open to what it gave the model");
		await waitUntil(() => model.held.length === 1, "the learn it asked for starts");
		// Learn now reads nothing for the answer: the short answer after it is not asked for again, at a cost.
		assert(model.roomRequests.length === 2, `the answer that asked made two requests, the tool's and its answer, got ${model.roomRequests.length}`);
		await send(page, "What is next on the list?");
		await waitForTurnSettled(api, agentId, "her next message is answered while the learn works");
		assert((await lines(page).count()) === 0, "no line before the learn saves");
		const framesBefore = frames.length;
		model.letHeldGo();

		await lines(page).first().waitFor({ timeout: 20_000 });
		// A learn of one note says its words, closed, as Memory holds them.
		const courier = (await api(`/api/persistent-agents/${agentId}/memory/entries`)).body.topics.flatMap((topic: { entries: { text: string }[] }) => topic.entries).find((entry: { text: string }) => entry.text.includes("courier is Hermes"));
		await waitUntil(async () => (await closedWords(lines(page).first())) === `${LEARNED_ONE_ADDED_LEAD} ${courier?.text.replace(/^\s*[-*]\s+/, "")}`, "the line says what the room learned, and the note's words");
		assert(LEARNED_ONE_ADDED_LEAD === "Saved to memory:" && await lines(page).first().getByRole("button").count() === 1, "the line is its one button");
		assert(await comesBefore(page, ".learned-line", "What is next on the list?"), "the line sits right after the last message the learn read, above her next one");
		await waitUntil(() => frames.slice(framesBefore).some((frame) => frame.includes("\"memory_changed\"")), "the page is told its memory changed");
		pass("the line lands as the learn saves, with no reload, after the last message it read, and the page is told memory changed");

		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		await lines(page).first().waitFor({ timeout: 15_000 });
		assert(await comesBefore(page, ".learned-line", "What is next on the list?"), "after a reload the line is where it was");
		pass("a reload keeps the line where it was");

		// A save from a second open window that missed the line: the page's items without it. The line stays where it was.
		const status = await api(`/api/persistent-agents/${agentId}/status`);
		const threadId = String(status.body?.activeThread?.threadId ?? "");
		const stored = await api(`/api/persistent-agents/${agentId}/threads/${threadId}`);
		const thread = stored.body?.thread ?? stored.body;
		const storedItems: any[] = Array.isArray(thread?.items) ? thread.items : [];
		const without = storedItems.filter((item) => !item?.learned);
		assert(threadId && without.length === storedItems.length - 1, `the conversation holds the line once, got ${storedItems.length - without.length} in ${threadId || "no conversation"} (${Object.keys(stored.body ?? {})})`);
		const saved = await api(`/api/persistent-agents/${agentId}/threads/${threadId}`, { method: "PUT", body: JSON.stringify({ state: thread.state, items: without }) });
		assert(saved.status === 200, `the second window's save is taken, got ${saved.status}`);
		const onDisk = JSON.parse(fs.readFileSync(path.join(agentsRoot, agentId, "runtime", "threads", `${threadId}.json`), "utf-8")).items as any[];
		const kept = onDisk.findIndex((item) => item?.roomChange?.kind === "learned");
		assert(kept > 0 && onDisk[kept - 1]?.id === storedItems[storedItems.findIndex((item) => item?.learned) - 1]?.id, `the conversation keeps the line, as stored, after the item it followed, got ${kept}`);
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		await lines(page).first().waitFor({ timeout: 15_000 });
		assert(await comesBefore(page, ".learned-line", "What is next on the list?"), "after a second window's save that lacked it, the line is where it was");
		pass("a save from a second open window that missed the line keeps it where it was");

		// A press opens nothing in the chat: History shows the learn alone, with Undo all and no Pin. Undo all is off while an answer runs.
		const first = await seeLearn(page, 0);
		assert((await changeWords(first)).some((words) => words.includes("courier is Hermes")), "the press shows the learn's note in History");
		assert(await learnAlone(page).getByRole("button", { name: "Pin", exact: true }).count() === 0, "History's rows offer no Pin");
		const undoAll = learnAlone(page).locator(".memory-see-head").getByRole("button", { name: HISTORY_UNDO_ALL_LABEL, exact: true });
		assert(await undoAll.isEnabled(), "the learn shown alone has Undo all");
		model.holdRooms = true;
		await send(page, "And after that?");
		await waitUntil(() => model.roomsHeld.length === 1, "an answer is running");
		await waitUntil(async () => !(await undoAll.isEnabled()) && await undoAll.getAttribute("title") === MEMORY_EDIT_BLOCKED_SENTENCE, "while the room answers, Undo all is off and says why");
		assert(l1b(agentId).includes("courier is Hermes"), "nothing was undone");
		model.letRoomsGo();
		await waitForTurnSettled(api, agentId, "the running answer ends");
		await waitUntil(() => undoAll.isEnabled(), "once the answer ends, Undo all is on");
		await undoAll.click();
		await lines(page).first().filter({ hasText: "New notes undone" }).waitFor({ timeout: 10_000 });
		assert(!l1b(agentId).includes("courier is Hermes"), "the learn's note is gone");
		await waitUntil(async () => (await undoAll.count()) === 0, "an undone learn has no Undo all");
		assert(await lines(page).first().getByRole("button", { name: "Undo", exact: true }).count() === 0, "the line in the chat has no Undo");
		pass("the line opens nothing in the chat and shows its learn alone in History, with Undo all and no Pin; Undo all is off while an answer runs and then takes the learn back, and the line says so");

		// A second learn, and the way to its notes in Memory.
		model.roomLegs.push([{ name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} }]);
		await send(page, "FACT the depot is in Kassel.");
		await waitUntil(async () => (await lines(page).count()) === 2, "the second learn's line lands");
		const alone = await seeLearn(page, 1);
		const seen = await changeWords(alone);
		assert(seen.length === 1 && seen[0].startsWith("Added: ") && seen[0].includes("depot is in Kassel"), `the line shows the learn's notes alone, got ${JSON.stringify(seen)}`);
		await page.getByRole("button", { name: "Show all changes", exact: true }).click();
		await waitUntil(async () => (await page.locator(".memory-panel .memory-change").count()) > 1 && (await alone.count()) === 0, "Show all changes shows the rest");
		pass("the line shows History at the learn's notes alone, and Show all changes shows the rest");

		// The line again, from the whole list and then from a search of it: each time the learn's notes alone again.
		await seeLearn(page, 1).catch((error) => { throw new Error(`the line again, after Show all changes, shows the learn's notes alone: ${error}`); });
		await page.getByRole("button", { name: "Show all changes", exact: true }).click();
		await waitUntil(async () => (await alone.count()) === 0, "Show all changes shows the rest again");
		await (await searchBox(page, "history")).fill("Kassel");
		await seeLearn(page, 1).catch((error) => { throw new Error(`the line again, after a search, shows the learn's notes alone: ${error}`); });
		assert(await page.locator(".memory-panel .memory-head-search").count() === 0, "the line closes the search it found open");
		pass("the line again, after Show all changes or a search of the history, shows the learn's notes alone again");

		// She goes back to the notes; the line again shows the learn once more.
		await toView(page, "notes");
		await seeLearn(page, 1);
		assert((await changeWords(alone)).some((words) => words.includes("depot is in Kassel")), "the line again, after the notes, shows the learn's notes");
		pass("the line, then the notes, then the line shows the learn's notes again");

		// Forty-one changes since push the learn's save off the first page of changes: Open in Memory still lands on it.
		for (let n = 0; n < 41; n += 1) {
			const made = await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", topic: "Shelves", newTopic: n === 0, text: `Shelf ${n} holds spare cables.` }) });
			assert(made.status === 200, `her note ${n} saves, got ${made.status} ${JSON.stringify(made.body)}`);
		}
		const firstPage = await api(`/api/persistent-agents/${agentId}/memory/history?filter=all`);
		assert(firstPage.status === 200 && Array.isArray(firstPage.body?.history) && !JSON.stringify(firstPage.body.history).includes("chat-learn") && firstPage.body.next, `the learn's save is past History's first page, got ${JSON.stringify(firstPage.body).slice(0, 300)}`);
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await lines(page).count()) === 2, "both lines are back");
		await seeLearn(page, 1);
		assert((await changeWords(alone)).some((words) => words.includes("depot is in Kassel")), "the line lands on the learn's save past the first page of changes");
		pass("the line lands on a learn's save that newer changes pushed past the first page of changes");

		// Forget, elsewhere, on the note a line names: its words leave the line at once, with no reload, and the line keeps its way to Memory.
		await waitUntil(async () => (await page.locator(".memory-panel").innerText()).includes("depot is in Kassel"), "Memory, open at the learn's save, shows the note before the Forget");
		// After the reload the line reads the room's notes again, apart from History's read, so its words come a moment later.
		await waitUntil(async () => (await closedWords(lines(page).nth(1))).includes("depot is in Kassel"), "the line of the learn of that one note says its words");
		await forgetNote(agentId, "depot is in Kassel");
		// Her own message that told it stays: Forget takes the note, not the chat.
		await waitUntil(async () => !(await lines(page).nth(1).innerText()).includes("depot is in Kassel") && !(await page.locator(".memory-panel").innerText()).includes("depot is in Kassel"), "the forgotten words leave the line and Memory");
		assert(await closedWords(lines(page).nth(1)) === "1 new note", `the line that said the note's words says how many instead, got ${JSON.stringify(await closedWords(lines(page).nth(1)))}`);
		assert(await lines(page).nth(1).locator("button.learned-line-head").count() === 1, "the line keeps its way to Memory");
		pass("a Forget elsewhere takes the note's words off the line and off Memory at once, and the line keeps its way to Memory");

		// A second window opens the room, which takes its live connection; a Forget made then still reaches the first window's line.
		await learn(page, "the van is blue.", 3);
		await waitUntil(async () => (await lines(page).nth(2).innerText()).includes("van is blue"), "the first window's line shows the note");
		const { page: second, frames: secondFrames } = await openRoom(browser, desktop(1280), { beside: { window: page, roomId: agentId } });
		await waitUntil(() => secondFrames.some((frame) => frame.includes('"type":"ready"')), "the second window has the room");
		await forgetNote(agentId, "van is blue");
		await waitUntil(async () => !(await lines(page).nth(2).innerText()).includes("van is blue"), "the forgotten words leave the first window's line");
		pass("a Forget made after a second window took the room takes the note's words off the first window's line");
		// A learn asked in the first window while the second holds the room: its line shows in both, each told once, after the same item.
		const lineFrames = (seen: string[], from: number) => seen.slice(from).map((frame) => JSON.parse(frame)).filter((frame) => frame.type === "room_change_line" && "after" in frame);
		const [firstMark, secondMark] = [frames.length, secondFrames.length];
		await learn(page, "the key is under the mat.", 4);
		await waitUntil(async () => (await lines(second).count()) === 4, "the second window shows the learn's line too");
		const [toFirst, toSecond] = [lineFrames(frames, firstMark), lineFrames(secondFrames, secondMark)];
		assert(toFirst.length === 1 && toSecond.length === 1 && toFirst[0].after === toSecond[0].after, `each window is told the learn's line once, after the same item, got ${JSON.stringify([toFirst, toSecond]).slice(0, 600)}`);
		pass("a learn asked in the first window while a second holds the room shows its line in both, each once, after the same item");
		// Once the second window closes, the first still gets the next learn's line.
		await second.close();
		await learn(page, "the shed is green.", 5);
		pass("after the second window closes, the first still gets the next learn's line");
		await page.context().close();

		// A window that loses its connection says how many notes, not a note's words, until it is back; then the line
		// shows no note forgotten meanwhile.
		let network: Cuttable | null = null;
		const { page: cutOff } = await openRoom(browser, desktop(1280), { prepare: async (context) => { network = await cuttable(context); } });
		shown = cutOff;
		await learn(cutOff, "the gate code is 4711.", 6);
		await waitUntil(async () => (await lines(cutOff).nth(5).innerText()).includes("gate code is 4711"), "the line shows the note");
		await network!.cut();
		await waitUntil(async () => await closedWords(lines(cutOff).nth(5)) === "1 new note", "the line says how many notes as the connection goes");
		await forgetNote(agentId, "gate code is 4711");
		network!.mend();
		await waitUntil(async () => (await cutOff.locator(".learned-line").count()) === 6 && await closedWords(lines(cutOff).nth(5)) === "1 new note", "back, the line shows no note forgotten meanwhile");
		pass("a window that loses its connection says how many notes until it is back; then the line shows no note forgotten meanwhile");
		// A learn whose note stays, for the phones' Undo all.
		await learn(cutOff, "the bell rings twice.", 7);
		await cutOff.context().close();

		// At phone width: a page that may only look gets the learn in History and no Undo all; one with full access gets it.
		for (const capability of ["read-only", "full"] as const) {
			const { page: small } = await openRoom(browser, phone(), { capability });
			shown = small;
			await waitUntil(async () => (await lines(small).count()) === 7, `the ${capability} phone shows the seven lines`);
			await seeLearn(small, 6);
			const more = await learnAlone(small).getByRole("button", { name: HISTORY_UNDO_ALL_LABEL, exact: true }).count();
			assert(capability === "read-only" ? more === 0 : more === 1, `the ${capability} phone ${capability === "read-only" ? "has no Undo all" : "has Undo all"}, got ${more}`);
			await small.context().close();
		}
		pass("at phone width, a page that may only look gets the learn in History and no Undo all; one with full access gets it");

		// A room with two old summaries: after her answer its memory is updated. The line says so and nothing more: nothing
		// to open, no list, no way to Memory and no Undo.
		const made = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: SUMMARIES_ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
		assert(made.status === 201, `the summaries room is created, got ${made.status}`);
		const summariesRoom = path.join(agentsRoot, String(made.body.agent.id));
		plantLearnStart(summariesRoom, null);
		plantMemoryOn(summariesRoom, new Date(Date.now() - 60 * 60 * 1000));
		plantSummaries(path.join(summariesRoom, "L1b", "current.md"), [["Courier", "the courier is Hermes"], ["Budget", "the budget is 4200 euros"]]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : factsReply(call.prompt));
		const { page: converted } = await openRoom(browser, desktop(1280), { room: SUMMARIES_ROOM });
		shown = converted;
		await send(converted, "Good morning, what is next?");
		const line = lines(converted).filter({ hasText: UPGRADE_DONE_LINE });
		await line.waitFor({ timeout: 20_000 });
		const said = (await line.locator(".learned-line-head").innerText()).trim();
		assert(said === UPGRADE_DONE_LINE, `the line says the memory was updated, got "${said}"`);
		const buttons = await line.locator("button").count();
		const listed = await line.locator(".learned-notes li").count();
		assert(buttons === 0 && listed === 0, `the line is its words alone, got ${buttons} buttons, ${listed} listed`);
		await converted.context().close();
		pass("a room's memory update gets one line that says so, with nothing to open and no Undo");

		// A room from before whose older notes the update rewrote, with no summaries and with two: the line says the same,
		// and after the update's Undo through its route, which the page no longer offers, it says the update was undone.
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt) : factsReply(call.prompt));
		for (const [name, summaries, old] of [["Summaries Undo Line Room", 2, false], ["Older Notes Line Room", 0, true], ["Both Line Room", 2, true]] as const) {
			const room = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
			assert(room.status === 201, `${name} is created, got ${room.status}`);
			const dir = path.join(agentsRoot, String(room.body.agent.id));
			plantLearnStart(dir, null);
			plantMemoryOn(dir, new Date(Date.now() - 60 * 60 * 1000));
			if (summaries > 0) plantSummaries(path.join(dir, "L1b", "current.md"), [["Courier", "the courier is Hermes"], ["Budget", "the budget is 4200 euros"]]);
			if (old) plantOldNotes(path.join(dir, "L1b", "current.md"), ["the office is in Kiel; the desk is by the window"]);
			const words = UPGRADE_DONE_LINE;
			const { page: rewrote } = await openRoom(browser, desktop(1280), { room: name });
			shown = rewrote;
			await send(rewrote, "Good morning, what is next?");
			const rewroteLine = lines(rewrote).filter({ hasText: words });
			await rewroteLine.waitFor({ timeout: 20_000 });
			const lineSaid = (await rewroteLine.locator(".learned-line-head").innerText()).trim();
			assert(lineSaid === words, `the line says "${words}", got "${lineSaid}"`);
			const learned = path.join(dir, "events", "chat-learn");
			const update = fs.readdirSync(learned).filter((file) => file.endsWith(".json")).map((file) => JSON.parse(fs.readFileSync(path.join(learned, file), "utf-8"))).filter((record) => record.trigger === "summaries").at(-1);
			assert((await api(`/api/persistent-agents/${room.body.agent.id}/memory/undo`, { method: "POST", body: JSON.stringify({ saveId: update?.chatLearnId }) })).status === 200, `${name}: the update's Undo through its route goes through`);
			await waitUntil(async () => (await lines(rewrote).filter({ hasText: UPGRADE_UNDONE_LINE }).count()) === 1, "the line says the update was undone");
			await rewrote.context().close();
		}
		pass("the update's line says the same with or without saved summaries and older notes, and after the update's Undo says it was undone");

		// A learned line opens nothing in the chat, so it has no arrow, the line of several notes and of one note alike; it
		// still shows it can be pressed, and a press, Enter or Space shows the learn in History.
		{
			const { page: plain } = await openRoom(browser, desktop(1280));
			shown = plain;
			// The rows above learned into this room; count what it shows rather than how many they learned. The last of
			// them is the learn of "the bell rings twice", one note.
			let had = 0;
			let steady = 0;
			await waitUntil(async () => {
				const now = await lines(plain).count();
				steady = now === had ? steady + 1 : 0;
				had = now;
				return had >= 5 && steady >= 5;
			}, "the room's lines are back");
			await learn(plain, "the dock is at gate 3. FACT the forklift is yellow.", had + 1);
			const several = lines(plain).nth(had);
			await waitUntil(async () => (await closedWords(several)) === "2 new notes", "the line of the learn of two notes says how many");
			const one = lines(plain).nth(had - 1);
			await waitUntil(async () => (await closedWords(one)).startsWith(LEARNED_ONE_ADDED_LEAD), "the line of the learn of one note says its words");
			for (const [line, which] of [[several, "several notes"], [one, "one note"]] as const) {
				const head = line.locator("button.learned-line-head");
				assert(await head.count() === 1, `the line of ${which} is one button`);
				assert(await line.locator(".memory-line-caret, svg").count() === 0, `the line of ${which} has no arrow, got ${await line.innerHTML()}`);
				const look = await head.evaluate((node) => getComputedStyle(node).cursor);
				assert(look === "pointer", `the line of ${which} takes the pointer, got ${look}`);
			}
			for (const [at, key] of [[had, "Enter"], [had - 1, " "], [had, "click"]] as const) {
				// After the first press Memory is open at a learn: back to the notes, so the next press is seen to land.
				if (key !== "Enter") {
					await toView(plain, "notes");
					await waitUntil(async () => (await learnAlone(plain).count()) === 0, "Memory shows the notes, not a learn");
				}
				const head = lines(plain).nth(at).locator("button.learned-line-head");
				if (key === "click") await head.click();
				else {
					await head.focus();
					await plain.keyboard.press(key);
				}
				const rows = learnAlone(plain).locator(".memory-change");
				await rows.first().waitFor({ timeout: 15_000 });
				const words = await changeWords(rows);
				const expected = at === had ? ["dock is at gate 3", "forklift is yellow"] : ["bell rings twice"];
				assert(expected.every((part) => words.some((change) => change.includes(part))), `${key === "click" ? "a press" : key === " " ? "Space" : "Enter"} on the line shows its learn in History, got ${JSON.stringify(words)}`);
				assert(await lines(plain).nth(at).locator(".learned-notes").count() === 0, "it opens nothing in the chat");
			}
			await plain.context().close();
		}
		pass("a learned line, of several notes or of one, has no arrow, takes the pointer, and a press, Enter or Space shows its learn in History");
	} catch (error) {
		if (shown) await shown.screenshot({ path: path.join(process.env.CLAUDE_JOB_DIR ?? os.tmpdir(), "tmp", "learned-line-failed.png") }).catch(() => {});
		throw error;
	} finally {
		await browser.close();
	}
	console.log(`memory learned line ui smoke passed (${passed} rows)`);
} catch (error) {
	console.error(output.join("").slice(-4000));
	console.error(`stand-in: ${model.roomRequests.length} room requests, ${model.learnCalls.length} learn calls, ${model.held.length} held`);
	console.error(error);
	process.exitCode = 1;
} finally {
	model.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
