// What the notes from a recording are, for the server that makes them and the page that shows them.

/** One thing that was said. `at`: seconds into the recording. `who` is `all`; in the calls an earlier version listened to it was known whether it was the person at this computer. */
export interface SaidLine { id: number; who: "you" | "others" | "all"; at: number; text: string; /** Whose voice it was, among those who speak: 1, 2 and so on (who-spoke.ts). */ person?: number; /** Something was said that couldn't be understood: `text` is NOT_UNDERSTOOD. */ lost?: true }

/** Stands in the place of what couldn't be understood, so nobody takes the rest for all of it. */
export const NOT_UNDERSTOOD = "[not understood]";

export interface ToDo { what: string; /** Whose it is; "" where nobody said. */ who: string; /** By when, in the words it was said in; "" where nobody said. */ by: string }

/** What the room's AI made of it, and what the person made of that. */
export interface NotesDraft { title: string; summary: string; decisions: string[]; todos: ToDo[]; open: string[]; /** Names the person gave to those who spoke, "Person 1" first; "" where they gave none. */ people: string[] }

export type NotesStep =
	/** The recording is read, or was when the app went away. */
	| "listening"
	/** The room's AI writes the notes. */
	| "writing"
	/** They wait for the person. */
	| "ready"
	/** They couldn't be written: `trouble` says why, and what was said is there. */
	| "failed";

/** Notes that wait to be saved in a room. */
export interface WaitingNotes {
	id: string;
	/** A recording somebody added, or a call an earlier version listened to: those must still open. */
	from: "call" | "recording";
	/** The recording's name. */
	file?: string;
	/** Where the words may go: the company the person was told of, and one the person agreed to since. */
	told?: string[];
	/** By Date.now(). */
	since: number;
	seconds: number;
	step: NotesStep;
	trouble?: string;
	draft: NotesDraft | null;
	/** The voices can be told apart once more, for another number of people: the app hasn't been closed since. */
	canCount?: boolean;
	said: SaidLine[];
	/** What was said is there and can't be read right now, so `said` is empty. Never the same as nothing said. */
	unread?: true;
	/** They are there and can't be read right now: nothing is known but when they began. */
	away?: true;
}

/** The line the saved notes leave in the chat. */
export interface NotesMark { id: string; from: WaitingNotes["from"]; title: string; seconds: number; /** The file among the room's Files. */ file: string; /** The file with every word, where the person kept them. */ words?: string; /** How many decisions and to-dos the room remembers from it. */ remembered: number }

export const EMPTY_DRAFT: NotesDraft = { title: "", summary: "", decisions: [], todos: [], open: [], people: [] };

/** How somebody is called who has no name yet: in what the AI reads and writes, and on the page. */
export const personWord = (person: number): string => `Person ${person}`;
export const nameOf = (person: number, people: readonly string[]): string => people[person - 1]?.trim() || personWord(person);
/** How many people were told apart in it. */
export const peopleIn = (said: readonly SaidLine[]): number => said.reduce((most, line) => Math.max(most, line.person ?? 0), 0);

/** Lines of the same side, one after the other, as one. In a recording only a voice that was told apart has one. */
export function asTurns(said: readonly SaidLine[]): SaidLine[] {
	const turns: SaidLine[] = [];
	for (const line of said) {
		const last = turns.at(-1);
		if (last?.who === line.who && last.person === line.person && (line.person || line.who !== "all")) turns[turns.length - 1] = { ...last, text: `${last.text} ${line.text}` };
		else turns.push(line);
	}
	return turns;
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isLine = (value: unknown, longest: number): value is string => typeof value === "string" && value.length <= longest && !/[\r\n]/.test(value);

/** A saved line of the chat, read back; anything else is none. */
export function readNotesMark(raw: unknown): NotesMark | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const { id, from, title, seconds, file, words, remembered } = raw as Record<string, unknown>;
	if (!isLine(id, 60) || (from !== "call" && from !== "recording") || !isLine(title, 200) || !isCount(seconds) || !isLine(file, 300) || !file || !isCount(remembered)) return undefined;
	return { id, from, title, seconds, file, ...(isLine(words, 300) && words ? { words } : {}), remembered };
}
