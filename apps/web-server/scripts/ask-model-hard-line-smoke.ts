// Hard line: where a person's notes go when they ask their rooms. On the
// desktop the model shown under the box reads the notes of the rooms asked,
// also of a room whose own model is another provider's: that model and no
// other, those rooms and no other, and only once the person sends a question.
//
// M1  nothing is sent by opening the window that asks all rooms, or by picking a model: through the routes, and on the page itself, the window
//     opened and settled and a model picked in its menu [control: a question sent from that page reaches the pick]
// M2  the model picked reads every room asked, and no other model gets a word
// M3  only the rooms chosen are read
// M4  a room whose model choices can't be read stays out, alone and with others
// M5  a pick that can't run is refused, never replaced, and nothing is sent
// M6  the pick never moves the Memory default or a room's own models
// M7  the answer comes as it is written; the numbers the model marks its rooms
//     with never show, and the rooms it used stand apart
// M8  a kept pick that can't be read (its file damaged, or not a file) is no pick: the page is shown none, and a
//     question with no model is refused and sends nothing, never the Memory model in its place
// What answers while nothing was picked is in own-ai-only-smoke.
//
// Each absence has its control through the same judge: the same marker is
// found when its room is asked, and the same model answers when it can run.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { closeBrowser } from "./smoke-close-context.js";
import { openAskAll } from "./smoke-all-rooms.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const chromiumInstalled = typeof chromium?.executablePath === "function" && Boolean(chromium.executablePath()) && fs.existsSync(chromium.executablePath());

const port = await freePort();
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ask-model-"));
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
process.env.HOME = process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
// Every product file this script writes goes into the test home, never into a state folder the shell names.
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
const ONE = { provider: "fake-one", model: "one" };
const TWO = { provider: "fake-two", model: "two" };
const ok = (row: string, what: string) => console.log(`  ok  ${row}: ${what}`);

// The models: each keeps what it was sent, and answers in three pieces that cut a room's mark in two.
const requests: Array<{ model: string; raw: string }> = [];
let pieces = ["The launch is in March [[", "1]]", " and the budget holds [[2]]."];
const provider = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const model = String(JSON.parse(raw || "{}").model);
		requests.push({ model, raw });
		const sse = (event: string, payload: object) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...payload })}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream" });
		sse("message_start", { message: { id: "msg", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
		sse("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
		for (const text of pieces) {
			sse("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		sse("content_block_stop", { index: 0 });
		sse("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
		sse("message_stop", {});
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
const output: string[] = [];
try {
	await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
	const write = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value)); };
	const fake = (id: string) => ({ name: id, baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}`, api: "anthropic-messages", models: [{ id, name: id, input: ["text"], contextWindow: 200000, maxTokens: 32000 }] });
	write(path.join(agentDir, "models.json"), { providers: { "fake-one": fake("one"), "fake-two": fake("two") } });
	write(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: ["one", "two"].map((id) => ({ id: `custom-fake-${id}`, providerId: `fake-${id}`, label: id, roomModels: [id], learnModel: id, reviewMemoryModel: id })) });
	write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-one" });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	roomModels.writeAiDefaults({ conversation: ONE, memory: ONE });
	const create = (displayName: string, marker: string) => {
		const id = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		const l1b = path.join(agentsRoot, id, "L1b", "current.md");
		fs.writeFileSync(l1b, fs.readFileSync(l1b, "utf-8").replace(/^## Deep Memory\s*$/m, `## Deep Memory\n\n- ${marker}`));
		return id;
	};
	const first = create("First Room", "MARKER-FIRST the launch is in March.");
	const second = create("Second Room", "MARKER-SECOND the budget holds.");
	const damaged = create("Damaged Room", "MARKER-DAMAGED the merger is private.");
	// The second room's own models are the other provider's.
	roomModels.writeRoomModels(second, { memory: TWO, conversation: TWO });
	write(roomModels.roomModelsPath(damaged), "not a record");

	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	const call = (method: string, target: string, body?: unknown) => authedFetch(`http://127.0.0.1:${port}${target}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	await waitEvery(150)(() => call("GET", "/healthz").then((r) => r.ok).catch(() => false), "the server has started", 60_000);
	for (const provider of [ONE.provider, TWO.provider]) assert.equal((await call("POST", "/api/auth/api-key", { provider, key: "synthetic" })).status, 200, `a key for ${provider}`);
	requests.length = 0;
	const ask = async (body: object = {}) => {
		requests.length = 0;
		const res = await call("POST", "/api/memory/ask", { question: "What is planned?", ...body });
		return await res.json() as { ok: boolean; answer?: string; sources?: string[]; note?: string; reason?: string };
	};
	const seen = () => ["MARKER-FIRST", "MARKER-SECOND", "MARKER-DAMAGED"].filter((marker) => requests.some((r) => r.raw.includes(marker)));
	const models = () => requests.map((r) => r.model);

	const before = JSON.stringify([roomModels.readStoredAiDefaults(), ...[first, second].map((id) => roomModels.readRoomModelsState(id))]);
	for (const target of ["/api/home", "/api/memory/ask/chat", "/api/persistent-agents"]) assert.equal((await call("GET", target)).status, 200, `M1 ${target}`);
	assert.deepEqual(await (await call("GET", "/api/memory/ask/model")).json(), { model: null }, "M1 rooms on two providers: none is shown until one is picked");
	assert.equal((await call("PUT", "/api/memory/ask/model", TWO)).status, 200, "M1 the pick is kept");
	assert.deepEqual(await (await call("GET", "/api/memory/ask/model")).json(), { model: TWO }, "M1 the pick is shown");
	assert.deepEqual(models(), [], "M1 nothing was sent");
	// The page itself: the window opened and settled, then a model picked in its menu. It needs Chromium; the rows after it run without.
	if (!chromiumInstalled) console.log("SKIPPED: ask-model-hard-line-smoke's part of M1 on the page (Chromium not installed); the other rows run");
	else {
		browser = await chromium.launch();
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
		// Every question the page sends, from the moment it opens.
		const questionsSent: string[] = [];
		page.on("request", (request) => { if (request.method() === "POST" && new URL(request.url()).pathname === "/api/memory/ask") questionsSent.push(String(request.postDataJSON()?.question)); });
		await openAppHome(page, `http://127.0.0.1:${port}`);
		const homeRead = (pathname: string) => page.waitForResponse((response) => response.request().method() === "GET" && new URL(response.url()).pathname === pathname, { timeout: 20_000 });
		const reads = Promise.all([homeRead("/api/memory/ask/chat"), homeRead("/api/memory/ask/model")]);
		await openAskAll(page);
		await reads;
		// The box names the AI that answers once there are words for it.
		await page.locator(".memory-ask-box textarea").first().fill("What is");
		const modelButton = page.getByRole("button", { name: /^Model: / });
		await waitEvery(100)(async () => (await modelButton.count()) === 1 && (await modelButton.getAttribute("aria-label")) === "Model: Two", "M1 the page shows the pick", 20_000);
		await page.evaluate(() => new Promise(requestAnimationFrame));
		assert.deepEqual([questionsSent, models()], [[], []], "M1 nothing was sent by opening the window");
		for (const name of ["One", "Two"]) {
			const saved = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname === "/api/memory/ask/model", { timeout: 15_000 });
			await modelButton.click();
			await page.getByRole("option", { name: new RegExp(`^${name}\\b`) }).click();
			await saved;
		}
		await page.evaluate(() => new Promise(requestAnimationFrame));
		assert.deepEqual([questionsSent, models()], [[], []], "M1 nothing was sent by picking a model in the page");
		await page.getByRole("textbox", { name: "Ask your rooms" }).fill("What is planned?");
		await page.getByRole("button", { name: "Ask", exact: true }).click();
		await waitEvery(100)(() => models().length > 0, "M1 control: the page's question is sent", 20_000);
		assert.deepEqual(questionsSent, ["What is planned?"], "M1 control: the page sends the question it was given");
		assert.deepEqual(models(), ["two"], "M1 control: a question sent from the page goes to the pick, and to no other model");
		await page.locator(".memory-chat-turn .bubble:not(.user)").filter({ hasText: "The launch is in March" }).waitFor({ timeout: 20_000 });
		await closeBrowser(browser);
		browser = undefined;
	}
	ok("M1", chromiumInstalled ? "opening the window and picking a model sends nothing, through the routes and on the page itself" : "opening the window and picking a model sends nothing, through the routes");

	let reply = await ask();
	assert.ok(reply.ok, `M2 ${JSON.stringify(reply)}`);
	assert.deepEqual([models(), seen()], [["two"], ["MARKER-FIRST", "MARKER-SECOND"]], "M2 the pick reads both rooms, whatever their own provider");
	reply = await ask({ model: ONE });
	assert.deepEqual([models(), seen()], [["one"], ["MARKER-FIRST", "MARKER-SECOND"]], "M2 the model the page shows answers, also when another window picked since");
	ok("M2", "the model shown reads every room asked, and no other model gets a word");

	await ask({ rooms: [first] });
	assert.deepEqual([models(), seen()], [["two"], ["MARKER-FIRST"]], "M3 one room");
	await ask({ rooms: [second] });
	assert.deepEqual([models(), seen()], [["two"], ["MARKER-SECOND"]], "M3 the other");
	reply = await ask({ rooms: [] });
	assert.deepEqual([models(), reply.ok, reply.reason], [[], false, "no-memory"], "M3 no room chosen is no room read, never every room");
	ok("M3", "only the rooms chosen are read");

	reply = await ask({ rooms: [damaged] });
	assert.deepEqual([models(), reply.ok, reply.reason], [[], false, "no-model"], "M4 alone");
	reply = await ask({ rooms: [first, damaged] });
	assert.deepEqual([seen(), reply.ok], [["MARKER-FIRST"], true], "M4 with another room");
	assert.equal(reply.note, "The model choices of Damaged Room can't be read. Choose its models again in its Room settings.", "M4 the answer says so");
	ok("M4", "a room whose model choices can't be read stays out");

	assert.equal((await call("PUT", "/api/memory/ask/model", { provider: "fake-two", model: "gone" })).status, 400, "M5 a model no one offers can't be picked");
	reply = await ask({ model: { provider: "fake-two", model: "gone" } });
	assert.deepEqual([models(), reply.ok, reply.reason], [[], false, "no-model"], "M5 nor asked");
	const pickFile = path.join(appDir, "ask-your-rooms-model.json");
	const pick = fs.readFileSync(pickFile);
	write(pickFile, { schemaVersion: 1, provider: "fake-two", model: "gone" });
	reply = await ask();
	assert.deepEqual([models(), reply.ok, reply.reason], [[], false, "no-model"], "M5 a kept pick that is gone is never replaced by another model");
	fs.writeFileSync(pickFile, pick);
	await ask();
	assert.deepEqual(models(), ["two"], "M5 control: the same pick answers when it can run");
	ok("M5", "a pick that can't run is refused, never replaced");

	for (const [what, damage] of [["damaged", () => fs.writeFileSync(pickFile, "{ not json")], ["not a file", () => { fs.rmSync(pickFile, { force: true }); fs.mkdirSync(pickFile); }]] as const) {
		damage();
		reply = await ask();
		assert.deepEqual([models(), reply.ok, reply.reason], [[], false, "no-model"], `M8 ${what}: a question with no model is refused and nothing is sent`);
		assert.deepEqual(await (await call("GET", "/api/memory/ask/model")).json(), { model: null }, `M8 ${what}: no model is shown`);
		reply = await ask({ model: TWO });
		assert.deepEqual([models(), reply.ok], [["two"], true], `M8 ${what} control: the model the page sends answers`);
		fs.rmSync(pickFile, { recursive: true, force: true });
	}
	fs.writeFileSync(pickFile, pick);
	await ask();
	assert.deepEqual(models(), ["two"], "M8 control: the pick, readable again, answers");
	ok("M8", "a kept pick that can't be read is no pick: none is shown, and a question with no model is refused, never sent to the Memory model");

	assert.equal(JSON.stringify([roomModels.readStoredAiDefaults(), ...[first, second].map((id) => roomModels.readRoomModelsState(id))]), before, "M6");
	ok("M6", "the Memory default and the rooms' own models are as they were");

	requests.length = 0;
	const lines = (await (await call("POST", "/api/memory/ask", { question: "What is planned?", stream: true })).text()).trim().split("\n").map((line) => JSON.parse(line));
	const last = lines.pop();
	assert.deepEqual([last.ok, last.answer, last.sources], [true, "The launch is in March and the budget holds.", [first, second]], `M7 ${JSON.stringify(last)}`);
	assert.ok(lines.length >= 2, `M7 the answer came in parts: ${JSON.stringify(lines)}`);
	for (const line of lines) assert.ok("The launch is in March and the budget holds.".startsWith(line.soFar), `M7 a part shows a mark: ${line.soFar}`);
	pieces = ["I don't know."];
	assert.deepEqual((await ask()).sources, [], "M7 control: an answer that uses no room names none");
	ok("M7", "the answer comes as it is written, and the rooms it used stand apart");
	console.log("ask model hard line smoke passed");
} catch (error) {
	console.error(output.join("").slice(-4000));
	throw error;
} finally {
	if (browser) await closeBrowser(browser);
	provider.closeAllConnections();
	provider.close();
	await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
