import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CONSULT_ALREADY_RUNNING, CONSULT_QUESTION_MAX_CHARS } from "../src/consult.js";
import { CONSULT_TOO_LONG } from "../src/room-live-sessions.js";
import { askAgainOf, CONSULT_TIME_LIMIT_CODE, consultItemId, createConsultState, readHeldConsult, reduceConsult, type ConsultAction } from "../../web-ui/src/consult-stream.js";
import { askForget, authedFetch, freePort, type AuthedFetchInit, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, stopSmokeServer, waitForServer } from "./smoke-server-process.js";

// Consult MR-2 end-to-end: the consult_* WebSocket family against a real
// spawned server, with a synthetic OpenAI-compatible SSE gateway standing in
// for the provider. Proves: started/delta/end streaming, the start gate
// (no consult while the room answers), one-consult-at-a-time, run-free
// (prompts process while a consult runs), consult_abort ("stopped by you"),
// and usage billed to the asking room with kind "consult". Then the consult
// kept for its asker: leaving lets it finish, the ready frame of the same
// conversation brings it back running or ended, Stop and consult_done work on
// it, its time limits cut it with usage recorded, a question over its length is
// refused before any model call, the events that end its
// conversation or rooms drop it with no page open, and on a shared server
// (team-room-shared-server.ts) only its asker's pages are shown it, and only
// their Dismiss and Stop reach it. Ask again on a card cut by its limit asks the same
// room the same question, and a cut follow-up again on the same consult.

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-consult-streaming-home-"));
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const agentDir = path.join(tempHome, ".exxperts", "agent");
const productAppRoot = path.join(tempHome, ".exxperts", "app");

const SLOW_MARKER = "SLOW_STREAM_MARKER";
const FAST_ANSWER_CHUNKS = ["From my memory: ", "the pricing decision ", "is X-42."];
const SLOW_ANSWER_CHUNKS = Array.from({ length: 8 }, (_, i) => `slow part ${i + 1}. `);
const ROOM_TURN_CHUNKS = ["Room turn ", "done."];
const SLOW_CHUNK_DELAY_MS = 400;
// A consult that outlasts a leave and a return; one that goes silent after its first words; one that never ends.
const LINGER_MARKER = "LINGER_STREAM_MARKER";
const LINGER_ANSWER_CHUNKS = Array.from({ length: 12 }, (_, i) => `linger part ${i + 1}. `);
const HANG_MARKER = "HANG_STREAM_MARKER";
const ENDLESS_MARKER = "ENDLESS_STREAM_MARKER";
// A provider that never answers at all: not even its headers.
const MUTE_MARKER = "MUTE_STREAM_MARKER";
// The unwatched-answer limits, shortened for the smoke (room-live-sessions.ts): every other consult here ends well inside them.
const SILENCE_LIMIT_MS = 2500;
const TOTAL_LIMIT_MS = 9000;
const teamEntry = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "team-room-shared-server.ts")).href;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// ---------------------------------------------------------------------------
// Synthetic OpenAI-compatible gateway: POST /v1/chat/completions, SSE chunks.
// Any request whose serialized body carries SLOW_MARKER streams slowly, so the
// smoke gets a deterministic in-flight window for gate/abort tests.
// ---------------------------------------------------------------------------
type GatewayRequest = { model: string; slow: boolean; aborted: boolean; finished: boolean; body: string; arrivedAt: number; closedAt?: number };
const gatewayRequests: GatewayRequest[] = [];

function sseChunk(payload: unknown): string {
	return `data: ${JSON.stringify(payload)}\n\n`;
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
		// A consult carries the chat it was asked in: only its question picks how it answers.
		const asked = model !== "room-model" && body.includes("## Consult Question") ? body.slice(body.lastIndexOf("## Consult Question")) : body;
		const slow = asked.includes(SLOW_MARKER) || asked.includes(LINGER_MARKER);
		const record: GatewayRequest = { model, slow, aborted: false, finished: false, body, arrivedAt: Date.now() };
		gatewayRequests.push(record);
		// res 'close' fires on connection teardown; if the response never
		// finished, the client (the consult worker) aborted mid-stream.
		res.on("close", () => { record.closedAt = Date.now(); if (!res.writableFinished) record.aborted = true; });

		if (model !== "room-model" && asked.includes(MUTE_MARKER)) return;
		const chunks = model === "room-model" ? ROOM_TURN_CHUNKS : asked.includes(LINGER_MARKER) ? LINGER_ANSWER_CHUNKS : slow ? SLOW_ANSWER_CHUNKS : FAST_ANSWER_CHUNKS;
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: `cmpl_${gatewayRequests.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model };
		res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] }));
		// A call cut short still reports what it used so far: its first words carry the usage.
		const firstWords = { ...base, choices: [{ index: 0, delta: { content: "Thinking it over. " }, finish_reason: null }], usage: { prompt_tokens: 77, completion_tokens: 3, total_tokens: 80 } };
		if (model !== "room-model" && asked.includes(HANG_MARKER)) {
			res.write(sseChunk(firstWords));
			return;
		}
		if (model !== "room-model" && asked.includes(ENDLESS_MARKER)) {
			res.write(sseChunk(firstWords));
			const more = setInterval(() => {
				if (record.aborted || res.destroyed) return clearInterval(more);
				res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { content: "and more. " }, finish_reason: null }] }));
			}, 300);
			return;
		}
		let index = 0;
		const writeNext = () => {
			if (record.aborted || res.destroyed) return;
			if (index < chunks.length) {
				res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { content: chunks[index] }, finish_reason: null }] }));
				index += 1;
				setTimeout(writeNext, slow ? SLOW_CHUNK_DELAY_MS : 0);
				return;
			}
			res.write(sseChunk({
				...base,
				choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
				usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
			}));
			res.write("data: [DONE]\n\n");
			record.finished = true;
			res.end();
		};
		writeNext();
	});
});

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
	return id;
}

/** A room to ask: its chat's model, which answers a consult, is the consult model. */
async function consultedRoom(displayName: string): Promise<string> {
	const id = await createRoom(displayName);
	const picked = await authedFetch(`${baseUrl}/api/persistent-agents/${id}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversation: { provider: "openai-compatible", model: "consult-model" } }) });
	assert(picked.ok, `${displayName} picks the consult model, got ${picked.status}`);
	return id;
}

/** Prompts require the room's current activeThread: PUT the thread record first (creates the Pi session runtime and activates the thread). */
async function prepareThread(agentId: string, threadId: string): Promise<void> {
	const response = await requestJson(`/api/persistent-agents/${agentId}/threads/${threadId}`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }),
	});
	assert(response.status === 200, `thread PUT should return 200, got ${response.status}: ${JSON.stringify(response.body)}`);
}

type Frame = Record<string, any>;

// The upgrade must carry the smoke auth header, which the browser-style global
// WebSocket cannot set; always use the ws package client (already present as
// @fastify/websocket's client library), whose constructor accepts headers.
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

	/** `cookie`: on the shared server, whose page it is (team-room-shared-server.ts). */
	static async connect(persistentAgentId: string, conversationId: string, cookie?: string): Promise<WsHarness> {
		const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${persistentAgentId}&conversationId=${conversationId}&modelProvider=openai-compatible&model=room-model`, { headers: { ...SMOKE_AUTH_HEADERS, ...(cookie ? { cookie } : {}) } });
		const harness = new WsHarness(socket);
		await new Promise<void>((resolve, reject) => {
			socket.addEventListener("open", () => resolve());
			socket.addEventListener("error", () => reject(new Error("websocket failed to connect")));
		});
		await harness.waitFor((frame) => frame.type === "ready", "ready frame");
		return harness;
	}

	send(frame: Frame): void {
		this.socket.send(JSON.stringify(frame));
	}

	/** The ready frame this page opened with. */
	get ready(): Frame {
		const ready = this.frames.find((frame) => frame.type === "ready");
		assert(ready, "the page has no ready frame");
		return ready;
	}

	close(): void {
		try { this.socket.close(); } catch {}
	}

	/** Wait for the first frame (at or after fromIndex) matching the predicate; returns its index. */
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

	framesFor(consultId: string, fromIndex = 0): Frame[] {
		return this.frames.slice(fromIndex).filter((frame) => frame.consultId === consultId);
	}
}

/** Consult starts are gated while the room's turn machinery is busy; retry until accepted. */
async function consultWhenIdle(ws: WsHarness, consultId: string, targetRoomId: string, question: string): Promise<number> {
	const deadline = Date.now() + 25_000;
	let attempt = 0;
	while (Date.now() < deadline) {
		const attemptId = `${consultId}_a${attempt++}`;
		const before = ws.frames.length;
		ws.send({ type: "consult", consultId: attemptId, targetRoomId, question });
		const index = await ws.waitFor((frame) => (frame.type === "consult_started" || frame.type === "consult_error") && frame.consultId === attemptId, `consult ${attemptId} outcome`, before);
		if (ws.frames[index].type === "consult_started") {
			return ws.waitFor((frame) => frame.type === "consult_end" && frame.consultId === attemptId, `consult ${attemptId} end`, index);
		}
		assert(/answering right now/.test(String(ws.frames[index].message)), `idle-retry consult should only be rejected by the turn gate, got: ${ws.frames[index].message}`);
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
	throw new Error("room never became idle for a consult");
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
	env.EXXETA_DETACHED_TURN_SILENCE_MS = String(SILENCE_LIMIT_MS);
	env.EXXETA_DETACHED_TURN_DEADLINE_MS = String(TOTAL_LIMIT_MS);
	return env;
}

/** Starts the server; `shared`: as a shared server whose people the smoke names (team-room-shared-server.ts). */
async function startServer(shared: boolean): Promise<ChildProcessWithoutNullStreams> {
	const started = spawn("npx", ["tsx", ...(shared ? ["--import", teamEntry] : []), "src/index.ts"], {
		shell: process.platform === "win32",
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: webServerDir,
		env: smokeEnv(),
	});
	started.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	started.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(started, baseUrl, 20_000);
	return started;
}

/** The consult worker's request whose prompt carries this question. */
function consultRequestFor(question: string): GatewayRequest | undefined {
	return gatewayRequests.find((request) => request.model === "consult-model" && request.body.includes(question));
}

/**
 * The frames a page sends when Ask again is clicked on the card a ready frame brought back, as the page builds them
 * (consult-stream.ts; App.tsx askConsultAgain and dispatchConsult, with the room not answering).
 */
function askAgainFrames(raw: unknown, consultId: string): Frame[] {
	const held = readHeldConsult(raw);
	assert(held, `the ready frame's consult should be read, got ${JSON.stringify(raw)}`);
	let state = reduceConsult(reduceConsult(createConsultState(), { type: "reattach", held }).state, { type: "failure_read", consultId: held.consultId, read: "listed" }).state;
	const again = askAgainOf(state, false);
	assert(again, `the cut card should offer Ask again, got ${JSON.stringify(state)}`);
	const requestedAt = "2026-11-28T12:00:00.000Z";
	const actions: ConsultAction[] = again.followUp ? [{ type: "followUp", consultId, question: again.question, requestedAt }] : [{ type: "dismiss" }, { type: "request", consultId, targetRoomId: again.targetRoomId, question: again.question, requestedAt }];
	const frames: Frame[] = [];
	for (const action of actions) {
		const result = reduceConsult(state, action);
		state = result.state;
		for (const effect of result.effects) {
			if (effect.kind === "send_done") frames.push({ type: "consult_done", consultId: effect.consultId });
			if (effect.kind === "send_consult") frames.push({ type: "consult", consultId: effect.consultId, targetRoomId: effect.targetRoomId, question: effect.question, ...(effect.priorExchanges?.length ? { priorExchanges: effect.priorExchanges } : {}), card: effect.card });
		}
	}
	return frames;
}

async function waitUntil(check: () => boolean | Promise<boolean>, label: string, timeoutMs = 20_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await check()) return;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error(`timed out waiting for ${label}`);
}

/** How many consults the asking room was billed for. */
async function consultTurnsBilled(roomId: string): Promise<number> {
	const usage = await requestJson("/api/usage");
	assert(usage.status === 200, `usage endpoint should return 200, got ${usage.status}`);
	return Number((usage.body?.byAgent ?? []).find((row: any) => row.agent === roomId)?.kinds?.consult?.turns ?? 0);
}

/**
 * Asks a consult on a fresh page, waits for its first words, and closes the page: the consult is left behind.
 * Returns its gateway request.
 */
async function consultAndLeave(roomId: string, conversationId: string, consultId: string, targetRoomId: string, question: string, cookie?: string, exchanges: unknown[] = []): Promise<GatewayRequest> {
	const page = await WsHarness.connect(roomId, conversationId, cookie);
	page.send({ type: "consult", consultId, targetRoomId, question, card: { requestedAt: "2026-11-28T10:00:00.000Z", asOfCheckpointAt: null, exchanges } });
	await page.waitFor((frame) => frame.type === "consult_delta" && frame.consultId === consultId, `${consultId} first words`);
	page.close();
	const request = consultRequestFor(question);
	assert(request, `${consultId}: the consult worker should have called the gateway`);
	return request;
}

let server: ChildProcessWithoutNullStreams | null = null;
const serverOutput: string[] = [];
let ws: WsHarness | null = null;
let ws2: WsHarness | null = null;

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;

	fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
	fs.mkdirSync(productAppRoot, { recursive: true, mode: 0o700 });
	fs.writeFileSync(
		path.join(agentDir, "models.json"),
		JSON.stringify(
			{
				providers: {
					"openai-compatible": {
						name: "Synthetic SSE Gateway",
						baseUrl: `http://127.0.0.1:${gatewayPort}/v1`,
						api: "openai-completions",
						models: [
							{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 },
							{ id: "consult-model", name: "Consult Model", contextWindow: 128000, maxTokens: 16384 },
						],
					},
				},
			},
			null,
			2,
		),
		{ mode: 0o600 },
	);
	fs.writeFileSync(
		path.join(agentDir, "auth.json"),
		JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-consult-streaming-key" } }, null, 2),
		{ mode: 0o600 },
	);
	fs.writeFileSync(
		path.join(productAppRoot, "openai-compatible-ai-profile.json"),
		JSON.stringify(
			{
				profileId: "openai-compatible",
				providerId: "openai-compatible",
				label: "Synthetic SSE Gateway",
				roomModels: [{ modelId: "room-model", label: "Room Model" }, { modelId: "consult-model", label: "Consult Model" }],
				maintenanceModel: "consult-model",
			},
			null,
			2,
		),
		{ mode: 0o600 },
	);
	fs.writeFileSync(path.join(productAppRoot, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });

	server = await startServer(false);

	const askerId = await createRoom("Consult Streaming Asker");
	const targetId = await consultedRoom("Consult Streaming Euler");
	const conversationId = `smokeconv_${Date.now().toString(36)}`;
	await prepareThread(askerId, conversationId);

	ws = await WsHarness.connect(askerId, conversationId);

	// --- 1. Happy path: started → deltas → end, streamed live -------------
	ws.send({ type: "consult", consultId: "c_happy", targetRoomId: targetId, question: "What did we decide about the pricing model?" });
	const startedIndex = await ws.waitFor((frame) => frame.type === "consult_started" && frame.consultId === "c_happy", "consult_started");
	const started = ws.frames[startedIndex];
	assert(started.targetRoomId === targetId, `consult_started should carry the target room id, got ${JSON.stringify(started)}`);
	assert(started.targetDisplayName === "Consult Streaming Euler", `consult_started should carry the target display name, got ${JSON.stringify(started)}`);
	assert(started.model?.provider === "openai-compatible" && started.model?.model === "consult-model", `consult_started should carry the locked consult model, got ${JSON.stringify(started.model)}`);

	const endIndex = await ws.waitFor((frame) => frame.type === "consult_end" && frame.consultId === "c_happy", "consult_end", startedIndex);
	const end = ws.frames[endIndex];
	const expectedAnswer = FAST_ANSWER_CHUNKS.join("");
	assert(end.text === expectedAnswer, `consult_end text should be the full answer, got ${JSON.stringify(end.text)}`);
	const deltas = ws.framesFor("c_happy").filter((frame) => frame.type === "consult_delta");
	assert(deltas.length >= 2, `expected streamed consult deltas, got ${deltas.length}`);
	assert(deltas.map((frame) => frame.delta).join("") === expectedAnswer, "joined consult deltas should equal the final text");
	assert(end.l1bFingerprint?.algorithm === "sha256" && /^[0-9a-f]{64}$/.test(String(end.l1bFingerprint?.value)), `consult_end should carry the L1b fingerprint, got ${JSON.stringify(end.l1bFingerprint)}`);
	assert(typeof end.generatedAt === "string" && end.generatedAt.length > 0, "consult_end should carry generatedAt");
	assert(Array.isArray(end.warnings) && end.warnings.includes("no memory has been written"), `consult_end should carry the no-write warning, got ${JSON.stringify(end.warnings)}`);
	assert(end.usage?.input > 0 && end.usage?.output > 0, `consult_end should carry worker usage, got ${JSON.stringify(end.usage)}`);

	// --- 2. Usage bills to the asking room with kind "consult" ------------
	const usage = await requestJson("/api/usage");
	assert(usage.status === 200, `usage endpoint should return 200, got ${usage.status}`);
	const askerUsage = (usage.body?.byAgent ?? []).find((row: any) => row.agent === askerId);
	assert(askerUsage?.kinds?.consult?.turns === 1, `consult usage should bill to the asking room as kind consult, got ${JSON.stringify(usage.body?.byAgent)}`);
	const targetUsage = (usage.body?.byAgent ?? []).find((row: any) => row.agent === targetId);
	assert(!targetUsage, `the consulted room must not be billed, got ${JSON.stringify(targetUsage)}`);

	// --- 2b. A question over the length a consult takes is refused before any model call; one at it is asked ---
	const overLong = `Over the length: ${"o".repeat(CONSULT_QUESTION_MAX_CHARS)}`;
	const beforeLong = ws.frames.length;
	ws.send({ type: "consult", consultId: "c_overlong", targetRoomId: targetId, question: overLong });
	const overLongIndex = await ws.waitFor((frame) => (frame.type === "consult_error" || frame.type === "consult_end") && frame.consultId === "c_overlong", "over-long consult outcome", beforeLong);
	assert(ws.frames[overLongIndex].type === "consult_error" && /question is too long/.test(String(ws.frames[overLongIndex].message)), `a question over ${CONSULT_QUESTION_MAX_CHARS} characters should be refused, got ${JSON.stringify(ws.frames[overLongIndex]).slice(0, 300)}`);
	assert(!consultRequestFor(overLong.slice(0, CONSULT_QUESTION_MAX_CHARS)), "a question over the length should reach no model, not even cut");
	const atLength = `At the length: ${"a".repeat(CONSULT_QUESTION_MAX_CHARS - "At the length: ".length)}`;
	ws.send({ type: "consult", consultId: "c_atlength", targetRoomId: targetId, question: atLength });
	const atLengthIndex = await ws.waitFor((frame) => (frame.type === "consult_error" || frame.type === "consult_end") && frame.consultId === "c_atlength", "at-length consult outcome", overLongIndex);
	assert(ws.frames[atLengthIndex].type === "consult_end" && consultRequestFor(atLength), `a question of exactly ${CONSULT_QUESTION_MAX_CHARS} characters should be asked, got ${JSON.stringify(ws.frames[atLengthIndex]).slice(0, 300)}`);

	// --- 3. One consult at a time ------------------------------------------
	const beforeBusy = ws.frames.length;
	ws.send({ type: "consult", consultId: "c_slow1", targetRoomId: targetId, question: `Take your time. ${SLOW_MARKER}` });
	await ws.waitFor((frame) => frame.type === "consult_started" && frame.consultId === "c_slow1", "slow consult started", beforeBusy);
	ws.send({ type: "consult", consultId: "c_second", targetRoomId: targetId, question: "Am I allowed?" });
	const secondRefused = await ws.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_second", "second consult rejected", beforeBusy);
	// The page's Ask again, disabled while one runs, says the same.
	assert(ws.frames[secondRefused].message === CONSULT_ALREADY_RUNNING, `a second consult should be refused with the words Ask again shows meanwhile, got ${ws.frames[secondRefused].message}`);

	// --- 4. Run-free: a prompt completes while the consult streams ---------
	ws.send({ type: "prompt", text: "Say hello." });
	const usageTurnIndex = await ws.waitFor((frame) => frame.type === "usage_turn", "prompt turn usage while consult runs", beforeBusy);
	assert(!ws.frames.slice(0, usageTurnIndex + 1).some((frame) => frame.type === "consult_end" && frame.consultId === "c_slow1"), "the prompt turn should complete while the slow consult is still streaming");
	const slowEndIndex = await ws.waitFor((frame) => frame.type === "consult_end" && frame.consultId === "c_slow1", "slow consult end", usageTurnIndex);
	assert(ws.frames[slowEndIndex].text === SLOW_ANSWER_CHUNKS.join("").trim(), `slow consult should still deliver its full answer, got ${JSON.stringify(ws.frames[slowEndIndex].text)}`);

	// --- 5. Start gate: no consult while the room is answering -------------
	const beforeGate = ws.frames.length;
	ws.send({ type: "prompt", text: `Answer slowly please. ${SLOW_MARKER}` });
	ws.send({ type: "consult", consultId: "c_gated", targetRoomId: targetId, question: "Can I start now?" });
	const gatedIndex = await ws.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_gated", "gated consult rejected", beforeGate);
	assert(/answering right now/.test(String(ws.frames[gatedIndex].message)), `start gate should name the in-flight turn, got: ${ws.frames[gatedIndex].message}`);
	await ws.waitFor((frame) => frame.type === "usage_turn", "slow prompt turn finished", beforeGate);

	// --- 5b. A message that ends without a turn holds nothing back: a consult right after its refusal starts ---
	const beforeRefusedEdit = ws.frames.length;
	ws.send({ type: "prompt", id: "edit_of_nothing", text: "An edit of no message.", edit: { replaces: "no_such_message", text: "An edit of no message." } });
	await ws.waitFor((frame) => frame.type === "edit_refused" && frame.replaces === "no_such_message", "the edit of no message is refused", beforeRefusedEdit);
	ws.send({ type: "consult", consultId: "c_after_refused", targetRoomId: targetId, question: "Can I start after a refused edit?" });
	const afterRefusedIndex = await ws.waitFor((frame) => (frame.type === "consult_started" || frame.type === "consult_error") && frame.consultId === "c_after_refused", "the consult after a refused edit", beforeRefusedEdit);
	assert(ws.frames[afterRefusedIndex].type === "consult_started", `a consult after a message that ended without a turn starts, got ${JSON.stringify(ws.frames[afterRefusedIndex]).slice(0, 300)}`);
	await ws.waitFor((frame) => (frame.type === "consult_end" || frame.type === "consult_error") && frame.consultId === "c_after_refused", "the consult after a refused edit ends", afterRefusedIndex);

	// --- 5c. Asked after the chat had words, the room hears to answer from its memory and that chat, and nothing narrows it ---
	const withChat = consultRequestFor("Can I start after a refused edit?");
	assert(withChat, "5c: the consult after a turn reached the model");
	assert(withChat.body.includes("Say hello.") && withChat.body.includes("and from the chat below that the question was asked in"), "5c: the consult after a turn carries the chat and says to answer from it");
	const trigger = JSON.parse(withChat.body)?.messages?.at(-1);
	assert(trigger?.role === "user" && !/memory/i.test(JSON.stringify(trigger.content)), `5c: the words that start the answer name no source of their own, got ${JSON.stringify(trigger)}`);

	// --- 6. Abort: consult_abort → "stopped by you", no consult_end --------
	const abortEndIndex = await (async () => {
		const before = ws!.frames.length;
		ws!.send({ type: "consult", consultId: "c_abort", targetRoomId: targetId, question: `Long one. ${SLOW_MARKER}` });
		// The turn gate may still be closing after the previous prompt; retry there.
		const outcome = await ws!.waitFor((frame) => (frame.type === "consult_started" || frame.type === "consult_error") && frame.consultId === "c_abort", "abort consult outcome", before);
		if (ws!.frames[outcome].type === "consult_error") {
			assert(/answering right now/.test(String(ws!.frames[outcome].message)), `unexpected consult rejection: ${ws!.frames[outcome].message}`);
			await new Promise((resolve) => setTimeout(resolve, 300));
			ws!.send({ type: "consult", consultId: "c_abort", targetRoomId: targetId, question: `Long one. ${SLOW_MARKER}` });
			return ws!.waitFor((frame) => frame.type === "consult_started" && frame.consultId === "c_abort", "abort consult started", outcome);
		}
		return outcome;
	})();
	await ws.waitFor((frame) => frame.type === "consult_delta" && frame.consultId === "c_abort", "abort consult first delta", abortEndIndex);
	ws.send({ type: "consult_abort", consultId: "c_abort" });
	const stoppedIndex = await ws.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_abort", "stopped consult error", abortEndIndex);
	assert(/stopped by you/i.test(String(ws.frames[stoppedIndex].message)), `abort should read as stopped by you, got: ${ws.frames[stoppedIndex].message}`);
	await new Promise((resolve) => setTimeout(resolve, 800));
	assert(!ws.framesFor("c_abort", stoppedIndex).some((frame) => frame.type === "consult_end"), "an aborted consult must not deliver consult_end");

	// --- 7. Stale consult_abort is ignored, later consults still work ------
	ws.send({ type: "consult_abort", consultId: "c_abort" });
	await consultWhenIdle(ws, "c_after_abort", targetId, "Still working?");

	// --- 8. Rejections: unknown target, self-consult -----------------------
	const beforeUnknown = ws.frames.length;
	ws.send({ type: "consult", consultId: "c_unknown", targetRoomId: "consult-streaming-missing", question: "Anyone home?" });
	const unknownIndex = await ws.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_unknown", "unknown target rejected", beforeUnknown);
	assert(/not found/.test(String(ws.frames[unknownIndex].message)), `unknown target should be a not-found error, got: ${ws.frames[unknownIndex].message}`);

	ws.send({ type: "consult", consultId: "c_self", targetRoomId: askerId, question: "Ask myself?" });
	const selfIndex = await ws.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_self", "self-consult rejected", beforeUnknown);
	assert(/cannot consult itself/.test(String(ws.frames[selfIndex].message)), `self-consult should be rejected, got: ${ws.frames[selfIndex].message}`);

	// --- 9. Leaving lets the consult finish; coming back shows it running, then its end live, and it joins.
	// On the desktop the first answer joined the conversation and the server holds no consult for it: the next question's
	// card carries no earlier exchange, and nothing from the page's copy.
	ws.close();
	ws = null;
	{
		const question = `Stay with me. ${LINGER_MARKER} left-running`;
		const first = await WsHarness.connect(askerId, conversationId);
		first.send({ type: "consult", consultId: "c_first", targetRoomId: targetId, question: "What happened before?", card: { requestedAt: "2026-11-28T08:59:00.000Z", asOfCheckpointAt: null, exchanges: [] } });
		const firstEnd = await first.waitFor((frame) => (frame.type === "consult_end" || frame.type === "consult_error") && frame.consultId === "c_first", "the first consult's end");
		assert(first.frames[firstEnd].type === "consult_end" && first.frames[firstEnd].text === FAST_ANSWER_CHUNKS.join(""), `the first consult should finish, got ${JSON.stringify(first.frames[firstEnd])}`);
		first.close();
		const pageCopy = [{ question: "What happened before?", answer: "The page's own, altered copy.", l1bFingerprint: null, generatedAt: "2026-11-28T09:00:00.000Z", asOfCheckpointAt: null, requestedAt: "2026-11-28T08:59:00.000Z" }];
		const request = await consultAndLeave(askerId, conversationId, "c_left", targetId, question, undefined, pageCopy);
		ws2 = await WsHarness.connect(askerId, conversationId);
		const held = ws2.ready.consult;
		assert(held?.consultId === "c_left" && held.phase === "streaming", `the ready frame should bring back the running consult, got ${JSON.stringify(held)}`);
		assert(held.question === question && held.requestedAt === "2026-11-28T10:00:00.000Z" && held.targetDisplayName === "Consult Streaming Euler" && held.model?.model === "consult-model", `the held consult should keep its card, got ${JSON.stringify(held)}`);
		assert(typeof held.text === "string" && held.text.length > 0, `the held consult should carry its words so far, got ${JSON.stringify(held.text)}`);
		assert(Array.isArray(held.exchanges) && held.exchanges.length === 0, `once the first answer joined, the held card carries no earlier exchange, and nothing from the page, got ${JSON.stringify(held.exchanges)}`);
		const endIndex = await ws2.waitFor((frame) => frame.type === "consult_end" && frame.consultId === "c_left", "the left consult's end, live");
		const live = ws2.framesFor("c_left").filter((frame) => frame.type === "consult_delta").map((frame) => frame.delta).join("");
		assert(`${held.text}${live}` === LINGER_ANSWER_CHUNKS.join(""), `the words so far and the live words should make the answer once, got ${JSON.stringify(held.text + live)}`);
		assert(ws2.frames[endIndex].text === LINGER_ANSWER_CHUNKS.join("").trim(), `the end should carry the whole answer, got ${JSON.stringify(ws2.frames[endIndex].text)}`);
		assert(request.finished && !request.aborted, "leaving must not abort the consult worker's provider request");
		const joinedAt = await ws2.waitFor((frame) => frame.type === "consult_joined" && frame.consultId === "c_left", "the answer joined the conversation");
		// On the desktop the room learns from the chat by itself, this answer included.
		const joinedBlocks: string[] = ws2.frames[joinedAt].pendingTransfers ?? [];
		assert(joinedBlocks.some((block) => block.split("\n").includes("room's own knowledge; this room may learn from it by itself.")) && !joinedBlocks.some((block) => block.includes("Remember")), `the joined answer's block says what keeps it on the desktop, got ${JSON.stringify(joinedBlocks)}`);
		ws2.close();
		ws2 = null;
		await consultAndLeave(askerId, conversationId, "c_after_gone", targetId, "And after that?", undefined, pageCopy);
		ws2 = await WsHarness.connect(askerId, conversationId);
		// Running still, its card carries no earlier exchange; finished already, it joined.
		const afterGone = ws2.ready.consult;
		if (afterGone) {
			assert(afterGone.consultId === "c_after_gone" && Array.isArray(afterGone.exchanges) && afterGone.exchanges.length === 0, `a question with no consult held should carry no earlier exchange, and nothing from the page, got ${JSON.stringify(afterGone.exchanges)}`);
			await ws2.waitFor((frame) => frame.type === "consult_joined" && frame.consultId === "c_after_gone", "the question's answer joined");
		} else assert((ws2.ready.joined ?? []).some((item: any) => item?.consultId === "c_after_gone"), `a question that finished while away joined, got ${JSON.stringify(ws2.ready)}`);
		ws2.close();
		ws2 = null;
	}

	// --- 10. Coming back after it finished: the card is there, ended, and the consult was billed
	{
		const billedBefore = await consultTurnsBilled(askerId);
		const question = `Finish without me. ${SLOW_MARKER} left-finished`;
		const request = await consultAndLeave(askerId, conversationId, "c_left_done", targetId, question);
		await waitUntil(() => request.finished || request.aborted, "the left consult's provider request to end");
		assert(request.finished && !request.aborted, "a consult left behind should run to its end");
		// Billed as its answer is kept: once the bill is there, so is the end.
		await waitUntil(async () => (await consultTurnsBilled(askerId)) === billedBefore + 1, "the consult left behind to be billed to the asking room");
		ws2 = await WsHarness.connect(askerId, conversationId);
		// On the desktop it joined the conversation while its asker was away: the ready frame brings the answer, no card.
		const joinedBack = (ws2.ready.joined ?? []).find((item: any) => item?.consultId === "c_left_done");
		assert(ws2.ready.consult === undefined && joinedBack?.answer === SLOW_ANSWER_CHUNKS.join("").trim(), `the ready frame should bring back the joined answer and no card, got ${JSON.stringify({ consult: ws2.ready.consult, joined: joinedBack })}`);

		// --- 11. Only a running consult counts toward one at a time: an answer that joined doesn't block the next
		ws2.send({ type: "consult", consultId: "c_after_held", targetRoomId: targetId, question: "Next one?" });
		await ws2.waitFor((frame) => frame.type === "consult_joined" && frame.consultId === "c_after_held", "a consult after one that joined");
		// Asked from a page showing Memory off: the answer stays out of learning for good, and its block says so.
		const offFrom = ws2.frames.length;
		ws2.send({ type: "consult", consultId: "c_asked_off", targetRoomId: targetId, question: "And with Memory off?", memoryOff: true });
		const offAt = await ws2.waitFor((frame) => frame.type === "consult_joined" && frame.consultId === "c_asked_off", "a consult asked with Memory off", offFrom);
		const offBlock = (ws2.frames[offAt].pendingTransfers ?? []).find((block: string) => block.includes("Question asked: And with Memory off?")) ?? "";
		assert(offBlock.split("\n").includes("room's own knowledge; this room keeps nothing of it.") && !offBlock.includes("may learn"), `the answer asked with Memory off says the room keeps nothing of it, got ${JSON.stringify(offBlock)}`);

		// --- 11b. A Stop that reaches the server after the answer joined changes nothing there: the answer stays in the
		// conversation for the person to see, and the page offers to take it out (consult-chat-hard-line-smoke.ts, CH10).
		ws2.send({ type: "consult_abort", consultId: "c_after_held" });
		ws2.close();
		ws2 = await WsHarness.connect(askerId, conversationId);
		assert(ws2.ready.consult === undefined && (ws2.ready.joined ?? []).some((item: any) => item?.consultId === "c_after_held"), `an answer that joined before the Stop reached the server stays joined, got ${JSON.stringify({ consult: ws2.ready.consult })}`);

		// --- 12. Dismiss or Add (consult_done): the card no longer comes back
		ws2.send({ type: "consult_done", consultId: "c_after_held" });
		ws2.close();
		ws2 = null;
		ws2 = await WsHarness.connect(askerId, conversationId);
		assert(ws2.ready.consult === undefined, `a consult its asker dismissed or added should not come back, got ${JSON.stringify(ws2.ready.consult)}`);

		// --- 12b. Dismissed as it is asked: no model call runs that no card could stop. The dismissal may land before the
		// call starts (no call) or just after (the call is cut at once); a call that answers on and on runs until a limit
		// cuts it only when the dismissal reached nothing.
		const dismissedQuestion = `Dismissed at once? ${ENDLESS_MARKER}`;
		ws2.send({ type: "consult", consultId: "c_dismissed_at_once", targetRoomId: targetId, question: dismissedQuestion });
		ws2.send({ type: "consult_done", consultId: "c_dismissed_at_once" });
		await ws2.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_dismissed_at_once", "the dismissed consult's run to end");
		const dismissedCall = consultRequestFor(dismissedQuestion);
		if (dismissedCall) await waitUntil(() => dismissedCall.closedAt !== undefined, "the dismissed consult's model call to close");
		assert(!dismissedCall || (dismissedCall.aborted && (dismissedCall.closedAt ?? 0) - dismissedCall.arrivedAt < SILENCE_LIMIT_MS), `a consult dismissed as it is asked should make no model call, or have it cut at once, got ${JSON.stringify(dismissedCall && { aborted: dismissedCall.aborted, ranMs: (dismissedCall.closedAt ?? 0) - dismissedCall.arrivedAt })}`);
		ws2.close();
		ws2 = null;
	}

	// --- 13. Stop works on a consult its asker came back to, and the stopped card is kept
	{
		const question = `Stop me later. ${LINGER_MARKER} left-stopped`;
		const request = await consultAndLeave(askerId, conversationId, "c_left_stop", targetId, question);
		ws2 = await WsHarness.connect(askerId, conversationId);
		assert(ws2.ready.consult?.phase === "streaming", `the consult should still run, got ${JSON.stringify(ws2.ready.consult)}`);
		ws2.send({ type: "consult_abort", consultId: "c_left_stop" });
		const stopped = await ws2.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_left_stop", "the came-back consult stopped");
		assert(/stopped by you/i.test(String(ws2.frames[stopped].message)), `Stop should read as stopped by you, got ${ws2.frames[stopped].message}`);
		await waitUntil(() => request.aborted, "Stop to reach the provider request");
		ws2.close();
		ws2 = null;
		ws2 = await WsHarness.connect(askerId, conversationId);
		const held = ws2.ready.consult;
		assert(held?.consultId === "c_left_stop" && held.phase === "stopped" && /stopped by you/i.test(String(held.error?.message)), `a stopped consult should come back stopped, got ${JSON.stringify(held)}`);
		ws2.send({ type: "consult_done", consultId: "c_left_stop" });
		ws2.close();
		ws2 = null;
	}

	// --- 14. The unwatched limits cut a consult with the draft line and bill what it used: silence, watched; the total, left
	{
		ws2 = await WsHarness.connect(askerId, conversationId);
		const billedBefore = await consultTurnsBilled(askerId);
		const silentAt = Date.now();
		ws2.send({ type: "consult", consultId: "c_silent", targetRoomId: targetId, question: `Then nothing. ${HANG_MARKER}` });
		const cut = await ws2.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_silent", "the silent consult cut", 0, 20_000);
		assert(ws2.frames[cut].message === CONSULT_TOO_LONG.message && ws2.frames[cut].code === CONSULT_TOO_LONG.code, `a silent consult should end with the time-limit line, got ${JSON.stringify(ws2.frames[cut])}`);
		assert(Date.now() - silentAt >= SILENCE_LIMIT_MS, "the silence limit cut too early");
		await waitUntil(() => consultRequestFor(`Then nothing. ${HANG_MARKER}`)?.aborted === true, "the silent consult's provider request to be aborted");
		ws2.send({ type: "consult_done", consultId: "c_silent" });
		// A provider that never sends a first word is cut at the same silence limit, not a longer first wait.
		ws2.send({ type: "consult", consultId: "c_mute", targetRoomId: targetId, question: `Not a word. ${MUTE_MARKER}` });
		const muteCut = await ws2.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_mute", "the mute consult cut", 0, 20_000);
		assert(ws2.frames[muteCut].code === CONSULT_TOO_LONG.code, `a consult whose provider never answers should end with the time-limit line, got ${JSON.stringify(ws2.frames[muteCut])}`);
		const mute = consultRequestFor(`Not a word. ${MUTE_MARKER}`);
		await waitUntil(() => mute?.closedAt !== undefined, "the mute consult's provider request to close");
		const muteWait = (mute?.closedAt ?? 0) - (mute?.arrivedAt ?? 0);
		assert(mute?.aborted === true && muteWait < SILENCE_LIMIT_MS * 1.5, `a provider that never answers should be cut at the silence limit (${SILENCE_LIMIT_MS} ms), waited ${muteWait} ms`);
		ws2.send({ type: "consult_done", consultId: "c_mute" });
		ws2.close();
		ws2 = null;
		const question = `Never stop. ${ENDLESS_MARKER}`;
		const startedAt = Date.now();
		const request = await consultAndLeave(askerId, conversationId, "c_endless", targetId, question);
		await waitUntil(() => request.aborted, "the endless consult to be cut by its total limit", TOTAL_LIMIT_MS + 15_000);
		assert(Date.now() - startedAt >= TOTAL_LIMIT_MS, "the total limit cut too early");
		ws2 = await WsHarness.connect(askerId, conversationId);
		const held = ws2.ready.consult;
		assert(held?.consultId === "c_endless" && held.phase === "failed" && held.error?.code === CONSULT_TOO_LONG.code && held.error?.message === CONSULT_TOO_LONG.message, `a consult cut while its asker was away should come back with the time-limit line, got ${JSON.stringify(held)}`);
		assert((await consultTurnsBilled(askerId)) === billedBefore + 3, "each consult a limit cut is recorded on the asking room with what it used, nothing for the one whose provider never answered");
		assert(CONSULT_TOO_LONG.code === CONSULT_TIME_LIMIT_CODE, "the page knows a cut by the server's own code");

		// --- 14b. Ask again on the cut card: the same question to the same room, as a new consult; the cut card goes.
		const askAgainAt = ws2.frames.length;
		for (const frame of askAgainFrames(held, "c_endless_again")) ws2.send(frame);
		await ws2.waitFor((frame) => frame.type === "consult_gone" && frame.consultId === "c_endless", "the cut card gone", askAgainAt);
		const againStarted = await ws2.waitFor((frame) => (frame.type === "consult_started" || frame.type === "consult_error") && frame.consultId === "c_endless_again", "the consult asked again", askAgainAt);
		assert(ws2.frames[againStarted].type === "consult_started" && ws2.frames[againStarted].targetRoomId === targetId, `Ask again should start a consult to the same room, got ${JSON.stringify(ws2.frames[againStarted])}`);
		await waitUntil(() => gatewayRequests.filter((each) => each.model === "consult-model" && each.body.includes(question)).length === 2, "the same question asked again");
		ws2.send({ type: "consult_abort", consultId: "c_endless_again" });
		await ws2.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_endless_again", "the consult asked again, stopped", askAgainAt);
		ws2.send({ type: "consult_done", consultId: "c_endless_again" });
		ws2.close();
		ws2 = null;
	}

	// --- 14c. Ask again on a question cut after an answer that joined: on the desktop the first answer is the
	// conversation's, so the cut card holds no earlier exchange and Ask again sends the question alone; the asker's other
	// page sees it start, so its own Ask again waits.
	{
		const settled = "What is settled?";
		const base = await WsHarness.connect(askerId, conversationId);
		base.send({ type: "consult", consultId: "c_settled", targetRoomId: targetId, question: settled, card: { requestedAt: "2026-11-28T11:00:00.000Z", asOfCheckpointAt: null, exchanges: [] } });
		const settledEnd = await base.waitFor((frame) => frame.type === "consult_end" && frame.consultId === "c_settled", "the first exchange's end");
		const earlier = [{ question: settled, answer: base.frames[settledEnd].text, l1bFingerprint: base.frames[settledEnd].l1bFingerprint, generatedAt: base.frames[settledEnd].generatedAt, asOfCheckpointAt: null, requestedAt: "2026-11-28T11:00:00.000Z" }];
		const followUp = `And after that? ${HANG_MARKER} follow-up`;
		base.send({ type: "consult", consultId: "c_follow_cut", targetRoomId: targetId, question: followUp, priorExchanges: [{ question: settled, answerMarkdown: earlier[0].answer }], card: { requestedAt: "2026-11-28T11:01:00.000Z", asOfCheckpointAt: null, exchanges: earlier } });
		const followCut = await base.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_follow_cut", "the follow-up cut", 0, 20_000);
		assert(base.frames[followCut].code === CONSULT_TOO_LONG.code, `the silent follow-up should be cut by the limit, got ${JSON.stringify(base.frames[followCut])}`);
		base.close();
		const pageOne = await WsHarness.connect(askerId, conversationId);
		const pageTwo = await WsHarness.connect(askerId, conversationId);
		const cut = pageTwo.ready.consult;
		assert(cut?.consultId === "c_follow_cut" && cut.phase === "failed" && cut.exchanges?.length === 0, `the cut question should come back with no earlier exchange, the first answer having joined, got ${JSON.stringify(cut)}`);
		const frames = askAgainFrames(cut, "c_follow_again");
		assert(frames.length === 2 && frames[0].type === "consult_done" && frames[0].consultId === "c_follow_cut" && frames[1].type === "consult" && frames[1].question === followUp && !frames[1].priorExchanges?.length, `a cut question's Ask again should let the cut card go and send it alone, got ${JSON.stringify(frames)}`);
		const otherPageAt = pageOne.frames.length;
		for (const frame of frames) pageTwo.send(frame);
		await pageOne.waitFor((frame) => frame.type === "consult_started" && frame.consultId === "c_follow_again", "the other page told it started", otherPageAt);
		const pageThree = await WsHarness.connect(askerId, conversationId);
		const again = pageThree.ready.consult;
		assert(again?.consultId === "c_follow_again" && again.phase === "streaming" && again.question === followUp && again.exchanges?.length === 0, `the question asked again should come back running, alone, got ${JSON.stringify(again)}`);
		pageTwo.send({ type: "consult_abort", consultId: "c_follow_again" });
		await pageTwo.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_follow_again", "the follow-up asked again, stopped");
		pageTwo.send({ type: "consult_done", consultId: "c_follow_again" });
		await pageOne.waitFor((frame) => frame.type === "consult_gone" && frame.consultId === "c_follow_again", "the dismissed follow-up gone", otherPageAt);
		for (const page of [pageOne, pageTwo, pageThree]) page.close();
	}

	// --- 15. With the page closed, what ends the conversation or a room drops the consult, and its late answer goes nowhere
	{
		// A new conversation.
		const left = await consultAndLeave(askerId, conversationId, "c_drop_new", targetId, `New conversation. ${LINGER_MARKER}`);
		const nextConversation = `${conversationId}_next`;
		await prepareThread(askerId, nextConversation);
		await waitUntil(() => left.aborted, "a new conversation to stop the consult");
		ws2 = await WsHarness.connect(askerId, conversationId);
		assert(ws2.ready.consult === undefined, `a consult of a conversation the room left should not come back, got ${JSON.stringify(ws2.ready.consult)}`);
		ws2.close();
		ws2 = null;

		// Forget of that conversation.
		const forgetConversation = `${conversationId}_forget`;
		await prepareThread(askerId, forgetConversation);
		const forgotten = await consultAndLeave(askerId, forgetConversation, "c_drop_forget", targetId, `Forget me. ${LINGER_MARKER}`);
		const forget = await (await askForget(`${baseUrl}/api/persistent-agents/${askerId}/memento`, forgetConversation))();
		assert(forget.status === 200, `Forget should succeed, got ${forget.status}: ${await forget.text()}`);
		await waitUntil(() => forgotten.aborted, "Forget to stop the consult");

		// Archiving the consulted room, and deleting it.
		const archivedTarget = await consultedRoom("Consult Streaming Archived");
		const freshConversation = `${conversationId}_fresh`;
		await prepareThread(askerId, freshConversation);
		const ofArchived = await consultAndLeave(askerId, freshConversation, "c_drop_archive_b", archivedTarget, `Archive B. ${LINGER_MARKER}`);
		const archived = await requestJson(`/api/persistent-agents/${archivedTarget}/archive`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmation: `DELETE ${archivedTarget}` }) });
		assert(archived.status === 200, `archiving the consulted room should succeed, got ${archived.status}: ${JSON.stringify(archived.body)}`);
		await waitUntil(() => ofArchived.aborted, "archiving the consulted room to stop the consult");
		ws2 = await WsHarness.connect(askerId, freshConversation);
		assert(ws2.ready.consult === undefined, `a consult of an archived room should not come back, got ${JSON.stringify(ws2.ready.consult)}`);
		ws2.close();
		ws2 = null;
		const deletedTarget = await consultedRoom("Consult Streaming Deleted");
		const ofDeleted = await consultAndLeave(askerId, freshConversation, "c_drop_delete_b", deletedTarget, `Delete B. ${LINGER_MARKER}`);
		assert((await requestJson(`/api/persistent-agents/${deletedTarget}/archive`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmation: `DELETE ${deletedTarget}` }) })).status === 200, "archiving before deleting should succeed");
		const deleted = await requestJson(`/api/persistent-agents/${deletedTarget}/purge`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmation: `DELETE ${deletedTarget} FOREVER` }) });
		assert(deleted.status === 200, `deleting the consulted room should succeed, got ${deleted.status}: ${JSON.stringify(deleted.body)}`);
		await waitUntil(() => ofDeleted.aborted, "deleting the consulted room to stop the consult");

		// Deleting the asking room.
		const goneAsker = await createRoom("Consult Streaming Gone Asker");
		const goneConversation = `smokeconv_gone_${Date.now().toString(36)}`;
		await prepareThread(goneAsker, goneConversation);
		const billedBeforeGone = await consultTurnsBilled(goneAsker);
		const ofGone = await consultAndLeave(goneAsker, goneConversation, "c_drop_delete_a", targetId, `Delete A. ${LINGER_MARKER}`);
		// Deleted straight away, not archived first; the room is free once the server has seen its page leave.
		let goneDeleted: { status: number; body: any } = { status: 0, body: null };
		await waitUntil(async () => {
			goneDeleted = await requestJson(`/api/persistent-agents/${goneAsker}/purge`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmation: `DELETE ${goneAsker} FOREVER` }) });
			return goneDeleted.status !== 409;
		}, "the asking room to be free to delete");
		assert(goneDeleted.status === 200, `deleting the asking room should succeed, got ${goneDeleted.status}: ${JSON.stringify(goneDeleted.body)}`);
		await waitUntil(() => ofGone.aborted, "deleting the asking room to stop the consult");
		// The stopped consult's last writes (what it used, then its record) come after the deletion: none may make the room's folder again.
		await waitUntil(async () => (await consultTurnsBilled(goneAsker)) > billedBeforeGone, "the stopped consult to be recorded");
		const goneFolder = path.join(productAppRoot, "personalized-agents", goneAsker);
		const watchUntil = Date.now() + 2000;
		while (Date.now() < watchUntil) {
			assert(!fs.existsSync(goneFolder), `a consult stopped by its room's deletion should not make the room's folder again: ${fs.existsSync(goneFolder) ? fs.readdirSync(goneFolder, { recursive: true }).join(", ") : ""}`);
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	}

	// --- 16. On a shared server only the asker's pages are shown the consult, while they watch and when they come back
	await stopSmokeServer(server);
	server = await startServer(true);
	{
		const lena = "smoke_person=smoke-person-a; smoke_shares_with=smoke-person-b";
		const ben = "smoke_person=smoke-person-b";
		const sharedConversation = `smokeconv_shared_${Date.now().toString(36)}`;
		await prepareThread(askerId, sharedConversation);
		ws = await WsHarness.connect(askerId, sharedConversation, lena);
		ws2 = await WsHarness.connect(askerId, sharedConversation, ben);
		ws.send({ type: "consult", consultId: "c_shared", targetRoomId: targetId, question: `Mine alone. ${LINGER_MARKER}`, card: { requestedAt: "2026-11-28T11:00:00.000Z", asOfCheckpointAt: null, exchanges: [] } });
		await ws.waitFor((frame) => frame.type === "consult_delta" && frame.consultId === "c_shared", "the asker's consult words");
		// Ben's consult is his own: Lena's running one doesn't block it.
		ws2.send({ type: "consult", consultId: "c_shared_ben", targetRoomId: targetId, question: "Ben asks too." });
		await ws2.waitFor((frame) => frame.type === "consult_end" && frame.consultId === "c_shared_ben", "the other person's own consult");
		// His Stop after it finished changes nothing here: on a shared server a whole answer waits for his Add (checked below).
		ws2.send({ type: "consult_abort", consultId: "c_shared_ben" });
		// Ben's Dismiss naming Lena's consult, one naming no consult, and one with no id reach nothing: hers runs on.
		ws2.send({ type: "consult_done", consultId: "c_shared" });
		ws2.send({ type: "consult_done", consultId: "c_shared_none" });
		ws2.send({ type: "consult_done" });
		await ws.waitFor((frame) => frame.type === "consult_delta" && frame.consultId === "c_shared", "the asker's consult still answering after another person's Dismiss", ws.frames.length);
		assert(!ws.frames.some((frame) => frame.type === "consult_gone"), `another person's Dismiss must not drop the asker's card, got ${JSON.stringify(ws.frames.filter((frame) => frame.type === "consult_gone"))}`);
		ws.close();
		ws = null;
		await waitUntil(() => consultRequestFor(`Mine alone. ${LINGER_MARKER}`)?.finished === true, "the asker's consult to finish with only another person in the room");
		assert(consultRequestFor(`Mine alone. ${LINGER_MARKER}`)?.aborted === false, "another person's Dismiss must not stop the asker's consult");
		assert(ws2.framesFor("c_shared").length === 0 && !ws2.frames.some((frame) => frame.type === "consult_gone"), `another person's page must not be shown the asker's consult, nor a card gone, got ${JSON.stringify(ws2.frames.filter((frame) => frame.consultId === "c_shared" || frame.type === "consult_gone"))}`);
		// Lena joins the room Ben kept open, then Ben steps out and back in: each is shown their own.
		ws = await WsHarness.connect(askerId, sharedConversation, lena);
		const held = ws.ready.consult;
		assert(held?.consultId === "c_shared" && held.phase === "done" && held.end?.text === LINGER_ANSWER_CHUNKS.join("").trim(), `the asker coming back is shown their consult, ended, got ${JSON.stringify(held)}`);
		ws2.close();
		ws2 = await WsHarness.connect(askerId, sharedConversation, ben);
		assert(ws2.ready.consult?.consultId === "c_shared_ben", `another person coming back is shown only their own consult, got ${JSON.stringify(ws2.ready.consult)}`);
		assert(ws2.ready.consult?.phase === "done" && !ws2.frames.some((frame) => frame.type === "consult_error" && frame.consultId === "c_shared_ben"), `on a shared server a Stop after the answer finished leaves it done, for the person to add, got ${JSON.stringify(ws2.ready.consult?.phase)}`);
		// The asker's own Dismiss drops it, on her page only; she no longer gets it back, and Ben keeps his.
		ws.send({ type: "consult_done", consultId: "c_shared" });
		await ws.waitFor((frame) => frame.type === "consult_gone" && frame.consultId === "c_shared", "the asker's own Dismiss");
		assert(!ws2.frames.some((frame) => frame.type === "consult_gone"), "the asker's Dismiss must not reach another person's page");
		ws.close();
		ws = await WsHarness.connect(askerId, sharedConversation, lena);
		assert(ws.ready.consult == null, `a consult its asker dismissed must not come back, got ${JSON.stringify(ws.ready.consult)}`);
		ws2.close();
		ws2 = await WsHarness.connect(askerId, sharedConversation, ben);
		assert(ws2.ready.consult?.consultId === "c_shared_ben", `the asker's Dismiss must leave another person's consult, got ${JSON.stringify(ws2.ready.consult)}`);

		// Two of Ben's pages both Add his consult before either hears the other: the conversation keeps one item of it.
		const added = (consultId: string, answer: string) => ({ kind: "consult", id: consultItemId(consultId), consultId, targetRoomId: targetId, targetDisplayName: "Consult Target", question: "Ben asks too.", answer, l1bFingerprint: "sha256:ab", consultedAt: 1, transferred: true });
		const save = async (items: unknown[]) => {
			const saved = await requestJson(`/api/persistent-agents/${askerId}/threads/${sharedConversation}`, { method: "PUT", headers: { "content-type": "application/json", cookie: ben }, body: JSON.stringify({ state: "active", origin: "launcher", items }) });
			assert(saved.status === 200, `a page's save should succeed, got ${saved.status}: ${JSON.stringify(saved.body)}`);
		};
		await save([added("c_shared_ben", "Ben's answer.")]);
		await save([added("c_shared_ben", "Ben's answer.")]);
		// A different consult added on one page still lands beside it.
		await save([added("c_shared_ben_next", "Ben's next answer.")]);
		const stored = await requestJson(`/api/persistent-agents/${askerId}/threads/${sharedConversation}`, { headers: { cookie: ben } });
		const consultItems = (stored.body?.thread?.items ?? stored.body?.items ?? []).filter((item: any) => item.kind === "consult");
		assert(consultItems.filter((item: any) => item.consultId === "c_shared_ben").length === 1 && consultItems.some((item: any) => item.consultId === "c_shared_ben_next"), `two pages' Adds of one consult should store it once, beside another consult's, got ${JSON.stringify(consultItems.map((item: any) => [item.id, item.consultId]))}`);

		// Ben's Stop naming Lena's running consult reaches nothing: it answers on. Her own Stop ends it.
		const stoppable = `Mine to stop. ${LINGER_MARKER}`;
		ws.send({ type: "consult", consultId: "c_shared_stop", targetRoomId: targetId, question: stoppable, card: { requestedAt: "2026-11-28T11:05:00.000Z", asOfCheckpointAt: null, exchanges: [] } });
		await ws.waitFor((frame) => frame.type === "consult_delta" && frame.consultId === "c_shared_stop", "the asker's second consult words");
		ws2.send({ type: "consult_abort", consultId: "c_shared_stop" });
		await ws.waitFor((frame) => (frame.type === "consult_delta" || frame.type === "consult_error") && frame.consultId === "c_shared_stop", "the asker's consult answering on, or ended, after another person's Stop", ws.frames.length);
		assert(!ws.frames.some((frame) => frame.type === "consult_error" && frame.consultId === "c_shared_stop") && consultRequestFor(stoppable)?.aborted === false, `another person's Stop must not stop the asker's consult, got ${JSON.stringify(ws.framesFor("c_shared_stop").filter((frame) => frame.type === "consult_error"))}`);
		ws.send({ type: "consult_abort", consultId: "c_shared_stop" });
		const ownStop = ws.frames[await ws.waitFor((frame) => frame.type === "consult_error" && frame.consultId === "c_shared_stop", "the asker's own Stop")];
		assert(ownStop.message === "Consult stopped by you.", `the asker's own Stop should end it as stopped by them, got ${JSON.stringify(ownStop)}`);
		await waitUntil(() => consultRequestFor(stoppable)?.aborted === true, "the asker's Stop to reach the provider request");
	}

	console.log("consult streaming smoke passed");
} catch (error) {
	const output = serverOutput.join("").trim();
	if (output) console.error(output.split("\n").slice(-80).join("\n"));
	console.error(error instanceof Error ? error.stack || error.message : error);
	console.error(`temp HOME preserved for inspection: ${tempHome}`);
	process.exitCode = 1;
} finally {
	try { ws?.close(); } catch {}
	try { ws2?.close(); } catch {}
	await stopSmokeServer(server ?? undefined);
	gateway.close();
	if (process.exitCode == null || process.exitCode === 0) {
		fs.rmSync(tempHome, { recursive: true, force: true });
	}
}
