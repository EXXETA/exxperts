// Today's value, kept in a note until its change comes.
//
// "Choir is on Thursdays from February", said in December, was noted as "The choir meets on Thursdays, from February 2027":
// true, but the Tuesday it still is stood nowhere any more. The learn is told to keep both (note-taking-rules.ts), and small
// and large AIs alike left the old one out in every third such note. Here code puts it back: "...; until then Tuesdays".
// And once the day has come, it takes the old value out again.

import { WEEKDAY_OF, whensIn } from "./years-in-notes.js";
import { mainLanguage } from "./written-language.js";

const FROM = "from|starting(?:\\s+(?:on|in|from))?|beginning|as\\s+(?:of|from)|ab(?:\\s+dem)?|à\\s+(?:partir|compter)\\s+d[eu]|dès|desde|a\\s+partir\\s+d(?:e|el|o)|a\\s+partire\\s+d(?:a|al|all['’])|da|dal|vanaf";
const WEEKDAY_OR_THE = "(?:\\s+(?:the|le|el|o|il|l['’]|[\\p{L}-]*(?:day|tag|woch|di|domingo|lunes|martes|miércoles|jueves|viernes|sábado|feira|dag),?))?";
/** The word that says from when, right before a date. */
const FROM_BEFORE = new RegExp(`(?:^|[\\s,;(])(${FROM})${WEEKDAY_OR_THE}\\s*$`, "iu");
const SINCE_ANY = new RegExp(`(?<!\\p{L})(?:${FROM}|until|till|bis|jusqu['’]\\p{L}+|hasta|até|fino|tot)\\s`, "iu");
/** Somebody or something moves to another place on a day: "Moving to Birkenstrasse 19 on 1 February". */
const MOVES = /(?<!\p{L})(?:mov(?:es?|ing)|relocat(?:es?|ing)|zieh(?:t|e|en)|zügel[tn]|umzug|(?:dé|em)ménag\p{L}+|muda(?:r|n|rse|mos|nza|nça)?|trasloc\p{L}+|trasferi\p{L}+|verhui\p{L}+)(?!\p{L})/iu;
/** The word before the day of a move. */
const ON_BEFORE = new RegExp(`(?:^|[\\s,;(])(on|am|zum|per|le|el|il|em|no\\s+dia|op)${WEEKDAY_OR_THE}\\s*$`, "iu");
const TO_AFTER = /^\s*(?:-|–|to|until|till|bis|au|jusqu|al|hasta|até|a|ao|fino|tot|t\/m)(?!\p{L})/iu;
const YEAR_ONLY = /(?<![\d.,/-])(20\d{2})(?:-(\d{2}))?(?![\d-]|\.\d)/g;

const THEN: Record<string, string> = { en: "until then", de: "bis dahin", fr: "jusque-là", es: "hasta entonces", pt: "até lá", it: "fino ad allora", nl: "tot dan" };
const ONE_LANGUAGE: ReadonlyArray<readonly [RegExp, string]> = [
	[/^(?:from|starting|beginning|as\s)/i, "en"], [/^ab/i, "de"], [/^(?:à|dès)/i, "fr"], [/^vanaf/i, "nl"], [/^(?:a\s+partire|dal?$)/i, "it"], [/^a\s+partir\s+del/i, "es"], [/^a\s+partir\s+do/i, "pt"],
	[/^on$/i, "en"], [/^(?:am|zum)$/i, "de"], [/^le$/i, "fr"], [/^el$/i, "es"], [/^(?:em|no\s)/i, "pt"], [/^(?:il|per)$/i, "it"], [/^op$/i, "nl"],
];

const THEN_ANY = new RegExp(`(?<!\\p{L})(?:${Object.values(THEN).join("|")})(?!\\p{L})`, "iu");
/** A note's new words with what holds until then behind them, in the language of the note. `from`: the word that says from when. */
function withThen(old: string, text: string, value: string, from = ""): string {
	const language = ONE_LANGUAGE.find(([word]) => word.test(from))?.[1] ?? mainLanguage([`${old} ${text}`]) ?? "es";
	return `${text.trim().replace(/[.;,]$/, "")}; ${THEN[language] ?? THEN.es}${value.trimEnd().replace(/[.;,]$/, "")}${/\.\s*$/.test(text) ? "." : ""}`;
}

const bare = (word: string) => word.toLowerCase().replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, "");
const isValue = (word: string) => /\d/.test(word) || WEEKDAY_OF.has(bare(word).replace(/(?<=day)s$/, ""));
const wordsOf = (text: string) => text.split(/\s+/).filter((word) => bare(word) !== "");

/** Every day or month with a year in a note, with where it stands. */
function datesIn(text: string): Array<{ at: number; end: number; on: string }> {
	return [
		...whensIn(text).flatMap((when) => (when.year ? [{ at: when.at, end: when.end, on: `${when.year}-${String(when.month).padStart(2, "0")}-${String(when.day || 1).padStart(2, "0")}` }] : [])),
		...[...text.matchAll(YEAR_ONLY)].map((match) => ({ at: match.index, end: match.index + match[0].length, on: `${match[1]}-${match[2] ?? "01"}-01` })),
	];
}

/** Where a note says a thing starts on a day after `today`: the part that says so, and its first word. */
function startsLater(text: string, today: string): { at: number; end: number; from: string } | undefined {
	for (const when of datesIn(text)) {
		const before = FROM_BEFORE.exec(text.slice(0, when.at));
		if (before && when.on > today && !TO_AFTER.test(text.slice(when.end))) return { at: before.index, end: when.end, from: before[1]! };
	}
	return undefined;
}

/**
 * The word before its day, where a note tells a move that is still to come and lost the place it is until then: the
 * whole address went, where a new weekday or price leaves the rest of its sentence standing. A day in the old note is
 * one that was put off.
 */
function movesLater(old: string, text: string, today: string): string | undefined {
	if (whensIn(old).length > 0 || datesIn(old).length > 0) return undefined;
	const all = new Set(wordsOf(text).map(bare));
	const place = wordsOf(old).slice(1).filter((word) => /\d|^\P{L}*\p{Lu}/u.test(word));
	if (!place.some((word) => !all.has(bare(word)))) return undefined;
	for (const when of datesIn(text)) {
		const before = ON_BEFORE.exec(text.slice(0, when.at));
		if (before && when.on > today && MOVES.test(text.slice(0, before.index)) && !TO_AFTER.test(text.slice(when.end))) return before[1];
	}
	return undefined;
}

/**
 * The new words of a note with the value the old ones gave, where the change they tell comes only after `today` and
 * nothing else of the note changed: the same words around one other value, or one figure or weekday for another in a
 * sentence built anew. As it was where that isn't plain.
 */
export function withValueUntilThen(old: string, text: string, today: string): string {
	// An old note that tells a change itself may be one whose day was moved.
	if (SINCE_ANY.test(old) || THEN_ANY.test(text)) return text;
	const start = startsLater(text, today);
	if (!start) {
		const on = movesLater(old, text, today);
		return on ? withThen(old, text, `: ${old}`, on) : text;
	}
	const was = wordsOf(old);
	const is = wordsOf(`${text.slice(0, start.at)} ${text.slice(start.end)}`);
	const least = Math.min(was.length, is.length);
	let head = 0;
	while (head < least && bare(was[head]!) === bare(is[head]!)) head++;
	let tail = 0;
	while (tail < least - head && bare(was[was.length - 1 - tail]!) === bare(is[is.length - 1 - tail]!)) tail++;
	const gone = was.slice(head, was.length - tail);
	const came = is.slice(head, is.length - tail);
	const all = new Set(wordsOf(text).map(bare));
	if (gone.every((word) => all.has(bare(word)))) return text;
	// Two values where there was one: the note tells today's already, perhaps put right.
	if (head === 0 || came.length === 0 || gone.length > 6 || came.length > gone.length + 1) {
		const same = was.filter((word) => all.has(bare(word))).length;
		const lost = was.filter((word) => isValue(word) && !all.has(bare(word)));
		const isNew = is.filter((word) => isValue(word) && !was.some((each) => bare(each) === bare(word)));
		return same * 2 >= was.length && lost.length === 1 && isNew.length === 1 ? withThen(old, text, `: ${old}`, start.from) : text;
	}
	// A figure takes its unit or currency along: "60 percent", "CHF 1'480".
	if (gone.length === 1 && /^\D?\d/.test(gone[0]!)) {
		const before = was[head - 1];
		const after = was[was.length - tail];
		if (before && /^(?:[A-Z]{3}|Fr\.|[€$£])$/.test(before)) gone.unshift(before);
		else if (after && !/[,;:.]$/.test(gone[0]!)) gone.push(after);
	}
	return withThen(old, text, ` ${gone.join(" ")}`, start.from);
}

/** What stands before the next value: a comma, or words such as "and goes up to". "Children" in "12 francs, children 6" is neither. */
const LEADS_ON = "(?:and|then|but|goes|going|up|down|to|rises?|rising|und|dann|steigt|auf|et|puis|passe|à|y|luego|sube|a|e|poi|sale|depois|en|daarna)\\s+";
const SPLIT_VALUE = new RegExp(`^(.*?)(?:\\s*[,;(]\\s*(?:${LEADS_ON})*|\\s+(?:${LEADS_ON})+)([^\\s\\d]{0,4}\\s?\\d[\\d.,'’]*|\\p{L}+)((?:\\s+\\p{L}+){0,3})\\s*,?\\s*$`, "iu");
const FIGURE = /(?<![\p{L}\d.,:/'’-])\d[\d.,'’]*(?<![.,])(?![\p{L}\d:/-])/gu;

/**
 * A note whose change has come, saying only what holds since. "Rent is 1,920 a month, 1,985 from November 2026" was right
 * in October; in December a room read the first figure out of it as today's. "…; until then 260 francs" goes the same
 * way. With the day it holds since; null where that is still to come, or the note isn't plainly one value and the next.
 */
export function withTheDayCome(text: string, today: string): { text: string; since: string } | null {
	const starts = datesIn(text).flatMap((when) => {
		const before = FROM_BEFORE.exec(text.slice(0, when.at));
		return before && !TO_AFTER.test(text.slice(when.end)) ? [{ ...when, at: before.index }] : [];
	});
	const then = THEN_ANY.exec(text);
	if (then) {
		const head = text.slice(0, then.index).replace(/[\s,;:(–-]+$/u, "");
		const moved = datesIn(head).filter((when) => ON_BEFORE.test(head.slice(0, when.at)) && MOVES.test(head.slice(0, when.at)));
		const days = [...starts.filter((when) => when.end <= head.length), ...moved];
		const since = days.map((when) => when.on).sort().at(-1);
		return since && since <= today ? { text: `${head}${/\.\s*$/.test(text) ? "." : ""}`, since } : null;
	}
	const last = starts.at(-1);
	if (!last || last.on > today || !/^\s*\.?\s*$/.test(text.slice(last.end))) return null;
	const parts = SPLIT_VALUE.exec(text.slice(0, last.at));
	if (!parts) return null;
	const [, was, value, unit] = parts as unknown as [string, string, string, string];
	// An earlier start of the old value goes with it.
	const first = starts.length === 2 && starts[0]!.end <= was.length ? starts[0]! : undefined;
	if (starts.length > (first ? 2 : 1)) return null;
	const old = first ? `${was.slice(0, first.at)}${was.slice(first.end)}` : was;
	const words = new Set(wordsOf(old).map(bare));
	if (wordsOf(unit).some((word) => !words.has(bare(word))) || datesIn(old).length > 0 || SINCE_ANY.test(old)) return null;
	const from = text.slice(last.at).trimStart();
	const figure = value.match(FIGURE)?.[0];
	if (figure) {
		const figures = [...old.matchAll(FIGURE)];
		return figures.length === 1 ? { text: `${old.slice(0, figures[0]!.index)}${figure}${old.slice(figures[0]!.index + figures[0]![0].length)} ${from}`, since: last.on } : null;
	}
	const days = wordsOf(old).filter((word) => WEEKDAY_OF.has(bare(word).replace(/(?<=day)s$/, "")));
	return isValue(value) && days.length === 1 ? { text: `${old.replace(bareAsWritten(days[0]!), value)} ${from}`, since: last.on } : null;
}
const bareAsWritten = (word: string) => word.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, "");
