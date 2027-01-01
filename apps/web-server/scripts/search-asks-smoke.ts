// A web search that would take a word of the person's files along (search-asks.ts). A real server, a scripted model and a
// stand-in search engine that keeps what it was sent.
//
// - a long job asks before such a search, naming the word and the search engine, once for a word also when two searches come
//   in one message; a no holds for that word, and nothing of it is sent; a search without one just goes;
// - its card and its report list what was sent, by the app's own record, and nothing that wasn't;
// - after a change to the finished job it asks again;
// - the chat asks the same in every room, once for a word in the whole chat; Allow for this room ends the questions, and
//   the room's switch brings them back; a search without a private word, or for a town of the notes, just goes.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";

import { openPagesReach } from "../src/room-jobs/job-pages-words.js";
import type { RoomJobView } from "../src/room-jobs/job-view.js";
import { askMeFirst } from "./ask-me-first.js";
import { longJobsModel } from "./long-jobs-model.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-search-asks-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const searched: string[] = [];
const engine = http.createServer((req, res) => {
	searched.push(new URL(String(req.url), "http://engine").searchParams.get("q") ?? "");
	res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: [{ title: "A camp", url: "https://camp.example/", content: "By the lake." }] }));
});
await new Promise<void>((resolve) => engine.listen(0, "127.0.0.1", resolve));

const LETTER = "Dear Robin, we meet at the Lac de Quarnelle. Please bring Mirela's papers. We stay at Green Lake Road.";
const search = (...queries: string[]) => ({ calls: queries.map((query) => ({ name: "web_search", arguments: { query } })) });
const read = { calls: [{ name: "read_file", arguments: { name: "letter.txt" } }] };
const told = new Map<string, string[]>();
let chat: Array<ReturnType<typeof search> | typeof read> = [];
const model = longJobsModel({
	"chat": ({ results }) => { told.set("chat", results); return chat[results.length] ?? { words: `Chat: ${results.length} done.` }; },
	"Find a camp": ({ told: words, results }) => {
		if (words === "Look once more") return [search("Quarnelle camping open in May"), search("Green Lake Road shops"), search("green lake ferry")][results.length] ?? { words: "Looked again." };
		told.set("Find a camp", results);
		if (results.length === 0) return read;
		if (results.length === 1) return search("Lac de Quarnelle camping", "Quarnelle campsite prices", "campsite with tents");
		if (results.length === 4) return search("Mirela passport rules");
		if (results.length === 5) return search("passport rules for MIRELA");
		return { words: "Camps by the lake. Only general words went into searches." };
	},
});
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Trips", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const port = await keptPort(), base = `http://127.0.0.1:${port}`, room = `/api/persistent-agents/${roomId}`;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_SEARCH_PROVIDER: "searxng", EXXETA_SEARCH_BASE_URL: `http://127.0.0.1:${(engine.address() as AddressInfo).port}` }) });
const send = async (where: string, body: unknown, method = "POST"): Promise<any> => {
	const response = await authedFetch(`${base}${room}${where}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const said = await response.text();
	assert.ok(response.ok, `${where}: ${response.status} ${said}`);
	return JSON.parse(said);
};
const job = async (): Promise<RoomJobView> => ((await (await authedFetch(`${base}/api/room-jobs`)).json()) as { jobs: RoomJobView[] }).jobs[0]!;
const asks = async (title: string) => {
	await waitUntil(async () => (await job()).card?.title === title, `the job asks “${title}” (${JSON.stringify((await job()).card)})`, 30_000);
	// The bridge takes no yes right after another.
	await new Promise((resolve) => setTimeout(resolve, 900));
	return job();
};
const answer = async (now: RoomJobView, how: unknown) => send(`/jobs/${now.id}`, { do: "card", card: now.card!.id, answer: how });

try {
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	askMeFirst(base);
	await send("/files", { filename: "letter.txt", contentBase64: Buffer.from(LETTER).toString("base64") });

	// ── A long job ──
	await send("/jobs", { name: "Find a camp", instructions: "Find a camp where we meet. Many campsites have tents.", typed: true });
	let now = await asks("Tell SearXNG or DuckDuckGo “Lac de Quarnelle” from your files?");
	assert.equal(now.card!.detail, "Lac de Quarnelle camping", "the search stands on the card as it would go out");
	assert.deepEqual(searched.filter((query) => /Quarnelle/.test(query)), [], "nothing of it was sent before the yes");
	await answer(now, { value: "once" });
	now = await asks("Tell SearXNG or DuckDuckGo “Mirela” from your files?");
	assert.deepEqual([...searched].sort(), ["Lac de Quarnelle camping", "Quarnelle campsite prices", "campsite with tents"], "one yes holds for the word, and a search without one needs none");
	await answer(now, { notNow: true });
	await waitUntil(async () => (await job()).state === "done", "the job ends without another question", 30_000);
	assert.ok(!searched.some((query) => /mirela/i.test(query)), "nothing was sent after the no");
	assert.match(told.get("Find a camp")![5]!, /Not searched: the person didn't allow this search\. Search again without “MIRELA”/);
	row("a job asks before a search takes a word from a file along, once for each word, and a no holds for it");

	now = await job();
	assert.deepEqual([...now.searches!].sort((a, b) => (a.query < b.query ? -1 : 1)), ["Lac de Quarnelle camping", "Quarnelle campsite prices", "campsite with tents"].map((query) => ({ query, by: "SearXNG" })));
	assert.deepEqual(now.refused, ["“Search for Mirela passport rules”"]);
	assert.equal(now.refusedSites, undefined, "a search is no site to open after all");
	row("its card lists what was really sent, whatever the AI says of it");

	await send(`/jobs/${now.id}`, { do: "tell", words: "Look once more" });
	await answer(await asks("Tell SearXNG or DuckDuckGo “Quarnelle” from your files?"), { notNow: true });
	await answer(await asks("Tell SearXNG or DuckDuckGo “Green Lake Road” from your files?"), { value: "once" });
	await waitUntil(async () => (await job()).state === "done", "it ends again", 30_000);
	assert.deepEqual(searched.slice(3), ["Green Lake Road shops", "green lake ferry"]);
	row("a change to a finished job asks again, and for a place of everyday words once, as a whole");

	// ── The chat ──
	let conversations = 0;
	/** One message of the person for each `turns`, in one conversation; what was asked and what was searched for. `answers`: what each question gets. */
	const talk = async (turns: { says: string; does: typeof chat }[], answers: string[]) => {
		const conversation = `local_search_${++conversations}`;
		await send(`/threads/${conversation}`, { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }, "PUT");
		const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?persistentAgentId=${roomId}&conversationId=${conversation}&modelProvider=openai-compatible&model=room-model`, { headers: { ...SMOKE_AUTH_HEADERS } });
		const frames: any[] = [], cards: any[] = [], before = searched.length, replies: string[] = [];
		socket.on("message", (data: unknown) => {
			const frame = JSON.parse(String(data));
			frames.push(frame);
			if (frame.type !== "ui_request" || frame.kind === "status") return;
			cards.push(frame);
			const value = answers.shift() ?? "once";
			setTimeout(() => socket.send(JSON.stringify({ type: "ui_response", id: frame.id, value })), 1_000);
		});
		await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the chat is open", 30_000);
		for (const { says, does } of turns) {
			const from = frames.length;
			chat = does;
			socket.send(JSON.stringify({ type: "prompt", text: says }));
			await waitUntil(() => frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), `the chat answers (${JSON.stringify(told.get("chat"))})`, 40_000);
			replies.push(...(told.get("chat") ?? []));
		}
		socket.close();
		await waitUntil(() => socket.readyState === WebSocket.CLOSED, "the chat is closed", 10_000);
		return { cards: cards.map(({ kind, title, detail, lasting }) => ({ kind, title, detail, lasting })), searched: searched.slice(before), told: replies };
	};
	const question = (words: string, detail: string, from = "your files") => ({ kind: "site", title: `Tell SearXNG or DuckDuckGo “${words}” from ${from}?`, detail, lasting: true });
	const letter = { says: "Read my letter and look it up", does: [read, search("Quarnelle weather"), search("Quarnelle boats")] };

	const twice = await talk([letter, { says: "And where can we eat there?", does: [search("restaurants Quarnelle")] }], ["once"]);
	assert.deepEqual(twice, { ...twice, cards: [question("Quarnelle", "Quarnelle weather")], searched: ["Quarnelle weather", "Quarnelle boats", "restaurants Quarnelle"] });
	row("the chat of any room asks before a search takes a word from a file along, once for that word in the whole chat");

	const refused = await talk([letter, { says: "And where can we eat there?", does: [search("restaurants Quarnelle")] }], ["decline", "decline"]);
	assert.deepEqual(refused.searched, [], "nothing of it is sent after a no");
	assert.deepEqual(refused.cards, [question("Quarnelle", "Quarnelle weather"), question("Quarnelle", "restaurants Quarnelle")], "a no holds for the answer");
	assert.match(refused.told[1]!, /Not searched: the person didn't allow this search\. Search again without “Quarnelle”/);
	row("a no holds for the answer, and nothing of it is sent");

	const notes = agents.createPersistentAgentInstance(roomId), file = notes.l1bCurrentPath(notes.readAgentJson());
	fs.appendFileSync(file, "\n- Lives in Basel with Mirela Quendoz. Likes jazz and train rides, wants a window seat. Has a Miele W1. Takes sertraline.\n");
	const everyday = ["jazz concerts Basel this weekend", "window seat on night trains", "Miele W1 manual", "best tent for two", "libwebkit2gtk40 missing"];
	const calm = await talk([{ says: "Find me something nice", does: everyday.map((query) => search(query)) }], []);
	assert.deepEqual([calm.cards, calm.searched], [[], everyday], "an ordinary search asks nothing");
	const person = await talk([{ says: "Find me something nice", does: [search("Mirela Quendoz concerts"), search("sertraline and wine")] }], ["once", "decline"]);
	assert.deepEqual(person.cards, [question("Mirela Quendoz", "Mirela Quendoz concerts", "this room's notes"), question("sertraline", "sertraline and wine", "this room's notes")]);
	assert.deepEqual(person.searched, ["Mirela Quendoz concerts"]);
	assert.deepEqual((await talk([{ says: "Does sertraline go with wine?", does: [search("sertraline and wine")] }], [])).cards, [], "what the person asks for themselves is searched for");
	row("of the notes a name and a medicine ask; a town, a hobby and a brand don't, and nothing the person wrote");

	assert.deepEqual(await (await authedFetch(`${base}${room}/search-asks`)).json(), { asks: true });
	const always = await talk([letter], ["room"]);
	assert.deepEqual([always.cards.length, always.searched], [1, ["Quarnelle weather", "Quarnelle boats"]]);
	assert.deepEqual(await (await authedFetch(`${base}${room}/search-asks`)).json(), { asks: false });
	assert.deepEqual((await talk([letter], [])).cards, [], "no question in the next chat either");
	assert.deepEqual(await send("/search-asks", { asks: true }, "PUT"), { asks: true });
	assert.equal((await talk([letter], ["once"])).cards.length, 1);
	assert.equal((await authedFetch(`${base}${room}/search-asks`, { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" })).status, 400);
	row("Allow for this room ends the questions in the room, and its switch brings them back");
	assert.match(openPagesReach(false), /It still asks before words from your files, mail or notes go to a new site or into a web search\.$/);
	assert.match(openPagesReach(true), /go to a new site\. Once it has read a file or a mail, it asks before a web search takes such words along too\.$/);
	row("a job's question about its pages says what holds for searches, also where the AI's company makes them");
	console.log("search asks smoke passed");
} catch (error) {
	console.log(JSON.stringify({ job: await job().catch(() => null), searched, told: [...told] }, null, 1).slice(0, 6_000));
	throw error;
} finally {
	await stopSmokeServer(server);
	for (const each of [model.server, engine]) { each.closeAllConnections(); each.close(); }
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
