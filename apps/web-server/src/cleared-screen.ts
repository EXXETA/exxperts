// Where the person cleared a room's screen: the last message put out of view.
// Only the view is emptied; nothing is deleted.
//
// File: <room>/runtime/cleared-screen.json = { "schemaVersion": 1, "upTo": screen item id }.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";

/** The file: what a list row is fingerprinted on (persistent-agent-row-cache.ts). */
export function clearedScreenPath(agentId: string): string {
	return path.join(createPersistentAgentInstance(agentId).runtimeDir(), "cleared-screen.json");
}

const isItemId = (raw: unknown): raw is string => typeof raw === "string" && /^[\w-]{1,200}$/.test(raw);

/** None for a room never cleared, or a file that can't be read: the whole chat shows. */
export function readClearedScreen(agentId: string): string | undefined {
	try {
		const upTo = JSON.parse(fs.readFileSync(clearedScreenPath(agentId), "utf-8"))?.upTo;
		return isItemId(upTo) ? upTo : undefined;
	} catch {
		return undefined;
	}
}

/** False, writing nothing, for what is no screen item's id. `null` shows everything again. */
export function writeClearedScreen(agentId: string, upTo: unknown): boolean {
	if (upTo !== null && !isItemId(upTo)) return false;
	writeFileAtomic(clearedScreenPath(agentId), `${JSON.stringify({ schemaVersion: 1, upTo })}\n`);
	return true;
}
