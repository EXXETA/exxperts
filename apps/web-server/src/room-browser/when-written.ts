// The day and the time the person wrote, beside the ones a form is about to send.
//
// "9 January at 2 pm" went out as 9 December, 10:00: a form's own dates are easy to pick wrong and look right at a
// glance. Said only where it is plain: they wrote one day or one time and no other, and the form holds one. Days in
// numbers alone ("9/1") are left out, because countries read them the other way round.

import { EMPTY_VALUE } from "./send-judge.js";

export const MONTHS = [
	["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
	["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
	["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
	["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"],
	["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
] as const;
const ENGLISH_SHORT = "Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec";
const NAMES = [...new Set(MONTHS.flat())].join("|");
const DAY = String.raw`(?<day>\d{1,2})(?:st|nd|rd|th|\.|º|er)?`;
const MONTH = `(?<month>${NAMES}|(?:${ENGLISH_SHORT})\\b\\.?)`;
const YEAR = String.raw`(?:(?:,|\s+del?(?!\p{L}))?\s+(?<year>(?:19|20)\d\d)(?!\s?(?:[€$£]|(?:euros?|pesos|soles|dólares|dollars|francs?|franchi|franken|chf|eur|usd|personas)(?!\p{L}))))?`;
const DAYS: readonly RegExp[] = [
	new RegExp(String.raw`(?<![\p{L}\p{N}.:]|(?<!(?:^|[\s(])\d{1,2}\.?)-)${DAY}\s+(?:of\s+|de\s+)?${MONTH}(?!\p{L})${YEAR}`, "giu"),
	new RegExp(String.raw`(?<!\p{L})(?<!\d\.?\s)${MONTH}\s+(?:the\s+)?${DAY}(?![\p{N}:])${YEAR}`, "giu"),
	/(?<!\d)(?<year>(?:19|20)\d\d)-(?<month>\d\d)-(?<day>\d\d)(?!\d)/gu,
	// "28.02.2027", and "am 3.5." without its year only after a word that a day follows: "3.5." alone is a number at a sentence's end.
	/(?<![\d.])(?<day>\d{1,2})\.\s?(?<month>0?[1-9]|1[0-2])\.\s?(?<year>(?:19|20)\d\d)(?!\d)/gu,
	// The digit is looked for first: from each blank of a long run, the look back would read the whole run.
	/(?=\d)(?<=(?<!\p{L})(?:am|vom|zum|den|dem|ab|bis|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|mo|di|mi|do|fr|sa|so)[,.]?\s+)(?<day>\d{1,2})\.\s?(?<month>0?[1-9]|1[0-2])\.(?!\s?\d)/giu,
	// With slashes only where the first number can't be a month.
	/(?<![\d/])(?<day>1[3-9]|2\d|3[01])\/(?<month>0?[1-9]|1[0-2])\/(?<year>(?:19|20)\d\d)(?![\d/])/gu,
];
/** The minutes behind "19 Uhr" or "19 heures": not the 30 of "19 Uhr 30 Personen". */
const MINUTES = String.raw`[0-5]\d(?![\d:%€$]|\.(?!\s*$)|,\d|\s?(?:personen|leute|gäste|freunde|plätze|kinder|erwachsene|min|minuten|euros?|franken|chf|eur|usd|gbp|personnes|couverts|places|convives|invités|enfants|adultes|minutes)(?!\p{L}))`;
const TIMES: readonly RegExp[] = [
	new RegExp(String.raw`(?<![\d:.])(?<hour>\d{1,2})\s?(?:(?<uhr>uhr)|heures?)\s(?<minute>${MINUTES})`, "giu"),
	/(?<![\d:.])(?<hour>0?\d|1[0-2]|\d{2}(?!\.))(?:[:.](?<minute>\d\d))?(?:\s?(?<half>[ap])\.?m\b)/giu,
	/(?<![\d:.])(?<hour>\d{1,2}):(?<minute>\d\d)(?::\d\d)?(?![\d:])(?:\s?(?:uhr|h|horas|ore)\b)?/giu,
	/(?<![\d:.])(?<hour>\d{1,2})(?:[.:](?<minute>\d\d))?\s?Uhr\b/giu,
	// "at 10.30" is a time, and "at 10.30 francs" and "10.30" alone are none.
	/(?<=(?<!\p{L})(?:at|um|à|a las|alle)\s)(?<hour>\d{1,2})\.(?<minute>[0-5]\d)(?!\d|\.\d|\s?(?:Uhr|chf|eur|usd|gbp|fr|francs?|franken|euros?|[$€£%]))/giu,
	// "à 19h30": without the word before it, it is how long something takes.
	/(?:(?<=(?<!\p{L})(?:à|vers|pour|dès)\s)|^)(?<hour>\d{1,2})\s?h(?:\s?(?<minute>\d\d))?(?![\p{L}\d])/giu,
];
/** German around a time: there "um 5 am Freitag" is five on Friday, and no a.m. */
const GERMAN = new RegExp(String.raw`(?<!\p{L})(?:(?:um|gegen|ab|bis|auf|vor|nach) \d|(?:erinner|verschieb|verleg|änder)\p{L}*|mach|stell|setz|mich|mir|uns|und|der|das|dem|daran|bitte|für|ist|zu[mr]?|nicht|eine?[nmrs]?|heute|morgens?|uhr|jede[nrsm]?|lieber|besser|doch|am\s+(?:\d{1,2}\.|\p{L}+(?:ten|tag|abend|mittag|morgen|woch|ende)|${MONTHS[1].join("|")}))(?!\p{L})`, "iu"), GERMAN_DAY = /\d\s[Aa]m\s+(?:Mo|Di|Mi|Do|Fr|Sa|So)(?!\p{L})/u;
/** "At 9 am to buy Brot und Käse": what leads to the hour says which language it is in. */
const NOT_GERMAN = /(?<!\p{L})(?:at|by|around|about|before|after|till|until|from|to|for|between|and|a|las?|à|alle)\s+$/iu;
const ENGLISH_DAY = "tomorrow|today|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|january|february|march|may|june|july|october|december", ENGLISH_BEFORE = new RegExp(`(?<!\\p{L})(?:remind me|reminder|(?:${ENGLISH_DAY})(?:,| \\d{1,2}(?:st|nd|rd|th)?)?)\\s+$`, "iu"), ENGLISH_BEHIND = new RegExp(`^,?\\s+(?:to|on|every|(?:on )?(?:${ENGLISH_DAY}))(?!\\p{L})`, "iu");
/** Whether the "am" that ends a time is the German word: a blank stands before it, no point in it, and German around it. */
export function isGermanAm(text: string, time: string, at: number): boolean {
	const near = text.slice(Math.max(0, at - 120), at + time.length + 60);
	return /\sam$/iu.test(time) && !ENGLISH_BEFORE.test(text.slice(Math.max(0, at - 30), at)) && !ENGLISH_BEHIND.test(text.slice(at + time.length, at + time.length + 30)) && !NOT_GERMAN.test(text.slice(Math.max(0, at - 20), at)) && (GERMAN.test(near) || GERMAN_DAY.test(near));
}
/** Hours written in words, by language: the half of the day is only known where it stands beside them. */
const HOURS_IN_WORDS = [
	"one two three four five six seven eight nine ten eleven twelve", "eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf", "une deux trois quatre cinq six sept huit neuf dix onze douze",
	"una dos tres cuatro cinco seis siete ocho nueve diez once doce", "una due tre quattro cinque sei sette otto nove dieci undici dodici",
].map((names) => names.split(" "));
const hourNames = (language: number): string => `${HOURS_IN_WORDS[language]!.join("|")}|\\d{1,2}(?![\\d:.])`;
const PART = String.raw`(?:\s+(?:(?:tomorrow|morgen|heute|demain|mañana|domani)\s+)?(?:in the\s+|this\s+|at\s+|in der\s+|am\s+)?(?<part>morning|afternoon|evening|tonight|night|früh|morgens|(?<=\sam\s)morgen|vormittags?|nachmittags?|abends?|nachts|(?:du |ce )?(?:matin|soir)|(?:de l['’]|cet )?après-midi|(?:de|por|esta) la mañana|(?:(?:de|por) la |esta )(?:tarde|noche)|(?:di |del |della )?(?:mattin[ao]|pomeriggio|sera)|di notte|stasera)(?!\p{L}))?`;
const PART_AFTER = new RegExp(`^${PART.slice(0, -1)}`, "iu");
/** "Tomorrow evening at 7:30", "Montagabend um 8 Uhr". "Guten Abend" is none, nor "Sonnabend", which is Saturday, and "morgen um 8" is tomorrow. */
const PART_BEFORE = /(?<!\p{L}|(?:good|guten|bon|buon[ao]?|buenas|más) )((?:in the |this )?(?:morning|afternoon|evening|night)s?|tonight|morgens|früh|(?<=(?:jeden|heute|am|diesen) )morgen|(?!(?:sonn|heilig|feier)abends?(?!\p{L}))\p{L}*(?:vormittag|nachmittag|abend)s?|nachts|matins?|(?:ce )?soirs?|(?:cet )?après-midi|(?:(?:por|en|de) )?(?:la|esta) mañana|(?:(?:(?:por|en|de) la|las|esta|cada) )?(?:tarde|noche)s?|mattin[aoe]|stamattina|pomeriggio|ser[ae]|stasera|notte)(?:\s+(?:at|um|gegen|à|vers|alle|a|a las?)(?:\s+(?:about|around))?)?\s+$/iu;
const spoken = (language: number, before: string, after = ""): RegExp => new RegExp(`(?<![\\p{L}\\p{N}:.])${before.replace("HOUR", `(?<hour>${hourNames(language)})`)}(?!\\p{L})${after}${PART}`, "giu");
/** "Dans une heure et demie" is how long from now, and not half past one. */
const SAID_HOUR = "(?<!(?<!\\p{L})dans\\s{1,3})HOUR";
/** What may stand behind an hour in words that has nothing but "at" before it: "at five to call Ann", and no "at five to six". */
const AFTER_AT = `(?=\\s*(?:$|[,.;!?]|(?:to(?!\\s+(?:\\d|(?:${HOURS_IN_WORDS[0]!.join("|")})(?!\\p{L})))|on|in|that|about|tomorrow|today|every)(?!\\p{L})))`;
/** Each with the minutes it adds to its hour; "o'clock" and "at five" add none. */
const SPOKEN: ReadonlyArray<readonly [RegExp, number]> = [
	[spoken(0, "half past HOUR"), 30], [spoken(0, "(?:a )?quarter past HOUR"), 15], [spoken(0, "(?:a )?quarter to HOUR"), -15],
	[spoken(0, "ten past HOUR"), 10], [spoken(0, "ten to HOUR"), -10], [spoken(0, "twenty past HOUR"), 20], [spoken(0, "twenty to HOUR"), -20],
	[spoken(0, "at five past HOUR", AFTER_AT), 5], [spoken(0, "at five to HOUR", AFTER_AT), -5], [spoken(0, "at twenty[- ]five past HOUR", AFTER_AT), 25], [spoken(0, "at twenty[- ]five to HOUR", AFTER_AT), -25],
	[spoken(0, `at (?<hour>${HOURS_IN_WORDS[0]!.join("|")}) thirty`), 30], [spoken(0, "HOUR", "\\s+o['’]?clock"), 0],
	[spoken(0, `at (?<hour>${HOURS_IN_WORDS[0]!.join("|")})`, AFTER_AT), 0],
	[spoken(1, "halb HOUR"), -30], [spoken(1, "viertel nach HOUR"), 15], [spoken(1, "viertel vor HOUR"), -15],
	[spoken(1, `(?<hour>ein|${HOURS_IN_WORDS[1]!.join("|")})`, "\\s+uhr(?!\\p{L})"), 0],
	[spoken(1, `um (?<hour>${HOURS_IN_WORDS[1]!.join("|")})`, "(?=\\s*(?:$|[,.;!?]|(?:an|daran|zu|am|morgen|heute|abends?|morgens)(?!\\p{L})))"), 0],
	[spoken(2, SAID_HOUR, "\\s+heures? et demie"), 30], [spoken(2, SAID_HOUR, "\\s+heures? et quart"), 15], [spoken(2, SAID_HOUR, "\\s+heures? moins le quart"), -15], [spoken(2, SAID_HOUR, `\\s+heures?(?!\\p{L})(?!\\s${MINUTES})`), 0],
	[spoken(3, "las? HOUR", "\\s+y media"), 30], [spoken(3, "las? HOUR", "\\s+y cuarto"), 15], [spoken(3, "las? HOUR", "\\s+menos cuarto"), -15],
	[spoken(4, "(?:alle|le|all['’])\\s?HOUR", "\\s+e (?:mezza|mezzo)"), 30], [spoken(4, "(?:alle|le|all['’])\\s?HOUR", "\\s+e un quarto"), 15], [spoken(4, "(?:alle|le|all['’])\\s?HOUR", "\\s+meno un quarto"), -15],
];
/** Beside a day or a time that is no wish for exactly that one: "by 9 January", "not at 2 pm", "2 pm or later". */
export const LOOSE_BEFORE = /(?<!\p{L})(?:not|or|by|before|after|until|till|from|between|around|about|except|than|nicht|oder|bis|vor|nach|ab|zwischen|gegen|ou|avant|après|vers|pas|o|prima|dopo|antes|después)\s+(?:(?:on|at|the|am|um|dem|den|le|à|il|el|las)\s+)*$|\d\.?(?:st|nd|rd|th)?\s*(?:-|–|,|&|(?:and|to|und|et|al?|e|y)\s)\s*$/iu;
const ABOUT_SO = /(?<!\p{L})(?:around|about|gegen|vers)\s+$/iu;
export const LOOSE_AFTER = /^\s*(?:,\s*)?(?:or|oder|ou|o|to|bis|until|till|-|–)(?![\p{L}])/iu;

interface Day { day: number; month: number; year?: number; language: readonly string[] }

/** The number of a month by its name in one of the five languages, or its short one in English. */
export const monthNamed = (name: string): number | null => (/^\d+$/.test(name) ? null : monthOf(name)?.month ?? null);

function monthOf(name: string): { month: number; language: readonly string[] } | null {
	if (/^\d+$/.test(name)) return { month: Number(name), language: MONTHS[0] };
	const plain = name.replace(".", "").toLowerCase();
	for (const language of MONTHS) {
		const at = language.findIndex((each) => each.toLowerCase() === plain);
		if (at >= 0) return { month: at + 1, language };
	}
	const at = MONTHS[0].findIndex((each) => each.toLowerCase().startsWith(plain));
	return at >= 0 ? { month: at + 1, language: MONTHS[0] } : null;
}

/** So far around a day or a time its own words reach. Looked for through the whole text each time, a long list of days held up the app for seconds. */
const NEAR = 200;
const looseAround = (text: string, at: number, end: number): boolean => LOOSE_BEFORE.test(text.slice(Math.max(0, at - NEAR), at)) || LOOSE_AFTER.test(text.slice(end, end + NEAR));

/** Whether a stretch of a text is free of the ones taken before, and takes it. */
function placesTaken(text: string): (at: number, end: number) => boolean {
	const taken = new Uint8Array(text.length);
	return (at, end) => {
		if (taken.subarray(at, end).includes(1)) return false;
		taken.fill(1, at, end);
		return true;
	};
}

/** All that `forms` find in a text. `loose` is set where the words around one leave it open. */
function found(text: string, forms: readonly RegExp[]): Array<{ groups: Record<string, string | undefined>; text: string; loose: boolean; at: number; end: number }> {
	const spans: Array<{ at: number; end: number; groups: Record<string, string | undefined>; text: string; loose: boolean }> = [];
	const free = placesTaken(text);
	for (const form of forms) {
		for (const match of text.matchAll(form)) {
			const end = match.index + match[0].length;
			if ((match.groups?.half && isGermanAm(text, match[0], match.index)) || !free(match.index, end)) continue;
			spans.push({ at: match.index, end, groups: match.groups ?? {}, text: match[0].trim(), loose: looseAround(text, match.index, end) });
		}
	}
	return spans;
}

/** The days a text names, with their month. */
export const days = (text: string) => found(text, DAYS).flatMap((each): Array<Day & { text: string; loose: boolean; at: number; end: number }> => {
	const named = monthOf(each.groups.month ?? "");
	const day = Number(each.groups.day);
	// "You may 9 times", "march 9 people": in small letters these two are English words before they are months.
	if (/^(?:may|march)\b/.test(each.text)) return [];
	if (!named || named.month < 1 || named.month > 12 || day < 1 || day > 31) return [];
	return [{ ...named, day, ...(each.groups.year ? { year: Number(each.groups.year) } : {}), text: each.text, loose: each.loose, at: each.at, end: each.end }];
});

export interface Time { minutes: number; text: string; loose: boolean; at: number; end: number; /** Leaves open which half of the day: "half past five", "at 7:30". */ open?: true; /** Says which half: "8 pm", "abends um 8 Uhr". */ half?: true; /** Where "abends" stands before it. */ from?: number; /** Its minutes may be a number of things, "um 9 Uhr 10 kg Mehl". It ends before them. */ unsure?: true }

/** Where "tomorrow evening", without its day, begins right before a time. */
export function partBefore(text: string, at: number): number | undefined {
	const start = Math.max(0, at - 40), before = PART_BEFORE.exec(text.slice(start, at));
	return before ? start + before.index : undefined;
}

/** A time with the half of the day that stands behind it or right before it: 20:00 for "8 Uhr abends". `hour` is left out for "8 pm". Null for twelve at night, which belongs to two days. */
function inItsHalf(text: string, at: number, end: number, hour: number | undefined, minutes: number, behind?: string): Pick<Time, "minutes" | "text" | "end" | "half" | "from"> | null {
	const next = behind === undefined ? PART_AFTER.exec(text.slice(end, end + 40)) : null;
	// "The 10:00 evening class" is at ten in the morning.
	const after = next && /^\s+(?:morning|afternoon|evening|night)$/iu.test(next[0]) && /^ \p{L}/u.test(text.slice(end + next[0].length)) ? null : next, from = behind === undefined && !after ? partBefore(text, at) : undefined;
	const part = behind ?? after?.groups!.part ?? (from === undefined ? undefined : text.slice(from, at)), stop = end + (after?.[0].length ?? 0);
	const told = { minutes, text: text.slice(from ?? at, stop).replace(/\s(?:gegen|vers|about|around)\s/iu, " ").trim(), end: stop, half: true as const, ...(from === undefined ? {} : { from }) };
	if (hour === undefined || hour > 12) return told;
	const plain = { minutes, text: text.slice(at, end).trim(), end };
	if (part === undefined) return plain;
	const night = /night|nacht|noche|notte/i.test(part), early = /morn|früh|morg|vorm|matin|mañana|mattin/i.test(part);
	const evening = /even|abend|soir|sera/i.test(part);
	if (hour === 12 && (night || (minutes >= 720 && evening))) return null;
	// "5 Uhr nachts" is no five in the afternoon, and "8 Uhr nachts" hardly eight in the evening. In English that one is.
	if (hour >= 5 && (hour < 9 && /nacht|notte/i.test(part) || hour < 7 && /(?<!to)night/i.test(part))) return null;
	// "Tonight at 2:30" may be tomorrow's, and "las 12 de la mañana" is noon to many.
	if ((night && hour < 5 && from !== undefined) || (early && hour === 12)) return plain;
	// "A quarter to twelve in the evening" is said with a twelve and is 23:45. In the afternoon it is 11:45.
	return { ...told, minutes: minutes + (!early && !(night && hour < 5) && minutes < 720 && (hour < 12 || evening) ? 720 : 0) };
}

/** The times it writes in words. */
function spokenTimes(text: string): Time[] {
	const all: Time[] = [];
	for (const [form, more] of SPOKEN) for (const match of text.matchAll(form)) {
		const { hour: said, part } = match.groups!, end = match.index + match[0].length;
		if (all.some((each) => match.index < each.end && each.at < end)) continue;
		const named = HOURS_IN_WORDS.map((names) => names.indexOf(said!.toLowerCase())).find((at) => at >= 0);
		const hour = said!.toLowerCase() === "ein" ? 1 : named !== undefined ? named + 1 : Number(said);
		if (hour < 1 || hour > 23) continue;
		if (/night|nacht|noche/i.test(part ?? "") && (hour === 12 || hour < 5)) continue;
		const told = inItsHalf(text, match.index, end, hour, (hour * 60 + more + 1440) % 1440, part);
		if (told) all.push({ ...told, loose: looseAround(text, match.index, end), at: match.index, ...(!told.half && hour < 13 ? { open: true as const } : {}) });
	}
	return all;
}
/** Whether two times are the same, as far as the words say: "half past five" is 05:30 and 17:30. */
export const sameTime = (wrote: Pick<Time, "minutes" | "open">, minutes: number): boolean => (wrote.open ? (wrote.minutes - minutes) % 720 === 0 : wrote.minutes === minutes);

/** The times it names, in minutes of the day. */
export const times = (text: string): Time[] => timesOrUnsure(text).filter(({ unsure }) => !unsure);
/** With those of unsure minutes: no time to take, nor to pass over where another one stands beside it. */
export const timesOrUnsure = (text: string): Time[] => {
	const spoken = spokenTimes(text);
	return [...spoken, ...numberTimes(text).filter((each) => !spoken.some((other) => each.at < other.end && other.at < each.end))]
		.map((each) => (/(?:uhr|heures?)$/iu.test(each.text) && GOES_ON_IN_MINUTES.test(text.slice(each.end, each.end + 60)) ? { ...each, loose: true, unsure: true as const } : each)).sort((a, b) => a.at - b.at);
};
/** "9 Uhr 5", "neun Uhr dreißig", "neuf heures dix", "cinq heures moins dix": minutes that aren't read here, unless they count things, "19 Uhr 4 Personen", "19 heures cinq personnes". */
const GOES_ON_IN_MINUTES = /^\s(?:(?:[1-9]|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|elf|zwölf|\p{Ll}*(?:zehn|zig|ßig|dreissig))(?![\p{L}\d.:,]|\s\p{Lu}|\s(?:[mk]?g|[mcdk]?m|[mcd]?l|min|std|stück|mal|chf|eur)(?!\p{L}))|moins(?!\p{L})|(?:cinq|dix|vingt|trente|quarante|cinquante)(?!\p{L}|\s(?:personnes|couverts|places|convives|invités|enfants|adultes|euros?|francs?)(?!\p{L})))/u;
/** What may stand behind the minutes of "14 Uhr 30" and "14 heures 30". Another word may be what there are 30 of. */
const AFTER_MINUTEN = /^(?:ab|abends|am|an|auf|aus|bei|beim|bis|bitte|da|damit|dann|daran|das|dass|de[mnrs]|die|eine[mnrs]?|ein|früh|für|gegen|gib|heute|im|in|ins|lies|mein\p{L}*|mich|mir|mit|morgens?|nach|nachmittags|nachts|ob|oder|öffne|unser\p{L}*|uns|um|und|vom|von|vor|vormittags|wegen|zu|zum|zur|(?:bestell|buch|erinner|fass|frag|mach|prüf|reservier|ruf|sag|schick|schreib|such|zeig)\p{L}*)(?!\p{L})|^\p{Ll}+en\s*(?:$|[.,;!?])/u;
/** What there may be ten of: "10 kg", "10 €", "10 Eier", "10 frische rote Rosen", and in small letters what ends as many or stands before what is to be done with it, "20 seiten aus dem buch", "20 chf einzahlen". Another small word, "um 9 Uhr 30 sende mir", is what to do then. */
const COUNTED = /^[€$£%]|^\p{Ll}+en\s+(?!(?:sie|wir)(?!\p{L}))|^\p{Ll}+\s+(?:zu\s+)?\p{Ll}*(?:e[lr]?|tu)n\s*(?:$|[.,;!?])|^(?:[mk]?g|[mcdk]?m|[mcd]?l|t|qm|h|std|sek|mal|x|prozent|stück)(?!\p{L})|^(?:(?!(?:die|diese|eine|[dms]eine|ihre|unsere)[mnrs]?\s)\p{Ll}+e[nrs]?\s+)*\p{Lu}/u;
const AFTER_MINUTES = /^(?:pour|à|au|avec|chez|de|du|des|le|la|les|un|une|et|en|dans|sur|demain|ce|cet|cette|mon|ma|mes|soir|matin|précises?)(?!\p{L})|^[dls]['’]/iu;
const numberTimes = (text: string) => found(text, TIMES).flatMap((each): Time[] => {
	const hour = Number(each.groups.hour);
	const minute = Number(each.groups.minute ?? 0);
	if (hour > 23 || minute > 59 || (each.groups.half && (hour < 1 || hour > 12))) return [];
	const { loose, at, end } = each;
	const halved = each.groups.half ? (hour % 12) + (each.groups.half.toLowerCase() === "p" ? 12 : 0) : undefined, next = /\s\d\d$/.test(each.text) ? /^\s*(?=[\p{L}€$£%])(.{1,40})/u.exec(text.slice(end, end + 60))?.[1] : undefined;
	const uhr = each.groups.uhr;
	if (next !== undefined && !(uhr ? AFTER_MINUTEN : AFTER_MINUTES).test(next) && (uhr !== "Uhr" || COUNTED.test(next))) {
		const said = each.text.replace(/\s\d\d$/, "");
		return [{ minutes: hour * 60, text: said, loose: true, unsure: true, at, end: text.indexOf(said, at) + said.length }];
	}
	const told = inItsHalf(text, at, end, halved === undefined ? hour : undefined, (halved ?? hour) * 60 + minute);
	return told ? [{ ...told, loose: loose || looseAround(text, at, told.end), at, ...(!told.half && /^[1-9][:.]\d\d$/.test(each.text) ? { open: true as const } : {}) }] : [];
});

export const only = <T>(all: readonly T[]): T | null => (all.length === 1 ? all[0] : null);

const pad = (part: number): string => String(part).padStart(2, "0");
export const isoDay = (day: Date): string => `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
const isoOf = ({ year, month, day }: Day): string => `${year}-${pad(month)}-${pad(day)}`;
const isPast = (day: Day, today: Date): boolean => day.year !== undefined && isoOf(day) < isoDay(today);

/** So far back, a day without its year is the one just over: "I lost it on 20 December", said on the 26th. */
const LATELY_DAYS = 92;
const lately = (today: Date): string => isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - LATELY_DAYS));
/** They tell of something that is over, and ask for nothing that is to come. What is paid, bought or received may be for a day ahead. */
const TELLS = /(?<!\p{L})(?:lost|was|were|happened|broke|broken|damaged|stolen|missed|delay(?:ed)?|arrived|spent|expenses?|verloren|war|waren|passiert|kaputt|beschädigt|gestohlen|verpasst|verspätung|verspätet|spesen|ausgaben?|perdu|était|cassé|volé|manqué|retard|dépenses?|perdí|perdido|fue|roto|robaron|robado|retraso|gastos?|perso|era|rotto|rubato|ritardo|spes[ae])(?!\p{L})/iu;
const TO_COME = /(?<!\p{L})(?:(?<!(?:my|the|a|this) )book(?:ing)?|reserv\p{L}*|buche?n?|réserve\p{L}*|prenot\p{L}*|hotel|hôtel|(?<!(?:expenses?|spesen|ausgaben?|dépenses?|gastos?|spes[ae]) )(?:for|für|pour|para|per) (?:(?:the|den|le|el|il) )?(?:\d{1,2}|january|february|march|april|may|june|july|august|september|october|november|december))(?!\p{L})/iu;
/** The first day that one without its year may be: today, or lately where they tell of what is over. */
const since = (words: string, today: Date): string => (TELLS.test(words) && !TO_COME.test(words) ? lately(today) : isoDay(today));
const isDay = ({ year, month, day }: Day): boolean => new Date(Date.UTC(year!, month - 1, day)).getUTCDate() === day;
/** A day without its year, in the first year that has it and in which it isn't before `since`: 29 February is only in some, and 31 April in none. */
const firstFrom = (day: Day, since: string): string | null => {
	const first = Number(since.slice(0, 4)), year = Array.from({ length: 9 }, (_, on) => first + on).find((each) => isDay({ ...day, year: each }) && isoOf({ ...day, year: each }) >= since);
	return year === undefined ? null : isoOf({ ...day, year });
};

/** The day that is meant, where a text names a past one for a day the person wrote without its year. Null where that isn't plain, and for one just over. */
export function nextOf(text: string, words: string, today: Date): string | null {
	const [typed, wrote] = [text.length <= 40 ? only(days(text)) : null, only(days(words))];
	if (!typed || !wrote || wrote.year !== undefined || wrote.day !== typed.day || wrote.month !== typed.month || !isPast(typed, today)) return null;
	const meant = firstFrom(typed, since(words, today));
	return meant === null || meant <= isoOf(typed) ? null : meant;
}

/** "Half past five", where a "5:30" typed into a field is taken as it stands. */
const openInWords = (time: Time): boolean => time.open === true && !/^\d[:.]\d\d$/.test(time.text);

/** What a field of the kind that holds a day or a time takes for what was typed: "2027-01-09" for "9 January", the next one where no year is said, or the one just over where their `words` tell of it. Null where that isn't plain. */
export function fieldTakes(type: string, text: string, today: Date, words = ""): string | null {
	const typed = text.trim();
	if (type === "date") {
		if (/^\d{4}-\d\d-\d\d$/.test(typed)) return typed;
		const day = typed.length <= 60 ? only(days(/^\d{1,2}\.\s?\d{1,2}\.$/.test(typed) ? `am ${typed}` : typed)) : null;
		if (!day || day.loose) return null;
		return day.year === undefined ? firstFrom(day, since(words, today)) : isDay(day) ? isoOf(day) : null;
	}
	if (type === "time") {
		if (/^\d\d:\d\d(?::\d\d)?$/.test(typed)) return typed;
		const time = typed.length <= 40 ? only(times(typed)) : null;
		return time && !time.loose && !openInWords(time) ? `${pad(Math.floor(time.minutes / 60))}:${pad(time.minutes % 60)}` : null;
	}
	if (type === "datetime-local") {
		if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(typed)) return typed;
		const [day, time] = typed.length <= 60 ? [only(days(typed)), only(times(typed))] : [null, null];
		const [date, at] = [day && !day.loose ? fieldTakes("date", day.text, today, words) : null, time && !time.loose && !openInWords(time) ? fieldTakes("time", time.text, today) : null];
		return date && at ? `${date}T${at}` : null;
	}
	if (type === "month") {
		if (/^\d{4}-\d\d$/.test(typed)) return typed;
		const [, name, year] = /^(\p{L}+)\.?\s+(20\d\d)$/u.exec(typed) ?? [];
		const named = name ? monthOf(name) : null;
		return named ? `${year}-${pad(named.month)}` : null;
	}
	return typed;
}

/** Fields named for a day or a time, but not for one that was before or that belongs to something else. */
const NAMED_DAY = /(?<!\p{L})(?:date|day|datum|tag|data|giorno|fecha|día|jour|(?:pick(?: |-)?up|collect(?:ion)?|deliver(?:y)?) on|abhol(?:en|ung) am|lieferung am)(?!\p{L})/iu;
const NAMED_TIME = /(?<!\p{L})(?:time|uhrzeit|zeit|heure|hora|ora)(?!\p{L})/iu;
const OTHER_DAY = /birth|geb|naiss|nasc|nacim|expir|issue|return|rück|retour|ritorno|vuelta|end|until|bis|check.?out/iu;
const leftEmpty = (fields: ReadonlyArray<readonly [string, string]>, named: RegExp): boolean => fields.some(([name, value]) => (value === "" || value === EMPTY_VALUE) && named.test(name) && !OTHER_DAY.test(name));

/** The day of the month in the one field for the day, where that is all it holds. */
const bareDay = (fields: ReadonlyArray<readonly [string, string]>): number | null => {
	const [one, other] = fields.filter(([name, value]) => NAMED_DAY.test(name) && !OTHER_DAY.test(name) && /^0?[1-9]$|^[12]\d$|^3[01]$/.test(value.trim()));
	return one && !other ? Number(one[1]) : null;
};

/** What the person wrote for the day and the time where a form holds another: "9 January", and "9 December" for what it has. `has` is empty where its field for that holds nothing: a date the field didn't take once left as no date. */
export function whenOtherwise(fields: ReadonlyArray<readonly [string, string]>, words: string, today: Date): Array<{ field: string; wrote: string; has: string }> {
	// A note or a message may tell of any day: only a short value is a day or a time that was picked.
	const short = fields.map(([, value]) => value).filter((value) => value.length <= 40);
	const said: Array<{ field: string; wrote: string; has: string }> = [];
	const [day, has] = [only(days(words)), only(short.flatMap(days))];
	if (day && has && !day.loose && (day.day !== has.day || day.month !== has.month || (day.year !== undefined && has.year !== undefined && day.year !== has.year))) {
		const year = day.year !== undefined && has.year !== undefined ? ` ${has.year}` : "";
		said.push({ field: "date", wrote: day.text, has: `${has.day} ${day.language[has.month - 1]}${year}` });
	}
	// They wrote no year, and the form has one that is over.
	else if (day && has && !day.loose && day.year === undefined && has.year !== undefined && isoOf(has) < (firstFrom(day, since(words, today)) ?? "")) said.push({ field: "date", wrote: day.text, has: `${has.day} ${day.language[has.month - 1]} ${has.year}, which is past` });
	// "9", with the month only in the calendar's heading: a court went out for the 9th where the person wrote 13 January.
	else if (day && !day.loose && !has && bareDay(fields) !== null && bareDay(fields) !== day.day) said.push({ field: "day", wrote: day.text, has: String(bareDay(fields)) });
	else if (day && !day.loose && short.flatMap(days).length === 0 && leftEmpty(fields, NAMED_DAY)) said.push({ field: "date", wrote: day.text, has: "" });
	const [time, holds] = [only(times(words)), only(short.flatMap(times))];
	// "At about 17:40" is no other time than the one a page has, and in an empty box it is the time.
	const plain = time && (!time.loose || (ABOUT_SO.test(words.slice(0, time.at)) && !LOOSE_AFTER.test(words.slice(time.end))));
	if (time && holds && !time.loose && !sameTime(time, holds.minutes)) said.push({ field: "time", wrote: time.text, has: holds.text });
	else if (time && plain && short.flatMap(times).length === 0 && leftEmpty(fields, NAMED_TIME)) said.push({ field: "time", wrote: time.text, has: "" });
	return said;
}

const PLAIN_START = String.raw`from|ab|von|du|desde|dal|from date`, PLAIN_END = String.raw`until|to|bis|au|hasta|al|to date`;
/** "First day away", "Last day of the absence". */
const OF_THE_STAY = String.raw`(?: (?:away|off|out|absent|of (?:the |your |my )?(?:stay|absence|leave|holidays?|vacation|trip|rental|booking)|der abwesenheit|des aufenthalts|d['’]absence))?`;
const STARTS = new RegExp(String.raw`^(?:(?:valid|gültig|starting|valable|válido|valido) )?(?:${PLAIN_START}|(?:start|arrival|arrive|arriving|check.?in|anreise|ankunft|beginn|arrivée|llegada|arrivo|first|erster|premier|primer|primo)(?: ?(?:date|day|datum|tag|jour|día|giorno|on))?)${OF_THE_STAY}\W*$`, "iu");
const ENDS = new RegExp(String.raw`^(?:(?:valid|gültig|valable|válido|valido) )?(?:${PLAIN_END}|(?:end|departure|depart|departing|leave|leaving|check.?out|abreise|ende|départ|salida|partenza|last|return|letzter|dernier|último|ultimo)(?: ?(?:date|day|datum|tag|jour|día|giorno|on))?)${OF_THE_STAY}\W*$`, "iu");
/** "from 22 to 24 January": the first of the two stands without its month. */
const SHORT_FIRST = /(?<!\p{L})(?:from|vom|von|du|del|desde el|dal|between|zwischen)?\s*(?:the |dem |el |le )?(\d{1,2})\.?(?:st|nd|rd|th)?\s*(?:to|until|till|and|bis|und|au|et|al|e|y|-|–)\s*(?:the |zum |el |le )?$/iu;
const FROM_THAT_DAY = /(?<!\p{L})(?:from|as of|starting|ab|vom|à partir du|a partir del|desde el|dal)\s+(?:the |dem |el )?$/iu;

/** The days the person wrote, as a date field takes them: "11 to 13 January 2027" are two. */
export function daysMeant(words: string, today: Date): string[] {
	const all = days(words), [one] = all, short = one && all.length === 1 ? SHORT_FIRST.exec(words.slice(0, one.at))?.[1] : undefined;
	const written = [...(one && short && Number(short) < one.day ? [one.text.replace(/\d{1,2}/, short)] : []), ...all.map(({ text }) => text)];
	return [...new Set(written.flatMap((each) => fieldTakes("date", each, today, words) ?? []))];
}

/**
 * The first and the last day the person wrote, where the form's own field for it is empty or holds another day: a stay "from
 * 22 to 24 January", or an address that is new "from 1 February". Not where the words are of a journey, whose "From" is a place.
 */
export function spanOtherwise(form: ReadonlyArray<readonly [string, string]>, words: string, today: Date, journey: boolean): Array<{ field: string; wrote: string; has: string; name: string }> {
	const named = (how: RegExp, plain: string) => only(form.filter(([name]) => how.test(name.trim()) && !(journey && new RegExp(`^(?:${plain})\\W*$`, "iu").test(name.trim()))));
	const starts = named(STARTS, PLAIN_START), ends = named(ENDS, PLAIN_END), all = days(words);
	const [one, two] = all, before = one ? words.slice(0, one.at) : "";
	const short = all.length === 1 ? SHORT_FIRST.exec(before)?.[1] : undefined;
	const span: Array<[typeof starts, string, string]> = [];
	if (one && short && Number(short) < one.day) span.push([starts, "first day", one.text.replace(/\d{1,2}/, short)], [ends, "last day", one.text]);
	// Both in full, one right after the other.
	else if (one && two && all.length === 2 && /^\s*(?:to|until|till|and|bis|bis zum|und|au|et|al|e|y|-|–)\s*(?:the |el |le )?$/iu.test(words.slice(one.end, two.at))) span.push([starts, "first day", one.year === undefined && two.year !== undefined && one.month <= two.month ? `${one.text} ${two.year}` : one.text], [ends, "last day", two.text]);
	else if (one && all.length === 1 && FROM_THAT_DAY.test(before)) span.push([starts, "first day", one.text]);
	return span.flatMap(([field, called, wrote]) => {
		if (!field) return [];
		const has = field[1] === EMPTY_VALUE ? "" : field[1], wanted = fieldTakes("date", wrote, today, words), holds = has === "" ? null : fieldTakes("date", has, today, words);
		// What it holds isn't a day at all: the field is something else's.
		// "Was away from 1 to 5 October" said in December: the one just over, and next year's is as good.
		return !wanted || wanted === holds || (holds !== null && days(wrote)[0]?.year === undefined && holds > wanted && holds.slice(5) === wanted.slice(5)) || (has !== "" && !holds) ? [] : [{ field: called, wrote, has: has.slice(0, 40), name: field[0] }];
	});
}

/** A day as a field without a type of its own shows it wants one: "TT.MM.JJJJ", "MM/DD/YYYY". Null where its example says nothing of a day, or the text is none. */
export function asExample(text: string, example: string, today: Date, words = ""): string | null {
	const wanted = /^(?:e\.g\. |z\.\s?B\. |ex\.? )?([dtjg]{1,2}|m{1,2}|[yja]{4})([./ -])\s?([dtjg]{1,2}|m{1,2})\2\s?([yja]{4}|[dtjg]{1,2})$/i.exec(example.trim());
	if (!wanted) return null;
	const parts = [wanted[1]!, wanted[3]!, wanted[4]!].map((part) => (part.length === 4 ? "year" : /^m/i.test(part) ? "month" : "day"));
	const iso = new Set(parts).size === 3 ? fieldTakes("date", text, today, words) : null;
	if (!iso) return null;
	const [year, month, day] = iso.split("-");
	return parts.map((part) => ({ year, month, day })[part as "year"]!).join(wanted[2]);
}

/** The option that says the same in another way: "March" where the list has "03", "14:30" where it has "02:30 PM", "4" for "04". Null where none does, or several. */
export function sameOption(options: readonly string[], text: string): string | null {
	const said = text.trim(), number = (each: string) => (/^\d{1,4}\.?$/.test(each.trim()) ? Number.parseInt(each, 10) : null);
	const twelve = options.filter((each) => monthNamed(each.trim()) !== null).length === 12 ? "names" : options.map(number).filter((each) => each !== null && each >= 1 && each <= 12).length === 12 && options.filter((each) => number(each) !== null).length === 12 ? "numbers" : null;
	const month = twelve ? monthNamed(said) ?? number(said) : null;
	if (month !== null) return only(options.filter((each) => (monthNamed(each.trim()) ?? number(each)) === month));
	if (number(said) !== null) return only(options.filter((each) => number(each) === number(said)));
	const time = only(times(said));
	return time ? only(options.filter((each) => { const [one, ...more] = times(each); return one !== undefined && more.length === 0 && sameTime(time, one.minutes); })) : null;
}
