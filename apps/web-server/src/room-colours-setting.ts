/**
 * Which colour stands inside a room, where its door's own is not wanted: one choice for the whole app, so that every
 * window and the phone show it alike. It is a look only: what a room is told, and what it may do, never read it.
 */
import fs from "node:fs";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";
import { ROOM_COLOURS, type RoomColours } from "./room-colours-choice.js";

const FILE = () => productAppStatePath("room-colours.json");
const chosenIn = (value: unknown): RoomColours | undefined => ROOM_COLOURS.find((each) => each === (value as { colours?: unknown } | null)?.colours);

/** The door's own colour, where nothing was chosen or the file can't be read. */
function readRoomColours(): RoomColours {
	try {
		return chosenIn(JSON.parse(fs.readFileSync(FILE(), "utf8"))) ?? "room";
	} catch {
		return "room";
	}
}

// Several people share a server, and each has their own taste: there every browser keeps its own choice.
app.get("/api/settings/room-colours", async (_req, reply) => (isSharedServer() ? reply.code(404).send({ error: "not found" }) : { colours: readRoomColours() }));

app.put("/api/settings/room-colours", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "not found" });
	const colours = chosenIn(req.body);
	if (!colours) return reply.code(400).send({ error: `Choose one of ${ROOM_COLOURS.join(", ")}.` });
	try {
		ensureProductAppStateRoot();
		writeFileAtomic(FILE(), `${JSON.stringify({ colours })}\n`, { mode: 0o600 });
	} catch (error) {
		req.log.warn({ err: (error as Error).message }, "the colour in rooms could not be saved");
		return reply.code(500).send({ error: "That could not be saved. Try again." });
	}
	return { colours };
});
