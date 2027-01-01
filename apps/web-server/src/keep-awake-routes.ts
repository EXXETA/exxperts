/** Whether this computer stays awake for its rooms: what it does now, for every page that shows work, and the two choices, made at the computer alone. */
import { keepAwakeNow, type KeepAwakeSettings, readKeepAwakeSettings, writeKeepAwakeSettings } from "./keep-awake.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

// A computer that runs exxperts as a service is on for good: saying so under every job tells nobody anything.
const view = () => ({ ...readKeepAwakeSettings(), now: process.env.EXXPERTS_SERVICE === "1" ? "resting" : keepAwakeNow() });

app.get("/api/keep-awake", async (_req, reply) => (isSharedServer() ? reply.code(404).send({ error: "not found" }) : view()));

app.put("/api/keep-awake", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ error: "not found" });
	const body = (req.body ?? {}) as Record<string, unknown>, change: Partial<KeepAwakeSettings> = {};
	for (const name of ["whileWorking", "onBattery"] as const) if (typeof body[name] === "boolean") change[name] = body[name];
	if (Object.keys(change).length === 0) return reply.code(400).send({ error: "Choose on or off." });
	writeKeepAwakeSettings(change);
	return view();
});
