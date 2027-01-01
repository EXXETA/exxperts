// "Forget everything about project QZ": a name of one or two letters, or a figure behind what it counts, says which one is
// meant. Words that short are left out where a text's words are compared, as most of them are "of" and "in", and of this
// ask only "project" was left, which every project's note holds.

/** The small words of the languages the rooms are most used in: one of these is a name only in capitals, "IT". */
const SMALL = new Set((
	"a i o u y e è é à ä ah am an as at be by do eh go he hi if in is it me mr ms my no of oh on or re so st to up us we vs " +
	"ab da du eh er es im ja ob um wo zu " +
	"au ça ce ci de dr du en et eu il je la le lu ma me ne ni nu on ou où sa se si su ta te tu un va vu " +
	"al el lo mi os se sé si sí su te ti tu tú un ya yo " +
	"ai ci da di fa gl ha ho io la le lì ma mi ne né sa se sì su ti tu un va vi " +
	"ao as às do em eu já lá nó nu os ou pô se só te um " +
	"af de el en er ga ik is je ma me na nu of om op pa te tv u we ze zo zn " +
	"b c d f g h j k l m n p q r s t v w x z"
).split(/\s+/));
/** In capitals too these name nothing. */
const SAID_SO = /^(?:OK|PS|AM|PM|TV|DR|MR|MS|ST|NB)$/;
const wordsIn = (text: string): string[] => text.match(/[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu) ?? [];

/**
 * The short names in an ask, for `saysShort`. `matter`: what the ask is about, without the words of asking
 * (matterNamed). `kind`: whether a word only says what sort of thing it is, as "project" does.
 */
export function shortNames(sentence: string, matter: string, kind: (word: string) => boolean): string[] {
	const named = wordsIn(matter);
	const found = named.flatMap((word, at) => {
		const before = named[at - 1];
		// "Project 7", "block A": the figure or the letter alone stands in many notes.
		if (/^\p{N}{1,3}$|^\p{L}$|^(?:\p{L}\p{N}|\p{N}\p{L})$/u.test(word)) return before !== undefined && (/^\p{Lu}/u.test(word) || (/^\p{N}/u.test(word) && kind(before))) ? [`${before} ${word}`] : [];
		return word.length === 2 && !SMALL.has(word.toLowerCase()) && !SAID_SO.test(word.toUpperCase()) ? [word.toLowerCase()] : [];
	});
	// Written all in capitals, a sentence tells nothing by them.
	const capitals = /\p{Ll}/u.test(sentence) ? wordsIn(sentence).filter((word) => /^\p{Lu}{2}$/u.test(word) && SMALL.has(word.toLowerCase()) && !SAID_SO.test(word)) : [];
	// "Block A.": an article before nothing is a name.
	const letters = [...sentence.matchAll(/(?<!\p{L})(\p{L}{3,}) (\p{Lu})(?=\s*(?:$|[.,;:!?]))/gu)].flatMap(([whole, , letter]) => (letter === "I" ? [] : [whole]));
	return [...new Set([...found, ...capitals, ...letters])];
}

/** Whether the text holds every short name among an ask's words: each says which one is meant. */
export const saysItsShortOnes = (text: string, words: readonly string[]): boolean => words.every((word) => !isShort(word) || saysShort(text, word));
/** Whether a word of an ask is one of these, and not one that `tokenize` gives. */
export const isShort = (word: string): boolean => word.length <= 2 || word.includes(" ");
/** Whether a text holds it: "it" is no "IT", and "7 chairs" is not project 7. */
export function saysShort(text: string, short: string): boolean {
	if (short.includes(" ")) {
		const [before, name] = short.split(" ") as [string, string];
		return wordsIn(text).some((word, at, all) => word === name && all[at - 1]?.toLowerCase() === before.toLowerCase());
	}
	return wordsIn(text).some((word) => { const bare = word.replace(/['’]\p{L}+$/u, ""); return /\p{Lu}/u.test(short) ? bare === short : bare.toLowerCase() === short; });
}
