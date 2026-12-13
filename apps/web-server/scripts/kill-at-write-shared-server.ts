// Loaded before a kill smoke's server, to make it a shared server with its hooks
// filled. Who a page's person is: the `smoke_person` cookie names them; a page
// without it is SMOKE_PERSON's where a smoke sets that, and else has no person.
// Who is removed while a message of theirs waits: a person with a file
// `removed-<person>` in the home folder. A message of theirs is taken in, and
// refused when the room asks again after its wait; the file says which, "taken in"
// and "refused".
// SMOKE_ROOM_ROLE, when a smoke sets it, is that person's role in every room
// (owner, editor or member), as a shared server's own sharing slot gives it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyRequest } from "fastify";
import { registerServerHooks } from "../src/server-hooks.js";

const personOf = (req: FastifyRequest): string | undefined => {
	for (const part of String(req.headers.cookie ?? "").split(";")) {
		const [key, ...value] = part.trim().split("=");
		if (key === "smoke_person") return decodeURIComponent(value.join("=")) || undefined;
	}
	return process.env.SMOKE_PERSON || undefined;
};

const takenIn = new WeakSet<object>();

// SMOKE_ASK_CHAT_FOLDER, when a smoke sets it, keeps Ask your rooms' chat in that folder, as a shared server's own
// slot keeps it per person; without it no chat is kept, as on a shared server without the slot.
const askChatFolder = process.env.SMOKE_ASK_CHAT_FOLDER;
const role = process.env.SMOKE_ROOM_ROLE;
if (role !== undefined && role !== "owner" && role !== "editor" && role !== "member") throw new Error(`SMOKE_ROOM_ROLE is owner, editor or member, got ${role}`);

registerServerHooks({
	roomPerson: (req) => {
		const person = personOf(req);
		return person ? { person, space: "smoke-space", name: "" } : undefined;
	},
	frameRefusal: (req, _roomId, message) => {
		const person = personOf(req);
		const removed = path.join(os.homedir(), `removed-${person}`);
		if (!person || !fs.existsSync(removed)) return false;
		const taken = takenIn.has(message as object);
		takenIn.add(message as object);
		fs.appendFileSync(removed, `${(message as { type?: unknown }).type} ${taken ? "refused" : "taken in"}\n`);
		return taken;
	},
	...(askChatFolder ? { askChatFolder: () => askChatFolder } : {}),
	...(role ? { roomSharing: () => ({ yourRole: role, ownerName: "", isNew: false, withOthers: true }) } : {}),
});
