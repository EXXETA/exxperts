// Send pressed on a message whose files are still being added, or that carries files while the room answers or opens: it
// waits in the box, says for what, and goes by itself (components/in-room-chat.tsx, ComposerInput).

/** What the message waits for, or null when it can go. `adding`: how many files are on their way in, which the box shows by name. */
export function sendWaits(adding: number, room: "answer" | "shortening" | "opening" | null): string | null {
	if (adding > 0) return adding === 1 ? "the file is in" : "the files are in";
	return room === "answer" ? "the answer ends" : room === "shortening" ? "the chat is shortened" : room === "opening" ? "the room is open" : null;
}

export const sendsWhen = (waits: string): string => `Goes out as soon as ${waits}`;
/** A file it waited for could not be added; the notice beside it says which and why. */
export const NOT_SENT_FILE = "Not sent, because a file wasn't added. Your message is still here.";
/** The room, or a job, asked something meanwhile, which any message would answer with no. */
export const NOT_SENT_ASKED = "Not sent, because there is a question to answer first. Your message is still here.";
/** Something was put to it after the press, which the press didn't mean. */
export const NOT_SENT_ADDED = "Not sent yet, because you added something. Send it when it’s ready.";
export const NOT_SENT = "Not sent. Your message is still here.";

/** Enter on a question to another room, before this one is open. */
export const ASK_WHILE_OPENING = "The room is still opening. Press Enter again in a moment.";

/** What waits in a room's box, by room. Only its box sends it: who leaves the room meanwhile finds it there unsent, and the box says so. */
const waitsIn = new Map<string, string>();
export function keepsWaiting(roomId: string | null | undefined, draft: string | null): void {
	if (!roomId) return;
	if (draft === null) waitsIn.delete(roomId);
	else waitsIn.set(roomId, draft);
}
/** Whether these words waited there when the room was left; said once. */
export const leftWaiting = (roomId: string | null | undefined, draft: string): boolean => !!roomId && waitsIn.get(roomId) === draft && waitsIn.delete(roomId);
