// "Crane driver for the Pergola Imfeld: Selma Roth, phone 555 01 77", and the person asks to forget everything about Imfeld.
//
// Such a note names the matter and went with it, and with it the one place that held Selma Roth's number. It holds two
// things, so only the words on the matter go. Which words those are the AI says that takes the notes (told-with-it.ts), or
// the room's own (persistent-room-forget-tool.ts). Neither writes anything new: what stays is the note with words left out.

import { type AskedGone, askedGone, isOn, namesSomebodyElse } from "./asked-gone.js";
import { tokenize } from "./memory-search-index.js";
import type { ToldWithIt, Verdict } from "./told-with-it.js";
import { SENTENCE_ENDS } from "./sentence-ends.js";
import { wordsTakenOut } from "./words-taken-out.js";

/** A phone number of seven digits or more, or an address for mail; never a day such as 2027-06-12. */
const WAY_TO_REACH = /[^\s@]+@[^\s@]+\.\p{L}{2,}|(?<![\p{L}\p{N}])\+?(?!\d{4}-\d{2}-\d{2})\d(?:[ ()./-]{0,2}\d){6,}(?!\p{N})/u;

/** The words that stay of a note, where they are its own with some left out, still name somebody else and say nothing of the matter. */
function theirPart(note: string, rest: string, matter: readonly string[], onTheMatter: (text: string) => boolean): string | null {
	const kept = rest.replace(/^\s*[-*]\s+/, "").replace(/\s+/g, " ").trim();
	return kept !== "" && wordsTakenOut(note, kept) !== null && namesSomebodyElse(kept, matter) && !tokenize(kept).some((word) => matter.includes(word)) && !onTheMatter(kept) ? kept : null;
}

/** "… for the pergola", up to the next comma or the end. */
const FOR_A_THING = /\s+(?:for|für|pour|para|per)\s+(?:(?:the|a|an|his|her|their|die|das|den|der|dem|eine?n?|le|la|les|une?|el|los|las|una?|il|lo|gli|os?|as?|uma?)\s+)?(\p{L}[\p{L}-]+)(?=\s*(?:[,;:.(]|$))/giu;
/** A note without "for the pergola", where the pergola is told in the same sentence as the matter: "Selma Roth drives the crane, phone …". */
function withoutItsThing(note: string, message: string, matter: readonly string[]): string | null {
	const beside = new Set(message.split(SENTENCE_ENDS).map((sentence) => tokenize(sentence)).filter((words) => words.some((word) => matter.includes(word))).flat());
	const less = note.replace(FOR_A_THING, (whole, thing: string) => (tokenize(thing).some((word) => beside.has(word)) ? "" : whole));
	return less === note ? null : less;
}

/**
 * What becomes of each note told with a matter. A part stays only where it is the note's own words, on somebody else, with
 * nothing of the matter left in it. A note that says how to reach somebody else and doesn't name the matter goes on no
 * AI's word: it stays, and the chat's line names it.
 */
export function settledVerdicts(each: readonly ToldWithIt[], verdicts: ReadonlyMap<string, Verdict>, asks: readonly AskedGone[]): Map<string, Verdict> {
	return new Map(each.map((one): [string, Verdict] => {
		const said = verdicts.get(one.id) ?? "unclear";
		const words = asks.filter((ask) => ask.ask === one.ask).flatMap((ask) => ask.words);
		if (typeof said !== "string") {
			const rest = theirPart(one.text, said.rest, words, (text) => asks.some((ask) => isOn(text, ask, () => one.message)));
			return [one.id, rest !== null ? { rest } : one.names ? "goes" : "unclear"];
		}
		if (one.names) return [one.id, "goes"];
		if (said === "stays" || !namesSomebodyElse(one.text, words) || !WAY_TO_REACH.test(one.text)) return [one.id, said];
		const less = withoutItsThing(one.text, one.message, words);
		const rest = less === null ? null : theirPart(one.text, less, words, () => false);
		return [one.id, rest !== null ? { rest } : "unclear"];
	}));
}

/** Whether a note the room deletes whole, asked to forget everything about a matter, names somebody else. */
export function holdsAnothersPart(typed: readonly string[], note: string): boolean {
	const asks = askedGone(typed.map((text, at) => ({ ref: `M${at + 1}`, who: "person" as const, text, typed: text })), { forgetRan: new Set() });
	return asks.length > 0 && asks.every((ask) => namesSomebodyElse(note, ask.words));
}

const LITTLE = String.raw`(?:the|a|an|his|her|their|our|my|die|das|den|der|dem|des|eine?[nmrs]?|unsere?n?|von|vom|of|at|bei|beim|le|la|les|l['’]|une?|de|du|d['’]|chez|el|los|las|una?|del|il|lo|gli|di|della|os?|as?|uma?|do|da)`;
/** "… for the pergola of Kaspar Imfeld", with what comes after it: the end of a clause, or the verb. */
const FOR_IT = new RegExp(String.raw`\s+(?:for|für|pour|para|per)((?:\s+${LITTLE})?\s+)((?:\p{L}[\p{L}'’-]*\s+){0,5}?\p{L}[\p{L}'’-]*)(?=\s*(?:[,;:.(]|$)|\s+(?:is|was|will|drives|comes|has|ist|war|wird|hat|fährt|kommt|macht|est|sera|es|será|è|sarà|é)\s)`, "giu");
const LITTLE_ALONE = new RegExp(`^${LITTLE}$`, "iu");
const NAMED = /(?<![\p{L}\p{N}])(?=(\p{Lu}[\p{L}'’-]+ \p{Lu}[\p{L}'’-]+))/gu;

/**
 * The part of a note that says how to reach somebody else, where the room took the whole of it with a matter all the
 * same: told that "Crane driver for the pergola: Selma Roth, phone …" holds her number too, a small AI deleted it in two
 * chats of ten. `rest`: the note without what it says of the matter, or, where that can't be told, their name and number.
 * "stays": neither can be cut out, and the note doesn't name the matter. Null where there is no such part, where the
 * person names them as well, or where the note names the matter and only the AI can tell the two apart.
 */
export function wayToReachIn(typed: readonly string[], note: string, message: () => string): { rest: string } | "stays" | null {
	const reach = WAY_TO_REACH.exec(note);
	if (!reach || !holdsAnothersPart(typed, note)) return null;
	const asks = askedGone(typed.map((text, at) => ({ ref: `M${at + 1}`, who: "person" as const, text, typed: text })), { forgetRan: new Set() });
	const matter = [...new Set(asks.flatMap((ask) => ask.words))];
	const theirs = [...note.matchAll(NAMED)].map((each) => ({ name: each[1]!, end: each.index + each[1]!.length })).filter((each) => namesSomebodyElse(each.name, matter));
	const asked = new Set(typed.flatMap((text) => tokenize(text)));
	if (theirs.length === 0 || theirs.some((each) => tokenize(each.name).some((word) => asked.has(word)))) return null;
	const beside = new Set(message().split(SENTENCE_ENDS).map((sentence) => tokenize(sentence)).filter((words) => words.some((word) => matter.includes(word))).flat());
	const onIt = (word: string) => LITTLE_ALONE.test(word) || tokenize(word.replace(/['’]s?$/u, "")).every((each) => matter.includes(each) || matter.includes(each.replace(/s$/u, "")) || beside.has(each));
	const less = note.replace(FOR_IT, (whole, _little: string, words: string) => (words.split(/\s+/).every(onIt) && !theirs.some((each) => words.includes(each.name)) ? "" : whole));
	// "Selma Roth, phone 555 01 77": the last name before the number, and the word that says what the number is.
	const near = theirs.filter((each) => each.end <= reach.index).at(-1);
	const label = near && /\p{L}[\p{L}-]*\.?:?\s*$/u.exec(note.slice(near.end, reach.index))?.[0];
	const short = near ? `${near.name}, ${label ?? ""}${reach[0]}` : "";
	const rest = (less === note ? null : theirPart(note, less, matter, () => false)) ?? (WAY_TO_REACH.test(note.slice(reach.index + reach[0].length)) ? null : theirPart(note, short, matter, () => false));
	if (rest !== null && rest.includes(reach[0])) return { rest };
	return tokenize(note).some((word) => matter.includes(word)) ? null : "stays";
}
