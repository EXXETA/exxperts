// What a model call used and cost, on its way from the AI's answer to the usage log: one shape for every path that
// spends (chat, memory, jobs, scheduled tasks, other rooms), so none of them drops a part the price depends on.

import type { UsageRow } from "./usage-log.js";

export interface CallUsage {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	/** How many of cacheWrite were one-hour writes, which cost more. */
	cacheWrite1h?: number;
	totalTokens?: number;
	cost?: number;
	/** The cost is the provider's own figure, not tokens at the price on file. */
	told?: true;
	/** Cut before the provider counted it: part of the count is our estimate. */
	estimated?: true;
}

/** An answer's `usage`, as the AI package reports it. */
export function callUsageOf(usage: any): CallUsage | undefined {
	if (!usage) return undefined;
	return {
		input: usage.input ?? 0,
		output: usage.output ?? 0,
		cacheRead: usage.cacheRead ?? 0,
		cacheWrite: usage.cacheWrite ?? 0,
		...(usage.cacheWrite1h ? { cacheWrite1h: usage.cacheWrite1h } : {}),
		totalTokens: usage.totalTokens ?? 0,
		cost: usage.cost?.total ?? 0,
		...(usage.costTold ? { told: true as const } : {}),
		...(usage.estimated ? { estimated: true as const } : {}),
	};
}

const movedNothing = (usage: CallUsage): boolean => !usage.input && !usage.output && !usage.cacheRead && !usage.cacheWrite && !usage.cost;

/** Several calls as one: told only where every one was, estimated as soon as one was. */
export function addCallUsage(a: CallUsage | undefined, b: CallUsage | undefined): CallUsage | undefined {
	if (!a || !b) return a ?? b;
	const sum = (part: "input" | "output" | "cacheRead" | "cacheWrite" | "cacheWrite1h" | "totalTokens" | "cost") => (a[part] ?? 0) + (b[part] ?? 0);
	const cacheWrite1h = sum("cacheWrite1h");
	const told = movedNothing(a) ? b.told : movedNothing(b) ? a.told : a.told && b.told;
	return {
		input: sum("input"),
		output: sum("output"),
		cacheRead: sum("cacheRead"),
		cacheWrite: sum("cacheWrite"),
		...(cacheWrite1h ? { cacheWrite1h } : {}),
		totalTokens: sum("totalTokens"),
		cost: sum("cost"),
		...(told ? { told } : {}),
		...(a.estimated || b.estimated ? { estimated: true as const } : {}),
	};
}

/** The same as a row of the usage log holds it. */
export function rowUsageOf(usage: CallUsage): Pick<UsageRow, "input" | "output" | "cacheRead" | "cacheWrite" | "cacheWrite1h" | "cost" | "told" | "estimated"> {
	return {
		input: usage.input ?? 0,
		output: usage.output ?? 0,
		cacheRead: usage.cacheRead ?? 0,
		cacheWrite: usage.cacheWrite ?? 0,
		...(usage.cacheWrite1h ? { cacheWrite1h: usage.cacheWrite1h } : {}),
		cost: usage.cost ?? 0,
		...(usage.told ? { told: true as const } : {}),
		...(usage.estimated ? { estimated: true as const } : {}),
	};
}
