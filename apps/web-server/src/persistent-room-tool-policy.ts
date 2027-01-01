import { MAKE_IMAGE_TOOL_NAME } from "./pictures/picture-words.js";
import { sha256Hex } from "./sha256-text.js";

export interface PersistentRoomToolPolicy {
	agentId: string;
	allowedToolNames: string[];
	blockedToolNames: string[];
	policySource: string;
}

const PERSISTENT_ROOM_POLICY_SOURCE = "web-server-static-room-web-research";
const PERSISTENT_ROOM_WORKSPACE_POLICY_SOURCE = "persistent-room-capability-policy-workspace";

export const PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES = ["ls", "find", "grep", "read"] as const;
export const PERSISTENT_ROOM_BOUNDED_WRITER_TOOL_NAMES = ["write", "edit"] as const;
export const PERSISTENT_ROOM_LOCAL_FILES_NATIVE_TOOL_NAMES = ["read", "ls", "find", "grep", "write", "edit"] as const;
export const PERSISTENT_ROOM_BASH_TOOL_NAME = "bash" as const;
export const PERSISTENT_ROOM_OUTSIDE_TOOL_NAME = "run_outside_box" as const;
export const PERSISTENT_ROOM_ASK_FOR_FOLDER_TOOL_NAME = "ask_for_folder" as const;
export const PERSISTENT_ROOM_ASK_FOR_COMMANDS_TOOL_NAME = "ask_for_commands" as const;
export const PERSISTENT_ROOM_ASK_FOR_COMPUTER_TOOL_NAME = "ask_for_computer" as const;
export const PERSISTENT_ROOM_WORKSPACE_TOOL_NAMES = [
	...PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES,
	...PERSISTENT_ROOM_BOUNDED_WRITER_TOOL_NAMES,
] as const;
export const PERSISTENT_ROOM_LOCAL_FILES_TOOL_NAMES = [...PERSISTENT_ROOM_LOCAL_FILES_NATIVE_TOOL_NAMES] as const;
// Retired tool names that may still appear in stored selections and policies.
// They translate forward instead of failing closed.
const PERSISTENT_ROOM_LEGACY_MARKDOWN_WRITE_TOOL_NAME = "write_markdown_file";
const PERSISTENT_ROOM_LEGACY_SPREADSHEET_READ_TOOL_NAME = "read_spreadsheet";
const PERSISTENT_ROOM_LEGACY_READONLY_WORKSPACE_TOOL_NAMES = ["ls", "find", "read"] as const;
const PERSISTENT_ROOM_LEGACY_STANDARD_WORKSPACE_TOOL_NAMES = ["ls", "find", "read", PERSISTENT_ROOM_LEGACY_MARKDOWN_WRITE_TOOL_NAME] as const;
const PERSISTENT_ROOM_LEGACY_SPREADSHEET_STANDARD_WORKSPACE_TOOL_NAMES = [
	...PERSISTENT_ROOM_LEGACY_STANDARD_WORKSPACE_TOOL_NAMES,
	PERSISTENT_ROOM_LEGACY_SPREADSHEET_READ_TOOL_NAME,
] as const;
const PERSISTENT_ROOM_LEGACY_LOCAL_FILES_TOOL_NAMES = [
	...PERSISTENT_ROOM_LOCAL_FILES_NATIVE_TOOL_NAMES,
	PERSISTENT_ROOM_LEGACY_SPREADSHEET_READ_TOOL_NAME,
] as const;
export const PERSISTENT_ROOM_WEB_RESEARCH_TOOL_NAMES = ["web_search", "fetch_url"] as const;
// The room's eyes on its own shelf (files core slice): read-only, fenced to
// personalized-agents/<roomId>/files/, default-on for every room — a dropped
// or room-made file is vouched-for content, the fetch_url trust class.
export const PERSISTENT_ROOM_SHELF_TOOL_NAMES = ["read_file", "search_file"] as const;
// The room's read of its own archived notes: read-only, fenced to this room's
// own archive file, default-on for every room — the other half of the pointer
// line a demoted topic carries in context. Every OTHER memory_* name stays
// blocked; this bundle is the single, named exception.
export const PERSISTENT_ROOM_MEMORY_TOOL_NAMES = ["memory_recall"] as const;
// The chat model's ask for a learn (persistent-room-learn-now-tool.ts): the second named memory_* exception, offered
// only where the room learns (memory-switch.ts), so the caller says when.
export const PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME = "memory_learn_now";
/** The guide of the running version, looked up on this computer (exxperts-guide.ts): a desktop room's own. */
export const EXXPERTS_GUIDE_TOOL_NAME = "exxperts_guide";
// The person's "forget" in the chat (persistent-room-forget-tool.ts): the third named memory_* exception, offered
// only where the caller says so (forgetOffered).
export const PERSISTENT_ROOM_FORGET_TOOL_NAME = "memory_forget";
// A call id as the first keys held it. Keys made from such ids are on disk (the saves' request ids, the undone lines, the
// archive's askedIn, History's links to a line), so these keep their form.
const KEPT_CALL_ID = /^[A-Za-z0-9_.:|-]{1,160}$/;
// Any other id (GPT through GitHub Copilot sends about 500 characters with "+", "/" and "=") is named by a digest of it:
// "~" is outside the kept form, so the two never meet; 128 bits make two calls of one conversation share one by chance
// with odds near n^2/2^129.
const DIGEST_CALL_ID = /^~[0-9a-f]{32}$/;

/**
 * The key of an answer's line under a forget, the same on the server and the page: the conversation and the step's call.
 * It names the delete's save (its request id), the Undo's save, and the archive rows a move took (ArchivedEntry.askedIn).
 */
export function forgottenRowKey(conversationId: string, callId: string): string {
	return `${conversationId}/${KEPT_CALL_ID.test(callId) ? callId : `~${sha256Hex(callId).slice(0, 32)}`}`;
}

/** Whether `key` is one forgottenRowKey makes, for a conversation id of ours. */
export function isForgottenRowKey(key: string): boolean {
	const at = key.indexOf("/");
	const callPart = key.slice(at + 1);
	return at > 0 && /^[A-Za-z0-9_.:-]{1,160}$/.test(key.slice(0, at)) && (KEPT_CALL_ID.test(callPart) || DIGEST_CALL_ID.test(callPart));
}

/**
 * The line's key a stored name of a step holds: a save's request id or an archive row's askedIn. One from before long
 * call ids were digested is "<conversation>/<the whole id>", and its line now names itself by the digest's key; one of
 * today's form is that key already.
 */
export function forgottenRowKeyOfSave(stored: unknown): string | undefined {
	if (typeof stored !== "string") return undefined;
	if (isForgottenRowKey(stored)) return stored;
	const at = stored.indexOf("/");
	return at > 0 ? forgottenRowKey(stored.slice(0, at), stored.slice(at + 1)) : undefined;
}
// The room's own browser (room-browser/browser-tool.ts), offered only where the caller says it runs.
export const PERSISTENT_ROOM_BROWSER_TOOL_NAME = "browser";
// One question for all the web pages an answer or a long job needs (ask-for-pages.ts), offered only where a yes lasts for the answer.
export const ASK_TO_OPEN_TOOL_NAME = "ask_to_open";
// Long jobs beside the chat and a scheduled task, a change to one or a new room, filled in for the person (room-jobs/job-tools.ts), offered only where the caller says they run.
export const PERSISTENT_ROOM_JOB_TOOL_NAMES = ["start_job", "check_jobs", "suggest_task", "change_task", "suggest_room"] as const;
// Single proxy tool from pi-mcp-adapter; which servers it can reach is
// governed by the user's mcp.json config, not by tool names.
export const PERSISTENT_ROOM_MCP_TOOL_NAMES = ["mcp"] as const;

export type PersistentRoomWorkspaceAccessModeLike = "bounded" | "localFiles";
export type PersistentRoomWorkspaceToolSelection =
	| { kind: "standard" }
	| { kind: "custom"; allowedToolNames: string[] };

const PERSISTENT_ROOM_WORKSPACE_TOOL_NAME_SET = new Set<string>(PERSISTENT_ROOM_WORKSPACE_TOOL_NAMES);
const PERSISTENT_ROOM_LOCAL_FILES_TOOL_NAME_SET = new Set<string>(PERSISTENT_ROOM_LOCAL_FILES_TOOL_NAMES);

const PERSISTENT_ROOM_BLOCKED_TOOL_NAMES = [
	"read",
	"bash",
	"run_outside_box",
	"edit",
	"write",
	"grep",
	"find",
	"ls",
	"delegate",
	"start_handoff",
	"return_handoff",
	"kb_*",
	"artifact_*",
	"mcp_*",
	"memory_*",
];

export interface PersistentRoomWorkspaceToolPolicyLike {
	workspaceAccessMode?: PersistentRoomWorkspaceAccessModeLike;
	modes?: { read?: boolean; write?: boolean };
	allowedToolNames?: string[];
	toolSelection?: PersistentRoomWorkspaceToolSelection;
}

function hasExactToolBundle(actualRaw: readonly string[], expected: readonly string[]): boolean {
	const actual = actualRaw.map((toolName) => String(toolName).trim()).filter(Boolean);
	return actual.length === expected.length && expected.every((toolName) => actual.includes(toolName));
}

function setEquals(actual: Set<string>, expected: readonly string[]): boolean {
	return actual.size === expected.length && expected.every((toolName) => actual.has(toolName));
}

function persistentRoomDefaultWorkspaceToolNamesForMode(workspaceAccessMode: PersistentRoomWorkspaceAccessModeLike): readonly string[] {
	return workspaceAccessMode === "localFiles" ? PERSISTENT_ROOM_LOCAL_FILES_TOOL_NAMES : PERSISTENT_ROOM_WORKSPACE_TOOL_NAMES;
}

function persistentRoomWorkspaceToolNameSetForMode(workspaceAccessMode: PersistentRoomWorkspaceAccessModeLike): Set<string> {
	return workspaceAccessMode === "localFiles" ? PERSISTENT_ROOM_LOCAL_FILES_TOOL_NAME_SET : PERSISTENT_ROOM_WORKSPACE_TOOL_NAME_SET;
}

function persistentRoomWorkspaceToolSelectionLabel(workspaceAccessMode: PersistentRoomWorkspaceAccessModeLike): string {
	return workspaceAccessMode === "localFiles" ? "local files workspace tool selection" : "bounded workspace tool selection";
}

function translateLegacyPersistentRoomWorkspaceToolName(toolName: string): string[] {
	if (toolName === PERSISTENT_ROOM_LEGACY_MARKDOWN_WRITE_TOOL_NAME) return [...PERSISTENT_ROOM_BOUNDED_WRITER_TOOL_NAMES];
	if (toolName === PERSISTENT_ROOM_LEGACY_SPREADSHEET_READ_TOOL_NAME) return [];
	return [toolName];
}

export function normalizePersistentRoomWorkspaceToolNameSubsetForMode(rawToolNames: unknown, workspaceAccessMode: PersistentRoomWorkspaceAccessModeLike, label = persistentRoomWorkspaceToolSelectionLabel(workspaceAccessMode)): string[] {
	if (!Array.isArray(rawToolNames)) throw new Error(`${label} must be an array of ${workspaceAccessMode === "localFiles" ? "Full access" : "bounded workspace"} tool names`);
	const allowedToolNames = persistentRoomWorkspaceToolNameSetForMode(workspaceAccessMode);
	const seenRawNames = new Set<string>();
	const seen = new Set<string>();
	for (const rawToolName of rawToolNames) {
		const rawName = String(rawToolName ?? "").trim();
		if (!rawName) throw new Error(`invalid ${workspaceAccessMode === "localFiles" ? "Full access" : "bounded workspace"} tool: (empty)`);
		if (seenRawNames.has(rawName)) throw new Error(`duplicate ${workspaceAccessMode === "localFiles" ? "Full access" : "bounded workspace"} tool: ${rawName}`);
		seenRawNames.add(rawName);
		for (const toolName of translateLegacyPersistentRoomWorkspaceToolName(rawName)) {
			if (!allowedToolNames.has(toolName)) throw new Error(`invalid ${workspaceAccessMode === "localFiles" ? "Full access" : "bounded workspace"} tool: ${toolName}`);
			seen.add(toolName);
		}
	}
	return persistentRoomDefaultWorkspaceToolNamesForMode(workspaceAccessMode).filter((toolName) => seen.has(toolName));
}

export function normalizePersistentRoomWorkspaceToolSelectionInput(rawSelection: unknown, options: { defaultToStandard?: boolean; workspaceAccessMode?: PersistentRoomWorkspaceAccessModeLike } = {}): PersistentRoomWorkspaceToolSelection {
	const workspaceAccessMode = options.workspaceAccessMode ?? "bounded";
	if (rawSelection == null || rawSelection === "") {
		if (options.defaultToStandard === false) throw new Error("workspace tool selection is required");
		return { kind: "standard" };
	}
	if (!rawSelection || typeof rawSelection !== "object" || Array.isArray(rawSelection)) throw new Error("workspace tool selection must be an object");
	const kind = String((rawSelection as any).kind ?? "").trim();
	if (kind === "standard") return { kind: "standard" };
	if (kind === "custom") {
		return { kind: "custom", allowedToolNames: normalizePersistentRoomWorkspaceToolNameSubsetForMode((rawSelection as any).allowedToolNames, workspaceAccessMode) };
	}
	throw new Error("workspace tool selection kind must be standard or custom");
}

export function normalizeStoredPersistentRoomWorkspaceToolSelection(rawSelection: unknown, workspaceAccessMode: PersistentRoomWorkspaceAccessModeLike = "bounded"): PersistentRoomWorkspaceToolSelection | undefined | null {
	if (rawSelection === undefined) return undefined;
	try {
		return normalizePersistentRoomWorkspaceToolSelectionInput(rawSelection, { defaultToStandard: false, workspaceAccessMode });
	} catch {
		return null;
	}
}

export function persistentRoomWorkspaceToolNamesForSelection(selection: PersistentRoomWorkspaceToolSelection, workspaceAccessMode: PersistentRoomWorkspaceAccessModeLike = "bounded"): string[] {
	if (selection.kind === "standard") return [...persistentRoomDefaultWorkspaceToolNamesForMode(workspaceAccessMode)];
	return normalizePersistentRoomWorkspaceToolNameSubsetForMode(selection.allowedToolNames, workspaceAccessMode);
}

function validSelectedWorkspaceToolNamesForModeOrEmpty(rawToolNames: readonly string[], workspaceAccessMode: PersistentRoomWorkspaceAccessModeLike): string[] {
	try {
		return normalizePersistentRoomWorkspaceToolNameSubsetForMode([...rawToolNames], workspaceAccessMode);
	} catch {
		return [];
	}
}

export function hasPersistentRoomReadonlyWorkspaceToolBundle(policy: PersistentRoomWorkspaceToolPolicyLike | null | undefined): boolean {
	return Boolean(policy?.modes?.read === true && (
		hasExactToolBundle(policy.allowedToolNames ?? [], PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES) ||
		hasExactToolBundle(policy.allowedToolNames ?? [], PERSISTENT_ROOM_LEGACY_READONLY_WORKSPACE_TOOL_NAMES)
	));
}

export function hasPersistentRoomStandardWorkspaceToolBundle(policy: PersistentRoomWorkspaceToolPolicyLike | null | undefined): boolean {
	return Boolean(policy?.modes?.read === true && (
		hasExactToolBundle(policy.allowedToolNames ?? [], PERSISTENT_ROOM_WORKSPACE_TOOL_NAMES) ||
		hasExactToolBundle(policy.allowedToolNames ?? [], PERSISTENT_ROOM_LEGACY_STANDARD_WORKSPACE_TOOL_NAMES) ||
		hasExactToolBundle(policy.allowedToolNames ?? [], PERSISTENT_ROOM_LEGACY_SPREADSHEET_STANDARD_WORKSPACE_TOOL_NAMES)
	));
}

function hasPersistentRoomStandardLocalFilesToolBundle(policy: PersistentRoomWorkspaceToolPolicyLike | null | undefined): boolean {
	return Boolean(policy?.modes?.read === true && (
		hasExactToolBundle(policy.allowedToolNames ?? [], PERSISTENT_ROOM_LOCAL_FILES_TOOL_NAMES) ||
		hasExactToolBundle(policy.allowedToolNames ?? [], PERSISTENT_ROOM_LEGACY_LOCAL_FILES_TOOL_NAMES)
	));
}

export function isPersistentRoomWorkspaceToolBundleEnabled(policy: PersistentRoomWorkspaceToolPolicyLike | null | undefined): boolean {
	return persistentRoomWorkspaceToolNamesForPolicy(policy).length > 0;
}

export function persistentRoomWorkspaceToolNamesForPolicy(policy: PersistentRoomWorkspaceToolPolicyLike | null | undefined): string[] {
	if (!policy || policy.modes?.read !== true) return [];
	const workspaceAccessMode = policy.workspaceAccessMode === "localFiles" ? "localFiles" : "bounded";
	if (policy.toolSelection) {
		return validSelectedWorkspaceToolNamesForModeOrEmpty(persistentRoomWorkspaceToolNamesForSelection(policy.toolSelection, workspaceAccessMode), workspaceAccessMode);
	}
	if (workspaceAccessMode === "localFiles") {
		// Backward-compatible activation for W5 local-files records that predate
		// configurable Full access tool selection. Empty or malformed legacy records
		// remain disabled rather than broadening unexpectedly.
		if (hasPersistentRoomStandardLocalFilesToolBundle(policy)) return [...PERSISTENT_ROOM_LOCAL_FILES_TOOL_NAMES];
		return [];
	}
	// Backward-compatible activation: old saved read-only/standard policies now
	// receive the current standard bounded workspace bundle. Empty or unknown
	// legacy records remain disabled.
	if (hasPersistentRoomReadonlyWorkspaceToolBundle(policy) || hasPersistentRoomStandardWorkspaceToolBundle(policy)) return [...PERSISTENT_ROOM_WORKSPACE_TOOL_NAMES];
	return [];
}

/**
 * A room's file tools as the Folder pane has them: all six, or Can change files
 * off (the four that read). Write or Edit off is Can change files off, a room
 * without List, Find or Search gets them back, and a room without Read has no
 * folder: null.
 */
export function persistentRoomFoldedToolSelection(toolNames: readonly string[]): PersistentRoomWorkspaceToolSelection | null {
	if (!toolNames.includes("read")) return null;
	return toolNames.includes("write") && toolNames.includes("edit") ? { kind: "standard" } : { kind: "custom", allowedToolNames: [...PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES] };
}

export function persistentRoomWorkspaceToolSelectionViewForPolicy(policy: PersistentRoomWorkspaceToolPolicyLike | null | undefined): { kind: "standard" | "custom"; allowedToolNames: string[] } {
	const workspaceAccessMode = policy?.workspaceAccessMode === "localFiles" ? "localFiles" : "bounded";
	if (policy?.toolSelection?.kind === "custom") return { kind: "custom", allowedToolNames: persistentRoomWorkspaceToolNamesForPolicy(policy) };
	const allowedToolNames = persistentRoomWorkspaceToolNamesForPolicy(policy);
	const defaultToolNames = persistentRoomDefaultWorkspaceToolNamesForMode(workspaceAccessMode);
	return allowedToolNames.length === defaultToolNames.length && setEquals(new Set(allowedToolNames), defaultToolNames)
		? { kind: "standard", allowedToolNames }
		: { kind: "custom", allowedToolNames };
}

/**
 * Persistent rooms start from a deliberately narrow tool surface.
 *
 * No tool should enter the persistent-room provider context unless it is
 * explicitly added here or through a validated capability policy. Web research
 * is allowed in every room; bounded workspace tools are reintroduced only when
 * a workspace capability policy is active. Broad mutation tools, shell,
 * routing, memory, KB, artifact, and MCP tools remain omitted unless a later
 * policy explicitly reintroduces them.
 */
export function getPersistentRoomToolPolicy(agentId: string, input: { workspaceToolsEnabled?: boolean; readOnlyWorkspaceToolsEnabled?: boolean; workspaceToolNames?: readonly string[]; workspaceAccessMode?: PersistentRoomWorkspaceAccessModeLike; bashEnabled?: boolean; bashRuntimeAllowed?: boolean; outsideToolOffered?: boolean; asks?: { folder: boolean; commands: boolean; computer?: boolean }; learnNow?: boolean; forget?: boolean; browser?: boolean; jobs?: boolean; asksForPages?: boolean; guide?: boolean; pictures?: boolean; } = {}): PersistentRoomToolPolicy {
	const workspaceToolsEnabled = input.workspaceToolsEnabled === true || input.readOnlyWorkspaceToolsEnabled === true;
	const workspaceAccessMode = input.workspaceAccessMode ?? "bounded";
	const workspaceToolNames = workspaceToolsEnabled
		? input.workspaceToolNames === undefined
			? [...persistentRoomDefaultWorkspaceToolNamesForMode(workspaceAccessMode)]
			: validSelectedWorkspaceToolNamesForModeOrEmpty(input.workspaceToolNames, workspaceAccessMode)
		: [];
	const bashToolNames = workspaceAccessMode === "localFiles" && input.bashEnabled === true && input.bashRuntimeAllowed === true ? [PERSISTENT_ROOM_BASH_TOOL_NAME, ...(input.outsideToolOffered === true ? [PERSISTENT_ROOM_OUTSIDE_TOOL_NAME] : [])] : [];
	const allowedToolNames = [
		...PERSISTENT_ROOM_WEB_RESEARCH_TOOL_NAMES,
		...PERSISTENT_ROOM_SHELF_TOOL_NAMES,
		...PERSISTENT_ROOM_MEMORY_TOOL_NAMES,
		...PERSISTENT_ROOM_MCP_TOOL_NAMES,
		...workspaceToolNames,
		...bashToolNames,
		// A live turn at the computer: the room asks for a folder in any room, for commands where they could come on, and for a Linux computer of its own where it could have one.
		...(input.asks?.folder ? [PERSISTENT_ROOM_ASK_FOR_FOLDER_TOOL_NAME] : []),
		...(input.asks?.commands ? [PERSISTENT_ROOM_ASK_FOR_COMMANDS_TOOL_NAME] : []),
		...(input.asks?.computer ? [PERSISTENT_ROOM_ASK_FOR_COMPUTER_TOOL_NAME] : []),
		...(input.learnNow ? [PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME] : []),
		...(input.forget ? [PERSISTENT_ROOM_FORGET_TOOL_NAME] : []),
		...(input.browser ? [PERSISTENT_ROOM_BROWSER_TOOL_NAME] : []),
		...(input.jobs ? PERSISTENT_ROOM_JOB_TOOL_NAMES : []),
		...(input.asksForPages ? [ASK_TO_OPEN_TOOL_NAME] : []),
		...(input.guide ? [EXXPERTS_GUIDE_TOOL_NAME] : []),
		...(input.pictures ? [MAKE_IMAGE_TOOL_NAME] : []),
	];
	const allowedSet = new Set<string>(allowedToolNames);
	return {
		agentId,
		allowedToolNames,
		blockedToolNames: PERSISTENT_ROOM_BLOCKED_TOOL_NAMES.filter((toolName) => !allowedSet.has(toolName)),
		policySource: workspaceToolsEnabled ? PERSISTENT_ROOM_WORKSPACE_POLICY_SOURCE : PERSISTENT_ROOM_POLICY_SOURCE,
	};
}

/**
 * Does a tool the session actually registered break the policy? A blocked name
 * is either exact or a `name_*` prefix, and the allowlist ALWAYS wins: a
 * prefix exists to keep a family out wholesale, while a name on the allowlist
 * was put there deliberately, tool by tool. Without that order `memory_recall`
 * — the one memory tool every room has — would be read as a leak by the
 * `memory_*` prefix that keeps the rest of that family out.
 *
 * Every caller that enforces the blocked list goes through here, so the family
 * rule and its exceptions are decided in exactly one place.
 */
export function persistentRoomBlockedToolLeaks(policy: PersistentRoomToolPolicy, sessionToolNames: readonly string[]): string[] {
	const allowedSet = new Set<string>(policy.allowedToolNames);
	const matchesBlockedToolName = (blocked: string, toolName: string): boolean =>
		blocked.endsWith("*") ? toolName.startsWith(blocked.slice(0, -1)) : toolName === blocked;
	return sessionToolNames.filter((toolName) => !allowedSet.has(toolName) && policy.blockedToolNames.some((blocked) => matchesBlockedToolName(blocked, toolName)));
}
