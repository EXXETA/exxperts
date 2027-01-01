/**
 * With which accounts a room makes pictures without asking: none, until the person answers the question with Allow for this
 * room (make-picture-tool.ts) or allows it under "What the room may do". Each account for itself, since each one charges
 * for its own and gets the words. Kept for the room, with what else it may do, and never copied to another one (copy-parts.ts).
 *
 * File: <room>/runtime/picture-yes.json = { "schemaVersion": 1, "accounts": ["openai"] }. Missing or unreadable: it asks.
 */
import fs from "node:fs";
import path from "node:path";

import { createPersistentAgentInstance } from "../persistent-agent-store.js";
import { writeRoomJson } from "../room-box/also-allowed.js";

const fileOf = (roomId: string): string => path.join(createPersistentAgentInstance(roomId).runtimeDir(), "picture-yes.json");

export function picturesAllowedWith(roomId: string): string[] {
	try {
		const stored = JSON.parse(fs.readFileSync(fileOf(roomId), "utf-8"));
		return stored?.schemaVersion === 1 && Array.isArray(stored.accounts) ? stored.accounts.filter((each: unknown) => typeof each === "string") : [];
	} catch {
		return [];
	}
}

export const setPicturesAllowed = (roomId: string, accounts: readonly string[]): void => writeRoomJson(fileOf(roomId), { schemaVersion: 1, accounts: [...new Set(accounts)].sort() });
export const allowPicturesWith = (roomId: string, account: string): void => setPicturesAllowed(roomId, [...picturesAllowedWith(roomId), account]);
