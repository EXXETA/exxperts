// A question on the side of a chat (side-chat.ts). It answers and keeps nothing: only the cost of the answer is written
// down, as of every AI request. Not on a shared server, whose rooms have several people and rules of their own.

import { PassThrough } from "node:stream";
import { unreachedCause, unreachedWayOn } from "../../web-ui/src/turn-failure-line.js";
import { effortOnModel, getWebChatModelRegistry } from "./ai-models.js";
import { resolveAbsorbModel, runIsolatedLifecycleWorker } from "./ai-profile-models.js";
import { noteUnreached, notOfferedLine, notOnAccountLine, providerFailureLogFields, signInsClosedWords, turnFailureOf } from "./model-call-causes.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { settledRoomStatus } from "./room-status.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";
import { readSideQuestion, sideChatStart, sideEffort, sideTrigger } from "./side-chat.js";
import { SpendingLimitError } from "./spending-limit.js";

const SEND_MS = 60;
const ANSWER_MS = 3 * 60_000;
const NO_AI_LINE = "This room's AI can't be used right now. Choose another one under the message box.";

app.post("/api/persistent-agents/:id/side", async (req, reply) => {
	const refuse = (status: number, message: string) => reply.code(status).send({ ok: false, message });
	if (isSharedServer()) return refuse(404, "Asking on the side isn't offered on a shared server.");
	const body = (req.body ?? {}) as { conversationId?: unknown };
	const asked = readSideQuestion(body);
	if (!asked) return refuse(400, "Write a question first, of at most 4,000 characters.");
	let id: string, start: ReturnType<typeof sideChatStart>, model: ReturnType<ReturnType<typeof getWebChatModelRegistry>["find"]>;
	try {
		id = settledRoomStatus(String((req.params as { id?: unknown }).id ?? "").trim()).id;
		const conversation = String(body.conversationId ?? "").trim(), lock = getPersistentAgentThread(id, conversation)?.model;
		const registry = getWebChatModelRegistry();
		model = lock && registry.find(lock.provider, lock.model);
		if (lock && (!model || !registry.hasConfiguredAuth(model))) return refuse(409, NO_AI_LINE);
		start = sideChatStart(id, conversation, model?.contextWindow);
	} catch (error) {
		return refuse(400, (error as Error).message);
	}

	// The person closed the side chat or pressed Stop: nobody waits for the answer any more.
	const stop = new AbortController();
	const lines = new PassThrough();
	lines.on("error", () => {});
	reply.raw.once("close", () => stop.abort());
	const write = (line: unknown) => { if (!lines.destroyed && !stop.signal.aborted) lines.write(`${JSON.stringify(line)}\n`); };
	const effort = sideEffort(start.effort);
	let sentAt = 0;
	void runIsolatedLifecycleWorker(
		start.system,
		start.model,
		resolveAbsorbModel,
		"side chat worker",
		sideTrigger(asked, new Date()),
		"the side chat worker produced no text",
		{ agent: id, kind: "chat" },
		{
			callKind: "side-chat",
			signal: stop.signal,
			timeoutMs: ANSWER_MS,
			...(effort ? { thinkingLevel: effortOnModel(model ?? undefined, effort).level } : {}),
			onText: (soFar) => {
				if (Date.now() - sentAt < SEND_MS) return;
				sentAt = Date.now();
				write({ soFar });
			},
		},
	).then(({ text }) => write({ ok: true, answer: text.trim() }), (error: Error) => {
		if (stop.signal.aborted) return;
		app.log.warn(providerFailureLogFields(error, start.model.provider), "a side question failed");
		write({ ok: false, message: failureWords(error, start.model) });
	}).finally(() => lines.end());
	return reply.type("application/x-ndjson").send(lines);
});

function failureWords(error: Error, model: { provider: string; model: string }): string {
	if (error instanceof SpendingLimitError) return error.message;
	const known = signInsClosedWords(error) ?? (notOnAccountLine(error, model, "ask") || notOfferedLine(error, model, "ask") ? NO_AI_LINE : undefined);
	if (known) return known;
	const failure = turnFailureOf(error.message, false, model.provider);
	if (failure !== "connection" && failure !== "local-connection") return "No answer came. Try again.";
	noteUnreached(model.provider, failure);
	return `Your AI ${unreachedCause(failure)}. ${unreachedWayOn(failure)}`;
}
