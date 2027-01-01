// Whether a message asks for something at a time: a reminder, or a job done later or again and again.
//
// Read by the room, whose answer may promise it with nothing set up (nothing-opened.ts), and by the page, which says so.
// It would rather miss one than take talk for an ask: "remind me what we decided" asks for an answer now, and "give me
// tips I can use every day" is no job for every day. So a reminder has to name a time, and any other job begins with it.

import { timerAsReminder } from "./room-jobs/timer-words";

const START = String.raw`(?:^|[.!;:,–-]\s*|(?<!\p{L})(?:please|also|and|then|bitte|und|dann|auch|et|aussi|y|también|por favor|e|anche|per favore|s'il te plaît)\s+)`;
const WHEN = /\d|(?<!\p{L})(?:to(?:day|night|morrow)|noon|midnight|morning|afternoon|evening|(?:in an?|next|every|each) (?:minute|hour|day|week|month|year)|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|daily|weekly|monthly|heute|morgens?|mittags?|abends?|übermorgen|(?:nächste|jede)[nrs]? \p{L}+|(?:mon|diens|donners|frei|sams|sonn)tags?|mittwochs?|täglich|wöchentlich|demain|ce soir|matin|midi|(?:lun|mar|mercre|jeu|vendre|same)dis?|dimanches?|chaque|tous les|hoy|mañana|mediodía|(?:lun|mart|miércol|juev|viern)es|sábados?|domingos?|cada|todos los|domani|stasera|mattina|mezzogiorno|(?:lune|marte|mercole|giove|vener)dì|sabato|domenica|ogni)(?!\p{L})/iu;

const REMINDS: readonly RegExp[] = [
	new RegExp(String.raw`(?:${START}|(?<!\p{L})(?:(?:can|could|would|will) you(?: please)?|(?:want|like|need) you to)\s+)remind (?:me|us)(?!\s+(?:what|who|whom|whose|how|why|where|which|when|if|whether|of)(?!\p{L}))(?!\p{L})`, "iu"),
	/(?<!(?:not|n't|never) )(?<!\p{L})(?:set|create|add|make)(?: up)?(?: me)? (?:an? |the )?(?:\p{L}+ )?(?:reminder|alarm)(?!\p{L})/iu,
	new RegExp(String.raw`${START}erinner[en]? (?:mich|uns)(?!,? (?:was|wer|wen|wem|wie|warum|wo|welche\p{L}*|wann|ob)(?!\p{L}))(?!\p{L})|(?<!\p{L})(?:kannst|könntest|würdest) du (?:mich|uns)(?!\p{L}).{0,120}(?<!\p{L})erinnern(?!\p{L})`, "iu"),
	/(?<!\p{L})(?:rappelle[sz]?[- ](?:moi|nous)(?! (?:ce qu|qui|comment|pourquoi|où|quel))|rec[uo]é?rd[ae](?:me|nos)(?! (?:qué|que me|quién|cómo|dónde|cuál|por qué))|ricorda(?:mi|ci)(?! (?:cosa|chi|come|dove|perché|qual)))/iu,
];

const DAYS = String.raw`(?:day|morning|afternoon|evening|night|weekday|week|month|hour|(?:mon|tues|wednes|thurs|fri|satur|sun)day)`;
/** The time stands first, and the order right behind it: "Every morning at 8, send me the news". */
const JOBS: readonly RegExp[] = [
	new RegExp(String.raw`^(?:please )?(?:(?:every|each) ${DAYS}|tomorrow(?: ${DAYS})?|tonight|at \d|in \d+ (?:minutes?|hours?|days?)|on (?:${DAYS}|\d))(?:(?! i | we ).){0,40}?[\s,]+(?:please )?(?:send|tell|give|show|check|look|search|summari[sz]e|write|let me|collect|read|find|open)(?!\p{L})`, "iu"),
	new RegExp(String.raw`^(?:please )?(?:send|tell|give|show|check|look|search|summari[sz]e|write|collect|read|find|open)(?!\p{L}).{0,120}(?<!\p{L})(?:every|each) ${DAYS}s?(?: \p{L}+)? at \d`, "iu"),
	/^(?:bitte )?(?:jede[nrs]? \p{L}+|morgen(?: früh)?|heute abend|um \d|in \d+ (?:minuten|stunden|tagen)|am (?:\p{L}+tag|mittwoch|\d))(?:(?! ich | wir ).){0,40}?[\s,]+(?:bitte )?(?:schicke?|sage?|gib|zeige?|prüfe?|suche?|schreibe?|fasse?|schau|lies|öffne)(?!\p{L}| ich)/iu,
	/^(?:tous les|chaque|demain|à \d|dans \d+|cada|todos los|mañana|a las \d|ogni|domani|alle \d)(?!\p{L}).{0,40}?[\s,]+(?:envoie|dis|donne|montre|vérifie|cherche|résume|écris|envíame|mándame|dime|dame|muéstrame|busca|revisa|resume|escribe|mandami|inviami|dimmi|dammi|mostrami|cerca|controlla|riassumi|scrivi)(?!\p{L})/iu,
];

export function asksForATime(text: string): boolean {
	if (timerAsReminder(text)) return true;
	return text.split(/\n+|(?<=[!?])\s+|(?<=\p{L}\p{L}\p{L}\.)\s+/u).map((sentence) => sentence.trim()).some((sentence) => (WHEN.test(sentence) && REMINDS.some((form) => form.test(sentence))) || JOBS.some((form) => form.test(sentence)));
}

/** Steps that look something up or keep a note. After one of these, or a step that failed, nothing will happen at the time the person asked for. */
const NOTHING_LATER: ReadonlySet<string> = new Set(["web_search", "fetch_url", "memory_recall", "memory_learn_now", "memory_forget", "read_file", "search_file", "new_files", "keep_new_file", "read", "ls", "find", "grep", "check_jobs", "exxperts_guide", "make_image"]);
export const maySetUp = (tool: string): boolean => !NOTHING_LATER.has(tool);
