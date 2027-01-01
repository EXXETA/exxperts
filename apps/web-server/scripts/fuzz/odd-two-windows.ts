// One room's notes changed from two windows, each with the list it last saw: edits, deletes, restores and Undo, one after
// the other and two at the same moment. What the app then holds is kept beside what it answered.
//
//   npx tsx scripts/fuzz/odd-two-windows.ts [seed] [seconds]
//
// What counts as a find: words answered with "saved" that are neither in the notes nor in the archive nor written over by
// someone who had seen them, a note changed by a step on another note, a note gone without a delete, an answer of 500.
import os from "node:os";
import path from "node:path";
import { copyFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";

const [seed = "2650", seconds = "60"] = process.argv.slice(2);
const random = seeded(`${seed}/two-windows`), model = await startFuzzModel(seed, 0);
const home = copyFuzzHome(path.join(os.tmpdir(), "exxperts-fuzz-made"), path.join(os.tmpdir(), `exxperts-odd-two-windows-${seed}`), model.port);
const server = await startFuzzServer(home), at = "/api/persistent-agents/kitchen-renovation/memory";
const finds = new Set<string>();
const find = (key: string, what: string) => { if (!finds.has(key)) { finds.add(key); console.log("FIND", key, "|", what.slice(0, 900)); } };
const ask = async (method: string, route: string, sent?: unknown) => {
	const answer = await server.ask(method, `${at}${route}`, sent, { timeoutMs: 45_000 });
	let read: any = null;
	try { read = JSON.parse(answer.text); } catch { /* said below */ }
	if (answer.status >= 500 || answer.status === 0 || !read) find(`${method} ${route.replace(/entries\/.*|archive\/.*/, "one")} ${answer.status}`, `${route} ${answer.text} for ${JSON.stringify(sent)}`);
	return { status: answer.status, body: read };
};
type Notes = Map<string, string>;
const now = async (): Promise<Notes> => new Map(((await ask("GET", "/entries")).body?.topics ?? []).flatMap((topic: any) => topic.entries.map((entry: any) => [entry.id, entry.text] as [string, string])));
const archived = async (): Promise<Notes> => new Map(((await ask("GET", "/archive?limit=200")).body?.entries ?? []).map((entry: any) => [entry.id, entry.text]));
const words = (n: number) => random.chance(0.35) ? `${random.pick([...ODD_TEXTS])} w${n}`.slice(0, 1_500) : `Words ${n} of ${random.pick(["paint", "tiles", "a sink", "the lamp"])}.${random.chance(0.3) ? `\nSecond line ${n}` : ""}`;
const changed = (from: Notes, to: Notes, but: Set<string>) => [...new Set([...from.keys(), ...to.keys()])].filter((id) => !but.has(id) && from.get(id) !== to.get(id));

for (let n = 0; n < 6; n += 1) await ask("POST", "/entries", { topic: `Topic ${n % 3}`, kind: "fact", text: `First words ${n}.`, newTopic: true });
const windows: Notes[] = [await now(), await now()];
/** Every wording a note has had, so that an Undo can only bring back one of them. */
const had = new Map<string, Set<string>>();
const keep = (notes: Notes) => { for (const [id, text] of notes) had.set(id, (had.get(id) ?? new Set()).add(text)); };
keep(windows[0]!);
const imports: { saveId: string; made: Notes; replaced: Notes }[] = [], refusedUndos = new Map<string, number>();
let did = 0, saved = 0, refused = 0, undone = 0, pairs = 0;
for (const until = Date.now() + Number(seconds) * 1_000; Date.now() < until && server.alive(); did += 1) {
	const before = await now(), mine = windows[random.int(2)]!;
	keep(before);
	const way = random.pick(["edit", "edit", "edit", "both", "both", "edit-and-delete", "delete", "restore", "import", "undo", "undo", "undo", "undo-and-edit", "look", "add"]);
	const ids = [...mine.keys()], id = random.pick(ids.length ? ids : [...before.keys()]), over = mine.get(id) ?? "";
	if (way === "look") { windows[random.int(2)] = before; continue; }
	if (way === "add" || before.size < 4) { const text = words(did); const added = await ask("POST", "/entries", { topic: `Topic ${did % 3}`, kind: "fact", text, newTopic: true }); const after = await now(), other = changed(before, after, new Set([added.body?.entry?.id])); if (added.status === 200 && !added.body?.alreadySaved && !after.has(added.body?.entry?.id)) find("an added note is not there", JSON.stringify([text, added.body])); if (other.length) find("adding changed another note", JSON.stringify([text, other.map((each) => [before.get(each), after.get(each)])])); continue; }
	if (way === "import") {
		const standing = [...before.keys()], notes = Array.from({ length: 1 + random.int(4) }, (_, n) => { const old = random.chance(0.4) ? random.pick(standing) : ""; return { text: words(did * 10 + n), topic: `Topic ${n}`, ...(old ? { instead: [{ id: old, text: before.get(old)! }] } : {}) }; });
		const gone = new Set(notes.flatMap((note: any) => (note.instead ?? []).map((each: any) => each.id as string))), answer = await ask("POST", "/import", { source: "chatgpt", notes }), after = await now(), old = await archived();
		if (answer.status !== 200) { if (changed(before, after, new Set()).length) find("a refused import changed notes", JSON.stringify(answer.body)); continue; }
		const made = [...after.keys()].filter((each) => !before.has(each));
		if (made.length !== answer.body.saved) find("an import made another number of notes than it says", JSON.stringify([notes, answer.body, made]));
		for (const each of standing) if (!gone.has(each) && after.get(each) !== before.get(each)) find("an import changed another note", JSON.stringify([before.get(each), after.get(each)]));
		for (const each of gone) if (!after.has(each) && old.get(each) !== before.get(each)) find("a note an import replaced isn't in the archive", JSON.stringify([before.get(each), old.get(each)]));
		if (answer.body.saveId) imports.push({ saveId: answer.body.saveId, made: new Map(made.map((each) => [each, after.get(each)!])), replaced: new Map([...gone].filter((each) => !after.has(each)).map((each) => [each, before.get(each)!])) });
		keep(after);
		continue;
	}
	if (way === "undo" && imports.length && random.chance(0.8)) {
		const one = imports.splice(random.chance(0.6) ? imports.length - 1 : random.int(imports.length), 1)[0]!, pick = random.chance(0.3) ? random.pick([...one.made.keys()]) : undefined, answer = await ask("POST", "/undo", { saveId: one.saveId, ...(pick ? { note: pick } : {}) }), after = await now(), old = await archived();
		if (answer.status !== 200) { refusedUndos.set(answer.body?.code, (refusedUndos.get(answer.body?.code) ?? 0) + 1); if (changed(before, after, new Set()).length) find("a refused Undo changed a note", JSON.stringify(answer.body)); continue; }
		undone += 1;
		const other = changed(before, after, new Set([...one.made.keys(), ...one.replaced.keys()]));
		if (other.length) find("an Undo of an import changed another note", JSON.stringify([answer.body, other.map((each) => [before.get(each), after.get(each)])]));
		for (const [each, text] of one.made) if (before.has(each) && before.get(each) !== text && after.get(each) !== before.get(each) && !old.has(each)) find("an Undo took a note the person had changed since", JSON.stringify([text, before.get(each), after.get(each)]));
		if (!pick) for (const [each, text] of one.made) if (before.get(each) === text && after.has(each)) find("an Undo left an imported note", JSON.stringify([text, answer.body]));
		if (!pick) for (const [each, text] of one.replaced) if (!after.has(each) && !old.has(each)) find("a replaced note is nowhere after the Undo", JSON.stringify([text, answer.body])); else if (!before.has(each) && after.has(each) && after.get(each) !== text) find("a replaced note came back with other words", JSON.stringify([text, after.get(each)]));
		keep(after);
		continue;
	}
	const touched = new Set([id]);
	if (way === "edit") {
		const text = words(did), stale = before.get(id) !== over, answer = await ask("PUT", `/entries/${id}`, { text, over }), after = await now();
		if (answer.status === 200) { saved += 1; mine.set(id, after.get(id)!); if (stale && before.get(id) !== after.get(id)) find("an old window wrote over newer words", JSON.stringify({ over, was: before.get(id), is: after.get(id) })); if (!after.has(id)) find("a saved note is gone", JSON.stringify(answer.body)); }
		else { refused += 1; if (after.get(id) !== before.get(id)) find("a refused edit changed the note", JSON.stringify([before.get(id), after.get(id), answer.body])); if (!stale && before.has(id)) find(`a fresh edit refused: ${answer.body?.code}`, JSON.stringify([text, answer.body])); }
		const other = changed(before, after, touched);
		if (other.length) find("an edit changed another note", JSON.stringify(other.map((each) => [before.get(each), after.get(each)])));
	} else if (way === "both") {
		pairs += 1;
		const fresh = random.pick([...before.keys()]), base = before.get(fresh)!, texts = [`One ${words(did)}`, `Two ${words(did)}`];
		const answers = await Promise.all(texts.map((text) => ask("PUT", `/entries/${fresh}`, { text, over: base }))), after = await now(), won = answers.filter((answer) => answer.status === 200).length;
		if (won !== 1) find(`two edits at once: ${won} saved`, JSON.stringify([base, texts, answers.map((answer) => [answer.status, answer.body?.code]), after.get(fresh)]));
		const other = changed(before, after, new Set([fresh]));
		if (other.length) find("two edits at once changed another note", JSON.stringify(other));
	} else if (way === "edit-and-delete") {
		pairs += 1;
		const fresh = random.pick([...before.keys()]), base = before.get(fresh)!, text = words(did);
		const [edit, gone] = await Promise.all([ask("PUT", `/entries/${fresh}`, { text, over: base }), ask("DELETE", `/entries/${fresh}`, random.chance(0.5) ? { text: `Last ${text}`, over: base } : {})]), after = await now(), old = await archived();
		if (!after.has(fresh) && !old.has(fresh)) find("a note is in neither the notes nor the archive", JSON.stringify([base, edit, gone]));
		if (gone!.status === 200 && after.has(fresh)) find("a deleted note is still there", JSON.stringify([base, edit, gone]));
	} else if (way === "delete") {
		const answer = await ask("DELETE", `/entries/${id}`, random.chance(0.4) ? { text: words(did), over } : {}), after = await now(), old = await archived();
		if (answer.status === 200) { mine.delete(id); if (after.has(id) || !old.has(id)) find("a delete left the note or lost it", JSON.stringify([over, after.get(id), old.get(id)])); }
		else if (before.has(id) && !after.has(id)) find("a refused delete took the note", JSON.stringify(answer.body));
		const other = changed(before, after, touched);
		if (other.length) find("a delete changed another note", JSON.stringify(other));
	} else if (way === "restore") {
		const old = await archived(), back = random.pick([...old.keys(), id]), answer = await ask("POST", `/archive/${back}/restore`, {}), after = await now();
		if (answer.status === 200 && !after.has(back)) find("a restored note is not there", JSON.stringify([old.get(back), answer.body]));
		if (answer.status === 200 && old.has(back) && !before.has(back) && after.get(back) !== old.get(back)) find("a restored note says something else", JSON.stringify([old.get(back), after.get(back)]));
		const other = changed(before, after, new Set([back]));
		if (other.length) find("a restore changed another note", JSON.stringify(other));
	} else {
		const page = (await ask("GET", "/history?filter=all")).body, saves = (page?.saves ?? page?.items ?? page?.history ?? []).filter((each: any) => each.saveId ?? each.id);
		if (did < 40 && !saves.length) { console.log("  history looks like", JSON.stringify(page).slice(0, 400)); continue; }
		if (!saves.length) continue;
		const save = random.chance(0.6) ? saves[0] : random.pick(saves as any[]), saveId = save.saveId ?? save.id, undo = () => ask("POST", "/undo", { saveId });
		const rows = new Set<string>((JSON.stringify(save).match(/"(?:id|entryId|note)":"([^"]+)"/g) ?? []).map((each) => each.split('"')[3]!));
		const text = words(did), fresh = random.pick([...before.keys()]);
		const [answer, edit] = way === "undo" ? [await undo(), null] : await Promise.all([undo(), ask("PUT", `/entries/${fresh}`, { text, over: before.get(fresh) })]);
		const after = await now();
		if (answer!.status === 200) undone += 1; else if (process.env.TELL) console.log("  no Undo:", answer!.status, JSON.stringify(answer!.body).slice(0, 200), JSON.stringify(save).slice(0, 500));
		if (edit) { pairs += 1; rows.add(fresh); if (edit.status === 200 && !after.has(fresh) && !(await archived()).has(fresh)) find("a note edited beside an Undo is gone", JSON.stringify([text, answer!.body])); }
		const other = changed(before, after, rows);
		if (other.length) find("an Undo changed another note", JSON.stringify([save, other.map((each) => [before.get(each), after.get(each)])]));
		for (const row of rows) if (after.has(row) && had.has(row) && row !== (edit ? fresh : "") && !had.get(row)!.has(after.get(row)!)) find("an Undo brought words the note never had", JSON.stringify([[...had.get(row)!], after.get(row)]));
		if (answer!.status !== 200 && !edit && changed(before, after, new Set()).length) find("a refused Undo changed a note", JSON.stringify(answer!.body));
	}
	keep(await now());
}
if (!server.alive()) find("the server ended", server.log().slice(-600));
console.log(`seed ${seed}: ${did} steps, ${saved} edits saved, ${refused} refused, ${pairs} pairs at one moment, ${undone} undone (refused: ${JSON.stringify([...refusedUndos])}), ${finds.size} finds`);
await server.stop();
process.exit(0);
