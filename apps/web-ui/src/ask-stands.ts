import { type MutableRefObject, useCallback, useRef } from "react";
import { countMark } from "./page-marks";

/** What asks: a room's question over the message box, a step's in the chat, or a job's own in its row. */
export type AskKind = "panel" | "card" | "job";

/** The ref of an element that asks. As long as it stands, the chat around it and the page itself carry `data-ask-panel`,
 *  `data-ask-card` or `data-ask-job`, and what gives way to a question goes by that. A `:has()` on the chat would do the same, but once
 *  the browser has tried one there, each button that comes or goes in the message box, so each first letter too, has it
 *  look through every message: a quarter of a second in a chat of a thousand. */
export function useAskStands<T extends HTMLElement>(kind: AskKind, also?: MutableRefObject<T | null>): (element: T | null) => void {
	const marked = useRef<HTMLElement[]>([]);
	return useCallback((element: T | null) => {
		if (also) also.current = element;
		for (const each of marked.current) countMark(each, `data-ask-${kind}`, -1);
		const chat = element?.closest<HTMLElement>(".main");
		marked.current = element ? [document.documentElement, ...(chat ? [chat] : [])] : [];
		for (const each of marked.current) countMark(each, `data-ask-${kind}`, 1);
	}, [kind, also]);
}
