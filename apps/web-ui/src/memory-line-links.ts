// History's row for a delete or a kept part asked in the chat leads to its line under that answer (forgotten-notes-row.tsx)
// while the line is on the page: each line names itself here by its key (forgottenRowKey) while it shows, and a row
// that finds it asks it to come into view, opened. A row whose line is not on the page is plain words.

const shown = new Map<string, () => void>();
const listeners = new Set<() => void>();
const tell = () => { for (const listener of [...listeners]) listener(); };

/** A line on the page names itself; returns what takes it off again. */
export function showMemoryLine(key: string, reveal: () => void): () => void {
	shown.set(key, reveal);
	tell();
	return () => {
		if (shown.get(key) !== reveal) return;
		shown.delete(key);
		tell();
	};
}

export function memoryLineShown(key: string): boolean {
	return shown.has(key);
}

/** Brings the line into view, opened; false where it is not on the page. */
export function revealMemoryLine(key: string): boolean {
	const reveal = shown.get(key);
	reveal?.();
	return reveal !== undefined;
}

/** Called each time a line comes onto the page or leaves it; returns the unsubscribe. */
export function onMemoryLines(listener: () => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}
