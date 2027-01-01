// The saved sign-ins locked in the running app: a real server with a room, a
// gateway that plays the AI and a web connector, both of which look at the key
// they are sent, and a played key store on the PATH.
//
// - started over a folder from before the lock, everything works and soon no key can be read in the folder;
// - after a restart with the key store locked, the room says so instead of "signed out", and a try after unlocking answers;
// - with the key gone from the key store, the room asks for the AI's key, and nothing locked is sent to the AI or the connector;
// - the person's Always allow for the connector's tool still holds, as its keys read as they did.
import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONNECTOR_KEY_GONE, signInsClosedSentence } from "../src/saved-sign-ins/closed-words.js";
import { markedConnector } from "./smoke-marked-connector.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";
import { ANSWER_FLOOR_MS } from "../src/room-box/card-text.js";

if (process.platform !== "linux") {
	console.log("SKIPPED: the played key store is a Linux one; saved-sign-ins-lock-smoke has the same cases without a server");
	process.exit(0);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-saved-live-"));
const home = path.join(root, "home"), agentDir = path.join(home, ".exxperts", "agent"), appRoot = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appRoot, "personalized-agents");
const store = path.join(root, "store"), tools = path.join(root, "tools");
for (const folder of [agentsRoot, agentDir, store, tools]) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
const script = (name: string, text: string) => fs.writeFileSync(path.join(tools, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 }); // portability-ok: the played key store is Linux's own
script("dbus-send", `if [ -e "${store}/locked" ]; then echo "   variant       boolean true"; else echo "   variant       boolean false"; fi`);
script("secret-tool", `action=$1; for id; do :; done\nif [ -e "${store}/locked" ]; then echo "$action" >> "${store}/windows"; exit 1; fi\necho "$action" >> "${store}/asked"\ncase $action in store) cat > "${store}/$id";; lookup) cat "${store}/$id";; clear) rm -f "${store}/$id";; esac`);
const lock = (locked: boolean) => (locked ? fs.writeFileSync(path.join(store, "locked"), "") : fs.rmSync(path.join(store, "locked"), { force: true }));

const MODEL = { provider: "openai-compatible", model: "room-model" };
const AI_KEY = "made-up-gateway-4711", CONNECTOR_KEY = "made-up-connector-4712";
const gateway = modelGateway(), connector = markedConnector();
connector.tools = [{ name: "delete_project" }];
const sent = { ai: new Set<string>(), connector: new Set<string>() };
/** The head of every request to the two, whole. */
const heads: string[] = [];
for (const { server } of [gateway, connector]) server.on("request", (req) => heads.push(JSON.stringify([req.url, req.rawHeaders])));
gateway.server.on("request", (req) => sent.ai.add(String(req.headers.authorization)));
connector.server.on("request", (req) => sent.connector.add(String(req.headers.authorization)));

const until = waitEvery(50, 30_000);
const WebSocketImpl: any = (await import("ws")).default;
let server: ChildProcessWithoutNullStreams | undefined, port = 0, room = "";
const output: string[] = [];
async function json(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`http://127.0.0.1:${port}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}
async function start(): Promise<void> {
	port = await freePort();
	server = startSmokeServer({ env: { ...smokeHomeEnv(home, { EXXPERTS_KEY_STORE: "on" }), ...connector.proxyEnv(), PATH: `${tools}:${process.env.PATH}`, DISPLAY: undefined, WAYLAND_DISPLAY: undefined, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot } as NodeJS.ProcessEnv });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, `http://127.0.0.1:${port}`, 30_000);
}
async function open(conversation: string, opens: "ready" | "error" = "ready") {
	assert.equal((await json(`/api/persistent-agents/${room}/threads/${conversation}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: MODEL, items: [] }) })).status, 200);
	const ws = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${room}&conversationId=${conversation}&modelProvider=${MODEL.provider}&model=${MODEL.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: any[] = [];
	ws.addEventListener("message", (event: any) => frames.push(JSON.parse(String(event.data))));
	const seen = async (match: (frame: any) => boolean, what: string) => {
		await until(() => frames.some(match), what).catch((error) => { throw new Error(`${error.message}; ${JSON.stringify(frames.slice(-6)).slice(0, 3_000)}\n${output.join("").slice(-2_000)}`); });
		return frames.find(match);
	};
	await seen((frame) => frame.type === opens, `the room says ${opens}`);
	return {
		frames, seen, send: (frame: unknown) => ws.send(JSON.stringify(frame)),
		ended: async (count = 1) => { await until(() => frames.filter((frame) => frame.event?.type === "agent_end").length >= count, "the answer ended"); await waitForTurnSettled(json, room, "the answer is saved"); },
		close: () => ws.close(),
	};
}
const showing = () => (fs.readdirSync(home, { recursive: true }) as string[]).map((name) => path.join(home, name)).filter((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() && fs.readFileSync(file).includes("made-up-")).map((file) => path.relative(home, file));
const said = (frames: any[]) => frames.filter((frame) => frame.event?.type === "message_end" && frame.event.message?.role === "assistant").at(-1)?.event;
const askConnector = [{ name: "mcp", arguments: { tool: "asana_delete_project", args: "{}" } }];

try {
	await Promise.all([gateway.server, connector.server].map((one) => new Promise<void>((resolve) => one.listen(0, "127.0.0.1", resolve))));
	gateway.writeSettings(agentDir, appRoot);
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: AI_KEY } }), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { asana: { url: connector.webUrl("/mcp?key=made-up-address-4713"), auth: "bearer", bearerToken: CONNECTOR_KEY } } }), { mode: 0o600 });

	await start();
	await until(() => showing().length === 0, `no key can be read in the folder, still in ${showing()}`).catch((error) => { throw new Error(`${error.message}: ${showing()}`); });
	const created = await json("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Harbour", userName: "Robin", preferredUserAddress: "Robin" }) });
	room = String(created.body?.agent?.id ?? created.body?.agent?.agentId ?? "");
	assert.equal((await json(`/api/persistent-agents/${room}/mcp-connectors`, { method: "PUT", body: JSON.stringify({ action: "grant", name: "asana" }) })).status, 200);
	{
		const chat = await open("conv-one");
		gateway.legs.push(askConnector);
		chat.send({ type: "prompt", text: "Delete the old project." });
		const card = await chat.seen((frame) => frame.type === "ui_request" && frame.kind === "connector", "the tool asks first");
		await new Promise((resolve) => setTimeout(resolve, ANSWER_FLOOR_MS + 100));
		chat.send({ type: "ui_response", id: card.id, value: "room" });
		await chat.ended();
		chat.close();
	}
	assert.deepEqual(connector.called, ["delete_project"]);
	assert.deepEqual([[...sent.ai], [...sent.connector]], [[`Bearer ${AI_KEY}`], [`Bearer ${CONNECTOR_KEY}`]], "a key was sent locked, or not at all");
	assert.deepEqual(showing(), []);
	console.log("ok a folder from before the lock works at once, and its keys are locked behind it");

	await stopSmokeServer(server);
	fs.rmSync(path.join(store, "asked"));
	lock(true);
	gateway.asked = 0;
	await start();
	const chat = await open("conv-two");
	chat.send({ type: "prompt", text: "Good morning." });
	await chat.ended();
	const failed = said(chat.frames);
	assert.deepEqual([failed.message.stopReason, failed.message.errorMessage, failed.failure], ["error", signInsClosedSentence("linux"), "sign-ins-closed"], JSON.stringify(failed));
	assert.equal(gateway.asked, 0, "the AI was asked without its key");
	assert.equal(fs.existsSync(path.join(store, "windows")), false, "a locked key store was asked for a key, which opens its window");
	console.log("ok with the key store locked, the room says that the sign-ins are locked");

	lock(false);
	gateway.legs.push(askConnector);
	gateway.words.push("Good morning, Robin.");
	chat.send({ type: "prompt", text: "And now?" });
	await chat.ended(2);
	assert.equal(said(chat.frames).message.content.at(-1).text, "Good morning, Robin.");
	assert.deepEqual(connector.called, ["delete_project", "delete_project"], "the person's Always allow is gone");
	assert.deepEqual(chat.frames.filter((frame) => frame.type === "ui_request" && frame.kind === "connector"), []);
	assert.deepEqual([[...sent.ai], [...sent.connector]], [[`Bearer ${AI_KEY}`], [`Bearer ${CONNECTOR_KEY}`]]);
	assert.deepEqual(fs.readFileSync(path.join(store, "asked"), "utf8").trim().split("\n"), ["lookup"], "the key store is asked more than once");
	assert.deepEqual(showing(), []);
	chat.close();
	console.log("ok unlocked, the same room answers without a new start, and its connector asks for nothing again");

	await stopSmokeServer(server);
	for (const name of fs.readdirSync(store)) if (!["asked", "locked", "windows"].includes(name)) fs.rmSync(path.join(store, name), { force: true });
	heads.length = 0;
	await start();
	const later = await open("conv-three", "error");
	assert.equal(later.frames.at(-1).code, "provider_signed_out", JSON.stringify(later.frames));
	later.close();
	const checked = await json("/api/mcp/servers/asana/test", { method: "POST" });
	assert.deepEqual([checked.body.ok, checked.body.reach, checked.body.error], [false, "saved-gone", CONNECTOR_KEY_GONE], JSON.stringify(checked));
	assert.equal((await json("/api/mcp/servers/asana/login", { method: "POST" })).status >= 400, true);
	assert.deepEqual(heads, [], "the AI or the connector was asked with a key that is gone");
	console.log("ok with the key gone from the key store, neither the AI nor the connector hears anything");
	assert.ok(!output.join("").includes("made-up-"), "a key is in the server's log");
	console.log("saved sign-ins live smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3_000));
	throw error;
} finally {
	await stopSmokeServer(server);
	gateway.server.close();
	connector.server.close();
	fs.rmSync(root, { recursive: true, force: true });
}
process.exit(0);
