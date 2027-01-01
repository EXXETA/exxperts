import { noteAiFailed } from "./other-ai";
import { apiFetch, serverSentence } from "./api";
import type {
	PastTaskRun,
	PersistentAgentId,
	PersistentRoomScheduleCreateRequest,
	PersistentRoomScheduleManagementResponse,
	PersistentRoomSchedulesResponse,
	PersistentRoomScheduleUpdateRequest,
	ScheduledTasksResponse,
	SiteName,
} from "./types";
import { t } from "./words";

export function parsePersistentRoomSchedulesError(payload: unknown, fallback = t("Failed to load scheduled tasks.")): string {
	return serverSentence(payload) ?? fallback;
}

async function readJsonOrText(response: Response): Promise<unknown> {
	const text = await response.text();
	if (!text.trim()) return null;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

async function fetchJson<T>(input: RequestInfo | URL, init?: RequestInit, fallbackError?: string): Promise<T> {
	const response = await apiFetch(input, init);
	const payload = await readJsonOrText(response);
	// The status rides along, so a caller can tell a refusal from an answer that never came, and so does the answer's code.
	if (!response.ok) throw Object.assign(new Error(parsePersistentRoomSchedulesError(payload, fallbackError)), { status: response.status, code: (payload as { code?: unknown } | null)?.code });
	return payload as T;
}

function persistentRoomSchedulesUrl(agentId: PersistentAgentId): string {
	return `/api/persistent-agents/${encodeURIComponent(agentId)}/schedules`;
}

function persistentRoomScheduleUrl(agentId: PersistentAgentId, jobId: string, unchangedSince?: string): string {
	return `${persistentRoomSchedulesUrl(agentId)}/${encodeURIComponent(jobId)}${unchangedSince === undefined ? "" : `?unchangedSince=${encodeURIComponent(unchangedSince)}`}`;
}

export async function fetchScheduledTasks(): Promise<ScheduledTasksResponse> {
	const read = await fetchJson<ScheduledTasksResponse>("/api/scheduled-tasks", undefined, t("Failed to load scheduled tasks."));
	// What failed in the night is not offered in another one's place in the morning.
	for (const run of read.rooms.flatMap((room) => room.runs)) if (run.error?.ai) noteAiFailed(run.error.ai, run.error.ai.cause, run.error.ai.quotaWay, Date.parse(run.finishedAt ?? run.updatedAt));
	return read;
}

/** What ran between two moments, for the calendar's days that are over. */
export async function fetchPastTaskRuns(from: Date, to: Date): Promise<PastTaskRun[]> {
	const { runs } = await fetchJson<{ runs: PastTaskRun[] }>(`/api/scheduled-tasks/past?from=${from.toISOString()}&to=${to.toISOString()}`, undefined, t("Failed to load past task runs."));
	return runs;
}

/** Starts a task now, beside its times. */
export async function runScheduledTaskNow(agentId: string, jobId: string): Promise<void> {
	await fetchJson(`${persistentRoomScheduleUrl(agentId, jobId)}/run`, { method: "POST" }, t("The task couldn't be started. Try again."));
}

/** Allows the sites a run couldn't open, in its room from now on. */
export async function allowRunSites(agentId: string, runId: string): Promise<void> {
	await fetchJson(`/api/persistent-agents/${encodeURIComponent(agentId)}/scheduled-runs/${encodeURIComponent(runId)}/allow-sites`, { method: "POST" }, t("These sites couldn't be allowed. Try again."));
}

/** The sites this room opened before, which a task there may be allowed to open. */
export async function fetchScheduledSites(agentId: string): Promise<SiteName[]> {
	return (await fetchJson<{ sites: SiteName[] }>(`/api/persistent-agents/${encodeURIComponent(agentId)}/scheduled-sites`)).sites;
}

export async function fetchPersistentRoomSchedules(agentId: PersistentAgentId): Promise<PersistentRoomSchedulesResponse> {
	return fetchJson<PersistentRoomSchedulesResponse>(persistentRoomSchedulesUrl(agentId), undefined, t("Failed to load scheduled tasks."));
}

/** Ticks a due reminder off for the time it came due (`at`), takes the tick back, or has it come again at a later time. */
export async function answerReminder(agentId: string, jobId: string, is: "done" | "open" | "later", at: string): Promise<void> {
	await fetchJson(`${persistentRoomScheduleUrl(agentId, jobId)}/reminder`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ is, at }) }, t("That didn't go through. Try again."));
}

/** The answer to a Create sent again whose task was made, then moved or deleted: nothing is made (schedule-prompt/index.ts). */
export const SCHEDULE_CREATED_THEN_GONE_CODE = "schedule_created_then_gone";

/** `requestId`: the same for every Create one window sends, so a Create sent again after a lost answer makes no second task. */
export async function createPersistentRoomSchedule(
	agentId: PersistentAgentId,
	input: PersistentRoomScheduleCreateRequest,
	requestId?: string,
): Promise<PersistentRoomScheduleManagementResponse> {
	return fetchJson<PersistentRoomScheduleManagementResponse>(
		persistentRoomSchedulesUrl(agentId),
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(requestId === undefined ? input : { ...input, requestId }),
		},
		t("Failed to save scheduled task."),
	);
}

/** `unchangedSince`: the `updatedAt` the caller saw; a task changed since is left as it is, and the answer is 409. `whileOn`: so is one that is switched off, for a change that leaves it so and would be told as made. */
export async function updatePersistentRoomSchedule(
	agentId: PersistentAgentId,
	jobId: string,
	patch: PersistentRoomScheduleUpdateRequest,
	unchangedSince?: string,
	whileOn = false,
): Promise<PersistentRoomScheduleManagementResponse> {
	return fetchJson<PersistentRoomScheduleManagementResponse>(
		`${persistentRoomScheduleUrl(agentId, jobId, unchangedSince)}${whileOn ? `${unchangedSince === undefined ? "?" : "&"}whileOn=true` : ""}`,
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(patch),
		},
		t("Failed to update scheduled task."),
	);
}

/** `unchangedSince`: the `updatedAt` the caller saw; a task changed since is kept, and the answer is 409. */
export async function deletePersistentRoomSchedule(
	agentId: PersistentAgentId,
	jobId: string,
	unchangedSince?: string,
): Promise<PersistentRoomScheduleManagementResponse> {
	return fetchJson<PersistentRoomScheduleManagementResponse>(
		persistentRoomScheduleUrl(agentId, jobId, unchangedSince),
		{ method: "DELETE" },
		t("Failed to delete scheduled task."),
	);
}
