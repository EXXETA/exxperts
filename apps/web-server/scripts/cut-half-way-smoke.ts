// Work nobody watches that ends half way. A scheduled task whose AI fails after its first words has failed, and what it had
// said stays in the room above the line that says why; a failure it got over is none. A long job asks the monthly limit
// before each of its calls, so the first answer that reaches it is the last one paid. What is added to a job while its turn
// is made ready reaches it. A report cut by the AI's own limit says so.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { longJobsModel, progress } from "./long-jobs-model.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);
const row = (text: string) => console.log(`✓ ${text}`);
const home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-half-way-")), "home");
const appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: process.cwd() });

const FIRST = { words: "I will look at the list first.", calls: [{ name: "memory_recall", arguments: { query: "list" } }] };
const model = longJobsModel({
	chat: ({ messages, asked }) => {
		if (!messages.includes(FIRST.words)) return FIRST;
		if (messages.includes("Write it all")) return { words: "The first half of it.", cut: true };
		return messages.includes("Get over it") && asked % 2 === 1 ? { words: "The list is done." } : { fails: "Your credit balance is too low to access the API." };
	},
	"Read the offers": ({ results }) => (results.length === 0 ? { calls: [progress(["Read them", "now"], ["Compare them", "next"])] } : { words: "never paid for" }),
	"List every tram stop": () => ({ words: "1. Bellevue\n2. Central", cut: true }),
	"Plan the offsite": ({ told }) => ({ words: `Told: ${told}` }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);

const agents = await import("../src/persistent-agents.js");
const { executePersistentRoomBackgroundPrompt } = await import("../src/persistent-room-background-execution.js");
const { resolveScheduledRoomModel } = await import("../src/room-models.js");
const limits = await import("../src/spending-limit.js");
const jobs = await import("../src/room-jobs/jobs.js");
const store = await import("../src/room-jobs/jobs-store.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Planning", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const lock = resolveScheduledRoomModel(roomId);

try {
	// ── A long job at the monthly limit ──
	const makeJob = (name: string) => store.createRoomJob({ roomId, name, instructions: `Please do this: ${name}.`, steps: [], model: lock, typed: true } as any);
	const now = (id: string) => store.readRoomJob(roomId, id)!;
	limits.useSpendingPrices(() => ({ input: 10_000, output: 0, cacheRead: 0, cacheWrite: 0 }));
	limits.setSpendingLimit(null, 1);
	const offers = jobs.startRoomJob({ roomId, name: "Read the offers", instructions: "Read the offers.", steps: [], model: lock, typed: true } as any);
	await waitUntil(() => now(offers.id).state === "failed" || now(offers.id).state === "done", "the job ends");
	assert.equal(model.of("Read the offers").length, 1, "the AI is asked once: its first answer reached the limit");
	assert.match(now(offers.id).problem ?? "", /^Your monthly limit of \$1 is reached\./);
	assert.deepEqual(now(offers.id).steps, [{ text: "Read them", state: "now" }, { text: "Compare them", state: "next" }], "what it did so far stays");
	limits.setSpendingLimit(null, 1_000);
	row("a job at the monthly limit makes no further call, says so, and keeps what it did");

	// ── A scheduled task ──
	const run = (prompt: string) => executePersistentRoomBackgroundPrompt({ roomId, target: { kind: "fresh-thread", model: lock }, prompt, executionId: `half-way-${prompt.length}`, agentDir } as any);
	const failed: any = await run("Go through the list.").then((result) => ({ said: result.assistantText }), (error) => error);
	assert.ok(failed instanceof Error, `a task cut off after its first words has failed, got the report ${JSON.stringify(failed.said)}`);
	assert.equal((failed as any).code, "ai_did_not_answer");
	assert.equal((failed as any).ai.underWay, undefined, "it had only read, so it may run again by itself");
	const thread = fs.readdirSync(path.join(agentsRoot, roomId, "runtime"), { recursive: true }).map(String).filter((file) => file.endsWith(".json")).map((file) => fs.readFileSync(path.join(agentsRoot, roomId, "runtime", file), "utf8")).find((text) => text.includes("Go through the list."))!;
	assert.ok(thread.includes(FIRST.words) && thread.includes(failed.message), "the room keeps what it had said, and the line that says why it ended");
	row("a task whose AI fails half way has failed, and what it had said is kept above why");

	// ── An answer the AI's own limit cut ──
	const cutTask = await run("Write it all down.");
	assert.match(cutTask.assistantText, /The first half of it\.\n\n_This ends early: /, "a task's report says that it ends early");
	const stops = jobs.startRoomJob({ roomId, name: "List every tram stop", instructions: "List every tram stop.", steps: [], model: lock, typed: true } as any);
	await waitUntil(() => now(stops.id).state === "done", "the list is done");
	assert.match(now(stops.id).result ?? "", /^1\. Bellevue\n2\. Central\n\n_This ends early: /, "and so does a job's");
	row("a report the AI's limit cut says that it ends early");

	// ── Words added while a job's turn is made ready ──
	const offsite = makeJob("Plan the offsite");
	store.changeRoomJob(roomId, offsite.id, (job) => ({ ...job, next: { text: "Long job: Plan the offsite", typed: true }, added: [{ text: "Add parking", typed: true }] }));
	jobs.workOnJobs();
	assert.equal(now(offsite.id).state, "working");
	jobs.tellRoomJob(roomId, offsite.id, { text: "Add lunch", typed: true });
	await waitUntil(() => now(offsite.id).state === "done", "the job is done");
	const [first] = model.of("Plan the offsite");
	assert.ok(first!.includes("Add parking") && first!.includes("Add lunch"), "both reach it with its first words");
	assert.equal(model.of("Plan the offsite").at(-1)!.split("Add lunch").length - 1, 1, "and once");
	assert.equal(now(offsite.id).added, undefined);
	row("words added while a job's turn is made ready reach it, once");
} finally {
	model.server.close();
	fs.rmSync(path.dirname(home), { recursive: true, force: true });
}
console.log("cut half way smoke passed");
process.exit(0);
