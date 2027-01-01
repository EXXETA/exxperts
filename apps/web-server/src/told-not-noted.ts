// What the person told the room and no note holds.
//
// Told "My brother Joel is learning the cello." and nothing else, a room answered "Noted, …", and the smaller AI that
// takes the notes left it out in three chats of four: too small to matter, by its rules. The person counts on that word.
// So where a learn's reply names no note for a message the room answered with "noted" or "I'll remember", or for the one
// message it was asked to learn at once, that message is asked for once more, in a small call of its own. What that call
// leaves out too stays out, and where the room had promised it, the learn's line in the chat says nothing was saved.
//
// Never asked for: what was told in confidence, or what stands above an ask to forget. The learn left those out on purpose.
// But "Forget what I said about Kobler" means Kobler: a small AI dropped the cleaner's contract with it, told in the same
// message, and nobody was told. So where code is sure what the ask means and what doesn't belong to it, that part alone is
// asked for: no call is shown the matter, so none can bring it back in other words or in another language.

import { askedAsSaid, askedAsSaidLine, asksToNote } from "./asked-as-said.js";
import { changesOnADay, givesWhatWasPutRight, onTheSame, putRightBy, saysAnothers, stillStands } from "./corrected-later.js";
import { asksToForget, toldInConfidence } from "./forget-unmet.js";
import { maskSecrets } from "./memory-learn-mask.js";
import type { LearnChatItem, LearnNoteInView, LearnOp } from "./memory-learn-prompt.js";
import { dayToCome, LEARN_SPOKEN_RULE, writtenOn } from "./memory-learn-prompt.js";
import { tellingWords } from "./note-provenance.js";
import { saidBeforeAsk } from "./recall-forgotten.js";
import { datesIn, namesAWeekday } from "./years-in-notes.js";

export type Said = Pick<LearnChatItem, "ref" | "who" | "text"> & { at?: string; /** The person's own words, without what stood around them. */ typed?: string; /** In a call. */ spoken?: true };

const START = String.raw`(?:^|[.!?…\n:;—–-]\s*|(?<!\p{L})(?:ok|okay|sure|thanks|great|perfect|alright|right|got it|gut|alles klar|danke|d'accord|parfait|merci|vale|perfecto|gracias|perfetto|grazie|certo|perfeito|obrigad[oa]|prima|goed|bedankt)[,!.\s]+)[*_"“]*`;
const END = String.raw`(?=\s*(?:$|[,.!:;*_"”—–-])|\s+(?:that|this|on|about|down|for|dass|que|qu['’]|che|dat)(?!\p{L}))`;
const PROMISES: readonly RegExp[] = [
	new RegExp(String.raw`${START}(?:(?:duly |all )?noted|remembered|(?:ist |hab(?:e)? ich |schon )?(?:notiert|vermerkt|gemerkt)|(?:c['’]est |bien |je l['’]ai )*(?:noté|enregistré)|(?:queda |lo he |ya |está )?(?:anotad[oa]|apuntad[oa])|(?:ho |l['’]ho |è )?(?:annotat[oa]|segnat[oa]|appuntat[oa])|(?:está |ficou )?(?:anotad[oa]|registad[oa]|registrad[oa])|(?:is )?genoteerd)${END}`, "iu"),
	/(?<!\p{L})I(?:['’]ll| will)(?: be sure to| make sure to| definitely| certainly| always)? (?:remember(?! to)|(?:keep|bear|hold) (?:that|this|it|them|those)(?: all)? in mind|(?:make|keep|take) (?:a )?note of|note (?:that|this|it)(?!\p{L})|(?:write|jot) (?:that|this|it) down)/iu,
	/(?<!\p{L})I(?:['’]ve| have)(?: now| just)? (?:noted(?! (?:nothing|no)(?!\p{L}))|(?:made|taken) (?:a )?note|(?:added|saved|put|written) (?:that|this|it)(?: down)?(?: (?:to|in|into) (?:my|the|your|this room's) (?:notes?|memory))?)(?!\p{L})/iu,
	/(?<!\p{L})(?:(?:das|es|dies) )?(?:merke?|notiere?|behalte) ich (?:mir|das|es|dies)(?!\p{L})|(?<!\p{L})ich (?:merke?|notiere?) (?:mir )?(?:das|es|dies)(?!\p{L})|(?<!\p{L})(?:ich werde|werde ich) (?:mir )?(?:das |es |dies )?(?:merken|notieren)(?!\p{L})|(?<!\p{L})ich behalte (?:das|es|dies) im (?:kopf|hinterkopf|blick)/iu,
	/(?<!\p{L})(?:je m['’]en (?:souviendrai|souviens)|je (?:le |la |l['’])?(?:retiens|note|retiendrai|noterai)(?! pas)|je (?:le |la )?garde(?:rai)? (?:ça |cela )?en (?:tête|mémoire))(?!\p{L})/iu,
	/(?<!\p{L})(?:(?:lo|la) (?:recordaré|tendré en cuenta|tengo en cuenta|anoto|apunto)|tomo nota|me lo (?:apunto|anoto|guardo)|(?:me lo|lo|la) (?:ricorderò|segno|annoto|terrò a mente|tengo a mente)|prendo nota|vou (?:me )?(?:lembrar|anotar|guardar)|(?:ik (?:onthoud|noteer) (?:het|dat|dit)|dat onthoud ik|ik zal (?:het|dat) onthouden))(?!\p{L})/iu,
];

/** Whether an answer tells the person that what they said is noted or will be remembered. */
export const saysNoted = (answer: string): boolean => PROMISES.some((form) => form.test(answer));

const LETTERS = /[\p{L}\p{N}]+/gu;
/** Written without spaces: a few signs say as much as a sentence elsewhere. */
const DENSE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu;
/** An answer to something told is short; a long one did a job. */
const SHORT_ANSWER_CHARS = 600;
const TOLD_CHARS = 400;
/** Opens what puts right or takes back: "No, that was my daughter." */
const TAKES_BACK = /^\P{L}*(?:(?:oh|ach|ah|äh|uh|um|haha|hm+|yeah|yes|ja|and|und|thanks|danke|gracias|merci)\P{L}+)*(?:no|nope|nah|sorry|never mind|nein|nee|quatsch|entschuldigung|perd[oó]na?|non|pardon|scusa|não)(?!\p{L})/iu;

/** A short message that holds no question and was given no long answer: it may only tell something. The call decides that. */
function mayOnlyTell(typed: string, answers: readonly Said[]): boolean {
	const text = typed.trim();
	return text.length <= TOLD_CHARS && !/[?？¿]/.test(text) && ((text.match(LETTERS) ?? []).length >= 4 || (text.match(DENSE) ?? []).length >= 8)
		&& answers.every((item) => item.who === "assistant") && answers.reduce((sum, item) => sum + item.text.length, 0) <= SHORT_ANSWER_CHARS;
}

/** Told of every month, week or day, so it still holds in some weeks: "My payslips come on the 9th of each month." */
const COMES_ROUND = /(?<!\p{L})(?:(?:every|each) (?:(?:first|second|third|last|other|single) )?(?:day|morning|evening|week|month|quarter|year|(?:mon|tues|wednes|thurs|fri|satur|sun)day|spring|summer|autumn|winter)|(?:on )?(?:mon|tues|wednes|thurs|fri|satur|sun)days|jede[nsmr]? (?:(?:ersten?|zweiten?|dritten?|letzten?) )?(?:tag|morgen|abend|woche|monats?|jahr|quartal|\p{L}+tag|mittwoch)|(?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)s|chaque (?:jour|semaine|mois|année|\p{L}+di)|tous les (?:jours|mois|ans|\p{L}+dis)|cada (?:día|semana|mes|año|dia|mês|ano|lunes|martes|miércoles|jueves|viernes|sábado|domingo)|todos los \p{L}+|ogni (?:giorno|settimana|mese|anno|\p{L}+dì|sabato|domenica)|(?:iedere|elke) (?:dag|week|maand|jaar|\p{L}+dag))(?!\p{L})/iu;
/** How a job given to the room opens. One that isn't here costs a small call that leaves it out. */
export const JOB = /^\P{L}*(?:(?:please|bitte|and|now|und|jetzt|can you|could you|kannst du)[, ]+)*(?:write|draft|make|translate|summari[sz]e|split|add|send|give|show|tell|create|explain|check|find|list|rewrite|shorten|calculate|compare|plan|schreib\p{L}*|mach\p{L}*|übersetz\p{L}*|fass\p{L}*|zeig\p{L}*|erklär\p{L}*|rechne\p{L}*|teile?|écris|écrivez|fais|traduis|résume|escribe|haz|traduce|resume|scrivi|fai|traduci|riassumi|escreve|faz|traduz|schrijf|maak|vertaal)(?!\p{L})/iu;
/** "Jonna is my sister, by the way." */
const WHO_IT_IS = /^\P{L}*\p{Lu}\p{Ll}+ (?:is|ist|es|est|è|é) (?:my|our|mein\p{L}*|unser\p{L}*|mon|ma|notre|mi|nuestr[oa]|mio|mia|nostr[oa]|meu|minha)(?!\p{L})/u;
/**
 * Whether a short message tells something with a name, a day or a figure of two digits in it, beside whatever it asks: "Dana has a
 * new extension: 241.", "Mrs Oberholzer has our spare key. Which hedge grows fastest?" What stands in quote marks is a text.
 */
function givesAFact(typed: string): boolean {
	const text = typed.replace(/["“”„«»][^"“”„«»]{40,}["“”„«»]/gu, " ").trim();
	return typed.length <= TOLD_CHARS && text.split(/(?<=[.!?])\s+|\n+/).some((sentence) =>
		!/[?？¿]/.test(sentence) && !JOB.test(sentence) && (sentence.match(LETTERS) ?? []).length >= 5 && (/\d[.,'’]?\d/.test(sentence) || datesIn(sentence).length > 0 || WHO_IT_IS.test(sentence) || /\p{L}[\p{L}'’]*,? (?:\p{L}+[.,]? )*\p{Lu}\p{Ll}{2,}/u.test(sentence)));
}

/** "Good to remember: Clara Meier is our accountant." At the start, before what to keep. */
const TO_KEEP = /^\P{L}*(?:(?:and|also|und|auch|et|y|e|en) )?(?:(?:it['’]s |it is )?(?:good|worth|useful|important) to (?:remember|know|note|keep)|(?:for|in) (?:your|the|our) (?:notes?|records?|memory)|for (?:future )?reference|(?:please )?(?:keep|bear) in mind|(?:please )?don['’]t forget(?! to)|fyi|gut zu wissen|wichtig zu wissen|zur (?:info(?:rmation)?|erinnerung|notiz)|für (?:deine|die|ihre) (?:notizen|unterlagen)|(?:bitte )?(?:nicht vergessen|vergiss (?:bitte )?nicht)(?!,? (?:zu|mich))|bon à savoir|à (?:retenir|noter|savoir)|pour (?:info(?:rmation)?|mémoire|tes notes)|n['’]oublie pas que|bueno saberlo|(?:para que )?(?:conste|lo sepas)|ten en cuenta|no olvides que|para tus notas|da (?:ricordare|sapere|annotare)|buono a sapersi|tieni (?:presente|a mente)|per i tuoi appunti|non dimenticare che|bom saber|para (?:as )?tuas notas|goed om te (?:weten|onthouden)|ter info(?:rmatie)?|voor je notities)(?!\p{L})/iu;

export interface Told {
	ref: string;
	/** The room said that it noted it. */
	promised: boolean;
	/** The person asked in plain words to have it noted. */
	wanted?: true;
	/** Nothing in the message but what it tells, as far as code can see. */
	only: boolean;
	/** Where an ask to forget or a correction below it means something else in it: what stands beside that, the only part any call is shown, and the words of what was forgotten. */
	beside?: { text: string; forgotten: readonly string[] };
}

const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).map((sentence) => sentence.trim()).filter(Boolean);
/** "The one with Zürcher until December": another of the same kind, by the way it is said. */
const ANOTHER = /^\P{L}*(?:the (?:one|other)s?|(?:der|die|das)(?: andere)? (?:mit|von|vom|bei|beim|für)|der andere|die andere|das andere|(?:celui|celle)s?(?:-ci)?|l['’]autre|(?:el|la) (?:de|del|con)|(?:el|la) otr[oa]|quell[oa]|l['’]altr[oa])(?!\p{L})/iu;
/** A word that may point at what stood before: "The divorce went to Frei", "She lives in Olten". What it points at may be the forgotten matter. */
const POINTS_BACK = /(?<!\p{L})(?:the|this|that|these|those|it|its|he|him|his|she|hers?|they|them|theirs?|there|so|then|der|die|das|dem|den|des|dies\p{L}*|er|ihn|ihm|sie|ihr\p{L}*|es|sein\p{L}*|dort|da|dann|deshalb|le|la|les|ce|cet|cette|ces|ça|il|elle|ils|elles|lui|leurs?|son|sa|ses|l|el|los|las|lo|est[eao]s?|es[eao]s?|él|ella|ellos|ellas|sus?|gli|i|quest\p{L}*|quel\p{L}*|lei|loro|suo\p{L}*|sua|o|os|as|ele|ela|eles|elas|seus?|suas?|het|de|dit|dat|deze|die|hij|zij|ze|haar|zijn|hun)(?!\p{L})/iu;

/**
 * What one message tells beside a matter that a later ask had forgotten, or null where that isn't sure. A thing they had
 * forgotten that comes back is worse than a fact beside it that is lost. So the ask must say what it means, and of the
 * other sentences only one that points at nothing before it counts, or one that says itself that it is of another thing.
 */
function besideForgotten(theirs: readonly string[], at: number): Told["beside"] | null {
	if (asksToForget(theirs[at])) return null;
	const forgotten = new Set<string>();
	for (const [i, typed] of theirs.entries()) for (const ask of i > at ? sentencesOf(typed).filter(asksToForget) : []) {
		const meant = saidBeforeAsk(ask, theirs.slice(0, i + 1), []);
		if (meant.length === 0) return null;
		for (const sentence of [ask, ...meant]) forgotten.add(sentence);
	}
	const text = sentencesOf(theirs[at]).filter((sentence) => !forgotten.has(sentence) && givesAFact(sentence) && (ANOTHER.test(sentence) || !POINTS_BACK.test(sentence.replace(/by the way/i, "")))).join(" ");
	return text ? { text, forgotten: [...forgotten] } : null;
}

/** "Uncle Otto can never be reached on Tuesdays, he has chemotherapy then": what stands before the comma is of use without the rest. */
function startsWithAFact(sentence: string, leftOut: (typed: string) => boolean): boolean {
	const first = sentence.split(/[,;]\s+|\s+[–—-]\s+/)[0]!;
	return first !== sentence && (first.match(/\p{L}+/gu) ?? []).length >= 5 && (/\d/.test(first) || namesAWeekday(first)) && !leftOut(first) && givesAFact(first);
}

/** What a message tells beside what they put right further down (corrected-later.ts). A note that says a word of that alone is dropped, as of a forgotten matter. */
function besidePutRight(whole: string, stands: string): Told["beside"] | null {
	const text = sentencesOf(stands).filter(givesAFact).join(" ");
	return text ? { text, forgotten: sentencesOf(whole).filter((sentence) => !stands.includes(sentence)) } : null;
}

/**
 * The person's messages no op names, and that the person counts on finding: those the room said it noted, those they
 * asked in plain words to have noted ("Good to remember: …", left out beside another note in four rooms of five), and the one
 * message of a learn asked for at once (`atOnce`) that found nothing, where it only tells something. No other is asked
 * for: asked about every plain remark, an AI noted the late tram, a plan given up, and once more what it had just noted.
 * But where a reply holds nothing at all, one that tells what comes round every month or week is, and any short one that
 * gives a figure or a name: small AIs left a chat out that told who sends the payslips and on which day, a new phone
 * extension in a year of chat, and who has the spare key in two chats of three.
 * `forgetsLater`: a message below this part asks to forget something. `leftOut`: what the rules leave out on purpose; a
 * message is left out by it where no other sentence of it, nor what this one starts with, gives a fact.
 * `keepsTheOneBefore`: "Please remember that.", which asks for the message above it, whatever that is about.
 * `corrections`: the messages whose old value the reply noted in their place (withoutPutRight): each is asked for.
 */
export function toldNotNoted(said: readonly Said[], ops: readonly { sources: readonly string[] }[], { forgetsLater = false, atOnce = false, leftOut = () => false, keepsTheOneBefore = () => false, corrections = [] }: { forgetsLater?: boolean; atOnce?: boolean; leftOut?: (typed: string) => boolean; keepsTheOneBefore?: (typed: string) => boolean; corrections?: readonly string[] } = {}): Told[] {
	if (forgetsLater) return [];
	const named = new Set(ops.flatMap((op) => op.sources));
	const hers = said.flatMap((item, at) => (item.who === "person" ? [at] : []));
	const lastForget = hers.filter((at) => asksToForget(said[at].typed ?? said[at].text)).at(-1) ?? -1;
	const all = hers.map((at) => said[at].typed ?? said[at].text);
	const answersTo = (i: number) => said.slice(hers[i] + 1, hers[i + 1] ?? said.length).filter((item) => item.who === "assistant");
	// Where the room said "noted" to what was put right after it, the person counts on finding the correction.
	const instead = new Set([...corrections, ...hers.flatMap((_, i) => (answersTo(i).some((item) => saysNoted(item.text)) ? putRightBy(all, i).map((n) => said[hers[n]].ref) : []))]);
	return hers.flatMap((at, i) => {
		const whole = said[at].typed ?? said[at].text;
		// What they put right below is over: the learn passed it by on purpose. Beside it only what else the message tells.
		const typed = stillStands(all, i);
		const answers = said.slice(at + 1, hers[i + 1] ?? said.length);
		const typedAt = (n: number) => (hers[n] === undefined ? "" : said[hers[n]].typed ?? said[hers[n]].text);
		const kept = ops.length === 0 && (keepsTheOneBefore(typedAt(i + 1)) || (i > 0 && hers[i - 1] > lastForget && !toldInConfidence(typedAt(i - 1)) && keepsTheOneBefore(typed)));
		const beside = typed !== whole ? besidePutRight(whole, typed) : at < lastForget && ops.length === 0 ? besideForgotten(all, i) : null;
		if ((typed !== whole && !beside) || (at <= lastForget && (!beside || typed !== whole)) || !typed.trim() || toldInConfidence(whole) || (leftOut(typed) && !kept && !sentencesOf(typed).some((sentence) => (!leftOut(sentence) && givesAFact(sentence)) || startsWithAFact(sentence, leftOut))) || [said[at], ...answers].some((item) => named.has(item.ref))) return [];
		const promised = answers.some((item) => item.who === "assistant" && saysNoted(item.text));
		// A mail they paste may say "please note" to somebody else.
		const wanted = typed.length <= TOLD_CHARS && (asksToNote(typed) || TO_KEEP.test(typed));
		const only = mayOnlyTell(typed, answers);
		return promised || wanted || kept || instead.has(said[at].ref) || (ops.length === 0 && ((only && ((atOnce && hers.length === 1) || COMES_ROUND.test(typed))) || givesAFact(typed))) ? [{ ref: said[at].ref, promised, only, ...(wanted ? { wanted } : {}), ...(beside ? { beside } : {}) }] : [];
	});
}

/**
 * The reply without the notes that give an old value as today's: they rest on what the person said first alone, and
 * further down they put it right (corrected-later.ts). `corrections`: the messages that did.
 */
export function withoutPutRight<Op extends LearnOp>(ops: readonly Op[], said: readonly Said[]): { ops: Op[]; corrections: string[] } {
	const hers = said.filter((item) => item.who === "person");
	const words = hers.map((item) => item.typed ?? item.text);
	const corrections = new Set<string>();
	const left = ops.filter((op) => {
		if (!("text" in op) || ("way" in op && op.way === true)) return true;
		const from = op.sources.map((ref) => said.find((item) => item.ref === ref));
		const at = hers.flatMap((item, n) => (from.includes(item) ? [n] : []));
		// Said in a call: a daughter's "I don't want to go swimming any more" was noted as theirs in one call of ten, though they said that it was her.
		const another = at.flatMap((n) => [n, n + 1]).find((n) => n > 0 && hers[n]?.spoken && TAKES_BACK.test(words[n]!) && saysAnothers(op.text, words[n - 1]!, words[n]!));
		if (another !== undefined) {
			// What else that message says is asked for: "No, that was my sister. The sofa stays."
			if (sentencesOf(words[another]!).slice(1).some((sentence) => !/[?？¿]/.test(sentence))) corrections.add(hers[another]!.ref);
			return false;
		}
		// The room's own answer may be named beside the message; what it read may not, as that says something of its own.
		if (from.some((item) => !item || item.who === "read") || !givesWhatWasPutRight(op.text, words, at)) return true;
		for (const n of at) for (const by of putRightBy(words, n)) corrections.add(hers[by]!.ref);
		return false;
	});
	return { ops: left, corrections: [...corrections] };
}

/** What stands above a pasted text in the same message, where that is a short word of their own. */
function aboveAPaste(typed: string): string | null {
	const cut = typed.search(/\n[ \t]*\n/u);
	const own = cut < 0 ? "" : typed.slice(0, cut).trim();
	return own && own.length <= ABOVE_CHARS && typed.length - cut >= PASTE_CHARS ? own : null;
}
const ABOVE_CHARS = 240;
const PASTE_CHARS = 300;

/** What stands under a pasted text in the same message, where quote marks around the text say where it ends: a mail's own last line is nobody's word but its writer's. */
function belowAPaste(typed: string): string | null {
	const parts = typed.trimEnd().split(/\n[ \t]*\n/u);
	const own = parts.length < 2 ? "" : parts.pop()!.trim();
	const paste = parts.join("\n\n").trimEnd();
	const opens = /(?:^|\n)[ \t]*["“”„«»]/u.exec(paste);
	return own && own.length <= ABOVE_CHARS && !/["“”„«»]/u.test(own) && opens && paste.length - opens.index >= PASTE_CHARS && /["“”„«»][.!?]?$/u.test(paste) ? own : null;
}

/**
 * Their own word under a long pasted text that no note holds: "Every piece gets a stamp with the letters RF and the
 * year.", two lines below a course handout, was taken for a part of it by a small AI, in every chat of that kind. It is
 * asked for alone, without the text, so nothing the text says can come in with it. No other word under a paste is: a
 * question or a job.
 */
export function toldUnderAPaste(said: readonly Said[], ops: readonly LearnOp[], held: readonly string[], leftOut: (own: string) => boolean = () => false): Told[] {
	const lastForget = said.reduce((last, item, at) => (item.who === "person" && asksToForget(item.typed ?? item.text) ? at : last), -1);
	const texts = [...held, ...ops.flatMap((op) => ("text" in op ? [op.text] : []))];
	return said.flatMap((item, at) => {
		const typed = item.typed ?? item.text;
		const under = item.who === "person" && at > lastForget && !toldInConfidence(typed) ? belowAPaste(typed) : null;
		const own = under === null ? "" : sentencesOf(under).filter((sentence) => !/[?？¿]/.test(sentence) && !JOB.test(sentence)).join(" ");
		if (((own.match(LETTERS) ?? []).length < 5 && (own.match(DENSE) ?? []).length < 8) || leftOut(own)) return [];
		const words = [...new Set(tellingWords(own))];
		const holds = (text: string) => { const there = new Set(tellingWords(text)); return words.filter((word) => there.has(word)).length * 2 >= words.length; };
		return words.length > 0 && !texts.some(holds) && !holds(texts.slice(held.length).join("\n")) ? [{ ref: item.ref, promised: false, only: false, beside: { text: own, forgotten: [] } }] : [];
	});
}

/**
 * Their own word above a long pasted text that a note holds only half of: "Our dog Pepper goes to Dr Osei, the vet by the
 * station", above minutes for a friend, became "Has a dog named Pepper" in two chats of ten with a small AI. Only where a
 * note of it was written, and a name in it stands in none: a word above a paste is often nothing but the job.
 */
export function halfNoted(said: readonly Said[], ops: readonly LearnOp[], held: readonly string[]): Told[] {
	const lastForget = said.reduce((last, item, at) => (item.who === "person" && asksToForget(item.typed ?? item.text) ? at : last), -1);
	const there = new Set(tellingWords([...held, ...ops.flatMap((op) => ("text" in op ? [op.text] : []))].join("\n")));
	return said.flatMap((item, at) => {
		const typed = item.typed ?? item.text;
		const own = item.who === "person" && at > lastForget && !toldInConfidence(typed) ? aboveAPaste(typed) : null;
		if (!own || !givesAFact(own) || /[?？¿]/.test(own) || JOB.test(own)) return [];
		const words = new Set(tellingWords(own));
		if (!ops.some((op) => op.op === "add" && op.sources.includes(item.ref) && tellingWords(op.text).some((word) => words.has(word)))) return [];
		const names = [...own.matchAll(/(?<=[\p{L}\p{N},]\s)\p{Lu}\p{Ll}{2,}/gu)].map(([name]) => name);
		return names.some((name) => !tellingWords(name).every((word) => there.has(word))) ? [{ ref: item.ref, promised: false, only: false, beside: { text: own, forgotten: [] } }] : [];
	});
}

/** The half notes a whole one takes the place of: all they have of the person's own word stands in it. */
export function withoutHalves(ops: readonly LearnOp[], halves: readonly Told[], whole: readonly LearnOp[]): LearnOp[] {
	return ops.filter((op) => !(op.op === "add" && halves.some((half) => {
		const own = new Set(tellingWords(half.beside!.text));
		const has = tellingWords(op.text).filter((word) => own.has(word));
		return op.sources.includes(half.ref) && has.length > 0 && whole.some((each) => each.op === "add" && each.sources.includes(half.ref) && has.every((word) => tellingWords(each.text).includes(word)));
	})));
}

export const TOLD_TRIGGER = "Write the notes for these messages now, in the language the person writes in.";
const BEFORE_IT = 2;
const BEFORE_CHARS = 600;

/** The small call: the messages with the two before each, the notes closest to them, and what gets no note. `sensitive`: as in the learn's own rules (sensitive-notes.ts). */
export function toldPrompt(told: readonly Told[], said: readonly Said[], notes: readonly LearnNoteInView[], topics: readonly string[], sensitive = false): string {
	const asked = new Set(told.map((each) => each.ref));
	const besideOf = new Map(told.flatMap((each) => (each.beside ? [[each.ref, each.beside.text] as const] : [])));
	// Nothing at or above an ask to forget is shown, not even to understand what came after it: only what stands beside the matter.
	const lastForget = said.reduce((last, item, at) => (item.who === "person" && asksToForget(item.typed ?? item.text) ? at : last), -1);
	// Without what they said of it later, an old value reads as the newest word: "Rent is now paid to Seebank", after it had moved.
	const later = said.filter((item, at) => item.who === "person" && at > lastForget && !asked.has(item.ref) && !toldInConfidence(item.typed ?? item.text) && said.slice(0, at).some((each) => asked.has(each.ref) && onTheSame(besideOf.get(each.ref) ?? each.typed ?? each.text, item.typed ?? item.text)));
	const shown = said.filter((item, at) => asked.has(item.ref) || later.includes(item) || (at > lastForget && item.who !== "read" && said.slice(at + 1, at + 1 + BEFORE_IT).some((next) => asked.has(next.ref))));
	const askedFor = lastForget >= 0 ? "" : askedAsSaidLine(askedAsSaid(said).filter((ref) => asked.has(ref)));
	const promised = told.filter((each) => each.promised).map((each) => each.ref);
	const wanted = told.filter((each) => each.wanted && !each.promised).map((each) => each.ref);
	return maskSecrets([
		"## Task: Notes for what was told",
		"",
		`You keep this room's notes. The person told the room something in ${told.map((each) => each.ref).join(", ")}, and no note holds it yet.${promised.length ? ` The room answered ${promised.join(", ")} by saying that it noted it, so the person counts on finding it.` : ""}${wanted.length ? ` They asked in plain words for ${wanted.join(", ")} to be noted.` : ""}`,
		"",
		'- Write a note for each fact these messages tell that still holds in some weeks, however small it looks: about the person, someone around them, their things, a place or their work ("Brother Joel is learning the cello"; "The key to the shed hangs behind the blue door").',
		`- Only what ${told.map((each) => each.ref).join(", ")} ${told.length === 1 ? "tells" : "tell"}. What stands above is there to understand it: it is noted already, or was left out on purpose.`,
		...(later.length ? [`- ${later.map((item) => item.ref).join(", ")} came later, and is noted already. Where it changes or takes back what an earlier message says, the later one holds: write no note of the old. Where the change comes only on a later day, the earlier one holds until then.`] : []),
		'- A note says what the message says and nothing about what it leaves open. One fact to a note, under 200 characters, in plain words that stand alone months later, a day as its date. Start with the fact, never with the person, and say who someone is to them once ("Aunt Vera", "Neighbour Ruedi").',
		'- Never guess whether someone is a man or a woman: write "they" or the name.',
		"- No note for thanks, a greeting, a remark on this moment or today, a question, a job given to the room, a favour for somebody else or a wish for one answer. A fact beside a job is one (\"Mrs Dahl's order leaves on 2026-12-31\"), and so is what they settled to order or book, and from whom.",
		`- No note for a password, an API key or an account number (who has the key to a door, or when one runs out and who gives the new one, is a note), for what they want kept private or out of the notes, or for someone's ${sensitive ? "" : "health, religion, politics, sexuality, ethnic origin, criminal record, "}earnings or trouble in the family, unless they ask to keep it. Who pays them and on which day is no such thing.`,
		...(askedFor ? [`- ${askedFor}`] : []),
		...(said.some((item) => item.spoken && asked.has(item.ref)) ? [LEARN_SPOKEN_RULE] : []),
		"- No note for what a note below already says. With nothing to write, reply with an empty list.",
		"",
		"Reply with one JSON block and nothing else:",
		"```json",
		'{"ops": [{"op": "add", "topic": "<one of the topics, or a new one of one to three words>", "text": "<the note>", "sources": ["M1"], "lasting": true}]}',
		"```",
		"",
		"## Topics",
		"",
		[...new Set(["About the person", ...topics])].slice(0, 40).join(" · "),
		"",
		"## Notes",
		"",
		notes.length ? notes.map((note) => `- [${note.topic}] ${note.text.replace(/\s+/g, " ").trim()}`).join("\n") : "None yet.",
		"",
		"## The messages",
		"",
		shown.map((item, n) => `[${item.ref}${writtenOn(item.at)} · ${item.who}${item.who === "person" ? dayToCome(item.typed ?? item.text, item.at, shown.slice(0, n).filter((each) => each.who === "person").at(-1)?.text) : ""}] ${besideOf.get(item.ref) ?? (asked.has(item.ref) ? (item.typed ?? item.text) : (item.typed ?? item.text).slice(0, BEFORE_CHARS))}`).join("\n\n"),
	].join("\n"));
}

/** Two notes that share most of what they say: the day a learn puts in front, or another word for the same, makes no new one. */
function saysTheSame(text: string, other: string): boolean {
	// "Rent goes to Seebank" beside "Rent goes to Talbank from 1 March": what holds until then is no repeat.
	if (changesOnADay(other) && !changesOnADay(text) && tellingWords(text).some((word) => !/^\d/.test(word) && !tellingWords(other).includes(word))) return false;
	const there = new Set(tellingWords(other));
	const words = [...new Set(tellingWords(text))].filter((word) => !/^\d/.test(word));
	return words.length > 0 && words.filter((word) => there.has(word)).length / words.length >= 0.7;
}

/** Verbs that say of any contract, trip or person that it goes on, and nothing of whom: "läuft", "ends". */
const GOES_ON = /^(?:runs?|running|lasts?|ends?|ending|starts?|begins?|goes|go|stays?|remains?|continues?|applies|holds?|valid|laufen|läuft|dauer[nt]|dauert|endet|enden|gilt|gelten|beginnt|startet|bleibt|geht|gültig|dure|durent|finit|commence|reste|court|valable|dura|duran|termina|terminan|acaba|empieza|sigue|vence|válid[oa]|durano|finisce|scade|inizia|resta|vale|valid[oa]|acaba|começa|continua|loopt|duurt|eindigt|begint|blijft|geldt|geldig)$/iu;
/**
 * Whether a note says a word or a figure that stood only in what was forgotten. The call never saw it, so this is the
 * second lock. Only a verb that goes on or ends is no trace of it: "The one with Zürcher until December" leaves
 * out "runs", which stood in the forgotten sentence, and a note says it again.
 */
function saysForgotten(text: string, { beside }: Told): boolean {
	if (!beside) return false;
	const may = new Set(tellingWords(beside.text));
	const gone = new Set(beside.forgotten.flatMap((sentence) => tellingWords(sentence)).filter((word) => !may.has(word) && !GOES_ON.test(word)));
	return tellingWords(text).some((word) => gone.has(word));
}

/** What the small call's reply adds: new notes alone, each resting on a message it was asked about, and none that says again what `held` says. */
export function toldOps(told: readonly Told[], read: readonly LearnOp[], held: readonly string[] = []): LearnOp[] {
	const asked = new Set(told.map((each) => each.ref));
	return read.flatMap((op) => {
		if (op.op !== "add" || held.some((note) => saysTheSame(op.text, note)) || told.some((each) => saysForgotten(op.text, each))) return [];
		const sources = op.sources.filter((ref) => asked.has(ref));
		if (sources.length === 0 && told.length > 1) return [];
		return [{ ...op, sources: sources.length ? sources : [told[0].ref] }];
	});
}

/** Whether the room said it noted something told, and no op of the learn holds it. */
export const promiseUnkept = (told: readonly Told[], ops: readonly { sources: readonly string[] }[]): boolean => told.some((each) => (each.promised || each.wanted) && each.only && !ops.some((op) => op.sources.includes(each.ref)));
