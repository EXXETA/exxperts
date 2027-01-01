// Quits the app over and over while rooms answer and long jobs work: the way a person quits (SIGTERM), or at once, as a
// crash or an empty battery does.
//
//   npx tsx scripts/fuzz/fuzz-stops.ts [seed] [seconds]
//
// What counts as a find: a stop that takes too long, a start that fails, a message that is gone or stands there twice, and
// a job that is gone, made twice, never ends, or ends without its own result.
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { longJobsModel, progress, type JobScript } from "../long-jobs-model.js";
import type { RoomJobView } from "../../src/room-jobs/job-view.js";
import { chatItems, Window, type Sent } from "./fuzz-chats.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "50"] = process.argv.slice(2);
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const random = seeded(`${seed}/stops`), pace = seeded(`${seed}/pace`);
const finds: string[] = [], did: Record<string, number> = {};
const count = (what: string) => { did[what] = (did[what] ?? 0) + 1; };

const NAMES = Array.from({ length: 400 }, (_, at) => `Sort box ${String(at + 1).padStart(3, "0")}`);
const slowly = () => wait(pace.pick([20, 150, 500, 1_200]));
const work = (name: string): JobScript => async ({ results }) => { await slowly(); return results.length < 2 ? { calls: [progress([`Look ${results.length + 1}`, "now"], ["Sort", "next"])] } : { words: `${name} is sorted.` }; };
const model = longJobsModel({ ...Object.fromEntries(NAMES.map((name) => [name, work(name)])), chat: async () => { await slowly(); return { words: "All is well." }; } });
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
const home = path.join(os.tmpdir(), `exxperts-fuzz-stops-${seed}`);
const server = await startFuzzServer(copyFuzzHome(made, home, (model.server.address() as AddressInfo).port));
const rooms = (JSON.parse((await server.ask("GET", "/api/persistent-agents")).text) as Array<{ id: string }>).slice(0, 3).map(({ id }) => id);
const sent = new Map<string, Sent>(), begun = new Map<string, "made" | "maybe">();
const windows = new Map<string, Window>();
const threadOf = async (room: string) => /"activeThreadId":"([^"]+)"/.exec((await server.ask("GET", `/api/persistent-agents/${room}/runtime`)).text)?.[1] ?? "none";

const until = Date.now() + Number(seconds) * 1_000;
let stops = 0, messages = 0, jobs = 0;
while (Date.now() < until && finds.length < 8) {
	for (const room of rooms) { const thread = await threadOf(room); const window = new Window(server, room, () => thread, sent, finds); windows.set(room, window); await window.open(); }
	const making: Array<Promise<void>> = [];
	for (let left = 1 + random.int(6); left > 0; left -= 1) {
		const room = random.pick(rooms);
		if (random.chance(0.6)) { const id = `u9_${(messages += 1)}`, mark = `stop${messages}end`; if (windows.get(room)!.send({ type: "prompt", id, text: `${mark} are you well?`, shown: { text: `${mark} are you well?` } })) { sent.set(id, { room, mark, how: "prompt", at: Date.now(), on: windows.get(room)! }); count("message"); } }
		else if (jobs < NAMES.length) {
			const name = NAMES[(jobs += 1) - 1]!;
			making.push(server.ask("POST", `/api/persistent-agents/${room}/jobs`, { name, instructions: `Please do this: ${name}.` }).then(({ status, text }) => { if (status === 201) { begun.set(name, "made"); count("job"); } else if (status === 0) begun.set(name, "maybe"); else { count(`job refused ${status}`); if (status >= 500 && status !== 503) finds.push(`a job is answered ${status} ${text.slice(0, 200)}`); } }));
		}
		await wait(random.pick([0, 30, 300, 1_500]));
	}
	await wait(random.pick([0, 0, 100, 600, 2_000]));
	const gently = random.chance(0.6), began = Date.now();
	count(gently ? "quit" : "killed");
	if (gently) {
		const gone = new Promise<boolean>((resolve) => server.process().once("exit", () => resolve(true)));
		process.kill(server.process().pid!, "SIGTERM");
		if (!await Promise.race([gone, wait(20_000).then(() => false)])) { finds.push(`stop ${stops + 1} took more than 20 s\n${server.log().slice(-1_500)}`); await server.kill(); }
		else if (Date.now() - began > 8_000) count("quit in more than 8 s");
	} else await server.kill();
	stops += 1;
	await Promise.all(making);
	for (const window of windows.values()) window.close();
	await wait(random.pick([0, 0, 500]));
	try { await server.start(); } catch (error) { finds.push(`after stop ${stops} the server doesn't start: ${String(error).slice(0, 800)}`); break; }
	for (const room of rooms) {
		const { items, raw } = await chatItems(server, room, await threadOf(room));
		if (items.length === 0) { finds.push(`after stop ${stops} the chat of ${room} can't be read: ${raw.slice(0, 200)}`); continue; }
		for (const [id, one] of sent) if (one.room === room) {
			const times = items.filter((item) => item.kind === "user" && (item.text ?? "").includes(one.mark)).length;
			if (times > 1) finds.push(`after stop ${stops}: message ${id} stands ${times} times in ${room}`);
			if (times === 0 && one.taken && !one.refused) finds.push(`after stop ${stops} (${gently ? "quit" : "killed"}): message ${id} was taken and is gone from ${room}\n${one.on!.story.filter((line) => line.includes(id) || line.includes(one.mark)).slice(0, 8).join("\n")}`);
			if (times !== 1) sent.delete(id); else one.taken = true;
		}
	}
}
// Left alone, every job comes to its end.
let views: RoomJobView[] = [];
for (let tries = 0; tries < 240; tries += 1) {
	views = (JSON.parse((await server.ask("GET", "/api/room-jobs")).text) as { jobs: RoomJobView[] }).jobs;
	if (!views.some(({ state }) => state === "working" || state === "waiting")) break;
	await wait(500);
}
const states: Record<string, number> = {};
for (const [name, how] of begun) {
	const own = views.filter((view) => view.name === name);
	if (own.length > 1) finds.push(`the job ${name} is there ${own.length} times`);
	if (own.length === 0 && how === "made") finds.push(`the job ${name} is gone`);
	for (const view of own) { states[view.state] = (states[view.state] ?? 0) + 1; if (view.state !== "done") finds.push(`the job ${name} stands at ${view.state}: ${JSON.stringify(view).slice(0, 500)}`); else if (!JSON.stringify(view).includes(`${name} is sorted.`)) finds.push(`the job ${name} ended without its result: ${JSON.stringify(view).slice(0, 700)}`); }
}
console.log(`seed ${seed}: ${stops} stops`, JSON.stringify(did), "jobs in the end", JSON.stringify(states));
for (const find of finds) console.log("FIND", find.slice(0, 1_800));
console.log("--- error lines");
for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").replace(/\d{6,}/g, "N").slice(0, 500)))) console.log(line);
fs.writeFileSync(`${home}.log`, server.log());
await server.stop();
model.server.closeAllConnections();
model.server.close();
process.exit(finds.length ? 1 : 0);
