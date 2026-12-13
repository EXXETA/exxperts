// The trial for a one-chat room's shortening and its segments, run by hand: a
// real server on a scratch home, rooms over their sockets, and a stand-in model
// on windows of 32K, 64K and 200K that counts each request as the app estimates
// it (4 characters a token), reports that usage, and refuses a request whose
// prompt and answer room pass its window with a provider's too-long words. It
// prints the numbers; nothing here is a smoke.
//
// Each window runs:
// - b: a room whose every message is learned after its answer, with messages
//   and answers of mixed sizes, until it has shortened a few times: which
//   shortening came first each time (the room's net before her message, or the
//   runtime's threshold or overflow), each turn's growth, and, from those, the
//   share the room would take first at each margin under the runtime's limit;
// - f's net part, then a and e: a room with Memory off, nothing learned, past
//   the net (no shortening there and no summary call), then one message that
//   takes the request past the window: refused, shortened by the runtime's
//   overflow path and asked again once, nothing lost; the segment closes when
//   that turn ends and the start text is rebuilt;
// - j: the same room once everything is learned, until it shortens again: the
//   summary is dropped, the new session file holds none, and the model is
//   never sent an empty one;
// - h: a room with Memory off whose record reaches the item cap: the segment
//   closes when the turn ends, and the next request differs from the last one
//   before the close only by the turn between them.
//
// Learning paused (h's second half, f's last part) is the pause, which a later
// step builds: not run here.
//
// Run from the repository root:
//   npx --no tsx apps/web-server/scripts/memory-segments-trial.ts [--out <file.json>] [--windows 32k,64k,200k]
import fs from "node:fs";
import path from "node:path";
import { buildSessionContext, parseSessionEntries, type SessionEntry } from "@exxeta/exxperts-runtime";
import { SizeLimitRooms, type SizeLimitRoom, startTextOf, type Turn, waitUntil } from "./size-limit-setup.js";

const args = process.argv.slice(2);
const outFile = args.includes("--out") ? path.resolve(args[args.indexOf("--out") + 1]!) : undefined;
const WINDOWS = [
	{ label: "32k", model: "room-model", contextWindow: 32_768, scale: 1, shortenings: 12 },
	{ label: "64k", model: "w64k", contextWindow: 65_536, scale: 2, shortenings: 4 },
	{ label: "200k", model: "w200k", contextWindow: 200_000, scale: 4, shortenings: 2 },
].filter((window) => !args.includes("--windows") || args[args.indexOf("--windows") + 1]!.split(",").includes(window.label));

const rooms = new SizeLimitRooms({ contextWindow: 32_768, models: [{ id: "w64k", contextWindow: 65_536 }, { id: "w200k", contextWindow: 200_000 }], settings: {} });
for (const window of WINDOWS) rooms.gateway.windows[window.model] = window.contextWindow;
rooms.gateway.windows["room-model"] = 32_768;
rooms.gateway.summaryChars = 2_400;
// The trial writes through the app's own writers on the server's home: the switch, and learned ids.
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.dirname(rooms.roomDir("x"));
const { setOneChat } = await import("../src/one-chat-switch.js");
const { memoryOn } = await import("../src/memory-switch.js");
const { addLearnedEntries } = await import("../src/room-learned-mark.js");
const { closedSegmentFiles, readClosedSegment } = await import("../src/room-segments.js");
const { roomNumbers, startTextTokens, chatInView, SMALLEST_MARGIN } = await import("../src/room-shortening-numbers.js");
const { SEGMENT_ITEM_LIMIT, sessionPathOf } = await import("../src/room-segment-close.js");
const { readLearnedEntries } = await import("../src/room-learned-mark.js");

const SUMMARY_WORDS = "was compacted into the following summary";
const recordOf = (room: SizeLimitRoom) => JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8"));
const liveFile = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), recordOf(room).runtime.sessionFileRelPath);
const entriesOf = (file: string): SessionEntry[] => parseSessionEntries(fs.readFileSync(file, "utf-8")).filter((entry): entry is SessionEntry => entry.type !== "session");
const segmentsOf = (room: SizeLimitRoom) => closedSegmentFiles(rooms.roomDir(room.id), room.conversationId);
const viewOf = (room: SizeLimitRoom) => chatInView(buildSessionContext(entriesOf(liveFile(room))).messages as any);
const holds = (file: string, words: string) => entriesOf(file).some((entry) => entry.type === "message" && JSON.stringify((entry as any).message.content).includes(words));
/** Every entry with words in the live file and in every closed part, marked learned, as a learn marks them. */
const learnAll = (room: SizeLimitRoom) => {
	const files = [liveFile(room), ...segmentsOf(room).map((file) => path.join(rooms.roomDir(room.id), readClosedSegment(file)!.session.sessionFileRelPath))];
	for (const file of files) addLearnedEntries(file, entriesOf(file).filter((entry) => entry.type === "message" || entry.type === "custom_message").map((entry) => entry.id));
};
/** The room's numbers, from the newest chat request's start text and tools. */
const numbersOf = (window: (typeof WINDOWS)[number]) => {
	const at = rooms.gateway.requests.map((request) => !request.summary).lastIndexOf(true);
	const sent = rooms.gateway.sent[at]!;
	return roomNumbers({ provider: "openai-compatible", model: window.model, contextWindow: window.contextWindow }, startTextTokens(startTextOf(sent.messages), sent.tools));
};
const words = (label: string, tokens: number) => `${label}: ${"the supplier list for the spring order is long and every line matters here. ".repeat(Math.ceil((tokens * 4) / 76))}`.slice(0, Math.max(label.length + 2, tokens * 4));
/** One message, its answer `answerTokens` long; the turn and what shortened in it. */
async function turn(room: SizeLimitRoom, text: string, answerTokens: number, retried = false): Promise<Turn & { shortened: string[]; ends: unknown[]; closed: number }> {
	rooms.gateway.answerChars = answerTokens * 4;
	const before = segmentsOf(room).length;
	const from = room.start(text);
	// The runtime asks again after its overflow shortening once the first attempt has ended.
	if (retried) await waitUntil(() => room.framesFrom(from.frames).some((frame) => frame.event?.type === "message_end" && JSON.stringify(frame.event.message?.content ?? "").includes("Answered: ")), "the model is asked again and answers", 120_000).catch(() => undefined);
	const ended = await room.ended(from, text.slice(0, 30));
	const shortened = ended.frames.filter((frame) => frame.event?.type === "compaction_start").map((frame) => String(frame.event.reason));
	const ends = ended.frames.filter((frame) => frame.event?.type === "compaction_end").map((frame) => ({ reason: frame.event.reason, result: Boolean(frame.event.result), tokensBefore: frame.event.result?.tokensBefore, aborted: frame.event.aborted, error: frame.event.errorMessage }));
	return { ...ended, shortened, ends, closed: segmentsOf(room).length - before };
}
/** What the newest chat request held beyond what the room counts: the model's count less the start text and the chat in view before the answer. */
function countGap(room: SizeLimitRoom, startText: number): number {
	const messages = buildSessionContext(entriesOf(liveFile(room))).messages as any[];
	const sent = messages.at(-1)?.role === "assistant" ? messages.slice(0, -1) : messages;
	return (lastChat()?.tokens ?? 0) - startText - chatInView(sent);
}
/** A one-chat room on this window's model, picked as a person picks it, since the room's own model would win. */
async function openRoom(name: string, window: (typeof WINDOWS)[number]): Promise<SizeLimitRoom> {
	const room = await rooms.room(name, (id) => setOneChat(id, true), window.model);
	if (window.model === "room-model") return room;
	const switched = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/switch-model`, "POST", { provider: "openai-compatible", model: window.model });
	if (switched.status !== 200) throw new Error(`${name}: the switch to ${window.model} is refused: ${switched.status} ${JSON.stringify(switched.body).slice(0, 300)}`);
	return room;
}
/** Who shortened in a turn: the room's net before her message ("manual"), the runtime's threshold or its overflow. */
const who = (shortened: string[]) => (shortened.includes("manual") ? "room-net" : shortened.includes("overflow") ? "runtime-overflow" : shortened.includes("threshold") ? "runtime-threshold" : "none");
const summaryCalls = (t: Turn) => t.requests.filter((request) => request.summary).length;
/** The newest chat request the model answered, from request `from` on. */
const lastChat = (from = 0) => rooms.gateway.requests.slice(from).reverse().find((request) => !request.summary && !request.refused);
const emptySummarySent = () => rooms.gateway.sent.some((request) => request.messages.some((message) => /<summary>\s*<\/summary>/.test(message.text)));

// A fixed sequence of sizes, the same on every run: messages mostly short, answers longer.
let seed = 6;
const random = () => {
	seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
	return seed / 2_147_483_648;
};
const pick = (values: number[]) => values[Math.floor(random() * values.length)]!;
const MESSAGE_TOKENS = [40, 80, 150, 300, 600, 1_200, 2_500];
const ANSWER_TOKENS = [150, 300, 600, 900, 1_500];

const results: Record<string, any> = {};
const say = (line: string) => console.log(line);

try {
	await rooms.open();
	for (const window of WINDOWS) {
		const out: Record<string, any> = (results[window.label] = {});
		say(`\n== ${window.label} (${window.contextWindow}) ==`);

		// b: every message learned after its answer.
		{
			const room = await openRoom(`b ${window.label}`, window);
			const shortenings: { turn: number; who: string; viewBefore: number; viewAfter: number; summaryCalls: number; closed: number; ends: unknown[] }[] = [];
			const growths: number[] = [];
			const gaps: number[] = [];
			let numbers: ReturnType<typeof numbersOf> | undefined;
			for (let n = 1; shortenings.length < window.shortenings && n <= 400 * window.scale; n += 1) {
				const viewBefore = viewOf(room);
				const t = await turn(room, words(`message ${n}`, pick(MESSAGE_TOKENS) * window.scale), pick(ANSWER_TOKENS) * window.scale);
				if (!t.answer.includes("Answered:")) throw new Error(`b ${window.label}: message ${n} is not answered: ${JSON.stringify(t.failures).slice(0, 400)}`);
				numbers ??= numbersOf(window);
				if (!t.shortened.length) gaps.push(countGap(room, numbers.startText));
				learnAll(room);
				const viewAfter = viewOf(room);
				if (t.shortened.length) shortenings.push({ turn: n, who: who(t.shortened), viewBefore, viewAfter, summaryCalls: summaryCalls(t), closed: t.closed, ends: t.ends });
				else growths.push(viewAfter - viewBefore);
			}
			const margins = [250, 500, 1_000, 2_000, 3_000, 4_000];
			// A turn that grows the view by g lands in a band m wide under the limit with chance min(1, m / g), for a band anywhere.
			const roomFirstAt = Object.fromEntries(margins.map((margin) => [margin, Number((growths.reduce((sum, g) => sum + Math.min(1, margin / Math.max(1, g)), 0) / growths.length).toFixed(2))]));
			const byWho: Record<string, number> = {};
			for (const s of shortenings) byWho[s.who] = (byWho[s.who] ?? 0) + 1;
			out.b = { numbers, smallestMargin: SMALLEST_MARGIN, shortenings, byWho, turns: growths.length + shortenings.length, growth: { median: growths.sort((a, b) => a - b)[Math.floor(growths.length / 2)], max: growths.at(-1) }, roomFirstAtMargin: roomFirstAt, countGap: { min: Math.min(...gaps), max: Math.max(...gaps) } };
			say(`b: numbers ${JSON.stringify(numbers)}`);
			say(`b: ${shortenings.length} shortenings over ${out.b.turns} turns: ${JSON.stringify(out.b.byWho)}; summary calls ${shortenings.reduce((sum, s) => sum + s.summaryCalls, 0)}`);
			for (const s of shortenings) say(`   turn ${s.turn}: ${s.who}, view ${s.viewBefore} -> ${s.viewAfter}, summary calls ${s.summaryCalls}, closed ${s.closed}, ends ${JSON.stringify(s.ends)}`);
			say(`b: the model counts ${out.b.countGap.min} to ${out.b.countGap.max} tokens more than the room's start text and chat in view`);
			say(`b: growth per turn median ${out.b.growth.median}, max ${out.b.growth.max}; the room first, by margin: ${JSON.stringify(roomFirstAt)} (SMALLEST_MARGIN ${SMALLEST_MARGIN})`);
			room.close();
		}

		// f's net part, a and e: Memory off, nothing learned.
		{
			const room = await openRoom(`f ${window.label}`, window);
			const f: Record<string, any> = { memoryOn: memoryOn(room.id), pastNet: [] };
			const from = rooms.gateway.requests.length;
			const limit = window.contextWindow - 16_384;
			let n = 0;
			let last: Awaited<ReturnType<typeof turn>> | undefined;
			// Grow by about 1,000 tokens a turn while the next turn surely stays under the runtime's limit.
			for (;;) {
				const chat = lastChat(from);
				const used = (chat?.tokens ?? 0) + 250;
				if (used + 1_400 >= limit) break;
				n += 1;
				last = await turn(room, words(`stretch ${n}`, 750), 250);
				const numbers = numbersOf(window);
				const view = viewOf(room);
				if (last.shortened.length || last.closed) throw new Error(`f ${window.label}: shortened before the limit at ${view} (${who(last.shortened)})`);
				if (view >= numbers.net) f.pastNet.push({ turn: n, view, summaryCalls: summaryCalls(last) });
				f.numbers = numbers;
			}
			f.turns = n;
			f.viewAtEnd = viewOf(room);
			f.netSummaryCalls = f.pastNet.reduce((sum: number, row: any) => sum + row.summaryCalls, 0);
			say(`f: Memory ${f.memoryOn ? "on" : "off"}; ${f.pastNet.length} turns past the net (${f.numbers.net}) with no shortening; summary calls there ${f.netSummaryCalls}; view ${f.viewAtEnd} of chat room ${f.numbers.chatRoom}`);
			out.f = f;

			// a and e: one message that takes the request past the window.
			const chat = lastChat(from)!;
			const message = words("the long one", limit - chat.tokens! + 800);
			const fileBefore = liveFile(room);
			const segmentsBefore = segmentsOf(room).length;
			const t = await turn(room, message, 250, true);
			const kinds = t.requests.map((request) => (request.summary ? "summary" : request.refused ? "refused" : "chat"));
			await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`);
			const record = recordOf(room);
			out.a = { kinds, answered: t.answer.includes("Answered:"), shortened: t.shortened, ends: t.ends, messageKept: holds(liveFile(room), "the long one"), failures: t.failures.map((frame) => frame.event?.failure ?? frame.message ?? frame.type) };
			out.e = { closed: segmentsOf(room).length - segmentsBefore, fileMoved: liveFile(room) !== fileBefore, startText: record.runtime.bootPromptSnapshotRelPath, startTextExists: fs.existsSync(path.join(rooms.roomDir(room.id), record.runtime.bootPromptSnapshotRelPath)) };
			say(`a: requests ${JSON.stringify(kinds)}, answered ${out.a.answered}, her message in the live file ${out.a.messageKept}, shortened by ${JSON.stringify(t.shortened)}, ends ${JSON.stringify(t.ends)}, failures ${JSON.stringify(out.a.failures)}`);
			say(`e: segments closed ${out.e.closed}, live file moved ${out.e.fileMoved}, start text ${out.e.startText} (${out.e.startTextExists ? "on disk" : "missing"})`);

			// j: everything learned; until the room shortens again.
			learnAll(room);
			const summaryBefore = entriesOf(liveFile(room)).some((entry) => entry.type === "compaction");
			const j: Record<string, any> = { summaryBefore };
			for (let m = 1; m <= 200; m += 1) {
				const next = await turn(room, words(`after ${m}`, 750), 250);
				learnAll(room);
				if (next.shortened.length) {
					const sentAfter = rooms.gateway.sent.at(-1)!;
					j.turn = m;
					j.who = who(next.shortened);
					j.summaryCalls = summaryCalls(next);
					j.summaryInNewFile = entriesOf(liveFile(room)).some((entry) => entry.type === "compaction");
					j.summarySentAfter = sentAfter.messages.some((message) => message.text.includes(SUMMARY_WORDS));
					j.emptySummaryEverSent = emptySummarySent();
					j.closed = next.closed;
					// What a kept summary still covers that is not learned: each closed part up to the end of its stretch.
					j.unlearnedInClosedParts = segmentsOf(room).map((file) => {
						const segment = readClosedSegment(file)!;
						const closedFile = path.join(rooms.roomDir(room.id), segment.session.sessionFileRelPath);
						const onPath = sessionPathOf(closedFile);
						const end = onPath.findIndex((entry) => entry.id === segment.session.stretchEndsAt);
						const learned = readLearnedEntries(closedFile);
						return (end < 0 ? onPath : onPath.slice(0, end + 1)).filter((entry) => (entry.type === "message" || entry.type === "custom_message") && !learned.has(entry.id)).map((entry) => `${path.basename(closedFile)}:${entry.type}:${(entry as any).message?.role ?? (entry as any).customType}`);
					});
					break;
				}
			}
			out.j = j;
			say(`j: a summary before ${summaryBefore}; shortened at turn ${j.turn} by ${j.who}, summary calls ${j.summaryCalls}, closed ${j.closed}; summary in the new file ${j.summaryInNewFile}, sent after ${j.summarySentAfter}; an empty summary ever sent ${j.emptySummaryEverSent}; unlearned in closed parts ${JSON.stringify(j.unlearnedInClosedParts)}`);
			room.close();
		}

		// h: Memory off, the record at the item cap.
		{
			const room = await openRoom(`h ${window.label}`, window);
			for (let n = 1; n <= 4; n += 1) await turn(room, words(`short ${n}`, 60), 60);
			const record = recordOf(room);
			const padding = Array.from({ length: SEGMENT_ITEM_LIMIT - record.items.length }, (_, i) => ({ kind: i % 2 ? "assistant" : "user", id: `${room.conversationId}-pad-${i}`, text: `earlier ${i}` }));
			const put = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}`, "PUT", { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: window.model }, items: [...padding, ...record.items] });
			if (put.status !== 200) throw new Error(`h ${window.label}: the padded record is refused: ${put.status}`);
			const segmentsBefore = segmentsOf(room).length;
			const atCap = await turn(room, words("at the cap", 60), 60);
			const lastBefore = rooms.gateway.sent.at(-1)!;
			const closed = segmentsOf(room).length - segmentsBefore;
			const after = await turn(room, words("after the cap", 60), 60);
			const firstAfter = rooms.gateway.sent.at(-1)!;
			const strip = (request: typeof lastBefore) => request.messages.filter((message) => message.role !== "system");
			const systemSame = startTextOf(lastBefore.messages) === startTextOf(firstAfter.messages);
			const beforeMessages = strip(lastBefore);
			const afterMessages = strip(firstAfter);
			const prefixSame = beforeMessages.every((message, i) => afterMessages[i]?.role === message.role && afterMessages[i]?.text === message.text);
			const between = afterMessages.slice(beforeMessages.length).map((message) => `${message.role}:${message.text.slice(0, 24)}`);
			out.h = { memoryOn: memoryOn(room.id), closed, systemSame, prefixSame, between, answered: atCap.answer.includes("Answered:") && after.answer.includes("Answered:"), itemsAfter: recordOf(room).items.length };
			say(`h: Memory ${out.h.memoryOn ? "on" : "off"}; closed ${closed}; start text the same ${systemSame}; the earlier messages the same ${prefixSame}; between them ${JSON.stringify(between)}; items now ${out.h.itemsAfter}`);
			room.close();
		}
	}
} catch (error) {
	console.error(error instanceof Error ? error.stack : String(error));
	console.error(rooms.output.join("").slice(-3000));
	process.exitCode = 1;
} finally {
	if (outFile) fs.writeFileSync(outFile, `${JSON.stringify(results, null, 2)}\n`);
	await rooms.close();
}
process.exit(process.exitCode ?? 0);
