import fs from "node:fs";
import { conversationForgotten } from "../forget-erase.js";
import { oneChatOn } from "../one-chat-switch.js";
import { createPersistentAgentInstance } from "../persistent-agent-store.js";
import { getPersistentAgentThread } from "../persistent-agent-threads.js";
import { chatPartFiles, readClosedSegment } from "../room-segments.js";
import { isSharedServer } from "../server-hooks.js";
import { deletedItemsOf } from "../turn-pieces-store.js";

/** A chat is read back from its newest part, this far. */
const CHAT_BYTES = 12 * 1024 * 1024;

export type StepItem = { id?: unknown; kind?: unknown; ts?: unknown; streaming?: unknown; status?: unknown; args?: unknown; result?: unknown; details?: { connectorId?: unknown; everyday?: { parts?: unknown } } | null };
interface ChatPart { items: readonly unknown[]; from: string; endedAt: number }

const changedAnApp = (item: StepItem | null): item is StepItem => item?.kind === "tool" && Array.isArray(item.details?.everyday?.parts) && item.streaming !== true;

/**
 * Hands on the steps that asked for a change in an everyday app, of those the open room would show in its chat, newest
 * first, until `take` says enough. One above Clear screen is among them: that empties the view, not what was done. A
 * deleted one, and on a shared server the parts that were set aside, are not. False where the chat was too long to be read to its start.
 */
export function eachAppChange(roomId: string, threadId: string, late: () => boolean, take: (item: StepItem, at: number) => boolean): boolean {
	const instance = createPersistentAgentInstance(roomId);
	let read = 0;
	const whole = () => read < CHAT_BYTES && !late();
	/** Whether the parts before this one are worth reading. */
	const look = (file: string, part: ChatPart | null | undefined): boolean => {
		if (!part) return true;
		read += fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
		const gone = new Set<unknown>(deletedItemsOf(roomId, part.from));
		for (const item of [...part.items].reverse() as StepItem[]) {
			if (!changedAnApp(item) || gone.has(item.id)) continue;
			if (!take(item, typeof item.ts === "number" && item.ts > 0 ? item.ts : part.endedAt)) return false;
		}
		return whole();
	};
	const thread = getPersistentAgentThread(roomId, threadId);
	if (!look(instance.runtimeThreadPath(threadId), thread && { items: thread.items ?? [], from: threadId, endedAt: thread.updatedAt }) || isSharedServer() || conversationForgotten(instance.rootDir, threadId)) return whole();
	const adoptedShown = oneChatOn(roomId);
	for (const file of chatPartFiles(instance.rootDir, threadId).reverse()) {
		if (file.conversationId !== threadId && !adoptedShown) continue;
		const segment = readClosedSegment(file);
		if (!segment || (segment.adopted && !adoptedShown)) continue;
		if (!look(file.file, { items: segment.items, from: segment.adopted?.conversationId ?? file.conversationId, endedAt: Date.parse(segment.closedAt) })) break;
	}
	return whole();
}
