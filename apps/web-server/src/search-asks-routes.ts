// "Ask before private words go into a web search", one room's switch (search-asks-setting.ts). The window "What the room
// may do" shows it, and only the computer changes it.

import type { FastifyReply, FastifyRequest } from "fastify";

import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "./room-status.js";
import { searchAsksIn, setSearchAsks } from "./search-asks-setting.js";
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
		return { asks: searchAsksIn(id) };
	} catch (error) {
		const { statusCode, message } = error as Error & { statusCode?: number };
		return reply.code(statusCode ?? 500).send({ error: message });
	}
}

app.get<{ Params: { id: string } }>("/api/persistent-agents/:id/search-asks", (req, reply) => forRoom(req, reply));

app.put<{ Params: { id: string } }>("/api/persistent-agents/:id/search-asks", (req, reply) =>
	forRoom(req, reply, (id) => {
		const asks = (req.body as { asks?: unknown } | null)?.asks;
		if (typeof asks !== "boolean") throw Object.assign(new Error("asks must be true or false"), { statusCode: 400 });
		setSearchAsks(id, asks);
	}),
);
