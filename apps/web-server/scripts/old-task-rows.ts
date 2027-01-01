// The rows the old specialists left in a room's task ledger, written as the app wrote them. Specialists are gone; the
// checks of what still reads those rows need some. The ledger settles the home folder: import this after setting it.
import fs from "node:fs";
import path from "node:path";
import { taskLedgerRecordPath, type TaskLedgerArtifact, type TaskLedgerOutcome, type TaskLedgerRecord, type TaskLedgerStorageOptions, type TaskLedgerUsage } from "../src/persistent-room-task-ledger.js";
import type { ReviseConflictNotice } from "../src/revise-conflict-notice.js";

function write(record: TaskLedgerRecord, options: TaskLedgerStorageOptions): TaskLedgerRecord {
	const file = taskLedgerRecordPath(record.roomId, record.taskId, options);
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
	return record;
}

/** The row of a task that began. */
export function createTaskLedgerRecord(input: Pick<TaskLedgerRecord, "taskId" | "roomId" | "conversationId" | "templateId" | "templateVersion" | "title" | "iterateParentTaskId">, options: TaskLedgerStorageOptions = {}, now = new Date()): TaskLedgerRecord {
	return write({ schemaVersion: 1, ...input, startedAt: now.toISOString(), outcome: "running" }, options);
}

/** That row once the task ended. */
export function finalizeTaskLedgerRecord(
	roomId: string,
	taskId: string,
	input: { outcome: Exclude<TaskLedgerOutcome, "running">; summary?: string; artifacts?: TaskLedgerArtifact[]; usage?: TaskLedgerUsage; noticed?: boolean; reviseConflicts?: ReviseConflictNotice[] },
	options: TaskLedgerStorageOptions = {},
	now = new Date(),
): TaskLedgerRecord {
	const { noticed, ...ending } = input;
	const row = JSON.parse(fs.readFileSync(taskLedgerRecordPath(roomId, taskId, options), "utf-8")) as TaskLedgerRecord;
	return write({ ...row, ...ending, endedAt: now.toISOString(), ...(noticed ? { awayNoticedAt: now.toISOString() } : {}) }, options);
}
