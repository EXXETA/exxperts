// A room whose runtime/state.json is cut off, empty, full of zeros, without its fields or gone gets its open chat back at
// the start, never a closed one, and neither a scheduled run's own conversation nor one that is an earlier part of the
// chat. An answer nobody has seen yet stays marked. A state that reads and a room with no open chat stay as they are.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { modelGateway } from "./smoke-model-gateway.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-lost-state-"));
const agentDir = path.join(root, ".exxperts", "agent"), appDir = path.join(root, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: root, USERPROFILE: root, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_CODING_AGENT_DIR: agentDir });
// The rooms' model must be one a provider offers; it is never asked here.
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);

try {
	const agents = await import("../src/persistent-agents.js");
	const { putBackLostState } = await import("../src/room-lost-state.js");
	const model = { provider: "openai-compatible", model: "room-model", label: "Room Model" };
	const room = agents.createPersistentAgentFromScaffoldInput({ displayName: "Garden", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
	const runtime = path.join(agentsRoot, room, "runtime"), state = path.join(runtime, "state.json");
	const chat = (id: string, text: string) => agents.writePersistentAgentThread(room, id, { state: "standby", origin: "home", model, items: [{ kind: "user", id: `u_${id}`, text, ts: 1 }] } as never);
	const stamp = (id: string, changes: object) => {
		const file = path.join(runtime, "threads", `${id}.json`);
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), ...changes }));
	};

	assert.equal(putBackLostState(room), false, "a room that never had a chat stays as it is");
	for (const id of ["pi_older_chat", "pi_open_chat", "pi_closed_chat"]) chat(id, `words of ${id}`);
	stamp("pi_older_chat", { updatedAt: 1_000 });
	stamp("pi_open_chat", { updatedAt: 2_000 });
	stamp("pi_closed_chat", { updatedAt: 3_000, state: "closed", closedReason: "checkpoint", closedAt: 3_000 });
	fs.writeFileSync(path.join(runtime, "threads", "pi_broken_chat.json"), "{");
	agents.writePersistentAgentRuntimeState(room, { state: "standby", activeThreadId: "pi_open_chat", model });
	const whole = fs.readFileSync(state);
	assert.equal(putBackLostState(room), false, "a state that reads is left alone");
	assert.deepEqual(fs.readFileSync(state), whole);

	for (const [what, bytes] of [["cut off", whole.subarray(0, whole.length >> 1)], ["empty", Buffer.alloc(0)], ["full of zeros", Buffer.alloc(whole.length)], ["null", Buffer.from("null")], ["an empty record", Buffer.from("{}")], ["open without a chat", Buffer.from(JSON.stringify({ state: "standby", model }))], ["gone", null]] as const) {
		if (bytes) fs.writeFileSync(state, bytes);
		else fs.rmSync(state);
		assert.equal(agents.getPersistentAgentRuntimeState(room).activeThreadId, null, `${what}: the chat is out of sight before`);
		assert.equal(putBackLostState(room), true, `${what}: the chat comes back`);
		const now = agents.getPersistentAgentRuntimeState(room);
		assert.deepEqual([now.activeThreadId, now.model?.model], ["pi_open_chat", "room-model"], `${what}: it is the newest open chat, with its model`);
	}

	agents.writePersistentAgentRuntimeState(room, { state: "idle" });
	assert.equal(putBackLostState(room), false, "a room its person left with no chat open stays so");

	// A scheduled run's conversation and one the chat holds as an earlier part are newer on disk, and are not the chat.
	chat("sched_run_morning", "What is new?");
	stamp("sched_run_morning", { updatedAt: 9_000 });
	chat("pi_earlier_part", "from the year before");
	stamp("pi_earlier_part", { updatedAt: 8_000 });
	const parts = path.join(runtime, "segments", "pi_open_chat");
	fs.mkdirSync(parts, { recursive: true });
	fs.writeFileSync(path.join(parts, "000001.json"), JSON.stringify({ schemaVersion: 1, conversationId: "pi_open_chat", seq: 1, adopted: { conversationId: "pi_earlier_part" }, items: [] }));
	fs.writeFileSync(state, "{}");
	assert.equal(putBackLostState(room), true);
	assert.equal(agents.getPersistentAgentRuntimeState(room).activeThreadId, "pi_open_chat", "the person's own chat, whatever is newer");
	fs.writeFileSync(state, JSON.stringify({ state: "paused", activeThreadId: "pi_older_chat" }));
	assert.equal(putBackLostState(room), true);
	assert.equal(agents.getPersistentAgentRuntimeState(room).activeThreadId, "pi_older_chat", "the one it still names comes first");

	agents.writePersistentAgentRuntimeState(room, { state: "standby", activeThreadId: "pi_open_chat", model });
	// The room's list reads a damaged state before anyone puts it back.
	agents.recordPersistentAgentUnseenLandedAnswer(room, { threadId: "pi_open_chat", turnId: "turn_1", terminalReason: "completed", origin: "detached-turn" });
	const listed = () => agents.getPersistentAgentStatus(room).unseenLandedAnswer?.threadId ?? null;
	assert.equal(listed(), "pi_open_chat");
	for (const [what, bytes] of [["empty record", "{}"], ["gone", null]] as const) {
		if (bytes) fs.writeFileSync(state, bytes);
		else fs.rmSync(state);
		listed();
		assert.equal(putBackLostState(room), true);
		assert.equal(listed(), "pi_open_chat", `${what}: the answer nobody has seen is still marked`);
	}
	agents.writePersistentAgentRuntimeState(room, { state: "idle" });
	assert.equal(listed(), null, "with the room moved on, the mark goes");
	console.log("room lost state smoke passed");
} finally {
	gateway.server.close();
	fs.rmSync(root, { recursive: true, force: true });
}
