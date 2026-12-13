// Hard line, a new room from this room (room-from-room.ts), its kill rows: what
// a kill or a failed write leaves of a Create and of its Undo. The other rows
// are in room-from-room-hard-line-smoke.ts; these run apart, so each smoke ends
// inside the smoke runner's time limit.
//
// M3  a failed write or a kill at each step of a Create and of its Undo, then
//     the same request sent again, leaves the old room's open items, tasks and
//     their next times as they were, the new room with no task and no open
//     item, and no task run in it; the due occurrence runs once, in the old room
// M18 open items and scheduled tasks ticked: a kill or a failed write at each
//     step from the new room's rename on, and at each of its Undo, leaves the
//     new room both tasks once or none, none run there for a time already
//     past, and no task waiting under an id no room has
//
// Each cut runs in a child of this file, on its own copy of one prepared home,
// and its next start is another child, as kill-at-write-harness.ts runs a
// server's; the cuts run in that harness's pool.
// Run: npx tsx apps/web-server/scripts/room-from-room-kill-hard-line-smoke.ts
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
// A child run of this file: "create" makes a room from the kill source and "undo" undoes it, each may be killed at a
// write; "check" is the next start, which scans for due tasks, sends the same request again and says what each room holds.
const CHILD = process.env.ROOM_FROM_ROOM_CHILD as "create" | "undo" | "check" | undefined;
const tempRoot = CHILD ? "" : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-from-room-")));
const home = CHILD ? process.env.ROOM_FROM_ROOM_HOME! : path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
for (const name of ["EXXPERTS_DATA_DIR", "EXXPERTS_STATE_HOME", "EXXPERTS_REAL_HOME"]) delete process.env[name];
// UTC, so the dated tasks fall where the rows say on any computer; the children inherit it.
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
const roomModels = await import("../src/room-models.js");
const memoryEntries = await import("../src/memory-entries.js");
const shelf = await import("../src/persistent-room-shelf.js");
const { setRoomBoxForTests } = await import("../src/room-box/box-available.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const runs = await import("../src/background-runs.js");
const { scanPersistentRoomScheduleDueRuns } = await import("../src/persistent-room-schedule-due-scan.js");

// --- The kill rows' child runs ------------------------------------------------------------------------------

const KILL_SOURCE = "kill-source";
const KILL_TARGET = "Kill Target";
const KILL_DUE = new Date(Date.UTC(2026, 10, 9, 10, 5));
/** Whether the kill rows' Create ticks the open items and scheduled tasks too (M18): its child runs inherit it. */
const killTicked = () => process.env.ROOM_FROM_ROOM_TICKED === "1";
/** The kill rows' Create, as the page sends it: everything ticked, its own id, nothing moved. */
const KILL_CREATE = { name: KILL_TARGET, folder: { kind: "later" }, bring: { files: true, notes: true, instructions: true, skills: true, connectors: true, quote: true, items: killTicked(), tasks: killTicked() }, requestId: "kill-create-request" };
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

/** Where the kill rows' rooms stand, read from the files: the new room is `kill-target` once there. */
function killState(): Record<string, unknown> {
	const target = fs.readdirSync(agentsRoot).find((name) => name.startsWith("kill-target") && !name.includes(".purging-")) ?? null;
	const there = target !== null && fs.existsSync(path.join(agentsRoot, target, "agent.json"));
	const text = (roomId: string) => {
		try {
			return fs.readFileSync(path.join(agentsRoot, roomId, "L1b", "current.md"), "utf-8");
		} catch {
			return "";
		}
	};
	const jobs = (roomId: string): any[] => {
		try {
			return JSON.parse(fs.readFileSync(schedules.persistentRoomScheduleStorePath(roomId), "utf-8")).jobs ?? [];
		} catch {
			return [];
		}
	};
	const newId = target ?? "kill-target";
	const lines = killFacts(KILL_SOURCE).lines;
	return {
		there,
		target,
		itemNew: there && text(newId).includes("KILLITEM"),
		jobsNew: there ? jobs(newId).length : 0,
		line: there ? lines.includes(`started_here_${newId}`) : null,
		// Once no room is there, no line names one: a line of a room undone is gone.
		strayLine: !there && lines.some((id) => id.startsWith("started_here_")),
		// Nor does any task wait for the next room of its id.
		strayTasks: !there && jobs("kill-target").length > 0,
		facts: killFacts(KILL_SOURCE),
	};
}

// The rows judge a Mac's new room, and so do the child runs, which answer before any row: on Windows a Create would
// otherwise wait for the box's check at start, which no child runs.
setRoomBoxForTests({ platform: "darwin", windows: null });

const asPage = (method: "POST", url: string, payload: object) => app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload });

if (CHILD === "create") {
	// What the old room holds before: every Create and every Undo leaves exactly this. Written outside the counted folder.
	fs.writeFileSync(path.join(home, "before.json"), JSON.stringify(killFacts(KILL_SOURCE)));
	fs.writeFileSync(process.env.KILL_ARM!, "armed\n");
	const answer = await asPage("POST", `/api/persistent-agents/${KILL_SOURCE}/new-room`, KILL_CREATE);
	console.log(`CREATED ${answer.statusCode} ${JSON.parse(answer.body || "{}").code ?? ""}`);
	// Right after the answer, as she finds the rooms.
	console.log(`STATE ${JSON.stringify(killState())}`);
	process.exit(0);
}
if (CHILD === "undo") {
	// Undo of the Create a template holds, the new room unused: the old room asks, as the page does.
	fs.writeFileSync(process.env.KILL_ARM!, "armed\n");
	const answer = await asPage("POST", `/api/persistent-agents/${KILL_SOURCE}/new-room/undo`, { room: "kill-target" });
	console.log(`UNDONE ${answer.statusCode} ${JSON.parse(answer.body || "{}").code ?? ""}`);
	// Right after the answer, as she finds the rooms.
	console.log(`STATE ${JSON.stringify(killState())}`);
	process.exit(0);
}
if (CHILD === "check") {
	// The next start: a due scan of each room first, as the scan loop may run before anything reads the rooms.
	const target = fs.readdirSync(agentsRoot).find((name) => name.startsWith("kill-target") && !name.includes(".purging-")) ?? null;
	const scans = [KILL_SOURCE, ...(target ? [target] : [])].map((roomId) => scanPersistentRoomScheduleDueRuns({ roomId, now: KILL_DUE }).summary.created);
	// Then the same request sent again, as the page sends it after an answer that never came.
	const again = process.env.KILL_AGAIN === "undo"
		? await asPage("POST", `/api/persistent-agents/${KILL_SOURCE}/new-room/undo`, { room: target ?? "kill-target" })
		: await asPage("POST", `/api/persistent-agents/${KILL_SOURCE}/new-room`, KILL_CREATE);
	const after = fs.readdirSync(agentsRoot).find((name) => name.startsWith("kill-target") && !name.includes(".purging-")) ?? null;
	const runsIn = (roomId: string) => runs.listBackgroundRuns({ scope: { kind: "persistent-room", roomId }, kind: "scheduled-prompt", limit: 500 }).length;
	console.log(`CHECK ${JSON.stringify({
		scans,
		again: answerOf(again),
		runsOld: runsIn(KILL_SOURCE),
		runsNew: after ? runsIn(after) : 0,
		hidden: after ? remoteRoomExposure.isHidden(after) : null,
		sourceHidden: remoteRoomExposure.isHidden(KILL_SOURCE),
		state: killState(),
	})}`);
	process.exit(0);
}

function answerOf(answer: { statusCode: number; body: string }): string {
	let code = "";
	try {
		code = JSON.parse(answer.body || "{}").code ?? (JSON.parse(answer.body || "{}").alreadyUndone ? "alreadyUndone" : "");
	} catch { /* no body */ }
	return `${answer.statusCode} ${code}`;
}

const failures: string[] = [];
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

const roomDir = (roomId: string) => path.join(agentsRoot, roomId);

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

console.log("new room from this room: kill hard line");

// --- A kill at each step of a Create and of its Undo ---------------------------------------------------------

const tsxLoader = pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm")).href;
const killPreload = pathToFileURL(path.join(import.meta.dirname, "kill-at-write-preload.mjs")).href;
const thisFile = path.join(import.meta.dirname, "room-from-room-kill-hard-line-smoke.ts");
// A child run's flush does nothing and is still counted as a step, since the kill preload loads after this one: a kill
// keeps what the system already holds, so the next start reads the same either way. Only the disk's time goes, which
// many runs side by side wait on.
const noFlushPreload = `data:text/javascript,${encodeURIComponent('import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module"; fs.fsyncSync = () => {}; syncBuiltinESMExports();')}`;
/** A child run's output, and whether a kill ended it (Windows names no signal and exits with 1, as kill-at-write-harness.ts reads it). */
function child(mode: "create" | "undo" | "check", childHome: string, kill?: Record<string, string>, env: Record<string, string> = {}): Promise<{ output: string; killed: boolean }> {
	return new Promise((resolve) => {
		const proc = spawn(process.execPath, ["--import", tsxLoader, "--import", noFlushPreload, ...(kill ? ["--import", killPreload] : []), thisFile], {
			cwd: path.join(repoRoot, "apps", "web-server"),
			// One compile cache for every child run, so each after the first loads the server's modules already compiled.
			env: { ...process.env, NODE_COMPILE_CACHE: path.join(tempRoot, "compile-cache"), ROOM_FROM_ROOM_CHILD: mode, ROOM_FROM_ROOM_HOME: childHome, HOME: childHome, USERPROFILE: childHome, EXXPERTS_CODING_AGENT_DIR: path.join(childHome, ".exxperts", "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: path.join(childHome, ".exxperts", "app", "personalized-agents"), ...env, ...(kill ?? {}) },
		});
		let output = "";
		proc.stdout.on("data", (chunk) => { output += String(chunk); });
		proc.stderr.on("data", (chunk) => { output += String(chunk); });
		proc.on("close", (code, signal) => resolve({ output, killed: signal === "SIGKILL" || (process.platform === "win32" && code === 1) }));
	});
}

/** The kill source: a hidden room with an open item, a task due at KILL_DUE and one switched off, notes, a file and a quote. */
function plantKillSource(): void {
	const id = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Kill Source", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }, { newId: () => KILL_SOURCE }).agent.agentId);
	roomModels.writeRoomModels(id, { conversation: MODEL });
	plantMemory(id, { note: "KILLNOTE", other: "KILLOTHER", item: "KILLITEM", done: "KILLDONE" });
	const shelfDir = shelf.persistentRoomShelfDirPath(id);
	fs.mkdirSync(shelfDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(shelfDir, "plan.txt"), "the plan\n");
	plantConversation(id, [["What about the kill?", "Here is the kill, answered."]]);
	schedules.addPersistentRoomScheduleJob(id, { name: "Kill report", type: "interval", schedule: "1h", prompt: "Write KILLTASK", now: new Date(Date.UTC(2026, 10, 9, 8, 0)) });
	schedules.addPersistentRoomScheduleJob(id, { name: "Kill quiet", type: "interval", schedule: "1h", prompt: "Write KILLQUIET", enabled: false, now: new Date(Date.UTC(2026, 10, 9, 8, 0)) });
	remoteRoomExposure.setExposed(id, false);
}

/** A home holding the kill source, made once: each cut runs in a copy of it. */
function killTemplate(): string {
	const template = path.join(tempRoot, "kill-template");
	if (!fs.existsSync(template)) {
		plantKillSource();
		fs.cpSync(home, template, { recursive: true });
	}
	return template;
}

/** One traced write of a child run, as the kill preload writes it. */
type TracedStep = { step: number; op: string; target: string; bytes?: unknown };
type Cut = { step: TracedStep; how: string };
type KillFacts = ReturnType<typeof killFacts>;

/** Runs a child in a copy of `template` with the preload counting its writes from its arm on: traced, cut at a step, or failing one. */
async function childAt(mode: "create" | "undo", template: string, name: string, cut?: Cut | "trace"): Promise<{ output: string; killed: boolean; home: string; steps: TracedStep[] }> {
	const stepHome = path.join(tempRoot, name);
	fs.cpSync(template, stepHome, { recursive: true });
	const trace = `${stepHome}.trace`;
	const env = { KILL_ROOT: path.join(stepHome, ".exxperts", "app"), KILL_ARM: `${stepHome}.arm`, ...(cut === "trace" ? { KILL_TRACE: trace, KILL_STEP: "0" } : cut ? { KILL_STEP: String(cut.step.step), KILL_HOW: cut.how } : {}) };
	const run = await child(mode, stepHome, env);
	const steps = cut === "trace" ? fs.readFileSync(trace, "utf-8").trim().split("\n").map((line) => JSON.parse(line) as TracedStep) : [];
	return { ...run, home: stepHome, steps };
}

/** Before each write, after each rename, a write that carries bytes torn to nothing and halfway, and each write failed as a full disk fails it. */
function cutsOf(steps: TracedStep[]): Cut[] {
	return steps.filter((step) => step.op !== "fsyncSync").flatMap((step) => [{ step, how: "before" }, ...(step.op === "renameSync" ? [{ step, how: "after" }] : []), ...(step.bytes ? [{ step, how: "torn-empty" }, { step, how: "torn-half" }] : []), { step, how: "fail" }]);
}

const lineOf = (output: string, mark: string) => output.split("\n").find((text) => text.startsWith(`${mark} `))?.slice(mark.length + 1) ?? null;

/** What holds whatever was cut: the old room's notes and tasks as they were, and in the new room no task or open item, or, ticked, the item and both tasks or none yet. */
function roomsProblems(state: any, before: KillFacts): string[] {
	const problems: string[] = [];
	if (state.facts.notes !== before.notes) problems.push(`the old room's notes changed: ${state.facts.notes} against ${before.notes}`);
	if (state.facts.tasks !== before.tasks) problems.push(`the old room's tasks or their next times changed: ${state.facts.tasks} against ${before.tasks}`);
	if (state.itemNew !== (killTicked() && state.there)) problems.push(`the open item is ${state.itemNew ? "" : "not "}in the new room`);
	if (state.jobsNew !== 0 && !(killTicked() && state.jobsNew === 2)) problems.push(`the new room has ${state.jobsNew} tasks`);
	return problems;
}

/** What she finds right after a cut Create or Undo, as its answer says: made with everything, or nothing; undone, or not. */
function answeredProblems(mode: "create" | "undo", output: string, before: KillFacts): string[] {
	const answer = lineOf(output, mode === "create" ? "CREATED" : "UNDONE");
	const state = JSON.parse(lineOf(output, "STATE") ?? "null");
	if (!answer || !state) return [`no answer: ${output.slice(-1500)}`];
	const problems = roomsProblems(state, before);
	const [status, code] = answer.split(" ");
	if (mode === "create") {
		if (status === "201" && killTicked() && state.jobsNew !== 2) problems.push(`answered made, with ${state.jobsNew} of the two tasks`);
		if (status === "201" && !(state.there && state.line)) problems.push(`answered made, but the room or its line is not there: ${JSON.stringify(state)}`);
		if (status === "500" && code === "not_finished" && !state.there) problems.push(`answered not finished, but no room is there: ${JSON.stringify(state)}`);
		if (status === "500" && code !== "not_finished" && state.there) problems.push(`answered not made, but the room is there: ${JSON.stringify(state)}`);
		if (status !== "201" && status !== "500") problems.push(`answered ${answer}`);
	} else {
		if (status === "200" && state.there) problems.push(`answered undone, but the new room is there: ${JSON.stringify(state)}`);
		if (status !== "200" && !state.there) problems.push(`answered ${answer}, but the new room is gone: ${JSON.stringify(state)}`);
	}
	return problems;
}

/** Each cut of a traced run in its own copy, `lanes` at a time, then the next start and the same request sent again; every problem, by its cut. */
async function runCuts(mode: "create" | "undo", template: string, cuts: Cut[], ranOnce: { count: number }): Promise<string[]> {
	const problems: string[] = [];
	const before = JSON.parse(fs.readFileSync(path.join(template, "before.json"), "utf-8")) as KillFacts;
	// The kill harness's pool, KILL_LANES at a time, so the smoke runner and the gate read this smoke as one that runs
	// servers side by side and give it the room they give the kill smokes. The folder it makes on loading goes unused.
	const { pool, lanes, tempRoot: harnessTemp } = await import("./kill-at-write-harness.js");
	fs.rmSync(harnessTemp, { recursive: true, force: true });
	await pool(cuts, lanes, async (cut) => {
		const say = (what: string) => problems.push(`${mode} step ${cut.step.step} ${cut.how} (${cut.step.op} ${path.basename(cut.step.target)}): ${what}`);
		const run = await childAt(mode, template, `${mode}-${cut.step.step}-${cut.how}`, cut);
		if (cut.how === "fail") {
			if (run.killed) say(`the failed write killed the run: ${run.output.slice(-1500)}`);
			for (const problem of answeredProblems(mode, run.output, before)) say(problem);
		} else if (!run.killed) {
			say(`the kill never came: ${run.output.slice(-1500)}`);
			return;
		}
		const checked = (await child("check", run.home, undefined, { KILL_AGAIN: mode })).output;
		const line = lineOf(checked, "CHECK");
		if (!line) {
			say(`the next start failed: ${checked.slice(-1500)}`);
			return;
		}
		const found = JSON.parse(line);
		for (const problem of roomsProblems(found.state, before)) say(`${problem} ${line}`);
		if (found.runsNew !== 0) say(`a task ran in the new room ${line}`);
		if (found.runsOld !== 1) say(`the due occurrence ran ${found.runsOld} times in the old room, not once ${line}`);
		if (found.sourceHidden !== true) say(`the hidden old room is no longer hidden ${line}`);
		// Sent again, the Create answers with its room, and its line is there; the Undo answers undone, and no room or line is left.
		if (mode === "create" && !(found.again === "201 " && found.state.there && found.state.line && found.hidden === true)) say(`sent again, the Create did not end with its room, its line and its hide ${line}`);
		if (mode === "create" && killTicked() && found.state.jobsNew !== 2) say(`sent again, the Create ended with ${found.state.jobsNew} of the two tasks ${line}`);
		if (found.state.strayTasks) say(`tasks wait under the id no room has ${line}`);
		if (mode === "undo" && !(found.again.startsWith("200") && !found.state.there && !found.state.strayLine)) say(`sent again, the Undo did not end with no room and no line ${line}`);
		if (found.runsOld === 1) ranOnce.count += 1;
		fs.rmSync(run.home, { recursive: true, force: true });
	});
	return problems;
}

await row("M3 a write that fails or a kill, at each write of a Create and of its Undo, then the same request sent again: she is told the truth, the old room's open items, tasks and next times are as they were, the new room has no task and no open item, no task runs there, and the due occurrence runs once, in the old room", async () => {
	const template = killTemplate();
	const traced = await childAt("create", template, "kill-trace", "trace");
	assert(lineOf(traced.output, "CREATED") === "201 ", `the traced Create: ${traced.output.slice(-2000)}`);
	assert(traced.steps.length > 10, `the Create writes in steps: ${traced.steps.length}`);
	fs.copyFileSync(path.join(traced.home, "before.json"), path.join(template, "before.json"));
	const ranOnce = { count: 0 };
	const creates = cutsOf(traced.steps);
	const problems = await runCuts("create", template, creates, ranOnce);
	// Undo of the finished Create, the new room unused, cut at each of its writes.
	const undoTemplate = path.join(tempRoot, "undo-template");
	fs.cpSync(traced.home, undoTemplate, { recursive: true });
	const undoTrace = await childAt("undo", undoTemplate, "undo-trace", "trace");
	assert(lineOf(undoTrace.output, "UNDONE") === "200 ", `the traced Undo: ${undoTrace.output.slice(-2000)}`);
	const undos = cutsOf(undoTrace.steps);
	problems.push(...await runCuts("undo", undoTemplate, undos, ranOnce));
	assert(problems.length === 0, `${problems.length} problems over ${creates.length + undos.length} cuts:\n${problems.slice(0, 8).join("\n")}`);
	// The control: at least one cut reached its next start, so the checks above judged a run and not an empty list.
	assert(ranOnce.count > 0, "no cut's next start ran the due occurrence");
	console.log(`       (${creates.length} cuts over ${traced.steps.length} traced Create steps, ${undos.length} over ${undoTrace.steps.length} Undo steps)`);
});

await row("M18 open items and scheduled tasks ticked, a write that fails or a kill at each write from the new room's rename on, and at each of its Undo, then the same request sent again: the new room has both tasks once or none, none runs there for a time already past, and no task waits under an id no room has", async () => {
	process.env.ROOM_FROM_ROOM_TICKED = "1";
	try {
		const template = killTemplate();
		const traced = await childAt("create", template, "ticked-trace", "trace");
		assert(lineOf(traced.output, "CREATED") === "201 ", `the traced Create: ${traced.output.slice(-2000)}`);
		fs.copyFileSync(path.join(traced.home, "before.json"), path.join(template, "before.json"));
		const renamed = traced.steps.findIndex((step) => step.op === "renameSync" && path.basename(step.target) === "kill-target");
		assert(renamed > 0 && traced.steps.slice(renamed).some((step) => step.target.includes("persistent-room-schedules")), `the tasks are written after the rename: ${JSON.stringify(traced.steps.slice(-12))}`);
		const ranOnce = { count: 0 };
		const creates = cutsOf(traced.steps.slice(renamed));
		const problems = await runCuts("create", template, creates, ranOnce);
		const undoTemplate = path.join(tempRoot, "ticked-undo-template");
		fs.cpSync(traced.home, undoTemplate, { recursive: true });
		const undoTrace = await childAt("undo", undoTemplate, "ticked-undo-trace", "trace");
		assert(lineOf(undoTrace.output, "UNDONE") === "200 ", `the traced Undo: ${undoTrace.output.slice(-2000)}`);
		const undos = cutsOf(undoTrace.steps);
		problems.push(...await runCuts("undo", undoTemplate, undos, ranOnce));
		assert(problems.length === 0, `${problems.length} problems over ${creates.length + undos.length} cuts:\n${problems.slice(0, 8).join("\n")}`);
		assert(ranOnce.count > 0, "no cut's next start ran the due occurrence");
		console.log(`       (${creates.length} cuts of the Create, ${undos.length} of the Undo)`);
	} finally {
		delete process.env.ROOM_FROM_ROOM_TICKED;
	}
});

console.log(failures.length ? `\n${failures.length} row(s) failed` : "\nall rows passed");
provider.close();
await app.close();
fs.rmSync(tempRoot, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
