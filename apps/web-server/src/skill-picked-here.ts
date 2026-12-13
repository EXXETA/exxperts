// Whether the person picked a skill in a conversation, read from its saved
// messages: read_skill reads on in a by-hand skill only then. The pick's note
// stands first in the message as the person sent it, and the room may put its
// own notes in front of that (room-socket.ts, where a message goes to the
// model): an older room's restored context, colleagues' notes, the note after a
// Stop and the edit's note, in that order. Those are cut, and the pick's note
// must then come first: one anywhere else, in the person's text or quoted in a
// note, picks nothing. Its own module, since the edit note's cut lives with
// the edit (edit-last-message.ts), which reads skill-pick.ts.

import { withoutAnswerNote, withoutRoomNotes } from "./cut-answer-note.js";
import { withoutEditNote } from "./edit-last-message.js";
import { RESTORED_CONTEXT_CLOSE, RESTORED_CONTEXT_OPEN } from "./persistent-room-resume-context.js";
import { pickNoteSkill } from "./skill-pick.js";

/**
 * A saved user message without the notes the room put in front of it. The
 * restored context is cut to its last close line, as the consent reader cuts
 * it (room-web-reader.ts): its excerpt of earlier words can't end it early,
 * and cutting more can only find no pick.
 */
function withoutRoomsNotesInFront(text: string): string {
	let rest = text;
	if (rest.startsWith(`${RESTORED_CONTEXT_OPEN}\n`)) {
		const close = rest.lastIndexOf(`\n${RESTORED_CONTEXT_CLOSE}`);
		rest = close < 0 ? "" : rest.slice(close + RESTORED_CONTEXT_CLOSE.length + 1).trimStart();
	}
	return withoutEditNote(withoutAnswerNote(withoutRoomNotes(rest)));
}

/**
 * Whether the person picked `name` in this conversation: one of its messages
 * (`entries`, the conversation's way to its last message, as saved) starts
 * with a note `withSkillNote` put in front of it that names the skill, once
 * the room's own notes in front of it are cut.
 */
export function pickedInConversation(name: string, entries: readonly unknown[]): boolean {
	return entries.some((entry) => {
		const message = (entry as { type?: unknown; message?: { role?: unknown; content?: unknown } } | null)?.type === "message" ? (entry as { message?: { role?: unknown; content?: unknown } }).message : undefined;
		if (message?.role !== "user") return false;
		const content = message.content;
		const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("") : "";
		return pickNoteSkill(withoutRoomsNotesInFront(text)) === name;
	});
}
