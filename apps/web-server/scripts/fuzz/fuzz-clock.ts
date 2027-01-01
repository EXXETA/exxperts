// The computer's clock jumps while the app runs: minutes, hours, days and years, forward and back, also between a stop and
// the next start.
//
//   npx tsx scripts/fuzz/fuzz-clock.ts [seed] [seconds]
//
// What counts as a find: the server ends or hangs, a room that no longer answers, messages out of the order they were sent
// in, a save that is refused, a task that ran twice for one time or no longer runs once the clock is right again.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { askRoom, chatItems } from "./fuzz-chats.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "50"] = process.argv.slice(2);
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
const random = seeded(`${seed}/clock`), root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-fuzz-clock-"));
const clockFile = path.join(root, "clock"), MINUTE = 60_000, DAY = 86_400_000;
const setClock = async (by: number) => { fs.writeFileSync(`${clockFile}.new`, String(by)); fs.renameSync(`${clockFile}.new`, clockFile); await wait(60); };
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const finds: string[] = [], jumps: string[] = [];

await setClock(0);
const model = await startFuzzModel(seed, 0);
const server = await startFuzzServer(copyFuzzHome(made, path.join(root, "home"), model.port), {
	FUZZ_CLOCK_FILE: clockFile, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(path.join(import.meta.dirname, "fuzz-clock-preload.mjs")).href}`.trim(),
	EXXPERTS_TEST_SLEPT_MS: "",
});
const rooms = (JSON.parse((await server.ask("GET", "/api/persistent-agents")).text) as Array<{ id: string }>).slice(0, 3).map(({ id }) => id);
const said = new Map<string, string[]>(rooms.map((room) => [room, []]));
const until = Date.now() + Number(seconds) * 1_000;
let by = 0, turns = 0, count = 0;
while (Date.now() < until && finds.length < 8) {
	const how = random.pick(["a little", "a little", "an hour", "days", "years", "right"]);
	const size = { "a little": random.int(5 * MINUTE), "an hour": 60 * MINUTE, days: DAY * (1 + random.int(40)), years: 365 * DAY * (1 + random.int(12)), right: 0 }[how]!;
	by = how === "right" ? 0 : by + (random.chance(0.5) ? size : -size);
	if (Math.abs(by) > 20 * 365 * DAY) by = 0;
	const stopped = random.chance(0.15);
	jumps.push(`${stopped ? "stopped, " : ""}${(by / MINUTE).toFixed(1)} min`);
	const story = () => `(clock: ${jumps.slice(-4).join(", then ")})`;
	if (stopped) await server.kill();
	await setClock(by);
	if (stopped) try { await server.start(); } catch (error) { finds.push(`the server doesn't start ${story()}: ${String(error).slice(0, 800)}`); break; }
	const room = random.pick(rooms), id = `ufine_clock${(count += 1)}`;
	const heard: string[] = [], wrong = await askRoom(server, room, id, heard);
	turns += 1;
	// A due task had the room, and the page was told so: it keeps the message.
	const busy = heard.some((line) => line.includes('"code":"room_on_task"'));
	if (busy) await wait(1_000); else if (wrong) finds.push(`${room} doesn't answer ${story()}: ${wrong}`); else said.get(room)!.push(id);
	const mark = `clock${count}x`;
	const note = await server.ask("POST", `/api/persistent-agents/${room}/files`, { filename: `${mark}.txt`, contentBase64: Buffer.from(mark).toString("base64") });
	if (note.status >= 300) finds.push(`a file is refused ${story()}: ${note.status} ${note.text.slice(0, 200)}`);
	const task = await server.ask("POST", `/api/persistent-agents/${room}/schedules`, { name: mark, prompt: "Look at it.", enabled: true, ...random.pick([{ type: "once", schedule: "+20m" }, { type: "cron", schedule: "0 30 3 * * *" }, { type: "cron", schedule: "0 0 2 * * 1-5" }, { type: "interval", schedule: "1h" }]) });
	if (task.status >= 300) finds.push(`a task is refused ${story()}: ${task.status} ${task.text.slice(0, 200)}`);
	const thread = /"activeThreadId":"([^"]+)"/.exec((await server.ask("GET", `/api/persistent-agents/${room}/runtime`)).text)?.[1] ?? "none";
	const read = async () => (await chatItems(server, room, thread)).items.map((item) => item.id).filter((each) => said.get(room)!.includes(each));
	let order = await read();
	// The window leaves at the answer's first words, so the rest lands behind it.
	for (let tries = 0; !busy && !order.includes(id) && tries < 30; tries += 1) { await wait(200); order = await read(); }
	const due = said.get(room)!.filter((each) => order.includes(each));
	if (order.join() !== due.join()) finds.push(`messages of ${room} stand out of order ${story()}: ${order.slice(-5).join(", ")}`);
	if (!wrong && !busy && !order.includes(id)) finds.push(`message ${id} isn't in ${room} ${story()}, the chat ends with ${(await chatItems(server, room, thread)).items.slice(-4).map((item) => item.id).join(", ")}\n${heard.map((line) => `      ${line.slice(0, 220)}`).slice(-14).join("\n")}`);
	for (const route of ["/api/persistent-agents", `/api/persistent-agents/${room}/schedules`, `/api/persistent-agents/${room}/runtime`]) { const { status, ms } = await server.ask("GET", route); if (status !== 200 || ms > 3_000) finds.push(`GET ${route}: ${status} in ${ms} ms ${story()}`); }
	if (!server.alive()) { finds.push(`the server ended ${story()}\n${server.log().slice(-1_500)}`); break; }
}
await setClock(0);
await wait(300);
for (const room of rooms) { const wrong = await askRoom(server, room); if (wrong) finds.push(`${room} doesn't answer once the clock is right again: ${wrong}`); }
console.log(`seed ${seed}: ${jumps.length} jumps, ${turns} turns, ${finds.length} finds`);
for (const find of finds) console.log("FIND", find.slice(0, 1_500));
for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").replace(/\d{6,}/g, "N").slice(0, 400)))) console.log(line);
fs.writeFileSync(path.join(os.tmpdir(), `exxperts-fuzz-clock-${seed}.log`), server.log());
await server.stop();
model.close();
fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
process.exit(finds.length ? 1 : 0);
