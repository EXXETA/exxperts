/**
 * Which passage of a file a sentence of an answer rests on, told from the words alone: no AI is asked, and none knows
 * that it happens. A sentence and a passage belong together when the same figures, dates, names and telling words stand
 * close to each other in both, and nowhere else in the files read. In doubt there is none: a sentence without a place is
 * as it always was, one with a wrong place is worse than that.
 *
 * Figures weigh the most, and hold across languages: "CHF 4’000" in a German answer is "4,000 francs" in an English file.
 * A sentence whose figures don't stand in a passage never gets it, however many words they share: that is how a sum the
 * AI worked out, or got wrong, stays without a place.
 *
 * Pure: no file and no clock is read here.
 */
import { smallWords } from "./written-language.js";

// ── What a text is told by ──────────────────────────────────────────────────

export interface Token {
	key: string;
	from: number;
	to: number;
	/** `strong`: three digits or more, a time, a date, a fraction, hardly twice by chance. `some`: any other figure, a round hundred, a year, a month, a code such as C4. */
	figure: "strong" | "some" | null;
	/** The telling words right before and behind a figure: "14 days" and "14 francs" are not the same. */
	beside?: readonly string[];
}

const plainWord = (word: string) => word.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/ß/g, "ss");

/** One to twelve, as a sentence writes them out. One is an article as often as a number, and is left out. */
const COUNTS = new Map<string, string>([
	"two zwei deux due dos dois duas twee", "three drei trois tre tres três drie", "four vier quatre quattro cuatro quatro", "five fünf cinq cinque cinco vijf",
	"six sechs sei seis zes", "seven sieben sept sette siete sete zeven", "eight acht huit otto ocho oito", "nine neun neuf nove nueve negen",
	"ten zehn dix dieci diez dez tien", "eleven elf onze undici once", "twelve zwölf douze dodici doce doze twaalf",
].flatMap((words, at) => words.split(" ").map((word) => [plainWord(word), `#${at + 2}`] as const)));

const MONTHS = new Map<string, string>(["en", "de", "fr", "it", "es", "pt", "nl"].flatMap((language) => Array.from({ length: 12 }, (_month, at) => at).flatMap((at) =>
	(["long", "short"] as const).map((month) => [plainWord(new Intl.DateTimeFormat(language, { month, timeZone: "UTC" }).format(Date.UTC(2026, at, 15)).replace(/\.$/, "")), `month ${at + 1}`] as const))));
/** Months that are a word of their own too, taken as one only beside a figure or written large inside a sentence. */
const ALSO_A_WORD = new Set(["may", "mar", "mars", "mai", "set", "ago", "marzo", "march", "mag", "dic", "out", "dez", "jan"]);

const UNITS = new Map<string, string>(Object.entries({ euro: "€ eur euro euros", chf: "chf fr franken francs franc franchi", usd: "$ usd dollar dollars", gbp: "£ gbp pound pounds", percent: "% percent prozent pourcent procent" })
	.flatMap(([unit, words]) => words.split(" ").map((word) => [word, `unit ${unit}`] as const)));

/** The same amount whichever way it is written: 4’000, 4,000 and 4.000.00 alike. A single sign with three digits behind it parts thousands. */
function amount(written: string): string {
	const digits = written.replace(/[\s'’\u00a0\u202f]/g, "");
	const signs = digits.match(/[.,]/g) ?? [];
	const last = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
	const behind = digits.length - last - 1;
	const fraction = signs.length > 0 && (new Set(signs).size > 1 || (signs.length === 1 && (behind !== 3 || /^0[.,]/.test(digits))));
	if (!fraction) return digits.replace(/[.,]/g, "");
	const rest = digits.slice(last + 1).replace(/0+$/, "");
	return digits.slice(0, last).replace(/[.,]/g, "") + (rest ? `.${rest}` : "");
}

const PIECES = /(?<iso>(?<![\p{N}-])(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\p{N}-]))|(?<dotted>(?<![\p{N}.])(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.(?:19|20)\d\d(?![\p{N}.]))|(?<time>(?<![\p{N}:])\d{1,2}:\d{2}(?![\p{N}:]))|(?<code>(?<![\p{L}\p{N}])\p{L}{1,3}\d{1,6}(?![\p{L}\p{N}]))|(?<number>\p{Nd}+(?:['’\u00a0\u202f]\p{Nd}{3}(?!\p{Nd})|[.,]\p{Nd}+)*)|(?<word>\p{L}[\p{L}\p{M}]*)|(?<unit>[€$£%])/gu;
/** So many letters of a word tell it: "Kündigung" and "kündigen", "month" and "months" are one. */
const STEM = 5;

/** The figures and telling words of a text, in order. */
export function tokensOf(text: string): Token[] {
	const tokens: Token[] = [];
	for (const found of text.matchAll(PIECES)) {
		const { iso, dotted, time, code, number, word } = found.groups!;
		const from = found.index, to = from + found[0].length;
		const put = (key: string, figure: Token["figure"]) => tokens.push({ key, from, to, figure });
		if (iso || dotted) {
			const [year, month, day] = iso ? iso.split("-") : dotted!.split(".").reverse();
			put(`date ${Number(month)}-${Number(day)}`, "strong");
			put(`#${year}`, "some");
		} else if (time) put(`#${time.replace(/^0/, "")}`, "strong");
		else if (code) put(plainWord(code), "some");
		else if (number) {
			const value = amount(number);
			const year = /^(?:19|20)\d\d$/.test(value) && !/[.,'’]/.test(number);
			put(`#${value}`, !year && !/^\d00$/.test(value) && (value.includes(".") || value.length >= 3) ? "strong" : "some");
		} else if (word) {
			const plain = plainWord(word);
			const large = /^\p{Lu}/u.test(word) && /[\p{L}\p{N},]\s+$/u.test(text.slice(Math.max(0, from - 4), from));
			const besideFigure = /\d(?:st|nd|rd|th|\.|er|º)?\s+(?:of\s+|de\s+)?$/iu.test(text.slice(Math.max(0, from - 9), from)) || /^\s+\d/.test(text.slice(to, to + 4));
			if (COUNTS.has(plain)) put(COUNTS.get(plain)!, "some");
			else if (MONTHS.has(plain) && (!ALSO_A_WORD.has(plain) || large || besideFigure)) put(MONTHS.get(plain)!, "some");
			else if (UNITS.has(plain)) put(UNITS.get(plain)!, null);
			else if (plain.length >= 3 && !smallWords.has(word.toLowerCase()) && !smallWords.has(plain)) put(plain.length > STEM ? plain.slice(0, STEM) : plain.length > 3 ? plain.replace(/s$/, "") : plain, null);
		} else put(UNITS.get(found[0])!, null);
	}
	return withDates(tokens, text).map((token, at, all) => (token.figure === "some" ? { ...token, beside: [all[at - 1], all[at + 1]].flatMap((other) => (other && !other.figure && Math.max(other.from - token.to, token.from - other.to) <= BESIDE ? [other.key] : [])) } : token));
}

/** In letters: a small word or two may stand between a figure and what it counts. */
const BESIDE = 14;
/** A day and its month are one figure: the 30 of "30 September" is no 30 days. */
function withDates(tokens: readonly Token[], text: string): Token[] {
	const dates: Token[] = [];
	for (const token of tokens) {
		const last = dates.at(-1);
		const day = (each: Token) => /^#(?:[1-9]|[12]\d|3[01])$/.test(each.key);
		const month = (each: Token) => each.key.startsWith("month ");
		if (last && ((day(last) && month(token)) || (month(last) && day(token))) && /^(?:st|nd|rd|th|\.|er|º)?[^\S\t]*(?:of\s+|de\s+|the\s+)?$/i.test(text.slice(last.to, token.from))) {
			const [on, of] = day(last) ? [last, token] : [token, last];
			dates[dates.length - 1] = { key: `date ${of.key.slice(6)}-${on.key.slice(1)}`, from: last.from, to: token.to, figure: "strong" };
		} else dates.push(token);
	}
	return dates;
}

// ── A file, ready to be searched ────────────────────────────────────────────

/** One place an answer can name: a page, a slide, what stands under a heading, a row. Whole parts of the text, in order. */
export interface Spot { from: number; to: number }

export interface Searched {
	text: string;
	spots: readonly Spot[];
	tokens: readonly Token[];
	/** For each token, the spot it stands in; -1 before the first. */
	spotOf: Int32Array;
	where: ReadonlyMap<string, readonly number[]>;
}

/** So many letters are looked at in one go, a few milliseconds; a file is long, and the server has other rooms. */
const AT_ONCE = 40_000;

/** `pause`: lets others in between two pieces. */
export async function searched(text: string, spots: readonly Spot[], pause: () => Promise<void> = async () => {}): Promise<Searched> {
	const tokens: Token[] = [];
	for (let from = 0; from < text.length; ) {
		const line = text.indexOf("\n", from + AT_ONCE);
		const end = line >= 0 && line < from + 2 * AT_ONCE ? line : text.indexOf(" ", from + AT_ONCE);
		const to = end < 0 ? text.length : end + 1;
		for (const token of tokensOf(text.slice(from, to))) tokens.push({ ...token, from: token.from + from, to: token.to + from });
		from = to;
		await pause();
	}
	const spotOf = new Int32Array(tokens.length);
	const where = new Map<string, number[]>();
	let spot = -1;
	tokens.forEach((token, at) => {
		while (spot + 1 < spots.length && spots[spot + 1]!.from <= token.from) spot += 1;
		spotOf[at] = spot >= 0 && token.from < spots[spot]!.to ? spot : -1;
		const list = where.get(token.key);
		if (list) list.push(at);
		else where.set(token.key, [at]);
	});
	return { text, spots, tokens, spotOf, where };
}

// ── The sentences of an answer ──────────────────────────────────────────────

export interface Sentence {
	text: string;
	/** Where a place goes: behind its last sign. */
	end: number;
	/** The line it stands in, and whether that is one of a list. */
	line: number;
	item: boolean;
	/** The cells of a table's row, each with its end. */
	cells?: Array<Pick<Sentence, "text" | "end">>;
}

const SHORT_FORMS = /(?:^|[^\p{L}])(?:\p{L}|nr|ca|bzw|etc|dr|mr|mrs|ms|st|vs|inkl|evtl|approx|no|art|abs|ziff|str|usw|resp|min|max|incl|tel|mio|mrd|tsd|fig|vol|pp)\.$/iu;

/** What a link leads to, and a tag, are not said. */
const said = (text: string) => text.replace(/\]\([^)\n]*\)|<[^>\n]*>|https?:\/\/[^\s)>\]]+/g, (hidden) => " ".repeat(hidden.length));

/** The line under a table's head: dashes, bars, colons and blanks alone. */
const UNDER_A_HEAD = /^[\s:|-]+$/;

/** In letters: no paragraph anybody reads. */
const LONGEST_LINE = 20_000;

/** The sentences a place can stand behind: not in code, a chart, a heading or a table's head. */
export function sentencesOf(answer: string): Sentence[] {
	const sentences: Sentence[] = [];
	let from = 0;
	let fence = "";
	const lines = answer.split("\n");
	lines.forEach((line, at) => {
		const start = from;
		from += line.length + 1;
		const mark = /^\s{0,8}(`{3,}|~{3,})/.exec(line)?.[1];
		if (mark && (!fence || mark.startsWith(fence))) { fence = fence ? "" : mark; return; }
		if (fence || line.length > LONGEST_LINE || /^\s{0,3}#{1,6}\s/.test(line) || !line.trim()) return;
		if (/^\s*\|/.test(line)) {
			// A row of a table is one sentence; the head and the line under it are none.
			if (UNDER_A_HEAD.test(line) || UNDER_A_HEAD.test(lines[at + 1] ?? "")) return;
			// The bar at the row's end is taken off by hand: a search for it starts anew at each blank of a cell an AI filled with them.
			sentences.push({ text: said(line), end: start + line.trimEnd().replace(/\|$/, "").trimEnd().length, line: at, item: true,
				cells: [...line.matchAll(/(?:\\.|[^|\\])+/g)].map((cell) => ({ text: said(cell[0]), end: start + cell.index + cell[0].trimEnd().length })) });
			return;
		}
		const item = /^\s*(?:[-*+•]|\d{1,3}[.)])\s+/.exec(line);
		// Nothing is put into a link or into code.
		const closed = [...line.matchAll(/`+[^`]*`+|!?\[[^\]\n]*\]\([^)\n]*\)|<[^>\n]*>/g)].map((found) => [found.index, found.index + found[0].length] as const);
		let begin = item?.[0].length ?? 0;
		const push = (end: number) => {
			const text = line.slice(begin, end);
			if (/[\p{L}\p{N}]/u.test(text)) sentences.push({ text: said(text), end: start + begin + text.trimEnd().length, line: at, item: !!item });
			begin = end;
		};
		for (const found of line.matchAll(/(?<![.!?…])[.!?…]+["'”“»)\]*_]*(?=\s+\S)/g)) {
			const behind = found.index + found[0].length;
			if (found.index < begin || closed.some(([a, b]) => found.index >= a && found.index < b)) continue;
			const before = line.slice(begin, found.index + 1);
			// "am 31. Dezember", "z. B.", "Nr. 4" end no sentence, nor does a small letter begin one.
			if (SHORT_FORMS.test(before) || (/(?<![\p{N}:.,'’])\d{1,2}\.$/u.test(before) && /^\s+\p{L}/u.test(line.slice(behind))) || /^\s+\p{Ll}/u.test(line.slice(behind))) continue;
			push(behind);
		}
		push(line.length);
	});
	return sentences;
}

/** Where the place of a passage goes: behind the sentence, and in a table's row behind the last figure that stands in the passage. A new price beside the old one isn't in the file. */
export function endFor({ cells = [], end }: Sentence, passage: Passage): number {
	const figures = new Set(passage.tokens.filter((token) => token.figure).map((token) => token.key));
	return cells.filter(({ text }) => tokensOf(text).some((token) => figures.has(token.key))).at(-1)?.end ?? end;
}

// ── From a sentence to its passage ──────────────────────────────────────────

/** How close the words of one passage stand, in letters of the file. */
const NEAR = 260;
/** A token as common as this in a file tells nothing of where it stands. */
const COMMON = 2_000;
/** How much more the passage shares with the sentence than any other place does. */
const CLEARLY = 1.25;
const MOST_PASSAGES = 3;

export interface Passage {
	/** Which of the files. */
	file: number;
	spot: number;
	/** The sentence's tokens that stand in it, by where they stand, in order. */
	tokens: Token[];
	score: number;
}

const weigh = (token: Token, often: number) => ((token.figure === "strong" ? 3 : token.figure === "some" ? 1.6 : token.key.startsWith("unit ") ? 0.4 : 1)) / (1 + Math.log2(Math.max(1, often)) / 4);
/**
 * How much has to be shared, by what it is told from. Set on real answers and on 98,000 pairs of a sentence and a file it
 * doesn't come from, where two in a thousand pass, most of them because that file says the same.
 */
const ENOUGH = { strong: 3, some: 3.4, words: 4, nearlyAll: 3.3 };
const DENIES = /(?<!\p{L})(?:no|not|none|never|neither|nor|without|\p{L}+n['’]t|nicht|kein\p{L}*|nie|niemand|ohne|weder|ne|pas|aucun\p{L}*|jamais|sans|non|nessun\p{L}*|mai|senza|ningun\p{L}*|nunca|sin|não|nenhum\p{L}*|sem|niet|geen|nooit|zonder)(?!\p{L})/iu;

/** A small figure is the same one only beside the same word, or where it stands alone in both. A table's row says what its figures are in its own way. */
const sameFigure = (said: Token, there: Token) => said.figure !== "some" || !said.beside || said.key.startsWith("month ") || !/^#/.test(said.key) || said.beside.some((word) => there.beside?.includes(word)) || (said.beside.length === 0 && there.beside?.length === 0);

const length = (tokens: readonly Token[]) => tokens.at(-1)!.to - tokens[0]!.from;

/** The best passage of each spot that holds any of `wanted`. */
function passagesIn(files: readonly Searched[], wanted: ReadonlyMap<string, Token>, rows: (file: number) => boolean): Passage[] {
	const passages: Passage[] = [];
	files.forEach((file, index) => {
		const often = new Map<string, number>();
		const at: number[] = [];
		for (const key of wanted.keys()) {
			const places = file.where.get(key);
			if (!places || places.length > COMMON) continue;
			often.set(key, places.length);
			at.push(...places);
		}
		at.sort((a, b) => a - b);
		const best = new Map<number, Passage>();
		for (let first = 0; first < at.length; first += 1) {
			const spot = file.spotOf[at[first]!]!;
			if (spot < 0) continue;
			const inside = new Map<string, Token>();
			let score = 0;
			for (let next = first; next < at.length; next += 1) {
				const token = file.tokens[at[next]!]!;
				if (file.spotOf[at[next]!] !== spot || token.to - file.tokens[at[first]!]!.from > NEAR) break;
				if (inside.has(token.key) || !(rows(index) || sameFigure(wanted.get(token.key)!, token))) continue;
				inside.set(token.key, token);
				score += weigh(wanted.get(token.key)!, often.get(token.key)!);
			}
			const known = best.get(spot);
			const tokens = [...inside.values()];
			// Of two alike, the one whose words stand closer: a heading that says a word of its first sentence is left out.
			if (score > 0 && (!known || score > known.score || (score === known.score && length(tokens) < length(known.tokens)))) best.set(spot, { file: index, spot, tokens, score });
		}
		passages.push(...best.values());
	});
	return passages.sort((a, b) => b.score - a.score);
}

/**
 * The passages a sentence rests on, the best first: more than one where its figures stand in different places. `rows`:
 * whether a file is a table, whose rows words alone don't tell apart. `question`: what the answer begins to answer, for
 * "CHF 2,150 a month" says of which rent only with it. Its words count for a figure of the sentence, and for nothing else.
 */
export function passagesFor(sentence: string, files: readonly Searched[], rows: (file: number) => boolean, question = ""): Passage[] {
	const wanted = new Map<string, Token>();
	for (const token of tokensOf(sentence)) if (!wanted.has(token.key)) wanted.set(token.key, token);
	const figures = [...wanted.values()].filter((token) => token.figure);
	const words = [...wanted.values()].filter((token) => !token.figure && !token.key.startsWith("unit "));
	if (figures.length > 0) for (const token of tokensOf(question)) if (!token.figure && !wanted.has(token.key)) wanted.set(token.key, token);
	const denies = DENIES.test(sentence);
	const chosen: Passage[] = [];
	const open = new Set(figures.map((token) => token.key));
	while (chosen.length < MOST_PASSAGES) {
		const later = chosen.length > 0;
		if (later && open.size === 0) break;
		const asked = later ? new Map([...wanted].filter(([key, token]) => !token.figure || open.has(key))) : wanted;
		// What words alone lead to is no place for a sentence with figures.
		const [best, ...others] = passagesIn(files, asked, rows).filter((passage) => figures.length === 0 || passage.tokens.some((token) => token.figure));
		if (!best) break;
		// Another place of these words rivals it only where all its figures stand too: else each has a figure of its own to show.
		const own = best.tokens.filter((token) => token.figure);
		const next = others.find((other) => own.every((figure) => other.tokens.some((token) => token.key === figure.key)));
		const shared = best.tokens.map((token) => wanted.get(token.key)!);
		const strong = shared.filter((token) => token.figure === "strong").length;
		const some = shared.filter((token) => token.figure === "some").length;
		const told = shared.filter((token) => !token.figure && !token.key.startsWith("unit ")).length;
		// "85 for power" in a table's row "Power, 85": its other words are the table's head, or how one says it.
		const cells = rows(best.file) && strong === 0 && some > 0 && told > 0 && some + told >= 2 && some + told >= (figures.length + words.length) * 0.4;
		// Three digits and a currency are twice by chance soon enough.
		const alone = told + some === 0 && strong === 1 && !shared.some((token) => token.figure === "strong" && !/^#\d{1,3}$/.test(token.key));
		// "The fee is 90 francs": there is no more to a short sentence than the passage holds.
		const whole = !later && some > 0 && shared.length >= 3 && [...figures, ...words].every(({ key }) => best.tokens.some((token) => token.key === key));
		const holds = figures.length > 0
			? (strong > 0 && shared.length >= 2 && !alone) || (some > 0 && some + told >= 3)
			: !later && !denies && !rows(best.file) && told >= 4 && told >= words.length * 0.6;
		if ((!cells && !whole && (!holds || best.score < (strong > 0 ? ENOUGH.strong : some > 0 ? ENOUGH.some : told >= words.length * 0.8 ? ENOUGH.nearlyAll : ENOUGH.words))) || (next && best.score < next.score * CLEARLY)) break;
		chosen.push(best);
		for (const token of best.tokens) open.delete(token.key);
	}
	// Of an amount that stands nowhere near, the small figures and words around it prove nothing.
	const amounts = figures.filter((token) => token.figure === "strong");
	return amounts.length > 0 && amounts.every((token) => open.has(token.key)) ? [] : chosen;
}
