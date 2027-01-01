// A line in a room's conversation about a change to the room (someone added,
// removed or gone, the model switched), written by the server only. It keeps
// ids, never a name: each reader is shown it in their own words, "You" for
// themselves (thread-items-by-id.ts, roomChangeText). It is display only and
// never reaches the model: it goes into the conversation's items, never its
// session, so nothing of ours lands before a person's message there.
//
// A room with an open conversation gets the line at its end, and the pages on
// it are shown it at once. A room at rest has none open: the line waits
// (held-room-lines.ts) and the next conversation it opens starts with it.

import { createHash, randomBytes } from "node:crypto";
import { connectorShownName } from "./connector-form.js";
import { holdRoomLines, replaceHeldRoomLine } from "./held-room-lines.js";
import { createPersistentAgentInstance, getPersistentAgentRuntimeState } from "./persistent-agent-store.js";
import { getPersistentAgentThread, tellHostOfRoomLines, tellRoomOfLinesAfter, writePersistentAgentThread } from "./persistent-agent-threads.js";
import { readPersistentRoomMcpSettings, roomUsableMcpConnectors } from "./persistent-room-mcp-settings.js";
import type { AnswerAsker } from "./room-answer-asker.js";
import { withoutClosedItems } from "./room-segment-close.js";
import { connectorLineId, fewerNotesLineId, OLDER_PART_LINE_ID, type RoomChange, type ThreadItem } from "./thread-items-by-id.js";
import { FEWER_NOTES_LINE, OLDER_PART_LINE } from "../../web-ui/src/memory-surface-copy.js";

/** The line's item: a quiet info line whose words are made per reader, its id unique to it unless the caller names one. */
export function roomChangeLineItem(change: RoomChange, at: number, id = `room_change_${at.toString(36)}_${randomBytes(4).toString("hex")}`): ThreadItem {
	return { kind: "system", id, text: "", level: "info", roomChange: change, ts: at };
}

/**
 * The lines an answer starts with for the connectors the room has on that the person it is for may not use
 * (room-answer-asker.ts): one each, for that person, or for a schedule's run, named by the answer's message key,
 * so an answer that lands twice keeps one of each. None for an answer that is the owner's.
 */
export function connectorLinesFor(roomId: string, asker: AnswerAsker | undefined, scheduled: boolean, key: string, at = Date.now()): ThreadItem[] {
	if (asker === undefined) return [];
	const roomHas = roomUsableMcpConnectors(roomId, readPersistentRoomMcpSettings(roomId).grantedConnectors);
	const theirs = new Set(roomUsableMcpConnectors(roomId, roomHas, asker));
	const shownFor = scheduled || asker === "nobody" ? "schedule" : asker;
	return roomHas.filter((name) => !theirs.has(name)).map((name, index) => ({ kind: "system", id: connectorLineId(index, key), text: "", level: "info", roomChange: { kind: "connector", connector: connectorShownName(name), for: shownFor }, ts: at }));
}

/** The room's open conversation, or null when it has none. */
export function openConversation(agentId: string) {
	const runtime = getPersistentAgentRuntimeState(agentId);
	const thread = runtime.state !== "idle" && runtime.activeThreadId ? getPersistentAgentThread(agentId, runtime.activeThreadId) : null;
	return thread && thread.state !== "closed" ? thread : null;
}

const itemId = (item: unknown): string => String((item as ThreadItem | null)?.id ?? "");

/**
 * Writes the line into the room's open conversation, or holds it until the room opens one. A line named by the
 * caller (`id`) that is there already is not written again, so a repeat writes nothing. False only when the line
 * was to be held and the held lines can't be read, so it is nowhere.
 */
export function appendRoomChangeLine(roomId: string, change: RoomChange, at = Date.now(), id?: string): boolean {
	const instance = createPersistentAgentInstance(roomId);
	const line = roomChangeLineItem(change, at, id);
	const thread = openConversation(instance.agentId);
	if (!thread) return holdRoomLines(instance.runtimeDir(), [line]);
	if (id !== undefined && thread.items.some((item) => itemId(item) === id)) return true;
	writePersistentAgentThread(instance.agentId, thread.threadId, { state: thread.state, origin: thread.origin, model: thread.model, items: [...thread.items, line] }, { allowInactiveProfileModel: true });
	tellHostOfRoomLines(instance.agentId, thread.threadId, [line]);
	return true;
}

/**
 * The chat's line, once per room and model, where the start text leaves notes out to fit the model, written into the
 * conversation that binds on it: its id is made from the model, so a later bind on the same model writes nothing.
 * The words are the same for every reader.
 */
export function appendFewerNotesLine(roomId: string, threadId: string, model: { provider: string; model: string }, at = Date.now()): void {
	const instance = createPersistentAgentInstance(roomId);
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	if (!thread || thread.state === "closed") return;
	const id = fewerNotesLineId(createHash("sha256").update(`${model.provider}\0${model.model}`, "utf-8").digest("hex").slice(0, 16));
	if (thread.items.some((item) => itemId(item) === id)) return;
	const line = { kind: "system", id, text: FEWER_NOTES_LINE, level: "info", ts: at } as ThreadItem;
	writePersistentAgentThread(instance.agentId, thread.threadId, { state: thread.state, origin: thread.origin, model: thread.model, items: [...thread.items, line] }, { allowInactiveProfileModel: true });
	// The desktop's page too, which saves the conversation as it holds it: a line it never heard of would go with its next save.
	tellRoomOfLinesAfter(instance.agentId, thread.threadId, [line]);
}

/**
 * The chat's line, once per chat, where Memory is off and the older part of it was summed up before a message: from then
 * on the room can't look up the exact words there, which with Memory on it could. It stands before that message, named
 * where the conversation holds it already (`before`, a scheduled run's prompt).
 */
export function appendOlderPartLine(roomId: string, threadId: string, before?: string): void {
	const instance = createPersistentAgentInstance(roomId);
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	if (!thread || thread.state === "closed" || thread.items.some((item) => itemId(item) === OLDER_PART_LINE_ID)) return;
	const line = { kind: "system", id: OLDER_PART_LINE_ID, text: OLDER_PART_LINE, level: "info", ts: Date.now() } as ThreadItem;
	// Said before in a part that has closed since.
	if (withoutClosedItems(instance.rootDir, thread.threadId, [line]).length === 0) return;
	const named = before === undefined ? -1 : thread.items.findIndex((item) => itemId(item) === before);
	const place = named < 0 ? thread.items.length : named;
	writePersistentAgentThread(instance.agentId, thread.threadId, { state: thread.state, origin: thread.origin, model: thread.model, items: [...thread.items.slice(0, place), line, ...thread.items.slice(place)] }, { allowInactiveProfileModel: true });
	tellRoomOfLinesAfter(instance.agentId, thread.threadId, [line], itemId(thread.items[place - 1]));
}

/**
 * Puts the line into the conversation right after the item `after` names, or at its end where that item is no longer
 * there, and shows it to the pages on it there (a learn's line, memory-learn.ts). The line is built from the id of the
 * item it ends up after ("" at the end). A line whose `id` is there already is not written again. False when the
 * conversation is not the room's open one: nothing is written.
 */
export function insertRoomChangeLine(roomId: string, conversationId: string, after: string, lineOf: (upTo: string) => ThreadItem): boolean {
	const instance = createPersistentAgentInstance(roomId);
	const thread = openConversation(instance.agentId);
	if (!thread || thread.threadId !== conversationId) return false;
	const at = after ? thread.items.findIndex((item) => itemId(item) === after) : -1;
	const upTo = at >= 0 && at < thread.items.length - 1 ? after : "";
	const line = lineOf(upTo);
	if (thread.items.some((item) => itemId(item) === itemId(line))) return true;
	const items = upTo ? [...thread.items.slice(0, at + 1), line, ...thread.items.slice(at + 1)] : [...thread.items, line];
	writePersistentAgentThread(instance.agentId, thread.threadId, { state: thread.state, origin: thread.origin, model: thread.model, items }, { allowInactiveProfileModel: true });
	tellRoomOfLinesAfter(instance.agentId, thread.threadId, [line], upTo || itemId(thread.items[thread.items.length - 1]));
	return true;
}

/**
 * Rewrites a line's change where it is now: the room's open conversation, whose pages are shown it at once, or the
 * held lines. "missing" when it is in neither: gone with a conversation that was closed.
 */
export function updateRoomChangeLine(roomId: string, id: string, change: RoomChange): "updated" | "missing" {
	const instance = createPersistentAgentInstance(roomId);
	const thread = openConversation(instance.agentId);
	const at = thread ? thread.items.findIndex((item) => itemId(item) === id) : -1;
	if (thread && at >= 0) {
		const line: ThreadItem = { ...(thread.items[at] as ThreadItem), roomChange: change };
		const items = thread.items.map((item, index) => (index === at ? line : item));
		writePersistentAgentThread(instance.agentId, thread.threadId, { state: thread.state, origin: thread.origin, model: thread.model, items }, { allowInactiveProfileModel: true });
		// A learn's line marked undone reaches the desktop's page too, not only a shared server's.
		tellRoomOfLinesAfter(instance.agentId, thread.threadId, [line]);
		return "updated";
	}
	return replaceHeldRoomLine(instance.runtimeDir(), id, change) ? "updated" : "missing";
}
