// How a new room starts (new-rooms-setting.ts), chosen on Settings, "What rooms may do". The PUT is the computer's own at
// the remote route policy: a phone sees the choice and never makes it. A shared server has none, since no room there works by itself.
import { newRoomsAsk, setNewRoomsAsk } from "./new-rooms-setting.js";
import { roomBoxAvailable } from "./room-box/box-available.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

/** `choice`: whether there is one here. Without protection every new room starts with its commands off, whatever was chosen. */
const answer = () => ({ ask: newRoomsAsk(), choice: roomBoxAvailable() });

app.get("/api/settings/new-rooms", async (_req, reply) => (isSharedServer() ? reply.code(404).send({ error: "not found" }) : answer()));

app.put("/api/settings/new-rooms", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "not found" });
	const ask = (req.body as { ask?: unknown } | null)?.ask;
	if (typeof ask !== "boolean") return reply.code(400).send({ error: "Say whether new rooms ask first: true or false." });
	try {
		setNewRoomsAsk(ask);
	} catch (error) {
		req.log.warn({ err: (error as Error).message }, "how new rooms start could not be saved");
		return reply.code(500).send({ error: "That could not be saved. Try again." });
	}
	return answer();
});
