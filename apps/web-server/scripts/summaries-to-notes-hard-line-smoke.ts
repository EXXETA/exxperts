// A room's old saved summaries become notes by themselves: what that costs, and what it may take away.
//
// Before the room learned by itself, Remember saved summaries that waited for a click. Now the answer to her own message
// turns them into notes, once (memory-summaries-to-notes.ts). It pays for a model call nobody clicked and takes the
// summaries out of memory. This smoke holds the lines around that:
//   - Money. No call at start-up, in a room nobody writes in, after a scheduled answer, with Memory off or on a shared
//     server. One finished conversion per room, after an Undo too. A summary no reply can read pays three calls at most,
//     across her messages and a change of model, then its lines go to Archived notes, free; a call the provider never
//     took is no try.
//   - Where her words go. The call goes to the model that answered her, never the room's Memory model.
//   - Deletion. A stop at each write leaves the summaries or the notes, never neither. A summary edited or removed while
//     the call runs is never lost, nor is one the reply leaves out. Undo puts each summary back byte for byte.
//   - Forget. A Forget of the chat or of a note while the call runs saves nothing, and a note she deleted is not written
//     again.
//   - Older never replaces newer, and a note she edited waits for her pick.
//   - Fitting a model changes what the start text shows, never what is stored.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { chatLinesOf, chatOf, factsReply, FILLER, LEARN_TASK, type LearnCall, type LearnRoom, learnRooms, notesShownIn, oldNotesSplitReply, plantLearnStart, plantOldItem, plantOldNotes, OLD_NOTES_TASK, NEWER_WORDS_TASK, plantMemoryOn, SETTLED_TASK, SHORTEN_TASK, startLearnModel, SUMMARIES_TASK, summariesFactsReply, summaryShownIn, writeLearnModelSettings } from "./smoke-learn-model.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";
import { benchRoom, type BenchRoom, blockOf, moveReply, plantRoom, type RoomSize, scoreMove } from "./memory-bench/move-rooms.mjs";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "summaries-to-notes-"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const cwd = path.join(tempHome, "cwd");
for (const dir of [appDir, agentDir, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXETA_HOME: repoRoot, LOG_LEVEL: "silent", EXXPERTS_TEST_PATIENCE_WAIT_MS: "5" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const failures: string[] = [];
// ONLY=<words> runs the rows whose name holds them; several, apart by "|", run each row that holds one.
// A run under ONLY that held no row fails, and one that held some says it was not the whole smoke.
const only = process.env.ONLY?.split("|");
let rowsRun = 0;
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	if (only && !only.some((words) => name.includes(words))) return;
	rowsRun += 1;
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
		failures.push(name);
		// A failed row leaves the stand-in as every row starts with it: no call of the next one waits on its hold.
		model.letHeldGo();
		reset();
	}
}
const waitUntil = waitEvery(10, 60_000);

const CHAT = { provider: "openai-compatible", model: "room-model" } as const;
const MEMORY_MODEL = "memory-model";
/** A model with a 32K window, and the reply the stand-in lets it have. */
const SMALL_MODEL = "small-model";
const SMALL_WINDOW = 32_768;
const SMALL_REPLY = 16_384;
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }, { id: MEMORY_MODEL, contextWindow: 128_000 }, { id: SMALL_MODEL, contextWindow: SMALL_WINDOW }], memoryModel: MEMORY_MODEL });

const kit = await learnRooms({ root, cwd, chat: CHAT, model });
const convert = await import("../src/memory-summaries-to-notes.js");
const { undoMemorySave } = await import("../src/memory-undo.js");
const { stopLearn } = await import("../src/memory-learn.js");
const { buildRoomMemoryHistoryPage } = await import("../src/memory-api.js");
const { noteRowMeta, UPGRADE_DONE_LINE, UPGRADE_LEFT_OUT_LINE, UPGRADE_RUNNING_LINE } = await import("../../web-ui/src/memory-surface-copy.js");
const { readChangeSaves } = await import("../src/memory-changes.js");
const { createPersistentAgentInstance } = await import("../src/persistent-agent-store.js");
const { newRoomGoal } = await import("../src/open-items.js");
const { readHeldChanges, setMemoryApplyCutForTests } = await import("../src/memory-apply.js");
const { recentContextSessions } = await import("../src/absorb-consolidation.js");
const { entryBaseId, localDay, parseMemoryDocument, renderMemoryDocument } = await import("../src/memory-entries.js");
const { CHAT_LEARN_RULES, LEARN_INSTRUCTIONS_TOKENS, LEARN_RULES, learnPrompt, NOTE_LIMIT_CHARS, SUMMARY_AGAIN_LINE, SUMMARY_LEFT_OUT_LINE, SUMMARY_ORDER_LINE } = await import("../src/memory-learn-prompt.js");
const { readArchive } = await import("../src/memory-entries-store.js");
const { deleteNotesAskedInChat } = await import("../src/forget-note.js");
const { forgottenRowKey } = await import("../src/persistent-room-tool-policy.js");
const { loadMemoryDocument, memoryBudgetState } = await import("../src/memory-entries-store.js");
const { MEMORY_BUDGET_MAX_TOKENS, MEMORY_BUDGET_MIN_TOKENS, writePersistentRoomMaintenanceSettings } = await import("../src/persistent-room-maintenance-settings.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { runStartupResumes } = await import("../src/memory-resume.js");
const { runMemoryUpdate, runMemoryUpdatePass } = await import("../src/memory-update-pass.js");
const { openConversation } = await import("../src/room-change-line.js");
const boot = await import("../src/persistent-agent-boot.js");
const { MORE_NOTES_LINE } = await import("../src/notes-in-view.js");
const { collectRoomDocuments, loadRoomCorpus } = await import("../src/memory-search-sources.js");
const { learnedLineText } = await import("../src/thread-items-by-id.js");
const { search } = await import("../src/memory-search-index.js");
const { MEMORY_RECALL_REASON_WORDS } = await import("../src/persistent-room-memory-recall-tool.js");
const { estimateTokens } = await import("../src/token-estimate.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
// Her Memory pane's routes, for her own notes.
await import("../src/room-settings-routes.js");
// Forget, as the desktop asks it.
await import("../src/room-thread-routes.js");
// As the server loads them: Memorize's and Review's routes register their start-up continue, which a start must skip.
await import("../src/room-fold-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

async function send(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object): Promise<{ status: number; body: any }> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}

// --- rooms with summaries ------------------------------------------------------------------

const summary = (n: number, facts: string[], date = `2026-0${(n % 8) + 1}-10`) => [
	`### RC-${String(n).padStart(4, "0")} | ${date} | Summary ${n}`,
	`<!-- rc_metadata: checkpoint_id=cp_${n}; session_id=s_${n}; conversation_id=gone_${n}; density=normal; model=x/y -->`,
	"**Session arc:** We went through the list.",
	"",
	"**Body:**",
	...facts.map((fact) => `- FACT ${fact}.`),
	"",
	"**Parked:** None",
].join("\n");

/** About 3,000 tokens of a summary. */
const LONG = Array.from({ length: 260 }, (_, i) => `the shelf ${i} holds ${i * 7} boxes of paper`);
/** A summary too long to share a call with another: its facts, and one long bullet the stand-in writes no note of. */
const alone = (n: number, facts: string[]) => summary(n, facts).replace("\n\n**Parked:**", `\n- ${[...LONG, ...LONG].join("; ")}.\n\n**Parked:**`);

const memoryFile = (agentId: string) => path.join(root, agentId, "L1b", "current.md");
function plant(agentId: string, blocks: string[], file = memoryFile(agentId)): void {
	const before = fs.readFileSync(file, "utf-8");
	const at = before.search(/^## Recent Context\s*$/m);
	assert(at >= 0, "the memory file has Recent Context");
	const head = before.slice(0, at);
	const rest = before.slice(at).replace(/^## Recent Context\s*$/m, "");
	const next = rest.search(/^## /m);
	fs.writeFileSync(file, `${head}## Recent Context\n\n${blocks.join("\n\n")}\n${next >= 0 ? `\n${rest.slice(next)}` : ""}`);
}
const waitingOf = (agentId: string) => recentContextSessions(loadMemoryDocument(agentId, { migrate: "in-memory" }).doc.recentContext);
const room = (label: string, blocks = [summary(1, ["the courier is Hermes"]), summary(2, ["the budget is 4200 euros"])], options = {}): LearnRoom => {
	const made = kit.makeRoom(label, options);
	plant(made.agentId, blocks);
	return made;
};
/** An invented room of move-rooms.mts: its old notes (hers with a record of her edit) and its summaries. */
const benchIn = (label: string, size: RoomSize): { made: LearnRoom; bench: BenchRoom } => {
	const bench = benchRoom(size);
	const made = kit.makeRoom(label);
	const editsDir = path.join(made.dir, "events", "memory-edit");
	fs.mkdirSync(editsDir, { recursive: true });
	let n = 0;
	fs.writeFileSync(memoryFile(made.agentId), plantRoom(fs.readFileSync(memoryFile(made.agentId), "utf-8"), bench, (entryId, by, learned) => {
		const memoryEditId = `edit_${learned.replace(/-/g, "")}T100000Z_${String(n++).padStart(6, "0")}`;
		fs.writeFileSync(path.join(editsDir, `${memoryEditId}.json`), JSON.stringify({ schemaVersion: 1, operation: "memory_edit", kind: "user_edit", agentId: made.agentId, memoryEditId, approvedAt: `${learned}T10:00:00.000Z`, entryId, entryOperation: by === "typed" ? "add" : by === "edited" ? "edit" : "pin" }));
	}));
	return { made, bench };
};
/** The notes of a bench room as score-notes reads them. */
const benchNotes = (made: LearnRoom) => kit.notesOf(made.agentId).map((entry) => ({ text: entry.text.replace(/^\s*[-*]\s+/, "").replace(/\s+/g, " ").trim(), open: entry.kind === "item" && entry.status !== "done", item: entry.kind === "item" }));
/** Every word a room keeps of its summaries: its live notes and its Archived notes. */
const keptText = (made: LearnRoom) => `${kit.noteTexts(made.agentId)}\n${readArchive(made.agentId).map((entry) => entry.text).join("\n")}`;
/** The bench room's live notes and its Archived notes, each as a fact: where nothing of a summary may be lost from. */
const keptNotes = (made: LearnRoom) => [...benchNotes(made), ...readArchive(made.agentId).map((entry) => ({ text: entry.text.replace(/^\s*[-*]\s+/, "").replace(/\s+/g, " ").trim(), open: false, item: false }))];
/** The bench room's notes a move wrote or rewrote: every note but an old one still in its own words. */
const movedNotes = (made: LearnRoom, bench: BenchRoom) => benchNotes(made).filter((note) => !bench.oldNotes.some((old) => old.text === note.text));
/** Words as a call's lines are matched: case, marks and spaces aside. */
const plainWords = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The places in the bench room of the summaries a call reads, by the words of each one's first line; none for an old notes' call. */
const benchesIn = (bench: BenchRoom, prompt: string): number[] => {
	if (!prompt.includes(SUMMARIES_TASK)) return [];
	const shown = plainWords(summaryShownIn(prompt));
	return bench.summaries.flatMap((each, at) => (shown.includes(plainWords(each.body[0]).split(" ").slice(0, 8).join(" ")) ? [at] : []));
};
/** Whether a call reads the bench room's summary at `at`. */
const benchHas = (bench: BenchRoom, prompt: string, at: number) => benchesIn(bench, prompt).includes(at);
/** The id of the note a call shows with `words` in it. */
const indexedId = (prompt: string, words: string): string | undefined => prompt.slice(0, prompt.indexOf("## The chat")).split("\n").find((line) => line.includes(words))?.match(/^- \[(m-\d+)/)?.[1];
/**
 * What every move of a bench room holds to: every summary taken, no note it writes over 300 characters (so none is a
 * summary filed whole), every planted fact in a note, no number nobody said, and her typed, edited and pinned notes word
 * for word.
 */
function benchHolds(made: LearnRoom, bench: BenchRoom, label: string): void {
	assert(waitingOf(made.agentId).length === 0, `${label}: every summary left memory, got ${waitingOf(made.agentId).length} waiting`);
	const long = movedNotes(made, bench).filter((note) => note.text.length > 300);
	assert(long.length === 0, `${label}: no note the move writes is over 300 characters, got ${long.map((note) => note.text.length).join(", ")}`);
	// Nothing is lost: a planted fact is in a live note or in Archived notes, where Bring back finds it.
	assert(scoreMove(bench, keptNotes(made)).lost.length === 0, `${label}: every planted fact is in a note or in Archived notes, lost ${scoreMove(bench, keptNotes(made)).lost.join(", ")}`);
	const score = scoreMove(bench, benchNotes(made));
	assert(score.madeUp.length === 0, `${label}: no number nobody said, got ${score.madeUp.join("; ")}`);
	const texts = benchNotes(made).map((note) => note.text);
	const hers = bench.oldNotes.filter((note) => note.by !== "memorize" && !texts.includes(note.text));
	assert(hers.length === 0, `${label}: her typed, edited and pinned notes stay word for word, got changed ${hers.map((note) => note.text.slice(0, 40)).join(" | ")}`);
}
/** The summaries' calls of a bench room, by the place of the summary each shows. */
const callsAt = (bench: BenchRoom, calls: readonly LearnCall[]) => calls.map((call) => benchesIn(bench, call.prompt));
/** The summaries read in the same calls as the bench room's summary at `at`: its batch, as the first and the last place. */
const batchOf = (bench: BenchRoom, calls: readonly LearnCall[], at: number) => {
	const with_ = callsAt(bench, calls).filter((each) => each.includes(at)).flat();
	return { first: Math.min(...with_), last: Math.max(...with_) };
};

const summariesCalls = () => model.learnCalls.filter((call) => call.prompt.includes(SUMMARIES_TASK));
/** The move's calls of either kind: its summaries, or the old notes it rewrites. */
const moveCalls = () => model.learnCalls.filter((call) => call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(OLD_NOTES_TASK));
/** Old notes planted in the room's memory file; their ids, in order. */
const plantOld = (agentId: string, texts: string[], file = memoryFile(agentId)): string[] => plantOldNotes(file, texts);
/**
 * An open item as one made after the update's start: the update has already made the room's open items notes, and its
 * record says so, as when she adds one between two of its answers. Its id.
 */
function itemAfterStart(made: LearnRoom, text: string): string {
	const id = plantOldItem(memoryFile(made.agentId), text);
	updateStarted(made);
	return id;
}
/** The update's record as it stands once it has made the room's open items notes: an item made after this stays one. */
function updateStarted(made: LearnRoom): void {
	const record = path.join(createPersistentAgentInstance(made.agentId).runtimeDir(), "summaries-to-notes.json");
	fs.mkdirSync(path.dirname(record), { recursive: true });
	if (!fs.existsSync(record)) fs.writeFileSync(record, JSON.stringify({ schemaVersion: 2, moveId: "move_items_done", summaries: {}, oldDone: [], itemsAsNotes: true }));
}
/**
 * A note as the release before left one she added or edited by hand: nothing in it says whose it is, only her record
 * of the add or the edit does. An added note names no summary; an edited one keeps the summary it came from. Its id.
 */
function plantHersBefore(made: LearnRoom, text: string, by: "add" | "edit"): string {
	const [id] = plantOld(made.agentId, [text]);
	const file = memoryFile(made.agentId);
	if (by === "add") fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(new RegExp(`(<!-- e: id=${id} [^\n]*?) from=RC-0001`), "$1"));
	const editsDir = path.join(made.dir, "events", "memory-edit");
	fs.mkdirSync(editsDir, { recursive: true });
	const memoryEditId = `edit_20261001T100000Z_${id.replace(/\D/g, "").padStart(6, "0")}`;
	fs.writeFileSync(path.join(editsDir, `${memoryEditId}.json`), JSON.stringify({ schemaVersion: 1, operation: "memory_edit", kind: "user_edit", agentId: made.agentId, memoryEditId, approvedAt: "2026-10-01T10:00:00.000Z", entryId: id, entryOperation: by }));
	return id;
}
/** A day as the memory file writes saved days: the UTC day (memory-entries-store.ts isoDay). */
const utcDay = (at = Date.now()) => new Date(at).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;
/** Notes Memorize folded in today, after the room's learning started: never old. */
const plantToday = (agentId: string, texts: string[]): string[] => plantOldNotes(memoryFile(agentId), texts, utcDay());
/** An entry's saved day set to `day` in the memory file, nothing else of it changed: one she saved through the Memory tab, dated as the row needs. */
function savedOn(agentId: string, id: string, day: string): void {
	const file = memoryFile(agentId);
	fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(new RegExp(`(<!-- e: id=${id} [^\n]*?saved=)\\d{4}-\\d{2}-\\d{2}`), `$1${day}`));
	assert(kit.notesOf(agentId).find((entry) => entry.id === id)?.saved === day, `${id} is saved on ${day}`);
}
/** The room's update as done at `doneAt` for its open conversation, the start of its learning from then on. */
function updateDoneAt(made: LearnRoom, doneAt: string): string {
	const file = path.join(made.dir, "runtime", "memory-update.json");
	fs.writeFileSync(file, `${JSON.stringify({ schemaVersion: 1, learnsFrom: null, chat: made.threadId, doneAt })}\n`);
	return file;
}
/** Her entry added through the Memory tab; its id. */
async function addedByHer(agentId: string, kind: "item" | "fact", text: string, topic = ""): Promise<string> {
	const added = await send("POST", `/api/persistent-agents/${agentId}/memory/entries`, { kind, topic, text });
	assert(added.status === 200 && typeof added.body?.entry?.id === "string", `her ${kind} saves, got ${added.status} ${JSON.stringify(added.body)}`);
	return added.body.entry.id;
}
/**
 * `run` in a zone ahead of UTC with the clock at noon UTC today and going on from there: the local day is then the day
 * after the UTC day. The zone and the clock are put back after.
 */
async function aheadOfUtc(run: () => Promise<void>): Promise<void> {
	await inZone("Pacific/Kiritimati", "12:00", async () => {
		assert(localDay(new Date()) > utcDay(), `the local day is after the UTC day, got ${localDay(new Date())} and ${utcDay()}`);
		await run();
	});
}
/** `run` in a zone behind UTC with the clock at 03:00 UTC today and going on: the local day is then the day before the UTC day. */
async function behindUtc(run: () => Promise<void>): Promise<void> {
	await inZone("Pacific/Pago_Pago", "03:00", async () => {
		assert(localDay(new Date()) < utcDay(), `the local day is before the UTC day, got ${localDay(new Date())} and ${utcDay()}`);
		await run();
	});
}
/** `run` in `zone` with the clock at `time` UTC today and going on from there; the zone and the clock are put back after. */
async function inZone(zoneName: string, time: string, run: () => Promise<void>): Promise<void> {
	const RealDate = Date;
	const zone = process.env.TZ;
	const shift = RealDate.parse(`${utcDay()}T${time}:00.000Z`) - RealDate.now();
	process.env.TZ = zoneName;
	globalThis.Date = class extends RealDate {
		constructor(...args: any[]) {
			super(...((args.length ? args : [RealDate.now() + shift]) as [number]));
		}
		static now() {
			return RealDate.now() + shift;
		}
	} as DateConstructor;
	try {
		await run();
	} finally {
		globalThis.Date = RealDate;
		if (zone === undefined) delete process.env.TZ;
		else process.env.TZ = zone;
	}
}
/** Her message in the chat before the update, and the old open item of three jobs it speaks of. */
const OLD_ASK = "Keep the chairs on my list, Ilse still has to choose the colour.";
const THREE_JOBS = "- Order the new chairs for the office; ask Ilse which colour; book the van for Friday.";
/** Her long message in the second part of a chat from before two parts long. */
const SECOND_PART = "Ilse chose blue for the chairs.";
/** Her ask after the update for an item of her own. */
const NEW_ASK = "Please put calling the bank about the loan on my list.";
/**
 * The learn of the chat from before as the real model gave it: the old item of three jobs changed to its first job, and
 * the other two added as open items of their own, on her words from before. Her ask since gives her item.
 */
function splitItemReply(call: LearnCall): string | null {
	const chat = chatLinesOf(call.prompt);
	const ops: object[] = [];
	const before = chat.find((line) => line.who === "person" && line.text.includes(OLD_ASK));
	const item = notesShownIn(call.prompt).find((note) => note.text.includes("new chairs"));
	if (before && item) ops.push({ op: "change", id: item.id, text: "Order the new chairs for the office.", sources: [before.ref] }, { op: "add", topic: "Active Items", text: "Ask Ilse which colour the chairs are.", sources: [before.ref] }, { op: "add", topic: "Active Items", text: "Book the van for Friday.", sources: [before.ref] });
	const since = chat.find((line) => line.who === "person" && line.text.includes(NEW_ASK));
	if (since) ops.push({ op: "add", topic: "Active Items", text: "Call the bank about the loan.", sources: [since.ref] });
	// The second part of a long chat from before changes what the first part split off, or adds to it where not shown.
	const later = chat.find((line) => line.who === "person" && line.text.includes(SECOND_PART));
	const split = notesShownIn(call.prompt).find((note) => note.text.includes("Ask Ilse which colour"));
	if (later) ops.push(split ? { op: "change", id: split.id, text: "Ask Ilse which colour the chairs are: she chose blue.", sources: [later.ref] } : { op: "add", topic: "Active Items", text: "Order the chairs in blue.", sources: [later.ref] });
	return ops.length > 0 ? `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\`` : null;
}
/**
 * A room as the release before left it: two open items, one of three jobs, and an open chat of nine days ago where she
 * spoke of them. The update then runs for it, and she sends `first`, her first message since. `long`: the chat from before
 * is two parts long, her ask in the first and a long message of hers about the office in the second.
 */
async function updatedWithChatBefore(label: string, first = "Good morning.", long = false): Promise<LearnRoom> {
	const made = room(label, []);
	for (const name of ["memory-switch.json", "one-chat.json", "memory-update.json"]) fs.rmSync(path.join(made.dir, "runtime", name), { force: true });
	plantOldItem(memoryFile(made.agentId), THREE_JOBS);
	plantOldItem(memoryFile(made.agentId), "- Renew the parking permit.");
	const at = Date.now() - 9 * DAY_MS;
	kit.said(made, OLD_ASK, 0, at);
	kit.answered(made, `Both stay on your list. ${long ? FILLER.repeat(500) : ""}`.trim(), "stop", at + 1000);
	if (long) {
		kit.said(made, SECOND_PART, 500, at + 2000);
		kit.answered(made, "Noted.", "stop", at + 3000);
	}
	assert(await runMemoryUpdate(made.agentId) === "done", "the update runs");
	kit.said(made, first);
	kit.answered(made, "Noted.");
	const reply = model.replyFor;
	model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(OLD_NOTES_TASK) ? reply(call) : splitItemReply(call) ?? reply(call));
	return made;
}
/** The learn of the chat from before, at the end of her first turn since the update; its calls. */
const learnFromBefore = async (made: LearnRoom): Promise<LearnCall[]> => {
	const calls = await kit.learnNow(made, "mark");
	assert(calls.length === 1 && calls[0].prompt.includes(OLD_ASK), `one call reads the chat from before, got ${calls.length}`);
	return calls;
};
const openItems = (made: LearnRoom) => kit.notesOf(made.agentId).filter((entry) => entry.kind === "item" && entry.status !== "done");
/** Every word the learn of the chat from before gave is in a note, none of them an open item. */
function splitWordsAreNotes(made: LearnRoom): void {
	const notes = kit.notesOf(made.agentId);
	for (const words of ["Order the new chairs", "Ask Ilse which colour", "Book the van for Friday", "Renew the parking permit"]) {
		const holding = notes.filter((entry) => entry.text.toLowerCase().includes(words.toLowerCase()));
		assert(holding.length > 0 && holding.every((entry) => entry.kind !== "item"), `"${words}" is a note and no open item, got ${JSON.stringify(holding.length > 0 ? holding : notes)}`);
	}
}
/** An open item as a learn of the chat from before saved it on `saved`, its words from `learned`; its id. */
function plantLearnedItem(made: LearnRoom, text: string, saved: string, learned: string): string {
	const id = plantOldItem(memoryFile(made.agentId), text);
	const file = memoryFile(made.agentId);
	fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(new RegExp(`(<!-- e: id=${id} [^\n]*?)saved=2026-09-15 from=RC-0001`), `$1saved=${saved} from=chat-learn_test_${id.replace(/\D/g, "")} learned=${learned}`));
	const planted = kit.notesOf(made.agentId).find((entry) => entry.id === id);
	assert(planted?.saved === saved && planted.learned === learned && planted.from?.startsWith("chat-learn_"), `the item is planted as a learn saved it, got ${JSON.stringify(planted)}`);
	return id;
}
/** The summaries her Memory tab shows. */
const shownIn = async (agentId: string): Promise<string[]> => ((await send("GET", `/api/persistent-agents/${agentId}/memory/entries`)).body.summaries ?? []).map((each: { text: string }) => each.text);
/** The answer to a message of hers ended. */
async function answered(made: LearnRoom, on: { provider: string; model: string } = CHAT): Promise<LearnCall[]> {
	const since = summariesCalls().length;
	convert.convertSummariesAfterAnswer(made.agentId, made.threadId, on);
	await convert.summariesSettledForTests();
	return summariesCalls().slice(since);
}
const conversions = (made: LearnRoom) => readChangeSaves(createPersistentAgentInstance(made.agentId)).filter((save) => save.kind === "chat-learn" && save.record?.trigger === "summaries");
/** The saves of the move that hold summaries' notes: not the save that makes the room's open items notes, nor a rewrite of old notes. */
const summarySaves = (made: LearnRoom) => conversions(made).filter((save) => Array.isArray(save.record?.run?.keys));
/** An open item's steps named settled, each with the line that holds `quote` and the quote itself (SUMMARY_SETTLED_LINE). */
const settledBy = (prompt: string, quote: string, ...steps: string[]) => {
	const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
	const source = chatLinesOf(prompt).find((line) => plain(line.text).includes(plain(quote)))?.ref ?? "M0";
	return steps.map((step) => ({ step, source, quote }));
};
/** A move's calls but those that ask a left-out line again: an alone summary's long line, which no note takes, is asked again. */
const firstAsks = (calls: readonly LearnCall[]) => calls.filter((call) => !call.prompt.includes(SUMMARY_AGAIN_LINE));
/** Whether a save of the move keeps `words` as a note's words before it: History shows them, and Undo takes them back. */
const inHistory = (made: LearnRoom, words: string | readonly string[], id?: string) => conversions(made).some((save) => (save.changes ?? []).some((row) => row.what === "note" && (!id || row.id === id) && [words].flat().every((each) => !!row.before?.entry.text.includes(each))));
/** The notes as they stand, for a run that must save none. */
const notesNow = (made: LearnRoom) => kit.noteTexts(made.agentId);
/** The learned lines in the room's open conversation, the update's line while it runs included. */
const allLines = (made: LearnRoom) => ((openConversation(made.agentId)?.items ?? []) as Array<any>).filter((item) => item.roomChange?.kind === "learned");
/** The learned lines that say something is done: the update's line once it ended, and learns' lines. */
const lines = (made: LearnRoom) => allLines(made).filter((item) => item.roomChange.upgrade !== "running");

/** A model that obeys: one note per FACT of each summary. */
const reset = () => {
	model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt) : "```json\n{\"ops\": []}\n```");
	model.finishFor = () => "stop";
	model.refuseWith = null;
	model.refuseIf = () => false;
	model.holdIf = () => false;
};
reset();

// --- a real server on a folder ---------------------------------------------------------------

/** The memory work a folder's servers billed: her own answers are another kind. */
function upkeepRows(home: string): number {
	const file = path.join(home, ".exxperts", "app", "usage.jsonl");
	if (!fs.existsSync(file)) return 0;
	return fs.readFileSync(file, "utf-8").split("\n").filter((line) => line && JSON.parse(line).kind === "upkeep").length;
}

type ServedRoom = { agentId: string; conversationId: string; file: string };
type Served = Awaited<ReturnType<typeof serve>>;
async function serve(home: string, shared = false) {
	const served = { agentDir: path.join(home, ".exxperts", "agent"), appDir: path.join(home, ".exxperts", "app") };
	const servedRoot = path.join(served.appDir, "personalized-agents");
	writeLearnModelSettings({ ...served, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
	const port = await freePort();
	const base = `http://127.0.0.1:${port}`;
	const server = startSmokeServer({ env: { ...process.env, ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, PORT: String(port), EXXPERTS_CODING_AGENT_DIR: served.agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: servedRoot, EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000" } }, { shared });
	try {
		await waitForServer(server, base, 30_000);
	} catch (error) {
		await stopSmokeServer(server);
		throw error;
	}
	const api = async (pathname: string, init: AuthedFetchInit = {}) => {
		const answer = await authedFetch(`${base}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
		const text = await answer.text();
		return { status: answer.status, body: text ? JSON.parse(text) : null };
	};
	const create = async (name: string): Promise<ServedRoom> => {
		const made = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
		const agentId = String(made.body.agent.id);
		const conversationId = `served_${agentId}`;
		const opened = await api(`/api/persistent-agents/${agentId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) });
		assert(opened.status === 200, `the conversation opens, got ${opened.status}`);
		plantLearnStart(path.join(servedRoot, agentId), null);
		plantMemoryOn(path.join(servedRoot, agentId), kit.switchedOn());
		return { agentId, conversationId, file: path.join(servedRoot, agentId, "L1b", "current.md") };
	};
	const WebSocketImpl: any = (await import("ws")).default;
	const connect = async (to: ServedRoom) => {
		const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${to.agentId}&conversationId=${to.conversationId}&modelProvider=${CHAT.provider}&model=${CHAT.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		const frames: any[] = [];
		socket.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch {} });
		await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the room is ready");
		return { socket, frames };
	};
	const ask = async ({ socket, frames }: Awaited<ReturnType<typeof connect>>, text: string) => {
		const from = frames.length;
		socket.send(JSON.stringify({ type: "prompt", text }));
		await waitUntil(() => frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), `the answer to "${text}"`);
	};
	return { api, create, connect, ask, stop: () => stopSmokeServer(server) };
}

// --- the rows --------------------------------------------------------------------------------

try {
	await row("an answer of hers turns the summaries into notes, read together in one call and saved in one save, to the model that answered, with one line", async () => {
		const made = room("Once");
		const shown = await shownIn(made.agentId);
		assert(shown.length === 2 && shown.join("\n").includes("Hermes") && !/rc_metadata|Session arc/.test(shown.join("\n")), `the Memory tab shows both in plain words, got ${JSON.stringify(shown)}`);
		const calls = await answered(made);
		const read = summaryShownIn(calls[0]?.prompt ?? "");
		assert(calls.length === 1 && read.includes("Hermes") && read.includes("4200") && read.indexOf("Hermes") < read.indexOf("4200"), `one call reads both, oldest first, got ${calls.length}`);
		assert(calls.every((call) => call.model === CHAT.model), `the calls go to the model that answered, never ${MEMORY_MODEL}, got ${calls.map((call) => call.model).join(", ")}`);
		// The upgrade reads with the learn's lines its measures rest on, not the chat learn's own.
		assert(calls.every((call) => call.prompt.includes(LEARN_RULES) && !call.prompt.includes(CHAT_LEARN_RULES)), "the call carries the upgrade's learn lines");
		assert(waitingOf(made.agentId).length === 0 && (await shownIn(made.agentId)).length === 0, "the summaries left memory");
		assert(kit.noteTexts(made.agentId).includes("the courier is Hermes") && kit.noteTexts(made.agentId).includes("4200"), "their facts are notes");
		assert(conversions(made).length === 1, "one save takes both");
		assert(lines(made).length === 1 && lines(made)[0].roomChange.summaries === 2, `one line naming two summaries, got ${JSON.stringify(lines(made))}`);
		assert((await answered(made)).length === 0 && lines(made).length === 1, "the next answer does nothing more");
	});

	await row("on the 20 summary room a reply with one note that rests on nothing loses only that note: no summary is filed whole, no note the move writes is over 300 characters, and every planted fact is in a note", async () => {
		const { made, bench } = benchIn("Twenty", 20);
		// One note that no summary holds, beside an honest note for every bullet of every summary.
		const nameless = { op: "add", topic: "Facts", text: "The courier is Hermes.", sources: ["M99"], quote: "the courier is hermes" };
		model.replyFor = (call) => {
			if (call.prompt.includes(OLD_NOTES_TASK)) return "```json\n{\"ops\": []}\n```";
			if (!call.prompt.includes("## The summaries")) return moveReply(call.prompt, (op, at) => (at === 0 ? [op, nameless as any] : op));
			const ops = call.prompt.slice(call.prompt.indexOf("## The summaries")).split(/\n(?=\[M\d+ · )/).flatMap((block) => {
				const ref = /\[(M\d+) · /.exec(block)?.[1];
				return ref ? [...block.matchAll(/^\s*- (.+)$/gm)].map((bullet) => ({ op: "add", topic: "Harbour Café", text: bullet[1].slice(0, 290), sources: [ref] })) : [];
			});
			return `\`\`\`json\n${JSON.stringify({ ops: [nameless, ...ops] })}\n\`\`\``;
		};
		await answered(made);
		await answered(made);
		reset();
		assert(waitingOf(made.agentId).length === 0, `every summary left memory, got ${waitingOf(made.agentId).length} waiting`);
		const long = movedNotes(made, bench).filter((note) => note.text.length > 300);
		assert(long.length === 0, `no note the move writes is over 300 characters, got ${long.length}: ${long.map((note) => note.text.length).join(", ")}`);
		const score = scoreMove(bench, benchNotes(made));
		assert(score.lost.length === 0, `every planted fact is in a note, lost ${score.lost.join(", ")}`);
	});

	await row("on the 20 summary room the honest replies today's check refused are taken as written: a thousand written out, a currency code beside a name, a capital and a possessive", async () => {
		const { made, bench } = benchIn("Honest", 20);
		const honest = new Map([
			["Nina Vogel owns", "Nina Vogel owns Harbour Café and signs every order above EUR 5000."],
			["Leaseco charges", "Leaseco CHF 600 a month for the espresso machine in the Zurich pop-up."],
			["We chose Lindner", "Lindner's menu boards cost 8,200 euros for all four branches."],
			["Mateo Silva runs", "Mateo Silva runs the Neustadt branch since Aylin Demir moved to the Head Office."],
		]);
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? "```json\n{\"ops\": []}\n```" : moveReply(call.prompt, (op) => {
			const words = [...honest].find(([start]) => op.text?.startsWith(start))?.[1];
			return words ? { ...op, text: words } : op;
		}));
		await answered(made);
		reset();
		const texts = benchNotes(made).map((note) => note.text);
		assert([...honest.values()].every((words) => texts.includes(words)), `each is a note in the model's words, got ${[...honest.values()].filter((words) => !texts.includes(words)).join(" | ")}`);
		benchHolds(made, bench, "honest replies");
	});

	await row("on the 20 summary room a later summary's fact replaces an earlier summary's note, with the old words in History and none in Archived notes, and no open item stays of a task a later summary shows dropped", async () => {
		const { made, bench } = benchIn("Later", 20);
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? "```json\n{\"ops\": []}\n```" : moveReply(call.prompt, (op) =>
			// Read in one call with the earlier summary, the later one's budget is a note of its own: no note holds the earlier one yet.
			// The change says the old note's words with the one figure new: only that replaces the old figure (a change in other words keeps it beside).
			op.text?.startsWith("Nina raised the summer campaign") && indexedId(call.prompt, "summer campaign has a budget") ? { op: "change", id: indexedId(call.prompt, "summer campaign has a budget"), text: "The summer campaign has a budget of 15,000 euros.", sources: op.sources }
			: op.text?.startsWith("The radio spot is dropped") && indexedId(call.prompt, "radio spot") ? { op: "done", id: indexedId(call.prompt, "radio spot"), sources: op.sources }
			: op));
		await answered(made);
		reset();
		const notes = kit.notesOf(made.agentId);
		const budget = notes.find((each) => each.text.includes("15,000"));
		assert(budget && !notes.some((each) => each.text.includes("12,000")) && inHistory(made, "12,000", budget.id) && !keptText(made).includes("12,000"), `the later budget stands, the earlier one is in History beside it and not in Archived notes, got ${keptText(made)} / ${notes.filter((each) => /summer campaign/.test(each.text)).map((each) => each.text).join(" | ")}`);
		const radio = notes.filter((each) => each.kind === "item" && each.text.includes("radio spot"));
		// A summary makes no open item: the radio spot it once left to do is a note, and none is open once it is dropped.
		assert(radio.every((each) => each.status === "done"), `no open radio item, got ${JSON.stringify(radio)}`);
		const score = scoreMove(bench, benchNotes(made));
		assert(score.stale.length === 0 && score.items.length === 0, `no stale value, every item as it should be, got ${score.stale.join(", ")} / ${score.items.join(", ")}`);
		benchHolds(made, bench, "later summary");
	});

	await row("on the 20 summary room a batch whose every reply is no list or cut off pays three calls, two with her first message and one with the next, then goes to Archived notes along its summaries' own lines; one whose reply is empty is asked again once; code writes no note of them, and the rest lands", async () => {
		for (const [way, reply, cut] of [["no list", "I could not do that.", false], ["empty", "```json\n{\"ops\": []}\n```", false], ["cut off", null, true]] as const) {
			const { made, bench } = benchIn(`Fails ${way}`, 20);
			model.finishFor = (call) => (cut && benchHas(bench, call.prompt, 7) ? "length" : "stop");
			// A cut-off reply is cut inside its answer: the block never closes.
			model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? "```json\n{\"ops\": []}\n```" : !benchHas(bench, call.prompt, 7) ? moveReply(call.prompt) : reply ?? moveReply(call.prompt).slice(0, -20));
			const rounds: number[] = [];
			for (let message = 0; message < 3 && (message === 0 || waitingOf(made.agentId).length > 0); message += 1) rounds.push(callsAt(bench, await answered(made)).filter((each) => each.includes(7)).length);
			reset();
			// An empty list is a usable reply that takes nothing: its lines with a value no note says are asked again once.
			// No list or a cut-off reply is asked twice with her first message and once with the next, then left out.
			assert(waitingOf(made.agentId).length === 0 && JSON.stringify(rounds) === JSON.stringify(way === "empty" ? [2] : [2, 1]), `${way}: ${way === "empty" ? "one call and one again" : "two calls with her first message, one with the next"} for its batch, got ${rounds}`);
			const archived = readArchive(made.agentId).map((entry) => entry.text).join("\n");
			const texts = benchNotes(made).map((note) => note.text).join("\n");
			// A bullet a live note says word for word, from another summary, needs no Archived row.
			const missed = bench.summaries[7].body.filter((line) => !line.startsWith("  ") && !archived.includes(line.slice(0, 40)) && !benchNotes(made).some((note) => note.text === line.replace(/^\s*[-*]\s+/, "")));
			assert(missed.length === 0, `${way}: every bullet of it is in Archived notes or said word for word by a note, missed ${missed.join(" | ")}`);
			const written = bench.summaries[7].body.filter((line) => !line.startsWith("  ") && line.length > 40 && texts.includes(line.slice(0, 40)) && !bench.summaries.some((other, at) => at !== 7 && other.body.some((each) => each.startsWith(line.slice(0, 40)))));
			assert(written.length === 0, `${way}: code writes no note of it, got ${written.join(" | ")}`);
			benchHolds(made, bench, way);
		}
	});

	await row("on the 20 summary room a provider failing at the batch of the last summary keeps the batches before it saved, leaves the move owed, and the next answer pays for the rest only, none twice", async () => {
		const { made, bench } = benchIn("Provider fails", 20);
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt) : moveReply(call.prompt));
		model.refuseIf = (call) => benchHas(bench, call.prompt, 19);
		const first = await answered(made);
		reset();
		assert(callsAt(bench, first).some((each) => each.includes(19)), `the refused call went out, got calls for ${JSON.stringify(callsAt(bench, first))}`);
		const { first: from } = batchOf(bench, first, 19);
		assert(from > 0 && conversions(made).length > 0 && waitingOf(made.agentId).length === 20 - from && lines(made).length === 0, `the batches before it saved, the move owed, got ${conversions(made).length} saves and ${waitingOf(made.agentId).length} waiting of ${20 - from}`);
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt) : moveReply(call.prompt));
		const second = await answered(made);
		reset();
		assert(callsAt(bench, second).every((each) => each.every((at) => at >= from)), `the next answer calls for none saved, got ${JSON.stringify(callsAt(bench, second))}`);
		assert(lines(made).length === 1, "and the move's one line comes");
		benchHolds(made, bench, "provider fails");
	});

	await row("on the 20 summary room a stop between a reply and its save, or during a save, loses nothing and calls again for none of the summaries saved before", async () => {
		for (const during of [false, true]) {
			const { made, bench } = benchIn(`Stop ${during ? "during" : "before"} a save`, 20);
			const real = fs.renameSync;
			let dead = false;
			fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
				if (dead && String(to).includes(made.agentId)) throw new Error("the process is gone");
				return real(from, to);
			}) as typeof fs.renameSync;
			syncBuiltinESMExports();
			model.replyFor = (call) => {
				if (benchHas(bench, call.prompt, 7)) {
					if (during) setMemoryApplyCutForTests("after-memory");
					else dead = true;
				}
				return call.prompt.includes(OLD_NOTES_TASK) ? "```json\n{\"ops\": []}\n```" : moveReply(call.prompt);
			};
			let cut: LearnCall[] = [];
			try {
				cut = await answered(made);
			} finally {
				fs.renameSync = real;
				syncBuiltinESMExports();
				setMemoryApplyCutForTests(null);
			}
			const saved = waitingOf(made.agentId).length;
			const batch = batchOf(bench, cut, 7);
			// Cut during its save, the batch's memory is written: it is saved. Cut before, it waits.
			assert(saved === 20 - (during ? batch.last + 1 : batch.first), `the saves before the stop stand, got ${saved} waiting`);
			model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? "```json\n{\"ops\": []}\n```" : moveReply(call.prompt));
			const again = await answered(made);
			reset();
			assert(callsAt(bench, again).every((each) => each.every((at) => at >= (during ? batch.last + 1 : batch.first))), `the next answer calls for none saved before, got ${JSON.stringify(callsAt(bench, again))}`);
			benchHolds(made, bench, during ? "stop during a save" : "stop before a save");
		}
	});

	await row("on the 20 summary room two answers at once move the room once: the same calls and the same notes as one answer", async () => {
		const one = benchIn("Once alone", 20);
		const two = benchIn("Twice at once", 20);
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? "```json\n{\"ops\": []}\n```" : moveReply(call.prompt));
		const alone = (await answered(one.made)).length;
		const since = summariesCalls().length;
		convert.convertSummariesAfterAnswer(two.made.agentId, two.made.threadId, CHAT);
		convert.convertSummariesAfterAnswer(two.made.agentId, two.made.threadId, CHAT);
		await convert.summariesSettledForTests();
		reset();
		const both = summariesCalls().length - since;
		assert(both === alone && JSON.stringify(benchNotes(two.made).map((note) => note.text).sort()) === JSON.stringify(benchNotes(one.made).map((note) => note.text).sort()), `the same calls and notes, got ${both} calls against ${alone}`);
		assert(lines(two.made).length === 1, "and one line");
		benchHolds(two.made, two.bench, "two answers at once");
	});

	await row("on the 20 summary room Undo after the batches before the last summary or after all puts every summary back byte for byte and every old note as it was, and the room is not moved again", async () => {
		for (const all of [false, true]) {
			const { made, bench } = benchIn(`Undo ${all ? "all" : "seven"}`, 20);
			const before = waitingOf(made.agentId).map((each) => each.text);
			// A new room's placeholder paragraph is no note (memory-changes.ts leaves it out of every change) and goes once notes
			// land; its starter item has no id or kind until a first save gives it them. Both are compared by their words only.
			const notes = () => kit.notesOf(made.agentId).filter((note) => !note.text.startsWith("Durable understanding is still forming")).map((note) => (/Get to know .+: current projects/.test(note.text) ? note.text : note));
			const notesBefore = JSON.stringify(notes());
			model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt) : moveReply(call.prompt));
			if (!all) model.refuseIf = (call) => benchHas(bench, call.prompt, 19);
			const read = await answered(made);
			reset();
			assert(conversions(made).length >= 1 && waitingOf(made.agentId).length === (all ? 0 : 20 - batchOf(bench, read, 19).first), `the saves stand, got ${conversions(made).length}`);
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made).at(-1)!.saveId));
			assert(JSON.stringify(waitingOf(made.agentId).map((each) => each.text)) === JSON.stringify(before), "every summary is back byte for byte, in its place");
			assert(JSON.stringify(notes()) === notesBefore, `${all ? "all" : "before the last summary"}: every note is as it was before the move`);
			const calls = moveCalls().length;
			await answered(made);
			assert(moveCalls().length === calls, "and no later answer moves the room again");
		}
	});

	await row("on the 20 summary room a summary changed by hand while its call runs waits with her words, the other 19 land, its batch too, and the next answer takes it", async () => {
		const { made, bench } = benchIn("Changed by hand", 20);
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? "```json\n{\"ops\": []}\n```" : moveReply(call.prompt));
		model.holdIf = (call) => benchHas(bench, call.prompt, 7);
		convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
		await waitUntil(() => model.held.length === 1, "the call for that summary goes out");
		const file = memoryFile(made.agentId);
		const was = waitingOf(made.agentId).find((each) => each.text.includes(`| ${bench.summaries[7].date} |`))!.text;
		const now = was.replace(/\n- /, "\n- Edited by hand: the delivery van is blue. ");
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(was, now));
		model.letHeldGo();
		await convert.summariesSettledForTests();
		const left = waitingOf(made.agentId);
		assert(left.length === 1 && left[0].text.includes("the delivery van is blue") && conversions(made).length >= 1, `her summary waits with her words, the rest are saved, got ${left.length} waiting and ${conversions(made).length} saves`);
		await answered(made);
		reset();
		assert(keptText(made).includes("the delivery van is blue"), "the next answer takes her words, as a note or in Archived notes");
		benchHolds(made, bench, "changed by hand");
	});

	await row("on the 20 summary room no old notes' call shows a note she typed, edited or pinned, and the old notes are rewritten", async () => {
		const { made, bench } = benchIn("Old notes hers", 20);
		const since = model.learnCalls.length;
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt) : moveReply(call.prompt));
		await answered(made);
		reset();
		const oldCalls = model.learnCalls.slice(since).filter((call) => call.prompt.includes(OLD_NOTES_TASK));
		const hers = bench.oldNotes.filter((note) => note.by !== "memorize");
		assert(oldCalls.length > 0 && !oldCalls.some((call) => hers.some((note) => call.prompt.includes(note.text))), `the old notes' calls show none of hers, got ${oldCalls.length} calls`);
		benchHolds(made, bench, "old notes");
	});

	await row("no call with Memory off, in a room nobody writes in, or at a start", async () => {
		const off = room("Off", undefined, { memory: false });
		assert((await answered(off)).length === 0 && waitingOf(off.agentId).length === 2, "Memory off: no call, and the summaries stay");
		const quiet = room("Quiet");
		const quietOld = room("Quiet old", []);
		plantOld(quietOld.agentId, ["the courier is Hermes; the budget is 4200 euros"]);
		const oldBefore = fs.readFileSync(memoryFile(quietOld.agentId), "utf-8");
		const before = moveCalls().length;
		await runStartupResumes();
		await runMemoryUpdatePass();
		assert(moveCalls().length === before && waitingOf(quiet.agentId).length === 2 && fs.readFileSync(memoryFile(quietOld.agentId), "utf-8") === oldBefore, "a start calls nothing and changes nothing, in a room with summaries or with old notes");
		const offOld = room("Off old", [], { memory: false });
		plantOld(offOld.agentId, ["the courier is Hermes; the budget is 4200 euros"]);
		assert((await answered(offOld)).length === 0 && moveCalls().length === before, "Memory off: no call for old notes either");
		const fresh = room("Made in 0.17", []);
		assert((await answered(fresh)).length === 0 && moveCalls().length === before && conversions(fresh).length === 0, "a room made in 0.17 has no old notes, and gets no call");
		const folded = room("Made in 0.17 with Memorize", []);
		plantToday(folded.agentId, ["the courier is Hermes; the budget is 4200 euros"]);
		const foldedBefore = fs.readFileSync(memoryFile(folded.agentId), "utf-8");
		assert((await answered(folded)).length === 0 && moveCalls().length === before && fs.readFileSync(memoryFile(folded.agentId), "utf-8") === foldedBefore, "a room made in 0.17 whose notes Memorize folded in gets no call and keeps its notes");
		kit.setMemoryOn(off.agentId, true, kit.switchedOn());
		assert((await answered(off)).length === 1 && waitingOf(off.agentId).length === 0, "Memory on again: the next answer converts them, both in one call");
	});

	await row("a room left by the release before with a Memorize or Review it never saved, ready or cut mid-run, starts with no call for it, and the move, a learn and Undo all work", async () => {
		const absorb = await import("../src/absorb-run.js");
		const review = await import("../src/review-run.js");
		const usage = { input: 10, output: 10, totalTokens: 20, cost: 0 };
		const lock = { provider: CHAT.provider, model: CHAT.model, label: "Room Model" };
		/** Fields the run journals gained after the release before: taken out, so a journal reads as that release wrote it. */
		const LATER = new Set(["changeCount", "notesBefore", "discardedByForget", "evidence", "continuedAfterRestart", "revivedFromCut", "stoppedWork"]);
		const asReleaseBefore = (value: any): any => (Array.isArray(value) ? value.map(asReleaseBefore) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key]) => !LATER.has(key)).map(([key, inner]) => [key, asReleaseBefore(inner)])) : value);
		/** A run's journal from a room of its own, cut while its first call is out, and once it stands ready. */
		const journals = async (kind: "memorize" | "review"): Promise<{ from: string; cut: string; ready: string }> => {
			const template = room(`Run template ${kind}`);
			plantOld(template.agentId, ["the courier is Hermes", "the budget is 4200 euros"]);
			const file = path.join(root, template.agentId, "runtime", `${kind}-run.json`);
			let calls = 0;
			let release = () => {};
			const out = new Promise<void>((resolve) => { release = resolve; });
			const answer = async (text: string) => { calls += 1; await out; return { text, usage }; };
			const ops = (list: object[]) => `Done.\n\n\`\`\`json\n${JSON.stringify({ ops: list })}\n\`\`\`\n`;
			const runId = kind === "memorize"
				? absorb.startAbsorbRun({ agentId: template.agentId, assessmentMarkdown: "## What these sessions leave behind\n\n- The courier and the budget.", model: lock, generate: () => answer(ops([{ op: "add", topic: "Couriers", kind: "fact", text: "The courier is Hermes." }])) }).runId
				: review.startReviewRun(template.agentId, { depth: "tidy", model: lock, generate: () => answer(ops([])) }).runId;
			await waitUntil(() => calls > 0 && fs.existsSync(file), `the ${kind} run's first call is out`);
			const cut = fs.readFileSync(file, "utf-8");
			assert(["folding", "tidying"].includes(JSON.parse(cut).slot.run.state) && JSON.parse(cut).slot.workingDoc, `the ${kind} journal is taken mid-run, got ${JSON.parse(cut).slot.run.state}`);
			release();
			const state = () => (kind === "memorize" ? absorb.getAbsorbRun(template.agentId, runId).state : review.getReviewRun(template.agentId, runId).state);
			await waitUntil(() => !["prepass", "folding", "tidying", "budget"].includes(state()), `the ${kind} run ends`);
			assert(state() === "ready", `the ${kind} run stands ready for her, got ${state()}`);
			return { from: template.agentId, cut, ready: fs.readFileSync(file, "utf-8") };
		};
		const planted: Array<{ made: LearnRoom; kind: string; file: string }> = [];
		for (const kind of ["memorize", "review"] as const) {
			const made = await journals(kind);
			for (const [which, text] of [["cut", made.cut], ["ready", made.ready]] as const) {
				const left = room(`Left ${kind} ${which}`);
				plantOld(left.agentId, ["the courier is Hermes", "the budget is 4200 euros"]);
				const file = path.join(root, left.agentId, "runtime", `${kind}-run.json`);
				fs.mkdirSync(path.dirname(file), { recursive: true });
				fs.writeFileSync(file, JSON.stringify(asReleaseBefore(JSON.parse(text.split(made.from).join(left.agentId)))));
				planted.push({ made: left, kind: `${kind} ${which}`, file });
			}
		}
		/** Every request the model gets: a learn's or the move's, a fold's or a tidy's, a probe, a room's. */
		const allCalls = () => model.learnCalls.length + model.otherCalls.length + model.roomRequests.length;
		const callsBefore = allCalls();
		await runStartupResumes();
		await runMemoryUpdatePass();
		assert(allCalls() === callsBefore, `a start makes no call for a run left behind, got ${allCalls() - callsBefore}`);
		for (const { made, kind, file } of planted) {
			assert(!absorb.hasActiveAbsorbRun(made.agentId) && !review.hasActiveReviewRun(made.agentId), `${kind}: the run left behind holds nothing up`);
			const since = model.learnCalls.length;
			const othersSince = model.otherCalls.length;
			const moved = await answered(made);
			assert(moved.filter((call) => call.prompt.includes(SUMMARIES_TASK)).length === 1 && conversions(made).length >= 1 && waitingOf(made.agentId).length === 0 && kit.noteTexts(made.agentId).includes("4200"), `${kind}: the move runs and saves, got ${moved.length} calls and ${conversions(made).length} saves`);
			kit.said(made, "FACT the plant is a fern. Thanks.");
			kit.answered(made, "Noted.");
			model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Plants", text: "The plant is a fern.", sources: ["M1"] }] })}\n\`\`\``;
			const learned = await kit.learnNow(made);
			reset();
			assert(learned.length === 1 && kit.noteTexts(made.agentId).includes("The plant is a fern."), `${kind}: a learn runs and saves, got ${learned.length} calls`);
			const save = readChangeSaves(createPersistentAgentInstance(made.agentId)).filter((each) => each.kind === "chat-learn").at(-1)!;
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, save.saveId));
			assert(!kit.noteTexts(made.agentId).includes("The plant is a fern."), `${kind}: Undo takes the learn back`);
			const paid = model.learnCalls.slice(since).filter((call) => !call.prompt.includes(SUMMARIES_TASK) && !call.prompt.includes(OLD_NOTES_TASK) && !call.prompt.includes(SHORTEN_TASK) && !learned.includes(call));
			assert(paid.length === 0 && model.otherCalls.length === othersSince, `${kind}: no call is made for the run left behind, got ${paid.map((call) => call.prompt.slice(0, 80)).join(" | ")} and ${model.otherCalls.length - othersSince} others`);
			assert(fs.existsSync(file), `${kind}: its file stays until a Forget`);
		}
	});

	await row("three paid calls at most for a summary no reply can read, across her messages: two with the first, one with the next, then its lines go to Archived notes; nothing is lost and code writes no note", async () => {
		// Four long summaries, each a batch of its own.
		const first = ["the courier is Hermes", "the budget is 4200 euros", "the van is white", "the gym is Olympia"];
		const made = room("Tries", first.map((fact, at) => summary(at + 1, [fact, ...LONG])));
		model.replyFor = () => "no block here";
		const calls: LearnCall[] = [];
		const perMessage: number[] = [];
		for (let message = 0; message < 12 && waitingOf(made.agentId).length > 0; message += 1) {
			const asked = await answered(made);
			perMessage.push(asked.length);
			calls.push(...asked);
		}
		reset();
		const of = (words: string) => calls.filter((call) => summaryShownIn(call.prompt).includes(words));
		const each = calls.map((call) => first.findIndex((words) => summaryShownIn(call.prompt).includes(words)));
		assert(first.every((words) => of(words).length === 3) && each.every((at) => at >= 0), `three calls for each summary, each call for one, got ${first.map((words) => of(words).length)} / ${perMessage}`);
		assert(waitingOf(made.agentId).length === 0 && first.every((words) => keptText(made).includes(words) && !kit.noteTexts(made.agentId).includes(words)), "all four are in Archived notes, none a note, and nothing is lost");
		assert((await answered(made)).length === 0, "and no call is made again");
	});

	await row("a call the provider refuses is no try, in a room with summaries or with only old notes", async () => {
		const made = room("Refused");
		model.refuseWith = 429;
		for (let i = 0; i < 4; i += 1) await answered(made);
		assert(waitingOf(made.agentId).length === 2, "the summaries wait");
		reset();
		assert((await answered(made)).length === 1 && waitingOf(made.agentId).length === 0, "the model back, the next answer converts them, both in one call");
		// A room with only old notes waits the same: no save, no try spent, and its notes are rewritten once the model answers.
		const oldOnly = room("Refused old notes", []);
		const [split] = plantOld(oldOnly.agentId, ["the courier is Hermes; the budget is 4200 euros"]);
		const words = kit.notesOf(oldOnly.agentId).find((each) => each.id === split)?.text;
		model.refuseWith = 429;
		for (let i = 0; i < 4; i += 1) await answered(oldOnly);
		assert(conversions(oldOnly).length === 0 && kit.notesOf(oldOnly.agentId).find((each) => each.id === split)?.text === words, "a refused move of old notes saves nothing and leaves them as they were");
		reset();
		await answered(oldOnly);
		assert(conversions(oldOnly).length === 1 && kit.notesOf(oldOnly.agentId).find((each) => each.id === split)?.text !== words, "the model back, the next answer rewrites them");
	});

	await row("a refusal after a call went through is no try: the summaries saved before it stay, the move is owed, and the next answer pays only for what is left", async () => {
		// The summaries' calls go through, the old notes' call is refused, as a rate limit does mid-run.
		const capped = room("Refused after a paid call");
		const [van] = plantOld(capped.agentId, ["the van is white; it is serviced in March"]);
		const vanWords = kit.notesOf(capped.agentId).find((each) => each.id === van)?.text;
		model.refuseIf = (call) => call.prompt.includes(OLD_NOTES_TASK);
		const first = await answered(capped);
		assert(first.filter((call) => call.prompt.includes(SUMMARIES_TASK)).length === 1, `one call for both summaries, got ${first.map((call) => call.prompt.includes(OLD_NOTES_TASK) ? "old" : "summaries").join(", ")}`);
		assert(conversions(capped).length === 1 && waitingOf(capped.agentId).length === 0 && kit.noteTexts(capped.agentId).includes("Hermes") && kit.noteTexts(capped.agentId).includes("4200"), "the summaries saved before the refusal stay saved");
		assert(kit.notesOf(capped.agentId).find((each) => each.id === van)?.text === vanWords && lines(capped).length === 0, "the old note stays as it was, and the move is owed: no line yet");
		reset();
		const before = model.learnCalls.length;
		assert((await answered(capped)).length === 0, "the next answer makes no call for a summary saved before");
		const paid = model.learnCalls.slice(before);
		assert(paid.length === 1 && paid[0].prompt.includes(OLD_NOTES_TASK) && kit.notesOf(capped.agentId).find((each) => each.id === van)?.text !== vanWords, `it pays only for the old note, got ${paid.length} calls`);
		assert(conversions(capped).length === 2 && lines(capped).length === 1, "and the move's one line comes");
		const calls = model.learnCalls.length;
		await answered(capped);
		assert(model.learnCalls.length === calls, "no call is made again");
	});

	await row("a summary the reply leaves out goes to Archived notes, never to a note code writes", async () => {
		const made = room("Thin");
		model.replyFor = () => "```json\n{\"ops\": []}\n```";
		await answered(made);
		assert(waitingOf(made.agentId).length === 0 && keptText(made).includes("Hermes") && keptText(made).includes("4200") && !kit.noteTexts(made.agentId).includes("Hermes"), "an empty reply loses nothing and writes no note");
		reset();
	});

	await row("a year none of a note's summaries gives is left out of its words; one a summary gives, or its day's, stays", async () => {
		const made = room("Years", [summary(1, ["the lease ends on 23 May"]), summary(2, ["the audit is on 3 March"])]);
		model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: [
			...(summaryShownIn(call.prompt).includes("lease") ? [{ op: "add", topic: "Flat", text: "The lease ends on 23 May 2027.", quote: "FACT the lease ends on 23 May" }] : []),
			...(summaryShownIn(call.prompt).includes("audit") ? [{ op: "add", topic: "Audit", text: "The audit is on 3 March 2026.", quote: "FACT the audit is on 3 March" }] : []),
		] })}\n\`\`\``;
		await answered(made);
		const texts = kit.notesOf(made.agentId).map((each) => each.text);
		assert(waitingOf(made.agentId).length === 0 && texts.some((text) => text.endsWith("The lease ends on 23 May.")) && !texts.some((text) => text.includes("2027")), `a year no summary gives is left out, got ${JSON.stringify(texts)}`);
		assert(texts.some((text) => text.endsWith("The audit is on 3 March 2026.")), `the year of the summary's day stays, got ${JSON.stringify(texts)}`);
		reset();
	});

	await row("a note resting on two summaries of one call lands, an add and a change of an older note alike, and neither summary's lines go to Archived notes", async () => {
		const made = room("Two summaries", [summary(1, ["the courier is Hermes", "the office moves to Kiel"]), summary(2, ["deliveries come on Tuesdays", "the new office is on the second floor"])]);
		const [office] = plantOldNotes(memoryFile(made.agentId), ["The office is in Hamburg."]);
		const refOf = (prompt: string, words: string) => chatLinesOf(prompt).find((line) => line.text.includes(words))?.ref;
		let both = 0;
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return "```json\n{\"ops\": []}\n```";
			const refs = ["the courier is Hermes", "deliveries come on Tuesdays", "the office moves to Kiel", "the new office is on the second floor"].map((words) => refOf(call.prompt, words));
			if (refs.some((ref) => !ref)) return "```json\n{\"ops\": []}\n```";
			both += 1;
			return `\`\`\`json\n${JSON.stringify({ ops: [
				{ op: "add", topic: "Deliveries", text: "The courier Hermes delivers on Tuesdays.", sources: [refs[0], refs[1]] },
				{ op: "change", id: office, text: "The office is in Kiel, on the second floor.", sources: [refs[2], refs[3]] },
			] })}\n\`\`\``;
		};
		await answered(made);
		reset();
		assert(both === 1, `both summaries are read in one call, got ${both}`);
		const notes = kit.notesOf(made.agentId);
		assert(waitingOf(made.agentId).length === 0 && notes.some((each) => each.text.includes("The courier Hermes delivers on Tuesdays.")), `the add citing both summaries lands, got ${JSON.stringify(notes.map((each) => each.text))}`);
		const both_ = notes.find((each) => each.text.includes("The courier Hermes delivers on Tuesdays."));
		assert(both_?.learned === "2026-03-10", `a note resting on two summaries is of the newer one's day, got ${both_?.learned}`);
		assert(notes.some((each) => each.id === office && each.text.includes("The office is in Kiel, on the second floor.")) && notes.filter((each) => each.id !== office && each.text.includes("Hamburg")).length === 1, `the change citing both summaries lands in place, and the old place, said in other words, stays once beside it, got ${JSON.stringify(notes.map((each) => [each.id, each.text]))}`);
		const archived = readArchive(made.agentId).filter((each) => /Hermes|Tuesdays|Kiel|second floor/.test(each.text)).map((each) => each.text);
		assert(archived.length === 0, `no line either note rests on goes to Archived notes, got ${JSON.stringify(archived)}`);
	});

	await row("a summary removed while a reply resting on it and another summary is out: nothing of the reply is saved, the other summary waits and the next answer reads it alone, the removed one's words in no call, note or Archived notes", async () => {
		const made = room("Joint, one removed", [summary(1, ["the courier is Hermes"]), summary(2, ["deliveries come on Tuesdays"])]);
		const refOf = (prompt: string, words: string) => chatLinesOf(prompt).find((line) => line.text.includes(words))?.ref;
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return "```json\n{\"ops\": []}\n```";
			const [courier, days] = ["the courier is Hermes", "deliveries come on Tuesdays"].map((words) => refOf(call.prompt, words));
			const ops = courier && days ? [{ op: "add", topic: "Deliveries", text: "The courier Hermes delivers on Tuesdays.", sources: [courier, days] }] : days ? [{ op: "add", topic: "Deliveries", text: "Deliveries come on Tuesdays.", sources: [days] }] : [];
			return `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		};
		model.holdIf = (call) => call.prompt.includes(SUMMARIES_TASK);
		const before = summariesCalls().length;
		convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
		await waitUntil(() => model.held.length === 1, "the call reading both summaries goes out");
		assert(summaryShownIn(model.held[0]!.call.prompt).includes("Hermes") && summaryShownIn(model.held[0]!.call.prompt).includes("Tuesdays"), "one call reads both");
		plant(made.agentId, [summary(2, ["deliveries come on Tuesdays"])]);
		model.holdIf = () => false;
		model.letHeldGo();
		await convert.summariesSettledForTests();
		const everywhere = () => `${kit.noteTexts(made.agentId)}\n${readArchive(made.agentId).map((entry) => entry.text).join("\n")}`;
		assert(!everywhere().includes("Hermes") && !everywhere().includes("Tuesdays"), `nothing of the held reply is saved, got ${everywhere()}`);
		assert(waitingOf(made.agentId).length === 1 && waitingOf(made.agentId)[0]!.text.includes("Tuesdays"), "the other summary waits");
		const next = await answered(made);
		reset();
		assert(next.length === 1 && !next[0]!.prompt.includes("Hermes") && summaryShownIn(next[0]!.prompt).includes("Tuesdays"), `the next answer reads it alone in one call, with no word of the removed one, got ${next.length} calls`);
		assert(summariesCalls().length === before + 2, `two calls in all, got ${summariesCalls().length - before}`);
		assert(waitingOf(made.agentId).length === 0 && kit.noteTexts(made.agentId).includes("Deliveries come on Tuesdays.") && !everywhere().includes("Hermes"), `its note lands, and the removed summary's words are nowhere, got ${everywhere()}`);
	});

	await row("a summary's change that cuts an old note's figure, code or name out of live memory leaves the old words whole in Archived notes, though a newer value then replaces the change; one that keeps every value leaves none there", async () => {
		const LONG = "The freight contract pays 51,392 euros a year and renews on 1 July. The light vessel budget is 48,759 euros for the year. Invoice 5214 from Vey Harbour Electrics is for 752 euros.";
		const KEPT = "The harbour office opens at 7:30; the ferry desk is staffed by Ilse Marner.";
		const made = room("Cut old note", [summary(1, ["the light vessel budget is 89,703 euros for the year", "the ferry desk opens at 7:30", "later the light vessel budget went to 90,000 euros for the year"], "2026-10-20")]);
		const [long, kept] = plantOld(made.agentId, [LONG, KEPT]);
		const refOf = (prompt: string, words: string) => chatLinesOf(prompt).find((line) => line.text.includes(words))?.ref;
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return "```json\n{\"ops\": []}\n```";
			const [budget, desk, later] = ["light vessel budget is 89,703", "ferry desk opens", "went to 90,000"].map((words) => refOf(call.prompt, words));
			return `\`\`\`json\n${JSON.stringify({ ops: [
				{ op: "change", id: long, text: "The light vessel budget is 89,703 euros for the year.", sources: [budget] },
				{ op: "add", topic: "Light vessel", text: "The light vessel budget is 90,000 euros for the year.", sources: [later] },
				{ op: "change", id: kept, text: "The harbour office and the ferry desk open at 7:30; the ferry desk is staffed by Ilse Marner.", sources: [desk] },
			] })}\n\`\`\``;
		};
		await answered(made);
		reset();
		const live = kit.noteTexts(made.agentId);
		const archived = readArchive(made.agentId).map((each) => each.text);
		assert(waitingOf(made.agentId).length === 0 && live.includes("90,000") && !live.includes("89,703"), `the summary's change lands, and its newer value replaces it, got ${live}`);
		for (const value of ["51,392", "5214", "Vey Harbour Electrics", "752"]) assert(live.includes(value) || archived.some((text) => text.includes(LONG)), `${value} is in a live note or the old words are whole in Archived notes, got ${JSON.stringify(archived)}`);
		assert(!archived.some((text) => text.includes(KEPT)), `a change that keeps every value leaves no copy in Archived notes, got ${JSON.stringify(archived)}`);
	});

	await row("an open item's step a summary settles with a quoted line leaves it, the item's old words whole in History and none in Archived notes; a change that names no step writes nothing into the item, whatever its values, and the summary's line is a note of its own", async () => {
		try {
			const ITEM = "- Send the signed form to the bank by 3 March 2027. Book the van inspection for the spring.";
			const made = room("Settled step", [summary(1, ["the signed form went to the bank on 1 March 2027"], "2027-03-02")]);
			const item = itemAfterStart(made, ITEM);
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt, [{ op: "change", id: item, text: "Book the van inspection for the spring.", quote: "the signed form went to the bank", settled: settledBy(call.prompt, "the signed form went to the bank", "Send the signed form to the bank by 3 March 2027.") }]) : "```json\n{\"ops\": []}\n```");
			await answered(made);
			const words = kit.notesOf(made.agentId).find((each) => each.id === item)?.text;
			assert(waitingOf(made.agentId).length === 0 && words === "- Book the van inspection for the spring.", `the settled step leaves the item, got ${words}`);
			assert(inHistory(made, ITEM.slice(2), item) && !keptText(made).includes("Send the signed form"), `the item's old words are whole in History, none in Archived notes, got ${keptText(made)}`);
			// Its neighbour: a step left out and not named settled comes back, though a live note says each of its values.
			const unnamed = room("Unnamed step", [summary(1, ["the van inspection is booked for 14 April 2027"], "2027-03-02")]);
			const other = itemAfterStart(unnamed, "- Book the van inspection for the spring. Decide on a printer budget of 600 euros from February.");
			plantOld(unnamed.agentId, ["The office rent rose by 600 euros from February."]);
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt, [{ op: "change", id: other, text: "Book the van inspection for 14 April 2027.", quote: "the van inspection is booked" }]) : "```json\n{\"ops\": []}\n```");
			await answered(unnamed);
			const now = kit.notesOf(unnamed.agentId).find((each) => each.id === other)?.text ?? "";
			assert(waitingOf(unnamed.agentId).length === 0 && now === "- Book the van inspection for the spring. Decide on a printer budget of 600 euros from February.", `the item stays as she wrote it, got ${now}`);
			assert(kit.notesOf(unnamed.agentId).some((each) => each.id !== other && each.text.includes("14 April 2027")), `the summary's line is a note of its own, got ${kit.noteTexts(unnamed.agentId)}`);
		} finally {
			reset();
		}
	});


	await row("a reply the model's limit cut off is one failed call for its batch only: nothing in it is taken, the next call asks again, and nothing is lost", async () => {
		const made = room("Cut off", [summary(1, ["the courier is Hermes", "the budget is 4200 euros"]), summary(2, ["the van is white"])]);
		let first = true;
		model.finishFor = () => {
			const cut = first;
			first = false;
			return cut ? "length" : "stop";
		};
		// Cut inside its answer: the block never closes.
		model.replyFor = (call) => (first ? `\`\`\`json\n{"ops": [${JSON.stringify({ op: "add", topic: "Facts", text: "Hermes is the courier, from the cut reply.", quote: "FACT the courier is Hermes" })}, {"op": "add", "topic": "Facts", "text": "The next note is the bud` : summariesFactsReply(call.prompt));
		const calls = await answered(made);
		reset();
		// Both summaries are read in one call: the cut call, then one more for the two.
		assert(calls.length === 2 && summaryShownIn(calls[1].prompt).includes("Hermes") && summaryShownIn(calls[1].prompt).includes("the van is white"), `the cut call, then one more for its summaries, got ${calls.length}`);
		assert(!kit.noteTexts(made.agentId).includes("cut reply"), "nothing of the cut reply is taken");
		assert(waitingOf(made.agentId).length === 0 && ["Hermes", "4200", "the van is white"].every((words) => kit.noteTexts(made.agentId).includes(words)), "the next call keeps both facts, and the other summary lands");
	});

	await row("an op with no quote, a quote the summary lacks, or one that is no note, is left out alone: the rest of the reply lands, and its line, with a value no note says, is asked again once, alone", async () => {
		const first = { op: "add", topic: "Facts", text: "The courier is Hermes.", quote: "FACT the courier is Hermes" };
		const broken: Array<[string, object]> = [
			["no quote", { op: "add", topic: "Facts", text: "The budget is 9900 euros." }],
			["a quote the summary lacks", { op: "add", topic: "Facts", text: "The budget is 9900 euros.", quote: "the budget is 9900 euros" }],
			["no text", { op: "add", topic: "Facts", note: "The budget is 9900 euros.", quote: "FACT the budget is 4200 euros" }],
		];
		for (const [name, second] of broken) {
			const made = room(`Broken ${name}`, [summary(1, ["the courier is Hermes", "the budget is 4200 euros"])]);
			let calls = 0;
			model.replyFor = (call) => (calls++ === 0 ? `\`\`\`json\n${JSON.stringify({ ops: [first, second] })}\n\`\`\`` : summariesFactsReply(call.prompt));
			const asked = await answered(made);
			reset();
			assert(asked.length === 2 && summaryShownIn(asked[1].prompt).includes("4200") && !summaryShownIn(asked[1].prompt).includes("Hermes"), `${name}: the budget's line is asked again, alone, got ${asked.length} calls`);
			assert(waitingOf(made.agentId).length === 0 && conversions(made).length === 1 && kit.noteTexts(made.agentId).includes("Hermes") && kit.noteTexts(made.agentId).includes("4200") && !keptText(made).includes("9900") && !kit.noteTexts(made.agentId).includes("9900"), `${name}: the courier and the budget are notes, and nothing of the op left out is anywhere, got ${kit.noteTexts(made.agentId)}`);
		}
	});

	await row("a change whose quote the summary lacks is left out alone: the note it aims at stands as it was, and the rest of the reply lands", async () => {
		const made = room("Split old", [summary(1, ["the courier is Hermes"]), summary(2, ["the budget is 4200 euros"])]);
		kit.said(made, "Order cups for the Viertel branch and ask Nina about the party.");
		kit.answered(made, "Noted.");
		model.replyFor = () => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Active Items", text: "Order cups for the Viertel branch and ask Nina about the party.", sources: ["M1"] }] })}\n\`\`\``;
		await kit.learnNow(made);
		const item = kit.notesOf(made.agentId).find((each) => each.text.includes("Viertel"));
		assert(item, "the old item is there");
		// Both summaries in one call: each fact as a note, and a change of the item no summary line says.
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt, [{ op: "change", id: item.id, text: "Order cups for the Viertel branch.", quote: "order cups for the Viertel branch" }]) : "```json\n{\"ops\": []}\n```");
		await answered(made);
		reset();
		assert(waitingOf(made.agentId).length === 0 && summarySaves(made).length === 1, `the summaries became notes in one save, got ${waitingOf(made.agentId).length} waiting and ${summarySaves(made).length} saves`);
		assert(kit.noteTexts(made.agentId).includes("Hermes") && kit.noteTexts(made.agentId).includes("4200"), "with both facts");
		assert(kit.notesOf(made.agentId).find((each) => each.id === item.id)?.text === item.text, "and the old item stands as it was");
	});

	await row("a rewrite that splits an old note and brings a value the note never held leaves that old note as it was, while the other old notes it rewrites and the summaries' notes land, once", async () => {
		// A real model's reply on an invented room: it split the old item and gave "before November" a year nobody said.
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		/** The summary's calls get the obeying reply, the old notes' call `ops`. */
		const oldNotesGet = (ops: () => object[]) => (call: LearnCall) => (call.prompt.includes(OLD_NOTES_TASK) ? replyWith(ops()) : call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]));
		const split = (item: string, budget: string, sources: (id: string) => string[], tyres = "Get a quote for winter tyres for the Octavia before November 2026.") => [
			{ op: "change", id: budget, text: "The planned monthly surplus of 1,400 francs is allocated 35/15/50 to savings, travel and the ETF.", sources: ["M1"] },
			{ op: "add", topic: "Budget", text: "The surplus in April 2026 was 1,420 francs.", sources: ["M1"] },
			{ op: "change", id: item, text: "Give notice on the flat in Wipkingen by 31 October 2026.", sources: sources(item) },
			{ op: "add", topic: "Active Items", text: tyres, sources: sources(item) },
		];
		const made = (label: string) => {
			const room_ = room(label, [summary(1, ["the surplus in April was 1,420 francs", "the 35/15/50 split is still to be set up at the bank"], "2026-05-12")]);
			const [budget] = plantOld(room_.agentId, ["The monthly surplus of 1,400 francs is to be split 35/15/50 between savings, travel and the ETF; the split still has to be set up at the bank."]);
			const item = plantOldItem(memoryFile(room_.agentId), "- Give notice on the flat in Wipkingen by 31 October 2026, and get a quote for winter tyres for the Octavia before November.");
			return { room: room_, budget, item };
		};
		try {
			for (const [name, sources] of [["naming nothing", () => []], ["naming the old note", (id: string) => [id]]] as Array<[string, (id: string) => string[]]>) {
				const { room: one, budget, item } = made(`Invented year ${name}`);
				const itemWords = kit.notesOf(one.agentId).find((each) => each.id === item)?.text;
				model.replyFor = oldNotesGet(() => split(item, budget, sources));
				await answered(one);
				assert(waitingOf(one.agentId).length === 0 && conversions(one).length === 3 && summarySaves(one).length === 1, `${name}: the open item became a note, the summary became notes and the old notes were rewritten, got ${waitingOf(one.agentId).length} waiting and ${conversions(one).length} saves`);
				assert(kit.noteTexts(one.agentId).includes("1,420") && kit.notesOf(one.agentId).find((each) => each.id === budget)?.text.includes("allocated 35/15/50"), `${name}: the notes that name the summary land, got ${kit.noteTexts(one.agentId)}`);
				assert(kit.notesOf(one.agentId).find((each) => each.id === item)?.text === itemWords && !kit.noteTexts(one.agentId).includes("November 2026"), `${name}: the old item stands word for word, and the year nobody said is in no note, got ${kit.noteTexts(one.agentId)}`);
				const calls = model.learnCalls.length;
				await answered(one);
				assert(model.learnCalls.length === calls, `${name}: the move is done and not tried again`);
			}
			// Its twin: the room's open item is an old note by the time the old notes are read, so a split of it with nothing new
			// lands like any old note's: two notes, none on the list, beside the rewritten old note.
			const { room: twin, budget, item } = made("Split with nothing new");
			const twinSince = model.learnCalls.length;
			model.replyFor = oldNotesGet(() => split(item, budget, (id) => [id], "Get a quote for winter tyres for the Octavia before November."));
			await answered(twin);
			const twinNotes = kit.notesOf(twin.agentId);
			assert(twinNotes.find((each) => each.id === item)?.text === "- Give notice on the flat in Wipkingen by 31 October 2026." && twinNotes.some((each) => each.id !== item && each.kind === "fact" && each.text.includes("winter tyres for the Octavia before November.")) && twinNotes.every((each) => each.kind !== "item") && twinNotes.find((each) => each.id === budget)?.text.includes("allocated 35/15/50") && model.learnCalls.slice(twinSince).some((call) => call.prompt.includes(OLD_NOTES_TASK) && call.prompt.includes("get a quote for winter tyres for the Octavia before November")), `the room's former item is sent with the old notes and its split lands as two notes, none on the list, and the old note is rewritten, got ${JSON.stringify(twinNotes.map((each) => each.text))}`);
			// Two old notes split in one reply: only the one whose split says what nobody said stays as it was.
			const { room: two, budget: twoBudget, item: twoItem } = made("Two old notes split");
			const [courier] = plantOld(two.agentId, ["the courier is Hermes; the van is booked for Fridays"]);
			model.replyFor = oldNotesGet(() => [
				...split(twoItem, twoBudget, (id) => [id]),
				{ op: "change", id: courier, text: "The courier is Hermes.", sources: [courier] },
				{ op: "add", topic: "Old topic", text: "The van is booked for Fridays.", sources: [courier] },
			]);
			const twoItemWords = kit.notesOf(two.agentId).find((each) => each.id === twoItem)?.text;
			await answered(two);
			const twoNotes = kit.notesOf(two.agentId);
			assert(twoNotes.find((each) => each.id === twoItem)?.text === twoItemWords && !kit.noteTexts(two.agentId).includes("November 2026"), `the old item whose split adds a year stays word for word, got ${JSON.stringify(twoNotes.map((each) => each.text))}`);
			assert(twoNotes.find((each) => each.id === courier)?.text === "- The courier is Hermes." && twoNotes.some((each) => each.id !== courier && each.text.includes("booked for Fridays")) && kit.noteTexts(two.agentId).includes("1,420"), `the other old note is split, and the summary's notes land, got ${JSON.stringify(twoNotes.map((each) => each.text))}`);
			// The same values in another layout are no new value: a split that writes them so lands.
			const { room: layout } = made("Same values, other layout");
			const [gains] = plantOld(layout.agentId, ["Rising income: at a 150k salary: +60k/+130k; at 170k: +110k/+250k"]);
			model.replyFor = oldNotesGet(() => [
				{ op: "change", id: gains, text: "Gains at a 150k salary: +60k/+130k.", sources: [gains] },
				{ op: "add", topic: "Old topic", text: "Gains at 170k +110k/+250k.", sources: [gains] },
			]);
			await answered(layout);
			assert(kit.notesOf(layout.agentId).find((each) => each.id === gains)?.text === "- Gains at a 150k salary: +60k/+130k." && kit.noteTexts(layout.agentId).includes("Gains at 170k +110k/+250k."), `the split lands, got ${kit.noteTexts(layout.agentId)}`);
			// A rewrite of an old note: what says a value the note never held, or leaves out one it holds (a name, a date's
			// year, an amount's currency), is left out, the note as it was; what says the note's values in other words, marks
			// or order lands.
			const rewrites: Array<["left out" | "lands", string, string]> = [
				["left out", "The surplus in April was 1,420 francs.", "The surplus in April was 1,402 francs."],
				["left out", "The surplus was 1,420 francs.", "The surplus was 420 francs."],
				["left out", "The deposit is 420 francs.", "The deposit is 1,420 francs."],
				["left out", "The team is 350 people.", "The team is 35 people."],
				["left out", "The team is 35 people.", "The team is 350 people."],
				["left out", "The lease ends on 31 October 2026.", "The lease ends on 31 October 2027."],
				["left out", "The lease ends in October 2026.", "The lease ends on 31 October 2026."],
				["left out", "Get winter tyres before November.", "Get winter tyres before November 2026."],
				["left out", "The desks cost 12,000 and the chairs 3,500.", "The desks and chairs cost 15,500 in all."],
				["left out", "Tobin Marlow leads the site.", "Tobin Marsh leads the site."],
				["left out", "The tip is 10% of the bill of 237.60.", "The tip is 23.76."],
				["left out", "Every invoice carries the code MQ-26.", "Every invoice carries the code MQ-27."],
				["left out", "The deposit is CHF 4,975.", "The deposit is 4,975 euros."],
				["left out", "The fee is 300 EUR.", "The fee is $300."],
				["lands", "Split 35/15/50 between savings, travel and the ETF.", "Split 35% savings, 15% travel, 50% ETF."],
				["lands", "At 170k: +110k/+250k.", "At 170k +250k/+110k."],
				["lands", "The surplus was 1,420 francs.", "The surplus was 1'420 francs."],
				["lands", "The surplus was 1,420 francs.", "The surplus was 1420 francs."],
				["lands", "The surplus was 1,420 francs.", "The surplus was 1.420 francs."],
				["lands", "The lease ends on 31 October 2026.", "The lease ends on 31.10.2026."],
				["lands", "The lease ends on 31 October 2026.", "The lease ends on Oct 31, 2026."],
				["lands", "The lease ends on 2026-10-31.", "The lease ends on 31 October 2026."],
				["lands", "Die Miete endet am 31. Oktober 2026.", "Die Miete endet am 31.10.2026."],
				["left out", "Give notice to Wipkingen and get tyres for the Octavia.", "Give notice to Wipkingen."],
				["left out", "The lease ends on 31 October 2026.", "The lease ends on 31 October."],
				["lands", "The deposit is CHF 4,975.", "The deposit is Fr. 4'975."],
				["lands", "The deposit is CHF 4,975.", "The deposit is 4,975 francs."],
				["left out", "The fee is 300 EUR.", "The fee is 300."],
				["lands", "The fee is €300.", "The fee is 300 euros."],
			];
			for (const [want, was, now] of rewrites) {
				const one = room(`Rewrite ${now}`, [summary(1, ["the courier is Hermes"])]);
				const [note] = plantOld(one.agentId, [was]);
				model.replyFor = oldNotesGet(() => [{ op: "change", id: note, text: now, sources: [note] }]);
				await answered(one);
				const words = kit.notesOf(one.agentId).find((each) => each.id === note)?.text;
				assert(waitingOf(one.agentId).length === 0 && kit.noteTexts(one.agentId).includes("Hermes"), `${now}: the summary's note lands`);
				assert(words === `- ${want === "left out" ? was : now}`, `"${was}" rewritten as "${now}" ${want}, got ${words}`);
			}
		} finally {
			reset();
		}
	});

	await row("a summary edited or removed while its call runs is never lost, and the other summaries land", async () => {
		const edited = room("Edited");
		model.holdIf = () => true;
		convert.convertSummariesAfterAnswer(edited.agentId, edited.threadId, CHAT);
		await waitUntil(() => model.held.length === 1, "the call goes out");
		plant(edited.agentId, [summary(1, ["the courier is now Iris"]), summary(2, ["the budget is 4200 euros"])]);
		model.letHeldGo();
		await convert.summariesSettledForTests();
		const left = waitingOf(edited.agentId);
		assert(left.length === 1 && left[0].text.includes("Iris") && !kit.noteTexts(edited.agentId).includes("Hermes") && kit.noteTexts(edited.agentId).includes("4200"), `the edited summary stays with its new words, and the other lands, got ${left.length} waiting`);
		assert((await answered(edited)).length === 1 && waitingOf(edited.agentId).length === 0 && kit.noteTexts(edited.agentId).includes("Iris"), "the next answer takes the edited words");
		reset();
		const gone = room("Removed");
		model.holdIf = () => true;
		convert.convertSummariesAfterAnswer(gone.agentId, gone.threadId, CHAT);
		await waitUntil(() => model.held.length === 1, "the call goes out");
		plant(gone.agentId, [summary(2, ["the budget is 4200 euros"])]);
		model.letHeldGo();
		await convert.summariesSettledForTests();
		assert(!kit.noteTexts(gone.agentId).includes("Hermes") && waitingOf(gone.agentId).length === 0 && kit.noteTexts(gone.agentId).includes("4200"), "a removed summary comes back in no note, and the other lands");
		reset();
		// The same while its last paid call fails: nothing of the batch is saved, and the move is owed.
		const failing = room("Edited while failing");
		model.replyFor = () => "no list";
		// A batch is asked twice: the second call is its last.
		let tries = 0;
		model.holdIf = (call) => call.prompt.includes(SUMMARIES_TASK) && summaryShownIn(call.prompt).includes("Hermes") && (tries += 1) === 2;
		convert.convertSummariesAfterAnswer(failing.agentId, failing.threadId, CHAT);
		await waitUntil(() => model.held.length === 1, "the last call for the first summary goes out");
		plant(failing.agentId, [summary(1, ["the courier is now Iris"]), summary(2, ["the budget is 4200 euros"])]);
		model.letHeldGo();
		await convert.summariesSettledForTests();
		assert(waitingOf(failing.agentId).some((each) => each.text.includes("Iris")) && conversions(failing).length === 0 && !kit.noteTexts(failing.agentId).includes("Hermes"), "a summary edited during its failing last call: nothing of its batch is saved, and her words wait");
		reset();
		// Her words are a summary no reply has read: the next answer reads them, with the model answering again.
		const next = await answered(failing);
		assert(next.length === 1 && summaryShownIn(next[0].prompt).includes("Iris") && waitingOf(failing.agentId).length === 0 && kit.noteTexts(failing.agentId).includes("Iris") && kit.noteTexts(failing.agentId).includes("4200"), `the next answer reads the edited words and the other summary in one call, got ${next.length} calls`);
	});

	await row("Undo puts every summary back byte for byte, also after a later save, and the room never converts them again", async () => {
		for (const later of [false, true]) {
			const made = room(`Undo ${later}`);
			const before = waitingOf(made.agentId).map((each) => each.text);
			await answered(made);
			const save = conversions(made)[0];
			if (later) {
				// A learn's save on top: the notes go back one by one, not the whole file.
				kit.said(made, "FACT the plant is a fern. Thanks.");
				kit.answered(made, "Noted.");
				model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Plants", text: "The plant is a fern.", sources: ["M1"] }] })}\n\`\`\``;
				await kit.learnNow(made);
				reset();
			}
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, save.saveId));
			const after = waitingOf(made.agentId).map((each) => each.text);
			assert(JSON.stringify(after) === JSON.stringify(before), `every summary is back as it was, got ${JSON.stringify(after)}`);
			assert(!kit.noteTexts(made.agentId).includes("Hermes") && (await shownIn(made.agentId)).length === 2, "its notes are gone, and the Memory tab shows the summaries again");
			assert(lines(made)[0].roomChange.undone === true, "the line says it was undone");
			assert((await answered(made)).length === 0 && waitingOf(made.agentId).length === 2, "no later answer converts them again");
		}
	});

	await row("a shorter note of a summary's line is taken as written and puts nothing in History; a table row, a heading or a bare label is no note", async () => {
		const block = [
			"### RC-0001 | 2026-03-10 | Summary 1",
			"<!-- rc_metadata: checkpoint_id=cp_1; session_id=s_1; conversation_id=gone_1; density=normal; model=x/y -->",
			"**Session arc:** We went through the list.",
			"",
			"**Body:**",
			"- FACT the courier is Hermes.",
			"- **Courier change:** the courier Hermes replaced DHL on 3 March 2026. It cost 12 euros more.",
			"- The December 5 g purchase drops out.",
			"",
			"**Revised path (month-end):**",
			"",
			"| Month-end | UBS |",
			"| --- | --- |",
			"| Dec 2026 | **4.7k** |",
			"",
			"**Parked:** None",
		].join("\n");
		const made = room("History noise", [block]);
		// The courier's line quoted by a shorter note, taken as a learn would take it. The rest is noted whole.
		model.replyFor = (call) => summariesFactsReply(call.prompt, [
			{ op: "add", topic: "Facts", text: "The courier is Hermes.", quote: "the courier Hermes replaced DHL on 3 March 2026" },
			{ op: "add", topic: "Facts", text: "The December 5 g purchase drops out.", quote: "The December 5 g purchase drops out" },
			{ op: "add", topic: "Facts", text: "UBS month-end Dec 2026: 4.7k.", quote: "Dec 2026 4.7k" },
		]);
		await answered(made);
		reset();
		const texts = kit.noteTexts(made.agentId);
		const history = readArchive(made.agentId).filter((each) => each.why === "history");
		assert(history.length === 0 && texts.toLowerCase().includes("the courier is hermes.") && texts.includes("4.7k") && !texts.includes("12 euros"), `the shorter note is taken as written and nothing is in History, got ${JSON.stringify(history.map((each) => each.text))} beside ${texts}`);
		assert(!/^-?\s*\||Revised path \(month-end\):?\s*$/m.test(texts), `no table row or bare label is a note, got ${texts}`);
	});

	await row("a value a later summary replaced leaves with no Archived row, and Undo brings the summaries back; a note's older value is in History, not in Archived notes; a move that loses no value keeps none", async () => {
		const ops = (list: object[]) => `\`\`\`json\n${JSON.stringify({ ops: list })}\n\`\`\``;
		const historyIn = (made: LearnRoom) => readArchive(made.agentId);
		const plain = room("History none");
		await answered(plain);
		assert(conversions(plain).length === 1 && historyIn(plain).length === 0, `a move whose every value stands in a note keeps no history, got ${conversions(plain).length} saves and ${JSON.stringify(historyIn(plain))}`);

		const made = room("History of a summary", [summary(1, ["the rent is 900 euros"], "2026-03-01"), summary(2, ["the rent is 1100 euros"], "2026-03-05")]);
		// Both summaries are read in one call, and the stand-in writes each line as its note: the later rent takes the
		// older note's place, and the older words can be brought back.
		await answered(made);
		reset();
		const rent = kit.notesOf(made.agentId).find((each) => each.text.includes("1100"));
		assert(rent && readArchive(made.agentId).length === 0 && !kit.noteTexts(made.agentId).includes("900 euros"), `the value the later summary replaced leaves: no note says it and no Archived row holds it, got ${JSON.stringify(readArchive(made.agentId))}`);
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made)[0].saveId));
		assert(readArchive(made.agentId).length === 0 && waitingOf(made.agentId).length === 2 && waitingOf(made.agentId).some((each) => each.text.includes("900 euros")), `Undo brings both summaries back, got ${waitingOf(made.agentId).length} waiting`);

		// A note a Memorize kept: a learn's note of the summary's day is newer than the summary, which never changes it.
		const changed = room("History of a note", [summary(1, ["the courier is DHL"], localDay(new Date()))]);
		plantOld(changed.agentId, ["The courier is Hermes."]);
		const courier = kit.notesOf(changed.agentId).find((each) => each.text.includes("Hermes"));
		assert(courier, "the learned note is there");
		model.replyFor = () => ops([{ op: "change", id: courier.id, text: "The courier is DHL.", quote: "FACT the courier is DHL" }]);
		await answered(changed);
		reset();
		assert(kit.noteTexts(changed.agentId).includes("DHL") && inHistory(changed, courier.text.replace(/^-\s+/, ""), courier.id) && historyIn(changed).length === 0, `a note's older value is in History and not in Archived notes, got ${JSON.stringify(historyIn(changed))}`);
	});

	await row("the call names the room's topics, and may tick an open item made after the update started that a summary shows done: never a note, an item from before the update, her item, a pinned one or one newer than the summary; Undo opens it again", async () => {
		const ops = (list: object[]) => `\`\`\`json\n${JSON.stringify({ ops: list })}\n\`\`\``;
		const made = room("Tick", [summary(1, ["the contract went to Dana"], localDay(new Date()))]);
		updateStarted(made);
		kit.said(made, "I still have to send Dana the contract and book the room. The office is in Kiel.");
		kit.answered(made, "Noted.");
		model.replyFor = () => ops([
			{ op: "add", topic: "Active Items", text: "Send Dana the contract", sources: ["M1"] },
			{ op: "add", topic: "Active Items", text: "Book the room", sources: ["M1"] },
			{ op: "add", topic: "Office", text: "The office is in Kiel.", sources: ["M1"] },
		]);
		await kit.learnNow(made);
		reset();
		assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "item", topic: "", text: "- Call Ilse." })).status === 200, "her item saves");
		const noteOf = (words: string) => kit.notesOf(made.agentId).find((each) => each.text.includes(words))!;
		const [dana, booked, kiel, ilse] = ["Send Dana", "Book the room", "Kiel", "Call Ilse"].map(noteOf);
		assert(dana && booked && kiel && ilse, "the room has its items and its note");
		assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${booked.id}`, { pinned: true })).status === 200, "her pin saves");
		let topics = "";
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return "```json\n{\"ops\": []}\n```";
			topics = /## Topics\n\n(.+)/.exec(call.prompt)?.[1] ?? "";
			return summariesFactsReply(call.prompt, [dana, booked, kiel, ilse].map((each) => ({ op: "done", id: each.id, quote: "FACT the contract went to Dana" })));
		};
		await answered(made);
		reset();
		assert(topics.split(" · ").includes("Office"), `the call names the room's topics, got "${topics}"`);
		assert(conversions(made).length === 1 && noteOf("Send Dana")?.status === "done", "an open item the summary shows done is ticked");
		assert(noteOf("Kiel") && noteOf("Book the room")?.status !== "done" && noteOf("Call Ilse")?.status !== "done", "a note, a pinned item and her own item stay as they were");
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made)[0].saveId));
		assert(noteOf("Send Dana")?.status !== "done", "Undo opens it again");

		// An item learned after the summary's day: the summary can't show it done.
		const newer = room("Tick newer", [summary(1, ["the contract went to Dana"], "2026-03-01")]);
		updateStarted(newer);
		kit.said(newer, "I still have to send Dana the contract.");
		kit.answered(newer, "Noted.");
		model.replyFor = () => ops([{ op: "add", topic: "Active Items", text: "Send Dana the contract", sources: ["M1"] }]);
		await kit.learnNow(newer);
		const item = kit.notesOf(newer.agentId).find((each) => each.text.includes("Send Dana"))!;
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt, [{ op: "done", id: item.id, quote: "FACT the contract went to Dana" }]) : "```json\n{\"ops\": []}\n```");
		await answered(newer);
		reset();
		assert(conversions(newer).length === 1 && kit.notesOf(newer.agentId).find((each) => each.id === item.id)?.status !== "done", "an item newer than the summary stays open");

		// An item from before the update is a note by the time the summary is read: a done names no item, and its words stay.
		const before = room("Tick before", [summary(1, ["the contract went to Dana"], localDay(new Date()))]);
		const old = plantOldItem(memoryFile(before.agentId), "- Send Dana the contract.");
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt, [{ op: "done", id: old, quote: "FACT the contract went to Dana" }]) : "```json\n{\"ops\": []}\n```");
		await answered(before);
		reset();
		const was = kit.notesOf(before.agentId).find((each) => each.id === old);
		assert(was?.kind === "fact" && was.status === undefined && was.text === "- Send Dana the contract.", `an item from before the update is a note, not ticked, its words kept, got ${JSON.stringify(was)}`);
	});

	await row("a note over the limit is asked for shorter once, as a learn's is: its shorter notes land, and nothing is cut by code or lost", async () => {
		const long = `The crate list ${"keeps every shelf and its count in order ".repeat(9)}`.trim();
		const made = room("Long notes", [summary(1, ["the crate is green", "the courier is Hermes"])]);
		model.replyFor = (call) => {
			if (call.prompt.includes(SHORTEN_TASK)) return `\`\`\`json\n${JSON.stringify({ notes: [{ for: "L1", texts: ["The crate is green.", "The crate list keeps every shelf in order."] }] })}\n\`\`\``;
			if (!call.prompt.includes(SUMMARIES_TASK)) return "```json\n{\"ops\": []}\n```";
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Crates", text: `${long}.`, quote: "FACT the crate is green" }, { op: "add", topic: "Facts", text: "The courier is Hermes.", quote: "FACT the courier is Hermes" }] })}\n\`\`\``;
		};
		const since = model.learnCalls.length;
		await answered(made);
		const calls = model.learnCalls.slice(since);
		reset();
		assert(calls.length === 2 && calls[1].prompt.includes(SHORTEN_TASK) && calls[1].prompt.includes("keeps every shelf") && !calls[1].prompt.includes("The courier is Hermes."), `one more call, the shorten ask for the long note alone, got ${calls.length}`);
		assert(waitingOf(made.agentId).length === 0 && kit.noteTexts(made.agentId).includes("The crate is green.") && kit.noteTexts(made.agentId).includes("Hermes"), "nothing is lost");
		assert(!kit.noteTexts(made.agentId).includes("keeps every shelf and its count") && kit.notesOf(made.agentId).every((each) => each.text.replace(/^\s*[-*]\s+/, "").length <= 300), "and no note is over the limit");
	});

	await row("an open item the move cuts to one of its tasks keeps every task its change does not name settled inside it, never as a new item; a task named settled, or a ticked item, brings nothing back; Undo brings the item back whole", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("Item tasks", [summary(1, ["the notice on the flat, due 31 Oct 2026, was sent"], "2026-10-20")]);
			const item = itemAfterStart(made, "- Send notice on the flat by 31 Oct 2026. Decide on a Christmas 2027 set-aside of 600 a month. Book the van service for 14 March 2027. Ask Gowago about the residual.");
			const notesBefore = JSON.stringify(kit.notesOf(made.agentId));
			model.replyFor = (call) => replyWith(call.prompt.includes(SUMMARIES_TASK) ? [{ op: "change", id: item, text: "- Ask Gowago about the residual.", quote: "FACT the notice on the flat, due 31 Oct 2026, was sent", settled: settledBy(call.prompt, "the notice on the flat, due 31 Oct 2026, was sent", "Send notice on the flat by 31 Oct 2026.") }] : []);
			await answered(made);
			const open = kit.notesOf(made.agentId).filter((each) => each.kind === "item" && each.status === "open");
			const kept = open.filter((each) => each.text.includes("600") || each.text.includes("14 March 2027"));
			assert(kept.length === 1 && kept[0].id === item && kept[0].text.includes("Gowago") && kept[0].text.includes("Christmas 2027") && kept[0].text.includes("14 March 2027"), `the tasks not named settled go back into the item they were cut from, got ${JSON.stringify(open)}`);
			assert(!open.some((each) => each.text.includes("31 Oct 2026") || (each.id !== item && each.text.includes("Gowago"))), `a task named settled, or one that still stands, comes back as no item, got ${JSON.stringify(open)}`);
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made)[0].saveId));
			assert(JSON.stringify(kit.notesOf(made.agentId)) === notesBefore, "Undo brings the item back whole, and the kept task goes");

			const ticked = room("Item ticked", [summary(1, ["the notice on the flat was sent"], "2026-10-20")]);
			const done = itemAfterStart(ticked, "- Send notice on the flat by 31 Oct 2026. Decide on a Christmas 2027 set-aside of 600 a month.");
			model.replyFor = (call) => replyWith(call.prompt.includes(SUMMARIES_TASK) ? [{ op: "done", id: done, quote: "FACT the notice on the flat was sent" }] : []);
			await answered(ticked);
			const after = kit.notesOf(ticked.agentId);
			assert(after.find((each) => each.id === done)?.status === "done" && !after.some((each) => each.id !== done && each.text.includes("600")), `a ticked item brings nothing back, got ${JSON.stringify(after.filter((each) => each.kind === "item"))}`);
		} finally {
			reset();
		}
	});

	await row("an open item past the note limit keeps her words whatever a change of it says, a long change too: no task of it becomes a note of its own, and no shorten call cuts it", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const ITEM = "- Gather the 2025 tax documents for the accountant. List the debts and the interest paid on each. Decide whether the 4,000 from Aunt Vera is a gift or a repayment. Confirm the partner's income before filing. Send notice on the flat by 31 Oct 2026.";
			const made = room("Long item", [summary(1, ["the notice on the flat, due 31 Oct 2026, was sent", "the tax return is due 30 Nov 2026"], "2026-10-20")]);
			const item = itemAfterStart(made, ITEM);
			model.replyFor = (call) => replyWith(call.prompt.includes(SUMMARIES_TASK) ? [{ op: "change", id: item, text: "- The tax return is due 30 Nov 2026 and is filed in November once the partner's income is confirmed; book the accountant for early November and bring the signed forms.", quote: "FACT the tax return is due 30 Nov 2026", settled: ["Send notice on the flat by 31 Oct 2026."] }] : []);
			await answered(made);
			const notes = kit.notesOf(made.agentId);
			const words = notes.find((each) => each.id === item)?.text ?? "";
			assert(waitingOf(made.agentId).length === 0 && words === ITEM, `the item stays as she wrote it, got ${words}`);
			const facts = notes.filter((each) => each.kind !== "item" && /tax documents|debts|Aunt Vera/.test(each.text));
			assert(facts.length === 0, `no task stands as a note of its own, got ${JSON.stringify(facts.map((each) => each.text))}`);

			// A change of the item that is itself over the limit is not written either: no shorten call cuts it into notes.
			const long = room("Long change", [summary(1, ["the tax return is due 30 Nov 2026"], "2026-10-20")]);
			const other = itemAfterStart(long, "- Gather the 2025 tax documents for the accountant. Confirm the partner's income before filing.");
			const CHANGE = "- The tax return is due 30 Nov 2026 and is filed in November. Gather the 2025 tax documents for the accountant and bring the signed forms. List the debts and the interest paid on each. Decide whether the 4,000 from Aunt Vera is a gift or a repayment. Confirm the partner's income before filing.";
			const since = model.learnCalls.length;
			model.replyFor = (call) => {
				if (call.prompt.includes(SHORTEN_TASK)) return `\`\`\`json\n${JSON.stringify({ notes: [{ for: "L1", texts: ["The tax return is due 30 Nov 2026 and is filed in November.", "Gather the 2025 tax documents and list the debts.", "Decide whether the 4,000 from Aunt Vera is a gift or a repayment."] }] })}\n\`\`\``;
				return replyWith(call.prompt.includes(SUMMARIES_TASK) ? [{ op: "change", id: other, text: CHANGE, quote: "FACT the tax return is due 30 Nov 2026" }] : []);
			};
			await answered(long);
			const after = kit.notesOf(long.agentId);
			assert(after.find((each) => each.id === other)?.text === "- Gather the 2025 tax documents for the accountant. Confirm the partner's income before filing.", `the item stays as she wrote it, got ${after.find((each) => each.id === other)?.text}`);
			assert(!model.learnCalls.slice(since).some((call) => call.prompt.includes(SHORTEN_TASK)) && !after.some((each) => each.kind !== "item" && /Aunt Vera|list the debts/i.test(each.text)), `no shorten call, and no task as a note of its own, got ${JSON.stringify(after.map((each) => [each.kind, each.text]))}`);
		} finally {
			reset();
		}
	});

	await row("an open item's step the change names settled, with its line and a quote from it, leaves it though named without the item's opening words; a part of a step named takes nothing out", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("Lead-in", [summary(1, ["the extension to 30 Nov 2026 is secured"], "2026-10-20")]);
			const item = itemAfterStart(made, "- 2025 Zurich tax return: find the code letter and use its details to secure the extension to 30 Nov 2026. Gather the documents for the accountant.");
			model.replyFor = (call) => replyWith(call.prompt.includes(SUMMARIES_TASK) ? [{ op: "change", id: item, text: "- 2025 Zurich tax return: gather the documents for the accountant; file by 30 Nov 2026.", quote: "FACT the extension to 30 Nov 2026 is secured", settled: settledBy(call.prompt, "the extension to 30 Nov 2026 is secured", "find the code letter and use its details to secure the extension to 30 Nov 2026")  }] : []);
			await answered(made);
			const live = kit.notesOf(made.agentId).filter((each) => each.status !== "done");
			assert(waitingOf(made.agentId).length === 0 && !live.some((each) => each.text.includes("code letter")), `the settled step stays out, got ${JSON.stringify(live.map((each) => each.text))}`);

			const part = room("Part settled", [summary(1, ["the dealer offer of 9,000 for the Aug 2027 sale came in"], "2026-10-20")]);
			const cash = itemAfterStart(part, "- Fix the Aug 2027 cash gap: ask the lender about the residual, line up dealer offers, or end 2026 at ~12k. Book the van service for 14 March 2027.");
			model.replyFor = (call) => replyWith(call.prompt.includes(SUMMARIES_TASK) ? [{ op: "change", id: cash, text: "- Take the dealer offer of 9,000.", quote: "FACT the dealer offer of 9,000 for the Aug 2027 sale came in", settled: settledBy(call.prompt, "the dealer offer of 9,000", "or end 2026 at ~12k") }] : []);
			await answered(part);
			const left = kit.notesOf(part.agentId).filter((each) => each.status !== "done");
			assert(left.find((each) => each.id === cash)?.text === "- Fix the Aug 2027 cash gap: ask the lender about the residual, line up dealer offers, or end 2026 at ~12k. Book the van service for 14 March 2027.", `a part of a step named takes nothing out: the item stays as she wrote it, got ${left.find((each) => each.id === cash)?.text}`);
		} finally {
			reset();
		}
	});

	await row("an open item the reply adds whose words and numbers another open item already holds is not added, and the item keeps her words; a job of its own is, and nothing is lost", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("Item twice", [summary(1, ["the new money goes 35% crypto, 15% gold and 50% ETFs from 2028"], "2026-10-20")]);
			const item = itemAfterStart(made, "- Confirm or adjust the proposed 35/15/50 split. Ask HR about the sickness insurance.");
			const quote = "FACT the new money goes 35% crypto, 15% gold and 50% ETFs from 2028";
			model.replyFor = (call) => replyWith(call.prompt.includes(SUMMARIES_TASK) ? [
				{ op: "add", item: true, topic: "Active Items", text: "- Confirm or adjust the proposed 35/15/50 split.", quote },
				{ op: "change", id: item, text: "- Confirm or adjust the proposed new-money split from 2028: 35% crypto, 15% gold, 50% ETFs.", quote },
			] : []);
			await answered(made);
			const open = kit.notesOf(made.agentId).filter((each) => each.kind === "item" && each.status === "open");
			assert(open.filter((each) => /Confirm or adjust/.test(each.text)).length === 1, `the item the changed one already holds is not added beside it, got ${JSON.stringify(open)}`);
			assert(open.some((each) => each.id === item && each.text === "- Confirm or adjust the proposed 35/15/50 split. Ask HR about the sickness insurance."), `the item keeps her words, got ${JSON.stringify(open)}`);

			assert(open.filter((each) => each.text.includes("Ask HR")).length === 1 && waitingOf(made.agentId).length === 0, `a job of its own is added once, and the summary is taken, got ${JSON.stringify(open)}`);
		} finally {
			reset();
		}
	});

	await row("an old note is rewritten and its parts keep where it came from, while a typed, an edited and a pinned note stay word for word; Undo brings every old note back, and the room is not run again", async () => {
		const made = room("Old notes", []);
		const [split, kept, edited, pinned] = plantOld(made.agentId, ["the courier is Hermes; the budget is 4200 euros", "the office is in Kiel", "the desk is by the door; the lamp is green", "the plant is a fern; it needs water on Mondays"]);
		const [later] = plantToday(made.agentId, ["the gate is green; the fence is blue"]);
		assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "fact", topic: "Old topic", text: "- the car is blue; the bike is red." })).status === 200, "her note saves");
		assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${edited}`, { text: "- the desk is by the window; the lamp is green." })).status === 200, "her edit saves");
		assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${pinned}`, { pinned: true })).status === 200, "her pin saves");
		const notesBefore = JSON.stringify(kit.notesOf(made.agentId));
		const textOf = (id: string) => kit.notesOf(made.agentId).find((each) => each.id === id)?.text;
		const [editedWords, pinnedWords, laterWords] = [textOf(edited), textOf(pinned), textOf(later)];
		const since = model.learnCalls.length;
		// The stand-in splits every note shown to it, so one of hers in the call would be split too.
		const calls = await answered(made);
		const oldCalls = model.learnCalls.slice(since).filter((call) => call.prompt.includes(OLD_NOTES_TASK));
		assert(calls.length === 0 && oldCalls.length === 1 && conversions(made).length === 1, `one call for the old notes and one save, got ${oldCalls.length} calls and ${conversions(made).length} saves`);
		assert(oldCalls[0].prompt.includes(split) && oldCalls[0].prompt.includes(kept) && ![edited, pinned, later].some((id) => oldCalls[0].prompt.includes(`[${id}`)) && !oldCalls[0].prompt.includes("the car is blue"), "the call shows the old notes, never one she typed, edited or pinned, nor one Memorize wrote after the update");
		assert(textOf(later) === laterWords, "a note Memorize wrote after the update stays word for word");
		const budget = kit.notesOf(made.agentId).find((each) => each.text.includes("4200"));
		assert(textOf(split) === "- the courier is Hermes." && budget && budget.id !== split && budget.from === "RC-0001", `the old note is split, and its part keeps where it came from, got ${JSON.stringify(budget)}`);
		assert(textOf(kept) === "- the office is in Kiel" && textOf(edited) === editedWords && textOf(pinned) === pinnedWords && kit.noteTexts(made.agentId).includes("the car is blue; the bike is red."), "a note that keeps the rules, and her typed, edited and pinned notes, stay word for word");
		assert(!readArchive(made.agentId).some((each) => each.why === "history"), "a split loses no value, so it keeps no history");
		assert(conversions(made)[0].record.run.rewritten === 1 && conversions(made)[0].record.run.summaries === undefined, "the save says one old note was rewritten and no summary taken");
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made)[0].saveId));
		assert(JSON.stringify(kit.notesOf(made.agentId)) === notesBefore, "Undo brings every old note back as it was");
		const afterUndo = model.learnCalls.length;
		await answered(made);
		assert(model.learnCalls.length === afterUndo, "and the room is not run again");

		// A reply that rewrites a note she typed, edited or pinned changes none of them, also one she edited in the release
		// before: that kept the summary it came from and marked nothing in the note, so only her edit record says it is hers.
		const hers = room("Old notes hers", []);
		const [old, herEdit, herPin] = plantOld(hers.agentId, ["the courier is Hermes; the budget is 4200 euros", "the desk is by the door; the lamp is green", "the plant is a fern; it needs water on Mondays"]);
		const herEditBefore = plantHersBefore(hers, "the van is grey; it is parked at the depot", "edit");
		assert((await send("PUT", `/api/persistent-agents/${hers.agentId}/memory/entries/${herEdit}`, { text: "- the desk is by the window; the lamp is green." })).status === 200, "her edit saves");
		assert((await send("PUT", `/api/persistent-agents/${hers.agentId}/memory/entries/${herPin}`, { pinned: true })).status === 200, "her pin saves");
		const words = JSON.stringify([herEdit, herPin, herEditBefore].map((id) => kit.notesOf(hers.agentId).find((each) => each.id === id)?.text));
		// Each part names its note in words: a note id in a part's words would be a value nobody said.
		const word = new Map([[herEdit, "desk"], [herPin, "plant"], [herEditBefore, "van"], [old, "courier"]]);
		// The rewrite keeps every value of the old note: one that loses one leaves the note as it was.
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [herEdit, herPin, herEditBefore, old].flatMap((id) => [{ op: "change", id, text: "Rewritten: the courier is Hermes, the budget 4200 euros.", sources: [id] }, { op: "add", topic: "Old topic", text: `Split from the ${word.get(id)} note.`, sources: [id] }]) })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
		const hersSince = model.learnCalls.length;
		await answered(hers);
		const hersOld = model.learnCalls.slice(hersSince).filter((call) => call.prompt.includes(OLD_NOTES_TASK));
		reset();
		assert(hersOld.length === 1 && hersOld[0].prompt.includes(`[${old}`) && ![herEdit, herPin, herEditBefore].some((id) => hersOld[0].prompt.includes(`[${id}`)), "the call shows the old note, never one she edited or pinned, the one edited in the release before included");
		assert(JSON.stringify([herEdit, herPin, herEditBefore].map((id) => kit.notesOf(hers.agentId).find((each) => each.id === id)?.text)) === words && ![herEdit, herPin, herEditBefore].some((id) => kit.noteTexts(hers.agentId).includes(`Split from the ${word.get(id)} note`)), `her edited and pinned notes stay word for word, the one edited in the release before too, and nothing is split from them, got ${kit.noteTexts(hers.agentId)}`);
		assert(kit.notesOf(hers.agentId).find((each) => each.id === old)?.text === "- Rewritten: the courier is Hermes, the budget 4200 euros." && kit.noteTexts(hers.agentId).includes("Split from the courier note"), "the old note beside them is rewritten");
	});

	await row("a rewrite of the old notes changes only an old note and ticks nothing: an open item from before the update is a note by then, with its words, and a done in the reply leaves it as it is", async () => {
		const made = room("Old notes only", []);
		const [old] = plantOld(made.agentId, ["the courier is Hermes"]);
		const [learned] = plantToday(made.agentId, ["the gate is green"]);
		const item = plantOldItem(memoryFile(made.agentId), "- Book the van for the move.");
		// An item with no day of its own, as an old room may hold one.
		const file = memoryFile(made.agentId);
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").split("\n").map((line) => (line.includes(`id=${item} `) ? line.replace(" from=RC-0001", "") : line)).join("\n"));
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		model.replyFor = (call) => replyWith(call.prompt.includes(OLD_NOTES_TASK) ? [
			{ op: "change", id: old, text: "The courier is Hermes.", sources: [old] },
			{ op: "change", id: learned, text: "The gate is red.", sources: [old] },
			{ op: "done", id: item, sources: [old] },
		] : []);
		await answered(made);
		const notes = kit.notesOf(made.agentId);
		assert(notes.find((each) => each.id === old)?.text.endsWith("The courier is Hermes.") && conversions(made).length === 2, `the item became a note, and the old note is rewritten, got ${JSON.stringify(notes)}`);
		assert(notes.find((each) => each.id === learned)?.text === "- the gate is green", `a note that is not old stays word for word, though the reply names an old note as its source, got ${JSON.stringify(notes.find((each) => each.id === learned))}`);
		const was = notes.find((each) => each.id === item);
		assert(was?.kind === "fact" && was.status === undefined && was.text === "- Book the van for the move.", `the old item is a note with its words, not ticked, got ${JSON.stringify(was)}`);
		reset();
	});

	await row("a rewrite of the old notes adds no open item: what it splits off an old note onto the list is a note, in the note's own topic too, and the old item is a note with its words, so the list is empty", async () => {
		const made = room("Old notes split onto the list", []);
		const [old] = plantOld(made.agentId, ["the courier is Hermes; renew the parking permit"]);
		const item = plantOldItem(memoryFile(made.agentId), "- Call the bank about the loan. Order new cups for the café.");
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		// The rewrite reads old notes, the old item among them: it names the list as the topic of a piece it splits off.
		model.replyFor = (call) => replyWith(call.prompt.includes(OLD_NOTES_TASK) ? [
			{ op: "change", id: old, text: "The courier is Hermes.", sources: [old] },
			{ op: "add", topic: "Active Items", text: "Renew the parking permit.", sources: [old] },
		] : []);
		await answered(made);
		reset();
		const doc = loadMemoryDocument(made.agentId, { migrate: false }).doc;
		const listed = doc.topics.filter((topic) => topic.section === "Active Items").flatMap((topic) => topic.entries).filter((entry) => !/Get to know .+: current projects/.test(entry.text));
		assert(listed.length === 0, `the list is empty, got ${JSON.stringify(listed.map((entry) => entry.text))}`);
		const notes = doc.topics.filter((topic) => topic.section !== "Active Items").flatMap((topic) => topic.entries.map((entry) => entry.text));
		assert(notes.some((text) => text.includes("The courier is Hermes.")) && notes.some((text) => text.includes("Renew the parking permit.")) && notes.includes("- Call the bank about the loan. Order new cups for the café.") && doc.topics.flatMap((topic) => topic.entries).find((entry) => entry.id === item)?.kind === "fact", `what the rewrite split off is a note, and the old item is a note with its words, got ${JSON.stringify(notes)}`);
		// A piece placed in the old note's own topic goes there as a note, not onto the list: here General, where a piece
		// no topic fits goes.
		const own = room("Old note split onto the list, own topic", []);
		const [permit] = plantOld(own.agentId, ["the parking permit runs out in May; renew the parking permit"]);
		fs.writeFileSync(memoryFile(own.agentId), fs.readFileSync(memoryFile(own.agentId), "utf-8").replace("### Old topic", "### General"));
		model.replyFor = (call) => replyWith(call.prompt.includes(OLD_NOTES_TASK) ? [
			{ op: "change", id: permit, text: "The parking permit runs out in May.", sources: [permit] },
			{ op: "add", topic: "Active Items", text: "Renew the parking permit.", sources: [permit] },
		] : []);
		await answered(own);
		reset();
		const ownDoc = loadMemoryDocument(own.agentId, { migrate: false }).doc;
		const renew = ownDoc.topics.flatMap((topic) => topic.entries.map((entry) => ({ topic, entry }))).find(({ entry }) => entry.text.includes("Renew the parking permit"));
		assert(renew && renew.topic.section !== "Active Items" && renew.entry.kind === "fact" && ownDoc.topics.every((topic) => topic.section !== "Active Items" || topic.entries.length === 0), `the piece is a note in a topic of notes, and the list is empty, got ${JSON.stringify(renew)}`);
	});

	await row("a stop at each write leaves each summary or its notes, never neither and never both, and the next answer finishes the move with nothing twice", async () => {
		const real = fs.renameSync;
		let stops = 0;
		for (let at = 0; ; at += 1) {
			const made = room(`Stop ${at}`);
			let renames = 0;
			let dead = false;
			let seen = false;
			// From the write it stops at, nothing more reaches the room's files, as in a process that is gone.
			fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
				if (String(to).includes(made.agentId) && renames++ === at) dead = seen = true;
				if (dead && String(to).includes(made.agentId)) throw new Error("the process is gone");
				return real(from, to);
			}) as typeof fs.renameSync;
			syncBuiltinESMExports();
			try {
				await answered(made);
			} finally {
				fs.renameSync = real;
				syncBuiltinESMExports();
			}
			if (!seen) break;
			stops += 1;
			const waiting = waitingOf(made.agentId).length;
			const notes = kit.noteTexts(made.agentId);
			for (const word of ["Hermes", "4200"]) {
				const [noted, waits] = [notes.includes(word), waitingOf(made.agentId).some((each) => each.text.includes(word))];
				assert(noted !== waits, `stopped at write ${at}: "${word}" is in a summary or a note, never neither and never both (${waiting} summaries wait, noted ${noted})`);
			}
			await answered(made);
			const once = (word: string) => kit.noteTexts(made.agentId).split(word).length === 2;
			assert(waitingOf(made.agentId).length === 0 && once("Hermes") && once("4200") && lines(made).length === 1, `stopped at write ${at}: the next answer finishes the move, each fact once, with one line`);
		}
		assert(stops >= 2, `the run writes more than once, stopped ${stops} times`);
	});

	await row("a save that landed before a stop counts in the move's one line at the next answer, which pays only for the summary left", async () => {
		// Each summary a call of its own, so the first save lands before the second call.
		const made = room("Line", [alone(1, ["the courier is Hermes"]), alone(2, ["the budget is 4200 euros"])]);
		setMemoryApplyCutForTests("after-memory");
		await answered(made);
		setMemoryApplyCutForTests(null);
		assert(kit.noteTexts(made.agentId).includes("Hermes") && !waitingOf(made.agentId).some((each) => each.text.includes("Hermes")) && lines(made).length === 0, "the first summary's notes landed, the line did not");
		const calls = firstAsks(await answered(made));
		assert(calls.length === 1 && summaryShownIn(calls[0].prompt).includes("4200"), `the next answer calls for the summary left only, got ${calls.length}`);
		assert(waitingOf(made.agentId).length === 0 && lines(made).length === 1 && lines(made)[0].roomChange.summaries === 2, `and puts in the one line, for both summaries, got ${JSON.stringify(lines(made))}`);
	});

	await row("a learn she asks for while the update works runs between two summaries, not after the update, and the update then goes on to its end", async () => {
		const made = room("Learn meanwhile", [alone(1, ["the courier is Hermes"]), alone(2, ["the budget is 4200 euros"]), alone(3, ["the office is in Kiel"])]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : call.prompt.includes(LEARN_TASK) ? factsReply(call.prompt) : "```json\n{\"ops\": []}\n```");
		model.holdIf = (call) => call.prompt.includes(SUMMARIES_TASK) && summaryShownIn(call.prompt).includes("Hermes");
		const since = model.learnCalls.length;
		const going = answered(made);
		const until = Date.now() + 60_000;
		while (model.held.length === 0) {
			assert(Date.now() < until, "the first summary's call goes out");
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		kit.said(made, "keep: FACT the gate code is 4411.");
		kit.answered(made, "Noted.");
		kit.learn.requestLearn(made.agentId, made.threadId, "now");
		model.holdIf = () => false;
		model.letHeldGo();
		await going;
		await kit.learn.learnsSettledForTests();
		await convert.summariesSettledForTests();
		// A summaries call is a learn's call over the summaries: its own line tells it apart.
		const calls = model.learnCalls.slice(since).map((call) => (call.prompt.includes(SUMMARIES_TASK) ? summaryShownIn(call.prompt).match(/Hermes|4200|Kiel/)?.[0] ?? "summary" : call.prompt.includes(LEARN_TASK) ? "learn" : "other"));
		reset();
		assert(calls.indexOf("learn") >= 0 && calls.indexOf("learn") < calls.indexOf("Kiel"), `her learn goes before the last summary's call, got ${calls.join(", ")}`);
		assert(kit.noteTexts(made.agentId).includes("the gate code is 4411") && waitingOf(made.agentId).length === 0 && lines(made).filter((item) => item.roomChange.upgrade).length === 1, `her note is saved, every summary moved, and the update has its one line, got ${kit.noteTexts(made.agentId)} and ${lines(made).length} lines after ${calls.join(", ")}`);
	});

	await row("Forget of the chat while the call runs saves nothing", async () => {
		const made = room("Forget");
		const before = notesNow(made);
		model.holdIf = () => true;
		convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
		await waitUntil(() => model.held.length === 1, "the call goes out");
		kit.pa.writePersistentAgentMementoBoundary(made.agentId, made.threadId, new Date(), { runtimeCwd: cwd });
		model.letHeldGo();
		await convert.summariesSettledForTests();
		assert(conversions(made).length === 0 && notesNow(made) === before && waitingOf(made.agentId).length === 2, "the run saves nothing, and the summaries stay as Forget leaves them");
		reset();
	});

	await row("her archive while a summary's call runs is no try: three in a row leave its tries as they were and her archives stay, and the move goes on at once, the model moving the summary, nothing split by code", async () => {
		const made = room("Cut by her archive", [summary(1, ["the courier is Hermes"])]);
		const ids = plantToday(made.agentId, ["the gate is green", "the fence is blue", "the door is red"]);
		const triesOf = () => {
			const file = path.join(createPersistentAgentInstance(made.agentId).runtimeDir(), "summaries-to-notes.json");
			const [record] = Object.values(JSON.parse(fs.readFileSync(file, "utf-8")).summaries) as Array<{ calls: number }>;
			return record;
		};
		model.holdIf = () => true;
		convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
		for (const [n, id] of ids.entries()) {
			await waitUntil(() => model.held.length === 1, `call ${n + 1} goes out`);
			// Only the call out now counts: no cut before it cost a try.
			assert(conversions(made).length === 0 && triesOf().calls === 1, `call ${n + 1} is the summary's first try, got ${JSON.stringify(triesOf())}`);
			assert((await send("DELETE", `/api/persistent-agents/${made.agentId}/memory/entries/${id}`)).status === 200, "her archive saves while the call runs");
			// Letting a held call go stops the holding: the next call, of the move going on, is held again but the last.
			model.letHeldGo();
			if (n < ids.length - 1) model.holdIf = () => true;
		}
		await convert.summariesSettledForTests();
		reset();
		const [save] = conversions(made);
		assert(conversions(made).length === 1 && save.record?.run?.split === 0 && (save.record?.run?.byModel ?? 0) > 0 && kit.noteTexts(made.agentId).includes("Hermes") && waitingOf(made.agentId).length === 0, `the move goes on with no answer of hers, and the model moves the summary, got ${conversions(made).length} saves, ${JSON.stringify(save?.record?.run)}`);
		assert(ids.every((id) => !kit.notesOf(made.agentId).some((each) => each.id === id)), "her three archives stay");
	});

	await row("her edit, pin or add while a summary's call runs cuts nothing: the model's notes land and her change stays word for word", async () => {
		for (const by of ["edit", "pin", "add"] as const) {
			const made = room(`Her ${by} meanwhile`, [summary(1, ["the gym is Olympia", "the courier is Hermes"], localDay(new Date()))]);
			const [gym] = plantToday(made.agentId, ["The gym is Titan."]);
			// The reply changes the gym note to the summary's words.
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: indexedId(call.prompt, "Titan") ?? gym, text: "The gym is Olympia.", quote: "FACT the gym is Olympia" }, { op: "add", topic: "Post", text: "The courier is Hermes.", quote: "FACT the courier is Hermes" }] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
			model.holdIf = () => true;
			convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
			await waitUntil(() => model.held.length === 1, "the call goes out");
			const url = `/api/persistent-agents/${made.agentId}/memory/entries`;
			const saved = by === "edit" ? await send("PUT", `${url}/${gym}`, { text: "The gym is Titan, open till ten." })
				: by === "pin" ? await send("PUT", `${url}/${gym}`, { pinned: true })
				: await send("POST", url, { kind: "fact", topic: "Sport", newTopic: true, text: "The pool is Aqua." });
			assert(saved.status === 200, `her ${by} saves while the call runs, got ${saved.status}`);
			const hers = kit.notesOf(made.agentId).map((each) => `${each.id} ${each.text}`).filter((line) => (by === "add" ? /Aqua/ : /Titan/).test(line));
			model.holdIf = () => false;
			model.letHeldGo();
			await convert.summariesSettledForTests();
			reset();
			const [save] = conversions(made);
			const now = kit.notesOf(made.agentId).map((each) => `${each.id} ${each.text}`);
			assert(conversions(made).length === 1 && save.record?.run?.split === 0 && kit.noteTexts(made.agentId).includes("The courier is Hermes."), `${by}: the model's notes land, nothing split by code, got ${conversions(made).length} saves, ${JSON.stringify(save?.record?.run)}`);
			assert(hers.every((line) => now.includes(line)), `${by}: her change stays word for word, got ${JSON.stringify(now)}`);
		}
	});

	await row("older information never replaces newer, and a change to a note of hers stands as a note beside it", async () => {
		const made = room("Newer", [summary(1, ["the rent is 900 euros"], "2026-03-01")]);
		kit.said(made, "The rent is 1100 euros.");
		kit.answered(made, "Noted.");
		model.replyFor = () => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Home", text: "The rent is 1100 euros.", sources: ["M1"] }] })}\n\`\`\``;
		await kit.learnNow(made);
		const note = kit.notesOf(made.agentId)[0];
		assert(note, "a newer note is there");
		model.replyFor = () => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: note.id, text: "The rent is 900 euros.", quote: "FACT the rent is 900 euros" }] })}\n\`\`\``;
		await answered(made);
		assert(kit.notesOf(made.agentId).find((each) => each.id === note.id)?.text.includes("1100"), "the newer note keeps its words");
		assert(!kit.noteTexts(made.agentId).includes("900"), "and the older value stands beside no note");
		reset();

		const hers = room("Hers", [summary(1, ["the gym is Olympia"], localDay(new Date()))]);
		assert((await send("POST", `/api/persistent-agents/${hers.agentId}/memory/entries`, { kind: "fact", topic: "Sport", newTopic: true, text: "The gym is Titan." })).status === 200, "her note saves");
		const gym = kit.notesOf(hers.agentId).find((each) => each.text.includes("Titan"))!;
		model.replyFor = () => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: gym.id, text: "The gym is Olympia.", quote: "FACT the gym is Olympia" }] })}\n\`\`\``;
		await answered(hers);
		assert(kit.notesOf(hers.agentId).find((each) => each.id === gym.id)?.text === gym.text, "her note keeps her words");
		assert(kit.notesOf(hers.agentId).some((each) => each.id !== gym.id && each.text.includes("The gym is Olympia.")) && readHeldChanges(hers.agentId).length === 0, "and the summary's words stand as a note beside it");
		reset();

		// The same for notes she added or edited in the release before, which only her records say are hers.
		const before = room("Hers before", [summary(1, ["the gym is Olympia", "the pool is Aqua"], localDay(new Date()))]);
		const added = plantHersBefore(before, "The gym is Titan.", "add");
		const edited = plantHersBefore(before, "The pool is Nemo.", "edit");
		const wordsBefore = JSON.stringify([added, edited].map((id) => kit.notesOf(before.agentId).find((each) => each.id === id)?.text));
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: added, text: "The gym is Olympia.", quote: "FACT the gym is Olympia" }, { op: "change", id: edited, text: "The pool is Aqua.", quote: "FACT the pool is Aqua" }] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
		await answered(before);
		const notesBefore = kit.notesOf(before.agentId);
		assert(JSON.stringify([added, edited].map((id) => notesBefore.find((each) => each.id === id)?.text)) === wordsBefore, `the notes she added and edited in the release before keep her words, got ${kit.noteTexts(before.agentId)}`);
		assert(["The gym is Olympia.", "The pool is Aqua."].every((words) => notesBefore.some((each) => ![added, edited].includes(each.id) && each.text.includes(words))), "and the summary's words stand as notes beside them");
		reset();
	});

	await row("a still-open line becomes a note, never an open item; the session arc is never a note's source", async () => {
		const parked = "Ask the landlord about the second cellar.";
		const made = room("Parked once", [blockOf({ date: "2026-06-02", title: "Cellar", arc: "We settled the café's opening hours.", body: ["The café opens at 7:00 on weekdays."], parked: [parked] }, 0)]);
		// The reply makes the parked line an item, and a note from the arc. A summary is text the room read: an item from it
		// is a note.
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [
			{ op: "add", topic: "Active Items", item: true, text: parked, quote: "Ask the landlord about the second cellar" },
			{ op: "add", topic: "Opening hours", item: false, text: "The café's opening hours were settled.", quote: "We settled the café's opening hours" },
			{ op: "add", topic: "Opening hours", item: false, text: "The café opens at 7:00 on weekdays.", quote: "The café opens at 7:00 on weekdays" },
		] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
		await answered(made);
		reset();
		const notes = kit.notesOf(made.agentId);
		const cellar = notes.filter((each) => /cellar/i.test(each.text));
		assert(cellar.length === 1 && cellar[0].kind === "fact" && !notes.some((each) => each.kind === "item" && each.status === "open"), `the parked line is one note and no open item, got ${JSON.stringify(cellar)}`);
		assert(!kit.noteTexts(made.agentId).includes("hours were settled") && kit.noteTexts(made.agentId).includes("7:00"), `no note rests on the arc, and the body's note stands, got ${kit.noteTexts(made.agentId)}`);
	});

	await row("a note is never refused for its meaning: one that drops a stop or a refusal of its line is taken as written, as a learn's would be; its line goes nowhere else unless it holds figures no note says", async () => {
		const lines = [
			"Investing stays paused until after the move.",
			"She asked for a calendar export; the assistant cannot do that.",
			"Writing the order file to the shared drive was blocked, and retrying it was ruled out.",
			"Savings, pension and fund together are about 30k today, 27k in December and 54k at the end of 2027.",
		];
		const made = room("Opposite", [blockOf({ date: "2026-07-01", title: "Money", arc: "We went through the money.", body: lines }, 0)]);
		// Every reply turns the first three lines around; the last note leaves its figures out, as a learn may.
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [
			{ op: "add", topic: "Money", text: "She plans to invest the surplus after the move.", quote: "Investing stays paused until after the move" },
			{ op: "add", topic: "Calendar", text: "A calendar export should be done with the assistant.", quote: "She asked for a calendar export" },
			{ op: "add", topic: "Active Items", item: true, text: "Write the order file to the shared drive.", quote: "Writing the order file to the shared drive was blocked" },
			{ op: "add", topic: "Money", text: "The projections cover savings, pension and fund.", quote: "Savings, pension and fund together are about" },
		] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
		await answered(made);
		reset();
		const notes = kit.notesOf(made.agentId);
		const texts = notes.map((each) => each.text).join("\n");
		const wrote = ["She plans to invest the surplus after the move.", "A calendar export should be done with the assistant.", "Write the order file to the shared drive.", "The projections cover savings, pension and fund."];
		const absent = wrote.filter((text) => !texts.includes(text));
		assert(absent.length === 0, `each note stands as the model wrote it, missing ${absent.join(" | ")} in ${texts}`);
		const archived = readArchive(made.agentId).map((each) => each.text).join("\n");
		const filed = lines.map((line) => line.replace(/\.$/, "")).filter((words) => archived.includes(words));
		// The figures line: its note leaves the figures out, so the line is in Archived notes, where Bring back finds them.
		assert(filed.length === 1 && filed[0].startsWith("Savings, pension and fund"), `only the line with figures no note says is in Archived notes too, got ${filed.join(" | ")}`);
	});

	await row("a note that keeps its line's stop or refusal in other words is taken: cannot and unable, paused and on hold", async () => {
		const made = room("Same stop", [blockOf({ date: "2026-07-02", title: "Hold", arc: "We went through the plans.", body: ["Investing stays paused until after the move.", "The assistant cannot send faxes."] }, 0)]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [
			{ op: "add", topic: "Money", text: "Investing is on hold until after the move.", quote: "Investing stays paused until after the move" },
			{ op: "add", topic: "Tools", text: "The assistant is unable to send faxes.", quote: "The assistant cannot send faxes" },
		] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
		await answered(made);
		reset();
		const texts = kit.noteTexts(made.agentId);
		assert(texts.includes("on hold until after the move") && texts.includes("unable to send faxes") && !texts.includes("stays paused"), `the model's notes stand, got ${texts}`);
	});

	await row("code writes no heading alone, table row or ruling as a note, and no topic of the summary's title; what no note takes of a table or a list is in Archived notes, each month with its figure; the model's notes and topics stand as written", async () => {
		const months = ["Nov 2026", "Dec 2026", "Jan 2027", "Feb 2027", "Mar 2027", "Apr 2027", "May 2027", "Jun 2027", "Jul 2027", "Aug 2027", "Sep 2027", "Oct 2027", "Nov 2027", "Dec 2027"];
		const items = Array.from({ length: 12 }, (_, at) => `Shelf ${at + 1} holds ${(at + 1) * 11} boxes of the spring stock.`);
		const title = "Working session about the revised savings path and the spring stock of the";
		const block = [
			`### RC-0001 | 2026-10-20 | ${title}`,
			"<!-- rc_metadata: checkpoint_id=cp_1; session_id=s_1; conversation_id=gone_1; density=normal; model=x/y -->",
			"",
			"**Session arc:** We went through the savings path.",
			"",
			"**Body:**",
			"- Revised path (month-end):",
			"",
			"| Month | Savings |",
			"| --- | --- |",
			...months.map((month, at) => `| ${month} | ${(6.1 + at / 10).toFixed(1)}k |`),
			"",
			"- Spring stock by shelf:",
			...items.map((item) => `  - ${item}`),
			"",
			"**Parked:** None",
		].join("\n");
		for (const way of ["code", "model"] as const) {
			const made = room(`Shape ${way}`, [block]);
			// The model keeps nothing, or writes a heading and a raw table row as notes: either way no note is written of it.
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? (way === "code" ? "```json\n{\"ops\": []}\n```" : `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: title, text: "Revised path (month-end):", quote: "Revised path (month-end)" }, { op: "add", topic: title, text: "| Nov 2026 | 6.1k |", quote: "Nov 2026 6.1k" }] })}\n\`\`\``) : "```json\n{\"ops\": []}\n```");
			await answered(made);
			reset();
			const notes = kit.notesOf(made.agentId).filter((each) => each.kind !== "item");
			const texts = notes.map((each) => each.text);
			assert(texts.every((text) => /^- \S/.test(text)), `${way}: every note is a bullet, got ${texts.filter((text) => !/^- /.test(text)).join(" | ")}`);
			// Code writes none; what the model writes stands as written, as a learn's notes do.
			if (way === "code") assert(!texts.some((text) => /:\s*$/.test(text) || /^-\s*\|/.test(text) || /---/.test(text)), `${way}: no heading alone, table row or ruling is a note, got ${texts.join(" | ")}`);
			const archived = readArchive(made.agentId).map((entry) => entry.text);
			assert(months.every((month, at) => archived.some((text) => text.includes(month) && text.includes(`${(6.1 + at / 10).toFixed(1)}k`))), `${way}: each month is in Archived notes with its figure, got ${archived.join(" | ")}`);
			assert(items.every((item) => archived.some((text) => text.includes(item.replace(/\.$/, "")))), `${way}: each shelf of the list is in Archived notes, got ${archived.join(" | ")}`);
			const topics = loadMemoryDocument(made.agentId, { migrate: false }).doc.topics.map((topic) => topic.title);
			if (way === "code") assert(!topics.some((topic) => title.startsWith(topic) && topic.length > 12), `${way}: no topic is the summary's title, got ${topics.join(", ")}`);
		}
	});

	await row("Undo of a whole move gives back the summaries and the notes byte for byte, the waiting summaries' layout too, and leaves no empty topic", async () => {
		const made = room("Undo exact", []);
		const file = memoryFile(made.agentId);
		const text = fs.readFileSync(file, "utf-8");
		const at = text.search(/^## Recent Context\s*$/m);
		const after = text.slice(at).replace(/^## Recent Context\s*$/m, "");
		const next = after.search(/^## /m);
		// Two blank lines under the heading, as a real room of the release before has them.
		fs.writeFileSync(file, `${text.slice(0, at)}## Recent Context\n\n\n${[summary(1, ["the courier is Hermes"]), summary(2, ["the budget is 4200 euros"])].join("\n\n")}\n${next >= 0 ? `\n${after.slice(next)}` : ""}`);
		plantOld(made.agentId, ["The shop opens at 8:00; the bakery delivers at 6:30; the courier comes at noon"]);
		const before = loadMemoryDocument(made.agentId, { migrate: false }).doc;
		// Each note under a topic of its own, which the move makes, and the old note's parts under a new topic too.
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt).replace(/"topic":\s*"[^"]*"/g, `"topic": "Topic ${call.prompt.includes("Hermes") ? "courier" : "budget"}"`) : call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt).replaceAll('"Old topic"', '"Opening times"') : "```json\n{\"ops\": []}\n```");
		await answered(made);
		reset();
		assert(waitingOf(made.agentId).length === 0 && kit.noteTexts(made.agentId).includes("Hermes") && loadMemoryDocument(made.agentId, { migrate: false }).doc.topics.some((topic) => topic.title === "Opening times"), "the move ran, and rewrote the old note");
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made).at(-1)!.saveId));
		const back = loadMemoryDocument(made.agentId, { migrate: false }).doc;
		assert(back.recentContext === before.recentContext, `the summaries come back byte for byte, layout too, got ${JSON.stringify(back.recentContext.slice(0, 80))} for ${JSON.stringify(before.recentContext.slice(0, 80))}`);
		// A new room's placeholder paragraph is no note, and its first save drops it: a room of the release before has none.
		const placeholder = (words: string) => words.startsWith("Durable understanding is still forming");
		const topics = (doc: typeof back) => JSON.stringify(doc.topics.filter((topic) => !(topic.entries.length > 0 && topic.entries.every((entry) => placeholder(entry.text)))).map((topic) => [topic.section, topic.title, topic.entries.map((entry) => entry.text)]));
		assert(topics(back) === topics(before), `the topics and notes come back as they were, no empty topic, got ${topics(back)} for ${topics(before)}`);
	});

	await row("an old long note with no mark of where it came from is rewritten into notes under the limit that keep all its values; the same note pinned stays the same bytes", async () => {
		const parts = ["The Harbour branch opens at 7:30 on weekdays and 9:00 on Saturdays", "the Viertel branch takes deliveries from Nordfrisch every Tuesday before 6:00", "the cold room in the Neustadt cellar holds 1,800 litres and keeps 4 degrees", "the spare keys for all four branches are kept in the red box in the back office of the Harbour branch", "the cleaning company Glanzwerk comes on the 1st and 15th of each month at 20:00", "the staff party is planned for 12 December 2026 at the boathouse"];
		const long = parts.join("; ");
		assert(long.length > 450, `the note is long, ${long.length}`);
		for (const pinned of [false, true]) {
			const made = room(`No mark ${pinned ? "pinned" : "free"}`);
			const [id] = plantOld(made.agentId, [long]);
			const file = memoryFile(made.agentId);
			// As a note the file held before notes had records: no summary named, nothing to say whose it is.
			fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(new RegExp(`(<!-- e: id=${id} [^\n]*?) from=RC-0001`), pinned ? "$1 pinned=true" : "$1"));
			const before = kit.notesOf(made.agentId).find((each) => each.id === id)!;
			assert(!before.from && before.pinned === pinned, `planted as the release before left it, got ${JSON.stringify(before)}`);
			model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? oldNotesSplitReply(call.prompt) : summariesFactsReply(call.prompt));
			await answered(made);
			reset();
			const notes = kit.notesOf(made.agentId);
			if (pinned) {
				assert(JSON.stringify(notes.find((each) => each.id === id)) === JSON.stringify(before), `the pinned note stays the same bytes, got ${JSON.stringify(notes.find((each) => each.id === id))}`);
				continue;
			}
			const texts = notes.map((each) => each.text).join("\n");
			const values = ["7:30", "9:00", "Nordfrisch", "6:00", "1,800", "4 degrees", "red box", "Glanzwerk", "20:00", "12 December 2026"];
			assert(notes.every((each) => each.text.replace(/^\s*[-*]\s+/, "").length <= 300) && values.every((value) => texts.includes(value)), `the note is rewritten under the limit and keeps every value, got ${texts}`);
		}
	});

	await row("a later value said in other words stays beside the older note though a big topic of the room shares more words with the summary: after the move the room says 15,000 once and 12,000 once, in the older-dated note, with no Archived row", async () => {
		const { made, bench } = benchIn("Crowded", 12);
		// The model files every line it is shown under one big topic, the budget under its own; it changes a note only when the call shows it.
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? "```json\n{\"ops\": []}\n```" : moveReply(call.prompt, (op) => {
			if (!op.text?.includes("budget")) return op.item ? op : { ...op, topic: "Branches" };
			const id = op.text.startsWith("Nina raised") ? indexedId(call.prompt, "summer campaign has a budget") : undefined;
			return id ? { op: "change", id, text: op.text, quote: op.quote } : { ...op, topic: "Summer campaign" };
		}));
		await answered(made);
		reset();
		const texts = kit.notesOf(made.agentId).map((each) => each.text);
		// "Nina raised ... to 15,000" is not the older note's words with one value different: the older stays beside it,
		// older-dated, and nothing goes to Archived notes.
		const archived = readArchive(made.agentId).filter((each) => each.text.includes("12,000"));
		const notes = kit.notesOf(made.agentId);
		const older = notes.find((each) => each.text.includes("12,000"));
		const newer = notes.find((each) => each.text.includes("15,000"));
		assert(texts.filter((text) => text.includes("15,000")).length === 1 && texts.filter((text) => text.includes("12,000")).length === 1 && (older?.learned ?? "") < (newer?.learned ?? "") && archived.length === 0, `15,000 once, 12,000 once and older-dated, none archived, got ${texts.filter((text) => /12,000|15,000/.test(text)).join(" | ")} / ${archived.length} in Archived notes`);
		benchHolds(made, bench, "crowded");
	});

	await row("a part a usable reply leaves out costs no further call: it is in Archived notes as the summary says it", async () => {
		const made = room("Left out", [blockOf({ date: "2026-03-11", title: "Layout", arc: "We went through the layout.", body: ["The courier is Hermes.", "We checked that the report layout uses the same names as the other documents.", "Hi again, thanks for waiting."] }, 0)]);
		// The reply takes the courier and neither lists nor takes the other two.
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Suppliers", text: "The courier is Hermes.", quote: "The courier is Hermes" }] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
		const calls = await answered(made);
		reset();
		assert(calls.filter((call) => call.prompt.includes(SUMMARIES_TASK)).length === 1, `one call for the summary, got ${calls.length}`);
		const notes = kit.noteTexts(made.agentId);
		assert(notes.includes("The courier is Hermes") && !notes.includes("report layout") && !notes.includes("thanks for waiting") && keptText(made).includes("report layout uses the same names"), `only the courier is a note, and the rest is in Archived notes, got ${notes}`);
		assert(waitingOf(made.agentId).length === 0, "and the summary is taken");
	});

	await row("a note that says word for word what a note in the room says is written once; one that differs by a word or a scope stays, and a later negation replaces the older note, with no Archived row", async () => {
		const day = (n: number) => `2026-0${n}-10`;
		const blocks = (first: string[], second: string[]) => [blockOf({ date: day(3), title: "Summary 3", arc: "We went through the list.", body: first }, 2), blockOf({ date: day(7), title: "Summary 7", arc: "We went through the list.", body: second }, 6)];
		const narration = "We checked that the report layout uses the same names as the other documents.";
		const rule = "Nina prefers a phone call to an email for anything urgent.";
		const first = [narration, rule, "Answer a complaint within one working day, always by name.", "The offer for the Oldenburg branch is approved."];
		const second = [narration, rule, "Answer a wholesale complaint within two working days, always by name.", "The offer for the Oldenburg branch is not approved."];
		for (const by of ["model"] as const) {
			const made = room(`Said once ${by}`, blocks(first, second));
			// The model writes each part it is shown as its note, word for word.
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveReply(call.prompt) : "```json\n{\"ops\": []}\n```");
			await answered(made);
			reset();
			const notes = kit.noteTexts(made.agentId);
			const said = (words: string) => notes.split("\n").filter((line) => line.includes(words.replace(/\.$/, ""))).length;
			assert(said(narration) === 1, `${by}: the narration both summaries say word for word is one note, got ${said(narration)} in ${notes}`);
			assert(said(rule) === 1, `${by}: the rule both summaries say word for word is one note, got ${said(rule)} in ${notes}`);
			for (const line of [...first.slice(2, 3), ...second.slice(2)]) assert(said(line) >= 1, `${by}: "${line}" stays, got ${notes}`);
			// The later summary turns the offer down: its words replace the older note, which leaves.
			const archived = readArchive(made.agentId).map((each) => each.text).join("\n");
			assert(said("The offer for the Oldenburg branch is approved") === 0 && said("not approved") === 1 && !archived.includes("Oldenburg branch is approved"), `${by}: "not approved" stands once and "approved" is nowhere, got ${notes} / ${archived}`);
		}
	});

	await row("each note the move writes is named in its summary's save with that summary's title and day, as the model's; a part no note takes is in Archived notes, named in no list", async () => {
		const made = room("Where from", [blockOf({ date: "2026-04-10", title: "Supplier week", arc: "We went through the suppliers.", body: ["The courier is Hermes.", "The bakery delivers at 6:30."] }, 0)]);
		// The reply takes the courier and leaves the bakery out: the bakery's part goes to Archived notes.
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Suppliers", text: "The courier is Hermes.", quote: "The courier is Hermes" }] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
		await answered(made);
		reset();
		const notes = kit.notesOf(made.agentId);
		const courier = notes.find((note) => note.text.includes("courier is Hermes"));
		const bakery = notes.find((note) => note.text.includes("bakery delivers at 6:30"));
		assert(courier && !bakery && keptText(made).includes("The bakery delivers at 6:30."), `the courier is a note and the bakery is in Archived notes, got ${kit.noteTexts(made.agentId)}`);
		const listed = conversions(made).flatMap((save) => save.record.run?.notes ?? []);
		assert(JSON.stringify(listed.find((each: { id: string }) => each.id === courier!.id)) === JSON.stringify({ id: courier!.id, title: "Supplier week", date: "2026-04-10", by: "model" }), `the courier's note is named as the model's, got ${JSON.stringify(listed)}`);
		assert(listed.length === 1 && listed.every((each: { by: string }) => each.by === "model"), `only the model's note is listed, got ${JSON.stringify(listed)}`);
	});

	await row("a change to a note of hers keeps its words beside it in a room full of her notes, also when she edited the note while the call ran", async () => {
		for (const editedMeanwhile of [false, true]) {
			const made = room(`Full of hers ${editedMeanwhile}`, [summary(1, ["the gym is Olympia"], localDay(new Date()))]);
			const hers = async (text: string) => assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "fact", topic: "Sport", text, newTopic: kit.notesOf(made.agentId).length === 0 })).status === 200, "her note saves");
			await hers("The gym is Titan.");
			const gym = kit.notesOf(made.agentId).find((each) => each.text.includes("Titan"))!.id;
			for (let n = 0; n < 60; n++) await hers(`Shelf ${n} holds ${"paper and boxes and pens, ".repeat(32)}and no more.`);
			// The room's own note, until she edits it.
			if (editedMeanwhile) fs.writeFileSync(memoryFile(made.agentId), fs.readFileSync(memoryFile(made.agentId), "utf-8").replace(new RegExp(`(<!-- e: id=${gym} [^\\n]*?) origin=you`), "$1"));
			writePersistentRoomMaintenanceSettings(made.agentId, { memoryBudgetTokens: MEMORY_BUDGET_MIN_TOKENS, memoryBudgetSettled: true });
			assert(memoryBudgetState(made.agentId, loadMemoryDocument(made.agentId, { migrate: "in-memory" }).doc).overBudget, "the room is over its budget");
			assert((kit.notesOf(made.agentId).find((each) => each.id === gym)?.origin === "you") === !editedMeanwhile, "whose note it is at the start");
			model.replyFor = () => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: gym, text: "The gym is Olympia.", quote: "FACT the gym is Olympia" }] })}\n\`\`\``;
			model.holdIf = () => editedMeanwhile;
			convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
			if (editedMeanwhile) {
				await waitUntil(() => model.held.length === 1, "the call goes out");
				assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${gym}`, { text: "- The gym is Titan, her words." })).status === 200, "her edit saves while the call runs");
				model.letHeldGo();
			}
			await convert.summariesSettledForTests();
			reset();
			assert(waitingOf(made.agentId).length === 0 && kit.notesOf(made.agentId).find((each) => each.id === gym)?.text.includes("Titan"), "the summary was taken, and her note keeps her words");
			const beside = kit.notesOf(made.agentId).some((each) => each.id !== gym && each.text.includes("The gym is Olympia.")) || readArchive(made.agentId).some((each) => each.text.includes("The gym is Olympia."));
			assert(beside && readHeldChanges(made.agentId).length === 0, `the summary's words are kept beside her note, in the notes or moved out to the archive, got ${kit.noteTexts(made.agentId).slice(0, 300)}`);
		}
	});

	await row("over its budget a save, the move's or a learn's, archives no note she typed, edited or pinned while another can go; with only hers left nothing of hers is archived and the room stays over its budget", async () => {
		const meta = (agentId: string, id: string, field: string) => fs.writeFileSync(memoryFile(agentId), fs.readFileSync(memoryFile(agentId), "utf-8").replace(new RegExp(`(<!-- e: id=${id} [^\\n]*?) -->`), `$1 ${field} -->`));
		const older = (agentId: string, ids: string[]) => { for (const id of ids) fs.writeFileSync(memoryFile(agentId), fs.readFileSync(memoryFile(agentId), "utf-8").replace(new RegExp(`(<!-- e: id=${id} [^\\n]*?)saved=2026-09-15`), "$1saved=2025-01-01")); };
		const bulk = Array.from({ length: 400 }, (_, k) => `Old note ${k}: the desk settled a small point about account ${k} long ago, with a reference nobody asks about.`);
		const budgetOut = (agentId: string) => readArchive(agentId).filter((each) => each.why === "budget").map((each) => entryBaseId(each.id));
		for (const by of ["move", "learn"] as const) {
			const made = room(`Hers last ${by}`, [summary(1, ["the courier is Hermes"])]);
			const typedBefore = plantHersBefore(made, "Her own: the vault code changes monthly.", "add");
			const edited = plantHersBefore(made, "Her edit: the spare key is with Ola.", "edit");
			const [typed, pinned] = plantOld(made.agentId, ["Typed by her: the plants need water on Mondays.", "Pinned: the alarm is set at eight."]);
			meta(made.agentId, typed, "origin=you");
			meta(made.agentId, pinned, "pinned=true");
			// Hers are the oldest notes, so they rank lowest.
			older(made.agentId, [typedBefore, edited, typed, pinned]);
			plantOld(made.agentId, bulk);
			writePersistentRoomMaintenanceSettings(made.agentId, { memoryBudgetTokens: MEMORY_BUDGET_MIN_TOKENS, memoryBudgetSettled: true });
			if (by === "move") await answered(made);
			else {
				// The move first, then a learn of the chat over the same full memory.
				await answered(made);
				kit.said(made, "The van is white.");
				kit.answered(made, "Noted.");
				model.replyFor = () => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Fleet", text: "The van is white.", sources: ["M1"] }] })}\n\`\`\``;
				await kit.learnNow(made);
				assert(/van is white/.test(kit.noteTexts(made.agentId)) || readArchive(made.agentId).some((each) => each.text.includes("van is white")), "the learn saved");
			}
			reset();
			const live = new Set(kit.notesOf(made.agentId).map((each) => each.id));
			assert(budgetOut(made.agentId).length > 0, `${by}: the room's own notes move out, got none`);
			assert([typedBefore, edited, typed, pinned].every((id) => live.has(id)) && ![typedBefore, edited, typed, pinned].some((id) => budgetOut(made.agentId).includes(id)), `${by}: every note she typed, edited or pinned stays, got ${JSON.stringify(budgetOut(made.agentId).filter((id) => [typedBefore, edited, typed, pinned].includes(id)))} moved out`);
		}
		// Only hers left: none of them is archived, and the room stays over its budget.
		const full = room("Only hers", [summary(1, ["the courier is Hermes"])]);
		const hers = plantOld(full.agentId, bulk);
		for (const id of hers) meta(full.agentId, id, "origin=you");
		writePersistentRoomMaintenanceSettings(full.agentId, { memoryBudgetTokens: MEMORY_BUDGET_MIN_TOKENS, memoryBudgetSettled: true });
		assert(memoryBudgetState(full.agentId, loadMemoryDocument(full.agentId, { migrate: "in-memory" }).doc).overBudget, "her notes alone put the room over its budget");
		await answered(full);
		const out = budgetOut(full.agentId);
		assert(!hers.some((id) => out.includes(id)) && hers.every((id) => kit.notesOf(full.agentId).some((each) => each.id === id)), `none of hers moves out, got ${out.filter((id) => hers.includes(id)).length}`);
		assert(memoryBudgetState(full.agentId, loadMemoryDocument(full.agentId, { migrate: "in-memory" }).doc).overBudget, "and the room stays over its budget");
	});

	// --- the move takes what a learn would, and what it does not take is in Archived notes -------------------------
	const moveOps = (list: object[], nothing: string[] = []) => `\`\`\`json\n${JSON.stringify({ ops: list, ...(nothing.length ? { nothing } : {}) })}\n\`\`\``;
	const archivedText = (made: LearnRoom) => readArchive(made.agentId).map((each) => each.text).join("\n");

	await row("a part the reply leaves out is asked again once when it gives a value no note says, and what the second reply leaves out is in no note", async () => {
		const made = room("Holds nothing", [summary(1, ["the courier is Hermes", "we met on 3 May to talk the plan through"], "2026-11-02")]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "add", topic: "Post", text: "The courier is Hermes.", quote: "FACT the courier is Hermes" }], ["FACT we met on 3 May to talk the plan through"]) : moveOps([]));
		const calls = await answered(made);
		reset();
		assert(calls.length === 2 && summaryShownIn(calls[1].prompt).includes("3 May") && !summaryShownIn(calls[1].prompt).includes("Hermes") && conversions(made).length === 1 && waitingOf(made.agentId).length === 0, `one call and one again, on the dated line alone, take the summary, got ${calls.length} calls`);
		assert(!/3 May|the plan through/.test(kit.noteTexts(made.agentId)), `no note says what the model left out, got ${kit.noteTexts(made.agentId)}`);
	});

	await row("a note that leaves out a value of its line is taken as it is: no second call, and no copy of it", async () => {
		const made = room("Leaves a value out", [summary(1, ["the budget is 4200 euros and the deadline is 3 May"], "2026-11-02")]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "add", topic: "Money", text: "The budget is 4200 euros.", quote: "FACT the budget is 4200 euros" }]) : moveOps([]));
		const calls = await answered(made);
		reset();
		const budget = kit.notesOf(made.agentId).filter((each) => each.text.includes("4200"));
		assert(calls.length === 1 && budget.length === 1 && budget[0].text.includes("The budget is 4200 euros."), `one call and one note, got ${calls.length} calls and ${JSON.stringify(budget.map((each) => each.text))}`);
	});

	/** A summary block with Body lines as given, and Parked lines when there are any. */
	const blockWith = (n: number, body: string[], parked: string[] = [], date = "2026-11-02") => [
		`### RC-${String(n).padStart(4, "0")} | ${date} | Summary ${n}`,
		`<!-- rc_metadata: checkpoint_id=cp_${n}; session_id=s_${n}; conversation_id=gone_${n}; density=normal; model=x/y -->`,
		"**Session arc:** We went through the list.",
		"",
		"**Body:**",
		...body,
		"",
		parked.length ? ["**Parked:**", ...parked].join("\n") : "**Parked:** None",
	].join("\n");

	await row("a part no note rests on goes to Archived notes when its conversation cannot be searched, with a figure, a name or a date or without; only one with a value no note says is asked again, once", async () => {
		const made = room("Nothing with a date", [summary(1, ["the courier is Hermes", "we met on 3 May to talk the plan through", "we chatted about the weather"], "2026-11-02")]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "add", topic: "Post", text: "The courier is Hermes.", quote: "FACT the courier is Hermes" }], ["FACT we met on 3 May to talk the plan through", "FACT we chatted about the weather"]) : moveOps([]));
		const calls = await answered(made);
		reset();
		assert(calls.length === 2 && summaryShownIn(calls[1].prompt).includes("3 May") && !summaryShownIn(calls[1].prompt).includes("weather"), `the dated line alone is asked again, got ${calls.length} calls`);
		assert(archivedText(made).includes("we met on 3 May") && archivedText(made).includes("weather") && !archivedText(made).includes("Hermes"), `both parts no note rests on are in Archived notes, and the taken one is not, got ${archivedText(made)}`);
	});

	await row("a table goes with what it is about: the call shows its rows under their heading, a bullet and the table below it are one part, and Archived notes keep the heading with the rows, on one line, with no bold marks", async () => {
		const made = room("Table parts", [blockWith(1, [
			"- **Monthly sales:**",
			"",
			"| Month | Sales |",
			"| --- | --- |",
			"| Mar | 4.2k |",
			"| Apr | 3.9k |",
			"",
			"- The budget was revised at month end, as the path below shows.",
			"",
			"| Step | Amount |",
			"| --- | --- |",
			"| First | 1,400 |",
			"",
			"- The courier is Hermes.",
		])]);
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return moveOps([]);
			// The reply takes the courier, and a sales note that leaves the months' figures out.
			return moveOps([
				{ op: "add", topic: "Post", text: "The courier is Hermes.", quote: "The courier is Hermes" },
				{ op: "add", topic: "Money", text: "Sales came to 8.1k in spring.", quote: "Monthly sales" },
			]);
		};
		const calls = await answered(made);
		reset();
		const shown = calls[0] ? summaryShownIn(calls[0].prompt) : "";
		// The learner reads a table as Archived notes keep it: one line, its heading, then each row with its label.
		assert(firstAsks(calls).length === 1 && shown.includes("Monthly sales: Mar: 4.2k; Apr: 3.9k."), `one call, showing the table under its heading, got ${calls.length} calls: ${shown}`);
		const archived = readArchive(made.agentId).map((each) => each.text);
		assert(archived.some((text) => text.includes("Monthly sales") && text.includes("4.2k") && text.includes("3.9k")), `Archived notes keep the heading with its rows, got ${archived.join(" | ")}`);
		assert(archived.some((text) => text.includes("revised at month end") && text.includes("1,400")), `the bullet and its table are one row, got ${archived.join(" | ")}`);
		assert(archived.every((text) => !text.includes("**") && !text.includes("\n")), `each row is one line with no bold marks, got ${JSON.stringify(archived)}`);
	});

	await row("a change of an old note keeps each sentence the change's own words do not say as a note of its own beside it, though the summary names its words elsewhere", async () => {
		const made = room("Change judged by its words", [summary(1, ["the savings plan is now 40% savings, 10% travel and 50% ETF", "the pension fund statement arrived"], "2026-10-20")]);
		const [note] = plantOld(made.agentId, ["Savings plan: 35% savings, 15% travel, 50% ETF. The emergency fund is 10k at UBS."]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([
			{ op: "change", id: note, text: "Savings plan: 40% savings, 10% travel, 50% ETF.", quote: "FACT the savings plan is now 40% savings, 10% travel and 50% ETF" },
			{ op: "add", topic: "Money", text: "The pension fund statement arrived.", quote: "FACT the pension fund statement arrived" },
		]) : moveOps([]));
		await answered(made);
		reset();
		const words = kit.notesOf(made.agentId).find((each) => each.id === note)?.text ?? "";
		const beside = kit.notesOf(made.agentId).filter((each) => each.id !== note && each.text.includes("emergency fund is 10k at UBS"));
		assert(words.includes("40% savings") && !words.includes("emergency fund") && beside.length === 1, `the change stands, and the emergency fund's sentence is a note of its own beside it, got ${kit.noteTexts(made.agentId)}`);
	});

	await row("an old open item is a note by the time the summaries are read, and a summary's change of it is a change of an old note: one a Memorize saved takes the summary's value, its old words in History; one a learn saved after the summary's day keeps its words and stays on the list; the Memorize's is no longer on it", async () => {
		const change = (id: string) => (call: LearnCall) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "change", id, text: "Send Nina the website invoice of 1,450 euros.", quote: "FACT the website invoice for Nina is 1,450 euros" }]) : moveOps([]));
		const invoices = (made: LearnRoom) => kit.notesOf(made.agentId).filter((each) => /invoice/.test(each.text));
		// A Memorize's item holds what the summaries before that Memorize said: the summaries still waiting came after it.
		const made = room("Old item changed", [summary(1, ["the website invoice for Nina is 1,450 euros"], "2026-08-10")]);
		const item = plantOldItem(memoryFile(made.agentId), "- Send Nina the website invoice of 1,200 euros.");
		model.replyFor = change(item);
		await answered(made);
		reset();
		assert(invoices(made).length === 1 && invoices(made)[0].id === item && invoices(made)[0].kind === "fact" && invoices(made)[0].text === "- Send Nina the website invoice of 1,450 euros." && inHistory(made, "Send Nina the website invoice of 1,200 euros.", item), `a Memorize's item is a note the summary changes, its old words in History, got ${JSON.stringify(invoices(made).map((each) => [each.id, each.kind, each.text]))}`);
		// A learn's item from after the summary's day: the summary is older, and writes nothing into it.
		const learned = room("Learned item kept", [summary(1, ["the website invoice for Nina is 1,450 euros"], "2026-08-10")]);
		kit.said(learned, "Remind me to send Nina the website invoice of 1,200 euros.");
		kit.answered(learned, "Noted.");
		model.replyFor = () => moveOps([{ op: "add", topic: "Active Items", text: "Send Nina the website invoice of 1,200 euros.", sources: ["M1"] }]);
		await kit.learnNow(learned);
		const own = kit.notesOf(learned.agentId).find((each) => /invoice/.test(each.text))!;
		assert(own?.kind === "item", `the learn saved an item, got ${JSON.stringify(own)}`);
		model.replyFor = change(own.id);
		await answered(learned);
		reset();
		assert(invoices(learned).length === 1 && invoices(learned)[0].id === own.id && invoices(learned)[0].kind === "item" && invoices(learned)[0].status === "open" && invoices(learned)[0].text === own.text, `a learn's newer item, which she asked for, stays open with its words, got ${JSON.stringify(invoices(learned).map((each) => [each.id, each.kind, each.status, each.text]))}`);
	});

	for (const [zone, inIt] of [["UTC", (run: () => Promise<void>) => run()], ["a zone ahead of UTC", aheadOfUtc], ["a zone behind UTC", behindUtc]] as const) {
		await row(`a note a learn saved from the chat on a summary's own day is newer than that summary, in ${zone}: a change of it to the summary's older value leaves its words, as for a note learned the day after`, async () => {
			await inIt(async () => {
				const today = localDay(new Date());
				/** A learn's note of the chat on `today`, then the move of a summary of `day` whose reply changes it to the summary's older date. */
				const moved = async (label: string, day: string) => {
					const made = room(label, [summary(1, ["the offsite is booked for 15-16 May"], day)]);
					kit.said(made, "FACT the offsite is on 22 and 23 May because the hotel had a double booking.");
					kit.answered(made, "Noted.");
					model.replyFor = (call) => factsReply(call.prompt);
					await kit.learnNow(made);
					const own = kit.notesOf(made.agentId).find((each) => each.text.includes("22 and 23 May"));
					assert(own !== undefined && own.from?.startsWith("chat-learn_") && own.learned === today, `the learn saved its note on ${today}, got ${JSON.stringify(own)}`);
					model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "change", id: own.id, text: "The offsite is booked for 15-16 May.", quote: "FACT the offsite is booked for 15-16 May" }]) : moveOps([]));
					await answered(made);
					reset();
					assert(waitingOf(made.agentId).length === 0, "the move took the summary");
					return { made, own, notes: kit.notesOf(made.agentId).map((each) => `${each.id === own.id ? "own " : ""}${each.text}`).sort() };
				};
				const later = await moved(`Learned the day after ${zone}`, localDay(new Date(Date.now() - DAY_MS)));
				const same = await moved(`Learned the same day ${zone}`, today);
				assert(later.notes.includes(`own ${later.own.text}`), `a note learned the day after keeps its words, as before, got ${JSON.stringify(later.notes)}`);
				assert(same.notes.includes(`own ${same.own.text}`) && !inHistory(same.made, "22 and 23 May", same.own.id), `a note learned on the summary's day keeps its words, and the move changes none of it, got ${JSON.stringify(same.notes)}`);
				assert(JSON.stringify(same.notes) === JSON.stringify(later.notes), `on the summary's day memory ends as it does for a note learned the day after, got ${JSON.stringify(same.notes)} and ${JSON.stringify(later.notes)}`);
			});
		});
	}

	for (const [zone, inIt] of [["UTC", (run: () => Promise<void>) => run()], ["a zone ahead of UTC", aheadOfUtc], ["a zone behind UTC", behindUtc]] as const) {
		await row(`a note of two sentences a learn saved from the chat on a summary's own day loses neither to the summary's older value, in ${zone}: an add of that value cuts nothing out of it, as for a note learned the day after`, async () => {
			await inIt(async () => {
				const today = localDay(new Date());
				/** A learn's note of two sentences on `today`, then the move of a summary of `day` whose reply adds the rent's older value. */
				const moved = async (label: string, day: string) => {
					const made = room(label, [summary(1, ["pay the office rent of 900 euros"], day)]);
					// An unrelated note beside it, so the words of the summary's line find the learn's note among others.
					plantToday(made.agentId, ["The courier for parcels is Hermes."]);
					kit.said(made, "Pay the office rent of 950 euros, and renew the parking permit for 120 euros.");
					kit.answered(made, "Noted.");
					model.replyFor = () => moveOps([{ op: "add", topic: "Office", text: "Pay the office rent of 950 euros. Renew the parking permit for 120 euros.", sources: ["M1"] }]);
					await kit.learnNow(made);
					const own = kit.notesOf(made.agentId).find((each) => each.text.includes("950 euros"));
					assert(own !== undefined && own.from?.startsWith("chat-learn_") && own.learned === today, `the learn saved its note on ${today}, got ${JSON.stringify(own)}`);
					model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "add", topic: "Office", text: "Pay the office rent of 900 euros.", quote: "FACT pay the office rent of 900 euros" }]) : moveOps([]));
					await answered(made);
					reset();
					assert(waitingOf(made.agentId).length === 0, "the move took the summary");
					return { made, own, notes: kit.notesOf(made.agentId).map((each) => `${each.id === own.id ? "own " : ""}${each.text}`).sort() };
				};
				const later = await moved(`Two sentences the day after ${zone}`, localDay(new Date(Date.now() - DAY_MS)));
				const same = await moved(`Two sentences the same day ${zone}`, today);
				assert(later.notes.includes(`own ${later.own.text}`), `a note learned the day after keeps both sentences, as before, got ${JSON.stringify(later.notes)}`);
				assert(same.notes.includes(`own ${same.own.text}`), `a note learned on the summary's day keeps both sentences, got ${JSON.stringify(same.notes)}`);
				assert(JSON.stringify(same.notes) === JSON.stringify(later.notes), `on the summary's day memory ends as it does for a note learned the day after, got ${JSON.stringify(same.notes)} and ${JSON.stringify(later.notes)}`);
			});
		});
	}

	await row("a task a summary shows done, which a later summary or the same reply adds again, stays done, with no open copy", async () => {
		const made = room("Done, not again", [blockWith(1, ["- The new cups for the Viertel branch were ordered."], [], "2026-10-20"), blockWith(2, ["- We spoke about the Viertel opening."], ["- Order new cups for the Viertel branch."], "2026-10-27")]);
		const item = itemAfterStart(made, "- Order new cups for the Viertel branch.");
		model.replyFor = (call) => (!call.prompt.includes(SUMMARIES_TASK) ? moveOps([]) : summaryShownIn(call.prompt).includes("were ordered") ? moveOps([
			{ op: "done", id: item, quote: "The new cups for the Viertel branch were ordered" },
			{ op: "add", topic: "Active Items", item: true, text: "Order the new cups for the Viertel branch soon.", quote: "The new cups for the Viertel branch were ordered" },
		]) : moveOps([{ op: "add", topic: "Active Items", item: true, text: "Order the new cups for the Viertel branch soon.", quote: "Order new cups for the Viertel branch" }], ["We spoke about the Viertel opening"]));
		await answered(made);
		reset();
		const cups = kit.notesOf(made.agentId).filter((each) => each.kind === "item" && /cups/.test(each.text));
		assert(cups.length === 1 && cups[0].status === "done", `the item is done, once, got ${JSON.stringify(cups.map((each) => [each.text, each.status]))}`);
	});

	await row("a part a live note already says is not put in Archived notes again; one that names something else is", async () => {
		const made = room("Said already", [blockWith(1, ["- The courier for all parcels is Hermes.", "- The courier for the price lists is Hermes.", "- The budget is 4200 euros."], [], "2026-10-20")]);
		plantOld(made.agentId, ["Hermes is the courier for all parcels."]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "add", topic: "Money", text: "The budget is 4200 euros.", quote: "The budget is 4200 euros" }]) : moveOps([]));
		await answered(made);
		reset();
		assert(!archivedText(made).includes("all parcels") && archivedText(made).includes("price lists"), `no Archived row repeats the live note, and a line it does not say is kept, got ${archivedText(made)}`);
	});

	await row("a change of an old note keeps a sentence of it with no figure, date or name that no live note says as a note of its own beside it, word for word; one the change says in its own words is not kept twice", async () => {
		const RULE = "For the radar mast, the rule is: nobody climbs it while the scanner turns.";
		const made = room("Plain sentence kept", [summary(1, ["the radar scanner is now serviced every 10 months"], "2026-11-18")]);
		const [radar] = plantOld(made.agentId, [`The radar scanner is serviced every 12 months. ${RULE} The crew prefers tea.`]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "change", id: radar, text: "The radar scanner is serviced every 10 months; the crew prefers tea on board.", quote: "FACT the radar scanner is now serviced every 10 months" }]) : moveOps([]));
		await answered(made);
		reset();
		const texts = kit.noteTexts(made.agentId);
		const rule = kit.notesOf(made.agentId).filter((each) => each.text.includes(RULE));
		assert(kit.notesOf(made.agentId).find((each) => each.id === radar)?.text.includes("every 10 months"), `the change stands, got ${texts}`);
		assert(rule.length === 1 && rule[0].id !== radar && rule[0].text === `- ${RULE}`, `the rule stays once, word for word, a note of its own, got ${texts}`);
		assert(texts.split("prefers tea").length === 2, `the crew's tea once, got ${texts}`);
	});

	await row("a change of an old note keeps a sentence the change does not speak of whose figures no live note says as a note of its own, though those figures run inside other numbers in the room", async () => {
		const made = room("Fare kept", [summary(1, ["the radar scanner is now serviced every 10 months, last on 14 November"], "2026-11-18")]);
		const [radar] = plantOld(made.agentId, ["The radar scanner is serviced every 12 months; the last service was on 2 July. A single fare is 573 euros for a car, 912 euros for a lorry and 19 euros for a foot passenger since 9 September.", "The ferry office opened in 2019 and moved on 19 September; the 1573 crossing ran late, and 97,912 euros of its budget was spent."]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "change", id: radar, text: "The radar scanner is serviced every 10 months; its last service was on 14 November.", quote: "FACT the radar scanner is now serviced every 10 months, last on 14 November" }]) : moveOps([]));
		await answered(made);
		reset();
		const words = kit.notesOf(made.agentId).find((each) => each.id === radar)?.text ?? "";
		assert(words.includes("every 10 months") && kit.notesOf(made.agentId).some((each) => each.id !== radar && each.text.includes("573 euros for a car, 912 euros for a lorry and 19 euros for a foot passenger since 9 September")), `the fare stays, a note of its own, got ${kit.noteTexts(made.agentId)}`);
	});

	await row("a change of an old note that replaces a figure the room says only inside a larger number keeps the old words in History, with no Archived row", async () => {
		const made = room("Figure kept", [summary(1, ["the pilot boat now costs 950 euros a month"], "2026-11-18")]);
		const [boat] = plantOld(made.agentId, ["The pilot boat costs 912 euros a month.", "Of the harbour budget, 97,912 euros was spent by October."]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "change", id: boat, text: "The pilot boat costs 950 euros a month.", quote: "FACT the pilot boat now costs 950 euros a month" }]) : moveOps([]));
		await answered(made);
		reset();
		assert(inHistory(made, "912 euros a month", boat) && readArchive(made.agentId).length === 0, `the old figure is in History, none in Archived notes, got ${archivedText(made)}`);
	});

	await row("a change of an old note that replaces one of its values keeps the old words in History, where Undo takes them back, with no Archived row, though the room says that value inside a longer one", async () => {
		const made = room("Old value kept", [summary(1, ["the radar scanner is now serviced every 10 months, last on 14 November"], "2026-11-18")]);
		const [radar] = plantOld(made.agentId, ["Aldis Eikrem agreed that the radar scanner on MV Thorny Wake get serviced every 12 months; the last service was on 2 July. Halvard Nesheim holds the mate's ticket until October 2029.", "Halvard Nesheim holds the mate's ticket until October 2029.", "Aldis Eikrem checks the lifeboats on MV Thorny Wake every 12 months; the last check was on 12 July."]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "change", id: radar, text: "The radar scanner is serviced every 10 months; its last service was on 14 November.", quote: "FACT the radar scanner is now serviced every 10 months, last on 14 November" }]) : moveOps([]));
		await answered(made);
		reset();
		assert(inHistory(made, ["every 12 months", "2 July"], radar) && readArchive(made.agentId).length === 0, `the old words are in History, none in Archived notes, got ${archivedText(made)}`);
		assert(kit.noteTexts(made.agentId).includes("Halvard Nesheim holds the mate's ticket until October 2029"), `the ticket stays live, got ${kit.noteTexts(made.agentId)}`);
	});

	await row("a note quoting the summary's Parked part is the kind the model says: a fact stays a fact", async () => {
		const made = room("Parked fact", [blockOf({ date: "2026-11-02", title: "Office", arc: "We went through the office.", body: ["The printer is in room 2."], parked: ["The old printer stays in room 4 for now."] }, 0)]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([
			{ op: "add", topic: "Office", text: "The printer is in room 2.", quote: "The printer is in room 2" },
			{ op: "add", topic: "Office", item: false, text: "The old printer stays in room 4 for now.", quote: "The old printer stays in room 4 for now" },
		]) : moveOps([]));
		await answered(made);
		reset();
		const old = kit.notesOf(made.agentId).filter((each) => each.text.includes("room 4"));
		assert(old.length === 1 && old[0].kind === "fact", `the parked line is one fact, no open item, got ${JSON.stringify(old)}`);
	});

	await row("a change of an old note of several facts keeps what the change does not say as a note of its own with the old note's day, an old name the change replaces too, and the note's old words are in History, not in Archived notes", async () => {
		const made = room("No pieces", [summary(1, ["the courier is now Iris"], "2026-11-02")]);
		const [old] = plantOld(made.agentId, ["the courier is Hermes; the budget is 4200 euros"]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "change", id: indexedId(call.prompt, "courier") ?? old, text: "The courier is Iris.", quote: "FACT the courier is now Iris" }]) : moveOps([]));
		await answered(made);
		reset();
		const notes = kit.noteTexts(made.agentId);
		assert(kit.notesOf(made.agentId).find((each) => each.id === old)?.text === "- The courier is Iris." && kit.notesOf(made.agentId).filter((each) => each.id !== old && each.text.includes("4200")).length === 1 && kit.notesOf(made.agentId).filter((each) => each.id !== old && each.text.includes("Hermes")).length === 1, `the change stands as the model wrote it, and the budget and the old courier each stand once beside it, got ${notes}`);
		assert(inHistory(made, "Hermes", old) && readArchive(made.agentId).length === 0, `the old note's words are in History, none in Archived notes, got ${archivedText(made)}`);
	});

	await row("what the model does not take is never written by code: a summary no reply can read in three paid calls, or a line left untouched after it is asked again, goes to Archived notes as it stands when its conversation cannot be searched, and the line says they are there", async () => {
		const made = room("No list", [summary(1, ["the courier is Hermes", "the budget is 4200 euros"], "2026-11-02")]);
		model.replyFor = () => "no list";
		const calls: number[] = [];
		for (let message = 0; message < 3; message += 1) calls.push((await answered(made)).length);
		reset();
		assert(JSON.stringify(calls) === "[2,1,0]" && waitingOf(made.agentId).length === 0 && conversions(made).length === 1, `two calls with her first message, one with the next, then the summary is taken and her third message makes none, got ${calls}`);
		assert(!/Hermes|4200/.test(kit.noteTexts(made.agentId)) && archivedText(made).includes("the courier is Hermes") && archivedText(made).includes("the budget is 4200 euros"), `code writes no note: both lines are in Archived notes, got ${kit.noteTexts(made.agentId)}`);
		const text = lines(made).map((item) => learnedLineText(item.roomChange))[0] ?? "no line";
		assert(text === `${UPGRADE_DONE_LINE} ${UPGRADE_LEFT_OUT_LINE}`, `the line says the update is done and where the left-out notes are, got ${text}`);

		// A line no reply takes, asked again once, goes there too; the line the model took stands.
		const left = room("Line left", [summary(1, ["the courier is Hermes", "the budget is 4200 euros"], "2026-11-02")]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "add", topic: "Post", text: "The courier is Hermes.", quote: "FACT the courier is Hermes" }]) : moveOps([]));
		await answered(left);
		reset();
		assert(kit.noteTexts(left.agentId).includes("The courier is Hermes.") && !kit.noteTexts(left.agentId).includes("4200") && archivedText(left).includes("the budget is 4200 euros"), `the untouched line is in Archived notes, got ${kit.noteTexts(left.agentId)}`);
	});

	await row("a note that stands alone with the summary's day, year or title is taken: they are no value the summary lacks", async () => {
		const made = room("Stands alone", [blockOf({ date: "2026-11-02", title: "Nordwind renewal", arc: "We went through the renewal.", body: ["The contract renews in March."] }, 0)]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "add", topic: "Contracts", text: "As of 2 November 2026, the Nordwind contract renews in March.", quote: "The contract renews in March" }]) : moveOps([]));
		const calls = await answered(made);
		reset();
		assert(calls.length === 1 && kit.noteTexts(made.agentId).includes("As of 2 November 2026, the Nordwind contract renews in March."), `the note is taken as written, got ${calls.length} calls and ${kit.noteTexts(made.agentId)}`);
	});

	await row("the same fact in other words is one note: lines a live note says are left out of Archived notes, and a summary's checklist line is a note, never an open item", async () => {
		const made = room("Same fact", [
			blockOf({ date: "2026-10-01", title: "Buying", arc: "We spoke about buying.", body: ["Buying is paused until the move."] }, 0),
			blockOf({ date: "2026-10-03", title: "Buying", arc: "We spoke about buying.", body: ["Buying is paused until after the move."] }, 1),
			blockOf({ date: "2026-10-05", title: "Pay", arc: "We spoke about the pay.", body: ["Decision: nothing is bought from the November and December pay, and buying stays paused until after the move."] }, 2),
			blockOf({ date: "2026-10-07", title: "Lease", arc: "We spoke about the lease.", body: ["Check the lease contract in December, its fee, deadline and who can pay."] }, 3),
		]);
		// As a model reading the four together writes them: the pause once, from its latest and fullest line, and the
		// checklist line as an open item.
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return "```json\n{\"ops\": []}\n```";
			const shown = summaryShownIn(call.prompt);
			const ops = [
				...(shown.includes("November and December") ? [{ op: "add", topic: "Money", text: "Nothing is bought from the November and December pay, and buying stays paused until after the move.", quote: "nothing is bought from the November and December pay" }] : []),
				...(shown.includes("lease contract") ? [{ op: "add", topic: "", item: true, text: "Check the lease contract in December, its fee, deadline and who can pay.", quote: "Check the lease contract in December" }] : []),
			];
			return `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		};
		await answered(made);
		reset();
		const live = kit.notesOf(made.agentId).filter((each) => each.kind !== "item" || each.status !== "done");
		const buying = live.filter((each) => /buying|bought/i.test(each.text));
		assert(buying.length === 1 && buying[0].text.includes("November and December") && buying[0].text.includes("after the move"), `one live note says the buying pause, with every value, got ${JSON.stringify(buying.map((each) => each.text))}`);
		// The two shorter lines say nothing the live note does not: they are in no Archived note.
		const archived = readArchive(made.agentId).filter((each) => each.why === "update").map((each) => each.text);
		assert(!archived.some((text) => /buying is paused/.test(text)), `the lines the note says are not in Archived notes, got ${JSON.stringify(archived)}`);
		const lease = live.filter((each) => /lease contract/i.test(each.text));
		assert(lease.length === 1 && lease[0].kind !== "item", `the checklist line is one note, no open item: a summary is text the room read, got ${JSON.stringify(lease)}`);
		assert(waitingOf(made.agentId).length === 0, "all four summaries are taken");
	});

	await row("the update's one line says it is under way from its first call, and the same line says it is done at its end", async () => {
		const made = room("One line", [summary(1, ["the courier is Hermes"]), summary(2, ["the budget is 4200 euros"])]);
		let first = true;
		model.holdIf = (call) => {
			if (!first || !call.prompt.includes(SUMMARIES_TASK)) return false;
			first = false;
			return true;
		};
		convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
		await waitUntil(() => model.held.length === 1, "the first call goes out");
		const running = allLines(made);
		assert(running.length === 1 && learnedLineText(running[0].roomChange) === UPGRADE_RUNNING_LINE, `one line says the update is under way, got ${running.map((item) => learnedLineText(item.roomChange)).join(" | ")}`);
		model.letHeldGo();
		await convert.summariesSettledForTests();
		reset();
		const done = allLines(made);
		assert(done.length === 1 && done[0].id === running[0].id && learnedLineText(done[0].roomChange) === UPGRADE_DONE_LINE && done[0].roomChange.saveId, `the same line says it is done, with its Undo, got ${done.map((item) => `${item.id} ${learnedLineText(item.roomChange)}`).join(" | ")}`);
	});

	await row("History shows one row for the whole update, with no list, and its Undo takes the whole update back", async () => {
		// Each summary a call and a save of its own: one row stands for both saves.
		const made = room("One row", [alone(1, ["the courier is Hermes"]), alone(2, ["the budget is 4200 euros"])]);
		await answered(made);
		reset();
		const rows = buildRoomMemoryHistoryPage(made.agentId).history.filter((event) => event.kind === "chat-learn");
		assert(conversions(made).length === 2 && rows.length === 1 && !(rows[0].changes ?? []).length, `two saves, one History row with no list, got ${rows.length} rows and ${JSON.stringify(rows.map((event) => event.changes?.length ?? 0))}`);
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, rows[0].saveId!));
		assert(waitingOf(made.agentId).length === 2 && !kit.noteTexts(made.agentId).includes("Hermes"), "its Undo takes both summaries' notes back");
	});

	await row("an update whose record can't be read starts over with the next answer and finishes: no mark left behind keeps it from running", async () => {
		const made = room("Unreadable record", [summary(1, ["the courier is Hermes"]), summary(2, ["the budget is 4200 euros"])]);
		const file = path.join(createPersistentAgentInstance(made.agentId).runtimeDir(), "summaries-to-notes.json");
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, "{\"schemaVersion\": 2, \"moveId\": ");
		await answered(made);
		reset();
		assert(waitingOf(made.agentId).length === 0 && kit.noteTexts(made.agentId).includes("Hermes") && lines(made).length === 1 && learnedLineText(lines(made)[0].roomChange) === UPGRADE_DONE_LINE, `the update runs to its end, got ${waitingOf(made.agentId).length} waiting and ${lines(made).length} lines`);
		const calls = model.learnCalls.length;
		await answered(made);
		assert(model.learnCalls.length === calls, "and is not run again");
	});

	await row("a change of an old note keeps what the summary does not speak of: a sentence of the note it drops, with a figure or a name the summary never names, stays as a note of its own beside it; the summary's own value is replaced", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		const older = "- Havre Nord supplies the oat milk at 1.15 euros a litre. Backstube Weser delivers the bread at 6:30 every morning.";
		const quote = "FACT Havre Nord now charges 1.22 euros a litre";
		const both = "- Havre Nord supplies the oat milk at 1.22 euros a litre. Backstube Weser delivers the bread at 6:30 every morning.";
		const cases: Array<["dropped" | "kept", string]> = [
			// The bakery's sentence shares no word with the quote: its name and its time go back into the note.
			["dropped", "Havre Nord supplies the oat milk at 1.22 euros a litre."],
			// The price is the value the summary speaks of: it goes, and the rest stays as the model kept it.
			["kept", both.slice(2)],
		];
		try {
			for (const [want, now] of cases) {
				const made = room(`Change keeps ${want}`, [summary(1, ["Havre Nord now charges 1.22 euros a litre"], "2026-10-20")]);
				const [note] = plantOld(made.agentId, [older.replace(/^- /, "")]);
				let asked = 0;
				model.replyFor = (call) => {
					if (!call.prompt.includes(SUMMARIES_TASK)) return replyWith([]);
					asked += 1;
					return replyWith([{ op: "change", id: note, text: now, quote }]);
				};
				await answered(made);
				const words = kit.notesOf(made.agentId).find((each) => each.id === note)?.text;
				assert(words === `- ${now}` && asked === 1, `${want}: the change lands at once as the model wrote it, got ${asked} asks and ${words}`);
				assert(!kit.noteTexts(made.agentId).includes("1.15") && kit.notesOf(made.agentId).filter((each) => each.text.includes("Backstube")).length === 1, `${want}: the old price is in no note, and the bakery is in one note only, got ${kit.noteTexts(made.agentId)}`);
			}
		} finally {
			reset();
		}
	});

	await row("an old notes' read shows no day beside a note, and each op of its reply is judged on the notes it names: an op with a value its notes never hold is refused alone, the ops beside it that say their notes whole land, and a note left short by a refused op stays word for word, asked again alone", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		const prompts: string[] = [];
		try {
			const made = room("Each op alone", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const OFFICE = "The office opens at 8 and its alarm code is 4417.";
			const [courier, again, van, tyres, office] = plantOld(made.agentId, ["The courier is Hermes.", "Hermes is the courier for all parcels.", "The van is serviced in March.", "The van's tyres come from Pirelli.", OFFICE]);
			model.replyFor = (call) => {
				if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
				prompts.push(call.prompt);
				return replyWith([
					// Merges the two courier notes, every value said.
					{ op: "change", id: courier, text: "Hermes is the courier for all parcels.", sources: [courier, again] },
					// Names a courier note and the van's with a figure neither holds: refused alone.
					{ op: "add", topic: "Van", text: "Hermes brings the van's 4 tyres.", sources: [again, van] },
					{ op: "change", id: van, text: "The van gets its service in March.", sources: [van] },
					{ op: "change", id: tyres, text: "The van's tyres are from Pirelli.", sources: [tyres] },
					// Splits the office note, one half with a year it never said: neither half is taken.
					{ op: "add", topic: "Office", text: "The office opens at 8.", sources: [office] },
					{ op: "add", topic: "Office", text: "The alarm code is 4417, set in 2025.", sources: [office] },
				]);
			};
			await answered(made);
			assert(prompts.length > 0 && !/\[m-\d+ · /.test(prompts[0].slice(prompts[0].indexOf("## Notes"))), `no day beside a note in the read, got ${prompts[0]?.slice(prompts[0].indexOf("## Notes"))}`);
			const texts = kit.noteTexts(made.agentId);
			assert(texts.split("Hermes").length === 2 && texts.includes("The van gets its service in March.") && texts.includes("The van's tyres are from Pirelli.") && !texts.includes("4 tyres"), `the ops that say their notes whole land, the one with a new figure does not, got ${texts}`);
			assert(texts.includes(OFFICE) && !/- The office opens at 8\.\n/.test(`${texts}\n`) && !texts.includes("2025"), `the office note stays word for word, neither half taken, got ${texts}`);
			assert(prompts.length === 2 && prompts[1].includes(office) && ![courier, again, van, tyres].some((id) => prompts[1].includes(`[${id}]`)), `only the office note is asked again, got ${prompts.length} calls${prompts[1] ? `, the second for ${prompts[1].slice(prompts[1].indexOf("## Notes"))}` : ""}`);
		} finally {
			reset();
		}
	});

	await row("a rewrite of an old note that leaves out a sentence with no figure, date or name keeps it word for word as a note of its own, with the old note's day and source; a sentence the rewrite says in its own words, keeps in another note, or another note says word for word, is not kept twice", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("A sentence with no value", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const RULE = "For night sailings, the rule is: radio check with the coastguard at the outer buoy.";
			const GANGWAY = "The gangway is checked before anyone boards.";
			const BELL = "The bell rings twice before departure.";
			const [ferry] = plantOld(made.agentId, [`The ferry leaves at 07:10. ${RULE} The crew prefers tea. ${GANGWAY} ${BELL}`, "On the upper deck the bell rings twice before departure."]);
			model.replyFor = (call) => {
				if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
				return replyWith([
					{ op: "change", id: ferry, text: "The ferry leaves at 07:10.", sources: [ferry] },
					// The crew's sentence in other words, every word it is about said.
					{ op: "add", topic: "Crew", text: "The crew prefers tea on board.", sources: [ferry] },
					{ op: "add", topic: "Deck", text: GANGWAY, sources: [ferry] },
				]);
			};
			await answered(made);
			const texts = kit.noteTexts(made.agentId);
			assert(kit.notesOf(made.agentId).find((each) => each.id === ferry)?.text === "- The ferry leaves at 07:10.", `the rewrite lands, got ${texts}`);
			const rule = kit.notesOf(made.agentId).filter((each) => each.text.includes(RULE));
			assert(rule.length === 1 && rule[0].text === `- ${RULE}` && rule[0].saved === "2026-09-15" && rule[0].from === "RC-0001", `the rule stays once, word for word, a note of its own with the old note's day and source, got ${JSON.stringify(rule)}`);
			assert(texts.split("prefers tea").length === 2 && texts.split(GANGWAY).length === 2 && texts.split("bell rings twice before departure").length === 2, `the crew's tea, the gangway and the bell each once, got ${texts}`);
		} finally {
			reset();
		}
	});

	await row("a rewrite of an old note that leaves out a sentence with no figure, date or name which a note learned later says otherwise keeps its words in the save's History, where Undo brings them back, not live beside the newer note", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("An older plain sentence", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const OLDER = "The scanner must not run during maintenance.";
			const NEWER = "The scanner must run during maintenance.";
			const [ferry, newer] = plantOld(made.agentId, [`${OLDER} The ferry leaves at 07:10.`, NEWER]);
			const file = memoryFile(made.agentId);
			fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(new RegExp(`(<!-- e: id=${newer} [^\n]*?)saved=2026-09-15 from=RC-0001`), `$1saved=2026-10-20 from=chat-learn_test_1 learned=2026-10-20`));
			assert(kit.notesOf(made.agentId).find((each) => each.id === newer)?.learned === "2026-10-20", "the newer note is planted as a learn saved it");
			model.replyFor = (call) => {
				if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
				return replyWith([{ op: "change", id: ferry, text: "The ferry leaves at 07:10.", sources: [ferry] }]);
			};
			await answered(made);
			const texts = kit.noteTexts(made.agentId);
			assert(kit.notesOf(made.agentId).find((each) => each.id === ferry)?.text === "- The ferry leaves at 07:10." && texts.split(NEWER).length === 2 && !texts.includes(OLDER), `the rewrite lands and the newer note stands alone, got ${texts}`);
			assert(inHistory(made, OLDER, ferry), `the older sentence is in History, got ${JSON.stringify(conversions(made).map((save) => save.changes))}`);
			const rewrite = conversions(made).find((save) => (save.changes ?? []).some((row) => row.what === "note" && row.id === ferry));
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, rewrite!.saveId));
			assert(kit.notesOf(made.agentId).find((each) => each.id === ferry)?.text === `- ${OLDER} The ferry leaves at 07:10.`, `Undo brings the old note back word for word, got ${kit.noteTexts(made.agentId)}`);
		} finally {
			reset();
		}
	});

	/**
	 * An old note with a sentence of no figure, date or name that a note learned later, under a topic of its own, says
	 * otherwise: a rewrite that leaves the sentence out hands it to the room's judging, which sets it aside as an older value.
	 */
	const ASIDE = "The scanner must not run during maintenance.";
	const NEWER_SCANNER = "The scanner must run during maintenance.";
	function asideRoom(title: string, more: string[] = []): { made: LearnRoom; ids: string[] } {
		const made = room(title, [summary(1, ["the office is in Kiel"], "2026-10-20")]);
		const ids = plantOld(made.agentId, [`${ASIDE} The ferry leaves at 07:10.`, NEWER_SCANNER, ...more]);
		const file = memoryFile(made.agentId);
		const doc = parseMemoryDocument(fs.readFileSync(file, "utf-8"));
		const old = doc.topics.find((topic) => topic.title === "Old topic")!;
		const newer = old.entries.find((entry) => entry.id === ids[1])!;
		old.entries = old.entries.filter((entry) => entry !== newer);
		doc.topics.push({ section: "Deep Memory", title: "Scanner", heading: "### Scanner", intro: "", entries: [{ ...newer, saved: "2026-10-20", from: "chat-learn_test_1", learned: "2026-10-20" }] });
		fs.writeFileSync(file, renderMemoryDocument(doc, "storage"));
		return { made, ids };
	}
	const asideRows = (made: LearnRoom) => readArchive(made.agentId).filter((each) => each.text === `- ${ASIDE}`);
	const replyAside = (ops: object[]) => (call: LearnCall) => `\`\`\`json\n${JSON.stringify({ ops: call.prompt.includes(OLD_NOTES_TASK) ? ops : [] })}\n\`\`\``;
	const summariesOr = (old: (call: LearnCall) => string) => (call: LearnCall) => (!call.prompt.includes(OLD_NOTES_TASK) && call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : old(call));

	await row("a sentence with no figure, date or name a rewrite of an old note leaves out and the room's judging sets aside as an older value is under Archived notes, word for word, with the old note's topic, day and source; no live note changes, and Undo of the save takes the row away", async () => {
		try {
			const { made, ids: [ferry] } = asideRoom("A plain sentence set aside");
			model.replyFor = summariesOr(replyAside([{ op: "change", id: ferry, text: "The ferry leaves at 07:10.", sources: [ferry] }]));
			await answered(made);
			const texts = kit.noteTexts(made.agentId);
			assert(kit.notesOf(made.agentId).find((each) => each.id === ferry)?.text === "- The ferry leaves at 07:10." && texts.split(NEWER_SCANNER).length === 2 && !texts.includes(ASIDE), `the rewrite lands and no live note says the sentence set aside, got ${texts}`);
			const rows = asideRows(made);
			assert(rows.length === 1 && rows[0].why === "update" && rows[0].topic === "Old topic" && rows[0].section === "Deep Memory" && rows[0].saved === "2026-09-15" && rows[0].from === "RC-0001", `the sentence is one Archived row of the update, word for word, with the old note's topic, day and source, got ${JSON.stringify(readArchive(made.agentId))}`);
			const rewrite = conversions(made).find((save) => (save.changes ?? []).some((row) => row.what === "note" && row.id === ferry));
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, rewrite!.saveId));
			assert(kit.notesOf(made.agentId).find((each) => each.id === ferry)?.text === `- ${ASIDE} The ferry leaves at 07:10.` && asideRows(made).length === 0, `Undo brings the old note back and takes the row away, got ${kit.noteTexts(made.agentId)} and ${JSON.stringify(readArchive(made.agentId))}`);
		} finally {
			reset();
		}
	});

	await row("a sentence the update's judging set aside comes back from Archived notes as a live note in the old note's topic, with its day and source, and leaves Archived notes", async () => {
		try {
			const { made, ids: [ferry] } = asideRoom("A plain sentence brought back");
			model.replyFor = summariesOr(replyAside([{ op: "change", id: ferry, text: "The ferry leaves at 07:10.", sources: [ferry] }]));
			await answered(made);
			const [aside] = asideRows(made);
			assert(aside, `the sentence is under Archived notes, got ${JSON.stringify(readArchive(made.agentId))}`);
			const back = await send("POST", `/api/persistent-agents/${made.agentId}/memory/archive/${aside.id}/restore`);
			assert(back.status === 200, `the restore is taken, got ${back.status} ${JSON.stringify(back.body)}`);
			const note = loadMemoryDocument(made.agentId).doc.topics.flatMap((topic) => topic.entries.map((entry) => ({ topic: topic.title, entry }))).find((each) => each.entry.text === `- ${ASIDE}`);
			assert(note?.topic === "Old topic" && note.entry.saved === "2026-09-15" && note.entry.from === "RC-0001", `it is a live note in the old note's topic, with its day and source, got ${JSON.stringify(note)}`);
			assert(asideRows(made).length === 0, `it leaves Archived notes, got ${JSON.stringify(readArchive(made.agentId))}`);
		} finally {
			reset();
		}
	});

	await row("a rewrite that is not applied leaves no Archived row of what the room's judging set aside while it was tried, and no note changes", async () => {
		try {
			// The rewrite's add says only words another note says, so it lands as no note and the ferry's time is said by none of the rewrite's notes.
			const { made, ids: [ferry] } = asideRoom("A rewrite not applied", ["The ferry leaves at 07:10."]);
			const before = kit.noteTexts(made.agentId);
			model.replyFor = summariesOr(replyAside([{ op: "change", id: ferry, text: "The ferry runs every day.", sources: [ferry] }, { op: "add", topic: "Old topic", text: "The ferry leaves at 07:10.", sources: [ferry] }]));
			await answered(made);
			assert(kit.notesOf(made.agentId).find((each) => each.id === ferry)?.text === `- ${ASIDE} The ferry leaves at 07:10.` && !kit.noteTexts(made.agentId).includes("every day"), `the rewrite is not applied, got ${kit.noteTexts(made.agentId)} (before: ${before})`);
			assert(asideRows(made).length === 0 && !readArchive(made.agentId).some((each) => each.text.includes("every day")), `no Archived row, got ${JSON.stringify(readArchive(made.agentId))}`);
		} finally {
			reset();
		}
	});

	await row("an update whose only Archived rows are words its judging set aside says they are under Archived notes; one that set nothing aside and left nothing out does not", async () => {
		try {
			const { made, ids: [ferry] } = asideRoom("Set aside, said on the line");
			model.replyFor = summariesOr(replyAside([{ op: "change", id: ferry, text: "The ferry leaves at 07:10.", sources: [ferry] }]));
			await answered(made);
			const archived = readArchive(made.agentId);
			assert(archived.length === 1 && archived[0].text === `- ${ASIDE}`, `the set-aside sentence is the one Archived row, got ${JSON.stringify(archived)}`);
			const text = lines(made).map((item) => learnedLineText(item.roomChange))[0] ?? "no line";
			assert(text === `${UPGRADE_DONE_LINE} ${UPGRADE_LEFT_OUT_LINE}`, `the line says where the set-aside words are, got ${text}`);

			const { made: kept, ids: [keptFerry] } = asideRoom("Nothing set aside");
			model.replyFor = summariesOr(replyAside([{ op: "change", id: keptFerry, text: `The ferry leaves at 07:10. ${ASIDE}`, sources: [keptFerry] }]));
			await answered(kept);
			assert(readArchive(kept.agentId).length === 0 && kit.noteTexts(kept.agentId).includes(`- The ferry leaves at 07:10. ${ASIDE}`), `the rewrite lands and nothing is archived, got ${kit.noteTexts(kept.agentId)} and ${JSON.stringify(readArchive(kept.agentId))}`);
			const plain = lines(kept).map((item) => learnedLineText(item.roomChange))[0] ?? "no line";
			assert(plain === UPGRADE_DONE_LINE, `the line says only that the update is done, got ${plain}`);
		} finally {
			reset();
		}
	});

	await row("a sentence with a figure a summary's change of an old note cuts, which the room's judging sets aside as an older value of a note learned later, is under Archived notes with the old note's topic, day and source; Undo of the save takes the row away", async () => {
		const FEE = "The pier fee is 40 euros.";
		const made = room("A cut value set aside", [summary(1, ["the radar scanner is now serviced every 10 months"], "2026-11-18")]);
		const [radar, newer] = plantOld(made.agentId, [`The radar scanner is serviced every 12 months. ${FEE}`, "The pier fee is 45 euros."]);
		const file = memoryFile(made.agentId);
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(new RegExp(`(<!-- e: id=${newer} [^\n]*?)saved=2026-09-15 from=RC-0001`), `$1saved=2026-10-20 from=chat-learn_test_1 learned=2026-10-20`));
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? moveOps([{ op: "change", id: radar, text: "The radar scanner is serviced every 10 months.", quote: "FACT the radar scanner is now serviced every 10 months" }]) : moveOps([]));
		await answered(made);
		reset();
		const texts = kit.noteTexts(made.agentId);
		assert(kit.notesOf(made.agentId).find((each) => each.id === radar)?.text === "- The radar scanner is serviced every 10 months." && !texts.includes("40 euros") && texts.split("45 euros").length === 2, `the change stands, the newer fee alone is live, got ${texts}`);
		const rows = readArchive(made.agentId).filter((each) => each.text === `- ${FEE}`);
		assert(rows.length === 1 && rows[0].why === "update" && rows[0].topic === "Old topic" && rows[0].saved === "2026-09-15" && rows[0].from === "RC-0001", `the cut sentence is one Archived row of the update, with the old note's topic, day and source, got ${JSON.stringify(readArchive(made.agentId))}`);
		const save = conversions(made).find((each) => (each.changes ?? []).some((row) => row.what === "note" && row.id === radar));
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, save!.saveId));
		assert(kit.notesOf(made.agentId).find((each) => each.id === radar)?.text === `- The radar scanner is serviced every 12 months. ${FEE}` && !readArchive(made.agentId).some((each) => each.text === `- ${FEE}`), `Undo brings the old note back and takes the row away, got ${kit.noteTexts(made.agentId)} and ${JSON.stringify(readArchive(made.agentId))}`);
	});

	await row("old notes that leave out the same sentence with no figure, date or name, merged in one rewrite or rewritten apart, keep it once", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("One sentence, three notes", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const RULE = "For the kiosk, the rule is: the till is counted by two people.";
			const [opens, closes, float] = plantOld(made.agentId, [`The kiosk opens at 07:00. ${RULE}`, `The kiosk closes at 18:00. ${RULE}`, `The kiosk float is 200 euros. ${RULE}`]);
			model.replyFor = (call) => {
				if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
				return replyWith([
					{ op: "change", id: opens, text: "The kiosk opens at 07:00 and closes at 18:00.", sources: [opens, closes] },
					{ op: "change", id: float, text: "The kiosk float is 200 euros.", sources: [float] },
				]);
			};
			await answered(made);
			const texts = kit.noteTexts(made.agentId);
			assert(texts.includes("The kiosk opens at 07:00 and closes at 18:00.") && texts.includes("- The kiosk float is 200 euros.\n") && !kit.notesOf(made.agentId).some((each) => each.id === closes), `both rewrites land, got ${texts}`);
			assert(texts.split(RULE).length === 2, `the rule stays once, word for word, got ${texts}`);
		} finally {
			reset();
		}
	});

	await row("a rewrite of an old note that leaves out a sentence with no figure, date or name and longer than a note may be keeps all its words, in notes under the limit", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("A long sentence", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const LONG = "For visitors to the harbour office, the rule is: every visitor signs the book at the front desk, wears the orange vest on the quay, stays behind the yellow line while the cranes work, keeps clear of the mooring lines when a ship comes alongside, asks the duty officer before taking photographs of the berths, and hands the vest back at the gate when leaving the harbour grounds.";
			const [office] = plantOld(made.agentId, [`The harbour office opens at 08:00. ${LONG}`]);
			model.replyFor = (call) => {
				if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
				return replyWith([{ op: "change", id: office, text: "The harbour office opens at 08:00.", sources: [office] }]);
			};
			await answered(made);
			const notes = kit.notesOf(made.agentId);
			assert(LONG.length > 300 && notes.find((each) => each.id === office)?.text === "- The harbour office opens at 08:00.", `the rewrite lands, got ${kit.noteTexts(made.agentId)}`);
			const pieces = notes.filter((each) => each.id !== office && each.text.length > 2 && LONG.includes(each.text.slice(2))).map((each) => each.text.slice(2));
			assert(pieces.length >= 2 && pieces.every((each) => each.length <= 300) && pieces.join(" ") === LONG, `the sentence stays whole, in notes of 300 characters at most, got ${JSON.stringify(pieces)}`);
		} finally {
			reset();
		}
	});

	await row("the newer-words call shows no older note over 300 characters, and is not made when only such a note could be brought up to date; a shorter note of the same subject is shown", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		const LONG = "The lease of the kiosk with Harbour Estates costs 410 euros a month until 31 December 2028, paid on the first working day to the harbour office, with the key at the ferry desk, the alarm code 4417 kept by the harbour master, the insurance with Corran Mutual under policy CIM-88-20931, and the cleaning by Brightway on Fridays.";
		const SHORT = "The lease of the kiosk with Harbour Estates costs 410 euros a month until 31 December 2028.";
		const RISE = "the kiosk lease rises to 435 euros a month from 1 January 2027";
		try {
			assert(LONG.length > NOTE_LIMIT_CHARS && SHORT.length <= NOTE_LIMIT_CHARS, `the planted notes are over and under the limit, got ${LONG.length} and ${SHORT.length}`);
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]));
			const asked = async (text: string) => {
				const made = room(`Older note of ${text.length}`, [summary(1, [RISE], "2026-10-20")]);
				// Beside other notes, so the room's words tell the kiosk's note apart.
				plantOld(made.agentId, Array.from({ length: 20 }, (_, k) => `The harbour walk ${k} passes the ${["maps", "postcards", "stamps"][k % 3]} shelf.`));
				const [id] = plantOld(made.agentId, [text]);
				const since = model.learnCalls.length;
				await answered(made);
				return { id, calls: model.learnCalls.slice(since).filter((call) => call.prompt.includes(NEWER_WORDS_TASK)) };
			};
			const long = await asked(LONG);
			assert(long.calls.length === 0, `no newer-words call for a note over the limit, got ${long.calls.length}: ${long.calls.map((call) => call.prompt.slice(call.prompt.indexOf("## New notes"))).join(" | ")}`);
			const short = await asked(SHORT);
			assert(short.calls.length === 1 && short.calls[0].prompt.includes(`[${short.id}]`), `the shorter note is shown, got ${short.calls.length} calls`);
		} finally {
			reset();
		}
	});

	await row("the old notes' pass reads whole topics, every read at once: 800 old notes in a few calls, 30 in one", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		// The old notes' calls since `since`: answered gives the summaries' calls only.
		const oldCalls = (since: number) => model.learnCalls.slice(since).filter((call) => call.prompt.includes(OLD_NOTES_TASK));
		try {
			const small = room("Thirty old notes", [summary(1, ["the courier is Hermes"], "2026-10-20")]);
			plantOld(small.agentId, Array.from({ length: 30 }, (_, k) => `Old point ${k}: the desk settled account ${k} long ago.`));
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]));
			let since = model.learnCalls.length;
			await answered(small);
			assert(oldCalls(since).length === 1, `30 old notes: one call, got ${oldCalls(since).length}`);
			const big = room("Eight hundred old notes", [summary(1, ["the courier is Hermes"], "2026-10-20")]);
			for (let topic = 0; topic < 40; topic += 1) plantOld(big.agentId, Array.from({ length: 20 }, (_, k) => `Old point ${topic * 20 + k}: the desk settled account ${topic * 20 + k} of shelf ${topic} long ago.`));
			// Every old notes' call waits until two are out at once, so the calls in flight can be counted.
			model.holdIf = (call) => call.prompt.includes(OLD_NOTES_TASK);
			since = model.learnCalls.length;
			const going = answered(big);
			const until = Date.now() + 60_000;
			while (model.held.length < 2) {
				assert(Date.now() < until, `two old notes' calls go out at once, got ${model.held.length}`);
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			model.letHeldGo();
			await going;
			const calls = oldCalls(since);
			assert(calls.length <= 6 && calls.length >= 2, `800 old notes: a few calls, got ${calls.length}`);
			// A room at the largest memory size, full of old notes, on a model with a small reply limit: far more reads than
			// ten, and every one goes out at once.
			const huge = room("Many old notes", [summary(1, ["the courier is Hermes"], "2026-10-20")]);
			writePersistentRoomMaintenanceSettings(huge.agentId, { memoryBudgetTokens: MEMORY_BUDGET_MAX_TOKENS, memoryBudgetSettled: true });
			for (let topic = 0; topic < 160; topic += 1) plantOld(huge.agentId, Array.from({ length: 20 }, (_, k) => `Old point ${topic * 20 + k}: the desk settled account ${topic * 20 + k} of shelf ${topic} long ago.`));
			model.holdIf = (call) => call.prompt.includes(OLD_NOTES_TASK);
			const many = answered(huge, { ...CHAT, model: SMALL_MODEL });
			// The move's steps: its one summary and each read of old notes.
			const reads = () => (convert.moveProgressOf(huge.agentId)?.of ?? 0) - 1;
			const by = Date.now() + 60_000;
			while (model.held.length < 11 || model.held.length < reads()) {
				assert(Date.now() < by, `every old notes' call goes out at once, got ${model.held.length} of ${reads()}`);
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			model.holdIf = () => false;
			model.letHeldGo();
			await many;
		} finally {
			reset();
		}
	});

	await row("a room made from a room rewrites only the notes its old room still owed: a copy from a room that owes its update reads them at its first answer, a copy from a room whose update is done calls no old notes' pass", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		const { createRoomFromRoom } = await import("../src/room-from-room.js");
		const copyOf = async (from: LearnRoom, name: string) => (await createRoomFromRoom(from.agentId, { name, folder: { kind: "later" }, bring: { files: false, notes: true, instructions: false, skills: false, connectors: false, quote: false, items: false } }, { device: "computer", exposure: { isHidden: () => false, setExposed: () => {} }, checkFolder: () => {} })).roomId;
		const OLD = ["The courier is Hermes.", "The van is serviced in March."];
		const oldCallsFor = async (agentId: string) => {
			// Its first conversation, open as the page opens it.
			kit.openThread(agentId, "pi_copy_first");
			const since = model.learnCalls.length;
			convert.convertSummariesAfterAnswer(agentId, "pi_copy_first", CHAT);
			await convert.summariesSettledForTests();
			return model.learnCalls.slice(since).filter((call) => call.prompt.includes(OLD_NOTES_TASK));
		};
		try {
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]));
			const owing = room("Owes its update", []);
			plantOld(owing.agentId, OLD);
			const fromOwing = await copyOf(owing, "Copy of a room that owes");
			const owed = await oldCallsFor(fromOwing);
			assert(owed.length === 1 && OLD.every((text) => owed[0].prompt.includes(text)), `the copy reads the old notes it was owed, got ${owed.length} calls`);
			const done = room("Update done", []);
			plantOld(done.agentId, OLD);
			await answered(done);
			const fromDone = await copyOf(done, "Copy of an updated room");
			const none = await oldCallsFor(fromDone);
			assert(none.length === 0 && kit.noteTexts(fromDone).includes("The courier is Hermes."), `a copy of an updated room calls no old notes' pass, got ${none.length} calls`);
		} finally {
			reset();
		}
	});

	await row("the old notes' pass merges notes that say the same thing: a note merged with all it says leaves, its words in History and none in Archived notes; a merge that loses a value is refused and its notes stay word for word; Undo brings the merged note back word for word", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("Merges", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const [courier, again, van, tyres] = plantOld(made.agentId, ["The courier is Hermes.", "Hermes is the courier for all parcels.", "The van is serviced in March.", "The van's tyres come from Pirelli."]);
			// The four old notes as they were: a first save also gives the room's starter its id and drops its template line.
			const planted = () => JSON.stringify(kit.notesOf(made.agentId).filter((each) => [courier, again, van, tyres].includes(each.id)));
			const notesBefore = planted();
			model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? replyWith([
				{ op: "change", id: courier, text: "Hermes is the courier for all parcels.", sources: [courier, again] },
				{ op: "change", id: van, text: "The van is serviced in March.", sources: [van, tyres] },
			]) : call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]));
			await answered(made);
			const texts = kit.noteTexts(made.agentId);
			assert(texts.split("Hermes").length === 2 && texts.includes("The van is serviced in March.") && texts.includes("The van's tyres come from Pirelli."), `one courier note, and both van notes as they were, got ${texts}`);
			const archived = readArchive(made.agentId);
			assert(inHistory(made, "The courier is Hermes.") && inHistory(made, "Hermes is the courier for all parcels."), "the merged courier notes' words are in History");
			assert(archived.length === 0, `no old note goes to Archived notes, got ${JSON.stringify(archived.map((each) => [each.why, each.text]))}`);
			const record = conversions(made).map((save) => save.record?.run).find((run) => Number(run?.rewritten) > 0);
			assert(record?.rewritten === 1 && record?.leftOut === undefined && record?.valuesGone === undefined, `the record counts the one rewrite, and leaves out no old note, got ${JSON.stringify(record)}`);
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made).at(-1)!.saveId));
			assert(planted() === notesBefore, `Undo brings every old note back word for word and in its place, got ${kit.noteTexts(made.agentId)}`);
		} finally {
			reset();
		}
	});

	await row("a merge of old notes that brings a value none of them holds is refused whole, asked again once, and its notes stay word for word", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		let asked = 0;
		try {
			const made = room("Merge refused", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const [courier, again] = plantOld(made.agentId, ["The courier is Hermes.", "Hermes is the courier for all parcels."]);
			model.replyFor = (call) => {
				if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
				asked += 1;
				return replyWith([{ op: "change", id: courier, text: "Hermes is the courier for all 40 parcels.", sources: [courier, again] }]);
			};
			await answered(made);
			const texts = kit.noteTexts(made.agentId);
			assert(asked === 2 && texts.includes("The courier is Hermes.") && texts.includes("Hermes is the courier for all parcels.") && !texts.includes("40 parcels"), `asked twice, both notes stand word for word, got ${asked} and ${texts}`);
		} finally {
			reset();
		}
	});

	await row("a rewrite of old notes that drops a figure, an amount, a date, a code or a name of them is refused: those notes stay word for word, asked again once, none in Archived notes; one that keeps every value lands", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		let asked = 0;
		try {
			const made = room("Lossless", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const kept = [
				"The hull policy number with Corran Insurance Mutual is CIM-88-20931 and the excess is 7,500 euros per claim.",
				"The pension scheme is with Northlight Mutual, scheme number NL-PS-7714; the cooperative pays 6 percent.",
				"The paper supplier's customer code is AB123456.",
				"The lease of the kiosk costs 410 euros a month until 31 December 2028.",
				"The van's tyres come from Pirelli.",
			];
			const [hull, pension, supplier, kiosk, tyres, van] = plantOld(made.agentId, [...kept, "The van is serviced in March; it is white."]);
			model.replyFor = (call) => {
				if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
				asked += 1;
				return replyWith([
					{ op: "change", id: hull, text: "The hull policy with Corran Insurance Mutual has an excess of 7,500 euros per claim.", sources: [hull] },
					{ op: "change", id: pension, text: "The pension scheme is with Northlight Mutual; the cooperative pays 6 percent.", sources: [pension] },
					{ op: "change", id: supplier, text: "The paper supplier has a customer code.", sources: [supplier] },
					{ op: "change", id: kiosk, text: "The kiosk lease costs 410 a month until 31 December.", sources: [kiosk] },
					{ op: "change", id: tyres, text: "The van's tyres are serviced with the van.", sources: [tyres] },
					{ op: "change", id: van, text: "The white van is serviced in March.", sources: [van] },
				]);
			};
			await answered(made);
			const notes = kit.notesOf(made.agentId);
			const textOf = (id: string) => notes.find((each) => each.id === id)?.text.replace(/^-\s*/, "");
			assert([hull, pension, supplier, kiosk, tyres].every((id, at) => textOf(id) === kept[at]), `each note a rewrite would lose a value of stays word for word, got ${JSON.stringify(notes.map((each) => [each.id, each.text]))}`);
			assert(textOf(van) === "The white van is serviced in March.", `the rewrite that keeps every value lands, got ${textOf(van)}`);
			assert(asked === 2, `the refused rewrites are asked again once, got ${asked} calls`);
			const archived = readArchive(made.agentId).filter((each) => /CIM-88|NL-PS|AB123456|kiosk|Pirelli/.test(each.text));
			assert(archived.length === 0, `none of them is in Archived notes, got ${JSON.stringify(archived.map((each) => [each.why, each.text]))}`);
		} finally {
			reset();
		}
	});

	await row("a rewrite that says an old note's values in another way lands: a time, a number in words, a code or a name spaced or broken across lines, a name before a closing quote, thousands as k, a weight after a month; a rounded figure is still refused", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("Same values, other words", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const lands: Array<[string, string]> = [
				["Ilse prefers a call before 7:00.", "Ilse prefers a call before 7am."],
				["The late ferry leaves at 19:30.", "The late ferry leaves at 7.30 pm."],
				["The ferry runs 3 extra sailings in July.", "The ferry runs three extra sailings in July."],
				["The bow thruster is serviced every 17 months.", "The bow thruster is serviced every seventeen months."],
				["The car deck holds 40 cars.", "The car deck holds forty cars."],
				["Policy CIM-88-20931 covers the hull.", "Policy CIM 88 20931 covers the hull."],
				["The harbour contact is Rurik Lunde-Mohr.", "The harbour contact is Rurik Lunde Mohr."],
				["The pilot on call is Sigrun Aas-Berge.", "The pilot on call is Sigrun Aas-\nBerge."],
				["Every report is signed 'I. Varnholt, Operations'.", "Each report is signed 'I. Varnholt, Operations'."],
				["The repair reserve stands at 62k euros.", "The repair reserve stands at 62,000 euros."],
				["In December 5 g of saffron cost 40 euros.", "Saffron cost 40 euros for 5 g in December."],
			];
			const ROUNDED: [string, string] = ["The freight contract pays 51,392 euros a year.", "The freight contract pays about 51.4k euros a year."];
			const ids = plantOld(made.agentId, [...lands.map(([was]) => was), ROUNDED[0]]);
			model.replyFor = (call) => {
				if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
				return replyWith([...lands, ROUNDED].map(([, text], at) => ({ op: "change", id: ids[at], text, sources: [ids[at]] })));
			};
			await answered(made);
			const notes = kit.notesOf(made.agentId);
			const textOf = (id: string) => notes.find((each) => each.id === id)?.text.replace(/^-\s*/, "");
			// A note holds no line break: the rewrite's lands as a space.
			const missed = lands.filter(([, text], at) => textOf(ids[at]) !== text.replace(/\s+/g, " "));
			assert(missed.length === 0, `each rewrite that keeps every value in another form lands, got ${JSON.stringify(missed.map(([was]) => [was, textOf(ids[lands.findIndex(([each]) => each === was)])]))}`);
			assert(textOf(ids[lands.length]) === ROUNDED[0], `a rounded figure is refused and the note stays word for word, got ${textOf(ids[lands.length])}`);
		} finally {
			reset();
		}
	});

	await row("a rewrite of an older and a newer old note keeps every value of the newer one live: what it takes from the newer note is as new as that note, never put by as an older value", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("Older and newer", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const [older, newer] = plantOld(made.agentId, [
				"The freight contract is with Vey Harbour Freight.",
				"The freight contract with Vey Harbour Freight pays 51,392 euros a year. The bow thruster overhaul costs 78,846 euros.",
			]);
			// The older note from March, the newer from September.
			const file = memoryFile(made.agentId);
			fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(new RegExp(`(<!-- e: id=${older} )`), "$1learned=2026-03-02 ").replace(new RegExp(`(<!-- e: id=${newer} )`), "$1learned=2026-09-19 "));
			model.replyFor = (call) => {
				if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
				return replyWith([
					{ op: "change", id: older, text: "The freight contract with Vey Harbour Freight pays 51,392 euros a year.", sources: [older, newer] },
					{ op: "add", topic: "Old topic", text: "The bow thruster overhaul costs 78,846 euros.", sources: [newer] },
				]);
			};
			await answered(made);
			const live = kit.notesOf(made.agentId).map((each) => each.text).join("\n");
			assert(live.includes("51,392") && live.includes("78,846"), `every value of the newer note is in a live note, got ${JSON.stringify(kit.notesOf(made.agentId).map((each) => [each.id, each.text]))} / archived ${JSON.stringify(readArchive(made.agentId).map((each) => [each.why, each.text]))}`);
		} finally {
			reset();
		}
	});

	await row("the newer-words call is sized as an old notes' call: its older notes fit a reply under half the model's reply limit, in several calls where there are many, and each brings its note up to date", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		const SHELVES = 150;
		try {
			const made = room("Many newer values", [summary(1, Array.from({ length: SHELVES }, (_, k) => `the harbour kiosk shelf ${k} now rents for ${500 + k} euros a month`), "2026-10-20")]);
			const olds = plantOld(made.agentId, Array.from({ length: SHELVES }, (_, k) => `The harbour kiosk shelf ${k} rents for ${300 + k} euros a month, paid to the harbour office on the first working day, with the key kept at the ferry desk beside shelf ${k}.`));
			const calls: string[] = [];
			model.replyFor = (call) => {
				if (call.prompt.includes(SUMMARIES_TASK)) return summariesFactsReply(call.prompt);
				if (!call.prompt.includes(NEWER_WORDS_TASK)) return replyWith([]);
				calls.push(call.prompt);
				// Each new note shown brings the older note of its shelf up to date.
				return replyWith([...call.prompt.matchAll(/- \[(M\d+)\] [^\n]*shelf (\d+) now rents for (\d+)/g)].flatMap(([, added, shelf, rent]) => {
					const id = olds[Number(shelf)];
					return call.prompt.includes(`[${id}]`) ? [{ op: "change", id, text: `The harbour kiosk shelf ${shelf} rents for ${rent} euros a month, paid to the harbour office on the first working day, with the key kept at the ferry desk beside shelf ${shelf}.`, sources: [added] }] : [];
				}));
			};
			await answered(made);
			const notesShown = (prompt: string) => prompt.slice(prompt.indexOf("## New notes")).length / 4;
			assert(calls.length >= 2 && calls.every((prompt) => notesShown(prompt) <= 16_384 / 2 / 1.5), `each newer-words call's older notes fit a reply under half the limit, got ${calls.map((prompt) => Math.round(notesShown(prompt)))}`);
			const texts = kit.notesOf(made.agentId).map((each) => each.text);
			const updated = Array.from({ length: SHELVES }, (_, k) => k).filter((k) => texts.some((text) => text.includes(`shelf ${k} rents for ${500 + k} euros`)));
			assert(updated.length === SHELVES, `every older note is brought up to date, got ${updated.length} of ${SHELVES}`);
		} finally {
			reset();
		}
	});

	await row("a summary's newer value of an old note it was never shown changes that note in place, its other values kept; a note of another subject with the same figure stays, and so does a note whose change would lose a value", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		const KIOSK = "The lease of the kiosk with Harbour Estates costs 410 euros a month until 31 December 2028.";
		const VAN = "The van's insurance costs 410 euros a month.";
		const RISE = "the kiosk lease rises to 435 euros a month from 1 January 2027";
		/** The room's two old notes beside many it reads first, and the summary that gives the kiosk's newer value. */
		const made = (label: string) => {
			const one = room(label, [summary(1, [RISE], "2026-10-20")]);
			plantOld(one.agentId, Array.from({ length: 60 }, (_, k) => `The kiosk shelf ${k} holds the ${["maps", "postcards", "stamps"][k % 3]} for the harbour walk ${k}.`));
			const [kiosk, van] = plantOld(one.agentId, [KIOSK, VAN]);
			return { one, kiosk, van };
		};
		/** Each newer-words call's reply: `fold` gives the kiosk's new words, the van's always taken to the new figure too. */
		const newerReply = (kiosk: string, van: string, fold: string) => (call: LearnCall) => {
			if (call.prompt.includes(SUMMARIES_TASK)) return summariesFactsReply(call.prompt);
			if (!call.prompt.includes(NEWER_WORDS_TASK)) return replyWith([]);
			const added = /\[(M\d+)\][^\n]*435/.exec(call.prompt)?.[1] ?? "M1";
			return replyWith([
				{ op: "change", id: kiosk, text: fold, sources: [added] },
				{ op: "change", id: van, text: "The van's insurance costs 435 euros a month.", sources: [added] },
			]);
		};
		try {
			const { one, kiosk, van } = made("Kiosk lease");
			const since = model.learnCalls.length;
			model.replyFor = newerReply(kiosk, van, "The lease of the kiosk with Harbour Estates costs 435 euros a month from 1 January 2027 until 31 December 2028.");
			await answered(one);
			const notes = kit.notesOf(one.agentId);
			const textOf = (id: string) => notes.find((each) => each.id === id)?.text.replace(/^-\s*/, "");
			assert(waitingOf(one.agentId).length === 0, `the summary is moved, got ${waitingOf(one.agentId).length} waiting`);
			assert(textOf(kiosk) === "The lease of the kiosk with Harbour Estates costs 435 euros a month from 1 January 2027 until 31 December 2028.", `the old note takes the newer value in place, its end date kept, got ${textOf(kiosk)}`);
			assert(notes.filter((each) => each.text.includes("435")).length === 1, `no second note says the new value, got ${JSON.stringify(notes.filter((each) => each.text.includes("435")).map((each) => [each.id, each.text]))}`);
			assert(textOf(van) === VAN, `the note of another subject with the same figure stays word for word, got ${textOf(van)}`);
			const asked = model.learnCalls.slice(since).filter((call) => call.prompt.includes(NEWER_WORDS_TASK));
			assert(asked.length === 1 && asked[0].prompt.includes(kiosk) && !asked[0].prompt.includes(van), `one call is shown the kiosk's note and not the van's, got ${asked.map((call) => call.prompt.slice(call.prompt.indexOf("##")))}`);
			// A change that loses the landlord's name is not taken: the old note stays word for word, the newer value beside it.
			const { one: lossy, kiosk: lossyKiosk } = made("Kiosk lease, name lost");
			model.replyFor = newerReply(lossyKiosk, van, "The lease of the kiosk costs 435 euros a month from 1 January 2027 until 31 December 2028.");
			await answered(lossy);
			const left = kit.notesOf(lossy.agentId);
			assert(left.find((each) => each.id === lossyKiosk)?.text === `- ${KIOSK}` && left.some((each) => each.id !== lossyKiosk && each.text.includes("435")), `the old note stays and the newer value stands beside it, got ${JSON.stringify(left.filter((each) => /kiosk lease|of the kiosk/i.test(each.text)).map((each) => [each.id, each.text]))}`);
		} finally {
			reset();
		}
	});

	await row("an old notes' call is sized so its reply fits half the model's reply limit, and a reply cut at the limit leaves its notes word for word, not asked again", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		try {
			const made = room("Sized reads", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
			const planted = plantOld(made.agentId, Array.from({ length: 300 }, (_, k) => `Old point ${k}: the desk settled account ${k} with the harbour office long ago, and the file for it sits on shelf ${k % 9} in the back room.`));
			let calls: string[] = [];
			model.replyFor = (call) => {
				if (call.prompt.includes(OLD_NOTES_TASK)) {
					calls.push(call.prompt);
					// Cut inside its answer: the block never closes.
					return '```json\n{"ops": [{"op": "change", "id": "m-0001", "text": "Old point 0: the desk settled';
				}
				return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]);
			};
			// Every old notes' reply is cut at the limit: the stand-in's model has a 16,384-token reply limit.
			model.finishFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? "length" : "stop");
			await answered(made);
			const notesShown = (prompt: string) => prompt.slice(prompt.indexOf("## Notes")).length / 4;
			assert(calls.length >= 2 && calls.every((prompt) => notesShown(prompt) <= 16_384 / 2 / 1.5), `each call's notes fit a reply under half the limit, got ${calls.map((prompt) => Math.round(notesShown(prompt)))}`);
			const reads = new Set(calls.map((prompt) => (prompt.match(/\[m-\d+/g) ?? []).sort().join()));
			assert(reads.size === calls.length, `a cut read is not asked again, got ${calls.length} calls for ${reads.size} reads`);
			const texts = kit.noteTexts(made.agentId);
			assert(planted.every((id, k) => texts.includes(`Old point ${k}: the desk settled account ${k} with`)), "every old note stays word for word");
		} finally {
			reset();
		}
	});

	await row("a rate refusal of an old notes' call fails nothing: the pass takes one call fewer at once and asks it again, and every old note is read", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		let refused = 0;
		try {
			const made = room("Rate refused", [summary(1, ["the courier is Hermes"], "2026-10-20")]);
			for (let topic = 0; topic < 40; topic += 1) plantOld(made.agentId, Array.from({ length: 20 }, (_, k) => `Old point ${topic * 20 + k}: the desk settled account ${topic * 20 + k} of shelf ${topic} long ago.`));
			model.refuseIf = (call) => call.prompt.includes(OLD_NOTES_TASK) && refused++ === 0;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : replyWith([]));
			await answered(made);
			const shown = new Set(model.learnCalls.filter((call) => call.prompt.includes(OLD_NOTES_TASK)).flatMap((call) => call.prompt.match(/\[m-\d+/g) ?? []));
			assert(refused >= 1 && shown.size >= 800 && waitingOf(made.agentId).length === 0 && lines(made).length === 1, `the update ends with every old note read, got ${shown.size} notes read and ${lines(made).length} line`);
		} finally {
			model.refuseIf = () => false;
			reset();
		}
	});

	await row("a room with nothing to make notes from ends its update at once: no call, no line, nothing alarming; one huge old note ends it all the same", async () => {
		const empty = room("Nothing to move", []);
		assert((await answered(empty)).filter((call) => call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(OLD_NOTES_TASK)).length === 0 && allLines(empty).length === 0, "no call and no line");
		const huge = room("One huge note", []);
		plantOld(huge.agentId, [`The archive shelf list: ${Array.from({ length: 400 }, (_, k) => `box ${k} holds the ${k}th year's ledgers`).join("; ")}.`]);
		model.replyFor = () => "no list";
		await answered(huge);
		await answered(huge);
		reset();
		const calls = model.learnCalls.length;
		await answered(huge);
		assert(model.learnCalls.length === calls && allLines(huge).every((item) => item.roomChange.upgrade !== "running"), `the update ends, and no line says it is still under way, got ${allLines(huge).map((item) => learnedLineText(item.roomChange)).join(" | ")}`);
	});

	await row("after the update a room has no open item: the room's, hers and a pinned one are notes with their words, hers and the pinned one word for word and never sent to be reshaped, a done one stays done, all in the update's one line, and Undo of the update puts them back on the list", async () => {
		const made = room("Old items", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
		const file = memoryFile(made.agentId);
		plantOldItem(file, "- Order the new chairs for the office.");
		const pinnedItem = plantOldItem(file, "- Renew the parking permit.");
		const doneItem = plantOldItem(file, "- Send the tax form.");
		assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${pinnedItem}`, { pinned: true })).status === 200, "her pin saves");
		assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${doneItem}`, { status: "done" })).status === 200, "her tick saves");
		savedOn(made.agentId, await addedByHer(made.agentId, "item", "- Call Ilse about the lease."), "2026-09-15");
		const before = kit.notesOf(made.agentId);
		const hers = before.find((each) => each.text.includes("Call Ilse"))!;
		const pinned = before.find((each) => each.id === pinnedItem)!;
		const from = moveCalls().length;
		await answered(made);
		const calls = moveCalls().slice(from);
		reset();
		const notes = kit.notesOf(made.agentId);
		const of = (id: string) => notes.find((each) => each.id === id);
		assert(notes.filter((each) => each.kind === "item" && each.status !== "done").length === 0, `no open item is left, got ${JSON.stringify(notes.filter((each) => each.kind === "item"))}`);
		assert(of(hers.id)?.kind === "fact" && of(hers.id)?.text === hers.text && of(pinnedItem)?.kind === "fact" && of(pinnedItem)?.pinned === true && of(pinnedItem)?.text === pinned.text, `hers and the pinned one are notes, word for word, the pin kept, got ${JSON.stringify([of(hers.id), of(pinnedItem)])}`);
		assert(kit.noteTexts(made.agentId).includes("new chairs") && notes.filter((each) => each.text.includes("new chairs")).every((each) => each.kind === "fact"), `the room's item is a note, its words kept, got ${JSON.stringify(notes.filter((each) => each.text.includes("chairs")))}`);
		assert(of(doneItem)?.kind === "item" && of(doneItem)?.status === "done", `the done item stays done, got ${JSON.stringify(of(doneItem))}`);
		assert(calls.some((call) => call.prompt.includes(OLD_NOTES_TASK) && call.prompt.includes("new chairs")) && calls.filter((call) => call.prompt.includes(OLD_NOTES_TASK)).every((call) => !call.prompt.includes("Call Ilse") && !call.prompt.includes("parking permit")), "the room's own item is sent to be reshaped with the old notes; hers and the pinned one never are");
		assert(new Set(conversions(made).map((save) => save.record?.lineId)).size === 1 && lines(made).length === 1 && lines(made)[0].roomChange.upgrade === "done", `the update's saves, the change of the items among them, are under its one line, got ${lines(made).length} lines`);
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made).at(-1)!.saveId));
		const back = kit.notesOf(made.agentId);
		const open = back.filter((each) => each.kind === "item" && each.status !== "done").map((each) => each.text);
		assert(open.includes(hers.text) && open.includes(pinned.text) && open.some((text) => text.includes("new chairs")) && back.find((each) => each.id === pinnedItem)?.pinned === true, `Undo of the update puts each back on the list, got ${JSON.stringify(open)}`);
	});

	await row("a room with open items from before and nothing else runs the update with her next message: the room's own item is reshaped as an old note, hers is a note word for word, and a room with only hers pays no call", async () => {
		const made = room("Only items", []);
		plantOldItem(memoryFile(made.agentId), "- Order the new chairs for the office.");
		savedOn(made.agentId, await addedByHer(made.agentId, "item", "- Call Ilse about the lease."), "2026-09-15");
		const from = moveCalls().length;
		await answered(made);
		const calls = moveCalls().slice(from);
		reset();
		const notes = kit.notesOf(made.agentId);
		assert(notes.every((each) => each.kind !== "item") && kit.noteTexts(made.agentId).includes("new chairs") && notes.some((each) => each.text === "- Call Ilse about the lease."), `both are notes, got ${JSON.stringify(notes)}`);
		assert(calls.length === 1 && calls[0].prompt.includes(OLD_NOTES_TASK) && calls[0].prompt.includes("new chairs") && !calls[0].prompt.includes("Call Ilse"), `one call reshapes the room's own item, never hers, got ${calls.length}`);
		const onlyHers = room("Only her items", []);
		plantHersBefore(onlyHers, "Ask the bank about the loan.", "add");
		const file = memoryFile(onlyHers.agentId);
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace(/(<!-- e: id=\S+) kind=fact/, "$1 kind=item status=open"));
		assert(kit.notesOf(onlyHers.agentId).some((each) => each.kind === "item" && each.text.includes("Ask the bank")), "her old item is on the list");
		const fromHers = moveCalls().length;
		await answered(onlyHers);
		assert(moveCalls().length === fromHers && kit.notesOf(onlyHers.agentId).some((each) => each.kind === "fact" && each.text.includes("Ask the bank")) && lines(onlyHers).length === 1, "a room with only her items pays no call, and her item is a note, under the update's line");
	});

	await row("with Memory off the open items stay on the list; once she turns it on, her next message makes them notes", async () => {
		const made = room("Items off", [], { memory: false });
		plantOldItem(memoryFile(made.agentId), "- Order the new chairs for the office.");
		const before = fs.readFileSync(memoryFile(made.agentId), "utf-8");
		await answered(made);
		assert(fs.readFileSync(memoryFile(made.agentId), "utf-8") === before, "Memory off: the room's memory is not touched");
		kit.setMemoryOn(made.agentId, true, kit.switchedOn());
		await answered(made);
		reset();
		assert(kit.notesOf(made.agentId).every((each) => each.kind !== "item") && kit.noteTexts(made.agentId).includes("new chairs"), `Memory on: the item is a note, got ${JSON.stringify(kit.notesOf(made.agentId))}`);
	});

	await row("in a zone ahead of UTC, in the hours its day is the day after the UTC day, an open item and a note she saves now are not from before: no move is owed or starts, and after her next answer the item is still open and memory as she left it", async () => {
		await aheadOfUtc(async () => {
			const made = room("Ahead of UTC", []);
			const item = await addedByHer(made.agentId, "item", "- Call Ilse about the lease.");
			const note = await addedByHer(made.agentId, "fact", "- The office opens at 8.", "Office");
			const before = fs.readFileSync(memoryFile(made.agentId), "utf-8");
			assert(convert.moveProgressOf(made.agentId) === null, `no move is owed, got ${JSON.stringify(convert.moveProgressOf(made.agentId))}`);
			const calls = model.learnCalls.length;
			await answered(made);
			const after = kit.notesOf(made.agentId);
			assert(model.learnCalls.length === calls && conversions(made).length === 0 && allLines(made).length === 0, `no move starts: no call, no save, no line, got ${model.learnCalls.length - calls} calls and ${conversions(made).length} saves`);
			assert(after.find((each) => each.id === item)?.kind === "item" && after.find((each) => each.id === item)?.status === "open" && after.find((each) => each.id === note)?.kind === "fact", `the item is still open and the note a note, got ${JSON.stringify(after.filter((each) => each.id === item || each.id === note))}`);
			assert(fs.readFileSync(memoryFile(made.agentId), "utf-8") === before, "memory is byte for byte as she left it");
		});
	});

	await row("a room whose update was done on an earlier day keeps that day through a Forget and its next answer: an open item she saved since stays open, no move starts and nothing is paid", async () => {
		const made = room("Forget keeps the start", []);
		const doneAt = new Date(Date.now() - 3 * DAY_MS).toISOString();
		const record = updateDoneAt(made, doneAt);
		const item = await addedByHer(made.agentId, "item", "- Renew the parking permit.");
		savedOn(made.agentId, item, utcDay(Date.now() - DAY_MS));
		const url = `/api/persistent-agents/${made.agentId}/memento`;
		const asked = await send("POST", url, { conversationId: made.threadId, preview: true });
		assert(asked.status === 200, `the Forget's question is answered, got ${asked.status} ${JSON.stringify(asked.body)}`);
		const forgot = await send("POST", url, { conversationId: made.threadId, clears: asked.body.questionKey });
		const next = kit.pa.getPersistentAgentRuntimeState(made.agentId).activeThreadId;
		assert(forgot.status === 200 && next && next !== made.threadId, `the Forget opens a fresh conversation, got ${forgot.status} ${JSON.stringify(forgot.body)?.slice(0, 200)}`);
		// As the room's next open runs it, before its session binds (room-socket.ts).
		await runMemoryUpdate(made.agentId);
		const kept = () => JSON.parse(fs.readFileSync(record, "utf-8"));
		assert(kept().doneAt === doneAt && kept().chat === next, `the day learning started is unchanged, for the fresh conversation, got ${JSON.stringify(kept())}`);
		const calls = model.learnCalls.length;
		convert.convertSummariesAfterAnswer(made.agentId, next, CHAT);
		await convert.summariesSettledForTests();
		const now = kit.notesOf(made.agentId).find((each) => each.id === item);
		assert(model.learnCalls.length === calls && conversions(made).length === 0 && convert.moveProgressOf(made.agentId) === null, `no move starts and nothing is paid, got ${model.learnCalls.length - calls} calls and ${conversions(made).length} saves`);
		assert(now?.kind === "item" && now.status === "open" && kept().doneAt === doneAt, `the item is still open and the start unchanged, got ${JSON.stringify(now)} ${JSON.stringify(kept())}`);
	});

	await row("a move a waiting summary starts makes a note only of an open item from before learning started: one she saved since stays open, and Undo of the move puts the old one back on the list", async () => {
		const made = room("Old and new items", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
		plantOldItem(memoryFile(made.agentId), "- Order the new chairs for the office.");
		const newer = await addedByHer(made.agentId, "item", "- Call Ilse about the lease.");
		await answered(made);
		reset();
		const notes = kit.notesOf(made.agentId);
		assert(conversions(made).length > 0 && waitingOf(made.agentId).length === 0, "the move ran for the summary");
		assert(notes.filter((each) => each.text.includes("new chairs")).length > 0 && notes.filter((each) => each.text.includes("new chairs")).every((each) => each.kind === "fact"), `the old item is a note, got ${JSON.stringify(notes.filter((each) => each.text.includes("chairs")))}`);
		const still = notes.find((each) => each.id === newer);
		assert(still?.kind === "item" && still.status === "open" && still.text === "- Call Ilse about the lease.", `her newer item stays open with her words, got ${JSON.stringify(still)}`);
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made).at(-1)!.saveId));
		const open = kit.notesOf(made.agentId).filter((each) => each.kind === "item" && each.status === "open").map((each) => each.text);
		assert(open.some((text) => text.includes("new chairs")) && open.includes("- Call Ilse about the lease."), `Undo puts the old item back on the list beside the newer one, got ${JSON.stringify(open)}`);
	});

	await row("after the update a room has no open item the learn of the chat from before split off an old item, when that learn saves before the move: every word it gave is a note, in one call", async () => {
		const made = await updatedWithChatBefore("Split before the move");
		await learnFromBefore(made);
		assert(openItems(made).every((entry) => entry.saved === "2026-09-15"), `the learn puts no item of its own on the list, got ${JSON.stringify(openItems(made))}`);
		await answered(made);
		reset();
		assert(openItems(made).length === 0, `no open item is left, got ${JSON.stringify(openItems(made))}`);
		splitWordsAreNotes(made);
	});

	await row("after the update a room has no open item the learn of the chat from before split off an old item, when that learn saves after the move: every word it gave is a note, in one call", async () => {
		const made = await updatedWithChatBefore("Split after the move");
		await answered(made);
		assert(openItems(made).length === 0, `the move made both old items notes before the learn saves, got ${JSON.stringify(openItems(made))}`);
		await learnFromBefore(made);
		reset();
		assert(openItems(made).length === 0, `no open item is left, got ${JSON.stringify(openItems(made))}`);
		splitWordsAreNotes(made);
		// Undo of that learn takes its notes back and puts nothing on the list.
		const learned = readChangeSaves(createPersistentAgentInstance(made.agentId)).filter((save) => save.kind === "chat-learn" && save.record?.trigger === "mark");
		assert(learned.length === 1, `the learn saved once, got ${learned.length}`);
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, learned[0].saveId));
		assert(openItems(made).length === 0 && !kit.noteTexts(made.agentId).includes("Ask Ilse which colour the chairs are."), `Undo of the learn takes its note back and opens no item, got ${JSON.stringify(kit.notesOf(made.agentId))}`);
	});

	await row("after the update a room has no open item the learn of the chat from before split off an old item, when that learn reads two parts and the second changes what the first split off: one call a part, and every word is a note", async () => {
		const made = await updatedWithChatBefore("Split over two parts", "Good morning.", true);
		const calls = await kit.learnNow(made, "mark");
		assert(calls.length === 2 && calls[0].prompt.includes(OLD_ASK) && chatOf(calls[1]).includes(SECOND_PART), `two calls read the chat from before, one a part, got ${calls.length}`);
		await answered(made);
		reset();
		assert(openItems(made).length === 0, `no open item is left, got ${JSON.stringify(openItems(made))}`);
		splitWordsAreNotes(made);
		const blue = kit.notesOf(made.agentId).filter((entry) => entry.text.includes("blue"));
		assert(blue.length > 0 && blue.every((entry) => entry.kind !== "item"), `the second part's words are a note, got ${JSON.stringify(blue.length > 0 ? blue : kit.notesOf(made.agentId))}`);
	});

	await row("after the update a room has no open item the learn of the chat from before split off an old item, when the move is asked while that learn's call is out: every word it gave is a note, in one call", async () => {
		const made = await updatedWithChatBefore("Split while the move is asked");
		const from = model.learnCalls.length;
		model.holdIf = (call) => call.prompt.includes(OLD_ASK);
		kit.learn.requestLearn(made.agentId, made.threadId, "mark");
		await waitUntil(() => model.held.length > 0, "the learn's call is out");
		// The move waits its turn behind the learn at work (queueRoomMemoryRun): it is asked now and runs once the learn lets go.
		convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
		await kit.letHeldGo();
		await convert.summariesSettledForTests();
		reset();
		assert(model.learnCalls.slice(from).filter((call) => call.prompt.includes(OLD_ASK)).length === 1, "one call reads the chat from before");
		assert(conversions(made).length > 0, "the move ran");
		assert(openItems(made).length === 0, `no open item is left, got ${JSON.stringify(openItems(made))}`);
		splitWordsAreNotes(made);
	});

	for (const [zone, inIt] of [["UTC", (run: () => Promise<void>) => run()], ["a zone ahead of UTC", aheadOfUtc], ["a zone behind UTC", behindUtc]] as const) {
		await row(`after the update an item she asks for in the room stays open, in ${zone}: before and after the move, beside the chat from before made notes`, async () => {
			await inIt(async () => {
				const made = await updatedWithChatBefore(`Her ask ${zone}`, NEW_ASK);
				await learnFromBefore(made);
				const asked = await kit.learnNow(made, "now");
				const hers = () => openItems(made).filter((entry) => entry.text.includes("Call the bank"));
				assert(asked.length === 1 && hers().length === 1 && convert.oldItemIn(made.agentId)(hers()[0]) === false, `her ask is an open item the move does not count from before, got ${JSON.stringify(openItems(made))}`);
				await answered(made);
				reset();
				assert(hers().length === 1 && openItems(made).length === 1, `her item is the only open one, got ${JSON.stringify(openItems(made))}`);
				splitWordsAreNotes(made);
			});
		});
	}

	for (const [zone, inIt] of [["UTC", (run: () => Promise<void>) => run()], ["a zone ahead of UTC", aheadOfUtc], ["a zone behind UTC", behindUtc]] as const) {
		await row(`an open item a learn saved from the chat from before is from before for the move, in ${zone}: its items step makes it a note; one a learn saved from her words since stays open`, async () => {
			await inIt(async () => {
				const made = room(`Learned item ${zone}`, []);
				updateDoneAt(made, new Date().toISOString());
				const old = plantLearnedItem(made, "- Ask Ilse which colour the chairs are.", utcDay(), localDay(new Date(Date.now() - 9 * DAY_MS)));
				const hers = plantLearnedItem(made, "- Call the bank about the loan.", utcDay(), localDay(new Date()));
				const isOld = convert.oldItemIn(made.agentId);
				const of = (id: string) => kit.notesOf(made.agentId).find((entry) => entry.id === id)!;
				assert(isOld(of(old)) && !isOld(of(hers)), "the item from before is counted from before, hers is not");
				await answered(made);
				reset();
				assert(of(old).kind === "fact" && of(old).status === undefined && of(old).text === "- Ask Ilse which colour the chairs are.", `the item from before is a note with its words, got ${JSON.stringify(of(old))}`);
				assert(of(hers).kind === "item" && of(hers).status === "open", `hers stays open, got ${JSON.stringify(of(hers))}`);
			});
		});
	}

	await row("a room whose update was cut before it ended, with Memory on, starts no move at an answer and marks nothing done; once the update has ended, the next answer moves it and its old open items are notes", async () => {
		const made = room("Update cut", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
		// Killed between turning Memory on and writing the end: where learning starts is written, the end is not.
		const record = path.join(made.dir, "runtime", "memory-update.json");
		fs.writeFileSync(record, `${JSON.stringify({ schemaVersion: 1, learnsFrom: null, chat: made.threadId })}\n`);
		plantOldItem(memoryFile(made.agentId), "- Order the new chairs for the office.");
		plantOld(made.agentId, ["The van is serviced in March."]);
		const before = fs.readFileSync(memoryFile(made.agentId), "utf-8");
		const progress = path.join(createPersistentAgentInstance(made.agentId).runtimeDir(), "summaries-to-notes.json");
		const calls = moveCalls().length;
		await answered(made);
		assert(moveCalls().length === calls && conversions(made).length === 0 && !fs.existsSync(progress) && fs.readFileSync(memoryFile(made.agentId), "utf-8") === before, `no move starts and nothing is marked done, got ${moveCalls().length - calls} calls, ${conversions(made).length} saves, a record: ${fs.existsSync(progress)}`);
		// As the room's next open runs it (room-socket.ts), or the next start (runMemoryUpdatePass).
		assert(await runMemoryUpdate(made.agentId) === "done" && typeof JSON.parse(fs.readFileSync(record, "utf-8")).doneAt === "string", "the update ends");
		await answered(made);
		reset();
		const notes = kit.notesOf(made.agentId);
		assert(conversions(made).length > 0 && waitingOf(made.agentId).length === 0, "the next answer moves the room");
		assert(notes.some((each) => each.text.includes("new chairs")) && notes.filter((each) => each.text.includes("new chairs")).every((each) => each.kind === "fact"), `the old item is a note, got ${JSON.stringify(notes.filter((each) => each.text.includes("chairs")))}`);
	});

	await row("a room made from a room whose update is done, with its open items, keeps an item she saved there since open after its first answer, and no move starts for it; an item from before, copied from a room whose update has not run, is a note there as in its old room", async () => {
		const { createRoomFromRoom } = await import("../src/room-from-room.js");
		const copyOf = async (from: LearnRoom, name: string) => (await createRoomFromRoom(from.agentId, { name, folder: { kind: "later" }, bring: { files: false, notes: false, instructions: false, skills: false, connectors: false, quote: false, items: true, tasks: false } }, { device: "computer", exposure: { isHidden: () => false, setExposed: () => {} }, checkFolder: () => {} })).roomId;
		const firstAnswer = async (agentId: string) => {
			kit.openThread(agentId, "pi_copy_items");
			const calls = model.learnCalls.length;
			convert.convertSummariesAfterAnswer(agentId, "pi_copy_items", CHAT);
			await convert.summariesSettledForTests();
			const saves = readChangeSaves(createPersistentAgentInstance(agentId)).filter((save) => save.kind === "chat-learn" && save.record?.trigger === "summaries");
			return { calls: model.learnCalls.length - calls, saves: saves.length, notes: kit.notesOf(agentId) };
		};
		try {
			const done = room("Done, her item since", []);
			updateDoneAt(done, new Date(Date.now() - 3 * DAY_MS).toISOString());
			savedOn(done.agentId, await addedByHer(done.agentId, "item", "- Renew the parking permit."), utcDay(Date.now() - DAY_MS));
			const copy = await copyOf(done, "Copy with her item");
			const after = await firstAnswer(copy);
			assert(after.calls === 0 && after.saves === 0 && convert.moveProgressOf(copy) === null, `no move starts for her copied item, got ${after.calls} calls and ${after.saves} saves`);
			assert(after.notes.some((each) => each.kind === "item" && each.status === "open" && each.text === "- Renew the parking permit."), `the copied item is still open, got ${JSON.stringify(after.notes.filter((each) => each.text.includes("parking")))}`);
			const owing = room("Owes its update, an old item", []);
			plantOldItem(memoryFile(owing.agentId), "- Order the new chairs for the office.");
			const owed = await firstAnswer(await copyOf(owing, "Copy with an old item"));
			assert(owed.saves > 0 && owed.notes.filter((each) => each.text.includes("new chairs")).length > 0 && owed.notes.filter((each) => each.text.includes("new chairs")).every((each) => each.kind === "fact"), `the item from before is a note in the copy, got ${JSON.stringify(owed.notes.filter((each) => each.text.includes("chairs")))}`);
		} finally {
			reset();
		}
	});

	await row("the update takes the room's starter item out when she never typed, edited or pinned it, alone or beside other items: not ticked, not in Archived notes; another item beside it, and a starter she edited or pinned, are notes with their words, the pin kept; Memory off touches nothing", async () => {
		const starterIn = (made: LearnRoom) => kit.notesOf(made.agentId).filter((each) => /Get to know .+: current projects/.test(each.text));
		const archivedStarter = (made: LearnRoom) => readArchive(made.agentId).some((each) => /Get to know/.test(each.text));
		// A room with saved summaries was made before rooms started empty: its memory holds the starter item, with no id.
		const withStarter = (made: LearnRoom) => {
			fs.writeFileSync(memoryFile(made.agentId), fs.readFileSync(memoryFile(made.agentId), "utf-8").replace("## Active Items\n\n", `## Active Items\n\n- ${newRoomGoal("Synthetic User")}\n\n`));
			assert(starterIn(made).length === 1, `the room holds the starter item, got ${JSON.stringify(kit.notesOf(made.agentId))}`);
			return made;
		};
		const alone = withStarter(room("Starter alone", [summary(1, ["the office is in Kiel"], "2026-10-20")]));
		await answered(alone);
		assert(starterIn(alone).length === 0 && !archivedStarter(alone) && kit.noteTexts(alone.agentId).includes("Kiel"), `alone: the starter is out, not ticked and not archived, got ${JSON.stringify(starterIn(alone))}`);
		const beside = withStarter(room("Starter beside", [summary(1, ["the office is in Kiel"], "2026-10-20")]));
		plantOldItem(memoryFile(beside.agentId), "- Ask HR about the sickness insurance.");
		await answered(beside);
		assert(starterIn(beside).length === 0 && !archivedStarter(beside) && kit.notesOf(beside.agentId).some((each) => each.text === "- Ask HR about the sickness insurance." && each.kind === "fact"), `beside another item: the starter is out and the other item is a note with its words, got ${JSON.stringify(kit.notesOf(beside.agentId))}`);
		for (const how of ["edited", "pinned"] as const) {
			const made = withStarter(room(`Starter ${how}`, [summary(1, ["the office is in Kiel"], "2026-10-20")]));
			// A first save of hers gives the starter its id.
			assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "fact", topic: "Desk", newTopic: true, text: "The desk is by the window." })).status === 200, "her note saves");
			const [starter] = starterIn(made);
			assert(starter?.id, `the starter has an id, got ${JSON.stringify(starter)}`);
			// As in a room from before the update: its starter was saved then.
			savedOn(made.agentId, starter.id, "2026-09-15");
			const change = how === "edited" ? { text: "- Get to know Synthetic User well: current projects, priorities, and how they prefer to work." } : { pinned: true };
			assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${starter.id}`, change)).status === 200, `her ${how} starter saves`);
			const words = starterIn(made)[0]?.text;
			await answered(made);
			reset();
			const after = starterIn(made);
			assert(after.length === 1 && after[0].text === words && after[0].kind === "fact" && after[0].pinned === (how === "pinned") && kit.noteTexts(made.agentId).includes("Kiel"), `${how}: her starter is a note with her words, got ${JSON.stringify(after)}`);
		}
		const off = withStarter(room("Starter off", [summary(1, ["the office is in Kiel"], "2026-10-20")], { memory: false }));
		const before = fs.readFileSync(memoryFile(off.agentId), "utf-8");
		await answered(off);
		assert(fs.readFileSync(memoryFile(off.agentId), "utf-8") === before, "Memory off: the room's memory is not touched");
	});

	await row("the update's line counts nothing, also in a full room that moves notes out", async () => {
		const made = room("Moved out", [summary(1, ["the courier is Hermes"])]);
		const file = memoryFile(made.agentId);
		const notes = Array.from({ length: 400 }, (_, k) => `<!-- e: id=m-${3000 + k} kind=fact saved=2026-01-01 -->\n- Old note ${k}: the desk settled a small point about account ${k} long ago, with a reference nobody asks about.\n`).join("\n");
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace("## Deep Memory\n", `## Deep Memory\n\n### Old points\n\n${notes}\n`));
		writePersistentRoomMaintenanceSettings(made.agentId, { memoryBudgetTokens: MEMORY_BUDGET_MIN_TOKENS, memoryBudgetSettled: true });
		await answered(made);
		const text = lines(made).map((item) => learnedLineText(item.roomChange))[0] ?? "no line";
		assert(text === UPGRADE_DONE_LINE, `the line says only that the update is done, got ${text}`);
	});

	await row("words that read as a heading or a comment change nothing: her note keeps her words, and the summary's fact stays as plain words", async () => {
		for (const words of ["## The gym is Olympia.", "<!-- e: id=m-9999 kind=fact saved=2026-01-01 --> The gym is Olympia."]) {
			const made = room("Structure", [summary(1, ["the gym is Olympia"], localDay(new Date()))]);
			assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "fact", topic: "Sport", newTopic: true, text: "The gym is Titan." })).status === 200, "her note saves");
			const gym = kit.notesOf(made.agentId).find((each) => each.text.includes("Titan"))!;
			const topics = () => loadMemoryDocument(made.agentId, { migrate: false }).doc.topics.map((topic) => topic.title).join(" | ");
			const before = topics();
			model.replyFor = () => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: gym.id, text: words, quote: "FACT the gym is Olympia" }] })}\n\`\`\``;
			await answered(made);
			reset();
			// The file itself: no line of a note opens a heading or a comment (the learner escapes such a line), and no note is m-9999.
			const file = fs.readFileSync(memoryFile(made.agentId), "utf-8");
			const notes = kit.notesOf(made.agentId);
			assert(!/^#+\s*The gym is Olympia/m.test(file) && !/^\s*<!--[^\n]*m-9999/m.test(file) && !notes.some((each) => each.id === "m-9999" || each.text.split("\n").some((line) => /^\s*(?:-\s+)?(?:#+\s|<!--)/.test(line))), `${words}: no heading and no comment is written, got ${kit.noteTexts(made.agentId)}`);
			assert(/gym is Olympia/i.test(`${kit.noteTexts(made.agentId)}\n${readArchive(made.agentId).map((each) => each.text).join("\n")}`), `${words}: the summary's fact is in a note or in Archived notes`);
			assert(before.split(" | ").every((title) => topics().split(" | ").includes(title)) && !/Olympia|m-9999/.test(topics()), `${words}: no topic made of its words, got ${topics()}`);
			assert(kit.notesOf(made.agentId).find((each) => each.id === gym.id)?.text === gym.text, `${words}: her note keeps her words`);
		}
	});

	await row("a note she deleted is not written again, as a note or in Archived notes, and its neighbour is kept", async () => {
		// Her note has the very words this way would write: the model's note, or the summary's line left in Archived notes.
		const ways: Array<[string, string | null, number, string]> = [["the model's notes", null, 1, "the courier is Hermes."], ["an empty reply", "```json\n{\"ops\": []}\n```", 1, "FACT the courier is Hermes."], ["no readable reply on three messages", "no block here", 3, "FACT the courier is Hermes."]];
		for (const [way, reply, answers, words] of ways) {
			const made = room(`Deleted ${way}`, [summary(1, ["the courier is Hermes", "the budget is 4200 euros"])]);
			assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "fact", topic: "Post", newTopic: true, text: words })).status === 200, "her note saves");
			const note = kit.notesOf(made.agentId).find((each) => each.text.includes("Hermes"))!;
			const gone = await send("DELETE", `/api/persistent-agents/${made.agentId}/memory/entries/${note.id}`);
			assert(gone.status === 200, `she deletes it, got ${gone.status} ${JSON.stringify(gone.body)}`);
			if (reply !== null) model.replyFor = () => reply;
			for (let i = 0; i < answers; i += 1) await answered(made);
			reset();
			assert(waitingOf(made.agentId).length === 0, `${way}: the summary is taken`);
			const moved = readArchive(made.agentId).filter((each) => each.from?.startsWith("RC-") || each.why === "update").map((each) => each.text).join("\n");
			assert(!kit.noteTexts(made.agentId).includes("Hermes") && !moved.includes("Hermes") && keptText(made).includes("4200"), `${way}: only the other fact is kept, got ${kit.noteTexts(made.agentId)} and ${moved}`);
		}
	});

	await row("a line that says something else than a note she deleted stays, though its words run inside that note", async () => {
		for (const [way, reply] of [["the model's notes", null], ["an empty reply", "```json\n{\"ops\": []}\n```"]] as const) {
			const made = room(`Not the deleted ${way}`, [summary(1, ["the shop is open on Saturdays"])]);
			assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "fact", topic: "Shop", newTopic: true, text: "FACT the shop is never open on Saturdays." })).status === 200, "her note saves");
			const note = kit.notesOf(made.agentId).find((each) => each.text.includes("never"))!;
			assert((await send("DELETE", `/api/persistent-agents/${made.agentId}/memory/entries/${note.id}`)).status === 200, "she deletes it");
			if (reply !== null) model.replyFor = () => reply;
			await answered(made);
			reset();
			assert(waitingOf(made.agentId).length === 0 && keptText(made).includes("the shop is open on Saturdays"), `${way}: the summary's own fact is kept, got ${keptText(made)}`);
		}
	});

	await row("a note she asks the chat to forget leaves every waiting summary that says the same, though it did not come from it: the update writes it nowhere, and a sentence that shares its number or says another fact stays word for word; Undo brings the note back", async () => {
		const SAME = "The hall deposit is 2,000 euros.";
		const SHARES = "The laptop budget is 2,000 euros.";
		const OTHER = "The team lunch is on Fridays.";
		const second = [
			`### RC-0002 | ${localDay(new Date())} | Summary 2`,
			"<!-- rc_metadata: checkpoint_id=cp_2; session_id=s_2; conversation_id=gone_2; density=normal; model=x/y -->",
			`**Session arc:** We planned the offsite. ${SAME}`,
			"",
			"**Body:**",
			...[SAME, SHARES, OTHER].map((line) => `- ${line}`),
			"",
			"**Parked:** None",
		].join("\n");
		const made = room("Forget reaches", [summary(1, ["the shop is open on Saturdays"]), second]);
		assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "fact", topic: "Money", newTopic: true, text: SAME })).status === 200, "her note saves");
		const note = kit.notesOf(made.agentId).find((each) => each.text === SAME)!.id;
		const key = forgottenRowKey("conversation_1", "call_1");
		const done = await deleteNotesAskedInChat(made.agentId, { noteIds: [note], key, allowed: () => true });
		assert(typeof done === "object" && done.notes.length === 1 && !kit.noteTexts(made.agentId).includes("hall deposit"), `the forget deletes her note, got ${JSON.stringify(done)}`);
		const waiting = fs.readFileSync(memoryFile(made.agentId), "utf-8");
		assert(!waiting.includes(SAME) && waiting.includes(`**Body:**\n- ${SHARES}\n- ${OTHER}\n`), `the summary keeps the other two lines word for word, and not the forgotten one, got ${waiting}`);
		// Behind a summary's label, the sentence that says the same goes and the label and the sentence beside it stay.
		assert(waiting.includes("**Session arc:** We planned the offsite.\n"), `the label's line keeps the rest, got ${waiting}`);
		// A model writes a note of each line the call shows it, as a model that obeys does.
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK)
			? `\`\`\`json\n${JSON.stringify({ ops: chatLinesOf(call.prompt).map((line) => ({ op: "add", topic: "Money", text: line.text.replace(/^FACT /, ""), sources: [line.ref] })) })}\n\`\`\``
			: "```json\n{\"ops\": []}\n```");
		await answered(made);
		reset();
		const notes = kit.noteTexts(made.agentId);
		assert(waitingOf(made.agentId).length === 0 && notes.includes(SHARES) && notes.includes(OTHER) && !notes.includes("hall deposit"), `the update writes the other facts, and no note says the forgotten one, got ${notes}`);
		const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
		const holding = files(made.dir).filter((file) => fs.readFileSync(file, "utf-8").toLowerCase().includes("hall deposit"));
		assert(holding.length === 0, `no file of the room holds the forgotten fact, got ${holding.map((file) => path.relative(made.dir, file)).join(", ")}`);
		const back = await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { undoOf: key, notes: (done as { notes: unknown[] }).notes });
		assert(back.status === 200 && back.body.restored === 1 && kit.noteTexts(made.agentId).includes(SAME), `Undo brings the note back, got ${back.status} ${JSON.stringify(back.body)}`);
	});

	await row("a note she forgets while the call runs comes back in nothing the run saves, in a chat never learned from, and the move goes on at once without it", async () => {
		for (const forgets of [true, false]) {
			const made = room(`Forgets ${forgets}`, [summary(1, ["the collections are at 17:00"], localDay(new Date()))]);
			assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "fact", topic: "Post", newTopic: true, text: "The courier is Hermes." })).status === 200, "her note saves");
			const note = kit.notesOf(made.agentId).find((each) => each.text.includes("Hermes"))!.id;
			// The model speaks of her note only where the call shows it, as a model does.
			model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: [indexedId(call.prompt, "Hermes") ? { op: "change", id: note, text: "Hermes collects at 17:00.", quote: "FACT the collections are at 17:00" } : { op: "add", topic: "Post", text: "The collections are at 17:00.", quote: "FACT the collections are at 17:00" }] })}\n\`\`\``;
			model.holdIf = () => true;
			convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
			await waitUntil(() => model.held.length === 1, "the call goes out");
			if (forgets) {
				const forgot = await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries/${note}/forget`, {});
				assert(forgot.status === 200, `she forgets it, got ${forgot.status} ${JSON.stringify(forgot.body)}`);
			}
			model.letHeldGo();
			await convert.summariesSettledForTests();
			reset();
			const held = JSON.stringify(readHeldChanges(made.agentId));
			if (!forgets) {
				assert(kit.noteTexts(made.agentId).includes("Hermes collects at 17:00") && waitingOf(made.agentId).length === 0, "without a Forget the change stands as a note beside hers");
				continue;
			}
			assert(!held.includes("Hermes") && !kit.noteTexts(made.agentId).includes("Hermes"), `the forgotten words are in no suggestion and no note, got ${held}`);
			// The run she cut saved nothing, and the move went on at once, on memory without her note.
			assert(conversions(made).length === 1 && waitingOf(made.agentId).length === 0 && kit.noteTexts(made.agentId).includes("17:00") && !kit.noteTexts(made.agentId).includes("Hermes"), `the move goes on at once and converts it, without the forgotten words, got ${conversions(made).length} saves`);
		}
	});

	await row("a stop after a save that put a note beside hers leaves that note once after the next answer, and Undo takes it", async () => {
		const made = room("Held", [summary(1, ["the gym is Olympia"], localDay(new Date()))]);
		assert((await send("POST", `/api/persistent-agents/${made.agentId}/memory/entries`, { kind: "fact", topic: "Sport", newTopic: true, text: "The gym is Titan." })).status === 200, "her note saves");
		const gym = kit.notesOf(made.agentId).find((each) => each.text.includes("Titan"))!;
		model.replyFor = () => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: gym.id, text: "The gym is Olympia.", quote: "FACT the gym is Olympia" }] })}\n\`\`\``;
		const olympia = () => kit.notesOf(made.agentId).filter((each) => each.text.includes("The gym is Olympia.")).length;
		setMemoryApplyCutForTests("after-memory");
		await answered(made);
		setMemoryApplyCutForTests(null);
		assert(olympia() === 1 && waitingOf(made.agentId).length === 0 && lines(made).length === 0, "the stop left the note beside hers, the summary taken, no line yet");
		assert((await answered(made)).length === 0, "the next answer makes no call");
		reset();
		assert(olympia() === 1 && lines(made).length === 1, `one such note, and the line, got ${olympia()}`);
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made)[0].saveId));
		assert(olympia() === 0 && waitingOf(made.agentId).length === 1 && kit.notesOf(made.agentId).find((each) => each.id === gym.id)?.text === gym.text, "Undo takes the note and puts the summary back; her note is as she wrote it");
	});

	await row("a room too full for its model opens with Memory on, off and after an Undo, its memory file byte for byte as before; what its start text leaves out is found", async () => {
		const window = { contextWindow: 64_000, maxOutputTokens: 4_096 };
		const opens = (made: LearnRoom): string => {
			const { systemPrompt } = boot.buildPersistentAgentBootContext({ agentId: made.agentId, conversationId: made.threadId, sessionId: null, model: CHAT }, { window });
			boot.assertPersistentAgentBootPromptFitsWindow({ agentId: made.agentId, conversationId: made.threadId, model: CHAT, systemPrompt, window });
			return systemPrompt;
		};
		const codeword = (n: number) => `codeword${String.fromCharCode(97 + n)}x`;
		const full = () => Array.from({ length: 20 }, (_, n) => summary(n + 1, [`the ${codeword(n)} is set`, ...LONG], `2026-01-${String(n + 1).padStart(2, "0")}`));
		const cases: Array<[string, () => Promise<LearnRoom>]> = [
			["Memory on", async () => room("Full on", full())],
			["Memory off", async () => room("Full off", full(), { memory: false })],
			["after an Undo", async () => {
				const made = room("Full undone", full());
				model.replyFor = () => "```json\n{\"ops\": []}\n```";
				await answered(made);
				reset();
				await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made)[0].saveId));
				return made;
			}],
		];
		for (const [name, make] of cases) {
			const made = await make();
			const before = fs.readFileSync(memoryFile(made.agentId), "utf-8");
			const calls = model.learnCalls.length;
			const shown = opens(made);
			assert(shown.includes(codeword(19)) && !shown.includes(codeword(0)) && shown.includes(MORE_NOTES_LINE), `${name}: the newest summary is in view, the oldest is left out, and the start text says so`);
			assert(fs.readFileSync(memoryFile(made.agentId), "utf-8") === before && waitingOf(made.agentId).length === 20, `${name}: nothing left the memory file`);
			assert(search(loadRoomCorpus(made.agentId).index, codeword(0), {}).some((hit) => hit.doc.text.includes(codeword(0))), `${name}: the room's search finds the one left out`);
			assert(model.learnCalls.length === calls, `${name}: no call`);
		}
		const fits = room("Fits");
		const shown = opens(fits);
		assert(shown.includes("Hermes") && shown.includes("4200") && !shown.includes(MORE_NOTES_LINE), "a room that fits shows every summary");
	});

	await row("in a summary read in several parts, a later part's change of a note an earlier part added lands on that note, though the earlier part's other add went into an older note instead", async () => {
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		const refOf = (prompt: string, words: string) => chatLinesOf(prompt).find((line) => line.text.includes(words))?.ref;
		try {
			const SHELVES = Array.from({ length: 1500 }, (_, i) => `the shelf ${i} holds ${i * 7} boxes of paper`);
			const made = room("Parts", [summary(1, ["the kiosk lease is now 435 euros a month", "the courier is Hermes", ...SHELVES, "the courier comes on Tuesdays from 3 March"], "2026-10-20")]);
			// Notes of other subjects beside it, as a room has: the newer-words step finds the older note by its rarer words.
			plantOld(made.agentId, Array.from({ length: 20 }, (_, k) => `The harbour walk ${k} passes the ${["maps", "postcards", "stamps"][k % 3]} stand.`));
			const [kiosk] = plantOld(made.agentId, ["The kiosk lease costs 410 euros a month."]);
			let parts = 0;
			model.replyFor = (call) => {
				if (call.prompt.includes(NEWER_WORDS_TASK)) {
					const added = /\[(M\d+)\][^\n]*435/.exec(call.prompt)?.[1];
					return replyWith(added ? [{ op: "change", id: kiosk, text: "The kiosk lease costs 435 euros a month.", sources: [added] }] : []);
				}
				if (!call.prompt.includes(SUMMARIES_TASK)) return replyWith([]);
				parts += 1;
				const [lease, courier, tuesdays] = ["kiosk lease is now 435", "the courier is Hermes", "comes on Tuesdays"].map((words) => refOf(call.prompt, words));
				// The first part adds the lease (which the newer-words step folds into the older note) and then the courier.
				if (lease && courier) return replyWith([{ op: "add", topic: "Kiosk", text: "The kiosk lease is 435 euros a month.", sources: [lease] }, { op: "add", topic: "Couriers", text: "The courier is Hermes.", sources: [courier] }]);
				// A later part changes the courier's note, by the id it was shown.
				const shown = indexedId(call.prompt, "The courier is Hermes.");
				if (tuesdays && shown) return replyWith([{ op: "change", id: shown, text: "The courier is Hermes and comes on Tuesdays from 3 March.", sources: [tuesdays] }]);
				return replyWith([]);
			};
			await answered(made, { ...CHAT, model: SMALL_MODEL });
			const notes = kit.notesOf(made.agentId);
			assert(parts >= 2, `the summary is read in several parts, got ${parts}`);
			assert(notes.find((each) => each.id === kiosk)?.text === "- The kiosk lease costs 435 euros a month.", `the lease goes into the older note, got ${JSON.stringify(notes.find((each) => each.id === kiosk))}`);
			const courierNotes = notes.filter((each) => each.text.includes("Hermes"));
			assert(courierNotes.length === 1 && courierNotes[0].text === "- The courier is Hermes and comes on Tuesdays from 3 March.", `the later part's change lands on the courier's note, and on no other, got ${JSON.stringify(notes.filter((each) => /Hermes|Tuesdays|kiosk/i.test(each.text)).map((each) => [each.id, each.text]))}`);
		} finally {
			reset();
		}
	});

	await row("a reply cut at the model's limit whose answer block is whole is taken as it is, with no second call; one whose block never closes is cut", async () => {
		try {
			const made = room("Cut but whole", [summary(1, ["the courier is Hermes", "the budget is 4200 euros"])]);
			model.finishFor = () => "length";
			const calls = await answered(made);
			assert(calls.length === 1 && waitingOf(made.agentId).length === 0 && ["Hermes", "4200"].every((words) => kit.noteTexts(made.agentId).includes(words)), `the whole answer is taken from the one call, got ${calls.length} calls and ${waitingOf(made.agentId).length} waiting`);
		} finally {
			reset();
		}
	});

	await row("on a model with a small window each call fits it, every summary is taken, and nothing is lost", async () => {
		// A thing of its own in each summary: "the crate 0" and "the crate 1" would read as one thing with a newer value.
		const things = ["kiln", "press", "lathe", "drill", "loom", "forge"];
		const made = room("Small window", things.map((thing, n) => summary(n + 1, [`the ${thing} is green`, ...LONG])));
		const calls = await answered(made, { ...CHAT, model: SMALL_MODEL });
		assert(calls.length > 1 && calls.every((call) => call.model === SMALL_MODEL), `the summaries go out in several calls, got ${calls.length}`);
		const largest = Math.max(...calls.map((call) => estimateTokens(call.prompt)));
		assert(largest + SMALL_REPLY <= SMALL_WINDOW, `the largest call and its reply fit the window, got ${largest} + ${SMALL_REPLY}`);
		// The stand-in writes every line as a note, more than the small model's memory holds: the oldest go to Archived notes.
		assert(waitingOf(made.agentId).length === 0 && kit.noteTexts(made.agentId).includes("the forge is green") && things.every((thing) => keptText(made).includes(`the ${thing} is green`)), `every summary is taken and nothing is lost, got ${waitingOf(made.agentId).length} waiting`);
	});

	// --- real servers: her message starts it, a schedule never does, and a shared server never does ---
	await row("on the real server her message starts it behind her next one, and a schedule's answer never does", async () => {
		const served = await serve(path.join(tempHome, "served"));
		try {
			const made = await served.create("Served Summaries");
			const live = await served.connect(made);
			await served.ask(live, "Hello.");
			await waitForTurnSettled(served.api, made.agentId, "her first answer settles");
			plant(made.agentId, [summary(1, ["the courier is Hermes"])], made.file);
			plantOld(made.agentId, ["the office is in Kiel; the desk is by the window"], made.file);
			const waits = () => fs.readFileSync(made.file, "utf-8").includes("### RC-0001");
			const before = summariesCalls().length;
			const movesBefore = moveCalls().length;
			// A due schedule waits while her page is open, and answers once it is closed: in neither does it start anything.
			const prompt = "Say the weekly hello.";
			const job = await served.api(`/api/persistent-agents/${made.agentId}/schedules`, { method: "POST", body: JSON.stringify({ name: "Weekly", type: "once", schedule: "+1s", prompt, enabled: true }) });
			assert(job.status < 300, `the schedule is made, got ${job.status}`);
			await waitUntil(async () => (await served.api(`/api/persistent-agents/${made.agentId}/background-runs`)).body.runs.some((run: { status: string }) => run.status === "deferred"), "the due run waits for the open page");
			assert(summariesCalls().length === before && waits(), "a schedule that waits for her page calls and changes nothing");
			live.socket.close();
			await waitUntil(() => model.roomRequests.some((request) => request.body.includes(prompt)), "the schedule's run asks the model");
			await waitForTurnSettled(served.api, made.agentId, "the run ends");

			// Her own next message.
			model.holdIf = (call) => call.prompt.includes(SUMMARIES_TASK);
			const again = await served.connect(made);
			assert(moveCalls().length === movesBefore && waits(), "the schedule's answer called nothing and changed nothing");
			await served.ask(again, "Hello again.");
			await waitUntil(() => model.held.length === 1, "the conversion starts behind her answer");
			await waitForTurnSettled(served.api, made.agentId, "her answer settles");
			await served.ask(again, "And another thing.");
			assert(waits() && model.held.length === 1, "her next message is answered while the call runs");
			model.letHeldGo();
			await waitUntil(() => !waits(), "the summaries become notes");
			assert(summariesCalls().length === before + 1, "in one call");
			await waitUntil(() => fs.readFileSync(made.file, "utf-8").includes("the desk is by the window.") && fs.readFileSync(made.file, "utf-8").includes("- the office is in Kiel."), "and the old note is rewritten in the same run");
			again.socket.close();
		} finally {
			reset();
			await served.stop();
		}
	});

	await row("a shared server on a folder with old summaries calls nothing, bills nothing and changes no byte; the desktop on the same folder converts them", async () => {
		const home = path.join(tempHome, "shared-folder");
		const during = async <T>(shared: boolean, run: (served: Served) => Promise<T>): Promise<T> => {
			const served = await serve(home, shared);
			try {
				return await run(served);
			} finally {
				await served.stop();
			}
		};
		const says = async (served: Served, made: ServedRoom, ...texts: string[]) => {
			const live = await served.connect(made);
			for (const text of texts) {
				await served.ask(live, text);
				await waitForTurnSettled(served.api, made.agentId, `the answer to "${text}" settles`);
			}
			live.socket.close();
		};
		const made = await during(false, async (served) => {
			const room = await served.create("Old Summaries");
			await says(served, room, "Hello.");
			return room;
		});
		plant(made.agentId, [summary(1, ["the courier is Hermes"]), summary(2, ["the budget is 4200 euros"])], made.file);
		const oldOnly = await during(false, async (served) => {
			const room = await served.create("Old Notes");
			await says(served, room, "Hello.");
			return room;
		});
		plantOld(oldOnly.agentId, ["the office is in Kiel; the desk is by the window"], oldOnly.file);
		const memory = fs.readFileSync(made.file, "utf-8");
		const oldMemory = fs.readFileSync(oldOnly.file, "utf-8");
		const calls = moveCalls().length;
		const billed = upkeepRows(home);
		await during(true, async (served) => {
			await says(served, made, "Hello on the shared server.", "And again.");
			await says(served, oldOnly, "Hello on the shared server.");
		});
		assert(moveCalls().length === calls, "no model call");
		assert(fs.readFileSync(oldOnly.file, "utf-8") === oldMemory, "the old notes are byte for byte as they were");
		assert(upkeepRows(home) === billed, "no usage row but her own answers'");
		assert(fs.readFileSync(made.file, "utf-8") === memory, "the summaries and the notes are byte for byte as they were");
		await during(false, async (served) => {
			await says(served, made, "Hello on the desktop.");
			await waitUntil(() => !/### RC-000[12]/.test(fs.readFileSync(made.file, "utf-8")), "the desktop converts them");
		});
		assert(moveCalls().length === calls + 1 && upkeepRows(home) >= billed + 1, `in one call for both summaries, with its usage row, got ${moveCalls().length - calls} calls`);
		await during(false, async (served) => {
			await says(served, oldOnly, "Hello on the desktop.");
			await waitUntil(() => fs.readFileSync(oldOnly.file, "utf-8").includes("the desk is by the window."), "the desktop rewrites the old notes");
		});
	});

	await row("a conversation a move took out of Recent Context stays the room's to search, as a past conversation, and after Undo as one remembered; one never remembered, and another room's, stay out", async () => {
		const { converse, remember } = (await import("./smoke-remember.js")).rememberKit({ root, threadCwd: cwd, model: CHAT });
		const made = kit.makeRoom("Moved and searched");
		const other = kit.makeRoom("Moved, another room");
		const day = new Date("2026-10-20T09:00:00.000Z");
		remember(made.agentId, "c_moved_0001", "The pier lease", "The pier lease moves to a new holder from November.", [
			{ speaker: "user", text: "The pier lease is with QUILLBARROW Holdings from now on." },
			{ speaker: "assistant", text: "Noted: the pier lease is with QUILLBARROW Holdings." },
		], day);
		converse(made.agentId, "c_never_0002", [{ speaker: "user", text: "Only said here: the spare key is with WREN TALLOWBY." }, { speaker: "assistant", text: "Noted." }]);
		remember(other.agentId, "c_other_0001", "The other room", "Another room's matter was discussed.", [{ speaker: "user", text: "Another room's word: MOSSGARNET." }, { speaker: "assistant", text: "Noted." }], day);
		const conversations = (agentId: string) => collectRoomDocuments(agentId, { runtimeCwd: cwd }).docs.filter((doc) => doc.source === "conversation");
		const said = (agentId: string, word: string) => conversations(agentId).filter((doc) => doc.text.includes(word));
		assert(said(made.agentId, "QUILLBARROW").every((doc) => doc.meta?.outcome === "remembered") && said(made.agentId, "QUILLBARROW").length === 1, "before the move the conversation is searchable as remembered");
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : "```json\n{\"ops\": []}\n```");
		try {
			// The move runs in the conversation open in the room: the newest one written.
			await answered({ ...made, threadId: openConversation(made.agentId)!.threadId });
			assert(waitingOf(made.agentId).length === 0, `the move takes the summary, got ${waitingOf(made.agentId).length} waiting`);
			const found = said(made.agentId, "QUILLBARROW");
			assert(found.length === 1 && found[0].origin === "from a conversation on 2026-10-20" && found[0].meta?.outcome === "moved", `after the move the conversation is found as a past conversation, got ${JSON.stringify(found.map((doc) => [doc.origin, doc.meta?.outcome]))}`);
			assert(search(loadRoomCorpus(made.agentId).index, "QUILLBARROW", {}).some((hit) => hit.doc.text.includes("QUILLBARROW")), "the room's search finds the word only the transcript holds");
			assert(said(made.agentId, "TALLOWBY").length === 0 && said(made.agentId, "MOSSGARNET").length === 0, "a conversation never remembered, and another room's, stay out");
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made)[0].saveId));
			const back = said(made.agentId, "QUILLBARROW");
			assert(back.length === 1 && back[0].meta?.outcome === "remembered", `after Undo the conversation is found as before the move, got ${JSON.stringify(back.map((doc) => [doc.origin, doc.meta?.outcome]))}`);
		} finally {
			reset();
		}
	});

	await row("after the upgrade a room whose conversations its search can read holds no Archived row of it: a line no note takes stays out of Archived notes, and the search finds the line in its conversation; an old name a change replaces stays live beside it", async () => {
		const { remember } = (await import("./smoke-remember.js")).rememberKit({ root, threadCwd: cwd, model: CHAT });
		const replyWith = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		const made = kit.makeRoom("Empty archive");
		const [lease] = plantOld(made.agentId, ["The pier lease is with Harbour Trust."]);
		remember(made.agentId, "c_empty_0001", "The pier", "The pier lease is with QUILLBARROW Holdings from November.\n- The pier crane is booked by GANNETWICK Marine for 3 March 2027.", [
			{ speaker: "user", text: "The pier lease is with QUILLBARROW Holdings from November, and GANNETWICK Marine booked the pier crane for 3 March 2027." },
			{ speaker: "assistant", text: "Noted." },
		], new Date("2026-10-20T09:00:00.000Z"));
		model.replyFor = (call) => replyWith(call.prompt.includes(SUMMARIES_TASK) ? [{ op: "change", id: lease, text: "- The pier lease is with QUILLBARROW Holdings from November.", quote: "The pier lease is with QUILLBARROW Holdings from November." }] : []);
		try {
			await answered({ ...made, threadId: openConversation(made.agentId)!.threadId });
			const live = kit.noteTexts(made.agentId);
			assert(waitingOf(made.agentId).length === 0 && live.includes("QUILLBARROW") && kit.notesOf(made.agentId).filter((each) => each.id !== lease && each.text.includes("Harbour Trust")).length === 1 && !live.includes("GANNETWICK"), `the change lands, the old name stays once beside it, and the crane line is in no note, got ${live}`);
			assert(readArchive(made.agentId).length === 0, `the upgrade writes no Archived row, got ${JSON.stringify(readArchive(made.agentId).map((each) => [each.why, each.text]))}`);
			assert(search(loadRoomCorpus(made.agentId).index, "GANNETWICK", {}).some((hit) => hit.doc.source === "conversation"), "the room's search finds the line no note took in its conversation");
			assert(conversions(made).every((save) => !save.record?.run?.unsearchable), "and the save counts no summary its search cannot read");
		} finally {
			reset();
		}
	});

	await row("a summary whose conversation the search cannot read keeps the lines no note takes in Archived notes, with a reason that says where they came from, and its save counts it", async () => {
		const made = room("Unsearchable", [summary(1, ["the courier is Hermes", "the pier crane is booked by GANNETWICK Marine"])]);
		model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: call.prompt.includes(SUMMARIES_TASK) ? [{ op: "add", topic: "Couriers", text: "- The courier is Hermes.", quote: "FACT the courier is Hermes" }] : [] })}\n\`\`\``;
		try {
			await answered(made);
			const rows = readArchive(made.agentId);
			assert(waitingOf(made.agentId).length === 0 && kit.noteTexts(made.agentId).includes("Hermes") && rows.some((each) => each.why === "update" && each.text.includes("GANNETWICK")), `the line no note takes is in Archived notes, got ${JSON.stringify(rows.map((each) => [each.why, each.text]))}`);
			assert(MEMORY_RECALL_REASON_WORDS.update === "left out of the notes when the room's memory was upgraded", `its reason says so, got ${MEMORY_RECALL_REASON_WORDS.update}`);
			assert(conversions(made).some((save) => save.record?.run?.unsearchable === 1), `the save counts the summary its search cannot read, got ${JSON.stringify(conversions(made).map((save) => save.record?.run))}`);
		} finally {
			reset();
		}
	});

	await row("a line no note takes that gives a value no note says is asked again once, alone: a note the second reply writes lands, and what it leaves out again stays out; a line with no value is not asked again", async () => {
		const lines = ["the courier is Hermes", "the pier crane is booked by GANNETWICK Marine for 3 March 2027", "the team liked the plan"];
		const reply = (ops: object[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
		const courier = { op: "add", topic: "Couriers", text: "- The courier is Hermes.", quote: "FACT the courier is Hermes" };
		const crane = { op: "add", topic: "Pier", text: "- GANNETWICK Marine booked the pier crane for 3 March 2027.", quote: "FACT the pier crane is booked by GANNETWICK Marine for 3 March 2027" };
		for (const secondTakes of [true, false]) {
			const made = room(secondTakes ? "Asked again" : "Asked again, left out", [summary(1, lines)]);
			model.replyFor = (call) => reply(!call.prompt.includes(SUMMARIES_TASK) ? [] : call.prompt.includes(SUMMARY_AGAIN_LINE) ? (secondTakes ? [crane] : []) : [courier]);
			try {
				const calls = await answered(made);
				const again = calls.filter((call) => call.prompt.includes(SUMMARY_AGAIN_LINE));
				assert(calls.length === 2 && again.length === 1 && summaryShownIn(again[0].prompt).includes("GANNETWICK") && !summaryShownIn(again[0].prompt).includes("courier") && !summaryShownIn(again[0].prompt).includes("liked the plan"), `one second call, on the line with a value no note says alone, got ${calls.length} calls: ${again.map((call) => summaryShownIn(call.prompt)).join(" | ")}`);
				const live = kit.noteTexts(made.agentId);
				const run = conversions(made)[0]?.record?.run;
				if (secondTakes) assert(live.includes("Hermes") && live.includes("GANNETWICK") && run?.askedAgain === 1 && run?.stillOut === 0, `the second reply's note lands, counted, got ${live} ${JSON.stringify(run)}`);
				else assert(live.includes("Hermes") && !live.includes("GANNETWICK") && run?.askedAgain === 1 && run?.stillOut === 1 && readArchive(made.agentId).some((each) => each.text.includes("GANNETWICK")), `what it leaves out again stays out of the notes, counted, got ${live} ${JSON.stringify(run)}`);
			} finally {
				reset();
			}
		}
	});

	await row("a batch with no readable reply pays three calls at most: two with her first message, one with the next, then its lines are left out to Archived notes, counted, and the move is done; a third message makes no call for it", async () => {
		const made = room("Never read", [summary(1, ["the courier is Hermes"])]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? "There is nothing to list here." : "```json\n{\"ops\": []}\n```");
		try {
			for (const message of [1]) {
				const calls = await answered(made);
				assert(calls.length === 2 && waitingOf(made.agentId).length === 1 && readArchive(made.agentId).length === 0 && conversions(made).length === 0, `message ${message}: two calls, the summary waits and nothing is written, got ${calls.length} calls, ${waitingOf(made.agentId).length} waiting`);
			}
			const second = await answered(made);
			const rows = readArchive(made.agentId);
			assert(second.length === 1 && waitingOf(made.agentId).length === 0 && rows.some((each) => each.why === "update" && each.text.includes("Hermes")) && !kit.noteTexts(made.agentId).includes("Hermes"), `the second message's one call, then its lines are in Archived notes, got ${second.length} calls, ${JSON.stringify(rows.map((each) => each.text))}`);
			assert(conversions(made).some((save) => save.record?.run?.unread === 1), `the save counts the summary left out unread, got ${JSON.stringify(conversions(made).map((save) => save.record?.run))}`);
			assert((await answered(made)).length === 0, "a third message makes no call");
		} finally {
			reset();
		}
	});

	await row("a change of the room's model does not start the count again: a batch no reply can read pays three calls in all, whichever model makes them", async () => {
		const made = room("Never read, new model", [summary(1, ["the courier is Hermes"])]);
		const small = { ...CHAT, model: SMALL_MODEL };
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? "There is nothing to list here." : "```json\n{\"ops\": []}\n```");
		try {
			const counts: number[] = [];
			for (const on of [CHAT, small, CHAT]) counts.push((await answered(made, on)).length);
			assert(counts.join(",") === "2,1,0" && waitingOf(made.agentId).length === 0 && readArchive(made.agentId).some((each) => each.text.includes("Hermes")), `two calls on the first model, one on the new, then none: left out at the second message, got ${counts}, ${waitingOf(made.agentId).length} waiting`);
		} finally {
			reset();
		}
	});

	await row("a call that came back unreadable stays counted when the provider refuses the next: three paid calls in all, the refused one no try", async () => {
		const made = room("Unread, then refused", [summary(1, ["the courier is Hermes"])]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? "There is nothing to list here." : "```json\n{\"ops\": []}\n```");
		let asked = 0;
		model.refuseIf = (call) => call.prompt.includes(SUMMARIES_TASK) && ++asked === 2;
		try {
			const first = await answered(made);
			assert(first.length === 2 && waitingOf(made.agentId).length === 1 && readArchive(made.agentId).length === 0, `one unreadable reply, one refusal, and the summary waits, got ${first.length} calls, ${waitingOf(made.agentId).length} waiting`);
			model.refuseIf = () => false;
			const paid = [(await answered(made)).length, (await answered(made)).length];
			assert(paid.join(",") === "2,0" && waitingOf(made.agentId).length === 0 && readArchive(made.agentId).some((each) => each.text.includes("Hermes")), `two more paid calls, then its lines are in Archived notes and no call is made, got ${paid}, ${waitingOf(made.agentId).length} waiting`);
		} finally {
			reset();
		}
	});

	await row("a restart does not start the count again: a summary no reply can read pays three calls in all, the one the server's stop cut among them", async () => {
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? "There is nothing to list here." : "```json\n{\"ops\": []}\n```");
		let asked = 0;
		model.holdIf = (call) => call.prompt.includes(SUMMARIES_TASK) && ++asked === 2;
		const home = path.join(tempHome, "restarted");
		let served = await serve(home);
		try {
			const made = await served.create("Restarted Summaries");
			const live = await served.connect(made);
			await served.ask(live, "Hello.");
			await waitForTurnSettled(served.api, made.agentId, "her first answer settles");
			plant(made.agentId, [summary(1, ["the courier is Hermes"])], made.file);
			const waits = () => fs.readFileSync(made.file, "utf-8").includes("### RC-0001");
			const before = summariesCalls().length;
			await served.ask(live, "Hello again.");
			await waitUntil(() => model.held.length === 1, "her answer's second call for the summary is out");
			live.socket.close();
			await served.stop();
			model.held.length = 0;
			assert(summariesCalls().length === before + 2 && waits(), `two paid calls, the second cut by the stop, and the summary waits, got ${summariesCalls().length - before}`);
			served = await serve(home);
			const back = await served.connect(made);
			await served.ask(back, "Once more.");
			await waitUntil(() => !waits(), "after one more call its lines leave the waiting summaries");
			await waitForTurnSettled(served.api, made.agentId, "her answer settles");
			await served.ask(back, "And again.");
			await waitForTurnSettled(served.api, made.agentId, "her next answer settles");
			assert(summariesCalls().length === before + 3, `three paid calls in all across the restart, got ${summariesCalls().length - before}`);
			back.socket.close();
		} finally {
			reset();
			await served.stop();
		}
	});

	await row("an open item keeps her words: a change never writes the model's words into it, and a step leaves only when the change names it whole with the line that says so and words quoted from that line", async () => {
		const refOf = (prompt: string, words: string) => chatLinesOf(prompt).find((line) => line.text.includes(words))?.ref ?? "M0";
		const ITEM = "- Send the signed form to the bank by 3 March 2027. Book the van inspection for the spring.";
		const cases: Array<[string, (prompt: string) => object[], string]> = [
			["named whole, with its line and a quote from it", (prompt) => [{ step: "Send the signed form to the bank by 3 March 2027.", source: refOf(prompt, "signed form"), quote: "the signed form went to the bank" }], "- Book the van inspection for the spring."],
			["named without its full stop", (prompt) => [{ step: "send the signed form to the bank by 3 March 2027", source: refOf(prompt, "signed form"), quote: "the signed form went to the bank" }], "- Book the van inspection for the spring."],
			["a quote its line does not hold", (prompt) => [{ step: "Send the signed form to the bank by 3 March 2027.", source: refOf(prompt, "signed form"), quote: "the form was signed and sent" }], ITEM],
			["a quote of another line", (prompt) => [{ step: "Send the signed form to the bank by 3 March 2027.", source: refOf(prompt, "courier"), quote: "the signed form went to the bank" }], ITEM],
			["a part of the step", (prompt) => [{ step: "Send the signed form to the bank.", source: refOf(prompt, "signed form"), quote: "the signed form went to the bank" }], ITEM],
			["no step named", () => [], ITEM],
		];
		for (const [name, settled, want] of cases) {
			const made = room(`Her words ${name}`, [summary(1, ["the signed form went to the bank on 1 March 2027", "the courier is Hermes"], "2027-03-02")]);
			const item = itemAfterStart(made, ITEM);
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt, [{ op: "change", id: item, text: "Book the van inspection in April, after the form went out.", quote: "the signed form went to the bank", settled: settled(call.prompt) }]) : "```json\n{\"ops\": []}\n```");
			try {
				await answered(made);
				const words = kit.notesOf(made.agentId).find((each) => each.id === item)?.text;
				assert(waitingOf(made.agentId).length === 0 && words === want, `${name}: the item reads ${JSON.stringify(want)}, got ${JSON.stringify(words)}`);
				assert(!kit.noteTexts(made.agentId).includes("in April"), `${name}: the model's words are in no note, got ${kit.noteTexts(made.agentId)}`);
			} finally {
				reset();
			}
		}
		// The item's lead-in stays with the steps left; the whole item done is the learn's own "done".
		const lead = room("Her words lead-in", [summary(1, ["the 2025 tax return was filed on 28 November"], "2026-11-29")]);
		const tax = itemAfterStart(lead, "- 2025 tax return: File it by 30 November. Pay the 1,200 balance in January.");
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt, [{ op: "change", id: tax, text: "", quote: "the 2025 tax return was filed", settled: [{ step: "2025 tax return: File it by 30 November.", source: refOf(call.prompt, "tax return"), quote: "the 2025 tax return was filed on 28 November" }] }]) : "```json\n{\"ops\": []}\n```");
		try {
			await answered(lead);
			const words = kit.notesOf(lead.agentId).find((each) => each.id === tax)?.text;
			assert(words === "- 2025 tax return: Pay the 1,200 balance in January.", `the lead-in stays with the step left, got ${JSON.stringify(words)}`);
		} finally {
			reset();
		}
	});

	await row("a step the model names done in a \"settled\" op of its own is read as the change that names it: it leaves under the same check, and one whose quote its line does not hold changes nothing", async () => {
		const refOf = (prompt: string, words: string) => chatLinesOf(prompt).find((line) => line.text.includes(words))?.ref ?? "M0";
		const ITEM = "- Send the signed form to the bank by 3 March 2027. Book the van inspection for the spring.";
		for (const [name, quote, want] of [["its quote in its line", "the signed form went to the bank", "- Book the van inspection for the spring."], ["a quote its line does not hold", "the form was signed and sent", ITEM]] as const) {
			const made = room(`Settled op ${name}`, [summary(1, ["the signed form went to the bank on 1 March 2027", "the courier is Hermes"], "2027-03-02")]);
			const item = itemAfterStart(made, ITEM);
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt, [{ op: "settled", id: item, settled: [{ step: "Send the signed form to the bank by 3 March 2027.", source: refOf(call.prompt, "signed form"), quote }] }]) : "```json\n{\"ops\": []}\n```");
			try {
				await answered(made);
				const words = kit.notesOf(made.agentId).find((each) => each.id === item)?.text;
				assert(waitingOf(made.agentId).length === 0 && words === want, `${name}: the item reads ${JSON.stringify(want)}, got ${JSON.stringify(words)}`);
			} finally {
				reset();
			}
		}
	});

	await row("a changed old fact keeps each sentence with a value the change's words do not say, as a note of its own with the old note's day and source, though another note says that value; one that reads as the same words with one value different leaves, in History; an old name the change replaces stays beside it", async () => {
		const made = room("Kept beside", [summary(1, ["the rent is 1100 euros"], "2026-11-02")]);
		const [old] = plantOld(made.agentId, ["The rent is 900 euros. The van insurance costs 410 euros a month."]);
		plantOld(made.agentId, ["The parking permit costs 410 euros a month."]);
		const was = kit.notesOf(made.agentId).find((each) => each.id === old)!;
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt, [{ op: "change", id: old, text: "The rent is 1100 euros.", quote: "FACT the rent is 1100 euros" }]).replace(/\{[^{}]*"op":"add"[^{}]*\},?/g, "").replace(/,\s*\]/, "]") : "```json\n{\"ops\": []}\n```");
		try {
			await answered(made);
			const notes = kit.notesOf(made.agentId);
			const changed = notes.find((each) => each.id === old);
			const kept = notes.filter((each) => each.text.includes("van insurance costs 410 euros"));
			assert(changed?.text === "- The rent is 1100 euros." && !kit.noteTexts(made.agentId).includes("900 euros"), `the change is taken, and the rent it replaces leaves, got ${kit.noteTexts(made.agentId)}`);
			assert(kept.length === 1 && kept[0].id !== old && (kept[0].learned ?? kept[0].saved) === (was.learned ?? was.saved) && kept[0].from === was.from, `the van insurance stays as a note of its own, with the old note's day and source, got ${JSON.stringify(kept)} beside ${JSON.stringify(was)}`);
			assert(inHistory(made, "The rent is 900 euros", old) && readArchive(made.agentId).length === 0, "the old words are in History, none in Archived notes");
		} finally {
			reset();
		}
		// A note whose every value stands in another note keeps its old words in History all the same.
		const elsewhere = room("History whatever", [summary(1, ["the courier is Iris"], "2026-11-02")]);
		const [courier] = plantOld(elsewhere.agentId, ["The courier is Hermes."]);
		plantOld(elsewhere.agentId, ["Hermes delivers on Mondays."]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: courier, text: "The courier is Iris.", sources: [chatLinesOf(call.prompt).find((line) => line.text.includes("Iris"))?.ref ?? "M1"] }] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
		try {
			await answered(elsewhere);
			assert(kit.noteTexts(elsewhere.agentId).includes("The courier is Iris.") && inHistory(elsewhere, "The courier is Hermes", courier), "the changed note's old words are in History, though another note says Hermes");
			// Code cannot tell a replaced name from another thing named: the old courier stays, a note of its own, with its old day.
			const beside = kit.notesOf(elsewhere.agentId).filter((each) => each.text.includes("The courier is Hermes"));
			assert(beside.length === 1 && beside[0].id !== courier, `the old name stays beside the change, got ${kit.noteTexts(elsewhere.agentId)}`);
		} finally {
			reset();
		}
	});

	await row("a sentence a change does not carry stays as a note of its own with the old note's saved and learned days, origin and source, so its line names the old note's day, never the move's; Undo brings every note back as it was, and the changed note's History holds its before", async () => {
		for (const [way, meta] of [["a note from before", ""], ["a note from the chat", "learned=2026-09-10 origin=chat "]] as const) {
			const made = room(`Old day ${way}`, [summary(1, ["the rent is 1100 euros"], "2026-11-02")]);
			const [old] = plantOld(made.agentId, ["The rent is 900 euros. The van insurance costs 410 euros a month."]);
			if (meta) fs.writeFileSync(memoryFile(made.agentId), fs.readFileSync(memoryFile(made.agentId), "utf-8").replace(`id=${old} `, `id=${old} ${meta}`));
			const was = kit.notesOf(made.agentId).find((each) => each.id === old)!;
			const notesBefore = JSON.stringify(kit.notesOf(made.agentId));
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: old, text: "The rent is 1100 euros.", sources: [chatLinesOf(call.prompt).find((line) => line.text.includes("1100"))?.ref ?? "M1"] }] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
			try {
				await answered(made);
				const kept = kit.notesOf(made.agentId).filter((each) => each.text.includes("van insurance costs 410 euros"));
				assert(kept.length === 1 && kept[0].id !== old && kept[0].saved === was.saved && kept[0].learned === was.learned && kept[0].updated === undefined && kept[0].origin === was.origin && kept[0].source === was.source && kept[0].from === was.from, `${way}: the sentence kept back has the old note's days, origin and source, got ${JSON.stringify(kept)} beside ${JSON.stringify(was)}`);
				assert(noteRowMeta(kept[0] as never) === noteRowMeta(was as never), `${way}: its line names the old note's day, got "${noteRowMeta(kept[0] as never)}", the old note's "${noteRowMeta(was as never)}"`);
				assert(inHistory(made, "The rent is 900 euros", old), `${way}: the changed note's History holds its before`);
				await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made).at(-1)!.saveId));
				assert(JSON.stringify(kit.notesOf(made.agentId)) === notesBefore, `${way}: Undo brings every note back as it was`);
			} finally {
				reset();
			}
		}
	});

	await row("a sentence a change drops leaves, in History, where any note the same save writes says it with one value different; said there in other words, it stays as a note of its own, older-dated", async () => {
		for (const [way, words, back] of [["same words", "The buffer is 4,200 euros.", false], ["other words", "Feb low now 4.2k.", true]] as const) {
			const made = room(`Buffer ${way}`, [summary(1, ["the rent is 1100 euros", `the savings note says: ${words}`], "2026-11-02")]);
			// Two sentences the change drops: kept back together, the fold reads them as no other value of the new note's.
			const [old] = plantOld(made.agentId, ["The rent is 900 euros. The buffer is 5,900 euros. The van insurance costs 410 euros a month."]);
			const ref = (prompt: string, text: string) => chatLinesOf(prompt).find((line) => line.text.includes(text))?.ref ?? "M1";
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [
				{ op: "change", id: old, text: "The rent is 1100 euros.", sources: [ref(call.prompt, "1100")] },
				{ op: "add", topic: "Savings", text: words, sources: [ref(call.prompt, "savings note")] },
			] })}\n\`\`\`` : "```json\n{\"ops\": []}\n```");
			try {
				await answered(made);
				const notes = kit.notesOf(made.agentId);
				const added = notes.find((each) => each.text.includes(words.replace(/^- /, "").slice(0, 12)));
				const kept = notes.filter((each) => each.text.includes("5,900"));
				assert(added && notes.find((each) => each.id === old)?.text === "- The rent is 1100 euros.", `${way}: the change and the new note land, got ${kit.noteTexts(made.agentId)}`);
				assert(back ? kept.length === 1 && kept[0].id !== old && kept[0].saved < added.saved : kept.length === 0, `${way}: the old buffer ${back ? "stays, a note of its own older than the new one" : "leaves"}, got ${kit.noteTexts(made.agentId)}`);
				assert(notes.some((each) => each.id !== old && each.text.includes("van insurance costs 410 euros") && each.saved < added.saved), `${way}: the van insurance, which no note of the save says, stays as a note of its own, older-dated, got ${kit.noteTexts(made.agentId)}`);
				assert(inHistory(made, "The buffer is 5,900 euros", old) && readArchive(made.agentId).length === 0, `${way}: the changed note's History holds the old buffer, and nothing is in Archived notes`);
			} finally {
				reset();
			}
		}
	});

	await row("an old note the rewrite splits gives each piece the old note's saved day, origin, source and learned day, so every piece's line names the old note's day, never the move's; the changed note keeps its saved day; Undo brings every note back as it was, and the old note's History holds its before", async () => {
		// A note from an email with no day of its own: the rewrite's change stamps it first, and the piece split off it after
		// still has none, so its line names the saved day as the old note's does.
		for (const [way, meta] of [["a note from before", ""], ["a note from the chat", "learned=2026-09-10 origin=chat "], ["a note from an email with no day of its own", "origin=email "]] as const) {
			const made = room(`Split day ${way}`, []);
			const [old] = plantOld(made.agentId, ["the courier is Hermes; the budget is 4200 euros"]);
			if (meta) fs.writeFileSync(memoryFile(made.agentId), fs.readFileSync(memoryFile(made.agentId), "utf-8").replace(`id=${old} `, `id=${old} ${meta}`));
			if (meta === "origin=email ") fs.writeFileSync(memoryFile(made.agentId), fs.readFileSync(memoryFile(made.agentId), "utf-8").replace(new RegExp(`(id=${old} [^\\n]*?) from=\\S+`), "$1"));
			const was = kit.notesOf(made.agentId).find((each) => each.id === old)!;
			const notesBefore = JSON.stringify(kit.notesOf(made.agentId));
			try {
				// The stand-in splits the old note at its semicolon: the note keeps the first part, a new note takes the rest.
				await answered(made);
				const changed = kit.notesOf(made.agentId).find((each) => each.id === old);
				const piece = kit.notesOf(made.agentId).find((each) => each.id !== old && each.text.includes("the budget is 4200 euros"));
				assert(changed?.text === "- the courier is Hermes." && piece, `${way}: the rewrite splits the old note, got ${JSON.stringify(kit.notesOf(made.agentId))}`);
				assert(piece.saved === was.saved && piece.updated === undefined && piece.origin === was.origin && piece.source === was.source && piece.from === was.from && (!was.learned || piece.learned === was.learned), `${way}: the piece has the old note's saved day, origin, source and learned day, got ${JSON.stringify(piece)} beside ${JSON.stringify(was)}`);
				assert(changed.saved === was.saved, `${way}: the changed note keeps its saved day, got ${JSON.stringify(changed)}`);
				assert(noteRowMeta(piece as never) === noteRowMeta(was as never) && noteRowMeta(changed as never) === noteRowMeta(was as never), `${way}: both lines name the old note's day, got "${noteRowMeta(piece as never)}" and "${noteRowMeta(changed as never)}", the old note's "${noteRowMeta(was as never)}"`);
				assert(inHistory(made, "the courier is Hermes; the budget is 4200 euros", old), `${way}: the old note's History holds its before`);
				await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made).at(-1)!.saveId));
				assert(JSON.stringify(kit.notesOf(made.agentId)) === notesBefore, `${way}: Undo brings every note back as it was`);
			} finally {
				reset();
			}
		}
	});

	/** A reply that changes note `id` to `text` on the line that holds `quote`, and names `steps` of its old words settled by that line. */
	const settledChange = (prompt: string, id: string, text: string, quote: string, ...steps: string[]) => {
		const settled = settledBy(prompt, quote, ...steps);
		return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id, text, sources: [settled[0].source], settled }] })}\n\`\`\``;
	};
	const NO_OPS = "```json\n{\"ops\": []}\n```";
	/** Note `id` as a learn of the chat on `day` left it: that day is its floor, newer than any summary before it. Its id. */
	const learnedOn = (made: LearnRoom, id: string, day: string) => {
		fs.writeFileSync(memoryFile(made.agentId), fs.readFileSync(memoryFile(made.agentId), "utf-8").replace(`id=${id} `, `id=${id} learned=${day} origin=chat `));
		assert(kit.notesOf(made.agentId).find((each) => each.id === id)?.learned === day, `${id} is learned on ${day}`);
		return id;
	};
	const NOTICE = "Send the notice so it arrives by 31 October. Ask about the residual. The van insurance costs 410 euros a month.";

	await row("a sentence a change of an old note names settled, with a quote that stands in the line it cites, does not come back as a live note, while an unnamed one of the same note does, with the old day; its words are in History and in Archived notes, and Undo brings every note back and takes the Archived row away", async () => {
		const made = room("Settled sentence", [summary(1, ["the notice was sent, signed and confirmed"], "2026-11-02")]);
		const [old] = plantOld(made.agentId, [NOTICE]);
		const was = kit.notesOf(made.agentId).find((each) => each.id === old)!;
		const notesBefore = JSON.stringify(kit.notesOf(made.agentId));
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? settledChange(call.prompt, old, "The notice was sent, signed and confirmed.", "the notice was sent, signed and confirmed", "Send the notice so it arrives by 31 October.") : NO_OPS);
		try {
			await answered(made);
			const notes = kit.notesOf(made.agentId);
			assert(notes.find((each) => each.id === old)?.text === "- The notice was sent, signed and confirmed.", `the change is taken, got ${kit.noteTexts(made.agentId)}`);
			assert(!kit.noteTexts(made.agentId).includes("31 October"), `the step named settled does not come back, got ${kit.noteTexts(made.agentId)}`);
			const back = notes.filter((each) => each.id !== old && /residual|van insurance/.test(each.text));
			assert(back.some((each) => each.text.includes("Ask about the residual")) && back.some((each) => each.text.includes("van insurance costs 410 euros")) && back.every((each) => each.saved === was.saved && each.learned === was.learned && each.from === was.from), `the unnamed sentences come back with the old note's day and source, got ${JSON.stringify(back)} beside ${JSON.stringify(was)}`);
			assert(inHistory(made, "Send the notice so it arrives by 31 October", old) && readArchive(made.agentId).filter((each) => /31 October/.test(each.text)).length === 1 && !readArchive(made.agentId).some((each) => /residual|van insurance/.test(each.text)), `the old words are in History, and only the settled sentence in Archived notes, got ${JSON.stringify(readArchive(made.agentId))}`);
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made).at(-1)!.saveId));
			assert(JSON.stringify(kit.notesOf(made.agentId)) === notesBefore && !readArchive(made.agentId).some((each) => /31 October/.test(each.text)), `Undo brings every note back as it was and takes the Archived row away, got ${JSON.stringify(kit.notesOf(made.agentId))}`);
		} finally {
			reset();
		}
	});

	await row("a settled step whose quote its line does not hold as whole words, a part of a sentence, or words the note does not say bring the sentence back as today, with the old day", async () => {
		for (const [way, quote, step] of [
			["a quote its line does not hold", "the notice went out on time", "Send the notice so it arrives by 31 October."],
			["an empty quote", " ", "Send the notice so it arrives by 31 October."],
			["a quote cut inside a word", "otice was sen", "Send the notice so it arrives by 31 October."],
			["a part of a sentence", "the notice was sent, signed and confirmed", "Send the notice"],
			["words the note does not say", "the notice was sent, signed and confirmed", "Send the notice so it arrives by 31 October and pay the fee."],
		] as const) {
			const made = room(`Not settled ${way}`, [summary(1, ["the notice was sent, signed and confirmed"], "2026-11-02")]);
			const [old] = plantOld(made.agentId, [NOTICE]);
			const was = kit.notesOf(made.agentId).find((each) => each.id === old)!;
			model.replyFor = (call) => {
				if (!call.prompt.includes(SUMMARIES_TASK)) return NO_OPS;
				const source = settledBy(call.prompt, "the notice was sent, signed and confirmed", step)[0].source;
				return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: old, text: "The notice was sent, signed and confirmed.", sources: [source], settled: [{ step, source, quote }] }] })}\n\`\`\``;
			};
			try {
				await answered(made);
				const back = kit.notesOf(made.agentId).filter((each) => each.id !== old && each.text.includes("Send the notice so it arrives by 31 October"));
				assert(back.length === 1 && back[0].saved === was.saved && back[0].from === was.from, `${way}: the sentence comes back with the old day, got ${kit.noteTexts(made.agentId)}`);
			} finally {
				reset();
			}
		}
	});

	await row("a settled step of a note of hers, a pinned one or one newer than the summary leaves the note untouched; a step quoting an older summary of the batch than the note brings the sentence back", async () => {
		const plantings: Array<[string, (made: LearnRoom) => Promise<string>]> = [
			["hers", async (made) => plantHersBefore(made, NOTICE, "edit")],
			["pinned", async (made) => {
				const [id] = plantOld(made.agentId, [NOTICE]);
				assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${id}`, { pinned: true })).status === 200, "her pin saves");
				return id;
			}],
			["newer than the summary", async (made) => learnedOn(made, plantOld(made.agentId, [NOTICE])[0], "2026-11-20")],
		];
		for (const [name, plantIt] of plantings) {
			const made = room(`Settled kept ${name}`, [summary(1, ["the notice was sent, signed and confirmed"], "2026-11-02")]);
			const id = await plantIt(made);
			const before = kit.notesOf(made.agentId).find((each) => each.id === id)?.text;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? settledChange(call.prompt, id, "The notice was sent, signed and confirmed.", "the notice was sent, signed and confirmed", "Send the notice so it arrives by 31 October.") : NO_OPS);
			try {
				await answered(made);
				assert(waitingOf(made.agentId).length === 0 && kit.notesOf(made.agentId).find((each) => each.id === id)?.text === before, `the note ${name} is untouched, got ${kit.noteTexts(made.agentId)}`);
			} finally {
				reset();
			}
		}

		// The change rests on the later summary, which the note is older than; its step quotes the earlier one, which the note is newer than.
		const later = room("Settled by an older line", [summary(1, ["the notice was sent, signed and confirmed"], "2026-10-01"), summary(2, ["the residual offer is 9,000 euros"], "2026-11-02")]);
		const old = learnedOn(later, plantOld(later.agentId, [NOTICE])[0], "2026-10-15");
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return NO_OPS;
			const settled = settledBy(call.prompt, "the notice was sent, signed and confirmed", "Send the notice so it arrives by 31 October.");
			const offer = settledBy(call.prompt, "the residual offer is 9,000 euros", "x")[0].source;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: old, text: "The residual offer is 9,000 euros. The van insurance costs 410 euros a month.", sources: [offer], settled }] })}\n\`\`\``;
		};
		try {
			await answered(later);
			assert(kit.notesOf(later.agentId).find((each) => each.id === old)?.text.includes("9,000") && kit.notesOf(later.agentId).some((each) => each.id !== old && each.text.includes("Send the notice so it arrives by 31 October")), `the step an older line than the note names comes back, got ${kit.noteTexts(later.agentId)}`);
		} finally {
			reset();
		}
	});

	await row("a settled step of an old open item the update turned into a note, of a list of figures, of a note only Memorize saved, one a step covers with the next, and one a later summary of the batch names, does not come back; each note's old words are in History, the settled sentence in Archived notes, and Undo brings every note back and takes it away", async () => {
		const cases: Array<{ way: string; blocks: string[]; plantIt: (made: LearnRoom) => string; reply: (prompt: string, id: string) => string; gone: string; stays: string[] }> = [
			{
				way: "an old open item",
				blocks: [summary(1, ["the notice was sent, signed and confirmed"], "2026-11-02")],
				plantIt: (made) => plantOldItem(memoryFile(made.agentId), "- Send the notice so it arrives by 31 October. Ask about the residual."),
				reply: (prompt, id) => settledChange(prompt, id, "The notice was sent, signed and confirmed.", "the notice was sent, signed and confirmed", "Send the notice so it arrives by 31 October."),
				gone: "31 October",
				stays: ["Ask about the residual"],
			},
			{
				way: "a list of figures",
				blocks: [summary(1, ["the payment of 1,200 euros on 1 March was made"], "2026-11-02")],
				plantIt: (made) => plantOld(made.agentId, ["Payments due: 1,200 euros on 1 March; 1,300 euros on 1 April; 1,400 euros on 1 May."])[0],
				reply: (prompt, id) => settledChange(prompt, id, "Payments due: 1,300 euros on 1 April; 1,400 euros on 1 May.", "the payment of 1,200 euros on 1 March was made", "1,200 euros on 1 March"),
				gone: "1,200",
				stays: ["1,300 euros on 1 April"],
			},
			{
				way: "a step that covers two sentences",
				blocks: [summary(1, ["the notice was sent, signed and confirmed"], "2026-11-02")],
				plantIt: (made) => plantOld(made.agentId, ["Send the notice so it arrives by 31 October; confirm it by 5 November. The van insurance costs 410 euros a month."])[0],
				reply: (prompt, id) => settledChange(prompt, id, "The notice was sent, signed and confirmed.", "the notice was sent, signed and confirmed", "Send the notice so it arrives by 31 October; confirm it by 5 November."),
				gone: "October",
				stays: ["van insurance costs 410 euros"],
			},
			{
				way: "a note only Memorize saved, after the summary's day",
				blocks: [summary(1, ["the notice was sent, signed and confirmed"], "2026-11-02")],
				plantIt: (made) => plantOldNotes(memoryFile(made.agentId), [NOTICE], "2026-11-20")[0],
				reply: (prompt, id) => settledChange(prompt, id, "The notice was sent, signed and confirmed.", "the notice was sent, signed and confirmed", "Send the notice so it arrives by 31 October."),
				gone: "31 October",
				stays: ["van insurance costs 410 euros"],
			},
			{
				way: "a later summary of the batch",
				blocks: [summary(1, ["the residual offer is 9,000 euros"], "2026-10-01"), summary(2, ["the notice was sent, signed and confirmed"], "2026-11-02")],
				plantIt: (made) => plantOld(made.agentId, [NOTICE])[0],
				reply: (prompt, id) => {
					const offer = settledBy(prompt, "the residual offer is 9,000 euros", "x")[0].source;
					const settled = settledBy(prompt, "the notice was sent, signed and confirmed", "Send the notice so it arrives by 31 October.");
					return `\`\`\`json\n${JSON.stringify({ ops: [
						{ op: "change", id, text: "Send the notice so it arrives by 31 October. The residual offer is 9,000 euros.", sources: [offer] },
						{ op: "change", id, text: "The notice was sent, signed and confirmed. The residual offer is 9,000 euros.", sources: [settled[0].source], settled },
					] })}\n\`\`\``;
				},
				gone: "31 October",
				stays: ["van insurance costs 410 euros"],
			},
		];
		for (const { way, blocks, plantIt, reply, gone, stays } of cases) {
			const made = room(`Settled ${way}`, blocks);
			const id = plantIt(made);
			const words = kit.notesOf(made.agentId).find((each) => each.id === id)!.text;
			// The room's notes, by id: a new room's opening words have none, and the update's save of its open items drops them.
			const notes = () => JSON.stringify(kit.notesOf(made.agentId).filter((each) => each.id));
			const notesBefore = notes();
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? reply(call.prompt, id) : NO_OPS);
			try {
				await answered(made);
				assert(waitingOf(made.agentId).length === 0 && !kit.noteTexts(made.agentId).includes(gone), `${way}: the step named settled does not come back, got ${kit.noteTexts(made.agentId)}`);
				for (const each of stays) assert(kit.noteTexts(made.agentId).includes(each), `${way}: "${each}" stays, got ${kit.noteTexts(made.agentId)}`);
				assert(inHistory(made, words.replace(/^-\s+/, ""), id) && readArchive(made.agentId).some((row) => row.why === "update" && row.text.includes(gone)) && !readArchive(made.agentId).some((row) => stays.some((each) => row.text.includes(each))), `${way}: the old words are in History, and only the settled sentence in Archived notes, got ${JSON.stringify(readArchive(made.agentId))}`);
				const saves = conversions(made).map((save) => save.saveId);
				for (const saveId of [...saves].reverse()) await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, saveId));
				assert(notes() === notesBefore && !readArchive(made.agentId).some((row) => row.text.includes(gone)), `${way}: Undo brings every note back as it was and takes the Archived row away, got ${notes()}`);
			} finally {
				reset();
			}
		}
	});

	await row("only a call that reads a saved summary carries the lines on later lines and on left-out sentences: a learn of the chat and an old notes' call do not", async () => {
		const made = room("Lines", [summary(1, ["the courier is Hermes"], "2026-11-02")]);
		plantOld(made.agentId, ["the desk is by the door; the lamp is green"]);
		const since = model.learnCalls.length;
		const read = await answered(made);
		const rewrite = model.learnCalls.slice(since).filter((call) => call.prompt.includes(OLD_NOTES_TASK));
		assert(read.length > 0 && read.every((call) => call.prompt.includes(SUMMARY_ORDER_LINE) && call.prompt.includes(SUMMARY_LEFT_OUT_LINE)), "the summary's call carries both lines");
		assert(rewrite.length > 0 && rewrite.every((call) => !call.prompt.includes(SUMMARY_ORDER_LINE) && !call.prompt.includes(SUMMARY_LEFT_OUT_LINE)), `the old notes' call carries neither, got ${rewrite.length} calls`);
		kit.said(made, "FACT the plant is a fern. Thanks.");
		kit.answered(made, "Noted.");
		const learned = await kit.learnNow(made);
		assert(learned.length === 1 && !learned[0].prompt.includes(SUMMARY_ORDER_LINE) && !learned[0].prompt.includes(SUMMARY_LEFT_OUT_LINE), "a learn of the chat carries neither");
	});

	await row("a change of a long old note with no settled step saves at once: the save does not try every run of its sentences", async () => {
		const made = room("Long note", [summary(1, ["the van is blue"], "2026-11-02")]);
		const long = Array.from({ length: 800 }, (_, at) => `Shelf ${at} is ready.`).join(" ");
		const [old] = plantOld(made.agentId, [long]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: old, text: `${long} The van is blue.`, sources: [chatLinesOf(call.prompt).find((line) => line.text.includes("van is blue"))?.ref ?? "M1"] }] })}\n\`\`\`` : NO_OPS);
		try {
			const started = Date.now();
			await answered(made);
			const took = Date.now() - started;
			assert(waitingOf(made.agentId).length === 0 && kit.notesOf(made.agentId).find((each) => each.id === old)?.text.includes("The van is blue."), `the change lands, got ${kit.noteTexts(made.agentId).slice(0, 300)}`);
			assert(took < 5_000, `the save takes under 5 seconds, took ${took} ms`);
		} finally {
			reset();
		}
	});

	await row("a summary's call with a full list of topics fits what the call sets aside for its instructions, as a learn of the chat does", () => {
		const fullTopics = (chars: number) => Array.from({ length: 400 }, (_, at) => `T${String(at).padStart(chars - 1, "0")}`);
		const most = Math.max(...Array.from({ length: 30 }, (_, at) => estimateTokens(learnPrompt(LEARN_RULES, [{ ref: "M1", at: "", who: "summary", text: "" }], [], fullTopics(at + 4)))));
		assert(most <= LEARN_INSTRUCTIONS_TOKENS, `the upgrade's instructions fit their ${LEARN_INSTRUCTIONS_TOKENS} tokens, got ${most}`);
	});

	/** The batch's questions on old sentences since `since`, of all the learn calls. */
	const settledAsks = (since: number) => model.learnCalls.slice(since).filter((call) => call.prompt.includes(SETTLED_TASK));
	/** The lines and the sentences a batch's question shows, each by its ref (M3, S2) with its words. */
	const askedIn = (prompt: string) => prompt.slice(prompt.indexOf("## The lines")).split("\n").flatMap((line) => {
		const shown = /^\[([MS]\d+)[^\]]*\] (.*)$/.exec(line);
		return shown ? [{ ref: shown[1], text: shown[2] }] : [];
	});
	/**
	 * A reply to a batch's question: each sentence holding a verdict's `words` is settled by the line holding its `line`
	 * (its quote where it names none), with its quote and `now`; every other sentence holds.
	 */
	const verdictReply = (prompt: string, verdicts: ReadonlyArray<{ words: string; quote: string; line?: string; now?: string; verdict?: string }>) => {
		const shown = askedIn(prompt);
		const entries = shown.filter((each) => each.ref.startsWith("S")).map((sentence) => {
			const verdict = verdicts.find((each) => sentence.text.includes(each.words));
			if (!verdict) return { s: sentence.ref, verdict: "holds" };
			const source = shown.find((line) => line.ref.startsWith("M") && plainWords(line.text).includes(plainWords(verdict.line ?? verdict.quote)))?.ref ?? "M0";
			return { s: sentence.ref, verdict: verdict.verdict ?? "settled", source, quote: verdict.quote, ...(verdict.now ? { now: verdict.now } : {}) };
		});
		return `\`\`\`json\n${JSON.stringify(entries)}\n\`\`\``;
	};
	/** A reply that changes note `id` to `text` on the line that holds `quote`, naming nothing settled. */
	const changeOn = (prompt: string, id: string, text: string, quote: string) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id, text, sources: [settledBy(prompt, quote, "x")[0].source] }] })}\n\`\`\``;
	const SENT = "the notice was sent, signed and confirmed";

	await row("a sentence of an old note the batch's question finds settled by a later line's quote leaves live memory for Archived notes, with the note's topic, day and source, and History; a sentence of the same note that holds comes back as today, with the old day; Undo brings every note back and takes the Archived row away", async () => {
		const made = room("Asked settled", [summary(1, [SENT], "2026-11-02")]);
		const [old] = plantOld(made.agentId, [NOTICE]);
		const was = kit.notesOf(made.agentId).find((each) => each.id === old)!;
		const notesBefore = JSON.stringify(kit.notesOf(made.agentId));
		const since = model.learnCalls.length;
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, old, "The notice was sent, signed and confirmed.", SENT) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: SENT, now: "The notice was sent, signed and confirmed." }]) : NO_OPS);
		try {
			await answered(made);
			const asks = settledAsks(since);
			assert(asks.length === 1 && ["Send the notice so it arrives by 31 October.", "Ask about the residual.", "The van insurance costs 410 euros a month."].every((sentence) => askedIn(asks[0].prompt).some((each) => each.ref.startsWith("S") && each.text === sentence)), `one question shows the three cut sentences, got ${asks.map((call) => call.prompt.slice(call.prompt.indexOf("## The lines"))).join(" | ")}`);
			assert(!kit.noteTexts(made.agentId).includes("31 October"), `the settled sentence is no live note, got ${kit.noteTexts(made.agentId)}`);
			const back = kit.notesOf(made.agentId).filter((each) => each.id !== old && /residual|van insurance/.test(each.text));
			assert(back.some((each) => each.text.includes("Ask about the residual")) && back.some((each) => each.text.includes("van insurance costs 410 euros")) && back.every((each) => each.saved === was.saved && each.learned === was.learned && each.from === was.from), `the sentences that hold come back with the old note's day and source, got ${JSON.stringify(back)}`);
			const archived = readArchive(made.agentId).filter((each) => each.text.includes("31 October"));
			assert(archived.length === 1 && archived[0].text === "- Send the notice so it arrives by 31 October." && archived[0].why === "update" && archived[0].topic === "Old topic" && archived[0].saved === was.saved && archived[0].from === was.from && archived[0].learned === was.learned, `the settled sentence is one Archived row of the update with the old note's topic, day and source, got ${JSON.stringify(readArchive(made.agentId))}`);
			assert(!readArchive(made.agentId).some((each) => /residual|van insurance/.test(each.text)) && inHistory(made, "Send the notice so it arrives by 31 October", old), `the old words are in History, and only the settled sentence in Archived notes, got ${JSON.stringify(readArchive(made.agentId))}`);
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, conversions(made).at(-1)!.saveId));
			assert(JSON.stringify(kit.notesOf(made.agentId)) === notesBefore && !readArchive(made.agentId).some((each) => each.text.includes("31 October")), `Undo brings every note back as it was and takes the Archived row away, got ${JSON.stringify(kit.notesOf(made.agentId))} / ${JSON.stringify(readArchive(made.agentId))}`);
		} finally {
			reset();
		}
	});

	await row("a verdict whose quote its line does not hold, a quote stitched together, one under three words, or a line older than the note brings the sentence back as today, while three words of a later line take it out; a reply empty, cut off or no list changes nothing, and the batch saves", async () => {
		const LANDLORD = "the notice was confirmed by the landlord in writing";
		const cases: Array<{ way: string; verdict?: { quote: string; line: string }; reply?: string; cut?: true; settles: boolean }> = [
			{ way: "a quote its line does not hold", verdict: { quote: "the notice went out on time", line: LANDLORD }, settles: false },
			{ way: "a quote stitched together", verdict: { quote: "the notice ... in writing", line: LANDLORD }, settles: false },
			{ way: "a quote of two words", verdict: { quote: "in writing", line: LANDLORD }, settles: false },
			{ way: "a line older than the note", verdict: { quote: SENT, line: SENT }, settles: false },
			{ way: "three words of a later line", verdict: { quote: "confirmed by the landlord", line: LANDLORD }, settles: true },
			{ way: "an empty reply", reply: "", settles: false },
			{ way: "a reply cut off", reply: '```json\n[{"s": "S1", "verdict": "settled", "source": "M2", "quote": "confirmed by the', cut: true, settles: false },
			{ way: "a reply with no list", reply: "S1 is settled by M2: confirmed by the landlord.", settles: false },
		];
		for (const { way, verdict, reply, cut, settles } of cases) {
			const made = room(`Asked ${way}`, [summary(1, [SENT], "2026-10-01"), summary(2, [LANDLORD], "2026-11-02")]);
			// Learned after the first summary's day and before the second's: a line of the first is no later than the note.
			const old = learnedOn(made, plantOld(made.agentId, [NOTICE])[0], "2026-10-15");
			const was = kit.notesOf(made.agentId).find((each) => each.id === old)!;
			const since = model.learnCalls.length;
			model.replyFor = (call) => {
				if (call.prompt.includes(SUMMARIES_TASK)) return changeOn(call.prompt, old, "The notice was confirmed by the landlord in writing.", LANDLORD);
				if (!call.prompt.includes(SETTLED_TASK)) return NO_OPS;
				return reply ?? verdictReply(call.prompt, [{ words: "31 October", ...verdict! }]);
			};
			model.finishFor = (call) => (cut && call.prompt.includes(SETTLED_TASK) ? "length" : "stop");
			try {
				await answered(made);
				assert(settledAsks(since).length === 1 && waitingOf(made.agentId).length === 0, `${way}: one question, and the batch saves, got ${settledAsks(since).length} questions, ${waitingOf(made.agentId).length} waiting`);
				const back = kit.notesOf(made.agentId).filter((each) => each.id !== old && each.text.includes("Send the notice so it arrives by 31 October"));
				const archived = readArchive(made.agentId).filter((each) => each.text.includes("31 October"));
				if (settles) assert(back.length === 0 && archived.length === 1, `${way}: the sentence leaves live memory for Archived notes, got ${kit.noteTexts(made.agentId)} / ${JSON.stringify(archived)}`);
				else assert(back.length === 1 && back[0].saved === was.saved && back[0].learned === was.learned && archived.length === 0, `${way}: the sentence comes back as today, with the old day, and is in no Archived row, got ${kit.noteTexts(made.agentId)} / ${JSON.stringify(archived)}`);
				assert(kit.noteTexts(made.agentId).includes("van insurance costs 410 euros"), `${way}: the sentence that holds comes back, got ${kit.noteTexts(made.agentId)}`);
			} finally {
				reset();
			}
		}
	});

	await row("a note of hers, a pinned one, an open item, a note newer than the batch and a change that keeps every value bring no question: no sentence, no call; only the batch's question carries its task, never a summary's, an old notes' or a learn of the chat's call", async () => {
		const plantings: Array<[string, (made: LearnRoom) => Promise<string>]> = [
			["hers", async (made) => plantHersBefore(made, NOTICE, "edit")],
			["pinned", async (made) => {
				const [id] = plantOld(made.agentId, [NOTICE]);
				assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${id}`, { pinned: true })).status === 200, "her pin saves");
				return id;
			}],
			["an open item", async (made) => itemAfterStart(made, `- ${NOTICE}`)],
			["newer than the batch", async (made) => learnedOn(made, plantOld(made.agentId, [NOTICE])[0], "2026-11-20")],
		];
		for (const [name, plantIt] of plantings) {
			const made = room(`Not asked ${name}`, [summary(1, [SENT], "2026-11-02")]);
			const id = await plantIt(made);
			const since = model.learnCalls.length;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, id, "The notice was sent, signed and confirmed.", SENT) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: SENT }]) : NO_OPS);
			try {
				await answered(made);
				assert(waitingOf(made.agentId).length === 0 && settledAsks(since).length === 0, `${name}: the batch saves with no question, got ${settledAsks(since).length}`);
			} finally {
				reset();
			}
		}
		const kept = room("Not asked, every value kept", [summary(1, [SENT], "2026-11-02")]);
		const [old] = plantOld(kept.agentId, [NOTICE]);
		const since = model.learnCalls.length;
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, old, `${NOTICE} The notice was sent, signed and confirmed.`, SENT) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: SENT }]) : NO_OPS);
		try {
			await answered(kept);
			assert(waitingOf(kept.agentId).length === 0 && settledAsks(since).length === 0 && kit.noteTexts(kept.agentId).includes("31 October"), `a change that keeps every value asks nothing, got ${settledAsks(since).length}`);
			const asked = room("Asked once", [summary(1, [SENT], "2026-11-02")]);
			const [cut] = plantOld(asked.agentId, [NOTICE]);
			const from = model.learnCalls.length;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, cut, "The notice was sent, signed and confirmed.", SENT) : NO_OPS);
			await answered(asked);
			kit.said(asked, "FACT the plant is a fern. Thanks.");
			kit.answered(asked, "Noted.");
			const learned = await kit.learnNow(asked);
			const calls = model.learnCalls.slice(from);
			assert(settledAsks(from).length === 1 && calls.filter((call) => call.prompt.includes(SETTLED_TASK)).every((call) => !call.prompt.includes(SUMMARIES_TASK) && !call.prompt.includes(OLD_NOTES_TASK)), "the batch's question is a call of its own");
			const others = calls.filter((call) => [SUMMARIES_TASK, OLD_NOTES_TASK, LEARN_TASK].some((task) => call.prompt.includes(task)));
			assert(others.length >= 2 && others.every((call) => !call.prompt.includes(SETTLED_TASK)) && learned.length === 1 && !learned[0].prompt.includes(SETTLED_TASK), "no summary's, old notes' or chat learn's call carries it");
		} finally {
			reset();
		}
	});

	await row("an add a line asked again made goes only when the question quotes a later line, and that line's \"now\" is a note resting on it, which counts as cited; quoting the add's own line keeps it", async () => {
		const MUST = "the notice must arrive by 31 October";
		for (const [way, quote, line, cites] of [
			["a later line, cited by a note", SENT, SENT, true],
			["a later line no note cites", SENT, SENT, false],
			["the add's own line", "notice must arrive", MUST, true],
		] as const) {
			const made = room(`Again ${way}`, [summary(1, [MUST], "2026-10-01"), summary(2, [SENT], "2026-11-02")]);
			const since = model.learnCalls.length;
			const addOn = (prompt: string, text: string, quoted: string) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Lease", text, sources: [settledBy(prompt, quoted, "x")[0].source] }] })}\n\`\`\``;
			model.replyFor = (call) => {
				if (call.prompt.includes(SUMMARY_AGAIN_LINE)) return addOn(call.prompt, "The notice must arrive by 31 October.", MUST);
				if (call.prompt.includes(SUMMARIES_TASK)) return cites ? addOn(call.prompt, "The notice was sent, signed and confirmed.", SENT) : NO_OPS;
				return call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote, line, now: "The notice was sent, signed and confirmed." }]) : NO_OPS;
			};
			try {
				await answered(made);
				const asks = settledAsks(since);
				assert(asks.length === 1 && askedIn(asks[0].prompt).some((each) => each.ref === "S1" && each.text === "The notice must arrive by 31 October.") && asks[0].prompt.includes("[S1 · 2026-10-01]"), `${way}: the add is asked about, on its line's day, got ${asks.map((call) => call.prompt.slice(call.prompt.indexOf("## The sentences"))).join(" | ")}`);
				const live = kit.notesOf(made.agentId);
				const sent = live.filter((each) => each.text.includes("The notice was sent, signed and confirmed"));
				const archived = readArchive(made.agentId).map((each) => each.text);
				if (line === MUST) {
					assert(live.some((each) => each.text.includes("31 October")), `${way}: the add stays, got ${kit.noteTexts(made.agentId)}`);
					continue;
				}
				assert(!live.some((each) => each.text.includes("31 October")) && archived.some((text) => text.includes(MUST)), `${way}: the add goes and its line is in Archived notes as a line no note rests on, got ${kit.noteTexts(made.agentId)} / ${archived.join(" | ")}`);
				const notes = summarySaves(made).flatMap((save) => save.record?.run?.notes ?? []);
				assert(sent.length === 1 && notes.some((note: { id: string; title: string }) => note.id === sent[0].id && note.title === "Summary 2") && !archived.some((text) => text.includes(SENT)), `${way}: one note says what holds now, resting on the later line, which is in no Archived row, got ${JSON.stringify(sent)} / ${JSON.stringify(notes)} / ${archived.join(" | ")}`);
			} finally {
				reset();
			}
		}
	});

	await row("a settled line with no usable \"now\" is in Archived notes though its conversation is searchable: none, or one with a value the line does not give; a usable one is a note, and the room keeps no Archived row", async () => {
		const { remember } = (await import("./smoke-remember.js")).rememberKit({ root, threadCwd: cwd, model: CHAT });
		for (const [way, now] of [["no now", undefined], ["a now with a value the line does not give", "The notice was sent on 3 November."], ["a usable now", "The notice was sent, signed and confirmed."]] as const) {
			const made = kit.makeRoom(`Searchable ${way}`);
			remember(made.agentId, `c_settled_${way.length}`, "The notice", "The notice must arrive by 31 October.\n- The notice was sent, signed and confirmed.", [
				{ speaker: "user", text: "The notice must arrive by 31 October. It was sent, signed and confirmed since." },
				{ speaker: "assistant", text: "Noted." },
			], new Date("2026-10-20T09:00:00.000Z"));
			model.replyFor = (call) => {
				if (call.prompt.includes(SUMMARY_AGAIN_LINE)) return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Lease", text: "The notice must arrive by 31 October.", sources: [settledBy(call.prompt, "must arrive by 31 October", "x")[0].source] }] })}\n\`\`\``;
				return call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: "sent, signed and confirmed", ...(now ? { now } : {}) }]) : NO_OPS;
			};
			try {
				await answered({ ...made, threadId: openConversation(made.agentId)!.threadId });
				const live = kit.noteTexts(made.agentId);
				const archived = readArchive(made.agentId).map((each) => each.text);
				assert(waitingOf(made.agentId).length === 0 && !live.includes("31 October"), `${way}: the add goes, got ${live}`);
				if (way === "a usable now") assert(live.includes("The notice was sent, signed and confirmed.") && archived.length === 0, `${way}: a note says what holds now, and no Archived row, got ${live} / ${archived.join(" | ")}`);
				else assert(!live.includes("signed and confirmed") && archived.length === 1 && archived[0].includes("sent, signed and confirmed"), `${way}: the settling line is in Archived notes, the line it settles is not, got ${live} / ${archived.join(" | ")}`);
			} finally {
				reset();
			}
		}
	});

	await row("a stop during the batch's question saves nothing, and the next answer gives the same notes with one Archived row", async () => {
		const made = room("Asked, stopped", [summary(1, [SENT], "2026-11-02")]);
		const [old] = plantOld(made.agentId, [NOTICE]);
		const notesBefore = notesNow(made);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, old, "The notice was sent, signed and confirmed.", SENT) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: SENT }]) : NO_OPS);
		try {
			model.holdIf = (call) => call.prompt.includes(SETTLED_TASK);
			convert.convertSummariesAfterAnswer(made.agentId, made.threadId, CHAT);
			await waitUntil(() => model.held.length === 1, "the question goes out");
			stopLearn(made.agentId, made.threadId);
			model.letHeldGo();
			await convert.summariesSettledForTests();
			assert(notesNow(made) === notesBefore && waitingOf(made.agentId).length === 1 && readArchive(made.agentId).length === 0 && summarySaves(made).length === 0, `the stop saves nothing, got ${notesNow(made)} / ${JSON.stringify(readArchive(made.agentId))}`);
			await answered(made);
			assert(waitingOf(made.agentId).length === 0 && !kit.noteTexts(made.agentId).includes("31 October") && kit.noteTexts(made.agentId).includes("Ask about the residual"), `the next answer finishes the batch, got ${kit.noteTexts(made.agentId)}`);
			assert(readArchive(made.agentId).filter((each) => each.text.includes("31 October")).length === 1, `one Archived row, got ${JSON.stringify(readArchive(made.agentId))}`);
		} finally {
			reset();
		}
	});

	await row("on the 30 summary room, every batch's changes cutting old notes, the batch's question costs one call a batch at most", async () => {
		const { made } = benchIn("Most asked", 30);
		const since = model.learnCalls.length;
		// Each old note the call shows is cut to its first sentence: every batch has sentences to ask about.
		model.replyFor = (call) => {
			if (call.prompt.includes(OLD_NOTES_TASK) || call.prompt.includes(SETTLED_TASK) || call.prompt.includes(NEWER_WORDS_TASK) || call.prompt.includes(SHORTEN_TASK)) return NO_OPS;
			const line = chatLinesOf(call.prompt)[0]?.ref ?? "M1";
			const cuts = notesShownIn(call.prompt).filter((note) => /[.!?]\s+\S/.test(note.text)).map((note) => ({ op: "change" as const, id: note.id.split(" · ")[0], text: note.text.replace(/^-\s+/, "").split(/(?<=[.!?])\s+/)[0], sources: [line] }));
			return moveReply(call.prompt, (op) => op, cuts);
		};
		try {
			await answered(made);
			const batches = summarySaves(made).length;
			const asks = settledAsks(since).length;
			console.log(`  note  30 summary room: ${batches} batches, ${asks} questions, ${model.learnCalls.length - since} calls in all`);
			assert(waitingOf(made.agentId).length === 0 && asks > 0 && asks <= batches, `one question a batch at most, got ${asks} for ${batches} batches`);
		} finally {
			reset();
		}
	});

	/** A reply that asks to remove note `id` on the line that holds `quote`. */
	const removeOn = (prompt: string, id: string, quote: string) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "remove", id, sources: [settledBy(prompt, quote, "x")[0].source] }] })}\n\`\`\``;
	const TODO = "Lease: Send the notice so it arrives by 31 October. Ask about the residual.";
	const ASKED = "the residual was asked about";

	await row("an old to-do no change touched, one whose new words keep the step, and a free old note a reply asked to remove: a step the batch's question settles leaves the note for Archived notes, the steps that hold stay with the opening words; every step settled sends the whole note there; History keeps the old words and Undo brings each back", async () => {
		const oldTodo = (made: LearnRoom) => plantOldItem(memoryFile(made.agentId), `- ${TODO}`);
		const cases: Array<{ way: string; plantIt: (made: LearnRoom) => string; summaries: (prompt: string, id: string) => string; verdicts: Array<{ words: string; quote: string }>; steps: string[]; left?: string; archived: string }> = [
			{ way: "an old to-do no change touched", plantIt: oldTodo, summaries: () => NO_OPS, verdicts: [{ words: "31 October", quote: SENT }], steps: ["Lease: Send the notice so it arrives by 31 October.", "Ask about the residual."], left: "- Lease: Ask about the residual.", archived: "- Lease: Send the notice so it arrives by 31 October." },
			{ way: "an old to-do whose new words keep the step and add the news, which is never asked", plantIt: oldTodo, summaries: (prompt, id) => changeOn(prompt, id, `${TODO} The notice was sent and confirmed.`, SENT), verdicts: [{ words: "31 October", quote: SENT }, { words: "sent and confirmed", quote: SENT }], steps: ["Lease: Send the notice so it arrives by 31 October.", "Ask about the residual."], left: "- Lease: Ask about the residual. The notice was sent and confirmed.", archived: "- Lease: Send the notice so it arrives by 31 October." },
			{ way: "a free old note a reply asked to remove", plantIt: (made) => plantOld(made.agentId, [NOTICE])[0], summaries: (prompt, id) => removeOn(prompt, id, SENT), verdicts: [{ words: "31 October", quote: SENT }], steps: ["Send the notice so it arrives by 31 October.", "Ask about the residual.", "The van insurance costs 410 euros a month."], left: "- Ask about the residual. The van insurance costs 410 euros a month.", archived: "- Send the notice so it arrives by 31 October." },
			{ way: "an old to-do whose every step is settled", plantIt: oldTodo, summaries: () => NO_OPS, verdicts: [{ words: "31 October", quote: SENT }, { words: "residual", quote: ASKED }], steps: ["Lease: Send the notice so it arrives by 31 October.", "Ask about the residual."], archived: `- ${TODO}` },
		];
		for (const { way, plantIt, summaries, verdicts, steps, left, archived } of cases) {
			const made = room(`Steps ${way}`, [summary(1, [SENT, ASKED], "2026-11-02")]);
			const id = plantIt(made);
			const words = kit.notesOf(made.agentId).find((each) => each.id === id)!.text;
			// The room's notes, by id: a new room's opening words have none, and the update's save of its open items drops them.
			const notes = () => JSON.stringify(kit.notesOf(made.agentId).filter((each) => each.id));
			const notesBefore = notes();
			const since = model.learnCalls.length;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summaries(call.prompt, id) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, verdicts) : NO_OPS);
			try {
				await answered(made);
				const asks = settledAsks(since);
				assert(asks.length === 1 && askedIn(asks[0].prompt).filter((each) => each.ref.startsWith("S")).length === steps.length && steps.every((step) => askedIn(asks[0].prompt).filter((each) => each.ref.startsWith("S") && each.text === step).length === 1), `${way}: one question shows each step of the note's own words once, and nothing else, got ${asks.map((call) => call.prompt.slice(call.prompt.indexOf("## The sentences"))).join(" | ")}`);
				const live = kit.notesOf(made.agentId);
				const settled = steps.filter((step) => verdicts.some((each) => step.includes(each.words)));
				assert(waitingOf(made.agentId).length === 0 && !settled.some((step) => live.some((note) => note.text.includes(step.replace(/^Lease: /, "")))), `${way}: no settled step is live, got ${kit.noteTexts(made.agentId)}`);
				if (left) assert(live.find((each) => each.id === id)?.text === left, `${way}: the steps that hold stay in the note with its opening words, got ${JSON.stringify(live.find((each) => each.id === id))}`);
				else assert(!live.some((each) => each.id === id), `${way}: the note is no longer live, got ${kit.noteTexts(made.agentId)}`);
				const rows = readArchive(made.agentId).filter((each) => each.why === "update" && each.text === archived);
				assert(rows.length === 1 && rows[0].topic.length > 0, `${way}: Archived notes hold "${archived}" once, got ${JSON.stringify(readArchive(made.agentId))}`);
				assert(inHistory(made, words.replace(/^-\s+/, ""), id), `${way}: History keeps the note's old words`);
				const saves = conversions(made).map((save) => save.saveId);
				for (const saveId of [...saves].reverse()) await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, saveId));
				assert(notes() === notesBefore && !readArchive(made.agentId).some((each) => each.text === archived), `${way}: Undo brings every note back as it was and takes the Archived row away, got ${notes()}`);
			} finally {
				reset();
			}
		}
	});

	await row("an old to-do of hers, a pinned one or one newer than the batch is never asked, though a reply asked to remove it, and it stays live", async () => {
		const plantings: Array<[string, (made: LearnRoom) => Promise<string>]> = [
			["hers", async (made) => {
				const id = plantOldItem(memoryFile(made.agentId), `- ${TODO}`);
				const editsDir = path.join(made.dir, "events", "memory-edit");
				fs.mkdirSync(editsDir, { recursive: true });
				fs.writeFileSync(path.join(editsDir, "edit_20261001T100000Z_000001.json"), JSON.stringify({ schemaVersion: 1, operation: "memory_edit", kind: "user_edit", agentId: made.agentId, memoryEditId: "edit_20261001T100000Z_000001", approvedAt: "2026-10-01T10:00:00.000Z", entryId: id, entryOperation: "edit" }));
				return id;
			}],
			["pinned", async (made) => {
				const id = plantOldItem(memoryFile(made.agentId), `- ${TODO}`);
				assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${id}`, { pinned: true })).status === 200, "her pin saves");
				return id;
			}],
			["newer than the batch", async (made) => learnedOn(made, plantOldItem(memoryFile(made.agentId), `- ${TODO}`), "2026-11-20")],
		];
		for (const [name, plantIt] of plantings) {
			const made = room(`Steps not asked ${name}`, [summary(1, [SENT], "2026-11-02")]);
			const id = await plantIt(made);
			const since = model.learnCalls.length;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? removeOn(call.prompt, id, SENT) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: SENT }]) : NO_OPS);
			try {
				await answered(made);
				assert(waitingOf(made.agentId).length === 0 && settledAsks(since).length === 0, `${name}: the batch saves with no question, got ${settledAsks(since).length}`);
				assert(kit.notesOf(made.agentId).find((each) => each.id === id)?.text.includes("31 October") && !readArchive(made.agentId).some((each) => each.text.includes("31 October")), `${name}: the to-do stays live, got ${kit.noteTexts(made.agentId)}`);
			} finally {
				reset();
			}
		}
	});

	await row("a sentence the batch's question answers \"partly\", or with any word but \"settled\", comes back as today though its quote stands in a later line; \"settled\" takes it out; the instruction and its example name the same three answers", async () => {
		for (const [verdict, settles] of [["partly", false], ["replaced", false], ["done", false], ["settled", true]] as const) {
			const made = room(`Verdict ${verdict}`, [summary(1, [SENT], "2026-11-02")]);
			const [old] = plantOld(made.agentId, [NOTICE]);
			const since = model.learnCalls.length;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, old, "The notice was sent, signed and confirmed.", SENT) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: SENT, verdict }]) : NO_OPS);
			try {
				await answered(made);
				const asks = settledAsks(since);
				assert(asks.length === 1 && asks[0].prompt.includes('answer "holds", "partly" or "settled"') && ["holds", "partly", "settled"].every((word) => asks[0].prompt.includes(`"verdict": "${word}"`)), `${verdict}: the instruction and its example name holds, partly and settled, got ${asks.map((call) => call.prompt.slice(0, call.prompt.indexOf("## The lines"))).join(" | ")}`);
				const back = kit.notesOf(made.agentId).filter((each) => each.id !== old && each.text.includes("Send the notice so it arrives by 31 October"));
				const archived = readArchive(made.agentId).filter((each) => each.text.includes("31 October"));
				if (settles) assert(back.length === 0 && archived.length === 1, `${verdict}: the sentence leaves for Archived notes, got ${kit.noteTexts(made.agentId)}`);
				else assert(back.length === 1 && archived.length === 0, `${verdict}: the sentence comes back as today, got ${kit.noteTexts(made.agentId)} / ${JSON.stringify(archived)}`);
			} finally {
				reset();
			}
		}
	});

	await row("a line of the note's own day may settle a sentence of it: the question says a line of the sentence's day or later counts and shows that day, and a quote from that line takes the sentence out; a note of the day after is not asked and stays as it is", async () => {
		for (const [day, settles] of [["2026-11-02", true], ["2026-11-03", false]] as const) {
			const made = room(`Own day ${day}`, [summary(1, [SENT], "2026-11-02")]);
			const old = learnedOn(made, plantOld(made.agentId, [NOTICE])[0], day);
			const since = model.learnCalls.length;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, old, "The notice was sent, signed and confirmed.", SENT) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: SENT }]) : NO_OPS);
			try {
				await answered(made);
				const asks = settledAsks(since);
				const back = kit.notesOf(made.agentId).filter((each) => each.id !== old && each.text.includes("Send the notice so it arrives by 31 October"));
				if (settles) assert(asks.length === 1 && asks[0].prompt.includes("a line of the sentence's day or later") && asks[0].prompt.includes("[M1 · 2026-11-02]") && asks[0].prompt.includes("· 2026-11-02] Send the notice so it arrives by 31 October.") && back.length === 0, `${day}: asked with its day, and the line of that day takes the sentence out, got ${asks.map((call) => call.prompt).join(" | ")} / ${kit.noteTexts(made.agentId)}`);
				else assert(asks.length === 0 && kit.notesOf(made.agentId).find((each) => each.id === old)?.text === `- ${NOTICE}`, `${day}: no question, and the note stays as it is, got ${asks.length} / ${kit.noteTexts(made.agentId)}`);
			} finally {
				reset();
			}
		}
	});

	await row("no save of the update breaks a sentence at \"incl.\", \"approx.\" or \"e.g.\": the sentences a change cuts and a rewrite leaves out come back whole; a single sentence over the limit is still cut at a word, every word kept", async () => {
		const FIRST = "The van insurance with the old provider costs 410 euros a month and is paid from the joint account on the first working day, together with the parking permit for the street behind the office and the road tax for the second car, which falls due again in spring.";
		for (const second of ["Projected wealth incl. pension and savings is CHF 1,200,000 by 2030.", "Rent is approx. 2,100 francs a month for the flat in the old town."]) {
			const head = second.slice(0, second.indexOf(". ") + 1);
			assert(FIRST.length + 1 + head.length <= 300 && FIRST.length + 1 + second.length > 300, "the second sentence would break at its abbreviation");
			const made = room(`Whole ${head}`, [summary(1, ["the courier is Hermes"], "2026-11-02")]);
			const [old] = plantOld(made.agentId, [`${FIRST} ${second}`]);
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, old, "The courier is Hermes.", "the courier is Hermes") : NO_OPS);
			try {
				await answered(made);
				const live = kit.notesOf(made.agentId).map((each) => each.text);
				assert(live.some((text) => text.includes(FIRST)) && live.some((text) => text.includes(second)) && !live.some((text) => text.endsWith(head)), `the change's cut sentences come back whole, got ${JSON.stringify(live)}`);
			} finally {
				reset();
			}
		}
		const PLAIN = "For visitors to the harbour office the rule is that every visitor signs the book at the front desk, wears the orange vest on the quay, stays behind the yellow line while the cranes work, and hands the vest back at the gate when leaving the harbour grounds again.";
		const SHARED = "Small repairs, e.g. a dripping tap, are paid by whoever notices them first.";
		assert(PLAIN.length + " Small repairs, e.g.".length <= 300 && PLAIN.length + 1 + SHARED.length > 300, "the rewrite's sentence would break at its abbreviation");
		const made = room("Whole in a rewrite", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
		const [office] = plantOld(made.agentId, [`The harbour office opens at 08:00. ${PLAIN} ${SHARED}`]);
		model.replyFor = (call) => {
			if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : NO_OPS;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: office, text: "The harbour office opens at 08:00.", sources: [office] }] })}\n\`\`\``;
		};
		try {
			await answered(made);
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(kit.notesOf(made.agentId).find((each) => each.id === office)?.text === "- The harbour office opens at 08:00." && live.some((text) => text.includes(PLAIN)) && live.some((text) => text.includes(SHARED)) && !live.some((text) => text.endsWith("e.g.")), `the rewrite's left-out sentences come back whole, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
		const LONG = `The van insurance costs 410 euros a month, ${Array.from({ length: 12 }, (_, i) => `and payment ${i + 1} goes to the joint account`).join(", ")}.`;
		const long = room("One long sentence cut", [summary(1, ["the courier is Hermes"], "2026-11-02")]);
		const [note] = plantOld(long.agentId, [LONG]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, note, "The courier is Hermes.", "the courier is Hermes") : NO_OPS);
		try {
			await answered(long);
			const pieces = kit.notesOf(long.agentId).filter((each) => each.id !== note && LONG.includes(each.text.slice(2))).map((each) => each.text.slice(2));
			assert(LONG.length > 300 && pieces.length >= 2 && pieces.every((each) => each.length <= 300) && pieces.join(" ") === LONG, `a sentence over the limit is cut at a word, every word kept, got ${JSON.stringify(pieces)}`);
		} finally {
			reset();
		}
	});

	await row("a sentence a change cuts that the new words say with one value different, but that leaves two or more of its values unsaid, is written back with the old note's day and source, and the room's judging sets it aside under Archived notes as an older value of the new words; one value different alone leaves, its words in History and in no Archived row", async () => {
		const BUDGET = "Budget (Oct 2026): rent share CHF 1,450 until a new flat from 1 Feb 2027 (CHF 3,900 total, his share CHF 1,950, CHF 7,800 deposit, ~CHF 2,000 moving).";
		const RENT = "Rent share is CHF 1,450 a month until 1 Feb 2027.";
		for (const [old, now, back] of [[BUDGET, "New flat from 1 Feb 2027: CHF 3,900 total, his share CHF 1,950.", true], [RENT, "Rent share is CHF 1,500 a month until 1 Feb 2027.", false]] as const) {
			const line = now.toLowerCase().replace(/\.$/, "");
			const made = room(`Values unsaid ${back}`, [summary(1, [line], "2026-11-02")]);
			const [id] = plantOld(made.agentId, [old]);
			const was = kit.notesOf(made.agentId).find((each) => each.id === id)!;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, id, now, line) : NO_OPS);
			try {
				await answered(made);
				const kept = [...kit.notesOf(made.agentId).filter((each) => each.id !== id), ...readArchive(made.agentId).filter((each) => each.why === "update")].filter((each) => each.text.includes(old.slice(0, 20)));
				assert(kit.notesOf(made.agentId).find((each) => each.id === id)?.text === `- ${now}` && inHistory(made, old, id), `the change lands, its old words in History, got ${kit.noteTexts(made.agentId)}`);
				if (back) assert(kept.length === 1 && kept[0].text === `- ${old}` && kept[0].saved === was.saved && kept[0].learned === was.learned && kept[0].from === was.from, `the cut sentence is written back whole with the old note's day and source, got ${kit.noteTexts(made.agentId)} / ${JSON.stringify(readArchive(made.agentId))}`);
				else assert(kept.length === 0, `one value different leaves, got ${kit.noteTexts(made.agentId)} / ${JSON.stringify(readArchive(made.agentId))}`);
			} finally {
				reset();
			}
		}
	});

	await row("the batch's question is one call however many sentences it has: what fits is asked, a cut sentence and a removed note's step before old to-dos; the rest stays live as it was", async () => {
		const made = room("One question", [summary(1, [SENT], "2026-11-02")]);
		const todos = Array.from({ length: 100 }, (_, i) => plantOldItem(memoryFile(made.agentId), `- Errand ${i}: Collect parcel ${i} from the post office in the old town before Friday, at the counter on the left beside the stamp machine, where the clerk keeps the parcels that came while we were away. Bring the green form for parcel ${i}, the receipt from the shop, and a passport or another card that shows the name on the parcel.`));
		const [cut] = plantOld(made.agentId, [NOTICE]);
		const [gone] = plantOld(made.agentId, ["The spare key is with the neighbour."]);
		const since = model.learnCalls.length;
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, []) : NO_OPS;
			const line = settledBy(call.prompt, SENT, "x")[0].source;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: cut, text: "The notice was sent, signed and confirmed.", sources: [line] }, { op: "remove", id: gone, sources: [line] }] })}\n\`\`\``;
		};
		try {
			await answered(made);
			const asks = settledAsks(since);
			const shown = asks.flatMap((call) => askedIn(call.prompt).filter((each) => each.ref.startsWith("S")).map((each) => each.text));
			assert(asks.length === 1 && shown.includes("Send the notice so it arrives by 31 October.") && shown.includes("The spare key is with the neighbour.") && shown.filter((text) => text.includes("parcel")).length < 200, `one call, the cut sentence and the removed note's step in it, not every to-do, got ${asks.length} calls, ${shown.length} sentences`);
			assert(todos.every((id, i) => kit.notesOf(made.agentId).find((each) => each.id === id)?.text.includes(`Bring the green form for parcel ${i}`)), `every to-do stays live as it was, got ${kit.noteTexts(made.agentId).slice(0, 400)}`);
		} finally {
			reset();
		}
	});

	await row("each settled sentence's \"now\" is a note unless a live note says it already, though another op cites its line: two steps settled by one line give two notes, a change citing the line leaves the now its note, and a now the change says is not written twice", async () => {
		const BOTH = "the notice was sent and the application was submitted";
		const cases: Array<{ way: string; blocks: string[]; plantIt: (made: LearnRoom) => string; summaries: (prompt: string, id: string) => string; verdicts: Array<{ words: string; quote: string; now: string }>; nows: string[] }> = [
			{ way: "two steps settled by one line", blocks: [summary(1, [BOTH], "2026-11-02")], plantIt: (made) => plantOldItem(memoryFile(made.agentId), "- Send the notice. Submit the application."), summaries: () => NO_OPS, verdicts: [{ words: "Send the notice", quote: BOTH, now: "The notice was sent." }, { words: "Submit the application", quote: BOTH, now: "The application was submitted." }], nows: ["The notice was sent.", "The application was submitted."] },
			{ way: "a change citing the line", blocks: [summary(1, [SENT], "2026-11-02")], plantIt: (made) => plantOld(made.agentId, [NOTICE])[0], summaries: (prompt, id) => changeOn(prompt, id, "Ask about the residual. The van insurance costs 410 euros a month.", SENT), verdicts: [{ words: "31 October", quote: SENT, now: "The notice was sent, signed and confirmed." }], nows: ["The notice was sent, signed and confirmed."] },
			{ way: "a now the change says", blocks: [summary(1, [SENT], "2026-11-02")], plantIt: (made) => plantOld(made.agentId, [NOTICE])[0], summaries: (prompt, id) => changeOn(prompt, id, "The notice was sent, signed and confirmed.", SENT), verdicts: [{ words: "31 October", quote: SENT, now: "The notice was sent, signed and confirmed." }], nows: ["The notice was sent, signed and confirmed."] },
		];
		for (const { way, blocks, plantIt, summaries, verdicts, nows } of cases) {
			const made = room(`Now ${way}`, blocks);
			const id = plantIt(made);
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? summaries(call.prompt, id) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, verdicts) : NO_OPS);
			try {
				await answered(made);
				const live = kit.notesOf(made.agentId).map((each) => each.text);
				assert(nows.every((now) => live.filter((text) => text.includes(now)).length === 1), `${way}: each now is said by one live note, got ${JSON.stringify(live)}`);
			} finally {
				reset();
			}
		}
	});

	await row("an old to-do whose settled step's words say its \"now\" still gets its \"now\" as a live note: the step leaves, so it says nothing", async () => {
		const made = room("Now its own step says", [summary(1, [SENT], "2026-11-02")]);
		plantOldItem(memoryFile(made.agentId), "- Lease: The notice must be sent, signed and confirmed by 31 October.");
		model.replyFor = (call) => (call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: SENT, now: "The notice was sent, signed and confirmed." }]) : NO_OPS);
		try {
			await answered(made);
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(!live.some((text) => text.includes("31 October")) && live.filter((text) => text.includes("The notice was sent, signed and confirmed.")).length === 1, `the step leaves and one live note says its now, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
	});

	await row("a \"now\" of an earlier summary gives way to a later summary's value of the same day: the live note says the later value, none the earlier", async () => {
		const EARLIER = "the monthly office rent is 1100 euros";
		const LATER = "the monthly office rent is 1200 euros";
		const made = room("Now gives way the same day", [summary(1, [EARLIER], "2026-11-02"), summary(2, [LATER], "2026-11-02")]);
		plantOldItem(memoryFile(made.agentId), "- Check the monthly office rent.");
		model.replyFor = (call) => {
			if (call.prompt.includes(SETTLED_TASK)) return verdictReply(call.prompt, [{ words: "monthly office rent", quote: EARLIER, now: "The monthly office rent is 1100 euros." }]);
			if (!call.prompt.includes(SUMMARIES_TASK) || !chatLinesOf(call.prompt).some((line) => line.text.includes("1200"))) return NO_OPS;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Office", text: "The monthly office rent is 1200 euros.", sources: [settledBy(call.prompt, LATER, "x")[0].source] }] })}\n\`\`\``;
		};
		try {
			await answered(made);
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(live.some((text) => text.includes("1200 euros")) && !live.some((text) => text.includes("1100 euros")), `the later value is live and the earlier is not, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
	});

	await row("of two \"now\" sentences of one summary that give one value twice, the later stays: an earlier one its save wrote and a later one replaced is never written again", async () => {
		const EARLIER = "the monthly office rent is 1100 euros";
		const LATER = "the revised monthly office rent is 1200 euros";
		const made = room("Now replaced in its own save", [summary(1, [EARLIER, LATER], "2026-11-02")]);
		plantOldItem(memoryFile(made.agentId), "- Check the monthly office rent. Confirm the revised monthly office rent.");
		model.replyFor = (call) => (call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "Check the monthly", quote: EARLIER, now: "The monthly office rent is 1100 euros." }, { words: "Confirm the revised", quote: LATER, now: "The monthly office rent is 1200 euros." }]) : NO_OPS);
		try {
			await answered(made);
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(live.some((text) => text.includes("1200 euros")) && !live.some((text) => text.includes("1100 euros")), `the later value is live and the earlier is not, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
	});

	/** A room whose newer chat note the summary's only reply changes on every line: the room's judging refuses that change. */
	const refusedChange = (title: string, lines: string[]) => {
		const made = room(title, [summary(1, lines, "2026-11-02")]);
		const rent = learnedOn(made, plantOld(made.agentId, ["The rent is 1100 euros."])[0], "2026-11-10");
		fs.writeFileSync(memoryFile(made.agentId), fs.readFileSync(memoryFile(made.agentId), "utf-8").replace(new RegExp(`(<!-- e: id=${rent} [^\n]*?)from=RC-0001`), "$1from=chat-learn_later"));
		const since = model.learnCalls.length;
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(SUMMARY_AGAIN_LINE)) return NO_OPS;
			const sources = [...new Set(lines.map((line) => settledBy(call.prompt, line, "x")[0].source))];
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: rent, text: "The rent is 900 euros. The deposit sits in a blocked account in both names.", sources }] })}\n\`\`\``;
		};
		return { made, rent, againCalls: () => model.learnCalls.slice(since).filter((call) => call.prompt.includes(SUMMARY_AGAIN_LINE)) };
	};
	const DEPOSIT = "the deposit sits in a blocked account in both names";

	await row("a change the room's judging refuses, of a note the chat wrote later, rests on no line: the newer note keeps its words, and a line it would have taken is in a live note or in Archived notes", async () => {
		const { made, rent } = refusedChange("Refused change", ["the rent is 900 euros", DEPOSIT]);
		try {
			await answered(made);
			const kept = kit.notesOf(made.agentId).find((each) => each.id === rent)?.text;
			const somewhere = [...kit.notesOf(made.agentId), ...readArchive(made.agentId)].some((each) => plainWords(each.text).includes(DEPOSIT));
			assert(kept === "- The rent is 1100 euros." && somewhere, `the newer note keeps its words and the deposit line is kept, got ${kept} and ${JSON.stringify(readArchive(made.agentId).map((each) => each.text))}`);
		} finally {
			reset();
		}
	});

	await row("a line with a name no note says, cited only by a change the room's judging refuses, is asked again", async () => {
		const { made, againCalls } = refusedChange("Refused change, a name", ["the rent is 900 euros", "the caretaker is Bruno Keller"]);
		try {
			await answered(made);
			assert(againCalls().some((call) => call.prompt.includes("Bruno Keller")), `the asked-again call has the line, got ${againCalls().length} calls`);
		} finally {
			reset();
		}
	});

	await row("an add the room's judging drops as a double of a live note changes nothing: its line is not asked again and is not in Archived notes", async () => {
		const KEY = "the spare key for the cellar hangs behind the kitchen door";
		const made = room("Double add", [summary(1, [KEY], "2026-11-02")]);
		plantOld(made.agentId, ["The spare key for the cellar hangs behind the kitchen door."]);
		const since = model.learnCalls.length;
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) && !call.prompt.includes(SUMMARY_AGAIN_LINE) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "House", text: "The spare key for the cellar hangs behind the kitchen door.", sources: [settledBy(call.prompt, KEY, "x")[0].source] }] })}\n\`\`\`` : NO_OPS);
		try {
			await answered(made);
			const again = model.learnCalls.slice(since).filter((call) => call.prompt.includes(SUMMARY_AGAIN_LINE));
			const rows = readArchive(made.agentId).filter((each) => plainWords(each.text).includes(KEY));
			assert(again.length === 0 && rows.length === 0 && kit.notesOf(made.agentId).filter((each) => plainWords(each.text).includes(KEY)).length === 1, `one live note, no asked-again call, no Archived row, got ${again.length} calls, ${rows.length} rows, ${kit.noteTexts(made.agentId)}`);
		} finally {
			reset();
		}
	});

	await row("an add the room's judging drops for a secret still rests on its line: nothing of the line is in a live note or in Archived notes", async () => {
		const WIFI = "the office wifi password is bluefishmoon";
		const made = room("Secret dropped", [summary(1, [WIFI], "2026-11-02")]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) && !call.prompt.includes(SUMMARY_AGAIN_LINE) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Office", text: "The office wifi password is [secret removed].", sources: [chatLinesOf(call.prompt).find((line) => line.text.includes("wifi password"))?.ref ?? "M0"] }] })}\n\`\`\`` : NO_OPS);
		try {
			await answered(made);
			const kept = [...kit.notesOf(made.agentId), ...readArchive(made.agentId)].filter((each) => each.text.includes("wifi password") || each.text.includes("bluefishmoon"));
			assert(kept.length === 0, `nothing of the line is kept, got ${JSON.stringify(kept.map((each) => each.text))}`);
		} finally {
			reset();
		}
	});

	await row("a change the room's judging refuses because its note holds a secret still rests on its line, which holds one too: the line's words are in no Archived note", async () => {
		const NEW = "the office wifi password is now seagullriver";
		const made = room("Secret in the note", [summary(1, [NEW], "2026-11-02")]);
		const [wifi] = plantOld(made.agentId, ["Office wifi password is bluefishmoon."]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) && !call.prompt.includes(SUMMARY_AGAIN_LINE) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: wifi, text: "The office wifi password was changed in November.", sources: [chatLinesOf(call.prompt).find((line) => line.text.includes("wifi password"))?.ref ?? "M0"] }] })}\n\`\`\`` : NO_OPS);
		try {
			await answered(made);
			const rows = readArchive(made.agentId).filter((each) => each.text.includes("seagullriver"));
			assert(rows.length === 0, `no Archived note holds the line's words, got ${JSON.stringify(rows.map((each) => each.text))}`);
		} finally {
			reset();
		}
	});

	await row("the batch's question fits the model's window with its reply: on a small model a summary too long to leave room for a sentence asks nothing and the to-do stays live; a summary that fits is asked in a call that fits", async () => {
		const tooLong = summary(1, [SENT, ...LONG, ...LONG, ...LONG, ...LONG, ...LONG, ...LONG, ...LONG, ...LONG, ...LONG, ...LONG], "2026-11-02");
		for (const [way, block, asked] of [["too long", tooLong, false], ["fits", summary(1, [SENT], "2026-11-02"), true]] as const) {
			const made = room(`Window ${way}`, [block]);
			const id = plantOldItem(memoryFile(made.agentId), `- ${TODO}`);
			const since = model.learnCalls.length;
			model.replyFor = (call) => (call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: SENT }]) : NO_OPS);
			try {
				await answered(made, { ...CHAT, model: SMALL_MODEL });
				const calls = settledAsks(since);
				const fits = calls.every((call) => {
					const body = JSON.parse(call.body) as { max_tokens?: number; max_completion_tokens?: number };
					return estimateTokens(call.prompt) + (body.max_completion_tokens ?? body.max_tokens ?? SMALL_REPLY) <= SMALL_WINDOW;
				});
				assert(waitingOf(made.agentId).length === 0 && fits && calls.length === (asked ? 1 : 0), `${way}: ${asked ? "one question" : "no question"}, and each fits the window with its reply, got ${calls.length} calls of ${calls.map((call) => estimateTokens(call.prompt)).join(", ")} tokens`);
				const live = kit.notesOf(made.agentId).find((each) => each.id === id)?.text ?? "";
				assert(asked ? !live.includes("31 October") : live.includes("31 October"), `${way}: the to-do ${asked ? "loses its settled step" : "stays live"}, got ${live}`);
			} finally {
				reset();
			}
		}
	});

	await row("a sentence of a note learned from the chat is shown with \"after\" its day, and the question says only a later line counts for it: a line of that day leaves it live, a later line takes it out", async () => {
		const POSTED = "the notice was posted on time";
		const LANDLORD = "the notice was confirmed by the landlord in writing";
		for (const [quote, settles] of [[POSTED, false], ["confirmed by the landlord", true]] as const) {
			const made = room(`After its day ${settles}`, [summary(1, [POSTED], "2026-11-02"), summary(2, [LANDLORD], "2026-11-05")]);
			const old = learnedOn(made, plantOld(made.agentId, [NOTICE])[0], "2026-11-02");
			fs.writeFileSync(memoryFile(made.agentId), fs.readFileSync(memoryFile(made.agentId), "utf-8").replace(new RegExp(`(<!-- e: id=${old} [^\n]*?)from=RC-0001`), "$1from=chat-learn_before"));
			const since = model.learnCalls.length;
			model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, old, "The notice was confirmed by the landlord in writing.", LANDLORD) : call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote, line: quote === POSTED ? POSTED : LANDLORD }]) : NO_OPS);
			try {
				await answered(made);
				const asks = settledAsks(since);
				assert(asks.length === 1 && asks[0].prompt.includes('later only where its day reads "after"') && asks[0].prompt.includes("· after 2026-11-02] Send the notice so it arrives by 31 October."), `the sentence shows "after" its day and the question says what that means, got ${asks.map((call) => call.prompt.slice(call.prompt.indexOf("## The sentences"))).join(" | ")}`);
				const back = kit.notesOf(made.agentId).filter((each) => each.id !== old && each.text.includes("Send the notice so it arrives by 31 October"));
				assert(back.length === (settles ? 0 : 1), `${settles ? "a later line takes it out" : "a line of its day leaves it live"}, got ${kit.noteTexts(made.agentId)}`);
			} finally {
				reset();
			}
		}
	});

	await row("a sentence of clauses joined by \";\" that the update writes back stays one sentence in one note, from a change and from a rewrite: no note starts in its middle", async () => {
		const FIRST = "The van insurance with the old provider costs 410 euros a month and is paid from the joint account on the first working day, together with the parking permit for the street behind the office and the road tax for the second car, which falls due again in spring.";
		const SECOND = "2027 minimums are 400 francs a month; bought from Sep 2027.";
		assert(FIRST.length + 1 + "2027 minimums are 400 francs a month.".length <= 300 && FIRST.length + 1 + SECOND.length > 300, "the clauses would part at the limit");
		const made = room("Clauses kept", [summary(1, ["the courier is Hermes"], "2026-11-02")]);
		const [old] = plantOld(made.agentId, [`${FIRST} ${SECOND}`]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) ? changeOn(call.prompt, old, "The courier is Hermes.", "the courier is Hermes") : NO_OPS);
		try {
			await answered(made);
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(live.some((text) => text.includes(SECOND)) && !live.some((text) => /^- Bought/.test(text)), `the change's cut sentence is one note's, whole, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
		const PLAIN = "For visitors to the harbour office the rule is that every visitor signs the book at the front desk, wears the orange vest on the quay, stays behind the yellow line while the cranes work, and hands the vest back at the gate when leaving the harbour grounds again.";
		const SHARED = "Small repairs fall to us; bigger ones are shared between the two flats.";
		assert(PLAIN.length + 1 + "Small repairs fall to us.".length <= 300 && PLAIN.length + 1 + SHARED.length > 300, "the rewrite's clauses would part at the limit");
		const rewritten = room("Clauses kept in a rewrite", [summary(1, ["the office is in Kiel"], "2026-10-20")]);
		const [office] = plantOld(rewritten.agentId, [`The harbour office opens at 08:00. ${PLAIN} ${SHARED}`]);
		model.replyFor = (call) => {
			if (!call.prompt.includes(OLD_NOTES_TASK)) return call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : NO_OPS;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: office, text: "The harbour office opens at 08:00.", sources: [office] }] })}\n\`\`\``;
		};
		try {
			await answered(rewritten);
			const live = kit.notesOf(rewritten.agentId).map((each) => each.text);
			assert(live.some((text) => text.includes(SHARED)) && !live.some((text) => /^- Bigger/.test(text)), `the rewrite's left-out sentence is one note's, whole, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
	});

	// --- the order of a summary's lines, and what a rewrite leaves out -------------------------------------------

	const RENT_1100 = "the monthly office rent is 1100 euros";
	const RENT_1200 = "the monthly office rent is 1200 euros";
	/** A reply of adds, each of its words on the line that holds `line`. */
	const addsOn = (prompt: string, adds: ReadonlyArray<{ text: string; line: string }>) => `\`\`\`json\n${JSON.stringify({ ops: adds.map(({ text, line }) => ({ op: "add", topic: "Office", text, sources: [settledBy(prompt, line, "x")[0].source] })) })}\n\`\`\``;
	/** The rent a room shows live after the update, and what Archived notes hold of it. */
	const rentsOf = (made: LearnRoom) => ({ live: kit.notesOf(made.agentId).filter((each) => /rent/.test(each.text)).map((each) => each.text), archived: readArchive(made.agentId).filter((each) => /rent/.test(each.text)).map((each) => each.text) });

	for (const [shape, nowOn, addOn] of [
		["the reply's add rests on the later line and the question's \"now\" on the earlier one", RENT_1100, RENT_1200],
		["control: the reply's add rests on the earlier line and the question's \"now\" on the later one", RENT_1200, RENT_1100],
	] as const) await row(`within one summary the later line's value is the one left live, whatever order its ops land in: ${shape}; the old to-do is settled`, async () => {
		const made = room(`Later line wins: ${shape}`, [summary(1, [RENT_1100, RENT_1200], "2026-11-02")]);
		plantOldItem(memoryFile(made.agentId), "- Check the monthly office rent.");
		model.replyFor = (call) => {
			if (call.prompt.includes(SETTLED_TASK)) return verdictReply(call.prompt, [{ words: "Check the monthly office rent", quote: nowOn, now: `${nowOn[0].toUpperCase()}${nowOn.slice(1)}.` }]);
			return call.prompt.includes(SUMMARIES_TASK) && !call.prompt.includes(SUMMARY_AGAIN_LINE) ? addsOn(call.prompt, [{ text: `${addOn[0].toUpperCase()}${addOn.slice(1)}.`, line: addOn }]) : NO_OPS;
		};
		try {
			await answered(made);
			const rents = rentsOf(made);
			assert(rents.live.some((text) => text.includes("1200 euros")) && !rents.live.some((text) => text.includes("1100 euros")), `the later line's 1200 is live and the earlier 1100 is not, got ${JSON.stringify(rents)}`);
			assert(!rents.archived.some((text) => text.includes("1200")), `the later value is no Archived row, got ${JSON.stringify(rents)}`);
			assert(!kit.noteTexts(made.agentId).includes("Check the monthly office rent"), `the old to-do is settled, got ${kit.noteTexts(made.agentId)}`);
		} finally {
			reset();
		}
	});

	await row("within one summary the later line's value is the one left live when the reply lists the later line's add first", async () => {
		const made = room("Later line wins over the reply's order", [summary(1, [RENT_1100, RENT_1200], "2026-11-02")]);
		model.replyFor = (call) => (call.prompt.includes(SUMMARIES_TASK) && !call.prompt.includes(SUMMARY_AGAIN_LINE) ? addsOn(call.prompt, [{ text: "The monthly office rent is 1200 euros.", line: RENT_1200 }, { text: "The monthly office rent is 1100 euros.", line: RENT_1100 }]) : NO_OPS);
		try {
			await answered(made);
			const rents = rentsOf(made);
			assert(rents.live.some((text) => text.includes("1200 euros")) && !rents.live.some((text) => text.includes("1100 euros")) && !rents.archived.some((text) => text.includes("1200")), `the later line's 1200 is live, the earlier 1100 is not, and 1200 is no Archived row, got ${JSON.stringify(rents)}`);
		} finally {
			reset();
		}
	});

	await row("control: a change of a note an earlier reply of the batch wrote lands on that note when the ops land in the summary's order, not the reply's", async () => {
		const made = room("Own change after the reordering", [summary(1, ["the courier is Hermes", "the van is blue", "the parcel locker code is 7731"], "2026-11-02")]);
		let changeShown = "";
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return NO_OPS;
			if (!call.prompt.includes(SUMMARY_AGAIN_LINE)) return addsOn(call.prompt, [{ text: "The van is blue.", line: "the van is blue" }, { text: "The courier is Hermes.", line: "the courier is Hermes" }]);
			changeShown = indexedId(call.prompt, "The courier is Hermes") ?? "";
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: changeShown, text: "The courier is Hermes; the parcel locker code is 7731.", sources: [settledBy(call.prompt, "the parcel locker code is 7731", "x")[0].source] }] })}\n\`\`\``;
		};
		try {
			await answered(made);
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(changeShown !== "", `the line asked again is shown the courier's note, got ${JSON.stringify(live)}`);
			assert(live.some((text) => text.includes("The courier is Hermes; the parcel locker code is 7731.")) && live.some((text) => text === "- The van is blue.") && live.filter((text) => text.includes("7731")).length === 1, `the change lands on the courier's note and the van's note keeps its words, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
	});

	/**
	 * A room with one old note, `old`; the first reply changes it to `first.text` on its line, the line `again` rests on is
	 * asked again, and that reply changes the same note, as it was shown, to `again.text`. The live notes after the update.
	 */
	const oldChangedTwice = async (label: string, lines: string[], old: string, first: { text: string; on: string }, again: { text: string; on: string }) => {
		const made = room(label, [summary(1, lines, "2026-11-02")]);
		const [id] = plantOld(made.agentId, [old]);
		let shown = "";
		const change = (prompt: string, to: { text: string; on: string }, of: string) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: of, text: to.text, sources: [settledBy(prompt, to.on, "x")[0].source] }] })}\n\`\`\``;
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return NO_OPS;
			if (!call.prompt.includes(SUMMARY_AGAIN_LINE)) return change(call.prompt, first, indexedId(call.prompt, old.slice(0, 12)) ?? id);
			shown = indexedId(call.prompt, first.text) ?? "";
			return change(call.prompt, again, shown);
		};
		await answered(made);
		assert(shown !== "", `the line asked again is shown the note as the first reply changed it, got ${kit.noteTexts(made.agentId)}`);
		return kit.notesOf(made.agentId).map((each) => each.text);
	};

	await row("a change of an old note made by a line asked again, on top of an earlier reply's change of that note resting on a later line, never takes away what it adds: the earlier line's fact and the later line's value are both live", async () => {
		try {
			const live = await oldChangedTwice("Old note changed again", ["the parcel locker code is 7731", "the courier is now DHL"], "The courier is Hermes.", { text: "The courier is DHL.", on: "the courier is now DHL" }, { text: "The courier is DHL; the parcel locker code is 7731.", on: "the parcel locker code is 7731" });
			assert(live.some((text) => text.includes("7731")) && live.some((text) => text === "- The courier is DHL."), `7731 is live and the later line's change landed, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
	});

	await row("control: a change of an old note made by a line asked again, resting on an earlier line than an earlier reply's change of that note, never puts the earlier line's value over the later line's", async () => {
		try {
			const live = await oldChangedTwice("Old note changed back", [RENT_1100, RENT_1200], "The monthly office rent is 900 euros.", { text: "The monthly office rent is 1200 euros.", on: RENT_1200 }, { text: "The monthly office rent is 1100 euros.", on: RENT_1100 });
			assert(live.some((text) => text.includes("1200 euros")), `the later line's 1200 is live, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
	});

	await row("a reply with two changes of one old note, the later line's listed first, never takes away the fact the earlier line's change adds: it and the later line's value are both live", async () => {
		const made = room("Old note changed twice in one reply", [summary(1, ["the parcel locker code is 7731", "the courier is now DHL"], "2026-11-02")]);
		const [old] = plantOld(made.agentId, ["The courier is Hermes."]);
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(SUMMARY_AGAIN_LINE)) return NO_OPS;
			const on = (line: string) => settledBy(call.prompt, line, "x")[0].source;
			const id = indexedId(call.prompt, "The courier is Hermes") ?? old;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id, text: "The courier is DHL.", sources: [on("the courier is now DHL")] }, { op: "change", id, text: "The courier is DHL; the parcel locker code is 7731.", sources: [on("the parcel locker code is 7731")] }] })}\n\`\`\``;
		};
		try {
			await answered(made);
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(live.some((text) => text.includes("7731")) && live.some((text) => text === "- The courier is DHL."), `7731 is live and the later line's change landed, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
	});

	await row("control: a reply with two changes of one old note, the later line's value listed first, leaves the later line's value as the note, the earlier value never over it", async () => {
		const made = room("Old note changed back in one reply", [summary(1, [RENT_1100, RENT_1200], "2026-11-02")]);
		const [old] = plantOld(made.agentId, ["The monthly office rent is 900 euros."]);
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(SUMMARY_AGAIN_LINE)) return NO_OPS;
			const on = (line: string) => settledBy(call.prompt, line, "x")[0].source;
			const id = indexedId(call.prompt, "office rent is 900") ?? old;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id, text: "The monthly office rent is 1200 euros.", sources: [on(RENT_1200)] }, { op: "change", id, text: "The monthly office rent is 1100 euros.", sources: [on(RENT_1100)] }] })}\n\`\`\``;
		};
		try {
			await answered(made);
			const note = kit.notesOf(made.agentId).find((each) => each.id === old)?.text ?? "";
			assert(note.includes("1200 euros"), `the old note says the later line's 1200, got ${JSON.stringify(rentsOf(made))}`);
		} finally {
			reset();
		}
	});

	await row("a ticked item's change a line asked again makes, after an earlier reply's change of it on a later line, writes nothing live", async () => {
		const made = room("Ticked item changed again", [summary(1, ["the van inspection code is 5512", "the van inspection was booked"], "2026-11-02")]);
		const ticked = itemAfterStart(made, "- Book the van inspection.");
		const file = memoryFile(made.agentId);
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").split("\n").map((line) => (line.includes(ticked) ? line.replace("status=open", "status=done") : line)).join("\n"));
		assert(kit.notesOf(made.agentId).find((each) => each.id === ticked)?.status === "done", "the item is ticked before the update");
		const change = (prompt: string, text: string, line: string) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: indexedId(prompt, "Book the van inspection") ?? ticked, text, sources: [settledBy(prompt, line, "x")[0].source] }] })}\n\`\`\``;
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK)) return NO_OPS;
			if (!call.prompt.includes(SUMMARY_AGAIN_LINE)) return change(call.prompt, "Book the van inspection: booked.", "the van inspection was booked");
			return change(call.prompt, "Book the van inspection: booked, with the code 5512.", "the van inspection code is 5512");
		};
		try {
			await answered(made);
			const live = kit.notesOf(made.agentId).filter((each) => each.status !== "done").map((each) => each.text);
			assert(!live.some((text) => text.includes("Book the van inspection")), `the ticked item's words are in no live note, got ${JSON.stringify(live)}`);
		} finally {
			reset();
		}
	});

	/** A room with the old note "rent 900" whose one reply changes it to `changed` on its line and adds `added` on its line. */
	const changedAndAdded = async (label: string, changed: string, added: string) => {
		const made = room(label, [summary(1, [RENT_1100, RENT_1200], "2026-11-02")]);
		const [old] = plantOld(made.agentId, ["The monthly office rent is 900 euros."]);
		const sentence = (line: string) => `${line[0].toUpperCase()}${line.slice(1)}.`;
		model.replyFor = (call) => {
			if (!call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(SUMMARY_AGAIN_LINE)) return NO_OPS;
			const on = (line: string) => settledBy(call.prompt, line, "x")[0].source;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: indexedId(call.prompt, "office rent is 900") ?? old, text: sentence(changed), sources: [on(changed)] }, { op: "add", topic: "Office", text: sentence(added), sources: [on(added)] }] })}\n\`\`\``;
		};
		await answered(made);
		return rentsOf(made);
	};

	await row("a reply that changes an old note on a later line and adds the same words with another value on an earlier line leaves the later line's value live", async () => {
		try {
			const rents = await changedAndAdded("Old note changed, earlier value added", RENT_1200, RENT_1100);
			assert(rents.live.some((text) => text.includes("1200 euros")), `the later line's 1200 is live, got ${JSON.stringify(rents)}`);
		} finally {
			reset();
		}
	});

	await row("control: a reply that changes an old note on an earlier line and adds the same words with another value on a later line leaves the later value live in its place", async () => {
		try {
			const rents = await changedAndAdded("Old note changed, later value added", RENT_1100, RENT_1200);
			assert(rents.live.some((text) => text.includes("1200 euros")) && !rents.live.some((text) => text.includes("1100 euros")), `the later line's 1200 is live and the earlier 1100 is not, got ${JSON.stringify(rents)}`);
		} finally {
			reset();
		}
	});

	/**
	 * A room whose first reply adds `added` on its line; the line `changed` rests on is asked again, and that reply changes
	 * the note the first reply wrote to `changed`. The batch's question answers with `verdicts`.
	 */
	const changedAgain = async (label: string, blocks: string[], added: { text: string; on: string }, changed: { text: string; on: string }, verdicts: Parameters<typeof verdictReply>[1] = []) => {
		const made = room(label, blocks);
		let shown = "";
		model.replyFor = (call) => {
			if (call.prompt.includes(SETTLED_TASK)) return verdictReply(call.prompt, verdicts);
			if (!call.prompt.includes(SUMMARIES_TASK)) return NO_OPS;
			if (!call.prompt.includes(SUMMARY_AGAIN_LINE)) return addsOn(call.prompt, [{ text: added.text, line: added.on }]);
			shown = indexedId(call.prompt, added.text) ?? "";
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: shown, text: changed.text, sources: [settledBy(call.prompt, changed.on, "x")[0].source] }] })}\n\`\`\``;
		};
		await answered(made);
		assert(shown !== "", `the line asked again is shown the note the first reply wrote, got ${kit.noteTexts(made.agentId)}`);
		return { made, live: kit.notesOf(made.agentId).map((each) => each.text), archived: readArchive(made.agentId).map((each) => each.text) };
	};
	const RENT_ROSE = "the monthly office rent rose to 1200 euros from January";
	const ROSE = { text: "The monthly office rent rose to 1200 euros from January.", on: RENT_ROSE };
	const WAS = { text: "The monthly office rent is 1100 euros.", on: RENT_1100 };

	for (const [shape, blocks] of [
		["of one summary", [summary(1, [RENT_1100, RENT_ROSE], "2026-11-02")]],
		["of the older of two summaries of one batch", [summary(1, [RENT_1100], "2026-11-01"), summary(2, [RENT_ROSE], "2026-11-02")]],
	] as const) await row(`a change of a note the batch wrote, resting on an earlier line ${shape} than the note's own, never replaces the later line's words: they stay live, and the earlier value leaves when the batch's question finds the later line settles it, else it stays beside them`, async () => {
		try {
			const settled = await changedAgain(`Earlier change ${shape}, settled`, [...blocks], ROSE, WAS, [{ words: "1100 euros", quote: RENT_ROSE }]);
			assert(settled.live.some((text) => text.includes("1200 euros from January")) && !settled.live.some((text) => text.includes("1100 euros")), `the later line's words are live and the earlier value is not, got ${JSON.stringify(settled)}`);
			reset();
			const holds = await changedAgain(`Earlier change ${shape}, holds`, [...blocks], ROSE, WAS);
			assert(holds.live.some((text) => text.includes("1200 euros from January")) && holds.live.some((text) => text.includes("1100 euros")), `with no verdict, the later line's words are live and the earlier value beside them, got ${JSON.stringify(holds)}`);
		} finally {
			reset();
		}
	});

	await row("control: a change of a note the batch wrote, resting on a later line than the note's own, replaces the note's words", async () => {
		try {
			const { live, archived } = await changedAgain("Later change", [summary(1, [RENT_1100, RENT_ROSE], "2026-11-02")], WAS, ROSE);
			assert(live.filter((text) => /rent/.test(text)).length === 1 && live.some((text) => text === `- ${ROSE.text}`), `one live note says the later line's words in place of the earlier, got ${JSON.stringify({ live, archived })}`);
		} finally {
			reset();
		}
	});

	await row("control: a change of a note the batch wrote, resting on an earlier line, that adds another fact leaves both facts live", async () => {
		try {
			const { live, archived } = await changedAgain("Earlier change adds a fact", [summary(1, ["the parcel locker code is 7731", "the courier is Hermes"], "2026-11-02")], { text: "The courier is Hermes.", on: "the courier is Hermes" }, { text: "The courier is Hermes; the parcel locker code is 7731.", on: "the parcel locker code is 7731" });
			assert(live.some((text) => text.includes("7731")) && live.some((text) => text.includes("courier is Hermes")), `both facts are live, got ${JSON.stringify({ live, archived })}`);
		} finally {
			reset();
		}
	});

	/** An old note, and the rewrite of it the old notes' reply gives, dropping a sentence whose values stand in the other. */
	const DROPPED: ReadonlyArray<readonly [string, string, string]> = [
		["a figure", "The rent is 900 euros. The deposit is 900 euros.", "The rent is 900 euros."],
		["a code", "The entry code is 4821. The exit code is 4821.", "The entry code is 4821."],
		["a time", "The office opens at 08:00. The shop opens at 08:00.", "The office opens at 08:00."],
		["a name", "Anna Berg signs the contracts. Anna Berg orders the paper.", "Anna Berg signs the contracts."],
	];
	/** The update of a room with one old note, its rewrite by the old notes' reply. */
	const rewriteOf = async (label: string, text: string, rewrite: string) => {
		const made = room(label, [summary(1, ["the office is in Kiel"], "2026-10-20")]);
		const [old] = plantOld(made.agentId, [text]);
		const before = kit.notesOf(made.agentId).find((each) => each.id === old)!;
		model.replyFor = (call) => (call.prompt.includes(OLD_NOTES_TASK) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id: old, text: rewrite, sources: [old] }] })}\n\`\`\`` : call.prompt.includes(SUMMARIES_TASK) ? summariesFactsReply(call.prompt) : NO_OPS);
		await answered(made);
		return { made, old, before };
	};
	/** Undo of the update's rewrite brings the old note back word for word. */
	const rewriteUndone = async (made: LearnRoom, old: string, before: { text: string }) => {
		const rewrite = conversions(made).find((save) => (save.changes ?? []).some((row) => row.what === "note" && row.id === old));
		assert(rewrite, `a save of the update rewrote the old note, got ${JSON.stringify(conversions(made).map((save) => save.changes))}`);
		await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, rewrite.saveId));
		const back = kit.notesOf(made.agentId).find((each) => each.id === old);
		assert(back?.text === before.text, `Undo brings the old note back word for word, got ${JSON.stringify(back)} for ${JSON.stringify(before.text)}`);
	};

	for (const [value, text, rewrite] of DROPPED) await row(`a sentence of an old note with ${value} a rewrite leaves out, whose value stands in the sentence it keeps, is a live note of its own; Undo brings the old note back word for word`, async () => {
		try {
			const { made, old, before } = await rewriteOf(`Rewrite drops ${value}`, text, rewrite);
			const dropped = text.slice(rewrite.length).trim();
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(kit.notesOf(made.agentId).find((each) => each.id === old)?.text === `- ${rewrite}`, `the rewrite lands, got ${JSON.stringify(live)}`);
			assert(live.filter((each) => each === `- ${dropped}`).length === 1, `the sentence left out is one live note, word for word, got ${JSON.stringify(live)}`);
			await rewriteUndone(made, old, before);
		} finally {
			reset();
		}
	});

	await row("control: a sentence of an old note a rewrite says again in other words, with every word it is about and its value, comes back once, in the rewrite only; Undo brings the old note back word for word", async () => {
		try {
			const SAID = "The rent is 900 euros, and the deposit is 900 euros too.";
			const { made, old, before } = await rewriteOf("Rewrite says it again", "The rent is 900 euros. The deposit is 900 euros.", SAID);
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(kit.notesOf(made.agentId).find((each) => each.id === old)?.text === `- ${SAID}` && live.filter((each) => /deposit/i.test(each)).length === 1, `the deposit is said once, in the rewrite, got ${JSON.stringify(live)}`);
			await rewriteUndone(made, old, before);
		} finally {
			reset();
		}
	});

	// --- a to-do a summary parked ------------------------------------------------------------------------------

	const TODO_NOTE = "Still to do (noted 2026-02-19): book the fire extinguisher inspection.";
	const INSPECTED = "the fire extinguisher inspection was done on 3 June by Redline Safety";
	/**
	 * A room whose February summary parks a to-do the reply writes as a note, and whose June summary says `later`: in a
	 * batch of its own when `apart` (the February one too long to share a call), else read together. The batch's question
	 * answers `verdict` on the to-do when the line holding INSPECTED is shown.
	 */
	const parkedRoom = (label: string, apart: boolean, later = INSPECTED, verdict?: string) => {
		// Each summary too long to share a call with another, when apart.
		const long = apart ? [`- ${[...LONG, ...LONG].join("; ")}.`] : [];
		const made = room(label, [blockWith(1, ["- FACT the office is in Kiel.", ...long], ["- book the fire extinguisher inspection"], "2026-02-19"), blockWith(2, [`- FACT ${later}.`, ...long], [], "2026-06-05")]);
		model.replyFor = (call) => {
			if (call.prompt.includes(SETTLED_TASK)) return verdictReply(call.prompt, verdict === "none" ? [] : [{ words: "book the fire extinguisher inspection", quote: INSPECTED, ...(verdict ? { verdict } : {}) }]);
			if (!call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(SUMMARY_AGAIN_LINE)) return NO_OPS;
			const lines = chatLinesOf(call.prompt).map((line) => line.text);
			return addsOn(call.prompt, [
				...(lines.some((text) => text.includes("book the fire extinguisher")) ? [{ text: TODO_NOTE, line: "book the fire extinguisher inspection" }] : []),
				...(lines.some((text) => text.includes("office is in Kiel")) ? [{ text: "The office is in Kiel.", line: "the office is in Kiel" }] : []),
				...(lines.some((text) => text.includes(later)) ? [{ text: `${later[0].toUpperCase()}${later.slice(1)}.`, line: later }] : []),
			]);
		};
		return made;
	};
	const todoLive = (made: LearnRoom) => kit.notesOf(made.agentId).filter((each) => each.text.includes("book the fire extinguisher"));
	const todoArchived = (made: LearnRoom) => readArchive(made.agentId).filter((each) => each.text.includes("book the fire extinguisher"));

	for (const [shape, apart] of [["in a later batch", true], ["in the same batch", false]] as const) await row(`a to-do a summary parked, which a later line ${shape} settles, leaves live memory for Archived notes, and the later line's fact is live; Undo brings the summaries back and takes the rows away`, async () => {
		const made = parkedRoom(`Parked to-do settled ${shape}`, apart);
		try {
			await answered(made);
			assert(conversions(made).length >= (apart ? 2 : 1) && waitingOf(made.agentId).length === 0, `the update read the summaries ${apart ? "in two batches" : "in one"}, got ${conversions(made).length} saves`);
			assert(todoLive(made).length === 0 && todoArchived(made).length === 1, `the to-do is in Archived notes and no live note, got ${kit.noteTexts(made.agentId)} / ${JSON.stringify(readArchive(made.agentId).map((each) => each.text))}`);
			assert(kit.noteTexts(made.agentId).includes("Redline Safety"), `the later line's fact is live, got ${kit.noteTexts(made.agentId)}`);
			for (const save of [...conversions(made)].reverse()) await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, save.saveId));
			assert(waitingOf(made.agentId).length === 2 && todoArchived(made).length === 0 && todoLive(made).length === 0, `Undo brings both summaries back and takes the Archived row away, got ${waitingOf(made.agentId).length} waiting, ${JSON.stringify(readArchive(made.agentId).map((each) => each.text))}`);
		} finally {
			reset();
		}
	});

	await row("an add resting on a parked to-do and on an ordinary line keeps the ordinary line's fact live when a later line settles the to-do", async () => {
		const made = room("Parked to-do with a fact", [blockWith(1, ["- FACT the office is in Kiel."], ["- book the fire extinguisher inspection"], "2026-02-19"), blockWith(2, [`- FACT ${INSPECTED}.`], [], "2026-06-05")]);
		model.replyFor = (call) => {
			if (call.prompt.includes(SETTLED_TASK)) return verdictReply(call.prompt, [{ words: "book the fire extinguisher inspection", quote: INSPECTED }]);
			if (!call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(SUMMARY_AGAIN_LINE)) return NO_OPS;
			const on = (line: string) => settledBy(call.prompt, line, "x")[0].source;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Office", text: "The office is in Kiel; still to do: book the fire extinguisher inspection.", sources: [on("the office is in Kiel"), on("book the fire extinguisher inspection")] }, { op: "add", topic: "Office", text: `${INSPECTED[0].toUpperCase()}${INSPECTED.slice(1)}.`, sources: [on(INSPECTED)] }] })}\n\`\`\``;
		};
		try {
			await answered(made);
			assert(kit.noteTexts(made.agentId).includes("office is in Kiel") && kit.noteTexts(made.agentId).includes("Redline Safety"), `the ordinary line's fact and the later line's are live, got ${kit.noteTexts(made.agentId)}`);
		} finally {
			reset();
		}
	});

	for (const [way, later, verdict] of [
		["no later line settles", "the printer is in room 2", "none"],
		["the question says holds", INSPECTED, "holds"],
		["the question says partly", INSPECTED, "partly"],
	] as const) await row(`control: a to-do a summary parked stays live word for word when ${way}`, async () => {
		const made = parkedRoom(`Parked to-do ${way}`, true, later, verdict);
		try {
			await answered(made);
			assert(todoLive(made).map((each) => each.text).join("|") === `- ${TODO_NOTE}` && todoArchived(made).length === 0, `the to-do stays one live note, word for word, got ${kit.noteTexts(made.agentId)} / ${JSON.stringify(readArchive(made.agentId).map((each) => each.text))}`);
		} finally {
			reset();
		}
	});

	await row("control: a to-do a summary parked that she edited since an earlier batch landed is never asked, and stays as she wrote it", async () => {
		const made = parkedRoom("Parked to-do she edited", true);
		try {
			setMemoryApplyCutForTests("after-memory");
			await answered(made);
			setMemoryApplyCutForTests(null);
			const [todo] = todoLive(made);
			assert(todo && waitingOf(made.agentId).length === 1, `the first batch landed with the to-do's note, got ${kit.noteTexts(made.agentId)}`);
			const HERS = "- Book the fire extinguisher inspection with Redline, her words.";
			assert((await send("PUT", `/api/persistent-agents/${made.agentId}/memory/entries/${todo.id}`, { text: HERS })).status === 200, "her edit saves");
			const since = model.learnCalls.length;
			await answered(made);
			assert(waitingOf(made.agentId).length === 0 && kit.notesOf(made.agentId).find((each) => each.id === todo.id)?.text === HERS, `her words stay live, got ${kit.noteTexts(made.agentId)}`);
			assert(settledAsks(since).every((call) => !askedIn(call.prompt).some((each) => each.ref.startsWith("S") && /fire extinguisher/i.test(each.text))), "no question after her edit shows her note");
		} finally {
			setMemoryApplyCutForTests(null);
			reset();
		}
	});

	await row("a line that settles an old to-do and holds a password is in no Archived note, though its conversation is searchable and the question gives no \"now\"; the to-do still leaves", async () => {
		const { remember } = (await import("./smoke-remember.js")).rememberKit({ root, threadCwd: cwd, model: CHAT });
		const made = kit.makeRoom("Searchable line with a secret");
		remember(made.agentId, "c_settled_secret", "The notice", "- The notice was sent, signed and confirmed; the portal password is bluefishmoon.", [
			{ speaker: "user", text: "The notice was sent, signed and confirmed. The portal password is bluefishmoon." },
			{ speaker: "assistant", text: "Noted." },
		], new Date("2026-10-20T09:00:00.000Z"));
		plantOldItem(memoryFile(made.agentId), "- Send the notice so it arrives by 31 October.");
		model.replyFor = (call) => (call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, [{ words: "31 October", quote: "sent, signed and confirmed" }]) : NO_OPS);
		try {
			await answered({ ...made, threadId: openConversation(made.agentId)!.threadId });
			const live = kit.noteTexts(made.agentId);
			const archived = readArchive(made.agentId).map((each) => each.text);
			assert(waitingOf(made.agentId).length === 0 && !live.includes("31 October") && archived.some((text) => text.includes("31 October")), `the settled to-do leaves for Archived notes, got ${live} / ${archived.join(" | ")}`);
			assert(!archived.some((text) => /bluefishmoon|portal password/.test(text)) && !live.includes("bluefishmoon"), `nothing of the line with the password is kept, got ${live} / ${archived.join(" | ")}`);
		} finally {
			reset();
		}
	});

	// --- sentences a change drops, written back joined ---------------------------------------------------------

	/** A room whose old note a summary's change cuts to its last sentence, the same reply adding `adds`; every cut sentence holds. */
	const cutBack = async (label: string, old: string, adds: ReadonlyArray<{ text: string; line: string }>) => {
		const made = room(label, [summary(1, ["the lease ends in May", ...adds.map((each) => each.line)], "2026-11-02")]);
		const [id] = plantOld(made.agentId, [old]);
		const before = kit.notesOf(made.agentId).find((each) => each.id === id)!;
		model.replyFor = (call) => {
			if (call.prompt.includes(SETTLED_TASK)) return verdictReply(call.prompt, []);
			if (!call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(SUMMARY_AGAIN_LINE)) return NO_OPS;
			const lease = settledBy(call.prompt, "the lease ends in May", "x")[0].source;
			return `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id, text: "The lease ends in May.", sources: [lease] }, ...adds.map(({ text, line }) => ({ op: "add", topic: "Office", text, sources: [settledBy(call.prompt, line, "x")[0].source] }))] })}\n\`\`\``;
		};
		await answered(made);
		return { made, id, before, live: kit.notesOf(made.agentId).map((each) => each.text), archived: readArchive(made.agentId).map((each) => each.text) };
	};

	await row("sentences a change drops, written back together and set aside whole for one that a newer note of the same reply says, are judged one by one: the others are live notes, the double stands once; Undo brings the old note back word for word", async () => {
		try {
			const { made, id, before, live, archived } = await cutBack("Written back one by one", "The van insurance costs 410 euros a month. The harbour office opens at 08:00. The courier is Hermes. The lease ends in May.", [{ text: "The van insurance costs 410 euros a month.", line: "the van insurance costs 410 euros a month" }]);
			assert(live.some((text) => text.includes("harbour office opens at 08:00")) && live.some((text) => text.includes("courier is Hermes")), `the sentences no note says are live, got ${JSON.stringify({ live, archived })}`);
			assert(live.filter((text) => text.includes("van insurance costs 410")).length === 1 && !archived.some((text) => /harbour office|courier is Hermes/.test(text)), `the double stands once, and nothing of the others is only in Archived notes, got ${JSON.stringify({ live, archived })}`);
			const save = conversions(made).find((each) => (each.changes ?? []).some((row) => row.what === "note" && row.id === id));
			assert(save, "a save of the update changed the old note");
			await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, save.saveId));
			assert(kit.notesOf(made.agentId).find((each) => each.id === id)?.text === before.text && !readArchive(made.agentId).some((each) => /harbour office|courier is Hermes/.test(each.text)), `Undo brings the old note back word for word, got ${kit.noteTexts(made.agentId)}`);
		} finally {
			reset();
		}
	});

	await row("control: sentences a change drops that are each an older value of a newer note of the same reply never come back live", async () => {
		try {
			const { live, archived } = await cutBack("Older values dropped", "The van insurance costs 390 euros a month. The parking fee is 60 euros a month. The lease ends in May.", [{ text: "The van insurance costs 410 euros a month.", line: "the van insurance costs 410 euros a month" }, { text: "The parking fee is 80 euros a month.", line: "the parking fee is 80 euros a month" }]);
			console.log(`  note  older values: archived ${JSON.stringify(archived)}`);
			assert(!live.some((text) => /390 euros|60 euros/.test(text)) && live.some((text) => text.includes("410 euros")) && live.some((text) => text.includes("80 euros")), `the newer values are live and the older are not, got ${JSON.stringify({ live, archived })}`);
		} finally {
			reset();
		}
	});

	// --- a to-do the move wrote, changed by a later line ----------------------------------------------------

	const DONE = "Done: the fire extinguisher inspection was done on 3 June by Redline Safety.";
	/**
	 * A room whose February summary parks a to-do the reply writes as `todo`, in a batch of its own; the June summary's
	 * reply changes that note to DONE on its line, and the question says nothing settled.
	 */
	const parkedChanged = (label: string, todo: string) => {
		const long = [`- ${[...LONG, ...LONG].join("; ")}.`];
		const made = room(label, [blockWith(1, ["- FACT the office is in Kiel.", ...long], ["- book the fire extinguisher inspection"], "2026-02-19"), blockWith(2, [`- FACT ${INSPECTED}.`, ...long], [], "2026-06-05")]);
		model.replyFor = (call) => {
			if (call.prompt.includes(SETTLED_TASK)) return verdictReply(call.prompt, []);
			if (!call.prompt.includes(SUMMARIES_TASK) || call.prompt.includes(SUMMARY_AGAIN_LINE)) return NO_OPS;
			const lines = chatLinesOf(call.prompt).map((line) => line.text);
			if (lines.some((text) => text.includes("book the fire extinguisher"))) return addsOn(call.prompt, [{ text: todo, line: "book the fire extinguisher inspection" }]);
			const id = indexedId(call.prompt, todo.slice(0, 30));
			return id ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id, text: DONE, sources: [settledBy(call.prompt, INSPECTED, "x")[0].source] }] })}\n\`\`\`` : NO_OPS;
		};
		return made;
	};
	const doneAndAside = (made: LearnRoom, todo: string) => {
		const live = kit.notesOf(made.agentId).map((each) => each.text);
		const archived = readArchive(made.agentId).map((each) => each.text);
		assert(live.filter((text) => /fire extinguisher/.test(text)).join("|") === `- ${DONE}`, `one live note says it is done, got ${JSON.stringify({ live, archived })}`);
		assert(archived.some((text) => text.includes(todo.replace(/\.$/, ""))), `the to-do's older words are in Archived notes, got ${JSON.stringify({ live, archived })}`);
	};

	for (const [shape, todo] of [
		["with a date", "Still to do (noted 2026-02-19): book the fire extinguisher inspection."],
		["with no value", "Still open: book the fire extinguisher inspection."],
	] as const) await row(`a to-do a summary parked, which a later batch's change says is done on a later line, keeps no older words live: they are in Archived notes, ${shape}, though the question settled nothing; Undo brings the summaries back and takes the rows away`, async () => {
		const made = parkedChanged(`Parked to-do changed ${shape}`, todo);
		try {
			await answered(made);
			assert(conversions(made).length >= 2 && waitingOf(made.agentId).length === 0, `two batches, got ${conversions(made).length} saves`);
			doneAndAside(made, todo);
			for (const save of [...conversions(made)].reverse()) await withRoomSaveLock(made.agentId, () => undoMemorySave(made.agentId, save.saveId));
			assert(waitingOf(made.agentId).length === 2 && !readArchive(made.agentId).some((each) => /fire extinguisher/.test(each.text)) && !kit.noteTexts(made.agentId).includes("fire extinguisher"), `Undo brings both summaries back and takes the rows away, got ${kit.noteTexts(made.agentId)} / ${JSON.stringify(readArchive(made.agentId).map((each) => each.text))}`);
		} finally {
			reset();
		}
	});

	/** A room with an old note `old` that a summary's reply changes to DONE; the question says nothing settled. */
	const oldChanged = (label: string, old: string) => {
		const made = room(label, [summary(1, [INSPECTED], "2026-11-02")]);
		const [id] = plantOld(made.agentId, [old]);
		model.replyFor = (call) => (call.prompt.includes(SETTLED_TASK) ? verdictReply(call.prompt, []) : call.prompt.includes(SUMMARIES_TASK) && !call.prompt.includes(SUMMARY_AGAIN_LINE) ? `\`\`\`json\n${JSON.stringify({ ops: [{ op: "change", id, text: DONE, sources: [settledBy(call.prompt, INSPECTED, "x")[0].source] }] })}\n\`\`\`` : NO_OPS);
		return made;
	};

	await row("control: an ordinary old note a summary's change says is done on a later line writes its cut sentence back live, as before", async () => {
		const made = oldChanged("Old note changed", "The fire extinguisher inspection is booked with Redline for 2026-05-20.");
		try {
			await answered(made);
			const live = kit.notesOf(made.agentId).map((each) => each.text);
			assert(live.some((text) => text === `- ${DONE}`) && live.some((text) => text.includes("booked with Redline for 2026-05-20")), `the change lands and the cut sentence is live beside it, got ${JSON.stringify({ live, archived: readArchive(made.agentId).map((each) => each.text) })}`);
		} finally {
			reset();
		}
	});

	// Last: registering the hooks makes this process a shared server for good.
	await row("on a shared server no call, and the search and the Memory tab are as they were", async () => {
		const made = room("Shared");
		const asDocuments = () => collectRoomDocuments(made.agentId).docs.filter((doc) => doc.meta?.kind === "summary").length;
		assert(asDocuments() === 2 && (await shownIn(made.agentId)).length === 2, "the desktop searches and shows both summaries");
		registerServerHooks({});
		assert((await answered(made)).length === 0 && waitingOf(made.agentId).length === 2, "no call, and the summaries stay");
		assert(asDocuments() === 0 && (await shownIn(made.agentId)).length === 0, "a shared server's search and Memory tab are as they were");
	});
} finally {
	model.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}

if (failures.length > 0) {
	console.error(`summaries-to-notes hard line smoke: ${failures.length} failed: ${failures.join("; ")}`);
	process.exit(1);
}
if (only && rowsRun === 0) {
	console.error(`summaries-to-notes hard line smoke: ONLY=${process.env.ONLY} names no row, so nothing was checked`);
	process.exit(1);
}
console.log(only ? `summaries-to-notes hard line smoke: PARTIAL, ${rowsRun} rows under ONLY ok; the whole smoke was not run` : "summaries-to-notes hard line smoke ok");
process.exit(0);
