import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	AuthStorage,
	createAgentSession,
	DefaultResourceLoader,
	getAgentDir,
	ModelRegistry,
	SessionManager,
	type AgentSession,
	type CreateAgentSessionOptions,
	type ExtensionUIContext,
} from "@exxeta/exxperts-runtime";
import { type BackgroundRunModelLock, type BackgroundRunTarget } from "./background-runs.js";
import {
	beginPersistentAgentTurn,
	buildPersistentAgentBootContext,
	buildPersistentAgentCurrentIdentitySection,
	buildPersistentRoomCurrentWorkspaceSection,
	createPersistentAgentPiSessionJsonlThreadRuntime,
	createPersistentRoomAutoDeclinedQuestionLog,
	finishPersistentAgentTurn,
	getPersistentAgentThread,
	openPersistentAgentPiSessionManager,
	readPersistentAgentBootPromptSnapshot,
	writePersistentAgentThread,
	type PersistentAgentModelLock,
	type PersistentAgentThreadRecord,
} from "./persistent-agents.js";
import { rememberSentenceModelName } from "./checkpoint-compression.js";
import { modelNotOnAccount, modelNotOnAccountSentence } from "./model-not-on-account.js";
import { buildPersistentRoomRestoredLiveThreadContext } from "./persistent-room-resume-context.js";
import { createTurnStepLog, landedTextAfter } from "./persistent-room-turn-steps.js";
import { readPersistentRoomInstructionsNow } from "./persistent-room-instructions.js";
import { nextRoomStateMessage } from "./room-state-message.js";
import { kernelRulesNowInForceSection } from "./persistent-agent-constitution.js";
import { READ_SKILL_TOOL_NAME } from "./persistent-room-skill-tool.js";
import {
	getPersistentRoomToolPolicy,
	PERSISTENT_ROOM_ASK_FOR_COMMANDS_TOOL_NAME,
	PERSISTENT_ROOM_FORGET_TOOL_NAME,
	PERSISTENT_ROOM_ASK_FOR_FOLDER_TOOL_NAME,
	PERSISTENT_ROOM_BASH_TOOL_NAME,
	PERSISTENT_ROOM_MEMORY_TOOL_NAMES,
	PERSISTENT_ROOM_OUTSIDE_TOOL_NAME,
	PERSISTENT_ROOM_SHELF_TOOL_NAMES,
} from "./persistent-room-tool-policy.js";
import {
	resolvePersistentRoomEffectiveWorkspacePolicy,
	persistentRoomRuntimeCwdForEffectiveWorkspacePolicy,
} from "./persistent-room-workspace-policy.js";
import {
	createPersistentRoomWorkspaceTools,
} from "./persistent-room-workspace-tools.js";

import contentPolicyExt from "../../../pi-package/extensions/content-policy/index.js";
import permissionsExt from "../../../pi-package/extensions/permissions/index.js";
import artifactsExt from "../../../pi-package/extensions/artifacts/index.js";
import { createRoomScopedMcpExtension } from "../../../pi-package/extensions/mcp/index.js";
import { endCutSession, endRoomSession, endUnderWay, followAsks, followRuns } from "./room-session-end.js";
import { createStopLimit, TurnEndForced } from "./turn-forced-end.js";
import webSearchExt from "../../../pi-package/extensions/web-search/index.js";
import { createNativeProviderSearchExtension, resolveNativeProviderSearchDecision, shouldRegisterClientWebSearch } from "../../../pi-package/extensions/web-search/native-provider-search.js";
import fetchUrlExt from "../../../pi-package/extensions/fetch_url/index.js";
import { createRoomWebReaderExtension } from "./room-web-reader.js";
import { roomReachesFreely, unprotectedRoomOnAuto } from "./persistent-room-bash-settings.js";
import { protectionJudgesFolder } from "./persistent-room-protection.js";
import { conversationFolder } from "./room-box/windows/windows-engine.js";
import { FREE_READER_LINE } from "./room-box/card-text.js";
import toolResultAgingExt from "../../../pi-package/extensions/tool-result-aging/index.js";
import declinedTurnsExt from "./declined-turns.js";
import { keepAppTurnFailure } from "./failed-prompt-step-back.js";
import { SERVER_STOPPED_REASON, STOP_SCHEDULED_RUN_SENTENCE, answerAlreadyEnded, trackRunningWork } from "./server-stop.js";
import { callCacheRetention } from "./memory-call-cache.js";
import { roomLoaderSettings } from "./room-loader-settings.js";
import { oneChatOn } from "./one-chat-switch.js";
import { roomSessionSettings } from "./room-session-settings.js";
import { withRoomSaveLock } from "./memory-commit.js";
import { closeOwedLocked, finishCutCloseLocked, startTextNow } from "./room-segment-close.js";
import { roomShorteningExtension, shorteningDueForSession } from "./room-shortening.js";
import { chatAtPause } from "./memory-pause.js";
import { letTurnIn, markScheduledPrompt, markTurnSentWhileOff, noteTurnAtSend, turnAtSend, type TurnAtSend } from "./memory-off-marks.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { answerAskerOf } from "./room-answer-asker.js";
import { appendFewerNotesLine, connectorLinesFor } from "./room-change-line.js";
import { refreshPersistentAgentThreadForMemorySwitch } from "./persistent-agent-conversation-model.js";
import { answerlessCallMovedNothing, appendUsage, modelCallMetadata, resolveUsageAuthType, type UsageCall } from "./usage-log.js";
import { settleConversationEffortChoice } from "./persistent-room-effort-settings.js";
import { settleRoom } from "./room-settle.js";
import { RoomBox } from "./room-box/box-session.js";
import { roomBoxComputer, roomBoxSettled } from "./room-box/box-available.js";
import { fileToolsWait } from "./room-box/windows/folder-wait.js";
import { messageWithoutMark, nothingNewIn, pathAsksOnlyNew, stepBackBeforeRun, TELL_EVERY_TIME_REQUEST, TELL_ONLY_NEW_REQUEST } from "./scheduled-run-nothing-new.js";
import { openScheduledRunQuestions, type ScheduledRunAsks, type ScheduledRunQuestions } from "./scheduled-run-questions.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const REPO_ROOT = process.env.EXXETA_HOME ? path.resolve(process.env.EXXETA_HOME) : path.resolve(__dirname, "..", "..", "..");
const SCHEDULED_ITEM_ID_PATTERN = /[^a-zA-Z0-9_-]+/g;
const LEGACY_RUNTIME_NOT_SUPPORTED = "legacy_runtime_not_supported";

type RuntimeModel = NonNullable<CreateAgentSessionOptions["model"]>;

export interface PersistentRoomBackgroundExecutionInput {
	roomId: string;
	target: BackgroundRunTarget;
	prompt: string;
	executionId: string;
	turnId?: string;
	connectionId?: string;
	cwd?: string;
	agentDir?: string;
	modelRegistry?: ModelRegistry;
	allowLegacyTranscriptRecap?: boolean;
	/** Ends the turn as a server stop does; its reason, an Error with a code, is the run's line and code. */
	signal?: AbortSignal;
	/** Takes what a cut run spent, when it is cut or when the process exits under it, so possibly twice. */
	onCut?: (spent: PersistentRoomBackgroundSpend) => void;
	/** How the run's questions wait for an answer (scheduled-run-questions.ts); without it, nobody can answer them. */
	questions?: ScheduledRunAsks;
	/** An answer with nothing new leaves nothing in the chat (scheduled-run-nothing-new.ts). */
	tellOnlyNew?: boolean;
	/** The room learns nothing from this run, whatever its own Memory says. */
	memoryOff?: boolean;
}

/** What a run spent: its model and the tokens of all its messages. */
export type PersistentRoomBackgroundSpend = Pick<PersistentRoomBackgroundExecutionResult, "model" | "usage">;

export interface PersistentRoomBackgroundExecutionResult {
	roomId: string;
	threadId: string;
	targetKind: "resume-thread" | "fresh-thread";
	model: BackgroundRunModelLock;
	assistantText: string;
	usage?: {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
		totalTokens?: number;
		cost?: number;
		calls?: UsageCall[];
	};
	items: {
		userItemId: string;
		assistantItemId: string;
	};
	/** Titles of the dialogs the run's questions declined for want of an answer, deduplicated, in the order they came up. */
	declinedQuestions?: string[];
	/** The run had nothing new to tell: assistantText is what it checked, and the chat holds nothing of it. */
	nothingNew?: true;
	/** The run's conversation was made for it alone and holds nothing now: the caller deletes it once the answer is kept with the run. */
	dropThread?: true;
	thread: PersistentAgentThreadRecord;
}

interface PreparedPersistentRoomBackgroundExecution {
	roomId: string;
	threadId: string;
	targetKind: "resume-thread" | "fresh-thread";
	modelLock: PersistentAgentModelLock;
	thread: PersistentAgentThreadRecord;
	sessionManager: SessionManager;
	rawSystemPrompt?: string;
	/** Set when the run's prompt reads a start text in place of the conversation's own: the one the close writes after a shortening before the prompt, or memory as it stands now (startTextWithNotesNow). */
	startTextAfterShortening?: { text?: string };
	promptPrefix?: string;
	runtimeCwd: string;
	workspaceCapability?: {
		workspaceAccessMode?: "bounded" | "localFiles";
		workspaceLabel: string;
		rootCount: number;
		pathAccess?: "workspace-only" | "local-files";
		availableToolNames: string[];
		writeEnabled: boolean;
		bashEnabled: boolean;
		commandsChangeFiles?: boolean;
		nativePiFilesystemToolsEnabled?: boolean;
	};
}

function safeExecutionId(value: unknown): string {
	const normalized = String(value ?? "").trim().replace(SCHEDULED_ITEM_ID_PATTERN, "_").slice(0, 96);
	if (!normalized) throw new Error("persistent-room background execution id is required");
	return normalized;
}

const SCHEDULED_USER_ITEM_PREFIX = "scheduled-user-";
// A page's own keys start `i_` (apps/web-ui/src/room-thread-items.ts), so none starts like this.
const SCHEDULED_ANSWER_KEY_PREFIX = "sched_";

export function scheduledPromptBackgroundUserItemId(executionId: string): string {
	return `${SCHEDULED_USER_ITEM_PREFIX}${safeExecutionId(executionId)}`;
}

/** Whether a conversation's last message on the person's side is a scheduled run's prompt: sent by the app, never handed to the person. A run on its own names it `scheduled-user-<run>`, one through the room's live session by its key. */
export function lastUserItemIsScheduledPrompt(items: ReadonlyArray<unknown> | undefined): boolean {
	const lastUser = [...(items ?? [])].reverse().find((item) => (item as { kind?: unknown } | null)?.kind === "user") as { id?: unknown } | undefined;
	return typeof lastUser?.id === "string" && (lastUser.id.startsWith(SCHEDULED_USER_ITEM_PREFIX) || lastUser.id.startsWith(SCHEDULED_ANSWER_KEY_PREFIX));
}

/** The key of a scheduled answer run through the room's live session: its question's id, and its parts' `<key>-a<n>` (thread-items-by-id.ts). */
export function scheduledAnswerKey(executionId: string): string {
	return `${SCHEDULED_ANSWER_KEY_PREFIX}${safeExecutionId(executionId).replace(/[^A-Za-z0-9_]/g, "_")}`.slice(0, 80);
}

export function scheduledPromptBackgroundAssistantItemId(executionId: string): string {
	return `scheduled-assistant-${safeExecutionId(executionId)}`;
}

export function scheduledPromptBackgroundFailureItemId(executionId: string): string {
	return `scheduled-failure-${safeExecutionId(executionId)}`;
}

export function scheduledPromptBackgroundThreadId(executionId: string): string {
	return `sched_${safeExecutionId(executionId)}`.slice(0, 120);
}

function modelLocksEqual(a: Pick<PersistentAgentModelLock, "provider" | "model">, b: Pick<PersistentAgentModelLock, "provider" | "model">): boolean {
	return a.provider === b.provider && a.model === b.model;
}

function cloneModelLock(model: BackgroundRunModelLock | PersistentAgentModelLock): PersistentAgentModelLock {
	return { provider: model.provider, model: model.model, ...(model.label ? { label: model.label } : {}) };
}

function resolveRuntimeModel(registry: ModelRegistry, modelLock: PersistentAgentModelLock): RuntimeModel {
	const model = registry.find(modelLock.provider, modelLock.model);
	if (!model) throw new Error(`scheduled persistent-room model not found: ${modelLock.provider}/${modelLock.model}`);
	if (!registry.hasConfiguredAuth(model)) throw new Error(`scheduled persistent-room model provider not connected: ${modelLock.provider}`);
	return model;
}

function runtimeModelLock(modelLock: PersistentAgentModelLock, model: RuntimeModel): PersistentAgentModelLock {
	return { provider: modelLock.provider, model: modelLock.model, ...(model.name ? { label: model.name } : modelLock.label ? { label: modelLock.label } : {}) };
}

function textFromMessageParts(content: unknown): string {
	if (!Array.isArray(content)) return "";
	return content
		.filter((part: any) => part?.type === "text" && typeof part.text === "string")
		.map((part: any) => part.text)
		.join("\n")
		.trim();
}

/** A scheduled answer's spend so far with one more assistant message's added: multi-message turns account fully. */
export function addMessageUsage(sum: PersistentRoomBackgroundExecutionResult["usage"], message: any): PersistentRoomBackgroundExecutionResult["usage"] {
	const messageUsage = usageFromMessage(message);
	if (!messageUsage) return sum;
	return sum
		? {
			input: (sum.input ?? 0) + (messageUsage.input ?? 0),
			output: (sum.output ?? 0) + (messageUsage.output ?? 0),
			cacheRead: (sum.cacheRead ?? 0) + (messageUsage.cacheRead ?? 0),
			cacheWrite: (sum.cacheWrite ?? 0) + (messageUsage.cacheWrite ?? 0),
			totalTokens: (sum.totalTokens ?? 0) + (messageUsage.totalTokens ?? 0),
			cost: (sum.cost ?? 0) + (messageUsage.cost ?? 0),
			calls: [...(sum.calls ?? []), ...(messageUsage.calls ?? [])],
		}
		: messageUsage;
}

function usageFromMessage(message: any): PersistentRoomBackgroundExecutionResult["usage"] | undefined {
	const usage = message.usage;
	if (!usage) return undefined;
	const input = usage.input ?? 0;
	const output = usage.output ?? 0;
	const cacheRead = usage.cacheRead ?? 0;
	return {
		input,
		output,
		cacheRead,
		cacheWrite: usage.cacheWrite ?? 0,
		totalTokens: usage.totalTokens ?? 0,
		cost: usage.cost?.total ?? 0,
		calls: answerlessCallMovedNothing(message) ? [] : [{ input, output, cacheRead }],
	};
}

export { SCHEDULED_QUESTION_DECLINED } from "./scheduled-run-questions.js";

/** A UI for a session nobody watches: every question it asks is refused with `rejectMessage`. */
export function createHeadlessUiContext(rejectMessage: string): ExtensionUIContext {
	const reject = async () => {
		throw new Error(rejectMessage);
	};
	return {
		select: reject,
		confirm: reject,
		input: reject,
		// The connector gate's question (mcp/room-scope.ts): a tool the room allowed never asks, so it runs before this.
		askConnector: reject,
		notify() {},
		setStatus() {},
		// The connector adapter colours its status line right after it connects; without this, that connect reads as failed.
		theme: { fg: (_color: string, text: string) => text },
		setWorkingMessage() {},
		setWorkingIndicator() {},
		setHiddenThinkingLabel() {},
		setWidget() {},
		onTerminalInput() { return () => {}; },
	} as unknown as ExtensionUIContext;
}

function upsertItem(items: unknown[], item: Record<string, unknown>): unknown[] {
	const id = String(item.id ?? "");
	if (!id) return [...items, item];
	let replaced = false;
	const next = items.map((existing: any) => {
		if (String(existing?.id ?? "") !== id) return existing;
		replaced = true;
		return { ...existing, ...item };
	});
	return replaced ? next : [...next, item];
}

// A question a run's bridge declined for want of an answer fails its tool. The
// run itself must say so in the transcript, deterministically, instead of
// hoping the answer mentions it.
export function scheduledPromptBackgroundDeclinedQuestionItemIdPrefix(executionId: string): string {
	return `scheduled-declined-${safeExecutionId(executionId)}`;
}

/**
 * The provider refused the room's model for this account (its plan, its
 * admin): the run fails with the plain sentence and its own code, which the
 * Scheduled tasks pane says in the same words. The raw words stay out.
 */
export class ScheduledModelNotOnAccountError extends Error {
	readonly code = "model_not_on_account";
	constructor(model: { provider: string; model: string; label?: string }) {
		super(modelNotOnAccountSentence(rememberSentenceModelName(model), model.provider));
		this.name = "ScheduledModelNotOnAccountError";
	}
}

function appendFailureItem(items: unknown[], executionId: string, message: string): unknown[] {
	return upsertItem(items, {
		kind: "system",
		id: scheduledPromptBackgroundFailureItemId(executionId),
		text: message,
		level: "error",
	});
}

function promptWithRestoredLegacyContext(prompt: string, thread: PersistentAgentThreadRecord): string {
	// Never trusts a streaming mark, and not by accident of call ordering. A
	// background run restores a thread written before it started, and the only
	// turn it will ever hold is its own, which has not written any of these
	// items. So every mark in here belongs to a session that stopped writing,
	// whether it finished cleanly or the browser was closed on top of it.
	const restored = buildPersistentRoomRestoredLiveThreadContext(thread.items ?? [], false);
	if (!restored) return prompt;
	return [restored.block, "", prompt].join("\n");
}

function backgroundBashUnavailablePromptPrefix(bashEnabled: boolean): string | undefined {
	return bashEnabled ? "A scheduled run can't run commands. Do the task with the file tools, or say what it needed." : undefined;
}

function backgroundWorkspaceCapability(effectiveWorkspacePolicy: ReturnType<typeof resolvePersistentRoomEffectiveWorkspacePolicy>) {
	const capability = effectiveWorkspacePolicy.capability;
	if (!capability || capability.availableToolNames.length === 0) return undefined;
	return { ...capability, bashEnabled: false, commandsChangeFiles: false };
}

export function preparePersistentRoomBackgroundExecution(input: PersistentRoomBackgroundExecutionInput, modelLock: PersistentAgentModelLock): PreparedPersistentRoomBackgroundExecution {
	const roomId = String(input.roomId ?? "").trim();
	if (!roomId) throw new Error("persistent-room background execution room id is required");
	settleRoom(roomId);
	const fallbackCwd = input.cwd ?? REPO_ROOT;
	if (input.target.kind === "fresh-thread") {
		const threadId = scheduledPromptBackgroundThreadId(input.executionId);
		const effectiveWorkspacePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(roomId, threadId);
		const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(effectiveWorkspacePolicy, fallbackCwd);
		const workspaceCapability = backgroundWorkspaceCapability(effectiveWorkspacePolicy);
		const promptPrefix = backgroundBashUnavailablePromptPrefix(effectiveWorkspacePolicy.bashEnabled);
		const write = writePersistentAgentThread(roomId, threadId, {
			state: "standby",
			origin: "home",
			model: modelLock,
			items: [],
		}, {
			createRuntime: ({ instance, threadId: createdThreadId, model }) => createPersistentAgentPiSessionJsonlThreadRuntime({
				agentId: instance.agentId,
				threadId: createdThreadId,
				model,
				cwd: runtimeCwd,
				...(workspaceCapability ? { workspaceCapability } : {}),
			}),
		});
		if (write.thread.runtime.kind !== "pi-session-jsonl") throw new Error("fresh scheduled persistent-room runtime must use Pi session JSONL");
		return {
			roomId,
			threadId,
			targetKind: "fresh-thread",
			modelLock,
			thread: write.thread,
			runtimeCwd,
			sessionManager: openPersistentAgentPiSessionManager(roomId, write.thread.runtime, runtimeCwd),
			rawSystemPrompt: readPersistentAgentBootPromptSnapshot(roomId, write.thread.runtime),
			startTextAfterShortening: {},
			...(promptPrefix ? { promptPrefix } : {}),
			...(workspaceCapability ? { workspaceCapability } : {}),
		};
	}

	if (input.target.kind !== "resume-thread") throw new Error(`unsupported persistent-room background target: ${input.target.kind}`);
	const threadId = String(input.target.threadId ?? "").trim();
	if (!threadId) throw new Error("resume scheduled persistent-room target is missing thread id");
	const thread = getPersistentAgentThread(roomId, threadId);
	if (!thread || thread.state === "closed") throw new Error(`persistent-room background target thread is missing or closed: ${threadId}`);
	if (!modelLocksEqual(thread.model, modelLock)) {
		throw new Error(`scheduled persistent-room target model mismatch: expected ${thread.model.provider}/${thread.model.model}, got ${modelLock.provider}/${modelLock.model}`);
	}
	const effectiveWorkspacePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(roomId, threadId);
	const runtimeCwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(effectiveWorkspacePolicy, fallbackCwd);
	const workspaceCapability = backgroundWorkspaceCapability(effectiveWorkspacePolicy);
	const promptPrefix = backgroundBashUnavailablePromptPrefix(effectiveWorkspacePolicy.bashEnabled);
	if (thread.runtime.kind === "pi-session-jsonl") {
		return {
			roomId,
			threadId,
			targetKind: "resume-thread",
			modelLock: cloneModelLock(thread.model),
			thread,
			runtimeCwd,
			sessionManager: openPersistentAgentPiSessionManager(roomId, thread.runtime, runtimeCwd),
			// A resumed thread runs on its frozen boot snapshot, as a live turn
			// does; the instructions the user changed since ride the room-state
			// message (createRoomStateExtension), so a scheduled turn follows the
			// current text too.
			rawSystemPrompt: readPersistentAgentBootPromptSnapshot(roomId, thread.runtime),
			startTextAfterShortening: {},
			...(promptPrefix ? { promptPrefix } : {}),
			...(workspaceCapability ? { workspaceCapability } : {}),
		};
	}
	if (thread.runtime.kind === "transcript-recap-v1") {
		if (input.allowLegacyTranscriptRecap === false) {
			const error = new Error("Legacy transcript-recap persistent-room runtime is not supported for scheduled background execution in this worker configuration.");
			(error as any).code = LEGACY_RUNTIME_NOT_SUPPORTED;
			throw error;
		}
		const bootContext = buildPersistentAgentBootContext({
			agentId: roomId,
			conversationId: threadId,
			sessionId: null,
			model: modelLock,
			...(workspaceCapability ? { workspaceCapability } : {}),
		});
		return {
			roomId,
			threadId,
			targetKind: "resume-thread",
			modelLock: cloneModelLock(thread.model),
			thread,
			runtimeCwd,
			sessionManager: SessionManager.inMemory(runtimeCwd),
			rawSystemPrompt: bootContext.systemPrompt,
			promptPrefix: [promptWithRestoredLegacyContext("", thread).trim(), promptPrefix].filter(Boolean).join("\n\n"),
			...(workspaceCapability ? { workspaceCapability } : {}),
		};
	}
	throw new Error(`unsupported persistent-room runtime kind: ${(thread.runtime as any)?.kind ?? "unknown"}`);
}

/** Clears a room's policy from the process once the permissions extension has
 * read it, which it does before its first await. Never put back what was there:
 * while two rooms' calls overlap, that would be the other room's values, left
 * for every terminal started later to inherit. */
export function clearPersistentRoomSettings(): void {
	delete process.env.EXXETA_PERSISTENT_ROOM_SESSION;
	delete process.env.EXXETA_PERSISTENT_ROOM_AGENT;
	delete process.env.EXXETA_PERSISTENT_ROOM_WORKSPACE_ACCESS_MODE;
	delete process.env.EXXETA_PERSISTENT_ROOM_WORKSPACE_TOOLS;
	delete process.env.EXXETA_PERSISTENT_ROOM_BASH_ENABLED;
	delete process.env.EXXETA_PERSISTENT_ROOM_EXECUTION_CONTEXT;
}

export function createPersistentRoomPermissionsExtension(roomId: string, workspaceToolNames: string[], workspaceToolsEnabled: boolean, workspaceAccessMode: "bounded" | "localFiles") {
	return async (pi: any) => {
		if (workspaceToolsEnabled) {
			process.env.EXXETA_PERSISTENT_ROOM_SESSION = "1";
			process.env.EXXETA_PERSISTENT_ROOM_AGENT = roomId;
			process.env.EXXETA_PERSISTENT_ROOM_WORKSPACE_ACCESS_MODE = workspaceAccessMode;
			process.env.EXXETA_PERSISTENT_ROOM_WORKSPACE_TOOLS = workspaceToolNames.join(",");
			delete process.env.EXXETA_PERSISTENT_ROOM_BASH_ENABLED;
			process.env.EXXETA_PERSISTENT_ROOM_EXECUTION_CONTEXT = "background";
		} else {
			clearPersistentRoomSettings();
		}
		try {
			await (permissionsExt as any)(pi);
		} finally {
			clearPersistentRoomSettings();
		}
	};
}

/** Shelf tools and the memory archive read are live-session custom tools; no
 * such tool object is ever registered for a background run, so their names
 * would sit inert in the allowlist. The mcp proxy IS registered here
 * (room-scoped extension), so it stays. */
export function persistentRoomBackgroundSessionToolNames(allowedToolNames: readonly string[]): string[] {
	const liveOnlyToolNames = new Set<string>([...PERSISTENT_ROOM_SHELF_TOOL_NAMES, ...PERSISTENT_ROOM_MEMORY_TOOL_NAMES]);
	return allowedToolNames.filter((toolName) => !liveOnlyToolNames.has(toolName));
}

/**
 * A scheduled answer's tools out of a live session's: a scheduled run's own,
 * the file tools and research, never a command, a question for a person at the
 * computer, or a tool a scheduled run never has (the shelf, memory, skills), or the person's forget.
 */
export function scheduledAnswerToolNames(activeToolNames: readonly string[]): string[] {
	const notScheduled = new Set<string>([PERSISTENT_ROOM_BASH_TOOL_NAME, PERSISTENT_ROOM_OUTSIDE_TOOL_NAME, PERSISTENT_ROOM_ASK_FOR_FOLDER_TOOL_NAME, PERSISTENT_ROOM_ASK_FOR_COMMANDS_TOOL_NAME, READ_SKILL_TOOL_NAME, PERSISTENT_ROOM_FORGET_TOOL_NAME]);
	return persistentRoomBackgroundSessionToolNames(activeToolNames).filter((toolName) => !notScheduled.has(toolName));
}

/**
 * The room-state message a live turn sends (room-state-message.ts), with what
 * a background run can use: who the room is, the instructions in force and
 * its workspace, which never has bash here. It has no skills, read_file or
 * search_file, so their parts are left out; the next live turn's copy differs and is sent
 * whole. The run's copy is saved to the thread, so a live turn after it reads
 * the latest state from the session as it does after its own turns.
 */
function createRoomStateExtension(roomId: string, thread: PersistentAgentThreadRecord, workspacePolicy: Parameters<typeof buildPersistentRoomCurrentWorkspaceSection>[0], free: boolean, startTextAfterShortening?: { text?: string }) {
	const bootedFingerprint = thread.runtime.kind === "pi-session-jsonl" ? thread.runtime.instructionsFingerprint : undefined;
	return (pi: any) => {
		pi.on("before_agent_start", async (event: { systemPrompt: string }, ctx: { sessionManager: SessionManager }) => {
			let workspace: string | null = null;
			try {
				workspace = `${buildPersistentRoomCurrentWorkspaceSection(workspacePolicy, { scheduled: true })}${free ? FREE_READER_LINE : ""}`;
			} catch (error) {
				console.warn(`scheduled run: current workspace section build failed: ${(error as Error)?.message ?? error}`);
			}
			const message = nextRoomStateMessage({
				run: "scheduled",
				identity: buildPersistentAgentCurrentIdentitySection(roomId),
				rules: kernelRulesNowInForceSection(event.systemPrompt),
				instructions: readPersistentRoomInstructionsNow(roomId, event.systemPrompt, bootedFingerprint !== undefined ? { bootedFingerprint } : {}),
				workspace,
			}, ctx.sessionManager);
			// The start text as memory stands now: after a shortening before the prompt, or once the notes were saved since the conversation's start text was written (startTextWithNotesNow).
			const systemPrompt = startTextAfterShortening?.text;
			return message || systemPrompt ? { ...(message ? { message } : {}), ...(systemPrompt ? { systemPrompt } : {}) } : undefined;
		});
	};
}

async function createPersistentRoomBackgroundSession(input: {
	roomId: string;
	threadId: string;
	model: RuntimeModel;
	prepared: PreparedPersistentRoomBackgroundExecution;
	cwd: string;
	agentDir: string;
	modelRegistry: ModelRegistry;
	questions: ScheduledRunQuestions;
	box: RoomBox | null;
}) {
	const effectiveWorkspacePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(input.roomId, input.threadId);
	const workspaceToolNames = effectiveWorkspacePolicy.allowedToolNames;
	const workspaceToolsEnabled = effectiveWorkspacePolicy.workspaceToolsEnabled;
	const toolPolicy = getPersistentRoomToolPolicy(input.roomId, { workspaceToolsEnabled, workspaceToolNames, workspaceAccessMode: effectiveWorkspacePolicy.workspaceAccessMode, bashEnabled: false, bashRuntimeAllowed: false });
	const backgroundToolNames = persistentRoomBackgroundSessionToolNames(toolPolicy.allowedToolNames);
	const customTools = workspaceToolsEnabled && effectiveWorkspacePolicy.policy
		// The same file tools and the same fence as a live turn. Nobody is there
		// to ask, so a path outside it is refused and the answer says so.
		// On Windows they run in the server and wait for boxed commands on the same folders.
		? createPersistentRoomWorkspaceTools(effectiveWorkspacePolicy.policy, input.box ? { box: input.box } : { folderWait: fileToolsWait() })
		: [];
	const customToolNames = new Set(customTools.map((tool) => String(tool.name)));
	if (customToolNames.size !== workspaceToolNames.length || !workspaceToolNames.every((toolName) => customToolNames.has(toolName))) {
		throw new Error("persistent-room workspace tool policy mismatch");
	}
	const folder = protectionJudgesFolder() ? conversationFolder(input.roomId, input.threadId) : undefined;
	// Auto in a protected room is read once for the run, as its box would hold it; without protection, at each page too, so Ask applies to the next.
	const reachesFreely = roomReachesFreely(input.roomId, input.threadId, undefined, folder);
	const pagesOpenFreely = () => reachesFreely || unprotectedRoomOnAuto(input.roomId, input.threadId, undefined, folder);
	const free = pagesOpenFreely();
	// One read for the whole run, which is also the whole binding: a background
	// run is a single turn and finishes under the rule it started with.
	const nativeSearchDecision = resolveNativeProviderSearchDecision(input.model.provider);
	const oneChat = oneChatOn(input.roomId);
	const extensionFactories = [
		contentPolicyExt as any,
		createPersistentRoomPermissionsExtension(input.roomId, workspaceToolNames, workspaceToolsEnabled, effectiveWorkspacePolicy.workspaceAccessMode) as any,
		artifactsExt as any,
		// Per-room MCP: scheduled and detached background runs inherit the
		// room's connector grants through the same shared wrapper as live turns.
		createRoomScopedMcpExtension(input.roomId) as any,
		// Same rule as a live turn, and the same reason: the provider's own
		// search is called web_search too, so only one of the two is offered. A
		// background run is a single bind, so reading the setting here is reading
		// it for the whole run.
		...(shouldRegisterClientWebSearch(nativeSearchDecision) ? [webSearchExt as any] : []),
		createNativeProviderSearchExtension(nativeSearchDecision) as any,
		// The person's own addresses, search results and the room's sites open, the rest ask the run's questions; in a room on Auto, every address the tool itself allows.
		createRoomWebReaderExtension({ roomId: input.roomId, questions: input.questions.bridge, free: pagesOpenFreely }) as any,
		fetchUrlExt as any,
		// A run replays the room's history as a live turn does, and its old tool
		// results are swapped as they age. It sends other tools than the chat, so
		// it has no part in the chat's cache, where a live turn's results wait
		// for a cold cache (chat-cache.ts).
		toolResultAgingExt as any,
		declinedTurnsExt as any,
		// A one-chat room's cut where it is learned, and never an empty summary sent (room-shortening.ts).
		...(oneChat ? [roomShorteningExtension(input.roomId, input.threadId) as any] : []),
		createRoomStateExtension(input.roomId, input.prepared.thread, { ...effectiveWorkspacePolicy, capability: backgroundWorkspaceCapability(effectiveWorkspacePolicy) }, free, input.prepared.startTextAfterShortening),
	];
	const loader = new DefaultResourceLoader({
		cwd: input.cwd,
		agentDir: input.agentDir,
		settingsManager: roomLoaderSettings(input.cwd, input.agentDir),
		noExtensions: true,
		noContextFiles: true,
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		extensionFactories,
		appendSystemPromptOverride: (base) => base,
	});
	await loader.reload();
	// A scheduled answer thinks as a live one would in this conversation: at
	// its own level, else the room's default, which a conversation with no
	// level of its own (a fresh one, its first message) takes as its own here.
	// The session clamps it to the model; with no level anywhere it resolves its
	// own, and the conversation keeps that one.
	const thinkingLevel = settleConversationEffortChoice(input.roomId, input.threadId);
	// A one-chat room's run reads the room's kept tail, as its chat does; every other room's builds its own settings, as today.
	const roomSettings = oneChat ? roomSessionSettings(input.cwd, getAgentDir()) : null;
	const created = await createAgentSession({
		cwd: input.cwd,
		resourceLoader: loader,
		...(roomSettings ? { settingsManager: roomSettings.settingsManager } : {}),
		sessionManager: input.prepared.sessionManager,
		modelRegistry: input.modelRegistry,
		model: input.model,
		...(thinkingLevel ? { thinkingLevel } : {}),
		cacheRetention: callCacheRetention("scheduled", input.model),
		// Whose calls these are: the person the run's scheduled row names.
		metadata: modelCallMetadata(input.roomId, "scheduled"),
		...(input.prepared.rawSystemPrompt ? { rawSystemPrompt: input.prepared.rawSystemPrompt } : {}),
		tools: backgroundToolNames,
		...(customTools.length > 0 ? { customTools } : {}),
	});
	roomSettings?.attach(created.session as any);
	if (!thinkingLevel) settleConversationEffortChoice(input.roomId, input.threadId, created.session.thinkingLevel);
	await created.session.bindExtensions({ uiContext: input.questions.ui });
	return created.session;
}

/**
 * A one-chat room's run past the net, or after a pause once the cut is learned, shortens first, in its own session, by
 * the same rules as her message; a failure sends the prompt unshortened, and the run's calls never move the pause clock.
 * Its prompt then reads the start text the close will write, so the notes that took the cut chat's place come with it, as
 * a live message's rebind does. It reads memory as it stands when the run starts, as any message does; the close after the run writes its own, and the
 * next live message binds on that one.
 */
async function shortenRunBeforePrompt(session: AgentSession, prepared: PreparedPersistentRoomBackgroundExecution): Promise<void> {
	try {
		const file = session.sessionManager.getSessionFile();
		if (!file || !shorteningDueForSession(session as any, file, { atPause: chatAtPause(prepared.roomId, prepared.threadId) }).due) return;
		await session.compact();
		if (prepared.startTextAfterShortening) prepared.startTextAfterShortening.text = startTextNow(prepared.roomId, prepared.threadId, prepared.thread.model).systemPrompt;
	} catch (error) {
		console.warn(`[scheduled] a one-chat room's shortening before the run failed; the prompt goes unshortened (${prepared.roomId}): ${error instanceof Error ? error.message : String(error)}`);
	}
}

/**
 * A resumed conversation's start text holds the notes as they were when it began, and a run can't look up the ones learned
 * since (persistentRoomBackgroundSessionToolNames): on the desktop, once the notes were saved after that text was written,
 * it reads the start text as it stands now, as a new conversation does. Every save of the notes rewrites the notes file
 * (memory-entries-store.ts writeMemoryDocument), as a hand edit does, and Forget writes it after it scrubs the start texts,
 * so the two files' times say whether the notes moved, whatever the model's window or the instructions do to the fitted
 * text. Otherwise, or on failure, it reads the text it had.
 */
function startTextWithNotesNow(prepared: PreparedPersistentRoomBackgroundExecution): void {
	const now = prepared.startTextAfterShortening;
	const runtime = prepared.thread.runtime;
	if (isSharedServer() || prepared.targetKind !== "resume-thread" || runtime.kind !== "pi-session-jsonl" || !now || now.text !== undefined) return;
	try {
		const instance = createPersistentAgentInstance(prepared.roomId);
		const notesSavedAt = fs.statSync(instance.l1bCurrentPath(instance.readAgentJson())).mtimeMs;
		const startWrittenAt = fs.statSync(instance.resolveRootRelativePath(runtime.bootPromptSnapshotRelPath, "persistent-agent boot prompt snapshot path")).mtimeMs;
		if (notesSavedAt > startWrittenAt) now.text = startTextNow(prepared.roomId, prepared.threadId, prepared.thread.model).systemPrompt;
	} catch (error) {
		console.warn(`[scheduled] the start text could not be read as memory stands now (${prepared.roomId}): ${error instanceof Error ? error.name : "Error"}`);
	}
}

/**
 * After a one-chat room's run, its session ended (so any summary settled): the close its file owes, for a shortening or
 * for storage. An open page moves to the new file at its next message.
 */
async function closeRunSegment(roomId: string, threadId: string): Promise<void> {
	if (!oneChatOn(roomId)) return;
	try {
		await withRoomSaveLock(roomId, () => closeOwedLocked(roomId, threadId, { storage: true }));
	} catch (error) {
		console.warn(`[scheduled] a one-chat room's segment could not close after the run (${roomId}): ${error instanceof Error ? error.message : String(error)}`);
	}
}

/**
 * Runs a scheduled prompt in a room no page has open. On a shared server its caller holds the room's
 * reservation for whoever set up the schedule (room-answer-asker.ts), whose connectors the run may use.
 */
export async function executePersistentRoomBackgroundPrompt(input: PersistentRoomBackgroundExecutionInput): Promise<PersistentRoomBackgroundExecutionResult> {
	const executionId = safeExecutionId(input.executionId);
	const prompt = String(input.prompt ?? "").trim();
	if (!prompt) throw new Error("scheduled persistent-room prompt is empty");
	const targetModel = input.target.model ? cloneModelLock(input.target.model) : null;
	if (!targetModel) throw new Error("scheduled persistent-room execution target is missing model lock");

	const agentDir = input.agentDir ?? getAgentDir();
	const modelRegistry = input.modelRegistry ?? ModelRegistry.create(AuthStorage.create());
	const resolvedModel = resolveRuntimeModel(modelRegistry, targetModel);
	const modelLock = runtimeModelLock(targetModel, resolvedModel);
	// A one-chat room's close a cut left half done, or a shortening owes, is made before the run opens the conversation's
	// file, so the run reads, shortens and writes the file the conversation goes on in.
	const resumed = input.target.kind === "resume-thread" ? String(input.target.threadId ?? "").trim() : "";
	const roomOfRun = String(input.roomId ?? "").trim();
	if (resumed && roomOfRun && oneChatOn(roomOfRun)) {
		// A page that just left may still be ending, a summary of its session landing in this file: the run waits for that
		// end before it reads the file, then makes the close the file owes.
		const runtime = getPersistentAgentThread(roomOfRun, resumed)?.runtime;
		const earlierEnd = endUnderWay(runtime?.kind === "pi-session-jsonl" ? runtime.sessionId : undefined);
		if (earlierEnd) await earlierEnd;
		// A close that fails leaves the run on the file the record names, as a failed close before her message does.
		try {
			await withRoomSaveLock(roomOfRun, () => finishCutCloseLocked(roomOfRun, resumed) ?? closeOwedLocked(roomOfRun, resumed, { storage: false }));
		} catch (error) {
			console.warn(`[scheduled] a one-chat room's segment could not close before the run (${roomOfRun}): ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	// A start text written before the Memory switch last moved is rebuilt first, as a live message's is, so the run's rules
	// say what the switch says as it is sent. Best effort: on failure the run reads the text it had, its turn marked as ever.
	if (resumed && roomOfRun) {
		try {
			const fit = { window: { contextWindow: resolvedModel.contextWindow, maxOutputTokens: resolvedModel.maxTokens } };
			const refresh = await withRoomSaveLock(roomOfRun, () => refreshPersistentAgentThreadForMemorySwitch(roomOfRun, resumed, fit));
			if (refresh?.rebuilt && refresh.rebuilt.notesCut > 0) appendFewerNotesLine(roomOfRun, resumed, refresh.thread.model);
		} catch (error) {
			console.warn(`[scheduled] the start text could not be rebuilt for the Memory switch before the run (${roomOfRun}): ${error instanceof Error ? error.name : "Error"}`);
		}
	}
	const prepared = preparePersistentRoomBackgroundExecution(input, modelLock);
	const userItemId = scheduledPromptBackgroundUserItemId(executionId);
	const assistantItemId = scheduledPromptBackgroundAssistantItemId(executionId);
	let thread = prepared.thread;
	let userItemPersisted = false;
	let sentForMarks: TurnAtSend | null = null;
	let offForGood = false;
	let leafBeforeRun: string | null = null;
	let assistantText = "";
	let lastMessage = "";
	let nothingNew: string | undefined;
	// The text before a failed attempt the runtime asks again: the retry's text takes the place of the attempt's.
	let retryFrom: string | undefined;
	let providerRefusal = "";
	let usage: PersistentRoomBackgroundExecutionResult["usage"];
	let terminalReason: "completed" | "failed" = "failed";
	const autoDeclinedQuestions = createPersistentRoomAutoDeclinedQuestionLog();
	const steps = createTurnStepLog();
	// Each step is upserted by its own id, so a run landed twice keeps one copy, before the answer.
	const withSteps = (items: unknown[]): unknown[] => steps.items(`scheduled-step-${executionId}`).reduce<unknown[]>((acc, step) => upsertItem(acc, { ...step }), items);
	const declinedQuestionItemIdPrefix = scheduledPromptBackgroundDeclinedQuestionItemIdPrefix(executionId);
	// Bookkeeping must never cost the answer (or the honest failure note): the
	// landed text is the paid result of this run, the away-notes sit on top of
	// it. A throw in the note pass gives back the items it was handed.
	const noteItemsOrJustTheItems = (items: unknown[]): unknown[] => {
		try {
			return autoDeclinedQuestions.appendItems(items, declinedQuestionItemIdPrefix);
		} catch (error) {
			console.warn(`failed to append auto-declined question notes for scheduled execution ${executionId}: ${(error as Error)?.message ?? error}`);
			return items;
		}
	};
	const questions = openScheduledRunQuestions({ roomId: prepared.roomId, runId: executionId, asks: input.questions, onAutoDecline: (question) => autoDeclinedQuestions.note(question) });
	// On a person's Mac the run's file tools read and write in a box of its own, asking through the run's questions, ended with the run. Never on Windows, whose box serves commands alone.
	await roomBoxSettled();
	const box = roomBoxComputer() === "mac" ? new RoomBox({
		roomId: prepared.roomId,
		conversationId: () => prepared.threadId,
		questions: questions.bridge,
		rights: () => ({ canChangeFiles: false, skillFolders: [] }),
		warn: (detail, message) => console.warn(message, detail),
	}) : null;
	const session = await createPersistentRoomBackgroundSession({
		roomId: prepared.roomId,
		threadId: prepared.threadId,
		model: resolvedModel,
		prepared,
		cwd: prepared.runtimeCwd,
		agentDir,
		modelRegistry,
		questions,
		box,
	});
	const turnId = input.turnId ?? `scheduled_${executionId}`.slice(0, 120);
	const connectionId = input.connectionId ?? `scheduler:${executionId}`.slice(0, 120);
	let activeTurnId: string | undefined;
	// Set when a server stop or the input's signal ends this turn: the run then ends with that error's line and code.
	let endedBy: Error | undefined;
	let releaseStopWork: (() => void) | undefined;
	// A resumed conversation ends on the last turn's answer, which must not count as this turn's.
	let answeredThisTurn = false;
	const stopLimit = createStopLimit();
	// Set when a stop the turn ignored ended it by force: its session went at once (endCutSession).
	let cut = false;
	const endTurn = (reason: Error) => {
		// An answer that already ended is left to finish while the runtime's post-turn work runs: the run completed.
		if (endedBy || (answeredThisTurn && answerAlreadyEnded(session.agent.state.messages))) return;
		endedBy = reason;
		// A question still waiting has nobody to wait for now: its tool ends at once, with the run's line.
		questions.endAll(reason.message);
		stopLimit.stopBegan();
		// The compaction a resumed conversation may run before the prompt is cut too.
		session.abortCompaction();
		void Promise.resolve((session as any)?.abort?.()).catch(() => {});
	};
	const endBySignal = () => endTurn(input.signal!.reason);
	/** Ends the turn by force: what it was writing is kept as a cut run keeps it, and its session goes. */
	const cutTurn = () => {
		cut = true;
		console.warn(`scheduled execution ${executionId} did not stop in time; ended by force`);
		const writing = session.agent.state.streamingMessage;
		if (writing?.role === "assistant") {
			steps.note({ ...writing, stopReason: "aborted" });
			({ text: assistantText, retryFrom } = landedTextAfter({ text: assistantText, retryFrom }, messageWithoutMark(textFromMessageParts(writing.content)), false));
		}
		endCutSession(session as any, {
			// What it spent after its run's row was written gets a row of its own.
			answered: (message: any) => {
				const late = answerlessCallMovedNothing(message) ? undefined : addMessageUsage(undefined, message);
				if (late) appendUsage({ ts: Date.now(), agent: prepared.roomId, persona: "business", model: prepared.modelLock.model, provider: prepared.modelLock.provider, authType: resolveUsageAuthType(prepared.modelLock.provider, true), kind: "scheduled", input: late.input ?? 0, output: late.output ?? 0, cacheRead: late.cacheRead ?? 0, cacheWrite: late.cacheWrite ?? 0, cost: late.cost ?? 0, ...(late.calls ? { calls: late.calls } : {}) }, (message) => console.warn(message));
			},
			ended: () => void box?.endTurn().catch(() => {}),
		});
	};
	const reportCut = () => input.onCut?.({ model: cloneModelLock(prepared.modelLock), usage });
	// A tool the cut cannot reach can hold the turn past the stop's ceiling, and the catch below then never runs.
	process.once("exit", reportCut);
	try {
		thread = writePersistentAgentThread(prepared.roomId, prepared.threadId, {
			state: thread.state === "active" ? "active" : "standby",
			origin: thread.origin,
			model: prepared.modelLock,
			// The room's connectors this run can't use, as whoever set up the schedule may not: a line each, after the prompt.
			items: [{ kind: "user", id: userItemId, text: prompt, ts: Date.now() }, ...(isSharedServer() ? connectorLinesFor(prepared.roomId, answerAskerOf(prepared.roomId), true, userItemId) : [])].reduce(upsertItem, thread.items ?? []),
		}).thread;
		userItemPersisted = true;
		const startedTurn = beginPersistentAgentTurn(prepared.roomId, prepared.threadId, { turnId, connectionId });
		activeTurnId = startedTurn.turnId;
		releaseStopWork = trackRunningWork("scheduled turn", () => endTurn(Object.assign(new Error(STOP_SCHEDULED_RUN_SENTENCE), { code: SERVER_STOPPED_REASON })));
		input.signal?.addEventListener("abort", endBySignal, { once: true });
		// A signal that fired while the session was being made ends the turn before it asks the model.
		if (input.signal?.aborted) endedBy = input.signal.reason;
		followAsks(session);
		// A one-chat room's end waits for a summary the runtime begins as it handles the run's agent_end (settleSummary).
		if (oneChatOn(prepared.roomId)) followRuns(session as any, { agentId: prepared.roomId, conversationId: prepared.threadId });
		session.subscribe((event: any) => {
			// The run's shortening, like a chat's: each summary call its own usage row. usage-recording.ts loads the server's own
			// module (server-app.ts), which loading this module must not start, so it loads here, at a summary.
			if (event?.type === "compaction_usage") {
				void import("./usage-recording.js").then(({ recordSummaryUsage }) => recordSummaryUsage(prepared.roomId, event)).catch((error) => console.warn(`a scheduled run's summary usage row was not written: ${(error as Error).message}`));
				return;
			}
			// A turn ended before the model was asked stops as soon as the runtime starts asking it.
			if (event?.type === "agent_start" && endedBy) void Promise.resolve(session.abort()).catch(() => {});
			steps.frame(event);
			if (event?.type === "message_end") steps.note(event.message);
			if (event?.type !== "message_end" || event?.message?.role !== "assistant") return;
			answeredThisTurn = true;
			if (event.message.stopReason === "error") providerRefusal = String(event.message.errorMessage ?? "");
			const text = textFromMessageParts(event.message.content);
			// Only words that ended well can say there is nothing new: what a failure cut off is told, whatever it says.
			if (event.message.stopReason === "error") lastMessage = "";
			else if (text) lastMessage = text;
			({ text: assistantText, retryFrom } = landedTextAfter({ text: assistantText, retryFrom }, messageWithoutMark(text), event.message.stopReason === "error" && session.retriesAfter(event.message)));
			usage = addMessageUsage(usage, event.message);
		});
		// The conversation's last session may still be ending (its window just closed), and its end closes what the model's
		// provider keeps under the conversation's id, which this run's session shares: the run asks the model after it.
		const earlierEnd = endUnderWay(session.sessionId);
		if (earlierEnd) await earlierEnd;
		// A task told every time hears it only where an only-new run's request is still in the conversation.
		const request = input.tellOnlyNew ? TELL_ONLY_NEW_REQUEST : pathAsksOnlyNew(session.sessionManager.getBranch()) ? TELL_EVERY_TIME_REQUEST : undefined;
		const promptText = [...(prepared.promptPrefix ? [prepared.promptPrefix, ""] : []), prompt, ...(request ? ["", request] : [])].join("\n");
		// A one-chat room's run past the net shortens first, in its own session; its segment closes once the answer is written.
		if (!endedBy && oneChatOn(prepared.roomId)) await shortenRunBeforePrompt(session, prepared);
		if (!endedBy) startTextWithNotesNow(prepared);
		leafBeforeRun = session.sessionManager.getLeafId();
		// The run's prompt and steps are the app's, never learned as hers (memory-off-marks.ts).
		if (!endedBy) markScheduledPrompt(session.sessionManager);
		// Sent with Memory off: what the run adds is kept out of learning (memory-off-marks.ts). A run that may have nothing
		// new is kept out too until that is known, so a learn let go while it ends reads none of it.
		const sent = turnAtSend(prepared.roomId, session.sessionManager.getLeafId(), input.memoryOff);
		offForGood = sent.memoryOff;
		sentForMarks = { ...sent, memoryOff: sent.memoryOff || (Boolean(input.tellOnlyNew) && !endedBy) };
		if (!endedBy) await noteTurnAtSend(prepared.roomId, session.sessionManager.getSessionFile(), sentForMarks, session.sessionManager.getBranch());
		if (!endedBy) await stopLimit.race(session.prompt(promptText, serverHooks().promptOptions?.()));
		if (endedBy) throw endedBy;
		if (!assistantText.trim() && modelNotOnAccount(providerRefusal)) throw new ScheduledModelNotOnAccountError(modelLock);
		if (!assistantText.trim()) throw new Error("scheduled persistent-room execution produced no assistant text");
		terminalReason = "completed";
		// A question nobody answered is something to tell.
		if (input.tellOnlyNew && autoDeclinedQuestions.titles().length === 0) nothingNew = nothingNewIn(lastMessage);
		// The answer is in the conversation before the turn ends: a line written once the room is idle comes below it.
		// Best effort: the paid answer is written again below, once the turn ended, so a failed write here loses nothing.
		try {
			const answered = getPersistentAgentThread(prepared.roomId, prepared.threadId) ?? thread;
			if (answered.state !== "closed" && nothingNew === undefined) {
				thread = writePersistentAgentThread(prepared.roomId, prepared.threadId, {
					state: answered.state,
					origin: answered.origin,
					model: answered.model,
					items: noteItemsOrJustTheItems(upsertItem(withSteps(answered.items ?? []), { kind: "assistant", id: assistantItemId, text: assistantText.trim(), streaming: false, ts: Date.now() })),
				}, { allowInactiveProfileModel: true }).thread;
			}
		} catch (error) {
			console.warn(`[scheduled] the answer could not be written before the turn ended: ${error instanceof Error ? error.message : String(error)}`);
		}
	} catch (error) {
		if (error instanceof TurnEndForced) cutTurn();
		if (userItemPersisted) {
			try {
				const current = getPersistentAgentThread(prepared.roomId, prepared.threadId) ?? thread;
				// A run the stop or the signal ended keeps what it had said, above that line.
				const keptPartial = endedBy !== undefined && assistantText.trim() !== "";
				const withAnswer = (items: unknown[]): unknown[] => keptPartial ? upsertItem(items, { kind: "assistant", id: assistantItemId, text: assistantText.trim(), streaming: false, ts: Date.now() }) : items;
				thread = writePersistentAgentThread(prepared.roomId, prepared.threadId, {
					state: current.state === "active" ? "active" : "standby",
					origin: current.origin,
					model: current.model,
					items: appendFailureItem(noteItemsOrJustTheItems(withAnswer(withSteps(current.items ?? []))), executionId, endedBy ? endedBy.message : error instanceof ScheduledModelNotOnAccountError ? error.message : "Scheduled background task failed before an assistant response was saved."),
				}).thread;
			} catch {
				// Preserve the original execution error. Worker finalization records status.
			}
		}
		if (endedBy) reportCut();
		throw endedBy ?? error;
	} finally {
		process.off("exit", reportCut);
		questions.close();
		releaseStopWork?.();
		input.signal?.removeEventListener("abort", endBySignal);
		// Before the turn ends: a room opened the moment it does must not hand this prompt back.
		try { keepAppTurnFailure(session as any); } catch {}
		if (activeTurnId) {
			try { finishPersistentAgentTurn(prepared.roomId, prepared.threadId, { turnId: activeTurnId, terminalReason }); } catch {}
			// A failed run's line is written above; a completed one's answer is written below, and the hook follows it there.
			if (terminalReason !== "completed") serverHooks().answerLanded?.(prepared.roomId);
		}
		// A run with nothing new stays out until its step back, below, a summary its end writes included; one with
		// something to tell is learned as any other, unless it was sent with Memory off. Marked once its turn has ended,
		// as a message's turn is: a save holding the room's Memory waits for that end. Its note keeps it out meanwhile.
		if (sentForMarks?.memoryOff && nothingNew === undefined) {
			try {
				if (offForGood) await markTurnSentWhileOff(prepared.roomId, session.sessionManager.getSessionFile(), sentForMarks, session.sessionManager.getBranch());
				else await letTurnIn(prepared.roomId, session.sessionManager.getSessionFile());
			} catch (error) {
				console.warn(`[scheduled] a run sent with Memory off could not be marked (${prepared.roomId}): ${error instanceof Error ? error.name : "Error"}`);
			}
		}
		stopLimit.turnEnded();
		if (!cut) await endRoomSession(session as any);
		// Its file programs are stopped at once; its private temp empties after.
		await box?.endTurn().catch(() => {});
		// A failed run's shortening, or storage, closes its segment too, its failure line written above; a completed run closes below.
		if (terminalReason !== "completed") await closeRunSegment(prepared.roomId, prepared.threadId);
	}

	const current = getPersistentAgentThread(prepared.roomId, prepared.threadId) ?? thread;
	const ended = {
		roomId: prepared.roomId,
		threadId: prepared.threadId,
		targetKind: prepared.targetKind,
		model: cloneModelLock(prepared.modelLock),
		...(usage ? { usage } : {}),
		items: { userItemId, assistantItemId },
	};
	if (nothingNew !== undefined) {
		const runBranch = session.sessionManager.getBranch();
		stepBackBeforeRun(session.sessionManager, leafBeforeRun);
		// Off the path now, and kept out of learning for good all the same.
		try {
			if (sentForMarks) await markTurnSentWhileOff(prepared.roomId, session.sessionManager.getSessionFile(), sentForMarks, runBranch);
		} catch (error) {
			// Its note stays, so it is still kept out: the next turn's send marks it.
			console.warn(`[scheduled] a run with nothing new could not be marked (${prepared.roomId}): ${error instanceof Error ? error.name : "Error"}`);
		}
		// Read again after the marking, which may have waited behind saves: a line one wrote meanwhile stays.
		const latest = getPersistentAgentThread(prepared.roomId, prepared.threadId) ?? current;
		const items = (latest.items ?? []).filter((item) => (item as { id?: unknown } | null)?.id !== userItemId);
		thread = writePersistentAgentThread(prepared.roomId, prepared.threadId, { state: "standby", origin: latest.origin, model: latest.model, items }, { allowInactiveProfileModel: true }).thread;
		// A conversation made for this run alone goes with it, but only once the answer is kept with the run: the caller deletes it then.
		const dropThread = prepared.targetKind === "fresh-thread" && items.length === 0;
		if (!dropThread) await closeRunSegment(prepared.roomId, prepared.threadId);
		return { ...ended, assistantText: nothingNew, nothingNew: true, ...(dropThread ? { dropThread: true } : {}), thread };
	}
	thread = writePersistentAgentThread(prepared.roomId, prepared.threadId, {
		state: "standby",
		origin: current.origin,
		model: current.model,
		items: noteItemsOrJustTheItems(upsertItem(withSteps(current.items ?? []), { kind: "assistant", id: assistantItemId, text: assistantText.trim(), streaming: false, ts: Date.now() })),
	}, {
		// The model already ran and its tokens are already spent; this write only lands the paid
		// answer under the thread's existing lock. A profile switch mid-generation must not turn
		// it into a failed run with the answer discarded. Prompting/resume keep full enforcement.
		allowInactiveProfileModel: true,
	}).thread;
	serverHooks().answerLanded?.(prepared.roomId);
	await closeRunSegment(prepared.roomId, prepared.threadId);
	return {
		...ended,
		assistantText: assistantText.trim(),
		...(autoDeclinedQuestions.titles().length > 0 ? { declinedQuestions: autoDeclinedQuestions.titles() } : {}),
		thread,
	};
}
