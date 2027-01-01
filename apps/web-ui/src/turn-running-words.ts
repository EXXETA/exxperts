// What a person reads while a room's last answer has not ended, whether it is
// still being written or still stopping. The server refuses with a code (a
// message, opening or leaving the room) or a reason (archive and delete); its
// own error text names ids and is for the logs, so no screen shows it.

import { shownRoomName } from "../../web-server/src/room-name";
import { plural } from "./words";

/** A message sent meanwhile, shown not sent. A passing note: it goes once the turn is over and is never saved. */
export const TURN_RUNNING_LINE = "The last answer is still finishing; send your message in a moment.";

/** A message sent while the assistant answered another person, shown not sent: only that person adds to their answer. A passing note, as the one above. */
export const answeringSomeoneElseLine = (name: string | null): string => `The assistant is answering ${name ?? "someone else"}. Send it again once the answer is done.`;

/** The note in older words: builds from before the note was kept out of saves wrote it into threads, and it goes on the way in too. */
const OLDER_TURN_RUNNING_LINE = "The last answer is still finishing. Your message is back in the box; send it in a moment."; // not shown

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

/** What every list, tile and bar says of a room whose answer waits for this person to answer one of its questions, where the question itself isn't known. */
export const INPUT_NEEDED_MARK = "Waits for your answer";
/** The person has the room's browser: it goes on when they give it back. */
export const YOUR_TURN_MARK = "Waits for you";


/** What the number on the button that shows a hidden sidebar says, while rooms in it wait for this person. */
export const roomsWaitWords = (count: number): string => plural(count, "A room waits for you|{n} rooms wait for you");

/** What a room at work does while no step is under way: the same words in its chat, its bar, its row and beside its browser. */
export const THINKING = "Thinking";

/** The same where nothing at all has come for a while: it may only be slow, but nobody can tell, and Stop is in the box. */
export const NO_WORD_YET = "No answer from the AI yet";
export const NO_WORD_AFTER_MS = 60_000;

/** The same in the middle of an answer whose words stopped coming: half an answer looks like a whole one, or like a page that hangs. */
export const REST_TO_COME = "Waiting for the rest of the answer";
export const REST_AFTER_MS = 15_000;
/** Under words that ended, the room says that it thinks only after this long. */
export const WORDS_ENDED_MS = 500;

/** The same, once its answer's words come. */
export const WRITING_ANSWER = "Writing its answer";

/** A room at work: it writes an answer, or does a task. */
export const ANSWERING_MARK = "Working";

/** A room whose answer finished after the person left it, until they open it. */
export const ANSWER_READY_MARK = "New answer";

/** A room whose long job finished, until the person opens the room or the report. */
export const REPORT_READY_MARK = "Report ready";

/** The system notification's line for that room, under its title `roomNeedsAnswer` (card-text.ts): never what was asked (draft words). */
export const OPEN_TO_ANSWER_LINE = "Open the room to answer.";

/** On All rooms, after leaving or opening the room meanwhile: many rooms stand there, so the line names this one, and the way on is back in. */
export function homeTurnRunningLine(roomName: string): string {
	return roomName ? `The last answer in ${roomName} is still finishing. Open the room again when it's done.` : "The last answer in this room is still finishing. Open the room again when it's done.";
}

/** Whether that line still holds: not once the room it names waits for the person or its answer is there, which its own row says. */
export function homeLineHolds(line: string, rooms: readonly { displayName?: string; waitsForYou?: boolean; unseenLandedAnswer?: unknown }[]): boolean {
	return !rooms.some((room) => (room.waitsForYou || room.unseenLandedAnswer) && homeTurnRunningLine(shownRoomName(room.displayName)) === line);
}

/** Archiving or deleting it meanwhile: the line says which of the two was refused. The room's own pane leaves the name out. */
export function removalTurnRunningLine(removal: RoomRemoval, roomName?: string): string {
	if (!roomName) return removal === "archived" ? "This room wasn't archived: its last answer is still finishing. Try again when it's done." : "This room wasn't deleted: its last answer is still finishing. Try again when it's done.";
	return removal === "archived" ? `${roomName} wasn't archived: its last answer is still finishing. Try again when it's done.` : `${roomName} wasn't deleted: its last answer is still finishing. Try again when it's done.`;
}

export type RoomRemoval = "archived" | "deleted";

/** The server's code for a running turn (persistent-agent-store.ts), and archive's and delete's reason for one (persistent-agent-archive.ts). */
const TURN_RUNNING_REFUSALS: ReadonlySet<unknown> = new Set(["turn_running", "turn_in_flight"]);

export function isTurnRunningRefusal(codeOrReason: unknown): boolean {
	return TURN_RUNNING_REFUSALS.has(codeOrReason);
}
