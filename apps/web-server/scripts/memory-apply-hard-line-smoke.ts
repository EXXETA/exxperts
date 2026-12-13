// What the room does by itself after a restart of the app, and the money it
// spends doing it, on the desktop.
//
// A Memorize, a Review or a Remember that a restart cut mid-work is gone on
// the desktop: it is not continued at start-up (memory-resume.ts), keeps
// today's stopped card, makes no call and saves nothing, though its model can
// run, the Memory model changed meanwhile and a page read its card first; her
// message goes through. A ready card makes no call and saves nothing. A
// Remember started before its model was recorded finishes as today. A run kind
// registered from outside (a learn) is continued by the same pass. On a shared
// server nothing continues.
//
// What Delete conversation leaves: an undone learn's note never gives its id to
// the next note, and the delete takes the chat's words and leaves every note and
// memory's own copies (H19); an Undo that puts back a file from before ids gives
// no note a learned note's id, and the delete leaves every note (H19b).
//
// The rooms run in this process, through the routes' own registrations; a
// "restart" forgets the runs and jobs in memory and keeps what is on disk, as
// absorb-run-smoke.ts does. Every model call goes to a local stand-in model,
// which counts calls by model and by page or part.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1.

import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { factsReply, LEARN_TASK, learnRooms } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-apply-hard-line-home-"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const threadCwd = path.join(tempHome, "thread-cwd");
fs.mkdirSync(appDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(threadCwd, { recursive: true });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXETA_HOME: repoRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" });
// Small parts, so a short synthetic conversation is read in several.
process.env.EXXPERTS_REMEMBER_PART_CAP_TOKENS = "12000";
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const waitUntil = waitEvery(10, 60_000);

// --- The stand-in model ---------------------------------------------------------

/** The model a run starts on, and the one the Memory model is switched to while the app is down. */
const START = { provider: "openai-compatible", model: "start-model" } as const;
const LATER = { provider: "openai-compatible", model: "later-model" } as const;
/** A model the room no longer offers: a run locked to it can't continue. */
const GONE = { provider: "openai-compatible", model: "gone-model" } as const;

type CallKind = "fold" | "tidy" | "remember-part" | "remember-page" | "other";
interface Call { kind: CallKind; model: string; key: string; room: string }
const calls: Call[] = [];
/** A call this returns true for is held: it gets no answer until `releaseHeld`, and a cut run's held call never does. */
let holdIf: (call: Call) => boolean = () => false;
const held: Array<{ call: Call; answer: () => void }> = [];

function promptTextOf(rawBody: string): string {
	try {
		const parsed = JSON.parse(rawBody) as { messages?: Array<{ content?: unknown }> };
		const parts: string[] = [];
		const collect = (content: unknown): void => {
			if (typeof content === "string") parts.push(content);
			else if (Array.isArray(content)) for (const item of content) collect((item as { text?: unknown }).text);
		};
		for (const message of parsed.messages ?? []) collect(message.content);
		return parts.join("\n");
	} catch {
		return rawBody;
	}
}

const SECTION_SPLIT = /\n\n---\n\n/;
function section(prompt: string, heading: string): string {
	const found = prompt.split(SECTION_SPLIT).find((part) => part.trimStart().startsWith(heading));
	return found ? found.slice(found.indexOf("\n") + 1) : "";
}

/** Which room a prompt is about: each fixture plants its room's marker in what the model reads. */
const roomOf = (prompt: string) => /ROOM-MARK-([a-z0-9-]+)/.exec(prompt)?.[1] ?? "";

function foldText(sessionId: string, room: string): string {
	return `${sessionId} leaves one point.\n\n\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Commercial terms", kind: "fact", text: `- The point ${sessionId} leaves behind in ${room}: a step of its own, number ${sessionId.slice(3)}.` }] })}\n\`\`\`\n`;
}

const NOTE_ADDRESS = /^(?:\s*(?:[-*+]|\d+[.)])\s+)?\[([^\]\s·]+)(\s+·\s+pinned)?\]\s*([\s\S]*)$/;
/** The notes a tidy prompt lists, by topic, read back as a model reads them. */
function notesOf(prompt: string): Array<{ id: string; topic: string; text: string }> {
	const rows: Array<{ id: string; topic: string; text: string }> = [];
	let topic = "";
	for (const line of section(prompt, "## Material: The Notes To Tidy").split("\n")) {
		const heading = /^#{2,3}\s+(.+?)\s*$/.exec(line);
		if (heading) { topic = heading[1]; continue; }
		const row = NOTE_ADDRESS.exec(line.trim());
		if (row) rows.push({ id: row[1], topic, text: row[3] });
	}
	return rows;
}
/** Rooms whose tidy archives the first note of Alpha instead of rewording it, by the start of their room mark. */
const tidyArchivesAlpha = new Set<string>();

function tidyText(prompt: string): string {
	const first = notesOf(prompt)[0];
	const archive = first && first.topic === "Alpha" && [...tidyArchivesAlpha].some((start) => roomOf(prompt).startsWith(start));
	return `Tidied.\n\n\`\`\`json\n${JSON.stringify({ ops: !first ? [] : archive ? [{ op: "archive", id: first.id, why: "stale" }] : [{ op: "update", id: first.id, text: `- ${first.text.slice(0, 40).trimEnd()}.` }] })}\n\`\`\`\n`;
}

const PART_NOTES = "MUST-KEEP:\nNone\n\nFACTS:\n- The launch moves to May.\n\nDECISIONS AND CORRECTIONS:\nNone\n\nPRODUCED:\nNone\n\nOPEN THREADS:\nNone\n\nARC:\nWe planned the launch.\nWe settled the date.\n\nOPEN AT THE END OF THIS PART:\nNone\n";
const PAGE = "TITLE:\nThe launch plan\n\nSESSION_ARC:\nWe planned the launch.\n\nBODY:\n- The launch moves to May.\n\nPARKED:\nNone\n";

function callOf(prompt: string, model: string): Call {
	const room = roomOf(prompt);
	if (prompt.includes("## Material: The Notes To Tidy")) return { kind: "tidy", model, room, key: [...new Set(notesOf(prompt).map((note) => note.topic))].join("+") };
	const folded = /^###\s+(RC-\d+)/m.exec(section(prompt, "## Material: The Session To Fold"))?.[1] ?? /Session being folded: (RC-\d+)/.exec(prompt)?.[1];
	if (folded) return { kind: "fold", model, room, key: folded };
	const part = /## Material: Part (\d+) of \d+ of the Conversation/.exec(prompt)?.[1];
	if (part) return { kind: "remember-part", model, room, key: `part-${part}` };
	if (/TITLE:/.test(prompt) && /SESSION_ARC/.test(prompt)) return { kind: "remember-page", model, room, key: "page" };
	return { kind: "other", model, room, key: "" };
}

function replyFor(call: Call, prompt: string): string {
	if (call.kind === "fold") return foldText(call.key, call.room);
	if (call.kind === "tidy") return tidyText(prompt);
	if (call.kind === "remember-part") return PART_NOTES;
	if (call.kind === "remember-page") return PAGE;
	if (prompt.includes(LEARN_TASK)) return factsReply(prompt);
	return "OK";
}

const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
const gateway = http.createServer((req, res) => {
	if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) {
		res.writeHead(404).end();
		return;
	}
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		const prompt = promptTextOf(body);
		let model = "";
		try { model = String(JSON.parse(body)?.model ?? ""); } catch {}
		const call = callOf(prompt, model);
		calls.push(call);
		const text = replyFor(call, prompt);
		const answer = () => {
			if (res.destroyed) return;
			const base = { id: `cmpl_${calls.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model };
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] }));
			res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1200, completion_tokens: 180, total_tokens: 1380 } }));
			res.write("data: [DONE]\n\n");
			res.end();
		};
		if (holdIf(call)) held.push({ call, answer });
		else answer();
	});
});
await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
const gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`;

const modelRow = (id: string) => ({ id, name: id, contextWindow: 128000, maxTokens: 16384 });
/** The models the stand-in provider offers: both by default; a row takes one away to make it unable to run. */
function offerModels(ids: string[] = [START.model, LATER.model]): void {
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: gatewayUrl, api: "openai-completions", models: ids.map(modelRow) } } }, null, 2), { mode: 0o600 });
}
offerModels();
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-hard-line-key" } }, null, 2), { mode: 0o600 });
/** The Memory model every room has by default: `START` until the app is down, then `LATER`. `extra`: more models rooms may use. */
let memoryModelNow: string = START.model;
function setMemoryModel(model: string, extra: string[] = []): void {
	memoryModelNow = model;
	fs.writeFileSync(path.join(appDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [START.model, LATER.model, ...extra].map((modelId) => ({ modelId })), maintenanceModel: model }, null, 2), { mode: 0o600 });
}
setMemoryModel(START.model);
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });

// --- The app, in this process ---------------------------------------------------

const pa = await import("../src/persistent-agents.js");
const absorb = await import("../src/absorb-run.js");
const review = await import("../src/review-run.js");
const rememberJob = await import("../src/remember-job.js");
const { countRememberPartNotes } = await import("../src/remember-parts-cache.js");
const { registerStartupResume, runStartupResumes, startedModelCanRun } = await import("../src/memory-resume.js");
const { assertPersistentAgentTurnCanBegin, getRememberGeneration } = await import("../src/persistent-agent-turns.js");
const { createRoomModelCatalog, resolveRoomModel } = await import("../src/room-models.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
const { readHeldChanges } = await import("../src/memory-apply.js");
const { loadMemoryDocument, readArchive } = await import("../src/memory-entries-store.js");
const { findEntryLocation } = await import("../src/memory-entries.js");
// The routes' own start-up registrations: her Memory pane, Undo and the held pick; Memorize and Review; then Remember.
await import("../src/room-settings-routes.js");
await import("../src/room-fold-routes.js");
await import("../src/room-remember-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";
review.setReviewTidyRetryPauseForTests(0);

async function send(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object): Promise<{ status: number; body: any }> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload ? { payload } : {}) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}

/** A restart of the app: the runs and jobs in memory are gone, what is on disk stays. */
function restart(): void {
	absorb.resetAbsorbRunsForTests();
	review.resetReviewRunsForTests();
	rememberJob.forgetRememberJobsForTests();
}

// A learn's stand-in (step 5 registers the real one): the pass hands it every room.
const learnSaw: string[] = [];
registerStartupResume("chat-learn", async (agentId) => { learnSaw.push(agentId); });

const RUN_CLOCK = () => new Date("2026-09-14T09:00:00.000Z");
const ASSESSMENT = "## What these sessions leave behind\n\n- The pricing arrangement changed and the delivery window with it.";
let roomCount = 0;

/** A room whose memory holds the given topics (each a list of [id, text]) and, for a Memorize, waiting pages RC-0001 to RC-0005. Every note carries the room's marker, so each call is counted against its room. */
function createRoom(label: string, topics: Record<string, Array<[string, string]>>, pages = 0): { agentId: string; l1bPath: string; mark: string } {
	roomCount += 1;
	const created = pa.createPersistentAgentFromScaffoldInput({ displayName: `Hard Line ${label} ${roomCount}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	const agentId = created.agent.agentId;
	const mark = agentId;
	const l1bPath = path.join(root, agentId, "L1b", "current.md");
	const deep = Object.entries(topics).flatMap(([title, notes]) => [`### ${title}`, "", ...notes.flatMap(([id, text]) => [`<!-- e: id=${id} kind=fact saved=2026-09-01 -->`, `${text} ROOM-MARK-${mark}`, ""])]);
	const sessions = Array.from({ length: pages }, (_, n) => [
		`### RC-000${n + 1} | OPEN | 2026-09-1${n} | Page ${n + 1}`, "", `**Session arc:** Page ${n + 1} of ROOM-MARK-${mark} was talked through.`, "", "**Body:**", `- Durable point ${n + 1} of ROOM-MARK-${mark}.`, "", "**Parked:**", "Nothing parked.", "",
	].join("\n"));
	fs.writeFileSync(l1bPath, [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Lifecycle state: ready", "- Last checkpoint: cp_20260912_0001", "- Last checkpoint at: 2026-09-12T09:00:00.000Z", "- Last consolidation: none", "",
		"## Deep Memory", "", "<!-- entries: next=900 -->", "", ...deep,
		"## Active Items", "", "## Recent Context", "", ...sessions,
	].join("\n"), { mode: 0o600 });
	return { agentId, l1bPath, mark };
}

const COMMERCIAL: Array<[string, string]> = [["m-0001", "- The pricing follows the volume schedule agreed in September."], ["m-0002", "- The delivery window is six weeks from signing."]];
const callsOf = (room: { mark: string }, since = 0) => calls.slice(since).filter((call) => call.room === room.mark);

// --- Memorize -----------------------------------------------------------------

/** A Memorize on `model` that a restart cuts with page four in flight: pages one to three folded, four and five waiting. */
async function cutMemorize(label: string, model: { provider: string; model: string } = START) {
	const room = createRoom(label, { "Commercial terms": COMMERCIAL }, 5);
	const generate = async (prompt: string) => {
		const call = callOf(prompt, model.model);
		if (call.key === "RC-0004") return new Promise<never>(() => {});
		return { text: foldText(call.key, room.mark), usage: { input: 1, output: 1, totalTokens: 2, cost: 0 } };
	};
	const { runId } = absorb.startAbsorbRun({ agentId: room.agentId, assessmentMarkdown: ASSESSMENT, model, generate: generate as any, now: RUN_CLOCK });
	await waitUntil(() => absorb.getAbsorbRun(room.agentId, runId).sessions.find((page) => page.id === "RC-0004")?.outcome === "folding", `${label}: page four is in flight`);
	return { ...room, runId };
}

// --- Review -------------------------------------------------------------------

const many = (prefix: string, base: number) => Array.from({ length: 90 }, (_, n): [string, string] => [`m-${base + n}`, `- ${prefix} item ${n} was settled by the desk after the quarterly review, with its own reference ${base + n}.`]);
/** A Review on `model` that a restart cuts with Beta in flight: Alpha tidied, Beta waiting. */
async function cutReview(label: string, model: { provider: string; model: string } = START) {
	const room = createRoom(label, { Alpha: many("Alpha", 1000), Beta: many("Beta", 2000) });
	const generate = async (prompt: string) => (notesOf(prompt).some((note) => note.topic === "Beta") ? new Promise<never>(() => {}) : { text: tidyText(prompt), usage: { input: 1, output: 1, totalTokens: 2, cost: 0 } });
	const { runId } = review.startReviewRun(room.agentId, { depth: "tidy", model, generate: generate as any, resolveModelWindow: () => ({ contextWindow: 400_000, maxOutputTokens: 4_000 }), now: RUN_CLOCK });
	await waitUntil(() => review.getReviewRun(room.agentId, runId).changes.some((change) => change.id === "m-1000"), `${label}: Alpha is tidied`);
	return { ...room, runId };
}

// --- Remember -----------------------------------------------------------------

/** A room with an open conversation long enough for three parts, every message carrying the room's marker. */
function rememberRoom(label: string) {
	const room = createRoom(label, { "Commercial terms": COMMERCIAL });
	const threadId = `pi_hard_line_${roomCount}`;
	const written = pa.writePersistentAgentThread(room.agentId, threadId, { state: "active", origin: "home", model: { ...START, label: START.model }, items: [] }, {
		createRuntime: ({ model }) => pa.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: room.agentId, threadId, model, cwd: threadCwd }),
	});
	const session = pa.openPersistentAgentPiSessionManager(room.agentId, written.thread.runtime as any, threadCwd);
	for (let index = 0; index < 200; index++) {
		session.appendMessage({ role: index % 2 ? "assistant" : "user", content: `Message ${index} of ROOM-MARK-${room.mark}: ${"We weighed the launch date, the budget and who signs off. ".repeat(10)}`, timestamp: Date.now() + index } as any);
	}
	return { ...room, threadId };
}

/** A Remember started through its route that a restart cuts after part one, with part two in flight. */
async function cutRemember(label: string) {
	const room = rememberRoom(label);
	holdIf = (call) => call.room === room.mark && call.kind === "remember-part" && call.key !== "part-1";
	const started = await send("POST", `/api/persistent-agents/${room.agentId}/checkpoint/propose`, { conversationId: room.threadId, density: "standard", rememberText: "", background: true });
	assert(started.status === 202, `${label}: Remember starts, got ${started.status} ${JSON.stringify(started.body)}`);
	await waitUntil(() => countRememberPartNotes(path.join(root, room.agentId), room.threadId) === 1 && held.some((hold) => hold.call.room === room.mark), `${label}: part one is read and part two is in flight`);
	await cutRememberJob(room);
	holdIf = () => false;
	return room;
}

/** A restart under a Remember job: the job stops where it is, its reading mark and its parts stay on disk. */
async function cutRememberJob(room: { agentId: string; threadId: string }): Promise<void> {
	// The job's own process ends with the restart: its call is dropped and nothing it was holding stays. Forgotten
	// before it has ended, the job leaves its reading mark, as a killed process does.
	rememberJob.cancelRememberJob(room.agentId, room.threadId);
	rememberJob.forgetRememberJobsForTests();
	await waitUntil(() => getRememberGeneration(room.agentId, room.threadId) === null, "the cut Remember stops reading");
}

// --- Her changes ---------------------------------------------------------------

const HER_KINDS = ["edit", "pin", "unpin", "move", "delete", "restore", "undo"] as const;
type HerKind = typeof HER_KINDS[number];
const PRICING = "m-0001";
const ALPHA_FIRST = "m-1000";
const RUN_PRICING = "The pricing follows the signed addendum now";
const HER_WORDS = "- Her own words for this note.";

function noteSide(agentId: string, id: string) {
	const found = findEntryLocation(loadMemoryDocument(agentId, { migrate: false }).doc, id);
	return found ? { topic: found.topic.title, section: found.topic.section, entry: found.entry } : null;
}

/** The newest save of hers in the room: what her Undo names. */
function newestEditId(agentId: string): string {
	const dir = pa.createPersistentAgentInstance(agentId).memoryEditEventDir();
	const records = fs.readdirSync(dir).filter((file) => file.endsWith(".json")).map((file) => JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")));
	return records.sort((a, b) => Date.parse(b.approvedAt) - Date.parse(a.approvedAt))[0].memoryEditId;
}

/** What she does before the run reads memory, so the change after it is the one named: a pin to take off, an edit to undo. */
async function herSetup(agentId: string, id: string, kind: HerKind): Promise<void> {
	if (kind === "unpin") assert((await send("PUT", `/api/persistent-agents/${agentId}/memory/entries/${id}`, { pinned: true })).status === 200, "she pins the note first");
}

/** Her change to the note after the run read memory, through the Memory pane's own routes and Undo. */
async function herChange(agentId: string, id: string, kind: HerKind): Promise<void> {
	const base = `/api/persistent-agents/${agentId}/memory`;
	const ok = (answer: { status: number; body: any }, what: string) => assert(answer.status === 200, `${what}, got ${answer.status} ${JSON.stringify(answer.body)}`);
	if (kind === "edit") ok(await send("PUT", `${base}/entries/${id}`, { text: HER_WORDS }), "her edit saves");
	else if (kind === "pin") ok(await send("PUT", `${base}/entries/${id}`, { pinned: true }), "her pin saves");
	else if (kind === "unpin") ok(await send("PUT", `${base}/entries/${id}`, { pinned: false }), "her unpin saves");
	else if (kind === "move") ok(await send("PUT", `${base}/entries/${id}`, { topic: "Her topic" }), "her move saves");
	else if (kind === "delete") ok(await send("DELETE", `${base}/entries/${id}`), "her delete saves");
	else if (kind === "restore") {
		ok(await send("DELETE", `${base}/entries/${id}`), "her delete saves");
		ok(await send("POST", `${base}/archive/${id}/restore`), "her restore saves");
	} else {
		ok(await send("PUT", `${base}/entries/${id}`, { text: HER_WORDS }), "her edit saves");
		ok(await send("POST", `${base}/undo`, { saveId: newestEditId(agentId), note: id }), "her Undo saves");
	}
}

/** A Memorize whose fold rewrites the pricing note and adds one, run to its card; `kind` sets up what she does first. */
async function memorizeOverPricing(label: string, kind: HerKind) {
	const room = createRoom(label, { "Commercial terms": COMMERCIAL }, 1);
	await herSetup(room.agentId, PRICING, kind);
	const generate = async (prompt: string) => {
		const address = /\[([^\]\s·]+)[^\]]*\][^\n]*pricing follows/.exec(prompt)?.[1];
		assert(address, "the fold prompt lists the pricing note");
		const ops = [{ op: "update", id: address, text: `- ${RUN_PRICING}, ROOM-MARK-${room.mark}.` }, { op: "add", topic: "Commercial terms", kind: "fact", text: `- The point RC-0001 leaves behind in ${room.mark}: a step of its own.` }];
		return { text: `One rewrite, one new point.\n\n\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\`\n`, usage: { input: 1, output: 1, totalTokens: 2, cost: 0 } };
	};
	const { runId } = absorb.startAbsorbRun({ agentId: room.agentId, assessmentMarkdown: ASSESSMENT, model: START, generate: generate as any, now: RUN_CLOCK });
	await waitUntil(() => absorb.getAbsorbRun(room.agentId, runId).state === "ready", `${label}: the run ends on its card`);
	assert(absorb.getAbsorbRun(room.agentId, runId).sessions.every((page) => page.outcome === "folded"), `${label}: the page is folded`);
	return { ...room, runId };
}

/** A Review that tidies the first note of Alpha and of Beta, run to its card. */
async function reviewOverAlpha(label: string, kind?: HerKind) {
	const room = createRoom(label, { Alpha: many("Alpha", 1000), Beta: many("Beta", 2000) });
	if (kind) await herSetup(room.agentId, ALPHA_FIRST, kind);
	const generate = async (prompt: string) => ({ text: tidyText(prompt), usage: { input: 1, output: 1, totalTokens: 2, cost: 0 } });
	const { runId } = review.startReviewRun(room.agentId, { depth: "tidy", model: START, generate: generate as any, resolveModelWindow: () => ({ contextWindow: 400_000, maxOutputTokens: 4_000 }), now: RUN_CLOCK });
	await waitUntil(() => review.getReviewRun(room.agentId, runId).state === "ready", `${label}: the run ends on its card`);
	assert(review.getReviewRun(room.agentId, runId).changes.some((change) => change.id === ALPHA_FIRST), `${label}: the tidy changes Alpha's first note`);
	return { ...room, runId };
}

/** Her pick: the run's version for an edit (saved with its change row, and her Undo of it puts hers back), hers for the rest. */
async function answerPicks(agentId: string, change: { id: string; noteId: string }, kind: HerKind, runWords: string): Promise<void> {
	const before = fs.readFileSync(path.join(root, agentId, "L1b", "current.md"), "utf-8");
	if (kind === "edit") {
		const picked = await send("POST", `/api/persistent-agents/${agentId}/memory/held/${change.id}`, { pick: "run" });
		assert(picked.status === 200 && typeof picked.body.saveId === "string", `her pick of the run's version saves, got ${picked.status} ${JSON.stringify(picked.body)}`);
		assert(noteSide(agentId, change.noteId)?.entry.text.includes(runWords.replace(/ ROOM-MARK-.*$/, "").slice(0, 30)), "the note now reads as the run left it");
		const undone = await send("POST", `/api/persistent-agents/${agentId}/memory/undo`, { saveId: picked.body.saveId, note: change.noteId });
		assert(undone.status === 200 && noteSide(agentId, change.noteId)?.entry.text === HER_WORDS, `her Undo of the pick puts her words back, got ${undone.status} ${JSON.stringify(undone.body)}`);
	} else {
		const picked = await send("POST", `/api/persistent-agents/${agentId}/memory/held/${change.id}`, { pick: "hers" });
		assert(picked.status === 200 && picked.body.saveId === null && fs.readFileSync(path.join(root, agentId, "L1b", "current.md"), "utf-8") === before, `keeping hers writes nothing, got ${picked.status} ${JSON.stringify(picked.body)}`);
	}
	assert(readHeldChanges(agentId).length === 0, "nothing waits once she has picked");
}

const failures: string[] = [];
async function row(label: string, body: () => Promise<void>): Promise<void> {
	try {
		await body();
		console.log(`  ok  ${label}`);
	} catch (error) {
		failures.push(`${label}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
		console.log(`  FAIL ${label}`);
	}
}

try {
	// =====================================================================
	// One restart: a cut Memorize, Review and Remember, a ready card, a run
	// whose model can't run now, and a Remember from before its model was
	// recorded. The Memory model changes while the app is down; she edits two
	// rooms' memory then; a page reads two rooms' cards before the pass does.
	// =====================================================================
	const memorize = await cutMemorize("Memorize");
	const memorizeGone = await cutMemorize("Memorize Gone", GONE);
	const memorizeEdited = await cutMemorize("Memorize Edited");
	const memorizeRead = await cutMemorize("Memorize Read");
	const tidy = await cutReview("Review");
	const tidyGone = await cutReview("Review Gone", GONE);
	const tidyEdited = await cutReview("Review Edited");
	const tidyRead = await cutReview("Review Read");
	const remember = await cutRemember("Remember");
	const ready = createRoom("Ready", { "Commercial terms": COMMERCIAL }, 2);
	const readyRun = absorb.startAbsorbRun({ agentId: ready.agentId, assessmentMarkdown: ASSESSMENT, model: START, generate: (async (prompt: string) => ({ text: foldText(callOf(prompt, START.model).key, ready.mark), usage: { input: 1, output: 1, totalTokens: 2, cost: 0 } })) as any, now: RUN_CLOCK });
	await waitUntil(() => absorb.getAbsorbRun(ready.agentId, readyRun.runId).state === "ready", "the ready room's run ends on its card");
	const oldRemember = rememberRoom("Remember Before");
	const oldMark = path.join(root, oldRemember.agentId, "runtime", "remember", oldRemember.threadId, "reading.json");
	fs.mkdirSync(path.dirname(oldMark), { recursive: true });
	fs.writeFileSync(oldMark, JSON.stringify({ jobId: "rj_before", startedAt: "2026-09-14T08:00:00.000Z" }));
	const quiet = createRoom("Quiet", { "Commercial terms": COMMERCIAL });

	restart();
	setMemoryModel(LATER.model);
	assert(resolveRoomModel(memorize.agentId, "memory", createRoomModelCatalog()).effective?.model === LATER.model, "the Memory model is switched while the app is down");
	// She edits memory in its file while the app is down: a note of her own in both rooms, and in the Review room the
	// first Beta note, which the continued tidy rewrites.
	const HER_EDIT = "- An edit she made while the app was down.";
	const HER_BETA = "- Beta item 0, as she put it while the app was down.";
	fs.writeFileSync(memorizeEdited.l1bPath, fs.readFileSync(memorizeEdited.l1bPath, "utf-8").replace("### Commercial terms\n", `### Commercial terms\n\n<!-- e: id=m-0990 kind=fact saved=2026-09-20 -->\n${HER_EDIT}\n`));
	const betaFirstEdited = `${many("Beta", 2000)[0][1]} ROOM-MARK-${tidyEdited.mark}`;
	fs.writeFileSync(tidyEdited.l1bPath, fs.readFileSync(tidyEdited.l1bPath, "utf-8").replace("### Alpha\n", `### Alpha\n\n<!-- e: id=m-0990 kind=fact saved=2026-09-20 -->\n${HER_EDIT}\n`).replace(betaFirstEdited, HER_BETA));
	assert(fs.readFileSync(tidyEdited.l1bPath, "utf-8").includes(HER_BETA), "her Beta edit is in the file");
	// A page open on these rooms reads their cards before the pass reaches them.
	assert(absorb.getAbsorbRun(memorizeRead.agentId, memorizeRead.runId).stop?.kind === "restart", "the page reads the Memorize card as stopped by the restart");
	assert(review.getReviewRun(tidyRead.agentId, tidyRead.runId).stop?.kind === "restart", "the page reads the Review card as stopped by the restart");
	const readyBefore = fs.readFileSync(ready.l1bPath, "utf-8");
	const before = calls.length;
	await runStartupResumes();
	const after = calls.slice(before);

	await row("H1 her message goes through after a start that found her Remember cut", async () => {
		assertPersistentAgentTurnCanBegin(remember.agentId, remember.threadId);
	});

	await row("H2 on the desktop a cut Memorize, Review or Remember is not continued: each keeps today's stopped card, no call is made and nothing saves, her changes while the app was down and a card a page read first included", async () => {
		for (const room of [memorize, memorizeEdited, memorizeRead]) {
			const run = absorb.getAbsorbRun(room.agentId, room.runId);
			assert(run.state === "ready" && run.stop?.kind === "restart", `the stopped Memorize card offers Continue, got ${JSON.stringify({ state: run.state, stop: run.stop })}`);
			assert(!fs.readFileSync(room.l1bPath, "utf-8").includes("The point RC-0005"), "nothing the run would read saves");
		}
		for (const room of [tidy, tidyEdited, tidyRead]) {
			const run = review.getReviewRun(room.agentId, room.runId);
			assert(run.state === "ready" && run.stop?.kind === "restart" && run.leftAsIs.some((left) => left.topics.includes("Beta")), `the stopped Review card offers Continue for Beta, got ${JSON.stringify({ state: run.state, stop: run.stop, left: run.leftAsIs })}`);
		}
		assert(fs.readFileSync(tidy.l1bPath, "utf-8").includes(`${many("Beta", 2000)[0][1]} ROOM-MARK-${tidy.mark}`), "Beta's notes stay as the room wrote them");
		for (const room of [memorizeEdited, tidyEdited]) assert(fs.readFileSync(room.l1bPath, "utf-8").includes(HER_EDIT), "her edit while the app was down stays");
		assert(fs.readFileSync(tidyEdited.l1bPath, "utf-8").includes(HER_BETA), "her Beta edit stays");
		const progress = await send("GET", `/api/persistent-agents/${remember.agentId}/checkpoint/progress?conversationId=${remember.threadId}`);
		assert(progress.status === 200 && progress.body?.state === "restarted", `the Remember dialog says the app restarted, got ${progress.status} ${JSON.stringify(progress.body)}`);
		assert(pa.getPersistentAgentThread(remember.agentId, remember.threadId)?.closedReason !== "checkpoint", "the conversation stays open");
		const cutRooms = [memorize, memorizeEdited, memorizeRead, tidy, tidyEdited, tidyRead, remember];
		assert(cutRooms.every((room) => callsOf(room, before).length === 0), `no call for a cut run, got ${JSON.stringify(cutRooms.flatMap((room) => callsOf(room, before)))}`);
	});

	await row("H5 a ready card makes no call and saves nothing at start-up", async () => {
		assert(callsOf(ready, before).length === 0, `no call for a ready card, got ${JSON.stringify(callsOf(ready, before))}`);
		assert(absorb.getAbsorbRun(ready.agentId, readyRun.runId).state === "ready", "the card is still there");
		assert(fs.readFileSync(ready.l1bPath, "utf-8") === readyBefore, "memory is as it was");
	});

	await row("H6 a run whose model can't run now keeps today's stopped card, and no other model is asked", async () => {
		const run = absorb.getAbsorbRun(memorizeGone.agentId, memorizeGone.runId);
		assert(run.state === "ready" && run.stop?.kind === "restart", `the stopped card offers Continue, got ${JSON.stringify({ state: run.state, stop: run.stop })}`);
		const tidied = review.getReviewRun(tidyGone.agentId, tidyGone.runId);
		assert(tidied.state === "ready" && tidied.stop?.kind === "restart", `the stopped Review card offers Continue, got ${JSON.stringify({ state: tidied.state, stop: tidied.stop })}`);
		assert(callsOf(memorizeGone, before).length === 0 && callsOf(tidyGone, before).length === 0, `no model is asked, got ${JSON.stringify([...callsOf(memorizeGone, before), ...callsOf(tidyGone, before)])}`);
	});

	await row("H7 a Remember started before its model was recorded finishes as today: no call, and the restart line", async () => {
		assert(callsOf(oldRemember, before).length === 0, `no call, got ${JSON.stringify(callsOf(oldRemember, before))}`);
		const progress = await send("GET", `/api/persistent-agents/${oldRemember.agentId}/checkpoint/progress?conversationId=${oldRemember.threadId}`);
		assert(progress.status === 200 && progress.body?.state === "restarted", `the dialog says the app restarted, got ${progress.status} ${JSON.stringify(progress.body)}`);
	});

	await row("H8 no call reaches the Memory model as it stands now", async () => {
		assert(!after.some((call) => call.model === LATER.model), `no call on ${LATER.model}, got ${JSON.stringify(after.filter((call) => call.model === LATER.model))}`);
	});

	await row("H9 a run kind registered from outside is continued by the same pass, in every room", async () => {
		for (const room of [memorize, tidy, remember, ready, quiet]) assert(learnSaw.includes(room.agentId), `the stand-in learn is handed ${room.agentId}, got ${JSON.stringify(learnSaw)}`);
	});

	await row("H9b a card one start left stopped is not continued by a later start, though nothing stands in its way any more", async () => {
		restart();
		// The model the two runs started on is offered again while the app is down.
		offerModels([START.model, LATER.model, GONE.model]);
		setMemoryModel(memoryModelNow, [GONE.model]);
		const since = calls.length;
		try {
			assert(startedModelCanRun(GONE), "the model the two runs started on can run again");
			await runStartupResumes();
		} finally {
			offerModels();
			setMemoryModel(memoryModelNow);
		}
		assert(absorb.getAbsorbRun(memorizeGone.agentId, memorizeGone.runId).stop?.kind === "restart" && review.getReviewRun(tidyGone.agentId, tidyGone.runId).stop?.kind === "restart", "both cards still offer Continue");
		assert(callsOf(memorizeGone, since).length === 0 && callsOf(tidyGone, since).length === 0, `nothing is paid for at the later start, got ${JSON.stringify([...callsOf(memorizeGone, since), ...callsOf(tidyGone, since)])}`);
	});

	// =====================================================================
	// Her changes: each kind of change she makes to a note after a Memorize or
	// a Review read memory holds the run's change to that note, hers chosen;
	// everything else saves; each pick saves what it names.
	// =====================================================================
	for (const kind of HER_KINDS) {
		await row(`H14 ${kind}: her ${kind} after a Memorize read memory holds its change to that note, and everything else saves`, async () => {
			const run = await memorizeOverPricing(`Her ${kind} Memorize`, kind);
			await herChange(run.agentId, PRICING, kind);
			const hersNow = noteSide(run.agentId, PRICING);
			const saved = await send("POST", `/api/persistent-agents/${run.agentId}/absorb/approve`, { runId: run.runId });
			assert(saved.status === 200, `the save lands, got ${saved.status} ${JSON.stringify(saved.body)}`);
			const held = saved.body.held ?? [];
			if (kind === "unpin") {
				// Memorize never rewrites a note pinned when it read memory: its version goes beside it, so nothing meets her
				// unpin and nothing waits, and her unpin survives the save.
				const memory = fs.readFileSync(run.l1bPath, "utf-8");
				// The run marks her note and its version beside it as disagreeing, as its whole-file save would.
				const mine = noteSide(run.agentId, PRICING);
				const beside = mine?.entry.disagrees ? noteSide(run.agentId, mine.entry.disagrees) : null;
				// Her note as she left it, but for the mark that names the note beside it.
				const mineAsLeft = mine ? { ...mine, entry: { ...mine.entry, disagrees: hersNow?.entry.disagrees } } : null;
				if (mineAsLeft && mineAsLeft.entry.disagrees === undefined) delete mineAsLeft.entry.disagrees;
				assert(held.length === 0 && JSON.stringify(mineAsLeft) === JSON.stringify(hersNow) && mine?.entry.pinned === false && beside?.entry.text.includes(RUN_PRICING) && memory.includes(RUN_PRICING), `her unpin stays and the run's version lands beside her note, got held ${JSON.stringify(held)} and ${JSON.stringify(mine)}`);
				return;
			}
			assert(held.length === 1 && held[0].noteId === PRICING && held[0].why === "changed-since" && JSON.stringify(held[0].hers) === JSON.stringify(hersNow) && held[0].run?.entry.text.includes(RUN_PRICING), `the run's change to her note waits, hers as she left it, got ${JSON.stringify(held.map((change: any) => [change.noteId, change.why]))}`);
			assert(JSON.stringify(noteSide(run.agentId, PRICING)) === JSON.stringify(hersNow), "her note stays as she left it");
			const memory = fs.readFileSync(run.l1bPath, "utf-8");
			assert(memory.includes("The point RC-0001") && !/^###\s+RC-0001\s*\|/m.test(memory), "everything else saves: the run's new note, and the folded page leaves");
			if (kind === "delete") assert(noteSide(run.agentId, PRICING) === null, "a note she deleted does not come back by itself");
			await answerPicks(run.agentId, held[0], kind, RUN_PRICING);
		});
		await row(`H15 ${kind}: her ${kind} after a Review read memory holds its change to that note, and everything else saves`, async () => {
			const run = await reviewOverAlpha(`Her ${kind} Review`, kind);
			await herChange(run.agentId, ALPHA_FIRST, kind);
			const hersNow = noteSide(run.agentId, ALPHA_FIRST);
			const saved = await send("POST", `/api/persistent-agents/${run.agentId}/review/runs/${run.runId}/approve`);
			assert(saved.status === 200, `the save lands, got ${saved.status} ${JSON.stringify(saved.body)}`);
			const held = saved.body.held ?? [];
			assert(held.length === 1 && held[0].noteId === ALPHA_FIRST && held[0].why === "changed-since" && JSON.stringify(held[0].hers) === JSON.stringify(hersNow) && held[0].run !== null, `the tidy's change to her note waits, hers as she left it, got ${JSON.stringify(held.map((change: any) => [change.noteId, change.why]))}`);
			assert(JSON.stringify(noteSide(run.agentId, ALPHA_FIRST)) === JSON.stringify(hersNow), "her note stays as she left it");
			assert(!fs.readFileSync(run.l1bPath, "utf-8").includes(`${many("Beta", 2000)[0][1]} ROOM-MARK-${run.mark}`), "everything else saves: the tidy's change to Beta");
			if (kind === "delete") assert(noteSide(run.agentId, ALPHA_FIRST) === null, "a note she deleted does not come back by itself");
			await answerPicks(run.agentId, held[0], kind, held[0].run.entry.text);
		});
	}

	await row("H16 a held change stays after the run's journal is gone", async () => {
		const run = await memorizeOverPricing("Held Outlives Journal", "edit");
		await herChange(run.agentId, PRICING, "edit");
		const saved = await send("POST", `/api/persistent-agents/${run.agentId}/absorb/approve`, { runId: run.runId });
		assert(saved.status === 200 && saved.body.held?.length === 1, `the change is held, got ${JSON.stringify(saved.body)}`);
		restart();
		fs.rmSync(path.join(root, run.agentId, "runtime", "memorize-run.json"), { force: true });
		const still = readHeldChanges(run.agentId);
		assert(still.length === 1 && still[0].id === saved.body.held[0].id && still[0].run?.entry.text.includes(RUN_PRICING), `the held change is still there with the run's words, got ${JSON.stringify(still.map((change) => change.noteId))}`);
		const picked = await send("POST", `/api/persistent-agents/${run.agentId}/memory/held/${still[0].id}`, { pick: "run" });
		assert(picked.status === 200 && noteSide(run.agentId, PRICING)?.entry.text.includes(RUN_PRICING), `her pick still saves it, got ${picked.status} ${JSON.stringify(picked.body)}`);
	});

	await row("H17 with no change of hers on a note the run touches, nothing is held and the run's change saves", async () => {
		const memorized = await memorizeOverPricing("Nothing Held Memorize", "edit");
		const tidied = await reviewOverAlpha("Nothing Held Review");
		// She changes a note neither run touches.
		await herChange(memorized.agentId, "m-0002", "edit");
		await herChange(tidied.agentId, "m-1001", "edit");
		const savedM = await send("POST", `/api/persistent-agents/${memorized.agentId}/absorb/approve`, { runId: memorized.runId });
		const savedR = await send("POST", `/api/persistent-agents/${tidied.agentId}/review/runs/${tidied.runId}/approve`);
		assert(savedM.status === 200 && !savedM.body.held && savedR.status === 200 && !savedR.body.held, `nothing is held, got ${JSON.stringify([savedM.body.held, savedR.body.held])}`);
		assert(readHeldChanges(memorized.agentId).length === 0 && readHeldChanges(tidied.agentId).length === 0, "the held store is empty");
		assert(noteSide(memorized.agentId, PRICING)?.entry.text.includes(RUN_PRICING) && noteSide(memorized.agentId, "m-0002")?.entry.text === HER_WORDS, "the run's change and hers both stand");
		assert(noteSide(tidied.agentId, "m-1001")?.entry.text === HER_WORDS && !fs.readFileSync(tidied.l1bPath, "utf-8").includes(`${many("Alpha", 1000)[0][1]} ROOM-MARK-${tidied.mark}`), "the tidy's change and hers both stand");
	});

	await row("H18 an Undo of a save leaves the archive row of a note she deleted while the run read it", async () => {
		// The tidy archives Alpha's first note; she deletes that note before Save, so her archive row has the note's own id.
		tidyArchivesAlpha.add("hard-line-undo-leaves-hers");
		const run = await reviewOverAlpha("Undo Leaves Hers");
		await herChange(run.agentId, ALPHA_FIRST, "delete");
		const hersArchived = () => readArchive(run.agentId).filter((row) => row.id === ALPHA_FIRST && row.why === "user").length;
		assert(hersArchived() === 1, "her delete keeps the note in the archive");
		const saved = await send("POST", `/api/persistent-agents/${run.agentId}/review/runs/${run.runId}/approve`);
		assert(saved.status === 200 && saved.body.held?.length === 1 && saved.body.held[0].noteId === ALPHA_FIRST && saved.body.held[0].run === null && saved.body.saveId, `the rest saves and the archive of her note waits, got ${JSON.stringify(saved.body)}`);
		await answerPicks(run.agentId, saved.body.held[0], "delete", "");
		const undone = await send("POST", `/api/persistent-agents/${run.agentId}/memory/undo`, { saveId: saved.body.saveId });
		assert(undone.status === 200, `the save's Undo goes through, got ${undone.status} ${JSON.stringify(undone.body)}`);
		assert(hersArchived() === 1 && noteSide(run.agentId, ALPHA_FIRST) === null, `her deleted note stays in the archive and out of memory, got ${hersArchived()} archive rows`);
	});

	await row("H19 after an Undo of what the room learned, the next note gets an id of its own, and Delete conversation takes the chat's words and leaves every note and memory's copies of the undone one, in a room's first learn and in a later one", async () => {
		const kit = await learnRooms({ root, cwd: threadCwd, chat: START, model: { learnCalls: [] } as any });
		const { readChangeSaves } = await import("../src/memory-changes.js");
		for (const learnsBefore of [0, 1]) {
			const room = kit.makeRoom(`Undone ${learnsBefore}`);
			const code = `CODE-UNDONE-${learnsBefore}`;
			const holding = () => fs.readdirSync(room.dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && fs.readFileSync(path.join(entry.parentPath, entry.name), "utf-8").includes(code)).map((entry) => entry.name);
			if (learnsBefore) {
				kit.said(room, "FACT the cellar key hangs by the door.");
				await kit.learnNow(room);
			}
			kit.said(room, `FACT the attic word is ${code}.`);
			await kit.learnNow(room);
			const undoneId = kit.notesOf(room.agentId).find((entry) => entry.text.includes(code))?.id;
			const save = readChangeSaves(pa.createPersistentAgentInstance(room.agentId)).filter((candidate) => candidate.kind === "chat-learn").at(-1)!;
			const undone = await send("POST", `/api/persistent-agents/${room.agentId}/memory/undo`, { saveId: save.saveId });
			assert(undone.status === 200 && !kit.noteTexts(room.agentId).includes(code), `the learn is undone, got ${undone.status} ${JSON.stringify(undone.body)}`);
			// Her own note has an id of its own: were it given the undone note's id, the undone words would read as hers.
			const added = await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "fact", topic: "Mine", text: "- A note of her own." });
			assert(added.status === 200 && added.body.entry.id !== undoneId, `her next note has an id of its own, got ${JSON.stringify([undoneId, added.status, added.body?.entry?.id])}`);
			assert(holding().length > 0, "an old copy still holds the undone words");
			const notesBefore = JSON.stringify(kit.notesOf(room.agentId));
			const memoryCopies = fs.readdirSync(path.join(room.dir, "L1b"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && fs.readFileSync(path.join(entry.parentPath, entry.name), "utf-8").includes(code)).length;
			pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
			const chatWords = fs.readdirSync(room.dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && fs.readFileSync(path.join(entry.parentPath, entry.name), "utf-8").includes(`FACT the attic word is ${code}`)).map((entry) => entry.name);
			assert(chatWords.length === 0, `no file holds the chat's words, got ${JSON.stringify(chatWords)}`);
			const copiesAfter = fs.readdirSync(path.join(room.dir, "L1b"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && fs.readFileSync(path.join(entry.parentPath, entry.name), "utf-8").includes(code)).length;
			assert(copiesAfter === memoryCopies, `memory's own copies of the undone note stay, got ${memoryCopies} then ${copiesAfter}`);
			assert(JSON.stringify(kit.notesOf(room.agentId)) === notesBefore && kit.noteTexts(room.agentId).includes("A note of her own."), "every note stays as it was, her own included");
		}
	});

	await row("H19b an Undo that puts back a file from before ids gives no note the id of a learned note in the archive, and Delete conversation leaves every note and the archived one", async () => {
		const kit = await learnRooms({ root, cwd: threadCwd, chat: START, model: { learnCalls: [] } as any });
		const { readChangeSaves } = await import("../src/memory-changes.js");
		const room = kit.makeRoom("Undone old file");
		// A note of the room's own, written before the chat as rooms once started with one, unmarked.
		const made = pa.createPersistentAgentInstance(room.agentId);
		const madeFile = made.l1bCurrentPath(made.readAgentJson()!);
		fs.writeFileSync(madeFile, fs.readFileSync(madeFile, "utf-8").replace("## Active Items\n\n", "## Active Items\n\n- Call the harbour office.\n\n"));
		kit.said(room, "FACT the archived word is CODE-ARCHIVED.");
		await kit.learnNow(room);
		const learnedId = kit.notesOf(room.agentId).find((entry) => entry.text.includes("CODE-ARCHIVED"))!.id;
		assert((await send("DELETE", `/api/persistent-agents/${room.agentId}/memory/entries/${learnedId}`)).status === 200, "the learned note moves to the archive");
		const mine = await send("POST", `/api/persistent-agents/${room.agentId}/memory/entries`, { kind: "fact", topic: "Mine", text: "- My spare key is under the mat." });
		assert(mine.status === 200, `her note saves, got ${mine.status}`);
		// The file as it was before ids: no counter, no note marks.
		const instance = pa.createPersistentAgentInstance(room.agentId);
		const file = instance.l1bCurrentPath(instance.readAgentJson()!);
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").split("\n").filter((line) => !/^[ \t]*<!--\s*(e:|entries:\s*next=)/.test(line)).join("\n"));
		kit.said(room, "FACT the new word is CODE-NEW.");
		await kit.learnNow(room);
		const save = readChangeSaves(pa.createPersistentAgentInstance(room.agentId)).filter((candidate) => candidate.kind === "chat-learn").at(-1)!;
		const undone = await send("POST", `/api/persistent-agents/${room.agentId}/memory/undo`, { saveId: save.saveId });
		assert(undone.status === 200 && !kit.noteTexts(room.agentId).includes("CODE-NEW"), `the learn is undone, got ${undone.status} ${JSON.stringify(undone.body)}`);
		const kept = kit.notesOf(room.agentId).map((entry) => [entry.id, entry.text]);
		assert(kept.length === 2 && kept.every(([id]) => id !== learnedId), `no note in memory has the archived learned note's id, got ${JSON.stringify([learnedId, kept])}`);
		const archived = async () => JSON.stringify((await send("GET", `/api/persistent-agents/${room.agentId}/memory/archive?limit=200`)).body);
		const archiveBefore = await archived();
		assert(archiveBefore.includes("CODE-ARCHIVED"), "the learned note is in the archive");
		pa.writePersistentAgentMementoBoundary(room.agentId, room.threadId, new Date(), { runtimeCwd: threadCwd });
		const left = kit.notesOf(room.agentId).map((entry) => [entry.id, entry.text]);
		assert(JSON.stringify(left) === JSON.stringify(kept), `Delete conversation leaves every note as it was, got ${JSON.stringify(left)}`);
		assert(await archived() === archiveBefore, "and the archived learned note stays there");
	});

	// =====================================================================
	// A shared server: nothing continues by itself. Last, since the hooks stay registered.
	// =====================================================================
	await row("H13 on a shared server nothing continues by itself", async () => {
		const room = await cutMemorize("Memorize Shared");
		restart();
		registerServerHooks({});
		const since = calls.length;
		const sawBefore = learnSaw.length;
		await runStartupResumes();
		assert(callsOf(room, since).length === 0 && learnSaw.length === sawBefore, `no run kind is handed a room, got ${JSON.stringify({ calls: callsOf(room, since), learn: learnSaw.slice(sawBefore) })}`);
	});
} catch (error) {
	failures.push(`setup: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
} finally {
	for (const hold of held.splice(0)) hold.answer();
	gateway.closeAllConnections();
	gateway.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
}

if (failures.length) {
	console.error(`memory-apply hard-line smoke: ${failures.length} failed\n${failures.join("\n\n")}`);
	process.exit(1);
}
console.log("memory-apply hard-line smoke: ok");
process.exit(0);
