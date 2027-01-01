// Made-up answers of the usage routes for usage-page-ui-smoke.ts: the same people and amounts at every run.
import type { PlanUse } from "../src/plan-use.js";
import type { UsageKind } from "../src/usage-log.js";

export const NOW = new Date("2026-12-23T21:30:00+01:00").getTime();
const HOUR = 3_600_000, DAY = 24 * HOUR;
const at = (text: string): number => new Date(`${text}+01:00`).getTime();

export interface MadeUp {
	sums: { at: string; rooms: { id: string; name: string | null }[]; sources: object[]; sums: unknown[][] } | "unreadable";
	plans: Record<string, PlanUse>;
	/** The AIs connected now; left out, all are. */
	connected?: Record<string, { paid?: "plan" | "use"; name?: string }>;
	limit: { payable?: boolean; all: number | null; rooms: Record<string, number>; suggested: number | null };
}
export interface Room { id: string; name: string | null }

const SOURCES = {
	claude: { provider: "anthropic", authType: "oauth", model: "claude-opus-5-5", modelName: "Claude Opus 5.5" },
	notes: { provider: "anthropic", authType: "oauth", model: "claude-haiku-5-5", modelName: "Claude Haiku 5.5" },
	chatgpt: { provider: "openai-codex", authType: "oauth", model: "gpt-6.2-sol", modelName: "GPT-6.2 Sol" },
	copilot: { provider: "github-copilot", authType: "oauth", model: "claude-sonnet-5.5", modelName: "Claude Sonnet 5.5" },
	key: { provider: "anthropic", authType: "api_key", model: "claude-sonnet-5-5", modelName: "Claude Sonnet 5.5" },
	gateway: { provider: "gateway-work", authType: "api_key", model: "kimi-k2.5", modelLabel: "Work gateway — Kimi K2.5", modelName: "Kimi K2.5" },
	// The same one before it was renamed, and three that were removed.
	renamed: { provider: "gateway-work", authType: "api_key", model: "kimi-k2.5", modelLabel: "Work key 1 — Kimi K2.5", modelName: "Kimi K2.5" },
	trial: { provider: "gateway-trial", authType: "api_key", model: "kimi-k2.5", modelLabel: "Trial — Kimi K2.5", modelName: "Kimi K2.5" },
	allModels: { provider: "gateway-all-models-test", authType: "api_key", model: "claude-opus-5.5", modelLabel: "All models test — Claude Opus 5.5", modelName: "Claude Opus 5.5" },
	first: { provider: "openai-compatible", authType: "api_key", model: "kimi-k2.5", modelLabel: "OpenAI-compatible gateway — Kimi K2.5", modelName: "Kimi K2.5" },
} as const;
type SourceName = keyof typeof SOURCES;

/** Some use: of which AI, by whom, how much a day, from when. `cost` is of one answer; null is a price nobody knows. */
interface Use { of: SourceName; rooms: [place: number, share: number][]; perDay: number; from: string; until?: string; kind?: UsageKind; cost?: number | null; told?: boolean; hours?: number[] }

/** The same numbers at every run: a plain generator with a fixed start. */
function dice(seed: number): () => number { let s = seed; return () => { s = (s * 1_103_515_245 + 12_345) % 2_147_483_648; return s / 2_147_483_648; }; }
const PEOPLES_HOURS = [7, 8, 8, 8, 9, 9, 9, 9, 9, 10, 10, 10, 10, 11, 11, 12, 13, 13, 14, 14, 14, 15, 15, 16, 16, 17, 18, 20, 20, 21, 21, 22];

function sumsOf(rooms: Room[], uses: Use[]): Exclude<MadeUp["sums"], "unreadable"> {
	const roll = dice(7), names = Object.keys(SOURCES) as SourceName[], sums = new Map<string, unknown[]>();
	for (const { of, rooms: shares, perDay, from, until, kind = "chat", cost, told = false, hours = PEOPLES_HOURS } of uses) for (let day = at(`${from}T00:00:00`); day < (until ? at(`${until}T00:00:00`) : NOW); day += DAY) {
		const weekday = new Date(day + 12 * HOUR).getUTCDay(), weight = kind === "scheduled" ? 1 : [0.15, 1, 1.7, 1.2, 1, 0.7, 0.1][weekday]!;
		for (let left = Math.round(perDay * weight * (0.5 + roll())); left > 0; left--) {
			const hour = day + hours[Math.floor(roll() * hours.length)]! * HOUR;
			let pick = roll();
			const place = (shares.find(([, share]) => (pick -= share) < 0) ?? shares[0]!)[0];
			if (hour > NOW) continue;
			const key = `${hour} ${place} ${of} ${kind}`, sum = sums.get(key) ?? [hour, place, names.indexOf(of), 0, 0, SOURCES[of].authType === "api_key" ? 0 : null, SOURCES[of].authType === "api_key" ? (cost === null ? "none" : "turn") : null, kind, 0, 0] as any[];
			const paid = (cost ?? 0) * (0.5 + roll());
			sum[3] += kind === "upkeep" ? 0 : 1; sum[4] += Math.round(9_000 * (0.4 + roll()));
			if (cost != null) { sum[5] += paid; if (told) sum[8] += paid; }
			sums.set(key, sum);
		}
	}
	return { at: "1", rooms, sources: Object.values(SOURCES), sums: [...sums.values()] };
}

/** A limit's readings, up in steps as days and nights go. */
function climb(startsAt: number, resetsAt: number, used: number, until = NOW): PlanUse {
	const roll = dice(11), readings: [number, number][] = [], steps: [number, number][] = [];
	let sum = 0;
	for (let hour = startsAt + 2 * HOUR; hour <= until; hour += 2 * HOUR) { const clock = new Date(hour + HOUR).getUTCHours(); if (clock >= 8 && clock < 22) steps.push([hour, sum += roll() ** 2]); }
	for (const [hour, so] of steps) readings.push([hour, (used * so) / sum]);
	return { at: until, main: { used, startsAt, resetsAt }, readings };
}
const week = { startsAt: at("2026-12-18T09:00:00"), resetsAt: at("2026-12-25T09:00:00") }, five = (used: number) => ({ used, startsAt: at("2026-12-23T18:10:00"), resetsAt: at("2026-12-23T23:10:00") });
const claude = (used: number, short: number): PlanUse => ({ ...climb(week.startsAt, week.resetsAt, used), short: five(short) });
const copilot = climb(at("2026-12-01T00:00:00"), at("2027-01-01T00:00:00"), 0.52);

const NO_LIMIT = { all: null, rooms: {}, suggested: 20 };

export type State = "removed" | "plan" | "several" | "near" | "reached" | "told" | "chatgpt" | "first" | "key-added" | "nothing" | "unreadable";
/** `rooms`: six there are; one that is gone is added. */
export function madeUp(there: Room[]): Record<State, MadeUp> {
	const rooms = [...there, { id: "gone-room", name: null }, { id: "hivemind:memory", name: null }];
	const own: Use[] = [
		{ of: "claude", rooms: [[4, 0.4], [5, 0.25], [3, 0.2], [1, 0.1], [7, 0.05]], perDay: 14, from: "2026-10-12" },
		{ of: "claude", rooms: [[1, 0.7], [3, 0.3]], perDay: 3, from: "2026-11-02", kind: "scheduled", hours: [7] },
		{ of: "notes", rooms: [[4, 0.5], [5, 0.3], [3, 0.2]], perDay: 3, from: "2026-10-12", kind: "upkeep" },
	];
	const chatgpt: Use = { of: "chatgpt", rooms: [[2, 0.55], [5, 0.25], [4, 0.12], [6, 0.08]], perDay: 5, from: "2026-11-09" };
	const key: Use = { of: "key", rooms: [[0, 0.6], [2, 0.3], [1, 0.1]], perDay: 4, from: "2026-11-16", cost: 0.11 };
	const gateway: Use = { of: "gateway", rooms: [[3, 0.7], [1, 0.3]], perDay: 3, from: "2026-11-23", cost: null };
	const several = [...own, chatgpt, { of: "copilot", rooms: [[3, 0.8], [4, 0.2]], perDay: 2, from: "2026-12-01" } as Use, key, gateway];
	return {
		plan: { sums: sumsOf(rooms, own), plans: { anthropic: claude(0.48, 0.34) }, limit: NO_LIMIT },
		several: { sums: sumsOf(rooms, several), plans: { anthropic: claude(0.48, 0.34), "openai-codex": { readings: [] }, "github-copilot": copilot }, limit: { all: 30, rooms: { [there[0]!.id]: 10 }, suggested: null } },
		removed: {
			sums: sumsOf(rooms, [...own, chatgpt, { of: "copilot", rooms: [[3, 0.8], [4, 0.2]], perDay: 2, from: "2026-12-01" }, { ...gateway, from: "2026-12-14" }, { ...gateway, of: "renamed", from: "2026-12-01", until: "2026-12-14" },
				{ ...gateway, of: "trial", from: "2026-12-02", until: "2026-12-05", cost: 0.12 }, { ...gateway, of: "allModels", from: "2026-12-07", until: "2026-12-10" }, { ...gateway, of: "first", from: "2026-12-01", until: "2026-12-04" }]),
			plans: { anthropic: claude(0.48, 0.34), "openai-codex": { readings: [] }, "github-copilot": copilot }, limit: { all: 30, rooms: {}, suggested: null },
			connected: { anthropic: { paid: "plan" }, "openai-codex": { paid: "plan" }, "github-copilot": { paid: "plan" }, "gateway-work": { paid: "use", name: "Work gateway" } },
		},
		near: { sums: sumsOf(rooms, [...own, chatgpt, { ...gateway, cost: 0.31, told: true }]), plans: { anthropic: claude(0.86, 0.38), "openai-codex": { readings: [] } }, limit: { all: 25, rooms: {}, suggested: null } },
		reached: { sums: sumsOf(rooms, [...own, { ...chatgpt, perDay: 9 }]), plans: { anthropic: claude(0.61, 1), "openai-codex": { readings: [], reachedAt: at("2026-12-23T20:42:00") } }, limit: NO_LIMIT },
		told: { sums: sumsOf(rooms, [{ ...chatgpt, perDay: 12 }]), plans: { "openai-codex": { ...climb(week.startsAt, week.resetsAt, 0.37, NOW - 3 * HOUR), short: five(0.12) } }, limit: NO_LIMIT },
		chatgpt: { sums: sumsOf(rooms, [{ ...chatgpt, perDay: 9 }]), plans: { "openai-codex": { readings: [] } }, limit: NO_LIMIT },
		first: { sums: sumsOf(rooms, [{ ...key, from: "2026-12-22" }, { ...chatgpt, from: "2026-12-22" }]), plans: { "openai-codex": { readings: [] } }, limit: NO_LIMIT },
		"key-added": { sums: { at: "1", rooms: [], sources: [], sums: [] }, plans: {}, limit: { ...NO_LIMIT, payable: true } },
		nothing: { sums: { at: "1", rooms: [], sources: [], sums: [] }, plans: {}, limit: NO_LIMIT },
		unreadable: { sums: "unreadable", plans: {}, limit: NO_LIMIT },
	};
}

/** What /api/usage/limit answers, from the same sums. */
export function limitAnswer({ sums, limit }: MadeUp, rooms: Room[]): object {
	if (sums === "unreadable") return { state: "usage-unreadable", resets: null, unknownBilling: false, pace: null, plan: false, suggested: null, all: { limit: limit.all, spent: null }, rooms: [] };
	const month = sums.sums.filter(([hour, , , , , cost]) => (hour as number) >= at("2026-12-01T00:00:00") && cost !== null) as [number, number, number, number, number, number, string, string, number][];
	const spent = (of: typeof month) => ({ cost: of.reduce((sum, one) => sum + one[5], 0), about: of.some((one) => one[5] - one[8] > 0.001), unpriced: of.some((one) => one[6] === "none") ? ["Kimi K2.5"] : [] });
	return {
		state: "ok", resets: at("2027-01-01T00:00:00"), unknownBilling: false, pace: null, plan: true, payable: limit.payable === true, suggested: limit.suggested,
		all: { limit: limit.all, spent: spent(month) },
		rooms: rooms.map(({ id, name }, place) => ({ id, name, limit: limit.rooms[id] ?? null, spent: spent(month.filter((one) => one[1] === place)) })),
	};
}
