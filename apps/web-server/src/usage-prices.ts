// What a usage row cost and who paid for it: shared by the Usage page (usage-api.ts) and the monthly spending
// limit (spending-limit.ts), so the two never disagree on a price.

import { type Api, type Model, unknownModelCost } from "@exxeta/exxperts-ai";
import { calculateCost } from "@exxeta/exxperts-runtime";
import type { UsageRow } from "./usage-log.js";

export type UsageSource = "billed" | "plan" | "unattributed";

/** Subscription-only OAuth channels: rows from these are plan usage even without authType. */
const OAUTH_ONLY_PROVIDERS = new Set(["openai-codex", "github-copilot"]);

/** Reverse of the curated web-chat provider labels, for rows that only carry a label. */
const PROVIDER_BY_LABEL_PREFIX: Record<string, string> = {
	"ChatGPT Plus/Pro": "openai-codex",
	"OpenAI / ChatGPT subscription": "openai-codex",
	"GitHub Copilot": "github-copilot",
	"Anthropic / Claude": "anthropic",
	"Claude API key": "anthropic-api-key",
	OpenAI: "openai",
	"OpenAI-compatible gateway": "openai-compatible",
	"Google / Gemini": "google",
	OpenRouter: "openrouter",
};

/** A model's price in USD per million tokens, the runtime's own unit, its long-prompt price and announced changes included. */
export type UsagePrice = Model<Api>["cost"];

/** What a model costs, wherever that is asked: its own price, or for a Claude model nobody has priced yet the guess that says what it was taken from (`likeDearest`). */
export function priceOnFile(provider: string, model: string, find: (provider: string, model: string) => { cost?: UsagePrice } | undefined): UsagePrice | undefined {
	return find(provider, model)?.cost ?? unknownModelCost(provider, model);
}

/** The price of a sum of requests: no one request's prompt is known, so it is taken under any long-prompt size, never above what it cost. */
export function priceOfSum({ longPrompt: _long, from, ...price }: UsagePrice): UsagePrice {
	return { ...price, ...(from ? { from: from.map(({ longPrompt: _later, ...later }) => later) } : {}) };
}

/**
 * Where a row's money came from. "turn" is the cost the ledger stored when
 * the turn ran; "today" is tokens x the price on file now, for a turn that
 * ran before its model had a price; "dearest" is tokens x the dearest price
 * of the model's family, where nobody has said its own yet; "none" is a turn
 * that moved tokens and still has no price anywhere.
 */
export type PricedAt = "turn" | "today" | "dearest" | "none";

export type PricedUsage = Pick<UsageRow, "input" | "output" | "cacheRead" | "cacheWrite" | "cacheWrite1h" | "cost" | "told" | "provider" | "model" | "modelLabel"> & { ts?: number };

function tokensOf(row: PricedUsage): number {
	return row.input + row.output + row.cacheRead + (row.cacheWrite || 0);
}

/**
 * A row's effective cost. The ledger is never rewritten: a stored cost above
 * zero is the turn's own and stays exact. A zero that moved tokens means the
 * model had no price on file when the turn ran (a gateway whose price was
 * read later, or never), so it is priced at today's rate and marked as an
 * estimate. A price block that is all zeros counts as no price at all: a
 * model declared free looks exactly like a model nobody priced, and the
 * Usage page would rather say "no price" than show a free turn it cannot vouch
 * for. A zero that moved no tokens is an empty turn, exact at zero, and so is
 * one the provider itself told. Prices change by the day, so the row's own time
 * says which of the prices on file it paid.
 */
export function priceRow(row: PricedUsage, priceOf: (row: PricedUsage) => UsagePrice | undefined): { cost: number; pricedAt: PricedAt } {
	if (row.cost > 0 || row.told || tokensOf(row) === 0) return { cost: row.cost, pricedAt: "turn" };
	const price = priceOf(row);
	if (!price || price.input + price.output + price.cacheRead + price.cacheWrite <= 0) return { cost: 0, pricedAt: "none" };
	const usage = { input: row.input, output: row.output, cacheRead: row.cacheRead, cacheWrite: row.cacheWrite || 0, cacheWrite1h: row.cacheWrite1h, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
	const { likeDearest, ...known } = price;
	return { cost: calculateCost({ cost: known }, usage, row.ts).total, pricedAt: likeDearest ? "dearest" : "today" };
}

export function providerOfRow(row: Pick<UsageRow, "provider" | "modelLabel">): string | undefined {
	if (row.provider) return row.provider;
	if (row.modelLabel) {
		const prefix = row.modelLabel.split(" — ")[0];
		return PROVIDER_BY_LABEL_PREFIX[prefix];
	}
	return undefined;
}

/**
 * Classify a row's billing reality. Rows recorded since enrichment carry
 * authType and classify exactly. Older rows classify only by what the row
 * itself proves: ChatGPT/Copilot are OAuth-only channels, so their labeled
 * rows are plan usage. Everything else stays unattributed — how a provider
 * is authenticated TODAY says nothing about how a past turn was billed, so
 * we never guess (billed dollars must never be invented or hidden).
 */
export function sourceOfRow(row: Pick<UsageRow, "authType" | "provider" | "modelLabel">): UsageSource {
	if (row.authType === "api_key") return "billed";
	if (row.authType === "oauth") return "plan";
	const provider = providerOfRow(row);
	if (provider && OAUTH_ONLY_PROVIDERS.has(provider)) return "plan";
	return "unattributed";
}
