// Hard line: where a person's Ask your rooms chat is kept. Their questions,
// and the answers made from their rooms' memory, are kept only in their own
// chat file (ask-your-rooms/chat.json in the app's state folder), never in a
// room's folder, the logs or the browser's storage; New chat leaves them in no
// file at all; and where nothing may be kept (a remote device, a shared
// server without the askChatFolder slot), nothing is written.
//
// H1  the words are in the chat file only, and after New chat in no file
// H2  a write cut halfway leaves the old file readable, and New chat then
//     leaves no copy holding the old words; a removal that fails keeps the
//     chat on screen with its line
// H3  a chat file that can't be read is never overwritten by a question
// H4  past 200 questions a question is refused before any model call
// H5  a remote device reaches neither chat route and its question keeps
//     nothing; a shared server without the slot writes nothing
// H7  a chat from 0.17.1 with questions that were stopped opens whole
// H8  Stop keeps what was already written, until a room it may be of is deleted for good
// H9  Clear chat in two windows: Undo works in either
//
// Each absence has its control through the same judge: the scan that finds no
// words after New chat finds them in the chat file before it, and a refused
// question has an allowed neighbour that reaches the model.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { openAskAll } from "./smoke-all-rooms.js";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, killSmokeServer } from "./smoke-server-process.js";
import { smokeServerArgs } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const chromiumInstalled = typeof chromium?.executablePath === "function" && Boolean(chromium.executablePath()) && fs.existsSync(chromium.executablePath());

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const same = (actual: unknown, expected: unknown, message: string) => assert(JSON.stringify(actual) === JSON.stringify(expected), `${message}: ${JSON.stringify(actual)}`);

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const killPreload = pathToFileURL(path.join(scriptDir, "kill-at-write-preload.mjs")).href;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ask-chat-hard-line-"));
const home = path.join(tempRoot, "home");
const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(home, ".exxperts", "agent");
const appDir = path.join(home, ".exxperts", "app");
const askFolder = path.join(appDir, "ask-your-rooms");
const chatFile = path.join(askFolder, "chat.json");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: repoRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

// The model: answers "AWORD-x" to a question holding "QWORD-x", and counts what it is asked. "QWORD-none.." gets no
// word and "QWORD-half.." only the first ones, until the question is stopped.
let modelCalls = 0;
const provider = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		modelCalls++;
		const body = JSON.parse(raw || "{}");
		const asked = [...JSON.stringify(body.messages ?? "").matchAll(/QWORD-(\w+)/g)].pop()?.[1] ?? "none";
		const sse = (event: string, payload: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		sse("message_start", { type: "message_start", message: { id: `msg_${modelCalls}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
		sse("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
		if (asked.startsWith("none")) return;
		sse("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `AWORD-${asked} from memory.` } });
		if (asked.startsWith("half")) return;
		sse("content_block_stop", { type: "content_block_stop", index: 0 });
		sse("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
		sse("message_stop", { type: "message_stop" });
		res.end();
	});
});

/** Every file under `root` whose bytes hold `word`, relative to `root`. */
function filesHolding(root: string, word: string): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			// portability-ok: every path this is compared with is made by path.relative too, so the separators agree.
			else if (entry.isFile() && fs.readFileSync(full).includes(word)) found.push(path.relative(root, full));
		}
	};
	walk(root);
	return found.sort();
}
const CHAT_FILE = path.relative(home, chatFile);

type Child = { process: ChildProcessWithoutNullStreams; output: string[]; base: string };
async function startServer(options: { shared?: boolean; kill?: { step: number; how: string; arm: string } } = {}): Promise<Child> {
	const port = await freePort();
	const env = smokeHomeEnv(home, {
		// The lowest log level, so "not in the server's log" covers every line the server can write.
		PORT: String(port), LOG_LEVEL: "trace", ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot,
		...(options.kill ? { KILL_ROOT: askFolder, KILL_ARM: options.kill.arm, KILL_STEP: String(options.kill.step), KILL_HOW: options.kill.how } : {}),
	}) as NodeJS.ProcessEnv;
	const args = smokeServerArgs(repoRoot, env, { shared: options.shared, nodeOnlyImports: options.kill ? [killPreload] : [] });
	const child = spawn(process.execPath, args, { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: webServerDir, env }) as ChildProcessWithoutNullStreams;
	const output: string[] = [];
	child.stdout.on("data", (chunk) => output.push(String(chunk)));
	child.stderr.on("data", (chunk) => output.push(String(chunk)));
	const base = `http://127.0.0.1:${port}`;
	await waitUntil(() => fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 60_000);
	return { process: child, output, base };
}

type Chat = { chatId: string; version: number; exchanges: Array<{ question: string; state: string; answer?: string }> };
const askApi = async (base: string, question: string, chatId?: string) => {
	const res = await authedFetch(`${base}/api/memory/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question, ...(chatId !== undefined ? { chatId } : {}) }) });
	return { status: res.status, body: await res.json() as { ok: boolean; reason?: string; answer?: string; chat?: Chat } };
};
const getChat = async (base: string) => (await (await authedFetch(`${base}/api/memory/ask/chat`)).json()) as { kept: boolean; unreadable?: boolean; chat?: Chat };
const deleteChat = async (base: string) => (await (await authedFetch(`${base}/api/memory/ask/chat`, { method: "DELETE" })).json()) as { kept: boolean; chat?: Chat };

let passed = 0;
const failures: string[] = [];
/** A row's body returns why it didn't run, when it didn't. */
async function row(name: string, body: () => Promise<string | void>): Promise<void> {
	try {
		const skipped = await body();
		if (skipped) {
			console.log(`  SKIP ${name}: ${skipped}`);
			return;
		}
		passed++;
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

let server: Child | undefined;
const stop = async () => { await stopSmokeServer(server?.process); server = undefined; };

try {
	await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
	const providerPort = (provider.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" }] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });
	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	roomModels.writeAiDefaults({ conversation: { provider: "fake-claude", model: "claude-fake" }, memory: { provider: "fake-claude", model: "claude-fake" } });
	const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Client Brief", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const l1b = path.join(agentsRoot, roomId, "L1b", "current.md");
	fs.writeFileSync(l1b, fs.readFileSync(l1b, "utf-8").replace(/^## Deep Memory\s*$/m, "## Deep Memory\n\n- The launch is in March."), "utf-8");

	server = await startServer();
	// The rows on the page need Chromium; the rows after them run without it.
	if (!chromiumInstalled) console.log("SKIPPED: ask-chat-hard-line-smoke's two rows on the page (Chromium not installed); the other rows run");
	const browser = chromiumInstalled ? await chromium.launch() : undefined;
	if (browser) try {
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
		await page.goto(`${server.base}/auth/session?token=${SMOKE_AUTH_TOKEN}`);
		await page.waitForLoadState("networkidle");
		const dismiss = page.locator(".whats-new-close");
		if (await dismiss.count()) await dismiss.click();
		await openAskAll(page);
		const box = page.locator(".memory-ask-box textarea");
		const questions = page.locator(".memory-chat-turn .bubble.user");
		const askInPage = async (question: string, answer: string) => {
			await box.fill(question);
			await box.press("Enter");
			await page.locator(".memory-chat-turn .bubble:not(.user)").filter({ hasText: answer }).waitFor({ timeout: 20_000 });
			// The answer shows while it is written; it is kept once it is whole.
			await waitUntil(() => filesHolding(askFolder, answer).includes("chat.json"), `${answer} is kept`);
		};
		const newChatButton = page.getByRole("button", { name: "Clear chat" });

		await row("H1 the words are in the person's chat file only: not a room's folder, the logs or browser storage; after New chat in no file", async () => {
			await askInPage("What is QWORD-alpha1?", "AWORD-alpha1");
			for (const word of ["QWORD-alpha1", "AWORD-alpha1"]) {
				assert(JSON.stringify(filesHolding(home, word)) === JSON.stringify([CHAT_FILE]), `H1 ${word} is in the chat file and nowhere else: ${JSON.stringify(filesHolding(home, word))}`);
				assert(!server!.output.join("").includes(word), `H1 ${word} is not in the server's log`);
			}
			assert(server!.output.join("").includes("/api/memory/ask"), "H1 the log check sees the lines of this very request");
			// Plain source in the page: the transpiler would add helpers the page lacks.
			const stored = await page.evaluate(`(async () => {
				const all = (s) => Array.from({ length: s.length }, (_, i) => s.key(i) + "=" + s.getItem(s.key(i)));
				const dbs = typeof indexedDB.databases === "function" ? (await indexedDB.databases()).map((d) => String(d.name)) : [];
				return [...all(localStorage), ...all(sessionStorage), ...dbs].join("\\n");
			})()`) as string;
			assert(stored.length > 0, "H1 the storage read sees what the page keeps there");
			assert(!stored.includes("QWORD-alpha1") && !stored.includes("AWORD-alpha1"), `H1 browser storage holds none of the words: ${stored}`);
			await newChatButton.click();
			await waitUntil(async () => (await questions.count()) === 0, "H1 the chat empties on screen");
			for (const word of ["QWORD-alpha1", "AWORD-alpha1"]) assert(filesHolding(home, word).length === 0, `H1 after New chat ${word} is in no file: ${JSON.stringify(filesHolding(home, word))}`);
			assert(JSON.stringify(fs.readdirSync(askFolder)) === JSON.stringify(["chat.json"]), `H1 the store's folder holds only the chat: ${fs.readdirSync(askFolder)}`);
		});

		await row("H2 a removal that fails keeps the chat on screen with its line, and the file keeps it too; once it can, New chat clears", async () => {
			// Folder modes refuse no removal on Windows, nor for root.
			if (process.platform === "win32" || process.getuid?.() === 0) return "folder modes refuse no removal on Windows, nor for root";
			await askInPage("Where is QWORD-keep2?", "AWORD-keep2");
			fs.writeFileSync(path.join(askFolder, "stray.json"), "QWORD-keep2", { mode: 0o600 });
			fs.chmodSync(askFolder, 0o500); // portability-ok: skipped on Windows and for root, above
			try {
				await newChatButton.click();
				await page.getByText("This chat couldn't be cleared. Try again.").waitFor({ timeout: 10_000 });
				assert(await questions.filter({ hasText: "QWORD-keep2" }).count() === 1, "H2 the question stays on screen");
				assert(filesHolding(askFolder, "AWORD-keep2").includes("chat.json"), "H2 the chat file still holds the chat");
			} finally {
				fs.chmodSync(askFolder, 0o700);
			}
			await newChatButton.click();
			await waitUntil(async () => (await questions.count()) === 0, "H2 New chat clears once it can");
			assert(filesHolding(askFolder, "QWORD-keep2").length === 0 && JSON.stringify(fs.readdirSync(askFolder)) === JSON.stringify(["chat.json"]), `H2 no copy left: ${fs.readdirSync(askFolder)}`);
		});
	} finally {
		await browser.close();
	}

	await row("H2 a write cut halfway leaves the old file readable; after a restart New chat leaves no copy with the old words", async () => {
		const old = await askApi(server!.base, "What is QWORD-old2?", (await getChat(server!.base)).chat!.chatId);
		assert(old.body.ok && old.body.chat, `H2 the old question is kept: ${JSON.stringify(old.body)}`);
		await stop();
		const arm = path.join(tempRoot, "arm");
		fs.writeFileSync(arm, "");
		// Step 2 under the store's folder is the temporary copy's write; it gets half its bytes, then the process dies.
		server = await startServer({ kill: { step: 2, how: "torn-half", arm } });
		await askApi(server.base, "What is QWORD-new2?", old.body.chat!.chatId).catch(() => undefined);
		await waitUntil(() => server!.process.exitCode != null || server!.process.signalCode != null, "H2 the server died at the write");
		await killSmokeServer(server.process);
		server = undefined;
		fs.rmSync(arm, { force: true });
		const strays = fs.readdirSync(askFolder).filter((name) => name !== "chat.json");
		assert(strays.length === 1 && filesHolding(askFolder, "QWORD-old2").includes(strays[0]!), `H2 the cut left a copy holding the old words: ${fs.readdirSync(askFolder)}`);
		server = await startServer();
		const after = await getChat(server.base);
		assert(after.chat?.exchanges.some((e) => e.question.includes("QWORD-old2") && e.state === "answered"), `H2 the old file reads whole after the restart: ${JSON.stringify(after)}`);
		const cleared = await deleteChat(server.base);
		assert(cleared.chat?.exchanges.length === 0, "H2 New chat answers an empty chat");
		assert(JSON.stringify(fs.readdirSync(askFolder)) === JSON.stringify(["chat.json"]) && filesHolding(home, "QWORD-old2").length === 0 && filesHolding(home, "QWORD-new2").length === 0, `H2 no file holds the old words: ${fs.readdirSync(askFolder)}`);
	});

	await row("H3 a chat file that can't be read is never overwritten by a question; New chat replaces it", async () => {
		const unreadable = "{ not what the app wrote QWORD-unread3";
		fs.writeFileSync(chatFile, unreadable);
		const calls = modelCalls;
		const asked = await askApi(server!.base, "What is QWORD-try3?", "first");
		assert(asked.body.reason === "chat-unreadable" && modelCalls === calls, `H3 refused before the model: ${JSON.stringify(asked.body)}, ${modelCalls - calls} calls`);
		assert(fs.readFileSync(chatFile, "utf-8") === unreadable && (await getChat(server!.base)).unreadable === true, "H3 the file is exactly as it was");
		const fresh = await deleteChat(server!.base);
		const after = await askApi(server!.base, "What is QWORD-try3?", fresh.chat!.chatId);
		assert(after.body.ok && modelCalls === calls + 1 && !fs.readFileSync(chatFile, "utf-8").includes("QWORD-unread3"), `H3 after New chat a question reaches the model: ${JSON.stringify(after.body)}`);
	});

	await row("H4 past 200 questions a question is refused before any model call; at 199 it is answered", async () => {
		const exchanges = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `e${i}`, question: `q${i}`, askedAt: 1, state: "answered", answer: `a${i}`, sources: [], provider: "fake-claude" }));
		fs.writeFileSync(chatFile, JSON.stringify({ schemaVersion: 1, chatId: "limit4", version: 3, rooms: "all", exchanges: exchanges(200) }));
		const full = fs.readFileSync(chatFile, "utf-8");
		const calls = modelCalls;
		const refused = await askApi(server!.base, "What is QWORD-full4?", "limit4");
		assert(refused.body.reason === "chat-full" && modelCalls === calls && fs.readFileSync(chatFile, "utf-8") === full, `H4 refused before the model: ${JSON.stringify(refused.body)}`);
		fs.writeFileSync(chatFile, JSON.stringify({ schemaVersion: 1, chatId: "limit4", version: 3, rooms: "all", exchanges: exchanges(199) }));
		const answered = await askApi(server!.base, "What is QWORD-full4?", "limit4");
		assert(answered.body.ok && modelCalls === calls + 1 && answered.body.chat?.exchanges.length === 200, `H4 at 199 it is answered: ${JSON.stringify(answered.body).slice(0, 300)}`);
		await deleteChat(server!.base);
	});

	await row("H8 Stop keeps what was already written, with the word Stopped; before the first word there is nothing to keep", async () => {
		const stopped = async (word: string) => {
			const id = `ask-${word}-0123456789`, calls = modelCalls;
			let read = "";
			const { chatId } = (await getChat(server!.base)).chat!;
			// Without a word there is no line of the answer, nor its headers, before the end.
			const lines = (async () => {
				const res = await authedFetch(`${server!.base}/api/memory/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: `What is QWORD-${word}?`, chatId, stream: true, id }) });
				const reader = res.body!.getReader(), decoder = new TextDecoder();
				for (;;) { const { done, value } = await reader.read(); if (done) return; read += decoder.decode(value, { stream: true }); }
			})();
			await waitUntil(() => (word.startsWith("half") ? read.includes(`AWORD-${word}`) : modelCalls > calls), `H8 ${word} is being answered`);
			await authedFetch(`${server!.base}/api/round-table/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
			await lines;
			const said = JSON.parse(read.trim().split("\n").at(-1)!) as { ok: boolean; answer?: string };
			const { state, answer, note, message } = (await getChat(server!.base)).chat!.exchanges.at(-1) as { state: string; answer?: string; note?: string; message?: string };
			return { ok: said.ok, answer: said.answer, kept: { state, answer, note, message } };
		};
		same(await stopped("half8"), { ok: true, answer: "AWORD-half8 from memory.", kept: { state: "answered", answer: "AWORD-half8 from memory.", note: "Stopped.", message: undefined } }, "H8 its words stay");
		// It names no room yet, so it may be of any whose notes were read: with one of them deleted for good it goes.
		const { dropAnswersCiting, readAskChat } = await import("../src/ask-chat-store.js");
		const copy = fs.mkdtempSync(path.join(tempRoot, "stopped-")), left = () => { const now = readAskChat(copy); return now.state === "kept" ? now.chat.exchanges.length : now.state; };
		fs.copyFileSync(chatFile, path.join(copy, "chat.json"));
		dropAnswersCiting(copy, "a-room-not-asked");
		same(left(), 1, "H8 another room's end leaves it");
		dropAnswersCiting(copy, fs.readdirSync(agentsRoot, { withFileTypes: true }).find((entry) => entry.isDirectory())!.name);
		same(left(), 0, "H8 it goes with the room it was asked of");
		same(await stopped("none8"), { ok: false, answer: undefined, kept: { state: "failed", answer: undefined, note: undefined, message: "Stopped." } }, "H8 none written");
		await deleteChat(server!.base);
	});

	await row("H9 Clear chat in two windows: Undo in either brings the chat back, and not once something new was asked", async () => {
		const { clearAskChat, endAskExchange, readAskChat, startAskExchange, undoClearAskChat } = await import("../src/ask-chat-store.js");
		const folder = fs.mkdtempSync(path.join(tempRoot, "two-windows-"));
		const ask = (question: string) => {
			const read = readAskChat(folder), started = startAskExchange(folder, read.state === "kept" ? read.chat.chatId : "", "all", question);
			assert(started.is === "started", "H9 a question is kept");
			endAskExchange(folder, started.chat.chatId, started.exchangeId, { state: "answered", answer: "Yes.", sources: [], provider: "fake-claude" });
		};
		const questions = () => { const read = readAskChat(folder); return read.state === "kept" ? read.chat.exchanges.map((each) => each.question) : []; };
		ask("Is it paid?");
		for (const pressed of [0, 1]) {
			const emptied = [clearAskChat(folder).chatId, clearAskChat(folder).chatId];
			assert(questions().length === 0 && undoClearAskChat(folder, emptied[pressed]!) !== null, `H9 Undo in window ${pressed + 1}`);
			same(questions(), ["Is it paid?"], `H9 all back from window ${pressed + 1}`);
			assert(undoClearAskChat(folder, emptied[1 - pressed]!) === null, "H9 it is back once");
		}
		const first = clearAskChat(folder).chatId, second = clearAskChat(folder).chatId;
		ask("And now?");
		assert(undoClearAskChat(folder, first) === null && undoClearAskChat(folder, second) === null, "H9 not over something asked since");
		same(questions(), ["And now?"], "H9 the new question stays");
	});
	await stop();

	await row("H7 a chat from 0.17.1 with questions that were stopped opens whole", async () => {
		const { readAskChat } = await import("../src/ask-chat-store.js");
		const folder = fs.mkdtempSync(path.join(home, "ask-0171-"));
		const base = { question: "What about the bakery?", askedAt: 1 };
		fs.writeFileSync(path.join(folder, "chat.json"), JSON.stringify({ chatId: "c", version: 3, rooms: "all", exchanges: [
			{ ...base, id: "a", state: "stopped", answer: "It opens at", sources: ["bakery"], provider: "anthropic" },
			{ ...base, id: "b", state: "stopped", answer: "", sources: [], provider: "anthropic" },
		] }));
		const read = readAskChat(folder);
		assert(read.state === "kept" && !read.partial && read.chat.exchanges.map((each) => each.state).join() === "answered,failed", `H7 nothing is lost: ${JSON.stringify(read)}`);
	});
	await row("H5 a shared server without the slot writes nothing, answers all the same, and says it keeps no chat", async () => {
		fs.rmSync(askFolder, { recursive: true, force: true });
		server = await startServer({ shared: true });
		const calls = modelCalls;
		const asked = await askApi(server.base, "What is QWORD-shared5?", "first");
		assert(asked.body.ok && asked.body.answer?.includes("AWORD-shared5") && modelCalls === calls + 1 && !asked.body.chat, `H5 answered without a chat: ${JSON.stringify(asked.body)}`);
		assert((await getChat(server.base)).kept === false && (await deleteChat(server.base)).kept === false, "H5 both routes say nothing is kept");
		assert(!fs.existsSync(askFolder) && filesHolding(home, "QWORD-shared5").length === 0, "H5 nothing was written");
		await stop();
	});

	await row("H5 a remote device reaches neither chat route, and its question keeps nothing; the computer's own question is kept", async () => {
		const { classifyRemoteRoute } = await import("../src/remote-route-policy.js");
		assert(classifyRemoteRoute("GET", "/api/memory/ask/chat") === "local" && classifyRemoteRoute("DELETE", "/api/memory/ask/chat") === "local", "H5 both routes are the computer's own");
		await import("../src/memory-routes.js");
		await import("../src/remote-routes.js");
		const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
		app.log.level = "silent";
		// A paired phone, as the tunnel's check marks one: the remote gate and the routes read this mark.
		app.addHook("onRequest", async (req) => {
			if (req.headers["x-smoke-phone"] === "1") (req as any).exxRemoteDevice = { id: "smoke-phone", capability: "full" };
		});
		const send = (method: "GET" | "POST" | "DELETE", url: string, phone: boolean, payload?: unknown) => app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, ...(phone ? { "x-smoke-phone": "1" } : {}) }, ...(payload ? { payload: payload as object } : {}) });
		for (const method of ["GET", "DELETE"] as const) {
			const refused = await send(method, "/api/memory/ask/chat", true);
			assert(refused.statusCode === 403, `H5 a phone's ${method} is refused: ${refused.statusCode} ${refused.body}`);
		}
		const calls = modelCalls;
		const fromPhone = await send("POST", "/api/memory/ask", true, { question: "What is QWORD-phone5?", chatId: "first" });
		assert(JSON.parse(fromPhone.body).ok === true && modelCalls === calls + 1 && !JSON.parse(fromPhone.body).chat, `H5 the phone's question is answered: ${fromPhone.body}`);
		assert(!fs.existsSync(askFolder) && filesHolding(home, "QWORD-phone5").length === 0, "H5 the phone's question kept nothing");
		const fromComputer = await send("POST", "/api/memory/ask", false, { question: "What is QWORD-own5?", chatId: "first" });
		assert(JSON.parse(fromComputer.body).chat?.exchanges?.length === 1 && JSON.stringify(filesHolding(home, "QWORD-own5")) === JSON.stringify([CHAT_FILE]), `H5 the computer's own question is kept: ${fromComputer.body}`);
		await app.close();
	});

	if (failures.length) throw new Error(`${failures.length} row(s) failed: ${failures.join("; ")}`);
	console.log(`ask-chat hard-line smoke: ok (${passed} rows)`);
} catch (error) {
	if (server) console.error(server.output.join("").slice(-6000));
	throw error;
} finally {
	await stop();
	provider.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
