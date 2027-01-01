// Shortening at a pause, and the clock that says when a pause has begun (memory-pause.ts).
//
// The rules, each checked by hand:
//   - the pause table: 5 minutes unless the policy grants a longer cache, 30 on OpenAI's own address for a model
//     that charges for cache writes, longer only under PI_CACHE_RETENTION=long; an unreadable clock is never a pause;
//   - shorteningDue at a pause: due only with the view at the mark and the cut learned; the net stays a net, and
//     NET_CUTS_UNLEARNED both ways; the view counts what the model reads in full, twenty 50 KiB reads included;
//   - a summary at the net that failed waits for the next pause before it is paid for again;
//   - a cut holding a Try again's failed attempt and a scheduled run's prompt and steps counts as learned once every
//     message a learn takes is learned, and still shortens at the net.
// End to end, on a real server, rooms over their sockets and a counting stand-in model on a 32K window:
//   - with the view between the mark and the net and its learn saved, a message mid-burst is sent as it is; the
//     first message after the pause goes after the room's cut: no summary call, a part closed, and the page is told
//     no shortening started, only its end marked as the room's cut, so it shows no line and blocks no edit;
//   - the same chat with its cut not learned is not cut at the pause;
//   - a scheduled run after a pause shortens first by the same rules in its own session, starts no learn and
//     leaves the clock alone (on the desktop a run waits while a page has the room open);
//   - a message sent while a learn is still out is answered, never held behind it;
//   - with the room's own learn, the entries no learn reads (the room's state copies) never keep the room's cut at a
//     pause from being taken;
//   - a part a learn gives up on is skipped: never cut at a pause without a summary, never paid for again, and its
//     words reach the summary when the chat is shortened, which leaves a usage row for each summary call;
//   - the learn at the mark and the net on the same answer: the check, called by hand on the room's file, owes a
//     summary at the net only with netCutsUnlearned true (a real message can't carry it); with the default a message
//     at the net is answered at once, never waiting for the learn; the summary's size is measured.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { buildSessionContext, parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { assert, SizeLimitRooms, type SizeLimitRoom, startTextOf, summaryUsageOf, waitUntil, useScratchHome } from "./size-limit-setup.js";

const failures: string[] = [];
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
		failures.push(name);
	}
}

/** Small, so that a few messages fill it. The start text takes most of it: where that has grown until the view passes the net, give it more. */
const WINDOW = 34_000;
const rooms = new SizeLimitRooms({ contextWindow: WINDOW, settings: {} });
// The smoke writes through the app's own writers on the server's home: learned ids, and the pause clock.
useScratchHome(rooms.home);
const { addLearnedEntries, addSkippedEntries, readSkippedEntries, removeLearnedEntriesLocked } = await import("../src/room-learned-mark.js");
const { closedSegmentFiles, readClosedSegment } = await import("../src/room-segments.js");
const { roomNumbers, startTextTokens, chatInView, NET_CUTS_UNLEARNED } = await import("../src/room-shortening-numbers.js");
const { cutIsLearned, nextCut, nothingLeftToLearn, shorteningDue, shorteningDueForSession } = await import("../src/room-shortening.js");
const { roomTailOf } = await import("../src/room-session-settings.js");
const { leftOutOfLearning } = await import("../src/memory-learn.js");
const { addMarks } = await import("../src/room-segment-marks.js");
const pause = await import("../src/memory-pause.js");
const { asksForHour } = await import("../src/chat-cache.js");
const MODEL = { provider: "openai-compatible", model: "room-model" };

const recordOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
const liveFile = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath);
const entriesOf = (file: string): SessionEntry[] => parseSessionEntries(fs.readFileSync(file, "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const takesWords = (entry: SessionEntry) => entry.type === "message" || entry.type === "custom_message";
const segmentsOf = (room: SizeLimitRoom) => closedSegmentFiles(rooms.roomDir(room.id), room.conversationId);
const viewOf = (room: SizeLimitRoom) => chatInView(buildSessionContext(entriesOf(liveFile(room))).messages as any);
/** The room's numbers as the server reads them: the start text and tools of the newest chat request. */
const numbersNow = () => {
	const last = [...rooms.gateway.sent].reverse().find((_, at) => !rooms.gateway.requests[rooms.gateway.requests.length - 1 - at]!.summary)!;
	return roomNumbers({ ...MODEL, contextWindow: WINDOW }, startTextTokens(startTextOf(last.messages), last.tools));
};
const learnAll = (room: SizeLimitRoom) => {
	const files = [liveFile(room), ...segmentsOf(room).map((file) => path.join(rooms.roomDir(room.id), readClosedSegment(file)!.session.sessionFileRelPath))];
	for (const file of files) addLearnedEntries(file, entriesOf(file).filter(takesWords).map((entry) => entry.id));
};
const long = (n: number) => `message ${n}: ${"words that fill the window ".repeat(70)}`;
/** A small part of a long one: a start text that grows leaves less between the mark and the net, and a cut appears only a whole message at a time. */
const small = (n: number) => `message ${n}: ${"words that fill the window ".repeat(14)}`;
/**
 * Messages until the view is halfway from the mark to the net and a cut exists: on this small window the kept tail is
 * as long as the mark, so a view just at the mark leaves nothing to cut, and how far past it a whole turn is left to cut
 * moves with the start text's size.
 */
async function toTheMark(room: SizeLimitRoom): Promise<void> {
	const past = () => numbersNow().mark + (numbersNow().net - numbersNow().mark) / 2;
	// The numbers come from the room's own requests, so the first message goes before they are read.
	for (let n = 1; n === 1 || viewOf(room) < past() || !nextCut(entriesOf(liveFile(room)), numbersNow().keptTail); n += 1) {
		assert(n <= 80, "the view never reached the mark");
		await room.say(small(n));
	}
	assert(viewOf(room) < numbersNow().net, `the view passed the net: ${viewOf(room)} of ${numbersNow().net}`);
}
const numbersOfRequest = (request: (typeof rooms.gateway.sent)[number]) => roomNumbers({ ...MODEL, contextWindow: WINDOW }, startTextTokens(startTextOf(request.messages), request.tools));
/** A once-schedule due in a second, run to its end with no page open: the gateway's request count before it. */
async function scheduledRun(room: SizeLimitRoom, prompt: string): Promise<number> {
	const requests = rooms.gateway.requests.length;
	const job = await rooms.json(`/api/persistent-agents/${room.id}/schedules`, "POST", { name: prompt, type: "once", schedule: "+1s", prompt, enabled: true });
	assert(job.status === 200 || job.status === 201, `the schedule is made: ${job.status}`);
	await waitUntil(() => rooms.gateway.sent.slice(requests).some((request) => request.messages.some((message) => message.text.includes(prompt))), `the run of "${prompt}" asks the model`, 120_000);
	await room.settled(`the run of "${prompt}" ends`, 120_000);
	return requests;
}
const clockFile = (room: SizeLimitRoom) => path.join(rooms.roomDir(room.id), "runtime", "chat-calls", `${room.conversationId}.json`);
/** The chat's last call began `ago` milliseconds ago, as if no call had come since. */
function lastCallAgo(room: SizeLimitRoom, ago: number): void {
	const clock = JSON.parse(fs.readFileSync(clockFile(room), "utf-8"));
	fs.writeFileSync(clockFile(room), `${JSON.stringify({ ...clock, endedAt: new Date(Date.now() - ago).toISOString() })}\n`);
}
const shortenedFrames = (frames: Array<Record<string, any>>) => frames.filter((frame) => String(frame.event?.type ?? "").startsWith("compaction")).map((frame) => ({ type: frame.event.type, roomCut: frame.event.roomCut === true }));
const SIX_MINUTES = 6 * 60_000;

try {
	// --- The rules, by hand ------------------------------------------------------------------------------------------

	await row("1 the pause table: 5 minutes by default and with nothing cached; 30 on OpenAI's own address for a model that charges for cache writes, 5 on another address; longer only under PI_CACHE_RETENTION=long", () => {
		const life = (provider: string, cacheWrite: number, baseUrl?: string) => pause.chatCacheLifeMs({ provider, cost: { cacheWrite }, ...(baseUrl ? { baseUrl } : {}) });
		const before = process.env.PI_CACHE_RETENTION;
		try {
			delete process.env.PI_CACHE_RETENTION;
			assert(life("anthropic", 3.75) === 5 * 60_000, "Anthropic: 5 minutes");
			assert(life("openai-compatible", 0) === 5 * 60_000, "a gateway: 5 minutes");
			assert(life("openai", 1, "https://api.openai.com/v1") === 30 * 60_000, "OpenAI's own address, cache writes charged: 30 minutes");
			assert(life("openai", 1, "https://proxy.example/v1") === 5 * 60_000, "another address: 5 minutes");
			process.env.PI_CACHE_RETENTION = "long";
			assert(life("anthropic", 3.75) === 60 * 60_000, "long: an hour on Anthropic's own API");
		} finally {
			if (before === undefined) delete process.env.PI_CACHE_RETENTION;
			else process.env.PI_CACHE_RETENTION = before;
		}
	});

	await row("1b the pause keeps its own 5 minutes while the chat's cache is kept for an hour: the learn as it begins and the shortening don't wait for the hour", () => {
		const agentId = "clock-room";
		fs.mkdirSync(path.join(rooms.home, ".exxperts", "app", "personalized-agents", agentId, "runtime"), { recursive: true });
		const claude = { provider: "anthropic", id: "claude-opus-5-5", baseUrl: "https://api.anthropic.com", cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } };
		const at = Date.now();
		assert(asksForHour({ calls: [{ at, input: 0, cacheRead: 0, cacheWrite: 30_000, cacheWrite1h: 30_000 }], agedAt: at, hourKept: 30_000, hourKeptAt: at, owed: 0, fresh: 0, held: 0, swapWrite: 0, rewrite: 0, holdGrowth: 0, heldRead: 0 }, claude, at + 20 * 60_000), "the chat's cache is warm for the hour");
		pause.recordChatCall(agentId, "conv_hour", claude, new Date(at));
		assert(!pause.chatAtPause(agentId, "conv_hour", at + 5 * 60_000 - 1) && !pause.takePauseLearn(agentId, "conv_hour", at + 5 * 60_000 - 1), "no pause before 5 minutes");
		assert(pause.chatAtPause(agentId, "conv_hour", at + 5 * 60_000), "a pause at 5 minutes: the next message may shorten");
		assert(pause.takePauseLearn(agentId, "conv_hour", at + 5 * 60_000), "and the learn as it begins is asked for then");
	});

	await row("2 shorteningDue at a pause: due with the view at the mark and the cut learned; not with the cut unlearned or below the mark; the net stays a net, NET_CUTS_UNLEARNED both ways, the default read from step 6's constant", () => {
		const numbers = roomNumbers({ ...MODEL, contextWindow: 128_000 }, 5_000);
		const at = (view: number, cutLearned: boolean, atPause: boolean, netCutsUnlearned?: boolean) => shorteningDue({ view, numbers, cutLearned, atPause, ...(netCutsUnlearned === undefined ? {} : { netCutsUnlearned }) });
		assert(JSON.stringify(at(numbers.mark, true, true)) === JSON.stringify({ due: true, at: "pause", cutLearned: true }), "at the mark, learned, at a pause: due");
		assert(!at(numbers.mark, true, false).due, "at the mark, learned, mid-burst: not due");
		assert(!at(numbers.mark, false, true).due && !at(numbers.mark, false, true, true).due, "at the mark, unlearned, at a pause: not due, either answer");
		assert(!at(numbers.mark - 1, true, true).due, "below the mark: not due");
		assert(at(numbers.net, true, false).due, "at the net, learned: due mid-burst too");
		assert(at(numbers.net, false, false, true).due && !at(numbers.net, false, false, false).due, "at the net, unlearned: due only where NET_CUTS_UNLEARNED is true");
		assert(at(numbers.net, false, true).due === NET_CUTS_UNLEARNED, "the default is step 6's constant");
	});

	await row("3 the view counts in full: a chat holding twenty 50 KiB reads is at the net of a 128K model, by what the model reads", () => {
		const numbers = roomNumbers({ ...MODEL, contextWindow: 128_000 }, 5_000);
		const read = "x".repeat(50 * 1024);
		const messages: any[] = [{ role: "user", content: "read the twenty files", timestamp: 1 }];
		for (let n = 0; n < 20; n += 1) {
			messages.push({ role: "assistant", content: [{ type: "toolCall", id: `c${n}`, name: "read", arguments: { path: `f${n}.txt` } }], stopReason: "toolUse", timestamp: 1 });
			messages.push({ role: "toolResult", toolCallId: `c${n}`, toolName: "read", content: [{ type: "text", text: read }], isError: false, timestamp: 1 });
		}
		const view = chatInView(messages);
		assert(view >= 20 * 50 * 1024 / 4 * 0.9 && view >= numbers.net, `the view counts the reads: ${view} of a net of ${numbers.net}`);
		assert(shorteningDue({ view, numbers, cutLearned: true, atPause: false }).due, "so a learned cut is due there");
	});

	await row("4 a summary at the net that failed waits for the next pause: held until then, and a call after the pause drops the memo; an unreadable clock is never a pause", () => {
		const agentId = "clock-room";
		fs.mkdirSync(path.join(rooms.home, ".exxperts", "app", "personalized-agents", agentId, "runtime"), { recursive: true });
		const conversation = "conv_clock";
		const at = Date.now();
		const model = { provider: "openai-compatible", cost: { cacheWrite: 0 } };
		pause.recordChatCall(agentId, conversation, model, new Date(at));
		pause.noteNetSummaryFailed(agentId, conversation);
		assert(pause.netSummaryHeld(agentId, conversation, at + 60_000), "a minute later the failed summary is held");
		pause.recordChatCall(agentId, conversation, model, new Date(at + 2 * 60_000));
		assert(pause.netSummaryHeld(agentId, conversation, at + 3 * 60_000), "a call mid-burst keeps the memo");
		assert(!pause.netSummaryHeld(agentId, conversation, at + 2 * 60_000 + SIX_MINUTES), "once the pause has begun it may be tried again");
		pause.recordChatCall(agentId, conversation, model, new Date(at + 2 * 60_000 + SIX_MINUTES));
		assert(!pause.netSummaryHeld(agentId, conversation, at + 2 * 60_000 + SIX_MINUTES + 1), "and a call after the pause drops the memo");
		fs.writeFileSync(path.join(rooms.home, ".exxperts", "app", "personalized-agents", agentId, "runtime", "chat-calls", `${conversation}.json`), "{ not json");
		assert(pause.pauseBeginsAt(agentId, conversation) === undefined && !pause.chatAtPause(agentId, conversation, at + 24 * 60 * 60_000), "an unreadable clock is never a pause");
		assert(pause.chatAtPause(agentId, "conv_never_called"), "a chat no call has read is cached nowhere: a pause");
	});

	await row("4b a summary that fails on the first message after a pause keeps its memo through that message's own call until the next pause, and one in a chat no call was recorded for keeps it too", () => {
		const agentId = "clock-room";
		const model = { provider: "openai-compatible", cost: { cacheWrite: 0 } };
		const at = Date.now();
		pause.recordChatCall(agentId, "conv_after_pause", model, new Date(at));
		// The pause began five minutes after that call; the summary at the net fails at the first message after it.
		const failed = at + 10 * 60_000;
		pause.noteNetSummaryFailed(agentId, "conv_after_pause", new Date(failed));
		pause.recordChatCall(agentId, "conv_after_pause", model, new Date(failed + 1_000));
		assert(pause.netSummaryHeld(agentId, "conv_after_pause", failed + 60_000), "the message's own call keeps the memo: the next message mid-burst pays for no summary");
		assert(!pause.netSummaryHeld(agentId, "conv_after_pause", failed + 1_000 + SIX_MINUTES), "once the next pause has begun it may be tried again");
		// An answer that ran past the cache's life is no pause: the memo stays.
		pause.recordChatCall(agentId, "conv_long_answer", model, new Date(at));
		pause.noteNetSummaryFailed(agentId, "conv_long_answer", new Date(at + 4 * 60_000));
		pause.recordChatCall(agentId, "conv_long_answer", model, new Date(at + 8 * 60_000), new Date(at + 4 * 60_000 + 1_000));
		assert(pause.netSummaryHeld(agentId, "conv_long_answer", at + 9 * 60_000), "an answer that took long keeps the memo: no pause came between");
		pause.noteNetSummaryFailed(agentId, "conv_from_before", new Date(at));
		pause.recordChatCall(agentId, "conv_from_before", model, new Date(at + 1_000));
		assert(pause.netSummaryHeld(agentId, "conv_from_before", at + 60_000), "a chat with no call recorded before its failed summary keeps the memo too");
	});

	await row("10 a cut holding a Try again's failed attempt and a scheduled run's prompt and inner steps counts as learned once every message a learn takes is learned, so it never keeps a summary from being dropped; one message not learned, or marked, still counts it unlearned; and such a cut still shortens at the net, either answer", () => {
		const dir = fs.mkdtempSync(path.join(rooms.home, "cut-rule-"));
		const sessionFile = path.join(dir, "conv.jsonl");
		let n = 0;
		const message = (role: string, extra: Record<string, unknown> = {}) => ({ type: "message", id: `e${++n}`, parentId: null, timestamp: new Date(0).toISOString(), message: { role, content: [{ type: "text", text: `${role} ${n}` }], ...extra } }) as unknown as SessionEntry;
		const custom = (customType: string) => ({ type: "custom", id: `e${++n}`, parentId: null, timestamp: new Date(0).toISOString(), customType, data: {} }) as unknown as SessionEntry;
		const her = message("user");
		const failed = message("assistant", { stopReason: "error" });
		const answer = message("assistant", { stopReason: "stop" });
		const mark = custom("scheduled-prompt");
		const runPrompt = message("user");
		const step = message("assistant", { stopReason: "toolUse", content: [{ type: "toolCall", id: "call_1", name: "read", arguments: {} }] });
		const stepResult = message("toolResult", { toolCallId: "call_1" });
		const runAnswer = message("assistant", { stopReason: "stop" });
		const herAgain = message("user");
		const branch = [her, failed, answer, mark, runPrompt, step, stepResult, runAnswer, herAgain];
		const cut = branch.slice(0, 8);
		const leftOut = leftOutOfLearning(branch as any);
		assert([failed, runPrompt, step, stepResult].every((entry) => leftOut.has(entry.id)) && [her, answer, runAnswer, herAgain].every((entry) => !leftOut.has(entry.id)), `a learn never reads the failed attempt, the run's prompt or its steps, and reads the rest, got ${JSON.stringify([...leftOut])}`);
		const numbers = roomNumbers({ ...MODEL, contextWindow: 128_000 }, 5_000);
		addLearnedEntries(sessionFile, [her.id, answer.id]);
		assert(!cutIsLearned(sessionFile, cut, branch), "the run's answer not learned yet: the cut is not learned");
		addLearnedEntries(sessionFile, [runAnswer.id]);
		assert(cutIsLearned(sessionFile, cut, branch), "every message a learn takes is learned: the cut is learned, its failed attempt and the run's steps included");
		addSkippedEntries(sessionFile, [answer.id]);
		assert(!cutIsLearned(sessionFile, cut, branch), "an answer a learn gave up on is skipped: the cut is not learned");
		const skipped = shorteningDue({ view: numbers.net, numbers, cutLearned: cutIsLearned(sessionFile, cut, branch), atPause: true, netCutsUnlearned: false });
		assert(!skipped.due, "a skipped cut at the net, NET_CUTS_UNLEARNED false, while something may still be learned: not cut, it stays in view");
		assert(nothingLeftToLearn(sessionFile, cut, branch) && !nothingLeftToLearn(sessionFile, branch, branch), "no learn will take anything of the cut any more; her newest message is still to be learned");
		const settled = (view: number, atPause: boolean) => shorteningDue({ view, numbers, cutLearned: false, nothingToLearn: true, atPause, netCutsUnlearned: false });
		assert(settled(numbers.net, false).due && !settled(numbers.net - 1, true).due, "and such a cut is summarised at the net, never at a pause below it");
		assert(shorteningDue({ view: numbers.net, numbers, cutLearned: cutIsLearned(sessionFile, cut, branch), atPause: false, netCutsUnlearned: true }).due, "a skipped cut at the net, NET_CUTS_UNLEARNED true: cut, by a summary");
		removeLearnedEntriesLocked(sessionFile, [answer.id]);
		addLearnedEntries(sessionFile, [answer.id]);
		assert(cutIsLearned(sessionFile, cut, branch), "learned again after an edit, it is no longer skipped");
		addMarks(sessionFile, "learningOff", [step.id]);
		assert(!cutIsLearned(sessionFile, cut, branch), "a step sent while Memory was off is marked: the cut is not learned");
		for (const netCutsUnlearned of [true, false]) {
			const learned = shorteningDue({ view: numbers.net, numbers, cutLearned: true, atPause: false, netCutsUnlearned });
			assert(learned.due && learned.at === "net", `a learned cut of this kind shortens at the net with NET_CUTS_UNLEARNED ${netCutsUnlearned}`);
		}
		assert(shorteningDue({ view: numbers.net, numbers, cutLearned: false, atPause: false, netCutsUnlearned: true }).due, "a cut still unlearned is cut at the net where NET_CUTS_UNLEARNED is true");
	});

	// --- End to end -----------------------------------------------------------------------------------------------------

	await rooms.open();

	await row("5 the view at the mark and its learn saved: mid-burst her message goes as it is; after the pause it goes after the room's cut, no summary call, a part closed, and the page shows no line and blocks no edit", async () => {
		const room = await rooms.room("Pause Cut");
		await toTheMark(room);
		learnAll(room);
		const midBurst = await room.say("a message mid-burst");
		assert(midBurst.answer.includes("Answered:") && segmentsOf(room).length === 0 && shortenedFrames(midBurst.frames).length === 0, "mid-burst: nothing cut");
		learnAll(room);
		lastCallAgo(room, SIX_MINUTES);
		const before = liveFile(room);
		const viewBefore = viewOf(room);
		const after = await room.say("the first message after the pause");
		assert(after.answer.includes("Answered:"), "the message after the pause is answered");
		assert(!after.requests.some((request) => request.summary), "the room's cut made a summary call");
		assert(segmentsOf(room).length === 1 && liveFile(room) !== before, `a part closed and the chat goes on in a new file, got ${segmentsOf(room).length} parts`);
		assert(entriesOf(liveFile(room)).some((entry) => entry.type === "message" && JSON.stringify((entry as any).message.content).includes("the first message after the pause")), "her message lands after the cut");
		assert(JSON.stringify(shortenedFrames(after.frames)) === JSON.stringify([{ type: "compaction_end", roomCut: true }]), `the page is told only of the cut's end, marked the room's cut, got ${JSON.stringify(shortenedFrames(after.frames))}`);
		assert(viewOf(room) < viewBefore, `the cut shortened what the model reads: ${viewBefore} before, ${viewOf(room)} after`);
	});

	await row("6 the same chat with its cut not learned is not cut at a pause", async () => {
		const room = await rooms.room("Pause Unlearned");
		await toTheMark(room);
		lastCallAgo(room, SIX_MINUTES);
		const after = await room.say("the first message after the pause");
		assert(after.answer.includes("Answered:") && segmentsOf(room).length === 0 && shortenedFrames(after.frames).length === 0, "an unlearned cut is never taken at a pause");
	});

	await row("7 a scheduled run after a pause shortens first by the same rules, in its own session, reads the notes that took the cut part's place, starts no learn and leaves the clock alone", async () => {
		// On the desktop a run waits while a page has the room open (a shared server alone runs it through the live session).
		const room = await rooms.room("Pause Run");
		await room.say(long(1));
		room.close();
		await room.settled("the page leaves");
		// A run sends fewer tools than the page, so its mark and net are its own: read off a first run.
		const first = await scheduledRun(room, "the first scheduled prompt");
		const runNumbers = numbersOfRequest(rooms.gateway.sent.slice(first).find((request) => request.messages.some((message) => message.text.includes("the first scheduled prompt")))!);
		await room.connect();
		for (let n = 2; viewOf(room) < runNumbers.mark + (runNumbers.net - runNumbers.mark) / 2; n += 1) {
			assert(n <= 60, "the view never passed the run's mark");
			await room.say(long(n));
		}
		assert(viewOf(room) < runNumbers.net, `the view passed the run's net: ${viewOf(room)} of ${runNumbers.net}`);
		learnAll(room);
		// What a learn saved from the part the run cuts: the run's prompt reads memory as it stands, with the cut chat gone.
		const { addMemoryEntry } = await import("../src/memory-entries-api.js");
		const { withRoomSaveLock } = await import("../src/memory-commit.js");
		await withRoomSaveLock(room.id, () => addMemoryEntry(room.id, { kind: "fact", topic: "Depots", text: "NOTE-AFTER-CUT-5521 the depot is Trondheim." }));
		const { getPersistentAgentThread } = await import("../src/persistent-agent-threads.js");
		const { readPersistentAgentBootPromptSnapshot } = await import("../src/persistent-agent-conversation-model.js");
		const startTextNow = () => readPersistentAgentBootPromptSnapshot(room.id, getPersistentAgentThread(room.id, room.conversationId)!.runtime as any);
		const frozen = startTextNow();
		lastCallAgo(room, SIX_MINUTES);
		room.close();
		await room.settled("the page leaves");
		const clock = fs.readFileSync(clockFile(room), "utf-8");
		const learns = rooms.gateway.learnCalls.length;
		const parts = segmentsOf(room).length;
		const requests = await scheduledRun(room, "the scheduled prompt after a pause");
		assert(!rooms.gateway.requests.slice(requests).some((request) => request.summary), "the run made a summary call");
		assert(segmentsOf(room).length === parts + 1, `the run shortened first by the room's cut: ${segmentsOf(room).length - parts} parts closed`);
		assert(fs.readFileSync(clockFile(room), "utf-8") === clock, "the run left the clock alone");
		const asked = rooms.gateway.sent.slice(requests).find((request) => request.messages.some((message) => message.text.includes("the scheduled prompt after a pause")))!;
		const read = startTextOf(asked.messages);
		assert(read !== frozen && read === startTextNow(), "the run's prompt reads the start text the close wrote from memory as it stood, not the one from before the note");
		await new Promise((resolve) => setTimeout(resolve, 500));
		const readTheRun = rooms.gateway.learnCalls.slice(learns).filter((call) => call.body.includes("the scheduled prompt after a pause"));
		assert(readTheRun.length === 0, `the run started ${readTheRun.length} learns of its own`);
	});

	await row("8 a message sent while a learn is still out is answered, never held behind it", async () => {
		const room = await rooms.room("Learn Out");
		rooms.gateway.holdLearns = true;
		try {
			const learns = rooms.gateway.learnCalls.length;
			for (let n = 1; rooms.gateway.learnCalls.length === learns; n += 1) {
				assert(n <= 40, "no learn started");
				await room.say(long(n));
				await new Promise((resolve) => setTimeout(resolve, 200));
			}
			assert(rooms.gateway.heldLearns.length >= 1, "a learn is out");
			const next = await room.say("a message while the learn is out");
			assert(next.answer.includes("Answered:") && rooms.gateway.heldLearns.length >= 1, "her message is answered while the learn is still out");
		} finally {
			rooms.gateway.letLearnsGo();
		}
	});

	await row("9 with the room's own learn: the path holds the room's state copies, which no learn reads, and they never keep the room's cut at a pause from being taken", async () => {
		const room = await rooms.room("Pause Real Learns");
		rooms.gateway.answerLearns = true;
		try {
			for (let n = 1; n === 1 || viewOf(room) < numbersNow().mark + (numbersNow().net - numbersNow().mark) / 2 || !nextCut(entriesOf(liveFile(room)), numbersNow().keptTail); n += 1) {
				assert(n <= 80, "the view never passed the mark");
				await room.say(`FACT fact ${n} is kept. ${long(n)}`);
			}
			const { leftOutOfLearning, requestLearn } = await import("../src/memory-learn.js");
			const { readLearnedEntries } = await import("../src/room-learned-mark.js");
			const path = entriesOf(liveFile(room));
			const leftOut = leftOutOfLearning(path as any);
			assert(path.some((entry) => entry.type === "custom_message" && leftOut.has(entry.id)), "the path holds a state copy no learn reads");
			// A learn of everything said so far, as her Learn now asks; asked again while a learn at the mark, which leaves the
			// kept tail, still works or waits, since an ask for a conversation with a learn under way adds nothing.
			await waitUntil(() => {
				requestLearn(room.id, room.conversationId, "now");
				return path.filter(takesWords).every((entry) => readLearnedEntries(liveFile(room)).has(entry.id) || leftOut.has(entry.id));
			}, "a learn marks every entry it read", 180_000);
			const learned = readLearnedEntries(liveFile(room));
			assert(path.filter(takesWords).every((entry) => learned.has(entry.id) !== leftOut.has(entry.id)), "each entry is either learned or one no learn reads, never both");
			lastCallAgo(room, SIX_MINUTES);
			const parts = segmentsOf(room).length;
			const after = await room.say("the first message after the pause");
			assert(!after.requests.some((request) => request.summary) && segmentsOf(room).length === parts + 1, `the room's cut was taken with no summary call: ${segmentsOf(room).length - parts} parts closed`);
		} finally {
			rooms.gateway.answerLearns = false;
		}
	});

	await row("11 a learn that gives up on its part marks it skipped: a pause below the net pays for no summary of it, a later learn never pays for it again, and at the net a summary takes its words", async () => {
		const room = await rooms.room("Skipped Part");
		const word = (n: number) => `skipword${n}x`;
		const learnsBefore = rooms.gateway.learnCalls.length;
		rooms.gateway.learnsFail = true;
		try {
			for (let n = 1; n === 1 || viewOf(room) < numbersNow().mark + (numbersNow().net - numbersNow().mark) / 2 || !nextCut(entriesOf(liveFile(room)), numbersNow().keptTail); n += 1) {
				assert(n <= 80, "the view never passed the mark");
				await room.say(`${word(n)} ${long(n)}`);
			}
			// Learning counts a message a little smaller than the view does, so on some start texts everything still lies in
			// its kept tail here, and its learn at the mark begins one message later.
			const learnBegan = () => rooms.gateway.learnCalls.length > learnsBefore;
			await waitUntil(learnBegan, "a learn begins", 5_000).catch(() => room.say(`${word(41)} ${long(41)}`));
			const { leftOutOfLearning, requestLearn } = await import("../src/memory-learn.js");
			const { readLearnedEntries } = await import("../src/room-learned-mark.js");
			const path = entriesOf(liveFile(room));
			const leftOut = leftOutOfLearning(path as any);
			// The server starts a learn of its own at the mark. It ends first: this process has its own queue, so a learn asked
			// for here would run beside it, and the server's late calls would count as the later learn's.
			await waitUntil(() => readSkippedEntries(liveFile(room)).size > 0, "the room's own learn at the mark gives up", 180_000);
			await waitUntil(() => {
				requestLearn(room.id, room.conversationId, "now");
				return path.filter(takesWords).every((entry) => readLearnedEntries(liveFile(room)).has(entry.id) || leftOut.has(entry.id));
			}, "the learn gives up on every part", 180_000);
			const skipped = readSkippedEntries(liveFile(room));
			const learned = readLearnedEntries(liveFile(room));
			assert(path.filter(takesWords).filter((entry) => !leftOut.has(entry.id)).every((entry) => skipped.has(entry.id) && learned.has(entry.id)), "every entry the learn gave up on is skipped and learned");

			// A later learn reads only what came after: the skipped part is never paid for again.
			const calls = rooms.gateway.learnCalls.length;
			const giveUpAt = rooms.gateway.requests.length;
			const partsBefore = segmentsOf(room).length;
			const summariesOfIt = () => rooms.gateway.requests.slice(giveUpAt).filter((request, at) => request.summary && rooms.gateway.sent[giveUpAt + at]!.messages.some((message) => message.text.includes(word(1)))).length;
			const later = await room.say("a later message after the learn gave up");
			assert(later.failures.length === 0, "the later message is answered");
			const laterIds = entriesOf(liveFile(room)).slice(path.length).filter(takesWords).filter((entry) => entry.type === "message").map((entry) => entry.id);
			await waitUntil(() => {
				requestLearn(room.id, room.conversationId, "now");
				return laterIds.every((id) => readLearnedEntries(liveFile(room)).has(id));
			}, "the later learn ends", 180_000);
			const paidAgain = rooms.gateway.learnCalls.slice(calls).filter((call) => call.body.includes(word(1)));
			assert(rooms.gateway.learnCalls.length > calls && paidAgain.length === 0, `the later learn asks only for what came after, got ${rooms.gateway.learnCalls.length - calls} calls, ${paidAgain.length} with the skipped part`);

			// In a window this small the messages above can have reached the net already, which has it summarised at once.
			lastCallAgo(room, SIX_MINUTES);
			if (summariesOfIt() === 0 && viewOf(room) < numbersNow().net) {
				const after = await room.say("the first message after the pause");
				assert(segmentsOf(room).length === partsBefore && !after.requests.some((request) => request.summary), "at the pause the skipped part is not cut: no part closed, no summary");
				assert(after.requests.some((request) => !request.summary && rooms.gateway.sent[rooms.gateway.requests.indexOf(request)]?.messages.some((message) => message.text.includes(word(1)))), "the model still reads the skipped part");
			}

			// On until the chat is shortened: at the net, or at the model's own limit (refused past its window, as a
			// provider does), it is summarised, since no learn will ever take that part. What the skipped part said goes into the summary.
			rooms.gateway.windows[MODEL.model] = WINDOW;
			for (let n = 100; summariesOfIt() === 0; n += 1) {
				assert(n <= 160, "the chat was never shortened");
				await room.say(long(n));
				assert(segmentsOf(room).length === partsBefore || summariesOfIt() > 0, "the skipped part left the chat with no summary");
			}
			// The room's own summaries are spent like a learn call: a usage row each, with the provider's numbers.
			const summaries = rooms.gateway.requests.slice(giveUpAt).filter((request) => request.summary).length;
			const spent = await summaryUsageOf(room.id);
			assert(spent.length === summaries && spent.every((usage) => usage.kind === "upkeep" && usage.input > 0 && usage.output > 0), `a usage row for each of the room's ${summaries} summary calls, got ${JSON.stringify(spent)}`);
		} finally {
			rooms.gateway.learnsFail = false;
			delete rooms.gateway.windows[MODEL.model];
		}
	});

	await row("12 the learn at the mark and the net on the same answer: by hand the check says a summary is due at the net only with netCutsUnlearned true, and a real message there goes at once, never waiting for the learn; the summary's size is measured", async () => {
		const room = await rooms.room("Net While Learning");
		rooms.gateway.holdLearns = true;
		try {
			// The learn at the mark goes out and is held; the chat goes on until the view is at the net.
			// The view counts the room's state too, which nothing learns: in a window this small it can reach the net a message before
			// what was said reaches the mark. A learn goes out just after its answer, so each answer past the net is given a moment.
			const learnIsOut = () => waitUntil(() => rooms.gateway.heldLearns.length >= 1, "the learn at the mark is out", 3_000).then(() => true, () => false);
			for (let n = 1; n === 1 || viewOf(room) < numbersNow().net || !(await learnIsOut()); n += 1) {
				assert(n <= 60, "the view never reached the net, or the learn at the mark never went out");
				await room.say(long(n));
			}
			// The check before a message, called by hand on the room's own file: a real message can't carry netCutsUnlearned.
			const last = [...rooms.gateway.sent].reverse().find((_, at) => !rooms.gateway.requests[rooms.gateway.requests.length - 1 - at]!.summary)!;
			const branch = entriesOf(liveFile(room));
			const session = { model: { provider: MODEL.provider, id: MODEL.model, contextWindow: WINDOW }, systemPrompt: startTextOf(last.messages), state: { tools: last.tools ?? [] }, messages: buildSessionContext(branch).messages as any, sessionManager: { getBranch: () => branch }, settingsManager: { getCompactionSettings: () => ({ keepRecentTokens: roomTailOf(session) ?? numbersNow().keptTail }) } };
			const unlearned = shorteningDueForSession(session as any, liveFile(room), { netCutsUnlearned: true });
			assert(unlearned.due && unlearned.at === "net" && !unlearned.cutLearned, `with netCutsUnlearned true a summary is due at the net, got ${JSON.stringify(unlearned)}`);
			assert(!shorteningDueForSession(session as any, liveFile(room), { netCutsUnlearned: false }).due, "with netCutsUnlearned false nothing is due while the cut is unlearned");
			assert(NET_CUTS_UNLEARNED === false, "the default is the owner's answer: no summary pays for an unlearned cut at the net");
			// What that summary would read: the cut, with the turn it splits, measured on this window.
			const cut = nextCut(branch, session.settingsManager.getCompactionSettings().keepRecentTokens)!;
			const cutTokens = chatInView(buildSessionContext(cut.entries).messages as any);
			console.log(`  measured  on a ${WINDOW}-token window: the summary at the net would read ${cutTokens} tokens of chat (net ${numbersNow().net}, kept tail ${session.settingsManager.getCompactionSettings().keepRecentTokens})`);
			assert(cutTokens > 0, "the summary would read something");
			// A real message at the net, with the default: answered at once, while the learn is still out; no summary, no part closed.
			const parts = segmentsOf(room).length;
			const began = Date.now();
			const next = await room.say("a message at the net while the learn at the mark is out");
			const waited = Date.now() - began;
			assert(next.answer.includes("Answered:") && rooms.gateway.heldLearns.length >= 1, "her message is answered while the learn is still out");
			assert(!next.requests.some((request) => request.summary) && segmentsOf(room).length === parts, "no summary and no cut: an unlearned cut is not paid for at the net");
			console.log(`  measured  her message at the net was answered in ${waited} ms with the learn still out`);
		} finally {
			rooms.gateway.letLearnsGo();
		}
	});
} finally {
	await rooms.close();
}

if (failures.length > 0) {
	console.log(`memory-shortening-smoke: ${failures.length} failed: ${failures.join(", ")}`);
	process.exit(1);
}
console.log("memory-shortening-smoke passed");
process.exit(0);
