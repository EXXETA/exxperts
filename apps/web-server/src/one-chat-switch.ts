// Whether a room is one continuous chat: its chat shortens itself, closes
// segments and keeps every message. Off for every room until the update turns
// it on; off on a shared server whatever the file holds.
//
// File: <room>/runtime/one-chat.json = { "schemaVersion": 1, "on": true, "changedAt": ISO time }.
// changedAt is when it was turned on: only a shortening written since then owes its chat a close.
// Written only by setOneChat: no route, control, setting or record field.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { isSharedServer } from "./server-hooks.js";

/** The switch's file: what a list row read through a conversation's record is fingerprinted on (persistent-agent-row-cache.ts). */
export function oneChatSwitchPath(agentId: string): string {
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), "one-chat.json");
}

/** No lock. False on a shared server whatever the file holds, and for a file that is missing or can't be read. */
export function oneChatOn(agentId: string): boolean {
	if (isSharedServer()) return false;
	try {
		const parsed = JSON.parse(fs.readFileSync(oneChatSwitchPath(agentId), "utf-8"));
		return parsed?.schemaVersion === 1 && parsed.on === true;
	} catch {
		return false;
	}
}

/** No lock. When the switch was turned on; null when it is off, missing or unreadable, or on with no time written. */
export function oneChatSince(agentId: string): Date | null {
	if (!oneChatOn(agentId)) return null;
	try {
		const at = new Date(String(JSON.parse(fs.readFileSync(oneChatSwitchPath(agentId), "utf-8"))?.changedAt));
		return Number.isNaN(at.getTime()) ? null : at;
	} catch {
		return null;
	}
}

/**
 * No lock; a temporary file renamed over the old one. For smokes, lab copies, a room's creation and the update only.
 * Turning on a switch already on keeps when it was turned on. `runtimeDir`: a room still being built.
 */
export function setOneChat(agentId: string, on: boolean, now: Date = new Date(), runtimeDir?: string): void {
	const file = runtimeDir ? path.join(runtimeDir, "one-chat.json") : oneChatSwitchPath(agentId);
	const since = on ? oneChatSince(agentId) : null;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, on, changedAt: (since ?? now).toISOString() }, null, 2)}\n`);
}
