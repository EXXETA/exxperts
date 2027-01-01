import { lastTurnMoveAt, roomsWithTurnsInFlight } from "./persistent-agent-turns.js";
import { browserWaitsForPerson } from "./room-browser/room-browser.js";
import { roomJobsAtWork } from "./room-jobs/jobs-running.js";
import { cardWaitsIn } from "./room-live-sessions.js";

/** Whether any room works now: an answer, a scheduled task or a long job. One that waits for the person works on nothing. */
export const roomsAtWork = (): boolean => roomJobsAtWork() > 0 || roomsWithTurnsInFlight().some((roomId) => !cardWaitsIn(roomId) && !browserWaitsForPerson(roomId));

/** A line that changes as an answer begins, asks or ends and as a long job does. Read from memory alone. */
export const whatRoomsDo = (): string => [lastTurnMoveAt(), ...roomsWithTurnsInFlight().filter((roomId) => cardWaitsIn(roomId) || browserWaitsForPerson(roomId)).sort(), roomJobsAtWork()].join(" ");
