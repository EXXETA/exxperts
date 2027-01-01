import { type CarriedFile, messageSentAgain } from "./turn-failure-line";
import type { ChatItem, PersistentAgentStatus } from "./types";
import type { StoppedQuestion } from "../../web-server/src/stopped-question";
import { language, said } from "./words";

/**
 * A question of a room's chat that got no answer because exxperts was closed on it (web-server/src/stopped-question.ts):
 * the words the lists of rooms and the room say it in.
 */

/** The question as a sentence about what wasn't done: "Press “Pay” on shop.example. This is a payment." */
export const asSentence = (asked: string): string => said(asked).replace(language() === "en" ? /\?(?=$| This )/ : /\s?\?(?=$| \p{Lu})/u, ".");

const stillNeeds = ({ waits }: StoppedQuestion): string => (waits === "ok" ? "Not done yet, needs your OK" : "Still needs your answer");

const waitingOf = (status: Pick<PersistentAgentStatus, "stoppedQuestion"> | null | undefined): StoppedQuestion | undefined => (status?.stoppedQuestion?.dismissed ? undefined : status?.stoppedQuestion);

/** In the lists of rooms, in the place of "Waits for your answer"; undefined where no such question needs the person. */
export function stoppedMark(status: PersistentAgentStatus | null | undefined): string | undefined {
	const question = waitingOf(status);
	return question && stillNeeds(question);
}

/** The message the question came from, sent again whole with its files; null when it can't go whole. */
export function messageToAskAgain(items: readonly ChatItem[], question: StoppedQuestion, existingNames?: ReadonlySet<string>): { id: string; text: string; attachments: CarriedFile[] } | null {
	const named = items.findIndex((item) => item.kind === "user" && item.id === question.message);
	const last = named >= 0 ? named : items.reduce((found, item, at) => (item.kind === "user" && item.steered !== true ? at : found), -1);
	// Everything up to that message, and an end after it: messageSentAgain sends the message above the line it is given.
	return last < 0 ? null : messageSentAgain([...items.slice(0, last + 1), { kind: "system", id: "after-it" }], "after-it", existingNames);
}

/** A room as the lists show it once its question is gone, or stays only as a line in its chat. */
export function withStoppedQuestion(status: PersistentAgentStatus, left: StoppedQuestion | undefined): PersistentAgentStatus {
	if (!status.stoppedQuestion) return status;
	const { stoppedQuestion: _was, ...rest } = status;
	return { ...rest, waitsForYou: false, ...(left ? { stoppedQuestion: left } : {}) };
}
