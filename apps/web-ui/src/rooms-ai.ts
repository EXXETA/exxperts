// The AI each room answers with, for the pages that ask about all rooms at once (Settings, AI models): to give the rooms
// another one, and back. A room's own AI is chosen in the room.

import { createContext, useContext } from "react";
import { putRoomModels, switchConversationModel, type ConversationSwitchNotice } from "./room-models-api";
import type { PersistentAgentStatus, RoomModelLock, RoomModelLockView } from "./types";

export type RoomAnswersWith = { id: string; name: string; model: RoomModelLockView; /** Its open chat, which goes on with another AI by a switch. */ conversationId?: string };

export interface RoomsAi {
	readonly rooms: readonly RoomAnswersWith[];
	/** Gives one room another AI, as a pick in its chat does; rejects with the reason it stays on the one it has. */
	readonly use: (room: RoomAnswersWith, lock: RoomModelLock) => Promise<void>;
}

const RoomsAiContext = createContext<RoomsAi>({ rooms: [], use: async () => {} });
export const RoomsAiProvider = RoomsAiContext.Provider;
export const useRoomsAi = () => useContext(RoomsAiContext);

export function roomAnswersWith(status: PersistentAgentStatus, name: string): RoomAnswersWith | null {
	const model = status.messageBox?.model ?? status.models?.conversation.effective ?? status.models?.conversation.chosen;
	// A chat nobody has written in yet takes the room's AI by itself.
	const chat = status.activeThread && !status.activeThread.followsConversationPick ? status.activeThread.threadId : undefined;
	return status.exists && model ? { id: status.id, name, model, conversationId: chat } : null;
}

/** `onSwitched`: the chat goes on with the new AI, for the page that may show it. */
export async function giveRoomAi(room: RoomAnswersWith, { provider, model }: RoomModelLock, onSwitched: (conversationId: string, model: RoomModelLockView, notice: ConversationSwitchNotice) => void): Promise<void> {
	if (!room.conversationId) return void await putRoomModels(room.id, { conversation: { provider, model } });
	const switched = await switchConversationModel(room.id, room.conversationId, { provider, model });
	onSwitched(room.conversationId, switched.model, switched.notice ?? null);
}

/** One room after the other. `stay`: the rooms that keep the AI they have, each with why. */
export async function giveRoomsAi(rooms: readonly { room: RoomAnswersWith; to: RoomModelLock }[], use: RoomsAi["use"]): Promise<{ moved: RoomAnswersWith[]; stay: Array<{ room: RoomAnswersWith; why: string }> }> {
	const moved: RoomAnswersWith[] = [], stay: Array<{ room: RoomAnswersWith; why: string }> = [];
	for (const { room, to } of rooms) {
		try {
			await use(room, to);
			moved.push(room);
		} catch (e) {
			stay.push({ room, why: (e as Error).message });
		}
	}
	return { moved, stay };
}
