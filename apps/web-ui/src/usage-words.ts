// The words a usage line uses for the provider's prompt cache. Input read back
// from it is "reused", input written to it is "stored for reuse"; both are
// input, so the line's input count includes them.

/** All the input a turn sent: fresh, read from the cache and written to it. */
import { listOf, plural, t } from "./words";
export function allInput(usage: { input: number; cacheRead: number; cacheWrite?: number }): number {
	return usage.input + usage.cacheRead + (usage.cacheWrite || 0);
}

/** "9.4k reused", "9.4k stored for reuse" or "9.0k reused, 455 stored"; null without a cache. */
export function cacheWords(usage: { cacheRead: number; cacheWrite?: number }, count: (tokens: number) => string): string | null {
	const read = usage.cacheRead;
	const write = usage.cacheWrite || 0;
	if (read > 0 && write > 0) return t("{read} reused, {stored} stored", { read: count(read), stored: count(write) });
	if (read > 0) return t("{read} reused", { read: count(read) });
	if (write > 0) return t("{stored} stored for reuse", { stored: count(write) });
	return null;
}

// Money on this computer's Usage page: only accounts paid per use cost anything.

export const money = (cost: number): string => (cost > 0 && cost < 0.01 ? "Under $0.01" : `$${cost.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

export interface Money { cost: number; /** All of it is the provider's own figure. */ told: boolean; /** Part of it, or all, has no known price. */ unpriced: boolean; /** What is counted at a guessed price in it: the model, and whose price it was given. */ guessed?: readonly Guessed[] }
export interface Guessed { name: string; like: string }

/** Why a sum says "Up to". */
export function guessedLine(guessed: readonly Guessed[]): string {
	const names = [...new Set(guessed.map((one) => one.name))], shown = names.length > 2 ? plural(names.length - 2, "{names} and {n} more|{names} and {n} more", { names: names.slice(0, 2).join(", ") }) : listOf(names);
	return names.length === 1
		? `This version doesn't know the price of ${shown} yet, so it's counted like the dearest ${guessed[0]!.like}.`
		: `This version doesn't know the prices of ${shown} yet, so each is counted like the dearest of its family.`;
}

/** What a provider said stands to the cent. What is worked out from list prices is said no closer than it is known. */
export function sumWords({ cost, told, unpriced, guessed }: Money): string {
	const guess = !!guessed?.length, exact = told && !guess;
	if (cost === 0 || (unpriced && cost < 0.01)) return unpriced ? "Price not known" : "$0";
	const near = guess && !unpriced ? (value: number) => Math.ceil(value - 1e-6) : Math.round;
	const amount = exact || cost < 0.01 ? money(cost) : cost < 1 ? money(near(cost * 100) / 100) : cost < 10 ? `$${(near(cost * 10) / 10).toFixed(2)}` : `$${near(cost).toLocaleString("en-US")}`;
	if (guess && cost >= 0.01) return unpriced ? `About ${amount}` : `Up to ${amount}`;
	return unpriced ? `At least ${amount}` : exact || cost < 0.01 ? amount : `About ${amount}`;
}

// Usage on a shared server: turns and tokens, never money. A person sees their
// own; the organisation's admin also sees everyone's together, by day and model.

/** The sidebar's name and hover text for the usage page on a shared server. */
export const SHARED_USAGE_NAV = "Usage";
export const SHARED_USAGE_NAV_HOVER = "What you've used in your rooms: turns and tokens";
/** The page's heading and its line on a shared server. */
export const SHARED_USAGE_HEADING = "Usage";
export const SHARED_USAGE_LINE = "What you've used in your rooms.";
/** A person with no usage at all yet. */
export const SHARED_USAGE_EMPTY = "No usage yet. Send a message in one of your rooms.";
/** In place of a part whose usage the server could not give. */
export const SHARED_USAGE_UNREADABLE = "Usage can't be shown right now.";
/** Under the page: what the admin sees of everyone's usage. */
export const SHARED_USAGE_FOOTER = "Your organisation's admin sees totals for everyone together, by day and by model.";
/** A room of the person's whose name can't be shown, gone or unreadable, in place of its name. */
export const SHARED_USAGE_UNAVAILABLE_ROOM = "Room no longer available";
/** The hints on the person's own Rooms and Models cards: the organisation part has its own model choice. */
export const SHARED_USAGE_ROOMS_HINT = "Share of tokens. Select a room to scope your own usage.";
export const SHARED_USAGE_MODELS_HINT = "One entry per model. Select a model to scope your own usage.";
/** The admin's part: its title, its line, its empty state and its download's hover text. */
export const COMPANY_USAGE_TITLE = "Your organisation";
export const COMPANY_USAGE_LINE = "Everyone's usage together, by day and by model, up to yesterday.";
export const COMPANY_USAGE_EMPTY = "No usage in your organisation yet.";
export const COMPANY_USAGE_CSV_HOVER = "Download your organisation's usage by day and model as a CSV file";

// What this month will come to (../../web-server/src/spending-pace.ts).

/** A forecast says no more than it knows: half dollars below ten, whole ones above. Never less than what is spent already. */
export function roughMoney(cost: number, spent = 0): string {
	if (cost < 1) return "under $1";
	const step = cost < 10 ? 0.5 : cost < 200 ? 1 : 10;
	const near = Math.round(cost / step) * step, rough = near < spent ? Math.ceil(cost / step) * step : near;
	return `$${rough.toLocaleString("en-US", { minimumFractionDigits: rough % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/** The chat's cost since it was opened, in the message box's details. A subscription's answers are no money, and no price is no zero. */
export function chatCostWords({ cost, inPlan, turns }: { cost: number; inPlan?: boolean; turns: number }): string {
	return cost > 0 ? money(cost) : inPlan ? "In your subscription" : turns > 0 ? "Unknown" : money(0);
}
