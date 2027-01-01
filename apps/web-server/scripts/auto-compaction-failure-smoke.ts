import { type ChildProcessWithoutNullStreams } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOM_STATE_HEADING } from "../src/room-state-message.js";
import { authedFetch, freePort, type AuthedFetchInit, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

// A summary that fails when a room's chat is full, end to end against a real spawned
// server and a synthetic OpenAI-compatible gateway.
//
// The runtime condenses a room's history on its own once the context passes
// the model's window minus the reserve, and refuses a summary the model cut
// off at its output limit (stopReason "length") rather than keeping a
// half-summary as if it were whole. The chat used to stay full then, and every
// later message paid for the same doomed summary again. Now the app shortens it
// itself (summary-writers.ts). Proves:
//   1. the turn itself still lands (agent_end, then usage), and the chat is
//      shortened with one summary asked for, without a failure shown;
//   2. the next messages are answered, and no summary is asked for again;
//   3. a page that leaves while the runtime shortens a conversation that
//      overflowed ends nothing: the model is asked once more, and where the
//      conversation is still too long, coming back says so. Stop there ends
//      the turn, and the shortening stops without asking the model again or
//      showing a failure. Either way the next message is answered;
//   4. Stop while the runtime shortens a full conversation before it asks the
//      model ends the turn: the model is not asked, and no failure shows.

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-auto-compaction-failure-home-"));
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const agentDir = path.join(tempHome, ".exxperts", "agent");
const productAppRoot = path.join(tempHome, ".exxperts", "app");
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
// The runtime condenses a conversation outside one chat (a shared server's, or a desktop room's before its update): in one
// chat the room's own shortening cuts it, with no summary call.
const { setOneChat } = await import("../src/one-chat-switch.js");
const { BRIEF_HEADING } = await import("../src/summary-writers.js");

// The runtime's threshold is contextWindow - reserveTokens (16384 by default),
// so one answer reported at this size trips auto-compaction right after it.
const NARROW_WINDOW = 64_000;
const PROMPT_TOKENS = 60_000;
const COMPLETION_TOKENS = 40;
const ANSWER_CHUNKS = ["Short ", "answer."];
const CUT_SUMMARY_CHUNKS = ["# Goal\n", "The user asked for"];
/** Long enough that shortening it makes the chat noticeably shorter (room-shortening.ts worthShortening). */
const LONG_MESSAGE = `Say something short. ${"The supplier sends the terms on Monday and Ines reads them. ".repeat(900)}`;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// ---------------------------------------------------------------------------
// Synthetic OpenAI-compatible gateway: a normal answer with an oversized
// context reading, then a summary cut off at the output limit.
// ---------------------------------------------------------------------------
let chatCalls = 0;
let summaryCalls = 0;
// Row 4: a message marked OVERFLOW is refused as too long; a summary asked for while a scene holds it waits for the scene to answer it.
let overflowMode = false;
let holdNextSummary = false;
// What an answer reports as read.
let reads = PROMPT_TOKENS;
const heldSummaries: http.ServerResponse[] = [];
// The chat requests made while overflowMode is on, a refused one included.
let overflowChats = 0;
// Each summary request's messages, as the gateway got them.
const summaryRequests: any[][] = [];

function sseChunk(payload: unknown): string {
	return `data: ${JSON.stringify(payload)}\n\n`;
}

function messageText(message: any): string {
	const content = message?.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part: any) => (typeof part?.text === "string" ? part.text : "")).join("");
}

const gateway = http.createServer((req, res) => {
	if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) {
		res.writeHead(404).end();
		return;
	}
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		let parsed: any = {};
		try { parsed = JSON.parse(body); } catch {}
		const model = String(parsed?.model ?? "");
		const messages: any[] = Array.isArray(parsed?.messages) ? parsed.messages : [];
		// The summarization request wraps the transcript in <conversation> tags.
		const isSummary = messages.some((message) => message?.role === "user" && messageText(message).includes("<conversation>"));
		if (isSummary && holdNextSummary) { holdNextSummary = false; heldSummaries.push(res); return; }
		if (overflowMode) {
			if (!isSummary) overflowChats += 1;
			if (messageText([...messages].reverse().find((message) => message?.role === "user" && !messageText(message).startsWith(ROOM_STATE_HEADING))).includes("OVERFLOW")) {
				res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "This model's maximum context length is 64000 tokens. Please reduce the length of the messages.", type: "invalid_request_error", code: "context_length_exceeded" } }));
				return;
			}
		}
		if (isSummary) summaryRequests.push(messages);
		if (isSummary) summaryCalls += 1; else chatCalls += 1;
		answer(res, model, isSummary);
	});
});

function answer(res: http.ServerResponse, model: string, isSummary: boolean): void {
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		// The first answer reads little; the second reads enough to trip threshold compaction.
		const promptTokens = overflowMode || (!isSummary && chatCalls === 1) ? 100 : reads;
		const base = { id: `cmpl_${chatCalls + summaryCalls}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model };
		res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] }));
		for (const chunk of isSummary ? (overflowMode ? ["# Goal\n", "Short answers."] : CUT_SUMMARY_CHUNKS) : ANSWER_CHUNKS) {
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }] }));
		}
		res.write(sseChunk({
			...base,
			choices: [{ index: 0, delta: {}, finish_reason: isSummary && !overflowMode ? "length" : "stop" }],
			usage: { prompt_tokens: promptTokens, completion_tokens: COMPLETION_TOKENS, total_tokens: promptTokens + COMPLETION_TOKENS },
		}));
		res.write("data: [DONE]\n\n");
		res.end();
}

/** Answers the newest held summary as a whole one, if its caller still waits for it. */
function answerHeldSummary(): void {
	const held = heldSummaries.at(-1);
	if (!held || held.writableEnded || held.socket?.destroyed) return;
	try { answer(held, "narrow-model", true); } catch {}
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
async function requestJson(pathname: string, init?: AuthedFetchInit): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, init);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function createRoom(displayName: string): Promise<string> {
	const response = await requestJson("/api/persistent-agents", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }),
	});
	assert(response.status === 201, `room creation should return 201, got ${response.status}: ${JSON.stringify(response.body)}`);
	const id = String(response.body?.agent?.id ?? "");
	assert(id, `room creation should return an agent id, got ${JSON.stringify(response.body)}`);
	setOneChat(id, false);
	return id;
}

async function putThread(agentId: string, threadId: string, modelId: string, items: unknown[]): Promise<void> {
	const response = await requestJson(`/api/persistent-agents/${agentId}/threads/${threadId}`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ state: "active", origin: "launcher", model: { provider: "openai-compatible", model: modelId }, items }),
	});
	assert(response.status === 200, `thread PUT should return 200, got ${response.status}: ${JSON.stringify(response.body)}`);
}

type Frame = Record<string, any>;

const WebSocketImpl: any = (await import("ws")).default;

class WsHarness {
	readonly frames: Frame[] = [];
	private socket: any;

	private constructor(socket: any) {
		this.socket = socket;
		socket.addEventListener("message", (event: { data: unknown }) => {
			try { this.frames.push(JSON.parse(String(event.data))); } catch {}
		});
	}

	static async connect(persistentAgentId: string, conversationId: string, modelId: string): Promise<WsHarness> {
		const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${persistentAgentId}&conversationId=${conversationId}&modelProvider=openai-compatible&model=${modelId}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		const harness = new WsHarness(socket);
		await new Promise<void>((resolve, reject) => {
			socket.addEventListener("open", () => resolve());
			socket.addEventListener("error", () => reject(new Error("websocket failed to connect")));
		});
		return harness;
	}

	send(frame: Frame): void {
		this.socket.send(JSON.stringify(frame));
	}

	close(): void {
		try { this.socket.close(); } catch {}
	}

	async waitFor(predicate: (frame: Frame) => boolean, label: string, fromIndex = 0, timeoutMs = 25_000): Promise<number> {
		const deadline = Date.now() + timeoutMs;
		let index = fromIndex;
		while (Date.now() < deadline) {
			for (; index < this.frames.length; index++) {
				if (predicate(this.frames[index])) return index;
			}
			await new Promise((resolve) => setTimeout(resolve, 25));
		}
		const errors = this.frames.filter((frame) => String(frame.type).includes("error")).map((frame) => frame.message).join(" | ");
		throw new Error(`timed out waiting for ${label}; saw frame types: ${this.frames.map((frame) => frame.type).join(", ")}${errors ? `; errors: ${errors}` : ""}`);
	}
}

function smokeEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	for (const key of [
		"ANTHROPIC_API_KEY",
		"ANTHROPIC_OAUTH_TOKEN",
		"OPENAI_API_KEY",
		"AZURE_OPENAI_API_KEY",
		"EXXETA_AI_API_KEY",
		"COPILOT_GITHUB_TOKEN",
		"GH_TOKEN",
		"GITHUB_TOKEN",
		"GEMINI_API_KEY",
		"GOOGLE_CLOUD_API_KEY",
		"OPENROUTER_API_KEY",
	]) {
		delete env[key];
	}
	env.HOME = tempHome;
	env.USERPROFILE = tempHome;
	env.PORT = String(port);
	Object.assign(env, SMOKE_SERVER_AUTH_ENV);
	env.EXXETA_HOME = repoRoot;
	env.EXXPERTS_CODING_AGENT_DIR = agentDir;
	// The warn line is the assertion; the launcher's production default keeps it.
	env.LOG_LEVEL = "warn";
	return env;
}

let server: ChildProcessWithoutNullStreams | null = null;
const serverOutput: string[] = [];
let ws: WsHarness | null = null;
let passes = 0;

function pass(label: string): void {
	passes += 1;
	console.log(`  ok ${label}`);
}

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;

	fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
	fs.mkdirSync(productAppRoot, { recursive: true, mode: 0o700 });
	fs.writeFileSync(
		path.join(agentDir, "models.json"),
		JSON.stringify({
			providers: {
				"openai-compatible": {
					name: "Synthetic SSE Gateway",
					baseUrl: `http://127.0.0.1:${gatewayPort}/v1`,
					api: "openai-completions",
					models: [
						{ id: "narrow-model", name: "Narrow Model", contextWindow: NARROW_WINDOW, maxTokens: 16384 },
					],
				},
			},
		}, null, 2),
		{ mode: 0o600 },
	);
	fs.writeFileSync(
		path.join(agentDir, "auth.json"),
		JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-compaction-key" } }, null, 2),
		{ mode: 0o600 },
	);
	fs.writeFileSync(
		path.join(productAppRoot, "openai-compatible-ai-profile.json"),
		JSON.stringify({
			profileId: "openai-compatible",
			providerId: "openai-compatible",
			label: "Synthetic SSE Gateway",
			roomModels: [{ modelId: "narrow-model", label: "Narrow Model" }],
			maintenanceModel: "narrow-model",
		}, null, 2),
		{ mode: 0o600 },
	);
	// A small kept window, so the first exchange is what the summary condenses.
	fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({ compaction: { keepRecentTokens: 5 } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(productAppRoot, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });

	server = startSmokeServer({
		env: smokeEnv(),
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 20_000);

	const roomId = await createRoom("Compaction Failure Room");
	const conversationId = `compconv_${Date.now().toString(36)}`;
	await putThread(roomId, conversationId, "narrow-model", []);

	ws = await WsHarness.connect(roomId, conversationId, "narrow-model");
	await ws.waitFor((frame) => frame.type === "ready", "ready frame");

	const settledRoom = async (id: string, label: string) => {
		for (const deadline = Date.now() + 15_000; (await requestJson(`/api/persistent-agents/${id}/status`)).body?.activeThread?.inFlight !== false;) {
			assert(Date.now() < deadline, label);
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	};
	const failuresFrom = (from: number) => ws!.frames.slice(from).filter((frame) => (frame.type === "ui_request" && frame.kind === "notify" && frame.level === "error") || (frame.event?.failure && frame.event.retrying !== true) || frame.type === "error");

	// --- 1. Two turns land; the runtime then condenses the first, and the summary comes back cut off --
	ws.send({ type: "prompt", text: LONG_MESSAGE });
	const firstEndIndex = await ws.waitFor((row) => row.type === "event" && row.event?.type === "agent_end", "the first agent_end");
	await settledRoom(roomId, "the first turn should settle");
	ws.send({ type: "prompt", text: "Say something short again." });
	const agentEndIndex = await ws.waitFor((row) => row.type === "event" && row.event?.type === "agent_end", "agent_end", firstEndIndex + 1);
	await ws.waitFor((row) => row.type === "usage_turn", "usage_turn frame", firstEndIndex + 1);
	const compactionEndIndex = await ws.waitFor((row) => row.type === "event" && row.event?.type === "compaction_end", "compaction_end event");
	const compactionEnd = ws.frames[compactionEndIndex].event;
	assert(compactionEndIndex > agentEndIndex, "the shortening follows the turn's end, and doesn't interrupt it");
	assert(compactionEnd.reason === "threshold" && !compactionEnd.errorMessage && !compactionEnd.aborted, `the full chat is shortened though the summary was cut off, got ${JSON.stringify(compactionEnd)}`);
	assert(String(compactionEnd.result?.summary ?? "").includes(BRIEF_HEADING) && String(compactionEnd.result?.summary).includes("The supplier sends the terms on Monday"), `the app's own shortening stands for the summary, got ${JSON.stringify(compactionEnd.result).slice(0, 400)}`);
	assert(summaryCalls === 1, `the gateway should have seen exactly one summary request, got ${summaryCalls}`);
	assert(chatCalls === 2, `the gateway should have seen exactly two chat requests, got ${chatCalls}`);
	pass("the turn lands, and a summary cut off at the output limit still leaves a shorter chat");

	// --- 1b. The summary step is told what a room's chat is and what to keep ---
	const summaryWords = summaryRequests[0]!.map(messageText).join("\n");
	assert(!summaryWords.includes("coding assistant") && summaryWords.includes("Your task is to read a chat between a person and their assistant, then produce a structured summary following the exact format specified."), `the summary step is told it reads a person's chat with their assistant, got ${summaryWords.slice(0, 300)}`);
	assert(!summaryWords.includes("function names") && summaryWords.includes("Keep each section concise.") && summaryWords.includes("Keep names, figures, dates, decisions, open tasks, file paths and error messages exactly as they were."), "the summary step is told what a room's chat must keep");
	pass("the summary step reads a room's chat and keeps what the person needs");

	// --- 2. Nothing failed for the person, and the summary is never paid for again --
	reads = 100;
	for (const text of ["And what else?", "Anything more?"]) {
		await settledRoom(roomId, "the shortening should settle");
		const from = ws.frames.length;
		ws.send({ type: "prompt", text });
		await ws.waitFor((row) => row.type === "event" && row.event?.type === "agent_end", `the answer to "${text}"`, from);
	}
	assert(summaryCalls === 1 && Number(chatCalls) === 4, `the next messages take one request each, got ${summaryCalls} summaries and ${chatCalls} chat requests`);
	assert(failuresFrom(0).length === 0, `no failure shows, saw ${JSON.stringify(failuresFrom(0))}`);
	pass("the next messages ask for no summary again, and no failure shows");

	// --- 4. Stop while the runtime shortens a full conversation before it asks: a shortening stopped after the answer left it full --
	{
		await settledRoom(roomId, "the turns before should settle");
		const long = ws.frames.length;
		ws.send({ type: "prompt", text: LONG_MESSAGE });
		await ws.waitFor((row) => row.type === "event" && row.event?.type === "agent_end", "the answer to a long message", long);
		await settledRoom(roomId, "the long message's turn should settle");
		reads = PROMPT_TOKENS;
		holdNextSummary = true;
		ws.send({ type: "prompt", text: "Say something short." });
		for (const deadline = Date.now() + 15_000; heldSummaries.length === 0;) {
			assert(Date.now() < deadline, "the runtime should shorten the full chat after the answer");
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		ws.send({ type: "abort" });
		await settledRoom(roomId, "Stop during the shortening should end it");
		const held = heldSummaries.length;
		const from = ws.frames.length;
		const asked = chatCalls;
		holdNextSummary = true;
		ws.send({ type: "prompt", text: "And what else?" });
		for (const deadline = Date.now() + 15_000; heldSummaries.length === held;) {
			assert(Date.now() < deadline, "the runtime should shorten before it asks the model");
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		ws.send({ type: "abort" });
		for (const deadline = Date.now() + 15_000; (await requestJson(`/api/persistent-agents/${roomId}/status`)).body?.activeThread?.inFlight !== false;) {
			assert(Date.now() < deadline, "Stop before the model was asked should end the turn");
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		answerHeldSummary();
		await new Promise((resolve) => setTimeout(resolve, 1200));
		assert(chatCalls === asked, `after Stop the model is not asked, got ${chatCalls - asked} chat requests`);
		const said = ws.frames.slice(from).filter((frame) => (frame.type === "ui_request" && frame.kind === "notify" && frame.level === "error") || frame.type === "error");
		assert(said.length === 0, `Stop before the model was asked shows no failure, got ${JSON.stringify(said)}`);
		const next = ws.frames.length;
		ws.send({ type: "prompt", text: "Say something short." });
		const outcome = await ws.waitFor((row) => row.type === "error" || (row.type === "event" && row.event?.type === "agent_end"), "the answer after that Stop", next);
		const answered = ws.frames.slice(next, outcome).some((row) => row.type === "event" && row.event?.type === "message_end" && row.event.message?.role === "assistant" && JSON.stringify(row.event.message.content ?? []).includes("Short answer."));
		assert(answered, `the next message is answered, got ${JSON.stringify(ws.frames[outcome])}`);
		pass("Stop while the runtime shortens before it asks ends the turn, and the model is not asked");
	}

	// --- 3. While the runtime shortens an overflowing conversation, leaving lets the answer go on and Stop ends it quietly --
	ws.close();
	overflowMode = true;
	const settled = async (roomId: string, label: string) => {
		for (const deadline = Date.now() + 15_000; (await requestJson(`/api/persistent-agents/${roomId}/status`)).body?.activeThread?.inFlight !== false;) {
			assert(Date.now() < deadline, label);
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	};
	// A room with one answer, then a message too long for the model, whose shortening the gateway holds.
	const overflowing = async (name: string) => {
		const roomId = await createRoom(name);
		const conversationId = `overflow_${Date.now().toString(36)}`;
		await putThread(roomId, conversationId, "narrow-model", []);
		ws = await WsHarness.connect(roomId, conversationId, "narrow-model");
		await ws.waitFor((frame) => frame.type === "ready", `${name}'s ready frame`);
		ws.send({ type: "prompt", text: "Say something short." });
		await ws.waitFor((row) => row.type === "event" && row.event?.type === "agent_end", `${name}'s first answer`);
		await settled(roomId, `${name}'s first turn should settle`);
		const held = heldSummaries.length;
		holdNextSummary = true;
		ws.send({ type: "prompt", text: "OVERFLOW: read this very long paste." });
		for (const deadline = Date.now() + 15_000; heldSummaries.length === held;) {
			assert(Date.now() < deadline, `the runtime should start shortening after the overflow, saw ${ws.frames.map((frame) => frame.event?.type ?? frame.type).join(", ")}`);
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		return { roomId, conversationId };
	};
	const failureFramesFrom = (from: number) => ws!.frames.slice(from).filter((frame) => (frame.type === "ui_request" && frame.kind === "notify" && frame.level === "error") || (frame.event?.failure && frame.event.retrying !== true) || frame.type === "error");
	const answeredFrom = async (from: number, label: string) => {
		ws!.send({ type: "prompt", text: "Say something short." });
		const outcome = await ws!.waitFor((row) => (row.type === "error" && row.code === "turn_running") || (row.type === "event" && row.event?.type === "agent_end"), label, from);
		assert(ws!.frames[outcome].type !== "error", `${label}: the conversation is free, got ${JSON.stringify(ws!.frames[outcome])}`);
	};

	const left = await overflowing("Overflow Leave Room");
	ws.close();
	await new Promise((resolve) => setTimeout(resolve, 500));
	ws = await WsHarness.connect(left.roomId, left.conversationId, "narrow-model");
	const back = await ws.waitFor((frame) => frame.type === "ready", "the ready frame after coming back");
	const chatsBefore = overflowChats;
	answerHeldSummary();
	await ws.waitFor((row) => row.type === "event" && row.event?.type === "agent_end" && row.event.retrying !== true, "the end of the answer asked again after the shortening", back + 1);
	await settled(left.roomId, "the answer that went on should settle");
	assert(overflowChats === chatsBefore + 1, `the model is asked once more after the shortening, got ${overflowChats - chatsBefore} chat requests`);
	// The gateway refuses that message as too long however short the chat before it is.
	assert(failureFramesFrom(back + 1).some((frame) => frame.event?.failure === "overflow"), `coming back shows why the answer ended, got ${JSON.stringify(failureFramesFrom(back + 1))}`);
	await answeredFrom(ws.frames.length, "the next message after coming back");
	await settled(left.roomId, "the next answer should settle");
	pass("leaving while the runtime shortens an overflowing conversation ends nothing: the model is asked once more, its failure is told, and the next message is answered");

	ws.close();
	const stopped = await overflowing("Overflow Stop Room");
	const stopIndex = ws.frames.length;
	const chatsAtStop = overflowChats;
	ws.send({ type: "abort" });
	await settled(stopped.roomId, "Stop during the shortening should end the turn");
	answerHeldSummary();
	await new Promise((resolve) => setTimeout(resolve, 1200));
	assert(overflowChats === chatsAtStop, `after Stop the shortening never asks the model again, got ${overflowChats - chatsAtStop} chat requests`);
	assert(failureFramesFrom(stopIndex).length === 0, `Stop during the shortening shows no failure line, got ${JSON.stringify(failureFramesFrom(stopIndex))}`);
	await answeredFrom(ws.frames.length, "the answer after Stop");
	pass("Stop while the runtime shortens stops it quietly, and the next message is answered");

	console.log(`auto-compaction-failure-smoke: ${passes} checks passed`);
} catch (error) {
	console.error(`auto-compaction-failure-smoke FAILED: ${(error as Error).message}`);
	if (serverOutput.length > 0) console.error(serverOutput.join("").slice(-4000));
	process.exitCode = 1;
} finally {
	ws?.close();
	for (const held of heldSummaries) held.destroy();
	if (server) await stopSmokeServer(server);
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	try { fs.rmSync(tempHome, { recursive: true, force: true }); } catch {}
}
