// A room's files changed by hand in random order, one at a time and several at once: added (also under a name that is
// taken), given another name, saved over beside the chat, taken back to an earlier version, deleted, brought back,
// deleted for good, with the server ended in between, also as a crash would.
//
//   npx tsx scripts/fuzz/fuzz-room-files.ts [seed] [seconds] [folder of another version, built]
//
// What counts as a find: a file that is gone, that holds other bytes or that nobody made; a refused step that changes
// something; a deleted file that can't be brought back; a confirmed save whose text before it isn't among the versions.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emptyHome, serveAny, type Answer } from "./fuzz-any-version.js";
import { startFuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "40", version] = process.argv.slice(2);
const random = seeded(`${seed}/room-files`), home = path.join(fs.realpathSync(os.tmpdir()), `exxperts-fuzz-room-files-${seed}-${process.pid}`);
const model = await startFuzzModel(seed, 0);
const server = await serveAny(emptyHome(home, model.port), version);
const finds = new Map<string, string>(), did: Record<string, number> = {};
const find = (what: string, about: string) => { if (!finds.has(what)) finds.set(what, about); };
const room = (await server.ask("POST", "/api/persistent-agents", { displayName: "Boats", userName: "Sam", preferredUserAddress: "Sam" })).json.agent.id as string;
const at = `/api/persistent-agents/${room}/files`, of = (name: string, more = "") => `${at}/${encodeURIComponent(name)}${more}`;
const idOf = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
const NAMES = ["plan.txt", "Plan.txt", "plan.md", "list.csv", "boats", "a b.txt", "é.txt", "e\u0301.txt", "日本.md", "👩‍👩‍👧‍👦.txt", "plan (1).txt", "plan-1.txt", "plan 2.txt", "x".repeat(140) + ".txt", "x".repeat(300) + ".md", ".hidden.txt", "CON.txt", "a:b?.txt", "50%.txt", "%2e.txt", "#1.md", "tab\there.txt", "end. ", "constructor", "__proto__", "page.html", "data.json", "a'\"`.txt", "\u202egnp.txt"];
let made = 0;
const words = () => `${made += 1} ${random.pick(ODD_TEXTS.filter((text) => !/\p{Surrogate}|\0/u.test(text)))} ${"line\n".repeat(random.int(5))}`;

/** What the room should have: each file's text, and the texts that a save took away, which are kept as its versions. */
const files = new Map<string, { text: string; earlier: Set<string> }>();
const bin = new Map<string, { name: string; text: string; earlier: Set<string> }>();
let keepsVersions = true;

/** The names as the room lists them, and the bytes of some of them. */
async function look(after: string, all = false): Promise<void> {
	const page = await server.ask("GET", at);
	if (page.status !== 200) { find(`the files can't be listed after ${after}`, `${page.status} ${page.text.slice(0, 300)}`); return; }
	const names = new Set((page.json.files as { name: string }[]).map(({ name }) => name));
	for (const name of files.keys()) if (!names.has(name)) find(`a file is gone after ${after}`, JSON.stringify(name));
	for (const name of names) if (!files.has(name)) find(`a file nobody made is there after ${after}`, JSON.stringify(name));
	for (const [name, { text }] of files) if (all || random.chance(0.3)) {
		const got = await server.ask("GET", of(name, "?download=1"));
		if (got.status !== 200 || got.text !== text) find(`a file holds something else after ${after}`, JSON.stringify({ name, status: got.status, got: got.text.slice(0, 80), text: text.slice(0, 80) }));
	}
	if (!keepsVersions) return;
	for (const [name, { earlier }] of files) if (earlier.size && (all || random.chance(0.2))) {
		const kept = await server.ask("GET", of(name, "/versions"));
		const ids = new Set((kept.json?.versions as { id: string }[] | undefined)?.map(({ id }) => id));
		for (const text of earlier) if (!ids.has(idOf(text))) find(`an earlier version is gone after ${after}`, JSON.stringify({ name, text: text.slice(0, 60), status: kept.status, versions: ids.size }));
	}
}

type Step = { what: string; go(): Promise<void> };
const pickName = () => random.pick([...files.keys()]);
const editing = () => idOf(String(Math.floor(random.next() * 1e9))).slice(0, 16);
const refusal = (what: string, answer: Answer) => {
	did[`${what}: refused`] = (did[`${what}: refused`] ?? 0) + 1;
	if (answer.status === 0 || answer.status >= 500) find(`${what} fails`, `${answer.status} ${answer.text.slice(0, 200)}`);
};

function step(): Step {
	const roll = files.size < 4 ? 0 : random.next();
	if (roll < 0.25) return { what: "add", go: async () => {
		const filename = random.pick(NAMES), text = words();
		const answer = await server.ask("POST", at, { filename, contentBase64: Buffer.from(text).toString("base64") });
		if (answer.status !== 200) return refusal(`add ${JSON.stringify(filename.slice(0, 20))}`, answer);
		const name = answer.json.name as string;
		if (files.has(name)) find("a new file took another's name", JSON.stringify(name));
		files.set(name, { text, earlier: new Set() });
	} };
	const name = pickName(), file = files.get(name)!;
	if (roll < 0.4) return { what: "rename", go: async () => {
		const newName = random.pick(NAMES), answer = await server.ask("POST", of(name, "/rename"), { newName });
		if (answer.status !== 200) return refusal("rename", answer);
		if (answer.json.unchanged || answer.json.name === name) return;
		if (files.has(answer.json.name)) find("another name took a file's place", JSON.stringify([name, answer.json.name]));
		files.delete(name); files.set(answer.json.name, file);
	} };
	if (roll < 0.7 && keepsVersions) return { what: "save", go: async () => {
		const now = file.text, text = words(), stale = random.chance(0.15);
		const answer = await server.ask("POST", of(name, "/text"), { from: stale ? idOf("another") : idOf(now), text, editing: editing() });
		if (answer.status !== 200) {
			if (stale && (answer.status !== 409 || answer.json?.now?.text !== now) && answer.json?.code !== "not_editable") find("a save over another version isn't told what is there", `${answer.status} ${answer.text.slice(0, 200)}`);
			return refusal("save", answer);
		}
		if (stale) find("a save went over a version it never saw", JSON.stringify(name));
		file.text = text; file.earlier.add(now);
	} };
	if (roll < 0.78 && keepsVersions && file.earlier.size) return { what: "back", go: async () => {
		const back = random.pick([...file.earlier]), answer = await server.ask("POST", of(name, "/version"), { version: idOf(back), seen: idOf(file.text) });
		if (answer.status !== 200) { find("a kept version doesn't come back", `${answer.status} ${answer.text.slice(0, 200)}`); return refusal("back", answer); }
		file.earlier.add(file.text); file.text = back;
	} };
	if (roll < 0.9 || !bin.size) return { what: "delete", go: async () => {
		const answer = await server.ask("POST", of(name, "/delete"));
		if (answer.status !== 200) return refusal("delete", answer);
		files.delete(name); bin.set(answer.json.token, { name, ...file });
	} };
	const token = random.pick([...bin.keys()]), held = bin.get(token)!;
	if (roll < 0.97) return { what: "undo", go: async () => {
		const answer = await server.ask("POST", of(held.name, "/delete/undo"), { token });
		if (answer.status !== 200) { find("a deleted file doesn't come back", `${answer.status} ${answer.text.slice(0, 200)}`); return; }
		if (files.has(answer.json.name)) find("a file brought back took another's place", JSON.stringify([held.name, answer.json.name]));
		files.set(answer.json.name, { text: held.text, earlier: held.earlier }); bin.delete(token);
	} };
	return { what: "for good", go: async () => {
		await server.ask("POST", of(held.name, "/delete/commit"), { token });
		bin.delete(token);
	} };
}

/** Two or more windows at the same file: one save goes in, each other one is told what is there. */
async function atOnce(): Promise<string> {
	const name = pickName(), file = files.get(name)!, now = file.text, kind = random.pick(["saves", "save and delete", "save and rename", "same name", "deletes", "renames"]);
	if (kind === "same name") {
		const filename = random.pick(NAMES), texts = Array.from({ length: 4 }, words);
		for (const [which, answer] of (await Promise.all(texts.map((text) => server.ask("POST", at, { filename, contentBase64: Buffer.from(text).toString("base64") })))).entries()) {
			if (answer.status !== 200) { refusal("add at once", answer); continue; }
			if (files.has(answer.json.name)) find("two new files got one name", JSON.stringify(answer.json.name));
			files.set(answer.json.name, { text: texts[which]!, earlier: new Set() });
		}
		return kind;
	}
	const save = (text: string) => server.ask("POST", of(name, "/text"), { from: idOf(now), text, editing: editing() });
	if (kind === "deletes") {
		const answers = (await Promise.all([1, 2, 3].map(() => server.ask("POST", of(name, "/delete"))))).filter(({ status }) => status === 200);
		if (answers.length !== 1) find("one file is deleted twice", String(answers.length));
		if (answers[0]) { files.delete(name); bin.set(answers[0].json.token, { name, ...file }); }
		return kind;
	}
	if (kind === "renames") {
		const answers = (await Promise.all(["one.txt", "two.txt", "three.txt"].map((newName) => server.ask("POST", of(name, "/rename"), { newName })))).filter(({ status, json }) => status === 200 && !json.unchanged && json.name !== name);
		if (answers.length > 1) find("one file gets two names", JSON.stringify(answers.map(({ json }) => json.name)));
		if (answers[0]) { files.delete(name); files.set(answers[0].json.name, file); }
		return kind;
	}
	if (!keepsVersions) return kind;
	const texts = kind === "saves" ? [words(), words(), words()] : [words()];
	const other = kind === "save and delete" ? server.ask("POST", of(name, "/delete")) : kind === "save and rename" ? server.ask("POST", of(name, "/rename"), { newName: "moved.txt" }) : null;
	const saves = await Promise.all(texts.map(save)), then = await other;
	const went = saves.flatMap(({ status }, which) => (status === 200 ? [texts[which]!] : []));
	for (const answer of saves) if (answer.status >= 500 || !answer.status) find(`${kind} at once fails`, `${answer.status} ${answer.text.slice(0, 200)}`);
	if (went.length > 1) find("two saves from one version both went in", JSON.stringify(name));
	if (went[0] !== undefined) { file.text = went[0]; file.earlier.add(now); }
	if (then?.status === 200) {
		files.delete(name);
		if (kind === "save and delete") bin.set(then.json.token, { name, ...file });
		else files.set(then.json.name, file);
	}
	return kind;
}

const until = Date.now() + Number(seconds) * 1_000;
await step().go();
keepsVersions = (await server.ask("GET", of([...files.keys()][0] ?? "x", "/versions"))).status === 200;
let steps = 0, last = "";
try {
	while (Date.now() < until) {
		steps += 1;
		if (random.chance(0.01)) { const crash = random.chance(0.6); await (crash ? server.kill() : server.stop()); await server.start(); last = crash ? "a crash" : "a restart"; await look(last, true); }
		else if (files.size > 3 && random.chance(0.15)) { last = `${await atOnce()} at once`; await look(last); }
		else { const next = step(); last = next.what; await next.go(); await look(last); }
		did[last] = (did[last] ?? 0) + 1;
		if (files.size > 25) for (const name of [...files.keys()].slice(0, 15)) { const gone = await server.ask("POST", of(name, "/delete")); if (gone.status === 200) { await server.ask("POST", of(name, "/delete/commit"), { token: gone.json.token }); files.delete(name); } }
	}
	await look(last, true);
} catch (error) { find(`the run broke at ${last}`, `${(error as Error).stack}\n${server.log().slice(-1_500)}`); }
console.log(`${steps} steps, seed ${seed}${keepsVersions ? "" : ", no earlier versions in this version"}`, JSON.stringify(did));
for (const [what, about] of finds) console.log(`FIND: ${what}: ${about}`);
await server.stop(); model.close();
if (!finds.size) fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }); else console.log(home);
process.exit(finds.size ? 1 : 0);
