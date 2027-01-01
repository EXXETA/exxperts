// Skills and notes with odd words: made, changed, uploaded as a text or a zip, renamed, taken back a version and deleted.
// What the app then says of one is held against what was typed or was in the file.
//
//   npx tsx scripts/fuzz/odd-skills.ts [seed] [seconds]
//
// What counts as a find: words that come back other than typed (blanks at the ends aside), an answer of 500 or more or one
// without words, a skill of another name changed or gone, a new thing outside the skills' folder, a server that ends.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { SKILL_UPLOAD_CONTENT_TYPE, SKILL_UPLOAD_NAME_HEADER } from "../../../web-ui/src/skill-source-copy.js";
import { copyFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";
import { damage } from "./fuzz-uploads.js";

const [seed = "2650", seconds = "60"] = process.argv.slice(2);
const random = seeded(`${seed}/skills`), model = await startFuzzModel(seed, 0);
const home = copyFuzzHome(process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made"), path.join(os.tmpdir(), `exxperts-odd-skills-${seed}`), model.port);
const server = await startFuzzServer(home), library = path.join(home, ".exxperts", "agent", "skills");
const finds = new Set<string>(), keys = new Set<string>();
const find = (key: string, what: string) => { if (!keys.has(key)) { keys.add(key); finds.add(what); console.log("FIND", key, "|", what.slice(0, 700)); } };
const LINES = ["Writes: a plan", "'quoted'", "\"double\"", "it's", "a # no comment", "- a dash", "key: value", "[a, b]", "{a: b}", "| pipe", "> folded", "&anchor", "*star", "!tag", "%percent", "@at", "`tick`", "true", "null", "2026-12-26", "1.0", "0x10", "~", "---", "...", "a\\nb", "\\", "ends with colon:", "ends with quote\"", "Ünï çödé 文 👍", "  spaced  ", "tab\tinside", "a\u00a0b", "x: 'y' \"z\"", "?", "---\nname: evil", "name: evil", "# Heading", "<!-- c -->", "$& $1 $$", ...ODD_TEXTS];
const words = () => random.chance(0.4) ? `${random.pick(LINES)} ${random.pick(LINES)}` : random.pick(LINES);
const body = () => Array.from({ length: 1 + random.int(6) }, () => random.pick(["Do this.", "---", "---\nname: other\n---", "```", "  indented", "", "", "- [ ] x", "\tcode", "# T", "\r\nx", ...LINES])).join("\n") || "x";
const ask = async (method: string, route: string, sent?: unknown, raw?: { bytes: Buffer; name: string }) => {
	const answer = await server.ask(method, route, raw ? undefined : sent, { timeoutMs: 45_000, ...(raw ? { raw: raw.bytes, headers: { "content-type": SKILL_UPLOAD_CONTENT_TYPE, [SKILL_UPLOAD_NAME_HEADER]: encodeURIComponent(raw.name.replace(/[\ud800-\udfff]/g, "")) } } : {}) });
	let read: any = null;
	try { read = answer.text ? JSON.parse(answer.text) : null; } catch { find(`${method} no JSON`, `${route}: ${answer.text.slice(0, 200)}`); }
	const of = route.replace(/skills\/(?!upload|accept).*?(?=\/|$)/, "skills/:id").replace(/agents\/[^/]+/, "agents/:id").replace(/entries\/.*/, "entries/:id");
	if (answer.status >= 500 || answer.status === 0) find(`${method} ${of} ${answer.status}`, `${method} ${route} ${answer.status} ${answer.text.slice(0, 300)} for ${JSON.stringify(sent ?? raw?.name)?.slice(0, 400)}`);
	else if (answer.status >= 400 && !read?.error) find(`${method} ${of} no words`, `${answer.status} ${answer.text.slice(0, 200)}`);
	else if (answer.status >= 400 && /undefined|\[object|TypeError|ENOENT|EINVAL|Cannot |Unexpected token|yaml|ENAMETOOLONG|central directory|end of/i.test(String(read?.error))) find(`${method} ${of} own words: ${String(read.error).replace(/\W+/g, " ").slice(0, 24)}`, `${answer.status} ${read.error} for ${JSON.stringify(sent ?? raw?.name)?.slice(0, 300)}`);
	if (answer.ms > 4_000) find(`${method} ${of} slow`, `${Math.round(answer.ms)} ms for ${JSON.stringify(sent ?? raw?.name)?.slice(0, 200)}`);
	return { status: answer.status, body: read };
};
const flat = (text: unknown) => String(text ?? "").replace(/\r\n?/g, "\n").trim();
const holds = (what: string, skill: any, want: { name?: string; line?: string; instructions?: string }, more = "") => {
	if (!skill) return;
	for (const [part, got, wanted] of [["name", skill.displayName, want.name], ["line", skill.description, want.line], ["instructions", skill.body, want.instructions]] as const) if (wanted !== undefined && flat(got) !== flat(wanted)) find(`${what}: ${part}`, `typed ${JSON.stringify(wanted).slice(0, 250)}, it says ${JSON.stringify(got)?.slice(0, 250)} ${more}`);
};
const tree = () => new Map(fs.readdirSync(library, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => { const file = path.join(entry.parentPath, entry.name); return [path.relative(library, file), fs.readFileSync(file, "latin1")] as const; }));
const around = () => new Set([home, os.tmpdir(), path.join(home, ".exxperts"), path.join(home, ".exxperts", "agent"), path.join(home, ".exxperts", "app")].flatMap((folder) => fs.readdirSync(folder).map((name) => path.join(folder, name))));
fs.mkdirSync(library, { recursive: true });
const before = around(), until = Date.now() + Number(seconds) * 1_000, room = "kitchen-renovation";
let did = 0, taken = 0;
while (Date.now() < until && server.alive()) {
	did += 1;
	const id = `s-${did}`, others = did % 10 === 0 ? tree() : null;
	const way = random.pick(["typed", "typed", "text", "text", "zip", "note", "note", "note"]);
	if (way === "note") {
		const text = random.chance(0.5) ? words() : body(), topic = random.chance(0.3) ? words() : `Topic ${did}`;
		const made = await ask("POST", `/api/persistent-agents/${room}/memory/entries`, { topic, kind: random.pick(["fact", "preference", "decision"]), text, newTopic: true });
		if (made.status >= 300) continue;
		taken += 1;
		const all = async () => ((await ask("GET", `/api/persistent-agents/${room}/memory/entries`)).body?.topics ?? []).flatMap((each: any) => each.entries.map((entry: any) => ({ ...entry, topic: each.name ?? each.title ?? each.topic })));
		const noteId = made.body?.entry?.id ?? made.body?.id, list = await all(), note = list.find((each: any) => each.id === noteId) ?? list.at(-1);
		const oneLine = (value: string) => value.normalize("NFC").replace(/[\s\u0000-\u001f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, " ").trim();
		if (!note) { find("a note is not there", JSON.stringify([text, made.body]).slice(0, 400)); continue; }
		if (oneLine(note.text) !== oneLine(text)) find("a note says other words", `typed ${JSON.stringify(text).slice(0, 300)}, it says ${JSON.stringify(note.text).slice(0, 300)}`);
		const next = words(), changed = await ask("PUT", `/api/persistent-agents/${room}/memory/entries/${note.id}`, { text: next, version: note.version, from: note.text });
		if (changed.status < 300) { const now = (await all()).find((each: any) => each.id === note.id || oneLine(each.text) === oneLine(next)); if (!now || oneLine(now.text) !== oneLine(next)) find("a changed note says other words", `typed ${JSON.stringify(next).slice(0, 200)}, it says ${JSON.stringify(now?.text)?.slice(0, 200)}`); }
		if (random.chance(0.5)) await ask("DELETE", `/api/persistent-agents/${room}/memory/entries/${note.id}`);
		continue;
	}
	let made: Awaited<ReturnType<typeof ask>>;
	const want = { name: words(), line: words(), instructions: body() };
	if (way === "typed") {
		made = await ask("POST", "/api/skills", { id: random.chance(0.8) ? id : words(), displayName: want.name, description: want.line, instructions: want.instructions });
		if (made.status >= 300) continue;
		holds("made by hand", made.body, want);
	} else {
		const top = random.pick([`name: ${id}\ndescription: ${want.line}`, `name: ${id}\ndescription: >\n  one\n  two`, `description: x`, `name: "${id}"\ndescription: 'it''s'`, `name: ${id}\nmetadata:\n  name: other\ndescription: |-\n  a\n  b`, `Name: ${id}`, ""]);
		const text = random.pick(["", "\ufeff", "\n\n", "<!-- x -->\n"]) + (top || random.chance(0.5) ? `---\n${top}\n---\n` : "") + `\n${want.instructions}\n`;
		let bytes: Buffer = Buffer.from(random.chance(0.1) ? text.replace(/\n/g, "\r\n") : text, random.chance(0.05) ? "utf16le" : "utf8"), name = `${id}.md`, how = "whole";
		if (way === "zip") {
			const zip = new JSZip(), under = random.pick(["", `${id}/`, "a/b/c/"]);
			zip.file(`${under}SKILL.md`, bytes);
			for (let left = random.int(5); left > 0; left -= 1) zip.file(`${under}${random.pick(["run.sh", "../up.txt", "../../../../up.txt", "/abs.txt", "C:\\x.txt", "a\\..\\..\\b.txt", "Ref.md", "ref.md", "SKILL.md/x", "provenance.json", "deep/er/x.txt", "Icon\r", "x".repeat(300), "zeros.bin", "nul.txt", "con", ".env", "文.txt"])}`, random.chance(0.1) ? Buffer.alloc(40_000_000) : "words", random.chance(0.05) ? { unixPermissions: 0o120777 } : {});
			bytes = await zip.generateAsync({ type: "nodebuffer", platform: "UNIX", compression: "DEFLATE" });
			name = `${id}.zip`;
		}
		if (random.chance(0.25)) [bytes, how] = damage(random, bytes);
		const looked = await ask("POST", "/api/skills/upload", undefined, { bytes, name: random.chance(0.1) ? words() : name });
		if (looked.status !== 200 || !looked.body?.id) continue;
		const c = looked.body;
		if (how === "whole" && way === "text" && flat(c.body) !== flat(want.instructions) && !/^(?:\ufeff|\s)*---/.test(want.instructions) && top) find("an uploaded text says other words", `in the file ${JSON.stringify(want.instructions).slice(0, 250)}, shown ${JSON.stringify(c.body).slice(0, 250)}; its top ${JSON.stringify(text.slice(0, 80))}`);
		made = await ask("POST", "/api/skills/accept", { id: c.id, displayName: c.name, description: c.description, ...(c.token ? {} : { instructions: c.body }), source: c.source, license: c.license, version: c.version, disableModelInvocation: c.disableModelInvocation, replace: false, ...(c.writtenName ? { writtenName: c.writtenName } : {}), ...(c.token ? { token: c.token } : {}) });
		if (made.status >= 300) continue;
		holds(`${way} as it was shown`, made.body, { line: c.description, instructions: c.body });
	}
	taken += 1;
	const at = `/api/skills/${encodeURIComponent(made.body.name)}`, open = await ask("GET", `${at}/edit`);
	if (open.status === 200) {
		const next = { name: words(), line: words(), instructions: body() };
		const text = `${next.name}\n${next.line}\n${next.instructions}`;
		if (!/\n/.test(next.name + next.line)) {
			const kept = await ask("POST", `${at}/edit`, { from: open.body.now.version, base: open.body.base, text });
			if (kept.status === 200) { const again = await ask("GET", `${at}/edit`); if (again.body?.now?.text !== text) find("typed and not saved, it is another", `${JSON.stringify(text).slice(0, 200)} -> ${JSON.stringify(again.body?.now?.text)?.slice(0, 200)}`); }
		}
		const saved = await ask("PUT", at, { from: open.body.base.version, displayName: next.name, description: next.line, instructions: next.instructions });
		if (saved.status === 200) {
			holds("changed", saved.body, next, `before ${JSON.stringify(want).slice(0, 150)}`);
			const versions = (await ask("GET", `${at}/versions`)).body?.versions ?? [], first = versions.at(-1), now = await ask("GET", `${at}/edit`);
			if (first && versions.length > 1) {
				const back = await ask("POST", `${at}/versions/back`, { version: first.id, from: now.body?.base?.version });
				if (back.status === 200) { const was = await ask("GET", at); holds("gone back", was.body, { name: made.body.displayName, line: made.body.description, instructions: made.body.body }); }
			}
		}
	}
	if (others) { const now = tree(); for (const [file, bytes] of others) if (!file.startsWith(made.body.name) && now.get(file) !== bytes) find("another skill's file", `${file} is ${now.has(file) ? "changed" : "gone"} after ${JSON.stringify(want).slice(0, 200)}`); }
	if (random.chance(0.6)) { await ask("DELETE", at); if (fs.existsSync(path.join(library, made.body.name))) find("a deleted skill is there", made.body.name); }
}
if (!server.alive()) console.log("FIND THE SERVER ENDED", server.log().slice(-1_000));
for (const name of around()) if (!before.has(name) && !/exxperts-|tsx-|playwright|odd-|node-compile|\/lo-/.test(path.basename(name)) && name.startsWith(home)) console.log("NEW", name);
const memory = fs.readFileSync(path.join(home, ".exxperts", "app", "personalized-agents", room, "L1b", "current.md"), "utf8");
console.log(`seed ${seed}: ${did} tries, ${taken} taken, ${finds.size} finds; the room's notes ${memory.length} letters`);
for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 400)))) console.log("LOG", line);
await server.stop();
model.close();
process.exit(0);
