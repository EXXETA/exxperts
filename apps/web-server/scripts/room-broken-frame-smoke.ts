// A frame of a room's connection that is JSON but no message, a bare null for one, is passed over: the server goes on,
// and so do the other rooms' answers. It once ended the whole server. The same connection then answers a real message.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { modelGateway } from "./smoke-model-gateway.js";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const WebSocketImpl: any = (await import("ws")).default;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-broken-frame-"));
const agentDir = path.join(root, ".exxperts", "agent"), appDir = path.join(root, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
gateway.words.push("Still here.");
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(root, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
let log = "";
for (const stream of [server.stdout, server.stderr]) stream.on("data", (part) => { log += String(part); });

try {
	await waitForServer(server, baseUrl, 60_000);
	const made = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Garden", userName: "Robin", preferredUserAddress: "Robin" }) });
	const room = ((await made.json()) as { agent: { id: string } }).agent.id;
	// The page saves the chat before its first message.
	const saved = await authedFetch(`${baseUrl}/api/persistent-agents/${room}/threads/pi_broken_frame`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }) });
	assert.equal(saved.status, 200, await saved.text());
	const socket = new WebSocketImpl(`${baseUrl.replace("http", "ws")}/ws?persistentAgentId=${room}&conversationId=pi_broken_frame&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const heard: string[] = [];
	const hears = (words: string) => new Promise<void>((resolve, reject) => {
		const late = setTimeout(() => reject(new Error(`never heard ${words}; heard ${heard.slice(-5).join("\n").slice(0, 2_000)}\n${log.slice(-2_000)}`)), 30_000);
		const look = () => { if (heard.some((frame) => frame.includes(words))) { clearTimeout(late); resolve(); } };
		socket.on("message", (raw: Buffer) => { heard.push(raw.toString()); look(); });
		socket.on("close", () => { clearTimeout(late); reject(new Error(`the connection closed before ${words}\n${log.slice(-2_000)}`)); });
		look();
	});
	// Before the room is ready too, where frames wait to be read.
	socket.on("open", () => { for (const frame of ["null", "5"]) socket.send(frame); });
	await hears('"type":"ready"');
	for (const frame of ["null", "5", "\"words\"", "[]", "true", "{}", "{", "", "{\"type\":null}"]) socket.send(frame);
	socket.send(JSON.stringify({ type: "prompt", id: "u1", text: "Are you still here?" }));
	await hears("Still here.");
	assert.equal(server.exitCode, null, "the server goes on");
	socket.removeAllListeners("close");
	socket.close();
	console.log("room broken frame smoke passed");
} finally {
	await stopSmokeServer(server);
	gateway.server.closeAllConnections();
	gateway.server.close();
	fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
