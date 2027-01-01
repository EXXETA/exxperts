import { apiFetch, COMES_LAST, serverSentence } from "./api";
import { folderFilesChanged } from "./folder-changes";
import type {
	PersistentRoomProtection,
	PersistentRoomWorkspaceDefaultInput,
	PersistentRoomWorkspaceDefaultResponse,
	SystemChooseFolderResponse,
} from "./types";
import { t } from "./words";

export function parsePersistentRoomWorkspaceError(payload: unknown, fallback = t("Workspace request failed.")): string {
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
	if (!response.ok) {
		// The server's code travels with its words, so the pane can show a refusal by what it is about.
		const code = payload && typeof payload === "object" ? (payload as { code?: unknown }).code : undefined;
		throw Object.assign(new Error(parsePersistentRoomWorkspaceError(payload, fallbackError)), typeof code === "string" ? { code } : {});
	}
	return payload as T;
}

function workspaceDefaultUrl(agentId: string): string {
	return `/api/persistent-agents/${encodeURIComponent(agentId)}/workspace-default`;
}

export async function fetchPersistentRoomWorkspaceDefault(agentId: string): Promise<PersistentRoomWorkspaceDefaultResponse> {
	return fetchJson<PersistentRoomWorkspaceDefaultResponse>(workspaceDefaultUrl(agentId), COMES_LAST, t("Couldn't load this room's folder."));
}

export async function savePersistentRoomWorkspaceDefault(agentId: string, input: PersistentRoomWorkspaceDefaultInput): Promise<PersistentRoomWorkspaceDefaultResponse> {
	const saved = await fetchJson<PersistentRoomWorkspaceDefaultResponse>(
		workspaceDefaultUrl(agentId),
		{
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				root: input.root,
				fromList: input.fromList,
				displayLabel: input.displayLabel,
				workspaceAccessMode: input.workspaceAccessMode,
				toolSelection: input.toolSelection,
				bashEnabled: input.bashEnabled,
			}),
		},
		t("Couldn't save the folder. Try again.")
	);
	folderFilesChanged(agentId);
	return saved;
}

export async function clearPersistentRoomWorkspaceDefault(agentId: string): Promise<PersistentRoomWorkspaceDefaultResponse> {
	const cleared = await fetchJson<PersistentRoomWorkspaceDefaultResponse>(
		workspaceDefaultUrl(agentId),
		{ method: "DELETE" },
		t("Couldn't clear the folder. Try again.")
	);
	folderFilesChanged(agentId);
	return cleared;
}

/** What the folder is for; the server turns it into the line the native dialog shows. */
export type SystemChooseFolderPurpose = "workspace" | "data-folder" | "save-to" | "watch";

/** The route's codes for a computer with no folder window: the path is typed instead. */
export const NO_FOLDER_WINDOW_CODES: ReadonlySet<string> = new Set(["unsupported_platform", "folder_chooser_unavailable"]);

/** Waits as long as the window is open; `signal` closes it. */
export async function chooseSystemFolder(purpose: SystemChooseFolderPurpose = "workspace", signal?: AbortSignal): Promise<SystemChooseFolderResponse> {
	return fetchJson<SystemChooseFolderResponse>(
		"/api/system/choose-folder",
		{
			method: "POST",
			...(signal ? { signal } : {}),
			headers: {
				"Content-Type": "application/json",
				"X-Exxperts-Local-Action": "choose-folder",
			},
			body: JSON.stringify({ purpose }),
		},
		t("Folder chooser failed. Enter the path manually.")
	);
}

/** One folder on a room's Also allowed list. A page away from the computer gets no path. */
export interface AlsoAllowedFolderView {
	name: string;
	access: "read" | "write";
	path?: string;
}
export interface AlsoAllowedList {
	folders: AlsoAllowedFolderView[];
	sites: { host: string; port: number }[];
}
/** What left the list, for its line and Undo: `ends`, once the answer is over; `stillReadThrough` names the row that still lets the room read it. */
export type AlsoAllowedRemoveResponse = { list: AlsoAllowedList; stillReadThrough?: string; ends?: true; removed: { kind: "folder"; name: string; path: string; access: "read" | "write" } | { kind: "site"; host: string; port: number } };
/** A list entry by what the server knows it by: a folder's path, or a site's host and port. */
export type AlsoAllowedEntryName = { path: string } | { host: string; port: number };

function alsoAllowedUrl(agentId: string, tail = ""): string {
	return `/api/persistent-agents/${encodeURIComponent(agentId)}/also-allowed${tail}`;
}

const postJson = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export async function letThere(agentId: string, path: string, access: "read" | "write"): Promise<void> {
	await fetchJson(alsoAllowedUrl(agentId, "/access"), postJson({ path, access }));
}

export async function removeAlsoAllowed(agentId: string, entry: AlsoAllowedEntryName): Promise<AlsoAllowedRemoveResponse> {
	return fetchJson<AlsoAllowedRemoveResponse>(alsoAllowedUrl(agentId, "/remove"), postJson(entry));
}

/** Undo after the cross: the server puts back what it kept. */
export async function restoreAlsoAllowed(agentId: string, entry: AlsoAllowedEntryName): Promise<{ list: AlsoAllowedList }> {
	return fetchJson<{ list: AlsoAllowedList }>(alsoAllowedUrl(agentId, "/restore"), postJson(entry));
}

/** Turn off (after its confirm) or Turn on, from the Folder pane at the computer. The answer is the room's protection now. */
export async function setPersistentRoomProtection(agentId: string, state: "on" | "off"): Promise<{ agentId: string; protection?: PersistentRoomProtection }> {
	return fetchJson<{ agentId: string; protection?: PersistentRoomProtection }>(`/api/persistent-agents/${encodeURIComponent(agentId)}/protection`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state }) });
}
