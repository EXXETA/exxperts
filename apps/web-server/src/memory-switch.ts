// The Memory switch: the one reader of whether a room learns. Read through
// contentRoomOf, as the maintenance settings are. Off on a shared server
// whatever the file holds.
//
// File: <room>/runtime/memory-switch.json = { "schemaVersion": 1, "on": boolean, "changedAt": "<ISO time>", "byUpdate"?: true }.
// byUpdate: the update turned it on and nobody moved it since; any move writes the file without it.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { contentRoomOf, refuseContentWriteOf } from "./room-content-source.js";
import { isSharedServer } from "./server-hooks.js";
import { isTemporaryRoom } from "./temporary-room.js";

function switchFile(agentId: string): string {
	return path.join(createPersistentAgentInstance(contentRoomOf(String(agentId ?? "").trim())).runtimeDir(), "memory-switch.json");
}

/** No lock. False on a shared server whatever the file holds, and for a file that is missing or can't be read. Every learn asks it, and nothing else decides whether a room learns. */
export function memoryOn(agentId: string): boolean {
	if (isSharedServer()) return false;
	try {
		const parsed = JSON.parse(fs.readFileSync(switchFile(agentId), "utf-8"));
		return parsed?.schemaVersion === 1 && parsed.on === true;
	} catch {
		return false;
	}
}

/** No lock. When the switch was last turned on; null when it is off, missing or unreadable. */
export function memoryOnSince(agentId: string): Date | null {
	if (!memoryOn(agentId)) return null;
	try {
		const at = new Date(String(JSON.parse(fs.readFileSync(switchFile(agentId), "utf-8"))?.changedAt));
		return Number.isNaN(at.getTime()) ? null : at;
	} catch {
		return null;
	}
}

/** Whether a room learns. `since`: nothing said before it is ever learned; null where the chat from before still is, as after the update. */
export type MemoryLearns = { on: boolean; since: number | null };

/** No lock. What the shortening of a long chat asks of the switch (room-shortening.ts). */
export function memoryLearns(agentId: string): MemoryLearns {
	return { on: memoryOn(agentId), since: memoryOnByUpdate(agentId) ? null : (memoryOnSince(agentId)?.getTime() ?? null) };
}

/** No lock. When the switch last moved, on or off; null when it was never written or can't be read. A start text written before it says rules no longer true. */
export function memorySwitchChangedAt(agentId: string): Date | null {
	if (isSharedServer()) return null;
	try {
		const parsed = JSON.parse(fs.readFileSync(switchFile(agentId), "utf-8"));
		const at = new Date(String(parsed?.changedAt));
		return parsed?.schemaVersion === 1 && !Number.isNaN(at.getTime()) ? at : null;
	} catch {
		return null;
	}
}

/** No lock. Whether the room's switch was ever written, readable or not: the update turns Memory on only where it never was. */
export function memorySwitchWritten(agentId: string): boolean {
	return fs.existsSync(switchFile(agentId));
}

/** No lock. Whether Memory is on because the update turned it on, and nobody moved the switch since. */
export function memoryOnByUpdate(agentId: string): boolean {
	if (!memoryOn(agentId)) return false;
	try {
		return JSON.parse(fs.readFileSync(switchFile(agentId), "utf-8"))?.byUpdate === true;
	} catch {
		return false;
	}
}

/**
 * No lock; a temporary file renamed over the old one. For smokes, lab copies, the switch's route, a message that
 * asks for it (learning-ask.ts), a room's creation and the update only. `runtimeDir`: a room still being built, whose files aren't under its id yet.
 */
export function setMemoryOn(agentId: string, on: boolean, now: Date = new Date(), options: { byUpdate?: true; runtimeDir?: string } = {}): void {
	refuseContentWriteOf(String(agentId ?? "").trim());
	if (on && !options.runtimeDir && isTemporaryRoom(agentId)) throw Object.assign(new Error("A temporary chat remembers nothing."), { statusCode: 409 });
	const file = options.runtimeDir ? path.join(options.runtimeDir, "memory-switch.json") : switchFile(agentId);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, on, changedAt: now.toISOString(), ...(options.byUpdate ? { byUpdate: true } : {}) }, null, 2)}\n`);
}
