// What a room's row says of its newest words, and what the finder's search answers (GET /api/find), against a real
// server with a synthetic model.
//
// L1  the newest message of a room, its first real line in plain words, 140 characters at most, whose it is and when; none where nobody wrote
// L2  steps, thinking, cards and the app's own lines are never the line; nor is the note a Stop leaves
// L3  after Clear screen nothing cleared shows, in the list and in the one-room status alike; the next message does
// L4  a deleted message is never the line, also while the conversation's file still holds it
// L5  a message of only a file is its name, of only code its first line, of only a table its head; the button that connects an app is no words, and a scheduled task's message has the task's name
// L6  right after a shortening, whose open part holds no message, the newest message of the part before it
// F1  a word's first letters find a room's name, a note, an open item and a message, marked where they lie, each with its room
// F2  case, accents and an umlaut written either way don't matter; every word typed has to be there, the room's name included
// F3  a forgotten note, an archived one and a ticked-off item are never found; nor are steps, thinking or a card
// F4  a deleted message is never found, also while its conversation's file still holds it; a changed one by its new words only
// F5  a room hidden from paired devices is not found by a phone that may only look, which finds the others; what an archived room holds is found apart, with its room
// F8  a part of the chat set aside, code, a file sent with words, and what Remember saved are found; a link's address is not, nor one word in a note with the other in a message
// F9  a line of nothing but open brackets, pictures or half links is read at once
// F13 a day the page read in the words: what was said then, by its words, its room or the day alone
// F14 a note is found by the heading it stands under, shown before it, after the notes that hold the word; never by a heading of the app's own
// F6  the lists are short and say how many more there are; asked for more, they give more
// F10 the paragraph a new room's memory starts with is no note, whoever gave it an id: Memory doesn't show it, so the finder doesn't find it
// F11 a finished report and a file, added in the chat or in the room's folder, are found by name and by their words, a file of the folder only by a page at the computer; one a room may not open never
// F7  what was typed is in no log
// U1  a file too big, also one over the request's own limit, and an empty one are refused in plain words
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { writeSegmentedConversation } from "./smoke-segments.js";
import { waitEvery } from "./smoke-wait.js";

const port = await freePort();
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-find-api-"));
const agentsRoot = path.join(tempHome, "rooms");
const agentDir = path.join(tempHome, ".exxperts", "agent");
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.HOME = process.env.USERPROFILE = tempHome;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
const ok = (row: string, what: string) => console.log(`  ok  ${row}: ${what}`);

async function ask(method: string, target: string, body?: unknown): Promise<any> {
	const res = await fetch(`http://127.0.0.1:${port}${target}`, { method, headers: { ...SMOKE_AUTH_HEADERS, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
	const text = await res.text();
	assert.ok(res.ok, `${method} ${target}: ${res.status} ${text.slice(0, 300)}`);
	return text ? JSON.parse(text) : null;
}
const newRoom = async (displayName: string): Promise<string> => (await ask("POST", "/api/persistent-agents", { displayName, userName: "Synthetic User" })).agent.agentId;
/** The row's line and the one-room status's, which must be the same. */
const lineOf = async (room: string) => {
	const row = (await ask("GET", "/api/persistent-agents")).find((each: any) => each.id === room);
	const status = await ask("GET", `/api/persistent-agents/${room}/status`);
	assert.deepEqual(row.lastMessage, status.lastMessage, "the list and the one-room status say the same");
	if (!row.lastMessage) return null;
	const { words, at, from, name } = row.lastMessage;
	return { text: words, at: Date.parse(at), from, ...(name ? { name } : {}) };
};

let server: ChildProcessWithoutNullStreams | undefined;
try {
	const write = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
	write(path.join(agentDir, "models.json"), { providers: { fake: { name: "Fake", baseUrl: "http://127.0.0.1:9", api: "anthropic-messages", apiKey: "synthetic", models: [{ id: "fake", name: "Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] }, "openai-compatible": { name: "Synthetic gateway", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }] } } });
	// What a conversation in parts is written with (smoke-segments.ts).
	write(path.join(agentDir, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic" } });
	write(path.join(tempHome, ".exxperts", "app", "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" });
	write(path.join(tempHome, ".exxperts", "app", "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake", providerId: "fake", label: "Fake", roomModels: ["fake"], learnModel: "fake", reviewMemoryModel: "fake" }] });
	write(path.join(tempHome, ".exxperts", "app", "persistent-agent-ai-profile.json"), { profileId: "custom-fake" });
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_REMOTE_TEST_ADDRESS: "::1", LOG_LEVEL: "info" }) as NodeJS.ProcessEnv });
	let logged = "";
	server.stdout.on("data", (chunk) => { logged += chunk; });
	server.stderr.on("data", (chunk) => { logged += chunk; });
	await waitEvery(150)(() => fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false), "the server has started", 60_000);

	const threads = await import("../src/persistent-agent-threads.js");
	const pieces = await import("../src/turn-pieces-store.js");
	const memory = await import("../src/memory-entries-store.js");
	const model = { provider: "fake", model: "fake" };
	/** The conversation, written as a page saves one. */
	const chat = (room: string, thread: string, items: unknown[]) => {
		threads.writePersistentAgentThread(room, thread, { state: "standby", origin: "home", model, items } as any);
		threads.writePersistentAgentRuntimeState(room, { state: "standby", activeThreadId: thread, model } as any);
	};

	const desk = await newRoom("Desk");
	assert.equal(await lineOf(desk), null, "L1 a new room");
	const said = [{ kind: "user", id: "u1", text: "Which venue?", ts: 1 }];
	chat(desk, "pi_desk_chat", said);
	assert.deepEqual(await lineOf(desk), { text: "Which venue?", at: 1, from: "you" }, "L1 the person's own words");
	const answer = { kind: "assistant", id: "a1", text: "## What I recommend\n\nTake **Casa do Rio**, see [its page](https://example.com/a_b_c). The file is `plan_final_v2.md`.\n\n| Venue | Price |\n|---|---:|\n| Casa | 10 |\n\n```js\nsecretCode()\n```", ts: 2 };
	chat(desk, "pi_desk_chat", [...said, answer]);
	assert.deepEqual(await lineOf(desk), { text: "Take Casa do Rio, see its page. The file is plan_final_v2.md.", at: 2, from: "room" }, "L1 the room's words, plain");
	chat(desk, "pi_desk_chat", [...said, { ...answer, text: `Long ${"👩‍👩‍👧 word ".repeat(60)}` }]);
	const long = (await lineOf(desk))!.text;
	assert.ok(long.length <= 140 && long.endsWith("…") && !/[\ud800-\udbff]…$|\u200d…$/.test(long), `L1 140 characters at most, cut between letters: ${long}`);
	ok("L1", "the newest words, plain, in one short line, with whose and when");

	const quiet = [
		{ kind: "thinking", id: "th1", ts: 3 },
		{ kind: "tool", id: "t1", name: "bash", args: { command: "cat hidden-step" }, status: "done", result: "hidden result" },
		{ kind: "approval", id: "c1", requestId: "r1", uiKind: "confirm", title: "Hidden card?", message: "" },
		{ kind: "system", id: "s1", text: "Hidden line", level: "info" },
		{ kind: "assistant", id: "a2", text: "You stopped this answer.", ts: 4, stoppedAt: 0 },
	];
	chat(desk, "pi_desk_chat", [...said, { ...answer, text: "Take the first.\n\n_You stopped this answer._", stoppedAt: 15 }, ...quiet]);
	assert.deepEqual(await lineOf(desk), { text: "Take the first.", at: 2, from: "room" }, "L2");
	ok("L2", "only what was said, without the note a Stop leaves");

	chat(desk, "pi_desk_chat", [...said, answer]);
	await ask("PUT", `/api/persistent-agents/${desk}/cleared-screen`, { upTo: "a1" });
	assert.equal(await lineOf(desk), null, "L3 nothing shows on a cleared screen");
	chat(desk, "pi_desk_chat", [...said, answer, { kind: "user", id: "u2", text: "And lunch?", ts: 5 }]);
	assert.deepEqual(await lineOf(desk), { text: "And lunch?", at: 5, from: "you" }, "L3 the next message");
	await ask("PUT", `/api/persistent-agents/${desk}/cleared-screen`, { upTo: null });
	ok("L3", "Clear screen takes the line with it, and the next message brings one back");

	pieces.addDeletedItemIds(desk, "pi_desk_chat", ["u2"]);
	assert.equal((await lineOf(desk))!.at, 2, "L4 a deleted message its file still holds");
	ok("L4", "a deleted message is never the line");

	const files = await newRoom("Files");
	chat(files, "pi_files_chat", [{ kind: "user", id: "u1", text: "", attachments: [{ name: "Box list.xlsx", bytes: 1, extension: ".xlsx" }] }]);
	const alone = await lineOf(files);
	assert.deepEqual([alone!.text, alone!.from, Number.isNaN(alone!.at)], ["Box list.xlsx", "you", false], "L5 a file alone; a message with no time has its conversation's");
	chat(files, "pi_files_chat", [{ kind: "user", id: "u1", text: "```\nprint(1)\n```", ts: 1 }]);
	assert.equal((await lineOf(files))!.text, "print(1)", "L5 code alone");
	for (const [text, line] of [
		["| Way | Time |\n|---|---|\n| Direct | 2 h |", "Way, Time"],
		["Way | Time\n---|---\nDirect | 2 h\n\nTake the **train**.", "Take the train."],
		["## Only a heading ##", "Only a heading"],
		["Here is what I found:\n\n- [ ] Call __init__.py's _author_\n- More", "Here is what I found: Call __init__.py's author"],
		["Your mail isn't connected in this room yet. [Connect mail](#connect-mail)", "Your mail isn't connected in this room yet."],
	]) {
		chat(files, "pi_files_chat", [{ kind: "assistant", id: "a1", text, ts: 1 }]);
		assert.equal((await lineOf(files))!.text, line, "L5 no table's or heading's marks");
	}
	chat(files, "pi_files_chat", [{ kind: "user", id: "u1", text: "Read my mail and sum it up", ts: 1, task: { id: "t1", name: "Morning mail" } }]);
	assert.deepEqual(await lineOf(files), { text: "Read my mail and sum it up", at: 1, from: "someone", name: "Morning mail" }, "L5 a scheduled task");
	ok("L5", "a file, code or a table where the message is nothing else, and no loose marks");

	const garden = await newRoom("Gärten am Fluss");
	fs.mkdirSync(path.join(tempHome, "cwd"), { recursive: true });
	await writeSegmentedConversation({
		agentId: garden,
		threadId: "c_search_garden",
		cwd: path.join(tempHome, "cwd"),
		segments: [[{ user: "Where do the tulips go?", answer: "Along the **southern** wall, [see the plan](https://example.invalid/hyacinth)." }, { user: "And the roses?", answer: "By the gate." }]],
		live: [{ user: "Order the compost", answer: "# Compost\n\nYou need *twelve* bags.\n\n```js\nconst shovelCount = 3;\n```" }],
	});
	const open = threads.getPersistentAgentThread(garden, "c_search_garden")!;
	threads.writePersistentAgentThread(garden, "c_search_garden", { ...open, items: [] } as any);
	assert.equal((await lineOf(garden))!.text, "Along the southern wall, see the plan.", "L6");
	threads.writePersistentAgentThread(garden, "c_search_garden", open as any);
	assert.equal((await lineOf(garden))!.text, "You need twelve bags.", "L6 the open part's own");
	ok("L6", "an open part with no message says the newest of the part before it");
	const find = (q: string, more = "") => ask("GET", `/api/find?q=${encodeURIComponent(q)}${more}`);
	const marked = (found: { text: string; marks: Array<[number, number]> }) => found.marks.map(([from, to]) => found.text.slice(from, to));
	const trip = await newRoom("Lisbon trip");
	const home = await newRoom("House move");
	const note = async (room: string, kind: "fact" | "item", text: string): Promise<string> => (await ask("POST", `/api/persistent-agents/${room}/memory/entries`, { kind, text })).entry.id;
	const budget = await note(trip, "fact", "The budget for **Lisbon** is 1,600 euros");
	const book = await note(trip, "item", "Book the Lisbon hotel");
	chat(trip, "pi_trip_chat", [{ kind: "user", id: "q1", text: "Is the Überweisung for Lisbon done?", ts: 10 }, { kind: "assistant", id: "r1", text: `${"Some words first. ".repeat(20)}The **Lisbon** hotel is paid.`, ts: 11 }]);
	const lis = await find("lisb");
	assert.deepEqual(lis.rooms, [{ roomId: trip, text: "Lisbon trip", marks: [[0, 4]] }], "F1 the room by its name");
	assert.deepEqual(lis.notes.map(({ roomId, noteId, kind }: any) => ({ roomId, noteId, kind })).sort((a: any, b: any) => a.kind.localeCompare(b.kind)), [{ roomId: trip, noteId: book, kind: "item" }, { roomId: trip, noteId: budget, kind: "note" }], "F1 the note and the open item");
	assert.deepEqual(lis.messages.map(({ roomId, threadId, itemId, who, at }: any) => ({ roomId, threadId, itemId, who, at })), [{ roomId: trip, threadId: "pi_trip_chat", itemId: "r1", who: "room", at: 11 }, { roomId: trip, threadId: "pi_trip_chat", itemId: "q1", who: "you", at: 10 }], "F1 the messages, the newest first");
	for (const found of [...lis.rooms, ...lis.notes, ...lis.messages]) assert.deepEqual(marked(found), ["Lisb"], `F1 the letters typed are what is marked: ${found.text}`);
	assert.ok(lis.messages[0].text.startsWith("…") && lis.messages[0].text.includes("hotel is paid"), "F1 a long message shows the words around what was found");
	assert.deepEqual((await find("isbon")).messages.length, 2, "F1 inside a word, from five letters on");
	assert.deepEqual((await find("isb")).messages, [], "F1 fewer letters only start a word");
	ok("F1", "a room, a note, an open item and messages by a word's first letters, marked");

	for (const typed of ["überw", "UBERWEISUNG", "ueberweisung"]) assert.deepEqual((await find(typed)).messages.map((each: any) => [each.itemId, marked(each)[0].toLowerCase().slice(0, 5)]), [["q1", "überw"]], `F2 ${typed}`);
	assert.deepEqual((await find("hotel lisbon")).notes.map((each: any) => each.noteId), [book], "F2 every word");
	assert.deepEqual((await find("trip budget")).notes.map((each: any) => each.noteId), [budget], "F2 a word of the room's name narrows to that room");
	assert.deepEqual(await find("  ?! "), { rooms: [], notes: [], messages: [], files: [], more: { rooms: 0, notes: 0, messages: 0, files: 0 } }, "F2 nothing to look for");
	ok("F2", "whatever the case, accents or umlauts, and every word typed");

	const secret = await note(home, "fact", "The zanzibar code is in the drawer");
	const shelved = await note(home, "fact", "The quokka van holds 20 boxes");
	const ticked = await note(home, "item", "Hand in the quokka keys");
	assert.equal((await find("zanzibar")).notes.length, 1, "F3 before");
	await ask("POST", `/api/persistent-agents/${home}/memory/entries/${secret}/forget`, { alsoIds: [] });
	assert.deepEqual((await find("zanzibar")).notes, [], "F3 a forgotten note");
	await ask("PUT", `/api/persistent-agents/${home}/memory/entries/${ticked}`, { status: "done" });
	await ask("DELETE", `/api/persistent-agents/${home}/memory/entries/${shelved}`);
	assert.deepEqual((await find("quokka")).notes, [], "F3 an archived note and a ticked-off item");
	chat(home, "pi_home_chat", [
		{ kind: "user", id: "h1", text: "Look for the van", ts: 1 },
		{ kind: "thinking", id: "h2", ts: 2, text: "wombat thought" },
		{ kind: "tool", id: "h3", name: "bash", args: { command: "grep wombat" }, status: "done", result: "wombat" },
		{ kind: "approval", id: "h4", requestId: "r", uiKind: "confirm", title: "Ask wombat?", message: "wombat" },
		{ kind: "system", id: "h5", text: "wombat line", level: "info" },
		{ kind: "assistant", id: "h6", text: "It holds 20 boxes of narwhal.", ts: 3 },
	]);
	assert.deepEqual((await find("wombat")).messages, [], "F3 steps, thinking, cards and the app's lines");
	assert.equal((await find("narwhal")).messages.length, 1, "F3 what the room said beside them");
	ok("F3", "nothing forgotten, archived, ticked off or behind the scenes");

	const { doc } = memory.loadMemoryDocument(garden);
	memory.writeMemoryDocument(garden, { ...doc, recentContext: `${doc.recentContext.split("\n")[0]}\n\n### RC-0001 | CLOSED | 2026-10-08 | The hedge\n\n**Session arc:** We picked a hedge.\n\n**Body:**\n- The hornbeam hedge was chosen.\n\n**Parked:**\nNone\n` }, { why: "user_edit", snapshotLabel: "edit", operation: "edit" } as any);
	await note(garden, "item", "Return the borrowed wheelbarrow");
	chat(files, "pi_files_chat", [{ kind: "user", id: "u1", text: "Here is the list", ts: 1, attachments: [{ name: "Marmot census.xlsx", bytes: 1, extension: ".xlsx" }] }]);
	const lines = async (q: string) => { const found = await find(q); return [...found.notes, ...found.messages].map((each: any) => each.text); };
	assert.deepEqual(await lines("southern wall"), ["Along the southern wall, see the plan."], "F8 a part set aside");
	assert.deepEqual((await find("gaerten")).rooms.map((each: any) => each.roomId), [garden], "F8 a room's name with its umlaut written out");
	assert.equal((await lines("shovelcount")).length, 1, "F8 code");
	assert.deepEqual(await lines("marmot"), ["Here is the list · Marmot census.xlsx"], "F8 a file sent with words");
	assert.deepEqual((await find("hornbeam")).notes.map((each: any) => [each.text.includes("hornbeam hedge was chosen"), each.on, each.topic]), [[true, "2026-10-08", ""]], "F8 what Remember saved");
	assert.deepEqual(await lines("hyacinth"), [], "F8 a word of a link's address");
	assert.deepEqual(await lines("wheelbarrow tulips"), [], "F8 one word in an open item, one in a message");
	ok("F8", "everything a person read in the room, and nothing they didn't");

	await ask("POST", `/api/persistent-agents/${home}/memory/entries`, { kind: "fact", topic: "Quokka shed", text: "The keys are with Tom" });
	await note(home, "fact", "A quokka was seen at the door");
	assert.deepEqual((await find("quokka")).notes.map((each: any) => [each.text, marked(each)]), [["A quokka was seen at the door", ["quokka"]], ["Quokka shed · The keys are with Tom", ["Quokka"]]], "F14 by its heading");
	assert.deepEqual(await lines("quokka tom"), ["The keys are with Tom"], "F14 a word of the heading, one of the note");
	assert.deepEqual((await find("general")).notes, [], "F14 the app's own heading");
	ok("F14", "a note by its heading");

	await note(home, "fact", "Durable understanding is still forming. What is known so far comes from the scaffolded identity: **House move** works with **Synthetic User** and normally addresses the user as **Synthetic User**.");
	for (const q of ["durable", "scaffolded", "normally addresses"]) assert.deepEqual((await find(q)).notes, [], `F10 ${q}`);
	const shown = (await ask("GET", `/api/persistent-agents/${home}/memory/entries`)).topics.flatMap((topic: any) => topic.entries.map((entry: any) => entry.text));
	assert.ok(!shown.some((text: string) => text.includes("Durable")), "F10 Memory shows none either");
	ok("F10", "what Memory doesn't show as a note is no note here");

	const jobs = await import("../src/room-jobs/jobs-store.js");
	const job = jobs.createRoomJob({ roomId: home, name: "Compare the venues", instructions: "Compare them.", model });
	assert.deepEqual((await find("venues")).files, [], "F11 a job at work has no report yet");
	jobs.changeRoomJob(home, job.id, (now) => ({ ...now, state: "done", result: "# Venues\n\nThe price is with **VAT**, a taxi takes ten minutes.", endedAt: 50 }));
	const vat = (await find("vat")).files;
	assert.deepEqual(vat.map((each: any) => [each.roomId, each.is, each.jobId, each.name, marked(each.words), each.at]), [[home, "report", job.id, { text: "Compare the venues", marks: [] }, ["VAT"], 50]], "F11 a report by its words");
	assert.deepEqual((await find("compare house")).files.map((each: any) => [each.jobId, marked(each.name), each.words]), [[job.id, ["Compare"], undefined]], "F11 a report by its name and its room's");
	await ask("POST", `/api/persistent-agents/${home}/files`, { filename: "boxes.txt", contentBase64: Buffer.from("The puffin box is on the shelf").toString("base64") });
	const folder = path.join(tempHome, "Moving papers");
	fs.mkdirSync(path.join(folder, "2026"), { recursive: true });
	fs.writeFileSync(path.join(folder, "2026", "keys.md"), "The puffin key is under the mat");
	fs.writeFileSync(path.join(folder, "puffin.pdf"), "%PDF");
	fs.writeFileSync(path.join(folder, ".env"), "PUFFIN=1");
	await ask("PUT", `/api/persistent-agents/${home}/workspace-default`, { root: folder, workspaceAccessMode: "localFiles" });
	const atComputer = async (q: string) => (await (await fetch(`http://127.0.0.1:${port}/api/find?q=${q}`, { headers: { ...SMOKE_AUTH_HEADERS, "x-exxperts-local-action": "folder-files" } })).json()).files.map((each: any) => each.path ?? each.name.text).sort();
	// A folder that is slow to read isn't waited for: the next search has its files.
	for (let again = 0; again < 40 && (await atComputer("puffin")).length < 3; again++) await new Promise((resolve) => setTimeout(resolve, 250));
	assert.deepEqual(await atComputer("puffin"), ["2026/keys.md", "boxes.txt", "puffin.pdf"], "F11 files by name and words");
	assert.deepEqual((await find("puffin")).files.map((each: any) => each.name.text), ["boxes.txt"], "F11 a folder's files open at the computer alone");
	ok("F11", "finished reports and the room's files, by name and by their words");

	const letter = (id: string, words: string, status: string, result = "Sent.") => ({ kind: "tool", id, name: "mcp", args: {}, status, result, ts: 20, details: { connectorId: "mail", everyday: { app: "mail", tool: "send_mail", at: 21, parts: [{ kind: "who", label: "To", people: ["tom.reiter@example.org"] }, { kind: "line", label: "From", value: "anna.capybara@example.org" }, { kind: "line", label: "Subject", value: "Garden house" }, { kind: "files", label: "File", files: [{ name: "Offer.pdf", shown: "Offer.pdf", place: "files", size: 1 }] }, { kind: "text", label: "Message", value: `Hello Tom,\n\nI would like the ${words}.` }] } } });
	const post = await newRoom("Post");
	const sentOnes = [
		letter("s1", "larch", "done"),
		letter("s2", "larch, said no to", "error", "The person declined this."),
		letter("s3", "spruce", "error", "The mail may or may not have been sent."),
		{ kind: "tool", id: "s4", name: "mcp", args: {}, status: "done", result: "larch, in a mail that was read", details: { connectorId: "mail", everyday: { app: "mail", tool: "read_mail" } } },
	];
	chat(post, "pi_post_chat", sentOnes);
	const changes = async (q: string) => (await find(q)).messages.map((each: any) => [each.itemId, each.did]);
	for (const q of ["larch", "sent larch tom", "offer.pdf larch", "garden larch"]) assert.deepEqual(await changes(q), [["s1", "Mail sent"]], `F12 by "${q}"`);
	assert.equal((await find("larch")).messages[0].text, "tom.reiter@example.org · Garden house · Offer.pdf · Hello Tom, I would like the larch.", "F12 to whom, what about, which files and the words");
	assert.deepEqual(await changes("spruce"), [["s3", "Mail, may be sent"]], "F12 one nobody is sure of says so");
	for (const q of ["capybara", "said no"]) assert.deepEqual(await changes(q), [], `F12 not by "${q}"`);
	const kept = jobs.createRoomJob({ roomId: post, name: "Morning mail", instructions: "", model, held: { runId: "r", askedAt: 1, call: { server: "mail", tool: "send_mail", args: {} }, card: { title: "Send this mail?", connector: "mail", parts: letter("", "sequoia", "done").details.everyday.parts } } as any });
	assert.deepEqual(await changes("sequoia"), [], "F12 a mail that waits for a yes was not sent");
	jobs.changeRoomJob(post, kept.id, (now) => ({ ...now, state: "done", result: "Sent", endedAt: 60 }));
	assert.deepEqual((await find("sequoia")).messages.map((each: any) => [each.itemId, each.jobId, each.did, each.at]), [[kept.id, kept.id, "Mail sent", 60]], "F12 a scheduled task's, once it went");
	pieces.addDeletedItemIds(post, "pi_post_chat", ["s1"]);
	assert.deepEqual(await changes("larch"), [], "F12 a deleted one");
	ok("F12", "what a room sent, by its people, words and files, and never what got a no or still waits");

	const { firstLineOf, plainLines } = await import("../src/message-first-line.js");
	assert.deepEqual(["- # Three venues\n- # Weekends", "> ## Venues\nTwo are open.", "#hashtag first"].map(firstLineOf), ["Three venues", "Two are open.", "#hashtag first"], "F9 a heading in a list or a quote is read as one, without its #");
	assert.deepEqual(["Dear Ms Rossi,\n\nThe van comes at nine.", "Here is the letter:\n\nLiebe Frau Kern,\n\ndanke für den Vertrag.", "Hi there!", "Hello Anna\n\n# Plan", "Hi all, the van is late.", "Hello world works now"].map(firstLineOf), ["The van comes at nine.", "Here is the letter: danke für den Vertrag.", "Hi there!", "Plan", "Hi all, the van is late.", "Hello world works now"], "F9 whom a letter greets is told only where nothing else is said");
	const fence = (kind: string, code: string) => `\`\`\`${kind}\n${code}\n\`\`\``;
	assert.deepEqual([fence("mermaid", 'pie showData title My month\n  "Rent" : 1850'), fence("mermaid", 'xychart-beta\n  title "By place"\n  bar [1, 2]'), fence("chart", "type: bar\ntitle: Visits\nMonth, Visits\nJan, 3"), fence("mermaid", "sankey-beta\nA,B,3"), fence("mermaid", "flowchart LR\n  A --> B"), `${fence("mermaid", "pie\n  title My month")}\n\nRent is half of it.`, fence("ts", "const a = 1;")].map(firstLineOf), ["Chart: My month", "Chart: By place", "Chart: Visits", "Chart", "Diagram", "Rent is half of it.", "const a = 1;"], "F9 a message that is only a chart is told by its name, never by its code");
	for (const bad of ["[".repeat(200_000), "![".repeat(100_000), "[a](".repeat(60_000), "**a ".repeat(50_000), "<!--".repeat(50_000), "_a ".repeat(60_000)]) for (const read of [plainLines, firstLineOf]) {
		const from = performance.now();
		read(`PLUM ${bad}`.slice(0, 20_000));
		assert.ok(performance.now() - from < 1500, `F9 a line that begins ${JSON.stringify(bad.slice(0, 8))} took ${Math.round(performance.now() - from)} ms`);
	}
	ok("F9", "no line holds the server up");

	pieces.addDeletedItemIds(home, "pi_home_chat", ["h6"]);
	assert.deepEqual((await find("narwhal")).messages, [], "F4 a deleted message its file still holds");
	chat(trip, "pi_trip_chat", [{ kind: "user", id: "q1", text: "Is the ocelot done?", ts: 10 }]);
	assert.deepEqual([(await find("ocelot")).messages.length, (await find("berweisung")).messages.length], [1, 0], "F4 a changed message");
	ok("F4", "a deleted message is never found, and a changed one only by its words now");

	assert.equal((await ask("POST", "/api/remote/enable", {})) !== undefined, true);
	await ask("POST", "/api/remote/rooms/exposure", { id: trip, exposed: false });
	const phone = await pairDevice(port, "Looking phone", "read-only");
	const onPhone = async (q: string) => { const answer = await remoteRequest(port, `/api/find?q=${encodeURIComponent(q)}`, { headers: { Cookie: phone.cookie } }); assert.equal(answer.status, 200, `F5 a phone that may only look may search: ${answer.body}`); return JSON.parse(answer.body); };
	for (const q of ["lisbon", "ocelot", "budget"]) assert.deepEqual(await onPhone(q), { rooms: [], notes: [], messages: [], files: [], more: { rooms: 0, notes: 0, messages: 0, files: 0 } }, `F5 the hidden room, by ${q}`);
	assert.deepEqual((await onPhone("van")).messages.map((each: any) => each.roomId), [home], "F5 another room");
	assert.equal((await find("ocelot")).messages.length, 1, "F5 the computer still finds it");
	const packed = await newRoom("Walrus club");
	await ask("POST", `/api/persistent-agents/${packed}/archive`, { confirmation: `DELETE ${packed}` });
	assert.deepEqual((await find("walrus")).rooms, [], "F5 an archived room");
	const inside = async (q: string) => ((await find(q)).archived ?? []).map((each: any) => [each.roomId, each.is, each.text]);
	const old = await newRoom("Attic");
	chat(old, "pi_attic_chat", [{ kind: "user", id: "a1", text: "Where is the numbat box?", ts: 20 }, { kind: "assistant", id: "a2", text: "Behind the stairs.", ts: 21 }]);
	await ask("POST", `/api/persistent-agents/${old}/archive`, { confirmation: `DELETE ${old}` });
	assert.deepEqual([(await find("numbat")).messages, await inside("numbat")], [[], [[old, "message", "Where is the numbat box?"]]], "F5 what was said in an archived room is found apart");
	assert.deepEqual((await onPhone("numbat")).archived?.length, 1, "F5 on a phone too");
	await ask("POST", "/api/remote/rooms/exposure", { id: old, exposed: false });
	assert.deepEqual((await onPhone("numbat")).archived, undefined, "F5 but never from a hidden one");
	await ask("POST", `/api/persistent-agents/${old}/restore`, {});
	assert.deepEqual([(await find("numbat")).messages.length, await inside("numbat")], [1, []], "F5 restored, it is found as any other");
	ok("F5", "a hidden room stays hidden from a phone, which finds the rest; an archived room's words are found apart");

	chat(files, "pi_files_chat", Array.from({ length: 30 }, (_, at) => ({ kind: "user", id: `m${at}`, text: `Penguin number ${at}`, ts: at })));
	const few = await find("penguin");
	assert.deepEqual([few.messages.length, few.more.messages, few.messages[0].itemId], [8, 22, "m29"], "F6 a short list that says how many more");
	assert.deepEqual([(await find("penguin", "&messages=60")).messages.length, (await find("penguin", "&messages=60")).more.messages], [30, 0], "F6 more when asked");
	ok("F6", "short lists that say how much more there is, and give it");

	const day = 86_400_000, noon = (back: number) => new Date(2026, 5, 20 - back, 12).getTime(), span = (back: number) => [noon(back) - day / 2, noon(back) + day / 2].join("-");
	const diary = await newRoom("Boat");
	chat(diary, "pi_boat_chat", [
		{ kind: "user", id: "b1", text: "The pelican has a leak", ts: noon(8) },
		{ kind: "assistant", id: "b2", text: "Close the valve on the pelican.", ts: noon(8) + 1_000 },
		{ kind: "user", id: "b3", text: "Who paints it?", ts: noon(1) },
		{ kind: "user", id: "b4", text: "A pelican again", ts: noon(1) + 1_000 },
	]);
	const then = async (q: string, rest: string, ...back: number[]) => (await find(q, `&rest=${encodeURIComponent(rest)}&days=${back.map(span).join(",")}`)).ofDays;
	const ids = (found: any) => found.messages.map((each: any) => each.itemId);
	assert.deepEqual(ids(await then("pelican monday", "pelican", 8)), ["b2", "b1"], "F13 what holds the word on that day, and on no other");
	assert.deepEqual(ids(await then("pelican last monday", "pelican", 8, 1)), ["b2", "b1", "b4"], "F13 of two days the one named first comes first");
	assert.deepEqual(ids(await then("yesterday", "", 1)), ["b4", "b3"], "F13 a day alone: all the person said then");
	assert.deepEqual(ids(await then("boat yesterday", "boat", 1)), ["b4", "b3"], "F13 the same in the room named");
	assert.deepEqual([ids(await then("pelican monday", "pelican", 5)), (await find("pelican")).ofDays], [[], undefined], "F13 nothing of a day without any, and no day where none is asked for");
	const full = await newRoom("Full day");
	chat(full, "pi_full_chat", Array.from({ length: 12 }, (_, at) => ({ kind: "user", id: `f${at}`, text: `Heron number ${at}`, ts: Date.now() })));
	for (let at = 0; at < 10; at++) await note(full, "fact", `The heron stands on post ${at}`);
	for (let at = 0; at < 9; at++) {
		const report = jobs.createRoomJob({ roomId: full, name: `Heron count ${at}`, instructions: "Count them.", model });
		jobs.changeRoomJob(full, report.id, (now) => ({ ...now, state: "done", result: "None today.", endedAt: Date.now() }));
	}
	const today = async (dayed = "") => (await find("heron today", `&rest=heron&days=${Date.now() - 2 * day}-${Date.now() + 2 * day}${dayed}`)).ofDays;
	const counts = ({ messages, notes, files, more }: any) => [[messages.length, more.messages], [notes.length, more.notes], [files.length, more.files]];
	assert.deepEqual(counts(await today()), [[8, 4], [6, 4], [5, 4]], "F13 a full day: a short list of each that says how many more");
	assert.deepEqual(counts(await today("&dayed=58")), [[12, 0], [10, 0], [9, 0]], "F13 more of a day brings its notes and files too");
	for (const days of ["x", "5-4", "-", "1-2-3"]) assert.equal((await find("pelican", `&rest=pelican&days=${days}`)).ofDays, undefined, `F13 days=${days} is none`);
	ok("F13", "what was said on a day, by its words, its room or the day alone");

	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.ok(logged.includes("/api/find") && !/penguin|ocelot|zanzibar/i.test(logged), "F7 the requests are in the log, and never what was typed");
	ok("F7", "no log holds what was typed");

	const upload = async (bytes: number): Promise<[number, string]> => {
		const res = await fetch(`http://127.0.0.1:${port}/api/persistent-agents/${files}/files`, { method: "POST", headers: { ...SMOKE_AUTH_HEADERS, "content-type": "application/json" }, body: JSON.stringify({ filename: "notes.txt", contentBase64: Buffer.alloc(bytes, 65).toString("base64") }) });
		return [res.status, (await res.json()).error];
	};
	assert.deepEqual(await upload(0), [400, "This file is empty."], "U1 an empty file");
	for (const megabytes of [26, 45]) assert.deepEqual(await upload(megabytes * 1024 * 1024), [413, "This file is too big. The most is 25 MB."], `U1 a file of ${megabytes} MB`);
	ok("U1", "a file that can't be taken is refused in plain words");
	console.log("find api smoke passed");
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
