import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { calculateCost, getModels, getSupportedThinkingLevels, isServiceModel, unknownModelCost } from "../src/models.js";
import { streamSimpleAnthropic } from "../src/providers/anthropic.js";
import { streamSimpleOpenAICompletions } from "../src/providers/openai-completions.js";
import type { Api, Model, ThinkingLevel } from "../src/types.js";
import { keptServiceModels, readServiceModels, useServiceModels } from "../src/utils/service-models.js";

const KEY = "anthropic-api-key";
const yes = { supported: true };
const no = { supported: false };
const efforts = (...levels: string[]) => ({ supported: levels.length > 0, ...Object.fromEntries(["low", "medium", "high", "xhigh", "max"].map((level) => [level, { supported: levels.includes(level) }])) });
const claude = (id: string, capabilities: unknown, more = {}) => ({ type: "model", id, display_name: "Claude Opus 9", lifecycle: "active", max_input_tokens: 1_000_000, max_tokens: 128_000, capabilities, ...more });
const thinks = (types: object) => ({ supported: true, types: { adaptive: no, between_tools: no, disabled: no, enabled: no, ...types } });
const KNOWN_CLAUDE = { id: "claude-opus-5-6" };

const KNOWN_ROUTED = { id: "openai/gpt-6.2-sol" };
const routed = (id: string, more = {}) => ({
	id,
	name: "Maker: New One",
	context_length: 400_000,
	architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
	pricing: { prompt: "0.000002", completion: "0.00001", input_cache_read: "0.0000002" },
	top_provider: { max_completion_tokens: 64_000 },
	supported_parameters: ["tools", "reasoning"],
	reasoning: { mandatory: false, supported_efforts: ["high", "medium", "low", "none"] },
	...more,
});

const rows = (provider: string) => getModels(provider as never) as unknown as Model<Api>[];
function joined(provider: string, ...models: unknown[]): Model<Api>[] {
	const before = rows(provider).length;
	useServiceModels(provider, readServiceModels(provider, [provider === KEY ? KNOWN_CLAUDE : KNOWN_ROUTED, ...models], "2026-12-25"));
	return rows(provider).slice(before);
}

async function sent(model: Model<Api>, reasoning?: ThinkingLevel): Promise<any> {
	let body: any;
	const options = { reasoning, apiKey: "made-up", signal: AbortSignal.abort(), onPayload: (payload: unknown) => { body = payload; return payload; } };
	const context = { messages: [{ role: "user" as const, content: "Hello", timestamp: 1 }] };
	const stream = model.api === "anthropic-messages" ? streamSimpleAnthropic(model as Model<"anthropic-messages">, context, options) : streamSimpleOpenAICompletions(model as Model<"openai-completions">, context, options);
	for await (const event of stream) if (event.type === "error") break;
	return body;
}

afterEach(() => {
	useServiceModels(KEY, undefined);
	useServiceModels("openrouter", undefined);
});

describe("Anthropic's own list", () => {
	it("a model that always thinks is asked by effort, and never told to stop", async () => {
		const [model] = joined(KEY, claude("claude-opus-9", { image_input: yes, thinking: thinks({ adaptive: yes }), effort: efforts("low", "medium", "high") }));
		expect(getSupportedThinkingLevels(model!)).toEqual(["low", "medium", "high"]);
		for (const level of [undefined, "minimal", "low"] as const) {
			expect(await sent(model!, level)).toMatchObject({ thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } }, output_config: { effort: "low" } });
		}
		expect((await sent(model!, "max")).output_config).toEqual({ effort: "high" });
		expect(model).toMatchObject({ name: "Claude Opus 9", input: ["text", "image"], contextWindow: 1_000_000, maxTokens: 128_000 });
	});

	it("each way to stop thinking is the one Anthropic names", async () => {
		const [off, between] = joined(KEY, claude("claude-haiku-9", { thinking: thinks({ adaptive: yes, disabled: yes }), effort: efforts("low", "high", "max") }), claude("claude-sonnet-9", { thinking: thinks({ adaptive: yes, between_tools: yes }), effort: efforts("low") }));
		expect((await sent(off!)).thinking).toEqual({ type: "disabled" });
		expect(getSupportedThinkingLevels(off!)).toEqual(["off", "low", "high", "max"]);
		expect((await sent(between!)).thinking).toEqual({ type: "between_tools" });
	});

	it("a model that takes a budget gets one", async () => {
		const [model] = joined(KEY, claude("claude-opus-4-1-20250805", { thinking: thinks({ enabled: yes, disabled: yes }), effort: no }, { max_tokens: 32_000 }));
		expect((await sent(model!, "low")).thinking).toMatchObject({ type: "enabled", budget_tokens: 2048 });
	});

	it("what isn't said is left out of the request", async () => {
		const models = joined(KEY, claude("claude-new-1", null, { max_input_tokens: null, max_tokens: null }), claude("claude-new-2", { thinking: thinks({ adaptive: yes }), effort: no }), claude("claude-new-3", { thinking: no }));
		expect(models).toHaveLength(3);
		for (const model of models) {
			const body = await sent(model, "high");
			expect(body.thinking).toBeUndefined();
			expect(body.output_config).toBeUndefined();
		}
		expect(models[0]).toMatchObject({ contextWindow: 200_000, maxTokens: 32_000, input: ["text"] });
	});

	it("a known model under its dated name is no new one, nor is one that is being retired", () => {
		expect(joined(KEY, claude("claude-haiku-5-5-20261007", null), claude("claude-opus-9", null, { lifecycle: "deprecated" }))).toEqual([]);
	});

	it("only the key's list grows, never the plan's", () => {
		const plan = rows("anthropic").length;
		expect(joined(KEY, claude("claude-opus-9", null))).toHaveLength(1);
		expect(rows("anthropic")).toHaveLength(plan);
	});
});

describe("a price nobody has said", () => {
	const usage = () => ({ input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0, totalTokens: 2_000_000, cost: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, total: 4 } });

	it("is the dearest of its family in each part, long prompts included, and of all Claude where the name fits none", () => {
		const all = rows(KEY).map((model) => model.cost);
		const opus = rows(KEY).filter((model) => model.id.includes("opus")).map((model) => model.cost);
		expect(unknownModelCost(KEY, "claude-opus-9")).toMatchObject({ likeDearest: "Claude Opus", input: Math.max(...opus.map((cost) => cost.input)), output: Math.max(...opus.map((cost) => cost.output)) });
		expect(unknownModelCost(KEY, "claude-haiku-9")).toMatchObject({ likeDearest: "Claude Haiku", input: 1, output: 5 });
		expect(unknownModelCost(KEY, "claude-lyric-1")).toMatchObject({ likeDearest: "Claude model", input: Math.max(...all.map((cost) => cost.input)) });
		expect(unknownModelCost("openai", "gpt-9")).toBeUndefined();
	});

	it("is never kept as a cost", () => {
		const [model] = joined(KEY, claude("claude-opus-9", null));
		expect(model!.cost.likeDearest).toBe("Claude Opus");
		expect(calculateCost(model!, usage()).total).toBe(0);
		const { likeDearest: _guess, ...price } = model!.cost;
		expect(calculateCost({ cost: price }, usage()).total).toBeGreaterThan(20);
	});
});

describe("OpenRouter's list", () => {
	it("a new model joins behind the known ones with its price, sizes and levels", async () => {
		const [model, ...more] = joined("openrouter", routed("maker/new-one", { pricing: { ...routed("x").pricing, overrides: [{ utc_start: 100, utc_end: 1500, prompt: "9", completion: "9" }, { min_prompt_tokens: 200_000, prompt: "0.000004", completion: "0.00002" }] } }));
		expect(more).toEqual([]);
		expect(model).toMatchObject({ name: "Maker: New One", input: ["text", "image"], contextWindow: 400_000, maxTokens: 64_000, cost: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 0, longPrompt: { over: 199_999, input: 4, output: 20 } } });
		expect(getSupportedThinkingLevels(model!)).toEqual(["off", "low", "medium", "high"]);
		expect((await sent(model!)).reasoning).toEqual({ effort: "none" });
		expect((await sent(model!, "max")).reasoning).toEqual({ effort: "high" });
	});

	it("one that must think isn't told to stop, and one without a word about it is only asked for what all take", async () => {
		const [must, unsaid, top] = joined("openrouter", routed("maker/must", { reasoning: { mandatory: true, supported_efforts: null } }), routed("maker/unsaid", { reasoning: undefined }), routed("maker/top", { reasoning: { mandatory: true, supported_efforts: ["max", "xhigh"] } }));
		for (const model of [must, unsaid]) expect(getSupportedThinkingLevels(model!)).toEqual(["low", "medium", "high"]);
		expect((await sent(must!)).reasoning?.effort).not.toBe("none");
		expect(getSupportedThinkingLevels(top!)).toEqual(["xhigh", "max"]);
	});

	it("leaves out what a room can't use", () => {
		expect(joined("openrouter",
			routed("maker/no-tools", { supported_parameters: ["reasoning"] }),
			routed("maker/router", { pricing: { prompt: "-1", completion: "-1" } }),
			routed("maker/no-price", { pricing: {} }),
			routed("maker/paints", { architecture: { output_modalities: ["image"] } }),
			routed("maker/slow:batch"),
			routed("maker/over", { expiration_date: "2026-12-01" }),
			routed("maker/same", { canonical_slug: "openai/gpt-6.2-sol-20261101" }),
		)).toEqual([]);
	});
});

describe("rows as OpenRouter's own list has them (taken on 25 December 2026, without descriptions)", () => {
	const real = JSON.parse(readFileSync(new URL("./data/openrouter-models.json", import.meta.url), "utf8")) as Array<{ id: string }>;
	const read = (today: string, models: unknown[] = real) => readServiceModels("openrouter", models, today)!;

	it("a batch, one without tools and one whose last day has come are not named, though the catalogue knows them", () => {
		const names = new Set(read("2026-12-25").names);
		for (const id of ["anthropic/claude-opus-5.6", "openai/gpt-6.2-sol", "openrouter/auto", "z-ai/glm-5.2", "recursive/flint-v1.1:free"]) expect(names).toContain(id);
		for (const id of ["openai/gpt-6.2-sol:batch", "thinkingmachines/inkling-small-20260730", "ricursiveai/ripple-65b-preview", "~unbiased/pareto-latest", "google/lyria-4"]) expect(names).not.toContain(id);
		expect(names).toContain("google/gemini-3.1-flash-lite-preview");
		expect(read("2026-12-28").names).not.toContain("google/gemini-3.1-flash-lite-preview");
	});

	it("what a list leaves out is no reason to leave a known model out", () => {
		expect(read("2026-12-25", real.map(({ id }) => ({ id }))).names).toEqual(real.map(({ id }) => id).filter((id) => !id.endsWith(":batch")));
	});

	it("the last day of a model is told and kept, and a day that is none takes the kept list away", () => {
		const list = read("2026-12-25");
		expect(list.ends).toMatchObject({ "google/gemini-3.1-flash-lite-preview": "2026-12-28" });
		expect(keptServiceModels(JSON.parse(JSON.stringify(list)))).toEqual(list);
		expect(keptServiceModels({ ...list, ends: { "a/b": "<b>soon</b>" } })).toBeUndefined();
	});

	it("new ones have their sizes, prices and levels, and a dial only where it says how it thinks", () => {
		useServiceModels("openrouter", read("2026-12-25"));
		const found = new Map(rows("openrouter").map((model) => [model.id, model]));
		expect(found.get("tencent/hy4.1-flash")).toMatchObject({ contextWindow: 1_048_576, maxTokens: 65_536, input: ["text", "image"], cost: { input: 0.035, output: 0.1405, cacheRead: 0.0015, cacheWrite: 0 } });
		const levels = (id: string) => getSupportedThinkingLevels(found.get(id)!);
		expect(levels("tencent/hy4.1-flash")).toEqual(["off", "high"]);
		expect(levels("prime-intellect/intellect-4")).toEqual(["low", "high", "max"]);
		expect(levels("scaledown/toolcall-fast")).toEqual(["off"]);
		expect(found.get("scaledown/toolcall-fast")).toMatchObject({ reasoning: false, contextWindow: 100_000, maxTokens: 90_000 });
	});
});

it("a known model under its dated name has its own price", () => {
	const plain = rows(KEY).find((model) => model.id === "claude-opus-5-6")!.cost;
	expect(unknownModelCost(KEY, "claude-opus-5-6-20261201")).toEqual(plain);
	expect(unknownModelCost(KEY, "claude-opus-9-20261201")?.likeDearest).toBe("Claude Opus");
});

describe("what a list may hold", () => {
	it("an answer that names no known model is no list", () => {
		for (const answer of [undefined, {}, [], ["x"], [routed("maker/new-one")]]) expect(readServiceModels("openrouter", answer)).toBeUndefined();
		expect(readServiceModels("openai", [{ id: "gpt-9" }])).toBeUndefined();
	});

	it("a name can't carry anything but a name", () => {
		const read = readServiceModels("openrouter", [KNOWN_ROUTED, routed("!touch /tmp/x"), routed("maker/a b"), routed("maker/fine", { name: "Fine\n\u202eand\u0007 more" }), routed("maker/long", { name: "x".repeat(400) })])!;
		expect(read.models.map(({ id, name }) => [id, name])).toEqual([["maker/fine", "Fine and more"], ["maker/long", "maker/long"]]);
	});

	it("is kept whole or not at all, and leaves nothing behind", () => {
		const read = readServiceModels("openrouter", [KNOWN_ROUTED, routed("maker/new-one")])!;
		expect(keptServiceModels(JSON.parse(JSON.stringify(read)))).toEqual(read);
		for (const broken of [null, {}, { ...read, names: [] }, { ...read, models: [{ ...read.models[0], id: "a b" }] }, { ...read, models: [{ ...read.models[0], price: { input: -1 } }] }, { ...read, models: [{ ...read.models[0], thinking: { off: "anything" } }] }]) {
			expect(keptServiceModels(broken)).toBeUndefined();
		}
		const before = rows("openrouter").length;
		useServiceModels("openrouter", read);
		expect(isServiceModel("openrouter", "maker/new-one")).toBe(true);
		useServiceModels("openrouter", undefined);
		expect(rows("openrouter")).toHaveLength(before);
		expect(isServiceModel("openrouter", "maker/new-one")).toBe(false);
	});
});
