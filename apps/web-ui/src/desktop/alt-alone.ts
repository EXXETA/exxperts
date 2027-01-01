// Alt pressed and let go on its own, as in every Windows program: it opens the menus (app-menu-button.tsx). Held for a
// room's number, or under a dialog, it doesn't.

/** Calls `does` for each such press in this page. Returns what stops it. */
export function onAltAlone(does: () => void): () => void {
	let alone = 0;
	const down = (event: KeyboardEvent) => { alone = event.key === "Alt" && !event.ctrlKey && !event.shiftKey ? alone || event.timeStamp : 0; };
	const up = (event: KeyboardEvent) => {
		if (event.key !== "Alt") return;
		const short = alone > 0 && event.timeStamp - alone < 450;
		alone = 0;
		if (!short || document.querySelector('[aria-modal="true"]:not(.rooms-sidebar), [role="alertdialog"]')) return;
		event.preventDefault();
		does();
	};
	const rest = () => { alone = 0; };
	document.addEventListener("keydown", down, true);
	document.addEventListener("keyup", up, true);
	document.addEventListener("pointerdown", rest, true);
	window.addEventListener("blur", rest);
	return () => { document.removeEventListener("keydown", down, true); document.removeEventListener("keyup", up, true); document.removeEventListener("pointerdown", rest, true); window.removeEventListener("blur", rest); };
}
