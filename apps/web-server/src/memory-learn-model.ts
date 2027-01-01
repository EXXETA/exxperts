// The model a learn runs on: the conversation's own chat model, on the account
// it runs on, or the one that takes the room's notes beside it, by the person's pick or, on Claude, by
// itself (memory-learn-small-model.ts); never a Memory model picked on an older version
// and never another when the chat's can't run. A learn whose model can't run now waits for its next
// trigger, and the Memory switch reads why.

import { LEARN_MIN_WINDOW, notesByOf, windowOf } from "./memory-learn-small-model.js";
import type { PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { createRoomModelCatalog, type RoomModelUnavailableReason } from "./room-models.js";

export type LearnModel = { lock: PersistentAgentModelLock; contextWindow: number } | { lock: null; reason: RoomModelUnavailableReason | "too-small" };

/** No lock. The conversation's own chat model and its account (the thread's model lock), or the one that takes the room's notes; null with the reason when it can't run now. */
export function learnModelOf(agentId: string, conversationId: string): LearnModel {
	const catalog = createRoomModelCatalog();
	const own = learnModelFor(() => getPersistentAgentThread(agentId, conversationId)?.model, () => catalog);
	const beside = own.lock && notesByOf(agentId, own.lock, catalog).lock;
	if (!beside) return own;
	const taken = learnModelFor(() => beside, () => catalog);
	return taken.lock ? taken : own;
}

/** The same for a chat model already known: the room list has it for every room, and one catalog for them all. */
export function learnModelFor(chatModel: () => PersistentAgentModelLock | null | undefined, readCatalog = createRoomModelCatalog): LearnModel {
	const chat = chatModel();
	if (!chat?.provider || !chat.model) return { lock: null, reason: "not-offered" };
	const lock: PersistentAgentModelLock = { provider: chat.provider, model: chat.model };
	const catalog = readCatalog();
	const available = catalog.availability(lock, "conversation");
	if (!available.ok) return { lock: null, reason: available.reason };
	const window = windowOf(lock, catalog);
	if (!Number.isFinite(window) || window < LEARN_MIN_WINDOW) return { lock: null, reason: "too-small" };
	return { lock, contextWindow: window };
}
