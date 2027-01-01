// The setup the smokes share that need a provider with a limit on a request's
// size: a synthetic OpenAI-compatible endpoint that refuses a request over the
// limit (after reading all of it, as a gateway does), a real server on a scratch
// home, and a room driven over its socket whose folder holds pictures to read.
//
// "read <name>" in a message makes the model call `read` on that file,
// "read small-01..25" on all of those at once, and "open <name>" makes it call
// `read_file` on a file attached to the room; with the results back it answers.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import net, { type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { ROOM_STATE_HEADING } from "../src/room-state-message.js";
import { longAnswer } from "./smoke-long-answer.js";
import { authedFetch, freePort, killSmokeServer, SMOKE_AUTH_HEADERS, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";
import { factsReply, GENDER_TASK, LANGUAGE_TASK, LEARN_TASK, OLDER_NOTES_TASK, promptTextOf, SHORTEN_TASK, STILL_TO_DO_TASK, TOLD_TASK, WITH_IT_TASK } from "./smoke-learn-model.js";

/** The small calls a learn makes beside its own: no summary of the chat, which is what else comes without tools. */
const BESIDE_A_LEARN = [TOLD_TASK, STILL_TO_DO_TASK, OLDER_NOTES_TASK, GENDER_TASK, LANGUAGE_TASK, SHORTEN_TASK, WITH_IT_TASK];

/**
 * Points this smoke's own process at a scratch home before it imports a room module: the home, the rooms and the
 * agent folder there, and no inherited data or state home, so no read or write reaches a person's real app files.
 * The server a smoke starts gets the same through smokeHomeEnv.
 */
export function useScratchHome(home: string): void {
	Object.assign(process.env, {
		HOME: home,
		USERPROFILE: home,
		EXXPERTS_CODING_AGENT_DIR: path.join(home, ".exxperts", "agent"),
		EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents"),
	});
	delete process.env.EXXPERTS_DATA_DIR;
	delete process.env.EXXPERTS_STATE_HOME;
}

export function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

export const waitUntil = waitEvery(25);
/** A room's memory file of notes of about `tokens` estimated tokens, in notes of about 600 tokens each. */
export function memoryFileOf(roomId: string, tokens: number): string {
	const filler = (chars: number) => {
		let out = "";
		while (out.length < chars) out += "the supplier confirmed the delivery terms again ";
		return out.slice(0, chars);
	};
	const count = Math.ceil(tokens / 600);
	const note = (n: number) => [`<!-- e: id=m-${String(n + 1).padStart(4, "0")} kind=fact saved=2026-01-01 -->`, `- note ${n}: ${filler(2_400)}`, ""].join("\n");
	return ["<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${roomId}`, "", "## Deep Memory", "", `<!-- entries: next=${count + 1} -->`, "", "### Suppliers", "", Array.from({ length: count }, (_, n) => note(n)).join("\n"), "## Active Items", "", "## Recent Context", "", "No checkpointed sessions yet.", ""].join("\n");
}

/** A request's start text as the model got it: a model that thinks gets it as `developer`, any other as `system`. */
export const startTextOf = (messages: readonly { role: string; text: string }[]): string => messages.filter((message) => message.role === "system" || message.role === "developer").map((message) => message.text).join("");

export const REQUEST_TOO_LARGE = { status: 413, body: { error: { type: "request_too_large", message: "Request Entity Too Large" } } };
export const INPUT_TOO_LONG = { status: 400, body: { error: { message: "Input is too long." } } };
/** Anthropic's own refusal, as a gateway in front of it words it. */
export const ANTHROPIC_TOO_LARGE = { status: 413, body: { error: { message: 'AnthropicException - {"error":{"type":"request_too_large","message":"Request exceeds the maximum size"}}' } } };
/** Words the runtime takes for a conversation that is too long, so it shortens it. */
export const TOO_LONG_FOR_MODEL = { status: 400, body: { error: { message: "Input is too long for requested model." } } };
/** The same from Amazon Bedrock behind LiteLLM. */
export const TOO_LONG_LITELLM = {
	status: 400,
	body: {
		error: {
			message: `litellm.ContextWindowExceededError: litellm.BadRequestError: BedrockException: Context Window Error - {"message":"Input is too long for requested model."}\nmodel=claude-haiku-5.5. context_window_fallbacks=None. fallbacks=[{"claude-haiku-5.5":["claude-sonnet-5.5"]}].\nLiteLLM: model group 'claude-haiku-5.5' failed with the error above and no fallback model group was found for it, so the request was not retried on another model.`,
			type: "invalid_request_error",
			param: null,
			code: "400",
		},
	},
};

export interface RecordedRequest {
	bytes: number;
	pictures: number;
	summary: boolean;
	refused: boolean;
	/** The key that paid for it. */
	key: unknown;
	/** For a model in `windows`: its prompt as the app estimates it. */
	tokens?: number;
	/** The model it was sent to. */
	model: string;
}

const PROVIDER = "openai-compatible";
const MODEL = "room-model";

function textOf(message: any): string {
	const content = message?.content;
	if (typeof content === "string") return content;
	return Array.isArray(content) ? content.map((part: any) => (typeof part?.text === "string" ? part.text : "")).join("") : "";
}

/** The endpoint, and what a scene sets while it runs. */
export class SizeLimitGateway {
	readonly requests: RecordedRequest[] = [];
	/** The learns' calls, refused unless `answerLearns`; never in `requests` or `sent`. */
	readonly learnCalls: { model: string; body: string }[] = [];
	/** While set, a learn's call is answered with its notes, else refused. */
	answerLearns = false;
	/** While set, a refused learn's call fails as a call the learn counts, so it skips the part. */
	learnsFail = false;
	/** What the reported usage counts per token the app estimates, as Claude counts more. */
	countsPerEstimate = 1;
	/** While set, a learn's call waits for `letLearnsGo`. */
	holdLearns = false;
	/** While set, the ops an answered learn proposes beside its notes, from its prompt: a change to a note it is shown, say. */
	learnExtra: ((prompt: string) => object[]) | null = null;
	readonly heldLearns: Array<() => void> = [];
	letLearnsGo(): void {
		this.holdLearns = false;
		for (const release of this.heldLearns.splice(0)) release();
	}
	/** Each request's messages and tool definitions as the model was sent them, beside `requests`. */
	readonly sent: { messages: { role: string; text: string }[]; tools: { name: string; description?: string; parameters?: unknown }[] }[] = [];
	limitBytes: number | undefined;
	refusal: { status: number; body: unknown } = REQUEST_TOO_LARGE;
	/** Refuses the next so many chat requests, whatever their size. */
	refuseChats = 0;
	/** Refuses the next so many summaries, as a provider that is down does. */
	refuseSummaries = 0;
	/** Ends the next so many summaries at the output limit, half written. */
	cutSummaries = 0;
	/** While set, every request's connection drops before an answer, as without internet. */
	down = false;
	/** Ends the next so many chat answers with a network error after their words, as a provider whose connection dropped does. */
	breakChats = 0;
	/** Never answers a chat request over this size, nor refuses it. */
	silentBytes: number | undefined;
	/** Refuses a chat request that carries this many pictures or more, whatever its size. */
	limitPictures: number | undefined;
	/** Holds the summaries asked for until the caller gives up, or `letSummariesGo`. */
	holdSummaries = false;
	/** Codes a summary repeats from what it is sent, as a real summary keeps what matters. */
	summaryRepeats: RegExp | undefined = undefined;
	readonly heldSummaries: Array<() => void> = [];
	letSummariesGo(): void {
		this.holdSummaries = false;
		for (const release of this.heldSummaries.splice(0)) release();
	}
	/** Answers each summary this many milliseconds late. */
	summaryDelayMs = 0;
	/** Answers each chat request this many milliseconds late. */
	chatDelayMs = 0;
	/**
	 * Models whose window the endpoint keeps, by id: a request to one counts its prompt as the app
	 * estimates (4 characters a token), reports that usage, and is refused as too long for the model
	 * when the prompt and the answer room it asks pass the window. Its answers are `answerChars`
	 * long, its summaries `summaryChars`.
	 */
	windows: Record<string, number> = {};
	answerChars = 0;
	summaryChars = 0;
	/** While set, each chat request's answer, whatever it asks. */
	answerWith: string | undefined;
	/** Words it writes before it asks to read the pictures a message names, as a model says what it does next. */
	sayBeforeReading: string | undefined;
	/** While set, each chat answer starts with this thinking, made from her message's words. */
	thinkWith: ((asked: string) => string) | undefined;
	/** While set, the words after a thought wait for it: a page shows a thought that is over only where it was opened. */
	afterThinking: (() => Promise<void>) | undefined;
	url = "";
	private readonly server = http.createServer((req, res) => this.answer(req, res));

	async listen(): Promise<void> {
		await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
		this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
	}

	close(): void {
		this.server.closeAllConnections();
		this.server.close();
	}

	private answer(req: http.IncomingMessage, res: http.ServerResponse): void {
		const parts: Buffer[] = [];
		req.on("data", (chunk: Buffer) => parts.push(chunk));
		req.on("end", () => {
			const raw = Buffer.concat(parts);
			if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) {
				res.writeHead(404).end();
				return;
			}
			const body = JSON.parse(raw.toString("utf8"));
			const messages: any[] = body.messages;
			const tools: string[] = (body.tools ?? []).map((tool: any) => tool?.function?.name);
			// A learn's call (memory-learn.ts) is kept apart, and refused unless asked: nothing the smoke didn't mark is learned.
			if (tools.length === 0 && raw.includes(LEARN_TASK)) {
				this.learnCalls.push({ model: String(body.model), body: raw.toString("utf8") });
				// Refused as a model not offered: the learn waits for its next trigger and marks nothing learned. A refusal it
				// counts would skip the part after its tries, which marks it learned (memory-learn.ts).
				// With `learnsFail`, a 400 the learn counts: it skips the part after its tries.
				const refuse = () => this.learnsFail
					? res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "this stand-in refuses the learn", type: "invalid_request_error" } }))
					: res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "this stand-in answers no learn", type: "not_found_error" } }));
				// Answered, a learn writes a note for each "FACT ..." it reads, as smoke-learn-model.ts's stand-in does.
				const learnAnswer = () => {
					const base = { id: `learn_${this.learnCalls.length}`, object: "chat.completion.chunk", created: 1, model: body.model };
					res.writeHead(200, { "content-type": "text/event-stream" });
					res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: factsReply(promptTextOf(raw.toString("utf8")), this.learnExtra?.(promptTextOf(raw.toString("utf8"))) ?? []) }, finish_reason: null }] })}\n\n`);
					res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\n`);
					res.end("data: [DONE]\n\n");
				};
				const answer = this.answerLearns ? learnAnswer : refuse;
				if (this.holdLearns) this.heldLearns.push(answer);
				else answer();
				return;
			}
			if (tools.length === 0 && BESIDE_A_LEARN.some((task) => raw.includes(task))) {
				const base = { id: "beside_a_learn", object: "chat.completion.chunk", created: 1, model: body.model };
				res.writeHead(200, { "content-type": "text/event-stream" });
				res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "```json\n{\"ops\": []}\n```" }, finish_reason: null }] })}\n\n`);
				res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105 } })}\n\n`);
				res.end("data: [DONE]\n\n");
				return;
			}
			const summary = tools.length === 0;
			const pictures = messages.flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((part: any) => part?.type === "image_url").length;
			const counted = summary ? this.refuseSummaries > 0 : this.refuseChats > 0;
			if (counted && summary) this.refuseSummaries -= 1;
			else if (counted) this.refuseChats -= 1;
			const window = this.windows[String(body.model)];
			const tokens = window === undefined ? undefined : Math.ceil((messages.reduce((sum, message) => sum + textOf(message).length, 0) + JSON.stringify(body.tools ?? []).length) / 4);
			const tooLong = tokens !== undefined && tokens + Number(body.max_completion_tokens ?? body.max_tokens ?? 0) > window!;
			const refused = tooLong || counted || (!summary && ((this.limitBytes !== undefined && raw.length > this.limitBytes) || (this.limitPictures !== undefined && pictures >= this.limitPictures)));
			this.requests.push({ bytes: raw.length, pictures, summary, refused, key: req.headers.authorization, model: String(body.model), ...(tokens === undefined ? {} : { tokens }) });
			this.sent.push({ messages: messages.map((message) => ({ role: String(message.role), text: textOf(message) })), tools: (body.tools ?? []).map((tool: any) => ({ name: tool?.function?.name, description: tool?.function?.description, parameters: tool?.function?.parameters })) });
			if (this.down) {
				req.socket.destroy();
				return;
			}
			if (refused) {
				const refusal = tooLong ? TOO_LONG_FOR_MODEL : this.refusal;
				res.writeHead(refusal.status, { "content-type": "application/json" }).end(JSON.stringify(refusal.body));
				return;
			}
			const heldSummary = summary && this.holdSummaries;
			if (!summary && this.silentBytes !== undefined && raw.length > this.silentBytes) return;
			const respond = async () => {
				// Not the person's: the room-state copy, and the message that carries a tool result's pictures.
				const appText = (message: any) => textOf(message).startsWith(ROOM_STATE_HEADING) || textOf(message).startsWith("Attached image(s) from tool result:");
				const asked = messages.map((message) => message.role === "user" && !appText(message)).lastIndexOf(true);
				const words = textOf(messages[asked]);
				const range = /\bread ([a-z]+)-(\d+)\.\.(\d+)/.exec(words);
				const one = /\bread (\S+\.(?:png|txt))/.exec(words);
				const names = range
					? Array.from({ length: Number(range[3]) - Number(range[2]) + 1 }, (_, i) => `${range[1]}-${String(Number(range[2]) + i).padStart(2, "0")}.png`)
					: one ? [one[1]!] : [];
				const opened = /\bopen (\S+\.(?:png|pdf))/.exec(words)?.[1];
				const resultsBack = messages.slice(asked + 1).some((message) => message.role === "tool");
				const base = { id: `cmpl_${this.requests.length}`, object: "chat.completion.chunk", created: 1, model: body.model };
				const send = (delta: unknown, finish: string | null, extra: object = {}) => res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }], ...extra })}\n\n`);
				const filler = (text: string, chars: number) => (tokens === undefined || text.length >= chars ? text : `${text} ${longAnswer(chars - text.length - 1)}`);
				const repeated = summary && this.summaryRepeats ? [...new Set(raw.toString("utf8").match(this.summaryRepeats) ?? [])].map((code) => ` ${code}`).join("") : "";
				const reply = filler(summary ? `## Goal\n${/\bread [a-z]+-\d+\.\.\d+/.exec(raw.toString("utf8"))?.[0] ?? "Read the pictures."}${repeated}` : this.answerWith ?? `Answered: ${words.slice(-40)}`, summary ? this.summaryChars : this.answerChars);
				const counted = (prompt: number, completion: number) => ({ prompt_tokens: Math.ceil(prompt * this.countsPerEstimate), completion_tokens: Math.ceil(completion * this.countsPerEstimate), total_tokens: Math.ceil(prompt * this.countsPerEstimate) + Math.ceil(completion * this.countsPerEstimate) });
				const usage = { usage: tokens === undefined ? { prompt_tokens: 150, completion_tokens: 30, total_tokens: 180 } : counted(tokens, Math.ceil(reply.length / 4)) };
				res.writeHead(200, { "content-type": "text/event-stream" });
				if (names.length > 0 && !resultsBack && tools.includes("read")) {
					if (this.sayBeforeReading) send({ content: this.sayBeforeReading }, null);
					names.forEach((name, i) => send({ tool_calls: [{ index: i, id: `call_${this.requests.length}_${i}`, type: "function", function: { name: "read", arguments: JSON.stringify({ path: name }) } }] }, null));
					send({}, "tool_calls", usage);
				} else if (opened && !resultsBack && tools.includes("read_file")) {
					send({ tool_calls: [{ index: 0, id: `call_${this.requests.length}`, type: "function", function: { name: "read_file", arguments: JSON.stringify({ name: opened }) } }] }, null);
					send({}, "tool_calls", usage);
				} else if (/\bremember this\b/i.test(words) && !resultsBack && tools.includes("memory_learn_now")) {
					// As a model asked to remember does: a line of text, then the learn, a step the page shows no card for.
					send({ content: "I'll keep that in mind." }, null);
					send({ tool_calls: [{ index: 0, id: `call_${this.requests.length}`, type: "function", function: { name: "memory_learn_now", arguments: "{}" } }] }, null);
					send({}, "tool_calls", usage);
				} else {
					if (!summary && this.thinkWith) {
						send({ reasoning_content: this.thinkWith(words) }, null);
						await this.afterThinking?.();
					}
					// A summary keeps what was asked for, so the model reads those pictures again.
					send({ content: reply }, null);
					const broken = !summary && this.breakChats > 0;
					if (broken) this.breakChats -= 1;
					const cut = summary && this.cutSummaries > 0;
					if (cut) this.cutSummaries -= 1;
					send({}, broken ? "network_error" : cut ? "length" : "stop", usage);
				}
				res.end("data: [DONE]\n\n");
			};
			const delay = summary ? this.summaryDelayMs : this.chatDelayMs;
			if (heldSummary) this.heldSummaries.push(() => { if (!res.destroyed && !res.writableEnded) respond(); });
			else if (delay > 0) setTimeout(respond, delay);
			else respond();
		});
	}
}

// zlib's own crc32 is newer than the oldest Node the app runs on.
function crc32(data: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of data) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/** A picture of noise, which no compression makes smaller. */
function noisePng(width: number, height: number): Buffer {
	const chunk = (type: string, data: Buffer) => {
		const length = Buffer.alloc(4);
		length.writeUInt32BE(data.length);
		const named = Buffer.concat([Buffer.from(type), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(named));
		return Buffer.concat([length, named, crc]);
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 2], 8);
	const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), crypto.randomBytes(width * 3)])));
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** A scanned document: a PDF of pages that are pictures of noise, with no text. */
export function scannedPdf(pages: number): Buffer {
	const side = 500;
	const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
	const offsets: number[] = [];
	const object = (id: number, dictionary: string, stream?: Buffer) => {
		offsets[id] = parts.reduce((sum, part) => sum + part.length, 0);
		parts.push(Buffer.from(`${id} 0 obj\n${stream ? dictionary.replace(/>>$/, `/Length ${stream.length} >>\nstream\n`) : `${dictionary}\n`}`));
		if (stream) parts.push(stream, Buffer.from("\nendstream\n"));
		parts.push(Buffer.from("endobj\n"));
	};
	const page = (i: number) => 3 + i * 3;
	object(1, "<< /Type /Catalog /Pages 2 0 R >>");
	object(2, `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${page(i)} 0 R`).join(" ")}] /Count ${pages} >>`);
	for (let i = 0; i < pages; i++) {
		object(page(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${side} ${side}] /Resources << /XObject << /Scan ${page(i) + 2} 0 R >> >> /Contents ${page(i) + 1} 0 R >>`);
		object(page(i) + 1, "<< >>", Buffer.from(`q ${side} 0 0 ${side} 0 0 cm /Scan Do Q`));
		object(page(i) + 2, `<< /Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceRGB /BitsPerComponent 8 >>`, crypto.randomBytes(side * side * 3));
	}
	const xref = parts.reduce((sum, part) => sum + part.length, 0);
	parts.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
	return Buffer.concat(parts);
}

type Frame = Record<string, any>;
const WebSocketImpl: any = (await import("ws")).default;

const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webServerDir, "..", "..");

export class SizeLimitRooms {
	/**
	 * `contextWindow`, `reasoning`: the room model's window and whether it thinks; `models`: more room models beside it; `settings`: the runtime's settings file, a small kept tail by default;
	 * `introspection`: the server's test-only switches on (EXXPERTS_TEST_INTROSPECTION), such as a socket's `testPromptStartDelayMs`.
	 */
	constructor(private readonly options: { contextWindow?: number; reasoning?: boolean; models?: { id: string; contextWindow: number }[]; settings?: unknown; introspection?: boolean } = {}) {}
	readonly gateway = new SizeLimitGateway();
	readonly home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-size-limit-"));
	private readonly agentDir = path.join(this.home, ".exxperts", "agent");
	private readonly appDir = path.join(this.home, ".exxperts", "app");
	private readonly pictures = path.join(this.home, "pictures");
	private server: ChildProcessWithoutNullStreams | undefined;
	private port = 0;
	readonly output: string[] = [];
	private readonly opened: SizeLimitRoom[] = [];

	async open(): Promise<void> {
		await this.gateway.listen();
		for (const dir of [this.agentDir, this.appDir, this.pictures]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
		const models = [{ id: MODEL, name: "Room Model", contextWindow: this.options.contextWindow ?? 128000, ...(this.options.reasoning ? { reasoning: true } : {}) }, ...(this.options.models ?? []).map((model) => ({ ...model, name: model.id }))];
		write(path.join(this.agentDir, "models.json"), { providers: { [PROVIDER]: { name: "Synthetic Gateway", baseUrl: this.gateway.url, api: "openai-completions", models: models.map((model) => ({ ...model, input: ["text", "image"], maxTokens: 16384 })) } } });
		write(path.join(this.agentDir, "auth.json"), { [PROVIDER]: { type: "api_key", key: "synthetic-key" } });
		write(path.join(this.appDir, "openai-compatible-ai-profile.json"), { profileId: PROVIDER, providerId: PROVIDER, label: "Synthetic Gateway", roomModels: models.map((model) => ({ modelId: model.id, label: model.name })), maintenanceModel: MODEL });
		write(path.join(this.appDir, "persistent-agent-ai-profile.json"), { profileId: PROVIDER });
		// A small kept window, so a short conversation has something to shorten.
		write(path.join(this.agentDir, "settings.json"), this.options.settings ?? { compaction: { keepRecentTokens: 5 } });
		await this.start();
	}

	async start(shared = false): Promise<void> {
		this.port = await freePort();
		this.server = startSmokeServer({
			env: { ...smokeHomeEnv(this.home, { PORT: String(this.port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, LOG_LEVEL: "warn" }), EXXPERTS_CODING_AGENT_DIR: this.agentDir, ...(this.options.introspection ? { EXXPERTS_TEST_INTROSPECTION: "1" } : {}) } as NodeJS.ProcessEnv,
		}, { shared });
		this.server.stdout.on("data", (chunk) => this.output.push(String(chunk)));
		this.server.stderr.on("data", (chunk) => this.output.push(String(chunk)));
		await waitForServer(this.server, this.baseUrl, 60_000);
	}

	/** Ends the server at once, as a crash does, and starts it again on the same home; `shared`: as a shared server. */
	async restart(shared = false): Promise<void> {
		for (const room of this.opened) room.close();
		await killSmokeServer(this.server);
		await this.start(shared);
	}

	/** Ends the server and points this process at its home as the server had it, so a row runs the server's own code here, its locks shared with the row. */
	async takeOver(): Promise<{ home: string; agentDir: string }> {
		for (const room of this.opened) room.close();
		await stopSmokeServer(this.server);
		this.server = undefined;
		Object.assign(process.env, { EXXETA_HOME: repoRoot, LOG_LEVEL: "warn", EXXPERTS_CODING_AGENT_DIR: this.agentDir });
		return { home: this.home, agentDir: this.agentDir };
	}

	async close(): Promise<void> {
		for (const room of this.opened) room.close();
		this.gateway.close();
		await stopSmokeServer(this.server);
		fs.rmSync(this.home, { recursive: true, force: true });
	}

	private get baseUrl(): string {
		return `http://127.0.0.1:${this.port}`;
	}

	/** Where a browser signs in to the app. */
	get signInUrl(): string {
		return `${this.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}`;
	}

	readonly json = async (pathname: string, method = "GET", body?: unknown): Promise<{ status: number; body: any }> => {
		const response = await authedFetch(`${this.baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : null };
	};

	/**
	 * A request sent but held on its way: its headers go out without their closing blank line, so the server has
	 * not taken it yet. `release` sends that line, then `body` as JSON when there is one, and reads the answer.
	 */
	async held(pathname: string, method: string, body?: unknown): Promise<{ release(): Promise<{ status: number; body: any }> }> {
		const socket = net.connect(this.port, "127.0.0.1");
		await new Promise<void>((resolve, reject) => socket.once("connect", resolve).once("error", reject));
		const answer = new Promise<string>((resolve, reject) => {
			let text = "";
			socket.setEncoding("utf-8").on("data", (chunk: string) => { text += chunk; }).once("end", () => resolve(text)).once("error", reject);
		});
		const sent = body === undefined ? "" : JSON.stringify(body);
		const headers = { Host: `127.0.0.1:${this.port}`, Connection: "close", ...SMOKE_AUTH_HEADERS, ...(body === undefined ? {} : { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(sent)) }) };
		socket.write(`${method} ${pathname} HTTP/1.1\r\n${Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join("")}`);
		return {
			release: async () => {
				socket.write(`\r\n${sent}`);
				const text = await answer;
				const [head = "", ...rest] = text.split("\r\n\r\n");
				const body = rest.join("\r\n\r\n");
				return { status: Number(head.split(" ")[1]), body: body ? JSON.parse(body) : null };
			},
		};
	}

	/** `query`: more of the address's query, such as `&testPromptStartDelayMs=3000`. */
	socket(roomId: string, conversationId: string, model = MODEL, query = ""): any {
		return new WebSocketImpl(`${this.baseUrl.replace("http", "ws")}/ws?persistentAgentId=${roomId}&conversationId=${conversationId}&modelProvider=${PROVIDER}&model=${model}&reattach=1${query}`, { headers: { ...SMOKE_AUTH_HEADERS } });
	}

	/** Pictures of about this size in the folder the rooms read from: `<name>-01.png` and so on. */
	addPictures(name: string, count: number, width: number, height: number): void {
		for (let i = 1; i <= count; i++) fs.writeFileSync(path.join(this.pictures, `${name}-${String(i).padStart(2, "0")}.png`), noisePng(width, height));
	}

	/** One of those pictures. */
	picture(name: string): Buffer {
		return fs.readFileSync(path.join(this.pictures, name));
	}

	/** Attaches a file to a room as the page does, for a paste, a drop or the paper clip. */
	async attach(roomId: string, filename: string, content: Buffer): Promise<void> {
		const uploaded = await this.json(`/api/persistent-agents/${roomId}/files`, "POST", { filename, contentBase64: content.toString("base64") });
		assert(uploaded.body?.name === filename, `${filename} is attached, got ${uploaded.status} ${JSON.stringify(uploaded.body)}`);
	}

	/** A room with the pictures' folder, and its id. */
	async makeRoom(displayName: string): Promise<string> {
		const created = await this.json("/api/persistent-agents", "POST", { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		const id = String(created.body?.agent?.id ?? "");
		assert(created.status === 201 && id, `the room is made, got ${created.status} ${JSON.stringify(created.body)}`);
		const folder = await this.json(`/api/persistent-agents/${id}/workspace-default`, "PUT", { root: this.pictures, workspaceAccessMode: "localFiles" });
		assert(folder.status === 200, `the room's folder is set, got ${folder.status} ${JSON.stringify(folder.body)}`);
		return id;
	}

	/** `before`: runs once the room is made, before its conversation opens; `model`: one of the room models, the room model by default. */
	async room(displayName: string, before?: (roomId: string) => void | Promise<void>, model = MODEL): Promise<SizeLimitRoom> {
		const id = await this.makeRoom(displayName);
		await before?.(id);
		const conversationId = `conv_${crypto.randomUUID().slice(0, 8)}`;
		const thread = await this.json(`/api/persistent-agents/${id}/threads/${conversationId}`, "PUT", { state: "active", origin: "launcher", model: { provider: PROVIDER, model }, items: [] });
		assert(thread.status === 200, `the conversation is made, got ${thread.status} ${JSON.stringify(thread.body)}`);
		const room = new SizeLimitRoom(this, id, conversationId, model);
		this.opened.push(room);
		await room.connect();
		return room;
	}

	/** The runtime's settings file on this home. */
	get settingsFile(): string {
		return path.join(this.agentDir, "settings.json");
	}

	/** A room's folder on this home. */
	roomDir(roomId: string): string {
		return path.join(this.appDir, "personalized-agents", roomId);
	}

	/** The usage rows recorded for a room. */
	usageRows(roomId: string): any[] {
		const file = path.join(this.appDir, "usage.jsonl");
		if (!fs.existsSync(file)) return [];
		return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((row) => JSON.stringify(row).includes(roomId));
	}

	/** How many pictures the room's saved conversation holds. */
	savedPictures(roomId: string): number {
		let count = 0;
		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(full);
				else if (entry.name.endsWith(".jsonl") && full.includes(roomId)) count += fs.readFileSync(full, "utf8").split('"type":"image"').length - 1;
			}
		};
		walk(this.appDir);
		return count;
	}
}

/** What one message led to. */
export interface Turn {
	requests: RecordedRequest[];
	answer: string;
	failures: Frame[];
	frames: Frame[];
}

export class SizeLimitRoom {
	private frames: Frame[] = [];
	private ws: any;

	constructor(private readonly rooms: SizeLimitRooms, readonly id: string, readonly conversationId: string, readonly model = MODEL) {}

	/** `query`: as SizeLimitRooms.socket's. */
	async connect(query = ""): Promise<void> {
		this.frames = [];
		this.ws = this.rooms.socket(this.id, this.conversationId, this.model, query);
		this.ws.on("message", (data: unknown) => { this.frames.push(JSON.parse(String(data))); });
		this.ws.on("error", () => {});
		await waitUntil(() => this.frames.some((frame) => frame.type === "ready"), `${this.id} is ready`);
	}

	close(): void {
		this.ws?.close();
	}

	send(frame: Frame): void {
		this.ws.send(JSON.stringify(frame));
	}

	/** Sends a message without waiting for its answer. */
	start(text: string): { requests: number; frames: number } {
		const from = { requests: this.rooms.gateway.requests.length, frames: this.frames.length };
		this.send({ type: "prompt", text });
		return from;
	}

	framesFrom(index: number): Frame[] {
		return this.frames.slice(index);
	}

	async settled(label: string, timeoutMs = 30_000): Promise<void> {
		await waitForTurnSettled(this.rooms.json, this.id, label, timeoutMs);
	}

	/** The end of the turn a message started, as its page sees it. */
	async ended(from: { requests: number; frames: number }, label: string): Promise<Turn> {
		await waitUntil(() => this.framesFrom(from.frames).some((frame) => frame.event?.type === "agent_end"), `${label} ends`);
		await this.settled(`${label} settles`);
		const frames = this.framesFrom(from.frames);
		const texts = frames.filter((frame) => frame.event?.type === "message_end" && frame.event.message?.role === "assistant").flatMap((frame) => frame.event.message.content ?? []);
		return {
			requests: this.rooms.gateway.requests.slice(from.requests),
			answer: texts.filter((part: any) => part?.type === "text").map((part: any) => part.text).join(""),
			failures: frames.filter((frame) => frame.event?.failure || frame.type === "error" || (frame.type === "ui_request" && frame.level === "error")),
			frames,
		};
	}

	async say(text: string): Promise<Turn> {
		return this.ended(this.start(text), `"${text}"`);
	}
}

/** A room's usage rows for its summary calls, from the app's usage log; read after useScratchHome, so it is the scratch home's. */
export async function summaryUsageOf(roomId: string): Promise<Array<{ kind?: string; input: number; output: number; model?: string }>> {
	const { loadUsage } = await import("../src/usage-log.js");
	return loadUsage().filter((row) => row.agent === roomId && row.callKind === "summary");
}
