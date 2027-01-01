import type { DeletedFile, KeptVersions, VersionWords } from "../../web-server/src/room-folder-shapes";
import { ApiRequestError, fetchJson } from "./api";
import { draftKey, draftsDeleted, draftsGone, draftsPutBack, moveFileDrafts } from "./components/file-edit/file-draft";
import { folderFileUrl, LOCAL_ACTION } from "./folder-urls";

/**
 * What the person changes in the room's folders from the page, at the computer: another name, delete and put back, and an
 * earlier version of a file the room changed (web-server/src/room-folder-changes.ts). A chat file goes the same way, on a
 * phone too: there it is `files/` and its name.
 */

/** A chat file's path: `files/` and its name. A folder file's is always the whole one. */
const CHAT_FILE = "files/";

export const folderAt = (roomId: string, route: string, query: Record<string, string> = {}): string => {
	const { path, ...rest } = query;
	const chat = path?.startsWith(CHAT_FILE) ? path.slice(CHAT_FILE.length) : null;
	const asked = new URLSearchParams(chat === null ? query : rest).toString();
	return `/api/persistent-agents/${encodeURIComponent(roomId)}/${chat === null ? "folder" : `files/${encodeURIComponent(chat)}`}/${route}${asked ? `?${asked}` : ""}`;
};

export const postToFolder = async <T>(roomId: string, route: string, body: Record<string, unknown>): Promise<T> => {
	const answer = await fetchJson<T>(folderAt(roomId, route, typeof body.path === "string" ? { path: body.path } : {}), { method: "POST", headers: { "Content-Type": "application/json", ...LOCAL_ACTION }, body: JSON.stringify(body) });
	folderFilesChanged(roomId);
	return answer;
};

const listeners = new Set<(roomId: string) => void>();
export const folderFilesChanged = (roomId: string): void => { for (const listener of listeners) listener(roomId); };
/** Told each time the page changed a file of a room's folders, so every list of them is read again. */
export function onFolderFilesChanged(listener: (roomId: string) => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}

const unsavedListeners = new Set<(name: string, loose: boolean) => void>();
export const leftUnsaved = (name: string, loose: boolean): void => { for (const listener of unsavedListeners) listener(name, loose); };
/** Told when a person closed a file they wrote in before all of it could be saved. `loose`: the browser had no room for it either. */
export function onLeftUnsaved(listener: (name: string, loose: boolean) => void): () => void {
	unsavedListeners.add(listener);
	return () => { unsavedListeners.delete(listener); };
}

export async function renameFolderFile(roomId: string, path: string, newName: string): Promise<{ path: string; name: string }> {
	const renamed = await postToFolder<{ path: string; name: string }>(roomId, "rename", { path, newName });
	moveFileDrafts(draftKey(roomId, path), draftKey(roomId, renamed.path));
	return renamed;
}
export async function deleteFolderFile(roomId: string, path: string): Promise<{ token: string }> {
	const deleted = await postToFolder<{ token: string }>(roomId, "delete", { path });
	draftsDeleted(roomId, path, deleted.token);
	return deleted;
}
export async function putBackFolderFile(roomId: string, token: string): Promise<{ path: string; name: string }> {
	const back = await postToFolder<{ path: string; name: string }>(roomId, "deleted", { token, action: "put back" }); // not shown
	draftsPutBack(roomId, token, back.path);
	return back;
}
export async function removeDeletedFile(roomId: string, token: string): Promise<{ ok: true }> {
	const removed = await postToFolder<{ ok: true }>(roomId, "deleted", { token, action: "remove" });
	draftsGone(roomId, token);
	return removed;
}
export const unlockFolderFile = (roomId: string, path: string, password: string) => postToFolder<{ pages: number | null }>(roomId, "unlock", { path, password });
export const listDeletedFiles = async (roomId: string): Promise<DeletedFile[]> => (await fetchJson<{ files: DeletedFile[] }>(folderAt(roomId, "deleted"), { headers: LOCAL_ACTION })).files;

export const fileVersions = (roomId: string, path: string) => fetchJson<KeptVersions>(folderAt(roomId, "versions", { path }), { headers: LOCAL_ACTION });
export const versionWords = async (roomId: string, path: string, version: string): Promise<string[] | null> => (await fetchJson<VersionWords>(folderAt(roomId, "version", { path, version, words: "1" }), { headers: LOCAL_ACTION })).lines;
/** The file as that version had it; `from` is the version it had until now, for the way back. `seen`: the newest one the person had before them: refused where the file is another by now, and every list is read again. */
export const goBackTo = (roomId: string, path: string, version: string, seen: string) => postToFolder<{ from: string }>(roomId, "version", { path, version, seen }).catch((error: unknown) => {
	folderFilesChanged(roomId);
	throw error;
});
/** Whether a file couldn't be read because it lies there no more. */
export const isGone = (error: unknown): boolean => error instanceof ApiRequestError && error.status === 404;
/** A text as it is edited beside the chat (components/file-edit). */
export const folderTextUrl = (roomId: string, path: string): string => folderAt(roomId, "text", { path });
/** The bytes of a file that is changed beside the chat. */
export const changedFileUrl = (roomId: string, path: string): string => (path.startsWith(CHAT_FILE) ? `/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(path.slice(CHAT_FILE.length))}?download=1` : folderFileUrl(roomId, path));
