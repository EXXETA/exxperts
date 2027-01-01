// What a remark on an answer is worth, and whose words a note rests on that names only a question.
//
// A note on what a page said or the room answered counts once the person takes it up. Any later message used to count as
// that, so "Cool.", "Okay, bye." or "Scroll down a bit." made a page's figure theirs; in a call nearly every answer gets
// such a remark. And a note-taker that names only the question ("Who won?") made the answer to it the person's own word.
// Whatever is in doubt here takes up: losing what they agreed to is worse than one note too many.

import { noteValueTokens } from "./memory-duplicates.js";
import { ASKS, tellingWords, THEN_ASKS } from "./note-provenance.js";

/** The words small talk is made of. A yes is none of them, nor "right", "exactly" or a day: those answer something. */
const SMALL_TALK = new Set([
	..."ok okay okey thanks thank thx ta cheers all good great nice cool wow oh ah aha hm hmm hmmm mhm haha hahaha lol funny interesting lovely awesome amazing super perfect brilliant wonderful bye goodbye see talk speak hello hi hey got understood never mind alright sorry oops".split(" "),
	..."danke dankeschön vielen dank schön gut prima toll klasse spannend interessant lustig witzig krass echt alles klar tschüss tschau ciao gute guten hallo ach verstehe verstanden egal entschuldigung ups".split(" "),
	..."merci beaucoup tout bien génial intéressant drôle bon d'accord au revoir bonne salut bonjour vois compris tant pis pardon".split(" "),
	..."gracias muchas todo bien genial guay interesante gracioso vale adiós buenas buen hola veo entiendo entendido igual perdón".split(" "),
	..."grazie mille tutto bene bello interessante divertente capito arrivederci buonanotte buona obrigado obrigada tudo bom legal entendi tchau boa bedankt dank alles goed leuk mooi grappig doei goedenacht".split(" "),
]);
/** The words between them, which alone say nothing of the kind: "It is." is an answer. */
const BETWEEN = new Set("you so very much a lot many that that's thats it it's its is was i to well and really pretty quite how night day evening morning sehr das war's wars war es ist mal nacht tag abend noch schönen so na ja ich hab habe c'est très ah je nuit journée soirée eso es muy qué ya da noches noche día è molto ho giornata é muito noite dat was het heel je".split(" "));
/** A day in these is none that is agreed on. */
const UNTIL_THEN = /(?<!\p{L})(?:(?:see|talk to|speak to) (?:you|ya) (?:tomorrow|later|soon|then)|(?:see|talk|speak) (?:later|soon|tomorrow)|for (?:now|today)|bis (?:bald|später|morgen|dann|gleich)|für (?:heute|jetzt)|à (?:demain|bientôt|plus tard|plus)|pour (?:l['’]instant|aujourd['’]hui|le moment)|hasta (?:luego|mañana|pronto)|por (?:ahora|hoy|agora|hoje)|a (?:domani|presto)|per (?:ora|oggi)|até (?:logo|amanhã)|tot (?:straks|morgen)|voor (?:nu|vandaag))(?!\p{L})/giu;

/** In front of an order. */
const BEFORE = "^\\P{L}*(?:(?:please|okay|ok|and|then|now|so|good|great|nice|well|no|can you|could you|just|bitte|und|dann|jetzt|gut|also|mal|nein|kannst du|s['’]il te plaît|et|alors|maintenant|bon|bien|por favor|y|ahora|bueno|entonces)[, ]+)*";
/** At a page, a film or the voice, for that moment: nothing in it agrees to what an answer said. */
const FOR_THE_MOMENT = new RegExp(`${BEFORE}(?:${[
	"(?:click|tap|scroll|zoom|skip|pause|mute|unmute|reload|refresh)(?!\\p{L})[^,;]*",
	"(?:go|scroll|move|jump) (?:back|forward|up|down|further|there)(?!\\p{L})[^,;]*",
	"(?:open|close|play|stop|start|show|repeat|read) (?:it|that|this|them|the (?:first|second|third|last|next|other|page|tab|window|film|video|advert|ad|channel|link|menu|site|comments))(?!\\p{L})[^,;]*",
	"(?:reject|accept|decline) (?:the |all )?cookies",
	"(?:(?:the )?next(?: one| page)?|again|once more|go on|keep going|continue|stop|wait|hold on|(?:one|just a|wait a) (?:moment|second|minute)|louder|quieter|slower|faster|say that again|come again)(?: please)?",
	"i (?:can['’]t|cannot|can) (?:really )?hear you(?: well| again| now)?",
	"(?:klick|tipp|scroll|zoom|überspring|pausier)\\p{L}*(?!\\p{L})[^,;]*",
	"geh (?:zurück|weiter|runter|hoch|nach (?:oben|unten))(?!\\p{L})[^,;]*",
	"(?:öffne|schließ\\p{L}*|spiel\\p{L}*|stopp\\p{L}*|start\\p{L}*|zeig\\p{L}*|wiederhol\\p{L}*) (?:es|das|den|die|mir)(?!\\p{L})[^,;]*",
	"mach (?:es|das|die|den) [^,;]*(?:auf|zu|an|aus)",
	"(?:(?:das |die |der )?nächste\\p{L}*(?: seite)?|nochmal|noch mal|noch einmal|weiter|mach weiter|stopp?|halt|warte\\p{L}*(?: mal| kurz)?|moment|sekunde|lauter|leiser|langsamer|schneller)(?: bitte)?",
	"ich (?:höre|hör) dich (?:nicht|kaum|wieder|jetzt)?[^,;]*",
	"(?:clique|appuie|descends|remonte|reviens|passe|zoome)(?!\\p{L})[^,;]*",
	"(?:ouvre|ferme|lance|arrête|montre|répète)(?:[- ](?:le|la|les|moi|ça))(?!\\p{L})[^,;]*",
	"(?:(?:le |la )?suivante?|encore(?: une fois)?|continue|stop|attends|un (?:instant|moment)|plus (?:fort|lentement|vite)|moins (?:fort|vite))",
	"je ne t['’]entends (?:pas|plus|pas bien)",
	"(?:haz clic|pulsa|baja|sube|vuelve|salta)(?!\\p{L})[^,;]*",
	"(?:abre|cierra|pon|para|muestra|repite)(?:lo|la)?(?: (?:el|la|los|las|eso|esto))(?!\\p{L})[^,;]*",
	"(?:(?:el |la )?siguiente|otra vez|sigue|continúa|para|espera|un momento|más (?:alto|bajo|despacio|rápido))",
	"no te oigo(?: bien)?",
].join("|")})\\P{L}*$`, "iu");

const wordsOf = (text: string): string[] => text.toLowerCase().replace(/’/g, "'").match(/[\p{L}\d][\p{L}\d']*/gu) ?? [];
const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?…;])\s+|\n+/).filter((sentence) => /[\p{L}\d]/u.test(sentence));
function isSmallTalk(sentence: string): boolean {
	const words = wordsOf(sentence.replace(UNTIL_THEN, " bye "));
	return words.some((word) => SMALL_TALK.has(word)) && words.every((word) => SMALL_TALK.has(word) || BETWEEN.has(word));
}

/** Small talk that is a yes where the room had asked something: "Shall it be Tuesday, then?" "Alles klar." */
const A_YES = /(?<![\p{L}'])(?:ok|okay|okey|all good|good|great|perfect|alright|alles klar|alles gut|gut|prima|super|klar|d'accord|bon|très bien|parfait|vale|bien|muy bien|entendido|va bene|bene|tudo bem|bom|goed)(?![\p{L}'])/iu;
const A_GOODBYE = /(?<!\p{L})(?:bye|goodbye|tschüss|tschau|ciao|au revoir|adiós|arrivederci|tchau|doei)(?!\p{L})/iu;
const endsAsking = (answer: string): boolean => /[?？][^\p{L}\d]*$/u.test(answer);

/**
 * Whether a message is small talk or an order for the moment and nothing else: it takes up nothing of what was said
 * before it. `answered`: the room's words right before it; an "Okay." to their question is a yes.
 */
export function onlyInPassing(typed: string, answered = ""): boolean {
	const plain = typed.replace(/’/g, "'");
	if (endsAsking(answered) && A_YES.test(plain) && !A_GOODBYE.test(plain.replace(UNTIL_THEN, " bye ")) && sentencesOf(typed).every(isSmallTalk)) return false;
	// A comma joins two as a full stop does: "Okay, scroll down", "Cool, next one".
	return sentencesOf(typed).every((sentence) => isSmallTalk(sentence) || FOR_THE_MOMENT.test(sentence) || (sentence.includes(",") && sentence.split(",").filter((part) => /[\p{L}\d]/u.test(part)).every((part) => isSmallTalk(part) || FOR_THE_MOMENT.test(part))));
}

/** An order to look something up: it asks. */
const LOOKS = new RegExp(`${BEFORE}(?:read|open|look|check|search|find|get|show|tell me|summari[sz]e|lies|öffne|schau\\p{L}*|such\\p{L}*|prüf\\p{L}*|zeig\\p{L}*|sag mir|fass\\p{L}*|lis|ouvre|regarde|cherche|montre|dis-moi|résume|lee|abre|mira|busca|muestra|dime|resume)(?!\\p{L})`, "iu");
/** Asked for as a question, and yet it tells what the room is to keep or do: "Could you remind me to call the dentist?" */
const TO_KEEP = /(?<!\p{L})(?:remind|remember|note|notes|write down|add|save|keep|put|set|book|reserve|call|erinner\p{L}*|merk\p{L}*|notier\p{L}*|schreib\p{L}* auf|speicher\p{L}*|trag\p{L}*|setz\p{L}*|buch\p{L}*|rappelle|retiens|souviens|note[rz]?|ajoute|garde|réserve|recuérda\p{L}*|recuerda|anota|apunta|añade|guarda|reserva)(?!\p{L})/iu;

/** Whether a message only wants to know something, so that nothing it doesn't say itself can be the person's word. */
export function onlyWantsToKnow(typed: string): boolean {
	const sentences = typed.split(THEN_ASKS).filter((sentence) => /[\p{L}\d]/u.test(sentence) && !isSmallTalk(sentence));
	return sentences.length > 0 && !TO_KEEP.test(typed) && sentences.every((sentence) => /[?？]/.test(sentence) || ASKS.test(sentence) || LOOKS.test(sentence));
}

/** A day or an hour in words, which a note gives in figures: "next Friday", "half past seven", "um halb acht". */
export const TIME_IN_WORDS = /(?<!\p{L})(?:today|tonight|tomorrow|yesterday|next|this|last|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|half past|quarter|o['’]clock|noon|midnight|heute|morgen|gestern|übermorgen|nächste\p{L}*|kommende\p{L}*|diese\p{L}*|letzte\p{L}*|\p{L}+tags?|mittwochs?|halb|viertel|mittag|mitternacht|demain|aujourd['’]hui|hier|prochaine?|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demie|midi|minuit|mañana|hoy|ayer|próxim[oa]|lunes|martes|miércoles|jueves|viernes|sábado|domingo|y media|mediodía)(?!\p{L})/iu;

/** "From the 12th to the 14th" gives the 12 and the 14 a note is written with. */
export const plainDays = (text: string): string => text.replace(/(?<=\d)(?:st|nd|rd|th|er|ème|e)(?!\p{L})/giu, "");

interface Row { at: number; who: string; typed?: string; text: string }

/**
 * The rows a note rests on, with the page or the answer it is really from where it names only a question of the person's.
 * Only where all of it stands there and none of it in anything they wrote: every figure of the note, or, in a note without
 * figures, every word. A day or an hour they gave in words is theirs in figures too.
 */
export function withWhatItIsFrom<T extends Row>(text: string, before: string | undefined, sources: readonly T[], rows: readonly T[]): readonly T[] {
	if (sources.length === 0 || sources.some((row) => row.who !== "person" || !onlyWantsToKnow(row.typed ?? row.text))) return sources;
	const theirs = [...rows.filter((row) => row.who === "person").map((row) => plainDays(row.typed ?? row.text)), before ?? ""].join("\n");
	const others = rows.filter((row) => row.who !== "person");
	const figures = noteValueTokens(text).filter((value) => /\d/.test(value));
	const given = new Set(tellingWords(theirs));
	const words = tellingWords(text).filter((word) => !/\d/.test(word) && [...word].length > 2);
	const from = (needed: readonly string[], share: number) => others.filter((row) => { const there = new Set([...tellingWords(row.text), ...noteValueTokens(row.text)]); return needed.filter((word) => there.has(word)).length >= needed.length * share; });
	const found = figures.length > 0 && !sources.some((row) => TIME_IN_WORDS.test(row.typed ?? row.text))
		? (figures.some((value) => given.has(value)) ? [] : from(figures, 1))
		: words.length >= 2 && !words.some((word) => given.has(word)) ? from(words, 2 / 3) : [];
	return found.length > 0 ? [...sources, ...found] : sources;
}
