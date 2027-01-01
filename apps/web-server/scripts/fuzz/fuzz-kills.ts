// Ends the server at random moments (as a power cut or a crash would) while notes, files, instructions, scheduled tasks,
// rooms, skills and messages are being saved, starts it again on the same home and looks whether everything it had
// confirmed is still there.
//
//   npx tsx scripts/fuzz/fuzz-kills.ts [seed] [seconds]
//
// What counts as a find: something confirmed that is gone, something confirmed as deleted that is back, a message kept
// twice, a room or list that can't be read, or a server that doesn't start.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { askRoom, chatItems, Window, type Sent } from "./fuzz-chats.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer, type FuzzServer } from "./fuzz-home.js";
import { startFuzzModel, type FuzzModel } from "./fuzz-model.js";
import { seeded, type Random } from "./fuzz-random.js";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What must be found again: the place it is read at, the words, and whether they stand there. `open` while a change is on its way. */
interface Kept { where: string; stands: boolean | "open"; how: string }

export interface KillsRun { kills: number; did: Record<string, number>; finds: string[] }

/** A disk that can be filled up, for fuzz-full-disk.ts. */
export interface Disk { fill(leave: number): void; free(): void }

export async function fuzzKills(server: FuzzServer, model: FuzzModel, seed: string, seconds: number, disk?: Disk): Promise<KillsRun> {
	const finds: string[] = [], did: Record<string, number> = {};
	const kept = new Map<string, Kept>();
	const single = new Map<string, { sure: string; maybe: string[] }>();
	const sent = new Map<string, Sent>();
	const rooms = (JSON.parse((await server.ask("GET", "/api/persistent-agents")).text) as Array<{ id: string }>).slice(0, 4).map(({ id }) => id);
	const until = Date.now() + seconds * 1_000;
	let kills = 0, up = true, count = 0, full = false, lastFull = 0;

	const lane = async (which: number, random: Random): Promise<void> => {
		const room = rooms[which % rooms.length]!;
		const at = `/api/persistent-agents/${room}`;
		const notes: Array<{ id: string; mark: string }> = [], files: Array<{ name: string; mark: string }> = [], jobs: Array<{ id: string; mark: string }> = [];
		/** Asks; true where the server confirmed it, false where it refused, undefined where the answer never came. */
		const change = async (what: string, method: string, route: string, body: unknown): Promise<{ sure: boolean | undefined; text: string }> => {
			did[what] = (did[what] ?? 0) + 1;
			const { status, text } = await server.ask(method, route, body, { timeoutMs: 15_000 });
			// On a full disk a save may fail, but in words for a person.
			if (status >= 500 && (full ? /disk is full/ : /disk is full|could not be saved/).test(text) && (full || Date.now() - lastFull < 2_000)) did["refused, the disk is full"] = (did["refused, the disk is full"] ?? 0) + 1;
			else if (status >= 500 && status !== 503) { const words = `${what}: ${method} answered ${status} ${text.slice(0, 200)}`; if (!finds.includes(words)) finds.push(words); }
			if (status >= 400 && status < 500) { did[`${what}, refused`] = (did[`${what}, refused`] ?? 0) + 1; if (process.env.FUZZ_STORY) console.log("4xx", what, status, text.slice(0, 200)); }
			return { sure: status === 0 || status >= 500 ? undefined : status < 300, text };
		};
		const put = async (what: string, where: string, mark: string, method: string, route: string, body: unknown): Promise<string | undefined> => {
			kept.set(mark, { where, stands: "open", how: what });
			const { sure, text } = await change(what, method, route, body);
			if (sure === true) kept.get(mark)!.stands = true;
			if (sure === false) kept.delete(mark);
			return sure ? text : undefined;
		};
		const take = async (what: string, mark: string, method: string, route: string, body: unknown): Promise<void> => {
			const one = kept.get(mark)!;
			const before = one.stands;
			one.stands = "open"; one.how = what;
			const { sure } = await change(what, method, route, body);
			if (sure === true) one.stands = false;
			if (sure === false) one.stands = before;
		};
		while (up) {
			const mark = `kept${which}x${(count += 1)}end`;
			const what = random.pick(["note", "note", "note", "change a note", "delete a note", "file", "file", "rename a file", "delete a file", "instructions", "task", "delete a task", "room", "skill", "rename the room"]);
			if (what === "note") { const text = await put(what, `${at}/memory/entries`, mark, "POST", `${at}/memory/entries`, { topic: "General", kind: random.pick(["fact", "practice"]), text: `Remember ${mark}`, newTopic: true }); if (text) notes.push({ id: (JSON.parse(text) as { entry: { id: string } }).entry.id, mark }); }
			else if (what === "change a note" && notes.length) {
				const note = notes.splice(random.int(notes.length), 1)[0]!, old = kept.get(note.mark)!;
				kept.set(mark, { where: old.where, stands: "open", how: what }); old.stands = "open"; old.how = what;
				const { sure } = await change(what, "PUT", `${at}/memory/entries/${note.id}`, { topic: "General", kind: "fact", text: `Remember ${mark}` });
				if (sure === true) { kept.get(mark)!.stands = true; old.stands = false; notes.push({ id: note.id, mark }); }
				if (sure === false) { kept.delete(mark); old.stands = true; }
			}
			else if (what === "delete a note" && notes.length) { const note = notes.splice(random.int(notes.length), 1)[0]!; await take(what, note.mark, "DELETE", `${at}/memory/entries/${note.id}`, undefined); }
			else if (what === "file") { const name = `${mark}.txt`; const text = await put(what, `${at}/files`, mark, "POST", `${at}/files`, { filename: name, contentBase64: Buffer.from(mark.repeat(random.pick([1, 200, 40_000]))).toString("base64") }); if (text) files.push({ name, mark }); }
			else if (what === "rename a file" && files.length) {
				const file = files.splice(random.int(files.length), 1)[0]!, old = kept.get(file.mark)!;
				kept.set(mark, { where: old.where, stands: "open", how: what }); old.stands = "open"; old.how = what;
				const { sure } = await change(what, "POST", `${at}/files/${file.name}/rename`, { newName: `${mark}.txt` });
				if (sure === true) { kept.get(mark)!.stands = true; old.stands = false; files.push({ name: `${mark}.txt`, mark }); }
				if (sure === false) { kept.delete(mark); old.stands = true; }
			}
			else if (what === "delete a file" && files.length) { const file = files.splice(random.int(files.length), 1)[0]!; await take(what, file.mark, "POST", `${at}/files/${file.name}/delete`, {}); }
			else if (what === "instructions") { const own = single.get(`${at}/instructions`) ?? { sure: "", maybe: [] }; single.set(`${at}/instructions`, own); own.maybe.push(mark); const { sure } = await change(what, "PUT", `${at}/instructions`, { text: `Say ${mark}` }); if (sure === true) { own.sure = mark; own.maybe = []; } if (sure === false) own.maybe.pop(); }
			else if (what === "task") { const text = await put(what, `${at}/schedules`, mark, "POST", `${at}/schedules`, { name: mark, type: "cron", schedule: "0 30 3 * * 1", prompt: "Look at it.", enabled: true }); if (text) jobs.push({ id: (JSON.parse(text) as { job: { id: string } }).job.id, mark }); }
			else if (what === "delete a task" && jobs.length) { const job = jobs.splice(random.int(jobs.length), 1)[0]!; await take(what, job.mark, "DELETE", `${at}/schedules/${job.id}`, undefined); }
			else if (what === "room" && random.chance(0.3)) await put(what, "/api/persistent-agents", mark, "POST", "/api/persistent-agents", { displayName: `Room ${mark}`, userName: "Sam", archetypeId: "blank" });
			else if (what === "skill") await put(what, "/api/skills", mark, "POST", "/api/skills", { id: mark, displayName: mark, description: "Made up", instructions: "Say hello." });
			await wait(random.pick([0, 0, 5, 40]));
		}
	};
	const chatLane = async (which: number, random: Random): Promise<void> => {
		const room = rooms[which]!;
		const thread = /"activeThreadId":"([^"]+)"/.exec((await server.ask("GET", `/api/persistent-agents/${room}/runtime`)).text)?.[1] ?? "none";
		const window = new Window(server, room, () => thread, sent, finds);
		await window.open();
		while (up) {
			const id = `k${which}_${(count += 1)}`, mark = `said${which}x${count}end`;
			if (window.send({ type: "prompt", id, text: `${mark} what is next?` })) { sent.set(id, { room, mark, how: "prompt", at: Date.now(), on: window }); did.message = (did.message ?? 0) + 1; }
			await wait(random.pick([10, 100, 400, 1_500]));
			if (random.chance(0.2)) window.send({ type: "abort" });
		}
		window.close();
		if (process.env.FUZZ_STORY) for (const line of window.story) if (/"type":"[^"]*(error|notice|refused|warning)/.test(line)) console.log("chat", line.replace(/^\d+ /, ""));
	};

	while (Date.now() < until && finds.length < 12) {
		const random = seeded(`${seed}/kills/${kills}`);
		up = true;
		const lanes = [...[0, 1, 2, 3, 0].map((which, at) => lane(which, seeded(`${seed}/kills/${kills}/${at}`))), ...[0, 1].map((which) => chatLane(which, seeded(`${seed}/kills/${kills}/chat${which}`)))];
		await wait(random.pick([30, 200, 700, 1_500, 2_500]) + random.int(300));
		if (disk) {
			full = true;
			disk.fill(random.pick([0, 0, 4_096, 60_000, 400_000]));
			await wait(random.pick([400, 1_500, 4_000]));
			if (!server.alive()) finds.push(`round ${kills + 1}: the server ended on a full disk\n${server.log().slice(-1_500)}`);
			// Half the time the space comes back while the app runs, as when somebody empties the bin.
			lastFull = Date.now();
			if (random.chance(0.5)) { disk.free(); full = false; await wait(500); }
		}
		up = false;
		const ended = Date.now();
		// Without a kill, what was answered must read right in the running app too.
		const goesOn = disk !== undefined && random.chance(0.4);
		if (!goesOn) await server.kill();
		kills += 1;
		await Promise.all(lanes);
		if (disk) { disk.free(); full = false; }
		if (!goesOn) try { await server.start(); } catch (error) { finds.push(`after kill ${kills} the server doesn't start: ${String(error).slice(0, 600)}`); break; }
		// What the full disk held back lands within seconds of the space coming back.
		if (goesOn) await wait(6_000);
		// Everything confirmed stands, everything confirmed as gone is gone. What was on its way may be either, and is then settled.
		const pages = new Map<string, string>();
		await Promise.all([...new Set([...kept.values()].map(({ where }) => where)), ...single.keys()].map(async (where) => { const { status, text } = await server.ask("GET", where); if (status !== 200) finds.push(`after kill ${kills}: GET ${where} answered ${status} ${text.slice(0, 200)}`); else pages.set(where, text); }));
		for (const [mark, one] of kept) {
			const page = pages.get(one.where);
			if (page === undefined) continue;
			const stands = page.includes(mark);
			if (one.stands !== "open" && one.stands !== stands) finds.push(`after kill ${kills}: ${mark} (${one.how}) was confirmed as ${one.stands ? "saved and is gone" : "gone and is back"} in ${one.where}`);
			if (one.stands === "open" || one.stands !== stands) one.stands = stands;
			if (!stands) kept.delete(mark);
		}
		for (const [where, own] of single) {
			const page = pages.get(where);
			if (page === undefined) continue;
			const now = /\bSay (kept\w+)/.exec(page)?.[1] ?? "";
			if (now !== own.sure && !own.maybe.includes(now)) finds.push(`after kill ${kills}: ${where} says "${now}", confirmed was "${own.sure}"`);
			own.sure = now; own.maybe = [];
		}
		for (const room of rooms.slice(0, 2)) {
			const thread = /"activeThreadId":"([^"]+)"/.exec((await server.ask("GET", `/api/persistent-agents/${room}/runtime`)).text)?.[1] ?? "none";
			const { items, raw } = await chatItems(server, room, thread);
			if (items.length === 0) { finds.push(`after kill ${kills}: the chat of ${room} can't be read: ${raw.slice(0, 200)}`); continue; }
			const said = items.filter(({ kind }) => kind === "user").map((item) => item.text ?? "");
			// One whose AI failed waits as the person's own, not sent, outside the chat.
			let held = "";
			try { held = fs.readFileSync(path.join(server.home, ".exxperts", "app", "personalized-agents", room, "runtime", "held-messages", `${thread}.json`), "utf8"); } catch { /* none */ }
			for (const [id, one] of sent) if (one.room === room) {
				const times = said.filter((words) => words.includes(one.mark)).length;
				if (times > 1) finds.push(`after kill ${kills}: message ${id} stands ${times} times in ${room}`);
				// Not saved yet for want of room: only a kill may take it, never one that stood there a round ago (at 0). One the
				// app went on with was refused or stands there.
				const missing = goesOn ? one.taken || ended - one.at > 3_000 : one.taken && (!disk || one.at === 0);
				if (times === 0 && missing && !one.refused && !held.includes(one.mark)) finds.push(`after kill ${kills}: message ${id} was taken and is gone from ${room}\n${one.on!.story.filter((line) => line.includes(id) || line.includes(one.mark)).slice(0, 6).map((line) => `      ${line}`).join("\n")}`);
				if (times !== 1) sent.delete(id); else { one.taken = true; one.at = 0; }
			}
		}
	}
	model.share = 0;
	if (server.alive()) for (const room of rooms) { const wrong = await askRoom(server, room); if (wrong) finds.push(`${room} no longer answers after ${kills} kills: ${wrong}`); }
	return { kills, did, finds };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	const [seed = "1", seconds = "50"] = process.argv.slice(2);
	const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
	if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
	const model = await startFuzzModel(seed, 0.3);
	const server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-fuzz-kills-${seed}`), model.port));
	const { kills, did, finds } = await fuzzKills(server, model, seed, Number(seconds));
	const left = fs.readdirSync(path.join(server.home, ".exxperts"), { recursive: true }).map(String).filter((file) => /\.tmp|\.upload-|~$/.test(file));
	console.log(`seed ${seed}: ${kills} kills, ${left.length} half-written files left behind`, JSON.stringify(did));
	for (const file of left.slice(0, 8)) console.log("   ", file);
	for (const find of finds) console.log("FIND", find.slice(0, 1_800));
	console.log("--- error lines");
	for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 700)))) console.log(line);
	await server.stop();
	model.close();
	process.exit(0);
}
