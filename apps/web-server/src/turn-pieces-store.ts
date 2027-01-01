// The small pieces of a conversation's turns that the next request needs and a
// restart must not lose, one file per piece and conversation in the room's
// folder: runtime/turn-pieces/<conversation>.<piece>.json. Each piece has one
// writer, and none is copied into memory, so the file is all there is:
//
// - running: the keyed turn running now and its question (persistent-agent-turns.ts);
//   a file left by a process that is gone is a turn a kill ended, told at the
//   room's settle. On a shared server every turn writes it as it begins, an
//   unkeyed one with its id and start alone, which the settle just removes;
// - items: the latest-turn marker, the recent turns' keys and the ids removed
//   on purpose lately (persistent-agent-turns.ts);
// - taken: the messages the last turn took or gave back (room-socket.ts);
// - transfers: on a shared server, the transfers a message carried, by their
//   block's hash, so a page that names one again never queues it twice
//   (persistent-agent-threads.ts);
// - note: what the person saw of an answer their Stop or cut ended, for the
//   next message (room-socket.ts);
// - kept: the landing of a message the room offered back, waiting for the
//   page to say it kept the message above (room-socket.ts). On a shared
//   server, when a sender's unsent words in the room are deleted
//   (room-held-words.ts deleteWordsOf), their items keep only their ids and the
//   landing is withdrawn when it offered their message (withdrawKeptWordsOf);
//   the offer then ends without holding anything.
//
// - asked: the question the running answer waits with, for the person who opens
//   exxperts after it closed on that question (stopped-question.ts);
// - forgot: the notes the running answer deleted from memory at the person's ask, which its step's result holds for
//   their Undo: an answer a kill ended has none (killed-turn-line.ts);
// - deleted: the ids of the screen items a delete of messages took out, every one,
//   for as long as the conversation is kept: no save or landing brings one
//   back, however old the window that sends it (forget-messages.ts).
// - stretches: each delete of everything since a time that finished, by its time and
//   the newest message its question counted, so the same request sent again after a
//   lost answer is told from one whose message another window deleted.
//
// Each write goes whole through the runtime's writeFileAtomic, so a kill
// leaves the last whole file and at most a temporary one beside it, which no
// reader opens; deleteWordsOf removes one that names a person whose words go. A file that is missing, torn or of another shape reads as no
// piece, but for `deleted` and `stretches`, which a delete keeps for good: only a missing one reads as none, and a torn
// or other-shaped one throws (readKeptPiece). The running turn, the note, the question, the deleted notes and the kept
// landing hold the conversation's words, so
// Forget and a conversation's delete erase every piece (`turnPieceFiles`).

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import type { AnswerNote } from "./cut-answer-note.js";
import { DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, persistentAgentRootPath } from "./persistent-room-workspace-policy.js";
import { onlyLooking, savedJsonOrThrow } from "./saved-text.js";
import { type MessageAuthor, readMessageAuthor, readTurnKey, type ThreadItem } from "./thread-items-by-id.js";

type TurnPiece = "running" | "items" | "taken" | "transfers" | "note" | "kept" | "asked" | "forgot" | "deleted" | "stretches";

const TURN_PIECES_DIR = "turn-pieces";
const SCHEMA_VERSION = 1;

function turnPiecePath(agentId: string, conversationId: string, piece: TurnPiece): string | null {
	// A conversation id names a file: anything that could leave the folder is no conversation.
	if (!/^[A-Za-z0-9_-]{1,128}$/.test(conversationId)) return null;
	return path.join(persistentAgentRootPath(agentId, DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT), "runtime", TURN_PIECES_DIR, `${conversationId}.${piece}.json`);
}

/** The piece's value as written, or null: no file, a torn one, or another shape. Each piece's reader below takes its fields leniently. */
const readTurnPiece = (agentId: string, conversationId: string, piece: TurnPiece): unknown => onlyLooking(() => turnPieceOrThrow(agentId, conversationId, piece), null);
/** The same, but it throws where the file is there and the disk doesn't give it just now: for who removes it afterwards. */
function turnPieceOrThrow(agentId: string, conversationId: string, piece: TurnPiece): unknown {
	const file = turnPiecePath(agentId, conversationId, piece);
	if (!file) return null;
	const parsed = savedJsonOrThrow(file) as { schemaVersion?: unknown; value?: unknown } | null;
	return parsed?.schemaVersion === SCHEMA_VERSION && parsed.value !== undefined ? parsed.value : null;
}

function writeTurnPiece(agentId: string, conversationId: string, piece: TurnPiece, value: unknown): void {
	const file = turnPiecePath(agentId, conversationId, piece);
	if (!file) return;
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, JSON.stringify({ schemaVersion: SCHEMA_VERSION, value }));
}

function dropTurnPiece(agentId: string, conversationId: string, piece: TurnPiece): void {
	const file = turnPiecePath(agentId, conversationId, piece);
	if (file) fs.rmSync(file, { force: true });
}

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isText) : []);
/** A landing's items: each an object with an id. */
const ownItems = (value: unknown): ThreadItem[] => (Array.isArray(value) ? value.filter((item): item is ThreadItem => !!item && typeof item === "object" && !Array.isArray(item) && isText((item as ThreadItem).id)) : []);

// --- running ---------------------------------------------------------------

/**
 * A keyed turn that began and has not finished, with what its landing puts first and where (thread-items-by-id.ts
 * `landTurnItems`): its question as the bubble showed it, which the page may not have saved yet, and on a shared server
 * each message it took (`steered`), with who sent it. `untaken`: on a shared server, the messages sent into it that it has
 * not taken yet, with who sent each, which a kill hands back to their senders as held (killed-turn-line.ts). Never part of
 * what the turn lands or what a page is served. `finished`: every item the turn lands, once its answer has ended whole and
 * while the runtime's work after it (a shortening asks a model) still keeps it from landing; a kill lands these.
 */
export interface RunningTurn { turnId: string; key: string; startedAt: number; continued: boolean; startAnchorId?: string; own: ThreadItem[]; finished?: ThreadItem[]; untaken?: UntakenMessage[] }
/** `memoryOff`: sent with Memory off; an entry written before the mark was kept reads as off, since nothing shows it was not. */
export interface UntakenMessage { id: string; text: string; author: MessageAuthor; memoryOff: boolean }
/** A sender's own message a record names, sent again now under its id as a turn's message (a Try again). */
export interface ResentMessage { conversationId: string; id: string; author: MessageAuthor }
/** Whether this message in this conversation's record is the one being sent again. */
export const isResent = (conversationId: string, message: UntakenMessage, resent: ResentMessage | undefined): boolean =>
	!!resent && resent.conversationId === conversationId && message.id === resent.id && message.author.person === resent.author.person && message.author.space === resent.author.space;

const untakenOf = (value: unknown): UntakenMessage[] => (Array.isArray(value) ? value.flatMap((raw): UntakenMessage[] => {
	const one = raw as Partial<UntakenMessage> | null;
	const author = readMessageAuthor(one?.author);
	return one && isText(one.id) && isText(one.text) && author ? [{ id: one.id, text: one.text, author, memoryOff: one.memoryOff !== false }] : [];
}) : []);

export const readRunningTurn = (agentId: string, conversationId: string): RunningTurn | null => onlyLooking(() => runningTurnOrThrow(agentId, conversationId), null);
/** For who removes it afterwards: throws where the disk doesn't give it just now. */
export function runningTurnOrThrow(agentId: string, conversationId: string): RunningTurn | null {
	const raw = turnPieceOrThrow(agentId, conversationId, "running") as Partial<RunningTurn> | null;
	const key = readTurnKey(raw?.key);
	if (!raw || !isText(raw.turnId) || !key || typeof raw.startedAt !== "number") return null;
	const untaken = untakenOf(raw.untaken);
	const finished = ownItems(raw.finished);
	return { turnId: raw.turnId, key, startedAt: raw.startedAt, continued: raw.continued === true, ...(isText(raw.startAnchorId) ? { startAnchorId: raw.startAnchorId } : {}), own: ownItems(raw.own), ...(finished.length ? { finished } : {}), ...(untaken.length ? { untaken } : {}) };
}

/** The conversations of a room with a running-turn file: one folder read, none when the folder is missing. */
export function runningTurnConversations(roomDir: string): string[] {
	let names: string[] = [];
	try { names = fs.readdirSync(path.join(roomDir, "runtime", TURN_PIECES_DIR)); } catch { return []; }
	return names.filter((name) => name.endsWith(".running.json")).map((name) => name.slice(0, -".running.json".length));
}

/** The names in a room's turn-pieces folder: none when it is missing; a folder that is there and can't be listed throws. */
function pieceNames(roomDir: string): string[] {
	try {
		return fs.readdirSync(path.join(roomDir, "runtime", TURN_PIECES_DIR));
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw new Error("the room's kept messages could not be listed", { cause: error });
	}
}

/** The conversations of a room with a kept landing, or a temporary copy of one a cut left. A folder that can't be listed throws. */
export function keptLandingConversations(roomDir: string): string[] {
	return [...new Set(pieceNames(roomDir).map((name) => KEPT_NAME.exec(name)?.[1]).filter((id): id is string => !!id))];
}

export const writeRunningTurn = (agentId: string, conversationId: string, turn: RunningTurn): void => writeTurnPiece(agentId, conversationId, "running", turn);

/**
 * Takes a person's untaken messages out of a running-turn record a kill left, which no settle could hold yet: the
 * caller makes sure no turn of this process runs in the conversation. A record that is there and can't be read throws.
 * Whether any went.
 */
export function withdrawUntakenOf(agentId: string, conversationId: string, theirs: (message: UntakenMessage) => boolean): boolean {
	const running = readRunningTurn(agentId, conversationId);
	if (!running) {
		const file = turnPiecePath(agentId, conversationId, "running");
		if (file && fs.existsSync(file) && readTurnPiece(agentId, conversationId, "running") === null) throw new Error("a running-turn record could not be read");
		return false;
	}
	if (!running.untaken?.some(theirs)) return false;
	const untaken = running.untaken.filter((message) => !theirs(message));
	const { untaken: _gone, ...rest } = running;
	writeRunningTurn(agentId, conversationId, { ...rest, ...(untaken.length ? { untaken } : {}) });
	return true;
}
/** A turn that runs, before it says whether it has a key: readRunningTurn reads it as none. */
export const writeRunningMark = (agentId: string, conversationId: string, mark: { turnId: string; startedAt: number }): void => writeTurnPiece(agentId, conversationId, "running", mark);
export const dropRunningTurn = (agentId: string, conversationId: string): void => dropTurnPiece(agentId, conversationId, "running");

// --- items -----------------------------------------------------------------

/** Who started a keyed turn on a shared server: the person whose message or Try again began it, or nobody (a schedule's). */
export interface TurnAsker { key: string; by: MessageAuthor | null }

/**
 * What a conversation's keyed turns leave for later requests (thread-items-by-id.ts): the latest-turn marker, the keys of
 * recent turns in start order, the ids removed on purpose lately, the not-sent messages sent on lately (`sentOn`) and,
 * on a shared server, who started each recent turn (`askers`), whose that turn's failure line is.
 */
export interface TurnItemsMemory { marker?: string; keys: string[]; removed: string[]; sentOn: string[]; askers: TurnAsker[] }

const readAskers = (value: unknown): TurnAsker[] => (Array.isArray(value) ? value : []).flatMap((raw): TurnAsker[] => {
	const one = raw as { key?: unknown; by?: unknown } | null;
	if (!isText(one?.key)) return [];
	const by = readMessageAuthor(one.by);
	return by ? [{ key: one.key, by }] : one.by === null ? [{ key: one.key, by: null }] : [];
});

export function readTurnItemsMemory(agentId: string, conversationId: string): TurnItemsMemory {
	const raw = readTurnPiece(agentId, conversationId, "items") as Partial<TurnItemsMemory> | null;
	return { ...(isText(raw?.marker) ? { marker: raw.marker } : {}), keys: texts(raw?.keys), removed: texts(raw?.removed), sentOn: texts(raw?.sentOn), askers: readAskers(raw?.askers) };
}

export const writeTurnItemsMemory = (agentId: string, conversationId: string, memory: TurnItemsMemory): void => writeTurnPiece(agentId, conversationId, "items", memory);

// --- deleted ----------------------------------------------------------------

/**
 * A piece a delete of messages keeps for good. Undefined only where there is none: one that can't be read or is torn
 * throws, so nothing goes on without it.
 */
function readKeptPiece<T>(agentId: string, conversationId: string, piece: "deleted" | "stretches", fits: (value: unknown) => value is T, unreadableMessage: string): T | undefined {
	const file = turnPiecePath(agentId, conversationId, piece);
	if (!file) return undefined;
	const unreadable = new Error(unreadableMessage);
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
		throw unreadable;
	}
	let parsed: { schemaVersion?: unknown; value?: unknown } | null;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw unreadable;
	}
	if (parsed?.schemaVersion !== SCHEMA_VERSION || !fits(parsed.value)) throw unreadable;
	return parsed.value;
}

/** The screen items a delete of messages took out of the conversation. Ids only, never capped; no save brings one back. */
export function readDeletedItemIds(agentId: string, conversationId: string): Set<string> {
	return new Set(readKeptPiece(agentId, conversationId, "deleted", (value): value is string[] => Array.isArray(value) && value.every(isText), "the list of deleted messages could not be read"));
}

/**
 * The deleted ids for a page that shows the chat, so a window that still has one leaves it out. A list that can't be
 * read names none: every save is refused meanwhile (persistent-agent-threads.ts), so the window can't put one back.
 */
export function deletedItemsOf(agentId: string, conversationId: string): string[] {
	try {
		return [...readDeletedItemIds(agentId, conversationId)];
	} catch {
		return [];
	}
}

/** Where a conversation's deleted ids are kept: for a reader that keeps what it worked out from them, as a list row and the finder do. */
export function deletedItemsFile(agentId: string, conversationId: string): string | null {
	return turnPiecePath(agentId, conversationId, "deleted");
}

/** Adds ids, each once; run twice, it writes the same file. */
export function addDeletedItemIds(agentId: string, conversationId: string, ids: readonly string[]): void {
	const known = readDeletedItemIds(agentId, conversationId);
	const before = known.size;
	for (const id of ids) if (isText(id)) known.add(id);
	if (known.size > before) writeTurnPiece(agentId, conversationId, "deleted", [...known]);
}

/** A delete of everything since a time, up to the newest message its question counted. */
export interface FinishedStretch {
	since: number;
	upTo: string;
}

const isStretch = (value: unknown): value is FinishedStretch => typeof (value as FinishedStretch | null)?.since === "number" && Number.isFinite((value as FinishedStretch).since) && isText((value as FinishedStretch).upTo);

function readFinishedStretches(agentId: string, conversationId: string): FinishedStretch[] {
	return readKeptPiece(agentId, conversationId, "stretches", (value): value is FinishedStretch[] => Array.isArray(value) && value.every(isStretch), "the list of finished deletes could not be read") ?? [];
}

/** Whether this very stretch finished in the conversation; one whose list can't be read throws. */
export function stretchFinished(agentId: string, conversationId: string, stretch: FinishedStretch): boolean {
	return readFinishedStretches(agentId, conversationId).some((done) => done.since === stretch.since && done.upTo === stretch.upTo);
}

/** Notes a stretch as finished, once; run twice, it writes the same file. */
export function addFinishedStretch(agentId: string, conversationId: string, stretch: FinishedStretch): void {
	if (stretchFinished(agentId, conversationId, stretch)) return;
	writeTurnPiece(agentId, conversationId, "stretches", [...readFinishedStretches(agentId, conversationId), { since: stretch.since, upTo: stretch.upTo }]);
}

// --- taken -----------------------------------------------------------------

/** A message an answer took in while it ran, or one the person took back out of the last one (`withdrawn`). */
export interface TakenSteer { id: string; withdrawn?: true }

export function readTakenSteers(agentId: string, conversationId: string): TakenSteer[] {
	const raw = readTurnPiece(agentId, conversationId, "taken");
	return Array.isArray(raw) ? raw.flatMap((entry: any) => (isText(entry?.id) ? [{ id: entry.id, ...(entry.withdrawn === true ? { withdrawn: true as const } : {}) }] : [])) : [];
}

/** The newest `kept` only: it bounds what one conversation holds. One taken back out and taken later is taken. */
export function addTakenSteer(agentId: string, conversationId: string, steer: TakenSteer, kept: number): void {
	writeTurnPiece(agentId, conversationId, "taken", [...readTakenSteers(agentId, conversationId).filter((known) => known.id !== steer.id), steer].slice(-kept));
}

/**
 * The next answer begins: messages taken back out of the last one are named no more, those it took stay named. A window
 * away for longer than one answer still learns that its message went in, and never holds it to be sent a second time.
 * One the room holds now (`held`) is no longer taken.
 */
export function endTakenSteers(agentId: string, conversationId: string, held: readonly string[]): void {
	const steers = readTakenSteers(agentId, conversationId);
	const kept = steers.filter((steer) => !steer.withdrawn && !held.includes(steer.id));
	if (!kept.length) dropTurnPiece(agentId, conversationId, "taken");
	else if (kept.length !== steers.length) writeTurnPiece(agentId, conversationId, "taken", kept);
}

// --- transfers -------------------------------------------------------------

/** A transfer's name: its block's hash. A block holds its consult's answer and the times it was asked, so two transfers never share one. */
export const transferId = (block: string): string => createHash("sha256").update(block).digest("hex");

/** The names of the transfers a message of this conversation carried. */
export function readTakenTransfers(agentId: string, conversationId: string): Set<string> {
	return new Set(texts(readTurnPiece(agentId, conversationId, "transfers")));
}

/** The newest `kept` only: it bounds what one conversation holds. */
export function addTakenTransfers(agentId: string, conversationId: string, blocks: readonly string[], kept: number): void {
	if (!blocks.length) return;
	const taken = [...readTakenTransfers(agentId, conversationId)];
	writeTurnPiece(agentId, conversationId, "transfers", [...taken, ...blocks.map(transferId).filter((id) => !taken.includes(id))].slice(-kept));
}

// --- note ------------------------------------------------------------------

export function readAnswerNote(agentId: string, conversationId: string): AnswerNote | undefined {
	const raw = readTurnPiece(agentId, conversationId, "note") as Partial<AnswerNote> | null;
	if (!raw || typeof raw.shown !== "string") return undefined;
	const known = raw.kind === "cut" || raw.kind === "stop" || raw.kind === "server-stop" || raw.kind === "broke-off";
	return known && (raw.shown || raw.kind === "stop") ? { kind: raw.kind!, shown: raw.shown } : undefined;
}

/** The note the next message carries; none drops it. */
export function keepAnswerNoteFor(agentId: string, conversationId: string, note: AnswerNote | undefined): void {
	if (note) writeTurnPiece(agentId, conversationId, "note", note);
	else dropTurnPiece(agentId, conversationId, "note");
}

// --- asked -----------------------------------------------------------------

/** An open question of the running answer (stopped-question.ts); `run` names the process that asked. */
export interface AskedQuestion { run: string; asked: string; waits: "ok" | "answer"; askedAt: number; message?: string; dismissed?: true }

export function readAskedQuestion(agentId: string, conversationId: string): AskedQuestion | null {
	const raw = readTurnPiece(agentId, conversationId, "asked") as Partial<AskedQuestion> | null;
	if (!raw || !isText(raw.run) || !isText(raw.asked) || typeof raw.askedAt !== "number") return null;
	return { run: raw.run, asked: raw.asked, waits: raw.waits === "answer" ? "answer" : "ok", askedAt: raw.askedAt, ...(isText(raw.message) ? { message: raw.message } : {}), ...(raw.dismissed === true ? { dismissed: true as const } : {}) };
}

export const writeAskedQuestion = (agentId: string, conversationId: string, question: AskedQuestion): void => writeTurnPiece(agentId, conversationId, "asked", question);
export const dropAskedQuestion = (agentId: string, conversationId: string): void => dropTurnPiece(agentId, conversationId, "asked");

// --- forgot ----------------------------------------------------------------

/** What one step of the running answer deleted from memory: the step's call and its notes, as its result holds them (forget-note.ts DeletedNote). */
export interface ForgotInChat { callId: string; notes: unknown[] }

export function readForgotInChat(agentId: string, conversationId: string): ForgotInChat[] {
	const raw = readTurnPiece(agentId, conversationId, "forgot");
	return (Array.isArray(raw) ? raw : []).filter((step): step is ForgotInChat => isText(step?.callId) && Array.isArray(step.notes) && step.notes.length > 0);
}

/** Throws what the disk throws: the caller then deletes nothing. */
export function addForgotInChat(agentId: string, conversationId: string, step: ForgotInChat): void {
	writeTurnPiece(agentId, conversationId, "forgot", [...readForgotInChat(agentId, conversationId).filter(({ callId }) => callId !== step.callId), step]);
}

export const dropForgotInChat = (agentId: string, conversationId: string): void => dropTurnPiece(agentId, conversationId, "forgot");

// --- kept ------------------------------------------------------------------

/**
 * A keyed turn's landing as its items stand, and where its first item goes (thread-items-by-id.ts `landTurnItems`).
 * `withdrawn`: its offered question's words were deleted for a writer whose period after losing the room ended
 * (withdrawKeptWordsOf): the offer ends without being held for anyone.
 */
export interface KeyedLanding { key: string; continued: boolean; startAnchorId?: string; own: ThreadItem[]; gone: string[]; withdrawn?: true }

export function readKeptLanding(agentId: string, conversationId: string): KeyedLanding | null {
	return keptLandingOf(readTurnPiece(agentId, conversationId, "kept"));
}

function keptLandingOf(value: unknown): KeyedLanding | null {
	const raw = value as Partial<KeyedLanding> | null;
	const key = readTurnKey(raw?.key);
	if (!raw || !key || !Array.isArray(raw.own)) return null;
	return { key, continued: raw.continued === true, ...(isText(raw.startAnchorId) ? { startAnchorId: raw.startAnchorId } : {}), own: ownItems(raw.own), gone: texts(raw.gone), ...(raw.withdrawn === true ? { withdrawn: true as const } : {}) };
}

/**
 * Deletes from the kept landing the words of the messages this writer sent (`theirs`): each such item keeps only its
 * id and kind, so the offer's end still takes it out of the stored conversation; withdrawn when the offered question
 * was one of them. Read and written in one synchronous call. Whether it changed.
 */
export function withdrawKeptWordsOf(agentId: string, conversationId: string, theirs: (item: ThreadItem) => boolean): boolean {
	const landing = readKeptLanding(agentId, conversationId);
	const mine = (item: ThreadItem): boolean => item.kind === "user" && theirs(item);
	if (!landing || !landing.own.some(mine)) return false;
	const question = landing.own.some((item) => mine(item) && String(item.id) === landing.key);
	writeKeptLanding(agentId, conversationId, { ...landing, own: landing.own.map((item) => (mine(item) ? { id: item.id, kind: item.kind } : item)), ...(question ? { withdrawn: true as const } : {}) });
	return true;
}

/**
 * Each conversation's kept landing and every temporary copy of one a killed write left (`copy`), from one listing: what
 * a Forget erases, whose senders it tells. A folder or file that is there and can't be read throws, so the Forget is
 * refused; a copy that reads as nothing whole (one the cut tore) holds none, its conversation still named.
 */
export function keptLandingsByConversation(roomDir: string): Map<string, Array<{ landing: KeyedLanding; copy: boolean }>> {
	const found = new Map<string, Array<{ landing: KeyedLanding; copy: boolean }>>();
	for (const name of pieceNames(roomDir)) {
		const kept = KEPT_NAME.exec(name);
		if (!kept?.[1]) continue;
		found.set(kept[1], [...(found.get(kept[1]) ?? []), ...keptLandingIn(roomDir, name).map((landing) => ({ landing, copy: kept[2] !== undefined }))]);
	}
	return found;
}

const KEPT_NAME = /^(.+)\.kept\.json(\.tmp-.*)?$/;

function keptLandingIn(roomDir: string, name: string): KeyedLanding[] {
	let text: string;
	try {
		text = fs.readFileSync(path.join(roomDir, "runtime", TURN_PIECES_DIR, name), "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw new Error("a kept message could not be read", { cause: error });
	}
	try {
		const parsed = JSON.parse(text) as { schemaVersion?: unknown; value?: unknown } | null;
		const landing = parsed?.schemaVersion === SCHEMA_VERSION ? keptLandingOf(parsed.value) : null;
		return landing ? [landing] : [];
	} catch {
		return [];
	}
}

export const writeKeptLanding = (agentId: string, conversationId: string, landing: KeyedLanding): void => writeTurnPiece(agentId, conversationId, "kept", landing);
export const dropKeptLanding = (agentId: string, conversationId: string): void => dropTurnPiece(agentId, conversationId, "kept");

/**
 * The conversations with a kept landing or a running-turn record in the room's folder, and the paths of the temporary
 * files kills left beside any piece. Listed without blocking the server; a folder that is there and can't be listed throws.
 */
export async function keptLandingFiles(agentId: string): Promise<{ kept: string[]; running: string[]; leftovers: string[] }> {
	const dir = path.join(persistentAgentRootPath(agentId, DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT), "runtime", TURN_PIECES_DIR);
	let names: string[];
	try {
		names = await fs.promises.readdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { kept: [], running: [], leftovers: [] };
		throw error;
	}
	const of = (piece: TurnPiece): string[] => names.filter((name) => name.endsWith(`.${piece}.json`)).map((name) => name.slice(0, -`.${piece}.json`.length)).filter((conversation) => turnPiecePath(agentId, conversation, piece) !== null);
	return {
		kept: of("kept"),
		running: of("running"),
		leftovers: names.filter((name) => /^[A-Za-z0-9_-]{1,128}\.[a-z]+\.json\.tmp-/.test(name)).map((name) => path.join(dir, name)),
	};
}

/** Every piece of a conversation in a room's folder, with any temporary file a kill left beside one. `strict`: a folder that can't be listed throws, where otherwise it reads as none. */
export function turnPieceFiles(roomDir: string, conversationId: string, strict = false): string[] {
	const dir = path.join(roomDir, "runtime", TURN_PIECES_DIR);
	let names: string[] = [];
	try { names = pieceNames(roomDir); } catch (error) { if (strict) throw error; return []; }
	return names.filter((name) => name.startsWith(`${conversationId}.`) && /^[a-z]+\.json(\.tmp-.*)?$/.test(name.slice(conversationId.length + 1))).map((name) => path.join(dir, name));
}
