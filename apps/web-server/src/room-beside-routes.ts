import { validatePersistentAgentId } from "./persistent-agents.js";
import { remoteDeviceOf } from "./request-checks.js";
import { answeringBeside, besideShown, type RunningBeside } from "./room-live-sessions.js";
import { browserWaitsForPerson, openRoomBrowser } from "./room-browser/room-browser.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

// A window another of the person's screens took the room from has no connection left to hear on. It asks here what runs
// there, so it never looks idle over a running answer, and its Stop reaches that answer.

function runningFor(params: unknown, conversationId: unknown): { id: string; running: RunningBeside | null } {
	const id = validatePersistentAgentId(String((params as { id?: unknown }).id ?? "").trim());
	// On a shared server the other window may be another person's.
	return { id, running: isSharedServer() || typeof conversationId !== "string" ? null : answeringBeside(id, conversationId) };
}

app.get("/api/persistent-agents/:id/beside", async (req, reply) => {
	try {
		const { id, running } = runningFor(req.params, (req.query as { conversationId?: unknown }).conversationId);
		const beside = besideShown(running, !!remoteDeviceOf(req));
		return { beside, waitsInBrowser: beside && browserWaitsForPerson(id) ? openRoomBrowser(id)?.view().needs ?? "" : null };
	} catch (e) {
		return reply.code(400).send({ error: (e as Error).message });
	}
});

app.post("/api/persistent-agents/:id/beside/stop", async (req, reply) => {
	try {
		const { running } = runningFor(req.params, (req.body as { conversationId?: unknown } | null)?.conversationId);
		running?.stop();
		return { ok: true };
	} catch (e) {
		return reply.code(400).send({ error: (e as Error).message });
	}
});
