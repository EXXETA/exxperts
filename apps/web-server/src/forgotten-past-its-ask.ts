// What the person had the room forget in the chat, kept once the message that asked is deleted from it.
//
// Recall leaves out what a forget took by reading that forget in the chat: the call's result, or the ask itself
// (recall-forgotten.ts). A delete of the message blanks all of them, and the older message that first told the matter
// was found again. So the delete keeps, before it blanks anything, where the chat told it and which archived notes say
// it (forgotten-by-hand.ts), never a word. "Delete conversation" takes the whole chat, and keeps the archived notes alone.

import { addForgotten, typedMessages } from "./forgotten-by-hand.js";
import { readArchiveToRewrite } from "./memory-entries-store.js";
import { loadRoomCorpus } from "./memory-search-sources.js";
import { openPersistentAgentPiSessionManager, persistentRoomConversationCwd } from "./persistent-agent-conversation-model.js";
import { getPersistentAgentRuntimeState } from "./persistent-agent-store.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { archivedLeftOut, type ForgottenWords, forgottenIn, forgottenInSession, placesTold } from "./recall-forgotten.js";
import { isSharedServer } from "./server-hooks.js";

/** `beside`: the notes deleted by forgets the chat stepped back from, where they go too. */
export interface PartOfDelete {
	before: readonly unknown[];
	after: readonly unknown[];
	beside: readonly ForgottenWords[];
}
/**
 * `before` and `after`: each part's messages as they stand and as the delete leaves them. `going`: the entries it
 * blanks, which tell nothing afterwards. Inside the caller's save lock; it throws where a file can't be read or
 * written, and nothing is deleted then.
 */
export function keepForgottenPastItsAsk(roomId: string, parts: readonly PartOfDelete[], going: ReadonlySet<string>): void {
	if (isSharedServer()) return;
	const lost = parts.flatMap(({ before, after, beside }): ForgottenWords[] => {
		const stays = new Set(forgottenIn(after, { over: true }).map((each) => JSON.stringify(each)));
		return [...forgottenIn(before, { over: true }).filter((each) => !stays.has(JSON.stringify(each))), ...beside];
	});
	if (lost.length === 0) return;
	const { docs } = loadRoomCorpus(roomId);
	const noted = docs.filter((doc) => doc.source === "note").map((doc) => doc.text);
	const typed = [...typedMessages(roomId)].filter(({ entry }) => !going.has(entry));
	addForgotten(roomId, placesTold(typed, lost, noted, docs), archivedHere(roomId, docs, lost));
}
/** A search holds an archived note without what was left out of it before; its sentences are counted in all of it. */
function archivedHere(roomId: string, docs: Parameters<typeof archivedLeftOut>[0], lost: readonly ForgottenWords[]) {
	const whole = new Map(readArchiveToRewrite(roomId).map(({ id, text }) => [id, text]));
	return archivedLeftOut(docs.map((doc) => (doc.source === "archive" ? { ...doc, text: whole.get(doc.id) ?? doc.text } : doc)), lost).map((place) => ({ at: Date.now(), ...place }));
}

/** What the person had the room forget in the chat it has open, for a search from beside it: a long job or a scheduled run has a session of its own. `asking`: the session that searches, which is read there. */
export function forgottenInOpenChat(roomId: string, asking?: { getSessionId?(): string }): ForgottenWords[] {
	if (isSharedServer()) return [];
	const { activeThreadId } = getPersistentAgentRuntimeState(roomId);
	const runtime = activeThreadId ? getPersistentAgentThread(roomId, activeThreadId)?.runtime : undefined;
	if (!activeThreadId || runtime?.kind !== "pi-session-jsonl" || runtime.sessionId === asking?.getSessionId?.()) return [];
	return forgottenInSession(openPersistentAgentPiSessionManager(roomId, runtime, persistentRoomConversationCwd(roomId, activeThreadId)));
}

/** The same before the whole chat is deleted: only the archived notes are left to tell it then. Inside the caller's save lock; it throws what the disk throws. */
export function keepForgottenPastTheChat(roomId: string): void {
	if (isSharedServer()) return;
	const { docs, forgotten } = loadRoomCorpus(roomId);
	const lost = [...forgotten, ...forgottenInOpenChat(roomId)];
	if (lost.length > 0) addForgotten(roomId, [], archivedHere(roomId, docs, lost));
}
