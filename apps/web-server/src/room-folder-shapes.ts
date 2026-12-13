/**
 * What the Files panel's folder routes answer (room-folder-files.ts), for the
 * server and the page alike: no import here, so the page reads it as it is.
 */

/** The most entries one level shows: the ls tool's own highest limit. */
export const FOLDER_LEVEL_LIMIT = 2000;

/** The room's own folder, as the panel names it. */
export type RoomFolderPlace =
	| { state: "open"; name: string; path: string }
	| { state: "none" }
	| { state: "moved"; name: string }
	| { state: "refused" };

/** A file a step made or changed, by its path from the room's folder. */
export interface MadeFile {
	path: string;
	created: boolean;
}

/** What a click on a file or folder asks for: open the file in its program, or show it where it is. */
export type FolderFileAction = "open" | "show";

export interface RoomFolderPlaces {
	room: RoomFolderPlace;
	/** The room's Also allowed folders the fence opens now: none while the room's own folder doesn't open. */
	alsoAllowed: { name: string; path: string; access: "read" | "write" }[];
	/** Where a file is shown: macOS or Windows; elsewhere the folders list, and nothing opens or shows. */
	system: "mac" | "windows" | null;
}

export interface FolderEntry {
	name: string;
	path: string;
	kind: "folder" | "file";
	/** How a file opens: in Word, in Excel, or in its program; null when it is only shown, as a kind that runs is. */
	opens: "word" | "excel" | "open" | null;
}

export interface FolderLevel {
	entries: FolderEntry[];
	/** Entries the room's tools leave out too: secrets and the app's own data. */
	hidden: number;
	/** More entries than FOLDER_LEVEL_LIMIT: the rest is in Finder or Explorer. */
	more: boolean;
}
