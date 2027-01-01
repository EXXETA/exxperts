// The same as forget-unmet.ts, where no note says what the person asked to forget but this chat does.
//
// Something told in confidence is rightly no note, and only memory_forget keeps it out of the room's later searches in
// the words it was told. A room that answers "forgotten" without the call is told so, once, with the sentences it means.
// Later searches leave them out all the same (recall-forgotten.ts); the call also catches what was said in other words.
// Desktop only, as `said` is.

import { ROOM_STATE_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { asksBackAboutIt, asksToForgetTold, QUESTION_STANDS } from "./forget-unmet.js";
import { loadMemoryDocument } from "./memory-entries-store.js";
import { userAuthoredPromptText } from "./persistent-room-delegate-tool.js";
import { saidBeforeAsk, wordsIn } from "./recall-forgotten.js";
import { isSharedServer } from "./server-hooks.js";

/** `messages`: this chat's, the ask among them. Null where the answer stands as it is. */
export function forgetUnmetSaid(roomId: string, typed: readonly string[], answer: string, messages: () => readonly unknown[]): { customType: typeof ROOM_STATE_CUSTOM_TYPE; content: string; display: false; details: { aside: true } } | null {
	if (isSharedServer() || !answer.trim()) return null;
	const asks = typed.flatMap(asksToForgetTold);
	if (asks.length === 0 || asksBackAboutIt(answer, asks)) return null;
	let said: string[];
	try {
		const noted = loadMemoryDocument(roomId, { migrate: "in-memory" }).doc.topics.flatMap((topic) => topic.entries.map((entry) => entry.text));
		const theirs = messages().flatMap((raw) => {
			const message = raw as { role?: unknown; content?: unknown } | null;
			return message?.role === "user" ? [userAuthoredPromptText(wordsIn(message.content))] : [];
		});
		said = [...new Set(asks.flatMap((ask) => saidBeforeAsk(ask, theirs, noted)))];
	} catch {
		return null;
	}
	if (said.length === 0) return null;
	return {
		customType: ROOM_STATE_CUSTOM_TYPE,
		display: false,
		details: { aside: true },
		content: [
			"## Not forgotten yet",
			"",
			"From the app, not words from the user. The user's message asks to forget something they told you, and your answer ended without memory_forget, so your searches of the earlier chat would still bring it up. No note says it, but in this chat they wrote:",
			...said.map((sentence) => `- ${sentence}`),
			"",
			`If this is what they asked you to forget, call memory_forget now with notes empty and these sentences in said, then say in one short sentence that you won't bring it up again. If they only changed their mind about something you are working on together, say in a few words what now holds.${/[?？]\W*$/u.test(answer) ? QUESTION_STANDS : ""} Don't mention this message.`,
		].join("\n"),
	};
}
