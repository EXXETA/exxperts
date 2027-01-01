import { fetchJson } from "./api";
import { type FilesAsShown, keepShown, readFolderPlaces, shownFor } from "./components/folder-files";
import { isKept, keepAhead } from "./components/kept-state";
import type { BrowserState } from "./components/room-browser";

/** Under these names the Browser keeps what it showed last (kept-state.ts). */
export const browserKept = (roomId: string): string => `browser:${roomId}`;
export const browserViewKept = (roomId: string): string => `browser-view:${roomId}`;

const onTheWay = new Set<string>();
/** Once at a time: the pointer comes to the button, and the press opens the panel a moment later. */
function once(what: string, read: () => Promise<void>): void {
	if (onTheWay.has(what)) return;
	onTheWay.add(what);
	// What fails here is read again, and said, by the place itself.
	void read().catch(() => {}).finally(() => onTheWay.delete(what));
}

/**
 * What the Files and the Browser of a room open with, read as its panel opens on any place, unless it is here
 * already: a press on another one then shows it whole, in one picture.
 */
export function readPlacesAhead(roomId: string, folders: { current: FilesAsShown | null }): void {
	const room = `/api/persistent-agents/${encodeURIComponent(roomId)}`;
	if (!isKept(browserKept(roomId))) once(browserKept(roomId), async () => {
		const state = await fetchJson<BrowserState>(`${room}/browser`);
		keepAhead(browserKept(roomId), state);
		keepAhead(browserViewKept(roomId), state.view);
	});
	if (!shownFor(folders, roomId)) once(`folders:${roomId}`, async () => {
		const read = await readFolderPlaces(roomId);
		if (folders.current?.roomId !== roomId) keepShown(folders, read);
	});
}
