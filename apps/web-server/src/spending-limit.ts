// A monthly limit on what paid use costs: one for all rooms together, and one for any room by itself. What was
// spent is read from the usage log's sums (usage-sums.ts) at the Usage page's own prices (usage-prices.ts), over the
// calendar month on this computer's clock.
//
// Only an account paid per use costs money. A subscription has no bill, so its use never counts and is never stopped.
// A model with no price on file is never counted as free: its use is told apart (`unpriced`), and it stops at a
// reached limit like any other paid model. A Claude model whose price nobody has said yet counts at the dearest price of
// its family (`guessed`), worked out at each look: the right one takes its place once this app knows it.
//
// Checked before every call, never during one (spending-limit-steps.ts asks between an answer's steps): the call under
// way finishes, so a month can end above its limit by what that one call cost. A limit that can't be read, or checked,
// stops what costs money: it never counts as no limit.
//
// This computer alone: a shared server shows no money, so it has no limit.

import fs from "node:fs";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { claudeIsOnPlanNow } from "./claude-on-plan.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { isSharedServer } from "./server-hooks.js";
import { SPENDING_LIMIT_CODE, SPENDING_NEAR, spendingStopSentence, type SpendingStop } from "./spending-limit-words.js";
import { resolveUsageAuthType, usageIsWritten } from "./usage-log.js";
import { priceOfSum, priceRow, providerOfRow, sourceOfRow, type PricedUsage, type UsagePrice } from "./usage-prices.js";
import { usageSums, type UsageSumSource } from "./usage-sums.js";

export const MAX_SPENDING_LIMIT = 1_000_000;
const LIMITS_FILE = productAppStatePath("spending-limit.json");
// The same limits once more, written right after the file itself: a damaged or lost file neither stops everything nor
// takes the limits with it.
const LIMITS_COPY_FILE = productAppStatePath("spending-limit-copy.json");

/** A room's limit holds for the room it was set for: a later room can get a deleted one's id, never its limit. */
type RoomLimit = { limit: number; createdAt: number | null };
interface Limits { all: number | null; rooms: Map<string, RoomLimit> }

const isLimit = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_SPENDING_LIMIT;

/** The limits as saved, from the copy where the file can't be read; none without either. Throws where they can't be known. */
function readLimits(): Limits {
	let failure: unknown;
	for (const file of [LIMITS_FILE, LIMITS_COPY_FILE]) {
		try {
			const limits = limitsIn(file);
			if (limits) return limits;
		} catch (error) {
			failure ??= error;
		}
	}
	if (failure) throw failure;
	return { all: null, rooms: new Map() };
}

/** What one file holds; null where there is none. */
function limitsIn(file: string): Limits | null {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
	const saved = JSON.parse(text) as { version?: unknown; all?: unknown; rooms?: unknown } | null;
	const rooms = Object.entries((saved?.rooms ?? {}) as Record<string, Partial<RoomLimit> | null>);
	if (saved?.version !== 1 || !(saved.all === null || isLimit(saved.all)) || !rooms.every(([, room]) => isLimit(room?.limit))) throw new Error("the spending limit's file holds no limits");
	return { all: saved.all, rooms: new Map(rooms.map(([id, room]) => [id, { limit: room!.limit!, createdAt: typeof room!.createdAt === "number" ? room!.createdAt : null }])) };
}

/** When the room was made; null for one that doesn't say, undefined where its file can't be read. */
function createdAtOf(roomId: string): number | null | undefined {
	try {
		const room = createPersistentAgentInstance(roomId).readAgentJson();
		return room ? room.createdAt ?? null : undefined;
	} catch {
		return undefined;
	}
}

function roomLimitOf(limits: Limits, roomId: string): number | null {
	const room = limits.rooms.get(roomId);
	if (!room) return null;
	// A room whose file can't be read now is still the one the limit was set for, as far as anybody knows.
	const createdAt = createdAtOf(roomId);
	return createdAt === undefined || room.createdAt === createdAt ? room.limit : null;
}

/** Saved without knowing the other limits, one would take their place; without knowing its room, it would never hold. */
export class LimitNotKnownError extends Error {
	readonly code = "limits_unreadable";
}

/**
 * Saves the limit for all rooms (`roomId` null) or for one; null takes it away. Limits that can't be read refuse it, unless the
 * page has said that this one starts all over (`startOver`).
 */
export function setSpendingLimit(roomId: string | null, limit: number | null, startOver = false): void {
	if (limit !== null && !isLimit(limit)) throw new Error("a limit is an amount above zero");
	let limits: Limits;
	try {
		limits = readLimits();
	} catch (error) {
		if (!startOver) throw new LimitNotKnownError("the limits can't be read", { cause: error });
		limits = { all: null, rooms: new Map() };
	}
	const cents = limit === null ? null : Math.max(0.01, Math.round(limit * 100) / 100);
	if (roomId === null) limits.all = cents;
	else if (cents === null) limits.rooms.delete(roomId);
	else {
		const createdAt = createdAtOf(roomId);
		if (createdAt === undefined) throw new LimitNotKnownError("the room can't be read");
		limits.rooms.set(roomId, { limit: cents, createdAt });
	}
	const text = `${JSON.stringify({ version: 1, all: limits.all, rooms: Object.fromEntries(limits.rooms) }, null, 2)}\n`;
	writeFileAtomic(LIMITS_FILE, text);
	// They hold by now. A copy with the ones before would bring those back, so without a new one there is none.
	try { writeFileAtomic(LIMITS_COPY_FILE, text); } catch { fs.rmSync(LIMITS_COPY_FILE, { force: true }); }
}

let findPrice: (provider: string, model: string) => UsagePrice | undefined = () => undefined;
/** Today's prices, for use stored with none; given once, by the routes that have the model registry. */
export function useSpendingPrices(find: typeof findPrice): void {
	findPrice = find;
}

/** Today's price of what a row or a sum used. A sum adds up requests, so its tokens are priced under any long-prompt size, as the Usage page prices them. */
export function priceOfUse(row: PricedUsage): UsagePrice | undefined {
	const provider = providerOfRow(row), price = provider && row.model ? findPrice(provider, row.model) : undefined;
	return price && priceOfSum(price);
}

/** What paid use cost, what answered at no known price, whose cost is missing from it, and what was counted at a guessed one, with whose. */
export interface Spent { cost: number; about: boolean; unpriced: UsageSumSource[]; guessed: Map<UsageSumSource, string> }
/** `days`: what paid use cost on each day of this month and the 31 days before it, by the start of the day. `plan`: a subscription answered this month. */
export interface MonthSpending { resets: number; all: Spent; rooms: Map<string, Spent>; unknownBilling: boolean; days: Map<number, number>; plan: boolean }

const nothingSpent = (): Spent => ({ cost: 0, about: false, unpriced: [], guessed: new Map() });

/** This month's paid use. Throws when the usage log can't be read. */
export async function monthSpending(now = new Date()): Promise<MonthSpending> {
	const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
	const month: MonthSpending = { resets: new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime(), all: nothingSpent(), rooms: new Map(), unknownBilling: false, days: new Map(), plan: false };
	const earlier = new Date(now.getFullYear(), now.getMonth(), -30).getTime();
	const { sums, rooms, sources } = await usageSums();
	for (const sum of sums) {
		if (sum.hour < earlier || sum.hour >= month.resets) continue;
		const source = sources[sum.source]!, paid = sourceOfRow(source);
		const today = paid === "billed" && sum.unpriced ? priceRow({ ...sum.unpriced, cost: 0, ts: sum.hour, ...source }, priceOfUse) : undefined;
		if (paid === "billed") {
			const day = new Date(sum.hour).setHours(0, 0, 0, 0);
			month.days.set(day, (month.days.get(day) ?? 0) + sum.cost + (today?.cost ?? 0));
		}
		if (sum.hour < start) continue;
		if (paid === "plan" && sum.tokens > 0) month.plan = true;
		if (paid === "unattributed" && sum.tokens > 0) month.unknownBilling = true;
		if (paid !== "billed") continue;
		const id = rooms[sum.room]!;
		let room = month.rooms.get(id);
		if (!room) month.rooms.set(id, (room = nothingSpent()));
		for (const spent of [month.all, room]) {
			spent.cost += sum.cost + (today?.cost ?? 0);
			// Worked out from a list price, not told by the provider: "about", as the page's own sum says.
			if (today?.pricedAt === "today" || sum.cost - sum.told > 0.001) spent.about = true;
			if (today?.pricedAt === "dearest") spent.guessed.set(source, priceOfUse({ ...sum.unpriced!, cost: 0, ...source })!.likeDearest!);
			if (today?.pricedAt === "none" && !spent.unpriced.includes(source)) spent.unpriced.push(source);
		}
	}
	return month;
}

export type SpendingLevel = "under" | "near" | "reached";

export function spendingLevel(cost: number, limit: number): SpendingLevel {
	// Costs add up in fractions of a cent: the last bit of one never keeps a limit from being reached.
	const part = (cost + 1e-9) / limit;
	return part >= 1 ? "reached" : part >= SPENDING_NEAR ? "near" : "under";
}

/** The limits that hold now: for all rooms, and for each of these rooms that has one. */
export function spendingLimits(roomIds: readonly string[]): { all: number | null; rooms: Map<string, number> } {
	const limits = readLimits();
	return { all: limits.all, rooms: new Map(roomIds.flatMap((id) => { const limit = roomLimitOf(limits, id); return limit === null ? [] : [[id, limit] as const]; })) };
}

/** Whether a call to this provider is billed by use, as its usage row will say. */
export function paidPerUse(provider: string | undefined): boolean {
	return !!provider && sourceOfRow({ provider, authType: resolveUsageAuthType(provider, true) }) === "billed";
}

/** What stops a new call of this room to this provider, or null when it may go. The room's own limit is named first. */
export async function spendingStop(roomId: string, provider: string | undefined): Promise<SpendingStop | null> {
	const stop = await stopFor(roomId, provider);
	return stop && (await claudeIsOnPlanNow(provider)) ? stopFor(roomId, provider) : stop;
}

async function stopFor(roomId: string, provider: string | undefined): Promise<SpendingStop | null> {
	if (isSharedServer()) return null;
	let all: number | null, room: number | null;
	try {
		const limits = readLimits();
		all = limits.all;
		room = roomLimitOf(limits, roomId);
	} catch {
		return paidPerUse(provider) ? { why: "limit-unreadable" } : null;
	}
	if ((all === null && room === null) || !paidPerUse(provider)) return null;
	// Rows that can't be written are money the log doesn't know of.
	if (!usageIsWritten()) return { why: "usage-unreadable" };
	let month: MonthSpending;
	try {
		month = await monthSpending();
	} catch {
		return { why: "usage-unreadable" };
	}
	if (room !== null && spendingLevel(month.rooms.get(roomId)?.cost ?? 0, room) === "reached") return { why: "reached", scope: "room", limit: room, resets: month.resets };
	if (all !== null && spendingLevel(month.all.cost, all) === "reached") return { why: "reached", scope: "all", limit: all, resets: month.resets };
	return null;
}

/** A call the limit stopped before it was made: nothing was paid. Read by its code (model-call-causes.ts). */
export class SpendingLimitError extends Error {
	readonly code = SPENDING_LIMIT_CODE;
	readonly statusCode = 409;
	constructor(stop: SpendingStop) {
		super(spendingStopSentence(stop));
		this.name = "SpendingLimitError";
	}
}

export async function refuseOverSpendingLimit(roomId: string, provider: string): Promise<void> {
	const stop = await spendingStop(roomId, provider);
	if (stop) throw new SpendingLimitError(stop);
}
