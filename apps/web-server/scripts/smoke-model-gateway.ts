// A model for the smokes that drive a real room: an OpenAI-compatible gateway
// whose next answers make the calls a smoke scripts, then answer in words.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

export type GatewayCall = { name: string; arguments: Record<string, unknown> };

export interface ModelGateway {
	server: http.Server;
	/** The calls each of the room's next requests makes, in turn; a request with none left answers in words. */
	legs: GatewayCall[][];
	/** What each of those requests says before its calls, in turn; nothing when none is left. */
	legWords: string[];
	/** Fails the room's next request, as a provider that can't answer does; with these words when they are given. */
	failNext: boolean | string;
	/** The room's requests are answered once this resolves. */
	answers: Promise<void>;
	/** What each of the room's answers in words says, in turn; "Done." when none is left. */
	words: string[];
	/** What each of the room's answers in words thinks before it, in turn; no thinking when none is left. */
	thoughts: string[];
	/** The tokens the room's answers in words say they read: past the model's window less its reserve, the chat is shortened after the answer. */
	readTokens: number;
	/** The tokens the room's answers that make calls say they read. */
	callTokens: number;
	/** Requests that aren't the room's (a summary) are answered once this resolves. */
	others: Promise<void>;
	/** How many requests that aren't the room's came in. */
	othersAsked: number;
	/** How many times the room asked the model. */
	asked: number;
	/** What each of those requests held: its messages, as sent. */
	said: string[];
	/** Writes the model settings that point a smoke home's rooms at this gateway; call it once the gateway listens. */
	writeSettings(agentDir: string, appRoot: string): void;
}

/** A room's request carries its tools; any other request (a title, a summary) answers in words and isn't counted. */
export function modelGateway(model = "room-model"): ModelGateway {
	const sseChunk = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
	const server = http.createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += chunk; });
		req.on("end", async () => {
			const parsed = JSON.parse(body || "{}");
			const forRoom = (parsed.tools ?? []).length > 0;
			if (forRoom) {
				gateway.asked += 1;
				gateway.said.push(JSON.stringify(parsed.messages ?? []));
				await gateway.answers;
			} else {
				gateway.othersAsked += 1;
				await gateway.others;
			}
			if (forRoom && gateway.failNext) {
				const message = typeof gateway.failNext === "string" ? gateway.failNext : "The model couldn't answer this time.";
				gateway.failNext = false;
				return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message } }));
			}
			const calls = forRoom ? (gateway.legs.shift() ?? []) : [];
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			const base = { id: "cmpl_smoke", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model };
			if (calls.length > 0) {
				const tool_calls = calls.map((call, index) => ({ index, id: `call_${Date.now()}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }));
				res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: gateway.legWords.shift() ?? null, tool_calls }, finish_reason: null }] }));
				res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: gateway.callTokens, completion_tokens: 20, total_tokens: gateway.callTokens + 20 } }));
			} else {
				const thought = forRoom ? gateway.thoughts.shift() : undefined;
				if (thought) res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", reasoning_content: thought }, finish_reason: null }] }));
				res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: forRoom ? (gateway.words.shift() ?? "Done.") : "Done." }, finish_reason: null }] }));
				res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: forRoom ? gateway.readTokens : 150, completion_tokens: 2, total_tokens: (forRoom ? gateway.readTokens : 150) + 2 } }));
			}
			res.write("data: [DONE]\n\n");
			res.end();
		});
	});
	const gateway: ModelGateway = {
		server,
		legs: [],
		legWords: [],
		failNext: false,
		answers: Promise.resolve(),
		words: [],
		thoughts: [],
		readTokens: 150,
		callTokens: 100,
		others: Promise.resolve(),
		othersAsked: 0,
		asked: 0,
		said: [],
		writeSettings: (agentDir, appRoot) => {
			const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
			write(path.join(agentDir, "models.json"), { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: model, name: "Room Model", contextWindow: 200000, maxTokens: 4096 }] } } });
			write(path.join(agentDir, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic-smoke-gateway" } });
			write(path.join(appRoot, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: model, label: "Room Model" }], maintenanceModel: model });
			write(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
		},
	};
	return gateway;
}
