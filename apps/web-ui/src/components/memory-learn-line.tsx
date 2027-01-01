// How the room's learning stands, for the Memory tab: its ⋯ offers "Take notes now" while there is something to note. A line
// stands only where the last of the chat couldn't be noted, and after one's own press. When notes come by themselves,
// nothing says so.

import { useCallback, useEffect, useRef, useState } from "react";
import type { LearnStatus } from "../../../web-server/src/memory-learn-status-answer";
import { fetchJson } from "../api";
import { onMemoryChanged } from "../memory-entries-api";
import { useKeptState } from "./kept-state";
import { useMemoryViewOnly } from "./room-memory-entries";

const ASK_EVERY_MS = 10_000;
/** After her press: how often it asks whether the notes are taken, and how long "Nothing new to note" stands. */
const PRESSED_ASK_EVERY_MS = 700;
const NOTHING_STANDS_MS = 4_000;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export interface Learning { state: LearnStatus["state"]; /** What her press came to so far. */ pressed: "taking" | "nothing" | null; learnNow: () => Promise<void> }

/** `reads`: whether the panel is looked at, the room learns and no answer runs (an answer is learned from once it is whole). */
export function useLearning(roomId: string, reads: boolean): Learning {
	// It opens with what it said last: gone until it was read again, the line blinked at each opening of the room.
	const [status, setStatus] = useKeptState<LearnStatus>(`learning:${roomId}`, { state: "none" });
	const [pressed, setPressed] = useState<Learning["pressed"]>(null);
	const latest = useRef(0), press = useRef(0);
	const url = `/api/persistent-agents/${encodeURIComponent(roomId)}/memory/learning`;
	const read = useCallback(async (init?: RequestInit): Promise<LearnStatus["state"] | null> => {
		const mine = (latest.current += 1);
		try {
			const found = await fetchJson<LearnStatus>(url, init);
			if (latest.current === mine) setStatus(found);
			return found.state;
		} catch {
			// Without an answer it says nothing it can't stand by.
			if (latest.current === mine) setStatus({ state: "none" });
			return null;
		}
	}, [url]);
	useEffect(() => {
		if (!reads) return;
		void read();
		const timer = setInterval(() => { if (!document.hidden) void read(); }, ASK_EVERY_MS);
		const stop = onMemoryChanged((changed) => { if (changed === roomId) void read(); });
		return () => {
			latest.current += 1;
			clearInterval(timer);
			stop();
		};
	}, [read, roomId, reads]);
	useEffect(() => () => { press.current += 1; setPressed(null); }, [roomId]);
	const learnNow = async () => {
		const mine = (press.current += 1);
		let noted = false;
		const stop = onMemoryChanged((changed) => { noted ||= changed === roomId; });
		setPressed("taking");
		let state = await read({ method: "POST" });
		while (state === "now" && press.current === mine) {
			await wait(PRESSED_ASK_EVERY_MS);
			state = await read();
		}
		// The word that a note came may still be on its way.
		if (state === "none" && !noted) await wait(PRESSED_ASK_EVERY_MS);
		stop();
		if (press.current !== mine) return;
		const nothing = state === "none" && !noted;
		setPressed(nothing ? "nothing" : null);
		if (nothing) await wait(NOTHING_STANDS_MS);
		if (press.current === mine) setPressed(null);
	};
	return { state: status.state, pressed, learnNow };
}

export function MemoryLearnLine({ state, pressed, learnNow }: Learning) {
	const viewOnly = useMemoryViewOnly();
	if (!pressed && state !== "paused") return null;
	return (
		<div className="memory-learn-line" role="status">
			<span>{pressed === "taking" ? "Taking notes…" : pressed ? "Nothing new to note" : "The last of the chat isn't noted yet. The room tries again after its next answer."}</span>
			{!pressed && !viewOnly && <button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" onClick={() => void learnNow()}>Try now</button>}
		</div>
	);
}
