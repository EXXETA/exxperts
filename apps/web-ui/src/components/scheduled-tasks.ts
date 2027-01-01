// A room's scheduled tasks as a person reads them: when one runs, when next, and what came of it last. The Scheduled
// page, the task's window and the room's settings all say it from here.
import { clockTime } from "../clock";
import { INPUT_NEEDED_MARK } from "../turn-running-words";
import { SPENDING_LIMIT_CODE } from "../../../web-server/src/spending-limit-words";
import { shownRoomName } from "../../../web-server/src/room-name";
import { RUN_AWAY, RUN_QUESTION_DECLINED } from "../../../web-server/src/scheduled-run-question-declined";
import { fmtMemoryDay } from "../memory-surface-copy";
import { isMonthDay, type MonthDay } from "../../../../pi-package/extensions/schedule-prompt/month-day";
import { detectMonthlyCronSchedule, detectSimpleDailyCronSchedule, detectWeeklyCronSchedule, generateDailyCronSchedule, generateMonthlyCronSchedule, generateWeeklyCronSchedule, patternWords, scheduleCanRun } from "../persistent-room-schedule-presets";
import { knownRemoteClientContext } from "../remote-client-context";
import { formatFriendlyRunReason, runShownStatus } from "../scheduled-run-reason";
import { reminderName, remindsOf } from "../../../web-server/src/room-jobs/reminder-words";
import type { DueReminder, PersistentRoomScheduleJob, PersistentRoomScheduleType, ScheduledRoom, ScheduledRun } from "../types";
import { listOf, plural, said, small, t } from "../words";
import { whoseRoomLabel } from "../room-row-words";
import { numberLocale } from "../person-locale";
import { myZone } from "../my-zone";

/* WHEN: what the window's small controls hold, and what the server stores for it. */

/** `now` is no schedule: the room starts at once, as a long job (room-jobs.tsx). */
export type Repeat = "now" | "file" | "day" | "weekday" | "week" | "month" | "hour" | "custom" | "once";
export type Unit = "minutes" | "hours" | "days";
/** `repeat` is null for a saved time no control here can show; left alone, it is saved as it is. */
export type When = { repeat: Repeat | null; time: string; days: number[]; /** For a monthly one. */ on: MonthDay; every: string; unit: Unit; date: string };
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
export const TASK_LEARNING_LABEL = "Remember what this task finds";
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

export const newWhen = (now: Partial<When> = {}): When => ({ repeat: "day", time: "09:00", days: [new Date().getDay()], on: { day: new Date().getDate() }, every: "2", unit: "hours", date: nextDate(now.time ?? "09:00"), ...now });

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
	const monthly = detectMonthlyCronSchedule(job.type, job.schedule);
	if (monthly) return newWhen({ repeat: "month", ...monthly });
	const interval = job.type === "interval" ? readInterval(job.schedule) : null;
	if (interval) return newWhen({ repeat: interval.every === 1 && interval.unit === "hours" ? "hour" : "custom", every: String(interval.every), unit: interval.unit });
	const at = job.type === "once" ? new Date(job.schedule) : null;
	if (at && !Number.isNaN(at.getTime())) return newWhen({ repeat: "once", time: timeValue(at), date: dateValue(at) });
	return newWhen({ repeat: null });
}

export { myZone };

/** How far this zone's clocks stand from UTC now, in minutes. */
function offsetOf(timeZone: string): number {
	const now = new Date(Math.floor(Date.now() / 60_000) * 60_000);
	return Math.round((new Date(now.toLocaleString("en-US", { timeZone })).getTime() - new Date(now.toLocaleString("en-US", { timeZone: "UTC" })).getTime()) / 60_000);
}

/** A task's timing as this person's own clock shows it: a daily, weekly or monthly time kept in another zone is moved into theirs, its days with it. A day of the month that has no such name here, as the Saturday before the first Sunday, stays in its own zone, which it then names. */
export function timingHere(job: Timing & { timeZone?: string }, serverZone: string | undefined): Timing & { timeZone?: string } {
	const zone = job.timeZone ?? serverZone;
	const { type, schedule } = job;
	if (type !== "cron" || !zone || zone === myZone()) return { type, schedule };
	const weekly = detectWeeklyCronSchedule(type, schedule), monthly = detectMonthlyCronSchedule(type, schedule), time = weekly?.time ?? monthly?.time ?? detectSimpleDailyCronSchedule(type, schedule);
	if (!time) return { type, schedule };
	const [hour, minute] = time.split(":").map(Number), at = hour * 60 + minute + offsetOf(myZone()) - offsetOf(zone), day = Math.floor(at / 1440);
	const here = `${two(Math.floor((at - day * 1440) / 60))}:${two(at - day * 1440 - Math.floor((at - day * 1440) / 60) * 60)}`;
	if (monthly) {
		const { on } = monthly;
		if (day !== 0 && ("nth" in on || on.day > (day < 0 ? 28 : 27)) && !("day" in on && on.day === 31 && day > 0)) return { type, schedule, timeZone: zone };
		// The day before the 1st is the month's last.
		return { type, schedule: generateMonthlyCronSchedule("day" in on ? { day: ((on.day + day + 30) % 31) + 1 } : { nth: on.nth, weekday: (on.weekday + day + 7) % 7 }, here)! };
	}
	return { type, schedule: (weekly ? generateWeeklyCronSchedule(weekly.days.map((one) => (one + day + 7) % 7), here) : generateDailyCronSchedule(here))! };
}

const clockOf = (schedule: string): string => { const at = new Date(schedule); return `${dateValue(at)} ${timeValue(at)}`; };
/**
 * The same time, however it is written down: one that comes once by its day and what the clock shows then. In the hour that
 * comes twice in autumn a day and a time don't say which of the two is meant, and one that is set for either is so already.
 */
export const sameTiming = (one: Timing, other: Timing): boolean => one.type === other.type && (one.schedule === other.schedule || (one.type === "once" && clockOf(one.schedule) === clockOf(other.schedule)));

/** What the server stores for these controls, or what is missing. */
export function timingOf(when: When): Timing | { problem: string } {
	const timed = when.repeat !== "hour" && when.repeat !== "custom" && when.repeat !== "now" && when.repeat !== "file" && when.repeat !== null;
	if (timed && !when.time) return { problem: "Choose a time." };
	switch (when.repeat) {
		case "day": return { type: "cron", schedule: generateDailyCronSchedule(when.time)! };
		case "weekday": return { type: "cron", schedule: generateWeeklyCronSchedule(WEEKDAYS, when.time)! };
		case "week": return when.days.length ? { type: "cron", schedule: generateWeeklyCronSchedule(when.days, when.time)! } : { problem: "Choose at least one day." };
		case "month": return { type: "cron", schedule: generateMonthlyCronSchedule(when.on, when.time)! };
		case "hour": return { type: "interval", schedule: "1h" };
		case "custom": {
			const every = Number(when.every);
			// One line for an empty field, words, a fraction and a number past a year: what it takes.
			const most = (366 * 1440) / UNIT_MINUTES[when.unit];
			if (!Number.isInteger(every) || every < 1 || every > most) {
				const to = most.toLocaleString(numberLocale());
				return { problem: when.unit === "minutes" ? `Choose a whole number of minutes, from 1 to ${to}.` : when.unit === "hours" ? `Choose a whole number of hours, from 1 to ${to}.` : `Choose a whole number of days, from 1 to ${to}.` };
			}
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

/** "Today at 23:50", "Monday at 08:30", "9 Jan at 18:00". `inside` a sentence: "today at 23:50". */
export function momentWords(ts: number, inside = false): string {
	const at = new Date(ts), days = daysAhead(ts);
	const near = days === 0 ? `Today at ${clockTime(at)}` : days === 1 ? `Tomorrow at ${clockTime(at)}` : days === -1 ? `Yesterday at ${clockTime(at)}` : null;
	return near ? (inside ? small(near) : near) : t("{day} at {time}", { day: days > 1 && days < 7 ? weekdayName(at) : fmtMemoryDay(ts), time: clockTime(at) });
}

/** "tomorrow at 08:00", without the time when the line has said it already. */
export function dayFirst(ts: number, said: string): string {
	const at = new Date(ts), days = daysAhead(ts);
	if (!said.includes(clockTime(at))) return momentWords(ts, true);
	return days === 0 ? t("today") : days === 1 ? t("tomorrow") : days === -1 ? t("yesterday") : days > 1 && days < 7 ? weekdayName(at) : fmtMemoryDay(ts);
}

/** "Every day at 09:00", "Every 2 hours", "Tomorrow at 18:30". */
export function whenWords(timing: Timing & { timeZone?: string }, inside = false): string {
	if (timing.type === "once") {
		const at = new Date(timing.schedule).getTime();
		if (!Number.isNaN(at)) return momentWords(at, inside);
	}
	const zone = timing.type === "cron" ? timing.timeZone : undefined;
	const interval = timing.type === "interval" ? readInterval(timing.schedule) : null;
	const words = interval ? interval.unit === "minutes" ? plural(interval.every, "Every minute|Every {n} minutes") : interval.unit === "hours" ? plural(interval.every, "Every hour|Every {n} hours") : plural(interval.every, "Every day|Every {n} days")
		: zone && zone !== myZone() ? t("{when}, time in {place}", { when: patternWords(timing), place: zone.split("/").at(-1)!.replace(/_/g, " ") }) : patternWords(timing);
	return inside ? small(words) : words;
}

/* THE TASKS */

export type RoomTasks = { status: ScheduledRoom; jobs: PersistentRoomScheduleJob[]; /** Each task's newest run. */ runs: readonly ScheduledRun[]; /** A time it was due and won't run for any more. */ skipped?: Readonly<Record<string, { dueAt: string; why: "slept" | "closed" }>>; /** The finished ones before it, of the last 24 hours. */ earlier?: readonly ScheduledRun[]; /** When each task was due that hasn't begun, by its id. */ due?: Readonly<Record<string, string>>; /** Each reminder that came due, by its id. */ reminders?: Readonly<Record<string, DueReminder>>; timeZone?: string; unread?: boolean };
export type Task = { room: RoomTasks; job: PersistentRoomScheduleJob; run: ScheduledRun | null };
type Said = { text: string; tone?: "now" | "ask" | "bad" };

export const nameOf = (status: ScheduledRoom) => whoseRoomLabel(shownRoomName(status.displayName) || status.id, status.sharing);

/** Something for the person to do, theirs to tick off, and not for the room. A shared server knows no ticks, so it has none. */
export const isReminder = ({ prompt }: Pick<PersistentRoomScheduleJob, "prompt">): boolean => knownRemoteClientContext()?.sharedServer !== true && remindsOf(prompt) !== null;

/** What a task is called in every list. */
export const taskName = (job: Pick<PersistentRoomScheduleJob, "name" | "prompt">): string => (isReminder(job) ? reminderName(job) : job.name);

const SAYS_WHEN = /^(?:every|each|on|at|in the|today|tomorrow|once|jede[nrs]?|am|um|morgen|heute)\b/i, LEADS_ON = /\s+(?:the|a|an|of|for|to|and|or|in|on|at|with|about|from|my|our|is|der|die|das|den|und|oder|von|für|mit|im|in)$/i;

/** A name for a task nobody named: its first words, without the ones that say when, up to the first stop. The row that shows it cuts it where it has no more room. */
export function nameFromWords(prompt: string): string {
	const parts = prompt.trim().split(/[.!?;:,]\s+|\n+/).map((part) => part.replace(/^(?:please|bitte)\s+/i, "").replace(/[.!?;:,\s]+$/, "").trim()).filter(Boolean);
	const words = (parts.find((part) => !SAYS_WHEN.test(part)) ?? parts[0] ?? "").split(/\s+/);
	let name = "";
	for (const word of words) { if (name && (name.length + word.length + 1 > 80 || (/^(?:and|und)$/i.test(word) && name.split(" ").length > 2))) break; name = name ? `${name} ${word}` : word; }
	if (name.split(" ").length < words.length) while (LEADS_ON.test(name)) name = name.replace(LEADS_ON, "");
	return name.slice(0, 160).replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
}

/** When a reminder last came due; null for one that never did, and for a task. */
export const cameDue = ({ job, room }: Task): DueReminder | null => (isReminder(job) ? room.reminders?.[job.id] ?? null : null);

const waitsForTick = (task: Task): boolean => { const came = cameDue(task); return came !== null && !came.done; };

/** "Since 09:00", "Since yesterday at 09:00". */
export const sinceWords = (dueAt: string): string => `Since ${clockOn(new Date(dueAt).getTime(), Date.now())}`;

/** "Came at 09:00", "Came yesterday at 09:00". */
export const cameWords = (dueAt: string): string => `Came ${clockAt(new Date(dueAt).getTime(), Date.now())}`;

/** A one-time task whose time went by while nothing could run it, until it is given a new time (which switches it on). */
const missedIt = (job: PersistentRoomScheduleJob) => job.lastStatus === "missed" && !job.enabled;

/** A one-time task that has run, or that missed its time. */
export function isOver(task: Task): boolean {
	const { job, run } = task;
	if (job.type !== "once") return false;
	// A reminder is over once it is ticked off, or when it came before there were ticks.
	if (isReminder(job)) return Date.parse(job.nextRunAt ?? job.schedule) <= Date.now() && (cameDue(task)?.done === true || cameDue(task) === null);
	return missedIt(job) || (run !== null && ["succeeded", "failed", "cancelled"].includes(run.status) && !(run.source.trigger === "manual" && Date.parse(job.nextRunAt ?? "") > Date.now()));
}

/** When a time chosen just now comes first; null for one that never comes. */
export function firstRunOf(timing: Timing, timeZone = myZone()): number | null {
	const interval = timing.type === "interval" ? readInterval(timing.schedule) : null;
	if (interval) return Date.now() + interval.every * UNIT_MINUTES[interval.unit] * 60_000;
	if (timing.type === "once") return new Date(timing.schedule).getTime();
	return runsUntil({ job: { ...timing, timeZone } as PersistentRoomScheduleJob, room: {} as RoomTasks, run: null }, Date.now() + 62 * DAY)[0] ?? null;
}

/** What a list says first of one that is over: that it did what it was for, or what became of it. */
export const overWords = (task: Task): string => (isReminder(task.job) || task.run?.status === "succeeded" ? "Done" : lastWords(task)?.text ?? "Didn't run");

/** Its runs from now until then. Daily, weekly and monthly times are read in the task's zone, else the server's. */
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
	const days = when.repeat === "weekday" ? WEEKDAYS : when.days;
	const comesOn = (at: Date): boolean => when.repeat === "day" || (when.repeat === "month" ? isMonthDay(when.on, { date: at.getDate(), ofMonth: new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate(), weekday: at.getDay() }) : days.includes(at.getDay()));
	const zone = job.timeZone ?? room.timeZone;
	const there = new Date(new Date().toLocaleString("en-US", zone ? { timeZone: zone } : {}));
	const [hour, minute] = when.time.split(":").map(Number);
	for (let day = 0; ; day += 1) {
		// The hour is set on each day: a day the clock skipped it (the spring change) shows the hour after, and that day alone.
		const at = new Date(there);
		at.setDate(there.getDate() + day);
		at.setHours(hour, minute, 0, 0);
		const run = Math.round((now + at.getTime() - there.getTime()) / 60_000) * 60_000;
		if (run > until) return runs;
		if (run > now && comesOn(at)) runs.push(run);
	}
}

export const isRunning = ({ run }: Task) => run !== null && ["queued", "running"].includes(run.status);

/** When it was due, while its run for that time hasn't begun: exxperts was closed then. */
export const dueSince = ({ job, room, run }: Task): string | null => (isReminder(job) || (run && WAITS.includes(run.status)) ? null : room.due?.[job.id] ?? null);
const WAITS: readonly string[] = ["queued", "running", "deferred"];

/** Later than this, a run says that it came late. */
const LATE_AFTER_MS = 5 * 60_000;

/** "08:00", or with its day where that isn't `day`'s. */
const clockOn = (ts: number, day: number): string => (new Date(ts).toDateString() === new Date(day).toDateString() ? clockTime(ts) : momentWords(ts, true));

/** The same in a sentence: "at 08:00", "yesterday at 08:00", "on 9 Jan at 08:00". */
function clockAt(ts: number, day: number): string {
	if (new Date(ts).toDateString() === new Date(day).toDateString()) return t("at {time}", { time: clockTime(ts) });
	const words = momentWords(ts, true);
	return /^\d/.test(words) ? t("on {date}", { date: words }) : words;
}

/** When its last answer came, and when it was due where that was long before: "Today at 12:40, was due at 08:00". */
export function ranWords({ run }: Pick<Task, "run">): string | null {
	if (run?.status !== "succeeded" && run?.status !== "failed") return null;
	const at = new Date(run.finishedAt ?? run.updatedAt).getTime();
	return `${momentWords(at)}${lateWords(run.source.dueAt, new Date(run.startedAt ?? run.createdAt).getTime())}`;
}

/** What says that a run came late, after when it came; nothing for one on time or one the person started. */
export function lateWords(dueAt: string | undefined, startedAt: number): string {
	const due = dueAt ? new Date(dueAt).getTime() : Number.NaN;
	return startedAt - due > LATE_AFTER_MS ? `, ${t("was due {when}", { when: clockAt(due, startedAt) })}` : "";
}

/** "corner.shop", "corner.shop and toys.eu", "corner.shop, toys.eu and brick.pt": each by name, since a yes covers each. */
export function sitesWords(sites: readonly string[]): string {
	return listOf(sites);
}

/** When it runs next, for the order of the cards. */
export function nextAt(task: Task): number {
	if (isRunning(task) || dueSince(task) || waitsForTick(task)) return 0;
	return task.job.nextRunAt ? new Date(task.job.nextRunAt).getTime() : runsUntil(task, Date.now() + (detectMonthlyCronSchedule(task.job.type, task.job.schedule) ? 37 : 8) * DAY)[0] ?? Number.MAX_SAFE_INTEGER;
}

/** A task's row when its last run was cut short because exxperts closed; its smoke reads it from here. */
export const TASK_STOPPED_WHEN_CLOSED_LINE = "Stopped when exxperts closed";

/** Which of the person's accounts a finished run couldn't reach: it ran, and saw nothing. */
export const awayOf = (run: Pick<ScheduledRun, "warnings">): string[] => (Object.keys(RUN_AWAY) as Array<keyof typeof RUN_AWAY>).filter((app) => run.warnings.includes(RUN_AWAY[app]));

/** What happened last, only where it matters. */
export function lastWords(task: Task): Said | null {
	const { job, run, room } = task, due = dueSince(task);
	if (!scheduleCanRun(job)) return { text: "Can't run: choose another time for it", tone: "bad" };
	// How its room got on with it is no news: the reminder comes by itself.
	if (isReminder(job)) {
		const came = cameDue(task);
		return came ? { text: came.done ? "Done" : "Due", ...(came.done ? {} : { tone: "ask" as const }) } : null;
	}
	if (due) return { text: Date.now() - new Date(due).getTime() > LATE_AFTER_MS ? `Was due ${clockAt(new Date(due).getTime(), Date.now())}, starts now` : "Starts now", tone: "now" };
	const skipped = room.skipped?.[job.id];
	if (skipped) {
		const when = clockAt(new Date(skipped.dueAt).getTime(), Date.now());
		return { text: skipped.why === "slept" ? `Didn't run ${when}, as this computer slept` : `Didn't run ${when}, as exxperts was closed` };
	}
	if (missedIt(job) && !run) return { text: "Didn't run", tone: "bad" };
	if (!run) return null;
	const reason = run.reason === "transient_block_revived" ? run.readiness?.reason : run.reason ?? run.readiness?.reason;
	const repeating = job.type !== "once", shared = knownRemoteClientContext()?.sharedServer === true;
	const why = (tone?: Said["tone"]): Said | null => { const text = formatFriendlyRunReason(run, repeating)?.replace(/^((?:[^.]|\.\d)*)\.$/, "$1"); return text ? { text, tone } : null; };
	switch (runShownStatus(run, repeating)) {
		case "running": return room.status.waitsForYou ? { text: INPUT_NEEDED_MARK, tone: "ask" } : { text: "Running now", tone: "now" };
		case "queued": return { text: "Starting", tone: "now" };
		// A run held for the room's next conversation says so: the room may well be free.
		case "deferred": if (job.enabled && room.status.waitsForYou) return { text: "Starts once you have answered the room", tone: "ask" };
			return !job.enabled ? null : reason === "prepared_runtime_boundary" || reason === SPENDING_LIMIT_CODE ? why() : { text: "Waiting for the room to be free" };
		case "paused": return run.message ? { text: said(run.message) } : null;
		case "blocked":
			if (!job.enabled) return null;
			if (shared) return why("bad");
			if (reason === "provider_not_connected") return { text: "Can't run: this room's AI account isn't connected", tone: "bad" };
			return reason?.startsWith("model_") ? { text: "Can't run: choose another model for this room", tone: "bad" } : why();
		// A shared server's own rules end a run with their own sentence.
		case "failed": if (reason === "stopped_by_person") return { text: "You stopped it" };
			if (reason === "ai_did_not_answer" || reason === "model_not_on_account") return why("bad");
			return shared ? why("bad") : { text: reason === "server_stopped" || reason === "interrupted_by_restart" ? TASK_STOPPED_WHEN_CLOSED_LINE : job.type === "once" ? "Didn't finish" : "Didn't finish last time", tone: "bad" };
		// Cut short when exxperts closed, as a failed run that closing ended says too.
		case "cancelled": return reason !== "server_stopped" ? null : shared ? why("bad") : { text: TASK_STOPPED_WHEN_CLOSED_LINE, tone: "bad" };
		case "succeeded": if (run.held === "waits") return { text: INPUT_NEEDED_MARK, tone: "ask" };
			if (run.held === "failed") return { text: "Didn't finish its last step", tone: "bad" };
			if (run.held) return { text: run.held === "no" ? "You said no to its last step" : "Done after your yes" };
			if (awayOf(run).length > 0) return { text: t("Couldn't reach your {apps}", { apps: listOf(awayOf(run).map(said)) }), tone: "bad" };
			if (run.closed) return { text: plural(run.closed.pages, "Couldn't open a page|Couldn't open {n} pages"), tone: "ask" };
			return run.warnings.includes(RUN_QUESTION_DECLINED) ? { text: "Left out a step that needed your yes", tone: "ask" } : null;
		default: return null;
	}
}

/** The run a task's row shows: its newest, and for a one-time task only the run of its own time. */
export function runOf(job: PersistentRoomScheduleJob, runs: readonly ScheduledRun[]): ScheduledRun | null {
	const run = runs.find((one) => one.source.scheduleId === job.id) ?? null;
	// One the person started counts for a one-time task only until its time is set anew.
	return run && job.type === "once" && job.nextRunAt && run.source.dueAt !== job.nextRunAt && !(run.source.trigger === "manual" && run.createdAt > job.updatedAt) ? null : run;
}
