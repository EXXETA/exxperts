// What a person reads while a room's last answer has not ended, whether it is
// still being written or still stopping. The server refuses with a code (a
// message, opening or leaving the room) or a reason (archive and delete); its
// own error text names ids and is for the logs, so no screen shows it.

/** A message sent meanwhile, shown not sent. A passing note: it goes once the turn is over and is never saved. */
export const TURN_RUNNING_LINE = "The last answer is still finishing; send your message in a moment.";

/** A message sent while the assistant answered another person, shown not sent: only that person adds to their answer. A passing note, as the one above. */
export const answeringSomeoneElseLine = (name: string | null): string => `The assistant is answering ${name ?? "someone else"}. Send it again once the answer is done.`;

/** The note in older words: builds from before the note was kept out of saves wrote it into threads, and it goes on the way in too. */
const OLDER_TURN_RUNNING_LINE = "The last answer is still finishing. Your message is back in the box; send it in a moment.";

/** A passing note: goes once the turn is over and is never saved. `passing` marks the ones whose words vary. */
export function isTurnRunningNote(item: { kind: string; text?: unknown; passing?: unknown }): boolean {
	return item.kind === "system" && (item.passing === true || item.text === TURN_RUNNING_LINE || item.text === OLDER_TURN_RUNNING_LINE);
}

/** Inside the room, anything else refused meanwhile. */
export const ROOM_TURN_RUNNING_LINE = "The last answer in this room is still finishing. Try again when it's done.";

/** Inside the room, opened while it writes an answer this window cannot follow (code `room_cooking`): the notice above the box, never saved (draft words). */
export const ROOM_STILL_ANSWERING_SENTENCE = "This room is still answering. Its answer shows here when it's done.";

/** Inside the room, stepped back into an answer that shows only from its newest message on: the line where its earlier steps go, never saved (draft words). */
export const EARLIER_STEPS_LATER_SENTENCE = "Earlier steps of this answer show here when it's done.";

/** On Rooms, the pill in Answering's place on the card of a room whose answer waits for this person to answer one of its questions. */
export const INPUT_NEEDED_MARK = "Input needed";

/** In the sidebar, the orange dot's name and tooltip on a room whose answer waits for this person, and on the button that shows a hidden sidebar while any does (draft words). */
export const INPUT_NEEDED_DOT = "Needs your input";

/** On Rooms and in the sidebar, a room whose answer is still being written while the person is elsewhere. */
export const ANSWERING_MARK = "Answering";

/** On Rooms and in the sidebar, a room whose answer finished after the person left it, until they open it (draft words). */
export const ANSWER_READY_MARK = "Answer ready";

/** The Answer ready mark's title (draft words). */
export const ANSWER_READY_TITLE = "An answer finished after you left this room. Resume to read it.";

/** The system notification's line for that room, under its title `roomNeedsAnswer` (card-text.ts): never what was asked (draft words). */
export const OPEN_TO_ANSWER_LINE = "Open the room to answer.";

/** Home, after leaving or opening the room meanwhile: Home shows many rooms, so the line names this one, and the way on is back in. */
export function homeTurnRunningLine(roomName: string): string {
	return `The last answer in ${roomName || "this room"} is still finishing. Open the room again when it's done.`;
}

/** Archiving or deleting it meanwhile: the line says which of the two was refused. The room's own pane leaves the name out. */
export function removalTurnRunningLine(removal: RoomRemoval, roomName = "This room"): string {
	return `${roomName} wasn't ${removal}: its last answer is still finishing. Try again when it's done.`;
}

export type RoomRemoval = "archived" | "deleted";

/** The server's code for a running turn (persistent-agent-store.ts), and archive's and delete's reason for one (persistent-agent-archive.ts). */
const TURN_RUNNING_REFUSALS: ReadonlySet<unknown> = new Set(["turn_running", "turn_in_flight"]);

export function isTurnRunningRefusal(codeOrReason: unknown): boolean {
	return TURN_RUNNING_REFUSALS.has(codeOrReason);
}
