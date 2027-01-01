/**
 * The reminders that came due and what the person did with each. A reminder is theirs to tick off: it stands on All rooms from
 * its time on, whether its room has answered or couldn't, until they press Done or give it a later time.
 */
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { computePersistentRoomScheduleDueOccurrence, listPersistentRoomScheduleJobs, type PersistentRoomScheduleJob, updatePersistentRoomScheduleJob } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { listBackgroundRunsWithNewestPerSchedule } from "./background-runs.js";
import { clearPersistentAgentUnseenLandedAnswer, getPersistentAgentUnseenLandedAnswer } from "./persistent-agents.js";
import { remindsOf } from "./room-jobs/reminder-words.js";
import { savedTextOrThrow } from "./saved-text.js";
import { isSharedServer } from "./server-hooks.js";

/** `saidAt`: when its room had said it in the chat, once it has. */
export interface DueReminder { dueAt: string; saidAt?: string; done?: true }
type RunOfTask = { status?: string; createdAt?: string; finishedAt?: string; source: { schedulerJobId?: string; dueAt?: string; trigger?: string } };

/** `from`: reminders that came due before are over, or an update would bring back every one that ever ran. `done`: the last time of each that was ticked off. */
interface Kept { from: string; done: Record<string, string> }

const FILE = () => productAppStatePath("reminders.json");
const DAY_MS = 86_400_000;
/** Ticks kept, the newest: one for each reminder, not for each time. */
const TICKS_MAX = 1_000;

/** Throws where it can't be read just now: a tick must not save it without the others. */
function readToChange(): Kept {
	const text = savedTextOrThrow(FILE());
	if (text !== null) try {
		const kept = JSON.parse(text) as Partial<Kept>;
		if (typeof kept.from === "string" && kept.done && typeof kept.done === "object") return { from: kept.from, done: kept.done };
	} catch {
		// Damaged: what comes due from now on is told, and nothing old comes back. Written down at once: with a new beginning at every look nothing would ever be due again.
		return write({ from: new Date().toISOString(), done: {} });
	}
	return write({ from: new Date(Date.now() - DAY_MS).toISOString(), done: {} });
}
/** For who only looks: as long as it can't be read, nothing is due. */
const read = (): Kept => {
	try {
		return readToChange();
	} catch {
		return { from: new Date().toISOString(), done: {} };
	}
};

function write(kept: Kept): Kept {
	ensureProductAppStateRoot();
	writeFileAtomic(FILE(), `${JSON.stringify({ from: kept.from, done: Object.fromEntries(Object.entries(kept.done).slice(-TICKS_MAX)) }, null, "\t")}\n`, { mode: 0o600 });
	return kept;
}

/** A room's reminders that are due or were ticked off, by their task's id. `runs`: each task's newest, where they are at hand. */
export function dueReminders(jobs: readonly PersistentRoomScheduleJob[], runs: readonly RunOfTask[] = []): Record<string, DueReminder> {
	// A shared server's rooms are several people's, and whose a tick is isn't known there.
	const reminders = isSharedServer() ? [] : jobs.filter((job) => remindsOf(job.prompt) !== null);
	if (reminders.length === 0) return {};
	const { from, done } = read();
	return Object.fromEntries(reminders.flatMap((job) => {
		const run = runs.find((each) => each.source.schedulerJobId === job.id), dueAt = lastDue(job, run, from);
		if (!dueAt || dueAt < from) return [];
		const said = run?.status === "succeeded" && run.finishedAt && run.finishedAt >= dueAt ? { saidAt: run.finishedAt } : {};
		return [[job.id, { dueAt, ...said, ...((done[job.id] ?? "") >= dueAt ? { done: true as const } : {}) }]];
	}));
}

/** The same where no runs are at hand. */
export function dueRemindersNow(roomId: string, jobs: readonly PersistentRoomScheduleJob[]): Record<string, DueReminder> {
	const reminders = jobs.filter((job) => remindsOf(job.prompt) !== null);
	if (isSharedServer() || reminders.length === 0) return {};
	const runs = listBackgroundRunsWithNewestPerSchedule({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, limit: 1 }).newestPerSchedule;
	return dueReminders(reminders, runs);
}

/** Longer than any wait between two times of one that repeats: from one 31st to the next. */
const LOOKED_BACK_MS = 70 * DAY_MS;

/**
 * The last time one that repeats came round, however long ago: whether anything ran then doesn't matter. Its task runs late by
 * a day or a week at most, so this looks from earlier and earlier days, half a day at a time: the day the clocks go forward has 23 hours,
 * and a step of 24 from the first minutes after midnight would pass it by. Before `since` it is over.
 */
function cameRound(job: PersistentRoomScheduleJob, since: number): string | undefined {
	const now = Date.now();
	for (let at = now; at > Math.max(since, now - LOOKED_BACK_MS); at -= DAY_MS / 2) {
		const then = computePersistentRoomScheduleDueOccurrence(job, { now: new Date(at) });
		if (then.due) return then.dueAt;
		if (job.type !== "cron" || then.reason !== "not_due") return undefined;
	}
	return undefined;
}

/** The latest time a reminder came due; undefined before its first. */
function lastDue(job: PersistentRoomScheduleJob, run: RunOfTask | undefined, from: string): string | undefined {
	if (job.type === "once") {
		// Switched off by the person it doesn't come; by its time going past while the room was away, it did.
		if (!job.enabled && job.lastStatus !== "missed") return undefined;
		const at = Date.parse(job.nextRunAt ?? job.schedule);
		return at <= Date.now() ? new Date(at).toISOString() : undefined;
	}
	if (!job.enabled) return undefined;
	const came = cameRound(job, Math.max(Date.parse(from), Date.parse(job.createdAt))), ran = run?.source.trigger === "manual" ? undefined : run?.source.dueAt;
	// A time from before it was made, changed or switched on again is over.
	return [came, ran].filter((at): at is string => at !== undefined && at >= job.createdAt).sort().at(-1);
}

/** The reminder each room said last, for the notification: an open window of the room may take its mark away before the app's own has read it. From memory alone, and only for so long as every window needs to read it. */
const saidLast = new Map<string, { turnId: string; id: string; name: string; at: number }>();
const SAID_JUST_NOW_MS = 2 * 60_000;
export const reminderSaid = (roomId: string, said: { turnId: string; id: string; name: string }): void => { saidLast.set(roomId, { ...said, at: Date.now() }); };
export function reminderSaidJustNow(roomId: string): { reminded?: { turnId: string; id: string; name: string } } {
	const { at, ...reminded } = saidLast.get(roomId) ?? { at: 0, turnId: "", id: "", name: "" };
	return Date.now() - at < SAID_JUST_NOW_MS ? { reminded } : {};
}

/** Whether this reminder was ticked off for that time, or a later one. */
export const isTickedOff = (jobId: string, dueAt: string | undefined): boolean => dueAt !== undefined && (read().done[jobId] ?? "") >= dueAt;

/** Ticks one off for the time it came due, or takes back the tick, or the later time it was given since. False where the room has no such reminder. */
export function tickReminder(roomId: string, jobId: string, dueAt: string, done: boolean): boolean {
	const job = reminderOf(roomId, jobId);
	if (!job) return false;
	const { from, done: { [jobId]: was = "", ...others } } = readToChange();
	// Never for a time still to come, which nobody was reminded of yet.
	const now = new Date().toISOString(), at = dueAt < now ? dueAt : now;
	// Another device ticked a later time off since: what a page left open says of this one changes nothing there.
	if (was <= at) write({ from, done: done ? { ...others, [jobId]: at } : others });
	if (done) answerSeen(roomId, jobId);
	// Put off, it is due again since its old time. A past time is taken only as of before it; what ran for it doesn't run a second time.
	else if (job.type === "once" && (job.nextRunAt ?? "") > now) updatePersistentRoomScheduleJob(roomId, { jobId }, { type: "once", schedule: at, now: new Date(Date.parse(at) - 1_000) });
	return true;
}

/** Has a one-time reminder come again later. False where the room has no such reminder. */
export function putOffReminder(roomId: string, jobId: string, until: string): boolean {
	const job = reminderOf(roomId, jobId);
	if (job?.type !== "once") return false;
	updatePersistentRoomScheduleJob(roomId, { jobId }, { type: "once", schedule: until, switchOnIfMissed: true });
	answerSeen(roomId, jobId);
	return true;
}

const reminderOf = (roomId: string, jobId: string): PersistentRoomScheduleJob | undefined => listPersistentRoomScheduleJobs(roomId).find((job) => job.id === jobId && remindsOf(job.prompt) !== null);

/** What the room said of it needs no more looking at: the person has dealt with the reminder itself. */
function answerSeen(roomId: string, jobId: string): void {
	if (getPersistentAgentUnseenLandedAnswer(roomId)?.reminder?.id === jobId) clearPersistentAgentUnseenLandedAnswer(roomId);
}
