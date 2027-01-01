import { FILE_KINDS, type FileWanted, type FolderWaitAsk, type FolderWaitOffer } from "../../../web-server/src/folder-waits/folder-wait-offer";
import { apiFetch } from "../api";
import { listOf, said } from "../words";

export type { FileWanted, FolderWaitAsk, FolderWaitOffer };
/** Why no file is seen now. */
export type FolderTrouble = "gone" | "denied" | "refused";
/** What a room does when a file arrives, as the server keeps it (folder-waits/folder-wait-routes.ts). Away from the computer `folder` is its name alone. */
export interface FolderWaitShown extends FolderWaitAsk {
	id: string;
	createdAt: number;
	paused?: true;
	requestId?: string;
	/** The room is at what arrived, or will be once the person has left it. */
	works?: "now" | "soon";
	trouble?: FolderTrouble;
	/** As often as it may start in a day: the rest comes later. */
	full?: true;
	/** Files that arrived and are too large for the room, the newest. */
	tooLarge?: string;
	times: number;
	/** The newest runs, each with the names of its files. */
	ran: { at: number; files: string[] }[];
}
export interface FolderWaitRoom { id: string; name: string; waits: FolderWaitShown[] }

async function asked<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
	const answer = await apiFetch(path, body === undefined ? { method, signal } : { method, signal, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json().catch(() => null) as (T & { error?: string }) | null;
	if (!answer.ok || read === null) throw Object.assign(new Error(read?.error ?? ""), { status: answer.status });
	return read;
}
const at = (roomId: string, id?: string): string => `/api/persistent-agents/${encodeURIComponent(roomId)}/folder-waits${id === undefined ? "" : `/${encodeURIComponent(id)}`}`;

export const everyFolderWait = () => asked<{ rooms: FolderWaitRoom[] }>("/api/folder-waits");
export const roomFolderWaits = (roomId: string) => asked<{ waits: FolderWaitShown[] }>(at(roomId));
/** `start`: with the files that are there already. */
export const makeFolderWait = (roomId: string, ask: FolderWaitAsk, start: boolean, requestId: string) => asked<{ wait: FolderWaitShown }>(at(roomId), "POST", { ...ask, start, requestId });
export const changeFolderWait = (roomId: string, id: string, ask: FolderWaitAsk) => asked<{ waits: FolderWaitShown[] }>(at(roomId, id), "PUT", ask);
export const pauseFolderWait = (roomId: string, id: string, paused: boolean) => asked<{ waits: FolderWaitShown[] }>(at(roomId, id), "PATCH", { paused });
export const deleteFolderWait = (roomId: string, id: string) => asked<{ waits: FolderWaitShown[] }>(at(roomId, id), "DELETE");

/** The folders most files arrive in, as far as this computer has them. */
export const usualFolders = () => asked<{ folders: string[] }>("/api/folder-waits/usual");
/** One look at a folder the person chose: whether it can be watched, and how many files that count are there now. */
export const lookAtFolder = (roomId: string, folder: string, wanted: FileWanted, signal?: AbortSignal) => asked<{ folder: string; there: number } | { trouble: FolderTrouble }>("/api/folder-waits/look", "POST", { roomId, folder, ...wanted }, signal);

/** "PDFs with “invoice” or “bill” in the name", as wantedWords() says it to a room. */
export function wantedSaid({ kind, words }: FileWanted): string {
	const what = said(FILE_KINDS[kind].many), names = listOf(words.map((word) => `“${word}”`), "or");
	return names ? `${what} with ${names} in the name` : what;
}

/** What went wrong, in the server's words where it answered. */
export const troubleOf = (error: unknown): string => (error instanceof Error && error.message && "status" in error ? said(error.message) : "That didn't go through. Try again.");
