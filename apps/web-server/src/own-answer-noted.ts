// "Best customers 2025: C-1103, C-1047, C-1061", noted as if the person had said it.
//
// They had asked who the three best are. The file was long, no answer came, and the note-taker answered the question
// itself, with the first three rows it saw, naming the question as the message that says so. A note named to the
// person's messages alone passes as theirs (whose-word.ts), so its figures are held against what they wrote: figures that
// stand only in something the room read, under words the read text doesn't have, are an answer nobody gave.

import { noteValueTokens } from "./memory-duplicates.js";
import { tellingWords, THEN_ASKS } from "./note-provenance.js";
import { plainDays } from "./said-in-passing.js";
import { onTheirWord, type SaidRow, tells } from "./whose-word.js";

/** An order to look, beside those a sentence can open with that `tells` knows: it asks, and tells nothing. */
const LOOK = /^\P{L}*(?:(?:please|bitte|and|now|und|jetzt)[, ]+)*(?:read|open|look|get|pick|name|count|sort|rank|search|lies|öffne|schau\p{L}*|such\p{L}*|nenn\p{L}*|zähl\p{L}*|lis|lisez|regarde\p{L}*|cherche\p{L}*|lee|abre|busca|mira|leggi|apri|cerca|guarda|lê|leia|abra|procura|lees|zoek|kijk)(?!\p{L})/iu;

/** Whether the person tells something of what the note says, beside what they ask for: "The supplier we chose is the one in the mail." */
function tellsOfIt(typed: string, words: ReadonlySet<string>): boolean {
	return typed.split(THEN_ASKS).some((sentence) => !LOOK.test(sentence) && tells(sentence) && tellingWords(sentence).some((word) => words.has(word)));
}

/**
 * Whether `text` is the note-taker's own answer out of what the room read. `before`: the note it would take the place of;
 * `sources`: the rows it named, `rows`: the chat they are from. Only a note named to the person's messages alone: one
 * that names the page or the answer is judged by onTheirWord. A fact in the read text's own words stays.
 */
export function ownAnswer(text: string, before: string | undefined, sources: readonly SaidRow[], rows: ReadonlyArray<SaidRow & { text: string }>): boolean {
	if (sources.length === 0 || sources.some((row) => row.who !== "person")) return false;
	const known = new Set(noteValueTokens([before ?? "", ...rows.flatMap((row) => (row.who === "person" ? [plainDays(row.typed ?? row.text)] : []))].join("\n")));
	const values = noteValueTokens(text).filter((value) => !known.has(value));
	const read = values.length === 0 ? [] : rows.filter((row) => row.who === "read" && noteValueTokens(row.text).some((value) => values.includes(value)));
	if (read.length === 0) return false;
	const words = new Set(tellingWords(text).filter((word) => word.length > 1 && !/\d/.test(word)));
	const there = new Set(read.flatMap((row) => tellingWords(row.text)));
	if (words.size === 0 || [...words].filter((word) => !there.has(word)).length * 2 < words.size) return false;
	return !sources.some((row) => tellsOfIt(row.typed ?? "", words)) && !onTheirWord(text, before, [...sources, ...read], rows);
}
