/** A font of this computer for a document open in the panel, so it looks as its own program shows it. */
import { computerFonts } from "./computer-fonts.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

const fonts = computerFonts();

const isAway = (req: unknown) => (req as { exxRemoteDevice?: unknown }).exxRemoteDevice !== undefined;

/** Their names, for the person to choose one in a file they write in. `here`: they are the fonts of the computer in front of them. */
app.get("/api/computer-fonts", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "not found" });
	return reply.header("cache-control", "no-store").send({ families: await fonts.families(isAway(req)), here: !isAway(req) });
});

app.get("/api/computer-fonts/face", async (req, reply) => {
	// A shared server's own fonts say nothing about the computer in front of the person.
	if (isSharedServer()) return reply.code(404).send({ error: "not found" });
	const asked = (req.query ?? {}) as Record<string, unknown>, family = asked.family;
	if (typeof family !== "string" || !family.trim() || family.length > 200) return reply.code(400).send({ error: "Name a font." });
	const face = await fonts.face(family, asked.bold === "1", asked.italic === "1", isAway(req));
	// Nothing more than "none": where fonts stand, or why one stays, is no page's business. 204, as a font a computer lacks is no fault.
	if (!face) return reply.code(204).header("cache-control", "no-store").send();
	return reply.header("content-type", "application/octet-stream").header("x-content-type-options", "nosniff").header("cache-control", "private, max-age=3600").send(face);
});
