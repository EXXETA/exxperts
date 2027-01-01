import { describe, expect, it } from "vitest";
import { getModels } from "../src/models.js";
import { streamBedrock } from "../src/providers/amazon-bedrock.js";
import { streamAnthropic } from "../src/providers/anthropic.js";
import { streamAzureOpenAIResponses } from "../src/providers/azure-openai-responses.js";
import { streamGoogle } from "../src/providers/google.js";
import { streamGoogleVertex } from "../src/providers/google-vertex.js";
import { streamMistral } from "../src/providers/mistral.js";
import { streamOpenAICodexResponses } from "../src/providers/openai-codex-responses.js";
import { streamOpenAICompletions } from "../src/providers/openai-completions.js";
import { streamOpenAIResponses } from "../src/providers/openai-responses.js";
import type { Api, AssistantMessage, Context, KnownProvider, Message, Model } from "../src/types.js";

// An answer the person stopped, as each provider's request carries it: the
// stopped message itself stays out (half a tool call, a thought without its
// signature), the words it had written reach the model in front of the next
// message, and what came before is sent as it was, so a cached start still fits.

type Ask = (model: Model<any>, context: Context, options: any) => AsyncIterable<{ type: string }>;
const PROVIDERS: Array<[Api, KnownProvider, Ask]> = [
	["anthropic-messages", "anthropic", streamAnthropic],
	["openai-completions", "openrouter", streamOpenAICompletions],
	["openai-responses", "openai", streamOpenAIResponses],
	["openai-codex-responses", "openai-codex", streamOpenAICodexResponses],
	["azure-openai-responses", "azure-openai-responses", streamAzureOpenAIResponses],
	["google-generative-ai", "google", streamGoogle],
	["google-vertex", "google-vertex", streamGoogleVertex],
	["mistral-conversations", "mistral", streamMistral],
	["bedrock-converse-stream", "amazon-bedrock", streamBedrock],
];

const WRITTEN = "The lighthouse keeper counted the boats twice.";
const NEXT = `[ANSWER CUT OFF]\n---\n${WRITTEN}\n---\n[/ANSWER CUT OFF]\n\nGo on from where you stopped.`;
// Codex reads the account from the key, a token of three parts.
const KEY = `a.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "account" } })).toString("base64")}.c`;

async function requestOf(ask: Ask, model: Model<any>, messages: Message[]): Promise<any> {
	let sent: unknown;
	const options = {
		apiKey: KEY,
		azureBaseUrl: "http://127.0.0.1:9",
		cacheRetention: "none",
		maxRetries: 0,
		// Read here, and never sent.
		onPayload: (payload: unknown) => {
			sent = JSON.parse(JSON.stringify(payload));
			throw new Error("Seen");
		},
	};
	for await (const event of ask(model, { systemPrompt: "You are the room.", messages }, options)) if (event.type === "error") break;
	if (!sent) throw new Error("The request was not made");
	const body = sent as any;
	return body.messages ?? body.input ?? body.contents;
}

describe("an answer the person stopped", () => {
	it.each(PROVIDERS)("%s: its words come with the next message, its half steps never", async (api, provider, ask) => {
		const model = getModels(provider).find((one) => one.api === api) as Model<any>;
		expect(model).toBeDefined();
		const before: Message[] = [{ role: "user", content: "Write a story about a lighthouse.", timestamp: 1 }];
		const stopped: AssistantMessage = {
			role: "assistant",
			content: [
				{ type: "thinking", thinking: "A thought without its end" },
				{ type: "text", text: WRITTEN },
				{ type: "toolCall", id: "call_half", name: "write_file", arguments: { path: "sto" } },
			],
			api,
			provider,
			model: model.id,
			stopReason: "aborted",
			errorMessage: "Request was aborted",
			timestamp: 2,
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		};
		const first = await requestOf(ask, model, before);
		const next = await requestOf(ask, model, [...before, stopped, { role: "user", content: NEXT, timestamp: 3 }]);
		const sent = JSON.stringify(next);
		expect(sent.split(WRITTEN)).toHaveLength(2);
		expect(sent).toContain("Go on from where you stopped.");
		expect(sent).not.toContain("call_half");
		expect(sent).not.toContain("A thought without its end");
		if (api === "bedrock-converse-stream") {
			// Converse refuses two user messages in a row: they go as one, the first one's words in front.
			expect(next).toEqual([{ role: "user", content: [...first[0].content, { text: NEXT }] }]);
		} else expect(next.slice(0, first.length)).toEqual(first);
	});
});
