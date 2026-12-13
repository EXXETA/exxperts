import {
	createAgentSession,
	DefaultResourceLoader,
	ModelRegistry,
	SessionManager,
	type CreateAgentSessionOptions,
} from "@exxeta/exxperts-runtime";
import { type CallKind, callCacheRetention } from "./memory-call-cache.js";
import { roomLoaderSettings } from "./room-loader-settings.js";
import { endRoomSession } from "./room-session-end.js";
import { serverHooks } from "./server-hooks.js";
import { modelCallMetadata, type UsageKind } from "./usage-log.js";

type RuntimeModel = NonNullable<CreateAgentSessionOptions["model"]>;

export interface IsolatedPersistentAgentWorkerInput<TModelLock extends { provider: string; model: string }> {
	workerSystemPrompt: string;
	triggerPrompt: string;
	modelLock: TModelLock;
	resolveExpectedModel: (registry: ModelRegistry, modelLock: TModelLock) => RuntimeModel;
	workerLabel?: string;
	emptyTextError: string;
	cwd: string;
	agentDir: string;
	modelRegistry: ModelRegistry;
	/**
	 * Optional live tap on the worker session's event stream (message_update
	 * text deltas and the rest). Strictly additive: when omitted, worker
	 * behavior is byte-identical to before this hook existed.
	 */
	onEvent?: (event: unknown) => void;
	/** Optional abort hook: aborting the signal aborts the worker session's turn. */
	signal?: AbortSignal;
	/**
	 * Hard ceiling on one worker call. When the turn is still running after
	 * this many milliseconds the session is aborted and the call fails with a
	 * turn error that names the timeout, so a maintenance step costs a bounded
	 * amount of time instead of hanging on a stalled stream.
	 */
	timeoutMs?: number;
	/**
	 * Ceiling on silence: when no session event (a text or thinking delta
	 * included) arrives for this many milliseconds, the turn is aborted and
	 * the call fails as "stalled". The wait for the first event gets twice as
	 * long, since a large prompt takes a while to read. Omitted, no idle limit.
	 */
	idleTimeoutMs?: number;
	/** The wait for the first event instead of twice idleTimeoutMs: a caller whose silence limit is a promise to the person passes it. */
	firstIdleTimeoutMs?: number;
	/**
	 * Reasoning level for the worker session; omitted, the session inherits the
	 * configured default. A single-shot transform (a fold, an ops proposal, a
	 * checkpoint compression) passes "off": reasoning tokens count against the
	 * output cap and starve the reply the caller is waiting for.
	 */
	thinkingLevel?: CreateAgentSessionOptions["thinkingLevel"];
	/**
	 * Output cap for this call, below the model's own ceiling. Omitted, the
	 * worker asks for the model's full ceiling (the Memorize and Review
	 * rewrites need it). The cap asked for is what the result reports as
	 * modelMaxOutputTokens, so a truncation names the limit that applied.
	 */
	maxTokens?: number;
	/** Which kind of call it is: its prompt cache follows the policy for it (memory-call-cache.ts); omitted, the provider default. */
	callKind?: CallKind;
	/**
	 * The room and kind the caller's usage row for this call names, and for a
	 * call that names no room, the `who` it passes for the row: the call names
	 * the same person. Omitted, the call names no one.
	 */
	attribution?: { agent: string; kind: UsageKind; who?: { person: string; space: string } };
}

export interface IsolatedPersistentAgentWorkerResult {
	text: string;
	usage?: {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
		totalTokens?: number;
		cost?: number;
	};
	/** Stop reason of the last assistant message ("stop", "length", "error", "aborted"). */
	stopReason?: string;
	/**
	 * True when any assistant message in the turn stopped on "length": the
	 * provider cut the response at its output-token ceiling and tail content
	 * is silently missing. Callers must not treat truncated text as a
	 * complete draft.
	 */
	truncated?: boolean;
	/** The resolved model's declared output-token ceiling, when known. */
	modelMaxOutputTokens?: number;
}

function textFromMessageParts(content: unknown): string {
	if (!Array.isArray(content)) return "";
	return content
		.filter((part: any) => part?.type === "text" && typeof part.text === "string")
		.map((part: any) => part.text)
		.join("\n")
		.trim();
}

function workerUsageFromMessageUsage(usage: any): IsolatedPersistentAgentWorkerResult["usage"] | undefined {
	if (!usage) return undefined;
	return {
		input: usage.input ?? 0,
		output: usage.output ?? 0,
		cacheRead: usage.cacheRead ?? 0,
		cacheWrite: usage.cacheWrite ?? 0,
		totalTokens: usage.totalTokens ?? 0,
		cost: usage.cost?.total ?? 0,
	};
}

/**
 * The worker turn ended without a usable answer. `providerMessage` is the
 * session's own error text (the provider's HTTP failure, an expired sign-in,
 * a refused request); callers and the client translate it into a remedy.
 * It is never the same story as an empty reply.
 */
export class IsolatedPersistentAgentWorkerTurnError extends Error {
	readonly workerLabel: string;
	readonly stopReason: "error" | "aborted";
	readonly providerMessage: string | undefined;
	/** Why an aborted turn stopped when nobody cancelled it: its ceiling ran out, or the stream went silent. */
	readonly reason: "timed-out" | "stalled" | undefined;
	/** What the turn used before it failed: a failed call is paid for too. */
	usage: IsolatedPersistentAgentWorkerResult["usage"];
	/** The failed call's HTTP status and the provider's error type, when the runtime kept them. */
	readonly errorStatus: number | undefined;
	readonly errorType: string | undefined;
	constructor(workerLabel: string, stopReason: "error" | "aborted", providerMessage: string | undefined, extra: { reason?: "timed-out" | "stalled"; usage?: IsolatedPersistentAgentWorkerResult["usage"]; errorStatus?: number; errorType?: string } = {}) {
		const detail = providerMessage?.trim() || undefined;
		super(stopReason === "aborted"
			? `${workerLabel} was aborted before it answered${detail ? `: ${detail}` : ""}`
			: `${workerLabel} failed: ${detail ?? "the model returned an error without a message"}`);
		this.name = "IsolatedPersistentAgentWorkerTurnError";
		this.workerLabel = workerLabel;
		this.stopReason = stopReason;
		this.providerMessage = detail;
		this.reason = extra.reason;
		this.usage = extra.usage;
		this.errorStatus = extra.errorStatus;
		this.errorType = extra.errorType;
	}
}

/**
 * The ONE decision of what a finished worker turn means, kept pure so it is
 * testable without a session. Order matters: a turn that stopped on "error"
 * or "aborted" is a failure whatever text it collected (partial text before
 * a provider error is not a draft), and only a turn that stopped normally
 * with nothing to show is an "empty reply". Before this existed the session's
 * error event was discarded and every terminal failure — an expired sign-in
 * included — reached the user as "empty reply. Try again" (F1).
 */
export function isolatedPersistentAgentWorkerFailure(input: {
	workerLabel: string;
	text: string;
	stopReason: string | undefined;
	errorMessage: string | undefined;
	emptyTextError: string;
	errorStatus?: number;
	errorType?: string;
}): Error | undefined {
	if (input.stopReason === "error" || input.stopReason === "aborted") {
		return new IsolatedPersistentAgentWorkerTurnError(input.workerLabel, input.stopReason, input.errorMessage, { errorStatus: input.errorStatus, errorType: input.errorType });
	}
	// How the turn stopped rides along: a reply the thinking spent reads "length" in the diagnostics record.
	if (!input.text.trim()) return Object.assign(new Error(input.emptyTextError), { stopReason: input.stopReason });
	return undefined;
}

export async function runIsolatedPersistentAgentWorker<TModelLock extends { provider: string; model: string }>(
	input: IsolatedPersistentAgentWorkerInput<TModelLock>,
): Promise<IsolatedPersistentAgentWorkerResult> {
	const workerLabel = input.workerLabel ?? "persistent-agent worker";
	const idleTimeoutMs = typeof input.idleTimeoutMs === "number" && input.idleTimeoutMs > 0 ? input.idleTimeoutMs : undefined;
	const registry = input.modelRegistry;
	const requested = registry.find(input.modelLock.provider, input.modelLock.model);
	const model = input.resolveExpectedModel(registry, input.modelLock);
	if (!requested || requested.provider !== model.provider || requested.id !== model.id) {
		throw new Error(`${workerLabel} must use ${model.provider}/${model.id}`);
	}

	const loader = new DefaultResourceLoader({
		cwd: input.cwd,
		agentDir: input.agentDir,
		settingsManager: roomLoaderSettings(input.cwd, input.agentDir),
		noExtensions: true,
		extensionFactories: [],
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		noContextFiles: true,
	});
	await loader.reload();

	// Ask for the model's full declared output ceiling on every request.
	// Without an explicit cap, providers fall back to defaults far below it
	// (Anthropic requests a third of maxTokens; gateways apply their own
	// server default), which is what silently truncated large Memorize/Review
	// rewrites in the field.
	const modelCeiling = typeof model.maxTokens === "number" && model.maxTokens > 0 ? model.maxTokens : undefined;
	const callCap = typeof input.maxTokens === "number" && input.maxTokens > 0 ? Math.floor(input.maxTokens) : undefined;
	const workerMaxTokens = callCap ? Math.min(callCap, modelCeiling ?? callCap) : modelCeiling;
	// A worker session is single-shot: one prompt, one reply, then thrown away.
	// The interactive defaults it would otherwise inherit are all wrong here.
	//
	// autoCompaction: a prompt plus reply that outgrows the window minus the
	// compaction reserve makes the session summarize itself mid-turn — an extra
	// model call whose summary nothing ever reads, because the session is
	// disposed right after. Pure waste, and slow exactly where the room is
	// already struggling.
	//
	// autoRetry / maxRetries: a retry restarts the whole generation from the
	// first token. On a long maintenance reply that is minutes of work paid for
	// again, and the caller above has its own, better-informed retry. One
	// attempt; a failure is reported as a failure.
	//
	// Both switches are session-local: the user's own settings are untouched.
	const created = await createAgentSession({
		cwd: input.cwd,
		resourceLoader: loader,
		sessionManager: SessionManager.inMemory(input.cwd),
		modelRegistry: registry,
		model,
		...(workerMaxTokens ? { maxTokens: workerMaxTokens } : {}),
		...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
		...(input.callKind ? { cacheRetention: callCacheRetention(input.callKind, model) } : {}),
		metadata: input.attribution && modelCallMetadata(input.attribution.agent, input.attribution.kind, input.attribution.who),
		maxRetries: 0,
		autoCompaction: false,
		autoRetry: false,
		noTools: "all",
		customTools: [],
		rawSystemPrompt: input.workerSystemPrompt,
	});

	let text = "";
	let usage: IsolatedPersistentAgentWorkerResult["usage"];
	let stopReason: string | undefined;
	let errorMessage: string | undefined;
	let errorStatus: number | undefined;
	let errorType: string | undefined;
	let truncated = false;
	let timedOut = false;
	let stalled = false;
	let idleTimer: ReturnType<typeof setTimeout> | undefined;
	let armIdle: (ms: number) => void = () => {};
	try {
		if (created.session.systemPrompt !== input.workerSystemPrompt) {
			throw new Error(`${workerLabel} isolated worker system prompt was not exact`);
		}
		const activeToolNames = created.session.getActiveToolNames();
		if (activeToolNames.length > 0) {
			throw new Error(`${workerLabel} isolated worker has active tools: ${activeToolNames.join(", ")}`);
		}
		// The single-shot switches are an invariant of this runtime, not a
		// preference: if the plumbing that carries them ever stops arriving,
		// every worker call silently regains a mid-turn summarization pass and
		// a full-generation retry loop. Fail loudly instead.
		if (created.session.autoCompactionEnabled) {
			throw new Error(`${workerLabel} isolated worker session has auto-compaction enabled`);
		}
		if (created.session.autoRetryEnabled) {
			throw new Error(`${workerLabel} isolated worker session has automatic retries enabled`);
		}
		const registeredToolNames = created.session.getAllTools().map((tool) => tool.name);
		if (registeredToolNames.length > 0) {
			throw new Error(`${workerLabel} isolated worker has registered tools: ${registeredToolNames.join(", ")}`);
		}

		created.session.subscribe((event: any) => {
			// Only the provider's own events count: the runtime announces the
			// turn and the prompt before it calls the provider, and some
			// providers open the assistant message before the request is sent.
			// A delta (text or thinking) or the finished reply is the provider
			// answering; until the first one, the longer first wait holds.
			if (event?.type === "message_update" || (event?.type === "message_end" && event?.message?.role === "assistant")) armIdle(idleTimeoutMs ?? 0);
			if (input.onEvent) {
				// A listener failure must never break the worker itself.
				try { input.onEvent(event); } catch {}
			}
			if (event?.type !== "message_end" || event?.message?.role !== "assistant") return;
			if (typeof event.message.stopReason === "string") {
				stopReason = event.message.stopReason;
				if (stopReason === "length") truncated = true;
			}
			// The runtime's error termination is an assistant message with
			// stopReason "error"/"aborted" and the real reason in errorMessage;
			// keep it so the failure can name itself below.
			if (typeof event.message.errorMessage === "string" && event.message.errorMessage.trim()) {
				errorMessage = event.message.errorMessage.trim();
			}
			// The status and error type ride beside the words, so a failure whose words name nothing can still be read.
			if (typeof event.message.errorStatus === "number") errorStatus = event.message.errorStatus;
			if (typeof event.message.errorType === "string") errorType = event.message.errorType;
			const partText = textFromMessageParts(event.message.content);
			if (partText) text = [text, partText].filter(Boolean).join("\n\n");
			const messageUsage = workerUsageFromMessageUsage(event.message.usage);
			// Sum across assistant messages so multi-message turns account fully.
			if (messageUsage) {
				usage = usage
					? {
						input: (usage.input ?? 0) + (messageUsage.input ?? 0),
						output: (usage.output ?? 0) + (messageUsage.output ?? 0),
						cacheRead: (usage.cacheRead ?? 0) + (messageUsage.cacheRead ?? 0),
						cacheWrite: (usage.cacheWrite ?? 0) + (messageUsage.cacheWrite ?? 0),
						totalTokens: (usage.totalTokens ?? 0) + (messageUsage.totalTokens ?? 0),
						cost: (usage.cost ?? 0) + (messageUsage.cost ?? 0),
					}
					: messageUsage;
			}
		});
		// Aborting an idle session doesn't stop the prompt that follows: a signal aborted while the session was set up ends the run here, before any model call.
		if (input.signal?.aborted) throw new IsolatedPersistentAgentWorkerTurnError(workerLabel, "aborted", undefined);
		const onAbort = () => { void Promise.resolve(created.session.abort()).catch(() => {}); };
		input.signal?.addEventListener("abort", onAbort, { once: true });
		// The hard ceiling rides the same abort path a cancelling user takes, so
		// a stalled provider stream costs one bounded wait instead of hanging the
		// step that is waiting for it.
		const timeoutMs = typeof input.timeoutMs === "number" && input.timeoutMs > 0 ? input.timeoutMs : undefined;
		const timer = timeoutMs ? setTimeout(() => { timedOut = true; onAbort(); }, timeoutMs) : undefined;
		// The silence ceiling: every provider event, a text or thinking delta
		// included, starts it again, so a long answer that is still arriving
		// never trips it; only a stream that stopped coming does. The first
		// event may take twice as long: a large prompt is read first.
		armIdle = (ms: number) => {
			if (!idleTimeoutMs) return;
			if (idleTimer) clearTimeout(idleTimer);
			idleTimer = setTimeout(() => { if (!timedOut) { stalled = true; onAbort(); } }, ms);
		};
		armIdle(typeof input.firstIdleTimeoutMs === "number" && input.firstIdleTimeoutMs > 0 ? input.firstIdleTimeoutMs : (idleTimeoutMs ?? 0) * 2);
		try {
			await created.session.prompt(input.triggerPrompt, serverHooks().promptOptions?.());
		} finally {
			if (timer) clearTimeout(timer);
			if (idleTimer) clearTimeout(idleTimer);
			armIdle = () => {};
			input.signal?.removeEventListener("abort", onAbort);
		}
		if (timedOut) {
			const seconds = Math.round((timeoutMs ?? 0) / 1000);
			throw new IsolatedPersistentAgentWorkerTurnError(workerLabel, "aborted", `it ran past its ${seconds} second limit and was stopped`, { reason: "timed-out", usage });
		}
		if (stalled) {
			const seconds = Math.round((idleTimeoutMs ?? 0) / 1000);
			throw new IsolatedPersistentAgentWorkerTurnError(workerLabel, "aborted", `it sent nothing for ${seconds} seconds and was stopped`, { reason: "stalled", usage });
		}
	} finally {
		await endRoomSession(created.session);
	}

	const failure = isolatedPersistentAgentWorkerFailure({ workerLabel, text, stopReason, errorMessage, errorStatus, errorType, emptyTextError: input.emptyTextError });
	if (failure) {
		(failure as Error & { usage?: unknown }).usage = usage;
		throw failure;
	}
	return { text, usage, stopReason, truncated, ...(workerMaxTokens ? { modelMaxOutputTokens: workerMaxTokens } : {}) };
}
