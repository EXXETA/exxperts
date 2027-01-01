// A long job whose conversation gets too long midway, with nobody watching: it is shortened and goes on with the step it
// was on, no step runs twice, and its report is the whole one. Where that is not enough, the job says so on its card and
// in the list of rooms, and Try again goes on from there. Stop holds while it is being shortened, and an exxperts killed
// just then loses neither the job nor a step.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { type AskedTurn, gate, type JobScript, longJobsModel, progress } from "./long-jobs-model.js";
import { authedFetch, keptPort, killSmokeServer, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import type { RoomJobView } from "../src/room-jobs/job-view.js";

const waitUntil = waitEvery(50);
const row = (text: string) => console.log(`✓ ${text}`);
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-long-jobs-shortening-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const TOO_LONG = "This model's maximum context length is 200000 tokens. Please reduce the length of the messages.";
/** What each step leaves in the conversation: with two of them there is something to shorten. */
const LONG = "The harbour keeps a list of every boat that came in. ".repeat(1_800);
const STEPS = [1, 2, 3, 4].map((step) => `Look up thing ${step}`);

/** The steps each job was sent to do, in order, and how often its conversation was shortened. */
const did: Record<string, number[]> = {};
const shortened: Record<string, number> = {};
let shortening: Promise<void> | undefined;

/**
 * Four steps, then the report. The next one is read from what the conversation still says was done, as a real AI would.
 * `refuses`: which of its requests are over the window.
 */
const fourSteps = (name: string, refuses: readonly number[]): JobScript => ({ asked, messages }: AskedTurn) => {
	did[name] ??= [];
	if (refuses.includes(asked)) return { fails: TOO_LONG };
	const next = Math.max(0, ...[...messages.matchAll(/Look up thing (\d)[^}]*?done/g)].map(([, step]) => Number(step))) + 1;
	if (next > STEPS.length) return { words: `The report on four things for ${name}.` };
	did[name].push(next);
	return { calls: [progress(...STEPS.map((text, index): [string, "done" | "next"] => [text, index < next ? "done" : "next"])), { name: "memory_recall", arguments: { query: `thing ${next}. ${LONG}` } }] };
};
const NAMES = { goesOn: "Count the boats", cannot: "Count the trains", stops: "Count the birds", killed: "Count the clouds" };
const model = longJobsModel({
	[NAMES.goesOn]: fourSteps(NAMES.goesOn, [3]),
	[NAMES.cannot]: fourSteps(NAMES.cannot, [3, 4]),
	[NAMES.stops]: fourSteps(NAMES.stops, [3]),
	[NAMES.killed]: fourSteps(NAMES.killed, [3]),
	other: async ({ messages }) => {
		const name = Object.values(NAMES).find((each) => messages.includes(each)) ?? "none";
		shortened[name] = (shortened[name] ?? 0) + 1;
		await shortening;
		return { words: `The job ${name}. So far: Look up thing ${did[name]?.at(-1) ?? 0} is done.` };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const newRoom = (displayName: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await keptPort();
const base = `http://127.0.0.1:${port}`;
const output: string[] = [];
const start = async () => {
	const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	return server;
};
const read = async (where: string): Promise<any> => (await authedFetch(`${base}${where}`)).json();
const job = async (name: string): Promise<RoomJobView | undefined> => ((await read("/api/room-jobs")) as { jobs: RoomJobView[] }).jobs.find((each) => each.name === name);
const listed = async (roomId: string): Promise<any> => ((await read("/api/persistent-agents")) as any[]).find((room) => room.id === roomId);
const post = async (roomId: string, where: string, body: unknown) => {
	const response = await authedFetch(`${base}/api/persistent-agents/${roomId}/jobs${where}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	assert.ok(response.ok, `${where} ${response.status}`);
	return (await response.json() as { job: RoomJobView }).job;
};
const begin = async (name: string) => {
	const roomId = newRoom(name.replace("Count the ", ""));
	return { roomId, id: (await post(roomId, "", { name, instructions: `Please do this: ${name}.` })).id };
};
const ends = async (name: string): Promise<RoomJobView> => {
	await waitUntil(async () => !["queued", "working"].includes((await job(name))!.state), `“${name}” ends`, 60_000);
	return (await job(name))!;
};
/** Holds the next shortening until it is let go. */
const holdShortening = () => { const held = gate(); shortening = held.opened; return () => { shortening = undefined; held.open(); }; };

let server = await start();
try {
	const boats = await begin(NAMES.goesOn);
	const done = await ends(NAMES.goesOn);
	assert.deepEqual([done.state, done.result, done.problem], ["done", `The report on four things for ${NAMES.goesOn}.`, undefined]);
	assert.deepEqual(did[NAMES.goesOn], [1, 2, 3, 4], "each step once");
	assert.equal(shortened[NAMES.goesOn], 1);
	assert.deepEqual(done.steps.map(({ state }) => state), ["done", "done", "done", "done"]);
	assert.equal((await listed(boats.roomId)).longJob?.is, "done");
	row("a job that gets too long is shortened once and goes on: each step once, the whole report, and the list says it is there");

	const trains = await begin(NAMES.cannot);
	const failed = await ends(NAMES.cannot);
	assert.deepEqual([failed.state, failed.problem], ["failed", "Room Model can't read all this job has gathered at once. Start a smaller job, or start it again on a model that can read more. What is done so far is kept."]);
	assert.deepEqual(did[NAMES.cannot], [1, 2]);
	const [inList, asked] = [await listed(trains.roomId), model.of(NAMES.cannot).length];
	assert.deepEqual([inList.longJob?.is, inList.longJob?.name], ["failed", NAMES.cannot], JSON.stringify(inList.longJob));
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	assert.equal(model.of(NAMES.cannot).length, asked, "nothing asks on");
	assert.equal(asked, 4);
	await post(trains.roomId, `/${trains.id}`, { do: "again" });
	assert.equal((await ends(NAMES.cannot)).result, `The report on four things for ${NAMES.cannot}.`);
	assert.deepEqual(did[NAMES.cannot], [1, 2, 3, 4], "Try again repeats no step");
	row("one that is still too long after it says so on its card and in the list, asks no more, and Try again goes on from there");

	let letGo = holdShortening();
	const birds = await begin(NAMES.stops);
	await waitUntil(() => shortened[NAMES.stops] === 1, "it is being shortened", 30_000);
	assert.equal((await job(NAMES.stops))?.state, "working", "it works while it is shortened");
	assert.equal((await post(birds.roomId, `/${birds.id}`, { do: "stop" })).state, "stopped");
	letGo();
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	assert.deepEqual([(await job(NAMES.stops))?.state, model.of(NAMES.stops).length], ["stopped", 3], "nothing is asked after Stop");
	row("Stop holds while it is being shortened");

	letGo = holdShortening();
	await begin(NAMES.killed);
	await waitUntil(() => shortened[NAMES.killed] === 1, "it is being shortened", 30_000);
	await killSmokeServer(server);
	letGo();
	server = await start();
	assert.equal((await ends(NAMES.killed)).result, `The report on four things for ${NAMES.killed}.`);
	assert.deepEqual(did[NAMES.killed], [1, 2, 3, 4]);
	row("killed while it is being shortened, it goes on after the start with the step it was on");
} catch (error) {
	console.error(JSON.stringify({ did, shortened }), JSON.stringify((await read("/api/room-jobs").catch(() => ({})) as { jobs?: unknown }).jobs, null, 1)?.slice(0, 3_500));
	console.error(output.join("").split("\n").filter((line) => /\[jobs\]|"level":[456]/.test(line)).slice(-20).join("\n"));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.server.close();
}
console.log("long jobs shortening smoke passed");
process.exit(0);
