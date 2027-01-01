// One message that nearly fills what the AI reads at once never closes the room: the messages after it are answered.
// The usual cut keeps the newest messages whole, so the long one stayed, and every later message was refused for its
// length, however short. End to end on a real server, with a stand-in model that counts and refuses as a provider does.
// - the long message is answered, the short one after it too, after one refusal, and the one after that at once;
// - what the model reads then holds a summary in place of the long message, whose own words stay in the chat's file;
// - a message that is too long by itself is still refused, and the short one after it is answered.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { assert, SizeLimitRooms, type SizeLimitRoom, useScratchHome, waitUntil } from "./size-limit-setup.js";

const WINDOW = 128_000;
const rooms = new SizeLimitRooms({ contextWindow: WINDOW, settings: {} });
useScratchHome(rooms.home);
const { gateway } = rooms;
gateway.windows = { "room-model": WINDOW };
/** What a room model of the stand-in asks for its answer (size-limit-setup.ts). */
const ANSWER_ROOM = 16_384;
const LINE = "the supplier's terms, read out line by line";
const words = (tokens: number) => `${LINE}: ${"word ".repeat(Math.ceil((tokens * 4) / 5))}`;

/** A message and all that was asked for it, the runtime's own second request after a refusal included. */
async function say(room: SizeLimitRoom, text: string, waits = 20_000) {
	const from = room.start(text);
	const answered = () => room.framesFrom(from.frames).some(({ event }) => event?.type === "message_end" && event.message?.role === "assistant" && event.message.content?.some((part: { type: string }) => part.type === "text"));
	await waitUntil(answered, `"${text.slice(0, 40)}" is answered`, waits).catch(() => {});
	await room.settled("the turn settles");
	const chats = gateway.requests.slice(from.requests).filter((request) => !request.summary);
	return { answered: answered(), refusals: chats.filter((request) => request.refused).length, chats: chats.length, last: chats.at(-1)?.tokens ?? 0 };
}

let failed = false;
try {
	await rooms.open();
	const room = await rooms.room("Terms");
	const first = await say(room, "Hello");
	assert(first.answered && first.refusals === 0, "the first message is answered");
	const fills = WINDOW - ANSWER_ROOM - first.last - 600;

	gateway.answerChars = 4_000;
	const long = await say(room, words(fills));
	assert(long.answered && long.refusals === 0, `the long message is answered: ${JSON.stringify(long)}`);
	gateway.answerChars = 0;

	const short = await say(room, "And in one sentence?");
	assert(short.answered && short.refusals === 1 && short.chats === 2, `the short message after it is answered, after one refusal: ${JSON.stringify(short)}`);
	assert(short.last < first.last + 20_000, `the long message no longer goes along: ${short.last}`);
	assert(gateway.sent.at(-1)!.messages.some((message) => message.role === "user" && message.text.includes("And in one sentence?")), "the question itself is sent");

	const next = await say(room, "Thank you. What is next?");
	assert(next.answered && next.chats === 1, `the message after that is answered at once: ${JSON.stringify(next)}`);
	const dir = rooms.roomDir(room.id);
	const kept = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((each) => each.endsWith(".jsonl")).some((each) => fs.readFileSync(path.join(dir, each), "utf-8").includes(LINE));
	assert(kept, "the long message's own words stay in the room");

	const over = await say(room, words(WINDOW), 5_000);
	assert(!over.answered && over.refusals === over.chats, `a message too long by itself is refused: ${JSON.stringify(over)}`);
	const after = await say(room, "Never mind. Are you there?");
	assert(after.answered, `the room answers after it: ${JSON.stringify(after)}`);
	console.log("long message then short smoke passed");
} catch (error) {
	failed = true;
	console.error(error);
} finally {
	await rooms.close();
}
process.exit(failed ? 1 : 0);
