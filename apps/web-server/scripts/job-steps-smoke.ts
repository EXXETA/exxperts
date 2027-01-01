// A long job's steps once its report is written: "Done" never stands beside a step that looks untouched. The job's AI is
// asked once which steps it did and may do nothing else for it. What it left out is shown so, what it doesn't answer for
// is shown as not known, and neither gets a tick. Whatever comes of the question, the report stays as it was.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { type Answered, gate, longJobsModel, progress } from "./long-jobs-model.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import type { RoomJobView } from "../src/room-jobs/job-view.js";
import { STEPS_QUESTION } from "../src/room-jobs/steps-at-end.js";

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-job-steps-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const [PICK, REVIEWS, WRITE] = ["Pick three tents", "Check the reviews", "Write the comparison"] as const;
const REPORT = "The second tent fits best.";
/** Two steps are open as it writes its report, as a real AI left them. */
const leavesOpen = ({ told, results }: { told: string; results: string[] }): Answered => (told.includes("Add the weights") ? { words: "The second tent fits best, at 3 kg." } : results.length === 0 ? { calls: [progress([PICK, "done"], [REVIEWS, "now"], [WRITE, "next"])] } : { words: REPORT });
const [toldGo, stopGo] = [gate(), gate()];
const NAMES = ["Did them all", "Left one out", "Answers for one", "Answers in words", "Does something else", "Cannot be asked", "Is told more", "Is stopped"] as const;
const model = longJobsModel({
	...Object.fromEntries(NAMES.map((name) => [name, leavesOpen])),
	"Ticked in time": ({ results }) => (results.length === 0 ? { calls: [progress([PICK, "done"], [REVIEWS, "done"], [WRITE, "now"])] } : { words: REPORT }),
}, [], {
	"Left one out": () => ({ calls: [progress([PICK, "done"], [REVIEWS, "left_out"], [WRITE, "done"])] }),
	// The other is gone from its list, which settles nothing.
	"Answers for one": () => ({ calls: [progress([PICK, "done"], [WRITE, "done"])] }),
	"Answers in words": () => ({ words: "All of them are done." }),
	"Does something else": () => ({ calls: [{ name: "ask_person", arguments: { question: "Shall I check the reviews now?" } }] }),
	"Cannot be asked": () => ({ fails: "This request is not allowed." }),
	"Is told more": async () => { await toldGo.opened; return { calls: [progress([PICK, "done"], [REVIEWS, "done"], [WRITE, "done"])] }; },
	"Is stopped": async () => { await stopGo.opened; return { words: "never read" }; },
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Tents", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await keptPort(), base = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const job = async (name: string) => ((await (await authedFetch(`${base}/api/room-jobs`)).json()) as { jobs: RoomJobView[] }).jobs.find((each) => each.name === name);
const post = async (where: string, body: unknown) => {
	const response = await authedFetch(`${base}/api/persistent-agents/${roomId}/jobs${where}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	return { status: response.status, body: await response.json() as { job?: RoomJobView } };
};
const begin = async (name: string) => {
	const { status, body } = await post("", { name, instructions: "Compare three tents." });
	assert.equal(status, 201);
	return body.job!.id;
};
const ends = async (name: string, state: RoomJobView["state"] = "done") => {
	await waitUntil(async () => (await job(name))?.state === state, `“${name}” is ${state}`, 60_000);
	return (await job(name))!;
};
const stepsOf = (view: RoomJobView) => view.steps.map((step) => step.state);
const asked = (name: string) => model.of(name).filter((messages) => messages.includes(STEPS_QUESTION));

try {
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);

	await begin("Ticked in time");
	assert.deepEqual(stepsOf(await ends("Ticked in time")), ["done", "done", "done"]);
	assert.equal(asked("Ticked in time").length, 0);
	row("with only the last step open the report ends it, and nothing is asked");

	await begin("Did them all");
	let now = await ends("Did them all");
	assert.deepEqual([stepsOf(now), now.result], [["done", "done", "done"], REPORT]);
	assert.equal(asked("Did them all").length, 1, "one question, and no more after its answer");
	assert.match(asked("Did them all")[0]!, new RegExp(`- ${REVIEWS}\\\\n- ${WRITE}`), "it names the open steps and no other");
	row("a job that left steps open is asked once, and its report stays the result");

	await begin("Left one out");
	assert.deepEqual(stepsOf(await ends("Left one out")), ["done", "left_out", "done"]);
	await begin("Answers for one");
	assert.deepEqual(stepsOf(await ends("Answers for one")), ["done", "unsaid", "done"]);
	row("a step it left out gets no tick, nor one it says nothing about");

	for (const name of ["Answers in words", "Does something else", "Cannot be asked"]) {
		await begin(name);
		now = await ends(name);
		assert.deepEqual([stepsOf(now), now.result, now.question], [["done", "unsaid", "unsaid"], REPORT, undefined], name);
	}
	assert.match(model.of("Does something else").at(-1)!, /Only job_progress may be used now/);
	row("words, another tool and a refusal tick nothing, ask nothing and leave the report");

	const told = await begin("Is told more");
	await waitUntil(() => asked("Is told more").length === 1, "it is asked");
	assert.equal((await post(`/${told}`, { do: "tell", words: "Add the weights" })).status, 200);
	toldGo.open();
	now = await ends("Is told more");
	assert.equal(now.result, "The second tent fits best, at 3 kg.");
	row("what the person adds meanwhile is what it does next");

	const stopped = await begin("Is stopped");
	await waitUntil(() => asked("Is stopped").length === 1, "it is asked");
	assert.equal((await post(`/${stopped}`, { do: "stop" })).status, 200);
	now = await ends("Is stopped", "stopped");
	await waitUntil(async () => (await job("Is stopped"))?.result === REPORT, "the report it had written is there");
	stopGo.open();
	row("stopped meanwhile, it still gives the report it had written");
} catch (error) {
	console.error(output.join("").slice(-3000));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.server.close();
	model.server.closeAllConnections();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
console.log("job steps smoke passed");
process.exit(0);
