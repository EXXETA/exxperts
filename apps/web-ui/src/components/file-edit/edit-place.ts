import type { EditText } from "../../../../web-server/src/room-folder-shapes";
import { apiFetch, fetchJson } from "../../api";
import { changedFileUrl, folderFilesChanged, folderTextUrl, leftUnsaved } from "../../folder-changes";
import { LOCAL_ACTION } from "../../folder-urls";
import { draftKey, moveFileDrafts } from "./file-draft";

/** Where a text lies that a person writes on: how it is read and saved, and how the page learns that somebody else saved it. */

export interface TextSave { /** The version it goes over. */ from: string; text: string; /** One go at the text: its saves are one change. */ editing: string; /** The person chose the other text: this one is only kept. */ aside?: boolean; /** The person chose it over the other one, which has to be kept; "anyway": they know that it can't be. */ over?: boolean | "anyway" }

export type Watch = (seen: string | null, signal: AbortSignal) => Promise<{ save: string | null; ok: boolean }>;

export interface EditPlace {
	/** What a text that isn't saved yet is kept under in this browser. */
	key: string;
	read(signal?: AbortSignal): Promise<EditText>;
	/** A 409 brings the text as it is now (`now`), where it changed meanwhile. `keepalive`: the page is being closed. */
	write(save: TextSave, keepalive?: boolean): Promise<Response>;
	/** The save of the text that is there now, answered once it is another than `seen`, or after a while. Left out where nobody else writes. */
	watch?: Watch;
	/** The person left it, and what they wrote isn't in it yet: it waits in this browser, or only on this page where there is no room for it (`loose`). */
	leftUnsaved?(loose: boolean): void;
	/** It was saved: whatever else on the page shows it reads it again. */
	changed(): void;
}

/** After that the app counts as not reached. A save that arrived all the same is known by its words. */
const ANSWERS_MS = 20_000;

export const watchOf = (roomId: string, path: string): Watch => async (seen, signal) => {
	const answer = await apiFetch(changedFileUrl(roomId, path), { headers: { ...LOCAL_ACTION, ...(seen ? { "If-None-Match": seen, Prefer: "wait" } : {}) }, signal });
	void answer.body?.cancel().catch(() => {});
	return { save: answer.headers.get("etag"), ok: answer.ok };
};

const AGAIN_MS = 3_000;
/** The room or another program saves the file while it is open: `look` is told each time, until `signal`. `now`: at once too, since it may have been saved while the editor opened. */
export async function followSaves(watch: Watch | undefined, look: () => Promise<void>, signal: AbortSignal, now = false): Promise<void> {
	let seen: string | null = null;
	while (watch && !signal.aborted) {
		try {
			const { ok, save } = await watch(seen, signal);
			if (ok && (now || seen !== null)) await look();
			now = false;
			seen = save;
			if (!seen) await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
		} catch {
			if (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
		}
	}
}

/** A file of the room's folders, by its whole path, or a chat file, as `files/` and its name. */
export function filePlace(roomId: string, path: string): EditPlace {
	return {
		key: draftKey(roomId, path),
		async read(signal) {
			const { was = [], ...now } = await fetchJson<EditText>(folderTextUrl(roomId, path), { headers: LOCAL_ACTION, ...(signal ? { signal } : {}) });
			// The room's own folder got another name since they wrote: their words come along.
			for (const before of was) if (before !== path) moveFileDrafts(draftKey(roomId, before), draftKey(roomId, path));
			return now;
		},
		write: (save, keepalive = false) => apiFetch(folderTextUrl(roomId, path), { method: "POST", keepalive, headers: { "Content-Type": "application/json", ...LOCAL_ACTION }, body: JSON.stringify({ path, ...save }), ...(keepalive ? {} : { signal: AbortSignal.timeout(ANSWERS_MS) }) }),
		watch: watchOf(roomId, path),
		leftUnsaved: (loose) => leftUnsaved(path.split(/[\\/]/).pop()!, loose),
		changed: () => folderFilesChanged(roomId),
	};
}
