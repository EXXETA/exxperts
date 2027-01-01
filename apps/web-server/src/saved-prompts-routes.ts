/** The saved prompts, read and changed from the message box (saved-prompts.ts). A shared server has none: its app data is everybody's. */
import type { FastifyReply } from "fastify";
import { deletePrompt, readSavedPrompts, type SavedPrompt, savePrompt } from "./saved-prompts.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

function answered(reply: FastifyReply, failure: string, work: () => SavedPrompt[]): unknown {
	try {
		return { prompts: work() };
	} catch (error) {
		const code = (error as { statusCode?: number }).statusCode;
		if (code) return reply.code(code).send({ error: (error as Error).message });
		// The disk's own words name a path.
		app.log.error({ err: error }, "the saved prompts could not be read or written");
		return reply.code(500).send({ error: failure });
	}
}

if (!isSharedServer()) {
	app.get("/api/saved-prompts", async (_req, reply) => answered(reply, "Your saved prompts couldn't be read.", readSavedPrompts));
	app.post("/api/saved-prompts", async (req, reply) => answered(reply, "The prompt wasn't saved. Try again.", () => savePrompt((req.body ?? {}) as Record<string, unknown>)));
	app.delete("/api/saved-prompts/:id", async (req, reply) => answered(reply, "The prompt wasn't deleted. Try again.", () => deletePrompt((req.params as { id: string }).id)));
}
