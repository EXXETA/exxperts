// Files changed beside the chat by several hands at once, in a room's folder and among its chat files: saves over the
// version there now or over an older one, a new name, away and back again, back to an earlier version, and another program
// saving the same file. This script knows what must be on the disk and among the earlier versions, and compares after each step.
//
//   npx tsx scripts/fuzz/odd-saves.ts [seed] [seconds] [plain, kill, full, once, folder or disk]
//
// "kill" ends the server at one of its writes, "full" leaves no room on the disk from one of them on, "once" fails one of
// them (odd-trouble-preload.mjs), "disk" fills a real small disk (Linux, as root), "folder" puts a folder or a link where a file or the room's own data stood.
//
// What counts as a find: a save that was taken and is nowhere, one that was refused and is in the file, a file that is
// gone, torn or there twice, an earlier version gone or of other bytes than its name says, a save over the newest version
// refused without any trouble, an answer of 500 without a reason a person can read, and the server ending by itself.
import { execFileSync } from "node:child_process";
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
const mount = path.join(os.tmpdir(), `exxperts-odd-saves-${mode}-${seed}`);
if (mode === "disk") { fs.mkdirSync(mount, { recursive: true }); execFileSync("mount", ["-t", "tmpfs", "-o", "size=160m", "tmpfs", mount]); process.once("exit", () => execFileSync("umount", ["-l", mount])); }
const home = copyFuzzHome(made, mode === "disk" ? path.join(mount, "home") : mount, model.port);
const filler = path.join(mount, "filler");
const fill = (leave: number) => { const space = fs.statfsSync(mount), file = fs.openSync(filler, "a"); try { for (let left = space.bavail * space.bsize - leave; left > 0; left -= 1_048_576) fs.writeSync(file, Buffer.alloc(Math.min(left, 1_048_576), 1)); } catch { /* full */ } finally { fs.closeSync(file); } };
const agents = path.join(home, ".exxperts", "app", "personalized-agents");
Object.assign(process.env, { HOME: home, EXXPERTS_LOGIN_HOME: home, EXXETA_PERSISTENT_AGENTS_ROOT: agents });
const store = await import("../../src/persistent-room-workspace-policy.js");
const room = fs.readdirSync(agents).filter((name) => fs.existsSync(path.join(agents, name, "agent.json"))).sort()[0]!;
const folder = path.join(home, "Odd Folder"), shelf = path.join(agents, room, "files"), versionsDir = path.join(agents, room, "runtime", "file-versions");
fs.mkdirSync(folder);
fs.mkdirSync(shelf, { recursive: true });
store.writePersistentRoomDefaultCapabilityPolicy(store.createPersistentRoomDefaultCapabilityPolicy({ agentId: room, repoRoot: path.resolve(import.meta.dirname, "../../../.."), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Odd Folder", source: "manual" }));
const troubleFile = path.join(os.tmpdir(), `odd-trouble-${mode}-${seed}.json`);
fs.rmSync(troubleFile, { force: true });
fs.rmSync(`${troubleFile}.log`, { force: true });
const server = await startFuzzServer(home, { ODD_TROUBLE_FILE: troubleFile, ODD_TROUBLE_ROOT: home, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(path.join(import.meta.dirname, "odd-trouble-preload.mjs")).href}`.trim() });

const idOf = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex");
const short = (id: string | null | undefined): string => (id ? id.slice(0, 6) : String(id));
const finds: string[] = [], did: Record<string, number> = {}, said = new Map<string, number>();
const count = (what: string) => { did[what] = (did[what] ?? 0) + 1; };
let step = 0, trouble = "";
const bentBy = () => trouble !== "";
const find = (what: string) => { const words = `step ${step} (${trouble}): ${what}`; finds.push(words); console.log("found:", words.slice(0, 700)); };

interface Kept { id: string; editing?: string }
interface One { where: "folder" | "chat"; ext: string; name: string; there: boolean; token?: string; id: string; versions: Kept[]; known: string[]; /** Since when its versions can't be told: a token or a name that went. */ loose?: boolean }
const contents = new Map<string, Buffer>();
const keep = (bytes: Buffer): string => { const id = idOf(bytes); contents.set(id, bytes); return id; };
const before = new Set(fs.readdirSync(shelf).filter((name) => !name.startsWith(".")));
const GOES = ["0123456789abcdef", "fedcba9876543210", "00000000000000aa"];
let marks = 0;
function madeUp(random: Random, over?: Buffer): Buffer {
	const mark = `mark${(marks += 1)}x${seed}`;
	return Buffer.from(random.chance(0.05) && over ? "" : `${mark} é 👍\n`.repeat(random.pick([1, 1, 30, 3_000, 15_000])));
}
const KINDS = ["md", "txt"];
const at = `/api/persistent-agents/${room}`, LOCAL = { "x-exxperts-local-action": "folder-files" };
interface Answer { status: number; json: any; bytes: Buffer }
async function ask(method: string, route: string, body?: unknown): Promise<Answer> {
	try {
		const answer = await fetch(`${server.baseUrl}${at}${route}`, { method, headers: { "X-Exxperts-Auth": "exxperts-smoke-pinned-auth-token", ...LOCAL, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(40_000) });
		const bytes = Buffer.from(await answer.arrayBuffer());
		let json: any = null;
		try { json = JSON.parse(bytes.toString("utf8")); } catch { /* bytes */ }
		if (answer.status >= 400) { const words = `${method} ${route.replace(/\/files\/[^/?]+/, "/files/:name").replace(/\?.*/, "")} ${answer.status} ${json?.code ?? ""} ${json?.error}`; said.set(words, (said.get(words) ?? 0) + 1); }
		return { status: answer.status, json, bytes };
	} catch { return { status: 0, json: null, bytes: Buffer.alloc(0) }; }
}
const own = (one: One, rest: string, name = one.name) => (one.where === "chat" ? `/files/${encodeURIComponent(name)}/${rest}` : `/folder/${rest}`);
const placeOf = (one: One, name = one.name) => path.join(one.where === "chat" ? shelf : folder, name);

type Op = { kind: "save" | "aside" | "back" | "rename" | "delete" | "undo" | "look"; from?: string; to?: string; editing?: string; seen?: string; newName?: string; name: string; token?: string; answer?: Answer };
const NAMES = (random: Random, ext: string) => `${random.pick(["Plan", "Notes 2026", "Zoe\u0308 cafe\u0301", "a".repeat(200), "Plan", "Übersicht", "x.y", "with  two", "# 100%"])} ${random.int(30)}.${ext}`;

async function run(one: One, op: Op): Promise<void> {
	const query = (more: Record<string, string>) => `?${new URLSearchParams({ ...(one.where === "folder" ? { path: placeOf(one, op.name) } : {}), ...more })}`;
	const body = (more: Record<string, unknown>) => ({ ...(one.where === "folder" ? { path: placeOf(one, op.name) } : {}), ...more });
	if (op.kind === "save" || op.kind === "aside") {
		const bytes = contents.get(op.to!)!, aside = op.kind === "aside";
		op.answer = await ask("POST", own(one, "text", op.name), body({ from: op.from, text: bytes.toString("utf8"), editing: op.editing, aside }));
	} else if (op.kind === "back") op.answer = await ask("POST", own(one, "version", op.name), body({ version: op.to, ...(op.seen ? { seen: op.seen } : {}) }));
	else if (op.kind === "rename") op.answer = await ask("POST", own(one, "rename", op.name), body({ newName: op.newName }));
	else if (op.kind === "delete") op.answer = await ask("POST", own(one, "delete", op.name), body({}));
	else if (op.kind === "undo") op.answer = one.where === "chat" ? await ask("POST", own(one, "delete/undo", op.name), { token: op.token }) : await ask("POST", "/folder/deleted", { token: op.token, action: "put back" });
	else { op.answer = await ask("GET", own(one, "text", op.name) + query({})); if (op.answer.status === 200 && !contents.has(idOf(Buffer.from(op.answer.json.text)))) find(`a look at ${op.name} gave a text nobody wrote: ${op.answer.json.text.length} letters`); }
	count(`${op.kind} ${op.answer.status}`);
}

/** Every way the taken ones (and any of the unanswered) can have gone one after the other: where the file is then, what it holds, and its versions. */
type State = Pick<One, "name" | "there" | "token" | "id" | "versions">;
function push(versions: Kept[], id: string, editing?: string): void { if (versions.at(-1)?.id !== id) versions.push({ id, ...(editing ? { editing } : {}) }); }
function after(state: State, op: Op, sure: boolean): State | null {
	const versions = state.versions.map((each) => ({ ...each })), answer = op.answer?.json;
	if (op.kind === "undo") return state.there || state.token !== op.token ? null : { ...state, there: true, token: undefined, name: sure ? answer.name : op.name };
	if (!state.there || state.name !== op.name) return null;
	if (op.kind === "save") {
		if (state.id === op.to) return { ...state };
		if (state.id !== op.from) return null;
		const last = versions.at(-1);
		if (last?.editing === op.editing && last?.id === state.id) versions.pop(); else push(versions, state.id);
		push(versions, op.to!, op.editing);
		if (versions.at(-1)!.id === op.to) versions.at(-1)!.editing = op.editing;
		return { ...state, id: op.to!, versions: sure && answer.kept === false ? state.versions : versions };
	}
	if (op.kind === "aside") { if (sure && answer.version !== state.id) return null; if (op.to !== state.id && !(sure && answer.kept === false)) { push(versions, op.to!); push(versions, state.id); } return { ...state, versions }; }
	if (op.kind === "back") { if (sure && answer.from !== state.id || op.seen && op.seen !== state.id) return null; push(versions, state.id); push(versions, op.to!); return { ...state, id: op.to!, versions }; }
	if (op.kind === "rename") return { ...state, name: sure ? answer.name : op.newName! };
	if (op.kind === "delete") return { ...state, there: false, token: sure ? answer.token : "?" };
	return null;
}
function orders(state: State, sure: Op[], open: Op[], found: State[] = []): State[] {
	if (sure.length === 0) found.push(state);
	if (found.length > 3_000) return found;
	sure.forEach((op, i) => { const next = after(state, op, true); if (next) orders(next, sure.filter((_, k) => k !== i), open, found); });
	open.forEach((op, i) => { const next = after(state, op, false); if (next) orders(next, sure, open.filter((_, k) => k !== i), found); });
	return found;
}

const all: One[] = [];
let files = 0;
async function newOne(random: Random): Promise<One> {
	const ext = random.pick(KINDS), where = random.pick(["folder", "chat"] as const), id = keep(madeUp(random));
	const one: One = { where, ext, name: `File ${(files += 1)}.${ext}`, there: true, id, versions: [], known: [id] };
	fs.writeFileSync(placeOf(one), contents.get(id)!);
	all.push(one);
	return one;
}

const hex = (bytes: Buffer | null) => (bytes === null ? "nothing" : `${short(idOf(bytes))} (${bytes.length})`);
const reads = (file: string): Buffer | null => { try { return fs.lstatSync(file).isFile() ? fs.readFileSync(file) : null; } catch { return null; } };
let lost = 0;
/** Everything on the disk against what should be there. */
async function compare(one: One, ops: Op[], hurt: boolean): Promise<void> {
	const began = one.id;
	const taken = (op: Op) => op.answer!.status === 200, sure = ops.filter((op) => op.kind !== "look" && taken(op)), open = ops.filter((op) => op.kind !== "look" && !taken(op) && (op.answer!.status === 0 || hurt && (op.answer!.status >= 500 || ["no_space", "not_kept", "not_readable"].includes(op.answer!.json?.code) || op.answer!.status === 400)));
	const told = `${one.where} ${one.name.slice(0, 40)} from ${short(one.id)}: ${ops.map((op) => `${op.kind}${op.from ? ` ${short(op.from)}` : ""}${op.to ? `>${short(op.to)}` : ""}${op.newName ? `>${op.newName.slice(0, 30)}` : ""}=${op.answer!.status}${op.answer!.json?.code ? `/${op.answer!.json.code}` : op.answer!.json?.error ? `/${op.answer!.json.error.slice(0, 60)}` : ""}`).join(", ")}`;
	story(step, trouble, told);
	const ways = orders({ name: one.name, there: one.there, token: one.token, id: one.id, versions: one.versions }, sure, open);
	if (ways.length === 0) { find(`no order explains what was taken. ${told}`); lost += 1; one.loose = true; }
	// What a cut save left is finished as the room is next asked anything.
	const names = [...new Set([one.name, ...ops.map((op) => op.newName ?? op.name), ...ops.map((op) => op.answer?.json?.name).filter((name): name is string => typeof name === "string"), ...ways.map((way) => way.name)])];
	const at_ = names.map((name) => ({ name, bytes: reads(placeOf(one, name)) })).filter((each) => each.bytes !== null && !all.some((other) => other !== one && other.there && other.where === one.where && other.name === each.name));
	const waits = one.where === "folder" ? ((await ask("GET", "/folder/deleted")).json?.files ?? []) as Array<{ token: string; name: string }> : [];
	const matches = ways.filter((way) => (way.there ? at_.length === 1 && at_[0]!.name.normalize() === way.name.normalize() && idOf(at_[0]!.bytes!) === way.id : at_.length === 0));
	if (ways.length > 0 && matches.length === 0) {
		const torn = at_.filter((each) => !contents.has(idOf(each.bytes!)));
		find(`${torn.length ? `TORN ${hex(torn[0]!.bytes)}: ` : ""}the disk holds ${at_.map((each) => `${each.name.slice(0, 40)} ${hex(each.bytes)}`).join(", ") || "nothing"}, expected ${[...new Set(ways.map((way) => (way.there ? `${way.name.slice(0, 40)} ${short(way.id)}` : `deleted ${short(way.id)}`)))].slice(0, 5).join(" or ")}. ${told}`);
	}
	const way = matches[0];
	if (!way) { // Go on with what is there.
		if (at_.length > 0) Object.assign(one, { name: at_[0]!.name, there: true, id: keep(at_[0]!.bytes!) }); else all.splice(all.indexOf(one), 1);
		one.loose = true; one.versions = [];
		return;
	}
	Object.assign(one, { name: way.name, there: way.there, token: way.token, id: way.id });
	if (at_.length === 1) one.name = at_[0]!.name;
	if (!one.there && one.token === "?") {
		if (one.where === "chat") { all.splice(all.indexOf(one), 1); return; }
		const mine = waits.find((each) => !all.some((other) => other.token === each.token) && each.name === one.name);
		if (!mine) { find(`the file went and is not among the deleted ones. ${told}`); all.splice(all.indexOf(one), 1); return; }
		one.token = mine.token;
	}
	if (!one.there) {
		const holding = one.where === "folder" ? path.join(versionsDir, "deleted", one.token!, "file") : null;
		const bytes = holding ? reads(holding) : null;
		if (holding && (bytes === null || idOf(bytes) !== one.id)) find(`the deleted file waits as ${hex(bytes)}, not ${short(one.id)}. ${told}`);
	}
	// The earlier versions: each that any possible order asks for must be there, whole.
	const needed = matches.map(({ versions }) => versions).reduce((least, versions) => { const here = new Set(versions.map((each) => each.id)); return least.filter((each) => here.has(each.id)); }, matches[0]!.versions);
	one.versions = matches.find((each) => each.there === way.there)!.versions;
	if (one.there && !one.loose) {
		const listed = await ask("GET", own(one, "versions") + (one.where === "folder" ? `?${new URLSearchParams({ path: placeOf(one) })}` : ""));
		const ids = new Set(((listed.json?.versions ?? []) as Kept[]).map((each) => each.id));
		const gone = needed.filter((each) => !ids.has(each.id) && !(open.length > 0 && matches.length > 1 && false));
		if (listed.status !== 200) find(`the list of versions answered ${listed.status} ${listed.json?.error}. ${told}`);
		else if (gone.length > 0) { if (bentBy() && ops.some((op) => op.kind === "rename")) { count(`renamed without its versions: ${one.where}, told ${ops.find((op) => op.kind === "rename")!.answer!.status} ${ops.find((op) => op.kind === "rename")!.answer!.json?.error ?? ""}`); one.versions = []; } else find(`earlier versions are gone: ${gone.map((each) => short(each.id)).join(", ")} of ${needed.length}, listed ${[...ids].map(short).join(" ")}. ${told}`); one.versions = one.versions.filter((each) => ids.has(each.id)); }
		else for (const id of [...ids].slice(-3)) {
			const version = await ask("GET", own(one, "version") + `?${new URLSearchParams({ ...(one.where === "folder" ? { path: placeOf(one) } : {}), version: id })}`);
			if (version.status !== 200 || idOf(version.bytes) !== id) find(`the version ${short(id)} is ${version.status} ${hex(version.bytes)} ${version.json?.error ?? ""}. ${told}`);
			else contents.set(id, version.bytes);
		}
		one.known = [...new Set([...one.known.slice(-6), ...ids, one.id])].filter((id) => contents.has(id));
	}
	// Without any trouble, a save over the newest version by one hand alone is taken.
	if (!hurt && ops.length === 1 && ops[0]!.kind === "save" && ops[0]!.from === began && !taken(ops[0]!)) find(`refused though nothing had changed. ${told}`);
}

const until = Date.now() + Number(seconds) * 1_000;
let restarts = 0;
while (Date.now() < until && finds.length < 15) {
	step += 1;
	trouble = "";
	const random = seeded(`${seed}/saves/${step}`);
	while (all.length < 8) await newOne(random);
	const one = random.pick(all), ops: Op[] = [], hands = random.pick([1, 1, 2, 2, 3, 4]);
	const now = one.id;
	if (!one.there) for (let k = 0; k < Math.min(2, hands); k += 1) ops.push({ kind: "undo", name: one.name, token: one.token });
	else for (let k = 0; k < hands; k += 1) {
		const kind = random.pick(["save", "save", "save", "save", "save", "back", "rename", "delete", "aside", "look"] as const);
		const from = random.chance(0.8) ? now : random.pick(one.known);
		if (kind === "save" || kind === "aside") ops.push({ kind, name: one.name, from, to: keep(madeUp(random, contents.get(from))), editing: random.pick(GOES) });
		else if (kind === "back" && one.versions.length > 1) ops.push({ kind, name: one.name, to: random.pick(one.versions).id, ...(random.chance(0.6) ? { seen: random.chance(0.8) ? now : random.pick(one.known) } : {}) });
		else if (kind === "rename") ops.push({ kind, name: one.name, newName: random.chance(0.2) ? random.pick(all).name.replace(/\.\w+$/, `.${one.ext}`) : NAMES(random, one.ext) });
		else if (kind === "delete" && random.chance(0.5)) ops.push({ kind, name: one.name });
		else ops.push({ kind: "look", name: one.name });
	}
	if (ops.length === 0) continue;
	// Another program saves in between, alone.
	if (one.there && random.chance(0.08)) { const id = keep(madeUp(random)); fs.writeFileSync(placeOf(one), contents.get(id)!); one.id = id; one.known.push(id); if (one.versions.length) one.versions = [...one.versions]; count("another program saved"); }
	const hurt = !["plain", "folder", "disk"].includes(mode) && random.chance(0.7);
	if (hurt) {
		const what = { id: `${step}`, after: random.int(mode === "kill" ? 14 * ops.length : 16), how: mode, part: random.pick([0, 0.3, 0.9]), code: random.pick(["EACCES", "EIO", "EBUSY", "EPERM", "EMFILE"]) };
		trouble = `${mode} after ${what.after}, ${what.part}${mode === "once" ? ` ${what.code}` : ""}`;
		fs.writeFileSync(troubleFile, JSON.stringify(what));
	}
	let undoIt = () => {};
	if (mode === "disk" && random.chance(0.7)) { const leave = random.pick([0, 0, 4_096, 60_000, 400_000, 17_000_000]); trouble = `a disk with ${leave} left`; fill(leave); undoIt = () => fs.rmSync(filler, { force: true }); }
	if (mode === "folder" && random.chance(0.5)) {
		const [what, place] = random.pick([["the file", placeOf(one)], ["the list of versions", path.join(versionsDir, "index.json")], ["the versions' bytes", path.join(versionsDir, "bytes")], ["the notes of cut saves", path.join(agents, room, "runtime", "file-saving")], ["the deleted ones", path.join(versionsDir, "deleted")]] as const);
		if (fs.existsSync(place)) {
			const aside = `${home}/aside-${step}`, how = what === "the file" ? random.pick(["a folder", "a link", "locked"] as const) : "locked" as const; // What is put in place of the versions goes again with what was kept in it.
			trouble = `${how} for ${what}`;
			if (how === "locked") { execFileSync("chattr", ["+i", place]); undoIt = () => execFileSync("chattr", ["-i", place]); }
			else {
				fs.renameSync(place, aside);
				if (how === "a folder") fs.mkdirSync(place); else fs.symlinkSync(aside, place);
				undoIt = () => { fs.rmSync(place, { recursive: true, force: true }); fs.renameSync(aside, place); };
			}
		}
	}
	const bent = trouble !== "";
	await Promise.all(ops.map((op) => run(one, op)));
	const fired = fs.existsSync(`${troubleFile}.log`) ? fs.readFileSync(`${troubleFile}.log`, "utf8").trim().split("\n").at(-1)! : "";
	if (hurt && fired.startsWith(`${step} `)) trouble += ` at ${fired.slice(0, 160)}`;
	fs.rmSync(troubleFile, { force: true });
	undoIt();
	// The end of a process is told a moment after its answers stop.
	for (let k = 0; k < 20 && server.alive() && ops.some((op) => op.answer!.status === 0); k += 1) await new Promise((resolve) => setTimeout(resolve, 50));
	if (!server.alive()) {
		if (mode !== "kill") find(`THE SERVER ENDED ${server.log().slice(-1_200)}`);
		restarts += 1;
		try { await server.start(); } catch (error) { find(`it doesn't start again: ${String(error).slice(0, 800)}`); break; }
	}
	for (const op of ops) if (op.answer!.status === 500 && !bent) find(`${op.kind} answered 500 ${op.answer!.json?.error}`);
	for (const op of ops) if (op.answer!.status >= 400 && !op.answer!.json?.error) find(`${op.kind} was refused without a word: ${op.answer!.status}`);
	// Asking the room anything finishes what was cut.
	await ask("GET", "/folder");
	// Read for a change, it is finished at once; the room looks again by itself after a minute.
	if (bent && one.where === "folder") for (const name of new Set([one.name, ...ops.map((op) => op.newName ?? op.name)])) if (fs.existsSync(placeOf(one, name))) await ask("GET", `/folder/text?${new URLSearchParams({ path: placeOf(one, name) })}`);
	await compare(one, ops, bent);
	// Nothing else moved.
	if (step % 5 === 0 || bent) for (const other of all) if (other !== one && other.there) { const bytes = reads(placeOf(other)); if (bytes === null || idOf(bytes) !== other.id) { find(`${other.where} ${other.name}, not touched, holds ${hex(bytes)}, not ${short(other.id)}`); other.id = bytes ? keep(bytes) : other.id; other.there = bytes !== null; } }
	const strangers = [...fs.readdirSync(folder).map((name) => ["folder", name] as const), ...fs.readdirSync(shelf).filter((name) => !before.has(name)).map((name) => ["chat", name] as const)].filter(([where, name]) => !all.some((each) => each.there && each.where === where && each.name === name));
	for (const [where, name] of strangers) { const what = `${where} holds ${name.slice(0, 60)}, which nobody made there (${hex(reads(path.join(where === "chat" ? shelf : folder, name)))})`; if (!name.startsWith(".")) find(what); else if (!before.has(name)) { before.add(name); count(`left behind: ${where} ${name.replace(/[0-9a-f]{8,}/g, "X")}`); } if (!name.startsWith(".")) fs.rmSync(path.join(where === "chat" ? shelf : folder, name), { recursive: true }); }
	if (all.length > 7 && random.chance(0.1)) { const gone = all.shift()!; fs.rmSync(placeOf(gone), { force: true }); }
}
console.log(`seed ${seed} ${mode}: ${step} steps, ${restarts} new starts`, JSON.stringify(did));
if (fs.existsSync(`${troubleFile}.log`)) { const places = new Map<string, number>(); for (const line of fs.readFileSync(`${troubleFile}.log`, "utf8").trim().split("\n")) { const key = line.replace(/^\d+ /, "").replace(/[0-9a-f]{12,}/g, "X").replace(/(files|Odd Folder)\/[^/]*$/, "$1/one"); places.set(key, (places.get(key) ?? 0) + 1); } console.log("trouble at", JSON.stringify(Object.fromEntries(places))); }
for (const [words, times] of [...said].sort((a, b) => b[1] - a[1])) console.log("SAID", times, words.slice(0, 220));
for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 400)))) if (!line.startsWith("STALL ")) console.log("LOG", line);
for (const one of finds) console.log("FIND", one.slice(0, 1_500));
await server.stop();
model.close();
if (finds.length === 0) fs.rmSync(home, { recursive: true, force: true }); else console.log("home kept:", home);
process.exit(0);
