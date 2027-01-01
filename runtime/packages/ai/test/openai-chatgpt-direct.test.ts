import { request } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Type } from "typebox";
import { getModel } from "../src/models.js";
import { streamSimpleOpenAICodexResponses } from "../src/providers/openai-codex-responses.js";
import type { AssistantMessage, Context, Message, Model } from "../src/types.js";
import { asChatGPTDirectKey } from "../src/utils/chatgpt-direct-key.js";
import { openaiCodexOAuthProvider } from "../src/utils/oauth/openai-codex.js";
import { CHATGPT_PLAN_NOT_SHARED, signInWithChatGPT } from "../src/utils/oauth/openai-chatgpt.js";

// OpenAI's sign-in for apps, with auth.openai.com and api.openai.com played
// here: what the page is asked, what comes back, and what a room's call sends.

const HOST = "3b0e5f0c-9a0b-4a55-8f3c-0d3b8f2f6b11";
const real = globalThis.fetch;
type Asked = { url: string; init: RequestInit };
const asked: Asked[] = [];
function answers(...list: Array<() => Response>): void {
	globalThis.fetch = (async (to: unknown, init: RequestInit = {}) => {
		const url = String(to);
		if (url.startsWith("http://127.0.0.1")) return real(url, init);
		asked.push({ url, init });
		return list[Math.min(asked.length, list.length) - 1]!();
	}) as typeof fetch;
}
afterEach(() => {
	globalThis.fetch = real;
	asked.length = 0;
	vi.useRealTimers();
});

const idToken = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
const tokens = (over: object = {}) => ({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, scope: "openid chatgpt.tokens.use.direct", ...over });
const start = async (signal = new AbortController().signal) => {
	const signIn = await signInWithChatGPT({ appName: "exxperts", hostId: HOST, signal });
	signIn.credentials.catch(() => {});
	return { ...signIn, page: new URL(signIn.url).searchParams };
};

describe("Sign in with ChatGPT for apps", () => {
	it("asks for the plan with an id of this installation, and keeps the client id it is given", async () => {
		const { page, url, credentials } = await start();
		expect(url.startsWith("https://auth.openai.com/api/accounts/authorize?")).toBe(true);
		expect([page.get("client_id"), page.get("agent_name_hint"), page.get("ext_agent_host_id"), page.get("resource"), page.get("code_challenge_method")]).toEqual(["dynamic_agent_client", "exxperts", `urn:uuid:${HOST}`, "https://api.openai.com/v1", "S256"]);
		expect(page.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
		answers(() => Response.json(tokens({ id_token: idToken({ aud: "oaiapp_1", nonce: page.get("nonce"), exp: Date.now() / 1000 + 60 }) })));
		expect((await fetch(`${page.get("redirect_uri")}?code=c1&state=another&client_id=oaiapp_1`)).status).toBe(400);
		expect((await fetch(`${page.get("redirect_uri")}?code=c1&state=${page.get("state")}&client_id=oaiapp_1`)).status).toBe(200);
		const made = await credentials;
		expect(made).toMatchObject({ access: "at-1", refresh: "rt-1", clientId: "oaiapp_1" });
		expect(asked[0]!.url).toBe("https://auth.openai.com/api/accounts/oauth/token");
		expect(Object.fromEntries(asked[0]!.init.body as URLSearchParams)).toMatchObject({ grant_type: "authorization_code", client_id: "oaiapp_1", code: "c1", redirect_uri: page.get("redirect_uri"), resource: "https://api.openai.com/v1" });
		expect(openaiCodexOAuthProvider.getApiKey(made)).toBe(asChatGPTDirectKey("at-1"));
		expect(openaiCodexOAuthProvider.getApiKey({ access: "earlier", refresh: "r", expires: 1, accountId: "a" })).toBe("earlier");
	});

	it("connects nothing on a no, another sign-in's identity, or a plan that isn't shared", async () => {
		const no = await start();
		await fetch(`${no.page.get("redirect_uri")}?error=access_denied&state=${no.page.get("state")}`);
		await expect(no.credentials).rejects.toThrow("ChatGPT didn't connect. Try again.");
		for (const [over, words] of [[{ id_token: idToken({ aud: "oaiapp_1", nonce: "other", exp: 9e9 }) }, "ChatGPT didn't connect. Try again."], [{ scope: "openid" }, CHATGPT_PLAN_NOT_SHARED]] as const) {
			const one = await start();
			answers(() => Response.json(tokens({ id_token: idToken({ aud: ["oaiapp_1"], nonce: one.page.get("nonce"), exp: 9e9 }), ...over })));
			await fetch(`${one.page.get("redirect_uri")}?code=c&state=${one.page.get("state")}&client_id=oaiapp_1`);
			await expect(one.credentials).rejects.toThrow(words);
			asked.length = 0;
		}
	});

	it("goes on waiting, and running, whatever another website opens here", async () => {
		const { page, credentials } = await start();
		const back = new URL(page.get("redirect_uri")!);
		const open = (path: string) => new Promise<number>((resolve, reject) => request({ host: back.hostname, port: back.port, path }, (response) => resolve(response.resume().statusCode!)).on("error", reject).end());
		expect(await Promise.all(["//", "//[", "http://[", "*", "/auth/callback?error=access_denied", "/auth/callback?error=no&state=x", "/auth/callback?code=c"].map(open))).toEqual([404, 404, 404, 404, 400, 400, 400]);
		answers(() => Response.json(tokens({ id_token: idToken({ aud: "oaiapp_1", nonce: page.get("nonce"), exp: 9e9 }) })));
		expect(await open(`/auth/callback?code=c&client_id=oaiapp_1&state=${page.get("state")}`)).toBe(200);
		expect(await credentials).toMatchObject({ access: "at-1" });
	});

	it("takes another port when two are under way, and leaves none behind when stopped", async () => {
		const stop = new AbortController();
		const first = await start(stop.signal), second = await start(stop.signal);
		expect(first.page.get("redirect_uri")).not.toBe(second.page.get("redirect_uri"));
		stop.abort();
		await expect(first.credentials).rejects.toThrow();
		await expect(real(String(first.page.get("redirect_uri")))).rejects.toThrow();
	});

	it("keeps what a renewal leaves out, and refuses one without the plan or with a token no header can carry", async () => {
		const before = { access: "at-1", refresh: "rt-1", expires: 0, clientId: "oaiapp_1", scopes: ["openid", "chatgpt.tokens.use.direct"] };
		const renew = (over: object) => {
			answers(() => Response.json(tokens({ access_token: "at-2", refresh_token: "rt-2", ...over })));
			asked.length = 0;
			return openaiCodexOAuthProvider.refreshToken(before);
		};
		expect(await renew({ scope: undefined })).toMatchObject({ access: "at-2", refresh: "rt-2", scopes: before.scopes });
		expect(await renew({ refresh_token: undefined })).toMatchObject({ access: "at-2", refresh: "rt-1" });
		await expect(renew({ scope: "openid" })).rejects.toThrow(CHATGPT_PLAN_NOT_SHARED);
		await expect(renew({ access_token: "at\nsecret" })).rejects.toThrow(/^ChatGPT didn't connect\. Try again\.$/);
	});

	it("renews with the same client id and takes the new refresh token", async () => {
		answers(() => Response.json(tokens({ access_token: "at-2", refresh_token: "rt-2" })), () => Response.json({ error: "invalid_grant", error_description: "rt-2 was used" }, { status: 400 }));
		const next = await openaiCodexOAuthProvider.refreshToken({ access: "at-1", refresh: "rt-1", expires: 0, clientId: "oaiapp_1" });
		expect(Object.fromEntries(asked[0]!.init.body as URLSearchParams)).toEqual({ grant_type: "refresh_token", client_id: "oaiapp_1", refresh_token: "rt-1", resource: "https://api.openai.com/v1" });
		expect(next).toMatchObject({ access: "at-2", refresh: "rt-2", clientId: "oaiapp_1" });
		await expect(openaiCodexOAuthProvider.refreshToken(next)).rejects.toThrow(/^OpenAI refused the ChatGPT sign-in \(400 invalid_grant\)$/);
	});
});

const model = getModel("openai-codex", "gpt-6.1-sol") as Model<"openai-codex-responses">;
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const earlier: AssistantMessage = { role: "assistant", api: "openai-codex-responses", provider: "openai-codex", model: model.id, stopReason: "toolUse", timestamp: 2, usage, content: [
	{ type: "thinking", thinking: "", thinkingSignature: JSON.stringify({ type: "reasoning", id: "rs_1", encrypted_content: "sealed-by-codex", summary: [] }) },
	{ type: "toolCall", id: "call_1|fc_1", name: "read", arguments: { path: "a" } },
] };
const messages: Message[] = [{ role: "user", content: "Hi", timestamp: 1 }, earlier, { role: "toolResult", toolCallId: "call_1|fc_1", toolName: "read", content: [{ type: "text", text: "A" }], isError: false, timestamp: 3 }];
const context = { systemPrompt: "You are the room.", messages, tools: [{ name: "read", description: "Reads.", parameters: Type.Object({ path: Type.String() }) }] } as Context;
const sse = (...events: object[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
const call = { type: "function_call", id: "fc_2", call_id: "call_2", namespace: "room", name: "read", arguments: '{"path":"b"}', status: "completed" };
const ask = () => streamSimpleOpenAICodexResponses(model, context, { apiKey: asChatGPTDirectKey("at-1"), sessionId: "s1", temperature: 0.2, maxTokens: 100, reasoning: "low" }).result();

describe("a room's call on that sign-in", () => {
	it("goes to OpenAI's API with the tools in one group and none of the fields it refuses", async () => {
		answers(() => sse(
			{ type: "response.created", response: { id: "r" } },
			{ type: "response.output_item.added", output_index: 0, item: { ...call, arguments: "" } },
			{ type: "response.function_call_arguments.delta", output_index: 0, item_id: "fc_2", delta: call.arguments },
			{ type: "response.output_item.done", output_index: 0, item: call },
			{ type: "response.completed", response: { id: "r", status: "completed", usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 } } },
		));
		const answer = await ask();
		expect(answer.stopReason).toBe("toolUse");
		expect(answer.api).toBe("openai-chatgpt-responses");
		expect(answer.content).toMatchObject([{ type: "toolCall", name: "read", arguments: { path: "b" } }]);
		const [{ url, init }] = asked as [Asked];
		expect(url).toBe("https://api.openai.com/v1/responses");
		expect(init.redirect).toBe("error");
		const headers = init.headers as Headers;
		expect([headers.get("authorization"), headers.get("chatgpt-account-id"), headers.get("originator")]).toEqual(["Bearer at-1", null, null]);
		// The plan's cache is found by these, not by the body's key.
		expect(["session-id", "thread-id", "x-client-request-id"].map((name) => headers.get(name))).toEqual(["s1", "s1", "s1"]);
		const body = JSON.parse(String(init.body));
		expect(body).toMatchObject({ store: false, stream: true, instructions: "You are the room.", tools: [{ type: "namespace", name: "room", tools: [{ type: "function", name: "read" }] }] });
		for (const refused of ["temperature", "max_output_tokens", "prompt_cache_retention", "user", "metadata", "previous_response_id"]) expect(body).not.toHaveProperty(refused);
		expect(body.input.find((item: any) => item.type === "function_call")).toMatchObject({ namespace: "room", name: "read", call_id: "call_1" });
		expect(JSON.stringify(body)).not.toContain("sealed-by-codex");
	});

	it("says a spent plan once, and a refused model as one", async () => {
		answers(() => Response.json({ error: { code: "subscription_sharing_usage_limit_exceeded", message: "Limit." } }, { status: 429 }));
		const spent = await ask();
		expect(spent).toMatchObject({ stopReason: "error", errorMessage: "You have hit your ChatGPT usage limit.", errorStatus: 429, errorType: "subscription_sharing_usage_limit_exceeded" });
		expect(asked).toHaveLength(1);
		asked.length = 0;
		answers(() => Response.json({ error: { code: "subscription_sharing_unsupported_capability", param: "model", message: "No." } }, { status: 400 }));
		expect((await ask()).errorMessage).toMatch(/model is not supported when using Codex with a ChatGPT account/);
		expect(asked).toHaveLength(1);
	});
});
