// A copy of everything brought in while the app is killed or the disk fills up, again and again: afterwards each room of the
// copy is there whole or not at all, the rooms that were here are byte for byte as they were, and nothing is left over.
//
//   npx tsx scripts/fuzz/odd-copy-stops.ts [seed] [seconds] [kill|disk]     (disk: Linux as root, on a small disk of its own)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Computer, filesUnder } from "../copy-smoke-parts.js";
import { seeded } from "./fuzz-random.js";

const [seed = "2650", seconds = "60", mode = "kill"] = process.argv.slice(2);
const random = seeded(`${seed}/copy-stops`), temp = path.join(os.tmpdir(), `exxperts-odd-copy-stops-${mode}-${seed}`);
fs.rmSync(temp, { recursive: true, force: true });
fs.mkdirSync(path.join(temp, "small"), { recursive: true });
const small = path.join(temp, "small"), filler = path.join(small, "filler");
if (mode === "disk") { execFileSync("mount", ["-t", "tmpfs", "-o", "size=700m", "tmpfs", small]); process.once("exit", () => execFileSync("umount", ["-l", small])); }
const old = new Computer(path.join(temp, "old")), next = new Computer(path.join(small, "new"));
const at = (room: string) => `/api/persistent-agents/${room}`, wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const finds = new Set<string>();
const find = (what: string) => { if (!finds.has(what.slice(0, 80))) { finds.add(what.slice(0, 80)); console.log("FIND", what.slice(0, 2400)); } };
const room = async (on: Computer, name: string, files: number): Promise<string> => {
	const id = (await on.must("POST", "/api/persistent-agents", { displayName: name, userName: "Anna Example", preferredUserAddress: "Anna" })).agent.id;
	await on.must("POST", `${at(id)}/memory/entries`, { topic: "Terms", kind: "fact", text: `A note of ${name}.`, newTopic: true });
	await on.must("PUT", `${at(id)}/threads/pi_first_conversation_01`, { state: "active", origin: "launcher", model: { provider: "synthetic", model: "room-model" }, items: [{ kind: "user", id: "q1", text: `Question of ${name}`, ts: 1 }] });
	await on.must("POST", `${at(id)}/schedules`, { name: `Task of ${name}`, type: "cron", schedule: "0 0 9 * * 1", prompt: "Write it.", enabled: true });
	await on.must("POST", `${at(id)}/files`, { filename: "chat.txt", contentBase64: Buffer.from(`chat file of ${name}`).toString("base64") });
	for (let n = 0; n < files; n += 1) { const file = path.join(on.own, name, `d${n % 7}`, `${n}.txt`); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${name} ${n} `.repeat(300)); }
	return id;
};
/** What a room is to its person: words, chats, tasks and files. */
const what = async (on: Computer, id: string, folder: string) => JSON.stringify({
	notes: (await on.call("GET", `${at(id)}/memory/entries`)).body?.topics?.map((topic: any) => topic.entries.map((entry: any) => entry.text)),
	chat: (await on.call("GET", `${at(id)}/threads/pi_first_conversation_01`)).body?.thread?.items?.map((item: any) => item.text),
	tasks: (await on.call("GET", `${at(id)}/schedules`)).body?.jobs?.map((job: any) => job.name),
	chatFiles: filesUnder(path.join(on.rooms, id, "files")), own: filesUnder(folder).map(([place, bytes]) => [place, bytes.length, bytes.slice(0, 30)]),
});
await old.start();
const ids: string[] = [], was = new Map<string, string>();
for (const [n, name] of ["Finance", "Travel", "Garden", "House"].entries()) { const id = await room(old, name, 60 + n * 60); ids.push(id); }
await old.must("PUT", "/api/settings/instructions", { text: "Answer in German." });
for (const [n, id] of ids.entries()) was.set(id, await what(old, id, path.join(old.own, ["Finance", "Travel", "Garden", "House"][n]!)));
const file = path.join(temp, "copy.exxperts");
await old.save(file);
await old.stop();
await next.start();
const mine = await room(next, "Travel", 5), mineIs = () => filesUnder(path.join(next.rooms, mine)).filter(([place]) => /^(?:agent\.json|L1a\.md|L1b\/|files\/|runtime\/threads\/)/.test(place)), before = JSON.stringify(mineIs());
let rounds = 0, whole = 0, none = 0;
for (const until = Date.now() + Number(seconds) * 1_000; Date.now() < until; rounds += 1) {
	const there = new Set(next.names()), foldersThere = new Set(fs.readdirSync(next.own));
	const sent = await next.send(file);
	if (sent.status !== 200) { find(`the copy is refused: ${JSON.stringify(sent.body)}`); break; }
	let trouble = "";
	if (mode === "disk") {
		const space = fs.statfsSync(small), leave = random.pick([0, 20_000, 200_000, 1_000_000, 3_000_000]);
		// The space is looked at when the bringing in begins: it fills up right after.
		const started = await next.call("POST", `/api/copy/in/${sent.body.id}/bring`, { rooms: ids, shared: true });
		await wait(random.int(120));
		const out = fs.openSync(filler, "w");
		try { for (let left = space.bavail * space.bsize - leave; left > 0; left -= 8_388_608) fs.writeSync(out, Buffer.alloc(Math.min(left, 8_388_608), 1)); } catch { /* full */ }
		fs.closeSync(out);
		const ended = started.status === 200 ? await next.brought() : started.body;
		trouble = `a disk with ${leave} left: ${ended.state} ${ended.error ?? ""} came ${ended.came?.length}`;
		if (next.server?.exitCode !== null) find(`the server ended on a full disk: ${next.output.join("").slice(-500)}`);
		fs.rmSync(filler, { force: true });
		const now = next.names().filter((name) => !there.has(name));
		if (now.length !== (ended.came?.length ?? 0)) find(`${trouble}, but these rooms are new: ${now.join(", ")}`);
		if (random.chance(0.4)) { await next.kill(); await next.start(); }
	} else {
		await next.call("POST", `/api/copy/in/${sent.body.id}/bring`, { rooms: ids, shared: true });
		const after = random.chance(0.7) ? 330 + random.int(420) : random.int(900);
		await wait(after);
		await next.kill();
		trouble = `killed after ${after} ms`;
		await next.start();
	}
	await wait(700);
	const now = next.names().filter((name) => !there.has(name));
	for (const name of now) {
		const from = ids.find((id) => name === id || new RegExp(`^${id}-\\d+$`).test(name));
		let folder = "";
		try { folder = JSON.parse(fs.readFileSync(path.join(next.rooms, name, "runtime", "own-folder.json"), "utf8")).path; } catch { /* none */ }
		if (!from) find(`${trouble}: a room nobody knows: ${name}`);
		else if (await what(next, name, folder) !== was.get(from)) { const is = await what(next, name, folder); const other = [...is].findIndex((letter, n) => letter !== was.get(from)![n]); find(`${trouble}: ${name} isn't whole: ...${is.slice(Math.max(0, other - 60), other + 160)} || it was ...${was.get(from)!.slice(Math.max(0, other - 60), other + 160)}`); }
		if ((await next.call("GET", `${at(name)}/schedules`)).body?.jobs?.some((job: any) => job.enabled)) find(`${trouble}: a task of ${name} is on`);
	}
	const nowMine = mineIs();
	if (JSON.stringify(nowMine) !== before) {
		const then = new Map(JSON.parse(before) as Array<[string, unknown]>), is = new Map(nowMine.map(([place, bytes]) => [place, bytes] as [string, any]));
		const other = [...new Set([...then.keys(), ...is.keys()])].filter((place) => JSON.stringify(then.get(place)) !== JSON.stringify(is.get(place)));
		const words = (value: any) => value === undefined ? "none" : JSON.stringify((value?.type === "Buffer" ? Buffer.from(value.data) : Buffer.from(value)).toString("utf8").slice(0, 900));
		find(`${other.join(", ")}: the room that was here is another (${trouble})\n   was ${words(then.get(other[0]!))}\n   is  ${words(is.get(other[0]!))}`);
	}
	const list = (await next.call("GET", "/api/persistent-agents")).body, listed = JSON.stringify(list);
	for (const name of next.names()) if (!listed.includes(`"${name}"`)) find(`${trouble}: ${name} is on the disk and not in the list`);
	const coming = path.join(next.app, "copy-coming-in"), rest = [...(fs.existsSync(coming) ? fs.readdirSync(coming) : []), ...fs.readdirSync(next.own).filter((name) => name.startsWith(".")), ...fs.readdirSync(next.rooms).filter((name) => name.startsWith(".") && /tmp|build|new/.test(name))];
	if (rest.length) find(`${trouble}: left over: ${rest.join(", ")}`);
	const folders = fs.readdirSync(next.own).filter((name) => !foldersThere.has(name) && !name.startsWith("."));
	if (folders.length !== now.length) find(`${trouble}: ${now.length} new rooms and ${folders.length} new folders (${folders.join(", ")})`);
	if (now.length === ids.length) whole += 1; else if (now.length === 0) none += 1;
	console.log(`  ${trouble}: ${now.length} rooms`);
	for (const name of now) { await next.call("POST", `${at(name)}/purge`, { confirmation: `DELETE ${name} FOREVER`, withOwnFolder: true }); fs.rmSync(path.join(next.rooms, name), { recursive: true, force: true }); }
	for (const name of fs.readdirSync(next.own)) if (!foldersThere.has(name)) fs.rmSync(path.join(next.own, name), { recursive: true, force: true });
	fs.rmSync(path.join(next.app, "instructions.md"), { force: true });
}
console.log(`seed ${seed} ${mode}: ${rounds} times, ${whole} with every room, ${none} with none, ${finds.size} finds`);
await next.stop();
process.exit(0);
