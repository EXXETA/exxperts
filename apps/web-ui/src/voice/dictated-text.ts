import type { Place } from "./dictation";

/**
 * A field's text while it is dictated into and typed in at the same time.
 *
 * The listener tells all the words of the dictation again each time, and may
 * still change the last of them. So the words are of two kinds: those the
 * person has touched, and all before them, stay as the field has them; the
 * ones behind go on being written over. How much of what is told stands
 * already is counted in letters, as spaces, marks and capitals come and go.
 *
 * Pure, and without the field: the smoke types into it.
 */

/** How words are fitted into a text (dictation.ts, withWords). */
export type Fit = (place: Place, words: string) => { text: string; caret: number };
type Span = { from: number; to: number };
/** What Escape took: the text with the words and without them, the words, and where they stood. */
export type TakenBack = { text: string; from: number; to: number; words: string; at: number };

const LETTER = /[\p{L}\p{N}]/u;
const lettersIn = (text: string): number => text.replace(/[^\p{L}\p{N}]/gu, "").length;
const lettersOf = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
/** Where the word that this place stands in ends; the place itself between words. */
function wordEnd(text: string, at: number): number {
	if (at === 0 || !LETTER.test(text[at - 1])) return at;
	while (at < text.length && (LETTER.test(text[at]) || (/['’]/.test(text[at]) && LETTER.test(text[at + 1] ?? "")))) at++;
	return at;
}
/** Where this many letters are over. */
function afterLetters(text: string, count: number): number {
	let at = 0;
	for (; count > 0 && at < text.length; at++) if (LETTER.test(text[at])) count--;
	return at;
}

/** Where the words that already stand end in what is told now. */
export function standsUntil(told: string, stands: string): number {
	const before = lettersOf(stands);
	if (!before) return 0;
	const now = lettersOf(told);
	let same = 0;
	while (same < before.length && before[same] === now[same]) same++;
	if (same === before.length) return wordEnd(told, afterLetters(told, same));
	// Heard differently since, "twenty" is "25" now: as many words as stood there are passed over.
	const restOf = (text: string) => {
		let at = afterLetters(text, same);
		if (LETTER.test(text[at] ?? "")) while (at > 0 && LETTER.test(text[at - 1])) at--;
		return at;
	};
	let left = stands.slice(restOf(stands)).match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
	let at = restOf(told);
	while (left > 0 && at < told.length) {
		while (at < told.length && !LETTER.test(told[at])) at++;
		at = wordEnd(told, at + 1);
		left--;
	}
	return Math.min(at, told.length);
}

export class DictatedText {
	/** The field's text as it should be now. */
	text: string;
	/** Where the live words begin and end in it. */
	private live: Span;
	private place: Place;
	private readonly original: { text: string; from: number; to: number };
	private told = "";
	/** The part of `told` that stands. */
	private stands = "";
	/** Where the dictated words began; and those of places that were left for another. */
	private began: number;
	private readonly earlier: Span[] = [];
	/** The next words begin in another place than the last ones. */
	private moved = false;
	/** What the person typed last, in one go. */
	private typed: Span | null = null;
	/** The person changed something. */
	corrected = false;

	constructor(text: string, from: number, to: number, private readonly fit: Fit) {
		this.text = text;
		this.original = { text, from, to };
		this.place = { before: text.slice(0, from), after: text.slice(to), replaced: text.slice(from, to) };
		this.live = { from, to };
		this.began = from;
	}

	/** Where the next words go. */
	get caret(): number {
		return this.live.to;
	}

	/** All words of the dictation so far. False when nothing changes. */
	hear(told: string): boolean {
		if (told === this.told) return false;
		this.told = told;
		const { before, after, replaced = "" } = this.place;
		// It was nothing after all: what the words had replaced comes back.
		if (!this.stands && !told.trim()) return this.put({ text: before + replaced + after, from: before.length, to: before.length + replaced.length });
		const next = this.stands ? this.goOn(told.slice(standsUntil(told, this.stands))) : this.fit(this.place, told);
		return this.put({ text: next.text, from: next.text.startsWith(before) ? before.length : before.trimEnd().length, to: next.caret });
	}

	/** Before the first word the place is wherever the cursor stands. */
	startAt(from: number, to: number): void {
		if (this.told.trim()) return;
		const { text } = this;
		Object.assign(this.original, { text, from, to });
		this.place = { before: text.slice(0, from), after: text.slice(to), replaced: text.slice(from, to) };
		this.live = { from, to };
		this.began = from;
		this.corrected = false;
	}

	private put(next: { text: string } & Span): boolean {
		const longer = next.text.length - this.text.length;
		for (const span of this.typed ? [...this.earlier, this.typed] : this.earlier) if (span.from >= this.live.to) { span.from += longer; span.to += longer; }
		this.live = { from: next.from, to: next.to };
		const changed = next.text !== this.text;
		this.text = next.text;
		return changed;
	}

	/** Words behind some that stand: their capitals are the listener's own, and only their first mark may be one too many. */
	private goOn(rest: string): { text: string; caret: number } {
		const { before, after } = this.place;
		const marks = /^[^\p{L}\p{N}]*/u.exec(rest)![0];
		const said = this.moved || /[.,;:!?…]\s*$/.test(before) ? rest.replace(/^[^\S\n]*[.,;:!?…]+/, "") : rest;
		if (!said.trim() && !said.includes("\n")) return { text: before + after, caret: before.length };
		// In the middle of what was told: a capital there is a name's.
		return this.fit({ before, after, goesOn: !/[.!?…\n]/.test(marks) }, said);
	}

	/**
	 * The person changed the field; `caret` is where their cursor stands.
	 * "over": the dictated words were all taken out, by them or by sending.
	 */
	changed(now: string, caret: number): "goes on" | "over" {
		const was = this.text;
		if (now === was) return "goes on";
		const heard = this.told.trim() !== "";
		if (!now.trim() && heard) return "over";
		// What changed, by the ends that stayed; the cursor tells which of two like letters is new.
		let end = 0;
		while (end < was.length && end < now.length - caret && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
		let from = 0;
		while (from < was.length - end && from < now.length - end && was[from] === now[from]) from++;
		const to = was.length - end;
		const put = now.length - end;
		const longer = now.length - was.length;
		const shift = (at: number, behind: boolean) => (at >= to && (behind || at > from) ? at + longer : Math.min(at, from));

		if (to > this.live.from || (from === to && to === this.live.to)) {
			// At or in the live words: they stand up to the end of the word that was touched.
			const next = wordEnd(now, put);
			const reaches = next - longer;
			if (heard && reaches >= this.live.from && from <= this.live.to) {
				const all = reaches >= this.live.to;
				const standing = afterLetters(this.told, lettersIn(this.told.slice(0, standsUntil(this.told, this.stands))) + lettersIn(was.slice(this.live.from, all ? this.live.to : reaches)));
				this.stands = all ? this.told : this.told.slice(0, standing);
				this.moved = false;
				this.place = { before: now.slice(0, next), after: all ? now.slice(next) : now.slice(this.live.to + longer) };
				this.live = { from: next, to: all ? next : this.live.to + longer };
			} else if (from > this.live.to) this.place = { ...this.place, after: now.slice(this.live.to) };
			else {
				// Nothing said yet: the words come behind what was typed.
				this.place = { before: now.slice(0, put), after: now.slice(put) };
				this.live = { from: put, to: put };
				this.began = put;
			}
		} else {
			this.place = { ...this.place, before: now.slice(0, this.live.from + longer) };
			this.live = { from: this.live.from + longer, to: this.live.to + longer };
		}
		if (heard) this.began = shift(this.began, true);
		for (const span of this.earlier) { span.from = shift(span.from, true); span.to = shift(span.to, false); }
		this.typed = this.typed && to === this.typed.to && from >= this.typed.from ? { from: this.typed.from, to: put } : from < put ? { from, to: put } : null;
		this.text = now;
		this.corrected = true;
		return "goes on";
	}

	/**
	 * Someone begins to speak again. The words go on where they were, unless
	 * the person wrote new words at the end of a line elsewhere, and their
	 * cursor waits right behind them: a word put into a sentence is a
	 * correction, one more line is where they are now.
	 */
	speaksAgain(caret: number): void {
		const { typed, live, text } = this;
		if (!typed || typed.to !== caret || typed.to === live.to || !this.told.trim()) return;
		if (!/^[^\S\n]*(?:\n|$)/.test(text.slice(caret)) || !/(?<![\p{L}\p{N}])[\p{L}\p{N}]{2,}/u.test(text.slice(typed.from, caret)) || LETTER.test(text[typed.from - 1] ?? "")) return;
		if (typed.from >= live.from && typed.from <= live.to) return;
		this.earlier.push({ from: this.began, to: live.to });
		this.stands = this.told;
		this.moved = true;
		this.place = { before: text.slice(0, caret), after: text.slice(caret) };
		this.live = { from: caret, to: caret };
		this.began = caret;
	}

	/** The field without the dictated words, and what they had replaced back in its place. */
	takenBack(): TakenBack {
		const own = this.text.slice(this.began, this.live.to);
		const spans = [...this.earlier, { from: this.began, to: this.live.to }].filter((span) => span.to > span.from).sort((a, b) => a.from - b.from);
		const words = spans.length > 1 ? spans.map((span) => this.text.slice(span.from, span.to).trim()).join("\n") : own.trim();
		if (!this.corrected) return { ...this.original, words, at: this.original.from };
		if (!this.told.trim() || spans.length === 0) return { text: this.text, from: this.live.from, to: this.live.to, words: "", at: this.live.from };
		let text = this.text;
		for (const { from, to } of [...spans].reverse()) {
			// The space that parted them from what follows goes too.
			const behind = from > 0 && /\s/.test(text[from - 1]) && text[to] === " " ? to + 1 : to;
			text = text.slice(0, from) + (from === (this.earlier[0]?.from ?? this.began) ? this.original.text.slice(this.original.from, this.original.to) : "") + text.slice(behind);
		}
		const at = spans[0].from;
		return { text, from: at, to: at + this.original.to - this.original.from, words, at };
	}
}
