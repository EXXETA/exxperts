/**
 * The question a room asks before it deletes notes (web-server persistent-room-forget-tool.ts). Its notes are what the
 * person decides on, so they stand as a list in the text's own colour. Of a note that loses only a part, the whole note
 * shows with the words that go struck out: the words alone, such as "and is allergic to nuts", say nothing of whom.
 */
import type { ChatItem } from "../types";
import { said, t } from "../words";

type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;

const TITLE = "Take these notes out of memory?";
/** Before what stays of the notes that lose only a part. They come last in the list, in the same order. */
const STAYS_LINE = "What stays of a note that loses only a part:";

export const asksAboutNotes = (ask: Pick<ApprovalItem, "uiKind" | "title">): boolean => ask.uiKind === "confirm" && ask.title === TITLE;

type Piece = { text: string; goes: boolean };

const wordsAt = (text: string) => [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((found) => ({ word: found[0].toLocaleLowerCase(), start: found.index, end: found.index + found[0].length }));

/** Which words of the note the kept ones are, each at the first place it can be; null when one is not there. */
function staysOf(note: string[], kept: string[]): boolean[] | null {
	const stays = note.map(() => false);
	let at = 0;
	for (const word of kept) {
		while (at < note.length && note[at] !== word) at += 1;
		if (at === note.length) return null;
		stays[at] = true;
		at += 1;
	}
	return stays;
}

/** The note in pieces, by whether they go. As the server reads it (words-taken-out.ts): of two ways to match, the one with fewer gaps. */
export function piecesOf(note: string, kept: string): Piece[] | null {
	const words = wordsAt(note);
	const left = wordsAt(kept).map((each) => each.word);
	const earliest = staysOf(words.map((each) => each.word), left);
	const latest = staysOf(words.map((each) => each.word).reverse(), [...left].reverse())?.reverse();
	if (!earliest || !latest || left.length === 0 || left.length === words.length) return null;
	const gaps = (stays: boolean[]) => stays.filter((stay, at) => !stay && (at === 0 || stays[at - 1])).length;
	const stays = gaps(latest) <= gaps(earliest) ? latest : earliest;
	const pieces: Piece[] = [];
	let from = 0;
	for (let first = 0; first < words.length; first += 1) {
		if (stays[first]) continue;
		let last = first;
		while (last + 1 < words.length && !stays[last + 1]) last += 1;
		pieces.push({ text: note.slice(from, words[first]!.start), goes: false }, { text: note.slice(words[first]!.start, words[last]!.end), goes: true });
		from = words[last]!.end;
		first = last;
	}
	return [...pieces, { text: note.slice(from), goes: false }].filter((piece) => piece.text !== "");
}

/** A list as the server writes it, back in its notes; null when it is no such list. */
const listOfNotes = (text: string): string[] | null => (text.startsWith("- ") ? text.slice(2).split("\n- ") : null);

/**
 * The question's words in the parts the card draws. Whatever can't be read as notes stays in `rest`, as the server
 * wrote it: the card never leaves out a word the person says yes to.
 */
export function notesToGo(message: string): { notes: Piece[][]; stays: string[]; rest: string[] } | null {
	const [list = "", ...after] = message.split("\n\n");
	const notes = listOfNotes(list);
	if (!notes) return null;
	const whole = { notes: notes.map((text) => [{ text, goes: false }]), stays: [], rest: after };
	const at = after.findIndex((part) => part.startsWith(`${STAYS_LINE}\n`));
	const stays = at < 0 ? null : listOfNotes(after[at]!.slice(STAYS_LINE.length + 1));
	if (!stays || stays.length > notes.length) return whole;
	const firstCut = notes.length - stays.length;
	const cut = stays.map((kept, index) => piecesOf(notes[firstCut + index]!, kept));
	if (cut.some((pieces) => pieces === null)) return whole;
	// Beside a note that is struck out in part, one that goes whole is struck out too: left plain, it would read as one that stays.
	return { notes: [...notes.slice(0, firstCut).map((text) => [{ text, goes: true }]), ...(cut as Piece[][])], stays, rest: after.filter((_, index) => index !== at) };
}

export function NotesToGo({ message }: { message: string }) {
	const read = notesToGo(message);
	if (!read) return <div className="wk-ask-sub">{message}</div>;
	return (
		<>
			<ul className="wk-ask-notes">
				{read.notes.map((pieces, index) => <li key={index}>{pieces.map((piece, at) => (piece.goes ? <del key={at}>{piece.text}</del> : piece.text))}</li>)}
			</ul>
			{read.stays.length > 0 && (
				<>
					<div className="wk-ask-meta">{t("What is struck out goes, the rest stays.")}</div>
					{/* A screen reader doesn't say what is struck out. */}
					<div className="sr-only">{said(STAYS_LINE)} {read.stays.join(" ")}</div>
				</>
			)}
			{read.rest.map((part, index) => <div key={index} className="wk-ask-sub">{part.split("\n").map((line) => (line.startsWith("- ") ? line : said(line))).join("\n")}</div>)}
		</>
	);
}
