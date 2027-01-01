import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { answerJob, useRoomJobs, type RoomJob } from "./room-jobs";

/*
 * A LONG JOB'S QUESTION AND THE MESSAGE BOX. There is one box, and what is written in it goes to the room, as always, also
 * while a job asks right above it: a job goes on with whatever it is given, so a message for the room would be lost in it.
 * The box takes an answer only once the person chose to give one in their own words. What the words are for stays with them
 * (BoxDraft.answers) wherever the person goes meanwhile. The line over the box says it, and one press changes it.
 */

/** The question the box's words answer. */
export interface BoxAnswer {
	roomId: string;
	jobId: string;
	/** Tells this question from the job's next one. */
	askedAt: number;
	/** The job's name. */
	name: string;
}

let standing: BoxAnswer | null = null;
/** The questions the person chose to answer in the box, for as long as this page lives. */
const chosen = new Set<string>();
/** Counts the presses that turned the box to a question: words that stand in it go along. */
let turns = 0;
let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version += 1; for (const listener of listeners) listener(); };
const watch = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

const keyOf = (question: Pick<BoxAnswer, "jobId" | "askedAt">): string => `${question.jobId} ${question.askedAt}`;
export const questionOf = (job: RoomJob): BoxAnswer | null => (job.question ? { roomId: job.roomId, jobId: job.id, askedAt: job.question.askedAt, name: job.name } : null);
const same = (a: BoxAnswer | null, b: BoxAnswer | null): boolean => (a && b ? keyOf(a) === keyOf(b) : a === b);

/** Said by the room's jobs: the question that stands over the box now, or null once none does. */
export function setStandingQuestion(question: BoxAnswer | null): void {
	if (same(standing, question)) return;
	standing = question;
	changed();
}

/** The person answers this question in their own words: the box takes them, with what stands in it. */
export function answerInBox(question: BoxAnswer): void {
	chosen.add(keyOf(question));
	setStandingQuestion(question);
	turns += 1;
	changed();
}

/** Where an empty box's next words go: to the room, unless the person chose to answer the question over it. */
const emptyBoxAnswers = (): BoxAnswer | null => (standing && chosen.has(keyOf(standing)) ? standing : null);

/** The question the person chose to answer in the box. */
export const useChosenQuestion = (): BoxAnswer | null => useSyncExternalStore(watch, emptyBoxAnswers);

/** What the box's words are for. `filled`: what the words the box is filled with (`fill`) were for. */
export function useBoxAnswer(hasText: boolean, fill: string | number | undefined, filled: { hasText: boolean; answers: BoxAnswer | null }) {
	useSyncExternalStore(watch, () => version);
	const [words, setWords] = useState<BoxAnswer | null>(filled.answers);
	const lastFill = useRef<string | number | undefined | null>(null);
	// A fill's words reach the box with the next draw, which must not take them for words begun here.
	const comes = useRef(false);
	useLayoutEffect(() => {
		if (lastFill.current !== fill) {
			lastFill.current = fill;
			comes.current = filled.hasText && !hasText;
			setWords(filled.hasText ? filled.answers : null);
			return;
		}
		if (hasText && comes.current) {
			comes.current = false;
			return;
		}
		comes.current = false;
		setWords(hasText ? emptyBoxAnswers() : null);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [fill, hasText]);
	const turned = useRef(turns);
	useLayoutEffect(() => {
		if (turned.current === turns) return;
		turned.current = turns;
		if (hasText) setWords(emptyBoxAnswers());
	});
	return {
		/** The question what is written here answers, or null for the room. */
		answers: hasText ? words : emptyBoxAnswers(),
		/** The question over the box, whichever way its words go. */
		standing,
		/** The words, if any, are the room's now, and what comes after them too. */
		toRoom: () => {
			const question = hasText ? words : standing;
			if (question) chosen.delete(keyOf(question));
			setWords(null);
			changed();
		},
		/** The question is gone: the words stay, for the room. */
		letGo: () => setWords(null),
	};
}

/** Whether the question is no longer asked, as far as the page knows: until it has read the jobs, it isn't gone. */
export function useQuestionGone(question: BoxAnswer | null): boolean {
	const jobs = useRoomJobs()?.jobs;
	return !!question && !!jobs && !jobs.some((job) => job.id === question.jobId && job.question?.askedAt === question.askedAt);
}

/** Over the box once the question its words were for is gone. */
export const QUESTION_GONE = "That question is no longer open. Your words now go to the room.";

/** Sends the words as the question's answer. A skill's "/name" is the room's. `failed` gives the words back. */
export function sendAnswer(question: BoxAnswer | null, roomId: string, words: string, failed: (error: Error) => void): boolean {
	if (!question || question.roomId !== roomId || !words.trim() || words.startsWith("/")) return false;
	void answerJob(question, words.trim()).catch(failed);
	return true;
}
