import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../product-state-paths.js";
import { cronOfMonthDay, isMonthDay, type MonthDay, monthDayOfCron } from "./month-day.js";

export type PersistentRoomScheduleType = "once" | "interval" | "cron";
export type PersistentRoomScheduleStatus = "never_run" | "success" | "error" | "blocked" | "missed";

export interface PersistentRoomScheduleJob {
	id: string;
	name: string;
	enabled: boolean;
	type: PersistentRoomScheduleType;
	schedule: string;
	prompt: string;
	createdAt: string;
	updatedAt: string;
	/** The time a one-time task had its turn, whether or not it went well. Kept here too, as its run lies in another folder. */
	hadTurnAt?: string;
	lastRunAt: string | null;
	lastStatus: PersistentRoomScheduleStatus | null;
	lastError: string | null;
	nextRunAt: string | null;
	/**
	 * On a shared server, the person who last added or changed the job, whose
	 * connectors its runs may use; "unknown" for a stored value that cannot be
	 * read, which may use none. Absent on the desktop and on a job from before.
	 */
	setUpBy?: ScheduleSetter | "unknown";
	/** A run whose answer has nothing new leaves nothing in the chat. Absent: every run's answer lands there. */
	tellOnlyNew?: true;
	/** The room learns nothing from this job's runs. Absent: it learns as the room does. */
	memoryOff?: true;
	/** The zone its daily or weekly time is read in, where the person's page was in another than the server. Absent: the server's own, so on a person's computer a task goes by the clock they see, wherever they take it. */
	timeZone?: string;
	/** The id of the window's Create that made it, so a Create sent again finds it instead of making a second. */
	requestId?: string;
}

/** Who set a job up, by the shared server's ids. */
export type ScheduleSetter = { readonly person: string; readonly space: string };

/** Who sent a Create: the shared server's person, "local" for the one person on the desktop, "unknown" for a person a shared server can't name. */
export type ScheduleSender = ScheduleSetter | "local" | "unknown";

/**
 * A Create this room carried out: its request id, who sent it, when, and the job it made. Kept beside the jobs, never
 * changed by a move or a delete, so a Create sent again after its job went elsewhere makes no second one.
 */
export interface PersistentRoomScheduleCreateRecord {
	requestId: string;
	by: ScheduleSetter | "local";
	at: string;
	jobId: string;
}

export interface PersistentRoomScheduleStore {
	version: 1;
	roomId: string;
	jobs: PersistentRoomScheduleJob[];
	/** Absent in a store from before. */
	creates?: PersistentRoomScheduleCreateRecord[];
}

export interface PersistentRoomScheduleSummary {
	executionEnabled: false;
	totalCount: number;
	enabledCount: number;
	nextRunAt: string | null;
	lastRunAt: string | null;
	lastStatus: PersistentRoomScheduleStatus | null;
	lastError: string | null;
}

export interface ParsedPersistentRoomSchedule {
	type: PersistentRoomScheduleType;
	schedule: string;
	nextRunAt: string | null;
	intervalMs?: number;
}

export type PersistentRoomScheduleDueOccurrenceStrategy = "once_nextRunAt" | "interval_anchor" | "simple_daily_cron" | "simple_weekly_cron" | "simple_monthly_cron";
export type PersistentRoomScheduleDueOccurrenceSkipReason =
	| "disabled"
	| "not_due"
	| "missing_nextRunAt"
	| "invalid_nextRunAt"
	| "invalid_interval"
	| "unsupported_cron_due_calculation"
	| "invalid_daily_cron";

export type PersistentRoomScheduleDueOccurrenceResult =
	| { due: true; dueAt: string; strategy: PersistentRoomScheduleDueOccurrenceStrategy }
	| { due: false; reason: PersistentRoomScheduleDueOccurrenceSkipReason };

export interface AddPersistentRoomScheduleJobInput {
	name?: unknown;
	type?: PersistentRoomScheduleType;
	schedule: unknown;
	prompt: unknown;
	enabled?: unknown;
	now?: Date;
	/** Refuse a cron pattern the due calculation cannot run, instead of saving one that never runs. */
	refuseUnrunnable?: boolean;
	setUpBy?: ScheduleSetter;
	tellOnlyNew?: boolean;
	memoryOff?: boolean;
	/** The zone a daily or weekly time is meant in; kept with a time given in the same call, and nothing without one. */
	timeZone?: string;
	/** A Create sent again with the same id, by the same sender, gets the job it made back, so a lost answer never makes two. */
	requestId?: string;
	/** Who sends it; required with `requestId`. */
	sender?: ScheduleSender;
}

export interface PersistentRoomScheduleJobSelector {
	jobId?: unknown;
	name?: unknown;
}

export interface UpdatePersistentRoomScheduleJobInput {
	name?: unknown;
	type?: PersistentRoomScheduleType;
	schedule?: unknown;
	prompt?: unknown;
	enabled?: unknown;
	now?: Date;
	/** Refuse a cron pattern the due calculation cannot run, instead of saving one that never runs. */
	refuseUnrunnable?: boolean;
	setUpBy?: ScheduleSetter;
	tellOnlyNew?: boolean;
	memoryOff?: boolean;
	/** The zone a daily or weekly time is meant in; kept with a time given in the same call, and nothing without one. */
	timeZone?: string;
	/** Switches on a one-time job only if, at this write, it is still switched off as missed, so an Off made since stays. */
	switchOnIfMissed?: boolean;
	/** The `updatedAt` the caller saw; a task changed since is left as it is, as a move must not undo a later switch. */
	unchangedSince?: string;
}

/** The refusal of a cron pattern the due calculation cannot run; its message is the sentence the person reads. */
export const SCHEDULE_PATTERN_CANNOT_RUN_CODE = "schedule_pattern_cannot_run";
/** A write that names the version it saw, refused because the task was changed since. */
export const SCHEDULE_CHANGED_SINCE_CODE = "schedule_changed_since";
/** A Create sent again whose job has since been moved or deleted: it makes nothing, and says where to no one. */
export const SCHEDULE_CREATED_THEN_GONE_CODE = "schedule_created_then_gone";
export const SCHEDULE_PATTERN_CANNOT_RUN_SENTENCE = "This pattern can't run yet. Use Daily, Weekly or Monthly, or the Interval type to repeat every few minutes or hours.";

const STORE_VERSION = 1 as const;
const SCHEDULE_ROOT_DIRNAME = "persistent-room-schedules";
const ROOM_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,119}$/;
const JOB_ID_PATTERN = /^sched_[a-f0-9]{32}$/;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_NAME_LENGTH = 160;
const MAX_SCHEDULE_LENGTH = 240;
const MIN_INTERVAL_MS = 1_000;
const MAX_INTERVAL_MS = 366 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a window may send a Create again: room-task-window.tsx keeps the same day. */
const CREATE_RECORD_RETRY_MS = DAY_MS;
const CREATE_RECORD_KEEP_MS = 30 * DAY_MS;
const CREATE_RECORD_CAP = 500;

function defaultStore(roomId: string): PersistentRoomScheduleStore {
	return { version: STORE_VERSION, roomId, jobs: [] };
}

function normalizeNow(now: Date | undefined): Date {
	const date = now ? new Date(now) : new Date();
	if (Number.isNaN(date.getTime())) throw new Error("invalid schedule reference time");
	return date;
}

function requireNonEmptyString(value: unknown, label: string, maxLength?: number): string {
	const normalized = String(value ?? "").trim();
	if (!normalized) throw new Error(`${label} is required`);
	if (maxLength && normalized.length > maxLength) throw new Error(`${label} must be ${maxLength} characters or less`);
	return normalized;
}

export function isValidPersistentRoomScheduleRoomId(value: unknown): boolean {
	const roomId = String(value ?? "").trim();
	return roomId !== "." && roomId !== ".." && ROOM_ID_PATTERN.test(roomId);
}

export function validatePersistentRoomScheduleRoomId(value: unknown): string {
	const roomId = String(value ?? "").trim();
	if (!isValidPersistentRoomScheduleRoomId(roomId)) throw new Error(`invalid persistent room schedule room id: ${roomId || "(empty)"}`);
	return roomId;
}

export function persistentRoomScheduleRootPath(): string {
	return productAppStatePath(SCHEDULE_ROOT_DIRNAME);
}

export function persistentRoomScheduleStorePath(roomIdRaw: unknown): string {
	const roomId = validatePersistentRoomScheduleRoomId(roomIdRaw);
	const root = path.resolve(persistentRoomScheduleRootPath());
	const file = path.resolve(root, roomId, "schedules.json");
	if (file !== root && !file.startsWith(root + path.sep)) throw new Error("persistent room schedule store path escaped schedule root");
	return file;
}

function readJsonFile(file: string): unknown {
	try {
		return JSON.parse(fs.readFileSync(file, "utf-8"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw new Error(`failed to read persistent room schedule store: ${(error as Error).message}`);
	}
}

function atomicWriteJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`, { hiddenTemp: true });
}

/** A job as a file holds it, checked; throws on one that can't be read. */
export function normalizeStoredJob(value: unknown): PersistentRoomScheduleJob {
	if (!value || typeof value !== "object") throw new Error("invalid persistent room schedule job");
	const raw = value as Partial<PersistentRoomScheduleJob>;
	if (!JOB_ID_PATTERN.test(String(raw.id ?? ""))) throw new Error("invalid persistent room schedule job id");
	const type = raw.type;
	if (type !== "once" && type !== "interval" && type !== "cron") throw new Error("invalid persistent room schedule job type");
	const lastStatus = raw.lastStatus ?? null;
	if (lastStatus !== null && lastStatus !== "never_run" && lastStatus !== "success" && lastStatus !== "error" && lastStatus !== "blocked" && lastStatus !== "missed") {
		throw new Error("invalid persistent room schedule job status");
	}
	return {
		id: String(raw.id),
		name: requireNonEmptyString(raw.name, "job name", MAX_NAME_LENGTH),
		enabled: raw.enabled === true,
		type,
		schedule: requireNonEmptyString(raw.schedule, "schedule", MAX_SCHEDULE_LENGTH),
		prompt: requireNonEmptyString(raw.prompt, "prompt"),
		createdAt: requireIsoDateString(raw.createdAt, "createdAt"),
		updatedAt: requireIsoDateString(raw.updatedAt, "updatedAt"),
		...(typeof raw.hadTurnAt === "string" ? { hadTurnAt: requireIsoDateString(raw.hadTurnAt, "hadTurnAt") } : {}),
		lastRunAt: raw.lastRunAt === null || raw.lastRunAt === undefined ? null : requireIsoDateString(raw.lastRunAt, "lastRunAt"),
		lastStatus,
		lastError: raw.lastError === null || raw.lastError === undefined ? null : String(raw.lastError),
		nextRunAt: raw.nextRunAt === null || raw.nextRunAt === undefined ? null : requireIsoDateString(raw.nextRunAt, "nextRunAt"),
		...(raw.setUpBy === undefined ? {} : { setUpBy: storedSetter(raw.setUpBy) }),
		...(raw.tellOnlyNew === true ? { tellOnlyNew: true } : {}),
		...(raw.memoryOff === true ? { memoryOff: true } : {}),
		...(typeof raw.timeZone === "string" && isTimeZone(raw.timeZone) ? { timeZone: raw.timeZone } : {}),
		...(typeof raw.requestId === "string" && REQUEST_ID_PATTERN.test(raw.requestId) ? { requestId: raw.requestId } : {}),
	};
}

function storedCreates(value: unknown): PersistentRoomScheduleCreateRecord[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((raw): PersistentRoomScheduleCreateRecord[] => {
		if (!raw || typeof raw !== "object") return [];
		const { requestId, by, at, jobId } = raw as Record<string, unknown>;
		const sender = by === "local" ? "local" : storedSetter(by);
		if (typeof requestId !== "string" || !REQUEST_ID_PATTERN.test(requestId) || sender === "unknown" || typeof at !== "string" || Number.isNaN(Date.parse(at)) || typeof jobId !== "string" || !JOB_ID_PATTERN.test(jobId)) return [];
		return [{ requestId, by: sender, at, jobId }];
	});
}

function storedSetter(value: unknown): ScheduleSetter | "unknown" {
	if (!value || typeof value !== "object") return "unknown";
	const { person, space } = value as Record<string, unknown>;
	return typeof person === "string" && person !== "" && typeof space === "string" && space !== "" ? { person, space } : "unknown";
}

function requireIsoDateString(value: unknown, label: string): string {
	const text = String(value ?? "").trim();
	if (!text || Number.isNaN(new Date(text).getTime())) throw new Error(`invalid persistent room schedule ${label}`);
	return text;
}

function normalizeStore(roomId: string, value: unknown): PersistentRoomScheduleStore {
	if (value === null) return defaultStore(roomId);
	if (!value || typeof value !== "object") throw new Error("invalid persistent room schedule store");
	const raw = value as Partial<PersistentRoomScheduleStore>;
	if (raw.version !== STORE_VERSION) throw new Error("unsupported persistent room schedule store version");
	if (raw.roomId !== undefined && raw.roomId !== roomId) throw new Error("persistent room schedule store room id mismatch");
	const creates = storedCreates(raw.creates);
	return {
		version: STORE_VERSION,
		roomId,
		jobs: Array.isArray(raw.jobs) ? raw.jobs.map(normalizeStoredJob) : [],
		...(creates.length ? { creates } : {}),
	};
}

export function readPersistentRoomScheduleStore(roomIdRaw: unknown): PersistentRoomScheduleStore {
	const roomId = validatePersistentRoomScheduleRoomId(roomIdRaw);
	return normalizeStore(roomId, readJsonFile(persistentRoomScheduleStorePath(roomId)));
}

export function writePersistentRoomScheduleStore(store: PersistentRoomScheduleStore): PersistentRoomScheduleStore {
	const roomId = validatePersistentRoomScheduleRoomId(store.roomId);
	const creates = storedCreates(store.creates);
	const normalized: PersistentRoomScheduleStore = {
		version: STORE_VERSION,
		roomId,
		jobs: Array.isArray(store.jobs) ? store.jobs.map(normalizeStoredJob) : [],
		...(creates.length ? { creates } : {}),
	};
	atomicWriteJson(persistentRoomScheduleStorePath(roomId), normalized);
	return normalized;
}

/** The jobs as a person reads them: an interval job's nextRunAt is its next due time after now. */
export function listPersistentRoomScheduleJobs(roomId: unknown, input: { now?: Date } = {}): PersistentRoomScheduleJob[] {
	const now = normalizeNow(input.now);
	return readPersistentRoomScheduleStore(roomId).jobs.map((job) => (job.type === "interval" ? { ...job, nextRunAt: upcomingIntervalRunAt(job, now) } : job));
}

// The store keeps an interval job's first due time, which the due scan counts every later one from.
function upcomingIntervalRunAt(job: PersistentRoomScheduleJob, now: Date): string | null {
	const anchor = parseIsoDate(job.nextRunAt);
	const intervalMs = parseDuration(job.schedule);
	if (!anchor || !intervalMs || now.getTime() < anchor.getTime()) return job.nextRunAt;
	const passed = Math.floor((now.getTime() - anchor.getTime()) / intervalMs) + 1;
	return new Date(anchor.getTime() + passed * intervalMs).toISOString();
}

export function summarizePersistentRoomScheduleJobs(jobs: PersistentRoomScheduleJob[], now = new Date()): PersistentRoomScheduleSummary {
	const enabledJobs = jobs.filter((job) => job.enabled);
	// A task that comes once keeps its time after it ran, which is no next one.
	const nextRunAt = enabledJobs
		.map((job) => nextPersistentRoomScheduleRunAt(job, now))
		.filter((value): value is string => value !== null)
		.sort()[0] ?? null;
	const jobsWithLastRun = jobs
		.filter((job) => job.lastRunAt)
		.sort((a, b) => String(b.lastRunAt).localeCompare(String(a.lastRunAt)));
	const lastJob = jobsWithLastRun[0] ?? jobs.find((job) => job.lastStatus !== null) ?? null;
	return {
		executionEnabled: false,
		totalCount: jobs.length,
		enabledCount: enabledJobs.length,
		nextRunAt,
		lastRunAt: lastJob?.lastRunAt ?? null,
		lastStatus: lastJob?.lastStatus ?? null,
		lastError: lastJob?.lastError ?? null,
	};
}

function parseDuration(value: string): number | null {
	const match = value.trim().toLowerCase().match(/^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/);
	if (!match) return null;
	const count = Number(match[1]);
	if (!Number.isSafeInteger(count) || count <= 0) return null;
	const unit = match[2][0];
	const scale = unit === "s" ? 1000 : unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
	const ms = count * scale;
	if (ms < MIN_INTERVAL_MS || ms > MAX_INTERVAL_MS) return null;
	return ms;
}

function parseIsoDate(value: unknown): Date | null {
	if (typeof value !== "string" || !value.trim()) return null;
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return null;
	return date;
}

/** When a daily, weekly or monthly task comes. */
interface SimpleCron {
	hour: number;
	minute: number;
	/** Null for every day, and for a monthly one. */
	days: ReadonlySet<number> | null;
	/** The one day of each month it comes on. */
	month?: MonthDay;
}

// The cron shapes the due calculation runs: second 0, a fixed minute and hour, any month, and either every day of the
// week or some of them (a list of days and ranges, 0 and 7 both Sunday), or one day of the month (month-day.ts).
export function parseSimpleCron(expression: string): SimpleCron | null {
	const fields = expression.trim().replace(/\s+/g, " ").split(" ");
	if (fields.length !== 6) return null;
	const [second, minuteRaw, hourRaw, dayOfMonth, month, dayOfWeek] = fields;
	if (second !== "0" || month !== "*") return null;
	if (!validateCronNumber(minuteRaw, 0, 59) || !validateCronNumber(hourRaw, 0, 23)) return null;
	const at = { hour: Number(hourRaw), minute: Number(minuteRaw) };
	if (dayOfMonth !== "*") {
		const on = monthDayOfCron(dayOfMonth, dayOfWeek);
		return on && { ...at, days: null, month: on };
	}
	const days = dayOfWeek === "*" ? null : parseCronDaysOfWeek(dayOfWeek);
	if (days === undefined) return null;
	return { ...at, days: days && days.size === 7 ? null : days };
}

// A day-of-week field of days and ranges, no steps; undefined for anything else.
function parseCronDaysOfWeek(field: string): Set<number> | undefined {
	const days = new Set<number>();
	for (const part of field.split(",")) {
		const [startRaw, endRaw, extra] = part.split("-");
		if (extra !== undefined || !validateCronNumber(startRaw, 0, 7)) return undefined;
		if (endRaw !== undefined && !validateCronNumber(endRaw, 0, 7)) return undefined;
		const start = Number(startRaw);
		const end = endRaw === undefined ? start : Number(endRaw);
		if (start > end) return undefined;
		for (let day = start; day <= end; day += 1) days.add(day % 7);
	}
	return days;
}

function sameTiming(a: SimpleCron | null, b: SimpleCron | null): boolean {
	if (!a || !b || a.hour !== b.hour || a.minute !== b.minute) return false;
	if (a.month || b.month) return a.month !== undefined && b.month !== undefined && cronOfMonthDay(a.month) === cronOfMonthDay(b.month);
	if (!a.days || !b.days) return a.days === b.days;
	return a.days.size === b.days.size && [...a.days].every((day) => b.days!.has(day));
}

/** True when the due calculation can run this schedule; only cron patterns outside the daily, weekly and monthly shapes cannot. */
export function persistentRoomScheduleCanRun(type: PersistentRoomScheduleType, schedule: string): boolean {
	return type !== "cron" || parseSimpleCron(schedule) !== null;
}

/** When a job runs next, as ISO, or null: turned off, over, or a pattern the due calculation cannot run. Cron times are read in the task's zone, else the server's. */
export function nextPersistentRoomScheduleRunAt(job: PersistentRoomScheduleJob, now = new Date()): string | null {
	if (!job.enabled) return null;
	if (job.type !== "cron") {
		const at = job.type === "interval" ? upcomingIntervalRunAt(job, now) : job.nextRunAt;
		return at && new Date(at).getTime() > now.getTime() ? at : null;
	}
	const cron = parseSimpleCron(job.schedule);
	if (!cron) return null;
	// From one month's last Sunday to the next one's are five weeks at most.
	for (let ahead = 0; ahead <= (cron.month ? 36 : 7); ahead += 1) {
		const day = clockTimeOn(now, ahead, cron, job.timeZone);
		if (day.at.getTime() > now.getTime() && comesOn(cron, day)) return day.at.toISOString();
	}
	return null;
}

export const serverTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const zoneClocks = new Map<string, Intl.DateTimeFormat>();

/** Throws for a zone this computer doesn't know. */
function zoneClock(timeZone: string): Intl.DateTimeFormat {
	let clock = zoneClocks.get(timeZone);
	if (!clock) zoneClocks.set(timeZone, clock = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }));
	return clock;
}

export function isTimeZone(value: string): boolean {
	try {
		return value.length <= 64 && Boolean(zoneClock(value));
	} catch {
		return false;
	}
}

/** A zone as a task keeps it, also where it is the server's own today: a laptop travels, and "every morning at 8" stays where it was said. */
function zoneKept(value: string): { timeZone?: string } {
	if (!isTimeZone(value)) throw new Error("invalid schedule time zone");
	return { timeZone: value };
}

/** What the zone's clocks show at an instant, as if that were UTC. */
function clockIn(timeZone: string, at: number): number {
	const parts = Object.fromEntries(zoneClock(timeZone).formatToParts(at).map(({ type, value }) => [type, Number(value)]));
	return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

interface ClockDay { at: Date; weekday: number; date: number; /** How many days its month has. */ ofMonth: number }
const comesOn = (cron: SimpleCron, day: ClockDay): boolean => (cron.month ? isMonthDay(cron.month, day) : !cron.days || cron.days.has(day.weekday));

/** A time of day so many days from `from`'s day, and which day that is, in this zone or the server's own. */
function clockTimeOn(from: Date, days: number, time: { hour: number; minute: number }, timeZone: string | undefined): ClockDay {
	if (timeZone === undefined) {
		const at = new Date(from);
		at.setDate(at.getDate() + days);
		at.setHours(time.hour, time.minute, 0, 0);
		return { at, weekday: at.getDay(), date: at.getDate(), ofMonth: new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate() };
	}
	const wall = new Date(clockIn(timeZone, from.getTime()));
	wall.setUTCDate(wall.getUTCDate() + days);
	wall.setUTCHours(time.hour, time.minute, 0, 0);
	const shown = wall.getTime();
	const offsets = [shown - DAY_MS, shown + DAY_MS].map((near) => clockIn(timeZone, near) - near);
	// An hour the clock shows twice is its first; one it skips is the hour after, as setHours reads both.
	const at = offsets.map((offset) => shown - offset).find((instant) => clockIn(timeZone, instant) === shown) ?? shown - offsets[0]!;
	return { at: new Date(at), weekday: wall.getUTCDay(), date: wall.getUTCDate(), ofMonth: new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() + 1, 0)).getUTCDate() };
}

function computeSimpleCronDueAt(job: PersistentRoomScheduleJob, now: Date): PersistentRoomScheduleDueOccurrenceResult {
	const cron = parseSimpleCron(job.schedule);
	if (!cron) {
		try {
			validateCronExpression(job.schedule);
			return { due: false, reason: "unsupported_cron_due_calculation" };
		} catch {
			return { due: false, reason: "invalid_daily_cron" };
		}
	}
	const createdAt = parseIsoDate(job.createdAt);
	if (!createdAt) return { due: false, reason: "invalid_daily_cron" };
	// A chosen day that passed more than a day ago is skipped, as a daily schedule never runs more than a day late: a
	// server that was off runs only the latest day, and only within a day. A monthly one waits a week, since the next is
	// a month off: the 1st may fall on a weekend with the computer off.
	const late = cron.month ? 7 : 1;
	// The latest occurrence at or before now, in the task's zone. Each day is set anew: a time a clock change skipped
	// today moves forward today only.
	let back = clockTimeOn(now, 0, cron, job.timeZone).at.getTime() > now.getTime() ? 1 : 0;
	while (back <= late && !comesOn(cron, clockTimeOn(now, -back, cron, job.timeZone))) back += 1;
	if (back > late) return { due: false, reason: "not_due" };
	const candidate = clockTimeOn(now, -back, cron, job.timeZone).at;
	if (candidate.getTime() < createdAt.getTime()) return { due: false, reason: "not_due" };
	if ((cron.days || cron.month) && now.getTime() - candidate.getTime() >= late * DAY_MS) return { due: false, reason: "not_due" };
	return { due: true, dueAt: candidate.toISOString(), strategy: cron.month ? "simple_monthly_cron" : cron.days ? "simple_weekly_cron" : "simple_daily_cron" };
}

/**
 * True for an occurrence from before the task's start: one that waited while the task was given a new time or switched off
 * and on again. The due calculation never makes such an occurrence, so a run of it never runs. A task that comes once, or
 * every so many hours, starts with its first time.
 */
export function persistentRoomScheduleOccurrenceBeforeStart(job: PersistentRoomScheduleJob, dueAt: string | undefined): boolean {
	if (dueAt === undefined) return false;
	const due = parseIsoDate(dueAt), start = parseIsoDate(job.type === "cron" ? job.createdAt : job.nextRunAt);
	return due !== null && start !== null && due.getTime() < start.getTime();
}

export function computePersistentRoomScheduleDueOccurrence(
	job: PersistentRoomScheduleJob,
	input: { now?: Date } = {},
): PersistentRoomScheduleDueOccurrenceResult {
	if (!job.enabled) return { due: false, reason: "disabled" };
	const now = normalizeNow(input.now);
	if (job.type === "once") {
		if (!job.nextRunAt) return { due: false, reason: "missing_nextRunAt" };
		const nextRunAt = parseIsoDate(job.nextRunAt);
		if (!nextRunAt) return { due: false, reason: "invalid_nextRunAt" };
		if (nextRunAt.getTime() > now.getTime()) return { due: false, reason: "not_due" };
		return { due: true, dueAt: nextRunAt.toISOString(), strategy: "once_nextRunAt" };
	}
	if (job.type === "interval") {
		if (!job.nextRunAt) return { due: false, reason: "missing_nextRunAt" };
		const anchor = parseIsoDate(job.nextRunAt);
		if (!anchor) return { due: false, reason: "invalid_nextRunAt" };
		const intervalMs = parseDuration(job.schedule);
		if (!intervalMs) return { due: false, reason: "invalid_interval" };
		if (now.getTime() < anchor.getTime()) return { due: false, reason: "not_due" };
		const occurrenceIndex = Math.floor((now.getTime() - anchor.getTime()) / intervalMs);
		const dueAt = new Date(anchor.getTime() + occurrenceIndex * intervalMs);
		return { due: true, dueAt: dueAt.toISOString(), strategy: "interval_anchor" };
	}
	if (job.type === "cron") return computeSimpleCronDueAt(job, now);
	return { due: false, reason: "unsupported_cron_due_calculation" };
}

function canonicalDuration(value: string): string {
	const match = value.trim().toLowerCase().match(/^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/);
	if (!match) throw new Error(`Invalid interval "${value}". Use examples like "1h", "30m", or "2 days".`);
	const unit = match[2][0];
	return `${Number(match[1])}${unit}`;
}

function parseClock(raw: string): { hour: number; minute: number } | null {
	const match = raw.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?$/);
	if (!match) return null;
	let hour = Number(match[1]);
	const minute = Number(match[2] ?? 0);
	if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) return null;
	const suffix = match[3]?.replace(/\./g, "");
	if (suffix === "pm" && hour < 12) hour += 12;
	if (suffix === "am" && hour === 12) hour = 0;
	if (hour < 0 || hour > 23) return null;
	return { hour, minute };
}

function resolveOnce(raw: string, now: Date): string {
	const lower = raw.toLowerCase().trim();
	const relative = lower.match(/^\+\s*(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/);
	if (relative) {
		const ms = parseDuration(`${relative[1]}${relative[2]}`);
		if (!ms) throw new Error(`Invalid relative time "${raw}".`);
		return new Date(now.getTime() + ms).toISOString();
	}
	const tomorrow = lower.match(/^tomorrow(?:\s+at)?\s+(.+)$/);
	if (tomorrow) {
		const clock = parseClock(tomorrow[1]);
		if (!clock) throw new Error(`Invalid time "${tomorrow[1]}".`);
		const date = new Date(now);
		date.setDate(date.getDate() + 1);
		date.setHours(clock.hour, clock.minute, 0, 0);
		return date.toISOString();
	}
	const date = new Date(raw);
	if (Number.isNaN(date.getTime())) throw new Error(`Invalid one-shot schedule "${raw}". Use ISO, "+30m", or "tomorrow at 7".`);
	if (date.getTime() <= now.getTime()) throw new Error(`Scheduled time is in the past: ${date.toISOString()}.`);
	return date.toISOString();
}

function validateCronNumber(value: string, min: number, max: number): boolean {
	if (!/^\d+$/.test(value)) return false;
	const n = Number(value);
	return Number.isInteger(n) && n >= min && n <= max;
}

function validateCronFieldPart(part: string, min: number, max: number): boolean {
	if (!part) return false;
	const [base, step, extra] = part.split("/");
	if (extra !== undefined) return false;
	if (step !== undefined && (!validateCronNumber(step, 1, max) || Number(step) <= 0)) return false;
	if (base === "*") return true;
	if (base.includes("-")) {
		const [start, end, rangeExtra] = base.split("-");
		if (rangeExtra !== undefined) return false;
		if (!validateCronNumber(start, min, max) || !validateCronNumber(end, min, max)) return false;
		return Number(start) <= Number(end);
	}
	return validateCronNumber(base, min, max);
}

function validateCronField(field: string, min: number, max: number): boolean {
	return field.split(",").every((part) => validateCronFieldPart(part, min, max));
}

function validateCronExpression(expression: string): string {
	const normalized = expression.trim().replace(/\s+/g, " ");
	const fields = normalized.split(" ");
	if (fields.length !== 6) throw new Error(`Cron expression must have 6 fields including seconds, got ${fields.length}. Example: "0 0 7 * * *".`);
	const bounds: Array<[number, number]> = [[0, 59], [0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
	for (let i = 0; i < fields.length; i += 1) {
		const [min, max] = bounds[i];
		if (!validateCronField(fields[i], min, max)) throw new Error(`Invalid cron field ${i + 1}: "${fields[i]}".`);
	}
	return normalized;
}

export function parsePersistentRoomSchedule(scheduleRaw: unknown, typeRaw?: PersistentRoomScheduleType, input: { now?: Date } = {}): ParsedPersistentRoomSchedule {
	const raw = requireNonEmptyString(scheduleRaw, "schedule", MAX_SCHEDULE_LENGTH);
	const now = normalizeNow(input.now);
	const lower = raw.toLowerCase();
	if (typeRaw !== undefined && typeRaw !== "once" && typeRaw !== "interval" && typeRaw !== "cron") throw new Error(`invalid schedule type: ${String(typeRaw)}`);

	if (typeRaw === "interval") {
		const intervalMs = parseDuration(raw);
		if (!intervalMs) throw new Error(`Invalid interval "${raw}". Use examples like "1h", "30m", or "2 days".`);
		return { type: "interval", schedule: canonicalDuration(raw), intervalMs, nextRunAt: new Date(now.getTime() + intervalMs).toISOString() };
	}
	if (typeRaw === "once") {
		const schedule = resolveOnce(raw, now);
		return { type: "once", schedule, nextRunAt: schedule };
	}
	if (typeRaw === "cron") return { type: "cron", schedule: validateCronExpression(raw), nextRunAt: null };

	if (/^\+\s*\d+/.test(lower)) {
		const schedule = resolveOnce(raw, now);
		return { type: "once", schedule, nextRunAt: schedule };
	}
	if (/^in\s+\d+/.test(lower)) {
		const schedule = resolveOnce(lower.replace(/^in\s+/, "+"), now);
		return { type: "once", schedule, nextRunAt: schedule };
	}
	const every = lower.match(/^every\s+(\d+\s*)?(second|seconds|minute|minutes|hour|hours|day|days)$/);
	if (every) return parsePersistentRoomSchedule(`${every[1]?.trim() || "1"}${every[2][0]}`, "interval", { now });
	if (lower === "hourly" || lower === "every hour") return parsePersistentRoomSchedule("1h", "interval", { now });
	if (lower === "daily" || lower === "every day") return parsePersistentRoomSchedule("0 0 0 * * *", "cron", { now });
	const daily = lower.match(/^(?:daily|every day|every morning)(?:\s+at)?\s+(.+)$/);
	if (daily) {
		const clock = parseClock(daily[1]);
		if (clock) return parsePersistentRoomSchedule(`0 ${clock.minute} ${clock.hour} * * *`, "cron", { now });
	}
	if (raw.trim().split(/\s+/).length === 6) return parsePersistentRoomSchedule(raw, "cron", { now });
	if (parseDuration(raw)) return parsePersistentRoomSchedule(raw, "interval", { now });
	const schedule = resolveOnce(raw, now);
	return { type: "once", schedule, nextRunAt: schedule };
}

function refuseUnrunnableSchedule(parsed: ParsedPersistentRoomSchedule): void {
	if (!persistentRoomScheduleCanRun(parsed.type, parsed.schedule)) throw Object.assign(new Error(SCHEDULE_PATTERN_CANNOT_RUN_SENTENCE), { code: SCHEDULE_PATTERN_CANNOT_RUN_CODE });
}

function generateScheduleJobId(existingIds: Set<string>): string {
	for (let attempt = 0; attempt < 20; attempt += 1) {
		const id = `sched_${crypto.randomUUID().replace(/-/g, "")}`;
		if (!existingIds.has(id)) return id;
	}
	throw new Error("could not allocate unique schedule job id");
}

function findJobIndex(store: PersistentRoomScheduleStore, selector: PersistentRoomScheduleJobSelector): number {
	const jobId = String(selector.jobId ?? "").trim();
	if (jobId) {
		const index = store.jobs.findIndex((job) => job.id === jobId);
		if (index >= 0) return index;
		throw new Error(`Scheduled prompt not found: ${jobId}.`);
	}
	const name = String(selector.name ?? "").trim().toLowerCase();
	if (!name) throw new Error("jobId or name is required");
	const matches = store.jobs.map((job, index) => ({ job, index })).filter(({ job }) => job.name.toLowerCase() === name);
	if (matches.length === 1) return matches[0].index;
	if (matches.length > 1) throw new Error(`Multiple scheduled prompts are named "${selector.name}". List jobs and use the ID.`);
	throw new Error(`Scheduled prompt not found: ${selector.name}.`);
}

export function addPersistentRoomScheduleJob(roomIdRaw: unknown, input: AddPersistentRoomScheduleJobInput): PersistentRoomScheduleJob {
	const roomId = validatePersistentRoomScheduleRoomId(roomIdRaw);
	const store = readPersistentRoomScheduleStore(roomId);
	const requestId = input.requestId === undefined ? undefined : requireRequestId(input.requestId);
	const sender = requestId === undefined ? undefined : input.sender ?? "unknown";
	const now = normalizeNow(input.now);
	// The same Create again from the same sender, after its answer was lost: the job it made, as it is now, so one Create
	// never makes two that run, and a change saved to it meanwhile stays. Its job moved or deleted since, it makes none.
	// Another sender's id, or one a shared server can't name, is a new Create's.
	if (requestId !== undefined && sender !== undefined && sender !== "unknown") {
		const record = (store.creates ?? []).find((one) => one.requestId === requestId && sameSender(one.by, sender));
		const made = store.jobs.find((job) => (record ? job.id === record.jobId : job.requestId === requestId && sameSender(job.setUpBy ?? "local", sender)));
		if (made) return made;
		if (record) throw Object.assign(new Error("Scheduled prompt already created, then moved or deleted."), { code: SCHEDULE_CREATED_THEN_GONE_CODE });
	}
	const parsed = parsePersistentRoomSchedule(input.schedule, input.type, { now });
	if (input.refuseUnrunnable) refuseUnrunnableSchedule(parsed);
	const createdAt = now.toISOString();
	const job: PersistentRoomScheduleJob = {
		id: generateScheduleJobId(new Set(store.jobs.map((existing) => existing.id))),
		name: input.name === undefined ? `scheduled-${store.jobs.length + 1}` : requireNonEmptyString(input.name, "job name", MAX_NAME_LENGTH),
		enabled: input.enabled === undefined ? true : input.enabled === true,
		type: parsed.type,
		schedule: parsed.schedule,
		prompt: requireNonEmptyString(input.prompt, "prompt"),
		createdAt,
		updatedAt: createdAt,
		lastRunAt: null,
		lastStatus: null,
		lastError: null,
		nextRunAt: parsed.nextRunAt,
		...(input.setUpBy === undefined ? {} : { setUpBy: { person: input.setUpBy.person, space: input.setUpBy.space } }),
		...(input.tellOnlyNew ? { tellOnlyNew: true } : {}),
		...(input.memoryOff ? { memoryOff: true } : {}),
		...(parsed.type === "cron" && input.timeZone !== undefined ? zoneKept(input.timeZone) : {}),
		...(requestId === undefined ? {} : { requestId }),
	};
	store.jobs.push(job);
	if (requestId !== undefined && sender !== undefined && sender !== "unknown") store.creates = keptCreates([...(store.creates ?? []), { requestId, by: sender, at: createdAt, jobId: job.id }], now);
	writePersistentRoomScheduleStore(store);
	return job;
}

function sameSender(by: ScheduleSetter | "local" | "unknown", sender: ScheduleSender): boolean {
	if (by === "unknown" || sender === "unknown") return false;
	if (by === "local" || sender === "local") return by === sender;
	return by.person === sender.person && by.space === sender.space;
}

/**
 * The records a room keeps: none older than CREATE_RECORD_KEEP_MS, and past CREATE_RECORD_CAP the oldest go first, but
 * never one younger than CREATE_RECORD_RETRY_MS, inside which a window may still send its Create again.
 */
function keptCreates(creates: PersistentRoomScheduleCreateRecord[], now: Date): PersistentRoomScheduleCreateRecord[] {
	const age = (record: PersistentRoomScheduleCreateRecord) => now.getTime() - Date.parse(record.at);
	const kept = creates.filter((record) => age(record) <= CREATE_RECORD_KEEP_MS).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
	let over = kept.length - CREATE_RECORD_CAP;
	return kept.filter((record) => {
		if (over <= 0 || age(record) <= CREATE_RECORD_RETRY_MS) return true;
		over -= 1;
		return false;
	});
}

/**
 * Writes down in the room's own list that a one-time task had its turn. Its run says so too, but lies in another folder: without
 * that folder, as after a move to a new computer, a mail would go out a second time.
 */
export function markPersistentRoomOnceJobRan(roomIdRaw: unknown, jobId: string, dueAt: string): void {
	const store = readPersistentRoomScheduleStore(roomIdRaw);
	const job = store.jobs.find((each) => each.id === jobId);
	if (!job || job.type !== "once" || parseIsoDate(job.nextRunAt)?.toISOString() !== dueAt || job.hadTurnAt === dueAt) return;
	job.hadTurnAt = dueAt;
	writePersistentRoomScheduleStore(store);
}

/** Whether the room's own list says that this one-time task had its turn. */
export const onceJobRan = (job: PersistentRoomScheduleJob, dueAt: string): boolean => job.type === "once" && job.hadTurnAt === dueAt;

export function updatePersistentRoomScheduleJob(roomIdRaw: unknown, selector: PersistentRoomScheduleJobSelector, input: UpdatePersistentRoomScheduleJobInput): PersistentRoomScheduleJob {
	const roomId = validatePersistentRoomScheduleRoomId(roomIdRaw);
	const store = readPersistentRoomScheduleStore(roomId);
	const index = findJobIndex(store, selector);
	const current = store.jobs[index];
	refuseIfChangedSince(current, input.unchangedSince);
	const now = normalizeNow(input.now);
	const patch: Partial<PersistentRoomScheduleJob> = {};
	if (input.name !== undefined) patch.name = requireNonEmptyString(input.name, "job name", MAX_NAME_LENGTH);
	if (input.prompt !== undefined) patch.prompt = requireNonEmptyString(input.prompt, "prompt");
	if (input.enabled !== undefined) patch.enabled = input.enabled === true;
	if (input.switchOnIfMissed && current.type === "once" && !current.enabled && current.lastStatus === "missed") patch.enabled = true;
	// Switched on again, it starts from now, as a new one does: every so many hours is counted from here, and no time that
	// passed while it was off is made up for.
	const startsAgain = patch.enabled === true && !current.enabled;
	if (startsAgain) {
		patch.createdAt = now.toISOString();
		if (current.type === "interval") patch.nextRunAt = parsePersistentRoomSchedule(current.schedule, "interval", { now }).nextRunAt;
	}
	if (input.tellOnlyNew !== undefined) patch.tellOnlyNew = input.tellOnlyNew ? true : undefined;
	if (input.memoryOff !== undefined) patch.memoryOff = input.memoryOff ? true : undefined;
	if (input.schedule !== undefined || input.type !== undefined) {
		const parsed = parsePersistentRoomSchedule(input.schedule ?? current.schedule, input.type ?? current.type, { now });
		const timeZone = parsed.type !== "cron" ? undefined : input.timeZone === undefined ? current.timeZone : zoneKept(input.timeZone).timeZone;
		// The same hour in another zone is another time.
		const zoneChanged = parsed.type === "cron" && (timeZone ?? serverTimeZone()) !== (current.timeZone ?? serverTimeZone());
		const timingChanged = parsed.type !== current.type || parsed.schedule !== current.schedule || zoneChanged;
		// A pattern saved before the refusal stays editable as long as it is sent back unchanged.
		if (input.refuseUnrunnable && timingChanged) refuseUnrunnableSchedule(parsed);
		// createdAt fences cron occurrences, as restoring an archived room moves it: a task given a new time
		// never runs late for one that had passed before the change. The same days written another way (the
		// Weekly form sends 1-5 back as 1,2,3,4,5) are no change.
		if (timingChanged && parsed.type === "cron" && (zoneChanged || !sameTiming(current.type === "cron" ? parseSimpleCron(current.schedule) : null, parseSimpleCron(parsed.schedule)))) patch.createdAt = now.toISOString();
		patch.type = parsed.type;
		patch.schedule = parsed.schedule;
		patch.timeZone = timeZone;
		// Saved with its hours as they were, it keeps its rhythm, and a run that waits stays good.
		if (parsed.type !== "interval" || timingChanged || startsAgain) patch.nextRunAt = parsed.nextRunAt;
	}
	// A new time, or a switch on or off, ends what the old time missed: only an archived one-time task's first new time
	// switches it on by this mark, so one switched off since stays off.
	if (current.lastStatus === "missed" && (input.enabled !== undefined || input.schedule !== undefined || input.type !== undefined)) {
		patch.lastStatus = null;
		patch.lastError = null;
	}
	if (input.setUpBy !== undefined) patch.setUpBy = { person: input.setUpBy.person, space: input.setUpBy.space };
	patch.updatedAt = now.toISOString();
	store.jobs[index] = { ...current, ...patch };
	writePersistentRoomScheduleStore(store);
	return store.jobs[index];
}

export function setPersistentRoomScheduleJobEnabled(roomId: unknown, selector: PersistentRoomScheduleJobSelector, enabled: boolean, input: { now?: Date } = {}): PersistentRoomScheduleJob {
	return updatePersistentRoomScheduleJob(roomId, selector, { enabled, now: input.now });
}

function requireRequestId(value: string): string {
	if (!REQUEST_ID_PATTERN.test(value)) throw new Error("invalid schedule request id");
	return value;
}

function refuseIfChangedSince(job: PersistentRoomScheduleJob, unchangedSince: string | undefined): void {
	if (unchangedSince !== undefined && job.updatedAt !== unchangedSince) throw Object.assign(new Error("Scheduled prompt changed since it was read."), { code: SCHEDULE_CHANGED_SINCE_CODE });
}

/** `unchangedSince`: the `updatedAt` the caller saw; a task changed since is kept, as a move must not delete what it didn't copy. */
export function removePersistentRoomScheduleJob(roomIdRaw: unknown, selector: PersistentRoomScheduleJobSelector, input: { unchangedSince?: string } = {}): PersistentRoomScheduleJob {
	const roomId = validatePersistentRoomScheduleRoomId(roomIdRaw);
	const store = readPersistentRoomScheduleStore(roomId);
	const index = findJobIndex(store, selector);
	refuseIfChangedSince(store.jobs[index], input.unchangedSince);
	const [removed] = store.jobs.splice(index, 1);
	writePersistentRoomScheduleStore(store);
	return removed;
}
