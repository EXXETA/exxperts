import { useLayoutEffect, useRef, type RefObject } from "react";
import { dictate, useFieldVoice } from "../voice/dictating";
import { fieldFor, type Field } from "../voice/fields";
import { MicrophoneIcon } from "./icons";
import { ToastStack } from "./toast-stack";
import { DictationBar, MicrophoneButton, SetupBar } from "./voice-composer";

/**
 * Dictation outside the message box: a small bar beside the field that is
 * dictated into, and the notices of voice where no message box is in sight to
 * show them. Drawn once, over the whole app (main.tsx), as a window may lie
 * over the room and the page may have no room at all.
 */

const GAP = 8;
const MOST = 560;
/** The microphone in a field, and how far it stands from the field's edge. */
const SIZE = 28;
const EDGE = 4;
/** Some fields have no edge of their own: it is drawn around them and their buttons. */
const DRAWN_AS = ".composer-box, .job-reply, .note-add, .instructions-box";

/** A field this tall holds the bar at its own lower end, as the message box does. */
const HOLDS_BAR = 100;
const INSIDE = 6;

/**
 * Places the bar and keeps it there: at the lower end of a tall field, whose
 * text ends above it meanwhile; under a low one, which moves what follows down
 * in a form or where it has a microphone of its own; above it where there is no room at
 * all. Always whole in the window. What is returned gives the room back.
 */
function standBy(bar: HTMLElement, field: Field): () => void {
	const inForm = field.closest<HTMLElement>(".sched-field");
	const drawn = field.closest<HTMLElement>(DRAWN_AS) ?? inForm ?? field;
	const inside = field.offsetHeight >= HOLDS_BAR;
	bar.toggleAttribute("data-inside", inside);
	const [holder, side]: [HTMLElement, "paddingBottom" | "marginBottom"] = inside ? [field, "paddingBottom"] : [drawn, "marginBottom"];
	const [before, own] = [holder.style[side], Number.parseFloat(getComputedStyle(holder)[side]) || 0];
	let makesRoom = inside || !!inForm || field.classList.contains("has-field-mic");
	let given = 0;
	let frame = 0;
	const place = () => {
		const at = (inside ? field : drawn).getBoundingClientRect();
		const { clientWidth, clientHeight } = document.documentElement;
		const width = Math.min(inside ? at.width - 2 * INSIDE : Math.min(Math.max(at.width, 300), MOST), clientWidth - 2 * GAP);
		bar.style.width = `${width}px`;
		const tall = bar.offsetHeight;
		const under = at.bottom + GAP + tall <= clientHeight - GAP;
		const top = inside ? at.bottom - INSIDE - tall : under ? at.bottom + GAP : at.top - GAP - tall;
		bar.style.left = `${Math.max(GAP, Math.min(at.left + (inside ? INSIDE : 0), clientWidth - width - GAP))}px`;
		bar.style.top = `${Math.max(GAP, Math.min(top, clientHeight - tall - GAP))}px`;
		return { tall, under };
	};
	const follow = () => {
		frame = requestAnimationFrame(follow);
		if (!field.isConnected) return;
		let { tall, under } = place();
		// The bar is taller while it says how far a download is.
		if (!makesRoom || given === tall) return;
		const [first, atEnd] = [given === 0, field.scrollTop + field.clientHeight >= field.scrollHeight - 1];
		given = tall;
		holder.style[side] = `${inside ? Math.max(own, tall + 2 * INSIDE) : own + tall + GAP}px`;
		if (inside && atEnd) field.scrollTop = field.scrollHeight;
		({ tall, under } = place());
		if (!first || inside || under) return;
		// Its part of the page may still scroll. Where it doesn't, the bar stands above and needs no room below.
		holder.style.scrollMarginBottom = `${tall + 2 * GAP}px`;
		holder.scrollIntoView({ block: "nearest" });
		holder.style.scrollMarginBottom = "";
		if (place().under) return;
		makesRoom = false;
		holder.style[side] = before;
	};
	follow();
	return () => { cancelAnimationFrame(frame); holder.style[side] = before; };
}

/**
 * The microphone in a field's lower right corner, so that people find that
 * they may speak there. It stands behind its text area in the page, or
 * anywhere in the same scrolling part with `of`, and keeps the text out of its
 * corner. Nothing where voice isn't offered; hidden while the field is
 * dictated into, as the bar has the buttons then.
 */
export function FieldMicrophone({ of }: { of?: RefObject<Field> }) {
	const { now, offered, talking, keyLabel } = useFieldVoice();
	const ref = useRef<HTMLSpanElement>(null);
	const field = (): Field | null => of?.current ?? (ref.current?.previousElementSibling as Field | null);
	const shown = offered && !talking;
	useLayoutEffect(() => {
		const anchor = ref.current;
		const area = field();
		if (!shown || !anchor || !area) return;
		area.classList.add("has-field-mic");
		const around = anchor.parentElement;
		around?.setAttribute("data-holds-field-mic", "");
		const place = () => {
			const [at, from] = [area.getBoundingClientRect(), anchor.getBoundingClientRect()];
			// A window that opens is drawn smaller at first.
			const scale = at.width / area.offsetWidth;
			if (!scale) return;
			// In a one-line field it stands in the middle, in a taller one at the end.
			const inset = Math.min(EDGE, (area.offsetHeight - SIZE) / 2);
			anchor.style.setProperty("--x", `${(at.right - from.left) / scale - SIZE - EDGE}px`);
			anchor.style.setProperty("--y", `${(at.bottom - from.top) / scale - SIZE - inset}px`);
		};
		place();
		const sizes = new ResizeObserver(place);
		// What stands above the field may grow and move it down.
		for (const element of [area, area.parentElement, anchor.parentElement]) if (element) sizes.observe(element);
		return () => { sizes.disconnect(); area.classList.remove("has-field-mic"); around?.removeAttribute("data-holds-field-mic"); };
	}, [shown]);
	if (!shown) return null;
	const mine = now.is !== "off" && now.field === field();
	return (
		// It takes no room of its own, and the button is placed from it: what else is placed around it changes while a window opens.
		<span ref={ref} className="field-mic-anchor">
			<button
				type="button" className="field-mic" hidden={mine} disabled={now.is === "setup"}
				onMouseDown={(event) => event.preventDefault()}
				onClick={() => { const area = fieldFor(field()); if (area) void dictate.begin(area, false); }}
				aria-label="Dictate" title={`Dictate: speak, and the text appears here (${keyLabel})`}
			><MicrophoneIcon size={16} /></button>
		</span>
	);
}

/** The same for a box with a row of buttons of its own: there it stands beside Send, as in a room's message box. */
export function BoxMicrophone({ of }: { of: RefObject<Field | null> }) {
	const { now, offered, talking, keyLabel } = useFieldVoice();
	if (!offered || talking || (now.is !== "off" && now.field !== null && now.field === of.current)) return null;
	return <MicrophoneButton keyLabel={keyLabel} disabled={now.is === "setup"} onPress={() => { const area = fieldFor(of.current); if (area) void dictate.begin(area, false); }} />;
}

export function VoiceInFields() {
	const { now, keyLabel, toast, toastHere } = useFieldVoice();
	const barRef = useRef<HTMLDivElement>(null);
	const field = now.is !== "off" && !now.inBox ? now.field : null;
	const shown = field && (now.is === "on" || (now.is === "setup" && now.progress));
	useLayoutEffect(() => {
		// The page scrolls, the field grows with its words, the window is resized: looked at with every frame.
		return shown && field && barRef.current ? standBy(barRef.current, field) : undefined;
	}, [shown, field]);
	return (
		<>
			{shown && (
				// To the page a press on it is one outside the window or menu it belongs to, which would close.
				<div ref={barRef} className="voice-field-bar" onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
					{now.is === "on"
						? <DictationBar levels={now.levels} listening={now.listening} finishing={now.finishing} keyLabel={keyLabel} onCancel={() => dictate.cancel()} onDone={() => void dictate.finish()} />
						: now.is === "setup" && now.progress && <SetupBar progress={now.progress} onStart={() => dictate.startReady()} onCancel={() => dictate.cancelSetup()} />}
				</div>
			)}
			{toastHere && toast && <div className="voice-field-toasts"><ToastStack toasts={[toast]} /></div>}
		</>
	);
}
