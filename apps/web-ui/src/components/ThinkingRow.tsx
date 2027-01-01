import { useConnectionSaid } from "../connection-said";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { thoughtForText, thoughtSubject, thoughtTime, useOpenThought, useThoughtWords, type ThoughtGroup } from "../thinking-text-store";
import { THINKING } from "../turn-running-words";
import { BrainLines } from "./icons";
import { runningForText } from "./Message";
import { RoomDoor } from "./room-door";
import { ThoughtWords } from "./thought-words";

// Line icons on a 16 px grid, drawn in the text colour: emoji draw differently on each system. The work card draws its rows with them too.
const ICONS = {
	file: <><path d="M4 2.5h5l3 3v8H4z" /><path d="M9 2.5v3h3" /></>,
	folder: <path d="M2 4.5h4l1.5 1.5H14v7H2z" />,
	term: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M5 7l2 1.5L5 10M8.5 10.5H11" /></>,
	computer: <><rect x="2" y="2.5" width="12" height="8.5" rx="1.3" /><rect x="5" y="5" width="6" height="3.5" rx=".7" /><path d="M5.5 13.5h5" /></>,
	search: <><circle cx="7" cy="7" r="4" /><path d="M10 10l3.5 3.5" /></>,
	globe: <><circle cx="8" cy="8" r="5.5" /><path d="M2.5 8h11M8 2.5c2 2 2 9 0 11M8 2.5c-2 2-2 9 0 11" /></>,
	picture: <><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><circle cx="5.8" cy="6.2" r="1" /><path d="M3 11.5l3.2-3 2.2 2 2-2 2.8 2.6" /></>,
	pen: <path d="M3 13l.6-2.6 6.9-6.9 2 2-6.9 6.9z" />,
	spark: <path d="M8 2.5v3M8 10.5v3M2.5 8h3M10.5 8h3M4.4 4.4l1.6 1.6M10 10l1.6 1.6M4.4 11.6L6 10M10 6l1.6-1.6" />,
	check: <path d="M3.5 8.5l3 3 6-7" />,
	ban: <><circle cx="8" cy="8" r="5.5" /><path d="M4.2 11.8l7.6-7.6" /></>,
	x: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
	press: <path d="M5 3l7.5 5.2-3.4.6 1.8 3.4-1.6.8-1.8-3.4L5 12z" />,
	eye: <><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z" /><circle cx="8" cy="8" r="1.6" /></>,
	stop: <rect x="4.5" y="4.5" width="7" height="7" rx="1" />,
	mail: <><rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="M2.5 4.5L8 8.7l5.5-4.2" /></>,
	calendar: <><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M5.5 2v2.5M10.5 2v2.5" /></>,
	plug: <><path d="M6 2.5v3M10 2.5v3M4.5 5.5h7v2.5a3.5 3.5 0 0 1-7 0z" /><path d="M8 11.5v2" /></>,
	book: <><path d="M3 3.5h4a1 1 0 0 1 1 1v9a1 1 0 0 0-1-1H3zM13 3.5H9a1 1 0 0 0-1 1v9a1 1 0 0 1 1-1h4z" /></>,
	brain: <BrainLines />,
	handoff: <><circle cx="6" cy="5.5" r="2" /><path d="M2.5 13c.4-2.2 1.8-3.5 3.5-3.5s3.1 1.3 3.5 3.5M10.5 6.5h3M12 5l1.5 1.5L12 8" /></>,
	tool: <path d="M10.5 2.8a3 3 0 0 0-3.4 4L3 10.9 5.1 13l4.1-4.1a3 3 0 0 0 4-3.4l-1.8 1.8-1.7-.4-.4-1.7z" />,
	ask: <><circle cx="8" cy="8" r="5.5" /><path d="M6.4 6.5a1.7 1.7 0 1 1 2.4 1.6c-.5.2-.8.5-.8 1" /><path d="M8 11v.05" /></>,
	away: <path d="M6 3.5H3.5v9h9V10M9 3.5h3.5V7M12.5 3.5 7.5 8.5" />,
};
export type WorkIconName = keyof typeof ICONS;

export function WorkIcon({ name, className = "" }: { name: WorkIconName; className?: string }) {
	return <svg className={`wk-ic ${className}`} viewBox="0 0 16 16" aria-hidden="true">{ICONS[name]}</svg>;
}

/** Keeps a live element's motion still while it is scrolled out of view. */
export function useOffscreen<T extends HTMLElement>(): RefObject<T> {
	const ref = useRef<T>(null);
	useEffect(() => {
		const node = ref.current;
		if (!node || typeof IntersectionObserver !== "function") return;
		const observer = new IntersectionObserver(([entry]) => {
			if (entry.isIntersecting) node.removeAttribute("data-offscreen");
			else node.setAttribute("data-offscreen", "");
		});
		observer.observe(node);
		return () => observer.disconnect();
	}, []);
	return ref;
}

/** Re-renders every second while `on`, for a live timer. It stands still while the page can't see whether the work goes on. */
export function useNow(on: boolean): number {
	const [now, setNow] = useState(() => Date.now());
	const unseen = useConnectionSaid();
	useEffect(() => {
		if (!on || unseen) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [on, unseen]);
	return now;
}

/** The room whose chat this is. Its door stands once, before the line that says what it does now, and leaves with that line: the bar above names the room. */
export const AnsweringRoom = createContext<{ id: string; name: string } | null>(null);

/**
 * The mark in front of a live line's words: the room's own door, with a question mark on its corner while it `waits` for the person.
 * That it works is said by the moving words, their time and Stop, so no ring turns here: the list of rooms has it, to be seen from
 * anywhere. The door stands in the same place on the wait, a thought and a card, so none moves when the next takes its place. A chat
 * with no room of its own (a kept copy, a helper's) has the icon of what goes on.
 */
export function WorkLead({ waits = false, icon = "spark" }: { waits?: boolean; icon?: WorkIconName }) {
	const room = useContext(AnsweringRoom);
	if (!room) return <span className="wk-lead"><span className="wk-stack">{waits ? <span className="wk-dot" /> : <WorkIcon name={icon} />}</span></span>;
	return <span className="wk-lead wk-door"><RoomDoor id={room.id} name={room.name} size={28} light={waits ? "input-needed" : null} /></span>;
}

/**
 * A label whose words rise into place when they change; `children`, when given, draws those words (a command in code).
 * Its first words stand at once: they often replace the same word in the same place.
 */
export function Label({ text, className = "", children }: { text: string; className?: string; children?: ReactNode }) {
	const first = useRef<string | null>(text);
	if (first.current !== text) first.current = null;
	return <span key={text} className={`wk-lbl${first.current === null ? " is-new" : ""} ${className}`}>{children ?? text}</span>;
}

/**
 * Thinking with no steps beside it: one line, its mark, "Thinking"
 * with the sweep and its timer, and nothing under it. Done, it reads
 * nothing, but for one the person opened: that stands as "Thought for 7.2 s" until they close it. A click opens the whole thought; while it
 * thinks it grows there, kept at its newest line. A block with no words, or
 * a redacted one, is the label alone. Thoughts with nothing shown between
 * them are one line (`ThoughtGroup`).
 */
export function ThinkingRow({ group, still = false, since: asked }: { group: ThoughtGroup; /** The thought is over and nothing has come of it yet: the room still thinks. */ still?: boolean; /** When the message it answers was sent. */ since?: number }) {
	const words = useThoughtWords(group);
	const thought = thoughtTime(group);
	const { ms, since } = thought;
	const live = thought.live || still;
	const now = useNow(live);
	const { open, toggle, ref: fullRef, onScroll } = useOpenThought<HTMLDivElement>(group[0].id, words, live);
	const ref = useOffscreen<HTMLDivElement>();
	// What it thinks about, where its AI says so.
	const label = live ? (thought.live && words.at(-1)?.live && thoughtSubject(words.at(-1)!.words)) || THINKING : thoughtForText(ms);
	const canOpen = words.length > 0;
	// A thought that is over says nothing about the answer.
	if (!live && !open) return null;
	const head = (
		<>
			{live && <WorkLead />}
			<span className="wk-label"><Label text={label} className={live ? "wk-sweep" : ""} /></span>
			{live && <span className="wk-time">{runningForText(asked !== undefined ? Math.max(0, now - asked) : ms + (since !== undefined ? now - since : 0))}</span>}
		</>
	);
	return (
		<div className={`bubble-row${live ? "" : " quiet-line"}`}>
			{/* Open, the growing thought is read by choice, not announced word by word. */}
			<div className="wk-thought" data-live={live ? "1" : "0"} data-open={open ? "1" : "0"} ref={ref} role={live && !open ? "status" : undefined}>
				{canOpen ? (
					<button type="button" className="wk-head" aria-expanded={open} onClick={toggle}>{head}</button>
				) : (
					<div className="wk-head">{head}</div>
				)}
				{open && <div className="wk-full" ref={fullRef} onScroll={onScroll}><ThoughtWords thoughts={words} /></div>}
			</div>
		</div>
	);
}

/**
 * Thinking as a row of a work card: "Thinking" while it runs, "Thought for 7.2 s" after, either opening to the whole thought
 * (ThinkingRow's rules). `named`: the card's head already says that it thinks, so the row under it says what it opens to, and stands still.
 */
export function ThinkingCardRow({ group, named = false }: { group: ThoughtGroup; named?: boolean }) {
	const words = useThoughtWords(group);
	const { live, ms } = thoughtTime(group);
	const { open, toggle, ref, onScroll } = useOpenThought<HTMLDivElement>(group[0].id, words, live);
	const canOpen = words.length > 0;
	const label = live ? (named ? "Its thoughts so far" : THINKING) : thoughtForText(ms);
	return (
		<>
			<div className="wk-row" data-s={live ? "running" : "done"}>
				<span className="wk-row-ic"><WorkIcon name="spark" /></span>
				{canOpen ? (
					// The sweep draws its words with a background, which the button's own rules clear: it lives on the words.
					<button type="button" className="wk-tx wk-open" aria-expanded={open} onClick={toggle}><span className={live && !named ? "wk-sweep" : undefined}>{label}</span></button>
				) : (
					<span className={`wk-tx${live ? " wk-sweep" : ""}`}>{label}</span>
				)}
				<span className="wk-mk" />
			</div>
			{open && <div className="wk-out wk-out-thought" ref={ref} onScroll={onScroll}><ThoughtWords thoughts={words} /></div>}
		</>
	);
}
