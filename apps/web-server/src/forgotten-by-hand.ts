// What the person had the room forget by hand, in the Memory tab, for the room's search of its earlier chat.
//
// A forget asked for in the chat leaves its call there, and recall reads from it what to leave out (recall-forgotten.ts).
// Forget in the Memory tab leaves nothing in the chat, so a search still found the person's own words and the room told
// them again. While the note lies in Archived notes, its words say what to leave out. "Delete for good" takes those too:
// from then on the room keeps only where in the chat it was told, as a message's id and the number of the sentence,
// never a word. The words are read from the chat itself, so a message that is deleted there leaves nothing here to read.
//
// The same is kept of a forget asked for in the chat once the message that asked is deleted there (forget-messages.ts):
// the call and its result go with it, and what was told before stays. `said`, `alone` and `oneFact` say how such a
// place is read, and `archived` names the archived notes that say it, by their ids,
// with the numbers of its sentences where a long one says much else too.
//
// <room>/runtime/forgotten-by-hand.json: { schemaVersion: 1, told: [{ at, entry, sentences, said?, alone?, oneFact? }], archived?: [{ at, id, sentences? }] }.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { memoryEditRecordsWhere, readArchiveToRewrite } from "./memory-entries-store.js";
import { localDay } from "./memory-entries.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { userAuthoredPromptText } from "./persistent-room-delegate-tool.js";
import { type ForgottenWords, sentenceAt, sentencesThatSay, type ToldPlace, withoutSentences, wordsIn } from "./recall-forgotten.js";
import { isSharedServer } from "./server-hooks.js";

/** An archived note that says something forgotten, and when that was. */
interface ArchivedPlace {
	at: number;
	id: string;
	/** Of a long one, these sentences alone, by their numbers in it. */
	sentences?: number[];
}

const isPlace = (value: any): value is ToldPlace => Number.isFinite(value?.at) && typeof value?.entry === "string" && Array.isArray(value?.sentences) && value.sentences.every(Number.isInteger);
export const forgottenByHandFile = (roomId: string): string => path.join(createPersistentAgentInstance(roomId).runtimeDir(), "forgotten-by-hand.json");

/** What the file keeps. One that can't be read throws: recall then says that it could not search, never what was forgotten. */
function keptOf(roomId: string): { told: ToldPlace[]; archived: ArchivedPlace[] } {
	if (isSharedServer()) return { told: [], archived: [] };
	let kept: any;
	try {
		kept = JSON.parse(fs.readFileSync(forgottenByHandFile(roomId), "utf-8"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { told: [], archived: [] };
		throw error;
	}
	return {
		told: (Array.isArray(kept?.told) ? kept.told : []).filter(isPlace),
		archived: (Array.isArray(kept?.archived) ? kept.archived : []).filter((row: any) => Number.isFinite(row?.at) && typeof row?.id === "string" && (row.sentences === undefined || Array.isArray(row.sentences))),
	};
}
function save(roomId: string, told: readonly ToldPlace[], archived: readonly ArchivedPlace[]): void {
	const file = forgottenByHandFile(roomId);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, told, ...(archived.length > 0 ? { archived } : {}) })}\n`);
}

/** The places by message. A file that can't be read throws, as above. */
export function placesForgotten(roomId: string): ReadonlyMap<string, ToldPlace[]> {
	const places = new Map<string, ToldPlace[]>();
	for (const place of keptOf(roomId).told) places.set(place.entry, [...(places.get(place.entry) ?? []), place]);
	return places;
}
/** An archived note without what of it is one of those, null where nothing is left: put back and moved out again later, it is the person's to be found. */
export function withoutForgottenHere(roomId: string): (row: { id: string; archived: string; text: string }) => string | null {
	const kept = keptOf(roomId).archived;
	return ({ id, archived, text }) => {
		const gone = kept.filter((each) => each.id === id && archived <= localDay(new Date(each.at)));
		if (gone.length === 0) return text;
		return gone.some(({ sentences }) => !sentences) ? null : withoutSentences(text, (_, n) => gone.some(({ sentences }) => sentences!.includes(n)));
	};
}

/** The person's own words in a message of the session; none of another's. */
const typedIn = (message: any): string => (message?.role === "user" ? userAuthoredPromptText(wordsIn(message.content)) : "");

/** What was told at those places of one transcript, read from its messages. */
export function forgottenAt(places: ReadonlyMap<string, readonly ToldPlace[]>, entries: ReadonlyArray<{ entryId: string; message: unknown }>): ForgottenWords[] {
	if (places.size === 0) return [];
	return entries.flatMap(({ entryId, message }) => (places.get(entryId) ?? []).flatMap(({ at, sentences, said, alone, oneFact }): ForgottenWords[] => {
		const texts = sentences.map((n) => sentenceAt(typedIn(message), n)).filter(Boolean);
		if (!said) return texts.map((text) => ({ text, at }));
		return texts.length > 0 ? [{ text: texts.join(" "), at, from: "said", ...(alone ? { alone } : {}), ...(oneFact ? { oneFact } : {}) }] : [];
	}));
}

/**
 * The notes in Archived notes that the person put there with Forget, and when: not those an import or an Undo took out. An
 * archive that can't be read throws: taken for empty, a search would find what was forgotten.
 */
export function forgottenInArchive(roomId: string): Array<{ id: string; text: string; at: number }> {
	if (isSharedServer()) return [];
	const rows = readArchiveToRewrite(roomId).filter((row) => row.why === "user" && !row.undone);
	if (rows.length === 0) return [];
	const when = new Map(memoryEditRecordsWhere(roomId, (record) => record.entryOperation === "delete").map((record) => [record.entryId, Date.parse(record.approvedAt)]));
	return rows.flatMap(({ id, text }) => (Number.isFinite(when.get(id)) ? [{ id, text, at: when.get(id)! }] : []));
}

/** Every message the person typed in this room, as its session files hold them. */
export function* typedMessages(roomId: string): Generator<{ entry: string; text: string; at: number }> {
	const dir = createPersistentAgentInstance(roomId).runtimePiSessionsDir();
	const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.endsWith(".jsonl")) : [];
	for (const name of files) {
		for (const line of fs.readFileSync(path.join(dir, name), "utf-8").split("\n")) {
			if (!line.includes('"user"')) continue;
			try {
				const entry = JSON.parse(line);
				if (entry?.type === "message" && typeof entry.id === "string") yield { entry: entry.id, text: typedIn(entry.message), at: Number(entry.message?.timestamp ?? Date.parse(entry.timestamp)) || 0 };
			} catch {
				// a line cut short holds no message
			}
		}
	}
}

/**
 * Keeps where these notes were told, before their words are erased. Inside the caller's save lock. It throws what the
 * disk throws, and nothing is deleted then. Said twice, a place is kept once.
 */
export function keepPlacesForgotten(roomId: string, notes: ReadonlyArray<{ texts: readonly string[]; at: number }>): void {
	if (isSharedServer() || notes.length === 0) return;
	const { told: before, archived } = keptOf(roomId);
	const told = [...before];
	const seen = new Set(told.map((place) => JSON.stringify([place.entry, place.sentences])));
	for (const { entry, text } of typedMessages(roomId)) {
		for (const { texts, at } of notes) {
			const sentences = [...new Set(texts.flatMap((note) => sentencesThatSay(text, note)))].sort((a, b) => a - b);
			const key = JSON.stringify([entry, sentences]);
			if (sentences.length === 0 || seen.has(key)) continue;
			seen.add(key);
			told.push({ at, entry, sentences });
		}
	}
	if (told.length > before.length) save(roomId, told, archived);
}

/** Keeps these places and archived notes too, each once. Inside the caller's save lock; it throws what the disk throws. */
export function addForgotten(roomId: string, told: readonly ToldPlace[], archived: readonly ArchivedPlace[]): void {
	const kept = keptOf(roomId);
	const once = <T>(before: readonly T[], more: readonly T[]) => {
		const seen = new Set(before.map((each) => JSON.stringify(each)));
		return [...before, ...more.filter((each) => { const key = JSON.stringify(each); return seen.has(key) ? false : seen.add(key); })];
	};
	const now = { told: once(kept.told, told), archived: once(kept.archived, archived) };
	if (now.told.length > kept.told.length || now.archived.length > kept.archived.length) save(roomId, now.told, now.archived);
}
