// A full chat whose summary can't be written, end to end on a real server with a counting stand-in model. Each row counts
// every request the person's messages make, because each one is paid for or taken off an account's limit:
// - the account's limit refuses the summary, or it comes back cut off at the output limit: asked for once, the chat is
//   shortened by the app (summary-writers.ts), and each message after it is one request;
// - the account's limit refuses everything: one request a message, never asked again behind the person's back, and the
//   chat goes over to another AI at once, a smaller one too, without asking the one at its limit;
// - a summary that works is written once, as before;
// - a paste too long to cut anything around it: no summary is asked for at any message;
// - no connection: nothing of the chat is given up, and the summary is written once the connection is back;
// - the AI picked for the notes writes the summary only where it is a small one of the chat's own provider;
// - a server killed after the app's own shortening, and a scheduled run on a full chat: one request a message.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { assert, SizeLimitRooms, type SizeLimitRoom, useScratchHome, waitUntil } from "./size-limit-setup.js";

const WINDOW = 64_000;
/** The runtime shortens a chat past this: the window less its reserve. */
const FULL = WINDOW - 16_384;
const ACCOUNT_LIMIT = { status: 429, body: { error: { type: "rate_limit_error", message: "This request would exceed your account's rate limit. Please try again later." } } };

const rooms = new SizeLimitRooms({ contextWindow: WINDOW, models: [{ id: "other-model", contextWindow: WINDOW }, { id: "small-model", contextWindow: 40_000 }], settings: {} });
useScratchHome(rooms.home);
const { BRIEF_HEADING, writersFor } = await import("../src/summary-writers.js");
const { setPickForAllRooms } = await import("../src/memory-learn-small-model.js");
const { gateway } = rooms;

let failed = 0;
async function row(name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		failed += 1;
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
	} finally {
		Object.assign(gateway, { refuseSummaries: 0, refuseChats: 0, cutSummaries: 0, summaryChars: 0, answerChars: 0, down: false });
	}
}

const words = (n: number, tokens: number) => `message ${n}: ${"we went over the supplier's terms once more and wrote down who owns each step ".repeat(Math.ceil(tokens / 20))}`;
const since = (from: number) => {
	const all = gateway.requests.slice(from);
	return { summaries: all.filter((request) => request.summary).map((request) => request.model), chats: all.filter((request) => !request.summary).map((request) => request.model) };
};
/** Sends a message and waits for its answer or its failure, and for the shortening after it. */
async function say(room: SizeLimitRoom, text: string) {
	const from = room.start(text);
	const types = () => room.framesFrom(from.frames).map((frame) => frame.event?.type as string | undefined);
	await waitUntil(() => types().includes("agent_end"), `"${text.slice(0, 30)}" ends`, 60_000);
	await room.settled("the message settles");
	await new Promise((resolve) => setTimeout(resolve, 300));
	await waitUntil(() => types().filter((type) => type === "compaction_start").length === types().filter((type) => type === "compaction_end").length, "the shortening ends", 60_000);
	const frames = room.framesFrom(from.frames);
	return { ...since(from.requests), failures: frames.flatMap((frame) => frame.event?.failure ?? []), answered: frames.some((frame) => frame.event?.type === "message_end" && frame.event.message?.role === "assistant" && frame.event.message.stopReason === "stop") };
}
/** A room whose chat is just under full, so its next long message fills it. */
async function nearlyFull(name: string): Promise<SizeLimitRoom> {
	const room = await rooms.room(name);
	for (let n = 1; (gateway.requests.at(-1)?.tokens ?? 0) < FULL - 9_000 || n === 1; n += 1) {
		assert(n <= 20, "the chat never filled");
		assert((await say(room, words(n, 6_000))).answered, `message ${n} is answered`);
	}
	return room;
}
const FILLS = words(99, 9_500);
const switchTo = (room: SizeLimitRoom, model: string) => rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/switch-model`, "POST", { provider: "openai-compatible", model });
/** The newest summary in the chat's file. */
function summaryOf(room: SizeLimitRoom): string {
	const record = JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
	const lines = fs.readFileSync(path.join(rooms.roomDir(room.id), record.runtime.sessionFileRelPath), "utf-8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
	return lines.filter((line) => line.type === "compaction").at(-1)?.summary ?? "";
}
/** Three short messages, each one request, answered. */
async function threeMore(room: SizeLimitRoom, model = "room-model") {
	for (const n of [1, 2, 3]) {
		const turn = await say(room, `short question ${n}`);
		assert(turn.answered && turn.summaries.length === 0 && JSON.stringify(turn.chats) === JSON.stringify([model]), `short question ${n} is one request to ${model}, got ${JSON.stringify(turn)}`);
	}
}

try {
	await rooms.open();
	for (const model of ["room-model", "other-model", "small-model"]) gateway.windows[model] = 200_000;

	for (const [why, set] of [
		["the account's limit refuses the summary", () => Object.assign(gateway, { refusal: ACCOUNT_LIMIT, refuseSummaries: 1_000 })],
		["the summary is cut off at the output limit", () => Object.assign(gateway, { cutSummaries: 1_000 })],
	] as const) {
		await row(`${why}: it is asked for once, and every message after it is one request`, async () => {
			const room = await nearlyFull(`Asks once ${why.length}`);
			set();
			const turn = await say(room, FILLS);
			assert(turn.answered && turn.chats.length === 1 && turn.summaries.length === 1, `one answer and one summary asked for, got ${JSON.stringify(turn)}`);
			assert(summaryOf(room).includes(BRIEF_HEADING) && summaryOf(room).includes("- Asked: message"), `the app shortened the chat, got ${summaryOf(room).slice(0, 200)}`);
			await threeMore(room);
			room.close();
		});
	}

	await row("the account's limit refuses everything: one request a message, and the full chat goes over to another AI, which answers", async () => {
		const room = await nearlyFull("All at the limit");
		await say(room, words(50, 3_000));
		Object.assign(gateway, { refusal: ACCOUNT_LIMIT, refuseSummaries: 1_000, refuseChats: 1_000 });
		for (const n of [1, 2, 3]) {
			const turn = await say(room, `question at the limit ${n}`);
			assert(!turn.answered && turn.chats.length === 1 && turn.summaries.length === 0 && turn.failures.at(-1) === "quota", `one request, named as the limit, got ${JSON.stringify(turn)}`);
		}
		gateway.refuseChats = 0;
		const from = gateway.requests.length;
		const switched = await switchTo(room, "small-model");
		assert(switched.status === 200, `the smaller AI takes over, got ${switched.status} ${JSON.stringify(switched.body)}`);
		const asked = since(from);
		assert(!asked.summaries.includes("room-model") && asked.summaries.length <= 1 && asked.chats.length === 0, `the AI at its limit is not asked, got ${JSON.stringify(asked)}`);
		await threeMore(room, "small-model");
		room.close();
	});

	await row("a pick for the notes sends the chat to no other company, and to no larger AI", async () => {
		const room = await rooms.room("Who writes");
		const chat = { provider: "anthropic", model: "claude-opus-5-5" };
		// Everything is connected here, so only the rule itself keeps an AI out.
		const everything = { availability: () => ({ ok: true }), registry: { find: () => ({ contextWindow: 200_000 }) } } as unknown as Parameters<typeof writersFor>[1];
		const writers = () => writersFor({ agentId: room.id, chat }, everything).map((each) => `${each.provider}/${each.model}`).join(", ");
		const own = "anthropic/claude-opus-5-5";
		try {
			for (const [pick, asked] of [
				[null, `anthropic/claude-haiku-5-5, ${own}`],
				["chat", own],
				[{ provider: "openai", model: "gpt-6-luna" }, own],
				[{ provider: "anthropic-api-key", model: "claude-haiku-5-5" }, own],
				[{ provider: "anthropic", model: "claude-fable-5-2" }, own],
				[{ provider: "anthropic", model: "claude-haiku-5-5" }, `anthropic/claude-haiku-5-5, ${own}`],
			] as const) {
				setPickForAllRooms("anthropic", pick);
				assert(writers() === asked, `notes by ${JSON.stringify(pick)}: ${asked} should be asked, got ${writers()}`);
			}
		} finally {
			setPickForAllRooms("anthropic", null);
		}
		room.close();
	});

	await row("a summary that works is written once", async () => {
		const room = await nearlyFull("Summary works");
		gateway.summaryChars = 4_000;
		const turn = await say(room, FILLS);
		assert(turn.answered && turn.summaries.length === 1 && !summaryOf(room).includes(BRIEF_HEADING), `one summary, by the AI, got ${JSON.stringify(turn)}`);
		await threeMore(room);
		room.close();
	});

	await row("a paste that fills the chat by itself: no summary is asked for that would gain nothing", async () => {
		const room = await rooms.room("Long paste");
		await say(room, "hello");
		const turn = await say(room, words(1, FULL - 6_000));
		assert(turn.answered && turn.summaries.length === 0, `the paste is answered with no summary, got ${JSON.stringify(turn)}`);
		room.close();
	});

	await row("no connection: the chat is left whole, and the summary is written once the connection is back", async () => {
		const room = await nearlyFull("No connection");
		await say(room, words(50, 3_000));
		gateway.down = true;
		assert(!(await say(room, FILLS)).answered && summaryOf(room) === "", "nothing is answered, and nothing of the chat is given up");
		gateway.down = false;
		const turn = await say(room, FILLS);
		await threeMore(room);
		assert(turn.answered && turn.summaries.length === 1 && !summaryOf(room).includes(BRIEF_HEADING), `one summary by the AI, got ${JSON.stringify(turn)}`);
		room.close();
	});

	await row("a server killed after the app's own shortening: the chat opens again shortened, one request a message", async () => {
		const room = await nearlyFull("Killed after");
		Object.assign(gateway, { refusal: ACCOUNT_LIMIT, refuseSummaries: 1_000 });
		await say(room, FILLS);
		await rooms.restart();
		await room.connect();
		await threeMore(room);
		assert(gateway.requests.at(-1)!.tokens! < FULL / 1.5, `the chat stays short, got ${gateway.requests.at(-1)!.tokens}`);
		room.close();
	});

	await row("a scheduled run that fills the chat: one shortening asked for, and the next messages are one request each", async () => {
		const room = await nearlyFull("Scheduled");
		// A run reads fewer tools than the page's chat, so a long answer fills it.
		for (let n = 20; gateway.requests.at(-1)!.tokens! < FULL - 4_000; n += 1) await say(room, words(n, 1_000));
		Object.assign(gateway, { refusal: ACCOUNT_LIMIT, refuseSummaries: 1_000, answerChars: 40_000 });
		room.close();
		const from = gateway.requests.length;
		const made = await rooms.json(`/api/persistent-agents/${room.id}/schedules`, "POST", { name: "The long run", type: "once", schedule: "+1s", prompt: "Write the long report.", enabled: true });
		assert(made.status === 200 || made.status === 201, `the task is made, got ${made.status} ${JSON.stringify(made.body).slice(0, 300)}`);
		await waitUntil(() => since(from).chats.length >= 1, "the run asks its model", 60_000);
		await waitUntil(async () => summaryOf(room).includes(BRIEF_HEADING), "the run's chat is shortened", 60_000);
		await room.settled("the run settles", 60_000);
		// One shortening: where it cuts inside the long answer's turn, the chat before and the turn's start are two requests.
		assert([1, 2].includes(since(from).summaries.length) && since(from).chats.length === 1, `one answer and one shortening asked for, got ${JSON.stringify(since(from))}`);
		gateway.answerChars = 0;
		await room.connect();
		await threeMore(room);
		room.close();
	});
} finally {
	await rooms.close();
}
console.log(failed ? `full-chat-asks-once-smoke: ${failed} failed` : "full-chat-asks-once-smoke: ok");
process.exit(failed ? 1 : 0);
