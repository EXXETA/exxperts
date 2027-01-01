// Deleting a conversation a scheduled run made for itself takes that run's prompt, whatever way the run ended. A task due
// in a room with no conversation under way runs in a conversation of its own; a run that fails, or that a stop of the app
// ends, keeps a record that names only that kind of target, not the conversation. Once the person deletes the
// conversation (its Forget), no file but the task's own setting holds the prompt, a copy a cut write left included; the
// run's record stays and its due time stays taken, so the due scan makes no second run for it. Another room's runs, one
// that failed the same way and one that answered, keep their prompt and their answer through each delete. A delete here
// takes every other conversation of its room too, so no run of the same room keeps its words through it.
// The same holds when the person deletes a later conversation of the room, which takes the run's with it; for a run that
// waited again after its lease ran out and was looked at while its room was held, whose record's target then names
// nothing at all, with its answer written late or not; and for a delete stopped after the conversation closed, which
// the next start finishes.
// A run that waited again and then ran in the conversation the delete opened, its record then naming that one, keeps
// that answer and its prompt through the next start's finish of the delete; another room's run whose record lost its
// room keeps its words through this room's delete of a conversation under the id that run's own has or would have,
// whether its record names a conversation or not, while such a run of this room, its files naming it, does not.
//
// In this process, through the product's own path: the due scan, the scheduler's tick with the real scheduled turn, a
// synthetic model on a local port (smoke-model-gateway.ts) that fails the room's request or holds it until the app
// stops, the stop installed as the server installs it, and the Forget the delete's route calls.
// Run: npx tsx apps/web-server/scripts/forget-own-conversation-run-smoke.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { modelGateway } from "./smoke-model-gateway.js";
import { waitEvery } from "./smoke-wait.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-forget-own-run-")));
const home = path.join(tempRoot, "home");
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const roomsRoot = path.join(appDir, "personalized-agents");
for (const dir of [roomsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// This process's own modules read the throwaway home, so they load only after it is set.
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: roomsRoot, EXXETA_HOME: repoRoot });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);

const agents = await import("../src/persistent-agents.js");
const { findBackgroundRunByScheduledOccurrence, readBackgroundRun, recoverExpiredBackgroundRunLeases } = await import("../src/background-runs.js");
const { scanPersistentRoomScheduleDueRuns } = await import("../src/persistent-room-schedule-due-scan.js");
const { processScheduledPromptBackgroundRunExecutionOnce } = await import("../src/scheduled-prompt-background-execution.js");
const { scheduledPromptBackgroundAssistantItemId, scheduledPromptBackgroundFailureItemId, scheduledPromptBackgroundThreadId, scheduledPromptBackgroundUserItemId } = await import("../src/persistent-room-background-execution.js");
const { installServerStop } = await import("../src/server-stop.js");
const { conversationForgotten, resetForgetSweepForTests } = await import("../src/forget-erase.js");
const { readScheduledPromptBackgroundRunAnswer } = await import("../src/scheduled-prompt-background-artifacts.js");
const { addPersistentRoomScheduleJob, persistentRoomScheduleStorePath } = await import("../../../pi-package/extensions/schedule-prompt/index.js");

const waitUntil = waitEvery(50);
const PROMPT_FAILED = "TASKWORD_FAILEDALONE ask about the quarterly numbers";
const PROMPT_STOPPED = "TASKWORD_STOPPEDALONE ask about the yearly numbers";
const PROMPT_OTHER_FAILED = "TASKWORD_OTHERFAILED ask about the monthly numbers";
const PROMPT_OTHER_ANSWERED = "TASKWORD_OTHERANSWERED ask about the weekly numbers";
const ANSWER_OTHER = "ANSWERWORD_OTHERKEPT the weekly numbers are up";
const PROMPT_LATER = "TASKWORD_LATERDELETE ask about the daily numbers";
const PROMPT_LATE_FAILED = "TASKWORD_LATEFAILED ask about the hourly numbers";
const PROMPT_LATE_ANSWERED = "TASKWORD_LATEANSWERED ask about the minute numbers";
const ANSWER_LATE = "ANSWERWORD_LATEKEPT the minute numbers are up";
const PROMPT_CUT = "TASKWORD_CUTDELETE ask about the second numbers";
const PROMPT_RAN_LATER = "TASKWORD_RANLATER ask about the weekday numbers";
const ANSWER_RAN_LATER = "ANSWERWORD_RANLATER the weekday numbers are up";
const PROMPT_NAMED = "TASKWORD_NAMEDELSEWHERE ask about the season numbers";
const ANSWER_NAMED = "ANSWERWORD_NAMEDKEPT the season numbers are up";
const PROMPT_OWN_UNNAMED = "TASKWORD_OWNUNNAMED ask about the term numbers";
const PROMPT_ELSEWHERE_UNNAMED = "TASKWORD_ELSEWHEREUNNAMED ask about the period numbers";
const MODEL = { provider: "openai-compatible", model: "room-model", label: "Room Model" };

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

const runFolder = (runId: string) => path.join(appDir, "background-runs", "runs", runId);
const runFile = (runId: string, name: string) => `.exxperts/app/background-runs/runs/${runId}/${name}`;
const tick = () => processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:forget-own-run", now: new Date(), limit: 1 });

/** A new room, empty, with a one-time task that came due half an hour ago and its run, not yet claimed. */
function roomWithDueTask(name: string, prompt: string) {
	const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	const job = addPersistentRoomScheduleJob(roomId, { name, type: "once", schedule: "+30m", prompt, now: new Date(Date.now() - 60 * 60_000) });
	const scan = scanPersistentRoomScheduleDueRuns({ roomId, now: new Date() });
	assert(scan.summary.created === 1, `${name}: the due task gets its run, got ${JSON.stringify(scan.summary)}`);
	return { roomId, job, runId: String(scan.items[0]?.runId) };
}

/** The run ended as `status` in a conversation of its own, which is now its room's open one and shows its prompt; its record names no conversation. */
function endedInItsOwnConversation(name: string, roomId: string, runId: string, prompt: string, status: string, reason?: string): string {
	const record = readBackgroundRun(runId);
	assert(record.status === status && (reason === undefined || record.reason === reason), `${name}: the run ended ${status}${reason ? ` (${reason})` : ""}, got ${record.status} (${record.reason})`);
	assert(record.target?.kind === "fresh-thread" && typeof record.target.threadId !== "string",`${name}: its record names a conversation of its own and no conversation id, got ${JSON.stringify(record.target)}`);
	const conversationId = scheduledPromptBackgroundThreadId(runId);
	assert(agents.getPersistentAgentRuntimeState(roomId).activeThreadId === conversationId, `${name}: the run's conversation is the room's open one, got ${JSON.stringify(agents.getPersistentAgentRuntimeState(roomId))}`);
	const items: any[] = agents.getPersistentAgentThread(roomId, conversationId)?.items ?? [];
	assert(items.some((item) => item.id === scheduledPromptBackgroundUserItemId(runId) && item.text === prompt) && items.some((item) => item.id === scheduledPromptBackgroundFailureItemId(runId)), `${name}: the conversation shows the prompt and the line under it, got ${JSON.stringify(items)}`);
	assert(fs.readFileSync(path.join(runFolder(runId), "input.md"), "utf-8").includes(prompt), `${name}: the run kept its prompt before the delete`);
	return conversationId;
}

/** What a write of the prompt that a crash cut leaves beside it (scheduled-prompt-background-artifacts.ts): the whole prompt under a copy's name. */
function plantLeftCopy(runId: string): void {
	fs.writeFileSync(path.join(runFolder(runId), ".artifact.4242.0123456789abcdef.tmp"), fs.readFileSync(path.join(runFolder(runId), "input.md")));
}

/** A run's record damaged so that it names no room; the rest of it as the app wrote it. */
function recordLosesItsRoom(runId: string): void {
	const file = path.join(runFolder(runId), "run.json");
	const record = JSON.parse(fs.readFileSync(file, "utf-8"));
	fs.writeFileSync(file, JSON.stringify({ ...record, scope: { kind: record.scope.kind } }));
}

/** A conversation the person saved under the id they gave it, as the conversation's save route takes one: now the room's open one. */
function savedConversation(roomId: string, conversationId: string): void {
	agents.writePersistentAgentThread(roomId, conversationId, { state: "active", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: "Hello." }, { kind: "assistant", id: "a1", text: "Hello back.", streaming: false }] }, {
		createRuntime: ({ model }: any) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: roomId, threadId: conversationId, model, cwd: home }),
	});
}

/** After the delete: only the task's own setting holds the prompt; the record stays as it was; the due time stays taken by this run. */
function promptGoneOccurrenceKept(name: string, room: ReturnType<typeof roomWithDueTask>, word: string, targetKind = "fresh-thread"): void {
	const left = filesHolding(word);
	const folder = fs.readdirSync(runFolder(room.runId)).sort();
	assert(left.length === 1 && path.join(home, left[0]) === persistentRoomScheduleStorePath(room.roomId), `${name}: no file but the task's own setting holds its prompt after the delete, got ${JSON.stringify(left)} under ${home}; the run's folder holds ${JSON.stringify(folder)}${folder.includes("input.md") ? `, and its input.md reads ${JSON.stringify(fs.readFileSync(path.join(runFolder(room.runId), "input.md"), "utf-8"))}` : ""}`);
	for (const file of folder.filter((file) => file !== "run.json")) {
		const kept = fs.readFileSync(path.join(runFolder(room.runId), file), "utf-8");
		assert(JSON.stringify(JSON.parse(kept)) === JSON.stringify({ roomId: room.roomId, scheduleId: room.job.id, dueAt: room.job.nextRunAt }), `${name}: ${file} holds the room, the task and the due time and nothing else, got ${kept}`);
	}
	assert(readBackgroundRun(room.runId).target?.kind === targetKind, `${name}: the run's record stays`);
	assert(findBackgroundRunByScheduledOccurrence({ roomId: room.roomId, schedulerJobId: room.job.id, dueAt: String(room.job.nextRunAt) })?.runId === room.runId, `${name}: the task's due time is still this run's, so the due scan makes no second run for it`);
}

/** The other room's runs keep their prompt, and the one that answered its answer, in their files and in their conversations. */
function othersKeepTheirWords(name: string, failed: ReturnType<typeof roomWithDueTask>, answered: ReturnType<typeof roomWithDueTask>): void {
	const failedWords = filesHolding("TASKWORD_OTHERFAILED");
	assert(failedWords.includes(runFile(failed.runId, "input.md")), `${name}: another room's run that failed in a conversation of its own keeps its prompt, got ${JSON.stringify(failedWords)}`);
	const failedItems: any[] = agents.getPersistentAgentThread(failed.roomId, scheduledPromptBackgroundThreadId(failed.runId))?.items ?? [];
	assert(failedItems.some((item) => item.text === PROMPT_OTHER_FAILED), `${name}: and its conversation still shows it, got ${JSON.stringify(failedItems)}`);
	const askedWords = filesHolding("TASKWORD_OTHERANSWERED");
	const answerWords = filesHolding("ANSWERWORD_OTHERKEPT");
	assert(askedWords.includes(runFile(answered.runId, "input.md")) && answerWords.includes(runFile(answered.runId, "output.md")), `${name}: another room's run that answered keeps its prompt and its answer, got ${JSON.stringify({ askedWords, answerWords })}`);
	const answeredItems: any[] = agents.getPersistentAgentThread(answered.roomId, String(readBackgroundRun(answered.runId).target?.threadId))?.items ?? [];
	assert(answeredItems.some((item) => item.text === PROMPT_OTHER_ANSWERED) && answeredItems.some((item) => item.id === scheduledPromptBackgroundAssistantItemId(answered.runId) && item.text === ANSWER_OTHER), `${name}: and its conversation still shows both, got ${JSON.stringify(answeredItems)}`);
}

/**
 * A run in a conversation of its own whose model call does not return within the run's lease, as when its process dies
 * mid-run. The scheduler, its clock past that lease, takes the run back to waiting and, the room still held by the run's
 * own lock, looks at it again: that look replaces the run's target with one that names nothing. `end` says how the call
 * then ends; the run's late end is refused by the lease it lost and changes its record no more, as a dead process's.
 */
async function leftWaitingWithNoTarget(name: string, prompt: string, end: () => void) {
	const room = roomWithDueTask(name, prompt);
	let answer = () => {};
	gateway.answers = new Promise<void>((resolve) => { answer = resolve; });
	const asked = gateway.asked;
	const running = tick();
	try {
		await waitUntil(() => gateway.asked > asked, `${name}: the run has asked the model`);
		// Past the scheduler's own lease of five minutes, then past the minute a waiting run sits out while its room is held.
		const later = Date.now() + 10 * 60_000;
		// The scheduler leaves a run its own process still runs alone, so the lease is taken back as the next process does.
		const back = recoverExpiredBackgroundRunLeases({ now: new Date(later), kind: "scheduled-prompt" });
		assert(back.some((run) => run.runId === room.runId && run.status === "deferred" && run.reason === "lease_expired"), `${name}: the run whose lease ran out waits again, got ${JSON.stringify(back)}`);
		const looked = await processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:forget-own-run", now: new Date(later + 61_000), limit: 1 });
		const again = looked.processed.find((item) => item.runId === room.runId);
		assert(again?.finalStatus === "deferred" && again.reason === "room_in_use", `${name}: looked at again while its room is held, it waits on, got ${JSON.stringify(looked.processed)}`);
		end();
	} finally {
		answer();
	}
	await running;
	const record = readBackgroundRun(room.runId);
	assert(record.status === "deferred" && JSON.stringify(record.target) === JSON.stringify({ kind: "none", roomId: room.roomId }), `${name}: the run's record names neither a conversation nor one of its own, got ${record.status} ${JSON.stringify(record.target)}`);
	const conversationId = scheduledPromptBackgroundThreadId(room.runId);
	assert(agents.getPersistentAgentRuntimeState(room.roomId).activeThreadId === conversationId, `${name}: the run's conversation is the room's open one, got ${JSON.stringify(agents.getPersistentAgentRuntimeState(room.roomId))}`);
	const items: any[] = agents.getPersistentAgentThread(room.roomId, conversationId)?.items ?? [];
	assert(items.some((item) => item.id === scheduledPromptBackgroundUserItemId(room.runId) && item.text === prompt), `${name}: the conversation shows the prompt, got ${JSON.stringify(items)}`);
	assert(fs.readFileSync(path.join(runFolder(room.runId), "input.md"), "utf-8").includes(prompt), `${name}: the run kept its prompt before the delete`);
	return { room, conversationId, items };
}

/**
 * A tick right after the delete asks the model nothing for the run left waiting: the room's open conversation is then the
 * empty one the delete opened, and the run waits for it to be started. It is not ended: once the person starts that
 * conversation it runs there (row 7).
 */
async function notAskedRightAway(name: string): Promise<void> {
	const asked = gateway.asked;
	await tick();
	assert(gateway.asked === asked, `${name}: a tick right after the delete asked the model for the waiting run`);
}

const failures: string[] = [];
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		console.log(`ok - ${name}`);
	} catch (error) {
		failures.push(name);
		console.error(`not ok - ${name}: ${(error as Error).message}`);
	}
}

const realExit = process.exit;
try {
	// The neighbours, in another room each: a run that failed in a conversation of its own, and one that answered in one.
	const otherFailed = roomWithDueTask("Other Failed Room", PROMPT_OTHER_FAILED);
	gateway.failNext = true;
	const otherFailedTick = await tick();
	assert(otherFailedTick.processed[0]?.runId === otherFailed.runId, `the other room's run is the one that ran, got ${JSON.stringify(otherFailedTick.processed)}`);
	endedInItsOwnConversation("the other room's failed run", otherFailed.roomId, otherFailed.runId, PROMPT_OTHER_FAILED, "failed");
	const otherAnswered = roomWithDueTask("Other Answered Room", PROMPT_OTHER_ANSWERED);
	gateway.words = [ANSWER_OTHER];
	const otherAnsweredTick = await tick();
	assert(otherAnsweredTick.processed[0]?.runId === otherAnswered.runId && otherAnsweredTick.processed[0]?.finalStatus === "succeeded", `the other room's run answers, got ${JSON.stringify(otherAnsweredTick.processed)}`);
	othersKeepTheirWords("before any delete", otherFailed, otherAnswered);

	await row("1. a run that failed in a conversation of its own: deleting the conversation takes its prompt and a copy a cut left, keeps its record and its due time; another room's runs keep their words", async () => {
		const room = roomWithDueTask("Failed Alone Room", PROMPT_FAILED);
		gateway.failNext = true;
		const ran = await tick();
		assert(ran.processed[0]?.runId === room.runId, `the room's run is the one that ran, got ${JSON.stringify(ran.processed)}`);
		const conversationId = endedInItsOwnConversation("failed", room.roomId, room.runId, PROMPT_FAILED, "failed");
		plantLeftCopy(room.runId);
		agents.writePersistentAgentMementoBoundary(room.roomId, conversationId, new Date(), { runtimeCwd: home });
		promptGoneOccurrenceKept("failed", room, "TASKWORD_FAILEDALONE");
		othersKeepTheirWords("after the failed run's conversation is deleted", otherFailed, otherAnswered);
	});

	await row("3. a run that failed in a conversation of its own, the room then moved on to a later conversation: deleting that one, which takes the earlier with it, takes the run's prompt too", async () => {
		const room = roomWithDueTask("Later Delete Room", PROMPT_LATER);
		gateway.failNext = true;
		const ran = await tick();
		assert(ran.processed.some((item) => item.runId === room.runId), `the room's run is the one that ran, got ${JSON.stringify(ran.processed)}`);
		const earlier = endedInItsOwnConversation("later", room.roomId, room.runId, PROMPT_LATER, "failed");
		plantLeftCopy(room.runId);
		const laterId = "c_later_0001";
		agents.writePersistentAgentThread(room.roomId, laterId, { state: "active", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: "Hello." }, { kind: "assistant", id: "a1", text: "Hello back.", streaming: false }] }, {
			createRuntime: ({ model }: any) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: room.roomId, threadId: laterId, model, cwd: home }),
		});
		assert(agents.getPersistentAgentRuntimeState(room.roomId).activeThreadId === laterId, "later: the later conversation is the room's open one");
		agents.writePersistentAgentMementoBoundary(room.roomId, laterId, new Date(), { runtimeCwd: home });
		assert(conversationForgotten(path.join(roomsRoot, room.roomId), earlier), "later: the run's conversation went with the later one");
		promptGoneOccurrenceKept("later", room, "TASKWORD_LATERDELETE");
		othersKeepTheirWords("after a later conversation of the room is deleted", otherFailed, otherAnswered);
	});

	await row("4. a run in a conversation of its own that waited again and was looked at while its room was held, so its record's target names nothing, then failed late: deleting the conversation takes its prompt, keeps its record and its due time", async () => {
		const { room, conversationId, items } = await leftWaitingWithNoTarget("late failed", PROMPT_LATE_FAILED, () => { gateway.failNext = true; });
		assert(items.some((item) => item.id === scheduledPromptBackgroundFailureItemId(room.runId)), `late failed: the conversation shows the line under the prompt, got ${JSON.stringify(items)}`);
		plantLeftCopy(room.runId);
		agents.writePersistentAgentMementoBoundary(room.roomId, conversationId, new Date(), { runtimeCwd: home });
		promptGoneOccurrenceKept("late failed", room, "TASKWORD_LATEFAILED", "none");
		othersKeepTheirWords("after the late failed run's conversation is deleted", otherFailed, otherAnswered);
		await notAskedRightAway("late failed");
	});

	await row("5. the same with its answer written late, in its conversation and beside the run: the delete takes the answer too", async () => {
		const { room, conversationId, items } = await leftWaitingWithNoTarget("late answered", PROMPT_LATE_ANSWERED, () => { gateway.words = [ANSWER_LATE]; });
		assert(items.some((item) => item.id === scheduledPromptBackgroundAssistantItemId(room.runId) && item.text === ANSWER_LATE) && fs.readFileSync(path.join(runFolder(room.runId), "output.md"), "utf-8").includes(ANSWER_LATE), `late answered: its answer is in its conversation and beside the run, got ${JSON.stringify(items)}`);
		plantLeftCopy(room.runId);
		agents.writePersistentAgentMementoBoundary(room.roomId, conversationId, new Date(), { runtimeCwd: home });
		promptGoneOccurrenceKept("late answered", room, "TASKWORD_LATEANSWERED", "none");
		assert(filesHolding("ANSWERWORD_LATEKEPT").length === 0, `late answered: no file holds its answer after the delete, got ${JSON.stringify(filesHolding("ANSWERWORD_LATEKEPT"))}`);
		othersKeepTheirWords("after the late answered run's conversation is deleted", otherFailed, otherAnswered);
		await notAskedRightAway("late answered");
	});

	await row("6. a delete stopped after the conversation closed, the run's prompt not yet gone: the next start finishes it", async () => {
		const room = roomWithDueTask("Cut Delete Room", PROMPT_CUT);
		gateway.failNext = true;
		const ran = await tick();
		assert(ran.processed.some((item) => item.runId === room.runId), `the room's run is the one that ran, got ${JSON.stringify(ran.processed)}`);
		const conversationId = endedInItsOwnConversation("cut", room.roomId, room.runId, PROMPT_CUT, "failed");
		const prompt = path.join(runFolder(room.runId), "input.md");
		// The prompt cannot go yet (on Windows, a file another program holds open): the delete has closed the conversation, and goes on.
		const rmSync = fs.rmSync;
		fs.rmSync = ((target: fs.PathLike, options?: fs.RmOptions) => {
			if (path.resolve(String(target)) === prompt) throw Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
			return rmSync(target, options);
		}) as typeof fs.rmSync;
		try {
			agents.writePersistentAgentMementoBoundary(room.roomId, conversationId, new Date(), { runtimeCwd: home });
		} finally {
			fs.rmSync = rmSync;
		}
		assert(conversationForgotten(path.join(roomsRoot, room.roomId), conversationId) && fs.readFileSync(prompt, "utf-8").includes(PROMPT_CUT), "cut: the conversation is deleted and the run's prompt is still there");
		resetForgetSweepForTests();
		for (const roomId of [room.roomId, otherFailed.roomId, otherAnswered.roomId]) agents.getPersistentAgentStatus(roomId);
		promptGoneOccurrenceKept("cut", room, "TASKWORD_CUTDELETE");
		othersKeepTheirWords("after the next start finishes the cut delete", otherFailed, otherAnswered);
	});

	await row("7. a run that waited again in a conversation of its own, that conversation then deleted, runs in the conversation the delete opened once the person starts it: the next start's finish of the delete leaves that answer and its prompt", async () => {
		const { room, conversationId } = await leftWaitingWithNoTarget("ran later", PROMPT_RAN_LATER, () => { gateway.failNext = true; });
		agents.writePersistentAgentMementoBoundary(room.roomId, conversationId, new Date(), { runtimeCwd: home });
		const opened = String(agents.getPersistentAgentRuntimeState(room.roomId).activeThreadId);
		const met = await tick();
		assert(met.processed.some((item) => item.runId === room.runId && item.finalStatus === "blocked") && readBackgroundRun(room.runId).target?.threadId === opened, `ran later: the run waits for the empty conversation the delete opened, got ${JSON.stringify(met.processed)}, its target ${JSON.stringify(readBackgroundRun(room.runId).target)}`);
		const empty = agents.getPersistentAgentThread(room.roomId, opened)!;
		agents.writePersistentAgentThread(room.roomId, opened, { state: "active", origin: empty.origin, model: empty.model, items: [{ kind: "user", id: "u1", text: "Hello." }, { kind: "assistant", id: "a1", text: "Hello back.", streaming: false }] });
		// Past the minute a run that met that conversation sits out, it is tried there, under the same run id. A tick takes
		// back as many such runs as its limit, oldest first: earlier rows' runs wait so in their own rooms.
		gateway.words = [ANSWER_RAN_LATER];
		const ran = await processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:forget-own-run", now: new Date(Date.now() + 2 * 60_000), limit: 10 });
		assert(ran.processed.find((item) => item.runId === room.runId)?.finalStatus === "succeeded", `ran later: the run answers in the conversation the person started, got ${JSON.stringify(ran.processed)}`);
		resetForgetSweepForTests();
		agents.getPersistentAgentStatus(room.roomId);
		const record = readBackgroundRun(room.runId);
		const folder = fs.readdirSync(runFolder(room.runId)).sort();
		assert(record.target?.threadId === opened, `ran later: after the next start the run's record names the later conversation, got ${JSON.stringify(record.target)}`);
		assert(readScheduledPromptBackgroundRunAnswer(record)?.text === ANSWER_RAN_LATER, `ran later: after the next start the Scheduled page still reads the run's answer, got ${JSON.stringify(readScheduledPromptBackgroundRunAnswer(record))}; the run's folder holds ${JSON.stringify(folder)}`);
		assert(folder.includes("input.md") && fs.readFileSync(path.join(runFolder(room.runId), "input.md"), "utf-8").includes(PROMPT_RAN_LATER), `ran later: after the next start the run still keeps the prompt it answered, its folder holds ${JSON.stringify(folder)}`);
	});

	await row("8. a run of another room whose record lost its room and names a conversation there keeps its prompt, its answer and a copy a cut left when this room deletes a conversation saved under the id that run's own conversation would have", async () => {
		const elsewhere = roomWithDueTask("Named Elsewhere Room", PROMPT_NAMED);
		savedConversation(elsewhere.roomId, "c_named_0001");
		gateway.words = [ANSWER_NAMED];
		const ran = await tick();
		assert(ran.processed.find((item) => item.runId === elsewhere.runId)?.finalStatus === "succeeded" && readBackgroundRun(elsewhere.runId).target?.threadId === "c_named_0001", `named: the other room's run answers in its open conversation, got ${JSON.stringify(ran.processed)}`);
		plantLeftCopy(elsewhere.runId);
		recordLosesItsRoom(elsewhere.runId);
		const roomId = String(agents.createPersistentAgentFromScaffoldInput({ displayName: "Same Id Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
		const sameId = scheduledPromptBackgroundThreadId(elsewhere.runId);
		savedConversation(roomId, sameId);
		agents.writePersistentAgentMementoBoundary(roomId, sameId, new Date(), { runtimeCwd: home });
		assert(conversationForgotten(path.join(roomsRoot, roomId), sameId), "named: this room's conversation is deleted");
		const folder = fs.readdirSync(runFolder(elsewhere.runId)).sort();
		const asked = filesHolding("TASKWORD_NAMEDELSEWHERE");
		const answered = filesHolding("ANSWERWORD_NAMEDKEPT");
		assert(folder.includes("run.json") && ["input.md", ".artifact.4242.0123456789abcdef.tmp"].every((file) => asked.includes(runFile(elsewhere.runId, file))) && answered.includes(runFile(elsewhere.runId, "output.md")), `named: the other room's run keeps its record, its prompt, its answer and the copy, got the folder ${JSON.stringify(folder)}, the prompt's words in ${JSON.stringify(asked)}, the answer's in ${JSON.stringify(answered)}`);
	});

	await row("9. a run whose record lost its room and names no conversation, its files naming this room: deleting its own conversation takes its prompt and a copy a cut left; one whose files name another room keeps them through this room's delete of a conversation saved under its own conversation's id", async () => {
		const own = roomWithDueTask("Own Unnamed Room", PROMPT_OWN_UNNAMED);
		gateway.failNext = true;
		await tick();
		const ownConversation = endedInItsOwnConversation("own unnamed", own.roomId, own.runId, PROMPT_OWN_UNNAMED, "failed");
		const elsewhere = roomWithDueTask("Elsewhere Unnamed Room", PROMPT_ELSEWHERE_UNNAMED);
		gateway.failNext = true;
		await tick();
		endedInItsOwnConversation("elsewhere unnamed", elsewhere.roomId, elsewhere.runId, PROMPT_ELSEWHERE_UNNAMED, "failed");
		for (const { runId } of [own, elsewhere]) {
			plantLeftCopy(runId);
			recordLosesItsRoom(runId);
		}
		// A later conversation of the first room under the id the other run's conversation has: deleting it takes the room's own with it.
		const sameId = scheduledPromptBackgroundThreadId(elsewhere.runId);
		savedConversation(own.roomId, sameId);
		agents.writePersistentAgentMementoBoundary(own.roomId, sameId, new Date(), { runtimeCwd: home });
		assert(conversationForgotten(path.join(roomsRoot, own.roomId), ownConversation), "unnamed: the room's own run's conversation went with the later one");
		const left = filesHolding("TASKWORD_OWNUNNAMED");
		assert(left.length === 1 && path.join(home, left[0]) === persistentRoomScheduleStorePath(own.roomId), `unnamed: no file but the task's own setting holds the room's own run's prompt, got ${JSON.stringify(left)}; its folder holds ${JSON.stringify(fs.readdirSync(runFolder(own.runId)).sort())}`);
		const kept = filesHolding("TASKWORD_ELSEWHEREUNNAMED");
		assert(["input.md", ".artifact.4242.0123456789abcdef.tmp"].every((file) => kept.includes(runFile(elsewhere.runId, file))), `unnamed: the other room's run keeps its prompt and the copy, got ${JSON.stringify(kept)}; its folder holds ${JSON.stringify(fs.readdirSync(runFolder(elsewhere.runId)).sort())}`);
	});

	// Last: the stop stays installed in this process, and from it on the scheduler claims nothing.
	await row("2. a run a stop of the app ended in a conversation of its own: the same", async () => {
		const room = roomWithDueTask("Stopped Alone Room", PROMPT_STOPPED);
		let exited = false;
		process.exit = (() => { exited = true; }) as typeof process.exit;
		installServerStop({
			app: { close: async () => {}, server: { closeAllConnections: () => {} } } as unknown as Parameters<typeof installServerStop>[0]["app"],
			sharedServer: false,
			waitSeconds: () => 0,
			turnsRunning: () => 0,
			schedulerTickRunning: () => false,
			stopLoops: () => {},
		});
		let answer = () => {};
		gateway.answers = new Promise<void>((resolve) => { answer = resolve; });
		const asked = gateway.asked;
		const running = tick();
		try {
			await waitUntil(() => gateway.asked > asked, "the run has asked the model");
			process.emit("SIGTERM", "SIGTERM");
			const ran = await running;
			assert(ran.processed[0]?.runId === room.runId, `the room's run is the one that ran, got ${JSON.stringify(ran.processed)}`);
			await waitUntil(() => exited, "the stop has run to its end");
		} finally {
			answer();
			process.exit = realExit;
		}
		const conversationId = endedInItsOwnConversation("stopped", room.roomId, room.runId, PROMPT_STOPPED, "cancelled", "server_stopped");
		plantLeftCopy(room.runId);
		agents.writePersistentAgentMementoBoundary(room.roomId, conversationId, new Date(), { runtimeCwd: home });
		promptGoneOccurrenceKept("stopped", room, "TASKWORD_STOPPEDALONE");
		othersKeepTheirWords("after the stopped run's conversation is deleted", otherFailed, otherAnswered);
	});
} finally {
	process.exit = realExit;
	gateway.server.closeAllConnections?.();
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

if (failures.length) {
	console.error(`forget own conversation run smoke: ${failures.length} row(s) failed: ${failures.join("; ")}`);
	process.exit(1);
}
console.log("forget own conversation run smoke passed");
