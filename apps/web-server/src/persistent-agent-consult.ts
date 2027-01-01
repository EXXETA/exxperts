import fs from "node:fs";
import type { CallUsage } from "./call-usage.js";
import { CONSULT_WORKER_TYPE, type ConsultChatMessage, type ConsultPromptTelemetry, type ConsultPriorExchange, CONSULT_MAX_STACK_EXCHANGES, CONSULT_PRIOR_ANSWER_BOUNDARY_MAX_CHARS, CONSULT_QUESTION_MAX_CHARS, buildConsultPrompt } from "./consult.js";
import { composePersistentRoomInstructions, buildPersistentRoomInstructionsLayer } from "./persistent-room-instructions.js";
import { fingerprintL1bSource, type PersistentAgentId } from "./persistent-agent-types.js";
import type { CheckpointModelWindow, L1bSourceFingerprint } from "./persistent-agent-memory-types.js";
import { createPersistentAgentInstance, PERSISTENT_AGENTS_ROOT, validatePersistentAgentId } from "./persistent-agent-store.js";
import { memoryRulesFor, persistentAgentPlatformKernel, withMemoryRules } from "./persistent-agent-constitution.js";
import { settleRoom } from "./room-settle.js";
import { renderBootMemory, renderDesktopMemory } from "./memory-entries.js";
import { shortKernel, shortRole } from "./room-start-text.js";
import { isSharedServer } from "./server-hooks.js";
import { checkpointPromptTokenBudget, persistentAgentBootInstructionsParts } from "./persistent-agent-boot.js";
import { maintenanceDiagnosticsRecorder, refuseTruncatedWorkerOutput } from "./persistent-agent-maintenance-worker.js";
import { checkpointContentText } from "./persistent-agent-transcript.js";
import { userAuthoredPromptText } from "./persistent-room-delegate-tool.js";
import { leftOutOfLearning } from "./memory-learn.js";
import { consultHandoffBlocksIn } from "./consult-handoff.js";
import { sentMessageText } from "./edit-last-message.js";
import { readSessionPathEntries, type SessionPathSource } from "./session-path-reader.js";
import { readMarks } from "./room-segment-marks.js";
import { roleNamesNow } from "./your-name.js";

export interface ConsultGenerateResult {
	text: string;
	usage?: CallUsage;
	/** True when the provider cut the response at its output-token ceiling. */
	truncated?: boolean;
	/** The worker model's declared output-token ceiling, when known. */
	modelMaxOutputTokens?: number;
}

export type ConsultModelLock = { provider: string; model: string; label?: string };

export interface ConsultAnswerOptions {
	/**
	 * When provided, the consult prompt is checked against the locked model's
	 * window (same budget formula as the checkpoint worker) and overflow raises
	 * ConsultPromptOverflowError instead of sending an elided prompt.
	 */
	resolveModelWindow?: (model: ConsultModelLock) => CheckpointModelWindow;
	/** The chat the question was asked in, oldest first (consultChatOf): its newest part goes along. */
	chat?: readonly ConsultChatMessage[];
	/** A room the asker may not see: named as the asking room, it answers as a missing room does. */
	hiddenRoom?: (roomId: string) => boolean;
}

/**
 * The chat on a conversation's path, oldest first; none without one: the person's words, the assistant's, and the
 * answers other rooms gave in it, each from the handoff block that brought it in front of the person's message. The
 * person's words are what they typed: the server's notes in front of a message stay out. A forgotten message never goes;
 * the entries learning never reads (leftOutOfLearning) stay out too: a prompt the app sent by itself or a scheduled run's,
 * with the run's steps (its answer stays), a failed attempt, the room's own state copy. `pending`: answers that joined
 * the chat and wait for the person's next message, newest of all. A marks file that can't be read throws.
 *
 * `heldKeptOut`: true when a message that goes is one learning's own reader (readSessionPathEntries) keeps out, as one
 * sent with Memory off. The chat still works with Memory off, so it goes, and the answer it brings is to join kept out
 * of learning too. Any mark that reader honours counts, so a new one reaches this flag as it reaches learning.
 */
export function consultChatOf(session: SessionPathSource | undefined, pending: readonly string[] = []): { chat: ConsultChatMessage[]; heldKeptOut: boolean } {
	const leftOut = leftOutOfLearning(session?.getBranch() ?? []);
	const file = session?.getSessionFile?.();
	const forgotten = file ? readMarks(file).forgotten : new Set<string>();
	const learned = new Set((session ? readSessionPathEntries(session) : []).map((entry) => entry.entryId));
	let heldKeptOut = false;
	const rooms = (text: string): ConsultChatMessage[] => consultHandoffBlocksIn(text).map((block) => ({ who: "room", text: block }));
	const messagesOf = (read: unknown): ConsultChatMessage[] => {
		const message = read as { role?: unknown; content?: unknown } | null;
		if (message?.role === "assistant") {
			const text = checkpointContentText(message.content).trim();
			return text ? [{ who: "assistant", text }] : [];
		}
		if (message?.role !== "user") return [];
		const wire = checkpointContentText(message.content);
		// The room's notes in front of a message (a cut, a Stop, an edit, a picked skill, who sent it) come off first, as for
		// the box (sentMessageText); then the answers and file notes the person didn't type.
		const typed = userAuthoredPromptText(sentMessageText(message.content) ?? wire).trim();
		return [...rooms(wire), ...(typed ? [{ who: "person" as const, text: typed }] : [])];
	};
	const said = (session ? readSessionPathEntries(session, { withMarked: true }) : []).flatMap(({ entryId, message }) => {
		if (leftOut.has(entryId) || forgotten.has(entryId)) return [];
		const goes = messagesOf(message);
		if (goes.length && !learned.has(entryId)) heldKeptOut = true;
		return goes;
	});
	return { chat: [...said, ...pending.flatMap(rooms)], heldKeptOut };
}

export interface ConsultAnswerResponse {
	targetAgentId: PersistentAgentId;
	writesMemory: false;
	process: { type: typeof CONSULT_WORKER_TYPE; model: ConsultModelLock };
	target: { displayName: string };
	source: { l1bFingerprint: L1bSourceFingerprint; generatedAt: string };
	answerMarkdown: string;
	consultTelemetry: ConsultPromptTelemetry;
	consultUsage?: ConsultGenerateResult["usage"];
	warnings: string[];
}

/**
 * Strict validation for the stacked-consult `priorExchanges` wire field (§8.1,
 * §8.6). The server stays stateless — the client holds the history — so this is
 * the trust boundary: reject junk, enforce the 20-exchange backstop cap, and the
 * per-question length limit. A follow-up carries N-1 prior exchanges, so a 20th
 * prior would make a 21st exchange; that (and above) is rejected. Returns [] for
 * an absent field (single-shot consult).
 */
export function normalizeConsultPriorExchanges(raw: unknown): ConsultPriorExchange[] {
	if (raw == null) return [];
	if (!Array.isArray(raw)) throw new Error("priorExchanges must be an array");
	if (raw.length >= CONSULT_MAX_STACK_EXCHANGES) throw new Error(`priorExchanges exceeds the ${CONSULT_MAX_STACK_EXCHANGES}-exchange stack cap`);
	return raw.map((entry: any, index) => {
		const question = String(entry?.question ?? "").trim();
		// Defensive length cap on the re-fed answer: without
		// it, 20 multi-MB answers sit in server memory before the prompt-side trim
		// (trimPriorAnswer → 2,000 chars) ever runs. Truncation, not rejection —
		// long legitimate answers are re-fed truncated, matching the prompt's own
		// trim discipline; the question cap stays a hard reject (user-typed, capped
		// at source).
		const answerMarkdown = String(entry?.answerMarkdown ?? "").slice(0, CONSULT_PRIOR_ANSWER_BOUNDARY_MAX_CHARS);
		if (!question) throw new Error(`priorExchanges[${index}].question is required`);
		if (question.length > CONSULT_QUESTION_MAX_CHARS) throw new Error(`priorExchanges[${index}].question is too long`);
		if (!answerMarkdown.trim()) throw new Error(`priorExchanges[${index}].answerMarkdown is required`);
		return { question, answerMarkdown };
	});
}

/**
 * One-shot, read-only consult of a room's memory. Assembles the target room's
 * L0/L1a/L1b with the consult envelope replacing the normal L2, and answers
 * through the injected isolated worker. The consulted room is never activated:
 * no session, no thread record, no runtime-state write, no lock, no memory
 * mutation, and no trace under the room's root.
 */
export async function buildConsultAnswer(raw: any, model: ConsultModelLock, generate: (prompt: string, model: ConsultModelLock) => Promise<ConsultGenerateResult>, options?: ConsultAnswerOptions): Promise<ConsultAnswerResponse> {
	const targetAgentId = validatePersistentAgentId(raw?.targetAgentId);
	const question = String(raw?.question ?? "").trim();
	if (!question) throw new Error("question is required");

	// Stacked consult (§8.1): earlier exchanges in THIS consult, re-fed into the
	// prompt. The WS boundary validates the wire shape + backstop cap (§8.6); here
	// we only normalise into the buildConsultPrompt contract. Absent → single-shot.
	const priorExchanges = normalizeConsultPriorExchanges(raw?.priorExchanges);

	let fromRoomDisplayName: string | undefined;
	let askingRoomId: string | undefined;
	const fromRoomIdRaw = String(raw?.fromRoomId ?? "").trim();
	if (fromRoomIdRaw) {
		const fromRoomId = validatePersistentAgentId(fromRoomIdRaw);
		if (fromRoomId === targetAgentId) throw new Error("a room cannot consult itself");
		askingRoomId = fromRoomId;
		const fromInstance = createPersistentAgentInstance(fromRoomId);
		const fromMeta = options?.hiddenRoom?.(fromRoomId) ? null : fromInstance.readAgentJson();
		if (!fromMeta) throw new Error(`consulting room not found: ${fromRoomId}`);
		fromRoomDisplayName = String(fromMeta.displayName ?? "").trim() || fromRoomId;
	}

	settleRoom(targetAgentId);
	const instance = createPersistentAgentInstance(targetAgentId);
	const meta = instance.readAgentJson();
	if (!meta) throw new Error("agent.json is missing or invalid JSON");
	const l1aPath = instance.l1aPath(meta);
	const l1bPath = instance.l1bCurrentPath(meta);
	if (!fs.existsSync(l1aPath)) throw new Error("L1a.md is missing");
	if (!fs.existsSync(l1bPath)) throw new Error("L1b/current.md is missing");
	// The memory lines as the room's own chat reads them.
	const memoryRules = memoryRulesFor(instance.agentId);
	const l1bFile = fs.readFileSync(l1bPath, "utf-8");
	// The memory as the room's own chat reads it, so a note brought from another assistant keeps its "information only"
	// mark and a ticked item stays out. No line for its archived notes: nothing can look them up here.
	const l1aFile = fs.readFileSync(l1aPath, "utf-8");
	const l1b = memoryRules === "today" ? renderBootMemory(l1bFile, "") : renderDesktopMemory(l1bFile, "");
	const l1a = memoryRules === "today" ? withMemoryRules(l1aFile, memoryRules, l1b) : roleNamesNow(shortRole(l1aFile, memoryRules, l1b, "one question"), instance.agentId);
	const targetDisplayName = String(meta.displayName ?? "").trim() || instance.agentId;
	// A consulted room answers as itself, standing instructions included.
	const composedInstructions = composePersistentRoomInstructions(instance.agentId, { persistentAgentsRoot: PERSISTENT_AGENTS_ROOT });
	const instructions = buildPersistentRoomInstructionsLayer({ displayName: targetDisplayName, composed: composedInstructions });
	const instructionsParts = instructions ? persistentAgentBootInstructionsParts(composedInstructions, instructions) : null;

	// Custom gateway models may omit window metadata — the guard only arms on
	// finite numbers; otherwise the consult runs unguarded (pre-MR-2 behavior).
	const window = options?.resolveModelWindow?.(model);
	const windowArmed = window != null && Number.isFinite(window.contextWindow) && Number.isFinite(window.maxOutputTokens);
	const assembly = buildConsultPrompt({
		targetAgentId: instance.agentId,
		targetDisplayName,
		fromRoomDisplayName,
		question,
		...(priorExchanges.length ? { priorExchanges } : {}),
		...(options?.chat?.length ? { chat: options.chat } : {}),
		l0: memoryRules === "today" ? withMemoryRules(persistentAgentPlatformKernel(), memoryRules, l1b) : shortKernel(undefined, "one question"),
		l1a,
		...(instructions ? { instructions } : {}),
		...(instructionsParts?.includesGlobal ? { instructionsParts: { roomEstimatedTokens: instructionsParts.roomEstimatedTokens, globalEstimatedTokens: instructionsParts.globalEstimatedTokens } } : {}),
		l1b,
		model,
		...(windowArmed ? { promptTokenBudget: checkpointPromptTokenBudget(window, model) } : {}),
	});
	// A consult's record belongs to the room that ASKED, never to the room that
	// was read: the consulted room is promised it records no trace of having
	// been consulted, and a diagnostics file in its own events would be one. A
	// consult with no asking room leaves no record at all rather than breaking
	// that promise. A sentence that quotes the memory is redacted; with the chat sent along, a provider's error sentence is
	// not kept at all, only the failure's kind: a short piece of the person's words in it can't be told from other text.
	const diagnostics = askingRoomId ? maintenanceDiagnosticsRecorder(askingRoomId, "consult", generate, { roomText: l1b, ...(options?.chat?.length ? { errorSentence: false } : {}) }) : undefined;
	const generated = await (diagnostics ? diagnostics.generate(assembly.prompt, model) : generate(assembly.prompt, model));
	refuseTruncatedWorkerOutput({ agentId: instance.agentId, processLabel: "consult", model, generated });
	const answerMarkdown = generated.text.trim();
	if (!answerMarkdown) throw new Error("consult worker produced no text");

	const warnings = ["no memory has been written", "the consulted room was not activated and records no trace of this consult"];
	// Only where Memorize stays (a shared server): on the desktop nothing waits for it.
	if (isSharedServer() && String(raw?.targetLifecycleStatus ?? "") === "needs_absorb") {
		warnings.unshift("the consulted room has recent context awaiting Memorize; its stable memory may lag its latest sessions");
	}
	return {
		targetAgentId: instance.agentId,
		writesMemory: false,
		process: { type: CONSULT_WORKER_TYPE, model },
		target: { displayName: targetDisplayName },
		source: { l1bFingerprint: fingerprintL1bSource(l1bFile), generatedAt: new Date().toISOString() },
		answerMarkdown,
		consultTelemetry: assembly.telemetry,
		consultUsage: generated.usage,
		warnings,
	};
}
