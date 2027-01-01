import { Readable } from "node:stream";
import type { FastifyReply } from "fastify";
import { bringIn, dropIncoming, dropLeftovers, incomingNow, receiveCopy } from "./copy-bring-in.js";
import { CopyFault } from "./copy-read.js";
import { askForCopy, copyBytes, copyEnded, copyFileName, copyLeft, CopyRefusal, lastCopy, planCopy, savingNow } from "./copy-save.js";
import { type CopyNow, type CopyWhat, DOWNLOAD_ENDS } from "./copy-shapes.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

/**
 * A copy of the app's rooms to keep or to take to another computer, and bringing one in (copy-save.ts, copy-bring-in.ts).
 * At the computer only: a phone never reaches these (remote-route-policy.ts), and a server several people share has none,
 * since its rooms aren't one person's to carry off or to add to.
 */

const COPY_CONTENT_TYPE = "application/x-exxperts-copy";
const NOT_HERE = { error: "Copies aren't offered on a shared server." };

/** What a refusal says; everything else is the server's own answer to a fault of its own. */
function refused(reply: FastifyReply, error: unknown) {
	if (error instanceof CopyRefusal) return reply.code(error.status).send({ error: error.message });
	if (error instanceof CopyFault) return reply.code(422).send({ error: error.message, why: error.why });
	throw error;
}

/** What a copy would hold now, counted at most every half minute: a page asks each second while one is on its way. */
let counted: { at: number; plan: Promise<CopyWhat> } | null = null;
const COUNTED_MS = 30_000;
function countedPlan(): Promise<CopyWhat> {
	if (!counted || Date.now() - counted.at > COUNTED_MS) {
		const plan = planCopy().then(({ entries: _entries, ...rest }) => rest);
		counted = { at: Date.now(), plan };
		plan.catch(() => { counted = null; });
	}
	return counted.plan;
}

app.get("/api/copy", async (): Promise<CopyNow> => {
	if (isSharedServer()) return { offered: false };
	return { offered: true, last: lastCopy(), saving: savingNow(), incoming: incomingNow() };
});

app.get("/api/copy/what", async (_req, reply) => {
	if (isSharedServer()) return reply.code(404).send(NOT_HERE);
	try {
		return await countedPlan();
	} catch (error) {
		return refused(reply, error);
	}
});

app.post("/api/copy/save", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send(NOT_HERE);
	try {
		return await askForCopy((req.body as { told?: unknown } | null | undefined)?.told === true);
	} catch (error) {
		return refused(reply, error);
	}
});

// No HEAD beside it: one would take the copy that the download comes for.
app.get("/api/copy/save/:id", { exposeHeadRoute: false }, async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send(NOT_HERE);
	const id = String((req.params as { id: string }).id), bytes = copyBytes(id);
	if (!bytes) return reply.code(410).send({ error: "This copy was fetched already. Press Save a copy again." });
	// A download given up before its first byte never reaches the copy itself.
	reply.raw.once("close", () => copyLeft(id));
	reply.header("content-disposition", `attachment; filename="${copyFileName()}"`);
	reply.header("cache-control", "no-store");
	reply.header("x-content-type-options", "nosniff");
	return reply.type("application/octet-stream").send(Readable.from(bytes, { objectMode: false, highWaterMark: 1024 * 1024 }));
});

// Said by the desktop app once its save window is through; a browser says nothing of the kind.
app.post("/api/copy/save/:id/ended", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send(NOT_HERE);
	const how = DOWNLOAD_ENDS.find((each) => each === (req.body as { how?: unknown } | null | undefined)?.how);
	if (!how) return reply.code(400).send({ error: "Say how the download ended." });
	return { known: copyEnded(String((req.params as { id: string }).id), how) };
});

// The file goes to the disk as it comes, in a scope of its own, so no other route takes such a body.
void app.register(async (scope) => {
	scope.addContentTypeParser(COPY_CONTENT_TYPE, (_req, payload, done) => done(null, payload));
	scope.post("/api/copy/in", { bodyLimit: Number.MAX_SAFE_INTEGER }, async (req, reply) => {
		if (isSharedServer()) return reply.code(404).send(NOT_HERE);
		const size = Number(req.headers["content-length"]);
		if (!(req.body instanceof Readable)) return reply.code(415).send({ error: "Choose a file." });
		try {
			return await receiveCopy(req.body, Number.isSafeInteger(size) ? size : null);
		} catch (error) {
			// Told before all of it was read: the rest is thrown away as it comes, or the browser would only say it lost the server.
			if (!req.raw.readableEnded && !req.raw.destroyed) req.raw.resume();
			return refused(reply, error);
		}
	});
});

app.post("/api/copy/in/:id/bring", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send(NOT_HERE);
	const { rooms, shared } = (req.body ?? {}) as { rooms?: unknown; shared?: unknown };
	try {
		return bringIn(String((req.params as { id: string }).id), Array.isArray(rooms) ? rooms.filter((id): id is string => typeof id === "string") : [], shared === true);
	} catch (error) {
		return refused(reply, error);
	}
});

app.delete("/api/copy/in/:id", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send(NOT_HERE);
	return { gone: await dropIncoming(String((req.params as { id: string }).id)) };
});

// What a stop in the middle of bringing one in left behind, before anyone asks.
app.addHook("onReady", async () => {
	if (!isSharedServer()) void dropLeftovers();
});
