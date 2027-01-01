import type { FastifyReply, FastifyRequest } from "fastify";
import { ownConnectorEntries } from "../mcp-admin.js";
import { listedRoomsFor } from "../room-routes.js";
import { getUsablePersistentAgentStatusForNormalUse, persistentAgentNormalUseErrorReply } from "../room-status.js";
import { app } from "../server-app.js";
import { isSharedServer } from "../server-hooks.js";
import { readMailWait } from "./mail-wait-offer.js";
import { addMailWait, editMailWait, lastMailLook, lookForAwaitedMailSoon, type MailWait, mailWaitWorks, pauseMailWait, readMailWaits, removeMailWait, roomMailAccounts, WAITS_PER_ROOM } from "./mail-waits.js";

type Handler = (roomId: string, req: FastifyRequest, reply: FastifyReply) => unknown;
/** The room is one the person may use, and a shared server has no mail accounts. */
const forRoom = (handler: Handler) => async (req: FastifyRequest, reply: FastifyReply) => {
	try {
		if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
		return await handler(getUsablePersistentAgentStatusForNormalUse(String((req.params as { id?: unknown }).id ?? "").trim()).id, req, reply);
	} catch (error) {
		return persistentAgentNormalUseErrorReply(reply, error);
	}
};
const body = (req: FastifyRequest): Record<string, unknown> => (req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {});
const item = (req: FastifyRequest): string => String((req.params as { item?: unknown }).item ?? "");

/** As the page reads one. */
const shown = ({ id, name, instructions, from, subject, paused, createdAt, lastAt, requestId }: MailWait) => ({ id, name, instructions, from, subject, createdAt, ...(paused ? { paused } : {}), ...(lastAt ? { lastAt } : {}), ...(requestId ? { requestId } : {}) });
async function waitsOf(roomId: string, entries?: Record<string, unknown>) {
	const accounts = roomMailAccounts(roomId, entries ?? await ownConnectorEntries());
	const failed = accounts.map((account) => lastMailLook(account)?.failed).find((why) => why !== undefined);
	return { waits: readMailWaits(roomId).map((wait) => { const works = mailWaitWorks(roomId, wait); return { ...shown(wait), ...(works ? { works } : {}) }; }), /** Whether mail is on in the room at all. */ mail: accounts.length > 0, ...(failed ? { failed } : {}) };
}

app.get("/api/mail-waits", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "Not found" });
	const entries = await ownConnectorEntries();
	const rooms = await Promise.all((await listedRoomsFor(req)).map(async ({ id, displayName }) => (readMailWaits(id).length > 0 ? [{ id, name: displayName, ...await waitsOf(id, entries) }] : [])));
	return { rooms: rooms.flat() };
});
app.get("/api/persistent-agents/:id/mail-waits", forRoom((roomId) => waitsOf(roomId)));
app.post("/api/persistent-agents/:id/mail-waits", forRoom(async (roomId, req, reply) => {
	const given = body(req), ask = readMailWait(given);
	if ("problem" in ask) return reply.code(400).send({ error: ask.problem });
	const wait = addMailWait(roomId, ask, typeof given.requestId === "string" && /^[\w-]{1,100}$/.test(given.requestId) ? given.requestId : undefined, roomMailAccounts(roomId, await ownConnectorEntries()));
	if (!wait) return reply.code(409).send({ error: `A room can wait for ${WAITS_PER_ROOM} kinds of mail at most. Delete one first.` });
	lookForAwaitedMailSoon();
	return { ...await waitsOf(roomId), wait: shown(wait) };
}));
app.patch("/api/persistent-agents/:id/mail-waits/:item", forRoom(async (roomId, req, reply) => {
	const given = body(req);
	if (typeof given.paused === "boolean") {
		if (!pauseMailWait(roomId, item(req), given.paused, roomMailAccounts(roomId, await ownConnectorEntries()))) return reply.code(404).send({ error: "This was deleted meanwhile." });
	} else {
		const ask = readMailWait(given);
		if ("problem" in ask) return reply.code(400).send({ error: ask.problem });
		if (!editMailWait(roomId, item(req), ask)) return reply.code(404).send({ error: "This was deleted meanwhile." });
	}
	lookForAwaitedMailSoon();
	return waitsOf(roomId);
}));
app.delete("/api/persistent-agents/:id/mail-waits/:item", forRoom((roomId, req) => {
	removeMailWait(roomId, item(req));
	return waitsOf(roomId);
}));
