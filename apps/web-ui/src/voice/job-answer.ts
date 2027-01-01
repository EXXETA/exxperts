import type { SpokenLanguage } from "../../../web-server/src/voice-language";
import type { TalkJob } from "./job-lines";
import { isOwnAnswer, near, telling } from "./job-lines";
import { plain, saysNo } from "./spoken-lines";

/**
 * Whether what is said after a job's question is an answer to it. A job goes on
 * with whatever it is given, and a wish that was meant for the room would be
 * lost in it, so words that only might be one are asked about, and what was
 * passed on can be taken back for a moment. Pure, so the smoke checks the words.
 */

type Lines<T = string> = Record<SpokenLanguage, T>;
type Question = NonNullable<TalkJob["question"]>;

/** Words that turn to something else, or ask the room to do something for the person. */
const FOR_THE_ROOM = new RegExp(`^(?:(?:and|so|oh|okay|ok|well|hey|please|also|und|bitte|et|y|um|uh) )*(?:${[
	"actually|by the way|something else|different question|another (?:thing|question)|before i forget|meanwhile|in the meantime",
	"(?:remind|tell|show|help|give|get|find|send|read|teach|wake|call|explain to|play|bring) (?:me|us)|remember (?:that|to)|(?:i want|i d like|i need) you to|let s talk",
	"ubrigens|eigentlich|was anderes|etwas anderes|bevor ich es vergesse|inzwischen|nebenbei",
	"erinner\\w* (?:mich|uns)|hilf (?:mir|uns)|(?:erzahl|erklar|lies|bring|schick|merk)\\w* (?:mir|uns|dir)|ich mochte dass du",
	"au fait|autre chose|en fait|(?:rappelle|aide|raconte|explique|envoie|lis)\\w* (?:moi|nous)",
	"por cierto|otra cosa|en realidad|(?:recuerda|ayuda|cuenta|explica|manda|lee)(?:me|nos)",
].join("|")})(?= |$)`);
/** How answers begin that no other sentence begins with. */
const ANSWERS = /^(?:(?:um|uh|well|hm+|oh|also|ah) )*(?:yes|yep|yeah|yup|no|nope|nah|not|only|maybe|perhaps|probably|preferably|ideally|either|neither|both|none|any|anything|all of|at least|at most|around|about|roughly|under|over|up to|between|it depends|that depends|it doesn t matter|doesn t matter|i don t (?:mind|care|know)|don t know|no idea|not sure|up to you|you (?:choose|decide|pick)|whatever|whichever|ja|nein|nicht|nur|vielleicht|wahrscheinlich|am liebsten|egal|keine ahnung|weiss (?:ich )?nicht|ich weiss (?:es )?nicht|mindestens|hochstens|ungefahr|etwa|circa|beide|keins|kommt darauf an|das kommt|du entscheidest|oui|non|pas|seulement|peut etre|plutot|environ|au moins|peu importe|ca depend|comme tu veux|je ne sais pas|si|solo|quiza|quizas|tal vez|mas o menos|al menos|da igual|depende|como quieras|no lo se|no se)(?= |$)/;
const ASKS_COUNT = /(?:^| )(?:how (?:many|much|long|old|big|large|far|often)|wie (?:viel\w*|lange|gross|alt|weit|oft)|combien|cuant\w*)(?= |$)/;
const ASKS_WHEN = /(?:^| )(?:when|(?:what|which) (?:day|days|date|dates|time|month|week|weekend|year)|wann|welche\w* (?:tag|datum|monat|woche|wochenende|jahr)|um wie viel uhr|quand|quel\w* (?:jour|date|heure|mois|semaine)|cuando|que (?:dia|fecha|hora|mes|semana))(?= |$)/;
const ASKS_OPEN = /(?:^| )(?:what|which|who|whom|whose|where|why|how|was|welche\w*|wer|wen|wem|wo|wohin|warum|wie|quoi|quel\w*|qui|ou|pourquoi|comment|que|cual\w*|quien\w*|donde|por que|como)(?= |$)/;
const A_NUMBER = /\d|(?:^| )(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|\w+ty|dozen|hundred|thousand|half|few|couple|ein\w*|zwei|drei|vier|funf|sechs|sieben|acht|neun|zehn|elf|zwolf|\w+zehn|\w+zig|hundert|tausend|halb\w*|paar|un|une|deux|trois|quatre|cinq|sept|huit|neuf|dix|\w*vingt\w*|trente|quarante|cinquante|cent|mille|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|veint\w*|treinta|cuarenta|cincuenta|cien\w*|mil)(?= |$)/;
const A_TIME = /(?:^| )(?:\w+day|days?|weekend|today|tonight|tomorrow|january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|autumn|fall|winter|morning|noon|afternoon|evening|night|week|month|year|\w+tags?|\w+woch|sonnabend|wochenende|heute|morgen|januar|februar|marz|mai|juni|juli|oktober|dezember|fruhling|sommer|herbst|mittags?|abends?|woche|monat|jahr|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|aujourd|janvier|fevrier|mars|avril|juin|juillet|aout|matin|midi|soir|semaine|mois|lunes|martes|miercoles|jueves|viernes|sabado|domingo|manana|hoy|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|tarde|noche|semana|mes)(?= |$)/;
/** Longer than this, what is said to an open question has mostly something else in it. */
const SHORT = 6;

const sharesWord = (text: string, question: Question): boolean => {
	const theirs = telling([question.text, ...(question.options ?? [])].join(" ")).filter((word) => word.length > 3);
	return telling(text).some((word) => theirs.some((other) => near(word, other)));
};

/**
 * An answer that says itself which question it is for: "yes, lunch must be
 * served there". It counts whenever the question is on the screen, also before
 * the voice has read it out or after the room was asked something else.
 */
export function answersByName(text: string, question: Question): boolean {
	const said = plain(text);
	return ANSWERS.test(said) && !FOR_THE_ROOM.test(said) && isOwnAnswer(text) && sharesWord(text, question);
}

const BEGINS_WITH_YES = /^(?:(?:um|uh|well|oh|also|ah) )*(?:yes|yep|yeah|yup|ja|oui|si) (?!(?:and|but|then|so|und|aber|dann|et|mais|alors|y|pero|book|reserve|order|send|call|ask|do|use|take|try|add|put|save|change|make|buch\w*|reservier\w*|bestell\w*|schick\w*|ruf|frag|mach\w*|nimm|commande|envoie|appelle|fais|prends|reserva|pide|envia|llama|haz|toma) )/;
/**
 * "Yes, on sight" while the room asked nothing: a short yes with more in it can
 * only be for what stands on the screen, even where none of its words are known.
 */
export function mayAnswer(text: string): boolean {
	const said = plain(text);
	return BEGINS_WITH_YES.test(said) && said.split(" ").length <= SHORT && !FOR_THE_ROOM.test(said) && !FOR_THE_ROOM.test(said.replace(/^\S+ /, "")) && isOwnAnswer(text) && isOwnAnswer(text.replace(/^\s*\p{L}+[\s,.;:!]+/u, ""));
}

/** `unsure` is asked about; `no` is for the room. */
export function answersQuestion(text: string, question: Question): "yes" | "unsure" | "no" {
	const said = plain(text), asked = plain(question.text);
	if (FOR_THE_ROOM.test(said) || !isOwnAnswer(text)) return "no";
	if (ANSWERS.test(said)) return "yes";
	if (sharesWord(text, question)) return "yes";
	if (ASKS_COUNT.test(asked)) return A_NUMBER.test(said) ? "yes" : "unsure";
	if (ASKS_WHEN.test(asked)) return A_NUMBER.test(said) || A_TIME.test(said) ? "yes" : "unsure";
	return ASKS_OPEN.test(asked) && said.split(" ").length <= SHORT ? "yes" : "unsure";
}

export const IS_THAT_IT: Lines<(question: string) => string> = {
	en: (question) => `Is that your answer to: ${question}`,
	de: (question) => `Ist das deine Antwort auf: ${question}`,
	fr: (question) => `C'est ta réponse à : ${question}`,
	es: (question) => `¿Es tu respuesta a: ${question}`,
};
/** Asked when the room had a question of its own meanwhile: "yes, on site" could be for either. */
export const IS_THAT_FOR: Lines<(who: string) => string> = {
	en: (who) => `Is that for ${who}?`,
	de: (who) => `Ist das die Antwort für den Auftrag? ${who.charAt(0).toUpperCase()}${who.slice(1)} wartet noch.`,
	fr: (who) => `C'est la réponse pour ${who} ?`,
	es: (who) => `¿Es la respuesta para ${who}?`,
};
/** Said the first time an answer in own words is taken. Without the words one would say: right after it, they would sound like an echo. */
export const OR_TAKE_BACK: Lines = { en: "Tell me if I misheard you.", de: "Sag Bescheid, wenn ich mich verhört habe.", fr: "Dis-le-moi si j'ai mal compris.", es: "Avísame si te he entendido mal." };
export const NOT_PASSED_ON: Lines = { en: "Okay, I haven't passed it on. What shall I tell it?", de: "Okay, ich habe es nicht weitergegeben. Was soll ich ausrichten?", fr: "D'accord, je n'ai rien transmis. Que dois-je répondre ?", es: "Vale, no se lo he dicho. ¿Qué le digo?" };

const FOR_YOU = /(?:^| )(?:(?:for|to) (?:you|the room)|something else|a new (?:question|thing)|fur dich|an dich|fur den raum|(?:et)?was anderes|pour toi|autre chose|para ti|otra cosa)(?= |$)/;
const BACK = /^(?:(?:no|nein|non|oh|sorry|wait|warte|please|bitte|okay|ok) )*(?:take (?:it|that) back|undo(?: (?:it|that))?|cancel (?:it|that)|(?:you )?(?:misheard|got (?:that|it|me) wrong)(?: me)?|wrong|(?:that s|that is|that was|it s) (?:wrong|not (?:it|right|the answer|what i (?:said|meant)))|i didn t (?:say|mean) that|(?:nimm (?:das|es) )?zuruck(?:nehmen)?|das (?:war|ist|stimmt) (?:falsch|nicht(?: richtig)?|nicht die antwort)|falsch|du hast (?:mich falsch verstanden|dich verhort)|annule(?: ca)?|reprends(?: ca)?|c est faux|retira(?:lo)?|deshazlo|esta mal|eso no)(?: (?:please|bitte|s il te plait|por favor))?$/;

/** Of those, the ones that say the words were heard wrong or are to be nowhere, not only that they were no answer. */
const MISHEARD = /(?:^| )(?:take (?:it|that) back|undo|cancel (?:it|that)|misheard|got (?:that|it|me) wrong|i didn t (?:say|mean) that|zuruck(?:nehmen)?|falsch verstanden|verhort|annule|reprends|retira(?:lo)?|deshazlo)(?= |$)/;
const saysMisheard = (text: string): boolean => { const said = plain(text); return BACK.test(said) && MISHEARD.test(said); };
/** What stands before the right words: "I said Sunday", "Ich habe Sonntag gesagt". */
const I_SAID = /^(?:(?:no|nein|non|sorry|and|und|et|y)[\s,.!]+)?(?:(?:what )?i (?:actually |really )?(?:said|meant)(?: was)?|ich (?:sagte|meinte)|j['’]ai dit|je voulais dire|he dicho|dije|quer[ií]a decir)[\s,:]+(?=\S)|^(?:nein[\s,.!]+)?ich hab(?:e)? (?=.+ (?:gesagt|gemeint)[.!]*$)/i;
const SAID_LAST = / (?:gesagt|gemeint)(?=[.!]*$)/i;
/**
 * That the words were heard wrong, with the right ones where they follow at once: "You misheard me. I said Sunday."
 * They follow a full stop or an "I said": "take it back to the shop" is about something else. Null for anything else.
 */
export function misheard(text: string): { instead: string } | null {
	const words = text.trim().split(/\s+/);
	for (let count = words.length; count > 0; count--) {
		const first = words.slice(0, count).join(" "), rest = words.slice(count).join(" ");
		if (!saysMisheard(first)) continue;
		if (!rest) return { instead: "" };
		if (!I_SAID.test(rest)) return /[.!,;:–-]$/.test(first) ? { instead: rest } : null;
		const said = rest.replace(I_SAID, "");
		return { instead: said === rest || !/^(?:nein[\s,.!]+)?ich hab/i.test(rest) ? said : said.replace(SAID_LAST, "") };
	}
	return null;
}

/** What is said to words that were taken for a job's answer: they were for the room, or simply wrong; null for anything else. */
export function takesBack(text: string): "for the room" | "wrong" | null {
	const said = plain(text);
	if (said.split(" ").length <= 9 && FOR_YOU.test(said)) return "for the room";
	return BACK.test(said) || saysNo(text)?.more === false ? "wrong" : null;
}
