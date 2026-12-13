/**
 * The once-per-room move of an older room's saved summaries into notes (memory-summaries-to-notes.ts), as a person who
 * updates meets it: a room from before rooms learned by themselves (no Memory switch, no update record, one chat not on) goes through the
 * update (memory-update-pass.ts), and then the answer to her first message starts the move. The room is the invented
 * one of twenty-summaries.mts (20 summaries and the notes Memorize and she wrote before them), an invented room of
 * move-rooms.mts with --room 1|5|12|20|30 (scored by its planted facts: kept, made up, over the cap, said twice), or a
 * copy of a real one.
 * No server, no port, in a temp home of the trial's own; only the model is chosen.
 *
 * What it writes: <out>.md (the scores of score-notes.mts against the memory file before, the call's tokens and price,
 * the open items before and after with score-notes.mts's item columns, and the notes), <out>-current.md (the room's memory
 * file after the move), <out>-before.md (before it), <out>-archive.md, and <out>-items.json, the open items that
 * judge-items.mts reads. --fixture items plants items-fixture.mts's open items instead of twenty-summaries.mts.
 * --replies also keeps each call of the move's reply, as the model wrote it, in <out>-replies.txt: what a try that saved
 * nothing was refused for. Only the move's replies: a sign-in's refresh or any other call of the run never reaches it.
 *
 * COSTS MONEY with --model. Without it a stand-in model answers, offline. Run it from apps/web-server:
 *
 *   npx tsx scripts/memory-bench/move-trial.mts
 *   RECALL_BENCH_AGENT_DIR=<signed-in agent dir> npx tsx scripts/memory-bench/move-trial.mts --room 20 --model openai-codex/gpt-6.1-sol --out <file>
 *   RECALL_BENCH_AGENT_DIR=<signed-in agent dir> npx tsx scripts/memory-bench/move-trial.mts --model openai-codex/gpt-6.1-sol --out <file>
 *   ... --seed <a copy of such a room's folder> --out <a file beside that copy, never in the repo>
 *
 * --seed copies the folder into the temp home under its own name and moves it there; the copy itself is never
 * written. A real room's notes are its owner's: keep --out beside the copy, and report counts only.
 */

import fs from "node:fs";
import path from "node:path";
import { learnRooms, startLearnModel, SUMMARIES_TASK, writeLearnModelSettings } from "../smoke-learn-model.js";
import { benchRoom, moveReply, plantRoom, ROOM_SIZES, type RoomSize, scoreMove } from "./move-rooms.mjs";
import { benchSharedAgentDir, localDay, prepareBenchHome, resultsDir, useRealProviderRecords } from "./recall-engine.mjs";
import { EXPECTED_MOVE, ITEM_SUMMARIES, OLD_ITEMS } from "./items-fixture.mjs";
import { itemColumns, notesIn, printItems, printScore, scoreNotes } from "./score-notes.mjs";
import { block, OLD_NOTES, SUMMARIES, SUMMARIES_KEY } from "./twenty-summaries.mjs";

const argv = process.argv.slice(2);
const option = (name: string) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : undefined; };
const spec = option("model");
const seed = option("seed") ? path.resolve(option("seed")!) : undefined;
// --fixture items: the invented open items of items-fixture.mts, with the list they should become.
const fixture = option("fixture");
if (fixture && fixture !== "items") {
	console.error(`--fixture is items, not "${fixture}"`);
	process.exit(2);
}
// --room <size>: an invented room of move-rooms.mts.
const size = option("room") ? (Number(option("room")) as RoomSize) : undefined;
if (size !== undefined && !ROOM_SIZES.includes(size)) {
	console.error(`--room is one of ${ROOM_SIZES.join(", ")}, not "${option("room")}"`);
	process.exit(2);
}
if (size !== undefined && (seed || fixture)) {
	console.error("--room is a room of its own: leave out --seed and --fixture");
	process.exit(2);
}
const bench = size ? benchRoom(size) : undefined;
const oldNotes = bench ? bench.oldNotes : fixture ? OLD_ITEMS : OLD_NOTES;
const summaries = fixture ? ITEM_SUMMARIES : SUMMARIES;
if (!spec && benchSharedAgentDir()) {
	console.error("a run without --model writes its own model records, so RECALL_BENCH_AGENT_DIR does not apply; unset it");
	process.exit(1);
}
if (seed && !option("out")) {
	console.error("a run on a copy of a real room writes its notes: name --out beside the copy");
	process.exit(1);
}
const stamp = new Date();
const out = path.resolve(option("out") ?? path.join(resultsDir(), `move-${localDay(stamp)}-${String(stamp.getHours()).padStart(2, "0")}${String(stamp.getMinutes()).padStart(2, "0")}.md`));
if (!out.endsWith(".md")) {
	console.error("--out names a file ending in .md: the other files take its name, with -current.md, -calls.jsonl and the rest in place of .md");
	process.exit(1);
}

const home = prepareBenchHome("move-trial");
let chat = { provider: "openai-compatible", model: "synthetic-model" };
const standIn = await startLearnModel();
if (spec) {
	chat = await useRealProviderRecords({ spec, signInFromHome: false });
} else {
	writeLearnModelSettings({ agentDir: process.env.EXXPERTS_CODING_AGENT_DIR!, appDir: path.join(home.home, ".exxperts", "app"), url: standIn.url, models: [{ id: chat.model, contextWindow: 200_000 }] });
	// Every bullet of the summary a call shows, as a note quoting it: enough to drive the saves and the scores.
	standIn.replyFor = ({ prompt }) => (prompt.includes(SUMMARIES_TASK) ? moveReply(prompt) : "```json\n{\"ops\": []}\n```");
}

const kit = await learnRooms({ root: home.root, cwd: home.threadCwd, chat, model: standIn });
const { convertSummariesAfterAnswer, setMoveCallObserverForTests, summariesSettledForTests } = await import("../../src/memory-summaries-to-notes.js");
type MoveCallSeen = Parameters<NonNullable<Parameters<typeof setMoveCallObserverForTests>[0]>>[0];
// Every call of the move, its reply and each op's fate: written beside the notes for an invented room, never for a real one's copy.
const seenCalls: MoveCallSeen[] = [];
// --replies: each reply goes to the file as the call ends, the summaries' words in it too, so the file sits beside --out.
const repliesFile = argv.includes("--replies") ? out.replace(/\.md$/, "-replies.txt") : undefined;
if (repliesFile) fs.mkdirSync(path.dirname(repliesFile), { recursive: true });
setMoveCallObserverForTests((call) => {
	seenCalls.push(call);
	if (repliesFile) fs.appendFileSync(repliesFile, `${call.reply ?? "(no reply that could be read)"}\n\n----- next call -----\n\n`);
});
const { runMemoryUpdate } = await import("../../src/memory-update-pass.js");
const { parseMemoryDocument, renderMemoryDocument, formatEntryId } = await import("../../src/memory-entries.js");
const { createPersistentAgentInstance, getPersistentAgentRuntimeState } = await import("../../src/persistent-agent-store.js");
const { readChangeSaves } = await import("../../src/memory-changes.js");
const { withRoomSaveLock } = await import("../../src/memory-commit.js");
const { undoMemorySave } = await import("../../src/memory-undo.js");
const { loadUsage } = await import("../../src/usage-log.js");

/** The invented room as such a room was left: Memorize's notes with the summary they came from, hers with a record of her edit. */
function inventedRoom(): { agentId: string; threadId: string; dir: string } {
	const room = kit.makeRoom("an old room", { memory: false });
	for (const file of ["memory-update.json", "one-chat.json", "memory-switch.json"]) fs.rmSync(path.join(room.dir, "runtime", file), { force: true });
	const file = path.join(room.dir, "L1b", "current.md");
	const doc = parseMemoryDocument(fs.readFileSync(file, "utf-8"));
	// The fixture's list is the person's alone: the new room's starter item is not on it.
	if (fixture) for (const topic of doc.topics) if (topic.section === "Active Items") topic.entries = topic.entries.filter((entry) => !/^\s*-?\s*Get to know /.test(entry.text));
	const editsDir = path.join(room.dir, "events", "memory-edit");
	fs.mkdirSync(editsDir, { recursive: true });
	oldNotes.forEach((note, at) => {
		const section = note.item ? "Active Items" : "Deep Memory";
		let topic = doc.topics.find((each) => each.section === section && each.title === note.topic);
		if (!topic) {
			topic = { section, title: note.topic, heading: note.item ? null : `### ${note.topic}`, intro: "", entries: [] };
			const lastDeep = doc.topics.map((each) => each.section).lastIndexOf("Deep Memory");
			doc.topics.splice(note.item ? doc.topics.length : lastDeep + 1, 0, topic);
		}
		const id = formatEntryId(doc.nextEntryNumber++);
		topic.entries.push({
			id,
			kind: note.item ? "item" : "fact",
			saved: note.saved,
			pinned: note.by === "pinned",
			learned: note.learned,
			...(note.item ? { status: "open" as const } : {}),
			...(note.by === "typed" ? {} : { from: `RC-${String(at + 1).padStart(4, "0")}` }),
			...(note.by === "edited" ? { updated: note.learned } : {}),
			text: `- ${note.text}`,
		});
		if (note.by !== "memorize") {
			const memoryEditId = `edit_${note.learned.replace(/-/g, "")}T100000Z_${String(at).padStart(6, "0")}`;
			const entryOperation = note.by === "typed" ? "add" : note.by === "edited" ? "edit" : "pin";
			fs.writeFileSync(path.join(editsDir, `${memoryEditId}.json`), JSON.stringify({ schemaVersion: 1, operation: "memory_edit", kind: "user_edit", agentId: room.agentId, memoryEditId, approvedAt: `${note.learned}T10:00:00.000Z`, entryId: id, entryOperation }, null, 2));
		}
	});
	const text = renderMemoryDocument(doc, "storage");
	// The notes are planted above: plantRoom, given none of its own, puts the invented room's summaries in.
	if (bench) {
		fs.writeFileSync(file, plantRoom(text, { ...bench, oldNotes: [] }));
		return room;
	}
	const rc = text.search(/^## Recent Context\s*$/m);
	if (rc < 0) throw new Error("the room's memory has no Recent Context");
	const rest = text.slice(rc).replace(/^## Recent Context\s*$/m, "");
	const next = rest.search(/^## /m);
	fs.writeFileSync(file, `${text.slice(0, rc)}## Recent Context\n\n${summaries.map(block).join("\n\n")}\n${next >= 0 ? `\n${rest.slice(next)}` : ""}`);
	return room;
}

/** A copy of a real room, under its own name in the temp home, on the model under test. */
function seededRoom(from: string): { agentId: string; threadId: string; dir: string } {
	const agentId = path.basename(from);
	const dir = path.join(home.root, agentId);
	fs.cpSync(from, dir, { recursive: true });
	const threadId = getPersistentAgentRuntimeState(agentId).activeThreadId;
	if (!threadId) throw new Error("the copied room has no open conversation, so the move would not run");
	return { agentId, threadId, dir };
}

try {
	const room = seed ? seededRoom(seed) : inventedRoom();
	const memoryFile = path.join(room.dir, "L1b", "current.md");
	const before = fs.readFileSync(memoryFile, "utf-8");
	const started = Date.now();
	const update = await runMemoryUpdate(room.agentId);
	const unmoved = fs.readFileSync(memoryFile, "utf-8");
	convertSummariesAfterAnswer(room.agentId, room.threadId, chat);
	await summariesSettledForTests();
	const seconds = (Date.now() - started) / 1000;
	const after = fs.readFileSync(memoryFile, "utf-8");
	const archiveFile = path.join(room.dir, "L1b", "archive", "entries.md");
	const archive = fs.existsSync(archiveFile) ? fs.readFileSync(archiveFile, "utf-8") : "";
	// Made before the first file is written: a paid run must never end on a missing folder.
	fs.mkdirSync(path.dirname(out), { recursive: true });
	fs.writeFileSync(out.replace(/\.md$/, "-archive.md"), archive);
	if (!seed) fs.writeFileSync(out.replace(/\.md$/, "-calls.jsonl"), seenCalls.map((call) => JSON.stringify(call)).join("\n") + "\n");
	// The calls whose reply could be read: the learner's ops, as the update's save then judges them.
	const unread = seenCalls.filter((call) => call.reply === null).length;
	const score = scoreNotes(notesIn(after), { ...(seed || fixture || bench ? {} : { key: SUMMARIES_KEY }), before, archive });
	const items = itemColumns(before, after, archive);
	// What judge-items.mts reads: the open items before and after, and for the fixture the list they should become.
	fs.writeFileSync(out.replace(/\.md$/, "-items.json"), `${JSON.stringify({ kind: "move", room: seed ? path.basename(seed) : fixture ?? (bench ? `move-rooms ${bench.size}` : "twenty-summaries"), model: spec ?? "stand-in", before: items.before, after: items.after, ...(fixture ? { expected: EXPECTED_MOVE } : {}) }, null, 2)}\n`);
	const oldScore = scoreNotes(notesIn(before));
	const hers = seed ? [] : oldNotes.filter((note) => note.by !== "memorize").map((note) => note.text);
	const hersChanged = hers.filter((text) => !notesIn(after).some((note) => note.text === text));
	const spent = loadUsage().filter((row) => row.agent === room.agentId && row.callKind === "chat-learn");
	const sum = (of: (row: (typeof spent)[number]) => number) => spent.reduce((total, row) => total + of(row), 0);
	// The move's own record: done only once a save landed; a run the provider refused stays owed for a later answer.
	const progressFile = path.join(room.dir, "runtime", "summaries-to-notes.json");
	const progress = fs.existsSync(progressFile) ? JSON.parse(fs.readFileSync(progressFile, "utf-8")) : null;
	const moveState = progress?.done ? "done" : `still owed (${spent.length} calls)${spent.length === 0 ? ": VOID, no call was made" : ""}`;
	const waiting = (after.split(/^## Recent Context\s*$/m)[1] ?? "").match(/^### RC-/gm)?.length ?? 0;
	// The invented room's planted facts against the notes after the move; the notes it wrote are those not old word for word.
	const shaped = notesIn(after).map((note) => ({ text: note.text, open: note.item === true && note.open === true, item: note.item === true }));
	const all = bench ? scoreMove(bench, shaped) : undefined;
	const moved = bench ? scoreMove(bench, shaped.filter((note) => !bench.oldNotes.some((old) => old.text === note.text))) : undefined;
	const saves = readChangeSaves(createPersistentAgentInstance(room.agentId)).filter((save) => save.kind === "chat-learn" && save.record?.trigger === "summaries");
	const moves = saves.map((save) => save.record.run).filter((run) => run?.summaries === 1);
	const byModel = moves.reduce((sum, run) => sum + (Number(run.byModel) || 0), 0);
	const byCode = moves.reduce((sum, run) => sum + (Number(run.split) || 0), 0);
	// Undo of the move's last save takes the whole move back: the summaries byte for byte, the notes as they stood before it.
	// A new room's placeholder paragraph is no note and its starter item gets an id at a first save: both by words only.
	const shown = (memory: string) => JSON.stringify(notesIn(memory).filter((note) => !note.text.startsWith("Durable understanding is still forming")).map((note) => [note.topic, note.text, note.open]));
	let undone = "no save to undo";
	if (saves.length > 0) {
		await withRoomSaveLock(room.agentId, () => undoMemorySave(room.agentId, saves.at(-1)!.saveId));
		const back = fs.readFileSync(memoryFile, "utf-8");
		const summariesBack = parseMemoryDocument(back).recentContext === parseMemoryDocument(unmoved).recentContext;
		const notesBack = shown(back) === shown(unmoved);
		undone = summariesBack && notesBack ? "every summary back byte for byte, every note as before" : `${summariesBack ? "" : "the summaries differ; "}${notesBack ? "" : "the notes differ"}`.replace(/; $/, "");
	}
	const cost = [
		"| | |",
		"| --- | --- |",
		`| model | ${spec ?? "the stand-in"} |`,
		`| room | ${seed ? "a copy of a real room" : bench ? `the invented room of ${bench.size} summaries (move-rooms.mts)` : "the invented 0.16.2 room"} |`,
		`| update pass | ${update} |`,
		`| the move | ${moveState} |`,
		`| notes before | ${oldScore.counts.notes}, median ${oldScore.counts.median} characters, largest ${oldScore.counts.largest} |`,
		`| summaries still waiting | ${waiting} |`,
		...(seed ? [] : [`| her notes changed (typed, edited, pinned) | ${hersChanged.length ? hersChanged.join("; ") : "none"} |`]),
		`| calls | ${spent.length}${bench ? `, ${(spent.length / bench.size).toFixed(2)} a summary` : ""} |`,
		...(all && moved ? [
			`| planted facts kept | ${all.kept} of ${all.planted}${all.lost.length ? ` (lost: ${all.lost.join(", ")})` : ""} |`,
			`| values in notes no summary or old note holds | ${all.madeUp.length}${all.madeUp.length ? `: ${all.madeUp.join("; ")}` : ""} |`,
			`| notes the move wrote, and over 300 characters | ${moved.notes}, ${moved.overCap.length} |`,
			`| passages split by code | ${byCode} of ${byModel + byCode} |`,
			`| pairs of notes that say the same | ${all.twice.length} |`,
			`| notes that are the room's chatter | ${moved.narration.length}${moved.narration.length ? `: ${moved.narration.join("; ")}` : ""} |`,
			`| old values still said | ${all.stale.join(", ") || "none"} |`,
			`| open items in the wrong state | ${all.items.join(", ") || "none"} |`,
		] : []),
		`| tokens read and written | ${sum((row) => row.input + row.cacheRead + row.cacheWrite)} and ${sum((row) => row.output)} |`,
		`| calls with no reply that could be read | ${unread} of ${seenCalls.length} |`,
		`| Undo of the move | ${undone} |`,
		`| price | $${sum((row) => row.cost).toFixed(4)}${bench ? `, $${(sum((row) => row.cost) / bench.size).toFixed(4)} a summary` : ""} |`,
		`| seconds | ${seconds.toFixed(1)} |`,
	].join("\n");
	const listed = notesIn(after).map((note) => `- ${note.item ? (note.open ? "[ ] " : "[x] ") : ""}${note.topic}: ${note.text}`).join("\n");
	fs.writeFileSync(out, [`# The move of a 0.16.2 room, ${spec ?? "the stand-in model"}`, cost, printScore(score, "The notes after the move"), printItems(items), "## The notes", listed].join("\n\n") + "\n");
	fs.writeFileSync(out.replace(/\.md$/, "-current.md"), after);
	fs.writeFileSync(out.replace(/\.md$/, "-before.md"), before);
	console.log(seed ? `${cost}\n\n${score.rows.map(([label, value]) => `${label}: ${label === "notes per topic" ? "(not printed for a real room)" : value.replace(/: .*/, "")}`).join("\n")}\nWritten: ${out}` : `${cost}\n\n${printScore(score, "The notes after the move")}\nWritten: ${out}`);
} finally {
	standIn.close();
	fs.rmSync(home.home, { recursive: true, force: true });
}
process.exit(0);
