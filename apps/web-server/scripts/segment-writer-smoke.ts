// A one-chat room's segment close (room-segment-close.ts), against real
// session files the runtime writes and opens:
//
// - a close at a shortening writes the segment in the reader's contract, a
//   seeded session file that keeps every carried entry's id, the marks and
//   learned ids naming carried entries beside it, a start text of its own and
//   the record naming them; the model reads the same messages before and after;
// - a second close, for storage, changes nothing the model reads, its start
//   text included, and carries the marks and learned ids again;
// - where the room's cut keeps no summary, the seed has no summary entry and
//   the model is sent no empty summary;
// - a save that still holds closed items puts none back, reading the ids
//   written beside each part, and the part itself where they are missing or
//   out of step with it; 2,099 items with the
//   switch on are all kept and the close sets them aside, none lost, while
//   with the switch off today's cap stands;
// - a kill after each write leaves a duplicate, never a loss, and the next
//   start finishes the close under the same number;
// - parts that can't be listed for a moment are never taken for none: the
//   close waits, and no part is written over;
// - the switch off, and a forgotten conversation, close nothing;
// - an earlier conversation becomes a part read in place, once: its items come
//   from its own record, a second claim or a Forget hides it, and a chat that
//   has closed a part of its own adopts nothing;
// - a part's screen items lose the ones named, and the ids beside it with
//   them, an adopted part's never; a
//   kill at that rewrite's rename leaves the old record whole;
// - a held message sent again before a close is still settled after it: its
//   sender mark, `resent` field and all, is on the new file's path;
// - her last message edited after a close is edited as with no close: the
//   steps an earlier edit kept, the app-prompt mark and the old version
//   leaving the path; a note's part naming the kept tail resolves, in order,
//   on the new file's path;
// - 4,000 items, and 72 MiB, saved as a page saves everything it holds and
//   closed whenever a storage close is due, are shown once and in order by the
//   earlier-messages route of a real server and the live record;
// - a close whose cut takes her newest message leaves a chat that leaving
//   the room keeps, never discards as empty; a turn added between a kill and
//   the close's finish is kept;
// - the empty chat a Remember prepared, with the earlier chat read in place
//   above it, is still a fresh one: no turns, it follows the pick, the discard
//   takes it, and the next chat shows the earlier one; that chat takes the
//   earlier ones over from the thrown-away chat without reading their
//   session files again, unless one changed since; left while a turn is
//   saved, or is in its session file before any save, its delete, held until
//   then, is refused and the turn stays; a first message that failed and was
//   stepped back still has its words in the session file, so the leave and the
//   discard keep that chat; a message held for her refuses the leave, and the
//   chat and her words stay;
// - a kept tail starting with what an edit wrote before her message carries
//   it, so her next edit keeps the earlier edit's steps;
// - deleting a conversation with a closed part of its own, or a turn, is
//   refused, every file as it was, while one with neither is deleted;
// - another room's answer still waiting for the next message stays live
//   through a close, so Remove still takes it and its block.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assert, MODEL, openSegmentHome, rowRunner } from "./segment-rooms-setup.js";
import { SizeLimitRooms } from "./size-limit-setup.js";

const { row, failures } = rowRunner();
// A state home this process inherits, outside the scratch one, holding a profile with this smoke's model: nothing the
// rows do may read or write there (the kit drops it before any room module loads).
const inherited = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-segment-writer-inherited-"));
fs.mkdirSync(path.join(inherited, ".exxperts", "app"), { recursive: true });
fs.writeFileSync(path.join(inherited, ".exxperts", "app", "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Inherited", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" }));
process.env.EXXPERTS_STATE_HOME = inherited;
const listing = (dir: string): string => JSON.stringify(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
	const file = path.join(entry.parentPath, entry.name);
	return [path.relative(dir, file), fs.statSync(file).size, fs.statSync(file).mtimeMs];
}).sort());
const inheritedBefore = listing(inherited);
const rooms = new SizeLimitRooms({ settings: {} });
const kit = await openSegmentHome("segment-writer", rooms.home);
const { agents, newRoom, openConversation, close, filesUnder } = kit;
const { adoptConversationLocked, finishCutCloseLocked, onSegmentClosed, removeSegmentItemsLocked, storageCloseDue, ROOM_CUT_DETAILS } = await import("../src/room-segment-close.js");
const { closedItemIdsFileOf, closedSegmentFiles, readClosedSegment } = await import("../src/room-segments.js");
const { addMarks, readMarks } = await import("../src/room-segment-marks.js");
const { addLearnedEntries, addSkippedEntries, readLearnedEntries, readSkippedEntries } = await import("../src/room-learned-mark.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { holdMoved, markResending, readHeldMessages } = await import("../src/held-messages-store.js");
const { settleResending } = await import("../src/room-held-words.js");
const { keptBeforeNextMessage, markAppPrompt, markMessageAuthor, resentOnPath, stepBackForEdit } = await import("../src/edit-last-message.js");
const { answerMessage } = await import("./segment-rooms-setup.js");
const { formatNoteParts, parseNoteParts, partsOnPath } = await import("../src/note-provenance.js");
const { readSessionPathEntries } = await import("../src/session-path-reader.js");
const { consultJoinOf, readConsultHandoffQueue } = await import("../src/consult-handoff.js");
const { clearPersistentAgentThreadPendingHandoffs, joinConsultAnswer, removeJoinedConsult } = await import("../src/persistent-agent-threads.js");

const pathIds = (manager: { getBranch(): { id: string }[] }) => manager.getBranch().map((entry) => entry.id);
/** What the model reads: the session's messages, less an answer's usage, which is never sent (a seed's copy reads none: room-segment-close.ts withoutUsage). */
const contextOf = (manager: { buildSessionContext(): { messages: unknown[] } }) => JSON.stringify(manager.buildSessionContext().messages, (key, value) => (key === "usage" ? undefined : value));

try {
	await rooms.open();
	const roomA = newRoom();
	const chatA = openConversation(roomA);
	let firstSeed = "";
	await row("1 a close at a shortening: the segment, the seeded file keeping ids, carried marks and learned ids, a start text, the record", async () => {
		const turns = chatA.say(6);
		const before = chatA.sessionFile();
		addMarks(before, "learningOff", [turns[3]!.user]);
		addMarks(before, "forgotten", [turns[4]!.user]);
		addMarks(before, "learningOff", [turns[0]!.user]);
		addSkippedEntries(before, [turns[0]!.user, turns[4]!.user]);
		addLearnedEntries(before, [turns[0]!.user, turns[3]!.user, turns[4]!.user, turns[5]!.answer]);
		// The runtime's cut: the first three turns go into a summary, the rest are kept word for word.
		chatA.session().appendCompaction("What turns one to three covered.", turns[3]!.user, 1234);
		const later = chatA.say(1);
		const manager = chatA.session();
		const contextBefore = contextOf(manager);
		const pathBefore = pathIds(manager);
		const oldRuntime = agents.getPersistentAgentThread(roomA, chatA.threadId)!.runtime as { sessionFileRelPath: string; bootPromptSnapshotRelPath: string; sessionId: string };
		let told: unknown = null;
		const stop = onSegmentClosed(roomA, chatA.threadId, (closed) => { told = closed; });
		const closed = await close(roomA, chatA.threadId);
		assert(closed, "the close closed nothing");
		assert(closed.seq === 1, `seq ${closed.seq}`);
		assert(closed.sessionFileRelPath === `runtime/pi-sessions/${chatA.threadId}.s000002.jsonl`, closed.sessionFileRelPath);
		firstSeed = closed.sessionFileRelPath;
		// The segment, in the reader's contract.
		const files = closedSegmentFiles(chatA.roomDir, chatA.threadId);
		assert(files.length === 1, `${files.length} segment files`);
		const segment = readClosedSegment(files[0]!);
		assert(segment, "the reader can't read the segment");
		assert(segment.session.sessionFileRelPath === oldRuntime.sessionFileRelPath && segment.session.sessionId === oldRuntime.sessionId && segment.session.bootPromptSnapshotRelPath === oldRuntime.bootPromptSnapshotRelPath, "the segment does not name the closed session file and start text");
		assert(segment.session.stretchEndsAt === turns[2]!.answer, `the stretch ends at ${segment.session.stretchEndsAt}, not turn 3's answer`);
		// Screen items: her newest message and what follows stay live; the rest are the segment's.
		const segmentIds = segment.items.map((item) => (item as { id: string }).id);
		assert(JSON.stringify(segmentIds) === JSON.stringify(chatA.items.slice(0, 12).map((item) => item.id)), `segment items ${JSON.stringify(segmentIds)}`);
		const live = agents.getPersistentAgentThread(roomA, chatA.threadId)!;
		assert(JSON.stringify(live.items.map((item: any) => item.id)) === JSON.stringify(chatA.items.slice(12).map((item) => item.id)), `live items ${JSON.stringify(live.items.map((item: any) => item.id))}`);
		// The record names the seeded file and a start text of its own, whose hash it holds.
		assert(live.runtime.kind === "pi-session-jsonl" && live.runtime.sessionFileRelPath === closed.sessionFileRelPath && live.runtime.bootPromptSnapshotRelPath === closed.bootPromptSnapshotRelPath, "the record does not name the new files");
		const boot = fs.readFileSync(path.join(chatA.roomDir, closed.bootPromptSnapshotRelPath), "utf-8");
		assert(live.runtime.bootPromptSha256 === crypto.createHash("sha256").update(boot, "utf-8").digest("hex"), "the record's hash is not the start text's");
		assert(fs.existsSync(path.join(chatA.roomDir, oldRuntime.bootPromptSnapshotRelPath)), "the closed segment's start text was pruned");
		// The seeded file opens in the runtime with the same ids and the same messages for the model.
		const seeded = chatA.session();
		const seededPath = pathIds(seeded);
		const summaryId = manager.getBranch().find((entry) => entry.type === "compaction")!.id;
		const kept = pathBefore.slice(pathBefore.indexOf(turns[3]!.user)).filter((id) => id !== summaryId);
		assert(JSON.stringify(seededPath.slice(-kept.length)) === JSON.stringify(kept), "a carried entry lost its id");
		assert(contextOf(seeded) === contextBefore, "the model reads other messages after the close");
		assert(later[0] && seededPath.includes(later[0].answer), "the newest answer is not carried");
		// Marks and learned ids naming carried entries, and only those, are beside the new file.
		const seedFile = chatA.sessionFile();
		const marks = readMarks(seedFile);
		assert(JSON.stringify([...marks.learningOff]) === JSON.stringify([turns[3]!.user]), `learningOff ${JSON.stringify([...marks.learningOff])}`);
		assert(JSON.stringify([...marks.forgotten]) === JSON.stringify([turns[4]!.user]), `forgotten ${JSON.stringify([...marks.forgotten])}`);
		assert(JSON.stringify([...readLearnedEntries(seedFile)].sort()) === JSON.stringify([turns[3]!.user, turns[4]!.user, turns[5]!.answer].sort()), "learned ids not carried");
		assert(JSON.stringify([...readSkippedEntries(seedFile)]) === JSON.stringify([turns[4]!.user]), "skipped ids carried, as learned ones, only for carried entries");
		await new Promise((resolve) => setImmediate(resolve));
		assert(JSON.stringify(told) === JSON.stringify(closed), "the open host was not told");
		stop();
	});

	await row("2 a second close, for storage: nothing the model reads changes, marks and learned ids carried again", async () => {
		const turns = chatA.say(2);
		const manager = chatA.session();
		const contextBefore = contextOf(manager);
		const firstMarks = readMarks(chatA.sessionFile());
		const startTextOf = () => { const runtime = agents.getPersistentAgentThread(roomA, chatA.threadId)!.runtime as { bootPromptSnapshotRelPath: string; bootPromptSha256: string }; return `${runtime.bootPromptSnapshotRelPath} ${runtime.bootPromptSha256} ${fs.readFileSync(path.join(chatA.roomDir, runtime.bootPromptSnapshotRelPath), "utf-8")}`; };
		const startTextBefore = startTextOf();
		const closed = await close(roomA, chatA.threadId, "items");
		assert(closed && closed.seq === 2 && closed.sessionFileRelPath.endsWith(".s000003.jsonl"), JSON.stringify(closed));
		const segment = readClosedSegment(closedSegmentFiles(chatA.roomDir, chatA.threadId)[1]!)!;
		assert(segment.session.sessionFileRelPath === firstSeed, "the second segment does not name the first seed");
		assert(contextOf(chatA.session()) === contextBefore, "a storage close changed what the model reads");
		assert(startTextOf() === startTextBefore, "a storage close changed the start text");
		const marks = readMarks(chatA.sessionFile());
		assert(JSON.stringify([...marks.learningOff]) === JSON.stringify([...firstMarks.learningOff]) && JSON.stringify([...marks.forgotten]) === JSON.stringify([...firstMarks.forgotten]), "marks not carried by the second close");
		assert(readLearnedEntries(chatA.sessionFile()).size === 3, "learned ids not carried by the second close");
		assert(pathIds(chatA.session()).includes(turns[1]!.answer), "the newest answer is not carried");
	});

	await row("3 the room's cut with no summary: the seed has no summary entry and the model gets no empty summary", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const turns = chat.say(4);
		chat.session().appendCompaction("", turns[2]!.user, 500, ROOM_CUT_DETAILS);
		chat.say(1);
		const closed = await close(room, chat.threadId);
		assert(closed, "nothing closed");
		const seeded = chat.session();
		assert(!seeded.getBranch().some((entry) => entry.type === "compaction"), "the seed holds a summary entry");
		const messages = seeded.buildSessionContext().messages as { role: string; content: unknown }[];
		assert(messages.every((message) => message.role === "user" || message.role === "assistant"), `the model is sent ${JSON.stringify(messages.map((message) => message.role))}`);
		assert(messages.length === 6, `${messages.length} messages, not turns 3 to 5`);
	});

	await row("4 a page's save still holding closed items puts none back", () => {
		const before = agents.getPersistentAgentThread(roomA, chatA.threadId)!.items.length;
		const extra = { kind: "user", id: `${chatA.threadId}-late`, text: "late" };
		agents.writePersistentAgentThread(roomA, chatA.threadId, { state: "active", origin: "home", model: MODEL, items: [...chatA.items, extra] });
		const items = agents.getPersistentAgentThread(roomA, chatA.threadId)!.items as { id: string }[];
		assert(items.length === before + 1 && items.at(-1)!.id === extra.id, `${items.length} items after the save, ${before} before`);
		const closedIds = new Set(closedSegmentFiles(chatA.roomDir, chatA.threadId).flatMap((file) => readClosedSegment(file)!.items.map((item) => (item as { id: string }).id)));
		assert(!items.some((item) => closedIds.has(item.id)), "a closed item came back");
	});

	await row("4b a save after a start reads the ids beside each part; ids out of step with their part cost a read of the part", () => {
		const file = closedSegmentFiles(chatA.roomDir, chatA.threadId)[0]!;
		const idsFile = closedItemIdsFileOf(file.file);
		const written = fs.readFileSync(idsFile, "utf-8");
		const beside = JSON.parse(written) as { schemaVersion: number; size: number; ids: string[] };
		const partIds = readClosedSegment(file)!.items.map((item) => (item as { id: string }).id);
		assert(beside.size === fs.statSync(file.file).size && JSON.stringify(beside.ids) === JSON.stringify(partIds), `the ids beside the part are not its items': ${written}`);
		const saveWith = (ids: string[]) => {
			// As after a start: the part's time moves, so nothing read before counts.
			fs.utimesSync(file.file, new Date(), new Date(Date.now() + 1000));
			const items = agents.getPersistentAgentThread(roomA, chatA.threadId)!.items;
			agents.writePersistentAgentThread(roomA, chatA.threadId, { state: "active", origin: "home", model: MODEL, items: [...items, ...ids.map((id) => ({ kind: "user", id, text: id }))] });
			return new Set((agents.getPersistentAgentThread(roomA, chatA.threadId)!.items as { id: string }[]).map((item) => item.id));
		};
		try {
			// An id only the list beside the part names stands for an item the part holds: the save leaves it out.
			const named = `${chatA.threadId}-named-beside`;
			const free = `${chatA.threadId}-free`;
			fs.writeFileSync(idsFile, JSON.stringify({ ...beside, ids: [...beside.ids, named] }));
			const kept = saveWith([named, free]);
			assert(!kept.has(named) && kept.has(free), `in step, the save kept ${[...kept].filter((id) => id.endsWith("beside") || id.endsWith("free")).join(", ")}`);
			// Out of step with the part, the list counts for nothing and the part is read.
			const outOfStep = `${chatA.threadId}-out-of-step`;
			fs.writeFileSync(idsFile, JSON.stringify({ ...beside, size: beside.size + 1, ids: [...beside.ids, outOfStep] }));
			assert(saveWith([outOfStep]).has(outOfStep), "an out of step list left an item out");
			fs.rmSync(idsFile);
			const closedId = partIds[0]!;
			assert(!saveWith([closedId]).has(closedId), "with no list beside it, a closed item came back");
		} finally {
			fs.writeFileSync(idsFile, written);
		}
	});

	await row("5 2,099 items with the switch on are all kept and the close sets them aside; switch off, today's cap", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(2);
		const many = Array.from({ length: 2_099 }, (_, at) => ({ kind: at % 2 ? "assistant" : "user", id: `${chat.threadId}-m${at}`, text: `item ${at}` }));
		agents.writePersistentAgentThread(room, chat.threadId, { state: "active", origin: "home", model: MODEL, items: many });
		const held = agents.getPersistentAgentThread(room, chat.threadId)!.items;
		assert(held.length === 2_099, `${held.length} items kept`);
		assert(storageCloseDue(held) === "items", "no storage close due");
		const closed = await close(room, chat.threadId, "items");
		assert(closed, "nothing closed");
		const segmentItems = readClosedSegment(closedSegmentFiles(chat.roomDir, chat.threadId)[0]!)!.items as { id: string }[];
		const live = agents.getPersistentAgentThread(room, chat.threadId)!.items as { id: string }[];
		const all = [...segmentItems, ...live].map((item) => item.id);
		assert(JSON.stringify(all) === JSON.stringify(many.map((item) => item.id)), `${all.length} items across the close, not every one in order`);
		const off = newRoom(false);
		const offChat = openConversation(off);
		offChat.say(1);
		agents.writePersistentAgentThread(off, offChat.threadId, { state: "active", origin: "home", model: MODEL, items: many });
		const offItems = agents.getPersistentAgentThread(off, offChat.threadId)!.items;
		assert(offItems.length === 2_001, `switch off keeps ${offItems.length}, not today's 2,000 and the notice`);
	});

	await row("6 a kill after each write leaves a duplicate, never a loss, and the next start finishes", async () => {
		for (const stage of ["segment", "seed", "start text"] as const) {
			const room = newRoom();
			const chat = openConversation(room);
			const turns = chat.say(5);
			chat.session().appendCompaction("Turns one and two.", turns[2]!.user, 900);
			chat.say(1);
			const runtimeDir = path.join(chat.roomDir, "runtime");
			const recordFile = path.join(runtimeDir, "threads", `${chat.threadId}.json`);
			const recordBefore = fs.readFileSync(recordFile, "utf-8");
			const itemsBefore = chat.items.map((item) => item.id);
			const contextBefore = contextOf(chat.session());
			const closed = await close(room, chat.threadId);
			assert(closed, "nothing closed");
			// Undo what came after the stage the kill stopped at.
			fs.writeFileSync(recordFile, recordBefore);
			const seedFile = path.join(chat.roomDir, closed.sessionFileRelPath);
			if (stage === "segment") for (const file of [seedFile, `${seedFile}.marks.json`, `${seedFile}.learned.json`]) fs.rmSync(file, { force: true });
			if (stage !== "start text") fs.rmSync(path.join(chat.roomDir, closed.bootPromptSnapshotRelPath), { force: true });
			const finished = await withRoomSaveLock(room, () => finishCutCloseLocked(room, chat.threadId));
			assert(finished && finished.seq === 1 && finished.sessionFileRelPath === closed.sessionFileRelPath, `${stage}: finished as ${JSON.stringify(finished)}`);
			assert(closedSegmentFiles(chat.roomDir, chat.threadId).length === 1, `${stage}: more than one segment`);
			const segmentItems = readClosedSegment(closedSegmentFiles(chat.roomDir, chat.threadId)[0]!)!.items.map((item) => (item as { id: string }).id);
			const live = agents.getPersistentAgentThread(room, chat.threadId)!.items.map((item: any) => item.id);
			assert(JSON.stringify([...segmentItems, ...live]) === JSON.stringify(itemsBefore), `${stage}: items lost or doubled`);
			assert(contextOf(chat.session()) === contextBefore, `${stage}: the model reads other messages`);
			assert(await withRoomSaveLock(room, () => finishCutCloseLocked(room, chat.threadId)) === null, `${stage}: a finished close finishes again`);
		}
	});

	await row("6b a chat's folder of parts that can't be listed for a moment closes nothing: no part is written over", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(3);
		assert((await close(room, chat.threadId, "items"))?.seq === 1, "nothing closed");
		chat.say(3);
		const before = filesUnder(chat.roomDir);
		const read = fs.readdirSync;
		(fs as any).readdirSync = (folder: string, ...rest: unknown[]) => {
			if (path.basename(path.dirname(String(folder))) === "segments") throw Object.assign(new Error("too many open files"), { code: "EMFILE" });
			return (read as any)(folder, ...rest);
		};
		let refused = false;
		try {
			await close(room, chat.threadId, "items");
		} catch {
			refused = true;
		} finally {
			(fs as any).readdirSync = read;
		}
		assert(refused && JSON.stringify([...filesUnder(chat.roomDir)]) === JSON.stringify([...before]), "it wrote something, or didn't say");
		assert((await close(room, chat.threadId, "items"))?.seq === 2 && closedSegmentFiles(chat.roomDir, chat.threadId).length === 2, "the next close takes the next number");
	});

	await row("7 the switch off, and a forgotten conversation, close nothing and write nothing", async () => {
		const off = newRoom(false);
		const offChat = openConversation(off);
		offChat.say(3);
		const offBefore = filesUnder(offChat.roomDir);
		assert(await close(off, offChat.threadId) === null, "a switch-off room closed");
		assert(JSON.stringify([...filesUnder(offChat.roomDir)]) === JSON.stringify([...offBefore]), "a switch-off room gained or changed a file");
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(3);
		agents.closePersistentAgentThreadForMemento(room, chat.threadId, "mem_synthetic");
		const before = filesUnder(chat.roomDir);
		assert(await close(room, chat.threadId) === null, "a forgotten conversation closed");
		assert(JSON.stringify([...filesUnder(chat.roomDir)]) === JSON.stringify([...before]), "a forgotten conversation gained or changed a file");
	});

	await row("8 an earlier conversation is read in place as a part, once; a second claim or a Forget hides it", async () => {
		const room = newRoom();
		const earlier = openConversation(room);
		earlier.say(3);
		const chat = openConversation(room);
		chat.say(1);
		const adopt = (into: string, id: string) => withRoomSaveLock(room, () => adoptConversationLocked(room, into, id));
		assert(await adopt(chat.threadId, chat.threadId) === null, "a chat adopted itself");
		assert(await adopt(chat.threadId, "c_not-in-this-room") === null, "a chat adopted a conversation the room doesn't hold");
		const before = filesUnder(earlier.roomDir);
		const adopted = await adopt(chat.threadId, earlier.threadId);
		assert(adopted?.seq === 1, `the adoption: ${JSON.stringify(adopted)}`);
		const changed = [...filesUnder(earlier.roomDir).keys()].filter((file) => before.get(file) === undefined);
		assert(JSON.stringify(changed) === JSON.stringify([`runtime/segments/${chat.threadId}/000001.json`]), `the adoption wrote ${changed.join(", ")}`);
		const part = readClosedSegment(closedSegmentFiles(chat.roomDir, chat.threadId)[0]!)!;
		assert(part?.adopted?.conversationId === earlier.threadId, `the part: ${JSON.stringify(part)}`);
		assert(JSON.stringify(part.items.map((item: any) => item.id)) === JSON.stringify(earlier.items.map((item) => item.id)), "the part's items are not the earlier conversation's");
		assert(part.session.stretchEndsAt === pathIds(earlier.session()).at(-1), "the part's stretch does not end at its last entry");
		const other = openConversation(room);
		other.say(1);
		assert(await adopt(other.threadId, earlier.threadId) === null, "a conversation was adopted twice");
		const ownPart = openConversation(room);
		ownPart.say(3);
		const third = openConversation(room);
		third.say(1);
		assert(await close(room, ownPart.threadId), "the chat's own close");
		assert(await adopt(ownPart.threadId, third.threadId) === null, "a chat with a closed part of its own adopted");
		// A second record claiming the same conversation hides both.
		const claim = path.join(other.roomDir, "runtime", "segments", other.threadId, "000001.json");
		fs.mkdirSync(path.dirname(claim), { recursive: true });
		fs.writeFileSync(claim, fs.readFileSync(closedSegmentFiles(chat.roomDir, chat.threadId)[0]!.file, "utf-8").replace(`"conversationId": "${chat.threadId}"`, `"conversationId": "${other.threadId}"`));
		assert(readClosedSegment(closedSegmentFiles(chat.roomDir, chat.threadId)[0]!) === null, "a part claimed twice is read");
		fs.rmSync(path.dirname(claim), { recursive: true });
		assert(readClosedSegment(closedSegmentFiles(chat.roomDir, chat.threadId)[0]!)?.adopted, "the part is not read again after the second claim goes");
		agents.closePersistentAgentThreadForMemento(room, earlier.threadId, "mem_synthetic");
		assert(readClosedSegment(closedSegmentFiles(chat.roomDir, chat.threadId)[0]!) === null, "a forgotten conversation is read as a part");
		const late = openConversation(room);
		late.say(1);
		const gone = openConversation(room);
		gone.say(1);
		agents.closePersistentAgentThreadForMemento(room, gone.threadId, "mem_synthetic");
		assert(await adopt(late.threadId, gone.threadId) === null, "a forgotten conversation was adopted");
	});

	await row("9 a part's screen items lose the ones named; an adopted part's are refused", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(4);
		chat.say(1);
		assert(await close(room, chat.threadId), "the close");
		const file = closedSegmentFiles(chat.roomDir, chat.threadId)[0]!;
		const items = readClosedSegment(file)!.items.map((item: any) => item.id as string);
		assert(items.length >= 2, `the part holds ${items.length} items`);
		await withRoomSaveLock(room, () => removeSegmentItemsLocked(room, chat.threadId, 1, new Set([items[0]!])));
		const after = readClosedSegment(file)!.items.map((item: any) => item.id);
		assert(JSON.stringify(after) === JSON.stringify(items.slice(1)), `after the removal: ${after.join(", ")}`);
		const beside = JSON.parse(fs.readFileSync(closedItemIdsFileOf(file.file), "utf-8"));
		assert(JSON.stringify(beside.ids) === JSON.stringify(after) && beside.size === fs.statSync(file.file).size, `the ids beside the part after the removal: ${JSON.stringify(beside)}`);
		const unchanged = fs.readFileSync(file.file, "utf-8");
		await withRoomSaveLock(room, () => removeSegmentItemsLocked(room, chat.threadId, 7, new Set([items[1]!])));
		assert(fs.readFileSync(file.file, "utf-8") === unchanged, "a number with no part changed a part");
		const earlier = openConversation(room);
		earlier.say(2);
		const into = openConversation(room);
		into.say(1);
		assert(await withRoomSaveLock(room, () => adoptConversationLocked(room, into.threadId, earlier.threadId)), "the adoption");
		const adoptedFile = closedSegmentFiles(into.roomDir, into.threadId)[0]!;
		const adoptedBefore = fs.readFileSync(adoptedFile.file, "utf-8");
		let refused = false;
		try {
			await withRoomSaveLock(room, () => removeSegmentItemsLocked(room, into.threadId, 1, new Set([earlier.items[0]!.id])));
		} catch {
			refused = true;
		}
		assert(refused && fs.readFileSync(adoptedFile.file, "utf-8") === adoptedBefore, "an adopted part's items were removed");
	});

	await row("9b a kill at the rename of a part's screen items leaves the old record whole, and the next removal finishes", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(4);
		chat.say(1);
		assert(await close(room, chat.threadId), "the close");
		const file = closedSegmentFiles(chat.roomDir, chat.threadId)[0]!;
		const before = fs.readFileSync(file.file, "utf-8");
		const items = readClosedSegment(file)!.items.map((item: any) => item.id as string);
		const rename = fs.renameSync;
		(fs as any).renameSync = () => { throw new Error("killed at the rename"); };
		let stopped = false;
		try {
			await withRoomSaveLock(room, () => removeSegmentItemsLocked(room, chat.threadId, 1, new Set([items[0]!])));
		} catch {
			stopped = true;
		} finally {
			(fs as any).renameSync = rename;
		}
		assert(stopped, "the removal stopped at its rename");
		assert(fs.readFileSync(file.file, "utf-8") === before, "the old record is not whole");
		// A real kill leaves the whole new record beside it, under a temporary name no reader takes for a part.
		const leftover = `${file.file}.tmp-1-1`;
		fs.writeFileSync(leftover, `${JSON.stringify({ ...JSON.parse(before), items: JSON.parse(before).items.slice(1) }, null, 2)}\n`);
		const parts = closedSegmentFiles(chat.roomDir, chat.threadId);
		assert(parts.length === 1 && JSON.stringify(readClosedSegment(parts[0]!)!.items.map((item: any) => item.id)) === JSON.stringify(items), "the leftover is read as a part");
		await withRoomSaveLock(room, () => removeSegmentItemsLocked(room, chat.threadId, 1, new Set([items[0]!])));
		const after = readClosedSegment(file)!.items.map((item: any) => item.id);
		assert(JSON.stringify(after) === JSON.stringify(items.slice(1)), `the next removal finishes, got ${after.join(", ")}`);
		fs.rmSync(leftover);
	});

	await row("10 a held message sent again before a close is settled after it: its sender mark is on the new file's path", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(2);
		const author = { person: "synthetic-person", space: "synthetic-space" };
		assert(holdMoved(room, chat.threadId, [{ id: "h_again", text: "the words sent again", author, memoryOff: false }]).length === 0, "the hold");
		assert(markResending(room, chat.threadId, "h_again"), "the resend's mark");
		const manager = chat.session();
		const message = { role: "user", content: "the words sent again", timestamp: Date.now() };
		manager.appendMessage(message as any);
		assert(markMessageAuthor({ sessionManager: manager } as any, (manager.getLeafEntry() as any).message, author, "h_again"), "the sender mark");
		chat.say(1, manager);
		assert(await close(room, chat.threadId), "the close");
		const landed = resentOnPath(chat.session());
		assert(landed.has("h_again"), `the new file's path names ${[...landed].join(", ") || "no resend"}`);
		assert(settleResending(room, chat.threadId, { landed, underWay: () => false }), "nothing settled");
		assert(readHeldMessages(room, chat.threadId).length === 0, "the message sent again is still held");
	});

	/** The session as an edit moves it: to a person's message's parent, as the runtime's navigateTree does. */
	const stepping = (manager: ReturnType<ReturnType<typeof openConversation>["session"]>) => ({
		sessionManager: manager as any,
		navigateTree: async (id: string) => {
			const entry = manager.getEntry(id);
			if (entry?.parentId) manager.branch(entry.parentId);
			else manager.resetLeaf();
			return { cancelled: false };
		},
	});
	/** Her message with a step that wrote a file, edited; the edit sent; a scheduled prompt after it; her message edited again. Closes where `closes` says; `cutAtEdit` shortens once the edit is answered, its kept tail starting at what the edit wrote before her message, and closes. */
	const editFlow = async (closes: boolean, cutAtEdit = false) => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(1);
		const closeHere = async () => {
			if (closes) assert(await close(room, chat.threadId, "items"), "a close");
		};
		let manager = chat.session();
		manager.appendMessage({ role: "user", content: "draft one", timestamp: Date.now() } as any);
		manager.appendMessage({ ...answerMessage(""), content: [{ type: "toolCall", id: "call_1", name: "write", arguments: { path: "notes.txt", content: "x" } }], stopReason: "toolUse" } as any);
		manager.appendMessage({ role: "toolResult", toolCallId: "call_1", toolName: "write", content: [{ type: "text", text: "written" }], isError: false, timestamp: Date.now() } as any);
		manager.appendMessage(answerMessage("I wrote notes.txt") as any);
		const first = await stepBackForEdit(stepping(manager), "draft one");
		await closeHere();
		manager = chat.session();
		const keptAcross = keptBeforeNextMessage({ sessionManager: manager as any });
		const edited = manager.appendMessage({ role: "user", content: "draft two", timestamp: Date.now() } as any);
		manager.appendMessage(answerMessage("fine") as any);
		if (cutAtEdit) {
			manager.appendCompaction("what came before the edit", manager.getEntry(edited)!.parentId!, 700);
			assert(await close(room, chat.threadId), "the close at the edit");
			manager = chat.session();
		}
		markAppPrompt({ sessionManager: manager as any });
		manager.appendMessage({ role: "user", content: "the scheduled prompt", timestamp: Date.now() } as any);
		manager.appendMessage(answerMessage("the scheduled answer") as any);
		await closeHere();
		manager = chat.session();
		const second = await stepBackForEdit(stepping(manager), "draft two");
		const onPath = manager.getBranch().filter((entry: any) => entry.type === "message").map((entry: any) => JSON.stringify(entry.message.content));
		// The stepped-back entry's id is new in each flow; what the edit ran and kept is what the rows compare.
		const steps = (result: Awaited<ReturnType<typeof stepBackForEdit>>) => (result.ok ? { ok: true, ran: result.ran, kept: result.kept } : result);
		return { first: steps(first), keptAcross, second: steps(second), editedOnPath: manager.getBranch().some((entry: any) => entry.id === edited), onPath, closed: closedSegmentFiles(chat.roomDir, chat.threadId).length };
	};

	await row("13 her last message edited after a close is edited as with no close: kept steps, the app-prompt mark, the old version off the path", async () => {
		const plain = await editFlow(false);
		const closed = await editFlow(true);
		assert(plain.first.ok && plain.second.ok && JSON.stringify(plain.keptAcross) === '["wrote notes.txt"]' && !plain.editedOnPath, `the flow with no close: ${JSON.stringify(plain)}`);
		assert(closed.closed === 2, `${closed.closed} closes`);
		for (const key of ["first", "keptAcross", "second", "editedOnPath", "onPath"] as const) assert(JSON.stringify(closed[key]) === JSON.stringify(plain[key]), `${key}: ${JSON.stringify(closed[key])} across closes, ${JSON.stringify(plain[key])} with none`);
	});

	await row("17 a cut whose kept tail starts with what an edit wrote before her message carries it: her next edit keeps the earlier edit's steps as with no cut", async () => {
		const plain = await editFlow(false);
		const cut = await editFlow(false, true);
		assert(cut.closed === 1, `${cut.closed} closes`);
		assert(JSON.stringify(cut.second) === JSON.stringify(plain.second), `the second edit: ${JSON.stringify(cut.second)} after the cut, ${JSON.stringify(plain.second)} with none`);
	});

	await row("14 a note's part naming the kept tail resolves, in order, on the new file's path", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const manager = chat.session();
		const turns = chat.say(4, manager);
		manager.appendCompaction("what came before", turns[2]!.user, 1000);
		assert(await close(room, chat.threadId), "the close");
		const part = { first: turns[2]!.user, last: turns[3]!.answer };
		const path = chat.session().getBranch().map((entry: { id: string }) => entry.id);
		assert(path.indexOf(part.first) >= 0 && path.indexOf(part.first) < path.indexOf(part.last), `the part ${part.first}..${part.last} on the new path ${path.join(", ")}`);
		// The note's parts as a note carries them, read back and checked as Remember's save and a review read them.
		const noteParts = parseNoteParts(formatNoteParts([{ conversationId: chat.threadId, ...part }]));
		const read = readSessionPathEntries(chat.session()).map((entry: { entryId: string }) => entry.entryId);
		assert(noteParts.length === 1 && partsOnPath(noteParts, read), `the note's part ${formatNoteParts(noteParts)} on the path the reader reads ${read.join(", ")}`);
		const segment = readClosedSegment(closedSegmentFiles(chat.roomDir, chat.threadId)[0]!)!;
		const closedPath = agents.openPersistentAgentPiSessionManager(room, segment.session, kit.cwd).getBranch().map((entry: { id: string }) => entry.id);
		assert(closedPath.indexOf(turns[1]!.answer) >= 0 && closedPath.indexOf(turns[1]!.answer) <= closedPath.indexOf(segment.session.stretchEndsAt), "an earlier part does not resolve in the closed file up to its stretch's end");
	});

	/** Items made as `make` makes them, `chunk` at a time, each time saved with everything before them, as a page saves what it holds, and closed whenever a storage close is due. */
	const grow = async (room: string, chat: ReturnType<typeof openConversation>, total: number, chunk: number, make: (at: number) => { kind: string; id: string; text: string }) => {
		const held: { kind: string; id: string; text: string }[] = [];
		let closes = 0;
		for (let at = 0; at < total; at += 1) {
			held.push(make(at));
			if (held.length % chunk && at < total - 1) continue;
			agents.writePersistentAgentThread(room, chat.threadId, { state: "active", origin: "home", model: MODEL, items: held });
			const due = storageCloseDue(agents.getPersistentAgentThread(room, chat.threadId)!.items);
			if (due) {
				assert(await close(room, chat.threadId, due), `the ${due} close after ${held.length} items`);
				closes += 1;
			}
		}
		return { held, closes };
	};
	/** Every item the room shows: each earlier part by the route, oldest first, then the live record. */
	const shown = async (room: string, threadId: string): Promise<string[]> => {
		const parts: string[][] = [];
		let before = "";
		for (let asked = 0; asked < 100; asked += 1) {
			const answer = await rooms.json(`/api/persistent-agents/${room}/threads/${threadId}/earlier${before}`);
			assert(answer.status === 200 && answer.body.unreadable === 0, `the route: ${answer.status} ${JSON.stringify(answer.body).slice(0, 200)}`);
			if (!answer.body.segment) break;
			parts.unshift(answer.body.segment.items.map((item: { id: string }) => item.id));
			before = `?before=${answer.body.segment.seq}`;
			if (!answer.body.more) break;
		}
		return [...parts.flat(), ...(agents.getPersistentAgentThread(room, threadId)!.items as { id: string }[]).map((item) => item.id)];
	};

	await row("11 4,000 items closed at 1,500 are shown once, in order", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(1);
		const { held, closes } = await grow(room, chat, 4_000, 250, (at) => ({ kind: at % 2 ? "assistant" : "user", id: `${chat.threadId}-n${at}`, text: `item ${at}` }));
		assert(closes >= 2, `${closes} closes`);
		const ids = await shown(room, chat.threadId);
		assert(JSON.stringify(ids) === JSON.stringify(held.map((item) => item.id)), `${ids.length} items shown, ${new Set(ids).size} of them different, of ${held.length}`);
	});

	await row("12 72 MiB closed at 30 MiB is shown once, in order", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		chat.say(1);
		const text = "a long answer ".repeat(Math.ceil((512 * 1024) / 14));
		const { held, closes } = await grow(room, chat, 144, 6, (at) => ({ kind: at % 2 ? "assistant" : "user", id: `${chat.threadId}-b${at}`, text }));
		assert(closes >= 2, `${closes} closes`);
		const ids = await shown(room, chat.threadId);
		assert(JSON.stringify(ids) === JSON.stringify(held.map((item) => item.id)), `${ids.length} items shown, ${new Set(ids).size} of them different, of ${held.length}`);
		// A page held open across those closes saves through the route what it keeps once told of each close: the live
		// part's items. Everything it has shown, sent in one save, is past the route's limit.
		const save = (items: unknown[]) => rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}`, "PUT", { state: "active", origin: "launcher", model: MODEL, items });
		const kept = agents.getPersistentAgentThread(room, chat.threadId)!.items;
		const saved = await save(kept);
		assert(saved.status === 200, `the page's save after the closes answered ${saved.status}`);
		assert(JSON.stringify(await shown(room, chat.threadId)) === JSON.stringify(held.map((item) => item.id)), "the page's save changed what is shown");
		// The server may close the connection as it refuses a body past its limit, before the page has sent it all.
		const whole = await save(held).then((answer) => answer.status, () => "closed");
		assert(whole === 413 || whole === "closed", `a save of all ${held.length} items answered ${whole}`);
		assert(JSON.stringify(agents.getPersistentAgentThread(room, chat.threadId)!.items) === JSON.stringify(kept), "the refused save changed the conversation");
	});

	await row("15a close whose cut takes her newest message leaves a chat that leaving keeps: the room reads it as having turns, and the empty-conversation discard refuses it", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const turns = chat.say(3);
		// A conversation a Remember prepared, the one kind leaving discards when it reads as empty.
		agents.writePersistentAgentThread(room, chat.threadId, { state: "active", origin: "checkpoint", model: MODEL, items: chat.items });
		agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: chat.threadId });
		chat.session().appendCompaction("Turns one to three asked.", turns[2]!.answer, 900);
		assert(await close(room, chat.threadId), "the close sets nothing aside");
		const status = await rooms.json(`/api/persistent-agents/${room}/status`);
		assert(status.status === 200 && status.body.activeThread?.hasUserVisibleTurns === true, `the room reads the chat as having no turns: ${JSON.stringify(status.body.activeThread ?? null).slice(0, 200)}`);
		const seed = chat.sessionFile();
		const discard = await rooms.json(`/api/persistent-agents/${room}/runtime/discard-empty-prepared-boundary`, "POST", { threadId: chat.threadId });
		assert(discard.status === 409, `the discard answered ${discard.status}`);
		assert(agents.getPersistentAgentThread(room, chat.threadId) && fs.existsSync(seed), "the chat's record or its session file is gone");
		// Its allowed neighbour: the same conversation before any close, with no turn, is discarded.
		const empty = openConversation(room);
		agents.writePersistentAgentThread(room, empty.threadId, { state: "active", origin: "checkpoint", model: MODEL, items: [] });
		agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: empty.threadId });
		const discarded = await rooms.json(`/api/persistent-agents/${room}/runtime/discard-empty-prepared-boundary`, "POST", { threadId: empty.threadId });
		assert(discarded.status === 200 && !agents.getPersistentAgentThread(room, empty.threadId), `an empty conversation was not discarded: ${discarded.status}`);
	});

	await row("15b the empty chat a Remember prepared, with the earlier chat above it, is still a fresh one: no turns, it follows the pick, and the discard takes it; the next chat shows the earlier one", async () => {
		const room = newRoom();
		const earlier = openConversation(room);
		earlier.say(2);
		const empty = openConversation(room);
		agents.writePersistentAgentThread(room, empty.threadId, { state: "active", origin: "checkpoint", model: MODEL, items: [] });
		agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: empty.threadId });
		const shownAbove = async (threadId: string) => ((await rooms.json(`/api/persistent-agents/${room}/threads/${threadId}/earlier`)).body?.segment?.items ?? []).map((item: any) => item.id).filter((id: string) => !id.startsWith("day_"));
		const earlierIds = JSON.stringify(earlier.items.map((item) => item.id));
		assert(JSON.stringify(await shownAbove(empty.threadId)) === earlierIds, "the earlier chat is not above the empty one");
		const active = (await rooms.json(`/api/persistent-agents/${room}/status`)).body.activeThread;
		assert(active?.hasUserVisibleTurns === false && active.preparedByBoundary === "checkpoint" && active.followsConversationPick === true, `the empty chat reads as one with turns: ${JSON.stringify(active ?? null).slice(0, 300)}`);
		const earlierFiles = () => [...filesUnder(earlier.roomDir)].filter(([file]) => file.includes(earlier.threadId));
		const before = earlierFiles();
		const discarded = await rooms.json(`/api/persistent-agents/${room}/runtime/discard-empty-prepared-boundary`, "POST", { threadId: empty.threadId });
		assert(discarded.status === 200 && !agents.getPersistentAgentThread(room, empty.threadId), `the empty chat was not discarded: ${discarded.status}`);
		assert(before.length >= 2 && JSON.stringify(earlierFiles()) === JSON.stringify(before), "a file of the earlier chat changed");
		const next = openConversation(room);
		agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: next.threadId });
		assert(JSON.stringify(await shownAbove(next.threadId)) === earlierIds, "the earlier chat is not above the next one");
	});

	await row("15c the next chat takes the earlier chats over from a thrown-away one without reading their session files again, and nothing of it stays; a session file changed since is read again", async () => {
		const room = newRoom();
		const earlier = openConversation(room);
		earlier.say(2);
		const shownAbove = async (threadId: string) => ((await rooms.json(`/api/persistent-agents/${room}/threads/${threadId}/earlier`)).body?.segment?.items ?? []).map((item: any) => item.id).filter((id: string) => !id.startsWith("day_"));
		const openNew = () => {
			const chat = openConversation(room);
			agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: chat.threadId });
			return chat;
		};
		const first = openNew();
		assert(JSON.stringify(await shownAbove(first.threadId)) === JSON.stringify(earlier.items.map((item) => item.id)), "the earlier chat is not above the first one");
		const thrownAway = await rooms.json(`/api/persistent-agents/${room}/threads/${first.threadId}`, "DELETE");
		assert(thrownAway.status === 200, `the empty chat was not thrown away: ${thrownAway.status}`);
		// The earlier chat's session file, unreadable but as old as it was: only a read of it would fail.
		const file = earlier.sessionFile();
		const kept = { text: fs.readFileSync(file), stat: fs.statSync(file) };
		fs.writeFileSync(file, "not a conversation\n");
		fs.utimesSync(file, kept.stat.atime, kept.stat.mtime);
		const second = openNew();
		const above = await shownAbove(second.threadId);
		fs.writeFileSync(file, kept.text);
		fs.utimesSync(file, kept.stat.atime, kept.stat.mtime);
		assert(JSON.stringify(above) === JSON.stringify(earlier.items.map((item) => item.id)), `the next chat read the earlier session file again: ${JSON.stringify(above)}`);
		assert(!fs.existsSync(path.join(earlier.roomDir, "runtime", "segments", first.threadId)), "the thrown-away chat's folder stays");
		// Its neighbour: the earlier chat went on after it was taken in, so the next chat reads where it ends now.
		assert((await rooms.json(`/api/persistent-agents/${room}/threads/${second.threadId}`, "DELETE")).status === 200, "the second empty chat was not thrown away");
		earlier.say(1);
		const third = openNew();
		assert(JSON.stringify(await shownAbove(third.threadId)) === JSON.stringify(earlier.items.map((item) => item.id)), "the earlier chat's newest turn is not above the next chat");
		const part = readClosedSegment(closedSegmentFiles(third.roomDir, third.threadId)[0]!);
		assert(part?.session.stretchEndsAt === pathIds(earlier.session()).at(-1), `the part ends where the earlier chat ended before: ${JSON.stringify(part?.session)}`);
	});

	// Its neighbour, the same chat left while still empty, is thrown away in 15c.
	await row("15d a chat with the earlier chat above it, left while a turn is saved: the leave's delete, held until the save is in, is refused, and the turn's record and session file stay", async () => {
		const room = newRoom();
		const earlier = openConversation(room);
		earlier.say(2);
		const chat = openConversation(room);
		agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: chat.threadId });
		await rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}/earlier`);
		assert(closedSegmentFiles(chat.roomDir, chat.threadId).length === 1, "the earlier chat was not taken in above this one");
		// What the page reads before it leaves: nothing in the chat, so the leave deletes it.
		const looked = (await rooms.json(`/api/persistent-agents/${room}/status`)).body.activeThread;
		assert(looked?.threadId === chat.threadId && looked.hasUserVisibleTurns === false, `the chat does not read as empty: ${JSON.stringify(looked ?? null).slice(0, 300)}`);
		const leave = await rooms.held(`/api/persistent-agents/${room}/threads/${chat.threadId}`, "DELETE");
		// Meanwhile a turn lands, written to the session file and saved as a page saves it.
		const manager = chat.session();
		manager.appendModelChange(MODEL.provider, MODEL.model);
		manager.appendMessage({ role: "user", content: "a turn saved while the room is left", timestamp: Date.now() } as any);
		manager.appendMessage(answerMessage("its answer") as any);
		const items = [{ kind: "user", id: `${chat.threadId}-u1`, text: "a turn saved while the room is left" }, { kind: "assistant", id: `${chat.threadId}-a1`, text: "its answer" }];
		const saved = await rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}`, "PUT", { state: "active", origin: "home", model: MODEL, items });
		assert(saved.status === 200, `the turn was not saved: ${saved.status}`);
		const ownFiles = () => [...filesUnder(chat.roomDir)].filter(([file]) => file.includes(chat.threadId));
		const before = ownFiles();
		assert(before.some(([file]) => file.startsWith("runtime/threads/")) && before.some(([file]) => file.endsWith(".jsonl")), `the turn's record or session file is missing: ${before.map(([file]) => file).join(", ")}`);
		const left = await leave.release();
		assert(left.status === 409, `the leave's delete answered ${left.status}`);
		assert(JSON.stringify(ownFiles()) === JSON.stringify(before), `a file of the chat changed: ${ownFiles().map(([file]) => file).join(", ")}`);
		assert(JSON.stringify(agents.getPersistentAgentThread(room, chat.threadId)?.items.map((item: any) => item.id)) === JSON.stringify(items.map((item) => item.id)), "the turn is not in the chat");
	});

	await row("15e the same leave arriving after the turn is in the session file but before a page saved it: the delete is refused, the session file stays, and the save that follows keeps the turn", async () => {
		const room = newRoom();
		const earlier = openConversation(room);
		earlier.say(2);
		const chat = openConversation(room);
		agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: chat.threadId });
		await rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}/earlier`);
		assert(closedSegmentFiles(chat.roomDir, chat.threadId).length === 1, "the earlier chat was not taken in above this one");
		const looked = (await rooms.json(`/api/persistent-agents/${room}/status`)).body.activeThread;
		assert(looked?.threadId === chat.threadId && looked.hasUserVisibleTurns === false, `the chat does not read as empty: ${JSON.stringify(looked ?? null).slice(0, 300)}`);
		const leave = await rooms.held(`/api/persistent-agents/${room}/threads/${chat.threadId}`, "DELETE");
		const manager = chat.session();
		manager.appendModelChange(MODEL.provider, MODEL.model);
		manager.appendMessage({ role: "user", content: "a turn not saved yet", timestamp: Date.now() } as any);
		manager.appendMessage(answerMessage("its answer") as any);
		const sessionFile = chat.sessionFile();
		const turnText = fs.readFileSync(sessionFile, "utf-8");
		const left = await leave.release();
		assert(left.status === 409, `the leave's delete answered ${left.status}`);
		assert(fs.existsSync(sessionFile) && fs.readFileSync(sessionFile, "utf-8") === turnText, "the session file holding the turn changed or went");
		const items = [{ kind: "user", id: `${chat.threadId}-u1`, text: "a turn not saved yet" }, { kind: "assistant", id: `${chat.threadId}-a1`, text: "its answer" }];
		const saved = await rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}`, "PUT", { state: "active", origin: "home", model: MODEL, items });
		assert(saved.status === 200 && JSON.stringify(agents.getPersistentAgentThread(room, chat.threadId)?.items.map((item: any) => item.id)) === JSON.stringify(items.map((item) => item.id)), `the save after the refused leave did not keep the turn: ${saved.status}`);
		assert(chat.sessionFile() === sessionFile && fs.readFileSync(sessionFile, "utf-8") === turnText, "the record no longer names the session file holding the turn");
	});

	await row("15f the discard of the empty chat a Remember prepared, the earlier chat above it, arriving after a turn is in its session file but before a page saved it: refused, and the chat and its session file stay", async () => {
		const room = newRoom();
		const earlier = openConversation(room);
		earlier.say(2);
		const chat = openConversation(room);
		agents.writePersistentAgentThread(room, chat.threadId, { state: "active", origin: "checkpoint", model: MODEL, items: [] });
		agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: chat.threadId });
		await rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}/earlier`);
		assert(closedSegmentFiles(chat.roomDir, chat.threadId).length === 1, "the earlier chat was not taken in above this one");
		const looked = (await rooms.json(`/api/persistent-agents/${room}/status`)).body.activeThread;
		assert(looked?.threadId === chat.threadId && looked.hasUserVisibleTurns === false && looked.preparedByBoundary === "checkpoint", `the chat does not read as an empty prepared one: ${JSON.stringify(looked ?? null).slice(0, 300)}`);
		const discard = await rooms.held(`/api/persistent-agents/${room}/runtime/discard-empty-prepared-boundary`, "POST", { threadId: chat.threadId });
		const manager = chat.session();
		manager.appendModelChange(MODEL.provider, MODEL.model);
		manager.appendMessage({ role: "user", content: "a turn not saved yet", timestamp: Date.now() } as any);
		manager.appendMessage(answerMessage("its answer") as any);
		const sessionFile = chat.sessionFile();
		const turnText = fs.readFileSync(sessionFile, "utf-8");
		const discarded = await discard.release();
		assert(discarded.status === 409, `the discard answered ${discarded.status}`);
		assert(agents.getPersistentAgentThread(room, chat.threadId) && fs.existsSync(sessionFile) && fs.readFileSync(sessionFile, "utf-8") === turnText, "the chat's record or the session file holding the turn changed or went");
	});

	await row("15g a chat whose first message failed and was stepped back keeps that message's words in its session file: its leave is refused as keeping messages, and so is the discard of one a Remember prepared, and both stay; one with a turn after the step back is refused", async () => {
		const room = newRoom();
		/** The session file as a first message that failed leaves it once stepped back (failed-prompt-step-back.ts): the message and its attempt off the conversation's path. */
		const steppedBack = (chat: ReturnType<typeof openConversation>) => {
			const manager = chat.session();
			const start = manager.appendModelChange(MODEL.provider, MODEL.model);
			manager.appendMessage({ role: "user", content: "plan the launch", timestamp: Date.now() } as any);
			const failed = manager.appendMessage({ ...answerMessage(""), content: [], stopReason: "error", errorMessage: "No API key found." } as any);
			manager.branch(start);
			manager.appendCustomEntry("failed-prompt-returned", { text: "plan the launch", failure: "signed-out", from: failed });
			return manager;
		};
		const left = openConversation(room);
		steppedBack(left);
		agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: left.threadId });
		const looked = (await rooms.json(`/api/persistent-agents/${room}/status`)).body.activeThread;
		assert(looked?.threadId === left.threadId && looked.hasUserVisibleTurns === false, `the chat does not read as empty: ${JSON.stringify(looked ?? null).slice(0, 300)}`);
		const leftFile = left.sessionFile();
		const leftText = fs.readFileSync(leftFile, "utf-8");
		const deleted = await rooms.json(`/api/persistent-agents/${room}/threads/${left.threadId}`, "DELETE");
		assert(deleted.status === 409 && deleted.body?.code === "conversation_keeps_messages", `the leave's delete answered ${deleted.status}: ${JSON.stringify(deleted.body).slice(0, 200)}`);
		assert(agents.getPersistentAgentThread(room, left.threadId) && fs.readFileSync(leftFile, "utf-8") === leftText, "the stepped-back chat or its session file went or changed");
		const prepared = openConversation(room);
		agents.writePersistentAgentThread(room, prepared.threadId, { state: "active", origin: "checkpoint", model: MODEL, items: [] });
		steppedBack(prepared);
		agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: prepared.threadId });
		const preparedFile = prepared.sessionFile();
		const preparedText = fs.readFileSync(preparedFile, "utf-8");
		const discarded = await rooms.json(`/api/persistent-agents/${room}/runtime/discard-empty-prepared-boundary`, "POST", { threadId: prepared.threadId });
		assert(discarded.status === 409 && discarded.body?.code === "conversation_keeps_messages", `the discard answered ${discarded.status}: ${JSON.stringify(discarded.body).slice(0, 200)}`);
		assert(agents.getPersistentAgentThread(room, prepared.threadId) && fs.readFileSync(preparedFile, "utf-8") === preparedText, "the stepped-back prepared chat or its session file went or changed");
		// Its neighbour: the message sent again after the step back, answered, is a turn on the path.
		const talked = openConversation(room);
		const manager = steppedBack(talked);
		manager.appendMessage({ role: "user", content: "plan the launch", timestamp: Date.now() } as any);
		manager.appendMessage(answerMessage("its answer") as any);
		const sessionFile = talked.sessionFile();
		const turnText = fs.readFileSync(sessionFile, "utf-8");
		const refused = await rooms.json(`/api/persistent-agents/${room}/threads/${talked.threadId}`, "DELETE");
		assert(refused.status === 409 && fs.readFileSync(sessionFile, "utf-8") === turnText, `a chat with a turn after the step back was deleted or changed: ${refused.status}`);
	});

	await row("15h a chat with the earlier chat above it and a message held for her is not an empty one: its leave is refused as keeping messages, and the chat and her held words stay; such a chat with none held is deleted", async () => {
		const { heldMessageFiles, holdMessages } = await import("../src/held-messages-store.js");
		/** A chat in a room of its own, with an earlier chat taken in above it. */
		const adopted = async () => {
			const room = newRoom();
			openConversation(room).say(2);
			const chat = openConversation(room);
			agents.writePersistentAgentRuntimeState(room, { state: "active", activeThreadId: chat.threadId });
			await rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}/earlier`);
			assert(closedSegmentFiles(chat.roomDir, chat.threadId).length === 1, "the earlier chat was not taken in above this one");
			return { ...chat, room };
		};
		const chat = await adopted();
		const room = chat.room;
		assert(holdMessages(room, chat.threadId, [{ id: "m_held_1", text: "send the quote to Nordwind", memoryOff: false }]).length === 0, "the message was not held");
		const held = heldMessageFiles(chat.roomDir, chat.threadId, true);
		assert(held.length === 1, `the held list is not on disk: ${held.join(", ")}`);
		const heldText = fs.readFileSync(held[0]!, "utf-8");
		const looked = (await rooms.json(`/api/persistent-agents/${room}/status`)).body.activeThread;
		assert(looked?.threadId === chat.threadId && looked.hasUserVisibleTurns === false, `the chat does not read as empty to the page: ${JSON.stringify(looked ?? null).slice(0, 300)}`);
		const refused = await rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}`, "DELETE");
		assert(refused.status === 409 && refused.body?.code === "conversation_keeps_messages", `the leave's delete answered ${refused.status}: ${JSON.stringify(refused.body).slice(0, 200)}`);
		assert(agents.getPersistentAgentThread(room, chat.threadId) && fs.existsSync(held[0]!) && fs.readFileSync(held[0]!, "utf-8") === heldText, "the chat or her held words went or changed");
		const empty = await adopted();
		const deleted = await rooms.json(`/api/persistent-agents/${empty.room}/threads/${empty.threadId}`, "DELETE");
		assert(deleted.status === 200 && !agents.getPersistentAgentThread(empty.room, empty.threadId), `the chat with nothing held was not deleted: ${deleted.status}`);
	});

	await row("16 a turn added between a kill after the segment and the finish is kept: every item once, the new turn's too", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const turns = chat.say(5);
		chat.session().appendCompaction("Turns one and two.", turns[2]!.user, 900);
		chat.say(1);
		const recordFile = path.join(chat.roomDir, "runtime", "threads", `${chat.threadId}.json`);
		const recordBefore = fs.readFileSync(recordFile, "utf-8");
		const closed = await close(room, chat.threadId);
		assert(closed, "nothing closed");
		// The kill came after the segment file: only it stays.
		fs.writeFileSync(recordFile, recordBefore);
		const seedFile = path.join(chat.roomDir, closed.sessionFileRelPath);
		for (const file of [seedFile, `${seedFile}.marks.json`, `${seedFile}.learned.json`, path.join(chat.roomDir, closed.bootPromptSnapshotRelPath)]) fs.rmSync(file, { force: true });
		// A turn lands on the old file before anything finishes the close, as a scheduled run's would.
		chat.say(1);
		const itemsBefore = chat.items.map((item) => item.id);
		const finished = await withRoomSaveLock(room, () => finishCutCloseLocked(room, chat.threadId));
		assert(finished && finished.seq === 1, `finished as ${JSON.stringify(finished)}`);
		const segmentItems = readClosedSegment(closedSegmentFiles(chat.roomDir, chat.threadId)[0]!)!.items.map((item) => (item as { id: string }).id);
		const live = agents.getPersistentAgentThread(room, chat.threadId)!.items.map((item: any) => item.id);
		assert(JSON.stringify([...segmentItems, ...live]) === JSON.stringify(itemsBefore), `items lost or doubled: ${itemsBefore.filter((id) => ![...segmentItems, ...live].includes(id)).join(", ") || "doubled"}`);
	});

	await row("18 deleting a conversation with a closed part of its own, or a turn, is refused and leaves every file as it was; one with neither is deleted", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const turns = chat.say(3);
		chat.session().appendCompaction("Turns one and two.", turns[2]!.user, 900);
		assert(await close(room, chat.threadId), "nothing closed");
		// Its live turns taken out too: the closed part alone keeps it.
		agents.writePersistentAgentThread(room, chat.threadId, { state: "active", origin: "home", model: MODEL, items: [] });
		// A conversation's own files: its record, session files, start texts and parts, all named after it.
		const ownFiles = (of: { roomDir: string; threadId: string }) => [...filesUnder(of.roomDir)].filter(([file]) => file.includes(of.threadId));
		const before = ownFiles(chat);
		const refused = await rooms.json(`/api/persistent-agents/${room}/threads/${chat.threadId}`, "DELETE");
		assert(refused.status === 409, `the delete answered ${refused.status}`);
		assert(before.length >= 4 && JSON.stringify(ownFiles(chat)) === JSON.stringify(before), "a file of the conversation changed");
		const talked = openConversation(room);
		talked.say(1);
		const talkedBefore = ownFiles(talked);
		const kept = await rooms.json(`/api/persistent-agents/${room}/threads/${talked.threadId}`, "DELETE");
		assert(kept.status === 409 && talkedBefore.length >= 2 && JSON.stringify(ownFiles(talked)) === JSON.stringify(talkedBefore), `a conversation with a turn was deleted or changed: ${kept.status}`);
		const empty = openConversation(room);
		const deleted = await rooms.json(`/api/persistent-agents/${room}/threads/${empty.threadId}`, "DELETE");
		assert(deleted.status === 200 && !agents.getPersistentAgentThread(room, empty.threadId) && ownFiles(empty).length === 0, `an empty conversation was not deleted: ${deleted.status} ${ownFiles(empty).map(([file]) => file).join(", ")}`);
	});
	await row("18b deleting a conversation that holds only another room's answer it took in is refused and leaves every file as it was; one with no answer in it is deleted", async () => {
		const room = newRoom();
		const ownFiles = (of: { roomDir: string; threadId: string }) => [...filesUnder(of.roomDir)].filter(([file]) => file.includes(of.threadId));
		// The answer joined while the person had sent nothing here yet: the conversation holds it alone, and no turn.
		const asked = openConversation(room);
		const answer = { kind: "consult", id: "consult-only", targetRoomId: "pp_other", targetDisplayName: "Other notes", question: "What did we decide?", answer: "We kept the flat licence.", l1bFingerprint: "sha256:0", consultedAt: Date.now(), transferred: true, consultId: "c_only" };
		agents.writePersistentAgentThread(room, asked.threadId, { state: "active", origin: "home", model: MODEL, items: [answer] });
		const before = ownFiles(asked);
		const refused = await rooms.json(`/api/persistent-agents/${room}/threads/${asked.threadId}`, "DELETE");
		assert(refused.status === 409, `the delete answered ${refused.status}`);
		assert(before.length >= 1 && JSON.stringify(ownFiles(asked)) === JSON.stringify(before), "a file of the conversation changed");
		assert(agents.getPersistentAgentThread(room, asked.threadId)?.items.some((item: any) => item?.id === "consult-only"), "the answer is gone from the conversation");
		const empty = openConversation(room);
		agents.writePersistentAgentThread(room, empty.threadId, { state: "active", origin: "home", model: MODEL, items: [] });
		const deleted = await rooms.json(`/api/persistent-agents/${room}/threads/${empty.threadId}`, "DELETE");
		assert(deleted.status === 200 && !agents.getPersistentAgentThread(room, empty.threadId) && ownFiles(empty).length === 0, `an empty conversation was not deleted: ${deleted.status} ${ownFiles(empty).map(([file]) => file).join(", ")}`);
	});
	await row("19 a scheduled run whose items a close set aside still reads as done, so it never runs again; one with no items anywhere doesn't", async () => {
		const { inspectScheduledPromptBackgroundRunIdempotency, scheduledPromptBackgroundRunArtifactPaths } = await import("../src/scheduled-prompt-background-artifacts.js");
		const { scheduledAnswerKey } = await import("../src/persistent-room-background-execution.js");
		const { backgroundRunsRootPath } = await import("../src/background-runs.js");
		const room = newRoom();
		const chat = openConversation(room);
		const turns = chat.say(3);
		const runOf = (runId: string) => ({ runId, scope: { kind: "persistent-room", roomId: room }, target: { kind: "resume-thread", threadId: chat.threadId } }) as any;
		const withOutput = (runId: string) => {
			const file = path.join(backgroundRunsRootPath(), scheduledPromptBackgroundRunArtifactPaths(runId).outputRelPath);
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, "the run's answer\n");
		};
		// Turn one is the run's, landed through the room's live session under its key.
		const runId = `bg_${crypto.randomBytes(16).toString("hex")}`;
		const key = scheduledAnswerKey(runId);
		chat.items[0]!.id = key;
		chat.items[1]!.id = `${key}-a1`;
		agents.writePersistentAgentThread(room, chat.threadId, { state: "active", origin: "home", model: MODEL, items: chat.items });
		withOutput(runId);
		assert(inspectScheduledPromptBackgroundRunIdempotency({ run: runOf(runId) }).alreadyCompleted, "control: the run with its items live reads as not done");
		chat.session().appendCompaction("Turns one and two.", turns[2]!.user, 900);
		assert(await close(room, chat.threadId), "nothing closed");
		const live = agents.getPersistentAgentThread(room, chat.threadId)!.items.map((item: any) => item.id);
		assert(!live.includes(key), "the close left the run's items live, so this row tests nothing");
		assert(inspectScheduledPromptBackgroundRunIdempotency({ run: runOf(runId) }).alreadyCompleted, "the run whose items are in a closed part reads as not done");
		const strayId = `bg_${crypto.randomBytes(16).toString("hex")}`;
		withOutput(strayId);
		assert(!inspectScheduledPromptBackgroundRunIdempotency({ run: runOf(strayId) }).alreadyCompleted, "a run with no items anywhere reads as done");
	});
	await row("21 another room's answer that joined during a turn and still waits stays live through a close whose cut takes her newest message: Remove takes it out and the next message carries nothing; one a message already brought is set aside", async () => {
		const room = newRoom();
		const chat = openConversation(room);
		const turns = chat.say(3);
		const now = new Date();
		const joinOf = (consultId: string, question: string) => consultJoinOf({ consultId, targetRoomId: "room-b", displayName: "Room B", exchanges: [{ question, answer: `${question}: answered`, l1bFingerprint: null, generatedAt: now.toISOString(), asOfCheckpointAt: null, requestedAt: null }], now });
		const brought = joinOf("consult-brought", "what a message brought");
		const waiting = joinOf("consult-waiting", "what still waits");
		assert(joinConsultAnswer(room, chat.threadId, brought).joined, "the first answer did not join");
		// A message brought the first answer's block to the model.
		clearPersistentAgentThreadPendingHandoffs(room, chat.threadId);
		assert(joinConsultAnswer(room, chat.threadId, waiting).joined, "the second answer did not join");
		// A long turn's shortening keeps a tail that starts after her newest message.
		chat.session().appendCompaction("Turns one to three asked.", turns[2]!.answer, 900);
		assert(await close(room, chat.threadId), "the close sets nothing aside");
		const segmentIds = closedSegmentFiles(chat.roomDir, chat.threadId).flatMap((file) => readClosedSegment(file)?.items ?? []).map((item) => (item as { id: string }).id);
		assert(segmentIds.includes(brought.item.id) && segmentIds.includes(`${chat.threadId}-u1`), `the brought answer and the turns are not set aside: ${JSON.stringify(segmentIds)}`);
		assert(!segmentIds.includes(waiting.item.id), "the waiting answer went into the closed part");
		const live = agents.getPersistentAgentThread(room, chat.threadId)!;
		assert(live.items.some((item: any) => item.id === waiting.item.id), "the waiting answer is not in the live chat");
		const removed = removeJoinedConsult(room, chat.threadId, "consult-waiting");
		assert(removed && removed.pendingHandoffs.length === 0, `Remove did not take the waiting answer out: ${JSON.stringify(removed)}`);
		const after = agents.getPersistentAgentThread(room, chat.threadId)!;
		assert(!after.items.some((item: any) => item.id === waiting.item.id), "the removed answer is still in the chat");
		assert(readConsultHandoffQueue(after.pendingHandoffs).length === 0, "the next message still carries the removed answer's block");
	});
	await row("20 an inherited state home outside the scratch one is never read or written", () => {
		assert(process.env.EXXPERTS_STATE_HOME === undefined, "the smoke still names the inherited state home");
		assert(listing(inherited) === inheritedBefore, "the inherited state home changed");
	});
} finally {
	if (failures.length) console.error(rooms.output.join("").slice(-3000));
	await rooms.close();
	fs.rmSync(inherited, { recursive: true, force: true });
}

if (failures.length) {
	console.log(`segment-writer-smoke: ${failures.length} failed: ${failures.join(", ")}`);
	process.exit(1);
}
console.log("segment-writer-smoke: ok");
process.exit(0);
