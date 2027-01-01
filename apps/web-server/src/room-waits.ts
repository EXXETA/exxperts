/** Whether a room waits for this request's person, and what it asks: one read for a list's row, the one-room status and the Scheduled page, so they never say different things. */
import type { FastifyRequest } from "fastify";
import { cutWords } from "./message-first-line.js";
import { browserWaitsForPerson, openRoomBrowser } from "./room-browser/room-browser.js";
import { roomJobAsks, type RoomJobEnd, roomJobEnd, roomJobNews, type RoomJobNews, roomJobWaits } from "./room-jobs/jobs-running.js";
import { questionAskedOf, stepNowOf, waitsForAnswerOf } from "./room-live-sessions.js";
import { stepNowWords } from "./step-now-words.js";
import { type StoppedQuestion, stoppedQuestionOf } from "./stopped-question.js";

/** A question is short; a connector's or a job's own words may not be. */
const ASKS_CHARS = 200;

/**
 * Whether the room can't go on without this person: a question of its running answer or of a long job, its browser, or
 * a question exxperts closed on (`stoppedQuestion`), which the room's chat also shows once it is set aside.
 */
export function waitsOf(roomId: string, req: FastifyRequest, conversationId?: string): {
	waitsForYou: boolean;
	/**
	 * The card's title or the job's question, as the person will read it on the card, and who a mail goes to: never the command, address or words
	 * under it, so nobody takes the line for all there is to see.
	 */
	asks?: string;
	/** While the room waits to have its browser back and asks nothing else: the words it handed it over with, such as a sign-in, or "" when the person took it over. */
	waitsInBrowser?: string;
	/** Only a long job asks: its line on All rooms says what, so the room needs none of its own there. */
	waitsInJob?: true;
	/** A long job of the room is at work, or ended and the person hasn't looked in since. */
	longJob?: RoomJobNews;
	/** What its newest job came to, for its row where nothing newer was said. */
	jobEnd?: RoomJobEnd;
	/** What its running answer does now, in a few words: "Reading casadorio.example". Absent while it asks. */
	stepNow?: string;
	stoppedQuestion?: StoppedQuestion;
} {
	const inBrowser = browserWaitsForPerson(roomId) ? openRoomBrowser(roomId)?.view().needs ?? "" : undefined;
	const chatAsks = waitsForAnswerOf(roomId, req), jobAsks = roomJobWaits(roomId);
	const asks = chatAsks || jobAsks ? cutWords(((chatAsks ? questionAskedOf(roomId) : roomJobAsks(roomId)) ?? "").replace(/\s+/g, " ").trim(), ASKS_CHARS) : "";
	// What waits now comes first: its answer still counts.
	const stopped = chatAsks || inBrowser !== undefined ? undefined : stoppedQuestionOf(roomId, conversationId);
	const stoppedWaits = stopped !== undefined && !stopped.dismissed;
	const longJob = roomJobNews(roomId), jobEnd = roomJobEnd(roomId);
	const waitsForYou = chatAsks || jobAsks || inBrowser !== undefined || stoppedWaits;
	const stepNow = waitsForYou ? undefined : stepNowWords(stepNowOf(roomId), openRoomBrowser(roomId)?.address);
	return {
		waitsForYou,
		...(asks ? { asks } : {}),
		...(!chatAsks && !jobAsks && inBrowser !== undefined ? { waitsInBrowser: inBrowser } : {}),
		...(jobAsks && !chatAsks && inBrowser === undefined && !stoppedWaits ? { waitsInJob: true as const } : {}),
		...(longJob ? { longJob } : {}),
		...(jobEnd ? { jobEnd } : {}),
		...(stepNow ? { stepNow } : {}),
		...(stopped ? { stoppedQuestion: stopped } : {}),
	};
}
