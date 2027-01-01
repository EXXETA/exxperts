/**
 * The jobs working now, and what ends one. Apart from the work itself (jobs.ts), so a room's own code can stop its jobs
 * without loading what runs them.
 */
import type { AgentSession } from "@exxeta/exxperts-runtime";
import type { AlsoAllowedSite } from "../room-box/also-allowed.js";
import type { CarriedWords } from "../carried-words.js";
import { noSearchedWords, type SearchedWords } from "../search-asks.js";
import type { ScheduledRunQuestions } from "../scheduled-run-questions.js";
import { NOT_SO } from "../said-done-items.js";
import type { RoomJobDoing } from "./job-view.js";
import type { JobMeter } from "./job-limit.js";
import type { JobRights } from "./job-rights.js";
import { PLAN_NOT_STARTED, PLAN_READY } from "./job-plan-words.js";
import { changeRoomJob, fileLeft, jobEnded, listRoomJobs, removeRoomJob, type RoomJob } from "./jobs-store.js";

export interface RunningJob {
	roomId: string;
	doing?: RoomJobDoing;
	/** Whether the room has lost some of the folder, file tools or Auto that this turn began with. */
	rightsChanged?(): boolean;
	session?: AgentSession;
	/** Its turn has been told what to do: from here on, what is added reaches it through its session. */
	told?: true;
	questions?: ScheduledRunQuestions;
	/** Sites the person was asked about in this turn: a later card doesn't name them again. */
	askedSites?: AlsoAllowedSite[];
	/** It has asked for its pages together, or was told to once: a page it finds later gets a question of its own. */
	askedForAll?: true;
	/** Whether it may open every public page it finds, once that was asked (job-pages.ts). `worksOn`: it goes on meanwhile. */
	mayOpen?: Promise<boolean>;
	worksOn?: boolean;
	/** What an address would tell its site while the job opens pages without asking (carried-words.ts); null where it opens unasked. Not there while each page asks. */
	tells?(address: string): CarriedWords | null | undefined;
	/** What it uses, held to its limit (job-limit.ts). */
	meter?: Pick<JobMeter, "reached">;
	/** All it has cost and worked, as counted last. */
	used?: { cost: number; worked: number };
	/** Its report is written and it is only asked how its steps stand (steps-at-end.ts). */
	settling?: true;
	/** The pages whose questions were answered, as their cards showed them. */
	askedPages?: string[];
	/** Its end can't be kept yet, and it does nothing but try that again: it takes no other's place. */
	waitsToEnd?: true;
	/** Ends the turn now; the reason says how the job then stands. */
	end(why: EndedBy): void;
	ended: Promise<void>;
}
/** A stop by the person has already been written to the job; the app closing leaves it working, for the next start; changed rights send it back to the queue. */
export type EndedBy = { by: "person" | "app" | "rights" };

export const running = new Map<string, RunningJob>();

/**
 * The sites a yes for this time opened for a job, until it is done: it may rest on a question for days and go on, and must
 * not ask for the same pages again then. Only in memory, so a restart asks again.
 */
const openSites = new Map<string, readonly AlsoAllowedSite[]>();
export const sitesOpenFor = (jobId: string): readonly AlsoAllowedSite[] => openSites.get(jobId) ?? [];
export const openForJob = (jobId: string, sites: readonly AlsoAllowedSite[]): void => void openSites.set(jobId, [...sitesOpenFor(jobId), ...sites.map(({ host, port }) => ({ host, port }))]);
/** The jobs that may open every public page (job-pages.ts), as long as the sites above. */
const openPages = new Set<string>();
export const opensPages = (jobId: string): boolean => openPages.has(jobId);
export const openPagesFor = (jobId: string, open = true): void => void (open ? openPages.add(jobId) : openPages.delete(jobId));
/** The words of the person's own that a job may or may not search for (search-asks.ts), as long too. */
const wordsAnswered = new Map<string, SearchedWords>();
export function searchedWordsFor(jobId: string): SearchedWords {
	const words = wordsAnswered.get(jobId) ?? noSearchedWords();
	wordsAnswered.set(jobId, words);
	return words;
}
/** What the room allowed in the turn those answers were given in, as one string. */
const answeredWith = new Map<string, string>();
/** A yes was given to what the job could read then, so one that starts its next turn with other rights, also with more of them, asks again. */
export function answersHoldWith(jobId: string, rights: JobRights): void {
	const now = JSON.stringify(rights), before = answeredWith.get(jobId);
	if (before !== undefined && before !== now) closeForJob(jobId);
	answeredWith.set(jobId, now);
}
export const closeForJob = (jobId: string): void => {
	answeredWith.delete(jobId);
	wordsAnswered.delete(jobId);
	openSites.delete(jobId);
	openPages.delete(jobId);
};

export const roomJobRunning = (jobId: string): Pick<RunningJob, "doing"> | undefined => running.get(jobId);
export const roomJobsRunningIn = (roomId: string): number => [...running.values()].filter((run) => run.roomId === roomId).length;
/** How many jobs work now, in a room or in all. One whose card waits for the person works on nothing, so it keeps no other from its turn. */
export const roomJobsAtWork = (roomId?: string): number => [...running.values()].filter((run) => (roomId === undefined || run.roomId === roomId) && !run.waitsToEnd && (!run.questions?.waiting() || run.worksOn)).length;

/** Whether one of the room's jobs waits for the person: its own question, or a card about one step. */
export function roomJobWaits(roomId: string): boolean {
	return [...running.values()].some((run) => run.roomId === roomId && run.questions?.waiting()) || listRoomJobs(roomId).some((job) => job.state === "needs_you");
}

/** What the room's waiting job asks: its own question, or its open card's. */
export function roomJobAsks(roomId: string): string | undefined {
	for (const run of running.values()) if (run.roomId === roomId && run.questions?.waiting()) return run.questions.asks();
	const waits = listRoomJobs(roomId).find((job) => job.state === "needs_you");
	return waits?.question?.text ?? (waits?.plan && !waits.plan.startedAt ? `${PLAN_READY}: ${waits.name}` : undefined);
}

/** What a list says of a room's long jobs: that one is at work, else how the newest that ended since the person last looked in went. */
export interface RoomJobNews {
	is: "works" | "done" | "failed";
	name: string;
	/** When it ended. */
	at?: number;
}

export function roomJobNews(roomId: string): RoomJobNews | undefined {
	const jobs = listRoomJobs(roomId);
	const works = jobs.find((job) => job.state === "working" || job.state === "queued");
	if (works) return { is: "works", name: works.name };
	const over = jobs.filter((job) => (job.state === "done" || job.state === "failed") && job.seenAt === undefined && job.roomOpenedAt === undefined).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))[0];
	return over && { is: over.state === "done" ? "done" : "failed", name: over.name, ...(over.endedAt ? { at: over.endedAt } : {}) };
}

/** What the room's newest job came to, read or not: the chat's own last words may still promise it. `words`: what became of a step that waited for a yes, or that the file it was asked for is still to be made. */
export interface RoomJobEnd {
	is: "done" | "failed" | "no" | "stopped";
	name: string;
	words?: string;
	at: number;
}

export function roomJobEnd(roomId: string): RoomJobEnd | undefined {
	// One the person stopped is said too: else the last word there is still that it was started.
	const over = listRoomJobs(roomId).filter((job) => job.endedAt !== undefined).sort((a, b) => b.endedAt! - a.endedAt!)[0];
	if (!over) return undefined;
	const left = fileLeft(over);
	const words = over.notDone && over.state === "done" ? `${NOT_SO[over.notDone]}: ${over.name}` : !left && over.noFile && over.state === "done" ? `File not made yet: ${over.name}` : left ? `${left} file not made yet: ${over.name}` : over.plan && !over.plan.startedAt ? `${PLAN_NOT_STARTED}: ${over.name}` : over.held && over.state === "done" ? over.result?.split("\n")[0]!.trim().slice(0, 160) : undefined;
	return { is: over.state === "done" ? "done" : over.state === "failed" ? "failed" : over.held ? "no" : "stopped", name: over.name, ...(words ? { words } : {}), at: over.endedAt! };
}

/** The person opened the room: its row calls them for none of the jobs that had ended. Their reports stay unread until they were on screen. */
export function roomOpenedAfterJobs(roomId: string): void {
	for (const job of listRoomJobs(roomId)) if (jobEnded(job) && job.seenAt === undefined && job.roomOpenedAt === undefined) changeRoomJob(roomId, job.id, (now) => (jobEnded(now) ? { ...now, roomOpenedAt: Date.now() } : null));
}

export function stopRoomJob(roomId: string, jobId: string): RoomJob | null {
	const cards = running.get(jobId)?.questions?.asking() ?? [];
	const job = changeRoomJob(roomId, jobId, (now) => (jobEnded(now) || (now.held && now.state === "working") ? null : { ...now, state: "stopped", unanswered: [...cards, ...(now.question && !now.held ? [now.question.text] : [])].join("\n") || undefined, question: undefined, endedAt: Date.now(), seenAt: Date.now() }));
	if (!job) return job;
	closeForJob(jobId);
	running.get(jobId)?.end({ by: "person" });
	return job;
}

/**
 * Deletes a job. Its files go first and at once, so what asked for this can say it is done, and a job that was working is
 * ended after: its record and its conversation are written only where their folder still is (jobs-store.ts, jobs.ts).
 */
export function deleteRoomJob(roomId: string, jobId: string): void {
	removeRoomJob(roomId, jobId);
	closeForJob(jobId);
	running.get(jobId)?.end({ by: "person" });
}

/** A forgotten chat takes its jobs with it. */
export function forgetRoomJobsOf(roomId: string, conversationId: string): void {
	for (const job of listRoomJobs(roomId)) if (job.conversationId === conversationId) deleteRoomJob(roomId, job.id);
}

/** Ends the turn of a job whose rights changed, so it goes on with the new ones. True when it did: an answer to its card then counts for nothing. */
export function endIfRightsChanged(jobId: string): boolean {
	const run = running.get(jobId);
	if (!run?.rightsChanged?.()) return false;
	// A yes was given to what the job could read then.
	closeForJob(jobId);
	run.end({ by: "rights" });
	return true;
}

/** An archived room's jobs rest where they are, and go on when it is back. */
export function restRoomJobs(roomId: string): void {
	for (const run of running.values()) if (run.roomId === roomId) run.end({ by: "app" });
}
