import { useEffect, useRef, type ReactNode } from "react";
import { clockTime } from "../clock";
import type { ChatItem } from "../types";
import { calledAbout, spoken } from "../voice/call-fold";
import { callClock } from "../voice/call-line";
import { SoundWaveIcon } from "./icons";
import { setFoldChoice, useFoldChoice } from "./work-card";

type CallItem = Extract<ChatItem, { kind: "system" }>;

/**
 * A call in the chat, once it is over: one quiet line, "Call · 2:14", in the look of a room's steps and notes
 * (42-work-card.css). A press opens what was said in place, under what came of it, in a box that scrolls by itself, so
 * the chat around it stays where it is.
 */
export function CallEntry({ item, draw }: { item: CallItem; draw(said: ChatItem[], whole: readonly ChatItem[]): ReactNode }) {
	const { seconds, on, title, said = item.call!.words ?? [] } = item.call!;
	const foldId = `call:${item.id}`;
	const open = useFoldChoice(foldId) ?? false;
	const at = item.ts === undefined ? "" : clockTime(new Date(item.ts).toISOString());
	const about = title ?? calledAbout(said), length = seconds === undefined ? "" : callClock(seconds);
	const wordsRef = useRef<HTMLDivElement>(null), pressedRef = useRef(false);
	// At the end of the chat it would open out of sight.
	useEffect(() => {
		if (open && pressedRef.current) wordsRef.current?.scrollIntoView({ block: "nearest" });
		pressedRef.current = false;
	}, [open]);
	if (on) return null;
	return (
		<div className="call-entry quiet-line" data-call={item.id} data-open={open ? "1" : "0"} data-holds={said.map((one) => one.id).join(" ")}>
			<button type="button" className="call-entry-head" aria-expanded={open} aria-label={["Call", length, about].filter(Boolean).join(", ")} title={at ? `Call at ${at}` : undefined} onClick={() => { pressedRef.current = true; setFoldChoice(foldId, !open); }}>
				<span className="memory-line-sign" aria-hidden="true"><SoundWaveIcon size={15} /></span>
				<span className="call-entry-length">Call{length && ` · ${length}`}</span>
			</button>
			{open && (
				<div ref={wordsRef} className="call-said" role="region" aria-label="What was said in the call">
					<div className="call-said-words" tabIndex={0}>
						{title && <p className="call-said-about">{title}</p>}
						{draw(spoken(said), said)}
					</div>
				</div>
			)}
		</div>
	);
}
