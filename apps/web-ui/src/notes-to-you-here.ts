import { asTheFileSays, toItsPerson } from "../../web-server/src/notes-to-you";

/**
 * The person's name for the notes on this page, so that they read "your payslips" where the file says the name
 * (web-server/src/notes-to-you.ts). It comes with each answer that holds notes; a room may have been told the whole
 * name and another the first alone, so every one that came is known. A shared server names nobody: whose notes are read
 * there isn't known, and they show the name. The server reads the words of the page through here, so React stays out
 * (use-names-in-notes.ts).
 */
let names: readonly string[] = [];
const listeners = new Set<() => void>();

export function personInNotes(you: { name: string; calledBy: string } | undefined | null): void {
	const next = you ? [...new Set([...names, you.name, you.calledBy])] : names;
	if (next.length === names.length) return;
	names = next;
	for (const tell of listeners) tell();
}

export const namesInNotes = (): readonly string[] => names;
export const whenNamesCome = (tell: () => void): (() => void) => {
	listeners.add(tell);
	return () => void listeners.delete(tell);
};

/** A note's words for the person. `typed`: they wrote it themselves, so it stands as they typed it. */
export const forYou = (text: string, typed = false): string => (typed ? text : toItsPerson(text, names));
/** What a field that showed a note so is kept as. */
export const fromYou = (note: string, words: string, typed = false): string => (typed ? words : asTheFileSays(note, words, names));
