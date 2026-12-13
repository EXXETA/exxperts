// A room's scheduled tasks as a person reads them: when one runs, when next, and what came of it last. The Scheduled
// page, the task's window and the room's settings all say it from here.
import { shownRoomName } from "../../../web-server/src/room-name";
import { RUN_QUESTION_DECLINED } from "../../../web-server/src/scheduled-run-question-declined";
import { sharedRoomLabel } from "../../../web-server/src/shared-room-label";
import { fmtMemoryDay } from "../memory-surface-copy";
import { detectSimpleDailyCronSchedule, detectWeeklyCronSchedule, generateDailyCronSchedule, generateWeeklyCronSchedule, patternWords, scheduleCanRun } from "../persistent-room-schedule-presets";
import { knownRemoteClientContext } from "../remote-client-context";
import { formatFriendlyRunReason, runShownStatus } from "../scheduled-run-reason";
import type { PersistentRoomScheduleJob, PersistentRoomScheduleType, ScheduledRoom, ScheduledRun } from "../types";

/* WHEN: what the window's small controls hold, and what the server stores for it. */

export type Repeat = "day" | "weekday" | "week" | "hour" | "custom" | "once";
export type Unit = "minutes" | "hours" | "days";
/** `repeat` is null for a saved time no control here can show; left alone, it is saved as it is. */
export type When = { repeat: Repeat | null; time: string; days: number[]; every: string; unit: Unit; date: string };
export type Timing = { type: PersistentRoomScheduleType; schedule: string };

const UNIT_MINUTES: Record<Unit, number> = { minutes: 1, hours: 60, days: 1440 };
const WEEKDAYS = [1, 2, 3, 4, 5];
/** Monday first; the numbers are the server's, Sunday 0. */
export const WEEK = [[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]] as const;

/** Said when a moved task's old copy may still be there, its new one switched off; its smoke reads it from here. */
export const TASK_IN_BOTH_ROOMS_LINE = "This task may now be in both rooms. In its new room it's switched off.";
/** Said as TASK_IN_BOTH_ROOMS_LINE is, when the copy in its new room was switched on elsewhere. */
export const TASK_IN_BOTH_ROOMS_ON_LINE = "This task may now be in both rooms, and in its new room it's switched on. Check their switches in the list.";
/** Said when a task was changed elsewhere while its window was open, so the window's move was undone. */
export const TASK_CHANGED_MEANWHILE_LINE = "This task was changed somewhere else while this window was open. Close it and open it again.";
/** Said when a save got no answer: it may have been made all the same, in the room the window keeps, where trying again finds it. */
export const TASK_MAYBE_NOT_SAVED_LINE = "This task may not have been saved. Try again, or close and check the room's tasks.";
/** A task's Learning switch: what it lets the room do with the task's runs (memory-learn.ts reads only a run's answer). Its name in every state. */
export const TASK_LEARNING_LABEL = "Learn from this task's answers";
/** Beside the switch in place of TASK_LEARNING_LABEL while the room's own Learning is off: no task there is learned from, so the switch shows off and can't be moved. */
export const TASK_LEARNING_ROOM_OFF_LABEL = "Learning is off in this room: turn it on in its chat";
/** Said a day after a save that got no answer, when trying again is no longer offered. */
export const TASK_TOO_LATE_TO_RETRY_LINE = "This task may not have been saved. Close this window and check the room's tasks.";
/** Said when a save sent again finds its task was made, then moved or deleted elsewhere: it makes no other. */
export const TASK_CREATED_THEN_GONE_LINE = "This task was already created, and has since been moved or deleted.";
export const TASK_STILL_HERE_COPY_GONE_LINE = "Your task is still in this room. Its copy in the other room was moved or deleted.";
/** Said when a moved task left its first room, but its new copy may not have been switched on. */
export const TASK_MOVED_MAYBE_OFF_LINE = "This task moved, but it may be switched off. Check its switch in the list.";

const two = (n: number) => String(n).padStart(2, "0");
export const dateValue = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
export const timeValue = (at: Date) => `${two(at.getHours())}:${two(at.getMinutes())}`;

/** The next day this time comes: today if it is still ahead, else tomorrow. */
export function nextDate(time: string): string {
	const at = new Date(`${dateValue(new Date())}T${time}`);
	if (!(at.getTime() > Date.now())) at.setDate(at.getDate() + 1);
	return Number.isNaN(at.getTime()) ? dateValue(new Date()) : dateValue(at);
}

export const newWhen = (now: Partial<When> = {}): When => ({ repeat: "day", time: "09:00", days: [new Date().getDay()], every: "2", unit: "hours", date: nextDate(now.time ?? "09:00"), ...now });

/** An interval as the server keeps it ("90m"), in the largest unit that shows it whole. */
function readInterval(schedule: string): { every: number; unit: Unit } | null {
	const match = /^(\d+)([smhd])$/.exec(schedule.trim());
	if (!match) return null;
	const minutes = Number(match[1]) * { s: 1 / 60, m: 1, h: 60, d: 1440 }[match[2] as "s" | "m" | "h" | "d"];
	if (!Number.isInteger(minutes) || minutes < 1) return null;
	const unit: Unit = minutes % 1440 === 0 ? "days" : minutes % 60 === 0 ? "hours" : "minutes";
	return { every: minutes / UNIT_MINUTES[unit], unit };
}

export function whenOf(job: Timing): When {
	const daily = detectSimpleDailyCronSchedule(job.type, job.schedule);
	if (daily) return newWhen({ repeat: "day", time: daily });
	const weekly = detectWeeklyCronSchedule(job.type, job.schedule);
	if (weekly) return newWhen({ repeat: weekly.days.length === 7 ? "day" : weekly.days.join() === WEEKDAYS.join() ? "weekday" : "week", time: weekly.time, days: weekly.days });
	const interval = job.type === "interval" ? readInterval(job.schedule) : null;
	if (interval) return newWhen({ repeat: interval.every === 1 && interval.unit === "hours" ? "hour" : "custom", every: String(interval.every), unit: interval.unit });
	const at = job.type === "once" ? new Date(job.schedule) : null;
	if (at && !Number.isNaN(at.getTime())) return newWhen({ repeat: "once", time: timeValue(at), date: dateValue(at) });
	return newWhen({ repeat: null });
}

/** What the server stores for these controls, or what is missing. */
export function timingOf(when: When): Timing | { problem: string } {
	const timed = when.repeat !== "hour" && when.repeat !== "custom" && when.repeat !== null;
	if (timed && !when.time) return { problem: "Choose a time." };
	switch (when.repeat) {
		case "day": return { type: "cron", schedule: generateDailyCronSchedule(when.time)! };
		case "weekday": return { type: "cron", schedule: generateWeeklyCronSchedule(WEEKDAYS, when.time)! };
		case "week": return when.days.length ? { type: "cron", schedule: generateWeeklyCronSchedule(when.days, when.time)! } : { problem: "Choose at least one day." };
		case "hour": return { type: "interval", schedule: "1h" };
		case "custom": {
			const every = Number(when.every);
			if (!Number.isInteger(every) || every < 1) return { problem: "Choose how often, as a whole number." };
			if (every * UNIT_MINUTES[when.unit] > 366 * 1440) return { problem: "Choose a year or less." };
			return { type: "interval", schedule: `${every}${when.unit[0]}` };
		}
		case "once": {
			const at = new Date(`${when.date}T${when.time}`);
			if (Number.isNaN(at.getTime())) return { problem: "Choose a day." };
			return at.getTime() > Date.now() ? { type: "once", schedule: at.toISOString() } : { problem: "That time has already passed. Choose a later one." };
		}
		default: return { problem: "Choose when it should run." };
	}
}

const DAY = 86_400_000;
export const daysAhead = (ts: number) => Math.round((new Date(new Date(ts).toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / DAY);
export const weekdayName = (at: Date) => WEEK.find(([day]) => day === at.getDay())![1];

/** "Today at 23:50", "Monday at 08:30", "9 Jan at 18:00". */
export function momentWords(ts: number): string {
	const at = new Date(ts), days = daysAhead(ts);
	return `${days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday" : days > 1 && days < 7 ? weekdayName(at) : fmtMemoryDay(ts)} at ${timeValue(at)}`;
}

/** "Every day at 09:00", "Every 2 hours", "Tomorrow at 18:30". */
export function whenWords(timing: Timing): string {
	if (timing.type === "interval") {
		const interval = readInterval(timing.schedule);
		if (interval) return interval.every === 1 ? `Every ${interval.unit.slice(0, -1)}` : `Every ${interval.every} ${interval.unit}`;
	}
	if (timing.type === "once") {
		const at = new Date(timing.schedule).getTime();
		if (!Number.isNaN(at)) return momentWords(at);
	}
	return patternWords(timing);
}

/* THE TASKS */

export type RoomTasks = { status: ScheduledRoom; jobs: PersistentRoomScheduleJob[]; /** Each task's newest run. */ runs: readonly ScheduledRun[]; timeZone?: string; unread?: boolean };
export type Task = { room: RoomTasks; job: PersistentRoomScheduleJob; run: ScheduledRun | null };
type Said = { text: string; tone?: "now" | "ask" | "bad" };

export const nameOf = (status: ScheduledRoom) => sharedRoomLabel(shownRoomName(status.displayName) || status.id, status.sharing);

/** A one-time task whose time went by while nothing could run it, until it is given a new time (which switches it on). */
const missedIt = (job: PersistentRoomScheduleJob) => job.lastStatus === "missed" && !job.enabled;

/** A one-time task that has run, or that missed its time. */
export const isOver = ({ job, run }: Task) => job.type === "once" && (missedIt(job) || (run !== null && ["succeeded", "failed", "cancelled"].includes(run.status)));

/** Its runs from now until then. Daily and weekly times are read in the server's zone. */
export function runsUntil({ job, room }: Task, until: number): number[] {
	const now = Date.now(), runs: number[] = [];
	if (job.type !== "cron") {
		const first = job.nextRunAt ? new Date(job.nextRunAt).getTime() : Number.NaN, every = job.type === "interval" ? readInterval(job.schedule) : null;
		// More often than hourly shows as once in every hour.
		const step = every ? Math.max(60, every.every * UNIT_MINUTES[every.unit]) * 60_000 : Number.POSITIVE_INFINITY;
		for (let at = first; at <= until; at += step) if (at > now) runs.push(at);
		return runs;
	}
	const when = whenOf(job);
	if (when.repeat === null) return runs;
	const days = when.repeat === "day" ? null : when.repeat === "weekday" ? WEEKDAYS : when.days;
	const there = new Date(new Date().toLocaleString("en-US", room.timeZone ? { timeZone: room.timeZone } : {}));
	const [hour, minute] = when.time.split(":").map(Number);
	for (let day = 0; ; day += 1) {
		// The hour is set on each day: a day the clock skipped it (the spring change) shows the hour after, and that day alone.
		const at = new Date(there);
		at.setDate(there.getDate() + day);
		at.setHours(hour, minute, 0, 0);
		const run = Math.round((now + at.getTime() - there.getTime()) / 60_000) * 60_000;
		if (run > until) return runs;
		if (run > now && (!days || days.includes(at.getDay()))) runs.push(run);
	}
}

export const isRunning = ({ run }: Task) => run !== null && ["queued", "running"].includes(run.status);

/** When it runs next, for the order of the cards. */
export function nextAt(task: Task): number {
	if (isRunning(task)) return 0;
	return task.job.nextRunAt ? new Date(task.job.nextRunAt).getTime() : runsUntil(task, Date.now() + 8 * DAY)[0] ?? Number.MAX_SAFE_INTEGER;
}

/** A task's row when its last run was cut short because exxperts closed; its smoke reads it from here. */
export const TASK_STOPPED_WHEN_CLOSED_LINE = "Stopped when exxperts closed";

/** What happened last, only where it matters. */
export function lastWords({ job, run, room }: Task): Said | null {
	if (!scheduleCanRun(job)) return { text: "Can't run: choose another time for it", tone: "bad" };
	if (missedIt(job) && !run) return { text: "Didn't run", tone: "bad" };
	if (!run) return null;
	const reason = run.reason === "transient_block_revived" ? run.readiness?.reason : run.reason ?? run.readiness?.reason;
	const repeating = job.type !== "once", shared = knownRemoteClientContext()?.sharedServer === true;
	const why = (tone?: Said["tone"]): Said | null => { const text = formatFriendlyRunReason(run, repeating)?.replace(/\.$/, ""); return text ? { text, tone } : null; };
	switch (runShownStatus(run, repeating)) {
		case "running": return room.status.waitsForYou ? { text: "Waiting for your answer", tone: "ask" } : { text: "Running now", tone: "now" };
		case "queued": return { text: "Starting", tone: "now" };
		// A run held for the room's next conversation says so: the room may well be free.
		case "deferred": return !job.enabled ? null : reason === "prepared_runtime_boundary" ? why() : { text: "Waiting for the room to be free" };
		case "paused": return run.message ? { text: run.message } : null;
		case "blocked":
			if (!job.enabled) return null;
			if (shared) return why("bad");
			if (reason === "provider_not_connected") return { text: "Can't run: this room's AI account isn't connected", tone: "bad" };
			return reason?.startsWith("model_") ? { text: "Can't run: choose another model for this room", tone: "bad" } : why();
		// A shared server's own rules end a run with their own sentence.
		case "failed": return shared ? why("bad") : { text: reason === "server_stopped" || reason === "interrupted_by_restart" ? TASK_STOPPED_WHEN_CLOSED_LINE : job.type === "once" ? "Didn't finish" : "Didn't finish last time", tone: "bad" };
		// Cut short when exxperts closed, as a failed run that closing ended says too.
		case "cancelled": return reason !== "server_stopped" ? null : shared ? why("bad") : { text: TASK_STOPPED_WHEN_CLOSED_LINE, tone: "bad" };
		case "succeeded": return run.warnings.includes(RUN_QUESTION_DECLINED) ? { text: "Had a question for you", tone: "ask" } : null;
		default: return null;
	}
}

/** The run a task's row shows: its newest, and for a one-time task only the run of its own time. */
export function runOf(job: PersistentRoomScheduleJob, runs: readonly ScheduledRun[]): ScheduledRun | null {
	const run = runs.find((one) => one.source.scheduleId === job.id) ?? null;
	return run && job.type === "once" && job.nextRunAt && run.source.dueAt !== job.nextRunAt ? null : run;
}
