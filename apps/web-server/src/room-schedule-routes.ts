import type { FastifyRequest } from "fastify";

import { validatePersistentAgentId, getPersistentAgentStatus, isPersistentAgentArchived } from "./persistent-agents.js";
import { settledRoomStatus } from "./room-status.js";
import { browserSafeDiagnosticText } from "./status-diagnostics.js";
import { type BackgroundRunRecord, type BackgroundRunStatus, listBackgroundRunsWithNewestPerSchedule, runMoment, scheduledRunsBetween } from "./background-runs.js";
import { buildPersistentRoomBackgroundRunsResponse, projectPersistentRoomBackgroundRun } from "./persistent-room-background-run-history.js";
import { type AddPersistentRoomScheduleJobInput, type UpdatePersistentRoomScheduleJobInput, type PersistentRoomScheduleJob, type PersistentRoomScheduleSummary, type PersistentRoomScheduleType, SCHEDULE_CHANGED_SINCE_CODE, SCHEDULE_CREATED_THEN_GONE_CODE, SCHEDULE_PATTERN_CANNOT_RUN_CODE, type ScheduleSender, listPersistentRoomScheduleJobs, summarizePersistentRoomScheduleJobs, addPersistentRoomScheduleJob, updatePersistentRoomScheduleJob, removePersistentRoomScheduleJob } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { remindsOf } from "./room-jobs/reminder-words.js";
import { requestIdOf } from "./memory-entries-api.js";
import { readScheduledPromptBackgroundRunAnswer } from "./scheduled-prompt-background-artifacts.js";
import { listedRoomsFor } from "./room-routes.js";
import { app } from "./server-app.js";
import { roomModelsPayload } from "./ai-models.js";
import { isSharedServer, roomRoleOf, roomSharingOf, serverHooks } from "./server-hooks.js";
import { pagePerson, sendersFor } from "./room-live-sessions.js";
import { lastMessageFor, writersFor } from "./room-last-message.js";
import { offerFate } from "./room-offer-created.js";
import { lookOfRoom } from "./room-look-store.js";
import { waitsOf } from "./room-waits.js";
import { answerScheduledQuestion, NOT_YOURS_TO_ALLOW, notNowScheduledQuestion, scheduledQuestionsOf, type ScheduledAnswerer, type ScheduledAnswerOutcome } from "./scheduled-run-questions.js";
import { type AlsoAllowedSite, addAlsoAllowedSite, dropAlsoAllowedSite, sameSite } from "./room-box/also-allowed.js";
import { lookForDueTasksNow } from "./schedule-soon.js";
import { listRoomJobs } from "./room-jobs/jobs-store.js";
import { allowClosedSites, dueAndNotBegun, runTaskNow, sitesOpenedBefore, stillClosed } from "./scheduled-task-now.js";
import { skippedWhileAway } from "./scheduled-skipped.js";
import { dueReminders, dueRemindersNow, putOffReminder, tickReminder } from "./due-reminders.js";
import type { MessageSender } from "./thread-items-by-id.js";

const PERSISTENT_ROOM_SCHEDULE_MANAGEMENT_PROMPT_MAX_LENGTH = 20_000;

const PERSISTENT_ROOM_SCHEDULE_MANAGEMENT_NOTICE = "Enabled schedules can run as background room work when due while the web server is running. The room must be idle and safe; otherwise the run is deferred or blocked.";

const PERSISTENT_ROOM_SCHEDULE_JOB_ID_PATTERN = /^sched_[a-f0-9]{32}$/;

// On a shared server no room learns and a run can go through an open room, so a task has neither choice there: both fields are refused as unknown.
const SCHEDULE_CHOICE_FIELDS = ["tellOnlyNew", "memoryOff"] as const;

function scheduleFields(): Set<string> {
	return new Set(["name", "type", "schedule", "prompt", "enabled", "timeZone", ...(isSharedServer() ? [] : [...SCHEDULE_CHOICE_FIELDS, "openSites"])]);
}

const PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_DEFAULT_LIMIT = 50;

const PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_MAX_LIMIT = 200;

const PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_SCHEDULE_ID_MAX_LENGTH = 120;

const ANSWER_LINE_LENGTH = 220;

const BACKGROUND_RUN_STATUSES: readonly BackgroundRunStatus[] = ["queued", "running", "deferred", "blocked", "succeeded", "failed", "cancelled"];

type PersistentRoomScheduleCreateRequest = Pick<AddPersistentRoomScheduleJobInput, "name" | "type" | "schedule" | "prompt" | "enabled" | "tellOnlyNew" | "memoryOff" | "timeZone" | "requestId">;

type PersistentRoomSchedulePatchRequest = Pick<UpdatePersistentRoomScheduleJobInput, "name" | "type" | "schedule" | "prompt" | "enabled" | "switchOnIfMissed" | "tellOnlyNew" | "memoryOff" | "timeZone">;

/** A job as one person reads it: who set it up by the name the conversation shows them, never the stored ids. */
type ShownScheduleJob = Omit<PersistentRoomScheduleJob, "setUpBy" | "requestId"> & { setUpBy?: MessageSender; offer?: string };

type PersistentRoomScheduleManagementResponse = {
	roomId: string;
	executionEnabled: false;
	managementOnly: true;
	notice: string;
	job?: ShownScheduleJob;
	removed?: ShownScheduleJob;
	jobs: ShownScheduleJob[];
	summary: PersistentRoomScheduleSummary;
	timeZone: string;
};

// The zone the due calculation reads daily and weekly times in: the server process's own.
function serverTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function persistentRoomScheduleManagementHttpError(message: string, statusCode: number, body?: Record<string, unknown>): Error {
	const error = new Error(message);
	(error as any).statusCode = statusCode;
	(error as any).body = { error: message, ...(body ?? {}) };
	return error;
}

function requirePersistentRoomScheduleManagementBody(body: unknown): Record<string, unknown> {
	if (!body || typeof body !== "object" || Array.isArray(body)) {
		throw persistentRoomScheduleManagementHttpError("request body must be an object", 400);
	}
	return body as Record<string, unknown>;
}

function rejectUnknownPersistentRoomScheduleFields(body: Record<string, unknown>, allowedFields: Set<string>): void {
	const unknownFields = Object.keys(body).filter((field) => !allowedFields.has(field));
	if (unknownFields.length > 0) {
		throw persistentRoomScheduleManagementHttpError(`unknown schedule request field${unknownFields.length === 1 ? "" : "s"}: ${unknownFields.join(", ")}`, 400);
	}
}

function hasPersistentRoomScheduleField(body: Record<string, unknown>, field: string): boolean {
	return Object.prototype.hasOwnProperty.call(body, field);
}

function parsePersistentRoomScheduleStringField(body: Record<string, unknown>, field: string, options: { required: boolean; maxLength?: number }): string | undefined {
	if (!hasPersistentRoomScheduleField(body, field)) {
		if (options.required) throw persistentRoomScheduleManagementHttpError(`${field} is required`, 400);
		return undefined;
	}
	const value = body[field];
	if (typeof value !== "string") throw persistentRoomScheduleManagementHttpError(`${field} must be a string`, 400);
	if (options.maxLength !== undefined && value.length > options.maxLength) {
		throw persistentRoomScheduleManagementHttpError(`${field} must be ${options.maxLength} characters or less`, 400);
	}
	return value;
}

function parsePersistentRoomScheduleTypeField(body: Record<string, unknown>): PersistentRoomScheduleType | undefined {
	if (!hasPersistentRoomScheduleField(body, "type")) return undefined;
	const value = body.type;
	if (value === "once" || value === "interval" || value === "cron") return value;
	throw persistentRoomScheduleManagementHttpError("type must be once, interval, or cron", 400);
}

function parsePersistentRoomScheduleBooleanField(body: Record<string, unknown>, field: "enabled" | "switchOnIfMissed" | (typeof SCHEDULE_CHOICE_FIELDS)[number]): boolean | undefined {
	if (!hasPersistentRoomScheduleField(body, field)) return undefined;
	const value = body[field];
	if (typeof value !== "boolean") throw persistentRoomScheduleManagementHttpError(`${field} must be a boolean`, 400);
	return value;
}

function parseScheduleChoices(body: Record<string, unknown>): Pick<PersistentRoomSchedulePatchRequest, (typeof SCHEDULE_CHOICE_FIELDS)[number]> {
	return Object.fromEntries(SCHEDULE_CHOICE_FIELDS.map((field) => [field, parsePersistentRoomScheduleBooleanField(body, field)]).filter(([, value]) => value !== undefined));
}

function parseScheduleTimeZone(body: Record<string, unknown>): { timeZone?: string } {
	const timeZone = parsePersistentRoomScheduleStringField(body, "timeZone", { required: false, maxLength: 64 });
	return timeZone === undefined ? {} : { timeZone };
}

/** The sites a task's window asks to open from now on: only ones the room's own conversation has opened before, and only from the computer, as every yes that lasts. */
function openSitesOf(req: FastifyRequest, roomId: string): AlsoAllowedSite[] {
	const asked = (req.body as { openSites?: unknown } | null)?.openSites;
	if (asked === undefined) return [];
	if (!Array.isArray(asked) || asked.length > 20) throw persistentRoomScheduleManagementHttpError("openSites must be a short list", 400);
	if (asked.length === 0) return [];
	if (!mayAllowSites(req, roomId)) throw persistentRoomScheduleManagementHttpError("Sites are allowed on the computer exxperts runs on.", 403);
	const offered = sitesOpenedBefore(roomId);
	return asked.map((one) => {
		const site = offered.find((each) => sameSite(each, { host: String((one as { host?: unknown } | null)?.host), port: Number((one as { port?: unknown } | null)?.port) }));
		if (!site) throw persistentRoomScheduleManagementHttpError("openSites holds a site this room hasn't opened", 400);
		return site;
	});
}

/** The sites first, then the task: where they can't be saved, no task runs that the page says wasn't saved. Where the task isn't, they close again. */
function savedWithSites<T>(roomId: string, sites: readonly AlsoAllowedSite[], save: () => T): T {
	const added: AlsoAllowedSite[] = [];
	try {
		for (const site of sites) if (addAlsoAllowedSite(roomId, site.host, site.port)) added.push(site);
		return save();
	} catch (error) {
		try {
			for (const { host, port } of added) dropAlsoAllowedSite(roomId, host, port);
		} catch { /* the person said yes to them */ }
		throw error;
	}
}

/** Whether this person, on this device, may put a site on the room's list. */
function mayAllowSites(req: FastifyRequest, roomId: string): boolean {
	const by = answererOf(req, roomId);
	return !isSharedServer() && serverHooks().ignoresStoredWorkspaceSettings?.() !== true && by.device === "computer" && by.role !== "member";
}

function parsePersistentRoomScheduleCreateBody(bodyRaw: unknown): PersistentRoomScheduleCreateRequest {
	const body = requirePersistentRoomScheduleManagementBody(bodyRaw);
	rejectUnknownPersistentRoomScheduleFields(body, new Set([...scheduleFields(), "requestId"]));
	const requestId = requestIdOf(body.requestId);
	return {
		name: parsePersistentRoomScheduleStringField(body, "name", { required: true }),
		type: parsePersistentRoomScheduleTypeField(body),
		schedule: parsePersistentRoomScheduleStringField(body, "schedule", { required: true }),
		prompt: parsePersistentRoomScheduleStringField(body, "prompt", { required: true, maxLength: PERSISTENT_ROOM_SCHEDULE_MANAGEMENT_PROMPT_MAX_LENGTH }),
		enabled: parsePersistentRoomScheduleBooleanField(body, "enabled"),
		...parseScheduleTimeZone(body),
		...parseScheduleChoices(body),
		...(requestId === undefined ? {} : { requestId }),
	};
}

function parsePersistentRoomSchedulePatchBody(bodyRaw: unknown): PersistentRoomSchedulePatchRequest {
	const body = requirePersistentRoomScheduleManagementBody(bodyRaw);
	rejectUnknownPersistentRoomScheduleFields(body, new Set([...scheduleFields(), "switchOnIfMissed"]));
	if (Object.keys(body).length === 0) throw persistentRoomScheduleManagementHttpError("schedule patch body must include at least one supported field", 400);
	const patch: PersistentRoomSchedulePatchRequest = {};
	const name = parsePersistentRoomScheduleStringField(body, "name", { required: false });
	if (name !== undefined) patch.name = name;
	const type = parsePersistentRoomScheduleTypeField(body);
	if (type !== undefined) patch.type = type;
	const schedule = parsePersistentRoomScheduleStringField(body, "schedule", { required: false });
	if (schedule !== undefined) patch.schedule = schedule;
	const prompt = parsePersistentRoomScheduleStringField(body, "prompt", { required: false, maxLength: PERSISTENT_ROOM_SCHEDULE_MANAGEMENT_PROMPT_MAX_LENGTH });
	if (prompt !== undefined) patch.prompt = prompt;
	const enabled = parsePersistentRoomScheduleBooleanField(body, "enabled");
	if (enabled !== undefined) patch.enabled = enabled;
	if (parsePersistentRoomScheduleBooleanField(body, "switchOnIfMissed")) patch.switchOnIfMissed = true;
	return { ...patch, ...parseScheduleTimeZone(body), ...parseScheduleChoices(body) };
}

function parsePersistentRoomScheduleJobId(rawJobId: unknown): string {
	const jobId = String(rawJobId ?? "").trim();
	if (!PERSISTENT_ROOM_SCHEDULE_JOB_ID_PATTERN.test(jobId)) throw persistentRoomScheduleManagementHttpError(`invalid schedule job id: ${jobId || "(empty)"}`, 400);
	return jobId;
}

function getPersistentRoomScheduleManagementRoomId(idRaw: string): string {
	let id: string;
	try {
		id = validatePersistentAgentId(idRaw);
	} catch (error) {
		throw persistentRoomScheduleManagementHttpError((error as Error).message, 400);
	}
	const status = settledRoomStatus(id);
	if (!status.exists) throw persistentRoomScheduleManagementHttpError(`persistent agent not found: ${id}`, 404);
	if (isPersistentAgentArchived(status)) {
		throw persistentRoomScheduleManagementHttpError(`persistent agent is archived: ${id}`, 410, { status: "archived", agentId: id, archivedAt: status.archivedAt });
	}
	return id;
}

/**
 * The jobs as this request's person reads them: in a room shared with others,
 * each with who set it up, as the conversation names that person to them
 * (sendersFor: "you", a name, someone else or someone who has left); anywhere
 * else, and for a setter that can't be read, none. The stored ids never leave,
 * nor on a shared server the id of the Create that made a job.
 */
function jobsShownTo(req: FastifyRequest, roomId: string): (jobs: readonly PersistentRoomScheduleJob[]) => ShownScheduleJob[] {
	const shared = roomSharingOf(req, roomId).sharing?.withOthers === true;
	let reader: ReturnType<NonNullable<ReturnType<typeof serverHooks>["roomPerson"]>>;
	try {
		reader = serverHooks().roomPerson?.(req);
	} catch {
		reader = undefined;
	}
	const senderOf = sendersFor(reader);
	// The card of a chat finds the task it made by its own Create, also once that task was changed.
	const offerOf = (requestId: string | undefined) => (!isSharedServer() && requestId?.startsWith("offer-") ? { offer: requestId } : {});
	return (jobs) => jobs.map(({ setUpBy, requestId, ...stored }) => ({ ...stored, ...offerOf(requestId), setUpBy })).map(({ setUpBy, ...job }) => (shared && setUpBy !== undefined && setUpBy !== "unknown" ? { ...job, setUpBy: senderOf(setUpBy) } : job));
}

function buildPersistentRoomScheduleManagementResponse(req: FastifyRequest, roomId: string, result: { job?: PersistentRoomScheduleJob; removed?: PersistentRoomScheduleJob } = {}): PersistentRoomScheduleManagementResponse {
	const jobs = listPersistentRoomScheduleJobs(roomId);
	const shown = jobsShownTo(req, roomId);
	return {
		roomId,
		executionEnabled: false,
		managementOnly: true,
		notice: PERSISTENT_ROOM_SCHEDULE_MANAGEMENT_NOTICE,
		...(result.job ? { job: shown([result.job])[0] } : {}),
		...(result.removed ? { removed: shown([result.removed])[0] } : {}),
		jobs: shown(jobs),
		summary: summarizePersistentRoomScheduleJobs(jobs),
		timeZone: serverTimeZone(),
	};
}

function persistentRoomScheduleManagementErrorReply(reply: any, error: unknown) {
	const explicitBody = (error as any)?.body;
	const explicitStatus = (error as any)?.statusCode;
	if (explicitStatus && explicitBody) return reply.code(explicitStatus).send(explicitBody);
	const message = error instanceof Error ? error.message : String(error);
	if ((error as { code?: unknown } | null)?.code === SCHEDULE_PATTERN_CANNOT_RUN_CODE) return reply.code(400).send({ error: message });
	if ((error as { code?: unknown } | null)?.code === SCHEDULE_CHANGED_SINCE_CODE) return reply.code(409).send({ error: message, code: SCHEDULE_CHANGED_SINCE_CODE });
	if ((error as { code?: unknown } | null)?.code === SCHEDULE_CREATED_THEN_GONE_CODE) return reply.code(409).send({ error: message, code: SCHEDULE_CREATED_THEN_GONE_CODE });
	if (/Scheduled prompt not found/i.test(message)) return reply.code(404).send({ error: message });
	if (/failed to read persistent room schedule store|invalid persistent room schedule store|unsupported persistent room schedule store version|persistent room schedule store room id mismatch|invalid persistent room schedule job/i.test(message)) {
		return reply.code(500).send({ error: browserSafeDiagnosticText(message) });
	}
	if (/is required|must be|invalid schedule|Invalid .*schedule|Invalid interval|Invalid relative time|Invalid time|Cron expression|Invalid cron field|Scheduled time is in the past|could not allocate unique schedule job id/i.test(message)) {
		return reply.code(400).send({ error: message });
	}
	return reply.code(500).send({ error: browserSafeDiagnosticText(message) });
}

function parseOptionalPersistentRoomBackgroundRunScheduleId(value: unknown): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") throw persistentRoomScheduleManagementHttpError("scheduleId must be a string", 400);
	const scheduleId = value.trim();
	if (!scheduleId) throw persistentRoomScheduleManagementHttpError("scheduleId must be a non-empty string", 400);
	if (scheduleId.length > PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_SCHEDULE_ID_MAX_LENGTH) {
		throw persistentRoomScheduleManagementHttpError(`scheduleId must be ${PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_SCHEDULE_ID_MAX_LENGTH} characters or less`, 400);
	}
	return scheduleId;
}

function parseOptionalPersistentRoomBackgroundRunStatus(value: unknown): BackgroundRunStatus | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") throw persistentRoomScheduleManagementHttpError("status must be a string", 400);
	const status = value.trim();
	if (!BACKGROUND_RUN_STATUSES.includes(status as BackgroundRunStatus)) {
		throw persistentRoomScheduleManagementHttpError(`status must be one of: ${BACKGROUND_RUN_STATUSES.join(", ")}`, 400);
	}
	return status as BackgroundRunStatus;
}

function parsePersistentRoomBackgroundRunHistoryLimit(value: unknown): number {
	if (value === undefined || value === null) return PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_DEFAULT_LIMIT;
	if (typeof value !== "string") throw persistentRoomScheduleManagementHttpError("limit must be a positive integer", 400);
	const text = value.trim();
	if (!/^\d+$/.test(text)) throw persistentRoomScheduleManagementHttpError("limit must be a positive integer", 400);
	const limit = Number(text);
	if (!Number.isSafeInteger(limit) || limit <= 0) throw persistentRoomScheduleManagementHttpError("limit must be a positive integer", 400);
	if (limit > PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_MAX_LIMIT) {
		throw persistentRoomScheduleManagementHttpError(`limit must be ${PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_MAX_LIMIT} or less`, 400);
	}
	return limit;
}

function parsePersistentRoomBackgroundRunHistoryQuery(queryRaw: unknown): { scheduleId?: string; status?: BackgroundRunStatus; limit: number } {
	const query = (queryRaw ?? {}) as Record<string, unknown>;
	const scheduleId = parseOptionalPersistentRoomBackgroundRunScheduleId(query.scheduleId);
	const status = parseOptionalPersistentRoomBackgroundRunStatus(query.status);
	return {
		...(scheduleId ? { scheduleId } : {}),
		...(status ? { status } : {}),
		limit: parsePersistentRoomBackgroundRunHistoryLimit(query.limit),
	};
}

app.get("/api/persistent-agents/:id/status", async (req, reply) => {
	const rawId = String((req.params as any).id ?? "").trim();
	let id: string;
	try {
		id = validatePersistentAgentId(rawId);
	} catch (e) {
		return reply.code(400).send({ error: (e as Error).message });
	}
	const status = getPersistentAgentStatus(id);
	if (!status.exists) return reply.code(404).send({ error: `persistent agent not found: ${id}` });
	if (isPersistentAgentArchived(status)) return reply.code(410).send({ error: `persistent agent is archived: ${id}`, status: "archived", agentId: id, archivedAt: status.archivedAt });
	const { lastMessage, ...said } = status;
	return { ...said, ...lookOfRoom(id), ...(lastMessage ? { lastMessage: lastMessageFor(id, lastMessage, writersFor(req), offerFate) } : {}), models: roomModelsPayload(id), ...waitsOf(id, req, status.activeThread?.threadId), ...roomSharingOf(req, id) };
});

app.get("/api/persistent-agents/:id/background-runs", async (req, reply) => {
	try {
		const id = getPersistentRoomScheduleManagementRoomId(String((req.params as any).id ?? "").trim());
		const filters = parsePersistentRoomBackgroundRunHistoryQuery(req.query);
		const history = listBackgroundRunsWithNewestPerSchedule({
			scope: { kind: "persistent-room", roomId: id },
			...(filters.status ? { status: filters.status } : {}),
			...(filters.scheduleId ? { schedulerJobId: filters.scheduleId } : {}),
			limit: filters.limit,
		});
		return buildPersistentRoomBackgroundRunsResponse(id, history.runs, filters, history.newestPerSchedule);
	} catch (e) {
		const explicitBody = (e as any)?.body;
		const explicitStatus = (e as any)?.statusCode;
		if (explicitStatus && explicitBody) return reply.code(explicitStatus).send(explicitBody);
		return reply.code(500).send({ error: browserSafeDiagnosticText(e instanceof Error ? e.message : String(e)) });
	}
});

app.get("/api/persistent-agents/:id/schedules", async (req, reply) => {
	const rawId = String((req.params as any).id ?? "").trim();
	let id: string;
	try {
		id = validatePersistentAgentId(rawId);
	} catch (e) {
		return reply.code(400).send({ error: (e as Error).message });
	}
	const status = settledRoomStatus(id);
	if (!status.exists) return reply.code(404).send({ error: `persistent agent not found: ${id}` });
	if (isPersistentAgentArchived(status)) return reply.code(410).send({ error: `persistent agent is archived: ${id}`, status: "archived", agentId: id, archivedAt: status.archivedAt });
	try {
		const jobs = listPersistentRoomScheduleJobs(id);
		return {
			roomId: id,
			executionEnabled: false,
			jobs: jobsShownTo(req, id)(jobs),
			summary: summarizePersistentRoomScheduleJobs(jobs),
			timeZone: serverTimeZone(),
			reminders: dueRemindersNow(id, jobs),
		};
	} catch (e) {
		return reply.code(500).send({ error: (e as Error).message });
	}
});

/** A finished run's answer as one line of plain words; undefined without one to show. */
function answerLine(run: BackgroundRunRecord | undefined): string | undefined {
	// On a shared server the room's chat alone decides which of its words a person reads.
	if (run?.status !== "succeeded" || isSharedServer()) return undefined;
	const text = readScheduledPromptBackgroundRunAnswer(run)?.text ?? "";
	return text.replace(/```[\s\S]*?```/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>|]|^\s*[-•]\s/gm, "").replace(/\s+/g, " ").trim().slice(0, ANSWER_LINE_LENGTH) || undefined;
}

/** How many of the newest runs are looked through for today's earlier ones. */
const EARLIER_RUNS_MAX = 100;

// Every task of every room this person may see, each with its newest run and those before it today: what the Scheduled page shows.
app.get("/api/scheduled-tasks", async (req) => {
	const rooms = (await listedRoomsFor(req)).filter((room) => room.exists);
	const newest = new Map<string, BackgroundRunRecord[]>(), earlier = new Map<string, BackgroundRunRecord[]>();
	if (rooms.some((room) => room.scheduleSummary?.totalCount)) {
		const listed = listBackgroundRunsWithNewestPerSchedule({ limit: EARLIER_RUNS_MAX }), dayAgo = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
		const each = (runs: readonly BackgroundRunRecord[], into: Map<string, BackgroundRunRecord[]>) => { for (const run of runs) if (run.scope.kind === "persistent-room") into.set(run.scope.roomId, [...(into.get(run.scope.roomId) ?? []), run]); };
		each(listed.newestPerSchedule, newest);
		each(listed.runs.filter((run) => run.createdAt > dayAgo && (run.status === "succeeded" || run.status === "failed") && !listed.newestPerSchedule.some((one) => one.runId === run.runId)), earlier);
	}
	return {
		timeZone: serverTimeZone(),
		rooms: rooms.map((room) => {
			const shown = { id: room.id, displayName: room.displayName, ...(room.temporary ? { temporary: true as const } : {}), lastUsedAt: room.lastUsedAt, ...waitsOf(room.id, req, room.activeThread?.threadId), ...roomSharingOf(req, room.id) };
			let jobs: PersistentRoomScheduleJob[];
			try {
				jobs = listPersistentRoomScheduleJobs(room.id);
			} catch (error) {
				// Only the error's kind: a parse error quotes the file, which holds her instructions.
				req.log.warn({ errName: error instanceof Error ? error.name : "Error", roomId: room.id }, "a room's scheduled tasks could not be read");
				return { room: shown, unread: true, jobs: [], runs: [] };
			}
			const runs = (newest.get(room.id) ?? []).filter((run) => jobs.some((job) => job.id === run.source.schedulerJobId));
			const due = Object.fromEntries(jobs.flatMap((job) => {
				const dueAt = dueAndNotBegun(room.id, job, runs.find((run) => run.source.schedulerJobId === job.id));
				return dueAt ? [[job.id, dueAt]] : [];
			}));
			const skipped = isSharedServer() ? {} : Object.fromEntries(jobs.flatMap((job) => {
				const was = due[job.id] ? undefined : skippedWhileAway(job, runs.find((run) => run.source.schedulerJobId === job.id));
				return was ? [[job.id, was]] : [];
			}));
			// Someone is looking: what is due begins now, not at the scheduler's next turn.
			if (Object.keys(due).length > 0) lookForDueTasksNow();
			const held = heldByRun(room.id);
			const heldOf = (run: BackgroundRunRecord) => (held.has(run.runId) ? { held: held.get(run.runId) } : {});
			return {
				room: shown,
				jobs: jobsShownTo(req, room.id)(jobs),
				runs: runs.map((run) => ({ ...projectPersistentRoomBackgroundRun(room.id, run), answer: answerLine(run), ...closedShown(req, room.id, run), ...heldOf(run) })),
				earlier: (earlier.get(room.id) ?? []).filter((run) => jobs.some((job) => job.id === run.source.schedulerJobId)).map((run) => ({ ...projectPersistentRoomBackgroundRun(room.id, run), ...heldOf(run) })),
				due,
				skipped,
				reminders: dueReminders(jobs, runs),
			};
		}),
	};
});

/** As far back as the calendar's page of a month goes, with the days around it. */
const PAST_DAYS_MAX = 45;

// What each task did on the days between, for the Scheduled page's calendar: when, and whether it finished. No words of it.
app.get("/api/scheduled-tasks/past", async (req, reply) => {
	const query = (req.query ?? {}) as Record<string, unknown>, from = Date.parse(String(query.from ?? "")), to = Date.parse(String(query.to ?? ""));
	if (!(from < to) || to - from > PAST_DAYS_MAX * 86_400_000) return reply.code(400).send({ error: `Choose at most ${PAST_DAYS_MAX} days.` });
	const rooms = (await listedRoomsFor(req)).filter((room) => room.exists && room.scheduleSummary?.totalCount);
	const jobs = new Map(rooms.map((room) => { try { return [room.id, new Set(listPersistentRoomScheduleJobs(room.id).map((job) => job.id))]; } catch { return [room.id, new Set<string>()]; } }));
	return {
		// The oldest first: the calendar gives a day the last word of it.
		runs: scheduledRunsBetween(from, to).flatMap((run) => {
			const jobId = run.source.schedulerJobId, at = runMoment(run);
			if (run.scope.kind !== "persistent-room" || !jobId || !jobs.get(run.scope.roomId)?.has(jobId) || (run.status !== "succeeded" && run.status !== "failed")) return [];
			return [{ runId: run.runId, roomId: run.scope.roomId, jobId, at: new Date(at).toISOString(), as: run.status === "succeeded" ? "done" : run.reason === "stopped_by_person" ? "no" : "bad" }];
		}),
	};
});

/** What became of the steps a run left for the person's yes (room-jobs/held-step.ts), the least settled one of each run. */
function heldByRun(roomId: string): Map<string, HeldStands> {
	const stands = new Map<string, HeldStands>(), order: readonly HeldStands[] = ["waits", "failed", "no", "done"];
	for (const job of isSharedServer() ? [] : listRoomJobs(roomId)) {
		if (!job.held || job.held.from) continue;
		const now: HeldStands = job.state === "done" ? "done" : job.state === "failed" ? "failed" : job.state === "stopped" ? "no" : "waits", other = stands.get(job.held.runId);
		if (!other || order.indexOf(now) < order.indexOf(other)) stands.set(job.held.runId, now);
	}
	return stands;
}
export type HeldStands = "waits" | "failed" | "no" | "done";

/** What a finished run couldn't open, and whether this person may allow it here; nothing on a shared server, where a room keeps no such list. */
function closedShown(req: FastifyRequest, roomId: string, run: BackgroundRunRecord): { closed?: { pages: number; sites: string[]; mayAllow: boolean } } {
	const closed = run.status === "succeeded" && !isSharedServer() ? stillClosed(roomId, run) : undefined;
	return closed ? { closed: { pages: closed.pages, sites: closed.sites.map(siteName), mayAllow: mayAllowSites(req, roomId) } } : {};
}

const siteName = ({ host, port }: AlsoAllowedSite): string => (port === 443 || port === 80 ? host : `${host}:${port}`);

// Starts a task now, beside its times.
app.post("/api/persistent-agents/:id/schedules/:jobId/run", async (req, reply) => {
	try {
		const id = getPersistentRoomScheduleManagementRoomId(String((req.params as any).id ?? "").trim());
		const run = runTaskNow(id, parsePersistentRoomScheduleJobId((req.params as any).jobId));
		return run ? { run: projectPersistentRoomBackgroundRun(id, run) } : reply.code(404).send({ error: "This task isn't here any more." });
	} catch (e) {
		return persistentRoomScheduleManagementErrorReply(reply, e);
	}
});

// A due reminder ticked off, its tick taken back, or put off to later.
app.post("/api/persistent-agents/:id/schedules/:jobId/reminder", async (req, reply) => {
	try {
		const id = getPersistentRoomScheduleManagementRoomId(String((req.params as any).id ?? "").trim());
		const jobId = parsePersistentRoomScheduleJobId((req.params as any).jobId);
		const body = requirePersistentRoomScheduleManagementBody(req.body);
		rejectUnknownPersistentRoomScheduleFields(body, new Set(["is", "at"]));
		const at = Date.parse(parsePersistentRoomScheduleStringField(body, "at", { required: true, maxLength: 40 })!);
		if (Number.isNaN(at) || !["done", "open", "later"].includes(String(body.is))) throw persistentRoomScheduleManagementHttpError("is must be done, open or later, with its time", 400);
		// A shared server's rooms are several people's: a tick there would be everybody's.
		const was = !isSharedServer() && (body.is === "later" ? putOffReminder(id, jobId, new Date(at).toISOString()) : tickReminder(id, jobId, new Date(at).toISOString(), body.is === "done"));
		return was ? { ok: true } : reply.code(404).send({ error: "This reminder isn't here any more." });
	} catch (e) {
		return persistentRoomScheduleManagementErrorReply(reply, e);
	}
});

// The sites a task's run couldn't open, allowed in its room from now on.
app.post("/api/persistent-agents/:id/scheduled-runs/:runId/allow-sites", async (req, reply) => {
	try {
		const id = getPersistentRoomScheduleManagementRoomId(String((req.params as any).id ?? "").trim());
		if (!mayAllowSites(req, id)) return reply.code(403).send({ error: "Sites are allowed on the computer exxperts runs on." });
		const sites = allowClosedSites(id, String((req.params as any).runId ?? ""));
		return sites ? { sites: sites.map(siteName) } : reply.code(404).send({ error: "This run isn't here any more." });
	} catch (e) {
		return persistentRoomScheduleManagementErrorReply(reply, e);
	}
});

// The sites a task's window may offer to open: those this room's conversation opened before.
app.get("/api/persistent-agents/:id/scheduled-sites", async (req, reply) => {
	try {
		const id = getPersistentRoomScheduleManagementRoomId(String((req.params as any).id ?? "").trim());
		return { sites: mayAllowSites(req, id) ? sitesOpenedBefore(id) : [] };
	} catch (e) {
		return persistentRoomScheduleManagementErrorReply(reply, e);
	}
});

// On a shared server the person who adds or changes a job is its setter, whose
// connectors its runs may use (the roomPerson slot); the desktop stamps none.
function setterOf(req: FastifyRequest): { setUpBy?: { person: string; space: string } } {
	const person = serverHooks().roomPerson?.(req);
	return person === undefined ? {} : { setUpBy: { person: person.person, space: person.space } };
}

// Who sends a Create, for its record: the desktop's one person, or a shared server's person, "unknown" where it can't name one.
function createSenderOf(req: FastifyRequest): ScheduleSender {
	const roomPerson = serverHooks().roomPerson;
	if (!roomPerson) return "local";
	try {
		const person = roomPerson(req);
		return person === undefined ? "unknown" : { person: person.person, space: person.space };
	} catch {
		return "unknown";
	}
}

app.post("/api/persistent-agents/:id/schedules", async (req, reply) => {
	try {
		const id = getPersistentRoomScheduleManagementRoomId(String((req.params as any).id ?? "").trim());
		const input = parsePersistentRoomScheduleCreateBody(req.body);
		const openSites = openSitesOf(req, id);
		const job = savedWithSites(id, openSites, () => addPersistentRoomScheduleJob(id, { ...input, refuseUnrunnable: true, ...setterOf(req), ...(input.requestId === undefined ? {} : { sender: createSenderOf(req) }) }));
		return reply.code(201).send(buildPersistentRoomScheduleManagementResponse(req, id, { job }));
	} catch (e) {
		return persistentRoomScheduleManagementErrorReply(reply, e);
	}
});

/** The version a write names in its query, `?unchangedSince=<updatedAt>`: the store refuses the write when the task changed since. */
function unchangedSinceOf(req: FastifyRequest): string | undefined {
	const unchangedSince = (req.query as { unchangedSince?: unknown } | undefined)?.unchangedSince;
	if (unchangedSince !== undefined && (typeof unchangedSince !== "string" || unchangedSince.length > 64)) throw persistentRoomScheduleManagementHttpError("unchangedSince must be a time", 400);
	return unchangedSince;
}

/** A card's change to a task switched off meanwhile, `?whileOn=true`: made, it would be told as changed and never come. Scheduled asks without it, where one that is off is edited and switched on. */
function refuseWhileOff(req: FastifyRequest, roomId: string, jobId: string): void {
	if ((req.query as { whileOn?: unknown } | undefined)?.whileOn !== "true") return;
	const job = listPersistentRoomScheduleJobs(roomId).find(({ id }) => id === jobId);
	if (job && !job.enabled) throw persistentRoomScheduleManagementHttpError(remindsOf(job.prompt) !== null ? "This reminder is switched off." : "This task is switched off.", 409, { code: "schedule_switched_off" });
}

app.patch("/api/persistent-agents/:id/schedules/:jobId", async (req, reply) => {
	try {
		const id = getPersistentRoomScheduleManagementRoomId(String((req.params as any).id ?? "").trim());
		const jobId = parsePersistentRoomScheduleJobId((req.params as any).jobId);
		const patch = parsePersistentRoomSchedulePatchBody(req.body);
		refuseWhileOff(req, id, jobId);
		const openSites = openSitesOf(req, id);
		const job = savedWithSites(id, openSites, () => updatePersistentRoomScheduleJob(id, { jobId }, { ...patch, unchangedSince: unchangedSinceOf(req), refuseUnrunnable: true, ...setterOf(req) }));
		return buildPersistentRoomScheduleManagementResponse(req, id, { job });
	} catch (e) {
		return persistentRoomScheduleManagementErrorReply(reply, e);
	}
});

app.delete("/api/persistent-agents/:id/schedules/:jobId", async (req, reply) => {
	try {
		const id = getPersistentRoomScheduleManagementRoomId(String((req.params as any).id ?? "").trim());
		const jobId = parsePersistentRoomScheduleJobId((req.params as any).jobId);
		// A move names the version it copied, so a task changed meanwhile is never deleted.
		const removed = removePersistentRoomScheduleJob(id, { jobId }, { unchangedSince: unchangedSinceOf(req) });
		return buildPersistentRoomScheduleManagementResponse(req, id, { removed });
	} catch (e) {
		return persistentRoomScheduleManagementErrorReply(reply, e);
	}
});

/**
 * Who reads or answers a scheduled run's card in this room: the device from the
 * request (a phone's is marked by the phone mode's check, request-checks.ts),
 * the person the server knows the request by, never anything the page sends,
 * and their role.
 */
export function answererOf(req: FastifyRequest, roomId: string): ScheduledAnswerer {
	const person = pagePerson(req);
	return { device: (req as { exxRemoteDevice?: unknown }).exxRemoteDevice ? "phone" : "computer", person: person && { person: person.person, space: person.space }, role: roomRoleOf(req, roomId) };
}

/** The scheduled-question routes' path values: the room, checked as every schedule route checks it, and the card's id (empty on the read route, which names none). */
type ScheduledQuestionPath = { roomId: string; questionId: string };

function scheduledQuestionPathOf(req: FastifyRequest): ScheduledQuestionPath {
	const params = (req.params ?? {}) as { id?: unknown; questionId?: unknown };
	return {
		roomId: getPersistentRoomScheduleManagementRoomId(String(params.id ?? "").trim()),
		questionId: String(params.questionId ?? ""),
	};
}

/** An answer to a card: a value, or Not now, never both. */
export function parseScheduledAnswerBody(bodyRaw: unknown): { notNow: true } | { value: unknown } {
	const body = requirePersistentRoomScheduleManagementBody(bodyRaw);
	const fields = Object.keys(body);
	if (fields.length === 1 && body.notNow === true) return { notNow: true };
	if (fields.length === 1 && hasPersistentRoomScheduleField(body, "value")) return { value: body.value };
	throw persistentRoomScheduleManagementHttpError("the body must be { value } or { notNow: true }", 400);
}

// What an answer's outcome says. A card already answered, a question id the room never had and a card this person
// may not see answer the same, so a member learns nothing of a card that isn't theirs.
export const SCHEDULED_ANSWER_REPLIES: Record<ScheduledAnswerOutcome, { status: number; body: Record<string, unknown> }> = {
	answered: { status: 200, body: { outcome: "answered" } },
	open: { status: 200, body: { outcome: "open" } },
	expired: { status: 200, body: { outcome: "expired" } },
	gone: { status: 404, body: { code: "already_answered", error: "This was already answered." } },
	refused: { status: 403, body: { code: NOT_YOURS_TO_ALLOW, error: "Only the person whose account this step uses can allow it." } },
};

app.get("/api/persistent-agents/:id/scheduled-questions", async (req, reply) => {
	try {
		const { roomId } = scheduledQuestionPathOf(req);
		return { questions: scheduledQuestionsOf(roomId, answererOf(req, roomId)) };
	} catch (e) {
		return persistentRoomScheduleManagementErrorReply(reply, e);
	}
});

app.post("/api/persistent-agents/:id/scheduled-questions/:questionId", async (req, reply) => {
	try {
		const { roomId, questionId } = scheduledQuestionPathOf(req);
		const answer = parseScheduledAnswerBody(req.body);
		const by = answererOf(req, roomId);
		const outcome = "notNow" in answer ? notNowScheduledQuestion(roomId, questionId, by) : answerScheduledQuestion(roomId, questionId, answer.value, by);
		const { status, body } = SCHEDULED_ANSWER_REPLIES[outcome];
		return reply.code(status).send(body);
	} catch (e) {
		return persistentRoomScheduleManagementErrorReply(reply, e);
	}
});
