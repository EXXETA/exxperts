// "Forget that my sister Clara is moving", with one note on a Clara there: "Clara Meier is our accountant".
//
// The two share the name and nothing else, and a small AI took the note for the one that was meant. Such a note is held
// back as one on somebody else is (forget-somebody-else.ts): the room says what it holds and asks. A question too many
// costs less than a wrong note gone. Where the name is all they said, or they want everything about it gone, the name is enough.

import { NO_NAME, namesIn } from "./asked-gone.js";
import { EVERYTHING, asksForNoTrace, matterNamed } from "./forget-everything.js";
import { asksToForget, namesAsked } from "./forget-unmet.js";
import type { MemoryEntry } from "./memory-entries.js";
import { guessLanguage, tokenize } from "./memory-search-index.js";
import { ASKING_WORDS } from "./persistent-room-forget-tool.js";
import { SENTENCE_ENDS } from "./sentence-ends.js";
import { tells } from "./whose-word.js";

const WORDS = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
/** What stands behind it says why, and need not be in the note: "Forget Clara, she has left." */
const REASON = /[,;:–—]\s+|\s(?=(?:because|weil|denn|parce que|porque|perché|omdat)\s)/u;
/** "The tea and Berlin": two things, and the name is all they say of one. Not "Clara and where she is moving to". */
const AND = /\s(?:and|or|und|oder|et|ou|y|e|ed|en|of)\s/iu;
const SAYS_MORE_OF_IT = /(?<!\p{L})(?:she|hers?|he|his|him|they|their|them|its?|where|when|sie|er|ihr\p{L}*|sein\p{L}*|wo\p{L}*|wann|elle|ils?|ses|son|sa|leur\p{L}*|où|quand|ella|él|sus?|dónde|cuándo|lei|lui|suoi?|sue|suas?|seus?|ela|ele|dove|quando|onde|ze|hij|haar|zijn|hun|waar|wanneer)(?!\p{L})/iu;
/** "Dass ich nach Berlin ziehe" is on the person, and "Moves to Berlin" may be too: in two languages no word tells. */
const OF_MYSELF = /(?<!\p{L})(?:dass ich|que (?:je|j['’]|yo|eu)|che io|dat ik)(?!\p{L})(?!.{0,20}(?:gesagt|erzählt|dit|raconté|dicho|detto|verteld))/iu;
const OF_MYSELF_EN = /(?<!\p{L})that I(?:['’]m|['’]ve)?(?!\p{L})(?! (?:told|said|mentioned))/iu;
const NUMBER = /^(?:numbers?|phone|mobile|telephone|(?:telefon|handy)?nummern?|telefon|numéro|téléphone|número|teléfono|numero|telefono|telefone|telefoonnummer)$/iu;
const bare = (word: string): string => word.replace(/['’]\p{L}*$/u, "");
const plain = (word: string): string => bare(word).toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
const stem = (word: string): string => plain(word).replace(/(?<=\p{L}{3})(?:ing|ed|es|en|er|e|s|t)$/u, "");

/** "moving" and "moves", "Zahlung" and "Zahlungen", "Rautner's" and "Rautner": near enough to be about the same. */
export function near(a: string, b: string): boolean {
	const [one, two] = [plain(a), plain(b)];
	if (one === two || stem(a) === stem(b)) return true;
	let same = 0;
	while (same < one.length && one[same] === two[same]) same++;
	return same >= 4 && same * 10 >= Math.min(one.length, two.length) * 7;
}
const wordsOf = (text: string): string[] => text.match(WORDS) ?? [];
const shares = (text: string, words: readonly string[]): boolean => { const there = wordsOf(text); return words.some((word) => there.some((each) => near(word, each))) || (words.some((word) => NUMBER.test(bare(word))) && /\d(?:[\s./-]?\d){4}/u.test(text)); };

/** The sentences of the note's message that say most of what it says: a message may tell of two people. */
function toldIn(message: string, note: string): string {
	const said = wordsOf(note), counted = message.split(SENTENCE_ENDS).map((sentence) => ({ sentence, held: said.filter((word) => shares(sentence, [word])).length }));
	const most = Math.max(0, ...counted.map((each) => each.held));
	return most === 0 ? "" : counted.filter((each) => each.held === most).map((each) => each.sentence).join(" ");
}

/** Whether a note has nothing of what they ask to forget but a name. `from`: the message the note was made from, "" where none is known. */
export function sharesOnlyTheName(typed: readonly string[], note: string, from: () => string): boolean {
	let message: string | undefined;
	let only = false;
	for (const ask of typed.flatMap((text) => text.split(SENTENCE_ENDS)).filter(asksToForget)) {
		const clause = ask.split(REASON).find((part) => asksToForget(part) && matterNamed(part) !== "") ?? ask;
		const isNamed = (word: string) => namesAsked(`about ${word}`).names.length > 0;
		const capitals = (note.match(/\p{Lu}[\p{L}\p{N}'’-]*/gu) ?? []).filter((word) => !NO_NAME.test(word) && isNamed(word)).join(" ");
		// Typed all in small letters, a name is one where the note writes it so.
		const names = namesAsked(clause).capital ? [...new Set((clause.match(/(?<=\S\s*)\p{Lu}[\p{L}\p{N}'’-]{2,}/gu) ?? []).map(bare))].filter(isNamed) : wordsOf(matterNamed(clause)).filter((word) => word.length >= 3);
		const inNote = names.filter((name) => shares(capitals, [name]));
		if (inNote.length === 0) continue;
		if (EVERYTHING.test(clause) || asksForNoTrace(clause)) return false;
		if (OF_MYSELF.test(clause) ? guessLanguage(note) === "en" : OF_MYSELF_EN.test(clause) && guessLanguage(note) === "de") return false;
		const parts = clause.split(AND);
		if (parts.length > 1 && !SAYS_MORE_OF_IT.test(clause) && parts.some((part) => { const words = wordsOf(matterNamed(part)); return words.length > 0 && words.every((word) => inNote.some((name) => near(name, word))); })) return false;
		// "Odile Brandt" is one name, though the note says Odile alone.
		const whole = new Set([...inNote, ...namesIn(clause).filter((name) => name.some((part) => inNote.some((each) => near(each, part)))).flat()].map(plain));
		const rest = wordsOf(matterNamed(clause)).filter((word) => !whole.has(plain(word)) && !NO_NAME.test(word) && tokenize(word).some((token) => token.length >= 3 && !ASKING_WORDS.has(token)));
		if (rest.length === 0 || shares(note, rest) || shares(toldIn((message ??= from()), note), rest)) return false;
		only = true;
	}
	return only;
}

/** Those of the notes that have only a name in common with the ask. Their messages are read once, and only for notes that don't settle it themselves. */
export function onlyByName(typed: readonly string[], entries: readonly MemoryEntry[], messagesOf: (of: readonly MemoryEntry[]) => readonly string[]): string[] {
	const open = entries.filter((entry) => sharesOnlyTheName(typed, entry.text, () => ""));
	if (open.length === 0) return [];
	let from: readonly string[] = [];
	// A chat that can't be read tells nothing of its notes: the room asks.
	try { from = messagesOf(open); } catch { /* as above */ }
	return open.filter((entry, at) => sharesOnlyTheName(typed, entry.text, () => from[at] ?? "")).map((entry) => entry.id);
}

/** Whether a learn would take a note out on nothing but such an ask: `on`, the messages it takes it out on, tell nothing beside it. */
export const goesOnTheNameAlone = (on: readonly string[], note: string, from: () => string): boolean =>
	on.length > 0 && on.every((text) => text.split(SENTENCE_ENDS).every((sentence) => asksToForget(sentence) || !tells(sentence))) && sharesOnlyTheName(on, note, from);
