// A model switch in a one-chat room (memory-pause.ts, room-shortening.ts): the switch is not a pause, and the new
// model's numbers apply before its first call. A chat whose learned cut sits below the first model's mark is past a
// smaller model's: after the switch, a message mid-burst goes as it is and the pause clock is as the last call left
// it; after a pause, the first message goes after the room's cut, by the new model's numbers, with no summary call.
//
// End to end, on a real server, a room over its socket and a counting stand-in model with two windows.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { buildSessionContext, parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { assert, SizeLimitRooms, type SizeLimitRoom, startTextOf, useScratchHome } from "./size-limit-setup.js";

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

const BIG = 131_072;
const HALF = { id: "half-model", contextWindow: 65_536 };
const rooms = new SizeLimitRooms({ contextWindow: BIG, models: [HALF], settings: {} });
useScratchHome(rooms.home);
const { addLearnedEntries } = await import("../src/room-learned-mark.js");
const { closedSegmentFiles } = await import("../src/room-segments.js");
const { roomNumbers, startTextTokens, chatInView } = await import("../src/room-shortening-numbers.js");

const recordOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
const liveFile = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath);
const entriesOf = (file: string): SessionEntry[] => parseSessionEntries(fs.readFileSync(file, "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const viewOf = (room: SizeLimitRoom) => chatInView(buildSessionContext(entriesOf(liveFile(room))).messages as any);
const segmentsOf = (room: SizeLimitRoom) => closedSegmentFiles(rooms.roomDir(room.id), room.conversationId);
const clockFile = (room: SizeLimitRoom) => path.join(rooms.roomDir(room.id), "runtime", "chat-calls", `${room.conversationId}.json`);
const long = (n: number) => `message ${n}: ${"words that fill the window ".repeat(70)}`;
/** The numbers a model gives the room, by the start text and tools of the newest chat request. */
const numbersOn = (contextWindow: number, model: string) => {
	const last = [...rooms.gateway.sent].reverse().find((_, at) => !rooms.gateway.requests[rooms.gateway.requests.length - 1 - at]!.summary)!;
	return roomNumbers({ provider: "openai-compatible", model, contextWindow }, startTextTokens(startTextOf(last.messages), last.tools));
};

try {
	await rooms.open();
	const room = await rooms.room("Model Switch");

	await row("1 a switch to a smaller model is not a pause, and that model's numbers apply before its first call", async () => {
		// Past the smaller model's mark, below the first model's: nothing is due on the first model, at a pause or not.
		for (let n = 1; n === 1 || viewOf(room) < numbersOn(HALF.contextWindow, HALF.id).mark + 2_000; n += 1) {
			assert(n <= 60, "the view never passed the smaller model's mark");
			await room.say(long(n));
		}
		const big = numbersOn(BIG, "room-model");
		const half = numbersOn(HALF.contextWindow, HALF.id);
		assert(viewOf(room) < big.mark && viewOf(room) < half.net && viewOf(room) < half.chatRoom, `the view ${viewOf(room)} sits below the first model's mark ${big.mark} and the smaller one's net ${half.net} and room ${half.chatRoom}`);
		// Every message so far is learned, so only the pause decides.
		addLearnedEntries(liveFile(room), entriesOf(liveFile(room)).filter((entry) => entry.type === "message" || entry.type === "custom_message").map((entry) => entry.id));
		const clock = fs.readFileSync(clockFile(room), "utf-8");

		const switched = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/switch-model`, "POST", { provider: "openai-compatible", model: HALF.id });
		assert(switched.status === 200, `the switch goes through: ${switched.status} ${JSON.stringify(switched.body)}`);
		assert(fs.readFileSync(clockFile(room), "utf-8") === clock, "the switch leaves the pause clock as the last call left it");

		const parts = segmentsOf(room).length;
		const midBurst = await room.say("a message right after the switch");
		assert(segmentsOf(room).length === parts && !midBurst.requests.some((request) => request.summary), "mid-burst after the switch the message goes as it is: the switch is no pause");
		assert(JSON.parse(fs.readFileSync(clockFile(room), "utf-8")).endedAt !== JSON.parse(clock).endedAt, "the message's own call moves the clock");

		addLearnedEntries(liveFile(room), entriesOf(liveFile(room)).filter((entry) => entry.type === "message" || entry.type === "custom_message").map((entry) => entry.id));
		const now = JSON.parse(fs.readFileSync(clockFile(room), "utf-8"));
		fs.writeFileSync(clockFile(room), `${JSON.stringify({ ...now, endedAt: new Date(Date.now() - 6 * 60_000).toISOString() })}\n`);
		const after = await room.say("the first message after the pause");
		assert(segmentsOf(room).length === parts + 1 && !after.requests.some((request) => request.summary), `after the pause the room's cut is taken on the smaller model's numbers, with no summary call: ${segmentsOf(room).length - parts} parts closed`);
	});
} finally {
	await rooms.close();
}

if (failures.length) {
	console.error(`memory-model-switch-smoke: ${failures.length} failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("memory-model-switch-smoke: ok");
