// Hard line, a scheduled occurrence runs once: money spent and what runs without asking. A one-time task that ran is
// never started again on its own, even after the person forgot the conversation it answered and its run's record was
// then lost or damaged; and what that Forget leaves of the run holds the room, the task and the due time, none of the
// words the person wrote or got (row 1, both clauses; rows 2 to 4, both again where the Forget cannot save or read;
// rows 5 and 6, the room's own delete).
//
// Row 1 drives the product's own path in this process: a room with an open conversation, a one-time task, the due scan,
// the scheduled run through the real execution with a stand-in turn (it answers in that conversation), Forget of that
// conversation, its run's record emptied and then removed, and the due scan again. Its control: a one-time task that
// never ran, due in the same scan, still runs.
// Row 2: a Forget that cannot save the occurrence beside the record cuts the run's prompt down to its head in place
// (no new room on the disk), so no word stays and the task still does not run again. Row 3: a record that reads as no
// current record at the Forget, and a prompt whose mode was changed, cut down to its head the same way. Row 4: both at
// once, the record lost right after the Forget. Rows 5 and 6: deleting a room for good takes its forgotten runs' folders
// whose records were lost or name no room (what the Forget kept names the room), leaves another room's, and keeps what
// names the room until the rest of a folder has gone. Rows 4 and 6 need a mode that refuses a change (not as root, not
// on Windows): SKIPPED there.
// Offline: no server, no provider, no network, no port.
// Run: npx tsx apps/web-server/scripts/scheduled-run-once-hard-line-smoke.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-run-once-line-")));
const home = path.join(tempRoot, "home");
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const roomsRoot = path.join(appDir, "personalized-agents");
fs.mkdirSync(roomsRoot, { recursive: true, mode: 0o700 });
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(appDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" }));
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }));
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: "https://synthetic.invalid/v1", api: "openai-completions", models: [{ id: "gpt-5.5", name: "GPT 5.5" }] } } }));
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-key" } }));
// This process's own modules read the throwaway home, so they load only after it is set.
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: roomsRoot, EXXETA_HOME: repoRoot });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const agents = await import("../src/persistent-agents.js");
const { readBackgroundRun } = await import("../src/background-runs.js");
const { scanPersistentRoomScheduleDueRuns } = await import("../src/persistent-room-schedule-due-scan.js");
const { processScheduledPromptBackgroundRunExecutionOnce } = await import("../src/scheduled-prompt-background-execution.js");
const { scheduledPromptBackgroundAssistantItemId, scheduledPromptBackgroundUserItemId } = await import("../src/persistent-room-background-execution.js");
const { addPersistentRoomScheduleJob, persistentRoomScheduleStorePath } = await import("../../../pi-package/extensions/schedule-prompt/index.js");

const MODEL = { provider: "openai-compatible", model: "gpt-5.5", label: "GPT 5.5" };
const PROMPT = "TASKWORD_ORPHELINE ask about the quarterly numbers";
const PROMPT_CUT = "TASKWORD_CUTDOWN ask about the yearly numbers";
const PROMPT_ODD = "TASKWORD_ODDRECORD ask about the monthly numbers";
const PROMPT_STUCK = "TASKWORD_STUCKFILE ask about the weekly numbers";
const PROMPT_GONE = "TASKWORD_ROOMGONE ask about the daily numbers";
const PROMPT_STAYS = "TASKWORD_ROOMSTAYS ask about the hourly numbers";
const PROMPT_HALF = "TASKWORD_HALFGONE ask about the minute numbers";
const PROMPT_HELD = "TASKWORD_HELDRECORD ask about the second numbers";
const ANSWER = "ANSWERWORD_VELLICANT the numbers are up";
const setAt = new Date("2026-01-01T00:00:00.000Z");
const dueBy = new Date("2026-01-01T01:00:00.000Z");

/** Every file under the home that holds the text, relative, with forward slashes on every system. */
function filesHolding(text: string): string[] {
	const found: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(file);
			else if (fs.readFileSync(file, "utf-8").includes(text)) found.push(path.relative(home, file).split(path.sep).join("/"));
		}
	};
	walk(home);
	return found;
}

/** The scheduled turn, standing in for the model: the task's words and an answer, saved in the conversation it resumes. */
async function standInTurn(input: any) {
	const runId = String(input.executionId);
	assert(input.target.kind === "resume-thread", `the run answers in the room's open conversation, got ${input.target.kind}`);
	const threadId = String(input.target.threadId);
	const items = { userItemId: scheduledPromptBackgroundUserItemId(runId), assistantItemId: scheduledPromptBackgroundAssistantItemId(runId) };
	const current = agents.getPersistentAgentThread(input.roomId, threadId)!;
	const write = agents.writePersistentAgentThread(input.roomId, threadId, {
		state: current.state === "active" ? "active" : "standby",
		origin: current.origin,
		model: current.model,
		items: [...current.items, { kind: "user", id: items.userItemId, text: input.prompt }, { kind: "assistant", id: items.assistantItemId, text: ANSWER, streaming: false }],
	});
	return { roomId: input.roomId, threadId, targetKind: "resume-thread", model: input.target.model, assistantText: ANSWER, usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0.01 }, items, thread: write.thread };
}

// A file or folder whose mode refuses a change: not as root, and on Windows a read-only mode does not refuse it.
const readOnlyHolds = process.platform !== "win32" && process.getuid?.() !== 0;
const skippedWithoutModes = readOnlyHolds ? "" : " (SKIPPED: a read-only mode refuses nothing here)";

const failures: string[] = [];
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		console.log(`ok - ${name}`);
	} catch (error) {
		failures.push(name);
		console.error(`not ok - ${name}: ${(error as Error).message}`);
	} finally {
		for (const blocker of blockers.splice(0)) fs.rmSync(blocker, { recursive: true, force: true });
	}
}

/** A room whose one-time task ran in its open conversation, which the person then forgot; `beforeForget` runs just before. */
async function ranThenForgotten(name: string, prompt: string, beforeForget: (runDir: string) => void = () => {}) {
	const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	const conversationId = "c_run_once_0001";
	agents.writePersistentAgentThread(roomId, conversationId, { state: "active", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: "Hello." }, { kind: "assistant", id: "a1", text: "Hello back.", streaming: false }] }, {
		createRuntime: ({ model }: any) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: roomId, threadId: conversationId, model, cwd: home }),
	});
	const ran = addPersistentRoomScheduleJob(roomId, { name: "ran once", type: "once", schedule: "+30m", prompt, now: setAt });
	const first = scanPersistentRoomScheduleDueRuns({ roomId, now: dueBy });
	assert(first.summary.created === 1, `the due task gets its run, got ${JSON.stringify(first.summary)}`);
	const runId = String(first.items[0]?.runId);
	const tick = await processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:run-once", now: dueBy, limit: 1, leaseMs: 60_000, heartbeatMs: 1_000, executePrompt: standInTurn as any });
	assert(tick.processed.some((item) => item.runId === runId && item.finalStatus === "succeeded"), `the run ran, got ${JSON.stringify(tick.processed)}`);
	assert(readBackgroundRun(runId).target?.threadId === conversationId, "the run answered in the open conversation");
	assert(filesHolding(ANSWER).length > 0, "the answer was saved before the Forget");
	const runDir = path.join(appDir, "background-runs", "runs", runId);
	beforeForget(runDir);
	agents.writePersistentAgentMementoBoundary(roomId, conversationId, new Date("2026-01-01T02:00:00.000Z"), { runtimeCwd: home });
	return { roomId, ran, runId, runDir };
}

/** No word of the task or the answer is left but in the task's own setting, and beside its record the run keeps only the room, the task and the due time. */
function assertOnlyTheOccurrenceStays(roomId: string, taskWord: string, ran: { id: string; nextRunAt: string | null }, runDir: string): void {
	assert(filesHolding(ANSWER).length === 0, `no file holds the answer after the Forget, got ${JSON.stringify(filesHolding(ANSWER))}`);
	const taskWords = filesHolding(taskWord);
	assert(taskWords.length === 1 && path.join(home, taskWords[0]) === persistentRoomScheduleStorePath(roomId), `only the task's own setting holds its words, got ${JSON.stringify(taskWords)}`);
	for (const name of fs.readdirSync(runDir).filter((name) => name !== "run.json")) {
		const kept = fs.readFileSync(path.join(runDir, name), "utf-8");
		assert(JSON.stringify(JSON.parse(kept)) === JSON.stringify({ roomId, scheduleId: ran.id, dueAt: ran.nextRunAt }), `${name} holds the room, the task and the due time and nothing else, got ${kept}`);
	}
}

/** A folder where the occurrence file goes, so it cannot be saved there; the row takes it away when it ends, whatever happened. */
const blockers: string[] = [];
function blockOccurrence(runDir: string): void {
	const blocker = path.join(runDir, "occurrence.json");
	fs.mkdirSync(path.join(blocker, "in-the-way"), { recursive: true });
	blockers.push(blocker);
}

/** What stays of the run's prompt is its head alone, which names the room, the task and the due time. */
function assertPromptCutToItsHead(roomId: string, ran: { id: string; nextRunAt: string | null }, runDir: string): void {
	const head = fs.readFileSync(path.join(runDir, "input.md"), "utf-8");
	assert(head.startsWith("---\n") && head.endsWith("\n---\n"), `what stays of the prompt is its head alone, got ${JSON.stringify(head)}`);
	for (const [field, value] of [["roomId", roomId], ["scheduleId", ran.id], ["dueAt", ran.nextRunAt]]) assert(head.includes(`${field}: ${JSON.stringify(value)}`), `the head still names ${field}, got ${JSON.stringify(head)}`);
}

try {
	await row("1. a one-time task that ran never runs again after a Forget and a lost record, and the Forget keeps none of its words", async () => {
		const { roomId, ran, runId, runDir } = await ranThenForgotten("Run Once Room", PROMPT);
		assertOnlyTheOccurrenceStays(roomId, "TASKWORD_ORPHELINE", ran, runDir);

		// The control: a one-time task that never ran, due in the same scan.
		const never = addPersistentRoomScheduleJob(roomId, { name: "never ran", type: "once", schedule: "+20m", prompt: "A task that never ran.", now: setAt });
		let controlRunId = "";
		for (const damage of ["", null]) {
			if (damage === null) fs.rmSync(path.join(runDir, "run.json"));
			else fs.writeFileSync(path.join(runDir, "run.json"), damage);
			const again = scanPersistentRoomScheduleDueRuns({ roomId, now: dueBy });
			const ranItem = again.items.find((item) => item.scheduleId === ran.id);
			const neverItem = again.items.find((item) => item.scheduleId === never.id);
			assert(ranItem?.action !== "created" && ranItem?.duplicateRunId === runId, `the task that ran does not run again with its record ${damage === null ? "lost" : "damaged"}, got ${JSON.stringify(ranItem)}`);
			if (!controlRunId) {
				assert(neverItem?.action === "created", `the task that never ran runs, got ${JSON.stringify(neverItem)}`);
				controlRunId = String(neverItem.runId);
			} else assert(neverItem?.duplicateRunId === controlRunId, `the control's run is found again, got ${JSON.stringify(neverItem)}`);
		}
	});

	await row("2. a Forget that cannot save the occurrence beside the record cuts the prompt down to its head: no words stay, and the task does not run again", async () => {
		const { roomId, ran, runId, runDir } = await ranThenForgotten("Run Once Cut Room", PROMPT_CUT, blockOccurrence);
		assert(filesHolding(ANSWER).length === 0, `no file holds the answer after the Forget, got ${JSON.stringify(filesHolding(ANSWER))}`);
		const taskWords = filesHolding("TASKWORD_CUTDOWN");
		assert(taskWords.length === 1 && path.join(home, taskWords[0]) === persistentRoomScheduleStorePath(roomId), `only the task's own setting holds its words, got ${JSON.stringify(taskWords)}`);
		assertPromptCutToItsHead(roomId, ran, runDir);
		assert(!fs.existsSync(path.join(roomsRoot, roomId, "runtime", "forget-held-back")), "nothing is held back: no word stayed");
		fs.rmSync(path.join(runDir, "run.json"));
		const again = scanPersistentRoomScheduleDueRuns({ roomId, now: dueBy });
		assert(again.summary.created === 0 && again.items[0]?.duplicateRunId === runId, `the task that ran does not run again, got ${JSON.stringify(again.items)}`);
	});

	await row("3. a run whose record reads as no current record at the Forget keeps its prompt's head, without its words, even with the prompt's mode changed", async () => {
		const { roomId, ran, runId, runDir } = await ranThenForgotten("Run Once Odd Record Room", PROMPT_ODD, (runDir) => {
			const record = path.join(runDir, "run.json");
			fs.writeFileSync(record, JSON.stringify({ ...JSON.parse(fs.readFileSync(record, "utf-8")), version: 99 }));
			if (readOnlyHolds) fs.chmodSync(path.join(runDir, "input.md"), 0o000); // portability-ok: only where readOnlyHolds
		});
		assert(filesHolding(ANSWER).length === 0, `no file holds the answer after the Forget, got ${JSON.stringify(filesHolding(ANSWER))}`);
		const taskWords = filesHolding("TASKWORD_ODDRECORD");
		assert(taskWords.length === 1 && path.join(home, taskWords[0]) === persistentRoomScheduleStorePath(roomId), `only the task's own setting holds its words, got ${JSON.stringify(taskWords)}`);
		assertPromptCutToItsHead(roomId, ran, runDir);
		fs.rmSync(path.join(runDir, "run.json"));
		const again = scanPersistentRoomScheduleDueRuns({ roomId, now: dueBy });
		assert(again.summary.created === 0 && again.items[0]?.duplicateRunId === runId, `the task that ran does not run again, got ${JSON.stringify(again.items)}`);
	});
	await row(`4. a Forget that cannot save the occurrence cuts a prompt whose mode was changed all the same, and the task does not run again with its record lost at once${skippedWithoutModes}`, async () => {
		if (!readOnlyHolds) return;
		const { roomId, ran, runId, runDir } = await ranThenForgotten("Run Once Stuck Room", PROMPT_STUCK, (runDir) => {
			blockOccurrence(runDir);
			fs.chmodSync(path.join(runDir, "input.md"), 0o400); // portability-ok: the row runs only where readOnlyHolds
		});
		fs.rmSync(path.join(runDir, "run.json"));
		assert(filesHolding(ANSWER).length === 0, `no file holds the answer after the Forget, got ${JSON.stringify(filesHolding(ANSWER))}`);
		const taskWords = filesHolding("TASKWORD_STUCKFILE");
		assert(taskWords.length === 1 && path.join(home, taskWords[0]) === persistentRoomScheduleStorePath(roomId), `only the task's own setting holds its words, got ${JSON.stringify(taskWords)}`);
		assertPromptCutToItsHead(roomId, ran, runDir);
		const again = scanPersistentRoomScheduleDueRuns({ roomId, now: dueBy });
		assert(again.summary.created === 0 && again.items[0]?.duplicateRunId === runId, `the task that ran does not run again, got ${JSON.stringify(again.items)}`);
	});

	await row("5. deleting a room for good takes the run folders of its forgotten runs, their records lost, damaged or naming no room, and leaves another room's", async () => {
		const lost = await ranThenForgotten("Run Once Deleted Room", PROMPT_GONE);
		const naming = await ranThenForgotten("Run Once Deleted Null Room", PROMPT_GONE);
		const partial = await ranThenForgotten("Run Once Deleted Partial Room", PROMPT_GONE);
		const stays = await ranThenForgotten("Run Once Kept Room", PROMPT_STAYS);
		const sound = await ranThenForgotten("Run Once Sound Room", PROMPT_STAYS);
		for (const { runDir } of [lost, stays]) fs.rmSync(path.join(runDir, "run.json"));
		fs.writeFileSync(path.join(naming.runDir, "run.json"), "null");
		fs.writeFileSync(path.join(partial.runDir, "run.json"), JSON.stringify({ scope: { kind: "persistent-room" } }));
		for (const gone of [lost, naming, partial]) {
			agents.purgePersistentAgent(gone.roomId, { confirmation: `DELETE ${gone.roomId} FOREVER` });
			assert(!fs.existsSync(gone.runDir), `the deleted room's run folder goes, left ${JSON.stringify(fs.existsSync(gone.runDir) ? fs.readdirSync(gone.runDir) : [])}`);
		}
		assert(fs.existsSync(path.join(stays.runDir, "occurrence.json")), "another room's run folder stays");
		assert(readBackgroundRun(sound.runId).scope.kind === "persistent-room" && fs.existsSync(path.join(sound.runDir, "occurrence.json")), "another room's run with a whole record stays");
		const again = scanPersistentRoomScheduleDueRuns({ roomId: stays.roomId, now: dueBy });
		assert(again.summary.created === 0 && again.items[0]?.duplicateRunId === stays.runId, `the other room's task that ran does not run again, got ${JSON.stringify(again.items)}`);
	});

	await row(`6. a delete stopped half way through such a run folder keeps what names its room, and the next start takes the rest${skippedWithoutModes}`, async () => {
		if (!readOnlyHolds) return;
		const gone = await ranThenForgotten("Run Once Half Deleted Room", PROMPT_HALF);
		fs.rmSync(path.join(gone.runDir, "run.json"));
		const stuck = path.join(gone.runDir, "stuck");
		fs.mkdirSync(stuck);
		fs.writeFileSync(path.join(stuck, "left.txt"), "a file that cannot go yet");
		fs.chmodSync(stuck, 0o500); // portability-ok: the row runs only where readOnlyHolds
		try {
			const purged = agents.purgePersistentAgent(gone.roomId, { confirmation: `DELETE ${gone.roomId} FOREVER` });
			assert(purged.failed.some((failure: { target: string }) => failure.target.includes(gone.runId)), `the stuck run folder is named as not removed yet, got ${JSON.stringify(purged.failed)}`);
			assert(fs.existsSync(path.join(gone.runDir, "occurrence.json")), `what names the room stays while the rest cannot go, left ${JSON.stringify(fs.readdirSync(gone.runDir))}`);
		} finally {
			fs.chmodSync(stuck, 0o700); // portability-ok: the row runs only where readOnlyHolds
		}
		agents.sweepPersistentAgentPurgeTombstones();
		assert(!fs.existsSync(gone.runDir), `the next start takes the run folder, left ${JSON.stringify(fs.existsSync(gone.runDir) ? fs.readdirSync(gone.runDir) : [])}`);
	});

	await row("7. a delete that cannot remove a damaged record yet keeps what names its room, and the next start takes the record too", async () => {
		const gone = await ranThenForgotten("Run Once Held Record Room", PROMPT_HELD);
		const record = path.join(gone.runDir, "run.json");
		fs.writeFileSync(record, JSON.stringify({ scope: { kind: "persistent-room" } }));
		// The record held open by another program, as Windows refuses its removal then; the run folder with it.
		const rmSync = fs.rmSync;
		fs.rmSync = ((target: fs.PathLike, options?: fs.RmOptions) => {
			if (target === record || target === gone.runDir) throw Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
			return rmSync(target, options);
		}) as typeof fs.rmSync;
		try {
			const purged = agents.purgePersistentAgent(gone.roomId, { confirmation: `DELETE ${gone.roomId} FOREVER` });
			assert(purged.failed.some((failure: { target: string }) => failure.target.includes(gone.runId)), `the held run folder is named as not removed yet, got ${JSON.stringify(purged.failed)}`);
			assert(fs.existsSync(path.join(gone.runDir, "occurrence.json")), `what names the room stays while the record cannot go, left ${JSON.stringify(fs.readdirSync(gone.runDir))}`);
		} finally {
			fs.rmSync = rmSync;
		}
		agents.sweepPersistentAgentPurgeTombstones();
		assert(!fs.existsSync(gone.runDir), `the next start takes the run folder, left ${JSON.stringify(fs.existsSync(gone.runDir) ? fs.readdirSync(gone.runDir) : [])}`);
	});
} finally {
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

if (failures.length) {
	console.error(`scheduled-run-once hard line: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("scheduled-run-once hard line smoke passed");
