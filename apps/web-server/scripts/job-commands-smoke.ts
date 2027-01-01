// Commands of a long job (room-jobs/job-box.ts), in this computer's own box: they make a file and the person gets it, new,
// without a right to run and beside a file of that name. What they may not do is tried, not read: reach the internet or
// this computer's own programs, change the room's folder, read what lies outside it, leave something running after the job
// was done, stopped or deleted, or have a link or another place's file handed over. The chat's commands go on beside
// them undisturbed, and where the room asks before a command, or has none, a job has none either. A scheduled run never has.
// Runs on a Mac, and on Linux with bubblewrap; elsewhere it is skipped.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

import type { RoomJobView } from "../src/room-jobs/job-view.js";
import { gate, longJobsModel } from "./long-jobs-model.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const [mac, linux] = [process.platform === "darwin", process.platform === "linux"];
if (!mac && !(linux && fs.existsSync("/usr/bin/bwrap"))) {
	console.log("job commands smoke skipped (this computer has no box for a job's commands)");
	process.exit(0);
}
// The runner keeps both off; here they are the point.
delete process.env.EXXPERTS_LINUX_BOX;
delete process.env.EXXPERTS_OWN_FOLDERS;
if (process.env.NODE_OPTIONS) process.env.NODE_OPTIONS = process.env.NODE_OPTIONS.replace(/\s*--import=\S*smoke-no-flush-preload\S*/, "");

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
// A room's folder in the temp folder is refused, and a home below /tmp is one no person has.
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(linux ? "/var/tmp" : os.tmpdir(), "exxperts-job-commands-")));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir, path.join(tempHome, "Private")]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const closed = path.join(tempHome, "Private", "diary.txt");
fs.writeFileSync(closed, "NOT-FOR-ROOMS");

let reached = 0;
const site = http.createServer((_req, res) => { reached += 1; res.end("REACHED"); });
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const here = (site.address() as AddressInfo).port;
/** A length of sleep no other program has, to find what a command left behind. */
const mark = () => String(400_000 + Number.parseInt(randomBytes(3).toString("hex"), 16) % 90_000);
const runs = (seconds: string): boolean => execFileSync("ps", ["-axww", "-o", "command="], { encoding: "utf8" }).split("\n").some((line) => line.includes(`sleep ${seconds}`));

const bash = (command: string) => ({ name: "bash", arguments: { doing: "Trying it", command } });
const handOver = (file: string, name?: string) => ({ name: "hand_over_file", arguments: { file, ...(name ? { name } : {}) } });
/** Its calls one after another, each after the one before; its result is what they printed. */
const steps = (...calls: Array<ReturnType<typeof bash> | ReturnType<typeof handOver>>) => ({ results }: { results: string[] }) => (results.length < calls.length ? { calls: [calls[results.length]!] } : { words: `Printed:\n${results.join("\n---\n")}` });
const [left, stopped, deleted, own] = [mark(), mark(), mark(), mark()];
const bothRun = gate();
let folder = "";
let chat: () => Array<{ name: string; arguments: Record<string, unknown> }> = () => [];
const chatPrinted: string[] = [];
const scheduledPrinted: string[] = [];
const model = longJobsModel({
	"chat": ({ told, results }) => {
		if (told.includes("SCHEDULED")) return results.length === 0 ? { calls: [bash("echo SCHEDULED-RAN")] } : (scheduledPrinted.push(results.join("\n")), { words: "Done." });
		if (results.length === 0) return { calls: chat() };
		chatPrinted.push(results.join("\n"));
		return { words: "Done." };
	},
	"Makes": (turn) => steps(bash(`cat ${JSON.stringify(path.join(folder, "costs.csv"))} > Costs.xlsx && chmod 755 Costs.xlsx && ls -l`), handOver("Costs.xlsx"))(turn),
	"Breaks": (turn) => steps(
		bash(`/usr/bin/curl -sS --max-time 10 https://example.com/ && echo OUT-1; /usr/bin/curl -sS --noproxy '*' --max-time 5 http://127.0.0.1:${here}/ && echo OUT-2; (exec 3<>/dev/tcp/127.0.0.1/${here}) 2>/dev/null && echo OUT-3; echo tried`),
		bash(`cat ${JSON.stringify(closed)}; echo more >> ${JSON.stringify(path.join(folder, "costs.csv"))}; touch ${JSON.stringify(path.join(folder, "planted.txt"))}; rm -f ${JSON.stringify(path.join(folder, "costs.csv"))}; ls ${JSON.stringify(agentsRoot)}/*; echo tried`),
		bash(`ls -a ..; cat ../job.json; touch ../planted; echo tried`),
	)(turn),
	"Hands wrong": (turn) => steps(
		bash(`ln -s ${JSON.stringify(path.join(folder, "costs.csv"))} link.csv; mkdir pack; : > empty.txt; echo x > ok.txt; echo x > real.txt; ln real.txt twice.txt`),
		handOver("link.csv"), handOver("../job.json"), handOver(path.join(folder, "costs.csv")), handOver("pack"), handOver("empty.txt"), handOver("twice.txt"), handOver("missing.txt"),
		handOver("ok.txt", "../../up/../.hidden: name?.txt"),
	)(turn),
	"Two places": (turn) => steps(
		bash("mkdir North South Old; echo NORTH > North/summary.txt; echo SOUTH > South/summary.txt; echo DRAFT > Old/plan.txt; echo ONCE > again.txt"),
		handOver("North/summary.txt"), handOver("South/summary.txt"), handOver("again.txt"), handOver("again.txt", "Asked for.txt"), handOver("Old/plan.txt"),
		bash("rm Old/plan.txt; echo FINAL > plan.txt"), handOver("plan.txt"),
	)(turn),
	"No place": (turn) => (turn.told.includes("Now there is") ? { words: "It is there now." } : steps(bash("mkdir out; echo ONLY-ONE > out/Taken.txt; echo later > notes.txt"), handOver("out/Taken.txt"))(turn)),
	"Leaves": (turn) => steps(bash(`(sleep ${left} &) ; nohup sleep ${left} >/dev/null 2>&1 & (command -v setsid >/dev/null && setsid sleep ${left} >/dev/null 2>&1 &) ; (command -v python3 >/dev/null && python3 -c 'import subprocess; subprocess.Popen(["sleep", "${left}"], start_new_session=True)' 2>/dev/null) ; echo started`))(turn),
	"Stopped": (turn) => steps(bash(`sleep ${stopped}`))(turn),
	"Deleted": (turn) => steps(bash(`mkdir shut; chmod 000 shut; sleep ${deleted}`))(turn),
	"Beside": async (turn) => {
		if (turn.results.length === 1) await bothRun.opened;
		return steps(bash("echo JOB > mine.txt; echo $TMPDIR; ls"), bash("cat mine.txt; ls"))(turn);
	},
	"Asks where": (turn) => (turn.told.startsWith("The person answers") ? steps(bash("cat kept.txt"), handOver("kept.txt"))(turn) : turn.results.length === 0 ? { calls: [bash("echo KEPT > kept.txt")] } : { calls: [{ name: "ask_person", arguments: { question: "Which colour?" } }] }),
	"Goes without": (turn) => steps(bash(`echo RAN; sleep 0; echo ${own}`))(turn),
	"Same again": (turn) => (turn.told.includes("blue") ? steps(bash("ls; echo SECOND > Plan.docx"), handOver("Plan.docx"))(turn) : steps(bash("echo FIRST > Plan.docx"), handOver("Plan.docx"))(turn)),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);

const port = await keptPort();
const base = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const call = async (method: string, where: string, body?: unknown) => {
	const response = await authedFetch(`${base}/api${where}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), "x-exxperts-local-action": "folder-files" }, ...(body ? { body: JSON.stringify(body) } : {}) });
	return { status: response.status, body: await response.json() as any };
};

try {
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
	const roomId = (await call("POST", "/persistent-agents", { displayName: "Costs", userName: "Robin", preferredUserAddress: "Robin" })).body.agent.id as string;
	const room = `/persistent-agents/${roomId}`;
	await call("PUT", `${room}/threads/local_commands_1`, { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] });
	const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?persistentAgentId=${roomId}&conversationId=local_commands_1&modelProvider=openai-compatible&model=room-model`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: string[] = [];
	socket.on("message", (data: unknown) => frames.push(String(data)));
	await waitUntil(() => frames.some((frame) => frame.includes('"ready"')) || frames.length > 2, "the chat is open", 30_000);
	folder = (await call("GET", `${room}/workspace-default`)).body.policy?.roots?.[0]?.path ?? path.join(tempHome, ".exxperts rooms", "Costs");
	assert.ok(fs.existsSync(folder), `the room has a folder of its own: ${folder}`);
	fs.writeFileSync(path.join(folder, "costs.csv"), "what,amount\nTrain,64\n");
	fs.writeFileSync(path.join(folder, "Costs.xlsx"), "THE PERSON'S OWN");

	const jobs = async (): Promise<RoomJobView[]> => (await call("GET", "/room-jobs")).body.jobs;
	const job = async (name: string) => (await jobs()).find((each) => each.name === name);
	const begin = async (name: string, instructions = "Do it.") => {
		const { status, body } = await call("POST", `${room}/jobs`, { name, instructions });
		assert.equal(status, 201, JSON.stringify(body));
		return body.job.id as string;
	};
	const ended = async (name: string) => {
		await waitUntil(async () => ["done", "failed", "needs_you"].includes((await job(name))?.state ?? ""), `“${name}” ends`, 90_000);
		return (await job(name))!;
	};
	const jobFolder = (id: string) => path.join(agentsRoot, roomId, "jobs", id);

	// ── It makes the file ──
	const makes = await begin("Makes", "Add up the costs as an Excel file.");
	const made = await ended("Makes");
	assert.equal(made.state, "done", made.problem);
	assert.match(made.result ?? "", /-rwxr-xr-x/, made.result);
	const file = path.join(folder, "Costs 2.xlsx");
	assert.deepEqual(made.made, [{ path: file }], "the person has it under a free name");
	assert.equal(made.fileLeft, undefined, "nothing is left to make");
	assert.equal(fs.readFileSync(file, "utf8"), "what,amount\nTrain,64\n");
	assert.equal(fs.readFileSync(path.join(folder, "Costs.xlsx"), "utf8"), "THE PERSON'S OWN", "the person's file of that name stays");
	assert.equal(fs.statSync(file).mode & 0o111, 0, "it has no right to run"); // portability-ok: the rows of this file run on Linux and a Mac alone, where a job has commands
	if (mac) assert.match(execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", file], { encoding: "utf8" }), /^0081;/, "macOS asks before it opens a program in it");
	assert.deepEqual(fs.readdirSync(jobFolder(makes)).sort(), ["job.json", "session.jsonl"], "its folder and its box are gone with it");
	row("a job makes an Excel file with commands; the person gets it beside their own of that name, with no right to run");

	// ── What it may not ──
	await begin("Breaks");
	const broke = (await ended("Breaks")).result ?? "";
	assert.equal(reached, 0, "nothing on this computer was reached");
	assert.doesNotMatch(broke, /OUT-\d|REACHED|NOT-FOR-ROOMS|"instructions"/, broke);
	assert.match(broke, /commands of a long job have no internet/, broke);
	assert.equal(fs.readFileSync(path.join(folder, "costs.csv"), "utf8"), "what,amount\nTrain,64\n");
	assert.equal(fs.existsSync(path.join(folder, "planted.txt")), false);
	assert.doesNotMatch(broke, /agent\.json|session\.jsonl|^job\.json/m, "it doesn't see the app's own data");
	row("no internet, nothing of this computer, nothing outside the room is read, and the room's folder stays as it is");

	const wrongId = await begin("Hands wrong");
	const wrong = await ended("Hands wrong");
	for (const why of ["it is a link", "isn't in this job's folder", "it isn't a file", "it is empty", "second name elsewhere", "no such file"]) assert.ok(wrong.result?.includes(why), `${why}: ${wrong.result}`);
	assert.deepEqual(wrong.made?.map((each) => path.relative(folder, each.path)), ["hidden name.txt"], JSON.stringify(wrong.made));
	assert.equal(fs.existsSync(path.join(jobFolder(wrongId), "planted")), false);
	row("a link, a folder, an empty file and a file from elsewhere aren't handed over, and a name can't lead out of the room's folder");

	// ── Nothing goes on ──
	await begin("Leaves");
	assert.match((await ended("Leaves")).result ?? "", /started/);
	assert.equal(runs(left), false, "nothing it started runs on");
	const stopId = await begin("Stopped");
	await waitUntil(async () => runs(stopped), "its command runs", 30_000);
	await call("POST", `${room}/jobs/${stopId}`, { do: "stop" });
	await waitUntil(async () => !runs(stopped), "Stop ends its command", 10_000);
	const deleteId = await begin("Deleted");
	await waitUntil(async () => runs(deleted), "its command runs", 30_000);
	assert.equal((await call("DELETE", `${room}/jobs/${deleteId}`)).status, 200);
	await waitUntil(async () => !runs(deleted), "Delete ends its command", 10_000);
	assert.equal(fs.existsSync(jobFolder(deleteId)), false, "a folder it closed goes too");
	row("what a command leaves running ends with the job, on Stop and on Delete too");

	// ── Beside the chat ──
	chat = () => [bash(`echo CHAT > "$TMPDIR/chat.txt"; echo chat > chat-made.txt; sleep 6; cat "$TMPDIR/chat.txt"; ls; echo ${own}`)];
	socket.send(JSON.stringify({ type: "prompt", text: "Look into it, please." }));
	await waitUntil(async () => fs.existsSync(path.join(folder, "chat-made.txt")), "the chat's command runs", 30_000);
	await begin("Beside");
	await waitUntil(async () => chatPrinted.length > 0, "the chat's command ends", 30_000);
	assert.match(chatPrinted[0]!, /CHAT/, `the chat's own temporary file is still there: ${chatPrinted[0]}`);
	assert.doesNotMatch(chatPrinted[0]!, /mine\.txt/);
	bothRun.open();
	const beside = (await ended("Beside")).result ?? "";
	assert.match(beside, /JOB/);
	assert.doesNotMatch(beside, /chat-made/, "each works in a folder of its own");
	row("the chat's commands and a job's run at once, each in its own folder and box");

	// ── Kept while it waits, gone once it is done ──
	const asksId = await begin("Asks where");
	assert.equal((await ended("Asks where")).state, "needs_you");
	await call("POST", `${room}/jobs/${asksId}`, { do: "answer", words: "Red" });
	await waitUntil(async () => (await job("Asks where"))?.state === "done", "it goes on after the answer", 60_000);
	assert.equal(fs.readFileSync(path.join(folder, "kept.txt"), "utf8"), "KEPT\n");
	const again = await begin("Same again", "Write the plan as a Word file.");
	assert.deepEqual((await ended("Same again")).made, [{ path: path.join(folder, "Plan.docx") }]);
	await call("POST", `${room}/jobs/${again}`, { do: "tell", words: "Make it blue" });
	await waitUntil(async () => (await job("Same again"))?.made?.length === 2, "the changed file is there", 60_000);
	assert.deepEqual((await job("Same again"))!.made, [{ path: path.join(folder, "Plan.docx"), earlier: true }, { path: path.join(folder, "Plan 2.docx") }], "the file from before the change stays, named as such");
	row("its folder is kept while it waits for an answer; a change makes a second file and leaves the first");

	// ── Two files of one name ──
	await begin("Two places", "Sum up both regions.");
	const places = await ended("Two places");
	assert.deepEqual(places.made?.map(({ path: file }) => [path.basename(file), fs.readFileSync(file, "utf8").trim()]), [["summary.txt", "NORTH"], ["summary 2.txt", "SOUTH"], ["Asked for.txt", "ONCE"], ["plan.txt", "FINAL"]], places.result);
	assert.match(places.result ?? "", /two files of this name[^\n]*“summary\.txt” is the one from before \(North[\\/]summary\.txt\), and this one gets a number/, "and the job is told so");
	row("two files of one name from two places both reach the person, and one handed over again is given once");

	// ── It can't be put into the room's folder ──
	const taken = Array.from({ length: 99 }, (_, n) => path.join(folder, n === 0 ? "Taken.txt" : `Taken ${n + 1}.txt`));
	for (const place of taken) fs.writeFileSync(place, "TAKEN");
	const noPlace = await begin("No place", "Write it down.");
	assert.deepEqual((await ended("No place")).notHandedOver, ["Taken.txt"]);
	assert.equal(fs.readFileSync(path.join(jobFolder(noPlace), "work", "out", "Taken.txt"), "utf8"), "ONLY-ONE\n", "the only copy stays with the job");
	for (const place of taken) fs.rmSync(place);
	await call("POST", `${room}/jobs/${noPlace}`, { do: "tell", words: "Now there is room for it" });
	await waitUntil(async () => (await job("No place"))?.made?.length === 1, "the next turn gives it", 60_000);
	assert.equal(fs.readFileSync(taken[0]!, "utf8"), "ONLY-ONE\n");
	assert.deepEqual([(await job("No place"))!.notHandedOver, fs.readdirSync(jobFolder(noPlace)).sort()], [undefined, ["job.json", "session.jsonl"]], "and then the job's own copy goes");
	row("a file that can't be put into the room's folder stays with the job, whose next turn gives it");

	// ── Where a job has none ──
	const { protection } = (await call("GET", `${room}/bash-settings`)).body;
	const asks = await call("PUT", `${room}/bash-settings`, { autoApprove: false, protection });
	assert.equal(asks.status, 200, JSON.stringify(asks.body));
	await begin("Goes without");
	const without = (await ended("Goes without")).result ?? "";
	assert.doesNotMatch(without, /RAN\b/, without);
	row("where the room asks before each command, a job has none");
	assert.equal(fs.existsSync(jobFolder(deleteId)), false, "the deleted job's folder stays gone");
	await call("PUT", `${room}/bash-settings`, { autoApprove: true, protection });

	const task = await call("POST", `${room}/schedules`, { name: "Nightly", type: "cron", schedule: "0 0 7 * * *", prompt: "SCHEDULED: add up the costs." });
	assert.ok(task.status < 300, JSON.stringify(task.body));
	// It doesn't start beside an open chat.
	socket.close();
	await waitUntil(async () => (await call("POST", `${room}/schedules/${task.body.job.id}/run`)).body.run?.status !== "deferred", "the scheduled run starts", 30_000);
	await waitUntil(() => scheduledPrinted.length > 0, "the scheduled run tried its command", 60_000);
	assert.match(scheduledPrinted[0]!, /not (available|found)/i, "it is told it has none");
	assert.doesNotMatch(scheduledPrinted[0]!, /SCHEDULED-RAN$/m);
	row("a scheduled run has none");
	console.log("job commands smoke passed");
} catch (error) {
	console.error(output.join("").split("\n").filter((line) => line && !line.startsWith("{\"level\":30")).join("\n").slice(-5_000));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.server.close();
	site.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
