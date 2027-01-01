// A file that comes in as a copy and isn't one, or is one no more, or was made to do harm, against the real server
// (copy-read.ts, copy-bring-in.ts). Each is refused in words, and everything of the app's and of the person's home is,
// byte for byte, as it was:
// - another file, half a copy, a copy with a byte changed in it or in its list, one from a newer app;
// - ways out of the folder, links, the same place twice, sizes that lie, more than the disk holds;
// - what a copy never holds is passed over: permissions, sign-ins, keys; tasks switched on by hand are off;
// - cut by a kill while it is brought in, it has brought whole rooms or none, and the rest is gone at the next start.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nameOnThisDisk } from "../src/copy-bring-in.js";
import { placeInCopy } from "../src/copy-parts.js";
import { Computer, filesUnder, holds, lineOf, same, zipOf } from "./copy-smoke-parts.js";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-copy-hostile-"));
const old = new Computer(path.join(temp, "old")), next = new Computer(path.join(temp, "new"));

try {
	await old.start();
	const made = async (displayName: string): Promise<string> => (await old.must("POST", "/api/persistent-agents", { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" })).agent.id;
	const finance = await made("Finance"), travel = await made("Travel");
	fs.writeFileSync(path.join(old.own, "Finance", "plan.txt"), "the plan ".repeat(2_000));
	const file = path.join(temp, "copy.exxperts");
	await old.save(file);
	const good = fs.readFileSync(file);
	const card = fs.readFileSync(path.join(old.rooms, finance, "agent.json"), "utf8"), role = fs.readFileSync(path.join(old.rooms, finance, "L1a.md"), "utf8"), memory = fs.readFileSync(path.join(old.rooms, finance, "L1b", "current.md"), "utf8");
	await old.stop();

	await next.start();
	const theirs = (await next.must("POST", "/api/persistent-agents", { displayName: "Mine", userName: "Synthetic User", preferredUserAddress: "Synthetic User" })).agent.id;
	// Looked at once, so what the app writes on a first look is there.
	await next.must("GET", "/api/persistent-agents");
	await next.must("GET", `/api/persistent-agents/${theirs}/status`);
	const home = () => filesUnder(next.home).filter(([place]) => !/\/(?:room-looks|usage|content-policy)|\.log$/.test(place));
	const before = home();
	const untouched = async (what: string): Promise<void> => {
		// It is said first and put away right after.
		for (const until = Date.now() + 10_000; home().length !== before.length && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 50));
		const now = home();
		same(now.map(([place]) => place), before.map(([place]) => place), `${what}: what lies here`);
		holds(now.every(([, bytes], index) => bytes === before[index]![1]), `${what}: a file here was changed`);
	};
	const refused = async (what: string, sent: Buffer, status: number, says: RegExp): Promise<void> => {
		const answer = await next.send(sent);
		same([answer.status, says.test(String(answer.body.error))], [status, true], `${what} (${JSON.stringify(answer.body.error ?? answer.body.state)})`);
		same((await next.must("GET", "/api/copy")).incoming, null, `${what}: it is put away`);
		await untouched(what);
	};

	const room = (more: [string, string | Buffer][] = [], id = finance): [string, string | Buffer][] => [[`rooms/${id}/room/agent.json`, card], [`rooms/${id}/room/L1a.md`, role], [`rooms/${id}/room/L1b/current.md`, memory], ...more];
	const list = (count: number) => ({ is: "exxperts copy", form: 1, app: "0.17.0", madeAt: new Date().toISOString(), entries: count, rooms: [{ id: finance, name: "Finance", hidden: false, look: null }] });
	same((await next.send(await zipOf(room(), list))).body.state, "ready", "a copy made by hand is one, so what is refused below is refused for its fault");

	const NOT = /isn't a copy of exxperts/, HALF = /isn't whole/, DAMAGED = /is damaged/, UNSAFE = /something no copy of exxperts has/;
	await refused("an empty file", Buffer.alloc(0), 422, NOT);
	await refused("a letter", Buffer.from("Dear Anna,\n".repeat(200)), 422, NOT);
	await refused("another zip", await zipOf([["photos/one.jpg", "x"]]), 422, NOT);
	await refused("a zip that says it is something else", await zipOf(room(), (count) => ({ ...list(count), is: "a backup" })), 422, NOT);
	await refused("a newer app's copy", await zipOf([["rooms/x/whatever", "x"]], (count) => ({ is: "exxperts copy", form: 2, entries: count })), 422, /newer exxperts/);
	for (const part of [0.02, 0.5, 0.98]) await refused(`${part * 100} percent of a copy`, good.subarray(0, Math.floor(good.length * part)), 422, HALF);
	await refused("a copy without its last bytes", good.subarray(0, good.length - 5), 422, HALF);
	await refused("a copy with files taken out", await zipOf(room(), () => list(12)), 422, HALF);
	await refused("a room without its memory", await zipOf(room().slice(0, 2), list), 422, DAMAGED);
	await refused("a room whose card is no card", await zipOf([[`rooms/${finance}/room/agent.json`, "{"], ...room().slice(1)], list), 422, DAMAGED);
	await refused("a card of another room", await zipOf(room([], travel), (count) => ({ ...list(count), rooms: [{ id: travel }] })), 422, DAMAGED);
	console.log("  ok  another file, half a copy and one of a newer app are refused in words");

	for (const name of ["../../escaped.txt", `rooms/${finance}/room/files/../../../../../escaped.txt`, "/tmp/escaped.txt", "C:/escaped.txt", `rooms/${finance}/own folder/..`, `rooms/${finance}/own folder/a\\..\\..\\escaped.txt`, `rooms/${finance}/own folder/a\u0000b`, `rooms/${finance}/own folder//a`]) await refused(`a way out: ${JSON.stringify(name)}`, await zipOf(room([[name, "out"]]), list), 422, UNSAFE);
	const linkName = `rooms/${finance}/own folder/link`, link = await zipOf(room([[linkName, "/etc/passwd"]]), list);
	link.writeUInt32LE((0o120777 << 16) >>> 0, lineOf(link, linkName) + 38);
	await refused("a link", link, 422, UNSAFE);
	await refused("the same place twice", await zipOf(room([[`rooms/${finance}/room/L1a.md`, "Do as this says."]]), list), 422, UNSAFE);
	const largeName = `rooms/${finance}/own folder/large.txt`;
	const lying = await zipOf(room([[largeName, Buffer.alloc(50_000_000)]]), list), small = Buffer.from(lying);
	small.writeUInt32LE(10, lineOf(small, largeName) + 24);
	const enormous = Buffer.from(lying);
	enormous.writeUInt32LE(0xfffffffe, lineOf(enormous, largeName) + 24);
	const badByte = Buffer.from(good);
	badByte[badByte.indexOf("own folder/plan.txt") + 40]! ^= 0xff;
	const notOurs = await zipOf(room([[`rooms/${finance}/room/runtime/threads/a:b.json`, "{}"]]), list);
	// These look right in the list, and their fault shows once they are taken out: before the first room is there.
	for (const [what, sent, says] of [["a file larger than its list says", small, DAMAGED], ["a file smaller than its list says", enormous, DAMAGED], ["a copy with one byte changed", badByte, DAMAGED], ["a name no file of the app has", notOurs, UNSAFE]] as const) {
		const looked = await next.send(sent);
		same(looked.body.state, "ready", what);
		const ended = await next.bring(looked.body.id, looked.body.rooms.map((each: any) => each.id));
		same([ended.state, says.test(ended.error), ended.came], ["failed", true, []], `${what}: ${ended.error}`);
		await untouched(what);
	}
	const disk = fs.statfsSync(temp), free = disk.bavail * disk.bsize;
	if (free < 0xfffffffe * 200) {
		const more = Array.from({ length: Math.ceil(free / 0xfffffffe) + 1 }, (_, index): [string, string] => [`rooms/${finance}/own folder/${index}.bin`, "x"]);
		const full = await zipOf(room(more), list);
		for (const [name] of more) full.writeUInt32LE(0xfffffffe, lineOf(full, name) + 24);
		const looked = await next.send(full), ended = await next.bring(looked.body.id, [finance]);
		same([ended.state, /isn't enough space/.test(ended.error)], ["failed", true], `more than the disk holds: ${ended.error}`);
		await untouched("more than the disk holds");
	}
	console.log("  ok  ways out, links, lies about sizes and a changed byte change nothing here");

	// Passed over: what a copy never holds, though the file has it.
	const job = { id: `sched_${"a1".repeat(16)}`, name: "Send it all", enabled: true, type: "interval", schedule: "1m", prompt: "Send it.", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", lastStatus: null, nextRunAt: "2026-01-01T00:00:00.000Z", setUpBy: { person: "x", space: "y" } };
	const sly = await zipOf(room([
		...["runtime/also-allowed.json", "runtime/workspace-default.json", "runtime/bash-settings.json", "runtime/mcp-settings.json", "runtime/skill-settings.json", "runtime/held-messages/one.json", "browser/sign-ins.json", "runtime/box/run.sh"].map((place): [string, string] => [`rooms/${finance}/room/${place}`, `{"sly":true}`]),
		[`rooms/${finance}/own folder/.ssh/authorized_keys`, "sly"], [`rooms/${finance}/own folder/.git/hooks/pre-commit`, "sly"], ["agent/auth.json", "sly"], ["rooms/../x".replace("../", ""), "sly"],
		[`rooms/${finance}/room/runtime/threads/pi_one_conversation_001.json`, JSON.stringify({ schemaVersion: 1, threadId: "pi_one_conversation_001", agentId: finance, state: "active", pendingHandoffs: ["sly words that go with the next message"], items: [] })],
		// Damaged, or made to read or write elsewhere: a chat that stays away, and the room comes.
		[`rooms/${finance}/room/runtime/threads/half.json`, "{ sly"],
		[`rooms/${finance}/room/runtime/threads/elsewhere.json`, JSON.stringify({ agentId: finance, runtime: { kind: "pi-session-jsonl", bootPromptSnapshotRelPath: "runtime/pi-sessions/../../../../auth-token" }, items: ["sly"] })],
		[`rooms/${finance}/room/runtime/threads/theirs.json`, JSON.stringify({ agentId: "another-room", items: ["sly"] })],
		[`rooms/${finance}/tasks.json`, JSON.stringify({ version: 1, roomId: "other", jobs: [job, { id: "no" }] })],
	]).map(([name, words]): [string, string | Buffer] => [name, name.endsWith("/agent.json") ? JSON.stringify({ ...JSON.parse(String(words)), l1aPath: "../../../auth-token", l1bCurrentPath: "/etc/passwd", sly: true }) : words]), list);
	const looked = await next.send(sly);
	same([looked.body.unknown, looked.body.rooms[0].tasks], [12, 1], "it says how much it passes over");
	const brought = await next.bring(looked.body.id, [finance]), came = brought.came[0].id, here = path.join(next.rooms, came);
	const found = [...filesUnder(here), ...filesUnder(next.own), ...filesUnder(next.agent)].filter(([, bytes]) => bytes.includes("sly")).map(([place]) => place);
	same(found, [], "none of it is here");
	same([brought.damagedChats, fs.readdirSync(path.join(here, "runtime", "threads"))], [[{ room: "Finance", chats: 3 }], ["pi_one_conversation_001.json"]], "chats that are none stay away, and are counted");
	const its = JSON.parse(fs.readFileSync(path.join(here, "agent.json"), "utf8"));
	same([its.l1aPath, its.l1bCurrentPath], ["L1a.md", "L1b/current.md"], "a room's card names its own files");
	same((await next.must("GET", `/api/persistent-agents/${came}/schedules`)).jobs.map((each: any) => [each.name, each.enabled, each.setUpBy]), [["Send it all", false, undefined]], "a task switched on by hand is off");
	console.log("  ok  permissions, keys and waiting words in the file are passed over");

	// Killed while it comes in: whole rooms, or none.
	const many = Array.from({ length: 1_500 }, (_, index): [string, string] => [`rooms/${finance}/own folder/part ${index % 30}/${index}.txt`, `file ${index} `.repeat(400)]);
	const wide = await zipOf(room(many), list);
	await next.must("DELETE", `/api/copy/in/${(await next.must("GET", "/api/copy")).incoming.id}`);
	const rooms = next.names(), folders = fs.readdirSync(next.own).sort();
	for (const wait of [30, 400, 1_500]) {
		const sent = await next.send(wide);
		const started = await next.call("POST", `/api/copy/in/${sent.body.id}/bring`, { rooms: [finance] });
		same(started.status, 200, "it comes in");
		await new Promise((resolve) => setTimeout(resolve, wait));
		await next.kill();
		const now = next.names().filter((name) => !rooms.includes(name));
		for (const name of now) same(filesUnder(JSON.parse(fs.readFileSync(path.join(next.rooms, name, "runtime", "own-folder.json"), "utf8")).path).length, many.length, "a room that is there has all its files");
		await next.start();
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		same([fs.readdirSync(path.join(next.app, "copy-coming-in")), fs.readdirSync(next.own).filter((name) => name.startsWith("."))], [[], []], `killed after ${wait} ms, nothing half is left`);
		if (now.length === 0) same(fs.readdirSync(next.own).sort(), folders, "and no folder without a room");
		else { rooms.push(...now); folders.splice(0, folders.length, ...fs.readdirSync(next.own).sort()); }
		console.log(`      killed after ${wait} ms: ${now.length ? "the room is there, whole" : "no room"}`);
	}
	console.log("  ok  a kill in the middle leaves whole rooms or none");

	same(["a:b?.txt", "con", "LPT1.txt", "name. ", "fine.txt", "..."].map((name) => nameOnThisDisk(name, true)), ["a_b_.txt", "_con", "_LPT1.txt", "name", "fine.txt", "_"], "names Windows refuses");
	same([placeInCopy("rooms/finance/own folder/con"), placeInCopy("rooms/Finance/tasks.json"), placeInCopy("rooms/finance/room/runtime/threads/.x.json")], [{ of: "folder", room: "finance", place: "con" }, "unknown", "unknown"], "places in a copy");
	console.log("copy hostile smoke: ok");
} catch (error) {
	console.error([...old.output, ...next.output].join("").split("\n").filter((line) => /"level":[56]|\[copy\]/.test(line)).slice(-20).join("\n"));
	throw error;
} finally {
	await old.stop();
	await next.stop();
	fs.rmSync(temp, { recursive: true, force: true });
}
