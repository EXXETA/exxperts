import { useEffect, useState } from "react";
import { shownRoomName } from "../../web-server/src/room-name";
import { newestMessageIn } from "../../web-server/src/message-first-line";
import { answersUnset, asksForTask, taskLeft } from "../../web-server/src/room-jobs/left-unset";
import { clockTime } from "./clock";
import { fmtMemoryDay } from "./memory-surface-copy";
import { discreet, isPersonal } from "./personal-words";
import { stoppedMark } from "./stopped-question";
import { ANSWER_READY_MARK, ANSWERING_MARK, INPUT_NEEDED_MARK, REPORT_READY_MARK } from "./turn-running-words";
import type { ChatItem, PersistentAgentId, PersistentAgentStatus } from "./types";
import { waitsForBrowser } from "./browser-turn";
import { isSharedWithYou, sharedRoomLabel, type RoomSharing } from "../../web-server/src/shared-room-label";
import { questionTitle } from "./question-title";
import { listOf, plural, said, t } from "./words";

/** The one mark a room's tile shows about what it is doing, first that applies: the person's answer is waiting, it is answering, it is held elsewhere, or an answer finished after they left. */
export type RoomActivityMark = "input-needed" | "answering" | "locked" | "answer-ready";

/** What a room asks, does or last said: the one source for its row in the sidebar, its tile, its row in the finder and its bar. `tone` colours the words. */
export interface RoomSays {
	/** What it does or has, beside its name: it works, or there is a new answer. */
	beside?: string;
	words: string;
	/** Said before the words: "You" or another person who wrote them, "Unsent" for what stands in its box. */
	who?: string;
	tone?: "waits" | "works" | "quiet" | "bad";
	/** Nobody wrote there yet: the words are what the room holds, or that it holds nothing. */
	unspoken?: true;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayOf = (at: Date): number => Math.round(new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() / 86_400_000);

/** When something happened, as short as a list has room for: "now", "4 min ago" within the hour, also across midnight, then "12:40" today, "Tue" this week, "3 Dec" before, with its year once it is another. */
export function shortWhen(iso: string | null | undefined, now = new Date()): string {
	const at = new Date(iso ?? Number.NaN);
	if (Number.isNaN(at.getTime())) return "";
	const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
	if (minutes < 60 && minutes > -1) return minutes < 1 ? t("now") : `${minutes} min ago`;
	const days = dayOf(now) - dayOf(at);
	if (days <= 0) return clockTime(iso!);
	if (days < 7) return days === 1 ? "Yesterday" : WEEKDAYS[at.getDay()]!;
	return fmtMemoryDay(at.getTime(), now);
}

/** The time, read again each minute, so "4 min ago" in a list grows while nothing else in it changes. */
export function useNow(): Date {
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const timer = setInterval(() => setNow(new Date()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}

/** When the room last had something new: a job that ended since, its newest message, else its last turn. */
export const roomWhen = (status: PersistentAgentStatus): string | null => {
	const job = status.longJob?.at ?? endAfterWords(status)?.at;
	return job ? new Date(job).toISOString() : status.lastMessage?.at ?? status.lastUsedAt;
};

/** A room whose files are missing or damaged: it can't be opened. */
export const roomIsBroken = (status: PersistentAgentStatus): boolean => !status.exists || status.status === "missing" || status.status === "error" || status.errors.length > 0;

/** A room whose last answer was lost when the app closed. */
const STOPPED_EARLY = "Didn't finish";

/** A room whose answer failed while nobody was there to see it, a scheduled task's aside: Scheduled tells that one. */
export const failedUnseen = ({ unseenLandedAnswer: landed }: PersistentAgentStatus): boolean => landed?.terminalReason === "failed" && landed.origin !== "scheduled-run";
const FAILED_UNSEEN = "Couldn't finish its answer";

/** A room nobody wrote in, with nothing in its memory. */
export const NOTHING_YET = "Nothing here yet";

/** How much a room knows that nobody wrote in: its line where its open items stand below it, as on its tile. */
export function knowsWords({ notes = 0, openItems = 0 }: PersistentAgentStatus): string {
	// The server's count holds the open items too, which every page counts apart from the notes.
	const facts = Math.max(0, notes - openItems);
	const knows = [facts > 0 && plural(facts, "{n} note|{n} notes"), openItems > 0 && plural(openItems, "{n} to do|{n} to do")].filter(Boolean);
	return knows.length > 0 ? t("{knows}, nothing said yet", { knows: listOf(knows.filter((each): each is string => !!each)) }) : NOTHING_YET;
}

/** A room nobody wrote in: the next thing to do there, else how much it knows. */
const unspokenIn = (status: PersistentAgentStatus): RoomSays => ({ words: status.firstOpenItem ? `To do: ${status.firstOpenItem}` : knowsWords(status), tone: "quiet", unspoken: true });

/** What the room's newest job came to, where nothing was said in the chat since ("I've started the report" is over by then), or ever. */
export const endAfterWords = ({ jobEnd, lastMessage, clearedUpTo }: PersistentAgentStatus): PersistentAgentStatus["jobEnd"] => (jobEnd && (lastMessage ? jobEnd.at > (Date.parse(lastMessage.at) || 0) : !clearedUpTo) ? jobEnd : undefined);

/** The task whose run ended without an answer, as the last thing in the room: its own instructions would stand there as if somebody had said them. */
export const taskUnanswered = ({ lastMessage, activeThread, activeLock, waitsForYou }: PersistentAgentStatus): string | undefined =>
	(lastMessage?.task && !activeThread?.working && !activeThread?.inFlight && activeLock?.surface !== "scheduler" && !waitsForYou ? lastMessage.name : undefined);

/** The newest message of a room, with who said it where that isn't the room, or what its job came to since; null while there is none. */
function saidIn(status: PersistentAgentStatus): RoomSays | null {
	const { lastMessage: last } = status, end = endAfterWords(status);
	if (end) return { words: end.words ? said(end.words) : `${end.is === "done" ? (status.longJob ? REPORT_READY_MARK : "Done") : end.is === "failed" ? "Didn't finish" : end.is === "stopped" ? "Stopped" : "You said no"}: ${end.name}` };
	if (!last) return null;
	const task = taskUnanswered(status);
	if (task) return { words: `Didn't finish: ${task}` };
	// Its answer still says to press Create, which the person did.
	if (last.created) return { words: `Created: ${last.created}` };
	// Its answer may say that the reminder is set: nothing is before the person presses Create.
	if (last.wants?.is === "create" && last.wants.here) return { words: `Not set yet: ${last.wants.name}` };
	const who = last.from === "you" ? "You" : last.from === "someone" ? last.name : undefined;
	return { words: discreet(last.words), ...(who ? { who } : {}) };
}

/** What a room says as one line, with who says it before it. */
export const saysLine = ({ who, words }: RoomSays): string => (who ? `${who}: ${words}` : words);

/** What a waiting room waits for, in its own words where they are known: its question, or the person's turn in its browser. */
export function waitsWords(status: Pick<PersistentAgentStatus, "asks" | "waitsInBrowser">): string {
	if (status.waitsInBrowser !== undefined) return status.waitsInBrowser ? `Your turn in its browser: ${status.waitsInBrowser}` : "You took over its browser. Give it back so it can go on";
	return status.asks && !isPersonal(status.asks) ? questionTitle(status.asks) : INPUT_NEEDED_MARK;
}

/**
 * The first of these that there is: what it asks, that it works, its finished report, that its answer was lost, its new
 * answer, what the person began to write there, its newest message, or what it holds while nobody wrote there. `draft`: words typed in the room in this browser and not sent.
 * A room open in another window says nothing of it: a press opens it here all the same. `onScreen`: its chat stands beside this.
 */
export function roomSays(status: PersistentAgentStatus, mark: RoomActivityMark | null, draft = "", onScreen = false): RoomSays {
	if (roomIsBroken(status)) return { words: "Can't be opened", tone: "bad" };
	if (mark === "input-needed") return { words: stoppedMark(status) ?? waitsWords(status), tone: "waits" };
	const onTask = mark === "locked" && status.activeLock?.surface === "scheduler";
	if (onTask) return { beside: ANSWERING_MARK, words: "On a task of its own", tone: "works" };
	const { longJob } = status;
	if (mark === "answering" && longJob?.is === "works") return { beside: ANSWERING_MARK, words: `On a job: ${longJob.name}`, tone: "works" };
	// The chat's own words may still promise it, so the job's end stands before them.
	if (mark === "answer-ready" && longJob && longJob.is !== "works") return longJob.is === "done" ? { beside: REPORT_READY_MARK, words: longJob.name } : { words: `Didn't finish: ${longJob.name}`, tone: "bad" };
	const last = saidIn(status) ?? (!status.lastUsedAt ? unspokenIn(status) : { words: status.clearedUpTo ? "Screen cleared" : "Ready for a new chat", tone: "quiet" as const });
	// What it does now stands before its newest words, which are from before it.
	// On screen its chat says that, and its door here that it works.
	if (mark === "answering" && onScreen) return last;
	if (mark === "answering") return { beside: ANSWERING_MARK, ...(status.stepNow ? { words: said(status.stepNow), tone: "works" as const } : last) };
	// A question exxperts closed on is no failure: the room on screen says of it what it says in the list.
	const left = stoppedMark(status);
	if (left) return { words: left, tone: "waits" };
	// Its chat says so on screen, and may be past it.
	if (status.stoppedEarly && !onScreen) return { words: STOPPED_EARLY, tone: "bad" };
	if (failedUnseen(status) && !onScreen) return { words: FAILED_UNSEEN, tone: "bad" };
	// An answer from before it may still be new, but what came last is what the row says.
	if (mark === "answer-ready" && !endAfterWords(status) && taskUnanswered(status)) return { ...last, tone: "bad" };
	if (mark === "answer-ready") return { beside: ANSWER_READY_MARK, ...last };
	const unsent = draft.replace(/\s+/g, " ").trim().slice(0, 140);
	if (unsent) return { who: "Unsent", words: discreet(unsent) };
	return last;
}

/** What the room on screen waits for: this person's answer to one of its questions, or for them to give its browser back. */
export function openRoomWaits(items: readonly ChatItem[]): "input-needed" | "yours" | null {
	if (items.some((item) => item.kind === "approval" && item.done === undefined && !item.stopped && !item.unanswered && !item.closed && !item.waitingFor)) return "input-needed";
	return items.some((item) => item.kind === "tool" && waitsForBrowser(item)) ? "yours" : null;
}

/** When the person last wrote in the room on screen, as its chat knows it before any list. What a task sent or another person wrote is not theirs. */
export function lastWroteIn(roomId: PersistentAgentId, items: readonly ChatItem[]): { roomId: PersistentAgentId; at: number } | null {
	for (let at = items.length - 1; at >= 0; at -= 1) {
		const item = items[at]!;
		if (item.kind === "user" && !item.task && (!item.sender || item.sender.is === "you") && item.ts) return { roomId, at: item.ts };
	}
	return null;
}

/**
 * What was asked for at a time, by its name, where the newest answer set nothing up: the answer may say that the reminder
 * is set, and the chat shows the card instead (nothing-opened.ts). The name holds before Create is pressed and after.
 */
function leftUnset(items: readonly ChatItem[]): string | null {
	const at = items.map((item) => item.kind).lastIndexOf("user"), asked = items[at];
	return asked?.kind === "user" && asksForTask(asked) && answersUnset(items.slice(at + 1)) ? taskLeft(asked.text, new Date(asked.ts ?? Date.now())).name : null;
}

/**
 * The rooms with the newest words of the one on screen: the page has them before the list does, which is read again only
 * once the person leaves the room. `clearedHere`: the last message Clear screen put out of view on this page.
 */
export function withOpenRoomWords(statuses: PersistentAgentStatus[], openRoomId: PersistentAgentId | null | undefined, items: readonly ChatItem[], clearedHere: string | undefined): PersistentAgentStatus[] {
	const at = openRoomId ? statuses.findIndex((status) => status.id === openRoomId) : -1;
	if (at === -1 || items.length === 0) return statuses;
	const status = statuses[at]!;
	const clearedUpTo = clearedHere ?? status.clearedUpTo;
	const cleared = clearedUpTo === undefined ? -1 : items.findIndex((item) => item.id === clearedUpTo);
	const shown = cleared === -1 ? items : items.slice(cleared + 1), newest = newestMessageIn(shown);
	if (!newest && cleared === -1) return statuses;
	const sender = newest?.item.kind === "user" ? newest.item.sender : undefined;
	const lastMessage: PersistentAgentStatus["lastMessage"] = newest && {
		from: newest.from === "room" ? "room" : !newest.task && (!sender || sender.is === "you") ? "you" : "someone",
		// A scheduled task sent its own instructions, so its name stands where "You" would.
		...(newest.task ? { name: newest.task } : sender?.is === "named" ? { name: sender.name } : {}),
		words: (newest.from === "room" && leftUnset(shown)) || newest.words,
		// Whether its task was created only the list knows.
		...(newest.from === "room" && status.lastMessage?.words === newest.words ? { created: status.lastMessage.created, wants: status.lastMessage.wants } : {}),
		at: newest.ts ? new Date(newest.ts).toISOString() : status.lastMessage?.at ?? new Date().toISOString(),
	};
	return statuses.map((each) => (each === status ? { ...status, clearedUpTo, lastMessage } : each));
}

/** A room's name as every page shows it: one shared with this person says whose it is. */
export const whoseRoomLabel = (name: string, sharing: RoomSharing | undefined): string => (isSharedWithYou({ sharing }) ? said(sharedRoomLabel(name, sharing)) : name);

/** A room's name with nothing invisible in it, or its id. */
export const plainRoomName = (status: Pick<PersistentAgentStatus, "id" | "displayName">): string => shownRoomName(status.displayName) || status.id;
