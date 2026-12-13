// Review's RUN, driven end to end on real rooms in a temp HOME (memory v2).
//
// The run is the promise that a review costs a group of topics at a time and
// keeps every note's id, date and pin while it tidies: the server asks for one
// group per call, a group whose call comes back refused twice or not at all
// costs that group and nothing else, three groups are in flight while the step
// that changes the working document is serialized, the budget is the server's
// own arithmetic rather than something a model is asked to respect, and nothing
// at all is written until the user approves. Those are exactly the things that
// cannot be read off the code, so this smoke drives the whole loop with a
// scripted worker that answers the prompt the way a model would — one
// narrative, one fenced list of operations — and then reads the file that was
// written: what each note kept, what went to the archive and with which reason,
// what Chronos now says, and what the run's own record in the room's events
// claims happened. It then takes the save back and proves the memory is the
// file it was before, byte for byte, with exactly this save's archive rows gone.
//
// Offline: no server, no provider, no network, no port.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { ReviewRun, ReviewRunGenerate } from "../src/review-run.js";
import type { AbsorbGenerateResult } from "../src/persistent-agents.js";
import { waitEvery } from "./smoke-wait.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "review-run-smoke-home-"));
const root = path.join(tempHome, ".exxperts", "app", "personalized-agents");
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
const smokeAppDir = path.join(tempHome, ".exxperts", "app");
fs.mkdirSync(smokeAppDir, { recursive: true });
fs.writeFileSync(
	path.join(smokeAppDir, "openai-compatible-ai-profile.json"),
	JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" }, null, 2),
);
fs.writeFileSync(path.join(smokeAppDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2));
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(tempHome, ".exxperts", "agent");
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = root;

const {
	approveReviewRun,
	cancelReviewRun,
	editReviewRunEntry,
	getReviewRun,
	hasActiveReviewRun,
	keepReviewRunEntries,
	resetReviewRunsForTests,
	resumeReviewRun,
	REVIEW_TIDY_WORKER_FAILED,
	REVIEW_TIDY_NOT_REACHED,
	reviewRunStatus,
	setReviewRunBudget,
	setReviewTidyRetryPauseForTests,
	startReviewRun,
} = await import("../src/review-run.js");
const { flushMemoryUse, readMemoryUse } = await import("../src/memory-use.js");
// A call that never came back is asked again after a pause. The pause is the one
// thing here that is real time rather than behaviour, so it is zeroed.
setReviewTidyRetryPauseForTests(0);
const { beginPersistentAgentTurn, buildPersistentAgentCheckpointTranscriptSource, createPersistentAgentFromScaffoldInput, createPersistentAgentPiSessionJsonlThreadRuntime, finishPersistentAgentTurn, parseCheckpointApprovalRequest, writeApprovedCheckpoint, writePersistentAgentThread } = await import("../src/persistent-agents.js");
const { IsolatedPersistentAgentWorkerTurnError } = await import("../src/persistent-agent-worker-runtime.js");
const { appendArchive, loadMemoryDocument, readArchive, writeMemoryDocument } = await import("../src/memory-entries-store.js");
const { applyUserEdit, findEntryLocation, parseMemoryDocument } = await import("../src/memory-entries.js");
const { readPersistentRoomMaintenanceSettings, writePersistentRoomMaintenanceSettings } = await import("../src/persistent-room-maintenance-settings.js");
const { undoMemorySave } = await import("../src/memory-undo.js");
const { answerHeldChange, readHeldChanges } = await import("../src/memory-apply.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
const { ModelUnreachableError } = await import("../src/model-call-causes.js");
const { buildRoomMemoryHistory, readMemoryEventDiff } = await import("../src/memory-api.js");

const MODEL = { provider: "openai-compatible", model: "gpt-5.5", label: "GPT-5.5" };
const RUN_DAY = "2026-09-14";
const RUN_CLOCK = () => new Date(`${RUN_DAY}T09:00:00.000Z`);
const APPROVED_AT = new Date(`${RUN_DAY}T09:05:00.000Z`);
/** The budget floor, so a fixture the size of a real room is genuinely over it. */
const TIGHT_BUDGET = 10_000;
const RAISED_BUDGET = 60_000;
/** A window whose output cap decides how many topics ride in one call. */
const MODEL_WINDOW = { contextWindow: 400_000, maxOutputTokens: 16_384 };

const TOPICS = ["Commercial terms", "Working style", "Reporting rhythm", "Delivery practice"];
/** The topic whose every call throws: its notes must come out of the run unchanged. */
const DOOMED_TOPIC = "Reporting rhythm";
/** The topic whose first reply is refused and whose second is accepted. */
const REFUSED_TOPIC = "Commercial terms";
const NOTES_PER_TOPIC = 22;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function expectThrows(fn: () => unknown, expected: RegExp, label: string): void {
	try {
		fn();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		assert(expected.test(message), `${label}: expected a refusal matching ${expected}, got "${message}"`);
		return;
	}
	throw new Error(`${label}: expected a refusal matching ${expected}, but the call returned without one`);
}

// --- The fixture --------------------------------------------------------------

interface FixtureEntry {
	id: string;
	kind: "fact" | "practice" | "item";
	saved: string;
	pinned?: boolean;
	status?: "open" | "done";
	updated?: string;
	learned?: string;
	refs?: number;
	text: string;
}

function renderFixtureEntry(entry: FixtureEntry): string {
	const fields = [`id=${entry.id}`, `kind=${entry.kind}`, `saved=${entry.saved}`, "from=RC-0002"];
	if (entry.pinned) fields.push("pinned=true");
	if (entry.status) fields.push(`status=${entry.status}`);
	if (entry.updated) fields.push(`updated=${entry.updated}`);
	if (entry.learned) fields.push(`learned=${entry.learned}`);
	if (entry.refs !== undefined) fields.push(`refs=${entry.refs}`);
	return `<!-- e: ${fields.join(" ")} -->\n${entry.text}\n`;
}

function entryId(n: number): string {
	return `m-${String(n).padStart(4, "0")}`;
}

/**
 * A note of the length a real room's notes reach, so the budget has something
 * to weigh — with words of its own, so the machine does not read this room as
 * one point said eighty-eight times and bond every topic to every other.
 */
function fixtureNote(topic: string, n: number): FixtureEntry {
	const slug = topic.toLowerCase().replace(/[^a-z0-9]+/g, "");
	const detail = Array.from({ length: 30 }, (_, i) => `${slug}${n}x${i + 1}`).join(" ");
	return {
		id: entryId(n),
		kind: "fact",
		saved: `2024-${String((n % 12) + 1).padStart(2, "0")}-${String((n % 27) + 1).padStart(2, "0")}`,
		refs: 0,
		text: `- Note ${n} of the ${topic} arrangement, with the agreed rate, the renewal month, the signing route and the escalation path spelled out: ${detail}.`,
	};
}

/** The pinned note: the user's own, and the one the tidy may never take away. */
const PINNED_MARKER = "REVIEW-PINNED";
/** The open item the tidy finishes. */
const CLOSE_MARKER = "REVIEW-CLOSE";
/** The open item nothing happens to. */
const KEEP_ITEM_MARKER = "REVIEW-OPEN";

function memoryFixture(agentId: string): string {
	let n = 1;
	const topicBlocks = TOPICS.map((title) => {
		const notes: FixtureEntry[] = [];
		for (let i = 0; i < NOTES_PER_TOPIC; i++) notes.push(fixtureNote(title, n++));
		if (title === REFUSED_TOPIC) {
			notes.push({ id: entryId(n++), kind: "fact", saved: "2026-09-01", updated: "2026-09-11", refs: 6, pinned: true, text: `- **must-keep** ${PINNED_MARKER} The escalation route is the account owner, then the delivery lead, and nobody else.` });
		}
		return `### ${title}\n\n${notes.map(renderFixtureEntry).join("\n")}`;
	});
	const items: FixtureEntry[] = [
		{ id: entryId(900), kind: "item", status: "open", saved: "2026-09-01", updated: "2026-09-11", refs: 4, text: `- ${CLOSE_MARKER} Chase the vendor for the signed addendum.` },
		{ id: entryId(901), kind: "item", status: "open", saved: "2026-08-20", updated: "2026-09-10", refs: 1, text: `- ${KEEP_ITEM_MARKER} Confirm the invoicing day with finance before the quarter closes.` },
	];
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
		"<!-- entries: next=2000 -->",
		"",
		topicBlocks.join("\n"),
		"## Active Items",
		"",
		items.map(renderFixtureEntry).join("\n"),
		"## Recent Context",
		"",
		"No checkpointed sessions yet.",
		"",
	].join("\n");
}

function createRoom(displayName: string, fixture: (agentId: string) => string = memoryFixture): { agentId: string; l1bPath: string } {
	const created = createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	const agentId = created.agent.agentId;
	const l1bPath = path.join(root, agentId, "L1b", "current.md");
	fs.writeFileSync(l1bPath, fixture(agentId), { mode: 0o600 });
	return { agentId, l1bPath };
}

/**
 * A Remember while a tidy's card is open, through the real checkpoint write:
 * a thread with one transcript item, a checkpoint proposal built from the file
 * as it stands, and the approved entry written the way the product writes it.
 */
function rememberMeanwhile(agentId: string, marker: string, now: Date) {
	const conversationId = `c_${Math.random().toString(36).slice(2, 8)}`;
	const item = { kind: "user", id: "u1", text: `Synthetic transcript for ${conversationId}.` };
	writePersistentAgentThread(agentId, conversationId, { state: "active", origin: "home", model: MODEL, items: [item] });
	const l1b = fs.readFileSync(path.join(root, agentId, "L1b", "current.md"), "utf-8");
	const source = buildPersistentAgentCheckpointTranscriptSource({ agentId, conversationId, l1b, legacyItems: [item] }).source;
	const approvedRecentContext = `### RC-DRAFT | OPEN | ${now.toISOString().slice(0, 10)} | Remembered while the tidy was open\n\n**Session arc:** One conversation was remembered while a tidy was open.\n\n**Body:**\n- ${marker} The thing this conversation settled.\n\n**Parked:**\nNone\n`;
	const parsed = parseCheckpointApprovalRequest({ conversationId, model: MODEL, density: "compact", proposal: { agentId, conversationId, sessionId: null, writesMemory: false, source }, approvedRecentContext }, agentId);
	return writeApprovedCheckpoint(parsed.request, parsed.warnings, now, { runtimeCwd: threadCwd });
}

/** Where a fixture thread's Pi runtime keeps its session file; under the temp home, so it goes with it. */
const threadCwd = path.join(tempHome, "thread-cwd");
fs.mkdirSync(threadCwd, { recursive: true });

/**
 * A turn in flight on the room. Every memory write refuses while one runs,
 * which makes it the one seam that fails a save AFTER its raise without
 * touching the disk; `finish` ends the turn.
 */
function beginTurn(agentId: string, threadId: string): { finish: () => void } {
	writePersistentAgentThread(agentId, threadId, {
		state: "active",
		origin: "home",
		model: MODEL,
		items: [{ kind: "user", id: "display-user", text: "Synthetic display item." }],
	}, {
		createRuntime: ({ model }) => createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId, model, cwd: threadCwd }),
	});
	const turnId = `turn_${threadId}`;
	beginPersistentAgentTurn(agentId, threadId, { turnId, connectionId: `ws_${threadId}` });
	return { finish: () => { finishPersistentAgentTurn(agentId, threadId, { turnId, terminalReason: "completed" }); } };
}

// --- The fixture for what memory says twice -------------------------------------

/** The two notes that say one thing, under two topics with a large topic between them. */
const TWIN_A = "- The Nordwind contract renews annually and legal signs it before June, with the account owner as the escalation route.";
const TWIN_B = "- The Nordwind contract renews annually and legal signs it before June, with the account owner as the usual escalation route.";
/** The two headings that look like one topic, and the one note the smaller carries. */
const FOLD_INTO = "Nordwind integration";
const FOLD_FROM = "Nordwind integrations";
const FOLD_FROM_NOTE = "m-0501";
const FOLD_FROM_TEXT = "- The feed's checksum is verified against the manifest before any order is accepted, and a mismatch stops the run.";
/** The topic between the twins, larger than the reply budget of room four, so the twins cannot share a call unless they are bonded. */
const WALL_TOPIC = "Reporting rhythm";

function memoryFixtureD(agentId: string): string {
	const note = (id: string, text: string, extra: Partial<FixtureEntry> = {}): FixtureEntry => ({ id, kind: "fact", saved: "2026-06-01", refs: 0, text, ...extra });
	const wall = Array.from({ length: NOTES_PER_TOPIC }, (_, i) => fixtureNote(WALL_TOPIC, 201 + i));
	const blocks = [
		`### Commercial terms\n\n${[note("m-0101", TWIN_A), note("m-0102", "- Invoices go out on the first working day of the month.")].map(renderFixtureEntry).join("\n")}`,
		`### ${WALL_TOPIC}\n\n${wall.map(renderFixtureEntry).join("\n")}`,
		`### Delivery practice\n\n${[note("m-0301", TWIN_B), note("m-0302", "- Deliveries are confirmed in writing the same day they land.")].map(renderFixtureEntry).join("\n")}`,
		`### ${FOLD_INTO}\n\n${[note("m-0401", "- Nordwind's orders arrive over the nightly feed at two in the morning."), note("m-0402", "- Retries are attempted three times, ten minutes apart, before the feed is declared down.")].map(renderFixtureEntry).join("\n")}`,
		`### ${FOLD_FROM}\n\n${[note(FOLD_FROM_NOTE, FOLD_FROM_TEXT, { pinned: true })].map(renderFixtureEntry).join("\n")}`,
	];
	const items: FixtureEntry[] = [{ id: entryId(901), kind: "item", status: "open", saved: "2026-08-20", refs: 1, text: `- ${KEEP_ITEM_MARKER} Confirm the invoicing day with finance before the quarter closes.` }];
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
		"<!-- entries: next=2000 -->",
		"",
		blocks.join("\n"),
		"## Active Items",
		"",
		items.map(renderFixtureEntry).join("\n"),
		"## Recent Context",
		"",
		"No checkpointed sessions yet.",
		"",
	].join("\n");
}

// --- The fixture for what memory says differently --------------------------------

/** The two notes that disagree: the same nine words, a different date, under two topics with the wall between them. */
const CONFLICT_OLD = "- The Nordwind maintenance contract renews automatically on 1 June.";
const CONFLICT_NEW = "- The Nordwind maintenance contract renews automatically on 1 July.";
const CONFLICT_OLD_DAY = "2026-06-02";
const CONFLICT_NEW_DAY = "2026-09-14";
/** The topic holding a true pair of twins, elsewhere in the same room. */
const TWINS_TOPIC = "Signing route";

function memoryFixtureE(agentId: string): string {
	const note = (id: string, text: string, extra: Partial<FixtureEntry> = {}): FixtureEntry => ({ id, kind: "fact", saved: "2026-06-01", refs: 0, text, ...extra });
	const wall = Array.from({ length: NOTES_PER_TOPIC }, (_, i) => fixtureNote(WALL_TOPIC, 201 + i));
	const blocks = [
		`### Commercial terms\n\n${[note("m-0101", CONFLICT_OLD, { saved: CONFLICT_OLD_DAY, learned: CONFLICT_OLD_DAY }), note("m-0102", "- Invoices go out on the first working day of the month.")].map(renderFixtureEntry).join("\n")}`,
		`### ${WALL_TOPIC}\n\n${wall.map(renderFixtureEntry).join("\n")}`,
		`### Delivery practice\n\n${[note("m-0301", CONFLICT_NEW, { saved: CONFLICT_NEW_DAY, learned: CONFLICT_NEW_DAY }), note("m-0302", "- Deliveries are confirmed in writing the same day they land.")].map(renderFixtureEntry).join("\n")}`,
		`### ${TWINS_TOPIC}\n\n${[note("m-0401", TWIN_A), note("m-0402", TWIN_B)].map(renderFixtureEntry).join("\n")}`,
	];
	const items: FixtureEntry[] = [{ id: entryId(901), kind: "item", status: "open", saved: "2026-08-20", refs: 1, text: `- ${KEEP_ITEM_MARKER} Confirm the invoicing day with finance before the quarter closes.` }];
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
		"<!-- entries: next=2000 -->",
		"",
		blocks.join("\n"),
		"## Active Items",
		"",
		items.map(renderFixtureEntry).join("\n"),
		"## Recent Context",
		"",
		"No checkpointed sessions yet.",
		"",
	].join("\n");
}

// --- The scripted worker -------------------------------------------------------

interface PromptNote {
	id: string;
	topic: string;
	pinned: boolean;
	firstLine: string;
}

interface WorkerCall {
	key: string;
	topics: string[];
	attempt: number;
	prompt: string;
}

const SECTION_SPLIT = /\n\n---\n\n/;

function promptSection(prompt: string, heading: string): string {
	const found = prompt.split(SECTION_SPLIT).find((part) => part.trimStart().startsWith(heading));
	assert(found, `the tidy prompt carries no "${heading}" section, so the scripted worker cannot answer it`);
	return found!.slice(found!.indexOf("\n") + 1).trim();
}

const NOTE_ADDRESS = /^(?:\s*(?:[-*+]|\d+[.)])\s+)?\[([^\]\s·]+)(\s+·\s+pinned)?\]\s*([\s\S]*)$/;

/** The notes this prompt says may be addressed, read back the way a model reads them. */
function notesFromPrompt(prompt: string): PromptNote[] {
	const rows: PromptNote[] = [];
	let topic = "";
	for (const line of promptSection(prompt, "## Material: The Notes To Tidy").split("\n")) {
		const section = /^##\s+(.+?)\s*$/.exec(line);
		if (section) { topic = section[1]; continue; }
		const heading = /^###\s+(.+?)\s*$/.exec(line);
		if (heading) { topic = heading[1]; continue; }
		const row = NOTE_ADDRESS.exec(line.trim());
		if (row) rows.push({ id: row[1], topic, pinned: Boolean(row[2]), firstLine: row[3] });
	}
	return rows;
}

function fence(ops: unknown[]): string {
	return ["```json", JSON.stringify({ ops }, null, 2), "```"].join("\n");
}

function reply(narrative: string, ops: unknown[]): AbsorbGenerateResult {
	return { text: `${narrative}\n\n${fence(ops)}\n`, usage: { input: 2400, output: 260, totalTokens: 2660, cost: 0.0031 } };
}

/** A tidied note: the same point, said in a fraction of the words. */
function tidied(note: PromptNote): string {
	return `- ${note.firstLine.split(",")[0].slice(0, 90).trim()}.`;
}

const calls: WorkerCall[] = [];

function callsForTopic(title: string): WorkerCall[] {
	return calls.filter((call) => call.topics.includes(title));
}

/**
 * The scripted worker. It steers by the topics the prompt actually carries, so
 * it answers whatever grouping the run chose: the doomed topic's calls never
 * come back, the refused topic's first reply grows a note and tries to archive
 * the user's pinned one (both of which the memory refuses) while its second says
 * the same point in fewer words, and every other group shortens one note and —
 * in Active Items — closes the item the work has finished.
 */
const generate: ReviewRunGenerate = async (prompt, _model, options) => {
	assert(options.thinkingLevel === "low" && options.signal instanceof AbortSignal && options.timeoutMs > 0, `a tidy call carries reasoning off, a signal and a ceiling (got ${JSON.stringify({ thinkingLevel: options.thinkingLevel, timeoutMs: options.timeoutMs })})`);
	const notes = notesFromPrompt(prompt);
	const topics = [...new Set(notes.map((note) => note.topic))];
	const key = topics.join("|");
	const attempt = calls.filter((call) => call.key === key).length + 1;
	calls.push({ key, topics, attempt, prompt });

	if (topics.includes(DOOMED_TOPIC)) throw new IsolatedPersistentAgentWorkerTurnError("review tidy worker", "error", "terminated");

	if (topics.includes("Active Items")) {
		const closing = notes.find((note) => note.firstLine.includes(CLOSE_MARKER));
		assert(closing, "the Active Items prompt should list the item this smoke closes");
		return reply("The addendum came back signed, so that item is finished.", [{ op: "close", id: closing!.id }]);
	}

	const plain = notes.filter((note) => !note.pinned);
	assert(plain.length >= 3, `the prompt for ${key} lists too few notes for this smoke to script`);
	if (topics.includes(REFUSED_TOPIC)) {
		const pinned = notes.find((note) => note.pinned);
		assert(pinned, `the ${REFUSED_TOPIC} prompt should carry the room's pinned note, and it did not`);
		if (attempt === 1) {
			// A "tidy" that writes more than it replaces, which is the one thing
			// Review refuses outright — and beside it an attempt to take the
			// user's own pinned note away.
			return reply("Here is a fuller version of these notes.", [
				{ op: "update", id: plain[0].id, text: `- ${plain[0].firstLine.repeat(3)}` },
				{ op: "archive", id: pinned!.id, why: "stale" },
			]);
		}
		return reply("Said again in fewer words, and two that said one thing are now one.", [
			{ op: "update", id: plain[0].id, text: tidied(plain[0]) },
			{ op: "merge", ids: [plain[1].id, plain[2].id], text: tidied(plain[1]) },
		]);
	}
	return reply("One note said at length, and one that no longer holds.", [
		{ op: "update", id: plain[0].id, text: tidied(plain[0]) },
		{ op: "archive", id: plain[1].id, why: "stale" },
	]);
};

// --- Polling -------------------------------------------------------------------

const WORKING_STATES = new Set(["prepass", "tidying", "budget"]);

const waitUntil = waitEvery(2, 60_000);

// A scripted tidy answers in milliseconds.
async function settle(agentId: string, runId: string, label: string): Promise<ReviewRun> {
	let run = getReviewRun(agentId, runId);
	await waitUntil(() => !WORKING_STATES.has((run = getReviewRun(agentId, runId)).state), `${label} leaves prepass, tidying and budget`);
	return run;
}

try {
	// =====================================================================
	// Room one: the loop, its three endings, the card and the write.
	// =====================================================================
	const roomA = createRoom("Review Run Smoke Room");
	writePersistentRoomMaintenanceSettings(roomA.agentId, { memoryBudgetTokens: TIGHT_BUDGET });
	// An earlier save already put a previous version of the first note in the
	// archive. This run rewords that note again, and its row must be the NEXT
	// version: two rows claiming one address would make a restore a coin toss.
	const SEEDED_ARCHIVE_ID = `${entryId(1)}-v1`;
	const SEEDED_ARCHIVED_ON = "2026-09-01";
	appendArchive(roomA.agentId, [{
		entry: { id: SEEDED_ARCHIVE_ID, kind: "fact", saved: "2024-02-02", from: "RC-0002", pinned: false, text: "- Note 1 of the Commercial terms arrangement as an earlier tidy left it." },
		why: "superseded",
		topic: REFUSED_TOPIC,
		section: "Deep Memory",
		archived: SEEDED_ARCHIVED_ON,
	}], new Date(`${SEEDED_ARCHIVED_ON}T09:00:00.000Z`));
	assert(readArchive(roomA.agentId).map((row) => row.id).join("|") === SEEDED_ARCHIVE_ID, "the seeded archive holds the one earlier version");
	const fixtureBytes = fs.readFileSync(roomA.l1bPath, "utf-8");

	// --- 1. What the room says before anything starts -------------------------
	const status = reviewRunStatus(roomA.agentId);
	assert(status.available === true && !status.reason, `a room with notes should be able to review, got ${JSON.stringify(status)}`);
	// "A first read of N topics": the titled topics a person sees, never the open-items list.
	assert(status.topics === TOPICS.length, `the status should count the titled topics that hold a note, got ${status.topics}`);
	assert(status.notes === TOPICS.length * NOTES_PER_TOPIC + 3, `the status should count every note, got ${status.notes}`);
	assert(status.budget.overBudget === true && status.budget.reviewTargetTokens > TIGHT_BUDGET, `this fixture is deliberately over its budget, got ${JSON.stringify(status.budget)}`);
	assert(status.recommendedDepth === "tidy", `a memory over its limit should be offered the deeper tidy first, got ${status.recommendedDepth}`);
	assert(status.writesMemory === false, "looking at a room's review never writes memory");

	// --- 2. The run ------------------------------------------------------------
	const started = startReviewRun(roomA.agentId, { depth: "tidy", model: MODEL, generate, resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	assert(started.state === "prepass", `a run comes back immediately in its prepass state, got ${started.state}`);
	assert(started.depth === "tidy" && started.guidance === null, `the run carries the depth it was started with and no guidance, got ${JSON.stringify({ depth: started.depth, guidance: started.guidance })}`);
	expectThrows(() => startReviewRun(roomA.agentId, { depth: "tidy", model: MODEL, generate }), /already reviewing/, "a second review while one is working");
	assert(hasActiveReviewRun(roomA.agentId), "a working run holds the room");

	const run = await settle(roomA.agentId, started.runId, "room one");
	assert(run.state === "ready", `the run should end ready to approve, got state ${run.state}${run.error ? ` with error ${JSON.stringify(run.error)}` : ""}`);
	assert(!hasActiveReviewRun(roomA.agentId), "a ready run is a card, not a worker: it must not hold the room for the life of the process");
	assert(run.topics.length === TOPICS.length + 1, `the run should set out to tidy every topic, got ${JSON.stringify(run.topics)}`);
	assert(run.progress.groups >= 2 && run.progress.group === run.progress.groups, `every group should have finished, got ${JSON.stringify(run.progress)}`);
	assert(run.progress.label === undefined, "a finished run names no topic in flight");
	assert(fs.readFileSync(roomA.l1bPath, "utf-8") === fixtureBytes, "a run writes nothing: the memory must be byte for byte as it was until approve");
	assert(!callsForTopic(REFUSED_TOPIC).some((call) => call.topics.includes(DOOMED_TOPIC)), "this smoke needs the refused topic and the doomed one in different groups, and the grouping put them together");

	// The refused group: asked twice, accepted the second time.
	const refusedCalls = callsForTopic(REFUSED_TOPIC);
	assert(refusedCalls.length === 2, `a refused reply buys exactly one retry, got ${refusedCalls.length} calls for ${REFUSED_TOPIC}`);
	assert(/## Retry Notice/.test(refusedCalls[1].prompt), "the second ask carries the Retry Notice");
	assert(/Review makes notes shorter/.test(refusedCalls[1].prompt), "the retry names the reason the first reply was refused, in the words the memory refuses by");
	assert(/is pinned/.test(refusedCalls[1].prompt), "the retry also names the pinned note the first reply tried to take away");
	assert(!run.leftAsIs.some((entry) => entry.topics.includes(REFUSED_TOPIC)), `a group that was accepted on the retry is not left as it was, got ${JSON.stringify(run.leftAsIs)}`);
	assert(run.changes.some((change) => change.topic === REFUSED_TOPIC && change.kind === "shortened"), `the retried group's accepted reply should show on the card, got ${JSON.stringify(run.changes.map((c) => `${c.kind}:${c.topic}`))}`);

	// The doomed group: asked twice because the first call never came back, then left as it was.
	const doomedCalls = callsForTopic(DOOMED_TOPIC);
	assert(doomedCalls.length === 2, `a call that never comes back buys exactly one more, got ${doomedCalls.length} calls for ${DOOMED_TOPIC}`);
	const left = run.leftAsIs.find((entry) => entry.topics.includes(DOOMED_TOPIC));
	assert(left, `a group whose calls never came back should be named on the card, got ${JSON.stringify(run.leftAsIs)}`);
	assert(left!.reason === REVIEW_TIDY_WORKER_FAILED, `a group that fails while the model answers says so in one sentence, whatever dropped, got ${JSON.stringify(left!.reason)}`);
	assert(!run.changes.some((change) => change.topic === DOOMED_TOPIC), `a group left as it was changes nothing, got ${JSON.stringify(run.changes.filter((c) => c.topic === DOOMED_TOPIC))}`);

	// The finished item.
	const closed = run.changes.find((change) => change.kind === "closed");
	assert(closed && closed.why === "done", `the finished item should be closed with the archive's own reason, got ${JSON.stringify(closed)}`);

	// Every kind of change the design named reaches the card with its rows.
	const kinds = new Set(run.changes.map((change) => change.kind));
	for (const kind of ["shortened", "merged", "archived", "closed"]) {
		assert(kinds.has(kind as any), `the run should have produced a "${kind}" row, got ${JSON.stringify([...kinds])}`);
	}
	assert(run.changes.every((change) => change.id && change.topic && change.section), "every row on the card carries the note it is about and where it lives");
	const mergedRow = run.changes.find((change) => change.kind === "merged")!;
	assert((mergedRow.mergedFrom?.length ?? 0) >= 2, `a merged row names the notes that became it, got ${JSON.stringify(mergedRow.mergedFrom)}`);

	// --- 3. The card's controls -----------------------------------------------
	assert(run.demotion.entries.length > 0, `this room is over its budget after the tidy too, so the run should disclose what would leave, got ${JSON.stringify(run.demotion.keepIds)}`);
	assert(run.budget.budgetTokens === TIGHT_BUDGET && run.budget.savedBudgetTokens === TIGHT_BUDGET && run.budget.before > TIGHT_BUDGET, `the run measures this memory against the room's own budget, got ${JSON.stringify(run.budget)}`);
	assert(run.demotion.entries.every((row) => row.leaving && !row.kept && !row.instead && row.phase === "after" && typeof row.rank === "number"), `the run's own budget pass lists rows that simply leave, got ${JSON.stringify(run.demotion.entries[0])}`);
	assert(run.demotion.counts.leaving === run.demotion.entries.length && run.demotion.counts.kept === 0 && run.demotion.counts.instead === 0 && run.demotion.keepTopics.length === 0, `the counts are the server's, got ${JSON.stringify(run.demotion.counts)}`);
	for (let i = 1; i < run.demotion.entries.length; i++) {
		const previous = run.demotion.entries[i - 1];
		const row = run.demotion.entries[i];
		if (previous.section === row.section && previous.topic === row.topic) assert(previous.rank < row.rank, `rows of one topic are in rank order, and ${previous.id} (${previous.rank}) sits before ${row.id} (${row.rank})`);
	}
	assert(run.candidate?.sourceFingerprint.algorithm === "sha256" && /^[a-f0-9]{64}$/.test(run.candidate.sourceFingerprint.value), `a ready run carries the fingerprint of the memory it was built on, got ${JSON.stringify(run.candidate)}`);

	// Keep: a note the tidy sent to the archive comes back.
	const archivedByTidy = run.changes.find((change) => change.kind === "archived")!;
	const keptRun = keepReviewRunEntries(roomA.agentId, run.runId, [archivedByTidy.id]);
	assert(keptRun.demotion.keepIds.includes(archivedByTidy.id), `a kept note should be listed as kept, got ${JSON.stringify(keptRun.demotion.keepIds)}`);
	assert(!keptRun.demotion.entries.some((entry) => entry.id === archivedByTidy.id), "a note the tidy set aside has its own Keep and is not a row of the budget's list");

	// The archive list is stable: a kept budget row keeps its place, marked kept,
	// and what leaves in its stead is marked as leaving instead.
	const budgetRow = keptRun.demotion.entries.find((row) => row.leaving)!;
	const listed = keptRun.demotion.entries.map((row) => row.id);
	const keptTwo = keepReviewRunEntries(roomA.agentId, run.runId, { keepIds: [archivedByTidy.id, budgetRow.id] });
	const keptBudgetRow = keptTwo.demotion.entries.find((row) => row.id === budgetRow.id);
	assert(keptBudgetRow?.kept === true && keptBudgetRow.leaving === false && keptBudgetRow.instead === false, `a kept row stays on the list, kept and no longer leaving, got ${JSON.stringify(keptBudgetRow)}`);
	assert(listed.every((id) => keptTwo.demotion.entries.some((row) => row.id === id)), "no row ever leaves the list once it was on it");
	// Keeping the tidy's note already made one note leave instead; keeping the
	// budget row makes another, so the "instead" rows are those two.
	const replacements = keptTwo.demotion.entries.filter((row) => row.instead);
	assert(replacements.some((row) => !listed.includes(row.id)) && replacements.every((row) => row.leaving), `keeping a note makes the next least recently touched note leave instead, marked as such, got ${JSON.stringify(replacements.map((row) => row.id))}`);
	assert(keptTwo.demotion.counts.kept === 1 && keptTwo.demotion.counts.instead === replacements.length && keptTwo.demotion.counts.leaving === keptTwo.demotion.entries.filter((row) => row.leaving).length, `the counts follow the rows, got ${JSON.stringify(keptTwo.demotion.counts)}`);
	// A protected topic: every row under it is kept, and a keep body without keepIds leaves the kept ids alone.
	const topicAddress = `${budgetRow.section}/${budgetRow.topic}`;
	const byTopic = keepReviewRunEntries(roomA.agentId, run.runId, { keepTopics: [topicAddress.toUpperCase()] });
	assert(JSON.stringify(byTopic.demotion.keepTopics) === JSON.stringify([topicAddress]) && byTopic.demotion.keepIds.length === 2, `a protected topic is echoed as the row spells it and the kept ids are untouched, got ${JSON.stringify(byTopic.demotion)}`);
	const underTopic = byTopic.demotion.entries.filter((row) => row.section === budgetRow.section && row.topic === budgetRow.topic);
	assert(underTopic.length > 0 && underTopic.every((row) => row.kept && !row.leaving), `no note of a protected topic leaves, got ${JSON.stringify(underTopic.map((row) => [row.id, row.kept, row.leaving]))}`);
	assert(keepReviewRunEntries(roomA.agentId, run.runId, { keepTopics: ["Deep Memory/No such topic"] }).demotion.keepTopics.length === 0, "a topic no listed row is under is dropped");
	// Back to one keep: the rows that entered for the budget row's keep stay
	// listed as rows that stay; the one that entered for the tidy note's keep
	// still leaves in its stead, because that keep stands — unless the topic
	// keep above covered it too: a row whose own keep was taken back simply
	// leaves again, in nobody's stead, and the ranking decides which topic the
	// tidy note's replacement comes from.
	const oneKeep = keepReviewRunEntries(roomA.agentId, run.runId, { keepIds: [archivedByTidy.id], keepTopics: [] });
	const enteredForBudgetRow = replacements.filter((row) => !listed.includes(row.id));
	assert(enteredForBudgetRow.length > 0, "keeping the budget row made at least one new row enter the list");
	for (const replacement of enteredForBudgetRow) {
		const row = oneKeep.demotion.entries.find((candidate) => candidate.id === replacement.id);
		assert(row && !row.leaving && !row.instead && !row.kept, `a replacement whose keep was taken back stays on the list as a row that stays, got ${JSON.stringify(row)}`);
	}
	assert(oneKeep.demotion.entries.find((row) => row.id === budgetRow.id)?.leaving === true && oneKeep.demotion.counts.kept === 0, "the row leaves again once its keep is taken back");
	const enteredForTidyNote = replacements.filter((row) => listed.includes(row.id));
	const stillInstead = enteredForTidyNote.filter((row) => !(row.section === budgetRow.section && row.topic === budgetRow.topic));
	assert(enteredForTidyNote.every((row) => oneKeep.demotion.entries.find((candidate) => candidate.id === row.id)?.leaving === true), "the rows that entered for the tidy note's keep leave again once the topic keep is gone");
	assert(oneKeep.demotion.counts.instead === oneKeep.demotion.entries.filter((row) => row.leaving && row.instead).length && oneKeep.demotion.counts.instead === stillInstead.length, `the rows leaving in the tidy note's stead that no topic keep covered are still counted, got ${JSON.stringify(oneKeep.demotion.counts)} against ${JSON.stringify(stillInstead.map((row) => row.id))}`);

	// Edit: the person's words on a note the review rewrote.
	const shortened = run.changes.find((change) => change.kind === "shortened")!;
	const edited = editReviewRunEntry(roomA.agentId, run.runId, shortened.id, "The renewal month, the signing route and the escalation path, in one line.");
	const editedRow = edited.changes.find((change) => change.id === shortened.id)!;
	assert(editedRow.after === "- The renewal month, the signing route and the escalation path, in one line.", `an edit should show on the card, bullet kept, got ${JSON.stringify(editedRow.after)}`);
	expectThrows(() => editReviewRunEntry(roomA.agentId, run.runId, entryId(901), "not this one"), /only a note this review rewrote/i, "editing a note the review did not rewrite");
	expectThrows(() => editReviewRunEntry(roomA.agentId, run.runId, shortened.id, ""), /cannot be empty/, "emptying a note");

	// Budget: raising the limit on the run, and the floor that refuses. The
	// room's own setting follows on approve, not here.
	expectThrows(() => setReviewRunBudget(roomA.agentId, run.runId, 9_000), /between 10000 and 80000/, "a budget below the floor");
	const raised = setReviewRunBudget(roomA.agentId, run.runId, RAISED_BUDGET);
	assert(raised.budget.budgetTokens === RAISED_BUDGET && raised.demotion.counts.leaving === 0 && raised.demotion.overageTokens === 0, `at ${RAISED_BUDGET} tokens nothing has to leave this memory, got ${raised.demotion.counts.leaving} entries still leaving`);
	assert(raised.demotion.entries.length >= listed.length && raised.demotion.entries.every((row) => !row.leaving && !row.instead), "the rows stay listed after a raise, none of them leaving");
	assert(raised.budget.overBudgetAfter === false, `the raised budget leaves the candidate inside it, got ${JSON.stringify(raised.budget)}`);
	assert(raised.budget.savedBudgetTokens === TIGHT_BUDGET && readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens === TIGHT_BUDGET, `raising the limit on the card writes nothing to the room until Save, got ${JSON.stringify(raised.budget)}`);
	assert(fs.readFileSync(roomA.l1bPath, "utf-8") === fixtureBytes, "keeping, editing and raising the budget still write nothing");

	// --- 3b. A save that fails after the raise puts the limit back --------------
	// The memory write refuses while the room has a turn in flight: the one seam
	// that makes a save fail AFTER its raise without touching the disk.
	const turnA = beginTurn(roomA.agentId, "review_run_smoke_turn_a");
	let failed: any = null;
	try { approveReviewRun(roomA.agentId, run.runId, new Date(`${RUN_DAY}T09:04:00.000Z`)); } catch (error) { failed = error; }
	assert(failed instanceof Error, "a save during a turn in flight is refused");
	const busyRefusal = failed as Error & { code?: string; statusCode?: number };
	assert(busyRefusal.code === "memory_room_busy" && busyRefusal.statusCode === 400, `the refusal keeps its own code and status, got ${JSON.stringify({ code: busyRefusal.code, statusCode: busyRefusal.statusCode })}`);
	assert(readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens === TIGHT_BUDGET, `a save that failed after the raise leaves the room the limit it had, got ${readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens}`);
	const readyAgain = getReviewRun(roomA.agentId, run.runId);
	assert(readyAgain.state === "ready" && readyAgain.budget.savedBudgetTokens === TIGHT_BUDGET && readyAgain.budget.budgetTokens === RAISED_BUDGET, `the run is ready again, still computed against the raised limit, with the room's limit back where it was, got ${JSON.stringify({ state: readyAgain.state, budget: readyAgain.budget })}`);
	assert(fs.readFileSync(roomA.l1bPath, "utf-8") === fixtureBytes, "a save that failed wrote nothing");
	turnA.finish();

	// --- 4. Approve: the one write ---------------------------------------------
	const beforeApproval = fs.readFileSync(roomA.l1bPath, "utf-8");
	// The raise lands with the memory file, never before it: a crash between the two keeps neither.
	const rename = fs.renameSync;
	let limitAsMemoryLands: number | undefined;
	fs.renameSync = ((from: fs.PathLike, to: fs.PathLike) => {
		if (String(to) === roomA.l1bPath) limitAsMemoryLands = readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens;
		return rename(from, to);
	}) as typeof fs.renameSync;
	let approved;
	const archiveIdsBefore = new Set(readArchive(roomA.agentId).map((row) => `${row.id}|${row.archived}|${row.why}`));
	try { approved = approveReviewRun(roomA.agentId, run.runId, APPROVED_AT); } finally { fs.renameSync = rename; }
	// A rewritten note's earlier wording is kept in the archive, but no note left: the saved screen counts only notes that left.
	const addedRows = readArchive(roomA.agentId).filter((row) => !archiveIdsBefore.has(`${row.id}|${row.archived}|${row.why}`));
	assert(addedRows.some((row) => row.why === "superseded") && approved.archivedEntries === addedRows.filter((row) => row.why !== "superseded").length, `the archive count leaves out earlier wordings, got ${JSON.stringify({ archivedEntries: approved.archivedEntries, added: addedRows.map((row) => row.why) })}`);
	assert(limitAsMemoryLands === TIGHT_BUDGET, `the room keeps its limit until the memory file lands, got ${limitAsMemoryLands}`);
	assert(approved.writesMemory === true && approved.reviewId === approved.saveId, `an approval names the write it made under both names, got ${JSON.stringify({ reviewId: approved.reviewId, saveId: approved.saveId })}`);
	assert(approved.eventRelPath.startsWith("events/review/") && !path.isAbsolute(approved.eventRelPath), `the approval names its record by the room-relative path, got ${JSON.stringify(approved.eventRelPath)}`);
	assert(approved.notesChanged === run.changes.length && approved.topicsTidied > 0, `the saved screen counts what was tidied, got ${JSON.stringify({ notesChanged: approved.notesChanged, topicsTidied: approved.topicsTidied })}`);
	assert(approved.archivedEntries > 0 && approved.archivedForBudget === 0, `after the budget was raised nothing left for the budget alone, got ${JSON.stringify({ archivedEntries: approved.archivedEntries, archivedForBudget: approved.archivedForBudget })}`);
	assert(approved.memoryBudget.overBudget === false, `the written memory should be inside the budget it was measured against, got ${JSON.stringify(approved.memoryBudget)}`);
	assert(approved.budgetRaisedTo === RAISED_BUDGET && approved.memoryBudget.budgetTokens === RAISED_BUDGET && readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens === RAISED_BUDGET, `the limit the card raised becomes the room's setting in the same save, got ${JSON.stringify({ budgetRaisedTo: approved.budgetRaisedTo, memoryBudget: approved.memoryBudget })}`);
	const again = approveReviewRun(roomA.agentId, run.runId, APPROVED_AT);
	assert(again.alreadySaved === true && again.saveId === approved.saveId, `a second approval of the same run answers that it saved, got ${JSON.stringify({ alreadySaved: again.alreadySaved, saveId: again.saveId })}`);

	const written = fs.readFileSync(roomA.l1bPath, "utf-8");
	assert(written !== beforeApproval, "approve is the write");
	const keptTidyMeta = written.slice(written.indexOf(`id=${archivedByTidy.id} `), written.indexOf("-->", written.indexOf(`id=${archivedByTidy.id} `)));
	assert(written.includes(`id=${archivedByTidy.id} `) && !/pinned=true/.test(keptTidyMeta), `the note the person kept is back for this save, and a keep is not a pin, got ${JSON.stringify(keptTidyMeta)}`);
	flushMemoryUse(roomA.agentId);
	assert((readMemoryUse(roomA.agentId).notes[archivedByTidy.id]?.hits ?? 0) === 1, `the save records one use for the kept note, got ${JSON.stringify(readMemoryUse(roomA.agentId).notes[archivedByTidy.id])}`);
	assert(/^- Last review: review_/m.test(written) && written.includes(`- Last review at: ${APPROVED_AT.toISOString()}`), `the write should stamp Chronos with this review, got ${JSON.stringify(written.slice(written.indexOf("## Chronos"), written.indexOf("## Deep Memory")))}`);
	assert(/- Last checkpoint: cp_20260912_0001/.test(written), "a review must not move the fields the other two workflows own");
	assert(written.includes(PINNED_MARKER) && /pinned=true/.test(written), "the user's own pinned note survives a review that tried to take it away");
	assert(!written.includes(CLOSE_MARKER), "the item the review finished has left the core");
	assert(written.includes(KEEP_ITEM_MARKER), "the item nothing happened to is still open");
	// Every note that stayed kept its metadata: the whole reason Review was rebuilt.
	assert(new RegExp(`id=${entryId(901)}\\b`).test(written), `the note ${entryId(901)} should still carry its id, and it does not`);
	assert(/from=RC-0002/.test(written), "the notes still say which conversation they came from");
	const shortenedMeta = written.slice(written.indexOf(`id=${shortened.id} `), written.indexOf(`id=${shortened.id} `) + 160);
	const shortenedNote = parseMemoryDocument(written).topics.flatMap((topic) => topic.entries).find((entry) => entry.id === shortened.id);
	assert(shortenedNote?.origin === "you" && shortenedNote.source === undefined, `her edit in the card makes the note hers, as an edit in Room settings does, got ${JSON.stringify(shortenedNote)}`);
	assert(!/updated=/.test(shortenedMeta), `a note the review reworded is not stamped as touched — the budget ranks by that stamp, and a tidy's wording is not new information — but ${shortened.id} is: ${JSON.stringify(shortenedMeta)}`);
	// The topic the doomed group held is untouched by the TIDY, note for note:
	// nothing of it was reworded, merged or judged stale. The limit rule still
	// applies to it like to every topic, so a note of it may leave for budget.
	const noteCountIn = (text: string, topic: string): number => {
		const heading = `### ${topic}`;
		const at = text.indexOf(heading);
		if (at < 0) return 0;
		const rest = text.slice(at + heading.length);
		const to = rest.search(/^#{2,3}\s/m);
		return (to < 0 ? rest : rest.slice(0, to)).split("<!-- e:").length - 1;
	};
	const doomedRows = readArchive(roomA.agentId).filter((row) => row.topic === DOOMED_TOPIC);
	assert(doomedRows.every((row) => row.why === "budget"), `a topic the tidy could not reach leaves notes only for budget, never as tidied, got ${JSON.stringify(doomedRows.map((row) => row.why))}`);
	assert(noteCountIn(written, DOOMED_TOPIC) + doomedRows.length === NOTES_PER_TOPIC, `every note of "${DOOMED_TOPIC}" is either still in memory or in the archive for budget, got ${noteCountIn(written, DOOMED_TOPIC)} + ${doomedRows.length}`);
	assert(!run.changes.some((change) => change.topic === DOOMED_TOPIC), "no change names the topic the tidy could not reach");

	// The archive rows, each with the reason it left; the seeded row from the
	// earlier save is still there, once, and this save's rows sit beside it.
	assert(run.changes.some((change) => change.kind === "shortened" && change.id === entryId(1)), `this smoke's -v2 proof needs the first note reworded, got ${JSON.stringify(run.changes.filter((change) => change.kind === "shortened").map((change) => change.id))}`);
	const wholeArchive = readArchive(roomA.agentId);
	const seededRows = wholeArchive.filter((row) => row.id === SEEDED_ARCHIVE_ID);
	assert(seededRows.length === 1 && seededRows[0].archived === SEEDED_ARCHIVED_ON, `the earlier save's row is still in the archive, once and as it was, got ${JSON.stringify(seededRows)}`);
	const archive = wholeArchive.filter((row) => row.id !== SEEDED_ARCHIVE_ID);
	assert(archive.filter((row) => row.why !== "superseded").length === approved.archivedEntries, `the archive should hold exactly the notes the approval counted beside the seeded row and the earlier wordings, got ${archive.length} against ${approved.archivedEntries}`);
	assert(archive.some((row) => row.why === "superseded" && /-v1$/.test(row.id)), `the words a tidy replaced go to the archive under a versioned id, got ${JSON.stringify(archive.map((row) => `${row.id}:${row.why}`))}`);
	assert(archive.some((row) => row.id === `${entryId(1)}-v2` && row.why === "superseded"), `a note whose earlier version an older save already archived gets the next version, never a second -v1, got ${JSON.stringify(archive.filter((row) => row.id.startsWith(entryId(1))).map((row) => row.id))}`);
	assert(archive.some((row) => row.why === "stale"), "a note the tidy judged stale leaves with that reason");
	assert(archive.some((row) => row.why === "done"), "the finished item leaves as done");
	assert(!archive.some((row) => row.id === archivedByTidy.id), "the note the person kept did not go to the archive");
	assert(archive.every((row) => row.topic && row.archived === RUN_DAY), "every archive row carries the address a restore needs and the day it left");

	// The run's own record.
	const recordPath = path.join(root, roomA.agentId, "events", "review", `${approved.reviewId}.json`);
	const record = JSON.parse(fs.readFileSync(recordPath, "utf-8"));
	assert(record.operation === "review" && record.reviewId === approved.reviewId, `the record should name itself, got ${JSON.stringify({ operation: record.operation, reviewId: record.reviewId })}`);
	assert(record.approvedAt === APPROVED_AT.toISOString(), "the record dates itself");
	assert(record.paths?.archivedL1bRelPath && record.result?.l1bFingerprint?.value, "the record carries what an undo needs: the file it replaced and the fingerprint of the file it wrote");
	assert(record.run?.depth === "tidy" && record.run.runId === run.runId, `the record carries the run it came from, got ${JSON.stringify({ depth: record.run?.depth, runId: record.run?.runId })}`);
	assert(record.run.archived.length === archive.length, "the record names every archive row this save appended");
	assert(record.run.leftAsIs.some((entry: any) => entry.topics.includes(DOOMED_TOPIC)), "the record says which topics were left as they were");
	assert(record.review.reviewTargetEstimatedTokenDelta < 0, `a review makes memory smaller, and this record says otherwise: ${JSON.stringify(record.review)}`);
	assert(record.run.budget.budgetTokens === RAISED_BUDGET && record.run.budget.raisedFrom === TIGHT_BUDGET, `a save that raised the limit records the limit it raised it from, got ${JSON.stringify(record.run.budget)}`);

	// --- 5. Undo ---------------------------------------------------------------
	const undone = undoMemorySave(roomA.agentId, approved.saveId, new Date(`${RUN_DAY}T09:10:00.000Z`));
	assert(undone.undone.saveId === approved.saveId && undone.undone.kind === "review", `the undo should say which save it took back, got ${JSON.stringify(undone.undone)}`);
	assert(fs.readFileSync(roomA.l1bPath, "utf-8") === beforeApproval, "undo puts the file back byte for byte — it is the previous file, not a reconstruction of it");
	assert(readArchive(roomA.agentId).map((row) => row.id).join("|") === SEEDED_ARCHIVE_ID, `the undo should take back exactly this save's archive rows and leave the earlier save's, got ${JSON.stringify(readArchive(roomA.agentId).map((row) => row.id))}`);
	// The limit this save raised goes back down with it.
	assert(undone.limitLoweredTo === TIGHT_BUDGET && readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens === TIGHT_BUDGET, `undoing a save that raised the limit lowers it again and says so, got ${JSON.stringify({ limitLoweredTo: undone.limitLoweredTo, setting: readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens })}`);
	assert(undone.memoryBudget.budgetTokens === TIGHT_BUDGET && undone.memoryBudget.overBudget === true, `the undo's budget block is measured against the lowered limit, got ${JSON.stringify(undone.memoryBudget)}`);
	const undoRecord = JSON.parse(fs.readFileSync(path.join(root, roomA.agentId, "events", "memory-edit", `${undone.undoId}.json`), "utf-8"));
	assert(undoRecord.limitLoweredTo === TIGHT_BUDGET && undoRecord.budget.budgetTokens === TIGHT_BUDGET, `the undo's record says the limit went back down, got ${JSON.stringify({ limitLoweredTo: undoRecord.limitLoweredTo, budget: undoRecord.budget })}`);

	const history = buildRoomMemoryHistory(roomA.agentId);
	const reviewRow = history.find((event) => event.kind === "review" && event.id === approved.saveId);
	assert(reviewRow, `the room's history should carry the review, got ${JSON.stringify(history.map((event) => `${event.kind}:${event.id}`))}`);
	assert(reviewRow!.undone === true, "a save that was taken back stays in the history, marked");
	assert((reviewRow!.topicsTidied ?? 0) > 0 && (reviewRow!.notesChanged ?? 0) > 0, `the history row should say how much was tidied, got ${JSON.stringify(reviewRow)}`);
	assert(history.some((event) => event.kind === "undo" && event.undoneSaveId === approved.saveId), "the undo has a row of its own");

	// =====================================================================
	// Room two: cancel, while a group is still in flight.
	// =====================================================================
	const roomB = createRoom("Review Cancel Smoke Room");
	writePersistentRoomMaintenanceSettings(roomB.agentId, { memoryBudgetTokens: TIGHT_BUDGET });
	const roomBBytes = fs.readFileSync(roomB.l1bPath, "utf-8");
	let startedCalls = 0;
	const hanging: ReviewRunGenerate = async (_prompt, _model, options) => {
		startedCalls += 1;
		// The call never answers on its own: it ends when the run is cancelled,
		// which is exactly what a real turn in flight does.
		await new Promise<void>((resolve) => options.signal.addEventListener("abort", () => resolve()));
		throw new IsolatedPersistentAgentWorkerTurnError("review tidy worker", "aborted", undefined);
	};
	const runB = startReviewRun(roomB.agentId, { depth: "wording", model: MODEL, generate: hanging, resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	await waitUntil(() => startedCalls > 0, "room two: the first tidy call");
	const cancelled = cancelReviewRun(roomB.agentId, runB.runId);
	assert(cancelled.state === "cancelled", `cancel should end the run, got ${cancelled.state}`);
	await settle(roomB.agentId, runB.runId, "room two");
	assert(getReviewRun(roomB.agentId, runB.runId).state === "cancelled", "a cancelled run stays cancelled");
	assert(fs.readFileSync(roomB.l1bPath, "utf-8") === roomBBytes, "a cancelled run writes nothing at all");
	// A run that is over is no longer open: Save, a keep or the limit on its card says so, as for a run
	// the server no longer holds. Try again still answers "not ready", so that card watches the run and says it stopped.
	const refusal = (fn: () => unknown) => { try { fn(); return "none"; } catch (error) { return `${(error as { code?: string }).code} ${(error as { statusCode?: number }).statusCode}`; } };
	const overRefusals = [refusal(() => approveReviewRun(roomB.agentId, runB.runId)), refusal(() => keepReviewRunEntries(roomB.agentId, runB.runId, { keepIds: [] })), refusal(() => setReviewRunBudget(roomB.agentId, runB.runId, RAISED_BUDGET))];
	assert(overRefusals.every((answer) => answer === "review_run_unknown 404"), `Save, a keep and the limit on a cancelled run say it is no longer open, got ${JSON.stringify(overRefusals)}`);
	assert(refusal(() => resumeReviewRun(roomB.agentId, runB.runId, MODEL)) === "review_run_not_ready 409", `Try again on a cancelled run is not ready, so its card watches it, got ${refusal(() => resumeReviewRun(roomB.agentId, runB.runId, MODEL))}`);
	assert(!hasActiveReviewRun(roomB.agentId), "a cancelled run releases the room");

	// A room with nothing to tidy says so rather than starting a run.
	// A fresh room's scaffold carries two placeholder lines; truly empty means
	// the sections are there and hold nothing.
	const roomCRoom = createRoom("Review Empty Smoke Room");
	const roomC = roomCRoom.agentId;
	fs.writeFileSync(roomCRoom.l1bPath, ["<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${roomC}`, "- Lifecycle state: ready", "", "## Deep Memory", "", "<!-- entries: next=1 -->", "", "## Active Items", "", "## Recent Context", "", "No checkpointed sessions yet.", ""].join("\n"), { mode: 0o600 });
	assert(reviewRunStatus(roomC).available === false && /no notes to tidy/.test(String(reviewRunStatus(roomC).reason)), `a room with no notes should say so, got ${JSON.stringify(reviewRunStatus(roomC))}`);

	// =====================================================================
	// Room four: what the machine finds on its own — two notes that say one
	// thing under two topics with a wall of notes between them, and two
	// headings that look like one topic — reaches the tidy in one call each,
	// and the fold of one topic into another lands in the file.
	// =====================================================================
	const roomD = createRoom("Review Duplicates Smoke Room", memoryFixtureD);
	writePersistentRoomMaintenanceSettings(roomD.agentId, { memoryBudgetTokens: RAISED_BUDGET });
	const callsD: WorkerCall[] = [];
	const DUPLICATE_LINE = /^- (m-\d+) and (m-\d+) say the same thing: merge them into one note, or archive one of them as duplicate\.$/m;
	const generateD: ReviewRunGenerate = async (prompt) => {
		const notes = notesFromPrompt(prompt);
		const topics = [...new Set(notes.map((note) => note.topic))];
		callsD.push({ key: topics.join("|"), topics, attempt: 1, prompt });
		const duplicate = DUPLICATE_LINE.exec(prompt);
		if (duplicate) return reply("Two notes say one thing; the later one goes to the archive as a duplicate.", [{ op: "archive", id: duplicate[2], why: "duplicate" }]);
		if (prompt.includes("## Material: Topics That Look The Same")) {
			// The fold first, then a note of the folded topic worded better: after
			// the fold the note resolves by id wherever it now sits.
			return reply("Two headings are one subject; the smaller folds into the larger, and its one note is shorter.", [
				{ op: "merge_topics", from: FOLD_FROM, into: FOLD_INTO },
				{ op: "update", id: FOLD_FROM_NOTE, text: "- The feed's checksum is verified against the manifest; a mismatch stops the run." },
			]);
		}
		return reply("These notes are already as short as they can be.", []);
	};
	// A reply budget the wall topic alone exceeds, so without bonds the two
	// twins would land in two different calls.
	const smallWindow = { contextWindow: 400_000, maxOutputTokens: 1_000 };
	const startedD = startReviewRun(roomD.agentId, { depth: "tidy", model: MODEL, generate: generateD, resolveModelWindow: () => smallWindow, now: RUN_CLOCK });
	const runD = await settle(roomD.agentId, startedD.runId, "room four");
	assert(runD.state === "ready" && runD.leftAsIs.length === 0, `room four's run should end ready with every group accepted, got ${runD.state} ${JSON.stringify(runD.leftAsIs)}${runD.error ? ` with error ${JSON.stringify(runD.error)}` : ""}`);
	assert(runD.progress.groups >= 3, `the wall topic should have split this room into several calls, got ${JSON.stringify(runD.progress)}`);

	// Bonding: the twins' topics are one call, with the wall topic in a call of its own.
	const twinCall = callsD.find((call) => call.topics.includes("Commercial terms") && call.topics.includes("Delivery practice"));
	assert(twinCall, `the two topics holding the twins should reach one call, got ${JSON.stringify(callsD.map((call) => call.key))}`);
	assert(!twinCall!.topics.includes(WALL_TOPIC), `the wall topic rides in a call of its own, got ${JSON.stringify(twinCall!.topics)}`);
	assert(callsD.some((call) => call.topics.length === 1 && call.topics[0] === WALL_TOPIC), `the wall topic is a group of its own, got ${JSON.stringify(callsD.map((call) => call.key))}`);
	assert(twinCall!.prompt.includes("## Material: Notes That Say The Same Twice\n\n- m-0101 and m-0301 say the same thing: merge them into one note, or archive one of them as duplicate."), "the twins' call carries the machine's finding, one line per pair, in the words the spec fixed");
	assert(twinCall!.prompt.includes(`Every pair listed under "Notes That Say The Same Twice" is dealt with: merge them, or archive one as duplicate, or say in the narrative why both stay.`), "the twins' call asks for every pair to be dealt with");
	assert(callsD.filter((call) => call.prompt.includes("## Material: Notes That Say The Same Twice")).length === 1, "only the call holding the pair carries the finding");

	// Look-alike topics: one call, with the finding and the operation that folds them.
	const foldCall = callsD.find((call) => call.topics.includes(FOLD_INTO) && call.topics.includes(FOLD_FROM));
	assert(foldCall, `the two headings that look like one topic should reach one call, got ${JSON.stringify(callsD.map((call) => call.key))}`);
	assert(foldCall!.prompt.includes(`## Material: Topics That Look The Same\n\n- "${FOLD_INTO}" and "${FOLD_FROM}" look like one topic: fold the one with fewer notes into the other with merge_topics, unless they are two subjects after all.`), "the look-alike call carries the machine's finding in the words the spec fixed");
	assert(foldCall!.prompt.includes('"op":"merge_topics"'), "the tidy offers the fold operation");

	// The card's rows.
	const duplicateRow = runD.changes.find((change) => change.kind === "archived" && change.id === "m-0301");
	assert(duplicateRow?.why === "duplicate", `the later twin leaves as a duplicate, got ${JSON.stringify(duplicateRow)}`);
	assert(JSON.stringify(duplicateRow?.duplicateOf) === JSON.stringify({ id: "m-0101", topic: "Commercial terms" }), `a note archived as a machine-found duplicate names the note that already says it and its topic, got ${JSON.stringify(duplicateRow?.duplicateOf)}`);
	assert(runD.changes.filter((change) => change.kind === "archived" && change.id !== "m-0301").every((change) => change.duplicateOf === undefined), "no other row names a duplicate partner");
	const foldedRow = runD.changes.find((change) => change.kind === "topic_folded");
	assert(foldedRow && foldedRow.id === FOLD_FROM_NOTE && foldedRow.section === "Deep Memory" && foldedRow.topic === FOLD_INTO && foldedRow.before === FOLD_FROM && foldedRow.after === FOLD_INTO && foldedRow.notesMoved === 1, `a fold is one row naming the first note moved, the topic folded and the topic it went into, got ${JSON.stringify(foldedRow)}`);
	const wordedRow = runD.changes.find((change) => change.kind === "shortened" && change.id === FOLD_FROM_NOTE);
	assert(wordedRow?.topic === FOLD_INTO, `a note of the folded topic worded better in the same reply still applies, under the topic it now sits in, got ${JSON.stringify(wordedRow)}`);

	// The write: no empty heading, the note moved with its pin, the twin in the archive.
	const approvedD = approveReviewRun(roomD.agentId, runD.runId, APPROVED_AT);
	assert(approvedD.topicsTidied === 2 && approvedD.notesChanged === 3, `the saved screen counts the folded-into topic once, got ${JSON.stringify({ topicsTidied: approvedD.topicsTidied, notesChanged: approvedD.notesChanged })}`);
	const writtenD = fs.readFileSync(roomD.l1bPath, "utf-8");
	assert(!writtenD.includes(`### ${FOLD_FROM}`), "the folded heading is gone from the file");
	const deepD = writtenD.slice(writtenD.indexOf("## Deep Memory"), writtenD.indexOf("## Active Items"));
	for (const block of deepD.split(/^### /m).slice(1)) assert(block.includes("<!-- e:"), `no heading is left empty by the fold, and "${block.split("\n")[0]}" is`);
	const intoBlock = deepD.slice(deepD.indexOf(`### ${FOLD_INTO}\n`));
	const intoOnly = intoBlock.slice(0, intoBlock.indexOf("\n### ") > 0 ? intoBlock.indexOf("\n### ") : intoBlock.length);
	assert(intoOnly.includes(`id=${FOLD_FROM_NOTE} `) && /pinned=true/.test(intoOnly.slice(intoOnly.indexOf(`id=${FOLD_FROM_NOTE} `))) && intoOnly.includes("a mismatch stops the run."), `the moved note sits under the topic it was folded into, pin and new words intact, got ${JSON.stringify(intoOnly.slice(-400))}`);
	assert(intoOnly.indexOf("id=m-0402 ") < intoOnly.indexOf(`id=${FOLD_FROM_NOTE} `), "the moved note is appended after the notes the topic already had");
	assert(!writtenD.includes("usual escalation route") && writtenD.includes(TWIN_A), "the later twin left the core and the earlier one stayed");
	assert(readArchive(roomD.agentId).some((row) => row.id === "m-0301" && row.why === "duplicate"), "the twin is in the archive as a duplicate");

	resetReviewRunsForTests();

	// =====================================================================
	// Room five: two notes that share their words but not their date, under
	// two topics with the wall between them, reach one call as a pair that
	// DISAGREES, never as twins. The scripted worker first archives the older
	// member as a duplicate, which the memory refuses in its own words; on
	// the retry it merges the two keeping the newer text, and the merged row,
	// the record and History all say which value replaced which and why. A
	// true pair of twins elsewhere in the room is still archived as one.
	// =====================================================================
	const DISAGREE_HEADING = "## Material: Notes That Disagree";
	const CONFLICT_LINE = `m-0101 (as of 2 Jun) says "The Nordwind maintenance contract renews automatically on 1 June."; m-0301 (as of 14 Sep) says "The Nordwind maintenance contract renews automatically on 1 July.": the newer date decides; merge them keeping the newer text, or say in the narrative why both stay`;
	const CONFLICT_RULE = `Every pair listed under "Notes That Disagree" is dealt with: merge them keeping the newer text, or say in the narrative why both stay.`;
	const ARCHIVE_AS_DUPLICATE_REFUSAL = `op 1 (archive): m-0101 and m-0301 disagree, they are not twins; merge them keeping the newer text, or leave both`;
	const KEEPS_OLDER_REFUSAL = `op 1 (merge): the merged text keeps 1 June, but m-0301 (as of 14 Sep) is newer; keep 1 July or say why in the narrative`;
	const CONFLICT_REASON = "1 July (as of 14 Sep) replaces 1 June (as of 2 Jun); the newer date decides";
	/** A worker for this fixture: the disagreeing pair's call is answered by `first` once and by the resolving merge on the retry; twins are archived as before. */
	function disagreeWorker(calls: WorkerCall[], first: unknown): ReviewRunGenerate {
		return async (prompt) => {
			const notes = notesFromPrompt(prompt);
			const topics = [...new Set(notes.map((note) => note.topic))];
			const key = topics.join("|");
			const attempt = calls.filter((call) => call.key === key).length + 1;
			calls.push({ key, topics, attempt, prompt });
			// The twins may ride in the same call as the pair that disagrees, so
			// their archive rides along with whatever the pair's answer is.
			const duplicate = DUPLICATE_LINE.exec(prompt);
			const twins = duplicate ? [{ op: "archive", id: duplicate[2], why: "duplicate" }] : [];
			if (prompt.includes(DISAGREE_HEADING)) {
				if (attempt === 1) return reply("Two notes say one thing; the older one goes.", [first, ...twins]);
				return reply("The two notes disagree on the date; the newer one stands.", [{ op: "merge", ids: ["m-0301", "m-0101"], text: CONFLICT_NEW }, ...twins]);
			}
			if (duplicate) return reply("Two notes say one thing; the later one goes to the archive as a duplicate.", twins);
			return reply("These notes are already as short as they can be.", []);
		};
	}
	const roomE = createRoom("Review Disagree Smoke Room", memoryFixtureE);
	writePersistentRoomMaintenanceSettings(roomE.agentId, { memoryBudgetTokens: RAISED_BUDGET });
	const callsE: WorkerCall[] = [];
	const startedE = startReviewRun(roomE.agentId, { depth: "tidy", model: MODEL, generate: disagreeWorker(callsE, { op: "archive", id: "m-0101", why: "duplicate" }), resolveModelWindow: () => smallWindow, now: RUN_CLOCK });
	const runE = await settle(roomE.agentId, startedE.runId, "room five");
	assert(runE.state === "ready" && runE.leftAsIs.length === 0, `room five's run should end ready with every group accepted, got ${runE.state} ${JSON.stringify(runE.leftAsIs)}${runE.error ? ` with error ${JSON.stringify(runE.error)}` : ""}`);

	// Bonding and the prompt: the pair's two topics are one call across the wall, asked twice, and the pair is never listed as twins.
	const disagreeCallsE = callsE.filter((call) => call.prompt.includes(DISAGREE_HEADING));
	assert(disagreeCallsE.length === 2 && disagreeCallsE[0].topics.includes("Commercial terms") && disagreeCallsE[0].topics.includes("Delivery practice") && !disagreeCallsE[0].topics.includes(WALL_TOPIC), `the two topics holding the disagreeing pair reach one call without the wall, and that call is asked twice, got ${JSON.stringify(callsE.map((call) => `${call.key}#${call.attempt}`))}`);
	assert(disagreeCallsE[0].prompt.includes(`${DISAGREE_HEADING}\n\n- ${CONFLICT_LINE}`), `the call carries the pair as one line with both days and both first lines, in the words the spec fixed, got ${JSON.stringify(disagreeCallsE[0].prompt.split(DISAGREE_HEADING)[1]?.slice(0, 400))}`);
	assert(disagreeCallsE[0].prompt.includes(CONFLICT_RULE), "the call asks for every disagreeing pair to be dealt with");
	assert(!disagreeCallsE[0].prompt.includes("m-0101 and m-0301 say the same thing"), "a disagreeing pair is never listed as saying the same thing");
	assert(callsE.filter((call) => call.prompt.includes(DISAGREE_HEADING) && call.attempt === 1).length === 1, "only the call holding the pair carries the finding");
	assert(/## Retry Notice/.test(disagreeCallsE[1].prompt) && disagreeCallsE[1].prompt.includes(ARCHIVE_AS_DUPLICATE_REFUSAL), `the retry names the refusal of the archive-as-duplicate in the words the memory refuses by, got ${JSON.stringify(disagreeCallsE[1].prompt.split("## Retry Notice")[1]?.slice(0, 400))}`);

	// The card's rows.
	const resolvedRowE = runE.changes.find((change) => change.kind === "merged" && change.id === "m-0301");
	assert(resolvedRowE?.reason === CONFLICT_REASON && JSON.stringify(resolvedRowE.conflictWith) === JSON.stringify({ id: "m-0101", topic: "Commercial terms" }), `the merged row says which value replaced which and names the member that left with its topic, got ${JSON.stringify(resolvedRowE)}`);
	assert(runE.changes.filter((change) => change.id !== "m-0301").every((change) => change.reason === undefined && change.conflictWith === undefined), `no other row carries a reason or a partner, got ${JSON.stringify(runE.changes.filter((change) => change.reason || change.conflictWith))}`);
	const twinRowE = runE.changes.find((change) => change.kind === "archived" && change.id === "m-0402");
	assert(twinRowE?.why === "duplicate" && JSON.stringify(twinRowE.duplicateOf) === JSON.stringify({ id: "m-0401", topic: TWINS_TOPIC }), `the true twins elsewhere are still archived as a duplicate naming the other twin, got ${JSON.stringify(twinRowE)}`);

	// The write, the record and History.
	const approvedE = approveReviewRun(roomE.agentId, runE.runId, APPROVED_AT);
	const writtenE = fs.readFileSync(roomE.l1bPath, "utf-8");
	assert(writtenE.includes(CONFLICT_NEW) && !writtenE.includes(CONFLICT_OLD), "the newer text stands in the file and the older is gone from it");
	const archiveE = readArchive(roomE.agentId);
	assert(archiveE.some((row) => row.id === "m-0101" && row.why === "superseded") && !archiveE.some((row) => row.id === "m-0101" && row.why === "duplicate"), `the older member is in the archive as superseded, never as a duplicate, got ${JSON.stringify(archiveE.map((row) => `${row.id}:${row.why}`))}`);
	const recordE = JSON.parse(fs.readFileSync(path.join(root, roomE.agentId, "events", "review", `${approvedE.reviewId}.json`), "utf-8"));
	const recordedMergeE = recordE.run.changes.find((change: any) => change.kind === "merged" && change.id === "m-0301");
	assert(recordedMergeE?.reason === CONFLICT_REASON && JSON.stringify(recordedMergeE.conflictWith) === JSON.stringify({ id: "m-0101", topic: "Commercial terms" }), `the record's merged row carries the reason and the member that left, got ${JSON.stringify(recordedMergeE)}`);
	const recordedLeftE = recordE.run.archived.find((row: any) => row.id === "m-0101");
	assert(recordedLeftE?.why === "superseded" && recordedLeftE.reason === CONFLICT_REASON, `the record's archived row for the member that left carries why and the same reason, got ${JSON.stringify(recordedLeftE)}`);
	assert(recordE.run.archived.filter((row: any) => row.id !== "m-0101" && row.why !== "budget").every((row: any) => row.reason === undefined), `no other row the tidy set aside carries a reason, got ${JSON.stringify(recordE.run.archived.filter((row: any) => row.reason))}`);
	const diffE = readMemoryEventDiff(roomE.agentId, "review", approvedE.reviewId);
	assert(diffE, "History can read this save's change view");
	const historyRowE = diffE!.topics.flatMap((topic) => topic.changes).find((row) => row.id === "m-0101");
	assert(historyRowE?.change === "archived" && historyRowE.why === "superseded" && historyRowE.reason === CONFLICT_REASON, `History shows the member that left as archived, superseded, with the reason the record carries, got ${JSON.stringify(historyRowE)}`);
	resetReviewRunsForTests();

	// Room six: the same room, where the first answer merges the pair keeping
	// the OLDER value; the memory refuses that too, in its own words, and the
	// retry's merge keeping the newer text is accepted.
	const roomF = createRoom("Review Disagree Older Value Smoke Room", memoryFixtureE);
	writePersistentRoomMaintenanceSettings(roomF.agentId, { memoryBudgetTokens: RAISED_BUDGET });
	const callsF: WorkerCall[] = [];
	const startedF = startReviewRun(roomF.agentId, { depth: "tidy", model: MODEL, generate: disagreeWorker(callsF, { op: "merge", ids: ["m-0301", "m-0101"], text: CONFLICT_OLD }), resolveModelWindow: () => smallWindow, now: RUN_CLOCK });
	const runF = await settle(roomF.agentId, startedF.runId, "room six");
	assert(runF.state === "ready" && runF.leftAsIs.length === 0, `room six's run should end ready with every group accepted, got ${runF.state} ${JSON.stringify(runF.leftAsIs)}${runF.error ? ` with error ${JSON.stringify(runF.error)}` : ""}`);
	const disagreeCallsF = callsF.filter((call) => call.prompt.includes(DISAGREE_HEADING));
	assert(disagreeCallsF.length === 2 && /## Retry Notice/.test(disagreeCallsF[1].prompt) && disagreeCallsF[1].prompt.includes(KEEPS_OLDER_REFUSAL), `the retry names the refusal of the merge that kept the older value in the words the memory refuses by, got ${JSON.stringify(disagreeCallsF[1]?.prompt.split("## Retry Notice")[1]?.slice(0, 400))}`);
	assert(runF.changes.find((change) => change.kind === "merged" && change.id === "m-0301")?.reason === CONFLICT_REASON, "the accepted merge on the retry carries the reason like any other");
	assert(fs.readFileSync(roomF.l1bPath, "utf-8").includes(CONFLICT_OLD), "nothing is written before an approval, whatever was refused");
	resetReviewRunsForTests();

	// Room U: the tidy is told every note waiting in Unsorted, a summary, tried
	// or not, and any other note alike.
	const roomU = createRoom("Review Unsorted Room", (agentId) => [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Last checkpoint: none", "",
		"## Deep Memory", "", "<!-- entries: next=900 -->", "",
		"### Unsorted", "",
		"<!-- e: id=m-0501 kind=fact saved=2026-06-01 summary=true -->", "- A call about pricing", "  - The rate holds for the year.", "",
		"<!-- e: id=m-0502 kind=fact saved=2026-06-01 pinned=true -->", "- **must-keep** The legal contact is Dana.", "",
		"## Active Items", "", "## Recent Context", "",
	].join("\n"));
	const promptsU: string[] = [];
	const startedU = startReviewRun(roomU.agentId, { depth: "wording", model: MODEL, topics: ["Unsorted"], generate: async (prompt) => { promptsU.push(prompt); return reply("Nothing to tidy.", []); }, resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	await settle(roomU.agentId, startedU.runId, "room unsorted");
	const unsortedLine = promptsU[0]?.split("## Material: Notes Waiting In Unsorted\n\n")[1]?.split("\n")[0];
	assert(unsortedLine === "- m-0501, m-0502: each waits for a topic. File each under its topic with move, or merge it into the note that says the same.", `the tidy lists every note in Unsorted, got ${JSON.stringify(unsortedLine)}`);
	cancelReviewRun(roomU.agentId, startedU.runId, new Date(`${RUN_DAY}T09:01:00.000Z`));
	resetReviewRunsForTests();

	// What the person asked to move to the archive and the run did not: the card says so, never listing it as done.
	// A line names its note by id, or by its quoted words (the start of the note, or its words before the colon).
	const roomAsk = createRoom("Review Asked Archive Room", (agentId) => [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Last checkpoint: none", "",
		"## Deep Memory", "", "<!-- entries: next=900 -->", "",
		"### Ways of working", "",
		"<!-- e: id=m-0601 kind=practice saved=2026-06-01 -->", "- Set up a shared calendar for the release dates.", "",
		"<!-- e: id=m-0604 kind=practice saved=2026-06-01 -->", "- Release notes go out on Fridays.", "",
		"## Active Items", "",
		"<!-- e: id=m-0602 kind=item saved=2026-06-01 status=open -->", "- Get to know Synthetic User: current projects, priorities, and how they prefer to work.", "",
		"<!-- e: id=m-0603 kind=item saved=2026-06-01 status=open -->", "- Book the venue in Lueneburg.", "",
		"## Recent Context", "",
	].join("\n"));
	const askedRemove = [
		"Ways of working: \"Set up a shared calendar for the release dates\" [m-0601] - the calendar has been set up",
		"Active Items: \"Get to know Synthetic User\u2026\" - you asked to close it",
		"Active Items: \"Book the venue in Lueneburg\" [m-0603]",
		"Anything about the old office",
	];
	const startedAsk = startReviewRun(roomAsk.agentId, { depth: "tidy", model: MODEL, guidance: { keepAsIs: [], shorten: [], remove: askedRemove, answers: [], instructions: [], topics: [] }, generate: async () => reply("Archived the calendar note.", [{ op: "archive", id: "m-0601", why: "finished" }]), resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	const runAsk = await settle(roomAsk.agentId, startedAsk.runId, "room asked archive");
	assert(runAsk.state === "ready", `the asked-archive run ends ready, got ${runAsk.state} ${runAsk.error ?? ""}`);
	assert(JSON.stringify(runAsk.removeNotDone) === JSON.stringify([askedRemove[1], askedRemove[2]]), `the card names the two requests the run did not carry out, and claims nothing for a line that names no note, got ${JSON.stringify(runAsk.removeNotDone)}`);
	cancelReviewRun(roomAsk.agentId, startedAsk.runId, new Date(`${RUN_DAY}T09:01:00.000Z`));
	resetReviewRunsForTests();

	// The scaffold's starter goal held without a marker: Review reads it as a note with an id, so it can archive it,
	// and a quoted request no note matches is named as not done.
	const roomStarter = createRoom("Review Starter Goal Room", (agentId) => [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Last checkpoint: none", "",
		"## Deep Memory", "", "<!-- entries: next=900 -->", "",
		"### Ways of working", "",
		"<!-- e: id=m-0601 kind=practice saved=2026-06-01 -->", "- Release notes go out on Fridays.", "",
		"## Active Items", "",
		"- Get to know Synthetic User: current projects, priorities, and how they prefer to work.", "",
		"<!-- e: id=m-0603 kind=item saved=2026-06-01 status=open -->", "- Book the venue in Lueneburg.", "",
		"## Recent Context", "",
	].join("\n"));
	const starterRemove = ["Open items: \"Get to know Synthetic User: current projects, priorities, and how they prefer to work.\" - you said it is finished.", "Ways of working: \"Plan the old office move\" - it is done."];
	let starterId = "";
	const startedStarter = startReviewRun(roomStarter.agentId, { depth: "tidy", model: MODEL, guidance: { keepAsIs: [], shorten: [], remove: starterRemove, answers: [], instructions: [], topics: [] }, generate: async (prompt: string) => {
		starterId = /\[(m-\d{4})[^\]]*\] Get to know Synthetic User/.exec(prompt)?.[1] ?? starterId;
		return starterId ? reply("Closed the starter goal.", [{ op: "archive", id: starterId, why: "finished" }]) : reply("Nothing to do.", []);
	}, resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	const runStarter = await settle(roomStarter.agentId, startedStarter.runId, "room starter goal");
	assert(runStarter.state === "ready" && starterId, `Review reads the unmarked starter goal with an id, got ${runStarter.state} ${starterId}`);
	// A line that names no note (a paraphrase the model may still have acted on) claims nothing either way: the card lists it in its own words.
	const { reviewRunGuidanceSummary } = await import("../../web-ui/src/memory-v2-copy.js");
	const starterCard = reviewRunGuidanceSummary(runStarter as any);
	assert(JSON.stringify(runStarter.removeNotDone ?? []) === "[]" && starterCard?.removeNotDone.length === 0 && starterCard?.remove.includes("Ways of working: \"Plan the old office move\" - it is done."), `the starter goal is archived, and a line naming no note is listed as said, never as not done, got ${JSON.stringify(starterCard)}`);
	approveReviewRun(roomStarter.agentId, startedStarter.runId, new Date(`${RUN_DAY}T09:01:00.000Z`));
	assert(!fs.readFileSync(roomStarter.l1bPath, "utf-8").includes("- Get to know Synthetic User"), "after Save the room no longer reads the starter goal");
	resetReviewRunsForTests();

	// Her card edits decide whose a note is by its words: words she puts back as memory holds them leave the note where
	// they came from, even after an edit in between; new words make it hers.
	const roomBack = createRoom("Review Words Back Room", (agentId) => [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Last checkpoint: none", "",
		"## Deep Memory", "", "<!-- entries: next=900 -->", "",
		"### Ways of working", "",
		"<!-- e: id=m-0601 kind=practice saved=2026-06-01 learned=2026-06-01 origin=chat -->", "- Release notes go out on Fridays.", "",
		"<!-- e: id=m-0604 kind=practice saved=2026-06-01 learned=2026-06-01 origin=web source=docs.example -->", "- Status calls are held on Mondays at nine.", "",
		"## Active Items", "",
		"## Recent Context", "",
	].join("\n"));
	const startedBack = startReviewRun(roomBack.agentId, { depth: "wording", model: MODEL, generate: async () => reply("Shortened two notes.", [{ op: "update", id: "m-0601", text: "- Release notes: Fridays." }, { op: "update", id: "m-0604", text: "- Status calls: Mondays, nine." }]), resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	const runBack = await settle(roomBack.agentId, startedBack.runId, "room words back");
	assert(runBack.state === "ready" && runBack.changes.filter((change) => change.kind === "shortened").length === 2, `the review shortens both notes, got ${runBack.state} ${JSON.stringify(runBack.changes.map((change) => `${change.kind}:${change.id}`))}`);
	editReviewRunEntry(roomBack.agentId, startedBack.runId, "m-0601", "Release notes go out on Thursdays.");
	editReviewRunEntry(roomBack.agentId, startedBack.runId, "m-0601", "Release notes go out on Fridays.");
	editReviewRunEntry(roomBack.agentId, startedBack.runId, "m-0604", "Status calls are held on Tuesdays at nine.");
	approveReviewRun(roomBack.agentId, startedBack.runId, new Date(`${RUN_DAY}T09:01:00.000Z`));
	const notesBack = parseMemoryDocument(fs.readFileSync(roomBack.l1bPath, "utf-8")).topics.flatMap((topic) => topic.entries);
	const putBack = notesBack.find((entry) => entry.id === "m-0601");
	const reworded = notesBack.find((entry) => entry.id === "m-0604");
	assert(putBack?.text === "- Release notes go out on Fridays." && putBack.origin === "chat", `words she put back as they were stay from the chat, after an edit in between, got ${JSON.stringify(putBack)}`);
	assert(reworded?.text === "- Status calls are held on Tuesdays at nine." && reworded.origin === "you" && reworded.source === undefined, `her new words make the note hers, got ${JSON.stringify(reworded)}`);
	resetReviewRunsForTests();

	// A merge keeps a note hers when a member was; her card Save on the survivor's own words keeps what the merge made.
	const SAME = "- The venue holds two hundred guests.";
	const roomMergeBack = createRoom("Review Merge Words Back Room", (agentId) => [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Last checkpoint: none", "",
		"## Deep Memory", "", "<!-- entries: next=900 -->", "",
		"### Venue", "",
		"<!-- e: id=m-0701 kind=fact saved=2026-06-01 learned=2026-06-01 origin=email source=\"Venue Office\" parts=\"pi_1:a1b2c3d4..e5f6a7b8\" -->", SAME, "",
		"<!-- e: id=m-0702 kind=fact saved=2026-06-02 learned=2026-06-02 origin=you -->", SAME, "",
		"## Active Items", "",
		"## Recent Context", "",
	].join("\n"));
	const startedMergeBack = startReviewRun(roomMergeBack.agentId, { depth: "tidy", model: MODEL, generate: async () => reply("Merged the twin notes.", [{ op: "merge", ids: ["m-0701", "m-0702"], text: SAME }]), resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	const runMergeBack = await settle(roomMergeBack.agentId, startedMergeBack.runId, "room merge words back");
	assert(runMergeBack.state === "ready" && runMergeBack.changes.some((change) => change.kind === "merged" && change.id === "m-0701"), `the review merges the two notes, got ${runMergeBack.state} ${runMergeBack.error ?? ""} ${JSON.stringify(runMergeBack.changes.map((change) => `${change.kind}:${change.id}`))}`);
	editReviewRunEntry(roomMergeBack.agentId, startedMergeBack.runId, "m-0701", SAME.slice(2));
	approveReviewRun(roomMergeBack.agentId, startedMergeBack.runId, new Date(`${RUN_DAY}T09:01:00.000Z`));
	const merged = parseMemoryDocument(fs.readFileSync(roomMergeBack.l1bPath, "utf-8")).topics.flatMap((topic) => topic.entries).find((entry) => entry.id === "m-0701");
	assert(merged?.text === SAME && merged.origin === "you" && merged.source === undefined && merged.learned === "2026-06-02" && merged.parts === "pi_1:a1b2c3d4..e5f6a7b8", `the survivor's words typed back keep what the merge made: hers, every member's parts, the newest day, got ${JSON.stringify(merged)}`);
	resetReviewRunsForTests();

	// A file with no note ids yet gets them in memory for the run: the words typed back are still found as memory holds them.
	const roomNoIds = createRoom("Review No Ids Words Back Room", (agentId) => [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Last checkpoint: none", "",
		"## Deep Memory", "",
		"### Ways of working", "",
		"- Invoices are checked by two people.", "",
		"## Active Items", "",
		"## Recent Context", "",
	].join("\n"));
	let noIdsId = "";
	const startedNoIds = startReviewRun(roomNoIds.agentId, { depth: "wording", model: MODEL, generate: async (prompt: string) => {
		noIdsId = /\[(m-\d{4})[^\]]*\] Invoices are checked/.exec(prompt)?.[1] ?? noIdsId;
		return noIdsId ? reply("Shortened it.", [{ op: "update", id: noIdsId, text: "- Two people check invoices." }]) : reply("Nothing to do.", []);
	}, resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	const runNoIds = await settle(roomNoIds.agentId, startedNoIds.runId, "room no ids words back");
	assert(runNoIds.state === "ready" && runNoIds.migration?.pending === true && runNoIds.changes.some((change) => change.kind === "shortened" && change.id === noIdsId), `the review of a file with no ids shortens its note, got ${runNoIds.state} ${noIdsId} ${JSON.stringify(runNoIds.changes.map((change) => `${change.kind}:${change.id}`))}`);
	editReviewRunEntry(roomNoIds.agentId, startedNoIds.runId, noIdsId, "Invoices are checked by two people.");
	approveReviewRun(roomNoIds.agentId, startedNoIds.runId, new Date(`${RUN_DAY}T09:01:00.000Z`));
	const noIdsNote = parseMemoryDocument(fs.readFileSync(roomNoIds.l1bPath, "utf-8")).topics.flatMap((topic) => topic.entries).find((entry) => entry.text.includes("Invoices are checked by two people."));
	assert(noIdsNote && noIdsNote.origin === undefined, `the words typed back in a file with no ids yet stay as memory held them, never hers, got ${JSON.stringify(noIdsNote)}`);
	resetReviewRunsForTests();

	// =====================================================================
	// Room rebase: a Remember while the card is open does not stale the save.
	// =====================================================================
	// A tidy never touches Recent Context, so a conversation remembered while
	// its card was open is absorbed at approve: the write takes the file's
	// Recent Context and Chronos with the run's own notes, names the
	// conversation, and undo puts back the file as the Remember left it.
	resetReviewRunsForTests();
	const roomR = createRoom("Review Rebase Room");
	const startedR = startReviewRun(roomR.agentId, { depth: "wording", model: MODEL, generate, resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	const runR = await settle(roomR.agentId, startedR.runId, "room rebase");
	assert(runR.state === "ready", `the rebase room's run should end ready, got ${runR.state}${runR.error ? ` with error ${JSON.stringify(runR.error)}` : ""}`);
	const rcIdsIn = (text: string) => [...text.matchAll(/^###\s+(RC-\d+)\s*\|/gm)].map((m) => m[1]);
	const beforeRememberR = fs.readFileSync(roomR.l1bPath, "utf-8");
	const MEANWHILE_R = "TIDY-REMEMBERED-MEANWHILE";
	const rememberedR = rememberMeanwhile(roomR.agentId, MEANWHILE_R, new Date(`${RUN_DAY}T09:03:00.000Z`));
	const afterRememberR = fs.readFileSync(roomR.l1bPath, "utf-8");
	const newIdsR = rcIdsIn(afterRememberR).filter((id) => !rcIdsIn(beforeRememberR).includes(id));
	assert(newIdsR.length === 1 && afterRememberR.includes(MEANWHILE_R), `the Remember appended one conversation while the tidy was open, got ${JSON.stringify(newIdsR)}`);
	const approvedR = approveReviewRun(roomR.agentId, startedR.runId, APPROVED_AT);
	assert(JSON.stringify(approvedR.rebasedOnto) === JSON.stringify(newIdsR), `the approval names the conversation remembered meanwhile, got ${JSON.stringify(approvedR.rebasedOnto)}`);
	const writtenR = fs.readFileSync(roomR.l1bPath, "utf-8");
	assert(writtenR.includes(MEANWHILE_R) && JSON.stringify(rcIdsIn(writtenR)) === JSON.stringify(rcIdsIn(afterRememberR)), "the written file keeps every remembered conversation, the new one included");
	assert(new RegExp(`^- Last checkpoint: ${rememberedR.checkpointId}$`, "m").test(writtenR) && new RegExp(`^- Last structural review: ${approvedR.reviewId}$|^- Last review: ${approvedR.reviewId}$`, "m").test(writtenR) || writtenR.includes(approvedR.reviewId), "Chronos keeps the Remember's stamp and takes the tidy's beside it");
	const undoneR = undoMemorySave(roomR.agentId, approvedR.saveId, new Date(`${RUN_DAY}T09:10:00.000Z`));
	assert(undoneR.undone.saveId === approvedR.saveId, "the undo names the rebased save");
	assert(fs.readFileSync(roomR.l1bPath, "utf-8") === afterRememberR, "undo puts back the file as the Remember left it, byte for byte");
	// Any other change: on the desktop the save goes note by note, and the change the tidy made to a note edited by hand
	// under a Remember waits for her, with her words kept.
	resetReviewRunsForTests();
	// It reads memory after the Undo above, so that Undo is not a change made while it ran.
	const startedR2 = startReviewRun(roomR.agentId, { depth: "wording", model: MODEL, generate, resolveModelWindow: () => MODEL_WINDOW, now: () => new Date(`${RUN_DAY}T09:11:00.000Z`) });
	const runR2 = await settle(roomR.agentId, startedR2.runId, "room rebase, second run");
	const HAND_R = "Edited by hand: ";
	fs.writeFileSync(roomR.l1bPath, fs.readFileSync(roomR.l1bPath, "utf-8").replace(/^- (?=[^\n]*\.$)/m, `- ${HAND_R}`), { mode: 0o600 });
	rememberMeanwhile(roomR.agentId, "TIDY-REMEMBERED-AGAIN", new Date(`${RUN_DAY}T09:12:00.000Z`));
	const noteTextR2 = (id: string) => findEntryLocation(loadMemoryDocument(roomR.agentId, { migrate: false }).doc, id)?.entry.text;
	const textsBeforeR2 = new Map(runR2.changes.map((change) => [change.id, noteTextR2(change.id)]));
	const approvedR2 = approveReviewRun(roomR.agentId, startedR2.runId, new Date(`${RUN_DAY}T09:13:00.000Z`));
	const writtenR2 = fs.readFileSync(roomR.l1bPath, "utf-8");
	const heldR2 = approvedR2.held ?? [];
	assert(heldR2.length === 1 && heldR2[0].hers?.entry.text.includes(HAND_R) && heldR2[0].run !== null && !heldR2[0].run.entry.text.includes(HAND_R), `the tidy's change to the note edited by hand waits with both versions, got ${JSON.stringify(heldR2.map((change) => [change.noteId, change.why]))}`);
	assert(writtenR2.includes(HAND_R) && writtenR2.includes("TIDY-REMEMBERED-AGAIN"), "her words stay, and so does the conversation remembered meanwhile");
	const otherR2 = runR2.changes.filter((change) => change.id !== heldR2[0].noteId);
	assert(approvedR2.saveId && otherR2.length > 0 && otherR2.every((change) => noteTextR2(change.id) !== textsBeforeR2.get(change.id)), "every other change saves, under one save with its id");
	assert(approvedR2.notesChanged === otherR2.length, `the saved screen counts the notes that changed, not the one waiting for her, got ${approvedR2.notesChanged} of ${runR2.changes.length}`);
	const historyR2 = buildRoomMemoryHistory(roomR.agentId).find((event) => event.kind === "review" && event.id === approvedR2.saveId);
	assert(historyR2?.notesChanged === otherR2.length, `History counts the notes that changed, not the one waiting for her, got ${historyR2?.notesChanged} of ${runR2.changes.length}`);
	resetReviewRunsForTests();

	// A merge saves whole or waits whole: when she changed one of its notes after the review read memory, no note of the
	// merge leaves memory and the merged words wait with hers. Her change elsewhere leaves the merge to save whole.
	const TWIN = "- The client portal closes for upkeep on Sundays.";
	const MERGED = "- The client portal closes for upkeep every Sunday.";
	const HER_WORDS = "- The client portal closes for upkeep on Saturdays now.";
	const mergeRoom = (name: string) => createRoom(name, (agentId) => [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Last checkpoint: none", "",
		"## Deep Memory", "", "<!-- entries: next=900 -->", "",
		"### Client portal", "",
		"<!-- e: id=m-0801 kind=fact saved=2026-06-01 learned=2026-06-01 origin=chat -->", TWIN, "",
		"<!-- e: id=m-0802 kind=fact saved=2026-06-02 learned=2026-06-02 origin=chat -->", TWIN, "",
		"<!-- e: id=m-0803 kind=fact saved=2026-06-03 learned=2026-06-03 origin=chat -->", "- Portal accounts are issued by the service desk.", "",
		"## Active Items", "",
		"## Recent Context", "",
	].join("\n"));
	const notesOf = (agentId: string) => loadMemoryDocument(agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries);
	for (const [label, edited] of [["survivor", "m-0801"], ["member", "m-0802"], ["note beside it", "m-0803"]] as const) {
		const room = mergeRoom(`Review Merge Held ${label} Room`);
		const started = startReviewRun(room.agentId, { depth: "tidy", model: MODEL, generate: async () => reply("Merged the twin notes.", [{ op: "merge", ids: ["m-0801", "m-0802"], text: MERGED }]), resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
		const ran = await settle(room.agentId, started.runId, `room merge, her edit on the ${label}`);
		assert(ran.state === "ready" && ran.changes.some((change) => change.kind === "merged" && change.id === "m-0801"), `the review merges the twins, got ${ran.state} ${JSON.stringify(ran.changes.map((change) => `${change.kind}:${change.id}`))}`);
		const load = loadMemoryDocument(room.agentId);
		writeMemoryDocument(room.agentId, applyUserEdit(load.doc, { op: "edit", id: edited, text: HER_WORDS }).doc, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: edited });
		const approved = approveReviewRun(room.agentId, started.runId, new Date(`${RUN_DAY}T09:05:00.000Z`));
		const notes = notesOf(room.agentId);
		const archivedIds = readArchive(room.agentId).map((row) => row.id);
		const heldIds = (approved.held ?? []).map((change) => change.noteId);
		if (edited === "m-0803") {
			assert(!notes.some((entry) => entry.id === "m-0802") && archivedIds.includes("m-0802") && notes.find((entry) => entry.id === "m-0801")?.text === MERGED && heldIds.length === 0, `her change beside the merge leaves the merge to save whole, got notes ${JSON.stringify(notes.map((entry) => entry.id))}, archive ${JSON.stringify(archivedIds)}, held ${JSON.stringify(heldIds)}`);
		} else {
			assert(notes.some((entry) => entry.id === "m-0801") && notes.some((entry) => entry.id === "m-0802") && !archivedIds.includes("m-0802"), `her edit on the merge's ${label} keeps every note of the merge in memory, got notes ${JSON.stringify(notes.map((entry) => entry.id))}, archive ${JSON.stringify(archivedIds)}`);
			assert(notes.find((entry) => entry.id === edited)?.text === HER_WORDS && heldIds.includes(edited), `her words stay on the ${label} and its change waits for her, got held ${JSON.stringify(heldIds)}`);
			assert(!notes.some((entry) => entry.text === MERGED), `the merged words wait with hers, not saved by themselves, got ${JSON.stringify(notes.map((entry) => [entry.id, entry.text]))}`);
			assert(approved.notesChanged === 0, `the saved screen counts no merge while one of its notes waits, got ${approved.notesChanged}`);
			const other = edited === "m-0801" ? "m-0802" : "m-0801";
			const together = approved.held!.find((change) => change.noteId === edited)?.together ?? [];
			assert(together.length === 1 && together[0].noteId === other && (other === "m-0801" ? together[0].run?.entry.text === MERGED : together[0].run === null && together[0].hers?.entry.text === TWIN), `the card shows the merge's other note with the change, as the review leaves it, got ${JSON.stringify(together)}`);
			// Her pick answers the whole merge: "Use Review's" on either note lands the merged words and takes the other
			// note out, in one save; "Keep yours" leaves both notes as they are. Nothing of the merge waits after either.
			const pick = edited === "m-0802" ? "run" : "hers";
			const memoryBeforePick = fs.readFileSync(room.l1bPath, "utf-8");
			await answerHeldChange(room.agentId, approved.held!.find((change) => change.noteId === edited)!.id, pick);
			const picked = notesOf(room.agentId);
			if (pick === "run") {
				assert(picked.find((entry) => entry.id === "m-0801")?.text === MERGED && !picked.some((entry) => entry.id === "m-0802") && readArchive(room.agentId).some((row) => row.id === "m-0802"), `Review's version picked on a merged note lands the whole merge, got ${JSON.stringify(picked.map((entry) => [entry.id, entry.text]))}`);
			} else {
				assert(fs.readFileSync(room.l1bPath, "utf-8") === memoryBeforePick, "Keep yours on a merged note leaves memory as it is");
			}
			assert(!readHeldChanges(room.agentId).some((change) => change.runId === started.runId), `nothing of the merge waits after her pick, got ${JSON.stringify(readHeldChanges(room.agentId).map((change) => change.noteId))}`);
		}
		resetReviewRunsForTests();
	}
	// A merge that keeps its survivor as it was, or changes only the app's own marks on it, still waits whole when she
	// took that survivor out.
	for (const [label, marks] of [["unchanged", ""], ["marks only", " disagrees=m-0802"]] as const) {
		const room = createRoom(`Review Merge ${label} Survivor Room`, (agentId) => [
			"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Last checkpoint: none", "",
			"## Deep Memory", "", "<!-- entries: next=900 -->", "",
			"### Client portal", "",
			`<!-- e: id=m-0801 kind=fact saved=2026-06-01 learned=2026-06-01 origin=chat${marks} -->`, TWIN, "",
			"<!-- e: id=m-0802 kind=fact saved=2026-06-01 learned=2026-06-01 origin=chat -->", TWIN, "",
			"## Active Items", "",
			"## Recent Context", "",
		].join("\n"));
		const started = startReviewRun(room.agentId, { depth: "tidy", model: MODEL, generate: async () => reply("Merged the twin notes.", [{ op: "merge", ids: ["m-0801", "m-0802"], text: TWIN }]), resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
		const ran = await settle(room.agentId, started.runId, `room merge, ${label} survivor`);
		assert(ran.state === "ready" && ran.changes.some((change) => change.kind === "merged" && change.id === "m-0801"), `the review merges the twins, got ${ran.state} ${JSON.stringify(ran.changes.map((change) => `${change.kind}:${change.id}`))}`);
		const load = loadMemoryDocument(room.agentId);
		const taken = applyUserEdit(load.doc, { op: "delete", id: "m-0801" });
		const survivorAt = findEntryLocation(load.doc, "m-0801")!;
		writeMemoryDocument(room.agentId, taken.doc, { why: "user_edit", snapshotLabel: "edit", operation: "delete", entryId: "m-0801", archiveAppend: [{ entry: taken.archived!, why: "user", topic: survivorAt.topic.title, section: survivorAt.topic.section }] });
		const approved = approveReviewRun(room.agentId, started.runId, new Date(`${RUN_DAY}T09:05:00.000Z`));
		const notes = notesOf(room.agentId);
		assert(notes.some((entry) => entry.id === "m-0802") && (approved.held ?? []).some((change) => change.noteId === "m-0801"), `her delete of a merge's ${label} survivor keeps the other note and holds the merge, got notes ${JSON.stringify(notes.map((entry) => entry.id))}, held ${JSON.stringify((approved.held ?? []).map((change) => change.noteId))}`);
		assert(approved.heldOnly === true && !readArchive(room.agentId).some((row) => row.id.startsWith("m-0801-")), `nothing of the waiting merge lands, its archive version of the survivor included, got heldOnly ${approved.heldOnly}, archive ${JSON.stringify(readArchive(room.agentId).map((row) => row.id))}`);
		await answerHeldChange(room.agentId, approved.held!.find((change) => change.noteId === "m-0801")!.id, "run");
		const picked = notesOf(room.agentId);
		assert(picked.find((entry) => entry.id === "m-0801")?.text === TWIN && !picked.some((entry) => entry.id === "m-0802") && readArchive(room.agentId).some((row) => row.id === "m-0802"), `Review's version picked brings the survivor back and takes the other note out, got ${JSON.stringify(picked.map((entry) => entry.id))}`);
		resetReviewRunsForTests();
	}
	{
		// Her edit on the other note of a merge that leaves its survivor as it was: the card names only what the pick changes.
		const room = createRoom("Review Merge Unchanged Survivor Other Edited Room", (agentId) => [
			"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Last checkpoint: none", "",
			"## Deep Memory", "", "<!-- entries: next=900 -->", "",
			"### Client portal", "",
			"<!-- e: id=m-0801 kind=fact saved=2026-06-01 learned=2026-06-01 origin=chat -->", TWIN, "",
			"<!-- e: id=m-0802 kind=fact saved=2026-06-01 learned=2026-06-01 origin=chat -->", TWIN, "",
			"## Active Items", "",
			"## Recent Context", "",
		].join("\n"));
		const started = startReviewRun(room.agentId, { depth: "tidy", model: MODEL, generate: async () => reply("Merged the twin notes.", [{ op: "merge", ids: ["m-0801", "m-0802"], text: TWIN }]), resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
		await settle(room.agentId, started.runId, "room merge, unchanged survivor, other note edited");
		const load = loadMemoryDocument(room.agentId);
		writeMemoryDocument(room.agentId, applyUserEdit(load.doc, { op: "edit", id: "m-0802", text: HER_WORDS }).doc, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: "m-0802" });
		const approved = approveReviewRun(room.agentId, started.runId, new Date(`${RUN_DAY}T09:05:00.000Z`));
		const change = (approved.held ?? []).find((held) => held.noteId === "m-0802");
		assert(change && !(change.together ?? []).some((other) => other.noteId === "m-0801"), `the card leaves out the survivor Review keeps as it is, got ${JSON.stringify(change?.together)}`);
		resetReviewRunsForTests();
	}

	// The Memory model cannot be reached: the run stops starting groups, what
	// finished can be saved, the rest is left as it was with the reason, and the
	// card gets the cause its notice needs (Sign in, here).
	resetReviewRunsForTests();
	const roomNoModel = createRoom("Review Unreachable Smoke Room");
	writePersistentRoomMaintenanceSettings(roomNoModel.agentId, { memoryBudgetTokens: RAISED_BUDGET });
	const roomNoModelBytes = fs.readFileSync(roomNoModel.l1bPath, "utf-8");
	let unreachableCalls = 0;
	const signedOut: ReviewRunGenerate = async () => {
		unreachableCalls += 1;
		throw new ModelUnreachableError("signed-out", MODEL);
	};
	const startedNoModel = startReviewRun(roomNoModel.agentId, { depth: "tidy", model: MODEL, generate: signedOut, resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	const runNoModel = await settle(roomNoModel.agentId, startedNoModel.runId, "room unreachable");
	assert(runNoModel.state === "ready", `an unreachable model ends the run ready, got ${runNoModel.state}`);
	assert(runNoModel.stop?.kind === "outage" && runNoModel.stop.cause === "signed-out", `the stop names the cause for the notice, got ${JSON.stringify(runNoModel.stop)}`);
	assert(unreachableCalls <= 3, `no group starts after the first one learned it, got ${unreachableCalls} calls`);
	assert(runNoModel.leftAsIs.length > 0 && runNoModel.leftAsIs.every((row) => row.reason === REVIEW_TIDY_NOT_REACHED), `every group not tidied says why, got ${JSON.stringify(runNoModel.leftAsIs.map((row) => row.reason))}`);
	assert(runNoModel.wait === undefined, "no wait line is left on a stopped run");
	assert(fs.readFileSync(roomNoModel.l1bPath, "utf-8") === roomNoModelBytes, "a stopped run writes nothing");
	cancelReviewRun(roomNoModel.agentId, startedNoModel.runId);
	resetReviewRunsForTests();

	// On a shared server a save over a note edited since keeps the refusal (last: the hooks stay registered).
	const roomShared = createRoom("Review Shared Server Room");
	const startedShared = startReviewRun(roomShared.agentId, { depth: "wording", model: MODEL, generate, resolveModelWindow: () => MODEL_WINDOW, now: RUN_CLOCK });
	await settle(roomShared.agentId, startedShared.runId, "room shared server");
	fs.writeFileSync(roomShared.l1bPath, fs.readFileSync(roomShared.l1bPath, "utf-8").replace(/^- (?=[^\n]*\.$)/m, "- Edited by hand: "), { mode: 0o600 });
	const sharedBytes = fs.readFileSync(roomShared.l1bPath, "utf-8");
	registerServerHooks({});
	expectThrows(() => approveReviewRun(roomShared.agentId, startedShared.runId, APPROVED_AT), /stale/i, "approving over a note edited by hand, on a shared server");
	assert(fs.readFileSync(roomShared.l1bPath, "utf-8") === sharedBytes && getReviewRun(roomShared.agentId, startedShared.runId).state === "ready", "the refused save writes nothing and leaves the run ready");
	cancelReviewRun(roomShared.agentId, startedShared.runId);
	resetReviewRunsForTests();

	console.log(`review-run-smoke: OK (${calls.length + callsD.length + callsE.length + callsF.length} scripted model calls)`);
} catch (error) {
	console.error(error instanceof Error ? error.stack || error.message : error);
	console.error(`temp home preserved for inspection: ${tempHome}`);
	console.error(`scripted calls: ${JSON.stringify(calls.map((call) => ({ key: call.key, attempt: call.attempt })))}`);
	process.exitCode = 1;
} finally {
	if (process.exitCode !== 1) fs.rmSync(tempHome, { recursive: true, force: true });
}
