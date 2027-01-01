// What the Workspace tab reads: the record of a room's commands, and its route.
//
// Real commands go through the room's own tool, in a conversation of a real
// room. Each shows while it runs, with what it printed so far, then with how it
// ended: finished, failed, stopped or at its time limit. What never ran leaves
// nothing: a command declined, or asked for while commands are off. The file is
// the person's alone, holds the last commands and the end of what they printed,
// and goes with its conversation and its room. The route answers the app's own
// page at the computer and nothing else.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { CommandBox } from "../src/room-command-tool.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

if (process.platform === "win32") {
	console.log("room computer smoke skipped (its commands are written for bash)");
	process.exit(0);
}
const home = fs.realpathSync(os.homedir());
if (!path.basename(home).startsWith("exxperts-smoke-home-")) {
	console.error(`room computer smoke refused: ${home} is not a throwaway smoke home. Run it with: npm run smokes -- room-computer-smoke`);
	process.exit(1);
}
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

const agents = await import("../src/persistent-agents.js");
const policies = await import("../src/persistent-room-workspace-policy.js");
const alsoAllowed = await import("../src/room-box/also-allowed.js");
const { createRoomCommandTools } = await import("../src/room-command-tool.js");
const { asPrinted, forgetRoomRuns, readRoomRuns } = await import("../src/room-ran.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
await import("../src/room-computer-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
// A paired device, as the tunnel's check marks one.
app.addHook("onRequest", async (req) => {
	if (req.headers["x-smoke-device"]) (req as any).exxRemoteDevice = { id: "smoke-device", capability: "full" };
});

const waitUntil = waitEvery(25);
const row = (text: string) => console.log(`✓ ${text}`);
const folder = path.join(home, "Harbour report");
fs.mkdirSync(folder, { recursive: true });
const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
function newRoom(name: string): string {
	const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId);
	policies.writePersistentRoomDefaultCapabilityPolicy(policies.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot, root: folder, workspaceAccessMode: "localFiles", displayLabel: name, source: "manual" }));
	return roomId;
}
const placeOf = (roomId: string) => policies.persistentAgentRootPath(roomId);
const recordOf = (roomId: string) => path.join(placeOf(roomId), "runtime", "commands-ran.json");
/** What a tool call is handed of its session: where the conversation is kept. */
const within = (roomId: string, conversation: string) => ({ sessionManager: { getSessionFile: () => path.join(placeOf(roomId), "runtime", "pi-sessions", `${conversation}.2030.jsonl`) } });
/** The conversation as the app keeps it: without its record, what ran in it goes. */
const keepConversation = (roomId: string, conversation: string) => {
	const threads = path.join(placeOf(roomId), "runtime", "threads");
	fs.mkdirSync(threads, { recursive: true });
	fs.writeFileSync(path.join(threads, `${conversation}.json`), JSON.stringify({ threadId: conversation, messages: [] }));
};

const roomId = newRoom("Harbour");
fs.mkdirSync(path.join(placeOf(roomId), "runtime"), { recursive: true });
keepConversation(roomId, "talk-a");
keepConversation(roomId, "talk-b");
let calls = 0;
type Params = { command: string; doing?: string; timeout?: number };
const { tools } = createRoomCommandTools(folder);
const run = (params: Params, options: { conversation?: string; signal?: AbortSignal; room?: string; tool?: any } = {}): Promise<unknown> =>
	(options.tool ?? tools[0]).execute(`call-${++calls}`, params, options.signal, undefined, within(options.room ?? roomId, options.conversation ?? "talk-a") as any);
const newest = () => readRoomRuns(roomId)[0];

// ── While it runs, and once it ended ──
const going = run({ command: "echo one; while [ ! -e go ]; do sleep 0.05; done; echo two; cp go made.txt" });
await waitUntil(() => newest()?.output === "one", "the running command shows what it printed");
assert.deepEqual([newest().outcome, newest().endedAt, newest().conversationId, newest().held], ["running", undefined, "talk-a", "nothing"]);
assert.equal(JSON.parse(fs.readFileSync(recordOf(roomId), "utf8")).runs[0].outcome, "running", "written as it starts");
fs.writeFileSync(path.join(folder, "go"), "");
await going;
assert.deepEqual([newest().outcome, newest().output, newest().exitCode, newest().made?.map((file) => file.path)], ["done", "one\ntwo", undefined, ["made.txt"]]);
assert.ok(newest().endedAt! >= newest().startedAt);
assert.equal(fs.statSync(recordOf(roomId)).mode & 0o777, 0o600);
row("a command shows while it runs with its output, then as finished with the file it made");

await assert.rejects(run({ command: "echo no such berth >&2; exit 3" }));
assert.deepEqual([newest().outcome, newest().exitCode, newest().output], ["failed", 3, "no such berth"]);
await assert.rejects(run({ command: "echo slow; sleep 30", timeout: 1 }));
assert.deepEqual([newest().outcome, newest().timeLimit, newest().output], ["failed", 1, "slow"]);
const stop = new AbortController();
const stopped = assert.rejects(run({ command: "echo begun; sleep 30" }, { signal: stop.signal }));
await waitUntil(() => newest().output === "begun", "the command to stop runs");
stop.abort();
await stopped;
assert.deepEqual([newest().outcome, newest().exitCode, newest().timeLimit], ["stopped", undefined, undefined]);
row("a failed one says its exit code, one at its time limit the limit, and a stopped one that it was stopped");

// ── Two at once are two entries, each with its own output ──
await Promise.all([run({ command: "echo left; sleep 0.2; echo left" }), run({ command: "echo right; sleep 0.2; echo right" })]);
assert.deepEqual(readRoomRuns(roomId).slice(0, 2).map((each) => each.output).sort(), ["left\nleft", "right\nright"]);
row("two commands at once keep their own output");

// ── What never ran ──
const before = readRoomRuns(roomId).length;
const off = createRoomCommandTools(folder, undefined, () => "Commands are off in this room.");
await run({ command: "echo off" }, { tool: off.tools[0] }).catch(() => {});
let says = false;
const questions = { canAsk: () => true, askSite: async () => ({ choice: "decline", answeredBy: "computer" }), closeSiteCards: () => {}, askOutside: async () => says } as any;
// A stand-in for the room's protection: the page's smoke runs the real one.
const temp = fs.mkdtempSync(path.join(home, "spill-"));
const box: CommandBox = { privateTemp: async () => temp, noteSpill: () => {}, readsSpills: () => true, operations: () => ({ exec: async (_command, _cwd, options) => { options.onData(Buffer.from("held\n")); return { exitCode: 0 }; } }) };
const boxed = createRoomCommandTools(folder, { box, outside: { questions, setOffered: () => {} } }).tools;
const outside = boxed.find((tool) => tool.name === "run_outside_box")!;
await run({ command: "echo outside", reason: "smoke" } as Params, { tool: outside }).catch(() => {});
assert.equal(readRoomRuns(roomId).length, before);
says = true;
await run({ command: "echo outside", reason: "smoke" } as Params, { tool: outside });
assert.deepEqual([readRoomRuns(roomId).length, newest().outcome, newest().held, newest().output], [before + 1, "done", "outside", "outside"]);
await run({ command: "echo held", doing: "Adding up the offer" }, { tool: boxed.find((tool) => tool.name === "bash") });
assert.deepEqual([newest().held, newest().output, newest().doing], ["room", "held", "Adding up the offer"]);
row("a declined command and one with commands off leave nothing; one let outside says so");

// ── What is kept ──
assert.equal(asPrinted("\u001b[32mgreen\u001b[0m\r\n10%\r50%\r100%\r\nend\u0007"), "green\n100%\nend");
await run({ command: `: ${"x".repeat(5_000)}; for n in $(seq 1 3000); do echo "line $n"; done` });
assert.deepEqual([newest().command.length, newest().commandCut, newest().outputCut], [4_000, true, true]);
assert.ok(newest().output.length <= 6_000 && newest().output.startsWith("line ") && newest().output.endsWith("line 3000"));
for (let n = 0; n < 62; n += 1) await run({ command: `echo ${n}` }, { conversation: "talk-b" });
assert.deepEqual([readRoomRuns(roomId).length, newest().output], [60, "61"]);
row("the last 60 are kept, each with the end of its output and no colour codes");

// ── The app closed while one ran ──
const file = JSON.parse(fs.readFileSync(recordOf(roomId), "utf8"));
file.runs.push({ id: "cut", conversationId: "talk-a", command: "sleep 900", startedAt: Date.now(), outcome: "running", output: "", held: "nothing" });
fs.writeFileSync(recordOf(roomId), JSON.stringify(file));
assert.deepEqual([newest().id, newest().outcome, newest().cutOff], ["cut", "stopped", true]);
row("one the app's end cut off never shows as running");

// ── The route ──
const ask = async (headers: Record<string, string> = {}, of = roomId) => {
	const answer = await app.inject({ method: "GET", url: `/api/persistent-agents/${of}/computer`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "x-exxperts-local-action": "folder-files", ...headers } });
	return { status: answer.statusCode, body: JSON.parse(answer.body) };
};
const { status, body } = await ask();
assert.deepEqual([status, body.folder, body.runs[0].id], [200, { state: "open", own: false, name: "Harbour report", path: folder, canChange: true }, "cut"]);
assert.deepEqual(body.allowed, { folders: [], sites: [] });
const berths = path.join(home, "Many berths");
fs.mkdirSync(berths);
alsoAllowed.addAlsoAllowedFolder(roomId, fs.realpathSync(berths), "read");
alsoAllowed.addAlsoAllowedSite(roomId, "harbour.example", 443);
assert.deepEqual((await ask()).body.allowed, { folders: [{ name: "Many berths", path: fs.realpathSync(berths), access: "read" }], sites: [{ host: "harbour.example", port: 443 }] }, "what the person allowed besides, as the room's list has it");
alsoAllowed.removeAlsoAllowedEntry(roomId, { host: "harbour.example", port: 443 });
assert.deepEqual((await ask()).body.allowed.sites, [], "and at once without what they took back");
for (const [what, headers] of Object.entries<Record<string, string>>({ "a paired device": { "x-smoke-device": "full" }, "no mark of the page": { "x-exxperts-local-action": "" }, "another site": { origin: "https://example.org" } })) {
	const refused = await ask(headers);
	assert.deepEqual([refused.status, Object.keys(refused.body).sort()], [403, ["code", "error"]], what);
}
assert.equal((await ask({}, "no-such-room")).status, 404);
row("the route answers the app's own page, and no device, other site or unknown room");

// ── The Linux computer, said as a command would find it (its files are empty ones here, and nothing is started) ──
const { linuxStands } = await import("../src/room-linux/room-linux.js");
const { goOnGettingLinux, linuxComputerFor, linuxComputerOffered, linuxDownload, takeRoomLinux } = await import("../src/room-linux/linux-store.js");
const { forgetRoomLinux } = await import("../src/room-linux/room-linux.js");
const { productAppStatePath } = await import("../../../pi-package/product-state-paths.js");
const reach = (of: string) => ({ folder: of, canChangeFiles: true, alsoAllowed: [], skillFolders: [] });
process.env.EXXPERTS_LINUX_COMPUTER = "qemu";
if (linuxComputerOffered()) {
	const download = linuxDownload();
	assert.ok(download.state === "absent" && download.downloadBytes > 50e6);
	assert.deepEqual(linuxStands("berths", reach(berths)), { is: "offered", downloadBytes: download.downloadBytes });
	const project = path.join(home, "A project");
	fs.mkdirSync(path.join(project, ".git"), { recursive: true });
	assert.equal(linuxStands("project", reach(project))?.is, "cannot", "a room whose folder can't be used there isn't offered one");
	const store = productAppStatePath("linux-computer");
	fs.mkdirSync(path.join(store, "made-abc"), { recursive: true });
	for (const name of ["disk", "kernel", "vfkit"]) fs.writeFileSync(path.join(store, "made-abc", name), "");
	fs.writeFileSync(path.join(store, "choice.json"), JSON.stringify({ on: true, made: "abc" }));
	// The one switch of before gave one to them all. The next start gives each room there was its own choice, and a new room works on this computer.
	const [had, wasBack, hadToo] = [newRoom("Had one"), newRoom("Was back"), newRoom("Had one too")];
	takeRoomLinux(wasBack);
	const choiceIn = (roomId: string) => path.join(placeOf(roomId), "runtime", "linux-computer.json");
	const back = fs.readFileSync(choiceIn(wasBack), "utf8"), switchOn = fs.readFileSync(path.join(store, "choice.json"), "utf8");
	const standing = () => [had, wasBack, hadToo].map((each) => linuxStands(each, reach(berths))?.is);
	// Stopped before each of its writes in turn, as by a power cut: every room stands as it did, and the next start finishes.
	const { renameSync } = fs;
	let writes = 0;
	for (let stopAt = 0, finished = false; !finished; stopAt += 1) {
		for (const each of fs.readdirSync(path.dirname(placeOf(had)))) if (each !== wasBack) fs.rmSync(choiceIn(each), { force: true });
		fs.writeFileSync(path.join(store, "choice.json"), switchOn);
		writes = 0;
		let warned = 0;
		fs.renameSync = (...places) => {
			if (writes === stopAt) throw new Error("stopped here");
			writes += 1;
			renameSync(...places);
		};
		try {
			goOnGettingLinux(() => { warned += 1; });
		} finally {
			fs.renameSync = renameSync;
		}
		finished = warned === 0;
		assert.deepEqual(standing(), ["used", "offered", "used"], `stopped before write ${stopAt + 1}`);
		assert.equal((JSON.parse(fs.readFileSync(path.join(store, "choice.json"), "utf8")) as { on: boolean }).on, !finished, "the old switch goes last");
		goOnGettingLinux(() => assert.fail("the next start finishes it"));
		assert.deepEqual(standing(), ["used", "offered", "used"]);
		assert.equal((JSON.parse(fs.readFileSync(path.join(store, "choice.json"), "utf8")) as { on: boolean }).on, false);
		assert.equal(fs.readFileSync(choiceIn(wasBack), "utf8"), back, "a room that chose for itself keeps its choice, untouched");
	}
	assert.ok(writes >= 3, `each room's choice and the switch are written one by one, got ${writes}`);
	const later = newRoom("Made later");
	assert.deepEqual([had, wasBack, later].map((each) => linuxStands(each, reach(berths))?.is), ["used", "offered", "offered"]);
	assert.deepEqual(JSON.parse(fs.readFileSync(path.join(store, "choice.json"), "utf8")), { on: false, made: "abc" });
	for (const each of [had, wasBack, later]) fs.rmSync(placeOf(each), { recursive: true, force: true });
	for (const each of fs.readdirSync(path.dirname(placeOf(later)))) fs.rmSync(choiceIn(each), { force: true });
	fs.writeFileSync(path.join(store, "choice.json"), JSON.stringify({ on: true, made: "abc" }));
	// Until that start, rooms go on as they were until the person chooses for one.
	assert.deepEqual(linuxStands("berths", reach(berths)), { is: "used" });
	const stands = linuxStands("project", reach(project));
	assert.ok(stands?.is === "not-here" && /such as a \.git folder/.test(stands.why), JSON.stringify(stands));
	assert.deepEqual(fs.readdirSync(store).sort(), ["choice.json", "made-abc"], "looking makes no room's computer");
	const [first, second] = [newRoom("Berths"), newRoom("Tides")];
	takeRoomLinux(first);
	await forgetRoomLinux(first);
	assert.deepEqual([linuxStands(first, reach(berths))?.is, linuxStands(second, reach(berths))?.is], ["offered", "used"], "one room's choice is that room's");
	assert.deepEqual(linuxStands(first, reach(berths)), { is: "offered", downloadBytes: 0 }, "nothing is left to fetch");
	// As rooms are chosen for now: each says so in its own data, and the last one takes what was fetched with it.
	fs.writeFileSync(path.join(store, "choice.json"), JSON.stringify({ on: false, made: "abc" }));
	const chosen = path.join(placeOf(second), "runtime", "linux-computer.json");
	fs.writeFileSync(chosen, JSON.stringify({ on: true }));
	assert.deepEqual([linuxComputerFor(first), linuxComputerFor(second)?.id], [null, "abc"]);
	fs.writeFileSync(chosen, "{ damaged");
	assert.equal(linuxComputerFor(second), null, "a choice that can't be read gives none");
	fs.writeFileSync(chosen, JSON.stringify({ on: true }));
	await forgetRoomLinux(first);
	assert.ok(fs.existsSync(store), "another room still has one");
	takeRoomLinux(second);
	await forgetRoomLinux(second);
	assert.ok(!fs.existsSync(store), "with the last room what was fetched goes");
	goOnGettingLinux(() => {});
	assert.equal(linuxDownload().state, "absent", "a start fetches nothing where no room is to have one");
	row("a room gets and gives back its own Linux computer alone, and the last one takes what was fetched with it");
	row("a room is told of its Linux computer only where its commands would run there, and why where they wouldn't");
}
delete process.env.EXXPERTS_LINUX_COMPUTER;
assert.equal(linuxStands("berths", reach(berths))?.is, process.platform === "darwin" && linuxComputerOffered() ? "offered" : undefined);

// ── It goes with its conversation, and with its room ──
forgetRoomRuns(roomId, "talk-b");
assert.deepEqual([...new Set(readRoomRuns(roomId).map((each) => each.conversationId))], ["talk-a"]);
fs.rmSync(path.join(placeOf(roomId), "runtime", "threads", "talk-a.json"));
assert.equal((await ask()).body.runs.length, 0, "a conversation that is gone takes what it ran with it");
assert.ok(!fs.readFileSync(recordOf(roomId), "utf8").includes("sleep 900"));
const leaving = newRoom("Leaving");
fs.mkdirSync(path.join(placeOf(leaving), "runtime"), { recursive: true });
const last = run({ command: "echo here; sleep 0.6" }, { room: leaving });
await waitUntil(() => readRoomRuns(leaving)[0]?.output === "here", "the room's last command runs");
fs.rmSync(placeOf(leaving), { recursive: true, force: true });
await last;
assert.ok(!fs.existsSync(placeOf(leaving)), "a deleted room isn't made again by its command's end");
row("the record goes with its conversation and its room");

registerServerHooks({});
assert.equal((await ask()).status, 403);
await run({ command: "echo shared" });
assert.equal(readRoomRuns(roomId).length, 0);
row("a shared server keeps no record and has no such page");
console.log("room computer smoke passed");
process.exit(0);
