// A chat of very long messages stays short, end to end on a real server with a counting stand-in model whose window is a
// million tokens, so its own limit never helps. The room cuts only what its notes hold, and there is always something new
// they don't hold yet: a chat that waited for all of it would grow for as long as the person goes on.
// - messages sent one right after another, the notes one message behind: the noted part is cut, with no call;
// - messages the provider counts far above the estimate: the chat is cut at the net's cap by that count;
// - long files read, of which learning reads a part: their messages never make up a mark, and are learned at the net;
// - notes that never come: nothing is cut and no summary is paid for.
// - texts pasted before the cut: the room is told, from the message after it on, that the chat began earlier and what it
//   said there stands, and its search finds a line from the middle of each text, by the name in its first line only.
// In each, what was cut had been learned, and every message was read once for the notes.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.
import fs from "node:fs";
import path from "node:path";
import { buildSessionContext, parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { promptTextOf } from "./smoke-learn-model.js";
import { assert, SizeLimitRooms, type SizeLimitRoom, useScratchHome } from "./size-limit-setup.js";

const WINDOW = 1_000_000;
const rooms = new SizeLimitRooms({ contextWindow: WINDOW, settings: {} });
useScratchHome(rooms.home);
const { gateway } = rooms;
const { JUST_BEFORE_HEADING } = await import("../src/learn-just-before.js");
const { readLearnedEntries, readSkippedEntries } = await import("../src/room-learned-mark.js");
const { closedSegmentFiles, readClosedSegment } = await import("../src/room-segments.js");
const { chatInView, MARK_CAP } = await import("../src/room-shortening-numbers.js");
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
		gateway.letLearnsGo();
		Object.assign(gateway, { countsPerEstimate: 1 });
	}
}

const fileOf = (room: SizeLimitRoom, relPath: string) => path.join(rooms.roomDir(room.id), relPath);
const liveFile = (room: SizeLimitRoom) => fileOf(room, JSON.parse(fs.readFileSync(fileOf(room, `runtime/threads/${room.conversationId}.json`), "utf-8")).runtime.sessionFileRelPath);
const entriesIn = (file: string) => parseSessionEntries(fs.readFileSync(file, "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const viewOf = (room: SizeLimitRoom) => chatInView(buildSessionContext(entriesIn(liveFile(room))).messages as never);
const partsOf = (room: SizeLimitRoom) => closedSegmentFiles(rooms.roomDir(room.id), room.conversationId);
const words = (n: number, tokens: number) => `message ${n}: ${`we went over point ${n} of the supplier's terms and wrote down who owns the step `.repeat(Math.ceil(tokens / 19))}`;

/** What a learn's call gives to note from. The last few messages of the learn before stand above it once more, each cut short, only to understand the new ones by (learn-just-before.ts). */
function readForNotes(body: string): string {
	const text = promptTextOf(body);
	const from = text.indexOf(JUST_BEFORE_HEADING);
	if (from < 0) return text;
	const after = text.indexOf("\n## ", from + 1);
	const shown = text.slice(from, after < 0 ? undefined : after);
	assert(shown.length < 2_500, `what is shown again stays short: ${shown.length} characters`);
	return text.slice(0, from) + (after < 0 ? "" : text.slice(after));
}

/** What the chat grew to, what it paid for, and what the notes read, over messages sent one right after another. */
async function talk(name: string, messages: number, say: (n: number) => string, after: () => Promise<void> = async () => {}) {
	const learns = gateway.learnCalls.length;
	const room = await rooms.room(name);
	let most = 0;
	let summaries = 0;
	let paid = 0;
	for (let n = 1; n <= messages; n += 1) {
		const turn = await room.say(say(n));
		assert(turn.answer.includes("Answered:"), `message ${n} is answered`);
		summaries += turn.requests.filter((request) => request.summary).length;
		paid += turn.requests.reduce((sum, request) => sum + (request.tokens ?? 0), 0);
		most = Math.max(most, turn.requests.filter((request) => !request.summary).at(-1)?.tokens ?? 0);
		await after();
	}
	console.log(`  measured  ${messages} messages: ${paid} tokens read, at most ${most} at once; ${partsOf(room).length} cuts, ${summaries} summaries, ${gateway.learnCalls.length - learns} notes calls`);
	const reads = new Map<string, number>();
	for (const call of gateway.learnCalls.slice(learns)) for (const said of new Set(readForNotes(call.body).match(/message \d+:/g) ?? [])) reads.set(said, (reads.get(said) ?? 0) + 1);
	const live = new Set(entriesIn(liveFile(room)).map((entry) => entry.id));
	for (const part of partsOf(room)) {
		const file = fileOf(room, readClosedSegment(part)!.session.sessionFileRelPath);
		const [learned, skipped] = [readLearnedEntries(file), readSkippedEntries(file)];
		const lost = entriesIn(file).filter((entry) => entry.type === "message" && ["user", "assistant"].includes(entry.message.role) && !live.has(entry.id) && !partsOf(room).some((other) => other !== part && entriesIn(fileOf(room, readClosedSegment(other)!.session.sessionFileRelPath)).some((each) => each.id === entry.id)) && (!learned.has(entry.id) || skipped.has(entry.id)));
		assert(lost.length === 0, `${lost.length} messages were cut before the notes held them`);
	}
	return { room, most, summaries, parts: partsOf(room).length, reads };
}
const once = (reads: Map<string, number>) => assert([...reads.values()].every((times) => times === 1), `every message is read once for the notes: ${JSON.stringify([...reads])}`);

try {
	await rooms.open();
	gateway.windows["room-model"] = WINDOW;
	gateway.answerLearns = true;

	await row("long messages one right after another, the notes one message behind: the noted part goes, without a summary", async () => {
		gateway.holdLearns = true;
		// The notes for one message come back while the next is answered.
		const { most, summaries, parts, reads } = await talk("Fast", 20, (n) => words(n, 16_000), async () => {
			gateway.heldLearns.shift()?.();
			await new Promise((resolve) => setTimeout(resolve, 250));
		});
		assert(most < NET + 60_000, `the chat never went far past the net: ${most}`);
		assert(parts >= 2 && summaries === 0, `it was cut ${parts} times, with ${summaries} summaries`);
		once(reads);
	});

	await row("a provider that counts well above the estimate: the chat is cut by that count", async () => {
		gateway.countsPerEstimate = 1.75;
		const { room, most, summaries, parts, reads } = await talk("Counted", 18, (n) => words(n, 9_000), async () => { await new Promise((resolve) => setTimeout(resolve, 1_000)); });
		assert(most * 1.75 < NET + 45_000, `the provider never counted far more than the net's cap: ${most * 1.75}`);
		assert(parts >= 2 && summaries === 0, `it was cut ${parts} times, with ${summaries} summaries; ${viewOf(room)} in view`);
		once(reads);
	});

	await row("long files read, which learning reads only in part: learned at the net, and cut", async () => {
		const pages = Array.from({ length: 24 }, (_, i) => `page-${i + 1}.txt`);
		pages.forEach((page, i) => fs.writeFileSync(path.join(rooms.home, "pictures", page), `Section ${i + 1} of the contract says who owns which step.\n`.repeat(850)));
		const { most, summaries, parts, reads } = await talk("Files", pages.length, (n) => `message ${n}: read ${pages[n - 1]}`, async () => { await new Promise((resolve) => setTimeout(resolve, 1_000)); });
		assert(most < NET + 40_000, `the chat never went far past the net: ${most}`);
		assert(parts >= 1 && summaries === 0, `it was cut ${parts} times, with ${summaries} summaries`);
		once(reads);
	});

	await row("after a cut the room is told the chat began earlier, and its search finds what was pasted there", async () => {
		const names = ["ferry", "mill", "orchard", "harbour", "quarry", "chapel", "bakery", "tannery", "bridge", "forge", "vineyard", "dairy"];
		const owner = (list: number, place: number) => `Owner${String.fromCharCode(97 + list)}${place * 7 + list}`;
		const heading = "## Earlier in this chat";
		const first = gateway.sent.length;
		const { room, parts } = await talk("Lists", names.length + 3, (n) => (n > names.length ? "One word: ready?" : `Here is the ${names[n - 1]} register, message ${n}:\n${Array.from({ length: 1_300 }, (_, i) => `Place ${i + 1}: held by ${owner(n - 1, i + 1)}.`).join("\n")}`), async () => { await new Promise((resolve) => setTimeout(resolve, 700)); });
		assert(parts === 1, `the chat is cut once: ${parts}`);
		const chats = gateway.sent.slice(first).filter((request) => request.tools.length > 0);
		const cutAt = chats.findIndex((request, index) => index > 0 && request.messages.length < chats[index - 1]!.messages.length);
		const told = (request: (typeof chats)[number]) => request.messages.filter((message) => message.text.includes(heading)).length;
		assert(chats.slice(0, cutAt).every((request) => told(request) === 0), "nothing is said of it while the room sees the whole chat");
		assert(chats.slice(cutAt).every((request) => told(request) === 1), `it is said once from the cut on: ${chats.slice(cutAt).map(told)}`);
		const { createPersistentRoomMemoryRecallTool } = await import("../src/persistent-room-memory-recall-tool.js");
		const recall = createPersistentRoomMemoryRecallTool({ roomId: room.id, resolveWindow: () => WINDOW });
		for (const [list, place] of [[0, 3], [1, 7], [2, 641], [4, 1_288]] as const) {
			const found = String(((await (recall.execute as any)("call", { query: `${names[list]} register place ${place}` })) as { content: { text: string }[] }).content[0]!.text);
			const rows = found.split(/\n\n(?=from a conversation)/).filter((each) => each.includes(`Place ${place}: held by ${owner(list, place)}.`));
			assert(rows.length === 1 && rows[0]!.includes(`the ${names[list]} register`), `place ${place} of the ${names[list]} register is found, with its register's name: ${rows.join().slice(0, 200)}`);
		}
	});

	await row("notes that never come: nothing is cut, and no summary is paid for", async () => {
		gateway.holdLearns = true;
		const { most, summaries, parts } = await talk("Unnoted", 10, (n) => words(n, 16_000));
		assert(most > NET && parts === 0 && summaries === 0, `the chat stays whole at ${most}: ${parts} cuts, ${summaries} summaries`);
	});
} catch (error) {
	failed += 1;
	console.log(`  FAIL  ${error instanceof Error ? error.message : String(error)}`);
} finally {
	await rooms.close();
}
console.log(failed === 0 ? "long messages shorten smoke passed" : `${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
