/** The finder's answer (GET /api/find), as the server makes it (find.ts) and the page reads it: types only, so the page's check never follows the server's code. */

/** A few words of what was found, on one line, and where the searched words lie in them: `[from, to]` pairs, in order. */
export interface FoundWords {
	text: string;
	marks: Array<[number, number]>;
}

export interface FoundRoom extends FoundWords {
	roomId: string;
}

export interface FoundNote extends FoundWords {
	roomId: string;
	noteId: string;
	kind: "note" | "item";
	/** The heading it is kept under, which the page may show folded; "" for what Remember saved and no learn has made into notes yet. */
	topic: string;
	/** The day it was saved or last changed (YYYY-MM-DD), where the memory knows it. */
	on?: string;
}

export interface FoundMessage extends FoundWords {
	roomId: string;
	/** The room's open conversation, which the page opens. */
	threadId: string;
	itemId: string;
	/** The earlier conversation it was said in, where the chat shows that one's messages above its own: the same id may stand in both. */
	from?: string;
	/** Whose words they are: the reader's own, the room's, or another person's on a shared server, with their name where it is known. */
	who: "you" | "room" | "other";
	name?: string;
	/** A mail the room sent or an event it changed, whose words these are, and what was done with it: "Mail sent". */
	did?: string;
	/** The scheduled task that kept it for the person's yes: it stands in the chat as that task's own row, and `itemId` is the task's. */
	jobId?: string;
	at: number | null;
}

/** A finished long job's report, or a file the room made or got. */
export interface FoundFile {
	roomId: string;
	is: "file" | "report";
	name: FoundWords;
	/** The words around what was found in it, where the name alone doesn't hold it. */
	words?: FoundWords;
	/** A file of the room's folder, by its path from there; without it, one of the files added in the chat. */
	path?: string;
	/** The job whose report it is. */
	jobId?: string;
	at: number | null;
}

/** An archived room that holds what was typed, with the best of it: a row that leads to where it is restored. */
export interface FoundArchived extends FoundWords {
	roomId: string;
	is: "note" | "item" | "message" | "file" | "report";
}

export interface FindView {
	rooms: FoundRoom[];
	notes: FoundNote[];
	messages: FoundMessage[];
	files: FoundFile[];
	/** Absent where no archived room holds it. */
	archived?: FoundArchived[];
	/** How many more of each were found than are listed. */
	more: { rooms: number; notes: number; messages: number; files: number };
	/** Where the page read a day in what was typed: what is of that day. Its rows may be among the others too. */
	ofDays?: FoundOfDays;
}

export interface FoundOfDays extends Pick<FindView, "notes" | "messages" | "files"> {
	more: { notes: number; messages: number; files: number };
}

/** How many of each a first answer lists, and the most one asks for. */
export const FIND_SHOWN = { archived: 5, rooms: 5, notes: 6, messages: 8, files: 5 } as const;
export const FIND_SHOWN_MOST = 300;
/** The most of one message, note, report or file that is searched: a pasted book is found by its beginning. */
export const FIND_SEARCHED_CHARS = 20_000;
