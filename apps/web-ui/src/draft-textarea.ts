/**
 * Keeps a controlled textarea's draft out of the page's own text. React copies
 * each change into `defaultValue`, which replaces the textarea's text node, and
 * the browser then works out every `:has()` rule again from the top of the
 * page: at each letter, all of a long chat. With the draft read back as the
 * default, React finds nothing to copy.
 */
export function keepDraftOutOfPage(box: HTMLTextAreaElement): void {
	Object.defineProperty(box, "defaultValue", { configurable: true, get: () => box.value, set: () => undefined });
}

/** What a box was last fitted to: handed back to the next fitBox. */
export interface FittedBox {
	words: string;
	width: number;
}

/**
 * Makes a box as tall as its words, at most `most` pixels. Words added at the end never make the text shorter, so the
 * box is then measured as it stands: a height of "auto" lays out the chat around it, at every letter.
 */
export function fitBox(box: HTMLTextAreaElement, before: FittedBox | null, most = Infinity): FittedBox {
	const now = { words: box.value, width: box.clientWidth };
	const addedAtEnd = before !== null && before.words !== "" && now.words.startsWith(before.words) && before.width === now.width;
	if (addedAtEnd && box.scrollHeight <= box.clientHeight) return now;
	// What stands around it keeps its height meanwhile: with the box low for a moment the chat above slid away from its end, as if the person had moved it.
	const around = addedAtEnd ? null : box.parentElement, held = around?.style.minHeight ?? "";
	if (around) around.style.minHeight = `${around.offsetHeight}px`;
	if (!addedAtEnd) box.style.height = "auto";
	// The border counts in the height (border-box), so a box as tall as its text shows no scrollbar until the cap.
	box.style.height = `${Math.min(box.scrollHeight + box.offsetHeight - box.clientHeight, most)}px`;
	if (around) around.style.minHeight = held;
	return now;
}
