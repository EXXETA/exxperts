import type { ShelfUnreadable } from "../../web-server/src/shelf-file-unreadable";
import type { FolderEntry } from "../../web-server/src/room-folder-shapes";
import { draftKey, draftsDeleted, draftsGone, draftsPutBack, moveFileDrafts } from "./components/file-edit/file-draft";
import { apiFetch, COMES_LAST, fetchJson, serverSentence } from "./api";
import { asItCame, language, t } from "./words";

/**
 * Room files API (files UI slice) — the shelf's HTTP face for the panel and
 * the composer. Uploads ride base64 JSON like the skills upload (no multipart
 * anywhere in the app).
 */

export interface RoomShelfFile {
	name: string;
	bytes: number;
	mtimeMs: number;
	origin: "room" | "user";
	/** It came out of a mail, or is a job's report. */
	from?: "mail" | "folder" | "job" | "app";
	madeAt?: string;
	/** The picture it was made from, while that one is in Files too. */
	madeFrom?: string;
	pages: number | null;
	extension: string;
	/** Why the room can't read it, when it can't. */
	unreadable?: ShelfUnreadable;
	/** At the computer: the program a fresh copy of it opens in. */
	opens?: FolderEntry["opens"];
}

export interface RoomFileUploadResult {
	name: string;
	bytes: number;
	/** What it holds, for `stageRoomFileDelete`. */
	version: string;
	kind: "text" | "pdf" | "docx" | "xlsx" | "pptx" | "image" | "unreadable";
	extension: string;
	pages?: number;
	parseNote?: string;
	unreadable?: ShelfUnreadable;
}

const FILES_CHANGED = "exxperts:room-files-changed";
/** Something outside the Files panel put a file in the room, so an open panel shows it at once. */
export const roomFilesChanged = (): void => void window.dispatchEvent(new Event(FILES_CHANGED));
export function onRoomFilesChanged(read: () => void): () => void {
	window.addEventListener(FILES_CHANGED, read);
	return () => window.removeEventListener(FILES_CHANGED, read);
}

/** The password goes to the file's reader once and is kept nowhere (web-server/src/unlock-pdf.ts). */
export const unlockRoomFile = (roomId: string, name: string, password: string) => fetchJson<{ pages: number | null }>(`/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}/unlock`, {
	method: "POST",
	headers: { "Content-Type": "application/json" },
	body: JSON.stringify({ password }),
});

export async function listRoomFiles(roomId: string): Promise<RoomShelfFile[]> {
	const data = await fetchJson<{ files: RoomShelfFile[] }>(`/api/persistent-agents/${encodeURIComponent(roomId)}/files`, COMES_LAST);
	return data.files;
}

/** What a refused file is told with, by its name: several are often added at once. */
export function fileNotAdded(name: string, error: unknown): string {
	const why = (error as Error | undefined)?.message || "This file could not be added.", english = asItCame(why);
	const short = name.length > 60 ? `${name.slice(0, 45)}…${name.slice(-12)}` : name;
	// Its name takes the place of "This file" in English alone: elsewhere the words around it would change with it.
	if (/^This file /.test(english)) return language() === "en" ? `“${short}”${english.slice("This file".length)}` : `“${short}”: ${why}`;
	return t("“{name}” wasn't added. {why}", { name: short, why });
}

export function uploadRoomFile(roomId: string, filename: string, contentBase64: string): Promise<RoomFileUploadResult> {
	return fetchJson<RoomFileUploadResult>(`/api/persistent-agents/${encodeURIComponent(roomId)}/files`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ filename, contentBase64 }),
	});
}

// Unified delete (files-management slice): ONE delete path with one semantics.
// Stage opens the undo window (the file leaves shelf, panel, and manifest at
// once); undo brings it back (the server may return a collision-rule name if
// the old one was retaken); commit makes the bytes and reading cache go — the
// toast expiry calls it, the staging chip's ✕ calls it immediately.
// With `version`, only while the file still holds that: else it is refused and stays.
export async function stageRoomFileDelete(roomId: string, name: string, version?: string): Promise<string> {
	const data = await fetchJson<{ ok: true; token: string }>(`/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}/delete`, { method: "POST", ...(version ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version }) } : {}) });
	draftsDeleted(roomId, `files/${name}`, data.token);
	return data.token;
}

export async function undoRoomFileDelete(roomId: string, name: string, token: string): Promise<string> {
	const data = await fetchJson<{ name: string }>(`/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}/delete/undo`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ token }),
	});
	draftsPutBack(roomId, token, `files/${data.name}`);
	return data.name;
}

export async function commitRoomFileDelete(roomId: string, name: string, token: string): Promise<void> {
	await fetchJson<{ ok: true }>(`/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}/delete/commit`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ token }),
	});
	draftsGone(roomId, token);
}

/** Inline rename: returns the final shelf name (the collision rule may have stepped in) and whether it did. */
export async function renameRoomFile(roomId: string, name: string, newName: string): Promise<{ name: string; collided: boolean; unchanged: boolean }> {
	const renamed = await fetchJson<{ name: string; collided: boolean; unchanged: boolean }>(`/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}/rename`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ newName }),
	});
	if (renamed.name !== name) moveFileDrafts(draftKey(roomId, `files/${name}`), draftKey(roomId, `files/${renamed.name}`));
	return renamed;
}

export function roomFileUrl(roomId: string, name: string, options: { download?: boolean } = {}): string {
	return `/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}${options.download ? "?download=1" : ""}`;
}

/** 💾 Save… — export a snapshot into the folder the native chooser returned, under the name the user chose in the dialog. 409 with code "exists" signals the collision dialog, with the `name` as the file there has it: what the disk doesn't take was replaced in it. */
export async function saveRoomFileToFolder(roomId: string, name: string, targetDir: string, resolution?: "overwrite" | "rename", saveAs?: string): Promise<{ savedTo: string } | { conflict: true; name: string }> {
	const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}/save`, {
		method: "POST",
		headers: { "Content-Type": "application/json", "X-Exxperts-Local-Action": "save-file" },
		body: JSON.stringify({
			targetDir,
			...(saveAs ? { saveAs } : {}),
			...(resolution === "overwrite" ? { overwrite: true } : {}),
			...(resolution === "rename" ? { rename: true } : {}),
		}),
	});
	const data = (await res.json().catch(() => ({}))) as { savedTo?: string; error?: string; code?: string; name?: string };
	if (res.status === 409 && data?.code === "exists") return { conflict: true, name: data.name ?? saveAs ?? name };
	if (!res.ok || !data.savedTo) throw new Error(serverSentence(data) ?? `Save failed (${res.status})`);
	return { savedTo: data.savedTo };
}

/** Chunked base64 reader (skills-api pattern — String.fromCharCode over the whole buffer overflows the arg limit). */
export async function fileToBase64(file: File): Promise<string> {
	const bytes = new Uint8Array(await file.arrayBuffer());
	let binary = "";
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
	}
	return btoa(binary);
}
