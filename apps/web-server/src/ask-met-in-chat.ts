// A note on somebody else that went with "Forget everything about Odile Brandt".
//
// The room had deleted what it was asked to, in the answer itself, and said which notes. The learn that read the chat
// afterwards may take out a note on the person's word, and the ask was their word: with nothing to hold it to the
// matter, "Teresa the plumber comes on Tuesdays" could go too, and no answer named it. An ask the room has met is no
// reason to take out a note that shares no word with it, and neither is a question asked beside it.

import { isName, NO_NAME } from "./asked-gone.js";
import { asksToForget } from "./forget-unmet.js";
import { tokenize } from "./memory-search-index.js";
import { near } from "./only-the-name.js";
import { ASKING_WORDS } from "./persistent-room-forget-tool.js";
import { SENTENCE_ENDS } from "./sentence-ends.js";
import { tells } from "./whose-word.js";
import { isMonthOrWeekday } from "./years-in-notes.js";

interface Row { typed?: string; text: string; /** The forgets the room ran for this message. */ asksToForget?: readonly string[]; /** The last of them found no note, */ forgotNothing?: boolean; /** and whether any took one. */ forgotSome?: true; /** The words those took. */ forgot?: readonly string[] }

const met = (row: Row): boolean => !!row.asksToForget?.length && (!row.forgotNothing || !!row.forgotSome);

/** Whether a note would be taken out on nothing but an ask that was met without it. `on`: the person's messages that take it out; `rows`: the part. */
export function onlyOnAnAskMet(note: string, on: readonly Row[], rows: readonly Row[]): boolean {
	if (on.length === 0 || !rows.some(met)) return false;
	const said = new Set(tokenize(note));
	return on.every((row) => (row.typed ?? row.text).split(SENTENCE_ENDS).every((sentence) =>
		asksToForget(sentence) ? met(row) && !tokenize(sentence).some((word) => said.has(word) && !ASKING_WORDS.has(word)) : !tells(sentence)));
}

/** All of a matter is to go: "that whole story with Corrigan", "everything you have on him", "den ganzen Streit". */
export const ALL_OF_IT = /(?<!\p{L})(?:everything|anything|all (?:of it|that|about|you|I)|whole|entire(?:ly)?|completely|altogether|never (?:brought|said|told|mentioned)|alles|ganz\p{L}*|komplett\p{L}*|vollständig\p{L}*|nie wieder|tout\p{L}*|entière?\p{L}*|complètement|tod[oa]s?|enter[oa]|completamente|por completo|tutt[oaie]|inter[oa]|completamente|tud[o]|inteir[oa]|hele|helemaal|volledig|niets)(?!\p{L})/iu;
const namesIn = (text: string): string[] => [...text.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}'’-]+/gu)].map(([word]) => word.replace(/['’]s?$/u, "")).filter((word) => isName(word) && !NO_NAME.test(word));

const NOT = /(?<!\p{L})(?:not?|never|none|nothing|\p{L}+n['’]t|nicht|nichts|nie|kein\p{L}*|pas|rien|jamais|nada|nunca|non|niente|mai|não|niet|niets|geen)(?!\p{L})/iu;
const SAID = /^(?:said|told|mentioned|gesagt|erzählt|erwähnt|dit|raconté|dicho|contado|detto|raccontato|dito|gezegd|verteld)$/iu;
/**
 * "Forget what I said about my sister moving to Lisbon" was met, and a small AI noted "I said nothing about my sister
 * moving to Lisbon": every word that tells something stood in the note that went. Not where they said a "not" of their own
 * with it, which may be how it is now: "Forget that Clara moves, she isn't moving".
 */
function saysOnlyWhatWent(note: string, on: readonly Row[]): boolean {
	const theirs = on.map((row) => row.typed ?? row.text).join("\n");
	const went = tokenize(on.flatMap((row) => row.forgot ?? []).join("\n"));
	const told = (note.match(/\p{L}[\p{L}'’]*|\p{N}+/gu) ?? []).filter((word) => (word.length >= 3 || /\p{N}/u.test(word)) && tokenize(word).length > 0 && !ASKING_WORDS.has(word.toLowerCase()) && !NOT.test(word) && !SAID.test(word));
	return told.length > 0 && !NOT.test(theirs) && told.every((word) => went.some((each) => near(word, each)));
}

/**
 * Whether a new note only brings back what its own message had the room forget: "I'd like you to wipe that whole story with
 * Corrigan" became "They had a beer with Corrigan and the trouble is settled". `on`: the messages it rests on. One that names
 * somebody the notes that went didn't is on something else.
 */
export function bringsBackTheForgotten(note: string, on: readonly Row[]): boolean {
	if (on.length === 0 || !on.every((row) => row.forgotSome)) return false;
	if (saysOnlyWhatWent(note, on)) return true;
	if (!on.every((row) => ALL_OF_IT.test(row.typed ?? row.text))) return false;
	const gone = new Set(on.flatMap((row) => (row.forgot ?? []).flatMap(namesIn)).filter((name) => !isMonthOrWeekday(name.toLowerCase())));
	// The first word of a sentence has a capital in any case, and a month or a weekday always. In the message it is a name where it has one within a sentence.
	const inside = new Set(on.flatMap((row) => [...(row.typed ?? row.text).matchAll(/(?<=[\p{L}\p{N},]\s)\p{Lu}[\p{L}'’-]+/gu)].map(([word]) => word)));
	const names = note.replace(/^\s*[-*]\s+/, "").split(SENTENCE_ENDS).flatMap((sentence) => namesIn(sentence).filter((name, at) => gone.has(name) || (!isMonthOrWeekday(name.toLowerCase()) && !(at === 0 && !inside.has(name) && sentence.trim().startsWith(name)))));
	return names.length > 0 && names.every((name) => gone.has(name) || gone.has(name.replace(/s$/u, "")));
}
