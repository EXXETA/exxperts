// Hard line: with several AIs connected, a room's notes reach only the AI the room itself chats with, unless the person
// picked another one to answer on Home. On a real server, with two providers that keep every word they are sent.
//
// The trap: every install keeps a default for memory work, on the provider connected first. No page on the desktop shows
// it, so a room moved to another provider must never have its notes read by that one.
//
// OA6 Ask your rooms, nothing picked: rooms on one AI are answered by that one, never by the hidden default
// OA7 rooms on two AIs, and none answered on Home yet: none is picked for the person. No model is shown, and a question
//     or a round table without a pick is refused and sends nothing, also when the page names one [control: once picked, it answers]
// OA8 the AI that answered on Home last counts as picked: it is shown and answers, also where rooms are on two AIs, their
//     defaults moved or the chat was cleared; the rooms of a round table, each on its own AI, are no such answer
// OA9 that AI signed out: it is named, nobody takes its place and nothing is sent; its model withdrawn: another of the same company
// OA10 only one AI connected, rooms on two: it is shown, and answers once the page has shown it, never before
// OA11 nothing picked: Home takes the model new rooms start with where it is on the account that answered there last, or on
//     the one all rooms chat with; on another one it stays, though that one is connected; a pick stays whatever new rooms get
//
// Run: npm run smokes -- own-ai-only-smoke

import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-own-ai-"));
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
process.env.HOME = process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
const ok = (row: string, what: string) => console.log(`  ok  ${row}: ${what}`);

/** Connected first, so the hidden default; and the one the rooms chat with. Each has a second, smaller model. */
const FIRST = { provider: "fake-first", model: "first" }, OWN = { provider: "fake-own", model: "own" }, OWN_SMALL = { provider: "fake-own", model: "own-small" };
const sent: Array<{ model: string; raw: string }> = [];
const provider = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		sent.push({ model: String(JSON.parse(raw || "{}").model), raw });
		const chunk = (choice: object, more = {}) => res.write(`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, ...choice }], ...more })}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream" });
		chunk({ delta: { role: "assistant", content: raw.includes("what the room") ? '{"jobs":[{"note":"n1","job":"Draft the harbour budget"}]}' : "The harbour budget is open." }, finish_reason: null });
		chunk({ delta: {}, finish_reason: "stop" }, { usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } });
		res.end("data: [DONE]\n\n");
	});
});

const port = await freePort();
async function call(method: string, target: string, body?: unknown): Promise<any> {
	const res = await fetch(`http://127.0.0.1:${port}${target}`, { method, headers: { ...SMOKE_AUTH_HEADERS, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
	const text = await res.text();
	assert.ok(res.ok, `${method} ${target}: ${res.status} ${text.slice(0, 300)}`);
	// A round table tells as it goes: its last line is what came of it.
	return text ? JSON.parse(text.trim().split("\n").at(-1)!) : null;
}
/** Who was sent words that hold `mark`, each once. */
const readBy = (mark: string) => [...new Set(sent.filter((one) => one.raw.includes(mark)).map((one) => one.model))];

let server: ChildProcessWithoutNullStreams | undefined;
try {
	await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
	const write = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
	const fake = (...ids: string[]) => ({ name: ids[0], baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`, api: "openai-completions", models: ids.map((id) => ({ id, name: id, input: ["text"], contextWindow: 200000, maxTokens: 32000 })) });
	const keys = { "fake-first": { type: "api_key", key: "synthetic-first" }, "fake-own": { type: "api_key", key: "synthetic-own" } };
	write(path.join(agentDir, "models.json"), { providers: { "fake-first": fake("first"), "fake-own": fake("own", "own-small") } });
	write(path.join(agentDir, "auth.json"), keys);
	write(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake-first", providerId: "fake-first", label: "First", roomModels: ["first"], learnModel: "first", reviewMemoryModel: "first" }, { id: "custom-fake-own", providerId: "fake-own", label: "Own", roomModels: ["own", "own-small"], learnModel: "own", reviewMemoryModel: "own" }] });
	write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-first", defaults: { conversation: FIRST, memory: FIRST } });

	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.resume();
	server.stderr.resume();
	await waitForServer(server, `http://127.0.0.1:${port}`, 60_000);
	const roomModels = await import("../src/room-models.js");
	const agents = await import("../src/persistent-agents.js");
	const room = async (displayName: string, mark: string): Promise<string> => {
		const id = (await call("POST", "/api/persistent-agents", { displayName, userName: "Synthetic User" })).agent.agentId;
		await call("PUT", `/api/persistent-agents/${id}/memory-switch`, { on: true });
		await call("POST", `/api/persistent-agents/${id}/memory/entries`, { kind: "item", text: `${mark} the harbour budget is still open` });
		return id;
	};
	/** A chat under way in the room, on this AI. */
	const chatOn = (id: string, model: typeof OWN) => {
		agents.writePersistentAgentThread(id, "thread-own-ai", { state: "active", model, modelChosen: true, items: [{ kind: "user", id: "u1", text: "Hello" }, { kind: "assistant", id: "a1", text: "Hello." }] } as never);
		agents.writePersistentAgentRuntimeState(id, { state: "standby", activeThreadId: "thread-own-ai", model } as never);
	};

	const picked = await room("Picked", "MARK-PICKED");
	roomModels.writeRoomModels(picked, { conversation: OWN });
	assert.equal(roomModels.resolveRoomModel(picked, "memory").chosen?.provider, FIRST.provider, "OA6 the trap is set: the hidden default is on the other provider");
	const follows = await room("Follows", "MARK-FOLLOWS");
	roomModels.writeAiDefaults({ conversation: OWN });
	// A chat under way on another AI than the one the room's next chat starts on.
	const moved = await room("Moved", "MARK-MOVED");
	roomModels.writeRoomModels(moved, { conversation: FIRST });
	chatOn(moved, OWN);

	// From here Home's question. The one room on the first AI moves over, so all are on one.
	roomModels.writeRoomModels(moved, { conversation: OWN });
	const question = { question: "What is open?" };
	const askHome = async (body: object = {}) => { sent.length = 0; return call("POST", "/api/memory/ask", { ...question, ...body }); };
	const shown = async () => (await call("GET", "/api/memory/ask/model")).model;
	assert.deepEqual(await shown(), OWN, "OA6 the model shown under the box");
	assert.equal((await askHome()).ok, true, "OA6 it answers");
	assert.deepEqual([[...new Set(sent.map((one) => one.model))], readBy("MARK-PICKED")], [["own"], ["own"]], "OA6 it alone reads the notes");
	ok("OA6", "with every room on one AI, that one answers on Home");

	// Nothing was asked on Home yet, as far as the computer knows.
	const usage = path.join(appDir, "usage.jsonl"), pickFile = path.join(appDir, "ask-your-rooms-model.json");
	const rows = () => fs.readFileSync(usage, "utf-8").split("\n").filter((line) => line.includes('"hivemind"')).map((line) => JSON.parse(line));
	const neverAsked = async () => {
		await call("DELETE", "/api/memory/ask/chat");
		fs.writeFileSync(usage, fs.readFileSync(usage, "utf-8").split("\n").filter((line) => !line.includes('"hivemind"')).join("\n"));
		fs.rmSync(pickFile, { force: true });
	};
	await neverAsked();
	const other = await room("Other", "MARK-OTHER");
	roomModels.writeRoomModels(other, { conversation: FIRST });
	assert.equal(await shown(), null, "OA7 no model is shown");
	for (const body of [{}, { model: FIRST }, { model: OWN }]) {
		const reply = await askHome(body);
		assert.deepEqual([reply.ok, reply.reason, sent.length], [false, "no-model", 0], `OA7 refused: ${JSON.stringify(body)}`);
	}
	sent.length = 0;
	const table = await call("POST", "/api/round-table", { id: "own-ai-table-1", ...question, rooms: [picked, other], model: FIRST });
	assert.deepEqual([table.ok, table.reason, sent.length], [false, "no-model", 0], "OA7 a round table");
	assert.equal((await askHome({ model: FIRST, modelPicked: true })).ok, true, "OA7 control: one just picked, its save still on its way, answers");
	await neverAsked();
	assert.equal((await askHome({ rooms: [picked, follows], model: OWN })).ok, true, "OA7 control: rooms that all chat with the AI named are answered by it");
	await call("PUT", "/api/memory/ask/model", FIRST);
	assert.deepEqual(await shown(), FIRST, "OA7 the pick is shown");
	assert.equal((await askHome()).ok, true, "OA7 control: picked, it answers");
	assert.deepEqual([readBy("MARK-PICKED"), readBy("MARK-OTHER")], [["first"], ["first"]], "OA7 control: and reads the rooms asked");
	ok("OA7", "with rooms on two AIs, the person picks which one answers before a word is sent");

	await neverAsked();
	/** Asked as the page does, so the answer stands in the chat. Then as an install from before answers were kept as the pick. */
	const askInChat = async (body: object, table = false) => {
		const { chat } = await call("GET", "/api/memory/ask/chat");
		const reply = table
			? await call("POST", "/api/round-table", { id: `own-ai-table-${Date.now()}`, ...question, rooms: [picked, other], chatId: chat.chatId, ...body })
			: await askHome({ chatId: chat.chatId, ...body });
		const kept = fs.existsSync(pickFile);
		fs.rmSync(pickFile, { force: true });
		return { reply, kept };
	};
	await askInChat({ model: FIRST, modelPicked: true }, true);
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.deepEqual([...new Set(rows().map((row) => row.provider))].sort(), [FIRST.provider, OWN.provider], "OA8 control: the rooms of a round table left rows of both");
	assert.equal(await shown(), null, "OA8 a round table picks nobody");
	const { reply: answered, kept } = await askInChat({ model: OWN, modelPicked: true });
	assert.deepEqual([answered.ok, kept], [true, true], "OA8 an answer is kept as the pick");
	await askInChat({ model: FIRST, modelPicked: true }, true);
	assert.deepEqual(await shown(), OWN, "OA8 the last answer's AI is shown, from the chat alone");
	fs.rmSync(pickFile);
	roomModels.writeAiDefaults({ conversation: FIRST, memory: FIRST });
	assert.deepEqual(await shown(), OWN, "OA8 also once the defaults moved");
	assert.equal((await askHome()).ok, true, "OA8 it answers");
	assert.deepEqual([...new Set(sent.map((one) => one.model))], ["own"], "OA8 it alone");
	await call("DELETE", "/api/memory/ask/chat");
	assert.deepEqual(await shown(), OWN, "OA8 and once the chat is cleared");
	ok("OA8", "the AI that answered on Home last goes on answering there");

	await neverAsked();
	await askInChat({ model: OWN_SMALL, modelPicked: true });
	assert.deepEqual(await shown(), OWN_SMALL, "OA9 control: the very model that answered");
	fs.rmSync(pickFile);
	write(path.join(agentDir, "auth.json"), { "fake-first": keys["fake-first"] });
	assert.deepEqual(await shown(), OWN_SMALL, "OA9 signed out, it is still the one named");
	for (const body of [{}, { model: OWN_SMALL }]) {
		const reply = await askHome(body);
		assert.deepEqual([reply.ok, reply.reason, sent.length], [false, "no-model", 0], `OA9 nobody takes its place: ${JSON.stringify(body)}`);
	}
	write(path.join(agentDir, "auth.json"), keys);
	fs.rmSync(pickFile);
	fs.writeFileSync(usage, fs.readFileSync(usage, "utf-8").replaceAll('"own-small"', '"own-withdrawn"'));
	assert.deepEqual(await shown(), OWN, "OA9 a model that is no longer offered gives way to one of the same company");
	ok("OA9", "where it can't answer, no other company's AI takes its place");

	await neverAsked();
	write(path.join(agentDir, "auth.json"), { "fake-first": keys["fake-first"] });
	assert.deepEqual(await shown(), FIRST, "OA10 the only one connected is shown");
	const unseen = await askHome();
	assert.deepEqual([unseen.ok, sent.length], [false, 0], "OA10 a question from a page that showed no name sends nothing");
	assert.equal((await askHome({ model: FIRST })).ok, true, "OA10 shown, it answers");
	assert.deepEqual([...new Set(sent.map((one) => one.model))], ["first"], "OA10");
	write(path.join(agentDir, "auth.json"), keys);
	assert.deepEqual(await shown(), FIRST, "OA10 and stays when another is connected");
	ok("OA10", "the only AI connected answers, once its name was shown");

	await neverAsked();
	roomModels.writeAiDefaults({ conversation: OWN });
	const newRooms = (conversation: object) => call("PUT", "/api/ai/defaults", { conversation });
	await askInChat({ model: OWN, modelPicked: false }).then(({ reply }) => assert.equal(reply.ok, false, "OA11 control: rooms are on two AIs"));
	assert.equal((await askHome({ rooms: [picked, follows], model: OWN })).ok, true);
	await newRooms(OWN_SMALL);
	assert.deepEqual(await shown(), OWN_SMALL, "OA11 on the same account Home follows");
	assert.equal((await askHome({ model: OWN })).ok, true, "OA11 a page that still shows the one before is answered by it");
	assert.equal((await askHome()).ok, true, "OA11 it answers");
	assert.deepEqual([...new Set(sent.map((one) => one.model))], ["own-small"], "OA11 it alone");
	await newRooms(FIRST);
	assert.equal((await askHome()).ok, true);
	assert.deepEqual([await shown(), [...new Set(sent.map((one) => one.model))]], [OWN_SMALL, ["own-small"]], "OA11 on another account Home stays");
	for (const id of [picked, other]) roomModels.writeRoomModels(id, { conversation: FIRST });
	assert.equal((await askHome({ rooms: [picked, other] })).ok, true);
	assert.deepEqual([...new Set(sent.map((one) => one.model))], ["first"], "OA11 once every room asked is on the other one, so is Home");
	await call("PUT", "/api/memory/ask/model", OWN);
	await newRooms(OWN_SMALL);
	assert.deepEqual(await shown(), OWN, "OA11 a pick on Home stays");
	assert.equal((await askHome()).ok, true);
	assert.deepEqual(await shown(), OWN, "OA11 also after an answer");
	ok("OA11", "Home goes along with the AI for new rooms until one is picked there, and never to another account by itself");
	console.log("own ai only smoke passed");
} finally {
	await stopSmokeServer(server);
	provider.closeAllConnections();
	provider.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}
