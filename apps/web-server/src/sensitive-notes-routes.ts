// "Note sensitive topics without being asked", one room's switch (sensitive-notes.ts). Room settings, Memory shows it.

import type { FastifyReply, FastifyRequest } from "fastify";

import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "./room-status.js";
import { notesSensitive, setNotesSensitive } from "./sensitive-notes.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

type RoomRequest = FastifyRequest<{ Params: { id: string } }>;
async function forRoom(req: RoomRequest, reply: FastifyReply, act: (id: string) => void = () => {}): Promise<unknown> {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	let id: string;
	try {
		id = getUsablePersistentAgentStatusForNormalUse(req.params.id.trim()).id;
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
	try {
		act(id);
		return { on: notesSensitive(id) };
	} catch (error) {
		const { statusCode, message } = error as Error & { statusCode?: number };
		return reply.code(statusCode ?? 500).send({ error: message });
	}
}

app.get<{ Params: { id: string } }>("/api/persistent-agents/:id/memory/sensitive-topics", (req, reply) => forRoom(req, reply));

app.put<{ Params: { id: string } }>("/api/persistent-agents/:id/memory/sensitive-topics", (req, reply) =>
	forRoom(req, reply, (id) => {
		const on = (req.body as { on?: unknown } | null)?.on;
		if (typeof on !== "boolean") throw Object.assign(new Error("on must be true or false"), { statusCode: 400 });
		setNotesSensitive(id, on);
	}),
);
