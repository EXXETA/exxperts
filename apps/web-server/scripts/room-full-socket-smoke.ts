// On a shared server, a room holding as many remembered conversations as it can
// is refused at the chat socket with a coded frame and one plain sentence, not a
// bare close (which the client reads as a lost connection and redials forever).
// A room one short of the cap still opens. On the desktop the room is one
// continuous chat whose saved conversations are its earlier parts, so the same
// full room opens. Boots the real server against an isolated HOME with
// real rooms, opened the way the web UI opens them.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { authedFetch, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { smokeServerArgs } from "./smoke-server-start.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-full-socket-"));
const tempHome = path.join(tempRoot, "home");
const tempAgentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const tempAgentRuntimeRoot = path.join(tempHome, ".exxperts", "agent");
const smokeAppDir = path.join(tempHome, ".exxperts", "app");
fs.mkdirSync(tempAgentsRoot, { recursive: true, mode: 0o700 });
fs.mkdirSync(tempAgentRuntimeRoot, { recursive: true, mode: 0o700 });
fs.writeFileSync(
	path.join(tempAgentRuntimeRoot, "models.json"),
	JSON.stringify({ providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "gpt-5.5", name: "GPT-5.5", contextWindow: 128000, maxTokens: 16384 }] } } }, null, 2),
);
fs.writeFileSync(path.join(tempAgentRuntimeRoot, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-smoke-key" } }));
fs.writeFileSync(
	path.join(smokeAppDir, "openai-compatible-ai-profile.json"),
	JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" }, null, 2),
);
fs.writeFileSync(path.join(smokeAppDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = tempAgentsRoot;
const { createPersistentAgentFromScaffoldInput, createPersistentAgentInstance, getPersistentAgentStatus } = await import("../src/persistent-agents.js");

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
let port = 0;
let baseUrl = "";

function setRecentContextEntries(agentId: string, count: number): void {
	const instance = createPersistentAgentInstance(agentId);
	const l1bPath = instance.l1bCurrentPath(instance.readAgentJson());
	const base = fs.readFileSync(l1bPath, "utf-8");
	const match = /^##\s+Recent Context\s*$/m.exec(base);
	assert(match?.index != null, "scaffold L1b should include Recent Context");
	const start = match.index + match[0].length;
	const entries = Array.from({ length: count }, (_, i) => `### RC-${String(i + 1).padStart(4, "0")} | OPEN | 2026-09-18 | Full room smoke ${i + 1}\n\n**Session arc:** Session ${i + 1} was talked through.\n\n**Body:**\n- Point ${i + 1}.\n\n**Parked:**\nNone\n`).join("\n");
	fs.writeFileSync(l1bPath, `${base.slice(0, start)}\n\n${entries}\n`, "utf-8");
}

type Frame = { type?: string; code?: string; message?: string };
const WebSocketImpl: any = (await import("ws")).default;

/** Saves the thread active and opens the socket, as the web UI does; collects frames until the close or the timeout. */
async function openRoom(roomId: string, threadId: string, timeoutMs = 8000, items: unknown[] = []): Promise<{ frames: Frame[]; closed: boolean }> {
	const saved = await authedFetch(`${baseUrl}/api/persistent-agents/${encodeURIComponent(roomId)}/threads/${threadId}`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ state: "active", origin: "launcher", items }),
	});
	assert(saved.status === 200, `the thread save before the open: expected 200, got ${saved.status}: ${(await saved.text()).slice(0, 200)}`);
	const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${roomId}&conversationId=${threadId}&modelProvider=openai-compatible&model=gpt-5.5&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: Frame[] = [];
	socket.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch {} });
	const closed = await new Promise<boolean>((resolve) => {
		const timer = setTimeout(() => resolve(false), timeoutMs);
		socket.addEventListener("close", () => { clearTimeout(timer); resolve(true); });
		socket.addEventListener("message", () => { if (frames.some((frame) => frame.type === "ready")) { clearTimeout(timer); resolve(false); } });
	});
	try { socket.close(); } catch {}
	return { frames, closed };
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
const sharedServerEntry = pathToFileURL(path.join(scriptDir, "kill-at-write-shared-server.ts")).href;

/** The real server on a new port; shared, with the entry that registers the hooks, none filled, before the server's own. */
async function startServer(shared: boolean): Promise<ChildProcessWithoutNullStreams> {
	port = await freePort();
	baseUrl = `http://127.0.0.1:${port}`;
	const env = {
		...process.env,
		HOME: tempHome, USERPROFILE: tempHome,
		PORT: String(port),
		...SMOKE_SERVER_AUTH_ENV,
		EXXETA_HOME: repoRoot,
		EXXPERTS_CODING_AGENT_DIR: tempAgentRuntimeRoot,
		EXXETA_PERSISTENT_AGENTS_ROOT: tempAgentsRoot,
	} as NodeJS.ProcessEnv;
	delete env.EXXPERTS_SERVER_BUNDLE;
	const args = smokeServerArgs(repoRoot, env);
	if (shared) args.splice(args.length - 1, 0, "--import", sharedServerEntry);
	const started = spawn(process.execPath, args, { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: webServerDir, env }) as ChildProcessWithoutNullStreams;
	started.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	started.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(started, baseUrl, 15000);
	return started;
}
try {
	const fullRoom = createPersistentAgentFromScaffoldInput({ displayName: "Nordwind Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.id;
	const nearRoom = createPersistentAgentFromScaffoldInput({ displayName: "Almost Full Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.id;
	const busyFullRoom = createPersistentAgentFromScaffoldInput({ displayName: "Scheduled Full Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.id;
	setRecentContextEntries(fullRoom, 20);
	setRecentContextEntries(busyFullRoom, 20);
	setRecentContextEntries(nearRoom, 19);
	assert(getPersistentAgentStatus(fullRoom).recentContext?.fullEntries === 20, "the full room should hold 20 remembered conversations");
	server = await startServer(true);

	// 1. The full room: a coded frame with one plain sentence, then the close.
	const full = await openRoom(fullRoom, "pi_full_room_0001");
	const refusal = full.frames.find((frame) => frame.type === "error");
	assert(refusal, `the full room: expected an error frame before the close, got frames ${JSON.stringify(full.frames)} (closed ${full.closed})`);
	assert(refusal.code === "room_full", `the full room: expected code room_full, got ${JSON.stringify(refusal)}`);
	assert(full.closed, "the full room: the socket should close after the frame");
	const sentence = String(refusal.message ?? "");
	assert(!/[\u2192\u2014]|needs_absorb|persistent agent|session/i.test(sentence), `the sentence carries no arrow, dash or code words: ${sentence}`);
	console.log("  ok  a room at 20 gets the coded frame and one plain sentence, then the close");

	// 2. Every redial meets the same coded refusal.
	const again = await openRoom(fullRoom, "pi_full_room_0001");
	assert(again.frames.some((frame) => frame.type === "error" && frame.code === "room_full"), `a redial: expected room_full again, got ${JSON.stringify(again.frames)}`);
	assert(getPersistentAgentStatus(fullRoom).recentContext?.fullEntries === 20, "the refusal leaves the room's remembered conversations as they were");
	console.log("  ok  a redial meets the same coded refusal, and the room is unchanged");

	// 2b. A full room can still change its Memory model (here back to the default).
	const models = await authedFetch(`${baseUrl}/api/persistent-agents/${encodeURIComponent(fullRoom)}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ memory: null }) });
	assert(models.status === 200, `a full room's Memory model change: expected 200, got ${models.status}: ${(await models.text()).slice(0, 200)}`);
	console.log("  ok  a full room can still change its Memory model");

	// 3. One short of the cap, the room still opens.
	const near = await openRoom(nearRoom, "pi_near_room_0001", 20000);
	assert(near.frames.some((frame) => frame.type === "ready"), `the room at 19: expected ready, got ${JSON.stringify(near.frames)} (closed ${near.closed})`);
	assert(!near.frames.some((frame) => frame.code === "room_full"), "the room at 19 is not refused");
	console.log("  ok  a room at 19 still opens");

	// 4. A full room whose open conversation has messages (a scheduled task's) opens.
	const turns = [{ kind: "user", id: "u1", text: "The scheduled task's question." }, { kind: "assistant", id: "a1", text: "The scheduled task's answer." }];
	const busy = await openRoom(busyFullRoom, "pi_busy_full_0001", 20000, turns);
	assert(busy.frames.some((frame) => frame.type === "ready") && !busy.frames.some((frame) => frame.code === "room_full"), `a full room with messages: expected ready, got ${JSON.stringify(busy.frames)} (closed ${busy.closed})`);
	console.log("  ok  a room at 20 whose conversation has messages opens");

	// 5. On the desktop the same full room opens.
	await stopSmokeServer(server);
	server = await startServer(false);
	const desktop = await openRoom(fullRoom, "pi_full_room_0001", 20000);
	assert(desktop.frames.some((frame) => frame.type === "ready") && !desktop.frames.some((frame) => frame.code === "room_full"), `the full room on the desktop: expected ready, got ${JSON.stringify(desktop.frames)} (closed ${desktop.closed})`);
	console.log("  ok  on the desktop a room at 20 opens");

	console.log("room-full-socket smoke: PASS");
} catch (error) {
	console.error("room-full-socket smoke: FAIL:", (error as Error).message);
	console.error(serverOutput.slice(-20).join(""));
	console.error(`  temp root kept for inspection: ${tempRoot}`);
	process.exitCode = 1;
} finally {
	if (server) await stopSmokeServer(server);
	if (process.exitCode !== 1) fs.rmSync(tempRoot, { recursive: true, force: true });
}
