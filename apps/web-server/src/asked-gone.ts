// "Bitte vergiss alles zu Rautner", answered with "Verstanden" and nothing else: the note on Rautner stayed.
//
// The room deletes with memory_forget, and one that ends its answer without it is told so (forget-unmet.ts). Where it still
// doesn't, or an answer broke off, the person's word holds all the same: the learn that reads their message takes the notes on the
// matter out, as it takes out any other, with its line in the chat and Undo. And it writes no new one from what stood above.
//
// Only where the message asks for everything about a matter it names, and nothing speaks against it: the room didn't run
// the forget, which may have ended with an Undo or a no; it didn't ask back or say that it kept something; the person didn't
// take it back; and no long text above holds the matter, which "delete everything about prices" may mean.

import { asksForNoTrace, EVERYTHING, matterNamed, ofWhatItKnows } from "./forget-everything.js";
import { asksBackAboutIt, asksToForgetTold } from "./forget-unmet.js";
import type { LearnOp } from "./memory-learn-prompt.js";
import type { ToldWithIt } from "./told-with-it.js";
import { tokenize } from "./memory-search-index.js";
import { handedOver } from "./own-words.js";
import { SENTENCE_ENDS } from "./sentence-ends.js";
import { isShort, saysItsShortOnes, shortNames } from "./short-names.js";
import { tellingWords } from "./note-provenance.js";
import { WEEKDAY_OF } from "./years-in-notes.js";

export interface AskedGone { ref: string; at: number; /** The sentence that asks. */ ask: string; /** The words that name the matter. */ words: string[]; /** Its names of two words or more, "Odile Brandt". */ names: string[][]; /** One name alone, which the notes give to more than one: "Odile Brandt", "Odile Frey". */ shared?: true }
type Said = { ref: string; who: string; text: string; typed?: string };

/** Of the ask, in the next message: "actually, keep it". */
const TAKEN_BACK = /(?<!\p{L})(?:keep (?:it|them|that|the note)|never ?mind|undo|don['’]t (?:delete|forget) (?:it|that)|leave it|put it back|behalt\p{L}* (?:es|das|sie)|doch nicht|lass (?:es|das)|(?:mach|nimm) (?:das|es) (?:rückgängig|zurück)|garde(?:z)?-(?:le|la|les)|laisse(?:z)? tomber|déjalo|guárdalo|lascia stare|tienilo|deixa (?:estar|ficar)|afinal não|laat maar|toch niet)(?!\p{L})/iu;
const KEPT_IT = /(?<!\p{L})(?:(?:I(?:['’]ve| have)?|have) kept|keep(?:ing)? (?:it|them|the note)|(?:habe|bleibt|bleiben)(?: \p{L}+){0,4} (?:behalten|gespeichert|erhalten)|j['’]ai gardé|he guardado|ho tenuto|mantive|guardei|heb (?:ik )?(?:\p{L}+ )?bewaard)(?!\p{L})/iu;
const LONG_ANSWER_CHARS = 600;

const wordsOf = (text: string) => [...new Set(tokenize(text).filter((token) => token.length >= 3 || /^\p{N}+$/u.test(token)))];
const sentencesOf = (text: string) => text.split(SENTENCE_ENDS).map((sentence) => sentence.trim()).filter(Boolean);
/** What kind of matter it is, beside its name: a note on Marlow seldom says "case" again. */
const KIND = new Set(tokenize("case cases deal job project matter topic company firm client customer mr mrs ms dr frau herr herrn familie fall sache thema projekt firma auftrag mandat kunde kundin monsieur madame affaire projet société señor señora caso asunto proyecto empresa signor signora progetto azienda senhor senhora assunto projeto processo mevrouw meneer zaak bedrijf"));
/** Words that name no matter without its kind: of "the new job" only "new" was left, and every note with a "new" in it went. */
const PLAIN = new Set(tokenize("new old last latest next other current former first second big small main whole neu neue neuen neuer neues alt alte alten alter altes letzte letzten nächste nächsten andere anderen aktuelle aktuellen grosse grossen große großen kleine kleinen nouveau nouvel nouvelle ancien ancienne dernier dernière prochain prochaine autre petit petite grand grande nuevo nueva viejo vieja último última próximo próxima otro otra nuovo nuova vecchio vecchia ultimo ultima prossimo prossima altro altra novo nova antigo antiga outro outra nieuwe oude laatste volgende andere"));
/** Every word of the matter stands in the text; of a long one, all but one. */
const tellsOf = (text: string, words: readonly string[]) => {
	const said = tokenize(text);
	// "Runas Schulden" are Runa's.
	const there = new Set([...said, ...said.map((word) => word.replace(/(?<=\p{L}{3})s$/u, ""))]);
	const long = words.filter((word) => !isShort(word));
	// A short name is what tells it from the others: it always has to be there.
	return words.length > 0 && saysItsShortOnes(text, words)
		&& long.filter((word) => there.has(word) || there.has(word.replace(/(?<=\p{L}{3})s$/u, ""))).length >= (long.length > 3 ? long.length - 1 : long.length);
};

const isCapital = (word: string | undefined): word is string => word !== undefined && /^\p{Lu}[\p{L}'’-]+$/u.test(word);
/** A capital word that is no weekday ("a Quinta Velar") and no kind of matter. */
export const isName = (word: string | undefined): word is string => isCapital(word) && !WEEKDAY_OF.has(word.toLowerCase()) && !WEEKDAY_OF.has(`${word.toLowerCase()}-feira`) && !tokenize(word).some((token) => KIND.has(token));
/** Whether a text on a matter of one word that the ask writes as a name does so too: "mark overdue invoices in red" is not on Mark, nor "220 cm lang" on Frau Lang. */
const writtenSo = (text: string, ask: AskedGone): boolean => {
	const matter = matterNamed(ask.ask).split(" ").filter((word) => tokenize(word).some((token) => ask.words.includes(token)));
	if (matter.length !== 1 || !isName(matter[0])) return true;
	return tellsOf((text.match(/\p{Lu}[\p{L}\p{N}'’-]*/gu) ?? []).join(" "), ask.words);
};
/** The names in the matter of an ask that are two words or more. */
export function namesIn(sentence: string): string[][] {
	const runs: string[][] = [];
	let run: string[] = [];
	for (const word of [...matterNamed(sentence).split(" "), ""]) {
		if (isCapital(word) && (run.length === 0 || sentence.includes(`${run.at(-1)} ${word}`))) { run.push(word); continue; }
		if (run.length > 1) runs.push(run);
		run = isCapital(word) ? [word] : [];
	}
	return runs;
}
/** What stands before a name and is none: an article, a title, a small word at the start of a sentence. */
export const NO_NAME = /^(?:The|A|An|My|Our|For|With|From|To|And|But|If|When|Mrs?|Ms|Miss|Dr|Prof|Der|Die|Das|Den|Dem|Für|Mit|Von|Bei|Und|Wenn|Frau|Herrn?|O|As|Os|Na|No|Da|Do|Com|Para|Se|Quando|Le|La|Les|Pour|Avec|Chez|El|Los|Las|Con|Il|Per|De|Het|Voor|Met|Van)$/u;
// "Die Treppe Imfeld": German writes things with a capital too, and "Treppe" there is no Anna Imfeld. A thing not in here
// ("Die Pergola Imfeld") is left to the AI that reads the note beside its message (told-with-it.ts).
const THING = /^(?:Angebot|Anlage|Anfrage|Auto|Bad|Balkon|Baustelle|Besprechung|Bestellung|Boden|Brief|Budget|Dach|Dossier|Einbau|Entwurf|Fenster|Garage|Garten|Haus|Heizung|Keller|Konto|Küche|Lieferung|Mail|Offerte|Plan|Rechnung|Schrank|Sitzung|Termin|Treppe|Tür|Umbau|Unterlagen|Vertrag|Werkstatt|Wohnung|Zahlung|Zimmer)$/u;
/** Whether `part` of a name stands in the text, and whether somebody else has it there too: "Odile Frey", "Thomas Brandt". */
function partIn(text: string, part: string, name: readonly string[]): "theirs" | "another's" | null {
	const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*|[^\s\p{L}\p{N}]+/gu) ?? [];
	const bare = (word: string | undefined) => word?.replace(/['’]s$|['’]$/u, "");
	const isPart = (word: string | undefined) => word !== undefined && name.some((each) => bare(word) === each || (word === `${each}s` && each.length > 2));
	let found: "theirs" | null = null;
	for (const [at, word] of words.entries()) {
		if (bare(word) !== part && word !== `${part}s`) continue;
		const other = [words[at - 1], /['’]s$/u.test(word) ? undefined : words[at + 1]].some((beside) => isName(beside) && !isPart(beside) && !NO_NAME.test(beside) && !THING.test(beside));
		if (other) return "another's";
		found = "theirs";
	}
	return found;
}
/**
 * Whether a text is on the matter. "Odile wants dark oak" is on Odile Brandt where the message it comes from says the whole
 * name and nobody else in either has a part of it. With no such message it stays: it may be another Odile, and
 * the room, told of the note at once (forget-unmet.ts), can ask.
 */
export function isOn(text: string, ask: AskedGone, from: () => string): boolean {
	// Which of the two is meant is read from what they said (told-with-it.ts), never guessed here.
	if (ask.shared) return false;
	if (tellsOf(text, ask.words) && writtenSo(text, ask)) return true;
	return ask.names.some((name) => {
		if (!name.filter(isName).some((part) => partIn(text, part, name) !== null)) return false;
		const said = from();
		const parts = name.filter(isName).map((part) => partIn(text, part, name));
		if (!parts.includes("theirs") || parts.includes("another's")) return false;
		return said.includes(name.join(" ")) && !name.filter(isName).some((part) => partIn(said, part, name) === "another's");
	});
}

/** Whether a text names somebody by two words, neither of them the matter's: "Selma Roth", never "Kaspar Imfeld" or "Pergola Imfeld". */
export function namesSomebodyElse(text: string, matter: readonly string[]): boolean {
	const other = (word: string) => isName(word) && !NO_NAME.test(word) && !THING.test(word) && !tokenize(word).some((token) => matter.includes(token) || matter.includes(token.replace(/s$/u, "")));
	return [...text.matchAll(/(?<![\p{L}\p{N}])(?=(\p{Lu}[\p{L}'’-]+) (\p{Lu}[\p{L}'’-]+))/gu)].some((pair) => other(pair[1]!) && other(pair[2]!));
}

/** Whether the notes give the one name asked about to more than one. */
function isShared(sentence: string, notes: readonly string[]): boolean {
	const name = matterNamed(sentence);
	if (!isName(name)) return false;
	const surnames = new Set(notes.flatMap((note) => [...note.matchAll(/[\p{L}'’-]+/gu)].flatMap((word, at, all) => { const next = all[at + 1]; return word[0] === name && next && note[next.index - 1] === " " && next.index === word.index + word[0].length + 1 && isName(next[0]) && !THING.test(next[0]) ? [next[0]] : []; })));
	return surnames.size > 1;
}

/** The asks of a part that everything about a matter be gone, which no forget has run for. `forgetRan`: the messages one ran for. `after`: what the person wrote below the part. */
export function askedGone(said: readonly Said[], { forgetRan, after = [], notes = [] }: { forgetRan: ReadonlySet<string>; after?: readonly string[]; notes?: readonly string[] }): AskedGone[] {
	return said.flatMap((item, at) => {
		if (item.who !== "person" || forgetRan.has(item.ref)) return [];
		const typed = item.typed ?? item.text;
		const asks = sentencesOf(handedOver(typed).own).filter((sentence) => (asksForNoTrace(sentence) || (EVERYTHING.test(sentence) && asksToForgetTold(sentence).length > 0)));
		if (asks.length === 0) return [];
		// Nor what a text says that they hand over to be translated or answered (own-words.ts).
		const lines = typed.split(/\n+/).filter((line) => /\p{L}/u.test(line));
		const below = said.slice(at + 1);
		const next = below.findIndex((each) => each.who === "person");
		const answer = below.slice(0, next < 0 ? undefined : next).filter((each) => each.who === "assistant").map((each) => each.text).join("\n");
		const theirNext = next < 0 ? after[0] : below[next]!.typed ?? below[next]!.text;
		if (KEPT_IT.test(answer) || asksBackAboutIt(answer, asks) || (theirNext !== undefined && theirNext.length <= 160 && TAKEN_BACK.test(theirNext))) return [];
		const above = said.slice(0, at).reverse().find((each) => each.who === "assistant")?.text ?? "";
		return asks.flatMap((sentence) => {
			const short = shortNames(sentence, matterNamed(sentence), (word) => tokenize(word).some((token) => KIND.has(token)));
			const all = [...wordsOf(matterNamed(sentence)).filter((word) => !short.some((each) => each.endsWith(` ${word}`))), ...short];
			const named = all.filter((word) => !KIND.has(word));
			// "Frau Klein" is a name all the same.
			const asName = new Set(matterNamed(sentence).split(" ").filter(isName).flatMap((word) => tokenize(word)));
			const words = named.some((word) => !PLAIN.has(word) || asName.has(word)) ? named : all;
			if (words.length === 0) return [];
			const mayMeanAText = !ofWhatItKnows(sentence) && !SAYS_FORGET.test(sentence);
			// A long message holds a pasted text more often than not, and the mail in it may say "please forget all about it" to somebody else: there the person's own ask stands on the first line or the last.
			if (typed.length > LONG_ANSWER_CHARS && ![lines[0], lines.at(-1)].some((line) => line?.includes(sentence))) return [];
			if (mayMeanAText && ((above.length > LONG_ANSWER_CHARS && tellsOf(above, words)) || typed.length > LONG_ANSWER_CHARS)) return [];
			return [{ ref: item.ref, at, ask: sentence, words, names: namesIn(sentence), ...(isShared(sentence, notes) ? { shared: true as const } : {}) }];
		});
	});
}
const SAYS_FORGET = /(?<!\p{L})(?:forget|vergiss\p{L}*|vergess\p{L}*|oubli\p{L}*|olvid\p{L}*|dimentic\p{L}*|scord\p{L}*|esque[cç]\p{L}*|verge[et]\p{L}*)(?!\p{L})/iu;

/** `from`: the words of the person's message a note comes from (note-message.ts); none where it isn't known. */
type Note = { id: string; text: string; topic: string; from?: () => string; /** Read as on the matter, though it doesn't name it (told-with-it.ts). */ goesToo?: true; /** What stays of it, on somebody else (somebody-elses-part.ts). */ rest?: string };
/** Whether a message names the matter in one of its sentences. */
const names = (message: string, ask: AskedGone): boolean => sentencesOf(message).some((sentence) => tellsOf(sentence, ask.words));

/** The notes and the reply's own new ones that don't name the matter, but come from a message above the ask that does. And those that name it beside somebody else: there only a part may go. */
export function toldWithIt(ops: readonly LearnOp[], asks: readonly AskedGone[], said: readonly Said[], notes: readonly Omit<Note, "topic">[]): ToldWithIt[] {
	const of = (id: string, text: string, message: string, may: readonly AskedGone[], before = true): ToldWithIt[] => {
		const by = may.find((ask) => isOn(text, ask, () => message));
		if (by) return before && namesSomebodyElse(text, by.words) ? [{ id, text, message, ask: by.ask, names: true }] : [];
		const ask = may.find((each) => names(message, each) || (each.shared && names(text, each)));
		return ask ? [{ id, text, message, ask: ask.ask }] : [];
	};
	const held = asks.length === 0 ? [] : notes.flatMap((note) => of(note.id, note.text, note.from?.() ?? "", asks));
	const written = ops.flatMap((op, n) => {
		if (op.op !== "add") return [];
		const hers = said.flatMap((item, at) => (item.who === "person" && op.sources.includes(item.ref) ? [{ at, text: item.typed ?? item.text }] : []));
		return hers.flatMap((item) => of(newId(n), op.text, item.text, asks.filter((ask) => item.at < ask.at), hers.length === op.sources.length && asks.some((ask) => hers.every((each) => each.at < ask.at)))).slice(0, 1);
	});
	return [...written, ...held];
}
/** A new note of the reply, by its place in it. */
export const newId = (n: number): string => `new-${n + 1}`;

/** The notes that go, each with the ask it goes by. */
const goneBy = <N extends Omit<Note, "topic">>(asks: readonly AskedGone[], notes: readonly N[]) => new Map(notes.flatMap((note) => { const ask = asks.find((each) => isOn(note.text, each, note.from ?? (() => "")) || ((note.goesToo === true || note.rest !== undefined) && names(`${note.text}\n${note.from?.() ?? ""}`, each))); return ask ? [[note.id, { note, ask }] as const] : []; }));

/** The notes an ask below leaves: the others are shown to no further call. */
export const notesLeft = <N extends Omit<Note, "topic">>(notes: readonly N[], asks: readonly AskedGone[]): N[] => { const gone = goneBy(asks, notes); return notes.filter((note) => !gone.has(note.id)); };

/**
 * What the person told below such an ask stays, without the matter. "The team meeting is on Thursday now" changed the one note
 * that held the meeting and the layoffs, and went with it: it becomes a note of its own, where it says nothing of the old one
 * that they didn't say again. And "Teresa, the plumber of the Quinta Velar, works on Tuesdays" names the matter once more:
 * the messages of such ops are in `again`, to be asked for without anything of the matter in view (told-not-noted.ts).
 */
export function toldAfterGone(ops: readonly LearnOp[], asks: readonly AskedGone[], said: readonly Said[], notes: readonly Note[]): { ops: LearnOp[]; again: string[] } {
	if (asks.length === 0) return { ops: [...ops], again: [] };
	const gone = goneBy(asks, notes);
	const again = new Set<string>();
	const everything = () => said.map((item) => item.typed ?? item.text).join("\n") + [...gone.values()].map(({ note }) => `\n${note.text}\n${note.from?.() ?? ""}`).join("");
	const kept = ops.flatMap((op): LearnOp[] => {
		if (!("text" in op)) return [op];
		const old = op.op === "change" ? gone.get(op.id) : undefined;
		const ask = old?.ask ?? asks.find((each) => isOn(op.text, each, everything));
		if (!ask) return [op];
		const sources = op.sources.filter((ref) => said.findIndex((item) => item.ref === ref) > ask.at);
		if (sources.length === 0) return [op];
		const hers = said.slice(ask.at + 1).filter((item) => item.who === "person").map((item) => item.typed ?? item.text).join("\n");
		const theirs = new Set(tellingWords(hers));
		const saysMore = (old !== undefined && tellingWords(op.text).some((word) => !theirs.has(word) && tellingWords(old.note.text).includes(word))) || (isOn(op.text, ask, everything) && !tellsOf(hers, ask.words) && !ask.names.some((name) => name.filter(isName).some((part) => partIn(hers, part, name) !== null)));
		if (!saysMore) return old ? [{ op: "add", topic: old.note.topic, text: op.text, sources, personal: op.personal, ...(op.lasting === undefined ? {} : { lasting: op.lasting }) }] : [op];
		for (const ref of sources) {
			const at = said.findIndex((item) => item.ref === ref);
			const told = said.slice(ask.at + 1, at + 1).reverse().find((item) => item.who === "person");
			if (told) again.add(told.ref);
		}
		return [];
	});
	return { ops: kept, again: [...again] };
}

/** What a learn does for them: the notes on the matter go, and none is written from what was said up to the ask. A note of an open question or a way of working is one like any other. */
export function withoutAskedGone(ops: readonly LearnOp[], asks: readonly AskedGone[], said: readonly Said[], notes: readonly Omit<Note, "topic">[]): LearnOp[] {
	if (asks.length === 0) return [...ops];
	const gone = goneBy(asks, notes);
	const placeOf = new Map(said.map((item, at) => [item.ref, at]));
	const sourcesOf = (op: LearnOp) => () => said.filter((item) => op.sources.includes(item.ref)).map((item) => item.typed ?? item.text).join("\n");
	const left = ops.filter((op) => {
		if (op.op !== "add" && gone.has(op.id)) return false;
		// Said again below the ask, it is told anew. The ask itself tells nothing.
		return !("text" in op) || !asks.some((ask) => isOn(op.text, ask, sourcesOf(op)) && op.sources.every((ref) => (placeOf.get(ref) ?? -1) <= ask.at));
	});
	return [...left, ...[...gone].map(([id, { note, ask }]) => ({ op: "remove" as const, id, sources: [ask.ref], asked: true as const, ...(note.rest === undefined ? {} : { rest: note.rest }) }))];
}
