// What a room wrote into its folder, taken back and brought again (All changes of an answer), while the person saves, renames,
// deletes and goes back in the same files, and another program writes into them; also with a server that is ended at one of
// its writes, or a disk without room (odd-trouble-preload.mjs).
//
//   npx tsx scripts/fuzz/odd-changes.ts [seed] [seconds] [plain, kill or full]
//
// What counts as a find: bytes that stood in a file and are nowhere now, neither in the folder nor among its earlier
// versions nor among the deleted files; a file of bytes nobody wrote and no joining of them gives; a file gone; an answer of 500.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { seeded, type Random } from "./fuzz-random.js";

const [seed = "1", seconds = "50", mode = "plain"] = process.argv.slice(2);
const story = process.env.FUZZ_STORY ? (...words: unknown[]) => console.log(...words) : () => {};
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
const model = await startFuzzModel(seed, 0);
const home = copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-odd-changes-${mode}-${seed}`), model.port);
const agents = path.join(home, ".exxperts", "app", "personalized-agents");
Object.assign(process.env, { HOME: home, EXXPERTS_LOGIN_HOME: home, EXXETA_PERSISTENT_AGENTS_ROOT: agents });
const store = await import("../../src/persistent-room-workspace-policy.js");
const { createPersistentRoomWorkspaceTools } = await import("../../src/persistent-room-workspace-tools.js");
const room = fs.readdirSync(agents).filter((name) => fs.existsSync(path.join(agents, name, "agent.json"))).sort()[0]!;
const folder = path.join(home, "Odd Folder"), kept = path.join(agents, room, "runtime", "file-versions");
fs.mkdirSync(folder);
store.writePersistentRoomDefaultCapabilityPolicy(store.createPersistentRoomDefaultCapabilityPolicy({ agentId: room, repoRoot: path.resolve(import.meta.dirname, "../../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Odd Folder", source: "manual" }));
const troubleFile = path.join(os.tmpdir(), `odd-changes-${mode}-${seed}.json`);
fs.rmSync(troubleFile, { force: true });
const server = await startFuzzServer(home, { ODD_TROUBLE_FILE: troubleFile, ODD_TROUBLE_ROOT: home, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(path.join(import.meta.dirname, "odd-trouble-preload.mjs")).href}`.trim() });
const tools = createPersistentRoomWorkspaceTools(store.readPersistentRoomDefaultCapabilityPolicy(room)!);
const tool = (name: string) => tools.find((each) => each.name === name)! as any;
const idOf = (bytes: Buffer | string): string => crypto.createHash("sha256").update(bytes).digest("hex");
const finds: string[] = [], did: Record<string, number> = {}, said = new Map<string, number>();
const count = (what: string) => { did[what] = (did[what] ?? 0) + 1; };
const at = `/api/persistent-agents/${room}/folder`, LOCAL = { headers: { "x-exxperts-local-action": "folder-files" }, timeoutMs: 30_000 };
const ask = async (method: string, route: string, body?: unknown) => { const answer = await server.ask(method, at + route, body, LOCAL); let json: any = null; try { json = JSON.parse(answer.text); } catch { /* bytes */ } if (answer.status >= 400) { const words = `${method} ${route.replace(/\?.*/, "")} ${answer.status} ${json?.error}`; said.set(words, (said.get(words) ?? 0) + 1); } return { status: answer.status, json }; };
const filesIn = (place: string): Map<string, string> => new Map(fs.existsSync(place) ? fs.readdirSync(place, { recursive: true, withFileTypes: true }).filter((each) => each.isFile()).map((each) => { const file = path.join(each.parentPath, each.name); return [file, idOf(fs.readFileSync(file))]; }) : []);
const lines = new Set<string>(), contents = new Map<string, string>();
const written = (text: string) => { contents.set(idOf(text), text); for (const line of text.split("\n")) lines.add(line); return text; };
let step = 0, marks = 0, restarts = 0, trouble = "";
const find = (what: string) => { finds.push(`step ${step} (${trouble}): ${what}`); console.log("found:", finds.at(-1)!.slice(0, 900)); };
/** Another state of a text: one of its lines changed, some added. */
const other = (random: Random, text: string): string => { const parts = text.split("\n"), mark = `line ${(marks += 1)} é`; const where = random.int(parts.length); if (random.chance(0.6)) parts[where] = mark; else parts.splice(where, random.chance(0.3) ? 2 : 0, mark); return written(parts.join("\n")); };
const fresh = () => written(Array.from({ length: 12 }, () => `line ${(marks += 1)}`).join("\n") + "\n");
const steps: string[] = [];
/** Which go at a file wrote each text, and those that its next save stands for: the saves of one go are one version. */
const goes = new Map<string, string>(), sameGo = new Set<string>();
const until = Date.now() + Number(seconds) * 1_000;
while (Date.now() < until && finds.length < 12) {
	step += 1; trouble = "";
	const random = seeded(`${seed}/changes/${step}`), list = () => fs.readdirSync(folder).filter((name) => !name.startsWith(".")).sort();
	if (step % 12 === 1) { for (const name of fs.readdirSync(folder)) fs.rmSync(path.join(folder, name), { recursive: true }); steps.length = 0; for (let k = 0; k < 3; k += 1) fs.writeFileSync(path.join(folder, `File ${step}-${k}.${random.pick(["md", "txt", "csv"])}`), fresh()); }
	// The room writes, alone.
	if (random.chance(0.6)) for (let k = random.int(3); k >= 0; k -= 1) {
		const names = list(), name = names.length && random.chance(0.75) ? random.pick(names) : `Room ${step}-${k}.md`, file = path.join(folder, name);
		const text = fs.existsSync(file) ? other(random, fs.readFileSync(file, "utf8")) : fresh();
		try {
			if (fs.existsSync(file)) await tool("read").execute("r", { path: name }, undefined, undefined, { model: { input: ["text"], contextWindow: 200_000 } });
			const result = await tool("write").execute(`w${step}-${k}`, { path: name, content: text, overwrite: true }, undefined, undefined, { model: { input: ["text"], contextWindow: 200_000 } });
			if (result.details?.fileStep) { steps.push(String(result.details.fileStep.id ?? result.details.fileStep)); count("the room wrote"); } else count("the room wrote, no step");
		} catch (error) { count(`the room refused: ${(error as Error).message.slice(0, 60).replace(name, "X")}`); }
	}
	if (random.chance(0.2) && list().length) { fs.writeFileSync(path.join(folder, random.pick(list())), fresh()); count("another program saved"); }
	const before = filesIn(folder), names = list(), told = random.chance(0.7) ? steps.slice(-random.pick([1, 2, 4])) : steps.filter(() => random.chance(0.4));
	const stands = told.length ? await ask("GET", `/changes?${new URLSearchParams({ steps: told.join(",") })}`) : null;
	const acts: Array<{ what: string; does: () => Promise<{ status: number; json: any }>; text?: string }> = [];
	for (let k = random.pick([1, 1, 2, 3]); k > 0; k -= 1) {
		const what = random.pick(["undo", "undo", "undo", "again", "save", "save", "rename", "delete"]), name = names.length ? random.pick(names) : null, file = name && path.join(folder, name);
		if ((what === "undo" || what === "again") && told.length) {
			const changed = (stands?.json?.files ?? []) as Array<{ real: string; now?: string }>, only = random.chance(0.4) && changed.length ? [random.pick(changed).real] : undefined;
			const anyway = random.chance(0.4) ? Object.fromEntries(changed.filter((each) => each.now).map((each) => [each.real, each.now!])) : undefined;
			acts.push({ what, does: () => ask("POST", "/changes", { steps: told, to: what === "undo" ? "before" : "after", ...(only ? { paths: only } : {}), ...(anyway ? { anyway } : {}) }) });
		} else if (what === "save" && file) { const is = fs.readFileSync(file, "utf8"), text = other(random, is), editing = random.pick(["0123456789abcdef", "fedcba9876543210"]); if (goes.get(idOf(is)) === editing) sameGo.add(idOf(is)); goes.set(idOf(text), editing); acts.push({ what, text, does: () => ask("POST", "/text", { path: file, from: idOf(is), text, editing }) }); }
		else if (what === "rename" && file) acts.push({ what, does: () => ask("POST", "/rename", { path: file, newName: `Named ${step}-${k}.md` }) });
		else if (what === "delete" && file) acts.push({ what, does: () => ask("POST", "/delete", { path: file }) });
	}
	if (acts.length === 0) continue;
	if (mode !== "plain" && random.chance(0.7)) { const what = { id: `${step}`, after: random.int(mode === "kill" ? 25 : 12), how: mode, part: random.pick([0, 0.4, 0.9]), code: "EIO" }; trouble = `${mode} after ${what.after}`; fs.writeFileSync(troubleFile, JSON.stringify(what)); }
	const answers = await Promise.all(acts.map(async (act) => ({ ...act, answer: await act.does() })));
	fs.rmSync(troubleFile, { force: true });
	for (let k = 0; k < 20 && server.alive() && answers.some(({ answer }) => answer.status === 0); k += 1) await new Promise((resolve) => setTimeout(resolve, 50));
	if (!server.alive()) { if (mode !== "kill") find(`THE SERVER ENDED ${server.log().slice(-1_000)}`); restarts += 1; await server.start(); }
	for (const { what, answer } of answers) count(`${what} ${answer.status}${answer.json?.left?.length ? `, left ${answer.json.left.length}` : ""}`);
	await ask("GET", ""); for (const name of list()) await ask("GET", `/text?${new URLSearchParams({ path: path.join(folder, name) })}`);
	const now = filesIn(folder), told_ = `${answers.map(({ what, answer, text }) => `${what}=${answer.status}${text ? ` ${idOf(text).slice(0, 6)}` : ""}${answer.json?.left?.length ? ` left ${JSON.stringify(answer.json.left.map((each: any) => each.words))}` : ""}${answer.json?.code ? `/${answer.json.code}` : ""}`).join(", ")}; before ${[...before].map(([file, id]) => `${path.basename(file)}:${id.slice(0, 6)}`).join(" ")}; now ${[...now].map(([file, id]) => `${path.basename(file)}:${id.slice(0, 6)}`).join(" ")}`;
	story(step, trouble, told_);
	// Where the app can lead the person back to it: the folder, the versions its lists name, the deleted files.
	const reach = new Set(now.values());
	const listed = await ask("GET", "/deleted");
	for (const each of listed.json?.files ?? []) { const file = path.join(kept, "deleted", each.token, "file"); if (fs.existsSync(file)) reach.add(idOf(fs.readFileSync(file))); }
	const inLists = new Set(reach);
	for (const name of list()) for (const each of (await ask("GET", `/versions?${new URLSearchParams({ path: path.join(folder, name) })}`)).json?.versions ?? []) if (now.get(path.join(folder, name)) === each.id || fs.existsSync(path.join(kept, "bytes", each.id))) inLists.add(each.id);
	const anywhere = new Set([...inLists, ...filesIn(kept).values()]);
	const taken = answers.filter(({ text, answer }) => text && answer.status === 200).map(({ text }) => idOf(text!));
	for (const id of new Set([...before.values(), ...taken])) {
		if (!anywhere.has(id) && sameGo.has(id)) count("one go, one version");
		else if (!anywhere.has(id)) find(`bytes ${id.slice(0, 6)} are nowhere any more. ${told_}`);
		else if (!inLists.has(id)) count(trouble ? "bytes only in the room's data, after trouble" : "bytes only in the room's data (a file made by the room and taken back, say)");
	}
	for (const [file, id] of now) if (!contents.has(id)) { const text = fs.readFileSync(file, "utf8"), strange = text.split("\n").filter((line) => !lines.has(line)); if (strange.length) find(`${path.basename(file)} holds lines nobody wrote: ${JSON.stringify(strange.slice(0, 3))} (${text.length}). ${told_}`); else { contents.set(id, text); count("joined"); } }
	for (const [file, id] of before) if (!now.has(file) && !answers.some(({ what }) => what === "delete" || what === "rename" || what === "undo" || what === "again")) find(`${path.basename(file)} ${id.slice(0, 6)} is gone. ${told_}`);
	for (const { what, answer } of answers) if (answer.status === 500 && !trouble) find(`${what} answered 500 ${answer.json?.error}. ${told_}`);
	for (const name of fs.readdirSync(folder)) if (name.startsWith(".")) { count(`left behind: ${name.replace(/[0-9a-f]{8,}/g, "X")}`); fs.rmSync(path.join(folder, name), { recursive: true }); }
}
console.log(`seed ${seed} ${mode}: ${step} steps, ${restarts} new starts`, JSON.stringify(did));
for (const [words, times] of [...said].sort((a, b) => b[1] - a[1])) console.log("SAID", times, words.slice(0, 200));
for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 400)))) if (!line.startsWith("STALL")) console.log("LOG", line);
for (const one of finds) console.log("FIND", one.slice(0, 1_500));
await server.stop();
model.close();
if (finds.length === 0) fs.rmSync(home, { recursive: true, force: true }); else console.log("home kept:", home);
process.exit(0);
