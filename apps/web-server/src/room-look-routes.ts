// A room's door as its person chooses it (room-look-store.ts), and a picture of their own in its place.

import type { FastifyReply, FastifyRequest } from "fastify";
import { pictureIn, pictureName, readPicture } from "./room-look-picture.js";
import { lookFromPage, lookOfRoom, pickLook } from "./room-look-store.js";
import { listedRoomsFor } from "./room-routes.js";
import { app } from "./server-app.js";
import { roomSharingOf } from "./server-hooks.js";
import { roomControls } from "./shared-room-label.js";

const GONE = "This room isn't there any more.";

/** The room's id where this person may change how it looks. Who can't rename a room can't change its door for the others either. */
async function changeable(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
	const id = String((req.params as { id?: string }).id ?? "").trim();
	if (!(await listedRoomsFor(req)).some((room) => room.id === id)) { reply.code(404).send({ error: GONE }); return null; }
	if (!roomControls(roomSharingOf(req, id).sharing).changes) { reply.code(403).send({ error: "Only the room's owner and editors can change its door." }); return null; }
	return id;
}

// `picture`: a new picture for the door, as a PNG in a data URL, where `look` has a sign that is one.
app.post("/api/persistent-agents/:id/look", async (req, reply) => {
	const id = await changeable(req, reply);
	if (id === null) return reply;
	const body = (req.body ?? {}) as { look?: Record<string, unknown>; picture?: unknown }, wanted = { ...body.look };
	const picture = body.picture === undefined ? undefined : pictureIn(body.picture);
	if (picture === null) return reply.code(400).send({ error: "That picture can't be used. Try another one." });
	if (picture) wanted.sign = { ...(wanted.sign as object | undefined), is: "picture", at: pictureName(picture) };
	const look = lookFromPage(wanted);
	if (!look) return reply.code(400).send({ error: "That isn't a door a room can have." });
	if (!picture && look.sign.is === "picture") {
		const now = readPicture(id);
		if (!now || pictureName(now) !== look.sign.at) return reply.code(409).send({ error: "That picture is gone. Choose it again." });
	}
	try {
		pickLook(id, look, picture);
	} catch (error) {
		req.log.warn({ err: (error as Error).message }, "a room's door could not be saved");
		return reply.code(500).send({ error: "The picture couldn't be saved. The room keeps the one it has." });
	}
	return { ok: true, ...lookOfRoom(id) };
});

app.get("/api/persistent-agents/:id/look/picture", async (req, reply) => {
	const id = String((req.params as { id?: string }).id ?? "").trim();
	const bytes = (await listedRoomsFor(req)).some((room) => room.id === id) ? readPicture(id) : null;
	if (!bytes) return reply.code(404).send({ error: "This door has no picture." });
	// Only ever a PNG (room-look-picture.ts). Its address names what is in it, so a page asks for it once.
	return reply.headers({ "content-type": "image/png", "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'", "cache-control": "private, max-age=31536000, immutable" }).send(bytes);
});
