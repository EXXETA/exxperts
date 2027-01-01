import type { AccountFailure } from "../../web-server/src/mcp-status";
import { apiFetch, serverSentence } from "./api";
import type { EverydayApp } from "../../web-server/src/everyday-apps/everyday-tools";
import { CONNECTOR_REQUEST_LINES } from "../../web-server/src/connector-form";
import type { ConnectorFileReview } from "../../web-server/src/connector-file";
import type { ConnectorKey } from "../../web-server/src/connector-form";
import type { ConnectorToolChoice } from "../../web-server/src/room-approval-titles";
import { said, t } from "./words";
export interface McpConnectorAuthStatus {
	mode: "oauth" | "bearer" | "none";
	// Entry explicitly configures OAuth (custom client) — a login is expected
	// even when the server lists tools unauthenticated.
	explicit?: boolean;
	hasStoredTokens: boolean;
	tokenExpired: boolean | null;
	hasRefreshToken: boolean;
}

export interface McpConnectorToolsStatus {
	/** Its tools a room offers, those switched off by hand left out. */
	count: number;
	/** Its documents a room offers; none when its documents are off. */
	documents: number;
	names: string[];
	/** A tool's own title, by its name, when the connector gave one. */
	titles: Record<string, string>;
	/** The line a tool's connector gives it, by its name. */
	descriptions: Record<string, string>;
	/** The tools the connector marks read-only, by the rule the room's gate uses. */
	readOnly: string[];
	/** What a room can call to read each of its resources, by the adapter's own name. */
	resources?: string[];
	/** The tools its entry switches off by hand. */
	excluded?: string[];
	/** The connector listed more tools than rooms take: these are the first of them. */
	cut?: true;
	cachedAt: number;
}

/** A runtime a connector program comes with: Node.js (npx, npm, node) or uv (uvx, uv). */
export type ConnectorRuntime = "node" | "uv";

/**
 * Why a connector program didn't start (the server's ProgramStartFailure in
 * mcp-status.ts): "not-found" its program isn't on the computer;
 * "runtime-missing" it comes with a runtime that isn't there either;
 * "python-is-python3" its command names Python by one name and the computer
 * has it only by the other, `found`; "stopped" it ended before it answered;
 * "too-slow" it didn't answer in time; "not-a-connector" it wrote something
 * that isn't the connector protocol; "account" the program of a mail or
 * calendar account runs, but its own server doesn't let it in.
 */
export type ProgramStartFailure =
	| { cause: "not-found"; program: string }
	| { cause: "runtime-missing"; runtime: ConnectorRuntime }
	| { cause: "python-is-python3"; found: "python" | "python3" }
	| { cause: "stopped" | "too-slow" | "not-a-connector" }
	| ({ cause: "account" } & AccountFailure);

/** Why nothing a connector could use answered a web connector's check: nothing listening, its name not found, an ordinary web page, or a certificate this computer doesn't trust; or why nothing was sent or started: the saved sign-ins are locked now, its key is gone from this computer (key-gone), or more of it than its key (saved-gone). */
export type ConnectorReach = "nothing-there" | "name-not-found" | "web-page" | "untrusted-certificate" | "sign-ins-locked" | "key-gone" | "saved-gone";

/** What the last connection check found. */
export interface McpConnectorCheck {
	at: number;
	ok: boolean;
	needsAuth?: boolean;
	httpStatus?: number;
	/** Why nothing answered, when the check could tell. */
	reach?: ConnectorReach;
	/** The server's own words, for Technical details. */
	error?: string;
	/** Why a program didn't start, when the check could tell. */
	programFailure?: ProgramStartFailure;
}

/** A room that may use a connector. */
export interface McpConnectorRoomUse {
	id: string;
	name: string;
}

export interface McpConnectorStatus {
	name: string;
	transport: "http" | "stdio";
	target: string;
	/** On a shared server only: its address and key were lost with the storage key, so both are given again. */
	addressNeeded?: true;
	/** importFile: the other tool's own file an imported connector is read from; Remove cannot remove it here. */
	source: { path: string; kind: string; importKind?: string; importFile?: string } | null;
	auth: McpConnectorAuthStatus;
	tools: McpConnectorToolsStatus | null;
	/** The name the person typed, when it differs from the fixed name. */
	displayName?: string;
	/** A web connector added here, whose address can be changed here. */
	editable: boolean;
	/** Where its key is, as Change key sees it. */
	key: ConnectorKey;
	/** Whether a new address on another site leaves it whole. */
	movesToAnotherSite: boolean;
	/** Named in a file other apps read too; Remove deletes it there as well. */
	inSharedFile?: true;
	/** The rooms that may use it; null where the server does not say. */
	usedIn: McpConnectorRoomUse[] | null;
	lastCheck: McpConnectorCheck | null;
	/** A program that fetches what it runs at its first start, so its first check can take minutes. */
	downloadsAtFirstStart?: true;
	/** The connector as this answer saw it: a save of Always allow names it. */
	identity?: string;
	/** What the person chose for its tools, by each tool's own name; a tool with nothing chosen isn't here. */
	choices?: Record<string, ConnectorToolChoice>;
	/** One of the person's everyday apps, and its tools that ask before every use, whatever is chosen. */
	everyday?: { app: EverydayApp; /** Other everyday apps it stands for too: a Google account may hold mail and a calendar. */ also?: EverydayApp[]; alwaysAsks: string[] };
	/** Its choices couldn't be read, so every tool asks first: a newer version of exxperts wrote them, or they can't be read at all. */
	choicesUnreadable?: "newer" | "cannot-read";
}

export interface McpConfigSourceStatus {
	label: string;
	path: string;
	exists: boolean;
	scope: "global" | "project";
	serverCount: number;
}

export interface McpConnectorsStatusResponse {
	servers: McpConnectorStatus[];
	configSources: McpConfigSourceStatus[];
	totalServers: number;
}

/** A connector request the server refused, with its status: 404 says the connector no longer exists. */
export class McpRequestError extends Error {
	constructor(
		message: string,
		readonly status: number,
		/** A connector's file that wasn't added for a reason the person can mend is still open, under this. */
		readonly token?: string,
	) {
		super(message);
	}
}

async function fetchJson<T>(input: string, init: RequestInit | undefined, fallbackError: string): Promise<T> {
	const response = await apiFetch(input, init);
	let payload: unknown = null;
	try {
		payload = await response.json();
	} catch {
		// non-JSON body — fall through to the fallback error
	}
	if (!response.ok) {
		const token = (payload as { token?: unknown } | null)?.token;
		throw new McpRequestError(serverSentence(payload) ?? said(fallbackError), response.status, typeof token === "string" ? token : undefined);
	}
	return payload as T;
}

export function fetchMcpConnectorsStatus(): Promise<McpConnectorsStatusResponse> {
	return fetchJson("/api/mcp/status", undefined, CONNECTOR_REQUEST_LINES.loadFailed);
}

export interface AddMcpServerRequest {
	name: string;
	url?: string;
	/** A program and its arguments as one line, as pasted; the server reads it. */
	commandLine?: string;
	/** The same already apart, as setup instructions give them. */
	command?: string;
	args?: string[];
	/** The folder it starts in, where they name one. */
	cwd?: string;
	/** Settings a program needs, by name. */
	env?: Record<string, string>;
	bearerToken?: string;
	oauth?: { clientId: string; clientSecret?: string; scope?: string };
	/** Extra headers sent with every request, such as a key in a header of its own. */
	headers?: Record<string, string>;
}

export function addMcpServer(request: AddMcpServerRequest): Promise<{ name: string; path: string }> {
	return fetchJson("/api/mcp/servers", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(request),
	}, t("Failed to add the connector."));
}

/** Opens a connector's file for a look: nothing in it runs, and nothing is added. */
export function openConnectorFile(file: File): Promise<ConnectorFileReview> {
	return fetchJson("/api/mcp/connector-files", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file }, "This file couldn't be opened.");
}

export function addConnectorFile(token: string, name: string, values: Readonly<Record<string, string>>): Promise<{ name: string }> {
	return fetchJson(`/api/mcp/connector-files/${encodeURIComponent(token)}/add`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, values }) }, "Failed to add the connector.");
}

export function closeConnectorFile(token: string): Promise<{ closed: true }> {
	return fetchJson(`/api/mcp/connector-files/${encodeURIComponent(token)}`, { method: "DELETE" }, "This file couldn't be closed.");
}

/** `secretLeft`: its password may still be in the computer's key store, under this name. */
export function removeMcpServer(name: string): Promise<{ name: string; removedFrom: string[]; secretLeft?: string }> {
	return fetchJson(`/api/mcp/servers/${encodeURIComponent(name)}`, { method: "DELETE" }, t("Failed to remove the connector."));
}

export function changeMcpServerAddress(name: string, request: { url: string; key?: string }): Promise<{ name: string; sameSite: boolean }> {
	return fetchJson(`/api/mcp/servers/${encodeURIComponent(name)}/address`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(request),
	}, CONNECTOR_REQUEST_LINES.saveFailed);
}

/** Reset choices: the choices that can't be read are set aside, and every tool of every connector goes back to its default. */
export function resetMcpToolChoices(): Promise<{ reset: true }> {
	return fetchJson("/api/mcp/tool-choices/reset", { method: "POST" }, CONNECTOR_REQUEST_LINES.choicesResetFailed);
}

/** Sets one tool's choice, or clears it (null); `identity` is the connector as the page showed it. The connector's choices after. */
export function setMcpServerToolChoice(name: string, tool: string, choice: ConnectorToolChoice | null, identity: string | undefined): Promise<{ name: string; choices: Record<string, ConnectorToolChoice> }> {
	return fetchJson(`/api/mcp/servers/${encodeURIComponent(name)}/tools`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ tools: { [tool]: choice }, identity }),
	}, CONNECTOR_REQUEST_LINES.saveFailed);
}

export function startMcpServerLogin(name: string): Promise<{ started: boolean; pending?: boolean }> {
	return fetchJson(`/api/mcp/servers/${encodeURIComponent(name)}/login`, { method: "POST" }, CONNECTOR_REQUEST_LINES.signInStartFailed);
}

/** Why a sign-in failed: only "declined" (the person's own No), "busy", "too-slow" and "other" may get past it on a second try. */
export type McpLoginFailure = "needs-own-app" | "refused" | "declined" | "busy" | "no-sign-in" | "too-slow" | "other";

export function fetchMcpServerLoginState(name: string): Promise<{ pending: boolean; cause?: McpLoginFailure; detail?: string }> {
	return fetchJson(`/api/mcp/servers/${encodeURIComponent(name)}/login`, undefined, CONNECTOR_REQUEST_LINES.signInCheckFailed);
}

export function cancelMcpServerLogin(name: string): Promise<{ cancelled: boolean }> {
	return fetchJson(`/api/mcp/servers/${encodeURIComponent(name)}/login`, { method: "DELETE" }, t("Failed to cancel the login."));
}

export function logoutMcpServer(name: string): Promise<{ ok: boolean }> {
	return fetchJson(`/api/mcp/servers/${encodeURIComponent(name)}/logout`, { method: "POST" }, CONNECTOR_REQUEST_LINES.disconnectFailed);
}

export interface McpServerTestResult {
	ok: boolean;
	toolCount?: number;
	toolNames?: string[];
	needsAuth?: boolean;
	error?: string;
	/** The status the address answered with, when the test learned it. */
	httpStatus?: number;
	/** Why nothing answered, when the test could tell. */
	reach?: ConnectorReach;
	/** The connector changed while it was checked: the result is not about it any more. */
	superseded?: true;
	/** Why a program didn't start, when the check could tell. */
	programFailure?: ProgramStartFailure;
}

/** signal: stops the check; the server then stops the program and keeps nothing of it. */
export function testMcpServer(name: string, signal?: AbortSignal): Promise<McpServerTestResult> {
	return fetchJson(`/api/mcp/servers/${encodeURIComponent(name)}/test`, { method: "POST", signal }, t("Failed to test the connector."));
}
