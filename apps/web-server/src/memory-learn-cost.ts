// What learning cost a room this week: the room's usage rows of call kind
// "chat-learn" over the 7 days before now. Dollars where the calls were
// billed; on a plan the calls cost no dollars, and the figure names the plan.

import { webChatProviderLabel } from "./ai-models.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { forEachUsageLine, usageRowOf } from "./usage-log.js";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The room's usage rows of call kind "chat-learn" over the 7 days before `now`: dollars where billed, and whether any of it was on a plan. No lock. Throws when the usage log can't be read. */
export function learningCostThisWeek(agentId: string, now: Date = new Date()): { dollars: number; onPlan: boolean; planName?: string } {
	const room = createPersistentAgentInstance(agentId).agentId;
	const since = now.getTime() - WEEK_MS;
	let dollars = 0;
	let planProvider: string | undefined;
	// Only a learn's own rows are taken apart: after years they are a few among a hundred thousand.
	forEachUsageLine((line) => {
		const row = line.includes('"chat-learn"') ? usageRowOf(line) : undefined;
		if (!row || row.agent !== room || row.callKind !== "chat-learn" || row.ts < since || row.ts > now.getTime()) return;
		if (row.authType === "oauth") planProvider ??= row.provider;
		else dollars += Number.isFinite(row.cost) ? row.cost : 0;
	});
	const planName = planProvider ? webChatProviderLabel(planProvider) : undefined;
	return { dollars, onPlan: planProvider !== undefined, ...(planName ? { planName } : {}) };
}
