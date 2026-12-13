// A one-chat room's sessions read the room's kept tail (room-session-settings.ts),
// on a real server with a counting stand-in model on a 32K window:
//
// - the chat's session keeps the room's tail at a shortening, after a thinking
//   change too; the level is read back after the session binds again, from the
//   room's own record, and the runtime's settings file is left as it was;
// - after a switch to a 64K model, the next shortening keeps that model's tail,
//   far below the runtime's own 20K (a cut lands on a turn's edge, so within
//   one message of the tail either side);
// - a scheduled run's session keeps the tail for its own start text;
// - no settings file on the home ever holds a kept tail.
import fs from "node:fs";
import path from "node:path";
import { estimateTokens, parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { assert, SizeLimitRooms, type SizeLimitRoom, startTextOf, waitUntil, useScratchHome } from "./size-limit-setup.js";

const failures: string[] = [];
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
		failures.push(name);
	}
}

const WINDOW = 32_768;
const BIG = { id: "room-model-big", contextWindow: 65_536 };
// Scheduled runs start within a second of being due, not at the next minute.
process.env.EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS = "1000";
process.env.EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS = "1000";
const rooms = new SizeLimitRooms({ contextWindow: WINDOW, reasoning: true, models: [BIG], settings: {} });
useScratchHome(rooms.home);
const { setOneChat } = await import("../src/one-chat-switch.js");
const { addLearnedEntries } = await import("../src/room-learned-mark.js");
const { closedSegmentFiles, readClosedSegment } = await import("../src/room-segments.js");
const { roomNumbers, startTextTokens, chatInView, RUNTIME_KEPT_TAIL } = await import("../src/room-shortening-numbers.js");
const { buildSessionContext } = await import("@exxeta/exxperts-runtime");

const PROVIDER = "openai-compatible";
type Sent = (typeof rooms.gateway.sent)[number];

const recordOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
const liveFile = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath);
const entriesOf = (file: string): SessionEntry[] => parseSessionEntries(fs.readFileSync(file, "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const segmentsOf = (room: SizeLimitRoom) => closedSegmentFiles(rooms.roomDir(room.id), room.conversationId);
const viewOf = (room: SizeLimitRoom) => chatInView(buildSessionContext(entriesOf(liveFile(room))).messages as any);
const learnAll = (room: SizeLimitRoom) => addLearnedEntries(liveFile(room), entriesOf(liveFile(room)).filter((entry) => entry.type === "message" || entry.type === "custom_message").map((entry) => entry.id));
const numbersOf = (request: Sent, contextWindow: number) => roomNumbers({ provider: PROVIDER, model: "room-model", contextWindow }, startTextTokens(startTextOf(request.messages), request.tools));
const lastChat = (): Sent => [...rooms.gateway.sent].reverse().find((_, at) => !rooms.gateway.requests[rooms.gateway.requests.length - 1 - at]!.summary)!;
const long = (n: number) => `message ${n}: ${"words that fill the window ".repeat(200)}`;
const LONGEST = estimateTokens({ role: "user", content: long(100), timestamp: 0 } as any) + 50;

/** What the newest closed segment's shortening kept word for word, in the app's estimated tokens. */
function keptByNewestCut(room: SizeLimitRoom): number {
	const segment = readClosedSegment(segmentsOf(room).at(-1)!)!;
	const entries = entriesOf(path.join(rooms.roomDir(room.id), segment.session.sessionFileRelPath));
	const compactionAt = entries.map((entry) => entry.type).lastIndexOf("compaction");
	const from = entries.findIndex((entry) => entry.id === (entries[compactionAt] as any).firstKeptEntryId);
	return entries.slice(from, compactionAt).filter((entry) => entry.type === "message").reduce((sum, entry) => sum + estimateTokens((entry as any).message), 0);
}

/** Learned messages until the view reaches the net for `contextWindow`, then one more: the room shortens before it. */
async function shortenAtNet(room: SizeLimitRoom, contextWindow: number): Promise<number> {
	const segments = segmentsOf(room).length;
	for (let n = 1; n <= 60; n += 1) {
		const tail = numbersOf(lastChat(), contextWindow).keptTail;
		await room.say(long(n));
		learnAll(room);
		if (segmentsOf(room).length > segments) return tail;
	}
	throw new Error("the room never shortened");
}

/** Every settings file under the home, and whether any holds a kept tail. */
function settingsHoldingATail(): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.name === "settings.json" && fs.readFileSync(full, "utf-8").includes("keepRecentTokens")) found.push(full);
		}
	};
	walk(rooms.home);
	return found;
}

try {
	await rooms.open();

	await row("1 the chat's session keeps the room's tail on a 32K window, after a thinking change too; the level is read back, the settings file untouched", async () => {
		const room = await rooms.room("Chat Tail", (id) => setOneChat(id, true));
		await room.say("hello");
		const before = room.framesFrom(0).length;
		room.send({ type: "effort", level: "high", explicit: true });
		await waitUntil(() => room.framesFrom(before).some((frame) => frame.type === "effort"), "the thinking change is taken");
		const tail = await shortenAtNet(room, WINDOW);
		const kept = keptByNewestCut(room);
		assert(Math.abs(kept - tail) < LONGEST, `kept ${kept}, the room's tail ${tail}`);
		// The session binds again on the new file, and again on a new connection: the level is the room's, read back.
		room.close();
		await room.connect();
		const ready = room.framesFrom(0).find((frame) => frame.type === "ready");
		assert(ready?.effort?.level === "high", `the level read back: ${JSON.stringify(ready?.effort)}`);
		const settings = fs.readFileSync(rooms.settingsFile, "utf-8");
		assert(settings === "{}", `the settings file holds ${settings}`);
		assert(settingsHoldingATail().length === 0, `a settings file holds a tail: ${settingsHoldingATail().join(", ")}`);
	});

	await row("2 after a switch to a 64K model, the next shortening keeps that model's tail", async () => {
		const room = await rooms.room("Switched Tail", (id) => setOneChat(id, true));
		await room.say("hello");
		const switched = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/switch-model`, "POST", { provider: PROVIDER, model: BIG.id });
		assert(switched.status === 200, `the switch: ${switched.status} ${JSON.stringify(switched.body).slice(0, 300)}`);
		await room.say("on the big model");
		const numbers = numbersOf(lastChat(), BIG.contextWindow);
		assert(numbers.roomGivesTail && numbers.keptTail < RUNTIME_KEPT_TAIL / 2, `the 64K numbers: ${JSON.stringify(numbers)}`);
		const tail = await shortenAtNet(room, BIG.contextWindow);
		const kept = keptByNewestCut(room);
		assert(Math.abs(kept - tail) < LONGEST, `kept ${kept}, the 64K tail ${tail}`);
		assert(settingsHoldingATail().length === 0, `a settings file holds a tail: ${settingsHoldingATail().join(", ")}`);
	});

	await row("3 a scheduled run's session keeps the tail for its own start text", async () => {
		const room = await rooms.room("Run Tail", (id) => setOneChat(id, true));
		await room.say("hello");
		room.close();
		const run = async (prompt: string): Promise<Sent> => {
			const requests = rooms.gateway.requests.length;
			const job = await rooms.json(`/api/persistent-agents/${room.id}/schedules`, "POST", { name: prompt, type: "once", schedule: "+1s", prompt, enabled: true });
			assert(job.status === 200 || job.status === 201, `the schedule: ${job.status}`);
			await waitUntil(() => rooms.gateway.sent.slice(requests).some((request) => request.messages.some((message) => message.text.includes(prompt))), `the run of "${prompt}" asks the model`, 120_000);
			return rooms.gateway.sent.slice(requests).find((request) => request.messages.some((message) => message.text.includes(prompt)))!;
		};
		const runNumbers = numbersOf(await run("the first scheduled prompt"), WINDOW);
		await waitUntil(() => recordOf(room).items.some((item: any) => item.kind === "assistant" && String(item.text).includes("the first scheduled prompt")), "the first run lands");
		await room.connect();
		for (let n = 1; viewOf(room) < runNumbers.net; n += 1) {
			assert(n <= 60, "the view never reached the run's net");
			await room.say(long(n));
		}
		learnAll(room);
		room.close();
		await run("the second scheduled prompt");
		await waitUntil(() => segmentsOf(room).length === 1, "the run's segment closes", 60_000);
		const kept = keptByNewestCut(room);
		assert(Math.abs(kept - runNumbers.keptTail) < LONGEST, `kept ${kept}, the run's tail ${runNumbers.keptTail}`);
		assert(settingsHoldingATail().length === 0, `a settings file holds a tail: ${settingsHoldingATail().join(", ")}`);
	});
} finally {
	if (failures.length) console.error(rooms.output.join("").slice(-3000));
	await rooms.close();
}

if (failures.length) {
	console.log(`room-session-settings-smoke: ${failures.length} failed: ${failures.join(", ")}`);
	process.exit(1);
}
console.log("room-session-settings-smoke: ok");
process.exit(0);
