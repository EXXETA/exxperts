import { useEffect } from "react";
import { escapeLayerOpen } from "../components/use-escape-key";
import { CloseIcon, ExpandIcon } from "../components/icons";
import { chordWords } from "../platform";
import { shell } from "./shell";

/** What takes Esc for itself, beside all that closes on it (use-escape-key.ts): an open menu or window, and a question of the room, where it says no. */
const TAKES_ESC = '[aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .ask-panel';

/**
 * The app as the small window shows it: one room's chat and nothing around it. Esc closes what is open in it, a file say, then the window itself, and an answer on its way
 * goes on in the room; in the app's own window the same key would stop it.
 */
export function useSmallWindow(on: boolean): void {
	useEffect(() => {
		if (!on) return;
		document.documentElement.classList.add("small-window");
		document.documentElement.classList.remove("desktop-app-mac", "desktop-app-win");
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !event.isComposing && !escapeLayerOpen() && !document.querySelector(TAKES_ESC)) {
				event.preventDefault();
				event.stopPropagation();
				shell()?.ask.close();
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [on]);
}

/** The small window's own two marks, in the place of a room's menu. */
export function SmallWindowActions({ roomId }: { roomId: string }) {
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key.toLowerCase() !== "o" || event.shiftKey || event.altKey || !(event.metaKey || event.ctrlKey)) return;
			event.preventDefault();
			shell()?.ask.openInApp(roomId);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [roomId]);
	return (
		<>
			<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title={`Open in exxperts (${chordWords("O")})`} aria-label="Open in exxperts" onClick={() => shell()?.ask.openInApp(roomId)}><ExpandIcon /></button>
			<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title="Close (Esc)" aria-label="Close" onClick={() => shell()?.ask.close()}><CloseIcon /></button>
		</>
	);
}
