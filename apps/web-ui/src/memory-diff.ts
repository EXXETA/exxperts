// A tiny line differ for "What changed" on a memory history row: no
// dependency, pure functions, the same walk the Memory tab used before the
// notes-first reshape. The two texts are one topic's notes before and after a
// save, so the documents are short and the table stays small.

import { type DiffLine, diffLines } from "../../web-server/src/line-changes";
export { type DiffLine, diffLines };

/**
 * Word diff of one note's text before and after: both sides split on
 * whitespace and walked by the line differ, one token per line. The tokens
 * come back in order with their type, so the old text can strike its removed
 * words and the new text mark its added ones.
 */
export function diffWords(beforeText: string, afterText: string): DiffLine[] {
	const tokens = (text: string) => text.split(/\s+/).filter((t) => t.length > 0).join("\n");
	const a = tokens(beforeText);
	const b = tokens(afterText);
	if (a === "" && b === "") return [];
	return diffLines(a, b).filter((t) => t.text.length > 0);
}

