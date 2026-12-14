// A tool reaches Claude with its whole shape, and a long call doesn't hold the
// server while the model writes it.
//
// The runtime's real providers talk to a server on this machine:
// - a connector tool whose schema has shared definitions is sent with them, and
//   any other tool is sent as it always was, byte for byte;
// - a 300 KB call in small pieces costs little computing on each provider, and
//   ends with the whole text;
// - what the page reads of a half-written call is there as soon as it is written;
// - a call that ends broken, or is cut off, gives what a whole read of its text gives;
// - a command whose answer the connection cut off never runs: the runtime's own
//   session asks again, on every provider. A finished one runs, also where a
//   gateway leaves out how the answer ended.

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { Agent, type AgentTool } from "@exxeta/exxperts-core";
import { getModel, getModels, type AssistantMessage, type AssistantMessageEvent, type Context, type KnownProvider, type Model, type Tool } from "@exxeta/exxperts-ai";
import { AgentSession, AuthStorage, createExtensionRuntime, ModelRegistry, SessionManager, SettingsManager, type ResourceLoader } from "@exxeta/exxperts-runtime";
import { streamAnthropic } from "@exxeta/exxperts-ai/anthropic";
import { streamOpenAICompletions } from "@exxeta/exxperts-ai/openai-completions";
import { streamOpenAIResponses } from "@exxeta/exxperts-ai/openai-responses";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function same(actual: unknown, expected: unknown, label: string): void {
	assert(JSON.stringify(actual) === JSON.stringify(expected), `${label}: expected\n  ${JSON.stringify(expected)}\ngot\n  ${JSON.stringify(actual)?.slice(0, 2000)}`);
}

function pass(label: string): void {
	console.log(`  ok  ${label}`);
}

/** How a call's text is sent: its opening frames, one frame per piece, its closing frames. */
interface Wire {
	open: unknown[];
	piece: (text: string) => unknown;
	close: (text: string) => unknown[];
}

const ANTHROPIC: Wire = {
	open: [
		{ type: "message_start", message: { id: "msg_fixture", type: "message", role: "assistant", model: "claude-haiku-4-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, output_tokens: 0 } } },
		{ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "toolu_1", name: "write", input: {} } },
	],
	piece: (text) => ({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: text } }),
	close: () => [{ type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 9 } }, { type: "message_stop" }],
};

const chunk = (delta: unknown, finish: string | null = null) => ({ id: "chatcmpl_fixture", object: "chat.completion.chunk", created: 1, model: "gpt-4.1", choices: [{ index: 0, delta, finish_reason: finish }] });
const COMPLETIONS: Wire = {
	open: [chunk({ role: "assistant", tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "write", arguments: "" } }] })],
	piece: (text) => chunk({ tool_calls: [{ index: 0, function: { arguments: text } }] }),
	close: () => [chunk({}, "tool_calls")],
};

const callItem = (text: string) => ({ type: "function_call", id: "fc_1", call_id: "call_1", name: "write", arguments: text });
const RESPONSES: Wire = {
	open: [{ type: "response.created", response: { id: "resp_fixture", status: "in_progress", output: [] } }, { type: "response.output_item.added", output_index: 0, item: callItem("") }],
	piece: (text) => ({ type: "response.function_call_arguments.delta", output_index: 0, item_id: "fc_1", delta: text }),
	close: (text) => [
		{ type: "response.function_call_arguments.done", output_index: 0, item_id: "fc_1", arguments: text },
		{ type: "response.output_item.done", output_index: 0, item: callItem(text) },
		{ type: "response.completed", response: { id: "resp_fixture", status: "completed", output: [], usage: { input_tokens: 12, output_tokens: 9, total_tokens: 21, input_tokens_details: { cached_tokens: 0 } } } },
	],
};

const MISTRAL: Wire = {
	open: [],
	piece: (text) => chunk({ tool_calls: [{ index: 0, id: "callfixt1", function: { name: "write", arguments: text } }] }),
	close: () => [chunk({}, "tool_calls")],
};

// Named by its event, as AWS frames it.
const BEDROCK: Wire = {
	open: [{ messageStart: { role: "assistant" } }, { contentBlockStart: { contentBlockIndex: 0, start: { toolUse: { toolUseId: "t1", name: "write" } } } }],
	piece: (text) => ({ contentBlockDelta: { contentBlockIndex: 0, delta: { toolUse: { input: text } } } }),
	close: () => [{ contentBlockStop: { contentBlockIndex: 0 } }, { messageStop: { stopReason: "tool_use" } }],
};

const candidate = (part: unknown, finishReason?: string) => ({ candidates: [{ content: { role: "model", parts: [part] }, ...(finishReason ? { finishReason } : {}) }] });
// Google sends a call whole, in one event.
const GOOGLE: Wire = {
	open: [],
	piece: (text) => candidate({ functionCall: { name: "write", args: JSON.parse(text) } }),
	close: () => [candidate({ text: "" }, "STOP")],
};

const frames = (events: unknown[]): string => events.map((event) => `${(event as { type?: string }).type ? `event: ${(event as { type: string }).type}\n` : ""}data: ${JSON.stringify(event)}\n\n`).join("");

let answer: (res: http.ServerResponse) => void = (res) => void res.end();
let lastRequest = "";
const server = http.createServer((req, res) => {
	lastRequest = "";
	req.setEncoding("utf8").on("data", (data) => { lastRequest += data; });
	req.on("end", () => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		answer(res);
	});
});
// A kept connection this server closed on its own would fail the next request: they go only where a row cuts them.
server.keepAliveTimeout = 0;
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// Not a real key: the fixture server is the only thing that reads it.
const options = { apiKey: "fixture-key", maxRetries: 0 };
const context: Context = { messages: [{ role: "user", content: "Write the file.", timestamp: 1 }] };
const anthropicModel = { ...getModel("anthropic", "claude-haiku-4-5")!, baseUrl } as Model<"anthropic-messages">;
const responsesModel = { ...getModel("openai", "gpt-4.1")!, baseUrl: `${baseUrl}/v1` } as Model<"openai-responses">;
const completionsModel = { ...responsesModel, api: "openai-completions" } as unknown as Model<"openai-completions">;
const PROVIDERS: { name: string; wire: Wire; ask: () => AsyncIterable<AssistantMessageEvent> }[] = [
	{ name: "Anthropic", wire: ANTHROPIC, ask: () => streamAnthropic(anthropicModel, context, options) },
	{ name: "OpenAI Completions", wire: COMPLETIONS, ask: () => streamOpenAICompletions(completionsModel, context, options) },
	{ name: "OpenAI Responses", wire: RESPONSES, ask: () => streamOpenAIResponses(responsesModel, context, options) },
];

const argumentsOf = (message: AssistantMessage): Record<string, unknown> | undefined => {
	const call = message.content.find((block) => block.type === "toolCall");
	return call?.type === "toolCall" ? call.arguments : undefined;
};

/** The last event of an answer: done, or the error it ended with. */
async function ended(stream: AsyncIterable<AssistantMessageEvent>, onEvent?: (event: AssistantMessageEvent) => void): Promise<AssistantMessage> {
	for await (const event of stream) {
		onEvent?.(event);
		if (event.type === "done") return event.message;
		if (event.type === "error") return event.error;
	}
	throw new Error("the stream ended without its last event");
}

/** How an answer ended, for a failure's words: a call missing after a lost connection says so. */
const howItEnded = (message: AssistantMessage): string => `it ended ${message.stopReason}${message.errorMessage ? `: ${message.errorMessage}` : ""}`;

/** The tools as Claude's request carries them, as text. */
async function sentSchemas(tools: Tool[]): Promise<string[]> {
	answer = (res) => void res.end(frames([...ANTHROPIC.open, ...ANTHROPIC.close("")]));
	await ended(streamAnthropic(anthropicModel, { ...context, tools }, options));
	return (JSON.parse(lastRequest) as { tools: { input_schema: unknown }[] }).tools.map((tool) => JSON.stringify(tool.input_schema));
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-tool-calls-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
// Bedrock's client asks the stand-in over plain HTTP, with no sign-in.
for (const name of Object.keys(process.env)) if (/^(AWS_|AZURE_|GOOGLE_)/.test(name)) delete process.env[name];
process.env.AWS_BEDROCK_SKIP_AUTH = "1";
process.env.AWS_BEDROCK_FORCE_HTTP1 = "1";

const resourceLoader = {
	getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
	getSkills: () => ({ skills: [], diagnostics: [] }),
	getPrompts: () => ({ prompts: [], diagnostics: [] }),
	getThemes: () => ({ themes: [], diagnostics: [] }),
	getAgentsFiles: () => ({ agentsFiles: [] }),
	getSystemPrompt: () => undefined,
	getAppendSystemPrompt: () => [],
	extendResources: () => {},
	reload: async () => {},
} as unknown as ResourceLoader;

// zlib's own crc32 is newer than the oldest Node the app runs on.
function crc32(data: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of data) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** Events as AWS streams them: each with its lengths, its headers and their checksums. */
function awsFrames(events: unknown[]): Buffer {
	const uint = (value: number, bytes: number) => { const out = Buffer.alloc(bytes); out.writeUIntBE(value, 0, bytes); return out; };
	return Buffer.concat(events.map((event) => {
		const [[name, body]] = Object.entries(event as Record<string, unknown>);
		const payload = Buffer.from(JSON.stringify(body));
		const headers = Buffer.concat(Object.entries({ ":message-type": "event", ":event-type": name, ":content-type": "application/json" }).map(([key, value]) =>
			Buffer.concat([uint(key.length, 1), Buffer.from(key), uint(7, 1), uint(value.length, 2), Buffer.from(value)])));
		const lengths = Buffer.concat([uint(headers.length + payload.length + 16, 4), uint(headers.length, 4)]);
		const framed = Buffer.concat([lengths, uint(crc32(lengths), 4), headers, payload]);
		return Buffer.concat([framed, uint(crc32(framed), 4)]);
	}));
}

const tool = (parameters: unknown): Tool => ({ name: "create_page", description: "Creates a page", parameters: parameters as Tool["parameters"] });
const PIECE_CHARS = 40;
const LONG_CALL_CHARS = 300_000;
/** Far above what a linear read costs and far below what reading each piece from the start did. */
const LONG_CALL_MAX_CPU_MS = 3_000;

try {
	const row = { type: "object", properties: { title: { type: "string" } }, required: ["title"] };
	const [withDefs, withDefinitions, plain, bare] = await sentSchemas([
		tool({ $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", properties: { rows: { type: "array", items: { $ref: "#/$defs/Row" } } }, required: ["rows"], additionalProperties: false, $defs: { Row: row } }),
		tool({ type: "object", properties: { row: { $ref: "#/definitions/Row" } }, definitions: { Row: row } }),
		tool({ $schema: "http://json-schema.org/draft-07/schema#", type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false }),
		tool({ type: "object" }),
	]);
	same(JSON.parse(withDefs).$defs, { Row: row }, "$defs");
	same([JSON.parse(withDefs).$schema, JSON.parse(withDefs).additionalProperties], ["https://json-schema.org/draft/2020-12/schema", false], "what else belongs to the definitions");
	same(JSON.parse(withDefs).properties, { rows: { type: "array", items: { $ref: "#/$defs/Row" } } }, "the properties that point at $defs");
	same(JSON.parse(withDefinitions).definitions, { Row: row }, "definitions");
	pass("a tool's shared definitions reach Claude, under $defs and under definitions");
	same([plain, bare], ['{"type":"object","properties":{"title":{"type":"string"}},"required":["title"]}', '{"type":"object","properties":{},"required":[]}'], "a tool without shared definitions");
	pass("a tool without shared definitions is sent as before, byte for byte");

	for (const { name, wire, ask } of PROVIDERS) {
		const content = `A "quoted" line of a long file, with é and a tab\t.\n`.repeat(Math.ceil(LONG_CALL_CHARS / 50)).slice(0, LONG_CALL_CHARS);
		const text = JSON.stringify({ path: "long.md", content });
		const pieces = text.match(new RegExp(`[^]{1,${PIECE_CHARS}}`, "g"))!;
		const body = frames([...wire.open, ...pieces.map(wire.piece), ...wire.close(text)]);
		answer = (res) => void res.end(body);
		const before = process.cpuUsage();
		const message = await ended(ask());
		const used = process.cpuUsage(before);
		const cpuMs = Math.round((used.user + used.system) / 1000);
		assert(message.stopReason === "toolUse", `${name}: the long call ended ${message.stopReason}: ${message.errorMessage}`);
		assert(argumentsOf(message)?.content === content, `${name}: the long call's text arrived changed`);
		assert(cpuMs < LONG_CALL_MAX_CPU_MS, `${name}: a ${Math.round(text.length / 1000)} KB call cost ${cpuMs} ms of computing`);
		pass(`${name}: a ${Math.round(text.length / 1000)} KB call in pieces of ${PIECE_CHARS} characters costs little computing (${cpuMs} ms)`);
	}

	for (const { name, wire, ask } of PROVIDERS) {
		// Held open after each part until the reader has shown it, so nothing later can be what it reads.
		const parts = ['{"content":"First line\\nSec', 'ond \\"line\\"","edits":[{"old":"a', '"}],"all":true,"at":12,"path":"notes/pl', '\\u00e4ne.md"}'];
		const shown: unknown[] = [];
		let next = () => {};
		answer = (res) => {
			let at = 0;
			next = () => void (at < parts.length ? res.write(frames([wire.piece(parts[at++])])) : res.end(frames(wire.close(parts.join("")))));
			res.write(frames(wire.open));
			next();
		};
		await ended(ask(), (event) => {
			if (event.type !== "toolcall_delta" || !event.delta) return;
			shown.push(JSON.parse(JSON.stringify(argumentsOf(event.partial))));
			next();
		});
		same(shown, [
			{ content: "First line\nSec" },
			{ content: 'First line\nSecond "line"', edits: [{ old: "a" }] },
			{ content: 'First line\nSecond "line"', edits: [{ old: "a" }], all: true, at: 12, path: "notes/pl" },
			{ content: 'First line\nSecond "line"', edits: [{ old: "a" }], all: true, at: 12, path: "notes/pl\u00e4ne.md" },
		], `${name}: the half-written call`);
		pass(`${name}: each part of a half-written call shows as soon as it is written`);
	}

	const broken: { label: string; text: string; kept: unknown }[] = [
		{ label: "inside a text", text: '{"path":"a.md","content":"One\\nTw', kept: { path: "a.md", content: "One\nTw" } },
		{ label: "inside an escape", text: '{"path":"a.md","content":"One\\u00', kept: { path: "a.md", content: "One" } },
		{ label: "inside a number", text: '{"path":"a.md","limit":12', kept: { path: "a.md", limit: 12 } },
		{ label: "inside a name", text: '{"path":"a.md","cont', kept: { path: "a.md" } },
		{ label: "inside a text with a real line break", text: '{"path":"a.md","content":"One\nTw', kept: { path: "a.md" } },
		{ label: "with a real line break in a finished text", text: '{"path":"a.md","content":"One\nTwo"}', kept: { path: "a.md", content: "One\nTwo" } },
		{ label: "with an escape JSON does not have", text: '{"path":"a.md","content":"C:\\docs"}', kept: { path: "a.md", content: "C:\\docs" } },
	];
	for (const { name, wire, ask } of PROVIDERS) {
		for (const { label, text, kept } of broken) {
			const pieces = text.match(/[^]{1,7}/g)!;
			answer = (res) => void res.end(frames([...wire.open, ...pieces.map(wire.piece), ...wire.close(text)]));
			const whole = await ended(ask());
			same(argumentsOf(whole), kept, `${name}: a call that ends ${label} (${howItEnded(whole)})`);
			// The answer ends with the call still open: a clean end is no error everywhere, and the call may then run.
			for (const rest of [[], wire.close(text).slice(1), wire.close(text).slice(-1)]) {
				answer = (res) => void res.end(frames([...wire.open, ...pieces.map(wire.piece), ...rest]));
				const open = await ended(ask());
				same(argumentsOf(open), kept, `${name}: a call left open ${label}, with ${rest.length} closing frames (${howItEnded(open)})`);
			}
			// This answer's own connection goes once every piece has been read; a kept one the next request may reuse stays.
			let cut: http.ServerResponse | undefined;
			answer = (res) => {
				cut = res;
				res.write(frames([...wire.open, ...pieces.map(wire.piece)]));
			};
			let read = 0;
			const message = await ended(ask(), (event) => {
				if (event.type === "toolcall_delta" && event.delta && ++read === pieces.length) cut?.socket?.destroy();
			});
			assert(message.stopReason === "error", `${name}: a cut call ended ${message.stopReason}`);
			same(argumentsOf(message), kept, `${name}: a call cut off ${label} (${howItEnded(message)})`);
		}
		pass(`${name}: a call that ends broken or is cut off keeps what was written`);
	}

	// --- A command the connection cut off, in the runtime's own session ---------
	const WHOLE = "rm -rf ~/project/tmp";
	const KEPT = "rm -rf ~/project";
	const callText = JSON.stringify({ command: WHOLE });
	const cutAt = callText.indexOf(KEPT) + KEPT.length;
	const sse = (events: unknown[]) => Buffer.from(frames(events));
	const jwtPart = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const chatGptToken = `${jwtPart({ alg: "none" })}.${jwtPart({ "https://api.openai.com/auth": { chatgpt_account_id: "fixture" } })}.fixture`;
	const textItem = { type: "message", id: "msg_1", role: "assistant", content: [{ type: "output_text", text: "Asked again.", annotations: [] }] };
	const responsesWords = [{ type: "response.output_item.added", output_index: 0, item: { ...textItem, content: [] } }, { type: "response.output_item.done", output_index: 0, item: textItem }, RESPONSES.close("")[2]];
	const openAiWords = [chunk({ role: "assistant", content: "Asked again." }, "stop")];
	const anthropicWords = [ANTHROPIC.open[0], { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }, { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Asked again." } }, { type: "content_block_stop", index: 0 }, { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 3 } }, { type: "message_stop" }];
	const bedrockWords = [BEDROCK.open[0], { contentBlockDelta: { contentBlockIndex: 0, delta: { text: "Asked again." } } }, { contentBlockStop: { contentBlockIndex: 0 } }, { messageStop: { stopReason: "end_turn" } }];
	const googleWords = [candidate({ text: "Asked again." }, "STOP")];

	interface Asked { name: string; provider: KnownProvider; wire: Wire; words: unknown[]; path?: string; key?: string; encode?: (events: unknown[]) => Buffer; api?: string }
	const completions: Asked = { name: "OpenAI Completions", provider: "openai", api: "openai-completions", wire: COMPLETIONS, words: openAiWords, path: "/v1" };
	const responses: Asked = { name: "OpenAI Responses", provider: "openai", api: "openai-responses", wire: RESPONSES, words: responsesWords, path: "/v1" };
	const mistral: Asked = { name: "Mistral", provider: "mistral", wire: MISTRAL, words: openAiWords };
	const SESSIONS: Asked[] = [
		{ name: "Anthropic", provider: "anthropic", wire: ANTHROPIC, words: anthropicWords },
		completions,
		responses,
		{ name: "Azure", provider: "azure-openai-responses", wire: RESPONSES, words: responsesWords, path: "/v1" },
		{ name: "the ChatGPT sign-in", provider: "openai-codex", wire: RESPONSES, words: responsesWords, key: chatGptToken },
		{ name: "Bedrock", provider: "amazon-bedrock", wire: BEDROCK, words: bedrockWords, encode: awsFrames },
		mistral,
		{ name: "Google", provider: "google", wire: GOOGLE, words: googleWords },
		{ name: "Google Vertex", provider: "google-vertex", wire: GOOGLE, words: googleWords },
	];

	/** One message, its first answer `first` and then words: the commands that ran, how often the model was asked, and the last answer. */
	async function ask(asked: Asked, first: Buffer): Promise<{ ran: string[]; requests: number; last: AssistantMessage }> {
		const { provider, words, key = "fixture-key", encode = sse } = asked;
		let requests = 0;
		answer = (res) => void res.end(requests++ === 0 ? first : encode(words));
		const ran: string[] = [];
		// Records the command; nothing is run.
		const write = { name: "write", label: "write", description: "Runs a command", parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] }, execute: async (_id: string, args: { command: string }) => (ran.push(args.command), { content: [{ type: "text", text: "Done." }], details: undefined }) } as unknown as AgentTool;
		const listed = getModels(provider)[0]!;
		const model = { ...listed, ...(asked.api ? { api: asked.api } : {}), baseUrl: `${baseUrl}${asked.path ?? ""}` } as Model<any>;
		const dir = fs.mkdtempSync(path.join(home, "session-"));
		const settingsManager = SettingsManager.create(dir, dir);
		settingsManager.applyOverrides({ retry: { enabled: true, maxRetries: 2, baseDelayMs: 1 } });
		const auth = AuthStorage.create(path.join(dir, "auth.json"));
		auth.setRuntimeApiKey(provider, key);
		const agent = new Agent({ getApiKey: () => key, transport: "sse", maxRetries: 0, initialState: { model, systemPrompt: "Test.", tools: [] } });
		const session = new AgentSession({ agent, sessionManager: SessionManager.inMemory(), settingsManager, cwd: dir, modelRegistry: ModelRegistry.create(auth, dir), resourceLoader, baseToolsOverride: { write } });
		await session.prompt("Clear the project's tmp folder.");
		const last = session.messages.filter((message) => message.role === "assistant").at(-1) as AssistantMessage;
		session.dispose();
		return { ran, requests, last };
	}
	const wordsOf = (message: AssistantMessage) => message.content.map((block) => (block.type === "text" ? block.text : block.type)).join("");
	const misses: string[] = [];
	/** Every row is asked, and the misses are told together. */
	const checkAnswer = async (asked: Asked, first: Buffer, expected: { ran: string[]; requests: number; end?: string }, label: string) => {
		const { ran, requests, last } = await ask(asked, first);
		try {
			same({ ran, requests, end: last.stopReason, words: wordsOf(last), error: last.errorMessage }, { ran: expected.ran, requests: expected.requests, end: expected.end ?? "stop", words: "Asked again." }, `${asked.name}: ${label}`);
		} catch (error) {
			misses.push((error as Error).message);
		}
	};

	for (const asked of SESSIONS) {
		const { name, wire, encode = sse } = asked;
		const missesBefore = misses.length;
		const pieces = wire === GOOGLE ? [callText] : [callText.slice(0, cutAt), callText.slice(cutAt)];
		const beforeLast = encode([...wire.open, ...pieces.slice(0, -1).map(wire.piece)]);
		const lastPiece = encode([wire.piece(pieces.at(-1)!)]);
		// A call in one event can only be cut inside it.
		if (pieces.length > 1) await checkAnswer(asked, beforeLast, { ran: [], requests: 2 }, "a command cut off between two events");
		await checkAnswer(asked, Buffer.concat([beforeLast, lastPiece.subarray(0, lastPiece.indexOf("{") + 1)]), { ran: [], requests: 2 }, "a command cut off inside an event");
		await checkAnswer(asked, Buffer.concat([beforeLast, lastPiece, encode(wire.close(callText))]), { ran: [WHOLE], requests: 2 }, "a finished command");
		if (misses.length === missesBefore) pass(`${name}: a command the connection cut off doesn't run and is asked again; a finished one runs`);
	}
	// What ends without a word on how, or at its length limit, where the connection did not cut it off.
	const gateway = { ran: [WHOLE], requests: 2 };
	const finishedCall = (wire: Wire) => [...wire.open, wire.piece(callText)];
	for (const asked of [completions, mistral]) {
		await checkAnswer(asked, sse(finishedCall(asked.wire)), gateway, "a finished command with no finish reason");
		await checkAnswer(asked, sse([...finishedCall(asked.wire), chunk({}, "stop")]), gateway, 'a finished command beside "stop"');
		await checkAnswer(asked, sse([chunk({ role: "assistant", content: "Asked again." })]), { ran: [], requests: 1 }, "a text with no finish reason");
	}
	const incomplete = { type: "response.incomplete", response: { id: "resp_fixture", status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] } };
	await checkAnswer(responses, sse([...responsesWords.slice(0, 2), incomplete]), { ran: [], requests: 1, end: "length" }, "a text at its length limit");
	await checkAnswer(responses, sse([...RESPONSES.open, RESPONSES.piece(callText.slice(0, cutAt)), incomplete]), { ran: [], requests: 2 }, "a command at the length limit");
	assert(misses.length === 0, `commands the connection cut off:\n${misses.join("\n")}`);
	pass("a gateway that leaves out how a good answer ended still works, and an answer at its length limit is no lost connection");
} finally {
	server.closeAllConnections();
	server.close();
	fs.rmSync(home, { recursive: true, force: true });
}

console.log("runtime tool calls smoke ok");
