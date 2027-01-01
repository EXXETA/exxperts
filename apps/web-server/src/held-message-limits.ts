// How much a conversation's queued and held messages may hold: the page
// checks it before it queues a message (one over it stays in the box), and
// the server before it keeps one on disk (held-messages-store.ts), so a page
// that sends more than this cannot fill the disk or stall the server reading
// and rewriting the file.

/** Characters in one queued message: about 25,000 words, past any follow-up a person types or pastes; a longer text goes as a file. */
export const MAX_QUEUED_MESSAGE_CHARS = 100_000;
/** Messages held for one person in one conversation: as many as one answer holds waiting (room-socket.ts MAX_WAITING_STEERS), and a few answers more. */
export const MAX_HELD_MESSAGES = 50;
/** Characters held for one person in one conversation: one answer's twenty waiting messages at full size; reading or rewriting that file takes milliseconds. */
export const MAX_HELD_CHARS = 2_000_000;

/** Entries one waiting line holds: as many as one answer holds waiting (room-socket.ts MAX_WAITING_STEERS). */
export const MAX_LINE_ENTRIES = 20;
/** Entries one person holds in a waiting line, so one person never fills it for everyone; the page's refusal names it. */
export const MAX_LINE_ENTRIES_EACH = 5;

/** The refusal to retire a conversation that keeps someone's messages, held or waiting: a page that meets it resumes the conversation. */
export const KEEPS_MESSAGES_CODE = "conversation_keeps_messages";

/** Whether a message of this length fits beside the ones queued or held already, by count and by size. */
export function fitsHeldLimits(held: readonly { text: string }[], text: string): boolean {
	if (text.length > MAX_QUEUED_MESSAGE_CHARS || held.length >= MAX_HELD_MESSAGES) return false;
	return held.reduce((sum, message) => sum + message.text.length, 0) + text.length <= MAX_HELD_CHARS;
}

/** A new message refused while its sender's held list is full (room-held-words.ts newMessageRefusal). */
export const HELD_FULL_CODE = "held_full";
export const HELD_FULL_WORDS = `You have ${MAX_HELD_MESSAGES} messages waiting here. Send or remove one first.`;
/** A new message refused while a failed message from earlier is not yet held for anyone (room-socket.ts). */
export const EARLIER_MESSAGE_KEPT_CODE = "earlier_message_kept";
export const EARLIER_MESSAGE_KEPT_WORDS = "Your message was not sent: the room is still keeping a message from earlier. Try again in a moment.";
/**
 * A message not sent because what it stood for went from another window while it waited: a held message sent on, or the
 * held messages it was sent in place of (room-socket.ts). Its words are in the conversation, so its page says nothing.
 */
export const HELD_SENT_ELSEWHERE_CODE = "held_sent_elsewhere";
/** A new message refused on a shared server for its length. */
export const MESSAGE_TOO_LONG_CODE = "message_too_long";
export const MESSAGE_TOO_LONG_WORDS = "That message is too long. Send the long part as a file.";
/** A new message refused because the disk has no room to keep it or its answer (full-disk.ts). */
export const DISK_FULL_CODE = "disk_full";
