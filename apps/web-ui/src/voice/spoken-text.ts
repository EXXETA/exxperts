/**
 * Turning a streamed markdown reply into sentences a voice can say.
 *
 * Pure functions, no DOM: the smoke runs them in Node. The splitter is fed
 * text deltas as they arrive and hands back whole sentences the moment their
 * terminator lands, so the first sentence is spoken while the rest is still
 * being written. Code, tables and URLs are not read aloud; the room keeps
 * them on screen.
 */

/** "24. Dezember", "3. Okt.": a day, and no item of a list. */
const A_DAY = "(?!\\s+(?:(?:januar|jänner|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)(?!\\p{L})|(?:jan|feb|mär|apr|jun|jul|aug|sept?|okt|nov|dez)\\.))";
/** What makes a line an item of a list. A year is no number of one. */
export const LIST_MARK = `(?:[-*+]|\\d{1,3}[.)]${A_DAY})\\s+`;
const LIST_MARKS = new RegExp(`^\\s*${LIST_MARK}(?:\\[[ xX]\\]\\s+)?`, "gimu");
/** Stands before words that begin like an item of a list and are none, "- 3. Stock" once its dash is off; taken out of what is said. */
export const NO_MARK = "\u2060";

/** "> 500 €": more than that, and no quote. */
export const BEFORE_FIGURE = "\\s?[-−]?(?:[\\d€$£]|(?:CHF|EUR|USD|GBP)\\s?\\d)";
const OTHER_MARKS = new RegExp(`[*_#|]|(?<=[-=])>|>(?!${BEFORE_FIGURE})`, "g");

/** Markdown to plain speech. Fences, tables, images and bare URLs vanish; links keep their text. */
export function cleanForSpeech(markdown: string): string {
	return markdown
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/^\s*\|.*\|\s*$/gm, " ")
		.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/<(?:[/!]?[a-z][^<>]*|!--[^<>]*--)>/gi, " ")
		.replace(/https?:\/\/\S+/g, " ")
		.replace(/^\s{0,3}#{1,6}\s+/gm, "")
		.replace(/^\s*>\s?/gm, "")
		.replace(LIST_MARKS, "")
		.replace(/`([^`]*)`/g, "$1")
		.replace(/(\*{1,3}|(?<![\p{L}\p{N}])_{1,3}|~~)(\S[^*_~]*?)\1/gu, "$2")
		.replace(OTHER_MARKS, " ")
		.replace(/\s+/g, " ")
		.trim();
}

// A terminator followed by whitespace ends a sentence, unless it closes an
// abbreviation or a bare number ("z.B. ", "Nr. 5", "3. Quartal").
const TERMINATOR = /[.!?…]+["'”’)\]]*\s/g;
const ABBREVIATION = /(?:^|\s)(?:z\.B|bzw|Dr|Nr|ca|e\.g|i\.e|vs|etc|Mr|Mrs|Ms|St|Inc|approx|u\.a|d\.h|evtl|ggf|Prof|Hr|Fr|tel|Abs|Art|Mio|Mrd|Sr|Sra)\.$/i;
/** The same written with a gap, as "z. B.", and a day's month. */
const APART = /(?:^|\s)(?:d\. ?h|u\. ?a|v\. ?a|p\. ?ex|p\. ?ej|EE|inkl|exkl|zzgl|bspw|aprox|\d{1,2}\. (?:Jan|Feb|Mär|Apr|Jun|Jul|Aug|Sept?|Okt|Nov|Dez))\.$/iu;
/** The first letter of one, but not of "5 m." or of "il y en a."; and "max.", which with a capital is a name. */
const APART_BEGINS = /(?:^|\s)(?<!\d\s)(?:[zdhuvop]|m[aá]x)\.$/u;
/** Words of their own, unless a figure follows: "mind. 5", but "never mind." */
const BEFORE_NUMBER = /(?:^|\s)(?:m[aá]x|m[ií]n|mind|pp?|fig|vol|kap|núm|pág)\.$/iu;
/** "M. Brunner"; "I." ends a sentence more often than it begins a name. */
const INITIAL = /(?:^|\s)(?!I)\p{Lu}\.$/u;
/** The full stop at the end of `said` is no end of a sentence; `next` is what follows it so far. None of them is as long as what is looked at. */
function shortened(said: string, next: string): boolean {
	const end = said.slice(-14);
	return [ABBREVIATION, INITIAL, APART, APART_BEGINS].some((one) => one.test(end)) || (BEFORE_NUMBER.test(end) && /^(?:\d|$)/.test(next)) || (/(?:^|\s)(?:UU|usw)\.$/.test(end) && !/^\p{Lu}/u.test(next));
}

/** One piece to say; a clause is a piece of a sentence whose rest follows at once. `pause`: the seconds of silence after it, where the usual breath is too short. */
export type Spoken = { text: string; clause?: boolean; pause?: number };

/** The answer's first sentence may be said from its first clause on, once that is long enough to sound natural alone. */
const FIRST_CLAUSE = 18;
/**
 * The answer's first sentence is whole when its end is the last thing that
 * came: the space after it arrives with the next words, a tenth of a second
 * later. A word before the full stop, so no figure or initial goes on behind it.
 */
const FIRST_END = /\p{Ll}{3}[.!?…]["'”’)\]]*$/u;
const CLAUSE_END = /[,;:–—]["'”’)\]]*\s/g;

export class SentenceSplitter {
	private buffer = "";
	private started = false;

	/** `ordinals`: a number with a full stop may be "the third", as in German ("3. Quartal"), and ends no sentence. */
	constructor(private readonly ordinals: () => boolean = () => true) {}

	/** Feed a delta; get back every sentence it completed, cleaned for speech, and the first one's first clause as soon as it stands. */
	push(delta: string): Spoken[] {
		this.buffer += delta;
		const pieces: Spoken[] = [];
		for (;;) {
			let cut = this.findCut();
			if (cut < 0 && !this.started && FIRST_END.test(this.buffer) && !shortened(this.buffer, "") && !/[`*_[|<#]|https?:|www\./.test(this.buffer)) cut = this.buffer.length;
			const clause = cut < 0 && !this.started;
			if (clause) cut = this.findFirstClause();
			if (cut < 0) break;
			const text = cleanForSpeech(this.buffer.slice(0, cut));
			this.buffer = this.buffer.slice(cut);
			if (!/[\p{L}\d]/u.test(text)) continue;
			this.started = true;
			pieces.push(clause ? { text, clause } : { text });
		}
		return pieces;
	}

	private findFirstClause(): number {
		// Marks, code and links may go on past the cut, so only plain words are cut.
		if (/[`*_[|<#]|https?:/.test(this.buffer)) return -1;
		CLAUSE_END.lastIndex = 0;
		for (let match = CLAUSE_END.exec(this.buffer); match; match = CLAUSE_END.exec(this.buffer)) {
			if (match.index >= FIRST_CLAUSE) return match.index + match[0].length;
		}
		return -1;
	}

	/** The reply is over: whatever is left is the last sentence. */
	flush(): string | null {
		const spoken = cleanForSpeech(this.buffer);
		this.buffer = "";
		return spoken || null;
	}

	/** How much of what it was fed waits for the end of its sentence. */
	get waiting(): number {
		return this.buffer.length;
	}

	reset(): void {
		this.buffer = "";
		this.started = false;
	}

	private findCut(): number {
		const text = this.buffer;
		const newline = text.indexOf("\n");
		const limit = newline >= 0 ? newline : text.length;
		let cut = -1;
		TERMINATOR.lastIndex = 0;
		// No sentence ends before its first letter. Looked for once: a row of a thousand "?" would be read again at each of them.
		const letter = text.search(/[a-zA-Zäöüß]/);
		let match: RegExpExecArray | null;
		while (letter >= 0 && (match = TERMINATOR.exec(text)) && match.index < limit) {
			if (match.index < letter) continue;
			const head = text.slice(0, match.index + 1);
			if (shortened(head, text.slice(match.index + match[0].length))) continue;
			// A list's own number, an ordinal; a year is neither.
			if (/^\s*\d+\.$/.test(head) || (this.ordinals() && /\s\d{1,3}\.$/.test(head))) continue;
			// "Bis zum 3.5. an Brunner": a date, as long as no new sentence begins behind it.
			if (/(?:^|\s)\d{1,2}\.\d{1,2}\.$/.test(head) && !/^\p{Lu}/u.test(text.slice(match.index + match[0].length))) continue;
			cut = match.index + match[0].length;
			break;
		}
		// A line break ends a heading, a list item or a paragraph on its own.
		if (cut < 0 && newline >= 0) cut = newline + 1;
		if (cut < 0) return -1;
		// Never cut inside a code fence: wait until it closes, then drop it whole.
		const fences = (text.slice(0, cut).match(/```/g) ?? []).length;
		if (fences % 2 === 1) {
			const close = text.indexOf("```", cut);
			if (close < 0) return -1;
			const lineEnd = text.indexOf("\n", close + 3);
			return lineEnd < 0 ? -1 : lineEnd + 1;
		}
		return cut;
	}
}
