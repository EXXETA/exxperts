/**
 * The learn that starts by itself, replayed on a stored chat: the three invented weeks (three-weeks.mts) go into one
 * room sitting by sitting, each message at its sitting's own day and time, and after each sitting the room learns as it
 * does five minutes after the last answer (memory-learn.ts, the "pause" trigger). No server, no port: the room, the
 * learn and its save are the product's own, in a temp home of the trial's own. Only the model is chosen.
 *
 * What it writes: <out>.md (the scores of score-notes.mts, the learn's calls, tokens and price from the usage log, and
 * the open items before and after with score-notes.mts's item columns, and the notes after each sitting), <out>-current.md
 * (the room's memory file at the end, for score-notes.mts), <out>-items.json (the open items judge-items.mts reads) and
 * <out>-room/ (the whole room folder, to put into a lab copy and ask through the real page).
 *
 * COSTS MONEY with --model: every learn call is a real one (about $1 to $3 for the three weeks on Opus). Without it a
 * stand-in model answers, offline, which is how the script itself is proved. Run it from apps/web-server:
 *
 *   npx tsx scripts/memory-bench/learn-trial.mts
 *   RECALL_BENCH_AGENT_DIR=<signed-in agent dir> npx tsx scripts/memory-bench/learn-trial.mts --model anthropic/claude-opus-5-5 --out <file>
 *
 * Options: --model provider/model (the chat's model, which the learn runs on); --sittings <n> (the first n only);
 * --fixture items (items-fixture.mts's invented week, whose open items judge-items.mts pairs with the list they should be);
 * --fixture ten-weeks (ten-weeks.mts: a room's whole life, 28 sittings over ten invented weeks, scored against its key);
 * --clock (the process's clock set to each sitting's end before its learn, so the learn's day is the sitting's: an item
 * ticked a week before leaves as it would; without it the learn runs on today's date);
 * --full <tokens> (the room's memory size set to the smallest a room allows and older notes planted up to <tokens>
 * before the first sitting, so the learn has to move notes out);
 * --chat <room folder> (that room's stored chat in place of the invented weeks: her messages, each with the assistant's
 * written answer, a sitting a day; tools' calls and results are left out, and there is no key to score against);
 * --out <file> (default results/learn-<day>-<time>.md). The sign-in is read in place from RECALL_BENCH_AGENT_DIR, never
 * copied (README.md).
 */

import fs from "node:fs";
import path from "node:path";
import { LEARN_TASK, learnRooms, SHORTEN_TASK, startLearnModel, writeLearnModelSettings } from "../smoke-learn-model.js";
import { benchSharedAgentDir, localDay, prepareBenchHome, resultsDir, useRealProviderRecords } from "./recall-engine.mjs";
import { EXPECTED_LEARN, ITEM_WEEK } from "./items-fixture.mjs";
import { formatEntryId, parseMemoryDocument, renderMemoryDocument, reviewTargetTokens } from "../../src/memory-entries.js";
import { EXPECTED_LEARN as TEN_WEEKS_EXPECTED, KEY as TEN_WEEKS_KEY, SITTINGS as TEN_WEEKS } from "./ten-weeks.mjs";
import { itemColumns, notesIn, printItems, printScore, scoreNotes } from "./score-notes.mjs";
import { KEY, SITTINGS, type Sitting } from "./three-weeks.mjs";

const argv = process.argv.slice(2);
const option = (name: string) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : undefined; };
const spec = option("model");
// The stand-in run writes its own model records into the agent dir, so it never runs on a shared, signed-in one.
if (!spec && benchSharedAgentDir()) {
	console.error("a run without --model writes its own model records, so RECALL_BENCH_AGENT_DIR does not apply; unset it");
	process.exit(1);
}
const chatRoom = option("chat");
// --fixture items: the invented week of items-fixture.mts, with the open items it should leave; ten-weeks: ten-weeks.mts.
const fixture = option("fixture");
if (fixture && fixture !== "items" && fixture !== "ten-weeks") {
	console.error(`--fixture is items or ten-weeks, not "${fixture}"`);
	process.exit(2);
}
const full = option("full") === undefined ? undefined : Number(option("full"));
if (full !== undefined && !(full > 0)) {
	console.error("--full takes a number of tokens");
	process.exit(2);
}

/** A room's stored chat (runtime/pi-sessions/*.jsonl): each message of hers with the assistant's written answer, a sitting a local day. */
function storedSittings(roomDir: string): Sitting[] {
	const dir = path.join(roomDir, "runtime", "pi-sessions");
	const pairs: Array<{ at: number; person: string; assistant: string }> = [];
	for (const name of fs.readdirSync(dir).filter((each) => each.endsWith(".jsonl"))) {
		let open: { at: number; person: string; assistant: string[] } | null = null;
		const close = () => { if (open && open.assistant.length > 0) pairs.push({ at: open.at, person: open.person, assistant: open.assistant.join("\n\n") }); };
		for (const line of fs.readFileSync(path.join(dir, name), "utf-8").split("\n")) {
			let entry: any;
			try { entry = JSON.parse(line); } catch { continue; }
			if (entry?.type !== "message") continue;
			const { role, content } = entry.message ?? {};
			const text = (Array.isArray(content) ? content.filter((part: any) => part?.type === "text").map((part: any) => String(part.text ?? "")).join("\n") : typeof content === "string" ? content : "").trim();
			if (role === "user") {
				close();
				open = text && Number.isFinite(Date.parse(entry.timestamp)) ? { at: Date.parse(entry.timestamp), person: text, assistant: [] } : null;
			} else if (role === "assistant" && open && text) open.assistant.push(text);
		}
		close();
	}
	pairs.sort((a, b) => a.at - b.at);
	const days = new Map<string, typeof pairs>();
	for (const pair of pairs) days.set(localDay(new Date(pair.at)), [...(days.get(localDay(new Date(pair.at))) ?? []), pair]);
	let n = 0;
	return [...days].map(([day, members]) => {
		const first = new Date(members[0].at);
		const start = `${String(first.getHours()).padStart(2, "0")}:${String(first.getMinutes()).padStart(2, "0")}`;
		const startAt = new Date(`${day}T${start}:00`).getTime();
		return { day, start, exchanges: members.map((pair) => ({ id: `M${++n}`, at: Math.round((pair.at - startAt) / 60_000), person: pair.person, assistant: pair.assistant })) };
	});
}

const all = chatRoom ? storedSittings(path.resolve(chatRoom)) : fixture === "ten-weeks" ? TEN_WEEKS : fixture ? ITEM_WEEK : SITTINGS;
const key = chatRoom || fixture === "items" ? undefined : fixture === "ten-weeks" ? TEN_WEEKS_KEY : KEY;
const expected = fixture === "ten-weeks" ? TEN_WEEKS_EXPECTED : fixture ? EXPECTED_LEARN : undefined;
const sittings = all.slice(0, Number(option("sittings") ?? all.length));
const stamp = new Date();
const out = path.resolve(option("out") ?? path.join(resultsDir(), `learn-${localDay(stamp)}-${String(stamp.getHours()).padStart(2, "0")}${String(stamp.getMinutes()).padStart(2, "0")}.md`));

const home = prepareBenchHome("learn-trial");
let chat = { provider: "openai-compatible", model: "synthetic-model" };
const standIn = await startLearnModel();
if (spec) {
	chat = await useRealProviderRecords({ spec, signInFromHome: false });
} else {
	writeLearnModelSettings({ agentDir: process.env.EXXPERTS_CODING_AGENT_DIR!, appDir: path.join(home.home, ".exxperts", "app"), url: standIn.url, models: [{ id: chat.model, contextWindow: 200_000 }] });
	// A note for the first sentence of each of her messages: enough to drive the save and the scores.
	standIn.replyFor = ({ prompt }) => {
		const chatPart = prompt.slice(prompt.indexOf("## The chat"));
		const ops = [...chatPart.matchAll(/^\[(M\d+)[^\]]* · person\] ([^\n]*)$/gm)].map((row) => ({ op: "add", topic: "Dunmarrow report", text: row[2].split(/(?<=[.?!])\s/)[0], sources: [row[1]] }));
		return `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
	};
}

const kit = await learnRooms({ root: home.root, cwd: home.threadCwd, chat, model: standIn });
const { loadUsage } = await import("../../src/usage-log.js");

/** A sitting's day and minute, on this computer's clock: the learn shows the model the local time. */
const timeOf = (day: string, start: string, minutes: number) => new Date(`${day}T${start}:00`).getTime() + minutes * 60_000;

// --clock: every clock read in this process (Date.now(), new Date()) runs from the time set last, so the learn's save
// dates its ticks and its week-after-tick check by the sitting's day. A date given to new Date(...) stays as given.
const RealDate = Date;
let clockShift = 0;
if (argv.includes("--clock")) {
	globalThis.Date = class extends RealDate {
		constructor(...args: unknown[]) {
			if (args.length === 0) super(RealDate.now() + clockShift);
			else super(...(args as [string]));
		}
		static now(): number {
			return RealDate.now() + clockShift;
		}
	} as DateConstructor;
}
const setClock = (at: number) => { clockShift = at - RealDate.now(); };

/** About `tokens` of older notes, under topics of their own, from an earlier stretch of the same work: what the learn moves out first. */
function olderNotes(file: string, tokens: number, saved: string): number {
	const doc = parseMemoryDocument(fs.readFileSync(file, "utf-8"));
	const topics = ["Earlier suppliers", "Earlier projects", "Office routines", "Past events"];
	const things = ["the archive room", "the 2024 audit", "the printer lease", "the summer party", "the cleaning contract", "the old phone system", "the canteen rota", "the first-aid course", "the visitor badges", "the car pool", "the coffee machine", "the key register"];
	const what = ["was settled with", "is handled by", "was moved to", "is reviewed every spring by", "was signed off by", "is kept in the folder of", "costs a fixed fee agreed with", "was last checked by"];
	const who = ["Halden Facilities", "the works council", "Orrin Supplies", "the front desk", "Cobb & Weir", "the finance team", "Pell Services", "the landlord's office"];
	let n = 0;
	while (reviewTargetTokens(doc) < tokens) {
		const title = topics[n % topics.length];
		let topic = doc.topics.find((each) => each.title === title);
		if (!topic) {
			topic = { section: "Deep Memory", title, heading: `### ${title}`, intro: "", entries: [] };
			doc.topics.push(topic);
		}
		const text = `- ${things[n % things.length][0].toUpperCase()}${things[n % things.length].slice(1)} ${what[(n * 7) % what.length]} ${who[(n * 5) % who.length]}, ref ${1000 + n}.`;
		topic.entries.push({ id: formatEntryId(doc.nextEntryNumber), kind: "fact" as const, saved, from: "RC-0001", pinned: false, text });
		doc.nextEntryNumber += 1;
		n += 1;
	}
	fs.writeFileSync(file, renderMemoryDocument(doc, "storage"));
	return n;
}

try {
	const room = kit.makeRoom(chatRoom ? path.basename(chatRoom) : fixture ? "items week" : "three weeks");
	const memoryFile = path.join(room.dir, "L1b", "current.md");
	// The fixture's list is the person's alone: the new room's starter item is not on it.
	if (fixture) fs.writeFileSync(memoryFile, fs.readFileSync(memoryFile, "utf-8").replace(/^- Get to know .*\n/m, ""));
	const { MEMORY_BUDGET_MIN_TOKENS, writePersistentRoomMaintenanceSettings } = await import("../../src/persistent-room-maintenance-settings.js");
	const { memoryBudgetState, loadMemoryDocument } = await import("../../src/memory-entries-store.js");
	setClock(timeOf(sittings[0].day, "00:00", 0));
	const planted = full === undefined ? 0 : olderNotes(memoryFile, full, localDay(new Date(timeOf(sittings[0].day, "00:00", -1))));
	if (full !== undefined) writePersistentRoomMaintenanceSettings(room.agentId, { memoryBudgetTokens: MEMORY_BUDGET_MIN_TOKENS, memoryBudgetSettled: true });
	const before = fs.readFileSync(memoryFile, "utf-8");
	// Memory on from before the first sitting: a learn reads only what was said while it was on.
	kit.setMemoryOn(room.agentId, true, new Date(timeOf(sittings[0].day, "00:00", 0)));
	const started = RealDate.now();
	const afterEach: string[] = [];
	const perSitting: string[] = ["| sitting | learn calls | tokens read and written | notes | open items | ticked items | older notes left | characters | memory tokens of the size | archive rows by reason |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"];
	const learnRows = () => loadUsage().filter((row) => row.agent === room.agentId && row.callKind === "chat-learn");
	for (const sitting of sittings) {
		let last = 0;
		for (const exchange of sitting.exchanges) {
			const at = timeOf(sitting.day, sitting.start, exchange.at);
			kit.said(room, exchange.person, 0, at);
			kit.answered(room, exchange.assistant, "stop", at + 60_000);
			last = at + 60_000;
		}
		// Five minutes after the last answer, as the learn that starts by itself.
		setClock(last + 5 * 60_000);
		const rowsBefore = learnRows().length;
		const calls = await kit.learnNow(room, "pause");
		if (!calls.every((call) => call.prompt.includes(LEARN_TASK) || call.prompt.includes(SHORTEN_TASK)) && !spec) throw new Error("a stand-in call was not a learn's");
		const now = fs.readFileSync(path.join(room.dir, "L1b", "current.md"), "utf-8");
		const notes = notesIn(now);
		const archiveNow = path.join(room.dir, "L1b", "archive", "entries.md");
		const byWhy = scoreNotes(notes, { archive: fs.existsSync(archiveNow) ? fs.readFileSync(archiveNow, "utf-8") : "" }).rows.find(([name]) => name === "archive rows by reason")?.[1] ?? "none";
		const spentNow = learnRows().slice(rowsBefore);
		const size = memoryBudgetState(room.agentId, loadMemoryDocument(room.agentId, { migrate: "in-memory" }).doc);
		const items = notes.filter((note) => note.item);
		perSitting.push(`| ${sitting.day} | ${spentNow.length} | ${spentNow.reduce((total, row) => total + row.input + row.cacheRead + row.cacheWrite, 0)} and ${spentNow.reduce((total, row) => total + row.output, 0)} | ${notes.length} | ${items.filter((note) => note.open).length} | ${items.filter((note) => !note.open).length} | ${planted ? notes.filter((note) => / ref \d{4}\.$/.test(note.text)).length : "-"} | ${notes.reduce((total, note) => total + note.text.length, 0)} | ${size.reviewTargetTokens} of ${size.budgetTokens} | ${byWhy} |`);
		afterEach.push(`### After ${sitting.day}: ${notes.length} notes\n\n${notes.map((note) => `- ${note.item ? (note.open ? "[ ] " : "[x] ") : ""}${note.topic}: ${note.text}`).join("\n")}`);
		console.log(`${sitting.day}: ${notes.length} notes`);
	}
	const seconds = (RealDate.now() - started) / 1000;
	const memory = fs.readFileSync(path.join(room.dir, "L1b", "current.md"), "utf-8");
	const archiveFile = path.join(room.dir, "L1b", "archive", "entries.md");
	const archive = fs.existsSync(archiveFile) ? fs.readFileSync(archiveFile, "utf-8") : "";
	const score = scoreNotes(notesIn(memory), { ...(key ? { key } : {}), archive });
	const items = itemColumns(before, memory, archive);
	const spent = loadUsage().filter((row) => row.agent === room.agentId && row.callKind === "chat-learn");
	const sum = (of: (row: (typeof spent)[number]) => number) => spent.reduce((total, row) => total + of(row), 0);
	const cost = [
		"| | |",
		"| --- | --- |",
		["model", spec ?? "the stand-in"],
		["sittings", String(sittings.length)],
		["clock", argv.includes("--clock") ? "each sitting's own" : "today's"],
		["older notes planted", full === undefined ? "none" : `${planted}, the memory size ${MEMORY_BUDGET_MIN_TOKENS} tokens`],
		["learn calls", `${spent.length}${spent.length === 0 ? ": VOID, no call was made" : ""}`],
		["tokens read and written", `${sum((row) => row.input + row.cacheRead + row.cacheWrite)} and ${sum((row) => row.output)}`],
		["price", `$${sum((row) => row.cost).toFixed(4)}`],
		["seconds", seconds.toFixed(1)],
	].map((row) => (Array.isArray(row) ? `| ${row[0]} | ${row[1]} |` : row)).join("\n");
	fs.mkdirSync(path.dirname(out), { recursive: true });
	// What judge-items.mts reads: the open items at the end, and for the fixture the list they should be.
	fs.writeFileSync(out.replace(/\.md$/, "-items.json"), `${JSON.stringify({ kind: "learn", room: chatRoom ? path.basename(chatRoom) : fixture ?? "three-weeks", model: spec ?? "stand-in", before: items.before, after: items.after, ...(expected ? { expected } : {}) }, null, 2)}\n`);
	fs.writeFileSync(out, [`# The learn on ${chatRoom ? `the stored chat of ${path.basename(chatRoom)}` : fixture === "ten-weeks" ? "ten invented weeks" : fixture ? "the invented week of open items" : "three invented weeks"}, ${spec ?? "the stand-in model"}`, cost, printScore(score, "The notes at the end"), printItems(items), "## After each sitting", perSitting.join("\n"), "## The notes after each sitting", ...afterEach].join("\n\n") + "\n");
	fs.writeFileSync(out.replace(/\.md$/, "-current.md"), memory);
	// The whole room, to put into a lab copy and ask through the real page.
	fs.cpSync(room.dir, out.replace(/\.md$/, "-room"), { recursive: true });
	console.log(`${cost}\n\n${printScore(score, "The notes at the end")}\nWritten: ${out}`);
} finally {
	standIn.close();
	fs.rmSync(home.home, { recursive: true, force: true });
}
process.exit(0);
