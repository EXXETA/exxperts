/**
 * Colours for code that is already whole: an earlier answer's blocks, a file's page. A room can bring many blocks at once,
 * and colouring them while the room is drawn kept a slow computer from showing it. So such code is drawn plain and coloured
 * after that, some lines at a time, with the page free in between.
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { cachedColours, cacheColours, colourLines, HIGHLIGHT_BUDGET, highlightReady, subscribeHighlight, type CodeLanguage, type ColouredLines } from "./code-highlight";
import { createStreamPace } from "./stream-pace";

/** Lines coloured before the clock is looked at again. */
const LINES_AT_ONCE = 8;
/** About half a frame: the page never waits long for a turn. */
const STEP_MS = 8;

interface Job {
	language: CodeLanguage;
	code: string;
	/** Where each line of `code` ends. */
	ends: number[];
	sofar?: ColouredLines;
	done: (coloured: ColouredLines) => void;
}

/** The last to come is first: blocks come from the top of a chat to its end, and the reader is at its end. */
const waiting: Job[] = [];
let stepping = false;

function step(): void {
	const pace = createStreamPace();
	const began = performance.now();
	while (waiting.length > 0 && performance.now() - began < STEP_MS) {
		const job = waiting.at(-1)!;
		const upTo = Math.min((job.sofar?.lines.length ?? 0) + LINES_AT_ONCE, job.ends.length);
		job.sofar = colourLines(job.sofar, job.language, job.code.slice(0, job.ends[upTo - 1]));
		// Undefined is a grammar that failed: the code stays plain.
		if (job.sofar && upTo < job.ends.length) continue;
		waiting.pop();
		if (job.sofar) job.done(job.sofar);
	}
	stepping = waiting.length > 0;
	if (!stepping) return;
	const now = performance.now();
	pace.stepped(now, now - began);
	setTimeout(step, pace.rest(now));
}

function colourLater(language: CodeLanguage, code: string, done: Job["done"]): () => void {
	const ends: number[] = [];
	for (let at = code.indexOf("\n"); at >= 0; at = code.indexOf("\n", at + 1)) ends.push(at);
	ends.push(code.length);
	if (code.length > HIGHLIGHT_BUDGET.chars || ends.length > HIGHLIGHT_BUDGET.lines) return () => {};
	const job: Job = { language, code, ends, done };
	waiting.push(job);
	if (!stepping) {
		stepping = true;
		setTimeout(step, 0);
	}
	return () => {
		const at = waiting.indexOf(job);
		if (at >= 0) waiting.splice(at, 1);
	};
}

/** The colours of finished code once they are there; undefined until then, and for no language. `keep` them for the next time it is drawn. */
export function useColoursLater(language: CodeLanguage | undefined, code: string, keep: boolean): ColouredLines | undefined {
	const isReady = () => language !== undefined && highlightReady(language);
	const ready = useSyncExternalStore(subscribeHighlight, isReady, isReady);
	const [made, setMade] = useState<ColouredLines>();
	const known = useMemo(() => {
		if (!language) return undefined;
		return made?.language === language && made.text === code ? made : cachedColours(language, code);
	}, [language, code, made]);
	const wanted = ready && known === undefined;
	useEffect(() => {
		if (!wanted || !language) return;
		return colourLater(language, code, (coloured) => {
			if (keep) cacheColours(coloured);
			setMade(coloured);
		});
	}, [wanted, language, code, keep]);
	return known;
}
