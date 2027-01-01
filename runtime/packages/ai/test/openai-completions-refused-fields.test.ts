import http from "node:http";
import type { AddressInfo } from "node:net";
import { Type } from "typebox";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { streamOpenAICompletions } from "../src/providers/openai-completions.js";
import type { Context, Model } from "../src/types.js";
import { forgetRefusedFields } from "../src/utils/refused-fields.js";

// A gateway on this machine that refuses some optional part of a request, in
// the words the real ones use, and one that says what it read and wrote.

type Sent = { headers: http.IncomingHttpHeaders; body: Record<string, any> };
const sent: Sent[] = [];
let refuses: (body: Record<string, any>) => { status: number; body: unknown } | undefined = () => undefined;
let usage: object | undefined;
let server: http.Server;
let baseUrl = "";

beforeAll(async () => {
	server = http.createServer((req, res) => {
		let raw = "";
		req.on("data", (chunk) => {
			raw += chunk;
		});
		req.on("end", () => {
			const body = JSON.parse(raw);
			sent.push({ headers: req.headers, body });
			const refusal = refuses(body);
			if (refusal) {
				res.writeHead(refusal.status, { "content-type": "application/json" });
				res.end(JSON.stringify(refusal.body));
				return;
			}
			const base = { id: "chatcmpl-test", object: "chat.completion.chunk", created: 0, model: "test" };
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: "stop" }], ...(usage ? { usage } : {}) })}\n\n`);
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => {
	server.close();
});
beforeEach(() => {
	sent.length = 0;
	refuses = () => undefined;
	usage = undefined;
	forgetRefusedFields();
});

const model = (over: Partial<Model<"openai-completions">> = {}): Model<"openai-completions"> => ({
	id: "claude-sonnet-5-5", name: "Claude", api: "openai-completions", provider: "company", baseUrl, reasoning: false, input: ["text"],
	cost: { input: 1, output: 1, cacheRead: 0.1, cacheWrite: 1.25 }, contextWindow: 200_000, maxTokens: 8_000, compat: { cacheControlFormat: "anthropic" }, ...over,
});
const context: Context = { systemPrompt: "You are the room.", messages: [{ role: "user", content: "Hi", timestamp: 1 }], tools: [{ name: "read", description: "Reads.", parameters: Type.Object({}) }] };
const ask = (over?: Partial<Model<"openai-completions">>, options: object = {}) => streamOpenAICompletions(model(over), context, { apiKey: "k", sessionId: "chat-1", maxRetries: 0, metadata: { user_id: "u1" }, ...options }).result();
const litellm = (message: string, status = 400) => ({ status, body: { error: { message, type: "None", param: null, code: String(status) } } });

describe("a gateway that refuses an optional part of the request", () => {
	it("is asked once more without it, and from then on without it", async () => {
		refuses = (body) => ("store" in body ? litellm("litellm.UnsupportedParamsError: anthropic does not support parameters: ['store'], for model=claude-sonnet-5-5.") : undefined);
		expect((await ask()).stopReason).toBe("stop");
		expect(sent.map(({ body }) => "store" in body)).toEqual([true, false]);
		expect(sent[1]!.body).toEqual((({ store: _store, ...rest }) => rest)(sent[0]!.body as { store?: unknown }));
		expect((await ask()).stopReason).toBe("stop");
		expect(sent).toHaveLength(3);
		expect((await ask({ id: "gpt-6.2-sol" })).errorMessage).toBeUndefined();
		expect("store" in sent[3]!.body).toBe(true);
	});

	it("answers without the AI's own search where the gateway offers one it doesn't take", async () => {
		refuses = (body) => ("web_search_options" in body ? litellm("litellm.UnsupportedParamsError: openai does not support parameters: ['web_search_options'], for model=gpt-6.2-sol.") : undefined);
		expect((await ask({ id: "gpt-6.2-sol", compat: { supportsWebSearch: true } })).stopReason).toBe("stop");
		expect(sent.map(({ body }) => ["web_search_options" in body, body.tools.length])).toEqual([[true, 1], [false, 1]]);
	});

	it("understands other refusals of one", async () => {
		for (const refusal of [
			{ status: 400, body: { error: { code: 400, message: 'Invalid JSON payload received. Unknown name "store": Cannot find field.', status: "INVALID_ARGUMENT" } } },
			{ status: 422, body: { detail: [{ type: "extra_forbidden", loc: ["body", "store"], msg: "Extra inputs are not permitted", input: false }] } },
			{ status: 400, body: { error: { message: "Unrecognized request argument supplied: store", type: "invalid_request_error", param: null, code: null } } },
		]) {
			forgetRefusedFields();
			sent.length = 0;
			refuses = (body) => ("store" in body ? refusal : undefined);
			expect((await ask()).stopReason).toBe("stop");
			expect(sent).toHaveLength(2);
		}
	});

	it("loses its cache marks only where the marks are refused", async () => {
		refuses = (body) => (JSON.stringify(body).includes("cache_control") ? litellm("litellm.APIConnectionError: BedrockException - Invocation of model with cachePoint is not supported.", 500) : undefined);
		expect((await ask()).stopReason).toBe("stop");
		expect(JSON.stringify(sent[1]!.body)).not.toContain("cache_control");
		expect(sent[1]!.body.messages.map((message: any) => message.content[0].text)).toEqual(["You are the room.", "Hi"]);
		expect(sent[1]!.body.store).toBe(false);
		await ask();
		expect(sent).toHaveLength(3);
	});

	it("still says any other failure, and asks no second time for it", async () => {
		for (const refusal of [
			litellm("messages: roles must alternate between 'user' and 'assistant'; invalid request"),
			litellm("The model store is unreachable", 500),
			litellm("litellm.UnsupportedParamsError: does not support parameters: ['tools']"),
			litellm("Your 'store' is not supported.", 401),
		]) {
			sent.length = 0;
			refuses = () => refusal;
			expect((await ask()).stopReason).toBe("error");
			expect(sent).toHaveLength(1);
		}
	});

	it("gives up on a refusal that stays", async () => {
		refuses = () => litellm("does not support parameters: ['store', 'user', 'prompt_cache_key', 'cache_control']");
		expect((await ask()).stopReason).toBe("error");
		expect(sent).toHaveLength(2);
	});
});

describe("what a gateway read and wrote", () => {
	it("is counted from any of the names in use, each token once", async () => {
		for (const [told, counts] of [
			[{ prompt_tokens: 5004, prompt_tokens_details: { cached_tokens: 4981, cache_creation_tokens: 23, cache_write_tokens: 23 }, cache_creation_input_tokens: 23, cache_read_input_tokens: 4981 }, [0, 4981, 23]],
			[{ prompt_tokens: 5004, prompt_tokens_details: { cached_tokens: 0, cache_creation_tokens: 23 }, cache_read_input_tokens: 4981 }, [0, 4981, 23]],
			[{ prompt_tokens: 100, prompt_tokens_details: null, cached_tokens: 64 }, [36, 64, 0]],
			// Read and written as one figure.
			[{ prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 90, cache_write_tokens: 30 } }, [10, 60, 30]],
			[{ prompt_tokens: 100 }, [100, 0, 0]],
		] as const) {
			usage = { completion_tokens: 1, total_tokens: 0, ...told };
			const { usage: counted } = await ask();
			expect([counted.input, counted.cacheRead, counted.cacheWrite]).toEqual(counts);
		}
	});
});

describe("OpenRouter, however it was added", () => {
	it("marks Claude's prompts on text parts and names the chat, so its calls stay with one machine", async () => {
		// The address is told by its name; the call itself stays on this machine.
		const real = globalThis.fetch;
		globalThis.fetch = ((to: unknown, init?: RequestInit) => real(String(to).replace("https://openrouter.ai/api/v1", baseUrl), init)) as typeof fetch;
		try {
			const over = { baseUrl: "https://openrouter.ai/api/v1", id: "anthropic/claude-sonnet-5.5", compat: undefined };
			await ask(over);
			expect(sent[0]!.headers["x-session-id"]).toBe("chat-1");
			expect(sent[0]!.body.messages.map((message: any) => message.content[0].cache_control)).toEqual([{ type: "ephemeral" }, { type: "ephemeral" }]);
			await ask(over, { cacheRetention: "none" });
			expect(sent[1]!.headers["x-session-id"]).toBeUndefined();
			expect(JSON.stringify(sent[1]!.body)).not.toContain("cache_control");
		} finally {
			globalThis.fetch = real;
		}
		await ask();
		expect(sent[2]!.headers["x-session-id"]).toBeUndefined();
	});
});
