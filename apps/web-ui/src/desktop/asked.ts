/** The question written in the small window, on its way to the page that sends it: both are that window, one after the other. */
const KEY = "exxperts.asked";
const LAST_ROOM = "exxperts.asked-room";

/** A file already in the room, which goes with the words. */
export interface AskedFile { name: string; bytes: number; extension: string; parseNote: string }
export interface Asked {
	roomId: string;
	words: string;
	files?: AskedFile[];
	/** Asked aloud: the chat begins with a call, and the files go with the first words said in it. */
	call?: true;
}

export function keepAsked(asked: Asked): void {
	sessionStorage.setItem(KEY, JSON.stringify(asked));
	try { localStorage.setItem(LAST_ROOM, asked.roomId); } catch { /* the first room is offered next time */ }
}

/** Taken once: a reload of the chat must not send it again. */
export function takeAsked(): Asked | null {
	const kept = sessionStorage.getItem(KEY);
	sessionStorage.removeItem(KEY);
	try {
		const { roomId, words, files, call } = JSON.parse(kept ?? "null") as Partial<Asked>;
		return typeof roomId === "string" && typeof words === "string" && (words.trim() || call) ? { roomId, words, ...(files?.length ? { files } : {}), ...(call ? { call } : {}) } : null;
	} catch {
		return null;
	}
}

export function lastAskedRoom(): string | null {
	try { return localStorage.getItem(LAST_ROOM); } catch { return null; }
}
