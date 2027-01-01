/**
 * A temporary chat: a room of its own that notes nothing and goes for good, with its files, once the person ends it or
 * exxperts closes (temporary-chats.ts). `temporary` in its agent.json says so, from the step that makes the room.
 */
import { createPersistentAgentInstance } from "./persistent-agent-store.js";

export function isTemporaryRoom(agentId: string): boolean {
	try {
		return createPersistentAgentInstance(agentId).readAgentJson()?.temporary === true;
	} catch {
		return false;
	}
}

/** The room's word for it, with each message's room state. */
export const TEMPORARY_ROOM_SECTION = `

## A temporary chat

The user opened this as a temporary chat. Nothing in it is remembered, and when they end it or close exxperts, the chat, its files and its tasks are deleted. When they ask you to remember something or to do something later, say that this chat can't and a room can. When you make a file, say once that they should save it somewhere else to keep it. Otherwise don't mention it.`;
