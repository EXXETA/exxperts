// What years of use leave behind stays quick to go through, and stays whole:
//
//   R1. a task run that is over is read once, however often the runs are gone through;
//   R2. a run that changes, one that goes and one still on its way are each told as they stand;
//   R3. a record changed by hand on the day it was written is read again;
//   R4. the run a due time already had is found once it is over, so its task never runs twice;
//   C1. the calendar shows a month from years ago, however many runs came since;
//   A1. an archive of hundreds of notes comes in one answer, and a smaller page still leads to the next;
//   L1. the row of a room whose chat goes on in another file, as after it was shortened, is kept, and changes with that file.
//
// Offline: no model is called, no port is opened (the routes are injected).

import { strict as assert } from "node:assert";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "years-of-use-"));
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
delete process.env.EXXPERTS_DATA_DIR;
delete process.env.EXXPERTS_STATE_HOME;
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });

const agents = await import("../src/persistent-agents.js");
const runs = await import("../src/background-runs.js");
const { cachedListRowPaths } = await import("../src/persistent-agent-row-cache.js");
const { addPersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
await Promise.all(["room-routes", "room-schedule-routes", "room-settings-routes"].map((name) => import(`../src/${name}.js`)));
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

const DAY = 86_400_000;
const MODEL = { provider: "anthropic", model: "claude-opus-5-5", label: "Claude Opus 5.5" };
const failures: string[] = [];
async function row(id: string, label: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${id} ${label}`);
	} catch (error) {
		failures.push(id);
		console.log(`  FAIL ${id} ${label}: ${error instanceof Error ? error.message : String(error)}`);
	}
}
const get = async (url: string): Promise<any> => {
	const answer = await app.inject({ method: "GET", url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN } });
	assert.equal(answer.statusCode, 200, `${url}: ${answer.body.slice(0, 300)}`);
	return JSON.parse(answer.body);
};
const newRoom = (displayName: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;

/** How many run records are read while `run` runs. */
function recordsRead(run: () => unknown): number {
	const real = fs.readFileSync;
	let read = 0;
	(fs as any).readFileSync = (...args: any[]) => {
		if (path.basename(String(args[0])) === "run.json") read += 1;
		return (real as any)(...args);
	};
	syncBuiltinESMExports();
	try {
		run();
	} finally {
		(fs as any).readFileSync = real;
		syncBuiltinESMExports();
	}
	return read;
}

const roomId = newRoom("Household");
const job = addPersistentRoomScheduleJob(roomId, { name: "Morning news", prompt: "What is new?", type: "cron", schedule: "0 0 7 * * *" });
/** The task's run of a due time; its file last changed then, unless told otherwise. */
function runDue(due: number, status: "succeeded" | "running", changed = due): string {
	const now = new Date(due), dueAt = now.toISOString();
	const made = runs.createBackgroundRun({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, source: { trigger: "schedule-due", schedulerJobId: job.id, dueAt }, target: { kind: "fresh-thread", roomId, modelPolicyKey: "scheduledRoom" }, status, now });
	fs.utimesSync(runs.backgroundRunRecordPath(made.runId), new Date(changed), new Date(changed));
	return made.runId;
}

try {
	const longAgo = Date.UTC(2023, 2, 1, 7), EARLIER = 40, SINCE = 1_010;
	const old = Array.from({ length: EARLIER }, (_, i) => runDue(longAgo + i * DAY / 2, "succeeded"));
	const onItsWay = runDue(longAgo + 100 * DAY, "running");
	const today = runDue(Date.now() - 60_000, "succeeded");

	await row("R1", "a run that is over is read once, however often the runs are gone through", () => {
		assert.equal(runs.listBackgroundRuns({ limit: 100 }).length, EARLIER + 2);
		const again = recordsRead(() => assert.equal(runs.listBackgroundRuns({ limit: 100 }).length, EARLIER + 2));
		assert.equal(again, 1, `the second time reads ${again} records, not only the one still on its way`);
	});
	await row("R2", "a run that changes, one that goes and one still on its way are told as they stand", () => {
		const standing = (id: string) => runs.listBackgroundRuns({ limit: 100 }).find((run) => run.runId === id);
		runs.updateBackgroundRunStatus(onItsWay, "succeeded", { message: "Done after all." });
		assert.equal(standing(onItsWay)?.status, "succeeded");
		runs.updateBackgroundRun(old[3]!, { message: "Read by the person." });
		assert.equal(standing(old[3]!)?.message, "Read by the person.");
		fs.rmSync(path.dirname(runs.backgroundRunRecordPath(old[4]!)), { recursive: true });
		assert.equal(standing(old[4]!), undefined, "a deleted run is still told");
	});
	await row("R3", "a record changed by hand on the day it was written is read again", () => {
		const file = runs.backgroundRunRecordPath(today);
		fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf-8")), message: "Changed by hand." }));
		assert.equal(runs.listBackgroundRuns({ limit: 100 }).find((run) => run.runId === today)?.message, "Changed by hand.");
	});
	await row("R4", "the run a due time already had is found once it is over", () => {
		const found = (due: number) => runs.findBackgroundRunByScheduledOccurrence({ roomId, schedulerJobId: job.id, dueAt: new Date(due).toISOString() })?.runId;
		assert.equal(found(longAgo), old[0]);
		assert.equal(found(longAgo + 4 * DAY / 2), undefined, "a deleted run is still found");
		assert.equal(found(longAgo + 1), undefined);
	});
	await row("C1", "the calendar shows a month from years ago, however many runs came since", async () => {
		for (let i = 0; i < SINCE; i += 1) runDue(longAgo + (200 + i) * DAY, "succeeded");
		const past = await get(`/api/scheduled-tasks/past?from=${new Date(longAgo - DAY).toISOString()}&to=${new Date(longAgo + 25 * DAY).toISOString()}`);
		assert.equal(past.runs.length, EARLIER - 1, "the runs of that month");
	});
	await row("A1", "an archive of hundreds of notes comes in one answer, and a smaller page still leads to the next", async () => {
		const HELD = 700, file = path.join(agentsRoot, roomId, "L1b", "archive", "entries.md");
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, `# Archive\n\n${Array.from({ length: HELD }, (_, i) => `<!-- e: id=m-${String(i + 1000)} kind=fact saved=2024-01-01 from=RC-0003 learned=2024-01-01 archived=2024-06-01 why=user topic="Suppliers" section="Deep Memory" -->\n- Supplier ${i} delivers on day ${i}.\n`).join("\n")}`);
		const all = await get(`/api/persistent-agents/${roomId}/memory/archive?limit=2000`);
		assert.equal(all.entries.length, HELD);
		assert.equal(all.next, undefined);
		const first = await get(`/api/persistent-agents/${roomId}/memory/archive?limit=300`);
		const second = await get(`/api/persistent-agents/${roomId}/memory/archive?limit=2000&before=${encodeURIComponent(first.next)}`);
		assert.deepEqual([...first.entries, ...second.entries].map((entry: any) => entry.id), all.entries.map((entry: any) => entry.id));
	});
	await row("L1", "the row of a room whose chat goes on in another file is kept, and changes with that file", async () => {
		const agentId = newRoom("Goes on"), threadId = "c_goes_on";
		const { thread } = agents.writePersistentAgentThread(agentId, threadId, { state: "active", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: "Pick a logo." }, { kind: "assistant", id: "a1", text: "The blue one." }] }, {
			createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId, model, cwd: tempHome }),
		});
		const session = agents.openPersistentAgentPiSessionManager(agentId, thread.runtime as any, tempHome);
		const say = (role: string, text: string) => session.appendMessage({ role, content: role === "user" ? text : [{ type: "text", text }], ...(role === "user" ? {} : { api: "responses", provider: MODEL.provider, model: MODEL.model, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop" }), timestamp: Date.now() } as any);
		say("user", "Pick a logo.");
		say("assistant", "The blue one.");
		const recordFile = path.join(agentsRoot, agentId, "runtime", "threads", `${threadId}.json`), record = JSON.parse(fs.readFileSync(recordFile, "utf-8"));
		const before = path.join(agentsRoot, agentId, record.runtime.sessionFileRelPath), relPath = record.runtime.sessionFileRelPath.replace(/\.jsonl$/, ".2.jsonl"), after = path.join(agentsRoot, agentId, relPath);
		fs.renameSync(before, after);
		fs.writeFileSync(recordFile, JSON.stringify({ ...record, runtime: { ...record.runtime, sessionFileRelPath: relPath } }));
		for (let i = 0; i < 3; i += 1) await get("/api/persistent-agents");
		assert.ok(cachedListRowPaths(agentId)?.includes(after), `the kept row does not follow ${relPath}: ${JSON.stringify(cachedListRowPaths(agentId))}`);
	});
} finally {
	await app.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}
assert.deepEqual(failures, [], "years of use smoke failed");
console.log("years of use smoke passed");
process.exit(0);
