import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { streamOpenAICompletions } from "../src/providers/openai-completions.js";
import type { AssistantMessageEvent, Context, Model, OpenAICompletionsCompat } from "../src/types.js";

const compat = {
	supportsStore: true,
	supportsUser: true,
	supportsDeveloperRole: true,
	supportsReasoningEffort: true,
	supportsUsageInStreaming: true,
	maxTokensField: "max_completion_tokens",
	requiresToolResultName: false,
	requiresAssistantAfterToolResult: false,
	requiresThinkingAsText: false,
	requiresReasoningContentOnAssistantMessages: false,
	thinkingFormat: "openai",
	openRouterRouting: {},
	vercelGatewayRouting: {},
	zaiToolStream: false,
	supportsStrictMode: true,
	cacheControlFormat: undefined,
	sendSessionAffinityHeaders: false,
	supportsOpenAIPromptCacheRetention: true,
	supportsAnthropicCacheControlTtl: true,
	supportsLongCacheRetention: true,
	supportsWebSearch: false,
} satisfies Required<Omit<OpenAICompletionsCompat, "cacheControlFormat">> & {
	cacheControlFormat?: OpenAICompletionsCompat["cacheControlFormat"];
};

function buildModel(baseUrl: string): Model<"openai-completions"> {
	return {
		id: "gateway-model",
		name: "Gateway Model",
		api: "openai-completions",
		provider: "gateway-provider",
		baseUrl,
		reasoning: true,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128000,
		maxTokens: 4096,
		compat,
	};
}

const context: Context = {
	messages: [{ role: "user", content: "hard question", timestamp: 1 }],
};

async function collectEvents(stream: AsyncIterable<AssistantMessageEvent>): Promise<AssistantMessageEvent[]> {
	const events: AssistantMessageEvent[] = [];
	for await (const event of stream) {
		events.push(event);
	}
	return events;
}

/** Replays a captured chunk sequence and returns the events the provider emitted. */
async function replayChunks(deltaChunks: unknown[]): Promise<AssistantMessageEvent[]> {
	const server = http.createServer(async (req, res) => {
		if (req.method !== "POST" || req.url !== "/chat/completions") {
			res.writeHead(404).end();
			return;
		}
		for await (const _chunk of req) {
			// Drain the request body before answering.
		}
		res.writeHead(200, {
			"content-type": "text/event-stream",
			"cache-control": "no-cache",
			connection: "keep-alive",
		});
		for (const delta of deltaChunks) {
			res.write(
				`data: ${JSON.stringify({
					id: "chatcmpl-gateway",
					object: "chat.completion.chunk",
					created: 0,
					model: "gateway-model",
					choices: [{ index: 0, delta, finish_reason: null }],
				})}\n\n`,
			);
		}
		res.write(
			`data: ${JSON.stringify({
				id: "chatcmpl-gateway",
				object: "chat.completion.chunk",
				created: 0,
				model: "gateway-model",
				choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
				usage: {
					prompt_tokens: 11,
					completion_tokens: 42,
					completion_tokens_details: { reasoning_tokens: 30 },
				},
			})}\n\n`,
		);
		res.write("data: [DONE]\n\n");
		res.end();
	});

	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		const { port } = server.address() as AddressInfo;
		return await collectEvents(
			streamOpenAICompletions(buildModel(`http://127.0.0.1:${port}`), context, { apiKey: "test-key" }),
		);
	} finally {
		server.close();
		await once(server, "close");
	}
}

function thinkingDeltas(events: AssistantMessageEvent[]): string[] {
	return events
		.filter((event): event is Extract<AssistantMessageEvent, { type: "thinking_delta" }> => {
			return event.type === "thinking_delta";
		})
		.map((event) => event.delta);
}

function contentOf(events: AssistantMessageEvent[]) {
	const done = events.at(-1);
	if (done?.type !== "done") throw new Error("expected a done event");
	return done.message.content;
}

const pieces = (text: string, size: number) =>
	Array.from({ length: Math.ceil(text.length / size) }, (_, i) => ({ content: text.slice(i * size, (i + 1) * size) }));

describe("thinking written into the answer", () => {
	it("is taken out however the text is cut", async () => {
		for (const size of [1, 3, 7, 500]) {
			const events = await replayChunks(pieces("<think>\nThey want 2 < 3.\n</think>\n\nYes, it is.", size));
			expect(contentOf(events)).toEqual([
				{ type: "thinking", thinking: "They want 2 < 3.\n", thinkingSignature: "" },
				{ type: "text", text: "Yes, it is." },
			]);
			expect(thinkingDeltas(events).join("")).toBe("They want 2 < 3.\n");
			const shown = events.map((event) => (event.type === "text_delta" ? event.delta : "")).join("");
			expect(shown).toBe("Yes, it is.");
		}
	});

	it("leaves no empty thinking when the AI thought nothing", async () => {
		expect(contentOf(await replayChunks(pieces("<think>\n\n</think>\n\nHello.", 4)))).toEqual([{ type: "text", text: "Hello." }]);
	});

	it("leaves an answer alone that only speaks of the tag, or begins like it", async () => {
		for (const text of ["Write <think>a</think> first.", "<thinner> is no tag", "<thi", "\n  Indented"]) {
			expect(contentOf(await replayChunks(pieces(text, 2)))).toEqual([{ type: "text", text }]);
		}
	});

	it("keeps thinking that never ended out of the answer", async () => {
		expect(contentOf(await replayChunks(pieces("<think>Let me see </th", 5)))).toEqual([
			{ type: "thinking", thinking: "Let me see </th", thinkingSignature: "" },
		]);
	});
});
