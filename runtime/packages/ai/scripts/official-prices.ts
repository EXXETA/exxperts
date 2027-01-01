// Prices read on the providers' own price pages, where the catalogue's sources lack them or are behind. Laid over the
// catalogue last, whatever a refresh brought, so an announced price change or a long-prompt price can't be lost by one.
//
// When a provider changes a price: read its page, change the entry and PRICES_READ, then run
// `npm run generate-models -- --prices-only`, which needs no network and changes nothing but prices.

import type { Api, LongPromptPrice, Model, TokenPrices } from "../src/types.js";

type Cost = Model<Api>["cost"];

/** The day the pages below were last read. */
export const PRICES_READ = "2026-12-23";

const price = (input: number, output: number, cacheRead: number, cacheWrite = 0): TokenPrices => ({ input, output, cacheRead, cacheWrite });

/** Over this many tokens, every price times `prompt`, and output times `output`. */
const over = (tokens: number, prompt: number, output: number) => (base: TokenPrices): LongPromptPrice => ({
	over: tokens,
	input: rounded(base.input * prompt),
	output: rounded(base.output * output),
	cacheRead: rounded(base.cacheRead * prompt),
	cacheWrite: rounded(base.cacheWrite * prompt),
});

// 0.02 * 2 and the like, without a float's tail in the catalogue.
const rounded = (value: number): number => Number(value.toPrecision(12));

interface OfficialPrice {
	provider: string;
	models: string[];
	/** Today's prices, where the catalogue's sources have others. */
	price?: TokenPrices;
	longPrompt?: (base: TokenPrices) => LongPromptPrice;
	from?: Cost["from"];
	weekdayPeak?: Cost["weekdayPeak"];
}

const OFFICIAL_PRICES: OfficialPrice[] = [
	// platform.claude.com/docs/en/about-claude/pricing, "Long context pricing": a Haiku 5.5 request whose prompt, cache
	// reads and writes included, is over 100,000 tokens pays five times every price, on the whole request.
	{ provider: "anthropic", models: ["claude-haiku-5-5"], longPrompt: over(100_000, 5, 5) },

	// developers.openai.com/api/docs/pricing, "Long context: >272K input tokens", cached ones included: twice the
	// prompt's prices and one and a half times the output's, on the whole request. The models that page no longer lists
	// are from models.dev, which has them the same way. The rows whose window ends at 272K never get there.
	{
		provider: "openai",
		models: [
			"gpt-5.4-pro", "gpt-5.5-pro", "gpt-5.6", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna",
			"gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.3-astra",
			"gpt-6-astra-healthcare", "gpt-6.1-sol-healthcare", "gpt-6.2-astra-healthcare", "gpt-6.2-sol-healthcare", "gpt-daybreak-blue-latest",
		],
		longPrompt: over(272_000, 2, 1.5),
	},
	// GitHub's own page has the same for these on Copilot (docs.github.com, copilot-billing/models-and-pricing).
	{ provider: "github-copilot", models: ["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6.2-sol"], longPrompt: over(272_000, 2, 1.5) },

	// aistudio.google.com/docs/pricing: half price through 31 December 2026. Gemini 2.5 Pro and 3.5 Flash are answered
	// by, and billed as, these models. The page names no time zone, so the day starts in UTC.
	{
		provider: "google",
		models: ["gemini-2.5-pro", "gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.7-flash", "gemini-3.8-flash", "gemini-flash-latest"],
		price: price(0.75, 3.75, 0.075),
		from: [{ at: "2027-01-01T00:00:00Z", ...price(1.5, 7.5, 0.15) }],
	},
	// The same page, Gemini 3.1 Pro: "prompts > 200k".
	{
		provider: "google",
		models: ["gemini-3.1-pro-preview", "gemini-3.1-pro-preview-customtools", "gemini-pro-latest", "deep-research-preview-04-2026", "deep-research-max-preview-04-2026"],
		longPrompt: over(200_000, 2, 1.5),
	},

	// docs.grok.com/developers/pricing: from 200,000 prompt tokens on, twice every price.
	{
		provider: "xai",
		models: ["grok-4.20-0309-non-reasoning", "grok-4.20-0309-reasoning", "grok-4.3", "grok-4.5", "grok-4.6", "grok-4.7"],
		longPrompt: over(199_999, 2, 2),
	},

	// api-docs.deepseek.com/quick_start/pricing: twice the price at 01:00 to 04:00 and 06:00 to 10:00 UTC, Monday to
	// Friday. Chinese public holidays are exempt, which isn't known here, so those days are shown too high.
	{ provider: "deepseek", models: ["deepseek-v4-flash"], price: price(0.15, 0.6, 0.003), weekdayPeak: { times: 2, hours: [[1, 4], [6, 10]] } },
	{ provider: "deepseek", models: ["deepseek-v4-pro"], price: price(0.66, 1.98, 0.022), weekdayPeak: { times: 2, hours: [[1, 4], [6, 10]] } },

	// docs.mistral.ai/inference/pricing
	{ provider: "mistral", models: ["zai-glm-5-4"], price: price(1.4, 4.4, 0.18) },
];

export function applyOfficialPrices(providers: Record<string, Record<string, Model<Api>>>): void {
	for (const official of OFFICIAL_PRICES) {
		for (const id of official.models) {
			const model = providers[official.provider]?.[id];
			if (!model) {
				console.log(`Official price for ${official.provider}/${id}: not in the catalogue`);
				continue;
			}
			const { input, output, cacheRead, cacheWrite } = official.price ?? model.cost;
			const base = { input, output, cacheRead, cacheWrite };
			model.cost = {
				...base,
				...(official.longPrompt ? { longPrompt: official.longPrompt(base) } : {}),
				...(official.from ? { from: official.from } : {}),
				...(official.weekdayPeak ? { weekdayPeak: official.weekdayPeak } : {}),
			};
		}
	}
}
