// The pictures sent along with a room's newest messages, read before the room opens: a picture's height is known only once
// it is here, and one that came after the room moved every message above and below it.
import { whenForgotten } from "./components/kept-state";
import { filesKept, keepFiles, keptDrops } from "./room-kept";
import { listRoomFiles, type RoomShelfFile, roomFileUrl } from "./room-files-api";
import type { ChatItem } from "./types";

// The extensions the viewer renders inline as a picture (ArtifactViewer.tsx):
// only these get a thumbnail in the bubble; every other file stays a chip.
const THUMBNAIL_EXTENSIONS = new Set([".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp"]);
export const hasThumbnail = (extension: string): boolean => THUMBNAIL_EXTENSIONS.has(extension.toLowerCase());

/** A picture by its save: one saved again under its name is read again, and the same one stands at once. */
export const pictureUrl = (url: string, listed: { mtimeMs: number } | undefined): string => (listed ? `${url}${url.includes("?") ? "&" : "?"}v=${Math.round(listed.mtimeMs)}` : url);

/** So many of the newest are read ahead, and so many stay read, for the way back. */
const AHEAD = 3, KEPT = 12;
const kept = new Map<string, HTMLImageElement>();
whenForgotten(() => kept.clear());

export async function readPicturesAhead(roomId: string, items: readonly ChatItem[]): Promise<void> {
	const sent = items.flatMap((item) => (item.kind === "user" ? item.attachments ?? [] : []));
	if (sent.length === 0) return;
	const drops = keptDrops();
	let files: readonly RoomShelfFile[] | undefined = filesKept(roomId);
	if (!files) {
		files = await listRoomFiles(roomId);
		if (keptDrops() !== drops) return;
		keepFiles(roomId, files);
	}
	await Promise.all(sent.filter(({ extension }) => hasThumbnail(extension)).slice(-AHEAD).map(({ name }) => {
		const file = files.find((each) => each.name === name);
		if (!file) return;
		const url = pictureUrl(roomFileUrl(roomId, name), file), picture = kept.get(url) ?? new Image();
		kept.delete(url);
		kept.set(url, picture);
		if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
		picture.src ||= url;
		return picture.decode().catch(() => undefined);
	}));
}
