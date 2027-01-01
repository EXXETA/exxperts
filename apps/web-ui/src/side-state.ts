import { endAfterWords, failedUnseen, NOTHING_YET, roomIsBroken, roomSays, saysLine, taskUnanswered, type RoomActivityMark } from "./room-row-words";
import { stoppedMark } from "./stopped-question";
import { clockTime } from "./clock";
import type { PersistentAgentStatus } from "./types";

/** What a room's row or its door on All rooms says of it under its name. */
export interface SideState { words: string; tone?: "waits" | "news" | "bad" }

/** A step as the chat names it fits the row up to here; a longer one would be cut, and "Working" says enough. */
const FITS = 27;
const sameDay = (one: Date, other: Date) => one.toDateString() === other.toDateString();

/** What the page alone knows of the room: words not sent, whether its chat is on screen (which says itself what it does), talked to, and whether a reminder in it is due. */
export interface SideKnows { draft: string; here: boolean; onCall: boolean; due: boolean }

/** What is true of a room now, in a few words: the first of these that is so. None of it asks an AI: the list of rooms holds it all. */
export function stateNow(status: PersistentAgentStatus, mark: RoomActivityMark | null, { draft, here, onCall, due }: SideKnows, now = new Date()): SideState | null {
	if (roomIsBroken(status)) return { words: "Can't be opened", tone: "bad" };
	if (mark === "input-needed") return { words: status.waitsInBrowser !== undefined ? "Your turn in its browser" : "Waits for you", tone: "waits" };
	if (due) return { words: "Reminder", tone: "waits" };
	const { longJob, stepNow, scheduleSummary } = status;
	if (onCall) return { words: "On a call" };
	if (!here) {
		if (mark === "locked" && status.activeLock?.surface === "scheduler") return { words: "On a scheduled task" };
		if (mark === "answering") return { words: longJob?.is === "works" ? "Background job" : stepNow && stepNow.length <= FITS ? stepNow : "Working" };
		if (stoppedMark(status)) return { words: "Waits for you", tone: "waits" };
		if (status.stoppedEarly || failedUnseen(status) || longJob?.is === "failed" || taskUnanswered(status)) return { words: "Didn't finish", tone: "bad" };
		if (mark === "answer-ready") return { words: longJob?.is === "done" ? "Report ready" : "New answer", tone: "news" };
		if (draft.trim()) return { words: "Unsent message" };
		// Its answer may say that the reminder is set: nothing is before the person presses Create.
		if (status.lastMessage?.wants?.is === "create" && status.lastMessage.wants.here) return { words: "Task not set yet" };
		// A job's answer may speak of the file as there: it is made once the person says so.
		if (/(?:^| )file not made yet:/i.test(endAfterWords(status)?.words ?? "")) return { words: "File not made yet" };
	}
	const next = scheduleSummary?.nextRunAt ? new Date(scheduleSummary.nextRunAt) : null;
	return next && next > now && sameDay(next, now) ? { words: `Next task at ${clockTime(next.toISOString())}` } : null;
}

/** The same for its row in the list, which says the last words where there is nothing now. */
export function sideState(status: PersistentAgentStatus, mark: RoomActivityMark | null, knows: SideKnows, now = new Date()): SideState | null {
	const state = stateNow(status, mark, knows, now);
	if (state) return state;
	const words = saysLine(roomSays(status, null, "", knows.here));
	// A room with nothing in it says so on its own page: under every new name in the list it is only noise.
	return words === NOTHING_YET ? null : { words };
}
