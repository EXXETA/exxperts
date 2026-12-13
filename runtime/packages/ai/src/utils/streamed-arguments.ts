import type { AssistantMessage, ToolCall } from "../types.js";
import { parseStreamingJson } from "./json-parse.js";

const ESCAPES: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

/** An object, array or the top level being written, and where its next value goes. */
interface Open {
	into: any;
	key?: string | number;
}

/**
 * Reads JSON as it is written, each piece once, so a long text costs no more
 * than its length. `value` holds what has been written so far, an unfinished
 * text included; a number, true, false or null appears once it is finished.
 * It is for showing: broken JSON is read as far as it makes sense.
 */
class JsonPieces {
	private readonly top: { value?: unknown } = {};
	private readonly open: Open[] = [{ into: this.top, key: "value" }];
	/** The text being read, and the escape it has reached, if any. */
	private text: string | undefined;
	private escape = "";
	/** The number, true, false or null being read. */
	private word = "";

	get value(): unknown {
		return this.top.value;
	}

	read(piece: string): void {
		let at = 0;
		while (at < piece.length && this.open.length > 0) {
			if (this.text === undefined) this.readOutside(piece[at++]);
			else if (this.escape) at += this.readEscape(piece[at]);
			else at = this.readText(piece, at);
		}
		const open = this.open.at(-1);
		if (open?.key !== undefined && this.text !== undefined) open.into[open.key] = this.text;
	}

	private readText(piece: string, from: number): number {
		let end = from;
		while (end < piece.length && piece[end] !== '"' && piece[end] !== "\\") end++;
		this.text += piece.slice(from, end);
		if (piece[end] === "\\") this.escape = "\\";
		if (piece[end] === '"') {
			const text = this.text;
			this.text = undefined;
			const open = this.open.at(-1)!;
			if (open.key === undefined) open.key = text;
			else this.put(text);
		}
		return end + 1;
	}

	/** Returns how many characters it used: none when the character does not belong to the escape, which then stands as written. */
	private readEscape(char: string): 0 | 1 {
		if (this.escape === "\\" && char in ESCAPES) this.text += ESCAPES[char];
		else if (this.escape === "\\" ? char === "u" : /[0-9a-fA-F]/.test(char)) {
			this.escape += char;
			if (this.escape.length < 6) return 1;
			this.text += String.fromCharCode(Number.parseInt(this.escape.slice(2), 16));
		} else {
			this.text += this.escape;
			this.escape = "";
			return 0;
		}
		this.escape = "";
		return 1;
	}

	private readOutside(char: string): void {
		if (!/[\s,:"{}[\]]/.test(char)) {
			this.word += char;
			return;
		}
		this.endWord();
		const open = this.open.at(-1);
		if (!open) return;
		if (char === '"') this.text = "";
		else if (char === "{" || char === "[") {
			const into = char === "{" ? {} : [];
			this.put(into);
			this.open.push(char === "{" ? { into } : { into, key: 0 });
		} else if (char === "}" || char === "]") {
			this.open.pop();
			// Nothing after the top value's end belongs to it.
			if (this.open.length === 1) this.open.pop();
		}
	}

	private endWord(): void {
		if (!this.word) return;
		try {
			this.put(JSON.parse(this.word));
		} catch {
			// Not a value JSON has: the whole read at the call's end decides.
		}
		this.word = "";
	}

	private put(value: unknown): void {
		const open = this.open.at(-1)!;
		if (open.key === undefined) return;
		open.into[open.key] = value;
		open.key = Array.isArray(open.into) ? open.into.length : undefined;
	}
}

const readers = new WeakMap<ToolCall, JsonPieces>();

/** Adds a piece of a call's arguments, as the model writes them, to what the call shows. Give it every piece, from the first. */
export function readArgumentsPiece(call: ToolCall, piece: string): void {
	let reader = readers.get(call);
	if (!reader) readers.set(call, (reader = new JsonPieces()));
	reader.read(piece);
	call.arguments = (reader.value ?? {}) as ToolCall["arguments"];
}

/** A call's arguments at its end: one whole read of its text decides them, never what it showed on the way. */
export function endArguments(call: ToolCall, text: string | undefined): void {
	readers.delete(call);
	call.arguments = parseStreamingJson(text);
}

/**
 * Ends every call the answer left open, whether it ended well or not: a call
 * may run after a clean end. A call carries its text as scratch until its end;
 * the scratch is never saved.
 */
export function endOpenCalls(content: AssistantMessage["content"]): void {
	for (const block of content as (AssistantMessage["content"][number] & { partialJson?: string; partialArgs?: string })[]) {
		const text = block.partialJson ?? block.partialArgs;
		if (block.type === "toolCall" && text) endArguments(block, text);
		delete block.partialJson;
		delete block.partialArgs;
	}
}
