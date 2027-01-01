// The monthly limit inside an answer. An answer of many steps asks the AI again after each one, and one that opens
// twenty pages can cost dollars, so the limit is asked before every call, not only before the first. The step under
// way finishes; the next call isn't made, and the answer ends there with what it did so far kept.

import { type Api, type AssistantMessage, createAssistantMessageEventStream, type Model } from "@exxeta/exxperts-ai";
import type { AgentSession } from "@exxeta/exxperts-runtime";
import { spendingStop } from "./spending-limit.js";
import { SPENDING_LIMIT_CODE, spendingStopSentence } from "./spending-limit-words.js";

/** An answer that failed before it was asked for: nothing was sent, so nothing is paid. */
export function notAsked(model: Model<Api>, words: string, code: string) {
	const error: AssistantMessage = {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "error",
		errorMessage: words,
		errorType: code,
		timestamp: Date.now(),
	};
	const answer = createAssistantMessageEventStream();
	answer.push({ type: "error", reason: "error", error });
	return answer;
}

/** Every call this session makes from here on asks the room's limits first. Each call must be in the usage log before the next one is asked for. */
export function holdStepsToSpendingLimit(session: AgentSession, roomId: string): void {
	const { agent } = session;
	const ask = agent.streamFn;
	agent.streamFn = async (model, context, options) => {
		const stop = await spendingStop(roomId, model.provider);
		return stop ? notAsked(model, spendingStopSentence(stop), SPENDING_LIMIT_CODE) : ask(model, context, options);
	};
}
