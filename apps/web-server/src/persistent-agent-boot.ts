import crypto from "node:crypto";
import fs from "node:fs";
import { estimateTokens, PROMPT_OUTPUT_RESERVE_TOKENS, PROMPT_MIN_TOKEN_BUDGET, promptRealTokenBudget, promptTokenBudget } from "./token-estimate.js";
import { parseMemoryDocument, renderMemoryDocument, withoutDoneItems, MEMORY_ARCHIVE_ENTRIES_FILE, renderBootMemory, renderDesktopMemory, stripRecentContextMetadata } from "./memory-entries.js";
import { asRoomReads } from "./memory-plain-start.js";
import path from "node:path";
import { extractRecentContextForAbsorb } from "./absorb-consolidation.js";
import { rememberSentenceModelName } from "./checkpoint-compression.js";
import { missingPersistentRoomWorkspaceRootWarnings, resolvePersistentRoomEffectiveWorkspacePolicy, type PersistentRoomEffectiveWorkspacePolicy } from "./persistent-room-workspace-policy.js";
import { roomFolderPlaces } from "./room-folder-files.js";
import { isOwnFolder } from "./room-own-folder.js";
import { roomToolListTokens } from "./room-tool-tokens.js";
import { composePersistentRoomInstructions, buildPersistentRoomInstructionsLayer, type ComposedPersistentRoomInstructions } from "./persistent-room-instructions.js";
import { fingerprintL1bSource, type PersistentAgentBootContract, type PersistentAgentId, type PersistentAgentModelLock, type PersistentAgentPiSessionJsonlThreadRuntime, type PersistentAgentPromptBudget, type PersistentAgentPromptLayer, type PersistentAgentThreadRecord, type PersistentAgentWorkspaceCapabilitySummary } from "./persistent-agent-types.js";
import type { CheckpointModelWindow, L1bSourceFingerprint } from "./persistent-agent-memory-types.js";
import { type AgentJson, createPersistentAgentInstance, ensureDir, getPersistentAgentActiveTurnState, getPersistentAgentRuntimeState, PERSISTENT_AGENTS_ROOT, type PersistentAgentInstance, safeRuntimeThreadId } from "./persistent-agent-store.js";
import { getPersistentAgentThread, normalizeL1bSourceFingerprint, normalizePersistentAgentRuntimeString, normalizeSha256Hex, piSessionHasNoMessages, threadHasUserVisibleTurns } from "./persistent-agent-threads.js";
import { budgetState } from "./persistent-agent-memory-files.js";
import { reachWithoutAsking, type CommandsAskState } from "./room-box/folder-question.js";
import { commandsLine, localFilesWorkspaceWriteLine, memoryRulesFor, persistentAgentPlatformKernel, persistentAgentRuntimeEnvelope, roomFilesWorkspaceLines, safeWorkspaceCapabilityLabel, withMemoryRules } from "./persistent-agent-constitution.js";
import { isSharedServer, serverHooks } from "./server-hooks.js";
import { notesInView } from "./notes-in-view.js";
import { rulesDontFitLine } from "../../web-ui/src/memory-surface-copy.js";
import { overflowLine } from "../../web-ui/src/turn-failure-line.js";
import { shortKernel, shortRole } from "./room-start-text.js";
import { startTextFit } from "./room-shortening-numbers.js";
import { readMemoryUse } from "./memory-use.js";
import { personNames, readYourName, repairedName } from "./your-name.js";

function buildPromptBudget(l0: string, l1a: string, l1b: string, l2: string): PersistentAgentPromptBudget {
	const l0EstimatedTokens = estimateTokens(l0);
	const l1aEstimatedTokens = estimateTokens(l1a);
	const l1bEstimatedTokens = estimateTokens(l1b);
	const l2EstimatedTokens = estimateTokens(l2);
	const bootEstimatedTokens = l0EstimatedTokens + l1aEstimatedTokens + l1bEstimatedTokens + l2EstimatedTokens;
	return {
		l0EstimatedTokens,
		l1aEstimatedTokens,
		l1bEstimatedTokens,
		l2EstimatedTokens,
		bootEstimatedTokens,
		state: budgetState(bootEstimatedTokens),
		thresholds: { warning: 15000, pressure: 18000, hard: 20000 },
	};
}

// The one unrecoverable room state: memory so large it fills the model's
// window on its own. Chat cannot compact a system prompt, Maintain's workers
// refuse the same memory, and Forget boots the next thread from the same
// file — so the room must refuse to START on this model, loudly and with the
// real remedy, instead of failing as a raw provider error on the first turn.
// Same budget as the maintenance workers (checkpointPromptTokenBudget), same
// rule when the model exposes no window metadata: run unguarded.
export class PersistentAgentMemoryOverflowError extends Error {
	readonly statusCode = 413;
	readonly code = "memory_overflow";
	readonly bootEstimatedTokens: number;
	readonly promptTokenBudget: number;
	constructor(message: string, bootEstimatedTokens: number, promptTokenBudget: number) {
		super(message);
		this.bootEstimatedTokens = bootEstimatedTokens;
		this.promptTokenBudget = promptTokenBudget;
	}
}

export function assertPersistentAgentBootPromptFitsWindow(input: {
	agentId: string;
	/** The conversation that would boot: the refusal's way out depends on whether it has messages. */
	conversationId?: string;
	model: { provider: string; model: string; label?: string };
	systemPrompt: string;
	window?: CheckpointModelWindow;
}): void {
	const window = input.window;
	if (window == null || !Number.isFinite(window.contextWindow) || !Number.isFinite(window.maxOutputTokens)) return;
	const budget = checkpointPromptTokenBudget(window, input.model);
	const bootEstimatedTokens = estimateTokens(input.systemPrompt);
	const modelName = rememberSentenceModelName(input.model);
	// The way out must be reachable from where the person stands, and true for
	// this conversation. An empty one (the one Remember or Forget prepared)
	// boots fresh at the next open: its snapshot is rebuilt on the memory as it
	// is then and it moves to the room's model pick, both before this gate. So
	// Maintain (never locked) or a larger model fixes it, and the Maintain run
	// matches the heavy layer: Review never touches Recent Context, so an
	// intake-heavy room needs Memorize. A conversation with messages keeps the
	// boot it started with, so only a switch to a larger window reaches it.
	const withMessages = input.conversationId !== undefined && persistentAgentThreadBootStaysFrozen(input.agentId, input.conversationId);
	// On the desktop the room learns from the chat, so there is no Memorize or Review to send her to: a conversation
	// nobody has spoken in already starts on its notes cut to fit (buildPersistentAgentBootContext), and only what
	// cutting can't help is refused: a room whose whole start text the budget holds is never refused, and one it
	// doesn't is refused only where, with every note cut, the chat would have less room than a shortening needs.
	// A conversation with messages keeps the start text it began with, as below.
	if (!withMessages && !isSharedServer()) {
		const conversationId = input.conversationId ?? "fit-check";
		const whole = buildPersistentAgentBootContext({ agentId: input.agentId, conversationId, sessionId: null, model: input.model }, { floor: true });
		// A memory file from before notes can't be cut: there the start text less its memory is what can't shrink.
		const fixedTokens = whole.notesFloorTokens ?? estimateTokens(whole.systemPrompt) - (whole.layers.find((layer) => layer.id === "l1b")?.estimatedTokens ?? 0);
		const rulesAlone = estimateTokens(whole.systemPrompt) > budget && fixedTokens > startTextFitOn(input.agentId, conversationId, input.model, window).chatMinLimit;
		if (rulesAlone) throw new PersistentAgentMemoryOverflowError(rulesDontFitLine(modelName), bootEstimatedTokens, budget);
		if (bootEstimatedTokens <= budget) return;
		const overflow = overflowLine(modelName, false);
		throw new PersistentAgentMemoryOverflowError(`${overflow.cause} ${overflow.wayOn}`, bootEstimatedTokens, budget);
	}
	if (bootEstimatedTokens <= budget) return;
	const heavyLayer = persistentAgentHeavyMemoryLayer(input.agentId);
	const maintainRun = heavyLayer === "recent"
		? "Memorize (most of this room's memory is recent conversations)"
		: "Review (most of this room's memory is long-term notes)";
	const wayOut = withMessages
		? "This conversation keeps the memory it started with, so a smaller memory reaches only the next one. To continue here, choose a model that can read more at once in Room settings, General, and switch the open conversation to it."
		: `To fix it, open Maintain on its card in Rooms and run ${maintainRun} to make the memory smaller, or choose a model that can read more at once in Room settings, General. Then open the room again.`;
	// The instructions are part of "setup" and the one part the user can
	// shorten by hand, from the pane, without a model. The refused room holds
	// a standby thread whose frozen boot still carries the long text, so the
	// shorter text reaches the room only through Forget and a fresh boot; the
	// sentence says so instead of promising an immediate effect.
	const instructionsParts = persistentAgentInstructionsSetupParts(input.agentId);
	throw new PersistentAgentMemoryOverflowError(
		`This room's memory and setup (~${bootEstimatedTokens} estimated tokens) do not fit the usable window of ${modelName} (~${budget} tokens), so ${withMessages ? "this conversation cannot continue" : "a conversation cannot start"} on this model. ` +
			`Memory is unchanged and nothing was sent to the model. ${wayOut}` +
			instructionsBootRefusalSentence(instructionsParts, withMessages),
		bootEstimatedTokens,
		budget,
	);
}

/** Whether a conversation boots on its frozen snapshot at the next open: Pi-backed with messages. A legacy thread builds its boot at every connect; on a read failure, the empty case. */
function persistentAgentThreadBootStaysFrozen(agentIdRaw: string, threadIdRaw: string): boolean {
	try {
		const instance = createPersistentAgentInstance(agentIdRaw);
		const threadId = safeRuntimeThreadId(threadIdRaw);
		const thread = threadId ? getPersistentAgentThread(instance.agentId, threadId) : null;
		return thread?.runtime.kind === "pi-session-jsonl" && emptyPersistentAgentThread(instance.agentId, threadId!) === null;
	} catch {
		return false;
	}
}

/** The room's notes and waiting conversations as a conversation reads them, less the Chronos dates every save stamps. */
function persistentAgentReadMemoryFingerprint(agentId: string): string {
	const doc = parseMemoryDocument(createPersistentAgentInstance(agentId).readL1b());
	return crypto.createHash("sha256").update(renderMemoryDocument({ ...withoutDoneItems(doc), chronos: "" }, "context"), "utf-8").digest("hex");
}

/**
 * Runs one Memorize or Review save and says whether it leaves the room's open
 * conversation on the memory it started with: the save changed what a
 * conversation reads, and the open one has started, so its start text stays
 * frozen and the change reaches the next conversation. An empty prepared
 * conversation is never behind: its start text is rebuilt on the memory as it
 * is at its next open. A read that fails here says nothing; the save stands.
 */
export async function saveWithOpenConversationCheck<T extends object>(agentIdRaw: string, save: () => T | Promise<T>): Promise<T & { openConversationKeepsMemory?: true }> {
	const agentId = createPersistentAgentInstance(agentIdRaw).agentId;
	let before: string | null = null;
	try {
		before = persistentAgentReadMemoryFingerprint(agentId);
	} catch {
		before = null;
	}
	const result = await save();
	try {
		if (before === null || persistentAgentReadMemoryFingerprint(agentId) === before) return result;
		const runtime = getPersistentAgentRuntimeState(agentId);
		if ((runtime.state !== "active" && runtime.state !== "standby") || !runtime.activeThreadId) return result;
		return persistentAgentThreadBootStaysFrozen(agentId, runtime.activeThreadId) ? { ...result, openConversationKeepsMemory: true } : result;
	} catch {
		return result;
	}
}

/**
 * What the room's instructions layer is made of, as the boot carries it, for
 * the boot-too-large refusal; null when the room has no layer or a file
 * cannot be read (then the refusal speaks of memory alone, as before).
 */
function persistentAgentInstructionsSetupParts(agentIdRaw: string): PersistentAgentBootInstructionsParts | null {
	try {
		const instance = createPersistentAgentInstance(agentIdRaw);
		const displayName = String(instance.readAgentJson()?.displayName ?? "").trim() || instance.agentId;
		const composed = composePersistentRoomInstructions(instance.agentId, { persistentAgentsRoot: PERSISTENT_AGENTS_ROOT });
		const layer = buildPersistentRoomInstructionsLayer({ displayName, composed });
		return layer ? persistentAgentBootInstructionsParts(composed, layer) : null;
	} catch {
		return null;
	}
}

/**
 * The instructions are part of "setup" and the one part the user can shorten
 * by hand, from a pane, without a model. Which pane depends on which text is
 * there: this room's own (Room settings), the global text (Settings, or
 * the room's switch), or both. A room with only its own text gets the
 * sentence it always got, with the layer's size, framing included.
 */
function instructionsBootRefusalSentence(parts: PersistentAgentBootInstructionsParts | null, withMessages: boolean): string {
	if (!parts || parts.layerEstimatedTokens == null) return "";
	// With messages, the way on deletes a conversation that has content: the sentence says so. The desktop names Delete conversation.
	const forget = isSharedServer()
		? (withMessages ? "choosing Forget (which deletes this conversation)" : "choosing Forget")
		: (withMessages ? "choosing Delete conversation in the room's menu (which deletes every message in this room)" : "choosing Delete conversation in the room's menu");
	const room = parts.roomEstimatedTokens;
	const global = parts.globalEstimatedTokens;
	if (global == null) {
		return ` This room's instructions are ~${parts.layerEstimatedTokens} of those tokens: shortening them in Room settings → General and then ${forget} starts the room again with the shorter text, without touching its memory.`;
	}
	if (room == null) {
		return ` The global instructions are ~${parts.layerEstimatedTokens} of those tokens: shortening them in Settings → General → Instructions for all rooms, or switching them off for this room in Room settings → General, and then ${forget} starts the room again with the shorter setup, without touching its memory.`;
	}
	return ` This room's instructions and the global instructions are ~${parts.layerEstimatedTokens} of those tokens together (~${room} this room's, ~${global} global): shortening either (Room settings → General for this room's, Settings → General → Instructions for all rooms for the global ones), or switching the global instructions off for this room, and then ${forget} starts the room again with the shorter setup, without touching its memory.`;
}

function persistentAgentHeavyMemoryLayer(agentIdRaw: string): "recent" | "stable" {
	try {
		const instance = createPersistentAgentInstance(agentIdRaw);
		const meta = instance.readAgentJson();
		if (!meta) return "stable";
		const l1b = fs.readFileSync(instance.l1bCurrentPath(meta), "utf-8");
		const recent = extractRecentContextForAbsorb(l1b);
		return recent.recentContext.length > recent.before.length + recent.after.length ? "recent" : "stable";
	} catch {
		return "stable";
	}
}

/**
 * The archive file behind the boot render's pointer lines. Missing is the
 * normal case (a room that has never demoted anything) and unreadable must
 * never fail a boot, so both come back as "no archive".
 */
function readMemoryArchiveTextForBoot(instance: PersistentAgentInstance, meta: Partial<AgentJson> | null): string {
	try {
		return fs.readFileSync(path.join(instance.l1bArchiveDir(meta), MEMORY_ARCHIVE_ENTRIES_FILE), "utf-8");
	} catch {
		return "";
	}
}

/**
 * What the instructions layer of a boot is made of, for the meter, the
 * refusals and diagnostics: the global text and this room's own are one
 * layer in the prompt, and the person reading a number needs to know which
 * text to shorten.
 */
export interface PersistentAgentBootInstructionsParts {
	includesGlobal: boolean;
	globalEnabled: boolean;
	/** Tokens of the global text as the layer carries it; null when it is not part of this boot. */
	globalEstimatedTokens: number | null;
	/** Tokens of this room's own text; null when the room has none. */
	roomEstimatedTokens: number | null;
	/** Tokens of the whole layer, framing included; null when there is no layer. */
	layerEstimatedTokens: number | null;
}

function persistentAgentBootInstructionsParts(composed: ComposedPersistentRoomInstructions, layer: string | null): PersistentAgentBootInstructionsParts {
	return {
		includesGlobal: composed.includesGlobal,
		globalEnabled: composed.globalEnabled,
		globalEstimatedTokens: composed.includesGlobal ? estimateTokens(composed.global.text) : null,
		roomEstimatedTokens: composed.room.text ? estimateTokens(composed.room.text) : null,
		layerEstimatedTokens: layer ? estimateTokens(layer) : null,
	};
}

/** The room's recall counts, a ranking input; an unreadable file ranks by the notes alone. */
export function useForRanking(agentId: string): { use?: ReturnType<typeof readMemoryUse> } {
	try {
		return { use: readMemoryUse(agentId) };
	} catch {
		return {};
	}
}

/** This room's start text fit on a model's window (room-shortening-numbers.ts startTextFit), its tools by the room's tool list. */
function startTextFitOn(agentId: string, conversationId: string, model: { provider: string; model: string }, window: CheckpointModelWindow) {
	const tools = roomToolListTokens(agentId, resolvePersistentRoomEffectiveWorkspacePolicy(agentId, conversationId));
	return startTextFit({ provider: model.provider, model: model.model, contextWindow: window.contextWindow }, tools, checkpointPromptTokenBudget(window, model));
}

export interface PersistentAgentBootFit {
	window?: CheckpointModelWindow;
	/** With no window: no cut, only notesFloorTokens, for a fit that compares several models against one start text. */
	floor?: boolean;
}

/**
 * The start text for a model whose window is known, on the desktop: when the whole of it would leave the chat less
 * than the floor it needs, or more than the start check's budget (startTextFit: MARK_FLOOR under the runtime's own limit, tools
 * counted, within checkpointPromptTokenBudget), the notes in view are cut to fit (notes-in-view.ts), but never all of them on a small window (notesAlways). Without a window, or on a shared server, the start text holds every note, as it always has.
 */
export function buildPersistentAgentBootContext(contract: PersistentAgentBootContract, fit: PersistentAgentBootFit = {}): {
	contract: PersistentAgentBootContract;
	layers: PersistentAgentPromptLayer[];
	systemPrompt: string;
	promptBudget: PersistentAgentPromptBudget;
	instructionsParts: PersistentAgentBootInstructionsParts;
	/** How many notes the start text leaves out to fit the window it was given; 0 when none. */
	notesCut: number;
	/** The start text's tokens with every note in view cut, where it was fitted; null where it wasn't, or the memory has no notes to cut. */
	notesFloorTokens: number | null;
} {
	const instance = createPersistentAgentInstance(contract.agentId);
	const normalizedContract: PersistentAgentBootContract = { ...contract, agentId: instance.agentId };
	const meta = instance.readAgentJson();
	if (!meta) throw new Error("agent.json is missing or invalid JSON");
	if (meta.id && meta.id !== instance.agentId) throw new Error(`agent.json id mismatch: ${meta.id}`);
	const l1aPath = instance.l1aPath(meta);
	const l1bPath = instance.l1bCurrentPath(meta);
	if (!fs.existsSync(l1aPath)) throw new Error("L1a.md is missing");
	if (!fs.existsSync(l1bPath)) throw new Error("L1b/current.md is missing");

	// Where the room learns by itself, its memory lines say so (persistent-agent-constitution.ts).
	const memoryRules = memoryRulesFor(instance.agentId);
	const l1aText = fs.readFileSync(l1aPath, "utf-8");
	// THE room's memory as the model reads it: the CONTEXT render, not the
	// storage file. Entry metadata comments (~15 tokens each) never reach the
	// model, and every topic with archived entries carries its pointer line, so
	// a demotion is disclosure instead of forgetting. A file that has never been
	// migrated renders to itself, but for what a new room's file says while it is
	// empty, put in plain words (memory-plain-start.ts). The checkpoint provenance
	// comments of the remembered conversations are stripped here, at the boot
	// alone, for the same reason the entry comments are.
	// A note kept beside one it may disagree with carries the day it was learned, so the room can weigh the two.
	const l1bText = fs.readFileSync(l1bPath, "utf-8");
	const archiveText = readMemoryArchiveTextForBoot(instance, meta);
	const plain = memoryRules !== "today";
	let l1b = plain ? renderDesktopMemory(l1bText, archiveText) : renderBootMemory(l1bText, archiveText);
	// The role names the summaries the memory layer shows, and none where fitting left every one out.
	const l0 = memoryRules === "today" ? withMemoryRules(persistentAgentPlatformKernel(), memoryRules, l1b) : shortKernel();
	const roleReading = (memory: string) => (memoryRules === "today" ? withMemoryRules(l1aText, memoryRules, memory) : shortRole(l1aText, memoryRules, memory));
	let l1a = roleReading(l1b);
	const l2 = memoryRules === "today" ? persistentAgentRuntimeEnvelope(new Date(), normalizedContract.workspaceCapability, normalizedContract.enabledSkillsIndex) : "";
	const displayName = String(meta.displayName ?? "").trim() || instance.agentId;
	// The user's standing instructions ride between the constitution and the
	// memory; a room without any gets no layer, so it boots byte-identical to
	// a room that never had them. The budget counts them under the
	// constitution's share: an extension of L1a from the meter's point of view.
	const composedInstructions = composePersistentRoomInstructions(instance.agentId, { persistentAgentsRoot: PERSISTENT_AGENTS_ROOT });
	const instructions = buildPersistentRoomInstructionsLayer({ displayName, composed: composedInstructions });
	const layersWith = (memory: string): PersistentAgentPromptLayer[] => [
		{ id: "l0", title: "Persistent Agent Platform Kernel", content: l0, estimatedTokens: estimateTokens(l0) },
		{ id: "l1a", title: `${displayName} Constitution`, content: l1a, estimatedTokens: estimateTokens(l1a) },
		...(instructions ? [{ id: "instructions" as const, title: `${displayName} Instructions`, content: instructions, estimatedTokens: estimateTokens(instructions) }] : []),
		{ id: "l1b", title: `${displayName} Memory`, content: memory, estimatedTokens: estimateTokens(memory) },
		// A desktop hears the date, the folder and its skills with each message (room-state-message.ts), so its memory is the last layer.
		...(l2 ? [{ id: "l2" as const, title: "Persistent Agent Session Runtime Envelope", content: l2, estimatedTokens: estimateTokens(l2) }] : []),
	];
	const promptOf = (layers: PersistentAgentPromptLayer[]) => layers.map((layer) => layer.content.trim()).join("\n\n---\n\n") + "\n";
	let layers = layersWith(l1b);
	let systemPrompt = promptOf(layers);
	let notesCut = 0;
	let notesFloorTokens: number | null = null;
	const window = fit.window && Number.isFinite(fit.window.contextWindow) && Number.isFinite(fit.window.maxOutputTokens) ? fit.window : undefined;
	if ((window || fit.floor) && !isSharedServer()) {
		const limits = window ? startTextFitOn(instance.agentId, normalizedContract.conversationId, normalizedContract.model, window) : { notesLimit: Number.POSITIVE_INFINITY, promptLimit: Number.POSITIVE_INFINITY };
		// Everything but the memory layer stays as it is; the memory layer gets what is left of the limit.
		const others = estimateTokens(systemPrompt) - estimateTokens(l1b);
		const fitted = notesInView(l1bText, archiveText, limits.notesLimit - others, { ...useForRanking(instance.agentId), atMost: limits.promptLimit - others });
		notesFloorTokens = fitted.floorTokens === null ? null : others + fitted.floorTokens;
		if (fitted.cut > 0) {
			l1b = stripRecentContextMetadata(fitted.context);
			if (plain) l1b = asRoomReads(l1b);
			l1a = roleReading(l1b);
			layers = layersWith(l1b);
			systemPrompt = promptOf(layers);
			notesCut = fitted.cut;
		}
	}
	return {
		notesCut,
		notesFloorTokens,
		contract: normalizedContract,
		layers,
		systemPrompt,
		promptBudget: buildPromptBudget(l0, instructions ? `${l1a}\n\n---\n\n${instructions}` : l1a, l1b, l2),
		instructionsParts: persistentAgentBootInstructionsParts(composedInstructions, instructions),
	};
}

/**
 * The person's name as Settings has it now, or the room's own where it was
 * made with the surname first; else nothing. A shared server's rooms have a
 * person each. Where the room knew them by another name, that one is named: an
 * AI that finds it all over the chat otherwise often signs for them with it.
 */
function personNow(agentId: string, user: Parameters<typeof repairedName>[0]): string {
	const chosen = isSharedServer() ? null : readYourName(), now = chosen ?? repairedName(user);
	if (!now) return "";
	const was = chosen ? personNames(agentId)?.was ?? [] : [];
	return `

The person you work with is **${now.name}**; call them **${now.calledBy}**. ${was.length > 0
	? `If they ask here to be called something else, do that at once, from that same answer on. Else greet them and sign for them as ${now.calledBy}: until now they were ${was.map((name) => `**${name}**`).join(" or ")} here, and that name may still stand in this chat, in your notes and in what they wrote. It is the same person, so don't remark on it.`
	: "If your role or your notes name them otherwise, that is their earlier name for the same person: use this one, and don't remark on it."}`;
}

/**
 * The per-turn current-identity stanza. The boot prompt a pi-session-jsonl
 * thread serves is a frozen, hash-pinned snapshot, so a rename mid-session
 * never reaches the constitution heading or the Identity section the model is
 * reading — this stanza rides the same before_agent_start assembly as the
 * shelf manifest and re-reads agent.json every turn, so the very next message
 * after a rename carries the room's current name. Kept to a few lines (the
 * frozen layers stay untouched; only this correction is live) and worded to
 * outrank them, the way the kernel outranks the layers below it. Returns ""
 * when the room's metadata is unreadable: a missing stanza degrades to the
 * old frozen-name behavior instead of failing the turn.
 */
export function buildPersistentAgentCurrentIdentitySection(agentIdRaw: string): string {
	try {
		const instance = createPersistentAgentInstance(agentIdRaw);
		const meta = instance.readAgentJson();
		const displayName = String(meta?.displayName ?? "").trim() || instance.agentId;
		if (!isSharedServer()) return `

Your name is **${displayName}**, whatever the text above calls you.${personNow(instance.agentId, meta?.user)}`;
		return `

## Current identity

Your name is now **${displayName}**. If your role or your notes call you by another name, they were written before a rename, and this name wins.${personNow(instance.agentId, meta?.user)}`;
	} catch {
		return "";
	}
}

/**
 * The per-turn current-workspace stanza, the identity stanza's sibling: the
 * boot prompt froze the workspace facts at thread creation, but the room's
 * workspace default now applies live — this stanza re-resolves the effective
 * policy every turn so the model always states the workspace the tools
 * actually enforce, including "none" after the user cleared it.
 */
// Read live, so it wins over the frozen line that allowed absolute paths.
const ASKS_LIVE_LINE = "File tools reach only this room's folder and the folders the person allows, whatever an earlier line says about absolute paths. A folder the person names that isn't here is somewhere else on their computer: don't make one of that name here, call ask_for_folder with the folder's full path in folder if you know it, and the person allows it or picks another. To change a file in a folder this room can only read, call ask_for_folder with access change and the person picks that folder again.";

/**
 * In a room that asks nothing (Auto with protection off): the person's choice,
 * which wins over every earlier line that says to ask, and where its file tools reach.
 */
const asksNothingLine = (canChange: boolean): string => `The person chose to let this room work without asking: don't stop to ask their permission for a file, a command, a website or a connector's tool, whatever an earlier line or a tool's description says. Still ask when what they want is unclear. File tools ${reachWithoutAsking(canChange)}; ask_for_folder isn't needed for that. A path through a link that leads out of this room's folders is followed when you give it; find, grep and ls don't follow links they meet.`;

/** The desktop's: where the room's files are, what it may do there, and where to go for the rest. */
function shortWorkspaceSection(effectivePolicy: PersistentRoomEffectiveWorkspacePolicy, run: { scheduled?: boolean; jobCommands?: boolean; asks?: { commands: CommandsAskState }; asksNothing?: boolean }): string {
	const capability = effectivePolicy.workspaceToolsEnabled ? effectivePolicy.capability : undefined;
	const away = missingPersistentRoomWorkspaceRootWarnings(effectivePolicy.policy).length > 0 ? effectivePolicy.policy?.roots[0]?.basename : undefined;
	if (!capability) return `

## Current workspace

${away ? `This room's folder, ${away}, isn't found on the user's computer now` : "This room has no folder"}: you can't open the user's files beyond the ones added in the chat, save a file or run commands. Asked for one of these, say what you couldn't do; they can choose a folder for this room at their computer.`;
	const kept = isOwnFolder(effectivePolicy.policy);
	const canWrite = capability.writeEnabled || capability.bashEnabled;
	const elsewhere = run.asksNothing
		? asksNothingLine(capability.writeEnabled)
		: run.asks
			? "The file tools reach this folder and the ones the user allows, nothing else: secret files, the app's own data and links that lead out stay closed. What they name that isn't here is somewhere else on their computer: call ask_for_folder, with its full path if you know it, and never make one of that name here. Asked to work in a folder of theirs, call it with access work."
			: "The file tools reach this folder and the ones the user allows, nothing else: secret files, the app's own data and links that lead out stay closed.";
	// With commands on, the line on where they reach names them.
	const others = (capability.bashEnabled && !run.scheduled) || run.asksNothing ? [] : roomFolderPlaces(effectivePolicy.policy).alsoAllowed;
	const otherFolders = others.length === 0 ? "" : ` The user allows these too, by their full path: ${others.map(({ path: folder, access, own }) => `${folder} (${access === "write" ? "read and change" : "only read"}${own ? ", where this room kept its files before" : ""})`).join(", ")}.`;
	const noSilentReplace = !canWrite
		? ""
		: run.scheduled || run.asksNothing
			? "\n\nNever replace an existing file unless the task names that file: look first, and if it exists, write under a new name and say so."
			: "\n\nBefore you write a file, look: where one of that name exists that the user didn't ask you to change and you didn't make for them, ask, or take a new name and say so.";
	return `

## Current workspace

${kept ? "The user has chosen no folder for this room: what you make is kept in the app, and a plain file name is enough." : `This room's folder is “${safeWorkspaceCapabilityLabel(capability.workspaceLabel)}”, which the user chose.`}

${localFilesWorkspaceWriteLine(capability)}
${commandsLine(run.asks ? run.asks.commands : run.jobCommands ? "in-job" : capability.bashEnabled)}

${elsewhere}${otherFolders}${noSilentReplace}${!canWrite ? "" : kept ? "\n\nAsked where a file is, say it is in Files, beside the chat, and that they can choose a folder under the message box. Give the whole path only when they ask for it." : "\n\nSay where a file is by the folder's name, and give the whole path only when they ask for it."}`;
}

/** `asksNothing`: the room asks nothing now (`unprotectedRoomOnAuto`). */
export function buildPersistentRoomCurrentWorkspaceSection(effectivePolicy: PersistentRoomEffectiveWorkspacePolicy, run: { scheduled?: boolean; /** A long job runs its commands in a protection of its own. */ jobCommands?: boolean; asks?: { commands: CommandsAskState }; asksNothing?: boolean } = {}): string {
	if (!isSharedServer()) return shortWorkspaceSection(effectivePolicy, run);
	const heading = `

## Current workspace

This is live runtime state and wins over any "Active workspace capability" section above: the user can change the room's folder at any time, and this stanza reflects the setting in force from this message on, until a later room-state message says otherwise.`;
	const capability = effectivePolicy.workspaceToolsEnabled ? effectivePolicy.capability : undefined;
	if (!capability) {
		// A shared server reads every stored folder as none (the same switch the
		// workspace policy reads), so there is no setting to point the person to.
		const noFolder = serverHooks().ignoresStoredWorkspaceSettings?.()
			? "This server offers no folder and no commands yet; results stay in the chat."
			: "No folder is set for this room: you cannot open the user's files beyond the ones added in the chat, save a file, or run commands. When the user asks for one of these, say what you couldn't do; they can choose a folder for this room at their computer.";
		return `${heading}

${noFolder} If earlier context claims a folder, the user has removed or changed it since.`;
	}
	// Bash writes files too, and a scheduled run, which has none, has no one to ask.
	const noSilentReplace = !capability.writeEnabled && !capability.bashEnabled
		? ""
		: run.scheduled || run.asksNothing
			? "Never replace an existing file unless the task names that file: look first, and if it exists, write under a new name and say so.\n\n"
			: "Before you write a file, look: if a file with that name exists, the user did not ask to change it and you did not make it for them, ask, or write under a new name and say so. Changing or recreating a file the user asked to change, or one you made for them, needs no question.\n\n";
	// Nobody chooses or changes a room's own files as its folder, so the heading says nothing of a change.
	if (effectivePolicy.source === "room-files") return `

## Current workspace

This is live runtime state and wins over any "Active workspace capability" section above.

${noSilentReplace}${roomFilesWorkspaceLines(capability.availableToolNames)}`;
	const toolNames = capability.availableToolNames.join(", ") || "none";
	const writeLine = localFilesWorkspaceWriteLine(capability);
	return `${heading}

- Folder name: ${safeWorkspaceCapabilityLabel(capability.workspaceLabel)}${isOwnFolder(effectivePolicy.policy) ? " (kept in the app for what you make here; the user's other files are elsewhere, so ask for the folder that holds one when you need it)" : ""}
- File tools: ${toolNames}
${writeLine}
${commandsLine(run.asks ? run.asks.commands : run.jobCommands ? "in-job" : capability.bashEnabled)}

${run.asksNothing ? `${asksNothingLine(capability.writeEnabled)}\n\n` : run.asks ? `${ASKS_LIVE_LINE}\n\n` : ""}${noSilentReplace}A file you make in the room's folder stays there on the user's computer, where the room's Files panel, on that computer, shows the folder by its name. When you tell the user where a file is, name the folder; give its whole path only when they ask for it. Mention the Files panel only when the user asks about it.

If these facts differ from a folder described earlier in this conversation, the user changed it mid-conversation; follow these facts and the usage rules from the boot context.`;
}

export interface PersistentAgentPiSessionJsonlPaths {
	sessionFilePath: string;
	sessionFileRelPath: string;
	bootPromptSnapshotPath: string;
	bootPromptSnapshotRelPath: string;
}

export interface PersistentAgentBootPromptSnapshotWriteResult {
	path: string;
	relPath: string;
	sha256: string;
}

export interface PersistentAgentPiSessionJsonlThreadRuntimeMetadataInput {
	sessionId: string;
	bootPromptSha256: string;
	l1bFingerprint: L1bSourceFingerprint;
	/** sha256 hex of the booted instructions layer, null for none; omit only when unknown (legacy records). */
	instructionsFingerprint?: string | null;
	createdAt?: number;
	leafId?: string | null;
}

export interface CreatePersistentAgentPiSessionJsonlThreadRuntimeInput {
	agentId: PersistentAgentId;
	threadId: string;
	model: PersistentAgentModelLock;
	cwd: string;
	workspaceCapability?: PersistentAgentWorkspaceCapabilitySummary;
}

export function persistentAgentPiSessionJsonlPaths(agentIdRaw: string, threadIdRaw: string): PersistentAgentPiSessionJsonlPaths {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const sessionFilePath = instance.runtimePiSessionPath(threadIdRaw);
	const bootPromptSnapshotPath = instance.runtimeBootPromptSnapshotPath(threadIdRaw);
	return {
		sessionFilePath,
		sessionFileRelPath: instance.rootRelativePath(sessionFilePath),
		bootPromptSnapshotPath,
		bootPromptSnapshotRelPath: instance.rootRelativePath(bootPromptSnapshotPath),
	};
}

export function fingerprintPersistentAgentBootContextL1b(bootContext: ReturnType<typeof buildPersistentAgentBootContext>): L1bSourceFingerprint {
	const l1b = bootContext.layers.find((layer) => layer.id === "l1b")?.content;
	if (typeof l1b !== "string") throw new Error("persistent-agent boot context is missing L1b layer");
	return fingerprintL1bSource(l1b);
}

export function writePersistentAgentBootPromptSnapshot(agentIdRaw: string, threadIdRaw: string, systemPrompt: string): PersistentAgentBootPromptSnapshotWriteResult {
	const { bootPromptSnapshotPath, bootPromptSnapshotRelPath } = persistentAgentPiSessionJsonlPaths(agentIdRaw, threadIdRaw);
	ensureDir(path.dirname(bootPromptSnapshotPath));
	// Only a conversation with no record yet gets here, so a file already there is a creation a kill cut short: nothing reads it, and its retry replaces it.
	fs.writeFileSync(bootPromptSnapshotPath, systemPrompt, { mode: 0o600 });
	return {
		path: bootPromptSnapshotPath,
		relPath: bootPromptSnapshotRelPath,
		sha256: crypto.createHash("sha256").update(systemPrompt, "utf-8").digest("hex"),
	};
}

export function buildPersistentAgentPiSessionJsonlThreadRuntime(agentIdRaw: string, threadIdRaw: string, input: PersistentAgentPiSessionJsonlThreadRuntimeMetadataInput): PersistentAgentPiSessionJsonlThreadRuntime {
	const { sessionFileRelPath, bootPromptSnapshotRelPath } = persistentAgentPiSessionJsonlPaths(agentIdRaw, threadIdRaw);
	const sessionId = normalizePersistentAgentRuntimeString(input.sessionId);
	const bootPromptSha256 = normalizeSha256Hex(input.bootPromptSha256);
	const l1bFingerprint = normalizeL1bSourceFingerprint(input.l1bFingerprint);
	const leafId = input.leafId == null ? undefined : normalizePersistentAgentRuntimeString(input.leafId);
	if (!sessionId) throw new Error("persistent-agent Pi session id is invalid");
	if (!bootPromptSha256) throw new Error("persistent-agent boot prompt sha256 is invalid");
	if (!l1bFingerprint) throw new Error("persistent-agent L1b fingerprint is invalid");
	if (input.leafId != null && !leafId) throw new Error("persistent-agent Pi session leaf id is invalid");
	const instructionsFingerprint = input.instructionsFingerprint === undefined ? undefined : (normalizeSha256Hex(input.instructionsFingerprint) ?? null);
	const createdAt = Number.isFinite(input.createdAt) && Number(input.createdAt) > 0 ? Math.floor(Number(input.createdAt)) : Date.now();
	return {
		kind: "pi-session-jsonl",
		sessionId,
		sessionFileRelPath,
		bootPromptSnapshotRelPath,
		bootPromptSha256,
		l1bFingerprint,
		...(instructionsFingerprint !== undefined ? { instructionsFingerprint } : {}),
		createdAt,
		...(leafId ? { leafId } : {}),
	};
}

function emptyPersistentAgentThread(agentIdRaw: string, threadIdRaw: string): PersistentAgentThreadRecord | null {
	const instance = createPersistentAgentInstance(agentIdRaw);
	const threadId = safeRuntimeThreadId(threadIdRaw);
	if (!threadId) return null;
	const thread = getPersistentAgentThread(instance.agentId, threadId);
	if (!thread || thread.state === "closed" || thread.runtime.kind !== "pi-session-jsonl") return null;
	if (threadHasUserVisibleTurns(thread.items)) return null;
	const turn = getPersistentAgentActiveTurnState(instance.agentId, threadId);
	if (turn.state === "running" || turn.state === "cancelling") return null;
	if (!piSessionHasNoMessages(instance.agentId, thread.runtime)) return null;
	return thread;
}

// The prompt budget keeps a margin under the model's context window, divided
// by the model's factor: the one formula in token-estimate.ts
// (promptTokenBudget), which minimumMemoryWindow reads too, so the Memory
// model's size check and these guards cannot disagree. Shared by the
// checkpoint and consult workers, the maintenance guard and the boot gate.
const CHECKPOINT_PROMPT_OUTPUT_RESERVE_TOKENS = PROMPT_OUTPUT_RESERVE_TOKENS;

const CHECKPOINT_PROMPT_MIN_TOKEN_BUDGET = PROMPT_MIN_TOKEN_BUDGET;

/** The budget in the model's own tokens, before its factor. */
function checkpointPromptRealTokenBudget(window: CheckpointModelWindow): number {
	return promptRealTokenBudget(window);
}

/** In estimated tokens: a model that counts more per estimated token (modelTokenFactor) gets less. */
function checkpointPromptTokenBudget(window: CheckpointModelWindow, model?: { provider: string; model: string } | null): number {
	return promptTokenBudget(window, model);
}

export { CHECKPOINT_PROMPT_MIN_TOKEN_BUDGET, CHECKPOINT_PROMPT_OUTPUT_RESERVE_TOKENS, checkpointPromptRealTokenBudget, checkpointPromptTokenBudget, emptyPersistentAgentThread, persistentAgentBootInstructionsParts };
