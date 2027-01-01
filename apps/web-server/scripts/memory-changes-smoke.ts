// A room's memory keeps a change log: every save says, note by note, what it
// changed, with the words before and after, and Undo serves any one of those
// rows, not only the newest Memorize.
//
// Four parts, on real rooms in a temp HOME:
// - Rows per writer. Each writer on main changes notes or pages: the note
//   actions through their own routes (add, edit, pin, unpin, move, finish,
//   delete, restore, delete for good), the migration a first edit makes,
//   Memorize, Review, Remember, a rename and an undo. History, read through its
//   route, names each change with its words.
// - Undo on one row. A hand edit's row goes back alone; sent again after a lost
//   answer it writes nothing; a note changed since is refused with the later
//   change's day and nothing written; an added note goes to the archive; an
//   undo's own row can be undone. A Memorize undone after one of its notes was
//   changed again puts back the rest and names that one.
// - History pages back through every save, newest first.
// - A kill at each write. A child process runs one save under
//   kill-at-write-preload.mjs, traced once, then killed at each step it traces;
//   once the room settles, the memory and its archive are as before with no new
//   rows, or as after with exactly the rows of the save: both or neither.
//
// Offline: no server port, no provider, no network.
// Run alone, from apps/web-server: node --import tsx/esm scripts/memory-changes-smoke.ts
// MEMORY_CHANGES_ONLY=rows|undo|history|kills runs one part.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";

const THIS_FILE = fileURLToPath(import.meta.url);
const MODEL = { provider: "openai-compatible", model: "gpt-5.5", label: "GPT-5.5" };
const DAY = "2026-09-13";
const SAVED_AT = new Date(`${DAY}T09:05:00.000Z`);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

/** Every place the stores read, under one home; the profile files a Memorize, Review and Remember need. */
function useHome(home: string): { agentsRoot: string; env: Record<string, string> } {
	const agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
	const agentDir = path.join(home, ".exxperts", "agent");
	const env = { HOME: home, USERPROFILE: home, EXXPERTS_STATE_HOME: home, EXXPERTS_CODING_AGENT_DIR: agentDir, PI_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot };
	Object.assign(process.env, env);
	const appDir = path.join(home, ".exxperts", "app");
	fs.mkdirSync(appDir, { recursive: true });
	fs.writeFileSync(
		path.join(appDir, "openai-compatible-ai-profile.json"),
		JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" }, null, 2),
	);
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2));
	return { agentsRoot, env };
}

// --- Fixtures ------------------------------------------------------------------

function entryLine(id: string, kind: string, saved: string, text: string, extra = ""): string {
	return `<!-- e: id=${id} kind=${kind} saved=${saved}${extra ? ` ${extra}` : ""} -->\n${text}\n`;
}

const NOTES = {
	pricing: "- The pricing arrangement follows the volume schedule agreed in September.",
	window: "- The delivery window is six weeks from the day the order is signed.",
	summaries: "- Commercial summaries go out as one page, numbers first.",
	chase: "- Chase the vendor for the signed addendum.",
	invoicing: "- Confirm the invoicing day with finance before the quarter closes.",
};

const FOLDED_PAGE = [
	"### RC-0001 | OPEN | 2026-09-11 | Addendum signed",
	"",
	"**Session arc:** Addendum signed.",
	"",
	"**Body:**",
	"- The vendor returned the signed addendum, so that chase is finished.",
	"- The delivery window is now four weeks from the day the order is signed.",
	"",
	"**Parked:**",
	"Nothing parked.",
	"",
].join("\n");

/** A room's memory with entry ids in place; `extraNote` is one more line in Working style. */
function memoryFixture(agentId: string, options: { page?: boolean; extraNote?: string } = {}): string {
	return [
		"<!-- exxeta:l1b schema_version=1 -->",
		"",
		"## Chronos",
		"",
		`- Persistent agent id: ${agentId}`,
		"- Lifecycle state: ready",
		"- Last checkpoint: cp_20260912_0001",
		"- Last checkpoint at: 2026-09-12T09:00:00.000Z",
		"- Last consolidation: none",
		"",
		"## Deep Memory",
		"",
		"<!-- entries: next=300 -->",
		"",
		"### Commercial terms",
		"",
		entryLine("m-0001", "fact", "2026-09-01", NOTES.pricing),
		entryLine("m-0002", "fact", "2026-09-01", NOTES.window),
		"### Working style",
		"",
		entryLine("m-0003", "practice", "2026-09-02", NOTES.summaries),
		...(options.extraNote ? [entryLine("m-0004", "practice", "2026-09-02", options.extraNote)] : []),
		"## Active Items",
		"",
		entryLine("m-0201", "item", "2026-09-01", NOTES.chase, "status=open"),
		entryLine("m-0202", "item", "2026-09-02", NOTES.invoicing, "status=open"),
		"## Recent Context",
		"",
		...(options.page ? [FOLDED_PAGE] : []),
	].join("\n");
}

/** The same notes as an older room wrote them: no entry ids, a stamp in the text. */
function v1Fixture(agentId: string): string {
	return [
		"<!-- exxeta:l1b schema_version=1 -->",
		"",
		"## Chronos",
		"",
		`- Persistent agent id: ${agentId}`,
		"- Last checkpoint: none",
		"",
		"## Deep Memory",
		"",
		"### Commercial terms",
		"",
		`${NOTES.pricing.slice(0, -1)} (saved 2026-09-01).`,
		NOTES.window,
		"",
		"## Active Items",
		"",
		NOTES.chase,
		"",
		"## Recent Context",
		"",
	].join("\n");
}

// --- Saves a child runs under the kill preload -----------------------------------

const KILL_ROOM = "Change Log Kill Room";

interface KillSave {
	name: string;
	/** Lays the room out as it stands before the save; runs before the preload is armed. */
	prepare(home: string): Promise<void>;
	/** The save itself, with a fixed clock. */
	save(home: string): Promise<void>;
	/** The save changes the archive too, so a kill must leave that change with the rows or neither. */
	changesArchive?: true;
}

async function killRoom(home: string, options: { extraNote?: string } = {}): Promise<string> {
	const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
	const created = createPersistentAgentFromScaffoldInput({ displayName: KILL_ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	const agentId = created.agent.agentId;
	const l1b = path.join(useHome(home).agentsRoot, agentId, "L1b", "current.md");
	fs.writeFileSync(l1b, memoryFixture(agentId, options), { mode: 0o600 });
	fs.writeFileSync(path.join(path.dirname(home), "room.txt"), agentId);
	return agentId;
}

const roomOf = (home: string) => fs.readFileSync(path.join(path.dirname(home), "room.txt"), "utf-8");
const noteOf = (home: string, name: string) => fs.readFileSync(path.join(path.dirname(home), name), "utf-8");

const EDITED_WINDOW = "- The delivery window is four weeks from the day the order is signed.";

async function handEdit(agentId: string, id: string, text: string, now: Date): Promise<string> {
	const { applyUserEdit } = await import("../src/memory-entries.js");
	const { loadMemoryDocument, writeMemoryDocument } = await import("../src/memory-entries-store.js");
	const next = applyUserEdit(loadMemoryDocument(agentId).doc, { op: "edit", id, text, today: DAY }).doc;
	return writeMemoryDocument(agentId, next, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: id, now }).memoryEditId;
}

const KILL_SAVES: KillSave[] = [
	{
		name: "hand edit",
		prepare: async (home) => { await killRoom(home); },
		save: async (home) => { await handEdit(roomOf(home), "m-0002", EDITED_WINDOW, SAVED_AT); },
	},
	{
		name: "delete for good",
		prepare: async (home) => {
			const agentId = await killRoom(home);
			const { appendArchive } = await import("../src/memory-entries-store.js");
			appendArchive(agentId, [{ entry: { id: "m-0009", kind: "fact", saved: "2026-09-01", text: "- The old office closes on Fridays.", refs: 0 } as any, why: "user", topic: "Commercial terms", section: "Deep Memory" }], new Date(`${DAY}T08:00:00.000Z`));
		},
		save: async (home) => {
			const { deleteArchivedEntry } = await import("../src/memory-entries-store.js");
			deleteArchivedEntry(roomOf(home), "m-0009", SAVED_AT);
		},
		changesArchive: true,
	},
	{
		name: "rename of an earlier version",
		prepare: async (home) => { await killRoom(home, { extraNote: `- ${KILL_ROOM} answers in English.` }); },
		save: async (home) => {
			const { renameTheOldWay } = await import("./smoke-old-rename.js");
			renameTheOldWay(roomOf(home), KILL_ROOM, "Change Log Renamed Room");
		},
	},
	{
		name: "row undo",
		prepare: async (home) => {
			const agentId = await killRoom(home);
			fs.writeFileSync(path.join(path.dirname(home), "save.txt"), await handEdit(agentId, "m-0002", EDITED_WINDOW, new Date(`${DAY}T08:00:00.000Z`)));
		},
		save: async (home) => {
			const { undoMemorySave } = await import("../src/memory-undo.js");
			undoMemorySave(roomOf(home), noteOf(home, "save.txt"), SAVED_AT, { note: "m-0002", requestId: "kill-undo" });
		},
	},
	{
		name: "remember",
		prepare: async (home) => {
			const agentId = await killRoom(home);
			const persistent = await import("../src/persistent-agents.js");
			const cwd = path.join(home, "work");
			fs.mkdirSync(cwd, { recursive: true });
			const threadId = "pi_change_log_kill";
			const written = persistent.writePersistentAgentThread(agentId, threadId, { state: "active", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: "We chose the blue logo." }] }, {
				createRuntime: ({ model }) => persistent.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId, model, cwd }),
			});
			persistent.openPersistentAgentPiSessionManager(agentId, written.thread.runtime as any, cwd).appendMessage({ role: "user", content: "We chose the blue logo.", timestamp: Date.now() });
			const proposal = await persistent.buildCheckpointProposal({ agentId, conversationId: threadId, model: MODEL, density: "standard", items: [{ kind: "user", text: "We chose the blue logo." }], runtimeCwd: cwd }, async () => ({
				text: "TITLE:\nThe logo\n\nSESSION_ARC:\nWe picked a logo.\n\nBODY:\n- The blue logo was chosen.\n\nPARKED:\nNone\n",
				usage: { input: 1, output: 1, totalTokens: 2, cost: 0 },
			}));
			fs.writeFileSync(path.join(path.dirname(home), "approve.json"), JSON.stringify({ conversationId: threadId, model: MODEL, density: proposal.density, proposal, approvedRecentContext: REMEMBERED_PAGE }));
		},
		save: async (home) => {
			const persistent = await import("../src/persistent-agents.js");
			const parsed = persistent.parseCheckpointApprovalRequest(JSON.parse(noteOf(home, "approve.json")), roomOf(home));
			persistent.writeApprovedCheckpoint(parsed.request, parsed.warnings, SAVED_AT, { runtimeCwd: path.join(home, "work") });
		},
	},
];

const REMEMBERED_PAGE = "### RC-DRAFT | CLOSED | 2026-09-13 | The logo\n\n**Session arc:** We picked a logo.\n\n**Body:**\n- The blue logo was chosen.\n\n**Parked:**\nNone\n";

/** What a save may leave: the memory, its archive, and every record's rows. */
interface RoomState {
	core: string;
	archive: string;
	/** Each event record's rows, as JSON, sorted: record ids carry a random part, rows never do. */
	rows: string[];
	/** Records written without rows: a save of this change never writes one. */
	rowless: string[];
}

async function roomState(home: string): Promise<RoomState> {
	const agentId = roomOf(home);
	const { getPersistentAgentStatus, createPersistentAgentInstance } = await import("../src/persistent-agents.js");
	getPersistentAgentStatus(agentId);
	const { MEMORY_ARCHIVE_ENTRIES_FILE } = await import("../src/memory-entries-store.js");
	const instance = createPersistentAgentInstance(agentId);
	const meta = instance.readAgentJson();
	const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : "");
	const rows: string[] = [];
	const rowless: string[] = [];
	const eventsDir = path.join(instance.rootDir, "events");
	for (const file of fs.existsSync(eventsDir) ? fs.readdirSync(eventsDir, { recursive: true, encoding: "utf-8" }) : []) {
		if (!file.endsWith(".json")) continue;
		const record = JSON.parse(fs.readFileSync(path.join(eventsDir, file), "utf-8"));
		const log = typeof record.changesRelPath === "string" ? path.join(instance.rootDir, record.changesRelPath) : "";
		if (log && fs.existsSync(log)) rows.push(JSON.stringify(JSON.parse(fs.readFileSync(log, "utf-8")).changes));
		else rowless.push(file);
	}
	// A Remember's checkpoint and session ids end in a random part, and the memory names them: two runs of one save differ there alone.
	// So do the conversation's entry ids that the page's parts name: each run writes the conversation afresh.
	const sameId = (text: string) => text.replace(/\b(cp|s)_(\d{8}T\d{6}Z)_[a-z0-9]+/g, "$1_$2").replace(/\bparts=[0-9a-f.,]+/g, (parts) => parts.replace(/[0-9a-f]{8}/g, "id"));
	return { core: sameId(read(instance.l1bCurrentPath(meta))), archive: read(path.join(instance.l1bArchiveDir(meta), MEMORY_ARCHIVE_ENTRIES_FILE)), rows: rows.map(sameId).sort(), rowless: rowless.sort() };
}

if (process.argv[2] === "--save" || process.argv[2] === "--state") {
	const home = process.env.KILL_ROOT!;
	useHome(home);
	// The three writers whose saves a settle finishes register themselves when they load.
	await import("../src/memory-entries-store.js");
	await import("../src/persistent-agent-remember-save.js");
	await import("../src/persistent-agent-forget.js");
	if (process.argv[2] === "--state") {
		process.stdout.write(JSON.stringify(await roomState(home)));
		process.exit(0);
	}
	const save = KILL_SAVES.find((candidate) => candidate.name === process.argv[3])!;
	await save.prepare(home);
	fs.writeFileSync(path.join(path.dirname(home), "old.json"), JSON.stringify(await roomState(home)));
	fs.writeFileSync(process.env.KILL_ARM_AT!, "");
	await save.save(home);
	process.exit(0);
}

// =================================================================================
// The parent.
// =================================================================================

const only = process.env.MEMORY_CHANGES_ONLY;
const part = (name: string) => !only || only === name;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "memory-changes-smoke-"));
const home = path.join(tempRoot, "home");
fs.mkdirSync(home, { recursive: true });
const { agentsRoot } = useHome(home);
process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? "warn";
const { SMOKE_SERVER_AUTH_ENV } = await import("./smoke-server-process.js");
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV);

const persistent = await import("../src/persistent-agents.js");
const { approveAbsorbRun, getAbsorbRun, setAbsorbFoldRateLimitPauseForTests, startAbsorbRun } = await import("../src/absorb-run.js");
const { approveReviewRun, getReviewRun, startReviewRun } = await import("../src/review-run.js");
const { deleteArchivedEntry, readArchive } = await import("../src/memory-entries-store.js");
const { renamePersistentAgent } = await import("../src/persistent-agent-rename.js");
const { renameTheOldWay } = await import("./smoke-old-rename.js");
const { createPersistentRoomMemoryRecallTool, MEMORY_RECALL_REASON_WORDS } = await import("../src/persistent-room-memory-recall-tool.js");
const { memoryChangeWords } = await import("../../web-ui/src/memory-surface-copy.js");
await import("../src/room-settings-routes.js");
await import("../src/memory-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
const { waitEvery } = await import("./smoke-wait.js");
app.log.level = "silent";

async function call(method: "GET" | "PUT" | "POST" | "DELETE", url: string, payload?: unknown): Promise<{ status: number; body: any }> {
	const answer = await app.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, ...(payload === undefined ? {} : { payload: payload as any }) });
	return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
}
async function ok(method: "GET" | "PUT" | "POST" | "DELETE", url: string, payload?: unknown): Promise<any> {
	const answer = await call(method, url, payload);
	assert(answer.status === 200, `${method} ${url}: ${answer.status} ${JSON.stringify(answer.body)}`);
	return answer.body;
}
const roomUrl = (agentId: string, tail: string) => `/api/persistent-agents/${encodeURIComponent(agentId)}/memory/${tail}`;
const history = async (agentId: string, before?: string) => ok("GET", roomUrl(agentId, `history${before ? `?before=${encodeURIComponent(before)}` : ""}`));
const newest = async (agentId: string) => (await history(agentId)).history[0];
const undo = (agentId: string, body: Record<string, unknown>) => call("POST", roomUrl(agentId, "undo"), body);

function createRoom(displayName: string, fixture: (agentId: string) => string): { agentId: string; l1bPath: string } {
	const created = persistent.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	const agentId = created.agent.agentId;
	const l1bPath = path.join(agentsRoot, agentId, "L1b", "current.md");
	fs.writeFileSync(l1bPath, fixture(agentId), { mode: 0o600 });
	return { agentId, l1bPath };
}

/** The note's words in the memory now, or null when the core has no such note. */
async function noteText(agentId: string, id: string): Promise<string | null> {
	const entries = await ok("GET", roomUrl(agentId, "entries"));
	for (const topic of entries.topics) for (const entry of topic.entries) if (entry.id === id) return String(entry.text).trim();
	return null;
}

function eventFiles(agentId: string): string[] {
	const dir = path.join(agentsRoot, agentId, "events");
	return fs.readdirSync(dir, { recursive: true, encoding: "utf-8" }).filter((file) => file.endsWith(".json")).sort();
}

/** Each line of a row's words, as JSON writes it, long enough that finding it in a record is no accident. */
function rowLines(row: any): string[] {
	const texts = row.what === "archive" ? [row.note?.entry?.text] : row.what === "page" ? [row.before?.text, row.after?.text] : [row.before?.entry?.text, row.after?.entry?.text];
	return texts.filter((text): text is string => typeof text === "string").flatMap((text) => text.split("\n")).map((line) => line.trim()).filter((line) => line.length >= 12).map((line) => JSON.stringify(line).slice(1, -1));
}

/**
 * Every event record of every room here holds no note's or page's words: they live in the change log's file the
 * record names. The one exception is main's own: a delete for good's record keeps the note's first words (`edit.text`).
 */
function recordsHoldNoWords(): void {
	let checked = 0;
	for (const agentId of fs.readdirSync(agentsRoot)) {
		if (!fs.existsSync(path.join(agentsRoot, agentId, "events"))) continue;
		for (const file of eventFiles(agentId)) {
			const record = JSON.parse(fs.readFileSync(path.join(agentsRoot, agentId, "events", file), "utf-8"));
			assert(!("changes" in record) && !(Array.isArray(record.left) && record.left.some((entry: any) => "now" in entry)), `${agentId}/${file}: a record carries no rows and no words of the notes an undo left, got ${JSON.stringify(record)}`);
			if (typeof record.changesRelPath !== "string") continue;
			const log = JSON.parse(fs.readFileSync(path.join(agentsRoot, agentId, record.changesRelPath), "utf-8"));
			const lines = [...log.changes.flatMap(rowLines), ...(log.leftNow ?? []).flatMap((left: any) => rowLines({ what: "archive", note: { entry: { text: left.now } } }))];
			const json = JSON.stringify(record.edit ? { ...record, edit: { ...record.edit, text: undefined } } : record);
			const leaked = lines.filter((line) => json.includes(line));
			assert(leaked.length === 0, `${agentId}/${file}: the record holds no words of its rows, got ${JSON.stringify(leaked)}`);
			checked++;
		}
	}
	assert(checked > 0, "some records name their rows");
	pass(`no event record holds a note's or a page's words (${checked} records with rows)`);
}

const MONTH_WORDS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The day a later change is named by, "13 Sep": three letters for every month, September too, where en-GB writes "Sept". */
function dayWord(at: Date): string {
	return `${at.getDate()} ${MONTH_WORDS[at.getMonth()]}`;
}

/** A moment as History words it, on this computer's clock: "13 Sep, 14:02". */
function momentWord(at: Date): string {
	return `${dayWord(at)}, ${at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

let passed = 0;
function pass(label: string): void {
	passed += 1;
	console.log(`  ok  ${label}`);
}

// --- Memorize and Review, scripted ---------------------------------------------------

const WAIT = waitEvery(2, 60_000);
setAbsorbFoldRateLimitPauseForTests(0);

const MEMORIZE_ADDED = "- The signed addendum of 2026-09-11 is what the delivery window now follows.";
const MEMORIZE_WINDOW = "- The delivery window is four weeks from the day the order is signed, as the addendum sets it out.";

const MEMORIZE_OPS = [
	{ op: "add", topic: "Commercial terms", kind: "fact", text: MEMORIZE_ADDED },
	{ op: "supersede", id: "m-0002", text: MEMORIZE_WINDOW },
	{ op: "close", id: "m-0201" },
];

async function memorize(agentId: string, ops: unknown[] = MEMORIZE_OPS): Promise<string> {
	const reply = (ops: unknown[]) => ({ text: ["The addendum came back signed.", "", "```json", JSON.stringify({ ops }, null, 2), "```", ""].join("\n"), usage: { input: 2400, output: 240, totalTokens: 2640 } });
	const started = startAbsorbRun({
		agentId,
		assessmentMarkdown: "## What these sessions leave behind\n\n- The delivery window changed and one open item was finished.",
		model: MODEL,
		generate: async () => reply(ops),
		probe: async () => { throw new Error("fetch failed"); },
		now: () => new Date(`${DAY}T09:00:00.000Z`),
	});
	let run = getAbsorbRun(agentId, started.runId);
	await WAIT(() => !["prepass", "folding", "budget"].includes((run = getAbsorbRun(agentId, started.runId)).state), "the Memorize run ends");
	assert(run.state === "ready", `a scripted Memorize ends ready, got ${run.state} ${run.error ?? ""}`);
	return approveAbsorbRun(agentId, started.runId, SAVED_AT).saveId;
}

/** A Remember of one short conversation, approved: the page it keeps is REMEMBERED_PAGE. */
async function remember(agentId: string, threadId: string): Promise<void> {
	const cwd = fs.mkdtempSync(path.join(tempRoot, "remember-cwd-"));
	const written = persistent.writePersistentAgentThread(agentId, threadId, { state: "active", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: "We chose the blue logo." }] }, {
		createRuntime: ({ model }) => persistent.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId, model, cwd }),
	});
	persistent.openPersistentAgentPiSessionManager(agentId, written.thread.runtime as any, cwd).appendMessage({ role: "user", content: "We chose the blue logo.", timestamp: Date.now() });
	const proposal = await persistent.buildCheckpointProposal({ agentId, conversationId: threadId, model: MODEL, density: "standard", items: [{ kind: "user", text: "We chose the blue logo." }], runtimeCwd: cwd }, async () => ({
		text: "TITLE:\nThe logo\n\nSESSION_ARC:\nWe picked a logo.\n\nBODY:\n- The blue logo was chosen.\n\nPARKED:\nNone\n",
		usage: { input: 1, output: 1, totalTokens: 2, cost: 0 },
	}));
	const parsed = persistent.parseCheckpointApprovalRequest({ conversationId: threadId, model: MODEL, density: proposal.density, proposal, approvedRecentContext: REMEMBERED_PAGE }, agentId);
	persistent.writeApprovedCheckpoint(parsed.request, parsed.warnings, SAVED_AT, { runtimeCwd: cwd });
}

async function review(agentId: string, ops: unknown[] = [{ op: "archive", id: "m-0003", why: "stale" }]): Promise<string> {
	const started = startReviewRun(agentId, {
		depth: "tidy",
		model: MODEL,
		generate: async () => ({ text: ["The summaries note is out of date.", "", "```json", JSON.stringify({ ops }, null, 2), "```", ""].join("\n"), usage: { input: 2400, output: 260, totalTokens: 2660, cost: 0.0031 } }),
		resolveModelWindow: () => ({ contextWindow: 400_000, maxOutputTokens: 16_384 }),
		now: () => new Date(`${DAY}T09:00:00.000Z`),
	});
	let run = getReviewRun(agentId, started.runId);
	await WAIT(() => !["prepass", "tidying", "budget"].includes((run = getReviewRun(agentId, started.runId)).state), "the Review run ends");
	assert(run.state === "ready", `a scripted Review ends ready, got ${run.state} ${JSON.stringify(run.error ?? "")}`);
	return approveReviewRun(agentId, started.runId, SAVED_AT).saveId;
}

function only1(list: any[] | undefined, label: string): any {
	assert(list?.length === 1, `${label}: one row, got ${JSON.stringify(list)}`);
	return list![0];
}

// --- Part 1: rows per writer -----------------------------------------------------------

async function rowsPerWriter(): Promise<void> {
	const room = createRoom("Change Log Notes Room", (agentId) => memoryFixture(agentId, { extraNote: "- Change Log Notes Room answers in English." }));
	const id = room.agentId;

	const added = await ok("POST", roomUrl(id, "entries"), { kind: "fact", topic: "Commercial terms", text: "- The account manager is reachable on Tuesdays." });
	const addRow = only1((await newest(id)).changes, "add");
	assert(addRow.change === "added" && addRow.note === added.entry.id && addRow.after === "- The account manager is reachable on Tuesdays." && addRow.before === undefined && addRow.topic === "Commercial terms", `an add's row names the note and its words, got ${JSON.stringify(addRow)}`);
	pass("add: one row, added, with its words and topic, and Undo");

	await ok("PUT", roomUrl(id, "entries/m-0002"), { text: EDITED_WINDOW });
	const editRow = only1((await newest(id)).changes, "edit");
	assert(editRow.change === "changed" && editRow.note === "m-0002" && editRow.before === NOTES.window && editRow.after === EDITED_WINDOW, `an edit's row has the words before and after, got ${JSON.stringify(editRow)}`);
	pass("edit: one row, changed, with the words before and after");

	await ok("PUT", roomUrl(id, "entries/m-0001"), { pinned: true });
	assert(only1((await newest(id)).changes, "pin").change === "pinned", "a pin's row says pinned");
	await ok("PUT", roomUrl(id, "entries/m-0001"), { pinned: false });
	assert(only1((await newest(id)).changes, "unpin").change === "unpinned", "an unpin's row says unpinned");
	pass("pin and unpin: one row each");

	await ok("PUT", roomUrl(id, "entries/m-0003"), { topic: "Delivery", newTopic: true });
	const moveRow = only1((await newest(id)).changes, "move");
	assert(moveRow.change === "moved" && moveRow.topic === "Delivery" && moveRow.fromTopic === "Working style" && moveRow.note === "m-0003", `a move's row names both topics, got ${JSON.stringify(moveRow)}`);
	pass("move: one row, with the topic before and after");

	await ok("PUT", roomUrl(id, "entries/m-0201"), { status: "done" });
	const doneRow = only1((await newest(id)).changes, "finish");
	assert(doneRow.change === "finished" && doneRow.note === "m-0201", `a finished item's row says finished, got ${JSON.stringify(doneRow)}`);
	// Allowed: an item she ticks herself is done, in the archive's words too.
	const { archivedNoteTitle, archiveRowMeta, fmtMemoryDay, fmtMemoryMoment, lineDay } = await import("../../web-ui/src/memory-surface-copy.js");
	mock.timers.enable({ apis: ["Date"], now: new Date(2027, 0, 2, 12) });
	const days = [fmtMemoryDay("2026-12-24"), fmtMemoryDay(new Date(2026, 11, 24).getTime()), fmtMemoryMoment(new Date(2026, 11, 24, 9, 5).getTime()).split(",")[0], lineDay("2026-12-24"), lineDay("2027-01-01"), fmtMemoryDay("2027-01-01")];
	mock.timers.reset();
	assert(days.join("|") === "24 Dec 2026|24 Dec 2026|24 Dec 2026|24 Dec 2026|yesterday|1 Jan", `past the turn of the year a day of the last one says its year, got ${days.join("|")}`);
	const ticked = (await ok("GET", roomUrl(id, "entries"))).topics.flatMap((topic: any) => topic.entries).find((entry: any) => entry.id === "m-0201");
	assert(ticked?.status === "done" && ticked.removed === undefined && archivedNoteTitle(ticked) === "Done" && archiveRowMeta("2026-12-09", "done", ticked) === `archived ${fmtMemoryDay("2026-12-09")} · finished`, `an item she ticks reads done, got ${JSON.stringify(ticked)}`);
	await ok("PUT", roomUrl(id, "entries/m-0201"), { status: "open" });
	assert(only1((await newest(id)).changes, "reopen").change === "reopened", "a reopened item's row says reopened");
	pass("finish and reopen: one row each");

	await ok("DELETE", roomUrl(id, "entries/m-0202"));
	const deleteRow = only1((await newest(id)).changes, "delete");
	assert(deleteRow.change === "archived" && deleteRow.before === NOTES.invoicing && deleteRow.after === undefined && deleteRow.note === "m-0202", `a delete's row keeps the words it took out, got ${JSON.stringify(deleteRow)}`);
	pass("delete: one row, archived, with the words it took out");

	await ok("POST", roomUrl(id, "archive/m-0202/restore"));
	const restoreRow = only1((await newest(id)).changes, "restore");
	assert(restoreRow.change === "restored" && restoreRow.after === NOTES.invoicing && restoreRow.note === "m-0202", `a restore's row says restored, got ${JSON.stringify(restoreRow)}`);
	pass("restore: one row, restored");

	await ok("DELETE", roomUrl(id, "entries/m-0202"));
	await ok("DELETE", roomUrl(id, "archive/m-0202"));
	// On the desktop the archive's Delete erases as Forget does: its row has no words, and the note's earlier rows keep none.
	const gone = await newest(id);
	assert(gone.kind === "forget" && gone.operation === "archive_delete" && gone.changes === undefined, `a delete for good's row says what went and keeps no words, got ${JSON.stringify(gone)}`);
	assert(!JSON.stringify(await history(id)).includes(NOTES.invoicing.slice(2)), "no row of the history keeps the deleted note's words");
	pass("delete for good: one row, with no words, and the note's earlier rows keep none");

	// The store's delete from the archive alone, which a shared server's routes call: a long note keeps its first 200
	// characters, as its record always has, and the line says the rest is gone.
	const LONG_NOTE = `- ${"The vendor's warehouse in the north takes deliveries on weekdays only. ".repeat(5).trim()}`;
	const long = await ok("POST", roomUrl(id, "entries"), { kind: "fact", topic: "Commercial terms", text: LONG_NOTE });
	await ok("DELETE", roomUrl(id, `entries/${long.entry.id}`));
	deleteArchivedEntry(id, long.entry.id);
	const cutRow = only1((await newest(id)).changes, "delete for good of a long note");
	assert(LONG_NOTE.length > 200 && cutRow.change === "deleted" && cutRow.before === `${LONG_NOTE.slice(0, 200).trimEnd()}…`, `a long note deleted for good shows its first 200 characters and a mark that the rest is gone, got ${JSON.stringify(cutRow)}`);
	pass("the store's delete from the archive alone, of a long note: its first 200 characters, marked as cut");

	renamePersistentAgent(id, "Change Log Other Room");
	const newName = await newest(id);
	assert(!(newName.kind === "rename" && newName.changes?.length) && fs.readFileSync(path.join(agentsRoot, id, "L1b", "current.md"), "utf-8").includes("- Change Log Notes Room answers in English."), `a new name changes no note, got ${JSON.stringify(newName)}`);
	pass("rename: a new room name leaves every note as it is");

	// A save an earlier version made, which wrote the name into the notes, still shows what it did.
	renameTheOldWay(id, "Change Log Notes Room", "Change Log Renamed Room");
	const renamed = await newest(id);
	const renameRow = only1(renamed.changes, "rename");
	assert(renamed.kind === "rename" && renameRow.change === "changed" && renameRow.before === "- Change Log Notes Room answers in English." && renameRow.after === "- Change Log Renamed Room answers in English.", `a rename's row has the note before and after, got ${JSON.stringify(renamed)}`);
	pass("a rename from an earlier version: one row, changed, with the old name and the new one");

	const migrated = createRoom("Change Log Older Room", v1Fixture);
	const migratedEntries = await ok("GET", roomUrl(migrated.agentId, "entries"));
	const windowId = migratedEntries.topics.flatMap((topic: any) => topic.entries).find((entry: any) => String(entry.text).trim() === NOTES.window).id;
	await ok("PUT", roomUrl(migrated.agentId, `entries/${windowId}`), { text: EDITED_WINDOW });
	const migratedHistory = (await history(migrated.agentId)).history;
	const migration = migratedHistory.find((event: any) => event.kind === "migrate");
	assert(migration && Array.isArray(migration.changes), `the migration's save carries rows, got ${JSON.stringify(migration)}`);
	assert(migration.changes.every((row: any) => row.note === null), `a migration's rows offer no Undo, got ${JSON.stringify(migration.changes)}`);
	assert(!migration.changes.some((row: any) => row.change === "changed"), `a stamp moved into the note's details is no change of words, got ${JSON.stringify(migration.changes)}`);
	const afterMigration = only1(migratedHistory[0].changes, "edit after the migration");
	assert(migratedHistory[0].kind === "user_edit" && afterMigration.before === NOTES.window && afterMigration.after === EDITED_WINDOW, `the edit after the migration has its own row, got ${JSON.stringify(migratedHistory[0])}`);
	pass("migration: its save carries rows, none with Undo, and the edit after it has its own");
	const migrationRecord = JSON.parse(fs.readFileSync(path.join(agentsRoot, migrated.agentId, "events", "memory-edit", `${migration.saveId}.json`), "utf-8"));
	// One of its own rows when it has one, else the note it gave an id to: either way the server refuses it as a migration's.
	const migrationRows = JSON.parse(fs.readFileSync(path.join(agentsRoot, migrated.agentId, migrationRecord.changesRelPath), "utf-8")).changes;
	const migratedNote = migrationRows.find((row: any) => row.what === "note" && row.id)?.id ?? windowId;
	const migratedCore = fs.readFileSync(migrated.l1bPath, "utf-8");
	const migrationUndo = await undo(migrated.agentId, { saveId: migration.saveId, note: migratedNote, requestId: "undo-migration-row" });
	assert(typeof migratedNote === "string" && migrationUndo.status === 400 && migrationUndo.body.code === "memory_undo_row" && fs.readFileSync(migrated.l1bPath, "utf-8") === migratedCore, `a migration's row is refused by the server too, and nothing is written, got ${migratedNote} ${migrationUndo.status} ${JSON.stringify(migrationUndo.body)}`);
	pass("migration: an Undo sent for one of its rows is refused, and nothing is written");

	const memorized = createRoom("Change Log Memorize Room", (agentId) => memoryFixture(agentId, { page: true }));
	const memorizeId = await memorize(memorized.agentId);
	const learn = await newest(memorized.agentId);
	assert(learn.kind === "learn" && learn.saveId === memorizeId, `the Memorize is the newest save, got ${JSON.stringify(learn)}`);
	const byChange = (change: string) => learn.changes.filter((row: any) => row.change === change);
	assert(byChange("added").some((row: any) => row.after === MEMORIZE_ADDED && row.note), `a Memorize's added note has its row, got ${JSON.stringify(learn.changes)}`);
	assert(byChange("changed").some((row: any) => row.note === "m-0002" && row.before === NOTES.window && row.after === MEMORIZE_WINDOW), `a Memorize's changed note has its words before and after, got ${JSON.stringify(learn.changes)}`);
	assert(byChange("archived").some((row: any) => row.note === "m-0201" && row.before === NOTES.chase), `the item a Memorize closed leaves for the archive, with its row, got ${JSON.stringify(learn.changes)}`);
	assert(byChange("folded").some((row: any) => row.before === "Addendum signed" && row.note === null), `the conversation a Memorize folded has its row, got ${JSON.stringify(learn.changes)}`);
	pass("Memorize: rows for the added, changed and closed notes and the folded conversation");

	const reviewed = createRoom("Change Log Review Room", (agentId) => memoryFixture(agentId));
	const reviewId = await review(reviewed.agentId);
	const tidy = await newest(reviewed.agentId);
	const tidyRow = only1(tidy.changes, "Review");
	assert(tidy.kind === "review" && tidy.saveId === reviewId && tidyRow.change === "archived" && tidyRow.note === "m-0003" && tidyRow.before === NOTES.summaries, `a Review's archived note has its row, got ${JSON.stringify(tidy)}`);
	pass("Review: a row for the note it archived");

	const remembered = createRoom("Change Log Remember Room", (agentId) => memoryFixture(agentId));
	await remember(remembered.agentId, "pi_change_log_remember");
	const checkpoint = await newest(remembered.agentId);
	const pageRow = only1(checkpoint.changes, "Remember");
	assert(checkpoint.kind === "checkpoint" && pageRow.change === "remembered" && pageRow.after === "The logo" && pageRow.note === null, `a Remember's row names the conversation it kept and offers no Undo, got ${JSON.stringify(checkpoint)}`);
	pass("Remember: a row for the conversation it kept, without Undo");
}

// --- Part 2: Undo on one row ------------------------------------------------------------------

async function undoOneRow(): Promise<void> {
	const room = createRoom("Change Log Undo Room", (agentId) => memoryFixture(agentId));
	const id = room.agentId;

	await ok("PUT", roomUrl(id, "entries/m-0002"), { text: EDITED_WINDOW });
	const edit = await newest(id);
	await ok("PUT", roomUrl(id, "entries/m-0001"), { pinned: true });

	const filesBefore = eventFiles(id).length;
	const undone = await undo(id, { saveId: edit.saveId, note: "m-0002", requestId: "undo-edit-1" });
	assert(undone.status === 200, `Undo on a hand edit's row is accepted, got ${undone.status} ${JSON.stringify(undone.body)}`);
	assert(edit.changes[0].note === "m-0002", `a hand edit's row offers Undo, got ${JSON.stringify(edit.changes)}`);
	assert(undone.body.undone.saveId === edit.saveId && undone.body.undone.note === "m-0002" && !undone.body.alreadyUndone, `the answer names the row it undid, got ${JSON.stringify(undone.body)}`);
	assert(await noteText(id, "m-0002") === NOTES.window, "the note has its words from before the edit again");
	const pinned = (await ok("GET", roomUrl(id, "entries"))).topics.flatMap((topic: any) => topic.entries).find((entry: any) => entry.id === "m-0001");
	assert(pinned.pinned === true, "the later pin of another note stays: Undo puts back that one note alone");
	assert(eventFiles(id).length === filesBefore + 1, "the undo is one new save");
	const afterUndo = (await history(id)).history;
	const undoEvent = afterUndo[0];
	const undoRow = only1(undoEvent.changes, "the undo's save");
	assert(undoEvent.kind === "undo" && undoEvent.undoneNote === "m-0002" && undoRow.change === "changed" && undoRow.before === EDITED_WINDOW && undoRow.after === NOTES.window && undoRow.note === "m-0002", `the undo is a change with its own row, got ${JSON.stringify(undoEvent)}`);
	const editAfter = afterUndo.find((event: any) => event.saveId === edit.saveId);
	assert(editAfter.changes[0].undone === true && editAfter.changes[0].note === null, `the edit's row now says undone and offers no Undo, got ${JSON.stringify(editAfter.changes)}`);
	pass("Undo on a hand edit's row puts that note back alone, as a new save with its own row");

	const coreBefore = fs.readFileSync(room.l1bPath, "utf-8");
	const again = await undo(id, { saveId: edit.saveId, note: "m-0002", requestId: "undo-edit-1" });
	assert(again.status === 200 && again.body.alreadyUndone === true && again.body.undoId === undone.body.undoId, `the same Undo sent again answers already undone, got ${again.status} ${JSON.stringify(again.body)}`);
	assert(eventFiles(id).length === filesBefore + 1 && fs.readFileSync(room.l1bPath, "utf-8") === coreBefore, "the Undo sent again writes nothing");
	const fromAnotherTab = await undo(id, { saveId: edit.saveId, note: "m-0002", requestId: "undo-edit-2" });
	assert(fromAnotherTab.status === 200 && fromAnotherTab.body.alreadyUndone === true && eventFiles(id).length === filesBefore + 1, `a row undone already, sent with another click's id, writes nothing either, got ${JSON.stringify(fromAnotherTab.body)}`);
	pass("an Undo sent again after a lost answer writes nothing twice");

	const redo = await undo(id, { saveId: undone.body.undoId, note: "m-0002", requestId: "undo-undo-1" });
	assert(redo.status === 200 && await noteText(id, "m-0002") === EDITED_WINDOW, `undoing the undo's row brings the edit back, got ${redo.status} ${JSON.stringify(redo.body)}`);
	const afterRedo = (await history(id)).history;
	const editAgain = only1(afterRedo.find((event: any) => event.saveId === edit.saveId).changes, "the edit, in force again");
	const undoAgain = only1(afterRedo.find((event: any) => event.saveId === undone.body.undoId).changes, "the undo, undone");
	assert(editAgain.undone === undefined && editAgain.note === "m-0002", `the edit is in force again: no Undone mark, and Undo offered again, got ${JSON.stringify(editAgain)}`);
	assert(undoAgain.undone === true && undoAgain.note === null, `the undo's own row says undone, got ${JSON.stringify(undoAgain)}`);
	// A third undo in the chain, on the second's own row: the edit is undone again, and the first undo holds again.
	const third = await undo(id, { saveId: redo.body.undoId, note: "m-0002", requestId: "undo-undo-2" });
	assert(third.status === 200 && await noteText(id, "m-0002") === NOTES.window, `undoing the second undo's row puts the words from before the edit back, got ${third.status} ${JSON.stringify(third.body)}`);
	const afterThird = (await history(id)).history;
	const rowOf = (saveId: string, label: string) => only1(afterThird.find((event: any) => event.saveId === saveId).changes, label);
	const [editThird, firstThird, secondThird] = [rowOf(edit.saveId, "the edit"), rowOf(undone.body.undoId, "the first undo"), rowOf(redo.body.undoId, "the second undo")];
	assert(editThird.undone === true && editThird.note === null, `the edit is undone again, with no Undo, got ${JSON.stringify(editThird)}`);
	assert(firstThird.undone === undefined && firstThird.note === "m-0002", `the first undo is in force again, with its Undo, got ${JSON.stringify(firstThird)}`);
	assert(secondThird.undone === true && secondThird.note === null, `the second undo says undone, got ${JSON.stringify(secondThird)}`);
	pass("an undo's own row can be undone, and the change it had undone is in force again, with its Undo; a third undo in the chain marks them as they stand");

	await ok("PUT", roomUrl(id, "entries/m-0003"), { text: "- Commercial summaries go out as two pages." });
	const firstEdit = await newest(id);
	await ok("PUT", roomUrl(id, "entries/m-0003"), { text: "- Commercial summaries go out as three pages." });
	const secondEdit = await newest(id);
	const coreHeld = fs.readFileSync(room.l1bPath, "utf-8");
	const archiveHeld = JSON.stringify(readArchive(id));
	const filesHeld = eventFiles(id).length;
	const refused = await undo(id, { saveId: firstEdit.saveId, note: "m-0003", requestId: "undo-old-edit" });
	const laterMoment = momentWord(new Date(secondEdit.ts));
	assert(refused.status === 409 && refused.body.code === "memory_undo_changed_since", `Undo on a note changed since is refused, got ${refused.status} ${JSON.stringify(refused.body)}`);
	assert(refused.body.error === `This note changed again on ${laterMoment}. Undo that change first.`, `the refusal names the later change by its moment, got ${JSON.stringify(refused.body.error)}`);
	assert(Date.parse(refused.body.details?.laterAt) === secondEdit.ts && refused.body.details?.laterDeletedForGood === undefined, `the refusal's details name the later change for the page, got ${JSON.stringify(refused.body.details)}`);
	assert(fs.readFileSync(room.l1bPath, "utf-8") === coreHeld && JSON.stringify(readArchive(id)) === archiveHeld && eventFiles(id).length === filesHeld, "a refused Undo writes nothing");
	const newer = await undo(id, { saveId: secondEdit.saveId, note: "m-0003", requestId: "undo-new-edit" });
	assert(newer.status === 200 && await noteText(id, "m-0003") === "- Commercial summaries go out as two pages.", `Undo on the later change is allowed, got ${newer.status} ${JSON.stringify(newer.body)}`);
	const older = await undo(id, { saveId: firstEdit.saveId, note: "m-0003", requestId: "undo-old-edit-2" });
	assert(older.status === 200 && await noteText(id, "m-0003") === NOTES.summaries, `then the earlier change can be undone too, got ${older.status} ${JSON.stringify(older.body)}`);
	pass("Undo on a note changed since is refused with the later change's day and writes nothing; undone in order, both go back");

	const added = await ok("POST", roomUrl(id, "entries"), { kind: "fact", topic: "Commercial terms", text: "- The account manager is reachable on Tuesdays." });
	const addSave = await newest(id);
	const addUndone = await undo(id, { saveId: addSave.saveId, note: added.entry.id, requestId: "undo-add" });
	assert(addUndone.status === 200 && await noteText(id, added.entry.id) === null, `Undo on an add takes the note out, got ${addUndone.status} ${JSON.stringify(addUndone.body)}`);
	const kept = readArchive(id).find((entry) => entry.id === added.entry.id);
	assert(kept?.why === "user" && kept.text.trim() === "- The account manager is reachable on Tuesdays.", `an added note's Undo keeps it in the archive, got ${JSON.stringify(kept)}`);
	pass("Undo on an added note sends it to the archive, so nothing is deleted");

	const pinRow = (await history(id)).history.find((event: any) => event.operation === "pin");
	const noRow = await undo(id, { saveId: pinRow.saveId, note: "m-0202", requestId: "undo-wrong-note" });
	assert(noRow.status === 404 && noRow.body.code === "memory_undo_unknown", `a note the save never changed is refused, got ${noRow.status} ${JSON.stringify(noRow.body)}`);
	pass("Undo on a note the save never changed is refused");

	// A Memorize undone after one of its notes changed again: the rest goes back, that one is named.
	const memorized = createRoom("Change Log Memorize Undo Room", (agentId) => memoryFixture(agentId, { page: true }));
	const memorizeId = await memorize(memorized.agentId);
	await ok("PUT", roomUrl(memorized.agentId, "entries/m-0002"), { text: EDITED_WINDOW });
	const laterEdit = await newest(memorized.agentId);
	const whole = await undo(memorized.agentId, { saveId: memorizeId, requestId: "undo-memorize" });
	assert(whole.status === 200, `the Memorize's Undo is accepted, got ${whole.status} ${JSON.stringify(whole.body)}`);
	const left = only1(whole.body.left, "the note changed since");
	assert(left.note === "m-0002" && left.words === MEMORIZE_WINDOW && left.now === EDITED_WINDOW && left.laterAt === new Date(laterEdit.ts).toISOString(), `the answer names the note changed since, its words now and when, got ${JSON.stringify(left)}`);
	assert(await noteText(memorized.agentId, "m-0002") === EDITED_WINDOW, "the note changed since stays as the later edit left it");
	const items = (await ok("GET", roomUrl(memorized.agentId, "entries"))).topics.flatMap((topic: any) => topic.entries);
	assert(items.find((entry: any) => entry.id === "m-0201")?.status === "open", "the item the Memorize closed is back, open");
	assert(!items.some((entry: any) => String(entry.text).trim() === MEMORIZE_ADDED), "the note the Memorize added is gone with it");
	assert(fs.readFileSync(memorized.l1bPath, "utf-8").includes("### RC-0001 | OPEN | 2026-09-11 | Addendum signed"), "the conversation it folded waits again");
	const coreAfterWhole = fs.readFileSync(memorized.l1bPath, "utf-8");
	const wholeAgain = await undo(memorized.agentId, { saveId: memorizeId, requestId: "undo-memorize" });
	assert(wholeAgain.status === 200 && wholeAgain.body.alreadyUndone === true && JSON.stringify(wholeAgain.body.left) === JSON.stringify(whole.body.left), `the same Undo sent again gives the first answer, the words that stay included, got ${JSON.stringify(wholeAgain.body)}`);
	assert(fs.readFileSync(memorized.l1bPath, "utf-8") === coreAfterWhole, "and writes nothing");
	pass("Undo of a Memorize puts back each note still as it left them and names the one changed since; sent again, the same answer");
}

/** A waiting conversation as a Remember writes it: its checkpoint id tells it apart from a later one under the same label. */
function rememberedPage(label: string, title: string, checkpointId: string): string {
	return [`### ${label} | OPEN | 2026-09-11 | ${title}`, `<!-- rc_metadata: checkpoint_id=${checkpointId}; session_id=s-1; conversation_id=c-1; density=normal; model=${MODEL}; approved_at=2026-09-11T10:00:00.000Z -->`, "", `**Session arc:** ${title}.`, "", "**Body:**", `- ${title} was settled.`, "", "**Parked:**", "None", ""].join("\n");
}

// Undo puts back what the save changed as it was: a moved note with every field it had, and each conversation a
// Memorize folded away under a label no other conversation holds.
async function undoPutsBackWhole(): Promise<void> {
	const { loadMemoryDocument } = await import("../src/memory-entries-store.js");
	const paired = createRoom("Change Log Pair Room", (agentId) => memoryFixture(agentId)
		.replace("<!-- e: id=m-0001 kind=fact saved=2026-09-01 -->", "<!-- e: id=m-0001 kind=fact saved=2026-09-01 learned=2026-09-01 disagrees=m-0002 -->")
		.replace("<!-- e: id=m-0002 kind=fact saved=2026-09-01 -->", "<!-- e: id=m-0002 kind=fact saved=2026-09-01 learned=2026-09-01 disagrees=m-0001 -->"));
	await ok("PUT", roomUrl(paired.agentId, "entries/m-0001"), { topic: "Working style" });
	const move = await newest(paired.agentId);
	const movedBack = await undo(paired.agentId, { saveId: move.saveId, note: "m-0001", requestId: "undo-move" });
	assert(movedBack.status === 200, `Undo on a Move is accepted, got ${movedBack.status} ${JSON.stringify(movedBack.body)}`);
	const topic = loadMemoryDocument(paired.agentId).doc.topics.find((candidate) => candidate.entries.some((entry) => entry.id === "m-0001"));
	const entry = topic?.entries.find((candidate) => candidate.id === "m-0001");
	assert(topic?.title === "Commercial terms" && entry?.disagrees === "m-0002" && entry.learned === "2026-09-01", `the moved note is back in its topic, still kept beside the note it disagrees with, got ${JSON.stringify({ topic: topic?.title, entry })}`);
	pass("Undo on a Move puts the note back with every field it had, a kept pair still kept");

	// A note deleted, brought back, changed and deleted again: Undo on the first delete is refused, the later words kept.
	const again = createRoom("Change Log Delete Again Room", (agentId) => memoryFixture(agentId));
	await ok("DELETE", roomUrl(again.agentId, "entries/m-0003"));
	const firstDelete = await newest(again.agentId);
	await ok("POST", roomUrl(again.agentId, "archive/m-0003/restore"));
	await ok("PUT", roomUrl(again.agentId, "entries/m-0003"), { text: "- Commercial summaries go out as two pages." });
	await ok("DELETE", roomUrl(again.agentId, "entries/m-0003"));
	const secondDelete = await newest(again.agentId);
	const againArchive = JSON.stringify(readArchive(again.agentId));
	const stale = await undo(again.agentId, { saveId: firstDelete.saveId, note: "m-0003", requestId: "undo-first-delete" });
	assert(stale.status === 409 && stale.body.code === "memory_undo_changed_since", `Undo on a delete whose note came back and went again is refused, got ${stale.status} ${JSON.stringify(stale.body)} archive ${againArchive}`);
	assert(stale.body.details?.laterAt === new Date(secondDelete.ts).toISOString(), `the refusal names the second delete, got ${JSON.stringify(stale.body.details)}`);
	assert(await noteText(again.agentId, "m-0003") === null && JSON.stringify(readArchive(again.agentId)) === againArchive, "and writes nothing: the later words stay in the archive");
	pass("Undo on a delete whose note came back, changed and went again is refused, the later words kept");

	// A Memorize keeps the note's older words in the archive; a hand edit after it; that older version deleted for good:
	// the hand edit's Undo still holds, since the deletion never touched what the edit changed.
	const versions = createRoom("Change Log Older Version Room", (agentId) => memoryFixture(agentId, { page: true }));
	await memorize(versions.agentId);
	await ok("PUT", roomUrl(versions.agentId, "entries/m-0002"), { text: EDITED_WINDOW });
	const editAfter = await newest(versions.agentId);
	const older = readArchive(versions.agentId).find((entry) => entry.id !== "m-0002" && entry.id.startsWith("m-0002") && entry.text.trim() === NOTES.window);
	assert(older, `the Memorize keeps the note's older words in the archive, got ${JSON.stringify(readArchive(versions.agentId).map((entry) => entry.id))}`);
	await ok("DELETE", roomUrl(versions.agentId, `archive/${encodeURIComponent(older.id)}`));
	const editBack = await undo(versions.agentId, { saveId: editAfter.saveId, note: "m-0002", requestId: "undo-edit-after-older-gone" });
	assert(editBack.status === 200 && await noteText(versions.agentId, "m-0002") === MEMORIZE_WINDOW, `Undo on the hand edit holds after an older version was deleted for good, got ${editBack.status} ${JSON.stringify(editBack.body)}`);
	pass("Undo on a hand edit holds after an older version of the note was deleted for good");

	// A note deleted, then an older version of it brought back: the delete's Undo is refused, naming the bringing back.
	const olderBack = createRoom("Change Log Older Back Room", (agentId) => memoryFixture(agentId, { page: true }));
	await memorize(olderBack.agentId);
	await ok("DELETE", roomUrl(olderBack.agentId, "entries/m-0002"));
	const deleted = await newest(olderBack.agentId);
	const olderVersion = readArchive(olderBack.agentId).find((entry) => entry.id !== "m-0002" && entry.id.startsWith("m-0002") && entry.text.trim() === NOTES.window);
	assert(olderVersion, `the Memorize keeps the note's older words in the archive, got ${JSON.stringify(readArchive(olderBack.agentId).map((entry) => entry.id))}`);
	await ok("POST", roomUrl(olderBack.agentId, `archive/${encodeURIComponent(olderVersion.id)}/restore`));
	const restoredOlder = await newest(olderBack.agentId);
	const deleteUndone = await undo(olderBack.agentId, { saveId: deleted.saveId, note: "m-0002", requestId: "undo-delete-older-back" });
	assert(deleteUndone.status === 409 && deleteUndone.body.code === "memory_undo_changed_since" && deleteUndone.body.details?.laterAt === new Date(restoredOlder.ts).toISOString(), `Undo on the delete is refused, naming the older version brought back, got ${deleteUndone.status} ${JSON.stringify(deleteUndone.body)}`);
	pass("Undo on a delete is refused once an older version of the note is back, naming that");

	// A hand edit, then a Move of the same note: the edit is no longer the newest change, so its Undo is refused,
	// naming the Move, and the note stays as the Move left it.
	const editMove = createRoom("Change Log Edit Move Room", (agentId) => memoryFixture(agentId));
	await ok("PUT", roomUrl(editMove.agentId, "entries/m-0001"), { text: "- The pricing follows the new schedule." });
	const editFirst = await newest(editMove.agentId);
	await ok("PUT", roomUrl(editMove.agentId, "entries/m-0001"), { topic: "Working style" });
	const moveAfter = await newest(editMove.agentId);
	const editUndone = await undo(editMove.agentId, { saveId: editFirst.saveId, note: "m-0001", requestId: "undo-edit-before-move" });
	const editTopic = loadMemoryDocument(editMove.agentId).doc.topics.find((candidate) => candidate.entries.some((note) => note.id === "m-0001"));
	assert(editUndone.status === 409 && editUndone.body.code === "memory_undo_changed_since" && editUndone.body.details?.laterAt === new Date(moveAfter.ts).toISOString(), `the edit's Undo is refused, naming the Move, got ${editUndone.status} ${JSON.stringify(editUndone.body)}`);
	assert(editTopic?.title === "Working style" && await noteText(editMove.agentId, "m-0001") === "- The pricing follows the new schedule.", `and the note stays as the Move left it, got ${editTopic?.title}`);
	pass("Undo on a hand edit is refused after a later Move, naming the Move");

	// A rewritten note's Undo, then that Undo undone: the rewrite is in force again, so its Undo goes through again.
	const rewritten = createRoom("Change Log Rewrite Again Room", (agentId) => memoryFixture(agentId, { page: true }));
	const rewriteId = await memorize(rewritten.agentId);
	const firstBack = await undo(rewritten.agentId, { saveId: rewriteId, note: "m-0002", requestId: "undo-rewrite-1" });
	assert(firstBack.status === 200 && await noteText(rewritten.agentId, "m-0002") === NOTES.window, `the rewrite's Undo puts the older words back, got ${firstBack.status} ${JSON.stringify(firstBack.body)}`);
	const backAgain = await undo(rewritten.agentId, { saveId: firstBack.body.undoId, note: "m-0002", requestId: "undo-the-undo" });
	assert(backAgain.status === 200 && await noteText(rewritten.agentId, "m-0002") === MEMORIZE_WINDOW, `undoing that Undo brings the rewrite back, got ${backAgain.status} ${JSON.stringify(backAgain.body)}`);
	const secondBack = await undo(rewritten.agentId, { saveId: rewriteId, note: "m-0002", requestId: "undo-rewrite-2" });
	assert(secondBack.status === 200 && await noteText(rewritten.agentId, "m-0002") === NOTES.window, `the rewrite's Undo goes through again, got ${secondBack.status} ${JSON.stringify(secondBack.body)}`);
	pass("a rewrite's Undo, undone, leaves the rewrite's own Undo working again");

	// Two hand edits, the second changing only words in brackets: it is a change of its own, so the first edit's Undo
	// is refused, naming it, and the later words stay.
	const brackets = createRoom("Change Log Brackets Room", (agentId) => memoryFixture(agentId));
	await ok("PUT", roomUrl(brackets.agentId, "entries/m-0003"), { text: "- Licence £900 (saved £200)." });
	const priceEdit = await newest(brackets.agentId);
	await ok("PUT", roomUrl(brackets.agentId, "entries/m-0003"), { text: "- Licence £900 (saved £300)." });
	const savingEdit = await newest(brackets.agentId);
	assert(savingEdit.saveId !== priceEdit.saveId && savingEdit.changes?.length === 1, `the edit inside the brackets leaves a row, got ${JSON.stringify(savingEdit.changes)}`);
	const priceBack = await undo(brackets.agentId, { saveId: priceEdit.saveId, note: "m-0003", requestId: "undo-price-edit" });
	assert(priceBack.status === 409 && priceBack.body.details?.laterAt === new Date(savingEdit.ts).toISOString() && await noteText(brackets.agentId, "m-0003") === "- Licence £900 (saved £300).", `the first edit's Undo is refused, naming the second, got ${priceBack.status} ${JSON.stringify(priceBack.body)}`);
	pass("an edit inside brackets is a change of its own: the earlier edit's Undo is refused, naming it");

	// A later edit that changes only the spaces inside the words is a change of its own too.
	const spaces = createRoom("Change Log Spaces Room", (agentId) => memoryFixture(agentId));
	await ok("PUT", roomUrl(spaces.agentId, "entries/m-0003"), { text: '- EU customer code "A  B".' });
	const codeEdit = await newest(spaces.agentId);
	await ok("PUT", roomUrl(spaces.agentId, "entries/m-0003"), { text: '- EU customer code "A B".' });
	const spaceEdit = await newest(spaces.agentId);
	assert(only1(spaceEdit.changes, "an edit of the spaces").change === "changed", `History calls an edit of only the spaces a change, got ${JSON.stringify(spaceEdit.changes)}`);
	const codeBack = await undo(spaces.agentId, { saveId: codeEdit.saveId, note: "m-0003", requestId: "undo-code-edit" });
	assert(spaceEdit.saveId !== codeEdit.saveId && codeBack.status === 409 && codeBack.body.details?.laterAt === new Date(spaceEdit.ts).toISOString() && await noteText(spaces.agentId, "m-0003") === '- EU customer code "A B".', `the first edit's Undo is refused, naming the edit of the spaces, got ${codeBack.status} ${JSON.stringify(codeBack.body)}`);
	pass("an edit of only the spaces is a change of its own: the earlier edit's Undo is refused, naming it");

	// A room's first Memorize while its notes had no ids yet, undone whole: the file goes back as it was, and the
	// Undo's rows name only what the Memorize changed, not every note it gave an id to.
	const preIds = createRoom("Change Log Before Ids Room", (agentId) => [v1Fixture(agentId), FOLDED_PAGE].join("\n"));
	const firstMemorize = await memorize(preIds.agentId, [{ op: "add", topic: "Commercial terms", kind: "fact", text: MEMORIZE_ADDED }]);
	const wholeBack = await undo(preIds.agentId, { saveId: firstMemorize, requestId: "undo-first-memorize" });
	const wholeRows = (await newest(preIds.agentId)).changes as Array<{ change: string; before?: string; after?: string }>;
	const untouched = wholeRows.filter((row) => [row.before, row.after].some((words) => words === NOTES.window || words === NOTES.chase));
	assert(wholeBack.status === 200 && untouched.length === 0, `undoing a first Memorize names no note it left alone, got ${wholeBack.status} ${JSON.stringify(wholeRows)}`);
	pass("a first Memorize from before notes had ids, undone whole, names only what it changed");

	// A room whose notes have no ids yet: its first Memorize, and its first Review, give them ids in the same save that
	// rewrites one. The rewrite is one changed row, and its Undo brings back the earlier words.
	const SHORTER_WINDOW = "- The delivery window is six weeks.";
	for (const [writer, save, after] of [
		["Memorize", (agentId: string) => memorize(agentId, [{ op: "supersede", id: "m-0002", text: MEMORIZE_WINDOW }]), MEMORIZE_WINDOW],
		["Review", (agentId: string) => review(agentId, [{ op: "update", id: "m-0002", text: SHORTER_WINDOW }]), SHORTER_WINDOW],
	] as const) {
		const room = createRoom(`Change Log First ${writer} Room`, (agentId) => [v1Fixture(agentId), FOLDED_PAGE].join("\n"));
		const saveId = await save(room.agentId);
		const rows = (await newest(room.agentId)).changes as Array<{ change: string; note: string | null; before?: string; after?: string }>;
		const rewrite = rows.filter((row) => row.before === NOTES.window || row.after === after);
		assert(rewrite.length === 1 && rewrite[0].change === "changed" && rewrite[0].note === "m-0002" && rewrite[0].before === NOTES.window && rewrite[0].after === after, `${writer}: the rewritten note is one changed row, got ${JSON.stringify(rows)}`);
		const back = await undo(room.agentId, { saveId, note: "m-0002", requestId: `undo-first-${writer}` });
		assert(back.status === 200 && await noteText(room.agentId, "m-0002") === NOTES.window, `${writer}: its Undo brings back the earlier words, got ${back.status} ${JSON.stringify(back.body)}`);
	}
	pass("a first Memorize and a first Review from before notes had ids: a rewrite is one changed row, and its Undo brings back the earlier words");

	// The same first save undone whole: the file goes back as it was, the Undo's row is the rewrite going back under
	// the note's id, and undoing that Undo brings the rewrite back.
	for (const [writer, save, after] of [
		["Memorize", (agentId: string) => memorize(agentId, [{ op: "supersede", id: "m-0002", text: MEMORIZE_WINDOW }]), MEMORIZE_WINDOW],
		["Review", (agentId: string) => review(agentId, [{ op: "update", id: "m-0002", text: SHORTER_WINDOW }]), SHORTER_WINDOW],
	] as const) {
		const room = createRoom(`Change Log Whole First ${writer} Room`, (agentId) => [v1Fixture(agentId), FOLDED_PAGE].join("\n"));
		const saveId = await save(room.agentId);
		const whole = await undo(room.agentId, { saveId, requestId: `undo-whole-first-${writer}` });
		assert(whole.status === 200 && fs.readFileSync(room.l1bPath, "utf-8").includes(NOTES.window), `${writer}: the whole Undo puts the earlier words back, got ${whole.status} ${JSON.stringify(whole.body)}`);
		const undoSave = await newest(room.agentId);
		const rewriteBack = (undoSave.changes as Array<{ change: string; note: string | null; before?: string; after?: string }>).filter((row) => row.before === after || row.after === NOTES.window);
		assert(rewriteBack.length === 1 && rewriteBack[0].change === "changed" && rewriteBack[0].note === "m-0002", `${writer}: the whole Undo's row is the rewrite going back under its id, got ${JSON.stringify(undoSave.changes)}`);
		const again = await undo(room.agentId, { saveId: undoSave.saveId, note: "m-0002", requestId: `undo-the-whole-undo-${writer}` });
		assert(again.status === 200 && await noteText(room.agentId, "m-0002") === after, `${writer}: undoing that Undo brings the rewrite back, got ${again.status} ${JSON.stringify(again.body)}`);
	}
	pass("a first Memorize and a first Review undone whole: the rewrite goes back as one change, and undoing that Undo brings it back");

	// A Memorize that keeps an older value as history without changing a note, then a later edit to another note:
	// the whole Undo takes that history row back too.
	const NEWER_WINDOW = "- The delivery window is 6 weeks from the day the order is signed.";
	const OLDER_WINDOW = "- The delivery window is 4 weeks from the day the order is signed.";
	const valueRoom = createRoom("Change Log Older Value Room", (agentId) => memoryFixture(agentId, { page: true }).replace("id=m-0002 kind=fact saved=2026-09-01", "id=m-0002 kind=fact saved=2026-09-01 learned=2026-09-20").replace(NOTES.window, NEWER_WINDOW));
	const valueSave = await memorize(valueRoom.agentId, [{ op: "supersede", id: "m-0002", text: OLDER_WINDOW }]);
	const valueRows = (await newest(valueRoom.agentId)).changes as Array<{ change: string; after?: string }>;
	const keptRow = valueRows.filter((row) => row.change === "kept");
	assert(keptRow.length === 1 && keptRow[0].after === OLDER_WINDOW && await noteText(valueRoom.agentId, "m-0002") === NEWER_WINDOW && readArchive(valueRoom.agentId).some((row) => row.text.trim() === OLDER_WINDOW), `the Memorize keeps the older value as history and leaves the note, got ${JSON.stringify(valueRows)}`);
	await ok("PUT", roomUrl(valueRoom.agentId, "entries/m-0003"), { text: "- Summaries come as one short paragraph." });
	const valueBack = await undo(valueRoom.agentId, { saveId: valueSave, requestId: "undo-older-value" });
	assert(valueBack.status === 200 && !readArchive(valueRoom.agentId).some((row) => row.text.trim() === OLDER_WINDOW), `the whole Undo takes the history row back, got ${valueBack.status} ${JSON.stringify(valueBack.body)} ${JSON.stringify(readArchive(valueRoom.agentId).map((row) => row.text))}`);
	pass("a Memorize's history-only row goes back with its whole Undo after a later edit");

	// A first Remember there keeps its conversation and leaves the notes as they are, so it writes no row for them.
	const rememberFirst = createRoom("Change Log First Remember Room", v1Fixture);
	await remember(rememberFirst.agentId, "pi_change_log_first_remember");
	const firstPage = await newest(rememberFirst.agentId);
	assert(firstPage.kind === "checkpoint" && only1(firstPage.changes, "a first Remember").change === "remembered", `a first Remember from before notes had ids writes its page's row alone, got ${JSON.stringify(firstPage.changes)}`);
	pass("a first Remember from before notes had ids writes only its conversation's row");

	// A pair kept after the Move: the Move's Undo puts the note back where it was and keeps the later pair.
	const keptLater = createRoom("Change Log Kept Later Room", (agentId) => memoryFixture(agentId));
	await ok("PUT", roomUrl(keptLater.agentId, "entries/m-0001"), { topic: "Working style" });
	const laterMove = await newest(keptLater.agentId);
	{
		const { writeMemoryDocument } = await import("../src/memory-entries-store.js");
		const doc = loadMemoryDocument(keptLater.agentId).doc;
		for (const candidate of doc.topics) for (const note of candidate.entries) {
			if (note.id === "m-0001") Object.assign(note, { learned: "2026-09-12", disagrees: "m-0002" });
			if (note.id === "m-0002") Object.assign(note, { learned: "2026-09-12", disagrees: "m-0001" });
		}
		writeMemoryDocument(keptLater.agentId, doc, { why: "absorb", snapshotLabel: "absorb", now: SAVED_AT });
	}
	const laterBack = await undo(keptLater.agentId, { saveId: laterMove.saveId, note: "m-0001", requestId: "undo-move-kept-later" });
	const laterTopic = loadMemoryDocument(keptLater.agentId).doc.topics.find((candidate) => candidate.entries.some((note) => note.id === "m-0001"));
	const laterEntry = laterTopic?.entries.find((note) => note.id === "m-0001");
	assert(laterBack.status === 200 && laterTopic?.title === "Commercial terms" && laterEntry?.disagrees === "m-0002", `the Move's Undo keeps a pair kept after it, got ${laterBack.status} ${JSON.stringify({ topic: laterTopic?.title, entry: laterEntry })}`);
	pass("Undo on a Move keeps a pair kept after the Move");

	const folded = createRoom("Change Log Pages Room", (agentId) => `${memoryFixture(agentId)}\n${rememberedPage("RC-0002", "Pricing call", "cp_20260910_0001_aaaa")}\n${rememberedPage("RC-0001", "Addendum signed", "cp_20260911_0001_bbbb")}`);
	const memorizeId = await memorize(folded.agentId, []);
	// A later conversation takes the freed RC-0001, as a Remember after the Memorize would.
	fs.writeFileSync(folded.l1bPath, `${fs.readFileSync(folded.l1bPath, "utf-8").trimEnd()}\n\n${rememberedPage("RC-0001", "Logo picked", "cp_20260913_0001_cccc")}`, { mode: 0o600 });
	const back = await undo(folded.agentId, { saveId: memorizeId, requestId: "undo-folded-pages" });
	assert(back.status === 200, `the Memorize's Undo is accepted, got ${back.status} ${JSON.stringify(back.body)}`);
	const heads = [...fs.readFileSync(folded.l1bPath, "utf-8").matchAll(/^### (RC-\d+) \| OPEN \| [\d-]+ \| (.+)$/gm)].map((match) => ({ label: match[1], title: match[2] }));
	assert(heads.length === 3 && new Set(heads.map((head) => head.label)).size === 3, `three conversations wait, each under its own label, got ${JSON.stringify(heads)}`);
	assert(["Pricing call", "Addendum signed", "Logo picked"].every((title) => heads.some((head) => head.title === title)), `the two folded conversations wait again beside the later one, got ${JSON.stringify(heads)}`);
	pass("Undo of a Memorize brings each folded conversation back under a label no other conversation holds");
}

// --- Part 3: History pages ---------------------------------------------------------------------

/** A conversation's own files: its session and its record, which keep what was said until that conversation goes. */
const isConversationFile = (file: string) => /[\\/]runtime[\\/]pi-sessions[\\/][^\\/]+\.jsonl$/.test(file) || /[\\/]runtime[\\/]threads[\\/][^\\/]+\.json$/.test(file);

/** The room's files holding these words, the conversations' own left out, as paths under the room. */
function roomFilesHolding(agentId: string, words: string): string[] {
	const root = path.join(agentsRoot, agentId);
	return (fs.readdirSync(root, { recursive: true, encoding: "utf-8" }) as string[])
		.map((file) => path.join(root, file))
		.filter((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() && !isConversationFile(file) && fs.readFileSync(file, "utf-8").includes(words))
		.map((file) => path.relative(root, file).split(path.sep).join("/"));
}

/** What memory_recall gives the room for these words. */
async function recalled(agentId: string, query: string): Promise<string> {
	const tool = createPersistentRoomMemoryRecallTool({ roomId: agentId, runtimeCwd: home });
	return String(((await (tool.execute as any)("call_recall", { query })).content[0]).text);
}

/**
 * An older value a Memorize kept as history, deleted for good from the archive as the Memory tab's Archived notes
 * deletes it: its row leaves the archive file, memory_recall no longer finds it, no file of the room but the
 * conversations' own holds its words, and the Memorize's row in History no longer shows them.
 */
async function olderValueDeletedForGood(): Promise<void> {
	const NEWER_CODE = "- The yard rack code is 7781.";
	const OLDER_CODE = "- The yard rack code is 5512.";
	const room = createRoom("Change Log Older Value Deleted Room", (agentId) => memoryFixture(agentId, { page: true }).replace("id=m-0002 kind=fact saved=2026-09-01", "id=m-0002 kind=fact saved=2026-09-01 learned=2026-09-20").replace(NOTES.window, NEWER_CODE));
	const saveId = await memorize(room.agentId, [{ op: "supersede", id: "m-0002", text: OLDER_CODE }]);
	const older = readArchive(room.agentId).find((row) => row.text.trim() === OLDER_CODE);
	assert(older?.why === "history" && await noteText(room.agentId, "m-0002") === NEWER_CODE, `the Memorize keeps the older value as history, got ${JSON.stringify(readArchive(room.agentId))}`);
	const before = await recalled(room.agentId, "5512");
	assert(before.includes("rack code is 5512") && before.includes(MEMORY_RECALL_REASON_WORDS.history), `before the delete, recall finds the older value marked as one, got ${before.slice(0, 400)}`);
	const keptWords = async () => {
		const save = ((await history(room.agentId)).history as Array<{ saveId: string; changes: any[] }>).find((event) => event.saveId === saveId);
		return (save?.changes ?? []).filter((row) => row.change === "kept" || row.forgotten).map((row) => memoryChangeWords(row));
	};
	const shownBefore = await keptWords();
	assert(shownBefore.some((line) => line.includes("5512")), `History shows the kept older value before the delete, got ${JSON.stringify(shownBefore)}`);
	await ok("POST", roomUrl(room.agentId, "archive/delete"), { ids: [older!.id], inUse: [] });
	assert(!readArchive(room.agentId).some((row) => row.id === older!.id || row.text.includes("5512")), "the older value's row leaves the archive file");
	const after = await recalled(room.agentId, "5512");
	assert(!after.includes("rack code is 5512"), `recall no longer finds the older value, got ${after.slice(0, 400)}`);
	const left = roomFilesHolding(room.agentId, "5512");
	assert(left.length === 0, `no file of the room but the conversations' own holds the older value: ${left.join(", ")}`);
	assert(await noteText(room.agentId, "m-0002") === NEWER_CODE, "the note stays as it is");
	const shownAfter = await keptWords();
	assert(shownAfter.length > 0 && shownAfter.every((line) => !line.includes("5512")), `History's row of the Memorize no longer shows the older value, got ${JSON.stringify(shownAfter)}`);
	pass(`an older value a Memorize kept, deleted for good: its archive row, its recall and every file's copy go, and the Memorize's History row reads ${JSON.stringify(shownAfter)}`);
}

async function historyPages(): Promise<void> {
	const room = createRoom("Change Log Paging Room", (agentId) => memoryFixture(agentId));
	const id = room.agentId;
	const SAVES = 45;
	for (let n = 0; n < SAVES; n += 1) await ok("PUT", roomUrl(id, "entries/m-0001"), { pinned: n % 2 === 0 });
	const first = await history(id);
	assert(first.history.length === 40 && typeof first.next === "string", `the first page holds 40 saves and says where the next starts, got ${first.history.length} ${first.next}`);
	const second = await history(id, first.next);
	assert(second.history.length === SAVES - 40 && second.next === undefined, `the second page holds the rest and ends there, got ${second.history.length} ${second.next}`);
	const all = [...first.history, ...second.history];
	assert(new Set(all.map((event: any) => event.saveId)).size === SAVES, "no save is on both pages");
	assert(all.every((event: any, at: number) => at === 0 || all[at - 1].ts >= event.ts), "newest first, across the pages");
	assert(all[SAVES - 1].changes[0].change === "pinned" && all[0].changes[0].change === "pinned", "the oldest save and the newest each carry their row");
	pass("History pages back through every save, newest first");

}

// --- Part 4: a kill at each write ----------------------------------------------------------------

async function killsAtEachWrite(): Promise<string[]> {
	const { flushOrderProblems, lanes, pool, preload, tempRoot: harnessRoot, webServerDir } = await import("./kill-at-write-harness.js");
	cleanups.push(() => fs.rmSync(harnessRoot, { recursive: true, force: true, maxRetries: 5 }));
	const packed = await (await import("./smoke-packed-child.js")).packChild(THIS_FILE);
	type TraceStep = import("./kill-at-write-harness.js").TraceStep;
	const problems: string[] = [];

	const freshHome = (name: string) => {
		const folder = fs.mkdtempSync(path.join(tempRoot, `kill-${name.replace(/\W+/g, "-")}-`));
		const killHome = path.join(folder, "home");
		fs.mkdirSync(killHome, { recursive: true });
		return killHome;
	};
	const child = (mode: "--save" | "--state", save: KillSave, killHome: string, env: Record<string, string>) => new Promise<{ status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }>((resolve) => execFile(process.execPath, [...(mode === "--save" ? ["--import", preload] : []), packed, mode, save.name], {
		cwd: webServerDir,
		env: { ...process.env, KILL_ROOT: killHome, KILL_ARM: path.join(path.dirname(killHome), "armed"), KILL_ARM_AT: path.join(path.dirname(killHome), "armed"), ...env },
		maxBuffer: 64 * 1024 * 1024,
		timeout: 120_000,
	}, (error, stdout, stderr) => resolve({ status: error ? (typeof error.code === "number" ? error.code : null) : 0, signal: error?.signal ?? null, stdout, stderr })));
	const stateOf = async (save: KillSave, killHome: string): Promise<RoomState> => {
		const ran = await child("--state", save, killHome, {});
		assert(ran.status === 0, `${save.name}: the room does not read after the kill: ${ran.stderr}`);
		return JSON.parse(ran.stdout);
	};
	/** Where a state parts from the one it is closest to, for the problem line. */
	const differs = (a: RoomState, b: RoomState): string => {
		for (const field of ["core", "archive"] as const) {
			if (a[field] === b[field]) continue;
			const left = a[field].split("\n");
			const right = b[field].split("\n");
			const at = left.findIndex((line, n) => line !== right[n]);
			return `${field} line ${at + 1}: ${JSON.stringify(left[at])} against ${JSON.stringify(right[at])}`;
		}
		return `rows ${JSON.stringify(a.rows).slice(0, 300)} against ${JSON.stringify(b.rows).slice(0, 300)}`;
	};
	const same = (a: RoomState, b: RoomState) => a.core === b.core && a.archive === b.archive && JSON.stringify(a.rows) === JSON.stringify(b.rows);

	for (const save of KILL_SAVES) {
		if (process.env.KILL_ONLY && process.env.KILL_ONLY !== save.name) continue;
		const traceHome = freshHome(save.name);
		const trace = path.join(path.dirname(traceHome), "trace.jsonl");
		const traced = await child("--save", save, traceHome, { KILL_STEP: "0", KILL_TRACE: trace });
		if (traced.status !== 0) { problems.push(`${save.name}: the save failed before any kill: ${traced.stderr}`); continue; }
		const oldState: RoomState = JSON.parse(fs.readFileSync(path.join(path.dirname(traceHome), "old.json"), "utf-8"));
		const newState = await stateOf(save, traceHome);
		if (same(oldState, newState)) { problems.push(`${save.name}: the save changed nothing, so no kill below proves anything`); continue; }
		if (newState.rows.length !== oldState.rows.length + 1) problems.push(`${save.name}: the save left ${newState.rows.length - oldState.rows.length} new records with rows, not 1`);
		if (newState.rowless.length !== oldState.rowless.length) problems.push(`${save.name}: the save wrote a record without rows`);
		if (save.changesArchive && newState.archive === oldState.archive) problems.push(`${save.name}: the save left the archive as it was, so no kill below proves the archive lands with the rows`);
		const steps: TraceStep[] = fs.readFileSync(trace, "utf-8").trim().split("\n").map((line) => JSON.parse(line));
		problems.push(...flushOrderProblems(save.name, steps));
		// A kill after a step leaves the disk the kill before the next step leaves, so only the last step is killed after too.
		const writes = steps.filter((step) => step.op !== "fsyncSync");
		const jobs = [...writes.map((step) => ({ step, how: "before" })), { step: writes.at(-1)!, how: "after" }];
		let killed = 0;
		let landed = 0;
		await pool(jobs, lanes, async ({ step, how }) => {
			const killHome = freshHome(save.name);
			const ran = await child("--save", save, killHome, { KILL_STEP: String(step.step), KILL_HOW: how });
			const place = `${save.name} k=${step.step} ${how} [${step.op} ${path.basename(step.target)}]`;
			if (ran.signal === "SIGKILL") killed += 1;
			else problems.push(`${place}: the kill never came (${ran.status} ${String(ran.stderr).split("\n").find((line) => /Error/.test(line)) ?? ""})`);
			const state = await stateOf(save, killHome);
			if (same(state, newState)) landed += 1;
			else if (!same(state, oldState)) problems.push(`${place}: left neither the room before the save nor the room after it, with its rows: ${differs(state, newState)}`);
			if (state.rowless.length !== oldState.rowless.length) problems.push(`${place}: left a record without rows`);
			fs.rmSync(path.dirname(killHome), { recursive: true, force: true });
		});
		console.log(`  ${save.name}: ${steps.length} traced steps, ${jobs.length} kills (${killed} came), ${landed} left the save with its rows, the rest neither`);
		if (landed === 0 || landed === jobs.length) problems.push(`${save.name}: every kill left the same room, so the kills prove nothing`);
	}
	return problems;
}

/**
 * A learn (memory-learn.ts) saves once, with a row per note it changed, under the kind "chat-learn": History names
 * each change with its words, and its record names its rows (recordsHoldNoWords reads it too). A learn calls the real
 * provider path, so this part runs on the local stand-in model of smoke-learn-model.ts.
 */
async function learnRows(): Promise<void> {
	const { learnRooms, startLearnModel, writeLearnModelSettings, chatLinesOf } = await import("./smoke-learn-model.js");
	const stand = await startLearnModel();
	cleanups.push(() => stand.close());
	writeLearnModelSettings({ agentDir: process.env.EXXPERTS_CODING_AGENT_DIR!, appDir: path.join(home, ".exxperts", "app"), url: stand.url, models: [{ id: MODEL.model, contextWindow: 128_000 }] });
	const cwd = path.join(tempRoot, "learn-cwd");
	fs.mkdirSync(cwd, { recursive: true });
	const kit = await learnRooms({ root: agentsRoot, cwd, chat: MODEL, model: stand });
	const room = kit.makeRoom("change log");
	fs.writeFileSync(path.join(agentsRoot, room.agentId, "L1b", "current.md"), memoryFixture(room.agentId), { mode: 0o600 });
	kit.said(room, "The pricing now follows the signed addendum. The account manager is reachable on Tuesdays.");
	stand.replyFor = (call) => {
		const ref = chatLinesOf(call.prompt)[0]?.ref ?? "M1";
		return `\`\`\`json\n${JSON.stringify({ ops: [
			{ op: "change", id: "m-0001", text: "- The pricing arrangement follows the signed addendum.", sources: [ref] },
			{ op: "add", topic: "Commercial terms", text: "The account manager is reachable on Tuesdays.", sources: [ref] },
			{ op: "remove", id: "m-0201" },
			{ op: "done", id: "m-0202", sources: [ref] },
		] })}\n\`\`\``;
	};
	const calls = await kit.learnNow(room);
	assert(calls.length === 1 && kit.learnSaves(room) === 1, `one learn, one save, got ${calls.length} calls and ${kit.learnSaves(room)} saves`);
	const event = await newest(room.agentId);
	assert(event.kind === "chat-learn", `History names the learn's save as kind "chat-learn", got ${JSON.stringify(event).slice(0, 300)}`);
	const changed = (event.changes ?? []).find((row: any) => row.note === "m-0001");
	const added = (event.changes ?? []).find((row: any) => row.change === "added");
	const dropped = (event.changes ?? []).find((row: any) => row.note === "m-0201");
	const ticked = (event.changes ?? []).find((row: any) => row.note === "m-0202");
	assert(event.changes?.length === 4, `a row per note the learn changed, got ${JSON.stringify(event.changes)}`);
	// A learn's remove takes an open item off the list into the archive: the row says removed. Its done ticks one: finished, never removed.
	assert(dropped?.change === "removed" && dropped.before === NOTES.chase, `an open item a learn took off the list reads removed, got ${JSON.stringify(dropped)}`);
	// And where the item still shows, under Archived notes and in the archive's own line: removed, never done or finished.
	const { archivedNoteTitle, archiveRowMeta, fmtMemoryDay, noteRowMetaParts } = await import("../../web-ui/src/memory-surface-copy.js");
	assert(ticked?.change === "finished", `an open item a learn ticked reads finished, never removed, got ${JSON.stringify(ticked)}`);
	const topics = (await ok("GET", roomUrl(room.agentId, "entries"))).topics.flatMap((topic: any) => topic.entries);
	const card = (await ok("GET", roomUrl(room.agentId, "archive"))).entries.find((entry: any) => entry.id === "m-0201");
	const done = topics.find((entry: any) => entry.id === "m-0202");
	assert(!topics.some((entry: any) => entry.id === "m-0201") && card?.why === "stale" && card.kind === "item", `the item a learn took off the list is in the archive, got ${JSON.stringify(card)}`);
	assert(archivedNoteTitle(card) === `Removed ${fmtMemoryDay(card.archived)}` && archiveRowMeta("2026-12-09", card.why, card) === `archived ${fmtMemoryDay("2026-12-09")} · removed`, `its words say removed, got ${archivedNoteTitle(card)} and ${archiveRowMeta("2026-12-09", card.why, card)}`);
	assert(done?.status === "done" && archivedNoteTitle(done).startsWith("Done") && noteRowMetaParts(done).some((part: any) => part.words === "done") && !noteRowMetaParts(done).some((part: any) => /removed/i.test(part.words)), `the item a learn ticked reads done, never removed, got ${JSON.stringify(done)}`);
	assert(changed?.change === "changed" && changed.before === NOTES.pricing && changed.after === "- The pricing arrangement follows the signed addendum.", `a change's row has the words before and after, got ${JSON.stringify(changed)}`);
	assert(added && added.after?.includes("reachable on Tuesdays") && added.before === undefined, `an add's row has its words, got ${JSON.stringify(added)}`);
	pass("a learn: one save, kind chat-learn, with a row per note and its words before and after, an item it took off the list removed and archived, and one it ticked done");
}

const cleanups: Array<() => void> = [];
let exitCode = 0;
try {
	if (part("rows")) await rowsPerWriter();
	if (part("rows")) await learnRows();
	if (part("undo")) await undoOneRow();
	if (part("undo")) await undoPutsBackWhole();
	if (part("undo")) await olderValueDeletedForGood();
	if (part("history")) await historyPages();
	if (part("rows") || part("undo")) recordsHoldNoWords();
	if (part("kills") && os.platform() !== "win32") {
		const problems = await killsAtEachWrite();
		for (const problem of problems) console.log(`  PROBLEM ${problem}`);
		if (problems.length) throw new Error(`kill at each write: ${problems.length} problems`);
		pass("a kill at each write leaves the save and its rows both or neither");
	} else if (part("kills")) {
		console.log("SKIPPED: the kill part, not on Windows: it kills a child process at each write");
	}
	console.log(`memory-changes-smoke: ${passed} passed`);
} catch (error) {
	console.error(error);
	exitCode = 1;
} finally {
	await app.close();
	for (const cleanup of cleanups) cleanup();
	fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(exitCode);
