// The update to one continuous chat (memory-update-pass.ts) meets an earlier conversation whose file can't be read at
// that moment: a drive that comes up late, a virus scanner that holds it. It is not taken for one that has nothing to
// show: the room is updated without it, and the next open takes it in once it can be read. Where learning starts in the
// open chat stays where the first update put it, so nothing said in between is skipped.
//
// Offline: no server, no port, no model asked. A folder under the file's name stands in for the file that can't be read.
//
// Run, from apps/web-server:
//   npx --no tsx scripts/earlier-chat-unread-smoke.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "earlier-chat-unread-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app"), root = path.join(appDir, "personalized-agents"), cwd = path.join(home, "work");
for (const dir of [agentDir, root, cwd]) fs.mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const chat = { provider: "openai-compatible", model: "synthetic-model" };
const standIn = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: standIn.url, models: [{ id: chat.model, contextWindow: 200_000 }] });
const { makeRoom, openThread, said, answered, pa } = await learnRooms({ root, cwd, chat, model: standIn });
const { runMemoryUpdate, learnsFrom } = await import("../src/memory-update-pass.js");
const { closedSegmentFiles, readClosedSegment } = await import("../src/room-segments.js");
type Room = ReturnType<typeof makeRoom>;

const recordOf = (room: Room, id: string) => path.join(room.dir, "runtime", "threads", `${id}.json`);
const updateOf = (room: Room) => path.join(room.dir, "runtime", "memory-update.json");
const taken = (room: Room, chatId = room.threadId) => closedSegmentFiles(room.dir, chatId).map((file) => readClosedSegment(file)?.adopted?.conversationId);
/** Puts a folder in the file's place; the answer puts the file back. */
function held(file: string): () => void {
	fs.renameSync(file, `${file}.held`);
	fs.mkdirSync(file);
	return () => { fs.rmdirSync(file); fs.renameSync(`${file}.held`, file); };
}
/** A room from before the update: an open conversation, and earlier ones each with a message. */
function roomFromBefore(label: string, earlier: number) {
	const room = makeRoom(label);
	for (const name of ["memory-switch.json", "one-chat.json", "memory-update.json"]) fs.rmSync(path.join(room.dir, "runtime", name), { force: true });
	said(room, "The open one.");
	answered(room, "Noted.");
	const chats = Array.from({ length: earlier }, (_, n) => {
		const id = `${room.threadId}_earlier_${n + 1}`;
		const opened = openThread(room.agentId, id, false);
		said(opened, `Earlier words ${n + 1}.`);
		const file = recordOf(room, id);
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), createdAt: Date.now() - (earlier - n) * 86_400_000 }, null, 2));
		return { id, sessionFile: opened.sessionFile };
	});
	pa.writePersistentAgentRuntimeState(room.agentId, { state: "active", activeThreadId: room.threadId, model: { ...chat, label: chat.model } as any });
	return { room, chats };
}

try {
	for (const what of ["words", "record"] as const) {
		const { room, chats } = roomFromBefore(`the ${what} held`, 3);
		const giveBack = held(what === "words" ? chats[1]!.sessionFile : recordOf(room, chats[1]!.id));
		assert.equal(await runMemoryUpdate(room.agentId), "done", "the update runs without the one that can't be read");
		assert.deepEqual(taken(room), [chats[0]!.id, chats[2]!.id], "the other two are there");
		const from = learnsFrom(room.agentId);
		said(room, "Said while it was away.");
		answered(room, "Noted.");

		const before = fs.statSync(updateOf(room)).mtimeMs;
		assert.equal(await runMemoryUpdate(room.agentId), "done");
		assert.equal(taken(room).length, 2, "still not readable: tried again, and nothing changes");
		assert.equal(fs.statSync(updateOf(room)).mtimeMs, before, "nor is the room's note of it written again");

		giveBack();
		assert.equal(await runMemoryUpdate(room.agentId), "done");
		assert.deepEqual([...taken(room)].sort(), chats.map((each) => each.id).sort(), `readable again: its ${what === "words" ? "words come" : "conversation comes"} back at the next open`);
		assert.deepEqual(learnsFrom(room.agentId), from, "what was said in between is still from after the update");
		assert.ok(!("unread" in JSON.parse(fs.readFileSync(updateOf(room), "utf-8"))), "nothing is left to try");
	}
	console.log("  ok  an earlier chat that couldn't be read once is taken in at the next open");

	{
		const { room, chats } = roomFromBefore("the list held", 2);
		const giveBack = held(path.join(room.dir, "runtime", "threads"));
		await runMemoryUpdate(room.agentId).catch(() => {});
		giveBack();
		assert.equal(await runMemoryUpdate(room.agentId), "done");
		assert.deepEqual(taken(room), chats.map((each) => each.id), "a list of chats that couldn't be read is never one with none");
	}
	console.log("  ok  nor is a room's whole list of them, when that can't be read");

	{
		// Gone for good, or forgotten in the meantime: not asked for for ever, and never brought back.
		const { room, chats } = roomFromBefore("gone since", 2);
		const back = chats.map((each) => held(each.sessionFile));
		await runMemoryUpdate(room.agentId);
		for (const each of back) each();
		fs.rmSync(recordOf(room, chats[0]!.id));
		const file = recordOf(room, chats[1]!.id);
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), state: "closed", closedReason: "memento" }));
		await runMemoryUpdate(room.agentId);
		assert.deepEqual(taken(room), []);
		assert.ok(!("unread" in JSON.parse(fs.readFileSync(updateOf(room), "utf-8"))));
	}
	console.log("  ok  one that is gone or forgotten since stays away");

	{
		// Left at the update, and a fresh chat opened before it could be read.
		const { room, chats } = roomFromBefore("a new chat since", 1);
		const giveBack = held(chats[0]!.sessionFile);
		await runMemoryUpdate(room.agentId);
		giveBack();
		const next = `${room.threadId}_next`;
		openThread(room.agentId, next);
		assert.equal(pa.getPersistentAgentRuntimeState(room.agentId).activeThreadId, next);
		await runMemoryUpdate(room.agentId);
		assert.ok(taken(room, next).includes(chats[0]!.id), "the new chat takes it in");
	}
	console.log("  ok  a new chat takes it in as well");
	console.log("earlier-chat-unread smoke: OK");
} finally {
	await standIn.close?.();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
