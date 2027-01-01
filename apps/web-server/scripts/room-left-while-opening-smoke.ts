// A room left again while it is still opening goes from memory. Its page's close came before anything listened for it, so
// each such visit once kept a whole chat, and all it had started, for as long as the app ran. A message sent as the room
// opened is still answered after its page left.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { modelGateway } from "./smoke-model-gateway.js";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const WebSocketImpl: any = (await import("ws")).default;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-left-early-"));
const agentDir = path.join(root, ".exxperts", "agent"), appDir = path.join(root, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

// Says how many chats' connectors the server holds: each open chat keeps one manager (scripts/patch-mcp-adapter.mjs).
const kept = path.join(root, "kept"), counts = path.join(root, "counts.mjs");
fs.writeFileSync(counts, `import fs from "node:fs";\nsetInterval(() => { fs.writeFileSync(${JSON.stringify(`${kept}.new`)}, String(globalThis.exxpertsConnectorManagers?.size ?? 0)); fs.renameSync(${JSON.stringify(`${kept}.new`)}, ${JSON.stringify(kept)}); }, 50).unref();\n`);

const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
gateway.words.push("Still here.");
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(root, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv }, { imports: [pathToFileURL(counts).href] });
let log = "";
for (const stream of [server.stdout, server.stderr]) stream.on("data", (part) => { log += String(part); });

try {
	await waitForServer(server, baseUrl, 60_000);
	const made = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Garden", userName: "Robin", preferredUserAddress: "Robin" }) });
	const room = ((await made.json()) as { agent: { id: string } }).agent.id;
	const saved = await authedFetch(`${baseUrl}/api/persistent-agents/${room}/threads/pi_left_early`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }) });
	assert.equal(saved.status, 200, await saved.text());
	const visit = async (stay: number, message?: string): Promise<void> => {
		const socket = new WebSocketImpl(`${baseUrl.replace("http", "ws")}/ws?persistentAgentId=${room}&conversationId=pi_left_early&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		await new Promise((resolve, reject) => socket.on("open", resolve).on("error", reject));
		if (message) socket.send(JSON.stringify({ type: "prompt", id: message, text: "Are you still here?" }));
		await wait(stay);
		socket.terminate();
		await wait(100);
	};
	// The first visit is slow, as all of it loads.
	await visit(3_000);
	const before = Number(fs.readFileSync(kept, "utf8"));
	for (const stay of [0, 1, 2, 4, 6, 8, 10, 12, 15, 20, 30, 40, 60, 90, 150, 300]) await visit(stay);
	for (let tries = 0; Number(fs.readFileSync(kept, "utf8")) > before && tries < 100; tries += 1) await wait(100);
	assert.equal(Number(fs.readFileSync(kept, "utf8")), before, "every chat left while its room opened went from memory");
	await visit(200, "u1");
	let chat = "";
	for (let tries = 0; !chat.includes("Still here.") && tries < 200; tries += 1) { await wait(100); chat = await (await authedFetch(`${baseUrl}/api/persistent-agents/${room}/threads/pi_left_early`)).text(); }
	assert.ok(chat.includes("Still here."), `a message sent as the room opened is answered\n${chat.slice(0, 2_000)}\n${log.slice(-2_000)}`);
	for (let tries = 0; Number(fs.readFileSync(kept, "utf8")) > before && tries < 100; tries += 1) await wait(100);
	assert.equal(Number(fs.readFileSync(kept, "utf8")), before, "and goes from memory after its answer");
	console.log("room left while opening smoke passed");
} finally {
	await stopSmokeServer(server);
	gateway.server.closeAllConnections();
	gateway.server.close();
	fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
