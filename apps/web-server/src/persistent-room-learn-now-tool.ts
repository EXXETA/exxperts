import { Type } from "typebox";
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { learnModelOf } from "./memory-learn-model.js";
import { learnNowState } from "./memory-learn.js";
import { memoryOn } from "./memory-switch.js";
import { PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "./persistent-room-tool-policy.js";

/**
 * `memory_learn_now`: the chat model asks for one learn of everything not yet learned in this conversation, as the
 * leading assistants let the model decide when to remember. It carries no text, so the model never writes a note
 * itself: the learn reads the stored chat (memory-learn.ts). Offered only with Memory on, and never in a scheduled
 * run. The learn starts once the answer ends, never in front of it; three asks in one answer start one learn.
 *
 * Its result says only what is true now: that learning starts once this answer ends, that nothing is left to learn,
 * or that learning can't run now. It never says anything was saved: the learn hasn't run when the model reads it.
 */

// A learn sets a change of a pinned note beside it (memory-learn.ts): said here, the model never tells her it replaced it.
export const LEARN_NOW_STARTS = "Learning starts once this answer ends. Nothing is saved yet. A learn never changes a note the person pinned: a fact that disagrees with it is saved beside it, and the pinned note stays as it is until the person changes it. Never say it was replaced.";
export const LEARN_NOW_NOTHING_LEFT = "Nothing is left to learn: this conversation is learned up to now.";
export const LEARN_NOW_CANT_RUN = "Learning can't run now. Nothing was learned.";

/** Whether a session bound now in this room is offered the tool: where the room learns (memory-switch.ts), never on a shared server. */
export function learnNowOffered(roomId: string): boolean {
	return memoryOn(roomId);
}

export interface PersistentRoomLearnNowToolInput {
	roomId: string;
	conversationId: string;
	/** Whether the answer running now is a scheduled run's. */
	scheduled: () => boolean;
	/** Asks for one learn once this answer ends. */
	ask: () => void;
}

export function createPersistentRoomLearnNowTool(input: PersistentRoomLearnNowToolInput): ToolDefinition<any, any> {
	return {
		name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME,
		label: "learn now",
		description: "Ask the room to learn what this conversation has said so far into its notes, once this answer ends. Use it when the person asks you to remember something, or corrects a fact the room should keep. Takes no input: the room reads the conversation itself. It saves nothing by the time you read its result.",
		promptSnippet: "Ask the room to learn this conversation into its notes once this answer ends, when the person asks you to remember or corrects a fact",
		parameters: Type.Object({}),
		execute: async () => {
			const text = (() => {
				if (input.scheduled() || !learnModelOf(input.roomId, input.conversationId).lock) return LEARN_NOW_CANT_RUN;
				const state = learnNowState(input.roomId, input.conversationId);
				if (state === "cant-run") return LEARN_NOW_CANT_RUN;
				if (state === "nothing-left") return LEARN_NOW_NOTHING_LEFT;
				input.ask();
				return LEARN_NOW_STARTS;
			})();
			return { content: [{ type: "text" as const, text }], details: { outcome: text === LEARN_NOW_STARTS ? "asked" : text === LEARN_NOW_NOTHING_LEFT ? "nothing-left" : "cant-run" } };
		},
	};
}
