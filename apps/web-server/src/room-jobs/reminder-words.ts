/**
 * Which tasks are reminders, and how one is called. A reminder is something for the person to do: it comes due and stays
 * until they tick it off, where a task is done once its room has answered. Known from its instructions alone, so one that
 * the chat set, one made in Scheduled and one from before all this are treated alike. Browser-safe.
 */
import { addressesIn, namedSites } from "../web-names.js";

const ASKS = /^(?:please\s+)?(?:remind (?:me|us|them|the (?:user|person))(?:,? (?:to|about|of|that)|:)|tell (?:me|us|them|the (?:user|person)) (?:to|that it[’']s time to)|erinner[en]? (?:mich|uns|den nutzer|die nutzerin)(?: bitte)?(?: daran,?)?|rappelle[sz]?[- ](?:moi|nous)|recu[eé]rda(?:me|nos)|ricorda(?:mi|ci))\s+(.+)$/iu;
/** Said only if something is so, which the room has to look up first. "Remind me to ask if it's open" is none of these. */
const ONLY_IF = /(?<!\p{L})(?<!(?:check|ask|see|know|out|verify|sure|prüfen|fragen|schauen|sehen|ob),?\s)(?:if|unless|in case|as soon as|falls|sobald|außer wenn|dès que|en cuanto|appena)(?!\p{L})/iu;
/** Asks the room for something beside the reminding: "and tell me the weather". "And send Ann the list" is the person's own work. */
const ALSO_FOR_ME = /(?:[,;]|(?<!\p{L})(?:and|then|plus|und|dann|et|puis|y|luego|e|poi)(?!\p{L}))\s+(?:(?:then|also|please|dann|auch|bitte|aussi|también|anche)\s+)*(?:(?:send|tell|show|give|let|write|read|find|get|e?mail|schick[e]?|sag[e]?|zeig[e]?|gib|schreib[e]?|envoie|dis|montre|donne)[- ](?:me|us|mir|uns|moi|nous)|(?:mánda|envía|dí?|muéstra|dá)(?:me|nos)|(?:manda|invia|dim|mostra|dam)(?:mi|ci))(?!\p{L})/iu;

/** What it reminds of, in its own words; null for a task that is no reminder, or that has the room do something too. */
export function remindsOf(instructions: string): string | null {
	const said = instructions.trim().replace(/[\s.!]+$/u, "");
	if (said.length > 300 || /[.!?]\s+\p{Lu}|\n/u.test(said)) return null;
	const work = ASKS.exec(said)?.[1]?.trim();
	if (!work || ONLY_IF.test(work) || ALSO_FOR_ME.test(work) || addressesIn(said).length > 0 || namedSites(said).length > 0) return null;
	return work;
}

/** How each language opens a reminder of something to do, what the app calls it, and what joins the two and is no part of the words. "Remind me: " is the app's own, before words the person wrote in any language. */
const PLAIN = "Remind me: ";
const OPENINGS: ReadonlyArray<[RegExp, string]> = [
	[/^Remind me: /, ""],
	[/^(?:please )?(?:remind (?:me|us|them|the (?:user|person)),? (?:to|that) |tell (?:me|us|them|the (?:user|person)) (?:to|that it[’']s time to) )/i, "Reminder: "],
	[/^erinner[en]? (?:mich|uns|den nutzer|die nutzerin)(?: bitte)? daran,? /i, "Erinnerung: "],
	[/^rappelle[sz]?[- ](?:moi|nous) (?:de |d['’](?!abord)|que )/i, "Rappel : "],
	[/^recu[eé]rda(?:me|nos) (?:que |(?=\p{L}*[aeií]r(?:me|te|se|lo|la|le|nos|los|las|les)?(?!\p{L})))/iu, "Recordatorio: "],
	[/^ricorda(?:mi|ci) (?:di |che )/i, "Promemoria: "],
	// Of one thing, once: "about the dentist". "Of my appointments" is a list the room looks up.
	[/^(?:please )?remind (?:me|us|them|the (?:user|person)) (?:about|of) (?=(?:the|an?) \p{L}*[^s\P{L}]$)/iu, "Reminder: "],
	[/^erinner[en]? (?:mich|uns|den nutzer|die nutzerin)(?: bitte)? an (?:den|das|einen?) (?=\p{L}+$)/iu, "Erinnerung: "],
];
const ONE_THING = 6;
/** Any of these may hang on something, or ask the room for something: then its AI says it. */
const LEAVES_A_DOUBT = /[,;:()\n]|(?<!\p{L})(?:if|when|whenever|unless|once|whether|while|and|or|then|plus|with|including|include|from|using|today|todays|tonight|tomorrow|wenn|falls|sobald|sofern|ob|und|oder|dann|mit|aus|samt|inklusive|heute|morgen|si|s'il|s'ils|quand|lorsque|dès|et|ou|puis|avec|jour|aujourd'hui|demain|cuando|y|o|u|luego|con|hoy|mañana|se|quando|appena|e|ed|od|poi|oggi|domani|giorno)(?!\p{L})/iu;
/** Words of theirs with no opening that name a thing, "my appointments", and not what to do. */
const NAMES_A_THING = /^(?:\S+$|l['’]|(?:the|my|our|der|die|das|den|mein\p{L}*|unser\p{L}*|le|la|les|mon|ma|mes|nos|notre|el|los|las|mis?|nuestr\p{L}*|il|lo|i|gli|mio|mia|miei|mie|nostr\p{L}*)\s)/iu;
const SHORT = 10;

/** What the app says by itself when a reminder is due, whole and in its own language. Only where its words are surely plain: null for every other one, which the room's AI says as before. */
export function lineWhenDue(instructions: string, once: boolean): string | null {
	const asked = instructions.trim().replace(/[\s.!]+$/u, "");
	const at = OPENINGS.findIndex(([opens]) => opens.test(asked));
	if (remindsOf(instructions) === null || at < 0 || (at >= ONE_THING && !once)) return null;
	const [opens, called] = OPENINGS[at]!, words = asked.replace(opens, "");
	if (!words || (at === 0 && NAMES_A_THING.test(words)) || words.split(/\s+/).length > SHORT || LEAVES_A_DOUBT.test(words.replace(/’/g, "'"))) return null;
	return `${called}${words}${/[?…]$/u.test(words) ? "" : "."}`;
}

/** The instructions of a reminder the person wrote in words of their own, which may leave out the asking. */
export function reminderSaying(words: string): string {
	const said = words.trim();
	return ASKS.test(said) ? said : `${PLAIN}${said}`;
}
/** The same as its field shows them. */
export const reminderWords = (instructions: string): string => (instructions.startsWith(PLAIN) ? instructions.slice(PLAIN.length) : instructions);

/** "Remind Robin: time to sing a song", as some AIs write it for Robin themselves: "Remind me to sing a song". `names`: what the person is called. Only where the work comes right after the name: "Robin Meier" or "Robin and Ann" are others. */
export function remindsMe(instructions: string, names: readonly string[]): string {
	const said = instructions.trim(), called = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length);
	const [, asks, rest] = (called.length > 0 && new RegExp(`^(?:please\\s+)?(remind|tell|erinner[en]?)\\s+(?:${called.join("|")})((?:\\s*[,:–-])?\\s+(?:to(?! whom)|that|about|of|(?:it[’']?s |it is )?time|daran|an)(?!\\p{L}).+)$`, "isu").exec(said)) || [];
	if (!asks || !rest) return instructions;
	return `${/^e/i.test(asks) ? "Erinnere mich" : `${asks} me`}${rest.replace(/^[\s,:–-]*(?:(?:that )?it[’']?s time|it is time|time)(?= to )/iu, "")}`;
}

/** What joins the work to "remind me" and is no part of its name. */
const JOINS = /^(?:(?:to|about|of|that) |an (?:den|die|das|dem|einen|eine) |ans? |d['’]|d[ei] |que |che )/iu;
const NAME_WORDS = 7;

/** "Call the movers", from what it reminds of. */
export function nameOfWork(work: string): string {
	const short = work.replace(JOINS, "").split(/\s+/).slice(0, NAME_WORDS).join(" ").replace(/[,;:.!]+$/, "");
	return short.charAt(0).toUpperCase() + short.slice(1);
}

/** All it reminds of, where its name leaves some out: "Book the hall and ask about the key". */
export function wholeWork(task: { name: string; prompt: string }): string {
	const name = reminderName(task), work = allOf(remindsOf(task.prompt) ?? "");
	return work.length > name.length ? work : name;
}

/** A reminder's name as every place shows it: "Reminder: call the movers" and "Remind me to call the movers" say twice what it is. A name that is only the work's first words shows all of them, and each place cuts for itself. */
export function reminderName(task: { name: string; prompt: string }): string {
	const said = task.name.trim().replace(/^(?:a )?(?:reminder|erinnerung|rappel|recordatorio|promemoria)\s*(?::|–|-|\bto\b|\babout\b|\bfor\b|\ban\b)?\s*/iu, "");
	const name = nameOfWholeWork(ASKS.exec(said)?.[1] ?? said), work = remindsOf(task.prompt) ?? task.name;
	return !name || name === nameOfWork(work) ? allOf(work) : name;
}

const allOf = (work: string): string => nameOfWholeWork(work.replace(JOINS, ""));
const nameOfWholeWork = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
