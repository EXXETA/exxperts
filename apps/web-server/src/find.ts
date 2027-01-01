/**
 * The finder: every room's name, notes, open items and messages that hold what the person types, as they type it.
 *
 * What is found is what a room's page can show. Notes and open items are the memory's own, with what Remember saved and
 * no learn has made into notes yet, never one ticked off, archived or forgotten. Messages are the open chat's with its
 * earlier parts, the person's and the room's, files by their names, with what was sent or changed in their mail and
 * calendar, and never one a delete or Forget took, another step, thinking or a card. One above a cleared screen is found, and opening it takes the clearing back. A conversation whose
 * page nothing opens any more is not searched, nor is a room that can't be opened, but for its name: a line that leads
 * nowhere is worse than none. An archived room's words are found apart, one row for each room, which leads to its Restore. Finished reports and the room's files are found by name, and by their words where they are
 * text (find-files.ts).
 *
 * It runs on every letter, so each file is read once and its words are kept, folded, until the file changes; the copies
 * are bounded by their size, and the ones unused longest go first. Nothing is written, no model is asked, and what was
 * typed is never logged.
 */
import fs from "node:fs";
import { isAboutTopic } from "./about-the-person.js";
import { recentContextSessions } from "./absorb-consolidation.js";
import { SUMMARY_TOPIC, summaryPageWords } from "./absorb-summary.js";
import { type ChangeFound, changeFoundIn, changesFoundInTasks } from "./everyday-apps/change-found.js";
import { type FindFile, findFilesOf, readFindFiles } from "./find-files.js";
import { FIND_SEARCHED_CHARS, FIND_SHOWN, FIND_SHOWN_MOST, type FindView, type FoundArchived, type FoundFile, type FoundMessage, type FoundOfDays, type FoundRoom } from "./find-view.js";
import { foldedText, placesIn, type Query, readQuery, scoreOf, shownAround } from "./find-words.js";
import { MEMORY_GENERAL_TOPIC } from "./memory-entries.js";
import { loadMemoryDocument } from "./memory-entries-store.js";
import { isScaffoldText, withoutScaffold } from "./memory-shown-words.js";
import { cutWords, messageIn, plainLines } from "./message-first-line.js";
import { oneChatOn } from "./one-chat-switch.js";
import { openItemsOf } from "./open-items.js";
import { createPersistentAgentInstance, getPersistentAgentRuntimeState, readJson } from "./persistent-agent-store.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import type { PersistentAgentListRow } from "./persistent-agent-status.js";
import { adoptedIdOf, chatPartFiles, readClosedSegment, roomClaims } from "./room-segments.js";
import { isSharedServer } from "./server-hooks.js";
import { type MessageAuthor, type MessageSender, readMessageAuthor } from "./thread-items-by-id.js";
import { deletedItemsFile, deletedItemsOf } from "./turn-pieces-store.js";
import { isWaysTopic } from "./ways-of-working.js";

/** The words kept between searches, in characters: each text is held as written and folded. */
export const FIND_KEPT_CHARS = 60_000_000;

interface Text {
	text: string;
	folded: string;
}
interface KeptMessage extends Text {
	itemId: string;
	byPerson: boolean;
	author?: MessageAuthor;
	/** A mail or an event, and what the room did with it. */
	did?: string;
	at: number | null;
}
interface KeptNote extends Text {
	noteId: string;
	kind: "note" | "item";
	topic: string;
	/** The heading, where it names a subject: a note is found by it too. Empty for the app's own headings, which stand in every room. */
	under: Text;
	on?: string;
}
type Kept<T> = { stamp: string; texts: T[] | null; chars: number };

/** Each source's words by its key, the one used last at the end. */
const kept = new Map<string, Kept<KeptMessage | KeptNote>>();
let keptChars = 0;

const stampOf = (files: ReadonlyArray<string | null>): string => files.map((file) => {
	const stat = file ? fs.statSync(file, { throwIfNoEntry: false }) : undefined;
	return stat ? `${stat.mtimeMs}:${stat.size}:${stat.ino}:${stat.ctimeMs}` : "-";
}).join("|");

/** A source's words, read again only once one of its files changed; null for one that shows nothing, or can't be read. */
function wordsOf<T extends KeptMessage | KeptNote>(key: string, files: ReadonlyArray<string | null>, read: () => T[] | null): T[] | null {
	const stamp = stampOf(files);
	const known = kept.get(key) as Kept<T> | undefined;
	if (known) {
		kept.delete(key);
		if (known.stamp === stamp) {
			kept.set(key, known);
			return known.texts;
		}
		keptChars -= known.chars;
	}
	let texts: T[] | null;
	try {
		texts = read();
	} catch {
		return null;
	}
	const chars = (texts ?? []).reduce((sum, each) => sum + each.text.length * 2, 0);
	kept.set(key, { stamp, texts, chars });
	keptChars += chars;
	for (const [oldest, { chars: its }] of kept) {
		if (keptChars <= FIND_KEPT_CHARS || oldest === key) break;
		kept.delete(oldest);
		keptChars -= its;
	}
	return texts;
}

/** A text as one line of plain words, its code and tables too: all of it is what the person read. */
const wordsIn = (text: string): string => plainLines(text.slice(0, FIND_SEARCHED_CHARS)).join(" ");
const textOf = (text: string): Text => ({ text, folded: foldedText(text) });
const idOf = (item: unknown): string => String((item as { id?: unknown } | null)?.id ?? "");

const changeText = ({ words }: ChangeFound): string => words.map(wordsIn).filter(Boolean).join(" · ");
const keptChange = (change: ChangeFound): KeptMessage => ({ ...textOf(changeText(change)), itemId: change.id, byPerson: false, did: change.did, at: change.at ?? null });

function messagesIn(items: readonly unknown[], gone: readonly string[]): KeptMessage[] {
	const left = new Set(gone);
	return items.flatMap((item): KeptMessage[] => {
		// A shared server's accounts are not one person's, and its list of what rooms did isn't shown either.
		const change = left.has(idOf(item)) || isSharedServer() ? null : changeFoundIn(item);
		if (change) return [keptChange(change)];
		const message = !idOf(item) || left.has(idOf(item)) ? null : messageIn(item);
		const text = message ? [wordsIn(message.text), ...message.files].filter(Boolean).join(" · ") : "";
		if (!message || !text) return [];
		const by = readMessageAuthor((item as { author?: unknown }).author);
		return [{ ...textOf(text), itemId: idOf(item), byPerson: message.from === "person", ...(by ? { author: by } : {}), at: message.ts ?? null }];
	});
}

/** The parts of a room's open chat, oldest first, each with the conversation whose words it holds. */
function chatOf(agentId: string): Array<{ threadId: string; from?: string; messages: KeptMessage[] }> {
	const instance = createPersistentAgentInstance(agentId);
	// An archived room has no open chat, and keeps which one opens again with it.
	const activeThreadId = getPersistentAgentRuntimeState(agentId).activeThreadId ?? instance.readAgentJson()?.archivedChatId ?? null;
	if (!activeThreadId) return [];
	const oneChat = oneChatOn(agentId);
	const threadFile = (id: string) => instance.runtimeThreadPath(id);
	// The open part first: a chat Forget closed, or one that can't be read, shows no earlier part either.
	const messages = wordsOf(`chat ${agentId} ${activeThreadId}`, [threadFile(activeThreadId), deletedItemsFile(agentId, activeThreadId)], () => {
		const thread = getPersistentAgentThread(agentId, activeThreadId);
		return thread && thread.state !== "closed" ? messagesIn(thread.items, deletedItemsOf(agentId, activeThreadId)) : null;
	});
	if (!messages) return [];
	const parts: Array<{ threadId: string; from?: string; messages: KeptMessage[] }> = [];
	const files = chatPartFiles(instance.rootDir, activeThreadId);
	const claims = files.length ? roomClaims(instance.rootDir) : undefined;
	for (const file of files) {
		const holder = adoptedIdOf(file, claims) ?? file.conversationId;
		// An earlier conversation read in place shows only in a one-chat room (room-runtime-routes.ts).
		if (holder !== activeThreadId && !oneChat) continue;
		const messages = wordsOf(`part ${file.file}`, [file.file, threadFile(holder), deletedItemsFile(agentId, holder)], () => messagesIn(readClosedSegment(file, claims)?.items ?? [], deletedItemsOf(agentId, holder))) ?? [];
		parts.push({ threadId: activeThreadId, ...(holder !== activeThreadId ? { from: holder } : {}), messages });
	}
	parts.push({ threadId: activeThreadId, messages });
	return parts;
}

const OWN_HEADINGS: ReadonlySet<string> = new Set([MEMORY_GENERAL_TOPIC, SUMMARY_TOPIC].map((title) => title.toLowerCase()));
const isOwnHeading = (title: string): boolean => OWN_HEADINGS.has(title.trim().toLowerCase()) || isWaysTopic(title) || isAboutTopic(title);

function notesOf(agentId: string): KeptNote[] {
	const instance = createPersistentAgentInstance(agentId);
	return wordsOf(`notes ${agentId}`, [instance.l1bCurrentPath(readJson(instance.agentJsonPath()))], () => {
		const { doc } = loadMemoryDocument(agentId, { migrate: "in-memory" });
		const open = new Set(openItemsOf(doc));
		const notes = doc.topics.flatMap((topic) => topic.entries.flatMap((entry): KeptNote[] => {
			const item = entry.kind === "item";
			// A done item, and the goal a room's memory starts with, are not open for the person: neither is looked for.
			if (!entry.id || (item && !open.has(entry)) || entry.status === "done" || isScaffoldText(entry.text)) return [];
			const text = wordsIn(withoutScaffold(entry.text));
			const on = entry.updated || entry.saved;
			return text ? [{ ...textOf(text), noteId: entry.id, kind: item ? "item" : "note", topic: topic.title, under: textOf(item || isOwnHeading(topic.title) ? "" : topic.title), ...(on ? { on } : {}) }] : [];
		}));
		// What Remember saved stands below the notes until a learn takes it in. A shared server's Memory doesn't show it.
		const saved = isSharedServer() ? [] : recentContextSessions(doc.recentContext).flatMap((page): KeptNote[] => {
			const text = wordsIn(summaryPageWords(page));
			return text ? [{ ...textOf(text), noteId: page.checkpointId ?? page.id, kind: "note", topic: "", under: textOf(""), ...(page.date ? { on: page.date } : {}) }] : [];
		});
		return [...notes, ...saved];
	}) ?? [];
}

/** What `find` needs to know of who asks: how a message's author is named to them, and how many of each they want. */
export interface FindReader {
	senderOf(roomId: string, author: MessageAuthor | undefined): MessageSender;
	shown?: Partial<Record<"notes" | "messages" | "files", number>>;
	/** The page is at this computer, where the files of a room's folder open. */
	folders?: boolean;
	/** The page may show no file, neither its name nor its words: a paired device that may only look. */
	withoutFiles?: boolean;
	/** Only what is of these days, the likeliest first, each from its first moment to the first one after it. */
	days?: ReadonlyArray<readonly [number, number]>;
}

const roomName = (row: Pick<PersistentAgentListRow, "id" | "displayName">): string => row.displayName?.trim() || row.id;

/** A room whose files are damaged says so instead of opening. */
const opens = ({ status }: Pick<PersistentAgentListRow, "status">): boolean => status === "ready" || status === "needs_absorb";

/** A room whose whole name was typed stands before every other, however lately that was used. */
const EXACT = 100;

/** A day alone holds no word to look for. */
const NO_WORDS: Query = { words: [], inRow: "" };
/** Said on the day asked for, without the words: after what holds them. */
const SAID_THEN = 0.5;

/** `rows`: the rooms the person may see, in their list's order. */
export function find(rows: ReadonlyArray<Pick<PersistentAgentListRow, "id" | "displayName" | "lastUsedAt" | "status">>, typed: string, reader: FindReader): FindView {
	const { days } = reader;
	const read = readQuery(typed), whole = foldedText(typed).trim().replace(/\s+/g, " ");
	const view: FindView = { rooms: [], notes: [], messages: [], files: [], more: { rooms: 0, notes: 0, messages: 0, files: 0 } };
	if (!read && !days) return view;
	const query = read ?? NO_WORDS;
	const ofDays = (at: number | null | undefined): boolean => !days || (typeof at === "number" && days.some(([from, to]) => at >= from && at < to));
	const rooms: Array<{ score: number; used: number; found: FoundRoom }> = [];
	const notes: Array<{ tier: number; roomId: string; note: KeptNote }> = [];
	const messages: Array<{ tier: number; roomId: string; threadId: string; from?: string; jobId?: string; message: KeptMessage }> = [];
	const files: Array<{ tier: number; roomId: string; file: FindFile; name: Text; words: Text }> = [];
	const around = (text: Text) => shownAround(text.text, placesIn(query, text.text, text.folded));
	for (const row of rows) {
		const name = textOf(roomName(row));
		const roomId = row.id;
		const named = scoreOf(query, name.text, name.folded);
		// A day alone, or with a room's name, asks for all the person said, sent and added then.
		const all = days !== undefined && (!read || named > 0);
		if (named && !days) {
			const marks = placesIn(query, name.text, name.folded);
			rooms.push({ score: name.folded.trim() === whole ? EXACT : named + (marks[0]?.[0] === 0 ? 1 : 0), used: Date.parse(row.lastUsedAt ?? "") || 0, found: { roomId, text: name.text, marks } });
		}
		if (!opens(row)) continue;
		for (const note of readable(() => notesOf(roomId))) {
			// A note has a day and no time: its noon is on that day wherever the reader is.
			if (!ofDays(note.on ? Date.parse(`${note.on.slice(0, 10)}T12:00`) : null)) continue;
			const { under } = note;
			const score = scoreOf(query, note.text, note.folded, under.text ? { text: `${under.text} ${name.text}`, folded: `${under.folded} ${name.folded}` } : name);
			if (score) notes.push({ tier: tierOf(score), roomId, note });
			// Only its heading holds the words: after every note that has them itself, and shown with the heading, or nothing says why it is here.
			else if (under.text && scoreOf(query, under.text, under.folded, name)) notes.push({ tier: -1, roomId, note: { ...note, ...textOf(`${under.text} · ${note.text}`) } });
		}
		if (!reader.withoutFiles) for (const file of readable(() => findFilesOf(roomId, reader.folders === true))) {
			if (!ofDays(file.at)) continue;
			const title = textOf(file.name), words = wordsOnce(file.words);
			const byName = scoreOf(query, title.text, title.folded, name), score = byName || scoreOf(query, words.text, words.folded, { text: `${title.text} ${name.text}`, folded: `${title.folded} ${name.folded}` }) || (all ? SAID_THEN : 0);
			// Its name says what it is, so it comes before one that only mentions the words.
			if (score) files.push({ tier: byName ? 3 : tierOf(score), roomId, file, name: title, words });
		}
		if (!isSharedServer()) for (const change of readable(() => changesFoundInTasks(roomId))) {
			if (!ofDays(change.at)) continue;
			const words = wordsOnce(changeText(change)), score = scoreOf(query, words.text, words.folded, besideOf(name, change.did));
			if (score) messages.push({ tier: tierOf(score), roomId, threadId: "", jobId: change.id, message: { ...words, itemId: change.id, byPerson: false, did: change.did, at: change.at ?? null } });
		}
		const seen = new Set<string>();
		for (const { threadId, from, messages: said } of readable(() => chatOf(roomId)).reverse()) for (const message of said) {
			if (!ofDays(message.at)) continue;
			const score = scoreOf(query, message.text, message.folded, message.did ? besideOf(name, message.did) : name) || (all && (message.byPerson || message.did) ? SAID_THEN : 0);
			if (!score) continue;
			// A close cut short may leave a message in two parts, which the page shows once.
			const key = `${from ?? ""} ${message.itemId}`;
			if (seen.has(key)) continue;
			seen.add(key);
			messages.push({ tier: tierOf(score), roomId, threadId, ...(from ? { from } : {}), message });
		}
	}
	rooms.sort((a, b) => b.score - a.score || b.used - a.used);
	// Of several days the likeliest is named first. Among notes and messages found the same way, the newest is most often the one meant.
	const dayOf = (at: number | null | undefined): number => days?.findIndex(([from, to]) => at! >= from && at! < to) ?? 0;
	notes.sort((a, b) => b.tier - a.tier || (b.note.on ?? "").localeCompare(a.note.on ?? ""));
	messages.sort((a, b) => dayOf(a.message.at) - dayOf(b.message.at) || b.tier - a.tier || (b.message.at ?? 0) - (a.message.at ?? 0));
	files.sort((a, b) => dayOf(a.file.at) - dayOf(b.file.at) || b.tier - a.tier || (b.file.at ?? 0) - (a.file.at ?? 0));
	const most = (asked: number | undefined, usual: number) => Math.min(FIND_SHOWN_MOST, Math.max(usual, asked && Number.isFinite(asked) ? Math.floor(asked) : 0));
	const notesShown = most(reader.shown?.notes, FIND_SHOWN.notes), messagesShown = most(reader.shown?.messages, FIND_SHOWN.messages), filesShown = most(reader.shown?.files, FIND_SHOWN.files);
	return {
		rooms: rooms.slice(0, FIND_SHOWN.rooms).map((each) => each.found),
		notes: notes.slice(0, notesShown).map(({ roomId, note }) => ({ roomId, noteId: note.noteId, kind: note.kind, topic: note.topic, ...around(note), ...(note.on ? { on: note.on } : {}) })),
		messages: messages.slice(0, messagesShown).map(({ roomId, threadId, from, jobId, message }) => ({ roomId, threadId, itemId: message.itemId, ...(from ? { from } : {}), ...(message.did ? { did: message.did } : {}), ...(jobId ? { jobId } : {}), ...around(message), ...whoOf(message, roomId, reader), at: message.at })),
		files: files.slice(0, filesShown).map(({ tier, roomId, file, name, words }): FoundFile => ({ roomId, is: file.is, name: { text: name.text, marks: placesIn(query, name.text, name.folded) }, ...(tier < 3 ? { words: around(words) } : {}), ...(file.path ? { path: file.path } : {}), ...(file.jobId ? { jobId: file.jobId } : {}), at: file.at })),
		more: { rooms: Math.max(0, rooms.length - FIND_SHOWN.rooms), notes: Math.max(0, notes.length - notesShown), messages: Math.max(0, messages.length - messagesShown), files: Math.max(0, files.length - filesShown) },
	};
}

/** What is of the days typed, apart from what holds the words whenever it was. `rest`: the words without the day; `shown`: how many of each kind. */
export function findOfDays(rows: Parameters<typeof find>[0], rest: string, reader: FindReader & Required<Pick<FindReader, "days">>, shown: number): FoundOfDays {
	const { notes, messages, files, more } = find(rows, rest, { ...reader, shown: { notes: shown, messages: shown, files: shown } });
	return { notes, messages, files, more: { notes: more.notes, messages: more.messages, files: more.files } };
}

/** The days a page asks for, "from-to,from-to" in milliseconds; none where it names none. */
export function readFindDays(asked: unknown): Array<[number, number]> {
	return String(asked ?? "").slice(0, 600).split(",").slice(0, 12).flatMap((span): Array<[number, number]> => {
		const [, from, to] = /^(\d{1,14})-(\d{1,14})$/.exec(span) ?? [];
		return from && to && Number(from) < Number(to) ? [[Number(from), Number(to)]] : [];
	});
}

type Row = Parameters<typeof find>[0][number];

/** The archived rooms that hold what was typed, each once with the best of what it holds. */
export function findArchived(rows: readonly Row[], typed: string, reader: FindReader): FoundArchived[] {
	return rows.flatMap((row): FoundArchived[] => {
		const { notes: [note], messages: [message], files: [file] } = find([row], typed, reader);
		if (message) return [{ roomId: row.id, is: "message", text: message.text, marks: message.marks }];
		if (note) return [{ roomId: row.id, is: note.kind, text: note.text, marks: note.marks }];
		return file ? [{ roomId: row.id, is: file.is, ...(file.words ?? file.name) }] : [];
	}).slice(0, FIND_SHOWN.archived);
}

/** What was done with a mail or an event helps to find it, as its room's name does: "sent tom". */
const besideOf = (name: Text, did: string): Text => textOf(`${did} ${name.text}`);

/** Files', reports' and tasks' words, folded once for the letters typed after. */
const foldedFiles = new Map<string, Text>();
/** Room for the texts of many rooms: a bound met within one search would have every letter fold them all again. */
const FOLDED_FILES_CHARS = 20_000_000;
let foldedFilesChars = 0;
function wordsOnce(words: string): Text {
	const known = foldedFiles.get(words);
	if (known) return known;
	const text = textOf(wordsIn(words));
	if ((foldedFilesChars += words.length + text.text.length * 2) > FOLDED_FILES_CHARS) {
		foldedFiles.clear();
		foldedFilesChars = words.length + text.text.length * 2;
	}
	foldedFiles.set(words, text);
	return text;
}

/** Reads every room's words ahead of the first letter, a room at a time, so the finder's first answer waits for none of it. */
export async function warmFind(rows: ReadonlyArray<Pick<PersistentAgentListRow, "id" | "status">>, folders = false): Promise<void> {
	if (folders) void readFindFiles(rows.filter(opens).map((row) => row.id)).catch(() => {});
	for (const { id } of rows.filter(opens)) {
		readable(() => notesOf(id));
		readable(() => chatOf(id));
		await new Promise((resolve) => setImmediate(resolve));
	}
}

/** Found inside words, by their first letters, or as typed one after the other: within each of these the date decides. */
const tierOf = (score: number): number => (score >= 3.5 ? 2 : score >= 2 ? 1 : 0);

/** A room whose files can't be read is searched for what can: the room itself says what is wrong. */
function readable<T>(read: () => T[]): T[] {
	try {
		return read();
	} catch {
		return [];
	}
}

function whoOf(message: KeptMessage, roomId: string, reader: FindReader): Pick<FoundMessage, "who" | "name"> {
	if (!message.byPerson) return { who: "room" };
	if (!isSharedServer()) return { who: "you" };
	const sender = reader.senderOf(roomId, message.author);
	return sender.is === "you" ? { who: "you" } : { who: "other", ...(sender.is === "named" ? { name: cutWords(sender.name, 60) } : {}) };
}
