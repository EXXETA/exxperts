// The chat's own line when a room's Learning switch moves, and what the chat's model is told of it. The switch's route
// writes it (room-settings-routes.ts), and an answer to a message that asked for the move (learning-ask.ts).

import { randomBytes } from "node:crypto";
import { MEMORY_OFF_LINE, MEMORY_ON_AGAIN_LINE, MEMORY_ON_LINE } from "../../web-ui/src/memory-surface-copy.js";
import { noteMemorySwitched } from "./persistent-agent-conversation-model.js";
import { writePersistentAgentThread } from "./persistent-agent-threads.js";
import { rememberRemovedIds } from "./persistent-agent-turns.js";
import { insertRoomChangeLine, openConversation } from "./room-change-line.js";
import { isMemorySwitchLine, type ThreadItem } from "./thread-items-by-id.js";

export type SwitchLine = { kind: "system"; id: string; text: string; level: "info"; ts: number };

function lineOf(items: readonly unknown[], on: boolean, at: number): SwitchLine {
	// Any switch line but an on line went off: one an older version wrote has older words.
	const offBefore = items.some((item) => isMemorySwitchLine(item) && ![MEMORY_ON_LINE, MEMORY_ON_AGAIN_LINE].includes((item as { text?: string }).text ?? ""));
	return { kind: "system", id: `memory_switch_${at.toString(36)}_${randomBytes(4).toString("hex")}`, text: on ? (offBefore ? MEMORY_ON_AGAIN_LINE : MEMORY_ON_LINE) : MEMORY_OFF_LINE, level: "info", ts: at };
}

/** The open chat's line for a flip: added, or the last flip's line taken away when nothing was said since. */
export function memorySwitchLine(agentId: string, on: boolean, at = Date.now()): { added?: SwitchLine; removed?: string } {
	const thread = openConversation(agentId);
	if (!thread) return {};
	const items = thread.items as Array<{ kind?: string; id?: string; text?: string }>;
	const last = items[items.length - 1];
	const write = (next: unknown[]) => writePersistentAgentThread(agentId, thread.threadId, { state: thread.state, origin: thread.origin, model: thread.model, items: next as ThreadItem[] }, { allowInactiveProfileModel: true });
	if (isMemorySwitchLine(last)) {
		// A page's save from before this flip would bring it back.
		rememberRemovedIds(agentId, thread.threadId, [String(last.id)]);
		write(items.slice(0, -1));
		noteMemorySwitched(agentId, thread.threadId, on);
		return { removed: String(last.id) };
	}
	const line = lineOf(items, on, at);
	write([...items, line]);
	// The chat's model is told with the next message, as the start text's rules move with it; so is a flip whose line
	// went above, where the model was told of the one before.
	noteMemorySwitched(agentId, thread.threadId, on);
	return { added: line };
}

/** The line for a move asked for in the chat, under the answer to that message, on every page there. The model was told with the message. */
export function memorySwitchLineAfterAnswer(agentId: string, conversationId: string, on: boolean, at = Date.now()): void {
	const items = openConversation(agentId)?.items ?? [];
	insertRoomChangeLine(agentId, conversationId, "", () => lineOf(items, on, at) as unknown as ThreadItem);
}
