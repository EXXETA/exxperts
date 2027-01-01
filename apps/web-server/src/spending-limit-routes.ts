// The monthly spending limit's routes: the Usage page's card, and a room's own notice.

import { app } from "./server-app.js";
import { getWebChatModelRegistry } from "./ai-models.js";
import { listPersistentAgentIds, listPersistentAgents } from "./persistent-agent-status.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { remoteRoomExposure } from "./request-checks.js";
import { openConversation } from "./room-change-line.js";
import { createRoomModelCatalog, resolveRoomModel } from "./room-models.js";
import { shownRoomName } from "./room-name.js";
import { isSharedServer } from "./server-hooks.js";
import { LimitNotKnownError, MAX_SPENDING_LIMIT, monthSpending, paidPerUse, setSpendingLimit, spendingLevel, spendingLimits, spendingStop, useSpendingPrices, type Spent } from "./spending-limit.js";
import { spendingNearSentence, spendingStopSentence } from "./spending-limit-words.js";
import { monthPace, suggestedLimit } from "./spending-pace.js";
import { modelGroupOf } from "./usage-api.js";
import { priceOnFile } from "./usage-prices.js";

useSpendingPrices((provider, model) => {
	try {
		const registry = getWebChatModelRegistry();
		return priceOnFile(provider, model, (of, id) => registry.find(of, id));
	} catch {
		return undefined;
	}
});

/** Whether an AI paid per use is connected: a limit is wanted before the first answer that costs money. */
function payable(): boolean {
	try {
		return [...new Set(getWebChatModelRegistry().getAvailable().map((model) => model.provider))].some(paidPerUse);
	} catch {
		return false;
	}
}

const namesOf = (sources: Spent["unpriced"]) => [...new Set(sources.map((source) => modelGroupOf(source).name).filter(Boolean))];
const shownSpent = ({ cost, about, unpriced, guessed }: Spent) => ({ cost, about, unpriced: namesOf(unpriced), guessed: [...guessed].map(([source, like]) => ({ name: modelGroupOf(source).name, like })) });

app.get("/api/usage/limit", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ code: "spending_limit_off" });
	let limits: ReturnType<typeof spendingLimits>;
	const phone = !!(req as any).exxRemoteDevice;
	const rooms = listPersistentAgents("every room").filter((room) => !phone || !remoteRoomExposure.isHidden(room.id));
	try {
		limits = spendingLimits(rooms.map((room) => room.id));
	} catch {
		return { state: "limit-unreadable" };
	}
	// All rooms' total would tell a phone that a room hidden from it is used: with any hidden, the phone gets none.
	const told = !phone || remoteRoomExposure.hiddenRooms().size === 0;
	const month = await monthSpending().catch((error) => void req.log.warn({ err: error }, "the month's spending could not be read"));
	const pace = told && month ? monthPace(month.days, limits.all) : null;
	const canCost = payable();
	return {
		state: month ? "ok" : "usage-unreadable",
		resets: month?.resets ?? null,
		unknownBilling: told && month?.unknownBilling === true,
		pace,
		plan: told && month?.plan === true,
		payable: canCost,
		// Offered where paid use has a price to count, and never to a phone, which sets none.
		suggested: !phone && month && limits.all === null && (canCost || month.all.cost > 0 || pace?.state === "known") ? suggestedLimit(pace, month.all.cost) : null,
		all: { limit: limits.all, spent: told && month ? shownSpent(month.all) : null },
		rooms: rooms.map(({ id, displayName }) => ({ id, name: shownRoomName(displayName) || id, limit: limits.rooms.get(id) ?? null, spent: month ? shownSpent(month.rooms.get(id) ?? { cost: 0, about: false, unpriced: [], guessed: new Map() }) : null })),
	};
});

app.put("/api/usage/limit", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ code: "spending_limit_off" });
	const { room, limit, startOver } = (req.body ?? {}) as { room?: unknown; limit?: unknown; /** The page showed that the limits can't be read, and that this one starts all over. */ startOver?: unknown };
	if (room !== null && (typeof room !== "string" || !listPersistentAgentIds().includes(room))) return reply.code(404).send({ code: "room_not_found", error: "That room isn't there any more." });
	if (limit !== null && !(typeof limit === "number" && limit >= 0.01 && limit <= MAX_SPENDING_LIMIT)) return reply.code(400).send({ code: "bad_limit", error: "Type an amount above zero, such as 20." });
	try {
		setSpendingLimit(room, limit, startOver === true);
	} catch (error) {
		req.log.warn({ err: error }, "the spending limit could not be saved");
		if (error instanceof LimitNotKnownError) return reply.code(503).send({ code: error.code, error: "The limit wasn't saved, because its files can't be read right now. Try again." });
		return reply.code(500).send({ code: "limit_not_saved", error: "The limit could not be saved. Try again." });
	}
	return { ok: true };
});

/** The provider the room's next answer runs on: its open conversation's, else its picked model's. */
function nextProvider(roomId: string): string | undefined {
	return openConversation(roomId)?.model?.provider ?? resolveRoomModel(roomId, "conversation", createRoomModelCatalog()).effective?.provider;
}

// What a room says above its message box: nothing while its next answer is on a subscription or well under its limits.
app.get("/api/persistent-agents/:id/spending", async (req, reply) => {
	if (isSharedServer()) return reply.code(404).send({ code: "spending_limit_off" });
	try {
		const roomId = createPersistentAgentInstance(String((req.params as { id?: unknown }).id ?? "")).agentId;
		const provider = nextProvider(roomId);
		if (!paidPerUse(provider)) return { notice: null };
		// A warning read in one room isn't read in another that has a limit of its own, of the same sum.
		const noticeKey = (scope: "room" | "all", limit: number, resets: number) => `${scope === "room" ? `room ${roomId}` : scope} ${limit} ${resets}`;
		const stop = await spendingStop(roomId, provider);
		if (stop) return { notice: { level: "reached", key: stop.why === "reached" ? noticeKey(stop.scope, stop.limit, stop.resets) : stop.why, text: spendingStopSentence(stop) } };
		const limits = spendingLimits([roomId]);
		const own = limits.rooms.get(roomId);
		if (own === undefined && limits.all === null) return { notice: null };
		const month = await monthSpending();
		// All rooms' part would tell a phone that a room hidden from it is used.
		const allTold = !(req as any).exxRemoteDevice || remoteRoomExposure.hiddenRooms().size === 0;
		for (const [scope, limit, spent] of [["room", own, month.rooms.get(roomId)], ["all", allTold ? limits.all : null, month.all]] as const) {
			if (!limit || !spent || spendingLevel(spent.cost, limit) !== "near") continue;
			return { notice: { level: "near", key: noticeKey(scope, limit, month.resets), text: spendingNearSentence({ scope, limit, cost: spent.cost, atLeast: spent.unpriced.length > 0, upTo: spent.guessed.size > 0 }) } };
		}
		return { notice: null };
	} catch {
		return { notice: null };
	}
});
