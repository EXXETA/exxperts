// What an AI writes to itself in a note, taken out before the note is saved.
//
// Asked to write "Thursday" as a date, one AI kept "(2026-12-24 is not stated; the text only says Thursday)" in the note.
// The person reads that in their memory and in answers later. Only a bracket that speaks of the text, the chat's dates or
// what they don't state goes, or of whether to write "he" or "she" ("(interessato/a non indicato; usare la forma neutra)"),
// and only where nobody in the chat wrote it. So does a part of one that keeps a corrected mistake: "(first called Lena
// Hofer in error)" puts the wrong name back beside the right one. And "as he says himself", in any of these languages:
// it adds nothing, and tells a man from a woman where nobody did.

import type { LearnChatItem, LearnOp } from "./memory-learn-prompt.js";

const BRACKET = /\s*\(([^()]*)\)/g;
const TO_ITSELF = /\bnot (?:stated|specified|given in the (?:text|chat))\b|\bthe (?:text|chat|message)s? (?:only )?(?:says?|states?|gives?)\b|\b(?:message|chat)(?:'s)? date\b|\bper (?:the )?(?:message|chat|text)\b|\bassum(?:ed|ing) from\b/i;
/** The rule not to guess who is a man or a woman, talked over in the note. */
const ON_THE_FORM = /(?<!\p{L})(?:(?:gender|geschlecht|genere|género|gênero|genre) (?:(?:is|was|ist|è|es|é|est) )?(?:not|non|no|não|nicht|unknown|unstated|unclear|unbekannt|unklar|inconnu)|(?:forma?|forme) (?:neutr|gen[eé]ric)\p{L}*|(?:neutrale?|gender-neutral) (?:form|wording|formulierung)|\p{L}{3,}[oer]\/(?:a|as|e|in|trice|euse) (?:non|no|not|nicht|não))(?!\p{L})/iu;
const AS_THEY_SAY = /(?:,\s*|\s+)(?:come (?:dice|afferma) (?:lui|lei)|como (?:dice|afirma) (?:él|ella)|comme (?:il|elle) (?:le |l['’])?dit|como (?:ele|ela) diz|wie (?:er|sie) (?:selbst )?sagt|as (?:he|she) (?:says|puts it))(?:\s+(?:stess|mism|mesm|(?:lui|elle)-même|selbst|himself|herself)[\p{L}*@/]*)?(?=\s*(?:[.,;:!)]|$))/giu;

/** "(annotato 2026-12-23)": the memory knows when a note was made. */
const WHEN_NOTED = /^\s*(?:noted|recorded|notiert|vermerkt|annotat[oa]|anotad[oa]|notée?|genoteerd)\s*(?:on|am|il|el|le|em|op)?\s*:?\s*[\d./-]{6,10}\s*$/iu;

const OF_A_MISTAKE = /(?<!\p{L})(?:in error|by mistake|mistaken(?:ly)?|erroneous(?:ly)?|wrongly|incorrectly|misspel(?:t|led)|irrtümlich|fälschlich(?:erweise)?|versehentlich|par erreur|por error|per errore|por engano|abusievelijk)(?!\p{L})/iu;

/** "The person has not said how far along he is": what nobody said is no note. Said of the person alone: that a client hasn't said yes is a fact. */
const LEFT_OPEN = /(?:^|(?<=[.!])\s+|\s*[;,–—]\s*|\s+(?=(?:but|and|aber|und|mais|et|pero|y|ma|e|mas|maar|en)\s))(?:(?:but|and|aber|und|mais|et|pero|y|ma|e|mas|maar|en)\s+)?(?:(?:the )?(?:person|user) (?:has|have|had|did)(?:n['’]t| not| never) (?:yet )?(?:said?|says?|mention(?:ed)?|specif(?:y|ied)|state[d]?|given?|told|tell)|die person hat (?:noch )?nicht (?:gesagt|erwähnt|angegeben)|la personne n['’]a pas (?:dit|précisé|mentionné)|la persona no ha (?:dicho|mencionado|especificado)|la persona non ha (?:detto|specificato|menzionato)|a pessoa não (?:disse|mencionou|especificou)|de persoon heeft niet (?:gezegd|vermeld))(?!\p{L})[^.!;]*/giu;

/** The notes a learn wrote from `items`, without the brackets in which the AI speaks of how it read them. */
export function withoutAsides(ops: readonly LearnOp[], items: readonly LearnChatItem[]): LearnOp[] {
	return ops.map((op) => {
		if (op.op !== "add" && op.op !== "change") return op;
		const theirs = (words: string) => items.some((item) => item.text.includes(words.trim()));
		const text = op.text.replace(BRACKET, (bracket, inside: string) => {
			if ((TO_ITSELF.test(inside) || ON_THE_FORM.test(inside) || WHEN_NOTED.test(inside) || ` ${inside}`.replace(AS_THEY_SAY, "") === "") && !theirs(inside)) return "";
			const parts = inside.split(/;\s*/);
			const kept = parts.filter((part) => !OF_A_MISTAKE.test(part) || theirs(part));
			return kept.length === parts.length ? bracket : kept.length === 0 ? "" : bracket.replace(inside, kept.join("; "));
		}).replace(AS_THEY_SAY, (words) => (theirs(words) ? words : "")).replace(LEFT_OPEN, (words) => (theirs(words) ? words : "")).replace(/([.!])\.$|([.!])\.(?=\s\p{Lu})/gu, (end) => (op.text.includes(end) ? end : end[0])).trim();
		return text === op.text || text === "" ? op : { ...op, text };
	});
}
