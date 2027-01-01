import { diffLines } from "./line-changes.js";

/**
 * A file's text as it is edited, with plain line ends, and back: each line ends as it did in the file (Windows ends
 * them with two signs, and some files mix both), and what marks the file's very beginning stays. Pure functions, for the
 * page a person writes on and for a room's own edits.
 */

const START = "\uFEFF";
const ENDS = /\r\n|\n|\r/g;

export interface EditedText { text: string; back: (edited: string) => string }

export function editedText(whole: string): EditedText {
	const start = whole.startsWith(START) ? START : "";
	const file = whole.slice(start.length);
	if (!file.includes("\r")) return { text: file, back: (edited) => start + edited };
	const text = file.replace(/\r\n?/g, "\n");
	return {
		text,
		back: (edited) => {
			if (edited === text) return whole;
			const ends: string[] = [...file.match(ENDS)!, ""];
			const lines: string[] = [];
			let at = 0, last = "", came: string[] = [], went: string[] = [];
			const put = (line: string, end: string): void => { last = end || last || ends[at] || ends[0]!; lines.push(line, last); };
			// A changed line ends as the one it was made from, and one more as the line before it, which it was cut from.
			const settle = (): void => { came.forEach((line, n) => put(line, went[n] ?? "")); [came, went] = [[], []]; };
			for (const line of diffLines(text, edited)) {
				if (line.type === "add") came.push(line.text);
				else if (line.type === "del") went.push(ends[at++]!);
				else { settle(); put(line.text, ends[at++]!); }
			}
			settle();
			lines.pop();
			return start + lines.join("");
		},
	};
}
