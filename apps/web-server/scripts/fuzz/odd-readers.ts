// Real odd files (the test sets of programs that read Office files and PDFs) put into a room's chat files and into its
// folder, and read in every way the app has: the list, the view, the look inside, the bytes, the text, and what an AI gets.
//
//   npx tsx scripts/fuzz/odd-readers.ts <folder of files, by kind> <folder for the words> [seed] [seconds] [kinds, with commas] [skip this many]
//
// What counts as a find: the server ends, another room waits more than three seconds, an answer of 500 or more, a
// program's own error words, memory that doesn't come back. The words the AI gets are written out, to be compared with
// what other readers find in the same file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { seeded } from "./fuzz-random.js";

const [from = "", wordsTo = "", seed = "1", seconds = "110", kinds = "", skip = "0"] = process.argv.slice(2);
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
const model = await startFuzzModel(seed, 0);
const home = copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-odd-readers-${seed}-${process.pid}`), model.port);
Object.assign(process.env, { HOME: home, EXXPERTS_LOGIN_HOME: home, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, ".exxperts", "app", "personalized-agents"), EXXPERTS_KEY_STORE: "off", EXXPERTS_LINUX_BOX: "off" });
const store = await import("../../src/persistent-room-workspace-policy.js");
const shelfTools = await import("../../src/persistent-room-shelf-tools.js");
const folderTools = await import("../../src/persistent-room-workspace-tools.js");
const { shelfFileWords } = await import("../../src/persistent-room-shelf-reading.js");
const rooms = fs.readdirSync(process.env.EXXETA_PERSISTENT_AGENTS_ROOT!, { withFileTypes: true }).filter((e) => e.isDirectory() && fs.existsSync(path.join(process.env.EXXETA_PERSISTENT_AGENTS_ROOT!, e.name, "agent.json"))).map((e) => e.name).sort();
const room = rooms[0]!, other = rooms[1]!;
const folder = path.join(home, "Odd Files");
fs.mkdirSync(folder, { recursive: true });
store.writePersistentRoomDefaultCapabilityPolicy(store.createPersistentRoomDefaultCapabilityPolicy({ agentId: room, repoRoot: path.resolve(import.meta.dirname, "../../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Odd Files", source: "manual" }));
const server = await startFuzzServer(home);
const policy = store.readPersistentRoomDefaultCapabilityPolicy(room)!;
const tool = (name: string, from: any[]) => from.find((each) => each.name === name)!;
const readFile = tool("read_file", shelfTools.createPersistentRoomShelfTools({ roomId: room })), readFolder = tool("read", folderTools.createPersistentRoomWorkspaceTools(policy));

const wanted = new Set(kinds.split(",").filter(Boolean));
const files = fs.readdirSync(from).filter((kind) => wanted.size === 0 || wanted.has(kind)).sort().flatMap((kind) => fs.readdirSync(path.join(from, kind)).sort().map((name) => ({ kind, name, full: path.join(from, kind, name) }))).slice(Number(skip));
const random = seeded(seed);
const finds: string[] = [], errors = new Map<string, { count: number; first: string }>(), slow: string[] = [];
const find = (what: string) => { finds.push(what); console.log("found:", what.slice(0, 400)); };
const began = Date.now(), until = began + Number(seconds) * 1_000;
let busy = "", going = true, longest = 0;
const pings = (async () => {
	while (going) {
		const while_ = busy, answer = await server.ask("GET", `/api/persistent-agents/${other}/files`, undefined, { timeoutMs: 60_000 });
		longest = Math.max(longest, answer.ms);
		if (answer.ms > 1_500) find(`another room waited ${Math.round(answer.ms)} ms at ${while_} .. ${busy}`);
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
})();
const LOCAL = { headers: { "x-exxperts-local-action": "folder-files" }, timeoutMs: 90_000 };
const PROGRAM = /\bat \w+.*:\d+:\d+|Error:|undefined|\bnull\b|ENOENT|EACCES|EPERM|Cannot read|is not a function|unexpected token|node_modules|RangeError|Invalid (array|string|typed)|out of memory|worker/i;
const first = server.memory();
console.log(`${files.length} files from ${skip}, memory ${Math.round(first)} MB`);
let done = 0;
for (const { kind, name, full } of files) {
	if (Date.now() > until || !server.alive()) break;
	busy = `${kind}/${name}`;
	const bytes = fs.readFileSync(full), at = `/api/persistent-agents/${room}`, t0 = Date.now();
	const look = async (method: string, route: string, body?: unknown) => {
		const answer = await server.ask(method, `${at}${route}`, body, LOCAL), short = route.replace(/\/files\/[^/?]+/, "/files/:name").replace(/\?.*/, "");
		if (answer.status >= 500 && answer.status !== 503 || answer.status === 0) find(`${busy}: ${method} ${short} answered ${answer.status} after ${Math.round(answer.ms)} ms: ${answer.text.slice(0, 200)}`);
		if (answer.ms > 5_000) slow.push(`${Math.round(answer.ms)} ms ${busy} ${method} ${short}`);
		let said = "";
		if (answer.status >= 400) { try { said = String(JSON.parse(answer.text).error); } catch { said = answer.text.slice(0, 200); } }
		else if (short === "/files" && method === "POST") { const { parseNote, unreadable } = JSON.parse(answer.text); said = `note: ${parseNote} unreadable: ${unreadable}`; }
		if (said) { const key = `${kind} ${short} ${answer.status} ${said}`, one = errors.get(key) ?? { count: 0, first: name }; one.count += 1; errors.set(key, one); if (PROGRAM.test(said.replace(/unreadable: (null|undefined)|note: (null|undefined)/g, ""))) find(`${busy}: ${short} says a program's words: ${said.slice(0, 200)}`); }
		return answer;
	};
	const landed = await look("POST", "/files", { filename: name, contentBase64: bytes.toString("base64") });
	done += 1;
	const words: Record<string, string> = {};
	const ask = async (what: string, does: () => Promise<any>) => { try { const got = await does(); words[what] = typeof got === "string" ? got : got.text !== undefined ? `${got.truncated ? "TRUNCATED\n" : ""}${got.text}` : got.content.map((part: any) => (part.type === "text" ? part.text : `[${part.type}]`)).join("\n"); } catch (error) { words[what] = `REFUSED ${(error as Error).message}`; } };
	if (landed.status < 300) {
		const kept = JSON.parse(landed.text).name as string, own = `/files/${encodeURIComponent(kept)}`;
		await Promise.all([look("GET", own), look("GET", `${own}/view`), look("GET", `${own}/peek`), look("GET", `${own}/text`), look("GET", `${own}/versions`)]);
		if (random.chance(0.1)) await look("GET", "/files");
		fs.copyFileSync(full, path.join(folder, name));
		const q = `?${new URLSearchParams({ path: path.join(folder, name) })}`;
		await Promise.all([look("GET", `/folder/file${q}`), look("GET", `/folder/view${q}`), look("GET", `/folder/text${q}`)]);
		if (random.chance(0.1)) await look("GET", `/folder?${new URLSearchParams({ path: folder })}`);
		const ctx = { model: { input: ["text", "image"], contextWindow: 200_000 } };
		await ask("words", () => shelfFileWords(room, kept));
		await ask("read_file", () => readFile.execute("x", { name: kept }, undefined, undefined, ctx));
		await ask("read", () => readFolder.execute("x", { path: name }, undefined, undefined, ctx));
		fs.mkdirSync(path.join(wordsTo, kind), { recursive: true });
		for (const [what, text] of Object.entries(words)) fs.writeFileSync(path.join(wordsTo, kind, `${name}.${what}`), text);
		const gone = await look("POST", `${own}/delete`, {});
		if (gone.status < 300) await look("POST", `${own}/delete/commit`, { token: JSON.parse(gone.text).token });
		fs.rmSync(path.join(folder, name));
	}
	const took = Date.now() - t0;
	if (took > 15_000) slow.push(`${took} ms in all ${busy}`);
	if (done % 50 === 0) console.log(`${done} ${busy} ${Math.round((Date.now() - began) / 1_000)} s, ${Math.round(server.memory())} MB, open ${JSON.stringify(server.open())}`);
}
going = false;
await pings;
if (!server.alive()) find(`THE SERVER ENDED at ${busy} ${server.log().slice(-2_000)}`);
await new Promise((resolve) => setTimeout(resolve, 3_000));
console.log(`seed ${seed}: ${done} of ${files.length} files, next skip ${Number(skip) + done}; another room waited ${Math.round(longest)} ms at most; memory ${Math.round(first)} -> ${Math.round(server.memory())} MB; open ${JSON.stringify(server.open())}`);
for (const line of slow.slice(0, 40)) console.log("SLOW", line);
for (const [key, { count, first: one }] of [...errors].sort()) console.log("SAID", count, key.slice(0, 260), "|", one);
for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 400)))) console.log("LOG", line);
for (const one of finds) console.log("FIND", one.slice(0, 1_500));
await server.stop();
model.close();
fs.rmSync(home, { recursive: true, force: true });
process.exit(0);
