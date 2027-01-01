import { dropRoomDrafts } from "./components/file-edit/file-draft";
import type { RoomLook } from "../../web-server/src/room-look-choice";
import { apiFetch, COMES_LAST, fetchJson as fetchJsonWithCode, serverSentence } from "./api";
import { McpRequestError } from "./mcp-api";
import { isTurnRunningRefusal, removalTurnRunningLine, type RoomRemoval } from "./turn-running-words";
import type { ArchivedPersistentAgentSummary, PersistentAgentArchiveRequest, PersistentAgentArchiveResponse, PersistentAgentId, PersistentAgentPurgeBusyReason, PersistentAgentLifecycleCountsResponse, PersistentAgentPurgeResponse, PersistentAgentRenameResponse, PersistentAgentRestoreResponse, PersistentRoomBashSettings, PersistentRoomProtection } from "./types";
import { t } from "./words";

const PURGE_BUSY_REASONS: readonly PersistentAgentPurgeBusyReason[] = ["room_lock", "turn_in_flight", "detached_cooking", "specialist_running"];

/** Error thrown by purgePersistentRoom, carrying the server's machine-readable busy reason when it sent one. */
export interface PersistentRoomPurgeError extends Error {
	reason?: PersistentAgentPurgeBusyReason;
}

function parsePersistentRoomManagementError(payload: unknown, fallback = "Room management request failed."): string {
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
	if (!response.ok) throw new Error(parsePersistentRoomManagementError(payload, fallbackError));
	return payload as T;
}

/** Why the server left a room as it is, in the page's words: its own are for a program's log. */
const removalBusyLine = (reason: unknown): string | undefined =>
	reason === "room_lock" ? t("It is open in another window. Close it there, then try again.")
		: reason === "detached_cooking" ? t("Its last answer is still finishing. Try again when it's done.")
		: reason === "specialist_running" ? t("It is still working on something. Stop that or wait, then try again.") : undefined;

function roomRemovalError(payload: unknown, removal: RoomRemoval): PersistentRoomPurgeError {
	const reason = payload && typeof payload === "object" ? (payload as { reason?: unknown }).reason : undefined;
	const error: PersistentRoomPurgeError = new Error(isTurnRunningRefusal(reason) ? removalTurnRunningLine(removal) : removalBusyLine(reason) ?? parsePersistentRoomManagementError(payload, "Failed to delete room."));
	if (typeof reason === "string" && (PURGE_BUSY_REASONS as readonly string[]).includes(reason)) error.reason = reason as PersistentAgentPurgeBusyReason;
	return error;
}

// Not fetchJson: like purge, the archive error carries a machine-readable busy
// reason — the caller retries briefly on its own just-released room lock.
export async function archivePersistentRoom(agentId: PersistentAgentId, request: PersistentAgentArchiveRequest): Promise<PersistentAgentArchiveResponse> {
	const response = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/archive`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(request),
	});
	const payload = await readJsonOrText(response);
	if (!response.ok) throw roomRemovalError(payload, "archived");
	return payload as PersistentAgentArchiveResponse;
}

export function restorePersistentRoom(agentId: PersistentAgentId): Promise<PersistentAgentRestoreResponse> {
	return fetchJson<PersistentAgentRestoreResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/restore`,
		{ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
		t("Failed to restore room.")
	);
}

// The files the room keeps go with it: nothing would lead there any more.
// Not fetchJson: the purge error carries a machine-readable busy reason the
// caller needs — its own just-released lock is worth a short retry, a room
// genuinely busy elsewhere is not.
export async function purgePersistentRoom(agentId: PersistentAgentId, confirmation: string): Promise<PersistentAgentPurgeResponse> {
	const response = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/purge`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ confirmation, withOwnFolder: true }),
	});
	const payload = await readJsonOrText(response);
	if (!response.ok) throw roomRemovalError(payload, "deleted");
	dropRoomDrafts(agentId);
	return payload as PersistentAgentPurgeResponse;
}

export function fetchArchivedPersistentRooms(): Promise<ArchivedPersistentAgentSummary[]> {
	return fetchJson<ArchivedPersistentAgentSummary[]>("/api/persistent-agents/archived", undefined, t("Failed to load archived rooms."));
}

export function fetchPersistentRoomLifecycleCounts(agentId: PersistentAgentId): Promise<PersistentAgentLifecycleCountsResponse> {
	return fetchJson<PersistentAgentLifecycleCountsResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/lifecycle-counts`,
		undefined,
		t("Failed to load room contents.")
	);
}

/** Gives the room the door its person chose; `picture` is a new picture for it, as a PNG in a data URL. */
export function saveRoomLook(agentId: PersistentAgentId, look: RoomLook, picture?: string): Promise<{ look: RoomLook }> {
	return fetchJson<{ look: RoomLook }>(`/api/persistent-agents/${encodeURIComponent(agentId)}/look`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ look, ...(picture ? { picture } : {}) }) }, t("The door couldn't be saved. The room keeps the one it has."));
}

export function renamePersistentRoom(agentId: PersistentAgentId, displayName: string, options: { dryRun?: boolean } = {}): Promise<PersistentAgentRenameResponse> {
	return fetchJson<PersistentAgentRenameResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/rename`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ displayName, ...(options.dryRun ? { dryRun: true } : {}) }),
		},
		t("Failed to rename room.")
	);
}

export interface PersistentRoomMaintenanceSettings {
	schemaVersion: 1;
	fastPathSecondApproval: boolean;
	quickCheckpointAutoApply: boolean;
	memoryBudgetTokens: number;
	/** the budget has met the room's own memory once: a room from 0.11.2 with the default budget started at its size, every other room kept what it had */
	memoryBudgetSettled?: boolean;
	/** the budget the settle chose when it resized this room's budget on coming to 0.12; absent otherwise */
	memoryBudgetSettledTo?: number;
	updatedAt: string;
}

export interface PersistentRoomMaintenanceSettingsResponse {
	agentId: PersistentAgentId;
	settings: PersistentRoomMaintenanceSettings;
}

export function fetchPersistentRoomMaintenanceSettings(agentId: PersistentAgentId): Promise<PersistentRoomMaintenanceSettingsResponse> {
	return fetchJson<PersistentRoomMaintenanceSettingsResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/maintenance-settings`,
		COMES_LAST,
		t("Failed to load memory maintenance settings.")
	);
}

export function updatePersistentRoomMaintenanceSettings(agentId: PersistentAgentId, update: { fastPathSecondApproval?: boolean; quickCheckpointAutoApply?: boolean; memoryBudgetTokens?: number }): Promise<PersistentRoomMaintenanceSettingsResponse> {
	return fetchJson<PersistentRoomMaintenanceSettingsResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/maintenance-settings`,
		{
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(update),
		},
		t("Failed to save memory maintenance settings.")
	);
}

/** The Memory switch as the room has it now; the desktop only. */
export interface MemorySwitchResponse {
	agentId: PersistentAgentId;
	on: boolean;
	/** The GET only: the chat's model can't make notes now, and what fixes it. */
	paused?: "sign-in" | "choose-model";
	/** The line the flip wrote in the open chat. */
	added?: { kind: "system"; id: string; text: string; level: "info"; ts: number };
	/** The line of the flip before, taken away since nothing was said in between. */
	removed?: string;
}

export function fetchMemorySwitch(agentId: PersistentAgentId): Promise<MemorySwitchResponse> {
	return fetchJson<MemorySwitchResponse>(`/api/persistent-agents/${encodeURIComponent(agentId)}/memory-switch`, COMES_LAST, t("Couldn't read whether Learning is on."));
}

export function putMemorySwitch(agentId: PersistentAgentId, on: boolean): Promise<MemorySwitchResponse> {
	return fetchJson<MemorySwitchResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/memory-switch`,
		{ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) },
		t("Learning couldn't be switched. Try again."),
	);
}

/** The refusal saving this memory budget would get with the room's Memory model as it is now, or null when it would save; nothing is saved. */
export async function checkPersistentRoomMemoryBudget(agentId: PersistentAgentId, memoryBudgetTokens: number): Promise<string | null> {
	const response = await fetchJson<PersistentRoomMaintenanceSettingsResponse & { budgetRefusal?: string | null }>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/maintenance-settings`,
		{
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ memoryBudgetTokens, dryRun: true }),
		},
		t("Failed to check the memory budget.")
	);
	return response.budgetRefusal ?? null;
}

export interface PersistentRoomBashSettingsResponse {
	agentId: PersistentAgentId;
	settings: PersistentRoomBashSettings;
	/** Absent on a shared server and on an older server. */
	protection?: PersistentRoomProtection;
}

export function fetchPersistentRoomBashSettings(agentId: PersistentAgentId): Promise<PersistentRoomBashSettingsResponse> {
	return fetchJson<PersistentRoomBashSettingsResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/bash-settings`,
		undefined,
		t("Failed to load bash approval settings.")
	);
}

/** `protection` is the one the page last read: the server refuses a write for another, or with none. `free` goes with `autoApprove` true, in a protected room. */
export function updatePersistentRoomBashSettings(agentId: PersistentAgentId, update: { autoApprove?: boolean; sites?: "open" | "ask"; protection: PersistentRoomProtection | undefined }): Promise<PersistentRoomBashSettingsResponse> {
	return fetchJson<PersistentRoomBashSettingsResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/bash-settings`,
		{
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(update),
		},
		t("Failed to save bash approval settings.")
	);
}

// ── Skills MR-5: per-room skill enablement (spec §4/§5) ──────────────────────

export interface PersistentRoomEnabledSkillStatus {
	name: string;
	/** The name the Skills pane shows, when the library still holds the skill. */
	displayName?: string;
	/** "unreadable": its SKILL.md or the record kept beside it can't be read, so the room doesn't use it.
	 *  A skill deleted from the library has left the room and has no entry here. */
	status: "ok" | "unreadable";
	/** GET view only: the author marked this skill to start only when the person
	 *  picks it, by starting a message with its name; the assistant never starts it. */
	manualOnly?: boolean;
}

export interface PersistentRoomSkillSettingsResponse {
	agentId: PersistentAgentId;
	settings: { schemaVersion: 1; enabledSkills: { name: string; identity?: string }[]; updatedAt: string };
	skills: PersistentRoomEnabledSkillStatus[];
	/** GET view only: what the room's skills can do with their files now: read them and run their scripts, read them only, or neither. */
	skillFiles?: "run" | "read" | "none";
}

export function fetchPersistentRoomSkillSettings(agentId: PersistentAgentId): Promise<PersistentRoomSkillSettingsResponse> {
	return fetchJson<PersistentRoomSkillSettingsResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/skill-settings`,
		undefined,
		t("Failed to load room skill settings.")
	);
}

/** Switches a skill on or off in a room. A refusal keeps the server's code (`ApiRequestError`),
 *  so the switch can tell a remote device's refusal from any other failure. */
export function updatePersistentRoomSkillSetting(agentId: PersistentAgentId, action: "enable" | "disable", name: string): Promise<PersistentRoomSkillSettingsResponse> {
	return fetchJsonWithCode<PersistentRoomSkillSettingsResponse>(
		`/api/persistent-agents/${encodeURIComponent(agentId)}/skill-settings`,
		{
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ action, name }),
		},
	);
}

// ── Per-room MCP: connector grants ───────────────────────────────────────────

export interface PersistentRoomGrantedConnectorStatus {
	name: string;
	/** False when the connector is no longer globally configured. */
	configured: boolean;
}

export interface PersistentRoomMcpConnectorsResponse {
	agentId: PersistentAgentId;
	settings: { schemaVersion: 1; grantedConnectors: string[]; updatedAt: string };
	configuredConnectors: string[];
	/** Each connector's name as typed, where one was given (no address or command). */
	displayNames?: Record<string, string>;
	granted: PersistentRoomGrantedConnectorStatus[];
	/** The tools each enabled connector may use without asking, by their own name and as people read them; never on a shared server. */
	allowedTools?: Record<string, Array<{ tool: string; shown: string }>>;
	/** The room is on Auto without protection now: no tool asks first. Never on a shared server. */
	asksNothing?: true;
}

/** A room's connectors; a refusal carries its status, which the pane words it by. */
async function roomConnectorsRequest(agentId: PersistentAgentId, init: RequestInit | undefined, fallbackError: string): Promise<PersistentRoomMcpConnectorsResponse> {
	const response = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/mcp-connectors`, init);
	const payload = await readJsonOrText(response);
	if (!response.ok) throw new McpRequestError(parsePersistentRoomManagementError(payload, fallbackError), response.status);
	return payload as PersistentRoomMcpConnectorsResponse;
}

export function fetchPersistentRoomMcpConnectors(agentId: PersistentAgentId): Promise<PersistentRoomMcpConnectorsResponse> {
	return roomConnectorsRequest(agentId, undefined, "Failed to load room connector settings.");
}

/** Turns a connector on or off for the room, or with `forget-tool` takes back the room's yes to its `tool`. */
export function updatePersistentRoomMcpConnector(agentId: PersistentAgentId, action: "grant" | "revoke" | "forget-tool", name: string, tool?: string): Promise<PersistentRoomMcpConnectorsResponse> {
	return roomConnectorsRequest(agentId, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, name, ...(tool === undefined ? {} : { tool }) }) }, "Failed to update room connector settings.");
}

/** Leaving a room someone else owns, on a shared server: taken, refused with the server's sentence, or no answer in time. */
export type LeaveRoomAnswer = { readonly left: true } | { readonly refused: string } | null;

const LEAVE_DEADLINE_MS = 30_000;

/** Leaves a room someone shared with you; its owner deletes it instead. */
export async function leaveSharedRoom(agentId: PersistentAgentId): Promise<LeaveRoomAnswer> {
	try {
		const response = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/leave`, { method: "POST", signal: AbortSignal.timeout(LEAVE_DEADLINE_MS) });
		const payload = await readJsonOrText(response);
		if (response.ok) return (payload as { left?: unknown } | null)?.left === true ? { left: true } : null;
		return { refused: parsePersistentRoomManagementError(payload, "You couldn't leave this room. Try again in a moment.") };
	} catch {
		return null;
	}
}
