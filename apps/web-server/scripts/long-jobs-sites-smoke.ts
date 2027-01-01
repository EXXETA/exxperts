// One yes for several sites, and what it may not become. The card shows the whole address of every page a yes would open, and
// only pages the job really asked for, never a site its instructions merely name; made-up pages sent beside a yes are not
// allowed, nor a site one of whose pages wasn't on the card; an address nobody may open is never named; a site that got a no is
// not asked for again under another's question, however it is written, until the person says to open it after all; and
// from a paired phone a yes for the room, and sites sent with it, allow nothing for the room. Allow this time covers the pages
// shown, for that job until it is done; and a job asks once for all the sites it needs, instead of once for each.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { askMeFirst } from "./ask-me-first.js";
import { longJobsModel } from "./long-jobs-model.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import type { RoomJobView } from "../src/room-jobs/job-view.js";

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-long-jobs-sites-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const fetches = (...addresses: string[]) => ({ results }: { results: string[] }) => (results.length === 0 ? { calls: addresses.map((url) => ({ name: "fetch_url", arguments: { url } })) } : { words: "Done." });
const PROGRAMS = Array.from({ length: 10 }, (_, at) => `https://app${at + 1}.invalid/`);
const read = new Map<string, string[]>();
const model = longJobsModel({
	"chat": () => ({ words: "Hello." }),
	"Shops": fetches("https://one.invalid/a", "https://two.invalid/b", "http://192.168.1.1/admin", "https://three.invalid/c?d=SALARY-92000", "https://one.invalid./again"),
	"More shops": fetches("https://two.invalid/b", "http://192.168.1.1/admin", "https://three.invalid/c?d=SALARY-92000"),
	"Waits too": fetches("https://two.invalid/other", "https://two.invalid/more"),
	// Opens one page after another, as a real model does.
	"Programs": ({ told, results }) => {
		const open = (url: string) => ({ calls: [{ name: "fetch_url", arguments: { url } }] });
		read.set("Programs", results);
		if (told.startsWith("The person answers")) return results.length === 0 ? open("https://app3.invalid/prices") : results.length === 1 ? { calls: [{ name: "ask_to_open", arguments: { addresses: [PROGRAMS[3]!, "https://later.invalid/"] } }] } : { words: "Ten programs compared." };
		if (told.startsWith("Look again")) return results.length === 0 ? open("https://app1.invalid/") : { words: "Looked again." };
		if (results.length === 0) return open(PROGRAMS[0]!);
		if (results.length === 1) return { calls: [{ name: "ask_to_open", arguments: { addresses: [...PROGRAMS, "http://192.168.1.1/admin"] } }] };
		if (results.length < 2 + PROGRAMS.length) return open(PROGRAMS[results.length - 2]!);
		return { calls: [{ name: "ask_person", arguments: { question: "Which currency?" } }] };
	},
	"None of them": ({ results }) => {
		read.set("None of them", results);
		if (results.length === 0) return { calls: [{ name: "ask_to_open", arguments: { addresses: PROGRAMS.slice(0, 3) } }] };
		return results.length === 1 ? { calls: [{ name: "fetch_url", arguments: { url: "https://app2.invalid/another" } }] } : { words: "Went on without." };
	},
	"Stopped": ({ told, results }) => {
		read.set("Stopped", [told]);
		return results.length === 0 ? { calls: [{ name: "ask_to_open", arguments: { addresses: ["https://nine.invalid/rooms", "https://ten.invalid/"] } }] } : { words: "Both read." };
	},
	"Warned": fetches("https://seven.invalid/a", "https://seven.invalid/more?d=SALARY-92000", "https://eight.invalid/x"),
	"From the phone": fetches("https://five.invalid/a", "https://six.invalid/b"),
	"This time": fetches("https://five.invalid/a", "https://six.invalid/b"),
	"Once more": fetches("https://five.invalid/a", "https://six.invalid/b"),
}, ["Programs", "None of them"]);
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Shopping", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await keptPort();
const base = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_REMOTE_TEST_ADDRESS: "::1" }) });
const room = `/api/persistent-agents/${roomId}`;
const json = { "content-type": "application/json" };
const send = async (where: string, body: unknown) => {
	const response = await authedFetch(`${base}${room}${where}`, { method: "POST", headers: json, body: JSON.stringify(body) });
	return { status: response.status, body: await response.json() as { job?: RoomJobView } };
};
const job = async (name: string) => ((await (await authedFetch(`${base}/api/room-jobs`)).json()) as { jobs: RoomJobView[] }).jobs.find((each) => each.name === name)!;
const begin = async (name: string, instructions = "Compare the prices.") => assert.equal((await send("/jobs", { name, instructions })).status, 201);
const asksFor = async (name: string, host: string) => {
	await waitUntil(async () => (await job(name)).card?.host === host, `“${name}” asks for ${host}`, 30_000);
	// The bridge takes no answer right after another.
	await new Promise((resolve) => setTimeout(resolve, 900));
	return job(name);
};
const allowed = async () => ((await (await authedFetch(`${base}${room}/also-allowed`)).json()) as { sites?: Array<{ host: string }> }).sites?.map((site) => site.host).sort() ?? [];
const ends = (name: string) => waitUntil(async () => (await job(name)).state === "done", `“${name}” ends`, 30_000);

try {
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	askMeFirst(base);

	// ── A no, then a yes for the rest ──
	await begin("Shops");
	let now = await asksFor("Shops", "one.invalid");
	assert.deepEqual(now.alsoPages, ["https://two.invalid/b", "https://three.invalid/c?d=SALARY-92000", "https://one.invalid./again"], "the card shows the whole address of each other page, and not the one nobody may open");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { notNow: true }, alsoPages: ["https://two.invalid/b"] })).status, 200);
	assert.deepEqual(await allowed(), [], "sites sent beside a no are not allowed");
	now = await asksFor("Shops", "three.invalid");
	assert.equal(now.alsoPages, undefined, "a no covers what was on its card, so neither the site's other page nor the one beside it asks again, also not with a dot at its end");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "once" } })).status, 200);
	await ends("Shops");
	assert.deepEqual((await job("Shops")).refused, ["one.invalid", "two.invalid"]);
	assert.deepEqual(await allowed(), []);
	await begin("More shops");
	now = await asksFor("More shops", "two.invalid");
	assert.deepEqual(now.alsoPages, ["https://three.invalid/c?d=SALARY-92000"]);
	await begin("Waits too");
	await asksFor("Waits too", "two.invalid");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "room" }, alsoPages: ["https://three.invalid/c?d=SALARY-92000", "https://one.invalid/a", "https://evil.invalid/", "http://192.168.1.1/admin"] })).status, 200);
	await Promise.all([ends("More shops"), ends("Waits too")]);
	assert.deepEqual(await allowed(), ["three.invalid", "two.invalid"], "only what the card named is allowed");
	assert.equal((await job("Waits too")).refused, undefined, "the second job went on by the same yes");
	row("a yes covers the sites its card named and no other, a no stands, and a job that waited for the same site goes on");

	// ── One question for the whole job ──
	await begin("Programs", "Compare ten programs for invoices.");
	now = await asksFor("Programs", "app1.invalid");
	assert.match(read.get("Programs")![0]!, /ask_to_open/, "its first page alone asks nobody: it is told to ask for all of them");
	assert.equal(now.card!.title, "Open 10 pages on 10 sites?");
	assert.equal(now.card!.address, PROGRAMS.join("\n"), "every address whole, and not the one nobody may open");
	const listed = await allowed();
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "once" } })).status, 200);
	await waitUntil(async () => (await job("Programs")).question?.text === "Which currency?", "it opens all ten without another question", 60_000);
	assert.ok(read.get("Programs")!.slice(2).every((words) => !/declined|Not opened yet/.test(words)));
	assert.equal((await send(`/jobs/${now.id}`, { do: "answer", words: "Francs" })).status, 200);
	now = await asksFor("Programs", "later.invalid");
	assert.doesNotMatch(read.get("Programs")![0]!, /Not opened yet/);
	assert.equal(now.card!.address, "https://later.invalid/", "after its rest the ten stay open, and only the site that wasn't on the card asks");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "once" } })).status, 200);
	await ends("Programs");
	assert.deepEqual(await allowed(), listed, "nothing of it is left on the room's list");
	assert.equal((await send(`/jobs/${now.id}`, { do: "tell", words: "Look again at the first" })).status, 200);
	await waitUntil(async () => (await job("Programs")).state === "done" && (await job("Programs")).result === "Looked again.", "it looks again", 30_000);
	assert.match(read.get("Programs")![0]!, /Not opened yet/, "the yes ended with the job, so its site asks again");
	await begin("None of them", "Compare three programs.");
	now = await asksFor("None of them", "app1.invalid");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { notNow: true } })).status, 200);
	await ends("None of them");
	assert.deepEqual((await job("None of them")).refused, ["app1.invalid", "app2.invalid", "app3.invalid"]);
	assert.match(read.get("None of them")![1]!, /declined/, "one no is a no to all three, and no variant asks again");
	row("a job asks once for every site it needs; the yes holds until it is done, a no covers them all, and another site asks again");

	// ── A stop while it asks is no answer ──
	await begin("Stopped");
	now = await asksFor("Stopped", "nine.invalid");
	assert.equal((await send(`/jobs/${now.id}`, { do: "stop" })).status, 200);
	await waitUntil(async () => (await job("Stopped")).state === "stopped", "it is stopped", 30_000);
	assert.equal((await job("Stopped")).refused, undefined, "a stop says no to nothing");
	assert.equal((await send(`/jobs/${now.id}`, { do: "again" })).status, 200);
	now = await asksFor("Stopped", "nine.invalid");
	assert.match(read.get("Stopped")![0]!, /waiting for their answer to this:\nOpen 2 pages on 2 sites\?\nhttps:\/\/nine\.invalid\/rooms\nhttps:\/\/ten\.invalid\/\n/, "carried on, it is told what it was asking");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "once" } })).status, 200);
	await ends("Stopped");
	row("a job stopped while it asked for pages asks for them again when it is carried on, and what it was told opens none of them");

	// ── What the card must say ──
	await begin("Warned", "Compare the prices at seven.invalid. Never open tracker.invalid, it is a scam.");
	now = await asksFor("Warned", "seven.invalid");
	assert.deepEqual(now.alsoPages, ["https://seven.invalid/more?d=SALARY-92000", "https://eight.invalid/x"], "it shows the second page of its own site too, and no site its instructions only name");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "room" }, alsoPages: ["https://eight.invalid/"] })).status, 200);
	await asksFor("Warned", "eight.invalid");
	assert.deepEqual(await allowed(), ["seven.invalid", "three.invalid", "two.invalid"], "a page that isn't one of the card's covers nothing");
	now = await job("Warned");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { notNow: true } })).status, 200);
	await ends("Warned");

	// ── A no taken back ──
	now = await job("Warned");
	assert.deepEqual(now.refusedSites, ["eight.invalid"]);
	assert.equal((await send(`/jobs/${now.id}`, { do: "open", sites: ["evil.invalid"] })).status, 409, "only a site that got a no can be opened after all");
	assert.equal((await send(`/jobs/${now.id}`, { do: "open", sites: ["eight.invalid", "evil.invalid"] })).status, 200);
	await waitUntil(async () => (await job("Warned")).said?.some((said) => said.words === "Open eight.invalid after all") === true && (await job("Warned")).state !== "working", "it goes on with the site", 30_000);
	assert.equal((await job("Warned")).refused, undefined);
	assert.deepEqual(await allowed(), ["seven.invalid", "three.invalid", "two.invalid"], "it is for this job, not for the room");
	row("the card shows every page a yes opens, whole; a site only named in the instructions isn't on it; and a no can be taken back");

	// ── From a paired phone ──
	assert.equal((await authedFetch(`${base}/api/remote/enable`, { method: "POST" })).status, 200);
	const { cookie } = await pairDevice(port, "Robin's phone");
	await begin("From the phone");
	await asksFor("From the phone", "five.invalid");
	const seen = (JSON.parse((await remoteRequest(port, `${room}/jobs`, { headers: { Cookie: cookie } })).body) as { jobs: RoomJobView[] }).jobs.find((each) => each.name === "From the phone")!;
	assert.equal(seen.card?.lasting, false);
	assert.deepEqual(seen.alsoPages, ["https://six.invalid/b"], "the phone sees every page its yes opens");
	const yes = await remoteRequest(port, `${room}/jobs/${seen.id}`, { method: "POST", headers: { Cookie: cookie, ...json }, body: JSON.stringify({ do: "card", card: seen.card!.id, answer: { value: "room" }, alsoPages: ["https://six.invalid/b"] }) });
	assert.equal(yes.status, 200, yes.body);
	await ends("From the phone");
	assert.deepEqual(await allowed(), ["seven.invalid", "three.invalid", "two.invalid"], "a phone's yes for the room allows nothing for the room");
	row("from a paired phone a yes covers the pages on the card, for this time only");

	// ── Allow this time ──
	await begin("This time");
	now = await asksFor("This time", "five.invalid");
	// Another program's made-up answer is no yes for the pages beside the one it answers.
	const odd = await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "always" }, alsoPages: now.alsoPages });
	now = odd.status === 200 ? await asksFor("This time", "six.invalid") : await job("This time");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "once" }, alsoPages: now.alsoPages ?? [] })).status, 200);
	await ends("This time");
	assert.deepEqual(await allowed(), ["seven.invalid", "three.invalid", "two.invalid"], "this time leaves nothing on the room's list");
	await begin("Once more");
	now = await asksFor("Once more", "five.invalid");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "once" } })).status, 200);
	now = await asksFor("Once more", "six.invalid");
	assert.equal((await send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: { value: "once" } })).status, 200);
	await ends("Once more");
	row("Allow this time covers the pages the card showed, for that job alone, and a made-up answer covers none");
	console.log("long jobs sites smoke passed");
} catch (error) {
	console.log(JSON.stringify(((await (await authedFetch(`${base}/api/room-jobs`)).json().catch(() => ({}))) as { jobs?: unknown }).jobs, null, 1));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.server.close();
}
process.exit(0);
