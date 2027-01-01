/**
 * Many open AIs write their thinking into the answer itself, as
 * `<think>…</think>` before the first word, and not every server takes it out.
 * Left there, the thoughts are shown as the answer, are read aloud, and end up
 * in names and summaries made from it.
 *
 * Only a tag that opens the answer counts. One further down is something the
 * answer is about, such as a piece of code, and stays.
 */
const OPENING = /^\s*<(think|thinking)>\s*/i;
/** Whitespace and the beginning of an opening tag: the next piece decides. */
const MAY_OPEN = /^\s*(?:<(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?)?)?)?)?$/i;

export interface SplitAnswer {
	thinking: string;
	text: string;
}

export class LeadingThinkSplitter {
	private state: "start" | "inside" | "closed" | "answer" = "start";
	private held = "";
	private closing = "";
	private thought = false;

	push(delta: string): SplitAnswer {
		if (this.state === "answer") return { thinking: "", text: delta };
		this.held += delta;
		let thinking = "";
		if (this.state === "start") {
			const opening = OPENING.exec(this.held);
			if (!opening) {
				if (MAY_OPEN.test(this.held)) return { thinking: "", text: "" };
				return { thinking: "", text: this.release() };
			}
			this.closing = `</${opening[1]!.toLowerCase()}>`;
			this.held = this.held.slice(opening[0].length);
			this.state = "inside";
		}
		if (this.state === "inside") {
			if (!this.thought) this.held = this.held.trimStart();
			const end = this.held.toLowerCase().indexOf(this.closing);
			if (end === -1) {
				// The last characters may be the beginning of the closing tag.
				const keep = this.partOfClosing();
				thinking = this.held.slice(0, this.held.length - keep);
				this.held = this.held.slice(this.held.length - keep);
				if (thinking) this.thought = true;
				return { thinking, text: "" };
			}
			thinking = this.held.slice(0, end);
			this.held = this.held.slice(end + this.closing.length);
			this.state = "closed";
		}
		// The empty lines between the thinking and the answer belong to neither.
		this.held = this.held.trimStart();
		return { thinking, text: this.held ? this.release() : "" };
	}

	/** What was still held back when the answer ended. */
	flush(): SplitAnswer {
		const inside = this.state === "inside";
		const rest = this.release();
		return inside ? { thinking: rest, text: "" } : { thinking: "", text: rest };
	}

	private release(): string {
		const text = this.held;
		this.held = "";
		this.state = "answer";
		return text;
	}

	private partOfClosing(): number {
		const held = this.held.toLowerCase();
		for (let length = Math.min(held.length, this.closing.length - 1); length > 0; length--) {
			if (this.closing.startsWith(held.slice(-length))) return length;
		}
		return 0;
	}
}
