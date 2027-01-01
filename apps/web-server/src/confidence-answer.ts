// "That stays between us", said of what the room answered with "Noted" just before: the app takes that note back once the
// answer ends (memory-learn.ts takeBackConfidence), and the room, which can't see that, said it had saved a note and
// offered to delete it if they asked. So the room is told before it answers. Only the person's own message asks for
// this, so no page or file can.

import { personsOwnText } from "./room-web-reader.js";
import type { Replied } from "./reply-quotes.js";
import { asksToKeep, meansTheOneBefore, meantBy } from "./told-in-confidence.js";

const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part?.type === "text" ? String(part.text ?? "") : "")).join("") : "");

/** The part of the room's state for such a message; undefined for any other, and where the message before asked to keep it. `messages`: the chat, with or without this message. `replies`: what it replies to; where that is another message than the one before, the room sees to it with its own tools. */
export function confidenceSection(typed: string, messages: () => readonly unknown[], replies: readonly Replied[] = []): string | undefined {
	if (!meansTheOneBefore(typed)) return undefined;
	const wrote = (messages() as { role?: unknown; content?: unknown }[]).filter((message) => message?.role === "user").map((message) => personsOwnText(textOf(message.content)).trim()).filter(Boolean);
	if (wrote.at(-1) === typed.trim()) wrote.pop();
	const before = wrote.at(-1);
	if (before === undefined || asksToKeep(before) || (replies.length > 0 && !meantBy(replies, before))) return undefined;
	return `

## Told in confidence

The user's message means what they told you right before it. The app keeps that out of your notes, and if a note of it was already made, takes it back by itself as soon as you have answered. So it is settled: say in one short sentence that it stays between you and isn't kept in your notes, without repeating what it was. Never say that a note of it stays or was saved, and don't offer to delete it or ask whether you should.`;
}
