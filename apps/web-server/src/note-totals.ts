/**
 * A total in a note that nobody said and that isn't the sum of what stands beside it: a file held "total 1690", and the note
 * on the same three costs said 1590. The AI that takes the notes adds in its head, though it is told not to, and the wrong
 * number would come back in later answers. Such a total is left out, and the numbers it was made from stay.
 */
import { DIGITS, numberIn } from "./sums-asked.js";

const MONEY = String.raw`(?:CHF|EUR|USD|GBP|Fr\.|[$€£]|(?:francs?|franken|euros?|dollars?|pounds?|franchi)(?!\p{L}))`;
const AMOUNT = String.raw`(?:${MONEY}\s?)?(${DIGITS})(?![\d\p{L}%]|[.,:/-]\d)(?:\s?${MONEY})?`;
const WORD = String.raw`(?:(?:in|au|en|im|a) )?(?:totale?|sum|altogether|together|insgesamt|gesamt|summe|zusammen|somme|suma|somma)`;
/** ", total 1590", "(1590 in total)", "; together that is CHF 1'590 a month": to the next mark or the end. */
const TOTAL = new RegExp(String.raw`(?:\s*[,;:(–-]\s*|\s+(?=(?:and|und|et|y|e)\s))(?:(?:and|und|et|y|e|makes?|macht|for a|=)\s+)*(?:${WORD}(?!\p{L})(?:\s+(?:that\s+)?(?:is|of|ist|sind|von|de|di|du|es|è|makes?))?\s*:?\s*(?:about\s+)?${AMOUNT}|${AMOUNT}\s+${WORD}(?!\p{L}))[^,.;()\d]{0,30}\)?(?=$|[.;,])`, "iu");
/** "Food 450," stands in a list of amounts; "2 bags", "1 kg" and "25 francs a night" are counted or multiplied, so they are no part of a plain sum. */
const IN_A_LIST = new RegExp(String.raw`^${AMOUNT}\s*(?:$|[,.;)]|(?:and|und|et|y|e)(?!\p{L}))`, "iu");
const YEAR_OR_DAY = /\d{4}-\d{2}(?:-\d{2})?|\d{1,2}\.\d{1,2}\.(?:\d{2,4})?|(?<!\p{L})(?:in|from|since|until|by|seit|ab|bis|depuis|desde|dal) (?:\p{L}+ )?(?:19|20)\d\d(?!\d)/giu;

/** Every way the number may be read: "1.590" is another one in another country. */
const readings = (written: string): number[] => [true, false].flatMap((english) => numberIn(written, english) ?? []).concat(Number(written.replace(/\D/g, "")));
const amountsIn = (text: string): string[] => [...text.matchAll(new RegExp(AMOUNT, "giu"))].map((found) => found[1]!);

/** More numbers than this in one note give almost any total. */
const AMOUNTS_MAX = 6;
/** Whether some of the numbers give the total: added up, two of them multiplied ("3 nights at 120, breakfast 45"), or the first less the others. */
function comesTo(numbers: readonly number[], total: number): boolean {
	const near = (value: number): boolean => Math.abs(value - total) <= 1;
	const adds = (all: readonly number[], at = 0, sum = 0): boolean => near(sum) || (at < all.length && (adds(all, at + 1, sum + all[at]!) || adds(all, at + 1, sum)));
	return adds(numbers) || near(numbers.reduce((left, each) => left - each)) || numbers.some((one, i) => numbers.some((other, j) => j > i && adds([one * other, ...numbers.filter((_, k) => k !== i && k !== j)])));
}

/** The note without a total that is wrong; the note as it is where the total is right, was said, or can't be judged. `said`: what the note was taken from. */
export function withoutWrongTotal(note: string, said: readonly string[]): string {
	const found = TOTAL.exec(note), written = found?.[1] ?? found?.[2];
	if (!found || !written) return note;
	const rest = `${note.slice(0, found.index)}${note.slice(found.index + found[0].length)}`, beside = amountsIn(rest.replace(YEAR_OR_DAY, " ")).map((each) => numberIn(each, true));
	const listed = rest.replace(YEAR_OR_DAY, " ");
	if (![...listed.matchAll(new RegExp(AMOUNT, "giu"))].every(({ index }) => IN_A_LIST.test(listed.slice(index)))) return note;
	const total = readings(written);
	if (beside.length < 2 || beside.length > AMOUNTS_MAX || beside.includes(undefined) || note.includes("%")) return note;
	if (total.some((each) => comesTo(beside as number[], each))) return note;
	return said.some((text) => amountsIn(text).some((each) => readings(each).some((one) => total.includes(one)))) ? note : rest.trim();
}
