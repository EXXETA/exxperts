// What a desktop room is sent before the person's words, as the provider really receives it, and how much of it.
//
// Each tool says what it is for in its own description. The "## Room tools" list said it again in the system prompt,
// so on the desktop it is gone; a shared server's rooms still get it (room-socket.ts).
//
// This smoke spawns the real server against a synthetic gateway, runs three turns over a websocket, and reads the
// system prompt and the tools out of the request body the gateway received. It pins:
//   1. no list of tools in the system prompt, no live section in it (those ride the room-state message), and nothing
//      after the installation section but what the boot prompt holds;
//   2. every room tool is offered with a description of its own;
//   3. the system prompt and the tools of a new room stay inside a bound, so what was cut doesn't grow back unseen;
//   4. a second turn sends the same system prompt, byte for byte;
//   5. with Learning off the turn offers the forget and not the learn.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { roomBrowserRunsHere } from "../src/room-browser/engine.js";
import { authedFetch, freePort, type AuthedFetchInit, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-tools-stanza-home-"));
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const agentDir = path.join(tempHome, ".exxperts", "agent");
const productAppRoot = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(productAppRoot, "personalized-agents");

// The browser is offered only where a Chromium, Chrome or Edge is found, which a test machine may lack.
const ROOM_TOOLS = ["memory_recall", "memory_learn_now", "memory_forget", "read_file", "search_file", ...(await roomBrowserRunsHere() ? ["browser"] : []), "start_job", "check_jobs", "suggest_task", "change_task", "suggest_room", "exxperts_guide"];
/** The most characters a new room's system prompt and its tools may take: raise one only when tests with real AIs show the need. */
const SYSTEM_MAX_CHARS = 8_200;
const TOOLS_MAX_CHARS = 25_500;
/** What the tools for commands and files may take on top, where commands run in a box, as on a Windows PC: few test machines have one. */
const COMMAND_TOOLS_MAX_CHARS = 8_000;
/** Rides each prompt, so a captured request can be tied to the turn that caused it. */
const TURN_TOKEN = "TURN_TOKEN_ROOM_TOOLS_STANZA";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// ---------------------------------------------------------------------------
// The gateway: it answers nothing interesting and keeps every request body.
// ---------------------------------------------------------------------------
const gatewayRequests: string[] = [];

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
		gatewayRequests.push(body);
		let parsed: any = {};
		try { parsed = JSON.parse(body); } catch {}
		const base = { id: `cmpl_${gatewayRequests.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: String(parsed?.model ?? "room-model") };
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Noted." }, finish_reason: null }] }));
		res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 10, total_tokens: 910 } }));
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function requestJson(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, {
		...init,
		headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
	});
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

/** The text of a chat message, whatever shape the request wrapped it in. */
function messageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part) => String((part as { text?: unknown })?.text ?? "")).join("\n");
}

/** How often a needle occurs in a haystack. */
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

	static async connect(persistentAgentId: string, conversationId: string): Promise<WsHarness> {
		const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${persistentAgentId}&conversationId=${conversationId}&modelProvider=openai-compatible&model=room-model&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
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

	async waitFor(predicate: (frame: Frame) => boolean, label: string, fromIndex = 0, timeoutMs = 20_000): Promise<number> {
		const deadline = Date.now() + timeoutMs;
		let index = fromIndex;
		while (Date.now() < deadline) {
			for (; index < this.frames.length; index++) {
				if (predicate(this.frames[index])) return index;
			}
			await sleep(25);
		}
		const errors = this.frames.filter((frame) => String(frame.type).includes("error")).map((frame) => frame.message).join(" | ");
		throw new Error(`timed out waiting for ${label}; saw frame types: ${this.frames.map((frame) => frame.type).join(", ")}${errors ? `; errors: ${errors}` : ""}`);
	}
}

/** One whole turn. A prompt that lands inside the previous turn's bookkeeping is retried. */
async function runTurn(harness: WsHarness, text: string): Promise<void> {
	for (let attempt = 0; attempt < 40; attempt++) {
		const fromIndex = harness.frames.length;
		harness.send({ type: "prompt", text });
		const settledIndex = await harness.waitFor(
			(frame) => (frame.type === "event" && frame.event?.type === "agent_end") || (frame.type === "error" && /still running|is cancelling/.test(String(frame.message ?? ""))),
			"turn end",
			fromIndex,
		);
		if (harness.frames[settledIndex].type !== "error") return;
		await sleep(250);
	}
	throw new Error("the room never accepted a new turn");
}

function smokeEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_OAUTH_TOKEN", "OPENAI_API_KEY", "AZURE_OPENAI_API_KEY", "EXXETA_AI_API_KEY", "COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "GEMINI_API_KEY", "GOOGLE_CLOUD_API_KEY", "OPENROUTER_API_KEY"]) {
		delete env[key];
	}
	env.HOME = tempHome;
	env.USERPROFILE = tempHome;
	env.PORT = String(port);
	Object.assign(env, SMOKE_SERVER_AUTH_ENV);
	env.EXXETA_HOME = repoRoot;
	env.EXXPERTS_CODING_AGENT_DIR = agentDir;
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
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: {
			"openai-compatible": {
				name: "Synthetic Gateway",
				baseUrl: `http://127.0.0.1:${gatewayPort}/v1`,
				api: "openai-completions",
				models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }],
			},
		},
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-room-tools-stanza-key" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(productAppRoot, "openai-compatible-ai-profile.json"), JSON.stringify({
		profileId: "openai-compatible",
		providerId: "openai-compatible",
		label: "Synthetic Gateway",
		roomModels: [{ modelId: "room-model", label: "Room Model" }],
		maintenanceModel: "room-model",
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(productAppRoot, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });

	server = startSmokeServer({
		env: smokeEnv(),
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 20_000);

	const created = await requestJson("/api/persistent-agents", {
		method: "POST",
		body: JSON.stringify({ displayName: "Room Tools Stanza Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }),
	});
	assert(created.status === 201, `room creation should return 201, got ${created.status}: ${JSON.stringify(created.body)}`);
	const roomId = String(created.body?.agent?.id ?? "");
	assert(roomId, `room creation should return an agent id, got ${JSON.stringify(created.body)}`);
	const conversationId = `stanzaconv_${Date.now().toString(36)}`;
	const seeded = await requestJson(`/api/persistent-agents/${encodeURIComponent(roomId)}/threads/${encodeURIComponent(conversationId)}`, {
		method: "PUT",
		body: JSON.stringify({ state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }),
	});
	assert(seeded.status === 200, `thread seed should return 200, got ${seeded.status}: ${JSON.stringify(seeded.body).slice(0, 300)}`);

	ws = await WsHarness.connect(roomId, conversationId);
	await ws.waitFor((frame) => frame.type === "ready", "the room's ready frame");
	await runTurn(ws, `Say something short. ${TURN_TOKEN} 1`);

	// --- The prompt the provider received ------------------------------------
	const firstBody = gatewayRequests.find((body) => body.includes(`${TURN_TOKEN} 1`));
	assert(firstBody, `the turn should have reached the gateway, got ${gatewayRequests.length} requests`);
	const firstRequest = JSON.parse(firstBody!);
	const messages: any[] = Array.isArray(firstRequest.messages) ? firstRequest.messages : [];
	assert(messages[0]?.role === "system", `the first message should be the system prompt, got role ${JSON.stringify(messages[0]?.role)}`);
	const systemPrompt = messageText(messages[0].content);
	assert(systemPrompt.length > 0, "the system prompt should not be empty");

	assert(!systemPrompt.includes("## Room tools"), "a desktop room's system prompt lists no tools");
	assert(!systemPrompt.includes("\n\n## Current workspace\n") && !systemPrompt.includes("Current date"), "the live facts ride the room-state message, not the system prompt");
	const thread = await requestJson(`/api/persistent-agents/${encodeURIComponent(roomId)}/threads/${encodeURIComponent(conversationId)}`);
	const snapshotRelPath = String(thread.body?.thread?.runtime?.bootPromptSnapshotRelPath ?? "");
	assert(snapshotRelPath, `the thread should name its boot-prompt snapshot, got ${JSON.stringify(thread.body?.thread?.runtime)}`);
	const snapshot = fs.readFileSync(path.join(agentsRoot, roomId, snapshotRelPath), "utf-8");
	assert(systemPrompt.startsWith(snapshot.trimEnd()) && systemPrompt.slice(snapshot.trimEnd().length).trim().startsWith("---\n\n# This app\n\n"), `the boot prompt opens it and only the words on this version follow, and the tail of it reads:\n${systemPrompt.slice(-600)}`);
	pass("the system prompt is the boot prompt and the installation section");

	const offered = new Map<string, string>((firstRequest.tools ?? []).map((tool: any) => [String(tool?.function?.name ?? tool?.name ?? ""), String(tool?.function?.description ?? tool?.description ?? "")]));
	for (const name of ROOM_TOOLS) assert((offered.get(name) ?? "").length > 40, `${name} is offered and says what it is for, got ${JSON.stringify(offered.get(name))}`);
	pass("every room tool is offered with its own description");

	const toolChars = JSON.stringify(firstRequest.tools ?? []).length;
	const toolsMax = TOOLS_MAX_CHARS + (offered.has("bash") ? COMMAND_TOOLS_MAX_CHARS : 0);
	console.log(`  (the system prompt takes ${systemPrompt.length} of ${SYSTEM_MAX_CHARS} characters, the tools ${toolChars} of ${toolsMax})`);
	assert(systemPrompt.length <= SYSTEM_MAX_CHARS, `a new room's system prompt may take ${SYSTEM_MAX_CHARS} characters, and takes ${systemPrompt.length}`);
	assert(toolChars <= toolsMax, `a new room's tools may take ${toolsMax} characters, and take ${toolChars}`);
	pass("what a new room is sent stays inside its bound");

	await runTurn(ws, `Say something short again. ${TURN_TOKEN} 2`);
	const secondBody = gatewayRequests.find((body) => body.includes(`${TURN_TOKEN} 2`));
	assert(secondBody, `the second turn should have reached the gateway, got ${gatewayRequests.length} requests`);
	const secondPrompt = messageText(JSON.parse(secondBody!).messages?.[0]?.content);
	assert(secondPrompt === systemPrompt, "the second turn sends the same system prompt");
	pass("a second turn sends the same system prompt");

	// --- Learning off: the forget stays, the learn goes -------------------
	await waitForTurnSettled(requestJson, roomId, "the second turn settles before the switch moves");
	const switched = await requestJson(`/api/persistent-agents/${encodeURIComponent(roomId)}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
	assert(switched.status === 200 && switched.body?.on === false, `Learning switches off, got ${switched.status}: ${JSON.stringify(switched.body)}`);
	await runTurn(ws, `Say something short with Learning off. ${TURN_TOKEN} 3`);
	const offBody = gatewayRequests.find((body) => body.includes(`${TURN_TOKEN} 3`));
	assert(offBody, `the turn with Learning off should have reached the gateway, got ${gatewayRequests.length} requests`);
	const offRequest = JSON.parse(offBody!);
	const offPrompt = messageText(offRequest.messages?.[0]?.content);
	assert(offPrompt.includes("Learning is off in this room"), "the turn goes with the Learning-off rules");
	const offTools: string[] = (offRequest.tools ?? []).map((tool: any) => String(tool?.function?.name ?? tool?.name ?? ""));
	assert(offTools.includes("memory_forget") && !offTools.includes("memory_learn_now"), `with Learning off the turn offers the forget and not the learn, got ${JSON.stringify(offTools)}`);
	pass("with Learning off the turn keeps the forget and drops the learn");

	ws.close();
	ws = null;
	console.log(`persistent-room-tools-stanza-smoke: ${passes} checks passed`);
} catch (error) {
	console.error(`persistent-room-tools-stanza-smoke FAILED: ${(error as Error).message}`);
	if (serverOutput.length > 0) console.error(serverOutput.join("").slice(-4000));
	process.exitCode = 1;
} finally {
	try { ws?.close(); } catch {}
	if (server) await stopSmokeServer(server);
	try { (gateway as any).closeAllConnections?.(); } catch {}
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	try { fs.rmSync(tempHome, { recursive: true, force: true }); } catch {}
}
