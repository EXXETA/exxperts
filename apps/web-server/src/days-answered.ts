/**
 * A weekday written beside its date in an answer, looked up by the app. Asked about a mail that said "by Friday", an AI
 * answered "by Friday, 31 December", which is a Thursday, with the right weekdays standing in what it had read. A day
 * without its year is held against the last such day and the next one; what can't be told is left alone.
 */
const LANGUAGES = ["en", "de", "fr", "it", "es"];
const DAY_MS = 86_400_000;
const ANSWER_MAX = 400_000;
/** Older days may be told in the calendar of their time. */
const YEAR_FROM = 1920;

const nameIn = (language: string, options: Intl.DateTimeFormatOptions, at: number): string => new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" }).format(at).toLowerCase().replace(/\.$/, "");
// 1 January 2023 was a Sunday.
const weekdays: ReadonlyMap<string, number> = new Map(LANGUAGES.flatMap((language) => Array.from({ length: 7 }, (_, day) => (["long", "short"] as const).map((length) => [nameIn(language, { weekday: length }, Date.UTC(2023, 0, 1 + day)), day] as const)).flat()));
const months: ReadonlyMap<string, number> = new Map([
	...LANGUAGES.flatMap((language) => Array.from({ length: 12 }, (_, month) => (["long", "short"] as const).map((length) => [nameIn(language, { month: length }, Date.UTC(2023, month, 15)), month + 1] as const)).flat()),
	...Object.entries({ sept: 9, okt: 10, dez: 12, "mär": 3 }),
]);
const oneOf = (names: Iterable<string>): string => [...names].sort((a, b) => b.length - a.length).join("|");
// "So, 5 March works" and "do 5 March": two letters are a weekday only with their point.
const long = oneOf([...weekdays.keys()].filter((name) => name.length > 2)), short = oneOf([...weekdays.keys()].filter((name) => name.length === 2));
const WEEKDAY = String.raw`(?<![\p{L}\p{N}-])(?:(${long})(?!\p{L})\.?|(${short})\.)`;
const MONTH = String.raw`(${oneOf(months.keys())})(?!\p{L})\.?`;
const DAY = String.raw`(\d{1,2})(?:st|nd|rd|th|er|º|°|\.)?(?![\d:])`;
const YEAR = String.raw`(?:,?\s(?:de\s|del\s)?(\d{4})(?![\d:]))?`;
const MARKS = String.raw`[*_]{0,3}`;
const BESIDE = new RegExp(String.raw`${WEEKDAY}${MARKS},?\s{1,3}${MARKS}(?:the |den |dem |le |il |el |l['’])?(?:(\d{4})-(\d\d)-(\d\d)(?!\d)|(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4})(?!\d))?|${DAY}\s(?:of |de )?${MONTH}${YEAR}|${MONTH}\s${DAY}${YEAR})`, "giu");

/** "Last year" and "next year" name one as well as its number does. */
const YEARS_AWAY: ReadonlyArray<readonly [RegExp, number]> = [
	[/(?<!\p{L})(?:last year|a year ago|vor einem jahr|il y a un an|hace un año|un anno fa|(?:letzte[sn]?|vergangene[sn]?|vorige[sn]?) jahre?s?|(?:l['’]année|l['’]an) (?:dernière|dernier|passée?)|(?:el )?año pasado|(?:l['’])?anno (?:scorso|passato))(?!\p{L})/iu, -1],
	[/(?<!\p{L})(?:next year|(?:nächste[sn]?|kommende[sn]?) jahre?s?|(?:l['’]année|l['’]an) prochaine?|(?:el )?(?:próximo año|año que viene)|(?:l['’])?anno prossimo|prossimo anno)(?!\p{L})/iu, 1],
];
/** "Monday to Friday, 28 December to 1 January": the first date is the first weekday's. Not where something was moved from the one to the other. */
const MOVED = /(?<!\p{L})(?:moved|changed|shifted|postponed|déplacée?|reportée?|movid[oa]|cambiad[oa]|spostat[oa])(?!\p{L})[^\n.!?]*$/iu;
const FROM_ANOTHER = new RegExp(String.raw`(?<!\p{L})(?:${long}|${short})\.?\s?(?:to|until|till|through|bis|au|à|al?|[-–—/])\s?$`, "iu");

export type WrongDay = { said: string; day: string; right: string };

// Made once: making one takes longer than the rest of the look.
const weekdayIn = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }), dateIn = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
function dayOf(year: number, month: number, day: number): number | null {
	const at = Date.UTC(year, month - 1, day), date = new Date(at);
	return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? at : null;
}

/** The dates an answer gives a weekday they don't fall on. `asked`: the person's words, for a year named only there. */
export function wrongDays(answer: string, asked = "", now = new Date()): WrongDay[] {
	if (answer.length > ANSWER_MAX) return [];
	const found = new Map<string, WrongDay>(), seen = new Set<string>(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
	let named: number[] | undefined;
	for (const match of answer.matchAll(BESIDE)) {
		const [whole, full, brief, isoYear, isoMonth, isoDay, dotDay, dotMonth, dotYear, day, monthAfter, yearAfter, monthFirst, dayAfter, yearLast] = match;
		const weekday = weekdays.get((full ?? brief)!.toLowerCase())!, year = isoYear ?? dotYear ?? yearAfter ?? yearLast;
		const month = Number(isoMonth ?? dotMonth ?? months.get((monthAfter ?? monthFirst ?? "").toLowerCase())), date = Number(isoDay ?? dotDay ?? day ?? dayAfter);
		if (seen.has(whole) || (year && Number(year) < YEAR_FROM)) continue;
		// "Ein Kaffee kostet Fr. 5.10." is a price.
		if (/^fr\.\s*\d/iu.test(whole) && dotDay && !year && !/^,?\s+(?:um|ab|gegen)\s+\d/iu.test(answer.slice(match.index + whole.length, match.index + whole.length + 20))) continue;
		const before = answer.slice(Math.max(0, match.index - 80), match.index);
		if (FROM_ANOTHER.test(before) && !MOVED.test(before)) continue;
		seen.add(whole);
		let days: number[];
		if (year) days = [dayOf(Number(year), month, date)].filter((at) => at !== null);
		else {
			const around = [-1, 0, 1].flatMap((off) => dayOf(now.getFullYear() + off, month, date) ?? []).filter((at) => Math.abs(at - today) <= 366 * DAY_MS);
			// 29 February without its year.
			if (around.length === 0) continue;
			named ??= [...new Set([...`${asked.slice(0, ANSWER_MAX)}\n${answer}`.matchAll(/(?<!\d)(?:19|20)\d\d(?!\d)/g)].map(([each]) => Number(each))), ...YEARS_AWAY.flatMap(([words, off]) => (words.test(asked.slice(0, ANSWER_MAX)) || words.test(answer) ? [now.getFullYear() + off] : []))];
			days = [...around, ...named.flatMap((each) => dayOf(each, month, date) ?? [])];
			if (days.some((at) => new Date(at).getUTCDay() === weekday)) continue;
			days = [around.find((at) => at >= today) ?? around.at(-1)!];
		}
		if (days.length === 0 || new Date(days[0]!).getUTCDay() === weekday) continue;
		const right = weekdayIn.format(days[0]!), at = new Date(days[0]!).getUTCDay();
		// "Friday, 31 December is in fact a Thursday": it says so itself.
		const after = answer.slice(match.index + whole.length, match.index + whole.length + 120).split(/[.!?\n]/)[0]!.toLowerCase();
		const itself = /(?<!\p{L})(?:is|was|falls|ist|war|fällt|est|était|tombe|è|era|cade|es|cae)(?!\p{L})(.*)/u.exec(after)?.[1] ?? "";
		if ((itself.match(/\p{L}+/gu) ?? []).some((word) => word.length > 2 && weekdays.get(word) === at)) continue;
		found.set(whole, { said: weekdayIn.format(Date.UTC(2023, 0, 1 + weekday)), day: dateIn.format(days[0]!), right });
	}
	return [...new Map([...found.values()].map((each) => [`${each.day} ${each.said}`, each])).values()].slice(0, 5);
}
