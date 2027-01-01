// The memory entries API against a really spawned web server (memory v2, D2).
//
// It drives every route of the entries contract on one room, in the order a
// person would: open the pane (which migrates a v1 file once), add an entry,
// reword it, pin it, move it to another topic, close an open loop, delete an
// entry to the archive, restore it, and read the history — which must name the
// hand edits as `user_edit` beside the migration. It covers the budget setting's
// ceiling (80000 accepted, 80001 refused rather than quietly clamped), and it
// ends on the room that is MID-CONVERSATION: a real turn is opened against a
// gateway that never answers, and the pane must still open on a memory that has
// not been touched; a note change is then saved at once, and delete for good waits.
//
// Offline: the only model call is the one that hangs on purpose.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authedFetch, freePort, type AuthedFetchInit, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";
import { appendToArchive, localDay, parseArchive, renderBootMemory } from "../src/memory-entries.js";
import { MEMORY_NOTE_MAX_CHARS, MEMORY_TOPIC_NAME_MAX_CHARS } from "../src/memory-typed-text.js";
import { MEMORY_ARCHIVE_ENTRIES_FILE } from "../src/memory-entries.js";
import { MEMORY_CHANGED_OPEN } from "../src/cut-answer-note.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "memory-entries-api-home-"));
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const agentDir = path.join(tempHome, ".exxperts", "agent");
const productAppRoot = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(productAppRoot, "personalized-agents");

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function smokeEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_OAUTH_TOKEN", "OPENAI_API_KEY", "AZURE_OPENAI_API_KEY", "EXXETA_AI_API_KEY", "COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN", "GEMINI_API_KEY", "GOOGLE_CLOUD_API_KEY", "OPENROUTER_API_KEY"]) {
		delete env[key];
	}
	env.HOME = tempHome;
	env.USERPROFILE = tempHome;
	env.PORT = String(port);
	Object.assign(env, SMOKE_SERVER_AUTH_ENV);
	env.EXXETA_HOME = repoRoot;
	env.EXXPERTS_CODING_AGENT_DIR = agentDir;
	return env;
}

async function requestJson(pathname: string, init?: AuthedFetchInit): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`, init);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

function jsonBody(method: string, body: unknown): AuthedFetchInit {
	return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

const V1_L1B = (agentId: string) => `<!-- exxeta:l1b schema_version=1 -->

## Chronos

- Persistent agent id: ${agentId}
- Lifecycle state: ready
- Last checkpoint: cp_20260830_0001
- Last checkpoint at: 2026-08-30T09:00:00.000Z
- Last consolidation: none

## Deep Memory

### Commercial terms

- The Nordwind contract renews annually; legal signs before June.
- Invoices go out on the first working day of the month.

### Working style

- Send commercial summaries as one page, numbers first.

## Active Items

- Chase the vendor for the signed addendum.

## Recent Context

No checkpointed sessions yet.
`;

// A gateway that opens the stream and then says nothing, so the room's turn
// stays genuinely in flight for as long as the smoke needs it. Nothing about the
// busy state is faked: the server's own active-turn state is what the routes read.
let hangingRequests = 0;
const hanging: http.ServerResponse[] = [];
/** Ends every turn the gateway holds, as a finished answer. */
const endHangingTurns = (): void => {
	for (const res of hanging.splice(0)) {
		res.write(`data: ${JSON.stringify({ id: "cmpl_hang", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "room-model", choices: [{ index: 0, delta: { content: "Done." }, finish_reason: "stop" }] })}\n\n`);
		res.end("data: [DONE]\n\n");
	}
};
/** Each request's body, in order. */
const gatewayBodies: string[] = [];
/** The last message of hers in a request, as the model got it. */
const lastUserText = (body: string): string => {
	const users = ((JSON.parse(body || "{}").messages ?? []) as any[]).filter((message) => message.role === "user");
	const last = users[users.length - 1]?.content;
	return typeof last === "string" ? last : (Array.isArray(last) ? last : []).map((part: any) => String(part?.text ?? "")).join("");
};
const gateway = http.createServer((req, res) => {
	if (req.method !== "POST" || !String(req.url ?? "").endsWith("/chat/completions")) {
		res.writeHead(404).end();
		return;
	}
	const chunks: Buffer[] = [];
	req.on("data", (chunk: Buffer) => chunks.push(chunk));
	req.on("end", () => {
		gatewayBodies.push(Buffer.concat(chunks).toString("utf-8"));
		hangingRequests += 1;
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		res.write(`data: ${JSON.stringify({ id: "cmpl_hang", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "room-model", choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] })}\n\n`);
		// Never finished: only endHangingTurns or the smoke's teardown closes it.
		hanging.push(res);
	});
});

const waitUntil = waitEvery(100, 30_000);

let server: ChildProcessWithoutNullStreams | null = null;
const serverOutput: string[] = [];
let busySocket: any = null;

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
	fs.mkdirSync(productAppRoot, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: { "openai-compatible": { name: "Silent Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }] } },
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-memory-entries-key" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(productAppRoot, "openai-compatible-ai-profile.json"), JSON.stringify({
		profileId: "openai-compatible",
		providerId: "openai-compatible",
		label: "Silent Gateway",
		roomModels: [{ modelId: "room-model", label: "Room Model" }],
		maintenanceModel: "room-model",
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(productAppRoot, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2), { mode: 0o600 });

	server = startSmokeServer({
		env: smokeEnv(),
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, baseUrl, 30_000);

	const created = await requestJson("/api/persistent-agents", jsonBody("POST", { displayName: "Memory Entries API Smoke Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }));
	assert(created.status === 201, `room creation should return 201, got ${created.status}: ${JSON.stringify(created.body)}`);
	const roomId = String(created.body?.agent?.id ?? "");
	assert(roomId, "room creation should return an agent id");
	const room = `/api/persistent-agents/${roomId}`;
	const l1bPath = path.join(agentsRoot, roomId, "L1b", "current.md");
	fs.writeFileSync(l1bPath, V1_L1B(roomId), { mode: 0o600 });

	// --- 1. Open the pane: the list reads a v1 file without writing it -------
	const listed = await requestJson(`${room}/memory/entries`);
	assert(listed.status === 200, `GET memory/entries should return 200, got ${listed.status}: ${JSON.stringify(listed.body)}`);
	assert(listed.body.migrated !== true, "listing never migrates the file; the first edit does");
	assert(fs.readFileSync(l1bPath, "utf-8") === V1_L1B(roomId), "listing a v1 room leaves its file byte-identical");
	assert(listed.body.budget.budgetTokens === 20_000 && listed.body.budget.overBudget === false, `the list must disclose the budget, got ${JSON.stringify(listed.body.budget)}`);
	const topics: any[] = listed.body.topics;
	assert(topics.map((t) => t.title).join(",") === "Commercial terms,Working style,Active Items", `topics should come back in document order, got ${JSON.stringify(topics.map((t) => t.title))}`);
	const allEntries = (payload: any): any[] => payload.topics.flatMap((t: any) => t.entries);
	assert(allEntries(listed.body).length === 4, `four bullets become four entries, got ${allEntries(listed.body).length}`);
	assert(allEntries(listed.body).every((e: any) => /^m-\d{4}$/.test(e.id) && e.tokens > 0 && !e.text.includes("<!-- e:")), "every card carries an id, a size and no metadata line");
	assert(listed.body.archive.count === 0, "a fresh room's archive is empty");
	const relisted = await requestJson(`${room}/memory/entries`);
	assert(relisted.body.migrated === undefined, "listing again must not migrate again");

	const nordwind = allEntries(relisted.body).find((e: any) => e.text.includes("Nordwind"));
	const openItem = allEntries(relisted.body).find((e: any) => e.kind === "item");
	assert(nordwind && openItem, "fixture entries should be addressable");

	// --- 2. Add ---------------------------------------------------------------
	const added = await requestJson(`${room}/memory/entries`, jsonBody("POST", { topic: "Commercial terms", kind: "fact", text: "- Payment terms are 30 days net." }));
	assert(added.status === 200, `POST memory/entries should return 200, got ${added.status}: ${JSON.stringify(added.body)}`);
	assert(/^m-\d{4}$/.test(added.body.entry.id) && added.body.entry.topic === "Commercial terms" && added.body.entry.kind === "fact", `the added entry should come back as a card, got ${JSON.stringify(added.body.entry)}`);
	assert(added.body.entry.saved === localDay(), "an added entry is saved today");
	const addedId = added.body.entry.id;
	const emptyAdd = await requestJson(`${room}/memory/entries`, jsonBody("POST", { topic: "Commercial terms", kind: "fact", text: "   " }));
	assert(emptyAdd.status === 400 && /needs some text/.test(String(emptyAdd.body?.error ?? "")), `an empty entry must be refused with a sentence, got ${emptyAdd.status}: ${JSON.stringify(emptyAdd.body)}`);
	const badKind = await requestJson(`${room}/memory/entries`, jsonBody("POST", { topic: "Commercial terms", kind: "rumour", text: "- Nope." }));
	assert(badKind.status === 400, "an unknown kind must be refused");

	// A note is words: a heading line would mint a topic and cut the note in
	// two, a pasted metadata comment would claim another note's id. The words
	// are kept as plain words (the hand-edit battery covers every case); a text
	// that is only marks says nothing and is refused, and nothing is written.
	const l1bBeforeStructural = fs.readFileSync(l1bPath, "utf-8");
	for (const text of ["# ", "### ", "<!-- -->"]) {
		const structural = await requestJson(`${room}/memory/entries`, jsonBody("POST", { topic: "Commercial terms", kind: "fact", text }));
		assert(structural.status === 400 && /needs some text/.test(String(structural.body?.error ?? "")), `a text of marks only is refused with its sentence, got ${structural.status}: ${JSON.stringify(structural.body)} for ${JSON.stringify(text)}`);
	}
	assert(fs.readFileSync(l1bPath, "utf-8") === l1bBeforeStructural, "a refused text writes nothing");

	// --- 3. Edit text, pin, move, status -------------------------------------
	const edited = await requestJson(`${room}/memory/entries/${addedId}`, jsonBody("PUT", { text: "- Payment terms are 45 days net." }));
	assert(edited.status === 200 && edited.body.entry.text === "- Payment terms are 45 days net.", `the edit should come back applied, got ${JSON.stringify(edited.body)}`);
	assert(edited.body.entry.updated === localDay(), "an edited entry is stamped with the day it changed");

	const pinned = await requestJson(`${room}/memory/entries/${addedId}`, jsonBody("PUT", { pinned: true }));
	assert(pinned.status === 200 && pinned.body.entry.pinned === true, "pinning should come back applied");
	const unpinned = await requestJson(`${room}/memory/entries/${addedId}`, jsonBody("PUT", { pinned: false }));
	assert(unpinned.status === 200 && unpinned.body.entry.pinned === false, "unpinning should come back applied");

	const moved = await requestJson(`${room}/memory/entries/${addedId}`, jsonBody("PUT", { topic: "Working style" }));
	assert(moved.status === 200 && moved.body.entry.topic === "Working style", `a move should come back in its new topic, got ${JSON.stringify(moved.body.entry)}`);

	const closed = await requestJson(`${room}/memory/entries/${openItem.id}`, jsonBody("PUT", { status: "done" }));
	assert(closed.status === 200 && closed.body.entry.status === "done", `closing an open loop should come back done, got ${JSON.stringify(closed.body.entry)}`);
	const badStatus = await requestJson(`${room}/memory/entries/${openItem.id}`, jsonBody("PUT", { status: "maybe" }));
	assert(badStatus.status === 400, "an unknown status must be refused");
	const emptyPut = await requestJson(`${room}/memory/entries/${openItem.id}`, jsonBody("PUT", {}));
	assert(emptyPut.status === 400 && /Nothing to change/.test(String(emptyPut.body?.error ?? "")), "a PUT with no field must say so");
	const ghost = await requestJson(`${room}/memory/entries/m-9999`, jsonBody("PUT", { text: "- nope" }));
	assert(ghost.status === 400 && /not in this room's memory/.test(String(ghost.body?.error ?? "")), `an unknown entry must be refused with a sentence, got ${ghost.status}: ${JSON.stringify(ghost.body)}`);

	// --- 4. Delete to the archive, then restore ------------------------------
	const deleted = await requestJson(`${room}/memory/entries/${nordwind.id}`, { method: "DELETE" });
	assert(deleted.status === 200 && deleted.body.archived.id === nordwind.id && deleted.body.archived.why === "user", `a delete should return the archived card, got ${JSON.stringify(deleted.body)}`);
	const invoices = allEntries(relisted.body).find((e: any) => e.text.includes("Invoices"));
	assert(invoices, "second fixture entry should be addressable");
	// An archive may carry the words an open note was changed to: words that can't be saved archive nothing; words that can are saved, then archived.
	const refusedWords = await requestJson(`${room}/memory/entries/${invoices.id}`, jsonBody("DELETE", { text: "   " }));
	const stillThere = allEntries((await requestJson(`${room}/memory/entries`)).body).find((e: any) => e.id === invoices.id);
	assert(refusedWords.status === 400 && stillThere?.text === invoices.text, `an archive whose words can't be saved archives nothing and changes nothing, got ${refusedWords.status} ${JSON.stringify(stillThere)}`);
	const newWords = "- Invoices go out on the first working day of each month.";
	const deletedToo = await requestJson(`${room}/memory/entries/${invoices.id}`, jsonBody("DELETE", { text: newWords }));
	assert(deletedToo.status === 200 && deletedToo.body.archived?.text === newWords, `an archive with new words keeps them, got ${deletedToo.status}: ${JSON.stringify(deletedToo.body)}`);

	const archiveList = await requestJson(`${room}/memory/archive?limit=50`);
	assert(archiveList.status === 200 && archiveList.body.entries.length === 2, `the archive list should hold both deleted entries, got ${JSON.stringify(archiveList.body)}`);
	assert(archiveList.body.next === undefined, "a one-page archive has no next cursor");
	// The cursor is walked, not just returned: a page of one, then the rest.
	const firstPage = await requestJson(`${room}/memory/archive?limit=1`);
	assert(firstPage.body.entries.length === 1 && typeof firstPage.body.next === "string", `a partial page must hand back a cursor, got ${JSON.stringify(firstPage.body)}`);
	const secondPage = await requestJson(`${room}/memory/archive?limit=1&before=${encodeURIComponent(firstPage.body.next)}`);
	assert(secondPage.body.entries.length === 1 && secondPage.body.entries[0].id !== firstPage.body.entries[0].id, `the next page must continue where the first ended, got ${JSON.stringify(secondPage.body)}`);
	assert(secondPage.body.next === undefined, "the last page has no cursor");

	const afterDelete = await requestJson(`${room}/memory/entries`);
	assert(!allEntries(afterDelete.body).some((e: any) => e.id === nordwind.id), "a deleted entry is out of the core");
	assert(afterDelete.body.archive.count === 2 && afterDelete.body.archive.byTopic[0].topic === "Commercial terms", `the list must disclose the archive by topic, got ${JSON.stringify(afterDelete.body.archive)}`);

	const restored = await requestJson(`${room}/memory/archive/${nordwind.id}/restore`, { method: "POST" });
	assert(restored.status === 200 && restored.body.entry.id === nordwind.id, `a restore should return the entry card, got ${JSON.stringify(restored.body)}`);
	const afterRestore = await requestJson(`${room}/memory/entries`);
	assert(allEntries(afterRestore.body).some((e: any) => e.id === nordwind.id), "a restored entry is back in the core");
	assert(afterRestore.body.archive.count === 1, "a restored entry leaves the archive and the other stays");
	const ghostRestore = await requestJson(`${room}/memory/archive/m-9999/restore`, { method: "POST" });
	assert(ghostRestore.status === 400 && /archive/.test(String(ghostRestore.body?.error ?? "")), "restoring what is not archived must be refused with a sentence");
	// An older value kept as history is never made current again.
	const archiveFile = path.join(agentsRoot, roomId, "L1b", "archive", "entries.md");
	const archiveBefore = fs.readFileSync(archiveFile, "utf-8");
	fs.writeFileSync(archiveFile, `${archiveBefore.replace(/\s+$/, "")}\n\n<!-- e: id=m-0900 kind=fact saved=2026-09-30 from=RC-0003 learned=2026-01-10 archived=2026-09-30 why=history until=2026-06-02 topic="Commercial terms" section="Deep Memory" -->\n- The deposit was 3000 euros.\n`);
	const historyRestore = await requestJson(`${room}/memory/archive/m-0900/restore`, { method: "POST" });
	assert(historyRestore.status === 409 && /older value/.test(String(historyRestore.body?.error ?? "")), `restoring an older value kept as history must be refused with a sentence, got ${historyRestore.status}: ${JSON.stringify(historyRestore.body)}`);
	assert(!allEntries((await requestJson(`${room}/memory/entries`)).body).some((e: any) => e.id === "m-0900"), "and it stays out of memory");
	const withHistory = (await requestJson(`${room}/memory/entries`)).body.archive;
	assert(withHistory.history === 1 && withHistory.count === 2, `the entries payload counts the older value apart, got ${JSON.stringify(withHistory)}`);
	const historyRow = ((await requestJson(`${room}/memory/archive?limit=50`)).body.entries as any[]).find((e) => e.id === "m-0900");
	assert(historyRow?.why === "history" && historyRow.learned === "2026-01-10" && historyRow.until === "2026-06-02", `the archive list carries an older value's two days, got ${JSON.stringify(historyRow)}`);
	fs.writeFileSync(archiveFile, archiveBefore);

	// --- 4b. Delete for good: the one way out of the archive ------------------
	// The archive is where a deleted note waits to be restored; a person may
	// decide it has no way back. The row leaves entries.md, the notes file is
	// not touched (so no snapshot of it is taken), and the history says what
	// went with the note's first lines.
	const ghostGone = await requestJson(`${room}/memory/archive/m-9999`, { method: "DELETE" });
	assert(ghostGone.status === 400 && /not in this room's archive/.test(String(ghostGone.body?.error ?? "")), `deleting what is not archived must be refused with the archive's sentence, got ${ghostGone.status}: ${JSON.stringify(ghostGone.body)}`);
	const l1bBeforeGone = fs.readFileSync(l1bPath, "utf-8");
	const gone = await requestJson(`${room}/memory/archive/${invoices.id}`, { method: "DELETE" });
	assert(gone.status === 200 && gone.body.deleted?.id === invoices.id && gone.body.deleted.topic === "Commercial terms", `a delete for good should return the note as it was, got ${gone.status}: ${JSON.stringify(gone.body)}`);
	assert(gone.body.archive?.count === 0, `the answer says what the archive holds now, got ${JSON.stringify(gone.body.archive)}`);
	assert(fs.readFileSync(l1bPath, "utf-8") === l1bBeforeGone, "a delete for good leaves the notes file byte for byte as it was");
	const archiveAfterGone = await requestJson(`${room}/memory/archive?limit=50`);
	assert(archiveAfterGone.body.entries.length === 0, `the row is out of the archive, got ${JSON.stringify(archiveAfterGone.body.entries)}`);
	assert(!fs.readFileSync(path.join(agentsRoot, roomId, "L1b", "archive", "entries.md"), "utf-8").includes(invoices.id), "the row is out of entries.md itself");
	const afterGone = await requestJson(`${room}/memory/entries`);
	assert(afterGone.body.archive.count === 0, "the entries list counts the archive without the deleted row");
	const restoreGone = await requestJson(`${room}/memory/archive/${invoices.id}/restore`, { method: "POST" });
	assert(restoreGone.status === 400 && /not in this room's archive/.test(String(restoreGone.body?.error ?? "")), "a note deleted for good cannot be restored");
	const goneAgain = await requestJson(`${room}/memory/archive/${invoices.id}`, { method: "DELETE" });
	assert(goneAgain.status === 200 && goneAgain.body?.alreadySaved === true && goneAgain.body?.deleted === null, `deleting it twice answers that the row is gone, got ${goneAgain.status}: ${JSON.stringify(goneAgain.body)}`);
	const goneRecords = fs.readdirSync(path.join(agentsRoot, roomId, "events", "memory-edit"))
		.map((name) => JSON.parse(fs.readFileSync(path.join(agentsRoot, roomId, "events", "memory-edit", name), "utf-8")))
		.filter((record: any) => record.entryOperation === "archive_delete");
	assert(goneRecords.length === 1, `one archive delete leaves one record, got ${goneRecords.length}`);
	const goneRecord = goneRecords[0];
	// On the desktop the archive's Delete erases as Forget does: its record is Forget's, named as a delete.
	assert(goneRecord.kind === "forget" && goneRecord.entryId === invoices.id && JSON.stringify(goneRecord.forgotten) === JSON.stringify({ notes: [invoices.id], pages: [] }), `the record is an erase of that note, got ${JSON.stringify({ kind: goneRecord.kind, entryId: goneRecord.entryId, forgotten: goneRecord.forgotten })}`);
	// A note deleted for good leaves none of its words in its record, nor its topic, which can be named after them.
	assert(goneRecord.edit === undefined && !JSON.stringify(goneRecord).includes("Invoices"), `the record keeps none of the note's words, got ${JSON.stringify(goneRecord.edit)}`);
	assert(goneRecord.paths.archivedL1bRelPath === undefined && typeof goneRecord.paths.eventRelPath === "string", `no snapshot is named, because the notes file did not change, got ${JSON.stringify(goneRecord.paths)}`);

	// --- 5. Every write left its trace in the history ------------------------
	const history = await requestJson(`${room}/memory/history`);
	assert(history.status === 200, `GET memory/history should return 200, got ${history.status}`);
	const rows: any[] = history.body.history;
	const userEdits = rows.filter((row) => row.kind === "user_edit");
	const migrations = rows.filter((row) => row.kind === "migrate");
	assert(migrations.length === 1 && migrations[0].entriesAssigned === 4, `the migration must appear once, got ${JSON.stringify(migrations)}`);
	assert(userEdits.length === 10, `every hand edit must appear once (add, edit, pin, unpin, move, status, an archive's new words, two deletes, restore), got ${userEdits.length}`);
	assert(userEdits.every((row) => typeof row.entryId === "string" && typeof row.operation === "string"), "every user_edit row names its entry and operation");
	const operations = userEdits.map((row) => row.operation).sort().join(",");
	assert(operations === "add,delete,delete,edit,edit,move,pin,restore,status,unpin", `the history must name what each edit did, got ${operations}`);
	const goneRow = rows.find((row) => row.kind === "forget" && row.operation === "archive_delete");
	assert(goneRow && goneRow.topic === null && goneRow.entryId === invoices.id, `the delete-for-good row names no topic and offers no diff, got ${JSON.stringify(goneRow)}`);
	// Every row names itself the way the undo route takes a save back, so a
	// History row that offers Undo already holds the key that undo needs.
	assert(rows.every((row) => typeof row.saveId === "string" && row.saveId.length > 0 && row.saveId === row.id), `every history row must carry its saveId, got ${JSON.stringify(rows.map((row) => ({ kind: row.kind, id: row.id, saveId: row.saveId })).slice(0, 4))}`);

	// --- 6. Every write is archived and recorded on disk ---------------------
	const snapshots = fs.readdirSync(path.join(agentsRoot, roomId, "L1b", "archive")).filter((name) => name.includes("-before-"));
	const records = fs.readdirSync(path.join(agentsRoot, roomId, "events", "memory-edit"));
	// Twelve writes, eleven snapshots: the delete for good recorded itself but
	// snapshotted nothing, because it changed nothing in the notes file. An
	// archive with new words is two writes: the words, then the archive.
	assert(snapshots.length === 11 && records.length === 12, `eleven notes-file writes = eleven snapshots, twelve records with the delete for good, got ${snapshots.length} and ${records.length}`);

	// --- 7. The budget ceiling ------------------------------------------------
	const atCeiling = await requestJson(`${room}/maintenance-settings`, jsonBody("PUT", { memoryBudgetTokens: 80_000 }));
	assert(atCeiling.status === 200 && atCeiling.body.settings.memoryBudgetTokens === 80_000, `80000 is inside the raised ceiling, got ${atCeiling.status}: ${JSON.stringify(atCeiling.body)}`);
	const overCeiling = await requestJson(`${room}/maintenance-settings`, jsonBody("PUT", { memoryBudgetTokens: 80_001 }));
	assert(overCeiling.status === 400 && /between 10000 and 80000/.test(String(overCeiling.body?.error ?? "")), `80001 must be refused, not clamped, got ${overCeiling.status}: ${JSON.stringify(overCeiling.body)}`);
	const stillAtCeiling = await requestJson(`${room}/maintenance-settings`);
	assert(stillAtCeiling.body.settings.memoryBudgetTokens === 80_000, "a refused budget must not have been stored");
	const listedAtCeiling = await requestJson(`${room}/memory/entries`);
	assert(listedAtCeiling.body.budget.budgetTokens === 80_000, "the entries list reads the room's own budget");

	// --- 7b. A restore never puts a note in beside itself ---------------------
	// The archive can hold a row whose note is still in the core: an older
	// text of it (`-v1`), or a copy an earlier fault left on both sides. Such a
	// restore is a conflict, with its own sentence and code; the row stays in
	// the archive, addressable, and the notes file is not touched.
	const entriesPath = path.join(agentsRoot, roomId, "L1b", "archive", "entries.md");
	const stray = (id: string, text: string) => `<!-- e: id=${id} kind=fact saved=2026-08-30 archived=2026-09-14 why=superseded topic="Commercial terms" section="Deep Memory" -->\n${text}\n\n`;
	fs.writeFileSync(entriesPath, fs.readFileSync(entriesPath, "utf-8") + stray(nordwind.id, "- A copy of the Nordwind note that never left the core.") + stray(`${nordwind.id}-v1`, "- The Nordwind note as it read before."), { mode: 0o600 });
	const l1bBeforeConflict = fs.readFileSync(l1bPath, "utf-8");
	assert(fs.readFileSync(l1bPath, "utf-8").includes(`id=${nordwind.id} `), "the fixture note is in the core");
	for (const id of [nordwind.id, `${nordwind.id}-v1`]) {
		const conflict = await requestJson(`${room}/memory/archive/${id}/restore`, { method: "POST" });
		assert(conflict.status === 409 && conflict.body?.code === "memory_entry_already_in_core" && conflict.body?.error === "This note is already in memory.", `restoring a note the core holds is a conflict with its sentence, got ${conflict.status}: ${JSON.stringify(conflict.body)} for ${id}`);
	}
	assert(fs.readFileSync(l1bPath, "utf-8") === l1bBeforeConflict, "a refused restore writes nothing to the notes file");
	const conflictArchive = await requestJson(`${room}/memory/archive?limit=50`);
	assert(conflictArchive.body.entries.length === 2 && conflictArchive.body.entries.every((e: any) => e.id === nordwind.id || e.id === `${nordwind.id}-v1`), `both rows stay in the archive, got ${JSON.stringify(conflictArchive.body.entries.map((e: any) => e.id))}`);
	assert(conflictArchive.body.entries.every((e: any) => e.standing === true), `a row whose note still stands in memory says so, so the pane offers no Restore, got ${JSON.stringify(conflictArchive.body.entries)}`);
	const stillOne = await requestJson(`${room}/memory/entries`);
	assert(allEntries(stillOne.body).filter((e: any) => e.id === nordwind.id || e.id === `${nordwind.id}-v1`).length === 1, "the core holds the note once");
	assert(stillOne.body.archive.count === 2 && stillOne.body.archive.history === 2, `rows whose note still stands are counted with the older values, not as notes to bring back, got ${JSON.stringify(stillOne.body.archive)}`);
	for (const id of [nordwind.id, `${nordwind.id}-v1`]) {
		// The Delete sends back what its row's card said, as the page does: a row under the id of the note in use goes alone.
		const inUse = conflictArchive.body.entries.find((e: any) => e.id === id)?.idInUse === true;
		const cleared = await requestJson(`${room}/memory/archive/${id}${inUse ? "?inUse=1" : ""}`, { method: "DELETE" });
		assert(cleared.status === 200 && cleared.body.deleted?.id === id, `the stray row can still be deleted for good, got ${cleared.status}: ${JSON.stringify(cleared.body)}`);
	}
	assert((await requestJson(`${room}/memory/archive?limit=50`)).body.entries.length === 0, "and the archive is empty again");
	// A replaced row whose note is gone from memory can come back: no mark, not counted with the older values.
	fs.writeFileSync(entriesPath, fs.readFileSync(entriesPath, "utf-8") + stray("m-0950", "- A replaced note whose newer text has left memory."), { mode: 0o600 });
	const freeRow = ((await requestJson(`${room}/memory/archive?limit=50`)).body.entries as any[]).find((e) => e.id === "m-0950");
	const freeCounts = (await requestJson(`${room}/memory/entries`)).body.archive;
	assert(freeRow?.why === "superseded" && freeRow.standing === undefined && freeCounts.count === 1 && freeCounts.history === 0, `a replaced row whose note is gone keeps its Restore, got ${JSON.stringify(freeRow)} and ${JSON.stringify(freeCounts)}`);
	const freeCleared = await requestJson(`${room}/memory/archive/m-0950`, { method: "DELETE" });
	assert(freeCleared.status === 200 && freeCleared.body.archive.count === 0 && freeCleared.body.archive.history === 0, `and it can be deleted for good, got ${JSON.stringify(freeCleared.body)}`);

	// --- 7c. Add a note with no topic, and the Memory tab's Changes ---------------
	// The tab's Add a note sends no topic: code files it under the topic whose
	// notes share the most words with it, else a topic named by its own first
	// words. An empty topic is still refused for a fact, as before.
	const filed = await requestJson(`${room}/memory/entries`, jsonBody("POST", { kind: "fact", text: "Legal reviews the Nordwind contract renewal." }));
	assert(filed.status === 200 && filed.body.entry.topic === "Commercial terms", `a note with no topic goes under the topic that shares its words, got ${filed.status}: ${JSON.stringify(filed.body)}`);
	const named = await requestJson(`${room}/memory/entries`, jsonBody("POST", { kind: "fact", text: "Zebra crossings outside the depot need repainting." }));
	assert(named.status === 200 && /zebra/i.test(named.body.entry.topic) && !["Commercial terms", "Working style"].includes(named.body.entry.topic), `a note that shares no word opens a topic named by its first words, got ${named.status}: ${JSON.stringify(named.body?.entry)}`);
	// The person never names that topic, so its first words make a name the room takes: no leading #, and within the limit.
	const hashed = await requestJson(`${room}/memory/entries`, jsonBody("POST", { kind: "fact", text: "#1 priority is quartzite flagstones for the courtyard." }));
	assert(hashed.status === 200 && !hashed.body.entry.topic.startsWith("#") && /priority/i.test(hashed.body.entry.topic), `a note that starts with # is added under a name without it, got ${hashed.status}: ${JSON.stringify(hashed.body)}`);
	const longLink = `https://intranet.example/${"handbook-chapter-".repeat(9)}appendix explains the kiln schedule.`;
	const linked = await requestJson(`${room}/memory/entries`, jsonBody("POST", { kind: "fact", text: longLink }));
	assert(linked.status === 200 && linked.body.entry.topic.length <= MEMORY_TOPIC_NAME_MAX_CHARS, `a note that opens with a long link is added under a name within the limit, got ${linked.status}: ${JSON.stringify(linked.body)}`);
	const emptyTopic = await requestJson(`${room}/memory/entries`, jsonBody("POST", { topic: "", kind: "fact", text: "An empty topic stays refused." }));
	assert(emptyTopic.status === 400 && emptyTopic.body?.code === "memory_topic_name", `an empty topic is still refused for a fact, got ${emptyTopic.status}: ${JSON.stringify(emptyTopic.body)}`);

	// Changes reads the history as one list of changes: an undo's own save is
	// left out and shows as "undone" on the row it took back, with that row's
	// Redo: the undo's own row, through the same undo route.
	const changesOf = async (query: string) => {
		const answer = await requestJson(`${room}/memory/history?${query}`);
		assert(answer.status === 200, `GET memory/history?${query} should return 200, got ${answer.status}: ${JSON.stringify(answer.body)}`);
		return answer.body as { history: any[]; next?: string };
	};
	const rowsOfChanges = (page: { history: any[] }) => page.history.flatMap((event: any) => (event.changes ?? []).map((change: any) => ({ ...change, saveId: event.saveId, kind: event.kind })));
	const addSave = (await changesOf("filter=all")).history.find((event: any) => event.entryId === named.body.entry.id && event.operation === "add");
	assert(addSave, "the add is a save of its own in Changes");
	const undoAdd = await requestJson(`${room}/memory/undo`, jsonBody("POST", { saveId: addSave.saveId, note: named.body.entry.id }));
	assert(undoAdd.status === 200, `the add's Undo goes through, got ${undoAdd.status}: ${JSON.stringify(undoAdd.body)}`);
	const plain = (await changesOf("")).history;
	assert(plain.some((event: any) => event.kind === "undo"), "without a filter the history still lists the undo's own save, as it always has");
	const allAfterUndo = await changesOf("filter=all");
	assert(!allAfterUndo.history.some((event: any) => event.kind === "undo"), `Changes leaves the undo's own save out, got ${JSON.stringify(allAfterUndo.history.map((event: any) => event.kind))}`);
	const undoneAdd = rowsOfChanges(allAfterUndo).find((row: any) => row.change === "added" && row.after?.includes("Zebra"));
	assert(undoneAdd?.undone === true && undoneAdd.note === null && undoneAdd.redo?.note === named.body.entry.id && undoneAdd.redo.saveId === undoAdd.body.undoId, `an undone add says so and names its Redo, got ${JSON.stringify(undoneAdd)}`);
	const removed = rowsOfChanges(await changesOf("filter=removed"));
	assert(removed.length > 0 && removed.every((row: any) => row.change === "archived" || row.change === "deleted" || (row.change === "added" && row.undone === true)), `Removed holds only notes moved to the archive, deleted from it, or an add undone, got ${JSON.stringify(removed.map((row: any) => row.change))}`);
	assert(["archived", "deleted"].every((kind) => removed.some((row: any) => row.change === kind)) && removed.some((row: any) => row.change === "added" && row.after?.includes("Zebra")), `Removed finds each kind, got ${JSON.stringify(removed.map((row: any) => [row.change, row.after ?? row.before]))}`);
	const redo = await requestJson(`${room}/memory/undo`, jsonBody("POST", { saveId: undoneAdd.redo.saveId, note: undoneAdd.redo.note }));
	assert(redo.status === 200, `Redo is the undo's own row taken back, got ${redo.status}: ${JSON.stringify(redo.body)}`);
	assert(allEntries((await requestJson(`${room}/memory/entries`)).body).some((e: any) => e.id === named.body.entry.id), "after Redo the note is back among the notes");
	const redone = rowsOfChanges(await changesOf("filter=all")).find((row: any) => row.change === "added" && row.after?.includes("Zebra"));
	assert(redone && redone.undone === undefined && redone.note === named.body.entry.id && redone.redo === undefined, `after Redo the add is in force again, with its Undo, got ${JSON.stringify(redone)}`);
	assert(!rowsOfChanges(await changesOf("filter=removed")).some((row: any) => row.change === "added"), "and it has left Removed");

	// Search and the filter run on the server, so a match many pages down is
	// found on the first page: 45 saves after the zebra note push it past the
	// first 40.
	for (let i = 0; i < 45; i += 1) {
		const flipped = await requestJson(`${room}/memory/entries/${filed.body.entry.id}`, jsonBody("PUT", { pinned: i % 2 === 0 }));
		assert(flipped.status === 200, `pin ${i} should go through, got ${flipped.status}`);
	}
	const firstAll = await changesOf("filter=all");
	assert(typeof firstAll.next === "string" && !rowsOfChanges(firstAll).some((row: any) => row.after?.includes("Zebra")), "the zebra note's add is past Changes' first page");
	const searched = await changesOf(`filter=all&q=${encodeURIComponent("ZEBRA crossings")}`);
	assert(rowsOfChanges(searched).some((row: any) => row.change === "added" && row.after?.includes("Zebra")) && rowsOfChanges(searched).every((row: any) => `${row.before ?? ""} ${row.after ?? ""} ${row.topic ?? ""}`.toLowerCase().includes("zebra crossings")), `search finds the match on its first page, ignoring case, and only matches, got ${JSON.stringify(rowsOfChanges(searched).map((row: any) => row.after ?? row.before))}`);
	assert(searched.next === undefined, "a search with a few matches is one page");
	const topicSearch = rowsOfChanges(await changesOf(`filter=all&q=${encodeURIComponent("commercial terms")}`));
	assert(topicSearch.some((row: any) => row.after?.includes("Legal reviews")), "search reads a row's topic too");
	const nothing = await changesOf(`filter=removed&q=${encodeURIComponent("no such words anywhere")}`);
	assert(nothing.history.length === 0 && nothing.next === undefined, `a search with no match answers an empty page, got ${JSON.stringify(nothing)}`);
	const badFilter = await requestJson(`${room}/memory/history?filter=everything`);
	assert(badFilter.status === 400, `an unknown filter is refused, got ${badFilter.status}`);

	// --- 7d. A ticked item, and several notes deleted for good in one call ------
	const tickRoom = await requestJson("/api/persistent-agents", jsonBody("POST", { displayName: "Memory Entries Tick Smoke Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }));
	const tickId = String(tickRoom.body?.agent?.id ?? "");
	const tick = `/api/persistent-agents/${tickId}`;
	fs.writeFileSync(path.join(agentsRoot, tickId, "L1b", "current.md"), V1_L1B(tickId), { mode: 0o600 });
	const tickCards = async (): Promise<any[]> => (await requestJson(`${tick}/memory/entries`)).body.topics.flatMap((topic: any) => topic.entries);
	const cardWith = async (words: string) => (await tickCards()).find((entry: any) => entry.text.includes(words));
	// What the room starts its next conversation on.
	const roomReads = (): string => renderBootMemory(fs.readFileSync(path.join(agentsRoot, tickId, "L1b", "current.md"), "utf-8"), "");
	const addendum = (await cardWith("addendum")).id as string;
	const tickTo = (status: "open" | "done") => requestJson(`${tick}/memory/entries/${addendum}`, jsonBody("PUT", { status }));
	assert(roomReads().includes("signed addendum"), "an open item is part of what the room reads");
	assert((await tickTo("done")).status === 200 && !roomReads().includes("signed addendum"), "a ticked item is out of what the room reads");
	assert(roomReads().includes("Nordwind") && (await cardWith("addendum"))?.status === "done", "every other note is still read, and the person still sees the ticked item");
	assert((await tickTo("open")).status === 200 && roomReads().includes("signed addendum"), "a reopened item is read again");

	const removeMany = (ids: string[]) => requestJson(`${tick}/memory/archive/delete`, jsonBody("POST", { ids }));
	const nordwindNote = (await cardWith("Nordwind")).id as string, invoiceNote = (await cardWith("Invoices")).id as string, summaryNote = (await cardWith("one page")).id as string;
	await requestJson(`${tick}/memory/entries/${nordwindNote}`, { method: "DELETE" });
	await requestJson(`${tick}/memory/entries/${invoiceNote}`, { method: "DELETE" });
	await tickTo("done");
	for (const ids of [undefined, "m-0001", [], [7]] as unknown[]) {
		const refused = await requestJson(`${tick}/memory/archive/delete`, jsonBody("POST", { ids }));
		assert(refused.status === 400, `a delete that names no notes is refused: ${JSON.stringify(ids)} got ${refused.status}`);
	}
	// An archive whose read fails says nothing of what it holds, so deleting the ticked item is refused before anything
	// is written, and so is deleting archived notes alone, which says none of them is gone: the archived notes and the
	// item stay as they were, and a settle once the archive reads again changes nothing. Pressed again, the Delete takes
	// only the item she ticked. A file's mode does not stop its owner reading it on Windows, nor anyone as root; the rows
	// at start below use this too.
	const canForceFsRefusal = process.platform !== "win32" && process.getuid?.() !== 0;
	if (canForceFsRefusal) {
		const archiveFile = (fs.readdirSync(path.join(agentsRoot, tickId), { recursive: true }) as string[]).map((name) => path.join(agentsRoot, tickId, name)).find((file) => path.basename(file) === MEMORY_ARCHIVE_ENTRIES_FILE);
		assert(archiveFile, "the room's archive is on disk");
		const archiveBytes = fs.readFileSync(archiveFile);
		const memoryFile = path.join(agentsRoot, tickId, "L1b", "current.md");
		const memoryBytes = fs.readFileSync(memoryFile);
		const summaryBefore = (await cardWith("one page"))?.text;
		const historyBefore = JSON.stringify((await requestJson(`${tick}/memory/history`)).body);
		fs.chmodSync(archiveFile, 0o000); // portability-ok: skipped on Windows and for root, above
		let unread: Awaited<ReturnType<typeof requestJson>>;
		let unreadArchived: Awaited<ReturnType<typeof requestJson>>;
		let unreadReworded: Awaited<ReturnType<typeof requestJson>>;
		try {
			unread = await removeMany([addendum]);
			unreadArchived = await removeMany([nordwindNote, invoiceNote]);
			// Archived with its words changed: the words would be saved first, then the archive refused.
			unreadReworded = await requestJson(`${tick}/memory/entries/${summaryNote}`, jsonBody("DELETE", { text: "- The summary fits on two pages, REWORDCODE-4471." }));
		} finally {
			fs.chmodSync(archiveFile, 0o600); // portability-ok: skipped on Windows and for root, above
		}
		assert(fs.readFileSync(archiveFile).equals(archiveBytes), "an archive that couldn't be read is left byte for byte");
		assert(unread.status >= 500, `deleting with an archive that can't be read is refused, got ${unread.status}: ${JSON.stringify(unread.body).slice(0, 300)}`);
		assert((await cardWith("addendum"))?.status === "done", "the ticked item is still there");
		assert(unreadArchived.status >= 500, `deleting archived notes with an archive that can't be read is refused, got ${unreadArchived.status}: ${JSON.stringify(unreadArchived.body).slice(0, 300)}`);
		assert(unreadArchived.body?.deleted === undefined && unreadArchived.body?.archive === undefined, `nothing is said to be gone, got ${JSON.stringify(unreadArchived.body).slice(0, 300)}`);
		assert(unreadReworded.status >= 500, `archiving a note with changed words with an archive that can't be read is refused, got ${unreadReworded.status}: ${JSON.stringify(unreadReworded.body).slice(0, 300)}`);
		assert(fs.readFileSync(memoryFile).equals(memoryBytes) && (await cardWith("one page"))?.text === summaryBefore, "the note keeps its words: the memory is left byte for byte");
		assert(JSON.stringify((await requestJson(`${tick}/memory/history`)).body) === historyBefore, "the history gains no save");
		const archivedBefore = JSON.stringify((await requestJson(`${tick}/memory/archive?limit=50`)).body.entries);
		const othersBefore = JSON.stringify((await tickCards()).filter((entry) => entry.id !== addendum));
		const settled = await requestJson(`${tick}/memory/entries`);
		assert(settled.status === 200, `the room is read, and settled first, got ${settled.status}: ${JSON.stringify(settled.body).slice(0, 300)}`);
		assert((await cardWith("addendum"))?.status === "done", "a settle once the archive reads again leaves the ticked item");
		assert(JSON.stringify((await requestJson(`${tick}/memory/archive?limit=50`)).body.entries) === archivedBefore, "a settle leaves the archived notes as they were");
		const pressedAgain = await removeMany([addendum]);
		assert(pressedAgain.status === 200 && pressedAgain.body.deleted === 1, `the Delete pressed again deletes the ticked item, got ${pressedAgain.status}: ${JSON.stringify(pressedAgain.body).slice(0, 300)}`);
		assert(!(await cardWith("addendum")), "the ticked item is gone");
		assert(JSON.stringify((await requestJson(`${tick}/memory/archive?limit=50`)).body.entries) === archivedBefore, "the archived notes are as they were");
		assert(JSON.stringify(await tickCards()) === othersBefore, "every other note is as it was");
	} else console.log("SKIPPED: deleting with an archive that can't be read, since a file can't be made unreadable on Windows or as root");
	// Two archived notes and the ticked item go; a note still in memory, named by mistake, stays. Where the archive was
	// made unreadable above, the ticked item went when the Delete was pressed again, and this finds it gone.
	const manyGone = await removeMany([nordwindNote, addendum, summaryNote]);
	assert(manyGone.status === 200 && manyGone.body.deleted === (canForceFsRefusal ? 1 : 2), `the archived note and the ticked item are deleted, got ${manyGone.status}: ${JSON.stringify(manyGone.body)}`);
	const leftAfter = await requestJson(`${tick}/memory/archive?limit=50`);
	assert(JSON.stringify(leftAfter.body.entries.map((entry: any) => entry.id)) === JSON.stringify([invoiceNote]), `only the archived note that was not named is left, got ${JSON.stringify(leftAfter.body.entries)}`);
	assert(!(await cardWith("addendum")) && (await cardWith("one page"))?.id === summaryNote, "the ticked item is gone, and a note in memory is never deleted this way");
	for (const id of [nordwindNote, addendum]) assert((await requestJson(`${tick}/memory/archive/${id}/restore`, { method: "POST" })).status === 400, "nothing deleted this way can be brought back");
	// The history still says what went; no Undo of an earlier change brings a deleted note back.
	const tickHistory = ((await requestJson(`${tick}/memory/history`)).body.history ?? []) as any[];
	for (const row of tickHistory.filter((event) => [nordwindNote, addendum].includes(event.entryId) && event.operation !== "archive_delete")) {
		const undone = await requestJson(`${tick}/memory/undo`, jsonBody("POST", { saveId: row.saveId, note: row.entryId }));
		assert(undone.status >= 400, `no Undo brings back a note deleted for good (${row.operation}), got ${undone.status}: ${JSON.stringify(undone.body).slice(0, 300)}`);
	}
	assert(!(await cardWith("Nordwind")) && !(await cardWith("addendum")), "and neither note is back in memory");
	// Sent again after its answer was lost, it deletes nothing more; the last one empties the archive.
	const again = await removeMany([nordwindNote, addendum]);
	assert(again.status === 200 && again.body.deleted === 0, `the same delete sent again finds nothing to delete, got ${JSON.stringify(again.body)}`);
	// An archive from before ids were minted against it can hold two rows under one id: deleting that note takes
	// every row of it, so none of its words stay behind, and the same call sent again deletes nothing more. On the
	// desktop the note goes as Forget erases it, and the answer counts it once.
	const tickArchive = (fs.readdirSync(path.join(agentsRoot, tickId), { recursive: true }) as string[]).map((name) => path.join(agentsRoot, tickId, name)).find((file) => path.basename(file) === MEMORY_ARCHIVE_ENTRIES_FILE);
	assert(tickArchive, "the room's archive is on disk");
	const invoiceRow = parseArchive(fs.readFileSync(tickArchive, "utf-8")).find((entry) => entry.id === invoiceNote);
	assert(invoiceRow, "the archived invoice note has its row");
	fs.writeFileSync(tickArchive, appendToArchive(fs.readFileSync(tickArchive, "utf-8"), [{ ...invoiceRow, text: "- Invoices went out on the fifth, TWICEFILED-5512." }], [{ archived: invoiceRow.archived, why: invoiceRow.why, topic: invoiceRow.topic, section: invoiceRow.section }]), { mode: 0o600 });
	assert(parseArchive(fs.readFileSync(tickArchive, "utf-8")).filter((entry) => entry.id === invoiceNote).length === 2, "the archive holds two rows under the invoice note's id");
	const emptied = await removeMany([invoiceNote]);
	assert(emptied.status === 200 && emptied.body.deleted === 1 && emptied.body.archive.count === 0, `the last one empties the archive, both rows of its id, got ${JSON.stringify(emptied.body)}`);
	const archiveLeft = fs.readFileSync(tickArchive, "utf-8");
	assert(!archiveLeft.includes(invoiceNote) && !archiveLeft.includes("TWICEFILED-5512") && !archiveLeft.includes("Invoices"), `no row of the deleted note is left in the archive: ${archiveLeft.slice(0, 600)}`);
	const emptiedAgain = await removeMany([invoiceNote]);
	assert(emptiedAgain.status === 200 && emptiedAgain.body.deleted === 0 && emptiedAgain.body.archive.count === 0, `the same delete sent again deletes nothing more, got ${JSON.stringify(emptiedAgain.body)}`);

	// --- 8. The pane while the room is in a conversation ----------------------
	// The field failure: with a turn in flight, the read-only Memory pane asked
	// for the room's entries and got a 400 "This room is in the middle of a turn"
	// where the memory should have been. A read changes nothing, so it answers —
	// read-only, with the reason — and on a room whose file has no entry ids it
	// renders from a migration done in memory, leaving the file exactly as it is.
	const busyRoom = await requestJson("/api/persistent-agents", jsonBody("POST", { displayName: "Memory Entries Busy Smoke Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }));
	assert(busyRoom.status === 201, `the busy room should be created, got ${busyRoom.status}: ${JSON.stringify(busyRoom.body)}`);
	const busyId = String(busyRoom.body?.agent?.id ?? "");
	const busy = `/api/persistent-agents/${busyId}`;
	const busyL1bPath = path.join(agentsRoot, busyId, "L1b", "current.md");
	fs.writeFileSync(busyL1bPath, V1_L1B(busyId), { mode: 0o600 });
	const busyBytesBefore = fs.readFileSync(busyL1bPath, "utf-8");

	const conversationId = `smokeconv_busy_${Date.now().toString(36)}`;
	const seeded = await requestJson(`${busy}/threads/${conversationId}`, jsonBody("PUT", { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }));
	assert(seeded.status === 200, `seeding the busy room's thread should return 200, got ${seeded.status}: ${JSON.stringify(seeded.body).slice(0, 300)}`);
	const WebSocketImpl: any = (await import("ws")).default;
	busySocket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${busyId}&conversationId=${conversationId}&modelProvider=openai-compatible&model=room-model&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const busyFrames: any[] = [];
	busySocket.addEventListener("message", (event: { data: unknown }) => {
		try { busyFrames.push(JSON.parse(String(event.data))); } catch {}
	});
	await new Promise<void>((resolve, reject) => {
		busySocket.addEventListener("open", () => resolve());
		busySocket.addEventListener("error", () => reject(new Error("the busy room's websocket failed to connect")));
	});
	await waitUntil(() => busyFrames.some((frame) => frame?.type === "ready"), "the busy room's socket is ready");
	busySocket.send(JSON.stringify({ type: "prompt", text: "Tell me what you remember about the Nordwind contract." }));
	await waitUntil(() => hangingRequests > 0, "the busy room's turn reaches the gateway");
	const roomIsBusy = async (): Promise<boolean> => {
		const statuses = await requestJson("/api/persistent-agents");
		const rows = statuses.body?.agents ?? statuses.body ?? [];
		return (Array.isArray(rows) ? rows : []).find((row: any) => row.id === busyId)?.activeThread?.inFlight === true;
	};
	await waitUntil(roomIsBusy, "the busy room reports a turn in flight");

	const busyEntries = await requestJson(`${busy}/memory/entries`);
	assert(busyEntries.status === 200, `a read never refuses for a busy room, got ${busyEntries.status}: ${JSON.stringify(busyEntries.body)}`);
	assert(busyEntries.body.readOnly === true && typeof busyEntries.body.reason === "string" && busyEntries.body.reason.length > 0, `a busy room's entries come back read-only with the reason, got ${JSON.stringify({ readOnly: busyEntries.body.readOnly, reason: busyEntries.body.reason })}`);
	const busyCards = (busyEntries.body.topics ?? []).flatMap((topic: any) => topic.entries);
	assert(busyCards.length === 4, `the pane must show the memory, not an error, and it showed ${busyCards.length} entries`);
	assert(busyCards.every((entry: any) => /^m-\d{4}$/.test(entry.id)), `an unmigrated file is rendered from a migration done in memory, so every card still has an id, got ${JSON.stringify(busyCards.map((entry: any) => entry.id))}`);
	assert(busyEntries.body.migrated === undefined, "a busy read never claims it migrated the file, because it did not write one");
	assert(fs.readFileSync(busyL1bPath, "utf-8") === busyBytesBefore, "a busy read writes nothing: the room's memory file must be byte for byte as it was");
	assert(!fs.existsSync(path.join(agentsRoot, busyId, "events", "memory-edit")) || fs.readdirSync(path.join(agentsRoot, busyId, "events", "memory-edit")).length === 0, "a busy read records no memory edit");

	const busyArchive = await requestJson(`${busy}/memory/archive`);
	assert(busyArchive.status === 200 && busyArchive.body.readOnly === true, `the archive list reads while the room is busy, got ${busyArchive.status}: ${JSON.stringify(busyArchive.body)}`);
	const busyHistory = await requestJson(`${busy}/memory/history`);
	assert(busyHistory.status === 200 && busyHistory.body.readOnly === true && Array.isArray(busyHistory.body.history), `the history reads while the room is busy, got ${busyHistory.status}: ${JSON.stringify(busyHistory.body).slice(0, 200)}`);

	// The rows below run on their own, so a run names each one that fails.
	const rowsFailed: string[] = [];
	const row = async (name: string, check: () => Promise<void>): Promise<void> => {
		try { await check(); } catch (error) { rowsFailed.push(`${name}: ${(error as Error).message}`); }
	};
	const busyNotes = async (): Promise<any[]> => ((await requestJson(`${busy}/memory/entries`)).body?.topics ?? []).flatMap((topic: any) => topic.entries);
	const waitingHeaders = { "content-type": "application/json", prefer: "wait" };

	// Two windows on one note: the later one's words never take the place of words it hasn't seen without saying so.
	await row("words typed over what the note no longer says are not saved, by an edit nor by an archive that carries them", async () => {
		const added = await requestJson(`${busy}/memory/entries`, jsonBody("POST", { topic: "Commercial terms", kind: "fact", text: "The offer runs until May." }));
		const note = `${busy}/memory/entries/${added.body.entry.id}`;
		const said = async () => (await busyNotes()).find((entry) => entry.id === added.body.entry.id)?.text;
		const first = await requestJson(note, jsonBody("PUT", { text: "The offer runs until June.", over: "The offer runs until May." }));
		assert(first.status === 200, `over the words it says, got ${first.status}: ${JSON.stringify(first.body)}`);
		const second = await requestJson(note, jsonBody("PUT", { text: "The offer runs until July.", over: "The offer runs until May." }));
		assert(second.status === 409 && second.body?.code === "memory_note_changed_meanwhile" && second.body?.details?.now === "The offer runs until June.", `over older ones: refused, and told what it says, got ${second.status}: ${JSON.stringify(second.body)}`);
		const gone = await requestJson(note, jsonBody("DELETE", { text: "The offer runs until July.", over: "The offer runs until May." }));
		assert(gone.status === 409 && await said() === "The offer runs until June.", `an archive with such words archives nothing, got ${gone.status}, and the note says ${await said()}`);
		const again = await requestJson(note, jsonBody("PUT", { text: "The offer runs until June.", over: "The offer runs until May." }));
		assert(again.status === 200, `the same words sent again are no clash, got ${again.status}`);
		const saved = await requestJson(note, jsonBody("PUT", { text: "The offer runs until July.", over: "The offer runs until June." }));
		assert(saved.status === 200 && await said() === "The offer runs until July.", `over what it says now they are saved, got ${saved.status}`);
	});

	// A note change made while the room answers is saved at once, as when the room is idle: the answer keeps the memory
	// it started with. The wait the page asked for before (Prefer: wait) holds nothing back.
	await row("while the room answers, a note added, pinned, reworded or archived is saved at once", async () => {
		const added = await requestJson(`${busy}/memory/entries`, jsonBody("POST", { topic: "Commercial terms", kind: "fact", text: "- Written mid-turn." }));
		assert(added.status === 200 && added.body?.entry?.text === "- Written mid-turn.", `an add during a turn is saved at once, got ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
		const pinned = await requestJson(`${busy}/memory/entries/${busyCards[0].id}`, jsonBody("PUT", { pinned: true }));
		assert(pinned.status === 200 && pinned.body?.entry?.pinned === true, `a pin during a turn is saved at once, got ${pinned.status}: ${JSON.stringify(pinned.body).slice(0, 300)}`);
		const reworded = await requestJson(`${busy}/memory/entries/${busyCards[1].id}`, { method: "PUT", headers: waitingHeaders, body: JSON.stringify({ text: "- Reworded mid-turn." }) });
		assert(reworded.status === 200 && reworded.body?.entry?.text === "- Reworded mid-turn.", `a rewording sent to wait is saved at once, got ${reworded.status}: ${JSON.stringify(reworded.body).slice(0, 300)}`);
		const archived = await requestJson(`${busy}/memory/entries/${busyCards[2].id}`, { method: "DELETE", headers: { prefer: "wait" } });
		assert(archived.status === 200 && archived.body?.archived?.id === busyCards[2].id, `an archive sent to wait is saved at once, got ${archived.status}: ${JSON.stringify(archived.body).slice(0, 300)}`);
		const notes = await busyNotes();
		assert(notes.some((entry) => entry.text === "- Written mid-turn."), "the added note reads at once");
		assert(notes.find((entry) => entry.id === busyCards[0].id)?.pinned === true, "the pin reads at once");
		assert(notes.find((entry) => entry.id === busyCards[1].id)?.text === "- Reworded mid-turn.", "the new words read at once");
		assert(!notes.some((entry) => entry.id === busyCards[2].id), "the archived note is out of the notes at once");
		assert(await roomIsBusy(), "the room still answers after every change");
	});

	// Delete for good waits for the answer to end, as it always has: one archived note, several at once, and Forget. Its
	// neighbour: the same delete once the answer ended.
	await row("while the room answers, delete for good, of one note or several, and Forget are refused and delete nothing", async () => {
		const busyGone = await requestJson(`${busy}/memory/archive/m-0001`, { method: "DELETE" });
		assert(busyGone.status === 400 && busyGone.body?.code === "memory_room_busy", `a delete for good during a turn is refused before anything is looked up, got ${busyGone.status}: ${JSON.stringify(busyGone.body)}`);
		const one = await requestJson(`${busy}/memory/archive/${busyCards[2].id}`, { method: "DELETE", headers: { prefer: "wait" } });
		assert(one.status === 400 && one.body?.code === "memory_room_busy", `deleting an archived note for good is refused while the room answers, got ${one.status}: ${JSON.stringify(one.body).slice(0, 300)}`);
		const several = await requestJson(`${busy}/memory/archive/delete`, { method: "POST", headers: waitingHeaders, body: JSON.stringify({ ids: [busyCards[2].id] }) });
		assert(several.status === 400 && several.body?.code === "memory_room_busy", `deleting several for good is refused while the room answers, got ${several.status}: ${JSON.stringify(several.body).slice(0, 300)}`);
		const forgotten = await requestJson(`${busy}/memory/entries/${busyCards[3].id}/forget`, jsonBody("POST", { alsoIds: [] }));
		assert(forgotten.status === 400 && forgotten.body?.code === "memory_room_busy", `Forget is refused while the room answers, got ${forgotten.status}: ${JSON.stringify(forgotten.body).slice(0, 300)}`);
		const archive = ((await requestJson(`${busy}/memory/archive`)).body?.entries ?? []).map((entry: any) => entry.id);
		assert(archive.includes(busyCards[2].id), `the archived note is still in the archive, got ${JSON.stringify(archive)}`);
		assert((await busyNotes()).some((entry) => entry.id === busyCards[3].id), "the note Forget named is still in memory");
		endHangingTurns();
		await waitUntil(async () => !(await roomIsBusy()), "the busy room's turn ends");
		const after = await requestJson(`${busy}/memory/archive/${busyCards[2].id}`, { method: "DELETE" });
		assert(after.status === 200 && after.body?.deleted?.id === busyCards[2].id, `once the answer ended the same delete for good lands, got ${after.status}: ${JSON.stringify(after.body).slice(0, 300)}`);
	});

	// Notes she added or changed by hand since the chat's start text was made: her next message tells the model once,
	// with Memory off too. A pin is no change of words, and a note gone again before the message is not told.
	await row("her next message tells the model, once, of the notes she added or reworded by hand, Memory off too; not of a pin or a note gone again", async () => {
		const gone = await requestJson(`${busy}/memory/entries`, jsonBody("POST", { topic: "Commercial terms", kind: "fact", text: "- Gone before the message." }));
		assert(gone.status === 200, `the note to take out again saves, got ${gone.status}`);
		assert((await requestJson(`${busy}/memory/entries/${gone.body.entry.id}`, { method: "DELETE" })).status === 200, "and goes to the archive");
		assert((await requestJson(`${busy}/memory-switch`, jsonBody("PUT", { on: false }))).status === 200, "Memory goes off");
		assert((await requestJson(`${busy}/memory/entries`, jsonBody("POST", { topic: "Commercial terms", kind: "fact", text: "- Added with Memory off." }))).status === 200, "a note added with Memory off saves");
		// Her message's own request, by its last words: a call of the room's upkeep that was already on its way when Memory
		// went off can reach the model first.
		const hers = (from: number, text: string) => gatewayBodies.slice(from).map(lastUserText).find((words) => words.endsWith(text));
		const asked = gatewayBodies.length;
		busySocket.send(JSON.stringify({ type: "prompt", text: "What do you know now?" }));
		await waitUntil(() => hers(asked, "What do you know now?") !== undefined, "her next message reaches the model");
		const told = hers(asked, "What do you know now?") ?? "";
		assert(told.startsWith(MEMORY_CHANGED_OPEN) && told.endsWith("What do you know now?"), `the line is in front of her message, got ${JSON.stringify(told.slice(0, 300))}`);
		assert(["- Written mid-turn.", "- Reworded mid-turn.", "- Added with Memory off."].every((words) => told.includes(JSON.stringify(words))) && told.includes("by hand"), `each note she added or reworded is quoted, got ${JSON.stringify(told)}`);
		assert(!told.includes("Gone before the message") && !told.includes(busyCards[0].text), `a note gone again, and a pinned one, are not, got ${JSON.stringify(told)}`);
		endHangingTurns();
		await waitUntil(async () => !(await roomIsBusy()), "that answer ends");
		const again = gatewayBodies.length;
		busySocket.send(JSON.stringify({ type: "prompt", text: "And now?" }));
		await waitUntil(() => hers(again, "And now?") !== undefined, "the message after reaches the model");
		assert(!(hers(again, "And now?") ?? "").includes(MEMORY_CHANGED_OPEN), `told once: the message after carries no line, got ${JSON.stringify((hers(again, "And now?") ?? "").slice(0, 300))}`);
		endHangingTurns();
		await waitUntil(async () => !(await roomIsBusy()), "that answer ends too");
		assert((await requestJson(`${busy}/memory-switch`, jsonBody("PUT", { on: true }))).status === 200, "Memory goes on again");
	});

	// Her message in the busy room, answered: the request the model got for it.
	const hers = (from: number, text: string) => gatewayBodies.slice(from).find((body) => lastUserText(body).endsWith(text));
	const startText = (body: string): string => ((JSON.parse(body).messages ?? []) as any[]).filter((message) => message.role === "system" || message.role === "developer").map((message) => (typeof message.content === "string" ? message.content : JSON.stringify(message.content))).join("\n");
	const say = async (text: string): Promise<string> => {
		const from = gatewayBodies.length;
		busySocket.send(JSON.stringify({ type: "prompt", text }));
		await waitUntil(() => hers(from, text) !== undefined, `"${text}" reaches the model`);
		endHangingTurns();
		await waitUntil(async () => !(await roomIsBusy()), `the answer to "${text}" ends`);
		return hers(from, text) ?? "";
	};
	// An Undo in the Memory tab's history, and the Undo of that Undo, with the conversation started: her next message runs
	// on memory as it now is, and the model is told once that she changed it by hand. The answer no longer says the
	// change waits for a next conversation.
	await row("after History's Undo, and after its own Undo, her next message runs on memory as it now is and is told once", async () => {
		const target = (await busyNotes()).find((entry) => entry.kind === "fact");
		assert(target, "a note to reword");
		const before = target.text;
		assert((await requestJson(`${busy}/memory/entries/${target.id}`, jsonBody("PUT", { text: "- Reworded, then undone." }))).status === 200, "the note is reworded by hand");
		await say("Noted the rewording?");
		const undoNewest = async (label: string): Promise<void> => {
			const newest = ((await requestJson(`${busy}/memory/history`)).body?.history ?? [])[0];
			const undone = await requestJson(`${busy}/memory/undo`, jsonBody("POST", { saveId: newest?.id, note: target.id }));
			assert(undone.status === 200, `${label} lands, got ${undone.status}: ${JSON.stringify(undone.body).slice(0, 300)}`);
			assert(!("openConversationKeepsMemory" in (undone.body ?? {})), `${label}'s answer no longer says the change waits for a next conversation, got ${JSON.stringify(undone.body).slice(0, 300)}`);
		};
		for (const [label, holds, gone] of [["History's Undo", before, "- Reworded, then undone."], ["the Undo of that Undo", "- Reworded, then undone.", before]] as const) {
			await undoNewest(label);
			const body = await say(`After ${label}?`);
			const told = lastUserText(body);
			assert(startText(body).includes(holds.replace(/^- /, "")) && !startText(body).includes(gone.replace(/^- /, "")), `after ${label} the start text holds memory as it now is, got ${JSON.stringify(startText(body).slice(-1500))}`);
			assert(told.startsWith(MEMORY_CHANGED_OPEN) && told.split(MEMORY_CHANGED_OPEN).length === 2 && told.includes("by hand"), `after ${label} the model is told once that memory changed by hand, got ${JSON.stringify(told.slice(0, 400))}`);
		}
		const after = lastUserText(await say("And after that?"));
		assert(!after.includes(MEMORY_CHANGED_OPEN), `told once: the message after carries no line, got ${JSON.stringify(after.slice(0, 300))}`);
	});
	// A delete and a move name no note's words to tell: each reaches the started conversation as History's Undo does, its
	// answer with no mark, and her next message runs on memory as it now is, told once. A pin and a delete for good change
	// nothing the conversation reads: nothing is owed.
	const owedChangedByHand = (): number => {
		const dir = path.join(agentsRoot, busyId, "runtime", "memory-to-tell", conversationId);
		return fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => fs.readFileSync(path.join(dir, file), "utf-8").includes("changedByHand")).length : 0;
	};
	for (const [label, change, gone] of [
		["a delete to Archived notes", async (note: any) => requestJson(`${busy}/memory/entries/${note.id}`, { method: "DELETE" }), true],
		["a move to another topic", async (note: any) => requestJson(`${busy}/memory/entries/${note.id}`, jsonBody("PUT", { topic: "Working style" })), false],
	] as const) {
		await row(`${label} by hand reaches the started conversation with her next message, told once`, async () => {
			const note = (await busyNotes()).find((entry) => entry.kind === "fact");
			assert(note, "a note to change");
			const changed = await change(note);
			assert(changed.status === 200 && !("openConversationKeepsMemory" in (changed.body ?? {})), `${label} lands and its answer has no mark, got ${changed.status}: ${JSON.stringify(changed.body).slice(0, 300)}`);
			assert(owedChangedByHand() === 1, `${label} is owed to the conversation once, got ${owedChangedByHand()}`);
			const body = await say(`After ${label}?`);
			assert(lastUserText(body).startsWith(MEMORY_CHANGED_OPEN) && lastUserText(body).includes("changed memory by hand"), `the model is told, got ${JSON.stringify(lastUserText(body).slice(0, 300))}`);
			assert(startText(body).includes(note.text.replace(/^- /, "")) !== gone, `the start text holds memory as it now is, got ${JSON.stringify(startText(body).slice(-1200))}`);
			assert(owedChangedByHand() === 0, "told once: nothing is owed after the message");
		});
	}
	await row("a pin and a delete for good by hand change nothing the started conversation reads, and owe it nothing", async () => {
		const note = (await busyNotes()).find((entry) => entry.kind === "fact");
		assert(note, "a note to pin");
		const pinned = await requestJson(`${busy}/memory/entries/${note.id}`, jsonBody("PUT", { pinned: !note.pinned }));
		const archived = ((await requestJson(`${busy}/memory/archive`)).body?.entries ?? [])[0];
		assert(archived, "an archived note to delete for good");
		const gone = await requestJson(`${busy}/memory/archive/${archived.id}`, { method: "DELETE" });
		for (const [label, answer] of [["the pin", pinned], ["the delete for good", gone]] as const) assert(answer.status === 200 && !("openConversationKeepsMemory" in (answer.body ?? {})), `${label} lands and its answer has no mark, got ${answer.status}: ${JSON.stringify(answer.body).slice(0, 300)}`);
		assert(owedChangedByHand() === 0, `nothing is owed, got ${owedChangedByHand()}`);
		const told = lastUserText(await say("After the pin and the delete for good?"));
		assert(!told.includes(MEMORY_CHANGED_OPEN), `her next message carries no line, got ${JSON.stringify(told.slice(0, 300))}`);
	});

	// Its neighbour: a room with no started conversation owes nothing, and its Undo's answer says nothing of one.
	await row("History's Undo in a room with no started conversation owes nothing", async () => {
		const target = allEntries((await requestJson(`${room}/memory/entries`)).body).find((entry: any) => entry.kind === "fact");
		assert((await requestJson(`${room}/memory/entries/${target.id}`, jsonBody("PUT", { text: "- Reworded where nobody talks." }))).status === 200, "a note is reworded by hand");
		const newest = ((await requestJson(`${room}/memory/history`)).body?.history ?? [])[0];
		const undone = await requestJson(`${room}/memory/undo`, jsonBody("POST", { saveId: newest?.id, note: target.id }));
		assert(undone.status === 200 && !("openConversationKeepsMemory" in (undone.body ?? {})), `the Undo lands and says nothing of a conversation, got ${undone.status}: ${JSON.stringify(undone.body).slice(0, 300)}`);
		const owedDir = path.join(agentsRoot, roomId, "runtime", "memory-to-tell");
		const owed = fs.existsSync(owedDir) ? fs.readdirSync(owedDir, { recursive: true }).map(String).filter((file) => file.endsWith(".json") && fs.readFileSync(path.join(owedDir, file), "utf-8").includes("changedByHand")) : [];
		assert(owed.length === 0, `nothing is owed to any conversation, got ${JSON.stringify(owed)}`);
	});

	// Last, in this process, since the shared-server switch stays on once it is set. A shared server refuses a note
	// change while the room answers, as before; the desktop saves it at once.
	Object.assign(process.env, smokeEnv());
	await import("../src/server-load-order.js");
	const { app: inProcess, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
	// A paired phone, paired as the computer pairs one and marked as the tunnel's check marks it: the routes read this
	// mark. `x-smoke-phone: 1` is the smoke's own phone; any other value names a phone a row paired.
	const { remoteDevices, remoteRoomExposure } = await import("../src/request-checks.js");
	const pairPhone = (): string => {
		const begun = remoteDevices.beginExchange(remoteDevices.mintEnrollCode().code, "Smoke phone");
		const id = begun.ok ? remoteDevices.approve(begun.requestId, "full") : null;
		assert(id, "a phone is paired");
		return id;
	};
	const smokePhone = pairPhone();
	inProcess.addHook("onRequest", async (req) => {
		const phone = req.headers["x-smoke-phone"];
		if (typeof phone !== "string") return;
		const id = phone === "1" ? smokePhone : phone;
		(req as any).exxRemoteDevice = remoteDevices.list().find((device) => device.id === id);
		assert((req as any).exxRemoteDevice, "a phone the tunnel lets in is paired");
	});
	await import("../src/room-routes.js");
	await import("../src/room-runtime-routes.js");
	await import("../src/room-thread-routes.js");
	await import("../src/room-settings-routes.js");
	const { beginPersistentAgentTurn, finishPersistentAgentTurn, getPersistentAgentThread, writePersistentAgentRuntimeState, writePersistentAgentThread } = await import("../src/persistent-agents.js");
	const { registerServerHooks } = await import("../src/server-hooks.js");
	const { withRoomSaveLock } = await import("../src/memory-commit.js");
	const local = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> => {
		const answer = await inProcess.inject({ method, url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
		return { status: answer.statusCode, body: answer.body ? JSON.parse(answer.body) : null };
	};
	const heldRoom = await local("POST", "/api/persistent-agents", { displayName: "Memory Entries Shared Smoke Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	assert(heldRoom.status === 201, `the in-process room should be created, got ${heldRoom.status}: ${JSON.stringify(heldRoom.body).slice(0, 300)}`);
	const heldId = String(heldRoom.body?.agent?.id ?? "");
	const heldConversation = `smokeconv_shared_${Date.now().toString(36)}`;
	const heldThread = await local("PUT", `/api/persistent-agents/${heldId}/threads/${heldConversation}`, { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] });
	assert(heldThread.status === 200, `the in-process conversation should be seeded, got ${heldThread.status}: ${JSON.stringify(heldThread.body).slice(0, 300)}`);
	const second = await local("POST", `/api/persistent-agents/${heldId}/memory/entries`, { topic: "Commercial terms", kind: "fact", text: "- Invoices go out on the first." });
	assert(second.status === 200, `a second note is added while the room is free, got ${second.status}: ${JSON.stringify(second.body).slice(0, 300)}`);
	// A new room starts with no open item: one added by hand, after the note.
	const heldItem = await local("POST", `/api/persistent-agents/${heldId}/memory/entries`, { kind: "item", text: "- Send the rates to the north depot." });
	assert(heldItem.status === 200, `an open item is added while the room is free, got ${heldItem.status}: ${JSON.stringify(heldItem.body).slice(0, 300)}`);
	const heldCards = ((await local("GET", `/api/persistent-agents/${heldId}/memory/entries`)).body.topics ?? []).flatMap((topic: any) => topic.entries).filter((entry: any) => entry.pinned !== true);
	assert(heldCards.length >= 2, `the in-process room has notes to change, got ${heldCards.length}`);
	const pinWaiting = (card: { id: string }) => local("PUT", `/api/persistent-agents/${heldId}/memory/entries/${card.id}`, { pinned: true }, { prefer: "wait" });
	const within = <T,>(work: Promise<T>, ms: number): Promise<T | "still waiting"> => Promise.race([work, new Promise<"still waiting">((resolve) => setTimeout(() => resolve("still waiting"), ms))]);
	const heldNotes = async () => ((await local("GET", `/api/persistent-agents/${heldId}/memory/entries`)).body.topics ?? []).flatMap((topic: any) => topic.entries);
	const notesUrl = (room: string) => `/api/persistent-agents/${room}/memory/entries`;
	const noteNow = async (id: string) => (await heldNotes()).find((entry: any) => entry.id === id);
	const answerRuns = (name: string) => {
		const turn = beginPersistentAgentTurn(heldId, heldConversation, { turnId: `turn_${name}`, connectionId: `ws_${name}` });
		let running = true;
		return { end: () => { if (running) finishPersistentAgentTurn(heldId, heldConversation, { turnId: turn.turnId, terminalReason: "completed" }); running = false; } };
	};
	const addNote = async (text: string): Promise<string> => {
		const added = await local("POST", notesUrl(heldId), { topic: "Commercial terms", kind: "fact", text });
		assert(added.status === 200, `a note is added while the room is free, got ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
		return String(added.body?.entry?.id);
	};

	await row("on the desktop a note changed while the room answers is saved at once, and the answer's Remember save after it leaves her words", async () => {
		const { applyNoteChangesLocked, runChangeRowsOf } = await import("../src/memory-apply.js");
		const { applyUserEdit, parseMemoryDocument, renderMemoryDocument } = await import("../src/memory-entries.js");
		const noteId = await addNote("- The canteen opens at noon.");
		const answer = answerRuns("edit_then_remember");
		try {
			// What the answer's Remember works from: memory as the answer read it when it started.
			const readAt = new Date().toISOString();
			const asRead = fs.readFileSync(path.join(agentsRoot, heldId, "L1b", "current.md"), "utf8");
			await new Promise((resolve) => setTimeout(resolve, 20));
			const herWords = "- The canteen opens at one.";
			const edited = await local("PUT", `${notesUrl(heldId)}/${noteId}`, { text: herWords });
			assert(edited.status === 200 && edited.body?.entry?.text === herWords, `her rewording is answered as when the room is idle, got ${edited.status}: ${JSON.stringify(edited.body).slice(0, 300)}`);
			assert((await noteNow(noteId))?.text === herWords, `the note reads her words at once, got ${JSON.stringify((await noteNow(noteId))?.text)}`);
			// Sent as the page sent a change before, asking to wait: saved at once all the same.
			const pinned = await local("PUT", `${notesUrl(heldId)}/${noteId}`, { pinned: true }, { prefer: "wait" });
			assert(pinned.status === 200 && (await noteNow(noteId))?.pinned === true, `a pin sent to wait is saved at once, got ${pinned.status}: ${JSON.stringify(pinned.body).slice(0, 300)}`);
			// The answer's Remember save comes after: it rewords that note as the answer read it, and adds one of its own.
			const today = localDay();
			const reworded = applyUserEdit(parseMemoryDocument(asRead), { op: "edit", id: noteId, text: "- The canteen opens at half past twelve.", today }).doc;
			const learned = applyUserEdit(reworded, { op: "add", topic: "Commercial terms", kind: "fact", text: "- Lunch vouchers come on Fridays.", saved: today }).doc;
			const rows = runChangeRowsOf(asRead, renderMemoryDocument(learned, "storage"));
			const saved = await withRoomSaveLock(heldId, async () => applyNoteChangesLocked(heldId, { runKind: "chat-learn", runId: `learn_edit_then_remember_${Date.now()}`, readAt, rows }, { why: "chat-learn", snapshotLabel: "chat-learn", unseen: true, whileAnswering: "land" }));
			assert(saved.held.length === 1, `the Remember change to her note waits for her pick, got ${JSON.stringify(saved)}`);
			const note = await noteNow(noteId);
			assert(note?.text === herWords && note?.pinned === true, `her words and her pin stay after the Remember save, got ${JSON.stringify(note)}`);
			assert((await heldNotes()).some((entry: any) => entry.text === "- Lunch vouchers come on Fridays."), "the Remember save's own note lands beside them");
			answer.end();
			assert((await noteNow(noteId))?.text === herWords, "her words stay once the answer ends");
		} finally {
			answer.end();
		}
	});
	await row("a ticked item deleted for good in the same millisecond it goes to the archive can't be brought back by an Undo of that step", async () => {
		const added = await local("POST", notesUrl(heldId), { kind: "item", text: "- Return the crane hire forms, STILLCLOCK-5520." });
		assert(added.status === 200, `an item is added while the room is free, got ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
		const itemId = String(added.body?.entry?.id);
		assert((await local("PUT", `${notesUrl(heldId)}/${itemId}`, { status: "done" })).status === 200, "the item is ticked");
		// The server's clock stands still through the whole delete, so both of its saves carry the same time.
		const RealDate = Date;
		let still = RealDate.now();
		class StillDate extends RealDate {
			constructor(value: number | string | Date = still) { super(value); }
			static now() { return still; }
		}
		globalThis.Date = StillDate as DateConstructor;
		let gone: { status: number; body: any };
		try {
			gone = await local("POST", `/api/persistent-agents/${heldId}/memory/archive/delete`, { ids: [itemId] });
		} finally {
			globalThis.Date = RealDate;
		}
		assert(gone.status === 200 && gone.body?.deleted === 1, `the ticked item is deleted for good, got ${gone.status}: ${JSON.stringify(gone.body).slice(0, 300)}`);
		// Every row of the history that names the item, but its deletion: its add, its tick, and any step between.
		const history = async () => ((await local("GET", `/api/persistent-agents/${heldId}/memory/history`)).body?.history ?? []) as any[];
		const rowsNaming = async (noteId: string) => (await history())
			.flatMap((event) => (event.changes ?? []).filter((change: any) => change.note === noteId).map((change: any) => ({ saveId: String(event.saveId), change: String(change.change) })));
		// On the desktop the delete erases the item as Forget does: the history keeps only that it was deleted, so no row
		// names its add or tick, and an Undo of every save in the history, for the item, is tried.
		const earlier = (await rowsNaming(itemId)).filter((each) => each.change !== "deleted");
		assert(earlier.length === 0, `the history names the item's add and tick no more, got ${JSON.stringify(earlier)}`);
		const saves = [...new Set((await history()).map((event) => String(event.saveId)))];
		assert(saves.length >= 2, `the history still holds the room's saves, got ${JSON.stringify(saves)}`);
		for (const saveId of saves) {
			const undone = await local("POST", `/api/persistent-agents/${heldId}/memory/undo`, { saveId, note: itemId });
			assert(undone.status >= 400, `no Undo brings back an item deleted for good (save ${saveId}), got ${undone.status}: ${JSON.stringify(undone.body).slice(0, 300)}`);
		}
		assert(!(await noteNow(itemId)), "the item is not back in memory");
		// The neighbour: an item only moved to the archive, under the same still clock, is brought back by its Undo.
		const kept = await local("POST", notesUrl(heldId), { kind: "item", text: "- Return the pallet forms." });
		const keptId = String(kept.body?.entry?.id);
		still = RealDate.now();
		globalThis.Date = StillDate as DateConstructor;
		try {
			assert((await local("DELETE", `${notesUrl(heldId)}/${keptId}`)).status === 200, "the item goes to the archive");
		} finally {
			globalThis.Date = RealDate;
		}
		const keptToArchive = (await rowsNaming(keptId)).find((each) => each.change !== "added");
		const keptUndone = await local("POST", `/api/persistent-agents/${heldId}/memory/undo`, { saveId: keptToArchive?.saveId, note: keptId });
		assert(keptUndone.status === 200 && (await noteNow(keptId)), `an item only archived comes back with its Undo, got ${keptUndone.status}: ${JSON.stringify(keptUndone.body).slice(0, 300)}`);
	});

	await row("an open item ticked with its words changed is one change that writes both, at once also while the room answers; words too long change neither", async () => {
		const added = await local("POST", notesUrl(heldId), { kind: "item", text: "- Book the crane for Tuesday." });
		assert(added.status === 200, `an item is added while the room is free, got ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
		const itemId = String(added.body?.entry?.id);
		const tooLong = await local("PUT", `${notesUrl(heldId)}/${itemId}`, { text: `- Book the crane. ${"Ring the yard first. ".repeat(Math.ceil(MEMORY_NOTE_MAX_CHARS / 20))}`, status: "done" });
		assert(tooLong.status === 400, `words too long are refused, the tick with them, got ${tooLong.status}`);
		assert((await noteNow(itemId))?.status === "open", `a refused change ticks nothing, got ${JSON.stringify(await noteNow(itemId))}`);
		const allowed = await local("PUT", `${notesUrl(heldId)}/${itemId}`, { text: "- Book the crane for Monday.", status: "done" });
		assert(allowed.status === 200 && allowed.body?.entry?.status === "done" && allowed.body?.entry?.text === "- Book the crane for Monday.", `words and tick together are written at once while the room is free, got ${allowed.status}: ${JSON.stringify(allowed.body?.entry)}`);
		const reopened = await local("PUT", `${notesUrl(heldId)}/${itemId}`, { status: "open" });
		assert(reopened.status === 200, `the item opens again, got ${reopened.status}`);
		const answer = answerRuns("tick_with_words");
		try {
			const words = "- Book the crane for Wednesday.";
			const sent = await local("PUT", `${notesUrl(heldId)}/${itemId}`, { text: words, status: "done" });
			assert(sent.status === 200 && sent.body?.entry?.text === words && sent.body?.entry?.status === "done", `words and tick together are written at once while the room answers, got ${sent.status}: ${JSON.stringify(sent.body).slice(0, 300)}`);
			const after = await noteNow(itemId);
			assert(after?.text === words && after?.status === "done", `the item has the new words and is done, got ${JSON.stringify(after)}`);
		} finally {
			answer.end();
		}
	});

	// A paired device's change while the room answers is saved at once, as the computer's own page's is.
	await row("on the desktop a paired phone's change while the room answers is saved at once", async () => {
		const answer = answerRuns("phone_at_once");
		try {
			const sent = await local("PUT", `/api/persistent-agents/${heldId}/memory/entries/${heldCards[1].id}`, { pinned: true }, { "x-smoke-phone": "1" });
			assert(sent.status === 200 && sent.body?.entry?.pinned === true, `the paired phone's pin is saved at once, got ${sent.status}: ${JSON.stringify(sent.body).slice(0, 300)}`);
			assert((await noteNow(heldCards[1].id))?.pinned === true, "the pin reads at once");
			const unpinned = await local("PUT", `/api/persistent-agents/${heldId}/memory/entries/${heldCards[1].id}`, { pinned: false }, { "x-smoke-phone": "1" });
			assert(unpinned.status === 200 && (await noteNow(heldCards[1].id))?.pinned !== true, `the paired phone's unpin is saved at once, got ${unpinned.status}`);
		} finally {
			answer.end();
		}
	});

	// A paired phone's delete for good sent while another save holds the room's save lock: the phone is unpaired, or set
	// to viewing only, or the room hidden from devices, by the time the lock is free, so nothing is deleted; a phone still
	// paired to change, in a room still shown, has it land.
	const tickedPhoneWhileWaiting = async (then: "unpaired" | "view-only" | "hidden" | "stays") => {
		const made = await local("POST", "/api/persistent-agents", { displayName: `Memory Entries Phone Wait ${then}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		assert(made.status === 201, `${then}: the room is created, got ${made.status}`);
		const roomId = String(made.body?.agent?.id ?? "");
		const added = await local("POST", notesUrl(roomId), { kind: "item", text: `- Send the hoist invoice, PHONEWAIT-${then}.` });
		assert(added.status === 200, `${then}: the item is added, got ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
		const itemId = String(added.body?.entry?.id);
		const ticked = await local("PUT", `${notesUrl(roomId)}/${itemId}`, { status: "done" });
		assert(ticked.status === 200, `${then}: the item is ticked, got ${ticked.status}: ${JSON.stringify(ticked.body).slice(0, 300)}`);
		const phone = pairPhone();
		let letGo = () => {};
		const held = withRoomSaveLock(roomId, () => new Promise<void>((resolve) => { letGo = resolve; }));
		try {
			const sent = local("POST", `/api/persistent-agents/${roomId}/memory/archive/delete`, { ids: [itemId] }, { "x-smoke-phone": phone });
			assert(await within(sent, 500) === "still waiting", `${then}: the delete was answered while the room's save lock was held`);
			if (then === "unpaired") remoteDevices.revoke(phone);
			if (then === "view-only") remoteDevices.setCapability(phone, "read-only");
			if (then === "hidden") remoteRoomExposure.setExposed(roomId, false);
			letGo();
			await held;
			const answer = await sent;
			// The person at the computer deletes it after: one is deleted only if the refused delete left it there.
			const after = await local("POST", `/api/persistent-agents/${roomId}/memory/archive/delete`, { ids: [itemId] });
			return { answer, stays: after.status === 200 && after.body?.deleted === 1 };
		} finally {
			letGo();
			remoteRoomExposure.setExposed(roomId, true);
		}
	};
	await row("on the desktop a paired phone's delete for good that waits for the room's save lock deletes nothing once the phone is unpaired or set to viewing only, or the room hidden from devices; a phone still paired to change, in a room still shown, has it land", async () => {
		const unpaired = await tickedPhoneWhileWaiting("unpaired");
		assert(unpaired.answer.status === 401 && unpaired.answer.body?.code === "remote_device_auth_required", `the delete of a phone unpaired meanwhile is refused, got ${unpaired.answer.status}: ${JSON.stringify(unpaired.answer.body).slice(0, 300)}`);
		assert(unpaired.stays, "the ticked item stays after the unpaired phone's delete");
		const viewOnly = await tickedPhoneWhileWaiting("view-only");
		assert(viewOnly.answer.status === 403 && viewOnly.answer.body?.code === "remote_read_only", `the delete of a phone set to viewing only meanwhile is refused, got ${viewOnly.answer.status}: ${JSON.stringify(viewOnly.answer.body).slice(0, 300)}`);
		assert(viewOnly.stays, "the ticked item stays after the view-only phone's delete");
		const hidden = await tickedPhoneWhileWaiting("hidden");
		assert(hidden.answer.status === 404 && hidden.answer.body?.code === undefined && /^persistent agent not found: /.test(String(hidden.answer.body?.error)), `the delete for a room hidden from devices meanwhile is answered as a room that doesn't exist, got ${hidden.answer.status}: ${JSON.stringify(hidden.answer.body).slice(0, 300)}`);
		assert(hidden.stays, "the ticked item stays after the delete for a hidden room");
		const kept = await tickedPhoneWhileWaiting("stays");
		assert(kept.answer.status === 200 && kept.answer.body?.deleted === 1 && !kept.stays, `a phone still paired to change has the delete land, got ${kept.answer.status}: ${JSON.stringify(kept.answer.body).slice(0, 300)}`);
	});
	// A paired phone's delete of a message she typed, in a room that is one continuous chat, sent while another save holds
	// the room's save lock: the phone is unpaired, or set to viewing only, by the time the lock is free, so the message
	// stays on screen and in the session file; a phone still paired to change has it go.
	const { setOneChat } = await import("../src/one-chat-switch.js");
	const { createPersistentAgentPiSessionJsonlThreadRuntime, openPersistentAgentPiSessionManager } = await import("../src/persistent-agents.js");
	const messageDeletedWhileWaiting = async (then: "unpaired" | "view-only" | "stays") => {
		const made = await local("POST", "/api/persistent-agents", { displayName: `Memory Entries Delete Wait ${then}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		assert(made.status === 201, `${then}: the room is created, got ${made.status}`);
		const roomId = String(made.body?.agent?.id ?? "");
		setOneChat(roomId, true);
		const conversation = `smokeconv_delete_wait_${then.replace("-", "_")}`;
		const words = `Please send the hoist invoice, DELWAIT-${then}.`;
		const items = [{ kind: "user", id: "u_wait", text: words }, { kind: "assistant", id: "u_wait-a1", text: "Sent." }];
		const chat = writePersistentAgentThread(roomId, conversation, { state: "active", origin: "home", model: { provider: "openai-compatible", model: "room-model" }, items } as any, { createRuntime: ({ model }: { model: any }) => createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: roomId, threadId: conversation, model, cwd: webServerDir }) } as any);
		const runtime = chat.thread.runtime as any;
		const session = openPersistentAgentPiSessionManager(roomId, runtime, webServerDir);
		session.appendMessage({ role: "user", content: words, timestamp: Date.now() } as any);
		session.appendMessage({ role: "assistant", content: [{ type: "text", text: "Sent." }], api: "openai-completions", provider: "openai-compatible", model: "room-model", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() } as any);
		const phone = pairPhone();
		let letGo = () => {};
		const held = withRoomSaveLock(roomId, () => new Promise<void>((resolve) => { letGo = resolve; }));
		try {
			const sent = local("POST", `/api/persistent-agents/${roomId}/threads/${conversation}/forget-messages`, { item: "u_wait", room: roomId }, { "x-smoke-phone": phone });
			assert(await within(sent, 500) === "still waiting", `${then}: the delete was answered while the room's save lock was held`);
			if (then === "unpaired") remoteDevices.revoke(phone);
			if (then === "view-only") remoteDevices.setCapability(phone, "read-only");
			letGo();
			await held;
			const answer = await sent;
			const shown = ((await local("GET", `/api/persistent-agents/${roomId}/threads/${conversation}`)).body?.thread?.items ?? []).map((item: any) => String(item.id));
			const inFile = JSON.stringify(openPersistentAgentPiSessionManager(roomId, runtime, webServerDir).getEntries()).includes(`DELWAIT-${then}`);
			return { answer, stays: shown.includes("u_wait") && inFile, gone: !shown.includes("u_wait") && !inFile };
		} finally {
			letGo();
		}
	};
	await row("on the desktop a paired phone's delete of a message that waits for the room's save lock deletes nothing once the phone is unpaired or set to viewing only; a phone still paired to change has the message go", async () => {
		const unpaired = await messageDeletedWhileWaiting("unpaired");
		assert(unpaired.answer.status === 401 && unpaired.answer.body?.code === "remote_device_auth_required", `the delete of a phone unpaired meanwhile is refused, got ${unpaired.answer.status}: ${JSON.stringify(unpaired.answer.body).slice(0, 300)}`);
		assert(unpaired.stays, "the message stays on screen and in the session file after the unpaired phone's delete");
		const viewOnly = await messageDeletedWhileWaiting("view-only");
		assert(viewOnly.answer.status === 403 && viewOnly.answer.body?.code === "remote_read_only", `the delete of a phone set to viewing only meanwhile is refused, got ${viewOnly.answer.status}: ${JSON.stringify(viewOnly.answer.body).slice(0, 300)}`);
		assert(viewOnly.stays, "the message stays on screen and in the session file after the view-only phone's delete");
		const kept = await messageDeletedWhileWaiting("stays");
		assert(kept.answer.status === 200 && kept.gone, `a phone still paired to change has the message go, got ${kept.answer.status}: ${JSON.stringify(kept.answer.body).slice(0, 300)}`);
	});
	// A shared server: refused at once, and nothing is written, even after the turn ends. Its stand-in for the room's
	// people answers owner, as an edition that shares no rooms does, but for a room a row names: an editor, or nobody.
	// Its asker may use every room but one a row has switched them off for, where they keep their role.
	const sharedRoles = new Map<string, "editor" | "nobody">();
	const switchedOffIn = new Set<string>();
	registerServerHooks({
		roomSharing: (_req, roomId) => {
			const role = sharedRoles.get(roomId);
			if (role === "nobody") return undefined;
			return { yourRole: role ?? "owner", ownerName: null, isNew: false, withOthers: role !== undefined };
		},
		roomPerson: () => ({ person: "p-asker", space: "s-smoke", name: "" }),
		personMayUseRoom: (roomId, who) => who.person === "p-asker" && who.space === "s-smoke" && sharedRoles.get(roomId) !== "nobody" && !switchedOffIn.has(roomId),
	});
	const sharedTurn = beginPersistentAgentTurn(heldId, heldConversation, { turnId: "turn_shared_refused", connectionId: "ws_shared_refused" });
	const sharedAnswer = await within(pinWaiting(heldCards[1]), 3_000);
	finishPersistentAgentTurn(heldId, heldConversation, { turnId: sharedTurn.turnId, terminalReason: "completed" });
	assert(sharedAnswer !== "still waiting" && sharedAnswer.status === 400 && sharedAnswer.body?.code === "memory_room_busy", `on a shared server a change sent to wait while the room answers is refused at once, got ${sharedAnswer === "still waiting" ? "a held request" : `${sharedAnswer.status}: ${JSON.stringify(sharedAnswer.body).slice(0, 300)}`}`);
	await new Promise((resolve) => setTimeout(resolve, 500));
	const sharedAfter = ((await local("GET", `/api/persistent-agents/${heldId}/memory/entries`)).body.topics ?? []).flatMap((topic: any) => topic.entries).find((entry: any) => entry.id === heldCards[1].id);
	assert(sharedAfter && sharedAfter.pinned !== true, `the refused change writes nothing, also once the turn ends, got ${JSON.stringify(sharedAfter)}`);
	// The desktop's told-once row above is its allowed neighbour.
	await row("on a shared server a note added or reworded by hand is not passed to the room's open conversation", async () => {
		const { openConversation } = await import("../src/room-change-line.js");
		const { memoryToTell } = await import("../src/persistent-agent-conversation-model.js");
		writePersistentAgentRuntimeState(heldId, { state: "active", activeThreadId: heldConversation });
		assert(openConversation(heldId)?.threadId === heldConversation, "the room has an open conversation to tell");
		const added = await local("POST", `/api/persistent-agents/${heldId}/memory/entries`, { topic: "Commercial terms", kind: "fact", text: "- Rates are fixed for the year." });
		assert(added.status === 200, `a note added by hand saves, got ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
		const reworded = await local("PUT", `/api/persistent-agents/${heldId}/memory/entries/${added.body.entry.id}`, { text: "- Rates are fixed until March." });
		assert(reworded.status === 200, `its rewording saves, got ${reworded.status}: ${JSON.stringify(reworded.body).slice(0, 300)}`);
		const owed = memoryToTell(heldId, heldConversation).filter((each) => each.byHand?.includes(added.body.entry.id));
		assert(owed.length === 0, `nothing of the note waits to be told to the conversation, got ${JSON.stringify(owed)}`);
	});
	// The desktop's History Undo rows above are its allowed neighbours.
	await row("on a shared server History's Undo with a started conversation still says it keeps its memory, and nothing is told", async () => {
		const { memoryToTell } = await import("../src/persistent-agent-conversation-model.js");
		const made = await local("POST", "/api/persistent-agents", { displayName: "Memory Entries Shared Undo", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		assert(made.status === 201, `the room is created, got ${made.status}`);
		const undoRoom = String(made.body?.agent?.id ?? "");
		const conversation = "smokeconv_shared_undo";
		const chat = writePersistentAgentThread(undoRoom, conversation, { state: "active", origin: "home", model: { provider: "openai-compatible", model: "room-model" }, items: [{ kind: "user", id: "u_undo", text: "Hello." }] } as any, { createRuntime: ({ model }: { model: any }) => createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: undoRoom, threadId: conversation, model, cwd: webServerDir }) } as any);
		openPersistentAgentPiSessionManager(undoRoom, chat.thread.runtime as any, webServerDir).appendMessage({ role: "user", content: "Hello.", timestamp: Date.now() } as any);
		writePersistentAgentRuntimeState(undoRoom, { state: "active", activeThreadId: conversation });
		const added = await local("POST", `/api/persistent-agents/${undoRoom}/memory/entries`, { topic: "Commercial terms", kind: "fact", text: "- Rates are fixed for the year." });
		assert(added.status === 200, `a note is added, got ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
		// By its note, not by its place: the room's own first save can carry the same moment.
		const adding = ((await local("GET", `/api/persistent-agents/${undoRoom}/memory/history`)).body?.history ?? []).find((save: any) => save.changes?.some((change: any) => change.note === added.body.entry.id));
		const undone = await local("POST", `/api/persistent-agents/${undoRoom}/memory/undo`, { saveId: adding?.id, note: added.body.entry.id });
		assert(undone.status === 200 && undone.body?.openConversationKeepsMemory === true, `the Undo still says the open conversation keeps its memory, got ${undone.status}: ${JSON.stringify(undone.body).slice(0, 300)}`);
		const owed = memoryToTell(undoRoom, conversation).filter((each) => each.changedByHand);
		assert(owed.length === 0, `nothing waits to be told to the conversation, got ${JSON.stringify(owed)}`);
	});
	// A conversation's delete, and the discard of an empty one a Remember prepared, sent by an editor while another save
	// holds the room's save lock: the editor's role is gone by the time the lock is free, so nothing is deleted; an
	// editor who keeps the role has it land.
	const conversationGoneWhileWaiting = async (row: string, leaves: boolean, route: "delete" | "discard") => {
		const made = await local("POST", "/api/persistent-agents", { displayName: `Memory Entries Lock Wait ${row}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		assert(made.status === 201, `${row}: the room is created, got ${made.status}`);
		const roomId = String(made.body?.agent?.id ?? "");
		const threadId = `postcp_${row}_${Date.now().toString(36)}`;
		writePersistentAgentThread(roomId, threadId, { state: "active", origin: route === "discard" ? "checkpoint" : "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] });
		writePersistentAgentRuntimeState(roomId, { state: "active", activeThreadId: threadId });
		sharedRoles.set(roomId, "editor");
		let letGo = () => {};
		const held = withRoomSaveLock(roomId, () => new Promise<void>((resolve) => { letGo = resolve; }));
		try {
			const sent = route === "delete"
				? local("DELETE", `/api/persistent-agents/${roomId}/threads/${threadId}`)
				: local("POST", `/api/persistent-agents/${roomId}/runtime/discard-empty-prepared-boundary`, { threadId });
			assert(await within(sent, 500) === "still waiting", `${row}: the ${route} was answered while the room's save lock was held`);
			if (leaves) sharedRoles.set(roomId, "nobody");
			letGo();
			await held;
			return { answer: await sent, stays: getPersistentAgentThread(roomId, threadId) !== null };
		} finally {
			letGo();
		}
	};
	for (const route of ["delete", "discard"] as const) {
		await row(`on a shared server an editor's ${route} of an empty conversation that waits for the room's save lock deletes nothing once the editor is no longer in the room; one who stays has it land`, async () => {
			const gone = await conversationGoneWhileWaiting(`left_${route}`, true, route);
			assert(gone.answer.status === 403, `the ${route} of someone no longer in the room is refused, got ${gone.answer.status}: ${JSON.stringify(gone.answer.body).slice(0, 300)}`);
			assert(gone.stays, `the conversation stays after the refused ${route}`);
			const kept = await conversationGoneWhileWaiting(`stayed_${route}`, false, route);
			assert(kept.answer.status === 200 && !kept.stays, `an editor who stays has the ${route} land, got ${kept.answer.status}: ${JSON.stringify(kept.answer.body).slice(0, 300)}`);
		});
	}
	// A memory change sent by an editor while another save holds the room's save lock, here a ticked item deleted for
	// good: the editor's role is gone by the time the lock is free, so nothing is deleted; an editor who keeps the role
	// has it land.
	const tickedGoneWhileWaiting = async (row: string, goes: "stays" | "leaves" | "switched off") => {
		const made = await local("POST", "/api/persistent-agents", { displayName: `Memory Entries Lock Wait ${row}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		assert(made.status === 201, `${row}: the room is created, got ${made.status}`);
		const roomId = String(made.body?.agent?.id ?? "");
		const added = await local("POST", notesUrl(roomId), { kind: "item", text: `- Send the scaffold invoice, LOCKWAIT-${row}.` });
		assert(added.status === 200, `${row}: the item is added, got ${added.status}: ${JSON.stringify(added.body).slice(0, 300)}`);
		const itemId = String(added.body?.entry?.id);
		assert((await local("PUT", `${notesUrl(roomId)}/${itemId}`, { status: "done" })).status === 200, `${row}: the item is ticked`);
		sharedRoles.set(roomId, "editor");
		let letGo = () => {};
		const held = withRoomSaveLock(roomId, () => new Promise<void>((resolve) => { letGo = resolve; }));
		try {
			const sent = local("POST", `/api/persistent-agents/${roomId}/memory/archive/delete`, { ids: [itemId] });
			assert(await within(sent, 500) === "still waiting", `${row}: the delete was answered while the room's save lock was held`);
			if (goes === "leaves") sharedRoles.set(roomId, "nobody");
			if (goes === "switched off") switchedOffIn.add(roomId);
			letGo();
			await held;
			const answer = await sent;
			// The room's owner deletes it after: one is deleted only if the refused delete left it there.
			sharedRoles.delete(roomId);
			switchedOffIn.delete(roomId);
			const after = await local("POST", `/api/persistent-agents/${roomId}/memory/archive/delete`, { ids: [itemId] });
			return { answer, stays: after.status === 200 && after.body?.deleted === 1 };
		} finally {
			letGo();
		}
	};
	await row("on a shared server an editor's delete for good that waits for the room's save lock deletes nothing once the editor is no longer in the room; one who stays has it land", async () => {
		const gone = await tickedGoneWhileWaiting("left", "leaves");
		assert(gone.answer.status === 403 && gone.answer.body?.code === "room_owner_editors_only", `the delete of someone no longer in the room is refused, got ${gone.answer.status}: ${JSON.stringify(gone.answer.body).slice(0, 300)}`);
		assert(gone.stays, "the ticked item stays after the refused delete");
		const kept = await tickedGoneWhileWaiting("stayed", "stays");
		assert(kept.answer.status === 200 && kept.answer.body?.deleted === 1 && !kept.stays, `an editor who stays has the delete land, got ${kept.answer.status}: ${JSON.stringify(kept.answer.body).slice(0, 300)}`);
	});
	await row("on a shared server an editor's delete for good that waits for the room's save lock deletes nothing once the editor is switched off, role kept; one still switched on has it land", async () => {
		const off = await tickedGoneWhileWaiting("switched_off", "switched off");
		assert(off.answer.status === 403 && off.answer.body?.code === "room_access_gone", `the delete of someone switched off is refused, got ${off.answer.status}: ${JSON.stringify(off.answer.body).slice(0, 300)}`);
		assert(off.stays, "the ticked item stays after the refused delete");
		const on = await tickedGoneWhileWaiting("switched_on", "stays");
		assert(on.answer.status === 200 && on.answer.body?.deleted === 1 && !on.stays, `an editor still switched on has the delete land, got ${on.answer.status}: ${JSON.stringify(on.answer.body).slice(0, 300)}`);
	});

	// Twin rooms on a shared server, the same rows in each: an older value kept as history, and a note archived by hand.
	// One room deletes through the route Room settings' archive used, the other through the Memory tab's Archived notes.
	const { appendArchive, readArchive: readArchiveRows } = await import("../src/memory-entries-store.js");
	const OLDER_WORDS = "The side desk code was 5512.";
	// Looked for with a word before it: four digits alone stand by chance in a file's fingerprint too.
	const OLDER_CODE = "code was 5512";
	const ARCHIVED_WORDS = "The side door closes at seven.";
	const twinRoom = async (name: string): Promise<string> => {
		const made = await local("POST", "/api/persistent-agents", { displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		assert(made.status === 201, `a twin room is created, got ${made.status}`);
		const roomId = String(made.body?.agent?.id ?? "");
		appendArchive(roomId, [
			{ entry: { id: "m-0950", kind: "fact", saved: "2026-10-02", pinned: false, learned: "2026-06-01", text: OLDER_WORDS }, why: "history", until: "2026-10-01", topic: "Doors", section: "Deep Memory", archived: "2026-10-02" },
			{ entry: { id: "m-0951", kind: "fact", saved: "2026-10-02", pinned: false, text: ARCHIVED_WORDS }, why: "user", topic: "Doors", section: "Deep Memory", archived: "2026-10-02" },
		]);
		return roomId;
	};
	/** The room's files holding the words, each named by its place: the digits and the random part of a stamped name left out. */
	const placesHolding = (roomId: string, words: string): string[] => {
		const root = path.join(agentsRoot, roomId);
		return (fs.readdirSync(root, { recursive: true, encoding: "utf-8" }) as string[])
			.filter((file) => fs.statSync(path.join(root, file)).isFile() && fs.readFileSync(path.join(root, file), "utf-8").includes(words))
			.map((file) => file.split(path.sep).join("/").replace(/_[a-z0-9]{4,}(?=\.[a-z]+$)/, "_*").replace(/\d+/g, "#"))
			.sort();
	};
	const storedRows = (roomId: string) => readArchiveRows(roomId).map((row) => `${row.id} ${row.why} ${row.text.trim()}`);
	await row("on a shared server an older value deleted from Archived notes leaves the same stored rows and the same files holding its words as Room settings' archive Delete did", async () => {
		const settings = await twinRoom("Twin Settings Delete");
		const tab = await twinRoom("Twin Tab Delete");
		assert((await local("DELETE", `/api/persistent-agents/${settings}/memory/archive/m-0950`)).status === 200, "Room settings' route deletes the older value");
		assert((await local("POST", `/api/persistent-agents/${tab}/memory/archive/delete`, { ids: ["m-0950"], inUse: [] })).status === 200, "Archived notes' route deletes the older value");
		assert(JSON.stringify(storedRows(settings)) === JSON.stringify(storedRows(tab)) && storedRows(tab).length === 1 && !storedRows(tab).some((line) => line.includes(OLDER_CODE)), `the same rows stay: ${JSON.stringify(storedRows(settings))} and ${JSON.stringify(storedRows(tab))}`);
		const [kept, keptTab] = [placesHolding(settings, OLDER_CODE), placesHolding(tab, OLDER_CODE)];
		assert(JSON.stringify(kept) === JSON.stringify(keptTab), `the same places hold the older value's words: ${JSON.stringify(kept)} and ${JSON.stringify(keptTab)}`);
		assert(!keptTab.some((place) => place.endsWith(".md") && place.includes("-before-")), `the notes file's copy the Memory tab's delete writes holds none of the older value's words: ${JSON.stringify(keptTab)}`);
		console.log(`    the places holding the older value's words after either delete: ${JSON.stringify(keptTab)}`);
	});
	await row("on a shared server Delete all of an older value and an archived note leaves the same stored rows and the same files holding their words as Room settings' archive Delete pressed on each", async () => {
		const settings = await twinRoom("Twin Settings Each");
		const tab = await twinRoom("Twin Tab All");
		for (const id of ["m-0950", "m-0951"]) assert((await local("DELETE", `/api/persistent-agents/${settings}/memory/archive/${id}`)).status === 200, `Room settings' route deletes ${id}`);
		assert((await local("POST", `/api/persistent-agents/${tab}/memory/archive/delete`, { ids: ["m-0950", "m-0951"], inUse: [] })).status === 200, "Archived notes' Delete all deletes both");
		assert(storedRows(settings).length === 0 && storedRows(tab).length === 0, `no row stays: ${JSON.stringify(storedRows(settings))} and ${JSON.stringify(storedRows(tab))}`);
		for (const words of [OLDER_CODE, "closes at seven"]) {
			const [kept, keptTab] = [placesHolding(settings, words), placesHolding(tab, words)];
			assert(JSON.stringify(kept) === JSON.stringify(keptTab), `the same places hold "${words}": ${JSON.stringify(kept)} and ${JSON.stringify(keptTab)}`);
			assert(!keptTab.some((place) => place.endsWith(".md") && place.includes("-before-")), `the notes file's copy holds none of "${words}": ${JSON.stringify(keptTab)}`);
		}
	});

	assert(rowsFailed.length === 0, `${rowsFailed.length} rows failed:\n${rowsFailed.map((line) => `- ${line}`).join("\n")}`);
	console.log("memory-entries-api-smoke: OK");
} catch (error) {
	console.error(error instanceof Error ? error.stack || error.message : error);
	console.error(`temp home preserved for inspection: ${tempHome}`);
	console.error(serverOutput.slice(-40).join(""));
	process.exitCode = 1;
} finally {
	try { busySocket?.close(); } catch {}
	await stopSmokeServer(server);
	gateway.closeAllConnections?.();
	gateway.close();
	if (process.exitCode !== 1) fs.rmSync(tempHome, { recursive: true, force: true });
}
