// The model a learn runs on: the conversation's own chat model, on the account
// it runs on, never a Memory model picked on an older version and never another when
// that one can't run. A learn whose model can't run now waits for its next
// trigger, and the Memory switch reads why.

import type { PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { createRoomModelCatalog, type RoomModelUnavailableReason } from "./room-models.js";

/** A window smaller than this, in the model's own tokens, can't hold a learn's instructions, the closest notes and an answer. */
export const LEARN_MIN_WINDOW = 16_000;

export type LearnModel = { lock: PersistentAgentModelLock; contextWindow: number } | { lock: null; reason: RoomModelUnavailableReason | "too-small" };

/** No lock. The conversation's own chat model and its account (the thread's model lock); null with the reason when it can't run now. */
export function learnModelOf(agentId: string, conversationId: string): LearnModel {
	return learnModelFor(() => getPersistentAgentThread(agentId, conversationId)?.model);
}

/** The same for a chat model already known: the room list has it for every room, and one catalog for them all. */
export function learnModelFor(chatModel: () => PersistentAgentModelLock | null | undefined, readCatalog = createRoomModelCatalog): LearnModel {
	const chat = chatModel();
	if (!chat?.provider || !chat.model) return { lock: null, reason: "not-offered" };
	const lock: PersistentAgentModelLock = { provider: chat.provider, model: chat.model };
	const catalog = readCatalog();
	const available = catalog.availability(lock, "conversation");
	if (!available.ok) return { lock: null, reason: available.reason };
	const window = Number((catalog.registry.find(lock.provider, lock.model) as { contextWindow?: unknown } | undefined)?.contextWindow);
	if (!Number.isFinite(window) || window < LEARN_MIN_WINDOW) return { lock: null, reason: "too-small" };
	return { lock, contextWindow: window };
}
