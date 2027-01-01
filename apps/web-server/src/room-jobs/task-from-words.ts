/**
 * The day, the time and the work of a reminder, read from the person's own message.
 *
 * A small AI called suggest_task four times without its date, though the person had written "on 5 January", and then said
 * that the reminder was set. So what the call leaves out is filled in from their words, and where no call comes at all, the
 * page draws the card from them itself (web-ui nothing-opened.ts). Only where it is plain: one day, or one way of
 * repeating, and one time. The person sees both on the card before they press Create. The plainest of them, asked for in
 * so many words and for once, is set without that press (`setAtOnce`). Browser-safe.
 */
import { timerAsReminder } from "./timer-words.js";
import { days, fieldTakes, isoDay, LOOSE_AFTER, LOOSE_BEFORE, MONTHS, only, partBefore, sameTime, times, timesOrUnsure } from "../room-browser/when-written.js";
import { addressesIn, namedSites } from "../web-names.js";
import { cronOfMonthDay, type MonthDay, monthDayWords, readMonthDay } from "../../../../pi-package/extensions/schedule-prompt/month-day.js";
import { nameOfWork, reminderSaying, remindsOf } from "./reminder-words.js";

/** Day words by how far off they are, and weekdays by their number. */
const NEAR: ReadonlyArray<readonly [number, RegExp]> = [
	[0, /(?<!\p{L})(?:today|tonight|this (?:morning|afternoon|evening)|heute|aujourd['’]hui|ce soir|hoy|oggi|stasera)(?!\p{L}|['’]s)/giu],
	// "Morgen" with a capital is the German morning, and "la mañana" the Spanish one.
	[1, /(?<!\p{L})(?:[Tt]omorrow|(?<!(?:jeden|guten|heute|am) )morgen|(?<![Aa]près[- ])[Dd]emain|(?<!\b(?:la|esta|[Pp]asado|después de) )[Mm]añana|[Dd]omani)(?!\p{L}|['’]s)/gu],
];
const WEEKDAYS = [
	"sunday|sonntag|dimanche|domingo|domenica", "monday|montag|lundi|lunes|lunedì", "tuesday|dienstag|mardi|martes|martedì", "wednesday|mittwoch|mercredi|miércoles|mercoledì",
	"thursday|donnerstag|jeudi|jueves|giovedì", "friday|freitag|vendredi|viernes|venerdì", "saturday|samstag|sonnabend|samedi|sábado|sabato",
].map((names) => new RegExp(`(?<!\\p{L})(?:${names})(?!\\p{L}|['’]s)`, "giu"));
/** "Next Tuesday" is another day to different people, and "last" and "every" are none. */
const NO_ONE_DAY = /(?<!\p{L})(?:next|last|every|each|nächste[nrsm]?|letzte[nrsm]?|jede[nrsm]?|chaque|tous les|cada|todos los|ogni|prossim[oa]|próxim[oa])\s+$/iu;
export const REPEATS = /(?<!\p{L})(?:every|each|daily|weekly|monthly|yearly|(?:mon|tues|wednes|thurs|fri|satur|sun)days|jede[nrsm]?|täglich|wöchentlich|monatlich|(?:mon|diens|donners|frei|sams|sonn)tags|mittwochs|chaque|tou(?:s|tes) les|cada|todos los|todas las|ogni|tutti i)(?!\p{L})/iu;
/** The day belongs to the work and not to the reminder: "about the invoice of 5 January". */
const OF_THE_WORK = /(?<!\p{L})(?:of|about|since|vom|über|seit|du|del|dal)\s+(?:the\s+)?$/iu;
/** "At 9" with nothing that says which half of the day, only where the other half would be said, and the hour of "at 10 in the morning". */
const HOUR = /(?<!\p{L})(?:at|um|à|a las|alle|para las)\s+(?<hour>\d{1,2})(?:\s?h)?(?:\s+(?:in the\s+)?(?<part>morning|afternoon|evening|morgens|vormittags|nachmittags|abends|du matin|du soir|de la mañana|de la tarde|di mattina|di sera))?(?=\s*(?:$|[,.;!?]|(?:to|on|that|about|tomorrow|today|an|daran|zu|am|morgen|heute|de|d['’]|que|di|che|demain|mañana|domani|look|check|tell|send|give|show|read|write|summari[sz]e|search|find|make|get|see|open|remind|please|schau|sag|schick|zeig|such|lies|prüfe?|erinnere?|bitte|regarde|dis|envoie|montre|mira|dime|envía|guarda|dimmi|manda)(?!\p{L})|d['’]))/giu;
/** What stands before a day or a time and goes with it: one such word and its article. In "turn the oven on at noon" the "on" is the work's. */
const LEADS = /(?:,\s*)?(?:(?<!\p{L})(?:on|at|for|am|um|à|per)\s+)?(?:(?<!\p{L})(?:the|this|den|dem|le|el|a las|la|il|alle)\s+)?$/iu;
/** "On tomorrow" is nobody's day: in "log on tomorrow" the "on" is the work's. */
const LEADS_NEAR = /(?<!\p{L})(?:for|per)\s+$/iu;
/** "Switch the heating on Friday": the "on" may be the work's, so it stays. */
const TURNED_ON = /(?<!\p{L})(?:turn|switch|put|try)\s+(?:(?!(?:on|out|off|up|down|back|away|in)(?!\p{L}))[\p{L}\p{N}'’-]+\s+){0,4}on\s+$/iu;
/** A day named beside another one is the same day said twice, "tomorrow, Friday" or "Friday, 5 January", only where nothing stands between them. */
const BESIDE_IT = /^[\s,.(]*(?:(?:on|at|the|am|um|den|dem|der|le|à|el|il|la|a|de|of)[\s,]+)*$/iu;
const LATE = /(?<!\p{L})(?:tonight|evening|afternoon|abends?|nachmittags?|soir|tarde|noche|sera|stasera)(?!\p{L})/iu;
const LATE_PART = "(?:evening|night|afternoon|abend|nachmittag|nacht|soir|après-midi|tarde|noche|sera|pomeriggio|notte)s?";
/** The evening is what comes back, "every night", or stands before the time as its day: "tonight", "tomorrow evening", "Montagabend". */
const EACH_EVENING = new RegExp(`(?<!\\p{L})(?:every|each|jede[nrs]?|chaque|tous les|toutes les|cada|todos los|todas las|ogni|tutte le) (?:\\p{L}+ )?${LATE_PART.replace("sera", "ser[ae]")}(?!\\p{L})`, "iu");
const ITS_EVENING = new RegExp(`(?<!\\p{L})(?:tonight|stasera|abends|nachts|nachmittags|(?:this|tomorrow|heute|morgen|ce|cet|demain|esta|questa|domani|mañana por la|\\p{L}+day|\\p{L}+tag|mittwoch) ?${LATE_PART})(?!\\p{L})`, "iu");
export const EARLY = /(?<!\p{L})(?:mornings?|morgens|(?:jeden|am|heute|diesen) morgen|früh|vormittags?|matins?|(?:la|las|esta) mañanas?|mattin[aeo]|stamattina)(?!\p{L})/iu;
/** With "tonight at 2" and "Montagmorgen um 6": words by which an hour before noon is what they mean. */
const BEFORE_NOON = new RegExp(`${EARLY.source}|(?<!\\p{L})(?:\\p{L}*(?:nachts?|night|tagmorgen)|mittwochmorgen|nuit|noche|notte)(?!\\p{L})`, "iu");
/** "A week on Monday", "Montag in zwei Wochen", "lundi en huit", "am Vorabend des 5. Januar": the day meant is another than the one it names. */
export const ANOTHER_DAY = /(?<!\p{L})(?:weeks? (?:on|from|after|tomorrow|today)|days? from (?:now|today|tomorrow|\p{L}+day)|fortnight|(?:mon|tues|wednes|thurs|fri|satur|sun)day week|after next|en (?:huit|quinze)|übernächste[nrsm]?|vorabend|vortag|eve of|veille d[eu]|víspera del?|vigilia d(?:i|el)|(?:second|third|fourth) (?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:easter|good|whit|black|cyber|palm|ash|holy|maundy|shrove|mothering|giving|super bowl) (?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:vendredi|jeudi|samedi) saint|(?:lundi|dimanche) de (?:pâques|pentecôte)|mardi gras|mercredi des cendres|jeudi de l['’]ascension|(?:viernes|jueves|sábado) santo|(?:lunes|domingo) de (?:pascua|ramos|resurrección)|miércoles de ceniza|(?:venerdì|giovedì|sabato) santo|(?:domenica|lunedì) di pasqua|mercoledì delle ceneri|(?:\p{L}+tag|mittwoch|sonnabend) (?:vor|nach) (?:ostern|pfingsten|weihnachten|neujahr|silvester)|(?:tag|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (?:darauf|danach|suivant|d['’]après))(?!\p{L})/iu;
const SO_MANY_ON = /(?<!\p{L})(?:in|dans|en|dentro de|tra|fra) (?:\p{L}+|\d+) (?:days?|weeks?|tagen?|wochen?|jours?|semaines?|días?|semanas?|giorn[oi]|settiman[ae])(?!\p{L})/giu;

interface Span { at: number; end: number }
/** Whether another day is meant than the ones named at `spans`. "In two weeks" is so beside a day or before all of them, and not in "remind me tomorrow that the rent is due in 14 days". */
export const anotherDay = (text: string, spans: readonly Span[]): boolean => ANOTHER_DAY.test(text) || [...text.matchAll(SO_MANY_ON)].some(({ index, 0: { length } }) => !spans.some(({ at }) => at < index) || spans.some(({ at, end }) => /^[\s,]*(?:(?:on|am|the|le|el|il) )?$/iu.test(end <= index ? text.slice(end, index) : text.slice(index + length, at))));
export interface WrittenMoment { date: string | null; time: string | null; /** Its time where the words leave open which half of the day: the likelier one. */ likely: string | null; /** They say which half it is: "in the evening", "19:00". */ sure: boolean; /** Not sure, and said in digits: "7:30" is open, and "8 Uhr" is the morning's unless the AI knows better. */ digits?: "open" | "plain"; /** The words without them. */ rest: string; /** How many days it names, plain or not. */ named: number; /** Counted from now, "in ten minutes": the moment itself. In the night the clocks go back, its day and time come twice. */ counted?: Date; /** The message asks to be reminded, and its hour may be the thing's and not the reminder's. */ ofTheThing?: true; /** A day it names stands beside neither the hour nor the asking. */ apart?: true; /** More is said of when than its days and hour hold, "Friday next week": which day it is, the AI knows better. */ more?: true; /** Whether its day stands beside the asking or beside an hour that is the reminder's. "To confirm the meeting on Friday" may name the thing's. */ placed?: true; /** It is a weekday alone that doesn't stand beside the asking: "to call Ann, after the holidays on Tuesday" means a later one. */ someWeek?: true }

const clock = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
/** "At 10 to call Ann" ends at 10, unlike "at 10 to 12". */
const GOES_ON = /^\s*,?\s*(?:to|a)\s+(?!\d|noon|midnight|the\b)(?=\p{L})/iu;
const looseAt = (text: string, { at, end }: Span): boolean => {
	// Only the words beside it say so, and a long message with many days was read to its ends for each of them.
	const before = text.slice(Math.max(0, at - 500), at), after = text.slice(end, end + 500);
	return LOOSE_BEFORE.test(before) || (LOOSE_AFTER.test(after) && !GOES_ON.test(after)) || OF_THE_WORK.test(before) || NO_ONE_DAY.test(before);
};

const COUNTS: Readonly<Record<string, number>> = Object.fromEntries([
	["a an one ein eine einer un une una uno", 1], ["two zwei deux dos due", 2], ["three drei trois tres tre", 3], ["four vier quatre cuatro quattro", 4], ["five fünf cinq cinco cinque", 5], ["six sechs seis sei", 6],
	["ten zehn dix diez dieci", 10], ["fifteen fünfzehn quinze quince quindici", 15], ["twenty zwanzig vingt veinte venti", 20], ["thirty dreißig dreissig trente treinta trenta", 30],
].flatMap(([names, count]) => String(names).split(" ").map((name) => [name, Number(count)] as const)));
const NUMBER = String.raw`\d{1,3}|${Object.keys(COUNTS).join("|")}`, MINUTES = "min(?:ute[ns]?|utos?|uti|s)?", HOURS = "(?:hours?|stunden?|heures?|horas?|or[ae])";
/** "In 3 minutes", "in 1 hour 20 minutes", "in an hour and a half": counted from now, so a room that doesn't know the clock can't get it wrong. Not "in 1 hour 30". */
const FROM_NOW = new RegExp(String.raw`(?<!\p{L})(?:in|dans|en|dentro de|tra|fra)\s+(?:(?<half>half an hour|einer halben stunde|une demi-heure|media hora|mezz['’]ora)|(?<ninety>(?:eineinhalb|anderthalb)\s+stunden)|(?<count>${NUMBER})\s+(?:(?<minutes>${MINUTES})|(?:(?<halves>and a half\s+hours)|${HOURS}(?:(?<halfMore>\s+(?:and a half|et demie|y media|e mezz[ao]))|(?:,?\s+(?:(?:and|und|et|y|e)\s+)?)(?<more>${NUMBER})\s+${MINUTES}|(?!(?:\s+|,\s+(?=\d+\s+min))(?:\d|half|halb|fifteen|twenty|thirty|forty|fünfzehn|zwanzig|dreißig|dreissig|quinze|vingt|trente|quince|veinte|treinta|quindici|venti|trenta)(?!\p{L}))))))(?!\p{L})`, "giu");
/** More time than was read: "in one hour | and forty-five minutes", "| & a half", "| or two". Whatever the number, the moment is then the AI's to say. */
const MORE_TIME = /^\s*,?\s*(?:[&+]|(?:and|und|et|y|e|or|oder|ou|o|plus)(?!\p{L})|(?!(?:to|for|about|that|zu|für|ans?|de|pour|para|que|di|per|che)\s)(?:[\p{L}\p{N}]+[\s-]+){1,3}min(?:ute[ns]?|utos?|uti|s)?(?!\p{L}))/iu;
/** "In 1:30 hours" is how long, and not half past one. */
const HOURS_AHEAD = /(?<!\p{L})(?:(?:in|dans|en|dentro de|tra|fra)\s+\d{1,2}[:.]\d\d\s?h(?:rs?)?|(?:in|dans|en|dentro de|tra|fra|by|um|de|di)\s+\d{1,2}[:.]\d\d\s?(?:hours?|std|stunden?|heures?|horas?|ore))(?!\p{L})/iu;
/** What stands after "about" or "that" says when the thing itself is: "about the call in 20 minutes". */
const OF_A_THING = /(?<!\p{L})(?:about|of|that|when|ans?|über|dass|que|sur|sobre|che|su)(?!\p{L})/iu;

/** The hour with the last point of "3 p.m. tomorrow", which ends no sentence. */
const withPoint = (text: string, { at, end }: Span): Span => ({ at, end: /[ap]\.m$/iu.test(text.slice(at, end)) && /^\.\s+(?!To(?:day|night|morrow)(?!\p{L}))/u.test(text.slice(end, end + 12)) ? end + 1 : end });

const ASKING = /(?<!\p{L})(?:(?:remind|tell) (?:me|us)|reminder|erinner[en]? (?:mich|uns)|(?:kannst|könntest|würdest) du (?:mich|uns)|rappelle[sz]?[- ](?:moi|nous)|recuérda(?:me|nos)|ricorda(?:mi|ci))(?!\p{L})/iu;
/** "The party starts at 5", "the call is at 5". */
const IT_DOES = /(?<!\p{L})(?:is|are|(?:start|begin|open|close|end|finishe|leave|arrive|come|land|depart|meet)s|(?<!to )(?:start|begin|open|close|end|finish|leave|arrive|come|land|depart|meet)|ist|sind|beginnt|startet|endet|öffnet|schließt|kommt|fährt|est|commence|finit|part|arrive|es|empieza|termina|sale|llega|è|inizia|finisce|parte|arriva)\s*$/iu;
/**
 * Whether the hour is the reminder's: beside the asking, "remind me tomorrow at 5 to", or at the end behind an "at" of its own.
 * "Tomorrow to move the meeting to 5pm" came at five, and its words had lost their end. What isn't sure waits for a press.
 */
function hourIsTheReminders(text: string, dayWords: readonly Span[], hour: Span): boolean {
	const asked = ASKING.exec(text);
	if (!asked || hour.at < asked.index) return true;
	// The days as one sign, so that what stands between is told apart from them.
	const signs = (from: number, to: number): string => [...dayWords].filter(({ at, end }) => at >= from && end <= to).sort((a, b) => b.at - a.at).reduce((words, { at, end }) => `${words.slice(0, at - from)}¤${words.slice(end - from)}`, text.slice(from, to));
	const before = signs(asked.index + asked[0].length, hour.at), after = signs(hour.end, text.length);
	if (/^[\s,]*(?:(?:¤|on|at|for|the|this|am|um|den|dem|le|à|el|a|las?|il|alle|per|para|please|bitte|again|daran|auch|noch)(?!\p{L})[\s,]*)*$/iu.test(before)) return true;
	if (!/^[\s,]*(?:(?:¤|on|am|the|this|le|el|il|please|bitte|thanks|thank you|danke)(?!\p{L})[\s,]*)*[\s.!?]*$/iu.test(after) && !/^\s+(?:zu \p{L}+n|\p{L}+zu\p{L}+n)[\s.!?]*$/iu.test(after)) return false;
	const led = /^(.*?)(?:[\s,]+(?:(?:on|am|the|le|el|il)\s+)?¤,?(?:\s+(?:at|um|à|a(?: las?)?|alle))?|[\s,]+(?:at|um))\s+$/isu.exec(before), work = led?.[1]?.replace(/^[\s,]*(?:(?:¤|on|am|daran|bitte|please)(?!\p{L})[\s,]*)*/iu, "");
	return work !== undefined && !/[,;:.!?]/.test(work) && !IT_DOES.test(work) && !/(?<!\p{L})(?:before|after|ahead|prior|earlier|vor|nach|vorher|voraus|avant|après|avance|antes|después|antelación|prima|dopo|anticipo)(?!\p{L})/iu.test(work) && !/^(?:about|of|that|ans?|über|dass|que|sur|sobre|che|su)(?!\p{L})/iu.test(work) && !/(?<!\p{L})(?:to|for|from|by|of|auf|für|von|vom|zum|pour|para|per)(?: the)?\s*$/iu.test(work);
}

/** Whether all days a message names are one moment said together, and not when the thing itself is: "the deadline is Friday". */
function dayIsTheReminders(text: string, dayWords: readonly Span[], clocks: readonly Span[]): boolean {
	const inOrder = [...dayWords].sort((a, b) => a.at - b.at);
	const between = (from: number, to: number): string => clocks.filter(({ at, end }) => at >= from && end <= to).sort((a, b) => b.at - a.at).reduce((words, { at, end }) => `${words.slice(0, at - from)} ${words.slice(end - from)}`, text.slice(from, to));
	return !inOrder.some(({ at }, index) => IT_DOES.test(text.slice(0, at).replace(LEADS, " ")) || (index > 0 && at > inOrder[index - 1]!.end && !BESIDE_IT.test(between(inOrder[index - 1]!.end, at))));
}

const PART_OF_DAY = "(?:in the )?(?:morning|afternoon|evening|night)|früh|vormittag|mittag|nachmittag|abend|matin|après-midi|soir|(?:por|de|en) la (?:mañana|tarde|noche)|mattina|pomeriggio|sera";
/** All that may stand between a day and what it goes with. */
const beside = (words: string): RegExp => new RegExp(`^\\s*(?:(?:${words}|${PART_OF_DAY})(?!\\p{L})\\s*)*$`, "iu");
const HOUR_THEN_DAY = beside("on|the|this|am|den|le|el|il|del|de|di"), DAY_THEN_HOUR = beside(",|at|by|um|gegen|à|a|las?|alle"), ASKED_THEN_DAY = beside("please|bitte|again|for|on|the|this|für|am|den|pour|le|para|el|per|il"), DAY_THEN_ASKED = beside(",|please|bitte|can|could|would|will|you|set|create|make|me|a");
const HOUR_BEHIND = new RegExp(`^,?\\s*(?:(?:${PART_OF_DAY})\\s+)?(?:at|um|gegen|à|a las?|alle)\\s+\\d`, "iu"), HOUR_BEFORE = /(?<!\p{L})(?:at|um|gegen|à|a las?|alle)\s+\d{1,2}(?:\s?h)?\s+(?:(?:on|am|le|el|il)\s+)?$/iu;
/** "For Friday" and "due Friday" say when the thing is needed. */
const NEEDED = /(?<!\p{L})(?:for|by|due|until|für|bis|fällig|pour|para|per|entro)\s+(?:(?:the|this|den|diesen|le|ce|el|este|il|questo|on|am)\s+)*$/iu;
/**
 * Whether each day stands right beside the hour or the asking. "At 5 pm to cancel the appointment tomorrow" and "to pack the
 * bag for Friday" name the day of the thing, and the reminder came after it.
 */
function dayStandsBeside(text: string, dayWords: readonly Span[], hour: Span): boolean {
	// The first alone: "remind me at 5 pm to send the team a reminder for tomorrow".
	const asked = ASKING.exec(text), ask = asked && { at: asked.index, end: asked.index + asked[0].length };
	// "Friday, 5 January" is one day.
	const together = [...dayWords].sort((a, b) => a.at - b.at).reduce<Span[]>((all, { at, end }) => { const last = all.at(-1); if (last && (at <= last.end || BESIDE_IT.test(text.slice(last.end, at)))) last.end = Math.max(last.end, end); else all.push({ at, end }); return all; }, []);
	return together.every(({ at, end }) => {
		if (ask && (ask.end <= at ? ASKED_THEN_DAY.test(text.slice(ask.end, at)) : end <= ask.at && DAY_THEN_ASKED.test(text.slice(end, ask.at)))) return true;
		return !NEEDED.test(text.slice(0, at)) && (hour.at < end && at < hour.end || (hour.end <= at ? HOUR_THEN_DAY.test(text.slice(hour.end, at)) : DAY_THEN_HOUR.test(text.slice(end, hour.at))));
	});
}

/** What makes another day of a weekday it stands beside: a week, a month. "The hotel in March tomorrow" is tomorrow. */
const LATER = new RegExp([
	String.raw`(?<!\p{L}|(?:this|diese[rn]?) )(?:weeks?|kw|\p{L}*wochen?|semaines?|semanas?|settiman[ae]|months?|monate?[ns]?|mois|(?<=(?:el|este|del|al|próximo) )mes|mese|years?|jahr(?:es)?|année|año|anno)(?: ?\d{1,2})?(?!\p{L})`,
	String.raw`(?<!\p{L})(?:${MONTHS.flat().join("|")})(?!\p{L})`,
].join("|"), "giu");
const NUMBERED = /(?<![\d.:])\d{1,2}(?=(?:st|nd|rd|th)(?!\p{L}))|(?<=(?<!\p{L})(?:den|dem|der|am) )\d{1,2}(?=\.(?!\d))/giu;
const MIDNIGHT = /(?<!\p{L})(?:midnight|mitternacht|minuit|medianoche|mezzanotte)(?!\p{L})|(?<![\d:.])(?:24|0) ?uhr(?!\p{L})|(?<![\d:.])24[:.]00(?!\d)/giu;
/** "Thursday 7", "jeudi 7", and no hour. */
const DAY_NUMBER = /^,?\s(?:(?:the|den|dem|der|le|el|il)\s)?(\d{1,2})(?:st|nd|rd|th|\.(?!\d))?(?!\p{L}|[\d:.]|\s?(?:uhr|h|am|pm|[ap]\.m|o['’]?clock|heures?|horas?|ore)(?!\p{L}))(?=\s*(?:$|[,;!?)]|(?:at|um|à|a|alle|to|for|about|an|ans|daran|de|di|que|che|\p{L}+[aeií]r(?:me|te|se|l[aeo]s?)?)(?!\p{L})|d['’]))/iu;
const WHICH_OF_THEM = /(?<!\p{L})(?:first|second|third|fourth|fifth|last|(?:erst|zweit|dritt|viert|fünft|letzt)e[nrsm]?|premier|deuxième|troisième|dernier|primer|segundo|tercer|último|primo|secondo|terzo|ultimo)\s+$/iu;
const SMALL_BETWEEN = new RegExp(`^[\\s,(]*(?:(?:on|at|in|the|of|this|next|following|coming|próxim[oa]|prossim[oa]|prochaine?|am|im|um|den|dem|der|des|die|(?:nächst|kommend|folgend|zweit|dritt|letzt|neu)e[nrsm]?|a|à|en|le|la|el|il|de|du|del|della|di|new|${PART_OF_DAY.replace("(?:in the )?", "")})(?!\\p{L})[\\s,]*)*$`, "iu");
/** Whether the words say more of the day than was read, so that it may be another. "To send the January report" is of the work. */
function moreIsSaid(text: string, { week, near, plainDays, moment, date }: { week: readonly Span[]; near: readonly Span[]; plainDays: readonly Span[]; moment: readonly Span[]; date: string }): boolean {
	const asked = ASKING.exec(text), ask = asked && { at: asked.index, end: asked.index + asked[0].length };
	const beside = (form: RegExp, spans: readonly Span[], means = (_: string): boolean => true): boolean => [...text.matchAll(form)].some((match) => {
		const at = match.index, end = at + match[0].length;
		return means(match[0]) && !plainDays.some((span) => span.at <= at && end <= span.end) && spans.some((span) => SMALL_BETWEEN.test(span.end <= at ? text.slice(span.end, at) : end <= span.at ? text.slice(end, span.at).replace(/^(?:st|nd|rd|th|\.)/iu, "") : ""));
	});
	const other = (number: string): boolean => Number(number) !== Number(date.slice(8)), all = ask ? [...moment, ask] : moment;
	if (beside(MIDNIGHT, all) || (plainDays.length === 0 && beside(NUMBERED, all, other)) || (ask !== null && SOME_TIME_AHEAD.test(text.slice(ask.end, ask.end + 60).replace(/^\s+/u, "").split(/(?<!\p{L})(?:to|daran|an|ans|about|that|de|que|di)(?!\p{L})/iu)[0]!))) return true;
	if (plainDays.length + near.length > 0) return false;
	return beside(LATER, all) || week.some(({ at, end }) => { const number = DAY_NUMBER.exec(text.slice(end, end + 40))?.[1]; return /^,?\s\(?\d{1,2}\/\d/.test(text.slice(end, end + 8)) || WHICH_OF_THEM.test(text.slice(Math.max(0, at - 30), at)) || (number !== undefined && other(number)); });
}
/** "Tonight at 1", "heute Abend um 12": the night is the next day's already. "Morgen um 3 Uhr nachts" is tomorrow's. */
const NIGHT = String.raw`(?<!\p{L})(?:tonight|this evening|(?<!(?:good|gute|guten) )(?:nights?|evenings?|nachts?|(?!sonnabends?(?!\p{L}))\p{L}*abends?)|nuit|soir|noche|notte|sera|stasera|stanotte)`;
const NIGHT_THEN_HOUR = new RegExp(String.raw`${NIGHT}[\s,]+(?:(?:at|um|gegen|à|a las?|alle)\s+)?[\p{L}\d:.]+(?:\s?(?:uhr|h|am|a\.m\.))?$`, "iu"), THIS_NIGHT = new RegExp(String.raw`(?<!\p{L})(?:tonight|this evening|(?:heute|diese) (?:nacht|abend)|ce soir|cette nuit|esta noche|stasera|stanotte)(?!\p{L})`, "iu");

/** The moment a message counts from now, as `momentWritten` gives one. Undefined where it counts none, or not plainly. */
function countedFromNow(text: string, now: Date, others: number): WrittenMoment | undefined {
	const all = [...text.matchAll(FROM_NOW)], span = all[0];
	if (!span || all.length > 1 || others > 0 || REPEATS.test(text) || OF_A_THING.test(text.slice(0, span.index)) || MORE_TIME.test(text.slice(span.index + span[0].length))) return undefined;
	const { half, ninety, count, minutes, halves, halfMore, more } = span.groups!, numberOf = (said = "0"): number => COUNTS[said.toLowerCase()] ?? Number(said), many = numberOf(count);
	const ahead = half ? 30 : ninety ? 90 : minutes ? many : many * 60 + (halves || halfMore ? 30 : numberOf(more));
	// To the second, so that "in 2 minutes" at 13:01:40 comes at 13:03:40 and is called 13:03, as anyone counts it.
	const at = new Date(now.getTime() + ahead * 60_000);
	if (!(ahead > 0)) return undefined;
	const rest = `${text.slice(0, span.index)} ${text.slice(span.index + span[0].length)}`.replace(/\s+/g, " ").replace(/\s+([,.;!?])/g, "$1").trim();
	return { date: isoDay(at), time: clock(at.getHours() * 60 + at.getMinutes()), likely: null, sure: true, rest, named: 1, counted: at };
}

/** Whether the evening is the time's own, and not the work's: "at 9 to buy tickets for the evening show". */
export const lateSaid = (words: string): boolean => {
	const hour = words.search(HOUR), at = Math.min(times(words)[0]?.at ?? Infinity, hour === -1 ? Infinity : hour);
	return EACH_EVENING.test(words) || (ITS_EVENING.exec(words)?.index ?? Infinity) < at;
};

/** The one day and the one time a message names, as a task holds them. Null for each that isn't plain, and for a moment that is over. */
export function momentWritten(written: string, now: Date, /** The message, where `written` is what is left of it without "every evening". */ whole = written): WrittenMoment {
	const text = timerAsReminder(written) ?? written;
	const none = { date: null, time: null, likely: null, sure: false, rest: text, named: 0 };
	if (text.length > 600 || HOURS_AHEAD.test(text)) return none;
	const plainDays = days(text), near: Array<Span & { date: Date }> = [];
	const ahead = (by: number): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() + by);
	for (const [by, form] of NEAR) for (const match of text.matchAll(form)) near.push({ at: match.index, end: match.index + match[0].length, date: ahead(by) });
	// Its own day of the week is today or a week from now: left open.
	const week = WEEKDAYS.flatMap((form, day) => [...text.matchAll(form)].map((match) => ({ at: match.index, end: match.index + match[0].length, day })));
	const allDays: Span[] = [...plainDays, ...near, ...week];

	// "Half past five" is the afternoon's to most, and "half past nine tonight" the evening's.
	const evening = lateSaid(whole), late = evening || (LATE.test(whole) && !EARLY.test(whole));
	const halfOpen = (minutes: number): boolean => minutes < 7 * 60 || (minutes < 13 * 60 && late);
	// So is "7:30", though five to seven in digits is the morning's.
	let clocks: Array<Span & { from?: number; minutes: number; loose: boolean; open: boolean; digits?: "open" | "plain" }> = timesOrUnsure(text).map((each) => {
		if (each.unsure) return { ...each, open: false };
		const digits = each.half || each.minutes < 60 || each.minutes >= 720 || /^[^1-9]/.test(each.text) ? undefined : !each.open ? "plain" : /^\d[:.]/.test(each.text) ? "open" : undefined;
		return { ...each, loose: digits ? evening || (digits === "open" && each.minutes < 300) : each.open === true && halfOpen(each.minutes), open: each.open === true || digits !== undefined, ...(digits ? { digits } : {}) };
	});
	const bare = [...text.matchAll(HOUR)].filter((match) => !clocks.some((each) => each.at < match.index + match[0].length && match.index < each.end)).flatMap((match) => {
		const hour = Number(match.groups!.hour), part = match.groups!.part;
		if (hour > 23 || hour < 1) return [{ at: match.index, end: match.index + match[0].length, minutes: 0, loose: true, open: false }];
		const evening = part !== undefined && !/morn|morg|vorm|matin|la mañana|mattina/i.test(part);
		return [{ from: partBefore(text, match.index), at: match.index, end: match.index + match[0].length, minutes: (evening && hour < 12 ? hour + 12 : hour) * 60, loose: part === undefined ? halfOpen(hour * 60) : hour === 12 && /even|abend|soir|sera/i.test(part), open: part === undefined && hour < 13 }];
	});
	clocks = [...clocks, ...bare];
	const counted = countedFromNow(text, now, allDays.length + clocks.length);
	if (counted) return counted;
	const hour = only(clocks);
	const its = hour ? withPoint(text, { at: hour.from ?? hour.at, end: hour.end }) : null;
	const ofTheThing = its !== null && !hourIsTheReminders(text, allDays, its), apart = its !== null && !dayStandsBeside(text, allDays, its);
	const time = hour && !hour.loose && !looseAt(text, hour) ? hour.minutes : null;

	const likely = hour?.open && hour.loose && hour.minutes < 720 && !looseAt(text, hour) ? hour.minutes + 720 : null;

	let date: string | null = null;
	if (allDays.length > 0 && !REPEATS.test(text) && !anotherDay(text, allDays) && !allDays.some((span) => looseAt(text, span))) {
		const [written, one, weekday] = [only(plainDays), only(near), only(week)];
		if (plainDays.length <= 1 && near.length <= 1 && week.length <= 1) {
			if (written) date = fieldTakes("date", text.slice(written.at, written.end), now);
			else if (one) date = isoDay(one.date);
			else if (weekday && weekday.day !== now.getDay()) date = isoDay(ahead((weekday.day - now.getDay() + 7) % 7));
			// Two ways of saying the day that don't agree are two days: "tomorrow" and "the meeting on 5 January".
			if (date && one && isoDay(one.date) !== date) date = null;
			if (date && weekday && new Date(`${date}T12:00`).getDay() !== weekday.day) date = null;
		}
	}
	const asking = ASKING.exec(text), first = Math.min(...[...allDays, ...(hour ? [{ at: hour.from ?? hour.at }] : [])].map(({ at }) => at)), last = Math.max(...[...allDays, ...(hour ? [hour] : [])].map(({ end }) => end));
	const asked = asking !== null && !apart && (asking.index < first ? ASKED_THEN_DAY.test(text.slice(asking.index + asking[0].length, first).replace(/^\s*daran,?|\s(?:at|um|à)\s+$/giu, " ")) : DAY_THEN_ASKED.test(text.slice(last, asking.index)));
	const withHour = hour ? !ofTheThing || bare.some(({ at }) => at === hour.at) : allDays.some(({ at, end }) => HOUR_BEHIND.test(text.slice(end, end + 40)) || HOUR_BEFORE.test(text.slice(Math.max(0, at - 20), at)));
	const placed = date !== null && !apart && (asked || withHour), someWeek = date !== null && !asked && plainDays.length + near.length === 0;
	const small = hour ? (hour.minutes < 5 * 60 || (hour.minutes >= 720 && hour.minutes < 780)) && (THIS_NIGHT.test(text) || NIGHT_THEN_HOUR.test(text.slice(0, hour.end))) : /(?<![\d:.])12(?:[:.]\d\d)?(?![\d:.])/.test(text) && new RegExp(NIGHT, "iu").test(text);
	const more = date !== null && (small || moreIsSaid(text, { week, near, plainDays, moment: [...allDays, ...clocks], date }));
	if (more) date = null;
	// "Tomorrow at noon to tell Ben the deadline is Friday": on a Thursday both are one day, and still the Friday is the thing's.
	if (date && !dayIsTheReminders(text, allDays, clocks)) date = null;
	if (date && (date < isoDay(now) || (date === isoDay(now) && time !== null && time <= now.getHours() * 60 + now.getMinutes()))) date = null;

	let rest = text;
	// "This evening at 8:00" is a day and a time that share a word.
	const spans = [...allDays, ...clocks.map(({ from, at, end }) => ({ at: from ?? at, end }))].sort((a, b) => a.at - b.at).reduce<Span[]>((all, { at, end }) => { const last = all.at(-1); if (last && at < last.end) last.end = Math.max(last.end, end); else all.push({ at, end }); return all; }, []);
	for (const { at, end } of spans.reverse()) rest = `${TURNED_ON.test(rest.slice(0, at)) ? rest.slice(0, at) : rest.slice(0, at).replace(near.some((day) => day.at === at) ? LEADS_NEAR : LEADS, " ")} ${rest.slice(end)}`;
	return { date, time: time === null ? null : clock(time), likely: likely === null ? null : clock(likely), sure: time !== null && !hour!.open, ...(time !== null && hour!.digits ? { digits: hour!.digits } : {}), ...(ofTheThing ? { ofTheThing } : {}), ...(apart ? { apart } : {}), ...(more ? { more } : {}), ...(placed ? { placed } : {}), ...(someWeek ? { someWeek } : {}), rest: rest.replace(/\s+/g, " ").replace(/\s+([,.;!?])/g, "$1").trim(), named: allDays.length };
}

const WEEKDAY = WEEKDAYS.map((form) => `(${form.source.replace(/^[^)]*\)\(\?:|\)\(\?!.*$/g, "")})`).join("|");
/** "Every Friday", "on Fridays", "jeden Freitag", "tous les vendredis". The groups hold the weekday, in the order of WEEKDAYS. */
const EACH_WEEK = new RegExp(`(?<!\\p{L})(?:(?:every|each|jede[nrsm]?|chaque|tous les|cada|todos los|ogni)\\s+(?:${WEEKDAY})s?|(?:on\\s+)?(?:(?:${WEEKDAY})s))(?!\\p{L}|['’]s)`, "giu");
const EACH_WEEKDAY = /(?<!\p{L})(?:(?:every|each) (?:weekday|working day)|(?:on )?weekdays|jeden werktag|werktags)(?!\p{L})/giu;
const EACH_DAY = /(?<!\p{L})(?:(?:every|each) (?:day|morning|afternoon|evening)|daily|jeden (?:tag|morgen)|täglich|chaque (?:jour|matin)|tous les (?:jours|matins)|cada (?:día|mañana)|todos los días|todas las mañanas|ogni (?:giorno|mattina)|tutti i giorni)(?!\p{L}{2})/giu;
/** Anything that ends it, starts it later or leaves some out: more than a card's days and time can hold. */
const NOT_ALWAYS = /(?<!\p{L})(?:until|till|except|but|starting|beginning|from|for the next|during|other|second|first|last|bis|außer|ausser|ab|jusqu['’]\p{L}+|sauf|hasta|excepto|desde|fino|tranne|(?:in|im|en|a) (?:january|february|march|april|may|june|july|august|september|october|november|december|januar|februar|märz|mai|juni|juli|oktober|dezember))(?!\p{L})/iu;

type Often = { repeat: "day" | "weekday" } | { repeat: "week"; days: string[] } | { repeat: "month"; /** As a call names it: "first Sunday", "15th". */ on: string };
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const WHICH = ["first|1st|ersten?|premier|première|primer[oa]?|prim[oa]", "second|2nd|zweiten?|deuxième|segund[oa]|second[oa]", "third|3rd|dritten?|troisième|tercer[oa]?|terz[oa]", "fourth|4th|vierten?|quatrième|cuart[oa]|quart[oa]", "last|letzten?|dernier|dernière|últim[oa]|ultim[oa]"];
const WHICH_DAY = `(?:${WHICH.map((names) => `(${names})`).join("|")})\\s+(?:${WEEKDAY}|(day|tag|jour|día|giorno))|(?:day\\s+)?(\\d{1,2})(?:st|nd|rd|th|\\.|er)?`;
const EACH_MONTH = "(?:every|each) month|monthly|jeden monat|monatlich|chaque mois|tous les mois|cada mes|todos los meses|ogni mese|tutti i mesi";
/** "Every first Sunday of the month", "on the 15th of each month", "every month on the last day". "Every second Sunday" alone is every other week, so the month has to be named. */
const MONTHLY = [
	`(?:(?:(?:on|am|le|el|il)\\s+)?(?:the\\s+)?|(every|each|jede[nrm]|chaque|cada|ogni)\\s+)(?:${WHICH_DAY})\\s+(?:(?:of|in)\\s+(?:(every|each)|the)|(jede[ns])|im|des|(de chaque|de cada|di ogni)|du|del)\\s+(?:month|monate?s?|mois|mes|mese)`,
	`(?:${EACH_MONTH}),?\\s+(?:on\\s+(?:the\\s+)?|am\\s+|le\\s+|el\\s+|il\\s+)(?:${WHICH_DAY})`,
].map((form) => new RegExp(`(?<!\\p{L})(?:${form})(?!\\p{L}|\\d|[:.]\\d|\\s*(?:am|pm|uhr)(?!\\p{L}))`, "giu"));

/** The one day of every month a message names, and its words without that. */
export function monthlyWritten(text: string): { on: MonthDay; rest: string } | null {
	const spans: Array<Span & { on: MonthDay }> = [];
	for (const [form, regex] of MONTHLY.entries()) for (const match of text.matchAll(regex)) {
		// The first form says that it comes back in one of four places: "every" before it, or "each", "jedes", "de cada" behind it.
		const groups = form === 0 ? match.slice(2, -3) : match.slice(1);
		if (form === 0 && !match[1] && !match.slice(-3).some(Boolean)) continue;
		const which = groups.slice(0, 5).findIndex(Boolean) + 1, weekday = groups.slice(5, 12).findIndex(Boolean), date = groups[13];
		const on: MonthDay | null = date ? readMonthDay(date) : weekday >= 0 ? { nth: which, weekday } : which === 1 ? { day: 1 } : which === 5 ? { day: 31 } : null;
		if (on && !spans.some(({ at, end }) => match.index < end && at < match.index + match[0].length)) spans.push({ at: match.index, end: match.index + match[0].length, on });
	}
	const one = spans.length === 1 ? spans[0]! : null;
	return one && !OF_THE_WORK.test(text.slice(0, one.at)) ? { on: one.on, rest: `${text.slice(0, one.at)} ${text.slice(one.end)}` } : null;
}

/** The days as they begin, also with the accents left out: "Tuesdays", "Dienstagabend", "lunedi". */
const DAY_BEGINS = WEEKDAYS.map((form) => form.source.replace(/^[^)]*\)\(\?:|\)\(\?!.*$/g, "").replace(/[áéì]/g, (letter) => `[${letter}${{ "á": "a", "é": "e", "ì": "i" }[letter]}]`));
const NAMED_DAY = `(?:${DAY_BEGINS.join("|")})s?(?:\\s?(?:morning|afternoon|evening|night|früh|morgens?|vormittags?|mittags?|nachmittags?|abends?|matin|après-midi|soir|mattina|pomeriggio|sera)| (?:por|en|a) la (?:mañana|tarde|noche))?(?!\\p{L}|['’]s)`;
const ON_THE = "(?:on|am|an|den|le|les|el|los|il|la|le|di)";
const BEFORE_DAY = `(?:(?:${ON_THE}|every|each|jede[nrs]?|chaque|tous les|cada|todos los|ogni)\\s)?`;
const NAMED_DAYS = `${NAMED_DAY}(?:(?:\\s?,|\\s(?:and|und|sowie|et|y|e|ed)|\\s?&){1,2}\\s${BEFORE_DAY}${NAMED_DAY}){0,6}`;
const EACH_WEEK_ALONE = "(?:(?:every|each) week|weekly|jede woche|wöchentlich|chaque semaine|toutes les semaines|cada semana|todas las semanas|semanalmente|ogni settimana|tutte le settimane|settimanalmente)(?!\\p{L}|['’]s)";
const CLOCK_BETWEEN = "(?:,?\\s(?:at|um|à|a las?|alle)\\s\\d{1,2}(?:[:.]\\d{2}|\\s?h(?:\\d{2})?)?(?:\\s?(?:uhr|am|pm|[ap]\\.m\\.))?)?";
/** "Every week on Tuesday", "jede Woche um 9 Uhr am Dienstag und Freitag", "le mardi, chaque semaine". The day stands beside the week, or it is of the work: "every week tell me what is due on Friday". Without "on" only where nothing but a time or a comma follows. */
const WEEK_ON_DAYS = [
	`(?<week>${EACH_WEEK_ALONE})(?<clock>${CLOCK_BETWEEN}),?\\s(?:${ON_THE}\\s(?<days>${NAMED_DAYS})|(?<bare>${NAMED_DAYS})(?=\\s?(?:$|[,:]|(?:at|um|à|a las?|alle)\\s)))`,
	`${BEFORE_DAY}(?<days>${NAMED_DAYS}),?\\s(?:(?:of|de|di)\\s)?(?<week>${EACH_WEEK_ALONE})`,
].map((form) => new RegExp(`(?<![\\p{L}\\p{N}-])${form}`, "iu"));
/** What ties a day to another one that the forms above don't take in: "Tuesday to Friday", "Tuesday or Friday", "on Monday at 9 and on Friday", "Mondays and also Fridays". */
const TIED = "\\s?(?:-|–|&|\\+|(?:and|und|sowie|et|y|e|ed|plus|or|oder|ou|o|u|to|till|until|through|thru|bis|à|au|a|al|hasta|fino a|fino al)(?:\\s(?:also|then|auch|dann|aussi|puis|también|luego|anche|poi))?(?!\\p{L}))\\s?";
const MORE_BEHIND = new RegExp(`^${CLOCK_BETWEEN},?${TIED}${BEFORE_DAY}${NAMED_DAY}`, "iu");
const MORE_BEFORE = new RegExp(`(?<!\\p{L})${NAMED_DAY}${CLOCK_BETWEEN},?${TIED}$`, "iu");

/** The days of every week a message names beside "every week", 0 for Sunday, and its words without them. */
export function weekDaysWritten(text: string): { days: number[]; /** The words that say it. */ said: string; at: number; rest: string } | null {
	for (const form of WEEK_ON_DAYS) {
		const match = form.exec(text);
		if (!match) continue;
		const { days, bare, clock } = match.groups!, named = days ?? bare!, end = match.index + match[0].length;
		// "Every Monday tell me what was sold on Friday each week": what says how often already stood before it.
		if ([EACH_WEEK, EACH_WEEKDAY, EACH_DAY].some((often) => text.slice(0, match.index).search(often) >= 0)) return null;
		if (MORE_BEHIND.test(text.slice(end, end + 100)) || MORE_BEFORE.test(text.slice(Math.max(0, match.index - 100), match.index))) return null;
		return { days: DAY_BEGINS.flatMap((names, day) => (new RegExp(`(?<!\\p{L})(?:${names})`, "iu").test(named) ? [day] : [])), said: match[0], at: match.index, rest: `${text.slice(0, match.index)}${clock ?? ""} ${text.slice(end)}` };
	}
	return null;
}

/** The one way of repeating a message names, and its words without that. Null where there is none, or it isn't plain. */
export function oftenWritten(text: string): { often: Often; rest: string } | null {
	const monthly = monthlyWritten(text);
	if (monthly) return NOT_ALWAYS.test(monthly.rest) || REPEATS.test(monthly.rest) ? null : { often: { repeat: "month", on: monthDayWords(monthly.on) }, rest: monthly.rest };
	if (NOT_ALWAYS.test(text)) return null;
	const weekly = weekDaysWritten(text);
	if (weekly) return REPEATS.test(weekly.rest) || OF_THE_WORK.test(text.slice(0, weekly.at)) ? null : { often: { repeat: "week", days: weekly.days.map((day) => SHORT_DAYS[day]!) }, rest: weekly.rest };
	const spans: Array<Span & { often: Often }> = [];
	for (const match of text.matchAll(EACH_WEEK)) {
		const day = match.slice(1).findIndex((group) => group !== undefined) % 7;
		spans.push({ at: match.index, end: match.index + match[0].length, often: { repeat: "week", days: [SHORT_DAYS[day]!] } });
	}
	for (const [form, repeat] of [[EACH_WEEKDAY, "weekday"], [EACH_DAY, "day"]] as const) for (const match of text.matchAll(form)) spans.push({ at: match.index, end: match.index + match[0].length, often: { repeat } });
	const one = only(spans);
	if (!one || LOOSE_AFTER.test(text.slice(one.end)) || OF_THE_WORK.test(text.slice(0, one.at))) return null;
	const rest = `${text.slice(0, one.at)} ${text.slice(one.end)}`;
	return REPEATS.test(rest) ? null : { often: one.often, rest };
}

export const minutesOf = (time: string): number => { const [hour, minute] = time.split(":").map(Number); return hour! * 60 + minute!; };

/** What the person wrote of when a task comes, as the card holds it. */
export type WrittenWhen = { time: string } & ({ repeat: "once"; date: string } | { repeat: "day" | "weekday" } | { repeat: "week"; /** 0 is Sunday. */ days: number[] } | { repeat: "month"; on: MonthDay });
const REMINDS = /(?<!\p{L})(?:remind|erinner|rappel|recuérd|recordatorio|ricord|promemoria)/iu;
/** The time belongs to what they are reminded of: "the train is at 9, remind me an hour before". */
const SHIFTED = /(?<!\p{L})(?:before|earlier|ahead|in advance|prior|vorher|früher|zuvor|davor|avant|avance|antes|prima|anticipo)(?!\p{L})/iu;

/** The day, the time and the repeating the person wrote for a task, where what is filled in says another: the card then holds theirs. Null where nothing differs or it isn't plain. */
export function otherThanWritten(when: { repeat?: unknown; date?: unknown; time?: unknown; days?: unknown; on?: unknown }, words: string, now: Date): WrittenWhen | null {
	if (words.length > 300 || SHIFTED.test(words) || typeof when.time !== "string" || !["once", "day", "weekday", "week", "month"].includes(String(when.repeat))) return null;
	const often = oftenWritten(words);
	if (!often && !REMINDS.test(words)) return null;
	const { date, time, likely, sure, named, counted, ofTheThing, placed, someWeek } = momentWritten(often?.rest ?? words, now, words);
	// A minute or two off is the time its answer took.
	if (counted && when.repeat === "once" && Math.abs(Date.parse(`${String(when.date)}T${when.time}`) - Date.parse(`${date}T${time}`)) <= 2 * 60_000) return null;
	// A day beside the repeating is when it begins, or belongs to the work.
	if (often && named > 0) return null;
	const wrote = ofTheThing ? null : time ?? likely;
	const filled = minutesOf(when.time);
	const right = wrote === null || sameTime({ minutes: minutesOf(wrote), ...(sure ? {} : { open: true as const }) }, filled) ? when.time : wrote;
	if (often) {
		const { often: how } = often;
		if (how.repeat === "month") {
			const on = readMonthDay(how.on)!;
			const same = when.repeat === "month" && cronOfMonthDay(when.on as MonthDay) === cronOfMonthDay(on);
			return same && right === when.time ? null : { repeat: "month", on, time: right };
		}
		const days = how.repeat === "week" ? how.days.map((day) => SHORT_DAYS.indexOf(day)) : [];
		const same = when.repeat === how.repeat && (how.repeat !== "week" || JSON.stringify(when.days) === JSON.stringify(days));
		if (same && right === when.time) return null;
		return how.repeat === "week" ? { repeat: "week", days, time: right } : { repeat: how.repeat, time: right };
	}
	if (REPEATS.test(words)) return null;
	if (date) {
		// "At 5 pm to send the Friday report", "to confirm the meeting on Friday": where the day may be the thing's, the AI's stays.
		// "At noon" is no hour above, and the day beside it is as plain.
		const noon = noonAsClock(words, now), byNoon = noon === words ? null : momentWritten(noon, now);
		if (!placed && !(byNoon?.placed && byNoon.date === date)) return null;
		if (someWeek && setAtOnce(words, now) === null && when.repeat === "once" && String(when.date) > date && new Date(`${String(when.date)}T12:00`).getDay() === new Date(`${date}T12:00`).getDay()) return null;
		if (new Date(`${date}T${right}`) <= now) return null;
		return when.repeat === "once" && when.date === date && right === when.time ? null : { repeat: "once", date, time: right };
	}
	// No plain day: only the hour of a task for once can be put right.
	return when.repeat === "once" && typeof when.date === "string" && right !== when.time && named === 0 ? { repeat: "once", date: when.date, time: right } : null;
}
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const writtenInWords = (wrote: WrittenWhen): string => `${wrote.repeat === "once" ? wrote.date : wrote.repeat === "week" ? `every ${wrote.days.map((day) => DAY_NAMES[day]).join(", ")}` : wrote.repeat === "month" ? `every month on the ${monthDayWords(wrote.on)}` : wrote.repeat === "weekday" ? "every weekday" : "every day"} at ${wrote.time}`;

/** What a suggest_task call leaves out or writes in another form, put in from the person's words. Empty where nothing is to be put in. */
export function filledFrom(args: unknown, words: string, now: Date): { repeat?: string; date?: string; time?: string; days?: string[]; on?: string } {
	const said = args && typeof args === "object" ? args as Record<string, unknown> : {};
	const put: { repeat?: string; date?: string; time?: string; days?: string[]; on?: string } = {};
	const given = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
	const moment = momentWritten(words, now);
	const [date, time] = [given(said.date), given(said.time)];
	if (["once", "day", "weekday", "week", "month"].includes(String(said.repeat)) && !/^\d{1,2}:\d{2}$/.test(time)) {
		const meant = time ? fieldTakes("time", time, now)?.slice(0, 5) : moment.time ?? moment.likely;
		if (meant) put.time = meant;
	}
	// "At 7 in the evening" came as 07:00: the right hour in the wrong half of the day, which nobody means to change.
	if (/^\d{1,2}:\d{2}$/.test(time) && moment.time && moment.sure && Math.abs(minutesOf(time) - minutesOf(moment.time)) === 720) put.time = moment.time;
	if (said.repeat === "once") {
		const theirs = moment.apart ? null : moment.date, meant = date ? fieldTakes("date", date, now) : theirs;
		// A year that is over is a small AI's guess at what this one is.
		const right = meant && meant < isoDay(now) ? theirs : meant;
		if (right && right !== date) put.date = right;
		// "Every Friday" came as once, on days: Friday, with no date, and the same again after the answer that the date is missing.
		const often = date || right ? undefined : oftenWritten(words)?.often;
		if (often) Object.assign(put, often);
	}
	if (said.repeat === "week" && !(Array.isArray(said.days) && said.days.length > 0)) {
		const often = oftenWritten(words)?.often;
		if (often?.repeat === "week") put.days = often.days;
	}
	if (said.repeat === "month" && !readMonthDay(said.on)) {
		const often = oftenWritten(words)?.often;
		if (often?.repeat === "month") put.on = often.on;
	}
	return put;
}

/** What is to be done, behind "remind me": what the reminder says when it comes. */
const WORK: ReadonlyArray<readonly [RegExp, (work: string) => string]> = [
	[/(?<!\p{L})remind (?:me|us),? to (.+)$/iu, (work) => `Remind me to ${work}.`],
	[/(?<!\p{L})tell (?:me|us) to (?!whom|which|what)(.+)$/iu, (work) => `Remind me to ${work}.`],
	[/(?<!\p{L})remind (?:me|us),? (?:about|of) (.+)$/iu, (work) => `Remind me about ${work}.`],
	[/(?<!\p{L})remind (?:me|us),? that (.+)$/iu, (work) => `Remind me that ${work}.`],
	[/(?<!\p{L})(?:set|create|add|make|schedule)(?: up)?(?: me)? (?:an? |the )?reminder(?: for (?:me|us))?,? to (.+)$/iu, (work) => `Remind me to ${work}.`],
	[/(?<!\p{L})erinner[en]? (?:mich|uns) (?:daran,? (.+)$)/iu, (work) => `Erinnere mich daran, ${work}.`],
	[/(?<!\p{L})erinner[en]? (?:mich|uns) (ans? .+)$/iu, (work) => `Erinnere mich ${work}.`],
	[/(?<!\p{L})(?:kannst|könntest|würdest) du (?:mich|uns) (?:bitte )?(ans? .+) erinnern$/iu, (work) => `Erinnere mich ${work}.`],
	[/(?<!\p{L})rappelle[sz]?[- ](?:moi|nous) ((?:d(?:e |['’])|que ).+)$/iu, (work) => `Rappelle-moi ${work}.`],
	[/(?<!\p{L})recuérda(?:me|nos) ((?:que )?.+)$/iu, (work) => `Recuérdame ${work}.`],
	[/(?<!\p{L})ricorda(?:mi|ci) ((?:di|che) .+)$/iu, (work) => `Ricordami ${work}.`],
];

/** A reminder as suggest_task would hold it. */
export type Reminder = { name: string; instructions: string; time: string } & ({ repeat: "once"; date: string } | Often);

/** The reminder a message asks for, from it alone, and what stands in front of the asking. Null where its day, its time or its work isn't plain. */
function reminderIn(words: string, now: Date): { reminder: Reminder; work: string; before: string; /** Its day stands with what is to be done. */ apart?: true } | null {
	const said = words.trim();
	if (said.length > 300 || /\n/.test(said)) return null;
	const often = oftenWritten(said);
	const { date, time, rest, named, ofTheThing, apart } = momentWritten(often?.rest ?? said, now, said);
	// "Every evening at 8" is 20:00 to one and unclear to a clock.
	if (often && time && time < "12:00" && (LATE.test(said) || lateSaid(said))) return null;
	if (!time || ofTheThing || (often ? named > 0 : !date) || /(?<!\p{L})(?:not|don['’]?t|never|nicht)\s+(?:\p{L}+\s+)?(?:remind|erinner)/iu.test(said)) return null;
	const plain = rest.replace(/(?:[,\s]+(?:please|bitte|s['’]il te plaît|por favor|per favore|thanks|thank you|danke))?[\s.!,?]*$/iu, "");
	for (const [form, sentence] of WORK) {
		const match = form.exec(plain);
		const work = match?.[1]?.replace(/^[,\s]+/, "").trim();
		if (!match || !work) continue;
		// More than one sentence may ask for more than the reminder.
		if (/[.!?]\s+\p{Lu}/u.test(work)) return null;
		const task = { name: nameOfWork(work), instructions: sentence(work), time };
		return { reminder: often ? { ...task, ...often.often } : { ...task, repeat: "once", date: date! }, work, before: plain.slice(0, match.index), ...(apart ? { apart } : {}) };
	}
	return null;
}

export const reminderFromWords = (words: string, now: Date): Reminder | null => reminderIn(words, now)?.reminder ?? null;

/** All that may stand before "remind me" for the message to be that and nothing else: a greeting, a please, "can you". */
const ONLY_ASKS = /^[\s,.:;!–-]*(?:(?:hi|hey|hello|ok|okay|yes|please|and|also|hallo|ja|bitte|und|bonjour|salut|et|hola|y|ciao|e)[\s,.!]+)*(?:(?:can|could|would|will) you\s+|I(?:['’]d| would) like you to\s+|I (?:want|need) you to\s+)?(?:please\s+)?$/iu;
/** It depends on something, which a time alone can't see. */
const DEPENDS = /(?<!\p{L})(?:if|unless|when|whenever|once|in case|as soon as|wenn|falls|sobald|si|quand|dès que|cuando|se|quando|appena)(?!\p{L})/iu;
/** Words that something has to follow: it was taken for the reminder's own day or hour, and the card shows it first. */
const CUT_SHORT = /(?<!\p{L})(?:say|is|are|was|the|an?|and|or|of|from|by|until|before|after|ist|sind|der|das|den|dem|ein|eine|und|oder|von|vom|bis|vor|nach|est|le|les|de|du|des|et|ou|avant|après|es|el|los|del|y|hasta|è|il|di|dal?|entro|prima)$/iu;
/** Something to be done beside the reminding: "and send me the forecast". */
const DOES_MORE = /(?:[,;]|(?<!\p{L})(?:and|then|plus|und|dann|et|puis|y|luego|e|poi)(?!\p{L}))\s+(?:(?:then|also|please|dann|auch|bitte|aussi|también|anche)\s+)*(?:send|tell|show|give|let|look|check|search|find|open|read|write|mail|e-?mail|message|post|publish|delete|cancel|book|order|buy|pay|reserve|summari[sz]e|make|create|update|add|schick|sende|sag|zeig|gib|such|prüf|schau|öffne|lies|schreib|lösch|buch|bestell|bezahl|kauf|envoie|dis|montre|donne|cherche|vérifie|ouvre|écris|supprime|réserve|commande|envía|manda|dime|muestra|busca|abre|escribe|borra|reserva|pide|invia|dimmi|mostra|cerca|apri|scrivi|cancella|prenota|ordina)\p{L}*/iu;

const NOON: ReadonlyArray<readonly [RegExp, string]> = [
	[/(?<!\p{L})at (?:noon|midday)(?!\p{L})/giu, "at 12:00"], [/(?<=(?<!\p{L})(?:morgen|heute|\p{L}+tag|mittwoch) )mittag(?!\p{L})/giu, "um 12:00"], [/(?<!\p{L})à midi(?!\p{L}| (?:et|moins))/giu, "à 12:00"],
	[/(?<!\p{L})al? mediodía(?!\p{L})/giu, "a las 12:00"], [/(?<!\p{L})a mezzogiorno(?!\p{L}| e)/giu, "alle 12:00"],
];
/** "At noon tomorrow" as the clock says it, where the day stands beside it: "tomorrow to be there at noon" may be the thing's. Only for what is set at once, which holds the AI's reading of it against this one. */
const noonAsClock = (words: string, now: Date): string => NOON.reduce((text, [form, twelve]) => text.replace(form, (noon, at: number) => {
	const names = (beside: string[]): boolean => { const { date, more } = momentWritten(beside.join(" "), now); return date !== null || more === true; };
	return names(text.slice(Math.max(0, at - 200), at).trim().split(/\s+/).slice(-2)) || [2, 3].some((many) => names(text.slice(at + noon.length, at + noon.length + 200).trim().split(/\s+/).slice(0, many))) ? twelve : noon;
}), words);

/**
 * A reminder the app sets without a further press: the whole message asks for it, for once, at a day and a time that are
 * both plain, and for nothing beside it. What names a website isn't one, because a task opens the sites in its instructions
 * without asking; nor what repeats, because it costs an answer each time. The reminder holds the person's words alone, so
 * nothing a page, a mail or the AI came up with is ever set this way.
 */
export function setAtOnce(words: string, now: Date): Extract<Reminder, { repeat: "once" }> | null {
	const read = reminderIn(words, now) ?? reminderIn(noonAsClock(words, now), now);
	return read?.reminder.repeat === "once" && !read.apart && asksNothingElse(words, read) && !CUT_SHORT.test(read.work) && remindsOf(read.reminder.instructions) !== null ? read.reminder : null;
}

/** "A reminder to Ann to call me", "a reminder to my team to pay": somebody else is to be reminded, which a reminder here can't. */
const TO_SOMEBODY = /[Rr]eminder,? to (?:\p{Lu}|(?:my|our|the|him|her|them|everyone|everybody)(?!\p{L}))/u;
const asksNothingElse = (words: string, { before, work }: { before: string; work: string }): boolean =>
	ONLY_ASKS.test(before) && !TO_SOMEBODY.test(words) && !/["“”„«»<>`]/.test(words) && !DEPENDS.test(work) && !DOES_MORE.test(work) && addressesIn(words).length === 0 && namedSites(words).length === 0;

/** What the person has to do themselves, in the forms that say so: "remind me to call the caterer". */
const TO_DO = /(?<!\p{L})(?:remind (?:me|us),? to|tell (?:me|us) to (?!whom|which|what)|(?:(?:set|create|add|make|schedule)(?: up)?(?: me)? (?:an? |the )?)?reminder(?: for (?:me|us))?,? to|erinner[en]? (?:mich|uns) daran,?|rappelle[sz]?[- ](?:moi|nous) (?:de |d['’])|ricorda(?:mi|ci) di)\s*(.+)$/iu;

/**
 * The instructions of a plain reminder, where the room made a task of it. "Call the caterer" ran the AI, which said that it
 * can't make calls and has no number. Null where they are a reminder already, or the message asks for more than one.
 * `saying`: the instructions as they are kept where the message's own words can't be.
 */
export function asReminder(instructions: string, words: string, now: Date, saying = instructions): string | null {
	const said = words.trim();
	if (said.length > 300 || /\n/.test(said) || remindsOf(instructions) !== null) return null;
	const { rest } = momentWritten(oftenWritten(said)?.rest ?? said, now), asked = TO_DO.exec(rest.replace(/\s+/g, " "));
	if (!asked || !asksNothingElse(said, { before: asked.input.slice(0, asked.index), work: asked[1]! })) return null;
	const read = reminderIn(said, now), theirs = read && !CUT_SHORT.test(read.work) ? read.reminder.instructions : reminderSaying(saying);
	return remindsOf(theirs) === null ? null : theirs;
}

/** Words that put another moment in the place of the one before, and words that add one beside it. */
const INSTEAD = /(?<!\p{L})(?:better|rather|instead|change|move|make it|make that|postpone|lieber|besser|stattdessen|verschieb\p{L}*|ände?re?|plutôt|décale|mejor|cambia\p{L}*|meglio|piuttosto|sposta\p{L}*)(?!\p{L})/iu;
const BESIDE = /(?<!\p{L})(?:also|too|as well|another|additionally|auch|zusätzlich|noch eine[nrsm]?|aussi|también|anche|both|beide)(?!\p{L})/iu;
/** One time out of the row, which a task that comes back can't hold. */
const THIS_ONCE = /(?<!\p{L})(?:just|only this|this (?:week|time|\p{L}+day)|once|einmal|nur diese\p{L}*|diese[nrsm]? (?:woche|mal|\p{L}+tag)|cette fois|ce \p{L}+di|esta vez|questa volta)(?!\p{L})/iu;

/** "Dienstagabend", "Montagmorgen": the day in a joined word. */
const DAY_JOINED = /(?<!\p{L})(?:(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch|sonnabend)(?=(?:vor|nach)?(?:morgen|mittag|abend|nacht|früh))/giu;

type When = { repeat: string; time?: string; date?: string; days?: readonly number[]; on?: MonthDay };
type Said = { repeat?: unknown; time?: unknown; date?: unknown; days?: unknown; on?: unknown };
type Move = Partial<{ repeat: string; time: string; date: string; days: string[]; on: string }>;

/** Asks to be told of something, as a new reminder begins: the same words twice, "in ten minutes, tell me to turn the bread", are two reminders. */
const TELLS = /(?<!\p{L})(?:(?:tell|ping|nudge|alert|notify|wake|call) (?:me|us)|let (?:me|us) know|(?:sag|gib|melde?|weck)e? (?:mir|mich|uns|dich)|dis-(?:moi|nous)|préviens-moi|réveille-moi|dime|avísame|despiértame|dimmi|avvisami|svegliami)(?!\p{L})/iu;

/** "Forget that one", "vergiss es": gone. "Don't forget", "vergiss nicht" are the opposite. */
const FORGETS = /(?<!\p{L}|n['’]|(?:n['’]t|not|never|no|non)\s)(?:forget|vergiss|vergesst|oublie[rz]?|olv[ií]da\p{L}*|dimentica\p{L}*)(?!\p{L}|\s+(?:nicht|pas)(?!\p{L}))/iu;
/** Whether a message may want something at another time: it says so, or names a day or an hour and doesn't say to forget it. */
export function mayMove(words: string): boolean {
	const { named, time, likely } = momentWritten(words, new Date());
	return INSTEAD.test(words) || (!FORGETS.test(words) && (named > 0 || time !== null || likely !== null));
}

/** Minutes or hours from now in any way of saying it, also those the app doesn't count: "in 1h", "in 1:20 hours", "in a couple of hours". */
const SOME_TIME_AHEAD = /(?<!\p{L})(?:in|dans|en|dentro de|tra|fra)\s{1,3}(?:\S{1,20}\s{1,3}){0,3}?(?:\d{0,3}(?:h|hrs?|std|min\p{L}{0,6})|\S{0,12}(?:hours?|stunden?|heures?|horas?|or[ae]))(?!\p{L})/iu;
/** Whether they name a moment from now and no "every": an AI may fill "in an hour" in as every hour. */
export const namesOneMoment = (words: string): boolean => !REPEATS.test(words) && SOME_TIME_AHEAD.test(words);

/** Whether a message may ask for a reminder, in whatever words: "ping me at 6", "alarm tomorrow at 18:00". Any day or hour in it will do. */
export function asksToRemind(words: string): boolean {
	const { named, time, likely } = momentWritten(words, new Date());
	return REMINDS.test(words) || named > 0 || time !== null || likely !== null;
}

/** Whether the message moves the task before it: it says "better" or "instead", or the call fills in the very same one again. */
export function movesIt(words: string, same: boolean): boolean {
	if (words.length > 200 || BESIDE.test(words)) return false;
	return same ? !(REMINDS.test(words) || TELLS.test(words)) || INSTEAD.test(words) : INSTEAD.test(words) && !REMINDS.test(words);
}

/**
 * What of a task's moment changes by "Better on Thursday, and at half past six". A small AI sent the old Wednesday again, then
 * a Friday's date: the day and the time the person wrote win over the call, and what neither names stays. Null where the
 * message asks for something a change can't hold, such as one Thursday out of every week.
 */
export function movedTo(was: When, said: Said, words: string, now: Date): Move | null {
	const comesBack = was.repeat === "day" || was.repeat === "weekday" || was.repeat === "week" || was.repeat === "month";
	if (!comesBack && was.repeat !== "once") return null;
	if (comesBack && THIS_ONCE.test(words)) return null;
	const often = oftenWritten(words)?.often;
	const moment = momentWritten(words, now);
	const apart = words.replace(DAY_JOINED, "$& ");
	const named = WEEKDAYS.flatMap((form, day) => [...apart.matchAll(form)].filter((match) => !looseAt(apart, { at: match.index, end: match.index + match[0].length })).map(() => day));
	const weekday = only(named);
	const move: Move = {};

	const filled = typeof said.time === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(said.time.trim()) ? said.time.trim().padStart(5, "0") : null;
	const wrote = moment.time ?? moment.likely, tonight = moment.time === null && lateSaid(words);
	if (wrote === null) {
		if (filled && filled !== was.time) move.time = filled;
	} else if (moment.sure) move.time = wrote;
	// Both halves of the day fit "a quarter to eight", and the AI knows which is meant. "Tonight at 8" fits one.
	else if (filled && sameTime({ minutes: minutesOf(wrote), open: true }, minutesOf(filled)) && !(tonight && filled >= "05:00" && filled < "12:00") && (moment.digits || filled >= "12:00" || BEFORE_NOON.test(words) || (moment.date !== null && filled === wrote))) move.time = filled;
	else if (moment.digits === "plain" || tonight) move.time = wrote;
	else {
		// "Half past six" for what came at six in the evening is the evening's, also where a small AI filled in the morning.
		const near = minutesOf(was.time ?? "12:00"), away = (minutes: number): number => Math.abs(minutes - near);
		const other = minutesOf(wrote) < 720 ? minutesOf(wrote) + 720 : minutesOf(wrote) - 720;
		move.time = away(other) < away(minutesOf(wrote)) ? clock(other) : wrote;
	}

	const days = Array.isArray(said.days) ? said.days.map(String) : [];
	const sameDays = (list: readonly string[]): boolean => JSON.stringify(list.map((day) => SHORT_DAYS.findIndex((short) => day.trim().toLowerCase().startsWith(short.toLowerCase()))).sort()) === JSON.stringify([...(was.days ?? [])].sort());
	if (often) Object.assign(move, often);
	else if (comesBack) {
		if (moment.date && weekday === null) return null;
		const on = readMonthDay(said.on);
		// "Better on the Saturday" for the first Sunday is the first Saturday. For the 15th it is no day anybody could name.
		if (weekday !== null && was.repeat === "month") {
			if (!was.on || "day" in was.on) return null;
			Object.assign(move, { repeat: "month", on: monthDayWords({ nth: was.on.nth, weekday }) });
		} else if (said.repeat === "month" && on) Object.assign(move, { repeat: "month", on: monthDayWords(on) });
		else if (weekday !== null) Object.assign(move, { repeat: "week", days: [SHORT_DAYS[weekday]!] });
		else if (said.repeat === "day" || said.repeat === "weekday") move.repeat = said.repeat;
		else if ((said.repeat === "week" || said.repeat === "once") && days.length > 0 && !(was.repeat === "week" && sameDays(days))) Object.assign(move, { repeat: "week", days });
	} else {
		if (named.length > 1) return null;
		const given = typeof said.date === "string" ? fieldTakes("date", said.date, now) : null;
		const fits = (date: string | null): date is string => date !== null && date >= isoDay(now) && (weekday === null || new Date(`${date}T12:00`).getDay() === weekday);
		// Its own day of the week, said today, is the one a week from now.
		const next = weekday === null ? null : isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + ((weekday - now.getDay() + 6) % 7) + 1));
		const theirs = moment.apart && fits(given) ? given : moment.date;
		const date = theirs ?? (fits(given) ? given : moment.more ? null : next) ?? (moment.more ? null : was.date);
		if (!date) return null;
		Object.assign(move, { repeat: "once", date });
		// "Make it today at 8", said at nine, is the evening's.
		const later = move.time && !moment.sure && minutesOf(move.time) < 720 ? clock(minutesOf(move.time) + 720) : null;
		if (later && new Date(`${date}T${move.time}`) <= now && new Date(`${date}T${later}`) > now) move.time = later;
	}
	if (move.repeat !== undefined && move.repeat === was.repeat && (move.repeat === "month" ? was.on !== undefined && move.on === monthDayWords(was.on) : move.repeat === "week" ? sameDays(move.days ?? []) : move.repeat !== "once" || move.date === was.date) && (move.time ?? was.time) === was.time) return null;
	return Object.keys(move).length > 0 ? { ...move, ...(move.repeat !== undefined && !move.time && was.time ? { time: was.time } : {}) } : null;
}

/** The work of a reminder without its moment, where the room wrote both: after a change the old day would still stand in it. Null where it holds none. */
export function withoutMoment(instructions: string, now: Date): string | null {
	const read = reminderIn(instructions, now)?.reminder.instructions;
	return read && read !== instructions.trim() ? read : null;
}
