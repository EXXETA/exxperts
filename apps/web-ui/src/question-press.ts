import { type RefObject, useEffect, useRef, useState } from "react";

/** As long as the ask panel's own pause (ask-panel.tsx). */
const PAUSE_MS = 1_000;
/** After a press during the pause, as in the ask panel: a hand that goes on pressing one spot never gives a yes it hasn't read. */
const STILL_PRESSING_MS = 1_500;
const STILL_MS = 400;
const LOOK_MS = 100;

/**
 * Whether a job's question takes a press yet. It can come up, or be pushed up or down, right under a finger that was on its
 * way to something else, and a press not meant for it would count as the answer. So: not in the first second after it
 * appears or the window comes back to the front, and not until it has stood still for a moment. The person's own scrolling
 * moves it too, and holds nothing back.
 */
export function useQuestionPress(at: RefObject<HTMLElement | null>): boolean {
	const [ready, setReady] = useState(false);
	const from = useRef(0);
	useEffect(() => {
		let top: number | null = null;
		const later = (ms: number) => {
			from.current = Math.max(from.current, Date.now() + ms);
			setReady(false);
		};
		const pause = () => { if (document.visibilityState === "visible") later(PAUSE_MS); };
		const scrolled = () => { top = null; };
		const look = () => {
			const now = at.current?.getBoundingClientRect().top ?? null;
			if (now !== null && top !== null && Math.abs(now - top) > 2) later(STILL_MS);
			top = now;
			if (Date.now() >= from.current) setReady(true);
		};
		const pressed = (event: Event) => {
			if (Date.now() < from.current && at.current?.contains(event.target as Node) && (event.target as Element).closest("button")) later(STILL_PRESSING_MS);
		};
		later(PAUSE_MS);
		document.addEventListener("click", pressed, true);
		const timer = setInterval(look, LOOK_MS);
		document.addEventListener("visibilitychange", pause);
		document.addEventListener("scroll", scrolled, true);
		return () => {
			clearInterval(timer);
			document.removeEventListener("click", pressed, true);
			document.removeEventListener("visibilitychange", pause);
			document.removeEventListener("scroll", scrolled, true);
		};
	}, [at]);
	return ready;
}
