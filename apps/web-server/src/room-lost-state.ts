// A room's runtime/state.json names the chat it has open. When a failing disk or a sync program leaves that file
// damaged, or takes it away, the room reads as one with no chat, and the next message begins a new one: the person's
// whole chat is out of sight, though its own file is whole. Once at each start such a room gets its open chat back.

import fs from "node:fs";
import path from "node:path";
import { createPersistentAgentInstance, isWholeRuntimeState } from "./persistent-agent-store.js";
import { getPersistentAgentThread, writePersistentAgentRuntimeState } from "./persistent-agent-threads.js";
import { adoptionClaims } from "./room-segments.js";

/** What a damaged state file still says, null for one that is gone; undefined where the file is whole, or can't be read just now. */
function damaged(file: string): any | null | undefined {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf8");
	} catch (error) {
		// Every room is made with one, so a missing one was lost. Held by another program, it may be whole.
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined;
	}
	try {
		const value: unknown = JSON.parse(text);
		return isWholeRuntimeState(value) ? undefined : value ?? null;
	} catch {
		return null;
	}
}

/**
 * Gives the room its open chat back where its state is damaged or gone; true when it did. The one the state still names,
 * else the newest: a scheduled run's own conversation, and one that stands as an earlier part of another chat, only
 * where there is no other.
 */
export function putBackLostState(agentIdRaw: string): boolean {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const file = instance.runtimeStatePath();
	const said = damaged(file);
	if (said === undefined) return false;
	const folder = path.join(path.dirname(file), "threads");
	const names = fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith(".json")) : [];
	const chats = names.flatMap((name) => {
		try {
			const thread = getPersistentAgentThread(instance.agentId, name.slice(0, -".json".length));
			return thread && thread.state !== "closed" ? [thread] : [];
		} catch {
			return [];
		}
	});
	if (chats.length === 0) return false;
	const earlier = adoptionClaims(instance.rootDir);
	const rank = (id: string) => (id === said?.activeThreadId ? 0 : id.startsWith("sched_") || earlier.has(id) ? 2 : 1);
	const open = chats.sort((a, b) => rank(a.threadId) - rank(b.threadId) || b.updatedAt - a.updatedAt)[0]!;
	writePersistentAgentRuntimeState(instance.agentId, { state: "standby", activeThreadId: open.threadId, model: open.model });
	return true;
}
