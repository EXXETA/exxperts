/**
 * How the finder compares what is typed with what was written, letter by letter as the person types: a word is found by
 * its first letters, whatever its case and accents, with an umlaut written either way ("Müll", "Muell", "mull"). The
 * room's own recall ranks whole questions instead (memory-search-index.ts), whose word stems would make a found word
 * jump in and out while it is typed. Pure: no file is read here.
 */

/** From this many letters on, a word is also found inside a longer one ("rechnung" in "Stromrechnung"), after every word that starts with it. */
const INSIDE_FROM = 5;
/** Writing without spaces between its words has no first letters to find: a word there is found anywhere. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const LETTER = /[\p{L}\p{N}\p{M}]/u;
const MARK = /\p{M}/u;
const WORDS = /[\p{L}\p{N}\p{M}]+/gu;
const ACCENT = /[\u0300-\u036f]/;

/** Each character beyond the plain ones as it is folded: the few a text uses come again and again. */
const FOLDED_CHARS = new Map<string, string>();
function foldedChar(char: string): string {
	let folded = FOLDED_CHARS.get(char);
	if (folded === undefined) {
		const small = char.toLowerCase();
		const parts = small.normalize("NFD");
		// Only an accent comes off: a Korean syllable has parts too, and they are its letters.
		folded = !LETTER.test(char) ? " " : ACCENT.test(parts) ? parts[0]! : small[0]!;
		FOLDED_CHARS.set(char, folded);
	}
	return folded;
}

/**
 * Lower case, no accents, and a space for whatever is no letter or digit: one character for each of `text`'s, so a
 * place in it is the same place in `text`, and a word starts after a space.
 */
export function foldedText(text: string): string {
	return text.replace(/[^a-z0-9 ]/g, (char) => (char >= "A" && char <= "Z" ? char.toLowerCase() : char < "\x80" ? " " : foldedChar(char)));
}

const UMLAUTS: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue" };

/** The ways a word is written: without its accents, and an umlaut as two letters ("ueber"). "ß" is "ss" in both. */
function spellings(word: string): string[] {
	const whole = word.normalize("NFC").toLowerCase().replace(/ß/g, "ss");
	return [...new Set([foldedText(whole), foldedText(whole.replace(/[äöü]/g, (letter) => UMLAUTS[letter]!))])];
}

/** What short slices of the texts spell, kept while there are few: one word is written the same way again and again. */
const SPELT = new Map<string, string[]>();
function spellingsKept(slice: string): string[] {
	let spelt = SPELT.get(slice);
	if (!spelt) {
		if (SPELT.size > 2_000) SPELT.clear();
		SPELT.set(slice, (spelt = spellings(slice)));
	}
	return spelt;
}

interface Word {
	/** The spellings looked for in a folded text. */
	forms: string[];
	/** What the place found must fold to, for a spelling that gave up letters ("ue" as "u"); it is then one of these. */
	whole: string[];
	anywhere: boolean;
}

export interface Query {
	words: Word[];
	/** The words as typed, one after the other; empty for one word. */
	inRow: string;
}

/** What was typed as the words to find; null when it holds no letter or digit. */
export function readQuery(typed: string): Query | null {
	const written = [...new Set((typed.normalize("NFC").match(WORDS) ?? []).map((word) => word.toLowerCase()))].slice(0, 8);
	const words = written.map((word): Word => {
		const whole = spellings(word);
		// The text keeps one letter for each written: "ü" as "u" and "ß" as itself, so a word typed "ue" or "ss" is looked for that way too.
		const forms = whole.flatMap((form) => [form, form.replace(/([aou])e/g, "$1"), form.replace(/ss/g, "ß"), form.replace(/([aou])e/g, "$1").replace(/ss/g, "ß")]);
		return { forms: [...new Set(forms)], whole, anywhere: NO_SPACES.test(word) };
	});
	return words.length ? { words, inRow: words.length > 1 ? written.map(foldedText).join(" ") : "" } : null;
}

/** How a word was found: whole, by its first letters, or inside another word. */
const WHOLE = 3, START = 2, INSIDE = 1;
/** A word's places in one text that are looked at: enough to find it whole, and to mark where a person skims. */
const PLACES = 12;

/** The next place of a form at or after `from`; a word's start where `starts`. */
function placeOf(folded: string, form: string, from: number, starts: boolean): number {
	if (!starts) return folded.indexOf(form, from);
	if (from === 0 && folded.startsWith(form)) return 0;
	// One or two letters stand inside most words, so their starts are looked for as such.
	if (form.length < 3) {
		const at = folded.indexOf(` ${form}`, Math.max(0, from - 1));
		return at < 0 ? -1 : at + 1;
	}
	let at = folded.indexOf(form, from);
	while (at > 0 && folded[at - 1] !== " ") at = folded.indexOf(form, at + 1);
	return at;
}

/** Calls `at` for each place of the word, the ones at a word's start alone where there are any; stops once it says so. */
function eachPlace(word: Word, text: string, folded: string, at: (start: number, end: number, how: number) => boolean): void {
	let any = false;
	for (const starts of word.anywhere ? [false] : [true, false]) {
		if (any) return;
		for (const form of word.forms) {
			if (!starts && !word.anywhere && form.length < INSIDE_FROM) continue;
			// A shortened spelling counts only where the text has the letter it stands for.
			const shortened = !word.whole.includes(form);
			for (let start = placeOf(folded, form, 0, starts), looked = 0; start >= 0 && looked < PLACES; start = placeOf(folded, form, start + 1, starts), looked++) {
				let end = start + form.length;
				if (shortened && !spellingsKept(text.slice(start, end)).some((each) => word.whole.includes(each))) continue;
				// An accent written as a mark of its own belongs to the letter before it.
				while (end < text.length && text[end]! > "\u02ff" && MARK.test(text[end]!)) end++;
				any = true;
				if (at(start, end, !starts && !word.anywhere ? INSIDE : end >= folded.length || folded[end] === " " ? WHOLE : START)) return;
			}
		}
	}
}

function howFound(word: Word, text: string, folded: string): number {
	let best = 0;
	eachPlace(word, text, folded, (_start, _end, how) => (best = Math.max(best, how)) === WHOLE);
	return best;
}

/**
 * How well a text holds what was typed; 0 when it doesn't. Every word is in it, or else in `beside` (its room's name,
 * so "desk budget" finds Desk's budget), at least one of them in the text itself. Whole words score most, then first
 * letters, then inside a word, and the words as typed, one after the other, before the same words apart.
 */
export function scoreOf(query: Query, text: string, folded: string, beside?: { text: string; folded: string }): number {
	let score = 0;
	for (const word of query.words) {
		const how = howFound(word, text, folded);
		if (!how && (!beside || !howFound(word, beside.text, beside.folded))) return 0;
		score += how;
	}
	return score === 0 ? 0 : score / query.words.length + (query.inRow && folded.includes(query.inRow) ? 1 : 0);
}

/** Where the words lie in a text that holds them, in order and none over another. */
export function placesIn(query: Query, text: string, folded: string): Array<[number, number]> {
	const places: Array<[number, number]> = [];
	for (const word of query.words) eachPlace(word, text, folded, (start, end) => { places.push([start, end]); return false; });
	places.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
	const apart: Array<[number, number]> = [];
	for (const place of places) {
		const last = apart.at(-1);
		if (last && place[0] <= last[1]) last[1] = Math.max(last[1], place[1]);
		else apart.push(place);
	}
	return apart;
}

/** The most of a found text that is shown, and how much of it comes before the first word found. */
const SHOWN_CHARS = 160;
const BEFORE_CHARS = 40;

/** A line of the text around the first place found, cut between words, with the places as they lie in it. */
export function shownAround(text: string, places: ReadonlyArray<readonly [number, number]>): { text: string; marks: Array<[number, number]> } {
	const first = places[0]?.[0] ?? 0;
	let from = 0;
	if (text.length > SHOWN_CHARS && first > BEFORE_CHARS * 1.5) {
		const space = text.indexOf(" ", first - BEFORE_CHARS);
		from = space >= 0 && space < first ? space + 1 : first;
	}
	let to = Math.min(text.length, from + SHOWN_CHARS);
	if (to < text.length) {
		const space = text.lastIndexOf(" ", to);
		if (space > Math.max(first, from + SHOWN_CHARS / 2)) to = space;
		// A long run without a space is cut between letters, never through one.
		else if (/[\ud800-\udbff]/.test(text[to - 1]!)) to--;
	}
	const lead = from > 0 ? "…" : "";
	return {
		text: `${lead}${text.slice(from, to)}${to < text.length ? "…" : ""}`,
		marks: places.filter(([start, end]) => start >= from && end <= to).map(([start, end]) => [start - from + lead.length, end - from + lead.length]),
	};
}
