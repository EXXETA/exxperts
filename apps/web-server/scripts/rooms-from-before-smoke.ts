// A room made by 0.16.2 and one made by 0.17.0 come over by themselves, with every note, and can go back.
//
// The two folders in fixtures/ were written by those versions' own code (made-up words, a scripted AI): typed, edited,
// pinned and forgotten notes, open items, two saved summaries (0.16.2), two learned notes (0.17.0). Here the new version
// meets them: the update, then the move behind the first answer. Checked: no note, pin, item, forgotten note or summary is
// lost; nothing of its chats goes to an AI before the person writes there, and a room with Memory off stays off; a change made in 0.17.0 can still be undone in this one; and the file keeps the four sections older
// versions look for, so somebody who goes back finds the room whole. What the room itself reads has plainer names
// (memory-entries.ts), which is why the file needs no new form.
//
// Offline: no server, no port, a stand-in model.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { type LearnRoom, learnRooms, startLearnModel, SUMMARIES_TASK, writeLearnModelSettings } from "./smoke-learn-model.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "rooms-from-before-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app"), root = path.join(appDir, "personalized-agents"), cwd = path.join(home, "work");
for (const dir of [agentDir, root, cwd]) fs.mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const chat = { provider: "openai-compatible", model: "synthetic-model" };
const standIn = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: standIn.url, models: [{ id: chat.model, contextWindow: 200_000 }] });
const { moveReply } = await import("./memory-bench/move-rooms.mjs");
standIn.replyFor = ({ prompt }) => (prompt.includes(SUMMARIES_TASK) ? moveReply(prompt) : "```json\n{\"ops\": []}\n```");
const kit = await learnRooms({ root, cwd, chat, model: standIn });
const { runMemoryUpdate } = await import("../src/memory-update-pass.js");
const { convertSummariesAfterAnswer, summariesSettledForTests } = await import("../src/memory-summaries-to-notes.js");
const { loadMemoryDocument, readArchive } = await import("../src/memory-entries-store.js");
const { readChangeSaves } = await import("../src/memory-changes.js");
const { undoMemorySave } = await import("../src/memory-undo.js");
const { setMemoryOn, memoryOn } = await import("../src/memory-switch.js");
const { keepAnswersSoFarOutOfLearningLocked, learnIfQuiet, learnsSettledForTests } = await import("../src/memory-learn.js");
const { runStartupResumes } = await import("../src/memory-resume.js");
const { armPauseLearn, learnAsPauseBegins, pauseLearnAt, recordChatCall } = await import("../src/memory-pause.js");
const { getPersistentAgentRuntimeState } = await import("../src/persistent-agent-store.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { createPersistentAgentInstance } = await import("../src/persistent-agent-store.js");

/** The app's own first to-do, which the update takes out. */
const STARTER = /^Get to know /;
const read = (id: string) => loadMemoryDocument(id, { migrate: false }).doc.topics.flatMap((topic) => topic.entries.map((entry) => ({ ...entry, text: entry.text.replace(/^- /, "") })));

try {
	for (const [version, summaries] of [["0.16.2", ["Norvane on 2026-10-30 for 890 francs", "Yanmar 2YM15 with 1,240 hours"]], ["0.17.0", []]] as const) {
		const id = `boat-house-${version.replace(/\./g, "")}`;
		const dir = path.join(root, id);
		const files = JSON.parse(gunzipSync(fs.readFileSync(new URL(`./fixtures/room-from-${version}.json.gz`, import.meta.url))).toString("utf-8")) as Record<string, string>;
		for (const [name, text] of Object.entries(files)) {
			fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
			fs.writeFileSync(path.join(dir, name), text.replaceAll("\"boat-house\"", `"${id}"`).replace("Persistent agent id: boat-house", `Persistent agent id: ${id}`));
		}
		const before = read(id).filter((entry) => !STARTER.test(entry.text));
		const gone = readArchive(id).map((entry) => entry.text);
		assert.ok(before.length >= 5 && gone.length === 1 && before.some((entry) => entry.pinned), `${version}: the room was read as its version left it, got ${JSON.stringify(before.map((entry) => entry.text))}`);

		assert.equal(await runMemoryUpdate(id), "done", `${version}: the update runs by itself`);
		// Opened, and left open past every wait, with nothing written there yet.
		const asked = () => standIn.learnCalls.length + standIn.toldCalls.length + standIn.otherCalls.length;
		const calls = asked();
		const open = getPersistentAgentRuntimeState(id).activeThreadId;
		assert.ok(open || version === "0.16.2", "the chat 0.17.0 had open is still the open one");
		if (open) {
			armPauseLearn(id, open);
			learnAsPauseBegins(id, open, Date.now() + 24 * 3_600_000);
			learnIfQuiet(id, open, Date.now() + 24 * 3_600_000);
			await learnsSettledForTests();
			assert.equal(pauseLearnAt(id, open), null, `${version}: and the Memory tab announces none`);
		}
		assert.equal(asked(), calls, `${version}: no AI is asked before the person writes there`);
		const thread = kit.openThread(id, "pi_after_update");
		kit.said({ session: thread.session }, "Hello again.");
		kit.answered({ session: thread.session }, "Hello Mia.");
		convertSummariesAfterAnswer(id, "pi_after_update", chat);
		await summariesSettledForTests();

		const after = read(id);
		for (const note of before) {
			const now = after.find((entry) => entry.id === note.id);
			assert.ok(now, `${version}: "${note.text}" came over`);
			assert.deepEqual({ text: now.text, pinned: now.pinned, status: now.status, origin: now.origin, edited: now.edited }, { text: note.text, pinned: note.pinned, status: note.status, origin: note.origin, edited: note.edited }, `${version}: with its words, its pin and whose it is`);
		}
		for (const words of summaries) assert.ok(after.some((entry) => entry.text.includes(words)), `${version}: a note holds what the saved summary said of "${words}"`);
		assert.deepEqual(readArchive(id).map((entry) => entry.text).filter((text) => gone.includes(text)), gone, `${version}: the forgotten note can still be put back`);

		const file = fs.readFileSync(path.join(dir, "L1b", "current.md"), "utf-8");
		assert.deepEqual([...file.matchAll(/^## (.+)$/gm)].map(([, title]) => title).filter((title) => title !== "Unsorted"), ["Chronos", "Deep Memory", "Active Items", "Recent Context"], `${version}: the file keeps the sections older versions look for`);

		const edit = readChangeSaves(createPersistentAgentInstance(id)).find((save) => save.kind === "memory-edit" && save.record.entryOperation === "edit");
		assert.ok(edit, `${version}: the change made there is still listed`);
		// 0.16.2 kept no rows of a change, so there was no Undo of one to carry over.
		if (edit.changes) {
			await withRoomSaveLock(id, () => undoMemorySave(id, edit.saveId, new Date(), { note: edit.record.entryId }));
			assert.ok(read(id).some((entry) => entry.text === "Lea has the spare key."), `${version}: a change made in the old version can be undone in this one`);
		}
		console.log(`  ok  a room from ${version}: ${before.length} notes and items${summaries.length ? `, ${summaries.length} summaries` : ""} came over${edit.changes ? ", and its changes can be undone" : ""}`);
	}
	let off = 0;
	{
		// Switched off in 0.17.0: the update leaves it so, and a message there has nothing noted or moved.
		const id = "boat-house-off";
		const dir = path.join(root, id);
		const files = JSON.parse(gunzipSync(fs.readFileSync(new URL("./fixtures/room-from-0.17.0.json.gz", import.meta.url))).toString("utf-8")) as Record<string, string>;
		for (const [name, text] of Object.entries(files)) {
			fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
			fs.writeFileSync(path.join(dir, name), text.replaceAll("\"boat-house\"", `"${id}"`).replace("Persistent agent id: boat-house", `Persistent agent id: ${id}`));
		}
		setMemoryOn(id, false);
		await runMemoryUpdate(id);
		const calls = standIn.learnCalls.length;
		const thread = kit.openThread(id, "pi_after_update_off");
		kit.said({ session: thread.session }, "The boat is in Rorschach now.");
		kit.answered({ session: thread.session }, "Good to know.");
		convertSummariesAfterAnswer(id, "pi_after_update_off", chat);
		await summariesSettledForTests();
		await kit.learnNow({ agentId: id, threadId: "pi_after_update_off" });
		off = standIn.learnCalls.length;
		assert.ok(!memoryOn(id) && standIn.learnCalls.length === calls, "a room with Memory off stays off, and nothing there goes to the AI that takes notes");
		console.log("  ok  nothing goes to an AI before the person writes in the room, and Memory off stays off");
	}
	{
		// Closed in 0.17.0 before its pause: a long chat not noted yet, and the time of its last answer.
		const room = kit.makeRoom("left unread");
		const day = Date.now() - 20 * 86_400_000;
		kit.setMemoryOn(room.agentId, true, new Date(day - 60_000));
		for (let n = 0; n < 40; n += 1) {
			kit.said(room, `Berth ${n + 1} is let to the Hallers.`, 100, day);
			kit.answered(room, "Noted.", "stop", day);
		}
		const clock = path.join(room.dir, "runtime", "chat-calls", `${room.threadId}.json`);
		fs.mkdirSync(path.dirname(clock), { recursive: true });
		for (const endedAt of [new Date(Date.now() - 60_000), new Date(day)]) {
			fs.writeFileSync(clock, `${JSON.stringify({ schemaVersion: 1, endedAt: endedAt.toISOString(), lifeMs: 300_000 })}\n`);
			armPauseLearn(room.agentId, room.threadId);
			learnAsPauseBegins(room.agentId, room.threadId, Date.now() + 86_400_000);
			learnIfQuiet(room.agentId, room.threadId, Date.now() + 86_400_000);
			await learnsSettledForTests();
			// What a scheduled run's answer asks for: it sets no time of an answer, as it is none to the person.
			await kit.learnNow(room, "mark");
			assert.equal(pauseLearnAt(room.agentId, room.threadId), null, "the Memory tab announces no notes from it");
		}
		assert.equal(standIn.learnCalls.length, off, "what an older version left unread is sent to no AI while nobody writes there, also behind a scheduled run");
		kit.said(room, "Is berth 31 free?");
		kit.answered(room, "Yes.");
		recordChatCall(room.agentId, room.threadId, { provider: chat.provider, cost: { cacheWrite: 0 } } as Parameters<typeof recordChatCall>[2], new Date(Date.now() - 6 * 60_000));
		assert.equal(learnAsPauseBegins(room.agentId, room.threadId), "asked", "after her next message the learn comes as always");
		await learnsSettledForTests();
		const read = standIn.learnCalls.slice(off).map((call) => call.prompt).join("\n");
		assert.ok(read.includes("Berth 1 is let") && read.includes("Is berth 31 free?"), "and reads the older chat with it");
		console.log("  ok  a chat an older version left unread waits for the person's next message, and is read with it");
	}
	{
		// The same chat where the update can't tell who answered last: a copy of the app comes without the times of the answers,
		// older versions wrote none in some chats, and a damaged one says nothing.
		const before = standIn.learnCalls.length;
		const day = Date.now() - 20 * 86_400_000;
		const berths = (label: string) => {
			const room = kit.makeRoom(label);
			kit.setMemoryOn(room.agentId, true, new Date(day - 60_000));
			for (let n = 0; n < 40; n += 1) {
				kit.said(room, `Mooring ${n + 1} is let to the Hallers.`, 100, day);
				kit.answered(room, "Noted.", "stop", day);
			}
			return room;
		};
		const clockOf = (room: LearnRoom) => path.join(room.dir, "runtime", "chat-calls", `${room.threadId}.json`);
		const byItself = async (room: LearnRoom) => {
			await runStartupResumes();
			armPauseLearn(room.agentId, room.threadId);
			learnAsPauseBegins(room.agentId, room.threadId, Date.now() + 86_400_000);
			learnIfQuiet(room.agentId, room.threadId, Date.now() + 86_400_000);
			await learnsSettledForTests();
			// A scheduled run's answer.
			await kit.learnNow(room, "mark");
		};
		const writes = async (room: LearnRoom) => {
			kit.said(room, "Is mooring 31 free?");
			kit.answered(room, "Yes.");
			recordChatCall(room.agentId, room.threadId, { provider: chat.provider, cost: { cacheWrite: 0 } } as Parameters<typeof recordChatCall>[2], new Date(Date.now() - 6 * 60_000));
			await kit.learnNow(room, "mark");
		};
		const fromBefore = (room: LearnRoom) => {
			const file = path.join(room.dir, "runtime", "memory-update.json");
			const { answersMarked: _, ...written } = JSON.parse(fs.readFileSync(file, "utf-8"));
			fs.writeFileSync(file, JSON.stringify(written));
		};
		const unrecorded = berths("no time of an answer");
		fromBefore(unrecorded);
		await byItself(unrecorded);
		await runMemoryUpdate(unrecorded.agentId);
		await byItself(unrecorded);
		const damaged = berths("damaged time of an answer");
		fs.mkdirSync(path.dirname(clockOf(damaged)), { recursive: true });
		fs.writeFileSync(clockOf(damaged), "{ not json");
		await byItself(damaged);
		assert.equal(standIn.learnCalls.length, before, "a chat with no readable time of an answer is sent to no AI while nobody writes there");
		await writes(unrecorded);
		assert.ok(standIn.learnCalls.slice(before).some((call) => call.prompt.includes("Mooring 1 is let")), "after the person's next message it is read");
		console.log("  ok  a chat that can't tell which version answered last waits as well");

		// A learn cut half way by closing the app: an older version's waits too, this one's goes on at the start.
		const cut = berths("cut by an older version");
		await kit.cutInFlight(cut, "Mooring 1 is let");
		const journal = JSON.parse(fs.readFileSync(kit.journalOf(cut), "utf-8"));
		const own = berths("cut by this version");
		await kit.cutInFlight(own, "Mooring 1 is let");
		assert.equal(journal.learn.waitsForPerson, true, "a learn says which kind of version began it");
		delete journal.learn.waitsForPerson;
		fs.writeFileSync(kit.journalOf(cut), JSON.stringify(journal));
		fs.mkdirSync(path.dirname(clockOf(cut)), { recursive: true });
		fs.writeFileSync(clockOf(cut), `${JSON.stringify({ schemaVersion: 1, endedAt: new Date(day).toISOString(), lifeMs: 300_000 })}\n`);
		const start = standIn.learnCalls.length;
		await runStartupResumes();
		await learnsSettledForTests();
		const resumed = standIn.learnCalls.length;
		assert.ok(resumed > start && !kit.cutLearnOf(own) && kit.cutLearnOf(cut), "at the start only this version's own goes on");
		await byItself(cut);
		// A note taken out in the Memory tab stops the learn and asks for what it read of the person's again: later, with their message.
		await withRoomSaveLock(cut.agentId, () => keepAnswersSoFarOutOfLearningLocked(cut.agentId, [cut.threadId]));
		await learnsSettledForTests();
		await byItself(cut);
		assert.equal(standIn.learnCalls.length, resumed, "an older version's learn goes to no AI at the start, behind a scheduled run or with a note taken out");
		await writes(cut);
		assert.ok(standIn.learnCalls.slice(resumed).some((call) => call.prompt.includes("Mooring 1 is let")), "it goes on after the person's next message");
		console.log("  ok  a learn an older version left half done waits for the person's next message");

		// A room made in this version, where only a scheduled run has answered so far.
		const fresh = berths("made in this version");
		const quiet = standIn.learnCalls.length;
		await kit.learnNow(fresh, "mark");
		assert.ok(standIn.learnCalls.length > quiet, "a room made in this version is learned from as always");
		console.log("  ok  a room made in this version doesn't wait");
	}
	console.log("rooms from before smoke passed");
} finally {
	await standIn.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
