// Hard line: a one-chat room's segments copy a person's words into new files,
// and every copy is erased, kept from the model and counted where the
// conversation's own is. A real server with a counting stand-in model on a 32K
// window, and real session files the runtime writes and opens on its home.
//
// The switch off, and money:
// - S1 with the switch off, a room past where the net would be, for her
//   messages and for a scheduled run past the run's own net on a learned cut,
//   writes no segment and no new session file, starts no summary call, never
//   shortens, and the settings file stays as it was;
// - M1 with the switch on, an unlearned cut at the net starts no summary call
//   and closes nothing (NET_CUTS_UNLEARNED false).
// Forget, Remember, recall and the ledger, after real closes:
// - F1 with marks on carried entries, Forget of the conversation leaves no file
//   under the home holding a planted code;
// - F2 a Forget before a due close: the close writes nothing;
// - F3 after the room's search read a conversation's closed parts, Forget of
//   it leaves this process holding no index or copy the search keeps of the
//   room's files, and the search finds none of its words;
// - F4 a Forget while the search is built a transcript at a time ends the
//   build without an index kept;
// - D1 Delete of a room whose search was built leaves no index or copy of it;
// - R1 Remember's transcript after a close and the recall after two hold no
//   marked entry's words, and do hold the unmarked ones;
// - L1 after two closes and a restart, the usage ledger gains no row.
// Earlier conversations read in place as parts:
// - A1 three, adopted oldest first, read in order with their items and files,
//   every file of the room as it was; a kill at the write leaves nothing half
//   written; a close after them is number four;
// - A2 the earlier-messages route lists an adopted part only with the switch
//   on, and one forgotten afterwards reads as nothing, counted;
// - A3 a word of an adopted conversation is found once, Remembered or not, and
//   a marked entry in an adopted part is never found (Remember reads only the
//   live file, never a closed part).
// - W1 a word said before a storage close, which sets nothing aside, is found
//   by the room's search once a later shortening closes the part that sets it
//   aside.
// - W2 a storage close a failure left half done, then a shortening in the file
//   still live: the finish sets aside what that shortening cut, so its words
//   are found.
// A held message's words carried into a closed segment, erased when its held
// copy ends (room-held-words.ts), on a shared server, where the held erase runs:
// - H1 handed back, then carried into the new file by a close: its held copy's
//   ending leaves no file under the home holding its words;
// - H2 the same, handed back after the close (its mark in the new file only);
// - H3 the same, its step back cut away from the live file by a summary;
// - H5 the same as H1 for a held copy from before links were kept, found by
//   its words;
// - H6 the same as H3 for a held copy from before links were kept: its words
//   are found only in the closed part;
// - H4 the closed segments' writer opens a closed part's own file and nothing
//   else: a forgotten conversation, a missing file, a path outside the room and
//   a file not named after the conversation give nothing, and a rewrite a kill
//   left beside it goes first; an adopted part is written through its own
//   conversation's writer;
// - SH a room holding the switch on reads off and closes nothing;
// - SH3 the room's search reads no closed part there and keeps no copy of a
//   transcript, record or part between searches, where the desktop found the
//   part's words.
//
// The closes run first, with the switch on; then the smoke's own process
// becomes a shared server (the server it started stays a desktop one).
import fs from "node:fs";
import path from "node:path";
import { buildSessionContext, parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { SizeLimitRooms, type SizeLimitRoom, startTextOf, waitUntil } from "./size-limit-setup.js";
import { answerMessage, assert, openSegmentHome, rowRunner } from "./segment-rooms-setup.js";

const WINDOW = 32_768;
const rooms = new SizeLimitRooms({ contextWindow: WINDOW, settings: {} });
const { row, failures } = rowRunner();
const kit = await openSegmentHome("segments-hard-line", rooms.home);
const { agents, cwd, newRoom, openConversation, close, filesUnder } = kit;
const { adoptConversationLocked } = await import("../src/room-segment-close.js");
const { closedSegmentFiles, readClosedSegment } = await import("../src/room-segments.js");
const { addMarks } = await import("../src/room-segment-marks.js");
const { addLearnedEntries, readLearnedEntries } = await import("../src/room-learned-mark.js");
const { oneChatOn, setOneChat } = await import("../src/one-chat-switch.js");
const { roomNumbers, startTextTokens, chatInView } = await import("../src/room-shortening-numbers.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { searchCopiesOf, searchIndexHeld, loadRoomCorpus, warmRoomCorpus, invalidateRoomCorpus } = await import("../src/memory-search-sources.js");
const { search } = await import("../src/memory-search-index.js");
const { importHistoricalSessionUsage } = await import("../src/usage-import.js");
const { holdMoved, readHeldMessages } = await import("../src/held-messages-store.js");
const { endHeldCopies, throughClosedSegmentWriter, throughRecordWriter } = await import("../src/room-held-words.js");
const { settleReturnedPrompt, stepBackFromFailedPrompt } = await import("../src/failed-prompt-step-back.js");
const { registerServerHooks } = await import("../src/server-hooks.js");

type Manager = ReturnType<ReturnType<typeof openConversation>["session"]>;
type Conversation = ReturnType<typeof openConversation>;

// --- At the server ----------------------------------------------------------------------------------------------

const recordOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
const liveFile = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath);
const entriesOf = (file: string): SessionEntry[] => parseSessionEntries(fs.readFileSync(file, "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const viewOf = (room: SizeLimitRoom) => chatInView(buildSessionContext(entriesOf(liveFile(room))).messages as any);
/** The net for the newest chat request's start text and tools, as the server reads them. */
const netNow = () => {
	const last = [...rooms.gateway.sent].reverse().find((_, at) => !rooms.gateway.requests[rooms.gateway.requests.length - 1 - at]!.summary)!;
	const system = startTextOf(last.messages);
	return roomNumbers({ provider: "openai-compatible", model: "room-model", contextWindow: WINDOW }, startTextTokens(system, last.tools)).net;
};
const long = (n: number) => `message ${n}: ${"words that fill the window ".repeat(70)}`;
/** Messages until the view is past the net, and one more: the summary calls they made. */
async function pastTheNet(room: SizeLimitRoom, learned = false): Promise<number> {
	let summaries = 0;
	for (let n = 1; n <= 40; n += 1) {
		const turn = await room.say(long(n));
		summaries += turn.requests.filter((request) => request.summary).length;
		assert(turn.answer.includes("Answered:"), `message ${n} is answered`);
		if (viewOf(room) >= netNow()) {
			// Learned, a cut at the net would shorten with the switch on (room-shortening-smoke.ts row 3).
			if (learned) addLearnedEntries(liveFile(room), entriesOf(liveFile(room)).filter((entry) => entry.type === "message").map((entry) => entry.id));
			const next = await room.say("past the net");
			return summaries + next.requests.filter((request) => request.summary).length;
		}
	}
	throw new Error("the view never reached the net");
}
const sessionFilesOf = (roomId: string) => fs.readdirSync(path.join(rooms.roomDir(roomId), "runtime", "pi-sessions")).filter((name) => name.endsWith(".jsonl"));

// --- In the smoke's own process, on the same home ----------------------------------------------------------------

/** The files under the home holding these words, by their path under it. */
const holding = (words: string): string[] => [...filesUnder(kit.home)].filter(([, text]) => text.includes(words)).map(([file]) => file);
let marks = 0;
const marker = (kind: string) => `${kind}-marker-${process.pid}-${(marks += 1)}-${Date.now()}`;
const found = (roomId: string, word: string) => search(loadRoomCorpus(roomId, { runtimeCwd: cwd }).index, word).filter((hit) => hit.doc.text.includes(word)).length;
const rememberRead = (roomId: string, conversationId: string) => {
	const l1b = fs.readFileSync(path.join(agents.createPersistentAgentInstance(roomId).rootDir, "L1b", "current.md"), "utf-8");
	return JSON.stringify(agents.buildPersistentAgentCheckpointTranscriptSource({ agentId: roomId, conversationId, l1b, runtimeCwd: cwd }).items);
};
const forget = (roomId: string, conversationId: string) => withRoomSaveLock(roomId, () => agents.writePersistentAgentMementoBoundary(roomId, conversationId, new Date(), { runtimeCwd: cwd }));
const adopt = (roomId: string, into: string, id: string) => withRoomSaveLock(roomId, () => adoptConversationLocked(roomId, into, id));

/** The session as the step back moves it: to a person's message's parent, as the runtime's navigateTree does. */
const stepping = (manager: Manager) => ({
	sessionManager: manager as any,
	navigateTree: async (id: string) => {
		const entry = manager.getEntry(id);
		if (entry?.parentId) manager.branch(entry.parentId);
		else manager.resetLeaf();
		return { cancelled: false };
	},
});

/** Her message fails, the room steps back from it and holds it for her, linked to the step back. Its words are `words`. */
async function failAndHold(room: string, chat: Conversation, words: string, handBack: boolean, linked = true): Promise<string> {
	const manager = chat.session();
	manager.appendMessage({ role: "user", content: words, timestamp: Date.now() } as any);
	manager.appendMessage(answerMessage("", `the gateway refused: ${words}`) as any);
	const returned = await stepBackFromFailedPrompt(stepping(manager), { shown: words });
	assert(returned?.id, "the room did not step back");
	assert(holdMoved(room, chat.threadId, [{ id: `h_${returned.id}`, text: words, notSent: true, memoryOff: false, ...(linked ? { record: [{ conversation: chat.threadId, stepBack: returned.id }] } : {}) }]).length === 0, "the hold was refused");
	if (handBack) await settleReturnedPrompt(stepping(manager), false);
	return `h_${returned.id}`;
}

type Held = { room: string; chat: Conversation; words: string; held: string; before: string[] };
const cases: Record<string, Held> = {};

try {
	await rooms.open();

	await row("S1 with the switch off, past where the net would be, her messages and a scheduled run: no summary call, no shortening, no segment, no new session file, the settings file as it was", async () => {
		const room = await rooms.room("Switch Off", (id) => setOneChat(id, false));
		const settings = fs.readFileSync(rooms.settingsFile, "utf-8");
		const file = recordOf(room).runtime.sessionFileRelPath;
		const summaries = await pastTheNet(room, true);
		assert(summaries === 0, `${summaries} summary calls`);
		// Scheduled runs in the room, no page open: a run sends fewer tools, so its net is its own, read off a first run;
		// the chat is then taken past it, learned, and a second run made: its own session, as today.
		const scheduledRun = async (prompt: string): Promise<number> => {
			room.close();
			await room.settled("the page leaves");
			const requests = rooms.gateway.requests.length;
			const job = await rooms.json(`/api/persistent-agents/${room.id}/schedules`, "POST", { name: prompt, type: "once", schedule: "+1s", prompt, enabled: true });
			assert(job.status === 200 || job.status === 201, `the schedule is made: ${job.status}`);
			await waitUntil(() => rooms.gateway.sent.slice(requests).some((request) => request.messages.some((message) => message.text.includes(prompt))), `the run of "${prompt}" asks the model`, 120_000);
			await room.settled(`the run of "${prompt}" ends`, 120_000);
			return requests;
		};
		const first = await scheduledRun("the first scheduled prompt");
		const runNet = netNow();
		await room.connect();
		for (let n = 50; viewOf(room) < runNet; n += 1) {
			assert(n < 90, "the view never reached the run's net");
			await room.say(long(n));
		}
		addLearnedEntries(liveFile(room), entriesOf(liveFile(room)).filter((entry) => entry.type === "message" || entry.type === "custom_message").map((entry) => entry.id));
		await scheduledRun("the scheduled prompt past the net");
		assert(!rooms.gateway.requests.slice(first).some((request) => request.summary), "a scheduled run made a summary call");
		// A learned cut makes no summary call, so the run's shortening would show only in the file.
		assert(!entriesOf(liveFile(room)).some((entry) => entry.type === "compaction"), "a scheduled run shortened the chat");
		assert(closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).length === 0, "a segment was written");
		assert(recordOf(room).runtime.sessionFileRelPath === file, "the conversation moved to a new session file");
		assert(JSON.stringify(sessionFilesOf(room.id)) === JSON.stringify([path.basename(file)]), `session files ${sessionFilesOf(room.id).join(", ")}`);
		assert(fs.readFileSync(rooms.settingsFile, "utf-8") === settings, "the settings file changed");
	});

	await row("M1 with the switch on, an unlearned cut at the net: no summary call and nothing closed", async () => {
		const room = await rooms.room("Unlearned Net", (id) => setOneChat(id, true));
		const summaries = await pastTheNet(room);
		assert(readLearnedEntries(liveFile(room)).size === 0, "nothing is learned");
		assert(summaries === 0, `${summaries} summary calls at the net`);
		assert(closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).length === 0, "a segment closed at the net");
	});

	await row("F1 with marks on carried entries, Forget after two closes leaves no file under the home holding a planted code", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const code = marker("forget");
		const manager = chat.session();
		const said = chat.say(2, manager);
		const planted = chat.sayWords(`the code is ${code}`, manager);
		addMarks(chat.sessionFile(), "learningOff", [said[0]!.user]);
		addMarks(chat.sessionFile(), "forgotten", [planted.user]);
		assert(await close(room, chat.threadId), "the first close");
		chat.sayWords(`again ${code}`);
		assert(await close(room, chat.threadId, "items"), "the second close");
		const before = holding(code);
		assert(before.filter((file) => file.endsWith(".jsonl")).length >= 3 && before.some((file) => file.includes("/segments/")), `before the Forget the code is in ${before.join(", ")}`);
		await forget(room, chat.threadId);
		const left = holding(code);
		assert(left.length === 0, `the code is still in ${left.join(", ")}`);
	});

	await row("F2 a Forget before a due close: the close writes nothing", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(3);
		await forget(room, chat.threadId);
		const before = filesUnder(chat.roomDir);
		assert(await close(room, chat.threadId) === null, "a forgotten conversation closed");
		assert(JSON.stringify([...filesUnder(chat.roomDir)]) === JSON.stringify([...before]), "the close wrote into a forgotten conversation");
	});

	await row("F3 after the room's search read a conversation's closed parts, Forget leaves no index or copy the search keeps and the search finds none of its words", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const code = marker("indexed");
		const manager = chat.session();
		chat.sayWords(`the code is ${code}`, manager);
		const later = chat.say(2, manager);
		manager.appendCompaction("what came before", later[0]!.user, 1000);
		assert(await close(room, chat.threadId), "the close");
		assert(found(room, code) === 1, `before the Forget the search finds the code ${found(room, code)} times`);
		assert(searchCopiesOf(room).length > 0, "before the Forget the search kept nothing of the closed part");
		assert(searchIndexHeld(room), "before the Forget the search held no index of the room");
		await forget(room, chat.threadId);
		const left = searchCopiesOf(room);
		assert(left.length === 0, `after the Forget this process still holds an index of ${left.join(", ")}`);
		assert(!searchIndexHeld(room), "after the Forget this process still holds the room's joined index");
		assert(found(room, code) === 0, "after the Forget the search finds the code");
	});

	await row("F4 a Forget while the room's search is being built a transcript at a time: the build ends without keeping an index, and the search finds none of its words", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const code = marker("building");
		const manager = chat.session();
		chat.sayWords(`the code is ${code}`, manager);
		// Parts enough that the build stops between transcripts while the Forget lands.
		for (let part = 0; part < 4; part++) {
			const later = chat.say(2, manager);
			manager.appendCompaction("what came before", later[0]!.user, 1000);
			assert(await close(room, chat.threadId), `close ${part + 1}`);
		}
		let built = false;
		const building = warmRoomCorpus(room, { runtimeCwd: cwd }).then(() => { built = true; });
		await new Promise<void>((resolve) => setImmediate(resolve));
		assert(!built && searchCopiesOf(room).length > 0, "the build had read nothing yet, or had ended, when the Forget began");
		await forget(room, chat.threadId);
		assert(!built, "the build had ended before the Forget landed, so this row proves nothing");
		await building;
		assert(!searchIndexHeld(room), "a build begun before the Forget kept an index of the room after it");
		const left = searchCopiesOf(room);
		assert(left.length === 0, `after the Forget this process still holds an index of ${left.join(", ")}`);
		assert(found(room, code) === 0, "after the Forget the search finds the code");
	});

	await row("D1 after the room's search was built as the chat opened, Delete leaves this process holding no index or copy of the room's words", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const code = marker("deleted");
		const manager = chat.session();
		chat.sayWords(`the code is ${code}`, manager);
		const later = chat.say(2, manager);
		manager.appendCompaction("what came before", later[0]!.user, 1000);
		assert(await close(room, chat.threadId), "the close");
		await warmRoomCorpus(room, { runtimeCwd: cwd });
		assert(found(room, code) === 1, `before the Delete the search finds the code ${found(room, code)} times`);
		assert(searchIndexHeld(room) && searchCopiesOf(room).length > 0, "before the Delete the search kept nothing of the room");
		agents.purgePersistentAgent(room, { confirmation: `DELETE ${room} FOREVER` });
		assert(!fs.existsSync(chat.roomDir), "the Delete left the room's folder");
		const left = searchCopiesOf(room);
		assert(left.length === 0, `after the Delete this process still holds an index of ${left.join(", ")}`);
		assert(!searchIndexHeld(room), "after the Delete this process still holds the room's joined index");
	});

	// The marks go on entries the first close carries: Remember reads the live file, so it reads them there, beside
	// carried marks. The second close's summary sets them aside, so the recall reads them in a closed stretch.
	await row("R1 Remember's transcript after a close, and the recall after two, hold no marked entry's words and do hold the unmarked ones", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const kept = marker("kept");
		const off = marker("off");
		const gone = marker("gone");
		const manager = chat.session();
		chat.sayWords(`remember ${kept}`, manager);
		const offTurn = chat.sayWords(`between us ${off}`, manager);
		const goneTurn = chat.sayWords(`forget this ${gone}`, manager);
		addMarks(chat.sessionFile(), "learningOff", [offTurn.user]);
		addMarks(chat.sessionFile(), "forgotten", [goneTurn.user]);
		assert(await close(room, chat.threadId), "the first close");
		const read = rememberRead(room, chat.threadId);
		assert(read.includes(kept), "Remember does not read an unmarked carried entry");
		assert(!read.includes(off) && !read.includes(gone), "Remember reads a marked carried entry");
		const seed = chat.session();
		const later = chat.say(2, seed);
		seed.appendCompaction("what came before", later[0]!.user, 1000);
		assert(await close(room, chat.threadId), "the second close");
		assert(holding(off).filter((file) => file.endsWith(".jsonl")).length === 2, `the marked words are in ${holding(off).join(", ")}`);
		assert(found(room, kept) > 0, "the recall does not find a closed part's unmarked words");
		assert(found(room, off) === 0 && found(room, gone) === 0, "the recall finds a marked entry");
	});

	await row("L1 after two closes and a restart, the usage ledger gains no row", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(3);
		const agentsRoot = path.dirname(chat.roomDir);
		const ledger = path.join(kit.home, ".exxperts", "app", "usage.jsonl");
		const rowsOf = () => (fs.existsSync(ledger) ? fs.readFileSync(ledger, "utf-8").split("\n").filter((line) => line.includes(`"${room}"`)).length : 0);
		importHistoricalSessionUsage(agentsRoot, () => {});
		const answered = rowsOf();
		assert(answered === 3, `the ledger counts ${answered} answers, not 3`);
		assert(await close(room, chat.threadId), "the first close");
		chat.say(1);
		assert(await close(room, chat.threadId, "items"), "the second close");
		importHistoricalSessionUsage(agentsRoot, () => {});
		assert(rowsOf() === 4, `after two closes the ledger counts ${rowsOf()} answers, not 4`);
		await rooms.restart();
		assert(rowsOf() === 4, `after a restart the ledger counts ${rowsOf()} answers, not 4`);
	});

	// Earlier conversations of one room, adopted by its chat.
	const room = newRoom();
	// The oldest is Remembered: the room's own Remember write closes it, while it is the room's open conversation.
	const words = [0, 1, 2].map((index) => marker(`adopted-${index}`));
	const offWords = marker("adopted-off");
	const earlier = [openConversation(room)];
	earlier[0]!.sayWords(`part 0: ${words[0]}`);
	{
		const l1b = fs.readFileSync(path.join(earlier[0]!.roomDir, "L1b", "current.md"), "utf-8");
		const { source } = agents.buildPersistentAgentCheckpointTranscriptSource({ agentId: room, conversationId: earlier[0]!.threadId, l1b, runtimeCwd: cwd });
		const approvedRecentContext = ["### RC-DRAFT | CLOSED | 2026-11-30 | A part", "", "**Session arc:** A part was written.", "", "**Body:**", "- A part was written.", "", "**Parked:**", "None", ""].join("\n");
		const parsed = agents.parseCheckpointApprovalRequest({ conversationId: earlier[0]!.threadId, model: { provider: "openai-compatible", model: "room-model", label: "Room Model" }, density: "compact", proposal: { agentId: room, conversationId: earlier[0]!.threadId, sessionId: null, writesMemory: false, source }, approvedRecentContext }, room);
		agents.writeApprovedCheckpoint(parsed.request, parsed.warnings, new Date("2026-11-30T09:00:00.000Z"), { runtimeCwd: cwd });
	}
	for (const index of [1, 2]) {
		earlier.push(openConversation(room));
		earlier[index]!.sayWords(`part ${index}: ${words[index]}`);
	}
	const offTurn = earlier[1]!.sayWords(`part 1 between us: ${offWords}`);
	addMarks(earlier[1]!.sessionFile(), "learningOff", [offTurn.user]);
	const chat = openConversation(room);
	chat.say(1);
	const partsOf = () => closedSegmentFiles(chat.roomDir, chat.threadId).map((file) => readClosedSegment(file));

	await row("W1 a word said before a storage close is found by the room's search once a later shortening closes the next part", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const word = marker("stored");
		chat.say(2);
		chat.sayWords(`the word is ${word}`);
		chat.say(1);
		assert(await close(room, chat.threadId, "items"), "the storage close");
		const later = chat.say(3);
		chat.session().appendCompaction("The earlier turns, summed up.", later[1]!.user, 900);
		assert(await close(room, chat.threadId), "the shortening's close");
		assert(found(room, word) === 1, `the word said before the storage close is found ${found(room, word)} times`);
	});

	await row("W2 a storage close left half done, then a shortening in the file still live: the finish sets aside what it cut, and its words are found", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const word = marker("cut");
		chat.say(2);
		chat.sayWords(`the word is ${word}`);
		const later = chat.say(3);
		const marksFile = `${chat.sessionFile()}.marks.json`;
		fs.writeFileSync(marksFile, "{ not marks");
		let failed = false;
		try {
			await close(room, chat.threadId, "items");
		} catch {
			failed = true;
		}
		assert(failed && closedSegmentFiles(chat.roomDir, chat.threadId).length === 1, "the storage close did not stop half done");
		// The conversation goes on in the file still live, and the runtime shortens it there.
		chat.session().appendCompaction("The earlier turns, summed up.", later[1]!.user, 900);
		fs.rmSync(marksFile);
		const startTextBefore = (agents.getPersistentAgentThread(room, chat.threadId)!.runtime as { bootPromptSnapshotRelPath: string }).bootPromptSnapshotRelPath;
		assert(await close(room, chat.threadId, "items"), "the finish");
		// What the model reads changed at that shortening, so the finish rebuilds the start text, as a shortening's close does.
		const startTextAfter = (agents.getPersistentAgentThread(room, chat.threadId)!.runtime as { bootPromptSnapshotRelPath: string }).bootPromptSnapshotRelPath;
		assert(startTextAfter !== startTextBefore && fs.existsSync(path.join(chat.roomDir, startTextAfter)), `the start text was not rebuilt: ${startTextAfter}`);
		assert(closedSegmentFiles(chat.roomDir, chat.threadId).length === 1, "the finish wrote a second part");
		assert(found(room, word) === 1, `the word the shortening cut is found ${found(room, word)} times`);
	});

	await row("A1 three earlier conversations adopted oldest first read in place, in order, every file as it was; a cut write leaves nothing half done; a close after them is number four", async () => {
		const before = filesUnder(chat.roomDir);
		const segmentDir = path.join(chat.roomDir, "runtime", "segments", chat.threadId);
		fs.mkdirSync(segmentDir, { recursive: true });
		fs.writeFileSync(path.join(segmentDir, "000001.json.tmp-cut"), '{"schemaVersion":1,"adop');
		// The folder's time stays where it was, as when every write lands in one clock tick (Linux and Windows).
		const folderTime = fs.statSync(segmentDir);
		// A kill at the first adoption's rename leaves no record; adopting again below finishes it.
		const rename = fs.renameSync;
		(fs as any).renameSync = () => { throw new Error("killed at the rename"); };
		let stopped = false;
		try {
			await adopt(room, chat.threadId, earlier[0]!.threadId);
		} catch {
			stopped = true;
		} finally {
			(fs as any).renameSync = rename;
		}
		fs.utimesSync(segmentDir, folderTime.atime, folderTime.mtime);
		assert(stopped, "the adoption stopped at its rename");
		assert(fs.readdirSync(segmentDir).every((name) => !/^\d+\.json$/.test(name)), `a stopped adoption left a record: ${fs.readdirSync(segmentDir).join(", ")}`);
		for (const conversation of earlier) {
			assert(await adopt(room, chat.threadId, conversation.threadId), `the adoption of ${conversation.threadId}`);
			fs.utimesSync(segmentDir, folderTime.atime, folderTime.mtime);
		}
		const parts = partsOf();
		assert(JSON.stringify(parts.map((part) => part?.adopted?.conversationId)) === JSON.stringify(earlier.map((conversation) => conversation.threadId)), `the parts ${JSON.stringify(parts.map((part) => part?.adopted))}`);
		parts.forEach((part, index) => assert(JSON.stringify(part!.items) === JSON.stringify(agents.getPersistentAgentThread(room, earlier[index]!.threadId)!.items), `part ${index + 1}'s items are not its conversation's`));
		const after = filesUnder(chat.roomDir);
		const changed = [...before].filter(([file, text]) => after.get(file) !== text).map(([file]) => file);
		assert(changed.length === 0, `adopting changed ${changed.join(", ")}`);
		assert(await close(room, chat.threadId), "the close after the adoptions");
		assert(closedSegmentFiles(chat.roomDir, chat.threadId).at(-1)!.seq === 4, "the close after three adoptions is not number four");
	});

	await row("A2 the earlier-messages route lists an adopted part only with the switch on; one forgotten afterwards reads as nothing, counted, and is not written", async () => {
		const earlierOf = async (before: number) => (await rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}/earlier?before=${before}`)).body;
		const on = await earlierOf(4);
		assert(on.segment?.seq === 3 && on.segment.items.length > 0, `with the switch on: ${JSON.stringify(on).slice(0, 300)}`);
		setOneChat(room, false);
		const off = await earlierOf(4);
		assert(off.segment === null && off.unreadable === 0, `with the switch off: ${JSON.stringify(off).slice(0, 300)}`);
		setOneChat(room, true);
		// Forget works on the room's open conversation; an adopted one is left as a Forget leaves its record.
		const third = earlier[2]!;
		const sessionBefore = fs.readFileSync(third.sessionFile(), "utf-8");
		agents.closePersistentAgentThreadForMemento(room, third.threadId, "mem_synthetic");
		const recordBefore = fs.readFileSync(path.join(third.roomDir, "runtime", "threads", `${third.threadId}.json`), "utf-8");
		const after = await earlierOf(4);
		assert(after.segment?.seq === 2 && after.unreadable === 1, `after the Forget: ${JSON.stringify(after).slice(0, 300)}`);
		assert(fs.readFileSync(third.sessionFile(), "utf-8") === sessionBefore && fs.readFileSync(path.join(third.roomDir, "runtime", "threads", `${third.threadId}.json`), "utf-8") === recordBefore, "the forgotten conversation was written");
	});

	// Remember reads only the live file, so a closed part, adopted or not, never reaches it.
	await row("A3 an adopted conversation's words are found once, Remembered or not; a marked entry in an adopted part is never found", () => {
		assert(found(room, words[0]!) === 1, `the Remembered part's words are found ${found(room, words[0]!)} times`);
		assert(found(room, words[1]!) === 1, `the never Remembered part's words are found ${found(room, words[1]!)} times`);
		assert(found(room, offWords) === 0, "the recall finds a marked entry of an adopted part");
	});

	// The held messages' closes, with the switch on.
	{
		const at = newRoom();
		const conversation = openConversation(at);
		conversation.say(3);
		const heldWords = marker("held");
		const held = await failAndHold(at, conversation, heldWords, true);
		conversation.say(1);
		assert(await close(at, conversation.threadId), "H1's close");
		cases.H1 = { room: at, chat: conversation, words: heldWords, held, before: holding(heldWords) };
	}
	{
		const at = newRoom();
		const conversation = openConversation(at);
		conversation.say(3);
		const heldWords = marker("held");
		const held = await failAndHold(at, conversation, heldWords, false);
		assert(await close(at, conversation.threadId), "H2's close");
		await settleReturnedPrompt(stepping(conversation.session()), false);
		cases.H2 = { room: at, chat: conversation, words: heldWords, held, before: holding(heldWords) };
	}
	{
		const at = newRoom();
		const conversation = openConversation(at);
		conversation.say(2);
		const heldWords = marker("held");
		const held = await failAndHold(at, conversation, heldWords, true);
		const manager = conversation.session();
		const kept = conversation.say(2, manager);
		manager.appendCompaction("what came before", kept[1]!.user, 1000);
		assert(await close(at, conversation.threadId), "H3's close");
		cases.H3 = { room: at, chat: conversation, words: heldWords, held, before: holding(heldWords) };
	}
	{
		const at = newRoom();
		const conversation = openConversation(at);
		conversation.say(3);
		const heldWords = marker("held");
		const held = await failAndHold(at, conversation, heldWords, true, false);
		conversation.say(1);
		assert(await close(at, conversation.threadId), "H5's close");
		cases.H5 = { room: at, chat: conversation, words: heldWords, held, before: holding(heldWords) };
	}
	{
		const at = newRoom();
		const conversation = openConversation(at);
		conversation.say(2);
		const heldWords = marker("held");
		const held = await failAndHold(at, conversation, heldWords, true, false);
		const manager = conversation.session();
		const kept = conversation.say(2, manager);
		manager.appendCompaction("what came before", kept[1]!.user, 1000);
		assert(await close(at, conversation.threadId), "H6's close");
		cases.H6 = { room: at, chat: conversation, words: heldWords, held, before: holding(heldWords) };
	}
	const writerRoom = newRoom();
	const own = openConversation(writerRoom);
	own.say(3);
	assert(await close(writerRoom, own.threadId), "H4's close");
	const older = openConversation(writerRoom);
	older.say(2);
	const into = openConversation(writerRoom);
	into.say(1);
	assert(await adopt(writerRoom, into.threadId, older.threadId), "H4's adoption");
	const gone = openConversation(writerRoom);
	gone.say(3);
	assert(await close(writerRoom, gone.threadId), "H4's second close");
	const switchedOn = openConversation(writerRoom);
	switchedOn.say(3);
	// A closed part a shared server never writes, found there as if planted.
	const planted = openConversation(writerRoom);
	const plantedCode = marker("planted");
	{
		const manager = planted.session();
		planted.sayWords(`the planted code is ${plantedCode}`, manager);
		const later = planted.say(2, manager);
		manager.appendCompaction("what came before", later[0]!.user, 1000);
	}
	assert(await close(writerRoom, planted.threadId), "SH2's close");
	assert(found(writerRoom, plantedCode) === 1, `on the desktop the search finds the planted part's words ${found(writerRoom, plantedCode)} times`);

	registerServerHooks({});
	// What the desktop's search kept of the room goes, so the row below reads only what the shared server keeps.
	invalidateRoomCorpus(writerRoom);

	// How many session files hold the words before the ending: the closed one and the new one, or the closed one alone.
	for (const [name, title, files] of [["H1", "handed back, then carried into the new file", 2], ["H2", "handed back after the close", 2], ["H3", "its step back cut away from the live file", 1], ["H5", "from before links were kept, handed back, then carried into the new file", 2], ["H6", "from before links were kept, its step back cut away from the live file", 1]] as const) {
		await row(`${name} a held message ${title}: its ending leaves no file under the home holding its words`, () => {
			const { room: at, chat: conversation, words: heldWords, held, before } = cases[name]!;
			assert(before.filter((file) => file.endsWith(".jsonl")).length === files, `before the ending, the words are in ${before.join(", ")}`);
			assert(JSON.stringify(endHeldCopies(at, conversation.threadId, [held])) === JSON.stringify([held]), "the held copy did not end");
			assert(readHeldMessages(at, conversation.threadId).length === 0, "the held copy is still there");
			const left = holding(heldWords);
			assert(left.length === 0, `the words are still in ${left.join(", ")} (before: ${before.join(", ")})`);
			// An answered message's words stay, in this conversation's own files.
			assert(holding("turn 001 answers").some((file) => file.includes(conversation.threadId)), "an answered message's words went too");
		});
	}

	await row("H4 the closed segments' writer opens a closed part's own file and nothing else", () => {
		const part = readClosedSegment(closedSegmentFiles(own.roomDir, own.threadId)[0]!)!;
		const file = path.join(own.roomDir, part.session.sessionFileRelPath);
		const leftover = `${file}.tmp-${process.pid}-left`;
		fs.writeFileSync(leftover, "a rewrite a kill cut short");
		const read = throughClosedSegmentWriter(writerRoom, own.threadId, part.session, (writer) => writer.getEntries().length);
		assert(read && read.value > 0, "the part's own file did not open");
		assert(!fs.existsSync(leftover), "the rewrite a kill left is still there");
		// A real file outside the room, named after the conversation, as the part's own is.
		const outsideRel = `../${path.basename(own.roomDir)}-other/${part.session.sessionFileRelPath}`;
		const outside = path.resolve(own.roomDir, outsideRel);
		fs.mkdirSync(path.dirname(outside), { recursive: true });
		fs.copyFileSync(file, outside);
		const outsideBefore = fs.readFileSync(outside, "utf-8");
		assert(throughClosedSegmentWriter(writerRoom, own.threadId, { ...part.session, sessionFileRelPath: outsideRel }, () => 1) === undefined, "a path outside the room opened");
		assert(fs.readFileSync(outside, "utf-8") === outsideBefore, "the file outside the room changed");
		fs.rmSync(path.dirname(path.dirname(path.dirname(outside))), { recursive: true, force: true });
		assert(throughClosedSegmentWriter(writerRoom, own.threadId, { ...part.session, sessionFileRelPath: part.session.sessionFileRelPath.replace(".jsonl", ".gone.jsonl") }, () => 1) === undefined, "a missing file opened");
		// On a shared server the adopted record reads as nothing; its session is still the earlier conversation's file.
		assert(readClosedSegment(closedSegmentFiles(into.roomDir, into.threadId)[0]!) === null, "an adopted part is read on a shared server");
		const olderSession = agents.getPersistentAgentThread(writerRoom, older.threadId)!.runtime as any;
		assert(throughClosedSegmentWriter(writerRoom, into.threadId, olderSession, () => 1) === undefined, "a file not named after the conversation opened");
		const answer = older.session().getBranch().find((entry: any) => entry.type === "message" && entry.message.role === "assistant")!;
		const blanked = throughRecordWriter(writerRoom, older.threadId, (writer) => writer.rewriteEntries((entry) => (entry.id === answer.id ? ({ ...entry, erased: true } as any) : undefined)));
		assert(blanked?.value === 1, "the adopted conversation's own writer wrote nothing");
		const goneSession = readClosedSegment(closedSegmentFiles(gone.roomDir, gone.threadId)[0]!)!.session;
		agents.closePersistentAgentThreadForMemento(writerRoom, gone.threadId, "mem_synthetic");
		assert(throughClosedSegmentWriter(writerRoom, gone.threadId, goneSession, () => 1) === undefined, "a forgotten conversation's part opened");
	});

	await row("SH on a shared server a room holding the switch on reads off and closes nothing", async () => {
		assert(!oneChatOn(writerRoom), "the switch reads on on a shared server");
		const before = filesUnder(switchedOn.roomDir);
		assert(await close(writerRoom, switchedOn.threadId) === null, "a close ran on a shared server");
		assert(JSON.stringify([...filesUnder(switchedOn.roomDir)]) === JSON.stringify([...before]), "a close wrote on a shared server");
	});

	// Its desktop neighbour is the search before the switch, which found the part's words.
	await row("SH3 on a shared server the room's search reads no closed part and keeps no copy of a transcript, record or part between searches", () => {
		assert(found(writerRoom, plantedCode) === 0, "SH3 the search found a closed part's words on a shared server");
		const kept = searchCopiesOf(writerRoom);
		assert(kept.length === 0, `SH3 the search kept an index of ${kept.join(", ")}`);
	});

	// Its desktop neighbour, a closed part refusing the delete, is segment-writer-smoke's row 18.
	await row("SH2 on a shared server a closed part's file found in a conversation counts for nothing: an empty conversation holding one deletes as today, the file untouched", () => {
		const [part] = closedSegmentFiles(planted.roomDir, planted.threadId);
		assert(part, "SH2 the planted part is not there");
		// Found in an empty conversation's folder: a conversation with messages is never deleted, so the part alone is what the delete meets.
		const empty = openConversation(writerRoom);
		const found = path.join(path.dirname(path.dirname(part.file)), empty.threadId, path.basename(part.file));
		fs.mkdirSync(path.dirname(found), { recursive: true });
		fs.copyFileSync(part.file, found);
		assert(closedSegmentFiles(empty.roomDir, empty.threadId).length === 1, "SH2 the part was not found in the empty conversation");
		const partBefore = fs.readFileSync(found, "utf-8");
		agents.deletePersistentAgentThread(writerRoom, empty.threadId);
		assert(!agents.getPersistentAgentThread(writerRoom, empty.threadId), "SH2 the conversation is still there");
		assert(fs.readFileSync(found, "utf-8") === partBefore, "SH2 the planted part changed");
	});
} finally {
	if (failures.length) console.error(rooms.output.join("").slice(-3000));
	await rooms.close();
}

if (failures.length) {
	console.log(`segments-hard-line-smoke: ${failures.length} failed: ${failures.join(", ")}`);
	process.exit(1);
}
console.log("segments-hard-line-smoke: ok");
process.exit(0);
