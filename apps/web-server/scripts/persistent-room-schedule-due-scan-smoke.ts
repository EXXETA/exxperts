import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

function writeJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

function listFilesRecursive(root: string): string[] {
	if (!fs.existsSync(root)) return [];
	const files: string[] = [];
	for (const name of fs.readdirSync(root)) {
		const file = path.join(root, name);
		const stat = fs.statSync(file);
		if (stat.isDirectory()) files.push(...listFilesRecursive(file));
		else files.push(file);
	}
	return files;
}

function readIfExists(file: string): string | null {
	return fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : null;
}

function runtimeThreadFiles(tempAgentsRoot: string, roomId: string): string[] {
	const threadsDir = path.join(tempAgentsRoot, roomId, "runtime", "threads");
	return fs.existsSync(threadsDir) ? fs.readdirSync(threadsDir).filter((name) => name.endsWith(".json")).sort() : [];
}

function countBackgroundRunFiles(tempHome: string): number {
	return listFilesRecursive(path.join(tempHome, ".exxperts", "app", "background-runs", "runs")).filter((file) => path.basename(file) === "run.json").length;
}

function assertNoPromptLeak(value: unknown, promptText: string, label: string): void {
	assert(!JSON.stringify(value).includes(promptText), `${label}: due-scan/run data must not contain prompt text`);
}

function assertRunNoPromptLeak(run: { message?: string; artifacts?: { inputRelPath?: string; outputRelPath?: string; eventRelPath?: string } }, promptText: string, label: string): void {
	assert(!String(run.message ?? "").includes(promptText), `${label}: run message must not contain prompt text`);
	assert(run.artifacts?.inputRelPath === undefined, `${label}: due scan must not write input prompt artifacts`);
	assert(run.artifacts?.outputRelPath === undefined, `${label}: due scan must not write output prompt artifacts`);
}

function localDate(year: number, monthIndex: number, day: number, hour: number, minute = 0): Date {
	return new Date(year, monthIndex, day, hour, minute, 0, 0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-schedule-due-scan-"));
const tempHome = path.join(tmp, "home");
const tempAgentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const tempAgentRuntimeRoot = path.join(tempHome, ".exxperts", "agent");
fs.mkdirSync(tempHome, { recursive: true, mode: 0o700 });
fs.mkdirSync(tempAgentsRoot, { recursive: true, mode: 0o700 });

process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
const smokeAppDir = path.join(tempHome, ".exxperts", "app");
fs.mkdirSync(smokeAppDir, { recursive: true });
fs.writeFileSync(
	path.join(smokeAppDir, "openai-compatible-ai-profile.json"),
	JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "gpt-5.5" }, { modelId: "claude-opus-4.6" }], maintenanceModel: "claude-opus-4.6" }, null, 2),
);
fs.writeFileSync(path.join(smokeAppDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }, null, 2));
process.env.EXXPERTS_CODING_AGENT_DIR = tempAgentRuntimeRoot;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = tempAgentsRoot;

try {
	const { findBackgroundRunByScheduledOccurrence, listBackgroundRuns, readBackgroundRun, createBackgroundRun } = await import("../src/background-runs.js");
	const { buildPersistentRoomBackgroundRunsResponse } = await import("../src/persistent-room-background-run-history.js");
	const { scanPersistentRoomScheduleDueRuns } = await import("../src/persistent-room-schedule-due-scan.js");
	const { writePersistentAgentAiProfileState } = await import("../src/persistent-agent-ai-profile-state.js");
	const {
		addPersistentRoomScheduleJob,
		computePersistentRoomScheduleDueOccurrence,
		persistentRoomScheduleCanRun,
		persistentRoomScheduleStorePath,
		readPersistentRoomScheduleStore,
		updatePersistentRoomScheduleJob,
	} = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const {
		beginPersistentAgentTurn,
		createPersistentAgentFromScaffoldInput,
		finishPersistentAgentTurn,
		getPersistentAgentRuntimeState,
		writePersistentAgentThread,
	} = await import("../src/persistent-agents.js");

	writePersistentAgentAiProfileState("openai-compatible");

	const promptText = "SYNTHETIC_DUE_SCAN_SECRET_PROMPT_DO_NOT_COPY";
	const baseNow = new Date("2026-01-01T00:00:00.000Z");
	const scanNow = new Date("2026-01-01T01:00:00.000Z");
	const createdRoomIds: string[] = [];
	const createdRunIds: string[] = [];
	const threadSnapshots = new Map<string, string>();

	function createRoom(displayName: string): string {
		const created = createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		const roomId = String(created.agent.agentId);
		assert(roomId, `${displayName}: room id should be returned`);
		createdRoomIds.push(roomId);
		return roomId;
	}

	function addSchedule(roomId: string, name: string, options: { type?: "once" | "interval" | "cron"; schedule?: string; enabled?: boolean; now?: Date; prompt?: string } = {}) {
		return addPersistentRoomScheduleJob(roomId, {
			name,
			type: options.type ?? "once",
			schedule: options.schedule ?? "+30m",
			prompt: options.prompt ?? promptText,
			enabled: options.enabled,
			now: options.now ?? baseNow,
		});
	}

	function scanWithStoreUnchanged(roomId: string, input: { now: Date; dryRun?: boolean; limit?: number }, label: string) {
		const storePath = persistentRoomScheduleStorePath(roomId);
		const before = readIfExists(storePath);
		const result = scanPersistentRoomScheduleDueRuns({ roomId, ...input });
		const after = readIfExists(storePath);
		// All a scan writes there is that a one-time task had its turn.
		const plain = (store: string | undefined | null) => String(store ?? "").replace(/\s*"hadTurnAt": ?"[^"]*",?/g, "");
		assert(plain(after) === plain(before), `${label}: due scan must not mutate schedule store`);
		assertNoPromptLeak(result, promptText, `${label}: result`);
		return result;
	}

	function rememberThreads(roomId: string): void {
		threadSnapshots.set(roomId, runtimeThreadFiles(tempAgentsRoot, roomId).join(","));
	}

	function assertNoUnexpectedRuntimeSideEffects(label: string): void {
		for (const roomId of createdRoomIds) {
			const before = threadSnapshots.get(roomId) ?? "";
			const after = runtimeThreadFiles(tempAgentsRoot, roomId).join(",");
			assert(after === before, `${label}: due scan must not create/remove runtime threads for ${roomId}; before=${before} after=${after}`);
		}
		const jsonlFiles = listFilesRecursive(tempHome).filter((file) => file.endsWith(".jsonl"));
		assert(jsonlFiles.length === 0, `${label}: due scan must not create Pi JSONL sessions, found ${jsonlFiles.join(",")}`);
		assert(!fs.existsSync(path.join(tempAgentRuntimeRoot, "auth.json")), `${label}: due scan must not create/read runtime auth state`);
		assert(!fs.existsSync(path.join(tempAgentRuntimeRoot, "models.json")), `${label}: due scan must not create/read runtime model state`);
		assert(!fs.existsSync(path.join(tempHome, ".exxeta")), `${label}: due scan must not create legacy ~/.exxeta state`);
	}

	function rememberRun(runId: string | undefined, label: string): string {
		assert(runId, `${label}: expected run id`);
		createdRunIds.push(runId);
		return runId;
	}

	const onceRoom = createRoom("Due Scan Once Room");
	const onceJob = addSchedule(onceRoom, "once due");
	rememberThreads(onceRoom);
	const onceResult = scanWithStoreUnchanged(onceRoom, { now: scanNow }, "once due");
	assert(onceResult.summary.scanned === 1 && onceResult.summary.enabled === 1, "once due should scan one enabled schedule");
	assert(onceResult.summary.due === 1 && onceResult.summary.created === 1 && onceResult.summary.queued === 1, "once due should create one queued preflight record");
	assert(onceResult.items[0]?.action === "created" && onceResult.items[0]?.dueAt === onceJob.nextRunAt, "once due item should report created due occurrence");
	const onceRunId = rememberRun(onceResult.items[0]?.runId, "once due");
	const onceRun = readBackgroundRun(onceRunId);
	assert(onceRun.source.trigger === "schedule-due", "once due run should persist schedule-due trigger");
	assert(onceRun.source.schedulerJobId === onceJob.id && onceRun.source.dueAt === onceJob.nextRunAt, "once due run should persist schedule id and dueAt");
	assertRunNoPromptLeak(onceRun, promptText, "once due run");

	const duplicateResult = scanWithStoreUnchanged(onceRoom, { now: scanNow }, "duplicate once");
	assert(duplicateResult.summary.created === 0 && duplicateResult.summary.duplicates === 1, "second scan should suppress duplicate once occurrence");
	assert(duplicateResult.items[0]?.action === "duplicate" && duplicateResult.items[0]?.duplicateRunId === onceRunId, "duplicate item should reference original run");
	assert(countBackgroundRunFiles(tempHome) === 1, "duplicate scan must not create a second run");
	{
		// The folder of the runs is gone, as after a move to another computer: the room's own list still knows.
		const runs = path.join(tempHome, ".exxperts", "app", "background-runs"), aside = `${runs}-aside`;
		fs.renameSync(runs, aside);
		const lost = scanWithStoreUnchanged(onceRoom, { now: scanNow }, "lost runs");
		assert(lost.summary.created === 0 && lost.items[0]?.reason === "once_ran_before", `a one-time task doesn't run again without its run's record, got ${JSON.stringify(lost.items)}`);
		fs.rmSync(runs, { recursive: true, force: true });
		fs.renameSync(aside, runs);
	}

	const cancelledDuplicateRoom = createRoom("Due Scan Cancelled Duplicate Room");
	const cancelledDuplicateJob = addSchedule(cancelledDuplicateRoom, "cancelled duplicate");
	rememberThreads(cancelledDuplicateRoom);
	const cancelledDuplicate = createBackgroundRun({
		kind: "scheduled-prompt",
		scope: { kind: "persistent-room", roomId: cancelledDuplicateRoom },
		source: { trigger: "schedule-due", schedulerJobId: cancelledDuplicateJob.id, dueAt: cancelledDuplicateJob.nextRunAt },
		status: "cancelled",
		reason: "synthetic_cancelled_duplicate",
		message: "Synthetic cancelled duplicate occurrence.",
		target: { kind: "none", roomId: cancelledDuplicateRoom },
		warnings: [],
		now: scanNow,
	});
	const cancelledDuplicateResult = scanWithStoreUnchanged(cancelledDuplicateRoom, { now: scanNow }, "cancelled duplicate");
	assert(cancelledDuplicateResult.summary.created === 0 && cancelledDuplicateResult.summary.duplicates === 1, "cancelled existing occurrence should suppress duplicate creation");
	assert(cancelledDuplicateResult.items[0]?.duplicateRunId === cancelledDuplicate.runId, "duplicate lookup should match cancelled occurrences too");

	const futureRoom = createRoom("Due Scan Future Once Room");
	addSchedule(futureRoom, "once future", { schedule: "+2h" });
	rememberThreads(futureRoom);
	const futureCountBefore = countBackgroundRunFiles(tempHome);
	const futureResult = scanWithStoreUnchanged(futureRoom, { now: scanNow }, "once future");
	assert(futureResult.summary.notDue === 1 && futureResult.items[0]?.action === "not_due", "future once schedule should be not_due");
	assert(countBackgroundRunFiles(tempHome) === futureCountBefore, "future once must not create a run");

	const disabledRoom = createRoom("Due Scan Disabled Room");
	addSchedule(disabledRoom, "disabled due", { enabled: false });
	rememberThreads(disabledRoom);
	const disabledCountBefore = countBackgroundRunFiles(tempHome);
	const disabledResult = scanWithStoreUnchanged(disabledRoom, { now: scanNow }, "disabled due");
	assert(disabledResult.summary.enabled === 0 && disabledResult.summary.skipped === 1, "disabled due schedule should be skipped before preflight");
	assert(disabledResult.items[0]?.action === "skipped" && disabledResult.items[0]?.reason === "disabled", "disabled due item should report disabled skip");
	assert(countBackgroundRunFiles(tempHome) === disabledCountBefore, "disabled due must not create a blocked preflight record");

	const dryRunRoom = createRoom("Due Scan Dry Run Room");
	addSchedule(dryRunRoom, "dry run due");
	rememberThreads(dryRunRoom);
	const dryCountBefore = countBackgroundRunFiles(tempHome);
	const dryRunResult = scanWithStoreUnchanged(dryRunRoom, { now: scanNow, dryRun: true }, "dry run");
	assert(dryRunResult.dryRun === true && dryRunResult.summary.due === 1 && dryRunResult.summary.created === 0, "dry-run should detect due schedule without creating a record");
	assert(dryRunResult.items[0]?.action === "dry_run" && dryRunResult.items[0]?.reason === "would_create", "dry-run item should report would_create");
	assert(countBackgroundRunFiles(tempHome) === dryCountBefore, "dry-run must not create background-run records");

	const limitRoom = createRoom("Due Scan Limit Room");
	addSchedule(limitRoom, "limit due one");
	addSchedule(limitRoom, "limit due two");
	addSchedule(limitRoom, "limit due three");
	rememberThreads(limitRoom);
	const limitResult = scanWithStoreUnchanged(limitRoom, { now: scanNow, limit: 1 }, "limit");
	assert(limitResult.limit === 1 && limitResult.summary.due === 3 && limitResult.summary.created === 1, "limit scan should create only one due record");
	assert(limitResult.items.filter((item: any) => item.reason === "limit_reached").length === 2, "limit scan should report remaining due schedules as limit_reached");
	rememberRun(limitResult.items.find((item: any) => item.action === "created")?.runId, "limit created");

	const dailyDueRoom = createRoom("Due Scan Daily Due Room");
	const dailyDueJob = addSchedule(dailyDueRoom, "daily due", { type: "cron", schedule: "0 0 7 * * *", now: localDate(2026, 0, 1, 6) });
	rememberThreads(dailyDueRoom);
	const dailyDueResult = scanWithStoreUnchanged(dailyDueRoom, { now: localDate(2026, 0, 1, 8) }, "daily due");
	assert(dailyDueResult.summary.created === 1 && dailyDueResult.items[0]?.action === "created", "simple daily cron after occurrence should create a run");
	assert(dailyDueResult.items[0]?.type === "cron" && Boolean(dailyDueResult.items[0]?.dueAt), "daily due item should include cron dueAt");
	assert(new Date(String(dailyDueResult.items[0]?.dueAt)).getTime() <= localDate(2026, 0, 1, 8).getTime(), "daily dueAt should be at or before scan now");
	const dailyDueRunId = rememberRun(dailyDueResult.items[0]?.runId, "daily due");
	assert(findBackgroundRunByScheduledOccurrence({ roomId: dailyDueRoom, schedulerJobId: dailyDueJob.id, dueAt: dailyDueResult.items[0]?.dueAt })?.runId === dailyDueRunId, "daily due record should be findable by exact occurrence");

	const dailyAfterCreationRoom = createRoom("Due Scan Daily No Retro Room");
	addSchedule(dailyAfterCreationRoom, "daily no retro", { type: "cron", schedule: "0 0 7 * * *", now: localDate(2026, 0, 1, 8) });
	rememberThreads(dailyAfterCreationRoom);
	const dailyAfterCreationCount = countBackgroundRunFiles(tempHome);
	const dailyAfterCreationResult = scanWithStoreUnchanged(dailyAfterCreationRoom, { now: localDate(2026, 0, 1, 9) }, "daily no retro");
	assert(dailyAfterCreationResult.summary.notDue === 1, "daily scan must not create retrospective dueAt before schedule creation");
	assert(countBackgroundRunFiles(tempHome) === dailyAfterCreationCount, "daily no-retro case must not create a run");

	const dailyFutureRoom = createRoom("Due Scan Daily Future Today Room");
	addSchedule(dailyFutureRoom, "daily future today", { type: "cron", schedule: "0 0 7 * * *", now: localDate(2026, 0, 1, 6) });
	rememberThreads(dailyFutureRoom);
	const dailyFutureCount = countBackgroundRunFiles(tempHome);
	const dailyFutureResult = scanWithStoreUnchanged(dailyFutureRoom, { now: localDate(2026, 0, 1, 6, 30) }, "daily future today");
	assert(dailyFutureResult.summary.notDue === 1, "daily scan before today's first occurrence should be not_due");
	assert(countBackgroundRunFiles(tempHome) === dailyFutureCount, "daily future-today case must not create a run");

	// Weekly: the latest chosen day at its time, in the server's own zone (local dates here), never another day,
	// and, as a daily schedule, never more than a day late. `2026-01-01` is a Thursday, so `2026-01-05` is a Monday.
	const weeklyCreatedAt = localDate(2026, 0, 1, 6);
	const weeklyRows: Array<{ label: string; schedule: string; now: Date; dueAt: Date | null }> = [
		{ label: "a list", schedule: "0 30 8 * * 1,3,5", now: localDate(2026, 0, 8, 7), dueAt: localDate(2026, 0, 7, 8, 30) },
		{ label: "a range", schedule: "0 30 8 * * 1-5", now: localDate(2026, 0, 10, 7), dueAt: localDate(2026, 0, 9, 8, 30) },
		{ label: "a range and a day", schedule: "0 30 8 * * 1-3,5", now: localDate(2026, 0, 8, 7), dueAt: localDate(2026, 0, 7, 8, 30) },
		{ label: "one day", schedule: "0 30 8 * * 3", now: localDate(2026, 0, 7, 12), dueAt: localDate(2026, 0, 7, 8, 30) },
		{ label: "Sunday as 0", schedule: "0 30 8 * * 0", now: localDate(2026, 0, 5, 7), dueAt: localDate(2026, 0, 4, 8, 30) },
		{ label: "Sunday as 7", schedule: "0 30 8 * * 7", now: localDate(2026, 0, 5, 7), dueAt: localDate(2026, 0, 4, 8, 30) },
		{ label: "all seven days as *", schedule: "0 30 8 * * *", now: localDate(2026, 0, 2, 7), dueAt: localDate(2026, 0, 1, 8, 30) },
		{ label: "a time just past on the day", schedule: "0 30 8 * * 1,3,5", now: localDate(2026, 0, 5, 8, 31), dueAt: localDate(2026, 0, 5, 8, 30) },
		{ label: "a time just ahead on the day", schedule: "0 30 8 * * 1,3,5", now: localDate(2026, 0, 5, 8, 29), dueAt: null },
		{ label: "no chosen day since it was made", schedule: "0 30 8 * * 1", now: localDate(2026, 0, 2, 12), dueAt: null },
		// A task whose day was changed to one that passed days ago (an edit keeps createdAt), or one that missed its day by more than a day.
		{ label: "its day more than a day ago", schedule: "0 30 8 * * 2", now: localDate(2026, 0, 8, 12), dueAt: null },
	];
	for (const row of weeklyRows) {
		const room = createRoom(`Due Scan Weekly ${row.label} Room`);
		const job = addSchedule(room, `weekly ${row.label}`, { type: "cron", schedule: row.schedule, now: weeklyCreatedAt });
		rememberThreads(room);
		const result = scanWithStoreUnchanged(room, { now: row.now }, `weekly ${row.label}`);
		if (row.dueAt === null) {
			assert(result.summary.notDue === 1 && result.summary.created === 0, `weekly, ${row.label}: not due, got ${JSON.stringify(result.summary)}`);
			continue;
		}
		assert(result.summary.created === 1 && result.items[0]?.dueAt === row.dueAt.toISOString(), `weekly, ${row.label}: a run due ${row.dueAt.toISOString()}, got ${result.items[0]?.dueAt} ${JSON.stringify(result.summary)}`);
		rememberRun(result.items[0]?.runId, `weekly ${row.label}`);
		assert(findBackgroundRunByScheduledOccurrence({ roomId: room, schedulerJobId: job.id, dueAt: row.dueAt.toISOString() }), `weekly, ${row.label}: the run is findable by its occurrence`);
	}
	// A Monday task changed to Wednesday: a Wednesday that had passed when it was changed is not run late on
	// Thursday; a Wednesday still ahead when it was changed is run.
	for (const edit of [{ label: "after", at: localDate(2026, 0, 8, 7), dueAt: null }, { label: "before", at: localDate(2026, 0, 7, 7), dueAt: localDate(2026, 0, 7, 8, 30) }]) {
		const room = createRoom(`Due Scan Weekly Edited ${edit.label} Room`);
		const job = addSchedule(room, `weekly edited ${edit.label}`, { type: "cron", schedule: "0 30 8 * * 1", now: weeklyCreatedAt });
		updatePersistentRoomScheduleJob(room, { jobId: job.id }, { schedule: "0 30 8 * * 3", now: edit.at });
		const occurrence = computePersistentRoomScheduleDueOccurrence(readPersistentRoomScheduleStore(room).jobs[0], { now: localDate(2026, 0, 8, 7, 30) });
		const dueAt = occurrence.due ? occurrence.dueAt : null;
		assert(dueAt === (edit.dueAt?.toISOString() ?? null), `weekly, changed to Wednesday ${edit.label} its time: due ${edit.dueAt?.toISOString() ?? "never"}, got ${JSON.stringify(occurrence)}`);
	}
	// Renamed through its edit form, which sends the same pattern back, just after its time and before a scan: the day still runs.
	{
		const room = createRoom("Due Scan Weekly Renamed Room");
		const job = addSchedule(room, "weekly renamed", { type: "cron", schedule: "0 30 8 * * 3", now: weeklyCreatedAt });
		updatePersistentRoomScheduleJob(room, { jobId: job.id }, { name: "weekly renamed again", type: "cron", schedule: "0 30 8 * * 3", now: new Date(localDate(2026, 0, 7, 8, 30).getTime() + 1_000) });
		const occurrence = computePersistentRoomScheduleDueOccurrence(readPersistentRoomScheduleStore(room).jobs[0], { now: localDate(2026, 0, 7, 8, 31) });
		assert(occurrence.due && occurrence.dueAt === localDate(2026, 0, 7, 8, 30).toISOString(), `weekly, renamed just after its time: still due, got ${JSON.stringify(occurrence)}`);
	}
	// Switched on after today's time, or moved to a time that has passed: never run at once. Switched on before it, left on, or
	// given the same time again: run as always. (`2026-01-07` is a Wednesday; every row is read at noon.)
	{
		const noon = localDate(2026, 0, 7, 12);
		const at = (hour: number) => localDate(2026, 0, 7, hour);
		const rows: Array<{ label: string; schedule: string; enabled: boolean; change: Parameters<typeof updatePersistentRoomScheduleJob>[2]; dueAt: Date | null }> = [
			{ label: "daily, switched on after its time", schedule: "0 0 9 * * *", enabled: false, change: { enabled: true, now: at(11) }, dueAt: null },
			{ label: "daily, switched on before its time", schedule: "0 0 9 * * *", enabled: false, change: { enabled: true, now: at(8) }, dueAt: at(9) },
			{ label: "daily, on already", schedule: "0 0 9 * * *", enabled: true, change: { enabled: true, now: at(11) }, dueAt: at(9) },
			{ label: "weekly, switched on after its time", schedule: "0 0 9 * * 3", enabled: false, change: { enabled: true, now: at(11) }, dueAt: null },
			{ label: "weekly, switched on before its time", schedule: "0 0 9 * * 3", enabled: false, change: { enabled: true, now: at(8) }, dueAt: at(9) },
			{ label: "daily, moved earlier, to a time that has passed", schedule: "0 0 18 * * *", enabled: true, change: { schedule: "0 0 9 * * *", now: at(11) }, dueAt: null },
			{ label: "daily, moved later than now", schedule: "0 0 9 * * *", enabled: true, change: { schedule: "0 0 18 * * *", now: at(11) }, dueAt: null },
			{ label: "weekly, moved earlier, to a time that has passed", schedule: "0 0 18 * * 3", enabled: true, change: { schedule: "0 0 9 * * 3", now: at(11) }, dueAt: null },
			{ label: "weekly, made daily after its time", schedule: "0 0 9 * * 5", enabled: true, change: { schedule: "0 0 9 * * *", now: at(11) }, dueAt: null },
			{ label: "daily, saved again with its own time", schedule: "0 0 9 * * *", enabled: true, change: { type: "cron", schedule: "0 0 9 * * *", now: at(11) }, dueAt: at(9) },
		];
		for (const row of rows) {
			const room = createRoom(`Due Scan ${row.label} Room`.replace(/,/g, ""));
			const job = addSchedule(room, row.label, { type: "cron", schedule: row.schedule, enabled: row.enabled, now: weeklyCreatedAt });
			updatePersistentRoomScheduleJob(room, { jobId: job.id }, row.change);
			const occurrence = computePersistentRoomScheduleDueOccurrence(readPersistentRoomScheduleStore(room).jobs[0], { now: noon });
			const dueAt = occurrence.due ? occurrence.dueAt : null;
			assert(dueAt === (row.dueAt?.toISOString() ?? null), `${row.label}: due ${row.dueAt?.toISOString() ?? "not yet"}, got ${JSON.stringify(occurrence)}`);
		}
	}
	// Hour by hour over two weeks, Monday, Wednesday and Friday at 08:30 are the only occurrences.
	const weeklyJob = { ...addSchedule(createRoom("Due Scan Weekly Hours Room"), "weekly hours", { type: "cron", schedule: "0 30 8 * * 1,3,5", now: weeklyCreatedAt }) };
	const weeklyOccurrences = new Set<string>();
	for (let hour = 0; hour < 14 * 24; hour += 1) {
		const occurrence = computePersistentRoomScheduleDueOccurrence(weeklyJob, { now: localDate(2026, 0, 4, hour) });
		if (occurrence.due) weeklyOccurrences.add(occurrence.dueAt);
	}
	const expectedOccurrences = [5, 7, 9, 12, 14, 16].map((day) => localDate(2026, 0, day, 8, 30).toISOString());
	assert(JSON.stringify([...weeklyOccurrences].sort()) === JSON.stringify(expectedOccurrences), `weekly runs on its days only, got ${JSON.stringify([...weeklyOccurrences].sort())}`);
	// A clock change that skips 02:30 moves that day's time only: the days before keep 02:30.
	const savedTimeZone = process.env.TZ;
	process.env.TZ = "America/New_York";
	try {
		const clockChangeCreatedAt = new Date("2026-01-01T12:00:00Z");
		const saturdayJob = { ...weeklyJob, schedule: "0 30 2 * * 6", createdAt: clockChangeCreatedAt.toISOString() };
		const saturday = computePersistentRoomScheduleDueOccurrence(saturdayJob, { now: new Date("2026-03-08T07:15:00Z") });
		assert(saturday.due && saturday.dueAt === "2026-03-07T07:30:00.000Z", `weekly over a clock change keeps Saturday's 02:30, got ${JSON.stringify(saturday)}`);
		const dailyJob = { ...weeklyJob, schedule: "0 30 2 * * *", createdAt: clockChangeCreatedAt.toISOString() };
		const daily = computePersistentRoomScheduleDueOccurrence(dailyJob, { now: new Date("2026-03-08T07:00:00Z") });
		assert(daily.due && daily.dueAt === "2026-03-07T07:30:00.000Z", `daily over a clock change keeps the day before's 02:30, got ${JSON.stringify(daily)}`);
	} finally {
		if (savedTimeZone === undefined) delete process.env.TZ;
		else process.env.TZ = savedTimeZone;
	}

	// The page's "can't run" line and its Daily and Weekly reading agree with the due calculation, pattern by pattern.
	const presets = await import("../../web-ui/src/persistent-room-schedule-presets.js");
	const { timingOf, whenOf } = await import("../../web-ui/src/components/scheduled-tasks.js");
	const patterns = ["0 30 8 * * *", "0 30 8 * * 1,3,5", "0 30 8 * * 1-5", "0 30 8 * * 1-3,5", "0 30 8 * * 0", "0 30 8 * * 7", "0 30 8 * * 0-6", "0 30 8 * * 1-7",
		"0 */15 * * * *", "0 0 7 1 * *", "0 0 7 31 * *", "0 0 7 32 * *", "0 0 7 1-7 * 0", "0 0 7 25-31 * 5", "0 0 7 2-8 * 0", "0 0 7 1-7 * *", "0 0 7 1-7 * 1,2", "0 0 7 15 * 1", "0 0 7 1,15 * *", "0 0 7 * 1 *", "0 0 7 * * 1/2", "0 0 7 * * 5-1", "30 0 7 * * *", "0 0-30 7 * * *", "0 0 7,19 * * *", "0 0 7 * * MON"];
	for (const pattern of patterns) {
		const server = persistentRoomScheduleCanRun("cron", pattern);
		assert(presets.scheduleCanRun({ type: "cron", schedule: pattern }) === server, `the page and the server agree whether ${pattern} runs (server: ${server})`);
		if (server) assert(["day", "weekday", "week", "month"].includes(String(whenOf({ type: "cron", schedule: pattern }).repeat)), `${pattern} opens as days and a time`);
	}
	assert(persistentRoomScheduleCanRun("cron", "0 30 8 * * 1-5") && !persistentRoomScheduleCanRun("cron", "0 */15 * * * *"), "the list holds patterns of both kinds");
	const range = whenOf({ type: "cron", schedule: "0 30 8 * * 1-5" });
	assert(range.repeat === "weekday" && range.time === "08:30" && JSON.stringify(range.days) === "[1,2,3,4,5]", `a weekly range opens with its days and time, got ${JSON.stringify(range)}`);
	// A range renamed just after its time, sent as the same days written another way, and sent through the task
	// window's own helpers: the day still runs. A real change of days in the same edit moves the fence.
	{
		const justAfter = new Date(localDate(2026, 0, 7, 8, 30).getTime() + 1_000);
		const scanAt = localDate(2026, 0, 7, 8, 31);
		const wednesday = localDate(2026, 0, 7, 8, 30).toISOString();
		const renamed = (label: string, request: (job: any) => Record<string, unknown>) => {
			const room = createRoom(`Due Scan Weekly Range ${label} Room`);
			const job = addSchedule(room, `weekdays ${label}`, { type: "cron", schedule: "0 30 8 * * 1-5", now: weeklyCreatedAt });
			updatePersistentRoomScheduleJob(room, { jobId: job.id }, { ...request(job), now: justAfter });
			return computePersistentRoomScheduleDueOccurrence(readPersistentRoomScheduleStore(room).jobs[0], { now: scanAt });
		};
		const asList = renamed("as a list", () => ({ name: "weekdays, renamed", type: "cron", schedule: "0 30 8 * * 1,2,3,4,5" }));
		assert(asList.due && asList.dueAt === wednesday, `weekly, a range sent back as a list: still due, got ${JSON.stringify(asList)}`);
		const throughForm = renamed("through the form", (job) => {
			const sent = timingOf(whenOf(job));
			assert(!("problem" in sent), `the task's window sends the range back, got ${JSON.stringify(sent)}`);
			return { name: "weekdays, renamed", prompt: job.prompt, enabled: true, ...sent };
		});
		assert(throughForm.due && throughForm.dueAt === wednesday, `weekly, a range renamed through the task's window: still due, got ${JSON.stringify(throughForm)}`);
		const otherDays = renamed("other days", () => ({ type: "cron", schedule: "0 30 8 * * 1-3" }));
		assert(!otherDays.due, `weekly, a range changed to other days just after its time: not run late, got ${JSON.stringify(otherDays)}`);
	}

	const intervalDueRoom = createRoom("Due Scan Interval Due Room");
	const intervalDueJob = addSchedule(intervalDueRoom, "interval due", { type: "interval", schedule: "1h", now: baseNow });
	rememberThreads(intervalDueRoom);
	const intervalDueResult = scanWithStoreUnchanged(intervalDueRoom, { now: new Date("2026-01-01T03:30:00.000Z") }, "interval due");
	assert(intervalDueResult.summary.created === 1 && intervalDueResult.items[0]?.dueAt === "2026-01-01T03:00:00.000Z", "interval scan should create only latest due occurrence from anchor");
	assert(intervalDueJob.nextRunAt === "2026-01-01T01:00:00.000Z", "interval fixture should preserve first nextRunAt anchor");
	rememberRun(intervalDueResult.items[0]?.runId, "interval due");

	const intervalFutureRoom = createRoom("Due Scan Interval Future Room");
	addSchedule(intervalFutureRoom, "interval future", { type: "interval", schedule: "1h", now: baseNow });
	rememberThreads(intervalFutureRoom);
	const intervalFutureCount = countBackgroundRunFiles(tempHome);
	const intervalFutureResult = scanWithStoreUnchanged(intervalFutureRoom, { now: new Date("2026-01-01T00:30:00.000Z") }, "interval future");
	assert(intervalFutureResult.summary.notDue === 1 && intervalFutureResult.summary.created === 0, "future interval anchor should be not_due");
	assert(countBackgroundRunFiles(tempHome) === intervalFutureCount, "future interval must not create a run");

	const unsupportedCronRoom = createRoom("Due Scan Unsupported Cron Room");
	// Refused when saved; one already on disk (saved before the refusal) is still skipped.
	let refusal: { message?: string; code?: unknown } | null = null;
	try {
		addPersistentRoomScheduleJob(unsupportedCronRoom, { name: "refused cron", type: "cron", schedule: "0 */15 * * * *", prompt: promptText, now: baseNow, refuseUnrunnable: true });
	} catch (error) {
		refusal = error as { message?: string; code?: unknown };
	}
	assert(refusal?.code === "schedule_pattern_cannot_run" && refusal.message === "This pattern can't run yet. Use Daily, Weekly or Monthly, or the Interval type to repeat every few minutes or hours.", `a pattern the server can't run is refused at save, got ${refusal?.message}`);
	assert(readPersistentRoomScheduleStore(unsupportedCronRoom).jobs.length === 0, "a refused pattern is not saved");
	addSchedule(unsupportedCronRoom, "unsupported cron", { type: "cron", schedule: "0 */15 * * * *", now: baseNow });
	rememberThreads(unsupportedCronRoom);
	const unsupportedCount = countBackgroundRunFiles(tempHome);
	const unsupportedResult = scanWithStoreUnchanged(unsupportedCronRoom, { now: scanNow }, "unsupported cron");
	assert(unsupportedResult.summary.unsupported === 1 && unsupportedResult.summary.skipped === 1, "custom cron should be skipped as unsupported");
	assert(unsupportedResult.items[0]?.reason === "unsupported_cron_due_calculation", "unsupported cron item should expose explicit reason");
	assert(countBackgroundRunFiles(tempHome) === unsupportedCount, "unsupported cron must not create a run");

	const lockedRoom = createRoom("Due Scan Locked Deferred Room");
	addSchedule(lockedRoom, "locked due");
	writeJson(path.join(tempHome, ".exxperts", "app", ".room-locks", `${lockedRoom}.json`), {
		surface: "web",
		pid: process.pid,
		connectionId: "synthetic-due-scan-lock",
		host: os.hostname(),
		label: "smoke",
		acquiredAt: Date.now(),
		lastSeen: Date.now(),
	});
	rememberThreads(lockedRoom);
	const lockedResult = scanWithStoreUnchanged(lockedRoom, { now: scanNow }, "locked deferred");
	assert(lockedResult.summary.created === 1 && lockedResult.summary.deferred === 1, "active room lock should create durable deferred preflight record");
	assert(lockedResult.items[0]?.runStatus === "deferred" && lockedResult.items[0]?.reason === "room_in_use", "locked due item should report deferred room_in_use");
	rememberRun(lockedResult.items[0]?.runId, "locked deferred");

	const blockedRoom = createRoom("Due Scan Boundary Blocked Room");
	addSchedule(blockedRoom, "boundary due");
	writePersistentAgentThread(blockedRoom, "due_scan_boundary_0001", {
		state: "standby",
		origin: "checkpoint",
		model: { provider: "openai-compatible", model: "gpt-5.5", label: "GPT-5.5" },
		items: [],
	});
	rememberThreads(blockedRoom);
	const blockedResult = scanWithStoreUnchanged(blockedRoom, { now: scanNow }, "blocked boundary");
	assert(blockedResult.summary.created === 1 && blockedResult.summary.blocked === 1, "prepared runtime boundary should create durable blocked preflight record");
	assert(blockedResult.items[0]?.runStatus === "blocked" && blockedResult.items[0]?.reason === "prepared_runtime_boundary", "blocked boundary item should report prepared_runtime_boundary");
	rememberRun(blockedResult.items[0]?.runId, "blocked boundary");

	const activeTurnRoom = createRoom("Due Scan Active Turn Deferred Room");
	addSchedule(activeTurnRoom, "active turn due");
	writePersistentAgentThread(activeTurnRoom, "due_scan_active_turn_0001", {
		state: "standby",
		origin: "home",
		model: { provider: "openai-compatible", model: "gpt-5.5", label: "GPT-5.5" },
		items: [{ kind: "user", id: "synthetic-user", text: "Synthetic active turn message." }],
	});
	rememberThreads(activeTurnRoom);
	const runningTurn = beginPersistentAgentTurn(activeTurnRoom, "due_scan_active_turn_0001", { turnId: "synthetic-due-scan-turn", connectionId: "synthetic-ws" });
	const activeTurnResult = scanWithStoreUnchanged(activeTurnRoom, { now: scanNow }, "active turn deferred");
	assert(activeTurnResult.summary.created === 1 && activeTurnResult.summary.deferred === 1, "active turn should create durable deferred preflight record");
	assert(activeTurnResult.items[0]?.runStatus === "deferred" && activeTurnResult.items[0]?.reason === "active_turn_in_flight", "active turn item should report active_turn_in_flight");
	finishPersistentAgentTurn(activeTurnRoom, "due_scan_active_turn_0001", { turnId: runningTurn.turnId, terminalReason: "completed" });
	rememberRun(activeTurnResult.items[0]?.runId, "active turn deferred");

	const visibleRuns = listBackgroundRuns({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId: onceRoom }, schedulerJobId: onceJob.id, limit: 10 });
	const history = buildPersistentRoomBackgroundRunsResponse(onceRoom, visibleRuns, { scheduleId: onceJob.id, limit: 10 });
	assert(history.runs.length === 1 && history.runs[0]?.runId === onceRunId, "created due-scan record should be observable through background-run history helpers");
	assert(history.runs[0]?.source?.scheduleId === onceJob.id && history.runs[0]?.source?.dueAt === onceJob.nextRunAt, "history projection should include schedule id and dueAt");

	for (const runId of createdRunIds) {
		const run = readBackgroundRun(runId);
		assertRunNoPromptLeak(run, promptText, `created run ${runId}`);
	}
	assertNoPromptLeak(listBackgroundRuns({ kind: "scheduled-prompt", limit: 100 }), promptText, "all listed runs");

	for (const roomId of createdRoomIds) {
		const store = readPersistentRoomScheduleStore(roomId);
		for (const job of store.jobs) {
			assert(job.lastRunAt === null, `${roomId}/${job.id}: due scan must not set lastRunAt`);
			assert(job.lastStatus === null, `${roomId}/${job.id}: due scan must not set lastStatus`);
			assert(job.lastError === null, `${roomId}/${job.id}: due scan must not set lastError`);
		}
	}

	assert(getPersistentAgentRuntimeState(onceRoom).state === "idle", "queued fresh due scan must not mutate runtime state");
	assertNoUnexpectedRuntimeSideEffects("persistent-room schedule due scan smoke");

	// A start that failed or was killed leaves a run's folder without its record, or with one that cannot be read as a run.
	const runFolder = (runId: string) => path.join(smokeAppDir, "background-runs", "runs", runId);
	const damaged = ["0", "1", "2"].map((digit) => `bg_${digit.repeat(32)}`);
	const wholeRecord = fs.readFileSync(path.join(runFolder(onceRunId), "run.json"), "utf-8");
	for (const runId of damaged) fs.mkdirSync(runFolder(runId), { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(runFolder(damaged[1]), "run.json"), wholeRecord.slice(0, Math.floor(wholeRecord.length / 2)));
	fs.writeFileSync(path.join(runFolder(damaged[2]), "run.json"), JSON.stringify({ nonsense: true }));
	const warned: string[] = [];
	const realWarn = console.warn;
	console.warn = (...parts: unknown[]) => { warned.push(parts.map(String).join(" ")); };
	try {
		for (const name of ["First", "Second"]) {
			const room = createRoom(`Due Scan Past Damage ${name} Room`);
			addSchedule(room, "past damage");
			const ran = scanPersistentRoomScheduleDueRuns({ roomId: room, now: scanNow });
			assert(ran.summary.created === 1, `${name} room: a due task should run past damaged runs, got ${JSON.stringify(ran.summary)}`);
			const again = scanPersistentRoomScheduleDueRuns({ roomId: room, now: scanNow });
			assert(again.summary.created === 0 && again.summary.duplicates === 1, `${name} room: the same due time should still run once, got ${JSON.stringify(again.summary)}`);
		}
		assert(listBackgroundRuns({ limit: 1000 }).some((run) => run.runId === onceRunId), "the runs should still be listed past damaged ones");
	} finally {
		console.warn = realWarn;
	}
	for (const runId of damaged) assert(warned.filter((line) => line.includes(runId)).length === 1, `the log should name ${runId} once, got ${JSON.stringify(warned)}`);

	// A run whose record was lost after its prompt was sent has spent already: its one-shot task does not run again.
	const spentRoom = createRoom("Due Scan Spent Room");
	addSchedule(spentRoom, "spent once");
	const spentRunId = String(scanPersistentRoomScheduleDueRuns({ roomId: spentRoom, now: scanNow }).items[0]?.runId);
	const { writeScheduledPromptBackgroundRunInputArtifact } = await import("../src/scheduled-prompt-background-artifacts.js");
	writeScheduledPromptBackgroundRunInputArtifact({ run: readBackgroundRun(spentRunId), prompt: promptText });
	for (const left of ["", null]) {
		if (left === null) fs.rmSync(path.join(runFolder(spentRunId), "run.json"));
		else fs.writeFileSync(path.join(runFolder(spentRunId), "run.json"), left);
		const spentAgain = scanPersistentRoomScheduleDueRuns({ roomId: spentRoom, now: scanNow });
		assert(spentAgain.summary.created === 0 && spentAgain.items[0]?.duplicateRunId === spentRunId, `a one-shot task that already ran must not run again, got ${JSON.stringify(spentAgain.summary)}`);
	}

	// A run the disk refuses to read may be the one for this very due time: the task waits for the next look and never runs twice.
	if (process.platform !== "win32" && process.getuid?.() !== 0) {
		const record = path.join(runFolder(onceRunId), "run.json");
		fs.chmodSync(record, 0o000);
		try {
			let refused = false;
			try {
				refused = scanPersistentRoomScheduleDueRuns({ roomId: onceRoom, now: scanNow }).summary.created === 0;
			} catch {
				refused = true;
			}
			assert(refused, "a due time whose run cannot be read right now must not run again");
		} finally {
			fs.chmodSync(record, 0o600);
		}
	}

	// A run its plan's limit stopped runs once more, a minute after the limit ends, and only then: not twice, not for a task
	// switched off, not after a newer run or half a day, not one that had done more than read, and never after the second try. A restart meanwhile loses nothing.
	{
		const { forgetTasksAfterLimits, noteRunFailed, runTasksAfterLimits } = await import("../src/tasks-after-limit.js");
		const { stillRunsAgainAt } = await import("../src/run-after-limit.js");
		const { createScheduledPromptBackgroundRunPreflight } = await import("../src/scheduled-prompt-runs.js");
		const { BackgroundRunTakenError } = await import("../src/background-runs.js");
		const resets = new Date(scanNow.getTime() + 2 * 3600_000), after = (ms: number) => new Date(resets.getTime() + ms), MINUTE = 60_000;
		const stopped = (name: string, { enabled = true, trigger = "schedule-due" as "schedule-due" | "manual" | "system", ago = 0, underWay = false } = {}) => {
			const roomId = createRoom(name), job = addSchedule(roomId, name, { type: "cron", schedule: "0 0 3 * * *", enabled });
			const run = createBackgroundRun({
				kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, source: { trigger, schedulerJobId: job.id, dueAt: scanNow.toISOString() }, status: "failed", reason: "ai_did_not_answer",
				error: { code: "ai_did_not_answer", message: "Limit.", ai: { cause: "quota", provider: "anthropic", model: "synthetic", said: "Limit.", ...(underWay ? { underWay: true } : {}), quotaWay: { kind: "sign-in", provider: "Claude", resetsAt: new Date(resets.getTime() - ago).toISOString() } } },
				now: scanNow,
			});
			createdRunIds.push(run.runId);
			return { roomId, job, run };
		};
		const once = stopped("Limit Room"), newer = stopped("Limit Newer Room");
		stopped("Limit Off Room", { enabled: false });
		stopped("Limit Second Try Room", { trigger: "system" });
		stopped("Limit By Hand Room", { trigger: "manual" });
		stopped("Limit Half Way Room", { underWay: true });
		stopped("Limit Long Past Room", { ago: 13 * 3600_000 });
		createBackgroundRun({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId: newer.roomId }, source: { trigger: "manual", schedulerJobId: newer.job.id }, status: "succeeded", now: new Date(scanNow.getTime() + MINUTE) });
		forgetTasksAfterLimits();
		assert(runTasksAfterLimits(after(0)).length === 0, "a task doesn't run again before its limit has ended");
		forgetTasksAfterLimits();
		const again = runTasksAfterLimits(after(MINUTE));
		assert(again.length === 1 && again[0]!.source.schedulerJobId === once.job.id && again[0]!.source.trigger === "system" && again[0]!.status === "queued", `one task runs again by itself, got ${JSON.stringify(again.map((run) => [run.source.schedulerJobId, run.status, run.reason]))}`);
		assert(runTasksAfterLimits(after(2 * MINUTE)).length === 0, "and only once");
		forgetTasksAfterLimits();
		assert(runTasksAfterLimits(after(3 * MINUTE)).length === 0, "also after a restart");
		const later = stopped("Limit Told Room");
		noteRunFailed(later.run);
		assert(runTasksAfterLimits(after(MINUTE)).length === 1, "a run that fails while exxperts runs is told, not looked for");

		// A second copy of the app on the same data has the same failed run in mind, and looks at the same moment.
		const twice = stopped("Limit Two Copies Room");
		const secondTry = { roomId: twice.roomId, scheduleJobId: twice.job.id, trigger: "system" as const, dueAt: scanNow.toISOString(), now: after(MINUTE) };
		createdRunIds.push(createScheduledPromptBackgroundRunPreflight(secondTry).run.runId);
		let refused: unknown;
		try { createScheduledPromptBackgroundRunPreflight(secondTry); } catch (error) { refused = error; }
		assert(refused instanceof BackgroundRunTakenError, "the second try of a due time is made once, whichever copy comes first");

		// A look that fails, the disk full say, is made up for by the next one.
		const unlucky = stopped("Limit Full Disk Room");
		noteRunFailed(unlucky.run);
		const mkdir = fs.mkdirSync;
		fs.mkdirSync = ((...args: Parameters<typeof mkdir>) => { if (String(args[0]).includes("bg_")) throw Object.assign(new Error("no space left"), { code: "ENOSPC" }); return mkdir(...args); }) as typeof mkdir;
		syncBuiltinESMExports();
		try {
			assert(runTasksAfterLimits(after(MINUTE)).length === 0, "nothing can be written");
		} finally {
			fs.mkdirSync = mkdir;
			syncBuiltinESMExports();
		}
		assert(runTasksAfterLimits(after(2 * MINUTE)).length === 1, "it runs again at the next look");

		// What the page says of it: when it runs again, and nothing of the sort once it is too late for that.
		assert(stillRunsAgainAt(once.run, after(MINUTE).getTime()) !== null && stillRunsAgainAt(once.run, after(13 * 3600_000).getTime()) === null, "the page stops saying that it runs again");
	}

	console.log("persistent-room schedule due-scan smoke passed");
} finally {
	fs.rmSync(tmp, { recursive: true, force: true });
}
