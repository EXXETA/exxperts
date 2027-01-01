import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { chooseKey, giveBack, isOwn, type OwnKeyAct, ownKeyWords, useOwnKeys } from "../own-keys";
import { historyKeyWords } from "../history-arrows";
import { inSmallWindow, shell } from "../desktop/shell";
import { CloseIcon } from "./icons";
import { roomKeyWords } from "../sidebar-room-keys";
import { chordEnter, chordHeld, chordWords, isMacPlatform, isTouchScreen } from "../platform";

/**
 * Every key the app has, as this computer writes it: ⌘ on a Mac, Ctrl
 * elsewhere. A row names only a key that works today; a new key adds its row
 * here with its code. Each key is its own cap; keys that do the same are
 * alternatives ("or"), keys for different actions are listed in the order the
 * row names the actions.
 */
type KeyRow = { what: string; keys: string[]; or?: boolean; /** The person may give it other keys (own-keys.ts). */ own?: OwnKeyAct };
const own = (what: string, act: OwnKeyAct): KeyRow => ({ what, keys: [ownKeyWords(act)], own: act });
/** The keys in headed sections: those that work on every screen, then those inside a room. */
function keySections(): Array<{ heading: string; rows: KeyRow[] }> {
	const enter = isMacPlatform() ? "↵" : "Enter";
	const sendNow = chordEnter();
	const historyKeys = historyKeyWords();
	const roomKeys = roomKeyWords();
	// A window of one room has no sidebar and no other place to go to.
	const inApp = (...rows: KeyRow[]) => (inSmallWindow() ? [] : rows);
	return [
		{
			heading: "General",
			rows: [
				own("Find a room, a note or a message", "find"),
				own("New room", "newRoom"),
				...inApp(
					own("Show the sidebar, or hide it", "sidebar"),
					{ what: "Room above, room below", keys: roomKeys.neighbours },
					{ what: "A room by its number, shown while you hold the key", keys: roomKeys.numbers },
					{ what: "Move a room up or down, from its row", keys: isMacPlatform() ? ["⌥⇧↑", "⌥⇧↓"] : ["Alt+Shift+Up", "Alt+Shift+Down"] },
				),
				own("To the message box", "chat"),
				{ what: "Settings", keys: [chordWords(",")] },
				{ what: "Shortcuts", keys: [chordWords("/")] },
				...(historyKeys ? inApp({ what: "Back, Forward", keys: historyKeys }) : []),
				...(shell() ? [{ what: "The room in a window of its own, and back", keys: [chordWords("N", true)] }] : []),
				...(shell() && document.documentElement.classList.contains("desktop-app-win") ? [{ what: "Menus", keys: ["Alt"] }] : []),
			],
		},
		{
			heading: "In rooms",
			rows: [
				{ what: "Send, or queue it while the room answers", keys: [enter] },
				{ what: "New line", keys: [isMacPlatform() ? "⇧↵" : "Shift+Enter"] },
				own("Reply to the marked words, or to the last answer", "reply"),
				own("Ask on the side, about the marked words or the chat", "side"),
				{ what: "Send now, stopping the answer", keys: [sendNow] },
				{ what: "Stop the answer", keys: ["Esc"] },
				{ what: "Say yes to the room's question", keys: [sendNow] },
				{ what: "Say no to the room's question", keys: ["Esc"] },
				own("Show the panel beside the chat, or hide it", "panel"),
				{ what: "To the web page in the browser, and out of it again", keys: [chordWords(".")] },
				{ what: "This room's settings", keys: [chordWords(",", true)] },
				{ what: "In a diagram: zoom in, zoom out, actual size, fit", keys: ["+", "−", "0", "F"] },
			],
		},
		{
			heading: "Writing in a file",
			rows: [
				{ what: "Bold, italic, a link", keys: [chordWords("B"), chordWords("I"), chordWords("K", true)] },
				{ what: "Bullets, numbers, a checklist", keys: [chordWords("8", true), chordWords("7", true), chordWords("9", true)] },
				{ what: "Save", keys: [chordWords("S")] },
				{ what: "Done", keys: ["Esc"] },
			],
		},
	];
}

// Windows with keys of their own: a confirm dialog's Enter, a list's arrows,
// a popover or a menu with its own keys (Reasoning effort, the room order),
// the diagram viewer's letters. The chord does not open the list over them.
// Over anything else (Settings, a full screen) it opens, and
// the window takes every Esc before what is behind it (KeysList).
export const TAKES_KEYS = [
	'[role="alertdialog"]',
	'[role="listbox"]',
	'[role="dialog"]:not([aria-modal="true"])',
	'[role="menu"]',
	".mermaid-viewer-overlay",
].join(", ");

// While a row waits for its new keys, Esc leaves them as they are and the window stays.
let takesNewKeys = false;
// One window for the whole page: Shortcuts in Settings and the chord both open it.
let shown = false;
// A key from a hardware keyboard has been pressed since the page loaded: on a touch screen, Help offers Shortcuts from then on.
let keyboardUsed = false;
const listeners = new Set<() => void>();
const notify = () => {
	for (const listener of [...listeners]) listener();
};
function setShown(next: boolean): void {
	if (shown === next) return;
	shown = next;
	notify();
}
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};
const isShown = () => shown;
const isKeyboardUsed = () => keyboardUsed;

// Keys an on-screen keyboard does not send: Esc, the arrows, and Shift, Alt,
// Ctrl or ⌘ pressed alone (as before a capital letter on a hardware keyboard).
const HARDWARE_ONLY_KEYS = new Set(["Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Shift", "Alt", "Control", "Meta"]); // not shown

/**
 * Whether a key press came from a hardware keyboard. An on-screen keyboard
 * fires key presses too, but only into the field it types in, and it has no
 * ⌘, Ctrl, Esc or arrows: typing a message on a phone is not a keyboard.
 * Letters typed into a field cannot tell the two apart, so they never count.
 */
function fromHardwareKeyboard(event: KeyboardEvent): boolean {
	if (event.isComposing) return false;
	if (event.metaKey || event.ctrlKey || HARDWARE_ONLY_KEYS.has(event.key)) return true;
	const target = event.target;
	return !(target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select")));
}

/**
 * Whether Help offers Shortcuts: always with a mouse; on a touch screen, whose
 * keys most people cannot press, only once a hardware keyboard is used, as on
 * a tablet with one.
 */
export function useShortcutsOffered(): boolean {
	const used = useSyncExternalStore(subscribe, isKeyboardUsed, isKeyboardUsed);
	return used || !isTouchScreen();
}

/** Opens the Shortcuts window (Help › Shortcuts in the sidebar's small menu). */
export function openShortcuts(): void {
	setShown(true);
}

/**
 * The Shortcuts window, mounted once for the whole app. ⌘/ on a Mac, Ctrl+/
 * elsewhere, opens it from any screen. The key is matched by the character it
 * types, since / needs Shift on German and Spanish keyboards. Esc or the same
 * key closes it, and the focus goes back where it was.
 *
 * While it is open it owns Esc and the focus, whatever is behind it: Esc is
 * taken in the window's capture phase, before any other listener (several
 * screens listen for Esc on their own, outside the shared Esc stack), and a
 * step that asks behind it cannot take the focus, or the next Esc would
 * answer that question unseen. Only a confirm dialog draws above it, and its
 * keys and focus stay its own.
 */
export function KeysList() {
	const open = useSyncExternalStore(subscribe, isShown, isShown);
	const closeRef = useRef<HTMLButtonElement>(null);
	const dialogRef = useRef<HTMLDivElement>(null);
	const listRef = useRef<HTMLTableElement>(null);
	useOwnKeys();
	// The row whose new keys are waited for, and what was wrong with the last ones pressed.
	const [asks, setAsks] = useState<{ act: OwnKeyAct; says?: string } | null>(null);
	const asked = open ? asks?.act : undefined;
	useEffect(() => {
		if (!asked) return;
		const rows = keySections().flatMap((section) => section.rows);
		// On the window, before every other listener and before the window's own Esc: what is pressed now is an answer here.
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Tab") { setAsks(null); return; }
			event.preventDefault();
			event.stopImmediatePropagation();
			if (event.repeat || event.isComposing) return;
			if (event.key === "Escape") { setAsks(null); return; }
			const says = chooseKey(asked, event, (act) => rows.find((row) => row.own === act)?.what ?? "");
			if (says !== null) setAsks(says === undefined ? null : { act: asked, says });
		};
		takesNewKeys = true;
		window.addEventListener("keydown", onKey, true);
		return () => { takesNewKeys = false; window.removeEventListener("keydown", onKey, true); };
	}, [asked]);
	useEffect(() => { if (!open) setAsks(null); }, [open]);
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (!chordHeld(event) || event.altKey || event.key !== "/" || event.repeat || event.isComposing) return;
			if (!shown && document.querySelector(TAKES_KEYS)) return;
			event.preventDefault();
			setShown(!shown);
		};
		const noteKeyboard = (event: KeyboardEvent) => {
			if (keyboardUsed || !fromHardwareKeyboard(event)) return;
			keyboardUsed = true;
			notify();
		};
		document.addEventListener("keydown", onKey);
		// Captured, so a key another listener stops still counts.
		document.addEventListener("keydown", noteKeyboard, true);
		return () => {
			document.removeEventListener("keydown", onKey);
			document.removeEventListener("keydown", noteKeyboard, true);
		};
	}, []);
	useEffect(() => {
		if (!open) return;
		const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		// The part that scrolls, so the arrows, Page Down and End work from the start.
		listRef.current?.focus();
		const inConfirm = (target: EventTarget | null) => target instanceof Element && !!target.closest('[role="alertdialog"]');
		const ownEscape = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || takesNewKeys || inConfirm(event.target)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			setShown(false);
		};
		const keepFocus = (event: FocusEvent) => {
			if (inConfirm(event.target) || dialogRef.current?.contains(event.target as Node)) return;
			listRef.current?.focus();
		};
		window.addEventListener("keydown", ownEscape, true);
		document.addEventListener("focusin", keepFocus);
		return () => {
			window.removeEventListener("keydown", ownEscape, true);
			document.removeEventListener("focusin", keepFocus);
			// What it was opened from has gone since: back to Settings in the sidebar.
			(before?.isConnected ? before : document.querySelector<HTMLElement>(".sidebar-config-gear"))?.focus();
		};
	}, [open]);
	if (!open) return null;
	return (
		<div className="help-overlay keys-list-overlay" onClick={() => setShown(false)}>
			<div ref={dialogRef} tabIndex={-1} className="help-modal keys-list" role="dialog" aria-modal="true" aria-label="Shortcuts" onClick={(event) => event.stopPropagation()}>
				<div className="help-head">
					<h2>Shortcuts</h2>
					<button ref={closeRef} className="rs-btn rs-btn-icon" onClick={() => setShown(false)} aria-label="Close"><CloseIcon size={16} /></button>
				</div>
				<p className="keys-list-line">Press the keys in a row to change them. Enter and Esc stay as they are.</p>
				<table ref={listRef} tabIndex={-1} className="keys-list-table">
					{/* One row group per section; its heading cell names the rows under it for a screen reader. */}
					{keySections().map(({ heading, rows }) => (
						<tbody key={heading}>
							<tr className="keys-list-section">
								<th scope="rowgroup" colSpan={2}>{heading}</th>
							</tr>
							{rows.map(({ what, keys, or, own: act }) => (act ? (
								<tr key={what}>
									<td>
										{what}
										{asks?.act === act && <small role="status">{asks.says ?? "Press the new keys. Esc leaves them as they are."}</small>}
									</td>
									<td>
										{isOwn(act) && asks?.act !== act && <button type="button" className="keys-list-back" aria-label={`Give “${what}” its first keys back`} onClick={() => giveBack(act)}>Set back</button>}
										<button type="button" className="keys-list-own" aria-label={`Change the keys for “${what}”, now ${keys[0]}`} aria-pressed={asks?.act === act} title="Change" onClick={() => setAsks(asks?.act === act ? null : { act })} onBlur={() => setAsks((now) => (now?.act === act ? null : now))}><kbd>{asks?.act === act ? "…" : keys[0]}</kbd></button>
									</td>
								</tr>
							) : (
								<tr key={what}>
									<td>{what}</td>
									<td>
										{/* "or" stays with the cap before it, so a wrapped row never starts with it. */}
										{keys.map((key, at) => (
											<Fragment key={key}>
												{at > 0 && " "}
												<span>
													<kbd>{key}</kbd>
													{or && at < keys.length - 1 && " or"}
												</span>
											</Fragment>
										))}
									</td>
								</tr>
							)))}
						</tbody>
					))}
				</table>
			</div>
		</div>
	);
}
