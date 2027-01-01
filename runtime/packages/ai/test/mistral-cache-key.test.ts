import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { getModel } from "../src/models.js";
import { complete } from "../src/stream.js";

// Mistral keeps a chat in its cache under the body's prompt_cache_key.

const sent: Array<{ headers: http.IncomingHttpHeaders; body: any }> = [];
let server: http.Server;
beforeAll(async () => {
	server = http.createServer((req, res) => {
		let raw = "";
		req.on("data", (chunk) => {
			raw += chunk;
		});
		req.on("end", () => {
			sent.push({ headers: req.headers, body: JSON.parse(raw) });
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.end(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 1, total_tokens: 101 } })}\n\ndata: [DONE]\n\n`);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterAll(() => {
	server.close();
});

it("names the chat in the body, and nothing for a call that is asked once", async () => {
	const model = { ...getModel("mistral", "devstral-medium-latest"), baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
	const context = { systemPrompt: "You are the room.", messages: [{ role: "user" as const, content: "Hi", timestamp: 1 }] };
	expect((await complete(model, context, { apiKey: "k", sessionId: "chat-1" })).content).toMatchObject([{ type: "text", text: "ok" }]);
	expect((await complete(model, context, { apiKey: "k", sessionId: "chat-1", cacheRetention: "none" })).stopReason).toBe("stop");
	expect(sent.map(({ headers, body }) => [body.prompt_cache_key, headers["x-affinity"], body.messages.length])).toEqual([["chat-1", "chat-1", 2], [undefined, undefined, 2]]);
});
