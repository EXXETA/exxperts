// How much of the person's AI plans is used, for the Usage page, and which AIs it lists.

import fs from "node:fs";
import path from "node:path";
import { getAgentDir, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { getWebChatModelRegistry } from "./ai-models.js";
import { readOpenAiCompatibleGateways } from "./openai-compatible-gateways.js";
import { app } from "./server-app.js";
import { planUses, startReadingPlanUse } from "./plan-use.js";
import { remoteRoomExposure } from "./request-checks.js";
import { isSharedServer } from "./server-hooks.js";
import { resolveUsageAuthType } from "./usage-log.js";

startReadingPlanUse();

/** The AIs connected now, by provider: how each is paid, and a gateway's name of today. Undefined where that can't be read, and nothing is then called no longer connected. */
function connectedAis(): Record<string, { paid?: "plan" | "use"; name?: string }> | undefined {
	try {
		const saved = readOpenAiCompatibleGateways();
		if (saved.unreadable) return undefined;
		const names = new Map(saved.gateways.map(({ providerId, label }) => [providerId, label]));
		const providers = new Set([...names.keys(), ...getWebChatModelRegistry().getAvailable().map((model) => model.provider)]);
		return Object.fromEntries([...providers].map((provider) => {
			const paid = resolveUsageAuthType(provider, true), name = names.get(provider);
			return [provider, { ...(paid ? { paid: paid === "oauth" ? "plan" : "use" } : {}), ...(name ? { name } : {}) }];
		}));
	} catch {
		return undefined;
	}
}

/** The AIs no longer connected that the person took off the page's list, and when. Only the list is shorter: what they used stays in the log and in every sum. */
const hiddenFile = () => path.join(getAgentDir(), "usage-hidden.json");
function hiddenAis(): Record<string, number> {
	try {
		return Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(hiddenFile(), "utf8"))).filter((one): one is [string, number] => typeof one[1] === "number"));
	} catch {
		return {};
	}
}

app.get("/api/usage/plans", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ code: "plan_use_off" });
	// A plan's use moves with every room's, so it would tell a phone that a room hidden from it is used.
	const connected = connectedAis(), hidden = hiddenAis();
	if ((req as any).exxRemoteDevice && remoteRoomExposure.hiddenRooms().size > 0) return { plans: {}, connected, hidden };
	return { plans: planUses(), connected, hidden };
});

app.put("/api/usage/hidden", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ code: "plan_use_off" });
	const { ai, hidden } = (req.body ?? {}) as { ai?: unknown; hidden?: unknown };
	if (typeof ai !== "string" || ai === "" || ai.length > 500 || typeof hidden !== "boolean") return reply.code(400).send({ code: "bad_ai" });
	const { [ai]: _was, ...others } = hiddenAis();
	try {
		writeFileAtomic(hiddenFile(), `${JSON.stringify(hidden ? { ...others, [ai]: Date.now() } : others)}\n`);
	} catch (error) {
		req.log.warn({ err: error }, "the list of AIs on the Usage page could not be saved");
		return reply.code(500).send({ code: "not_saved" });
	}
	return { ok: true };
});
