// Times of a scheduled task that are over never run: a task moved to a later time while a run of its old one waited, one that
// comes every so many hours switched off and on again, and what days without a sign-in or over the monthly limit left. Of
// those, the newest one runs, once.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-old-times-")), "home");
const appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: process.cwd() });
const row = (text: string) => console.log(`✓ ${text}`);

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { createBackgroundRun, readBackgroundRun, reviveTransientlyBlockedBackgroundRuns } = await import("../src/background-runs.js");
const { checkScheduledPromptBackgroundRunExecutionReadiness } = await import("../src/scheduled-prompt-background-readiness.js");
const { addPersistentRoomScheduleJob, computePersistentRoomScheduleDueOccurrence, updatePersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");

const roomId = createPersistentAgentFromScaffoldInput({ displayName: "Planning", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const start = new Date("2026-03-02T08:00:00.000Z");
const at = (hours: number) => new Date(start.getTime() + hours * 3_600_000);
const add = (type: "once" | "interval" | "cron", schedule: string) => addPersistentRoomScheduleJob(roomId, { name: `${type} ${schedule}`, type, schedule, prompt: "Look at the list.", now: start });
const runOf = (jobId: string, dueAt: string | undefined, more: object = {}) => createBackgroundRun({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, source: { trigger: dueAt ? "schedule-due" : "manual", schedulerJobId: jobId, ...(dueAt ? { dueAt } : {}) }, status: "queued", now: at(2), ...more } as any);
const reasonNow = (runId: string) => checkScheduledPromptBackgroundRunExecutionReadiness({ run: readBackgroundRun(runId), now: at(3), workerId: "scheduler-execution:smoke:old-times" }).reason;

try {
	for (const [type, first, later] of [["once", "+1h", "+20h"], ["interval", "1h", "5h"]] as const) {
		const job = add(type, first);
		const waits = runOf(job.id, job.nextRunAt!), byHand = runOf(job.id, undefined);
		assert.notEqual(reasonNow(waits.runId), "schedule_changed", `${type}: before the change its run goes`);
		updatePersistentRoomScheduleJob(roomId, { jobId: job.id }, { type, schedule: later, now: at(2) });
		assert.equal(reasonNow(waits.runId), "schedule_changed", `${type}: a run of the old time never runs once the task was moved`);
		assert.notEqual(reasonNow(byHand.runId), "schedule_changed", `${type}: one the person started stays`);
	}
	row("a task moved to a later time doesn't run for the old one that was waiting");

	const hourly = add("interval", "1h");
	updatePersistentRoomScheduleJob(roomId, { jobId: hourly.id }, { enabled: false, now: at(0.5) });
	const on = updatePersistentRoomScheduleJob(roomId, { jobId: hourly.id }, { enabled: true, now: at(5.25) });
	assert.equal(computePersistentRoomScheduleDueOccurrence(on, { now: at(5.25) }).due, false, "nothing is made up for");
	assert.equal(on.nextRunAt, at(6.25).toISOString(), "it is counted from when it was switched on");
	const renamed = updatePersistentRoomScheduleJob(roomId, { jobId: hourly.id }, { name: "Every hour", type: "interval", schedule: "1h", now: at(6) });
	assert.equal(renamed.nextRunAt, on.nextRunAt, "saved with the same hours, it keeps its rhythm");
	row("a task that comes every hour, switched off and on again, starts from then");

	for (const reason of ["provider_not_connected", "spending_limit"]) {
		const job = add("cron", "0 0 9 * * *");
		const runs = [0, 24, 48].map((hours) => runOf(job.id, at(hours).toISOString(), { status: "blocked", reason, now: at(hours) }));
		const back = reviveTransientlyBlockedBackgroundRuns({ now: at(50) }).filter((run) => run.source.schedulerJobId === job.id);
		assert.deepEqual(back.map((run) => run.runId), [runs[2]!.runId], `${reason}: the newest comes back`);
		assert.deepEqual(runs.slice(0, 2).map((run) => readBackgroundRun(run.runId).reason), ["superseded_by_later_run", "superseded_by_later_run"]);
	}
	row("of days without a sign-in or over the monthly limit, only the newest time runs");
} finally {
	fs.rmSync(path.dirname(home), { recursive: true, force: true });
}
console.log("scheduled old times smoke passed");
process.exit(0);
