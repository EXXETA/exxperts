// The Memory tab of a room whose older memory is updated for the new version (memory-summaries-to-notes.ts takes its
// saved summaries into notes, then goes through its older notes), driven in the real page on a served room whose
// calls go to a local stand-in (smoke-learn-model.ts), each call of the move held so the page can be read meanwhile.
// While the update is owed or unfinished, with Memory on, the tab shows one line and nothing of the notes (no Add, no
// topics, no Archived notes, no search, no History), at desktop and phone width:
// - owed, before her next message: that it comes with that message;
// - at work: one count over both steps, moved on with no reload by each step done, also one that saved nothing; a
//   tab opened mid-way shows the same;
// - stopped half way: that it goes on with her next message, which it does.
// No state has a button that shows the notes, and loading the page again changes nothing.
// With Memory off, an update owed or unfinished shows one line too, that it comes once Memory is on and her next message
// is sent; a message sent with Memory off starts nothing.
// The notes show, with no line: once the move ends, with no reload, also a move that changed nothing; after the
// move's Undo, also where its record is lost; in a room with nothing to update.
// The route's answer holds the state and two counts, nothing else; a move whose chat line alone is owed, a finished
// one and a record that can't be read say nothing; a shared server never says it, for the record the desktop shows.
// Offline: the stand-in answers on this computer. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { markWhatsNewSeen, openRoomPanel, withPanelClosed } from "./smoke-open-app.js";
import { factsReply, OLD_NOTES_TASK, oldNotesSplitReply, plantLearnStart, plantMemoryOn, plantOldNotes, startLearnModel, SUMMARIES_TASK, summariesFactsReply, writeLearnModelSettings } from "./smoke-learn-model.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { desktop } from "./settings-look-smoke-parts.js";
import { ADD_LINE, memoryPanel, noteRow, pressLearning, toMemory, toView } from "./memory-panel-smoke-parts.js";
import { PANEL_HEAD } from "../../web-ui/src/memory-panel-words.js";
import { ARCHIVED_NOTES_LABEL, HISTORY_UNDO_LABEL, MEMORY_HISTORY_LABEL, moveProgressSentence, SAVED_SUMMARIES_HEAD, UPGRADE_DONE_LINE, UPGRADE_UNDONE_LINE } from "../../web-ui/src/memory-surface-copy.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log("memory move progress ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const MODEL_ID = "room-model";
const waitUntil = waitEvery(100, 20_000);

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-move-progress-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
// A profile this shell may carry in EXXPERTS_STATE_HOME: the servers run on their scratch home alone, so its skills stay put.
const inheritedSkill = path.join(tempRoot, "inherited-profile", ".exxperts", "app", "skills", "kept-skill", "SKILL.md");
fs.mkdirSync(path.dirname(inheritedSkill), { recursive: true });
fs.writeFileSync(inheritedSkill, "---\nname: kept-skill\ndescription: a skill of the inherited profile\n---\n");
process.env.EXXPERTS_STATE_HOME = path.join(tempRoot, "inherited-profile");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });

const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: MODEL_ID, contextWindow: 128_000 }] });
model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt) : factsReply(call.prompt));
const isMoveCall = (prompt: string) => prompt.includes(SUMMARIES_TASK) || prompt.includes(OLD_NOTES_TASK);

const output: string[] = [];
async function startServer(shared: boolean): Promise<{ server: ReturnType<typeof startSmokeServer>; baseUrl: string }> {
	const port = await freePort();
	const server = startSmokeServer({ env: { ...smokeHomeEnv(home), ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_TEST_PATIENCE_WAIT_MS: "5" } }, { shared });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, `http://127.0.0.1:${port}`, 30_000);
	return { server, baseUrl: `http://127.0.0.1:${port}` };
}

let baseUrl = "";
async function api(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** Saved summaries, oldest first, in the room's memory file as an older version kept them: each one fact. */
function plantSummaries(file: string, facts: string[]): void {
	const before = fs.readFileSync(file, "utf-8");
	const at = before.search(/^## Recent Context\s*$/m);
	assert(at >= 0, "the memory file has Recent Context");
	const blocks = facts.map((fact, i) => [`### RC-${String(i + 1).padStart(4, "0")} | 2026-0${i + 2}-10 | Summary ${i + 1}`, `<!-- rc_metadata: checkpoint_id=cp_${i + 1}; session_id=s_${i + 1}; conversation_id=gone_${i + 1}; density=normal; model=x/y -->`, "", "**Session arc:** We went through the list.", "", "**Body:**", `- FACT ${fact}.`, "", "**Parked:** None"].join("\n"));
	const rest = before.slice(at).replace(/^## Recent Context\s*$/m, "");
	const next = rest.search(/^## /m);
	fs.writeFileSync(file, `${before.slice(0, at)}## Recent Context\n\n${blocks.join("\n\n")}\n${next >= 0 ? `\n${rest.slice(next)}` : ""}`);
}

const THREE_FACTS = ["the courier is Zelvik", "the budget is 4200 euros", "the office is in Kiel"];
/** Ten older notes, one call of the move: each note splits in two. */
const olderNotes = () => Array.from({ length: 10 }, (_, n) => `shelf ${n} holds paper; shelf ${n} is by the door`);
/** Two older notes, each too long to share a call with the other: two calls of the move, out at once, and neither changes. */
const longOlderNotes = () => [0, 1].map((n) => Array.from({ length: 820 }, (_, k) => `shelf ${n}${k} holds paper`).join(", "));
const ARCHIVED = "Last year's supplier was Hansen.";

/** The update's saves, oldest first, by id. */
const saves = (agentId: string): string[] => {
	const dir = path.join(agentsRoot, agentId, "events", "chat-learn");
	return fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf-8"))).filter((record) => record.trigger === "summaries").sort((a, b) => String(a.approvedAt).localeCompare(String(b.approvedAt))).map((record) => String(record.chatLearnId));
};
const recordFile = (agentId: string) => path.join(agentsRoot, agentId, "runtime", "summaries-to-notes.json");
const memoryFile = (agentId: string) => path.join(agentsRoot, agentId, "L1b", "current.md");

/** A room with Memory on since an hour ago, as the update leaves one from before it. */
async function makeRoom(name: string, plant: { summaries?: string[]; older?: string[]; archived?: string } = {}): Promise<string> {
	const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(created.status === 201, `${name} is created, got ${created.status}`);
	const agentId = String(created.body.agent.id);
	plantLearnStart(path.join(agentsRoot, agentId), null);
	plantMemoryOn(path.join(agentsRoot, agentId), new Date(Date.now() - 60 * 60 * 1000));
	if (plant.archived) {
		const added = await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", topic: "Suppliers", newTopic: true, text: plant.archived }) });
		const gone = await api(`/api/persistent-agents/${agentId}/memory/entries/${encodeURIComponent(String(added.body?.entry?.id))}`, { method: "DELETE" });
		assert(gone.status === 200, `a note of ${name} is archived, got ${added.status} then ${gone.status}`);
	}
	if (plant.summaries) plantSummaries(memoryFile(agentId), plant.summaries);
	if (plant.older) plantOldNotes(memoryFile(agentId), plant.older);
	return agentId;
}

/** A signed-in page in the room, its Memory tab open. */
async function openMemoryTab(browser: Browser, room: string): Promise<Page> {
	await markWhatsNewSeen(baseUrl);
	const context = await browser.newContext({ ...desktop(), viewport: DESK });
	await context.addInitScript("globalThis.__name = (target) => target");
	const page = await context.newPage();
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await page.locator(".persistent-agent-card").filter({ hasText: room }).getByRole("link").click();
	await page.locator("textarea").first().waitFor({ timeout: 15_000 });
	await showTab(page);
	return page;
}

const DESK = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

async function showTab(page: Page): Promise<void> {
	if (!(await page.locator(".attachments-browser").first().isVisible())) await openRoomPanel(page, "Files");
	await toMemory(page);
	await memoryPanel(page).locator(".memory-notes").waitFor({ timeout: 15_000 });
}

const OWED = moveProgressSentence({ state: "owed", done: 0, of: 0 });
const AT_WORK = (done: number, of: number) => moveProgressSentence({ state: "at-work", done, of });
const GOES_ON = moveProgressSentence({ state: "stopped", done: 0, of: 0 });
const MEMORY_OFF = moveProgressSentence({ state: "memory-off", done: 0, of: 0 });
const switchFile = (agentId: string) => path.join(agentsRoot, agentId, "runtime", "memory-switch.json");
const turnMemoryOff = (agentId: string) => fs.writeFileSync(switchFile(agentId), `${JSON.stringify({ schemaVersion: 1, on: false, changedAt: new Date().toISOString() })}\n`);
const moveLine = (page: Page) => memoryPanel(page).locator(".memory-notes-line").filter({ hasText: /this room's memory/i });
/** The way to add a note: Add beside the notes, or the open field of a room that knows nothing yet. */
const addLine = (page: Page) => memoryPanel(page).getByRole("button", { name: "Add a note", exact: true }).or(memoryPanel(page).getByRole("textbox", { name: ADD_LINE, exact: true }));
const archivedFold = (page: Page) => memoryPanel(page).getByRole("button", { name: new RegExp(`^${ARCHIVED_NOTES_LABEL}`) });

/** Waits until the tab's line says `words`. */
async function lineSays(page: Page, words: string): Promise<void> {
	let said: string[] = [];
	await waitUntil(async () => {
		said = (await moveLine(page).allInnerTexts()).map((text) => text.trim());
		return said.length === 1 && said[0] === words;
	}, `the Memory tab says "${words}"`, 15_000).catch((error) => { throw new Error(`${(error as Error).message}, got ${JSON.stringify(said)}`); });
}
/**
 * Waits until the tab says `words` and shows nothing else: no button, no line to add a note, no topic, no note, no
 * archive, no search, no History.
 */
async function onlyTheLine(page: Page, words: string): Promise<void> {
	await lineSays(page, words);
	const shown = (await memoryPanel(page).locator(".memory-notes").innerText()).trim();
	assert(shown.replace(/\n+/g, "\n") === `${PANEL_HEAD}\n${words}`, `the tab shows its heading and the line alone, got ${JSON.stringify(shown.slice(0, 300))}`);
	assert((await memoryPanel(page).locator(".memory-notes button").count()) === 0, "the line has no button");
	const parts = { add: await addLine(page).count(), topics: await memoryPanel(page).locator(".note-topic").count(), notes: await memoryPanel(page).locator(".note").count(), archive: await archivedFold(page).count(), search: await memoryPanel(page).getByRole("button", { name: "Search", exact: true }).count(), history: await memoryPanel(page).locator(`button[title^="${MEMORY_HISTORY_LABEL}"]`).count() };
	assert(Object.values(parts).every((count) => count === 0), `nothing of the notes is shown, got ${JSON.stringify(parts)}`);
}
/** The line alone at desktop width, then at phone width; the page is left at desktop width. */
async function onlyTheLineAtBothWidths(page: Page, words: string): Promise<void> {
	await onlyTheLine(page, words);
	await page.setViewportSize(PHONE);
	try {
		await showTab(page);
		await onlyTheLine(page, words).catch((error) => { throw new Error(`at phone width: ${(error as Error).message}`); });
	} finally {
		await page.setViewportSize(DESK);
		await showTab(page);
	}
}
/** Waits until the notes show, with the line to add one. */
async function notesShow(page: Page, when: string): Promise<void> {
	await waitUntil(async () => (await addLine(page).count()) === 1 && (await memoryPanel(page).locator(".note[data-note]").count()) > 0, `the notes show ${when}`, 15_000);
}
/** Waits until the notes show with no line about the move. */
async function notesAlone(page: Page, when: string): Promise<void> {
	await notesShow(page, when);
	await waitUntil(async () => (await moveLine(page).count()) === 0, `the Memory tab has no line ${when}`, 15_000);
}
async function opened(page: Page): Promise<void> {
	await page.reload();
	await page.locator("textarea").first().waitFor({ timeout: 15_000 });
	await showTab(page);
}

async function send(page: Page, text: string): Promise<void> {
	await page.locator("textarea").first().fill(text);
	await sendFromBox(page);
}

/** Answers the one call held, and waits for the move's next one to be held in its place when `next`. */
async function answerHeld(next: boolean): Promise<void> {
	assert(model.held.length === 1, `one call of the move is held, got ${model.held.length}`);
	const calls = model.learnCalls.filter((call) => isMoveCall(call.prompt)).length;
	model.held.shift()!.answer();
	if (next) await waitUntil(() => model.held.length === 1 && model.learnCalls.filter((call) => isMoveCall(call.prompt)).length === calls + 1, "the move's next call goes out");
}

/** Her message answered, and the move's next call held. */
async function startMove(page: Page, agentId: string): Promise<void> {
	model.holdIf = (call) => isMoveCall(call.prompt);
	await send(page, "Good morning, what is next?");
	await waitForTurnSettled(api, agentId, "her message is answered");
	await waitUntil(() => model.held.length === 1, "the move's call goes out");
}

const recordOf = (agentId: string) => JSON.parse(fs.readFileSync(recordFile(agentId), "utf-8"));
const moveOf = async (agentId: string) => {
	const answer = await api(`/api/persistent-agents/${agentId}/memory/entries`);
	assert(answer.status === 200, `the notes are read, got ${answer.status}`);
	return answer.body.move;
};
const moveIs = async (agentId: string, expected: object | undefined, what: string) => {
	const got = await moveOf(agentId);
	assert(JSON.stringify(got) === JSON.stringify(expected), `${what}, got ${JSON.stringify(got)}`);
};

/** A check made before the step a row is about, kept for that row: the steps between go on either way. */
const tried = (check: () => Promise<void>): Promise<Error | null> => check().then(() => null, (error) => (error instanceof Error ? error : new Error(String(error))));
const failures: string[] = [];
let shown: Page | null = null;
async function row(name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		failures.push(name);
		const picture = path.join(os.tmpdir(), `memory-move-progress-failed-${failures.length}.png`);
		await shown?.screenshot({ path: picture }).catch(() => {});
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)} (${picture})`);
	}
}

let desk: ReturnType<typeof startSmokeServer> | undefined;
let shared: ReturnType<typeof startSmokeServer> | undefined;
let browser: Browser | undefined;
try {
	({ server: desk, baseUrl } = await startServer(false));
	browser = withPanelClosed(await chromium.launch());

	// --- three saved summaries and ten older notes: four steps, the summaries in one call, the older notes in another ---
	{
		const agentId = await makeRoom("Move Line Room", { summaries: THREE_FACTS, older: olderNotes(), archived: ARCHIVED });
		// A note she adds by hand before the update, and one after it: their rows in History keep their Undo.
		const addByHand = async (text: string) => assert((await api(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text }) })).status === 200, `"${text}" is added by hand`);
		await addByHand("The van is parked in bay 4.");
		const page = shown = await openMemoryTab(browser, "Move Line Room");
		await row("a room whose older memory waits shows one line that it is updated with her next message, at both widths, and no button, Add, topic, note, Archived notes, search or History", async () => {
			await onlyTheLineAtBothWidths(page, OWED);
			assert(OWED === "This room's memory will be updated for the new version when you send your next message here.", "in these words");
			await moveIs(agentId, { state: "owed", done: 0, of: 4 }, "the answer's move");
		});
		await row("a reload changes nothing for the waiting room: the line alone", async () => {
			await opened(page);
			await onlyTheLine(page, OWED);
		});
		await startMove(page, agentId);
		await row("while the move is at work the tab shows one line with its count and no button, at both widths, and nothing of the notes", async () => {
			await onlyTheLineAtBothWidths(page, AT_WORK(0, 4));
			assert((await moveLine(page).innerText()).trim() === "Updating this room's memory for the new version: 0 of 4 done. You can keep working. Your notes show here when it's ready.", "in these words");
		});
		await answerHeld(true);
		await row("the summaries done move the count on with no reload, a summary one step, and the answer holds the state and two counts alone", async () => {
			await onlyTheLine(page, AT_WORK(3, 4));
			await moveIs(agentId, { state: "at-work", done: 3, of: 4 }, "the answer's move");
		});
		await row("a tab opened mid-way shows the line alone too", async () => {
			await opened(page);
			await onlyTheLine(page, AT_WORK(3, 4));
		});
		const untilTheEnd = await tried(() => onlyTheLine(page, AT_WORK(3, 4)));
		await answerHeld(false);
		const chatLine = page.locator(".learned-line").filter({ hasText: UPGRADE_DONE_LINE });
		await chatLine.waitFor({ timeout: 20_000 });
		await row("once the move ends the notes show with no reload, the new ones among them, and no line", async () => {
			if (untilTheEnd) throw untilTheEnd;
			await notesAlone(page, "once the move has ended");
			let parts = {};
			await waitUntil(async () => {
				parts = { fromSummary: await noteRow(page, "the courier is Zelvik.").count(), archive: await archivedFold(page).count(), history: await memoryPanel(page).locator(`button[title^="${MEMORY_HISTORY_LABEL}"]`).count() };
				return Object.values(parts).every((count) => count === 1);
			}, "a note from a summary, the archive and History show", 15_000).catch((error) => { throw new Error(`${(error as Error).message}, got ${JSON.stringify(parts)}`); });
			await waitUntil(async () => (await moveOf(agentId)) === undefined, "nothing in the answer", 15_000).catch(() => moveIs(agentId, undefined, "nothing in the answer"));
		});
		await row("the chat's line of the update is plain: nothing to open and no Undo", async () => {
			assert((await chatLine.locator("button").count()) === 0 && (await chatLine.locator(".learned-line-head").innerText()).trim() === UPGRADE_DONE_LINE, `the line is its words alone, got ${await chatLine.innerHTML()}`);
		});
		await addByHand("The keys are at reception.");
		await row("History lists the update of two saves as one row in the chat line's words, with no Undo and no note's words, and the changes by hand before and after it keep their Undo", async () => {
			const saves = fs.readdirSync(path.join(agentsRoot, agentId, "events", "chat-learn")).filter((name) => name.endsWith(".json") && JSON.parse(fs.readFileSync(path.join(agentsRoot, agentId, "events", "chat-learn", name), "utf-8")).trigger === "summaries");
			assert(saves.length === 2, `the update saved twice, got ${saves.length}`);
			await toView(page, "history");
			const changes = memoryPanel(page).locator(".memory-change");
			await waitUntil(async () => (await changes.filter({ hasText: "The keys are at reception." }).count()) === 1, "History holds the change after the update");
			const said = (await changes.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
			const update = changes.filter({ hasText: UPGRADE_DONE_LINE });
			assert((await update.count()) === 1 && (await update.locator("button").count()) === 0, `the update is one row with no Undo, got ${JSON.stringify(said)}`);
			assert(!said.some((text) => /courier|Zelvik|shelf/.test(text)), `no row says a note the update wrote or changed, got ${JSON.stringify(said)}`);
			for (const text of ["The keys are at reception.", "The van is parked in bay 4."]) {
				assert((await changes.filter({ hasText: text }).getByRole("button", { name: new RegExp(`^${HISTORY_UNDO_LABEL}: `) }).count()) === 1, `"${text}" keeps its Undo, got ${JSON.stringify(said)}`);
			}
			assert(said.findIndex((text) => text.includes("The keys")) < said.findIndex((text) => text.includes(UPGRADE_DONE_LINE)) && said.findIndex((text) => text.includes(UPGRADE_DONE_LINE)) < said.findIndex((text) => text.includes("The van")), `the update's row is at its time, between the two, got ${JSON.stringify(said)}`);
			await toView(page, "notes");
		});
		// The page offers no Undo of the update; the route that takes it back stays, as summaries-to-notes-hard-line-smoke holds it.
		const updateSave = saves(agentId).at(-1)!;
		assert((await api(`/api/persistent-agents/${agentId}/memory/undo`, { method: "POST", body: JSON.stringify({ saveId: updateSave }) })).status === 200, "the update's Undo through its route goes through");
		await waitUntil(async () => (await page.locator(".learned-line").filter({ hasText: UPGRADE_UNDONE_LINE }).count()) === 1, "the chat's line says the update was undone");
		await row("after the move's Undo the old notes and the summaries show, and no line, also where the move's record is lost", async () => {
			if (untilTheEnd) throw untilTheEnd;
			await notesAlone(page, "after Undo");
			await waitUntil(async () => (await noteRow(page, "shelf 0 holds paper; shelf 0 is by the door").count()) === 1 && (await memoryPanel(page).getByText(SAVED_SUMMARIES_HEAD, { exact: true }).count()) === 1, "an older note reads as before, and the saved summaries are back");
			await moveIs(agentId, undefined, "nothing in the answer");
			fs.rmSync(recordFile(agentId));
			await moveIs(agentId, undefined, "nothing in the answer with the record lost");
			await opened(page);
			await notesAlone(page, "after Undo, the record lost");
		});
		await page.context().close();
	}

	// --- older notes only, two calls out at once, neither of which changes a note: nothing is saved, so nothing tells the page but the move ---
	{
		const agentId = await makeRoom("Quiet Older Room", { older: longOlderNotes() });
		const page = shown = await openMemoryTab(browser, "Quiet Older Room");
		await row("a room with older notes only shows the line alone before her first message too", async () => {
			await onlyTheLine(page, OWED);
			await moveIs(agentId, { state: "owed", done: 0, of: 2 }, "the answer's move");
		});
		model.holdIf = (call) => isMoveCall(call.prompt);
		await send(page, "Good morning, what is next?");
		await waitForTurnSettled(api, agentId, "her message is answered");
		await waitUntil(() => model.held.length === 2, "both calls of the older notes go out");
		const fromTheFirstCall = await tried(() => onlyTheLine(page, AT_WORK(0, 2)));
		model.held.shift()!.answer();
		await row("a step that saved nothing still moves the count on", async () => {
			if (fromTheFirstCall) throw fromTheFirstCall;
			await onlyTheLine(page, AT_WORK(1, 2));
		});
		const untilTheEnd = await tried(() => onlyTheLine(page, AT_WORK(1, 2)));
		await answerHeld(false);
		await waitUntil(() => recordOf(agentId).done === true, "the move ends");
		await row("the notes show once a move ends that changed nothing, as they were, and the chat's one line says it is done", async () => {
			if (untilTheEnd) throw untilTheEnd;
			await notesAlone(page, "once the move has ended");
			const lines = await page.locator(".learned-line").allInnerTexts();
			assert(lines.length === 1 && lines[0].includes(UPGRADE_DONE_LINE) && (await noteRow(page, "shelf 00 holds paper, shelf 01 holds paper").count()) === 1, `the update's one line in the chat, and the notes as they were, got ${JSON.stringify(lines)}`);
		});
		await page.context().close();
	}

	// --- the same room on a slow server: each read of the notes takes longer than the tab waits between reads ---
	{
		const agentId = await makeRoom("Slow Read Room", { older: longOlderNotes() });
		const page = shown = await openMemoryTab(browser, "Slow Read Room");
		model.holdIf = (call) => isMoveCall(call.prompt);
		await send(page, "Good morning, what is next?");
		await waitForTurnSettled(api, agentId, "her message is answered");
		await waitUntil(() => model.held.length === 2, "both calls of the older notes go out");
		const slowFrom = await tried(() => onlyTheLine(page, AT_WORK(0, 2)));
		// From here every read of the notes answers after 7 seconds, two more than the tab waits between reads.
		await page.route("**/memory/entries", async (route) => {
			if (route.request().method() === "GET") await new Promise((done) => setTimeout(done, 7_000));
			await route.continue();
		});
		model.held.shift()!.answer();
		await answerHeld(false);
		await waitUntil(() => recordOf(agentId).done === true, "the move ends");
		await row("on a server slower than the tab's reads, the notes still show once the update ends, with no reload", async () => {
			if (slowFrom) throw slowFrom;
			await waitUntil(async () => (await addLine(page).count()) === 1 && (await memoryPanel(page).locator(".note[data-note]").count()) > 0 && (await moveLine(page).count()) === 0, "the notes show and no line, with each read taking 7 seconds", 40_000);
		});
		await page.context().close();
	}

	// --- a move the provider stops at its older notes, its summaries saved; Memory off and on; then her next message ---
	{
		const agentId = await makeRoom("Stopped Move Room", { summaries: THREE_FACTS, older: olderNotes() });
		const page = shown = await openMemoryTab(browser, "Stopped Move Room");
		model.holdIf = () => false;
		model.refuseIf = (call) => call.prompt.includes(OLD_NOTES_TASK);
		const refusedBefore = model.learnCalls.length;
		await send(page, "Good morning, what is next?");
		await waitForTurnSettled(api, agentId, "her message is answered");
		await waitUntil(async () => {
			const summaries: Array<{ state: string }> = Object.values(fs.existsSync(recordFile(agentId)) ? recordOf(agentId).summaries ?? {} : {});
			return summaries.length === 3 && summaries.every((each) => each.state === "saved") && model.learnCalls.slice(refusedBefore).some((call) => model.refuseIf(call)) && (await moveOf(agentId))?.state === "stopped";
		}, "the summaries are saved and the older notes' call is refused");
		await row("a move that stopped half way shows one line that it goes on with her next message and no button, at both widths, with no reload", async () => {
			await onlyTheLineAtBothWidths(page, GOES_ON);
			assert(GOES_ON === "This room's memory is still being updated. It goes on with your next message here.", "in these words");
			await moveIs(agentId, { state: "stopped", done: 3, of: 4 }, "the answer's move");
		});
		await row("a reload changes nothing for the stopped room: the line alone", async () => {
			await opened(page);
			await onlyTheLine(page, GOES_ON);
		});
		await row("with Memory off the stopped room shows one line that it comes once Memory is on, and none of the notes; on again, that it goes on", async () => {
			const stopped = JSON.stringify(await moveOf(agentId));
			assert(stopped.includes("stopped"), `the move is stopped first, got ${stopped}`);
			const on = fs.readFileSync(switchFile(agentId), "utf-8");
			turnMemoryOff(agentId);
			try {
				await moveIs(agentId, { state: "memory-off", done: 3, of: 4 }, "the answer's move with Memory off");
				await opened(page);
				await onlyTheLine(page, MEMORY_OFF);
			} finally {
				fs.writeFileSync(switchFile(agentId), on);
			}
			await opened(page);
			await onlyTheLine(page, GOES_ON);
		});
		model.refuseIf = () => false;
		await startMove(page, agentId);
		await row("her next message goes on with it, and the tab counts on from where it stopped", () => onlyTheLine(page, AT_WORK(3, 4)));
		model.letHeldGo();
		await waitUntil(() => recordOf(agentId).done === true, "the move ends");
		await page.context().close();
	}

	// --- a room whose update is owed, with Memory off: her message starts nothing; Memory on, the owed line ---
	{
		const agentId = await makeRoom("Memory Off Room", { summaries: THREE_FACTS });
		turnMemoryOff(agentId);
		const page = shown = await openMemoryTab(browser, "Memory Off Room");
		await row("with Memory off a room whose update is owed shows one line that it comes once Memory is on and her next message is sent, at both widths, and her message with Memory off starts nothing; Memory on, the owed line", async () => {
			await onlyTheLineAtBothWidths(page, MEMORY_OFF);
			assert(MEMORY_OFF === "This room's memory will be updated for the new version when you turn Learning on and send your next message here.", "in these words");
			await moveIs(agentId, { state: "memory-off", done: 0, of: 3 }, "the answer's move");
			const calls = model.learnCalls.length;
			await send(page, "Good morning, what is next?");
			await waitForTurnSettled(api, agentId, "her message is answered");
			assert(model.learnCalls.length === calls && !fs.existsSync(recordFile(agentId)), "no call and no record: nothing starts with Memory off");
			await onlyTheLine(page, MEMORY_OFF);
			// Turned on in the page, the tab follows with no reload; off again, the same.
			await pressLearning(page);
			await onlyTheLine(page, OWED);
			await pressLearning(page);
			await onlyTheLine(page, MEMORY_OFF);
		});
		await page.context().close();
	}

	// --- a room with nothing to update, then records as a stopped move and a broken write leave them ---
	const planted = await makeRoom("Planted Record Room");
	const saved = { state: "saved", stage: 1, calls: 1, model: 1, code: 0 };
	const pending = { state: "pending", stage: 0, calls: 0, model: 0, code: 0 };
	const record = (fields: object) => fs.writeFileSync(recordFile(planted), `${JSON.stringify({ schemaVersion: 2, moveId: "move_planted", oldDone: [], ...fields })}\n`);
	{
		const page = shown = await openMemoryTab(browser, "Planted Record Room");
		const nothingToUpdate = await tried(async () => {
			await moveIs(planted, undefined, "nothing in the answer of a room with nothing to update");
			await waitUntil(async () => (await addLine(page).count()) === 1 && (await moveLine(page).count()) === 0, "a room with nothing to update shows its notes and no line", 15_000);
		});
		record({ summaries: { cp_1: saved, cp_2: pending }, oldCalls: 3 });
		await row("a room with nothing to update shows its notes; the same room with a move stopped half way, the line alone", async () => {
			if (nothingToUpdate) throw nothingToUpdate;
			await opened(page);
			await onlyTheLine(page, GOES_ON);
		});
		await page.context().close();
	}
	await row("the answer counts a stopped move's steps, also with Memory off, and says nothing for a move whose chat line alone is owed, a finished one and a record that can't be read", async () => {
		record({ summaries: { cp_1: saved, cp_2: pending }, oldCalls: 3 });
		await moveIs(planted, { state: "stopped", done: 1, of: 5 }, "a move stopped at its summaries says how far it is");
		record({ summaries: { cp_1: saved, cp_2: saved }, oldDone: Array.from({ length: 16 }, (_, n) => `m-${n}`), oldCalls: 5, oldBack: 2 });
		await moveIs(planted, { state: "stopped", done: 4, of: 7 }, "a move stopped at its older notes counts their calls come back");
		record({ summaries: { cp_1: saved, cp_2: saved }, oldCalls: 1, oldNotes: "done", lineOwed: true });
		await moveIs(planted, undefined, "nothing while only the chat's line is owed");
		fs.writeFileSync(recordFile(planted), `${JSON.stringify({ schemaVersion: 2, done: true })}\n`);
		await moveIs(planted, undefined, "nothing for a finished move");
		fs.writeFileSync(recordFile(planted), "{ not json");
		await moveIs(planted, undefined, "nothing for a record that can't be read");
		record({ summaries: { cp_1: saved, cp_2: pending } });
		turnMemoryOff(planted);
		await moveIs(planted, { state: "memory-off", done: 1, of: 2 }, "with Memory off, how far it is");
		plantMemoryOn(path.join(agentsRoot, planted), new Date(Date.now() - 60 * 60 * 1000));
	});

	// --- the same record on a shared server ---
	record({ summaries: { cp_1: saved, cp_2: pending, cp_3: pending } });
	const onTheDesktop = await tried(() => moveIs(planted, { state: "stopped", done: 1, of: 3 }, "the desktop says the move is unfinished"));
	await stopSmokeServer(desk!);
	desk = undefined;
	({ server: shared, baseUrl } = await startServer(true));
	await row("a shared server never says it, for the record the desktop shows", async () => {
		if (onTheDesktop) throw onTheDesktop;
		await moveIs(planted, undefined, "a shared server's answer has no move");
		const page = shown = await openMemoryTab(browser!, "Planted Record Room");
		await waitUntil(async () => (await addLine(page).count()) === 1, "its notes show", 15_000);
		assert((await moveLine(page).count()) === 0, "with no line");
		await page.context().close();
	});

	await row("a profile the shell carries is left as it was", async () => {
		assert(fs.existsSync(inheritedSkill), "the inherited profile's skill is where it was");
	});

	if (failures.length > 0) throw new Error(`${failures.length} rows failed: ${failures.join("; ")}`);
	console.log("memory move progress ui smoke passed");
} catch (error) {
	console.error(output.join("").slice(-4000));
	console.error(`stand-in: ${model.roomRequests.length} room requests, ${model.learnCalls.length} learn calls, ${model.held.length} held`);
	console.error(error);
	process.exitCode = 1;
} finally {
	model.letHeldGo();
	await browser?.close();
	model.close();
	if (desk) await stopSmokeServer(desk);
	if (shared) await stopSmokeServer(shared);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
