// Forget on a shared server clears more than the conversation: the room's notes
// the AI hasn't read yet and its proposals no editor has decided, and words
// people sent that were still waiting. Its confirmation says how many notes and
// proposals, as the server counts them right before it asks; the Forget carries
// the key of that count, and the server refuses it when the set changed since,
// so the question is asked again with the new count. On the desktop the same
// request is Delete conversation: every message of the room goes, and the notes
// stay. It carries the key of the saved summaries its question said stay: a learn
// may save one meanwhile, and the server then refuses it, so the question is asked
// again with the new count.
//
// A person whose words a Forget removed is told once, in the line above the box,
// without their words or anyone else's (forget-clears-words.ts, FORGOTTEN_WORDS_NOTICE).

import { apiErrorCode, apiFetch, ApiRequestError } from "./api";
import { confirmDialog } from "./components/confirm-dialog";
import { DELETE_CONVERSATION, DELETE_CONVERSATION_TITLE, deleteConversationBody, FORGET_CONVERSATION_BODY, type ForgetClears, forgetClearsSentence } from "./forget-clears-words";
import { knownRemoteClientContext } from "./remote-client-context";

/**
 * The one question before a conversation is forgotten, from the room's bin or its Conversation pane; a linked room asks
 * it in its own words (room-additions.ts). `clears`: the confirmation's sentence about the notes and proposals it clears.
 */
export function confirmForgetConversation(answerRunning: boolean, words?: { readonly title: string; readonly body: string; readonly confirmLabel: string }, clears = ""): Promise<boolean> {
	return confirmDialog({
		title: words?.title ?? "Forget this conversation and start fresh?",
		body: `${stoppedLine(answerRunning)}${words?.body ?? FORGET_CONVERSATION_BODY}${clears ? ` ${clears}` : ""}`,
		confirmLabel: words?.confirmLabel ?? "Forget",
		danger: true,
	});
}

const stoppedLine = (answerRunning: boolean): string => (answerRunning ? "The response currently being written will be stopped. " : "");

/** The desktop's question before Delete conversation: `savedPages`, the saved summaries that stay. */
function confirmDeleteConversation(answerRunning: boolean, savedPages: number, waiting: number): Promise<boolean> {
	return confirmDialog({ title: DELETE_CONVERSATION_TITLE, body: `${stoppedLine(answerRunning)}${deleteConversationBody(savedPages, waiting)}`, confirmLabel: DELETE_CONVERSATION, danger: true });
}

/** The set as an answer carries it; null for anything else. */
export function readForgetClears(raw: unknown): ForgetClears | null {
	const value = raw as { notes?: unknown; proposals?: unknown; key?: unknown } | null;
	return value && Number.isInteger(value.notes) && Number.isInteger(value.proposals) && typeof value.key === "string" ? { notes: value.notes as number, proposals: value.proposals as number, key: value.key } : null;
}

/**
 * What Forget would clear now, asked of the server; null when it could not be read. On the desktop, the saved summaries
 * that stay, and `questionKey`, the key of that count, null when unread.
 */
async function forgetPreviewNow(agentId: string, conversationId: string): Promise<{ clears: ForgetClears | null; savedPages: number; waiting: number; questionKey: string | null }> {
	try {
		const res = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/memento`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ conversationId, preview: true }),
		});
		if (!res.ok) return { clears: null, savedPages: 0, waiting: 0, questionKey: null };
		const body = (await res.json()) as { clears?: unknown; savedPages?: unknown; waiting?: unknown; questionKey?: unknown };
		const savedPages = Number.isInteger(body?.savedPages) && (body.savedPages as number) > 0 ? (body.savedPages as number) : 0;
		return { clears: readForgetClears(body?.clears), savedPages, waiting: Number.isInteger(body?.waiting) ? (body.waiting as number) : 0, questionKey: typeof body?.questionKey === "string" ? body.questionKey : null };
	} catch {
		return { clears: null, savedPages: 0, waiting: 0, questionKey: null };
	}
}

/**
 * The Forget question, then `forget` on a yes: on a shared server with the count of what it clears, asked first, and
 * the key of that count for `forget` to send (null when none could be read); on the desktop Delete conversation's
 * question, with the key of the saved summaries it counted. One the server refuses because the set changed asks again with the new count. Null
 * when the person said no, or when the page left that conversation while the count was read or the question was open
 * (`stillHere`).
 */
export async function confirmThenForget<T>(agentId: string, conversationId: string, answerRunning: boolean, words: Parameters<typeof confirmForgetConversation>[1], stillHere: () => boolean, forget: (clears: string | null | undefined) => Promise<T>): Promise<T | null> {
	const preview = await forgetPreviewNow(agentId, conversationId);
	if (knownRemoteClientContext()?.sharedServer !== true) {
		let shown = preview;
		for (;;) {
			if (!stillHere() || !(await (words ? confirmForgetConversation(answerRunning, words) : confirmDeleteConversation(answerRunning, shown.savedPages, shown.waiting))) || !stillHere()) return null;
			try {
				return await forget(shown.questionKey);
			} catch (error) {
				if (apiErrorCode(error) !== "forget_question_changed") throw error;
				shown = await forgetPreviewNow(agentId, conversationId);
			}
		}
	}
	let clears = preview.clears;
	for (;;) {
		if (!stillHere()) return null;
		if (!(await confirmForgetConversation(answerRunning, words, forgetClearsSentence(clears))) || !stillHere()) return null;
		try {
			return await forget(clears?.key ?? null);
		} catch (error) {
			if (apiErrorCode(error) !== "forget_clears_changed") throw error;
			clears = readForgetClears(((error as ApiRequestError).details as { clears?: unknown } | undefined)?.clears);
		}
	}
}
