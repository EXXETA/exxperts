import { guessLanguage, type SpokenLanguage } from "./voice-language.js";

/**
 * What was heard, the way a person would have written it. The recogniser spells
 * out every number and every "new line", and splits "today" in two, as old
 * books do. Here "the fourteenth of January at half past nine" becomes "14
 * January at 9:30", and what was a command to the pen becomes its mark.
 *
 * A wrong number does more harm than one in words, so whatever could mean two
 * things stays as it was heard, and so do small counts: "two of us". The other
 * way round, for the voice, is voice-numbers.ts.
 *
 * It is always given all the words so far, never the newest alone: a number may
 * go on in the next breath.
 */
export function asWritten(heard: string, options: {
	/** Dictation: "new line" and "comma" are for the pen. In a conversation they are words. */
	commands?: boolean;
	/** Still being said: the last words may go on, "three thousand" with "four hundred", so they wait. */
	open?: boolean;
} = {}): string {
	const from = options.open ? unfinishedFrom(heard) : heard.length;
	const language = languageOf(heard);
	let text = withNumbers(withWholeWords(heard.slice(0, from), language), language);
	if (options.commands) text = withCommands(text);
	return withLineStarts(text + heard.slice(from));
}

/* ---- Words the recogniser splits ---- */

/** Real ones: "from day to day", "from morning to night", "back to day one". */
const TO_DAY = /(?<!\b(?:day|night|morning|noon|dusk|dawn|evening|week|month|year)[ -])\b(t)o[ -](day|night|morrow)\b(?![ -](?:one|two|three|to[ -]day)\b)/giu;
/** Before these it is "everyone", before a noun it isn't: "every one of them", "any one person". */
const ONE_WORD = /\b(every|some|any) one(?=$|[.,;:!?]| (?:who|else|is|was|has|had|can|could|will|would|should|may|might|must|needs|wants|knows|comes|likes|in|on|at|from|to|with|and|or|but|here|there)\b)/giu;

/** A pause in the middle of a sentence: the recogniser ends it there and begins another, "Could you find me? A hotel". */
const PAUSED = /(?<!\p{L})((?:find|show|give|get|send|bring|buy|order|book|make|write|read|recommend|suggest) (?:me|us)[.?!](?= (?:A|An|The|Some|Any|My|Our|All)(?!\p{L}))|of\.(?= (?:A|An|The|Some|My|Our|All)(?!\p{L}))|(?:the|an|my|our|and|von|und|oder|dem|den|einen|einem)\.) (\p{Lu}\p{L}*)/gu;
/** Behind a pause it writes a title: "the names of The Three Caterers". */
const TITLE_THE = /(?<=\p{Ll} )The(?= (?!Hague)\p{L})/gu;

/** Sounds of thinking, which nobody writes down. "Um" is not among them: it is a German word. */
const HUMS = /([,.;]?) ?(?<![\p{L}'’-])(?:h['’]?m+|uh+m?|erm|äh+m?|euh+)(?![\p{L}'’-])([,.;:!?]*)(?: (\p{L}+))?/giu;

function withoutHums(text: string): string {
	const without = text.replace(HUMS, (_all, before: string, after: string, next: string | undefined, at: number) => {
		if (next === undefined) return at === 0 ? "" : /[.!?]/.exec(after)?.[0] ?? before;
		if (at === 0) return next.charAt(0).toUpperCase() + next.slice(1);
		// "A room, hm, For Friday" was one sentence; behind a full stop another begins.
		return before === "." ? `. ${next}` : `${after ? before : ""} ${SMALL_BEGINNING.test(next) ? next.toLowerCase() : next}`;
	});
	// Nothing but hums: the page knows what to make of them.
	return /\p{L}/u.test(without) ? without : text;
}

/** Only the words made whole, without a figure: what a conversation shows while it is being said (voice-listening.ts). */
export function withWholeWords(text: string, language = languageOf(text)): string {
	const whole = withoutHums(text)
		.replace(TO_DAY, (_all, t: string, rest: string) => `${t}o${rest.toLowerCase()}`)
		.replace(ONE_WORD, "$1one")
		.replace(PAUSED, (_all, before: string, next: string) => `${before.slice(0, -1)} ${SMALL_BEGINNING.test(next) ? next.toLowerCase() : next}`)
		.replace(TITLE_THE, "the")
		.replace(/(?<!\p{L})Procent/gu, "Prozent")
		// A quick "vier" in the middle: an amount must not fall in two.
		.replace(/(?<=\p{L}tausend) wie (?=hundert)/giu, "vier");
	// "Peut- être"; in German a gap belongs there: "Vor- und Nachteile".
	return language === "fr" ? whole.replace(/(\p{L})- (?=\p{L})/gu, "$1-") : whole;
}

/* ---- Numbers in words ---- */

const listed = (words: string, step = 1, first = 0): [string, number][] => words.split(" ").map((word, at) => [word, (at + first) * step] as [string, number]).filter(([word]) => word !== "-");
const SMALL: Record<Exclude<SpokenLanguage, "de">, ReadonlyMap<string, number>> = {
	en: new Map(listed("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen", 1, 1)),
	fr: new Map(listed("deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize", 1, 2)),
	es: new Map(listed("uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve veinte veintiuno veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve", 1, 1)),
};
const TENS: Record<Exclude<SpokenLanguage, "de">, ReadonlyMap<string, number>> = {
	en: new Map(listed("twenty thirty forty fifty sixty seventy eighty ninety", 10, 2)),
	fr: new Map(listed("vingt trente quarante cinquante soixante", 10, 2)),
	es: new Map(listed("treinta cuarenta cincuenta sesenta setenta ochenta noventa", 10, 3)),
};
const SPANISH_HUNDREDS: ReadonlyMap<string, number> = new Map([["cien", 100], ...listed("ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos", 100, 1), ...listed("doscientas trescientas cuatrocientas quinientas seiscientas setecientas ochocientas novecientas", 100, 2)]);

const GERMAN_UNITS = "null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn".split(" ");
/** Up to ninety-nine a German number is one word. */
const GERMAN: ReadonlyMap<string, number> = new Map([
	...listed(GERMAN_UNITS.join(" ")),
	...listed("zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig", 10, 2).flatMap(([ten, value]) => [[ten, value], ...GERMAN_UNITS.slice(1, 10).map((unit, at) => [`${unit === "eins" ? "ein" : unit}und${ten}`, value + at + 1])] as [string, number][]),
]);

const ENGLISH_ORDINALS: ReadonlyMap<string, number> = new Map([...listed("first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth", 1, 1), ["thirtieth", 30]]);
const GERMAN_ORDINALS: ReadonlyMap<string, number> = new Map([...GERMAN].filter(([, value]) => value >= 1 && value <= 31).flatMap(([word, value]) => {
	const odd: Record<number, string> = { 1: "erste", 3: "dritte", 7: "siebte", 8: "achte" };
	const stem = odd[value] ?? `${word}${value < 20 ? "te" : "ste"}`;
	return ["", "n", "r"].map((end) => [stem + end, value] as [string, number]);
}));

/** A number found in the words. */
type Found = {
	/** The words themselves, for when they stay. */
	raw: string;
	value: number;
	/** "A hundred", "tausend": as often a manner of speaking as a count. */
	round?: boolean;
	/** "Two million" keeps its word: the figures in front of it, and the word. */
	scale?: { count: number; word: string };
	/** The place in a row, "fourteenth"; written with a month only. */
	ordinal?: boolean;
	/** "Double five", or "oh": said of a number read digit by digit. */
	digits?: string;
	/** Figures already, such as "12.5". */
	figures?: string;
	/** Small, but beside one in figures: "10 to 15". */
	beside?: boolean;
};

type Word = { text: string; from: number; to: number; /** Only a space or a hyphen before it. */ joined: boolean };
const wordsOf = (text: string): Word[] => {
	let end = 0;
	return Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}]+)?/gu), (match) => {
		const word = { text: match[0].toLowerCase(), from: match.index, to: match.index + match[0].length, joined: end > 0 && /^(?: |-|- )$/.test(text.slice(end, match.index)) };
		end = word.to;
		return word;
	});
};

type Read = { value: number; words: number };
const SCALES: Record<SpokenLanguage, readonly [RegExp, number][]> = {
	en: [[/^thousand$/, 1e3], [/^million$/, 1e6], [/^billion$/, 1e9]],
	de: [[/^millionen?$/, 1e6], [/^milliarden?$/, 1e9]],
	fr: [[/^mille$/, 1e3], [/^millions?$/, 1e6], [/^milliards?$/, 1e9]],
	es: [[/^mil$/, 1e3], [/^(?:millón|millones)$/, 1e6]],
};

/** The words from `at` on, as long as nothing but a space is between them. */
function reader(words: readonly Word[], at: number): (offset: number) => string {
	let last = at;
	while (words[last + 1]?.joined) last++;
	return (offset) => (at + offset <= last ? words[at + offset]?.text ?? "" : "");
}

/** One to ninety-nine. */
function belowHundred(word: (offset: number) => string, at: number, language: Exclude<SpokenLanguage, "de">): Read | null {
	const small = SMALL[language].get(word(at));
	if (language === "fr") {
		// "Quatre-vingt-dix-sept".
		let sum = TENS.fr.get(word(at)) ?? 0;
		let next = at + 1;
		if (small === 4 && /^vingts?$/.test(word(next))) { sum = 80; next++; }
		else if (small === 10 && (SMALL.fr.get(word(next)) ?? 0) >= 7 && SMALL.fr.get(word(next))! <= 9) return { value: 10 + SMALL.fr.get(word(next))!, words: 2 };
		else if (small !== undefined) return { value: small, words: 1 };
		if (!sum) return null;
		const joined = word(next) === "et" ? next + 1 : next;
		if (joined > next && /^une?$/.test(word(joined))) return { value: sum + 1, words: joined + 1 - at };
		const rest = sum === 60 || sum === 80 ? belowTwenty(word, joined) : SMALL.fr.get(word(joined))! < 10 ? { value: SMALL.fr.get(word(joined))!, words: 1 } : null;
		return rest && (joined === next || rest.value === 11) ? { value: sum + rest.value, words: joined + rest.words - at } : { value: sum, words: next - at };
	}
	if (small !== undefined) return { value: small, words: 1 };
	const ten = TENS[language].get(word(at));
	if (!ten) return null;
	const one = at + (language === "es" ? (word(at + 1) === "y" ? 2 : Infinity) : 1);
	const unit = Number.isFinite(one) ? SMALL[language].get(word(one)) : undefined;
	return unit !== undefined && unit < 10 ? { value: ten + unit, words: one + 1 - at } : { value: ten, words: 1 };
}

function belowTwenty(word: (offset: number) => string, at: number): Read | null {
	const first = SMALL.fr.get(word(at));
	if (first === undefined) return null;
	const more = first === 10 ? SMALL.fr.get(word(at + 1)) ?? 0 : 0;
	return more >= 7 && more <= 9 ? { value: 10 + more, words: 2 } : { value: first, words: 1 };
}

/** One to nine hundred ninety-nine, and "fifteen hundred". `between`: "between one hundred and fifty" are two numbers. */
function belowThousand(word: (offset: number) => string, at: number, language: Exclude<SpokenLanguage, "de">, between: boolean): (Read & { round?: boolean }) | null {
	const hundreds = (offset: number) => /^(?:hundred|cents?)$/.test(word(offset));
	const rest = (sum: number, next: number, round: boolean) => {
		const over = language === "en" && word(next) === "and" ? next + 1 : next;
		const more = belowHundred(word, over, language);
		// "One hundred and two hundred" are two.
		if (!more || hundreds(over + more.words) || (between && over > next && word(over + more.words) !== "and")) return { value: sum, words: next - at, round };
		return { value: sum + more.value, words: over + more.words - at };
	};
	if (language === "es") {
		const count = SPANISH_HUNDREDS.get(word(at));
		return count ? rest(count, at + 1, word(at) === "cien") : belowHundred(word, at, language);
	}
	const name = language === "en" ? /^hundred$/ : /^cents?$/;
	if (name.test(word(at + 1)) && /^an?$/.test(word(at)) && language === "en") return rest(100, at + 2, true);
	if (language === "fr" && word(at) === "cent") return rest(100, at + 1, true);
	const count = belowHundred(word, at, language);
	return count && name.test(word(at + count.words)) && (language === "en" ? count.value % 10 : count.value < 10) ? rest(count.value * 100, at + count.words + 1, false) : count;
}

/** The number that begins at this word, over as many as it takes. */
function numberAt(words: readonly Word[], at: number, language: Exclude<SpokenLanguage, "de">): (Omit<Found, "raw"> & { words: number }) | null {
	const word = reader(words, at);
	const before = words[at]?.joined ? words[at - 1].text : "";
	const between = before === "between";
	// "Pour cent", "half a million", "a quarter of a million", "plusieurs mille".
	if (/^(?:pour|half|quarter|many|quelques|plusieurs|unos|varios)$/.test(before) || (before === "por" && word(0) === "ciento")) return null;
	if (before === "of" && /^an?$/.test(word(0)) && /^(?:quarters?|thirds?|half|fraction)$/.test(words[at - 2]?.text ?? "")) return null;
	if (/^(?:zero|zéro|cero)$/.test(word(0))) return { value: 0, words: 1 };
	let total = 0;
	let limit = Infinity;
	let next = 0;
	let round = false;
	let scale: Found["scale"];
	for (;;) {
		const over = next > 0 && language === "en" && word(next) === "and" ? next + 1 : next;
		const one = (language === "en" ? /^an?$/ : /^un$/).test(word(over)) ? { value: 1, words: 1, round: true } : null;
		const group = belowThousand(word, over, language, between) ?? (one && SCALES[language].some(([name]) => name.test(word(over + 1))) ? one : null);
		const [, size] = SCALES[language].find(([name]) => name.test(word(over + (group?.words ?? 0)))) ?? [null, 0];
		// "Mille", "mil" need no count in front of them.
		if (size && size < limit && over === next && (group || (size === 1000 && language !== "en"))) {
			total += (group?.value ?? 1) * size;
			next = over + (group?.words ?? 0) + 1;
			round = limit === Infinity && (!group || group.round === true);
			scale = limit === Infinity && size >= 1e6 ? { count: group!.value, word: words[at + next - 1].text } : undefined;
			limit = size;
			continue;
		}
		if (!group || group === one || size || (over > next && (group.value >= 100 || (between && word(over + group.words) !== "and")))) break;
		total += group.value;
		round = limit === Infinity && group.round === true;
		scale = undefined;
		next = over + group.words;
		break;
	}
	return next > 0 ? { value: total, words: next, ...(round ? { round } : {}), ...(scale ? { scale } : {}) } : null;
}

/** "Dreitausendvierhundertfünfzig" is one word; the recogniser sometimes writes two or three. */
function germanWord(word: string): number | null {
	const apart = (name: string, most: number, below: (part: string) => number | null): number | null => {
		const at = word.indexOf(name);
		const head = word.slice(0, at);
		const rest = word.slice(at + name.length).replace(/^und(?=.)/, "");
		const count = head === "" ? 1 : head === "ein" ? 1 : germanWord(head);
		const more = rest === "" ? 0 : below(rest);
		return count === null || count < 1 || count >= most || more === null ? null : count * (name === "tausend" ? 1000 : 100) + more;
	};
	if (word.includes("tausend")) return apart("tausend", 1000, (rest) => { const more = germanWord(rest); return more !== null && more < 1000 ? more : null; });
	if (word.includes("hundert")) return apart("hundert", 20, (rest) => GERMAN.get(rest) || null);
	return GERMAN.get(word) ?? null;
}

function germanAt(words: readonly Word[], at: number): (Omit<Found, "raw"> & { words: number }) | null {
	const word = reader(words, at);
	const before = words[at]?.joined ? words[at - 1].text : "";
	if (/^(?:paar|mehrere|einige|viele|etliche|wenige|halbe|halben)$/.test(before) || (/(?:einhalb|anderthalb|viertel)$/.test(before) && /^(?:hundert|tausend)$/.test(word(0)))) return null;
	const scaleAt = (offset: number) => SCALES.de.find(([name]) => name.test(word(offset)))?.[1];
	const ordinary = /^einen?$/.test(word(0)) && scaleAt(1);
	if (ordinary) return { value: ordinary, words: 2, round: true };
	let best: Read | null = null;
	let whole = "";
	for (let count = 1; count <= 4 && word(count - 1); count++) {
		const part = word(count - 1);
		// "Hundert und zwanzig", but "neun und zwanzig" may be two.
		if (part === "und" && (!/(?:hundert|tausend)$/.test(whole) || before === "zwischen" || germanWord(word(count))! >= 100)) break;
		whole += part;
		const value = germanWord(whole);
		if (value !== null) best = { value, words: count };
	}
	if (!best) return null;
	const size = scaleAt(best.words);
	if (size && best.value > 0) return { value: best.value * size, words: best.words + 1, scale: { count: best.value, word: words[at + best.words].text.replace(/^m/, "M") } };
	return { ...best, ...(best.words === 1 && /^(?:hundert|tausend)$/.test(word(0)) ? { round: true } : {}) };
}

function ordinalAt(words: readonly Word[], at: number, language: SpokenLanguage): (Omit<Found, "raw"> & { words: number }) | null {
	const word = reader(words, at);
	if (language === "de") {
		const value = GERMAN_ORDINALS.get(word(0));
		return value ? { value, words: 1, ordinal: true } : null;
	}
	if (language !== "en") {
		return (language === "fr" ? /^premier$/ : /^primero$/).test(word(0)) ? { value: 1, words: 1, ordinal: true } : null;
	}
	const ten = TENS.en.get(word(0));
	const unit = ENGLISH_ORDINALS.get(word(ten ? 1 : 0));
	return unit && (!ten || unit < 10) ? { value: (ten ?? 0) + unit, words: ten ? 2 : 1, ordinal: true } : null;
}

/** "Oh seven nine", "double five", and the "ein" of "fünf ein zwei". */
function digitsAt(words: readonly Word[], at: number, language: SpokenLanguage): (Omit<Found, "raw"> & { words: number }) | null {
	const word = reader(words, at);
	if (language === "de") return word(0) === "ein" && GERMAN.get(words[at - 1]?.text)! < 10 && GERMAN.get(words[at + 1]?.text)! < 10 ? { value: 1, words: 1, digits: "1" } : null;
	if (language !== "en") return null;
	const next = SMALL.en.get(word(1)) ?? (word(1) === "zero" ? 0 : undefined);
	if (next === undefined || next > 9) return null;
	if (/^oh?$/.test(word(0))) return { value: 0, words: 1, digits: "0" };
	const times = word(0) === "double" ? 2 : word(0) === "triple" ? 3 : 0;
	return times ? { value: next, words: 2, digits: String(next).repeat(times) } : null;
}

/* ---- Where the numbers stand ---- */

/** A number in the text while its surroundings are looked at: its place in the list of those found, between two letters no keyboard has. */
const N = "\\uE000(\\d+)\\uE001";
const NUMBER = new RegExp(N, "gu");
const AT_NUMBER = new RegExp(`${N}(?:[ -]${N})+`, "gu");

/** From here on numbers are written in figures by themselves; below, "two of us" and "ten minutes" stay words. */
const FIGURES_FROM = 13;

/** The first of two numbers told together: "ten to", "ten or", and "between ten and". */
const FIRST_OF_TWO = (links: string, between: string, and: string) => `(?:${N}( (?:${links}) |(?<=(?<!\\p{L})${between} \\uE000\\d+\\uE001) ${and} ))?`;

type Style = {
	/** Between thousands. */
	group: string;
	point: string;
	percent: string;
	/** Between a number and the one it is told with: "ten to fifteen". */
	links: string;
	between: string;
};
const STYLES: Record<SpokenLanguage, Style> = {
	en: { group: ",", point: ".", percent: "%", links: "to|or", between: "between" },
	de: { group: ".", point: ",", percent: " %", links: "bis|oder", between: "zwischen" },
	fr: { group: " ", point: ",", percent: " %", links: "à|ou", between: "entre" },
	es: { group: ".", point: ",", percent: " %", links: "a|o", between: "entre" },
};
const grouped = (value: number, mark: string) => String(value).replace(/\B(?=(?:\d{3})+$)/g, mark);
const twoDigits = (value: number) => String(value).padStart(2, "0");

function withNumbers(text: string, language: SpokenLanguage): string {
	// A French or Spanish "six" and "once" are English words too; German and English share none.
	return language === "de" || language === "en" ? writeNumbers(writeNumbers(text, "de"), "en") : writeNumbers(text, language);
}

function writeNumbers(text: string, language: SpokenLanguage): string {
	const found: Found[] = [];
	const words = wordsOf(text);
	let marked = "";
	let end = 0;
	const mark = (number: Found) => `\uE000${found.push(number) - 1}\uE001`;
	for (let at = 0; at < words.length;) {
		const cardinal = language === "de" ? germanAt(words, at) : numberAt(words, at, language);
		const ordinal = ordinalAt(words, at, language);
		const read = digitsAt(words, at, language) ?? (ordinal && ordinal.words >= (cardinal?.words ?? 0) ? ordinal : cardinal);
		if (!read) { at++; continue; }
		const { words: count, ...number } = read;
		const to = words[at + count - 1].to;
		marked += text.slice(end, words[at].from) + mark({ raw: text.slice(words[at].from, to), ...number });
		end = to;
		at += count;
	}
	if (found.length === 0) return text;
	const style = STYLES[language];
	const n = (index: string) => found[Number(index)];
	const figures = (number: Found) => number.figures ?? (number.scale ? `${number.scale.count} ${number.scale.word}` : grouped(number.value, style.group));
	const plain = (number: Found) => !number.ordinal && !number.digits;
	marked += text.slice(end);

	// "Two or three hundred" are hundreds both times, and "ten to twenty thousand" may be thousands: no figures could say it.
	marked = marked.replace(new RegExp(`${N}( (?:and|und|et|y|${style.links}) )${N}`, "gu"), (all, a, link, b) => {
		const hundreds = n(a).value < 10 && !n(b).round && n(b).value >= 100 && n(b).value % 100 === 0;
		const thousands = !n(a).scale && !n(b).round && n(b).value % 1000 === 0 && n(a).value < n(b).value / 1000;
		return !n(b).scale && (hundreds || thousands) ? n(a).raw + link + n(b).raw : all;
	});
	marked = writePhones(marked, n, language);
	marked = marked.replace(VERSION, (all) => ([...all.matchAll(NUMBER)].every(([, index]) => plain(n(index)) && n(index).value < 100) ? all.replace(NUMBER, (_, index) => String(n(index).value)).replace(/ point /gi, ".") : all));
	marked = marked.replace(DECIMALS[language], (all, whole, rest: string) => {
		const parts = [...rest.matchAll(NUMBER)].map(([, index]) => n(index));
		const last = parts.at(-1)!;
		const digit = (part: Found) => (part.scale ? part.scale.count : part.value);
		if (!plain(n(whole)) || n(whole).scale || parts.some((part, at) => !plain(part) || digit(part) > (parts.length > 1 ? 9 : 99) || (part.scale && at < parts.length - 1))) return all;
		const fraction = parts.map(digit).join("");
		const number = grouped(n(whole).value, style.group) + style.point + fraction;
		const raw = all.replace(NUMBER, (_, index) => n(index).raw);
		return mark({ raw, value: Number(`${n(whole).value}.${fraction}`), figures: last.scale ? `${number} ${last.scale.word}` : number, ...(last.scale ? { scale: last.scale } : {}) });
	});
	marked = marked.replace(PERCENT[language], (all: string, a, link, b, dot, at: number, text: string) => {
		if (!plain(n(b)) || (a !== undefined && !plain(n(a)))) return all;
		return `${a === undefined ? "" : figures(n(a)) + link}${figures(n(b))}${style.percent}${dot && !/^\s+\p{Ll}/u.test(text.slice(at + all.length)) ? dot : ""}`;
	});
	const context: Context = { n, figures, plain, mark };
	marked = WRITERS[language](marked, context);

	// What is told with a number in figures is one too: "10 to 15 people".
	const inFigures = (number: Found) => plain(number) && (number.beside || !number.round) && (number.beside || number.figures !== undefined || number.scale !== undefined || number.value >= FIGURES_FROM);
	for (const link of [`(?:${style.links})`, `(?<=${style.between} [^ ]+ )(?:and|und|et|y)`]) {
		marked = marked.replace(new RegExp(`${N} ${link} (?=${N})`, "giu"), (all, a, b) => {
			if (plain(n(a)) && plain(n(b)) && inFigures(n(a)) !== inFigures(n(b)) && n(a).value > 1 && n(b).value > 1) n(a).beside = n(b).beside = true;
			return all;
		});
	}
	// Two in a row that none of this explains, "twenty four seven", are not for guessing.
	return marked
		.replace(AT_NUMBER, (all) => all.replace(NUMBER, (_, index) => n(index).raw))
		.replace(NUMBER, (_, index) => (inFigures(n(index)) ? figures(n(index)) : n(index).raw));
}

const decimals = (point: string) => new RegExp(`(?<!\\uE001 (?:${point}) )${N} (?:${point}) (${N.replace("(", "(?:")}(?: ${N.replace("(", "(?:")})*)(?! (?:${point}) \\uE000)`, "giu");
const DECIMALS: Record<SpokenLanguage, RegExp> = { en: decimals("point"), de: decimals("Komma|Comma"), fr: decimals("virgule"), es: decimals("coma") };
/** "One point two point three". */
const VERSION = new RegExp(`${N}(?: point ${N}){2,}`, "giu");
/** The recogniser writes "per cent." with a full stop, also in the middle of a sentence. */
const percents = (word: string, links: string, between: string, and: string) => new RegExp(`${FIRST_OF_TWO(links, between, and)}${N} (?:${word})(?!\\p{L})(\\.)?`, "giu");
const PERCENT: Record<SpokenLanguage, RegExp> = { en: percents("per ?cent", "to|or", "between", "and"), de: percents("Prozent", "bis|oder", "zwischen", "und"), fr: percents("pour cent", "à|ou", "entre", "et"), es: percents("por ciento", "a|o", "entre", "y") };

/* ---- Telephone numbers and codes ---- */

/** Read digit by digit, or in pairs behind a zero in front. */
const PHONE = new RegExp(`(?:(plus) )?${N}(?:,?[ -]${N})+(?:\\. ${N}(?:,?[ -]${N})+)*`, "giu");
const CODE_BEFORE = /(?:pin|code|number|extension|account|nummer|konto|kontonummer|numéro|número|código)(?:,|:)?(?: \p{L}+)?[ :,]*$/iu;

function writePhones(marked: string, n: (index: string) => Found, language: SpokenLanguage): string {
	return marked.replace(PHONE, (all: string, plus: string | undefined, ...rest) => {
		const text = rest.at(-1) as string;
		const at = rest.at(-2) as number;
		const parts = [...all.matchAll(NUMBER)].map(([, index], place) => ({ number: n(index), from: 0, place }));
		const digits = parts.map(({ number }) => number.digits ?? (number.ordinal || number.round || number.value > 99 ? "" : String(number.value)));
		if (digits.some((digit) => !digit)) return all;
		// "…three four, two of us": the last one counts something.
		let kept = all;
		if (/, \uE000\d+\uE001$/u.test(all) && /^ \p{L}/u.test(text.slice(at + all.length))) {
			kept = all.slice(0, all.lastIndexOf(","));
			digits.pop();
		}
		const joined = digits.join("");
		const single = digits.every((digit, place) => digit.length === 1 || parts[place].number.digits);
		const counting = [...joined].every((digit, place) => place === 0 || Number(digit) === Number(joined[place - 1]) + 1);
		const told = CODE_BEFORE.test(text.slice(0, at));
		const leading = plus !== undefined || joined.startsWith("0");
		const enough = leading ? joined.length >= 3 && digits.length >= 3 : single && !kept.includes(". ") && joined.length >= (told ? 4 : 5);
		if (!enough || (counting && !told)) return all;
		return phone(joined, plus !== undefined, language) + all.slice(kept.length);
	});
}

function phone(digits: string, plus: boolean, language: SpokenLanguage): string {
	const blocks = (sizes: readonly number[], text: string) => { let at = 0; return sizes.map((size) => text.slice(at, at += size)).join(" "); };
	if (plus) {
		const code = /^(?:1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/.exec(digits)?.[0] ?? digits.slice(0, 3);
		const rest = digits.slice(code.length);
		return `+${code} ${rest.length === 9 ? blocks(code === "33" ? [1, 2, 2, 2, 2] : code === "34" ? [3, 3, 3] : [2, 3, 2, 2], rest) : rest}`;
	}
	if (digits.length === 10 && digits.startsWith("0")) return blocks(language === "fr" ? [2, 2, 2, 2, 2] : [3, 3, 2, 2], digits);
	return digits.length === 9 && language === "es" ? blocks([3, 3, 3], digits) : digits;
}

/* ---- Money, dates and times ---- */

type Context = { n(index: string): Found; figures(number: Found): string; plain(number: Found): boolean; mark(number: Found): string };
const raised = (word: string) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
const isHour = (number: Found, most = 12) => !number.ordinal && !number.digits && !number.figures && number.value >= 1 && number.value <= most;
const isDay = (number: Found) => !number.digits && !number.figures && number.value >= 1 && number.value <= 31;
const hourBefore = (hour: number) => (hour === 1 ? 12 : hour - 1);

/** A year as it is said: "nineteen ninety nine", "twenty twenty six", "two thousand and nineteen". `sure`: the words before it speak of one. */
function yearOf(a: Found, b: Found | undefined, sure: boolean): number | null {
	if (a.ordinal || a.figures || a.digits) return null;
	if (!b) return a.value >= 1900 && a.value < 2100 && (sure || a.value !== 2000) ? a.value : null;
	if (a.value < 17 || a.value > 20 || b.ordinal || b.digits || b.figures || b.value < 10 || b.value > 99) return null;
	// "Twenty thirty" may be an hour, or twenty to thirty.
	return sure || a.value < 20 || (b.value > 20 && b.value % 10 > 0) ? a.value * 100 + b.value : null;
}

const EN_MONTHS = "January|February|March|April|May|June|July|August|September|October|November|December";
const EN_DAYS = "Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|today|tomorrow|tonight|morning|afternoon|evening";
/** What follows a time of day or an amount: no noun, which the last number might count: "at ten fifteen people". */
const EN_AFTER = `(?=$|[.,;:!?)\\n]| (?:on|in|and|or|for|with|at|by|to|until|till|from|so|but|because|if|when|while|we|I|you|they|he|she|it|the|this|that|these|next|every|each|per|please|sharp|then|not|is|was|as|before|after|a\\.?m|p\\.?m|A[NM]|${EN_DAYS})(?!\\p{L}))`;
const EN_CENTS = new RegExp(`${FIRST_OF_TWO("to|or", "between", "and")}${N} (euro|dollar)s?(?!\\p{L})(?:(?: and)? ${N} cents?(?!\\p{L})| ${N}${EN_AFTER})?`, "giu");
const EN_YEAR = `(?:,? ${N}(?: ${N})?)?`;
const EN_DAY_FIRST = new RegExp(`(?:\\bthe )?${N} of (${EN_MONTHS})(?!\\p{L})${EN_YEAR}`, "giu");
const EN_DAY_TO_DAY = new RegExp(`(?:\\bthe )?${N} (to|until|till|and|or) (?:the )?(?=${N} of (?:${EN_MONTHS})(?!\\p{L}))`, "giu");
const EN_MONTH_FIRST = new RegExp(`(?<=(\\p{L}+,? )?)(?<!\\p{L})(${EN_MONTHS}) (?:the )?${N}${EN_YEAR}`, "giu");
const EN_YEAR_ALONE = new RegExp(`(?<=(?:^|[^\\p{L}])(\\p{L}+) |)${N}(?: ${N})?`, "giu");
const EN_PAST = new RegExp(`\\b(half|(?:a )?quarter) (past|to) ${N}`, "giu");
const EN_MINUTES_PAST = new RegExp(`${N} (?:minutes )?past ${N}`, "giu");
const EN_MINUTES_TO = new RegExp(`(?<=\\b(?:at|until|till|it is|it['’]s) )${N} to ${N}${EN_AFTER}`, "giu");
const EN_HALF = new RegExp(`(?<=\\bat )half ${N}`, "giu");
const EN_CLOCK = new RegExp(`${N}(?: ${N}(?: ${N})?)?( o['’]clock| ?[ap]\\.? ?m\\b(?! I\\b))`, "giu");
const EN_TIME = new RegExp(`(?<=\\b(at|by|until|till|from|between|before|after|around|about|since|${EN_DAYS}),? )${N} ${N}(?: ${N})?${EN_AFTER}`, "giu");
const EN_NEXT_TIME = new RegExp(`(?<=\\d:\\d\\d(?: ?[ap]\\.?m\\.?)? (?:to|until|till|and|or) )(?:at )?${N}(?: ${N})?${EN_AFTER}`, "giu");
/** The hour and its minutes, which may be "oh five" or "thirty eight". */
function minutesOf(b: Found, c?: Found): number | null {
	if (b.digits === "0") return c && !c.digits && c.value < 10 ? c.value : null;
	return !c && !b.ordinal && !b.figures && !b.digits && b.value >= 10 && b.value < 60 ? b.value : null;
}

function english(text: string, { n, figures, plain, mark }: Context): string {
	const clock = (hour: number, minute: number) => `${hour}:${twoDigits(minute)}`;
	const year = (a?: string, b?: string, sure = true) => (a === undefined ? null : yearOf(n(a), b === undefined ? undefined : n(b), sure));
	/** The year behind a date; one that is none stays where it was. */
	const dated = (all: string, date: string, comma: string, a?: string, b?: string) => {
		const said = year(a, b);
		return said ? `${date}${comma} ${said}` : a === undefined ? date : date + all.slice(all.search(new RegExp(`,? \\uE000${a}\\uE001`, "u")));
	};
	return text
		.replace(EN_CENTS, (all, from, link, amount, unit: string, cents, more) => {
			const sign = /^e/i.test(unit) ? "€" : "$";
			const number = n(amount);
			const small = n(cents ?? more ?? amount);
			if (!plain(number) || (from !== undefined && !plain(n(from)))) return all;
			const money = (of: Found) => sign + (of.figures && !of.scale && number.scale === undefined && /\.\d$/.test(of.figures) ? `${of.figures}0` : figures(of));
			const start = from === undefined ? "" : money(n(from)) + link;
			if (cents === undefined && more === undefined) return start + money(number);
			const counts = plain(small) && !small.figures && !number.figures && !number.scale && small.value < 100 && (cents !== undefined || small.value >= 10);
			return counts ? `${start}${money(number)}.${twoDigits(small.value)}` : start + money(number) + all.slice(all.lastIndexOf(cents === undefined ? " \uE000" : " and \uE000"));
		})
		.replace(EN_DAY_TO_DAY, (all, first, link, second) => (n(first).ordinal && n(second).ordinal && isDay(n(first)) ? `${n(first).value} ${link} ` : all))
		.replace(EN_DAY_FIRST, (all, day, month, a, b) => (isDay(n(day)) && n(day).ordinal ? dated(all, `${n(day).value} ${raised(month)}`, "", a, b) : all))
		.replace(EN_MONTH_FIRST, (all, before: string | undefined, month: string, day, a, b) => {
			const number = n(day);
			// "You may first want to", "a march second to none".
			const common = /^(?:may|march)$/i.test(month) && !/^(?:on|by|until|till|from|before|after|since|for|and|or)\b/i.test(before ?? "") && !year(a, b);
			if (!common && isDay(number) && (number.ordinal || (number.value >= FIGURES_FROM && yearOf(number, a === undefined ? undefined : n(a), true) === null))) return dated(all, `${raised(month)} ${number.value}`, ",", a, b);
			const said = !common && b === undefined && year(day, a);
			return said ? `${raised(month)} ${said}` : all;
		})
		.replace(EN_PAST, (all, part: string, way: string, hour) => {
			const { value } = n(hour);
			if (!isHour(n(hour))) return all;
			if (/half/i.test(part)) return /past/i.test(way) ? clock(value, 30) : all;
			return /past/i.test(way) ? clock(value, 15) : clock(hourBefore(value), 45);
		})
		.replace(EN_MINUTES_PAST, (all, minute, hour) => (isHour(n(hour)) && isHour(n(minute), 29) ? clock(n(hour).value, n(minute).value) : all))
		.replace(EN_MINUTES_TO, (all, minute, hour) => (isHour(n(hour)) && [5, 10, 20, 25].includes(n(minute).value) ? clock(hourBefore(n(hour).value), 60 - n(minute).value) : all))
		.replace(EN_HALF, (all, hour) => (isHour(n(hour)) ? clock(n(hour).value, 30) : all))
		.replace(EN_CLOCK, (all, hour, b, c, half: string) => {
			const minute = b === undefined ? 0 : minutesOf(n(b), c === undefined ? undefined : n(c));
			if (!isHour(n(hour)) || minute === null) return all;
			return `${b === undefined ? n(hour).value : clock(n(hour).value, minute)}${half}`;
		})
		.replace(EN_TIME, (all, before: string, hour, b, c) => {
			const minute = minutesOf(n(b), c === undefined ? undefined : n(c));
			// "Since nineteen fifty" is a year, "at nineteen fifty" ten to eight.
			const mayBeYear = n(hour).value >= 17 && !new RegExp(`^(?:at|${EN_DAYS})$`, "i").test(before);
			return isHour(n(hour), 23) && minute !== null && !mayBeYear ? clock(n(hour).value, minute) : all;
		})
		.replace(EN_NEXT_TIME, (all, hour, b) => {
			const minute = b === undefined ? 0 : minutesOf(n(b));
			return isHour(n(hour), 23) && minute !== null ? `${all.startsWith("at") ? "at " : ""}${b === undefined ? n(hour).value : clock(n(hour).value, minute)}` : all;
		})
		.replace(EN_YEAR_ALONE, (all, before: string | undefined, a, b) => {
			const said = year(a, b, new RegExp(`^(?:in|since|until|till|by|of|from|before|after|during|year|spring|summer|autumn|fall|winter|${EN_MONTHS})$`, "i").test(before ?? ""));
			return said ? mark({ raw: all.replace(NUMBER, (_, index) => n(index).raw), value: said, figures: String(said) }) : all;
		})
		.replace(new RegExp(`(?<!\\p{L})Q ${N}`, "gu"), (all, quarter) => (n(quarter).value <= 4 && plain(n(quarter)) ? `Q${n(quarter).value}` : all));
}

const DE_MONTHS = "Januar|Jänner|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember";
const DE_DAYS = "heute|morgen|übermorgen|früh|Mittag|Nachmittag|Abend|Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag";
/** A noun has its capital, so the last number may count it: "um acht Uhr zwanzig Leute". */
const DE_AFTER = "(?![ -]\\p{Lu}| ?\\uE000)";
const DE_CLOCK_BEFORE = `(?<=(?<!\\p{L})(?:um|gegen|ab|bis|vor|nach|von|seit|ist|zwischen|und|oder|circa|etwa|erst|schon|${DE_DAYS}) )`;
const DE_DATE = new RegExp(`(?<=(\\p{L}+) |)${N} (${DE_MONTHS})(?![\\p{L}-])(?: ${N}(?: ${N})?)?`, "giu");
const DE_DAY_TO_DAY = new RegExp(`${N}(?= (?:bis|bis zum|und|oder) ${N} (?:${DE_MONTHS})(?![\\p{L}-]))`, "gu");
const DE_MONEY = new RegExp(`${FIRST_OF_TWO("bis|oder", "[Zz]wischen", "und")}(?:${N}|(?<!\\p{L})([Ee]in(?:en)?)) (Euro|Franken|Dollar)(?!\\p{L}|-)(?: ${N}${DE_AFTER})?`, "gu");
const DE_HALF = new RegExp(`${DE_CLOCK_BEFORE}(?:${N} (vor|nach) )?halb ${N}(?: Uhr)?`, "giu");
const DE_QUARTER = new RegExp(`(?<!\\p{L})Viertel (vor|nach) ${N}(?: Uhr)?`, "giu");
const DE_THREE_QUARTERS = new RegExp(`(?<=(?<!\\p{L})(?:um|gegen|ab|bis) )(?:dreiviertel|drei Viertel) ${N}(?: Uhr)?`, "giu");
const DE_MINUTES = new RegExp(`(?<=(?<!\\p{L})(?:[Uu]m|[Bb]is|[Gg]egen|[Aa]b|[Ee]s ist) )${N} (?:Minuten )?(vor|nach) ${N}(?: Uhr)?${DE_AFTER}`, "gu");
const DE_CLOCK = new RegExp(`(?:${N}|(?<!\\p{L})([Ee]in)) Uhr(?!\\p{L})(?: ${N}${DE_AFTER})?`, "gu");
const DE_YEAR = new RegExp(`(?<=(?:^|[^\\p{L}])(\\p{L}+) |)${N}(?: ${N})?`, "giu");

function german(text: string, { n, figures, plain, mark }: Context): string {
	const clock = (hour: number, minute: number) => `${hour}:${twoDigits(minute)} Uhr`;
	return text
		.replace(DE_MONEY, (all, from, link, amount, one, unit: string, more) => {
			const number = amount === undefined ? undefined : n(amount);
			const rest = more === undefined ? undefined : n(more);
			if ((number && !plain(number)) || (from !== undefined && !plain(n(from)))) return all;
			const cents = rest && plain(rest) && !rest.figures && !number?.figures && !number?.scale && rest.value >= 1 && rest.value < 100 ? twoDigits(rest.value) : null;
			// "Ein Euro" is as good in words.
			if (!number && !cents) return all;
			const franc = unit === "Franken";
			const point = franc ? "." : ",";
			const money = (of: Found | undefined, small: string | null) => {
				if (!of) return `1${point}${small}`;
				if (of.scale) return figures(of);
				if (of.figures) return (/,\d$/.test(of.figures) ? `${of.figures}0` : of.figures).replace(",", point);
				// Whoever counts in francs writes 3'450.50.
				return grouped(of.value, franc ? "'" : ".") + (small ? point + small : "");
			};
			const sign = unit === "Euro" && !number?.scale ? "€" : unit;
			const start = from === undefined ? "" : (number!.scale ? figures(n(from)) : money(n(from), null)) + link;
			return `${start}${money(number, cents)} ${sign}${rest && !cents ? ` ${all.slice(all.lastIndexOf("\uE000"))}` : ""}`;
		})
		.replace(DE_DAY_TO_DAY, (all, first, second) => (n(first).ordinal && n(second).ordinal && isDay(n(first)) ? `${n(first).value}.` : all))
		.replace(DE_DATE, (all, before: string | undefined, day, month: string, a, b) => {
			// "Die ersten Maitage" are more than one.
			if (!n(day).ordinal || !isDay(n(day)) || (/^(?:die|der)$/i.test(before ?? "") && /en$/.test(n(day).raw))) return all;
			const said = a === undefined ? null : yearOf(n(a), b === undefined ? undefined : n(b), true);
			return `${n(day).value}. ${raised(month)}${said ? ` ${said}` : a === undefined ? "" : all.slice(all.indexOf(` \uE000${a}\uE001`))}`;
		})
		.replace(DE_HALF, (all, minute, way, hour) => {
			if (!isHour(n(hour)) || (minute !== undefined && !isHour(n(minute), 29))) return all;
			const shift = minute === undefined ? 0 : way.toLowerCase() === "vor" ? -n(minute).value : n(minute).value;
			return clock(hourBefore(n(hour).value), 30 + shift);
		})
		.replace(DE_QUARTER, (all, way: string, hour) => (!isHour(n(hour)) ? all : way.toLowerCase() === "vor" ? clock(hourBefore(n(hour).value), 45) : clock(n(hour).value, 15)))
		.replace(DE_THREE_QUARTERS, (all, hour) => (isHour(n(hour)) ? clock(hourBefore(n(hour).value), 45) : all))
		.replace(DE_MINUTES, (all, minute, way: string, hour) => {
			if (!isHour(n(hour)) || !isHour(n(minute), 29)) return all;
			return way.toLowerCase() === "vor" ? clock(hourBefore(n(hour).value), 60 - n(minute).value) : clock(n(hour).value, n(minute).value);
		})
		.replace(DE_CLOCK, (all, hour, one, minute) => {
			const at = one ? 1 : n(hour).value;
			if (!one && (!plain(n(hour)) || n(hour).figures || at > 24)) return all;
			if (minute === undefined) return one ? all : `${at} Uhr`;
			return plain(n(minute)) && !n(minute).figures && n(minute).value >= 1 && n(minute).value < 60 ? clock(at, n(minute).value) : `${at} Uhr${all.slice(all.lastIndexOf(" "))}`;
		})
		.replace(DE_YEAR, (all, before: string | undefined, a, b) => {
			const said = yearOf(n(a), b === undefined ? undefined : n(b), new RegExp(`^(?:Jahr|Jahre|Jahres|seit|${DE_MONTHS})$`, "i").test(before ?? ""));
			// Two numbers in a row are a year in few mouths: "zwanzig sechsundzwanzig".
			return said ? mark({ raw: all.replace(NUMBER, (_, index) => n(index).raw), value: said, figures: String(said) }) : all;
		})
		.replace(new RegExp(`(?<!\\p{L})Q ${N}`, "gu"), (all, quarter) => (n(quarter).value <= 4 && plain(n(quarter)) ? `Q${n(quarter).value}` : all));
}

const FR_MONTHS = "janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre";
const ES_MONTHS = "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre";
const FR_TIME = new RegExp(`(?<=(\\p{L}+) |)${N} heures? (?:(et demie)|(et quart)|(moins le quart)|${N})(?!\\p{L}| \\p{Ll}+s(?!\\p{L}))`, "giu");
const ES_TIME = new RegExp(`(?<=(?<!\\p{L})las? )${N}(?: y (?:(media)|(cuarto)|${N})| (menos cuarto))(?!\\p{L})`, "giu");

/** "En deux mille vingt-six": a year has no mark in it. */
const yearsAfter = (words: string) => new RegExp(`(?<=(?<!\\p{L})(?:${words}) )${N}`, "giu");
const FR_YEAR = yearsAfter("en|année|depuis|jusqu['’]en");
const ES_YEAR = yearsAfter("en|año|desde|hasta");
const asYear = ({ n, mark }: Context) => (all: string, index: string): string => {
	const said = yearOf(n(index), undefined, true);
	return said ? mark({ raw: n(index).raw, value: said, figures: String(said) }) : all;
};

function french(text: string, context: Context): string {
	const { n, figures, plain } = context;
	return text
		.replace(new RegExp(`${N} euros?(?!\\p{L})(?: ${N}(?=$|[.,;:!?]))?`, "giu"), (all, amount, more) => {
			if (!plain(n(amount))) return all;
			const cents = more !== undefined && plain(n(more)) && !n(amount).figures && !n(amount).scale && n(more).value >= 10 && n(more).value < 100;
			return cents ? `${figures(n(amount))},${n(more).value} €` : `${figures(n(amount))}${n(amount).scale ? " d'euros" : " €"}${more === undefined ? "" : ` ${all.slice(all.lastIndexOf("\uE000"))}`}`;
		})
		.replace(new RegExp(`${N} (${FR_MONTHS})(?!\\p{L})(?: ${N})?`, "giu"), (all, day, month, a) => {
			const said = a === undefined ? null : yearOf(n(a), undefined, true);
			return isDay(n(day)) && (a === undefined || said) ? `${n(day).value}${n(day).ordinal ? "er" : ""} ${month.toLowerCase()}${said ? ` ${said}` : ""}` : all;
		})
		.replace(FR_TIME, (all, before: string | undefined, hour, half, quarter, less, minute) => {
			// "Deux heures et demie" is as often how long it takes.
			const at = /^(?:à|vers|dès|avant|après|jusqu'à)$/i.test(before ?? "");
			const past = half ? 30 : quarter ? 15 : less ? 45 : n(minute).value;
			if (!isHour(n(hour), 24) || (!at && minute === undefined) || past > 59 || past < 1) return all;
			return `${less ? hourBefore(n(hour).value) : n(hour).value} h ${twoDigits(past)}`;
		})
		.replace(FR_YEAR, asYear(context));
}

function spanish(text: string, context: Context): string {
	const { n, figures, plain } = context;
	return text
		.replace(new RegExp(`${N}(?: de)? euros?(?!\\p{L})`, "giu"), (all, amount) => (plain(n(amount)) ? `${figures(n(amount))}${n(amount).scale ? " de euros" : " €"}` : all))
		.replace(new RegExp(`${N} de (${ES_MONTHS})(?!\\p{L})(?: (?:de|del) ${N})?`, "giu"), (all, day, month, a) => {
			const said = a === undefined ? null : yearOf(n(a), undefined, true);
			return isDay(n(day)) && (a === undefined || said) ? `${n(day).value} de ${month.toLowerCase()}${said ? ` de ${said}` : ""}` : all;
		})
		.replace(ES_TIME, (all, hour, half, quarter, minute, less) => {
			const past = half ? 30 : quarter ? 15 : less ? 45 : n(minute).value;
			return isHour(n(hour)) && past >= 1 && past < 60 ? `${less ? hourBefore(n(hour).value) : n(hour).value}:${twoDigits(past)}` : all;
		})
		.replace(ES_YEAR, asYear(context));
}

const WRITERS: Record<SpokenLanguage, (text: string, context: Context) => string> = { en: english, de: german, fr: french, es: spanish };

/* ---- What is said to the pen ---- */

const NOT_LETTER = "(?<![\\p{L}\\p{N}'’-])";
const ENDS = "(?![\\p{L}\\p{N}'’-])";
const MARKS = "[ ,.;:!?]*";
const ARTICLES = "a|an|the|this|that|these|those|our|your|their|my|his|her|its|every|each|another|any|no|some|of|ein|eine|einen|einem|einer|der|die|das|den|dem|des|dieser|diese|dieses|diesen|diesem|jeder|jede|jedes|jeden|kein|keine|keinen|unser|unsere|mein|meine|dein|deine|ihr|ihre|un|une|le|la|les|ce|cette|chaque|una|el|esta|este|cada";
/** "A good question, Mark", "the right question mark". */
const DESCRIBING = "big|small|good|great|real|right|only|first|second|last|next|final|main|open|huge|extra|single|missing|other|same|whole|großes|kleines|letzte|letzten|erste|ersten|nächste|nächsten|fehlende|einziges";
const NAMED = new RegExp(`${NOT_LETTER}(?:(?:${ARTICLES})|(?!th(?:at|is) )(?:${ARTICLES}) (?:${DESCRIBING}))$`, "iu");

type Break = { said: RegExp; lines: "\n" | "\n\n"; before?: string; after?: string; /** Told by a pause, a mark or an edge beside it; the words alone say something else as often. */ apart?: boolean; /** The sentence ends with it too. */ stop?: boolean };
const breaks = (words: string) => new RegExp(`(${MARKS})${NOT_LETTER}(?:${words})${ENDS}(${MARKS})`, "giu");
/** Who writes programs talks about these: "a trailing comma", "split it by comma". */
const EN_SPOKEN_OF = "after|before|by|with|without|and|or|trailing|leading|missing|separating|double|proper|literal|remove|add|put|insert|use|need";
const DE_SPOKEN_OF = "nach|vor|mit|ohne|und|oder|per|fehlendes|doppeltes";
const EN_NOT_BEFORE = "trailing|missing|literal|one|first|second|next|last|whole|brand|entire|in|on|with|for|to|into|add|adds|added|insert|start|started|begin|need|needs|want|launch|launched|launching|introduce|build|built|is|was|be|open|opened";
const EN_NOT_AFTER = "of|for|is|are|was|were|will|has|had|that|which|in|at|to|from|manager|managers|item|items|extension|extensions|character|characters|break|breaks|about|sells|goes";
const DE_NOT_BEFORE = "in|als|pro|mit|zur|zum|im|am|für|von|zweite|nächste|ist|war|beginnt|braucht|jede|per|ganz";
const DE_NOT_AFTER = "von|für|im|in|ist|war|hat|wird|mit|beginnt|zum|über";
const BREAKS: readonly Break[] = [
	{ said: breaks("new ?paragraph"), lines: "\n\n", before: EN_NOT_BEFORE, after: EN_NOT_AFTER },
	{ said: breaks("new ?line"), lines: "\n", before: EN_NOT_BEFORE, after: EN_NOT_AFTER },
	{ said: breaks("neuer Absatz"), lines: "\n\n", before: DE_NOT_BEFORE, after: DE_NOT_AFTER },
	{ said: breaks("neue Zeile"), lines: "\n", before: DE_NOT_BEFORE, after: DE_NOT_AFTER },
	{ said: breaks("nouveaux? paragraphes?"), lines: "\n\n", before: "du|au|de|ajoute|ajouter", after: "de|du|sur|est" },
	{ said: breaks("nouvelle ligne"), lines: "\n", before: "de|ajoute|ajouter|sur", after: "de|du|est|pour" },
	{ said: breaks("à la ligne"), lines: "\n", before: "pêche|pêcher|aller|va|vais|retour|passer|passe|revenir|payé|payée", after: "de|du", apart: true },
	{ said: breaks("punto,? y aparte"), lines: "\n\n", stop: true },
	{ said: breaks("nuevo párrafo"), lines: "\n\n", before: "del|al|de|añade|añadir", after: "de|sobre|es" },
	{ said: breaks("nueva línea"), lines: "\n", before: "de|añade|añadir|en", after: "de|es|para" },
];

type Mark = { said: RegExp; mark: string; before?: string; after?: string; /** Counts only between two marks, as the word is an everyday one. */ alone?: boolean; punkt?: boolean };
const MARKS_SAID: readonly Mark[] = [
	{ said: breaks("question,? mark"), mark: "?", before: EN_SPOKEN_OF, after: "is|after|over|at|in" },
	{ said: breaks("exclamation (?:mark|point)"), mark: "!", before: EN_SPOKEN_OF, after: "is|after|at|in" },
	{ said: breaks("full stop"), mark: ".", before: EN_SPOKEN_OF, after: "is|after|at|in|to" },
	{ said: breaks("semicolon"), mark: ";", before: EN_SPOKEN_OF, after: "is|after|before|between" },
	{ said: breaks("period"), mark: ".", alone: true },
	{ said: breaks("colon"), mark: ":", alone: true },
	{ said: breaks("Fragezeichen"), mark: "?", before: DE_SPOKEN_OF, after: "ist|hinter|nach|setzen|fehlt|am|im" },
	{ said: breaks("Ausrufezeichen"), mark: "!", before: DE_SPOKEN_OF, after: "ist|hinter|nach|setzen|fehlt|am|im" },
	{ said: breaks("Doppelpunkt"), mark: ":", before: DE_SPOKEN_OF, after: "ist|hinter|nach|setzen|fehlt|gegen|in|im|von" },
	{ said: breaks("Semikolon|Strichpunkt"), mark: ";", before: DE_SPOKEN_OF, after: "ist|hinter|nach|setzen|fehlt" },
	{ said: breaks("comma|Komma"), mark: ",", before: `${EN_SPOKEN_OF}|${DE_SPOKEN_OF}`, after: "is|after|before|between|separated|separating|splice|splices|operator|goes|here|there|nichts|ist|hinter|setzen|fehlt|steht|muss|gehört|zwischen" },
	{ said: breaks("Punkt"), mark: ".", punkt: true },
	{ said: breaks("point d['’]interrogation"), mark: "?" },
	{ said: breaks("point d['’]exclamation"), mark: "!" },
	{ said: breaks("point|punto"), mark: ".", alone: true },
	{ said: breaks("virgule|coma"), mark: ",", alone: true },
	{ said: breaks("signo de interrogación"), mark: "?" },
];

const PUNKT_BEFORE = new Set([...ARTICLES.split("|"), ..."im am zum vom beim auf um in pro nächster letzter erster zweiter dritter guter wichtiger weiterer offener einziger".split(" "), ...[...GERMAN.keys()].slice(0, 13)]);
/** "Der wichtigste Punkt", "in diesem Punkt", "nächster Punkt", "zwölf Punkt"; behind a noun of its own it is the mark, "für das Angebot Punkt". */
function namesPunkt(front: string): boolean {
	for (const word of front.split(" ").slice(-3).reverse()) {
		if (PUNKT_BEFORE.has(word.toLowerCase())) return true;
		if (!/^\p{Ll}+$/u.test(word)) return /^\d+$/.test(word);
	}
	return false;
}
/** With a capital in the middle of a line these begin a sentence, as no noun does. */
const DE_BEGINS = /^(?:Ich|Wir|Du|Er|Es|Sie|Das|Die|Der|Den|Dem|Ein|Eine|Bitte|Danke|Und|Aber|Wenn|Kannst|Können|Könnten|Hast|Habt|Ist|Sind|Was|Wer|Wann|Wo|Wie|Dann|Dort|Hier|Heute|Morgen|Am|Im|Um|Viele|Liebe|Mit|Mein|Meine)(?!\p{L})/u;
/** Where a sentence only goes on, the recogniser's capital goes from words that are never names. */
const SMALL_BEGINNING = /^(?:And|But|Or|Not|So|The|A|An|We|You|They|It|He|She|This|That|If|When|With|For|To|In|On|At|Please|Some|Any|My|Our|All|Which|Who|As|Then|Und|Oder|Aber|Nicht|Wir|Ich|Du|Er|Es|Das|Die|Der|Den|Wenn|Weil|Dass|Mit|Für|Bitte|Et|Mais|Ou|Le|Les|Nous|Vous|Avec|Y|Pero|O|El|Los|Con|Para)(?![\p{L}'’])/u;

/** "Dear Anna", which the recogniser ends with a full stop or a question mark, as the voice stops there. */
const GREETING = /^(?:dear|hi|hello|liebe|lieber|liebes|hallo|sehr geehrte|sehr geehrter|bonjour|cher|chère|hola|querido|querida|estimado|estimada)(?:,? \p{L}+){1,3}$/iu;

const firstWord = (text: string) => /^[\p{L}\p{N}]+/u.exec(text)?.[0].toLowerCase() ?? "";
const isOneOf = (word: string, list: string | undefined) => word !== "" && list !== undefined && list.split("|").includes(word);
const lastWord = (text: string) => /[\p{L}\p{N}]+$/u.exec(text)?.[0].toLowerCase() ?? "";

function withCommands(text: string): string {
	for (const { said, lines, before, after, apart, stop } of BREAKS) {
		text = text.replace(said, (all: string, marksBefore: string, marksAfter: string, at: number, whole: string) => {
			const front = whole.slice(0, at);
			const rest = whole.slice(at + all.length);
			const [paused, pauses] = [front === "" || /[^ ]/.test(marksBefore) || front.endsWith("\n"), rest === "" || /[^ ]/.test(marksAfter)];
			if (!paused && (isOneOf(lastWord(front), before) || NAMED.test(front))) return all;
			if (!pauses && isOneOf(firstWord(rest), after)) return all;
			// "Newline handling" is talk about text; the pen's is written with a capital or beside a mark.
			if (/(?:^|[ ,.;:!?])newline(?:$|[ ,.;:!?])/.test(all) && !paused && !pauses) return all;
			if (apart && !paused && !pauses && !/(?:^| )(?:point|punto)$/i.test(front)) return all;
			const line = front.slice(front.lastIndexOf("\n") + 1);
			const mark = stop ? "." : /[,.;:!?]/.exec(marksBefore)?.[0] ?? "";
			// "Dear Anna," keeps its comma; a sentence that ends the line has a full stop.
			if (GREETING.test(line)) return `,${lines}`;
			return `${mark === "," && line.split(" ").length > 5 ? "." : mark}${lines}`;
		});
	}
	for (const { said, mark, before, after, alone, punkt } of MARKS_SAID) {
		text = text.replace(said, (all: string, marksBefore: string, marksAfter: string, at: number, whole: string) => {
			const front = whole.slice(0, at);
			const rest = whole.slice(at + all.length);
			const paused = /[^ ]/.test(marksBefore);
			const pauses = rest === "" || rest.startsWith("\n") || /[^ ]/.test(marksAfter);
			// Alone in an empty box it can only be the mark; at the start of a sentence it is a word.
			if (front === "" || front.endsWith("\n")) return front === "" && rest === "" ? mark : all;
			if (!paused && (isOneOf(lastWord(front), before) || NAMED.test(front))) return all;
			if (!pauses && isOneOf(firstWord(rest), after)) return all;
			if (alone && !(pauses && (paused || rest.startsWith("\n")))) return all;
			if (punkt && ((!paused && namesPunkt(front)) || !(pauses || DE_BEGINS.test(rest)))) return all;
			// What follows begins small behind a comma and with a capital behind a full stop, whatever the recogniser made of it.
			return `${mark}${rest === "" || rest.startsWith("\n") ? "" : `${/[.!?]/.test(mark) ? "\uE000" : "\uE001"} `}`;
		});
	}
	return text
		.replace(/(?<!\p{L})Dankepunkt(?=[ .,]*(?:$|\n))/gu, "Danke.")
		.replace(/\uE000 (\p{L}?)/gu, (_all, letter: string) => ` ${letter.toUpperCase()}`)
		.replace(/\uE001 (\p{L}*)/gu, (_all, word: string) => ` ${SMALL_BEGINNING.test(word) ? word.toLowerCase() : word}`);
}

/** A line begins with its first letter, a capital. */
function withLineStarts(text: string): string {
	return text.replace(/\n[ ]+/g, "\n").replace(/\n\p{Ll}/gu, (start) => start.toUpperCase());
}

/* ---- What may still go on ---- */

/** Words a number or a command is made of, in any language: behind these more may come that changes what they mean. */
const GOES_ON = new Set([
	..."a and an at double full half hundred line mark minutes new oh of paragraph past per plus point quarter question exclamation stop the thousand to triple comma newline zero o'clock".split(" "),
	..."absatz ausrufezeichen doppelpunkt ein eine fragezeichen halb komma neue neuer punkt und viertel vor nach zeile uhr million millionen milliarde milliarden billion".split(" "),
	..."à cent cents demie et heure heures la le ligne mille millions moins nouveau nouvelle paragraphe point pour premier quart virgule zéro vingts".split(" "),
	..."aparte cero coma cuarto de las línea media menos mil millón millones nueva nuevo por primero punto párrafo y".split(" "),
	...Object.values(SMALL).flatMap((words) => [...words.keys()]), ...Object.values(TENS).flatMap((words) => [...words.keys()]), ...SPANISH_HUNDREDS.keys(), ...ENGLISH_ORDINALS.keys(), ...GERMAN_ORDINALS.keys(),
]);

function unfinishedFrom(text: string): number {
	const words = wordsOf(text);
	let at = words.length;
	while (at > 0 && (GOES_ON.has(words[at - 1].text) || germanWord(words[at - 1].text) !== null)) at--;
	return words[at]?.from ?? text.length;
}

/* ---- Language ---- */

const SURE: Record<"fr" | "es", RegExp> = {
	fr: /(?<!\p{L})(?:heures?|virgule|quatre|cinq|sept|huit|neuf|deux|trois|vingt|trente|quarante|cinquante|soixante|janvier|février|avril|juin|juillet|août)(?!\p{L})/iu,
	es: /(?<!\p{L})(?:coma|cuatro|cinco|seis|siete|ocho|nueve|diez|dos|tres|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|mil|enero|febrero|marzo|mayo|junio|julio|agosto)(?!\p{L})/iu,
};

/** German and English are one here, as they share no number; French and Spanish need to be told. */
function languageOf(text: string): SpokenLanguage {
	for (const language of ["fr", "es"] as const) if (guessLanguage(text, language) === language && SURE[language].test(text)) return language;
	return guessLanguage(text);
}
