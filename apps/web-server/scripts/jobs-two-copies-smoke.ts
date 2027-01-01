// Two copies of the app on one data folder, an older one left running beside a new one say, both work on the rooms' jobs. A
// mail that waits for its yes goes out once, a job is worked on by one of them, and neither writes over what the other wrote.
// A job whose end can't be written, the disk full say, keeps it until it can, and isn't done again, nor when it can't be read
// just then, and one that was cut doesn't keep the app from starting there. A file it made that can't be put into the room's
// folder isn't lost: the job keeps it, and its next turn gives it. Jobs whose end can't be kept hold up no other job, one
// stopped meanwhile gives no file, and a file another program holds for a moment isn't taken for one that is gone.
//
// Two real processes, a scripted AI, a throwaway home.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { longJobsModel } from "./long-jobs-model.js";
import { waitEvery } from "./smoke-wait.js";

const CHANGES = 60;
if (process.argv[2] === "copy") {
	const { answerHeldStep, heldCardId } = await import("../src/room-jobs/held-step.js");
	const { workOnJobs } = await import("../src/room-jobs/jobs.js");
	const { changeRoomJob, readRoomJob } = await import("../src/room-jobs/jobs-store.js");
	const { together, roomId, counted, mails } = JSON.parse(process.argv[3]!) as { together: string; roomId: string; counted: string; mails: string[] };
	process.stdout.write("ready\n");
	while (!fs.existsSync(together)) await new Promise((resolve) => setTimeout(resolve, 5));
	const from = Number(fs.readFileSync(together, "utf8"));
	const at = (ms: number) => { while (Date.now() < from + ms) { /* no timer is exact enough */ } };
	at(0);
	for (let n = 0; n < CHANGES; n += 1) changeRoomJob(roomId, counted, (job) => ({ ...job, name: String(Number(job.name) + 1) }));
	let sent = 0;
	const cards = mails.map((id) => heldCardId(readRoomJob(roomId, id)!.held!));
	mails.forEach((id, n) => {
		at(3_000 + n * 60);
		if (answerHeldStep(roomId, id, cards[n]!, true)) sent += 1;
	});
	at(5_000);
	workOnJobs();
	process.stdout.write(`${JSON.stringify({ sent })}\n`);
	// Until the smoke ends it: its jobs are at work.
	setInterval(() => {}, 1_000);
	await new Promise(() => {});
}

const waitUntil = waitEvery(50);
const row = (text: string) => console.log(`✓ ${text}`);
const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-jobs-copies-")), home = path.join(root, "home");
const appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: process.cwd() });

const NAMES = ["Count the chairs", "Count the tables", "Count the lamps"];
/** As many as a room has at work at once. */
const KITCHEN = ["Compare the cups", "Compare the jugs", "Compare the pans"];
let bedsRead = true;
const slowly = async () => { await new Promise((resolve) => setTimeout(resolve, 1_500)); return { words: "Counted." }; };
const model = longJobsModel({ ...Object.fromEntries(NAMES.map((name) => [name, slowly])), "Read the offers": () => ({ words: "Two offers." }),
	"Compare the beds": ({ results }) => (results.length === 0 ? { calls: [{ name: "make_spreadsheet", arguments: { name: "Beds.xlsx", sheets: [{ name: "Beds", columns: [{ title: "Bed" }], rows: [["Futon"]] }] } }] } : (bedsRead = false, { words: "The beds are compared." })),
	...Object.fromEntries(["Compare the mats", ...KITCHEN].map((name) => [name, ({ results }: { results: unknown[] }) => (results.length === 0 ? { calls: [{ name: "make_spreadsheet", arguments: { name: "Made.xlsx", sheets: [{ name: "Made", columns: [{ title: "It" }], rows: [["One"]] }] } }] } : { words: `${name}: done.` })])),
	"Compare the tents": ({ told, results }) => (told.includes("Try it again") ? { words: "It is in the folder now." } : results.length === 0 ? { calls: [{ name: "make_spreadsheet", arguments: { name: "Tents.xlsx", sheets: [{ name: "Tents", columns: [{ title: "Tent" }], rows: [["Papa Hubba"]] }] } }] } : { words: "The table is made." }),
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);

const agents = await import("../src/persistent-agents.js");
const { resolveScheduledRoomModel } = await import("../src/room-models.js");
const { createPersistentRoomDefaultCapabilityPolicy, writePersistentRoomDefaultCapabilityPolicy } = await import("../src/persistent-room-workspace-policy.js");
const store = await import("../src/room-jobs/jobs-store.js");
const jobs = await import("../src/room-jobs/jobs.js");
const { roomJobsAtWork, roomJobsRunningIn, stopRoomJob } = await import("../src/room-jobs/jobs-running.js");
const { createHandOverTool } = await import("../src/room-jobs/job-hand-over.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Copies", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const lock = resolveScheduledRoomModel(roomId);
const make = (name: string, more: object = {}) => {
	const { id } = store.createRoomJob({ roomId, conversationId: "c", name, instructions: `${name}.`, steps: [], model: lock, ...more } as any);
	return store.changeRoomJob(roomId, id, (job) => (job.held ? job : { ...job, next: { text: `Long job: ${name}`, typed: true } })) ?? store.readRoomJob(roomId, id)!;
};
const now = (id: string) => store.readRoomJob(roomId, id)!;
const children: ReturnType<typeof spawn>[] = [];

try {
	const mail = { held: { runId: "bg_1", askedAt: Date.now(), call: { server: "mail", tool: "send_mail", args: {}, pin: "none" }, card: { title: "Send mail", connector: "Mail", sent: "" } } };
	const mails = Array.from({ length: 25 }, (_, n) => make(`Mail ${n}`, mail).id);
	const counted = make("0", mail).id;
	const together = path.join(root, "together");
	const copies = [1, 2].map(() => {
		const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "copy", JSON.stringify({ together, roomId, counted, mails })], { env: process.env, stdio: ["ignore", "pipe", "inherit"] });
		children.push(child);
		let said = "";
		child.stdout!.on("data", (part) => { said += String(part); });
		return { ready: () => said.includes("ready\n"), says: () => said.split("\n")[1] };
	});
	await waitUntil(() => copies.every(({ ready }) => ready()), "both copies are up", 60_000);
	const counting = NAMES.map((name) => make(name).id);
	fs.writeFileSync(`${together}.tmp`, String(Date.now() + 300));
	fs.renameSync(`${together}.tmp`, together);
	await waitUntil(() => copies.every(({ says }) => says()), "both copies did their part", 60_000);

	assert.equal(now(counted).name, String(2 * CHANGES), "no change of one copy is lost to the other");
	row("two copies that change one job keep each other's changes");
	assert.equal(copies.reduce((sum, { says }) => sum + JSON.parse(says()!).sent, 0), mails.length, "each mail goes out once, whichever copy hears the yes first");
	row("a yes given in two copies at once sends a mail once");
	await waitUntil(() => counting.every((id) => now(id).state === "done"), "the jobs are done", 60_000);
	assert.deepEqual(NAMES.map((name) => model.of(name).length), [1, 1, 1], "each job is worked on by one copy");
	row("a job that waits is taken by one copy");
	for (const child of children) child.kill();

	// ── A lock left by a program that ended in the middle of a change ──
	const lockLeft = path.join(store.roomJobFolder(roomId, counted), "changing");
	fs.mkdirSync(lockLeft);
	fs.utimesSync(lockLeft, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
	assert.equal(store.changeRoomJob(roomId, counted, (job) => ({ ...job, name: "after" }))?.name, "after");
	assert.ok(!fs.existsSync(lockLeft), "and nothing is left of it");
	row("a lock left behind holds nothing up");

	// ── The disk full at the end of a job ──
	const rename = fs.renameSync;
	let refused = 0;
	const offers = make("Read the offers").id;
	fs.renameSync = (from, to) => {
		if (String(to).includes(offers) && fs.readFileSync(from, "utf8").includes("Two offers.") && (refused += 1) <= 2) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
		rename(from, to);
	};
	try {
		jobs.workOnJobs();
		await waitUntil(() => refused > 0, "the end can't be written", 30_000);
		jobs.workOnJobs();
		await waitUntil(() => now(offers).state === "done", "the end is written once there is room", 30_000);
	} finally {
		fs.renameSync = rename;
	}
	assert.equal(now(offers).result, "Two offers.");
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.equal(model.of("Read the offers").length, 1, "and the job isn't done a second time");
	row("a job's end that can't be written is kept until it can");

	// ── The disk full when the app starts, with a job that was cut as it asked ──
	const cut = [make("Which hall?"), make("Mail cut", mail)].map(({ id }) => id);
	store.changeRoomJob(roomId, cut[0]!, (job) => ({ ...job, state: "working", question: { id: "q_1", text: "Which hall?", askedAt: Date.now() } }) as any);
	store.changeRoomJob(roomId, cut[1]!, (job) => ({ ...job, state: "working" }));
	const lamps = make("Count the lamps").id;
	fs.renameSync = (from, to) => {
		if (cut.some((id) => String(to).includes(id))) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
		rename(from, to);
	};
	let looks: ReturnType<typeof jobs.startRoomJobs> | undefined;
	try {
		assert.doesNotThrow(() => { looks = jobs.startRoomJobs(); }, "the app starts all the same");
		await waitUntil(() => now(lamps).state === "done", "the other jobs go on", 30_000);
	} finally {
		looks?.stop();
		fs.renameSync = rename;
	}
	assert.deepEqual(cut.map((id) => now(id).state), ["working", "working"]);
	jobs.workOnJobs();
	assert.deepEqual(cut.map((id) => now(id).state), ["needs_you", "failed"], "once there is room, each stands as it was cut");
	row("a full disk and a job that was cut keep neither the app from starting nor the other jobs from going on");

	// ── The room's folder on a full disk, or on a drive that is gone ──
	const folder = path.join(root, "home", "Trips folder");
	fs.mkdirSync(folder);
	writePersistentRoomDefaultCapabilityPolicy(createPersistentRoomDefaultCapabilityPolicy({ agentId: roomId, repoRoot: process.cwd(), root: folder, workspaceAccessMode: "localFiles", displayLabel: "Room folder", source: "manual" }));
	const open = fs.openSync;
	const table = make("Compare the tents").id;
	fs.openSync = (file, flags, mode) => {
		if (flags === "wx" && path.dirname(String(file)) === fs.realpathSync(folder)) throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
		return open(file, flags, mode);
	};
	try {
		jobs.workOnJobs();
		await waitUntil(() => now(table).state === "done", "the job is done", 30_000);
	} finally {
		fs.openSync = open;
	}
	assert.deepEqual([now(table).made, now(table).notHandedOver, fs.readdirSync(folder)], [[], ["Tents.xlsx"], []], "the card says that it couldn't be put there");
	const copy = path.join(store.roomJobFolder(roomId, table), "sheets");
	assert.deepEqual(fs.existsSync(copy) && fs.readdirSync(copy), ["Tents.xlsx"], "the only copy is still there");
	jobs.tellRoomJob(roomId, table, { text: "Try it again", typed: true });
	await waitUntil(() => now(table).state === "done", "the job is done again", 30_000);
	assert.deepEqual([now(table).made, now(table).notHandedOver, now(table).toHandOver], [[{ path: path.join(fs.realpathSync(folder), "Tents.xlsx") }], undefined, undefined], "asked for again, the person gets it");
	assert.ok(fs.statSync(path.join(folder, "Tents.xlsx")).size > 0 && !fs.existsSync(copy), "and the job's own copy goes");
	row("a finished file that can't be put into the room's folder is kept, and given when it is asked for again");

	// ── The job's record can't be read as it ends: too many files open, say, or a virus scanner at it ──
	const read = fs.readFileSync;
	const beds = make("Compare the beds").id;
	let unread = 0;
	fs.readFileSync = ((file: any, ...how: any[]) => {
		if (!bedsRead && String(file).endsWith(path.join(beds, "job.json")) && (unread += 1)) throw Object.assign(new Error("too many open files"), { code: "EMFILE" });
		return (read as any)(file, ...how);
	}) as typeof read;
	try {
		jobs.workOnJobs();
		await waitUntil(() => unread > 0, "the record can't be read at the end", 30_000);
		await new Promise((resolve) => setTimeout(resolve, 1_500));
	} finally {
		fs.readFileSync = read;
	}
	await waitUntil(() => now(beds).state === "done", "the end is kept once it can be read", 30_000);
	jobs.workOnJobs();
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.deepEqual([now(beds).result, now(beds).made?.map((file) => path.basename(file.path)), model.of("Compare the beds").length], ["The beds are compared.", ["Beds.xlsx"], 2], "with its result and its file, and it isn't done and paid for a second time");
	row("a job whose record can't be read as it ends keeps its end and its file until it can");

	/** Until `readable`, the records of these jobs can't be read once their AI has written its last words. */
	const unreadable = (ids: string[]) => {
		const asked = new Set<string>();
		fs.readFileSync = ((file: any, ...how: any[]) => {
			const id = ids.find((each) => String(file).endsWith(path.join(each, "job.json")));
			if (id && model.of(JSON.parse(String(read(file))).name).length > 1) {
				asked.add(id);
				throw Object.assign(new Error("not allowed"), { code: "EACCES" });
			}
			return (read as any)(file, ...how);
		}) as typeof read;
		return { all: () => asked.size === ids.length, readable: () => { fs.readFileSync = read; } };
	};
	const mats = make("Compare the mats").id, before = fs.readdirSync(folder), stopped = unreadable([mats]);
	try {
		jobs.workOnJobs();
		await waitUntil(stopped.all, "its end waits", 30_000);
		await new Promise((resolve) => setTimeout(resolve, 200));
	} finally {
		stopped.readable();
	}
	assert.equal(stopRoomJob(roomId, mats)?.state, "stopped");
	await waitUntil(() => roomJobsRunningIn(roomId) === 0, "its turn is over", 30_000);
	assert.deepEqual([now(mats).state, now(mats).made, fs.readdirSync(folder)], ["stopped", undefined, before], "stopped, it puts no file into the folder");
	assert.deepEqual(fs.readdirSync(path.join(store.roomJobFolder(roomId, mats), "sheets")), ["Made.xlsx"], "and still has it, should it go on");
	row("a job stopped while its end waited gives no file any more");

	const cups = KITCHEN.map((name) => make(name).id), held = unreadable(cups);
	assert.equal(cups.length, jobs.JOBS_AT_ONCE.room);
	try {
		jobs.workOnJobs();
		await waitUntil(held.all, "all of the room's places wait for their end", 30_000);
		await waitUntil(() => roomJobsAtWork() === 0, "which is no work", 10_000);
		const lampsAgain = make("Count the lamps").id;
		jobs.workOnJobs();
		await waitUntil(() => now(lampsAgain).state === "done", "the next job has its turn all the same", 30_000);
		assert.equal(roomJobsRunningIn(roomId), cups.length, "and none of them is done anew");
	} finally {
		held.readable();
	}
	await waitUntil(() => cups.every((id) => now(id).state === "done"), "they end once they can", 60_000);
	row("jobs whose end can't be kept take no other job's place");

	// ── A file handed over that another program holds just now ──
	const tidy = make("Tidy up").id, work = path.join(root, "work"), handOverTool = createHandOverTool(roomId, tidy, work);
	for (const place of ["North", "South", "West"]) {
		fs.mkdirSync(path.join(work, place), { recursive: true });
		fs.writeFileSync(path.join(work, place, "list.txt"), place);
	}
	const give = async (place: string) => JSON.stringify(await (handOverTool.execute as any)("1", { file: `${place}/list.txt` }));
	await give("North");
	fs.openSync = (file, flags, mode) => {
		if (String(file).endsWith(path.join("North", "list.txt"))) throw Object.assign(new Error("busy"), { code: "EBUSY" });
		return open(file, flags, mode);
	};
	try {
		assert.match(await give("South"), /two files of this name/);
	} finally {
		fs.openSync = open;
	}
	assert.equal(now(tidy).toHandOver?.length, 2, "both are given");
	fs.rmSync(path.join(work, "North"), { recursive: true });
	await give("West");
	assert.deepEqual(now(tidy).toHandOver?.map(({ from }) => from.split(/[\\/]/)[0]), ["South", "West"], "one that is gone is not");
	row("a file another program holds for a moment is still handed over");
} finally {
	for (const child of children) child.kill();
	model.server.close();
	fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
console.log("jobs two copies smoke passed");
process.exit(0);
