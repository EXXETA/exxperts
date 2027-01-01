// A step under way as the app is killed: nobody knows whether it was done. After the
// restart the assistant is told so, and to look before it does it again, in
// place of "No result provided", which reads as if nothing had happened. In a
// real room: a real server killed in the middle of a connector's call that has
// already done its work, a new server on the same home, and a gateway that
// plays the model and is asked to go on.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CUT_STEP_RESULT } from "@exxeta/exxperts-ai";
import { modelGateway } from "./smoke-model-gateway.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer, type AuthedFetchInit } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

if (os.platform() === "win32") {
	console.log("SKIPPED: not yet on a real Windows PC: the kill is a signal");
	process.exit(0);
}
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-cut-step-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
const MODEL = { provider: "openai-compatible", model: "room-model" };
const waitUntil = waitEvery(25, 30_000);
const WebSocketImpl: any = (await import("ws")).default;
const gateway = modelGateway(MODEL.model);
const standInLog = path.join(tempRoot, "stand-in.log");
const reached = () => (fs.existsSync(standInLog) ? fs.readFileSync(standInLog, "utf8") : "").includes('"event":"call"');

let server: ChildProcessWithoutNullStreams | undefined;
const output: string[] = [];
let port = 0;
let room = "";
async function start(): Promise<void> {
	port = await freePort();
	server = startSmokeServer({ env: { ...process.env, ...smokeHomeEnv(home), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot } as NodeJS.ProcessEnv });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, `http://127.0.0.1:${port}`, 60_000);
}
async function api(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`http://127.0.0.1:${port}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}
const roomPath = () => `/api/persistent-agents/${encodeURIComponent(room)}`;
async function openWindow(conversation: string) {
	const frames: any[] = [];
	const ws = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${room}&conversationId=${conversation}&modelProvider=${MODEL.provider}&model=${MODEL.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
	ws.addEventListener("message", (event: any) => { frames.push(JSON.parse(String(event.data))); });
	ws.addEventListener("error", () => {});
	await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the window is ready");
	return { ws, frames, prompt: (id: string, text: string) => ws.send(JSON.stringify({ type: "prompt", text, id, shown: { text, files: [] } })) };
}

try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	for (const dir of [agentsRoot, agentDir, appRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	gateway.writeSettings(agentDir, appRoot);
	fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { asana: { command: process.execPath, args: [path.join(scriptDir, "connector-call-stand-in.mjs")], env: { STAND_IN_LOG: standInLog, STAND_IN_NAME: "asana" } } } }), { mode: 0o600 });
	await start();
	const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Cut Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	room = String(created.body?.agent?.id ?? created.body?.agent?.agentId ?? "");
	assert(created.status === 201 && room, `room created, got ${created.status}`);
	assert((await api(`${roomPath()}/mcp-connectors`, { method: "PUT", body: JSON.stringify({ action: "grant", name: "asana" }) })).status === 200, "the connector is on");
	const conversation = "conv-cut";
	assert((await api(`${roomPath()}/threads/${conversation}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: MODEL, items: [] }) })).status === 200, "the conversation was seeded");

	const before = await openWindow(conversation);
	gateway.legs = [[{ name: "mcp", arguments: { tool: "asana_work", server: "asana", args: JSON.stringify({ label: "ticket", ms: 60_000, progressEvery: 1_000 }) } }]];
	before.prompt("ask-cut", "Open the ticket.");
	await waitUntil(reached, "the call reached the connector");
	// The killed process writes nothing more; what it had written of the answer is what the next one finds.
	const killed = server!;
	const gone = new Promise<void>((resolve) => killed.once("exit", () => resolve()));
	killed.kill("SIGKILL");
	await gone;
	await start();

	const after = await openWindow(conversation);
	gateway.said.length = 0;
	after.prompt("ask-on", "Go on, please.");
	await waitUntil(() => after.frames.some((frame) => frame.event?.type === "agent_end"), "the next answer ended");
	after.ws.close();
	await waitForTurnSettled(api, room, "the next answer landed");
	const messages: any[] = JSON.parse(gateway.said[0] ?? "[]");
	const said = JSON.stringify(messages);
	assert(!said.includes("No result provided"), `the assistant isn't told that there was no result, got ${said.slice(-900)}`);
	const step = messages.find((message) => message.role === "tool");
	assert(JSON.stringify(step?.content ?? "").includes(JSON.stringify(CUT_STEP_RESULT).slice(1, -1)), `the cut step says that it may have been done, got ${JSON.stringify(messages.slice(1)).slice(0, 1500)}`);
	console.log(`ok a step cut by a kill: ${CUT_STEP_RESULT}`);
	console.log("cut-step-told-smoke: OK");
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	console.error(output.join("").slice(-1500));
	process.exitCode = 1;
} finally {
	gateway.server.close();
	gateway.server.closeAllConnections();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit();
