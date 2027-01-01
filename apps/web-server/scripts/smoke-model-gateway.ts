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
	/** Sees each of the room's requests as sent; with words back, it is refused with them. */
	refuses?: (request: Record<string, any>) => string | undefined;
	/** The room's requests are answered once this resolves. */
	answers: Promise<void>;
	/** What each of the room's answers in words says, in turn; "Done." when none is left. */
	words: string[];
	/** With a time here, an answer in words comes line by line with this pause after each, as a slow model writes. */
	linePauseMs: number;
	/** The room's next answer in words stops halfway, with the connection left open. */
	breaksOff: boolean;
	/** The pause between a thought and the words after it. */
	thoughtPauseMs: number;
	/** What each of the room's answers in words thinks before it, in turn; no thinking when none is left. */
	thoughts: string[];
	/** The tokens the room's answers in words say they read: past the model's window less its reserve, the chat is shortened after the answer. */
	readTokens: number;
	/** The tokens the room's answers that make calls say they read. */
	callTokens: number;
	/** The dollars each of the room's answers says it cost, as a gateway that knows its prices tells it; nothing without one. */
	cost: number | undefined;
	/** Requests that aren't the room's (a summary) are answered once this resolves. */
	others: Promise<void>;
	/** How many requests that aren't the room's came in. */
	othersAsked: number;
	/** How many of those asked for a summary of the chat: notes, a title or a name are asked for in the same minute, in no fixed order. */
	summariesAsked: number;
	/** The names the AI gives new rooms, in turn; "KEEP" when none is left, so a room keeps the one it has. */
	names: string[];
	/** What each request for a name held, as sent. */
	namesAsked: string[];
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
	let lastLeg: GatewayCall[] = [];
	const server = http.createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += chunk; });
		req.on("end", async () => {
			const parsed = JSON.parse(body || "{}");
			const forRoom = (parsed.tools ?? []).length > 0;
			const forName = !forRoom && body.includes("You name a chat room");
			if (forName) gateway.namesAsked.push(JSON.stringify(parsed.messages ?? []));
			if (forRoom) {
				gateway.asked += 1;
				gateway.said.push(JSON.stringify(parsed.messages ?? []));
				await gateway.answers;
			} else {
				gateway.othersAsked += 1;
				if (body.includes("You are a context summarization assistant.")) gateway.summariesAsked += 1;
				await gateway.others;
			}
			const refusal = forRoom ? gateway.refuses?.(parsed) : undefined;
			if (forRoom && (gateway.failNext || refusal)) {
				const message = refusal ?? (typeof gateway.failNext === "string" ? gateway.failNext : "The model couldn't answer this time.");
				gateway.failNext = false;
				return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message } }));
			}
			// A first page that needs a yes is handed back once, to be asked for with the others (src/ask-for-pages.ts): the same calls again.
			const again = forRoom && JSON.stringify((parsed.messages ?? []).at(-1)?.content ?? "").includes("Not opened yet: ");
			const calls = again ? lastLeg : forRoom ? (gateway.legs.shift() ?? []) : [];
			if (forRoom) lastLeg = calls;
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			const cost = forRoom && gateway.cost !== undefined ? { cost: gateway.cost } : {};
			const base = { id: "cmpl_smoke", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model };
			if (calls.length > 0) {
				const tool_calls = calls.map((call, index) => ({ index, id: `call_${Date.now()}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }));
				res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: gateway.legWords.shift() ?? null, tool_calls }, finish_reason: null }] }));
				res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: gateway.callTokens, completion_tokens: 20, total_tokens: gateway.callTokens + 20, ...cost } }));
			} else {
				const thought = forRoom ? gateway.thoughts.shift() : undefined;
				if (thought) res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", reasoning_content: thought }, finish_reason: null }] }));
				if (thought && gateway.thoughtPauseMs) await new Promise((resolve) => setTimeout(resolve, gateway.thoughtPauseMs));
				const words = forRoom ? (gateway.words.shift() ?? "Done.") : forName ? (gateway.names.shift() ?? "KEEP") : "Done.";
				if (forRoom && gateway.breaksOff) {
					gateway.breaksOff = false;
					return void res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: words.slice(0, words.length / 2) }, finish_reason: null }] }));
				}
				for (const content of forRoom && gateway.linePauseMs ? words.split(/(?<=\n)/) : [words]) {
					res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] }));
					if (forRoom && gateway.linePauseMs) await new Promise((resolve) => setTimeout(resolve, gateway.linePauseMs));
				}
				res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: forRoom ? gateway.readTokens : 150, completion_tokens: 2, total_tokens: (forRoom ? gateway.readTokens : 150) + 2, ...cost } }));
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
		linePauseMs: 0,
		breaksOff: false,
		thoughtPauseMs: 0,
		thoughts: [],
		readTokens: 150,
		callTokens: 100,
		cost: undefined,
		others: Promise.resolve(),
		othersAsked: 0,
		summariesAsked: 0,
		names: [],
		namesAsked: [],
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
