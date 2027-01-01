// The monthly spending limit's words, for the server's refusals and the page alike, so both say the same.

/** Where a limit counts: every room together, or one room. */
export type SpendingScope = "all" | "room";

/** The code of a refusal by the limit, and the reason of a scheduled run it holds back. */
export const SPENDING_LIMIT_CODE = "spending_limit";

/** Near the limit from this part of it on. */
export const SPENDING_NEAR = 0.8;

/** A limit as the person typed it: "$20", or "$12.50". */
export function limitMoney(limit: number): string {
	const cents = Math.round(limit * 100) % 100 !== 0;
	return `$${limit.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/** The day the month's count starts again: "1 January". */
export function resetDay(resets: number): string {
	return new Date(resets).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
}

type LimitReached = { readonly why: "reached"; readonly scope: SpendingScope; readonly limit: number; readonly resets: number };
/** What stops a call that costs money: a limit that is reached, or one that can't be checked. */
export type SpendingStop = LimitReached | { readonly why: "limit-unreadable" } | { readonly why: "usage-unreadable" };

const limitName = (stop: LimitReached): string => `${stop.scope === "room" ? "This room's" : "Your"} monthly limit of ${limitMoney(stop.limit)} is reached.`;

/** In place of an answer, or of what a memory screen asked for. */
export function spendingStopSentence(stop: SpendingStop): string {
	if (stop.why === "limit-unreadable") return "Your spending limit can't be read, so nothing that costs money runs. Set it again on the Usage page.";
	if (stop.why === "usage-unreadable") return "What you spent this month can't be read, so your limit can't be checked and nothing that costs money runs. To go on without a limit, remove it on the Usage page.";
	return `${limitName(stop)} Raise it on the Usage page, or wait until ${resetDay(stop.resets)}.`;
}

/** A scheduled run's line: it goes by itself once it may. */
export function spendingStopRunSentence(stop: SpendingStop): string {
	return stop.why === "reached" ? `${limitName(stop)} This runs once you raise it on the Usage page, or from ${resetDay(stop.resets)}.` : spendingStopSentence(stop);
}

/** A room's notice once most of a limit is used. */
export function spendingNearSentence({ scope, limit, cost, atLeast, upTo = false }: { scope: SpendingScope; limit: number; cost: number; atLeast: boolean; /** Part of it is counted at a guessed price. */ upTo?: boolean }): string {
	return `${scope === "room" ? "This room has" : "You have"} used ${atLeast && upTo ? "about " : atLeast ? "at least " : upTo ? "up to " : ""}${Math.floor((cost / limit) * 100)}% of ${scope === "room" ? "its" : "your"} monthly limit of ${limitMoney(limit)}.`;
}
