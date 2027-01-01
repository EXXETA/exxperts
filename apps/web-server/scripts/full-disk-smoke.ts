// A full disk loses nothing in silence. A message there is no room to keep is refused by its id, so its words stay with
// the person; one the disk filled up under is answered, said to be not saved yet, and saved once there is room; a save
// that fails says why in plain words; a room that can't open says so; and the AI's key is still there to read.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import WebSocket from "ws";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-full-disk-")));
const home = path.join(root, "home"), full = path.join(root, "full");
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const waitUntil = waitEvery(50, 20_000);

// The AI: each answer waits until the check lets it go.
let letGo: (() => void) | undefined;
const model = http.createServer((req, res) => {
	req.resume();
	// The app also looks whether the gateway is there.
	if (req.method !== "POST") return void res.writeHead(404).end();
	req.on("end", () => {
		letGo = () => {
			res.writeHead(200, { "content-type": "text/event-stream" });
			for (const delta of [{ delta: { role: "assistant", content: "The answer of a full disk." } }, { delta: {}, finish_reason: "stop" }]) res.write(`data: ${JSON.stringify({ id: "a", object: "chat.completion.chunk", model: "room-model", choices: [{ index: 0, ...delta }] })}\n\n`);
			res.end("data: [DONE]\n\n");
		};
	});
});
await new Promise<void>((ready) => model.listen(0, "127.0.0.1", ready));
const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
write(path.join(agentDir, "models.json"), { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }] } } });
write(path.join(agentDir, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic-key" } });
write(path.join(appDir, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" });
write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({
	env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, LOG_LEVEL: "warn", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, FULL_DISK_FILE: full, FULL_DISK_ROOT: home }) as NodeJS.ProcessEnv,
}, { imports: [pathToFileURL(path.join(import.meta.dirname, "full-disk-preload.mjs")).href] });
let log = "";
for (const stream of [server.stdout, server.stderr]) stream.on("data", (part) => { log += String(part); });

const api = async (method: string, route: string, body?: unknown) => {
	const response = await authedFetch(`${baseUrl}/api/persistent-agents${route}`, { method, ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}) });
	return { status: response.status, body: await response.json() as any };
};
const chat = `full_${Date.now().toString(36)}`;
const makeRoom = async (displayName: string): Promise<string> => {
	const made = await api("POST", "", { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	assert.equal(made.status, 201, JSON.stringify(made.body));
	const id = String(made.body.agent.id);
	assert.equal((await api("PUT", `/${id}/threads/${chat}`, { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] })).status, 200);
	return id;
};
const open = async (id: string) => {
	const frames: any[] = [];
	const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/ws?persistentAgentId=${id}&conversationId=${chat}&modelProvider=openai-compatible&model=room-model`, { headers: SMOKE_AUTH_HEADERS });
	socket.on("message", (data: unknown) => frames.push(JSON.parse(String(data))));
	await waitUntil(() => frames.some((frame) => frame.type === "ready" || frame.type === "error"), "the room answers");
	return { frames, socket, say: (frame: object) => socket.send(JSON.stringify(frame)), next: async (what: string, is: (frame: any) => boolean) => { await waitUntil(() => frames.some(is), what); return frames.find(is); } };
};
const words = async (id: string) => JSON.stringify((await api("GET", `/${id}/threads/${chat}`)).body);

try {
	await waitForServer(server, baseUrl, 60_000);
	const [garden, kitchen] = [await makeRoom("Garden"), await makeRoom("Kitchen")];

	const room = await open(garden);
	room.say({ type: "prompt", id: "msg_first", text: "Asked while there was room", shown: { text: "Asked while there was room" } });
	await waitUntil(() => letGo !== undefined, "the AI is asked");
	fs.writeFileSync(full, "");
	letGo!();
	const owed = await room.next("the page hears that the answer isn't saved", (frame) => frame.code === "disk_full");
	assert.match(owed.message, /disk is full, so this answer isn't saved yet/);
	console.log("  ok  an answer the disk filled up under is said to be not saved yet");

	letGo = undefined;
	room.say({ type: "prompt", id: "msg_second", text: "Asked on a full disk", shown: { text: "Asked on a full disk" } });
	const refused = await room.next("the message is refused", (frame) => frame.id === "msg_second" && frame.type === "error");
	assert.equal(refused.code, "disk_full");
	assert.match(refused.message, /disk is full, so your message wasn't sent/);
	assert.equal(letGo, undefined, "and never reached the AI");
	room.say({ type: "steer", id: "msg_steer", text: "Added on a full disk" });
	const steer = await room.next("a message to a running answer too", (frame) => frame.id === "msg_steer");
	assert.deepEqual([steer.type, steer.reason], ["steer_refused", "disk_full"]);
	console.log("  ok  a message on a full disk is refused by its id, before the AI is asked");

	const saved = await api("POST", "", { displayName: "Attic", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	assert.ok(saved.status >= 400, `a room is not made: ${saved.status}`);
	assert.match(String(saved.body.error), /^This computer's disk is full, so this wasn't saved\./, JSON.stringify(saved.body));
	assert.doesNotMatch(JSON.stringify(saved.body), /ENOSPC/);
	console.log("  ok  a save that fails says that the disk is full");

	const other = await open(kitchen);
	const said = JSON.stringify(other.frames);
	assert.doesNotMatch(said, /signed_out|no key|another program/, said.slice(0, 2_000));
	other.socket.close();
	console.log("  ok  another room never says that the key is gone, or that another program holds its files");

	fs.rmSync(full);
	await waitUntil(async () => /Asked while there was room.*The answer of a full disk\./.test(await words(garden)), "the answer is saved once there is room");
	room.say({ type: "prompt", id: "msg_third", text: "Asked with room again", shown: { text: "Asked with room again" } });
	await waitUntil(() => letGo !== undefined, "the AI is asked again");
	letGo!();
	await waitUntil(async () => /The answer of a full disk\..*Asked with room again.*The answer of a full disk\./.test(await words(garden)), "the next message and its answer follow it");
	assert.equal((await words(garden)).split("Asked while there was room").length, 2, "and nothing stands there twice");
	room.socket.close();
	console.log("full disk smoke: PASS");
} catch (error) {
	console.error(log.slice(-4_000));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.closeAllConnections();
	model.close();
	fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
