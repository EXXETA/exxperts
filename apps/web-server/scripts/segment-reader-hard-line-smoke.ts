// The hard lines of reading a home a later release wrote (room-segments.ts):
// where a person's words go, and what Forget deletes.
//
// - Remember: an entry the marks beside the live session file name (sent with
//   Learning off, or forgotten) is never in Remember's transcript or in the
//   request the stand-in model gets, and every unmarked entry is.
// - The room's recall: a closed segment's words are found; a marked entry's
//   words are not, in a closed segment or in a Remembered conversation.
// - Delete conversation on the desktop: no file under the home holds a code
//   planted in a closed segment's items, its session file, its start text or
//   any marks file, a segment file that no longer reads included; the room's
//   other conversations go with it, a conversation of another room stays, and
//   nothing of the room outside its conversations changes. Forget on a shared
//   server erases the same and leaves the room's other conversations. The next
//   start's sweep erases the same for a conversation forgotten by a release
//   that did not know segments.
// - A session file with no marks beside it, as every home main wrote and every
//   shared server's, reads every entry.
//
// Every row writes its home through the fixture writer (smoke-segments.ts) and
// drives the app's own code: a spawned server with one synthetic
// OpenAI-compatible model whose requests the smoke reads, and the recall's
// modules in this process on the same home.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, stopSmokeServer, type AuthedFetchInit } from "./smoke-server-process.js";
import { writeSegmentedConversation } from "./smoke-segments.js";

// Starts Remember, Memorize or Review on a server like a person's own, which refuses that to everyone else (memory-by-hand.ts).
process.env.EXXPERTS_TEST_MEMORY_BY_HAND = "1";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const failures: string[] = [];
async function row(name: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
		failures.push(name);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const { serverLaunchArgs } = createRequire(import.meta.url)(path.join(repoRoot, "bin", "lib", "server-entry.cjs")) as {
	serverLaunchArgs: (root: string, options?: { tsxLoader?: boolean; env?: NodeJS.ProcessEnv }) => string[];
};
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-segment-reader-hard-line-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
const cwd = path.join(tempRoot, "cwd");
for (const dir of [agentsRoot, agentDir, appRoot, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;

const agents = await import("../src/persistent-agents.js");
const { loadRoomCorpus } = await import("../src/memory-search-sources.js");
const { search } = await import("../src/memory-search-index.js");

/** Every file under the home that holds the word, relative to it. */
function filesHolding(word: string): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (fs.readFileSync(file, "utf-8").includes(word)) found.push(path.relative(home, file).split(path.sep).join("/"));
		}
	};
	walk(home);
	return found;
}
const found = (roomId: string, word: string) => search(loadRoomCorpus(roomId, { runtimeCwd: cwd }).index, word).filter((hit) => hit.doc.text.includes(word)).length;
const newRoom = (displayName: string) => agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;

/** Every file of a room outside its conversations (its runtime and its events), with its bytes: its notes, archive, History and saved summaries among them. */
function roomOutsideConversations(agentId: string): Map<string, string> {
	const roomDir = path.join(agentsRoot, agentId);
	const files = new Map<string, string>();
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, entry.name);
			if (dir === roomDir && (entry.name === "runtime" || entry.name === "events")) continue;
			if (entry.isDirectory()) walk(file);
			else files.set(path.relative(roomDir, file), fs.readFileSync(file, "utf-8")); // portability-ok: a key compared only with keys made the same way
		}
	};
	walk(roomDir);
	return files;
}

// The synthetic model: every request's text, so a row can tell what Remember sent.
const requests: string[] = [];
const sseChunk = (chunk: unknown) => `data: ${JSON.stringify(chunk)}\n\n`;
const gateway = http.createServer((req, res) => {
	if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) { res.writeHead(404).end(); return; }
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		requests.push(body);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: `cmpl_${requests.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "room-model" };
		res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "The conversation was about the plan." }, finish_reason: null }] }));
		res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 12, total_tokens: 162 } }));
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

let serverProcess: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
let port = 0;
async function json(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`http://127.0.0.1:${port}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}
async function waitUntil(predicate: () => Promise<boolean> | boolean, label: string, timeoutMs = 30_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!(await predicate())) {
		assert(Date.now() < deadline, `timed out waiting until ${label}`);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

// The codes: one word per place, so a hit names the place it came from.
const LIVE_KEPT = "LIVEKEPTWORD";
const LIVE_OFF = "LIVEOFFWORD";
const LIVE_GONE = "LIVEGONEWORD";
const SEG_KEPT = "SEGKEPTWORD";
const SEG_OFF = "SEGOFFWORD";
const SEG_GONE = "SEGGONEWORD";
const REMEMBERED_KEPT = "REMEMBEREDKEPTWORD";
const REMEMBERED_OFF = "REMEMBEREDOFFWORD";
const FORGET_ITEMS = "FORGETITEMWORD";
const FORGET_SESSION = "FORGETSESSIONWORD";
const FORGET_PLANT = "FORGETPLANTWORD";
const SWEPT_ITEMS = "SWEPTITEMWORD";
const SWEPT_PLANT = "SWEPTPLANTWORD";
const NEIGHBOUR = "NEIGHBOURWORD";
const SHARED_ITEMS = "SHAREDITEMWORD";
const SHARED_PLANT = "SHAREDPLANTWORD";
const PLAIN = ["PLAINFIRSTWORD", "PLAINSECONDWORD", "PLAINTHIRDWORD"];

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-segments" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appRoot, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appRoot, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });

	// --- The homes, written before the server starts, as a later release left them.
	const rememberRoom = newRoom("Remember Room");
	const rememberThread = "c_remember_0001";
	await writeSegmentedConversation({
		agentId: rememberRoom,
		threadId: rememberThread,
		cwd,
		segments: [
			[
				{ user: `Keep the budget at ${SEG_KEPT}.`, answer: "Noted, the budget is kept." },
				{ user: `Something private: ${SEG_OFF}.`, answer: "Understood.", mark: "learningOff" },
				{ user: `Something I forgot: ${SEG_GONE}.`, answer: "All right.", mark: "forgotten" },
				{ user: "Let us go on.", answer: "Going on." },
			],
		],
		live: [
			{ user: `The plan is ${LIVE_KEPT}.`, answer: "The plan is set." },
			{ user: `Off the record: ${LIVE_OFF}.`, answer: "Off the record it stays.", mark: "learningOff" },
			{ user: `Forget this: ${LIVE_GONE}.`, answer: "Forgotten.", mark: "forgotten" },
		],
	});

	// A Remembered conversation whose session file has marks: closed by the real Remember write.
	const recallRoom = newRoom("Recall Room");
	const recallThread = "c_recall_0001";
	await writeSegmentedConversation({
		agentId: recallRoom,
		threadId: recallThread,
		cwd,
		segments: [],
		live: [
			{ user: `The supplier is ${REMEMBERED_KEPT}.`, answer: "The supplier is noted." },
			{ user: `Between us: ${REMEMBERED_OFF}.`, answer: "Between us.", mark: "learningOff" },
		],
	});
	{
		const l1b = fs.readFileSync(path.join(agentsRoot, recallRoom, "L1b", "current.md"), "utf-8");
		const { source } = agents.buildPersistentAgentCheckpointTranscriptSource({ agentId: recallRoom, conversationId: recallThread, l1b, runtimeCwd: cwd });
		const approvedRecentContext = ["### RC-DRAFT | CLOSED | 2026-11-30 | The supplier", "", "**Session arc:** A supplier was chosen.", "", "**Body:**", "- A supplier was chosen.", "", "**Parked:**", "None", ""].join("\n");
		const parsed = agents.parseCheckpointApprovalRequest({ conversationId: recallThread, model: { provider: "openai-compatible", model: "room-model", label: "Room Model" }, density: "compact", proposal: { agentId: recallRoom, conversationId: recallThread, sessionId: null, writesMemory: false, source }, approvedRecentContext }, recallRoom);
		agents.writeApprovedCheckpoint(parsed.request, parsed.warnings, new Date("2026-11-30T09:00:00.000Z"), { runtimeCwd: cwd });
	}

	const forgetRoom = newRoom("Forget Room");
	const forgetThread = "c_forget_0001";
	// Another conversation of the room with segments of its own, written first so the forgotten one is the room's open one.
	const neighbour = (agentId: string) => writeSegmentedConversation({
		agentId,
		threadId: "c_neighbour_0001",
		cwd,
		plant: NEIGHBOUR,
		segments: [[{ user: `A neighbour's part, ${NEIGHBOUR}.`, answer: "Neighbour answer." }, { user: "Next.", answer: "Next." }]],
		live: [{ user: "The neighbour's live part.", answer: "Live." }],
	});
	const forgetNeighbour = await neighbour(forgetRoom);
	// A conversation of another room: a delete in the room never reaches it.
	const otherRoomNeighbour = await neighbour(newRoom("Other Room"));
	const forgetHome = await writeSegmentedConversation({
		agentId: forgetRoom,
		threadId: forgetThread,
		cwd,
		plant: FORGET_PLANT,
		segments: [
			[{ user: `First part, ${FORGET_ITEMS}.`, answer: "First answer." }, { user: "Carry on.", answer: "Carrying on." }],
			[{ user: `Second part, ${FORGET_ITEMS}.`, answer: "Second answer." }, { user: "And on.", answer: "On." }],
		],
		live: [{ user: "The live part.", answer: "Live answer." }],
	});
	// The session files hold words the screen items do not: a step's output, say.
	for (const file of forgetHome.sessionFiles.slice(0, -1)) {
		const session = agents.openPersistentAgentPiSessionManager(forgetRoom, { sessionFileRelPath: path.relative(path.join(agentsRoot, forgetRoom), file).split(path.sep).join("/"), sessionId: JSON.parse(fs.readFileSync(file, "utf-8").split("\n")[0]!).id }, cwd);
		session.appendCustomEntry("smoke-step", { output: FORGET_SESSION });
	}
	// A segment file that no longer reads: its session file, start text and marks are still the conversation's.
	fs.writeFileSync(forgetHome.segmentFiles[0]!, "{ not json");

	// Forgotten by a release that did not know segments: the conversation closed as forgotten, its segments left,
	// and that release's sweep stamped after it.
	const sweptRoom = newRoom("Swept Room");
	const sweptThread = "c_swept_0001";
	const sweptNeighbour = await neighbour(sweptRoom);
	await writeSegmentedConversation({
		agentId: sweptRoom,
		threadId: sweptThread,
		cwd,
		plant: SWEPT_PLANT,
		segments: [[{ user: `An old part, ${SWEPT_ITEMS}.`, answer: "Old answer." }, { user: "Then more.", answer: "More." }]],
		live: [{ user: "The last part.", answer: "Last answer." }],
	});
	const sweptDir = path.join(agentsRoot, sweptRoom);
	agents.closePersistentAgentThreadForMemento(sweptRoom, sweptThread, "mm_swept");
	// A Forget leaves the room on no conversation until the next one starts.
	agents.writePersistentAgentRuntimeState(sweptRoom, { state: "idle" });
	fs.mkdirSync(path.join(sweptDir, "events", "memento"), { recursive: true });
	fs.writeFileSync(path.join(sweptDir, "events", "memento", "mm_swept.json"), JSON.stringify({ mementoId: "mm_swept", runtimeBoundary: { closedThreadId: sweptThread } }));
	fs.writeFileSync(path.join(sweptDir, "runtime", "forget-sweep.json"), JSON.stringify({ version: 1, at: new Date().toISOString(), erased: 0 }));
	const later = new Date(Date.now() + 60_000);
	fs.utimesSync(path.join(sweptDir, "runtime", "forget-sweep.json"), later, later);
	assert(filesHolding(SWEPT_ITEMS).length > 0 && filesHolding(SWEPT_PLANT).length > 0, "the swept room's segments are on disk before the start");

	// A conversation as main and every shared server write it: session files with no marks beside them.
	const plainRoom = newRoom("Plain Room");
	const plain = await writeSegmentedConversation({
		agentId: plainRoom,
		threadId: "c_plain_0001",
		cwd,
		segments: [[{ user: `First, ${PLAIN[0]}.`, answer: "First answer." }, { user: `Second, ${PLAIN[1]}.`, answer: "Second answer." }]],
		live: [{ user: `Third, ${PLAIN[2]}.`, answer: "Third answer." }],
	});

	// --- No marks.
	await row("a session file with no marks beside it reads every entry, in Remember and in the recall", () => {
		assert(plain.sessionFiles.every((file) => fs.existsSync(file) && !fs.existsSync(`${file}.marks.json`)), "the session files are there, with no marks beside them");
		const l1b = fs.readFileSync(path.join(agentsRoot, plainRoom, "L1b", "current.md"), "utf-8");
		const read = JSON.stringify(agents.buildPersistentAgentCheckpointTranscriptSource({ agentId: plainRoom, conversationId: "c_plain_0001", l1b, runtimeCwd: cwd }).items);
		for (const text of [PLAIN[1]!, "Second answer.", PLAIN[2]!, "Third answer."]) assert(read.includes(text), `Remember reads ${text}, got ${read.slice(0, 300)}`);
		assert(found(plainRoom, PLAIN[0]!) > 0, "the recall finds the closed part's words");
	});

	// --- Remember.
	await row("Remember's transcript holds every unmarked entry of the live session and no marked one", () => {
		const l1b = fs.readFileSync(path.join(agentsRoot, rememberRoom, "L1b", "current.md"), "utf-8");
		const read = JSON.stringify(agents.buildPersistentAgentCheckpointTranscriptSource({ agentId: rememberRoom, conversationId: rememberThread, l1b, runtimeCwd: cwd }).items);
		assert(read.includes(LIVE_KEPT) && read.includes("Off the record it stays.") && read.includes("Forgotten."), `every unmarked entry is read, the answers to marked messages included, got ${read.slice(0, 400)}`);
		assert(!read.includes(LIVE_OFF), "a message sent with Learning off is not read");
		assert(!read.includes(LIVE_GONE), "a forgotten message is not read");
	});

	port = await freePort();
	const env = { ...smokeHomeEnv(home), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot } as NodeJS.ProcessEnv;
	delete env.EXXPERTS_SERVER_BUNDLE;
	serverProcess = spawn(process.execPath, serverLaunchArgs(repoRoot, { tsxLoader: true, env }), { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd: webServerDir, env });
	serverProcess.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	serverProcess.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false), "the server is up", 60_000);

	await row("Remember's request to the stand-in model holds the unmarked entries and no marked one", async () => {
		const before = requests.length;
		const proposed = await json(`/api/persistent-agents/${rememberRoom}/checkpoint/propose`, { method: "POST", body: JSON.stringify({ conversationId: rememberThread, density: "standard" }) });
		assert(proposed.status === 200, `Remember reads the conversation, got ${proposed.status} ${JSON.stringify(proposed.body).slice(0, 300)}`);
		const sent = requests.slice(before).join("\n");
		assert(sent.includes(LIVE_KEPT), `the model is sent the unmarked message, got ${requests.length - before} requests`);
		assert(!sent.includes(LIVE_OFF) && !sent.includes(LIVE_GONE), "the model is never sent a marked message");
	});

	// --- The room's recall.
	await row("the room's recall finds a closed segment's words", () => {
		assert(found(rememberRoom, SEG_KEPT) > 0, "a closed segment's unmarked message is found");
	});
	await row("the room's recall never finds a marked entry, in a closed segment or in a Remembered conversation", () => {
		assert(found(rememberRoom, SEG_OFF) === 0, "a closed segment's message sent with Learning off is not found");
		assert(found(rememberRoom, SEG_GONE) === 0, "a closed segment's forgotten message is not found");
		assert(found(recallRoom, REMEMBERED_KEPT) > 0, "a Remembered conversation's unmarked message is found");
		assert(found(recallRoom, REMEMBERED_OFF) === 0, "a Remembered conversation's message sent with Learning off is not found");
	});

	// --- Delete conversation on the desktop.
	await row("Delete conversation erases every closed segment, its session file, start text and marks, and the room's other conversations' with them; another room's conversation and the room outside its conversations stay as they were", async () => {
		for (const word of [FORGET_ITEMS, FORGET_SESSION, FORGET_PLANT]) assert(filesHolding(word).length > 0, `${word} is on disk before the Forget`);
		const outside = roomOutsideConversations(forgetRoom);
		const forgot = await json(`/api/persistent-agents/${forgetRoom}/memento`, { method: "POST", body: JSON.stringify({ conversationId: forgetThread }) });
		assert(forgot.status === 200, `Forget runs, got ${forgot.status} ${JSON.stringify(forgot.body).slice(0, 300)}`);
		for (const word of [FORGET_ITEMS, FORGET_SESSION, FORGET_PLANT]) assert(filesHolding(word).length === 0, `no file holds ${word} after the Forget, got ${JSON.stringify(filesHolding(word))}`);
		assert(!fs.existsSync(path.join(agentsRoot, forgetRoom, "runtime", "segments", forgetThread)), "the conversation's segment folder is gone");
		const neighbourFiles = (of: typeof forgetNeighbour) => [...of.segmentFiles, ...of.sessionFiles, ...of.bootPrompts, `${of.sessionFiles[0]}.marks.json`];
		const left = neighbourFiles(forgetNeighbour).filter((file) => fs.existsSync(file));
		assert(left.length === 0, `the room's other conversation's segments, session files, start texts and marks go too, left ${JSON.stringify(left)}`);
		assert(neighbourFiles(otherRoomNeighbour).every((file) => fs.existsSync(file)), "another room's conversation keeps its segments, session files, start texts and marks");
		const changed = [...new Set([...outside.keys(), ...roomOutsideConversations(forgetRoom).keys()])].filter((file) => outside.get(file) !== roomOutsideConversations(forgetRoom).get(file));
		assert(changed.length === 0, `nothing of the room outside its conversations changes (notes, archive, History, saved summaries), changed ${JSON.stringify(changed)}`);
	});
	await row("the start's sweep erases the segments of a conversation forgotten before", async () => {
		const status = await json(`/api/persistent-agents/${sweptRoom}/status`);
		assert(status.status === 200, `the swept room opens, got ${status.status}`);
		for (const word of [SWEPT_ITEMS, SWEPT_PLANT]) assert(filesHolding(word).length === 0, `no file holds ${word} after the sweep, got ${JSON.stringify(filesHolding(word))}`);
		assert([...sweptNeighbour.segmentFiles, ...sweptNeighbour.sessionFiles, ...sweptNeighbour.bootPrompts, `${sweptNeighbour.sessionFiles[0]}.marks.json`].every((file) => fs.existsSync(file)), "another conversation's segments, session files, start texts and marks stay");
	});
	// Last: the shared switch, once set, holds for the rest of this process.
	await row("on a shared server, Forget on the conversation erases every closed segment, its session file, start text and marks, and the room's other conversation stays", async () => {
		const sharedRoom = newRoom("Shared Room");
		const sharedThread = "c_shared_0001";
		const sharedNeighbour = await neighbour(sharedRoom);
		await writeSegmentedConversation({
			agentId: sharedRoom,
			threadId: sharedThread,
			cwd,
			plant: SHARED_PLANT,
			segments: [[{ user: `A shared part, ${SHARED_ITEMS}.`, answer: "Shared answer." }, { user: "Go on.", answer: "On." }]],
			live: [{ user: "The shared live part.", answer: "Live." }],
		});
		for (const word of [SHARED_ITEMS, SHARED_PLANT]) assert(filesHolding(word).length > 0, `${word} is on disk before the Forget`);
		const { registerServerHooks } = await import("../src/server-hooks.js");
		const { withRoomSaveLock } = await import("../src/memory-commit.js");
		const { writePersistentAgentMementoBoundary } = await import("../src/persistent-agent-forget.js");
		registerServerHooks({});
		await withRoomSaveLock(sharedRoom, () => writePersistentAgentMementoBoundary(sharedRoom, sharedThread, new Date(), { runtimeCwd: cwd }));
		for (const word of [SHARED_ITEMS, SHARED_PLANT]) assert(filesHolding(word).length === 0, `no file holds ${word} after the Forget, got ${JSON.stringify(filesHolding(word))}`);
		assert([...sharedNeighbour.segmentFiles, ...sharedNeighbour.sessionFiles, ...sharedNeighbour.bootPrompts, `${sharedNeighbour.sessionFiles[0]}.marks.json`].every((file) => fs.existsSync(file)), "the room's other conversation keeps its segments, session files, start texts and marks");
	});
} catch (error) {
	failures.push(`setup: ${error instanceof Error ? error.message : String(error)}`);
	console.log(`  FAIL  setup: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
} finally {
	try { gateway.close(); } catch {}
	await stopSmokeServer(serverProcess);
	if (failures.length) console.log(serverOutput.join("").split("\n").filter((line) => !line.includes("token=") && !line.includes('"level":30')).slice(-30).join("\n"));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
if (failures.length) {
	console.log(`segment reader hard line smoke: ${failures.length} failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("segment reader hard line smoke: ok");
