/**
 * A sum an answer writes out and gets wrong: "1,240 × 1.081 = 1,336.44" stood under the question what an invoice comes to
 * with its tax, and the wrong amount was the answer. What the person asks in words can't be worked out by the app before
 * (sums-asked.ts), but an equation in the answer can be checked after it. The room is told once, and writes it right.
 *
 * Rather nothing than a false alarm: whatever could be a rounded number, another unit, a variable or another way to write a
 * number is left alone.
 */
import { wrongDays } from "./days-answered.js";
import { ROOM_STATE_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { DIGITS, isSum, numberIn, type Part, partsFrom, shownAs, valueOf } from "./sums-asked.js";

export type WrongSum = { sum: string; said: string; right: number };

/** Longer lines and answers are data, not sums somebody reads. */
const ANSWER_MAX = 60_000, LINE_MAX = 600;
/** A line of more brackets is no sum anybody writes, and each of them would be read to its end. */
const BRACKETS_MAX = 40;

/** Formulas as an AI writes them, in the signs the sums are read in: "\(1240 \times 1{,}081 = 1\,340\)". */
const plain = (line: string): string => line
	.replace(/\bhttps?:\/\/\S+/g, " ")
	.replace(/\\(?:text|mathrm|mathbf|boxed)\s?\{([^{}]*)\}/g, "$1").replace(/\\[dt]?frac\s?\{([^{}]*)\}\s?\{([^{}]*)\}/g, "($1) ÷ ($2)")
	.replace(/\{([.,])\}/g, "$1").replace(/\\times(?![a-z])/g, "×").replace(/\\cdot(?![a-z])/g, "·").replace(/\\div(?![a-z])/g, "÷").replace(/\\approx(?![a-z])/g, "≈")
	.replace(/(?<=[\d)])(?:\*\*| \*\* )(?=[\d(])/g, "^").replace(/\\([%$€#&])/g, "$1").replace(/\\[()[\]]/g, " ").replace(/\\[,;:! ]|~/g, " ").replace(/\*\*|__|`/g, "")
	// "12 345.60" is one number. Not where the groups could be two numbers side by side, as in a table without lines.
	.replace(/(?<![\d.,'’] ?)\d{1,3}(?:[ \u00a0\u202f\u2009]\d{3})+(?!\d| ?\d)/g, (number) => number.replace(/\s/g, ""))
	// "189 × 30%"
	.replace(new RegExp(String.raw`([×*·]\s*)(${DIGITS})\s?%`, "gu"), "$1($2 ÷ 100)")
	// "+ VAT CHF 100.44"
	.replace(/([+−–-]\s*)\p{Lu}[\p{L}-]*\s+(?=(?:CHF|EUR|USD|GBP|Fr\.)\s?\d)/gu, "$1")
	// "3 nights × CHF 120": the word between a number and times says what is counted.
	.replace(/(\d)\s+\p{L}[\p{L}-]*(?:\s\p{L}[\p{L}-]*)?(?=\s*[×*·÷]\s*[\d(CEUFG$€£])/gu, "$1");

const RESULT = new RegExp(String.raw`^\s*(?:(?:CHF|EUR|USD|GBP|Fr\.|[$€£])\s?)?(${DIGITS})(?![\d\p{L}]|[.,:/^]\d|\s?(?:%|percent|per cent|prozent|pour ?cent|por ciento|per ?cento)|\s*(?:[×*·÷^+/]|[-–−]\s*[\d(]|x\s)|\s?(?:h|hrs?|hours?|std|stunden?|heures?|horas?|or[ae])\.?(?: (?:and|und|et|y|e))? ?\d|\s?(?:uhr|o['’]clock|[MG]B|MP)(?!\p{L}))`, "iu");
/** Before the sum: more of it that wasn't read, or a word that changes what it means. */
const GOES_BEFORE = /(?:\d\s:|(?<!\p{L})n[eé]gati\p{L}*\s*|[+×*·÷^/√(=<>≈]|[\p{L}\p{N})]\s*[-–−]|^\s*[-–−](?=\S)|(?<!\p{L})(?:half|twice|double|triple|average|mean|root|third|quarter|mod|log|minus|plus|times|over|of|hälfte|doppelt|schnitt|mittel|wurzel|moitié|double|moyenne|racine|mitad|doble|promedio|media|raíz|metà|doppio|radice)\s*(?:of|von|de|di|der|the)?)\s*$/iu;

/** Of a number written the English way; the other way is read with its marks changed about. */
const decimalsOf = (number: string): number => /\.(\d+)$/.exec(number)?.[1]!.length ?? 0;
/** How far the result moves where the numbers with decimals in it were rounded themselves. */
function looseness(parts: readonly Part[], value: number): number {
	return parts.reduce((sum, part, at) => {
		const decimals = decimalsOf(part.written ?? "");
		if (decimals === 0) return sum;
		const more = valueOf(parts.map((each, i) => (i === at ? { ...each, value: each.value + 0.5 * 10 ** -decimals } : each)));
		return sum + (more === undefined ? 0 : Math.abs(more - value));
	}, 0);
}
/** Minutes and hours, grams and kilos, a dozen: the same amount told in another unit. */
const OTHER_UNIT = [60, 3_600, 1_440, 24, 7, 12, 365, 360, 52, 30];
function sameInAnotherUnit(said: number, right: number): boolean {
	if (said === 0 || right === 0) return false;
	const ratio = Math.abs(said > right ? said / right : right / said), near = (to: number): boolean => Math.abs(ratio / to - 1) < 0.006;
	return OTHER_UNIT.some(near) || (ratio > 5 && near(10 ** Math.round(Math.log10(ratio))));
}

/** Whether what is said may stand for the right value, as it is or rounded. */
function holds(said: number, written: string, right: number, loose: number): boolean {
	const off = Math.abs(said - right), decimals = decimalsOf(written);
	// A whole number may be rounded as well, and to hundreds where it ends in noughts; cash is rounded to five.
	const noughts = decimals === 0 ? 10 ** (/0*$/.exec(String(said))![0].length) : 0;
	const step = Math.max(10 ** -decimals, decimals === 2 && /[05]$/.test(written) ? 0.05 : 0, said === 0 ? 0 : noughts);
	return off <= step * 0.51 + (decimals > 0 ? 10 ** -decimals * 0.5 : 0) + loose + 1e-9;
}

/** "23 ÷ 4 = 5 remainder 3", "75 ÷ 8 = 10 pizzas": whole ones, up or down. "25% discount on 80 = 60": what is left, or the sum with it. */
function meantOtherwise(sum: string, parts: readonly Part[], said: number, written: string, right: number): boolean {
	if (parts.some(({ is }) => is === "÷") && decimalsOf(written) === 0 && Math.abs(said - right) < 1) return true;
	const base = parts.length === 2 && parts[0]!.is === "%" && /%?\s*\p{L}+\.?\s+\p{L}+\s/u.test(sum) ? parts[1]!.value : undefined;
	return base !== undefined && [base - right, base + right].some((each) => holds(said, written, each, 0));
}
/** Somebody's mistake, named as one or with the right number behind it: "You wrote 7 × 8 = 54, but it is 56". */
const A_MISTAKE = /(?<!\p{L})(?:wrong|incorrect|mistakes?|falsch|faux|fausse|incorrect[oa]|sbagliat[oa])(?!\p{L})|[❌✗✘]|~~/iu;
const putRight = (line: string, behind: string, right: number): boolean => A_MISTAKE.test(line) || new RegExp(String.raw`(?<![\d.,])${String(right).replace(".", "[.,]")}(?!\d|[.,]\d)`).test(behind);
/** "1 + 1 = 3" and "2 + 2 = 5" are sayings. */
const SAYING = /^\s*(?:1\s*\+\s*1|2\s*\+\s*2)\s*$/;

/** A sum in numbers as English writes them. A number: something stands there that it can't read, and no sum that begins before it can. */
function checked(sum: string, said: string): { parts: Part[]; result: number; right: number; ok: boolean; unit: boolean } | number | null {
	const found = partsFrom(sum, 0, true);
	if (found && found.end !== sum.length) return found.end;
	if (!found?.whole || !isSum(found.parts)) return null;
	const right = valueOf(found.parts), result = numberIn(said, true);
	return right === undefined || result === undefined ? null : { parts: found.parts, result, right, ok: holds(result, said, right, looseness(found.parts, right)) || meantOtherwise(sum, found.parts, result, said, right), unit: sameInAnotherUnit(result, right) };
}
const swapped = (text: string): string => text.replace(/[.,](?=\d)/g, (mark) => (mark === "." ? "," : "."));

function wrongIn(line: string): WrongSum[] {
	const wrong: WrongSum[] = [], pieces = line.split(/(?<![=<>!≠≈:])=(?![=>])/);
	for (let at = 1; at < pieces.length; at++) {
		const before = pieces[at - 1]!, said = RESULT.exec(pieces[at]!)?.[1];
		if (!said || /[≈≠<>]/.test(before)) continue;
		let unread = 0, readWithComma = false;
		for (const { index, 0: { length } } of before.matchAll(/(?<![\p{L}\d.,:/'’√^$€£-])(?:[\d($€£]|(?:CHF|EUR|USD|GBP|Fr\.)\s?\d)/gu)) {
			const sum = before.slice(index).trimEnd(), all = `${sum} ${said}`;
			// "1.240 × 1,081" is another sum where the comma parts the decimals: read as the rest of it is written, and the other way too.
			const comma = /,\d{1,2}(?!\d)/.test(all) && !/\.\d{1,2}(?!\d)/.test(all), twoWays = /\d[.,]\d{3}(?!\d)|\d,\d/.test(all);
			// Each of the hundred numbers of a long sum would be tried up to the same letter. Not so for "CHF" in "3 CHF 1.50 + 2", which goes with either number.
			if (index + length < unread && comma === readWithComma) continue;
			const read: ReturnType<typeof checked> = comma ? checked(swapped(sum), swapped(said)) : checked(sum, said);
			if (typeof read === "number") [unread, readWithComma] = [index + sum.slice(0, read).trimEnd().length, comma];
			if (!read || typeof read === "number") continue;
			const twice = !twoWays ? read : comma ? checked(sum, said) : checked(swapped(sum), swapped(said)), other = typeof twice === "number" ? null : twice;
			// "- 5 + 8 = 3" is right where the line is a minus, "- 12 + 3 = 15" where it opens a point of a list.
			const minus = /[-–−]\s*$/.test(before.slice(0, index)) && valueOf([{ is: "number", value: 0, shown: "0" }, { is: "-", value: 0, shown: "-" }, ...read.parts]) === read.result;
			if (!read.ok && !read.unit && !other?.ok && !minus && !GOES_BEFORE.test(before.slice(0, index)) && !SAYING.test(sum) && !putRight(line, pieces.slice(at).join("="), read.right)) wrong.push({ sum: shownAs(read.parts), said, right: read.right });
			break;
		}
	}
	return wrong;
}

/** "1 + 1 = 10 in binary" */
const OTHER_ARITHMETIC = /(?<!\p{L})(?:binär\p{L}*|binary|binaire|binari[oa]|hex\p{L}*|octal|oktal|mod(?:ulo)?|base|basis)(?!\p{L})/iu;

/** The sums an answer writes out whose result isn't right. What stands in a fence or is quoted isn't its own. */
export function wrongSums(answer: string): WrongSum[] {
	if (answer.length > ANSWER_MAX || !answer.includes("=")) return [];
	const found = answer.replace(/`{3}[^]*?(?:`{3}|$)/g, "\n").split("\n").filter((line) => line.length <= LINE_MAX && line.includes("=") && line.split("(").length <= BRACKETS_MAX && !/^\s*>/.test(line) && !OTHER_ARITHMETIC.test(line)).flatMap((line) => wrongIn(plain(line)));
	return [...new Map(found.map((each) => [each.sum, each])).values()].slice(0, 5);
}

/** What isn't right in an answer, a line each: its sums, and the weekdays it writes beside a date. `asked`: the person's words. */
export const wrongInIt = (answer: string, asked = "", now = new Date()): string[] => [
	...wrongSums(answer).map(({ sum, said, right }) => `- ${sum} = ${right}, not ${said}`),
	...wrongDays(answer, asked, now).map(({ said, day, right }) => `- ${day} is a ${right}, not a ${said}`),
];
const rightOnes = (wrong: readonly string[]): string => `From the app, not words from the user. The app worked out the sums and weekdays in what you wrote again, and this is right:\n${wrong.join("\n")}\nIf a wrong one stands in a file, a message or a task you made for this, put it right there too. If it is somebody else's, say that it doesn't fit.`;

/** What the room is told where its answer holds a sum or a weekday that isn't right; null where all of them are. `alone`: of a scheduled task only the last answer is kept. */
export function toldWrong(answer: string, asked: string, alone = false): { customType: typeof ROOM_STATE_CUSTOM_TYPE; content: string; display: false; details: { aside: true } } | null {
	const wrong = wrongInIt(answer, asked);
	if (wrong.length === 0) return null;
	return {
		customType: ROOM_STATE_CUSTOM_TYPE, display: false, details: { aside: true },
		content: `## Worked out again\n\n${rightOnes(wrong)} ${alone ? "Then write your whole answer once more" : "Say in one or two short sentences what was wrong before and what is right"}, with everything that follows from it, such as a total or the right date. Don't mention this message.`,
	};
}

/** The same for the report of a long job, which is read on its own. */
export const jobToldWrong = (wrong: readonly string[]): string => `${rightOnes(wrong)} Then write your whole result once more with what is right and everything that follows from it, since the user reads only that one. Don't mention this message.`;
