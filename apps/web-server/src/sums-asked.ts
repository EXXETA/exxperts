/**
 * Reads a sum written with figures and works it out, for what checks an equation in an answer (sums-answered.ts) and the
 * totals in a note (note-totals.ts). Rather nothing than a guess: a number that could be read two ways, such as "2.340"
 * outside English, is no number here, and what stands beside a sum and changes it, as in "2 + 3²" or "15% of 2 million",
 * makes it no whole one.
 */
const MONEY = String.raw`(?:CHF|EUR|USD|GBP|Fr\.|[$€£])`;
/** Between the thousands of "1 200", as French and German write them: a blank, or one that keeps a line together. */
const BLANK = "[ \\u00a0\\u202f]";
export const DIGITS = String.raw`(?:\d{1,3}(?:(?:[',’.]|${BLANK})\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)?)`;
const PERCENT = String.raw`\s?(?:%|(?:percent|per cent|prozent|pour ?cent|por ciento|per ?cento)(?!\p{L}))`;
/** Not the start of a date, a time, a version, a word or a longer number, and no percentage. */
const NUMBER = String.raw`(?:${MONEY}\s?)?${DIGITS}(?![\p{L}\d]|[.,:/]\d|${BLANK}\d|${PERCENT})(?:\s?(?:${MONEY}|(?:francs?|franken|euros?|dollars?|pounds?|franchi)(?!\p{L})))?`;
const tokens = (more: { times: string; by: string }): Array<[string, RegExp]> => ([
	// "17.5% of", "a 15% tip on", "20% off"
	["%", String.raw`${DIGITS}${PERCENT}\s+(?:\p{L}+\s+)?(?:of|on|von|vom|auf|de|du|di|del|della|sur|su|off)\s+`],
	["number", NUMBER],
	["+", String.raw`\s*\+\s*|\s+(?:plus|più|más)\s+`],
	["-", String.raw`\s+[-–−]\s+|\s+(?:minus|moins|menos|meno)\s+`],
	["×", String.raw`\s*[×*·]\s*|\s+(?:x|times|multiplied by${more.times})\s+`],
	["÷", String.raw`\s*÷\s*|\s+(?:\/|divided by${more.by})\s+`],
	["(", String.raw`\(\s*`],
	[")", String.raw`\s*\)`],
] as Array<[string, string]>).map(([is, words]) => [is, new RegExp(words, "iuy")]);
/** "120 per night" is no multiplication in English, and "120 per 3" is one in Italian. */
const ENGLISH = tokens({ times: "", by: "" }), OTHERS = tokens({ times: "|mal|fois|por|per|multiplié par|multiplicado por|moltiplicato per", by: "|durch|geteilt durch|divisé par|dividido por|dividido entre|entre|diviso|diviso per" });

/** Right behind a sum, what makes its last number another one, or goes on with it: "5 x 3 cm + 2". */
const CHANGES_THE_LAST = /^\s*(?:\^|\*\*|[²³¹⁰⁴-⁹⁻!]|%|(?:k|m|mio|mrd|hundred|thousand|(?:m|b|tr)illions?|dozen|squared|cubed|to the power|hundert|tausend|million(?:en)?|milliarden?|dutzend|hoch|mille|milliards?|douzaines?|au carré|puissance|mil|mill(?:ón|ones)|docenas?|al cuadrado|elevado|mila|milion[ei]|miliard[oi]|al quadrato|alla)(?!\p{L})|\s?\p{L}{1,12}\s*[-–−+×*·÷/]\s*[\d(])/iu;
/** Behind a plus or times that found no number it can read: "10 + 5 * -2". */
const GOES_ON = /^\s*[-–−+(√]*\s*[\d√]/u;
/** Right before a sum, what belongs to its first number or asks for something else of it: "minus 5 + 3", "the average of 4 + 6". */
const CHANGES_THE_FIRST = /(?<!\p{L})(?:minus|moins|menos|meno|(?:average|mean|median|half|third|quarter|double|twice|triple|square|cube|root|log|durchschnitt|mittelwert|hälfte|drittel|viertel|doppelte|dreifache|quadrat|(?:quadrat)?wurzel|moyenne|moitié|tiers|quart|racine|carré|promedio|media|mitad|tercio|cuarto|doble|raíz|cuadrado|metà|terzo|quarto|doppio|triplo|radice|quadrato)(?:\s+\p{L}+){0,2})\s*$/iu;
const CURRENCIES = [/CHF|Fr\.|fran(?:c|k|ch)/iu, /EUR|€/iu, /USD|\$|dollar/iu, /GBP|£|pound/iu];
/** 100 dollars and 50 euros are no 150 of anything. */
const mixesMoney = (text: string): boolean => CURRENCIES.filter((one) => one.test(text)).length > 1;

export type Part = { is: string; value: number; shown: string; written?: string };

/** 2,340, 2'340.50 and 2 340,50 as a number; undefined where it could be another one in the language they write. */
export function numberIn(written: string, english: boolean): number | undefined {
	// English writes no blank there: "100 200" may be two numbers.
	if (english && /\s/.test(written)) return undefined;
	const plain = written.replace(/['’\s]/g, ""), marks = plain.match(/[.,]/g) ?? [];
	if (marks.length === 0) return Number(plain);
	const last = plain.search(/[.,](?=\d*$)/), decimals = plain.length - last - 1, same = marks.every((mark) => mark === marks[0]);
	if (marks.length > 1 && same) return Number(plain.replace(/[.,]/g, ""));
	// One mark with three digits after it: a thousand in one country and a decimal in the next.
	if (marks.length === 1 && decimals === 3 && !/['’\s]/.test(written)) return english ? Number(marks[0] === "," ? plain.replace(",", "") : plain) : undefined;
	return Number(`${plain.slice(0, last).replace(/[.,]/g, "")}.${plain.slice(last + 1)}`);
}

/** Twelve digits are more than any price needs, and end what a computer's own arithmetic leaves behind them. */
export const tidy = (value: number): number => Number(value.toPrecision(12));

const digitsOf = (text: string): string => new RegExp(DIGITS, "u").exec(text)?.[0] ?? "";

/** The longest sum that begins at `from`, and where it ends; null where a number in it can be read two ways. `whole`: nothing beside it changes what it gives. */
export function partsFrom(text: string, from: number, english: boolean): { parts: Part[]; end: number; whole: boolean } | null {
	const parts: Part[] = [];
	let at = from;
	for (let more = true; more; ) {
		more = false;
		for (const [is, pattern] of english ? ENGLISH : OTHERS) {
			pattern.lastIndex = at;
			const found = pattern.exec(text)?.[0];
			if (!found) continue;
			const value = is === "number" || is === "%" ? numberIn(digitsOf(found), english) : 0;
			if (value === undefined) return null;
			parts.push({ is: is === "%" && /off\s+$/i.test(found) ? "% off" : is, value, shown: String(value), written: digitsOf(found) });
			at += found.length;
			more = true;
			break;
		}
	}
	const rest = text.slice(at, at + 40), ended = ["number", ")"].includes(parts.at(-1)?.is ?? "");
	const whole = !(ended ? CHANGES_THE_LAST : GOES_ON).test(rest) && !CHANGES_THE_FIRST.test(text.slice(Math.max(0, from - 40), from)) && !mixesMoney(text.slice(from, at));
	// "5 + 3 - and then?" ends with its last number.
	while (parts.length > 0 && !["number", ")"].includes(parts.at(-1)!.is)) parts.pop();
	return { parts, end: at, whole };
}

/** The value of the parts, times and divided before plus and minus; undefined where they are no whole sum. */
export function valueOf(parts: readonly Part[]): number | undefined {
	let at = 0;
	const one = (): number => {
		const part = parts[at++];
		if (part?.is === "number") return part.value;
		if (part?.is === "%") return (one() * part.value) / 100;
		if (part?.is === "% off") return (one() * (100 - part.value)) / 100;
		if (part?.is !== "(") return Number.NaN;
		const inside = sum();
		return parts[at++]?.is === ")" ? inside : Number.NaN;
	};
	const product = (): number => {
		let value = one();
		while (parts[at]?.is === "×" || parts[at]?.is === "÷") value = parts[at++]!.is === "×" ? value * one() : value / one();
		return value;
	};
	const sum = (): number => {
		let value = product();
		while (parts[at]?.is === "+" || parts[at]?.is === "-") value = parts[at++]!.is === "+" ? value + product() : value - product();
		return value;
	};
	const value = sum();
	return at === parts.length && Number.isFinite(value) ? tidy(value) : undefined;
}

export const shownAs = (parts: readonly Part[]): string => parts.map(({ is, shown }) => (is === "number" ? shown : is === "%" ? `${shown}% of ` : is === "% off" ? `${shown}% off ` : is === "(" || is === ")" ? is : ` ${is} `)).join("");
export const isSum = (parts: readonly Part[]): boolean => parts.some(({ is }) => is.startsWith("%")) || parts.filter(({ is }) => is === "number").length > 1;
