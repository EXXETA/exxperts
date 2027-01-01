import { describe, expect, it } from "vitest";
import { applyOfficialPrices } from "../scripts/official-prices.js";
import { calculateCost, getModel, requestPrice, takeToldCost, toldCost } from "../src/models.js";
import { MODELS } from "../src/models.generated.js";
import type { AssistantMessage, Context, Model, Usage } from "../src/types.js";
import { countCutAnswer, countSilentAnswer } from "../src/utils/cut-answer.js";

// The expected dollars are worked out by hand from the providers' own price pages, read on 23 December 2026.

const usage = (tokens: Partial<Usage>): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, ...tokens });
const NOON = Date.parse("2026-12-23T12:00:00Z");
const million = 1_000_000;

describe("prices that change", () => {
	it("bills Gemini 3.8 Flash at half price up to the end of 2026 and in full after it", () => {
		const flash = getModel("google", "gemini-3.8-flash")!;
		const call = { input: 100_000, output: 10_000, cacheRead: 50_000 };
		expect(calculateCost(flash, usage(call), Date.parse("2026-12-31T23:59:59Z")).total).toBeCloseTo((100_000 * 0.75 + 10_000 * 3.75 + 50_000 * 0.075) / million, 12);
		expect(calculateCost(flash, usage(call), Date.parse("2027-01-01T00:00:00Z")).total).toBeCloseTo((100_000 * 1.5 + 10_000 * 7.5 + 50_000 * 0.15) / million, 12);
	});

	it("doubles DeepSeek at its busy hours, on weekdays only", () => {
		const { cost } = getModel("deepseek", "deepseek-v4-pro")!;
		const at = (time: string) => requestPrice(cost, 1000, Date.parse(time)).output;
		expect(at("2026-12-23T00:59:59Z")).toBe(1.98);
		expect(at("2026-12-23T01:00:00Z")).toBe(3.96);
		expect(at("2026-12-23T04:00:00Z")).toBe(1.98);
		expect(at("2026-12-23T09:59:00Z")).toBe(3.96);
		expect(at("2026-12-26T09:00:00Z")).toBe(1.98);
	});
});

describe("prices of long prompts", () => {
	it.each([
		["openai", "gpt-6-luna", 272_000, 0.1, 0.2, 0.5, 0.75],
		["openai", "gpt-6.1-terra", 272_000, 1, 2, 5, 7.5],
		["google", "gemini-3.1-pro-preview", 200_000, 2, 4, 12, 18],
		["xai", "grok-4.7", 199_999, 2, 4, 6, 12],
	] as const)("%s %s: other prices over %i tokens", (provider, id, last, input, longInput, output, longOutput) => {
		const { cost } = getModel(provider, id as never) as Model<any>;
		expect(requestPrice(cost, last, NOON)).toMatchObject({ input, output });
		expect(requestPrice(cost, last + 1, NOON)).toMatchObject({ input: longInput, output: longOutput });
	});
});

describe("the committed catalogue", () => {
	it("holds every price of official-prices.ts", () => {
		const corrected = structuredClone(MODELS) as any;
		applyOfficialPrices(corrected);
		expect(corrected).toEqual(MODELS);
	});
});

describe("a cost the provider tells", () => {
	const gateway = "https://gateway.example/v1";
	it("is taken from a gateway only above nothing, for it answers 0 where it has no price", () => {
		expect(toldCost(gateway, { cost: 0.0123 })).toBe(0.0123);
		for (const reported of [{ cost: 0 }, { cost: "0.1" }, { cost: -1 }, { cost: Number.NaN }, { cost: null }, {}, undefined]) expect(toldCost(gateway, reported)).toBeUndefined();
	});

	it("is taken from OpenRouter even at nothing, and with the provider's part where the person's own key paid", () => {
		const openRouter = "https://openrouter.ai/api/v1";
		expect(toldCost(openRouter, { cost: 0 })).toBe(0);
		expect(toldCost(openRouter, { cost: 0.001, is_byok: true, cost_details: { upstream_inference_cost: 0.02 } })).toBeCloseTo(0.021, 12);
		expect(toldCost(openRouter, { cost: 0.001, is_byok: true })).toBeUndefined();
		expect(toldCost("https://openrouter.ai.example/v1", { cost: 0 })).toBeUndefined();
	});

	it("is taken from xAI in ticks", () => {
		expect(toldCost("https://api.x.ai/v1", { cost_in_usd_ticks: 37_756_000 })).toBeCloseTo(0.0037756, 12);
	});

	it("wins over tokens times the price on file, and the parts still add up", () => {
		const call = usage({ input: 1000, output: 1000 });
		calculateCost(getModel("anthropic", "claude-opus-5-5")!, call, NOON);
		takeToldCost(call, 0.012);
		expect(call.costTold).toBe(true);
		expect(call.cost.total).toBe(0.012);
		expect(call.cost.input + call.cost.output).toBeCloseTo(0.012, 12);
		expect(call.cost.output / call.cost.input).toBeCloseTo(5, 9);
	});
});

describe("an answer cut before it was counted", () => {
	const luna = getModel("openai", "gpt-6-luna")!;
	const answer = (over: Partial<AssistantMessage>): AssistantMessage => ({ role: "assistant", api: luna.api, provider: "openai", model: luna.id, content: [], usage: usage({}), stopReason: "aborted", timestamp: Date.now(), ...over });
	const asked: Context = { systemPrompt: "s".repeat(4000), messages: [{ role: "user", content: "q".repeat(400), timestamp: 1 }] };
	const written = [{ type: "text" as const, text: "a".repeat(800) }];

	it("is estimated from what was sent and what had arrived, and says so", () => {
		const cut = answer({ content: written });
		countCutAnswer(luna, asked, cut, true);
		expect(cut.usage).toMatchObject({ input: 1100, output: 200, cacheRead: 0, estimated: true });
		expect(cut.usage.cost.total).toBeCloseTo((1100 * 0.1 + 200 * 0.5) / million, 12);
	});

	it("takes the provider's count of the last finished answer for the chat up to there", () => {
		const before = answer({ content: written, stopReason: "stop", usage: usage({ input: 10, cacheRead: 9000, cacheWrite: 990, output: 300 }) });
		const chat: Context = { ...asked, messages: [...asked.messages, before, { role: "user", content: "q".repeat(400), timestamp: 2 }] };
		const cut = answer({ content: written });
		countCutAnswer(luna, chat, cut, true);
		expect(cut.usage).toMatchObject({ cacheRead: 10_000, input: 400, output: 200 });
		before.timestamp -= 10 * 60_000;
		const later = answer({ content: written });
		countCutAnswer(luna, chat, later, true);
		expect(later.usage).toMatchObject({ cacheRead: 0, input: 10_400, output: 200 });
	});

	it("counts what was sent when the person stops it before the first word, and nothing for a refusal", () => {
		const stopped = answer({});
		countCutAnswer(luna, asked, stopped, true);
		expect(stopped.usage).toMatchObject({ input: 1100, output: 0, estimated: true });
		for (const [over, accepted] of [[{ stopReason: "error" as const }, true], [{ stopReason: "error" as const }, false], [{}, false]] as const) {
			const refused = answer(over);
			countCutAnswer(luna, asked, refused, accepted);
			expect(refused.usage).toEqual(usage({}));
		}
	});

	it("leaves a count the provider finished alone, and completes one it only began", () => {
		const counted = answer({ content: written, stopReason: "error", usage: usage({ input: 50, output: 3 }) });
		countCutAnswer(luna, asked, counted, true);
		expect(counted.usage).toEqual(usage({ input: 50, output: 3 }));
		const begun = answer({ content: written, usage: usage({ input: 50, cacheRead: 7, output: 1, estimated: true }) });
		countCutAnswer(luna, asked, begun, true);
		expect(begun.usage).toMatchObject({ input: 50, cacheRead: 7, output: 200, estimated: true });
	});

	it("estimates an answer that ended well and that nobody counted, never one the provider counted or called free", () => {
		const silent = answer({ content: written, stopReason: "stop" });
		countSilentAnswer(luna, asked, silent);
		expect(silent.usage).toMatchObject({ input: 1100, output: 200, estimated: true });
		expect(silent.usage.cost.total).toBeGreaterThan(0);
		for (const told of [usage({ input: 5, output: 3 }), usage({ costTold: true }), usage({ output: 1 })]) {
			const counted = answer({ content: written, stopReason: "stop", usage: { ...told } });
			countSilentAnswer(luna, asked, counted);
			expect(counted.usage).toEqual(told);
		}
		const empty = answer({ stopReason: "stop" });
		countSilentAnswer(luna, asked, empty);
		expect(empty.usage).toEqual(usage({}));
	});
});
