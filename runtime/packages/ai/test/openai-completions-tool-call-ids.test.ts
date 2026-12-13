import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { streamOpenAICompletions } from "../src/providers/openai-completions.js";
import type { AssistantMessage, AssistantMessageEvent, Context, Model, ToolCall, ToolResultMessage } from "../src/types.js";

// Gateways that send a tool call with no id, or the same id in every answer ("call_0"), as some OpenAI-compatible
// servers do: each call still gets an id no other call of the conversation has, and goes back under it with its result.

function buildModel(baseUrl: string): Model<"openai-completions"> {
	return {
		id: "gateway-model",
		name: "Gateway Model",
		api: "openai-completions",
		provider: "gateway-provider",
		baseUrl,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 128000,
		maxTokens: 4096,
	};
}

type ToolCallDelta = { index?: number; id?: string; type?: "function"; function?: { name?: string; arguments?: string } };

/** Answers one request with these pieces, one chunk each (tool call pieces, or a delta as it is), and returns the request body and the events. */
async function answerWith(context: Context, pieces: Array<ToolCallDelta[] | Record<string, unknown>>): Promise<{ body: string; events: AssistantMessageEvent[] }> {
	let body = "";
	const server = http.createServer(async (req, res) => {
		for await (const chunk of req) body += chunk;
		res.writeHead(200, { "content-type": "text/event-stream" });
		const base = { id: "chatcmpl-gateway", object: "chat.completion.chunk", created: 0, model: "gateway-model" };
		for (const piece of pieces) res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: Array.isArray(piece) ? { tool_calls: piece } : piece, finish_reason: null }] })}\n\n`);
		res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] })}\n\n`);
		res.write("data: [DONE]\n\n");
		res.end();
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	try {
		const { port } = server.address() as AddressInfo;
		const events: AssistantMessageEvent[] = [];
		// Each event as it was sent: its partial message changes as the stream goes on.
		for await (const event of streamOpenAICompletions(buildModel(`http://127.0.0.1:${port}`), context, { apiKey: "test-key" })) events.push(structuredClone(event));
		return { body, events };
	} finally {
		server.close();
		await once(server, "close");
	}
}

const call = (index: number, id: string | undefined, name: string, args: object): ToolCallDelta[] => [{ index, ...(id === undefined ? {} : { id }), type: "function", function: { name, arguments: JSON.stringify(args) } }];

function doneMessage(events: AssistantMessageEvent[]): AssistantMessage {
	const done = events.at(-1);
	if (done?.type !== "done") throw new Error(`expected a done event, got ${JSON.stringify(done)}`);
	return done.message;
}
const callsOf = (message: AssistantMessage) => message.content.filter((block): block is ToolCall => block.type === "toolCall");
const resultFor = (toolCall: ToolCall): ToolResultMessage => ({ role: "toolResult", toolCallId: toolCall.id, toolName: toolCall.name, content: [{ type: "text", text: `done ${toolCall.id}` }], isError: false, timestamp: 2 });
/** The calls and results a request body sends back, each as its id. */
function sentPairs(body: string): { calls: string[]; results: string[] } {
	const messages: Array<{ role: string; tool_calls?: Array<{ id: string }>; tool_call_id?: string }> = JSON.parse(body).messages;
	return { calls: messages.flatMap((message) => (message.tool_calls ?? []).map((sent) => sent.id)), results: messages.filter((message) => message.role === "tool").map((message) => String(message.tool_call_id)) };
}
const ownId = /^call_[A-Za-z0-9_]{1,58}$/;

/** The answers of one conversation, each with its pieces, then one more request; returns each answer's calls and every request's body. */
async function conversation(answers: Array<Array<ToolCallDelta[] | Record<string, unknown>>>) {
	const context: Context = { messages: [{ role: "user", content: "forget three notes", timestamp: 1 }] };
	const calls: ToolCall[][] = [];
	const bodies: string[] = [];
	for (const pieces of answers) {
		const { body, events } = await answerWith(context, pieces);
		bodies.push(body);
		const message = doneMessage(events);
		calls.push(callsOf(message));
		context.messages.push(message, ...callsOf(message).map(resultFor));
	}
	const { body } = await answerWith(context, []);
	bodies.push(body);
	return { calls, bodies, context };
}

describe("openai-completions tool call ids", () => {
	it("gives a call sent with an empty or missing id an id of its own, which its result goes back under", async () => {
		const { calls, bodies } = await conversation([[call(0, "", "forget", { note: "a" })], [call(0, undefined, "forget", { note: "b" })]]);
		const ids = calls.flat().map((toolCall) => toolCall.id);
		expect(ids).toHaveLength(2);
		for (const id of ids) expect(id).toMatch(ownId);
		expect(new Set(ids).size).toBe(2);
		expect(sentPairs(bodies.at(-1)!)).toEqual({ calls: ids, results: ids });
	});

	it("gives a call whose id an earlier answer used an id of its own, a short one or one of 500 characters", async () => {
		for (const repeated of ["call_0", `call_${"x".repeat(495)}`]) {
			const { calls, bodies } = await conversation([0, 1, 2].map((n) => [call(0, repeated, "forget", { note: String(n) })]));
			const ids = calls.flat().map((toolCall) => toolCall.id);
			expect(ids[0]).toBe(repeated);
			expect(ids[1]).toMatch(ownId);
			expect(ids[2]).toMatch(ownId);
			expect(new Set(ids).size).toBe(3);
			expect(calls.flat().map((toolCall) => toolCall.arguments)).toEqual([{ note: "0" }, { note: "1" }, { note: "2" }]);
			// Each request sends every earlier call and its result under one id.
			expect(sentPairs(bodies[1]!)).toEqual({ calls: ids.slice(0, 1), results: ids.slice(0, 1) });
			expect(sentPairs(bodies.at(-1)!)).toEqual({ calls: ids, results: ids });
		}
	});

	it("keeps two calls sent with one id in one answer as two, each with its own arguments, the pieces of each landing in it", async () => {
		const { events } = await answerWith({ messages: [{ role: "user", content: "two", timestamp: 1 }] }, [
			[{ index: 0, id: "call_0", type: "function", function: { name: "forget", arguments: '{"note":' } }],
			[{ index: 1, id: "call_0", type: "function", function: { name: "recall", arguments: '{"query":' } }],
			[{ index: 0, id: "call_0", function: { arguments: '"a"}' } }],
			[{ index: 1, function: { arguments: '"b"}' } }],
		]);
		const calls = callsOf(doneMessage(events));
		expect(calls.map((toolCall) => [toolCall.name, toolCall.arguments])).toEqual([
			["forget", { note: "a" }],
			["recall", { query: "b" }],
		]);
		expect(calls[0]!.id).toBe("call_0");
		expect(calls[1]!.id).toMatch(ownId);
		const ends = events.filter((event): event is Extract<AssistantMessageEvent, { type: "toolcall_end" }> => event.type === "toolcall_end");
		expect(ends.map((event) => event.toolCall.id)).toEqual(calls.map((toolCall) => toolCall.id));
	});

	it("keeps a gateway's encrypted reasoning with the call it was sent for, under the call's own id", async () => {
		const reasoning = (id: string) => ({ reasoning_details: [{ type: "reasoning.encrypted", id, data: "c2VjcmV0" }] });
		const { calls, bodies } = await conversation([
			[call(0, "call_0", "forget", { note: "0" }), reasoning("call_0")],
			[call(0, "call_0", "forget", { note: "1" }), reasoning("call_0")],
		]);
		const ids = calls.flat().map((toolCall) => toolCall.id);
		const sent: Array<{ role: string; tool_calls?: Array<{ id: string }>; reasoning_details?: Array<{ id: string }> }> = JSON.parse(bodies.at(-1)!).messages;
		const answers = sent.filter((message) => message.tool_calls);
		expect(answers.map((message) => [message.tool_calls?.[0]?.id, message.reasoning_details?.map((detail) => detail.id)])).toEqual([
			[ids[0], [ids[0]]],
			[ids[1], [ids[1]]],
		]);
	});

	it("leaves a call with an ordinary id as it was: the same id, the same request bytes and the same events", async () => {
		const pieces = [
			[{ index: 0, id: "call_abc", type: "function" as const, function: { name: "forget", arguments: "" } }],
			[{ index: 0, function: { arguments: '{"note":"a"}' } }],
			[{ index: 1, id: "call_def", type: "function" as const, function: { name: "recall", arguments: '{"query":"b"}' } }],
		];
		const earlier: ToolCall = { type: "toolCall", id: "call_old", name: "recall", arguments: { query: "z" } };
		const context: Context = {
			messages: [
				{ role: "user", content: "first", timestamp: 1 },
				{ role: "assistant", content: [earlier], api: "openai-completions", provider: "gateway-provider", model: "gateway-model", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "toolUse", timestamp: 1 },
				resultFor(earlier),
				{ role: "user", content: "second", timestamp: 3 },
			],
		};
		const { body, events } = await answerWith(context, pieces);
		// The request's bytes, written out: the earlier call and its result under their own id.
		expect(body).toBe("{\"model\":\"gateway-model\",\"messages\":[{\"role\":\"user\",\"content\":\"first\"},{\"role\":\"assistant\",\"content\":null,\"tool_calls\":[{\"id\":\"call_old\",\"type\":\"function\",\"function\":{\"name\":\"recall\",\"arguments\":\"{\\\"query\\\":\\\"z\\\"}\"}}]},{\"role\":\"tool\",\"content\":\"done call_old\",\"tool_call_id\":\"call_old\"},{\"role\":\"user\",\"content\":\"second\"}],\"stream\":true,\"stream_options\":{\"include_usage\":true},\"store\":false,\"tools\":[]}");
		const calls = callsOf(doneMessage(events));
		expect(calls).toEqual([
			{ type: "toolCall", id: "call_abc", name: "forget", arguments: { note: "a" } },
			{ type: "toolCall", id: "call_def", name: "recall", arguments: { query: "b" } },
		]);
		expect(events.map((event) => event.type)).toEqual(["start", "toolcall_start", "toolcall_delta", "toolcall_delta", "toolcall_start", "toolcall_delta", "toolcall_end", "toolcall_end", "done"]);
		expect(events.flatMap((event) => (event.type === "toolcall_end" ? [event.toolCall.id] : []))).toEqual(["call_abc", "call_def"]);
		// While it streams each call already carries the server's id.
		const started = events.filter((event) => event.type === "toolcall_delta").map((event) => (event.type === "toolcall_delta" ? (event.partial.content[event.contentIndex] as ToolCall).id : ""));
		expect(started).toEqual(["call_abc", "call_abc", "call_def"]);
	});
});
