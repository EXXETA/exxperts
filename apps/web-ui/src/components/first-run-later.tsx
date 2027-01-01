// The first start for someone who doesn't know yet what to ask: they press past the first job and get the app itself, with
// what a room is in one line, the way to make one, and the way back to the question. What they had typed there waits, in
// this browser, for the question or for the room they make instead.

import { useState } from "react";
import { createPortal } from "react-dom";
import { FirstRunDoors } from "./first-run-doors";
import { Help } from "./Help";

const KEPT = "exxperts.first-job-later", WORDS = "exxperts.first-job-words";

const readKept = (key: string) => { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } };
const keep = (key: string, value: string) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch {} };

export function useFirstJobLater(): { readonly later: boolean; readonly setLater: (later: boolean) => void; readonly words: () => string; readonly setWords: (words: string) => void } {
	const [later, set] = useState(() => readKept(KEPT) === "yes");
	return {
		later,
		setLater: (next) => {
			set(next);
			keep(KEPT, next ? "yes" : "");
		},
		words: () => readKept(WORDS),
		setWords: (words) => keep(WORDS, words.trim() && words),
	};
}

export function FirstRunLater({ onNewRoom, onAsk }: { onNewRoom: () => void; onAsk: () => void }) {
	const [help, setHelp] = useState(false);
	return (
		<div className="first-later">
			<FirstRunDoors open />
			<p className="first-run-ask">A room is for one thing: a trip, a client, your garden. It remembers what you tell it. Other rooms see none of it, unless you ask them together.</p>
			<div className="first-later-ways">
				<button type="button" className="rs-btn rs-btn-primary" autoFocus onClick={onNewRoom}>Create a room</button>
				<button type="button" className="rs-btn" onClick={() => setHelp(true)}>How it works</button>
			</div>
			<p className="first-run-foot"><button type="button" onClick={onAsk}>Back to the first question</button></p>
			{/* Outside the welcome page, whose lines are all centred. */}
			{help && createPortal(<Help onClose={() => setHelp(false)} />, document.body)}
		</div>
	);
}
