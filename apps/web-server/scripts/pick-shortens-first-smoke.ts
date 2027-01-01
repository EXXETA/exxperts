// A pick in a one-chat room that the chat doesn't fit: the room shortens the chat for the picked model first, then
// switches (room-thread-routes.ts, the switch route; room-socket.ts, shortenForPick). End to end on a real server,
// rooms over their sockets, and a counting stand-in model:
// - with the part to cut learned, a 272K and a 128K pick from a 1M model, on both estimate factors (1, and Claude's
//   1.6): the room ends on the picked model, the chat cut as the room's own cut is (no model call, no summary, the
//   page told no shortening started and its end marked as the room's cut, a part closed), to what fits the pick;
// - a 48K pick cuts to the 48K model's kept tail, not the 1M model's;
// - with model switches just before the newest messages, or before each of them, the pick's one summary keeps whole
//   turns and takes over; a newest turn too long to keep whole is split, its start summarised in a second call;
// - in a room with 80,000 of memory, a 100K model the list offers takes over, on the start text it would start with,
//   and where its summary leaves more than the 100K model's room holds, the pick is refused in a true sentence and the
//   model it stays on keeps every note; an empty or short chat there goes over whole, with no model call, and an
//   ordinary room whose chat fits closes no part;
// - the calls a pick makes (the row the project owner reads): none when the chat fits, the learn's alone when the room
//   can learn, one summary when it can't, two only when the newest turn itself must be split;
// - with the part to cut not learned and Memory on: the pick learns first, with no more learn calls than a twin
//   room's learn after one more answer, then cuts as above, with no summary;
// - where that learn can't learn it (its calls refused, Memory off): one summary on the model being left, then the
//   switch; a summary that fails leaves the room on its model, the chat whole, in a true sentence;
// - a message sent while the pick gets ready is answered once, after the switch, by the picked model;
// - a Stop (while it learns, and while it summarises), a reload, a second pick and a server stop each leave the room
//   on one model with one whole chat, which answers the next message;
// - a Forget while the pick's summary is on its way leaves no copy of the chat or its summary; a message sent after a
//   reload while the pick learns stays in the chat the model reads;
// - a shared server refuses the pick as on main, its list's row as on main, nothing cut;
// - a scheduled run's module, which writes its summaries' usage rows, loads without the server's own module
//   (server-app.ts), as a shared server's smokes load it before the server's settings are ready.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSessionContext, parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { assert, memoryFileOf, SizeLimitRooms, type SizeLimitRoom, startTextOf, summaryUsageOf, useScratchHome, waitUntil } from "./size-limit-setup.js";

const failures: string[] = [];
/** `PICK_ROWS`: run only the rows whose names hold one of its |-separated words. */
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	if (process.env.PICK_ROWS && !process.env.PICK_ROWS.split("|").some((word) => name.includes(word))) return;
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
		failures.push(name);
	}
}

const PROVIDER = "openai-compatible";
// The room model is the 1M one counted 1:1; the "claude-" ids are counted with Claude's factor, as the real ones are.
const PICKS = [
	{ id: "claude-big-1m", contextWindow: 1_000_000 },
	{ id: "pick-272k", contextWindow: 272_000 },
	{ id: "pick-128k", contextWindow: 128_000 },
	{ id: "claude-pick-272k", contextWindow: 272_000 },
	{ id: "claude-pick-128k", contextWindow: 128_000 },
	{ id: "pick-48k", contextWindow: 49_152 },
	{ id: "pick-100k", contextWindow: 100_000 },
	{ id: "pick-272k", contextWindow: 272_000 },
];
// The runtime's own kept tail (settings: {}), so the 1M model keeps 20,000 and a small pick its own.
const rooms = new SizeLimitRooms({ contextWindow: 1_000_000, models: PICKS, settings: {} });
useScratchHome(rooms.home);
const { addLearnedEntries } = await import("../src/room-learned-mark.js");
const { closedSegmentFiles } = await import("../src/room-segments.js");
const { roomNumbers, startTextTokens, chatInView } = await import("../src/room-shortening-numbers.js");
const { cutIsLearned, nextCut } = await import("../src/room-shortening.js");
const { BRIEF_HEADING } = await import("../src/summary-writers.js");
const { roomTailOf } = await import("../src/room-session-settings.js");
const { createPersistentAgentInstance } = await import("../src/persistent-agents.js");
const { writePersistentRoomMaintenanceSettings } = await import("../src/persistent-room-maintenance-settings.js");

const recordOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
const liveFile = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath);
const entriesOf = (file: string): SessionEntry[] => parseSessionEntries(fs.readFileSync(file, "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const takesWords = (entry: SessionEntry) => entry.type === "message" || entry.type === "custom_message";
const viewOf = (room: SizeLimitRoom) => chatInView(buildSessionContext(entriesOf(liveFile(room))).messages as any);
const learnAll = (room: SizeLimitRoom) => addLearnedEntries(liveFile(room), entriesOf(liveFile(room)).filter(takesWords).map((entry) => entry.id));
/** The start text and tools of the room's newest chat request, as the server counts them. */
const startTextNow = () => {
	const last = [...rooms.gateway.sent].reverse().find((_, at) => !rooms.gateway.requests[rooms.gateway.requests.length - 1 - at]!.summary)!;
	return startTextTokens(startTextOf(last.messages), last.tools);
};
const switchTo = (room: SizeLimitRoom, model: string) => rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/switch-model`, "POST", { provider: PROVIDER, model });
const optionOf = async (room: SizeLimitRoom, model: string) => {
	const read = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/model-options`);
	assert(read.status === 200, `the panel's read answers, got ${read.status}`);
	return (read.body.models as any[]).find((option) => option.model === model);
};
const message = (n: number, tokens: number) => `message ${n}: ${"we went over the supplier's terms once more and wrote down who owns each step ".repeat(Math.ceil(tokens / 20))}`;
/** Messages of about `tokens` each (15,000 by default) until the chat no longer fits `pick`. */
async function outgrow(room: SizeLimitRoom, pick: string, tokens = 15_000): Promise<void> {
	for (let n = 1; (await optionOf(room, pick)).fits; n += 1) {
		assert(n <= 30, `the chat never outgrew ${pick}`);
		const turn = await room.say(message(n, tokens));
		assert(turn.failures.length === 0, `message ${n} is answered, got ${JSON.stringify(turn.failures)}`);
	}
	const option = await optionOf(room, pick);
	assert(option.fits === false && option.freshFits === true, `the chat no longer fits ${pick} while a new conversation would, got ${JSON.stringify(option)}`);
}

await row("a scheduled run's module loads without the server's own module: the server's token is never asked for", () => {
	// server-app.ts asks the registered hooks for the token as it loads; the hook here says so instead of answering.
	const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
	const url = (file: string) => JSON.stringify(pathToFileURL(path.join(src, file)).href);
	const script = [
		`import { registerServerHooks } from ${url("server-hooks.ts")};`,
		`registerServerHooks({ authToken: () => { throw new Error("server-app.ts loaded"); } });`,
		`await import(${url("scheduled-prompt-background-execution.ts")});`,
		`await import(${url("persistent-room-background-execution.ts")});`,
		`console.log("loaded");`,
	].join("\n");
	const child = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: path.resolve(src, "..", "..", ".."), encoding: "utf-8", env: process.env, timeout: 120_000 });
	assert(child.status === 0 && child.stdout.trim() === "loaded", `the modules load without server-app.ts, got exit ${child.status}: ${(child.stderr || child.stdout).slice(-800)}`);
});

try {
	await rooms.open();

	for (const [from, pick] of [["room-model", "pick-272k"], ["room-model", "pick-128k"], ["claude-big-1m", "claude-pick-272k"], ["claude-big-1m", "claude-pick-128k"], ["room-model", "pick-48k"]] as const) {
		await row(`learned: a ${pick} pick from ${from} shortens the chat as the room's own cut, to ${pick}'s numbers, and switches with no model call`, async () => {
			const room = await rooms.room(`Pick ${pick}`, undefined, from);
			await outgrow(room, pick, pick === "pick-48k" ? 3_000 : 15_000);
			learnAll(room);
			const pickWindow = PICKS.find((model) => model.id === pick)!.contextWindow;
			const startText = startTextNow();
			const pickNumbers = roomNumbers({ provider: PROVIDER, model: pick, contextWindow: pickWindow }, startText);
			// The cut the picked model's tail gives: the room's tail where it gives one, else the runtime's own.
			const tail = roomTailOf({ model: { provider: PROVIDER, id: pick, contextWindow: pickWindow }, systemPrompt: "", state: { tools: [] } } as any) === null ? 20_000 : pickNumbers.keptTail;
			const before = entriesOf(liveFile(room));
			const expected = nextCut(before, tail);
			assert(expected, "the picked model's tail cuts something");
			if (pick === "pick-48k") {
				const ownTail = nextCut(before, 20_000);
				assert(pickNumbers.roomGivesTail && ownTail?.firstKeptEntryId !== expected.firstKeptEntryId, `the 48K model's tail (${pickNumbers.keptTail}) keeps less than the 1M model's: the row tells them apart`);
			}
			const parts = closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).length;
			const requests = rooms.gateway.requests.length;
			const frames = room.framesFrom(0).length;
			const switched = await switchTo(room, pick);
			assert(switched.status === 200 && switched.body?.model?.model === pick, `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body)}`);
			assert(recordOf(room).model.model === pick, `the conversation runs on ${pick}`);
			assert(rooms.gateway.requests.length === requests, `no model call: ${rooms.gateway.requests.slice(requests).map((request) => (request.summary ? "summary" : "chat")).join(", ")}`);
			assert(closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).length === parts + 1, "the cut part closed, as after the room's own cut");
			const shown = room.framesFrom(frames).filter((frame) => String(frame.event?.type ?? "").startsWith("compaction"));
			assert(shown.length === 1 && shown[0]!.event.type === "compaction_end" && shown[0]!.event.roomCut === true && shown[0]!.event.beforeMessage === true, `the page is told only the end, marked as the room's cut, as before a message: ${JSON.stringify(shown.map((frame) => frame.event))}`);
			const continued = room.framesFrom(frames).filter((frame) => frame.type === "model_switched");
			assert(continued.length === 1 && String(continued[0]!.notice?.text ?? "").startsWith("Continued on"), `one Continued on line: ${JSON.stringify(continued)}`);
			// The new file starts at the kept tail the picked model's numbers give.
			const kept = entriesOf(liveFile(room)).filter(takesWords).map((entry) => entry.id);
			const keptBefore = before.slice(before.findIndex((entry) => entry.id === expected.firstKeptEntryId)).filter(takesWords).map((entry) => entry.id);
			assert(JSON.stringify(kept.slice(0, keptBefore.length)) === JSON.stringify(keptBefore), `the chat keeps from where ${pick}'s tail cuts`);
			assert(viewOf(room) < pickNumbers.net, `the chat is below ${pick}'s net: ${viewOf(room)} of ${pickNumbers.net}`);
			assert(switched.body?.fit?.fits === true && (await optionOf(room, pick)).fits === true, `the chat fits ${pick}`);
			const next = await room.say("And after the switch?");
			assert(next.failures.length === 0 && next.requests.filter((request) => !request.summary).length >= 1 && next.requests.every((request) => !request.summary), "the next message is answered on the pick, with no summary");
			room.close();
		});
	}

	const memoryOff = async (room: SizeLimitRoom) => {
		const off = await rooms.json(`/api/persistent-agents/${room.id}/memory-switch`, "PUT", { on: false });
		assert(off.status === 200 && off.body?.on === false, `Memory is off, got ${off.status} ${JSON.stringify(off.body)}`);
	};
	const shortenings = (room: SizeLimitRoom, frames: number) => room.framesFrom(frames).filter((frame) => String(frame.event?.type ?? "").startsWith("compaction")).map((frame) => frame.event);
	const summariesFrom = (requests: number) => rooms.gateway.requests.slice(requests).filter((request) => request.summary);
	const chatsFrom = (requests: number) => rooms.gateway.requests.slice(requests).filter((request) => !request.summary);
	/** The chat as it stands: its file, bytes and the ids of what it says. */
	const chatNow = (room: SizeLimitRoom) => {
		const file = liveFile(room);
		return { file, bytes: fs.readFileSync(file), ids: entriesOf(file).filter(takesWords).map((entry) => entry.id) };
	};
	/** The chat is the one before, untouched, or shortened: it starts at a shortening and keeps the old chat's end whole. */
	const wholeOrShortened = (room: SizeLimitRoom, before: ReturnType<typeof chatNow>): "whole" | "shortened" => {
		const file = liveFile(room);
		if (file === before.file && fs.readFileSync(file).equals(before.bytes)) return "whole";
		const entries = entriesOf(file);
		assert(entries.some((entry) => entry.type === "compaction"), "a chat that changed starts at a shortening");
		const kept = entries.filter(takesWords).map((entry) => entry.id);
		const from = before.ids.indexOf(kept[0]!);
		assert(from > 0 && JSON.stringify(kept.slice(0, before.ids.length - from)) === JSON.stringify(before.ids.slice(from)), "the shortened chat keeps the old chat's end, whole");
		return "shortened";
	};
	/** One model, one chat: the next message is answered once, on the model the conversation runs on, with no failure. */
	const answersOnItsModel = async (room: SizeLimitRoom, text: string): Promise<string> => {
		const model = recordOf(room).model.model as string;
		const turn = await room.say(text);
		const chats = turn.requests.filter((request) => !request.summary);
		assert(turn.failures.length === 0 && chats.length >= 1 && chats.every((request) => request.model === model), `"${text}" is answered on ${model}, got ${JSON.stringify(turn.failures)} ${JSON.stringify(chats.map((request) => request.model))}`);
		const said = entriesOf(liveFile(room)).filter((entry) => entry.type === "message" && (entry as any).message?.role === "user" && JSON.stringify((entry as any).message?.content ?? "").includes(text));
		assert(said.length === 1, `"${text}" is in the chat once, got ${said.length}`);
		return model;
	};
	/** Until the room's learn has learned everything the chat says. */
	const allLearned = (room: SizeLimitRoom) => {
		const entries = entriesOf(liveFile(room));
		return cutIsLearned(liveFile(room), entries, entries);
	};
	/** The room's pause as begun long ago, and its page opened again, which asks for the learn as a pause begins (memory-pause.ts). */
	const pauseBegun = async (room: SizeLimitRoom) => {
		const clock = path.join(rooms.roomDir(room.id), "runtime", "chat-calls", `${room.conversationId}.json`);
		const record = JSON.parse(fs.readFileSync(clock, "utf-8"));
		fs.writeFileSync(clock, JSON.stringify({ ...record, endedAt: new Date(Date.now() - 60 * 60_000).toISOString() }));
		room.close();
		await room.connect();
	};
	const STOPPED = "You stopped the switch to Pick 128k. The chat stays on Room Model.";

	/** A room with 80,000 of memory, its chat on the 1M model past what the 100K model holds; the list offers that model. */
	const heavyRoom = async (name: string): Promise<SizeLimitRoom> => {
		const room = await rooms.room(name, (roomId) => {
			const instance = createPersistentAgentInstance(roomId);
			fs.writeFileSync(instance.l1bCurrentPath(instance.readAgentJson()), memoryFileOf(roomId, 80_000), "utf-8");
			writePersistentRoomMaintenanceSettings(roomId, { memoryBudgetTokens: 80_000 });
		}, "room-model");
		// Messages well under the 100K model's room for chat, so its kept tail fits there with or without the room box.
		for (let n = 1; n <= 8; n += 1) {
			const turn = await room.say(message(n, 1_500));
			assert(turn.failures.length === 0, `message ${n} is answered, got ${JSON.stringify(turn.failures)}`);
		}
		const option = await optionOf(room, "pick-100k");
		assert(option.fits === false && option.freshFits === true, `the list offers the 100K model, which the chat as it stands doesn't fit, got ${JSON.stringify(option)}`);
		return room;
	};

	await row("a room with 80,000 of memory: a 100K model the list offers takes over, its notes cut to fit as a new conversation's would be", async () => {
		const room = await heavyRoom("Pick Heavy Memory");
		const startBefore = startTextNow();
		learnAll(room);
		const requests = rooms.gateway.requests.length;
		const switched = await switchTo(room, "pick-100k");
		assert(switched.status === 200 && switched.body?.model?.model === "pick-100k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body)}`);
		assert(rooms.gateway.requests.length === requests, "no model call: the cut was learned");
		await answersOnItsModel(room, "And on the smaller model?");
		const startAfter = startTextNow();
		const numbers = roomNumbers({ provider: PROVIDER, model: "pick-100k", contextWindow: 100_000 }, startAfter);
		assert(startAfter < startBefore - 10_000 && startAfter < numbers.runtimeLimit, `the 100K model starts with its notes cut, as a new conversation's: ${startBefore} before, ${startAfter} after, limit ${numbers.runtimeLimit}`);
		room.close();
	});

	for (const [what, messages] of [["an empty chat", 0], ["a chat shorter than the 100K model's kept tail", 1]] as const) {
		await row(`a room with 80,000 of memory, ${what}: the 100K model takes over with nothing cut and no model call, and nothing says the chat was shortened`, async () => {
			const room = await rooms.room(`Pick Heavy Whole ${messages}`, (roomId) => {
				const instance = createPersistentAgentInstance(roomId);
				fs.writeFileSync(instance.l1bCurrentPath(instance.readAgentJson()), memoryFileOf(roomId, 80_000), "utf-8");
				// A room whose update is done: its notes are from before learning, and the update would rewrite them behind her first answer.
				fs.mkdirSync(instance.runtimeDir(), { recursive: true });
				fs.writeFileSync(path.join(instance.runtimeDir(), "summaries-to-notes.json"), `${JSON.stringify({ schemaVersion: 2, done: true })}\n`);
				writePersistentRoomMaintenanceSettings(roomId, { memoryBudgetTokens: 80_000 });
			}, "room-model");
			if (messages > 0) {
				const turn = await room.say("A short question about the supplier.");
				assert(turn.failures.length === 0, `the message is answered, got ${JSON.stringify(turn.failures)}`);
			}
			const before = chatNow(room);
			const requests = rooms.gateway.requests.length;
			const learns = rooms.gateway.learnCalls.length;
			const frames = room.framesFrom(0).length;
			const switched = await switchTo(room, "pick-100k");
			assert(switched.status === 200 && switched.body?.model?.model === "pick-100k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body).slice(0, 300)}`);
			assert(rooms.gateway.requests.length === requests && rooms.gateway.learnCalls.length === learns, `no model call, got ${rooms.gateway.requests.length - requests} requests and ${rooms.gateway.learnCalls.length - learns} learn calls`);
			assert(shortenings(room, frames).length === 0, `the page is told of no shortening: ${JSON.stringify(shortenings(room, frames))}`);
			const carried = entriesOf(liveFile(room));
			assert(!carried.some((entry) => entry.type === "compaction") && JSON.stringify(carried.filter(takesWords).map((entry) => entry.id)) === JSON.stringify(before.ids), "the chat goes over whole: every message carried, no summary");
			await answersOnItsModel(room, "And on the 100K model?");
			room.close();
		});
	}

	await row("an ordinary room whose chat fits the pick: the switch closes no part and rebuilds nothing", async () => {
		const room = await rooms.room("Pick Fits Ordinary", undefined, "room-model");
		const turn = await room.say("A short question about the supplier.");
		assert(turn.failures.length === 0, `the message is answered, got ${JSON.stringify(turn.failures)}`);
		const parts = closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).length;
		const switched = await switchTo(room, "pick-128k");
		assert(switched.status === 200 && switched.body?.model?.model === "pick-128k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body).slice(0, 300)}`);
		assert(closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).length === parts, "no part closed");
		await answersOnItsModel(room, "And on the 128K model?");
		room.close();
	});

	await row("a room with 80,000 of memory: where the 100K model's summary leaves more than its room holds, the pick is refused in a true sentence, and the model it stays on still reads every note", async () => {
		const room = await heavyRoom("Pick Heavy Long Summary");
		const startBefore = startTextNow();
		// A summary of about 15,000 tokens, past the 100K model's room once its notes are cut (the gateway pads it for a model whose window it keeps).
		rooms.gateway.windows["room-model"] = 1_000_000;
		rooms.gateway.summaryChars = 60_000;
		try {
			const requests = rooms.gateway.requests.length;
			const switched = await switchTo(room, "pick-100k");
			assert(summariesFrom(requests).length === 1, `one summary, got ${summariesFrom(requests).length}`);
			assert(switched.status === 409 && switched.body?.code === "switch_too_long" && switched.body?.error === "Pick 100k can't read enough of this chat to take over, so it stays on Room Model. Pick a model with a larger context window.", `refused, got ${switched.status} ${JSON.stringify(switched.body)}`);
		} finally {
			rooms.gateway.summaryChars = 0;
			delete rooms.gateway.windows["room-model"];
		}
		assert(recordOf(room).model.model === "room-model", "the room stays on its model");
		await answersOnItsModel(room, "And on the model it stayed on?");
		assert(startTextNow() >= startBefore, `the model it stays on reads every note: its start text ${startTextNow()}, before the pick ${startBefore}`);
		room.close();
	});

	await row("the calls a pick makes: none when the chat fits; the learn's alone when the room can learn; one summary when it can't, two only when the newest turn itself must be split", async () => {
		/** The model calls one pick makes: learn calls, summaries and chat calls. */
		const callsOf = async (room: SizeLimitRoom) => {
			const learns = rooms.gateway.learnCalls.length;
			const requests = rooms.gateway.requests.length;
			const switched = await switchTo(room, "pick-128k");
			assert(switched.status === 200 && switched.body?.model?.model === "pick-128k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body)}`);
			return { learns: rooms.gateway.learnCalls.length - learns, summaries: summariesFrom(requests).length, chats: chatsFrom(requests).length };
		};
		const fits = await rooms.room("Calls Fits", undefined, "room-model");
		await fits.say("A short chat.");
		const none = await callsOf(fits);
		assert(none.learns === 0 && none.summaries === 0 && none.chats === 0, `the chat fits: no call, got ${JSON.stringify(none)}`);
		const learns = await rooms.room("Calls Learns", undefined, "room-model");
		await outgrow(learns, "pick-128k");
		rooms.gateway.answerLearns = true;
		const learnOnly = await callsOf(learns);
		rooms.gateway.answerLearns = false;
		assert(learnOnly.learns > 0 && learnOnly.summaries === 0 && learnOnly.chats === 0, `the room can learn: the learn's calls alone, got ${JSON.stringify(learnOnly)}`);
		const off = await rooms.room("Calls Memory Off", undefined, "room-model");
		await outgrow(off, "pick-128k");
		await memoryOff(off);
		const summaryOnly = await callsOf(off);
		assert(summaryOnly.learns === 0 && summaryOnly.summaries === 1 && summaryOnly.chats === 0, `the room can't learn: one summary alone, got ${JSON.stringify(summaryOnly)}`);
		// The summary is spent like a learn call: its own usage row, upkeep, with the provider's numbers (the stand-in
		// reports 150 in and 30 out), on the model being left; the Usage page counts it under Upkeep.
		const spent = await summaryUsageOf(off.id);
		assert(spent.length === 1 && spent[0]!.kind === "upkeep" && spent[0]!.input === 150 && spent[0]!.output === 30 && spent[0]!.model === "room-model", `one usage row for the summary, got ${JSON.stringify(spent)}`);
		const page = await rooms.json("/api/usage");
		const upkeep = (page.body?.byAgent as any[] | undefined)?.find((entry) => entry.agent === off.id)?.kinds?.upkeep;
		assert(upkeep?.turns === 1, `the Usage page counts the summary under Upkeep, got ${JSON.stringify(upkeep)}`);
		assert((await summaryUsageOf(fits.id)).length === 0 && (await summaryUsageOf(learns.id)).length === 0, "no summary row where no summary was made");
		for (const room of [fits, learns, off]) room.close();
	});

	await row("not learned, Memory on: the pick learns first, with no more learn calls than the room's learn after one more answer, then cuts as the room's own cut, with no summary", async () => {
		// The twin: the same chat, then the learn the room runs by itself after one more answer, as the pause begins.
		const twin = await rooms.room("Pick Twin", undefined, "room-model");
		await outgrow(twin, "pick-128k");
		rooms.gateway.answerLearns = true;
		const twinFrom = rooms.gateway.learnCalls.length;
		await twin.say("One more thing before the pause.");
		await pauseBegun(twin);
		await waitUntil(() => allLearned(twin), "the twin's learn ends", 60_000);
		await twin.settled("the twin settles");
		const twinCalls = rooms.gateway.learnCalls.length - twinFrom;
		twin.close();
		rooms.gateway.answerLearns = false;

		const room = await rooms.room("Pick Learns First", undefined, "room-model");
		await outgrow(room, "pick-128k");
		const before = entriesOf(liveFile(room));
		assert(!cutIsLearned(liveFile(room), before, before), "nothing is learned before the pick");
		rooms.gateway.answerLearns = true;
		const learnsFrom = rooms.gateway.learnCalls.length;
		const requests = rooms.gateway.requests.length;
		const frames = room.framesFrom(0).length;
		const parts = closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).length;
		const switched = await switchTo(room, "pick-128k");
		rooms.gateway.answerLearns = false;
		const pickCalls = rooms.gateway.learnCalls.length - learnsFrom;
		assert(switched.status === 200 && switched.body?.model?.model === "pick-128k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body)}`);
		assert(pickCalls > 0 && pickCalls <= twinCalls, `the pick's learn made ${pickCalls} calls, the twin's ${twinCalls}`);
		assert(rooms.gateway.learnCalls.slice(learnsFrom).every((call) => call.model === "room-model"), "the learn runs on the model being left");
		assert(rooms.gateway.requests.length === requests, `no other model call: ${rooms.gateway.requests.slice(requests).map((request) => (request.summary ? "summary" : "chat")).join(", ")}`);
		const shown = shortenings(room, frames);
		assert(shown.length === 1 && shown[0]!.type === "compaction_end" && shown[0]!.roomCut === true, `the page is told only the room's cut: ${JSON.stringify(shown)}`);
		assert(closedSegmentFiles(rooms.roomDir(room.id), room.conversationId).length === parts + 1, "the cut part closed");
		assert(recordOf(room).model.model === "pick-128k" && (await optionOf(room, "pick-128k")).fits === true, "the room runs on the pick, which the chat fits");
		await answersOnItsModel(room, "And after the learn?");
		room.close();
	});

	for (const [why, setUp] of [
		["the learn's calls refused", async (_room: SizeLimitRoom) => {}],
		["Memory off", memoryOff],
	] as const) {
		await row(`not learned, ${why}: one summary on the model being left, then the switch`, async () => {
			const room = await rooms.room(`Pick Summary ${why}`, undefined, "room-model");
			await outgrow(room, "pick-128k");
			await setUp(room);
			const before = chatNow(room);
			const requests = rooms.gateway.requests.length;
			const frames = room.framesFrom(0).length;
			const switched = await switchTo(room, "pick-128k");
			assert(switched.status === 200 && switched.body?.model?.model === "pick-128k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body)}`);
			const summaries = summariesFrom(requests);
			assert(summaries.length === 1 && summaries[0]!.model === "room-model" && chatsFrom(requests).length === 0, `one summary on the model being left and nothing else, got ${JSON.stringify(rooms.gateway.requests.slice(requests).map((request) => [request.summary, request.model]))}`);
			const shown = shortenings(room, frames);
			assert(shown.length === 2 && shown[0]!.type === "compaction_start" && shown[1]!.type === "compaction_end" && shown[1]!.roomCut !== true, `the page shows a shortening, as the room's own summary: ${JSON.stringify(shown)}`);
			assert(wholeOrShortened(room, before) === "shortened" && (await optionOf(room, "pick-128k")).fits === true, "the chat is shortened, and fits the pick");
			await answersOnItsModel(room, "And after the summary?");
			room.close();
		});
	}

	for (const [why, refusal] of [
		["the provider refuses it", null],
		["the account's limit is reached", { status: 429, body: { error: { type: "rate_limit_error", message: "This request would exceed your account's rate limit. Please try again later." } } }],
	] as const) {
		await row(`not learned, no summary can be written (${why}): each AI is asked at most once, and the pick takes over with the chat in the app's own short form`, async () => {
			const room = await rooms.room(`Pick Summary Fails ${refusal ? "Limit" : "Refused"}`, undefined, "room-model");
			await outgrow(room, "pick-128k");
			await memoryOff(room);
			const requests = rooms.gateway.requests.length;
			const plain = rooms.gateway.refusal;
			rooms.gateway.refuseSummaries = 100;
			if (refusal) rooms.gateway.refusal = refusal;
			const switched = await switchTo(room, "pick-128k");
			rooms.gateway.refuseSummaries = 0;
			rooms.gateway.refusal = plain;
			assert(switched.status === 200 && switched.body?.model?.model === "pick-128k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body)}`);
			const asked = summariesFrom(requests).map((request) => request.model);
			assert(asked.length >= 1 && new Set(asked).size === asked.length && chatsFrom(requests).length === 0, `each AI is asked at most once, and nothing else, got ${JSON.stringify(asked)}`);
			const summary = entriesOf(liveFile(room)).filter((entry) => entry.type === "compaction").at(-1) as { summary?: string } | undefined;
			assert(summary?.summary?.includes(BRIEF_HEADING) && summary.summary.includes("- Asked: "), `the app's own short form stands for the older part, got ${String(summary?.summary).slice(0, 300)}`);
			await answersOnItsModel(room, "Still here after the failed summary?");
			room.close();
		});
	}

	await row("a message sent while the pick gets ready is answered once, after the switch, by the picked model", async () => {
		const room = await rooms.room("Pick Meanwhile", undefined, "room-model");
		await outgrow(room, "pick-128k");
		await memoryOff(room);
		const requests = rooms.gateway.requests.length;
		rooms.gateway.summaryDelayMs = 1_500;
		const switching = switchTo(room, "pick-128k");
		await waitUntil(() => summariesFrom(requests).length === 1, "the pick's summary is asked for");
		const sent = room.start("Sent while the pick gets ready");
		const switched = await switching;
		rooms.gateway.summaryDelayMs = 0;
		assert(switched.status === 200 && switched.body?.model?.model === "pick-128k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body)}`);
		const turn = await room.ended(sent, "the message sent meanwhile");
		const chats = turn.requests.filter((request) => !request.summary);
		assert(turn.failures.length === 0 && chats.length === 1 && chats[0]!.model === "pick-128k", `answered once, by the pick, got ${JSON.stringify(chats.map((request) => request.model))} ${JSON.stringify(turn.failures)}`);
		const answers = turn.frames.filter((frame) => frame.event?.type === "message_end" && frame.event.message?.role === "assistant");
		assert(answers.length === 1, `one answer, got ${answers.length}`);
		const said = entriesOf(liveFile(room)).filter((entry) => entry.type === "message" && (entry as any).message?.role === "user" && JSON.stringify((entry as any).message?.content ?? "").includes("Sent while the pick gets ready"));
		assert(said.length === 1, `the message is in the chat once, got ${said.length}`);
		room.close();
	});

	await row("Stop while the pick learns: the room stays on its model, the chat whole, in a true sentence", async () => {
		const room = await rooms.room("Pick Stop Learn", undefined, "room-model");
		await outgrow(room, "pick-128k");
		const before = chatNow(room);
		rooms.gateway.answerLearns = true;
		rooms.gateway.holdLearns = true;
		const switching = switchTo(room, "pick-128k");
		await waitUntil(() => rooms.gateway.heldLearns.length > 0, "the pick's learn calls the model");
		room.send({ type: "abort" });
		const stopped = await switching;
		const callsAtStop = rooms.gateway.learnCalls.length;
		rooms.gateway.letLearnsGo();
		assert(stopped.status === 409 && stopped.body?.code === "switch_not_ready" && stopped.body?.error === STOPPED, `the pick is stopped in its sentence, got ${stopped.status} ${JSON.stringify(stopped.body)}`);
		assert(recordOf(room).model.model === "room-model" && wholeOrShortened(room, before) === "whole", "the room stays on its model, the chat whole");
		await room.settled("the learn ends");
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		assert(rooms.gateway.learnCalls.length === callsAtStop, `no learn call starts after the Stop, got ${rooms.gateway.learnCalls.length - callsAtStop} more`);
		rooms.gateway.answerLearns = false;
		await answersOnItsModel(room, "Still here after the Stop?");
		room.close();
	});

	await row("Stop while the pick summarises: the room stays on its model, the chat whole, in a true sentence", async () => {
		const room = await rooms.room("Pick Stop Summary", undefined, "room-model");
		await outgrow(room, "pick-128k");
		await memoryOff(room);
		const before = chatNow(room);
		const requests = rooms.gateway.requests.length;
		rooms.gateway.holdSummaries = true;
		const frames = room.framesFrom(0).length;
		const switching = switchTo(room, "pick-128k");
		await waitUntil(() => summariesFrom(requests).length === 1, "the pick's summary is asked for");
		room.send({ type: "abort" });
		const stopped = await switching;
		rooms.gateway.holdSummaries = false;
		assert(stopped.status === 409 && stopped.body?.code === "switch_not_ready" && stopped.body?.error === STOPPED, `the pick is stopped in its sentence, got ${stopped.status} ${JSON.stringify(stopped.body)}`);
		assert(recordOf(room).model.model === "room-model" && wholeOrShortened(room, before) === "whole", "the room stays on its model, the chat whole");
		// A summary the Stop cut before the provider answered reported nothing, so it leaves no usage row.
		assert((await summaryUsageOf(room.id)).length === 0, `no usage row for a summary that reported nothing, got ${JSON.stringify(await summaryUsageOf(room.id))}`);
		// The Stop's sentence alone: no failure line for the summary it ended.
		await waitUntil(() => room.framesFrom(frames).some((frame) => frame.event?.type === "compaction_end"), "the summary's end reaches the page");
		const failures = room.framesFrom(frames).filter((frame) => frame.type === "ui_request" && frame.level === "error");
		assert(failures.length === 0, `no failure line, got ${JSON.stringify(failures)}`);
		await answersOnItsModel(room, "Still here after stopping the summary?");
		room.close();
	});

	await row("Forget while the pick's summary is on its way: nothing of the forgotten chat, and no summary of it, is written back", async () => {
		const room = await rooms.room("Pick Forget", undefined, "room-model");
		await outgrow(room, "pick-128k");
		await memoryOff(room);
		const requests = rooms.gateway.requests.length;
		rooms.gateway.holdSummaries = true;
		const switching = switchTo(room, "pick-128k");
		await waitUntil(() => summariesFrom(requests).length === 1, "the pick's summary is asked for");
		const asked = await rooms.json(`/api/persistent-agents/${room.id}/memento`, "POST", { conversationId: room.conversationId, preview: true });
		const forgot = await rooms.json(`/api/persistent-agents/${room.id}/memento`, "POST", { conversationId: room.conversationId, clears: asked.body?.questionKey ?? null });
		assert(forgot.status === 200, `the conversation is forgotten, got ${forgot.status} ${JSON.stringify(forgot.body)}`);
		rooms.gateway.letSummariesGo();
		const answered = await switching;
		assert(answered.status !== 200, `the pick never took over a forgotten chat, got ${answered.status} ${JSON.stringify(answered.body)}`);
		await room.settled("the room settles after Forget");
		const left: string[] = [];
		const walk = (dir: string) => {
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(full);
				else if (/## Goal|message 1: we went over/.test(fs.readFileSync(full, "utf-8"))) left.push(path.relative(rooms.roomDir(room.id), full).split(path.sep).join("/"));
			}
		};
		walk(rooms.roomDir(room.id));
		assert(left.length === 0, `no copy of the forgotten chat or of its summary is left: ${left.join(", ")}`);
		room.close();
	});

	await row("a reload while the pick learns: a message sent after the reload stays in the chat the model reads", async () => {
		const room = await rooms.room("Pick Reload Learn", undefined, "room-model");
		await outgrow(room, "pick-128k");
		rooms.gateway.answerLearns = true;
		rooms.gateway.holdLearns = true;
		const switching = switchTo(room, "pick-128k");
		await waitUntil(() => rooms.gateway.heldLearns.length > 0, "the pick's learn calls the model");
		room.close();
		await room.connect();
		const sent = await room.say("Sent after the reload");
		assert(sent.failures.length === 0, `the message after the reload is answered, got ${JSON.stringify(sent.failures)}`);
		rooms.gateway.letLearnsGo();
		const answered = await switching;
		await room.settled("the learn ends");
		rooms.gateway.answerLearns = false;
		const read = buildSessionContext(entriesOf(liveFile(room))).messages as any[];
		assert(read.some((message) => message.role === "user" && JSON.stringify(message.content).includes("Sent after the reload")), `the message after the reload is in the chat the model reads (the pick answered ${answered.status} ${JSON.stringify(answered.body?.error ?? answered.body?.model)})`);
		await answersOnItsModel(room, "Here after the reload and the learn?");
		room.close();
	});

	for (const learns of [true, false]) await row(`a reload while the pick gets ready, after an earlier pick shortened the chat (${learns ? "learned" : "summarised"}): the next pick of the same model takes over`, async () => {
		const room = await rooms.room(`Pick Again After Reload ${learns ? "Learned" : "Summarised"}`, undefined, "room-model");
		rooms.gateway.answerLearns = learns;
		try {
			for (const [n, tokens] of [[1, 40], [2, 80_000], [3, 80_000], [4, 80_000], [5, 3_000]] as const) {
				const turn = await room.say(message(n, tokens));
				assert(turn.failures.length === 0, `message ${n} is answered, got ${JSON.stringify(turn.failures)}`);
			}
			await room.settled("the learns after the answers end");
			const first = await switchTo(room, "pick-272k");
			assert(first.status === 200 && first.body?.model?.model === "pick-272k", `the first pick takes over, got ${first.status} ${JSON.stringify(first.body).slice(0, 300)}`);
			for (const model of ["room-model", "pick-272k", "room-model"]) {
				const back = await switchTo(room, model);
				assert(back.status === 200, `the pick of ${model}, got ${back.status} ${JSON.stringify(back.body).slice(0, 300)}`);
			}
			// No notes come while it grows: the room cuts what they hold at the net.
			rooms.gateway.answerLearns = false;
			for (let n = 6; (await optionOf(room, "pick-272k")).fits; n += 1) {
				assert(n <= 9, "the chat outgrows the 272K model again");
				const turn = await room.say(message(n, 80_000));
				assert(turn.failures.length === 0, `message ${n} is answered, got ${JSON.stringify(turn.failures)}`);
				await room.settled(`the learn after message ${n} ends`);
			}
			rooms.gateway.answerLearns = learns;
			const requests = rooms.gateway.requests.length;
			const learnsBefore = rooms.gateway.heldLearns.length;
			if (learns) rooms.gateway.holdLearns = true;
			else rooms.gateway.summaryDelayMs = 2_000;
			const held = switchTo(room, "pick-272k");
			await waitUntil(() => (learns ? rooms.gateway.heldLearns.length > learnsBefore : summariesFrom(requests).length > 0), "the pick calls the model");
			room.close();
			await room.connect();
			rooms.gateway.letLearnsGo();
			const dropped = await held;
			await room.settled("the learn ends");
			assert(recordOf(room).model.model === "room-model", `after the reload the room is on its model (the pick answered ${dropped.status})`);
			const again = await switchTo(room, "pick-272k");
			assert(again.status === 200 && again.body?.model?.model === "pick-272k", `the next pick takes over, got ${again.status} ${JSON.stringify(again.body).slice(0, 300)}`);
			await answersOnItsModel(room, "And after the reload?");
		} finally {
			rooms.gateway.letLearnsGo();
			rooms.gateway.answerLearns = false;
			rooms.gateway.summaryDelayMs = 0;
		}
		room.close();
	});

	await row("model switches just before the newest messages: the pick's one summary keeps whole turns and takes over", async () => {
		const room = await rooms.room("Pick After Switches", undefined, "room-model");
		const say = async (n: number, tokens: number) => {
			const turn = await room.say(message(n, tokens));
			assert(turn.failures.length === 0, `message ${n} is answered, got ${JSON.stringify(turn.failures)}`);
		};
		const switchAndBack = async () => {
			for (const model of ["pick-272k", "room-model"]) {
				const switched = await switchTo(room, model);
				assert(switched.status === 200, `the switch to ${model}, got ${switched.status} ${JSON.stringify(switched.body).slice(0, 300)}`);
			}
		};
		await say(1, 40_000);
		await say(2, 5_000);
		await switchAndBack();
		await say(3, 20_000);
		await switchAndBack();
		await say(4, 50_000);
		assert((await optionOf(room, "pick-128k")).fits === false, "the chat outgrows the 128K model");
		// The learn's calls are refused (answerLearns off): the pick summarises, in one call.
		const requests = rooms.gateway.requests.length;
		const switched = await switchTo(room, "pick-128k");
		assert(switched.status === 200 && switched.body?.model?.model === "pick-128k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body).slice(0, 300)}`);
		assert(summariesFrom(requests).length === 1 && chatsFrom(requests).length === 0, `one summary and nothing else, got ${JSON.stringify(rooms.gateway.requests.slice(requests).map((request) => [request.summary, request.model]))}`);
		await answersOnItsModel(room, "And after the switches?");
		room.close();
	});

	await row("model switches before each of the newest messages, as a person picking back and forth leaves them: the pick's one summary takes over", async () => {
		const room = await rooms.room("Pick Back And Forth", undefined, "room-model");
		const say = async (n: number, tokens: number) => {
			const turn = await room.say(message(n, tokens));
			assert(turn.failures.length === 0, `message ${n} is answered, got ${JSON.stringify(turn.failures)}`);
		};
		const switchAndBack = async () => {
			for (const model of ["pick-272k", "room-model"]) {
				const switched = await switchTo(room, model);
				assert(switched.status === 200, `the switch to ${model}, got ${switched.status} ${JSON.stringify(switched.body).slice(0, 300)}`);
			}
		};
		await say(1, 60_000);
		await switchAndBack();
		await say(2, 500);
		await switchAndBack();
		await say(3, 50_000);
		assert((await optionOf(room, "pick-128k")).fits === false, "the chat outgrows the 128K model");
		// The learn's calls are refused (answerLearns off): the pick summarises, in one call.
		const requests = rooms.gateway.requests.length;
		const switched = await switchTo(room, "pick-128k");
		assert(switched.status === 200 && switched.body?.model?.model === "pick-128k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body).slice(0, 300)}`);
		assert(summariesFrom(requests).length === 1 && chatsFrom(requests).length === 0, `one summary and nothing else, got ${JSON.stringify(rooms.gateway.requests.slice(requests).map((request) => [request.summary, request.model]))}`);
		const kept = entriesOf(liveFile(room)).filter(takesWords).map((entry) => (entry as any).message?.role ?? entry.type);
		assert(kept[0] === "user", `the kept chat starts at the person's message, got ${JSON.stringify(kept.slice(0, 3))}`);
		await answersOnItsModel(room, "And after picking back and forth?");
		room.close();
	});

	await row("the newest turn too long to keep whole for the pick: the runtime splits it, one summary for the chat before and one for the turn's start, and the pick takes over", async () => {
		const room = await rooms.room("Pick Split Turn", undefined, "room-model");
		rooms.addPictures("yard", 60, 40, 40);
		const first = await room.say(message(1, 20_000));
		assert(first.failures.length === 0, `message 1 is answered, got ${JSON.stringify(first.failures)}`);
		// One turn: sixty pictures read (72,000 by the runtime's count), then an answer of 40,000; kept whole with the chat
		// before cut, it would leave the 128K model no room.
		rooms.gateway.windows["room-model"] = 1_000_000;
		rooms.gateway.answerChars = 160_000;
		const turn = await room.say("read yard-01..60");
		rooms.gateway.answerChars = 0;
		delete rooms.gateway.windows["room-model"];
		assert(turn.failures.length === 0, `the pictures' turn is answered, got ${JSON.stringify(turn.failures)}`);
		assert((await optionOf(room, "pick-128k")).fits === false, "the chat outgrows the 128K model");
		const requests = rooms.gateway.requests.length;
		const switched = await switchTo(room, "pick-128k");
		assert(switched.status === 200 && switched.body?.model?.model === "pick-128k", `the pick takes over, got ${switched.status} ${JSON.stringify(switched.body).slice(0, 300)}`);
		assert(summariesFrom(requests).length === 2 && chatsFrom(requests).length === 0, `two summaries and nothing else, got ${JSON.stringify(rooms.gateway.requests.slice(requests).map((request) => [request.summary, request.model]))}`);
		// One usage row per call, as the provider reported each.
		const spent = await summaryUsageOf(room.id);
		assert(spent.length === 2 && spent.every((usage) => usage.kind === "upkeep" && usage.input === 150 && usage.output === 30), `two usage rows, got ${JSON.stringify(spent)}`);
		await answersOnItsModel(room, "And after the pictures?");
		room.close();
	});

	await row("a reload while the pick summarises: the room ends on one model, with one whole chat", async () => {
		const room = await rooms.room("Pick Reload", undefined, "room-model");
		await outgrow(room, "pick-128k");
		await memoryOff(room);
		const before = chatNow(room);
		const requests = rooms.gateway.requests.length;
		rooms.gateway.summaryDelayMs = 2_000;
		const switching = switchTo(room, "pick-128k");
		await waitUntil(() => summariesFrom(requests).length === 1, "the pick's summary is asked for");
		room.close();
		await room.connect();
		const answered = await switching;
		rooms.gateway.summaryDelayMs = 0;
		const model = recordOf(room).model.model;
		const chat = wholeOrShortened(room, before);
		assert(answered.status === 200 ? model === "pick-128k" && chat === "shortened" : answered.status === 409 && model === "room-model", `one model: answered ${answered.status} ${JSON.stringify(answered.body)}, the conversation on ${model}, the chat ${chat}`);
		await answersOnItsModel(room, "Here after the reload?");
		room.close();
	});

	await row("a second pick while the first gets ready: the room ends on one model, with one whole chat", async () => {
		const room = await rooms.room("Pick Twice", undefined, "room-model");
		await outgrow(room, "pick-128k");
		await memoryOff(room);
		const before = chatNow(room);
		const requests = rooms.gateway.requests.length;
		rooms.gateway.summaryDelayMs = 1_500;
		const first = switchTo(room, "pick-128k");
		await waitUntil(() => summariesFrom(requests).length === 1, "the first pick's summary is asked for");
		const second = await switchTo(room, "pick-272k");
		const firstAnswer = await first;
		await room.settled("the picks settle");
		rooms.gateway.summaryDelayMs = 0;
		const model = recordOf(room).model.model;
		const taken = [firstAnswer, second].filter((answer) => answer.status === 200).map((answer) => answer.body?.model?.model);
		assert(taken.length >= 1 && model === taken[taken.length - 1], `the room runs on the last pick that took over: ${model}, answers ${firstAnswer.status} ${JSON.stringify(firstAnswer.body?.error ?? firstAnswer.body?.model)} and ${second.status} ${JSON.stringify(second.body?.error ?? second.body?.model)}`);
		wholeOrShortened(room, before);
		assert(summariesFrom(requests).length <= 2, `at most one summary a pick, got ${summariesFrom(requests).length}`);
		assert((await optionOf(room, model)).fits === true, `the chat fits ${model}`);
		await answersOnItsModel(room, "Which model now?");
		room.close();
	});

	await row("a server stop while the pick summarises: the room is on its model with its chat whole after the start", async () => {
		const room = await rooms.room("Pick Server Stop", undefined, "room-model");
		await outgrow(room, "pick-128k");
		await memoryOff(room);
		const before = chatNow(room);
		const requests = rooms.gateway.requests.length;
		rooms.gateway.holdSummaries = true;
		const switching = switchTo(room, "pick-128k").catch((error: unknown) => ({ status: 0, body: String(error) }));
		await waitUntil(() => summariesFrom(requests).length === 1, "the pick's summary is asked for");
		await rooms.restart();
		rooms.gateway.holdSummaries = false;
		const answered = await switching;
		assert(answered.status !== 200, `the pick never answered as taken over, got ${answered.status}`);
		await room.connect();
		assert(recordOf(room).model.model === "room-model" && wholeOrShortened(room, before) === "whole", "the room is on its model, the chat whole");
		await answersOnItsModel(room, "Here after the server stop?");
		room.close();
	});

	await row("a shared server: the pick is refused as on main, the row offered as on main, nothing cut, no model call", async () => {
		await rooms.restart(true);
		const room = await rooms.room("Pick Shared", undefined, "room-model");
		await outgrow(room, "pick-128k");
		const option = await optionOf(room, "pick-128k");
		const before = chatNow(room);
		const requests = rooms.gateway.requests.length;
		const refused = await switchTo(room, "pick-128k");
		assert(refused.status === 409 && refused.body?.code === "switch_too_long" && refused.body?.error === "This conversation is too long for Pick 128k to read. It stays on its current model. To continue on Pick 128k, Remember it and start a new conversation.", `refused as on main, got ${refused.status} ${JSON.stringify(refused.body)}`);
		assert(JSON.stringify(Object.keys(refused.body).sort()) === JSON.stringify(["code", "error", "fit"]) && refused.body.fit.fits === false, `the refusal's fields as on main, got ${JSON.stringify(refused.body)}`);
		assert(option.fits === false && option.freshFits === true && JSON.stringify(await optionOf(room, "pick-128k")) === JSON.stringify(option), `the row as on main, unchanged by the pick, got ${JSON.stringify(option)}`);
		assert(rooms.gateway.requests.length === requests && wholeOrShortened(room, before) === "whole" && recordOf(room).model.model === "room-model", "nothing cut, no model call");
		room.close();
	});
} finally {
	await rooms.close();
}

if (failures.length) {
	console.error(`pick-shortens-first-smoke: ${failures.length} failed: ${failures.join("; ")}`);
	if (process.env.PICK_SMOKE_LOG) console.error(rooms.output.join("").slice(-6000));
	process.exit(1);
}
console.log("pick-shortens-first-smoke: passed");
