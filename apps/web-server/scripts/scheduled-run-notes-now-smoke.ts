// A scheduled run that continues a room's conversation reads the room's notes as they stand at the run, as a new
// conversation there does (persistent-room-background-execution.ts startTextWithNotesNow), as the model really
// receives them (synthetic gateway, real server). Pins:
//   1. notes added and deleted by hand since the conversation began: the run's start text holds the new note and not
//      the deleted one, and the conversation's own start text on disk is left as it was; one forgotten is not read either;
//   2. notes unchanged, instructions edited since: the run's start text is the conversation's own, byte for byte;
//   3. a new conversation's run reads its own start text, byte for byte;
//   4. Learning off: the run reads the same notes a new conversation there reads, no more;
//   5. the start text can't be built: the run goes on with the text it had, and the log line holds no note;
//   6. a shared server: the run reads the conversation's own start text, the notes changed or not;
//   7. notes cut to fit the model's window, instructions edited since: the run's start text is the conversation's own,
//      byte for byte, though the edit leaves less room for the notes;
//   8. a conversation a run began with every note, resumed where the window cuts them, no note changed: byte for byte;
//   9. notes cut to fit, a note added since: the run reads the start text as memory stands now, with the new note.
// A run that shortens first reads the start text its shortening wrote: memory-shortening-smoke row 7.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import { agentDir, assert, MODEL, openRoom, personsNewest, requestJson, requests, RoomSocket, setInstructions, startRoomStateServer, stopRoomStateServer, type SentRequest } from "./room-state-setup.js";

const background = await import("../src/persistent-room-background-execution.js");
const { getPersistentAgentThread } = await import("../src/persistent-agent-threads.js");
const { readPersistentAgentBootPromptSnapshot } = await import("../src/persistent-agent-conversation-model.js");
const { createPersistentAgentInstance } = await import("../src/persistent-agent-store.js");

let passes = 0;
const failures: string[] = [];
/** Runs one row on its own, so a failure in one still lets the others show theirs. */
async function row(label: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		passes++;
		console.log(`  ok ${label}`);
	} catch (caught) {
		failures.push(`${label}: ${(caught as Error).message}`);
		console.error(`  FAILED ${label}: ${(caught as Error).message}`);
	}
}

const sockets: RoomSocket[] = [];
/** A room with one live turn, its page gone: the conversation a run continues. `before` runs before the conversation begins. */
async function roomWithTurn(name: string, before?: (roomId: string) => Promise<void>): Promise<{ roomId: string; conversationId: string }> {
	const opened = await openRoom(name, before);
	const room = await RoomSocket.connect(opened.roomId, opened.conversationId);
	sockets.push(room);
	await room.prompt("Hello.");
	await room.close();
	return opened;
}

/** A note added by hand, under a topic of its own, so no topic is named after the note's words. */
async function addNote(roomId: string, text: string): Promise<string> {
	const added = await requestJson(`/api/persistent-agents/${roomId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", topic: "Facts", text }) });
	assert(added.status < 300 && typeof added.body?.entry?.id === "string", `the note "${text}" is added, got ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
	return added.body.entry.id;
}

/** The conversation's own start text, as it stands on disk. */
const startTextOnDisk = (roomId: string, conversationId: string) => readPersistentAgentBootPromptSnapshot(roomId, getPersistentAgentThread(roomId, conversationId)!.runtime as any);

/** Runs a scheduled prompt on the room, continuing `conversationId` or in a new conversation: the request it sent and its conversation. */
async function scheduledRun(roomId: string, prompt: string, conversationId?: string): Promise<{ request: SentRequest; threadId: string }> {
	const before = requests.length;
	const target = conversationId ? { kind: "resume-thread", threadId: conversationId, model: MODEL } : { kind: "fresh-thread", model: MODEL };
	const result = await background.executePersistentRoomBackgroundPrompt({ roomId, target, prompt, executionId: `notes-now-${Math.random().toString(36).slice(2, 10)}`, agentDir } as any);
	const request = requests.slice(before).find((sent) => personsNewest(sent).includes(prompt));
	assert(request, `the run of "${prompt}" reaches the model`);
	return { request, threadId: result.threadId };
}

/** A room's notes past what the model's window holds (about 120,000 tokens against its 128,000), so a start text cuts them to fit. */
async function addNotesPastTheWindow(roomId: string, tag: string): Promise<string[]> {
	const tags = Array.from({ length: 120 }, (_, at) => `${tag}-${at + 1}-NOTE`);
	for (const code of tags) await addNote(roomId, `${code} ${"The delivery terms are long and kept word for word. ".repeat(80)}`.slice(0, 4_000).trim());
	return tags;
}

/** The start text's memory layer: the part that holds `marker`. */
function memoryLayer(system: string, marker: string): string {
	const layer = system.split("\n\n---\n\n").find((part) => part.includes(marker));
	assert(layer, `the start text holds ${marker}`);
	return layer;
}

let error: unknown;
try {
	await startRoomStateServer();

	await row("1 notes added and deleted since the conversation began: the run reads the new note, not the deleted one, and leaves the conversation's start text as it was", async () => {
		let old = "";
		const { roomId, conversationId } = await roomWithTurn("Van Room", async (id) => { old = await addNote(id, "NOTE-OLD-4417 The van is insured with Harbourline."); });
		const frozen = startTextOnDisk(roomId, conversationId);
		assert(frozen.includes("NOTE-OLD-4417") && !frozen.includes("NOTE-NEW-5302"), "the conversation began on the old note alone");
		await addNote(roomId, "NOTE-NEW-5302 Harbourline offers to renew at 1,310 euros a year.");
		const deleted = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${old}`, { method: "DELETE" });
		assert(deleted.status < 300, `the old note is deleted, got ${deleted.status}: ${JSON.stringify(deleted.body).slice(0, 300)}`);
		const { request } = await scheduledRun(roomId, "Tell me if something is new about the van insurance.", conversationId);
		assert(request.system.includes("NOTE-NEW-5302"), "the run's start text holds the note added since the conversation began");
		assert(!JSON.stringify(request).includes("NOTE-OLD-4417"), "the run's request holds nothing of the note deleted since the conversation began");
		assert(startTextOnDisk(roomId, conversationId) === frozen, "the conversation's own start text is left as it was");
	});

	await row("1b a note forgotten since the conversation began: the run's request holds nothing of it", async () => {
		let forgotten = "";
		const { roomId, conversationId } = await roomWithTurn("Gate Room", async (id) => {
			await addNote(id, "NOTE-KEPT-2604 The gate opens at seven.");
			forgotten = await addNote(id, "NOTE-GONE-8137 The gate code is 4471.");
		});
		assert(startTextOnDisk(roomId, conversationId).includes("NOTE-GONE-8137"), "the conversation began on the note");
		const forget = await requestJson(`/api/persistent-agents/${roomId}/memory/entries/${forgotten}/forget`, { method: "POST", body: JSON.stringify({ alsoIds: [], requestId: "forget-gate-code" }) });
		assert(forget.status === 200, `the note is forgotten, got ${forget.status}: ${JSON.stringify(forget.body).slice(0, 300)}`);
		const { request } = await scheduledRun(roomId, "Tell me if something is new about the gate.", conversationId);
		assert(request.system.includes("NOTE-KEPT-2604"), "the run reads the note kept");
		assert(!JSON.stringify(request).includes("NOTE-GONE-8137"), "the run's request holds nothing of the forgotten note");
	});

	await row("2 notes unchanged, instructions edited since: the run's start text is the conversation's own, byte for byte", async () => {
		const { roomId, conversationId } = await roomWithTurn("Bike Room", async (id) => { await addNote(id, "NOTE-BIKE-8810 The cargo bike is insured until 30 April."); });
		const frozen = startTextOnDisk(roomId, conversationId);
		// Instructions edited since ride the run's room-state copy, never its start text (room-state-continuations-smoke).
		await setInstructions(roomId, "INSTRUCTIONS-7781 Answer in one line.");
		const { request } = await scheduledRun(roomId, "Tell me if something is new about the bike.", conversationId);
		assert(request.system === frozen, "the run's start text is the conversation's own");
	});

	await row("3 a new conversation's run reads its own start text, byte for byte", async () => {
		const { roomId } = await roomWithTurn("Fresh Room", async (id) => { await addNote(id, "NOTE-FRESH-2290 The shop opens at nine."); });
		await addNote(roomId, "NOTE-FRESH-LATER-6671 The shop closes at six.");
		const { request, threadId } = await scheduledRun(roomId, "Write the chalkboard line.");
		assert(request.system === startTextOnDisk(roomId, threadId) && request.system.includes("NOTE-FRESH-LATER-6671"), "the new conversation's run reads the start text it began on, with every note");
	});

	await row("4 Learning off: the run reads the same notes a new conversation there reads, no more", async () => {
		const { roomId, conversationId } = await roomWithTurn("Quiet Room", async (id) => {
			const switched = await requestJson(`/api/persistent-agents/${id}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
			assert(switched.status === 200, `Learning goes off, got ${switched.status}: ${JSON.stringify(switched.body).slice(0, 300)}`);
			await addNote(id, "NOTE-QUIET-1133 The depot is in Trondheim.");
		});
		await addNote(roomId, "NOTE-QUIET-NEW-4058 The depot moves to Bergen in May.");
		const resumed = (await scheduledRun(roomId, "Tell me if something is new about the depot.", conversationId)).request;
		const fresh = (await scheduledRun(roomId, "Tell me about the depot.")).request;
		assert(resumed.system.includes("Learning is off in this room"), "the run reads the Learning-off rules");
		assert(memoryLayer(resumed.system, "NOTE-QUIET-NEW-4058") === memoryLayer(fresh.system, "NOTE-QUIET-NEW-4058"), `the run reads the notes a new conversation reads, got:\n${memoryLayer(resumed.system, "NOTE-QUIET-NEW-4058")}\n--- a new conversation's:\n${memoryLayer(fresh.system, "NOTE-QUIET-NEW-4058")}`);
	});

	await row("5 the start text can't be built: the run goes on with the text it had, and the log line holds no note", async () => {
		const { roomId, conversationId } = await roomWithTurn("Broken Room", async (id) => { await addNote(id, "NOTE-BROKEN-3391 The alarm code is with the caretaker."); });
		const frozen = startTextOnDisk(roomId, conversationId);
		await addNote(roomId, "NOTE-BROKEN-NEW-7720 The caretaker is away in June.");
		// The constitution file gone: the start text as memory stands can't be built, while the one on disk still reads.
		const instance = createPersistentAgentInstance(roomId);
		const constitution = instance.l1aPath(instance.readAgentJson()!);
		fs.renameSync(constitution, `${constitution}.away`);
		const warned: string[] = [];
		const warn = console.warn;
		console.warn = (...parts: unknown[]) => { warned.push(parts.map(String).join(" ")); };
		let request: SentRequest;
		try {
			({ request } = await scheduledRun(roomId, "Tell me if something is new about the alarm.", conversationId));
		} finally {
			console.warn = warn;
			fs.renameSync(`${constitution}.away`, constitution);
		}
		assert(request.system === frozen, "the run reads the start text it had");
		const line = warned.find((text) => text.includes("[scheduled] the start text could not be read"));
		assert(line && line.includes(roomId) && !/NOTE-BROKEN/.test(line), `the run says why in one line with no note, got ${JSON.stringify(warned)}`);
	});

	await row("7 notes cut to fit, instructions edited since: the run's start text is the conversation's own, byte for byte", async () => {
		let tags: string[] = [];
		const { roomId, conversationId } = await roomWithTurn("Fitted Room", async (id) => { tags = await addNotesPastTheWindow(id, "FIT"); });
		const frozen = startTextOnDisk(roomId, conversationId);
		assert(tags.some((code) => frozen.includes(code)) && !tags.every((code) => frozen.includes(code)), "the conversation began on its notes cut to fit");
		// The longest instructions a room takes: as fitted now, the start text would hold fewer notes.
		await setInstructions(roomId, `INSTRUCTIONS-5512 ${"Answer in short plain lines. ".repeat(300)}`.slice(0, 8_000).trim());
		const { request } = await scheduledRun(roomId, "Tell me if something is new about the deliveries.", conversationId);
		assert(request.system === frozen, "the run's start text is the conversation's own");
	});

	await row("8 a conversation a run began with every note, resumed where the window cuts them, no note changed: byte for byte", async () => {
		const { roomId } = await openRoom("Begun Room");
		const tags = await addNotesPastTheWindow(roomId, "BEGUN");
		const { threadId } = await scheduledRun(roomId, "Write the delivery summary.");
		const begun = startTextOnDisk(roomId, threadId);
		assert(tags.every((code) => begun.includes(code)), "the run's conversation began with every note");
		const { request } = await scheduledRun(roomId, "Tell me if something is new about the deliveries.", threadId);
		assert(request.system === begun, "the run's start text is the conversation's own");
	});

	await row("9 notes cut to fit, a note added since: the run reads the start text as memory stands now, with the new note", async () => {
		const { roomId, conversationId } = await roomWithTurn("Fitted New Room", async (id) => { await addNotesPastTheWindow(id, "FITNEW"); });
		const frozen = startTextOnDisk(roomId, conversationId);
		await addNote(roomId, "NOTE-FITTED-NEW-6604 The depot takes deliveries on Saturdays from June.");
		const { request } = await scheduledRun(roomId, "Tell me if something is new about the deliveries.", conversationId);
		assert(request.system !== frozen && request.system.includes("NOTE-FITTED-NEW-6604"), "the run reads the start text with the new note");
		assert(startTextOnDisk(roomId, conversationId) === frozen, "the conversation's own start text is left as it was");
	});

	// Last: a shared server stays one for the rest of this process.
	await row("6 a shared server: the run reads the conversation's own start text, the notes changed or not", async () => {
		const { roomId, conversationId } = await roomWithTurn("Shared Room", async (id) => { await addNote(id, "NOTE-SHARED-5150 The lease ends in March."); });
		const frozen = startTextOnDisk(roomId, conversationId);
		await addNote(roomId, "NOTE-SHARED-NEW-9024 The lease is renewed to March next year.");
		const { registerServerHooks } = await import("../src/server-hooks.js");
		registerServerHooks({});
		const { request } = await scheduledRun(roomId, "Tell me if something is new about the lease.", conversationId);
		assert(request.system === frozen, "the run reads the conversation's own start text");
	});

	if (failures.length > 0) throw new Error(`${failures.length} of ${passes + failures.length} rows failed`);
	console.log(`scheduled-run-notes-now-smoke: ${passes} rows passed`);
} catch (caught) {
	error = caught;
	console.error(`scheduled-run-notes-now-smoke FAILED: ${(caught as Error).message}`);
	process.exitCode = 1;
} finally {
	for (const socket of sockets) await socket.close().catch(() => {});
	await stopRoomStateServer(error);
}
