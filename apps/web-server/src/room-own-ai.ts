// The AI a room itself uses, for whatever else reads the room's notes on the desktop. There a room has one model, its
// chat's, and that is what the person knows of. The Memory row older versions kept beside it, and its default, still
// stand in the files on the provider connected first, but no page shows them: notes sent by that row can reach a company
// the room never talks to. So nothing on the desktop may go by it. (A shared server shows and uses the Memory row.)

import { persistentAgentModelLocksEqual, type PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { createPersistentAgentInstance, hasNoModelYet } from "./persistent-agent-store.js";
import { persistentAgentThreadFollowsConversationPick } from "./persistent-agents.js";
import { openConversation } from "./room-change-line.js";
import { isLinkedRoomId } from "./room-content-source.js";
import { readRoomModelsState, resolveAiDefault, resolveRoomModel, storedAiDefaultsOrThrow, writeRoomModels, type RoomModelCatalog } from "./room-models.js";

/** No lock. The model of the room's chat under way; null where it has none, or one nobody wrote in yet, which follows the room's pick. */
export function chatUnderWayModel(agentId: string): PersistentAgentModelLock | null {
	const open = openConversation(agentId);
	return open && !persistentAgentThreadFollowsConversationPick(agentId, open.threadId) ? { provider: open.model.provider, model: open.model.model } : null;
}

/** No lock. The model the room chats with, whether it can run now or not: its chat's under way, else the one its next chat starts on. Null where nothing was chosen, or where its choices can't be read. */
export function ownAiOf(agentId: string, catalog: RoomModelCatalog): PersistentAgentModelLock | null {
	if (readRoomModelsState(agentId).state === "damaged") return null;
	const chat = chatUnderWayModel(agentId);
	if (chat) return chat;
	const next = resolveRoomModel(agentId, "conversation", catalog);
	return next.chosen ?? next.effective;
}

/**
 * Before the AI new rooms start with becomes another: each room that has none of its own takes the one it uses now as its
 * own, archived ones too, so no room there is changes its AI by it, and what is said in it goes to no other company.
 * A room whose AI can't answer any more goes along to another model of the same account, or it would wait for nothing.
 * Throws when a room can't be written, or the AI they use now can't be read, before the choice for new rooms is.
 */
export function roomsKeepTheirAi(newRooms: PersistentAgentModelLock, catalog: RoomModelCatalog): void {
	const now = resolveAiDefault("conversation", catalog, storedAiDefaultsOrThrow()), theirs = now.chosen ?? now.effective;
	if (!theirs || persistentAgentModelLocksEqual(theirs, newRooms)) return;
	const goesAlong = !now.effective && theirs.provider === newRooms.provider;
	for (const id of listPersistentAgentIds()) {
		if (isLinkedRoomId(id) || !createPersistentAgentInstance(id).readAgentJson()) continue;
		const read = readRoomModelsState(id);
		// Choices that can't be read hold the room back by themselves; they are never written over.
		if (read.state === "damaged" || (read.state === "picks" && read.record.conversation)) continue;
		const chat = chatUnderWayModel(id);
		const keeps = chat && !hasNoModelYet(chat) ? chat : goesAlong ? null : theirs;
		if (keeps) writeRoomModels(id, { conversation: keeps });
	}
}
