// The words a person reads of Forget on a shared server and of Delete conversation on the desktop (forget-clears.ts
// asks and tells with them), in a module of their own so a smoke can import them.

/** What a Forget on a shared server clears of notes and proposals, with the key of that set. */
export type ForgetClears = { readonly notes: number; readonly proposals: number; readonly key: string };

/** Draft words: the line a person is shown once when a Forget removed something they wrote here. */
export const FORGOTTEN_WORDS_NOTICE = "Something you wrote here was removed because the conversation was forgotten.";

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Draft words: what the confirmation adds about notes and proposals; nothing for none. Null: they could not be counted. */
export function forgetClearsSentence(clears: ForgetClears | null): string {
	if (!clears) return "Notes and proposals still waiting here go too, but they can't be counted right now.";
	const parts = [
		...(clears.notes ? [`${count(clears.notes, "note", "notes")} the AI hasn't read yet`] : []),
		...(clears.proposals ? [`${count(clears.proposals, "proposal", "proposals")} waiting for an editor`] : []),
	];
	return parts.length ? `It also removes ${parts.join(" and ")}.` : "";
}

/** What a delete leaves of the summaries Remember saved from the conversation or its earlier parts (draft words for the owner). */
export function savedPagesStayLine(count: number): string {
	return count === 1 ? "1 summary saved from it stays in memory." : `${count.toLocaleString()} summaries saved from it stay in memory.`;
}

/** The body of Forget's question on a shared server. */
export const FORGET_CONVERSATION_BODY = "This deletes this conversation for good. Nothing from it is saved to memory.";

/** Draft words: the desktop's way to delete a room's whole conversation, in the room's menu and Room settings. */
export const DELETE_CONVERSATION = "Delete conversation";

/** Draft words: the desktop's question before Delete conversation. */
export const DELETE_CONVERSATION_TITLE = "Delete this conversation?";

/** Draft words: what Delete conversation deletes and what stays; `savedPages`, Remember's summaries of it that stay in memory. */
export function deleteConversationBody(savedPages = 0): string {
	const body = "Every message in this room is deleted for good. Notes in Memory and the room's files stay.";
	return savedPages > 0 ? `${body} ${savedPagesStayLine(savedPages)}` : body;
}

/** Draft words: Room settings after Delete conversation. */
export const CONVERSATION_DELETED_LINE = "This conversation is deleted. The room starts a new one when you open it.";

/** Draft words: under Delete conversation in Room settings. */
export const DELETE_CONVERSATION_ROW_LINE = "Deletes every message for good. Notes and files stay.";

/** Draft words: the delete went through, but the page has moved on from that room or the answer named another one. */
export const OTHER_ROOM_CONVERSATION_DELETED = "That room's conversation is deleted. Open the room to see its new one.";

/** Draft words: Delete conversation failed and nothing more is known. */
export const CONVERSATION_NOT_DELETED = "This conversation couldn't be deleted. Try again.";
