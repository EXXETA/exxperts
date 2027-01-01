import { useLayoutEffect, useMemo, useRef } from "react";
import type { ChatItem } from "../types";
import { spoken } from "../voice/call-fold";
import { MarkdownRenderer } from "./Markdown";

/** So near the end, new words keep it in view. */
const NEAR_PX = 24;

/**
 * What both sides say in the call that is on, over its strip: small, scrolling
 * by itself, and away again with one press. What an answer holds to be read
 * stands in the chat. `hears`: the words being said right now, not sent yet.
 */
export function CallWords({ said, hears }: { said: readonly ChatItem[]; hears: string }) {
	const boxRef = useRef<HTMLDivElement>(null);
	const nearRef = useRef(true);
	const lines = useMemo(() => spoken(said).flatMap((item) => ((item.kind === "user" || item.kind === "assistant") && item.text.trim() ? [{ id: item.id, mine: item.kind === "user", words: item.text.trim() }] : [])), [said]);
	useLayoutEffect(() => {
		const box = boxRef.current!;
		if (nearRef.current) box.scrollTop = box.scrollHeight;
	}, [lines, hears]);
	return (
		<div ref={boxRef} className="call-words" role="log" aria-label="What is said in the call" tabIndex={0} onScroll={(event) => { const box = event.currentTarget; nearRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_PX; }}>
			{lines.length === 0 && !hears && <p className="call-words-none">What you both say can be read here.</p>}
			{lines.map((line) => (line.mine ? <p key={line.id} className="is-mine">{line.words}</p> : <div key={line.id} className="md"><MarkdownRenderer>{line.words}</MarkdownRenderer></div>))}
			{hears && <p className="is-mine is-coming">{hears}</p>}
		</div>
	);
}
