import { type UsageRow, appendUsage, type UsageKind, resolveUsageAuthType, usageMovedNothing } from "./usage-log.js";
import { type CallUsage, callUsageOf, rowUsageOf } from "./call-usage.js";
import type { MemoryCallKind } from "./memory-call-cache.js";
import { classifyModelFailure, providerFailureLogFields } from "./model-call-causes.js";
import { notePlanReached } from "./plan-use.js";
import { app } from "./server-app.js";
import { getWebChatModelRegistry, webChatModelLabel, webChatProviderLabel } from "./ai-models.js";

// --- usage tracking -----------------------------------------------------
//
// Every assistant message_end event carries a `usage` object
// ({input, output, cacheRead, cacheWrite, cost}). We append one line per
// turn to ~/.exxperts/app/usage.jsonl with the agent + persona context, then
// expose aggregations on /api/usage for the dashboard.

// Row shape + append/load live in usage-log.ts so background spend paths
// (upkeep workers, HiveMind, scheduled runs) share the same ledger.

/** Ledger write with the server log attached for append failures. */
function recordUsage(row: UsageRow): void {
	appendUsage(row, (message) => app.log.error(message));
}

/** One log line per failed provider call, codes only (providerFailureLogFields); none for a cancelled one. */
function logProviderCallFailed(call: { room?: string; callKind?: string; provider: string; model?: string }, error: unknown): void {
	const fields = providerFailureLogFields(error, call.provider);
	if (fields) app.log.warn({ ...call, ...fields }, "provider call failed");
	const failure = classifyModelFailure(error, { provider: call.provider });
	if (failure.cause === "unreachable" && failure.detail === "quota") notePlanReached(call.provider);
}

/**
 * Account a background worker turn (memory upkeep, HiveMind) to the ledger.
 * The worker just completed against modelLock, so the provider was
 * necessarily authenticated — authType resolution can assume configured.
 */
function recordWorkerUsage(
	agent: string,
	kind: UsageKind,
	modelLock: { provider: string; model: string },
	usage: CallUsage | undefined,
	callKind?: MemoryCallKind,
	// A call that names no room passes who asked, and one whose room may be gone by its end who it bills to; a room's row is otherwise stamped as it is written (usage-log.ts).
	who?: { person: string; space: string },
	more?: Pick<UsageRow, "search" | "picture" | "answer">,
): void {
	if (!usage) return;
	let modelLabel: string | undefined;
	try {
		const model = getWebChatModelRegistry().find(modelLock.provider, modelLock.model);
		modelLabel = model ? webChatModelLabel(modelLock.provider, model) : `${webChatProviderLabel(modelLock.provider)} — ${modelLock.model}`;
	} catch {
		modelLabel = undefined;
	}
	recordUsage({
		ts: Date.now(),
		agent,
		persona: "business",
		model: modelLock.model,
		modelLabel,
		provider: modelLock.provider,
		authType: resolveUsageAuthType(modelLock.provider, true),
		kind,
		...rowUsageOf(usage),
		...(callKind ? { callKind } : {}),
		...(who ? { person: who.person, space: who.space } : {}),
		...more,
	});
}

/**
 * A shortening's summary call (the runtime's compaction_usage event), spent like a learn call: an upkeep row of its own
 * with the provider's numbers, on the model that made it; none where the provider reported nothing. Every session a
 * room runs, a chat's or a scheduled run's, records through here.
 */
function recordSummaryUsage(agent: string, event: { usage: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: { total?: number } }; model: { provider: string; id: string } }): void {
	const usage = callUsageOf(event.usage)!;
	if (!usageMovedNothing(usage)) recordWorkerUsage(agent, "upkeep", { provider: String(event.model.provider), model: String(event.model.id) }, usage, "summary");
}

/** A web search in a request of its own (company-search.ts), on the row of the answer, the job or the task it was for. */
function recordSearchUsage(agent: string, kind: UsageKind, modelLock: { provider: string; model: string }, usage: CallUsage, answer?: string): void {
	if (!usageMovedNothing(usage)) recordWorkerUsage(agent, kind, modelLock, usage, undefined, undefined, { search: true, ...(answer ? { answer } : {}) });
}

/** A picture in a request of its own (pictures/ask-maker.ts), on the row of the answer it was for. */
function recordPictureUsage(agent: string, kind: UsageKind, modelLock: { provider: string; model: string }, usage: CallUsage, answer?: string): void {
	if (!usageMovedNothing(usage)) recordWorkerUsage(agent, kind, modelLock, usage, undefined, undefined, { picture: true, ...(answer ? { answer } : {}) });
}

function safeConversationId(raw: string): string | null {
	const id = String(raw || "").trim();
	return /^[a-zA-Z0-9_-]{8,80}$/.test(id) ? id : null;
}

export { logProviderCallFailed, recordPictureUsage, recordSearchUsage, recordSummaryUsage, recordUsage, recordWorkerUsage, safeConversationId };
