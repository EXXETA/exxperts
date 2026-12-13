import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { calculateCost, getModel, getModels, getProviders } from "../src/models.js";
import { streamAnthropic } from "../src/providers/anthropic.js";
import type { Context, Usage } from "../src/types.js";

// Anthropic prices a Claude Haiku 5.5 request whose prompt (input, cache reads and cache writes) is over 100,000
// tokens at higher prices, output included, for the whole request: $0.50 in, $2.50 out, $0.05 cache read, $0.625
// five-minute write and $1 one-hour write per million, against $0.10, $0.50, $0.01, $0.125 and $0.20 up to it.
// Each request is priced on its own. The expected costs below are worked out by hand from those prices.

const context: Context = { messages: [{ role: "user", content: "Hello", timestamp: Date.now() }] };

function usage(tokens: Partial<Pick<Usage, "input" | "output" | "cacheRead" | "cacheWrite" | "cacheWrite1h">>): Usage {
	return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...tokens, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
}

function sse(events: Array<Record<string, unknown>>): Response {
	const body = events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n`).join("\n");
	return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function anthropicClient(responses: Response[]): Anthropic {
	let next = 0;
	return { messages: { create: () => ({ asResponse: async () => responses[next++] }) } } as unknown as Anthropic;
}

function anthropicTurn(id: string, prompt: Record<string, unknown>, output: number, stopReason = "end_turn") {
	return [
		{
			type: "message_start",
			message: { id, type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { output_tokens: 1, ...prompt } },
		},
		{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
		{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hi." } },
		{ type: "content_block_stop", index: 0 },
		{ type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: output } },
		{ type: "message_stop" },
	];
}

const serverTool = { type: "web_search_20250305", name: "web_search", max_uses: 8 };

describe("long prompt cost", () => {
	const haiku = getModel("anthropic", "claude-haiku-5-5")!;
	const total = (tokens: Parameters<typeof usage>[0]) => calculateCost(haiku, usage(tokens)).total;

	it("prices a prompt of exactly 100,000 tokens as today", () => {
		expect(total({ input: 100_000, output: 1_000 })).toBeCloseTo((100_000 * 0.1 + 1_000 * 0.5) / 1e6, 15);
		expect(total({ input: 10, cacheRead: 60_000, cacheWrite: 39_990 })).toBeCloseTo((10 * 0.1 + 60_000 * 0.01 + 39_990 * 0.125) / 1e6, 15);
	});

	it("prices a prompt one token over at the higher prices, for the whole request", () => {
		expect(total({ input: 100_001, output: 1_000 })).toBeCloseTo((100_001 * 0.5 + 1_000 * 2.5) / 1e6, 15);
	});

	it("counts cache reads and cache writes toward the size", () => {
		expect(total({ input: 10, cacheRead: 60_000, cacheWrite: 39_991 })).toBeCloseTo((10 * 0.5 + 60_000 * 0.05 + 39_991 * 0.625) / 1e6, 15);
		expect(total({ input: 1, cacheRead: 100_000 })).toBeCloseTo((1 * 0.5 + 100_000 * 0.05) / 1e6, 15);
		expect(total({ input: 1, cacheWrite: 100_000 })).toBeCloseTo((1 * 0.5 + 100_000 * 0.625) / 1e6, 15);
	});

	it("prices a one-hour cache write over the size at the higher one-hour price", () => {
		const cost = calculateCost(haiku, usage({ input: 1, cacheWrite: 120_000, cacheWrite1h: 100_000 }));
		expect(cost.cacheWrite).toBeCloseTo((20_000 * 0.625 + 100_000 * 1) / 1e6, 15);
		expect(cost.total).toBeCloseTo((1 * 0.5 + 20_000 * 0.625 + 100_000 * 1) / 1e6, 15);
	});

	it("prices output at the higher price over the size, and output never counts toward it", () => {
		expect(total({ input: 100_001, output: 50_000 })).toBeCloseTo((100_001 * 0.5 + 50_000 * 2.5) / 1e6, 15);
		expect(total({ input: 100_000, output: 50_000 })).toBeCloseTo((100_000 * 0.1 + 50_000 * 0.5) / 1e6, 15);
	});

	it("prices the Claude API key's copy of the model the same way", () => {
		const keyed = getModel("anthropic-api-key" as "anthropic", "claude-haiku-5-5")!;
		expect(keyed.provider).toBe("anthropic-api-key");
		expect(calculateCost(keyed, usage({ input: 100_001 })).total).toBeCloseTo((100_001 * 0.5) / 1e6, 15);
	});

	it("leaves every model but Haiku 5.5 and OpenAI's long-context rows with one price", () => {
		const longPriced: string[] = [];
		for (const provider of getProviders()) {
			for (const model of getModels(provider)) {
				if (model.cost.longPrompt) longPriced.push(`${model.provider}/${model.id}`);
				// Every other model prices a request over the size at its one price, a one-hour write at twice its input price.
				else {
					const { input, output, cacheRead, cacheWrite } = model.cost;
					const over = { input: 7, output: 3_333, cacheRead: 150_001, cacheWrite: 20_000, cacheWrite1h: 5_000 };
					const flat = (7 * input + 3_333 * output + 150_001 * cacheRead + 15_000 * cacheWrite + 5_000 * 2 * input) / 1e6;
					expect(calculateCost(model, usage(over)).total).toBeCloseTo(flat, 12);
					expect(Object.keys(model.cost).sort()).toEqual(["cacheRead", "cacheWrite", "input", "output"]);
				}
			}
		}
		expect(longPriced.sort()).toEqual([
			"anthropic-api-key/claude-haiku-5-5",
			"anthropic/claude-haiku-5-5",
			"github-copilot/gpt-6.2-astra",
			"github-copilot/gpt-6.2-sol",
			"github-copilot/gpt-6.3-astra",
			"openai/gpt-6.2-astra",
			"openai/gpt-6.2-sol",
			"openai/gpt-6.3-astra",
		]);
		// The same model under another provider was not checked against that provider's own prices.
		expect(getModel("amazon-bedrock", "anthropic.claude-haiku-5-5")!.cost.longPrompt).toBeUndefined();
		expect(getModel("azure-openai-responses", "gpt-6.2-sol")!.cost.longPrompt).toBeUndefined();
	});

	it("prices a provider call over the size at the higher prices", async () => {
		const result = await streamAnthropic(haiku, context, {
			client: anthropicClient([sse(anthropicTurn("msg_1", { input_tokens: 5, cache_read_input_tokens: 100_000, cache_creation_input_tokens: 0 }, 400))]),
		} as any).result();
		expect(result.usage.cost.total).toBeCloseTo((5 * 0.5 + 100_000 * 0.05 + 400 * 2.5) / 1e6, 15);
	});

	it("prices a provider call that never pauses, under the size, at today's prices", async () => {
		const result = await streamAnthropic(haiku, context, {
			client: anthropicClient([sse(anthropicTurn("msg_1", { input_tokens: 5, cache_read_input_tokens: 90_000, cache_creation_input_tokens: 9_995, cache_creation: { ephemeral_1h_input_tokens: 9_995, ephemeral_5m_input_tokens: 0 } }, 400))]),
		} as any).result();
		expect(result.usage.cost.total).toBeCloseTo((5 * 0.1 + 90_000 * 0.01 + 9_995 * 0.2 + 400 * 0.5) / 1e6, 15);
	});

	it("prices each request of a paused turn on its own: two of 60,000 stay at today's prices", async () => {
		const result = await streamAnthropic(haiku, context, {
			client: anthropicClient([
				sse(anthropicTurn("msg_1", { input_tokens: 60_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, 5, "pause_turn")),
				sse(anthropicTurn("msg_2", { input_tokens: 60_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, 7)),
			]),
			onPayload: (params: any) => ({ ...params, tools: [...(params.tools ?? []), serverTool] }),
		} as any).result();
		expect(result.usage.input).toBe(120_000);
		expect(result.usage.cost.total).toBeCloseTo((120_000 * 0.1 + 12 * 0.5) / 1e6, 15);
	});

	it("prices only the request over the size higher when a paused turn has one of 120,000 and one of 10,000", async () => {
		const result = await streamAnthropic(haiku, context, {
			client: anthropicClient([
				sse(anthropicTurn("msg_1", { input_tokens: 20_000, cache_read_input_tokens: 100_000, cache_creation_input_tokens: 0 }, 5, "pause_turn")),
				sse(anthropicTurn("msg_2", { input_tokens: 10_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, 7)),
			]),
			onPayload: (params: any) => ({ ...params, tools: [...(params.tools ?? []), serverTool] }),
		} as any).result();
		const first = 20_000 * 0.5 + 100_000 * 0.05 + 5 * 2.5;
		const second = 10_000 * 0.1 + 7 * 0.5;
		expect(result.usage.cost.input).toBeCloseTo((20_000 * 0.5 + 10_000 * 0.1) / 1e6, 15);
		expect(result.usage.cost.total).toBeCloseTo((first + second) / 1e6, 15);
	});
});
