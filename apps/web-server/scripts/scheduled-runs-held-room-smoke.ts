// A room held open through several due times, a free room beside it, and runs of a deleted and a switched-off task:
// the scheduler's tick runs each task once, never lets one held room hold up another, and clears ended tasks at once.
// A run left waiting from before its task was given a new time, or switched off and on, never runs.
// A run whose card waits is set aside: it holds its own room, and only its own room, until it ends. So is one that takes long.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function writeJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-held-room-runs-"));
const tempHome = path.join(tmp, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentRuntimeRoot = path.join(tempHome, ".exxperts", "agent");
fs.mkdirSync(path.join(appDir, "personalized-agents"), { recursive: true, mode: 0o700 });
fs.mkdirSync(agentRuntimeRoot, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentRuntimeRoot;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(appDir, "personalized-agents");
process.env.EXXETA_HOME = repoRoot;
writeJson(path.join(appDir, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }], maintenanceModel: "gpt-5.5" });
writeJson(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
writeJson(path.join(agentRuntimeRoot, "models.json"), { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: "https://synthetic.invalid/v1", api: "openai-completions", models: [{ id: "gpt-5.5", name: "GPT 5.5" }] } } });
writeJson(path.join(agentRuntimeRoot, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic-key" } });

try {
	const { createBackgroundRun, listBackgroundRuns, listBackgroundRunsWithNewestPerSchedule, readBackgroundRun } = await import("../src/background-runs.js");
	const { buildPersistentRoomBackgroundRunsResponse } = await import("../src/persistent-room-background-run-history.js");
	const { createScheduledPromptBackgroundRunPreflight } = await import("../src/scheduled-prompt-runs.js");
	const { scanPersistentRoomScheduleDueRuns } = await import("../src/persistent-room-schedule-due-scan.js");
	const { processScheduledPromptBackgroundRunExecutionOnce } = await import("../src/scheduled-prompt-background-execution.js");
	const { createPersistentAgentFromScaffoldInput, writePersistentAgentThread } = await import("../src/persistent-agents.js");
	const { scheduledPromptBackgroundAssistantItemId, scheduledPromptBackgroundThreadId } = await import("../src/persistent-room-background-execution.js");
	const { addPersistentRoomScheduleJob, removePersistentRoomScheduleJob, updatePersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const { writeScheduledPromptBackgroundRunOutputArtifact } = await import("../src/scheduled-prompt-background-artifacts.js");
	const { lastWords, runOf } = await import("../../web-ui/src/components/scheduled-tasks.js");

	const roomInUse = "Waiting for the room to be free";

	const calls = new Map<string, number>();
	// What happens elsewhere while a room's turn runs, by room.
	const whileRunning = new Map<string, () => void>();
	// A room whose next turn opens a card and waits until it is answered, by room.
	const answered = new Map<string, Promise<void>>();
	const fakeExecute = async (input: any) => {
		calls.set(input.roomId, (calls.get(input.roomId) ?? 0) + 1);
		whileRunning.get(input.roomId)?.();
		const answer = answered.get(input.roomId);
		answered.delete(input.roomId);
		if (answer) {
			input.questions?.cardOpened?.();
			await answer;
		}
		return { roomId: input.roomId, threadId: `held_${input.executionId.slice(3, 15)}`, targetKind: input.target.kind, model: input.target.model, assistantText: "ok" };
	};
	const tick = (now: Date, limit = 1) => processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:held-room", now, limit, leaseMs: 60_000, heartbeatMs: 30_000, executePrompt: fakeExecute as any });
	const createRoom = (displayName: string) => String(createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	const runsOf = (roomId: string) => listBackgroundRuns({ scope: { kind: "persistent-room", roomId }, limit: 1000 });
	const pending = (roomId: string) => runsOf(roomId).filter((run) => run.status === "queued" || run.status === "deferred");
	// Ana's tab: the room's lock, as an open page holds it.
	const lockFile = (roomId: string) => path.join(appDir, ".room-locks", `${roomId}.json`);
	const hold = (roomId: string) => writeJson(lockFile(roomId), { surface: "web", pid: process.pid, connectionId: "held-room-smoke", host: os.hostname(), label: "smoke", acquiredAt: Date.now(), lastSeen: Date.now() });
	// What the Scheduled page reads for a room, as its runs route answers.
	function paneRuns(roomId: string): any {
		const history = listBackgroundRunsWithNewestPerSchedule({ scope: { kind: "persistent-room", roomId }, limit: 50 });
		return buildPersistentRoomBackgroundRunsResponse(roomId, history.runs, { limit: 50 }, history.newestPerSchedule);
	}
	// What the Scheduled page says a task's row last did.
	function rowSays(roomId: string, job: any): string | null {
		const task = { room: { status: { id: roomId } }, job: { enabled: true, type: "interval", schedule: "15m", prompt: "Check the inbox.", ...job }, run: runOf(job, paneRuns(roomId).latestRuns) } as any;
		return lastWords(task)?.text ?? null;
	}

	const t0 = new Date("2026-03-02T09:00:00.000Z");
	const at = (minutes: number, seconds = 0) => new Date(t0.getTime() + minutes * 60_000 + seconds * 1000);
	const salesReview = createRoom("Sales Review");
	const weeklyReport = createRoom("Weekly Report");
	const salesJob = addPersistentRoomScheduleJob(salesReview, { name: "Sales check", type: "interval", schedule: "15m", prompt: "Check the sales numbers.", now: t0 });
	// Due half a minute after the held room's task, so the held room's waiting runs are always the older ones.
	addPersistentRoomScheduleJob(weeklyReport, { name: "Report", type: "interval", schedule: "15m", prompt: "Update the report.", now: at(0, 30) });

	// Row 1: Sales Review is held through five due times; Weekly Report's task runs on its own time all the while.
	hold(salesReview);
	for (let occurrence = 1; occurrence <= 5; occurrence += 1) {
		const now = at(occurrence * 15, 45);
		hold(salesReview);
		scanPersistentRoomScheduleDueRuns({ roomId: salesReview, now });
		scanPersistentRoomScheduleDueRuns({ roomId: weeklyReport, now });
		const summary = await tick(now);
		assert(calls.get(weeklyReport) === occurrence, `while Sales Review is held, Weekly Report's run ${occurrence} runs on its own time, got ${calls.get(weeklyReport) ?? 0} run(s): ${JSON.stringify(summary.processed)}`);
		assert(!calls.has(salesReview), "the held room's task does not run while the room is held");
	}
	const salesRuns = runsOf(salesReview);
	assert(salesRuns.length === 5, `five due times made five runs, got ${salesRuns.length}`);
	assert(pending(salesReview).length === 1, `only the newest run still waits, got ${pending(salesReview).length}`);
	const waiting = pending(salesReview)[0];
	assert(waiting.source.dueAt === at(75).toISOString(), `the run that waits is the newest, got ${waiting.source.dueAt}`);
	assert(salesRuns.filter((run) => run.runId !== waiting.runId).every((run) => run.status === "cancelled" && run.reason === "superseded_by_later_run"), `the older runs end superseded, got ${salesRuns.map((run) => `${run.status}/${run.reason}`).join(",")}`);
	assert(rowSays(salesReview, salesJob) === roomInUse, `while held, the task waits for the room, got ${rowSays(salesReview, salesJob)}`);

	// A waiting run waits a minute before it is tried again while its room stays held.
	const updatedAt = new Date(readBackgroundRun(waiting.runId).updatedAt).getTime();
	const attemptsBefore = readBackgroundRun(waiting.runId).attempts;
	hold(salesReview);
	await tick(new Date(updatedAt + 30_000));
	assert(readBackgroundRun(waiting.runId).attempts === attemptsBefore, "half a minute later, the held room's run is not tried again");
	await tick(new Date(updatedAt + 61_000));
	const retried = readBackgroundRun(waiting.runId);
	assert(retried.attempts === attemptsBefore + 1 && retried.status === "deferred" && retried.reason === "room_in_use", `a minute later it is tried again and still waits, got ${retried.status}/${retried.reason} after ${retried.attempts} attempt(s)`);

	// Ana closes the room: the next tick runs the task once, and the pane no longer says the room is in use.
	fs.rmSync(lockFile(salesReview), { force: true });
	const closedAt = new Date(retried.updatedAt).getTime();
	await tick(new Date(closedAt + 5_000));
	assert(calls.get(salesReview) === 1, `the first tick after the room closes runs its task, got ${calls.get(salesReview) ?? 0} run(s)`);
	for (let seconds = 20; seconds <= 80; seconds += 15) await tick(new Date(closedAt + seconds * 1000));
	assert(calls.get(salesReview) === 1, `held through five due times, the task runs once, got ${calls.get(salesReview)} run(s)`);
	assert(readBackgroundRun(waiting.runId).status === "succeeded", `the newest run is the one that ran, got ${readBackgroundRun(waiting.runId).status}`);
	assert(rowSays(salesReview, salesJob) === null, `after the room closes, the task no longer waits for it, got ${rowSays(salesReview, salesJob)}`);
	const shownAfter = runOf(salesJob as any, paneRuns(salesReview).latestRuns);
	assert(shownAfter?.runId === waiting.runId, `after the room closes, the task's row shows the run that ran and none it replaced, got ${shownAfter?.status}/${shownAfter?.reason}`);

	// Row 2: sixty runs of a deleted task and sixty of a switched-off task clear in one tick.
	const drainRoom = createRoom("Drain Room");
	const deletedJob = addPersistentRoomScheduleJob(drainRoom, { name: "Deleted", type: "interval", schedule: "1m", prompt: "Deleted task.", now: t0 });
	const offJob = addPersistentRoomScheduleJob(drainRoom, { name: "Switched off", type: "interval", schedule: "1m", prompt: "Switched-off task.", now: t0 });
	for (let minute = 1; minute <= 60; minute += 1) {
		for (const job of [deletedJob, offJob]) createScheduledPromptBackgroundRunPreflight({ roomId: drainRoom, scheduleJobId: job.id, dueAt: at(minute).toISOString(), now: at(minute) });
	}
	assert(pending(drainRoom).length === 120, `sixty runs of each task wait, got ${pending(drainRoom).length}`);
	removePersistentRoomScheduleJob(drainRoom, { jobId: deletedJob.id });
	updatePersistentRoomScheduleJob(drainRoom, { jobId: offJob.id }, { enabled: false, now: at(61) });
	await tick(at(200));
	assert(pending(drainRoom).length === 0, `one tick clears them all, ${pending(drainRoom).length} still wait`);
	assert(!calls.has(drainRoom), "an ended task's runs never run");
	const newest = (jobId: string) => runsOf(drainRoom).find((run) => run.source.schedulerJobId === jobId && run.source.dueAt === at(60).toISOString())!;
	assert(newest(deletedJob.id).reason === "schedule_missing" && newest(offJob.id).reason === "schedule_disabled", `each task's newest run says why it did not run, got ${newest(deletedJob.id).reason}, ${newest(offJob.id).reason}`);
	// A task switched off while its room is held: its waiting runs clear in the next tick too, not a minute later.
	const heldOffRoom = createRoom("Held Off Room");
	const heldOffJob = addPersistentRoomScheduleJob(heldOffRoom, { name: "Held off", type: "interval", schedule: "1m", prompt: "Held-off task.", now: t0 });
	hold(heldOffRoom);
	for (let minute = 1; minute <= 3; minute += 1) createScheduledPromptBackgroundRunPreflight({ roomId: heldOffRoom, scheduleJobId: heldOffJob.id, dueAt: at(minute).toISOString(), now: at(minute) });
	assert(pending(heldOffRoom).length === 3 && pending(heldOffRoom).every((run) => run.reason === "room_in_use"), "three runs wait for the held room");
	updatePersistentRoomScheduleJob(heldOffRoom, { jobId: heldOffJob.id }, { enabled: false, now: at(3, 5) });
	await tick(at(3, 10));
	assert(pending(heldOffRoom).length === 0, `the next tick clears a switched-off task's runs while its room is held, ${pending(heldOffRoom).map((run) => `${run.status}/${run.reason}`).join(",")} still wait`);
	fs.rmSync(lockFile(heldOffRoom), { force: true });
	// A daily 09:00 task whose 09:00 run waits for its held room, moved to 08:00 at 11:00: when the room is let go, it runs
	// for neither time, only at 08:00 the next day; switched off and on again at 11:00, it runs at 09:00 the next day.
	// Renamed instead, its waiting run still runs once the room is let go.
	for (const change of ["retimed", "switched off and on", "renamed"] as const) {
		const local = (day: number, hour: number, seconds = 0) => new Date(2026, 2, day, hour, 0, seconds);
		const room = createRoom(`Held ${change} Room`);
		const job = addPersistentRoomScheduleJob(room, { name: `Held ${change}`, type: "cron", schedule: "0 0 9 * * *", prompt: `Held ${change} task.`, now: local(3, 7) });
		hold(room);
		scanPersistentRoomScheduleDueRuns({ roomId: room, now: local(3, 9, 45) });
		assert(pending(room).length === 1 && pending(room)[0].reason === "room_in_use", `${change}: the 09:00 run waits for the held room, got ${pending(room).map((run) => `${run.status}/${run.reason}`).join(",")}`);
		if (change === "retimed") updatePersistentRoomScheduleJob(room, { jobId: job.id }, { type: "cron", schedule: "0 0 8 * * *", now: local(3, 11) });
		else if (change === "renamed") updatePersistentRoomScheduleJob(room, { jobId: job.id }, { name: `Held ${change} again`, now: local(3, 11) });
		else for (const enabled of [false, true]) updatePersistentRoomScheduleJob(room, { jobId: job.id }, { enabled, now: local(3, 11) });
		fs.rmSync(lockFile(room), { force: true });
		scanPersistentRoomScheduleDueRuns({ roomId: room, now: local(3, 11, 10) });
		await tick(local(3, 11, 10));
		if (change === "renamed") {
			assert(calls.get(room) === 1, `renamed, its waiting run runs once the room is let go, got ${calls.get(room) ?? 0} run(s)`);
			continue;
		}
		assert(!calls.has(room) && pending(room).length === 0, `${change} after its time, its waiting run never runs, got ${calls.get(room) ?? 0} run(s), ${pending(room).length} waiting`);
		const next = change === "retimed" ? local(4, 8, 45) : local(4, 9, 45);
		scanPersistentRoomScheduleDueRuns({ roomId: room, now: next });
		await tick(next);
		assert(calls.get(room) === 1, `${change}, it runs at its time the next day, got ${calls.get(room) ?? 0} run(s)`);
	}

	// A newer run of a task that comes due while another room's turn runs takes the older one's place in the same tick.
	const firstRoom = createRoom("First Room");
	const secondRoom = createRoom("Second Room");
	const firstJob = addPersistentRoomScheduleJob(firstRoom, { name: "First", type: "once", schedule: at(400).toISOString(), prompt: "First task.", now: t0 });
	const secondJob = addPersistentRoomScheduleJob(secondRoom, { name: "Second", type: "interval", schedule: "1m", prompt: "Second task.", now: t0 });
	createScheduledPromptBackgroundRunPreflight({ roomId: firstRoom, scheduleJobId: firstJob.id, dueAt: at(400).toISOString(), now: at(400) });
	const olderSecond = createScheduledPromptBackgroundRunPreflight({ roomId: secondRoom, scheduleJobId: secondJob.id, dueAt: at(401).toISOString(), now: at(401) }).run;
	let newerSecond: any = null;
	whileRunning.set(firstRoom, () => { newerSecond = createScheduledPromptBackgroundRunPreflight({ roomId: secondRoom, scheduleJobId: secondJob.id, dueAt: at(402).toISOString(), now: at(402) }).run; });
	await tick(at(402, 30), 2);
	assert(calls.get(firstRoom) === 1 && newerSecond, "the first room's task ran, and the second task came due meanwhile");
	assert(readBackgroundRun(olderSecond.runId).status === "cancelled" && readBackgroundRun(olderSecond.runId).reason === "superseded_by_later_run", `the older run gives way in the same tick, got ${readBackgroundRun(olderSecond.runId).status}/${readBackgroundRun(olderSecond.runId).reason}`);
	await tick(at(403));
	assert(calls.get(secondRoom) === 1 && readBackgroundRun(newerSecond.runId).status === "succeeded", `the second task runs once, its newer run, got ${calls.get(secondRoom) ?? 0} run(s)`);

	// An older run whose answer already reached the room is never superseded: it ends already completed.
	const landedRoom = createRoom("Landed Room");
	const landedJob = addPersistentRoomScheduleJob(landedRoom, { name: "Landed", type: "interval", schedule: "1m", prompt: "Landed task.", now: t0 });
	const landed = createScheduledPromptBackgroundRunPreflight({ roomId: landedRoom, scheduleJobId: landedJob.id, dueAt: at(500).toISOString(), now: at(500) }).run;
	writeScheduledPromptBackgroundRunOutputArtifact({ run: landed, assistantText: "The answer that landed.", completedAt: at(500, 30) });
	writePersistentAgentThread(landedRoom, scheduledPromptBackgroundThreadId(landed.runId), { state: "standby", origin: "home", model: { provider: "openai-compatible", model: "gpt-5.5" }, items: [{ kind: "assistant", id: scheduledPromptBackgroundAssistantItemId(landed.runId), text: "The answer that landed.", streaming: false }] });
	const landedNewer = createScheduledPromptBackgroundRunPreflight({ roomId: landedRoom, scheduleJobId: landedJob.id, dueAt: at(501).toISOString(), now: at(501) }).run;
	await tick(at(501, 30));
	assert(readBackgroundRun(landed.runId).status === "succeeded" && readBackgroundRun(landed.runId).reason === "already_completed" && !calls.has(landedRoom), `a run whose answer landed ends already completed, got ${readBackgroundRun(landed.runId).status}/${readBackgroundRun(landed.runId).reason}`);
	await tick(at(502));
	assert(calls.get(landedRoom) === 1 && readBackgroundRun(landedNewer.runId).status === "succeeded", "the newer run of that task runs next");

	// However many runs of a task wait, 1001 left from before an update for instance, only the newest runs.
	const backlogRoom = createRoom("Backlog Room");
	const backlogJob = addPersistentRoomScheduleJob(backlogRoom, { name: "Backlog", type: "interval", schedule: "1m", prompt: "Backlog task.", now: t0 });
	const firstBacklog = createScheduledPromptBackgroundRunPreflight({ roomId: backlogRoom, scheduleJobId: backlogJob.id, dueAt: at(1000).toISOString(), now: at(1000) }).run;
	let newestBacklog = firstBacklog;
	for (let minute = 1001; minute <= 2000; minute += 1) {
		newestBacklog = createBackgroundRun({ kind: "scheduled-prompt", scope: firstBacklog.scope, source: { schedulerJobId: backlogJob.id, trigger: "schedule-due", dueAt: at(minute).toISOString() }, status: "queued", reason: firstBacklog.reason, target: firstBacklog.target, now: at(minute) });
	}
	await tick(at(2000, 30));
	assert(calls.get(backlogRoom) === 1 && readBackgroundRun(newestBacklog.runId).status === "succeeded" && pending(backlogRoom).length === 0, `the newest of 1001 runs is the one that runs, got ${calls.get(backlogRoom) ?? 0} run(s), newest ${readBackgroundRun(newestBacklog.runId).status}, ${pending(backlogRoom).length} still wait`);

	// A free room's task, due in the same tick, still runs.
	const freeRoom = createRoom("Free Room");
	const freeJob = addPersistentRoomScheduleJob(freeRoom, { name: "Free", type: "once", schedule: at(300).toISOString(), prompt: "Free task.", now: t0 });
	scanPersistentRoomScheduleDueRuns({ roomId: freeRoom, now: at(301) });
	await tick(at(301));
	assert(calls.get(freeRoom) === 1 && runsOf(freeRoom)[0]?.source.schedulerJobId === freeJob.id, "a free room's task runs on its time");

	const { waitEvery } = await import("./smoke-wait.js");
	const waitUntil = waitEvery(25, 30_000);
	/** The tick's summary once it has ended, failing when it still runs after five seconds. */
	const tickEnded = async <T>(tick: Promise<T>, label: string): Promise<T> => {
		let ended: { summary: T } | undefined;
		void tick.then((summary) => { ended = { summary }; });
		await waitUntil(() => ended !== undefined, label, 5_000);
		return ended!.summary;
	};
	/** A card that waits in the room's next turn, and its answer. */
	const cardWaitsIn = (roomId: string) => {
		let answer = () => {};
		answered.set(roomId, new Promise<void>((resolve) => { answer = resolve; }));
		return () => answer();
	};
	// Ticks on the wall clock, as the lease's heartbeat writes it, with a lease shorter than the wait below.
	const tickNow = () => processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:held-room", now: new Date(), limit: 1, leaseMs: 1_500, heartbeatMs: 500, executePrompt: fakeExecute as any });
	const dueNowIn = (roomId: string, name: string) => {
		const job = addPersistentRoomScheduleJob(roomId, { name, type: "interval", schedule: "1h", prompt: `${name}.`, now: new Date(Date.now() - 60 * 60_000) });
		return createScheduledPromptBackgroundRunPreflight({ roomId, scheduleJobId: job.id, dueAt: job.nextRunAt!, now: new Date() }).run;
	};

	// A run that takes long is set aside too: it may last for hours, and the other rooms' tasks are due meanwhile.
	{
		const slowRoom = createRoom("Slow Room"), quickRoom = createRoom("Quick Room");
		let done = () => {};
		const slow = async (input: any) => {
			if (input.roomId === slowRoom) await new Promise<void>((resolve) => { done = resolve; });
			return { roomId: input.roomId, threadId: `slow_${input.executionId.slice(3, 15)}`, targetKind: input.target.kind, model: input.target.model, assistantText: "ok" };
		};
		const tickSlow = () => processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:slow-room", now: new Date(), limit: 1, leaseMs: 1_500, heartbeatMs: 500, setAsideMs: 300, executePrompt: slow as any });
		const slowRun = dueNowIn(slowRoom, "Takes long");
		const aside = await tickEnded(tickSlow(), "the tick ends while the long run goes on");
		assert(aside.parked.length === 1 && aside.parked[0].runId === slowRun.runId, `the long run is set aside, got ${JSON.stringify(aside.counts)}`);
		const quickRun = dueNowIn(quickRoom, "Quick");
		await tickEnded(tickSlow(), "the other room's task runs");
		assert(readBackgroundRun(quickRun.runId).status === "succeeded" && readBackgroundRun(slowRun.runId).status === "running", "another room's task doesn't wait for it");
		done();
		await waitUntil(() => readBackgroundRun(slowRun.runId).status === "succeeded", "the long run ends as any other");
	}

	// Row 3: a run whose card waits is set aside past its lease's length. It keeps its lease, so no tick runs it again, and
	// its room's lock, so the room's next task is put off as room in use; another room's task runs meanwhile. Once the run
	// ends, recorded as before, the room's next task runs.
	{
		const waitingRoom = createRoom("Waiting Room");
		const otherRoom = createRoom("Other Room");
		const answer = cardWaitsIn(waitingRoom);
		const waitingRun = dueNowIn(waitingRoom, "Waits");
		const setAside = await tickEnded(tickNow(), "the tick ends while the run's card waits");
		assert(setAside.parked.length === 1 && setAside.parked[0].runId === waitingRun.runId && setAside.counts.parked === 1 && setAside.processed.length === 0, `the tick set the run aside, got ${JSON.stringify(setAside.counts)}`);
		const claimedLease = readBackgroundRun(waitingRun.runId).lease!;
		await waitUntil(() => Date.now() > Date.parse(claimedLease.expiresAt) + 1_000, "the claim's lease length has passed");
		const otherRun = dueNowIn(otherRoom, "Goes on");
		const afterLease = await tickEnded(tickNow(), "the other room's task runs");
		const kept = readBackgroundRun(waitingRun.runId);
		assert(afterLease.recovered.length === 0 && kept.status === "running" && kept.attempts === 1 && kept.lease?.workerId === claimedLease.workerId && Date.parse(kept.lease!.expiresAt) > Date.now(), `the run set aside keeps its lease past its length, got ${kept.status} after ${kept.attempts} attempt(s), recovered ${JSON.stringify(afterLease.recovered)}`);
		assert(readBackgroundRun(otherRun.runId).status === "succeeded" && calls.get(otherRoom) === 1, `another room's task runs and finishes meanwhile, got ${readBackgroundRun(otherRun.runId).status}`);
		const nextRun = dueNowIn(waitingRoom, "Next");
		await tickEnded(tickNow(), "the waiting room's next task is tried");
		assert(readBackgroundRun(nextRun.runId).status === "deferred" && readBackgroundRun(nextRun.runId).reason === "room_in_use" && calls.get(waitingRoom) === 1, `the waiting room's next task is put off as room in use, got ${readBackgroundRun(nextRun.runId).status}/${readBackgroundRun(nextRun.runId).reason}`);
		assert(rowSays(waitingRoom, { id: nextRun.source.schedulerJobId }) === roomInUse, `the task waits for the room, got ${rowSays(waitingRoom, { id: nextRun.source.schedulerJobId })}`);
		answer();
		const ended = await setAside.parked[0].ended;
		assert(ended?.finalStatus === "succeeded" && ended.reason === "completed" && readBackgroundRun(waitingRun.runId).status === "succeeded" && !readBackgroundRun(waitingRun.runId).lease, `the run set aside records its end, its lease cleared, got ${JSON.stringify(ended)}`);
		await tickEnded(tickNow(), "the waiting room's next task runs after it");
		assert(readBackgroundRun(nextRun.runId).status === "succeeded" && calls.get(waitingRoom) === 2 && readBackgroundRun(waitingRun.runId).attempts === 1, `once the run ended, the room's next task runs, and the run is never run again, got ${readBackgroundRun(nextRun.runId).status}/${readBackgroundRun(nextRun.runId).reason}`);
	}

	// Row 4, last: it makes this process a shared server. A run through an open room's session is set aside the same way
	// while its answer's card waits: another room's task runs, the room's next task is put off as room in use, and the
	// run's end is recorded and billed once.
	{
		const { registerServerHooks } = await import("../src/server-hooks.js");
		const { roomHosts, trackRoomQuestions } = await import("../src/room-live-sessions.js");
		const { loadUsage } = await import("../src/usage-log.js");
		registerServerHooks({});
		const openRoom = createRoom("Open Room");
		const otherRoom = createRoom("Other Open Room");
		const conversationId = "open_room_conversation";
		const model = { provider: "openai-compatible", model: "gpt-5.5" };
		writePersistentAgentThread(openRoom, conversationId, { state: "standby", origin: "home", model, items: [{ kind: "user", id: "earlier", text: "An earlier message." }] });
		// The room's live session, as the shared server keeps it: its pages' lock, and an answer that runs the schedule's prompt.
		hold(openRoom);
		let busy = false;
		let cardOpen = false;
		let answer = () => {};
		const asksFor = new Set<string>();
		const answersBy: string[] = [];
		roomHosts.set(openRoom, {
			conversationId,
			lastActivityAt: () => 0,
			quietSince: () => (busy ? null : 0),
			runScheduled: async (ask: any) => {
				if (busy) throw Object.assign(new Error("The room was answering."), { code: "turn_running" });
				busy = true;
				answersBy.push(ask.runId);
				const release = trackRoomQuestions(openRoom, { asker: undefined, waiting: () => cardOpen, nobodyCanAnswer: () => {}, pagesChanged: () => {} });
				try {
					if (asksFor.has(ask.runId)) {
						cardOpen = true;
						await new Promise<void>((resolve) => { answer = resolve; });
						cardOpen = false;
					}
					return { threadId: conversationId, model, assistantText: "ok", usage: { input: 40, output: 4, cacheRead: 0, cacheWrite: 0, cost: 0.01 } };
				} finally {
					release();
					busy = false;
				}
			},
		} as any);
		try {
			const openRun = dueNowIn(openRoom, "Through the session");
			asksFor.add(openRun.runId);
			const setAside = await tickEnded(tickNow(), "the tick ends while the session's card waits");
			assert(setAside.parked.length === 1 && setAside.parked[0].runId === openRun.runId && readBackgroundRun(openRun.runId).status === "running", `the run through the session is set aside, got ${JSON.stringify(setAside.counts)}`);
			const otherRun = dueNowIn(otherRoom, "Goes on");
			await tickEnded(tickNow(), "the other room's task runs");
			assert(readBackgroundRun(otherRun.runId).status === "succeeded" && calls.get(otherRoom) === 1, `another room's task runs meanwhile, got ${readBackgroundRun(otherRun.runId).status}`);
			const nextRun = dueNowIn(openRoom, "Next through the session");
			await tickEnded(tickNow(), "the open room's next task is tried");
			assert(readBackgroundRun(nextRun.runId).status === "deferred" && readBackgroundRun(nextRun.runId).reason === "room_in_use", `the open room's next task is put off as room in use, got ${readBackgroundRun(nextRun.runId).status}/${readBackgroundRun(nextRun.runId).reason}`);
			answer();
			const ended = await setAside.parked[0].ended;
			const billed = loadUsage().filter((row: any) => row.runId === openRun.runId);
			assert(ended?.finalStatus === "succeeded" && !readBackgroundRun(openRun.runId).lease && billed.length === 1 && billed[0].input === 40, `the run's end is recorded and billed once, got ${JSON.stringify(ended)}, ${billed.length} row(s)`);
			await tickEnded(tickNow(), "the open room's next task runs after it");
			assert(readBackgroundRun(nextRun.runId).status === "succeeded" && answersBy.filter((runId) => runId === openRun.runId).length === 1, `then the open room's next task runs, and the first is never run again, got ${readBackgroundRun(nextRun.runId).status}/${readBackgroundRun(nextRun.runId).reason}, ${JSON.stringify(answersBy)}`);
		} finally {
			roomHosts.delete(openRoom);
			fs.rmSync(lockFile(openRoom), { force: true });
		}
	}

	console.log("scheduled runs held-room smoke passed");
} finally {
	fs.rmSync(tmp, { recursive: true, force: true });
}
