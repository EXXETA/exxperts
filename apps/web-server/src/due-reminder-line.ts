// A reminder that comes due says itself: the app has its words already, and an AI asked with them took "Remind me to
// stretch" for a new wish: "What time should it come?", or "It is already set". So a plain one asks no AI, which also costs nothing and holds
// without a connection. One that has the room look something up goes to its AI, told that it is due.

import { type Api, type AssistantMessage, createAssistantMessageEventStream, type Model } from "@exxeta/exxperts-ai";
import type { AgentSession } from "@exxeta/exxperts-runtime";

/** What the AI reads before the words of a reminder it has to do something for. */
export const REMINDER_IS_DUE = "This reminder was set earlier and is due now. Say it in one short line, with what it has you look up, if anything. Ask nothing: no time, no day.";

function said(model: Model<Api>, line: string) {
	const message: AssistantMessage = {
		role: "assistant",
		content: [{ type: "text", text: line }],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "stop",
		timestamp: Date.now(),
	};
	const answer = createAssistantMessageEventStream();
	answer.push({ type: "done", reason: "stop", message });
	return answer;
}

/** The session's answer is this line, and no AI is asked. Put on after everything else that wraps its calls. */
export function saysLine(session: AgentSession, line: string): void {
	session.agent.streamFn = async (model) => said(model, line);
}
