// The prompt cache each kind of model call asks for (memory-call-cache.ts).
//
// - Against a real spawned server, with PI_CACHE_RETENTION=long and one
//   synthetic Anthropic endpoint behind the Claude sign-in (nothing leaves the
//   machine): a chat turn asks for the one-hour cache, while a consult, from
//   the route and from the room's socket, and a memory ask go out with no
//   cache marks.
// - The OpenAI Responses request itself: "long" is sent as "24h" to GPT-5.5,
//   and never to a model that charges for cache writes (GPT-5.6 and later).
// - The policy's table: each kind of call on each provider and sign-in, with
//   nothing set and under each override.
// - The chat's own cache (chat-cache.ts): who is asked for an hour, when, and
//   when old tool results may be swapped.

import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { claudeCodeStandIn } from "./claude-code-stand-in.js";
import { authedFetch, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort, type AuthedFetchInit } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function pass(label: string): void {
	console.log(`  ok  ${label}`);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-cache-policy-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const SIGN_IN = { type: "claude_code" };
const ON_SIGN_IN = { provider: "anthropic", model: "claude-haiku-5-5" };
const CONSULT_QUESTION = "What renews in May?";

// --- The synthetic Anthropic endpoint ----------------------------------------------

const requests: string[] = [];

function sse(res: http.ServerResponse, event: string, payload: unknown): void {
	res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

const endpoint = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		requests.push(raw);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse(res, "message_start", { type: "message_start", message: { id: `msg_${requests.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
		sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `Answer from ${body.model}.` } });
		sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
		sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
		sse(res, "message_stop", { type: "message_stop" });
		res.end();
	});
});

async function api(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** The cache marks a request carries: each cache_control object, in order. */
function cacheMarks(raw: string): Array<{ type: string; ttl?: string }> {
	const marks: Array<{ type: string; ttl?: string }> = [];
	JSON.parse(raw, (key, value) => {
		if (key === "cache_control") marks.push(value);
		return value;
	});
	return marks;
}

const WebSocketImpl: any = (await import("ws")).default;

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

try {
	await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
	const endpointUrl = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`;
	const claude = claudeCodeStandIn(path.join(tempRoot, "claude"), { endpoint: endpointUrl });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ anthropic: SIGN_IN }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "anthropic" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const newRoom = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const askingRoom = newRoom("Asking Room");
	const consultedRoom = newRoom("Consulted Room");
	roomModels.writeRoomModels(askingRoom, { conversation: ON_SIGN_IN });
	roomModels.writeRoomModels(consultedRoom, { conversation: ON_SIGN_IN });
	// A note for the memory ask to find.
	{
		const l1bPath = path.join(agentsRoot, consultedRoom, "L1b", "current.md");
		const text = fs.readFileSync(l1bPath, "utf-8");
		const active = /^##\s+Active Items\s*$/m.exec(text)!;
		fs.writeFileSync(l1bPath, `${text.slice(0, active.index)}### Renewals\n\n<!-- e: id=m-0201 kind=fact saved=2026-09-01 -->\n- The Nordwind contract renews in May.\n\n${text.slice(active.index)}`, "utf-8");
	}

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_CLAUDE_CODE: claude.file, PI_CACHE_RETENTION: "long" }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");
	// Ask your rooms still answers on the memory row; a consult runs on the room's chat model.
	const memoryPick = await api(`/api/persistent-agents/${consultedRoom}/models`, { method: "PUT", body: JSON.stringify({ memory: ON_SIGN_IN }) });
	assert(memoryPick.status === 200, `the consulted room's memory row is ${ON_SIGN_IN.model}, got ${memoryPick.status} ${JSON.stringify(memoryPick.body)}`);

	// A chat turn in the asking room, over its socket.
	const conversationId = "c_cache_0001";
	const opened = await api(`/api/persistent-agents/${askingRoom}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "home", items: [] }) });
	assert(opened.status === 200, `the conversation opens, got ${opened.status} ${JSON.stringify(opened.body)}`);
	const frames: any[] = [];
	const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${askingRoom}&conversationId=${conversationId}`, { headers: { ...SMOKE_AUTH_HEADERS } });
	socket.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch {} });
	await new Promise<void>((resolve, reject) => { socket.addEventListener("open", () => resolve()); socket.addEventListener("error", () => reject(new Error("websocket failed to connect"))); });
	try {
		await waitUntil(() => frames.some((frame) => frame.type === "ready"), "ready frame");
		const beforeTurn = requests.length;
		socket.send(JSON.stringify({ type: "prompt", text: "A question in the room." }));
		await waitUntil(async () => requests.length > beforeTurn && (await api(`/api/persistent-agents/${askingRoom}/status`)).body?.activeThread?.inFlight === false, "the chat turn settled");
		const turnMarks = cacheMarks(requests[beforeTurn]!);
		assert(turnMarks.length > 0 && turnMarks.every((mark) => mark.ttl === "1h"), `a chat turn on the Claude sign-in asks for the one-hour cache under PI_CACHE_RETENTION=long, got ${JSON.stringify(turnMarks)}`);
		pass("PI_CACHE_RETENTION=long still gives a chat turn on the Claude sign-in the one-hour cache");

		// A consult from the room's socket.
		const beforeSocketConsult = requests.length;
		socket.send(JSON.stringify({ type: "consult", consultId: "k_cache_0001", targetRoomId: consultedRoom, question: CONSULT_QUESTION }));
		await waitUntil(() => frames.some((frame) => (frame.type === "consult_end" || frame.type === "consult_error") && frame.consultId === "k_cache_0001"), "the socket's consult ended");
		const socketEnd = frames.find((frame) => frame.consultId === "k_cache_0001" && (frame.type === "consult_end" || frame.type === "consult_error"));
		assert(socketEnd.type === "consult_end", `the socket's consult answers, got ${JSON.stringify(socketEnd)}`);
		const socketConsult = requests.slice(beforeSocketConsult);
		assert(socketConsult.length === 1 && socketConsult[0]!.includes(CONSULT_QUESTION), `the socket's consult sends one request, got ${socketConsult.length}`);
		assert(cacheMarks(socketConsult[0]!).length === 0, `a consult from the room's socket asks for no prompt cache, got ${JSON.stringify(cacheMarks(socketConsult[0]!))}`);
		pass("a consult from the room's socket goes out with no cache marks");
	} finally {
		socket.close();
	}

	// A consult from the route.
	const beforeRouteConsult = requests.length;
	const consulted = await api(`/api/persistent-agents/${consultedRoom}/consult`, { method: "POST", body: JSON.stringify({ question: CONSULT_QUESTION, fromRoomId: askingRoom }) });
	assert(consulted.status === 200 && String(consulted.body?.answerMarkdown ?? "").startsWith("Answer from"), `the route's consult answers, got ${consulted.status} ${JSON.stringify(consulted.body)}`);
	const routeConsult = requests.slice(beforeRouteConsult);
	assert(routeConsult.length === 1 && routeConsult[0]!.includes(CONSULT_QUESTION), `the route's consult sends one request, got ${routeConsult.length}`);
	assert(cacheMarks(routeConsult[0]!).length === 0, `a consult from the route asks for no prompt cache, got ${JSON.stringify(cacheMarks(routeConsult[0]!))}`);
	pass("a consult from the route goes out with no cache marks");

	// A memory ask on the consulted room.
	const beforeAsk = requests.length;
	const asked = await api("/api/memory/ask", { method: "POST", body: JSON.stringify({ question: CONSULT_QUESTION, rooms: [consultedRoom] }) });
	assert(asked.status === 200 && asked.body?.ok === true, `the memory ask answers, got ${asked.status} ${JSON.stringify(asked.body)}`);
	const askSent = requests.slice(beforeAsk);
	assert(askSent.length === 1 && askSent[0]!.includes("Nordwind"), `the memory ask sends one request with the room's note, got ${askSent.length}`);
	assert(cacheMarks(askSent[0]!).length === 0, `a memory ask asks for no prompt cache, got ${JSON.stringify(cacheMarks(askSent[0]!))}`);
	pass("a memory ask goes out with no cache marks");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	await stopSmokeServer(server);
	endpoint.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

// --- The OpenAI Responses request ----------------------------------------------------

{
	const { getModel, streamSimple } = await import("@exxeta/exxperts-ai");
	const sent = async (modelId: string, cacheRetention?: "short" | "long"): Promise<Record<string, unknown>> => {
		let payload: Record<string, unknown> | undefined;
		const stream = streamSimple(getModel("openai", modelId as any), { messages: [{ role: "user", content: "Hello.", timestamp: Date.now() }] }, {
			apiKey: "synthetic-openai-key",
			sessionId: "s_cache_policy",
			...(cacheRetention ? { cacheRetention } : {}),
			// The request is read here and never sent.
			onPayload: (params) => {
				payload = params as Record<string, unknown>;
				throw new Error("read, not sent");
			},
		});
		for await (const _ of stream);
		assert(payload, `the ${modelId} request was built`);
		return payload;
	};
	process.env.PI_CACHE_RETENTION = "long";
	assert((await sent("gpt-5.5", "long")).prompt_cache_retention === "24h", "GPT-5.5 asked for long is sent the 24-hour lifetime it accepts");
	for (const modelId of ["gpt-6.1-sol", "gpt-6-luna", "gpt-5.6-terra", "gpt-daybreak-blue-latest"]) {
		const asked = await sent(modelId, "long");
		assert(!("prompt_cache_retention" in asked && asked.prompt_cache_retention !== undefined) && !("prompt_cache_options" in asked), `${modelId} asked for long keeps its 30-minute default, got ${JSON.stringify({ retention: asked.prompt_cache_retention, options: asked.prompt_cache_options })}`);
		assert((await sent(modelId)).prompt_cache_retention === undefined, `${modelId} with PI_CACHE_RETENTION=long and no lifetime of its own keeps its default too`);
		assert(asked.prompt_cache_key === "s_cache_policy", `${modelId} still sends its cache key`);
	}
	delete process.env.PI_CACHE_RETENTION;
	pass("an OpenAI Responses request sends GPT-5.5 the 24-hour lifetime and never asks a model that charges for cache writes (GPT-5.6 and later, and their aliases) for one");
}

// --- The policy's table ----------------------------------------------------------------

{
	const { CALL_KINDS, MEMORY_CALL_KINDS, callCacheRetention } = await import("../src/memory-call-cache.js");
	const { getModel } = await import("@exxeta/exxperts-ai");
	const catalogued = (provider: string, id: string) => {
		const model = getModel(provider as any, id as any);
		assert(model, `${provider}/${id} is in the catalogue`);
		return model;
	};
	const ON = {
		"Anthropic key": catalogued("anthropic-api-key", "claude-opus-5-5"),
		"Claude sign-in": catalogued("anthropic", "claude-opus-5-5"),
		"OpenAI key, GPT-5.5": catalogued("openai", "gpt-5.5"),
		"OpenAI key, GPT-6.1 Sol": catalogued("openai", "gpt-6.1-sol"),
		"OpenAI key, GPT-6 Luna": catalogued("openai", "gpt-6-luna"),
		"OpenAI key, GPT-5.6 Terra": catalogued("openai", "gpt-5.6-terra"),
		"OpenAI key, a GPT alias that charges for writes": catalogued("openai", "gpt-daybreak-blue-latest"),
		"ChatGPT sign-in": catalogued("openai-codex", "gpt-6.1-sol"),
		Copilot: catalogued("github-copilot", "claude-sonnet-5.5"),
		"a gateway": { provider: "company-gateway", id: "claude-opus-5-5", cost: { cacheWrite: 0 } },
		Bedrock: catalogued("amazon-bedrock", "anthropic.claude-opus-5-5"),
	};
	const LONG_PAYS = new Set<string>(["Anthropic key", "Claude sign-in", "OpenAI key, GPT-5.5", "Bedrock"]);
	const CONVERSATION_KINDS = new Set<string>(["chat", "scheduled"]);
	const ONE_SHOT_KINDS = new Set<string>(["consult", "memory-ask"]);
	assert(CALL_KINDS.length === 15 && MEMORY_CALL_KINDS.length === 10, "fifteen kinds of call: chat, scheduled, consult, memory ask, a question on the side and the ten Memory model calls, a shortening's summary among them");
	assert((MEMORY_CALL_KINDS as readonly string[]).includes("chat-learn") && callCacheRetention("chat-learn", ON["Anthropic key"]) === "none", "a learn is a Memory model call and asks for no cache");
	const table = (expected: (kind: string, on: string) => string, label: string) => {
		// Follow-ups on the side of a chat read what the first one sent, whatever is set; a pause of an hour is another question.
		const others = expected;
		expected = (kind, on) => (kind === "side-chat" ? "short" : others(kind, on));
		for (const kind of CALL_KINDS) {
			for (const [on, model] of Object.entries(ON)) {
				const got = callCacheRetention(kind, model);
				assert(got === expected(kind, on), `${label}: ${kind} on ${on} asks for ${expected(kind, on)}, got ${got}`);
			}
		}
	};

	delete process.env.PI_CACHE_RETENTION;
	delete process.env.EXXPERTS_MEMORY_CACHE_RETENTION;
	table((kind) => (CONVERSATION_KINDS.has(kind) ? "short" : "none"), "nothing set");
	pass("with nothing set, chat and scheduled runs ask for the short cache on every provider, consult, memory ask and every Memory model call for none");

	process.env.PI_CACHE_RETENTION = "long";
	table((kind, on) => (CONVERSATION_KINDS.has(kind) ? (LONG_PAYS.has(on) ? "long" : "short") : "none"), "PI_CACHE_RETENTION=long");
	pass("PI_CACHE_RETENTION=long asks for long only where it pays (Anthropic key and sign-in, Bedrock, GPT-5.5), never on GPT-5.6 and later, the ChatGPT sign-in, Copilot or a gateway; consult, memory ask and Memory calls stay at none");
	delete process.env.PI_CACHE_RETENTION;

	process.env.EXXPERTS_MEMORY_CACHE_RETENTION = "long";
	table((kind, on) => (CONVERSATION_KINDS.has(kind) ? "short" : ONE_SHOT_KINDS.has(kind) ? "none" : LONG_PAYS.has(on) ? "long" : "short"), "EXXPERTS_MEMORY_CACHE_RETENTION=long");
	pass("EXXPERTS_MEMORY_CACHE_RETENTION=long sets every Memory model call, and only where long pays");

	process.env.EXXPERTS_MEMORY_CACHE_RETENTION = "remember-part=long, fold=short, probe=forever";
	const claude = ON["Claude sign-in"];
	assert(callCacheRetention("remember-part", claude) === "long" && callCacheRetention("fold", claude) === "short", "kinds named by name get their own value");
	assert(callCacheRetention("probe", claude) === "none" && callCacheRetention("remember-final", claude) === "none", "an unknown value, or a kind not named, keeps its own");
	assert(callCacheRetention("remember-part", ON.Copilot) === "short", "a kind named long stays short on Copilot");
	delete process.env.EXXPERTS_MEMORY_CACHE_RETENTION;
	pass("Memory model calls by name, an unknown value ignored");
}

// --- The chat's own cache ----------------------------------------------------------------

{
	const { asksForHour, readChatCache, resultsAgedAsOf } = await import("../src/chat-cache.js");
	const { getModel } = await import("@exxeta/exxperts-ai");
	const MINUTE = 60_000;
	const model = (provider: string, id: string) => getModel(provider as any, id as any) as any;
	const claude = model("anthropic", "claude-opus-5-5");
	const entry = (role: string, minute: number, extra: object = {}) => ({ type: "message", message: { role, timestamp: minute * MINUTE, content: [], ...extra } });
	/** A chat with a call at each of these minutes: the first prompt is `size` tokens, each later one 600 longer, the rest read from the cache. */
	const chat = (on: any, minutes: number[], { hour = false, size = 30_000 } = {}) => minutes.flatMap((minute, n) => {
		const cacheWrite = n ? 600 : size;
		return [entry("user", minute), entry("assistant", minute, { provider: on.provider, model: on.id, usage: { input: 0, cacheRead: n ? size + (n - 1) * 600 : 0, cacheWrite, cacheWrite1h: hour ? cacheWrite : 0 } })];
	});
	const asks = (on: any, branch: ReturnType<typeof chat>, minute: number) => asksForHour(readChatCache(branch, on), on, minute * MINUTE);

	for (const [on, at, asked] of [
		["the Claude sign-in", claude, true],
		["the Anthropic key", model("anthropic-api-key", "claude-opus-5-5"), true],
		["Claude at another address", { ...claude, baseUrl: "https://proxy.example" }, false],
		["Claude at an address that only begins like Anthropic's", { ...claude, baseUrl: "https://api.anthropic.com.proxy.example" }, false],
		["Claude that says it has no such cache", { ...claude, compat: { supportsLongCacheRetention: false } }, false],
		["Bedrock", model("amazon-bedrock", "anthropic.claude-opus-5-5"), false],
		["Copilot", model("github-copilot", "claude-sonnet-5.5"), false],
		["the ChatGPT sign-in", model("openai-codex", "gpt-6.1-sol"), false],
		["the OpenAI key", model("openai", "gpt-6.1-sol"), false],
		["the OpenAI key, free writes", model("openai", "gpt-5.5"), false],
		["a gateway", { provider: "company-gateway", id: "claude-opus-5-5", baseUrl: "https://gateway.example/v1", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }, false],
	] as const) assert(asks(at, chat(at, [0, 1, 2]), 22) === asked, `after a coffee, ${on} is ${asked ? "" : "not "}asked for the hour`);
	pass("after a coffee a chat asks Claude for the hour, on the sign-in and the key at Anthropic's own address; every other provider, and one that doesn't say, is asked for what it was");

	assert(!asks(claude, [], 0), "a first message asks for the usual cache");
	assert(!asks(claude, chat(claude, [0, 1, 2]), 4), "a warm chat keeps the cache it has");
	assert(asks(claude, chat(claude, [0, 1], { hour: true }), 40), "a chat kept for an hour keeps it while it is warm");
	assert(!asks(claude, chat(claude, [0, 300, 700]), 1_100), "a chat asked now and then never asks for the hour");
	pass("the hour is begun only when the cache is cold and the chat's calls would have cost less with it");

	// At $3 more per million tokens, 20 cents is a chat of 66,000.
	assert(asks(claude, chat(claude, [0, 1, 2], { size: 60_000 }), 22), "the hour's extra price within 20 cents: asked for");
	assert(!asks(claude, chat(claude, [0, 1, 2], { size: 70_000 }), 22), "above 20 cents with nothing saved: not asked for");
	const saved = [...chat(claude, [0, 20, 40, 60], { hour: true, size: 60_000 }), ...chat(claude, [130], { size: 70_000 })];
	assert(asks(claude, saved, 150), "above 20 cents, but less than the chat has saved: asked for");
	pass("an hour's extra price never goes more than 20 cents past what the chat has saved");

	// 12 cents spent on an hour for a chat of 40,000. After the next break it is read again, unless the request begins
	// with other tools: then all of it is written again, as the usual cache writes it, and the hour costs 12 cents more.
	const keptHour = [...chat(claude, [0, 1, 2], { size: 40_000 }), entry("user", 22), entry("assistant", 22, { provider: claude.provider, model: claude.id, usage: { input: 0, cacheRead: 0, cacheWrite: 41_200, cacheWrite1h: 41_200 } })];
	assert(asksForHour(readChatCache(keptHour, claude), claude, 42 * MINUTE), "a chat kept for the hour, read again after a break: asked for");
	assert(!asksForHour(readChatCache(keptHour, claude), claude, 42 * MINUTE, 0, true), "the same chat with other tools, so written again whole: not asked for");
	pass("a request that begins anew counts nothing it would have read");

	// Haiku 5.5 costs five times as much for a request over 100,000 tokens, but what a chat asks for stays as it was: the
	// same as at the price of a request under that size.
	const haiku = model("anthropic", "claude-haiku-5-5");
	const { input, output, cacheRead, cacheWrite } = haiku.cost;
	const flatHaiku = { ...haiku, cost: { input, output, cacheRead, cacheWrite } };
	assert(haiku.cost.longPrompt, "Haiku 5.5 has a higher price over a size");
	const long = chat(haiku, [0, 1, 2], { hour: true, size: 120_000 });
	const owedOn = (on: any) => readChatCache(long, on).owed;
	assert(owedOn(haiku) === owedOn(flatHaiku) && owedOn(haiku) > 0, `a long chat on Haiku owes what it owes at the price under the size: ${owedOn(haiku)} against ${owedOn(flatHaiku)}`);
	assert(asksForHour(readChatCache(long, haiku), haiku, 22 * MINUTE) === asksForHour(readChatCache(long, flatHaiku), flatHaiku, 22 * MINUTE), "a long chat on Haiku asks for the hour as it would at the price under the size");
	pass("a chat over the size asks for the cache it asked for before");

	// A branch as the session keeps it: the chat, a scheduled run with its mark, and another model's answer.
	const answer = (minute: number, id = "claude-opus-5-5") => entry("assistant", minute, { provider: "anthropic", model: id, usage: { input: 0, cacheRead: 100, cacheWrite: 10 } });
	const branch = [entry("user", 0), answer(0), { type: "custom", customType: "scheduled-prompt" }, entry("user", 10), answer(10), entry("user", 12), answer(12, "claude-sonnet-5-5"), entry("user", 13), answer(13)];
	assert(JSON.stringify(readChatCache(branch, claude).calls.map((call) => call.at / MINUTE)) === "[0,13]", "the calls that keep the chat's cache are its own, on this model: not a scheduled run's and not another model's");
	const agedAsOf = (list: ReturnType<typeof chat>, now: number) => resultsAgedAsOf(readChatCache(list, claude), claude, now * MINUTE)! / MINUTE;
	assert(agedAsOf(chat(claude, [0, 2, 4]), 8) === 0 && agedAsOf([...chat(claude, [0, 2]), ...chat(claude, [20, 22])], 24) === 20, "the cache in use began with the last call that found it cold");
	assert(agedAsOf(chat(claude, [0, 2]), 30) === 30 && agedAsOf(chat(claude, [0, 2], { hour: true }), 30) === 0, "after five minutes it is cold, and not within the hour it was asked for");
	const uncached = [0, 2].flatMap((minute) => [entry("user", minute), entry("assistant", minute, { provider: "anthropic", model: "claude-opus-5-5", usage: { input: 30_000 } })]);
	assert(agedAsOf(uncached, 4) === 4, "a provider that caches nothing has no warm cache to spare");
	pass("old tool results may be swapped only where the chat's cache is cold");

	// GPT-5.5 by key: cached reads a tenth of the price, writes free. A result of 10,000 is held whole while the chat's
	// cache is warm, with as much said after it; a call the provider answers without its cache bills it as input, which the usual chat sends as a note.
	const gpt = model("openai", "gpt-5.5");
	const callOn = (on: { provider: string; id: string }, minute: number, usage: object) => entry("assistant", minute, { provider: on.provider, model: on.id, usage });
	const gptCall = (minute: number, usage: object) => callOn(gpt, minute, usage);
	const read = { type: "message", message: { role: "toolResult", toolCallId: "call_1", toolName: "read_file", content: [{ type: "text", text: "The contract renews in May. ".repeat(1_430) }], timestamp: 0 } };
	const held = [entry("user", 0), gptCall(0, { input: 2_000 }), read, gptCall(0.5, { input: 10_000, cacheRead: 2_000 }), entry("user", 0.6, { content: [{ type: "text", text: "And here is what I wrote about it. ".repeat(1_200) }] }), ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11].flatMap((minute) => [entry("user", minute), gptCall(minute, { input: 10, cacheRead: 22_500 })]), entry("user", 12)];
	const owed = (usage: object) => readChatCache([...held, gptCall(12, usage)], gpt).owed;
	const missed = owed({ input: 22_510 }) - owed({ input: 10, cacheRead: 22_500 });
	assert(missed >= (0.8 * 10_000 * (gpt.cost.input - gpt.cost.cacheRead)) / 1e6, `a held result the provider bills as input counts at the input price: $${missed.toFixed(4)} more than when read`);
	pass("a held result that misses the cache counts at what it was billed");

	// Claude Opus, a chat of 40,000 with an old result of 10,000 in it, read a minute apart: swapping it writes 30,000
	// again, which reading it 70 times or so costs too. A request that begins another way writes all of it again anyway.
	const talk = (count: number) => [entry("user", 0), callOn(claude, 0, { cacheWrite: 2_000 }), read, callOn(claude, 0.5, { cacheRead: 2_000, cacheWrite: 10_000 }), entry("user", 1, { content: [{ type: "text", text: "And here is what I wrote about it. ".repeat(3_200) }] }), callOn(claude, 1, { cacheRead: 12_000, cacheWrite: 28_000 }), ...Array.from({ length: count }, (_, n) => [entry("user", 2 + n), callOn(claude, 2 + n, { cacheRead: 40_000, cacheWrite: 10 })]).flat(), entry("user", 2 + count)];
	const agedAt = (count: number, startChanged = false, swappedAt?: number) => resultsAgedAsOf(readChatCache(talk(count), claude, swappedAt), claude, (2 + count) * MINUTE, startChanged)! / MINUTE;
	assert(agedAt(12) === 0 && agedAt(30) === 0, `an old result stays whole in a warm cache: swapped as of ${agedAt(12)} and ${agedAt(30)}`);
	assert(agedAt(140) > 0, "until reading it has cost as much as swapping it would");
	assert(agedAt(12, true) === 14, "a request that begins another way swaps it at once");
	assert(agedAt(12, false, 10 * MINUTE) === 10, `and it stays swapped with the next message, not sent whole again: swapped as of ${agedAt(12, false, 10 * MINUTE)}`);
	pass("old results leave a warm cache only when that costs nothing, or once holding them has cost as much");
}

console.log("cache policy smoke passed");
