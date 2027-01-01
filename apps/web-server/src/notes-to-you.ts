// A note as the person it is about reads it: "Your payslips come from Arvo Pay", where the memory file and the AI read
// "Mia's payslips come from Arvo Pay". The file keeps the name, since "your" would be the AI's there, and it keeps a day
// as it is searched and compared by (memory-shown-words.ts daysInWords). So nothing a note says is lost, an old note
// reads as well as a new one, and no note is written again for it.
//
// Only what is sure to be the person changes. A name that is a word or a place too stays, and so does one beside another
// name, in quote marks, or where the sentence would need another verb. "Your" and "you" only in English.
//
// Pure, for the page and the server.

import { daysInWords, daysSaid, withoutMarks } from "./memory-shown-words.js";
import { nameIsAWordToo } from "./name-in-notes.js";
import { languageByLetters, likelyLanguage } from "./written-language.js";

/** What the person is called; empty where nobody is known. */
export type ReaderNames = readonly string[];
/** A stretch the reader sees in other words than the file's. */
interface Swap {
	from: string;
	to: string;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LETTER = "[\\p{L}\\p{N}_-]";
/** Words after a name that begin no verb: "Mia and Lea", "Mia from the choir", "Mia, 34". */
const NO_VERB = "(?:and|or|&|of|in|at|on|to|for|from|with|by|as|who|whose|whom|that|which|the|a|an|plus|und|oder|aus|von|vom|bei|beim|mit|für|der|die|das|dessen|deren|als|zu|y|o|e|u|de|del|con|que|en|para|por|et|ou|du|des|avec|qui|dont|pour|di|da|dal|della|che|per|com|do|dos|van|met|voor|uit|bij|het|een)";
/** What "the person" does. Anything else may be said of another person: "the person at the desk". */
const PERSON_DOES = "(?:(?:also|always|never|now|often|usually|currently|already|still|only|mostly) )?(?:is|has|was|does|goes|will|would|can|could|may|must|did|had|built|made|wrote|bought|sold|began|grew|went|took|gave|got|left|knows|says|wants|needs|likes|loves|prefers|lives|works|speaks|plans|uses|runs|owns|studies|teaches|plays|eats|drinks|drives|travels|pays|earns|enjoys|dislikes|hates|avoids|hopes|expects|considers|thinks|keeps|sends|gets|sees|visits|worked|lived|studied|moved|started|decided|planned|wanted|asked)(?!\\p{L})";
/** Words that say who a thing goes to, comes from or is with, so that a name right after them is no subject. */
const TOWARDS = "(?:to|for|with|from|about|without|beside|behind|before|after|between|near|against|by|of)";
const PLURAL_HERE = "(?=\\s+and\\s+\\p{Lu})";

/** The note's parts outside quote marks: what is quoted keeps every word. */
const QUOTED = /"[^"\n]*"|“[^”\n]*”|„[^“”\n]*[“”]|«[^»\n]*»|`[^`\n]*`/g;

const begins = (text: string, at: number) => /(?:^|[.!?;:\n])[\s*+-]*$/u.test(text.slice(0, at));
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The stretches of a note that speak of its reader, each with the words for them, in the order they stand. */
function swapsOf(text: string, names: ReaderNames): Array<Swap & { at: number }> {
	const called = [...new Set(names.map((name) => name.trim()).filter((name) => name && /^\p{Lu}/u.test(name) && !nameIsAWordToo(name)))].sort((a, b) => b.length - a.length);
	const quoted = [...text.matchAll(QUOTED)].map((match) => [match.index, match.index + match[0].length] as const);
	const free = (at: number) => !quoted.some(([from, to]) => at >= from && at < to);
	const english = (languageByLetters(text) ?? likelyLanguage(text) ?? "English") === "English";
	const found: Array<Swap & { at: number }> = [];
	const take = (form: RegExp, to: (match: RegExpExecArray) => string | null) => {
		for (const match of text.matchAll(form)) {
			const at = match.index, end = at + match[0].length;
			const said = free(at) && !found.some((swap) => at < swap.at + swap.from.length && end > swap.at) ? to(match as RegExpExecArray) : null;
			if (said !== null) found.push({ at, from: match[0], to: said });
		}
	};
	if (called.length > 0) {
		// Not a part of a longer name: "Mia Keller" and "Anna Mia" are others, "Mia's Bakery" is a firm.
		const name = `(?<!${LETTER}|\\p{Lu}(?:[\\p{L}'’-]*|\\.)\\s)(?:${called.map(escaped).join("|")})`;
		if (english) take(new RegExp(`${name}(?:['’]s|(?<=s)['’])(?=\\s+\\p{Ll})`, "gu"), (match) => (begins(text, match.index) ? "Your" : "your"));
		if (english) take(new RegExp(`${name}${PLURAL_HERE}`, "gu"), (match) => (begins(text, match.index) ? "You" : null));
		// "Mia lives in Bern" is "Lives in Bern", in any language: the way every note about the person reads.
		take(new RegExp(`${name}\\s+(?!${NO_VERB}(?!\\p{L}))(\\p{Ll}[\\p{L}'’-]*)`, "gu"), (match) => (begins(text, match.index) ? capital(match[1]!) : null));
		if (english) take(new RegExp(`(?<=(?<!\\p{L})${TOWARDS}\\s)(?:${called.map(escaped).join("|")})(?!${LETTER}|['’]|\\s+\\p{Lu}|\\s*[&/@])`, "gu"), () => "you");
	}
	if (english) {
		take(/(?<!\p{L})[Tt]he person['’]s(?=\s+\p{Ll})/gu, (match) => (begins(text, match.index) ? "Your" : null));
		take(new RegExp(`(?<!\\p{L})[Tt]he person\\s+(${PERSON_DOES})`, "gu"), (match) => (begins(text, match.index) ? capital(match[1]!) : null));
		// "The plan passes to the person then", with nothing after it that says which person.
		take(new RegExp(`(?<=(?<!\\p{L})${TOWARDS}\\s)the person(?=\\s*(?:$|[.,;)\\n])|\\s(?:then|now|too|again|first|directly)(?!\\p{L}))`, "gu"), () => "you");
	}
	return found.sort((a, b) => a.at - b.at);
}

function swapped(text: string, names: ReaderNames): { words: string; swaps: Swap[] } {
	let words = "", from = 0;
	const swaps = swapsOf(text, names);
	for (const swap of swaps) {
		words += text.slice(from, swap.at) + swap.to;
		from = swap.at + swap.from.length;
	}
	return { words: words + text.slice(from), swaps };
}

/** A note's words for the person it is about. `names`: what they are called. */
export const toItsPerson = (text: string, names: ReaderNames, now = new Date()): string => daysInWords(swapped(text, names).words, now);

/**
 * Words the person changed in a field that showed a note as they read it, as the file keeps them: where they left a
 * stretch as it was shown, the note's own name and day stand there again. `note`: the note as it stands in the file.
 */
export function asTheFileSays(note: string, typed: string, names: ReaderNames, now = new Date()): string {
	const plain = note.split("\n").map(withoutMarks).join("\n");
	const { words, swaps } = swapped(plain, names);
	const days = daysSaid(words, now);
	let out = typed;
	for (const each of [swaps, days]) {
		let after = 0;
		for (const { from, to } of each) {
			const at = new RegExp(`(?<!${LETTER})${escaped(to)}(?!${LETTER})`, "u").exec(out.slice(after));
			if (!at) continue;
			const start = after + at.index;
			out = out.slice(0, start) + from + out.slice(start + to.length);
			after = start + from.length;
		}
	}
	return out;
}
