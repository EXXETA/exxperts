// Undoing a whole Memorize save, on real rooms in a temp HOME (memory v2, with
// the change log).
//
// Undo makes one promise: each note the save changed and nobody changed since is
// back as it was, the conversations it folded wait again in Recent Context, and
// the archive rows it added for those notes are gone; a note it added leaves for
// the archive, so nothing is deleted. And one refusal: a note changed again since
// is left as it is and named, never guessed over.
//
// This smoke drives the real writer, a scripted Memorize run, and reads the
// files: the notes one by one, the archive rows, the room's own event records,
// and the memory history. It also walks every refusal: the same save twice, a
// hand edit in between, a delete for good in between, a Remember's id, an id the
// room has never heard of, a Memorize run in flight, and an old Review's save,
// which has no rows: it goes back whole only while it is the newest change.
//
// Offline: no server, no provider, no network, no port.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { AbsorbRunGenerate, AbsorbRunProbe } from "../src/absorb-run.js";
import { changedAgainSentence } from "../src/memory-undo-refusal.js";
import { waitEvery } from "./smoke-wait.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-undo-smoke-home-"));
const root = path.join(tempHome, ".exxperts", "app", "personalized-agents");
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
// The refusal names a later change on this computer's clock: on UTC, the fixtures' moments are the ones it names.
process.env.TZ = "UTC";
const smokeAppDir = path.join(tempHome, ".exxperts", "app");
fs.mkdirSync(smokeAppDir, { recursive: true });
fs.writeFileSync(
	path.join(smokeAppDir, "openai-compatible-ai-profile.json"),
	JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" }, null, 2),
);
fs.writeFileSync(path.join(smokeAppDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2));
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(tempHome, ".exxperts", "agent");
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = root;

const { approveAbsorbRun, cancelAbsorbRun, getAbsorbRun, setAbsorbFoldRateLimitPauseForTests, setAbsorbRunBudget, startAbsorbRun } = await import("../src/absorb-run.js");
const { createPersistentAgentFromScaffoldInput, createPersistentAgentInstance, fingerprintL1bSource, l1bStateMetrics } = await import("../src/persistent-agents.js");
const { MEMORY_BUDGET_DEFAULT_TOKENS, readPersistentRoomMaintenanceSettings, writePersistentRoomMaintenanceSettings } = await import("../src/persistent-room-maintenance-settings.js");
const { parseMemoryDocument, renderMemoryContext } = await import("../src/memory-entries.js");
const { appendArchive, deleteArchivedEntry, loadMemoryDocument, readArchive, writeMemoryDocument } = await import("../src/memory-entries-store.js");
const { applyUserEdit } = await import("../src/memory-entries.js");
const { buildRoomMemoryHistory } = await import("../src/memory-api.js");
const { undoMemorySave } = await import("../src/memory-undo.js");

const MODEL = { provider: "openai-compatible", model: "gpt-5.5", label: "GPT-5.5" };
const RUN_DAY = "2026-09-13";
const RUN_CLOCK = () => new Date(`${RUN_DAY}T09:00:00.000Z`);
const SAVED_AT = new Date(`${RUN_DAY}T09:05:00.000Z`);
const UNDONE_AT = new Date(`${RUN_DAY}T09:07:00.000Z`);

const ASSESSMENT = [
	"## What these sessions leave behind",
	"",
	"- The delivery window changed and one open item was finished.",
].join("\n");

/** The archive row this room already had: an undo must leave it exactly where it is. */
const OLD_ARCHIVE_ID = "m-0009";
/**
 * An older text of the note this run supersedes, archived by an earlier save
 * under the id the run's own row may claim again. An undo takes back the row
 * the LATEST save added — the newest row with that id — and never this one.
 */
const OLD_VERSION_ID = "m-0002-v1";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

/** The refusal for a note changed since at 10:06 on the run's day: the sentence itself is the page's and the server's one. */
function changedAgainOnRunDay(deletedForGood: boolean): RegExp {
	const sentence = changedAgainSentence("13 Sep, 10:06", deletedForGood).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`^${sentence}$`);
}

/** A refusal is a product sentence AND a stable code; both are the contract. */
function expectRefusal(fn: () => unknown, code: string, sentence: RegExp, label: string): void {
	try {
		fn();
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		assert((error as any)?.code === code, `${label}: expected code "${code}", got "${(error as any)?.code}" with "${message}"`);
		assert(sentence.test(message), `${label}: expected a sentence matching ${sentence}, got "${message}"`);
		return;
	}
	throw new Error(`${label}: expected a refusal, but the call returned without one`);
}

// --- Fixtures -----------------------------------------------------------------

function entryLine(id: string, kind: string, saved: string, text: string, extra = ""): string {
	return `<!-- e: id=${id} kind=${kind} saved=${saved}${extra ? ` ${extra}` : ""} refs=0 -->\n${text}\n`;
}

function session(id: string, date: string, title: string, body: string[]): string {
	return [
		`### ${id} | OPEN | ${date} | ${title}`,
		"",
		`**Session arc:** ${title}.`,
		"",
		"**Body:**",
		...body.map((line) => `- ${line}`),
		"",
		"**Parked:**",
		"Nothing parked.",
		"",
	].join("\n");
}

/** A room's memory as it stands before a Memorize: entry ids already in place. */
function memoryFixture(agentId: string, sessions: string[]): string {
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
		entryLine("m-0001", "fact", "2026-09-01", "- The pricing arrangement follows the volume schedule agreed in September."),
		entryLine("m-0002", "fact", "2026-09-01", "- The delivery window is six weeks from the day the order is signed."),
		"### Working style",
		"",
		entryLine("m-0003", "practice", "2026-09-02", "- Commercial summaries go out as one page, numbers first."),
		"## Active Items",
		"",
		entryLine("m-0201", "item", "2026-09-01", "- Chase the vendor for the signed addendum.", "status=open"),
		entryLine("m-0202", "item", "2026-09-02", "- Confirm the invoicing day with finance before the quarter closes.", "status=open"),
		"## Recent Context",
		"",
		sessions.join("\n"),
	].join("\n");
}

const FOLDED_SESSION = session("RC-0001", "2026-09-11", "Addendum signed", [
	"The vendor returned the signed addendum, so that chase is finished.",
	"The delivery window is now four weeks from the day the order is signed.",
]);

/**
 * A session the scripted model never answers: its call fails and the probe
 * finds the model down, so the run stops for the outage and the session stays
 * in Recent Context, unrecorded. That is what gives the room a session left for
 * the run that has to be caught mid-fold further down.
 */
const UNFOLDABLE_SESSION = session("RC-0002", "2026-09-11", "Invoicing questions", [
	"Invoicing days were discussed without landing anywhere in particular.",
]);

function createRoom(displayName: string, fixture: (agentId: string) => string): { agentId: string; l1bPath: string } {
	const created = createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	const agentId = created.agent.agentId;
	const l1bPath = path.join(root, agentId, "L1b", "current.md");
	fs.writeFileSync(l1bPath, fixture(agentId), { mode: 0o600 });
	return { agentId, l1bPath };
}

// --- The scripted fold ----------------------------------------------------------

function foldReply(ops: unknown[]): { text: string; usage: { input: number; output: number; totalTokens: number } } {
	return {
		text: ["The addendum came back signed, so the chase is finished and the window is not what it was.", "", "```json", JSON.stringify({ ops }, null, 2), "```", ""].join("\n"),
		usage: { input: 2400, output: 240, totalTokens: 2640 },
	};
}

/** What the run folds: one add, one superseded entry, one finished item. */
const FOLD_OPS = [
	{ op: "add", topic: "Commercial terms", kind: "fact", text: "- The signed addendum of 2026-09-11 is what the delivery window now follows, and the vendor has it on file." },
	{ op: "supersede", id: "m-0002", text: "- The delivery window is four weeks from the day the order is signed, as the signed addendum sets it out." },
	{ op: "close", id: "m-0201" },
];

/** The one session this worker can fold; for anything else the model is down. */
const scriptedGenerate: AbsorbRunGenerate = async (prompt) => {
	if (/^### RC-0001 \|/m.test(prompt)) return foldReply(FOLD_OPS);
	throw new Error("fetch failed");
};
const downProbe: AbsorbRunProbe = async () => {
	throw new Error("fetch failed");
};

const WORKING_STATES = new Set(["prepass", "folding", "budget"]);
// The unfoldable session's "fetch failed" is a blip, asked again once after
// the blip's pause (30 s in a real run): here it is asked again at once.
setAbsorbFoldRateLimitPauseForTests(0);

const waitUntil = waitEvery(2, 60_000);

async function settle(agentId: string, runId: string, label: string) {
	let run = getAbsorbRun(agentId, runId);
	await waitUntil(() => !WORKING_STATES.has((run = getAbsorbRun(agentId, runId)).state), `${label} leaves prepass, folding and budget`);
	return run;
}

/** The limit a card raises to in the rooms below; every room starts at the default. */
const RAISED_LIMIT = 30_000;

/** Runs Memorize the way the client does and approves it: one save, one saveId. `raiseTo` is the card's "Raise the limit" before Save; `limitRaisedFrom` is what the client sends after the first read's raise. */
async function memorize(agentId: string, now = SAVED_AT, raiseTo?: number, limitRaisedFrom?: number): Promise<{ saveId: string; archived: string[]; raisedFrom: number | undefined }> {
	const started = startAbsorbRun({ agentId, assessmentMarkdown: ASSESSMENT, model: MODEL, generate: scriptedGenerate, probe: downProbe, now: RUN_CLOCK, ...(limitRaisedFrom === undefined ? {} : { limitRaisedFrom }) });
	const run = await settle(agentId, started.runId, "the Memorize run");
	assert(run.state === "ready", `a scripted Memorize run ends ready for approval, got "${run.state}"${run.error ? ` with "${run.error}"` : ""}`);
	if (raiseTo !== undefined) setAbsorbRunBudget(agentId, started.runId, raiseTo);
	const approved = approveAbsorbRun(agentId, started.runId, now);
	assert(approved.saveId === approved.absorbId, `the Memorize approval answers with the save's own id under saveId, got ${approved.saveId} against ${approved.absorbId}`);
	assert(approved.budgetRaisedTo === raiseTo, `the approval says what it raised the limit to, got ${JSON.stringify(approved.budgetRaisedTo)} against ${JSON.stringify(raiseTo)}`);
	const record = JSON.parse(fs.readFileSync(path.join(root, agentId, "events", "absorb", `${approved.saveId}.json`), "utf-8"));
	return { saveId: approved.saveId, archived: (record.run?.archived ?? []).map((row: any) => String(row.id)), raisedFrom: record.run?.budget?.raisedFrom };
}

// --- The Review save ------------------------------------------------------------

function reviewSourceL1b(agentId: string): string {
	return [
		"<!-- exxeta:l1b schema_version=1 -->",
		"",
		"## Chronos",
		"",
		`- Persistent agent id: ${agentId}`,
		"- UNDO_CHRONOS_SENTINEL",
		"",
		"## Deep Memory",
		"",
		"### Collaboration",
		"",
		"- The synthetic user prefers scoped changes with explicit cleanup steps.",
		"- The synthetic user is learning collaborative review workflows.",
		"",
		"### Product Direction",
		"",
		"- Memory maintenance should feel calm, lean and signal-first.",
		"- Duplicate product-direction wording repeats calm, lean and signal-first maintenance.",
		"- UNDO_DEEP_MEMORY_SENTINEL",
		"",
		"## Active Items",
		"",
		"### Current Focus",
		"",
		"- Keep the split and graft invariants for Chronos and Recent Context.",
		"",
		"## Recent Context",
		"",
		"### RC-0001 | OPEN | 2026-09-11 | Review context",
		"",
		"**Session arc:** This entry must survive a Review and come back from an undo.",
		"",
		"**Body:**",
		"- UNDO_RECENT_CONTEXT_SENTINEL",
		"",
		"**Parked:**",
		"None.",
		"",
	].join("\n");
}

const REVIEW_CANDIDATE = [
	"## Deep Memory",
	"",
	"### Collaboration",
	"",
	"- The synthetic user prefers scoped changes with explicit cleanup steps and is learning collaborative review workflows.",
	"",
	"### Product Direction",
	"",
	"- Memory maintenance should feel calm, lean and signal-first.",
	"- UNDO_DEEP_MEMORY_SENTINEL",
	"",
	"## Active Items",
	"",
	"### Current Focus",
	"",
	"- Keep the split and graft invariants for Chronos and Recent Context.",
	"",
].join("\n");

/**
 * A save written by the Review that came BEFORE the run — the whole-rewrite one,
 * which is gone from the product but not from the rooms that ran it. Its event
 * record is laid down here by hand, exactly as that code wrote it: the memory it
 * replaced kept in the room's L1b archive, the memory it wrote measured through
 * the one metrics function, and the record under `events/structural-review`.
 * A room that saved this way must still show that save in its history and still
 * be able to take it back, and that is what this fixture is for.
 */
function legacyReviewSave(agentId: string, l1bPath: string, now: Date): string {
	const instance = createPersistentAgentInstance(agentId);
	const meta = instance.readAgentJson();
	const source = fs.readFileSync(l1bPath, "utf-8");
	const chronos = /^## Chronos\n[\s\S]*?(?=^## Deep Memory$)/m.exec(source);
	const recentContext = /^## Recent Context\n[\s\S]*$/m.exec(source);
	assert(chronos && recentContext, "the review fixture should carry Chronos and Recent Context to graft back");
	const written = `<!-- exxeta:l1b schema_version=1 -->\n\n${chronos![0].trimEnd()}\n\n${REVIEW_CANDIDATE.trimEnd()}\n\n${recentContext![0].trimEnd()}\n`;

	const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
	const structuralReviewId = `stc_${stamp}_legacy`;
	const archiveDir = instance.l1bArchiveDir(meta);
	fs.mkdirSync(archiveDir, { recursive: true, mode: 0o700 });
	const archivedL1bPath = path.join(archiveDir, `${stamp}-before-${structuralReviewId}.md`);
	fs.writeFileSync(archivedL1bPath, source, { mode: 0o600 });
	fs.writeFileSync(l1bPath, written, { mode: 0o600 });

	const eventRecordPath = instance.structuralReviewEventRecordPath(structuralReviewId);
	fs.mkdirSync(path.dirname(eventRecordPath), { recursive: true, mode: 0o700 });
	fs.writeFileSync(eventRecordPath, `${JSON.stringify({
		schemaVersion: 1,
		operation: "structural_review",
		mode: "stc_diagnostic",
		agentId,
		structuralReviewId,
		approvedAt: now.toISOString(),
		process: { type: "structural-review-worker", mode: "stc_diagnostic", model: MODEL, source: "proposal_time" },
		paths: {
			archivedL1bRelPath: instance.rootRelativePath(archivedL1bPath),
			updatedL1bRelPath: instance.rootRelativePath(l1bPath),
			eventRelPath: instance.rootRelativePath(eventRecordPath),
		},
		source: { ...l1bStateMetrics(renderMemoryContext(source)), l1bFingerprint: fingerprintL1bSource(source) },
		result: l1bStateMetrics(renderMemoryContext(written)),
		validation: { valid: true, warnings: [], errors: [] },
		warnings: [],
	}, null, 2)}\n`, { mode: 0o600 });
	return structuralReviewId;
}

// --- The smoke ------------------------------------------------------------------

function historyFor(agentId: string) {
	return buildRoomMemoryHistory(agentId);
}

function archiveIds(agentId: string): string[] {
	return readArchive(agentId).map((entry) => entry.id);
}

/** Every note in the core as a person reads it: its id, topic, words, pin and whether it is finished. */
function notesRead(l1b: string): string[] {
	return parseMemoryDocument(l1b).topics.flatMap((topic) => topic.entries.map((entry) => JSON.stringify([entry.id, topic.title, entry.text.trim(), entry.pinned, entry.status === "done"]))).sort();
}

/** The waiting conversations, by their heading. */
function waiting(l1b: string): string[] {
	return (l1b.match(/^### RC-.*$/gm) ?? []).sort();
}

try {
	// =====================================================================
	// A Memorize save, taken back.
	// =====================================================================
	const roomA = createRoom("Memory Undo Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION, UNFOLDABLE_SESSION]));
	// One archive row from before the save: it is not this save's, so the undo
	// must leave it exactly where it is.
	appendArchive(roomA.agentId, [{
		entry: { id: OLD_ARCHIVE_ID, kind: "fact", saved: "2024-01-01", pinned: false, text: "- An arrangement from before any of this, archived long ago." },
		why: "user",
		topic: "Commercial terms",
		section: "Deep Memory",
	}, {
		entry: { id: OLD_VERSION_ID, kind: "fact", saved: "2026-08-01", pinned: false, text: "- The delivery window is eight weeks from the day the order is signed." },
		why: "superseded",
		topic: "Commercial terms",
		section: "Deep Memory",
	}], new Date("2026-09-01T09:00:00.000Z"));

	const beforeSave = fs.readFileSync(roomA.l1bPath, "utf-8");
	const archiveBeforeSave = fs.readFileSync(path.join(root, roomA.agentId, "L1b", "archive", "entries.md"), "utf-8");
	const archiveIdsBeforeSave = archiveIds(roomA.agentId);
	const rowsWithId = (ids: string[], id: string) => ids.filter((candidate) => candidate === id).length;
	const recentContextBefore = (beforeSave.match(/^### RC-\d+/gm) ?? []).length;
	assert(recentContextBefore === 2, `the fixture carries two conversations in Recent Context, got ${recentContextBefore}`);

	// The card raised the limit before Save: the save writes it, and records where it came from.
	const save = await memorize(roomA.agentId, SAVED_AT, RAISED_LIMIT);
	assert(readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens === RAISED_LIMIT && save.raisedFrom === MEMORY_BUDGET_DEFAULT_TOKENS, `a save that raised the limit writes it and records the limit before it, got ${JSON.stringify({ setting: readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens, raisedFrom: save.raisedFrom })}`);
	const afterSave = fs.readFileSync(roomA.l1bPath, "utf-8");
	assert(afterSave !== beforeSave, "a Memorize save changes the memory");
	assert(!/^### RC-0001 \|/m.test(afterSave), "the folded conversation leaves Recent Context when the save lands");
	assert(save.archived.length === 2, `this run archives the superseded text and the finished item, and its record names ${save.archived.length}`);
	assert(archiveIds(roomA.agentId).includes(OLD_ARCHIVE_ID), "the older archive row is still in the archive after the save");
	const supersededRowId = save.archived.find((id) => id.startsWith("m-0002-v"));
	assert(supersededRowId, `the run's superseded row is a version of m-0002, got ${JSON.stringify(save.archived)}`);
	assert(rowsWithId(archiveIds(roomA.agentId), OLD_VERSION_ID) >= 1 && archiveIds(roomA.agentId).indexOf(OLD_VERSION_ID) < archiveIds(roomA.agentId).lastIndexOf(supersededRowId!), "the older version sits above the save's own row in the archive");

	// --- Refusals that must not write anything --------------------------------
	expectRefusal(() => undoMemorySave(roomA.agentId, "absorb_20260101_000000Z_nosuch", UNDONE_AT), "memory_undo_unknown", /not in this room's memory history/, "an id the room has never recorded");
	// A Remember: a real record of the kind undo does not serve.
	const checkpointId = "cp_20260913_000001";
	const checkpointDir = path.join(root, roomA.agentId, "events", "checkpoint");
	fs.mkdirSync(checkpointDir, { recursive: true });
	fs.writeFileSync(path.join(checkpointDir, `${checkpointId}.json`), JSON.stringify({ schemaVersion: 1, operation: "checkpoint", agentId: roomA.agentId, checkpointId, approvedAt: "2026-09-12T09:00:00.000Z" }, null, 2));
	expectRefusal(() => undoMemorySave(roomA.agentId, checkpointId, UNDONE_AT), "memory_undo_kind", /Only a Memorize or Review save can be undone/, "a Remember's id");

	// A Memorize in flight holds the room: an undo underneath it would be undone
	// again by the write that run is about to make.
	let releaseFold = () => {};
	const blocked = new Promise<void>((resolve) => { releaseFold = resolve; });
	let foldCalls = 0;
	const blockingGenerate: AbsorbRunGenerate = async () => {
		foldCalls++;
		await blocked;
		return foldReply([]);
	};
	const inFlight = startAbsorbRun({ agentId: roomA.agentId, assessmentMarkdown: ASSESSMENT, model: MODEL, generate: blockingGenerate, now: RUN_CLOCK });
	await waitUntil(() => foldCalls > 0, "the blocking run should reach its first fold call");
	expectRefusal(() => undoMemorySave(roomA.agentId, save.saveId, UNDONE_AT), "memory_undo_run_active", /updating its memory right now/, "an undo while Memorize is running");
	cancelAbsorbRun(roomA.agentId, inFlight.runId, UNDONE_AT);
	releaseFold();
	await settle(roomA.agentId, inFlight.runId, "the cancelled run");
	assert(fs.readFileSync(roomA.l1bPath, "utf-8") === afterSave, "a refused undo writes nothing");

	// --- The undo itself -------------------------------------------------------
	const addedIds = notesRead(afterSave).map((row) => JSON.parse(row)[0] as string).filter((id) => !notesRead(beforeSave).some((row) => JSON.parse(row)[0] === id));
	assert(addedIds.length === 1, `the run added one note, got ${JSON.stringify(addedIds)}`);
	const undone = undoMemorySave(roomA.agentId, save.saveId, UNDONE_AT);
	const afterUndo = fs.readFileSync(roomA.l1bPath, "utf-8");
	const counter = (l1b: string) => /(?<=entries: next=)\d+/.exec(l1b)?.[0];
	assert(afterUndo === beforeSave.replace(/(?<=entries: next=)\d+/, counter(afterSave)!), "the save was the newest change, so the undo puts the file from before it back byte for byte, the id counter as the save left it");
	assert(JSON.stringify(notesRead(afterUndo)) === JSON.stringify(notesRead(beforeSave)), `an undo puts every note of the save back as it was, got ${JSON.stringify(notesRead(afterUndo))}`);
	assert(JSON.stringify(waiting(afterUndo)) === JSON.stringify(waiting(beforeSave)), `the folded conversation waits again under its own label, got ${JSON.stringify(waiting(afterUndo))}`);
	assert(undone.left.length === 0, `nothing changed since, so nothing is left, got ${JSON.stringify(undone.left)}`);
	assert(undone.undone.kind === "memorize" && undone.undone.saveId === save.saveId, `the undo names the save it took back, got ${JSON.stringify(undone.undone)}`);
	assert(undone.undoId.startsWith("undo_"), `the undo carries its own id in the room's history, got "${undone.undoId}"`);
	assert(undone.recentContextCount === recentContextBefore, `the conversations come back to Recent Context, got ${undone.recentContextCount} against ${recentContextBefore}`);
	assert(typeof undone.memoryBudget.budgetTokens === "number" && typeof undone.memoryBudget.reviewTargetEstimatedTokens === "number", "the undo answers with the budget block the approvals answer with");
	// The limit the save raised goes back down with it, and the answer says so.
	assert(undone.limitLoweredTo === MEMORY_BUDGET_DEFAULT_TOKENS && readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens === MEMORY_BUDGET_DEFAULT_TOKENS, `undoing a save that raised the limit puts the limit back, got ${JSON.stringify({ limitLoweredTo: undone.limitLoweredTo, setting: readPersistentRoomMaintenanceSettings(roomA.agentId).memoryBudgetTokens })}`);
	assert(undone.memoryBudget.budgetTokens === MEMORY_BUDGET_DEFAULT_TOKENS, `the undo's budget block is measured after the limit went back down, got ${JSON.stringify(undone.memoryBudget)}`);

	// Exactly the rows that save appended, and not one more: a row whose id an
	// earlier save had already used loses the save's copy (the newest) and
	// keeps the earlier one.
	const archiveAfterUndo = archiveIds(roomA.agentId);
	for (const id of save.archived) assert(rowsWithId(archiveAfterUndo, id) === rowsWithId(archiveIdsBeforeSave, id), `the undo takes the row this save appended (${id}) back out of the archive, and only that one`);
	assert(archiveAfterUndo.includes(OLD_ARCHIVE_ID), "the undo leaves archive rows it did not write alone");
	assert(rowsWithId(archiveAfterUndo, OLD_VERSION_ID) === 1 && readArchive(roomA.agentId).find((row) => row.id === OLD_VERSION_ID)?.text.includes("eight weeks"), "the older version of the superseded note is the one still there, its text intact");
	assert(fs.readFileSync(path.join(root, roomA.agentId, "L1b", "archive", "entries.md"), "utf-8") === archiveBeforeSave, "the archive file is what it was before the save");

	// The record, and the history the Memory tab renders.
	const undoRecord = JSON.parse(fs.readFileSync(path.join(root, roomA.agentId, "events", "memory-edit", `${undone.undoId}.json`), "utf-8"));
	assert(undoRecord.kind === "undo" && undoRecord.undoneSaveId === save.saveId && undoRecord.undoneKind === "memorize", `the undo's record names the save it took back, got ${JSON.stringify({ kind: undoRecord.kind, undoneSaveId: undoRecord.undoneSaveId, undoneKind: undoRecord.undoneKind })}`);
	const undoRows = typeof undoRecord.changesRelPath === "string" ? JSON.parse(fs.readFileSync(path.join(root, roomA.agentId, undoRecord.changesRelPath), "utf-8")).changes : undefined;
	assert(Array.isArray(undoRows) && undoRows.length >= 3 && undoRecord.changes === undefined, `the undo is a change with its own rows, in the file its record names, got ${JSON.stringify(undoRows)}`);
	assert(typeof undoRecord.paths?.archivedL1bRelPath === "string" && typeof undoRecord.budget?.budgetTokens === "number", "the undo's record carries the usual paths and budget blocks");
	assert(undoRecord.limitLoweredTo === MEMORY_BUDGET_DEFAULT_TOKENS && undoRecord.budget.budgetTokens === MEMORY_BUDGET_DEFAULT_TOKENS, `the undo's record says the limit went back down, got ${JSON.stringify({ limitLoweredTo: undoRecord.limitLoweredTo, budget: undoRecord.budget })}`);
	assert(fs.existsSync(path.join(root, roomA.agentId, undoRecord.paths.archivedL1bRelPath)), "the undo archives the file it replaced, like every other memory write");
	const historyA = historyFor(roomA.agentId);
	const undoRow = historyA.find((event) => event.kind === "undo");
	assert(undoRow?.id === undone.undoId && undoRow?.undoneSaveId === save.saveId && undoRow?.undoneKind === "memorize", `the history carries the undo as its own row, got ${JSON.stringify(undoRow)}`);
	const saveRow = historyA.find((event) => event.id === save.saveId);
	assert(saveRow?.kind === "learn" && saveRow?.undone === true, `the history keeps the undone save and marks it undone, got ${JSON.stringify(saveRow)}`);

	// --- The same save twice ---------------------------------------------------
	const undoneAgain = undoMemorySave(roomA.agentId, save.saveId, UNDONE_AT);
	assert(undoneAgain.alreadyUndone === true && undoneAgain.undone.saveId === save.saveId, `undoing the same save twice answers that it is undone, got ${JSON.stringify(undoneAgain)}`);
	// Sent again while a Memorize runs: the answer is read from the record and nothing is written, so the run does not refuse it.
	let releaseSecond = () => {};
	const blockedSecond = new Promise<void>((resolve) => { releaseSecond = resolve; });
	let secondCalls = 0;
	const secondRun = startAbsorbRun({ agentId: roomA.agentId, assessmentMarkdown: ASSESSMENT, model: MODEL, generate: async () => { secondCalls++; await blockedSecond; return foldReply([]); }, now: RUN_CLOCK });
	await waitUntil(() => secondCalls > 0, "the second blocking run should reach its first fold call");
	const duringRun = undoMemorySave(roomA.agentId, save.saveId, UNDONE_AT);
	assert(duringRun.alreadyUndone === true && duringRun.undoId === undone.undoId, `an Undo sent again while a run holds the room gets its first answer, got ${JSON.stringify(duringRun)}`);
	cancelAbsorbRun(roomA.agentId, secondRun.runId, UNDONE_AT);
	releaseSecond();
	await settle(roomA.agentId, secondRun.runId, "the second cancelled run");
	assert(fs.readFileSync(roomA.l1bPath, "utf-8") === afterUndo, "neither the answer nor the cancelled run wrote anything");

	// =====================================================================
	// A hand edit after the save: a note nobody else touched goes back; the one
	// edited since is left as it is, named, and its own row refuses by its day.
	// =====================================================================
	const roomC = createRoom("Memory Undo Edited Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const editedSave = await memorize(roomC.agentId);
	const load = loadMemoryDocument(roomC.agentId);
	const HAND_WORDS = "- The delivery window is five weeks, as agreed on the phone.";
	const edited = applyUserEdit(load.doc, { op: "edit", id: "m-0002", text: HAND_WORDS, today: RUN_DAY }).doc;
	writeMemoryDocument(roomC.agentId, edited, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: "m-0002", now: new Date(`${RUN_DAY}T10:06:00.000Z`) });
	const beforeRefusal = fs.readFileSync(roomC.l1bPath, "utf-8");
	expectRefusal(() => undoMemorySave(roomC.agentId, editedSave.saveId, new Date(`${RUN_DAY}T10:07:00.000Z`), { note: "m-0002" }), "memory_undo_changed_since", changedAgainOnRunDay(false), "an undo of a note edited since");
	assert(fs.readFileSync(roomC.l1bPath, "utf-8") === beforeRefusal, "the refused undo wrote nothing");
	const partly = undoMemorySave(roomC.agentId, editedSave.saveId, new Date(`${RUN_DAY}T10:08:00.000Z`));
	assert(partly.left.length === 1 && partly.left[0].note === "m-0002" && partly.left[0].laterAt === `${RUN_DAY}T10:06:00.000Z`, `the whole undo names the note edited since, got ${JSON.stringify(partly.left)}`);
	const afterPartly = loadMemoryDocument(roomC.agentId).doc;
	const handNote = afterPartly.topics.flatMap((topic) => topic.entries).find((entry) => entry.id === "m-0002");
	assert(handNote?.text.trim() === HAND_WORDS && handNote.origin === "you", `the note edited since keeps the person's words, and is hers, got ${JSON.stringify(handNote)}`);
	const chased = afterPartly.topics.flatMap((topic) => topic.entries).find((entry) => entry.id === "m-0201");
	assert(chased && chased.status === "open", "the item the save finished is open again");
	const editedRoomL1b = fs.readFileSync(roomC.l1bPath, "utf-8");
	assert(/^### RC-0001 \| OPEN \| 2026-09-11 \| Addendum signed$/m.test(editedRoomL1b), "the conversation the save folded waits again");
	assert(!/signed addendum of 2026-09-11/.test(editedRoomL1b), "the note the save added left with it");
	const partlyRecord = JSON.parse(fs.readFileSync(path.join(root, roomC.agentId, "events", "memory-edit", `${partly.undoId}.json`), "utf-8"));
	assert(partlyRecord.left?.[0]?.note === "m-0002" && !partlyRecord.undid.some((row: any) => row.note === "m-0002"), `the record lists the note left, and does not mark its row undone, got ${JSON.stringify({ left: partlyRecord.left, undid: partlyRecord.undid })}`);
	const partlyAgain = undoMemorySave(roomC.agentId, editedSave.saveId, new Date(`${RUN_DAY}T10:09:00.000Z`));
	assert(partlyAgain.alreadyUndone === true && partlyAgain.left[0]?.note === "m-0002", `the same undo sent again writes nothing and names the same note, got ${JSON.stringify(partlyAgain)}`);

	// =====================================================================
	// An edit that leaves a note's words as they were is no edit: the note
	// stays where its words came from, so an Undo that takes it out with the
	// save never takes out a note of hers without naming it.
	// =====================================================================
	const roomSame = createRoom("Memory Undo Same Words Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const sameSave = await memorize(roomSame.agentId);
	const sameLoad = loadMemoryDocument(roomSame.agentId);
	const notesOfRoom = (agentId: string) => loadMemoryDocument(agentId).doc.topics.flatMap((topic) => topic.entries);
	const addedBySave = sameLoad.doc.topics.flatMap((topic) => topic.entries).find((entry) => /signed addendum of 2026-09-11/.test(entry.text))!;
	const sameWords = applyUserEdit(sameLoad.doc, { op: "edit", id: addedBySave.id, text: addedBySave.text, today: RUN_DAY }).doc;
	writeMemoryDocument(roomSame.agentId, sameWords, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: addedBySave.id, now: new Date(`${RUN_DAY}T10:06:00.000Z`) });
	const sameNoteNow = notesOfRoom(roomSame.agentId).find((entry) => entry.id === addedBySave.id);
	const sameUndo = undoMemorySave(roomSame.agentId, sameSave.saveId, new Date(`${RUN_DAY}T10:08:00.000Z`));
	const sameStays = notesOfRoom(roomSame.agentId).some((entry) => entry.id === addedBySave.id);
	assert(sameNoteNow?.origin !== "you" || sameStays || sameUndo.left.some((left) => left.note === addedBySave.id), `an Undo takes out no note of hers without naming it, got ${JSON.stringify({ note: sameNoteNow, stays: sameStays, left: sameUndo.left })}`);
	assert(sameNoteNow?.origin === addedBySave.origin && !sameStays, `the words kept as they were stay where they came from, and the note leaves with the save, got ${JSON.stringify({ note: sameNoteNow, was: addedBySave.origin, stays: sameStays })}`);

	// =====================================================================
	// An archived note deleted for good after the save: the notes file is as
	// the save left it, but the memory has changed, and the undo would put a
	// row back that a person chose to destroy. So the offer is gone.
	// =====================================================================
	const roomGone = createRoom("Memory Undo Archive Deleted Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const goneSave = await memorize(roomGone.agentId);
	assert(goneSave.archived.length > 0, "this run archives at least one note the save could put back");
	const goneL1b = fs.readFileSync(roomGone.l1bPath, "utf-8");
	const gone = deleteArchivedEntry(roomGone.agentId, goneSave.archived[0], new Date(`${RUN_DAY}T10:06:00.000Z`));
	assert(gone.deleted.id === goneSave.archived[0] && !archiveIds(roomGone.agentId).includes(gone.deleted.id), "the row is out of the archive");
	assert(fs.readFileSync(roomGone.l1bPath, "utf-8") === goneL1b, "a delete for good leaves the notes file as the save left it");
	const goneNote = gone.deleted.id.replace(/-v\d+$/, "");
	expectRefusal(() => undoMemorySave(roomGone.agentId, goneSave.saveId, new Date(`${RUN_DAY}T10:07:00.000Z`), { note: goneNote }), "memory_undo_changed_since", changedAgainOnRunDay(true), "an undo of a note whose archived text was deleted for good");
	assert(!archiveIds(roomGone.agentId).includes(gone.deleted.id) && fs.readFileSync(roomGone.l1bPath, "utf-8") === goneL1b, "the refused undo wrote nothing");
	const goneHistory = historyFor(roomGone.agentId);
	assert(goneHistory[0]?.kind === "user_edit" && goneHistory[0].operation === "archive_delete" && goneHistory[0].topic === gone.deleted.topic, `the history's newest row is the delete for good, naming the topic, got ${JSON.stringify(goneHistory[0])}`);

	// =====================================================================
	// A note archived by hand and deleted for good in the same moment, as the Archived notes' delete saves it: the
	// two saves carry one time, so which came first is not known from it. Undo of the archive never brings the
	// note back, its own row or the whole save. Beside it, a save in that same moment that touched another note
	// leaves the archive's Undo as it is.
	// =====================================================================
	const SAME_MOMENT = new Date(`${RUN_DAY}T10:06:00.000Z`);
	const archiveByHand = (agentId: string, id: string) => {
		const doc = loadMemoryDocument(agentId).doc;
		const found = doc.topics.find((topic) => topic.entries.some((entry) => entry.id === id))!;
		const applied = applyUserEdit(doc, { op: "delete", id });
		return writeMemoryDocument(agentId, applied.doc, { why: "user_edit", snapshotLabel: "edit", operation: "delete", entryId: id, archiveAppend: [{ entry: applied.archived!, why: "user", topic: found.title, section: found.section }], now: SAME_MOMENT }).memoryEditId;
	};
	const roomTie = createRoom("Memory Undo Same Moment Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const archivedAt = archiveByHand(roomTie.agentId, "m-0002");
	assert(archiveIds(roomTie.agentId).includes("m-0002"), "the note archived by hand is in the archive");
	writeMemoryDocument(roomTie.agentId, loadMemoryDocument(roomTie.agentId).doc, { why: "user_edit", snapshotLabel: "edit", operation: "archive_delete", archiveDeleteIds: ["m-0002"], notesDeletedForGood: [], now: SAME_MOMENT });
	assert(!archiveIds(roomTie.agentId).includes("m-0002"), "the delete for good takes it out of the archive");
	const tieL1b = fs.readFileSync(roomTie.l1bPath, "utf-8");
	const stillGone = () => !notesRead(fs.readFileSync(roomTie.l1bPath, "utf-8")).some((line) => line.includes("delivery window is six weeks")) && !archiveIds(roomTie.agentId).includes("m-0002");
	expectRefusal(() => undoMemorySave(roomTie.agentId, archivedAt, new Date(`${RUN_DAY}T10:07:00.000Z`), { note: "m-0002" }), "memory_undo_changed_since", changedAgainOnRunDay(true), "an undo of a note archived and deleted for good in the same moment");
	assert(stillGone() && fs.readFileSync(roomTie.l1bPath, "utf-8") === tieL1b, "the refused undo of its row wrote nothing");
	// Saves from before their records kept the order they were written in: one moment, so the delete still counts as later.
	const tieRecords = createPersistentAgentInstance(roomTie.agentId).memoryEditEventDir();
	for (const file of fs.readdirSync(tieRecords)) {
		const record = JSON.parse(fs.readFileSync(path.join(tieRecords, file), "utf-8"));
		delete record.writeOrder;
		fs.writeFileSync(path.join(tieRecords, file), JSON.stringify(record));
	}
	expectRefusal(() => undoMemorySave(roomTie.agentId, archivedAt, new Date(`${RUN_DAY}T10:07:00.000Z`), { note: "m-0002" }), "memory_undo_changed_since", changedAgainOnRunDay(true), "an undo of a note archived and deleted for good in one moment, in records with no order");
	assert(stillGone(), "the refused undo of an older record's row brings nothing back");
	// A Memorize's whole save goes back as a file while it is the newest change: a delete for good in its moment counts as newer.
	const roomTieWhole = createRoom("Memory Undo Same Moment Whole Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const tieSave = await memorize(roomTieWhole.agentId);
	const tieRow = tieSave.archived[0];
	assert(tieRow, "this run archives a note the save could put back");
	writeMemoryDocument(roomTieWhole.agentId, loadMemoryDocument(roomTieWhole.agentId).doc, { why: "user_edit", snapshotLabel: "edit", operation: "archive_delete", archiveDeleteIds: [tieRow], notesDeletedForGood: [], now: SAVED_AT });
	const tieGoneWords = (l1b: string) => notesRead(l1b).filter((line) => JSON.parse(line)[0] === tieRow.replace(/-v\d+$/, ""));
	const tieWordsBefore = tieGoneWords(fs.readFileSync(roomTieWhole.l1bPath, "utf-8"));
	const whole = undoMemorySave(roomTieWhole.agentId, tieSave.saveId, UNDONE_AT);
	assert(!archiveIds(roomTieWhole.agentId).includes(tieRow), `the whole undo doesn't bring back the archive row deleted for good in its moment, got ${JSON.stringify(archiveIds(roomTieWhole.agentId))}`);
	assert(JSON.stringify(tieGoneWords(fs.readFileSync(roomTieWhole.l1bPath, "utf-8"))) === JSON.stringify(tieWordsBefore) && whole.left.some((left) => left.note === tieRow.replace(/-v\d+$/, "")), `the whole undo leaves that note as it is and names it, got ${JSON.stringify({ left: whole.left, now: tieGoneWords(fs.readFileSync(roomTieWhole.l1bPath, "utf-8")), was: tieWordsBefore })}`);
	// The same through the Archived notes' own delete, which leaves the notes file as it is: the file the save replaced
	// would go back whole, the deleted words with it, were the delete not counted as newer.
	const roomTieFile = createRoom("Memory Undo Same Moment Whole File Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const tieFileSave = await memorize(roomTieFile.agentId);
	const tieFileRow = tieFileSave.archived[0];
	assert(tieFileRow, "this run archives a note the save could put back");
	deleteArchivedEntry(roomTieFile.agentId, tieFileRow, SAVED_AT);
	const tieFileWordsBefore = tieGoneWords(fs.readFileSync(roomTieFile.l1bPath, "utf-8"));
	const wholeFile = undoMemorySave(roomTieFile.agentId, tieFileSave.saveId, UNDONE_AT);
	assert(!archiveIds(roomTieFile.agentId).includes(tieFileRow) && JSON.stringify(tieGoneWords(fs.readFileSync(roomTieFile.l1bPath, "utf-8"))) === JSON.stringify(tieFileWordsBefore), `the whole undo doesn't bring back words deleted for good in its moment by the Archived notes' delete, got ${JSON.stringify({ now: tieGoneWords(fs.readFileSync(roomTieFile.l1bPath, "utf-8")), was: tieFileWordsBefore, archive: archiveIds(roomTieFile.agentId) })}`);
	assert(wholeFile.left.some((left) => left.note === tieFileRow.replace(/-v\d+$/, "")), `the whole undo names the note it left, got ${JSON.stringify(wholeFile.left)}`);
	const roomTieOther = createRoom("Memory Undo Same Moment Other Note Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const otherArchivedAt = archiveByHand(roomTieOther.agentId, "m-0002");
	const otherDoc = applyUserEdit(loadMemoryDocument(roomTieOther.agentId).doc, { op: "edit", id: "m-0003", text: "- Commercial summaries go out as two pages, numbers first.", today: RUN_DAY }).doc;
	writeMemoryDocument(roomTieOther.agentId, otherDoc, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: "m-0003", now: SAME_MOMENT });
	const otherUndo = undoMemorySave(roomTieOther.agentId, otherArchivedAt, new Date(`${RUN_DAY}T10:07:00.000Z`), { note: "m-0002" });
	assert(otherUndo.left.length === 0 && notesRead(fs.readFileSync(roomTieOther.l1bPath, "utf-8")).some((line) => line.includes("delivery window is six weeks")) && notesRead(fs.readFileSync(roomTieOther.l1bPath, "utf-8")).some((line) => line.includes("two pages")), `[control] a save in the same moment on another note leaves the archive's Undo as it is, got ${JSON.stringify(otherUndo.left)}`);
	console.log("  ok  a note archived and deleted for good in the same moment stays gone through Undo, its row or the whole save; another note's save in that moment blocks nothing");

	// =====================================================================
	// One request, two saves in one millisecond, as the server writes them: an archive that carries changed words saves
	// the words, then the archive; a tick with changed words saves the words, then the tick. Each Undo works, newest
	// first, as it does when the two saves are a millisecond apart: neither blocks the other.
	// =====================================================================
	const NEW_WORDS = "- The delivery window is five weeks from the day the order is signed.";
	const wordsThen = (agentId: string, id: string) => loadMemoryDocument(agentId).doc.topics.flatMap((topic) => topic.entries).find((entry) => entry.id === id);
	const roomPair = createRoom("Memory Undo One Request Archive Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const pairEdited = applyUserEdit(loadMemoryDocument(roomPair.agentId).doc, { op: "edit", id: "m-0002", text: NEW_WORDS, today: RUN_DAY }).doc;
	const pairEditAt = writeMemoryDocument(roomPair.agentId, pairEdited, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: "m-0002", now: SAME_MOMENT }).memoryEditId;
	const pairTopic = pairEdited.topics.find((topic) => topic.entries.some((entry) => entry.id === "m-0002"))!;
	const pairArchived = applyUserEdit(pairEdited, { op: "delete", id: "m-0002" });
	const pairArchiveAt = writeMemoryDocument(roomPair.agentId, pairArchived.doc, { why: "user_edit", snapshotLabel: "edit", operation: "delete", entryId: "m-0002", archiveAppend: [{ entry: pairArchived.archived!, why: "user", topic: pairTopic.title, section: pairTopic.section }], now: SAME_MOMENT }).memoryEditId;
	assert(archiveIds(roomPair.agentId).includes("m-0002") && !wordsThen(roomPair.agentId, "m-0002"), "the note with its new words is in the archive");
	const pairArchiveUndo = undoMemorySave(roomPair.agentId, pairArchiveAt, new Date(`${RUN_DAY}T10:07:00.000Z`), { note: "m-0002" });
	assert(pairArchiveUndo.left.length === 0 && wordsThen(roomPair.agentId, "m-0002")?.text.trim() === NEW_WORDS && !archiveIds(roomPair.agentId).includes("m-0002"), `Undo of the archive brings the note back with its new words, got ${JSON.stringify({ left: pairArchiveUndo.left, note: wordsThen(roomPair.agentId, "m-0002")?.text })}`);
	const pairEditUndo = undoMemorySave(roomPair.agentId, pairEditAt, new Date(`${RUN_DAY}T10:08:00.000Z`), { note: "m-0002" });
	assert(pairEditUndo.left.length === 0 && wordsThen(roomPair.agentId, "m-0002")?.text.includes("six weeks"), `then Undo of the words puts the old words back, got ${JSON.stringify({ left: pairEditUndo.left, note: wordsThen(roomPair.agentId, "m-0002")?.text })}`);
	const roomPairTick = createRoom("Memory Undo One Request Tick Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const TICK_WORDS = "- Chase the vendor for the countersigned addendum.";
	const tickEdited = applyUserEdit(loadMemoryDocument(roomPairTick.agentId).doc, { op: "edit", id: "m-0201", text: TICK_WORDS, today: RUN_DAY }).doc;
	const tickEditAt = writeMemoryDocument(roomPairTick.agentId, tickEdited, { why: "user_edit", snapshotLabel: "edit", operation: "edit", entryId: "m-0201", now: SAME_MOMENT }).memoryEditId;
	const tickAt = writeMemoryDocument(roomPairTick.agentId, applyUserEdit(tickEdited, { op: "status", id: "m-0201", status: "done", today: RUN_DAY }).doc, { why: "user_edit", snapshotLabel: "edit", operation: "status", entryId: "m-0201", now: SAME_MOMENT }).memoryEditId;
	assert(wordsThen(roomPairTick.agentId, "m-0201")?.status === "done", "the item is ticked with its new words");
	const tickUndo = undoMemorySave(roomPairTick.agentId, tickAt, new Date(`${RUN_DAY}T10:07:00.000Z`), { note: "m-0201" });
	assert(tickUndo.left.length === 0 && wordsThen(roomPairTick.agentId, "m-0201")?.status !== "done" && wordsThen(roomPairTick.agentId, "m-0201")?.text.trim() === TICK_WORDS, `Undo of the tick opens the item again with its new words, got ${JSON.stringify({ left: tickUndo.left, item: wordsThen(roomPairTick.agentId, "m-0201") })}`);
	const tickWordsUndo = undoMemorySave(roomPairTick.agentId, tickEditAt, new Date(`${RUN_DAY}T10:08:00.000Z`), { note: "m-0201" });
	assert(tickWordsUndo.left.length === 0 && wordsThen(roomPairTick.agentId, "m-0201")?.text.includes("signed addendum") && !wordsThen(roomPairTick.agentId, "m-0201")?.text.includes("countersigned"), `then Undo of the words puts the old words back, got ${JSON.stringify({ left: tickWordsUndo.left, item: wordsThen(roomPairTick.agentId, "m-0201")?.text })}`);
	console.log("  ok  one request's two saves in one millisecond, words then archive or words then tick: each Undo works, newest first");

	// =====================================================================
	// The limit was changed by hand after the save: it is the person's now, and
	// the undo leaves it alone without a word.
	// =====================================================================
	const roomD = createRoom("Memory Undo Limit Changed Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const changedSave = await memorize(roomD.agentId, SAVED_AT, RAISED_LIMIT);
	assert(changedSave.raisedFrom === MEMORY_BUDGET_DEFAULT_TOKENS, "the save recorded the raise");
	const HAND_SET_LIMIT = 40_000;
	writePersistentRoomMaintenanceSettings(roomD.agentId, { memoryBudgetTokens: HAND_SET_LIMIT });
	const undoneChanged = undoMemorySave(roomD.agentId, changedSave.saveId, UNDONE_AT);
	assert(undoneChanged.limitLoweredTo === undefined && readPersistentRoomMaintenanceSettings(roomD.agentId).memoryBudgetTokens === HAND_SET_LIMIT, `a limit the person changed since the save is left alone, got ${JSON.stringify({ limitLoweredTo: undoneChanged.limitLoweredTo, setting: readPersistentRoomMaintenanceSettings(roomD.agentId).memoryBudgetTokens })}`);
	assert(undoneChanged.memoryBudget.budgetTokens === HAND_SET_LIMIT, `the budget block carries the limit the person set, got ${JSON.stringify(undoneChanged.memoryBudget)}`);
	const changedRecord = JSON.parse(fs.readFileSync(path.join(root, roomD.agentId, "events", "memory-edit", `${undoneChanged.undoId}.json`), "utf-8"));
	assert(!("limitLoweredTo" in changedRecord), "and its record says nothing about the limit");

	// =====================================================================
	// A save made against the saved limit: nothing to lower, nothing said.
	// =====================================================================
	const roomE = createRoom("Memory Undo Unraised Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const plainSave = await memorize(roomE.agentId);
	assert(plainSave.raisedFrom === undefined, `a save against the saved limit records no raise, got ${JSON.stringify(plainSave.raisedFrom)}`);
	const undonePlain = undoMemorySave(roomE.agentId, plainSave.saveId, UNDONE_AT);
	assert(undonePlain.limitLoweredTo === undefined && readPersistentRoomMaintenanceSettings(roomE.agentId).memoryBudgetTokens === MEMORY_BUDGET_DEFAULT_TOKENS && undonePlain.memoryBudget.budgetTokens === MEMORY_BUDGET_DEFAULT_TOKENS, `undoing a save that raised nothing leaves the limit as it is and says nothing, got ${JSON.stringify({ limitLoweredTo: undonePlain.limitLoweredTo, memoryBudget: undonePlain.memoryBudget })}`);

	// =====================================================================
	// The limit was raised on the first read, before any run: the setting was
	// written then, the run carries where it came from, the save records it
	// without calling it the card's raise, and the undo takes it back down.
	// =====================================================================
	const roomF = createRoom("Memory Undo First Read Raise Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	writePersistentRoomMaintenanceSettings(roomF.agentId, { memoryBudgetTokens: RAISED_LIMIT });
	const firstReadSave = await memorize(roomF.agentId, SAVED_AT, undefined, MEMORY_BUDGET_DEFAULT_TOKENS);
	assert(firstReadSave.raisedFrom === MEMORY_BUDGET_DEFAULT_TOKENS && readPersistentRoomMaintenanceSettings(roomF.agentId).memoryBudgetTokens === RAISED_LIMIT, `a save after a first-read raise records the limit before it and leaves the raised limit in place, got ${JSON.stringify({ raisedFrom: firstReadSave.raisedFrom, setting: readPersistentRoomMaintenanceSettings(roomF.agentId).memoryBudgetTokens })}`);
	const undoneFirstRead = undoMemorySave(roomF.agentId, firstReadSave.saveId, UNDONE_AT);
	assert(undoneFirstRead.limitLoweredTo === MEMORY_BUDGET_DEFAULT_TOKENS && readPersistentRoomMaintenanceSettings(roomF.agentId).memoryBudgetTokens === MEMORY_BUDGET_DEFAULT_TOKENS && undoneFirstRead.memoryBudget.budgetTokens === MEMORY_BUDGET_DEFAULT_TOKENS, `undoing that save lowers the limit to where the first read raised it from, got ${JSON.stringify({ limitLoweredTo: undoneFirstRead.limitLoweredTo, setting: readPersistentRoomMaintenanceSettings(roomF.agentId).memoryBudgetTokens, memoryBudget: undoneFirstRead.memoryBudget })}`);

	// A limitRaisedFrom that is not below the limit the room holds is not a
	// raise: the save records nothing and the undo lowers nothing.
	const roomG = createRoom("Memory Undo Bogus Raise Smoke Room", (agentId) => memoryFixture(agentId, [FOLDED_SESSION]));
	const bogusSave = await memorize(roomG.agentId, SAVED_AT, undefined, MEMORY_BUDGET_DEFAULT_TOKENS + 10_000);
	assert(bogusSave.raisedFrom === undefined, `a limitRaisedFrom above the room's limit is ignored, got ${JSON.stringify(bogusSave.raisedFrom)}`);
	const undoneBogus = undoMemorySave(roomG.agentId, bogusSave.saveId, UNDONE_AT);
	assert(undoneBogus.limitLoweredTo === undefined && readPersistentRoomMaintenanceSettings(roomG.agentId).memoryBudgetTokens === MEMORY_BUDGET_DEFAULT_TOKENS, `and its undo leaves the limit alone, got ${JSON.stringify({ limitLoweredTo: undoneBogus.limitLoweredTo, setting: readPersistentRoomMaintenanceSettings(roomG.agentId).memoryBudgetTokens })}`);

	// =====================================================================
	// A save written by the Review that came before the run: it has no rows,
	// so while it is the newest change it goes back whole, as it always could,
	// and once another save follows it, it cannot be undone.
	// =====================================================================
	const roomB = createRoom("Memory Undo Review Smoke Room", reviewSourceL1b);
	const beforeReview = fs.readFileSync(roomB.l1bPath, "utf-8");
	const reviewSaveId = legacyReviewSave(roomB.agentId, roomB.l1bPath, SAVED_AT);
	const afterReview = fs.readFileSync(roomB.l1bPath, "utf-8");
	assert(afterReview !== beforeReview, "the fixture should leave a memory the old Review rewrote");
	assert(historyFor(roomB.agentId).some((event) => event.id === reviewSaveId), "a room that saved with the old Review still shows that save in its history");

	const reviewEvent = historyFor(roomB.agentId).find((event) => event.id === reviewSaveId);
	assert(reviewEvent && reviewEvent.changes === undefined && reviewEvent.diffable === true, `the old Review's row keeps "What changed" and has no rows, got ${JSON.stringify(reviewEvent)}`);
	const undoneReview = undoMemorySave(roomB.agentId, reviewSaveId, UNDONE_AT, { requestId: "old-review-click" });
	assert(fs.readFileSync(roomB.l1bPath, "utf-8") === beforeReview, "an undo puts the memory from before an old Review back byte for byte");
	assert(undoneReview.undone.kind === "review" && undoneReview.undone.saveId === reviewSaveId && undoneReview.undone.approvedAt === SAVED_AT.toISOString(), `the undo names the Review it took back and when it was saved, got ${JSON.stringify(undoneReview.undone)}`);
	assert(undoneReview.limitLoweredTo === undefined && undoneReview.left.length === 0, `an old Review raised no limit and left nothing, got ${JSON.stringify(undoneReview)}`);
	const reviewHistory = historyFor(roomB.agentId);
	assert(reviewHistory.find((event) => event.id === reviewSaveId)?.undone === true, "the history marks the undone old Review");
	assert(reviewHistory.find((event) => event.kind === "undo")?.undoneKind === "review", "the undo row says which kind of save it took back");
	const afterReviewUndo = fs.readFileSync(roomB.l1bPath, "utf-8");
	assert(undoMemorySave(roomB.agentId, reviewSaveId, UNDONE_AT, { requestId: "old-review-click" }).alreadyUndone === true, "the same Undo sent again answers that it is undone");
	assert(undoMemorySave(roomB.agentId, reviewSaveId, UNDONE_AT, { requestId: "old-review-other-window" }).alreadyUndone === true, "an Undo of it from another window, with that window's own id, answers that it is undone too");
	assert(fs.readFileSync(roomB.l1bPath, "utf-8") === afterReviewUndo, "neither wrote anything");

	const roomOlder = createRoom("Memory Undo Older Review Smoke Room", reviewSourceL1b);
	const olderReviewId = legacyReviewSave(roomOlder.agentId, roomOlder.l1bPath, SAVED_AT);
	legacyReviewSave(roomOlder.agentId, roomOlder.l1bPath, new Date(SAVED_AT.getTime() + 60_000));
	const afterLater = fs.readFileSync(roomOlder.l1bPath, "utf-8");
	expectRefusal(() => undoMemorySave(roomOlder.agentId, olderReviewId, UNDONE_AT), "memory_undo_row", /^This change can't be undone\.$/, "an old Review's save with a later save after it");
	assert(fs.readFileSync(roomOlder.l1bPath, "utf-8") === afterLater, "the refused undo wrote nothing");

	// =====================================================================
	// A learn's save (memory-learn.ts): Undo on its line takes the whole learn
	// back, the changes it left held for her included, and that stretch of the
	// chat is not learned again. While an answer runs it is refused, as every
	// memory write is, and it works once the answer ends. A learn calls the
	// real provider path, so these rows run on the local stand-in model.
	// =====================================================================
	{
		const { learnRooms, startLearnModel, writeLearnModelSettings, chatLinesOf, factsReply } = await import("./smoke-learn-model.js");
		await import("../src/room-settings-routes.js");
		const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
		app.log.level = "silent";
		const { readHeldChanges } = await import("../src/memory-apply.js");
		const { MEMORY_ROOM_BUSY_SENTENCE } = await import("../src/memory-entries-store.js");
		const { beginPersistentAgentTurn, finishPersistentAgentTurn, getPersistentAgentThread } = await import("../src/persistent-agents.js");
		const { learnedLineText, readRoomChange } = await import("../src/thread-items-by-id.js");
		const learn = await import("../src/memory-learn.js");
		const chat = { provider: "openai-compatible", model: "gpt-5.5" };
		const stand = await startLearnModel();
		writeLearnModelSettings({ agentDir: process.env.EXXPERTS_CODING_AGENT_DIR!, appDir: smokeAppDir, url: stand.url, models: [{ id: chat.model, contextWindow: 128_000 }] });
		const threadCwd = path.join(tempHome, "learn-cwd");
		fs.mkdirSync(threadCwd, { recursive: true });
		const kit = await learnRooms({ root, cwd: threadCwd, chat, model: stand });
		try {
			const room = kit.makeRoom("undo a learn");
			kit.said(room, "FACT the pricing follows the volume schedule.");
			await kit.learnNow(room);
			const pricing = kit.notesOf(room.agentId).find((entry) => entry.text.includes("volume schedule"))!;
			kit.said(room, "FACT the depot moves to Kassel.");
			kit.said(room, "The pricing now follows the signed addendum.");
			stand.holdIf = () => true;
			stand.replyFor = (call) => {
				const ref = (words: string) => chatLinesOf(call.prompt).find((line) => line.text.includes(words))?.ref ?? "M1";
				return `\`\`\`json\n${JSON.stringify({ ops: [
					{ op: "add", topic: "Facts", text: "The depot moves to Kassel.", sources: [ref("Kassel")] },
					{ op: "change", id: pricing.id, text: "The pricing follows the signed addendum.", sources: [ref("addendum")] },
				] })}\n\`\`\``;
			};
			let saveId: string | null = null;
			const stop = learn.onLearnSaved((saved) => { if (saved.agentId === room.agentId) saveId = saved.saveId; });
			learn.requestLearn(room.agentId, room.threadId, "now");
			await waitUntil(() => stand.held.length === 1, "the second learn has read memory");
			// She changes the pricing note while the learn works: its change to that note stands as a note of its own beside it.
			const edit = await app.inject({ method: "PUT", url: `/api/persistent-agents/${room.agentId}/memory/entries/${pricing.id}`, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { text: "- The pricing follows her own words." } });
			assert(edit.statusCode === 200, `her edit saves while the learn works, got ${edit.statusCode} ${edit.body}`);
			await kit.letHeldGo();
			stop();
			stand.replyFor = (call) => factsReply(call.prompt);
			assert(saveId && kit.noteTexts(room.agentId).includes("depot moves to Kassel") && kit.noteTexts(room.agentId).includes("signed addendum") && kit.noteTexts(room.agentId).includes("her own words") && readHeldChanges(room.agentId).length === 0, "the learn added a note, set its change to her note beside it, and left nothing waiting for her pick");
			const memoryBefore = kit.notesOf(room.agentId).filter((entry) => !entry.text.includes("Kassel") && !entry.text.includes("signed addendum")).map((entry) => `${entry.id} ${entry.text}`).join("\n");

			// While an answer runs, Undo is refused as every memory write is.
			const turn = beginPersistentAgentTurn(room.agentId, room.threadId);
			expectRefusal(() => undoMemorySave(room.agentId, saveId, UNDONE_AT), "memory_room_busy", new RegExp(`^${MEMORY_ROOM_BUSY_SENTENCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "an Undo of a learn while an answer runs");
			assert(kit.noteTexts(room.agentId).includes("depot moves to Kassel"), "the refused Undo wrote nothing");
			finishPersistentAgentTurn(room.agentId, room.threadId, { turnId: turn.turnId, terminalReason: "completed" } as any);

			const undone = undoMemorySave(room.agentId, saveId, UNDONE_AT);
			assert(undone.undone.kind === "chat-learn" && undone.undone.saveId === saveId, `the Undo names the learn it took back, got ${JSON.stringify(undone.undone)}`);
			const memoryAfter = kit.notesOf(room.agentId).map((entry) => `${entry.id} ${entry.text}`).join("\n");
			const sorted = (text: string) => text.split("\n").sort().join("\n");
			assert(sorted(memoryAfter) === sorted(memoryBefore), `every note is as it was before the learn, got ${memoryAfter}`);
			// A note a whole save added leaves with it; its words stay in the save's rows.
			assert(JSON.stringify(buildRoomMemoryHistory(room.agentId)).includes("The depot moves to Kassel."), "the note the learn added leaves memory, its words kept in the learn's rows in History");
			assert(!kit.noteTexts(room.agentId).includes("signed addendum") && kit.noteTexts(room.agentId).includes("her own words"), "the note it set beside hers leaves too, and her words stay");
			const line = getPersistentAgentThread(room.agentId, room.threadId)!.items.map((item: any) => readRoomChange(item.roomChange)).find((change) => change?.kind === "learned" && change.saveId === saveId);
			assert(line?.kind === "learned" && learnedLineText(line) === "Learned up to here · Undone", `the line says the learn is undone, got ${line?.kind === "learned" ? learnedLineText(line) : "no line"}`);
			assert((await kit.learnNow(room)).length === 0, "that stretch is not learned again");
			console.log("  ok  Undo on a learn's line takes the whole learn back, the note it set beside hers included; refused while an answer runs, it works once the answer ends");
		} finally {
			stand.close();
		}
	}

	console.log("memory-undo smoke: PASS");
} finally {
	fs.rmSync(tempHome, { recursive: true, force: true });
}
