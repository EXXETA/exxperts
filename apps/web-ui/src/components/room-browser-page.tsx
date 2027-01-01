// The page itself in the Browser tab: its live picture at the size the tab has,
// the person's hand and keyboard on it, and the room's own pointer over it.

import { type ClipboardEvent, type KeyboardEvent, type MouseEvent, type TouchEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BrowserView, PersonInput, RoomPointer } from "../../../web-server/src/room-browser/room-browser";
import { chordHeld, chordWords } from "../platform";
import type { PagePicture } from "../room-browser-live";
import { askPanelChord } from "./ask-panel";
import { t } from "../words";

/** Between two moves of the pointer sent to the page. */
const MOVE_EVERY_MS = 40;
const FIT_AFTER_MS = 140;
/** Below this width a page is laid out a little wider and drawn a little smaller: a narrow panel then shows a tablet's page, not a phone's. */
const ROOMY_WIDTH = 900;
const SMALLEST_ZOOM = 0.8;

/**
 * Where the keyboard is. `on` the page: Tab goes past it, and only Enter or typing goes in, so nobody takes it from the
 * room by walking by. `in` it: the page has every key but the one that leads out (chordWords(PAGE_KEY)). `pressed`: in
 * it too, by the mouse, which needs no word about keys.
 */
export type PageKeys = "on" | "in" | "pressed" | null;
/** With Cmd/Ctrl: out of the page to the button under it, and back. Websites have no use for it, unlike Escape, which closes their own windows. */
export const PAGE_KEY = ".";

/** Keys the page gets by their name; everything a person types comes as text through the hidden field. */
const NAMED_KEYS = new Set(["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]); // not shown

/** Draws only the newest picture: one that comes while another is still being read waits, and the one after it takes its place. */
export function pictureDrawer(canvas: () => HTMLCanvasElement | null, drawn: (picture: PagePicture) => void): (jpeg: PagePicture) => void {
	let next: PagePicture | null = null;
	let drawing = false;
	return (jpeg) => {
		next = jpeg;
		if (drawing) return;
		drawing = true;
		void (async () => {
			while (next) {
				// Taken before it is read: one that comes meanwhile is then drawn after it, not lost.
				const newest: PagePicture = next;
				next = null;
				const picture = await createImageBitmap(newest).catch(() => null);
				const onto = canvas();
				if (!picture || !onto) continue;
				if (onto.width !== picture.width || onto.height !== picture.height) [onto.width, onto.height] = [picture.width, picture.height];
				onto.getContext("2d")?.drawImage(picture, 0, 0);
				picture.close();
				drawn(newest);
			}
			drawing = false;
		})();
	};
}

/** The colour at the foot of the picture; none before there is one. */
function edgeColour(canvas: HTMLCanvasElement): string {
	const [red, green, blue, filled] = canvas.getContext("2d")?.getImageData(4, Math.max(0, canvas.height - 2), 1, 1).data ?? [];
	return filled ? `rgb(${red} ${green} ${blue})` : "";
}

/** How much smaller than its own size a page is drawn in a panel this wide. */
const zoomAt = (width: number): number => Math.max(SMALLEST_ZOOM, Math.min(1, width / ROOMY_WIDTH));

/** What the page itself asks, "Are you sure?" and the like: the browser's own box for it is no part of the picture, and the page stands still until it is answered. */
const AFTER_ALL = "Send this after all?";
export function PageAsks({ asks, site, onAnswer }: { asks: NonNullable<BrowserView["pageAsks"]>; site: string; onAnswer: (yes: boolean, text: string) => void }) {
	const [text, setText] = useState(asks.value);
	const tells = asks.type === "alert";
	// The app's own question: the page sends what the person said no to when the room wanted it. Enter may still be the press that led here, so it isn't on the yes.
	const refused = asks.type === "refused";
	return (
		<div className="browser-asks">
			<form role="alertdialog" aria-label={refused ? AFTER_ALL : t("{site} says", { site })} onSubmit={(event) => { event.preventDefault(); onAnswer(true, text); }} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onAnswer(tells, text); } }}>
				<h3>{refused ? AFTER_ALL : t("{site} says", { site })}</h3>
				<p>{refused ? `${asks.message ? `You said no when the room wanted to press “${asks.message}”.` : "You said no when the room wanted this."} What you pressed now sends the same to ${site}.` : asks.message}</p>
				{asks.type === "prompt" && <input aria-label="Your answer" autoFocus value={text} onChange={(event) => setText(event.target.value)} />}
				<div>
					{!tells && <button type="button" className="rs-btn" autoFocus={refused} onClick={() => onAnswer(false, text)}>{refused ? "Don't send" : "Cancel"}</button>}
					<button type="submit" className="rs-btn rs-btn-primary" autoFocus={asks.type !== "prompt" && !refused}>{refused ? "Send it" : "OK"}</button>
				</div>
			</form>
		</div>
	);
}

export function BrowserPage({ view, roomName, pointer, canvas, typing, keys, onKeys, there, mayUse, roomWorks, glows, onInput, onFit, onTakeOver, onCopy, children }: {
	view: BrowserView;
	/** The field that holds the keyboard for the page. */
	typing: React.RefObject<HTMLTextAreaElement>;
	keys: PageKeys;
	onKeys: (keys: PageKeys) => void;
	/** A page shows: Tab stops at it. Not at the start, nor under a list. */
	there: boolean;
	/** Stands beside its pointer. */
	roomName: string;
	/** The room's pointer as room-browser-moves.ts plays it. */
	pointer: RoomPointer | null;
	canvas: React.RefObject<HTMLCanvasElement>;
	mayUse: boolean;
	/** The room is in the middle of something here: a press takes the page over and does nothing else on it. */
	roomWorks: boolean;
	/** It works and waits for nobody: the edge of the page shows it. */
	glows: boolean;
	onInput: (...inputs: PersonInput[]) => void;
	onFit: (width: number, height: number, sharpness: number) => void;
	onTakeOver: () => void;
	/** The words the person has marked on the page. */
	onCopy: () => Promise<string>;
	children?: React.ReactNode;
}) {
	const stage = useRef<HTMLDivElement>(null);
	const lastMove = useRef(0);
	const pressed = useRef<{ x: number; y: number; at: number; clicks: number } | null>(null);
	const touched = useRef<{ x: number; y: number } | null>(null);
	/** The person's own press, shown at once: the page may answer it only seconds later. */
	const [hand, setHand] = useState<{ x: number; y: number; at: number } | null>(null);
	const [room, setRoom] = useState<{ width: number; height: number } | null>(null);

	// The page is as large as the place it has here, and follows it.
	const fit = useRef(onFit);
	const fills = useRef(true);
	fit.current = onFit;
	useLayoutEffect(() => {
		const node = stage.current;
		if (!node) return;
		// Known before it is drawn: the watcher below says it only after that, and the page stood a quarter larger for a moment.
		if (node.clientWidth >= 40 && node.clientHeight >= 40) setRoom({ width: node.clientWidth, height: node.clientHeight });
		let timer: number | undefined;
		let first = true;
		const measure = () => {
			const [width, height] = [node.clientWidth, node.clientHeight];
			if (width < 40 || height < 40) return;
			setRoom({ width, height });
			// Until the page is laid out anew, what the picture doesn't reach has the page's colour, not a dark band.
			node.style.backgroundColor = canvas.current ? edgeColour(canvas.current) : "";
			window.clearTimeout(timer);
			const zoom = zoomAt(width);
			timer = window.setTimeout(() => fit.current(width / zoom, height / zoom, window.devicePixelRatio * zoom), first ? 0 : FIT_AFTER_MS);
			first = false;
		};
		const watch = new ResizeObserver(measure);
		watch.observe(node);
		// The page follows the app into its dark look and back.
		const looks = new MutationObserver(measure);
		looks.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
		// Another window or a phone that showed the page meanwhile left it at its own size. The one the person turns to has it at
		// its size again: on their coming back only, or two open windows would take it from each other for ever.
		const again = () => {
			if (!fills.current) measure();
		};
		window.addEventListener("focus", again);
		node.addEventListener("pointerenter", again);
		return () => {
			window.removeEventListener("focus", again);
			node.removeEventListener("pointerenter", again);
			watch.disconnect();
			looks.disconnect();
			window.clearTimeout(timer);
		};
	}, []);

	// The room goes on with a page the person was in: their next key must not take it back unasked.
	useEffect(() => {
		if (roomWorks && document.activeElement === typing.current) onKeys("on");
	}, [roomWorks]);

	const { size } = view;
	// Laid out for this width and only too tall, as the line under it comes: its last lines are covered until it is laid out
	// anew. Made smaller for that moment, the whole page jumped.
	const across = room ? room.width / size.width : 1;
	const scale = !room || Math.abs(across - zoomAt(room.width)) < 0.005 ? across : Math.min(across, room.height / size.height);
	/** The place on the page under the hand. The picture keeps its own proportions, so one that shows less than the whole page still has each thing where it is pressed. */
	const at = (clientX: number, clientY: number) => {
		const box = canvas.current!.getBoundingClientRect();
		const [x, y] = [clientX - box.left, clientY - box.top].map((way) => way / box.width * size.width);
		return { x: Math.round(x), y: Math.round(y) };
	};
	const button = (event: MouseEvent) => (event.button === 2 ? "right" as const : event.button === 1 ? "middle" as const : "left" as const);
	const onDown = (event: MouseEvent<HTMLElement>) => {
		if (!mayUse) return;
		event.preventDefault();
		if (roomWorks) return onTakeOver();
		// On a phone the keyboard comes by its own button: a tap on a link would otherwise open it each time.
		if (!window.matchMedia("(pointer: coarse)").matches) typing.current?.focus({ preventScroll: true });
		onKeys("pressed");
		const point = at(event.clientX, event.clientY);
		const last = pressed.current;
		const clicks = last && Date.now() - last.at < 400 && Math.abs(last.x - point.x) < 6 && Math.abs(last.y - point.y) < 6 ? Math.min(3, last.clicks + 1) : 1;
		pressed.current = { ...point, at: Date.now(), clicks };
		setHand({ ...point, at: Date.now() });
		onInput({ type: "down", ...point, button: button(event), clicks });
		// Let go outside the page still lets go: a slider or a marked text would otherwise stay held.
		window.addEventListener("mouseup", (up) => onInput({ type: "up", ...at(up.clientX, up.clientY), button: button(event), clicks }), { once: true });
	};
	const onMove = (event: MouseEvent<HTMLElement>) => {
		if (roomWorks || Date.now() - lastMove.current < MOVE_EVERY_MS) return;
		lastMove.current = Date.now();
		onInput({ type: "move", ...at(event.clientX, event.clientY) });
	};
	// React's wheel listener is passive, and the panel would scroll with the page.
	useEffect(() => {
		const node = canvas.current;
		if (!node || !mayUse) return;
		const onWheel = (event: WheelEvent) => {
			event.preventDefault();
			if (glows) onTakeOver();
			const step = event.deltaMode === 1 ? 32 : 1;
			onInput({ type: "wheel", ...at(event.clientX, event.clientY), dx: event.deltaX * step, dy: event.deltaY * step });
		};
		node.addEventListener("wheel", onWheel, { passive: false });
		return () => node.removeEventListener("wheel", onWheel);
	});
	const onTouch = (event: TouchEvent<HTMLElement>) => {
		const finger = event.touches[0];
		if (!finger || !mayUse) return;
		const from = touched.current;
		touched.current = { x: finger.clientX, y: finger.clientY };
		if (event.type === "touchmove" && from && glows) onTakeOver();
		if (event.type === "touchmove" && from) onInput({ type: "wheel", ...at(finger.clientX, finger.clientY), dx: (from.x - finger.clientX) / scale, dy: (from.y - finger.clientY) / scale });
	};
	/** The page must not keep lit what the pointer has left. */
	const onLeave = () => {
		if (mayUse && !roomWorks) onInput({ type: "move", x: -1, y: -1 });
	};
	const inside = keys === "in" || keys === "pressed";
	const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		// The way out is the panel's own (room-browser.tsx).
		if (chordHeld(event.nativeEvent) && event.key === PAGE_KEY) return;
		if (inside || event.key === "Enter") event.stopPropagation();
		if (event.nativeEvent.isComposing) return;
		// The page has the keys while the person has the browser. While the room does, Cmd/Ctrl+Enter answers the question it asks,
		// also from here: the focus stays where they last typed, and the key the question names did nothing.
		if (event.key === "Enter" && chordHeld(event.nativeEvent) && !event.shiftKey && !event.altKey && view.control === "room" && askPanelChord(event.repeat)) {
			event.preventDefault();
			return;
		}
		if (!inside) {
			if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
			// As a press of the mouse does: it takes over a page the room works on, and does nothing else there.
			event.preventDefault();
			if (roomWorks) onTakeOver();
			onKeys("in");
			return;
		}
		const held = event.shiftKey ? "Shift+" : ""; // not shown
		const letter = event.key.toLowerCase();
		if (NAMED_KEYS.has(event.key)) {
			event.preventDefault();
			onInput({ type: "key", key: `${held}${event.key}` });
		} else if ((event.ctrlKey || event.metaKey) && (letter === "c" || letter === "x")) {
			event.preventDefault();
			void onCopy().then(async (text) => {
				if (!text) return;
				await navigator.clipboard?.writeText(text);
				if (letter === "x") onInput({ type: "key", key: "Backspace" });
			}).catch(() => {});
		} else if ((event.ctrlKey || event.metaKey) && /^[azy]$/.test(letter)) {
			event.preventDefault();
			onInput({ type: "key", key: `ControlOrMeta+${held}${letter}` });
		}
	};
	const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
		event.preventDefault();
		write(event.clipboardData.getData("text/plain"));
	};
	/** Typing goes into the page from beside it too, but not into one the room works on: Enter takes that one over. */
	const write = (text: string) => {
		if (!text || (!inside && roomWorks)) return;
		if (!inside) onKeys("in");
		onInput({ type: "text", text });
	};
	const typed = (field: HTMLTextAreaElement) => {
		write(field.value);
		field.value = "";
	};

	const { choices } = view;
	// Fades where it was last.
	const lastArrow = useRef(pointer), arrow = pointer ?? lastArrow.current;
	lastArrow.current = arrow;
	const drawn = { width: size.width * scale, height: size.height * scale };
	fills.current = !room || (room.width - drawn.width < 3 && Math.abs(room.height - drawn.height) < 3);
	return (
		<div ref={stage} className="browser-stage" data-keys={keys === "on" || keys === "in" ? keys : undefined} data-works={glows ? "" : undefined} onContextMenu={(event) => event.preventDefault()}>
			<div className="browser-sheet" style={drawn}>
				<canvas ref={canvas} role="img" aria-label={`The page now: ${view.title || view.url}`} style={{ cursor: roomWorks ? "default" : view.control === "person" ? view.cursor : "default" }} onMouseDown={onDown} onMouseMove={onMove} onMouseLeave={onLeave} onTouchStart={onTouch} onTouchMove={onTouch} onTouchEnd={() => { touched.current = null; }} />
				{hand && <span className="browser-hand" key={hand.at} style={{ left: hand.x * scale, top: hand.y * scale }} aria-hidden="true" onAnimationEnd={() => setHand(null)} />}
				{arrow && (
					<span className="browser-pointer" data-gone={pointer ? undefined : ""} style={{ transform: `translate(${arrow.x * scale}px, ${arrow.y * scale}px)`, transitionDuration: pointer ? `${pointer.ms}ms` : undefined }} aria-hidden="true">
						{pointer && pointer.presses > 0 && <i key={pointer.presses} />}
						<svg width="26" height="28" viewBox="0 0 22 24"><path d="M2 1.5 19 12.4l-7.6 1.5-4.2 6.9z" /></svg>
						{/* Drawn by the style sheet: as a word it would be one the panel's picture knows and the panel doesn't yet (holdPanelPicture). */}
						<b data-name={roomName} data-left={arrow.x * scale > drawn.width - 160 ? "" : undefined} data-above={arrow.y * scale > drawn.height - 48 ? "" : undefined} />
					</span>
				)}
				{choices && (
					<div className="browser-choices" role="listbox" aria-label="Choose one" style={{ left: Math.max(4, Math.min(choices.at.x * scale - 40, drawn.width - 240)), top: Math.max(4, Math.min(choices.at.y * scale + 12, drawn.height - Math.min(300, choices.options.length * 32 + 10))) }}>
						{choices.options.map((option, index) => <button key={index} type="button" role="option" aria-selected={option === choices.current} onClick={() => onInput({ type: "choose", index })}>{option || "(empty)"}</button>)}
					</div>
				)}
			</div>
			<textarea ref={typing} className="browser-typing" aria-label="The page" aria-description={inside ? `${chordWords(PAGE_KEY)} leads out of the page` : "Press Enter to use the page"} autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} disabled={!mayUse} tabIndex={there ? 0 : -1} onFocus={() => { if (!inside) onKeys("on"); }} onBlur={(event) => { if (document.activeElement !== event.currentTarget) onKeys(null); }} onKeyDown={onKey} onPaste={onPaste} onInput={(event) => { if (!(event.nativeEvent as InputEvent).isComposing) typed(event.currentTarget); }} onCompositionEnd={(event) => typed(event.currentTarget)} />
			{mayUse && view.control === "person" && <span className="browser-keyboard"><button type="button" className="rs-btn rs-btn-sm" onClick={() => { typing.current?.focus({ preventScroll: true }); onKeys("pressed"); }}>Keyboard</button></span>}
			{children}
		</div>
	);
}
