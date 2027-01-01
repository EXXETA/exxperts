// The message a note came from, for the page to go to (GET /api/persistent-agents/:id/memory/entries/:entryId/message):
// a note carries the parts of the chat it rests on (note-provenance.ts), and of the person's messages in them the one that
// says most of the note's words is meant, the newest where several say as much. A part with no message of theirs, as a
// file read for them, leads to the message that asked. Null: it stands in no part of the chat the room shows, as after a
// Forget. Read only when asked for, from the room's files; nothing is kept.

import type { FoundMessage } from "./find-view.js";
import { type ChatPart, chatParts, entryOfItem, isMessageAt } from "./forget-messages.js";
import { messageIn } from "./message-first-line.js";
import { type NotePart, parseNoteParts, tellingWords } from "./note-provenance.js";
import { oneChatOn } from "./one-chat-switch.js";
import { createPersistentAgentInstance, getPersistentAgentRuntimeState } from "./persistent-agent-store.js";
import type { ThreadItem } from "./thread-items-by-id.js";

/** A message the page folds (Message.tsx): in it the words themselves are shown. */
const isLong = (text: string): boolean => text.length > 400 || text.split("\n").length > 6;

export type NoteMessage = Pick<FoundMessage, "roomId" | "threadId" | "itemId" | "from" | "text" | "marks">;

/** The places of the person's messages in a stretch, else of the last one before it. */
function askedIn(part: ChatPart, range: NotePart): number[] {
	const first = part.placeOf.get(range.first), last = part.placeOf.get(range.last);
	if (first === undefined && last === undefined) return [];
	const places: number[] = [];
	for (let at = first ?? 0; at <= (last ?? part.path.length - 1); at += 1) if (isMessageAt(part, at)) places.push(at);
	for (let at = (first ?? 0) - 1; at >= 0 && places.length === 0; at -= 1) if (isMessageAt(part, at)) places.push(at);
	return places;
}

/** The sentence that says most of the note, as the page looks for it in a long message. */
function sentenceOf(text: string, words: ReadonlySet<string>): string {
	const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((sentence) => sentence.trim()).filter(Boolean);
	return sentences.reduce((best, sentence) => (said(sentence, words) > said(best, words) ? sentence : best), sentences[0] ?? "");
}
const said = (text: string, words: ReadonlySet<string>): number => tellingWords(text).filter((word) => words.has(word)).length;

/** No lock. */
export const messageOfNote = (roomId: string, note: NoteFrom): NoteMessage | null => found(roomId, [note])[0]?.message ?? null;
/** No lock. For each note the whole words of its message; none where it stands nowhere. A room's chats are read once for all of them. */
export const messageWordsOfNotes = (roomId: string, notes: readonly NoteFrom[]): string[] => found(roomId, notes).map((each) => each?.whole ?? "");

interface NoteFrom { text: string; parts?: string }
type Found = { score: number; whole: string; message: NoteMessage };

function found(roomId: string, notes: readonly NoteFrom[]): Array<Found | null> {
	const sought = notes.map((note) => { const ranges = parseNoteParts(note.parts); return { ranges, words: new Set(tellingWords(note.text)), owed: new Set(ranges), best: null as Found | null }; });
	const threadId = getPersistentAgentRuntimeState(roomId).activeThreadId;
	if (!threadId || sought.every((note) => note.ranges.length === 0)) return sought.map(() => null);
	for (const part of chatParts(roomId, threadId, createPersistentAgentInstance(roomId).rootDir)) {
		// An earlier conversation shows above this one only in a one-chat room.
		if (part.holder !== threadId && !oneChatOn(roomId)) continue;
		let theirs: Array<{ entry: string; item: ThreadItem; text: string }> | null = null;
		for (const note of sought) {
			if (note.owed.size === 0) continue;
			const places = new Set<number>();
			for (const range of note.ranges) {
				if (range.conversationId !== part.holder) continue;
				for (const at of askedIn(part, range)) places.add(at);
				if (part.placeOf.has(range.first)) note.owed.delete(range);
			}
			const wanted = new Set([...places].map((at) => part.path[at]!.id));
			if (wanted.size === 0) continue;
			theirs ??= [...part.items].reverse().flatMap((item) => {
				const message = item.kind === "user" ? messageIn(item) : null;
				return message?.from === "person" ? [{ entry: entryOfItem(part, item) ?? "", item, text: message.text }] : [];
			});
			for (const { entry, item, text: whole } of theirs) {
				if (!wanted.has(entry)) continue;
				const score = said(whole, note.words);
				if (note.best && score <= note.best.score) continue;
				const text = isLong(whole) ? sentenceOf(whole, note.words) : "";
				note.best = { score, whole, message: { roomId, threadId, itemId: String(item.id), ...(part.holder !== threadId ? { from: part.holder } : {}), text, marks: text ? [[0, text.length]] : [] } };
			}
		}
		if (sought.every((note) => note.owed.size === 0)) break;
	}
	return sought.map((note) => note.best);
}
