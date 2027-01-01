// Notes the person took out, for a learn that still reads what they said before.
//
// A note put in the bin leaves the person's own unread messages to be learned (memory-learn.ts
// keepAnswersSoFarOutOfLearningLocked), and one of them may say what the note said: "Actually I work from Basel" brought
// the note about Basel back on the next "Take notes now". So the learn is shown what was taken out, and when, and code
// drops a new note that says the same again from an older message. What was said after it is learned as always.
//
// A note forgotten in the chat or deleted for good has left no words to show: there the ask to forget stands in the chat
// (LEARN_FORGOTTEN_RULE). Of one deleted for good, the sentence of the chat that told it stands for it
// (forgotten-by-hand.ts).

import { broughtFrom, broughtMark } from "./memory-brought.js";
import { readChangeSaves } from "./memory-changes.js";
import type { LearnOp } from "./memory-learn-prompt.js";
import { noteValueTokens } from "./memory-duplicates.js";
import { tellingWords } from "./note-provenance.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { sentenceAt } from "./recall-forgotten.js";
import { estimateTokens } from "./token-estimate.js";

export interface TakenOut {
	id: string;
	text: string;
	/** When, in milliseconds. */
	ts: number;
	broughtFrom?: string;
}

/** The section, at most, in estimated tokens: the newest come first. */
const TAKEN_OUT_TOKENS = 600;

/** The notes the person put in the bin or took back with Undo after `since`, newest first, but for those memory holds again (`held`). */
export function takenOutSince(agentId: string, since: number, held: ReadonlySet<string>): TakenOut[] {
	const found = new Map<string, TakenOut>();
	for (const save of readChangeSaves(createPersistentAgentInstance(agentId), since).reverse()) {
		if (save.kind !== "memory-edit" || !(save.record?.entryOperation === "delete" || (save.record?.kind === "undo" && !save.record.relearn))) continue;
		for (const row of save.changes ?? []) {
			if (row.what !== "note" || !row.id || row.forgotten || !row.before || row.after || held.has(row.id) || found.has(row.id)) continue;
			const from = broughtFrom(row.before.entry);
			found.set(row.id, { id: row.id, text: row.before.entry.text.replace(/\s+/g, " ").trim(), ts: save.ts, ...(from ? { broughtFrom: from } : {}) });
		}
	}
	return [...found.values()];
}

/** What the messages of a learn tell of notes deleted for good since: the sentences themselves, as `typed` holds them. */
export function toldOfForgotten(places: ReadonlyMap<string, ReadonlyArray<{ at: number; sentences: readonly number[] }>>, said: ReadonlyArray<{ entryId: string; typed?: string }>): TakenOut[] {
	return said.flatMap(({ entryId, typed }) => (places.get(entryId) ?? []).flatMap(({ at, sentences }) => sentences.flatMap((n) => {
		const text = sentenceAt(typed ?? "", n);
		return text ? [{ id: "", text, ts: at }] : [];
	})));
}

/** What the call is told of them; nothing where there are none. `minute` writes a time as the chat's own lines do. */
export function takenOutText(taken: readonly TakenOut[], minute: (ts: number) => string): string {
	let left = TAKEN_OUT_TOKENS;
	const lines = taken.flatMap((note) => {
		const line = `- [taken out ${minute(note.ts)}${note.broughtFrom ? ` · ${broughtMark(note.broughtFrom)}` : ""}] ${note.text}`;
		left -= estimateTokens(line);
		return left < 0 ? [] : [line];
	});
	return lines.length === 0 ? "" : ["## Notes the person took out", "", "The person deleted these. A message from before that time gives none of it back: write no note that says it again, in whatever words or language. What a message after that time says is learned as always. They are no reason to change another note.", "", ...lines].join("\n");
}

/** Whether a new note says again what one taken out said: every word of it, or all but one plain word. */
function saysAgain(text: string, taken: string): boolean {
	const there = new Set(tellingWords(taken));
	const words = tellingWords(text);
	const values = new Set(noteValueTokens(text));
	const missing = words.filter((word) => !there.has(word));
	if (missing.length === 0) return words.length > 0;
	const name = new RegExp(`(?<![\\p{L}])\\p{Lu}`, "u");
	return missing.length === 1 && words.length >= 5 && !values.has(missing[0]!) && !text.split(/[^\p{L}\p{N}'’-]+/u).some((word) => word.toLowerCase() === missing[0] && name.test(word));
}

/** The ops without a new note, or a change, that says again what was taken out after all it rests on was said. `saidAt`: when each source was. */
export function withoutTakenOut(ops: readonly LearnOp[], taken: readonly TakenOut[], saidAt: (ref: string) => number | undefined): LearnOp[] {
	return ops.filter((op) => {
		if (op.op !== "add" && op.op !== "change") return true;
		const last = Math.max(...op.sources.map((ref) => saidAt(ref) ?? Infinity));
		// A change may put it into another note, beside what that says.
		const texts = op.op === "add" ? [op.text] : [op.text, ...op.text.split(/(?<=[.!?;])\s+|\n+/)];
		return !taken.some((note) => note.ts > last && texts.some((text) => saysAgain(text, note.text)));
	});
}
