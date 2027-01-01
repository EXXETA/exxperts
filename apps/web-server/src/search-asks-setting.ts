/**
 * Whether a room asks before a web search takes private words along (search-asks.ts): it does, until the person answers
 * the question with Allow for this room or turns it off under "What the room may do". Kept for the room, with what else
 * it may do, and never copied to another one (copy-parts.ts).
 *
 * File: <room>/runtime/search-asks.json = { "schemaVersion": 1, "asks": false }. Missing or unreadable: it asks.
 */
import fs from "node:fs";
import path from "node:path";

import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { writeRoomJson } from "./room-box/also-allowed.js";
import { isSharedServer } from "./server-hooks.js";

const fileOf = (roomId: string): string => path.join(createPersistentAgentInstance(roomId).runtimeDir(), "search-asks.json");

/** On a shared server always: nobody there answers for the others of a room. */
export function searchAsksIn(roomId: string): boolean {
	if (isSharedServer()) return true;
	try {
		const stored = JSON.parse(fs.readFileSync(fileOf(roomId), "utf-8"));
		return !(stored?.schemaVersion === 1 && stored.asks === false);
	} catch {
		return true;
	}
}

export const setSearchAsks = (roomId: string, asks: boolean): void => writeRoomJson(fileOf(roomId), { schemaVersion: 1, asks });
