// A total the assistant worked out wrong, taken out of a note before it is saved.
//
// The rules keep a sum the assistant did in its head out of memory until the person confirms it (memory-learn-prompt.ts),
// yet one AI kept "totalling 3,000" beside items that make 2,500, and a note is believed later. So code does the sum again.
//
// Taken out only where nothing makes it right: the person never gave the figure, the assistant gave it as a total, and
// neither the note's nor the person's own figures make it, added up, multiplied, or taken a whole number of times. A
// percentage, or a figure given as about right, is left to the rules: code can't tell what was meant.
//
// Where the figures came out of a file and the person gave none, the note's own list is what there is to add up: "Total 28.5"
// behind four figures that make 27.25.

import type { LearnChatItem, LearnOp } from "./memory-learn-prompt.js";
import { sumsOfTables } from "./table-totals.js";
import { datesIn } from "./years-in-notes.js";

const NUMBER = /(?<![\p{L}\d.,'’])\d{1,3}(?:[.,'’ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?(?!\d)|(?<![\p{L}\d])\d+(?:[.,]\d{1,2})?(?!\d)/gu;
const TOTAL = /(?<!\p{L})(?:total\p{L}*|sum|altogether|all in all|together|comes? to|adds? up to|makes?|insgesamt|zusammen|gesamt\p{L}*|summe|macht|en tout|au total|somme|en total|suma|in totale|totale|somma|no total|totaal|samen)(?!\p{L})/iu;
const ABOUT = /(?<!\p{L})(?:about|around|roughly|approximately|nearly|almost|over|under|circa|ca|etwa|ungefähr|rund|knapp|environ|unos|aproximadamente|cerca|ongeveer)\.?\s*(?:[€$£]|CHF|EUR|USD|GBP)?\s*$/iu;

/** A figure's value in cents, so 0.1 + 0.2 is 0.3: "1,200", "1.200", "1'200" and "1 200" are 1200, "12.5" is 12.5. */
function cents(written: string): number {
	const grouped = /^\d{1,3}(?:[.,'’ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?$/u.test(written);
	const decimals = /[.,](\d{1,2})$/.exec(written)?.[1];
	const whole = decimals ? written.slice(0, -decimals.length - 1) : written;
	return Number(grouped ? whole.replace(/\D/g, "") : whole) * 100 + (decimals ? Number(decimals.padEnd(2, "0")) : 0);
}

const figuresIn = (text: string): Array<{ value: number; at: number; written: string }> => [...text.matchAll(NUMBER)].map((found) => ({ value: cents(found[0]), at: found.index, written: found[0] })).filter((figure) => figure.value > 0);

/** Those that may be an amount: "that makes it Tuesday 5 January" adds nothing up. */
const amountsIn = (text: string) => {
	const dates = datesIn(text);
	return figuresIn(text).filter(({ at }) => !dates.some((date) => at >= date.at && at < date.end));
};

/** Whether figures make a total some way a person would: some of them added up, two multiplied, or one, or all of them, taken a whole number of times. */
function makes(figures: readonly number[], total: number): boolean {
	let sums = new Set([0]);
	for (const figure of figures.slice(0, 40)) {
		sums = new Set([...sums, ...[...sums].map((sum) => sum + figure).filter((sum) => sum <= total)]);
		// So many different sums that nearly any total is one: nothing is told from it.
		if (sums.size > 5_000) return true;
	}
	if (sums.has(total)) return true;
	const all = figures.reduce((sum, figure) => sum + figure, 0);
	if ([...figures, all].some((figure) => figure >= 1_000 && total > figure && total % figure === 0)) return true;
	if (figures.some((one, at) => figures.slice(at + 1).some((other) => Math.abs((one * other) / 100 - total) < 1))) return true;
	// "A flight 320, 3 nights at 120, breakfast 15 a day": each figure once, as it is or times one of the counts. And what is left of the largest.
	const largest = Math.max(...figures);
	return madeWithCounts(figures, total) || (largest > total && madeWithCounts(figures.filter((figure) => figure !== largest), largest - total));
}

/** The most a person counts by here: 48 months, 40 guests, 52 weeks. */
const COUNT_MOST = 60_00;
/** Whether some of the figures make a total, each taken once: as it stands, or times a whole number that stands among the others. */
function madeWithCounts(figures: readonly number[], total: number): boolean {
	const counts = [...new Set(figures.filter((figure) => figure % 100 === 0 && figure > 100 && figure <= COUNT_MOST))];
	let sums = new Set([0]);
	for (const [at, figure] of figures.slice(0, 40).entries()) {
		const others = counts.filter((count) => count !== figure || figures.indexOf(count) !== at || figures.lastIndexOf(count) !== at);
		const taken = [figure, ...others.map((count) => (count / 100) * figure)];
		sums = new Set([...sums, ...[...sums].flatMap((sum) => taken.map((each) => sum + each)).filter((sum) => sum <= total)]);
		// With many figures nearly any total can be made so: that says nothing for this one.
		if (sums.size > 150) return false;
	}
	return sums.has(total);
}

// What stands around a figure given as a total, taken with it where its clause must stay.
const LEADS = /(?:,?\s+(?:and|for|with|at|of|a|an|the|in|makes?|making|is|are|total\p{L}*|und|für|mit|von|macht|insgesamt|zusammen|gesamt|CHF|EUR|USD|GBP|Fr\.?)|\s*[€$£])*\s*$/iu;
const TRAILS = /^(?:\s*(?:[€$£]|euros?|francs?|franken|dollars?|pounds?|CHF|EUR|USD|GBP))?(?:\s+(?:in total|total|altogether|all in all|together|insgesamt|zusammen|en tout|au total|en total|in totale|totaal))?/iu;

/** The note without the total: the clause that gives it, or, where that clause says more, the figure and the words that go with it. Null where the note says nothing else. */
function withoutTotal(text: string, { at, written }: { at: number; written: string }): string | null {
	const end = at + written.length;
	// The clause around it: a comma inside a figure ends none.
	const before = Math.max(...[...text.slice(0, at).matchAll(/[;:(]|,\s|\s[–—-]\s|[.!?]\s/g)].map((found) => found.index), -1);
	const after = /[;:()]|,\s|\s[–—-]\s|[.!?](?:\s|$)/.exec(text.slice(end));
	const stop = after ? end + after.index : text.length;
	const clause = text.slice(before + 1, stop);
	let left: string;
	if (before < 0 || text[stop] === ":" || text[stop] === "(" || figuresIn(clause).length > 1) {
		const rest = text.slice(end);
		left = `${text.slice(0, at).replace(LEADS, "")}${rest.slice(TRAILS.exec(rest)?.[0].length ?? 0)}`;
	} else if (text[before] === "(" && text[stop] === ")") left = `${text.slice(0, before)}${text.slice(stop + 1)}`;
	else if (/[.!?]/.test(text[before])) left = `${text.slice(0, before + 1)}${text.slice(stop).replace(/^[.!?]/, "")}`;
	else left = `${text.slice(0, before)}${text.slice(stop)}`;
	left = left.replace(/\s+([.,;:])/g, "$1").replace(/\s{2,}/g, " ").trim();
	return left.split(/\s+/).length >= 3 && figuresIn(left).length > 0 ? left : null;
}

/** The notes a learn wrote from `items`, without totals the assistant got wrong. A note that says nothing beside one is left out. */
export function withoutWrongTotals(ops: readonly LearnOp[], items: readonly LearnChatItem[]): LearnOp[] {
	const said = items.filter((item) => item.who === "person").map((item) => item.text);
	const given = said.flatMap((text) => figuresIn(text).map((figure) => figure.value));
	const totals = new Set<number>();
	for (const item of items) {
		if (item.who !== "assistant") continue;
		for (const sentence of item.text.split(/(?<=[.!?])\s+|\n+/)) {
			if (!TOTAL.test(sentence) || sentence.includes("%")) continue;
			for (const { value, at } of amountsIn(sentence)) if (!ABOUT.test(sentence.slice(0, at))) totals.add(value);
		}
	}
	if (totals.size === 0 || said.some((text) => text.includes("%"))) return [...ops];
	const read = new Set(items.filter((item) => item.who === "read").flatMap((item) => figuresIn(item.text).map((figure) => figure.value)));
	const ofTables = given.length < 2 ? sumsOfTables(items)?.map((sum) => Math.round(sum * 100)) : undefined;
	return ops.flatMap((op): LearnOp[] => {
		if (op.op !== "add" && op.op !== "change") return [op];
		let text = op.text;
		for (const figure of amountsIn(op.text)) {
			if (!totals.has(figure.value) || given.includes(figure.value)) continue;
			if (given.length < 2) {
				if (!ofTables || read.has(figure.value) || ofTables.includes(figure.value) || op.text.includes("%")) continue;
				// Told before the total as a rule: behind it, the same list may stand once more.
				const beside = amountsIn(op.text);
				const listed = [beside.filter((each) => each.at < figure.at), beside.filter((each) => each.at > figure.at)].find((each) => each.length >= 3);
				if (!listed || makes(listed.map((each) => each.value), figure.value)) continue;
			}
			const others = figuresIn(op.text).filter((each) => each.at !== figure.at).map((each) => each.value);
			if (given.length >= 2 && makes([...given, ...others.filter((value) => !given.includes(value))], figure.value)) continue;
			const now = amountsIn(text).find((each) => each.value === figure.value);
			const left = now ? withoutTotal(text, now) : text;
			if (left === null) return [];
			text = left;
		}
		return [text === op.text ? op : { ...op, text }];
	});
}
