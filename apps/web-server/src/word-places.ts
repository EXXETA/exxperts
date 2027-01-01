/**
 * The places in a room's files that say something, best first (search_file, and grep's `words`).
 *
 * The AI gives several words for one thing, in the languages the files may be in, and a place counts for the words it
 * holds: rare ones more than common ones, two different ones more than one twice. So a paper that says "notice period"
 * is found by a question about cancelling. Measured on made-up papers and questions in six languages, that found more
 * than a language model run on the computer over every passage, which is also over a hundred megabytes to download.
 *
 * There is no index: each search reads the texts as they are now, so nothing has to follow a changed, a moved or a
 * deleted file. No file, no room and no clock are read here, and the page's thread is handed back between passages.
 */

/** About how long a place is, in characters: a clause or a few rows, enough to answer from. */
const PLACE_CHARS = 600;
/** How much a place gains by the better of the two beside it: a heading and its clause can fall into two places. */
const BESIDE = 0.3;
// How soon a word said again counts less, and how much a long place loses by its length.
const AGAIN = 1.2;
const LENGTH = 0.5;
/** Characters read before the thread is handed back. */
const SLICE_CHARS = 200_000;

/** Words that say nothing about a paper, in the languages most papers here are in, as `foldWords` writes them. */
const SMALL_WORDS = new Set((
	// German
	"aber alle als also am an auch auf aus bei bin bis da damit dann das dass dem den der des die dies diese doch dort du ein eine einem einen einer eines er es fur fuer hat hatte hier ich ihr im in ist kann kein mehr mit nach nicht noch nur oder ohne schon sehr sein sie sind so uber ueber um und uns vom von war waren was wenn werden wie wir wird wo zu zum zur " +
	// English
	"a about after all and any are as at be been but by can could did do does for from had has have he her his how i if into is it its just may me more most my no not of on only or other our out over she should some such than that the their them then there these they this those to up very we were when which who why will with would you your " +
	// French
	"au aux avec ce ces cette dans de du elle en est et il ils je la le les leur lui ma mais mes mon ne nos notre nous ou par pas plus pour qu que qui sa se ses son sont sur ta te tu un une vos votre vous y ete etre l d s n c j " +
	// Spanish
	"al como con cual cuando del donde el ella ellos entre era esta este esto hay las lo los mas mi muy o para pero porque si sin sobre su sus tiene una uno ya " +
	// Italian
	"ai alla alle allo che chi ci col come dal dalla dei della delle dello di e gli ha ho io lei loro nel nella non per piu quando quella questo sono sul sulla ti tra vi " +
	// Portuguese
	"ao aos com das dos ela ele em essa esse eu foi isso ja mesmo na nas nao nosso os pela pelo quem sem ser seu sua tem um uma voce"
).split(" "));

/** Small words that stand in one of these languages alone, to tell which one a text is in. */
const ONLY_IN: ReadonlyArray<readonly [string, ReadonlySet<string>]> = ([
	["German", "der und die das nicht ist mit werden wird von oder eine"],
	["English", "the and of is for with that are this shall be or"],
	["French", "les des est dans pour et vous une aux du ou cette"],
	["Spanish", "el los las y con se por una su del cada sin"],
	["Italian", "il di della non sono gli e dei per nel alla dal"],
	["Portuguese", "os da do nao uma em ao dos pela seu voce no"],
] as const).map(([name, words]) => [name, new Set(words.split(" "))]);
const LANGUAGE_CHARS = 6_000;

/** The language a text is in, by its small words; undefined for a table, a list or another language. */
function languageOf(text: string): string | undefined {
	const words = foldWords(text.slice(0, LANGUAGE_CHARS)).match(WORD) ?? [];
	const [first, second] = ONLY_IN.map(([name, own]) => ({ name, count: words.reduce((sum, word) => sum + (own.has(word) ? 1 : 0), 0) })).sort((one, other) => other.count - one.count);
	return first!.count >= 5 && first!.count > second!.count * 1.3 ? first!.name : undefined;
}

const NON_ASCII = /[^\x00-\x7f]/;
/** Lower case, without accents, and ß as ss. */
export function foldWords(text: string): string {
	const lower = text.toLowerCase();
	return NON_ASCII.test(lower) ? lower.normalize("NFD").replace(/\p{M}+/gu, "").replace(/ß/g, "ss") : lower;
}

/** The marks between a number's thousands: 1.500, 1,500, 1'500 and 1 500 are one number. */
const THOUSANDS = /(\d)[.,'’\u00a0\u202f ](?=\d{3}(?!\d))/g;
const foldText = (text: string): string => foldWords(text).replace(THOUSANDS, "$1");

const WORD = /[\p{L}\p{N}]+/gu;
/** Writing that sets no space between words: such a word is looked for anywhere, two letters at a time. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const ENDING = /(?:ungen|ung|ern|en|er|em|es|as|os|is|e|a|o|i|s|n)$/;

/** A word without its usual ending, so one form of it meets the others: "kündigen" and "kündigt", "contrato" and "contratos". */
function stemOf(word: string): string {
	if (word.length < 5 || /[^a-z]/.test(word)) return word;
	const stem = word.replace(ENDING, "");
	return stem.length < 4 ? word : stem;
}

/** One word of the search: the starts of the words it meets, or for writing without spaces the letters themselves. */
interface Wanted {
	stems: string[];
	anywhere: boolean;
}

/** Whether a word of a text is one a stem looks for. A short stem meets little more than itself: "note" no notebook, "car" no card. */
const meets = (word: string, stem: string): boolean =>
	word === stem || (word.startsWith(stem) && (stem.length >= 5 || (stem.length === 4 && word.length <= 8) || (word.length === stem.length + 1 && word.endsWith("s"))));

function wantedWords(words: string): Wanted[] {
	const all = words.toLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:[.,'’\u00a0\u202f ]\d{3}(?!\d))*/gu) ?? [];
	const told = all.filter((word) => !SMALL_WORDS.has(foldWords(word)));
	const wanted = new Map<string, Wanted>();
	for (const word of told.length > 0 ? told : all) {
		const folded = foldText(word);
		if (NO_SPACES.test(folded)) {
			const letters = [...folded];
			const pairs = letters.length <= 2 ? [folded] : letters.slice(1).map((letter, at) => letters[at] + letter);
			for (const pair of pairs) wanted.set(pair, { stems: [pair], anywhere: true });
			continue;
		}
		// An umlaut is written out by some: Kündigung, Kuendigung. The text's own spelling decides which one meets it.
		const writtenOut = foldText(word.normalize("NFC").replace(/[äöü]/g, (letter) => `${letter.normalize("NFD")[0]}e`));
		const joined = folded.replace(/([aou])e/g, "$1");
		const stems = [...new Set([folded, writtenOut, joined].map(stemOf))];
		if (!wanted.has(stems[0]!)) wanted.set(stems[0]!, { stems, anywhere: false });
	}
	return [...wanted.values()];
}

/** A marker the readers set where a page, a slide or a sheet starts. */
const MARKER = /^\[(?:page|slide) \d+\]|^\[sheet .*\]$/;
const markerIn = (line: string): string | undefined => MARKER.exec(line)?.[0];

interface Passage {
	/** Its first line, counted from one. */
	line: number;
	/** The marker it stands under: "[page 7]". */
	under: string;
	text: string;
}

/** A long line in pieces that end at a sentence, or else at a space. */
function pieces(line: string): string[] {
	const out: string[] = [];
	let rest = line;
	while (rest.length > PLACE_CHARS) {
		const head = rest.slice(0, PLACE_CHARS);
		const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("; "), head.lastIndexOf("。"));
		const end = sentence > PLACE_CHARS / 2 ? sentence + 1 : head.lastIndexOf(" ") > PLACE_CHARS / 2 ? head.lastIndexOf(" ") : PLACE_CHARS;
		out.push(rest.slice(0, end));
		rest = rest.slice(end);
	}
	out.push(rest);
	return out;
}

/** A text as passages of whole lines, none over a page's end; a blank line ends one that is long enough. */
export function passagesOf(text: string): Passage[] {
	const out: Passage[] = [];
	let held: string[] = [];
	let length = 0;
	let line = 1;
	let under = "";
	const end = () => {
		const joined = held.join("\n").trim();
		if (joined && joined !== under) out.push({ line, under, text: joined });
		held = [];
		length = 0;
	};
	text.split("\n").forEach((raw, at) => {
		const whole = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
		const marker = markerIn(whole);
		if (marker) {
			end();
			under = marker;
		}
		for (const piece of whole.length > PLACE_CHARS ? pieces(whole) : [whole]) {
			if (length > 0 && (length + piece.length > PLACE_CHARS || (!piece.trim() && length > PLACE_CHARS / 2))) end();
			if (length === 0 && !piece.trim()) continue;
			if (length === 0) {
				held = [];
				line = at + 1;
			}
			held.push(piece);
			length += piece.length + 1;
		}
	});
	end();
	return out;
}

/** A place found: the file as the caller names it, the line it starts at, the page or sheet it stands on, and its words. */
export interface WordPlace {
	file: string;
	line: number;
	under: string;
	text: string;
}

interface Read {
	file: string;
	passages: Passage[];
	/** For each passage that holds a word: how often it holds each word wanted, and whether the words stand there as they were given. */
	held: Map<number, { counts: Float64Array; literal: boolean }>;
}

const handBack = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** One search over texts given one after the other. */
export class WordSearch {
	private readonly wanted: Wanted[];
	/** The words wanted by the first letters of their stems, since every word of every text is looked up here. */
	private readonly byStart = new Map<string, Array<{ stem: string; at: number }>>();
	private readonly literal: string;
	private readonly read: Read[] = [];
	private readonly holding: Float64Array;
	private passages = 0;
	private chars = 0;
	private sinceHandBack = 0;
	private readonly spoken = new Map<string, number>();

	constructor(words: string) {
		this.wanted = wantedWords(words);
		this.literal = foldText(words).replace(/\s+/g, " ").trim();
		this.holding = new Float64Array(this.wanted.length);
		this.wanted.forEach(({ stems, anywhere }, at) => {
			if (!anywhere) for (const stem of stems) {
				const start = stem.slice(0, 3);
				this.byStart.set(start, [...(this.byStart.get(start) ?? []), { stem, at }]);
			}
		});
	}

	/** Whether there is anything to look for. */
	get empty(): boolean {
		return this.wanted.length === 0 && this.literal.length === 0;
	}

	private count(text: string, counts: Float64Array, times: number): boolean {
		let any = false;
		const once = (at: number, n: number) => {
			counts[at]! += n;
			any = true;
		};
		this.wanted.forEach(({ stems, anywhere }, at) => {
			if (!anywhere) return;
			for (let from = text.indexOf(stems[0]!); from >= 0; from = text.indexOf(stems[0]!, from + 1)) once(at, times);
		});
		if (this.byStart.size === 0) return any;
		for (const [word] of text.matchAll(WORD)) {
			const near = this.byStart.get(word.slice(0, 3));
			let last = -1;
			for (const { stem, at } of near ?? []) {
				if (at === last || !meets(word, stem)) continue;
				once(at, times);
				last = at;
			}
			// "gekündigt" is a form of "kündigen".
			if (last < 0 && word.length > 7 && word.startsWith("ge") && word.endsWith("t")) {
				const bare = word.slice(2);
				for (const { stem, at } of this.byStart.get(bare.slice(0, 3)) ?? []) {
					if (at === last || stem.length < 5 || !meets(bare, stem)) continue;
					once(at, times);
					last = at;
				}
			}
		}
		return any;
	}

	/** Whether a name holds one of the words, as a file's name does. */
	inName(name: string): boolean {
		const folded = foldText(name);
		return this.count(folded, new Float64Array(this.wanted.length), 1) || (this.literal.length > 1 && folded.includes(this.literal));
	}

	/** Looks through one text. Its file's name counts for each of its passages. `stopped` ends it between passages. */
	async add(file: string, text: string, stopped: () => boolean = () => false): Promise<void> {
		const passages = passagesOf(text);
		const language = languageOf(text);
		if (language) this.spoken.set(language, (this.spoken.get(language) ?? 0) + 1);
		const held: Read["held"] = new Map();
		const named = new Float64Array(this.wanted.length);
		const anyNamed = this.count(foldText(file.replace(/\.\w+$/, "")), named, 1);
		for (let at = 0; at < passages.length; at += 1) {
			const folded = foldText(passages[at]!.text);
			const counts = Float64Array.from(named);
			const any = this.count(folded, counts, 1);
			const literal = this.literal.length > 1 && folded.replace(/\s+/g, " ").includes(this.literal);
			if (any || anyNamed || literal) {
				held.set(at, { counts, literal });
				counts.forEach((count, word) => {
					if (count > 0) this.holding[word]! += 1;
				});
			}
			this.chars += folded.length;
			this.sinceHandBack += folded.length;
			if (this.sinceHandBack > SLICE_CHARS) {
				this.sinceHandBack = 0;
				await handBack();
				if (stopped()) return;
			}
		}
		this.passages += passages.length;
		if (held.size > 0) this.read.push({ file, passages, held });
	}

	/** The languages of the texts looked through, the one of most texts first. */
	get languages(): string[] {
		return [...this.spoken].sort((one, other) => other[1] - one[1]).map(([name]) => name);
	}

	/** The best places, and how many hold any of the words. One that holds the words exactly as given stands first. */
	best(limit: number): { places: WordPlace[]; holding: number } {
		const average = this.passages > 0 ? this.chars / this.passages : 1;
		const rare = this.holding.map((n) => Math.log(1 + (this.passages - n + 0.5) / (n + 0.5)));
		const found: Array<{ read: Read; at: number; literal: boolean; score: number }> = [];
		for (const read of this.read) {
			const own = new Map<number, number>();
			for (const [at, { counts }] of read.held) {
				const long = AGAIN * (1 - LENGTH + (LENGTH * read.passages[at]!.text.length) / average);
				own.set(at, counts.reduce((sum, count, word) => (count > 0 ? sum + (rare[word]! * count * (AGAIN + 1)) / (count + long) : sum), 0));
			}
			for (const [at, { literal }] of read.held) found.push({ read, at, literal, score: own.get(at)! + BESIDE * Math.max(own.get(at - 1) ?? 0, own.get(at + 1) ?? 0) });
		}
		found.sort((one, other) => Number(other.literal) - Number(one.literal) || other.score - one.score);
		return { places: found.slice(0, limit).map(({ read, at }) => ({ file: read.file, ...read.passages[at]! })), holding: found.length };
	}
}

/**
 * What an AI is told to give. Told only that a search finds words, a small one gave two words of the question and had the
 * right place for 13 of 129 questions; told this, for 119. The example is in several languages because a small one
 * follows the example: with an English one alone it kept to the question's language.
 */
export const SEARCH_WORDS_ARE = "Words that may stand there, not the question: several words for the same thing, as such a paper would say it, in the question's language and the same in every other one the files may be in (\"notice period terminate lease Kündigungsfrist kündigen Mietvertrag préavis résiliation bail disdetta affitto\")";

/** The places as the tools give them: `file:line: words`, with the page or sheet the place stands on. An empty line stands only between two places. */
export const placesText = (places: readonly WordPlace[]): string =>
	places.map(({ file, line, under, text }) => `${file}:${line}: ${under && !text.startsWith(under) ? `${under} ` : ""}${text.replace(/\n\s*\n/g, "\n")}`).join("\n\n");

const listed = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(""));

/** What is due before a no, with the languages the files are in: a search in the question's own language misses the others. */
export const searchOnceMore = (languages: readonly string[], ifNone = ""): string =>
	`${languages.length > 0 ? `These files are in ${listed(languages)}. ` : ""}${ifNone ? `${ifNone}, search` : "Search"} once more in other words, ${languages.length > 0 ? `in ${languages.length > 1 ? "each one of these languages" : languages[0]}` : "and in the files' own language"}, before you say it isn't there.`;

/** What stands under them: how many more there are, where to read on, and that one search in other words is due before a no. */
export function placesNotices(shown: number, holding: number, more: string, reader: string, languages: readonly string[]): string[] {
	return [
		...(holding > shown ? [`The ${shown} best of ${holding} places that hold any of these words, best first; ${more} gives more.`] : []),
		`Read around a place with ${reader}, from its line on (offset); in a workbook, from its row.`,
		searchOnceMore(languages, "If none of these answers it"),
	];
}
