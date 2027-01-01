// The daily, weekly and monthly patterns a scheduled task is stored in, read and written, and how one reads as a sentence.
import { clockOf } from "./clock";
import { cronOfMonthDay, type MonthDay, monthDayOfCron, monthDayWords } from "../../../pi-package/extensions/schedule-prompt/month-day";
import type { PersistentRoomScheduleJob, PersistentRoomScheduleType } from "./types";
import { capital, listOf, said, t } from "./words";

function parseTime(value: string): { hour: number; minute: number } | null {
	const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
	if (!match) return null;
	const hour = Number(match[1]);
	const minute = Number(match[2]);
	if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
	if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
	return { hour, minute };
}

const timeOf = (hour: number, minute: number) => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

export function generateDailyCronSchedule(time: string): string | null {
	const parsed = parseTime(time);
	if (!parsed) return null;
	return `0 ${parsed.minute} ${parsed.hour} * * *`;
}

export function detectSimpleDailyCronSchedule(type: PersistentRoomScheduleType, schedule: string): string | null {
	if (type !== "cron") return null;
	const parts = schedule.trim().split(/\s+/);
	if (parts.length !== 6) return null;
	const [seconds, minuteValue, hourValue, dayOfMonth, month, dayOfWeek] = parts;
	if (seconds !== "0" || dayOfMonth !== "*" || month !== "*" || dayOfWeek !== "*") return null;
	if (!/^\d+$/.test(minuteValue) || !/^\d+$/.test(hourValue)) return null;
	const minute = Number(minuteValue);
	const hour = Number(hourValue);
	if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
	if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
	return timeOf(hour, minute);
}

export function generateWeeklyCronSchedule(days: number[], time: string): string | null {
	const parsed = parseTime(time);
	if (!parsed) return null;
	const normalized = normalizeWeeklyDays(days);
	if (!normalized) return null;
	const dayField = normalized.length === 7 ? "*" : normalized.join(",");
	return `0 ${parsed.minute} ${parsed.hour} * * ${dayField}`;
}

/** The days a weekly cron pattern runs on and its time; all seven days come back as a full list. */
export function detectWeeklyCronSchedule(type: PersistentRoomScheduleType, schedule: string): { days: number[]; time: string } | null {
	if (type !== "cron") return null;
	const parts = schedule.trim().split(/\s+/);
	if (parts.length !== 6) return null;
	const [seconds, minuteValue, hourValue, dayOfMonth, month, dayOfWeek] = parts;
	if (seconds !== "0" || dayOfMonth !== "*" || month !== "*" || dayOfWeek === "*") return null;
	if (!/^\d+$/.test(minuteValue) || !/^\d+$/.test(hourValue)) return null;
	const minute = Number(minuteValue);
	const hour = Number(hourValue);
	if (hour > 23 || minute > 59) return null;
	const days = parseCronDayOfWeekList(dayOfWeek);
	if (!days) return null;
	return { days, time: timeOf(hour, minute) };
}

export function generateMonthlyCronSchedule(on: MonthDay, time: string): string | null {
	const parsed = parseTime(time);
	return parsed && `0 ${parsed.minute} ${parsed.hour} ${cronOfMonthDay(on)}`;
}

/** The day of the month a monthly cron pattern runs on and its time. */
export function detectMonthlyCronSchedule(type: PersistentRoomScheduleType, schedule: string): { on: MonthDay; time: string } | null {
	const [seconds, minute, hour, dayOfMonth = "", month, dayOfWeek = "", more] = schedule.trim().split(/\s+/);
	if (type !== "cron" || seconds !== "0" || month !== "*" || more !== undefined || !/^\d+$/.test(minute ?? "") || !/^\d+$/.test(hour ?? "") || Number(hour) > 23 || Number(minute) > 59) return null;
	const on = monthDayOfCron(dayOfMonth, dayOfWeek);
	return on && { on, time: timeOf(Number(hour), Number(minute)) };
}

/** Whether the server runs this schedule: every cron pattern it runs is one Daily, Weekly or Monthly can show. */
export function scheduleCanRun(job: Pick<PersistentRoomScheduleJob, "type" | "schedule">): boolean {
	return job.type !== "cron" || detectSimpleDailyCronSchedule(job.type, job.schedule) !== null || detectWeeklyCronSchedule(job.type, job.schedule) !== null || detectMonthlyCronSchedule(job.type, job.schedule) !== null;
}

function normalizeWeeklyDays(days: number[]): number[] | null {
	const unique = [...new Set(days)].sort((a, b) => a - b);
	if (unique.length === 0) return null;
	if (unique.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return null;
	return unique;
}

const CRON_DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// The one day-list reading behind every weekly sentence:
// full weeks, weekdays and weekends collapse to their names.
function describeDaySelection(days: number[], time: string): string {
	if (days.length === 7) return `Every day at ${time}`;
	if (days.length === 5 && days.every((day) => day >= 1 && day <= 5)) return `Every weekday at ${time}`;
	if (days.length === 2 && days[0] === 0 && days[1] === 6) return `Every weekend at ${time}`;
	return `Every ${listOf(days.map((day) => CRON_DAY_NAMES[day]))} at ${time}`;
}

function parseCronDayOfWeekList(field: string): number[] | null {
	const days = new Set<number>();
	for (const part of field.split(",")) {
		const range = part.match(/^(\d+)-(\d+)$/);
		if (range) {
			const from = Number(range[1]);
			const to = Number(range[2]);
			if (from > to || from < 0 || to > 7) return null;
			for (let day = from; day <= to; day += 1) days.add(day % 7);
			continue;
		}
		if (!/^\d+$/.test(part)) return null;
		const day = Number(part);
		if (day > 7) return null;
		days.add(day % 7); // cron allows 7 for Sunday
	}
	// A full seven-day set is returned too: the caller reads it as every day.
	return days.size > 0 ? [...days].sort((a, b) => a - b) : null;
}

// Weekly and monthly cron shapes get a sentence too, so the raw expression is
// left only for schedules that genuinely have no friendly reading.
function describeCronSchedule(type: PersistentRoomScheduleType, schedule: string): string | null {
	if (type !== "cron") return null;
	const parts = schedule.trim().split(/\s+/);
	if (parts.length !== 6) return null;
	const [seconds, minuteValue, hourValue, dayOfMonth, month, dayOfWeek] = parts;
	if (seconds !== "0" || month !== "*") return null;
	if (!/^\d+$/.test(minuteValue) || !/^\d+$/.test(hourValue)) return null;
	const minute = Number(minuteValue);
	const hour = Number(hourValue);
	if (hour > 23 || minute > 59) return null;
	const time = timeOf(hour, minute);
	if (dayOfMonth === "*" && dayOfWeek !== "*") {
		const days = parseCronDayOfWeekList(dayOfWeek);
		if (!days) return null;
		return describeDaySelection(days, clockOf(time));
	}
	const monthly = detectMonthlyCronSchedule(type, schedule);
	return monthly && capital(monthDayWords(monthly.on) === "last day" ? t("On the last day of each month at {time}", { time: clockOf(time) }) : t("On the {day} of each month at {time}", { day: said(monthDayWords(monthly.on)), time: clockOf(time) }));
}

/** "Every day at 09:00", "Every Monday and Friday at 08:30"; a pattern with no sentence shows as it is stored. */
export function patternWords({ type, schedule }: Pick<PersistentRoomScheduleJob, "type" | "schedule">): string {
	const daily = detectSimpleDailyCronSchedule(type, schedule);
	return (daily ? `Every day at ${clockOf(daily)}` : describeCronSchedule(type, schedule)) ?? `Custom schedule: ${type} ${schedule.trim()}`;
}
