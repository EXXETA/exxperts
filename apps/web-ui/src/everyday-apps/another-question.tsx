import type { ShownPart } from "../../../web-server/src/everyday-apps/call-shown";
import { useOpenRoom } from "./connect-store";

/* A MESSAGE INSTEAD OF AN ANSWER. Words written while a question is open are a no to it, and the room may ask about something
   else before it comes back with the corrected one. Without a word for it, that next card reads as the answer to the words. */

interface Written { about: string; to: string; /** The question that came next; only that one says so. */ next?: string }
const written = new Map<string, Written>();

/** Who it reaches, else what it is about: the corrected mail or event is no other one. */
function whatFor(parts: readonly ShownPart[]): string {
	const who = parts.flatMap((part) => (part.kind === "who" ? part.people : []));
	return JSON.stringify(who.length > 0 ? who : parts.find((part) => part.kind === "line"));
}

/** The person wrote to the room; `ask` is the question that stood open then. */
export function wroteToRoom(roomId: string, ask: { requestId: string; parts?: readonly ShownPart[] } | undefined): void {
	if (ask?.parts) written.set(roomId, { about: ask.requestId, to: whatFor(ask.parts) });
	else written.delete(roomId);
}

export function AnotherQuestion({ ask }: { ask: { requestId: string; parts?: readonly ShownPart[] } }) {
	const roomId = useOpenRoom();
	const before = roomId ? written.get(roomId) : undefined;
	if (!before || !ask.parts || before.about === ask.requestId) return null;
	before.next ??= ask.requestId;
	if (before.next !== ask.requestId || before.to === whatFor(ask.parts)) return null;
	return <p className="ask-line" role="status">This is another question. The room has what you wrote about the one before.</p>;
}
