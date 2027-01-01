// Copies of everything, there and back: a computer whose rooms hold odd things (file names other programs write, a chat
// file the disk broke, long and odd notes) saves a copy, and an empty computer brings it in. A copy the app saved without
// a word must come in, and every note, chat, file, task and door must be as it was.
//
//   npx tsx scripts/fuzz/odd-copies.ts [seed] [seconds]     (ONLY=<name of one oddity> tries that one alone)
//
// What counts as a find: a saved copy that is refused, a room that came with something missing or changed without being
// told, an answer of 500 or more, a server that ended.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Computer } from "../copy-smoke-parts.js";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";

const [seed = "2650", seconds = "60"] = process.argv.slice(2);
const random = seeded(`${seed}/copies`);
const temp = path.join(os.tmpdir(), `exxperts-odd-copies-${seed}`);
fs.rmSync(temp, { recursive: true, force: true });
const old = new Computer(path.join(temp, "old")), next = new Computer(path.join(temp, "new"));
const at = (room: string) => `/api/persistent-agents/${room}`;
const finds: string[] = [], told = new Set<string>();
const find = (what: string) => { const key = what.replace(/\d+/g, "N").slice(0, 90); if (!told.has(key)) { told.add(key); finds.push(what); console.log("FIND", JSON.stringify(what).slice(0, 700)); } };

/** Every file under a folder with its bytes; one whose name is no UTF-8 is there under the name Node gives it. */
function filesUnder(root: string): [place: string, bytes: string][] {
	const found: [string, string][] = [];
	const walk = (dir: string, under: string): void => {
		let entries: fs.Dirent[] = [];
		try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
		for (const entry of entries) {
			const file = `${dir}/${entry.name}`, place = under + entry.name;
			if (entry.isDirectory()) walk(file, `${place}/`);
			else { let bytes = "unread"; try { bytes = fs.readFileSync(file, "latin1"); } catch { /* told apart by its words */ } found.push([place, bytes]); }
		}
	};
	walk(root, "");
	return found;
}

interface Room { id: string; name: string; own: string; dir: string }
type Oddity = [name: string, run: (room: Room) => unknown];
const put = (file: string, words: string | Buffer = "Some words.\n") => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, words); };
/** Names other programs give files: a Mac's folder picture, an old zip's Windows path, a page saved from the web. */
const NAMES = ["Icon\r", "photos\\2024\\door.jpg", "two\nlines.txt", "tab\there.txt", "x".repeat(250) + ".txt".slice(0, 5), "文".repeat(84), "Ma\u0308rz.txt", "März.txt", "a:b.txt", "con", "aux.txt", "trailing. ", "CAPS.TXT", "caps.txt", "👍.txt", "\u202egnp.exe", "-rf", "%2e%2e", "$(x).txt", " leading.txt", "bell\u0007.txt", "del\u007f.txt", "\u0085.txt", "a/b/c/d/e/f/g/h/i/j/k.txt", "readme", "contents.json", "Vortrag.key"];
const ODD: Oddity[] = [
	...NAMES.map((name): Oddity => [`own folder: ${JSON.stringify(name).slice(0, 40)}`, (room) => put(path.join(room.own, name))]),
	["own folder: a name that is no UTF-8", (room) => fs.writeFileSync(Buffer.concat([Buffer.from(`${room.own}/M`), Buffer.from([0xe4]), Buffer.from("rz.txt")]), "x")],
	["own folder: an empty folder", (room) => fs.mkdirSync(path.join(room.own, "empty", "inner"), { recursive: true })],
	["own folder: an empty file", (room) => put(path.join(room.own, "empty.txt"), "")],
	["own folder: a file from 1970 or 2150", (room) => { put(path.join(room.own, "old.txt")); fs.utimesSync(path.join(room.own, "old.txt"), 0, 0); put(path.join(room.own, "far.txt")); fs.utimesSync(path.join(room.own, "far.txt"), 5.7e9, 5.7e9); }],
	["own folder: a folder too deep for one path", (room) => put(path.join(room.own, ...Array.from({ length: 14 }, () => "d".repeat(240)), "deep.txt"))],
	["own folder: 3000 files", (room) => { for (let n = 0; n < 3000; n += 1) put(path.join(room.own, `many/${n % 50}/${n}.txt`), `${n}`); }],
	["own folder: many zeros", (room) => put(path.join(room.own, "zeros.bin"), Buffer.alloc(30_000_000))],
	["a chat file the disk broke", (room) => { const dir = path.join(room.dir, "runtime", "threads"); fs.writeFileSync(path.join(dir, fs.readdirSync(dir).find((name) => name.endsWith(".json"))!), "{\"schemaVersion\":1,\"thr"); }],
	["an empty chat file", (room) => put(path.join(room.dir, "runtime", "threads", "pi_empty_conversation_9.json"), "")],
	["a file of the chats' that another program left", (room) => put(path.join(room.dir, "runtime", "threads", "pi_x (conflicted copy 2026-12-01).json"), "{}")],
	["a sync program's file among the notes", (room) => put(path.join(room.dir, "L1b", "archive", "current (Anna’s MacBook’s conflicted copy).md"), "x")],
	["an Icon file in the room's data", (room) => put(path.join(room.dir, "L1b", "Icon\r"), "")],
	["a room without its memory file", (room) => fs.rmSync(path.join(room.dir, "L1b", "current.md"))],
	["a room with an empty memory file", (room) => fs.writeFileSync(path.join(room.dir, "L1b", "current.md"), "")],
	["a room without L1a", (room) => fs.rmSync(path.join(room.dir, "L1a.md"))],
	["a broken task list", (room) => { const file = path.join(old.app, "persistent-room-schedules", room.id, "schedules.json"); if (fs.existsSync(file)) fs.writeFileSync(file, "{\"version\":1,"); }],
	["a chat's file with an odd name", async (room) => { for (const name of random.chance(0.5) ? ["Icon\r", "a\\b.txt", ".hidden.txt", ".env"] : ["two\nlines.txt", "con.txt", "x".repeat(300) + ".txt", "Ma\u0308rz.txt"]) await old.call("POST", `${at(room.id)}/files`, { filename: name, contentBase64: Buffer.from(`words of ${name}`).toString("base64") }); }],
	["a note of odd words", async (room) => { for (let left = 12; left > 0; left -= 1) await old.call("POST", `${at(room.id)}/memory/entries`, { topic: "Terms", kind: "fact", text: `A note: ${random.pick(ODD_TEXTS)} end`, newTopic: true }); }],
	["instructions of odd words", (room) => old.call("PUT", `${at(room.id)}/instructions`, { text: `${random.pick(ODD_TEXTS)}\n${"Be brief. ".repeat(300)}` })],
	["renamed oddly", async (room) => { const name = random.pick(["Finance (2)", "a/b", "`x`", "**Bold**", "Name: x", "Ä".repeat(40), "$& $1", "\\", "\u202eabc", "-", "constructor"]); await old.call("POST", `${at(room.id)}/rename`, { displayName: name }); }],
	["a task of odd words", (room) => old.call("POST", `${at(room.id)}/schedules`, { name: random.pick(ODD_TEXTS) || "x", type: "cron", schedule: "0 0 9 * * 1", prompt: `Do ${random.pick(ODD_TEXTS)}`, enabled: true })],
];

const seen = async (on: Computer, room: string) => {
	const threads = await on.call("GET", `${at(room)}/threads`), chats: unknown[] = [];
	for (const each of threads.body?.threads ?? []) { const one = await on.call("GET", `${at(room)}/threads/${each.threadId ?? each.id}`); chats.push(one.status === 200 ? one.body.thread.items : one.status); }
	const notes = await on.call("GET", `${at(room)}/memory/entries`);
	return {
		chats: JSON.stringify(chats),
		notes: JSON.stringify((notes.body?.topics ?? []).map((topic: any) => [topic.name ?? topic.title, topic.entries.map((entry: any) => entry.text)])),
		tasks: JSON.stringify(((await on.call("GET", `${at(room)}/schedules`)).body?.jobs ?? []).map((job: any) => [job.name, job.prompt, job.schedule])),
		instructions: fs.existsSync(path.join(on.rooms, room, "instructions.md")) ? fs.readFileSync(path.join(on.rooms, room, "instructions.md"), "utf8") : "",
	};
};

let made = 0, copies = 0;
const makeRoom = async (): Promise<Room> => {
	made += 1;
	const { agent } = await old.must("POST", "/api/persistent-agents", { displayName: `Room ${made}`, userName: "Anna Example", preferredUserAddress: "Anna" });
	const room = { id: agent.id, name: `Room ${made}`, own: path.join(old.own, `Room ${made}`), dir: path.join(old.rooms, agent.id) };
	await old.must("POST", `${at(room.id)}/memory/entries`, { topic: "Terms", kind: "fact", text: `Payment is due in ${made} days.`, newTopic: true });
	await old.must("PUT", `${at(room.id)}/threads/pi_first_conversation_01`, { state: "active", origin: "launcher", model: { provider: "synthetic", model: "room-model" }, items: [{ kind: "user", id: "q1", text: `Question ${made} ${random.pick(ODD_TEXTS)}`, ts: 1 }] });
	await old.must("POST", `${at(room.id)}/schedules`, { name: `Weekly ${made}`, type: "cron", schedule: "0 0 9 * * 1", prompt: "Write it.", enabled: true });
	put(path.join(room.own, "plan.txt"), `plan ${made}`);
	return room;
};
const purge = async (on: Computer, id: string) => { await on.call("POST", `${at(id)}/purge`, { confirmation: `DELETE ${id} FOREVER`, withOwnFolder: true }); if (fs.existsSync(path.join(on.rooms, id))) fs.rmSync(path.join(on.rooms, id), { recursive: true, force: true }); };

try {
	await old.start();
	await next.start();
	const until = Date.now() + Number(seconds) * 1_000;
	const order = process.env.ONLY ? ODD.filter(([name]) => new RegExp(process.env.ONLY!).test(name)).flatMap((each) => Array.from({ length: Number(process.env.TIMES ?? 1) }, () => each)) : ODD.map((each) => [random.next(), each] as const).sort((a, b) => a[0] - b[0]).map(([, each]) => each);
	for (let round = 0; Date.now() < until && round < order.length; round += 1) {
		const [what, run] = order[round]!;
		const odd = await makeRoom(), plain = await makeRoom();
		try { await run(odd); } catch (error) { console.log(`  --  ${what}: could not be made (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`); }
		const file = path.join(temp, "copy.exxperts");
		const asked = await old.call("POST", "/api/copy/save");
		const planned = (await old.call("GET", "/api/copy/what")).body;
		if (asked.status !== 200) { console.log(`  --  ${what}: no copy is saved: ${asked.status} ${JSON.stringify(asked.body)}`); if (asked.status >= 500) find(`${what}: Save a copy answers ${asked.status}`); await purge(old, odd.id); await purge(old, plain.id); continue; }
		let saved: any;
		try { saved = await old.save(file); } catch (error) { find(`${what}: the copy can't be saved: ${(error as Error).message}`); await purge(old, odd.id); await purge(old, plain.id); continue; }
		copies += 1;
		// What the page names is no find: by its end, with the signs left out that would turn the line.
		const out = saved.staysOut as { rooms: string[]; files: { place: string }[]; more: number }, plainly = (text: string) => text.replace(/[^\p{L}\p{N}.]+/gu, "");
		const named = (place: string) => out.more > 0 || out.files.some((each) => plainly(place).endsWith(plainly(each.place)));
		const missed = saved?.missed ?? 0, looked = await next.send(file);
		if (looked.status !== 200) find(`${what}: the copy the app saved (state ${saved?.state}, missed ${missed}) is refused: ${looked.status} ${JSON.stringify(looked.body)}`);
		else {
			const listed = looked.body.rooms.map((each: any) => each.id);
			for (const room of [odd, plain]) if (!listed.includes(room.id) && !out.rooms.includes(room.name)) find(`${what}: ${room === odd ? "the odd room" : "the other room"} isn't in the copy; last ${JSON.stringify(planned?.leftHere)}`);
			const came = await next.bring(looked.body.id, listed);
			if (came.state !== "done") find(`${what}: the copy the app saved doesn't come in: ${came.state} ${came.error} came ${JSON.stringify(came.came)}`);
			for (const room of [odd, plain]) {
				const its = came.came.find((each: any) => each.id === room.id || each.id.startsWith(`${room.id}-`));
				if (!its) continue;
				const was = await seen(old, room.id), now = await seen(next, its.id);
				for (const part of Object.keys(was) as (keyof typeof was)[]) if (was[part] !== now[part]) find(`${what}: the ${part} of ${room === odd ? "the odd room" : "the other room"} are others: ${was[part]?.slice(0, 200)} -> ${now[part]?.slice(0, 200)}`);
				const folder = path.join(next.own, fs.readdirSync(next.own).find((name) => name === its.name) ?? its.name);
				for (const [label, from, to] of [["own folder", room.own, folder], ["chat files", path.join(room.dir, "files"), path.join(next.rooms, its.id, "files")]] as const) {
					const there = new Map(filesUnder(to)), gone: string[] = [];
					for (const [place, bytes] of filesUnder(from)) if (there.get(place) !== bytes && !named(place)) gone.push(place);
					if (gone.length) find(`${what}: ${gone.length} of the ${label} missing or changed, nothing says so (missed ${missed}, left ${JSON.stringify(planned?.leftHere)}, without ${came.withoutFolder}): ${JSON.stringify(gone.slice(0, 5)).slice(0, 300)}`);
				}
				await purge(next, its.id);
			}
		}
		if (!process.env.KEEP) { await purge(old, odd.id); await purge(old, plain.id); }
		for (const each of [old, next]) if (each.server?.exitCode !== null || each.server?.signalCode) { find(`${what}: a server ended: ${each.output.join("").slice(-800)}`); await each.start(); }
	}
	console.log(`seed ${seed}: ${copies} copies, ${finds.length} finds`);
	for (const line of new Set([...old.output, ...next.output].join("").split("\n").filter((each) => /"level":[56]0|\[copy\]|Error/.test(each)).map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 300)))) console.log("LOG", line);
} finally {
	await old.stop();
	await next.stop();
}
process.exit(0);
