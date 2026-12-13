import { describe, expect, it } from "vitest";
import { getModel } from "../src/models.js";
import { transformMessages } from "../src/providers/transform-messages.js";
import type { Api, AssistantMessage, Message, Model } from "../src/types.js";

const OPUS = getModel("anthropic", "claude-opus-5-5") as Model<Api>;
const SONNET = getModel("anthropic", "claude-sonnet-5-5") as Model<Api>;
const SONNET_KEY = { ...SONNET, provider: "anthropic-api-key" } as Model<Api>;
const GPT = getModel("openai", "gpt-5.5") as Model<Api>;
const BEDROCK_CLAUDE = getModel("amazon-bedrock", "anthropic.claude-opus-5-5") as Model<Api>;
const COPILOT_CLAUDE = getModel("github-copilot", "claude-sonnet-5.5") as Model<Api>;

const PRIVATE = "Maybe the user is testing me.";
const SIGNED = { type: "thinking" as const, thinking: PRIVATE, thinkingSignature: "signed-by-claude" };
const HIDDEN = { type: "thinking" as const, thinking: "", thinkingSignature: "signed-with-no-text" };
const REDACTED = { type: "thinking" as const, thinking: "[Reasoning redacted]", thinkingSignature: "opaque", redacted: true };
const UNSIGNED = { type: "thinking" as const, thinking: PRIVATE };
const ANSWER = { type: "text" as const, text: "It renews in May." };

function answeredBy(model: Model<Api>, content: AssistantMessage["content"]): Message[] {
	return [
		{ role: "user", content: "When does it renew?", timestamp: 1 },
		{
			role: "assistant",
			content,
			api: model.api,
			provider: model.provider,
			model: model.id,
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			stopReason: "stop",
			timestamp: 2,
		},
	];
}

const sentTo = (model: Model<Api>, messages: Message[]) => (transformMessages(messages, model).find((m) => m.role === "assistant") as AssistantMessage).content;

describe("Claude's thinking after a model switch", () => {
	it("goes back unchanged to another Claude model, hidden and redacted blocks too", () => {
		expect(sentTo(SONNET, answeredBy(OPUS, [SIGNED, HIDDEN, REDACTED, ANSWER]))).toEqual([SIGNED, HIDDEN, REDACTED, ANSWER]);
	});

	it("goes back unchanged from the sign-in to the key", () => {
		expect(sentTo(SONNET_KEY, answeredBy(OPUS, [SIGNED, ANSWER]))).toEqual([SIGNED, ANSWER]);
	});

	it("stays out for another provider, and is there again back on Claude", () => {
		const messages = answeredBy(OPUS, [SIGNED, HIDDEN, REDACTED, ANSWER]);
		expect(sentTo(GPT, messages)).toEqual([ANSWER]);
		expect(sentTo(OPUS, messages)).toEqual([SIGNED, HIDDEN, REDACTED, ANSWER]);
	});

	it("stays out between Claude from Anthropic and Claude from another provider", () => {
		for (const other of [BEDROCK_CLAUDE, COPILOT_CLAUDE]) {
			expect(sentTo(other, answeredBy(OPUS, [SIGNED, ANSWER]))).toEqual([ANSWER]);
			expect(sentTo(OPUS, answeredBy(other, [SIGNED, ANSWER]))).toEqual([ANSWER]);
			expect(sentTo(GPT, answeredBy(other, [SIGNED, ANSWER]))).toEqual([ANSWER]);
		}
	});

	it("never becomes ordinary words when it carries no signature", () => {
		for (const model of [SONNET, GPT]) expect(sentTo(model, answeredBy(OPUS, [UNSIGNED, ANSWER]))).toEqual([ANSWER]);
	});
});
