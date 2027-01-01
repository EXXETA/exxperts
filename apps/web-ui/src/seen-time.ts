/**
 * A limit in time that counts only while the page can be seen, and begins anew each time it can be again. A computer all
 * but stops a page behind other windows, and what it waits for there isn't late, only asleep. Gives back what ends it.
 */
export function whenLate(ms: number, late: () => void): () => void {
	let timer = 0;
	const look = () => {
		window.clearTimeout(timer);
		if (document.visibilityState === "visible") timer = window.setTimeout(() => { stop(); late(); }, ms);
	};
	const stop = () => {
		window.clearTimeout(timer);
		document.removeEventListener("visibilitychange", look);
	};
	document.addEventListener("visibilitychange", look);
	look();
	return stop;
}
