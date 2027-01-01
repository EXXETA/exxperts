// The person came back to the app, from another program or from a file's preview.

/** Long enough for the press that brought the person back to begin, and once let go, to be answered. */
const PRESS_MS = 200;
/** Calls `does` when the person comes back to the app, never in the middle of the press that brings them: what it changes on the page would take the button away under it. */
export function onCameBack(does: () => void): () => void {
	let timer = 0, pressed = false;
	const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(() => { if (pressed) return soon(); timer = 0; does(); }, PRESS_MS); };
	const down = () => { pressed = true; };
	const up = () => { pressed = false; if (timer) soon(); };
	const shown = () => { if (document.visibilityState === "visible") soon(); };
	window.addEventListener("pointerdown", down, true);
	for (const end of ["pointerup", "pointercancel"]) window.addEventListener(end, up, true);
	window.addEventListener("focus", soon);
	document.addEventListener("visibilitychange", shown);
	return () => {
		window.clearTimeout(timer);
		window.removeEventListener("pointerdown", down, true);
		for (const end of ["pointerup", "pointercancel"]) window.removeEventListener(end, up, true);
		window.removeEventListener("focus", soon);
		document.removeEventListener("visibilitychange", shown);
	};
}
