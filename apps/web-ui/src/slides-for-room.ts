import { apiFetch } from "./api";
import { folderFileUrl, LOCAL_ACTION } from "./components/folder-files";

/** The slides of a deck the room's script made, drawn for the room to look at (slide-look.ts on the server); null for one that can't be drawn whole. */
export async function slidesForRoom(roomId: string, { path, width, most }: { path?: unknown; width?: unknown; most?: unknown }): Promise<{ pictures: string[]; slides: number } | null> {
	const response = await apiFetch(folderFileUrl(roomId, String(path)), { headers: LOCAL_ACTION });
	if (!response.ok) return null;
	const { slidePictures } = await import("./components/file-previews/office/slide-pictures");
	const { pictures, slides } = await slidePictures(await response.arrayBuffer(), Number(width), Number(most));
	// One missing would shift the others' numbers.
	const drawn = pictures.map((canvas) => canvas?.toDataURL("image/jpeg", 0.85).split(",")[1] ?? "");
	return drawn.includes("") ? null : { pictures: drawn, slides };
}
