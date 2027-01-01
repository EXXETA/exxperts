import fs from "node:fs";
import path from "node:path";
import type { PersistentRoomCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { noteStep } from "./room-file-steps.js";
import { RoomFilesError } from "./room-files.js";
import { renameFolderFile } from "./room-folder-changes.js";
import type { FileStep } from "./room-folder-shapes.js";

/** Larger files are never written out again by an AI. */
const COMPARED_MAX = 1024 * 1024;

/**
 * Renames the file (rename-meant.ts) instead of writing `to`, or null where the write is one of its own: with other words in it, or in
 * another folder. An empty write whose old file isn't there throws, as it would leave an empty file.
 */
export async function renamedInstead(policy: PersistentRoomCapabilityPolicy, from: { real: string; shown: string; exists: boolean }, to: { real: string; shown: string }, content: string): Promise<{ text: string; details: { ok: true; renamedFrom: string; fileStep?: FileStep } } | null> {
	const empty = content.trim() === "", there = from.exists ? fs.lstatSync(from.real, { throwIfNoEntry: false }) : undefined;
	if (!there?.isFile()) {
		if (empty) throw new RoomFilesError("path_not_found", `Nothing was renamed: there is no file ${from.shown}. Look with ls what it is called.`);
		return null;
	}
	if (path.dirname(from.real) !== path.dirname(to.real)) return null;
	if (!empty && (there.size > COMPARED_MAX || fs.readFileSync(from.real, "utf-8").trim() !== content.trim())) return null;
	const { path: real, name } = await renameFolderFile(policy, from.real, path.basename(to.real)), now = fs.lstatSync(real);
	const step = noteStep(policy.agentId, [{ path: real, shown: to.shown, did: "moved", from: from.real, fromShown: from.shown, now: { size: now.size, saved: now.mtimeMs } }]);
	return { text: `Renamed: ${from.shown} is ${name} now, with everything that was in it. Nothing is left under the old name.`, details: { ok: true, renamedFrom: path.basename(from.shown), ...(step ? { fileStep: step } : {}) } };
}
