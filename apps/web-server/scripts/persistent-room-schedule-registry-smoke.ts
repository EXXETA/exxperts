import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function expectThrow(fn: () => unknown, label: string): void {
	try {
		fn();
	} catch {
		return;
	}
	throw new Error(`${label}: expected failure`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-schedule-registry-"));
const tempHome = path.join(tmp, "home");
const agentId = "schedule-smoke-room";
fs.mkdirSync(tempHome, { recursive: true, mode: 0o700 });

process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(tempHome, ".exxperts", "agent");
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(tempHome, ".exxperts", "app", "personalized-agents");

try {
	const scheduleModule = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const {
		addPersistentRoomScheduleJob,
		listPersistentRoomScheduleJobs,
		parsePersistentRoomSchedule,
		persistentRoomScheduleRootPath,
		persistentRoomScheduleStorePath,
		readPersistentRoomScheduleStore,
		removePersistentRoomScheduleJob,
		setPersistentRoomScheduleJobEnabled,
		updatePersistentRoomScheduleJob,
	} = scheduleModule;

	const expectedRoot = path.join(tempHome, ".exxperts", "app", "persistent-room-schedules");
	const expectedStorePath = path.join(expectedRoot, agentId, "schedules.json");
	assert(persistentRoomScheduleRootPath() === expectedRoot, "schedule root should live under temp ~/.exxperts/app");
	assert(persistentRoomScheduleStorePath(agentId) === expectedStorePath, "store path should use room-scoped schedule registry path");
	assert(path.resolve(expectedStorePath).startsWith(path.resolve(expectedRoot) + path.sep), "store path must be contained by schedule root");
	expectThrow(() => persistentRoomScheduleStorePath("../escape"), "path traversal room id");
	expectThrow(() => persistentRoomScheduleStorePath("room/escape"), "slash room id");
	expectThrow(() => persistentRoomScheduleStorePath("Uppercase"), "unsafe room id");

	assert(listPersistentRoomScheduleJobs(agentId).length === 0, "empty room should list no schedule jobs");
	assert(!fs.existsSync(expectedStorePath), "empty read should not create a schedule store file");

	const now = new Date("2026-01-01T00:00:00.000Z");
	const once = addPersistentRoomScheduleJob(agentId, {
		name: "once job",
		type: "once",
		schedule: "+30m",
		prompt: "Run one-shot work",
		now,
	});
	assert(once.id.startsWith("sched_"), "job id should use sched_ prefix");
	assert(once.type === "once", "once job type should be once");
	assert(once.nextRunAt === "2026-01-01T00:30:00.000Z", "once nextRunAt should be derived from relative time");
	assert(once.lastRunAt === null && once.lastStatus === null && once.lastError === null, "new job should not pretend execution occurred");

	const interval = addPersistentRoomScheduleJob(agentId, {
		name: "interval job",
		schedule: "every hour",
		prompt: "Run interval work",
		now,
	});
	assert(interval.type === "interval", "every hour should infer interval type");
	assert(interval.schedule === "1h", "interval schedule should be canonicalized");
	assert(interval.nextRunAt === "2026-01-01T01:00:00.000Z", "interval nextRunAt should be management-only derived metadata");

	const cron = addPersistentRoomScheduleJob(agentId, {
		name: "cron job",
		type: "cron",
		schedule: "0 0 7 * * *",
		prompt: "Run cron work",
		now,
	});
	assert(cron.type === "cron", "cron job type should be cron");
	assert(cron.nextRunAt === null, "cron nextRunAt should remain null in dependency-free S1 validation");

	assert(fs.existsSync(expectedStorePath), "schedule store file should be written after add");
	const storedJson = JSON.parse(fs.readFileSync(expectedStorePath, "utf-8"));
	assert(storedJson.roomId === agentId, "store should persist room id");
	assert(storedJson.jobs.length === 3, "store should persist added jobs");

	const durable = readPersistentRoomScheduleStore(agentId);
	assert(durable.jobs.length === 3, "durable store should round-trip jobs after reload/read");
	assert(durable.jobs.map((job: any) => job.name).join(",") === "once job,interval job,cron job", "durable jobs should preserve names/order");

	const updated = updatePersistentRoomScheduleJob(agentId, { jobId: once.id }, {
		name: "updated once",
		prompt: "Updated prompt",
		type: "interval",
		schedule: "2h",
		enabled: false,
		now,
	});
	assert(updated.name === "updated once", "update should change name");
	assert(updated.prompt === "Updated prompt", "update should change prompt");
	assert(updated.type === "interval" && updated.schedule === "2h", "update should change type/schedule");
	assert(updated.enabled === false, "update should change enabled state");

	const disabled = setPersistentRoomScheduleJobEnabled(agentId, { name: "interval job" }, false, { now });
	assert(disabled.enabled === false, "disable by name should work");
	const enabled = setPersistentRoomScheduleJobEnabled(agentId, { jobId: disabled.id }, true, { now });
	assert(enabled.enabled === true, "enable by id should work");

	const removed = removePersistentRoomScheduleJob(agentId, { jobId: cron.id });
	assert(removed.id === cron.id, "remove by id should return removed job");
	assert(listPersistentRoomScheduleJobs(agentId).length === 2, "remove should persistently delete one job");

	expectThrow(() => addPersistentRoomScheduleJob(agentId, { type: "interval", schedule: "not an interval", prompt: "bad", now }), "invalid interval");
	expectThrow(() => parsePersistentRoomSchedule("0 99 7 * * *", "cron", { now }), "invalid cron field");
	expectThrow(() => parsePersistentRoomSchedule("2000-01-01T00:00:00.000Z", "once", { now }), "past once schedule");

	// Each Create a room carried out is kept apart from its tasks, by who sent it. Each row reports on its own.
	const failed: string[] = [];
	const row = (name: string, check: () => void) => {
		try {
			check();
			console.log(`  ok  ${name}`);
		} catch (error) {
			failed.push(`${name}: ${error instanceof Error ? error.message : error}`);
		}
	};
	row("a Create sent again by another person, or one a shared server can't name, is a new Create's", () => {
		const recorded = "schedule-record-room";
		const ann = { person: "ann", space: "team" }, bob = { person: "bob", space: "team" };
		const create = (requestId: string, sender: "local" | "unknown" | { person: string; space: string }, at = now) => addPersistentRoomScheduleJob(recorded, { name: "recorded", type: "once", schedule: "+30m", prompt: "Look it up.", now: at, requestId, sender });
		const first = create("req-a", ann);
		assert(create("req-a", ann).id === first.id, "the same Create again from the same person gets the task it made");
		const unknown = create("req-never-seen", bob), other = create("req-a", bob);
		assert(other.id !== first.id, "another person's Create with the same id is not a replay");
		assert(JSON.stringify(Object.keys(other).sort()) === JSON.stringify(Object.keys(unknown).sort()) && other.name === unknown.name && other.enabled === unknown.enabled, `another person with the same id gets what an unknown id gets, got ${JSON.stringify(other)}`);
		assert(create("req-a", "unknown").id !== first.id, "a person a shared server can't name gets no replay");
		removePersistentRoomScheduleJob(recorded, { jobId: first.id });
		let gone: unknown;
		try {
			create("req-a", ann);
		} catch (error) {
			gone = error;
		}
		assert((gone as { code?: unknown } | undefined)?.code === scheduleModule.SCHEDULE_CREATED_THEN_GONE_CODE, `the same Create again after its task was moved or deleted makes none, got ${gone ?? "a task"}`);
		assert(listPersistentRoomScheduleJobs(recorded).every((job) => job.id !== first.id) && listPersistentRoomScheduleJobs(recorded).length === 3, "and nothing more is made");
	});

	row("a Create's record is kept 30 days", () => {
		const aged = "schedule-record-aged";
		const old = addPersistentRoomScheduleJob(aged, { name: "old", type: "once", schedule: "+30m", prompt: "Look it up.", now, requestId: "req-old", sender: "local" });
		removePersistentRoomScheduleJob(aged, { jobId: old.id });
		const month = new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000);
		addPersistentRoomScheduleJob(aged, { name: "new", type: "once", schedule: "+30m", prompt: "Look it up.", now: month, requestId: "req-fresh", sender: "local" });
		const agedRecords = (readPersistentRoomScheduleStore(aged).creates ?? []).map((record) => record.requestId);
		assert(JSON.stringify(agedRecords) === JSON.stringify(["req-fresh"]), `a record older than 30 days is gone, the new one kept, got ${JSON.stringify(agedRecords)}`);
	});

	row("a burst past the cap drops only records older than a day, so a lost Create from inside the day still finds its own", () => {
		const busy = "schedule-record-burst";
		for (let n = 0; n < 5; n += 1) addPersistentRoomScheduleJob(busy, { name: `older ${n}`, type: "once", schedule: "+30m", prompt: "Look it up.", now: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000), requestId: `req-older-${n}`, sender: "local" });
		const lost = addPersistentRoomScheduleJob(busy, { name: "lost", type: "once", schedule: "+30m", prompt: "Look it up.", now, requestId: "req-lost", sender: "local" });
		removePersistentRoomScheduleJob(busy, { jobId: lost.id });
		for (let n = 0; n < 520; n += 1) addPersistentRoomScheduleJob(busy, { name: `burst ${n}`, type: "once", schedule: "+30m", prompt: "Look it up.", now: new Date(now.getTime() + n * 1000), requestId: `req-burst-${n}`, sender: "local" });
		const burstRecords = readPersistentRoomScheduleStore(busy).creates ?? [];
		assert(burstRecords.length === 521 && burstRecords.every((record) => !record.requestId.startsWith("req-older")), `past the cap, only records older than a day go, got ${burstRecords.length}`);
		let stillGone: unknown;
		try {
			addPersistentRoomScheduleJob(busy, { name: "lost", type: "once", schedule: "+30m", prompt: "Look it up.", now: new Date(now.getTime() + 2 * 60 * 60 * 1000), requestId: "req-lost", sender: "local" });
		} catch (error) {
			stillGone = error;
		}
		assert((stillGone as { code?: unknown } | undefined)?.code === scheduleModule.SCHEDULE_CREATED_THEN_GONE_CODE, `a lost Create from inside the day still finds its record after a burst, got ${stillGone ?? "a task"}`);
	});
	if (failed.length) throw new Error(`a Create's record: ${failed.length} failed: ${failed.join("; ")}`);

	const escapedOutside = path.join(tempHome, ".exxperts", "app", "escape");
	assert(!fs.existsSync(escapedOutside), "unsafe room id must not create escaped schedule paths");

	console.log("persistent-room schedule registry smoke passed");
} finally {
	fs.rmSync(tmp, { recursive: true, force: true });
}
