import type { SpokenLanguage } from "./voice-language.js";

/**
 * Numbers as words, before the voice reads them. The speaking model gets short
 * ones right and makes something up for the rest: "4,500" came out as "four
 * hundred", "1.250,80 €" as no number at all. An amount said wrong is worse
 * than one not said, so amounts, dates, times, shares and years are written out
 * here. What is no plain number (a version, a file number, a phone number, "Q3")
 * is left as it stands.
 */
export function sayNumbers(text: string, language: SpokenLanguage): string {
	const speak = SPEAKERS[language], rate = A_RATE.test(text);
	return text
		// "Thanks <3" is a heart.
		.replace(/(?<![-=<>])(?!<3(?!\d|[.,]\d|\s?(?:[€$£%]|(?:CHF|EUR|USD|GBP)\b)))([<>])\s?(?=[-−]?(?:[\d€$£]|(?:CHF|EUR|USD|GBP)\s?\d))/g, (_all, sign: string) => `${THAN[language][sign === "<" ? 0 : 1]} `)
		.replace(/(?<![\p{L}\d.,/-])(\d{1,2})\.(\d{1,2})\.(\d{4})(?![\d.]*\d|\p{L})/gu, (all, day, month, year) => date(speak, +day, +month, +year) ?? all)
		.replace(/(?<![\p{L}\d.,/-])(\d{4})-(\d{2})-(\d{2})(?![\p{L}\d-])/gu, (all, year, month, day) => date(speak, +day, +month, +year) ?? all)
		.replace(/(?<![\p{L}\d.,/-])(\d{1,2})\.(\d{1,2})\.(?!\d)/gu, (all, day, month) => (language === "de" && date(speak, +day, +month)) || all)
		.replace(/(?<![\p{L}\d.,/-])(\d{1,2})\.(?= (?:Jan|Feb|Mär|Apr|Mai|Jun|Jul|Aug|Sep|Okt|Nov|Dez))/gu, (all, day) => (language === "de" && +day >= 1 && +day <= 31 ? germanOrdinal(+day) : all))
		.replace(/(?<![\p{L}\d.,:/-])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])(?: ?(?:Uhr|h)\b)?(?= ?([ap]\.?m)?)/giu, (_all, hour, minute, half) => speak.time(+hour, +minute, half !== undefined))
		.replace(AMOUNT, (all, ...parts) => amount(all, parts.at(-1) as AmountParts, language, (parts.at(-2) as string).slice((parts.at(-3) as number) + all.length, (parts.at(-3) as number) + all.length + 8), rate) ?? all);
}

const THAN: Record<SpokenLanguage, readonly [less: string, more: string]> = { en: ["less than", "more than"], de: ["unter", "über"], fr: ["moins de", "plus de"], es: ["menos de", "más de"] };

type AmountParts = { before?: string; number: string; scale?: string; after?: string; percent?: string };

const CURRENCY = "CHF|EUR|USD|GBP|SFr\\.?|Fr\\.|€|\\$|£";
const CURRENCY_WORDS = "euros?|dollars?|dólar(?:es)?|franken|francs?|francos?|pounds?|pfund|livres?|libras?";
const GAP = "[ \\u00a0\\u202f]?";
const AMOUNT = new RegExp(
	`(?:(?<before>${CURRENCY})${GAP})?(?<![\\p{L}\\d.,:/-]|\\d )(?<number>\\d{1,3}(?:([.,'’\\u00a0\\u202f ])\\d{3})(?:\\3\\d{3})*(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d+)?)(?![\\d:/-]|[.,'’ ]\\d|\\p{L})`
	+ `(?:${GAP}(?<scale>million(?:s|en|es)?|millón|millones|billion|Mio\\.?|Milliarden?|Mrd\\.?|milliards?)(?!\\p{L}))?(?:${GAP}(?<after>${CURRENCY}|${CURRENCY_WORDS})(?!\\p{L}))?(?<percent>${GAP}%)?`,
	"giu",
);

function amount(all: string, parts: AmountParts, language: SpokenLanguage, after: string, rate: boolean): string | null {
	const speak = SPEAKERS[language];
	const number = read(parts.number, language, writtenAbroad(parts, language) && !parts.scale && !rate && !EACH.test(after));
	if (!number) return null;
	const currency = currencyOf(parts.before ?? parts.after);
	const { whole, fraction } = number;
	const plain = !currency && !parts.percent && !parts.scale && !fraction;
	// Short ones the voice reads well by itself, and by the word behind them: "1 Tag", "un an".
	if (plain && whole < 100) return null;
	if (plain && /^\d{4}$/.test(parts.number) && whole >= 1900 && whole < 2100) return speak.year(whole);
	// "Version 2.0" in a language that writes a comma there.
	if (fraction && !currency && !parts.percent && !parts.scale && !parts.number.includes(language === "en" ? "." : ",")) return null;
	if (parts.scale) {
		const [one, many] = SCALES[/^(?:milliard|mrd|billion)/i.test(parts.scale) ? "billion" : "million"][language];
		return `${whole === 1 && !fraction ? one : `${speak.beforeNoun(decimal(speak, whole, fraction))} ${many}`}${currency ? speak.ofMany(currency[language][1]) : ""}`;
	}
	if (currency) {
		const [one, many] = currency[language];
		const said = whole === 1 ? speak.one : speak.beforeNoun(speak.whole(whole));
		// "3.5 €" is a share of one; two digits are cents.
		if (fraction.length === 1) return `${decimal(speak, whole, fraction)} ${many}`;
		const cents = Number(fraction || 0);
		if (whole === 0 && cents) return `${speak.beforeNoun(speak.whole(cents))} ${speak.cents}`;
		return `${said} ${whole === 1 ? one : many}${cents ? ` ${speak.and}${speak.whole(cents)}` : ""}`;
	}
	return `${decimal(speak, whole, fraction)}${parts.percent ? ` ${speak.percent}` : ""}`;
}

/** "€1.259 per litre", "1,259 €/l": such a price has three figures behind its point. */
const EACH = /^\s?(?:\/|per |a |pro |je |par |le |por |el )/i;
/** "1 GBP is 1.195 EUR": what one of a currency costs in another has three figures there too. */
const A_RATE = new RegExp(`(?<![\\p{L}\\d.,])1${GAP}(?:${CURRENCY}|${CURRENCY_WORDS})(?!\\p{L})|(?:${CURRENCY})${GAP}1(?![\\d.,])|exchange rate|(?:wechsel|umrechnungs)kurs|(?:taux|cours) de change|tipo de cambio`, "iu");
/** An amount as another country writes it: "1.250 €" in an English line, "$1,250" in a German one. "€1.789" has its sign where English puts it, so its point is English too. */
const writtenAbroad = ({ before, after }: AmountParts, language: SpokenLanguage): boolean => (language === "en" ? /^(?:€|CHF|EUR|S?Fr\.?|euros?|francs?)$/i.test(after ?? "") : /^(?:\$|£|USD|GBP)$/i.test(before ?? ""));

/** The value as written in that language; `abroad`: "1.250" is no share of one here; null where it can't be told, as a number with a zero in front. */
function read(written: string, language: SpokenLanguage, abroad: boolean): { whole: number; fraction: string } | null {
	const point = language === "en" ? "." : ",";
	const grouped = /^\d{1,3}(?:([.,'’\u00a0\u202f ])\d{3})(?:\1\d{3})*(?:([.,])(\d{1,2}))?$/.exec(written);
	let whole = written;
	let fraction = "";
	// Two kinds of marks, or the same one twice, have only one meaning.
	const sure = grouped && (grouped[2] ? grouped[2] !== grouped[1] : written.split(grouped[1]).length > 2);
	if (grouped && (grouped[1] !== point || sure || (abroad && !written.startsWith("0")))) {
		fraction = grouped[3] ?? "";
		whole = written.slice(0, fraction ? -fraction.length - 1 : undefined).replace(/\D/g, "");
	} else {
		[whole, fraction = ""] = written.split(/[.,]/);
	}
	// English writes no space there: "in room 4 500 people" are two numbers.
	if (grouped?.[1] === " " && language === "en") return null;
	if ((whole.length > 1 && whole.startsWith("0")) || (whole.length > 6 && !grouped) || whole.length > 9) return null;
	return /^\d+$/.test(whole) ? { whole: Number(whole), fraction } : null;
}

function decimal(speak: Speaker, whole: number, fraction: string): string {
	return fraction ? `${speak.whole(whole)} ${speak.point} ${[...fraction].map((digit) => speak.whole(Number(digit))).join(" ")}` : speak.whole(whole);
}

function date(speak: Speaker, day: number, month: number, year?: number): string | null {
	if (day < 1 || day > 31 || month < 1 || month > 12) return null;
	return speak.date(day, speak.months.split(" ")[month - 1], year === undefined ? "" : speak.year(year));
}

type Names = Record<SpokenLanguage, readonly [one: string, many: string]>;
const EURO: Names = { en: ["euro", "euros"], de: ["Euro", "Euro"], fr: ["euro", "euros"], es: ["euro", "euros"] };
const DOLLAR: Names = { en: ["dollar", "dollars"], de: ["Dollar", "Dollar"], fr: ["dollar", "dollars"], es: ["dólar", "dólares"] };
const POUND: Names = { en: ["pound", "pounds"], de: ["Pfund", "Pfund"], fr: ["livre", "livres"], es: ["libra", "libras"] };
const FRANC: Names = { en: ["franc", "francs"], de: ["Franken", "Franken"], fr: ["franc", "francs"], es: ["franco", "francos"] };
const SCALES: Record<"million" | "billion", Names> = {
	million: { en: ["one million", "million"], de: ["eine Million", "Millionen"], fr: ["un million", "millions"], es: ["un millón", "millones"] },
	billion: { en: ["one billion", "billion"], de: ["eine Milliarde", "Milliarden"], fr: ["un milliard", "milliards"], es: ["mil millones", "mil millones"] },
};

function currencyOf(sign: string | undefined): Names | null {
	if (!sign) return null;
	const known = sign.toUpperCase();
	if (/^(?:€|EU)/.test(known)) return EURO;
	if (/^(?:\$|US|D)/.test(known)) return DOLLAR;
	return /^(?:£|GB|PO|PF|LI)/.test(known) ? POUND : FRANC;
}

type Speaker = {
	whole(n: number): string;
	year(n: number): string;
	time(hour: number, minute: number, half: boolean): string;
	date(day: number, month: string, year: string): string;
	/** A whole number right before a noun, where it changes its form. */
	beforeNoun(words: string): string;
	ofMany(noun: string): string;
	one: string;
	and: string;
	point: string;
	percent: string;
	cents: string;
	months: string;
};

const EN = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const EN_TENS = "- - twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function english(n: number): string {
	if (n < 20) return EN[n];
	if (n < 100) return `${EN_TENS[Math.floor(n / 10)]}${n % 10 ? `-${EN[n % 10]}` : ""}`;
	return large(n, english, [[1e6, " million"], [1000, " thousand"], [100, " hundred"]], " ");
}

const DE = "null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn".split(" ");
const DE_TENS = "- - zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig".split(" ");
function german(n: number): string {
	if (n < 20) return DE[n];
	if (n < 100) return `${n % 10 ? `${n % 10 === 1 ? "ein" : DE[n % 10]}und` : ""}${DE_TENS[Math.floor(n / 10)]}`;
	const count = (x: number) => german(x).replace(/eins$/, "ein");
	if (n < 1000) return `${count(Math.floor(n / 100))}hundert${n % 100 ? german(n % 100) : ""}`;
	if (n < 1e6) return `${count(Math.floor(n / 1000))}tausend${n % 1000 ? german(n % 1000) : ""}`;
	const millions = Math.floor(n / 1e6);
	return `${millions === 1 ? "eine Million" : `${count(millions)} Millionen`}${n % 1e6 ? ` ${german(n % 1e6)}` : ""}`;
}
function germanOrdinal(n: number): string {
	const odd: Record<number, string> = { 1: "ersten", 3: "dritten", 7: "siebten", 8: "achten" };
	return odd[n] ?? `${german(n)}${n < 20 ? "ten" : "sten"}`;
}

const FR = "zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf".split(" ");
const FR_TENS = "- - vingt trente quarante cinquante soixante soixante quatre-vingt quatre-vingt".split(" ");
function french(n: number): string {
	if (n < 20) return FR[n];
	if (n < 100) {
		const ten = Math.floor(n / 10);
		const rest = ten === 7 || ten === 9 ? (n % 10) + 10 : n % 10;
		if (rest === 0) return ten === 8 ? "quatre-vingts" : FR_TENS[ten];
		return `${FR_TENS[ten]}${(rest === 1 || rest === 11) && ten < 8 ? " et " : "-"}${FR[rest]}`;
	}
	if (n < 1000) {
		const hundreds = Math.floor(n / 100);
		return `${hundreds > 1 ? `${FR[hundreds]} ` : ""}cent${hundreds > 1 && n % 100 === 0 ? "s" : ""}${n % 100 ? ` ${french(n % 100)}` : ""}`;
	}
	// "Quatre-vingts" and "cents" lose their s before mille.
	if (n < 1e6) return `${n >= 2000 ? `${french(Math.floor(n / 1000)).replace(/(vingt|cent)s$/, "$1")} ` : ""}mille${n % 1000 ? ` ${french(n % 1000)}` : ""}`;
	const millions = Math.floor(n / 1e6);
	return `${french(millions)} million${millions > 1 ? "s" : ""}${n % 1e6 ? ` ${french(n % 1e6)}` : ""}`;
}

const ES = "cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte veintiuno veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve".split(" ");
const ES_TENS = "- - - treinta cuarenta cincuenta sesenta setenta ochenta noventa".split(" ");
const ES_HUNDREDS = "- ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos".split(" ");
/** "Uno" before a noun, and before mil: "veintiún mil". */
const shortUno = (words: string) => words.replace(/veintiuno$/, "veintiún").replace(/\buno$/, "un");
function spanish(n: number): string {
	if (n < 30) return ES[n];
	if (n < 100) return `${ES_TENS[Math.floor(n / 10)]}${n % 10 ? ` y ${ES[n % 10]}` : ""}`;
	if (n === 100) return "cien";
	if (n < 1000) return `${ES_HUNDREDS[Math.floor(n / 100)]}${n % 100 ? ` ${spanish(n % 100)}` : ""}`;
	if (n < 1e6) return `${n >= 2000 ? `${shortUno(spanish(Math.floor(n / 1000)))} ` : ""}mil${n % 1000 ? ` ${spanish(n % 1000)}` : ""}`;
	const millions = Math.floor(n / 1e6);
	return `${millions === 1 ? "un millón" : `${shortUno(spanish(millions))} millones`}${n % 1e6 ? ` ${spanish(n % 1e6)}` : ""}`;
}

function large(n: number, small: (n: number) => string, steps: readonly (readonly [number, string])[], space: string): string {
	const [size, name] = steps.find(([size]) => n >= size)!;
	return `${small(Math.floor(n / size))}${name}${n % size ? `${space}${small(n % size)}` : ""}`;
}

const SPEAKERS: Record<SpokenLanguage, Speaker> = {
	en: {
		whole: english,
		year: (n) => (n >= 2000 && n < 2010 ? english(n) : `${english(Math.floor(n / 100))} ${n % 100 === 0 ? "hundred" : n % 100 < 10 ? `oh ${english(n % 100)}` : english(n % 100)}`),
		time: (hour, minute, half) => `${english(hour)}${minute === 0 ? (half ? "" : hour > 12 ? " hundred" : " o'clock") : minute < 10 ? ` oh ${english(minute)}` : ` ${english(minute)}`}`,
		date: (day, month, year) => `${month} ${englishOrdinal(day)}${year ? `, ${year}` : ""}`,
		beforeNoun: (words) => words, ofMany: (noun) => ` ${noun}`,
		one: "one", and: "", point: "point", percent: "percent", cents: "cents",
		months: "January February March April May June July August September October November December",
	},
	de: {
		whole: german,
		year: (n) => (n < 2000 ? `${german(Math.floor(n / 100))}hundert${n % 100 ? german(n % 100) : ""}` : `zweitausend${n % 1000 ? german(n % 1000) : ""}`),
		time: (hour, minute) => `${hour === 1 ? "ein" : german(hour)} Uhr${minute ? ` ${german(minute)}` : ""}`,
		date: (day, month, year) => `${germanOrdinal(day)} ${month}${year ? ` ${year}` : ""}`,
		beforeNoun: (words) => words.replace(/eins$/, "ein"), ofMany: (noun) => ` ${noun}`,
		one: "ein", and: "", point: "Komma", percent: "Prozent", cents: "Cent",
		months: "Januar Februar März April Mai Juni Juli August September Oktober November Dezember",
	},
	fr: {
		whole: french, year: french,
		time: (hour, minute) => `${hour === 1 ? "une" : hour === 21 ? "vingt et une" : french(hour)} heure${hour > 1 ? "s" : ""}${minute ? ` ${french(minute)}` : ""}`,
		date: (day, month, year) => `${day === 1 ? "premier" : french(day)} ${month}${year ? ` ${year}` : ""}`,
		beforeNoun: (words) => words, ofMany: (noun) => (noun.startsWith("e") ? ` d'${noun}` : ` de ${noun}`),
		one: "un", and: "", point: "virgule", percent: "pour cent", cents: "centimes",
		months: "janvier février mars avril mai juin juillet août septembre octobre novembre décembre",
	},
	es: {
		whole: spanish, year: spanish,
		time: (hour, minute) => `${hour === 1 ? "una" : hour === 21 ? "veintiuna" : spanish(hour)}${minute ? ` y ${spanish(minute)}` : " en punto"}`,
		date: (day, month, year) => `${spanish(day)} de ${month}${year ? ` de ${year}` : ""}`,
		beforeNoun: shortUno, ofMany: (noun) => ` de ${noun}`,
		one: "un", and: "con ", point: "coma", percent: "por ciento", cents: "céntimos",
		months: "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre",
	},
};

function englishOrdinal(n: number): string {
	const odd: Record<number, string> = { 1: "first", 2: "second", 3: "third", 5: "fifth", 8: "eighth", 9: "ninth", 12: "twelfth" };
	if (n > 20 && n % 10) return `${EN_TENS[Math.floor(n / 10)]}-${odd[n % 10] ?? `${EN[n % 10]}th`}`;
	return odd[n] ?? english(n).replace(/y$/, "ie").concat("th");
}
