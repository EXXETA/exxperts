/**
 * The day in what is typed in the finder: "plumber last tuesday", "offer 15 dec", "steuer vorgestern". A person often
 * remembers when something was said better than the words, so a day counts beside them. Read here and not by the
 * server, which may stand in another time zone. English and German always, and the reader's own languages. Pure.
 */

import { dayLocale } from "./person-locale";
import { language, languageTag, listOf, t } from "./words";

export interface FinderDays {
	/** What was typed without the day; empty where only a day was typed. */
	rest: string;
	/** The day as the heading over what was found: "Tuesday 15 December". */
	title: string;
	/** The days it may mean, the likeliest first: from the first moment of each to the first one after it. */
	spans: Array<[number, number]>;
}

/** Every day of that name, as the heading says it. */
const EACH = [t("Sundays"), t("Mondays"), t("Tuesdays"), t("Wednesdays"), t("Thursdays"), t("Fridays"), t("Saturdays")];

/** So many days of one name are looked through for "tuesday" alone. */
const SAME_DAYS = 12;

const plain = (word: string): string => word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\.$/, "");

interface Names { weekdays: Map<string, number>; shortWeekdays: Map<string, number>; months: Map<string, number>; shortMonths: Map<string, number> }
const NAMES = new Map<string, Names>();

function namesIn(languages: readonly string[]): Names {
	const key = languages.join(" ");
	const known = NAMES.get(key);
	if (known) return known;
	const names: Names = { weekdays: new Map(), shortWeekdays: new Map(), months: new Map(), shortMonths: new Map() };
	const add = (to: Map<string, number>, name: string, value: number) => { if (/^\p{L}{3,}$/u.test(name) && !to.has(name)) to.set(name, value); };
	for (const language of ["en", "de", ...languages]) {
		try {
			// 4 January 1970 was a Sunday.
			for (let day = 0; day < 7; day++) for (const weekday of ["long", "short"] as const) add(weekday === "long" ? names.weekdays : names.shortWeekdays, plain(new Intl.DateTimeFormat(language, { weekday, timeZone: "UTC" }).format(Date.UTC(1970, 0, 4 + day))), day);
			for (let month = 0; month < 12; month++) for (const form of ["long", "short"] as const) add(form === "long" ? names.months : names.shortMonths, plain(new Intl.DateTimeFormat(language, { month: form, timeZone: "UTC" }).format(Date.UTC(2020, month, 1))), month);
		} catch {
			// A language the browser has no names for.
		}
	}
	for (const [name, day] of [["tues", 2], ["thur", 4], ["thurs", 4]] as const) names.shortWeekdays.set(name, day);
	names.shortMonths.set("sept", 8);
	NAMES.set(key, names);
	return names;
}

const LAST = /^(last|past|previous|letzte[nrs]?|vergangene[nrs]?|vorige[nrs]?|scors[oa]|ultim[oa]|derniere?)$/;
/** Said behind the day: "mardi dernier", "la semana pasada", "martedì scorso". */
const LAST_BEHIND = /^(derniere?|passee?|pasad[oa]|scors[oa]|passat[oa])$/;
const WEEK = /^(week|woche|semaine|semana|settimana)$/, MONTH = /^(month|monats?|mois|mes|mese)$/;
const THIS = /^(this|diese[nrsm]?|cette|cet?|est[ea]|quest[oa])$/;
const LEADS = /^(on|from|in|at|of|the|am|vom|im|von|vor)$/;
/** The same in the reader's own language only: a "den" is a room in English. Without their accents, as `plain` gives them. */
const OWN_LEADS: Record<string, RegExp> = { de: /^(den|dem|der)$/, fr: /^(le|la|en|a|au|du|de)$/, es: /^(el|la|en|a|al|del|de)$/, it: /^(il|la|a|al|di|del|nel|dal)$/ };
/** Short names that are words of their own ("sun cream", "sat", "mon"): a day only after "last". */
const ALONE = new Set(["tue", "tues", "wed", "thu", "thur", "thurs", "fri"]);

type Meant = { days: Array<[Date, Date]>; title: string };

export function readDays(typed: string, now = new Date(), languages: readonly string[] = typeof navigator === "undefined" ? [] : [...(navigator.languages ?? []), languageTag()]): FinderDays | null {
	const words = typed.trim().split(/\s+/).filter(Boolean);
	const said = words.map((word) => plain(word.replace(/^[("„“']+|[)"“”',;:!?]+$/gu, "")));
	const names = namesIn(languages);
	const own = languages.flatMap((one) => OWN_LEADS[one.slice(0, 2).toLowerCase()] ?? []);
	const leads = (word: string | undefined): boolean => word !== undefined && (LEADS.test(word) || own.some((each) => each.test(word)));
	const day = (from: Date, by: number) => new Date(from.getFullYear(), from.getMonth(), from.getDate() + by);
	const today = day(now, 0);
	const one = (at: Date): [Date, Date] => [at, day(at, 1)];
	const sameYear = (at: Date) => at.getFullYear() === today.getFullYear();
	const named = (at: Date, weekday = true) => language() !== "en" ? at.toLocaleDateString(languageTag(), { ...(weekday ? { weekday: "long" } : {}), day: "numeric", month: "long", ...(sameYear(at) ? {} : { year: "numeric" }) }) : `${weekday ? `${at.toLocaleDateString("en-GB", { weekday: "long" })} ` : ""}${at.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(sameYear(at) ? {} : { year: "numeric" }) })}`;
	const single = (at: Date): Meant => ({ days: [one(at)], title: at.getTime() === today.getTime() ? t("Today") : at.getTime() === day(today, -1).getTime() ? t("Yesterday") : named(at) });
	const month = (year: number, at: number): Meant => { const from = new Date(year, at, 1); return { days: [[from, new Date(year, at + 1, 1)]], title: from.toLocaleDateString(dayLocale(), { month: "long", ...(sameYear(from) ? {} : { year: "numeric" }) }) }; };
	const monday = day(today, -((today.getDay() + 6) % 7));
	const latest = (weekday: number, before = 0) => day(today, -(((today.getDay() - weekday + 7) % 7) || (before ? 7 : 0)));
	/** A date without its year is the last one that has come; null for one no calendar has. */
	const dated = (date: number, at: number, year?: number): Meant | null => {
		const whole = year === undefined ? undefined : year < 100 ? 2000 + year : year;
		const on = (inYear: number) => { const made = new Date(inYear, at, date); return made.getMonth() === at && made.getDate() === date ? made : null; };
		if (whole !== undefined) { const made = on(whole); return made && single(made); }
		for (let back = 0; back < 5; back++) { const made = on(today.getFullYear() - back); if (made && made <= today) return single(made); }
		return null;
	};
	const dateIn = (word: string | undefined): number | null => { const date = /^(\d{1,2})(st|nd|rd|th|er|°|º)?$/.exec(word ?? ""); return date && +date[1]! >= 1 && +date[1]! <= 31 ? +date[1]! : null; };
	const yearIn = (word: string | undefined): number | undefined => (/^(19|20)\d\d$/.test(word ?? "") ? +word! : undefined);
	const monthIn = (word: string | undefined) => names.months.get(word ?? "") ?? names.shortMonths.get(word ?? "");
	const weekdayIn = (word: string | undefined) => names.weekdays.get(word ?? "") ?? names.shortWeekdays.get(word ?? "");

	/** The day that begins at a word, with how many words it took. */
	const from = (at: number): { took: number; meant: Meant } | null => {
		const [word, next, after] = [said[at]!, said[at + 1], said[at + 2]];
		const took = (count: number, meant: Meant | null) => (meant ? { took: count, meant } : null);
		if (/^(today|heute|aujourd'?hui|hoy|oggi)$/.test(word)) return took(1, single(today));
		if (/^(yesterday|gestern|hier|ayer|ieri)$/.test(word)) return took(1, single(day(today, -1)));
		if (/^(vorgestern|avant-hier|anteayer|antier|altroieri)$/.test(word)) return took(1, single(day(today, -2)));
		if (word === "day" && next === "before" && after === "yesterday") return took(3, single(day(today, -2)));
		if (/^\d{1,3}$/.test(word) && /^days?$/.test(next ?? "") && after === "ago") return took(3, single(day(today, -Number(word))));
		if (word === "vor" && /^\d{1,3}$/.test(next ?? "") && /^tage?n?$/.test(after ?? "")) return took(3, single(day(today, -Number(next))));
		const behind = LAST_BEHIND.test(next ?? "") && (weekdayIn(word) !== undefined || WEEK.test(word) || MONTH.test(word));
		if (behind || LAST.test(word) || THIS.test(word)) {
			const last = behind || LAST.test(word), of = behind ? word : next, weekday = weekdayIn(of);
			if (WEEK.test(of ?? "")) return took(2, last ? { days: [[day(monday, -7), monday]], title: t("Last week") } : { days: [[monday, day(monday, 7)]], title: t("This week") });
			if (MONTH.test(of ?? "")) return took(2, month(today.getFullYear(), today.getMonth() - (last ? 1 : 0)));
			const ofMonth = last && !behind ? monthIn(next) : undefined;
			if (ofMonth !== undefined) return took(2, month(today.getFullYear() - (ofMonth >= today.getMonth() ? 1 : 0), ofMonth));
			if (weekday === undefined) return null;
			if (!last) return took(2, single(latest(weekday)));
			const near = latest(weekday, 1);
			// On a Wednesday "last Tuesday" is yesterday for some and a week and a day ago for most: both are looked through, that one first: the other has a word of its own.
			if (near < monday) return took(2, single(near));
			const far = day(near, -7);
			return took(2, { days: [one(far), one(near)], title: language() !== "en" ? listOf([named(far), named(near)]) : `${far.toLocaleDateString("en-GB", { weekday: "long" })} ${near.getMonth() === far.getMonth() ? far.getDate() : named(far, false)} and ${named(near, false)}` });
		}
		const weekday = names.weekdays.get(word) ?? (ALONE.has(word) ? names.shortWeekdays.get(word) : undefined);
		if (weekday !== undefined) {
			// "Tuesday 15 December" is that date.
			const between = leads(next) || next === "den" ? 1 : 0, whole = from(at + 1 + between);
			if (whole && /\d/.test(whole.meant.title)) return took(1 + between + whole.took, whole.meant);
			const near = latest(weekday);
			return took(1, { days: Array.from({ length: SAME_DAYS }, (_, back) => one(day(near, -7 * back))), title: EACH[near.getDay()]! });
		}
		const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(word);
		if (iso) return took(1, dated(+iso[3]!, +iso[2]! - 1, +iso[1]!));
		const dots = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2}|\d{4}))?$/.exec(word), slashes = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(word);
		// A price has a point too ("12.50"), and no month 50. A sum like "3.5" typed alone is no day.
		if (dots && +dots[2]! >= 1 && +dots[2]! <= 12 && (dots[3] !== undefined || dots[2]!.length === 2 || /\.$/.test(words[at]!))) return took(1, dated(+dots[1]!, +dots[2]! - 1, dots[3] === undefined ? undefined : +dots[3]));
		if (slashes) {
			const monthFirst = +slashes[2]! > 12 || (+slashes[1]! <= 12 && languages[0] === "en-US");
			const [date, at] = monthFirst ? [+slashes[2]!, +slashes[1]!] : [+slashes[1]!, +slashes[2]!];
			return at >= 1 && at <= 12 ? took(1, dated(date, at - 1, slashes[3] === undefined ? undefined : +slashes[3])) : null;
		}
		const date = dateIn(word);
		if (date !== null) {
			const ofs = /^(of|the|de)$/.test(next ?? "") ? 1 : 0, inMonth = monthIn(said[at + 1 + ofs]);
			if (inMonth === undefined) return null;
			const ofYear = said[at + 2 + ofs] === "de" ? 1 : 0, year = yearIn(said[at + 2 + ofs + ofYear]);
			return took(2 + ofs + (year === undefined ? 0 : ofYear + 1), dated(date, inMonth, year));
		}
		const inMonth = monthIn(word);
		if (inMonth !== undefined) {
			const nextDate = dateIn(next);
			if (nextDate !== null) { const year = yearIn(after); return took(year === undefined ? 2 : 3, dated(nextDate, inMonth, year)); }
			// "March" and "may" are words too: a month alone says so by its length, its year or the word before it.
			const year = yearIn(next);
			if (!names.months.has(word) || (year === undefined && word.length < 6 && !(at > 0 && (/^(in|im|last|from|vom)$/.test(said[at - 1]!) || own.some((each) => each.test(said[at - 1]!)))))) return null;
			return took(year === undefined ? 1 : 2, month(year ?? today.getFullYear() - (inMonth > today.getMonth() ? 1 : 0), inMonth));
		}
		return null;
	};

	// The last day typed: "offer march 3" has it at its end, and so do most.
	for (let at = said.length - 1; at >= 0; at--) {
		let found = from(at), begins = at;
		if (!found) continue;
		// The words before it may belong to it: "last" before "tuesday", "15" before "december".
		for (let back = 1; back <= 4 && at - back >= 0; back++) {
			const wider = from(at - back);
			if (wider && at - back + wider.took >= begins + found.took) { found = wider; begins = at - back; }
		}
		const ends = begins + found.took;
		while (begins > 0 && leads(said[begins - 1])) begins--;
		return {
			rest: [...words.slice(0, begins), ...words.slice(ends)].join(" "),
			title: found.meant.title,
			spans: found.meant.days.map(([start, end]) => [start.getTime(), end.getTime()]),
		};
	}
	return null;
}

/**
 * The row under a day's list, which brings more of every kind the list shows: how many are left, how many it brings,
 * how many of each kind to ask for then, and the place of the first new one. Null where nothing is left to bring.
 * `kinds`: for each, in the list's order, how many are shown and how many more there are.
 */
export function moreOfDays(kinds: ReadonlyArray<{ shown: number; more: number }>, step: number, most: number): { left: number; brings: number; ask: number; firstNew: number } | null {
	const ask = Math.min(most, Math.max(0, ...kinds.map((kind) => kind.shown)) + step);
	const brings = kinds.map((kind) => Math.max(0, Math.min(kind.more, ask - kind.shown)));
	const first = brings.findIndex((count) => count > 0);
	if (first < 0) return null;
	return { left: sum(kinds.map((kind) => kind.more)), brings: sum(brings), ask, firstNew: sum(kinds.slice(0, first + 1).map((kind) => kind.shown)) };
}

const sum = (counts: readonly number[]): number => counts.reduce((all, count) => all + count, 0);
