// A copy of every room, from one computer to another (copy-save.ts, copy-bring-in.ts), on two real servers:
// - rooms come over with their memory, files, own folder, door and tasks, whole and byte for byte;
// - no sign-in, key or permission is in the file, whatever its name, and a room starts here as a new one may;
// - it is called saved only once the desktop app says that its file lies where the person chose;
// - tasks are off and stay off after a restart; a room kept from phones still is;
// - a room that is here is never written over: the same one is told, another of its name comes beside it;
// - one file no computer takes back stays out of a copy and is named, and the rooms come without it;
// - what a stop leaves behind is gone at the next start;
// - every file a room keeps is on one list or the other, so a new one is decided about.
// Offline, no model is called.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { roomPartGoes, STAYS_HERE } from "../src/copy-parts.js";
import { type Found, walk } from "../src/copy-save.js";
import { classifyRemoteRoute } from "../src/remote-route-policy.js";
import { Computer, filesUnder, holds, same, zipOf } from "./copy-smoke-parts.js";
import { authedFetch } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-copy-rooms-"));
const old = new Computer(path.join(temp, "old")), next = new Computer(path.join(temp, "new"));
const write = (file: string, text: string | Buffer): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const b64 = (text: string) => Buffer.from(text).toString("base64");
const at = (room: string) => `/api/persistent-agents/${room}`;
const newRoom = async (on: Computer, displayName: string): Promise<string> => (await on.must("POST", "/api/persistent-agents", { displayName, userName: "Rossi, Anna", preferredUserAddress: "Anna" })).agent.id;
const zipWords = async (file: string, under: string): Promise<string[][]> => Promise.all(Object.values((await JSZip.loadAsync(fs.readFileSync(file))).files).filter(({ name }) => name.startsWith(under)).map(async (entry) => [entry.name.slice(under.length), await entry.async("string")])).then((all) => all.sort());
const SECRET = "KEEP-ME-HERE";
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

try {
	await old.start();
	const finance = await newRoom(old, "Finance"), travel = await newRoom(old, "Travel"), closed = await newRoom(old, "Old project");
	await old.must("POST", `${at(finance)}/memory/entries`, { topic: "Terms", kind: "fact", text: "Payment terms are 30 days net.", newTopic: true });
	await old.must("POST", `${at(finance)}/files`, { filename: "Bericht März.txt", contentBase64: b64("Umsatz: 12") });
	await old.must("PUT", `${at(finance)}/threads/pi_first_conversation_01`, { state: "active", origin: "launcher", model: { provider: "synthetic", model: "room-model" }, items: [{ kind: "user", id: "q1", text: "How was March?", ts: 1 }] });
	await old.must("POST", `${at(finance)}/schedules`, { name: "Weekly summary", type: "cron", schedule: "0 0 9 * * 1", prompt: "Write the weekly summary.", enabled: true });
	await old.must("POST", `${at(finance)}/schedules`, { name: "Every ten minutes", type: "interval", schedule: "10m", prompt: "Look at the figures.", enabled: true });
	const look = (await old.must("POST", `${at(finance)}/look`, { look: { colour: "#1d8a57", sign: { is: "picture", at: "" } }, picture: `data:image/png;base64,${PNG}` })).look;
	await old.must("POST", `${at(closed)}/archive`, { confirmation: `DELETE ${closed}` });
	fs.writeFileSync(path.join(old.app, "remote-room-exposure.json"), JSON.stringify({ hidden: [travel] }));
	const TERMS = "Payment terms are 30 days net.", noteOf = async (on: Computer, id: string) => (await on.must("GET", `${at(id)}/memory/entries`)).topics.flatMap((topic: any) => topic.entries).find((entry: any) => entry.text.includes(TERMS));
	const given = await noteOf(old, finance);
	await old.must("PUT", "/api/settings/instructions", { text: `Answer in German.\n- ${TERMS}`, given: { room: finance, note: given.id, words: TERMS } });
	const forAll = fs.readFileSync(path.join(old.app, "instructions.md"), "utf8");
	holds(forAll.includes(TERMS) && fs.existsSync(path.join(old.app, "all-rooms-notes.json")), "a note was given to all rooms");
	// What must stay: sign-ins, permissions, the room's browser, keys in its folder.
	const room = path.join(old.rooms, finance), own = path.join(old.own, "Finance");
	// What a room of an earlier build may still have, and nothing reads any more: it opens and comes in as every other, its instructions with it.
	const INSTRUCTIONS = "Name the month first.", leftovers = ["given-setup.json", "setup-versions.json", "start-form.json"];
	await old.must("PUT", `${at(finance)}/instructions`, { text: INSTRUCTIONS });
	for (const name of [...leftovers, "given-skills.json"]) write(path.join(room, "runtime", name), JSON.stringify({ schemaVersion: 1, title: "Plan a month", questions: ["Which month?"], versions: [{ instructions: "Before.", form: null, at: 1, by: "person" }], connectors: [{ name: "Mail" }], tasks: [], skills: [] }));
	const { status: openedAs, startForm } = await old.must("GET", `${at(finance)}/status`);
	same([openedAs, startForm, (await old.must("GET", `${at(finance)}/instructions`)).instructions.text], ["ready", undefined, INSTRUCTIONS], "such a room opens as every other");
	holds(fs.existsSync(own), "the room has a folder of its own");
	for (const file of [path.join(old.agent, "auth.json"), path.join(old.agent, "mcp.json"), path.join(old.app, "auth-token"), path.join(room, "browser", "state", "Cookies"), path.join(room, "browser", "sign-ins.json"), path.join(room, "runtime", "also-allowed.json"),
		path.join(room, "runtime", "held-messages", "one.json"), path.join(room, "runtime", "some-new-thing.json"), path.join(own, ".env"), path.join(own, "prod.env"), path.join(own, "server.pem"), path.join(own, "server.key"), path.join(own, "deploy", ".npmrc"), path.join(own, ".ssh", "config"), path.join(own, ".git", "config"), path.join(own, "node_modules", "left-pad", "index.js")]) write(file, JSON.stringify({ token: SECRET }));
	const mcp = path.join(room, "runtime", "mcp-settings.json");
	fs.writeFileSync(mcp, JSON.stringify({ ...JSON.parse(fs.readFileSync(mcp, "utf8")), grantedConnectors: ["team-wiki"] }));
	// Tasks that wait for a file or a mail name this computer's folders and accounts.
	for (const [name, count] of [["folder-waits.json", 2], ["mail-waits.json", 1]] as const) write(path.join(room, "runtime", name), JSON.stringify({ version: 1, waits: Array.from({ length: count }, (_, at) => ({ id: `wait-${at}`, name: "New invoice", paused: true })) }));
	write(path.join(own, "Quartal 1", "Zahlen.csv"), "a;b\n1;2\n");
	write(path.join(own, "run.sh"), "#!/bin/sh\necho hi\n"); // portability-ok: a file that is copied, never run
	fs.chmodSync(path.join(own, "run.sh"), 0o755);
	// A Keynote deck has a key's name, and is no key.
	fs.writeFileSync(path.join(own, "Vortrag.key"), await zipOf([["Index/Slide.iwa", "slide"]]));
	const large = Buffer.alloc(3_000_000, "0123456789abcdef-");
	write(path.join(own, "large.bin"), large);
	write(path.join(temp, "outside.txt"), SECRET);
	fs.symlinkSync(path.join(temp, "outside.txt"), path.join(own, "link.txt"));
	await old.stop();
	await old.start();
	fs.writeFileSync(path.join(room, "browser", "sign-ins.json"), SECRET);
	// Home's chat, with an answer from two rooms and one asked side by side.
	const homeChat = (paid: string, stayed: string) => ({ schemaVersion: 1, chatId: "first", version: 4, rooms: [paid, travel], exchanges: [
		{ id: "one", question: `What is open in ${finance}?`, askedAt: 1, state: "answered", answer: `Two bills in ${finance}.`, sources: [paid, travel, stayed], marks: [{ at: 9, room: paid }], provider: "fake" },
		{ id: "two", question: "And who pays?", askedAt: 2, sideBySide: true, state: "answered", answer: "Both.", sources: [paid, travel], provider: "", table: { seats: [{ roomId: paid, name: "Finance", state: "answered", text: "We do." }, { roomId: travel, name: "Travel", state: "answered", text: "" }], comparing: "done", summary: { short: "Finance pays.", agree: [], differ: [], alone: [{ text: "It pays.", said: [{ roomId: paid, words: "We do." }] }], silent: [travel] } } },
	] });
	write(path.join(old.app, "ask-your-rooms", "chat.json"), JSON.stringify(homeChat(finance, "tax-2")));

	const what = await old.must("GET", "/api/copy/what");
	same(what.rooms.map((each: any) => [each.name, each.notes, each.files, each.tasks, each.folderFiles, each.archived]).sort(), [["Finance", 1, 1, 2, 4, false], ["Old project", 0, 0, 0, 0, true], ["Travel", 0, 0, 0, 0, false]], "what a copy would hold");
	same(what.leftHere, { keys: 6, madeAgain: 2, links: 1, otherFolders: 0, waits: 3 }, "and what stays: files of the rooms' folders, and the tasks that wait for a file or a mail");
	const file = path.join(temp, "copy.exxperts");
	const saved = await old.save(file);
	same([saved.state, saved.missed, saved.size], ["sent", 0, fs.statSync(file).size], "all of it was sent");
	const last = async () => { const { rooms, size, kept } = (await old.must("GET", "/api/copy")).last; return [rooms, size, kept]; };
	same(await last(), [3, saved.size, false], "and the page can say when, not that a file was kept, which a browser tells nobody");
	const zip = await JSZip.loadAsync(fs.readFileSync(file), { checkCRC32: true }), names = Object.keys(zip.files);
	for (const name of names) holds(!(await zip.files[name]!.async("nodebuffer")).includes(SECRET), `${name} holds what must stay here`);
	holds(names.includes("Read me.txt") && names.at(-1) === "contents.json", "any program can open it, and its list comes last");
	same(names.filter((name) => /browser|mcp-settings|bash-settings|also-allowed|own-folder|held-messages|-waits|some-new-thing|workspace/.test(name)), [], "nothing a room may do, and nothing nobody decided about");
	const again = await old.must("POST", "/api/copy/save");
	same([(await authedFetch(`${old.base}/api/copy/save/${again.id}`, { method: "HEAD" })).status, (await authedFetch(`${old.base}/api/copy/save/${"x".repeat(36)}`)).status], [404, 410], "a copy is fetched by the page that asked");
	const cut = new AbortController(), begun = await authedFetch(`${old.base}/api/copy/save/${again.id}`, { signal: cut.signal });
	same(begun.status, 200, "and once");
	cut.abort();
	await waitEvery(50)(async () => (await old.must("GET", "/api/copy")).saving.state === "stopped", "a download given up is seen", 10_000);
	console.log("  ok  a copy holds the rooms and their files, and no key, sign-in, permission or link");

	// In the desktop app all of it is sent while the save window is still open, and only the app knows what its person pressed there.
	const lastFile = path.join(old.app, "last-copy.json"), madeBefore = fs.readFileSync(lastFile, "utf8"), state = async () => (await old.must("GET", "/api/copy")).saving.state;
	const handOver = async (): Promise<{ id: string; size: number }> => { const now = await old.save(path.join(temp, "told.exxperts"), true); same([now.state, now.told], ["sent", true], "handed over"); return now; };
	const ended = async (id: string, how: string): Promise<{ status: number; body: any }> => await old.call("POST", `/api/copy/save/${id}/ended`, { how });
	const cancelled = await handOver();
	same([await state(), fs.readFileSync(lastFile, "utf8") === madeBefore], ["sent", true], "nothing is said to be saved while the window is open");
	same([(await ended(cancelled.id, "cancelled")).body, await state()], [{ known: true }, "cancelled"], "Cancel");
	const full = await handOver();
	same([(await ended(full.id, "interrupted")).body, await state()], [{ known: true }, "failed"], "a disk that is full");
	same([(await ended(cancelled.id, "completed")).body, (await ended("x".repeat(36), "completed")).body, (await ended(full.id, "done")).status], [{ known: false }, { known: false }, 400], "nothing else makes one saved");
	// The app ended with the window open: the next start knows of no copy but the one before.
	await handOver();
	await old.stop();
	await old.start();
	same([(await old.must("GET", "/api/copy")).saving, fs.readFileSync(lastFile, "utf8") === madeBefore], [null, true], "after a start");
	// A second one asked for while the first waits: each is its own.
	const one = await handOver(), another = await handOver();
	same([(await ended(one.id, "completed")).body, await state(), await last()], [{ known: true }, "sent", [3, one.size, true]], "the first is kept while the second waits");
	same([(await ended(another.id, "completed")).body, await state(), await last()], [{ known: true }, "saved", [3, another.size, true]], "then the second");
	console.log("  ok  with the desktop app a copy is saved once its file is there, not before and not on Cancel");

	// The other computer has a room called Finance already, made there.
	await next.start();
	const theirs = await newRoom(next, "Finance");
	// The mark that nobody has heard yet that it was made goes by itself, a moment after.
	const asItIs = () => filesUnder(path.join(next.rooms, theirs)).filter(([place]) => place !== "runtime/create-unanswered.json"), before = asItIs();
	const looked = (await next.send(file)).body;
	same([looked.state, looked.shared, looked.unknown], ["ready", ["all-rooms/instructions.md", "all-rooms/ask-your-rooms.json"], 0], "what is in it is shown first");
	same(looked.rooms.map((each: any) => [each.name, each.becomes, each.here, each.notes, each.files, each.folderFiles, each.tasks]).sort(), [["Finance", "Finance (2)", null, 1, 1, 4, 2], ["Old project", null, null, 0, 0, 0, 0], ["Travel", null, null, 0, 0, 0, 0]], "with its rooms as they will be");
	same(next.names(), [theirs], "and nothing is here yet");
	const came = await next.bring(looked.id, looked.rooms.map((each: any) => each.id), true);
	same([came.state, came.error, came.came.map((each: any) => each.name).sort()], ["done", null, ["Finance (2)", "Old project", "Travel"]], "they come in");
	same(asItIs(), before, "the room that was here is as it was");
	const id = came.came.find((each: any) => each.name === "Finance (2)").id, here = path.join(next.rooms, id);
	holds(id !== theirs && id.startsWith("finance"), "it has an id of its own");
	const card = JSON.parse(fs.readFileSync(path.join(here, "agent.json"), "utf8")), was = JSON.parse(fs.readFileSync(path.join(room, "agent.json"), "utf8"));
	same([card.id, card.agentId, card.displayName, card.createdAt, card.user], [id, id, "Finance (2)", was.createdAt, was.user], "its card");
	const memory = fs.readFileSync(path.join(here, "L1b", "current.md"), "utf8"), role = fs.readFileSync(path.join(here, "L1a.md"), "utf8");
	holds(memory.includes("Payment terms are 30 days net.") && memory.includes(`Persistent agent id: ${id}`) && memory.includes("Agent display name: Finance (2)"), "its memory, under its new name");
	holds(role.includes(`\`${id}\``) && role.startsWith("# Finance (2) Constitution") && role.includes("You are **Finance (2)**"), "and what it is told of itself");
	holds(JSON.stringify(await next.must("GET", `${at(id)}/memory/entries`)).includes("Payment terms are 30 days net."), "the app reads its memory");
	same((await next.must("GET", `${at(id)}/threads/pi_first_conversation_01`)).thread.items.map((item: any) => item.text), ["How was March?"], "and its chat");
	same((await next.must("GET", `${at(id)}/status`)).look, look, "its door, picture and all");
	same([(await next.must("GET", `${at(id)}/instructions`)).instructions.text, ...leftovers.map((name) => fs.existsSync(path.join(here, "runtime", name)))], [INSTRUCTIONS, true, true, true], "and its instructions, beside what nothing reads any more");
	same(fs.readFileSync(path.join(here, "files", "Bericht März.txt"), "utf8"), "Umsatz: 12", "a chat's file");
	const folder = path.join(next.own, "Finance (2)");
	same(filesUnder(folder).map(([place]) => place), ["Quartal 1/Zahlen.csv", "Vortrag.key", "large.bin", "run.sh"], "its folder's files, beside the other room's");
	holds(fs.readFileSync(path.join(folder, "large.bin")).equals(large), "byte for byte");
	if (process.platform !== "win32") same([fs.statSync(path.join(folder, "run.sh")).mode & 0o777, fs.statSync(path.join(here, "agent.json")).mode & 0o777], [0o600, 0o600], "nothing in it is a program");
	same(fs.readdirSync(next.own).filter((name) => name.startsWith(".")), [], "and nothing is left over beside it");
	same(JSON.parse(fs.readFileSync(path.join(here, "runtime", "mcp-settings.json"), "utf8")).grantedConnectors, [], "no connected app is allowed");
	same(JSON.parse(fs.readFileSync(path.join(here, "runtime", "workspace-default.json"), "utf8")).roots.map((root: any) => [root.path, root.source]), [[folder, "own"]], "it works in its folder here");
	holds(!fs.existsSync(path.join(here, "browser")), "its browser is signed in nowhere");
	const tasks = (await next.must("GET", `${at(id)}/schedules`)).jobs;
	same(tasks.map((job: any) => [job.name, job.enabled]), [["Weekly summary", false], ["Every ten minutes", false]], "its tasks are off");
	same(came.came.find((each: any) => each.id === id).tasks.map((task: any) => task.name), ["Weekly summary", "Every ten minutes"], "and named, to be turned on");
	same(JSON.parse(fs.readFileSync(path.join(next.app, "remote-room-exposure.json"), "utf8")).hidden, [travel], "a room kept from phones still is");
	same(fs.readFileSync(path.join(next.app, "instructions.md"), "utf8"), forAll, "what holds for all rooms, where there was none");
	same(JSON.parse(fs.readFileSync(path.join(next.app, "ask-your-rooms", "chat.json"), "utf8")), homeChat(id, "not here: tax-2"), "Home's chat names the rooms that came, not the one that was here, nor one that gets the id of a room left behind");
	const there = await noteOf(next, id);
	same((await next.must("GET", `${at(id)}/memory/entries`)).inAllRooms, { [there.id]: TERMS }, "the line that came from a note still follows it, in its room's new place");
	await next.must("DELETE", `${at(id)}/memory/entries/${there.id}`);
	holds(!fs.readFileSync(path.join(next.app, "instructions.md"), "utf8").includes(TERMS), "forgotten here, no room is told it any more");
	await next.must("POST", `${at(id)}/memory/archive/${there.id}/restore`);
	holds(fs.readFileSync(path.join(next.app, "instructions.md"), "utf8").includes(TERMS), "and put back, all are again");
	same(fs.readdirSync(path.join(next.app, "copy-coming-in")), [], "the file itself is gone again");
	console.log("  ok  the rooms are on the other computer, beside the one that was there, with their tasks off");

	// Once more: they are here already, and only come again beside themselves, where asked.
	const second = (await next.send(file)).body;
	same(second.rooms.map((each: any) => [each.name, each.here]).sort(), [["Finance", "Finance (2)"], ["Old project", "Old project"], ["Travel", "Travel"]], "it says which are here");
	same(second.shared, [], "and offers nothing that would replace something");
	same([(await next.call("POST", `/api/copy/in/${second.id}/bring`, { rooms: ["no-such-room"] })).status, (await next.call("POST", `/api/copy/in/other/bring`, { rooms: [travel] })).status], [400, 410], "a choice of nothing");
	const unchanged = filesUnder(path.join(next.rooms, travel));
	const beside = await next.bring(second.id, [travel]);
	same(beside.came.map((each: any) => each.name), ["Travel (2)"], "asked for, it comes beside itself");
	same(filesUnder(path.join(next.rooms, travel)), unchanged, "and changes nothing");
	const third = (await next.send(file)).body;
	same([(await next.must("DELETE", `/api/copy/in/${third.id}`)).gone, (await next.must("GET", "/api/copy")).incoming, fs.readdirSync(path.join(next.app, "copy-coming-in"))], [true, null, []], "put away, the file is gone");
	console.log("  ok  the same rooms are told, and never written over");

	// A new room may be called "#1 Sales", though none can be renamed to that: it comes in without the start, and no other room stays behind for it.
	const numbered = new Computer(path.join(temp, "numbered")), other = new Computer(path.join(temp, "other"));
	try {
		await numbered.start();
		for (const name of ["#1 Sales", "Legal", "<!-- Notes", "##"]) await newRoom(numbered, name);
		const archived = await newRoom(numbered, "#2 Sales");
		await numbered.must("POST", `${at(archived)}/archive`, { confirmation: `DELETE ${archived}` });
		await numbered.save(path.join(temp, "numbered.exxperts"));
		await other.start();
		await newRoom(other, "Legal");
		const all = (await other.send(path.join(temp, "numbered.exxperts"))).body;
		same(all.rooms?.map((each: any) => [each.name, each.becomes]).sort(), [["##", "Room"], ["#1 Sales", "1 Sales"], ["#2 Sales", "2 Sales"], ["<!-- Notes", "Notes"], ["Legal", "Legal (2)"]], `each is offered, under a name it may have here (${all.error ?? ""})`);
		const in2 = await other.bring(all.id, all.rooms.map((each: any) => each.id));
		same(in2.came.map((each: any) => each.name).sort(), ["1 Sales", "2 Sales", "Legal (2)", "Notes", "Room"], "and all come in");
		const sales = path.join(other.rooms, in2.came.find((each: any) => each.name === "1 Sales").id), told = ["agent.json", "L1a.md", path.join("L1b", "current.md")].map((place) => fs.readFileSync(path.join(sales, place), "utf8"));
		holds(told.every((text) => text.includes("1 Sales") && !text.includes("#1 Sales")) && told[1]!.startsWith("# 1 Sales Constitution"), "its own texts call it that too");
		// What the disk doesn't give is in no copy, which says so.
		const own = path.join(numbered.own, "Legal");
		write(path.join(own, "closed", "a.txt"), "a");
		write(path.join(own, "open", "b.txt"), "b");
		const list = fs.promises.readdir, found: Found[] = [];
		const unread: string[] = [], look = fs.promises.lstat;
		(fs.promises as any).readdir = async (folder: string, ...rest: unknown[]) => {
			if (path.basename(folder) === "closed") throw Object.assign(new Error("not allowed"), { code: "EACCES" });
			return (list as any)(folder, ...rest);
		};
		(fs.promises as any).lstat = async (file: string, ...rest: unknown[]) => {
			if (path.basename(file) === "c.txt") throw Object.assign(new Error("not allowed"), { code: "EACCES" });
			return (look as any)(file, ...rest);
		};
		write(path.join(own, "open", "c.txt"), "c");
		try {
			await walk(own, "", () => true, () => {}, found, { unread: (place) => unread.push(place) });
		} finally {
			Object.assign(fs.promises, { readdir: list, lstat: look });
		}
		same([found.map(({ place }) => place), unread.sort()], [["open/b.txt"], ["closed/", "open/c.txt"]], "a folder and a file that can't be read are named");
		fs.writeFileSync(path.join(numbered.rooms, "legal", "agent.json"), "{ cut");
		const partly = await numbered.save(path.join(temp, "partly.exxperts"));
		same([partly.state, partly.rooms, partly.staysOut.rooms], ["sent", 4, ["legal"]], "a room that can't be read is named, and the others are saved");
	} finally {
		await numbered.stop();
		await other.stop();
	}
	console.log("  ok  a room whose name starts with # comes in, and the others with it");

	// What the disk doesn't give for a moment is there all the same: no copy is made without it and called one. A folder under a file's name stands in for a file that can't be read, also for an administrator.
	const shaky = new Computer(path.join(temp, "shaky")), closedNow = path.join(temp, "closed now");
	try {
		await shaky.start({ NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${new URL("./unreadable-folder-preload.mjs", import.meta.url).href}`.trim(), UNREADABLE_WHILE: closedNow, UNREADABLE_FOLDER: shaky.rooms });
		const asked = async () => { const { status, body } = await shaky.call("POST", "/api/copy/save"); return [status, body.error ?? body.state]; };
		same(await asked(), [409, "There are no rooms to copy yet."], "none is there yet");
		const garden = await newRoom(shaky, "Garden"), dir = path.join(shaky.rooms, garden), chat = path.join(dir, "runtime", "threads", "pi_one_conversation_001.json"), plan = path.join(shaky.own, "Garden", "plan.txt");
		await shaky.must("POST", `${at(garden)}/look`, { look: { colour: "#1d8a57", sign: { is: "picture", at: "" } }, picture: `data:image/png;base64,${PNG}` });
		write(chat, JSON.stringify({ schemaVersion: 1, threadId: "pi_one_conversation_001", agentId: garden, state: "active", items: [] }));
		write(plan, "beans");
		write(path.join(shaky.app, "saved-prompts.json"), JSON.stringify({ prompts: [] }));
		write(closedNow, "");
		same(await asked(), [409, "Your rooms can't be read right now, so no copy was made. Try again in a moment."], "the rooms' folder");
		fs.rmSync(closedNow);
		const without = async (file: string, during: () => Promise<void>): Promise<void> => {
			fs.renameSync(file, `${file}.aside`);
			fs.mkdirSync(file);
			try { await during(); } finally { fs.rmdirSync(file); fs.renameSync(`${file}.aside`, file); }
		};
		const inGarden = (name: string) => [409, `Not everything in ${name} can be read right now, so no copy was made. Try again in a moment.`];
		await without(path.join(dir, "agent.json"), async () => same(await asked(), inGarden(garden), "a room's card"));
		await without(path.join(dir, "runtime", "own-folder.json"), async () => same(await asked(), inGarden("Garden"), "where its own folder is"));
		await without(path.join(shaky.app, "room-pictures", `${garden}.png`), async () => same(await asked(), inGarden("Garden"), "its picture"));
		await without(path.join(shaky.app, "saved-prompts.json"), async () => same(await asked(), [409, "What belongs to all rooms can't be read right now, so no copy was made. Try again in a moment."], "the saved prompts"));
		// Closed only once the copy is under way.
		const fetched = async (id: string) => { try { await (await authedFetch(`${shaky.base}/api/copy/save/${id}`)).arrayBuffer(); return "whole"; } catch { return "broken off"; } };
		const first = await shaky.must("POST", "/api/copy/save");
		await without(chat, async () => same([await fetched(first.id), (await shaky.must("GET", "/api/copy")).saving.state, (await shaky.must("GET", "/api/copy")).last], ["broken off", "failed", null], "a chat: there is no copy without it"));
		const second = await shaky.must("POST", "/api/copy/save");
		await without(plan, async () => { const how = await fetched(second.id), { saving } = await shaky.must("GET", "/api/copy"); same([how, saving.state, saving.missed, saving.staysOut.files], ["whole", "sent", 1, [{ room: "Garden", place: "plan.txt" }]], "a file of the person's is named"); });
		const third = await shaky.must("POST", "/api/copy/save");
		fs.rmSync(chat);
		same([await fetched(third.id), (await shaky.must("GET", "/api/copy")).saving.staysOut.files], ["whole", []], "a chat deleted meanwhile is missed by nobody");
	} finally {
		await shaky.stop();
	}
	console.log("  ok  what can't be read for a moment is never left out without a word");

	// Killed with a file on the disk: gone at the next start. Rooms are all there, and the tasks are still off.
	await next.send(file);
	write(path.join(next.own, ".coming-in-x", "0", "half.txt"), "half");
	holds(fs.readdirSync(path.join(next.app, "copy-coming-in")).length === 1, "it lies there until the person says");
	await next.kill();
	const rooms = next.names();
	await next.start();
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	same([fs.readdirSync(path.join(next.app, "copy-coming-in")), fs.existsSync(path.join(next.own, ".coming-in-x")), next.names()], [[], false, rooms], "a stop leaves nothing behind");
	same((await next.must("GET", `${at(id)}/schedules`)).jobs.map((job: any) => job.enabled), [false, false], "the tasks are off after a start too");
	console.log("  ok  a stop leaves no half room and no file");

	// Files that other programs left or a disk broke: each would have the whole copy refused where it is brought in.
	same(what.staysOut, { rooms: [], files: [], more: 0 }, "nothing stayed out of the first copy");
	const chats = path.join(room, "runtime", "threads"), anyName = process.platform !== "win32";
	write(path.join(chats, "pi_x (conflicted copy 2026-12-01).json"), "{}");
	write(path.join(chats, "pi_half_conversation_01.json"), "{\"schemaVersion\":1,\"thr");
	write(path.join(old.app, "saved-prompts.json"), "[");
	if (anyName) for (const odd of [path.join(own, "two\nlines.txt"), path.join(own, "Icon\r"), path.join(room, "L1b", "Icon\r"), path.join(room, "files", "Icon\r")]) write(odd, "odd");
	// Bytes that are no letters, which only Linux keeps in a name.
	const noLetters = process.platform === "linux";
	if (noLetters) fs.writeFileSync(Buffer.concat([Buffer.from(`${own}/M`), Buffer.from([0xe4]), Buffer.from("rz.txt")]), "odd");
	fs.rmSync(path.join(old.rooms, travel, "L1a.md"));
	const odd = await old.save(path.join(temp, "odd.exxperts"));
	same([odd.state, odd.rooms, odd.staysOut.rooms, odd.staysOut.files.map((each: any) => [each.room, each.place]).sort(), odd.staysOut.more], ["sent", 2, ["Travel"], [[null, "saved-prompts.json"], ["Finance", "runtime/threads/pi_x (conflicted copy 2026-12-01).json"], ...(noLetters ? [["Finance", "M\ufffdrz.txt"]] : [])].sort(), 0], "what stays out is named");
	const oddLooked = (await next.send(path.join(temp, "odd.exxperts"))).body;
	same([oddLooked.state, oddLooked.rooms?.map((each: any) => each.name).sort()], ["ready", ["Finance", "Old project"]], "the others can be brought in");
	const oddCame = await next.bring(oddLooked.id, [finance]);
	same([oddCame.state, oddCame.damagedChats], ["done", [{ room: "Finance", chats: 1 }]], "a room comes without its damaged chat, and it is said");
	const its = path.join(next.rooms, oddCame.came[0].id);
	same(fs.readdirSync(path.join(its, "runtime", "threads")), ["pi_first_conversation_01.json"], "its other chat is there");
	same((await next.must("GET", `${at(oddCame.came[0].id)}/threads/pi_first_conversation_01`)).thread.items.map((item: any) => item.text), ["How was March?"], "and can be read");
	console.log("  ok  one odd file never costs the rooms: it stays out, and is named");

	await next.stop();
	await next.start({}, { shared: true });
	same([(await next.call("GET", "/api/copy")).body, (await next.call("GET", "/api/copy/what")).status, (await next.call("POST", "/api/copy/save")).status, (await next.send(Buffer.from("x"))).status], [{ offered: false }, 404, 404, 404], "a shared server offers none of it");
	for (const [method, route] of [["GET", "/api/copy"], ["GET", "/api/copy/what"], ["POST", "/api/copy/save"], ["GET", "/api/copy/save/:id"], ["POST", "/api/copy/save/:id/ended"], ["POST", "/api/copy/in"], ["POST", "/api/copy/in/:id/bring"], ["DELETE", "/api/copy/in/:id"]] as const) same(classifyRemoteRoute(method, route), "local", `${method} ${route} is for this computer only`);
	console.log("  ok  a shared server and a phone are offered none of it");

	// A Mac's own "Icon\r", in each folder with a picture, isn't worth copying, and a file with a line break in its name goes along under another: the copy still opens. Windows has no such names.
	if (process.platform !== "win32") {
		for (const name of ["Icon\r", "Icon_", "two\nlines.txt"]) write(path.join(own, "Pictures", name), name);
		const odd = path.join(temp, "odd.exxperts");
		await old.save(odd);
		const { status, body } = await old.send(odd);
		same([status, body.error, body.rooms?.find((each: any) => each.name === "Finance").folderFiles], [200, undefined, 7], "a copy with odd file names is one the app takes");
		same(await zipWords(odd, "rooms/finance/own folder/Pictures/"), [["Icon_", "Icon_"], ["two_lines.txt", "two\nlines.txt"]], "each file under a name of its own");
		await old.must("DELETE", `/api/copy/in/${body.id}`);
		console.log("  ok  a sign no copy may hold in a file's name makes no copy useless");
	}

	// Every name under a room's runtime/ in the source is on one of the two lists.
	const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src"), kept = new Set<string>();
	for (const name of fs.readdirSync(source, { recursive: true }) as string[]) {
		if (!name.endsWith(".ts") || path.basename(name) === "copy-parts.ts") continue;
		const text = fs.readFileSync(path.join(source, name), "utf8");
		for (const [, joined, written] of text.matchAll(/(?:"runtime"|runtimeDir(?:\(\))?), ?"([\w.-]+)"|["`>/ ]runtime\/([\w-]+\.json)\b/g)) kept.add((joined ?? written)!);
		// The same with the name in a constant of that file.
		for (const [, named] of text.matchAll(/(?:"runtime"|runtimeDir(?:\(\))?), ?([A-Z][A-Z_]+)\b/g)) for (const [, value] of text.matchAll(new RegExp(`const ${named} = "([\\w.-]+)"`, "g"))) kept.add(value!);
	}
	// Not a room's: folders of the source itself.
	for (const other of ["packages"]) kept.delete(other);
	const undecided = [...kept].filter((name) => !(name in STAYS_HERE) && !roomPartGoes(`runtime/${name}`) && !roomPartGoes(`runtime/${name}/x`));
	same(undecided, [], "each file a room keeps goes along or stays, by a line in copy-parts.ts");
	holds(kept.size > 40, "and the source was really read");
	console.log("  ok  every file a room keeps is decided about");
	console.log("copy rooms smoke: ok");
} catch (error) {
	console.error([...old.output, ...next.output].join("").split("\n").filter((line) => /"level":[56]|\[copy\]/.test(line)).slice(-20).join("\n"));
	throw error;
} finally {
	await old.stop();
	await next.stop();
	fs.rmSync(temp, { recursive: true, force: true });
}
