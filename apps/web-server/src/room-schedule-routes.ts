import type { FastifyRequest } from "fastify";

import { validatePersistentAgentId, getPersistentAgentStatus, isPersistentAgentArchived } from "./persistent-agents.js";
import { settledRoomStatus } from "./room-status.js";
import { browserSafeDiagnosticText } from "./status-diagnostics.js";
import { type BackgroundRunRecord, type BackgroundRunStatus, listBackgroundRunsWithNewestPerSchedule } from "./background-runs.js";
import { buildPersistentRoomBackgroundRunsResponse, projectPersistentRoomBackgroundRun } from "./persistent-room-background-run-history.js";
import { type AddPersistentRoomScheduleJobInput, type UpdatePersistentRoomScheduleJobInput, type PersistentRoomScheduleJob, type PersistentRoomScheduleSummary, type PersistentRoomScheduleType, SCHEDULE_CHANGED_SINCE_CODE, SCHEDULE_CREATED_THEN_GONE_CODE, SCHEDULE_PATTERN_CANNOT_RUN_CODE, type ScheduleSender, listPersistentRoomScheduleJobs, summarizePersistentRoomScheduleJobs, addPersistentRoomScheduleJob, updatePersistentRoomScheduleJob, removePersistentRoomScheduleJob } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { requestIdOf } from "./memory-entries-api.js";
import { readScheduledPromptBackgroundRunAnswer } from "./scheduled-prompt-background-artifacts.js";
import { listedRoomsFor } from "./room-routes.js";
import { app } from "./server-app.js";
import { roomModelsPayload } from "./ai-models.js";
import { isSharedServer, roomRoleOf, roomSharingOf, serverHooks } from "./server-hooks.js";
import { pagePerson, sendersFor, waitsForAnswerOf } from "./room-live-sessions.js";
import { answerScheduledQuestion, NOT_YOURS_TO_ALLOW, notNowScheduledQuestion, scheduledQuestionsOf, type ScheduledAnswerer, type ScheduledAnswerOutcome } from "./scheduled-run-questions.js";
import type { MessageSender } from "./thread-items-by-id.js";

const PERSISTENT_ROOM_SCHEDULE_MANAGEMENT_PROMPT_MAX_LENGTH = 20_000;

const PERSISTENT_ROOM_SCHEDULE_MANAGEMENT_NOTICE = "Enabled schedules can run as background room work when due while the web server is running. The room must be idle and safe; otherwise the run is deferred or blocked.";

const PERSISTENT_ROOM_SCHEDULE_JOB_ID_PATTERN = /^sched_[a-f0-9]{32}$/;

// On a shared server no room learns and a run can go through an open room, so a task has neither choice there: both fields are refused as unknown.
const SCHEDULE_CHOICE_FIELDS = ["tellOnlyNew", "memoryOff"] as const;

function scheduleFields(): Set<string> {
	return new Set(["name", "type", "schedule", "prompt", "enabled", ...(isSharedServer() ? [] : SCHEDULE_CHOICE_FIELDS)]);
}

const PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_DEFAULT_LIMIT = 50;

const PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_MAX_LIMIT = 200;

const PERSISTENT_ROOM_BACKGROUND_RUN_HISTORY_SCHEDULE_ID_MAX_LENGTH = 120;

const ANSWER_LINE_LENGTH = 220;

const BACKGROUND_RUN_STATUSES: readonly BackgroundRunStatus[] = ["queued", "running", "deferred", "blocked", "succeeded", "failed", "cancelled"];

type PersistentRoomScheduleCreateRequest = Pick<AddPersistentRoomScheduleJobInput, "name" | "type" | "schedule" | "prompt" | "enabled" | "tellOnlyNew" | "memoryOff" | "requestId">;

type PersistentRoomSchedulePatchRequest = Pick<UpdatePersistentRoomScheduleJobInput, "name" | "type" | "schedule" | "prompt" | "enabled" | "switchOnIfMissed" | "tellOnlyNew" | "memoryOff">;

/** A job as one person reads it: who set it up by the name the conversation shows them, never the stored ids. */
type ShownScheduleJob = Omit<PersistentRoomScheduleJob, "setUpBy" | "requestId"> & { setUpBy?: MessageSender };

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
	return { ...patch, ...parseScheduleChoices(body) };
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
 * nor the id of the Create that made a job.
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
	return (jobs) => jobs.map(({ setUpBy, requestId: _requestId, ...job }) => (shared && setUpBy !== undefined && setUpBy !== "unknown" ? { ...job, setUpBy: senderOf(setUpBy) } : job));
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
	return { ...status, models: roomModelsPayload(id), waitsForYou: waitsForAnswerOf(id, req), ...roomSharingOf(req, id) };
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

// Every task of every room this person may see, each with its newest run: what the Scheduled page shows.
app.get("/api/scheduled-tasks", async (req) => {
	const rooms = (await listedRoomsFor(req)).filter((room) => room.exists);
	const newest = new Map<string, BackgroundRunRecord[]>();
	if (rooms.some((room) => room.scheduleSummary?.totalCount)) for (const run of listBackgroundRunsWithNewestPerSchedule({ limit: 1 }).newestPerSchedule) {
		if (run.scope.kind === "persistent-room") newest.set(run.scope.roomId, [...(newest.get(run.scope.roomId) ?? []), run]);
	}
	return {
		timeZone: serverTimeZone(),
		rooms: rooms.map((room) => {
			const shown = { id: room.id, displayName: room.displayName, lastUsedAt: room.lastUsedAt, waitsForYou: waitsForAnswerOf(room.id, req), ...roomSharingOf(req, room.id) };
			let jobs: PersistentRoomScheduleJob[];
			try {
				jobs = listPersistentRoomScheduleJobs(room.id);
			} catch (error) {
				// Only the error's kind: a parse error quotes the file, which holds her instructions.
				req.log.warn({ errName: error instanceof Error ? error.name : "Error", roomId: room.id }, "a room's scheduled tasks could not be read");
				return { room: shown, unread: true, jobs: [], runs: [] };
			}
			const runs = (newest.get(room.id) ?? []).filter((run) => jobs.some((job) => job.id === run.source.schedulerJobId));
			return { room: shown, jobs: jobsShownTo(req, room.id)(jobs), runs: runs.map((run) => ({ ...projectPersistentRoomBackgroundRun(room.id, run), answer: answerLine(run) })) };
		}),
	};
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
		const job = addPersistentRoomScheduleJob(id, { ...input, refuseUnrunnable: true, ...setterOf(req), ...(input.requestId === undefined ? {} : { sender: createSenderOf(req) }) });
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

app.patch("/api/persistent-agents/:id/schedules/:jobId", async (req, reply) => {
	try {
		const id = getPersistentRoomScheduleManagementRoomId(String((req.params as any).id ?? "").trim());
		const jobId = parsePersistentRoomScheduleJobId((req.params as any).jobId);
		const patch = parsePersistentRoomSchedulePatchBody(req.body);
		const job = updatePersistentRoomScheduleJob(id, { jobId }, { ...patch, unchangedSince: unchangedSinceOf(req), refuseUnrunnable: true, ...setterOf(req) });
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
function answererOf(req: FastifyRequest, roomId: string): ScheduledAnswerer {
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
function parseScheduledAnswerBody(bodyRaw: unknown): { notNow: true } | { value: unknown } {
	const body = requirePersistentRoomScheduleManagementBody(bodyRaw);
	const fields = Object.keys(body);
	if (fields.length === 1 && body.notNow === true) return { notNow: true };
	if (fields.length === 1 && hasPersistentRoomScheduleField(body, "value")) return { value: body.value };
	throw persistentRoomScheduleManagementHttpError("the body must be { value } or { notNow: true }", 400);
}

// What an answer's outcome says. A card already answered, a question id the room never had and a card this person
// may not see answer the same, so a member learns nothing of a card that isn't theirs.
const SCHEDULED_ANSWER_REPLIES: Record<ScheduledAnswerOutcome, { status: number; body: Record<string, unknown> }> = {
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
