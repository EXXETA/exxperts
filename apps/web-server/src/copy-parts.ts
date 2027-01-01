import type { CopyRoom } from "./copy-shapes.js";
import { isKeyFilename } from "./room-files.js";

/**
 * What a copy of the app holds, asked both when one is saved and when one comes in: a list of what goes along, never of
 * what doesn't, so a file nobody thought of stays on this computer and one nobody knows is not taken from a copy.
 *
 * Three kinds of thing never go along. Sign-ins: AI keys, connected apps, the room's browser. What a room may do, such as
 * its folders, commands and connected apps: the other computer's own to decide, so a room starts there as a new one.
 * And work under way, such as a message still waiting: it goes on here, and a second time there would be once too often.
 */

/** Folders of a room that go along whole. */
const ROOM_FOLDERS = [
	"L1a-archive", "L1b", "files",
	"events/absorb", "events/chat-learn", "events/checkpoint", "events/constitution-upgrade", "events/memento", "events/memory-edit", "events/review", "events/structural-review",
	"runtime/effort", "runtime/forgets", "runtime/learn", "runtime/memory-to-tell", "runtime/memory-told", "runtime/pi-sessions", "runtime/segments", "runtime/task-ledger", "runtime/threads",
] as const;

/** Nothing reads `given-setup`, `setup-versions` and `start-form` any more. They go along still: a copy saved by an earlier build holds them, and comes in. */
const ROOM_FILES: ReadonlySet<string> = new Set([
	"L1a.md", "agent.json", "instructions.md", "section_registry.json", "runtime/forget-held-back",
	...[
		"change-count", "chat-deletes-undone", "cleared-screen", "done-left", "effort-settings", "follow-ups", "given-setup", "forget-cleanup", "forget-sweep", "forgotten-by-hand", "global-instructions", "last-used", "learn-model", "maintenance-settings",
		"memory-applied", "memory-held", "memory-switch", "memory-update", "memory-use", "models", "name-in-notes", "one-chat", "preferred-model", "reply-quotes", "sensitive-notes", "setup-versions", "shelf-from", "shelf-migration", "start-form", "state", "suggested-jobs", "summaries-to-notes", "unseen-landed-answer",
	].map((name) => `runtime/${name}.json`),
]);

/**
 * What a room keeps in runtime/ that stays here, by name, each for one of the three reasons above, because it can be
 * made again, or because it names this computer's places. Nothing asks this list while the app runs: a smoke does, so that a new file is put in one list or the other.
 */
export const STAYS_HERE: Readonly<Record<string, "may do" | "under way" | "made again" | "by place">> = {
	"also-allowed-removed.json": "may do", "also-allowed.json": "may do", "bash-settings.json": "may do", "commands-ran.json": "may do", "commands-start-on.json": "may do", "linux-computer.json": "may do", "mcp-settings.json": "may do", "own-folder.json": "may do", "moved-files.json": "by place", "files-on-their-way.json": "under way", "folder-to-work-in.json": "under way", "picture-yes.json": "may do", "picked-folders.json": "may do",
	"protection.json": "may do", "search-asks.json": "may do", "skill-settings.json": "may do", "workspace-default.json": "may do", "workspace-policies": "may do",
	"commit": "under way", "create-unanswered.json": "under way", "held-messages": "under way", "held-quote.json": "under way", "first-job.json": "under way", "held-room-lines.json": "under way", "mail-waits.json": "under way", "call-notes": "under way", "folder-waits.json": "by place", "folder-waits": "by place", "made-from.json": "under way", "memorize-discussion.json": "under way",
	"memorize-run.json": "under way", "new-room-requests.json": "under way", "new-rooms-undone.json": "under way", "remember": "under way", "review-discussion.json": "under way", "review-run.json": "under way",
	"temporary-chat.json": "under way", "shelf-migration-journal": "under way", "shelf-rename-journal": "under way", "turn-pieces": "under way", "waiting-line": "under way", "file-saving": "under way", "forget-notices": "under way", "report-offers.json": "under way", "suggested-name.json": "under way", "chat-calls": "made again",
	"box": "made again", "memorize-page-failures.json": "made again", "python-env": "made again", "reading-cache": "made again", "shelf-trash": "made again",
	// Kept by where each file lies on this computer, and an earlier version may hold a key that the copy leaves out. The page and the file's own Read me say so.
	"file-versions": "by place",
	// Which picture was made from which, told by the file itself on this computer's disk.
	"shelf-made-from.json": "by place",
	// Nothing reads it any more; a room of an earlier build may still have it.
	"given-skills.json": "by place",
};

/** A folder's own picture, as a Mac keeps it: a file that nobody sees, with a line's end in its name. */
const FOLDER_PICTURE = "icon\r";
/** A copy a write leaves beside a file as it goes, and what is no file of the app's. */
const passing = (name: string): boolean => name.includes(".tmp") || name.startsWith(".") || name.toLowerCase() === FOLDER_PICTURE;

/** Whether a file of a room goes along, by its place in the room's folder, written with `/`. */
export function roomPartGoes(place: string): boolean {
	const parts = place.split("/"), name = parts[parts.length - 1]!;
	if (parts[0] === "files") return parts.length > 1 && name.toLowerCase() !== FOLDER_PICTURE && !parts.some((part) => part.startsWith("."));
	return !passing(name) && (ROOM_FILES.has(place) || ROOM_FOLDERS.some((folder) => place.startsWith(`${folder}/`)));
}

/** Whether anything in this folder of a room may go along, so the rest is never even listed. */
export const roomFolderGoes = (place: string): boolean => ROOM_FOLDERS.some((folder) => folder === place || folder.startsWith(`${place}/`) || place.startsWith(`${folder}/`)) || [...ROOM_FILES].some((file) => file.startsWith(`${place}/`));

/** Folders of tools and what they fetched, which come back by themselves; `.git` also holds the settings that send work somewhere. */
const MADE_AGAIN: ReadonlySet<string> = new Set([".git", ".hg", ".svn", "node_modules", ".venv", "venv", "__pycache__", ".cache", ".mypy_cache", ".pytest_cache", ".ruff_cache", ".tox", ".gradle", ".next", ".trash", ".spotlight-v100", ".fseventsd"]);
const NOT_WORTH: ReadonlySet<string> = new Set([".ds_store", "thumbs.db", "desktop.ini", ".localized", FOLDER_PICTURE]);
/** What a copy leaves behind beside the files a room never opens (isKeyFilename): folders of keys, and settings that can hold one. A copy goes to another place, so it leaves more behind. */
const KEY_PLACES: ReadonlySet<string> = new Set([
	".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", "gcloud", ".netrc", ".git-credentials", ".npmrc", ".yarnrc", ".yarnrc.yml", ".pypirc", ".envrc", ".mcp.json", "mcp.json",
	"auth.json", ".exxperts", ".exxeta", ".pi",
]);

/** A Keynote deck has a key's name: whether it is one, its bytes say where it is saved from (copy-save.ts). */
export const deckNamed = (name: string): boolean => name.toLowerCase().endsWith(".key");

/** What a file or folder in a room's own folder is to a copy: along with it, or left here and why. */
export function ownPart(name: string): "goes" | "key" | "made again" | "nothing" {
	const low = name.toLowerCase();
	if (NOT_WORTH.has(low)) return "nothing";
	if (MADE_AGAIN.has(low)) return "made again";
	if (KEY_PLACES.has(low) || low.endsWith(".asc") || low.startsWith(".exxperts") || isKeyFilename(name)) return "key";
	return "goes";
}

/** Whether a file at this place in a room's own folder may come in: what a copy never takes along, it never brings either. */
export const ownPlaceGoes = (place: string): boolean => place.split("/").every((part) => ownPart(part) === "goes" || deckNamed(part));

// --- Where each thing lies in the file ------------------------------------------------------------

/** What the file is and holds, written last: a file cut short has none. */
export const CONTENTS_FILE = "contents.json";
export const READ_ME_FILE = "Read me.txt";
/** What belongs to no one room. The last says which lines of the instructions follow a room's note, and goes with them. */
export const SHARED_FILES = ["all-rooms/instructions.md", "all-rooms/your-name.json", "all-rooms/ask-your-rooms.json", "all-rooms/notes.json", "all-rooms/saved-prompts.json"] as const;
export type SharedFile = (typeof SHARED_FILES)[number];
/** Those the page names where they are missing here. */
export type OfferedFile = Exclude<SharedFile, "all-rooms/notes.json">;

export type CopyPlace = { of: "contents" | "read me" } | { of: "all rooms"; file: SharedFile } | { of: "tasks" | "door"; room: string } | { of: "room" | "folder"; room: string; place: string };

const ROOM_ID = /^[a-z0-9][a-z0-9_-]{0,119}$/;
/** A name no disk and no program reads as a way out: not `.` or `..`, no separator, no sign that hides or turns text. */
const plainPart = (part: string): boolean => part !== "" && part !== "." && part !== ".." && Buffer.byteLength(part) <= 255 && !/[\\/\u0000-\u001f\u007f]/.test(part);
/** The parts of a name in a file of ours, or null for one that leads out of a folder or hides what it is. */
export function partsOfPlace(name: string): string[] | null {
	const parts = name.split("/");
	return name.length > 4096 || !parts.every(plainPart) || /^[a-zA-Z]:/.test(name) ? null : parts;
}

/** What a name in a copy stands for; null for one no copy has, which is then no copy of ours. "unknown": a newer app's, passed over. */
export function placeInCopy(name: string): CopyPlace | "unknown" | null {
	const parts = partsOfPlace(name);
	if (!parts) return null;
	if (name === CONTENTS_FILE) return { of: "contents" };
	if (name === READ_ME_FILE) return { of: "read me" };
	if ((SHARED_FILES as readonly string[]).includes(name)) return { of: "all rooms", file: name as SharedFile };
	if (parts[0] !== "rooms" || parts.length < 3 || !ROOM_ID.test(parts[1]!)) return "unknown";
	const room = parts[1]!, rest = parts.slice(3).join("/");
	if (parts.length === 3) return parts[2] === "tasks.json" ? { of: "tasks", room } : parts[2] === "door.png" ? { of: "door", room } : "unknown";
	if (parts[2] === "room") return roomPartGoes(rest) ? { of: "room", room, place: rest } : "unknown";
	if (parts[2] === "own folder") return ownPlaceGoes(rest) ? { of: "folder", room, place: rest } : "unknown";
	return "unknown";
}

/** Every name the app gives a file of its own; anything else among them is no file of the app's. */
export const APP_NAME = /^[\w@+=,-][\w.@+=, -]*$/;
/** Whether the computer that a copy is brought to takes an entry of this name. One that it doesn't would have it refuse the whole file. */
export function comesBack(name: string): boolean {
	const at = placeInCopy(name);
	return at !== null && at !== "unknown" && (at.of !== "room" || at.place.startsWith("files/") || at.place.split("/").every((part) => APP_NAME.test(part)));
}

export const inRoom = (room: string, place: string): string => `rooms/${room}/room/${place}`;
export const inFolder = (room: string, place: string): string => `rooms/${room}/own folder/${place}`;
export const tasksOf = (room: string): string => `rooms/${room}/tasks.json`;
export const doorOf = (room: string): string => `rooms/${room}/door.png`;

// --- What the file says of itself -----------------------------------------------------------------

/** The form of the file. A number above it is a newer app's, which this one doesn't guess at. */
export const COPY_FORM = 1;

export interface CopyContents {
	is: "exxperts copy";
	form: number;
	app: string;
	madeAt: string;
	entries: number;
	rooms: CopyRoom[];
}
