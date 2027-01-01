// What the rooms hold open (GET /api/home), for All rooms and the search, and what a room's list row adds.
//
// O1  a new room has nothing open: the goal its memory starts with is the room's own
// O2  open items are listed with their room, without the list mark; a done one is not, and a room without one isn't there
// O3  a room's row counts its open items, and carries the last thing said as one line
// O4  an archived room is in neither
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const port = await freePort();
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-open-items-"));
const agentsRoot = path.join(tempHome, "rooms");
const agentDir = path.join(tempHome, ".exxperts", "agent");
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.HOME = process.env.USERPROFILE = tempHome;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
const ok = (row: string, what: string) => console.log(`  ok  ${row}: ${what}`);

async function ask(method: string, target: string, body?: unknown): Promise<any> {
	const res = await fetch(`http://127.0.0.1:${port}${target}`, { method, headers: { ...SMOKE_AUTH_HEADERS, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
	const text = await res.text();
	assert.ok(res.ok, `${method} ${target}: ${res.status} ${text.slice(0, 300)}`);
	return text ? JSON.parse(text) : null;
}
const newRoom = async (displayName: string): Promise<string> => (await ask("POST", "/api/persistent-agents", { displayName, userName: "Synthetic User" })).agent.agentId;

let server: ChildProcessWithoutNullStreams | undefined;
try {
	// A room's conversation needs a model it may run on; none is ever asked.
	const write = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
	write(path.join(agentDir, "models.json"), { providers: { fake: { name: "Fake", baseUrl: "http://127.0.0.1:9", api: "anthropic-messages", apiKey: "synthetic", models: [{ id: "fake", name: "Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } } });
	write(path.join(tempHome, ".exxperts", "app", "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake", providerId: "fake", label: "Fake", roomModels: ["fake"], learnModel: "fake", reviewMemoryModel: "fake" }] });
	write(path.join(tempHome, ".exxperts", "app", "persistent-agent-ai-profile.json"), { profileId: "custom-fake" });
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.resume();
	server.stderr.resume();
	await waitEvery(150)(() => fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false), "the server has started", 60_000);

	const brief = await newRoom("Client Brief");
	const garden = await newRoom("Garden");
	const packed = await newRoom("Packed Away");
	assert.deepEqual(await ask("GET", "/api/home"), { apps: [], open: [] }, "O1");
	ok("O1", "three new rooms, nothing open and no app connected");

	for (const room of [brief, packed]) for (const text of ["Send Anna the budget", "Book the kickoff"]) await ask("POST", `/api/persistent-agents/${room}/memory/entries`, { kind: "item", text });
	const items = async () => (await ask("GET", "/api/home")).open.find((room: any) => room.roomId === brief).items as Array<{ id: string; text: string }>;
	assert.deepEqual((await items()).map((item) => item.text).sort(), ["Book the kickoff", "Send Anna the budget"], "O2 the open items");
	const done = (await items()).find((item) => item.text === "Book the kickoff")!;
	await ask("PUT", `/api/persistent-agents/${brief}/memory/entries/${done.id}`, { status: "done" });
	assert.deepEqual((await items()).map((item) => item.text), ["Send Anna the budget"], "O2 a done item is gone");
	assert.ok(!(await ask("GET", "/api/home")).open.some((room: any) => room.roomId === garden), "O2 a room without an open item");
	const moved = (await ask("POST", `/api/persistent-agents/${brief}/memory/entries`, { kind: "fact", topic: "Hall", text: "Ask for the key" })).entry;
	const moveTo = async (topic: string) => (await ask("PUT", `/api/persistent-agents/${brief}/memory/entries/${moved.id}`, { topic, newTopic: false })).entry;
	assert.deepEqual([(await moveTo("Active Items")).status, (await items()).length], ["open", 2], "O2 a note moved to Still to do is open there");
	assert.deepEqual([(await moveTo("Hall")).status, (await items()).length], [undefined, 1], "O2 moved out it is a note again");
	ok("O2", "open items with their room; a done one is not among them, a note moved to Still to do is");

	// The conversation, written as a page saves one.
	const threads = await import("../src/persistent-agent-threads.js");
	const model = { provider: "fake", model: "fake" };
	threads.writePersistentAgentThread(brief, "pi_client_brief", { state: "standby", origin: "home", model, items: [{ kind: "user", id: "u1", text: "Is it in?", ts: 1 }, { kind: "assistant", id: "a1", text: "**Yes.**\n\n- The budget is in.\n- It is `final`.", ts: 2 }] } as any);
	threads.writePersistentAgentRuntimeState(brief, { state: "standby", activeThreadId: "pi_client_brief", model } as any);
	const row = (await ask("GET", "/api/persistent-agents")).find((room: any) => room.id === brief);
	assert.equal(row.openItems, 1, "O3 the count");
	assert.deepEqual(row.lastMessage, { from: "room", words: "Yes.", at: new Date(2).toISOString(), asked: "Is it in?" }, "O3 the last message, with what so short an answer answered");
	ok("O3", "a room's row counts its open items and carries the last thing said");

	await ask("POST", `/api/persistent-agents/${packed}/archive`, { confirmation: `DELETE ${packed}` });
	assert.deepEqual((await ask("GET", "/api/home")).open.map((room: any) => room.roomId), [brief], "O4");
	assert(!(await ask("GET", "/api/persistent-agents")).some((room: any) => room.id === packed), "O4 the room list");
	ok("O4", "an archived room is gone from the open items and from the room list");

	console.log("open items smoke passed");
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
