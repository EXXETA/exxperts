// The day a person's words name, where that is plain, and an event an AI put on another one.
import { localDateStamp } from "./local-date.js";
import { isGermanAm, times } from "./room-browser/when-written.js";
import { anotherDay } from "./room-jobs/task-from-words.js";

const TODAY = /(?<!\p{L})(?:today|tonight|heute|aujourd['’]hui|ce soir|hoy|esta (?:mañana|tarde|noche)|oggi|stasera|stamattina)(?!\p{L})/iu;
const TOMORROW = /(?<!\p{L})(?:tomorrow|morgen|demain|mañana|domani)(?!\p{L})/iu;
/** Another day: a weekday, a month, a number with a point or a line behind it, "the day after tomorrow", "next week". */
const OTHER_DAY = /(?<!\p{L})(?:\p{L}*day (?:after|before)|(?:next|this|nächste\p{L}*|diese\p{L}*|prochaine?|cette|próxim[oa]|esta|prossim[oa]|questa) (?:week|month|weekend|woche|monat|wochenende|semaine|mois|semana|mes|settimana|mese)|übermorgen|après-demain|pasado|dopodomani|week(?:s|end)?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:mon|diens|donners|frei|sams|sonn)tags?|mittwochs?|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|lunes|martes|miércoles|jueves|viernes|sábado|domingo|lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica|jan\p{L}*|feb\p{L}*|mar(?:ch|s|zo)|märz|apr\p{L}*|a[vb]ril|ma[iy]o?|ju[nl]\p{L}*|juin|juillet|giugno|luglio|aug\p{L}*|août|agosto|sep\p{L}*|settembre|o[ck]t\p{L}*|ottobre|nov\p{L}*|de[cz]\p{L}*|déc\p{L}*|dic\p{L}*)(?!\p{L})|\d\d?[./-]\d|\d(?:st|nd|rd|th)(?!\p{L})/iu;

/** Longer messages hold such words for other reasons. */
const WORDS_MAX = 600;
export const namesOtherDay = (words: string): boolean => words.length > WORDS_MAX || OTHER_DAY.test(words);

/** "A las 10 de la mañana" is the morning, and so is "guten Morgen". */
const MORNING = /(?<!\p{L})(?:(?:de|por|en) la mañana|(?:guten|am|jeden|diesen) morgen)(?!\p{L})/giu;
/** "The 14th" without its month, or a feast. */
const DAY_ALONE = /(?<!\p{L})(?:(?:am|vom|zum|d?el(?: día)?|le|il) \d{1,2}(?!\d|[:h]|[.]\d| ?(?:uhr|h|heures?|ore|horas?)(?!\p{L}))|new year|neujahr|silvester|nouvel an|año nuevo|nochevieja|capodanno|christmas|weihnacht\p{L}*|heiligabend|noël|navidad|natale)(?!\p{L}{3})/iu;
/** Today or tomorrow, where their words name that and no other day; null for all else. */
export function dayMeant(said: string, now: Date): string | null {
	const words = said.length > WORDS_MAX ? said : said.replace(MORNING, " ");
	const today = TODAY.test(words), tomorrow = !today && TOMORROW.test(words);
	if ((!today && !tomorrow) || namesOtherDay(words) || anotherDay(words, []) || DAY_ALONE.test(words) || (today && /(?<!\p{L})(?:tomorrow|demain|domani)(?!\p{L})/iu.test(words))) return null;
	return localDateStamp(new Date(now.getFullYear(), now.getMonth(), now.getDate() + (tomorrow ? 1 : 0), 12));
}

const CLOCK = /(?<!\p{L})(?:at|um|à|a las?|alle) (\d{1,2})(?:[:.h](\d\d))?(?:\s?(?:uhr|heures?|h|ore|horas|o['’]clock)(?!\p{L}))?(?:\s?([ap])\.?m(?!\p{L})\.?)?(?![\d:%€$])/giu;
const LASTS = /(?<![\d.,:])(\d{1,3})\s?-?(?:(min\p{L}{0,5})|(?:h|hours?|stunden?|heures?|horas?|or[ae]))(?!\p{L}|,? (?:before|earlier|after|later|vorher|davor|danach|später|avant|après|plus tôt|antes|después|prima|dopo)(?!\p{L}))|(?<!\p{L})(half an hour|(?:eine )?halbe stunde|une demi-heure|media hora|mezz['’]ora)(?!\p{L})|(?<!\p{L})(?:an hour|eine stunde|une heure|una hora|un['’]ora)(?!\p{L})/giu;
/** Right before the time, or right behind it, it is another thing's: "prep before the meeting at 15:00", "done at 17:00". Not in "until late" or "the sprint end meeting". */
const OTHER_TIME = /(?<!\p{L})(?:before|after|until|till|later|earlier|ends?(?! \p{L}+ing)|done(?! by)|finish\p{L}*|(?:vor|nach) (?:de[mnr]|meine[mr]|unsere[mr])|bis|später|früher|fertig|endet|avant|après|jusqu|plus t(?:ôt|ard)|fini\p{L}*|antes|después|hasta|más tarde|acab\p{L}*|termin[aeo]|prima|dopo|fino|più tardi|finisc\p{L}*)(?!\p{L})/iu;
const BEHIND_THE_TIME = /^(?:\s+(?:today|tomorrow|heute|morgen|demain|mañana|domani))?\s+/iu;
const otherTime = (words: string, at: number, end: number): boolean => {
	const before = words.slice(Math.max(0, at - 60), at).replace(REMIND, " ").replace(/^.*[.;!?]/su, ""), after = words.slice(end), next = BEHIND_THE_TIME.exec(after);
	return OTHER_TIME.test(before) || (next !== null && OTHER_TIME.test(/^\p{L}+/u.exec(after.slice(next[0].length))?.[0] ?? "") && !/^(?:until|till|after|before|bis)/iu.test(after.slice(next[0].length)));
};
/** What a reminder of the event says of a time is the reminder's: "and remind me 30 minutes before". */
const REMIND = /(?<!\p{L})(?:remind|erinner|rappel|recuérd|recordatorio|ricord|promemoria)[^.;!?]*/giu;
/** Behind "at 12": a street, or more of the time than is read here: "12 Baker Street", "10 rue de la Paix", "15 e venti", "14 Uhr 30 Zahnarzt". */
const NO_TIME = /(?:(?<=(?<!\p{L})[Aa]t \d{1,2}) \p{Lu}\p{Ll}| (?:rue|avenue|place|boulevard|chemin|flats)(?!\p{L})| (?:e|y|et|menos|meno|moins) \p{L}|(?<=[Uu]hr|heures) [0-5]\d(?!\d))/uy;
const AND_MORE = /^,?\s+(?:(?:and|und|et|y|e)\s+(?:an? |ein\p{L}* |une? |una? )?)?(?:\d|half|quarter|halb|viertel|demi|quart|media|cuarto|mezz|un quarto)/iu;
const EVENING = /(?<!\p{L})(?:tonight|evening|night|abends?|nachts?|heute abend|soir|nuit|noche|tarde|sera|stasera|notte)(?!\p{L})/iu;
/** "At 11 New York time" is another hour here. "The IT meeting at 11" isn't. */
export const OTHER_CLOCK = /(?<!\p{L})(?:UTC|GMT|[A-Z]{2,3}[SD]?T|[ECMP]T|(?:\p{Lu}\p{L}+|local|their|his|her) time|(?:Orts|\p{Lu}\p{L}+er |deren )[Zz]eit|heure de|hora de|ora di)(?!\p{L})/u;
const clock = (minutes: number): string => [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, "0")).join(":");
/**
 * The time an event starts, where their words name one that can't be meant otherwise, and when it ends, where they say how
 * long it lasts: "at 11, 45 minutes" was read as 11:45. "At 3" may be the afternoon and is left to the AI.
 */
export function timesMeant(words: string): { starts: string; ends?: string } | null {
	const [said, ...more] = words.length > WORDS_MAX ? [] : [...words.matchAll(CLOCK)];
	if (!said || more.length > 0 || OTHER_CLOCK.test(words) || otherTime(words, said.index, said.index + said[0].length)) return null;
	// Read with its minutes in words and its half of the day, as anywhere else: "15 e mezza", "14 Uhr 30", "7:30 in the evening".
	const all = times(words), behind = said.index + said[0].length, read = all.find(({ at, end }) => at < behind && said.index < end);
	if (all.length > (read ? 1 : 0) || (read?.loose && !/^\s+(?:until|till|bis|jusqu|hasta|fino)(?!\p{L})/iu.test(words.slice(read.end)))) return null;
	NO_TIME.lastIndex = behind;
	if (!read && NO_TIME.test(words)) return null;
	const hour = Number(said[1]), minute = Number(said[2] ?? 0), half = isGermanAm(words, said[0], said.index) ? undefined : said[3]?.toLowerCase(), starts = read ? read.minutes : (half ? (hour % 12) + (half === "p" ? 12 : 0) : hour) * 60 + minute;
	if (hour > 23 || minute > 59 || (half ? hour < 1 || hour > 12 : !read?.half && (hour < 10 || (hour < 13 && EVENING.test(words))))) return null;
	const [lasts, ...others] = [...`${words.slice(0, Math.min(said.index, read?.at ?? behind))} , ${words.slice(Math.max(behind, read?.end ?? 0))}`.replace(REMIND, " ").matchAll(LASTS)];
	// "An hour and a half" is more than is read here.
	const long = !lasts || others.length > 0 || AND_MORE.test(lasts.input.slice(lasts.index + lasts[0].length)) ? 0 : lasts[1] ? Number(lasts[1]) * (lasts[2] ? 1 : 60) : lasts[3] ? 30 : 60;
	return { starts: clock(starts), ...(long > 0 && starts + long < 1440 ? { ends: clock(starts + long) } : {}) };
}

const NOT_THE_DAY = "This isn't the day the user said.", NOT_THE_TIME = "This isn't the time the user said.";
/**
 * Why an event isn't put to them yet: they said "tomorrow", and it stands on another day, or "at 11, 45 minutes", and it
 * stands at 11:45. Said once (`results`: what the steps since their message gave), so that an AI that knows better can go
 * on; null where their words name no one day or time.
 */
export function otherDayThanSaid(input: Record<string, unknown>, words: string, results: readonly string[], now: Date = new Date()): string | null {
	if (typeof input.tool !== "string" || !/(?:^|_)(?:add|prepare)_event$/.test(input.tool)) return null;
	const given = typeof input.args === "string" ? input.args : JSON.stringify(input.args ?? {}), said = `They said "${words.replace(/\s+/g, " ").slice(0, 200)}"`;
	const day = dayMeant(words, now), starts = /"starts"\s*:\s*"(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d)(?::\d\d)?")?/.exec(given);
	if (!starts) return null;
	if (day && starts[1] !== day && !results.some((result) => result.includes(NOT_THE_DAY))) return `${NOT_THE_DAY} ${said}, and the day they name is ${day}. This event is on ${starts[1]}. Nobody was asked yet. Call it again with ${day}, or as it is where another day is truly meant.`;
	// A time with an offset behind it is another clock's, and has no quote after the minutes.
	const at = starts[2] ? timesMeant(words) : null;
	if (!at || at.starts === starts[2] || results.some((result) => result.includes(NOT_THE_TIME))) return null;
	return `${NOT_THE_TIME} ${said}, so it starts at ${at.starts}${at.ends ? ` and ends at ${at.ends}` : ""}. This event starts at ${starts[2]}. Nobody was asked yet. Call it again with "starts":"${starts[1]}T${at.starts}"${at.ends ? ` and "ends":"${starts[1]}T${at.ends}"` : ""}, or as it is where another time is truly meant.`;
}
