/**
 * The app's own words in the person's language. The code says them in English, where they stand: t("Save"). Their
 * translations are in words/*.json, each under its English text, so a text without one is simply shown in English.
 *
 * English loads nothing. For another language words-load.ts fetches that one alone, before any other file of the page
 * runs, so t() may stand anywhere, also in a list made once as a file loads. On the server t() says English: what an AI
 * is told, what is kept and what is sent stays in one language, and the page says it in the person's.
 *
 * scripts/words.test.mjs fails where a text has no translation, or stands on a moved page without t().
 */
import type { Language } from "../../web-server/src/language-choice";

export type Values = Record<string, string | number>;

let now: Language = "en";
/** The language with its region, for days and numbers: "de-CH". */
let tag = "en-US";
let known: Readonly<Record<string, string>> = {};
let numbers: Intl.NumberFormat | undefined;
let forms: Intl.PluralRules | undefined;

/** Said once, before the page is drawn (words-load.ts). */
export function speak(language: Language, words: Readonly<Record<string, string>>, locale: string): void {
	[now, known, tag] = [language, words, locale];
	numbers = forms = patterns = englishOf = nouns = undefined;
	saidBefore.clear();
	englishFor.clear();
}

export const language = (): Language => now;
export const languageTag = (): string => tag;

/** "Update to {version}" with its values in their places; a number is written as the language writes it. */
function filled(words: string, values?: Values): string {
	if (!values) return words;
	return words.replace(/\{(\w+)\}/g, (place, name: string) => {
		const value = values[name];
		return value === undefined ? place : typeof value === "number" ? (numbers ??= new Intl.NumberFormat(tag)).format(value) : value;
	});
}

/** A text of the app's in the person's language. Keep the sentence whole and name what changes in it: t("Every room calls you {name}.", { name }). */
export const t = (english: string, values?: Values): string => filled(known[english] ?? english, values);

const formFor = (count: number): Intl.LDMLPluralRule => (forms ??= new Intl.PluralRules(tag)).select(count);

/** A text whose English says two things: tAs("Put back", "done") has a translation of its own, "Put back [done]". */
export const tAs = (english: string, meaning: string): string => known[`${english} [${meaning}]`] ?? t(english);

/** A text with a number in it, for one and for several: plural(count, "{n} room|{n} rooms"). The number is {n}. */
export function plural(count: number, english: string, values?: Values): string {
	const [one, several = one] = (known[english] ?? english).split("|") as [string, string?];
	return filled(formFor(count) === "one" ? one : several, { ...values, n: count });
}

/** One text with values in it, to find a sentence that comes with them filled in: "Saved in {name}." finds "Saved in Trip.". */
interface Pattern { holds: string; finds: RegExp; names: readonly string[]; english: string; form: number }
let patterns: readonly Pattern[] | undefined;
/** The other way round, made at the first need. */
let englishOf: Map<string, string> | undefined;
const saidBefore = new Map<string, string>(), englishFor = new Map<string, string>();
/** So many different lines are kept: a page left open for days reads many. */
const KEPT_LINES = 2000;

function patternsNow(): readonly Pattern[] {
	const letters = (words: string): number => words.replace(/[^\p{L}]/gu, "").length;
	return Object.keys(known).filter((english) => english.includes("{")).flatMap((english) => english.split("|").map((words, form): Pattern & { weight: number } => {
		const pieces = words.split(/\{(\w+)\}/), literal = pieces.filter((_, at) => at % 2 === 0), names = pieces.filter((_, at) => at % 2 === 1);
		const holds = literal.reduce((longest, piece) => (letters(piece) > letters(longest) ? piece : longest), "");
		return { holds, names, english, form, weight: letters(literal.join("")), finds: new RegExp(`^${literal.map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([^]+?)")}$`) };
	})).filter(({ weight, holds }) => weight >= 4 && letters(holds) >= 3).sort((one, other) => other.weight - one.weight);
}

const STOPS_INSIDE = /[.!?…]["”]? ["“]?\p{Lu}/u;
export const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** The sentence with these values in it, or null where the app has none of that shape. `long`: a value may hold a whole sentence, as a file's name can. */
function byPattern(english: string, long: boolean): string | null {
	for (const { holds, finds, names, english: key, form } of (patterns ??= patternsNow())) {
		const found = english.includes(holds) ? finds.exec(english) : null;
		if (!found || (!long && found.slice(1).some((value) => STOPS_INSIDE.test(value)))) continue;
		// "a mail" inside a sentence is the app's word; what begins with a capital may be a room's or a person's name.
		const values: Values = Object.fromEntries(names.map((name, at) => [name, /^\p{Ll}/u.test(found[at + 1]!) ? sayLine(found[at + 1]!) : found[at + 1]!]));
		const forms = known[key]!.split("|"), count = Number(String(values.n ?? "").replace(/,/g, "") || NaN);
		if (!Number.isNaN(count)) values.n = count;
		const words = filled(forms.length < 2 ? forms[0]! : forms[Number.isNaN(count) ? form : formFor(count) === "one" ? 0 : 1]!, values);
		return /^\p{Lu}/u.test(english) ? capital(words) : words;
	}
	return null;
}

function sayLine(english: string): string {
	const whole = known[english] ?? byPattern(english, false);
	if (whole !== null) return whole;
	const sentences = english.split(/(?<=[.!?…]["”]?) (?=["“]?\p{Lu})/u);
	const each = sentences.length > 1 ? sentences.map((one) => known[one] ?? byPattern(one, false)) : [];
	// One sentence in English among the others is better than all of them in English.
	if (each.some((one) => one !== null)) return each.map((one, at) => one ?? sentences[at]!).join(" ");
	return byPattern(english, true) ?? english;
}

/**
 * A text that comes ready in English from somewhere else of the app: the server, or a line kept with the chat. Values may
 * be filled in already. Say it where it is shown, so that what is kept and compared stays English. Never for the words of
 * a person, a file or an AI.
 */
export function said(english: string): string {
	if (now === "en" || !english) return english;
	const before = saidBefore.get(english);
	if (before !== undefined) return before;
	if (saidBefore.size >= KEPT_LINES) { saidBefore.clear(); englishFor.clear(); }
	const words = sayLine(english);
	saidBefore.set(english, words);
	if (words !== english) englishFor.set(words, english);
	return words;
}
/** A said line, or a text without values, as it stands in English: for code that knows it by its English. */
export function asItCame(words: string): string {
	if (now === "en" || !words) return words;
	englishOf ??= new Map(Object.entries(known).map(([english, own]) => [own, english]));
	return englishFor.get(words) ?? englishOf.get(words) ?? words;
}

/** The words that German writes with a capital inside a sentence too, as the translations have them. */
let nouns: Set<string> | undefined;
/** Words that began a sentence, inside one: "Sent a mail" after "Tom" and a comma. */
export function small(words: string): string {
	if (now === "de" && (nouns ??= new Set(Object.values(known).flatMap((own) => [...own.matchAll(/(?<=\p{Ll},? )\p{Lu}[\p{L}-]*/gu)].map(([word]) => word)))).has(/^[\p{L}-]*/u.exec(words)![0])) return words;
	return `${words.charAt(0).toLowerCase()}${words.slice(1)}`;
}

const lists = new Map<string, Intl.ListFormat>();
/** Names in a row, as the language puts them: "Mia, Tom and Ada", "Mia, Tom und Ada". */
export function listOf(names: readonly string[], kind: "and" | "or" = "and"): string {
	const key = `${tag} ${kind}`;
	// American English would put a comma before the "and".
	if (!lists.has(key)) lists.set(key, new Intl.ListFormat(now === "en" ? "en-GB" : tag, { type: kind === "and" ? "conjunction" : "disjunction" }));
	return lists.get(key)!.format(names);
}
