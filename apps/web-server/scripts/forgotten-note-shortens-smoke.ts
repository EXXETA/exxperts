// A long chat goes on being shortened where something in it is never learned, end to end on a real server with a counting
// stand-in model whose window is a million tokens, so its own limit never helps. What the room said before a note was taken
// out is kept out of learning for good; a shortening that waited for it to be learned would never come, and every message
// would read the whole chat again.
// - a note taken out in the middle of a chat: at the net one summary is written, and later cuts are the room's own again;
// - the summary doesn't hold what the person asked to forget, which stands in the part it reads;
// - with every AI at its account's limit the chat waits as it is, with room left, and is summarised once one answers;
// - a chat with Memory off is summarised at the net too, and says so once; what was said stays out of the room's search; so
//   does a scheduled run's chat;
// - words from before Memory was switched off and on again, which no learn reads, hold nothing back.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { buildSessionContext, parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { assert, SizeLimitRooms, type SizeLimitRoom, useScratchHome, waitUntil } from "./size-limit-setup.js";

// Scheduled runs start within a second of being due, not at the next minute.
process.env.EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS = "1000";
process.env.EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS = "1000";
const WINDOW = 1_000_000;
const rooms = new SizeLimitRooms({ contextWindow: WINDOW, settings: {} });
useScratchHome(rooms.home);
const { gateway } = rooms;
const { addLearnedEntries, readSkippedEntries } = await import("../src/room-learned-mark.js");
const { closedSegmentFiles } = await import("../src/room-segments.js");
const { chatInView, MARK_CAP } = await import("../src/room-shortening-numbers.js");
const { addMemoryEntry } = await import("../src/memory-entries-api.js");
const { loadRoomCorpus } = await import("../src/memory-search-sources.js");
const { OLDER_PART_LINE } = await import("../../web-ui/src/memory-surface-copy.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
/** Twice the mark, which a window this large caps. */
const NET = 2 * MARK_CAP;

let failed = 0;
async function row(name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		failed += 1;
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
	} finally {
		Object.assign(gateway, { refuseSummaries: 0, summaryRepeats: undefined });
	}
}

const liveFile = (room: SizeLimitRoom) => path.join(rooms.roomDir(room.id), JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8")).runtime.sessionFileRelPath);
const entriesOf = (room: SizeLimitRoom) => parseSessionEntries(fs.readFileSync(liveFile(room), "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const viewOf = (room: SizeLimitRoom) => chatInView(buildSessionContext(entriesOf(room)).messages as never);
const partsOf = (room: SizeLimitRoom) => closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).length;
const summariesOf = (room: SizeLimitRoom) => entriesOf(room).flatMap((entry) => (entry.type === "compaction" ? [entry.summary] : []));
const long = (n: number) => `message ${n}: ${"we went over the supplier's terms once more and wrote down who owns each step ".repeat(300)}`;
/** What was said by now is learned, as a room's own learns do between messages; nothing from before `from` is. */
const learnAll = (room: SizeLimitRoom, from = 0) => addLearnedEntries(liveFile(room), entriesOf(room).filter((entry) => (entry.type === "message" || entry.type === "custom_message") && Date.parse(entry.timestamp) >= from).map((entry) => entry.id));
let said = 0;
/** One long message, answered; what it paid for, and the chat's size after it. */
async function say(room: SizeLimitRoom, learned = true, from = 0) {
	const parts = partsOf(room);
	const turn = await room.say(long(said += 1));
	await room.settled("the message settles");
	assert(turn.answer.includes("Answered:"), `message ${said} is answered`);
	if (learned) learnAll(room, from);
	return { summaries: turn.requests.filter((request) => request.summary).length, tokens: turn.requests.filter((request) => !request.summary).at(-1)?.tokens ?? 0, closed: partsOf(room) - parts, view: viewOf(room) };
}
async function until(room: SizeLimitRoom, view: number, learned = true): Promise<void> {
	for (let n = 0; viewOf(room) < view; n += 1) {
		assert(n < 60, `the chat never reached ${view}`);
		await say(room, learned);
	}
}
const MATTER = "Theo, their brother-in-law, might put CHF 20'000 into the Bern shop.";
/** A note is made and deleted, as the Memory panel does it. */
async function takeNoteOut(room: SizeLimitRoom): Promise<void> {
	await withRoomSaveLock(room.id, () => addMemoryEntry(room.id, { kind: "fact", topic: "Family", text: MATTER }));
	const notes = await rooms.json(`/api/persistent-agents/${room.id}/memory/entries`);
	const note = (notes.body as { topics: { entries: { id: string; text: string }[] }[] }).topics.flatMap((topic) => topic.entries).find((entry) => entry.text.includes("Theo"));
	assert(note, "the note is there");
	const gone = await rooms.json(`/api/persistent-agents/${room.id}/memory/entries/${note.id}`, "DELETE");
	assert(gone.status === 200, `the note is deleted, got ${gone.status} ${JSON.stringify(gone.body)}`);
}

try {
	await rooms.open();
	gateway.windows["room-model"] = WINDOW;

	await row("a note taken out in a long chat: one summary at the net, without what they asked to forget, and later cuts cost nothing", async () => {
		const room = await rooms.room("Takes a note out");
		await until(room, NET / 3);
		// Said again and not learned yet when the note goes.
		await room.say(`Keep it to yourself: ${MATTER}`);
		await say(room, false);
		await takeNoteOut(room);
		await room.say("Please forget the thing about Theo and the money, that is off the table and private.");
		assert(readSkippedEntries(liveFile(room)).size > 0, "what the room said by then is kept out of learning");
		gateway.summaryRepeats = /Theo, their brother-in-law, might put CHF 20'000 into the Bern shop\./g;
		let summaries = 0, closed = 0, most = 0, read = 0;
		for (let n = 0; n < 40; n += 1) {
			const turn = await say(room);
			summaries += turn.summaries;
			closed += turn.closed;
			most = Math.max(most, turn.view);
			read += turn.tokens;
		}
		console.log(`  measured  40 more messages: ${summaries} summary, ${closed} parts closed, the chat never above ${most} tokens, ${read} tokens read in all`);
		assert(summaries === 1, `one summary, got ${summaries}`);
		assert(closed >= 2, `the chat goes on being cut without a summary, got ${closed} parts closed`);
		assert(most < NET * 1.2, `the chat stays near the net, got ${most}`);
		assert(!summariesOf(room).some((summary) => /Theo|20'000/.test(summary)), `the summary leaves out what they asked to forget, got ${JSON.stringify(summariesOf(room)).slice(0, 400)}`);
		room.close();
	});

	await row("every AI at its account's limit at the net: the chat waits as it is, one summary asked for, and is summarised after the next pause", async () => {
		const room = await rooms.room("Waits at the net");
		await until(room, NET / 3);
		await say(room, false);
		await takeNoteOut(room);
		await until(room, NET - 7_000);
		Object.assign(gateway, { refusal: { status: 429, body: { error: { type: "rate_limit_error", message: "This request would exceed your account's rate limit. Please try again later." } } }, refuseSummaries: 1_000 });
		let summaries = 0;
		for (let n = 0; n < 5; n += 1) summaries += (await say(room)).summaries;
		assert(summaries === 1 && viewOf(room) > NET && summariesOf(room).length === 0, `asked for once and the chat left whole, got ${summaries} asked for, ${viewOf(room)} tokens, ${summariesOf(room).length} summaries`);
		gateway.refuseSummaries = 0;
		// An hour on, and the account has room again: the server starts afresh and knows of no limit.
		room.close();
		await rooms.restart();
		await room.connect();
		const clock = path.join(rooms.roomDir(room.id), "runtime", "chat-calls", `${room.conversationId}.json`);
		fs.writeFileSync(clock, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(clock, "utf-8")), endedAt: new Date(Date.now() - 3_600_000).toISOString() })}\n`);
		const turn = await say(room);
		assert(turn.summaries === 1 && turn.view < NET / 2, `summarised once an AI answers, got ${JSON.stringify(turn)}`);
		room.close();
	});

	const switchMemory = async (room: SizeLimitRoom, on: boolean) => {
		const moved = await rooms.json(`/api/persistent-agents/${room.id}/memory-switch`, "PUT", { on });
		assert(moved.status === 200, `the switch moves, got ${moved.status} ${JSON.stringify(moved.body)}`);
	};
	/** How often the chat says it, in the parts closed since and the live one. */
	const linesOf = (room: SizeLimitRoom): number => [path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), ...closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).map(({ file }) => file)].flatMap((file) => JSON.parse(fs.readFileSync(file, "utf-8")).items as { text?: string }[]).filter((item) => item.text === OLDER_PART_LINE).length;

	await row("a chat with Memory off is summarised at the net, says so once, and its words stay out of the room's search", async () => {
		const room = await rooms.room("Memory off");
		await switchMemory(room, false);
		await until(room, NET - 7_000, false);
		assert(linesOf(room) === 0, "nothing is said before the net");
		let summaries = 0, most = 0, read = 0;
		for (let n = 0; n < 40; n += 1) {
			const turn = await say(room, false);
			summaries += turn.summaries;
			most = Math.max(most, turn.view);
			read += turn.tokens;
		}
		console.log(`  measured  40 more messages with Memory off: ${summaries} summaries, the chat never above ${most} tokens, ${read} tokens read in all`);
		assert(summaries >= 1 && summaries <= 3, `a summary each time the chat has grown to the net again, got ${summaries}`);
		assert(most < NET * 1.2, `the chat stays near the net, got ${most}`);
		assert(linesOf(room) === 1, `said once in the chat, got ${linesOf(room)}`);
		const told = (request: (typeof gateway.sent)[number]) => request.messages.filter((message) => message.text.includes("## Earlier in this chat"));
		const last = told(gateway.sent.filter((request) => request.tools.length > 0).at(-1)!);
		assert(last.length === 1 && last[0]!.text.includes("Learning is off in this room, and no search finds what was said while it is off."), `the room is told that a search won't find it, got ${last.length}`);
		assert(loadRoomCorpus(room.id, {}).docs.every((doc) => !doc.text.includes("supplier's terms")), "nothing said with Memory off is found by a search");
		room.close();
	});

	await row("a scheduled run past the net with Memory off sums the chat up first, and the chat says so before the run's request", async () => {
		const room = await rooms.room("Memory off, a run");
		await switchMemory(room, false);
		await until(room, NET + 1_000, false);
		room.close();
		const from = gateway.requests.length;
		const job = await rooms.json(`/api/persistent-agents/${room.id}/schedules`, "POST", { name: "The morning look", type: "once", schedule: "+1s", prompt: "the scheduled request", enabled: true });
		assert(job.status < 300, `the schedule is made, got ${job.status} ${JSON.stringify(job.body)}`);
		// The part's file is written before the live record leaves its items out.
		await waitUntil(() => partsOf(room) === 1 && linesOf(room) === 1, "the run's part closes, with the line said once", 60_000);
		assert(gateway.requests.slice(from).filter((request) => request.summary).length === 1, "one summary");
		const items = [...closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).map(({ file }) => file), path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`)].flatMap((file) => JSON.parse(fs.readFileSync(file, "utf-8")).items as { text?: string }[]).map((item) => item.text ?? "");
		const at = items.indexOf(OLDER_PART_LINE);
		assert(items[at + 1] === "the scheduled request", `said before the request, got ${JSON.stringify(items.map((text) => text.slice(0, 60)))}`);
	});

	await row("Memory off and on again with words never learned from before: the net waits for no learn that will not come", async () => {
		const room = await rooms.room("Off and on");
		await until(room, NET / 3);
		await say(room, false);
		await switchMemory(room, false);
		await switchMemory(room, true);
		const onAgain = Date.now();
		let summaries = 0, most = 0;
		for (let n = 0; n < 25; n += 1) {
			const turn = await say(room, true, onAgain);
			summaries += turn.summaries;
			most = Math.max(most, turn.view);
		}
		assert(summaries === 1 && most < NET * 1.2, `one summary and the chat near the net, got ${summaries}, ${most}`);
		assert(linesOf(room) === 0, "with Memory on the room can still look the words up: nothing is said");
		room.close();
	});
} finally {
	await rooms.close();
}
console.log(failed ? `forgotten-note-shortens-smoke: ${failed} failed` : "forgotten-note-shortens-smoke: ok");
process.exit(failed ? 1 : 0);
