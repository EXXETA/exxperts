// The shared block a one-chat room reads: its numbers, the learned entries and
// the marks beside a session file, and its two switches.
//
// - roomNumbers gives the design's mark, net, kept tail and whether the room
//   gives the runtime its tail, on 32K, 64K, 128K, 200K Claude, 200K other,
//   272K and 1M windows at a 10K and a 25K start text, each written by hand.
// - startTextTokens counts what ai-models.ts counts for a bound session.
// - chatInView counts a 50 KiB tool result in full.
// - addLearnedEntries and addMarks add each id once and never remove one;
//   removeLearnedEntriesLocked removes only the ids given; a stop right before
//   the rename, as a kill leaves it, leaves the old file whole and the next add
//   finishes; over a file they can't read they refuse and write nothing.
// - readMarks reads what readMarkedEntries reads, from the same file.
// - oneChatOn and memoryOn read false for a missing or unreadable file, and on
//   a shared server whatever the file holds;
// - memoryOnSince reads the last turn on's moment, oneChatSince the first, and
//   both read null when off, missing or unreadable.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { useScratchHome } from "./size-limit-setup.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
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

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-shared-block-"));
const home = path.join(tempRoot, "home");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
useScratchHome(home);

const { roomNumbers, startTextTokens, chatInView, shortensAtNet } = await import("../src/room-shortening-numbers.js");
const { addLearnedEntries, learnedFileOf, readLearnedEntries, removeLearnedEntriesLocked } = await import("../src/room-learned-mark.js");
const { addMarks, readMarks } = await import("../src/room-segment-marks.js");
const { marksFileOf, readMarkedEntries } = await import("../src/room-segments.js");
const { oneChatOn, oneChatSince, setOneChat } = await import("../src/one-chat-switch.js");
const { memoryOn, memoryOnSince, setMemoryOn } = await import("../src/memory-switch.js");
const { contextHealthForSession } = await import("../src/ai-models.js");
const { createPersistentAgentInstance } = await import("../src/persistent-agent-store.js");
const { registerServerHooks } = await import("../src/server-hooks.js");

const sessions = path.join(tempRoot, "sessions");
fs.mkdirSync(sessions, { recursive: true });
let fileCount = 0;
const sessionFile = () => path.join(sessions, `conv${++fileCount}.jsonl`);
const leftovers = () => fs.readdirSync(sessions).filter((name) => name.includes(".tmp-"));

try {
	await row("1 roomNumbers on every window at a 10K and a 25K start text", () => {
		const other = (contextWindow: number) => ({ provider: "openai-compatible", model: "room-model", contextWindow });
		const claude = { provider: "anthropic", model: "claude-sonnet-5-5", contextWindow: 200_000 };
		// window, startText, runtimeLimit, chatRoom, smallest, mark, net, keptTail, roomGivesTail
		const cases: Array<[string, { provider: string; model: string; contextWindow: number }, number, [number, number, number, number, boolean, number, number, number, boolean]]> = [
			["32K at 10K", other(32_768), 10_000, [32_768, 10_000, 16_384, 6_384, true, 3_192, 5_384, 3_192, true]],
			["32K at 25K", other(32_768), 25_000, [32_768, 25_000, 16_384, -8_616, true, -4_308, -9_616, -4_308, true]],
			["64K at 10K", other(65_536), 10_000, [65_536, 10_000, 49_152, 39_152, false, 19_076, 38_152, 6_358, true]],
			["64K at 25K", other(65_536), 25_000, [65_536, 25_000, 49_152, 24_152, false, 11_576, 23_152, 3_858, true]],
			["128K at 10K", other(128_000), 10_000, [128_000, 10_000, 111_616, 101_616, false, 47_200, 94_400, 15_733, false]],
			["128K at 25K", other(128_000), 25_000, [128_000, 25_000, 111_616, 86_616, false, 41_200, 82_400, 13_733, false]],
			["200K Claude at 10K", claude, 10_000, [125_000, 10_000, 114_760, 104_760, false, 46_000, 92_000, 15_333, false]],
			["200K Claude at 25K", claude, 25_000, [125_000, 25_000, 114_760, 89_760, false, 40_000, 80_000, 13_333, false]],
			["200K other at 10K", other(200_000), 10_000, [200_000, 10_000, 183_616, 173_616, false, 60_000, 120_000, 20_000, false]],
			["200K other at 25K", other(200_000), 25_000, [200_000, 25_000, 183_616, 158_616, false, 60_000, 120_000, 20_000, false]],
			["272K at 10K", other(272_000), 10_000, [272_000, 10_000, 255_616, 245_616, false, 60_000, 120_000, 20_000, false]],
			["272K at 25K", other(272_000), 25_000, [272_000, 25_000, 255_616, 230_616, false, 60_000, 120_000, 20_000, false]],
			["1M at 10K", other(1_000_000), 10_000, [1_000_000, 10_000, 983_616, 973_616, false, 60_000, 120_000, 20_000, false]],
			["1M at 25K", other(1_000_000), 25_000, [1_000_000, 25_000, 983_616, 958_616, false, 60_000, 120_000, 20_000, false]],
			// Just under and over the line where the runtime's 20K would keep more than half the view at the net (about 82K at 25K).
			["80K at 25K", other(80_000), 25_000, [80_000, 25_000, 63_616, 38_616, false, 18_808, 37_616, 6_269, true]],
			["84K at 25K", other(84_000), 25_000, [84_000, 25_000, 67_616, 42_616, false, 20_808, 41_616, 6_936, false]],
		];
		for (const [label, model, startText, expected] of cases) {
			const n = roomNumbers(model, startText);
			const got = [n.window, n.startText, n.runtimeLimit, n.chatRoom, n.smallest, n.mark, n.net, n.keptTail, n.roomGivesTail];
			assert(JSON.stringify(got) === JSON.stringify(expected), `${label}: ${JSON.stringify(got)} against ${JSON.stringify(expected)}`);
		}
		const n = roomNumbers(other(65_536), 25_000);
		assert(!shortensAtNet(23_151, n, true, false) && shortensAtNet(23_152, n, true, false) && !shortensAtNet(23_152, n, false, false) && shortensAtNet(23_152, n, false, true), "the net: at or past it, and the cut learned or the net taking unlearned cuts");
	});

	await row("2 startTextTokens counts what ai-models.ts counts for a bound session", () => {
		const tools = [
			{ name: "read", description: "Read a file from the room's workspace.", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }, execute: () => undefined },
			{ name: "memory_recall", description: "Find what the room kept.", parameters: { type: "object", properties: { query: { type: "string" } } }, label: "Recall" },
		];
		const systemPrompt = "You are the room's assistant.\n".repeat(400);
		const session = {
			systemPrompt,
			state: { tools },
			messages: [{ role: "user", content: "hello", timestamp: 1 }],
			model: { provider: "openai-compatible", id: "room-model", contextWindow: 128_000 },
			getContextUsage: () => ({ tokens: 0, contextWindow: 128_000 }),
		};
		const counted = contextHealthForSession(session).tokens;
		const ours = startTextTokens(systemPrompt, tools);
		assert(counted === ours && ours > 2_000, `ai-models.ts counts ${counted}, the start text ${ours}`);
		assert(startTextTokens(systemPrompt, 1_234) === startTextTokens(systemPrompt, []) - 1 + 1_234, "a number for the tools stands in for their definitions");
	});

	await row("3 chatInView counts a 50 KiB tool result in full, a kept summary included", () => {
		const result = "x".repeat(50 * 1024);
		const view = chatInView([
			{ role: "compactionSummary", summary: "s".repeat(4_000), tokensBefore: 1, timestamp: 1 },
			{ role: "user", content: "read it", timestamp: 2 },
			{ role: "toolResult", toolCallId: "t1", toolName: "read", content: [{ type: "text", text: result }], isError: false, timestamp: 3 },
		] as any);
		assert(view === 1_000 + 2 + 12_800, `the view counts ${view}`);
	});

	await row("4 addLearnedEntries adds each id once and never removes one; removeLearnedEntriesLocked removes only the ids given", () => {
		const file = sessionFile();
		assert(readLearnedEntries(file).size === 0 && !fs.existsSync(learnedFileOf(file)), "no file reads none");
		addLearnedEntries(file, ["a", "b", "a"]);
		addLearnedEntries(file, ["b", "c"]);
		addLearnedEntries(file, []);
		assert(JSON.stringify([...readLearnedEntries(file)]) === '["a","b","c"]', `learned ${JSON.stringify([...readLearnedEntries(file)])}`);
		assert(JSON.parse(fs.readFileSync(learnedFileOf(file), "utf-8")).learned.length === 3, "each id once on disk");
		removeLearnedEntriesLocked(file, ["b", "z"]);
		assert(JSON.stringify([...readLearnedEntries(file)]) === '["a","c"]', `after the removal ${JSON.stringify([...readLearnedEntries(file)])}`);
		assert(leftovers().length === 0, "no temporary file stays");
	});

	await row("5 addMarks adds each id once to one list and never removes one; readMarks and readMarkedEntries read the same file alike", () => {
		const file = sessionFile();
		assert(!fs.existsSync(marksFileOf(file)) && readMarks(file).learningOff.size === 0, "no file reads none");
		addMarks(file, "learningOff", []);
		assert(!fs.existsSync(marksFileOf(file)), "no id to name writes no file");
		addMarks(file, "learningOff", ["e1", "e2", "e1"]);
		addMarks(file, "forgotten", ["e3"]);
		addMarks(file, "learningOff", ["e2", "e4"]);
		const marks = readMarks(file);
		assert(JSON.stringify([...marks.learningOff]) === '["e1","e2","e4"]' && JSON.stringify([...marks.forgotten]) === '["e3"]', `marks ${JSON.stringify({ off: [...marks.learningOff], gone: [...marks.forgotten] })}`);
		const onDisk = JSON.parse(fs.readFileSync(marksFileOf(file), "utf-8"));
		assert(onDisk.schemaVersion === 1 && Array.isArray(onDisk.learningOff) && Array.isArray(onDisk.forgotten), "the file has both lists");
		assert(JSON.stringify([...readMarkedEntries(file)].sort()) === JSON.stringify(["e1", "e2", "e3", "e4"]), "the merged reader reads every id the writer wrote");
		// A file another writer left, in the reader's format: the writer adds to it and keeps what it holds.
		const planted = sessionFile();
		fs.writeFileSync(marksFileOf(planted), JSON.stringify({ schemaVersion: 1, learningOff: ["p1"], forgotten: ["p2"] }));
		addMarks(planted, "forgotten", ["p3"]);
		const after = readMarks(planted);
		assert([...after.learningOff].join() === "p1" && [...after.forgotten].join() === "p2,p3" && readMarkedEntries(planted).size === 3, "a planted marks file keeps its ids");
	});

	await row("6 a stop right before the rename leaves the old file whole, and the next add finishes", () => {
		const learned = sessionFile();
		const marked = sessionFile();
		addLearnedEntries(learned, ["a"]);
		addMarks(marked, "learningOff", ["m1"]);
		const rename = fs.renameSync;
		(fs as any).renameSync = () => { throw new Error("killed at the rename"); };
		try {
			for (const write of [() => addLearnedEntries(learned, ["b"]), () => addMarks(marked, "learningOff", ["m2"]), () => removeLearnedEntriesLocked(learned, ["a"])]) {
				let stopped = false;
				try { write(); } catch { stopped = true; }
				assert(stopped, "the write stopped at its rename");
			}
		} finally {
			(fs as any).renameSync = rename;
		}
		assert([...readLearnedEntries(learned)].join() === "a" && [...readMarks(marked).learningOff].join() === "m1", "the old files read whole");
		assert(leftovers().length === 1 && leftovers()[0]!.includes(".marks.json.tmp-"), `the stopped learned writes took their temporary files away, the marks write left its one, got ${JSON.stringify(leftovers())}`);
		addLearnedEntries(learned, ["b"]);
		addMarks(marked, "learningOff", ["m2"]);
		assert([...readLearnedEntries(learned)].join() === "a,b" && [...readMarks(marked).learningOff].join() === "m1,m2", "the next add finishes");
		for (const name of leftovers()) fs.rmSync(path.join(sessions, name));
	});

	await row("7 over a file they can't read, both refuse and write nothing; the readers refuse too", () => {
		for (const [file, write, read] of [
			[learnedFileOf(sessionFile()), (f: string) => addLearnedEntries(f.replace(/\.learned\.json$/, ""), ["x"]), (f: string) => readLearnedEntries(f.replace(/\.learned\.json$/, ""))],
			[learnedFileOf(sessionFile()), (f: string) => removeLearnedEntriesLocked(f.replace(/\.learned\.json$/, ""), ["x"]), (f: string) => readLearnedEntries(f.replace(/\.learned\.json$/, ""))],
			[marksFileOf(sessionFile()), (f: string) => addMarks(f.replace(/\.marks\.json$/, ""), "forgotten", ["x"]), (f: string) => readMarks(f.replace(/\.marks\.json$/, ""))],
		] as const) {
			for (const body of ["{ not json", JSON.stringify({ schemaVersion: 2, learned: ["x"], learningOff: [], forgotten: [] })]) {
				fs.writeFileSync(file, body);
				let refused = false;
				try { write(file); } catch { refused = true; }
				assert(refused, `the write over ${body} refused`);
				assert(fs.readFileSync(file, "utf-8") === body && leftovers().length === 0, "nothing was written");
				let readRefused = false;
				try { read(file); } catch { readRefused = true; }
				assert(readRefused, `the read of ${body} refused`);
			}
		}
	});

	const room = "shared-block-room";
	fs.mkdirSync(createPersistentAgentInstance(room).runtimeDir(), { recursive: true });
	const oneChatFile = path.join(createPersistentAgentInstance(room).runtimeDir(), "one-chat.json");
	const memoryFile = path.join(createPersistentAgentInstance(room).runtimeDir(), "memory-switch.json");

	await row("8 oneChatOn and memoryOn: off for a missing or unreadable file, on only as set", () => {
		assert(!oneChatOn(room) && !memoryOn(room), "a missing file reads off");
		setOneChat(room, true);
		setMemoryOn(room, true, new Date("2026-12-02T10:00:00.000Z"));
		assert(oneChatOn(room) && memoryOn(room), "set on, each reads on");
		assert(JSON.parse(fs.readFileSync(memoryFile, "utf-8")).changedAt === "2026-12-02T10:00:00.000Z", "the Memory switch keeps when it changed");
		setOneChat(room, false);
		setMemoryOn(room, false);
		assert(!oneChatOn(room) && !memoryOn(room), "set off, each reads off");
		for (const body of ["{ not json", JSON.stringify({ schemaVersion: 2, on: true }), JSON.stringify({ schemaVersion: 1, on: "yes" })]) {
			fs.writeFileSync(oneChatFile, body);
			fs.writeFileSync(memoryFile, body);
			assert(!oneChatOn(room) && !memoryOn(room), `${body} reads off`);
		}
		assert(!oneChatOn("not a room id!") && !memoryOn("not a room id!"), "an id that is not a room's reads off");
	});

	await row("8b memoryOnSince and oneChatSince: when the switch was turned on; null when off, missing or unreadable", () => {
		fs.rmSync(oneChatFile, { force: true });
		fs.rmSync(memoryFile, { force: true });
		assert(memoryOnSince(room) === null && oneChatSince(room) === null, "a missing file reads null");
		const first = new Date("2026-12-02T10:00:00.000Z");
		const again = new Date("2026-12-02T11:30:00.000Z");
		setMemoryOn(room, true, first);
		setMemoryOn(room, false, new Date("2026-12-02T11:00:00.000Z"));
		assert(memoryOnSince(room) === null, "off reads null");
		setMemoryOn(room, true, again);
		assert(memoryOnSince(room)?.toISOString() === again.toISOString(), `on, off, on again reads the last on, got ${memoryOnSince(room)?.toISOString()}`);
		// Turning the one-chat switch on again while it is on keeps the first moment: only a summary since then owes a close.
		setOneChat(room, true, first);
		setOneChat(room, true, again);
		assert(oneChatSince(room)?.toISOString() === first.toISOString(), `on, then on again, reads the first on, got ${oneChatSince(room)?.toISOString()}`);
		setOneChat(room, false, again);
		assert(oneChatSince(room) === null, "the one-chat switch off reads null");
		for (const body of ["{ not json", JSON.stringify({ schemaVersion: 1, on: true, changedAt: "not a time" }), JSON.stringify({ schemaVersion: 1, on: true })]) {
			fs.writeFileSync(oneChatFile, body);
			fs.writeFileSync(memoryFile, body);
			assert(memoryOnSince(room) === null && oneChatSince(room) === null, `${body} reads null`);
		}
	});

	// Last: the shared-server switch stays on in this process.
	await row("9 on a shared server both read off whatever the file holds", () => {
		setOneChat(room, true);
		setMemoryOn(room, true);
		assert(oneChatOn(room) && memoryOn(room), "on the desktop the room reads on");
		registerServerHooks({});
		assert(!oneChatOn(room) && !memoryOn(room), "on a shared server both read off");
		assert(oneChatSince(room) === null && memoryOnSince(room) === null, "on a shared server both read no moment");
		assert(JSON.parse(fs.readFileSync(oneChatFile, "utf-8")).on === true && JSON.parse(fs.readFileSync(memoryFile, "utf-8")).on === true, "the files still hold on");
	});
} finally {
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

if (failures.length) {
	console.log(`room-shared-block-smoke: ${failures.length} failed`);
	process.exit(1);
}
console.log("room-shared-block-smoke: all rows passed");
