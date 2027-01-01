// What a room is told of a long chat whose older messages it no longer reads.
//
// The room's own cut (room-shortening.ts) writes no summary, and a message can't tell what stood before it. A model that
// sees only the newest messages takes them for the whole chat: asked nothing about it, it took back right answers it had
// given from texts the person pasted earlier, and said it had never seen them. Once it had said so, it went by its own
// words in view and no longer searched. A line on counting is left out: told that what it finds is no full count, a
// model that had found all of fourteen texts would no longer say that there were fourteen.

import fs from "node:fs";
import path from "node:path";

import { memoryOn } from "./memory-switch.js";
import { PERSISTENT_ROOM_MEMORY_TOOL_NAMES } from "./persistent-room-tool-policy.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { sessionPathOf } from "./room-segment-close.js";
import { type ClosedSegmentFile, ownClosedSegmentFiles, readClosedSegment } from "./room-segments.js";

const STANDS = "What you said there you said with those messages in front of you, and it stands: don't take back, doubt or apologise for an earlier answer because you can't see now what it came from.";

export const EARLIER_IN_CHAT_SECTION = `

## Earlier in this chat

This chat began before the first message you see here, so the first text you see is not the chat's first. Its older messages are out of your view, but the user still has them on screen, and \`${PERSISTENT_ROOM_MEMORY_TOOL_NAMES[0]}\` searches them. ${STANDS}

- When an answer needs what was said or pasted there, search for it before you look anywhere else.
- Before you say that something isn't in this chat, that you don't have it or that you made it up, search for it, even if you said so yourself a moment ago: you may have said it without looking. If the search doesn't find it, say that you can't look it up any more, not that it was wrong.`;

/** With Learning off, where no search finds what was said: the summary is all the model has of it. */
export const EARLIER_IN_CHAT_LEARNING_OFF_SECTION = `

## Earlier in this chat

This chat began before the first message you see here, so the first text you see is not the chat's first. Its older messages are out of your view, but the user still has them on screen. ${STANDS}

- Learning is off in this room, and no search finds what was said while it is off. Go by the summary, where one stands at the start of what you see.
- When an answer needs words the summary doesn't hold, search once with \`${PERSISTENT_ROOM_MEMORY_TOOL_NAMES[0]}\`: Learning may have been on when they were said. If that doesn't find them, say that you no longer have the exact words and ask the user to paste them again. Don't guess them, and don't say that they were never here or that you were wrong.`;

/** What each closed part set aside, by its file as it was when read. */
const SET_ASIDE = new Map<string, { size: number; mtimeMs: number; setAside: boolean }>();

/**
 * Whether messages stayed behind in a closed part. A deleted message, a pick of another AI and a close for storage end
 * a part too, and carry on all the model read: after those the chat still begins with its first message.
 */
function setsMessagesAside(roomDir: string, part: ClosedSegmentFile): boolean {
	const stat = fs.statSync(part.file, { throwIfNoEntry: false });
	if (!stat) return false;
	const known = SET_ASIDE.get(part.file);
	if (known?.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.setAside;
	const closed = readClosedSegment(part);
	let setAside = !!closed;
	if (closed && !closed.adopted) {
		try {
			const read = sessionPathOf(path.join(roomDir, closed.session.sessionFileRelPath));
			const end = read.findIndex((entry) => entry.id === closed.session.stretchEndsAt);
			// Where that entry was deleted since, it was a message.
			setAside = end < 0 || read.slice(0, end + 1).some((entry) => entry.type === "message");
		} catch {
			setAside = false;
		}
	}
	SET_ASIDE.set(part.file, { size: stat.size, mtimeMs: stat.mtimeMs, setAside });
	return setAside;
}

/** The section for a chat with a part the model no longer reads, else none. */
export function earlierInChatSection(agentId: string, conversationId: string): string | undefined {
	const roomDir = createPersistentAgentInstance(agentId).rootDir;
	if (!ownClosedSegmentFiles(roomDir, conversationId).some((part) => setsMessagesAside(roomDir, part))) return undefined;
	return memoryOn(agentId) ? EARLIER_IN_CHAT_SECTION : EARLIER_IN_CHAT_LEARNING_OFF_SECTION;
}
