// The two lines a call leaves around what was said in it (web-ui/src/voice/call-line.ts), for a call that was hung up in
// another room than its own: a page writes them itself into the chat it has open, and into no other. Asked once more with a
// `title`, it puts what came of the call on its line (call-title.ts).

import type { FastifyReply, FastifyRequest } from "fastify";
import { withCallLines, withCallTitle } from "../../web-ui/src/voice/call-line.js";
import { titleIn } from "./call-title.js";
import { getPersistentAgentThread, writePersistentAgentThread } from "./persistent-agent-threads.js";
import { listedRoomsFor } from "./room-routes.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";
import type { ThreadItem } from "./thread-items-by-id.js";

/** Nobody talks for longer than a day. */
const LONGEST = 86_400;

app.post("/api/persistent-agents/:id/threads/:threadId/call-ended", async (req: FastifyRequest, reply: FastifyReply) => {
	const { id = "", threadId = "" } = req.params as { id?: string; threadId?: string };
	if (isSharedServer() || !(await listedRoomsFor(req)).some((room) => room.id === id)) return reply.code(404).send({ error: "This room isn't there any more." });
	const { since, seconds, unheard, title } = (req.body ?? {}) as { since?: unknown; seconds?: unknown; unheard?: unknown; title?: unknown };
	if (!Number.isSafeInteger(since) || (since as number) <= 0 || typeof seconds !== "number" || !(seconds >= 0 && seconds <= LONGEST)) return reply.code(400).send({ error: "There was no such call." });
	const thread = getPersistentAgentThread(id, threadId);
	if (!thread || thread.state === "closed") return reply.code(409).send({ error: "This conversation is closed." });
	type Items = Parameters<typeof withCallLines>[0];
	const before = (thread.items ?? []) as unknown as Items;
	let items = withCallLines(before, { room: id, since: since as number, seconds, ...(unheard === true ? { unheard: true } : {}) });
	const line = typeof title === "string" ? titleIn(title) : null;
	if (line) items = withCallTitle(items, since as number, line);
	if (items !== before) writePersistentAgentThread(id, threadId, { state: thread.state, origin: thread.origin, model: thread.model, items: items as unknown as ThreadItem[] }, { allowInactiveProfileModel: true });
	return { ok: true };
});
