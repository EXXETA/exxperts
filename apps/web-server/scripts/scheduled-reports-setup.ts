// Rooms with tasks that come back, in this process, with a scripted model and a clock of its own: day 1 is a Monday.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type JobScript, longJobsModel } from "./long-jobs-model.js";

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-scheduled-reports-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentDir = path.join(tempHome, ".exxperts", "agent");
export const agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

// The clock of this process, which the runs go by.
const RealDate = Date;
let ahead = 0;
globalThis.Date = class extends RealDate {
	constructor(...given: any[]) { if (given.length === 0) super(RealDate.now() + ahead); else super(...(given as [any])); }
	static override now() { return RealDate.now() + ahead; }
} as DateConstructor;
const FIRST_DAY = RealDate.UTC(2026, 2, 2, 7, 0);
/** Seven in the morning of that day: 1 is Monday 2 March 2026. */
export const toDay = (day: number): void => { ahead = FIRST_DAY + (day - 1) * 86_400_000 - RealDate.now(); };
toDay(1);

const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { createScheduledPromptBackgroundRunPreflight } = await import("../src/scheduled-prompt-runs.js");
const { processScheduledPromptBackgroundRunExecutionOnce } = await import("../src/scheduled-prompt-background-execution.js");
const { readBackgroundRun } = await import("../src/background-runs.js");
const { readScheduledPromptBackgroundRunAnswer } = await import("../src/scheduled-prompt-background-artifacts.js");
const { closePersistentAgentThreadForMemento, writePersistentAgentRuntimeState } = await import("../src/persistent-agent-threads.js");

/** Starts the model; what it returns ends it and takes the rooms away. */
export async function startReports(chat: JobScript): Promise<() => void> {
	const model = longJobsModel({ chat });
	await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
	model.writeSettings(agentDir, appDir);
	return () => {
		model.server.closeAllConnections();
		model.server.close();
		fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
	};
}

export const room = (name: string): string => agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;
/** Every day at seven, unless `more` says otherwise. */
export const task = (roomId: string, name: string, prompt: string, more: { type?: "cron" | "once" | "interval"; schedule?: string; tellOnlyNew?: boolean } = {}): string => schedules.addPersistentRoomScheduleJob(roomId, { name, type: "cron", schedule: "0 0 7 * * *", prompt, ...more } as any).id;
export const jobOf = (roomId: string, jobId: string) => schedules.listPersistentRoomScheduleJobs(roomId).find(({ id }) => id === jobId)!;

/** Runs a task now, on the day it is. */
export async function run(roomId: string, jobId: string) {
	const { run: made } = createScheduledPromptBackgroundRunPreflight({ roomId, scheduleJobId: jobId, trigger: "manual" });
	await processScheduledPromptBackgroundRunExecutionOnce({ limit: 1 });
	const record = readBackgroundRun(made!.runId);
	assert.equal(record.status, "succeeded", `the run ends well: ${record.reason} ${record.message ?? ""}`);
	return { record, answer: readScheduledPromptBackgroundRunAnswer(record)! };
}

/** As Clear does: the next run begins a new conversation. */
export function clear(roomId: string): void {
	closePersistentAgentThreadForMemento(roomId, agents.getPersistentAgentStatus(roomId).activeThread!.threadId, "cleared");
	writePersistentAgentRuntimeState(roomId, { state: "idle", activeThreadId: null });
}
