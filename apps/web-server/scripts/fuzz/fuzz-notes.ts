// A room's notes changed by hand in random order, one at a time and several at once: added, reworded, pinned, moved,
// ticked off, put in the archive, brought back, and each of these undone in any order, an Undo undone too. After each
// step the notes are read again and compared with what the step may have changed.
//
//   npx tsx scripts/fuzz/fuzz-notes.ts [seed] [seconds] [folder of another version, built]
//
// What counts as a find: a step that touches another note, one that is refused and changes something all the same, an
// Undo that doesn't bring back what was there, one of the newest change that is refused, a note that is in neither the
// notes nor the archive, words that read differently from how they were typed, notes that read differently after a restart.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emptyHome, serveAny } from "./fuzz-any-version.js";
import { startFuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";
import { titleFromNoteWords } from "../../src/memory-placement.js";

const [seed = "1", seconds = "40", version] = process.argv.slice(2);
const random = seeded(`${seed}/notes`), home = path.join(fs.realpathSync(os.tmpdir()), `exxperts-fuzz-notes-${seed}-${process.pid}`);
const model = await startFuzzModel(seed, 0);
const server = await serveAny(emptyHome(home, model.port), version);

interface Side { topic: string; section: string; text: string; pinned: boolean; status: string; kind: string }
interface Seen { notes: Map<string, Side>; order: string[]; archive: Map<string, { text: string; topic: string; why: string }> }
interface Save { id: string; note: string; before: Side | null; after: Side | null; undone?: boolean; renamed?: boolean; what: string }

const finds = new Map<string, string>(), did: Record<string, number> = {};
const find = (what: string, about: string) => { if (!finds.has(what)) finds.set(what, about); };
const room = (await server.ask("POST", "/api/persistent-agents", { displayName: "Boats", userName: "Sam", preferredUserAddress: "Sam" })).json.agent.id as string;
const at = `/api/persistent-agents/${room}`;

const look = async (): Promise<Seen> => {
	const page = await server.ask("GET", `${at}/memory/entries`), notes = new Map<string, Side>(), order: string[] = [], archive: Seen["archive"] = new Map();
	if (page.status !== 200) { find("the notes can't be read", `${page.status} ${page.text.slice(0, 300)}`); return { notes, order, archive }; }
	for (const topic of page.json.topics) for (const entry of topic.entries) {
		if (notes.has(entry.id)) find("a note stands twice", JSON.stringify(entry));
		notes.set(entry.id, { topic: topic.title, section: topic.section, text: entry.text, pinned: entry.pinned, status: entry.status === "done" ? "done" : "", kind: entry.kind });
		order.push(entry.id);
	}
	for (let next = ""; ;) {
		const rows = await server.ask("GET", `${at}/memory/archive?limit=100${next ? `&before=${encodeURIComponent(next)}` : ""}`);
		if (rows.status !== 200) { find("the archive can't be read", rows.text.slice(0, 300)); break; }
		for (const entry of rows.json.entries) archive.set(`${entry.id}`, { text: entry.text, topic: entry.topic, why: entry.why });
		if (!rows.json.next || rows.json.next === next) break;
		next = rows.json.next;
	}
	return { notes, order, archive };
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// A heading and a comment become plain words on purpose, and half a character is none.
const plain = (text: string) => text.replace(/\p{Surrogate}/gu, "\ufffd").normalize("NFC").replace(/<!--|-->|[#*\s]/g, "");

const TOPICS = ["General", "general", "Boats", "Über uns", "Work & life", "A: b", "Topic #2", "- list", "日本", "Active Items", "Deep Memory", "Notes [x]", "constructor", "a/b"];
const LINES = ["- one\n- two", "1. first\n2. second", "Line one\nline two\n\nline four", "# Heading in a note", "## General", "### Boats\ntext", "<!-- m-0001 -->", "<!-- id: m-0002 kind: fact -->", "[m-0001] looks like an id", "a | b | c", "ends with spaces   ", "  begins with spaces", "tab\there", "\u00a0nbsp\u00a0", "“quotes” – dash…", "C:\\Users\\me", "price: 5 € (fact, pinned)", "e\u0301 and \u00e9", "\u200bzero width", "* star\n* star", "---", "```js\nconst a = 1;\n```", "> quoted\n> twice", "saved: 2020-01-01", "(saved 2020-01-01)", "pinned", "x\r\ny", "[ ] to do", "- [x] done", "status: done", ...ODD_TEXTS.filter((text) => !/\p{Surrogate}/u.test(text))];
let count = 0;
const words = () => random.chance(0.45) ? `${random.pick(LINES)}` : random.chance(0.4) ? `${random.pick(LINES)} number ${count += 1}` : `The boat number ${count += 1} is called ${random.pick(["Lotte", "Söhne", "🚤", "O'Neil & Co"])}${random.chance(0.3) ? `\n${random.pick(LINES)}` : ""}`;

const saves: Save[] = [];
const newest = async (known: Set<string>) => (await server.ask("GET", `${at}/memory/history`)).json.history.filter((each: any) => !known.has(each.saveId) && each.kind !== "migrate") as any[];
const known = new Set<string>();
let now = await look(), steps = 0;
const until = Date.now() + Number(seconds) * 1_000;
const describe = (saves: Save[]) => saves.slice(-6).map((save) => `${save.what} ${save.note}`).join(", ");

while (Date.now() < until && finds.size < 14) {
	steps += 1;
	const what = random.pick(["add", "add", "add", "edit", "edit", "edit", "pin", "move", "delete", "delete", "restore", "undo", "undo", "undo", "undo newest", "undo newest", "item", "tick", "forever", "several", ...(steps % 150 === 0 ? ["restart"] : [])]);
	const ids = [...now.notes.keys()], before = now;
	let answer: { status: number; text: string; json: any }, mine = "", typed: string | undefined, undoing: Save | undefined;
	if (what === "restart") {
		await server.stop(); await server.start(); now = await look();
		if (!same([[...before.notes], [...before.archive]], [[...now.notes], [...now.archive]])) find("the notes read differently after a restart", JSON.stringify([...before.notes].filter(([id, side]) => !same(side, now.notes.get(id))).slice(0, 3)));
		did.restart = (did.restart ?? 0) + 1;
		continue;
	}
	if (what === "several") {
		// Several at once, each on a note of its own: all must stand after it.
		const picked = [...new Set(Array.from({ length: 5 }, () => random.pick(ids)))].filter(Boolean), marks = picked.map(() => `At once ${count += 1}`), added = Array.from({ length: 3 }, () => `Added at once ${count += 1}`);
		const answers = await Promise.all([...picked.map((id, which) => server.ask("PUT", `${at}/memory/entries/${id}`, { text: marks[which] })), ...added.map((text) => server.ask("POST", `${at}/memory/entries`, { topic: "Boats", kind: "fact", text }))]);
		now = await look();
		picked.forEach((id, which) => { if (answers[which]!.status === 200 && now.notes.get(id)?.text !== marks[which]) find("a note changed beside others is lost", `${id} ${marks[which]} ${JSON.stringify(now.notes.get(id))}`); });
		added.forEach((text, which) => { if (answers[picked.length + which]!.status === 200 && ![...now.notes.values()].some((side) => side.text === text)) find("a note added beside others is lost", text); });
		for (const each of (await newest(known)).reverse()) { known.add(each.saveId); for (const row of each.changes ?? []) saves.push({ id: each.saveId, note: row.note, before: before.notes.get(row.note) ?? null, after: now.notes.get(row.note) ?? null, what: `at once ${each.operation}` }); }
		did.several = (did.several ?? 0) + 1;
		continue;
	}
	if (what === "add" || what === "item") { typed = words(); answer = await server.ask("POST", `${at}/memory/entries`, what === "item" ? { kind: "item", topic: "", text: typed } : { topic: random.pick(TOPICS), kind: random.pick(["fact", "practice", "decision", "preference"]), text: typed, newTopic: true }); mine = answer.json?.entry?.id ?? ""; }
	else if (what === "undo" || what === "undo newest") {
		const open = saves.filter((save) => !save.undone);
		undoing = what === "undo" ? random.pick(open.length ? open : saves) : open.at(-1);
		if (!undoing) continue;
		mine = undoing.note;
		answer = await server.ask("POST", `${at}/memory/undo`, { saveId: undoing.id, note: undoing.note });
	}
	else if (what === "restore" || what === "forever") { mine = random.pick([...now.archive.keys()]) ?? ""; if (!mine) continue; answer = what === "restore" ? await server.ask("POST", `${at}/memory/archive/${mine}/restore`) : await server.ask("DELETE", `${at}/memory/archive/${mine}`); }
	else {
		mine = random.pick(ids) ?? "";
		if (!mine) continue;
		if (what === "edit") { typed = words(); answer = await server.ask("PUT", `${at}/memory/entries/${mine}`, { text: typed }); }
		else if (what === "pin") answer = await server.ask("PUT", `${at}/memory/entries/${mine}`, { pinned: !now.notes.get(mine)!.pinned });
		else if (what === "move") answer = await server.ask("PUT", `${at}/memory/entries/${mine}`, { topic: random.pick(TOPICS) });
		else if (what === "tick") answer = await server.ask("PUT", `${at}/memory/entries/${mine}`, { status: random.pick(["open", "done"]) });
		else answer = await server.ask("DELETE", `${at}/memory/entries/${mine}`);
	}
	const key = `${what}${answer.status >= 300 ? " refused" : ""}`;
	did[key] = (did[key] ?? 0) + 1;
	now = await look();
	const story = `step ${steps}, ${what} ${mine}: ${answer.status} ${answer.text.slice(0, 200)}\n   before ${JSON.stringify(before.notes.get(mine))} archived ${JSON.stringify(before.archive.get(mine))}\n   after ${JSON.stringify(now.notes.get(mine))} archived ${JSON.stringify(now.archive.get(mine))}\n   last: ${describe(saves)}`;
	if (answer.status === 0 || answer.status >= 500) find(`${what} fails`, story);
	// Any other note stands as it stood. A topic named by this note's first words is named anew once they go (withoutTopicNamedBy), and an Undo made before that is refused.
	const named = titleFromNoteWords(before.notes.get(mine)?.text ?? before.archive.get(mine)?.text ?? ""), anew = <Kind extends { topic: string }>(was: Kind | undefined, is: Kind | undefined) => Boolean(was && is && was.topic === named && same({ ...was, topic: is.topic }, is));
	for (const save of saves) if (save.note !== mine && save.after?.topic === named && anew(save.after, now.notes.get(save.note))) save.renamed = true;
	for (const id of new Set([...before.notes.keys(), ...now.notes.keys()])) if (id !== mine && !same(before.notes.get(id), now.notes.get(id)) && !anew(before.notes.get(id), now.notes.get(id))) find(`${what} changed another note`, `${id} was ${JSON.stringify(before.notes.get(id))} is ${JSON.stringify(now.notes.get(id))}\n   ${story}`);
	for (const id of new Set([...before.archive.keys(), ...now.archive.keys()])) if (id !== mine && !id.startsWith(mine) && !same(before.archive.get(id), now.archive.get(id)) && !anew(before.archive.get(id), now.archive.get(id))) find(`${what} changed another archived note`, `${id} was ${JSON.stringify(before.archive.get(id))} is ${JSON.stringify(now.archive.get(id))}\n   ${story}`);
	if (!same(before.order.filter((id) => id !== mine && now.notes.has(id)), now.order.filter((id) => id !== mine && before.notes.has(id)))) find(`${what} moved other notes`, story);
	if (answer.status >= 300) {
		if (!same([[...before.notes], [...before.archive]], [[...now.notes], [...now.archive]])) find(`${what}, refused, changed something`, story);
		if (undoing && !undoing.undone) {
			const later = saves.slice(saves.indexOf(undoing) + 1).some((save) => save.note === mine && !save.undone);
			if (!later && !undoing.renamed && !same(undoing.before, undoing.after) && saves.includes(undoing)) find("an Undo of a note's newest change is refused", `${JSON.stringify(undoing)}\n   ${story}`);
		}
		continue;
	}
	if (what !== "forever" && !now.notes.has(mine) && !now.archive.has(mine)) find(`${what}: the note is in neither place`, story);
	if (typed !== undefined && now.notes.has(mine)) {
		const stands = now.notes.get(mine)!.text;
		if (stands !== answer.json.entry.text.toWellFormed()) find("the answer says other words than the note", `${JSON.stringify(answer.json.entry.text)} / ${JSON.stringify(stands)}`);
		if (plain(stands) !== plain(typed)) find(`typed ${JSON.stringify(typed.slice(0, 60))}`, `stands as ${JSON.stringify(stands.slice(0, 120))}`);
	}
	if (undoing) {
		const back = now.notes.get(mine) ?? null;
		if (!undoing.undone && !same(back, undoing.before)) find("an Undo brought back something else", `${JSON.stringify(undoing)}\n   ${story}`);
	}
	const fresh = await newest(known);
	for (const each of fresh) known.add(each.saveId);
	if (undoing && fresh.length) undoing.undone = true;
	for (const each of fresh) if (each.changes?.some((row: any) => row.note === mine)) saves.push({ id: each.saveId, note: mine, before: before.notes.get(mine) ?? null, after: now.notes.get(mine) ?? null, what });
	// Gone for good: none of its changes can come back.
	if (what === "forever") for (const save of [...saves]) if (save.note === mine) saves.splice(saves.indexOf(save), 1);
	if (saves.length > 60) saves.splice(0, 20);
}
const settled = await look();
await server.stop(); await server.start();
if (!same([[...settled.notes], [...settled.archive]], [[...(await look()).notes], [...(await look()).archive]])) find("the notes read differently after the last restart", "");
await server.stop();
model.close();
console.log(`seed ${seed}: ${steps} steps, ${now.notes.size} notes, ${now.archive.size} archived, ${finds.size} finds`, JSON.stringify(did));
for (const [what, about] of finds) console.log(`FIND ${what}\n   ${about.slice(0, 1_500)}`);
fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
process.exit(finds.size ? 1 : 0);
