// "Forget everything about Ottoline Brask", and a note on Ottoline Frey.
//
// A forget takes the notes the room names, once the person's own words ask for one. Which notes those are is the room's
// to say, and a small AI may name one on somebody of the same first name. Such a note is held back: the room asks first.

import { isName, namesIn, NO_NAME } from "./asked-gone.js";
import { asksToForget } from "./forget-unmet.js";
import { SENTENCE_ENDS } from "./sentence-ends.js";
import { tokenize } from "./memory-search-index.js";

const bare = (word: string | undefined): string => (word ?? "").replace(/['’]s$|['’]$/u, "");
/** "Brask", "Brask's", "Brasks", "Brask-Meier" and "B." are all Brask. */
const isPart = (word: string, part: string): boolean => bare(word) === part || word === `${part}s` || word.startsWith(`${part}-`) || word.endsWith(`-${part}`) || (word.length === 1 && part.startsWith(word));

/** What a note may start with before the surname, and is no first name: "Neighbour Brask", "Call Brask". Any other capital there may be one, and asking costs a question. */
const NO_FIRST_NAME = /^(?:Neighbou?rs?|Family|Landlord|Landlady|Tenant|Client|Customer|Colleague|Friend|Boss|Doctor|Dentist|Lawyer|Teacher|Plumber|Call|Phone|Ask|Tell|Pay|Meet|Meeting|Visit|Email|Invoice|Lunch|Dinner|Nachbar(?:in|n)?|Familie|Vermieter(?:in)?|Mieter(?:in)?|Kund(?:e|in)|Kolleg(?:e|in)|Freund(?:in)?|Chef(?:in)?|Arzt|Ärztin|Zahn(?:arzt|ärztin)|Anwalt|Anwältin|Lehrer(?:in)?|Voisine?|Famille|Vecin[oa]|Familia|Vicin[oa]|Famiglia|Vizinh[oa]|Família|Buur(?:man|vrouw)?)$/u;

/** What stands behind it is a thing: "eine Pergola", "the Pergola". Not "die": some say "die Anna". */
const BEFORE_A_THING = /^(?:ein(?:e[rnms]?)?|an?|the|une?|una|uno|uma?|een)$/iu;

/**
 * "Pergola Imfeld" may be a Petra Imfeld to code, and "The pergola must stand by 12 June" stayed for it when all about
 * Kaspar Imfeld was to go. The message the note was made from tells: it names Kaspar Imfeld and nobody else of either
 * name, and "Pergola" stands there as a thing, or not at all.
 */
function isAThing(word: string, name: readonly string[], message: string): boolean {
	const words = message.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*|[^\s\p{L}\p{N}]+/gu) ?? [];
	if (!name.every((part) => words.some((each) => isPart(each, part)))) return false;
	const people = words.filter((each, at) => isName(each) && !NO_NAME.test(each) && !name.some((part) => isPart(each, part)) && (isPart(words[at + 1] ?? "", name.at(-1)!) || words[at - 1] === name[0]));
	const there = words.flatMap((each, at) => (bare(each) === bare(word) ? [at] : []));
	return people.length === 0 && (there.length === 0 || there.some((at) => BEFORE_A_THING.test(words[at - 1] ?? "")));
}

/**
 * Whether a note is on somebody else who shares a name with the one the person asks about: "Ottoline" stands before
 * another surname, or "Brask" behind another first name, and Ottoline Brask stands nowhere in it. A note that holds
 * something else the ask names is what they mean. `from`: the message the note was made from, "" where none is known.
 */
export function onSomebodyElse(typed: readonly string[], note: string, from: () => string = () => ""): boolean {
	const asks = typed.flatMap((text) => text.split(SENTENCE_ENDS)).filter(asksToForget);
	const names = asks.flatMap(namesIn);
	if (names.length === 0) return false;
	const words = note.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*|[^\s\p{L}\p{N}]+/gu) ?? [];
	const others = (at: number, name: readonly string[]) => isName(words[at]) && !NO_NAME.test(words[at]!) && !name.some((part) => isPart(words[at]!, part));
	let message: string | undefined;
	const person = (at: number, name: readonly string[]) => others(at, name) && !isAThing(words[at]!, name, (message ??= from()));
	const shares = names.filter((name) => {
		const first = name[0]!, last = name.at(-1)!;
		if (name.every((part) => words.some((word) => isPart(word, part)))) return false;
		return words.some((word, at) => (word === first && person(at + 1, name)) || (isPart(word, last) && at > 0 && !NO_FIRST_NAME.test(words[at - 1]!) && person(at - 1, name)));
	});
	if (shares.length === 0 || names.some((name) => name.every((part) => words.some((word) => isPart(word, part))))) return false;
	const ofNames = new Set(names.flat().flatMap((part) => tokenize(part)));
	const said = new Set(tokenize(note));
	return !asks.flatMap((ask) => ask.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).some((word) => isName(word) && tokenize(word).some((token) => !ofNames.has(token) && said.has(token)));
}
