// How the room's learning stands, for the Memory tab: whether there is something to note now, or a learn had failed; and
// her press that has it learn now.

import type { FastifyReply, FastifyRequest } from "fastify";

import { learnNowState, learnOnceAnswered, learnsOnceAnswered, learnStands, onlyQuestionsNew, requestLearn } from "./memory-learn.js";
import { learnModelOf } from "./memory-learn-model.js";
import { pauseLearnAt } from "./memory-pause.js";
import { getPersistentAgentActiveTurnState, getPersistentAgentRuntimeState } from "./persistent-agent-store.js";
import type { LearnStatus } from "./memory-learn-status-answer.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "./room-status.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

const answered = (agentId: string, conversationId: string) => getPersistentAgentActiveTurnState(agentId, conversationId).state === "idle";

/** No lock. */
export function learnStatus(agentId: string): LearnStatus {
	const conversationId = getPersistentAgentRuntimeState(agentId).activeThreadId;
	if (!conversationId) return { state: "none" };
	// No AI to take notes, as while it is signed out: the tab says that beside the Memory switch, with the way on, and a
	// second line here promised a try that can't come.
	if (!learnModelOf(agentId, conversationId).lock) return { state: "none" };
	const stands = learnStands(agentId, conversationId);
	if (stands) return { state: stands };
	if (learnsOnceAnswered(agentId, conversationId) && !answered(agentId, conversationId)) return { state: "now" };
	// After plain questions there is next to nothing to note, so the tab doesn't offer it: it still comes.
	return { state: pauseLearnAt(agentId, conversationId) === null || onlyQuestionsNew(agentId, conversationId) ? "none" : "soon" };
}

type RoomRequest = FastifyRequest<{ Params: { id: string } }>;

async function answeredFor(req: RoomRequest, reply: FastifyReply, answer: (id: string) => unknown): Promise<unknown> {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	try {
		return answer(getUsablePersistentAgentStatusForNormalUse(req.params.id.trim()).id);
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
}

app.get<{ Params: { id: string } }>("/api/persistent-agents/:id/memory/learning", (req, reply) => answeredFor(req, reply, learnStatus));

app.post<{ Params: { id: string } }>("/api/persistent-agents/:id/memory/learning", (req, reply) =>
	answeredFor(req, reply, (id) => {
		const conversationId = getPersistentAgentRuntimeState(id).activeThreadId;
		if (!conversationId || !learnModelOf(id, conversationId).lock) return learnStatus(id);
		// An answer that runs is learned from once it is whole.
		if (!answered(id, conversationId)) learnOnceAnswered(id, conversationId);
		// One that works already may have begun before the newest messages: asked again, those are learned right after it.
		else if (learnStands(id, conversationId) !== null || learnNowState(id, conversationId) === "ready") requestLearn(id, conversationId, "now");
		return learnStatus(id);
	}),
);
