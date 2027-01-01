// A part of the chat a person replies to: a whole message, or the words they marked in one. The page and the server
// read it alike, so it lives here on its own and imports nothing.

/** What a message replies to. */
export interface ReplyQuote {
	/** The quoted message, by its id in the chat. */
	of: string;
	/** Whether the room or a person had written it. */
	by: "room" | "person";
	/** The quoted words as they stood on the screen. */
	text: string;
	/** Only these words of the message were marked. */
	part?: true;
	/** A whole message too long to go along: `text` is its beginning. */
	cut?: true;
	/** The earlier conversation it stands in, where the chat shows one read in place. */
	from?: string;
	/** Words marked in an open file, by the file's name: `of` then names no message (fileQuoteId). */
	file?: string;
	/** An answer given on the side of the chat, by the question it was for: `of` names no message (sideQuoteId). */
	side?: string;
}

/** One message replies to at most as many. */
export const REPLY_QUOTES_MAX = 5;
/** The longest one: about a page. The room finds the rest of a longer message in the chat. */
export const REPLY_QUOTE_CHARS_MAX = 2_000;
/** The longest answer from the side: the chat holds nothing of it, so the room finds no rest. */
export const SIDE_QUOTE_CHARS_MAX = 6_000;

const ID = /^[\w:.-]{1,200}$/;

/** A file's name as a quote carries it: one line, without what would end it early where it is read again. */
export const quotedFileName = (name: string): string => name.replace(/[\p{C}"\u2028\u2029]/gu, " ").trim().slice(-200);
/** Stands where a message's id would: the same for every quote of one file, and no message's. */
export const fileQuoteId = (name: string): string => `file:${sumOf(name)}`;
/** A side question as a quote carries it: one line too, and only its beginning. */
export const quotedSideQuestion = (question: string): string => {
	const line = question.replace(/[\p{C}"\u2028\u2029]/gu, " ").replace(/\s+/g, " ").trim();
	return line.length > 200 ? `${line.slice(0, 199).trimEnd()}…` : line;
};
export const sideQuoteId = (question: string): string => `side:${sumOf(question)}`;
function sumOf(words: string): string {
	let sum = 5381;
	for (const letter of words) sum = (Math.imul(sum, 33) ^ letter.codePointAt(0)!) >>> 0;
	return sum.toString(36);
}

/** The words of a quote as it is kept: without the empty lines between blocks, cut after a word where they are too long. */
export function quoteWords(text: string, max = REPLY_QUOTE_CHARS_MAX): { text: string; cut: boolean } {
	const words = text.replace(/\r\n?/g, "\n").replace(/[ \t ]+$/gm, "").replace(/\n{2,}/g, "\n").trim();
	if (words.length <= max) return { text: words, cut: false };
	const head = words.slice(0, max);
	const whole = head.replace(/\s+\S*$/, "");
	return { text: whole.length > max / 2 ? whole : head, cut: true };
}

/** The quotes of a frame or a kept draft, read leniently: one that is none is left out, and so are those past the limit. */
export function readReplyQuotes(raw: unknown): ReplyQuote[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((each): ReplyQuote[] => {
		const { of, by, text, part, cut, from, file: named, side: asked } = (each ?? {}) as Record<string, unknown>;
		if (typeof of !== "string" || !ID.test(of) || typeof text !== "string") return [];
		const side = typeof asked === "string" ? quotedSideQuestion(asked) : "";
		const words = quoteWords(text, side ? SIDE_QUOTE_CHARS_MAX : undefined);
		if (!words.text) return [];
		if (side) return [{ of: sideQuoteId(side), by: "room", text: words.text, ...(cut === true || words.cut ? { cut: true } : {}), side }];
		const file = typeof named === "string" ? quotedFileName(named) : "";
		if (file) return [{ of: fileQuoteId(file), by: "room", text: words.text, part: true, ...(cut === true || words.cut ? { cut: true } : {}), file }];
		// An id of a file's or of the side's without its name is no message's.
		if (/^(?:file|side):/.test(of)) return [];
		return [{ of, by: by === "person" ? "person" : "room", text: words.text, ...(part === true ? { part } : {}), ...(cut === true || words.cut ? { cut: true } : {}), ...(typeof from === "string" && ID.test(from) ? { from } : {}) }];
	}).slice(0, REPLY_QUOTES_MAX);
}

/** The same words of the same message. */
export const sameQuote = (one: ReplyQuote, other: ReplyQuote): boolean => one.of === other.of && one.text === other.text;
