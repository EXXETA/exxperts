// A learn's line in the chat, driven in the real page as a person does, on a served room whose chat model and
// learn calls go to a local stand-in (smoke-learn-model.ts):
// - learn now's step shows in the answer that asked;
// - the line lands while the page is open, with no reload, right after the last message the learn read, not at the
//   end, and the page is told its memory changed; a reload, and a save from a second open window that missed it, keep
//   it where it was;
// - the line says "Memory updated" and never a note's words, and is one press, which leads to Memory with that learn's
//   notes marked where they stand, and no other; pointing at it shows none of the answer's own actions;
// - a line whose note is gone since leads to All changes in the Memory tab beside the chat, with that learn's card in view
//   and marked, also from a search or the notes, and once newer changes pushed it past the first page;
// - a learn of several notes is the same one line and leads to them all, and two learns of one answer are one line;
// - Undo is off while an answer runs; once the answer ends, it takes the learn back and the line says so;
// - a learn's line shows in every open window of the room, each told once, and still in the first once the second
//   window closes;
// - the line says the same in a window that lost its connection;
// - at phone width the line is the same press, for a page that may only look too;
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
import { changeWords, searchBox, toMemory, toView } from "./memory-panel-smoke-parts.js";
import * as surfaceCopy from "../../web-ui/src/memory-surface-copy.js";
import { HISTORY_UNDO_ALL_LABEL, LEARN_NOW_STEP, UPGRADE_DONE_LINE, UPGRADE_UNDONE_LINE } from "../../web-ui/src/memory-surface-copy.js";
import { MEMORY_UPDATED, MEMORY_UPDATE_UNDONE } from "../../web-ui/src/memory-panel-words.js";
import { MEMORY_EDIT_BLOCKED_SENTENCE } from "../../web-ui/src/memory-v2-copy.js";

// By address: the page's own parts are drawn files, which this check of types doesn't read.
const { workPieces }: any = await import(new URL("../../web-ui/src/work-look.ts", import.meta.url).href);
const { learnsOfAnswer }: any = await import(new URL("../../web-ui/src/components/learned-line.tsx", import.meta.url).href);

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

// Two learns of one answer are told once, by the later line, which leads to both; one of the next answer is its own.
{
	const learn = (saveId: string) => ({ kind: "system", learned: { saveId } }), user = { kind: "user" }, answer = { kind: "assistant" };
	const items = [user, answer, learn("a"), answer, learn("b"), user, answer, learn("c")];
	const told = (at: number, call = false) => JSON.stringify(learnsOfAnswer(items, at, call));
	assert(told(2) === '{"saves":["a"],"toldLater":true}' && told(4) === '{"saves":["b","a"],"toldLater":false}' && told(7) === '{"saves":["c"],"toldLater":false}', `one line for an answer, got ${told(2)} ${told(4)} ${told(7)}`);
	assert(told(7, true) === '{"saves":["c","b","a"],"toldLater":false}' && told(4, true).endsWith('"toldLater":true}'), `one line for a call, got ${told(7, true)}`);
	console.log("  ok  two learns of one answer, or of one call, are one line that leads to both");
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
		await door.click();
	}
	// A device that may only look gets the room as a page to read, with no message box.
	await page.locator(capability === "read-only" ? ".look-room .messages" : "textarea").first().waitFor({ timeout: 15_000 });
	return { page, frames };
}

/** A learn's line in the chat. */
const lines = (page: Page) => page.locator(".learned-lines");
/** Its words. */
const closedWords = async (line: Locator) => (await line.locator(".memory-line-words").allInnerTexts()).map((words) => words.replace(/\s+/g, " ").trim()).join(" | ");
/** All changes beside the chat: the card of the learn a line led to. */
const learnShown = (page: Page) => page.locator(".memory-panel .memory-change-group.is-landed");
/** The learn whose note has these words, as All changes shows it. */
const learnOf = (page: Page, words: string) => page.locator(".memory-panel .memory-change-group").filter({ hasText: words });
/** All changes, opened from the Memory panel. Returns the rows of that learn's card. */
async function seeLearn(page: Page, words: string): Promise<Locator> {
	await toMemory(page);
	await toView(page, "history");
	const rows = learnOf(page, words).locator(".memory-change");
	await rows.first().waitFor({ timeout: 15_000 });
	return rows;
}
/** A press on a line that leads to its learn: its card in All changes is marked and in view. */
async function followLine(page: Page, at: number): Promise<void> {
	await lines(page).nth(at).locator("button.learned-line-head").click();
	await learnShown(page).waitFor({ timeout: 15_000 });
	await waitUntil(async () => learnShown(page).evaluate((card) => { const { top, bottom } = card.getBoundingClientRect(); const at = document.elementFromPoint(card.getBoundingClientRect().left + 20, (top + bottom) / 2); return card.contains(at); }), "the learn's card is in view");
}

/** The notes Memory marks, by their words. */
const markedNotes = async (page: Page) => (await page.locator(".memory-panel .note.is-asked .note-words").allInnerTexts()).map((words) => words.trim()).sort();
/** A press on a line whose notes are in memory: Memory shows its notes with those marked and in view, where they stood, and no other. */
async function followToNotes(page: Page, at: number, notes: string[]): Promise<void> {
	await lines(page).nth(at).locator("button.learned-line-head").click();
	await waitUntil(async () => JSON.stringify(await markedNotes(page)) === JSON.stringify([...notes].sort()), `Memory marks ${notes.join(" and ")} alone`).catch(async (error) => { throw new Error(`${(error as Error).message}, got ${JSON.stringify(await markedNotes(page))}`); });
	await waitUntil(async () => page.locator(".memory-panel .note.is-asked").first().evaluate((note) => { const box = note.getBoundingClientRect(); return note.contains(document.elementFromPoint(box.left + 20, (box.top + box.bottom) / 2)); }), "and the first of them is in view");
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
		await send(page, "FACT the courier is Zelvik. Please remember that.");
		await waitForTurnSettled(api, agentId, "the answer that asked ends");
		// The answer says it will remember, and the line under it what was noted: the step has no row to say it once more.
		for (const words of Object.values(LEARN_NOW_STEP)) assert((await page.getByText(words).count()) === 0, `an ask to learn that went through has no row, got "${words}"`);
		const step = (outcome?: string) => workPieces([{ kind: "tool", id: "t1", name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, args: {}, status: "done", ...(outcome ? { details: { outcome } } : {}) } as never]).length;
		assert(step("asked") === 0 && step("nothing-left") === 0 && step() === 0 && step("cant-run") === 1, "only an ask that couldn't be made keeps its row");
		pass("an ask to learn that went through has no row of its own, and one that couldn't be made has");
		await waitUntil(() => model.held.length === 1, "the learn it asked for starts");
		// Learn now reads nothing for the answer: the short answer after it is not asked for again, at a cost.
		assert(model.roomRequests.length === 2, `the answer that asked made two requests, the tool's and its answer, got ${model.roomRequests.length}`);
		await send(page, "What is next on the list?");
		await waitForTurnSettled(api, agentId, "her next message is answered while the learn works");
		assert((await lines(page).count()) === 0, "no line before the learn saves");
		const framesBefore = frames.length;
		model.letHeldGo();

		await lines(page).first().waitFor({ timeout: 20_000 });
		await waitUntil(async () => (await closedWords(lines(page).first())) === MEMORY_UPDATED, "the line says that memory was updated").catch(async (error) => { throw new Error(`${(error as Error).message}, got ${JSON.stringify(await closedWords(lines(page).first()))}`); });
		assert((await lines(page).first().getByRole("button").allInnerTexts()).join() === (await lines(page).first().innerText()).trim() && (await lines(page).first().innerText()).trim() === MEMORY_UPDATED, "the line is its words, none of the note's, and they are the one press");
		assert(await comesBefore(page, ".learned-lines", "What is next on the list?"), "the line sits right after the last message the learn read, above her next one");
		await waitUntil(() => frames.slice(framesBefore).some((frame) => frame.includes("\"memory_changed\"")), "the page is told its memory changed");
		pass("the line lands as the learn saves, with no reload, after the last message it read, and the page is told memory changed");

		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		await lines(page).first().waitFor({ timeout: 15_000 });
		assert(await comesBefore(page, ".learned-lines", "What is next on the list?"), "after a reload the line is where it was");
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
		assert(await comesBefore(page, ".learned-lines", "What is next on the list?"), "after a second window's save that lacked it, the line is where it was");
		pass("a save from a second open window that missed the line keeps it where it was");

		// The press leads to the note in Memory.
		await followToNotes(page, 0, ["the courier is Zelvik."]);
		pass("a press on the line leads to Memory with its note marked");

		// All changes shows the learn's card, with Undo and no Pin. Undo is off while an answer runs.
		const first = await seeLearn(page, "courier is Zelvik");
		const courierCard = learnOf(page, "courier is Zelvik");
		assert((await changeWords(first)).some((words) => words.includes("courier is Zelvik")), "All changes shows the learn's note");
		assert(await courierCard.getByRole("button", { name: "Pin", exact: true }).count() === 0, "History's rows offer no Pin");
		const undoIt = courierCard.getByRole("button", { name: /^Undo: / });
		assert(await undoIt.isEnabled(), "the learn's card has Undo");
		model.holdRooms = true;
		await send(page, "And after that?");
		await waitUntil(() => model.roomsHeld.length === 1, "an answer is running");
		await waitUntil(async () => !(await undoIt.isEnabled()) && await undoIt.getAttribute("title") === MEMORY_EDIT_BLOCKED_SENTENCE, "while the room answers, Undo is off and says why");
		assert(l1b(agentId).includes("courier is Zelvik"), "nothing was undone");
		model.letRoomsGo();
		await waitForTurnSettled(api, agentId, "the running answer ends");
		await waitUntil(() => undoIt.isEnabled(), "once the answer ends, Undo is on");
		await undoIt.click();
		await lines(page).first().filter({ hasText: MEMORY_UPDATE_UNDONE }).waitFor({ timeout: 10_000 });
		assert(!l1b(agentId).includes("courier is Zelvik"), "the learn's note is gone");
		await waitUntil(async () => (await undoIt.count()) === 0, "an undone learn has no Undo");
		pass("a learn stands in All changes with Undo and no Pin; Undo is off while an answer runs and then takes the learn back, and the line says so");

		// A second learn, and the way to its notes in Memory.
		model.roomLegs.push([{ name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} }]);
		await send(page, "FACT the depot is in Kassel.");
		await waitUntil(async () => (await lines(page).count()) === 2, "the second learn's line lands");
		const shownRows = await seeLearn(page, "depot is in Kassel");
		const seen = await changeWords(shownRows);
		assert(seen.length === 1 && seen[0].includes("depot is in Kassel") && !seen[0].includes("Added"), `the card holds the learn's notes, and a new note is its words alone, got ${JSON.stringify(seen)}`);
		// That one change taken back in its own row: the row says so and offers Put back with no pointer over it, and the chat's
		// line says it too, also as the conversation keeps it, for a page that can't read the notes; Put back takes both back.
		const storedLearn = async () => {
			const now = await api(`/api/persistent-agents/${agentId}/threads/${threadId}`);
			return ((now.body?.thread ?? now.body)?.items as any[]).filter((item) => item?.learned).at(-1).learned;
		};
		await shownRows.first().getByRole("button", { name: /^Undo: / }).click();
		await lines(page).nth(1).filter({ hasText: MEMORY_UPDATE_UNDONE }).waitFor({ timeout: 10_000 });
		const redo = shownRows.first().getByRole("button", { name: /^Put back: / });
		await redo.waitFor({ timeout: 10_000 });
		await page.mouse.move(5, 5);
		await page.locator("textarea").first().focus();
		assert(/Undone\s*Put back/.test(await shownRows.first().locator(".memory-change-acts").innerText()) && await redo.evaluate((element) => getComputedStyle(element).opacity) === "1", "the row says Undone, with Redo, without a pointer over it");
		await waitUntil(async () => surfaceCopy.learnedLineWords(await storedLearn()) === "New notes undone", "the conversation keeps the line as undone, not as 1 new note");
		await redo.click();
		await lines(page).nth(1).filter({ hasText: MEMORY_UPDATED }).waitFor({ timeout: 10_000 });
		await waitUntil(async () => surfaceCopy.learnedLineWords(await storedLearn()) === "1 new note", "Redo counts the note again");
		pass("one change taken back in All changes: its row says Undone with Put back, the chat's line says so, and Redo brings it back in both");
		assert((await page.locator(".memory-panel .memory-change-group").count()) > 1, "the other changes stand around it");
		pass("All changes shows the learn's card, with the rest around it");

		// Forty-one changes since push the learn's save off the first page of changes.
		for (let n = 0; n < 41; n += 1) {
			const made = await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", topic: "Shelves", newTopic: n === 0, text: `Shelf ${n} holds spare cables.` }) });
			assert(made.status === 200, `her note ${n} saves, got ${made.status} ${JSON.stringify(made.body)}`);
		}
		const firstPage = await api(`/api/persistent-agents/${agentId}/memory/history?filter=all`);
		assert(firstPage.status === 200 && Array.isArray(firstPage.body?.history) && !JSON.stringify(firstPage.body.history).includes("chat-learn") && firstPage.body.next, `the learn's save is past History's first page, got ${JSON.stringify(firstPage.body).slice(0, 300)}`);
		await page.reload();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		await waitUntil(async () => (await lines(page).count()) === 2, "both lines are back");

		// Many notes on, a press still marks its own, in its place among the others: no other note moves.
		const order = () => page.locator(".memory-panel .note.is-row .note-words").allInnerTexts();
		await toMemory(page);
		await page.locator(".memory-panel .note.is-row").first().waitFor();
		const before = await order();
		await followToNotes(page, 1, ["the depot is in Kassel."]);
		const after = await order();
		assert(JSON.stringify(after.filter((words) => before.includes(words))) === JSON.stringify(before), "the notes keep their order");
		pass("among many notes a press marks its own where it stands, and none changes its place");

		// Forgotten elsewhere, the note leaves Memory at once, and its line leads to its learn in All changes.
		await forgetNote(agentId, "depot is in Kassel");
		await waitUntil(async () => !(await page.locator(".memory-panel").innerText()).includes("depot is in Kassel"), "the forgotten words leave Memory");
		await toMemory(page);
		await followLine(page, 1);
		await (await searchBox(page, "history")).fill("Zelvik");
		await followLine(page, 1);
		await waitUntil(async () => (await page.locator(".memory-panel .memory-head-search").count()) === 0, "the line closes the search it found open");
		await toView(page, "notes");
		await followLine(page, 1);
		pass("the line of a note forgotten elsewhere shows its learn in All changes, past the first page, from a search and from the notes");

		// A second window opens the room, which takes its live connection.
		await learn(page, "the van is blue.", 3);
		const { page: second, frames: secondFrames } = await openRoom(browser, desktop(1280), { beside: { window: page, roomId: agentId } });
		await waitUntil(() => secondFrames.some((frame) => frame.includes('"type":"ready"')), "the second window has the room");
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

		// A window that loses its connection keeps the line's words.
		let network: Cuttable | null = null;
		const { page: cutOff } = await openRoom(browser, desktop(1280), { prepare: async (context) => { network = await cuttable(context); } });
		shown = cutOff;
		await learn(cutOff, "the rack code is 4711.", 6);
		await waitUntil(async () => (await closedWords(lines(cutOff).nth(5))) === MEMORY_UPDATED, "the line says that memory was updated");
		await network!.cut();
		await cutOff.waitForTimeout(1500);
		assert(await closedWords(lines(cutOff).nth(5)) === MEMORY_UPDATED, "the line says the same with no connection");
		network!.mend();
		await waitUntil(async () => (await lines(cutOff).count()) === 6 && await closedWords(lines(cutOff).nth(5)) === MEMORY_UPDATED, "and once it is back");
		pass("a window that loses its connection keeps the line's words");
		// A learn whose note stays, for the phones.
		await learn(cutOff, "the bell rings twice.", 7);
		await cutOff.context().close();

		// At phone width the line leads to its note too.
		for (const capability of ["read-only", "full"] as const) {
			const { page: small } = await openRoom(browser, phone(), { capability });
			shown = small;
			await waitUntil(async () => (await lines(small).count()) === 7, `the ${capability} phone shows the seven lines`);
			assert(await closedWords(lines(small).nth(6)) === MEMORY_UPDATED, `the ${capability} phone's line says that memory was updated`);
			assert(await lines(small).nth(6).getByRole("button").count() === 1, `on the ${capability} phone the line is one press`);
			await followToNotes(small, 6, ["the bell rings twice."]);
			await small.context().close();
		}
		pass("at phone width the line leads to its note, for a page that may only look too");

		// A room with two old summaries: after her answer its memory is updated. The line says so and nothing more: nothing
		// to open, no list, no way to Memory and no Undo.
		const made = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: SUMMARIES_ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
		assert(made.status === 201, `the summaries room is created, got ${made.status}`);
		const summariesRoom = path.join(agentsRoot, String(made.body.agent.id));
		plantLearnStart(summariesRoom, null);
		plantMemoryOn(summariesRoom, new Date(Date.now() - 60 * 60 * 1000));
		plantSummaries(path.join(summariesRoom, "L1b", "current.md"), [["Courier", "the courier is Zelvik"], ["Budget", "the budget is 4200 euros"]]);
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
		const whole = await line.locator(".learned-line-head").evaluate((head: HTMLElement) => { head.style.width = "120px"; const words = head.querySelector(".memory-line-words")!; return words.scrollWidth <= words.clientWidth; });
		assert(whole, "words that don't fit in one line take a second one and are not cut");
		await converted.context().close();
		pass("a room's memory update gets one line that says so, with nothing to open and no Undo, and its words are never cut");

		// A room from before whose older notes the update rewrote, with no summaries and with two: the line says the same,
		// and after the update's Undo through its route, which the page no longer offers, it says the update was undone.
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt) : factsReply(call.prompt));
		for (const [name, summaries, old] of [["Summaries Undo Line Room", 2, false], ["Older Notes Line Room", 0, true], ["Both Line Room", 2, true]] as const) {
			const room = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
			assert(room.status === 201, `${name} is created, got ${room.status}`);
			const dir = path.join(agentsRoot, String(room.body.agent.id));
			plantLearnStart(dir, null);
			plantMemoryOn(dir, new Date(Date.now() - 60 * 60 * 1000));
			if (summaries > 0) plantSummaries(path.join(dir, "L1b", "current.md"), [["Courier", "the courier is Zelvik"], ["Budget", "the budget is 4200 euros"]]);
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

		// The line of several notes says the same and leads to them all. By keyboard too.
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
			const press = several.getByRole("button", { name: MEMORY_UPDATED, exact: true });
			await press.waitFor();
			assert(await press.getAttribute("aria-expanded") === null && (await several.innerText()).trim() === MEMORY_UPDATED, "the learn of two notes is one line and one press");
			await press.focus();
			await plain.keyboard.press("Enter");
			await waitUntil(async () => JSON.stringify(await markedNotes(plain)) === JSON.stringify(["the dock is at gate 3.", "the forklift is yellow."]), "Memory marks both");
			await seeLearn(plain, "dock is at gate 3");
			const words = await changeWords(learnOf(plain, "dock is at gate 3").locator(".memory-change"));
			assert(words.length === 2 && words.some((change) => change.includes("forklift is yellow")), `All changes holds both in one card, got ${JSON.stringify(words)}`);
			assert(await learnOf(plain, "dock is at gate 3").getByRole("button", { name: HISTORY_UNDO_ALL_LABEL, exact: true }).count() === 1, "a card of several notes has Undo all");
			const one = lines(plain).nth(had - 1);
			// Nothing comes under the pointer.
			await one.scrollIntoViewIfNeeded();
			await one.locator(".memory-line-words").hover();
			const acts = await one.locator("button").evaluateAll((buttons) => buttons.map((button) => [button.className, button.getAttribute("title")]));
			assert(JSON.stringify(acts) === JSON.stringify([["learned-line-head", null]]), `the line of one note is one press, got ${JSON.stringify(acts)}`);
			await plain.waitForTimeout(300);
			const beside = await one.evaluate((line) => [...line.closest(".transcript-turn")!.querySelectorAll(".message-actions.assistant")].map((marks) => getComputedStyle(marks).opacity));
			assert(beside.length > 0 && beside.every((opacity) => opacity === "0"), `pointing at the line leaves the answer's own actions away, got ${JSON.stringify(beside)}`);
			await plain.context().close();
		}
		pass("a learn of several notes is the same line and leads to them, and pointing at a line shows nothing else");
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
