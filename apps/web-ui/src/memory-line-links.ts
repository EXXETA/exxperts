// History's row for a delete or a kept part asked in the chat leads to its line under that answer (forgotten-notes-row.tsx)
// while the line is on the page: each line names itself here by its key (forgottenRowKey) while it shows, and a row
// that finds it asks it to come into view, opened, and offers the line's own Undo: the deleted words are kept only in that
// answer, never in History. A row whose line is not on the page is plain words.

// A learn's line names itself too (learnedLineKey), so a note in the panel leads to the message it was learned from.

/** The mark that names a learn's line in the chat. */
export const learnedLineKey = (saveId: string): string => `learned:${saveId}`;

const shown = new Map<string, { readonly reveal: () => void; readonly undo?: () => Promise<void> }>();
const listeners = new Set<() => void>();
const tell = () => { for (const listener of [...listeners]) listener(); };

/** A line on the page names itself, with its Undo while it offers one; returns what takes it off again. */
export function showMemoryLine(key: string, reveal: () => void, undo?: () => Promise<void>): () => void {
	const line = { reveal, ...(undo ? { undo } : {}) };
	shown.set(key, line);
	tell();
	return () => {
		if (shown.get(key) !== line) return;
		shown.delete(key);
		tell();
	};
}

export function memoryLineShown(key: string): boolean {
	return shown.has(key);
}

/** Brings the line into view, opened; false where it is not on the page. */
export function revealMemoryLine(key: string): boolean {
	const line = shown.get(key);
	line?.reveal();
	return line !== undefined;
}

/** The line's own Undo; undefined where the line offers none or is not on the page. */
export function memoryLineUndo(key: string): (() => Promise<void>) | undefined {
	return shown.get(key)?.undo;
}

/** Called each time a line comes onto the page or leaves it; returns the unsubscribe. */
export function onMemoryLines(listener: () => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}
