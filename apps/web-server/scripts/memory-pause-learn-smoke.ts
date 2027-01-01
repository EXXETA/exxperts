// A room left right after the answer makes its notes (memory-pause.ts).
//
// The person closes the room as soon as the answer has landed, with the app
// still running and no page on the room. Five minutes after the answer the room
// learns what was said, also in a short chat. Opened again, it pays for nothing
// said before; the next answer's pause learns only what is new, also when the
// page left while that answer was still running.
//
// A server of its own, whose five-minute waits end after a second
// (smoke-pause-passes-preload.mjs). Offline: the stand-in model of
// smoke-learn-model.ts, no network beyond 127.0.0.1.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FILLER, chatOf, plantLearnStart, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-pause-learn-home-"));
const appDir = path.join(tempHome, ".exxperts", "app");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const waitUntil = waitEvery(20, 30_000);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const CHAT = { provider: "openai-compatible", model: "room-model" } as const;
const CONVERSATION = "left_early";
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 200_000 }] });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const preload = `--import ${pathToFileURL(path.join(scriptDir, "smoke-pause-passes-preload.mjs")).href}`;
// smokeHomeEnv drops a developer's own data folder settings, and with them the agent folder, which is set again after it.
const serverEnv = smokeHomeEnv(tempHome, { ...SMOKE_SERVER_AUTH_ENV, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} ${preload}`.trim(), PORT: String(port), EXXETA_HOME: path.resolve(scriptDir, "..", "..", ".."), EXXETA_PERSISTENT_AGENTS_ROOT: root });
const server = startSmokeServer({ env: { ...serverEnv, EXXPERTS_CODING_AGENT_DIR: agentDir } });
const output: string[] = [];
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

const requestJson = async (pathname: string, init: AuthedFetchInit = {}) => {
	const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
};

try {
	await waitForServer(server, baseUrl, 30_000);
	const created = await requestJson("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Left Early", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(created.status === 201, `the room is created, got ${created.status}`);
	const agentId = String(created.body.agent.id);
	assert((await requestJson(`/api/persistent-agents/${agentId}/threads/${CONVERSATION}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) })).status === 200, "the conversation opens");
	plantLearnStart(path.join(root, agentId), null);
	const WebSocketImpl: any = (await import("ws")).default;

	/** A page on the room. */
	const open = async () => {
		const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${agentId}&conversationId=${CONVERSATION}&modelProvider=${CHAT.provider}&model=${CHAT.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		const frames: Array<Record<string, any>> = [];
		socket.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch {} });
		await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the room's ready frame");
		return { socket, say: (text: string) => socket.send(JSON.stringify({ type: "prompt", text })), answered: () => waitUntil(() => frames.some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer ends") };
	};
	const learnCalls = (): number => model.learnCalls.length;
	const notes = () => fs.readFileSync(path.join(root, agentId, "L1b", "current.md"), "utf-8");

	const first = await open();
	first.say("FACT the courier is Zelvik.");
	await first.answered();
	first.socket.close();
	await waitForTurnSettled(requestJson, agentId, "the first answer settles");
	await waitUntil(() => notes().includes("courier is Zelvik"), "the room left right after the answer has its notes");
	assert(learnCalls() === 1, `one learn, got ${learnCalls()}`);
	console.log("  ok  a room closed right after the answer, in a short chat, has its notes once the pause has passed");

	const second = await open();
	const roomRequests = model.roomRequests.length;
	model.holdRooms = true;
	// Enough to learn from at once: a word or two more would wait for half an hour (memory-pause.ts LITTLE_LEARN_MS).
	second.say(`FACT the rack code is 4417. ${FILLER.repeat(25)}`);
	await waitUntil(() => model.roomRequests.length > roomRequests, "the model is asked");
	second.socket.close();
	model.letRoomsGo();
	await waitForTurnSettled(requestJson, agentId, "the second answer settles");
	await waitUntil(() => notes().includes("rack code is 4417"), "the room left while its answer ran has its notes too");
	assert(learnCalls() === 2 && !chatOf(model.learnCalls[1]).includes("Zelvik"), `opening the room again learned nothing, and the next pause reads only what is new, got ${learnCalls()} learns`);
	console.log("  ok  left while the answer ran, it learns after that answer, only what is new, and opening it again learns nothing");
	console.log("memory-pause-learn-smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-4000));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}
process.exit(0);
