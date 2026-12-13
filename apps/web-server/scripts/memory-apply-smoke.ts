// One way to save a run's changes: by note id, onto memory as it now stands
// (memory-apply.ts), on real rooms in a temp HOME.
//
// The rows here hold what the save promises whatever run calls it: each row
// lands on the note with its id now, an apply sent twice with one run id writes
// once, a note she added under the id the run also took keeps it and the run's
// gets a new one, a cut after the held changes and before memory leaves them
// held and nothing saved (the retry saves once), a note a caller names is held
// as hers, a note she took out is held and never comes back by itself, the
// eraser leaves no held change naming the note, and her pick saves what it
// names. On a shared server the apply and the pick throw.
//
// Then the room's server runs in this process, with a page open on its live
// connection: the page hears memory_changed once after an apply, her pick, an
// edit from another device and an Undo, and not after a refused edit or a save
// in another room; a save a caller lets land while the room answers lands, and
// the room's next request keeps its start text. On a shared server, only the
// pages of people who may use the room hear it (a spawned server).
//
// Offline: a local stand-in model on 127.0.0.1, no provider.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { OLD_NOTES_TASK, SUMMARIES_TASK } from "./smoke-learn-model.js";
import { waitEvery } from "./smoke-wait.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-apply-smoke-home-"));
const root = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
// The server this smoke starts in its own process reads its port and its token at import: set before any import.
const port = await freePort();
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXETA_HOME: repoRoot, PORT: String(port), LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const { applyNoteChangesLocked, answerHeldChange, eraseHeldChangesOfNotesLocked, readHeldChanges, setMemoryApplyCutForTests } = await import("../src/memory-apply.js");
const { createPersistentAgentFromScaffoldInput, createPersistentAgentInstance } = await import("../src/persistent-agents.js");
const { addMemoryEntry } = await import("../src/memory-entries-api.js");
const { loadMemoryDocument, readArchive, writeMemoryDocument } = await import("../src/memory-entries-store.js");
const { applyUserEdit, findEntryLocation, restoreEntry } = await import("../src/memory-entries.js");
const { undoMemorySave } = await import("../src/memory-undo.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { registerServerHooks } = await import("../src/server-hooks.js");

type Row = Parameters<typeof applyNoteChangesLocked>[1]["rows"][number];

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// --- Fixtures -----------------------------------------------------------------

function entryLine(id: string, kind: string, saved: string, text: string, extra = ""): string {
	return `<!-- e: id=${id} kind=${kind} saved=${saved}${extra ? ` ${extra}` : ""} refs=0 -->\n${text}\n`;
}

const NOTES = {
	pricing: { id: "m-0001", topic: "Commercial terms", text: "- The pricing follows the volume schedule agreed in September." },
	window: { id: "m-0002", topic: "Commercial terms", text: "- The delivery window is six weeks from signing." },
	summaries: { id: "m-0003", topic: "Working style", text: "- Commercial summaries go out as one page, numbers first." },
} as const;

function memoryFixture(agentId: string): string {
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
		entryLine(NOTES.pricing.id, "fact", "2026-09-01", NOTES.pricing.text),
		entryLine(NOTES.window.id, "fact", "2026-09-01", NOTES.window.text),
		"### Working style",
		"",
		entryLine(NOTES.summaries.id, "practice", "2026-09-02", NOTES.summaries.text),
		"## Active Items",
		"",
		"## Recent Context",
		"",
		"### RC-0001 | OPEN | 2026-09-11 | Addendum signed",
		"",
		"**Session arc:** The addendum came back signed.",
		"",
		"### RC-0002 | OPEN | 2026-09-12 | Invoicing",
		"",
		"**Session arc:** Invoicing days were discussed.",
		"",
	].join("\n");
}

function createRoom(displayName: string): string {
	const agentId = createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	fs.writeFileSync(path.join(root, agentId, "L1b", "current.md"), memoryFixture(agentId), { mode: 0o600 });
	return agentId;
}

function readMemory(agentId: string): string {
	return fs.readFileSync(path.join(root, agentId, "L1b", "current.md"), "utf-8");
}

function sideOf(agentId: string, id: string) {
	const found = findEntryLocation(loadMemoryDocument(agentId, { migrate: false }).doc, id);
	return found ? { topic: found.topic.title, section: found.topic.section, entry: structuredClone(found.entry) } : null;
}

function editRecords(agentId: string): string[] {
	try {
		return fs.readdirSync(createPersistentAgentInstance(agentId).memoryEditEventDir()).filter((file) => file.endsWith(".json"));
	} catch {
		return [];
	}
}

const sha = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
const READ_AT = "2026-09-13T09:00:00.000Z";

/** The run's rows as a Memorize over the fixture leaves them: one note reworded, one taken out to the archive, one added, one page folded. */
function memorizeRows(agentId: string): { rows: Row[]; archiveAppend: NonNullable<Parameters<typeof applyNoteChangesLocked>[1]["archiveAppend"]> } {
	const pricing = sideOf(agentId, NOTES.pricing.id)!;
	const windowNote = sideOf(agentId, NOTES.window.id)!;
	const added = { topic: "Commercial terms", section: "Deep Memory" as const, entry: { id: "m-0300", kind: "fact" as const, saved: "2026-09-13", pinned: false, text: "- The signed addendum is on file with the vendor." } };
	return {
		rows: [
			{ what: "note", id: NOTES.pricing.id, before: pricing, after: { ...pricing, entry: { ...pricing.entry, text: "- The pricing follows the volume schedule, as the signed addendum confirms." } } },
			{ what: "note", id: NOTES.window.id, before: windowNote, after: null, archived: [NOTES.window.id] },
			{ what: "note", id: "m-0300", before: null, after: added },
			{ what: "page", id: "RC-0001", before: { label: "RC-0001", title: "Addendum signed", text: "### RC-0001 | OPEN | 2026-09-11 | Addendum signed" }, after: null },
		],
		archiveAppend: [{ entry: windowNote.entry, why: "budget", topic: windowNote.topic, section: windowNote.section }],
	};
}

const apply = (agentId: string, changes: Parameters<typeof applyNoteChangesLocked>[1], options: Partial<Parameters<typeof applyNoteChangesLocked>[2]> = {}) =>
	withRoomSaveLock(agentId, () => applyNoteChangesLocked(agentId, changes, { why: "absorb", snapshotLabel: "absorb", unseen: false, whileAnswering: "refuse", ...options }));

let failures = 0;
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		console.log(`ok - ${name}`);
	} catch (error) {
		failures++;
		console.error(`not ok - ${name}: ${(error as Error).stack ?? error}`);
	}
}

// --- Rows ---------------------------------------------------------------------

await row("rows land by note id on memory as it now stands, and every other note stays as it was", async () => {
	const agentId = createRoom("Apply Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	const answer = await apply(agentId, { runKind: "memorize", runId: "run-plain", readAt: READ_AT, rows, archiveAppend });
	assert(answer.written !== null, "the apply writes memory");
	assert(answer.held.length === 0, `nothing of hers changed, so nothing is held: ${JSON.stringify(answer.held)}`);
	assert(JSON.stringify(answer.applied.sort()) === JSON.stringify(["m-0001", "m-0002", "m-0300"]), `each row applied: ${JSON.stringify(answer.applied)}`);
	const memory = readMemory(agentId);
	assert(memory.includes("as the signed addendum confirms"), "the reworded note is in memory");
	assert(!memory.includes(NOTES.window.text), "the note the run took out is out of memory");
	assert(readArchive(agentId).some((entry) => entry.id === NOTES.window.id && entry.why === "budget"), "and it is in the archive");
	assert(memory.includes("The signed addendum is on file"), "the added note is in memory under its id");
	assert(sideOf(agentId, "m-0300") !== null, "the added note keeps the run's id");
	assert(memory.includes(NOTES.summaries.text), "a note the run never touched stays");
	assert(!memory.includes("### RC-0001") && memory.includes("### RC-0002"), "the folded page goes, the other page stays");
	assert(answer.written.budget.budgetTokens > 0, "the answer carries the write's own budget");
});

await row("an apply sent twice with one run id writes once and answers as the first did", async () => {
	const agentId = createRoom("Twice Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	const first = await apply(agentId, { runKind: "memorize", runId: "run-twice", readAt: READ_AT, rows, archiveAppend });
	const records = editRecords(agentId).length;
	const memory = readMemory(agentId);
	const second = await apply(agentId, { runKind: "memorize", runId: "run-twice", readAt: READ_AT, rows, archiveAppend });
	assert(editRecords(agentId).length === records, "the second apply writes no record");
	assert(readMemory(agentId) === memory, "the second apply leaves memory as the first left it");
	assert(second.written?.memoryEditId === first.written?.memoryEditId, `the second answer names the first save: ${second.written?.memoryEditId} vs ${first.written?.memoryEditId}`);
	assert(JSON.stringify(second.applied) === JSON.stringify(first.applied) && JSON.stringify(second.held) === JSON.stringify(first.held), "and the same notes");
});

await row("a note she adds under the id the run also took stays hers; the run's is saved under a new id", async () => {
	const agentId = createRoom("Same Id Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	// Her Add mints from the same counter the run read: m-0300.
	await withRoomSaveLock(agentId, () => addMemoryEntry(agentId, { kind: "fact", topic: "Working style", text: "- Her own note, added while the run worked." }));
	const hers = sideOf(agentId, "m-0300");
	assert(hers?.entry.text === "- Her own note, added while the run worked.", "her add took m-0300");
	const answer = await apply(agentId, { runKind: "memorize", runId: "run-same-id", readAt: READ_AT, rows, archiveAppend });
	const minted = answer.renamed["m-0300"];
	assert(minted && minted !== "m-0300", `the run's note is renamed: ${JSON.stringify(answer.renamed)}`);
	assert(JSON.stringify(sideOf(agentId, "m-0300")) === JSON.stringify(hers), "her note is untouched");
	assert(sideOf(agentId, minted)?.entry.text === "- The signed addendum is on file with the vendor.", "the run's note is saved under its new id");
	assert(answer.applied.includes(minted) && !answer.applied.includes("m-0300"), "applied names the new id");
	const next = loadMemoryDocument(agentId, { migrate: false }).doc.nextEntryNumber;
	assert(next > Number(minted.slice(2)), `the counter moves past the new id: ${next}`);
});

await row("a kept pair whose new note is saved under a new id names that id on both notes", async () => {
	const agentId = createRoom("Pair Id Room");
	const summaries = sideOf(agentId, NOTES.summaries.id)!;
	const added = { topic: "Working style", section: "Deep Memory" as const, entry: { id: "m-0300", kind: "fact" as const, saved: "2026-09-13", pinned: false, learned: "2026-09-13", disagrees: NOTES.summaries.id, text: "- Summaries now go out as two pages." } };
	const rows: Row[] = [
		{ what: "note", id: NOTES.summaries.id, before: summaries, after: { ...summaries, entry: { ...summaries.entry, learned: "2026-09-02", disagrees: "m-0300" } } },
		{ what: "note", id: "m-0300", before: null, after: added },
	];
	await withRoomSaveLock(agentId, () => addMemoryEntry(agentId, { kind: "fact", topic: "Commercial terms", text: "- Her own note, added while the run worked." }));
	const answer = await apply(agentId, { runKind: "memorize", runId: "run-pair-id", readAt: READ_AT, rows });
	const minted = answer.renamed["m-0300"];
	assert(minted && sideOf(agentId, minted)?.entry.disagrees === NOTES.summaries.id, `the run's new note is saved under a new id, naming the kept note: ${JSON.stringify(answer.renamed)}`);
	assert(sideOf(agentId, NOTES.summaries.id)?.entry.disagrees === minted, `the kept note names the new id, not her note's, got ${sideOf(agentId, NOTES.summaries.id)?.entry.disagrees}`);
	assert(sideOf(agentId, "m-0300")?.entry.disagrees === undefined, "her note names nothing");
});

await row("a change only to fields she does not see lands when every change she would see is held", async () => {
	const agentId = createRoom("Tried Held Room");
	const summaries = sideOf(agentId, NOTES.summaries.id)!;
	const pricing = sideOf(agentId, NOTES.pricing.id)!;
	const rows: Row[] = [
		{ what: "note", id: NOTES.pricing.id, before: pricing, after: { ...pricing, entry: { ...pricing.entry, text: "- The pricing follows the signed addendum." } } },
		{ what: "note", id: NOTES.summaries.id, before: summaries, after: { ...summaries, entry: { ...summaries.entry, tried: ["synthetic/room-model"] } } },
	];
	const readAt = await readMoment();
	herEdit(agentId, "edit");
	const answer = await apply(agentId, { runKind: "memorize", runId: "run-tried-held", readAt, rows });
	const held = readHeldChanges(agentId);
	assert(answer.held.length === 1 && held.length === 1 && held[0].noteId === NOTES.pricing.id, `her note's change is held: ${JSON.stringify(held.map((change) => change.noteId))}`);
	assert(sideOf(agentId, NOTES.pricing.id)?.entry.text === "- Her pricing words.", "her words stay");
	assert(JSON.stringify(sideOf(agentId, NOTES.summaries.id)?.entry.tried) === JSON.stringify(["synthetic/room-model"]), `the re-read's mark is saved, got ${JSON.stringify(sideOf(agentId, NOTES.summaries.id)?.entry)}`);
});

await row("a cut after the held changes and before memory leaves them held and nothing saved; the retry saves once", async () => {
	const agentId = createRoom("Cut Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	const summaries = sideOf(agentId, NOTES.summaries.id)!;
	const withHeld: Row[] = [...rows, { what: "note", id: NOTES.summaries.id, before: summaries, after: { ...summaries, entry: { ...summaries.entry, text: "- Summaries are one page." } } }];
	const before = sha(readMemory(agentId));
	const records = editRecords(agentId).length;
	setMemoryApplyCutForTests("after-held");
	let cut = false;
	try {
		await apply(agentId, { runKind: "memorize", runId: "run-cut", readAt: READ_AT, rows: withHeld, archiveAppend, holdNoteIds: [NOTES.summaries.id] });
	} catch {
		cut = true;
	} finally {
		setMemoryApplyCutForTests(null);
	}
	assert(cut, "the cut stops the apply");
	assert(sha(readMemory(agentId)) === before && editRecords(agentId).length === records, "nothing was saved");
	assert(readHeldChanges(agentId).length === 1, `the change to her note is held: ${readHeldChanges(agentId).length}`);
	const retry = await apply(agentId, { runKind: "memorize", runId: "run-cut", readAt: READ_AT, rows: withHeld, archiveAppend, holdNoteIds: [NOTES.summaries.id] });
	assert(retry.written !== null && editRecords(agentId).length === records + 1, "the retry saves once");
	assert(readHeldChanges(agentId).length === 1, "and holds nothing twice");
	assert(retry.held.length === 1 && retry.held[0] === readHeldChanges(agentId)[0].id, "the retry names the held change");
	const again = await apply(agentId, { runKind: "memorize", runId: "run-cut", readAt: READ_AT, rows: withHeld, archiveAppend, holdNoteIds: [NOTES.summaries.id] });
	assert(editRecords(agentId).length === records + 1 && again.written?.memoryEditId === retry.written.memoryEditId, "a third send writes nothing");
});

await row("a cut after memory landed and before the run's line is kept, with no record of the caller's own, still saves once on the retry", async () => {
	const agentId = createRoom("Cut After Memory Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	const records = editRecords(agentId).length;
	setMemoryApplyCutForTests("after-memory");
	let cut = false;
	try {
		await apply(agentId, { runKind: "memorize", runId: "run-cut-late", readAt: READ_AT, rows, archiveAppend });
	} catch {
		cut = true;
	} finally {
		setMemoryApplyCutForTests(null);
	}
	assert(cut && editRecords(agentId).length === records + 1, "the cut comes after memory landed");
	// A room moved with its folder still finds its save: the run's line names paths inside the room only.
	const receipt = fs.readFileSync(path.join(createPersistentAgentInstance(agentId).runtimeDir(), "memory-applied.json"), "utf-8");
	assert(!receipt.includes(tempHome) && receipt.includes('"state": "writing"'), `the run's line names no path outside the room: ${receipt}`);
	const retry = await apply(agentId, { runKind: "memorize", runId: "run-cut-late", readAt: READ_AT, rows, archiveAppend });
	assert(editRecords(agentId).length === records + 1, `the retry writes nothing: ${editRecords(agentId).length - records} saves`);
	assert(readMemory(agentId).split("The signed addendum is on file").length === 2, "the added note is in memory once");
	assert(retry.written !== null && JSON.stringify(retry.applied.sort()) === JSON.stringify(["m-0001", "m-0002", "m-0300"]), `the retry answers as the first apply would have: ${JSON.stringify(retry)}`);
});

await row("a note named in holdNoteIds is held as hers though she never changed it; one she took out after the read is held as changed since", async () => {
	const agentId = createRoom("Held Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	const summaries = sideOf(agentId, NOTES.summaries.id)!;
	const all: Row[] = [...rows, { what: "note", id: NOTES.summaries.id, before: summaries, after: { ...summaries, entry: { ...summaries.entry, text: "- Summaries are one page." } } }];
	// She takes the reworded note out after the run read it.
	const load = loadMemoryDocument(agentId);
	const taken = applyUserEdit(load.doc, { op: "delete", id: NOTES.pricing.id });
	writeMemoryDocument(agentId, taken.doc, { why: "user_edit", snapshotLabel: "edit", operation: "delete", entryId: NOTES.pricing.id, archiveAppend: [{ entry: taken.archived!, why: "user", topic: NOTES.pricing.topic, section: "Deep Memory" }] });
	const answer = await apply(agentId, { runKind: "chat-learn", runId: "run-held", readAt: READ_AT, rows: all, archiveAppend, holdNoteIds: [NOTES.summaries.id] }, { unseen: true });
	const held = readHeldChanges(agentId);
	const hersHeld = held.find((change) => change.noteId === NOTES.summaries.id);
	const goneHeld = held.find((change) => change.noteId === NOTES.pricing.id);
	assert(hersHeld?.why === "her-note" && hersHeld.unseen === true, `her note's change is held as hers: ${JSON.stringify(hersHeld)}`);
	assert(hersHeld.hers?.entry.text === NOTES.summaries.text && hersHeld.run?.entry.text === "- Summaries are one page.", "with both versions");
	assert(goneHeld?.why === "changed-since" && goneHeld.hers === null, `the change to the note she took out is held: ${JSON.stringify(goneHeld)}`);
	assert(sideOf(agentId, NOTES.pricing.id) === null, "the note she took out does not come back");
	assert(readMemory(agentId).includes(NOTES.summaries.text), "her note keeps her words");
	assert(answer.applied.includes("m-0300") && !readMemory(agentId).includes(NOTES.window.text), "every other change saves");
	assert(answer.held.length === 2, "the answer names both held changes");
});

await row("with no change of hers on a note the run touches, nothing is held", async () => {
	const agentId = createRoom("Quiet Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	// She changes a note the run does not touch.
	const load = loadMemoryDocument(agentId);
	writeMemoryDocument(agentId, applyUserEdit(load.doc, { op: "pin", id: NOTES.summaries.id }).doc, { why: "user_edit", snapshotLabel: "edit", operation: "pin", entryId: NOTES.summaries.id });
	const answer = await apply(agentId, { runKind: "memorize", runId: "run-quiet", readAt: READ_AT, rows, archiveAppend });
	assert(answer.held.length === 0 && readHeldChanges(agentId).length === 0, "nothing is held");
	assert(sideOf(agentId, NOTES.summaries.id)?.entry.pinned === true, "her pin stays");
});

/** Her own save on the pricing note, as the Memory pane's routes write it. */
function herEdit(agentId: string, op: "edit" | "pin" | "unpin" | "move" | "delete"): string {
	const load = loadMemoryDocument(agentId);
	const id = NOTES.pricing.id;
	if (op === "delete") {
		const taken = applyUserEdit(load.doc, { op: "delete", id });
		return writeMemoryDocument(agentId, taken.doc, { why: "user_edit", snapshotLabel: "edit", operation: "delete", entryId: id, archiveAppend: [{ entry: taken.archived!, why: "user", topic: NOTES.pricing.topic, section: "Deep Memory" }] }).memoryEditId;
	}
	const edit = op === "edit" ? { op, id, text: "- Her pricing words." } : op === "move" ? { op, id, topic: "Her topic" } : { op, id };
	return writeMemoryDocument(agentId, applyUserEdit(load.doc, edit).doc, { why: "user_edit", snapshotLabel: "edit", operation: op, entryId: id }).memoryEditId;
}

/** A time after every save so far, and every later save after it. */
async function readMoment(): Promise<string> {
	const at = Date.now();
	await waitEvery(1, 1_000)(() => Date.now() > at, "the clock moves on");
	return new Date(at).toISOString();
}

for (const kind of ["edit", "pin", "unpin", "move", "delete", "restore", "undo"] as const) {
	await row(`her ${kind} on a note after the run read memory holds the run's change to it, with hers chosen; every other change saves`, async () => {
		const agentId = createRoom(`Her ${kind} Room`);
		// The run reads memory with the pricing note pinned for an unpin, edited for an undo.
		if (kind === "unpin") herEdit(agentId, "pin");
		const editToUndo = kind === "undo" ? herEdit(agentId, "edit") : null;
		const { rows, archiveAppend } = memorizeRows(agentId);
		const readAt = await readMoment();
		if (kind === "restore") {
			herEdit(agentId, "delete");
			const load = loadMemoryDocument(agentId);
			const archived = readArchive(agentId).find((entry) => entry.id === NOTES.pricing.id)!;
			writeMemoryDocument(agentId, restoreEntry(load.doc, archived), { why: "user_edit", snapshotLabel: "edit", operation: "restore", entryId: NOTES.pricing.id, archiveRemoveIds: [NOTES.pricing.id] });
		} else if (kind === "undo") {
			undoMemorySave(agentId, editToUndo, new Date(), { note: NOTES.pricing.id });
		} else {
			herEdit(agentId, kind);
		}
		const hersNow = sideOf(agentId, NOTES.pricing.id);
		const answer = await apply(agentId, { runKind: "memorize", runId: `run-her-${kind}`, readAt, rows, archiveAppend });
		const held = readHeldChanges(agentId);
		assert(held.length === 1 && held[0].noteId === NOTES.pricing.id && held[0].why === "changed-since", `the run's change to her note is held: ${JSON.stringify(held.map((change) => [change.noteId, change.why]))}`);
		assert(JSON.stringify(held[0].hers) === JSON.stringify(hersNow) && held[0].run?.entry.text.includes("as the signed addendum confirms"), "with her version and the run's");
		assert(JSON.stringify(sideOf(agentId, NOTES.pricing.id)) === JSON.stringify(hersNow), "her note stays as she left it");
		assert(answer.applied.includes("m-0300") && answer.applied.includes(NOTES.window.id) && !readMemory(agentId).includes(NOTES.window.text), `every other change saves: ${JSON.stringify(answer.applied)}`);
	});
}

await row("a note edited in the file by hand after the read, with no save to name it, is held as hers", async () => {
	const agentId = createRoom("By Hand Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	const readAt = await readMoment();
	const file = path.join(root, agentId, "L1b", "current.md");
	fs.writeFileSync(file, readMemory(agentId).replace(NOTES.pricing.text, "- Her pricing words, typed into the file."), { mode: 0o600 });
	const answer = await apply(agentId, { runKind: "memorize", runId: "run-by-hand", readAt, rows, archiveAppend });
	const held = readHeldChanges(agentId);
	assert(held.length === 1 && held[0].noteId === NOTES.pricing.id && held[0].why === "changed-since", `the run's change to the note edited by hand is held: ${JSON.stringify(held.map((change) => change.noteId))}`);
	assert(readMemory(agentId).includes("- Her pricing words, typed into the file.") && answer.applied.includes("m-0300"), "her words stay and every other change saves");
});

await row("another run's save after the read is not hers: nothing is held", async () => {
	const agentId = createRoom("Not Hers Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	const readAt = await readMoment();
	const pricing = sideOf(agentId, NOTES.pricing.id)!;
	await apply(agentId, { runKind: "review", runId: "run-other", readAt, rows: [{ what: "note", id: NOTES.pricing.id, before: pricing, after: { ...pricing, entry: { ...pricing.entry, pinned: true } } }] });
	const answer = await apply(agentId, { runKind: "memorize", runId: "run-after-other", readAt, rows, archiveAppend });
	assert(answer.held.length === 0 && readHeldChanges(agentId).length === 0, `nothing is held: ${JSON.stringify(answer.held)}`);
});

await row("eraseHeldChangesOfNotesLocked leaves no held change naming the note, nor its words", async () => {
	const agentId = createRoom("Erase Room");
	const summaries = sideOf(agentId, NOTES.summaries.id)!;
	const pricing = sideOf(agentId, NOTES.pricing.id)!;
	const secret = "- The code word for the summaries is HELD-PLANTED-7731.";
	await apply(agentId, {
		runKind: "chat-learn",
		runId: "run-erase",
		readAt: READ_AT,
		rows: [
			{ what: "note", id: NOTES.summaries.id, before: summaries, after: { ...summaries, entry: { ...summaries.entry, text: secret } } },
			{ what: "note", id: NOTES.pricing.id, before: pricing, after: { ...pricing, entry: { ...pricing.entry, text: "- Pricing, reworded." } } },
		],
		holdNoteIds: [NOTES.summaries.id, NOTES.pricing.id],
	}, { unseen: true });
	assert(readHeldChanges(agentId).length === 2, "two changes are held");
	await withRoomSaveLock(agentId, () => eraseHeldChangesOfNotesLocked(agentId, [{ id: NOTES.summaries.id, wordings: [NOTES.summaries.text] }]));
	const left = readHeldChanges(agentId);
	assert(left.length === 1 && left[0].noteId === NOTES.pricing.id, `only the other note's change is left: ${JSON.stringify(left.map((change) => change.noteId))}`);
	const runtime = createPersistentAgentInstance(agentId).runtimeDir();
	for (const file of fs.readdirSync(runtime).filter((name) => name.startsWith("memory-"))) {
		assert(!fs.readFileSync(path.join(runtime, file), "utf-8").includes("HELD-PLANTED-7731"), `${file} keeps no word of the erased change`);
	}
});

await row("erasing a note that waits with another note's change (a merge's) takes that held change too, and its words", async () => {
	const agentId = createRoom("Erase Together Room");
	const summaries = sideOf(agentId, NOTES.summaries.id)!;
	const pricing = sideOf(agentId, NOTES.pricing.id)!;
	const secret = "- The pricing code word is TOGETHER-PLANTED-4419.";
	await apply(agentId, {
		runKind: "review",
		runId: "run-erase-together",
		readAt: READ_AT,
		rows: [
			{ what: "note", id: NOTES.summaries.id, before: summaries, after: { ...summaries, entry: { ...summaries.entry, text: "- Summaries, merged." } } },
			{ what: "note", id: NOTES.pricing.id, before: pricing, after: { ...pricing, entry: { ...pricing.entry, text: secret } } },
		],
		holdNoteIds: [NOTES.summaries.id],
		together: [[NOTES.summaries.id, NOTES.pricing.id]],
	}, { unseen: false });
	const held = readHeldChanges(agentId);
	assert(held.length === 1 && held[0].together?.[0]?.noteId === NOTES.pricing.id && sideOf(agentId, NOTES.pricing.id)?.entry.text === NOTES.pricing.text, `the group's other note waits with the held change, not saved: ${JSON.stringify(held.map((change) => [change.noteId, change.together]))}`);
	await withRoomSaveLock(agentId, () => eraseHeldChangesOfNotesLocked(agentId, [{ id: NOTES.pricing.id, wordings: [NOTES.pricing.text] }]));
	assert(readHeldChanges(agentId).length === 0, "the held change carrying the erased note goes");
	const runtime = createPersistentAgentInstance(agentId).runtimeDir();
	for (const file of fs.readdirSync(runtime).filter((name) => name.startsWith("memory-"))) {
		assert(!fs.readFileSync(path.join(runtime, file), "utf-8").includes("TOGETHER-PLANTED-4419"), `${file} keeps no word of the erased note`);
	}
});

await row("her pick saves what it names: hers writes nothing, the run's writes the run's version", async () => {
	const agentId = createRoom("Pick Room");
	const summaries = sideOf(agentId, NOTES.summaries.id)!;
	const pricing = sideOf(agentId, NOTES.pricing.id)!;
	const answer = await apply(agentId, {
		runKind: "review",
		runId: "run-pick",
		readAt: READ_AT,
		rows: [
			{ what: "note", id: NOTES.summaries.id, before: summaries, after: { ...summaries, entry: { ...summaries.entry, text: "- Summaries are one page." } } },
			{ what: "note", id: NOTES.pricing.id, before: pricing, after: { ...pricing, topic: "Pricing", entry: { ...pricing.entry, text: "- Pricing, reworded." } } },
		],
		holdNoteIds: [NOTES.summaries.id, NOTES.pricing.id],
	});
	assert(answer.written === null, "every row held: nothing is written");
	const [first, second] = readHeldChanges(agentId);
	const memory = readMemory(agentId);
	const records = editRecords(agentId).length;
	const kept = await answerHeldChange(agentId, first.id, "hers");
	assert(kept.saveId === null && readMemory(agentId) === memory && editRecords(agentId).length === records, "hers writes nothing");
	const used = await answerHeldChange(agentId, second.id, "run");
	assert(used.saveId && editRecords(agentId).length === records + 1, "the run's version is one save");
	const now = sideOf(agentId, NOTES.pricing.id);
	assert(now?.entry.text === "- Pricing, reworded." && now.topic === "Pricing", `the run's version is in memory: ${JSON.stringify(now)}`);
	assert(readHeldChanges(agentId).length === 0, "both held changes are gone");
	// The same pick sent again after its answer was lost gets the first answer and writes nothing; the other pick finds nothing waiting.
	const memoryAfter = readMemory(agentId);
	const again = await answerHeldChange(agentId, second.id, "run");
	assert(again.saveId === used.saveId && readMemory(agentId) === memoryAfter && editRecords(agentId).length === records + 1, `the same pick sent again answers as the first and writes nothing: ${JSON.stringify(again)}`);
	assert((await answerHeldChange(agentId, first.id, "hers")).saveId === null, "so does a repeat of hers");
	let unknown = "";
	try {
		await answerHeldChange(agentId, second.id, "hers");
	} catch (error) {
		unknown = String((error as any)?.code);
	}
	assert(unknown === "memory_held_unknown", `the other pick after an answer finds nothing waiting: ${unknown}`);
});

await row("a cut after the run's version landed and before its change left the store: the same pick sent again after her later edit answers with the first save and writes nothing", async () => {
	const agentId = createRoom("Pick Cut Room");
	const pricing = sideOf(agentId, NOTES.pricing.id)!;
	await apply(agentId, { runKind: "review", runId: "run-pick-cut", readAt: READ_AT, rows: [{ what: "note", id: NOTES.pricing.id, before: pricing, after: { ...pricing, entry: { ...pricing.entry, text: "- Pricing, as the run put it." } } }], holdNoteIds: [NOTES.pricing.id] });
	const [change] = readHeldChanges(agentId);
	const heldFile = path.join(createPersistentAgentInstance(agentId).runtimeDir(), "memory-held.json");
	const heldBefore = fs.readFileSync(heldFile, "utf-8");
	const first = await answerHeldChange(agentId, change.id, "run");
	assert(first.saveId && sideOf(agentId, NOTES.pricing.id)?.entry.text === "- Pricing, as the run put it.", "the run's version landed");
	// A kill between memory and the held store: the store still holds the change.
	fs.writeFileSync(heldFile, heldBefore, { mode: 0o600 });
	herEdit(agentId, "edit");
	const records = editRecords(agentId).length;
	const again = await answerHeldChange(agentId, change.id, "run");
	assert(sideOf(agentId, NOTES.pricing.id)?.entry.text === "- Her pricing words.", `her later edit stays, got ${JSON.stringify(sideOf(agentId, NOTES.pricing.id)?.entry.text)}`);
	assert(editRecords(agentId).length === records && again.saveId === first.saveId, `the repeat writes nothing and names the first save: ${JSON.stringify(again)} vs ${JSON.stringify(first)}`);
	assert(readHeldChanges(agentId).length === 0, "and the change no longer waits");
});

await row("a change to where a note came from, on a note she edited after the read, waits for her; on a note she left alone it lands", async () => {
	const agentId = createRoom("Provenance Room");
	const pricing = sideOf(agentId, NOTES.pricing.id)!;
	const summaries = sideOf(agentId, NOTES.summaries.id)!;
	// The run's words are the words it read: only where the note came from changes.
	const rows: Row[] = [
		{ what: "note", id: NOTES.pricing.id, before: pricing, after: { ...pricing, entry: { ...pricing.entry, from: "RC-0002", learned: "2026-09-12" } } },
		{ what: "note", id: NOTES.summaries.id, before: summaries, after: { ...summaries, entry: { ...summaries.entry, from: "RC-0002", learned: "2026-09-12" } } },
	];
	const readAt = await readMoment();
	herEdit(agentId, "edit");
	const answer = await apply(agentId, { runKind: "memorize", runId: "run-provenance", readAt, rows });
	const now = sideOf(agentId, NOTES.pricing.id)!.entry;
	assert(now.text === "- Her pricing words." && now.from === undefined && now.learned !== "2026-09-12", `her edited note keeps where it came from, got ${JSON.stringify(now)}`);
	const held = readHeldChanges(agentId);
	assert(held.length === 1 && held[0].noteId === NOTES.pricing.id && held[0].why === "changed-since" && held[0].run?.entry.from === "RC-0002", `the run's change to it waits for her: ${JSON.stringify(held.map((change) => change.noteId))}`);
	assert(answer.held.length === 1, "the answer names it");
	assert(sideOf(agentId, NOTES.summaries.id)?.entry.from === "RC-0002", "the note she left alone takes the run's change");
});

await row("a note another save changed after the read, then edited in the file by hand, is held as hers", async () => {
	const agentId = createRoom("Saved Then Hand Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	const readAt = await readMoment();
	const pricing = sideOf(agentId, NOTES.pricing.id)!;
	await apply(agentId, { runKind: "review", runId: "run-between", readAt, rows: [{ what: "note", id: NOTES.pricing.id, before: pricing, after: { ...pricing, entry: { ...pricing.entry, text: "- Pricing as the other run left it." } } }] });
	const HAND = "- Her pricing words, typed after that save.";
	fs.writeFileSync(path.join(root, agentId, "L1b", "current.md"), readMemory(agentId).replace("- Pricing as the other run left it.", HAND), { mode: 0o600 });
	const answer = await apply(agentId, { runKind: "memorize", runId: "run-after-hand", readAt, rows, archiveAppend });
	const held = readHeldChanges(agentId);
	assert(held.length === 1 && held[0].noteId === NOTES.pricing.id && held[0].hers?.entry.text === HAND, `the run's change to the note she edited by hand is held: ${JSON.stringify(held.map((change) => change.noteId))}`);
	assert(readMemory(agentId).includes(HAND) && answer.applied.includes("m-0300"), "her words stay and every other change saves");
});

await row("on a file from before ids, a note the run rewrote is one change, and her Undo of it puts it back", async () => {
	const agentId = createRoom("Legacy Room");
	fs.writeFileSync(path.join(root, agentId, "L1b", "current.md"), readMemory(agentId).replace(/^<!-- e: [^\n]*-->\n/gm, "").replace("<!-- entries: next=300 -->\n\n", ""), { mode: 0o600 });
	const read = loadMemoryDocument(agentId, { migrate: "in-memory" });
	assert(read.pendingMigration, "the file has no ids yet");
	const topic = read.doc.topics.find((candidate) => candidate.entries.some((entry) => entry.text === NOTES.pricing.text))!;
	const before = { topic: topic.title, section: topic.section, entry: structuredClone(topic.entries.find((entry) => entry.text === NOTES.pricing.text)!) };
	const REWORDED = "- The pricing follows the volume schedule, reworded by the run.";
	const answer = await apply(agentId, { runKind: "review", runId: "run-legacy", readAt: READ_AT, rows: [{ what: "note", id: before.entry.id, before, after: { ...before, entry: { ...before.entry, text: REWORDED } } }] });
	assert(answer.written && readMemory(agentId).includes(REWORDED), "the run's rewrite is saved");
	undoMemorySave(agentId, answer.written.memoryEditId, new Date(), { note: before.entry.id });
	const memory = readMemory(agentId);
	assert(memory.includes(NOTES.pricing.text) && !memory.includes(REWORDED), "her Undo of that note puts its words back");
});

// --- The open page: memory_changed, and a save that lands while the room answers ---

const waitFor = waitEvery(20, 30_000);
const MODEL = { provider: "openai-compatible", model: "room-model" };

/** The stand-in model: every request's start text is kept; the request sent while `holdNext` is set waits for `letHeldGo`. */
const sent: Array<{ system: string }> = [];
let holdNext = false;
let letHeldGo: (() => void) | null = null;
const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part: any) => String(part?.text ?? "")).join("") : "");
const gateway = http.createServer((req, res) => {
	if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) {
		res.writeHead(404).end();
		return;
	}
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		let body: any = {};
		try { body = JSON.parse(raw); } catch {}
		const messages: any[] = Array.isArray(body.messages) ? body.messages : [];
		sent.push({ system: messages.filter((message) => message?.role === "system" || message?.role === "developer").map((message) => textOf(message.content)).join("\n") });
		const answer = () => {
			const base = { id: `cmpl_${sent.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: MODEL.model };
			const chunk = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			res.write(chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "Noted." }, finish_reason: null }] }));
			res.write(chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 10, total_tokens: 910 } }));
			res.write("data: [DONE]\n\n");
			res.end();
		};
		if (holdNext) {
			holdNext = false;
			letHeldGo = answer;
		} else answer();
	});
});
await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
const gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`;

/** The stand-in model set up under a home: the provider, its key, and the room and Memory model. */
function writeModelSetup(home: string): void {
	const homeAgentDir = path.join(home, ".exxperts", "agent");
	const homeAppDir = path.join(home, ".exxperts", "app");
	fs.mkdirSync(homeAgentDir, { recursive: true, mode: 0o700 });
	fs.mkdirSync(homeAppDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(homeAgentDir, "models.json"), JSON.stringify({ providers: { [MODEL.provider]: { name: "Synthetic Gateway", baseUrl: gatewayUrl, api: "openai-completions", models: [{ id: MODEL.model, name: "Room Model", contextWindow: 128000, maxTokens: 16384 }] } } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(homeAgentDir, "auth.json"), JSON.stringify({ [MODEL.provider]: { type: "api_key", key: "synthetic-apply-key" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(homeAppDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: MODEL.provider, providerId: MODEL.provider, label: "Synthetic Gateway", roomModels: [{ modelId: MODEL.model, label: "Room Model" }], maintenanceModel: MODEL.model }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(homeAppDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: MODEL.provider }, null, 2), { mode: 0o600 });
}

async function requestJson(base: string, pathname: string, init: { method?: string; body?: unknown; cookie?: string } = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${base}${pathname}`, { method: init.method ?? "GET", headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...(init.cookie ? { cookie: init.cookie } : {}) }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
	const text = await response.text();
	let body: any = text;
	try { body = text ? JSON.parse(text) : null; } catch {}
	return { status: response.status, body };
}

/** A room made over the API, with the fixture's memory and one open conversation. */
async function openRoom(base: string, displayName: string, roomsRoot: string, cookie?: string): Promise<{ agentId: string; conversationId: string }> {
	const created = await requestJson(base, "/api/persistent-agents", { method: "POST", body: { displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }, cookie });
	assert(created.status === 201, `the room is made: ${created.status} ${JSON.stringify(created.body)}`);
	const agentId = String(created.body.agent.id);
	fs.writeFileSync(path.join(roomsRoot, agentId, "L1b", "current.md"), memoryFixture(agentId), { mode: 0o600 });
	const conversationId = `apply_${crypto.randomBytes(4).toString("hex")}`;
	const opened = await requestJson(base, `/api/persistent-agents/${agentId}/threads/${conversationId}`, { method: "PUT", body: { state: "active", origin: "home", model: MODEL, items: [] }, cookie });
	assert(opened.status === 200, `the conversation opens: ${opened.status} ${JSON.stringify(opened.body).slice(0, 300)}`);
	return { agentId, conversationId };
}

const WebSocketImpl: any = (await import("ws")).default;
/** A page open on a room's live connection, keeping every frame it is sent. */
class Page {
	readonly frames: Array<Record<string, any>> = [];
	private constructor(private readonly socket: any) {
		socket.addEventListener("message", (event: { data: unknown }) => {
			try { this.frames.push(JSON.parse(String(event.data))); } catch {}
		});
	}
	static async open(serverPort: number, room: { agentId: string; conversationId: string }, cookie?: string): Promise<Page> {
		const socket = new WebSocketImpl(`ws://127.0.0.1:${serverPort}/ws?persistentAgentId=${room.agentId}&conversationId=${room.conversationId}&modelProvider=${MODEL.provider}&model=${MODEL.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS, ...(cookie ? { cookie } : {}) } });
		const page = new Page(socket);
		await new Promise<void>((resolve, reject) => {
			socket.addEventListener("open", () => resolve());
			socket.addEventListener("error", () => reject(new Error("the page's live connection failed")));
		});
		await waitFor(() => page.frames.some((frame) => frame.type === "ready"), "the page's ready frame");
		return page;
	}
	send(frame: Record<string, unknown>): void {
		this.socket.send(JSON.stringify(frame));
	}
	/** How many memory_changed frames this page was sent for the room. */
	heard(agentId: string): number {
		return this.frames.filter((frame) => frame.type === "memory_changed" && frame.agentId === agentId).length;
	}
	close(): void {
		try { this.socket.close(); } catch {}
	}
}

writeModelSetup(tempHome);
await import("../src/index.js");
const baseUrl = `http://127.0.0.1:${port}`;
await waitFor(async () => {
	try { return (await authedFetch(`${baseUrl}/api/persistent-agents`)).ok; } catch { return false; }
}, "the room's server answers");
const absorbRun = await import("../src/absorb-run.js");

const roomA = await openRoom(baseUrl, "Frame Room", root);
const roomB = await openRoom(baseUrl, "Other Frame Room", root);
const pageA = await Page.open(port, roomA);
const pageB = await Page.open(port, roomB);
/** The frames room A's page should have heard by now: one per save. */
let expectedA = 0;
async function heardOnce(label: string): Promise<void> {
	expectedA += 1;
	await waitFor(() => pageA.heard(roomA.agentId) >= expectedA, `${label}: the page hears memory_changed`);
	assert(pageA.heard(roomA.agentId) === expectedA, `${label}: the page hears it once, got ${pageA.heard(roomA.agentId) - expectedA + 1}`);
}

await row("the room's open page hears memory_changed once after an apply", async () => {
	const { rows, archiveAppend } = memorizeRows(roomA.agentId);
	const answer = await apply(roomA.agentId, { runKind: "memorize", runId: "run-frame", readAt: READ_AT, rows, archiveAppend });
	assert(answer.written !== null, "the apply writes memory");
	await heardOnce("an apply");
});

await row("the page hears it after an apply that holds everything, and again after her pick", async () => {
	const summaries = sideOf(roomA.agentId, NOTES.summaries.id)!;
	const answer = await apply(roomA.agentId, { runKind: "memorize", runId: "run-frame-held", readAt: READ_AT, rows: [{ what: "note", id: NOTES.summaries.id, before: summaries, after: { ...summaries, entry: { ...summaries.entry, text: "- Summaries are one page, numbers on top." } } }], holdNoteIds: [NOTES.summaries.id] });
	assert(answer.written === null && answer.held.length === 1, `the change is held: ${JSON.stringify(answer.held)}`);
	await heardOnce("an apply that held its change");
	const heldPath = `/api/persistent-agents/${roomA.agentId}/memory/held/${readHeldChanges(roomA.agentId)[0].id}`;
	for (const body of [{ pick: "mine" }, {}, "run"]) {
		const refused = await requestJson(baseUrl, heldPath, { method: "POST", body });
		assert(refused.status === 400 && refused.body.code === "memory_held_pick", `a pick that is neither hers nor the run's is refused: ${JSON.stringify(body)} got ${refused.status} ${JSON.stringify(refused.body)}`);
	}
	assert(readHeldChanges(roomA.agentId).length === 1 && pageA.heard(roomA.agentId) === expectedA, "a refused pick leaves the change held and sends nothing");
	const picked = await requestJson(baseUrl, heldPath, { method: "POST", body: { pick: "run" } });
	assert(picked.status === 200 && picked.body.saveId, `her pick saves: ${picked.status} ${JSON.stringify(picked.body)}`);
	await heardOnce("her pick");
});

await row("an edit from another device reaches the open page once; a refused edit sends nothing", async () => {
	const refused = await requestJson(baseUrl, `/api/persistent-agents/${roomA.agentId}/memory/entries/m-9999`, { method: "PUT", body: { text: "- A note nobody has." } });
	assert(refused.status >= 400, `an edit of a note that isn't there is refused: ${refused.status}`);
	const edited = await requestJson(baseUrl, `/api/persistent-agents/${roomA.agentId}/memory/entries/${NOTES.pricing.id}`, { method: "PUT", body: { text: "- The pricing follows the volume schedule, edited on her phone." } });
	assert(edited.status === 200, `the edit saves: ${edited.status} ${JSON.stringify(edited.body)}`);
	await heardOnce("an edit from another device");
});

await row("an Undo reaches the open page once", async () => {
	const generate = async (prompt: string) => {
		const page = /^### (RC-\d+) \|/m.exec(prompt.split(/\n\n---\n\n/).find((part) => part.trimStart().startsWith("## Material: The Session To Fold")) ?? "")?.[1] ?? "RC-0000";
		return { text: `${page} leaves one point.\n\n\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Commercial terms", kind: "fact", text: `- The point ${page} leaves behind, kept for the undo row.` }] })}\n\`\`\`\n`, usage: { input: 1, output: 1, totalTokens: 2, cost: 0 } };
	};
	const started = absorbRun.startAbsorbRun({ agentId: roomA.agentId, assessmentMarkdown: "## What these sessions leave behind\n\n- One point.", model: MODEL, generate: generate as any });
	await waitFor(() => absorbRun.getAbsorbRun(roomA.agentId, started.runId).state === "ready", "the Memorize run ends on its card");
	const saved = absorbRun.approveAbsorbRun(roomA.agentId, started.runId);
	const heardBeforeUndo = pageA.heard(roomA.agentId);
	const undone = await requestJson(baseUrl, `/api/persistent-agents/${roomA.agentId}/memory/undo`, { method: "POST", body: { saveId: saved.saveId } });
	assert(undone.status === 200, `the Undo takes the save back: ${undone.status} ${JSON.stringify(undone.body)}`);
	expectedA = heardBeforeUndo;
	await heardOnce("an Undo");
});

await row("a page of another room hears nothing of these saves", async () => {
	assert(pageB.heard(roomA.agentId) === 0 && pageB.heard(roomB.agentId) === 0, `the other room's page heard ${JSON.stringify(pageB.frames.filter((frame) => frame.type === "memory_changed"))}`);
	assert(pageA.heard(roomA.agentId) === expectedA, `and room A's page heard each save once: ${pageA.heard(roomA.agentId)} for ${expectedA}`);
});

await row("a save that may land while the room answers lands, and the room's next request keeps its start text; one that may not is refused", async () => {
	const room = await openRoom(baseUrl, "Answering Room", root);
	const page = await Page.open(port, room);
	const firstAt = sent.length;
	holdNext = true;
	page.send({ type: "prompt", text: "What do we know about pricing?" });
	await waitFor(() => letHeldGo !== null, "the room's answer is in flight");
	const startText = sent[firstAt].system;
	assert(startText.includes(NOTES.pricing.text.slice(2)), "the room starts its answer from its memory");
	const { rows, archiveAppend } = memorizeRows(room.agentId);
	let refused = "";
	try {
		await apply(room.agentId, { runKind: "memorize", runId: "run-refused", readAt: READ_AT, rows, archiveAppend }, { whileAnswering: "refuse" });
	} catch (error) {
		refused = String((error as any)?.code ?? (error as Error).message);
	}
	assert(refused && !readMemory(room.agentId).includes("as the signed addendum confirms"), `today's guard refuses a save while the room answers: ${refused}`);
	const landed = await apply(room.agentId, { runKind: "memorize", runId: "run-landed", readAt: READ_AT, rows, archiveAppend }, { whileAnswering: "land" });
	assert(landed.written !== null && readMemory(room.agentId).includes("as the signed addendum confirms"), "the save lands while the room answers");
	const go = letHeldGo as (() => void) | null;
	letHeldGo = null;
	go?.();
	await waitFor(() => page.frames.some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the answer ends");
	await waitFor(async () => (await requestJson(baseUrl, `/api/persistent-agents/${room.agentId}/status`)).body?.activeThread?.inFlight !== true, "the room is idle");
	const nextAt = sent.length;
	page.send({ type: "prompt", text: "And the delivery window?" });
	// The move of the room's old notes may call the model after the answer ends: the room's own next request is the one after it.
	const roomRequest = () => sent.slice(nextAt).find((request) => !request.system.includes(OLD_NOTES_TASK) && !request.system.includes(SUMMARIES_TASK));
	await waitFor(() => roomRequest() !== undefined, "the room's next request");
	assert(roomRequest()!.system === startText, "the next request carries the start text the answer began with");
	page.close();
});

pageA.close();
pageB.close();

await row("on a shared server only the pages of people who may use the room hear memory_changed, each once", async () => {
	const sharedHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-apply-shared-home-"));
	const sharedRoot = path.join(sharedHome, ".exxperts", "app", "personalized-agents");
	const sharedPort = await freePort();
	const sharedBase = `http://127.0.0.1:${sharedPort}`;
	writeModelSetup(sharedHome);
	const teamEntry = pathToFileURL(path.join(scriptDir, "team-room-shared-server.ts")).href;
	let server: ChildProcessWithoutNullStreams | undefined;
	const output: string[] = [];
	const pages: Page[] = [];
	try {
		server = spawn("npx", ["tsx", "--import", teamEntry, "src/index.ts"], {
			shell: process.platform === "win32",
			...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
			cwd: path.resolve(scriptDir, ".."),
			env: smokeHomeEnv(sharedHome, { PORT: String(sharedPort), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: path.join(sharedHome, ".exxperts", "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: sharedRoot, TEAM_ROOM_LINE: "1" }) as NodeJS.ProcessEnv,
		});
		server.stdout.on("data", (chunk) => output.push(String(chunk)));
		server.stderr.on("data", (chunk) => output.push(String(chunk)));
		await waitForServer(server, sharedBase, 30_000);
		// Only smoke-person-a and smoke-person-b may use the room; the opener's page lets smoke-person-c's page join its live session.
		const personA = "smoke_person=smoke-person-a";
		const room = await openRoom(sharedBase, "Shared Frame Room", sharedRoot, personA);
		const opener = await Page.open(sharedPort, room, `${personA}; smoke_shares_with=smoke-person-c; smoke_page=a1`);
		const secondA = await Page.open(sharedPort, room, `${personA}; smoke_page=a2`);
		const personC = await Page.open(sharedPort, room, "smoke_person=smoke-person-c; smoke_page=c1");
		pages.push(opener, secondA, personC);
		for (const [n, text] of [[1, "- The pricing follows the volume schedule, edited on the shared server."], [2, "- The pricing follows the volume schedule, edited again."]] as const) {
			const edited = await requestJson(sharedBase, `/api/persistent-agents/${room.agentId}/memory/entries/${NOTES.pricing.id}`, { method: "PUT", body: { text }, cookie: personA });
			assert(edited.status === 200, `smoke-person-a's edit saves: ${edited.status} ${JSON.stringify(edited.body)}`);
			await waitFor(() => opener.heard(room.agentId) >= n && secondA.heard(room.agentId) >= n, `edit ${n}: each of smoke-person-a's pages hears memory_changed`);
		}
		assert(opener.heard(room.agentId) === 2 && secondA.heard(room.agentId) === 2, `each of smoke-person-a's pages hears each edit once: ${opener.heard(room.agentId)}, ${secondA.heard(room.agentId)}`);
		assert(personC.heard(room.agentId) === 0, `a page whose person may not use the room hears nothing: ${personC.heard(room.agentId)}`);
	} catch (error) {
		console.error(output.join("").slice(-4000));
		throw error;
	} finally {
		for (const page of pages) page.close();
		await stopSmokeServer(server);
		fs.rmSync(sharedHome, { recursive: true, force: true });
	}
});

gateway.closeAllConnections();
gateway.close();

await row("on a shared server the apply and the pick throw", async () => {
	const agentId = createRoom("Shared Room");
	const { rows, archiveAppend } = memorizeRows(agentId);
	const memory = readMemory(agentId);
	registerServerHooks({});
	let applyThrew = false;
	try {
		await apply(agentId, { runKind: "memorize", runId: "run-shared", readAt: READ_AT, rows, archiveAppend });
	} catch {
		applyThrew = true;
	}
	let pickThrew = false;
	try {
		await answerHeldChange(agentId, "held_anything", "run");
	} catch {
		pickThrew = true;
	}
	assert(applyThrew && pickThrew, "both throw");
	assert(readMemory(agentId) === memory, "and nothing is written");
});

fs.rmSync(tempHome, { recursive: true, force: true });
if (failures > 0) {
	console.error(`memory-apply-smoke: ${failures} row(s) failed`);
	process.exit(1);
}
console.log("memory-apply-smoke: ok");
process.exit(0);
