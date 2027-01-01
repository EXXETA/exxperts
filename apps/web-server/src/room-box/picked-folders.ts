import fs from "node:fs";
import path from "node:path";

import { persistentAgentRootPath } from "../persistent-room-workspace-policy.js";
import { onlyLooking, savedJsonOrThrow } from "../saved-text.js";
import { isSharedServer } from "../server-hooks.js";
import { type AlsoAllowedFolder, writeRoomJson } from "./also-allowed.js";

/** A folder as the disk has it now, by its own entry: a folder that is no link, with its disk and file number, or null. */
export function folderIdentity(folder: string): { dev: bigint; ino: bigint } | null {
	try {
		const seen = fs.lstatSync(folder, { bigint: true });
		return seen.isDirectory() && !seen.isSymbolicLink() ? { dev: seen.dev, ino: seen.ino } : null;
	} catch {
		return null;
	}
}

/**
 * The folders the person picked for this room in the computer's own window: "Work here" on one of them needs no second
 * window (folder-question.ts). Each by its real path and its numbers on the disk, so another folder of that name is not
 * it, and with what the pick was for. Taken off by the person, a folder is forgotten here too.
 */
interface PickedFolder { path: string; access: AlsoAllowedFolder["access"]; dev: string; ino: string }

const KEPT = 30;
const pickedFile = (roomId: string): string => path.join(persistentAgentRootPath(roomId), "runtime", "picked-folders.json");

function readPicked(roomId: string): PickedFolder[] {
	const stored = savedJsonOrThrow(pickedFile(roomId));
	return (Array.isArray(stored) ? stored : []).filter((each): each is PickedFolder => typeof each?.path === "string" && typeof each.dev === "string" && typeof each.ino === "string" && (each.access === "read" || each.access === "write"));
}

/** The window gave this folder for this room. One that can't be noted only means the window opens again. */
export function notePicked(roomId: string, folder: string, access: AlsoAllowedFolder["access"]): void {
	const seen = isSharedServer() ? null : folderIdentity(folder);
	if (!seen) return;
	const [dev, ino] = [String(seen.dev), String(seen.ino)];
	try {
		const picked = readPicked(roomId), before = picked.find((each) => each.path === folder && each.dev === dev && each.ino === ino);
		writeRoomJson(pickedFile(roomId), [...picked.filter((each) => each.path !== folder), { path: folder, access: before?.access === "write" ? before.access : access, dev, ino }].slice(-KEPT));
	} catch {}
}

/** Whether the person picked this very folder for this room before, for at least this access. */
export const pickedBefore = (roomId: string, folder: { real: string; dev: string; ino: string }, access: AlsoAllowedFolder["access"]): boolean =>
	!isSharedServer() && onlyLooking(() => readPicked(roomId), []).some((each) => each.path === folder.real && each.dev === folder.dev && each.ino === folder.ino && (each.access === "write" || access === "read"));

/** The person took the folder away from the room, or its right to change files there. Throws where that can't be saved. */
export function forgetPicked(roomId: string, folder: string, only?: "changes"): void {
	const picked = readPicked(roomId);
	if (!picked.some((each) => each.path === folder)) return;
	writeRoomJson(pickedFile(roomId), picked.flatMap((each) => (each.path !== folder ? [each] : only ? [{ ...each, access: "read" as const }] : [])));
}

// The page's own way to choose a room's folder: it opens the window first and then names what that gave, so the server keeps the last one until it is named.
let windowGave: string | null = null;
export const windowGaveFolder = (folder: string | null): void => { windowGave = folder; };
export function fromWindow(folder: string): boolean {
	const gave = windowGave !== null && windowGave === folder;
	windowGave = null;
	return gave;
}
