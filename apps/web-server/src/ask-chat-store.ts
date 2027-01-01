import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ASK_STOPPED } from "./ask-chat.js";
import type { AskChat, AskExchange, AskRooms, ExchangeBase } from "./ask-chat.js";
import { readRoundTable } from "./round-table.js";

/**
 * A person's Ask your rooms chat, kept until they press New chat: one file,
 * chat.json, in a folder this store owns alone. On the desktop that folder is
 * ask-your-rooms/ in the app's state folder; on a shared server it is the one
 * the askChatFolder slot names, and without the slot nothing is kept
 * (memory-routes.ts decides which).
 *
 * Every write reads the file, changes it and writes it back through a
 * temporary copy in the same folder, renamed over it, all in one synchronous
 * step, so two requests never interleave and a write cut halfway leaves the
 * old file whole. A stray copy can only be left in this folder, and New chat
 * removes every file in it before it writes the empty chat.
 *
 * A question is `asking` only while this server is answering it: after a
 * restart, or once the model's time is long past, it reads as cut.
 *
 * Each write bumps `version`, so a page can ask whether anything changed.
 * `chatId` changes only at New chat: a question or an answer that names
 * another chat is dropped, so New chat always wins.
 */

export const ASK_CHAT_FILENAME = "chat.json";
/** The chat's id before anything was ever kept; New chat gives a random one. */
export const FIRST_CHAT_ID = "first";
/** The most questions one chat holds; past it, a question is refused before any model call. */
export const ASK_CHAT_MAX_EXCHANGES = 200;
/** A question still being answered after this long was cut (askAnswerMs gives a model three minutes at most). */
export const ASK_EXCHANGE_CUT_MS = 4 * 60_000;
/** The same for a question the rooms answer side by side: more than a round table can take (round-table-run.ts). */
export const SIDE_BY_SIDE_CUT_MS = 8 * 60_000;

/**
 * What sits at the path: a chat (an empty first one when there is no file), or
 * something this build can't read. `newlyCut` says a question the file keeps
 * as asking reads as cut: the file is behind what a page should see.
 * `partial` says a question this build can't read was left out: the chat is
 * shown without it, and never written back.
 */
export type StoredAskChat = { state: "kept"; chat: AskChat; newlyCut: boolean; partial: boolean } | { state: "unreadable" };

/** How a question ends, as the exchange keeps it. */
export type AskOutcome = Omit<Extract<AskExchange, { state: "answered" }>, keyof ExchangeBase> | Omit<Extract<AskExchange, { state: "failed" }>, keyof ExchangeBase>;

export type AskStart =
	| { is: "started"; chat: AskChat; exchangeId: string }
	| { is: "stale"; chat: AskChat }
	| { is: "full" }
	| { is: "unreadable" };

/** The questions this server is answering now. */
const answeringHere = new Set<string>();

const emptyChat = (chatId: string, version: number): AskChat => ({ chatId, version, rooms: "all", exchanges: [] });

export function askChatPath(folder: string): string {
	return path.join(folder, ASK_CHAT_FILENAME);
}

const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : []);

/** One kept exchange, read leniently: one this build can't read is left out, never the whole chat. */
function readExchange(raw: unknown, now: number): AskExchange | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const e = raw as Record<string, unknown>;
	if (typeof e.id !== "string" || typeof e.question !== "string" || typeof e.askedAt !== "number") return undefined;
	const base: ExchangeBase = { id: e.id, question: e.question, askedAt: e.askedAt, ...(e.sideBySide === true ? { sideBySide: true as const } : {}) };
	const cutAfter = base.sideBySide ? SIDE_BY_SIDE_CUT_MS : ASK_EXCHANGE_CUT_MS;
	// A later write keeps a cut question as cut.
	if (e.state === "cut" || (e.state === "asking" && (!answeringHere.has(base.id) || now - base.askedAt > cutAfter))) return { ...base, state: "cut" };
	if (e.state === "asking") return { ...base, state: "asking" };
	if (e.state === "answered" && typeof e.answer === "string") {
		const table = readRoundTable(e.table);
		return { ...base, state: "answered", answer: e.answer, sources: strings(e.sources), provider: typeof e.provider === "string" ? e.provider : "", ...(typeof e.note === "string" ? { note: e.note } : {}), ...(Array.isArray(e.marks) ? { marks: e.marks.filter((mark: any) => Number.isInteger(mark?.at) && typeof mark.room === "string") } : {}), ...(Array.isArray(e.mayBeOf) ? { mayBeOf: strings(e.mayBeOf) } : {}), ...(table ? { table } : {}) };
	}
	// 0.17.1 kept a stopped question as one, with what had come of its answer. One question that can't be read would close the whole chat.
	if (e.state === "stopped") {
		return typeof e.answer === "string" && e.answer.trim() !== ""
			? { ...base, state: "answered", answer: e.answer, sources: strings(e.sources), provider: typeof e.provider === "string" ? e.provider : "", note: ASK_STOPPED }
			: { ...base, state: "failed", message: ASK_STOPPED };
	}
	if (e.state === "failed" && typeof e.message === "string") return { ...base, state: "failed", message: e.message };
	return undefined;
}

/** The chat as kept. Never throws: no file is the empty first chat; anything else this build can't read is `unreadable`. */
export function readAskChat(folder: string, now = Date.now()): StoredAskChat {
	const file = askChatPath(folder);
	let raw: string;
	try {
		// Only a regular file is read: a pipe or a device would block the server.
		if (!fs.statSync(file).isFile()) return { state: "unreadable" };
		raw = fs.readFileSync(file, "utf-8");
	} catch (error) {
		const code = String((error as { code?: unknown } | null)?.code ?? "");
		if (code === "ENOENT" && !somethingSitsAt(file)) return { state: "kept", chat: emptyChat(FIRST_CHAT_ID, 0), newlyCut: false, partial: false };
		return { state: "unreadable" };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { state: "unreadable" };
	}
	const doc = (parsed ?? {}) as Record<string, unknown>;
	if (typeof doc.chatId !== "string" || !doc.chatId || typeof doc.version !== "number" || !Array.isArray(doc.exchanges)) return { state: "unreadable" };
	const rooms: AskRooms = doc.rooms === "all" ? "all" : strings(doc.rooms);
	const read = doc.exchanges.map((e) => readExchange(e, now));
	const newlyCut = read.some((e, i) => e?.state === "cut" && (doc.exchanges as Array<{ state?: unknown } | null>)[i]?.state === "asking");
	const exchanges = read.filter((e): e is AskExchange => e !== undefined);
	return { state: "kept", chat: { chatId: doc.chatId, version: doc.version, rooms, exchanges }, newlyCut, partial: exchanges.length < read.length };
}

/**
 * The chat for a page. A question newly read as cut is written as cut, with
 * a new version, so a page that has the chat with that question still asking
 * hears of it. Should that write fail, the new version is still answered.
 */
export function readAskChatForPage(folder: string, now = Date.now()): StoredAskChat {
	const stored = readAskChat(folder, now);
	if (stored.state !== "kept" || !stored.newlyCut || stored.partial) return stored;
	const chat: AskChat = { ...stored.chat, version: stored.chat.version + 1 };
	try {
		writeAskChat(folder, chat);
	} catch { /* the next read tries again */ }
	return { state: "kept", chat, newlyCut: false, partial: false };
}

function somethingSitsAt(file: string): boolean {
	try {
		fs.lstatSync(file);
		return true;
	} catch {
		return false;
	}
}

/** Through a temporary copy in the store's own folder, renamed over the file; a failed copy is removed when it can be. */
function writeAskChat(folder: string, chat: AskChat): void {
	fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
	writeFileAtomic(askChatPath(folder), `${JSON.stringify({ schemaVersion: 1, ...chat })}\n`);
}

/**
 * A question begins. In one synchronous step: refused when the page's chat is
 * not the kept one (it gets the kept one back), when the chat is full, or when
 * it can't be read whole; otherwise the question is kept with the rooms it asks, as `asking`,
 * or, for a question refused before any model call, already with its outcome.
 */
export function startAskExchange(folder: string, chatId: string, rooms: AskRooms, question: string, outcome?: AskOutcome, now = Date.now(), sideBySide = false): AskStart {
	const stored = readAskChat(folder, now);
	if (stored.state === "unreadable" || stored.partial) return { is: "unreadable" };
	const kept = stored.chat;
	if (kept.chatId !== chatId) return { is: "stale", chat: kept };
	if (kept.exchanges.length >= ASK_CHAT_MAX_EXCHANGES) return { is: "full" };
	const id = crypto.randomUUID();
	const base: ExchangeBase = { id, question, askedAt: now, ...(sideBySide ? { sideBySide } : {}) };
	const exchange: AskExchange = outcome ? { ...base, ...outcome } : { ...base, state: "asking" };
	const chat: AskChat = { ...kept, version: kept.version + 1, rooms, exchanges: [...kept.exchanges, exchange] };
	writeAskChat(folder, chat);
	if (!outcome) answeringHere.add(id);
	return { is: "started", chat, exchangeId: id };
}

/**
 * A question ends. Kept only when its chat is still the kept one and the
 * question still waits there; otherwise (New chat came first, or the file
 * can't be read whole) nothing is written and null comes back.
 */
export function endAskExchange(folder: string, chatId: string, exchangeId: string, outcome: AskOutcome, now = Date.now()): AskChat | null {
	answeringHere.delete(exchangeId);
	const stored = readAskChat(folder, now);
	if (stored.state === "unreadable" || stored.partial || stored.chat.chatId !== chatId) return null;
	const at = stored.chat.exchanges.findIndex((e) => e.id === exchangeId && (e.state === "asking" || e.state === "cut"));
	if (at < 0) return null;
	const exchanges = [...stored.chat.exchanges];
	const { id, question, askedAt, sideBySide } = exchanges[at]!;
	// A room deleted for good while its notes were being answered from: the answer goes as the kept ones did.
	if ([...deletedRooms].some(([roomId, deletedAt]) => deletedAt >= askedAt && cites(outcome, roomId))) exchanges.splice(at, 1);
	else exchanges[at] = { id, question, askedAt, ...(sideBySide ? { sideBySide } : {}), ...outcome };
	const chat: AskChat = { ...stored.chat, version: stored.chat.version + 1, exchanges };
	writeAskChat(folder, chat);
	return chat;
}

/**
 * New chat: every file in the store's folder is removed (the kept chat stays
 * until its replacement is renamed over it), then the empty chat is written
 * under a new id. A throw means it was not cleared; the old chat may still be
 * there, and the page must keep showing it.
 */
export function clearAskChat(folder: string): AskChat {
	const before = readAskChat(folder);
	const file = askChatPath(folder);
	let names: string[] = [];
	try {
		names = fs.readdirSync(folder);
	} catch (error) {
		if (String((error as { code?: unknown }).code) !== "ENOENT") throw error;
	}
	for (const name of names) {
		const entry = path.join(folder, name);
		if (entry !== file) fs.rmSync(entry, { recursive: true, force: true });
	}
	// A folder at the file's own path can't be renamed over: it goes too.
	if (fs.existsSync(file) && !fs.lstatSync(file).isFile()) fs.rmSync(file, { recursive: true, force: true });
	const version = before.state === "kept" ? before.chat.version + 1 : 1;
	const chat = emptyChat(crypto.randomUUID(), version);
	writeAskChat(folder, chat);
	const last = lastCleared.get(folder);
	const cleared = before.state !== "kept" || before.partial ? null
		: before.chat.exchanges.length > 0 ? { chat: before.chat, emptied: [chat.chatId] }
		// Pressed in a second window, which still showed the chat: Undo works in both.
		: last?.emptied.at(-1) === before.chat.chatId ? { chat: last.chat, emptied: [...last.emptied, chat.chatId] } : null;
	if (cleared) {
		lastCleared.set(folder, cleared);
		setTimeout(() => { if (lastCleared.get(folder)?.emptied.at(-1) === chat.chatId) lastCleared.delete(folder); }, UNDO_CLEAR_MS).unref();
	}
	return chat;
}

/** How long a cleared chat can be brought back. The page offers it for less (ask-your-rooms-store.ts), so a press in time always counts. */
const UNDO_CLEAR_MS = 90_000;
/** The chat cleared last in each folder, and the empty ones that took its place, the newest last. In memory alone: nothing of a cleared chat stays on disk. */
const lastCleared = new Map<string, { chat: AskChat; emptied: string[] }>();

/** Undo of New chat: the cleared chat is the kept one again, under its own id. Null where it is too late, or something was asked since. */
export function undoClearAskChat(folder: string, emptied: string): AskChat | null {
	const last = lastCleared.get(folder), now = readAskChat(folder);
	if (!last?.emptied.includes(emptied) || now.state !== "kept" || now.chat.chatId !== last.emptied.at(-1) || now.chat.exchanges.length > 0) return null;
	const chat: AskChat = { ...last.chat, version: now.chat.version + 1 };
	writeAskChat(folder, chat);
	lastCleared.delete(folder);
	return chat;
}

/** Where a kept chat holds a room's id: the rooms asked, an answer's rooms and marks, and the seats and points of one asked side by side. */
const HOLDS_ROOMS = new Set(["rooms", "sources", "silent", "room", "roomId", "mayBeOf"]);

/** A kept chat's file from another computer, naming its rooms by the ids they got here (`came`, from old to new). One that stayed behind gets a name no room has: another may have its id here. Its words stay as they are. */
export function askChatFromCopy(text: string, came: ReadonlyMap<string, string>): string {
	const renamed = (value: unknown, holds: boolean): unknown => {
		if (typeof value === "string") return holds && value !== "all" ? came.get(value) ?? `not here: ${value}` : value;
		if (Array.isArray(value)) return value.map((each) => renamed(each, holds));
		return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, renamed(each, HOLDS_ROOMS.has(key))])) : value;
	};
	return `${JSON.stringify(renamed(JSON.parse(text), false))}\n`;
}

/** When each room was deleted, since this server started. */
const deletedRooms = new Map<string, number>();
const cites = (e: AskExchange | AskOutcome, roomId: string): boolean => e.state === "answered" && (e.sources.includes(roomId) || e.mayBeOf?.includes(roomId) === true || (e.table?.seats.some((seat) => seat.roomId === roomId) ?? false));

/**
 * A room deleted for good takes the answers that cite it along, or may be of it, from the kept chat and from a cleared one Undo could
 * bring back: they say what was in its notes. A question that asked other rooms alone stays. False where the kept chat
 * can't be read whole, and so can't be written.
 */
export function dropAnswersCiting(folder: string, roomId: string, now = Date.now()): boolean {
	deletedRooms.set(roomId, now);
	const without = (exchanges: readonly AskExchange[]) => exchanges.filter((e) => !cites(e, roomId));
	const last = lastCleared.get(folder);
	if (last) lastCleared.set(folder, { ...last, chat: { ...last.chat, exchanges: without(last.chat.exchanges) } });
	const stored = readAskChat(folder);
	if (stored.state === "unreadable" || stored.partial) return false;
	const exchanges = without(stored.chat.exchanges);
	if (exchanges.length < stored.chat.exchanges.length) writeAskChat(folder, { ...stored.chat, version: stored.chat.version + 1, exchanges });
	return true;
}
