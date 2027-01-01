// The doors of a memory brought from another assistant (memory-import.ts): what the room has already, the save, and
// the newest one. Not on a shared server: a room there is read by others, and this is one person's own memory.

import type { FastifyReply, FastifyRequest } from "fastify";

import { tellMemoryChanged } from "./memory-changed-frame.js";
import { withRoomSaveLock } from "./memory-commit.js";
import { toldChangedByHand } from "./memory-entries-api.js";
import { checkImport, lastImport, saveImport } from "./memory-import.js";
import { keepAnswersSoFarOutOfLearningLocked } from "./memory-learn.js";
import { saveWithOpenConversationCheck } from "./persistent-agents.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "./room-status.js";
import { refusedOnceWaited } from "./room-thread-routes.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

/** The most notes at their longest, with room for their topics. */
const BODY_MOST = 4 * 1024 * 1024;

type RoomRequest = FastifyRequest<{ Params: { id: string }; Body: Record<string, unknown> | null | undefined }>;

async function answered(req: RoomRequest, reply: FastifyReply, answer: (id: string) => unknown): Promise<unknown> {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	try {
		return await answer(getUsablePersistentAgentStatusForNormalUse(req.params.id.trim()).id);
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
}

app.get<{ Params: { id: string } }>("/api/persistent-agents/:id/memory/import", (req, reply) => answered(req as RoomRequest, reply, (id) => ({ agentId: id, last: lastImport(id) })));

app.post<{ Params: { id: string } }>("/api/persistent-agents/:id/memory/import/check", { bodyLimit: BODY_MOST }, (req, reply) => answered(req as RoomRequest, reply, (id) => checkImport(id, (req.body ?? {}) as Record<string, unknown>)));

app.post<{ Params: { id: string } }>("/api/persistent-agents/:id/memory/import", { bodyLimit: BODY_MOST }, (req, reply) =>
	answered(req as RoomRequest, reply, async (id) => {
		const saved = await withRoomSaveLock(id, async () => {
			// A paired device can lose its pairing while the save waits.
			const refused = refusedOnceWaited(req, id);
			if (refused) {
				reply.code(refused.status);
				return refused.body;
			}
			return toldChangedByHand(id, await saveWithOpenConversationCheck(id, () => saveImport(id, (req.body ?? {}) as Record<string, unknown>, { beforeReplace: () => keepAnswersSoFarOutOfLearningLocked(id, []) })));
		});
		// Another window or device showing this room's notes reads them again.
		if (reply.statusCode < 400) tellMemoryChanged(id);
		return saved;
	}),
);
