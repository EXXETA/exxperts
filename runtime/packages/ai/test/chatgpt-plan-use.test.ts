import { afterEach, describe, expect, it } from "vitest";
import { getModel } from "../src/models.js";
import { streamSimpleOpenAICodexResponses } from "../src/providers/openai-codex-responses.js";
import type { Context, Model } from "../src/types.js";
import { asChatGPTDirectKey } from "../src/utils/chatgpt-direct-key.js";
import { onChatGPTPlanUse } from "../src/utils/chatgpt-plan-use.js";

// How much of a ChatGPT plan is used, where OpenAI says it with an answer.

const real = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = real;
	onChatGPTPlanUse(undefined);
});

const earlier = `e30.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acc" } })).toString("base64url")}.sig`;
const model = getModel("openai-codex", "gpt-6.2-sol") as Model<"openai-codex-responses">;
const context: Context = { systemPrompt: "You are the room.", messages: [{ role: "user", content: "Hi", timestamp: 1 }] };
const done = { type: "response.completed", response: { status: "completed", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } };

async function heard(apiKey: string, headers: Record<string, string>, events: object[] = []): Promise<object[]> {
	const uses: object[] = [];
	onChatGPTPlanUse((use) => uses.push(use));
	globalThis.fetch = (async () => new Response([...events, done].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream", ...headers } })) as typeof fetch;
	const answer = await streamSimpleOpenAICodexResponses(model, context, { apiKey, transport: "sse" }).result();
	expect(answer.errorMessage).toBeUndefined();
	return uses;
}

describe("how much of a ChatGPT plan is used", () => {
	it("is read from the answer's headers", async () => {
		const headers = { "x-codex-primary-used-percent": "34.5", "x-codex-primary-window-minutes": "300", "x-codex-primary-reset-at": "1800000000", "x-codex-secondary-used-percent": "71", "x-codex-secondary-window-minutes": "10080", "x-codex-secondary-reset-at": "1800400000" };
		expect(await heard(earlier, headers)).toEqual([{ main: { used: 0.71, startsAt: 1_799_795_200_000, resetsAt: 1_800_400_000_000 }, short: { used: 0.345, startsAt: 1_799_982_000_000, resetsAt: 1_800_000_000_000 } }]);
	});

	it("is read from an event of the answer, and never from one model's own limit", async () => {
		const event = { type: "codex.rate_limits", rate_limits: { primary: null, secondary: { used_percent: 140, window_minutes: 10080, reset_at: 1_800_400_000 } } };
		expect(await heard(earlier, {}, [event, { ...event, metered_limit_name: "codex_other" }])).toEqual([{ main: { used: 1, startsAt: 1_799_795_200_000, resetsAt: 1_800_400_000_000 } }]);
	});

	it("is not guessed where nothing is said", async () => {
		expect(await heard(asChatGPTDirectKey("at-1"), {})).toEqual([]);
		expect(await heard(earlier, { "x-codex-primary-used-percent": "10" }, [{ type: "codex.rate_limits", rate_limits: null }])).toEqual([]);
	});
});
