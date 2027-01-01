const STEP_MS = 250;

/**
 * Takes a notice away after `ms` on screen: its time stands still while the
 * window is hidden or the pointer or the keyboard is on a notice. At `end` (a
 * moment, as Date.now() counts) it goes in any case: what it offers has run out.
 * Returns the way to call it off.
 */
export function noticeTimeout(gone: () => void, ms: number, end = Infinity): () => void {
	let left = ms;
	const timer = window.setInterval(() => {
		if (Date.now() < end && (document.hidden || document.querySelector(":is(.room-toast, .room-asks-note.is-shown):is(:hover, :focus-within)"))) return;
		left -= STEP_MS;
		if (left > 0 && Date.now() < end) return;
		window.clearInterval(timer);
		gone();
	}, STEP_MS);
	return () => window.clearInterval(timer);
}
