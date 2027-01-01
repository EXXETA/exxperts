// "Make pictures" in the window "What the room may do" (picture-yes.ts): with which accounts, and whether each is asked for.

import type { FastifyReply, FastifyRequest } from "fastify";

import { getWebChatModelRegistry } from "../ai-models.js";
import { resolveRoomModel } from "../room-models.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "../room-status.js";
import { app } from "../server-app.js";
import { isSharedServer } from "../server-hooks.js";
import { type PictureMaker, pictureMakers } from "./makers.js";
import { picturesAllowedWith, setPicturesAllowed } from "./picture-yes.js";

type RoomRequest = FastifyRequest<{ Params: { id: string } }>;

/** The one a picture goes to stands first: the room's own company, where that makes any. */
async function makersNow(id: string): Promise<PictureMaker[]> {
	const makers: PictureMaker[] = [];
	for await (const maker of pictureMakers(resolveRoomModel(id, "conversation").effective?.provider ?? "", getWebChatModelRegistry())) makers.push(maker);
	return makers;
}

/** `by`: who can make one now, the one that gets it first; empty where nobody can. */
async function forRoom(req: RoomRequest, reply: FastifyReply, act: (id: string, makers: readonly PictureMaker[]) => void = () => {}): Promise<unknown> {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	let id: string;
	try {
		id = getUsablePersistentAgentStatusForNormalUse(req.params.id.trim()).id;
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
	try {
		const makers = await makersNow(id);
		act(id, makers);
		const allowed = picturesAllowedWith(id);
		return { asks: !makers.some(({ provider }) => allowed.includes(provider)), by: makers.map(({ name }) => name) };
	} catch (error) {
		const { statusCode, message } = error as Error & { statusCode?: number };
		return reply.code(statusCode ?? 500).send({ error: message });
	}
}

app.get<{ Params: { id: string } }>("/api/persistent-agents/:id/picture-asks", (req, reply) => forRoom(req, reply));

app.put<{ Params: { id: string } }>("/api/persistent-agents/:id/picture-asks", (req, reply) =>
	forRoom(req, reply, (id, makers) => {
		const asks = (req.body as { asks?: unknown } | null)?.asks;
		if (typeof asks !== "boolean") throw Object.assign(new Error("asks must be true or false"), { statusCode: 400 });
		setPicturesAllowed(id, asks ? [] : makers.map(({ provider }) => provider));
	}),
);
