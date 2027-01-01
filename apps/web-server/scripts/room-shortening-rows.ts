// A one-chat room's shortening (room-shortening.ts), end to end where it can
// be: a real server, rooms over their sockets, and a counting stand-in model
// on a 32K window.
//
// - shorteningDue answers each case written by hand, NET_CUTS_UNLEARNED
//   both ways;
// - on windows of 81K to 112K at a 25K start text, the room's tail makes a cut
//   at the net that takes something and never a sliver (under half the view);
// - a learned cut at the net: the room shortens before her message with no
//   summary call, the segment closes, the model is sent no summary, and her
//   message lands in the new session file;
// - an unlearned cut at the net: no summary call at the net; the bound session
//   would be due only were NET_CUTS_UNLEARNED true; the runtime's overflow
//   shortens and asks again once, nothing lost, and when that turn ends the
//   segment closes, the start text is rebuilt and the next message lands in
//   the new file;
// - that summary, once everything it covers is learned, is dropped at the next
//   cut;
// - a scheduled run past the net shortens first in its own session, and after
//   its close the page's next message lands in the new session file;
// - with a model that reports what it read, an answer that takes the request
//   past the runtime's limit is shortened at the turn's end through the room's
//   cut; the meter then shows what the model reads now, and the next message
//   starts no shortening of its own;
// - a close at a turn's end that leaves the chat past the net moves the open
//   page's session to the new file at once: the next message, sent later or
//   the moment that turn ends, is checked and sent on the new file, once, and the closed part stays as it was; a failed
//   message going back after such a close settles its offer in the new file;
// - a close a kill left half done is finished before her next message is
//   checked, or a scheduled run starts, so no shortening of the old file
//   hides a message from recall;
// - a scheduled run that shortens and then fails still closes its segment;
// - a summary the runtime writes past a turn's or a run's end is waited for,
//   or stopped at the ceiling, before the part closes: it is written once and
//   goes on in the new file, never stranded in a closed part, whether the turn
//   ends at the item cap or a scheduled run ends; a page that leaves stops its
//   summary, and the next page or a scheduled run, at once or later, closes
//   the part with one summary written;
// - a delete while that summary is written is refused until it is written,
//   also when the page that sent the message has left, and so is one before
//   the run the runtime starts after a summary (its ask-again, a waiting
//   message, a retry) until that run ends, or, held past the ceiling, until
//   the delete has cancelled it; then her message's words are in no file;
// - the close a shortening owes is read from the file: one left by a stop is
//   made before her next message or the next run, and none is made while
//   Remember reads, nor for a summary from before the room became one chat;
// - a message sent while the runtime asks again after its overflow shortening
//   meets the session's own refusal: the answer asked for again lands in the
//   file the conversation goes on in, and the part closes after it.
import fs from "node:fs";
import path from "node:path";
import { AgentSession, buildSessionContext, estimateTokens, parseSessionEntries, SessionManager, type SessionEntry } from "@exxeta/exxperts-runtime";
import { assert, SizeLimitRooms, type SizeLimitRoom, startTextOf, TOO_LONG_FOR_MODEL, waitUntil, useScratchHome } from "./size-limit-setup.js";

// Two rows start Remember by hand.
process.env.EXXPERTS_TEST_MEMORY_BY_HAND = "1";

// The rows of room-shortening-smoke.ts and its siblings (room-shortening-close-smoke.ts, room-summary-ceiling-smoke.ts,
// room-summary-wait-smoke.ts, room-summary-owed-smoke.ts): each smoke names its rows in ROOM_SHORTENING_ROWS and
// imports this file, so each stays inside the smoke runner's ten minutes.
const SMOKE = process.env.ROOM_SHORTENING_SMOKE ?? "room-shortening-rows";
const ROWS = new Set((process.env.ROOM_SHORTENING_ROWS ?? "").split(",").filter(Boolean));
const failures: string[] = [];
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	if (ROWS.size && !ROWS.has(name.split(" ")[0]!)) return;
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
		failures.push(name);
	}
}

const WINDOW = 32_768;
const rooms = new SizeLimitRooms({ contextWindow: WINDOW, settings: {} });
// The smoke writes through the app's own writers on the server's home: the switch, and learned ids.
useScratchHome(rooms.home);
const { setOneChat } = await import("../src/one-chat-switch.js");
const { addLearnedEntries, removeLearnedEntriesLocked } = await import("../src/room-learned-mark.js");
const { closedSegmentFiles, readClosedSegment } = await import("../src/room-segments.js");
const { roomNumbers, startTextTokens, chatInView, NET_CUTS_UNLEARNED, MARK_FLOOR, notesAlways } = await import("../src/room-shortening-numbers.js");
const { shorteningDue, shorteningDueForSession, nextCut } = await import("../src/room-shortening.js");
const { roomTailOf } = await import("../src/room-session-settings.js");
const { SEGMENT_ITEM_LIMIT, closeLiveSegmentLocked } = await import("../src/room-segment-close.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { createPersistentAgentInstance } = await import("../src/persistent-agents.js");
const { readSessionPathMessages } = await import("../src/session-path-reader.js");
const { MORE_NOTES_LINE } = await import("../src/notes-in-view.js");

/** A room's memory with thirty facts of about 1,600 characters each: more than a 32K model's start text holds, less than its budget. */
function manyNotesMemory(roomId: string): string {
	const note = (n: number) => [`<!-- e: id=m-${String(n + 1).padStart(4, "0")} kind=fact saved=2026-01-01 -->`, `- note ${n}: ${"the supplier confirmed the delivery terms again ".repeat(34)}`, ""].join("\n");
	return ["<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${roomId}`, "", "## Deep Memory", "", "<!-- entries: next=100 -->", "", "### Suppliers", "", Array.from({ length: 30 }, (_, n) => note(n)).join("\n"), "## Active Items", "", "## Recent Context", "", "No checkpointed sessions yet.", ""].join("\n");
}

const MODEL = { provider: "openai-compatible", model: "room-model" };
const SUMMARY_WORDS = "was compacted into the following summary";

const recordOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
const liveFile = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath);
const entriesOf = (file: string): SessionEntry[] => parseSessionEntries(fs.readFileSync(file, "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const takesWords = (entry: SessionEntry) => entry.type === "message" || entry.type === "custom_message";
const segmentsOf = (room: SizeLimitRoom) => closedSegmentFiles(rooms.roomDir(room.id), room.conversationId);
/** The room's numbers as the server reads them: the start text and tools of the newest chat request. */
const numbersNow = () => {
	const last = [...rooms.gateway.sent].reverse().find((request, at) => !rooms.gateway.requests[rooms.gateway.requests.length - 1 - at]!.summary)!;
	const system = startTextOf(last.messages);
	return roomNumbers({ ...MODEL, contextWindow: WINDOW }, startTextTokens(system, last.tools));
};
/**
 * The net as the room's check before the first message after a bind counts it: the session's start text gains its room
 * tools section only when a prompt starts (room-socket.ts), and the check reads the session's own (room-session-settings.ts),
 * so that one check sees a net higher by the section's tokens.
 */
const netAtFirstCheck = () => {
	const last = [...rooms.gateway.sent].reverse().find((request, at) => !rooms.gateway.requests[rooms.gateway.requests.length - 1 - at]!.summary)!;
	const system = startTextOf(last.messages);
	const roomTools = system.indexOf("\n\n## Room tools\n\n");
	return roomNumbers({ ...MODEL, contextWindow: WINDOW }, startTextTokens(roomTools < 0 ? system : system.slice(0, roomTools), last.tools)).net;
};
/** The room's numbers for a request the gateway recorded: its start text and tools. */
const numbersOfRequest = (request: (typeof rooms.gateway.sent)[number]) => roomNumbers({ ...MODEL, contextWindow: WINDOW }, startTextTokens(startTextOf(request.messages), request.tools));
/** A once-schedule due in a second, and the run's chat request once it has come. */
async function scheduledRun(room: SizeLimitRoom, prompt: string, name = prompt): Promise<number> {
	const requests = rooms.gateway.requests.length;
	const job = await rooms.json(`/api/persistent-agents/${room.id}/schedules`, "POST", { name, type: "once", schedule: "+1s", prompt, enabled: true });
	assert(job.status === 200 || job.status === 201, `the schedule is made: ${job.status} ${JSON.stringify(job.body).slice(0, 300)}`);
	await waitUntil(() => rooms.gateway.sent.slice(requests).some((request) => request.messages.some((message) => message.text.includes(prompt))), `the run of "${prompt}" asks the model`, 120_000);
	return requests;
}
/** What the model reads beyond the start text, as the bound session counts it. */
const viewOf = (room: SizeLimitRoom) => chatInView(buildSessionContext(entriesOf(liveFile(room))).messages as any);
/** Every entry with words in the live file, and in every closed part, marked learned, as a learn marks them. */
const learnAll = (room: SizeLimitRoom) => {
	const files = [liveFile(room), ...segmentsOf(room).map((file) => path.join(rooms.roomDir(room.id), readClosedSegment(file)!.session.sessionFileRelPath))];
	for (const file of files) addLearnedEntries(file, entriesOf(file).filter(takesWords).map((entry) => entry.id));
};
const long = (n: number) => `message ${n}: ${"words that fill the window ".repeat(70)}`;
/**
 * Messages until the view is past the net, learned after each when `learned`; the summary calls they made. With `alsoPast`,
 * the message that crosses the net is made longer, so the view lands past that number too: once the view is past the net,
 * the room shortens before the next message, so only the crossing message can carry it further.
 */
async function untilPastNet(room: SizeLimitRoom, learned: boolean, alsoPast?: () => number): Promise<number> {
	let summaries = 0;
	let step = 0;
	for (let n = 1; n <= 40; n += 1) {
		const before = viewOf(room);
		// What the crossing message adds beyond a turn like the last one, with a margin either side: the tail kept at that first check is longer too, and it must leave a part to cut.
		const short = alsoPast && step > 0 && before + step + 50 >= numbersNow().net ? alsoPast() + 250 - (before + step) : 0;
		const turn = await room.say(short > 0 ? `${long(n)}${"words that fill the window ".repeat(Math.ceil((short * 4) / 27))}` : long(n));
		summaries += turn.requests.filter((request) => request.summary).length;
		assert(turn.answer.includes("Answered:"), `message ${n} is answered, got ${JSON.stringify(turn.failures).slice(0, 300)}`);
		if (learned) learnAll(room);
		step = viewOf(room) - before;
		// The view counts the room's state too, so in a window this small it can pass the net while all of the chat still fits the tail that is kept: then one more leaves a part to cut.
		if (viewOf(room) >= numbersNow().net && nextCut(entriesOf(liveFile(room)), numbersNow().keptTail)) return summaries;
	}
	throw new Error("the view never reached the net");
}

try {
	await row("1 shorteningDue answers each case, NET_CUTS_UNLEARNED both ways", () => {
		const numbers = roomNumbers({ ...MODEL, contextWindow: 128_000 }, 10_000);
		assert(NET_CUTS_UNLEARNED === false, "NET_CUTS_UNLEARNED is the owner's yes, false");
		const cases: Array<[string, Parameters<typeof shorteningDue>[0], string]> = [
			["below the net, learned", { view: 94_399, numbers, cutLearned: true, atPause: false }, '{"due":false}'],
			["at the net, learned", { view: 94_400, numbers, cutLearned: true, atPause: false }, '{"due":true,"at":"net","cutLearned":true}'],
			["at the net, unlearned, the owner's false", { view: 94_400, numbers, cutLearned: false, atPause: false }, '{"due":false}'],
			["at the net, unlearned, true", { view: 94_400, numbers, cutLearned: false, atPause: false, netCutsUnlearned: true }, '{"due":true,"at":"net","cutLearned":false}'],
			["at the mark at a pause, learned", { view: 47_200, numbers, cutLearned: true, atPause: true }, '{"due":true,"at":"pause","cutLearned":true}'],
			["at the mark at a pause, unlearned", { view: 47_200, numbers, cutLearned: false, atPause: true }, '{"due":false}'],
			["below the mark at a pause", { view: 47_199, numbers, cutLearned: true, atPause: true }, '{"due":false}'],
		];
		assert(numbers.mark === 47_200 && numbers.net === 94_400, `128K at 10K: mark ${numbers.mark}, net ${numbers.net}`);
		for (const [label, input, expected] of cases) assert(JSON.stringify(shorteningDue(input)) === expected, `${label}: ${JSON.stringify(shorteningDue(input))}`);
	});

	await row("2 windows of 81K to 112K at a 25K start text: the cut at the net takes something, never a sliver", () => {
		const systemPrompt = "x".repeat(100_000);
		for (const contextWindow of [81_920, 90_000, 98_304, 106_496, 112_000]) {
			const model = { provider: MODEL.provider, id: MODEL.model, contextWindow };
			const bound = { model, systemPrompt, state: { tools: [] } };
			const numbers = roomNumbers({ ...MODEL, contextWindow }, startTextTokens(systemPrompt, []));
			const manager = SessionManager.inMemory("/");
			let n = 0;
			while (chatInView(manager.buildSessionContext().messages as any) < numbers.net) {
				n += 1;
				manager.appendMessage({ role: "user", content: `turn ${n} ${"asks ".repeat(400)}`, timestamp: n } as any);
				manager.appendMessage({ role: "assistant", content: [{ type: "text", text: `answer ${n} ${"says ".repeat(400)}` }], api: "openai-completions", provider: MODEL.provider, model: MODEL.model, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: n } as any);
			}
			const view = chatInView(manager.buildSessionContext().messages as any);
			const tail = roomTailOf(bound) ?? 20_000;
			const cut = nextCut(manager.getBranch(), tail);
			assert(cut, `${contextWindow}: nothing to cut at the net (view ${view}, tail ${tail})`);
			const cutTokens = cut.entries.reduce((sum, entry) => sum + estimateTokens((entry as any).message), 0);
			assert(cutTokens >= view / 2, `${contextWindow}: a sliver: ${cutTokens} of ${view} (tail ${tail}, gives tail ${numbers.roomGivesTail})`);
		}
	});

	await rooms.open();

	await row("3 a learned cut at the net: shortened before her message with no summary call, no summary sent, the message in the new file", async () => {
		const room = await rooms.room("Learned Net", (id) => setOneChat(id, true));
		const summaries = await untilPastNet(room, true);
		assert(summaries === 0, `${summaries} summary calls before the net`);
		const fileBefore = liveFile(room);
		const turn = await room.say("the next message");
		assert(turn.answer.includes("Answered:"), `the next message is answered: ${JSON.stringify(turn.failures).slice(0, 300)}`);
		assert(!turn.requests.some((request) => request.summary), "a summary call was made for a learned cut");
		assert(segmentsOf(room).length === 1, `${segmentsOf(room).length} segments`);
		const fileAfter = liveFile(room);
		assert(fileAfter !== fileBefore && fileAfter.endsWith(".s000002.jsonl"), `the record names ${fileAfter}`);
		assert(entriesOf(fileAfter).some((entry) => entry.type === "message" && JSON.stringify((entry as any).message.content).includes("the next message")), "her message is not in the new file");
		assert(!entriesOf(fileAfter).some((entry) => entry.type === "compaction"), "the seed holds a summary entry");
		const sent = rooms.gateway.sent.slice(-turn.requests.length);
		assert(!sent.some((request) => request.messages.some((message) => message.text.includes(SUMMARY_WORDS))), "the model was sent a summary");
	});

	let unlearned: SizeLimitRoom;
	await row("4 an unlearned cut at the net: no summary call there; due only were NET_CUTS_UNLEARNED true; the runtime's overflow shortens and asks again once; the segment closes when that turn ends", async () => {
		unlearned = await rooms.room("Unlearned Net", (id) => setOneChat(id, true));
		const room = unlearned;
		await untilPastNet(room, false);
		const atNet = await room.say("past the net");
		assert(!atNet.requests.some((request) => request.summary), "a summary call was made at the net for an unlearned cut");
		assert(segmentsOf(room).length === 0, "a segment closed at the net");
		// The bound session's decision, read from its own file and the start text it sends.
		const last = rooms.gateway.sent.at(-1)!;
		const checked = {
			model: { provider: MODEL.provider, id: MODEL.model, contextWindow: WINDOW },
			systemPrompt: startTextOf(last.messages),
			state: { tools: last.tools },
			messages: buildSessionContext(entriesOf(liveFile(room))).messages as any,
			sessionManager: { getBranch: () => entriesOf(liveFile(room)) },
			settingsManager: { getCompactionSettings: () => ({ keepRecentTokens: roomTailOf({ model: { provider: MODEL.provider, id: MODEL.model, contextWindow: WINDOW }, systemPrompt: startTextOf(last.messages), state: { tools: last.tools } }) ?? 20_000 }) },
		};
		assert(JSON.stringify(shorteningDueForSession(checked, liveFile(room))) === '{"due":false}', `due with false: ${JSON.stringify(shorteningDueForSession(checked, liveFile(room)))}`);
		assert(JSON.stringify(shorteningDueForSession(checked, liveFile(room), { netCutsUnlearned: true })) === '{"due":true,"at":"net","cutLearned":false}', `due with true: ${JSON.stringify(shorteningDueForSession(checked, liveFile(room), { netCutsUnlearned: true }))}`);
		// The model refuses the next request as too long: the runtime shortens, and asks again once.
		const fileBefore = liveFile(room);
		rooms.gateway.refusal = TOO_LONG_FOR_MODEL;
		rooms.gateway.refuseChats = 1;
		const from = room.start("refused once");
		// The runtime asks again after its summary, once the first attempt has ended.
		await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.event?.type === "message_end" && JSON.stringify(frame.event.message?.content ?? "").includes("Answered: ")), "the model is asked again and answers");
		const refused = await room.ended(from, "refused once");
		rooms.gateway.refuseChats = 0;
		const kinds = refused.requests.map((request) => (request.summary ? "summary" : request.refused ? "refused" : "chat"));
		assert(refused.answer.includes("Answered:"), `the message is answered after the shortening: requests ${JSON.stringify(kinds)}, failures ${JSON.stringify(refused.failures.map((frame) => frame.event?.message?.errorMessage ?? frame.message ?? frame.failure ?? frame.event?.failure))}`);
		assert(JSON.stringify(kinds) === '["refused","summary","chat"]', `requests ${JSON.stringify(kinds)}`);
		await waitUntil(() => segmentsOf(room).length === 1, "the segment closes when the turn ends");
		const record = recordOf(room);
		assert(liveFile(room) !== fileBefore, "the record still names the closed file");
		assert(fs.existsSync(path.join(rooms.roomDir(room.id), record.runtime.bootPromptSnapshotRelPath)) && record.runtime.bootPromptSnapshotRelPath.endsWith(".s000002.boot-prompt.txt"), `the start text ${record.runtime.bootPromptSnapshotRelPath}`);
		const next = await room.say("after the close");
		assert(next.answer.includes("Answered:"), "the message after the close is answered");
		assert(entriesOf(liveFile(room)).some((entry) => entry.type === "message" && JSON.stringify((entry as any).message.content).includes("after the close")), "the message after the close is not in the new file");
		assert(entriesOf(liveFile(room)).some((entry) => entry.type === "message" && JSON.stringify((entry as any).message.content).includes("refused once")), "the refused message is lost");
	});

	await row("5 that summary, once everything it covers is learned, is dropped at the next cut", async () => {
		const room = unlearned!;
		learnAll(room);
		// The row before can leave the room past the net already: then the first of these messages is cut for too, and that cut is learned as well.
		assert((await untilPastNet(room, true)) === 0, "a summary call was made for a learned cut on the way to the net");
		const before = segmentsOf(room).length;
		const turn = await room.say("past the net again");
		assert(!turn.requests.some((request) => request.summary), "a summary call was made for a learned cut");
		assert(segmentsOf(room).length === before + 1, "no segment closed at the learned net");
		assert(!entriesOf(liveFile(room)).some((entry) => entry.type === "compaction"), "the summary was kept");
		const sent = rooms.gateway.sent.slice(-turn.requests.length);
		assert(!sent.some((request) => request.messages.some((message) => message.text.includes(SUMMARY_WORDS))), "the model was sent a summary");
	});

	await row("6 a scheduled run past the net shortens first in its own session; after its close the page's next message lands in the new file", async () => {
		const room = await rooms.room("Scheduled Net", (id) => setOneChat(id, true));
		await room.say("hello");
		room.close();
		// A run's start text is its own (fewer tools than a chat's): its net is read off its first request.
		const first = await scheduledRun(room, "the first scheduled prompt");
		const runRequest = rooms.gateway.sent.slice(first).find((request) => request.messages.some((message) => message.text.includes("the first scheduled prompt")))!;
		const runNet = numbersOfRequest(runRequest).net;
		await waitUntil(() => recordOf(room).items.some((item: any) => item.kind === "assistant" && String(item.text).includes("the first scheduled prompt")), "the first run lands");
		await room.connect();
		// Unlearned while the page fills it, so the page does not shorten; learned once it is past the run's net.
		for (let n = 1; viewOf(room) < runNet; n += 1) {
			assert(n <= 60, "the view never reached the run's net");
			await room.say(long(n));
		}
		learnAll(room);
		room.close();
		const second = await scheduledRun(room, "the second scheduled prompt");
		await waitUntil(() => segmentsOf(room).length === 1, "the run's segment closes", 60_000);
		assert(!rooms.gateway.requests.slice(second).some((request) => request.summary), "the run made a summary call for a learned cut");
		assert(!rooms.gateway.sent.slice(second).some((request) => request.messages.some((message) => message.text.includes(SUMMARY_WORDS))), "the run's model was sent a summary");
		assert(entriesOf(liveFile(room)).some((entry) => entry.type === "message" && JSON.stringify((entry as any).message.content).includes("the second scheduled prompt")), "the run's prompt is not in the new file");
		await room.connect();
		const turn = await room.say("after the run");
		assert(turn.answer.includes("Answered:"), "the page's message is answered");
		assert(entriesOf(liveFile(room)).some((entry) => entry.type === "message" && JSON.stringify((entry as any).message.content).includes("after the run")), "the page's message is not in the new file");
	});

	await row("7 after the runtime's own shortening through the room's cut, the meter reads the new file and the next message starts no shortening", async () => {
		// The stand-in model now counts what it reads and reports it, as a provider does.
		rooms.gateway.windows["room-model"] = WINDOW;
		try {
			const room = await rooms.room("Threshold Close", (id) => setOneChat(id, true));
			for (let n = 1; viewOf(room) < numbersNow().net - 1_200; n += 1) {
				assert(n <= 40, "the view never neared the net");
				await room.say(long(n));
				learnAll(room);
			}
			// A message that keeps the request under the runtime's limit, and an answer that takes it past.
			const limit = WINDOW - 16_384;
			const read = rooms.gateway.requests.at(-1)!.tokens!;
			rooms.gateway.answerChars = 1_500 * 4;
			const before = segmentsOf(room).length;
			const fileBefore = recordOf(room).runtime.sessionFileRelPath;
			const pushed = await room.say(`the pushing message ${"every line of the spring order matters ".repeat(Math.floor(((limit - 700 - read) * 4) / 39))}`);
			// A summary shows by its start; the room's own cut sends the page only its end, marked roomCut.
			const shortenings = (turn: Awaited<ReturnType<SizeLimitRoom["say"]>>) => turn.frames.filter((frame) => frame.event?.type === "compaction_start" || (frame.event?.type === "compaction_end" && frame.event.roomCut)).map((frame) => frame.event.reason);
			assert(JSON.stringify(shortenings(pushed)) === '["threshold"]', `the pushing message's shortenings ${JSON.stringify(shortenings(pushed))}`);
			assert(!pushed.requests.some((request) => request.summary), "a summary call was made for a learned cut");
			// The cut sets its part aside inside the turn; the close that moves the conversation to the new file runs after it settles.
			await waitUntil(() => segmentsOf(room).length === before + 1 && recordOf(room).runtime.sessionFileRelPath !== fileBefore, "the segment closes when the turn ends");
			assert(!entriesOf(liveFile(room)).some((entry) => entry.type === "compaction"), "the seed holds a summary entry");
			// The meter on opening shows what the model reads now, never the size before the close.
			room.close();
			await room.connect();
			const meter = room.framesFrom(0).find((frame) => frame.type === "ready")?.contextHealth?.tokens;
			assert(typeof meter === "number" && meter < limit && meter > viewOf(room), `the meter reads ${meter} after the close (limit ${limit}, chat in view ${viewOf(room)})`);
			learnAll(room);
			rooms.gateway.answerChars = 0;
			const next = await room.say("the next message");
			assert(next.answer.includes("Answered:"), "the next message is answered");
			assert(shortenings(next).length === 0, `the next message started a shortening: ${JSON.stringify(shortenings(next))}`);
		} finally {
			delete rooms.gateway.windows["room-model"];
			rooms.gateway.answerChars = 0;
		}
	});

	/** A learned room whose chat sits just under the net, its record at the item cap: the turn that takes it past the net closes for storage at its end. */
	async function atCapUnderNet(name: string): Promise<SizeLimitRoom> {
		const room = await rooms.room(name, (id) => setOneChat(id, true));
		// The numbers come from the newest chat request, so the room asks once before they are read.
		await room.say(long(0));
		learnAll(room);
		for (let n = 1; viewOf(room) < numbersNow().net - 520; n += 1) {
			assert(n <= 40, `${name}: the view never neared the net`);
			await room.say(long(n));
			learnAll(room);
		}
		await padToCap(room);
		return room;
	}
	/** The record at the item cap, as a page saves it, so the next turn's end closes for storage. */
	async function padToCap(room: SizeLimitRoom): Promise<void> {
		const record = recordOf(room);
		const padding = Array.from({ length: SEGMENT_ITEM_LIMIT - record.items.length }, (_, i) => ({ kind: i % 2 ? "assistant" : "user", id: `${room.conversationId}-pad-${i}`, text: `earlier ${i}` }));
		const put = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`, "PUT", { state: "active", origin: "launcher", model: MODEL, items: [...padding, ...record.items] });
		assert(put.status === 200, `the padded record is saved: ${put.status}`);
	}
	/** Every session file of the conversation, the closed parts' first, then the live one. */
	const sessionFilesOf = (room: SizeLimitRoom) => [...segmentsOf(room).map((file) => path.join(rooms.roomDir(room.id), readClosedSegment(file)!.session.sessionFileRelPath)), liveFile(room)];
	/** The session files holding a message of hers with these words. */
	const filesWith = (room: SizeLimitRoom, words: string) => sessionFilesOf(room).filter((file) => entriesOf(file).some((entry) => entry.type === "message" && (entry as any).message.role === "user" && JSON.stringify((entry as any).message.content).includes(words)));
	const shortenings = (turn: Awaited<ReturnType<SizeLimitRoom["say"]>>) => turn.frames.filter((frame) => frame.event?.type === "compaction_start" || (frame.event?.type === "compaction_end" && frame.event.roomCut)).map((frame) => frame.event.reason);
	/** Her messages' words on a session file's path, root first, up to `upTo` or its last entry. */
	const userTextsOnPath = (file: string, upTo?: string): string[] => {
		const entries = entriesOf(file);
		const byId = new Map(entries.map((entry) => [entry.id, entry]));
		const texts: string[] = [];
		for (let at: SessionEntry | undefined = upTo ? byId.get(upTo) : entries.at(-1); at; at = at.parentId ? byId.get(at.parentId) : undefined) {
			if (at.type === "message" && (at as any).message.role === "user") texts.unshift(JSON.stringify((at as any).message.content));
		}
		return texts;
	};
	const customTypes = (file: string) => entriesOf(file).filter((entry) => entry.type === "custom").map((entry) => (entry as any).customType as string);

	await row("8 a close at a turn's end past the net: the next message is checked on the new file, which it shortens, and the closed part stays as it was", async () => {
		const room = await atCapUnderNet("Storage Close");
		const closedFile = liveFile(room);
		await room.say(`${long(90)} ${long(91)}`);
		await waitUntil(() => segmentsOf(room).length === 1, "the segment closes for storage when the turn ends");
		learnAll(room);
		assert(viewOf(room) >= numbersNow().net, `the new file is not past the net: ${viewOf(room)} of ${numbersNow().net}`);
		const closedBefore = fs.readFileSync(closedFile, "utf-8");
		const next = await room.say("the message after the close");
		assert(next.answer.includes("Answered:"), "the message after the close is answered");
		assert(JSON.stringify(shortenings(next)) === '["manual"]', `the message after the close shortened by ${JSON.stringify(shortenings(next))}`);
		await waitUntil(() => segmentsOf(room).length === 2, "the new file closes at the shortening");
		assert(fs.readFileSync(closedFile, "utf-8") === closedBefore, "the closed part's file was written");
		assert(JSON.stringify(filesWith(room, "the message after the close")) === JSON.stringify([liveFile(room)]), `her message is in ${JSON.stringify(filesWith(room, "the message after the close").map((file) => path.basename(file)))}`);
		// What the shortening kept, without what this message added since: in a window this small the room's state alone can fill the rest up to the net.
		const now = entriesOf(liveFile(room));
		const kept = chatInView(buildSessionContext(now.slice(0, now.findIndex((entry) => entry.type === "message" && JSON.stringify((entry as any).message.content).includes("the message after the close")))).messages as any);
		assert(kept > 0 && kept < numbersNow().net, `the chat the shortening kept is still past the net: ${kept} of ${numbersNow().net}`);
	});

	await row("9 a message sent the moment a turn that closes ends: checked and sent on the new file, once", async () => {
		const room = await atCapUnderNet("Message On Its Way");
		const closedFile = liveFile(room);
		const first = room.start(`${long(90)} ${long(91)}`);
		await waitUntil(() => room.framesFrom(first.frames).some((frame) => frame.event?.type === "agent_end"), "the turn that closes ends");
		const next = await room.ended(room.start("the message on its way"), "the message on its way");
		assert(next.answer.includes("Answered:"), "the message on its way is answered");
		assert(JSON.stringify(shortenings(next)) === '["manual"]', `the message on its way shortened by ${JSON.stringify(shortenings(next))}`);
		await waitUntil(() => segmentsOf(room).length === 2, "the storage close and the shortening's close");
		assert(!filesWith(room, "the message on its way").includes(closedFile), "her message is in the closed part");
		assert(JSON.stringify(filesWith(room, "the message on its way")) === JSON.stringify([liveFile(room)]), `her message is in ${JSON.stringify(filesWith(room, "the message on its way").map((file) => path.basename(file)))}`);
	});

	await row("10 a failed message going back right after a close at its turn's end: its offer settles in the new file, never in the closed part", async () => {
		const room = await rooms.room("Failed At The Cap", (id) => setOneChat(id, true));
		await room.say("hello");
		await padToCap(room);
		const closedFile = liveFile(room);
		const refusal = rooms.gateway.refusal;
		rooms.gateway.refusal = { status: 400, body: { error: { message: "The request was refused." } } };
		rooms.gateway.refuseChats = 1;
		try {
			const failed = await room.say("the message that fails");
			assert(!failed.answer.includes("Answered:"), "the message that fails is answered");
		} finally {
			rooms.gateway.refuseChats = 0;
			rooms.gateway.refusal = refusal;
		}
		await waitUntil(() => segmentsOf(room).length === 1, "the segment closes for storage when the turn ends");
		await waitUntil(() => customTypes(liveFile(room)).at(-1) === "failed-prompt-handed", "the offer settles in the new file");
		assert(customTypes(liveFile(room)).includes("failed-prompt-returned"), "the new file holds no step back");
		assert(!customTypes(closedFile).includes("failed-prompt-handed"), "the offer settled in the closed part");
	});

	await row("11 a close a kill left half done, past the net: her next message finishes it before any shortening, and every message stays where recall reads it", async () => {
		const room = await rooms.room("Half Done Close", (id) => setOneChat(id, true));
		// Past the net as the check after the finish's bind counts it, so her message shortens wherever the view lands.
		await untilPastNet(room, true, netAtFirstCheck);
		assert(viewOf(room) >= netAtFirstCheck(), `the view ${viewOf(room)} is short of the net the first check counts, ${netAtFirstCheck()}`);
		room.close();
		const numbersOf = (texts: string[]) => texts.map((text) => /message (\d+):/.exec(text)?.[1]).filter((n): n is string => !!n);
		const said = numbersOf(userTextsOnPath(liveFile(room)));
		const recordFile = path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`);
		const recordBefore = fs.readFileSync(recordFile, "utf-8");
		const closed = await withRoomSaveLock(room.id, () => closeLiveSegmentLocked(room.id, room.conversationId, { reason: "items" }));
		assert(closed, "nothing closed");
		// The kill came after the segment file: only it stays.
		fs.writeFileSync(recordFile, recordBefore);
		const seed = path.join(rooms.roomDir(room.id), closed.sessionFileRelPath);
		// A close for storage keeps the start text the record already named: the kill takes only what the close wrote.
		const wroteStartText = closed.bootPromptSnapshotRelPath !== JSON.parse(recordBefore).runtime.bootPromptSnapshotRelPath;
		for (const file of [seed, `${seed}.marks.json`, `${seed}.learned.json`, ...(wroteStartText ? [path.join(rooms.roomDir(room.id), closed.bootPromptSnapshotRelPath)] : [])]) fs.rmSync(file, { force: true });
		await room.connect();
		const turn = await room.say("after the half-done close");
		assert(turn.answer.includes("Answered:"), `the message is answered: ${JSON.stringify(turn.failures).slice(0, 300)}`);
		const read = new Set([...segmentsOf(room).flatMap((file) => { const segment = readClosedSegment(file)!; return numbersOf(userTextsOnPath(path.join(rooms.roomDir(room.id), segment.session.sessionFileRelPath), segment.session.stretchEndsAt)); }), ...numbersOf(userTextsOnPath(liveFile(room)))]);
		const lost = said.filter((n) => !read.has(n));
		assert(lost.length === 0, `messages no part reads: ${lost.join(", ")}`);
		assert(segmentsOf(room).length === 2, `${segmentsOf(room).length} segments: the finish and the shortening's close`);
	});

	await row("12 the same with a scheduled run next: the run finishes the close before it reads the file, and every message stays where recall reads it", async () => {
		const room = await rooms.room("Half Done Run", (id) => setOneChat(id, true));
		// Past the run's own net, which is lower than a chat's (fewer tools): read off a first run, as row 6 does.
		await room.say("hello");
		room.close();
		const first = await scheduledRun(room, "the first run of the half-done room");
		const runNet = numbersOfRequest(rooms.gateway.sent.slice(first).find((request) => request.messages.some((message) => message.text.includes("the first run of the half-done room")))!).net;
		await waitUntil(() => recordOf(room).items.some((item: any) => item.kind === "assistant" && String(item.text).includes("the first run of the half-done room")), "the first run lands");
		await room.connect();
		for (let n = 1; viewOf(room) < runNet; n += 1) {
			assert(n <= 60, "the view never reached the run's net");
			await room.say(long(n));
		}
		learnAll(room);
		room.close();
		const numbersOf = (texts: string[]) => texts.map((text) => /message (\d+):/.exec(text)?.[1]).filter((n): n is string => !!n);
		const said = numbersOf(userTextsOnPath(liveFile(room)));
		const recordFile = path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`);
		const recordBefore = fs.readFileSync(recordFile, "utf-8");
		const closed = await withRoomSaveLock(room.id, () => closeLiveSegmentLocked(room.id, room.conversationId, { reason: "items" }));
		assert(closed, "nothing closed");
		fs.writeFileSync(recordFile, recordBefore);
		const seed = path.join(rooms.roomDir(room.id), closed.sessionFileRelPath);
		// A close for storage keeps the start text the record already named: the kill takes only what the close wrote.
		const wroteStartText = closed.bootPromptSnapshotRelPath !== JSON.parse(recordBefore).runtime.bootPromptSnapshotRelPath;
		for (const file of [seed, `${seed}.marks.json`, `${seed}.learned.json`, ...(wroteStartText ? [path.join(rooms.roomDir(room.id), closed.bootPromptSnapshotRelPath)] : [])]) fs.rmSync(file, { force: true });
		await scheduledRun(room, "the run after the half-done close");
		await waitUntil(() => recordOf(room).items.some((item: any) => item.kind === "assistant" && String(item.text).includes("the run after the half-done close")), "the run lands", 60_000);
		await waitUntil(() => segmentsOf(room).length === 2 && recordOf(room).runtime.sessionFileRelPath.endsWith(".s000003.jsonl"), "the finish and the run's close", 60_000);
		const read = new Set([...segmentsOf(room).flatMap((file) => { const segment = readClosedSegment(file)!; return numbersOf(userTextsOnPath(path.join(rooms.roomDir(room.id), segment.session.sessionFileRelPath), segment.session.stretchEndsAt)); }), ...numbersOf(userTextsOnPath(liveFile(room)))]);
		const lost = said.filter((n) => !read.has(n));
		assert(lost.length === 0, `messages no part reads: ${lost.join(", ")}`);
	});

	await row("13 a scheduled run that shortens and then fails still closes its segment, with its start text rebuilt", async () => {
		const room = await rooms.room("Run Fails After Cut", (id) => setOneChat(id, true));
		await room.say("hello");
		room.close();
		const first = await scheduledRun(room, "the first run of the failing room");
		const runNet = numbersOfRequest(rooms.gateway.sent.slice(first).find((request) => request.messages.some((message) => message.text.includes("the first run of the failing room")))!).net;
		await waitUntil(() => recordOf(room).items.some((item: any) => item.kind === "assistant" && String(item.text).includes("the first run of the failing room")), "the first run lands");
		await room.connect();
		for (let n = 1; viewOf(room) < runNet; n += 1) {
			assert(n <= 60, "the view never reached the run's net");
			await room.say(long(n));
		}
		learnAll(room);
		room.close();
		const startTextBefore = recordOf(room).runtime.bootPromptSnapshotRelPath;
		const refusal = rooms.gateway.refusal;
		rooms.gateway.refusal = { status: 400, body: { error: { message: "The request was refused." } } };
		rooms.gateway.refuseChats = 1;
		try {
			await scheduledRun(room, "the run that fails");
			await waitUntil(() => recordOf(room).items.some((item: any) => item.kind === "system" && item.level === "error"), "the failed run's line lands", 60_000);
		} finally {
			rooms.gateway.refuseChats = 0;
			rooms.gateway.refusal = refusal;
		}
		// The segment file is written first and the record last: the close is done once the record names the new file.
		await waitUntil(() => segmentsOf(room).length === 1 && recordOf(room).runtime.sessionFileRelPath.endsWith(".s000002.jsonl"), "the failed run's segment closes", 60_000);
		assert(recordOf(room).runtime.bootPromptSnapshotRelPath !== startTextBefore, "the start text was not rebuilt");
	});

	await row("14 a summary still running when a turn ends at the item cap: the close waits for it, the summary is paid for once and goes on in the new file", async () => {
		rooms.gateway.windows["room-model"] = WINDOW;
		try {
			// Nothing learned: the runtime's own shortening at the turn's end asks for a summary.
			const room = await rooms.room("Summary Then Store", (id) => setOneChat(id, true));
			for (let n = 1; viewOf(room) < numbersNow().net - 1_200; n += 1) {
				assert(n <= 40, "the view never neared the net");
				await room.say(long(n));
			}
			await padToCap(room);
			const limit = WINDOW - 16_384;
			const read = rooms.gateway.requests.at(-1)!.tokens!;
			rooms.gateway.answerChars = 1_500 * 4;
			rooms.gateway.summaryDelayMs = 3_000;
			const summariesBefore = rooms.gateway.requests.filter((request) => request.summary).length;
			const before = segmentsOf(room).length;
			const pushed = await room.say(`the pushing message ${"every line of the spring order matters ".repeat(Math.floor(((limit - 700 - read) * 4) / 39))}`);
			assert(shortenings(pushed).includes("threshold"), `the pushing message's shortenings ${JSON.stringify(shortenings(pushed))}`);
			// One shortening: its summary, with the turn-prefix summary beside it where the cut falls inside a turn.
			const paid = rooms.gateway.requests.filter((request) => request.summary).length - summariesBefore;
			assert(paid === 1 || paid === 2, `the shortening made ${paid} summary calls`);
			await waitUntil(() => segmentsOf(room).length === before + 1, "the segment closes when the turn ends", 60_000);
			await waitUntil(() => entriesOf(liveFile(room)).some((entry) => entry.type === "compaction"), "the summary goes on in the new file", 30_000);
			rooms.gateway.summaryDelayMs = 0;
			rooms.gateway.answerChars = 0;
			const next = await room.say("the next message");
			assert(next.answer.includes("Answered:"), "the next message is answered");
			const summaries = rooms.gateway.requests.filter((request) => request.summary).length - summariesBefore;
			assert(summaries === paid, `${summaries - paid} more summary calls after the shortening's own`);
		} finally {
			delete rooms.gateway.windows["room-model"];
			rooms.gateway.answerChars = 0;
			rooms.gateway.summaryDelayMs = 0;
		}
	});
	/**
	 * A one-chat room with nothing learned, its view filled toward the runtime's limit, padded to the item cap when `cap`.
	 * For a scheduled run it is filled to within 2,500 tokens of the limit, and the run's long answer takes it past;
	 * nothing shortens at the net while nothing is learned.
	 */
	async function nearLimit(name: string, cap: boolean, forRun = false): Promise<SizeLimitRoom> {
		const room = await rooms.room(name, (id) => setOneChat(id, true));
		await room.say("hello");
		const near = () => (forRun ? rooms.gateway.requests.at(-1)!.tokens! >= WINDOW - 16_384 - 2_500 : viewOf(room) >= numbersNow().net - 1_200);
		for (let n = 1; !near(); n += 1) {
			assert(n <= 60, "the view never neared the limit");
			await room.say(long(n));
		}
		if (cap) await padToCap(room);
		return room;
	}
	/** Words that take the next request past the runtime's limit, from what the last request read. */
	const pushingWords = (label: string) => `${label} ${"every line of the spring order matters ".repeat(Math.floor(((WINDOW - 16_384 - 700 - rooms.gateway.requests.at(-1)!.tokens!) * 4) / 39))}`;
	/**
	 * A summary on the live file's path, and one summary written in all the conversation's files: a summary stranded in
	 * a closed part, or paid for again, is a second. Counted on disk, since one shortening that cuts inside a turn asks
	 * the model twice (the history and the turn's start).
	 */
	function summaryLiveOnce(room: SizeLimitRoom): void {
		const onPath = buildSessionContext(entriesOf(liveFile(room))).messages.some((message: any) => message.role === "compactionSummary");
		assert(onPath, "the live file's path carries no summary");
		const written = sessionFilesOf(room).flatMap((file) => entriesOf(file).filter((entry) => entry.type === "compaction" && (entry as { carried?: unknown }).carried !== true));
		assert(written.length === 1, `${written.length} summaries were written`);
	}
	const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
	/** Once the conversation has closed `count` parts: the segment file is written first and the record last, so the close is done once the record names the new file. */
	const closedParts = (room: SizeLimitRoom, count: number) => segmentsOf(room).length === count && recordOf(room).runtime.sessionFileRelPath.endsWith(`.s${String(count + 1).padStart(6, "0")}.jsonl`);

	await row("15 a summary that never comes when a turn ends at the item cap: it is stopped, the app keeps parts of the chat in its place, and the chat goes on in the new file with that, asked for once", async () => {
		rooms.gateway.windows["room-model"] = WINDOW;
		try {
			const room = await nearLimit("Summary Past Ceiling", true);
			rooms.gateway.answerChars = 1_500 * 4;
			rooms.gateway.summaryDelayMs = 20_000;
			const before = segmentsOf(room).length;
			const pushed = await room.say(pushingWords("the pushing message"));
			assert(shortenings(pushed).includes("threshold"), `the pushing message's shortenings ${JSON.stringify(shortenings(pushed))}`);
			const pushedAt = Date.now();
			await waitUntil(() => closedParts(room, before + 1), "the segment closes once the summary is given up", 300_000);
			// Past the held summary's answer: a summary the close did not stop would land now.
			await sleep(Math.max(0, pushedAt + 24_000 - Date.now()));
			summaryLiveOnce(room);
			const asked = rooms.gateway.requests.filter((request) => request.summary).length;
			rooms.gateway.summaryDelayMs = 0;
			rooms.gateway.answerChars = 0;
			// The next message asks for no other: the app's own shortening stands.
			// The page saves the answer, so it is read off the page's frames: an answer that ends, past the refusal.
			const nextFrom = room.start("the next message");
			await waitUntil(() => room.framesFrom(nextFrom.frames).some((frame) => frame.event?.type === "message_end" && frame.event.message?.role === "assistant" && frame.event.message.stopReason === "stop"), "the next message is answered", 90_000);
			assert(rooms.gateway.requests.filter((request) => request.summary).length === asked, "no summary is asked for again");
		} finally {
			delete rooms.gateway.windows["room-model"];
			rooms.gateway.answerChars = 0;
			rooms.gateway.summaryDelayMs = 0;
		}
	});

	for (const cap of [true, false]) {
		await row(`${cap ? "16" : "17"} a scheduled run whose summary runs past its end${cap ? " at the item cap" : ", no storage close due"}: the close waits for it, the summary is paid once and goes on in the new file`, async () => {
			rooms.gateway.windows["room-model"] = WINDOW;
			try {
				const room = await nearLimit(cap ? "Run Summary At Cap" : "Run Summary No Cap", false, true);
				// Padded once the page has gone: a page's leaving saves the record it holds.
				room.close();
				await room.settled("the page leaves");
				if (cap) await padToCap(room);
				// A long answer takes the run past the limit; its start text is shorter than the page's (fewer tools).
				rooms.gateway.answerChars = 8_000 * 4;
				rooms.gateway.summaryDelayMs = 3_000;
				const before = segmentsOf(room).length;
				const from = await scheduledRun(room, "the pushing run");
				await waitUntil(() => rooms.gateway.requests.slice(from).some((request) => request.summary), "the run's summary is asked for", 60_000);
				await waitUntil(() => closedParts(room, before + 1), "the segment closes after the run", 60_000);
				await waitUntil(() => entriesOf(liveFile(room)).some((entry) => entry.type === "compaction"), "the summary goes on in the new file", 30_000);
				summaryLiveOnce(room);
			} finally {
				delete rooms.gateway.windows["room-model"];
				rooms.gateway.answerChars = 0;
				rooms.gateway.summaryDelayMs = 0;
			}
		});
	}

	/**
	 * A message sent as the page sends it (App.tsx, `turn_running`): one the room takes none of yet (`next`, while the summary
	 * a departed page left is written) is kept and sent again once the room says it takes messages.
	 */
	const sayAsPage = async (room: SizeLimitRoom, text: string) => {
		const toldToWait = (frame: Record<string, any>) => frame.type === "error" && frame.code === "turn_running" && frame.next === true;
		for (let tries = 1; ; tries += 1) {
			const from = room.start(text);
			await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.event?.type === "agent_end" || toldToWait(frame)), `"${text}" is taken or told to wait`, 60_000);
			const refused = room.framesFrom(from.frames).findIndex(toldToWait);
			if (refused === -1) return room.ended(from, `"${text}"`);
			assert(tries < 3, `"${text}" was told to wait ${tries} times`);
			console.log(`  "${text}" was told to wait, and goes again once the room takes messages`);
			await waitUntil(() => room.framesFrom(from.frames + refused).some((frame) => frame.type === "room_takes_messages" && frame.now === true), `the room takes "${text}" again`, 60_000);
		}
	};

	for (const at of ["later", "at once"] as const) {
		await row(`${at === "later" ? "18" : "20"} a page that leaves while its summary runs, the next page ${at === "later" ? "sending later" : "opened and sending at once"}: her message is answered, one part closes, with one summary written`, async () => {
			rooms.gateway.windows["room-model"] = WINDOW;
			try {
				const room = await nearLimit(at === "later" ? "Leaves Mid Summary" : "Leaves And Returns", false);
				rooms.gateway.answerChars = 1_500 * 4;
				rooms.gateway.summaryDelayMs = 5_000;
				const before = segmentsOf(room).length;
				const from = room.start(pushingWords("the pushing message"));
				await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.event?.type === "compaction_start"), "the summary starts", 60_000);
				room.close();
				// Later: once the departed page's turn has wound down and the room reads settled.
				if (at === "later") await room.settled("the departed page's turn winds down", 60_000);
				rooms.gateway.summaryDelayMs = 0;
				rooms.gateway.answerChars = 0;
				await room.connect();
				const next = await sayAsPage(room, "the message after leaving");
				assert(next.answer.includes("Answered:"), "the message after leaving is answered");
				// The leave may stop the departed summary: then nothing is owed, and the part closes once this
				// message's own turn has written its summary, after the answer.
				await waitUntil(() => segmentsOf(room).length >= before + 1, "a part closes", 60_000);
				await room.settled("the close settles", 60_000);
				assert(segmentsOf(room).length === before + 1, `${segmentsOf(room).length - before} parts closed`);
				assert(userTextsOnPath(liveFile(room)).some((text) => text.includes("the message after leaving")), "the message after leaving is not on the new file's path");
				const onPath = userTextsOnPath(liveFile(room)).filter((text) => text.includes("the message after leaving")).length;
				assert(onPath === 1, `the message after leaving is on the conversation's path ${onPath} times`);
				summaryLiveOnce(room);
			} finally {
				delete rooms.gateway.windows["room-model"];
				rooms.gateway.answerChars = 0;
				rooms.gateway.summaryDelayMs = 0;
			}
		});
	}

	await row("19 a message sent while Remember reads a chat at the net: refused, and nothing is shortened or closed", async () => {
		const room = await rooms.room("Remember At Net", (id) => setOneChat(id, true));
		await untilPastNet(room, true);
		const file = liveFile(room);
		// Remember reads only what no learn took: the last turn is left unlearned for it, the cut stays learned.
		removeLearnedEntriesLocked(file, entriesOf(file).filter(takesWords).slice(-2).map((entry) => entry.id));
		const bytes = fs.readFileSync(file, "utf-8");
		const before = { record: recordOf(room).runtime.sessionFileRelPath, segments: segmentsOf(room).length };
		rooms.gateway.holdSummaries = true;
		try {
			const asked = rooms.gateway.requests.length;
			const started = await rooms.json(`/api/persistent-agents/${room.id}/checkpoint/propose`, "POST", { conversationId: room.conversationId, density: "standard", background: true });
			assert(started.status === 202, `Remember starts: ${started.status} ${JSON.stringify(started.body).slice(0, 300)}`);
			const progress = () => rooms.json(`/api/persistent-agents/${room.id}/checkpoint/progress?conversationId=${room.conversationId}`, "GET");
			await waitUntil(() => rooms.gateway.requests.slice(asked).some((request) => request.summary), "Remember asks its model", 60_000).catch(async (error) => {
				const result = await rooms.json(`/api/persistent-agents/${room.id}/checkpoint/result?conversationId=${room.conversationId}`, "GET");
				throw new Error(`${error instanceof Error ? error.message : error}: ${JSON.stringify((await progress()).body).slice(0, 400)} ${JSON.stringify(result.body).slice(0, 600)}`);
			});
			const from = room.start("a message while Remember reads");
			await waitUntil(() => room.framesFrom(from.frames).some((frame) => JSON.stringify(frame).includes("Remember is reading")), "the message is refused", 60_000);
			assert(fs.readFileSync(file, "utf-8") === bytes, "the session file changed");
			assert(recordOf(room).runtime.sessionFileRelPath === before.record, "the record moved to another file");
			assert(segmentsOf(room).length === before.segments, "a part closed");
			const cancelled = await rooms.json(`/api/persistent-agents/${room.id}/checkpoint/cancel`, "POST", { conversationId: room.conversationId });
			assert(cancelled.status < 300, `Remember is cancelled: ${cancelled.status}`);
		} finally {
			rooms.gateway.holdSummaries = false;
		}
	});
	await row("21 a scheduled run that starts while a departed page's end is under way: one part closes, the run's prompt is on the new file's path, and one summary is written", async () => {
		rooms.gateway.windows["room-model"] = WINDOW;
		try {
			const room = await nearLimit("Run Within Settle", false);
			rooms.gateway.answerChars = 1_500 * 4;
			rooms.gateway.summaryDelayMs = 8_000;
			const before = segmentsOf(room).length;
			const from = room.start(pushingWords("the pushing message"));
			await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.event?.type === "compaction_start"), "the summary starts", 60_000);
			room.close();
			rooms.gateway.answerChars = 0;
			await scheduledRun(room, "the run within a settle");
			await waitUntil(() => recordOf(room).items.some((item: any) => item.kind === "assistant" && String(item.text).includes("the run within a settle")), "the run lands", 60_000);
			rooms.gateway.summaryDelayMs = 0;
			// The leave may stop the departed summary before it is written. Then the run, whose start text is shorter, can fit the
			// window without one: no close is owed, and every message stays where the conversation goes on.
			if (!(await waitUntil(() => segmentsOf(room).length >= before + 1, "a part closes", 20_000).then(() => true, () => false))) {
				await room.settled("the run settles", 60_000);
				assert(segmentsOf(room).length === before && !entriesOf(liveFile(room)).some((entry) => entry.type === "compaction"), "a summary was written and no part closed for it");
				for (const words of ["the pushing message", "the run within a settle"]) assert(userTextsOnPath(liveFile(room)).filter((text) => text.includes(words)).length === 1, `"${words}" is not on the file's path once`);
				return;
			}
			await room.settled("the close settles", 60_000);
			assert(segmentsOf(room).length === before + 1, `${segmentsOf(room).length - before} parts closed`);
			assert(userTextsOnPath(liveFile(room)).some((text) => text.includes("the run within a settle")), "the run's prompt is not on the new file's path");
			summaryLiveOnce(room);
		} finally {
			delete rooms.gateway.windows["room-model"];
			rooms.gateway.answerChars = 0;
			rooms.gateway.summaryDelayMs = 0;
		}
	});

	/** A summary in the live file that no close has set aside, as the runtime writes it: what a stop between the two leaves. */
	function plantOwedSummary(room: SizeLimitRoom): void {
		const file = liveFile(room);
		const manager = SessionManager.open(file, path.dirname(file));
		const kept = [...manager.getBranch()].reverse().find((entry) => entry.type === "message" && (entry as any).message.role === "user")!;
		manager.appendCompaction("## Goal\nThe planted summary.", kept.id, 9_000);
	}

	await row("22 Remember reading a chat that owes a close from before: her message is refused and nothing moves; once Remember is cancelled, the part closes before her next message", async () => {
		const room = await rooms.room("Owed Under Remember", (id) => setOneChat(id, true));
		for (let n = 1; n <= 4; n += 1) await room.say(long(n));
		room.close();
		await room.settled("the page leaves");
		plantOwedSummary(room);
		await room.connect();
		const file = liveFile(room);
		const bytes = fs.readFileSync(file, "utf-8");
		const before = { record: recordOf(room).runtime.sessionFileRelPath, segments: segmentsOf(room).length };
		rooms.gateway.holdSummaries = true;
		try {
			const asked = rooms.gateway.requests.length;
			const started = await rooms.json(`/api/persistent-agents/${room.id}/checkpoint/propose`, "POST", { conversationId: room.conversationId, density: "standard", background: true });
			assert(started.status === 202, `Remember starts: ${started.status} ${JSON.stringify(started.body).slice(0, 300)}`);
			await waitUntil(() => rooms.gateway.requests.slice(asked).some((request) => request.summary), "Remember asks its model", 60_000);
			const from = room.start("a message while Remember reads");
			await waitUntil(() => room.framesFrom(from.frames).some((frame) => JSON.stringify(frame).includes("Remember is reading")), "the message is refused", 60_000);
			assert(fs.readFileSync(file, "utf-8") === bytes, "the session file changed");
			assert(recordOf(room).runtime.sessionFileRelPath === before.record, "the record moved to another file");
			assert(segmentsOf(room).length === before.segments, "a part closed");
			const cancelled = await rooms.json(`/api/persistent-agents/${room.id}/checkpoint/cancel`, "POST", { conversationId: room.conversationId, discard: true });
			assert(cancelled.status < 300, `Remember is cancelled: ${cancelled.status}`);
		} finally {
			rooms.gateway.holdSummaries = false;
		}
		const next = await room.say("the message after Remember");
		assert(next.answer.includes("Answered:"), "the message after Remember is answered");
		assert(segmentsOf(room).length === before.segments + 1, "the owed part did not close before her message");
		assert(userTextsOnPath(liveFile(room)).some((text) => text.includes("the message after Remember")), "her message is not on the new file's path");
	});

	await row("23 a chat that owes a close from before a stop, and a scheduled run next: the run closes the part before it reads, and runs on the new file", async () => {
		const room = await rooms.room("Owed Then Run", (id) => setOneChat(id, true));
		for (let n = 1; n <= 4; n += 1) await room.say(long(n));
		room.close();
		await room.settled("the page leaves");
		plantOwedSummary(room);
		const before = segmentsOf(room).length;
		await scheduledRun(room, "the run after a stop");
		await waitUntil(() => recordOf(room).items.some((item: any) => item.kind === "assistant" && String(item.text).includes("the run after a stop")), "the run lands", 60_000);
		assert(segmentsOf(room).length === before + 1, `${segmentsOf(room).length - before} parts closed`);
		assert(userTextsOnPath(liveFile(room)).some((text) => text.includes("the run after a stop")), "the run's prompt is not on the new file's path");
	});

	await row("24 a summary written before the room became one chat owes nothing: turning the switch on closes no part, and a summary written after does", async () => {
		const room = await rooms.room("Summary Before Switch", (id) => setOneChat(id, false));
		for (let n = 1; n <= 4; n += 1) await room.say(long(n));
		room.close();
		await room.settled("the page leaves");
		plantOwedSummary(room);
		await new Promise((resolve) => setTimeout(resolve, 20));
		setOneChat(room.id, true);
		await room.connect();
		await room.say("the first message as one chat");
		assert(segmentsOf(room).length === 0, "turning the switch on closed a part");
		room.close();
		await room.settled("the page leaves");
		plantOwedSummary(room);
		await room.connect();
		await room.say("the message after a new summary");
		assert(segmentsOf(room).length === 1, `${segmentsOf(room).length} parts closed after a summary written as one chat`);
	});

	/** The files under the scratch home that hold the code; a lock's temporary file may go between the listing and the read, and any other file that can't be read fails the row. */
	const filesHolding = (code: string): string[] => (fs.readdirSync(rooms.home, { recursive: true }) as string[]).filter((name) => {
		const file = path.join(rooms.home, String(name));
		try {
			return fs.statSync(file).isFile() && fs.readFileSync(file, "latin1").includes(code);
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return false;
			throw error;
		}
	});
	/** A one-chat room near the net whose first message, sent with its screen item as a page sends it, holds the code. */
	const nearNetWithCode = async (name: string, code: string, item: string): Promise<SizeLimitRoom> => {
		// Nothing learned: the runtime's own shortening at the answer's end asks for a summary.
		const room = await rooms.room(name, (id) => setOneChat(id, true));
		const sayShown = async (text: string, id: string) => {
			const said = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
			room.send({ type: "prompt", text, id, shown: { text, files: [] } });
			await room.ended(said, id);
		};
		await sayShown(`The order code is ${code}`, item);
		for (let n = 1; viewOf(room) < numbersNow().net - 1_200; n += 1) {
			assert(n <= 60, "the view never neared the net");
			await sayShown(long(n), `${item}_fill_${n}`);
		}
		assert(recordOf(room).items.some((entry: { id?: string }) => entry.id === item), "her message is in the live part");
		return room;
	};
	await row("29 a delete while the runtime writes a summary after an answer: refused until it is written, and then her message's words are in no file", async () => {
		rooms.gateway.windows["room-model"] = WINDOW;
		try {
			const room = await nearNetWithCode("Delete While Summary", "PD7001", "i_pd");
			rooms.gateway.summaryRepeats = /PD\d{4}/g;
			rooms.gateway.answerChars = 1_500 * 4;
			rooms.gateway.summaryDelayMs = 8_000;
			const from = room.start(pushingWords("the pushing message"));
			await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.event?.type === "compaction_start"), "the summary starts", 60_000);
			await room.settled("the answer ends", 60_000);
			assert(!room.framesFrom(from.frames).some((frame) => frame.event?.type === "compaction_end"), "the summary is still under way");
			const remove = () => rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/forget-messages`, "POST", { item: "i_pd", room: room.id });
			const refused = await remove();
			assert(refused.status === 409 && refused.body?.code === "answer_running", `refused while the summary is written, got ${refused.status} ${JSON.stringify(refused.body)}`);
			await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.event?.type === "compaction_end"), "the summary is written", 60_000);
			rooms.gateway.summaryDelayMs = 0;
			rooms.gateway.answerChars = 0;
			let last = "";
			await waitUntil(async () => {
				const answer = await remove();
				last = `${answer.status} ${JSON.stringify(answer.body)}`;
				return answer.status === 200;
			}, "the delete goes once the summary and its close are done", 60_000).catch((error: Error) => { throw new Error(`${error.message}; last answer ${last}`); });
			const holding = filesHolding("PD7001");
			assert(holding.length === 0, `PD7001 is still in ${holding.join(", ")}`);
		} finally {
			delete rooms.gateway.windows["room-model"];
			rooms.gateway.summaryRepeats = undefined;
			rooms.gateway.answerChars = 0;
			rooms.gateway.summaryDelayMs = 0;
		}
	});
	for (const left of ["while the answer runs", "after the answer"] as const) {
		const code = left === "while the answer runs" ? "PD7101" : "PD7201";
		await row(`${left === "while the answer runs" ? "30" : "31"} a delete while the summary after an answer is written, its page having left ${left}: refused with no page open and from a page opened again, until it is written, and then her message's words are in no file`, async () => {
			rooms.gateway.windows["room-model"] = WINDOW;
			const SUMMARY_MS = 20_000;
			try {
				const room = await nearNetWithCode(left === "while the answer runs" ? "Delete After Leaving" : "Delete After Leaving Later", code, "i_pl");
				rooms.gateway.summaryRepeats = /PD\d{4}/g;
				rooms.gateway.answerChars = 1_500 * 4;
				rooms.gateway.chatDelayMs = left === "while the answer runs" ? 3_000 : 0;
				rooms.gateway.summaryDelayMs = SUMMARY_MS;
				const from = room.start(pushingWords("the pushing message"));
				if (left === "while the answer runs") {
					await waitUntil(() => rooms.gateway.requests.slice(from.requests).some((request) => !request.summary), "the answer is asked for", 60_000);
					// The turn goes on without its page.
					room.close();
				}
				await waitUntil(() => rooms.gateway.requests.slice(from.requests).some((request) => request.summary), "the summary is asked for after the answer", 60_000);
				const summaryAsked = Date.now();
				rooms.gateway.chatDelayMs = 0;
				await room.settled("the answer ends", 60_000);
				// The page that saw the answer end leaves while its summary is written.
				if (left === "after the answer") room.close();
				const remove = () => rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/forget-messages`, "POST", { item: "i_pl", room: room.id });
				const withNoPage = await remove();
				assert(withNoPage.status === 409 && withNoPage.body?.code === "answer_running", `refused with no page open while the summary is written, got ${withNoPage.status} ${JSON.stringify(withNoPage.body)}`);
				await room.connect();
				const fromPage = await remove();
				assert(fromPage.status === 409 && fromPage.body?.code === "answer_running", `refused from a page opened again while the summary is written, got ${fromPage.status} ${JSON.stringify(fromPage.body)}`);
				assert(Date.now() - summaryAsked < SUMMARY_MS, "both deletes were asked while the summary was still being written");
				rooms.gateway.summaryDelayMs = 0;
				rooms.gateway.answerChars = 0;
				let last = "";
				await waitUntil(async () => {
					const answer = await remove();
					last = `${answer.status} ${JSON.stringify(answer.body)}`;
					return answer.status === 200;
				}, "the delete goes once the summary is written", 90_000).catch((error: Error) => { throw new Error(`${error.message}; last answer ${last}`); });
				const holding = filesHolding(code);
				assert(holding.length === 0, `${code} is still in ${holding.join(", ")}`);
			} finally {
				delete rooms.gateway.windows["room-model"];
				rooms.gateway.summaryRepeats = undefined;
				rooms.gateway.answerChars = 0;
				rooms.gateway.chatDelayMs = 0;
				rooms.gateway.summaryDelayMs = 0;
			}
		});
	}
	await row("32 a delete between the runtime's summary and the run it starts after it (its ask-again, a waiting message, a retry): refused until that run ends, and then her message's words are in no file", async () => {
		const { followRuns } = await import("../src/room-session-end.js");
		const { deleteMessages } = await import("../src/forget-messages.js");
		for (const [code, next] of [["PD7301", "ask-again"], ["PD7302", "waiting message"], ["PD7303", "retry"], ["PD7304", "nothing"]] as const) {
			const room = await rooms.room(`Delete Before ${next}`, (id) => setOneChat(id, true));
			// An item's id stays in the list of deleted ids, so it holds no code.
			const item = `i_pd_${next.replace(/[^a-z]/g, "_")}`;
			const said = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
			room.send({ type: "prompt", text: `The order code is ${code}`, id: item, shown: { text: `The order code is ${code}`, files: [] } });
			await room.ended(said, item);
			room.close();
			// The runtime's own session code for listening and telling, without a model, followed as the server follows a
			// room's session: one run has ended, its summary is written, and the run it starts next has not begun.
			const session = Object.create(AgentSession.prototype) as any;
			session._eventListeners = [];
			let queued = next === "waiting message";
			session.agent = { hasQueuedMessages: () => queued };
			followRuns(session, { agentId: room.id, conversationId: room.conversationId });
			session._emit({ type: "agent_start" });
			session._emit({ type: "agent_end", messages: [] });
			session._autoCompactionAbortController = new AbortController();
			session._emit({ type: "compaction_start", reason: next === "ask-again" ? "overflow" : "threshold" });
			session._autoCompactionAbortController = undefined;
			if (next === "retry") session._retryPromise = Promise.resolve();
			session._emit({ type: "compaction_end", reason: next === "ask-again" ? "overflow" : "threshold", result: { summary: "s", firstKeptEntryId: "x", tokensBefore: 1 }, aborted: false, willRetry: next === "ask-again" });
			queued = false;
			const remove = async () => {
				try {
					await deleteMessages(room.id, room.conversationId, { what: { item }, preview: false, room: room.id });
					return "deleted";
				} catch (error) {
					return String((error as { code?: string }).code ?? (error as Error).message);
				}
			};
			if (next !== "nothing") {
				const before = await remove();
				assert(before === "answer_running", `${next}: refused before the run it starts, got ${before}`);
				session._retryPromise = undefined;
				session._emit({ type: "agent_start" });
				const during = await remove();
				assert(during === "answer_running", `${next}: refused while that run goes, got ${during}`);
				session._emit({ type: "agent_end", messages: [] });
			}
			const after = await remove();
			assert(after === "deleted", `${next}: the delete goes ${next === "nothing" ? "when no run follows the summary" : "once that run has ended"}, got ${after}`);
			const holding = filesHolding(code);
			assert(holding.length === 0, `${next}: ${code} is still in ${holding.join(", ")}`);
		}
	});
	await row("33 the runtime's ask-again after its summary, held in its own hook past the ceiling: a delete is refused before the ceiling, and after it cancels that run first and goes; the run never starts and nothing is written after the delete", async () => {
		const { followRuns, OVERFLOW_RECOVERY_CEILING_MS } = await import("../src/room-session-end.js");
		const { deleteMessages } = await import("../src/forget-messages.js");
		const code = "PD7305";
		const room = await rooms.room("Delete Past Ceiling", (id) => setOneChat(id, true));
		const item = "i_pd_past_ceiling";
		const said = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
		room.send({ type: "prompt", text: `The order code is ${code}`, id: item, shown: { text: `The order code is ${code}`, files: [] } });
		await room.ended(said, item);
		room.close();
		// The runtime's own summary and the ask-again it starts after it (_runAutoCompaction), on a session followed as the
		// server follows a room's: with no model call, as an extension gives the summary, and the ask-again's hook held.
		const manager = SessionManager.inMemory();
		const answer = (text: string) => ({ role: "assistant", content: [{ type: "text", text }], api: "openai-completions", provider: "stand-in", model: "stand-in", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() });
		for (const text of ["an earlier message", "a later message"]) {
			manager.appendMessage({ role: "user", content: text, timestamp: Date.now() } as any);
			manager.appendMessage(answer(`an answer to ${text}`) as any);
		}
		let reachedHook = false;
		let releaseHook: (result: undefined) => void = () => {};
		const hook = new Promise<undefined>((resolve) => { releaseHook = resolve; });
		let started = false;
		const session = Object.create(AgentSession.prototype) as any;
		Object.assign(session, {
			_eventListeners: [],
			_stops: 0,
			_conversationTakeovers: 0,
			settingsManager: { getCompactionSettings: () => ({ enabled: true, reserveTokens: 1, keepRecentTokens: 1 }) },
			_modelRegistry: { getApiKeyAndHeaders: async () => ({ ok: true, apiKey: "stand-in" }) },
			sessionManager: manager,
			_extensionRunner: {
				hasHandlers: (type: string) => type === "session_before_compact",
				emit: async (event: any) => (event.type === "session_before_compact" ? { compaction: { summary: "the summary", firstKeptEntryId: event.preparation.firstKeptEntryId, tokensBefore: 1 } } : undefined),
				emitBeforeAgentStart: () => { reachedHook = true; return hook; },
			},
			agent: { state: { systemPrompt: "", tools: [], messages: [], model: { provider: "stand-in", id: "stand-in" } }, hasQueuedMessages: () => false, continue: async () => { started = true; }, abort: () => {}, waitForIdle: async () => {} },
		});
		followRuns(session, { agentId: room.id, conversationId: room.conversationId });
		session._emit({ type: "agent_start" });
		session._emit({ type: "agent_end", messages: [] });
		await session._runAutoCompaction("overflow", true);
		await waitUntil(() => reachedHook, "the ask-again waits in its hook", 10_000);
		const remove = async () => {
			try {
				await deleteMessages(room.id, room.conversationId, { what: { item }, preview: false, room: room.id });
				return "deleted";
			} catch (error) {
				return String((error as { code?: string }).code ?? (error as Error).message);
			}
		};
		const before = await remove();
		assert(before === "answer_running", `refused before the ceiling, got ${before}`);
		const written = manager.getEntries().length;
		const now = Date.now;
		Date.now = () => now() + OVERFLOW_RECOVERY_CEILING_MS + 1_000;
		let past: string;
		try {
			past = await remove();
		} finally {
			Date.now = now;
		}
		assert(past === "deleted", `past the ceiling the delete goes, got ${past}`);
		releaseHook(undefined);
		for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
		assert(!started, "the ask-again started after the delete");
		assert(manager.getEntries().length === written, `the session wrote ${manager.getEntries().length - written} entries after the delete`);
		const holding = filesHolding(code);
		assert(holding.length === 0, `${code} is still in ${holding.join(", ")}`);
	});
	await row("26 two ends of one session while its summary is written, as a page's leave makes them: both hear the summary end, and so does a listener after them", async () => {
		const { followRuns, settleSummary } = await import("../src/room-session-end.js");
		// The runtime's own session code for listening and telling, without a model: a summary under way, then its end.
		const session = Object.create(AgentSession.prototype) as any;
		session._eventListeners = [];
		session._autoCompactionAbortController = new AbortController();
		followRuns(session, { agentId: "two-ends", conversationId: "conv_two_ends" });
		const ended: string[] = [];
		const first = settleSummary(session).then(() => ended.push("first"));
		const second = settleSummary(session).then(() => ended.push("second"));
		await new Promise((resolve) => setImmediate(resolve));
		await new Promise((resolve) => setImmediate(resolve));
		let heardAfter = false;
		session.subscribe((event: { type: string }) => { if (event.type === "compaction_end") heardAfter = true; });
		session._autoCompactionAbortController = undefined;
		session._emit({ type: "compaction_end", reason: "threshold", result: undefined, aborted: false, willRetry: false });
		await Promise.race([Promise.all([first, second]), new Promise((resolve) => setTimeout(resolve, 2_000))]);
		assert(JSON.stringify(ended.sort()) === '["first","second"]', `the ends that heard the summary end: ${JSON.stringify(ended)}`);
		assert(heardAfter, "a listener after the two ends missed the summary end");
	});

	/**
	 * Whether the runtime's ask-again after its overflow shortening is on its way to the model: the refusal, its summary,
	 * then a chat request. Where the cut splits a turn the runtime summarises that turn's start in a second call, and where
	 * it falls depends on how far past the net the view lands, which the start text's size moves from one machine to another.
	 */
	const asksAgain = (from: { requests: number }) => /^refused,summary,(summary,)?chat$/.test(rooms.gateway.requests.slice(from.requests).map((request) => (request.summary ? "summary" : request.refused ? "refused" : "chat")).join());
	/** Whether an answer with these words has reached the page since `from`. */
	const answeredWith = (room: SizeLimitRoom, from: { frames: number }, words: string) => room.framesFrom(from.frames).some((frame) => frame.event?.type === "message_end" && frame.event.message?.role === "assistant" && JSON.stringify(frame.event.message.content ?? "").includes(words));

	await row("25 a message sent while the runtime asks again after its overflow shortening: the answer asked for again lands in the file the conversation goes on in, and the part closes after it", async () => {
		const room = await rooms.room("Message In Ask Again", (id) => setOneChat(id, true));
		await untilPastNet(room, false);
		rooms.gateway.refusal = TOO_LONG_FOR_MODEL;
		rooms.gateway.refuseChats = 1;
		rooms.gateway.chatDelayMs = 3_000;
		try {
			const from = room.start("refused then asked again");
			// The runtime's ask-again is on its way to the model once a chat request follows the summary.
			await waitUntil(() => asksAgain(from), "the runtime asks again after its summary", 60_000);
			room.start("a message while it asks again");
			await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.event?.type === "message_end" && frame.event.message?.role === "assistant" && JSON.stringify(frame.event.message?.content ?? "").includes("Answered:") && JSON.stringify(frame.event.message?.content ?? "").includes("refused then asked again")), "the answer asked for again", 60_000);
		} finally {
			rooms.gateway.refuseChats = 0;
			rooms.gateway.chatDelayMs = 0;
		}
		await waitUntil(() => segmentsOf(room).length === 1, "the part closes after the ask-again", 60_000);
		await room.settled("the room settles");
		const answers = buildSessionContext(entriesOf(liveFile(room))).messages.filter((message: any) => message.role === "assistant").map((message: any) => JSON.stringify(message.content));
		assert(answers.some((answer) => answer.includes("Answered:") && answer.includes("refused then asked again")), `the answer asked for again is not in the file the conversation goes on in: ${answers.length} answers there`);
		const after = await room.say("the message after the ask-again");
		assert(after.answer.includes("the message after the ask-again"), `the message after the ask-again is answered: ${JSON.stringify(after.answer).slice(0, 200)}`);
	});

	await row("28 a message sent with Memory off that the runtime asks again after its overflow shortening: the answer asked for again stays out of what learning and search read, also where Memory is turned on and a message sent meanwhile; what is said after that is read", async () => {
		for (const meanwhile of [false, true]) {
			const code = meanwhile ? "CODE-ASKED-6121" : "CODE-ASKED-6120";
			const room = await rooms.room(`Off Ask Again ${meanwhile}`, (id) => setOneChat(id, true));
			const memory = async (on: boolean) => {
				const flipped = await rooms.json(`/api/persistent-agents/${room.id}/memory-switch`, "PUT", { on });
				assert(flipped.status === 200 && flipped.body.on === on, `the switch moves to ${on}: ${flipped.status} ${JSON.stringify(flipped.body)}`);
			};
			const read = () => [liveFile(room), ...segmentsOf(room).map((file) => path.join(rooms.roomDir(room.id), readClosedSegment(file)!.session.sessionFileRelPath))]
				.map((file) => JSON.stringify(readSessionPathMessages(SessionManager.open(file, path.dirname(file))))).join("\n");
			// Short of the net, where the chat would be summed up before the message: only the model's own refusal shortens it.
			for (let n = 1, step = 0; n === 1 || viewOf(room) + step < numbersNow().net; n += 1) {
				const before = viewOf(room);
				await room.say(long(n));
				step = viewOf(room) - before;
			}
			await memory(false);
			rooms.gateway.refusal = TOO_LONG_FOR_MODEL;
			rooms.gateway.refuseChats = 1;
			rooms.gateway.chatDelayMs = 3_000;
			// Long enough to be the whole of what is kept, so all of the chat before it is there to be shortened.
			const from = room.start(`${"words that fill the window ".repeat(400)}off, asked again ${code}`);
			try {
				await waitUntil(() => asksAgain(from), "the runtime asks again after its summary", 60_000);
				if (meanwhile) {
					await room.settled("the turn ends while the runtime asks again");
					await memory(true);
					room.start("a message while it asks again");
				}
				await waitUntil(() => answeredWith(room, from, code), "the answer asked for again", 60_000);
				// The room is still answering then and hands the message back, to be sent as it says it takes messages: the page does that by itself.
				if (meanwhile && room.framesFrom(from.frames).some((frame) => frame.code === "turn_running" && frame.next === true)) {
					await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.type === "room_takes_messages" && frame.now === true), "the room takes messages again", 60_000);
					room.start("a message while it asks again");
				}
			} finally {
				rooms.gateway.refuseChats = 0;
				rooms.gateway.chatDelayMs = 0;
			}
			await waitUntil(() => segmentsOf(room).length === 1, "the part closes after the ask-again", 60_000);
			// The message sent meanwhile runs after the ask-again, and the room can show no turn in flight just before it starts.
			if (meanwhile) await waitUntil(() => answeredWith(room, from, "a message while it asks again"), "the message sent meanwhile is answered", 60_000);
			await room.settled("the room settles");
			assert(!read().includes(code), `${meanwhile ? "with a message meanwhile" : "alone"}: what was said while Memory was off is read after the close`);
			if (!meanwhile) await memory(true);
			const after = await room.say("said with Memory on again CODE-ON-6122");
			assert(after.answer.includes("CODE-ON-6122"), `the message after it is answered: ${JSON.stringify(after.answer).slice(0, 200)}`);
			assert(!read().includes(code), "what was said while Memory was off is read after a later message");
			assert(read().includes("CODE-ON-6122"), "what is said with Memory on again is read");
		}
	});

	await row("27 a room with a folder and more notes than the 32K model's start text holds: its notes are cut so the chat keeps its room, it reaches the net, shortens, and answers after", async () => {
		const room = await rooms.room("Many Notes", (id) => {
			setOneChat(id, true);
			const instance = createPersistentAgentInstance(id);
			fs.writeFileSync(instance.l1bCurrentPath(instance.readAgentJson()), manyNotesMemory(id), "utf-8");
		});
		await untilPastNet(room, true);
		// The stand-in model reads any length, so the numbers say what a real 32K model would: the chat has room.
		const numbers = numbersNow();
		const startText = startTextOf(rooms.gateway.sent.at(-1)!.messages);
		assert(startText.includes(MORE_NOTES_LINE), "the start text says more notes exist: its notes were cut");
		// A window this small has less than the floor with no note at all, and the room still shows a few.
		const shown = Math.ceil((startText.match(/^- note \d+:.*$/gm) ?? []).join("\n").length / 4);
		assert(numbers.chatRoom >= MARK_FLOOR || (shown > 0 && shown <= notesAlways(numbers.chatRoom + shown)), `the chat keeps its floor, or the notes take no more than the share they always have: ${shown} tokens of notes, ${JSON.stringify(numbers)}`);
		assert(numbers.chatRoom > 0 && numbers.net > 0, `the chat has room under the runtime's limit: ${JSON.stringify(numbers)}`);
		// So few long messages fill this small a chat that the tail it keeps can be all of it: one more long one leaves a part to cut.
		if (!nextCut(entriesOf(liveFile(room)), numbers.keptTail)) {
			await room.say(long(41));
			learnAll(room);
		}
		const turn = await room.say("the message after the shortening");
		assert(turn.answer.includes("Answered:"), `the message after the shortening is answered: ${JSON.stringify(turn.failures).slice(0, 400)}`);
		assert(segmentsOf(room).length === 1, `${segmentsOf(room).length} segments`);
		const rebuilt = startTextOf(rooms.gateway.sent.at(-1)!.messages);
		assert(rebuilt.includes(MORE_NOTES_LINE) && numbersNow().chatRoom === numbers.chatRoom, `the start text the close rebuilt is cut as before: ${JSON.stringify(numbersNow())}`);
		const after = await room.say("one more message");
		assert(after.answer.includes("Answered:"), `the message after that is answered: ${JSON.stringify(after.failures).slice(0, 400)}`);
	});
} finally {
	if (failures.length) console.error(rooms.output.join("").slice(-3000));
	await rooms.close();
}

if (failures.length) {
	console.log(`${SMOKE}: ${failures.length} failed: ${failures.join(", ")}`);
	process.exit(1);
}
console.log(`${SMOKE}: ok`);
process.exit(0);
