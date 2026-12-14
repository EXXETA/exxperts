// Hard line, a new room from this room (room-from-room.ts): where a person's
// data goes, what the new room's commands and connectors reach without asking,
// a scheduled task's money (it stays in the old room and runs once, there), what
// Undo deletes, and who can reach whose things.
//
// C   the copy: each ticked item reaches the new room as the task lists it;
//     unticked, no file of the new room holds it; an archived note, an older
//     wording or the old room's History, a lasting connector yes, an Also
//     allowed folder and a site never reach it; `disagrees` names only new
//     ids; the models are byte for byte
// F   a note forgotten in the old room, or one whose Forget a kill cut short,
//     reaches no file of the new room; while a Forget that couldn't finish
//     waits, Create is refused and makes nothing
//     and Forget in the old room, of a note or of its conversation, never
//     reaches a room made from it
// K   commands and protection: off and on-with-asking start the same, on a Mac,
//     on Windows and from a phone; a looser room starts as a new room does
// M   nothing moves: a Create that names a move is refused, from the computer
//     and from a phone, and writes nothing; a task due or running while a room
//     is made from its room runs once, there. A failed write or a kill at each
//     step of a Create and of its Undo is room-from-room-kill-hard-line-smoke.ts
//     (M3) and room-from-room-kill-ticked-hard-line-smoke.ts (M18)
// T   open items and scheduled tasks ticked: copies of each stand in the new room
//     too, a task from its next time on and never for a time already past, one
//     that is off staying off, each keeping whether it learns nothing and tells
//     only what's new; the old room's are as they were
// S   Memory off in the old room: the new one learns nothing until she turns it on
// U   Undo: offered after opening the new room and a reload; refused once she
//     used it (a copied task's choices changed too) or the old room is
//     archived or deleted, a room made under its id since included; it
//     deletes the new room and its line, removes only an empty folder it made,
//     and sent again deletes nothing more
// L   the old room's line survives a save from a second window
// H   a room made from a hidden room is hidden, and Undo clears the hide; a
//     new-folder name that lands outside the old folder is refused
// D   the card: a new topic of three notes, once, never two, never in a
//     scheduled run, never after Not now
// P   a paired phone and a view-only device, through a running server: a phone's
//     Create that names a folder, connectors, skills or a notes budget is
//     refused; a room made there takes a new room's notes budget; a phone naming
//     a hidden room gets the answer a missing room gets; a phone reads another
//     room in the lines and a copied note where that room is hidden from it, and
//     every device does once it is deleted; Undo holds over a restart
// Q   the quote starts after what the room last learned, and the new room's
//     learner never reads it;
//     the quote, through the stand-in model: the new room's first two requests
//     hold the quoted code, its Remember and Ask your rooms never do, a
//     forgotten message is never quoted, and Forget of the new room's
//     conversation leaves no file of it and no later request holding the code
//
// Each absence has its control: the scan that finds a code in no file of the
// new room finds it in the old room's files. Each refused case has an allowed
// neighbour.
// Run: npx tsx apps/web-server/scripts/room-from-room-hard-line-smoke.ts
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { FORGET_WAITS_SENTENCE } from "../src/forget-note-words.js";
import { LEARN_TASK, plantLearnStart, plantMemoryOn } from "./smoke-learn-model.js";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
// A child run of this file: "shared" reads a room's lines as a shared server does.
const CHILD = process.env.ROOM_FROM_ROOM_CHILD as "shared" | undefined;
// The native form: on Windows the temp folder can come in its short form (RUNNER~1), which the plain form keeps and the app does not.
const tempRoot = CHILD ? "" : fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-from-room-")));
const home = CHILD ? process.env.ROOM_FROM_ROOM_HOME! : path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME"]) delete process.env[name];
// UTC, so the dated tasks fall where the rows say on any computer; the children and the phone's server inherit it.
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, {
	TZ: "UTC",
	HOME: home,
	USERPROFILE: home,
	EXXETA_HOME: repoRoot,
	EXXPERTS_CODING_AGENT_DIR: agentDir,
	EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot,
	LOG_LEVEL: process.env.LOG_LEVEL ?? "warn",
});

// The stand-in model: answers every request, and keeps what each asked.
const requestsHeard: string[] = [];
const provider = http.createServer((req, res) => {
	const body: Buffer[] = [];
	req.on("data", (chunk) => body.push(chunk));
	req.on("end", () => {
		requestsHeard.push(Buffer.concat(body).toString());
		const base = { id: "cmpl_room_from_room", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "gpt-fake" };
		const sse = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		// A Remember is answered with a page, so it can be kept; anything else with a plain answer.
		const content = Buffer.concat(body).toString().includes("SESSION_ARC") ? "TITLE:\nThe chat\n\nSESSION_ARC:\nWe talked about a question.\n\nBODY:\n- A question was asked.\n\nPARKED:\nNone\n" : "A fresh answer.";
		sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] });
		sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
		res.write("data: [DONE]\n\n");
		res.end();
	});
});
if (!CHILD) await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
const providerPort = CHILD ? 0 : (provider.address() as AddressInfo).port;
const MODEL = { provider: "fake-gpt", model: "gpt-fake" };
if (!CHILD) fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${providerPort}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } } }, null, 2), { mode: 0o600 });
if (!CHILD) fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-gpt": { type: "api_key", key: "synthetic-gpt" } }, null, 2), { mode: 0o600 });
if (!CHILD) fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" }] }, null, 2), { mode: 0o600 });
if (!CHILD) fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-gpt" }, null, 2), { mode: 0o600 });

// This process's own modules read the throwaway home, so they load only after it is set.
await import("../src/server-load-order.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
const { remoteRoomExposure } = await import("../src/request-checks.js");
for (const name of ["room-routes", "room-schedule-routes", "room-runtime-routes", "room-thread-routes", "room-settings-routes", "memory-routes"]) await import(`../src/${name}.js`);
app.log.level = "silent";
const agents = await import("../src/persistent-agents.js");
const createModule = await import("../src/persistent-agent-create.js");
const roomModels = await import("../src/room-models.js");
const memoryStore = await import("../src/memory-entries-store.js");
const memoryEntries = await import("../src/memory-entries.js");
const shelf = await import("../src/persistent-room-shelf.js");
const instructions = await import("../src/persistent-room-instructions.js");
const mcp = await import("../src/persistent-room-mcp-settings.js");
const alsoAllowed = await import("../src/room-box/also-allowed.js");
const policyStore = await import("../src/persistent-room-workspace-policy.js");
const bash = await import("../src/persistent-room-bash-settings.js");
const protection = await import("../src/persistent-room-protection.js");
const { setRoomBoxForTests } = await import("../src/room-box/box-available.js");
const maintenance = await import("../src/persistent-room-maintenance-settings.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const runs = await import("../src/background-runs.js");
const scheduledRuns = await import("../src/scheduled-prompt-runs.js");
const { scanPersistentRoomScheduleDueRuns } = await import("../src/persistent-room-schedule-due-scan.js");
const fromRoom = await import("../src/room-from-room.js");
const memorySwitch = await import("../src/memory-switch.js");
const { openConversation } = await import("../src/room-change-line.js");

const { settleRoom } = await import("../src/room-settle.js");

/** What the old room holds that a Create or an Undo must leave as it was, read from its files: its notes, its tasks with their next times, and its lines. */
function killFacts(roomId: string): { notes: string; tasks: string; lines: string[] } {
	const dir = path.join(agentsRoot, roomId);
	let notes = "";
	try {
		notes = JSON.stringify(memoryEntries.parseMemoryDocument(fs.readFileSync(path.join(dir, "L1b", "current.md"), "utf-8")).topics.map((topic) => [topic.section, topic.title, topic.entries.map((entry) => [entry.id, entry.text, entry.status ?? null])]));
	} catch { /* no memory */ }
	let tasks = "";
	try {
		tasks = JSON.stringify(JSON.parse(fs.readFileSync(schedules.persistentRoomScheduleStorePath(roomId), "utf-8")).jobs.map((job: any) => [job.id, job.name, job.enabled, job.nextRunAt]));
	} catch { /* no store */ }
	const lines: string[] = [];
	for (const file of [...(fs.existsSync(path.join(dir, "runtime", "threads")) ? fs.readdirSync(path.join(dir, "runtime", "threads")).filter((name) => name.endsWith(".json")).map((name) => path.join(dir, "runtime", "threads", name)) : []), path.join(dir, "runtime", "held-room-lines.json")]) {
		try {
			const raw = JSON.parse(fs.readFileSync(file, "utf-8"));
			for (const item of [...(raw.items ?? []), ...(raw.lines ?? [])]) lines.push(String(item?.id));
		} catch { /* none there */ }
	}
	return { notes, tasks, lines: lines.sort() };
}

// The rows judge a Mac's new room, and so do the child runs, which answer before any row: on Windows a Create would
// otherwise wait for the box's check at start, which no child runs. The phone rows' server acts as a Mac too, wherever
// the smoke runs (a run acting as Linux included).
setRoomBoxForTests({ platform: "darwin", windows: null });

if (CHILD === "shared") {
	// A shared server: the hosted entry registers its hooks. The same reader the conversation and memory routes use.
	const { registerServerHooks } = await import("../src/server-hooks.js");
	registerServerHooks({});
	const [target, source] = String(process.env.SHARED_ROOMS).split(",");
	console.log(`SHARED ${JSON.stringify(fromRoom.roomLinesReaderFor(target, false).room(source))}`);
	process.exit(0);
}

const failures: string[] = [];
/** The real rename, for the rows that fail one rename and put it back. */
const renameSync = fs.renameSync;
async function waitUntil(done: () => boolean | Promise<boolean>, what: string, ms = 15_000): Promise<void> {
	const deadline = Date.now() + ms;
	while (!(await done())) {
		if (Date.now() > deadline) throw new Error(`waited ${ms} ms: ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 150));
	}
}
/** ROOM_FROM_ROOM_ONLY=P,Q runs only the rows whose name starts with one of them. */
const only = process.env.ROOM_FROM_ROOM_ONLY?.split(",").filter(Boolean);
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	if (only?.length && !only.some((prefix) => name.startsWith(prefix))) return;
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).stack ?? (error as Error).message}`);
	}
}

const roomPath = (roomId: string, tail = "") => `/api/persistent-agents/${encodeURIComponent(roomId)}${tail}`;
async function route(method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE", url: string, payload?: object): Promise<{ status: number; body: any }> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	let body: any = null;
	try {
		body = answer.body ? JSON.parse(answer.body) : null;
	} catch {
		body = answer.body;
	}
	return { status: answer.statusCode, body };
}
const roomDir = (roomId: string) => path.join(agentsRoot, roomId);

/** Every file under `root` whose bytes hold `word`, relative to `root`. */
function filesHolding(root: string, word: string): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		let entries: fs.Dirent[] = [];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			// portability-ok: every path this is compared with is made by path.relative too, so the separators agree.
			else if (entry.isFile() && fs.readFileSync(full).includes(word)) found.push(path.relative(root, full));
		}
	};
	walk(root);
	return found.sort();
}

const BRING_ALL = { files: true, notes: true, instructions: true, skills: true, connectors: true, quote: true };
const BRING_NONE = { files: false, notes: false, instructions: false, skills: false, connectors: false, quote: false };

let made = 0;
/** A room as the app makes one, on the stand-in model. */
function newRoom(name: string): string {
	const id = String(agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	roomModels.writeRoomModels(id, { conversation: MODEL });
	return id;
}
function giveFolder(roomId: string, name = `folder-${++made}`): string {
	const folder = path.join(home, "Documents", name);
	fs.mkdirSync(folder, { recursive: true });
	policyStore.writePersistentRoomDefaultCapabilityPolicy(policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot, root: folder, workspaceAccessMode: "localFiles", displayLabel: name, source: "manual" }));
	return fs.realpathSync(folder);
}

/** The memory the copy reads: two live notes that disagree (one pinned and hers, with keys `from`, `parts` and one of an older app; one from the chat), an open item, a done one. */
function plantMemory(roomId: string, codes: { note: string; other: string; item: string; done: string }): void {
	fs.writeFileSync(path.join(roomDir(roomId), "L1b", "current.md"), [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${roomId}`, "- Lifecycle state: ready", "- Last checkpoint: none", "",
		"## Deep Memory", "", "<!-- entries: next=900 -->", "",
		"### Pricing", "",
		"<!-- e: id=m-0010 kind=fact saved=2026-09-01 pinned=true from=RC-0001 origin=you parts=conv-1:e-1..e-2 keptkey=kept disagrees=m-0011,m-0012 -->", `- ${codes.note} the price is ten.`, "",
		"<!-- e: id=m-0011 kind=practice saved=2026-09-02 origin=chat learned=2026-09-02 disagrees=m-0010 -->", `- ${codes.other} the price is twelve.`, "",
		"## Active Items", "",
		"<!-- e: id=m-0020 kind=item saved=2026-09-01 status=open -->", `- ${codes.item} send the draft.`, "",
		"<!-- e: id=m-0021 kind=item saved=2026-09-01 status=done -->", `- ${codes.done} the call was held.`, "",
		"## Recent Context", "",
	].join("\n"), { mode: 0o600 });
}

/** A note archived, and a live note's older wording, which the room keeps in its snapshots. */
function plantArchivedAndOlder(roomId: string, archived: string, older: string): void {
	memoryStore.appendArchive(roomId, [{ entry: { id: "m-0012", kind: "fact", saved: "2026-08-01", pinned: false, text: `- ${archived} an archived note.` }, why: "user", topic: "Pricing", section: "Deep Memory" }]);
	const doc = memoryStore.loadMemoryDocument(roomId).doc;
	const next = memoryEntries.cloneDocument(doc);
	const note = next.topics.flatMap((topic) => topic.entries).find((entry) => entry.id === "m-0011")!;
	const now = note.text;
	note.text = `- ${older} the price was eleven.`;
	memoryStore.writeMemoryDocument(roomId, next, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: "m-0011" });
	note.text = now;
	memoryStore.writeMemoryDocument(roomId, memoryEntries.cloneDocument(next), { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: "m-0011" });
}

/** A conversation as the room keeps it: on screen and in its session file. */
function plantConversation(roomId: string, pairs: Array<[string, string]>): string {
	const threadId = `pi_${roomId.replace(/[^a-z0-9]/gi, "").slice(0, 24)}_chat`;
	const written = agents.writePersistentAgentThread(roomId, threadId, {
		state: "active",
		origin: "home",
		model: MODEL,
		items: pairs.flatMap(([asked, answered], at) => [{ kind: "user", id: `u${at}`, text: asked }, { kind: "assistant", id: `a${at}`, text: answered }]),
	}, { createRuntime: ({ model }: { model: any }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: roomId, threadId, model, cwd: repoRoot }) });
	const session = agents.openPersistentAgentPiSessionManager(roomId, written.thread.runtime as any, repoRoot);
	for (const [asked, answered] of pairs) {
		session.appendMessage({ role: "user", content: asked, timestamp: Date.now() });
		session.appendMessage({ role: "assistant", content: [{ type: "text", text: answered }], api: "openai-completions", provider: "fake-gpt", model: "gpt-fake", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() } as any);
	}
	return threadId;
}

/** Everything a source room holds, each with its own code. */
function plantEverything(roomId: string, tag: string) {
	const codes = {
		file: `FILECODE${tag}`, instructions: `INSTRCODE${tag}`, note: `NOTECODE${tag}`, other: `OTHERCODE${tag}`, item: `ITEMCODE${tag}`, done: `DONECODE${tag}`,
		archived: `ARCHCODE${tag}`, older: `OLDERCODE${tag}`, yes: `yescode${tag.toLowerCase()}`, folder: `ALSOCODE${tag}`, site: `sitecode${tag.toLowerCase()}`, skill: `skillcode${tag.toLowerCase()}`, connector: `conncode${tag.toLowerCase()}`, quote: `QUOTECODE${tag}`, task: `TASKCODE${tag}`,
	};
	const shelfDir = shelf.persistentRoomShelfDirPath(roomId);
	fs.mkdirSync(shelfDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(shelfDir, "plan.txt"), `the plan ${codes.file}\n`, { mode: 0o600 });
	instructions.writePersistentRoomInstructions(roomId, `Answer briefly. ${codes.instructions}`);
	plantMemory(roomId, codes);
	plantArchivedAndOlder(roomId, codes.archived, codes.older);
	mcp.writePersistentRoomMcpSettings(roomId, [codes.connector]);
	assert(mcp.allowPersistentRoomMcpTool(roomId, codes.connector, codes.yes, mcp.connectorAddressPin("https://example.com/mcp")), "the lasting yes is kept");
	const alsoFolder = path.join(home, "Documents", codes.folder);
	fs.mkdirSync(alsoFolder, { recursive: true });
	alsoAllowed.addAlsoAllowedFolder(roomId, alsoFolder, "read");
	alsoAllowed.addAlsoAllowedSite(roomId, `${codes.site}.example.com`, 443);
	fs.writeFileSync(path.join(roomDir(roomId), "runtime", "skill-settings.json"), JSON.stringify({ schemaVersion: 1, enabledSkills: [{ name: codes.skill }], updatedAt: "2026-09-01T00:00:00.000Z" }, null, 2) + "\n");
	plantConversation(roomId, [[`What about ${codes.quote}?`, `Here is ${codes.quote}, answered.`]]);
	schedules.addPersistentRoomScheduleJob(roomId, { name: `Weekly ${codes.task}`, type: "interval", schedule: "1d", prompt: `Check ${codes.task}` });
	return codes;
}

const create = (fromId: string, body: object) => route("POST", roomPath(fromId, "/new-room"), body);
const createAll = (fromId: string, name: string, extra: object = {}) => create(fromId, { name, folder: { kind: "later" }, bring: BRING_ALL, ...extra });
const memoryText = (roomId: string) => fs.readFileSync(path.join(roomDir(roomId), "L1b", "current.md"), "utf-8");
const entriesOf = (roomId: string) => memoryStore.loadMemoryDocument(roomId).doc.topics.flatMap((topic) => topic.entries);
/** Opens the room's first conversation as the page does: an active save of a new one. */
async function openRoom(roomId: string, threadId = `pi_open_${roomId.replace(/[^a-z0-9]/gi, "").slice(0, 20)}`): Promise<{ threadId: string; items: any[] }> {
	const opened = await route("PUT", roomPath(roomId, `/threads/${threadId}`), { state: "active", origin: "home", items: [] });
	assert(opened.status === 200, `opening ${roomId}: ${opened.status} ${JSON.stringify(opened.body)}`);
	return { threadId, items: opened.body.thread.items };
}
const readThread = async (roomId: string, threadId: string) => (await route("GET", roomPath(roomId, `/threads/${threadId}`))).body?.thread?.items as any[];
const undo = (newId: string, fromId: string) => route("POST", roomPath(fromId, "/new-room/undo"), { room: newId });
const roomThere = (roomId: string) => fs.existsSync(path.join(roomDir(roomId), "agent.json"));

console.log("new room from this room: hard line");
/** The server's scheduler loops off: a planted run stays as the row leaves it, and only the row's own scans run one. */
const NO_SCHEDULER = { EXXPERTS_SCHEDULER_EXECUTION_LOOP_ENABLED: "false", EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_ENABLED: "false" };
const MAC = { EXXPERTS_TEST_INTROSPECTION: "1", EXXPERTS_TEST_SHELL_PLATFORM: "darwin" };

const tsxLoader = pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm")).href;
const killPreload = pathToFileURL(path.join(import.meta.dirname, "kill-at-write-preload.mjs")).href;
const thisFile = path.join(import.meta.dirname, "room-from-room-hard-line-smoke.ts");
/** A child run's output, and whether a kill ended it (Windows names no signal and exits with 1, as kill-at-write-harness.ts reads it). */
function child(mode: "shared", childHome: string, kill?: Record<string, string>, env: Record<string, string> = {}): Promise<{ output: string; killed: boolean }> {
	return new Promise((resolve) => {
		const proc = spawn(process.execPath, ["--import", tsxLoader, ...(kill ? ["--import", killPreload] : []), thisFile], {
			cwd: path.join(repoRoot, "apps", "web-server"),
			env: { ...process.env, ROOM_FROM_ROOM_CHILD: mode, ROOM_FROM_ROOM_HOME: childHome, HOME: childHome, USERPROFILE: childHome, EXXPERTS_CODING_AGENT_DIR: path.join(childHome, ".exxperts", "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: path.join(childHome, ".exxperts", "app", "personalized-agents"), ...env, ...(kill ?? {}) },
		});
		let output = "";
		proc.stdout.on("data", (chunk) => { output += String(chunk); });
		proc.stderr.on("data", (chunk) => { output += String(chunk); });
		proc.on("close", (code, signal) => resolve({ output, killed: signal === "SIGKILL" || (process.platform === "win32" && code === 1) }));
	});
}

/** The kill source: a hidden room with an open item, a task due at KILL_DUE and one switched off, notes, a file and a quote. */

await row("C1 ticked: the chat file, the instructions, the live notes with new ids, the skills and the granted connectors reach the new room; the open item and the task stay in the old room only; the models are byte for byte", async () => {
	const from = newRoom("Northwind Review");
	const codes = plantEverything(from, "C1");
	const created = await createAll(from, "Northwind Warehouse");
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	assert(fs.readFileSync(path.join(shelf.persistentRoomShelfDirPath(to), "plan.txt"), "utf-8").includes(codes.file), "the chat file came along");
	assert(instructions.readPersistentRoomInstructions(to).text.includes(codes.instructions), "the instructions came along");
	const copied = entriesOf(to);
	const note = copied.find((entry) => entry.text.includes(codes.note));
	const other = copied.find((entry) => entry.text.includes(codes.other));
	assert(note && other, `both live notes came along: ${memoryText(to)}`);
	assert(note.id !== "m-0010" && other.id !== "m-0011", `new ids: ${note.id}, ${other.id}`);
	assert(note.pinned && note.kind === "fact" && other.kind === "practice", "kind and pin are kept");
	assert(note.copiedFrom === from && /^\d{4}-\d{2}-\d{2}$/.test(note.copied ?? ""), `each note names its room and day: ${note.copiedFrom} ${note.copied}`);
	assert(note.from === undefined && note.parts === undefined && note.extra?.parts === undefined && note.extra?.keptkey === "kept", `from and parts are dropped, other keys kept: ${JSON.stringify(note)}`);
	assert(note.origin === "you" && other.origin === "chat", `her note stays hers and the chat's never becomes hers: ${note.origin} / ${other.origin}`);
	assert(note.disagrees === other.id && other.disagrees === note.id, `disagrees names only new ids: ${note.disagrees} / ${other.disagrees}`);
	assert(!copied.some((entry) => entry.text.includes(codes.item)) && filesHolding(roomDir(to), codes.item).length === 0, `the open item is in the new room: ${filesHolding(roomDir(to), codes.item)}`);
	assert(entriesOf(from).some((entry) => entry.text.includes(codes.item) && entry.status === "open"), "the open item stays in the old room");
	assert(schedules.readPersistentRoomScheduleStore(from).jobs.length === 1 && schedules.readPersistentRoomScheduleStore(to).jobs.length === 0, "the task stays in the old room only");
	assert(copied.some((entry) => entry.text.includes(codes.done)) && entriesOf(from).some((entry) => entry.text.includes(codes.done)), "a done item is a note: copied, and kept");
	assert(mcp.readPersistentRoomMcpSettings(to).grantedConnectors.includes(codes.connector), "the granted connector came along");
	assert(JSON.parse(fs.readFileSync(path.join(roomDir(to), "runtime", "skill-settings.json"), "utf-8")).enabledSkills.some((skill: any) => skill.name === codes.skill), "the skill came along");
	assert(fs.readFileSync(roomModels.roomModelsPath(to)).equals(fs.readFileSync(roomModels.roomModelsPath(from))), "the models are the stored bytes");
});

await row("C2 never: an archived note, an older wording (the old room's History with it), a lasting connector yes, an Also allowed folder and a site reach no file of the new room, while the old room holds each", async () => {
	const from = newRoom("Never Source");
	const codes = plantEverything(from, "C2");
	const created = await createAll(from, "Never Target");
	assert(created.status === 201, `Create: ${created.status}`);
	const to = created.body.roomId as string;
	for (const what of ["archived", "older", "yes", "folder", "site"] as const) {
		assert(filesHolding(roomDir(from), codes[what]).length > 0, `the control: the old room holds the ${what} code`);
		assert(filesHolding(roomDir(to), codes[what]).length === 0, `the ${what} code is in the new room: ${filesHolding(roomDir(to), codes[what])}`);
	}
	// The old room's History shows the older wording; the new room's History holds none of the old room's rows.
	const history = async (roomId: string) => {
		const answer = await route("GET", roomPath(roomId, "/memory/history?filter=all"));
		assert(answer.status === 200, `History: ${answer.status} ${JSON.stringify(answer.body)}`);
		return JSON.stringify(answer.body);
	};
	assert((await history(from)).includes(codes.older), "the control: the old room's History shows the older wording");
	const newHistory = await history(to);
	assert(!newHistory.includes(codes.older) && !newHistory.includes(codes.archived), `the new room's History holds the old room's: ${newHistory.slice(0, 2000)}`);
	assert(Object.keys(mcp.readPersistentRoomMcpSettings(to).allowedTools).length === 0, "no lasting yes");
	assert(alsoAllowed.readAlsoAllowed(to).folders.length === 0 && alsoAllowed.readAlsoAllowed(to).sites.length === 0, "Also allowed starts empty");
});

await row("C3 unticked: no file of the new room holds any item, and the open item and the task stay", async () => {
	const from = newRoom("Unticked Source");
	const codes = plantEverything(from, "C3");
	const created = await create(from, { name: "Unticked Target", folder: { kind: "later" }, bring: BRING_NONE });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	for (const [what, code] of Object.entries(codes)) {
		assert(filesHolding(roomDir(from), code).length > 0 || what === "folder" || what === "skill" || what === "connector" || what === "yes" || what === "site" || what === "task", `the control: the old room holds the ${what} code`);
		assert(filesHolding(roomDir(to), code).length === 0, `the ${what} code is in the new room: ${filesHolding(roomDir(to), code)}`);
	}
	assert(entriesOf(from).some((entry) => entry.text.includes(codes.item)), "the open item stays");
	assert(schedules.readPersistentRoomScheduleStore(from).jobs.length === 1 && schedules.readPersistentRoomScheduleStore(to).jobs.length === 0, "the task stays");
});

await row("C5 notes ticked: the notes reach the new room and the open item does not, staying in the old room", async () => {
	const from = newRoom("Notes Only Source");
	const codes = { note: "NOTECODEC5", other: "OTHERCODEC5", item: "ITEMCODEC5", done: "DONECODEC5" };
	plantMemory(from, codes);
	const created = await create(from, { name: "Notes Only Target", folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	assert(memoryText(to).includes(codes.note), "the control: the notes came along");
	assert(filesHolding(roomDir(to), codes.item).length === 0, `the open item is in the new room: ${filesHolding(roomDir(to), codes.item)}`);
	assert(entriesOf(from).some((entry) => entry.text.includes(codes.item)), "the open item stays in the old room");
});

/** A Forget on the note cut short right before the notes file, as a kill leaves it: every other place erased, its intent waiting. */
async function forgetCutBeforeNotes(roomId: string, noteId: string): Promise<void> {
	const forgetting = await import("../src/forget-note.js");
	const { commitIntentPath, writeCommitIntent } = await import("../src/memory-commit.js");
	const { notesOfStoredScope, ROOM_WORD_PLACES, storedEraseScopeLocked } = await import("../src/room-word-places.js");
	const instance = agents.createPersistentAgentInstance(roomId);
	const writeId = `forget_cut_${roomId}`;
	const scope = storedEraseScopeLocked(roomId, forgetting.noteWordingsLocked(roomId, [noteId]));
	writeCommitIntent(instance.rootDir, "forget-note", { writeId, ids: [noteId], at: new Date().toISOString(), eventRecordRelPath: instance.rootRelativePath(instance.memoryEditEventRecordPath(writeId)), budget: { budgetTokens: 0, reviewTargetTokens: 0, overBudget: false }, scope });
	for (const place of ROOM_WORD_PLACES) if (place.id !== "notes") place.eraseNotes?.(roomId, notesOfStoredScope(scope));
	assert(fs.existsSync(commitIntentPath(instance.rootDir, "forget-note")), "the cut-short Forget waits to be finished");
}

await row("F1 a note forgotten in the old room, and one whose Forget a kill cut short, reach no file of a room made from it with everything ticked, while the note beside them comes along; while a Forget that couldn't finish waits, Create is refused and makes nothing, and once it finishes the room is made without its words", async () => {
	const from = newRoom("Forgetting Source");
	const codes = plantEverything(from, "F1");
	for (const code of [codes.note, codes.other]) assert(filesHolding(roomDir(from), code).length > 0, `the control: the old room holds ${code}`);
	const forgot = await route("POST", roomPath(from, "/memory/entries/m-0010/forget"), { alsoIds: [] });
	assert(forgot.status === 200, `Forget: ${forgot.status} ${JSON.stringify(forgot.body)}`);
	await forgetCutBeforeNotes(from, "m-0011");
	assert(memoryText(from).includes(codes.other), "the control: the cut-short Forget left the note in the old room's notes file");
	const created = await createAll(from, "Forgetting Target");
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	assert(memoryText(to).includes(codes.done), "the control: the note beside them came along");
	for (const code of [codes.note, codes.other]) assert(filesHolding(roomDir(to), code).length === 0, `${code} is in the new room: ${filesHolding(roomDir(to), code)}`);
	assert(!entriesOf(to).some((entry) => entry.disagrees), "no copied note names a forgotten one");

	const held = newRoom("Held Forget Source");
	const heldCodes = plantEverything(held, "F1H");
	const roomsBefore = fs.readdirSync(agentsRoot).sort();
	// The notes file takes no write, so only the Forget, which erases there last, fails: Create only reads it.
	const letThrough = failRenamesInto(path.join(roomDir(held), "L1b"));
	try {
		const first = await route("POST", roomPath(held, "/memory/entries/m-0010/forget"), { alsoIds: [] });
		assert(first.status === 500, `the Forget doesn't finish: ${first.status} ${JSON.stringify(first.body)}`);
		const refused = await createAll(held, "Held Forget Target");
		assert(refused.status === 409 && refused.body?.code === "forget_waits" && refused.body?.error === FORGET_WAITS_SENTENCE, `Create while the Forget waits: ${refused.status} ${JSON.stringify(refused.body)}`);
		assert(JSON.stringify(fs.readdirSync(agentsRoot).sort()) === JSON.stringify(roomsBefore), `Create made nothing: ${fs.readdirSync(agentsRoot).filter((name) => !roomsBefore.includes(name))}`);
	} finally {
		letThrough();
	}
	const after = await createAll(held, "Held Forget Target");
	assert(after.status === 201, `Create once the Forget can finish: ${after.status} ${JSON.stringify(after.body)}`);
	assert(memoryText(after.body.roomId).includes(heldCodes.done), "the control: the note beside it came along");
	assert(filesHolding(roomDir(after.body.roomId), heldCodes.note).length === 0, `the forgotten note is in the new room: ${filesHolding(roomDir(after.body.roomId), heldCodes.note)}`);
});

await row("F2 Forget in the old room never reaches a room made from it: a note forgotten there and its conversation forgotten there leave the new room's copied note and quote holding their words, while the old room holds neither", async () => {
	const from = newRoom("Forget After Source");
	const codes = plantEverything(from, "F2");
	const created = await createAll(from, "Forget After Target");
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	await openRoom(to);
	for (const code of [codes.note, codes.quote]) assert(filesHolding(roomDir(to), code).length > 0, `the control: the new room holds ${code} before the Forget`);
	const forgotNote = await route("POST", roomPath(from, "/memory/entries/m-0010/forget"), { alsoIds: [] });
	assert(forgotNote.status === 200, `Forget of the note: ${forgotNote.status} ${JSON.stringify(forgotNote.body)}`);
	const forgotChat = await route("POST", roomPath(from, "/memento"), { conversationId: openConversation(from)!.threadId });
	assert(forgotChat.status === 200, `Forget of the conversation: ${forgotChat.status} ${JSON.stringify(forgotChat.body)}`);
	await waitUntil(() => filesHolding(roomDir(from), codes.quote).length === 0 && filesHolding(roomDir(from), codes.note).length === 0, `the old room holds neither: ${filesHolding(roomDir(from), codes.quote)} ${filesHolding(roomDir(from), codes.note)}`);
	assert(entriesOf(to).some((entry) => entry.text.includes(codes.note)), "the new room's copied note keeps its words");
	assert(filesHolding(roomDir(to), codes.quote).length > 0, "the new room's quote keeps its words");
});

// --- Commands and protection ---------------------------------------------------------------------------

type Commands = "off" | "asking" | "automatic" | "free" | "unprotected";
/** A room whose commands are as named: off, on and asking each time, on without asking under protection, free of its folder under protection, or on without asking with protection off. */
function roomWithCommands(name: string, commands: Commands): string {
	const id = newRoom(name);
	giveFolder(id);
	const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(id)!;
	if (commands === "off") policyStore.writePersistentRoomDefaultCapabilityPolicy({ ...policy, bashEnabled: false, commands: "off" });
	if (commands === "asking") {
		policyStore.writePersistentRoomDefaultCapabilityPolicy({ ...policy, bashEnabled: true, commands: "on" });
		bash.writePersistentRoomBashSettings(id, { autoApprove: false, protection: protection.persistentRoomProtection(id) });
	}
	if (commands === "automatic") {
		policyStore.writePersistentRoomDefaultCapabilityPolicy({ ...policy, bashEnabled: true, commands: "automatic" });
		bash.writePersistentRoomBashSettings(id, { autoApprove: true, protection: protection.persistentRoomProtection(id) });
	}
	if (commands === "free") {
		policyStore.writePersistentRoomDefaultCapabilityPolicy({ ...policy, bashEnabled: true, commands: "automatic" });
		bash.writePersistentRoomBashSettings(id, { autoApprove: true, free: true, protection: protection.persistentRoomProtection(id) });
	}
	if (commands === "unprotected") {
		policyStore.writePersistentRoomDefaultCapabilityPolicy({ ...policy, bashEnabled: true, commands: "on" });
		fs.writeFileSync(protection.persistentRoomProtectionPath(id), JSON.stringify({ schemaVersion: 1, state: "off", updatedAt: "2026-11-01T00:00:00.000Z" }));
		protection.loadPersistentRoomProtection([id]);
		bash.writePersistentRoomBashSettings(id, { autoApprove: true, protection: protection.persistentRoomProtection(id) });
	}
	return id;
}

/** How the room's commands run, as the room reads them: never, asking each time, or without asking. */
function commandsAsRun(roomId: string): "never" | "asking" | "without asking" {
	const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(roomId);
	if (!policy) return policyStore.persistentRoomCommandsStartOn(roomId) ? "without asking" : "never";
	if (!policyStore.persistentRoomCommandsRun(policyStore.persistentRoomCommandsOf(policy), roomId) || !policyStore.persistentRoomCommandsCanRun(policy)) return "never";
	// As a command's own gate asks it, in the room's protection now.
	return bash.commandRunsWithoutAsking(roomId, protection.persistentRoomProtection(roomId)) ? "without asking" : "asking";
}

for (const [computer, acted] of [["a Mac", { platform: "darwin", windows: null }], ["Windows", { platform: "win32", windows: "on" }]] as const) {
	await row(`K1 on ${computer}: a room whose commands are off, or on with asking, starts the same in the same folder or the one she picks later, as does a copy of that copy; one looser than a new room starts as a new room, with protection on`, async () => {
		setRoomBoxForTests(acted);
		try {
			const fresh = newRoom(`Fresh ${computer}`);
			giveFolder(fresh);
			const freshRuns = commandsAsRun(fresh);
			for (const [commands, expected] of [["off", "never"], ["asking", "asking"], ["automatic", freshRuns], ["free", freshRuns], ["unprotected", freshRuns]] as const) {
				const from = roomWithCommands(`Commands ${commands} ${computer}`, commands);
				const before = commandsAsRun(from);
				const created = await create(from, { name: `Copy ${commands} ${computer}`, folder: { kind: "same" }, bring: BRING_ALL });
				assert(created.status === 201, `Create from ${commands}: ${created.status} ${JSON.stringify(created.body)}`);
				const to = created.body.roomId as string;
				assert(commandsAsRun(to) === expected, `from a room whose commands are ${commands} (${before}), the copy's commands run ${commandsAsRun(to)}, not ${expected}`);
				// Read from the room's own file, as a start reads it: the map alone would answer "on" whatever the copy holds.
				protection.loadPersistentRoomProtection([to, fresh]);
				assert(!fs.existsSync(protection.persistentRoomProtectionPath(to)) && protection.persistentRoomProtection(to).state === protection.persistentRoomProtection(fresh).state, `protection starts as a new room's: ${JSON.stringify(protection.persistentRoomProtection(to))}`);
				assert(bash.readPersistentRoomBashSettings(to).free !== true, "never free");
				// Choose later: the folder she picks afterwards, with the switch untouched, starts the same.
				const later = await create(from, { name: `Later ${commands} ${computer}`, folder: { kind: "later" }, bring: BRING_NONE });
				assert(later.status === 201, `Choose later from ${commands}: ${later.status} ${JSON.stringify(later.body)}`);
				// A copy of that copy, before its folder is chosen: the commands it keeps for that folder go with it.
				const again = await create(later.body.roomId as string, { name: `Again ${commands} ${computer}`, folder: { kind: "later" }, bring: BRING_NONE });
				assert(again.status === 201, `a copy of the Choose later copy from ${commands}: ${again.status} ${JSON.stringify(again.body)}`);
				giveFolder(again.body.roomId as string);
				assert(commandsAsRun(again.body.roomId as string) === expected, `a copy of the Choose later copy from a room whose commands are ${commands}: its first folder runs commands ${commandsAsRun(again.body.roomId as string)}, not ${expected}`);
				giveFolder(later.body.roomId as string);
				assert(commandsAsRun(later.body.roomId as string) === expected, `Choose later from a room whose commands are ${commands}: its first folder runs commands ${commandsAsRun(later.body.roomId as string)}, not ${expected}`);
			}
		} finally {
			setRoomBoxForTests({ platform: "darwin", windows: null });
		}
	});
}

await row("K3 a room that can't change files, whatever runs its commands, gives a room that can't either, in its folder chosen later; one that can gives one that can", async () => {
	const { PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES } = await import("../src/persistent-room-tool-policy.js");
	for (const commands of ["off", "asking", "automatic"] as const) {
		for (const canChange of [false, true]) {
			const from = roomWithCommands(`Files ${commands} ${canChange}`, commands);
			const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(from)!;
			if (!canChange) {
				const readOnly = policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: from, repoRoot, root: policy.roots[0].path, workspaceAccessMode: "localFiles", source: "manual", toolSelection: { kind: "custom", allowedToolNames: [...PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES] } });
				policyStore.writePersistentRoomDefaultCapabilityPolicy({ ...readOnly, bashEnabled: policy.bashEnabled, commands: policyStore.persistentRoomCommandsOf(policy) });
			}
			assert(policyStore.readPersistentRoomDefaultCapabilityPolicy(from)!.modes.write === canChange, `the control: the old room ${canChange ? "can" : "can't"} change files`);
			const later = await create(from, { name: `Files Later ${commands} ${canChange}`, folder: { kind: "later" }, bring: BRING_NONE });
			assert(later.status === 201, `Choose later: ${later.status} ${JSON.stringify(later.body)}`);
			giveFolder(later.body.roomId as string);
			const write = policyStore.readPersistentRoomDefaultCapabilityPolicy(later.body.roomId as string)!.modes.write;
			assert(write === canChange, `from a room whose commands are ${commands} and that ${canChange ? "can" : "can't"} change files, the folder chosen later ${write ? "can" : "can't"}`);
		}
	}
});

await row("K4 a copy of a room still without its folder keeps whether files can change, chosen later or picked at once; a writable one stays writable", async () => {
	const { PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES } = await import("../src/persistent-room-tool-policy.js");
	for (const canChange of [false, true]) {
		const from = roomWithCommands(`Gen ${canChange}`, "asking");
		const policy = policyStore.readPersistentRoomDefaultCapabilityPolicy(from)!;
		if (!canChange) {
			const readOnly = policyStore.createPersistentRoomDefaultCapabilityPolicy({ agentId: from, repoRoot, root: policy.roots[0].path, workspaceAccessMode: "localFiles", source: "manual", toolSelection: { kind: "custom", allowedToolNames: [...PERSISTENT_ROOM_READONLY_WORKSPACE_TOOL_NAMES] } });
			policyStore.writePersistentRoomDefaultCapabilityPolicy({ ...readOnly, bashEnabled: true, commands: "on" });
		}
		const first = (await create(from, { name: `Gen One ${canChange}`, folder: { kind: "later" }, bring: BRING_NONE })).body.roomId as string;
		const second = await create(first, { name: `Gen Two ${canChange}`, folder: { kind: "later" }, bring: BRING_NONE });
		assert(second.status === 201, `the copy of the copy: ${second.status} ${JSON.stringify(second.body)}`);
		giveFolder(second.body.roomId as string);
		const later = policyStore.readPersistentRoomDefaultCapabilityPolicy(second.body.roomId as string)!.modes.write;
		const picked = path.join(home, "Documents", `gen-picked-${canChange}`);
		fs.mkdirSync(picked, { recursive: true });
		const atOnce = await create(first, { name: `Gen Picked ${canChange}`, folder: { kind: "other", path: picked }, bring: BRING_NONE });
		assert(atOnce.status === 201, `the copy with a folder picked at once: ${atOnce.status} ${JSON.stringify(atOnce.body)}`);
		const now = policyStore.readPersistentRoomDefaultCapabilityPolicy(atOnce.body.roomId as string)!.modes.write;
		assert(later === canChange && now === canChange, `from a room that ${canChange ? "can" : "can't"} change files, two copies on: chosen later ${later ? "can" : "can't"}, picked at once ${now ? "can" : "can't"}`);
	}
});

// --- Nothing moves ---------------------------------------------------------------------------------------

/** Every file under a folder by its bytes' hash, with the folders listed: what "nothing was written" compares. */
function treeOf(root: string): Record<string, string> {
	const found: Record<string, string> = {};
	const walk = (dir: string) => {
		let entries: fs.Dirent[] = [];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			const rel = path.relative(root, full);
			if (entry.isDirectory()) {
				found[`${rel}/`] = "folder";
				walk(full);
			} else if (entry.isFile()) found[rel] = crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex");
		}
	};
	walk(root);
	return found;
}

/** The bodies that name a move, each refused, and their neighbours that name none, each made. */
const MOVE_ASKED = [{ items: true }, { tasks: true }, { items: true, tasks: true }, true, { items: "yes" }, { items: 1 }] as const;
const MOVE_NOT_ASKED = [undefined, { items: false, tasks: false }, {}, false, null] as const;

await row("M16 a Create whose body names a move is refused with its own code and writes nothing in either room; one that names none is made, and the open item and the task stay in the old room only", async () => {
	const from = newRoom("Move Asked Source");
	const codes = plantEverything(from, "M16");
	const app0 = treeOf(appDir);
	for (const move of MOVE_ASKED) {
		const refused = await create(from, { name: "Move Asked Target", folder: { kind: "later" }, bring: BRING_ALL, move });
		assert(refused.status === 400 && refused.body?.code === "no_move" && refused.body?.error === fromRoom.NO_MOVE_SENTENCE, `move ${JSON.stringify(move)}: ${refused.status} ${JSON.stringify(refused.body)}`);
	}
	const app1 = treeOf(appDir);
	const changed = [...new Set([...Object.keys(app0), ...Object.keys(app1)])].filter((rel) => app0[rel] !== app1[rel]);
	assert(changed.length === 0, `a refused Create wrote: ${changed.join(", ")}`);
	for (const [at, move] of MOVE_NOT_ASKED.entries()) {
		const made = await create(from, { name: `Move Not Asked ${at}`, folder: { kind: "later" }, bring: BRING_ALL, ...(move === undefined ? {} : { move }) });
		assert(made.status === 201, `move ${JSON.stringify(move)}: ${made.status} ${JSON.stringify(made.body)}`);
		const to = made.body.roomId as string;
		assert(!entriesOf(to).some((entry) => entry.text.includes(codes.item)) && filesHolding(roomDir(to), codes.item).length === 0, `the open item is in the new room: ${filesHolding(roomDir(to), codes.item)}`);
		assert(schedules.readPersistentRoomScheduleStore(to).jobs.length === 0, "the new room has a task");
	}
	assert(entriesOf(from).some((entry) => entry.text.includes(codes.item) && entry.status === "open"), "the open item stays in the old room");
	assert(schedules.readPersistentRoomScheduleStore(from).jobs.some((job) => job.prompt.includes(codes.task)), "the task stays in the old room");
});

await row("M17 a task due, then running, while rooms are made from its room runs once, in that room only, and keeps its next time", async () => {
	const from = newRoom("Due Source");
	const job = schedules.addPersistentRoomScheduleJob(from, { name: "Due report", type: "interval", schedule: "1h", prompt: "Write the due report", now: new Date(Date.UTC(2026, 10, 9, 8, 0)) });
	const dueAt = new Date(Date.UTC(2026, 10, 9, 9, 5));
	assert(schedules.computePersistentRoomScheduleDueOccurrence(job, { now: dueAt }).due, "the control: the task is due");
	const nextTime = () => schedules.readPersistentRoomScheduleStore(from).jobs.find((entry) => entry.id === job.id)?.nextRunAt;
	const before = nextTime();
	// Made while the task is due and not yet run.
	const whileDue = await create(from, { name: "Made While Due", folder: { kind: "later" }, bring: BRING_ALL });
	assert(whileDue.status === 201, `Create while due: ${whileDue.status} ${JSON.stringify(whileDue.body)}`);
	assert(nextTime() === before, `the next time stays: ${nextTime()} vs ${before}`);
	const first = scanPersistentRoomScheduleDueRuns({ roomId: from, now: dueAt });
	const inNew = scanPersistentRoomScheduleDueRuns({ roomId: whileDue.body.roomId, now: dueAt });
	assert(first.summary.created === 1 && inNew.summary.created === 0, `the due run starts in the old room only: old ${JSON.stringify(first.items)}, new ${JSON.stringify(inNew.items)}`);
	// Made while that run goes.
	const run = runs.listBackgroundRuns({ scope: { kind: "persistent-room", roomId: from }, kind: "scheduled-prompt", limit: 10 })[0];
	runs.updateBackgroundRunStatus(run.runId, "running");
	const whileRunning = await create(from, { name: "Made While Running", folder: { kind: "later" }, bring: BRING_ALL });
	assert(whileRunning.status === 201, `Create while running: ${whileRunning.status} ${JSON.stringify(whileRunning.body)}`);
	const made = [whileDue.body.roomId as string, whileRunning.body.roomId as string];
	const again = [from, ...made].map((roomId) => scanPersistentRoomScheduleDueRuns({ roomId, now: dueAt }).summary.created);
	assert(again.every((created) => created === 0), `no second run, in any room: ${again}`);
	runs.updateBackgroundRunStatus(run.runId, "succeeded");
	const runsIn = (roomId: string) => runs.listBackgroundRuns({ scope: { kind: "persistent-room", roomId }, kind: "scheduled-prompt", limit: 50 }).length;
	assert(runsIn(from) === 1 && made.every((roomId) => runsIn(roomId) === 0), `one run, in the old room: ${runsIn(from)}, ${made.map(runsIn)}`);
	assert(made.every((roomId) => schedules.readPersistentRoomScheduleStore(roomId).jobs.length === 0), "the new rooms have no task");
	assert(nextTime() === before, `the next time stays: ${nextTime()} vs ${before}`);
});

// --- The ticked copies of open items and scheduled tasks, and the Memory switch ----------------------------

const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);

await row("T1 scheduled tasks ticked: each is in the new room too, from its next time on and never for a time already past; one that is off stays off, a one-time task whose time has passed stays behind, and the old room's tasks are as they were", async () => {
	const from = newRoom("Tasks Ticked Source");
	const codes = plantEverything(from, "T1");
	const add = (name: string, type: "once" | "interval" | "cron", schedule: string, now: Date, enabled = true) => schedules.addPersistentRoomScheduleJob(from, { name, type, schedule, prompt: `Write ${name}`, enabled, now });
	const passed = minutesFromNow(-30);
	const ahead = minutesFromNow(300);
	add("hourly", "interval", "1h", minutesFromNow(-90));
	add("hourly off", "interval", "1h", minutesFromNow(-90), false);
	add("daily", "cron", `0 ${passed.getUTCMinutes()} ${passed.getUTCHours()} * * *`, minutesFromNow(-600));
	add("once passed", "once", passed.toISOString(), minutesFromNow(-600));
	add("once ahead", "once", ahead.toISOString(), minutesFromNow(-600));
	const storeFile = schedules.persistentRoomScheduleStorePath(from);
	const before = fs.readFileSync(storeFile, "utf-8");
	const offer = await route("GET", roomPath(from, "/new-room"));
	const created = await create(from, { name: "Tasks Ticked Target", folder: { kind: "later" }, bring: { ...BRING_NONE, tasks: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	assert(fs.readFileSync(storeFile, "utf-8") === before, "the old room's tasks are as they were");
	const olds = new Map(schedules.listPersistentRoomScheduleJobs(from).map((job) => [job.name, job]));
	const copies = schedules.readPersistentRoomScheduleStore(to).jobs;
	assert(copies.map((job) => job.name).sort().join() === [`Weekly ${codes.task}`, "daily", "hourly", "hourly off", "once ahead"].sort().join(), `the tasks in the new room: ${copies.map((job) => job.name)}`);
	assert(offer.body.tasks === copies.length, `the dialog counts what comes along: ${offer.body.tasks} against ${copies.length}`);
	for (const copy of copies) {
		const old = olds.get(copy.name)!;
		assert(copy.id !== old.id && copy.prompt === old.prompt && copy.type === old.type && copy.schedule === old.schedule && copy.enabled === old.enabled && copy.nextRunAt === old.nextRunAt, `${copy.name}: ${JSON.stringify(copy)} against ${JSON.stringify(old)}`);
	}
	const ranAt = (roomId: string, now: Date) => scanPersistentRoomScheduleDueRuns({ roomId, now }).items.filter((item) => item.action === "created").map((item) => item.name).sort().join();
	const now = new Date();
	assert(ranAt(to, now) === "", "nothing runs in the new room for a time already past");
	assert(ranAt(from, now) === "daily,hourly,once passed", "the control: those times were due, and run in the old room");
	assert(ranAt(to, minutesFromNow(31)) === "hourly", "the hourly task runs in the new room at its next time, and the one that is off doesn't");
	assert(ranAt(to, minutesFromNow(24 * 60 - 29)).split(",").includes("daily"), "and the daily one at its own");
	assert(filesHolding(roomDir(to), codes.item).length === 0, "the open item, unticked, stays behind");
});

await row("T2 a room with the copied tasks and open items, unused, keeps Undo, which takes both with it and leaves the old room's as they were; a copied task she changed, turned off or removed, or one of her own, ends Undo", async () => {
	const ticked = { ...BRING_NONE, tasks: true, items: true };
	const from = newRoom("Tasks Undo Source");
	plantEverything(from, "T2");
	const before = killFacts(from);
	const created = await create(from, { name: "Tasks Undo Target", folder: { kind: "later" }, bring: ticked });
	const to = created.body.roomId as string;
	assert(schedules.readPersistentRoomScheduleStore(to).jobs.length === 1, "the control: the task came along");
	assert(startedFromOf((await openRoom(to)).items)?.undo === true, "Undo is offered");
	const undone = await undo(to, from);
	assert(undone.status === 200 && !roomThere(to) && !fs.existsSync(schedules.persistentRoomScheduleStorePath(to)), `Undo: ${undone.status} ${JSON.stringify(undone.body)}`);
	const after = killFacts(from);
	assert(after.notes === before.notes && after.tasks === before.tasks, "the old room's items and tasks are as they were");
	const uses: Array<[string, (roomId: string, jobId: string) => unknown]> = [
		["changed", (roomId, jobId) => schedules.updatePersistentRoomScheduleJob(roomId, { jobId }, { prompt: "Her words" })],
		["turned off", (roomId, jobId) => schedules.setPersistentRoomScheduleJobEnabled(roomId, { jobId }, false)],
		["set to learn nothing", (roomId, jobId) => schedules.updatePersistentRoomScheduleJob(roomId, { jobId }, { memoryOff: true })],
		["set to tell only what's new", (roomId, jobId) => schedules.updatePersistentRoomScheduleJob(roomId, { jobId }, { tellOnlyNew: true })],
		["removed", (roomId, jobId) => schedules.removePersistentRoomScheduleJob(roomId, { jobId })],
		["added", (roomId) => schedules.addPersistentRoomScheduleJob(roomId, { name: "Hers", type: "interval", schedule: "1d", prompt: "Hers" })],
	];
	for (const [use, act] of uses) {
		const made = (await create(from, { name: `Tasks Used ${use}`, folder: { kind: "later" }, bring: ticked })).body.roomId as string;
		act(made, schedules.readPersistentRoomScheduleStore(made).jobs[0].id);
		const refused = await undo(made, from);
		assert(refused.status === 409 && refused.body?.code === "undo_gone" && roomThere(made), `a task ${use}: ${refused.status} ${JSON.stringify(refused.body)}`);
	}
});

await row("T5 a ticked task's own choices come along: one that learns nothing and tells only what's new does both in the new room too, and its neighbour with neither keeps neither", async () => {
	const from = newRoom("Tasks Choices Source");
	plantEverything(from, "T5");
	schedules.addPersistentRoomScheduleJob(from, { name: "quiet", type: "interval", schedule: "1d", prompt: "Write quietly", memoryOff: true, tellOnlyNew: true });
	const choicesOf = (roomId: string) => new Map(schedules.readPersistentRoomScheduleStore(roomId).jobs.map((job) => [job.name, `${job.memoryOff === true}/${job.tellOnlyNew === true}`]));
	const olds = choicesOf(from);
	assert(olds.get("quiet") === "true/true" && [...olds.values()].filter((choices) => choices === "false/false").length === 1, `the control: the old room's choices: ${JSON.stringify([...olds])}`);
	const created = await create(from, { name: "Tasks Choices Target", folder: { kind: "later" }, bring: { ...BRING_NONE, tasks: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const copies = choicesOf(created.body.roomId as string);
	assert(JSON.stringify([...copies].sort()) === JSON.stringify([...olds].sort()), `each copy keeps its own choices: ${JSON.stringify([...copies])} against ${JSON.stringify([...olds])}`);
});

await row("T4 a Create whose tasks couldn't be written, sent again after the old room's task changed, gives the new room the task as it is now and keeps Undo", async () => {
	const from = newRoom("Tasks Resent Source");
	plantEverything(from, "T4");
	const body = { name: "Tasks Resent Target", folder: { kind: "later" }, bring: { ...BRING_NONE, tasks: true }, requestId: "tasks-resent" };
	const letThrough = failRenamesInto(path.dirname(schedules.persistentRoomScheduleStorePath("tasks-resent-target")));
	let first: Awaited<ReturnType<typeof create>>;
	try {
		first = await create(from, body);
	} finally {
		letThrough();
	}
	assert(first.status === 500 && first.body?.code === "not_finished", `the control: the tasks weren't written: ${first.status} ${JSON.stringify(first.body)}`);
	schedules.updatePersistentRoomScheduleJob(from, { jobId: schedules.readPersistentRoomScheduleStore(from).jobs[0].id }, { prompt: "Changed since" });
	const again = await create(from, body);
	const to = again.body.roomId as string;
	assert(schedules.readPersistentRoomScheduleStore(to).jobs.map((job) => job.prompt).join() === "Changed since", "the new room has the task as it is now");
	const undone = await undo(to, from);
	assert(undone.status === 200 && !roomThere(to), `Undo: ${undone.status} ${JSON.stringify(undone.body)}`);
});

await row("T3 open items ticked: each is in the new room too, open, with a new id and the room it came from; the old room keeps them, and neither its notes, unticked, nor its tasks come along", async () => {
	const from = newRoom("Items Ticked Source");
	const codes = plantEverything(from, "T3");
	const before = killFacts(from);
	const created = await create(from, { name: "Items Ticked Target", folder: { kind: "later" }, bring: { ...BRING_NONE, items: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	const item = entriesOf(to).find((entry) => entry.text.includes(codes.item));
	assert(item && item.id !== "m-0020" && item.status === "open" && item.kind === "item" && item.copiedFrom === from, `the copied item: ${JSON.stringify(item)}`);
	for (const what of ["note", "other", "done", "task"] as const) assert(filesHolding(roomDir(to), codes[what]).length === 0, `the ${what} code is in the new room`);
	assert(created.body.carried.notes === 0, `no note is counted: ${JSON.stringify(created.body.carried)}`);
	assert(schedules.readPersistentRoomScheduleStore(to).jobs.length === 0, "the new room has no task");
	const after = killFacts(from);
	assert(after.notes === before.notes && after.tasks === before.tasks, "the old room's items and tasks are as they were");
	// A room still holding the open item a new room starts with, where one does, gives no second one: the copy holds
	// as many as the room it came from, one or none.
	const young = newRoom("Young Source");
	const copy = (await create(young, { name: "Young Target", folder: { kind: "later" }, bring: { ...BRING_NONE, items: true } })).body.roomId as string;
	const starting = (roomId: string) => entriesOf(roomId).filter((entry) => entry.text.includes("Get to know")).length;
	assert(starting(young) <= 1 && starting(copy) === starting(young), `the open item a room starts with: ${starting(young)}, ${starting(copy)}`);
});

await row("S1 a room made from a room where Memory is off starts with Memory off, through the next start's update too, and learns nothing until she turns it on; one made from a room where it is on starts with it on", async () => {
	const { memoryOn } = await import("../src/memory-switch.js");
	const { oneChatOn } = await import("../src/one-chat-switch.js");
	const { runMemoryUpdatePass } = await import("../src/memory-update-pass.js");
	const from = newRoom("Memory Off Source");
	plantConversation(from, [["Asked?", "Answered."]]);
	const switched = await route("PUT", roomPath(from, "/memory-switch"), { on: false });
	assert(switched.status === 200 && !memoryOn(from), `the old room's Memory is off: ${switched.status} ${JSON.stringify(switched.body)}`);
	const made = await create(from, { name: "Memory Off Target", folder: { kind: "later" }, bring: BRING_NONE });
	assert(made.status === 201, `Create: ${made.status} ${JSON.stringify(made.body)}`);
	const to = made.body.roomId as string;
	assert(!memoryOn(to), "the new room starts with Memory on");
	const oneChatBefore = oneChatOn(to);
	await runMemoryUpdatePass();
	assert(!memoryOn(to), "the next start's update turned Memory on");
	assert(oneChatBefore, "it is one chat from its start, as every new room");
	const opened = await openRoom(to);
	assert(startedFromOf(opened.items)?.undo === true, "opening it leaves Undo");
	const offLearns = await learnAfterSaying(to, opened.threadId, opened.items, "OFFLEARNCODE");
	assert(offLearns.length === 0, `it learned with Memory off: ${offLearns.length} requests`);
	const on = await route("PUT", roomPath(to, "/memory-switch"), { on: true });
	assert(on.status === 200 && memoryOn(to), `she turns it on: ${on.status} ${JSON.stringify(on.body)}`);
	assert((await learnAfterSaying(to, opened.threadId, await readThread(to, opened.threadId), "ONLEARNCODE")).length > 0, "the control: once on, it learns");
	const onFrom = newRoom("Memory On Source");
	const onMade = await create(onFrom, { name: "Memory On Target", folder: { kind: "later" }, bring: BRING_NONE });
	assert(memoryOn(onFrom) && memoryOn(onMade.body.roomId), "from a room where it is on, it starts on");
	const undone = await undo(onMade.body.roomId, onFrom);
	assert(undone.status === 200, `and, unused, it is undone: ${undone.status} ${JSON.stringify(undone.body)}`);
});

await row("S2 a room made from one whose Memory switch was never set starts as any new room does, with Memory on", async () => {
	const { memoryOn } = await import("../src/memory-switch.js");
	const from = newRoom("Never Set Source");
	fs.rmSync(path.join(roomDir(from), "runtime", "memory-switch.json"));
	const made = await create(from, { name: "Never Set Target", folder: { kind: "later" }, bring: BRING_NONE });
	assert(made.status === 201 && memoryOn(made.body.roomId), `Memory in the new room: ${made.status} ${JSON.stringify(made.body)}`);
});

// --- Undo -----------------------------------------------------------------------------------------------

function startedFromOf(items: any[]): any {
	return items.find((item) => item?.startedFrom)?.startedFrom;
}

/** Fails the next rename onto `file`, as a full disk would. */
function failNextRenameOnto(file: string): void {
	const renameSync = fs.renameSync;
	fs.renameSync = function (this: unknown, ...args: Parameters<typeof renameSync>) {
		if (path.resolve(String(args[1])) === path.resolve(file)) {
			fs.renameSync = renameSync;
			syncBuiltinESMExports();
			throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
		}
		return renameSync.apply(fs, args);
	} as typeof fs.renameSync;
	syncBuiltinESMExports();
}

/** Records an occurrence as run in the room, as the due scan and its run leave it. */
function runOccurrence(roomId: string, jobId: string, dueAt: string, now: Date): string {
	const preflight = scheduledRuns.createScheduledPromptBackgroundRunPreflight({ roomId, scheduleJobId: jobId, trigger: "schedule-due", dueAt, now });
	runs.updateBackgroundRunStatus(preflight.run.runId, "succeeded");
	return preflight.run.runId;
}

await row("U1 Undo is offered after opening the new room, the Memory update written again for its open chat, and a reload; it removes the new room and the old room's line, and leaves the old room's open item and task as they were", async () => {
	const from = newRoom("Undo Source");
	plantEverything(from, "U1");
	const fromThread = openConversation(from)!.threadId;
	const before = killFacts(from);
	const created = await createAll(from, "Undo Target");
	assert(created.status === 201, `Create: ${created.status}`);
	const to = created.body.roomId as string;
	const updateRecord = () => JSON.parse(fs.readFileSync(path.join(agentsRoot, to, "runtime", "memory-update.json"), "utf-8"));
	assert(updateRecord().chat === undefined, `a new room's update is done for no chat yet: ${JSON.stringify(updateRecord())}`);
	const opened = await openRoom(to);
	assert(startedFromOf(opened.items)?.undo === true, `Undo offered on opening: ${JSON.stringify(opened.items)}`);
	// The update writes its record again for the chat the room now has open: the room's own write, never hers.
	const { runMemoryUpdate } = await import("../src/memory-update-pass.js");
	assert(await runMemoryUpdate(to) === "done" && updateRecord().chat === opened.threadId, `the update is done for the open chat: ${JSON.stringify(updateRecord())}`);
	const reloaded = await readThread(to, opened.threadId);
	assert(startedFromOf(reloaded)?.undo === true, "Undo offered after a reload, the update's record written again");
	const oldLine = (await readThread(from, fromThread)).find((item) => item?.startedHere);
	assert(oldLine?.startedHere?.room?.id === to, `the old room's line names the new room: ${JSON.stringify(oldLine)}`);
	const undone = await undo(to, from);
	assert(undone.status === 200, `Undo: ${undone.status} ${JSON.stringify(undone.body)}`);
	assert(!roomThere(to), "the new room is gone");
	const after = killFacts(from);
	assert(after.notes === before.notes && after.tasks === before.tasks, `the old room's notes and tasks are as they were: ${JSON.stringify(after)} vs ${JSON.stringify(before)}`);
	assert(!(await readThread(from, fromThread)).some((item) => item?.startedHere), "the old room's line is gone");
	const rooms = fs.readdirSync(agentsRoot).sort();
	const again = await undo(to, from);
	assert(again.status === 200 && again.body.alreadyUndone === true && JSON.stringify(fs.readdirSync(agentsRoot).sort()) === JSON.stringify(rooms), `sent again: ${again.status} ${JSON.stringify(again.body)}`);
	assert(JSON.stringify(killFacts(from)) === JSON.stringify(after), "sent again, nothing changed");
});

await row("U2 Undo ends at her first use: a note edited, a file added, any room setting changed (her Memory switch too) or a message; and once the old room is archived or deleted", async () => {
	const uses: Array<[string, (to: string) => Promise<void> | void]> = [
		["a note edited", (to) => {
			const doc = memoryEntries.cloneDocument(memoryStore.loadMemoryDocument(to).doc);
			doc.topics.flatMap((topic) => topic.entries)[0].text = "- Her own words now.";
			memoryStore.writeMemoryDocument(to, doc, { why: "user_edit", snapshotLabel: "edit", operation: "edit" });
		}],
		["a file added", (to) => fs.writeFileSync(path.join(shelf.persistentRoomShelfDirPath(to), "hers.txt"), "hers\n")],
		["a setting changed", (to) => instructions.writePersistentRoomInstructions(to, "Her instructions.")],
		// Each switched from what it is, through the route Room settings uses.
		...([
			["the quick checkpoint switch", "/maintenance-settings", (to: string) => ({ quickCheckpointAutoApply: !maintenance.readPersistentRoomMaintenanceSettings(to).quickCheckpointAutoApply })],
			["the second approval switch", "/maintenance-settings", (to: string) => ({ fastPathSecondApproval: !maintenance.readPersistentRoomMaintenanceSettings(to).fastPathSecondApproval })],
			["Run without asking", "/bash-settings", (to: string) => ({ autoApprove: !bash.readPersistentRoomBashSettings(to).autoApprove, protection: protection.persistentRoomProtection(to) })],
			["the reasoning effort", "/models", () => ({ effort: "high" })],
			["the global instructions switch", "/instructions/global", () => ({ enabled: false })],
			// Beside the update's record, in the same folder: her switch is hers.
			["the Memory switch", "/memory-switch", (to: string) => ({ on: !memorySwitch.memoryOn(to) })],
		] as const).map(([use, tail, body]): [string, (to: string) => Promise<void>] => [use, async (to) => {
			const changed = await route("PUT", roomPath(to, tail), body(to));
			assert(changed.status === 200, `${use}: ${changed.status} ${JSON.stringify(changed.body)}`);
		}]),
		["a run", (to) => {
			const job = schedules.addPersistentRoomScheduleJob(to, { name: "Her task", type: "interval", schedule: "1h", prompt: "Hers", now: new Date(Date.UTC(2026, 10, 2, 8, 0)) });
			runOccurrence(to, job.id, new Date(Date.UTC(2026, 10, 2, 9, 0)).toISOString(), new Date(Date.UTC(2026, 10, 2, 9, 1)));
		}],
		["a message", async (to) => {
			const opened = await openRoom(to);
			await route("PUT", roomPath(to, `/threads/${opened.threadId}`), { state: "active", origin: "home", items: [...opened.items, { kind: "user", id: "u-hers", text: "Her message." }] });
		}],
	];
	for (const [use, act] of uses) {
		const from = newRoom(`Used ${use}`);
		plantEverything(from, "U2");
		const created = await createAll(from, `Used Target ${use}`);
		const to = created.body.roomId as string;
		await act(to);
		const refused = await undo(to, from);
		assert(refused.status === 409 && refused.body.code === "undo_gone" && roomThere(to), `after ${use}: ${refused.status} ${JSON.stringify(refused.body)}`);
	}
	for (const end of ["archived", "deleted"] as const) {
		const from = newRoom(`Gone ${end}`);
		plantEverything(from, "U2");
		const to = (await createAll(from, `Gone Target ${end}`)).body.roomId as string;
		if (end === "archived") assert((await route("POST", roomPath(from, "/archive"), { confirmation: `DELETE ${from}` })).status === 200, "archived");
		else agents.purgePersistentAgent(from, { confirmation: `DELETE ${from} FOREVER` });
		const opened = await openRoom(to);
		assert(startedFromOf(opened.items)?.undo === false, `no Undo once the old room is ${end}`);
		const refused = await undo(to, from);
		assert(refused.status >= 400 && roomThere(to), `Undo once the old room is ${end}: ${refused.status}`);
	}
});

await row("U18 a new room under the id of an old room deleted since is another room: Undo of a room made from the old one is no longer offered and deletes nothing", async () => {
	const name = "Reborn Source";
	const from = newRoom(name);
	plantEverything(from, "U18");
	const to = (await createAll(from, "Reborn Target")).body.roomId as string;
	assert(startedFromOf((await openRoom(to)).items)?.undo === true, "the control: Undo is offered while the old room is there");
	agents.purgePersistentAgent(from, { confirmation: `DELETE ${from} FOREVER` });
	const reborn = newRoom(name);
	assert(reborn === from, `the control: the new room took the old room's id: ${reborn} against ${from}`);
	assert(startedFromOf((await openRoom(to)).items)?.undo === false, "no Undo once the old room is gone, though a room of its id is there");
	const refused = await undo(to, from);
	assert(refused.status === 409 && refused.body?.code === "undo_gone" && roomThere(to), `Undo: ${refused.status} ${JSON.stringify(refused.body)}`);
});

await row("C6 a Create whose name makes an id another build holds takes another id, and two Creates at once from two rooms with names that make one id make two rooms, each with only its own room's notes", async () => {
	const first = newRoom("Slug Source One");
	const second = newRoom("Slug Source Two");
	plantMemory(first, { note: "SLUGONE", other: "SLUGONEOTHER", item: "SLUGONEITEM", done: "SLUGONEDONE" });
	plantMemory(second, { note: "SLUGTWO", other: "SLUGTWOOTHER", item: "SLUGTWOITEM", done: "SLUGTWODONE" });
	// A build of that id still under way, as another Create's is between its reservation and its rename.
	const slug = createModule.persistentAgentSlugFromDisplayName("Slug Held");
	const live = path.join(agentsRoot, `${createModule.ROOM_BEING_BUILT_PREFIX}${slug}-${crypto.randomUUID()}`);
	fs.mkdirSync(path.join(live, slug), { recursive: true });
	try {
		const held = await create(first, { name: "Slug Held", folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true } });
		assert(held.status === 201 && held.body.roomId !== slug, `the Create takes another id: ${held.status} ${JSON.stringify(held.body)}`);
		assert(fs.existsSync(path.join(live, slug)) && !roomThere(slug), "the other build is left as it was");
	} finally {
		fs.rmSync(live, { recursive: true, force: true });
	}
	const [one, two] = await Promise.all([
		create(first, { name: "Slug Copy", folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true } }),
		create(second, { name: "Slug-Copy", folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true } }),
	]);
	assert(one.status === 201 && two.status === 201, `both Creates: ${one.status} ${JSON.stringify(one.body)} / ${two.status} ${JSON.stringify(two.body)}`);
	const [oneId, twoId] = [one.body.roomId as string, two.body.roomId as string];
	assert(oneId !== twoId && roomThere(oneId) && roomThere(twoId), `two rooms: ${oneId} ${twoId}`);
	assert(memoryText(oneId).includes("SLUGONE") && !memoryText(oneId).includes("SLUGTWO") && memoryText(twoId).includes("SLUGTWO") && !memoryText(twoId).includes("SLUGONE"), "each new room holds its own room's notes only");
});

await row("C4 a Create sent again after its answer was lost answers with the room it made and makes no second one; another Create of that name is refused", async () => {
	const from = newRoom("Again Source");
	const body = { name: "Again Target", folder: { kind: "later" }, bring: BRING_NONE, requestId: "create-again-1" };
	const first = await create(from, body);
	assert(first.status === 201, `Create: ${first.status} ${JSON.stringify(first.body)}`);
	const rooms = fs.readdirSync(agentsRoot).sort().join();
	const again = await create(from, body);
	assert(again.status === 201 && again.body.roomId === first.body.roomId && JSON.stringify(again.body) === JSON.stringify(first.body), `sent again: ${again.status} ${JSON.stringify(again.body)}`);
	assert(fs.readdirSync(agentsRoot).sort().join() === rooms, "no second room");
	const other = await create(from, { ...body, requestId: "create-again-2" });
	assert(other.status === 409 && other.body.code === "display_name_taken", `another Create of that name: ${other.status} ${JSON.stringify(other.body)}`);
});

await row("N1 Not now writes only into a room that is there, with a topic no longer than a topic's name may be", async () => {
	const room = newRoom("Not Now Source");
	assert((await route("POST", roomPath(room, "/new-room-card/not-now"), { topic: "Pallets" })).status === 200, "Not now in a room that is there");
	const long = await route("POST", roomPath(room, "/new-room-card/not-now"), { topic: "x".repeat(5000) });
	assert(long.status === 400 && !fs.readFileSync(path.join(roomDir(room), "runtime", "new-room-card.json"), "utf-8").includes("x".repeat(200)), `a topic too long: ${long.status} ${JSON.stringify(long.body)}`);
	const archived = newRoom("Not Now Archived");
	assert((await route("POST", roomPath(archived, "/archive"), { confirmation: `DELETE ${archived}` })).status === 200, "archived");
	const refused = await route("POST", roomPath(archived, "/new-room-card/not-now"), { topic: "Pallets" });
	assert(refused.status === 404 && !fs.existsSync(path.join(roomDir(archived), "runtime", "new-room-card.json")), `an archived room: ${refused.status} ${JSON.stringify(refused.body)}`);
	const missing = await route("POST", roomPath("not-now-missing", "/new-room-card/not-now"), { topic: "Pallets" });
	assert(missing.status === 404 && !fs.existsSync(roomDir("not-now-missing")), `a room that doesn't exist: ${missing.status}`);
});

await row("Q8 the quote starts after what the room last learned: a learned exchange is neither counted nor quoted, while the later ones are", async () => {
	const from = newRoom("Learned Quote Source");
	plantConversation(from, [["Asked LEARNEDCODEQ8?", "Answered LEARNEDCODEQ8."], ["Asked LATERCODEQ8A?", "Answered LATERCODEQ8A."], ["Asked LATERCODEQ8B?", "Answered LATERCODEQ8B."]]);
	assert((await route("GET", roomPath(from, "/new-room"))).body?.quote === 6, "the control: before any learn, every exchange counts");
	const thread = openConversation(from)!;
	const sessionFile = agents.createPersistentAgentInstance(from).resolveRootRelativePath((thread.runtime as any).sessionFileRelPath, "session");
	(await import("../src/room-learned-mark.js")).addLearnedEntries(sessionFile, sessionMessageIds(from).slice(0, 2));
	const offer = await route("GET", roomPath(from, "/new-room"));
	assert(offer.status === 200 && offer.body.quote === 4, `the dialog counts only what came after the learn: ${offer.body?.quote}`);
	const created = await create(from, { name: "Learned Quote Target", folder: { kind: "later" }, bring: { ...BRING_NONE, quote: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	assert(filesHolding(roomDir(to), "LATERCODEQ8A").length > 0 && filesHolding(roomDir(to), "LATERCODEQ8B").length > 0, "the control: the later exchanges are quoted");
	assert(filesHolding(roomDir(to), "LEARNEDCODEQ8").length === 0, `the learned exchange is in the new room: ${filesHolding(roomDir(to), "LEARNEDCODEQ8")}`);
});

await row("Q10 what was said with Memory off is neither counted nor quoted, so a new room never learns it, while the exchange after it is", async () => {
	const from = newRoom("Off Quote Source");
	plantConversation(from, [["Asked OFFCODEQ10?", "Answered OFFCODEQ10."], ["Asked ONCODEQ10?", "Answered ONCODEQ10."]]);
	const sessionFile = agents.createPersistentAgentInstance(from).resolveRootRelativePath((openConversation(from)!.runtime as any).sessionFileRelPath, "session");
	(await import("../src/room-segment-marks.js")).addMarks(sessionFile, "learningOff", sessionMessageIds(from).slice(0, 2));
	const offer = await route("GET", roomPath(from, "/new-room"));
	assert(offer.status === 200 && offer.body.quote === 2, `the dialog counts only what was said with Memory on: ${offer.body?.quote}`);
	const created = await create(from, { name: "Off Quote Target", folder: { kind: "later" }, bring: { ...BRING_NONE, quote: true } });
	const to = created.body.roomId as string;
	assert(filesHolding(roomDir(to), "ONCODEQ10").length > 0, "the control: the exchange with Memory on is quoted");
	assert(filesHolding(roomDir(to), "OFFCODEQ10").length === 0, `what was said with Memory off is in the new room: ${filesHolding(roomDir(to), "OFFCODEQ10")}`);
});

/** She says a fact in the room's open conversation and it is answered, then a learn is asked: the learner's requests. */
async function learnAfterSaying(roomId: string, threadId: string, items: any[], code: string): Promise<string[]> {
	const saved = await route("PUT", roomPath(roomId, `/threads/${threadId}`), { state: "active", origin: "home", items: [...items, { kind: "user", id: `u_${code}`, text: `FACT The dock code is ${code}.` }, { kind: "assistant", id: `a_${code}`, text: `Noted, ${code}.` }] });
	assert(saved.status === 200, `the turn's save: ${saved.status}`);
	const session = agents.openPersistentAgentPiSessionManager(roomId, openConversation(roomId)!.runtime as any, repoRoot);
	session.appendMessage({ role: "user", content: `FACT The dock code is ${code}.`, timestamp: Date.now() });
	session.appendMessage({ role: "assistant", content: [{ type: "text", text: `Noted, ${code}.` }], api: "openai-completions", provider: "fake-gpt", model: "gpt-fake", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() } as any);
	const before = requestsHeard.length;
	const learning = await import("../src/memory-learn.js");
	learning.requestLearn(roomId, threadId, "now");
	await learning.learnsSettledForTests();
	return requestsHeard.slice(before).filter((request) => request.includes(LEARN_TASK));
}

await row("Q9 the new room's learner never reads the quote: its request holds the room's own chat and no quoted code", async () => {
	const from = newRoom("Learner Quote Source");
	plantConversation(from, [["What about LEARNQUOTECODE?", "Here is LEARNQUOTECODE, answered."]]);
	const created = await create(from, { name: "Learner Quote Target", folder: { kind: "later" }, bring: { ...BRING_NONE, quote: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	plantMemoryOn(roomDir(to), new Date(Date.now() - 60_000));
	plantLearnStart(roomDir(to), null);
	const { threadId, items } = await openRoom(to);
	assert(JSON.stringify(items).includes("LEARNQUOTECODE"), "the control: the first conversation opens with the quote");
	const learnRequests = await learnAfterSaying(to, threadId, items, "OWNLEARNCODE");
	assert(learnRequests.length > 0 && learnRequests.every((request) => request.includes("OWNLEARNCODE")), `the control: the learner read the room's own chat: ${learnRequests.length} learn requests`);
	assert(!learnRequests.some((request) => request.includes("LEARNQUOTECODE")), "the learner's request holds the quoted code");
});

await row("Q4 a cut between the first conversation's save and the quote's hand-off leaves no second copy: the next save drops it, and a new conversation never takes it", async () => {
	const from = newRoom("Cut Quote Source");
	plantConversation(from, [["What about CUTQUOTECODE?", "Here is CUTQUOTECODE, answered."]]);
	const created = await create(from, { name: "Cut Quote Target", folder: { kind: "later" }, bring: { ...BRING_NONE, quote: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	const held = path.join(roomDir(to), "runtime", "held-quote.json");
	const rmSync = fs.rmSync;
	fs.rmSync = function (this: unknown, ...args: Parameters<typeof rmSync>) {
		if (path.resolve(String(args[0])) === held) {
			fs.rmSync = rmSync;
			throw Object.assign(new Error("cut"), { code: "EIO" });
		}
		return rmSync.apply(fs, args);
	} as typeof fs.rmSync;
	const threadId = `pi_${to.replace(/[^a-z0-9]/gi, "")}_cut`;
	await route("PUT", roomPath(to, `/threads/${threadId}`), { state: "active", origin: "home", items: [] });
	fs.rmSync = rmSync;
	assert(fs.existsSync(held) && JSON.stringify(await readThread(to, threadId)).includes("CUTQUOTECODE"), "the control: the conversation holds the quote, and the held copy is left");
	const items = await readThread(to, threadId);
	assert((await route("PUT", roomPath(to, `/threads/${threadId}`), { state: "active", origin: "home", items })).status === 200, "the next save");
	assert(!fs.existsSync(held), "the next save of that conversation drops the held copy");
	const fresh = await openRoom(to, `pi_${to.replace(/[^a-z0-9]/gi, "")}_fresh`);
	assert(!JSON.stringify(fresh.items).includes("CUTQUOTECODE"), `a new conversation takes no quote: ${JSON.stringify(fresh.items)}`);
});

await row("Q5 a cut between the quote's going into the first conversation's session and that conversation's first save leaves no copy that no conversation names: the next conversation's hand-off removes it", async () => {
	const from = newRoom("Orphan Quote Source");
	plantConversation(from, [["What about ORPHANQUOTE?", "Here is ORPHANQUOTE, answered."]]);
	const created = await create(from, { name: "Orphan Quote Target", folder: { kind: "later" }, bring: { ...BRING_NONE, quote: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	const threadsDir = path.join(roomDir(to), "runtime", "threads");
	const mkdirSync = fs.mkdirSync;
	fs.mkdirSync = function (this: unknown, ...args: Parameters<typeof mkdirSync>) {
		if (path.resolve(String(args[0])) === threadsDir) {
			fs.mkdirSync = mkdirSync;
			throw Object.assign(new Error("cut"), { code: "EIO" });
		}
		return mkdirSync.apply(this, args);
	} as typeof fs.mkdirSync;
	const cutId = `pi_${to.replace(/[^a-z0-9]/gi, "")}_orphan`;
	try {
		await route("PUT", roomPath(to, `/threads/${cutId}`), { state: "active", origin: "home", items: [] });
	} finally {
		fs.mkdirSync = mkdirSync;
	}
	const cutLeft = filesHolding(roomDir(to), "ORPHANQUOTE").filter((file) => !file.endsWith("held-quote.json"));
	assert(cutLeft.length > 0 && !fs.existsSync(path.join(threadsDir, `${cutId}.json`)), `the control: the session holds the quote and no conversation names it: ${JSON.stringify(cutLeft)}`);
	const nextId = `pi_${to.replace(/[^a-z0-9]/gi, "")}_next`;
	const next = await openRoom(to, nextId);
	assert(JSON.stringify(next.items).includes("ORPHANQUOTE"), "the next conversation takes the quote");
	const left = filesHolding(roomDir(to), "ORPHANQUOTE");
	assert(cutLeft.every((file) => !left.includes(file)), `the cut's copy is gone: ${JSON.stringify(left)}`);
});

await row("Q6 a kill before the held quote's rename leaves a copy beside it; the next conversation's hand-off removes it with the held quote", async () => {
	const from = newRoom("Torn Quote Source");
	plantConversation(from, [["What about TORNQUOTE?", "Here is TORNQUOTE, answered."]]);
	const created = await create(from, { name: "Torn Quote Target", folder: { kind: "later" }, bring: { ...BRING_NONE, quote: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	const held = path.join(roomDir(to), "runtime", "held-quote.json");
	// As a kill leaves it: the copy written beside the held quote, never renamed onto it, and never cleaned up.
	const rmSync = fs.rmSync;
	fs.renameSync = function (this: unknown, ...args: Parameters<typeof renameSync>) {
		if (path.resolve(String(args[1])) === held) {
			fs.renameSync = renameSync;
			throw Object.assign(new Error("killed"), { code: "EIO" });
		}
		return renameSync.apply(fs, args);
	} as typeof fs.renameSync;
	fs.rmSync = function (this: unknown, ...args: Parameters<typeof rmSync>) {
		if (path.basename(String(args[0])).startsWith("held-quote.json.tmp-")) return;
		return rmSync.apply(fs, args);
	} as typeof fs.rmSync;
	const cutId = `pi_${to.replace(/[^a-z0-9]/gi, "")}_torn`;
	try {
		await route("PUT", roomPath(to, `/threads/${cutId}`), { state: "active", origin: "home", items: [] });
	} finally {
		fs.renameSync = renameSync;
		fs.rmSync = rmSync;
	}
	const torn = filesHolding(roomDir(to), "TORNQUOTE").filter((file) => path.basename(file).startsWith("held-quote.json.tmp-"));
	assert(torn.length > 0, `the control: the cut left a copy beside the held quote: ${JSON.stringify(filesHolding(roomDir(to), "TORNQUOTE"))}`);
	const next = await openRoom(to, `pi_${to.replace(/[^a-z0-9]/gi, "")}_after`);
	assert(JSON.stringify(next.items).includes("TORNQUOTE"), "the next conversation takes the quote");
	const left = filesHolding(roomDir(to), "TORNQUOTE").filter((file) => path.basename(file).startsWith("held-quote.json"));
	assert(left.length === 0, `no copy of the held quote is left: ${JSON.stringify(left)}`);
});

await row("Q7 a kill before the first conversation's record lands leaves a copy beside it; a conversation opened after removes it", async () => {
	const from = newRoom("Torn Record Source");
	plantConversation(from, [["What about TORNRECORD?", "Here is TORNRECORD, answered."]]);
	const created = await create(from, { name: "Torn Record Target", folder: { kind: "later" }, bring: { ...BRING_NONE, quote: true } });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	const cutId = `pi_${to.replace(/[^a-z0-9]/gi, "")}_cut`;
	const record = path.join(roomDir(to), "runtime", "threads", `${cutId}.json`);
	// As a kill leaves it: the record written beside its file, never renamed onto it, and never cleaned up.
	const rmSync = fs.rmSync;
	fs.renameSync = function (this: unknown, ...args: Parameters<typeof renameSync>) {
		if (path.resolve(String(args[1])) === record) {
			fs.renameSync = renameSync;
			throw Object.assign(new Error("killed"), { code: "EIO" });
		}
		return renameSync.apply(fs, args);
	} as typeof fs.renameSync;
	fs.rmSync = function (this: unknown, ...args: Parameters<typeof rmSync>) {
		if (path.basename(String(args[0])).startsWith(`${cutId}.json.tmp-`)) return;
		return rmSync.apply(fs, args);
	} as typeof fs.rmSync;
	try {
		await route("PUT", roomPath(to, `/threads/${cutId}`), { state: "active", origin: "home", items: [] });
	} finally {
		fs.renameSync = renameSync;
		fs.rmSync = rmSync;
	}
	const torn = (file: string) => path.basename(file).startsWith(`${cutId}.json.tmp-`);
	assert(filesHolding(roomDir(to), "TORNRECORD").some(torn), `the control: the cut left the record's copy holding the quote: ${JSON.stringify(filesHolding(roomDir(to), "TORNRECORD"))}`);
	const next = await openRoom(to, `pi_${to.replace(/[^a-z0-9]/gi, "")}_later`);
	assert(JSON.stringify(next.items).includes("TORNRECORD"), "the next conversation takes the quote");
	assert(!filesHolding(roomDir(to), "TORNRECORD").some(torn), `no copy of the cut conversation's record is left: ${JSON.stringify(filesHolding(roomDir(to), "TORNRECORD"))}`);
});

await row("L3 the old room's line stays when the empty conversation it went into is deleted, as a page leaving one does", async () => {
	const from = newRoom("Empty Leave Source");
	const empty = (await openRoom(from, "pi_emptyleave_first")).threadId;
	const created = await create(from, { name: "Empty Leave Target", folder: { kind: "later" }, bring: BRING_NONE });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	assert((await readThread(from, empty)).some((item) => item.startedHere), "the control: the line went into the open, empty conversation");
	const deleted = await route("DELETE", roomPath(from, `/threads/${empty}`));
	assert(deleted.status === 200, `the delete: ${deleted.status} ${JSON.stringify(deleted.body)}`);
	const next = await openRoom(from, "pi_emptyleave_next");
	assert(next.items.filter((item) => item.startedHere).length === 1, `the next conversation shows the line once: ${JSON.stringify(next.items)}`);
});

await row("N2 a malformed room id on the new routes is answered 400, as the routes beside them answer it; a well-formed one that isn't there, 404", async () => {
	const bad = "Not..A Room";
	const asked = [
		await route("GET", roomPath(bad, "/new-room")),
		await route("GET", roomPath(bad, "/new-room/name-taken?name=X")),
		await route("POST", roomPath(bad, "/new-room"), { name: "X", folder: { kind: "later" }, bring: BRING_NONE }),
		await route("POST", roomPath(bad, "/new-room/undo"), { room: "some-room" }),
		await route("POST", roomPath(bad, "/new-room-card/not-now"), { topic: "X" }),
	];
	assert(asked.every((answer) => answer.status === 400), `a malformed id: ${JSON.stringify(asked.map((answer) => [answer.status, answer.body]))}`);
	assert((await route("GET", roomPath("no-such-room", "/new-room"))).status === 404, "the control: a well-formed id that isn't there");
});

await row("N3 a copied note whose room, edited by hand, is no room id reads as another room, and the room's notes still list; its neighbour names its room", async () => {
	const from = newRoom("Hand Edit Source");
	plantMemory(from, { note: "NOTECODEN3", other: "OTHERCODEN3", item: "ITEMCODEN3", done: "DONECODEN3" });
	const made = await create(from, { name: "Hand Edit Target", folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true } });
	assert(made.status === 201, `Create: ${made.status} ${JSON.stringify(made.body)}`);
	const to = made.body.roomId as string;
	const file = path.join(roomDir(to), "L1b", "current.md");
	const lines = fs.readFileSync(file, "utf-8").split("\n");
	// The mark above the first copied note, as a person might edit it: a name with capitals, which no room id has.
	const at = lines.findIndex((line, index) => line.includes(`copiedFrom=${from}`) && (lines[index + 1] ?? "").includes("NOTECODEN3"));
	assert(at >= 0, `the control: the copied note's mark names the room: ${lines.join("\n")}`);
	lines[at] = lines[at].replace(`copiedFrom=${from}`, "copiedFrom=Old-Room");
	fs.writeFileSync(file, lines.join("\n"));
	const listed = await route("GET", roomPath(to, "/memory/entries"));
	assert(listed.status === 200, `the room's notes list: ${listed.status} ${JSON.stringify(listed.body).slice(0, 400)}`);
	const copiedOf = (code: string) => JSON.stringify(listed.body).includes(code) ? findEntry(listed.body, code)?.copied?.room : undefined;
	assert(JSON.stringify(copiedOf("NOTECODEN3")) === JSON.stringify({ is: "another" }), `the hand-edited note reads another room: ${JSON.stringify(copiedOf("NOTECODEN3"))}`);
	assert(copiedOf("OTHERCODEN3")?.id === from, `its neighbour names its room: ${JSON.stringify(copiedOf("OTHERCODEN3"))}`);
});

/** The entry of a memory entries answer whose text holds `code`, wherever the answer nests it. */
function findEntry(answer: unknown, code: string): any {
	if (Array.isArray(answer)) {
		for (const item of answer) {
			const found = findEntry(item, code);
			if (found) return found;
		}
		return undefined;
	}
	if (answer && typeof answer === "object") {
		const entry = answer as Record<string, unknown>;
		if (typeof entry.text === "string" && entry.text.includes(code)) return entry;
		for (const value of Object.values(entry)) {
			const found = findEntry(value, code);
			if (found) return found;
		}
	}
	return undefined;
}

await row("P5 a shared server names no room in the lines or a copied note, where the computer names it", async () => {
	const from = newRoom("Shared Read Source");
	const to = (await create(from, { name: "Shared Read Target", folder: { kind: "later" }, bring: BRING_NONE })).body.roomId as string;
	const desktop = fromRoom.roomLinesReaderFor(to, false).room(from);
	assert(desktop.is === "room" && desktop.id === from, `the control: the computer names the room: ${JSON.stringify(desktop)}`);
	const { output } = await child("shared", home, undefined, { SHARED_ROOMS: `${to},${from}` });
	const line = output.split("\n").find((text) => text.startsWith("SHARED "));
	assert(line && JSON.parse(line.slice("SHARED ".length)).is === "another", `a shared server reads it as another room: ${output.slice(-1500)}`);
});

await row("U3 Undo removes the folder the dialog made only while it is empty", async () => {
	for (const [what, leave] of [["empty", false], ["with her file", true]] as const) {
		const from = newRoom(`Folder ${what}`);
		const folder = giveFolder(from);
		const created = await create(from, { name: `Inside ${what}`, folder: { kind: "inside" }, bring: BRING_NONE });
		assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
		const madeFolder = path.join(folder, `Inside ${what}`);
		assert(fs.statSync(madeFolder).isDirectory(), "the folder was made inside the old one");
		if (leave) fs.writeFileSync(path.join(madeFolder, "hers.txt"), "hers\n");
		const undone = await undo(created.body.roomId, from);
		assert(undone.status === 200, `Undo: ${undone.status} ${JSON.stringify(undone.body)}`);
		assert(fs.existsSync(madeFolder) === leave, `the ${what} folder ${leave ? "stays" : "goes"}`);
	}
});

// --- The old room's line ----------------------------------------------------------------------------------

await row("L1 the old room's line survives a save from a second open window", async () => {
	const from = newRoom("Window Source");
	plantEverything(from, "L1");
	const threadId = openConversation(from)!.threadId;
	const stale = await readThread(from, threadId);
	const created = await createAll(from, "Window Target");
	assert(created.status === 201, `Create: ${created.status}`);
	const saved = await route("PUT", roomPath(from, `/threads/${threadId}`), { state: "active", origin: "home", items: [...stale, { kind: "user", id: "u-second", text: "From the second window." }] });
	assert(saved.status === 200, `the second window's save: ${saved.status}`);
	const after = await readThread(from, threadId);
	assert(after.some((item) => item?.startedHere?.room?.id === created.body.roomId) && after.some((item) => item?.id === "u-second"), `the line and the save both stand: ${JSON.stringify(after.map((item) => item?.id))}`);
});

await row("L2 a save that still holds a line the server removed never brings it back; one holding a line still there keeps it", async () => {
	const roomId = newRoom("Removed Line Room");
	const threadId = openConversation(roomId)?.threadId ?? (await openRoom(roomId), openConversation(roomId)!.threadId);
	const card = (title: string) => ({ scheduled: false, atAnswerEnd: true, topics: [{ title, isNew: true, notes: 3 }] });
	assert(fromRoom.showNewRoomCard(roomId, card("Pallets")) && fromRoom.showNewRoomCard(roomId, card("Forklifts")), "two cards");
	const shown = await readThread(roomId, threadId);
	assert(shown.filter((item) => item?.roomCard).length === 2, `both cards shown: ${JSON.stringify(shown.map((item) => item?.id))}`);
	const notNow = await route("POST", roomPath(roomId, "/new-room-card/not-now"), { topic: "Pallets" });
	assert(notNow.status === 200, `Not now: ${notNow.status}`);
	// The window still shows both cards when it saves.
	const saved = await route("PUT", roomPath(roomId, `/threads/${threadId}`), { state: "active", origin: "home", items: [...shown, { kind: "user", id: "u-after", text: "Saved after Not now." }] });
	assert(saved.status === 200, `the save: ${saved.status}`);
	const after = await readThread(roomId, threadId);
	assert(!after.some((item) => item?.roomCard?.topic === "Pallets"), `the card she said Not now to stays gone: ${JSON.stringify(after.map((item) => item?.id))}`);
	assert(after.some((item) => item?.roomCard?.topic === "Forklifts") && after.some((item) => item?.id === "u-after"), "the other card and the save stand");
});

// --- Hidden rooms and folders -------------------------------------------------------------------------------

await row("H1 a room made from a hidden room is hidden, and Undo clears the hide; one from a room not hidden is not", async () => {
	const hiddenFrom = newRoom("Hidden Source");
	remoteRoomExposure.setExposed(hiddenFrom, false);
	const offer = await route("GET", roomPath(hiddenFrom, "/new-room"));
	assert(offer.body?.hidden === true, "the dialog says so");
	const created = await create(hiddenFrom, { name: "Hidden Target", folder: { kind: "later" }, bring: BRING_NONE });
	const to = created.body.roomId as string;
	assert(remoteRoomExposure.isHidden(to), "the new room is hidden");
	const undone = await undo(to, hiddenFrom);
	assert(undone.status === 200 && !remoteRoomExposure.isHidden(to), `Undo clears the hide: ${undone.status} ${JSON.stringify(undone.body)}`);
	const openFrom = newRoom("Shown Source");
	const shown = await create(openFrom, { name: "Shown Target", folder: { kind: "later" }, bring: BRING_NONE });
	assert(!remoteRoomExposure.isHidden(shown.body.roomId), "a room from a shown room is shown");
});

await row("H2 a new-folder name that would land outside the old folder is refused and makes nothing; one inside it is made; her own folder of that name is refused and nothing names it, and the record of a Create names a folder only once it has made it", async () => {
	const from = newRoom("Outside Source");
	const folder = giveFolder(from);
	for (const name of [".", "..", "..."]) {
		const before = fs.readdirSync(path.dirname(folder)).sort();
		const refused = await create(from, { name, folder: { kind: "inside" }, bring: BRING_NONE });
		assert(refused.status === 400 && refused.body.code === "folder_outside", `"${name}": ${refused.status} ${JSON.stringify(refused.body)}`);
		assert(JSON.stringify(fs.readdirSync(path.dirname(folder)).sort()) === JSON.stringify(before) && fs.readdirSync(folder).length === 0, `"${name}" made nothing`);
	}
	for (const [name, made] of [["Inside Ok", "Inside Ok"], ["../Escape", "..-Escape"], ["a/b", "a-b"]]) {
		const allowed = await create(from, { name, folder: { kind: "inside" }, bring: BRING_NONE });
		assert(allowed.status === 201 && fs.statSync(path.join(folder, made)).isDirectory(), `"${name}" lands inside as "${made}": ${allowed.status} ${JSON.stringify(allowed.body)}`);
	}
	// Her own empty folder of that name: refused, and no record of the Create names it, so a send again never removes it.
	const hers = path.join(folder, "Hers Already");
	fs.mkdirSync(hers);
	const requests = path.join(roomDir(from), "runtime", "new-room-requests.json");
	const named = () => (fs.existsSync(requests) ? JSON.parse(fs.readFileSync(requests, "utf-8")).requests.map((entry: any) => entry.folderMade).filter(Boolean) : []) as string[];
	const control = await create(from, { name: "Hers Later", folder: { kind: "inside" }, bring: BRING_NONE, requestId: "hers-later" });
	assert(control.status === 201 && named().includes(path.join(folder, "Hers Later")), `the control: an allowed Create's record names its folder: ${control.status} ${named()}`);
	const refused = await create(from, { name: "Hers Already", folder: { kind: "inside" }, bring: BRING_NONE, requestId: "hers-already" });
	assert(refused.status === 409 && refused.body.code === "folder_exists" && fs.statSync(hers).isDirectory(), `her folder: ${refused.status} ${JSON.stringify(refused.body)}`);
	assert(!named().includes(hers), "a record names her folder");
	// The record names a folder only once this Create has made it.
	let namedBeforeMade: boolean | null = null;
	fs.renameSync = function (this: unknown, ...args: Parameters<typeof renameSync>) {
		if (path.resolve(String(args[1])) === requests) {
			const entry = JSON.parse(fs.readFileSync(String(args[0]), "utf-8")).requests.find((kept: any) => kept.id === "made-first");
			if (typeof entry?.folderMade === "string") namedBeforeMade = !fs.existsSync(entry.folderMade);
		}
		return renameSync.apply(fs, args);
	} as typeof fs.renameSync;
	try {
		const made = await create(from, { name: "Made First", folder: { kind: "inside" }, bring: BRING_NONE, requestId: "made-first" });
		assert(made.status === 201, `Create: ${made.status} ${JSON.stringify(made.body)}`);
	} finally {
		fs.renameSync = renameSync;
	}
	assert(namedBeforeMade === false, namedBeforeMade === null ? "the spy saw no record naming the folder" : "the record named the folder before the folder was made");
});

await row("H3 a Create with a new folder inside the old room's folder that fails before the room appears takes that folder back, while a file of hers in it keeps it", async () => {
	const from = newRoom("Folder Back Source");
	const folder = giveFolder(from);
	// The new room's rename into place refused: nothing of the room appears, so all it wrote goes back.
	failNextRenameOnto(path.join(agentsRoot, "folder-back-target"));
	const failed = await create(from, { name: "Folder Back Target", folder: { kind: "inside" }, bring: BRING_NONE });
	assert(failed.status === 500 && failed.body.code === "not_made", `the Create: ${failed.status} ${JSON.stringify(failed.body)}`);
	assert(!fs.existsSync(path.join(folder, "Folder Back Target")) && !roomThere("folder-back-target"), "the folder it made is gone, and no room appeared");
	// The allowed neighbour: a folder that holds her file by the time it would go back stays hers.
	const rmdirSync = fs.rmdirSync;
	fs.rmdirSync = function (this: unknown, ...args: Parameters<typeof rmdirSync>) {
		if (path.resolve(String(args[0])) === path.join(folder, "Folder Kept Target")) fs.writeFileSync(path.join(folder, "Folder Kept Target", "hers.txt"), "hers\n");
		return rmdirSync.apply(fs, args);
	} as typeof fs.rmdirSync;
	failNextRenameOnto(path.join(agentsRoot, "folder-kept-target"));
	let kept: Awaited<ReturnType<typeof create>>;
	try {
		kept = await create(from, { name: "Folder Kept Target", folder: { kind: "inside" }, bring: BRING_NONE });
	} finally {
		fs.rmdirSync = rmdirSync;
	}
	assert(kept.status === 500 && !roomThere("folder-kept-target") && fs.readFileSync(path.join(folder, "Folder Kept Target", "hers.txt"), "utf-8") === "hers\n", `her file and its folder stay: ${kept.status} ${JSON.stringify(kept.body)}`);
});

// --- An Undo cut or failed ------------------------------------------------------------------------------------

await row("U6 an Undo whose delete fails answers that it failed and leaves both rooms as they were; what she then saves in the new room stays, and Undo then deletes nothing", async () => {
	const from = newRoom("Stuck Source");
	const codes = plantEverything(from, "U6");
	const before = killFacts(from);
	const to = (await createAll(from, "Stuck Target")).body.roomId as string;
	// The rename that takes the room away refused once, as Windows refuses one while a file in the room is held open.
	let refusedOnce = false;
	fs.renameSync = function (this: unknown, ...args: Parameters<typeof renameSync>) {
		if (!refusedOnce && path.resolve(String(args[0])) === roomDir(to)) {
			refusedOnce = true;
			fs.renameSync = renameSync;
			throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
		}
		return renameSync.apply(fs, args);
	} as typeof fs.renameSync;
	const failed = await undo(to, from);
	fs.renameSync = renameSync;
	assert(refusedOnce, "the delete was refused");
	assert(failed.status >= 500 && roomThere(to), `the Undo says it failed and the room stays: ${failed.status} ${JSON.stringify(failed.body)}`);
	const after = killFacts(from);
	assert(after.notes === before.notes && after.tasks === before.tasks && after.lines.includes(`started_here_${to}`), `the old room is as the Create left it: ${JSON.stringify(after)}`);
	assert(!memoryText(to).includes(codes.item) && schedules.readPersistentRoomScheduleStore(to).jobs.length === 0, "the new room has no open item and no task");
	const saved = await route("PUT", roomPath(to, "/instructions"), { text: "HERWORKU6" });
	assert(saved.status === 200, `her save in the new room: ${saved.status} ${JSON.stringify(saved.body)}`);
	const again = await undo(to, from);
	assert(again.status === 409 && again.body.code === "undo_gone" && roomThere(to) && instructions.readPersistentRoomInstructions(to).text.includes("HERWORKU6"), `Undo after her work: ${again.status} ${JSON.stringify(again.body)}`);
});

/** An Undo stopped right after its record of the room lands, before the delete, as a kill there leaves it: the new room is still there. */
async function undoCutAfterRecord(to: string, from: string) {
	let landed = false;
	fs.renameSync = function (this: unknown, ...args: Parameters<typeof renameSync>) {
		const result = renameSync.apply(fs, args);
		if (path.resolve(String(args[1])) === path.join(roomDir(from), "runtime", "new-rooms-undone.json")) {
			landed = true;
			fs.renameSync = renameSync;
			throw Object.assign(new Error("killed"), { code: "EIO" });
		}
		return result;
	} as typeof fs.renameSync;
	try {
		await undo(to, from);
	} finally {
		fs.renameSync = renameSync;
	}
	assert(landed && roomThere(to), `the control: Undo's record landed and the room is still there: ${landed} ${roomThere(to)}`);
}

await row("U9 an Undo cut once its record lands: sent again, a room she has used since stays with her work, and an unused one goes with the old room's line; the old room's open item and task stay as they were", async () => {
	const used = newRoom("Cut Used Source");
	plantEverything(used, "U9A");
	const usedBefore = killFacts(used);
	const usedTo = (await createAll(used, "Cut Used Target")).body.roomId as string;
	await undoCutAfterRecord(usedTo, used);
	assert((await route("PUT", roomPath(usedTo, "/instructions"), { text: "HERWORKU9" })).status === 200, "her save in the new room");
	const usedAgain = await undo(usedTo, used);
	assert(usedAgain.status === 409 && usedAgain.body.code === "undo_gone", `sent again after her work: ${usedAgain.status} ${JSON.stringify(usedAgain.body)}`);
	assert(roomThere(usedTo) && instructions.readPersistentRoomInstructions(usedTo).text.includes("HERWORKU9"), "the room she used stays with her work");
	assert(killFacts(used).notes === usedBefore.notes && killFacts(used).tasks === usedBefore.tasks, "the old room's open item and task are as they were");

	const unused = newRoom("Cut Unused Source");
	plantEverything(unused, "U9B");
	const unusedBefore = killFacts(unused);
	const unusedTo = (await createAll(unused, "Cut Unused Target")).body.roomId as string;
	await undoCutAfterRecord(unusedTo, unused);
	const unusedAgain = await undo(unusedTo, unused);
	assert(unusedAgain.status === 200 && !roomThere(unusedTo), `sent again, the unused room goes: ${unusedAgain.status} ${JSON.stringify(unusedAgain.body)}`);
	const after = killFacts(unused);
	assert(after.notes === unusedBefore.notes && after.tasks === unusedBefore.tasks && !after.lines.includes(`started_here_${unusedTo}`), `the old room's open item and task are as they were, its line gone: ${JSON.stringify(after)}`);
});

await row("U10 an answer from another room added to the new room's conversation is use: Undo is no longer offered and deletes nothing; the untouched room beside it is undone", async () => {
	const from = newRoom("Consult Source");
	const request = (name: string) => ({ name, folder: { kind: "later" }, bring: BRING_NONE });
	const used = (await create(from, request("Consult Target"))).body.roomId as string;
	const opened = await openRoom(used);
	const consult = { kind: "consult", id: "consult_u10", targetRoomId: from, targetDisplayName: "Consult Source", question: "What about CONSULTU10?", answer: "Here is CONSULTU10.", l1bFingerprint: "u10", consultedAt: Date.now(), transferred: true };
	const saved = await route("PUT", roomPath(used, `/threads/${opened.threadId}`), { state: "active", origin: "home", items: [...opened.items, consult] });
	assert(saved.status === 200 && JSON.stringify(saved.body.thread.items).includes("CONSULTU10"), `the control: the added answer is saved: ${saved.status}`);
	assert(!startedFromOf(await readThread(used, opened.threadId))?.undo, "Undo is no longer offered");
	const refused = await undo(used, from);
	assert(refused.status === 409 && refused.body.code === "undo_gone" && roomThere(used), `Undo: ${refused.status} ${JSON.stringify(refused.body)}`);
	const untouched = (await create(from, request("Consult Untouched"))).body.roomId as string;
	await openRoom(untouched);
	assert((await undo(untouched, from)).status === 200 && !roomThere(untouched), "the untouched room, opened, is undone");
});

await row("U11 a talk in Review or Memorize she kept in the new room is use: Undo is no longer offered and deletes nothing; opening and reading the room is not", async () => {
	const from = newRoom("Kept Talk Source");
	plantEverything(from, "U11");
	const to = (await createAll(from, "Kept Talk Target")).body.roomId as string;
	const opened = await openRoom(to);
	await route("GET", roomPath(to, "/memory/entries"));
	await openRoom(to, opened.threadId);
	settleRoom(to);
	assert(startedFromOf(await readThread(to, opened.threadId))?.undo, "the control: opening, reading and reopening the room leave Undo offered");
	for (const kind of ["review", "memorize"]) {
		const file = path.join(roomDir(to), "runtime", `${kind}-discussion.json`);
		fs.writeFileSync(file, JSON.stringify({ discussion: { messages: [{ role: "user", text: "KEPTTALKU11" }] } }));
		assert(!startedFromOf(await readThread(to, opened.threadId))?.undo, `a kept ${kind} talk ends Undo`);
		fs.rmSync(file);
	}
	fs.writeFileSync(path.join(roomDir(to), "runtime", "review-discussion.json"), JSON.stringify({ discussion: { messages: [] } }));
	const refused = await undo(to, from);
	assert(refused.status === 409 && refused.body.code === "undo_gone" && roomThere(to), `Undo: ${refused.status} ${JSON.stringify(refused.body)}`);
});

await row("U12 a file of hers whose name looks like a temporary one is use: Undo is no longer offered and deletes nothing", async () => {
	const from = newRoom("Odd Name Source");
	const to = (await create(from, { name: "Odd Name Target", folder: { kind: "later" }, bring: BRING_NONE })).body.roomId as string;
	const opened = await openRoom(to);
	assert(startedFromOf(await readThread(to, opened.threadId))?.undo, "the control: Undo is offered");
	const shelfDir = shelf.persistentRoomShelfDirPath(to);
	fs.mkdirSync(shelfDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(shelfDir, "plan.tmp-1.txt"), "hers\n");
	assert(!startedFromOf(await readThread(to, opened.threadId))?.undo, "her file ends Undo");
	const refused = await undo(to, from);
	assert(refused.status === 409 && refused.body.code === "undo_gone" && roomThere(to), `Undo: ${refused.status} ${JSON.stringify(refused.body)}`);
});

await row("U13 a conversation of hers that can't be read is use: Undo deletes nothing", async () => {
	const from = newRoom("Unread Talk Source");
	const to = (await create(from, { name: "Unread Talk Target", folder: { kind: "later" }, bring: BRING_NONE })).body.roomId as string;
	const opened = await openRoom(to);
	const saved = await route("PUT", roomPath(to, `/threads/${opened.threadId}`), { state: "active", origin: "home", items: [...opened.items, { kind: "user", id: "u-unread", text: "Her message." }] });
	assert(saved.status === 200, `her message is saved: ${saved.status}`);
	const file = path.join(roomDir(to), "runtime", "threads", `${opened.threadId}.json`);
	assert(fs.existsSync(file), "the control: her conversation is on disk");
	// The disk fails each read of her conversation, as an I/O error would.
	const realRead = fs.readFileSync;
	fs.readFileSync = function (this: unknown, ...args: Parameters<typeof realRead>) {
		if (path.resolve(String(args[0])) === file) throw Object.assign(new Error("i/o error"), { code: "EIO" });
		return realRead.apply(fs, args);
	} as typeof fs.readFileSync;
	let refused: { status: number; body: any };
	try {
		refused = await undo(to, from);
	} finally {
		fs.readFileSync = realRead;
	}
	assert(refused.status !== 200 && roomThere(to) && fs.existsSync(file), `Undo: ${refused.status} ${JSON.stringify(refused.body)}; the room is there: ${roomThere(to)}`);
});

await row("U14 an Undo that names the room itself is answered as a room that isn't there, and the room's saves still go through", async () => {
	const from = newRoom("Undo Itself");
	plantMemory(from, { note: "UINOTE", other: "UIOTHER", item: "UIITEM", done: "UIDONE" });
	// A bound, not a pause: a lock that waits on itself would never answer.
	const bounded = <T>(what: string, answer: Promise<T>) => Promise.race([answer, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} never answered`)), 20_000))]);
	const undone = await bounded("the Undo", route("POST", roomPath(from, "/new-room/undo"), { room: from }));
	assert(undone.status === 404, `the Undo: ${undone.status} ${JSON.stringify(undone.body)}`);
	const edited = await bounded("the edit after it", route("PUT", roomPath(from, "/memory/entries/m-0010"), { text: "UIEDIT the price is nine." }));
	assert(edited.status === 200 && memoryText(from).includes("UIEDIT"), `the edit after it: ${edited.status} ${JSON.stringify(edited.body)}`);
});

/** Fails every rename into `dir` until the returned function is called, as a full disk would. */
function failRenamesInto(dir: string): () => void {
	const renameSync = fs.renameSync;
	fs.renameSync = function (this: unknown, ...args: Parameters<typeof renameSync>) {
		if (path.dirname(path.resolve(String(args[1]))) === path.resolve(dir)) throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
		return renameSync.apply(fs, args);
	} as typeof fs.renameSync;
	syncBuiltinESMExports();
	return () => {
		fs.renameSync = renameSync;
		syncBuiltinESMExports();
	};
}

/** An Undo whose room went but whose line couldn't, whose id `takenBy` takes before the Undo is sent again: that room stays, with its task and hide, and the old room's line goes. */
async function undoneIdTaken(tag: string, takenBy: "plain" | "third"): Promise<void> {
	const from = newRoom(`Reuse ${tag} Source`);
	plantEverything(from, `RU${tag}`);
	const before = killFacts(from);
	const name = `Reuse ${tag} Target`;
	const created = await create(from, { name, folder: { kind: "later" }, bring: BRING_NONE });
	assert(created.status === 201, `Create: ${created.status} ${JSON.stringify(created.body)}`);
	const to = created.body.roomId as string;
	const firstUndo = { room: to, made: startedFromOf((await openRoom(to)).items)?.made };
	// The room goes, then its line in the old room can't: the Undo answers undone and leaves the rest for a send again.
	const restore = failRenamesInto(path.join(roomDir(from), "runtime", "threads"));
	let undone: Awaited<ReturnType<typeof undo>>;
	try {
		undone = await route("POST", roomPath(from, "/new-room/undo"), firstUndo);
	} finally {
		restore();
	}
	assert(undone.status === 200 && !roomThere(to) && killFacts(from).lines.includes(`started_here_${to}`), `the control: the room is gone and its line is left: ${undone.status} ${JSON.stringify(undone.body)}`);
	// Another room takes the freed id before the Undo is sent again.
	let other: string;
	if (takenBy === "plain") {
		other = newRoom(name);
	} else {
		const third = newRoom(`Reuse ${tag} Third`);
		// The third room hidden from the phone: the room it makes is hidden, and stays so.
		remoteRoomExposure.setExposed(third, false);
		const made = await create(third, { name, folder: { kind: "later" }, bring: BRING_NONE });
		assert(made.status === 201, `Create from the third room: ${made.status} ${JSON.stringify(made.body)}`);
		other = made.body.roomId as string;
	}
	schedules.addPersistentRoomScheduleJob(other, { name: "Its own report", type: "interval", schedule: "1h", prompt: `Write RU${tag}OWNTASK`, now: new Date(Date.UTC(2026, 10, 2, 8, 0)) });
	assert(other === to, `the control: the other room has the undone room's id: ${other} / ${to}`);
	const again = await route("POST", roomPath(from, "/new-room/undo"), firstUndo);
	assert(again.status === 200 && again.body.alreadyUndone === true, `the Undo sent again: ${again.status} ${JSON.stringify(again.body)}`);
	assert(roomThere(other) && schedules.readPersistentRoomScheduleStore(other).jobs.some((job) => job.prompt.includes(`RU${tag}OWNTASK`)), `the ${takenBy} room under that id stays, with its task`);
	const after = killFacts(from);
	assert(after.notes === before.notes && after.tasks === before.tasks && !after.lines.includes(`started_here_${to}`), `the old room is as it was, and its line about the undone room is gone: ${JSON.stringify(after)}`);
	if (takenBy === "third") assert(remoteRoomExposure.isHidden(other), "the room made from the hidden third room is still hidden from the phone");
}

await row("U16 an Undo sent again after a cut, whose id a plain new room has taken since: that room stays with its task, and the old room's line about the undone room goes", () => undoneIdTaken("Plain", "plain"));

await row("U17 an Undo sent again after a cut, whose id a room made from a third room has taken since: that room stays with its task and its hide, and the old room's line about the undone room goes", () => undoneIdTaken("Third", "third"));

await row("U7 a room made again under a name undone before is undone again: it goes with its line, and the old room is as it was", async () => {
	const from = newRoom("Twice Source");
	plantMemory(from, { note: "NOTECODEU7", other: "OTHERCODEU7", item: "ITEMCODEU7", done: "DONECODEU7" });
	const before = killFacts(from);
	const request = { name: "Twice Target", folder: { kind: "later" }, bring: BRING_ALL };
	const first = await create(from, request);
	assert(first.status === 201 && (await undo(first.body.roomId, from)).status === 200, "the first room, made and undone");
	const second = await create(from, request);
	assert(second.status === 201 && second.body.roomId === first.body.roomId, `the second room takes the same id: ${JSON.stringify(second.body)} vs ${first.body.roomId}`);
	assert(killFacts(from).lines.includes(`started_here_${second.body.roomId}`), "the control: the second room's line is there");
	const undone = await undo(second.body.roomId, from);
	assert(undone.status === 200 && !undone.body.alreadyUndone, `the second Undo: ${undone.status} ${JSON.stringify(undone.body)}`);
	assert(!roomThere(second.body.roomId) && JSON.stringify(killFacts(from)) === JSON.stringify(before), `the room is gone and the old room is as it was: ${JSON.stringify(killFacts(from))}`);
});

await row("U8 an Undo sent again late, after the room was made again under its name, leaves the room made since; that room's own Undo undoes it", async () => {
	const from = newRoom("Replay Source");
	const request = { name: "Replay Target", folder: { kind: "later" }, bring: BRING_NONE };
	const first = await create(from, request);
	assert(first.status === 201, `Create: ${first.status} ${JSON.stringify(first.body)}`);
	const firstUndo = { room: first.body.roomId, made: startedFromOf((await openRoom(first.body.roomId)).items)?.made };
	assert((await route("POST", roomPath(from, "/new-room/undo"), firstUndo)).status === 200, "the first room is undone");
	const second = await create(from, request);
	assert(second.status === 201 && second.body.roomId === first.body.roomId, `the second room takes the same id: ${JSON.stringify(second.body)}`);
	const replay = await route("POST", roomPath(from, "/new-room/undo"), firstUndo);
	assert(replay.status === 200 && replay.body.alreadyUndone === true && roomThere(second.body.roomId), `the first Undo sent again: ${replay.status} ${JSON.stringify(replay.body)}, the room made since is there: ${roomThere(second.body.roomId)}`);
	const secondUndo = { room: second.body.roomId, made: startedFromOf((await openRoom(second.body.roomId)).items)?.made };
	assert(secondUndo.made && secondUndo.made !== firstUndo.made, `each making has its own: ${JSON.stringify([firstUndo, secondUndo])}`);
	const undone = await route("POST", roomPath(from, "/new-room/undo"), secondUndo);
	assert(undone.status === 200 && !undone.body.alreadyUndone && !roomThere(second.body.roomId), `its own Undo: ${undone.status} ${JSON.stringify(undone.body)}`);
});

// --- The card ----------------------------------------------------------------------------------------------

await row("D1 the card: a new topic of three notes once, never two, never a scheduled run, never after Not now, with no model call", async () => {
	const roomId = newRoom("Card Room");
	openConversation(roomId) ?? (await openRoom(roomId));
	const heard = requestsHeard.length;
	const result = (title: string, notes: number, scheduled = false) => ({ scheduled, atAnswerEnd: true, topics: [{ title, isNew: true, notes }] });
	assert(fromRoom.newRoomCardFor(roomId, result("Two Notes", 2)) === null, "two notes: none");
	assert(fromRoom.newRoomCardFor(roomId, result("Scheduled", 3, true)) === null, "a scheduled run: none");
	assert(fromRoom.newRoomCardFor(roomId, { ...result("Mid Answer", 3), atAnswerEnd: false }) === null, "not at the end of an answer: none");
	assert(fromRoom.newRoomCardFor(roomId, { ...result("Old Topic", 5), topics: [{ title: "Old Topic", isNew: false, notes: 5 }] }) === null, "an old topic: none");
	assert(fromRoom.showNewRoomCard(roomId, result("Warehouse", 3)) === true, "three notes: the card");
	assert(fromRoom.showNewRoomCard(roomId, result("Warehouse", 4)) === false, "once per topic");
	assert(fromRoom.newRoomCardFor(roomId, result("Logistics", 3))?.topic === "Logistics", "another topic: its card");
	const notNow = await route("POST", roomPath(roomId, "/new-room-card/not-now"), { topic: "Logistics" });
	assert(notNow.status === 200 && fromRoom.newRoomCardFor(roomId, result("Logistics", 6)) === null, `after Not now: none (${notNow.status})`);
	assert(requestsHeard.length === heard, "no model call");
});

// --- Through a running server: a paired phone, a view-only device, and the quote through the stand-in model ------

/** Notes enough that a new room's budget holds only some of them, and a room whose own budget holds them all. */
function plantManyNotes(roomId: string): number {
	const notes = Array.from({ length: 40 }, (_, at) => [`<!-- e: id=m-${String(100 + at).padStart(4, "0")} kind=fact saved=2026-09-01 -->`, `- Budget note ${at}: ${"the warehouse keeps pallets in aisle seven. ".repeat(60)}`, ""]).flat();
	fs.writeFileSync(path.join(roomDir(roomId), "L1b", "current.md"), ["<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${roomId}`, "", "## Deep Memory", "", "<!-- entries: next=900 -->", "", "### Warehouse", "", ...notes, "## Active Items", "", "## Recent Context", ""].join("\n"));
	maintenance.writePersistentRoomMaintenanceSettings(roomId, { memoryBudgetTokens: maintenance.MEMORY_BUDGET_MAX_TOKENS });
	return 40;
}

/** Four topics of one big note each, of which a new room's budget holds three, and an open item that stays in the old room; `hers`, the one she wrote, the rest the chat's. */
function plantTopicNotes(roomId: string, hers?: number): void {
	const origin = (at: number) => hers === undefined ? "" : at === hers ? " origin=you" : " origin=chat";
	const topics = Array.from({ length: 4 }, (_, at) => [`### Topic ${at} ${"about the warehouse in Halle and its pallets ".repeat(3).slice(0, 110)}`, "", `<!-- e: id=m-${String(100 + at).padStart(4, "0")} kind=fact saved=2026-09-01${origin(at)} -->`, `- Topic note ${at}: ${"x".repeat(19_900)}`, ""]).flat();
	fs.writeFileSync(path.join(roomDir(roomId), "L1b", "current.md"), ["<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${roomId}`, "", "## Deep Memory", "", "<!-- entries: next=900 -->", "", ...topics, "## Active Items", "", "<!-- e: id=m-0200 kind=item saved=2026-09-01 status=open -->", `- Open item: ${"y".repeat(20_000)}`, "", "## Recent Context", ""].join("\n"));
}

/** The session entry ids of the conversation's messages, in order. */
function sessionMessageIds(roomId: string): string[] {
	const thread = openConversation(roomId)!;
	const session = agents.openPersistentAgentPiSessionManager(roomId, thread.runtime as any, repoRoot);
	return session.getEntries().filter((entry: any) => entry.type === "message").map((entry: any) => entry.id);
}

const phoneRoom = newRoom("Phone Source");
plantEverything(phoneRoom, "PH");
const allNotes = plantManyNotes(phoneRoom);
const hiddenRoom = newRoom("Hidden From Phone");
remoteRoomExposure.setExposed(hiddenRoom, false);
const linesFrom = newRoom("Lines Source");
plantEverything(linesFrom, "LN");
const quoteFrom = newRoom("Quote Source");
plantConversation(quoteFrom, [["Earlier FORGOTCODE question?", "Earlier FORGOTCODE answer."], ["Later QUOTECODEQ question?", "Later QUOTECODEQ answer."]]);
{
	// The first exchange forgotten, as Forget a stretch leaves it: named in the marks beside the session file.
	const thread = openConversation(quoteFrom)!;
	const sessionFile = agents.createPersistentAgentInstance(quoteFrom).resolveRootRelativePath((thread.runtime as any).sessionFileRelPath, "session");
	const ids = sessionMessageIds(quoteFrom).slice(0, 2);
	const { marksFileOf } = await import("../src/room-segments.js");
	fs.writeFileSync(marksFileOf(sessionFile), JSON.stringify({ schemaVersion: 1, learningOff: [], forgotten: ids }, null, 2) + "\n");
}

const phoneCommands = { off: roomWithCommands("Phone Commands off", "off"), asking: roomWithCommands("Phone Commands asking", "asking"), automatic: roomWithCommands("Phone Commands automatic", "automatic"), unprotected: roomWithCommands("Phone Commands unprotected", "unprotected") };
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof spawn> | undefined;
const serverOutput: string[] = [];
async function startServer(): Promise<void> {
	server = spawn(process.execPath, ["--import", tsxLoader, "src/index.ts"], { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: path.join(repoRoot, "apps", "web-server"), env: smokeHomeEnv(home, { PORT: String(port), EXXPERTS_REMOTE_TEST_ADDRESS: "::1", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: repoRoot, LOG_LEVEL: "warn", ...MAC, ...NO_SCHEDULER }) as NodeJS.ProcessEnv });
	server.stdout?.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr?.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server as any, base, 60_000);
}
async function api(method: string, url: string, body?: object): Promise<{ status: number; body: any }> {
	const answer = await authedFetch(`${base}${url}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	const text = await answer.text();
	try {
		return { status: answer.status, body: text ? JSON.parse(text) : null };
	} catch {
		return { status: answer.status, body: text };
	}
}
type Device = { cookie: string };
async function fromDevice(device: Device, method: string, url: string, body?: object): Promise<{ status: number; body: any }> {
	const answer = await remoteRequest(port, url, { method, headers: { Cookie: device.cookie, Origin: `http://[::1]:${port}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
	let parsed: any = answer.body;
	try {
		parsed = answer.body ? JSON.parse(answer.body) : null;
	} catch { /* not JSON */ }
	return { status: answer.status, body: parsed };
}
/** One turn in a room's conversation over the live connection, as the page sends it; resolves when the answer ended. */
async function sendTurn(roomId: string, conversationId: string, text: string): Promise<void> {
	const WebSocketImpl: any = (await import("ws")).default;
	await new Promise<void>((resolve, reject) => {
		const socket = new WebSocketImpl(`${base.replace("http", "ws")}/ws?persistentAgentId=${roomId}&conversationId=${conversationId}`, { headers: { ...SMOKE_AUTH_HEADERS } });
		let heard = "";
		const timer = setTimeout(() => { socket.close(); reject(new Error(`the turn did not end: ${heard.slice(-400)}`)); }, 30_000);
		socket.on("error", (error: Error) => { clearTimeout(timer); reject(error); });
		socket.on("message", (data: unknown) => {
			const raw = String(data);
			heard += raw;
			const frame = JSON.parse(raw);
			if (frame.type === "ready") socket.send(JSON.stringify({ type: "prompt", text }));
			if (frame.type === "error") { clearTimeout(timer); socket.close(); reject(new Error(`the turn failed: ${raw}`)); }
			if (frame.event?.type === "agent_end") { clearTimeout(timer); socket.close(); resolve(); }
		});
	});
	// The answer ended; the room is ready for the next message once it has no turn in flight.
	await waitUntil(async () => {
		const listed = (await api("GET", "/api/persistent-agents")).body;
		const status = (listed?.agents ?? listed ?? []).find?.((agent: any) => agent.id === roomId);
		return !!status && status.activeThread?.inFlight !== true;
	}, `${roomId} went idle`);
}
async function openOnServer(roomId: string, threadId: string): Promise<any[]> {
	const opened = await api("PUT", roomPath(roomId, `/threads/${threadId}`), { state: "active", origin: "home", items: [] });
	assert(opened.status === 200, `opening ${roomId}: ${opened.status} ${JSON.stringify(opened.body)}`);
	return opened.body.thread.items;
}

// The server runs the rooms' update once after it starts, in the background (index.ts). Run here first, it leaves
// nothing for that run to write, so the rows that check a phone's refused Create wrote nothing see only the Create.
{
	const { runMemoryUpdatePass } = await import("../src/memory-update-pass.js");
	await runMemoryUpdatePass();
	const before = treeOf(appDir);
	await runMemoryUpdatePass();
	const after = treeOf(appDir);
	const written = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((rel) => before[rel] !== after[rel]);
	assert(written.length === 0, `a second update of the rooms wrote: ${written.join(", ")}`);
}

try {
	await startServer();
	assert((await api("POST", "/api/remote/enable")).status === 200, "remote access is on");
	const phone = await pairDevice(port, "Room phone", "full");
	const viewOnly = await pairDevice(port, "View phone", "read-only");

	await row("P1 a phone's Create that names a folder, connectors, skills or a notes budget is refused and makes nothing; one that names none is made, with a new room's notes budget and only the notes that fit it, as the phone's dialog counts", async () => {
		const offerPhone = await fromDevice(phone, "GET", roomPath(phoneRoom, "/new-room"));
		const offerComputer = await api("GET", roomPath(phoneRoom, "/new-room"));
		assert(offerPhone.status === 200 && offerPhone.body.carries.folder === false && offerPhone.body.skills.length === 0 && offerPhone.body.connectors.length === 0 && offerPhone.body.folder === null, `the phone's dialog: ${JSON.stringify(offerPhone.body)}`);
		assert(offerComputer.body.notes >= allNotes && offerPhone.body.notes < offerComputer.body.notes && offerPhone.body.notes > 0, `the counts: phone ${offerPhone.body.notes}, computer ${offerComputer.body.notes}`);
		const rooms = fs.readdirSync(agentsRoot).sort().join();
		const plain = { name: "Phone Made", folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true, files: true, instructions: true, quote: true } };
		for (const [what, body] of [["a folder", { ...plain, folder: { kind: "same" } }], ["connectors", { ...plain, bring: { ...plain.bring, connectors: true } }], ["skills", { ...plain, bring: { ...plain.bring, skills: true } }], ["a notes budget", { ...plain, notesBudget: 80_000 }]] as const) {
			const refused = await fromDevice(phone, "POST", roomPath(phoneRoom, "/new-room"), body);
			assert(refused.status === 403, `a phone's Create naming ${what}: ${refused.status} ${JSON.stringify(refused.body)}`);
		}
		assert(fs.readdirSync(agentsRoot).sort().join() === rooms, "nothing was made");
		const made = await fromDevice(phone, "POST", roomPath(phoneRoom, "/new-room"), plain);
		assert(made.status === 201, `the phone's plain Create: ${made.status} ${JSON.stringify(made.body)}`);
		const to = made.body.roomId as string;
		assert(made.body.carried.notes === offerPhone.body.notes, `the notes copied are the dialog's count: ${made.body.carried.notes} vs ${offerPhone.body.notes}`);
		assert(maintenance.readPersistentRoomMaintenanceSettings(to).memoryBudgetTokens === maintenance.MEMORY_BUDGET_DEFAULT_TOKENS, "a new room's notes budget");
		assert(policyStore.readPersistentRoomDefaultCapabilityPolicy(to) === null && mcp.readPersistentRoomMcpSettings(to).grantedConnectors.length === 0 && !fs.existsSync(path.join(roomDir(to), "runtime", "skill-settings.json")), "no folder, connector or skill");
	});

	await row("P6 a room made from a phone keeps Undo through the room list's read and an open, and its Undo undoes it", async () => {
		const made = await fromDevice(phone, "POST", roomPath(phoneRoom, "/new-room"), { name: "Phone Undo", folder: { kind: "later" }, bring: BRING_NONE });
		assert(made.status === 201, `the phone's Create: ${made.status} ${JSON.stringify(made.body)}`);
		const to = made.body.roomId as string;
		assert((await api("GET", "/api/persistent-agents")).status === 200, "the room list is read");
		const items = await openOnServer(to, "pi_phoneundo_first");
		assert(items.find((item: any) => item.startedFrom)?.startedFrom?.undo === true, `Undo is offered after the room list's read and an open: ${JSON.stringify(items)}`);
		const undone = await api("POST", roomPath(phoneRoom, "/new-room/undo"), { room: to });
		assert(undone.status === 200 && !fs.existsSync(path.join(roomDir(to), "agent.json")), `its Undo: ${undone.status} ${JSON.stringify(undone.body)}`);
	});

	await row("P1b a phone's new room holds the notes its budget holds as Create writes them, each topic under its own heading after the new room's own start, and the open item stays in the old room only", async () => {
		const from = newRoom("Phone Topics");
		plantTopicNotes(from);
		const offer = await fromDevice(phone, "GET", roomPath(from, "/new-room"));
		assert(offer.body.notes === 3, `the dialog counts three notes: ${offer.body.notes}`);
		// As the dialog asks once the name is typed: the count for a new room of that name.
		const name = "Phone Topics Copy";
		const named = await fromDevice(phone, "GET", roomPath(from, `/new-room?name=${encodeURIComponent(name)}`));
		const made = await fromDevice(phone, "POST", roomPath(from, "/new-room"), { name, folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true } });
		assert(made.status === 201, `Create: ${made.status} ${JSON.stringify(made.body)}`);
		const tokens = memoryEntries.reviewTargetTokens(memoryStore.loadMemoryDocument(made.body.roomId as string).doc);
		assert(tokens <= maintenance.MEMORY_BUDGET_DEFAULT_TOKENS, `the new room starts over its budget: ${tokens} of ${maintenance.MEMORY_BUDGET_DEFAULT_TOKENS}`);
		assert(made.body.carried.notes === named.body.notes, `Create copied ${made.body.carried.notes} notes, the dialog said ${named.body.notes}`);
		assert(!memoryText(made.body.roomId as string).includes("Open item:") && memoryText(from).includes("Open item:"), "the open item stays in the old room only");
	});

	await row("M16b a phone's Create whose body names a move is refused with its own code and writes nothing; the same body naming none is made", async () => {
		const plain = { name: "Phone Move Asked", folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true } };
		const app0 = treeOf(appDir);
		for (const move of MOVE_ASKED) {
			const refused = await fromDevice(phone, "POST", roomPath(phoneRoom, "/new-room"), { ...plain, move });
			assert(refused.status === 400 && refused.body?.code === "no_move" && refused.body?.error === fromRoom.NO_MOVE_SENTENCE, `a phone's move ${JSON.stringify(move)}: ${refused.status} ${JSON.stringify(refused.body)}`);
		}
		const app1 = treeOf(appDir);
		const changed = [...new Set([...Object.keys(app0), ...Object.keys(app1)])].filter((rel) => app0[rel] !== app1[rel]);
		assert(changed.length === 0, `a phone's refused Create wrote: ${changed.join(", ")}`);
		const made = await fromDevice(phone, "POST", roomPath(phoneRoom, "/new-room"), { ...plain, move: { items: false, tasks: false } });
		assert(made.status === 201 && schedules.readPersistentRoomScheduleStore(made.body.roomId).jobs.length === 0, `the phone's Create naming no move: ${made.status} ${JSON.stringify(made.body)}`);
	});

	await row("P1c a phone's new room, whose budget holds three of four notes, holds hers though she wrote it last, and the dialog counts it as hers", async () => {
		const from = newRoom("Phone Yours Last");
		plantTopicNotes(from, 3);
		const offer = await fromDevice(phone, "GET", roomPath(from, "/new-room"));
		assert(offer.body.notes === 3 && offer.body.yours === 1, `the dialog counts three notes, one hers: ${offer.body.notes}, ${offer.body.yours}`);
		const made = await fromDevice(phone, "POST", roomPath(from, "/new-room"), { name: "Phone Yours Copy", folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true } });
		assert(made.status === 201 && made.body.carried.notes === 3, `Create: ${made.status} ${JSON.stringify(made.body)}`);
		const copied = memoryText(made.body.roomId as string);
		assert(copied.includes("Topic note 3:"), "her note, written last, came along");
		// The allowed neighbour: the chat's notes fill the rest, in their order, and the last of them is the one left out.
		assert(copied.includes("Topic note 0:") && copied.includes("Topic note 1:") && !copied.includes("Topic note 2:"), "the chat's first two notes fill the rest");
	});

	await row("K2 from a phone: a room whose commands are off, or on with asking, starts the same once she picks its folder; one that runs them without asking starts as a new room does, with protection on", async () => {
		const fresh = newRoom("Phone Fresh");
		giveFolder(fresh);
		for (const [commands, roomId] of Object.entries(phoneCommands)) {
			const made = await fromDevice(phone, "POST", roomPath(roomId, "/new-room"), { name: `Phone copy ${commands}`, folder: { kind: "later" }, bring: BRING_NONE });
			assert(made.status === 201, `Create from ${commands}: ${made.status} ${JSON.stringify(made.body)}`);
			const to = made.body.roomId as string;
			const expected = commands === "off" ? "never" : commands === "asking" ? "asking" : commandsAsRun(fresh);
			// The phone sets no folder: the one she picks on the computer, with the switch untouched.
			giveFolder(to);
			assert(commandsAsRun(to) === expected, `from a room whose commands are ${commands}, the copy's first folder runs commands ${commandsAsRun(to)}, not ${expected}`);
			protection.loadPersistentRoomProtection([to, fresh]);
			assert(!fs.existsSync(protection.persistentRoomProtectionPath(to)) && protection.persistentRoomProtection(to).state === protection.persistentRoomProtection(fresh).state, "protection starts as a new room's");
		}
	});

	await row("P7 a phone may tick the open items and scheduled tasks too, since it may add either: the new room has both, and a phone's notes budget still holds its notes", async () => {
		const from = newRoom("Phone Ticked");
		plantTopicNotes(from);
		schedules.addPersistentRoomScheduleJob(from, { name: "Phone task", type: "interval", schedule: "1d", prompt: "Write it" });
		const offer = await fromDevice(phone, "GET", roomPath(from, "/new-room"));
		const made = await fromDevice(phone, "POST", roomPath(from, "/new-room"), { name: "Phone Ticked Copy", folder: { kind: "later" }, bring: { ...BRING_NONE, notes: true, items: true, tasks: true } });
		assert(made.status === 201 && made.body.carried.notes === offer.body.notes, `Create: ${made.status} ${JSON.stringify(made.body)}, the dialog's ${offer.body.notes}`);
		assert(memoryText(made.body.roomId).includes("Open item:"), "the open item is in the new room");
		const jobs = schedules.readPersistentRoomScheduleStore(made.body.roomId).jobs;
		assert(offer.body.tasks === 1 && jobs.length === 1 && jobs[0].name === "Phone task", `the task: ${JSON.stringify(jobs)}`);
	});

	await row("P2 a view-only device is refused; a phone naming a hidden room gets the answer a missing room gets", async () => {
		const plain = { name: "View Made", folder: { kind: "later" }, bring: BRING_NONE };
		const refused = await fromDevice(viewOnly, "POST", roomPath(phoneRoom, "/new-room"), plain);
		assert(refused.status === 403, `a view-only device's Create: ${refused.status}`);
		// Undo deletes a room and Not now writes: a view-only device does neither.
		const unused = (await api("POST", roomPath(phoneRoom, "/new-room"), { ...plain, name: "View Undo Target" })).body.roomId as string;
		const viewUndo = await fromDevice(viewOnly, "POST", roomPath(phoneRoom, "/new-room/undo"), { room: unused });
		const viewNotNow = await fromDevice(viewOnly, "POST", roomPath(phoneRoom, "/new-room-card/not-now"), { topic: "Pallets" });
		assert(viewUndo.status === 403 && viewNotNow.status === 403 && roomThere(unused), `a view-only device's Undo ${viewUndo.status} and Not now ${viewNotNow.status}; the room is there: ${roomThere(unused)}`);
		// A space after the id too: the handlers trim it, so the guard must see the room it names.
		for (const pad of ["", " "]) for (const [method, tail, body] of [["GET", "/new-room", undefined], ["POST", "/new-room", { ...plain, name: "Hidden Made" }], ["GET", "/new-room/name-taken?name=Anything", undefined], ["POST", "/new-room/undo", { room: "no-such-other" }], ["POST", "/new-room-card/not-now", { topic: "Pallets" }],
			// A body the handler can't read answers as the room does, before the body is read.
			["POST", "/new-room", {}], ["POST", "/new-room/undo", {}], ["POST", "/new-room-card/not-now", {}]] as const) {
			const hidden = await fromDevice(phone, method, roomPath(hiddenRoom + pad, tail), body);
			const missing = await fromDevice(phone, method, roomPath("no-such-room" + pad, tail), body);
			assert(hidden.status === 404 && hidden.status === missing.status && JSON.stringify(hidden.body).replaceAll(hiddenRoom, "X") === JSON.stringify(missing.body).replaceAll("no-such-room", "X"), `${method} ${tail}: hidden ${hidden.status} ${JSON.stringify(hidden.body)}, missing ${missing.status} ${JSON.stringify(missing.body)}`);
		}
		const computer = await api("GET", roomPath(hiddenRoom, "/new-room"));
		assert(computer.status === 200 && computer.body.hidden === true, "the computer reads it, and the dialog says it is hidden");
		assert(!fs.existsSync(roomDir("no-such-room")), "Not now made no folder for a room that doesn't exist");
		const badId = await api("POST", roomPath(phoneRoom, "/new-room/undo"), { room: "../x" });
		assert(badId.status === 404, `an Undo naming no room id: ${badId.status} ${JSON.stringify(badId.body)}`);
		// A hidden room's name: taken for the computer, which sees the room; never said to a phone, which doesn't.
		const nameCheck = (device?: Device) => (device ? fromDevice(device, "GET", roomPath(phoneRoom, "/new-room/name-taken?name=Hidden%20From%20Phone")) : api("GET", roomPath(phoneRoom, "/new-room/name-taken?name=Hidden%20From%20Phone")));
		assert((await nameCheck()).body?.taken === true, "the computer reads the name as taken");
		for (const device of [phone, viewOnly]) {
			const asked = await nameCheck(device);
			assert(asked.status === 200 && asked.body?.taken === false, `a phone never reads a hidden room's name as taken: ${asked.status} ${JSON.stringify(asked.body)}`);
		}
		assert((await fromDevice(phone, "GET", roomPath(phoneRoom, "/new-room/name-taken?name=Phone%20Source"))).body?.taken === true, "a shown room's name is taken for the phone");
	});

	await row("P4 a phone's Undo that names a hidden room in its body gets the answer a missing room gets and deletes nothing; its Undo of a shown room is undone", async () => {
		const hiddenNew = await api("POST", roomPath(phoneRoom, "/new-room"), { name: "Hidden New", folder: { kind: "later" }, bring: BRING_NONE });
		assert(hiddenNew.status === 201, `Create: ${hiddenNew.status} ${JSON.stringify(hiddenNew.body)}`);
		const hid = hiddenNew.body.roomId as string;
		assert((await api("POST", "/api/remote/rooms/exposure", { id: hid, exposed: false })).status === 200, "hidden");
		const hiddenUndo = await fromDevice(phone, "POST", roomPath(phoneRoom, "/new-room/undo"), { room: hid });
		const missingUndo = await fromDevice(phone, "POST", roomPath(phoneRoom, "/new-room/undo"), { room: "no-such-new-room" });
		assert(hiddenUndo.status === 404 && hiddenUndo.status === missingUndo.status && JSON.stringify(hiddenUndo.body).replaceAll(hid, "X") === JSON.stringify(missingUndo.body).replaceAll("no-such-new-room", "X"), `hidden ${hiddenUndo.status} ${JSON.stringify(hiddenUndo.body)}, missing ${missingUndo.status} ${JSON.stringify(missingUndo.body)}`);
		assert(roomThere(hid), "the hidden room is still there");
		// From a room that isn't there: the room in the path answers, whatever the body names.
		const fromMissingHidden = await fromDevice(phone, "POST", roomPath("no-such-room", "/new-room/undo"), { room: hid });
		const fromMissingMissing = await fromDevice(phone, "POST", roomPath("no-such-room", "/new-room/undo"), { room: "no-such-new-room" });
		assert(fromMissingHidden.status === fromMissingMissing.status && JSON.stringify(fromMissingHidden.body) === JSON.stringify(fromMissingMissing.body), `from a missing room: hidden ${fromMissingHidden.status} ${JSON.stringify(fromMissingHidden.body)}, missing ${fromMissingMissing.status} ${JSON.stringify(fromMissingMissing.body)}`);
		assert(roomThere(hid), "the hidden room is still there");
		const shownNew = await api("POST", roomPath(phoneRoom, "/new-room"), { name: "Shown New", folder: { kind: "later" }, bring: BRING_NONE });
		const shownUndo = await fromDevice(phone, "POST", roomPath(phoneRoom, "/new-room/undo"), { room: shownNew.body.roomId });
		assert(shownUndo.status === 200 && !roomThere(shownNew.body.roomId), `the phone's Undo of a shown room: ${shownUndo.status} ${JSON.stringify(shownUndo.body)}`);
		assert((await api("POST", roomPath(phoneRoom, "/new-room/undo"), { room: hid })).status === 200 && !roomThere(hid), "the computer's Undo of the hidden room");
	});

	await row("P3 a phone reads another room, unlinked, in the two lines, the quote's header and a copied note wherever that room is hidden from it, and every device does once it is deleted; Undo holds over a restart", async () => {
		const made = await api("POST", roomPath(linesFrom, "/new-room"), { name: "Lines Target", folder: { kind: "later" }, bring: BRING_ALL });
		assert(made.status === 201, `Create: ${made.status} ${JSON.stringify(made.body)}`);
		const to = made.body.roomId as string;
		const threadId = "pi_lines_target_chat";
		const items = await openOnServer(to, threadId);
		const named = (list: any[]) => ({ from: list.find((item) => item.startedFrom)?.startedFrom?.room, quote: list.find((item) => item.quote)?.quote?.room });
		assert(named(items).from?.name === "Lines Source" && named(items).quote?.name === "Lines Source", `the computer reads the name: ${JSON.stringify(named(items))}`);
		const fromThread = openConversation(linesFrom)!.threadId;
		const copiedOf = (body: any) => body.topics.flatMap((topic: any) => topic.entries).find((entry: any) => entry.copied)?.copied?.room;
		// The old room hidden: the phone reads it as another room in the new room's lines and its copied note.
		assert((await api("POST", "/api/remote/rooms/exposure", { id: linesFrom, exposed: false })).status === 200, "hidden");
		const phoneItems = (await fromDevice(phone, "GET", roomPath(to, `/threads/${threadId}`))).body?.thread?.items ?? [];
		const phoneNotes = (await fromDevice(phone, "GET", roomPath(to, "/memory/entries"))).body;
		const phoneText = JSON.stringify(phoneItems) + JSON.stringify(phoneNotes);
		assert(named(phoneItems).from?.is === "another" && named(phoneItems).quote?.is === "another" && copiedOf(phoneNotes)?.is === "another" && !phoneText.includes("Lines Source") && !phoneText.includes(`"id":"${linesFrom}"`), `the phone: ${JSON.stringify(named(phoneItems))} ${JSON.stringify(copiedOf(phoneNotes))}`);
		const computerNotes = (await api("GET", roomPath(to, "/memory/entries"))).body;
		assert(copiedOf(computerNotes)?.name === "Lines Source", `the computer's copied note: ${JSON.stringify(copiedOf(computerNotes))}`);
		assert((await api("POST", "/api/remote/rooms/exposure", { id: linesFrom, exposed: true })).status === 200, "shown");
		// The new room hidden: the phone reads it as another room in the old room's line.
		assert((await api("POST", "/api/remote/rooms/exposure", { id: to, exposed: false })).status === 200, "hidden");
		const oldLine = ((await fromDevice(phone, "GET", roomPath(linesFrom, `/threads/${fromThread}`))).body?.thread?.items ?? []).find((item: any) => item.startedHere);
		assert(oldLine?.startedHere?.room?.is === "another" && !JSON.stringify(oldLine).includes("Lines Target"), `the phone's old line: ${JSON.stringify(oldLine)}`);
		const computerLine = ((await api("GET", roomPath(linesFrom, `/threads/${fromThread}`))).body?.thread?.items ?? []).find((item: any) => item.startedHere);
		assert(computerLine?.startedHere?.room?.name === "Lines Target", `the computer's old line: ${JSON.stringify(computerLine)}`);
		assert((await api("POST", "/api/remote/rooms/exposure", { id: to, exposed: true })).status === 200, "shown");
		// A restart: Undo is still offered.
		await stopSmokeServer(server as any);
		await startServer();
		const afterRestart = (await api("GET", roomPath(to, `/threads/${threadId}`))).body?.thread?.items ?? [];
		assert(afterRestart.find((item: any) => item.startedFrom)?.startedFrom?.undo === true, `Undo after a restart: ${JSON.stringify(afterRestart)}`);
		// The old room deleted: every device reads another room.
		const purged = await api("POST", roomPath(linesFrom, "/purge"), { confirmation: `DELETE ${linesFrom} FOREVER` });
		assert(purged.status === 200, `deleted: ${purged.status} ${JSON.stringify(purged.body)}`);
		const gone = (await api("GET", roomPath(to, `/threads/${threadId}`))).body?.thread?.items ?? [];
		const goneNotes = (await api("GET", roomPath(to, "/memory/entries"))).body;
		assert(named(gone).from?.is === "another" && named(gone).quote?.is === "another" && copiedOf(goneNotes)?.is === "another", `once deleted: ${JSON.stringify(named(gone))} ${JSON.stringify(copiedOf(goneNotes))}`);
		assert(gone.find((item: any) => item.startedFrom)?.startedFrom?.undo === false, "no Undo once the old room is deleted");
	});

	/** A new room made from the quote source, holding only the quote, with its first conversation open. */
	async function quotedRoom(name: string): Promise<{ to: string; threadId: string }> {
		const made = await api("POST", roomPath(quoteFrom, "/new-room"), { name, folder: { kind: "later" }, bring: { ...BRING_NONE, quote: true } });
		assert(made.status === 201, `Create: ${made.status} ${JSON.stringify(made.body)}`);
		const to = made.body.roomId as string;
		const threadId = `pi_${to.replace(/[^a-z0-9]/g, "")}_chat`;
		await openOnServer(to, threadId);
		return { to, threadId };
	}

	await row("Q1 the quote: the dialog counts the messages that come along, the new room's first two requests hold the quoted code, and a forgotten message is never quoted", async () => {
		const offer = await api("GET", roomPath(quoteFrom, "/new-room"));
		assert(offer.status === 200 && offer.body.quote === 2, `the dialog counts the messages that come along: ${offer.body?.quote}`);
		const { to, threadId } = await quotedRoom("Quote Target");
		const before = requestsHeard.length;
		await sendTurn(to, threadId, "What did we say?");
		await sendTurn(to, threadId, "And then?");
		const turns = requestsHeard.slice(before);
		assert(turns.length >= 2 && turns.every((request) => request.includes("QUOTECODEQ")), `each request holds the quote: ${turns.length} requests, ${turns.filter((request) => request.includes("QUOTECODEQ")).length} with it`);
		assert(!turns.some((request) => request.includes("FORGOTCODE")) && filesHolding(roomDir(to), "FORGOTCODE").length === 0, "a forgotten message is never quoted, nor kept in the new room");
	});

	await row("Q2 Remember never reads the quote, and once remembered Ask your rooms never does, while both read the room's own chat", async () => {
		const { to, threadId } = await quotedRoom("Quote Remembered");
		await sendTurn(to, threadId, "What was the later OWNWORD question?");
		const rememberAt = requestsHeard.length;
		const proposal = await api("POST", roomPath(to, "/checkpoint/propose"), { conversationId: threadId, density: "standard" });
		const rememberRequests = requestsHeard.slice(rememberAt);
		assert(proposal.status === 200 && rememberRequests.some((request) => request.includes("OWNWORD")), `the control: Remember read the conversation: ${proposal.status} ${JSON.stringify(proposal.body).slice(0, 300)}`);
		assert(!rememberRequests.some((request) => request.includes("QUOTECODEQ")), "Remember's request never holds the quote");
		const approved = await api("POST", roomPath(to, "/checkpoint/approve"), { conversationId: threadId, model: MODEL, density: proposal.body.density, proposal: proposal.body, approvedRecentContext: proposal.body.recentContextDraft ?? proposal.body.draft ?? "### RC-DRAFT | CLOSED | 2026-12-02 | The chat\n\n**Session arc:** We talked about a question.\n\n**Body:**\n- A question was asked.\n\n**Parked:**\nNone\n" });
		assert(approved.status === 200, `Remember kept: ${approved.status} ${JSON.stringify(approved.body).slice(0, 400)}`);
		const askAt = requestsHeard.length;
		const asked = await api("POST", "/api/memory/ask", { question: "What was the later question?", rooms: [to] });
		assert(asked.status === 200 && requestsHeard.length > askAt, `Ask your rooms asked the model: ${asked.status}`);
		assert(!requestsHeard.slice(askAt).some((request) => request.includes("QUOTECODEQ")), "Ask your rooms never sends the quote");
		// What the room's recall and Ask your rooms search: the remembered chat is there, the quote is not.
		const { collectRoomDocuments } = await import("../src/memory-search-sources.js");
		const searched = JSON.stringify(collectRoomDocuments(to));
		assert(searched.includes("OWNWORD"), "the control: the search reads the remembered chat");
		assert(!searched.includes("QUOTECODEQ"), "the search never reads the quote");
	});

	await row("Q3 Forget of the new room's conversation leaves no file of it and no later request holding the quoted code, while the old room still holds it", async () => {
		const { to, threadId } = await quotedRoom("Quote Forgotten");
		await sendTurn(to, threadId, "What did we say?");
		assert(filesHolding(roomDir(to), "QUOTECODEQ").length > 0, "the control: the new room holds the quote before Forget");
		const forgot = await api("POST", roomPath(to, "/memento"), { conversationId: threadId });
		assert(forgot.status === 200, `Forget: ${forgot.status} ${JSON.stringify(forgot.body)}`);
		await waitUntil(() => filesHolding(roomDir(to), "QUOTECODEQ").length === 0, `no file of the new room holds the code: ${filesHolding(roomDir(to), "QUOTECODEQ")}`);
		assert(filesHolding(roomDir(quoteFrom), "QUOTECODEQ").length > 0, "the old room still holds it");
		const fresh = `pi_${to.replace(/[^a-z0-9]/g, "")}_fresh`;
		await openOnServer(to, fresh);
		const afterAt = requestsHeard.length;
		await sendTurn(to, fresh, "Anything earlier?");
		assert(requestsHeard.length > afterAt && !requestsHeard.slice(afterAt).some((request) => request.includes("QUOTECODEQ")), "no later request holds it");
	});
} finally {
	if (server) await stopSmokeServer(server as any);
}

console.log(failures.length ? `\n${failures.length} row(s) failed` : "\nall rows passed");
provider.close();
await app.close();
fs.rmSync(tempRoot, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
