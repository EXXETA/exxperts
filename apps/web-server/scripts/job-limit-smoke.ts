// The plan of a research job on the server, and the limit it is started with. A real server, a scripted model whose every
// answer is as long and as dear as it may be.
//
// - nothing of the job runs before the person starts it: not after a restart, not told more, not carried on; an old card, a
//   made-up limit and a no start nothing, and a plan written anew takes the old one's place;
// - Start is the yes to its public pages too; the chat's AI may start it at the person's word, written after the
//   plan, which opens nothing;
// - a job started any other way has no plan and doesn't wait;
// - a sum is never passed, a restart in the middle included, and what was found is written down with what was kept back for
//   it; where no report comes, the job's own notes are handed over; "Go on" gives as much again;
// - the turn a job gets for a file it only claims stays inside the sum too, and at the limit there is none;
// - a conversation that gets too long midway is shortened where the summary can be paid beside the report, and its cost
//   counts; where it can't, no summary is asked for and the report is written from less;
// - time is held in the same way, and doesn't run while the job waits for the person;
// - a disk that is full while a job works ends neither the app nor the job, and its report and cost are kept once there is room.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import WebSocket from "ws";

import type { JobLimit, JobPlanView } from "../src/room-jobs/job-plan-words.js";
import type { RoomJobView } from "../src/room-jobs/job-view.js";
import { type Answered, type AskedTurn, gate, longJobsModel, progress } from "./long-jobs-model.js";
import { authedFetch, keptPort, killSmokeServer, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-job-limit-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

/** Each call reads more than the one before, and writes all it may. */
const dear = (asked: number, mayWrite: number) => ({ tokens: { prompt: 20_000 + 3_000 * asked, completion: Math.min(mayWrite, 4_096) } });
const WRITE = "You are at the limit";
/** In a call: the id of the job the call before it made. */
const JUST_MADE = "the job just made";
let chat: Array<{ name: string; arguments: Record<string, unknown> }> = [];
const held = gate(), asksAgain = gate(), wrote = gate();
const TOO_LONG = "This model's maximum context length is 200000 tokens. Please reduce the length of the messages.";
const LONG = "The harbour keeps a list of every boat that came in. ".repeat(1_800);
/** Two long steps, then a conversation the AI can't read; once it is shorter, the report. */
const tooLong = ({ told, asked, messages }: AskedTurn): Answered => (told.startsWith(WRITE) ? messages.length > 60_000 ? { fails: TOO_LONG } : { words: "What was found: a harbour.", tokens: { prompt: 15_000, completion: 500 } }
	: asked === 3 ? { fails: TOO_LONG } : asked > 3 ? { words: "All of it: two harbours.", tokens: { prompt: 30_000, completion: 500 } }
	: { calls: [progress([`Look at harbour ${asked}`, "now"]), { name: "memory_recall", arguments: { query: `harbour ${asked}. ${LONG}` } }], tokens: { prompt: 10_000 * asked, completion: 1_000 } });
let summaries = 0;
const model = longJobsModel({
	chat: ({ results }) => (results.length < chat.length ? { calls: [JSON.parse(JSON.stringify(chat[results.length]).replace(JUST_MADE, /job_[a-z0-9]{20}/.exec(results.at(-1) ?? "")?.[0] ?? ""))] } : { words: `Chat: ${results.join(" | ")}` }),
	"Never done": ({ told, asked, mayWrite }) => (told.startsWith(WRITE) ? { words: "What was found: eleven tents.", ...dear(asked, mayWrite) } : told.includes("gives you as much again") && asked > 20 ? { words: "All of it: twenty tents." } : { calls: [progress([`Look at tent ${asked}`, "now"])], words: `Tent ${asked} weighs 2 kg.`, ...dear(asked, mayWrite) }),
	"Writes no report": ({ asked, mayWrite }) => ({ calls: [progress([`Look at boat ${asked}`, "now"])], words: `Boat ${asked} is blue.`, ...dear(asked, mayWrite) }),
	"Killed": async ({ told, asked, mayWrite }) => { if (told.startsWith(WRITE)) return { words: "What was found: a bridge.", ...dear(asked, mayWrite) }; if (asked === 2) await held.opened; return { calls: [progress([`Look at bridge ${asked}`, "now"])], ...dear(asked, mayWrite) }; },
	"By the clock": async ({ told, results }) => { if (told.startsWith(WRITE)) return { words: "What was found: a clock." }; if (results.length > 0) await asksAgain.opened; return { calls: [progress(["Look at clocks", "now"])] }; },
	"Claims a file": ({ told, asked, mayWrite }) => (told.includes("no step of this job saved one") ? { calls: [progress([`Try way ${asked}`, "now"])], ...dear(asked, mayWrite) } : { words: "Eleven tents. The CSV file has been created.", ...dear(asked, mayWrite) }),
	"Claims at the end": ({ told, asked, mayWrite }) => (told.startsWith(WRITE) ? { words: "Twelve tents. The CSV file has been created.", ...dear(asked, mayWrite) } : { calls: [progress([`Look at tent ${asked}`, "now"])], ...dear(asked, mayWrite) }),
	"Harbours far": tooLong,
	"Harbours near": tooLong,
	other: () => { summaries += 1; return { words: "The job Harbours far. So far: two harbours were looked at.", tokens: { prompt: 50_000, completion: 1_000 } }; },
	"Own yes": () => ({ words: "Two lamps." }),
	"Quick": () => ({ words: "Found at once." }),
	"Disk full": async ({ asked, mayWrite }) => { if (asked === 1) return { calls: [progress(["Look at lamps", "done"])], ...dear(asked, mayWrite) }; await wrote.opened; return { words: "The whole report: two lamps.", ...dear(asked, mayWrite) }; },
	"Its pages": ({ results }) => (results.length === 0 ? { calls: [{ name: "fetch_url", arguments: { url: "https://one.invalid/" } }] } : { words: `Read: ${results.join(" ")}` }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir, { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 });
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Trips", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await keptPort(), base = `http://127.0.0.1:${port}`, room = `/api/persistent-agents/${roomId}`;
const output: string[] = [];
let frames: any[] = [], socket: any;
/** While this file is there, the disk is full for a server started with `disk` (full-disk-preload.mjs). */
const full = path.join(path.dirname(tempHome), "full"), fullDisk = pathToFileURL(path.join(import.meta.dirname, "full-disk-preload.mjs")).href;
const start = async (disk = false) => {
	const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { ...(disk ? { FULL_DISK_FILE: full, FULL_DISK_ROOT: tempHome } : {}), PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) }, disk ? { imports: [fullDisk] } : {});
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	await send("/threads/local_limit_1", { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }, "PUT");
	frames = [];
	socket = new WebSocket(`ws://127.0.0.1:${port}/ws?persistentAgentId=${roomId}&conversationId=local_limit_1&modelProvider=openai-compatible&model=room-model`, { headers: { ...SMOKE_AUTH_HEADERS } });
	socket.on("message", (data: unknown) => frames.push(JSON.parse(String(data))));
	await waitUntil(() => frames.some((frame) => JSON.stringify(frame).includes('"ready"')) || frames.length > 2, "the chat is open", 30_000);
	return server;
};
const send = async (where: string, body: unknown, method = "POST") => {
	const response = await authedFetch(`${base}${room}${where}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	return { status: response.status, body: await response.json() as { job?: RoomJobView } };
};
const jobs = async () => ((await (await authedFetch(`${base}/api/room-jobs`)).json()) as { jobs: RoomJobView[] }).jobs;
const job = async (name: string) => (await jobs()).find((each) => each.name === name)!;
const stands = (name: string, state: RoomJobView["state"]) => waitUntil(async () => (await job(name))?.state === state, `“${name}” is ${state}`, 40_000);
/** Says it in the chat, whose AI then makes these calls; what it heard of them. */
const say = async (words: string, ...calls: typeof chat): Promise<string> => {
	const before = model.of("chat").length, from = frames.length;
	chat = calls;
	socket.send(JSON.stringify({ type: "prompt", text: words }));
	await waitUntil(() => model.of("chat").length >= before + calls.length + 1 && frames.slice(from).some((frame) => JSON.stringify(frame).includes("Chat: ")), `the chat answers “${words}”`, 30_000);
	return model.of("chat").at(-1)!;
};
const QUESTIONS = ["Which are light?", "Which are cheap?"];
const plans = async (name: string, more: Record<string, unknown> = {}) => {
	const heard = await say(`Look into it: ${name}`, { name: "start_job", arguments: { name, instructions: `Look into ${name}.`, web: true, plan: { questions: QUESTIONS, places: "Shops" }, ...more } });
	return { heard, plan: (await job(name)).card?.plan as JobPlanView | undefined };
};
const press = async (name: string, change: Partial<JobPlanView> & { card?: string } = {}) => {
	const now = await job(name), { questions, places, limit } = now.card!.plan as JobPlanView;
	return (await send(`/jobs/${now.id}`, { do: "card", card: change.card ?? now.card!.id, answer: { value: { questions: change.questions ?? questions, places: change.places ?? places, limit: change.limit ?? limit } } })).status;
};
const record = (id: string) => path.join(agentsRoot, roomId, "jobs", id, "job.json");
const spent = async (name: string): Promise<number> => JSON.parse(fs.readFileSync(record((await job(name)).id), "utf8")).cost;
/** What the usage log has for jobs, or for these kinds of calls. */
const logged = (...kinds: string[]) => fs.readFileSync(path.join(appDir, "usage.jsonl"), "utf-8").trim().split("\n").map((line) => JSON.parse(line) as { kind?: string; cost: number }).filter((each) => (kinds.length > 0 ? kinds : ["task"]).includes(String(each.kind))).reduce((sum, each) => sum + each.cost, 0);

let server = await start();
try {
	// ── Before it starts ──
	const { heard, plan } = await plans("Quick");
	assert.match(heard, /Not started yet/);
	assert.deepEqual([plan?.questions, plan?.places], [QUESTIONS, "Shops"]);
	assert.ok(plan && "dollars" in plan.limit, "paid by use, its limit is a sum");
	assert.match(plan.pages ?? "", /^Start also lets it open public pages until it is done\. It still asks before words from your files/);
	const quick = await job("Quick");
	assert.equal((await send(`/jobs/${quick.id}`, { do: "tell", words: "Hurry" })).status, 409);
	assert.equal((await send(`/jobs/${quick.id}`, { do: "again" })).status, 409);
	assert.equal(await press("Quick", { card: "plan_1" }), 409, "an older card");
	assert.equal(await press("Quick", { limit: { dollars: 9_999 } as JobLimit }), 400, "a limit nobody can choose");
	assert.equal(await press("Quick", { questions: [" "] }), 400, "nothing to find out");
	await killSmokeServer(server);
	server = await start();
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	assert.equal((await job("Quick")).state, "needs_you");
	assert.equal(model.of("Quick").length, 0);
	row("nothing of it runs before Start: not told more, not by an old card or a made-up limit, not after a restart");

	await say("Rather cheap ones", { name: "start_job", arguments: { name: "Quick", instructions: "Look for cheap ones.", web: true, plan: { questions: ["Which are cheapest?"], places: "Shops" }, replaces: quick.id } });
	assert.deepEqual((await jobs()).filter((each) => each.name === "Quick").map((each) => (each.card?.plan as JobPlanView).questions), [["Which are cheapest?"]]);
	await say("Cheap and light ones", { name: "start_job", arguments: { name: "quick ", instructions: "Look for cheap and light ones.", web: true, plan: { questions: ["Which are cheap and light?"], places: "Shops" } } });
	assert.deepEqual((await jobs()).filter((each) => each.name.trim().toLowerCase() === "quick").map((each) => (each.card?.plan as JobPlanView).questions), [["Which are cheap and light?"]], "of the same name, and the AI didn't say which plan it replaces");
	await say("Rather only cheap ones", { name: "start_job", arguments: { name: "Quick", instructions: "Look for cheap ones.", plan: { questions: ["Which are cheapest?"], places: ["Shops", "tests"] } } });
	const loose = await job("Quick");
	assert.deepEqual([loose.state, (loose.card?.plan as JobPlanView | undefined)?.places], ["needs_you", "Shops, tests"], "its plan waits, though the AI didn't say that it is for the web and wrote the places as a list");
	assert.equal((await send(`/jobs/${(await job("Quick")).id}`, { do: "card", card: (await job("Quick")).card!.id, answer: { notNow: true } })).status, 200);
	const aside = await job("Quick");
	assert.deepEqual([aside.state, aside.unstarted], ["stopped", true]);
	assert.equal((await send(`/jobs/${aside.id}`, { do: "again" })).status, 200);
	assert.equal((await job("Quick")).state, "needs_you", "shown again, and still not started");
	assert.match(await say("Leave the prices out", { name: "check_jobs", arguments: { job: aside.id, action: "start", message: "Leave the prices out." } }), /Nothing was started.*replaces/);
	assert.deepEqual([(await job("Quick")).state, model.of("Quick").length], ["needs_you", 0], "a change starts nothing, and the plan still waits");
	await say("Yes, start", { name: "check_jobs", arguments: { job: aside.id, action: "start" } });
	await stands("Quick", "done");
	assert.equal((await job("Quick")).result, "Found at once.");
	assert.match(model.of("Quick")[0]!, /Which are cheapest\?/);
	row("a plan written anew takes the old one's place, a no puts it aside until it is asked for again, a change starts nothing, and a word in the chat starts it");

	// An AI that starts its own plan in the answer that wrote it, and one that takes its place.
	const own = (...questions: string[]) => [{ name: "start_job", arguments: { name: "Own yes", instructions: "Look into it.", web: true, plan: { questions, places: "Shops" } } }, { name: "check_jobs", arguments: { job: JUST_MADE, action: "start" } }];
	for (const questions of [QUESTIONS, ["Which are cheapest?"]]) assert.match(await say("Compare lamps for me", ...own(...questions)), /written nothing since this plan was made/);
	assert.deepEqual([(await job("Own yes")).state, ((await job("Own yes")).card?.plan as JobPlanView | undefined)?.questions, model.of("Own yes").length], ["needs_you", ["Which are cheapest?"], 0]);
	await say("Compare lamps for me", { name: "check_jobs", arguments: { job: (await job("Own yes")).id, action: "start" } });
	await stands("Own yes", "done");
	row("the chat's AI starts a plan only after the person wrote once more, be it the same words, never in the answer that wrote it");

	// ── The pages ──
	await plans("Its pages");
	assert.equal(await press("Its pages"), 200);
	await stands("Its pages", "done");
	assert.doesNotMatch((await job("Its pages")).result!, /declined|not opened/i);
	await plans("Its pages");
	const second = (await jobs()).find((each) => each.name === "Its pages" && each.state === "needs_you")!;
	await say("Start it", { name: "check_jobs", arguments: { job: second.id, action: "start" } });
	await waitUntil(async () => (await jobs()).find((each) => each.id === second.id)?.card?.kind === "pages", "started by a word in the chat it asks for its pages", 30_000);
	await send(`/jobs/${second.id}`, { do: "stop" });
	row("Start is the yes to its public pages; a word in the chat is not");

	const begun = model.of("Quick").length;
	assert.equal((await send("/jobs", { name: "Quick", instructions: "Look for cheap ones." })).status, 201);
	await waitUntil(() => model.of("Quick").length > begun, "a job begun elsewhere starts at once", 30_000);
	await say("At once, please", { name: "start_job", arguments: { name: "Quick", instructions: "Now.", web: true, start_now: true } });
	await waitUntil(() => model.of("Quick").length > begun + 1, "so does one asked for without a plan", 30_000);
	row("a job begun elsewhere, or asked for without a plan, doesn't wait");

	// ── The sum ──
	// What the jobs before this cost is in Usage first: it is written a moment after each has ended.
	await waitUntil(async () => (await jobs()).every((each) => each.state !== "working"), "the jobs before have ended", 30_000);
	for (let was = -1; was !== logged();) { was = logged(); await new Promise((go) => setTimeout(go, 500)); }
	const before = logged();
	await plans("Never done");
	assert.equal(await press("Never done", { limit: { dollars: 2 } }), 200);
	await stands("Never done", "done");
	const first = await job("Never done"), cost = await spent("Never done");
	assert.equal(first.result, "What was found: eleven tents.");
	assert.deepEqual(first.limitReached, { dollars: 2 });
	assert.ok(cost > 1 && cost <= 2, `it cost ${cost}`);
	assert.ok(Math.abs(logged() - before - cost) < 0.000_001, "and that is what Usage has");
	row(`research that never ends stops before its $2 (at $${cost.toFixed(2)}, all its answers as long as they may be), and what was found is written down`);
	assert.equal((await send(`/jobs/${first.id}`, { do: "more" })).status, 200);
	await waitUntil(async () => (await job("Never done")).state === "done" && await spent("Never done") > cost, "it goes on and ends again", 40_000);
	const whole = await spent("Never done");
	assert.ok(whole - cost > 1 && whole - cost <= 2, `as much again: ${whole - cost}`);
	row("Go on gives as much again, and no more");

	await plans("Writes no report");
	assert.equal(await press("Writes no report", { limit: { dollars: 2 } }), 200);
	await stands("Writes no report", "done");
	const without = await job("Writes no report");
	assert.match(without.result!, /^The AI wrote no report before the limit\. This is what the job had\.[\s\S]*Boat 1 is blue\.[\s\S]*Boat 2 is blue\./);
	assert.ok(await spent("Writes no report") <= 2);
	row("an AI that writes no report leaves its notes, inside the limit too");

	await plans("Killed");
	assert.equal(await press("Killed", { limit: { dollars: 2 } }), 200);
	await waitUntil(() => model.of("Killed").length === 2, "it works", 30_000);
	const sofar = await spent("Killed");
	assert.ok(sofar > 0.3, `counted as it goes: ${sofar}`);
	await killSmokeServer(server);
	held.open();
	server = await start();
	await stands("Killed", "done");
	assert.equal((await job("Killed")).result, "What was found: a bridge.");
	assert.ok(await spent("Killed") > sofar && await spent("Killed") <= 2, String(await spent("Killed")));
	row("killed in the middle, it goes on counting from what it had cost");

	// ── A turn more, and a summary midway ──
	const CSV = { instructions: "Compare the tents and save a CSV file of them." };
	await plans("Claims a file", CSV);
	assert.equal(await press("Claims a file", { limit: { dollars: 2 } }), 200);
	await stands("Claims a file", "done");
	const claimed = await job("Claims a file");
	assert.ok(model.of("Claims a file").length > 1, "it was told of the missing file, and tried");
	assert.deepEqual([claimed.result, claimed.noFile, claimed.limitReached], ["Eleven tents. The CSV file has been created.", true, undefined]);
	assert.ok(await spent("Claims a file") > 0.5 && await spent("Claims a file") <= 2, String(await spent("Claims a file")));
	row("told that its file isn't there, a job tries only as far as its limit goes: the report stays, and the card says there is no file");

	await plans("Claims at the end", CSV);
	assert.equal(await press("Claims at the end", { limit: { dollars: 2 } }), 200);
	await stands("Claims at the end", "done");
	const atEnd = await job("Claims at the end");
	assert.deepEqual([atEnd.result, atEnd.noFile, atEnd.limitReached], ["Twelve tents. The CSV file has been created.", true, { dollars: 2 }]);
	assert.ok(model.of("Claims at the end").at(-1)!.includes(WRITE) && !model.of("Claims at the end").at(-1)!.includes("no step of this job saved one"), "nothing is asked after the report");
	assert.ok(await spent("Claims at the end") <= 2);
	row("a report written at the limit gets no turn more, and its card says so too");

	const all = logged("task", "upkeep");
	await plans("Harbours far");
	assert.equal(await press("Harbours far", { limit: { dollars: 5 } }), 200);
	await stands("Harbours far", "done");
	assert.deepEqual([(await job("Harbours far")).result, (await job("Harbours far")).limitReached, summaries], ["All of it: two harbours.", undefined, 1]);
	assert.ok(await spent("Harbours far") > 1, String(await spent("Harbours far")));
	await waitUntil(async () => Math.abs(logged("task", "upkeep") - all - await spent("Harbours far")) < 0.000_001, "its summary counts as what it cost");
	row("a conversation that gets too long is shortened, and the summary counts toward the limit");

	await plans("Harbours near");
	assert.equal(await press("Harbours near", { limit: { dollars: 2 } }), 200);
	await stands("Harbours near", "done");
	const near = await job("Harbours near");
	assert.deepEqual([near.result, near.limitReached, summaries], ["What was found: a harbour.", { dollars: 2 }, 1]);
	assert.ok(await spent("Harbours near") <= 2);
	row("where a summary can't be paid beside the report, none is asked for, and the report is written from less");

	// ── A full disk ──
	await killSmokeServer(server);
	server = await start(true);
	await plans("Disk full");
	assert.equal(await press("Disk full", { limit: { dollars: 5 } }), 200);
	await waitUntil(() => model.of("Disk full").length === 2, "it works", 30_000);
	const beforeFull = await spent("Disk full");
	fs.writeFileSync(full, "");
	// Its time is written down after every fifteen seconds of work.
	await new Promise((resolve) => setTimeout(resolve, 17_000));
	assert.equal(server.exitCode, null, "the app goes on");
	wrote.open();
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	fs.rmSync(full);
	await waitUntil(async () => ["done", "failed"].includes((await job("Disk full")).state), "its end is written once there is room", 40_000);
	assert.equal((await job("Disk full")).result, "The whole report: two lamps.");
	assert.equal(model.of("Disk full").length, 2, "nothing is asked for twice");
	assert.ok(await spent("Disk full") > beforeFull + 0.1, `its last answer counts too: ${beforeFull}, ${await spent("Disk full")}`);
	row("a disk that is full while a job works ends neither the app nor the job: its report and what it cost are kept once there is room");

	// ── Time ──
	await killSmokeServer(server);
	model.writeSettings(agentDir, appDir);
	server = await start();
	const { plan: timed } = await plans("By the clock");
	assert.deepEqual(timed?.limit, { minutes: 20 }, "with no price there is no sum to speak of");
	assert.equal(await press("By the clock", { limit: { minutes: 10 } }), 200);
	await waitUntil(() => model.of("By the clock").length === 2, "it works", 30_000);
	await killSmokeServer(server);
	const file = record(jobsOnDisk("By the clock"));
	// As it would stand after eight and a half minutes of work, without waiting for them.
	fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), worked: 8.4 * 60_000 }));
	server = await start();
	await stands("By the clock", "done");
	const clock = await job("By the clock");
	assert.equal(clock.result, "What was found: a clock.", "the call under way is cut, and the report is written in the time kept for it");
	assert.deepEqual(clock.limitReached, { minutes: 10 });
	assert.ok(JSON.parse(fs.readFileSync(file, "utf8")).worked <= 600_000);
	row("time is held as a sum is: the step under way is cut and the report still written");
} catch (error) {
	console.error(JSON.stringify(await jobs().catch(() => []), null, 1).slice(0, 4_000));
	console.error(output.join("").split("\n").filter((line) => /\[jobs\]|"level":[56]/.test(line)).slice(-20).join("\n"));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
console.log("job limit smoke passed");
process.exit(0);

function jobsOnDisk(name: string): string {
	const folder = path.join(agentsRoot, roomId, "jobs");
	return fs.readdirSync(folder).find((id) => JSON.parse(fs.readFileSync(path.join(folder, id, "job.json"), "utf8")).name === name)!;
}
