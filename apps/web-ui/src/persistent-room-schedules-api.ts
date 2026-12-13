import { apiFetch } from "./api";
import type {
	PersistentAgentId,
	PersistentRoomScheduleCreateRequest,
	PersistentRoomScheduleManagementResponse,
	PersistentRoomSchedulesResponse,
	PersistentRoomScheduleUpdateRequest,
	ScheduledTasksResponse,
} from "./types";

export function parsePersistentRoomSchedulesError(payload: unknown, fallback = "Failed to load scheduled tasks."): string {
	if (payload && typeof payload === "object") {
		const error = (payload as { error?: unknown }).error;
		if (typeof error === "string" && error.trim()) return error.trim();
		const message = (payload as { message?: unknown }).message;
		if (typeof message === "string" && message.trim()) return message.trim();
	}
	if (typeof payload === "string" && payload.trim()) return payload.trim();
	return fallback;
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
	return fetchJson<ScheduledTasksResponse>("/api/scheduled-tasks", undefined, "Failed to load scheduled tasks.");
}

export async function fetchPersistentRoomSchedules(agentId: PersistentAgentId): Promise<PersistentRoomSchedulesResponse> {
	return fetchJson<PersistentRoomSchedulesResponse>(persistentRoomSchedulesUrl(agentId), undefined, "Failed to load scheduled tasks.");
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
		"Failed to save scheduled task.",
	);
}

/** `unchangedSince`: the `updatedAt` the caller saw; a task changed since is left as it is, and the answer is 409. */
export async function updatePersistentRoomSchedule(
	agentId: PersistentAgentId,
	jobId: string,
	patch: PersistentRoomScheduleUpdateRequest,
	unchangedSince?: string,
): Promise<PersistentRoomScheduleManagementResponse> {
	return fetchJson<PersistentRoomScheduleManagementResponse>(
		persistentRoomScheduleUrl(agentId, jobId, unchangedSince),
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(patch),
		},
		"Failed to update scheduled task.",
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
		"Failed to delete scheduled task.",
	);
}
