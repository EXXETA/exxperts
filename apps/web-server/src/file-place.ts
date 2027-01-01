/**
 * A place in a file that an answer rests on: how it is written, and how words are found again in a file's text.
 *
 * The app finds it once an answer is written (answer-places.ts), and puts a plain Markdown link behind the sentence, whose
 * address carries the file, the place and the file's own words there. The panel looks for these words once more in the
 * file as it is now, so what it marks is there.
 *
 * Pure, for the server and the page alike: no file and no clock is read here.
 */

export type PlaceKind = "page" | "slide" | "line" | "row" | "cell" | "part";
const KINDS: ReadonlySet<string> = new Set<PlaceKind>(["page", "slide", "line", "row", "cell", "part"]);

export interface FilePlace {
	/** The file's name among the room's files, or its path where it lies in one of the room's folders. */
	file: string;
	folder: boolean;
	kind: PlaceKind;
	/** A page, slide, line or row by its number, a cell by its address, a part by its heading. */
	at: string;
	/** A workbook's sheet. */
	sheet?: string;
	/** The file's own words, in the order they stand there. */
	words: readonly string[];
}

/** Where a place's words stand in the file as it is now: `gone` where they don't any more, `unread` where nobody can tell. */
export type PlaceNow = { state: "there"; at: string; sheet?: string } | { state: "gone" } | { state: "unread" };

export const PLACE_ADDRESS = "#from/";
const MOST_WORDS = 300;
/** An address may come from anywhere: no more pieces than an answer has for one place. */
const MOST_PARTS = 24;

const enc = (text: string) => encodeURIComponent(text).replace(/[()'!*~_]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`);

/** The place as a link's address: nothing in it can end the link or be read as Markdown. */
export function placeAddress(place: FilePlace): string {
	return `${PLACE_ADDRESS}${[place.folder ? "folder" : "file", place.file, place.kind, place.at, place.sheet ?? "", ...place.words].map(enc).join("/")}`;
}

export function placeOf(address: string): FilePlace | null {
	if (!address.startsWith(PLACE_ADDRESS)) return null;
	try {
		const [where, file, kind, at, sheet, ...words] = address.slice(PLACE_ADDRESS.length).split("/").map(decodeURIComponent);
		if ((where !== "folder" && where !== "file") || !file || !kind || !KINDS.has(kind) || !at || !words.some(Boolean)) return null;
		return { file, folder: where === "folder", kind: kind as PlaceKind, at, ...(sheet ? { sheet } : {}), words: words.filter(Boolean).slice(0, MOST_PARTS) };
	} catch {
		return null;
	}
}

/** The link an answer holds for a place, cut off or whole. Its text never holds a bracket, nor its address a space. */
const LINK = /\u00a0?\[([^[\]\n]*)\]\(#from\/[^\s()]*(?:\)|$)/g;

/** An answer's words alone, as the AI wrote them: for what it reads of its own answers, a voice, a note, a line in a list and a copy as plain text. */
export const withoutPlaces = (text: string): string => (text.includes(PLACE_ADDRESS) ? text.replace(LINK, "") : text);

/** Only the app gives a place: of one an AI wrote itself, its words stay. */
export const withoutWrittenPlaces = (text: string): string => (text.includes(PLACE_ADDRESS) ? text.replace(LINK, (all, label: string) => (all.startsWith("\u00a0") ? "\u00a0" : "") + label) : text);

// ── Finding words ───────────────────────────────────────────────────────────

/** A text's letters and digits alone, each with where it stands in the text. */
export interface Folded {
	text: string;
	signs: string;
	at: number[];
}

const LETTER = /[\p{L}\p{N}]/u;
const DIGIT = /\p{Nd}/u;

/**
 * Letters and digits only, in small letters: line ends, hyphens at them, quote marks and Markdown's own signs differ
 * between what an AI read and what it copies, and between a PDF's text and its page. A sign between two digits stays,
 * so 1.5 is not 15; so does a minus before a number.
 */
export function fold(text: string): Folded {
	let signs = "";
	const at: number[] = [];
	for (let i = 0; i < text.length; ) {
		const code = text.codePointAt(i)!;
		const sign = String.fromCodePoint(code);
		if (LETTER.test(sign)) {
			const plain = sign.normalize("NFKC").toLowerCase();
			for (const each of plain) if (LETTER.test(each)) { signs += each; for (let n = 0; n < each.length; n += 1) at.push(i); }
		} else if (/[.,'’:/]/.test(sign) && DIGIT.test(text[i - 1] ?? "") && DIGIT.test(text[i + 1] ?? "")) {
			signs += sign === "’" ? "'" : sign;
			at.push(i);
		} else if (/[-−–]/.test(sign) && DIGIT.test(text[i + 1] ?? "") && !LETTER.test(text[i - 1] ?? "")) {
			signs += "-";
			at.push(i);
		}
		i += sign.length;
	}
	return { text, signs, at };
}

/** A quote's parts, with dots for the words left out between them. */
const partsOf = (quote: string): string[] => quote.slice(0, MOST_WORDS).split(/\s*(?:…|\.{3,}|\[…\]|\[\.\.\.\])\s*/).filter((part) => fold(part).signs.length > 0);

/** How far apart two parts of one quote may stand, in letters. */
const PARTS_WITHIN = 600;
/** Fewer letters than this say nothing of where they come from, and must stand as whole words. */
const FEW = 12;
const LEAST = 3;
const MOST_FOUND = 200;

export interface Found {
	/** Each part of the quote, from its first letter to behind its last, in the text. */
	parts: Array<readonly [from: number, to: number]>;
}

function wholeWords(folded: Folded, from: number, to: number, strict: boolean): boolean {
	const { text, at, signs } = folded;
	const start = at[from]!;
	const last = at[to - 1]!;
	const before = text[start - 1] ?? "";
	const behind = text[last + (text.codePointAt(last)! > 0xffff ? 2 : 1)] ?? "";
	// A number cut in half is another number, in every case: 20 in 1.200 or 20,5.
	if (DIGIT.test(signs[from]!) && from > 0 && /[\p{Nd}.,'’-]/u.test(before) && at[from - 1] === start - 1) return false;
	if (DIGIT.test(signs[to - 1]!) && to < signs.length && at[to] === last + 1 && !/\p{L}/u.test(signs[to]!)) return false;
	return !strict || (!LETTER.test(before) && !LETTER.test(behind));
}

function placesOfPart(folded: Folded, part: string): Array<readonly [from: number, to: number]> {
	const wanted = fold(part).signs;
	const found: Array<readonly [number, number]> = [];
	if (wanted.length === 0) return found;
	for (let at = folded.signs.indexOf(wanted); at >= 0 && found.length < MOST_FOUND; at = folded.signs.indexOf(wanted, at + 1)) {
		if (wholeWords(folded, at, at + wanted.length, wanted.length < FEW)) found.push([at, at + wanted.length]);
	}
	return found;
}

/** Every place where a quote stands in a text, whole, its parts one after the other and near each other. */
export function findQuote(folded: Folded, quote: string): Found[] {
	const parts = partsOf(quote);
	if (parts.length === 0 || parts.reduce((sum, part) => sum + fold(part).signs.length, 0) < LEAST) return [];
	const [first, ...rest] = parts.map((part) => placesOfPart(folded, part));
	return first!.flatMap((start) => {
		const all = [start];
		for (const next of rest) {
			const behind = all.at(-1)![1];
			const near = next.find(([from]) => from >= behind && from - behind <= PARTS_WITHIN);
			if (!near) return [];
			all.push(near);
		}
		return [{ parts: all.map(([from, to]) => {
			const last = folded.at[to - 1]!;
			return [folded.at[from]!, last + String.fromCodePoint(folded.text.codePointAt(last)!).length] as const;
		}) }];
	});
}
