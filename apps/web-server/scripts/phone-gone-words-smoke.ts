// What a phone sent into a running answer, when the phone loses its access before the answer takes it.
//
// Per row: the phone asks, the model starts to answer and waits, the phone sends a second message, which the answer
// holds; then, at the computer, the phone is removed, set to viewing only, or the room is hidden from phones. The answer
// goes on to its end. The model never reads the second message, and the computer finds it held in the chat, not sent.
// Beside it: with nothing changed the model reads it, also once another phone was removed.
//
// Run: npx tsx apps/web-server/scripts/phone-gone-words-smoke.ts
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { pairDevice } from "./smoke-pairing.js";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const waitUntil = waitEvery(30, 20_000);

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-phone-gone-words-")));
const home = path.join(tempRoot, "home");
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

// The model: an answer to a question that says "wait" is begun, and goes on once the row lets it.
const asked: string[] = [];
let letGo = () => {};
let waiting: Promise<void>;
const holdAnswers = () => { waiting = new Promise((resolve) => { letGo = resolve; }); };
holdAnswers();
const model = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", async () => {
		const messages: any[] = JSON.parse(body || "{}").messages ?? [];
		const words = JSON.stringify(messages);
		asked.push(words);
		res.writeHead(200, { "content-type": "text/event-stream" });
		const base = { id: `c_${asked.length}`, object: "chat.completion.chunk", created: 1, model: "room-model" };
		const send = (choice: unknown, more = {}) => res.write(`data: ${JSON.stringify({ ...base, choices: [choice], ...more })}\n\n`);
		send({ index: 0, delta: { role: "assistant", content: "Looking" }, finish_reason: null });
		if (words.includes("please wait") && !words.includes("second thing")) await waiting;
		send({ index: 0, delta: { content: " and done." }, finish_reason: null });
		send({ index: 0, delta: {}, finish_reason: "stop" }, { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
		res.end("data: [DONE]\n\n");
	});
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Gateway", baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }] } } }));
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-phone-gone" } }), { mode: 0o600 });
fs.writeFileSync(path.join(appDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" }));
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }));

async function admin(route: string, body?: unknown, method = "POST"): Promise<any> {
	const answer = await authedFetch(`${baseUrl}${route}`, body === undefined ? {} : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const text = await answer.text();
	assert(answer.ok, `${route}: ${answer.status} ${text.slice(0, 200)}`);
	return text ? JSON.parse(text) : null;
}

interface Page { frames: any[]; send(frame: unknown): void; close(): void }
async function openRoom(room: string, conversation: string, cookie?: string): Promise<Page> {
	const address = cookie ? `ws://[::1]:${port}` : `ws://127.0.0.1:${port}`;
	const ws = new WebSocket(`${address}/ws?persistentAgentId=${room}&conversationId=${conversation}&modelProvider=openai-compatible&model=room-model&reattach=1&visible=1`, { headers: cookie ? { Cookie: cookie, Origin: `http://[::1]:${port}` } : { ...SMOKE_AUTH_HEADERS } });
	const frames: any[] = [];
	ws.on("message", (data: Buffer) => frames.push(JSON.parse(String(data))));
	ws.on("error", (error: Error) => frames.push({ type: "socket_error", message: error.message }));
	await waitUntil(() => frames.some((frame) => frame.type === "ready" || frame.type === "socket_error"), "the room opens");
	assert(frames.some((frame) => frame.type === "ready"), `the room opens, got ${JSON.stringify(frames.at(-1))}`);
	return { frames, send: (frame) => ws.send(JSON.stringify(frame)), close: () => ws.close() };
}

let server: ChildProcessWithoutNullStreams | undefined;
let failed = 0;
try {
	server = startSmokeServer({
		env: smokeHomeEnv(home, {
			PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_CODING_AGENT_DIR: agentDir,
			EXXPERTS_REMOTE_TEST_ADDRESS: "::1", EXXPERTS_REMOTE_TEST_TLS_DIR: path.join(tempRoot, "no certificate"),
		}) as NodeJS.ProcessEnv,
	});
	await waitForServer(server, baseUrl, 30_000);
	await admin("/api/remote/enable", {});

	const rows: Array<{ name: string; goes: boolean; change?: (phone: { deviceId: string; cookie: string }, room: string) => Promise<unknown>; atComputer?: true }> = [
		{ name: "control, nothing changes", goes: true },
		{ name: "another phone is removed", goes: true, change: async () => admin("/api/remote/devices/revoke", { id: (await pairDevice(port, "Other phone", "full")).deviceId }) },
		{ name: "the phone is removed", goes: false, change: (phone) => admin("/api/remote/devices/revoke", { id: phone.deviceId }) },
		{ name: "the phone may only look", goes: false, change: (phone) => admin("/api/remote/devices/capability", { id: phone.deviceId, capability: "read-only" }) },
		{ name: "the room is hidden from phones", goes: false, change: (_phone, room) => admin("/api/remote/rooms/exposure", { id: room, exposed: false }) },
		{ name: "the phone is removed once the computer took the answer over", goes: false, atComputer: true, change: (phone) => admin("/api/remote/devices/revoke", { id: phone.deviceId }) },
	];
	for (const [at, row] of rows.entries()) {
		try {
			const words = `and the second thing ${at}`, conversation = `conv-gone-${at}`;
			const room = String((await admin("/api/persistent-agents", { displayName: `Gone words ${at}`, userName: "Alex", preferredUserAddress: "Alex" })).agent.agentId);
			await admin(`/api/persistent-agents/${room}/threads/${conversation}`, { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }, "PUT");
			const phone = await pairDevice(port, `Phone ${at}`, "full");
			const page = await openRoom(room, conversation, phone.cookie);
			holdAnswers();
			const before = asked.length;
			page.send({ type: "prompt", id: `first-${at}`, text: "The first thing, please wait" });
			await waitUntil(() => asked.length > before, "the model is asked");
			await waitUntil(() => page.frames.some((frame) => JSON.stringify(frame).includes("Looking")), "the answer began");
			page.send({ type: "steer", id: `second-${at}`, text: words });
			await waitUntil(() => page.frames.some((frame) => frame.type === "steer_waiting" && frame.id === `second-${at}`), "the answer holds the second message");
			let computer: Page | undefined;
			if (row.atComputer) computer = await openRoom(room, conversation);
			await row.change?.(phone, room);
			const heldNow = () => computer!.frames.some((frame) => frame.type === "steer_returned" && frame.held === true && JSON.stringify(frame.messages).includes(words));
			if (computer) await waitUntil(heldNow, "the computer's window is told that it is held");
			letGo();
			await waitUntil(async () => (await admin("/api/persistent-agents")).find((each: any) => each.id === room)?.activeThread?.inFlight !== true, "the answer ended");
			// A message the answer took asks the model once more before the end is told.
			const read = asked.slice(before).some((messages) => messages.includes(words));
			assert(read === row.goes, `the model ${read ? "read" : "never read"} the second message`);
			computer ??= await openRoom(room, conversation);
			const held = JSON.stringify((computer.frames.find((frame) => frame.type === "ready") ?? {}).held ?? []);
			if (!row.atComputer) assert(held.includes(words) === !row.goes, `the computer finds held: ${held}`);
			assert(asked.slice(before).filter((messages) => messages.includes(words)).length <= 1, "opening the room sends nothing by itself");
			computer.close();
			page.close();
			console.log(`  ok   ${row.name}: the second message ${row.goes ? "goes to the model" : "is held, not sent"}`);
		} catch (error) {
			failed += 1;
			letGo();
			console.log(`  FAIL ${row.name}: ${(error as Error).message}`);
		}
	}
} finally {
	if (server) await stopSmokeServer(server);
	model.closeAllConnections();
	model.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
assert(failed === 0, `${failed} row(s) failed`);
console.log("phone gone words smoke passed");
process.exit(0);
