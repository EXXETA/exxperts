/** A plain "no" in the languages the rooms' notes are most in. Without Italian "mai", which is a month in German. */
export const SAYS_NO = /(?<!\p{L})(?:not|no|never|none|nothing|cannot|without|kein\p{L}{0,2}|nicht|nichts|nie|niemals|ohne|ne|n|pas|jamais|aucune?|sans|nunca|ning[uú]n\p{L}?|sin|non|nessun\p{L}?|senza|não|nenhum\p{L}?|sem|niet|geen|nooit|zonder)(?!\p{L})|n['’]t(?!\p{L})/iu;

/** Words that hold a statement back or bound it: taken out alone, what stays says more than the note did, or the opposite. */
const BOUNDS = /^(?:not|no|never|none|nothing|cannot|without|only|just|hardly|barely|except|unless|until|kein\p{L}{0,2}|nicht|nichts|nie|niemals|ohne|nur|erst|kaum|außer|bis|pas|jamais|aucune?|sans|seulement|sauf|jusqu|nunca|ning[uú]n\p{L}?|sin|solo|s[oó]lo|excepto|hasta|non|nessun\p{L}?|senza|solamente|tranne|fino|não|nenhum\p{L}?|sem|apenas|exceto|até|niet|geen|nooit|zonder|alleen|behalve|tot)$/iu;
/** Words that go with them: "does not", "no longer", "n't" as its letters. */
const BESIDE = /^(?:does|do|did|is|are|was|were|has|have|had|will|would|can|could|should|must|longer|more|any|yet|at|all|t|doesn|don|didn|isn|aren|wasn|weren|hasn|haven|hadn|won|wouldn|couldn|shouldn|mehr|noch|ne|n|d|de|plus|que|más|mais|più|meer)$/iu;

/** Whether these words, taken out of a sentence, are its "not", "only" or "until" and nothing else. */
export function onlyBounds(words: string): boolean {
	const each = words.match(/\p{L}+|\p{N}+/gu) ?? [];
	return each.some((word) => BOUNDS.test(word) || /^(?:does|do|did|is|are|was|were|has|have|had|wo|would|could|should)n$/iu.test(word)) && each.every((word) => BOUNDS.test(word) || BESIDE.test(word));
}

/** A "not" whose verb may stand on either side of it: "kommt nicht", "komt niet". */
const NOT_BEHIND = /^(?:nicht|nie|niemals|niet|nooit|pas|jamais)$/iu;
/** The "not" words that say no of what follows them. "Without Imfeld" isn't among them: with its Imfeld gone, nothing it said no to is left. */
const NOT_BEFORE = /^(?:not|no|never|none|nothing|cannot|hardly|barely|seldom|rarely|neither|nor|kein\p{L}{0,2}|nicht|nichts|nie|niemals|kaum|selten|weder|ne|n|pas|jamais|aucune?|nunca|ning[uú]n\p{L}?|ni|no|non|nessun\p{L}?|né|não|nenhum\p{L}?|nem|niet|geen|nooit)$/iu;
/** Where what a "not" speaks of ends: at a mark, or at a word that starts another half. */
const HALF_ENDS = /[.,;:!?()\n–—]|(?<!\p{L})(?:and|but|or|so|because|und|aber|oder|sondern|weil|denn|et|mais|ou|car|y|e|pero|o|porque|ma|perché|mas|en|maar|of|want)(?!\p{L})/iu;

/**
 * Whether words taken out of a sentence take its "not" and leave what it said no to: of "Mira does not normally attend",
 * "Mira does attend". `before` and `after`: what is kept on either side, null at an end of the note.
 */
export function cutsTheNot(before: string | null, taken: string, after: string | null): boolean {
	const words = [...taken.matchAll(/\p{L}+/gu)];
	const isNt = (at: number) => /^t$/iu.test(words[at]![0]) && /n['’]$/iu.test(taken.slice(0, words[at]!.index));
	return words.some((word, at) => {
		const says = isNt(at) || NOT_BEFORE.test(word[0]);
		if (says && after !== null && !HALF_ENDS.test(taken.slice(word.index + word[0].length)) && /^[^\p{L}\p{N}.,;:!?()\n–—]*[\p{L}\p{N}]/u.test(after) && !HALF_ENDS.test(/^[^\p{L}\p{N}]*[\p{L}\p{N}]+/u.exec(after)?.[0] ?? "")) return true;
		return NOT_BEHIND.test(word[0]) && before !== null && !HALF_ENDS.test(taken.slice(0, word.index)) && /[\p{L}\p{N}][^\p{L}\p{N}.,;:!?()\n–—]*$/u.test(before);
	});
}
