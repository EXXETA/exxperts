import type { OfferedFile } from "./copy-parts.js";

/** What the page and the server say to each other of a copy (copy-routes.ts), apart from the server's own code so that the page can read it. */

export interface CopyRoom {
	id: string;
	name: string;
	/** When the room was made, in milliseconds: with its id, what tells one room from another. */
	createdAt: number;
	archived: boolean;
	/** Kept from phones: it stays so. */
	hidden: boolean;
	look: unknown;
	notes: number;
	files: number;
	tasks: number;
	lastUsed: number | null;
	/** Files in the folder it had of its own; null when it had none. */
	folderFiles: number | null;
	bytes: number;
}

/** What stays behind of rooms' folders, counted. */
export interface LeftHere {
	/** Files and folders that hold keys by custom. */
	keys: number;
	madeAgain: number;
	links: number;
	/** Rooms that work in a folder their person chose. */
	otherFolders: number;
	/** Tasks that start when a file or a mail comes, where there are any: they name this computer's folders and accounts. */
	waits?: number;
}
/** What no computer would take back, damaged here or named as no copy holds it: one such file in it, and all the rooms would be refused there. And what of a person's own files and folders the disk doesn't give. */
export interface StaysOut {
	/** Rooms that lack a file they can't be without. */
	rooms: string[];
	/** The first few by name, each in its room; null for one that belongs to all rooms. */
	files: { room: string | null; place: string }[];
	/** How many more files there are. */
	more: number;
}
export interface CopyWhat { rooms: CopyRoom[]; bytes: number; files: number; leftHere: LeftHere; staysOut: StaysOut; madeAt: number }

/** How a download ended, as the desktop app tells it (download-told.ts in apps/desktop): only "completed" has its file where the person chose. */
export const DOWNLOAD_ENDS = ["completed", "cancelled", "interrupted"] as const;
export type DownloadEnd = (typeof DOWNLOAD_ENDS)[number];

/** "sent": all its bytes are handed over, which doesn't say that a file was kept. `told`: the desktop app will say whether one was. */
export type Saving = { id: string; state: "waiting" | "saving" | "sent" | "saved" | "cancelled" | "stopped" | "failed"; told: boolean; room: string | null; roomNumber: number; rooms: number; read: number; bytes: number; size: number; /** Files that couldn't be read as it was made, so they are not in it. */ missed: number; staysOut: StaysOut };
/** `kept`: its file was seen to lie where the person chose. Of one that a browser took, nobody can know. */
export type LastCopy = { at: string; size: number; rooms: number; kept: boolean };

export type ComingRoom = Pick<CopyRoom, "id" | "name" | "archived" | "look" | "notes" | "files" | "tasks" | "lastUsed" | "bytes"> & {
	folderFiles: number;
	picture: string | null;
	/** The same room is on this computer already, under this name. */
	here: string | null;
	/** What it will be called, where another room here has its name or no room may be given it. */
	becomes: string | null;
};
export type CameRoom = { id: string; name: string; tasks: { id: string; name: string }[]; archived: boolean };
export type Incoming = {
	id: string;
	state: "receiving" | "looking" | "ready" | "bringing" | "done" | "failed";
	/** Why it failed, for the person. */
	error: string | null;
	madeAt: string | null;
	app: string;
	rooms: ComingRoom[];
	/** What belongs to all rooms and is missing here. */
	shared: OfferedFile[];
	unknown: number;
	room: string | null;
	done: number;
	bytes: number;
	came: CameRoom[];
	/** Rooms whose folder's files stayed in the file, since rooms get no folder on this computer. */
	withoutFolder: number;
	/** Chats whose files are damaged in the copy, by room: the rooms came without them. */
	damagedChats: { room: string; chats: number }[];
	/** What belongs to all rooms, was wanted and couldn't be written here. */
	notIn: OfferedFile[];
};

export type CopyNow = { offered: false } | { offered: true; last: LastCopy | null; saving: Saving | null; incoming: Incoming | null };
