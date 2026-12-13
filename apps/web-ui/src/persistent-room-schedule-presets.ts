// The daily and weekly patterns a scheduled task is stored in, read and written, and how one reads as a sentence.
import type { PersistentRoomScheduleJob, PersistentRoomScheduleType } from "./types";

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

/** Whether the server runs this schedule: every cron pattern it runs is one Daily or Weekly can show. */
export function scheduleCanRun(job: Pick<PersistentRoomScheduleJob, "type" | "schedule">): boolean {
	return job.type !== "cron" || detectSimpleDailyCronSchedule(job.type, job.schedule) !== null || detectWeeklyCronSchedule(job.type, job.schedule) !== null;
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
function describeDaySelection(days: number[]): string {
	if (days.length === 7) return "every day";
	if (days.length === 5 && days.every((day) => day >= 1 && day <= 5)) return "every weekday";
	if (days.length === 2 && days[0] === 0 && days[1] === 6) return "every weekend";
	return `every ${formatDayList(days.map((day) => CRON_DAY_NAMES[day]))}`;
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

function formatDayList(names: string[]): string {
	if (names.length === 1) return names[0];
	return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function ordinal(day: number): string {
	const tail = day % 100;
	if (tail >= 11 && tail <= 13) return `${day}th`;
	switch (day % 10) {
		case 1: return `${day}st`;
		case 2: return `${day}nd`;
		case 3: return `${day}rd`;
		default: return `${day}th`;
	}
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
		const phrase = describeDaySelection(days);
		return `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)} at ${time}`;
	}
	if (dayOfWeek === "*" && /^\d+$/.test(dayOfMonth)) {
		const day = Number(dayOfMonth);
		if (day < 1 || day > 31) return null;
		return `On the ${ordinal(day)} of each month at ${time}`;
	}
	return null;
}

/** "Every day at 09:00", "Every Monday and Friday at 08:30"; a pattern with no sentence shows as it is stored. */
export function patternWords({ type, schedule }: Pick<PersistentRoomScheduleJob, "type" | "schedule">): string {
	const daily = detectSimpleDailyCronSchedule(type, schedule);
	return (daily ? `Every day at ${daily}` : describeCronSchedule(type, schedule)) ?? `Custom schedule: ${type} ${schedule.trim()}`;
}
