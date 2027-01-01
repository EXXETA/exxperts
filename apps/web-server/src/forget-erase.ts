// Forget means gone: every stored copy of a forgotten conversation's words is
// erased, and what stays is content free.
//
// The erase runs after Forget's commit point (the conversation closed as
// forgotten) and is the same for a new Forget, a Forget a crash left half done
// and a conversation forgotten before this release; the sweep finds those.
// Every step tolerates a missing file, so an erase stopped half way finishes
// the next time. What stays: the closed thread record with its items emptied
// (ids, model and times; a late save from a client cannot recreate a closed
// record), the memento event, a scheduled run's run.json (its status line) and
// the room, task and due time that identify its occurrence, and files a task
// wrote into the room's shelf or the person's own folders.
//
// It works from the room folder alone, so the room's model code can call it
// without this module calling back.

import { forgetReceipts } from "./room-browser/browser-store.js";
import { forgetRoomJobsOf } from "./room-jobs/jobs-running.js";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";

import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { isValidBackgroundRunId, keepScheduledRunOccurrence } from "./background-runs.js";
import { scheduledPromptBackgroundThreadId } from "./persistent-room-background-execution.js";
import { cleanupDone, type ForgetCleanup, type ForgetWords, noteForgetNotice, readForgetCleanup, writeForgetCleanup } from "./forget-purge-store.js";
import { sentStartFile } from "./chat-start-store.js";
import { heldMessageFiles, readKnownHeld } from "./held-messages-store.js";
import { dropHeldRoomLines, heldRoomLinesFile } from "./held-room-lines.js";
// The held lists and the waiting line change only through the held-words module, as every other mover of a person's words does.
import { dropHeldMessages, dropLineEntries, eraseLinksForgetDeletes } from "./room-held-words.js";
import { LEFT_COPY, removeLeftCopies } from "./left-copies.js";
import { isSharedServer, type WaitingNotesNow } from "./server-hooks.js";
import { dropAskedQuestion, dropForgotInChat, dropKeptLanding, dropRunningTurn, keepAnswerNoteFor, readKeptLanding, readRunningTurn, turnPieceFiles, withdrawKeptWordsOf } from "./turn-pieces-store.js";
import { forgetReplyQuotes } from "./reply-quotes-store.js";
import { forgetRoomRuns } from "./room-ran.js";
import { marksFileOf, segmentsDir } from "./room-segments.js";

export { removeLeftCopies } from "./left-copies.js";

// The edition's waiting notes, as Forget's callers name them.
export type { WaitingNotesNow };

function readJson(file: string): any {
	try {
		return JSON.parse(fs.readFileSync(file, "utf-8"));
	} catch {
		return null;
	}
}

/** A JSON file's value; undefined when it is not there, and a throw when it is there and can't be read or parsed. */
function readJsonStrict(file: string): any {
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
		throw error;
	}
	const value = JSON.parse(raw);
	if (!value || typeof value !== "object") throw new Error(`${path.basename(file)} has no fields`);
	return value;
}

/** A folder's names; none when it is not there, and a throw when it is there and can't be read. */
function listStrict(dir: string): string[] {
	try {
		return fs.readdirSync(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw error;
	}
}

function list(dir: string): string[] {
	try {
		return fs.readdirSync(dir);
	} catch {
		return [];
	}
}

/**
 * Removes a file or folder; true when something was there. One that cannot go
 * now (on Windows, a file held open) never fails the Forget, which has landed:
 * the room is marked, and its sweep at the next start erases what was left.
 */
function remove(target: string): boolean {
	if (!fs.existsSync(target)) return false;
	try {
		fs.rmSync(target, { recursive: true, force: true });
	} catch (error) {
		heldBack += 1;
		console.error(`[forget] a forgotten file could not be deleted yet: ${(error as NodeJS.ErrnoException)?.code ?? "Error"}`);
	}
	return true;
}

/** Files a Forget could not delete yet, in this process; a room that held any back is swept again at the next start. */
let heldBack = 0;

function heldBackMark(roomDir: string): string {
	return path.join(roomDir, "runtime", "forget-held-back");
}

/** A path a record names, kept inside the room. */
export function inRoom(roomDir: string, relPath: unknown): string | null {
	if (typeof relPath !== "string" || !relPath) return null;
	const resolved = path.resolve(roomDir, relPath);
	return resolved.startsWith(path.resolve(roomDir) + path.sep) ? resolved : null;
}

/** Which task notes and scheduled runs belong to which conversation, read once however many conversations are erased. */
export interface ConversationStores {
	tasks: Map<string, Array<{ file: string; taskId: unknown }>>;
	runs: Map<string, string[]>;
}

/**
 * The conversation a run of this room belongs to, its record read leniently: one that can't be read or parsed counts
 * as none. It is the one its record names, a record with no room counting as this room's. A record that names none (the
 * run failed or was stopped in the conversation it made for itself, or its target was replaced as it waited again)
 * belongs to that own conversation, and only when the run is this room's by its record or, with no room there, by the
 * room its files' heads name: a conversation of any room may be saved under that id.
 */
function runConversationId(agentId: string, runDir: string): string | undefined {
	const runId = path.basename(runDir);
	const run = readJson(path.join(runDir, "run.json"));
	const roomId = run?.scope?.roomId;
	if (!run || (roomId && roomId !== agentId)) return undefined;
	if (typeof run.target?.threadId === "string") return run.target.threadId;
	const own = `sched_${runId}`;
	// Only an id the app gives a run, which its conversation's id holds unchanged.
	if (!isValidBackgroundRunId(runId) || scheduledPromptBackgroundThreadId(runId) !== own) return undefined;
	try {
		return roomId || lostRunInRoom(runDir, agentId) ? own : undefined;
	} catch {
		return undefined;
	}
}

/** Read leniently: a store folder or a status that can't be read counts as none. */
export function indexConversationStores(agentId: string, roomDir: string): ConversationStores {
	const stores: ConversationStores = { tasks: new Map(), runs: new Map() };
	const ledger = path.join(roomDir, "runtime", "task-ledger");
	for (const name of list(ledger)) {
		const row = name.endsWith(".json") ? readJson(path.join(ledger, name)) : null;
		if (typeof row?.conversationId === "string") stores.tasks.set(row.conversationId, [...(stores.tasks.get(row.conversationId) ?? []), { file: path.join(ledger, name), taskId: row.taskId }]);
	}
	const runs = productAppStatePath("background-runs", "runs");
	for (const runId of list(runs)) {
		const threadId = runConversationId(agentId, path.join(runs, runId));
		if (threadId !== undefined) stores.runs.set(threadId, [...(stores.runs.get(threadId) ?? []), path.join(runs, runId)]);
	}
	return stores;
}

/** Conversations this process erased: a turn or a job still running on one erases again when it ends. */
const ERASED = new Set<string>();

/**
 * Called when a turn or a job ends: what it wrote after its conversation was
 * forgotten goes too. Only while the record is gone or still the tombstone: a
 * deleted id a stale tab saved again is a live conversation.
 */
export function eraseAgainIfForgotten(agentId: string, roomDir: string, threadId: string): void {
	if (!ERASED.has(`${roomDir}\0${threadId}`)) return;
	if (fs.existsSync(path.join(roomDir, "runtime", "threads", `${threadId}.json`)) && !conversationForgotten(roomDir, threadId)) return;
	eraseConversationWords(agentId, roomDir, threadId);
}

/**
 * Erases one forgotten conversation's words. True when anything was erased,
 * so the sweep can count what it did.
 */
export function eraseConversationWords(agentId: string, roomDir: string, threadId: string, legacySessionFile?: string, stores = indexConversationStores(agentId, roomDir), kept: ReadonlySet<string> = new Set()): boolean {
	ERASED.add(`${roomDir}\0${threadId}`);
	forgetReceipts(agentId, threadId);
	forgetRoomRuns(agentId, threadId);
	forgetRoomJobsOf(agentId, threadId);
	const held = heldBack;
	try {
		return eraseWords(agentId, roomDir, threadId, legacySessionFile, stores, kept);
	} finally {
		if (heldBack > held) try { fs.writeFileSync(heldBackMark(roomDir), ""); } catch { /* the transcript check still finds a held transcript */ }
	}
}

function eraseWords(agentId: string, roomDir: string, threadId: string, legacySessionFile: string | undefined, stores: ConversationStores, kept: ReadonlySet<string>): boolean {
	const runtime = path.join(roomDir, "runtime");
	const threadFile = path.join(runtime, "threads", `${threadId}.json`);
	const thread = readJson(threadFile);
	let erased = false;
	const sessions = path.join(runtime, "pi-sessions");
	for (const file of [inRoom(roomDir, thread?.runtime?.sessionFileRelPath), inRoom(roomDir, thread?.runtime?.bootPromptSnapshotRelPath), legacySessionFile ? inRoom(roomDir, legacySessionFile) : null]) {
		// A file a conversation that is not forgotten names as its own stays, and so do its marks.
		if (!file || kept.has(file)) continue;
		erased = remove(file) || erased;
		erased = remove(marksFileOf(file)) || erased;
	}
	// Every file named after the conversation: its session files and start texts, a later release's closed segments'
	// and their marks included (room-segments.ts), and the leftovers of a write a crash cut short, which hold the same words.
	// A folder that can't be listed holds the segment folder back too, so the sweep comes back for both.
	let names: string[] = [];
	let unlisted = false;
	try {
		names = fs.readdirSync(sessions);
	} catch (error) {
		unlisted = (error as NodeJS.ErrnoException)?.code !== "ENOENT";
		if (unlisted) heldBack += 1;
	}
	for (const name of names) {
		const file = path.join(sessions, name);
		if (name.startsWith(`${threadId}.`) && !kept.has(file) && !kept.has(file.replace(/\.marks\.json$/, ""))) erased = remove(file) || erased;
	}
	const segments = segmentsDir(roomDir, threadId);
	if (segments && !unlisted) erased = remove(segments) || erased;
	for (const name of list(path.dirname(threadFile))) if (name.startsWith(`${threadId}.json.tmp-`)) erased = remove(path.join(path.dirname(threadFile), name)) || erased;
	erased = remove(path.join(runtime, "remember", threadId)) || erased;
	// A learn's journal, and a write of it a kill cut short: it holds the notes a learn took from this chat (memory-learn.ts).
	for (const name of list(path.join(runtime, "learn"))) if (name === `${threadId}.json` || name.startsWith(`${threadId}.json.`)) erased = remove(path.join(runtime, "learn", name)) || erased;
	erased = remove(path.join(runtime, "chat-calls", `${threadId}.json`)) || erased;
	erased = remove(sentStartFile(roomDir, threadId)) || erased;
	erased = remove(path.join(runtime, "workspace-policies", `${threadId}.json`)) || erased;
	erased = quotesForgotten(agentId, threadId) || erased;
	// A held copy here may link to its words in a conversation Forget leaves (Remember moved it here): erased there first.
	eraseLinksForgetDeletes(agentId, threadId);
	for (const file of heldMessageFiles(roomDir, threadId)) erased = remove(file) || erased;
	for (const file of turnPieceFiles(roomDir, threadId)) erased = remove(file) || erased;
	// The conversation's task notes and task folders.
	// The folder first: the note is how a rerun finds it, so a kill between the two leaves the note.
	for (const task of stores.tasks.get(threadId) ?? []) {
		if (typeof task.taskId === "string") erased = removeTaskFolder(task.taskId) || erased;
		erased = remove(task.file) || erased;
	}
	// A scheduled run keeps its status line and what identifies its occurrence, not its prompt and answer: with
	// neither, a run whose record is later lost would run its task again.
	for (const runDir of stores.runs.get(threadId) ?? []) {
		const { prompt, kept } = keepScheduledRunOccurrence(path.basename(runDir));
		if (!kept) {
			// Its record still names it; the sweep at the next start saves it again.
			heldBack += 1;
			console.error("[forget] a forgotten scheduled run's due time could not be saved yet");
		}
		for (const name of list(runDir)) if ((name === "input.md" && prompt === "erase") || name === "output.md" || name.startsWith(".artifact.")) erased = remove(path.join(runDir, name)) || erased;
	}
	erased = remove(productAppStatePath("stream-traces", agentId, `${threadId.replace(/[^\w.-]/g, "_")}.jsonl`)) || erased;
	if (thread && (thread.items?.length || thread.pendingHandoffs)) {
		const { pendingHandoffs: _handoffs, ...kept } = thread;
		try {
			writeFileAtomic(threadFile, `${JSON.stringify({ ...kept, items: [] }, null, 2)}\n`);
		} catch (error) {
			heldBack += 1;
			console.error(`[forget] a forgotten conversation's record could not be emptied yet: ${(error as NodeJS.ErrnoException)?.code ?? "Error"}`);
		}
		erased = true;
	}
	return erased;
}

/** What the conversation's messages replied to. A file that can't be written holds the Forget back, as any other. */
function quotesForgotten(agentId: string, threadId: string): boolean {
	try {
		return forgetReplyQuotes(agentId, threadId);
	} catch {
		heldBack += 1;
		return true;
	}
}

/** What Forget on a message took from one conversation: its screen items, its session entries and the tasks they started, by id. */
export interface EntryCopies { itemIds: readonly string[]; entryIds: readonly string[]; taskIds: readonly string[] }

/** A scheduled run's id in the screen items it lands (persistent-room-background-execution.ts names them after the run). */
const RUN_ITEM = /^(?:scheduled-(?:user|assistant|failure)-|sched_)(.+?)(?:-(?:a\d+|t\d+|p\d+|partial|failure|declined-\d+))?$/;

/**
 * The copies kept beside the entries Forget on a message took from one conversation, each step safe to run twice:
 * held copies of those messages, the turn pieces that hold their words, what a crash left of a write to the
 * conversation's record and held lists, the stream trace (it can't tell turns apart, so all of it), a scheduled run's
 * input and output (it keeps what identifies its occurrence), and the tasks they started, their folders and notes, with what a kill left of them. Files a task wrote to the shelf stay. A file
 * that can't be deleted throws, after the rest went, and a held list that can't be read throws first: either way the
 * Forget stays pending and runs again.
 */
export function eraseEntryCopies(agentId: string, roomDir: string, conversationId: string, taken: EntryCopies): void {
	let failed = 0;
	// The record of what ran can't tell answers apart, so the conversation's goes whole, as its stream trace does.
	forgetRoomRuns(agentId, conversationId);
	const remove = (target: string) => {
		try {
			fs.rmSync(target, { recursive: true, force: true });
		} catch {
			failed += 1;
		}
	};
	const items = new Set(taken.itemIds);
	const entries = new Set(taken.entryIds);
	// A held list that can't be read may hold these words: unknown, so the delete stays pending.
	const held = readKnownHeld(agentId, conversationId).filter((message) => (message.from && (items.has(message.from) || items.has(`out-${message.from}`))) || message.record?.some((link) => link.conversation === conversationId && entries.has(link.stepBack)));
	if (held.length) dropHeldMessages(agentId, conversationId, held.map((message) => message.id));
	// A folder that can't be listed is unknown, never empty: strict, so the Forget stays pending.
	const pieces = turnPieceFiles(roomDir, conversationId, true);
	// A piece that is there but can't be read is one the app no longer reads either: it may hold these words, so it goes.
	const there = (piece: string) => pieces.some((file) => path.basename(file) === `${conversationId}.${piece}.json`);
	const running = readRunningTurn(agentId, conversationId);
	if (running ? items.has(running.key) || [...running.own, ...(running.finished ?? [])].some((item) => items.has(String(item.id))) : there("running")) dropRunningTurn(agentId, conversationId);
	const landing = readKeptLanding(agentId, conversationId);
	if (landing ? items.has(landing.key) || landing.own.some((item) => items.has(String(item.id))) : there("kept")) dropKeptLanding(agentId, conversationId);
	// What the person saw of a stopped answer, for the next message: it may be one of these replies.
	if (items.size) keepAnswerNoteFor(agentId, conversationId, undefined);
	// Nor a question that names what one of these messages asked for, or the notes one of them had deleted.
	if (items.size) dropAskedQuestion(agentId, conversationId);
	if (items.size) dropForgotInChat(agentId, conversationId);
	for (const file of pieces.filter((file) => file.includes(".json.tmp-"))) remove(file);
	for (const file of heldMessageFiles(roomDir, conversationId, true).filter((file) => file.endsWith(".tmp"))) remove(file);
	const threads = path.join(roomDir, "runtime", "threads");
	for (const name of listStrict(threads)) if (name.startsWith(`${conversationId}.json.tmp-`)) remove(path.join(threads, name));
	// A close or a rewrite killed before its rename leaves a whole copy of a part or a session file, hidden or not.
	const segments = segmentsDir(roomDir, conversationId);
	if (segments) for (const name of listStrict(segments)) if (name.includes(".tmp-")) remove(path.join(segments, name));
	const sessions = path.join(roomDir, "runtime", "pi-sessions");
	for (const name of listStrict(sessions)) if (name.replace(/^\./, "").startsWith(`${conversationId}.`) && name.includes(".tmp-")) remove(path.join(sessions, name));
	remove(productAppStatePath("stream-traces", agentId, `${conversationId.replace(/[^\w.-]/g, "_")}.jsonl`));
	// A run's id as its items carry it: a key keeps letters, digits and underscores only.
	const asKey = (id: string) => id.replace(/[^A-Za-z0-9_]/g, "_");
	const runs = new Set([...items].map((id) => RUN_ITEM.exec(id)?.[1]).filter((id): id is string => !!id).map(asKey));
	if (runs.size) {
		const runsDir = productAppStatePath("background-runs", "runs");
		for (const runId of listStrict(runsDir)) {
			if (!runs.has(asKey(runId))) continue;
			// One of these runs whose status can't be read, or names no conversation, may be this conversation's: unknown, so
			// the delete stays pending. A run in a conversation of its own that failed names only its target's kind.
			const run = readJsonStrict(path.join(runsDir, runId, "run.json"));
			if (run === undefined) {
				// A lost record: its id is random and these entries name it, so the room its files' heads name decides.
				if (!lostRunInRoom(path.join(runsDir, runId), agentId)) continue;
			} else {
				const threadId = typeof run.target?.threadId === "string" ? run.target.threadId : run.target?.kind === "fresh-thread" ? scheduledPromptBackgroundThreadId(runId) : undefined;
				if (threadId === undefined) throw new Error("a scheduled run's status names no conversation");
				if (threadId !== conversationId || (run.scope?.roomId && run.scope.roomId !== agentId)) continue;
			}
			// What identifies its occurrence stays, as a whole-conversation Forget keeps it: a run whose record is later lost
			// would otherwise run its task again. Not saved yet, the delete stays pending and saves it next time.
			const { prompt, kept } = keepScheduledRunOccurrence(runId);
			if (!kept) failed += 1;
			for (const name of listStrict(path.join(runsDir, runId))) if ((name === "input.md" && prompt === "erase") || name === "output.md" || name.startsWith(".artifact.")) remove(path.join(runsDir, runId, name));
		}
	}
	// A task's folder, then its note and the copy a kill left before its rename: the note is how a rerun finds the folder.
	const tasks = taken.taskIds.filter((taskId) => /^[\w-]{1,80}$/.test(taskId));
	for (const taskId of tasks) remove(productAppStatePath("artifacts", "tasks", taskId));
	const ledger = path.join(roomDir, "runtime", "task-ledger");
	if (tasks.length) for (const name of listStrict(ledger)) if (tasks.some((taskId) => name === `${taskId}.json` || name.startsWith(`${taskId}.json.tmp-`))) remove(path.join(ledger, name));
	if (failed) throw new Error(`${failed} forgotten ${failed === 1 ? "copy" : "copies"} could not be deleted yet`);
}

/**
 * Whether a scheduled run whose record is lost is this room's: the head of each file holding its words names its room
 * (scheduled-prompt-background-artifacts.ts writes it, and damagedRunHead reads it). A run with no such file has nothing
 * to erase. One whose files name no room, or can't be read, is unknown: it throws, so the delete stays pending.
 */
function lostRunInRoom(runDir: string, roomId: string): boolean {
	const named = listStrict(runDir)
		.filter((name) => name === "input.md" || name === "output.md" || name.startsWith(".artifact."))
		.map((name) => roomInHead(fs.readFileSync(path.join(runDir, name), "utf-8")));
	if (!named.length) return false;
	const rooms = named.filter((room): room is string => room !== null);
	if (!rooms.length) throw new Error("a scheduled run with a lost record names no room");
	return rooms.every((room) => room === roomId);
}

// The room a run's file names in its head, in the one form inputArtifactMarkdown and outputArtifactMarkdown write:
// a `roomId: ` line holding a JSON string. Read without a YAML parser, so the delete's save stays synchronous to the end.
function roomInHead(text: string): string | null {
	const end = text.startsWith("---\n") ? text.indexOf("\n---\n", 3) : -1;
	const line = end < 0 ? undefined : text.slice(4, end).split("\n").find((each) => each.startsWith("roomId: "));
	try {
		const room = line === undefined ? null : JSON.parse(line.slice("roomId: ".length));
		return typeof room === "string" && room ? room : null;
	} catch {
		return null;
	}
}

/**
 * The tasks whose notes go with a delete of a conversation's entries: each one the entries started (`started`, read from
 * their structure, never from a message that only names it), and whose note is this conversation's, or is torn, or is
 * gone with only a kill's copy left: such a note may hold the words, and the app reads it as none. A note the file
 * system won't hand over may be another conversation's, whole: its owner is unknown, so it throws, and so does a ledger
 * that can't be listed.
 */
export function tasksStartedIn(roomDir: string, conversationId: string, started: ReadonlySet<string>): string[] {
	if (!started.size) return [];
	const ledger = path.join(roomDir, "runtime", "task-ledger");
	const named = [...new Set(listStrict(ledger).flatMap((name) => /^([\w-]{1,80})\.json(?:\.tmp-.*)?$/.exec(name)?.[1] ?? []))];
	return named.filter((taskId) => {
		if (!started.has(taskId)) return false;
		let raw: string;
		try {
			raw = fs.readFileSync(path.join(ledger, `${taskId}.json`), "utf-8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return true;
			throw error;
		}
		let row: any;
		try {
			row = JSON.parse(raw);
		} catch {
			return true;
		}
		return typeof row?.conversationId !== "string" || row.conversationId === conversationId;
	});
}

function removeTaskFolder(taskId: string): boolean {
	return /^[\w-]{1,80}$/.test(taskId) && remove(productAppStatePath("artifacts", "tasks", taskId));
}

/** True when the conversation was forgotten: what a task started from it hands back is thrown away. */
export function conversationForgotten(roomDir: string, threadId: string): boolean {
	const thread = readJson(path.join(roomDir, "runtime", "threads", `${threadId}.json`));
	return thread?.state === "closed" && thread.closedReason === "memento";
}


/**
 * Erases what a Forget on a shared server cleared besides its conversation, as far as it can now, and keeps on the
 * cleanup list (forget-purge-store.ts) only what it could not: the people to tell; the held lists, waiting lines and kept landings of
 * the conversations it names, and the messages it names by id in a conversation that keeps the rest (eraseWordsIn),
 * never in the room's conversation now (`keep`); the notes and proposals it names, in the held
 * lines, in closed conversations' records and, given `waiting`, where they wait for a running answer. Safe to run
 * twice, and it never throws: what failed stays listed for the next run (a host start, the sweep), and the readers
 * leave out what the list names meanwhile.
 */
export function eraseForgetCleanup(roomDir: string, keep: string | null, waiting?: WaitingNotesNow): void {
	const listed = readForgetCleanup(roomDir);
	if (!listed || cleanupDone(listed)) return;
	const left: ForgetCleanup = { conversations: [], words: [], lines: [], tell: [] };
	for (const told of listed.tell) {
		try {
			noteForgetNotice(roomDir, told);
		} catch {
			left.tell.push(told);
		}
	}
	for (const id of listed.conversations) {
		// The room is in it again: what it holds now is the room's, not the Forget's.
		if (id === keep) continue;
		const held = heldBack;
		try {
			eraseLinksForgetDeletes(path.basename(roomDir), id);
			// With the words a failed message's landing still offers back there (a turn piece), which wordsForgetClears names too.
			for (const file of [...heldMessageFiles(roomDir, id, true), ...turnPieceFiles(roomDir, id, true).filter((file) => path.basename(file).startsWith(`${id}.kept.json`))]) remove(file);
		} catch {
			heldBack += 1;
		}
		if (heldBack > held) left.conversations.push(id);
	}
	for (const words of listed.words) {
		if (words.conversation === keep) continue;
		const held = heldBack;
		try {
			eraseWordsIn(roomDir, words);
		} catch {
			heldBack += 1;
		}
		if (heldBack > held) left.words.push(words);
	}
	if (listed.lines.length && !eraseLines(roomDir, listed.lines, keep, waiting)) left.lines.push(...listed.lines);
	try {
		writeForgetCleanup(roomDir, left);
	} catch (error) {
		console.error(`[forget] the room's forget cleanup list could not be written yet: ${(error as NodeJS.ErrnoException)?.code ?? "Error"}`);
	}
}

/**
 * The messages a Forget names by id in a conversation that keeps the words of people who may not use the room (removed
 * or switched off): out of its held list, its waiting line and its kept landing's offer, through the store calls their
 * other writers use, and every copy a cut left of those files, which no reader opens. Throws when a file can't be read or
 * written, a kept landing that can't be read included: its ids stay listed for the next run.
 */
function eraseWordsIn(roomDir: string, words: ForgetWords): void {
	// The stores find the room by its id under the rooms' folder, where every room folder a Forget is given lies.
	const agentId = path.basename(roomDir);
	const { conversation } = words;
	eraseLinksForgetDeletes(agentId, conversation, words);
	dropHeldMessages(agentId, conversation, words.held);
	dropLineEntries(agentId, conversation, words.line);
	if (words.offered.length) {
		if (!readKeptLanding(agentId, conversation) && turnPieceFiles(roomDir, conversation, true).some((file) => path.basename(file) === `${conversation}.kept.json`)) throw new Error("a kept landing could not be read");
		withdrawKeptWordsOf(agentId, conversation, (item) => words.offered.includes(String(item.id)));
	}
	const copies = [...heldMessageFiles(roomDir, conversation, true).filter((file) => path.basename(file) !== `${conversation}.json`), ...turnPieceFiles(roomDir, conversation, true).filter((file) => path.basename(file).startsWith(`${conversation}.kept.json.`))];
	for (const file of copies) remove(file);
}

/** removeLeftCopies for every file of this folder whose name ends with `ending` that a killed write left a copy of. */
export function removeLeftCopiesIn(dir: string, ending: string): boolean {
	let done = true;
	for (const base of new Set(list(dir).map((name) => LEFT_COPY.exec(name)?.[1]).filter((name): name is string => !!name && name.endsWith(ending)))) if (!removeLeftCopies(path.join(dir, base))) done = false;
	return done;
}

/**
 * The copies a killed write left of the files that keep notes and proposals: the held lines, every conversation record
 * (a copy is never read back) and the waiting notes. A Forget takes them whatever it clears; true when all went.
 */
export function eraseLeftCopies(roomDir: string, waiting: WaitingNotesNow | undefined): boolean {
	let done = removeLeftCopies(heldRoomLinesFile(path.join(roomDir, "runtime")));
	const threads = path.join(roomDir, "runtime", "threads");
	for (const record of new Set(list(threads).map((name) => LEFT_COPY.exec(name)?.[1]).filter((base): base is string => !!base))) if (!removeLeftCopies(path.join(threads, record))) done = false;
	try {
		waiting?.drop([]);
	} catch {
		done = false;
	}
	return done;
}

/** The notes and proposals of these ids out of every place that keeps them; true when all went. */
function eraseLines(roomDir: string, ids: readonly string[], keep: string | null, waiting: WaitingNotesNow | undefined): boolean {
	let done = eraseLeftCopies(roomDir, waiting);
	try {
		if (!dropHeldRoomLines(path.join(roomDir, "runtime"), ids)) done = false;
	} catch {
		done = false;
	}
	// A conversation Remember closed keeps its copy of a line it carried on.
	// A record that is there and can't be read may hold a copy: its ids stay listed, for the next run.
	const threads = path.join(roomDir, "runtime", "threads");
	let names: string[] = [];
	try {
		names = fs.readdirSync(threads);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") done = false;
	}
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		const file = path.join(threads, name);
		let thread: any;
		try {
			thread = JSON.parse(fs.readFileSync(file, "utf-8"));
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") done = false;
			continue;
		}
		if (thread?.state !== "closed" || thread.threadId === keep || !Array.isArray(thread.items)) continue;
		const items = thread.items.filter((item: { id?: unknown }) => !ids.includes(String(item?.id ?? "")));
		if (items.length === thread.items.length) continue;
		try {
			writeFileAtomic(file, `${JSON.stringify({ ...thread, items }, null, 2)}\n`);
		} catch {
			done = false;
		}
	}
	if (!waiting) return false;
	try {
		waiting.drop(ids);
	} catch {
		done = false;
	}
	return done;
}

const SWEPT = new Set<string>();

/**
 * Erases every conversation this room forgot, once per room per process: the
 * ones forgotten before this release, and any a late write brought back. It
 * never touches the active conversation or a transcript another conversation owns. A
 * room swept before, with no Forget since and nothing back, is skipped.
 */
export function sweepForgotten(agentId: string, roomDir: string): void {
	// A request may name a room whose folder is not there: nothing to sweep, and it is swept once it is made.
	if (SWEPT.has(roomDir) || !fs.existsSync(roomDir)) return;
	SWEPT.add(roomDir);
	const runtime = path.join(roomDir, "runtime");
	const stamp = path.join(runtime, "forget-sweep.json");
	try {
		const active = readJson(path.join(runtime, "state.json"))?.activeThreadId;
		// What a Forget on a shared server could not erase yet goes now, but where notes wait for an answer (a host start).
		if (isSharedServer()) eraseForgetCleanup(roomDir, typeof active === "string" ? active : null);
		// A transcript a Remember names, and the conversation it belongs to: Forget
		// deletes a forgotten conversation's own transcript, as the direct erase
		// does, never one that belongs to another conversation.
		const remembered = new Map<string, string>();
		for (const name of list(path.join(roomDir, "events", "checkpoint"))) {
			const boundary = readJson(path.join(roomDir, "events", "checkpoint", name))?.runtimeBoundary;
			if (typeof boundary?.oldSessionFileRelPath === "string") remembered.set(boundary.oldSessionFileRelPath, typeof boundary.closedThreadId === "string" ? boundary.closedThreadId : "");
		}
		const anothers = (threadId: unknown, transcript: unknown) => typeof transcript === "string" && remembered.has(transcript) && remembered.get(transcript) !== threadId;
		// Swept before, with no Forget since, no forgotten transcript back on
		// disk and nothing held back: nothing to do, and the conversations (the
		// heavy files) are not read again. Only the small event files are. Only a
		// record from before 0.14.3 names its transcript: a newer one names no
		// path, and a file a Forget could not delete marks the room instead.
		const stampedAt = fs.existsSync(stamp) ? fs.statSync(stamp).mtimeMs : null;
		if (stampedAt !== null) {
			const events = list(path.join(roomDir, "events", "memento")).map((name) => path.join(roomDir, "events", "memento", name));
			const since = events.some((file) => fs.statSync(file).mtimeMs > stampedAt);
			const back = events.some((file) => {
				const boundary = readJson(file)?.runtimeBoundary;
				const transcript = boundary?.oldSessionFileRelPath;
				// A later release's segments of a conversation forgotten by a release that did not know them.
				const segments = typeof boundary?.closedThreadId === "string" && boundary.closedThreadId !== active ? segmentsDir(roomDir, boundary.closedThreadId) : null;
				if (segments && fs.existsSync(segments)) return true;
				return typeof transcript === "string" && !anothers(boundary?.closedThreadId, transcript) && boundary?.closedThreadId !== active && fs.existsSync(path.join(roomDir, transcript));
			});
			if (!since && !back && !fs.existsSync(heldBackMark(roomDir))) return;
		}
		const held = heldBack;
		const forgotten = new Map<string, string | undefined>();
		const kept = new Set<string>();
		for (const name of list(path.join(runtime, "threads"))) {
			const thread = name.endsWith(".json") ? readJson(path.join(runtime, "threads", name)) : null;
			if (typeof thread?.threadId !== "string") continue;
			if (thread.state === "closed" && thread.closedReason === "memento") forgotten.set(thread.threadId, undefined);
			else for (const own of [thread.runtime?.sessionFileRelPath, thread.runtime?.bootPromptSnapshotRelPath].map((rel) => inRoom(roomDir, rel))) if (own) kept.add(own);
		}
		for (const name of list(path.join(roomDir, "events", "memento"))) {
			const boundary = readJson(path.join(roomDir, "events", "memento", name))?.runtimeBoundary;
			if (typeof boundary?.closedThreadId === "string") forgotten.set(boundary.closedThreadId, boundary.oldSessionFileRelPath);
		}
		let count = 0;
		let stores: ConversationStores | undefined;
		for (const [threadId, legacy] of forgotten) {
			if (threadId === active || anothers(threadId, legacy)) continue;
			stores ??= indexConversationStores(agentId, roomDir);
			if (eraseConversationWords(agentId, roomDir, threadId, legacy, stores, kept)) count += 1;
		}
		if (heldBack === held) fs.rmSync(heldBackMark(roomDir), { force: true });
		if (!fs.existsSync(stamp)) {
			fs.writeFileSync(stamp, `${JSON.stringify({ version: 1, at: new Date().toISOString(), erased: count })}\n`, { mode: 0o600 });
			if (count > 0) console.log(`[forget] Deleted ${count === 1 ? "1 conversation" : `${count} conversations`} forgotten before this update.`);
		} else {
			// The stamp keeps what the first sweep found; its time says when the room was last swept.
			const now = new Date();
			fs.utimesSync(stamp, now, now);
		}
	} catch (error) {
		// A sweep that fails tries again on the next start; the room stays usable.
		SWEPT.delete(roomDir);
		console.error(`[forget] the sweep of a room could not finish: ${(error as Error)?.name ?? "Error"}`);
	}
}

/** Test seam: a smoke restarts the server by forgetting which rooms were swept. */
export function resetForgetSweepForTests(): void {
	SWEPT.clear();
}
