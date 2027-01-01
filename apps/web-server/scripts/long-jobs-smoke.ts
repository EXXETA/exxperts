// Long jobs on the server: two work at once, one asks and rests, and an exxperts killed in the middle loses neither: the
// one that worked goes on and is told so, the one that asked still asks, and the answer reaches it. Then what goes
// wrong: a model that can't answer leaves a job that can be tried again, a Stop ends one for good, a "Not now" on one
// step's card leaves out the step and not the job, and a forgotten chat's jobs go with it.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { askMeFirst } from "./ask-me-first.js";
import { gate, longJobsModel, progress } from "./long-jobs-model.js";
import { authedFetch, keptPort, killSmokeServer, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import type { RoomJobView } from "../src/room-jobs/job-view.js";

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-long-jobs-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const site = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<p>Closed page</p>"));
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const page = `http://127.0.0.1:${(site.address() as AddressInfo).port}/secret`;

const [flightsGo, longGo] = [gate(), gate()];
const RESTARTED = "exxperts was closed while you worked";
const model = longJobsModel({
	"Compare flights": async ({ told, results }) => {
		if (told.startsWith(RESTARTED)) return { words: "Flight LX 14 is the cheapest at 310 francs." };
		if (results.length === 0) return { calls: [progress(["Read three offers", "now"], ["Compare them", "next"])] };
		// Killed while it is here.
		await flightsGo.opened;
		return { words: "never read" };
	},
	"Plan the offsite": ({ told, results }) => {
		if (told.includes("The person answers")) {
			const [added, answer] = told.split("The person answers your question:");
			return { words: `${answer!.trim() === "In March" ? "The offsite is planned for March" : "Wrong answer"}${/^Added while you waited.*\n\nAdd parking\s*$/s.test(added!) ? ", with parking." : ", and nothing added."}` };
		}
		return results.length === 0
			? { calls: [progress(["Pick a month", "now"], ["Book rooms", "next"])] }
			: { calls: [{ name: "ask_person", arguments: { question: "Which month suits the team?", options: ["In March", "In April"], why: "The rooms are booked for it." } }] };
	},
	"Choose a hotel": ({ told }) => (told.startsWith("The person answers") ? { words: `Booked: ${told.split("\n\n")[1]}` } : { calls: [{ name: "ask_person", arguments: { question: "Which hotel?" } }] }),
	"Write the report": ({ asked }) => (asked === 1 ? { fails: "This request is not allowed." } : { words: "The report is written." }),
	"Count the stars": async () => { await longGo.opened; return { words: "never read" }; },
	"Read a page": ({ results }) => (results.length === 0 ? { calls: [{ name: "fetch_url", arguments: { url: page } }] } : { words: `Went on without it: ${/closed page/i.test(results.join()) ? "read" : "not read"}.` }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Planning", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

// A trip in its notes, in the next April there is.
const notes = fs.readdirSync(agentsRoot, { recursive: true }).map((file) => path.join(agentsRoot, String(file))).find((file) => file.endsWith(".md") && fs.readFileSync(file, "utf8").includes("\n## Deep Memory\n"))!;
fs.writeFileSync(notes, fs.readFileSync(notes, "utf8").replace("\n## Deep Memory\n", "\n## Deep Memory\n\nTrip to Porto from 9 to 11 April.\n"));
const thisYear = new Date().getFullYear(), porto = new Date(thisYear, 3, 9, 23, 59) < new Date() ? thisYear + 1 : thisYear;

const port = await keptPort();
const base = `http://127.0.0.1:${port}`;
const output: string[] = [];
const start = async () => {
	const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1" }) });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	askMeFirst(base);
	return server;
};
const jobs = async (): Promise<RoomJobView[]> => ((await (await authedFetch(`${base}/api/room-jobs`)).json()) as { jobs: RoomJobView[] }).jobs;
const job = async (name: string) => (await jobs()).find((each) => each.name === name);
const post = async (where: string, body: unknown) => {
	const response = await authedFetch(`${base}/api/persistent-agents/${roomId}/jobs${where}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	return { status: response.status, body: await response.json() as { job?: RoomJobView; error?: string } };
};
const begin = async (name: string) => {
	const { status, body } = await post("", { name, instructions: `Please do this: ${name}.` });
	assert.equal(status, 201, JSON.stringify(body));
	return body.job!.id;
};
const stands = (name: string, state: RoomJobView["state"]) => waitUntil(async () => (await job(name))?.state === state, `“${name}” is ${state}`, 30_000);

let server = await start();
try {
	// ── Two at once, one asks, and a kill in the middle ──
	const flights = await begin("Compare flights");
	const offsite = await begin("Plan the offsite");
	await stands("Plan the offsite", "needs_you");
	await waitUntil(() => model.of("Compare flights").length === 2, "the first works on");
	assert.equal((await job("Compare flights"))?.state, "working");
	assert.deepEqual((await job("Compare flights"))?.steps, [{ text: "Read three offers", state: "now" }, { text: "Compare them", state: "next" }]);
	const question = (await job("Plan the offsite"))!.question!;
	assert.deepEqual([question.text, question.options, question.why], ["Which month suits the team?", ["In March", "In April"], "The rooms are booked for it."]);
	assert.equal(((await (await authedFetch(`${base}/api/persistent-agents`)).json()) as Array<{ id: string; waitsForYou?: boolean }>).find((room) => room.id === roomId)?.waitsForYou, true);
	const days = [9, 10, 11].map((day) => `${new Date(porto, 3, day).toLocaleDateString("en-GB", { weekday: "short" })} ${day}`).join(", ");
	assert.ok(model.of("Compare flights")[0]!.includes(`9 April ${porto} to 11 April ${porto}: ${days}`), "it is told what the days in the room's notes fall on");
	row("two jobs run at once; one asks its question on its card and rests, the other works on");

	await killSmokeServer(server);
	server = await start();
	await stands("Compare flights", "done");
	assert.equal((await job("Compare flights"))?.result, "Flight LX 14 is the cheapest at 310 francs.");
	assert.match(model.of("Compare flights").at(-1)!, /Read three offers/, "it goes on from what it had done");
	assert.equal((await job("Plan the offsite"))?.question?.text, "Which month suits the team?");
	row("killed in the middle, the working one goes on from where it was and the question still stands");

	const noted = await post(`/${offsite}`, { do: "tell", words: "Add parking" });
	assert.equal(noted.status, 200);
	assert.deepEqual([noted.body.job?.state, noted.body.job?.question?.text, noted.body.job?.said?.map((said) => [said.words, said.question])], ["needs_you", "Which month suits the team?", [["Add parking", undefined]]]);
	await new Promise((resolve) => setTimeout(resolve, 600));
	assert.equal((await job("Plan the offsite"))?.state, "needs_you", "a change is no answer: the question stays open");
	assert.equal((await post(`/${offsite}`, { do: "answer", words: "  " })).status, 400);
	assert.equal((await post(`/${offsite}`, { do: "answer", words: "In March" })).status, 200);
	await stands("Plan the offsite", "done");
	assert.equal((await job("Plan the offsite"))?.result, "The offsite is planned for March, with parking.");
	assert.equal((await post(`/${offsite}`, { do: "answer", words: "In April" })).status, 409, "an answer is taken once");
	row("a change told while it asks leaves the question open, and reaches the job with the answer, once");

	assert.equal((await post(`/${flights}`, { do: "seen" })).body.job?.seen, true);

	// ── What goes wrong ──
	await begin("Write the report");
	await stands("Write the report", "failed");
	const failed = (await job("Write the report"))!;
	assert.equal(failed.problem, "Room Model could not answer this message. Try again; if it repeats, choose another model. What is done so far is kept.");
	assert.equal((await post(`/${failed.id}`, { do: "again" })).status, 200);
	await stands("Write the report", "done");
	row("a model that can't answer leaves a plain line, and Try again goes on");

	const stars = await begin("Count the stars");
	await waitUntil(() => model.of("Count the stars").length === 1, "the job works");
	assert.equal((await post(`/${stars}`, { do: "stop" })).body.job?.state, "stopped");
	longGo.open();
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	assert.equal((await job("Count the stars"))?.state, "stopped");
	assert.equal((await job("Count the stars"))?.result, undefined);
	assert.equal(model.of("Count the stars").length, 1);
	row("Stop ends a job for good");

	const reads = await begin("Read a page");
	await waitUntil(async () => ((await job("Read a page"))?.card?.kind ?? "pages") !== "pages", "the page asks first", 30_000);
	const card = (await job("Read a page"))!;
	assert.equal(card.state, "needs_you");
	assert.match(JSON.stringify(card.card), /127\.0\.0\.1/);
	await new Promise((resolve) => setTimeout(resolve, 900));
	assert.equal((await post(`/${reads}`, { do: "card", card: card.card!.id, answer: { notNow: true } })).status, 200);
	await stands("Read a page", "done");
	assert.equal((await job("Read a page"))?.result, "Went on without it: not read.");
	row("a no on one step leaves out the step, and the job goes on");

	assert.equal((await authedFetch(`${base}/api/persistent-agents/${roomId}/jobs/${stars}`, { method: "DELETE" })).status, 200);
	assert.equal(await job("Count the stars"), undefined);
	assert.equal(fs.existsSync(path.join(agentsRoot, roomId, "jobs", stars)), false);
	assert.equal((await post(`/${stars}`, { do: "stop" })).status, 404);
	const rows = fs.readFileSync(path.join(appDir, "usage.jsonl"), "utf-8").trim().split("\n").map((line) => JSON.parse(line) as { kind?: string });
	assert.ok(rows.filter((each) => each.kind === "task").length >= 7, "each call of a job is on the Usage page");
	row("a deleted job leaves nothing behind, and what jobs cost is counted");

	// ── Its AI taken away while it asks ──
	await begin("Choose a hotel");
	await stands("Choose a hotel", "needs_you");
	const models = path.join(agentDir, "models.json"), connected = fs.readFileSync(models);
	fs.writeFileSync(models, JSON.stringify({ providers: {} }));
	const hotel = (await job("Choose a hotel"))!.id;
	assert.equal((await post(`/${hotel}`, { do: "answer", words: "The small one" })).status, 200);
	await stands("Choose a hotel", "failed");
	assert.equal((await job("Choose a hotel"))?.problem, "Room Model isn't connected now. Connect it again in Settings, AI models, then try again. Your answer is kept.");
	fs.writeFileSync(models, connected);
	assert.equal((await post(`/${hotel}`, { do: "again" })).status, 200);
	await stands("Choose a hotel", "done");
	assert.equal((await job("Choose a hotel"))?.result, "Booked: The small one");
	row("an answer given while the AI is gone is kept, the job says what to do, and Try again goes on with it");
} catch (error) {
	console.error(JSON.stringify(await jobs().catch(() => []), null, 1).slice(0, 2_500));
	console.error(output.join("").split("\n").filter((line) => /\[jobs\]|"level":[456]/.test(line)).slice(-20).join("\n"));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.server.close();
	site.close();
}
console.log("long jobs smoke passed");
process.exit(0);
