// The year of a date in a note, and its day where only the weekday was written.
//
// "The trip to Porto is from 9 to 11 April" is read months later, by a room that then works out weekdays: without its year
// a job once planned 2026's. The learn is asked to write the year (memory-learn-prompt.ts). Here code keeps one the AI
// could rightly write, and puts one in where the chat gives the same day with it. A year nobody could tell still goes.

const MONTHS = [
	"january januar jänner janvier enero gennaio janeiro januari jan", "february februar février febrero febbraio fevereiro februari feb",
	"march märz mars marzo março maart mar mär", "april avril abril aprile apr", "may mai mayo maggio maio mei", "june juni juin junio giugno junho jun",
	"july juli juillet julio luglio julho jul", "august août agosto augustus aug", "september septembre septiembre settembre setembro sept sep",
	"october oktober octobre octubre ottobre outubro oct okt", "november novembre noviembre novembro nov", "december dezember décembre diciembre dicembre dezembro dec dez",
];
const MONTH_OF = new Map(MONTHS.flatMap((names, at) => names.split(" ").map((name) => [name, at + 1] as const)));
/** Whether a word is a month or a weekday, in any of the languages here. */
export const isMonthOrWeekday = (word: string): boolean => MONTH_OF.has(word) || WEEKDAY_OF.has(word) || WEEKDAY_OF.has(word.replace(/s$/u, ""));
const MONTH = `(?:${[...MONTH_OF.keys()].sort((a, b) => b.length - a.length).join("|")})(?![\\p{L}-])\\.?`;
/** A dot after a month cut short belongs to it; after a whole one it ends the sentence. */
const CUT_SHORT = /(?<!\p{L})(?:jan|feb|mar|mär|apr|jun|jul|aug|sept?|oct|okt|nov|dec|dez)\.$/iu;
const DAY = "(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th|er|º|\\.)?(?!\\d)";
const TO = "\\s*(?:-|–|to|until|till|and|bis|und|au|et|al|y|e|a|tot|en)\\s*";
const YEAR = "((?:19|20)\\d{2})(?!\\d)";
/** "9 to 11 April 2027", "9. bis 11. April", "11 de abril de 2027": the first day of a range, the last, the month, the year. */
const DAY_FIRST = new RegExp(`(?<![\\p{L}\\d.,:/-])(?:(${DAY})${TO})?(${DAY})\\s*(?:of\\s+|(de)\\s+)?(${MONTH})(?:,?\\s*(?:(?:de|del)\\s+)?${YEAR})?`, "giu");
/** "April 9", "April 9 to 11, 2027". What goes on as a figure, a time or a unit is no day ("May 5 g", "April 9:30", "Mar 4.2k"). */
const MONTH_FIRST = new RegExp(`(?<!\\p{L}|\\d\\.?\\s*|\\d\\s(?:of|de)\\s)(${MONTH})\\s+(${DAY})(?:${TO}(${DAY}))?(?![\\d%:]|[.,]\\d|\\p{L}|\\s(?:mg|kg|g|ml|l|km|cm|mm|m|t|h|min|am|pm)(?!\\p{L}))(?:,?\\s+${YEAR})?`, "giu");
const IN_FIGURES = /(?<![\d.,/-])(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\.(\d{1,2})\.(\d{4}))(?!\d)/g;
/** What comes round every year has none. */
const EVERY_YEAR = /(?<!\p{L})(?:every|each|yearly|annual\p{L}*|birthday|born|jede\p{L}*|jährlich\p{L}*|geburtstag|geboren|chaque|tous les ans|anniversaire|née?|cada|todos los años|cumpleaños|nacid[oa]|ogni|compleanno|nat[oa]|aniversário|nascid[oa]|elke?|jaarlijks|verjaardag|geboren)(?!\p{L})/iu;

export interface Dated { days: number[]; month: number; year?: string; at: number; end: number; de: boolean; monthFirst: boolean }

/** Every day a text names with its month, in its order. */
export function datesIn(text: string): Dated[] {
	const day = (written: string | undefined) => (written === undefined ? [] : [Number.parseInt(written, 10)]);
	const month = (written: string) => MONTH_OF.get(written.toLowerCase().replace(/\.$/, "")) ?? 0;
	const found: Dated[] = [];
	for (const match of text.matchAll(DAY_FIRST)) found.push({ days: [...day(match[1]), ...day(match[2])], month: month(match[4]!), year: match[5], at: match.index, end: match.index + match[0].length, de: match[3] !== undefined, monthFirst: false });
	for (const match of text.matchAll(MONTH_FIRST)) found.push({ days: [...day(match[2]), ...day(match[3])], month: month(match[1]!), year: match[4], at: match.index, end: match.index + match[0].length, de: false, monthFirst: true });
	for (const match of text.matchAll(IN_FIGURES)) found.push({ days: [Number(match[3] ?? match[4])], month: Number(match[2] ?? match[5]), year: match[1] ?? match[6], at: match.index, end: match.index + match[0].length, de: false, monthFirst: false });
	return found.sort((a, b) => a.at - b.at);
}

const WEEKDAYS = [
	"sunday sonntag dimanche domingo domenica zondag", "monday montag lundi lunes lunedì segunda-feira maandag", "tuesday dienstag mardi martes martedì terça-feira dinsdag",
	"wednesday mittwoch mercredi miércoles mercoledì quarta-feira woensdag", "thursday donnerstag jeudi jueves giovedì quinta-feira donderdag",
	"friday freitag vendredi viernes venerdì sexta-feira vrijdag", "saturday samstag sonnabend samedi sábado sabato zaterdag",
];
/** Weekdays by their name, Sunday 0. */
export const WEEKDAY_OF: ReadonlyMap<string, number> = new Map(WEEKDAYS.flatMap((names, at) => names.split(" ").map((name) => [name, at] as const)));
/** "Thursday December 2026": a weekday right before a month, with no day between them. */
const NO_DAY = new RegExp(`(?<![\\p{L}\\d])(${[...WEEKDAY_OF.keys()].join("|")})(,?\\s+)((?:de\\s+)?)(${MONTH})(?!\\s+(?:0?[1-9]|[12]\\d|3[01])(?!\\d))(?:(?:,?\\s+|\\s+de\\s+)${YEAR})?`, "giu");
const DAY_MS = 86_400_000;

/**
 * A note with the day put back that an AI left out of "Thursday December 2026". `said`: the chat, each text with the day it
 * was written on (YYYY-MM-DD). The day is the one Thursday of that month the chat names, else the first one from the day a
 * person's message was written, at most a week on. Where neither tells, the note stays as it is.
 */
export function withDayBack(text: string, said: ReadonlyArray<{ text: string; on: string; person: boolean }>): string {
	return text.replace(NO_DAY, (whole, weekday: string, gap: string, de: string, month: string, year: string | undefined) => {
		const inMonth = MONTH_OF.get(month.toLowerCase().replace(/\.$/, ""))!;
		const falls = (at: number) => { const on = new Date(at); return on.getUTCDay() === WEEKDAY_OF.get(weekday.toLowerCase()) && on.getUTCMonth() + 1 === inMonth && (!year || on.getUTCFullYear() === Number(year)); };
		const named = new Set<number>();
		const ahead = new Set<number>();
		for (const { text: words, on, person } of said) {
			const from = Date.parse(`${on}T00:00:00Z`);
			if (Number.isNaN(from)) continue;
			for (const each of datesIn(words)) {
				if (each.month !== inMonth) continue;
				for (const day of each.days) for (const y of each.year ? [Number(each.year)] : [0, 1].map((later) => new Date(from).getUTCFullYear() + later)) {
					const at = Date.UTC(y, inMonth - 1, day);
					if (falls(at) && (each.year || at >= from)) named.add(new Date(at).getUTCDate());
				}
			}
			if (person) for (let later = 0; later <= 7; later += 1) if (falls(from + later * DAY_MS)) { ahead.add(new Date(from + later * DAY_MS).getUTCDate()); break; }
		}
		const day = [named, ahead].find((days) => days.size > 0);
		if (day?.size !== 1) return whole;
		const dot = /^(?:januar|jänner|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)$/iu.test(month) && /tag$|^mittwoch$|abend$/iu.test(weekday) ? "." : "";
		return whole.replace(`${weekday}${gap}`, `${weekday}${gap}${[...day][0]}${dot} `);
	});
}

/** Whether `year` is one a date said on `said` (YYYY-MM-DD) can mean by itself: the nearest one ahead or behind. */
export function nearestYear(year: number, month: number, day: number, said: string): boolean {
	return Math.abs(Date.UTC(year, month - 1, day) - Date.parse(`${said}T00:00:00Z`)) <= 366 * 86_400_000;
}

/** The one year these texts give for a day, or none: two years for it say nothing of which is meant. */
function yearsGiven(texts: readonly string[]): (days: readonly number[], month: number) => string | undefined {
	const given = new Map<string, Set<string>>();
	for (const each of texts.flatMap(datesIn)) {
		if (each.year === undefined) continue;
		for (const day of each.days) given.set(`${day}.${each.month}`, new Set([...(given.get(`${day}.${each.month}`) ?? []), each.year]));
	}
	return (days, month) => {
		const years = new Set(days.flatMap((day) => [...(given.get(`${day}.${month}`) ?? [])]));
		return years.size === 1 ? [...years][0] : undefined;
	};
}

/** A note with the year put to each date that `said`, the chat or the note it rewrites, gives with one. A sentence that names a year is left as it is. */
export function withYearsGiven(text: string, said: readonly string[]): string {
	if (!datesIn(text).some((each) => each.year === undefined)) return text;
	const yearOf = yearsGiven(said);
	return text.split(/(?<=[!?]\s|(?<!\d)\.\s|\n)/).map((sentence) => {
		if (/(?<!\d)(?:19|20)\d{2}(?!\d)/.test(sentence) || EVERY_YEAR.test(sentence)) return sentence;
		const dates = datesIn(sentence).map((each) => ({ ...each, year: yearOf(each.days, each.month) }));
		// "28 April to 3 May 2027": one year for all of them is said once, at the last.
		const once = dates.every((each) => each.year !== undefined && each.year === dates[0]!.year);
		let out = sentence;
		for (const each of (once ? dates.slice(-1) : dates).reverse()) {
			if (each.year === undefined) continue;
			const end = out[each.end - 1] === "." && !CUT_SHORT.test(out.slice(0, each.end)) ? each.end - 1 : each.end;
			out = `${out.slice(0, end)}${each.monthFirst ? ", " : each.de ? " de " : " "}${each.year}${out.slice(end)}`;
		}
		return out;
	}).join("");
}

const whole = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, "iu");
/** Said of what is still to come, or of now. */
const AHEAD = whole([
	"will|shall|going to|must|(?:have|has|had better|need|needs) to|should|by|until|till|due|deadline|before|next|is|are|(?:runs?|running) out|expires?|ends?|starts?|begins?|comes?|leaves?|arrives?|opens?|closes?|moves?|go|goes|fly|flies|get married|marry|plan",
	"wird|werden|muss|müssen|soll\\p{L}*|bis|spätestens|fällig|nächste\\p{L}*|ist|sind|läuft|endet|beginnt|findet|kommt|geht|gehen|fahre\\p{L}*|fliege\\p{L}*|heiraten|zieht|ziehen|öffnet|schliesst|schließt",
	"sera|seront|doi[st]|devons|expire|finit|commence|avant|jusqu['’]au|est|sont|prochaine?|arrive|part|il faut", "será|serán|deb[eo]|debemos|tengo que|tenemos que|hay que|vence|caduca|termina|empieza|hasta|antes|es|son|próxim[oa]|llega|sale",
	"sarà|saranno|dev[eo]|dobbiamo|bisogna|scade|finisce|inizia|entro|prima|è|sono|prossim[oa]|arriva|parte", "até|tenho que|temos que|começa|é|são|chega", "zal|moet|moeten|uiterlijk|verloopt|loopt|eindigt|begint|volgende|komt|gaat",
].join("|"));
/** Said of what is over. A wrong "over" only leaves a year as the AI wrote it. */
const OVER = whole([
	"was|were|had|did|since|ago|last|yesterday|ran|went|got|came|left|began|bought|paid|sent|took|made|met|saw|flew|been|put|set|cut|sold|built|wrote|found|lost|became|gave|(?<!(?:be|is|are|get|gets|being) )(?!(?:need|speed|feed|bed|shed|red|indeed|hundred|exceed|proceed)(?!\\p{L}))\\p{L}+ed",
	"war|waren|wurden?|hatten?|gewesen|seit|letzte\\p{L}*|gestern|lief|endete|begann|ging|kam|fand|abgelaufen|(?:hat|habe|haben|bin) [^!?\\n]*(?<!\\p{L})(?:\\p{L}*ge\\p{L}+(?:t|en)|(?:be|ver|er|ent|zer)\\p{L}+(?:t|en)|\\p{L}+iert)",
	"étai\\p{L}+|été|depuis|dernière?|hier|(?:ai|a|ont|avons) \\p{L}+(?:é|i|u)(?:e|s|es)?", "fue|fueron|era|había|pasad[oa]|desde|ayer|\\p{L}{2,}(?:ó|aron|ieron)", "stat[oaie]|scors[oa]|ieri|(?:ha|ho|abbiamo|hanno) \\p{L}+(?:to|so)", "foi|foram|ontem|\\p{L}{3,}ou", "had|sinds|vorige|gisteren|verliep",
].join("|"));
/** Of how things are: no word of when. */
const IS = whole("is|are|ist|sind|est|sont|es|son|è|sono|é|são");
const EACH_IS = new RegExp(IS.source, "giu");
const SENTENCES = /(?<=[!?]\s|(?<!\d)\.\s|\n)/;
/** "February 2026", with no day before it. */
const MONTH_ALONE = new RegExp(`(?<![\\p{L}\\d.,/-]|\\d\\.?\\s|\\d\\s(?:of|de)\\s)(${MONTH})(?!\\s+\\d{1,2}(?!\\d))(?:,?\\s+(?:de\\s+)?${YEAR})?`, "giu");
const JUST_OVER_DAYS = 45;
/** The months a text names, a day beside them or not: "in marzo", "début mars". */
export const monthsIn = (text: string) => new Set((text.toLowerCase().match(/\p{L}+/gu) ?? []).flatMap((word) => MONTH_OF.get(word) ?? []));
export const weekdaysIn = (text: string) => new Set((text.toLowerCase().match(/[\p{L}-]+/gu) ?? []).flatMap((word) => WEEKDAY_OF.get(word) ?? []));
/** Also "on Tuesdays" and "dienstags". */
export const namesAWeekday = (text: string): boolean => (text.toLowerCase().match(/[\p{L}-]+/gu) ?? []).some((word) => WEEKDAY_OF.has(word) || WEEKDAY_OF.has(word.replace(/s$/, "")));
export interface When { month: number; /** 0: the month alone. */ day: number; year?: string; at: number; end: number }
/** Every day, or month alone, a text names. */
export const whensIn = (text: string): When[] => [
	...datesIn(text).flatMap((each) => each.days.slice(-1).map((day) => ({ ...each, day }))),
	...[...text.matchAll(MONTH_ALONE)].map((match) => ({ month: MONTH_OF.get(match[1]!.toLowerCase().replace(/\.$/, "")) ?? 0, day: 0, year: match[2], at: match.index, end: match.index + match[0].length })),
];

/**
 * A note with the year put right of a day that is still to come: "runs out on 24 February", said in December 2026, was
 * noted as 2026-02-24. `said`: the chat, each text with the day it was written on; `given`: other texts whose years
 * stand, such as the note this one rewrites. Only where the chat names the day without a year, in words of what is to
 * come and none of what is over, and the note's day lies weeks before the day it was said. A second day of the note in the
 * same past year, which only the AI worked out ("two weeks before"), goes with it.
 *
 * The room's own answer (`person` false) gives a year only of what is over or of how things are: "Clara will be in Lisbon
 * from March 2026", said back in December 2026 to "in March", is the same slip as the note's.
 */
export function withYearsAhead(text: string, said: ReadonlyArray<{ text: string; on: string; person?: boolean }>, given: readonly string[] = []): string {
	const dated = whensIn(text).filter((each) => each.year !== undefined);
	if (dated.length === 0 || EVERY_YEAR.test(text)) return text;
	const same = (a: When, b: When) => a.month === b.month && (a.day === b.day || a.day === 0);
	const answered = (words: string) => words.split(SENTENCES).filter((sentence) => OVER.test(sentence) || (IS.test(sentence) && !AHEAD.test(sentence.replace(EACH_IS, " "))));
	const stands = [...said.flatMap((each) => (each.person === false ? answered(each.text) : [each.text])), ...given].flatMap(whensIn).filter((each) => each.year !== undefined);
	/** The first such day, or month, from the day it was said; none where the note's is no earlier. */
	const nextFrom = (when: When, on: string): string | undefined => {
		const last = (year: number) => new Date(when.day === 0 ? Date.UTC(year, when.month, 0) : Date.UTC(year, when.month - 1, when.day)).toISOString().slice(0, 10);
		// A day of the last weeks is the one just over: "Dana signs on Friday 11 December", told on the 23rd.
		if (Date.parse(last(Number(when.year))) >= Date.parse(on) - JUST_OVER_DAYS * DAY_MS) return undefined;
		const year = Number(on.slice(0, 4));
		return String(last(year) >= on ? year : year + 1);
	};
	const moved = new Map<When, string>();
	let from: string | undefined;
	for (const when of dated) {
		if (stands.some((each) => same(when, each) && each.year === when.year)) continue;
		const told = said.flatMap(({ text: words, on }) => (/^\d{4}-\d{2}-\d{2}$/.test(on) ? words.split(SENTENCES).filter((sentence) => whensIn(sentence).some((each) => each.year === undefined && same(when, each))).map((sentence) => ({ sentence, on })) : []));
		if (told.length === 0 || told.some(({ sentence }) => OVER.test(sentence)) || !told.some(({ sentence }) => AHEAD.test(sentence))) continue;
		const year = nextFrom(when, told[0]!.on);
		// A weekday said beside it tells the year: it stays where the note's own fits and the next one's doesn't.
		const falls = (inYear: string) => weekdaysIn(told.map((each) => each.sentence).join(" ")).has(new Date(Date.UTC(Number(inYear), when.month - 1, when.day)).getUTCDay());
		if (year && when.day > 0 && falls(when.year!) && !falls(year)) continue;
		if (year) moved.set(when, year);
		if (year) from ??= told[0]!.on;
	}
	if (from === undefined) return text;
	const wrong = new Set([...moved.keys()].map((when) => when.year));
	for (const when of dated) {
		if (moved.has(when) || !wrong.has(when.year) || stands.some((each) => same(when, each))) continue;
		if (said.some((each) => whensIn(each.text).some((there) => same(when, there)))) continue;
		const year = nextFrom(when, from);
		if (year) moved.set(when, year);
	}
	let out = text;
	for (const [when, year] of [...moved].sort((a, b) => b[0].at - a[0].at)) out = `${out.slice(0, when.at)}${out.slice(when.at, when.end).replace(when.year!, year)}${out.slice(when.end)}`;
	return out;
}
