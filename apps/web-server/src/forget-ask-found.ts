// "Please forget what I told you about Clara", and the room says "I'm not deleting that note".
//
// The forget takes the person's own words that ask for it, so that no page or file can ask in their place. A small AI
// gave the note's words there, was refused, and told the person no. Where their message does ask, and every note named is
// one the ask may mean, as the app finds them by itself, or holds a name they said, their message is the request.

import type { MemoryDocument, MemoryEntry } from "./memory-entries.js";
import { asksToForget, asksToForgetTold, asShown, notesAskedFor, notesHoldingAName } from "./forget-unmet.js";
import { notesToForget } from "./persistent-room-forget-tool.js";
import { SENTENCE_ENDS } from "./sentence-ends.js";
import { isSharedServer } from "./server-hooks.js";

const sentencesAsking = (typed: readonly string[]) => typed.flatMap((text) => text.split(SENTENCE_ENDS)).map((sentence) => sentence.trim()).filter(asksToForget);

/** The person's words that ask, for a call that gave others as theirs; undefined where the notes it names are not plainly what they ask about. */
export function askFound(doc: MemoryDocument, typed: readonly string[], quotes: readonly string[]): string | undefined {
	const ask = sentencesAsking(typed).join(" ");
	const named = ask && quotes.length > 0 ? notesToForget(doc, quotes, ask) : undefined;
	if (!named || named.ids.length === 0 || named.unclear.length > 0 || named.unnamed.length > 0) return undefined;
	const meant = new Set([...notesAskedFor(doc, typed), ...notesHoldingAName(doc, typed, true)].map((note) => note.text));
	return doc.topics.flatMap((topic) => topic.entries).filter((entry) => named.ids.includes(entry.id)).every((entry) => meant.has(asShown(entry).text)) ? ask : undefined;
}

/** Words as compared, without marks or case. */
const bare = (text: string): string => ` ${(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;
const WHOLE_NOTE_WORDS = 4;
/**
 * The quotes with each that runs on past a note given as that note: a small AI quoted its own old answer, "Clara will be
 * in Lisbon from March. I'm ready to support her.", for the note "Clara will be in Lisbon from March". Only where a note
 * that holds a name from the ask stands in it word for word, and no note is what the quote says.
 */
export function quotesCutToNotes(doc: MemoryDocument, typed: readonly string[], quotes: readonly string[]): string[] {
	const notes = notesHoldingAName(doc, typed, true).map((note) => ({ text: note.text, words: bare(note.text) })).filter((note) => note.words.trim().split(" ").length >= WHOLE_NOTE_WORDS);
	return quotes.flatMap((quote) => {
		const said = bare(quote);
		const held = notes.some((note) => note.words === said) ? [] : notes.filter((note) => said.includes(note.words) && !notes.some((other) => other !== note && other.words !== note.words && other.words.includes(note.words) && said.includes(other.words)));
		return held.length > 0 ? held.map((note) => note.text) : [quote];
	});
}

/** Whether a note a learn takes out goes on their ask to forget it: `typed` is what the messages it rests on say. */
export function askedToForget(doc: MemoryDocument, entry: MemoryEntry, typed: readonly string[]): boolean {
	const asks = isSharedServer() ? [] : typed.filter((text) => asksToForgetTold(text).length > 0);
	return asks.length > 0 && notesAskedFor(doc, asks).some((note) => note.text === asShown(entry).text);
}

/** For a refused call whose person does ask: the words to give. "" where they don't. */
export function askToCopy(typed: readonly string[]): string {
	const ask = sentencesAsking(typed)[0];
	return ask ? ` Their words were: "${ask}" The note is still there. Call this again now with them as request.` : "";
}
