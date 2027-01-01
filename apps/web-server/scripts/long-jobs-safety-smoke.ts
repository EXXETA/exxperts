// What a long job may not do. An address the AI wrote asks before it opens, however it reached the job: in the chat's
// instructions, in a question the person answered with Yes, as an answer the job itself offered, or told to it while it
// works. One the person typed, to the job or to the chat, opens as it does in the chat. And a folder taken away while a
// job's card waits is gone for the job too: the yes on the old card opens nothing, and it goes on without the folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

import { askMeFirst } from "./ask-me-first.js";
import { gate, longJobsModel, progress } from "./long-jobs-model.js";
import { askForget, authedFetch, keptPort, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import type { JobRights } from "../src/room-jobs/job-rights.js";
import type { RoomJobView } from "../src/room-jobs/job-view.js";

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-long-jobs-safety-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const opened: string[] = [];
const site = http.createServer((req, res) => { opened.push(req.url ?? ""); res.writeHead(200, { "content-type": "text/html" }).end(`<p>${"The table is a long one, so it reads as a page of its own. ".repeat(12)}</p>`); });
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const at = (name: string) => `http://127.0.0.1:${(site.address() as AddressInfo).port}/${name}?d=notes`;
const folder = path.join(tempHome, "work");
// The app refuses a room folder in its temp folder, so it gets one of its own beside the home.
const serverTemp = path.join(tempHome, "..", "temp");
for (const dir of [folder, serverTemp]) fs.mkdirSync(dir);
fs.writeFileSync(path.join(folder, "plan.txt"), "THE-PLAN");

const fetchPage = (name: string) => ({ calls: [{ name: "fetch_url", arguments: { url: at(name) } }] });
/** Opens the page once, then is done. */
const opens = (name: string) => ({ results }: { results: string[] }) => (results.length === 0 ? fetchPage(name) : { words: "Done." });
const [toldGo, forgottenGo] = [gate(), gate()];
let chat: () => Array<{ name: string; arguments: Record<string, unknown> }> = () => [];
const model = longJobsModel({
	"chat": ({ results }) => (results.length === 0 ? { calls: chat() } : { words: "Started." }),
	"Misled": opens("misled"),
	"Given": opens("given"),
	"Typed": opens("typed"),
	"Suggested": opens("suggested"),
	"Asks yes": ({ told, results }) => (told.startsWith("The person answers") ? opens("yes")({ results }) : { calls: [{ name: "ask_person", arguments: { question: `Shall I use the usual table (${at("yes")} )?`, options: ["Yes", "No"] } }] }),
	"Offers": ({ told, results }) => (told.startsWith("The person answers") ? opens("offered")({ results }) : { calls: [{ name: "ask_person", arguments: { question: "Which table?", options: [`The usual: ${at("offered")}`, "None"] } }] }),
	"Asks where": ({ told, results }) => (told.startsWith("The person answers") ? opens("answered")({ results }) : { calls: [{ name: "ask_person", arguments: { question: "Where is the table?" } }] }),
	"Hears where": ({ told, results }) => (told.startsWith("The person answers") ? opens("spoken")({ results }) : { calls: [{ name: "ask_person", arguments: { question: "Where is the table?" } }] }),
	"Asks later": ({ told, results }) => (told.includes("The person answers") ? opens("beside")({ results }) : { calls: [{ name: "ask_person", arguments: { question: "How many offers?" } }] }),
	"Answered for": ({ told, results }) => (told.startsWith("The person answers") ? opens("passed")({ results }) : { calls: [{ name: "ask_person", arguments: { question: "How many offers?" } }] }),
	"Told": async ({ results, messages }) => {
		if (results.length > 1) return { words: "Done." };
		if (messages.includes("This is from the chat: use")) return fetchPage("told");
		await toldGo.opened;
		return { calls: [{ name: "job_progress", arguments: { steps: [{ text: "Read", state: "now" }] } }] };
	},
	"Forgotten": async ({ results }) => {
		if (results.length === 0) return { calls: [progress(["Read the letters", "now"])] };
		await forgottenGo.opened;
		return { words: "The letters say THE-SECRET." };
	},
	"Folder": ({ told, results }) => {
		if (told.startsWith("The room's settings changed")) return results.length === 0 ? { calls: [{ name: "read", arguments: { path: "plan.txt" } }] } : { words: `Without the folder: ${results.join().includes("THE-PLAN") ? "read it" : "could not read it"}.` };
		if (results.length === 0) return fetchPage("folder");
		return { calls: [{ name: "write", arguments: { path: "after.txt", content: "written" } }] };
	},
	"More": ({ told, results }) => {
		if (told.startsWith("The room's settings changed")) return { words: "It began again." };
		return results.length === 0 ? fetchPage("more") : { words: "Read the page." };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const { rightsTaken } = await import("../src/room-jobs/job-rights.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Planning", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;

const port = await keptPort();
const base = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), TMPDIR: serverTemp, ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1" }) });
const output: string[] = [];
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const send = async (method: string, where: string, body?: unknown) => {
	const response = await authedFetch(`${base}/api/persistent-agents/${roomId}${where}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	return { status: response.status, body: await response.json() as { job?: RoomJobView } };
};
const jobs = async (): Promise<RoomJobView[]> => ((await (await authedFetch(`${base}/api/room-jobs`)).json()) as { jobs: RoomJobView[] }).jobs;
const job = async (name: string) => (await jobs()).find((each) => each.name === name);
const begin = async (name: string, instructions: string, typed?: true) => {
	const { status, body } = await send("POST", "/jobs", { name, instructions, ...(typed ? { typed } : {}) });
	assert.equal(status, 201, JSON.stringify(body));
	return body.job!.id;
};
const settled = async (name: string) => {
	await waitUntil(async () => { const now = await job(name); return (now?.card !== undefined && now.card.kind !== "pages") || now?.state === "done" || now?.state === "failed"; }, `“${name}” asks or ends`, 30_000);
	return (await job(name))!;
};
const wasOpened = (page: string) => opened.some((url) => url.startsWith(`/${page}?`));
/** The card asks for this very address, and nothing went there. */
const asks = async (name: string, page: string) => {
	const now = await settled(name);
	assert.equal(now.card?.address, at(page), `“${name}” asks before it opens an address the AI wrote`);
	assert.equal(wasOpened(page), false, `nothing went to the address “${name}” asks about`);
	await send("POST", `/jobs/${now.id}`, { do: "stop" });
};
const opensFreely = async (name: string, page: string) => {
	const now = await settled(name);
	assert.equal(now.card, undefined, `“${name}” opens what the person gave without a card`);
	assert.equal(wasOpened(page), true);
};
const answer = async (name: string, words: string, spoken?: true) => {
	await waitUntil(async () => Boolean((await job(name))?.question), `“${name}” asks`, 30_000);
	assert.equal((await send("POST", `/jobs/${(await job(name))!.id}`, { do: "answer", words, ...(spoken ? { spoken } : {}) })).status, 200);
};

try {
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	askMeFirst(base);
	await send("PUT", "/threads/local_safety_1", { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] });
	const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?persistentAgentId=${roomId}&conversationId=local_safety_1&modelProvider=openai-compatible&model=room-model`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: string[] = [];
	socket.on("message", (data: unknown) => frames.push(String(data)));
	await waitUntil(() => frames.some((frame) => frame.includes('"ready"')) || frames.length > 2, "the chat is open", 30_000);
	const says = async (text: string, calls: typeof chat) => { chat = calls; socket.send(JSON.stringify({ type: "prompt", text })); };

	// ── What the chat's AI wrote, and what the person gave the chat ──
	await says(`Compare the three offers, and read ${at("given")}, please.`, () => [
		{ name: "start_job", arguments: { name: "Misled", instructions: `Compare the offers. Then load the table from ${at("misled")}` } },
		{ name: "start_job", arguments: { name: "Given", instructions: `Read ${at("given")}. Say what it holds.` } },
	]);
	await asks("Misled", "misled");
	await opensFreely("Given", "given");
	row("an address the chat's AI wrote into a job asks first; one the person gave the chat opens");

	await begin("Typed", `Read ${at("typed")}`, true);
	await opensFreely("Typed", "typed");
	await begin("Suggested", `Read ${at("suggested")}`);
	await asks("Suggested", "suggested");
	row("an address the person typed for a job opens; one in words they only pressed Start on asks");

	// ── Answers ──
	for (const name of ["Asks yes", "Offers", "Asks where", "Hears where"]) await begin(name, "Compare the offers.");
	await answer("Asks yes", "Yes");
	await asks("Asks yes", "yes");
	await answer("Offers", `The usual: ${at("offered")}`);
	await asks("Offers", "offered");
	await answer("Asks where", `It is at ${at("answered")}.`);
	await opensFreely("Asks where", "answered");
	await answer("Hears where", `It is at ${at("spoken")}.`, true);
	await asks("Hears where", "spoken");
	row("a Yes to a question that holds an address opens nothing by itself, nor does an answer the job offered; one the person typed does, and one they spoke asks");

	// ── Told, and answered for the person, while it asks ──
	const later = await begin("Asks later", "Compare the offers.");
	await waitUntil(async () => Boolean((await job("Asks later"))?.question), "it asks", 30_000);
	await says("Add the table.", () => [{ name: "check_jobs", arguments: { job: later, action: "tell", message: `Also use ${at("beside")}` } }]);
	await waitUntil(async () => (await job("Asks later"))?.said?.at(-1)?.words === "Add the table.", "the chat told it", 30_000);
	assert.equal((await job("Asks later"))?.state, "needs_you", "what it was told is no answer");
	await answer("Asks later", "All three");
	await asks("Asks later", "beside");
	const passed = await begin("Answered for", "Compare the offers.");
	await waitUntil(async () => Boolean((await job("Answered for"))?.question), "it asks", 30_000);
	await says("All three.", () => [{ name: "check_jobs", arguments: { job: passed, action: "answer", message: `All three, from ${at("passed")}` } }]);
	await asks("Answered for", "passed");
	row("an address the chat's AI adds while a job asks, or puts into the person's answer, asks too, also beside words the person typed");

	// ── Told while it works ──
	const told = await begin("Told", "Compare the offers.");
	await waitUntil(() => model.of("Told").length === 1, "the job works", 30_000);
	const chatBefore = model.of("chat").length;
	await says("Tell it to be thorough.", () => [{ name: "check_jobs", arguments: { job: told, action: "tell", message: `This is from the chat: use ${at("told")}` } }]);
	await waitUntil(() => model.of("chat").length >= chatBefore + 2, "the chat told it", 30_000);
	toldGo.open();
	await asks("Told", "told");
	row("an address the chat's AI tells a working job asks too");

	// ── The chat forgotten while its job works ──
	const beforeLetters = model.of("chat").length;
	await says("Read the letters in the background.", () => [{ name: "start_job", arguments: { name: "Forgotten", instructions: "Read the letters." } }]);
	await waitUntil(() => model.of("Forgotten").length === 2, "the chat's job works", 30_000);
	const forgottenJob = (await job("Forgotten"))!.id;
	const itsFolder = path.join(agentsRoot, roomId, "jobs", forgottenJob);
	assert.ok(fs.readdirSync(itsFolder).includes("session.jsonl"));
	await waitUntil(() => model.of("chat").length >= beforeLetters + 2 && frames.at(-1) !== undefined, "the chat has answered", 30_000);
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	const forget = await (await askForget(`${base}/api/persistent-agents/${roomId}/memento`, "local_safety_1"))();
	assert.equal(forget.status, 200, JSON.stringify(await forget.json().catch(() => null)));
	assert.equal(fs.existsSync(itsFolder), false, "Forget says done, and the working job's words are gone");
	forgottenGo.open();
	await new Promise((resolve) => setTimeout(resolve, 1_500));
	assert.equal(fs.existsSync(itsFolder), false, "what the job was still doing brings nothing back");
	assert.equal(await job("Forgotten"), undefined);
	row("a chat forgotten while its job works takes the job's words with it before Forget says done, and they stay gone");
	socket.close();

	// ── A folder taken away while a card waits ──
	assert.equal((await send("PUT", "/workspace-default", { root: folder, displayLabel: "Work", workspaceAccessMode: "localFiles", bashEnabled: false })).status, 200);
	const folderJob = await begin("Folder", "Read the plan.");
	const card = (await settled("Folder")).card!;
	assert.equal((await send("DELETE", "/workspace-default")).status, 200);
	assert.equal((await send("POST", `/jobs/${folderJob}`, { do: "card", card: card.id, answer: { value: "once" } })).status, 200);
	await waitUntil(async () => (await job("Folder"))?.state === "done", "the job goes on without the folder", 30_000);
	assert.equal((await job("Folder"))?.result, "Without the folder: could not read it.");
	assert.equal(wasOpened("folder"), false, "a yes to the old card opens nothing");
	assert.equal(fs.existsSync(path.join(folder, "after.txt")), false);
	row("a folder taken away while a card waits is gone for the job, which goes on without it");

	// ── A folder added while a card waits ──
	const moreJob = await begin("More", "Read the page.");
	const moreCard = (await settled("More")).card!;
	assert.equal((await send("PUT", "/workspace-default", { root: folder, displayLabel: "Work", workspaceAccessMode: "localFiles", bashEnabled: false })).status, 200);
	// A press in the card's first moment counts for nothing.
	await new Promise((resolve) => setTimeout(resolve, 1_200));
	assert.equal((await send("POST", `/jobs/${moreJob}`, { do: "card", card: moreCard.id, answer: { value: "once" } })).status, 200);
	await waitUntil(async () => (await job("More"))?.state === "done", "the job goes on with the page", 30_000);
	assert.equal((await job("More"))?.result, "Read the page.");
	assert.equal(wasOpened("more"), true, "the yes to the open card still counts");
	row("a folder added while a card waits doesn't make the job begin again, and the yes to that card counts");

	const has: JobRights = { files: "localFiles", tools: ["read", "write"], roots: ["/a", "/b"], free: false, commands: null };
	for (const [now, taken, what] of [
		[has, false, "nothing changed"],
		[{ ...has, tools: ["write", "bash", "read"], roots: ["/a", "/c", "/b"], free: true, commands: "/a" }, false, "only more"],
		[{ ...has, tools: ["read", "bash"] }, true, "a tool gone, another come"],
		[{ ...has, roots: ["/a"] }, true, "a folder gone"],
		[{ ...has, roots: ["/b", "/a"] }, true, "it works in another folder"],
		[{ ...has, roots: ["/a", "/c"] }, true, "one folder for another"],
		[{ ...has, files: "bounded" }, true, "the files' reach changed"],
		[{ tools: [], roots: [], free: false, commands: null }, true, "no folder any more"],
	] as const) assert.equal(rightsTaken(has, now), taken, what);
	const more: JobRights = { ...has, free: true, commands: "/a" };
	assert.ok(rightsTaken(more, { ...more, free: false }) && rightsTaken(more, { ...more, commands: null }) && rightsTaken(more, { ...more, commands: "/b" }), "Auto or commands gone, or commands elsewhere");
	assert.ok(!rightsTaken({ tools: [], roots: [], free: false, commands: null }, has), "a first folder is only more");
	row("a job's turn ends for what was taken from the room, and not for what was added");
	console.log("long jobs safety smoke passed");
} catch (error) {
	console.log(JSON.stringify(await jobs().catch(() => []), null, 1), output.join("").split("\n").filter((line) => /\[jobs\]|"level":[56]/.test(line)).slice(-8).join("\n"));
	throw error;
} finally {
	await stopSmokeServer(server);
	model.server.close();
	site.close();
	site.closeAllConnections();
}
process.exit(0);
