// Two things a room says once about a task that comes back, and never does by itself: nobody opened its last reports, so
// it could come less often or stop; or every day it was about has passed. The task goes on as it is until the person
// presses. Both are found by code, no AI is asked, and a report can't bring one up. A shared server has none.

import { type BackgroundRunRecord, scheduledRunsBetween } from "./background-runs.js";
import { getPersistentAgentUnseenLandedAnswer, listPersistentAgents } from "./persistent-agents.js";
import { overSince } from "./scheduled-task-over.js";
import { readScheduledPromptBackgroundRunAnswer } from "./scheduled-prompt-background-artifacts.js";
import { type Answered, readReportOffers, type TaskOffers, writeReportOffers } from "./scheduled-report-offers-store.js";
import type { OfferedTiming, ReportOffer, ReportOfferAnswer } from "./scheduled-report-offers-view.js";
import { shownRoomName } from "./room-name.js";
import { isSharedServer } from "./server-hooks.js";
import { listPersistentRoomScheduleJobs, parseSimpleCron, type PersistentRoomScheduleJob, updatePersistentRoomScheduleJob } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { noteWords } from "./open-items.js";
import { sha256Hex } from "./sha256-text.js";

const DAY_MS = 86_400_000;
/** Reports unopened before a room speaks up: fewer where they come once or twice a week. */
const UNOPENED = 5, UNOPENED_RARE = 3;
/** So long it takes at least, or a task that runs every hour would be offered away over one afternoon out. An hour's play for a report that took long. */
const UNOPENED_FOR_MS = 3 * DAY_MS - 60 * 60_000;
/** An offer nobody answered goes by itself. */
const STANDS_MS = 14 * DAY_MS;
const MORNING = "0 0 8 * * *", MONDAY_MORNING = "0 0 8 * * 1";
const UNIT_MS: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: DAY_MS };

type Coming = PersistentRoomScheduleJob & { type: "interval" | "cron" };
const comesBack = (job: PersistentRoomScheduleJob): job is Coming => job.type !== "once";
const intervalOf = (job: PersistentRoomScheduleJob): number => { const [, every, unit] = /^(\d+)([smhd])$/.exec(job.schedule.trim()) ?? []; return Number(every) * (UNIT_MS[unit ?? ""] ?? Number.NaN); };

/** How often it comes, as far as the offer needs to know. */
function pace(job: Coming): "often" | "daily" | "rare" {
	if (job.type === "interval") { const every = intervalOf(job); return every < DAY_MS ? "often" : every < 3 * DAY_MS ? "daily" : "rare"; }
	const days = parseSimpleCron(job.schedule);
	// A pattern of its own, such as three times a day.
	if (!days) return "often";
	if (days.month) return "rare";
	return days.days !== null && days.days.size <= 2 ? "rare" : "daily";
}

/** Its slower time: what comes many times a day once in the morning, what comes most days once a week. Nothing for one that is rare already. */
function slower(job: Coming): OfferedTiming | undefined {
	const how = pace(job);
	if (how === "rare") return undefined;
	const zone = job.type === "cron" && job.timeZone ? { timeZone: job.timeZone } : {};
	if (how === "often") return { type: "cron", schedule: MORNING, ...zone };
	const at = job.type === "cron" ? parseSimpleCron(job.schedule) : null;
	return { type: "cron", schedule: at ? `0 ${at.minute} ${at.hour} * * ${at.days && !at.days.has(1) ? [...at.days].sort((a, b) => a - b)[0] : 1}` : MONDAY_MORNING, ...zone };
}

/** As a run's report lands in the room: notes the offer once enough of them lie unopened. It never fails the run. */
export function noticeUnopenedReports(roomId: string, job: PersistentRoomScheduleJob, runId: string, now = new Date()): void {
	if (isSharedServer() || !comesBack(job)) return;
	try {
		const offers = readReportOffers(roomId);
		// Opening the room takes the mark away: what it counts from is the first report since then.
		const since = getPersistentAgentUnseenLandedAnswer(roomId)?.firstUnopenedAt;
		if (offers[job.id]?.unread || since === undefined) return;
		const endedAt = (run: BackgroundRunRecord) => Date.parse(run.finishedAt ?? run.updatedAt), told = (run: BackgroundRunRecord) => readScheduledPromptBackgroundRunAnswer(run)?.nothingNew === false;
		const runs = scheduledRunsBetween(since - DAY_MS, now.getTime() + 1).filter((run) => run.runId !== runId && run.scope.kind === "persistent-room" && run.scope.roomId === roomId && run.source.schedulerJobId === job.id && run.status === "succeeded" && endedAt(run) >= since);
		// A task may come every few minutes: the others' reports are read only once the oldest has lain long enough.
		const oldest = runs.findIndex(told), first = oldest < 0 ? now.getTime() : endedAt(runs[oldest]!);
		if (now.getTime() - first < UNOPENED_FOR_MS) return;
		const count = runs.slice(oldest).filter(told).length + 1;
		if (count < (pace(job) === "rare" ? UNOPENED_RARE : UNOPENED)) return;
		writeReportOffers(roomId, { ...offers, [job.id]: { ...offers[job.id], unread: { at: now.toISOString(), count } } }, listPersistentRoomScheduleJobs(roomId).map(({ id }) => id));
	} catch (error) {
		console.warn(`[scheduled] a task's unopened reports could not be counted: ${error instanceof Error ? error.name : "Error"}`);
	}
}

const wordsOf = (job: PersistentRoomScheduleJob): string => sha256Hex(noteWords(`${job.name}\n${job.prompt}`)).slice(0, 24);

/** What stands for this task now. That it is over says more than that nobody read it. */
function offerOf(roomId: string, room: string, job: PersistentRoomScheduleJob, kept: TaskOffers | undefined, now: Date): ReportOffer | undefined {
	if (!job.enabled || !comesBack(job)) return undefined;
	const about = { roomId, room, jobId: job.id, name: job.name, updatedAt: job.updatedAt };
	const day = kept?.over?.was === wordsOf(job) ? undefined : overSince(job, now);
	if (day) return { ...about, why: "over", day };
	const unread = kept?.unread;
	if (!unread || unread.answered || now.getTime() - Date.parse(unread.at) > STANDS_MS) return undefined;
	const less = slower(job);
	return { ...about, why: "unread", count: unread.count, ...(less ? { less } : {}) };
}

export function reportOffers(sees: (roomId: string) => boolean, only?: string, now = new Date()): ReportOffer[] {
	if (isSharedServer()) return [];
	return listPersistentAgents("every room").flatMap(({ id, displayName }) => {
		if ((only !== undefined && id !== only) || !sees(id)) return [];
		try {
			const jobs = listPersistentRoomScheduleJobs(id);
			if (!jobs.some((job) => job.enabled && comesBack(job))) return [];
			const kept = readReportOffers(id);
			return jobs.flatMap((job) => offerOf(id, shownRoomName(displayName) || id, job, kept[job.id], now) ?? []);
		} catch {
			// Scheduled itself says that a room's tasks can't be read.
			return [];
		}
	});
}

const timingOf = (job: Coming): OfferedTiming => ({ type: job.type, schedule: job.schedule, ...(job.timeZone ? { timeZone: job.timeZone } : {}) });

/** The person's answer, which changes the task where it says so. False when the task or the offer is no longer as they saw it. */
export function answerReportOffer(roomId: string, jobId: string, said: ReportOfferAnswer, updatedAt: string, now = new Date()): boolean {
	if (isSharedServer()) return false;
	const jobs = listPersistentRoomScheduleJobs(roomId), job = jobs.find(({ id }) => id === jobId), kept = readReportOffers(roomId);
	const offer = job && offerOf(roomId, "", job, kept[jobId], now);
	if (!job || !comesBack(job) || !offer || job.updatedAt !== updatedAt || (said === "less" && !offer.less)) return false;
	const changed = said === "keep" ? undefined : updatePersistentRoomScheduleJob(roomId, { jobId }, { ...(said === "less" ? offer.less : { enabled: false }), unchangedSince: updatedAt });
	const answered: Answered = { said, ...(changed ? { before: timingOf(job), after: changed.updatedAt } : {}) };
	const was = kept[jobId];
	writeReportOffers(roomId, { ...kept, [jobId]: { ...was, ...(offer.why === "over" ? { over: { was: wordsOf(job), answered } } : { unread: { ...was!.unread!, answered } }) } }, jobs.map(({ id }) => id));
	return true;
}

/** Takes the last answer back, and puts the task's time back as it was. False once the task was changed since. */
export function undoReportOffer(roomId: string, jobId: string): boolean {
	if (isSharedServer()) return false;
	const jobs = listPersistentRoomScheduleJobs(roomId), job = jobs.find(({ id }) => id === jobId), kept = readReportOffers(roomId), was = kept[jobId];
	const why = job && was?.over?.was === wordsOf(job) ? "over" : was?.unread?.answered ? "unread" : undefined;
	const answered = why === "over" ? was!.over!.answered : was?.unread?.answered;
	if (!job || !answered) return false;
	if (answered.before) {
		if (job.updatedAt !== answered.after) return false;
		updatePersistentRoomScheduleJob(roomId, { jobId }, answered.said === "stop" ? { enabled: true, unchangedSince: job.updatedAt } : { ...answered.before, unchangedSince: job.updatedAt });
	}
	const { over, unread } = was!;
	writeReportOffers(roomId, { ...kept, [jobId]: why === "over" ? { ...(unread ? { unread } : {}) } : { ...(over ? { over } : {}), unread: { at: unread!.at, count: unread!.count } } }, jobs.map(({ id }) => id));
	return true;
}
