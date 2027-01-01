import type { EditText } from "../../../../web-server/src/room-folder-shapes";
import { knownRemoteClientContext, pageData } from "../../remote-client-context";

/**
 * What a person wrote in a file and isn't known to be saved yet, kept in this browser until it is: the app was stopped,
 * the folder was closed to the room, or the page was closed in the same moment. It comes back when they edit the file
 * again. Each go at a file keeps one of its own, so two windows on one file never take each other's words away.
 */

export interface FileDraft {
	/** The go at the file that kept it. */
	by: string;
	at: number;
	/** The file as it was when they wrote it. */
	version: string;
	/** Null where the browser had room for only one text. */
	base: string | null;
	text: string;
	/** Texts that were sent and never answered: the file may have one of them by now (`textMark`). */
	sent: string[];
	/** They chose it over what somebody else saved (`FileSaver.over`). */
	over?: boolean | "anyway";
}

/** What a file's words are kept under: its whole path in the room's folders, or `files/` and its name. */
export const draftKey = (roomId: string, path: string): string => `${roomId}:${path}`;

const PREFIX = "exxperts:file-draft:";
/** Under the mark of the data the file is in: another profile, open at the same address after a switch, may have a room of the same id. */
const ofData = (): string => { const data = pageData(); return data === null ? PREFIX : `${PREFIX}${data}:`; };
/** The names of every file's words, whatever data they are of. */
const allNames = (): string[] => Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at)).filter((name): name is string => name?.startsWith(PREFIX) === true);
const startOf = (key: string): string => `${ofData()}${JSON.stringify(key)}:`;

/**
 * Words kept under no mark, as before there was one: with one profile they are that one's. Among several nobody can say
 * whose they are, so they stay as they are and come back in none.
 */
export function markFileDrafts(): void {
	if (pageData() === null || !knownRemoteClientContext()?.onlyData) return;
	try {
		for (const name of allNames()) {
			if (!name.startsWith(`${PREFIX}"`)) continue;
			const words = localStorage.getItem(name)!;
			// Taken away first: a browser that is nearly full has no room for it twice.
			localStorage.removeItem(name);
			try { localStorage.setItem(`${ofData()}${name.slice(PREFIX.length)}`, words); } catch { localStorage.setItem(name, words); }
		}
	} catch { /* none kept */ }
}

function draftKeys(key: string): string[] {
	const start = startOf(key), found: string[] = [];
	for (let at = 0; at < localStorage.length; at++) {
		const name = localStorage.key(at);
		if (name?.startsWith(start)) found.push(name);
	}
	return found;
}

function readOne(name: string): FileDraft | null {
	try {
		const kept = JSON.parse(localStorage.getItem(name) ?? "null") as FileDraft | null;
		return kept && typeof kept.text === "string" && (kept.base === null || typeof kept.base === "string") && typeof kept.version === "string" && typeof kept.by === "string" ? kept : null;
	} catch {
		return null;
	}
}

/** The newest one. An older one of another window comes at the next edit, once this one is saved. */
export function readFileDraft(key: string): FileDraft | null {
	try {
		return draftKeys(key).map(readOne).filter((draft) => draft !== null).sort((a, b) => b.at - a.at)[0] ?? null;
	} catch {
		return null;
	}
}

/** False where the browser has no room for it: then it stands only on the page. */
export function keepFileDraft(key: string, draft: Omit<FileDraft, "at">): boolean {
	const name = `${startOf(key)}${draft.by}`;
	for (const base of draft.base === null ? [null] : [draft.base, null]) {
		try {
			localStorage.setItem(name, JSON.stringify({ ...draft, base, at: Date.now() } satisfies FileDraft));
			return true;
		} catch { /* no room for it: once more without the text it began with */ }
	}
	return false;
}

/** The one of one go, or all of them where the file itself is gone. */
export function dropFileDraft(key: string, by?: string): void {
	try {
		for (const name of by === undefined ? draftKeys(key) : [`${startOf(key)}${by}`]) localStorage.removeItem(name);
	} catch { /* none kept */ }
}

/** A draft whose words are in the file by now. The window that kept it may be writing on: what it kept there since stays. */
export function dropSavedDraft(key: string, draft: FileDraft): void {
	if (readOne(`${startOf(key)}${draft.by}`)?.text === draft.text) dropFileDraft(key, draft.by);
}

/** The file has another name now, and its words come back there. */
export function moveFileDrafts(from: string, to: string): void {
	try {
		for (const name of draftKeys(from)) {
			const words = localStorage.getItem(name);
			// Taken away first: a browser that is nearly full has no room for it twice.
			localStorage.removeItem(name);
			try {
				if (words !== null) localStorage.setItem(`${startOf(to)}${name.slice(startOf(from).length)}`, words);
			} catch {
				localStorage.setItem(name, words!);
			}
		}
	} catch { /* none kept */ }
}

/** A deleted file's words wait beside it: they come back with it, and go with it. */
const deletedKey = (roomId: string, token: string): string => draftKey(roomId, `deleted/${token}`);
export const draftsDeleted = (roomId: string, path: string, token: string): void => moveFileDrafts(draftKey(roomId, path), deletedKey(roomId, token));
export const draftsPutBack = (roomId: string, token: string, path: string): void => moveFileDrafts(deletedKey(roomId, token), draftKey(roomId, path));
/** A file that went to another room takes its words along: they wait there under the name it has there. */
export const draftsWent = (roomId: string, token: string, to: string, path: string): void => moveFileDrafts(deletedKey(roomId, token), draftKey(to, path));
export const draftsGone = (roomId: string, token: string): void => dropFileDraft(deletedKey(roomId, token));

/** As long as the earlier versions of a file. */
const KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/** `key` is null for one of another profile's. */
function dropWhere(goes: (key: string | null, at: number) => boolean): void {
	try {
		for (const name of allNames()) {
			// The key is a whole text of JSON, and the go behind it holds no quotation mark.
			const key = name.startsWith(`${ofData()}"`) ? JSON.parse(name.slice(ofData().length, name.lastIndexOf("\"") + 1)) as string : null;
			if (goes(key, readOne(name)?.at ?? 0)) localStorage.removeItem(name);
		}
	} catch { /* none kept */ }
}
/** Words nobody came back to: they don't stay in the browser for ever. */
export const dropOldDrafts = (now: number = Date.now()): void => dropWhere((_, at) => now - at > KEPT_MS);
/** The room is deleted, and its files' words with it. */
export const dropRoomDrafts = (roomId: string): void => dropWhere((key) => key?.startsWith(`${roomId}:`) === true);

/** What an editor begins with: the text a draft was written over, as far as it is known. */
export const draftStart = (now: EditText, draft: FileDraft | null): EditText => {
	if (!draft) return now;
	if (draft.base !== null) return { version: draft.version, text: draft.base };
	return draft.version === now.version ? now : { version: draft.version, text: "" };
};

/** Tells one text from another without holding it: a page has no quicker way to a real hash. */
export function textMark(text: string): string {
	let a = 0xdeadbeef, b = 0x41c6ce57;
	for (let at = 0; at < text.length; at++) {
		const code = text.charCodeAt(at);
		a = Math.imul(a ^ code, 2654435761);
		b = Math.imul(b ^ code, 1597334677);
	}
	return `${text.length}:${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}
