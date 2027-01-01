import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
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

function readText(file: string): string {
	return fs.readFileSync(file, "utf-8");
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const require = createRequire(import.meta.url);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-scheduled-execution-"));
const tempHome = path.join(tmp, "home");
const tempAgentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const tempAgentRuntimeRoot = path.join(tempHome, ".exxperts", "agent");
const authJsonPath = path.join(tempAgentRuntimeRoot, "auth.json");
const modelsJsonPath = path.join(tempAgentRuntimeRoot, "models.json");
fs.mkdirSync(tempHome, { recursive: true, mode: 0o700 });
fs.mkdirSync(tempAgentsRoot, { recursive: true, mode: 0o700 });
fs.mkdirSync(tempAgentRuntimeRoot, { recursive: true, mode: 0o700 });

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
process.env.EXXETA_HOME = repoRoot;

const roomLock = require(path.join(repoRoot, "bin", "lib", "room-lock.cjs")) as {
	tryAcquire: (agentId: string, owner: Record<string, unknown>) => { ok: boolean; heldBy?: { surface?: string } };
	release: (agentId: string, owner: Record<string, unknown>) => void;
};

try {
	// What the app's check at start records on a Windows computer without the box, as on GitHub's Windows machines; without it each run waits for that check.
	if (process.platform === "win32") (await import("../src/room-box/box-available.js")).noteWindowsBoxState("off");
	const backgroundRuns = await import("../src/background-runs.js");
	const {
		listBackgroundRuns,
		readBackgroundRun,
		updateBackgroundRunStatus,
	} = backgroundRuns;
	const { buildPersistentRoomBackgroundRunsResponse } = await import("../src/persistent-room-background-run-history.js");
	const { createScheduledPromptBackgroundRunPreflight } = await import("../src/scheduled-prompt-runs.js");
	const {
		processScheduledPromptBackgroundRunExecutionOnce,
	} = await import("../src/scheduled-prompt-background-execution.js");
	const artifacts = await import("../src/scheduled-prompt-background-artifacts.js");
	const {
		inspectScheduledPromptBackgroundRunIdempotency,
		scheduledPromptBackgroundRunHasInputArtifact,
		scheduledPromptBackgroundRunHasOutputArtifact,
	} = artifacts;
	const executionAdapter = await import("../src/persistent-room-background-execution.js");
	const {
		persistentRoomBackgroundSessionToolNames,
		scheduledPromptBackgroundAssistantItemId,
		scheduledPromptBackgroundThreadId,
		scheduledPromptBackgroundUserItemId,
	} = executionAdapter;
	const { getPersistentRoomToolPolicy } = await import("../src/persistent-room-tool-policy.js");
	const backgroundAllowlist = persistentRoomBackgroundSessionToolNames(getPersistentRoomToolPolicy("bg-allowlist-smoke", { workspaceToolsEnabled: true, workspaceToolNames: ["read", "ls", "find", "grep", "write", "edit"] }).allowedToolNames);
	assert(!backgroundAllowlist.includes("read_file") && !backgroundAllowlist.includes("search_file"), "background allowlist must not carry shelf tool names that are never registered there");
	assert(backgroundAllowlist.includes("mcp"), "background allowlist keeps the mcp proxy, which the room-scoped extension registers");
	assert(backgroundAllowlist.includes("web_search") && backgroundAllowlist.includes("fetch_url") && backgroundAllowlist.includes("read"), "background allowlist keeps web research and workspace tools");
	const { appendUsage, loadUsage } = await import("../src/usage-log.js");
	const { writePersistentAgentAiProfileState } = await import("../src/persistent-agent-ai-profile-state.js");
	const scheduleModule = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const {
		addPersistentRoomScheduleJob,
		removePersistentRoomScheduleJob,
		updatePersistentRoomScheduleJob,
	} = scheduleModule;
	const persistentAgents = await import("../src/persistent-agents.js");
	const {
		beginPersistentAgentTurn,
		createPersistentAgentFromScaffoldInput,
		createPersistentAgentPiSessionJsonlThreadRuntime,
		finishPersistentAgentTurn,
		getPersistentAgentRuntimeState,
		getPersistentAgentThread,
		writePersistentAgentThread,
	} = persistentAgents;

	writePersistentAgentAiProfileState("openai-compatible");
	writeJson(modelsJsonPath, {
		providers: {
			"openai-compatible": {
				name: "Synthetic Gateway",
				baseUrl: "https://synthetic.invalid/v1",
				api: "openai-completions",
				models: [
					{ id: "gpt-5.5", name: "GPT 5.5" },
					{ id: "claude-opus-4.6", name: "Claude Opus 4.6" },
				],
			},
		},
	});
	writeJson(authJsonPath, { "openai-compatible": { type: "api_key", key: "synthetic-key" } });

	const baseNow = new Date("2026-01-01T00:00:00.000Z");
	const dueNow = new Date("2026-01-01T01:00:00.000Z");
	const promptText = "SCHEDULED_EXECUTION_SECRET_PROMPT_DO_NOT_LEAK";
	const modelA = { provider: "openai-compatible", model: "gpt-5.5", label: "GPT 5.5" };
	const fakeCalls = new Map<string, number>();
	const slowHeartbeatChecked = new Set<string>();
	const foregroundBlockedChecked = new Set<string>();
	const failRuns = new Set<string>();
	const slowRuns = new Set<string>();
	// Runs whose fake turn waits until it is ended, then fails with the end's reason, as the real turn does.
	const endlessRuns = new Set<string>();
	const longRuns = new Set<string>();
	const signals = new Map<string, AbortSignal>();

	function createRoom(displayName: string): string {
		const created = createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		const roomId = String(created.agent.agentId);
		assert(roomId, `${displayName}: room id should be returned`);
		return roomId;
	}

	function addSchedule(roomId: string, name: string, options: { prompt?: string; enabled?: boolean; now?: Date } = {}) {
		return addPersistentRoomScheduleJob(roomId, {
			name,
			type: "once",
			schedule: "+30m",
			prompt: options.prompt ?? promptText,
			enabled: options.enabled,
			now: options.now ?? baseNow,
		});
	}

	function preflight(roomId: string, scheduleJobId: string, dueAt: string) {
		return createScheduledPromptBackgroundRunPreflight({ roomId, scheduleJobId, dueAt, now: baseNow }).run;
	}

	function artifactFile(relPath: string): string {
		return path.join(tempHome, ".exxperts", "app", "background-runs", relPath);
	}

	function assertRunNoPromptLeak(run: unknown, label: string): void {
		assert(!JSON.stringify(run).includes(promptText), `${label}: public run data must not include prompt text`);
	}

	function cancelRun(runId: string): void {
		updateBackgroundRunStatus(runId, "cancelled", { reason: "smoke_done", now: new Date() });
	}

	const fakeExecute = async (input: any) => {
		const runId = String(input.executionId);
		fakeCalls.set(runId, (fakeCalls.get(runId) ?? 0) + 1);
		const webOwner = { surface: "web", connectionId: `smoke-web-${runId}`, pid: process.pid, label: "smoke foreground" };
		const foregroundAcquire = roomLock.tryAcquire(input.roomId, webOwner);
		assert(!foregroundAcquire.ok && foregroundAcquire.heldBy?.surface === "scheduler", `${runId}: scheduler lock should block simulated foreground entry`);
		foregroundBlockedChecked.add(runId);

		if (slowRuns.has(runId)) {
			await sleep(80);
			const running = readBackgroundRun(runId);
			assert(running.lease?.heartbeatAt, `${runId}: slow fake execution should observe lease heartbeat`);
			slowHeartbeatChecked.add(runId);
		}
		if (failRuns.has(runId)) throw new Error("synthetic fake execution failure");
		if (endlessRuns.has(runId)) {
			await new Promise((_resolve, reject) => input.signal.addEventListener("abort", () => reject(input.signal.reason), { once: true }));
		}
		signals.set(runId, input.signal);
		if (longRuns.has(runId)) await sleep(300);

		const model = input.target.model;
		assert(model?.provider && model?.model, `${runId}: fake execution requires target model`);
		let threadId: string;
		let targetKind: "fresh-thread" | "resume-thread";
		if (input.target.kind === "fresh-thread") {
			threadId = scheduledPromptBackgroundThreadId(runId);
			targetKind = "fresh-thread";
			const existing = getPersistentAgentThread(input.roomId, threadId);
			if (!existing) {
				writePersistentAgentThread(input.roomId, threadId, { state: "standby", origin: "home", model, items: [] }, {
					createRuntime: ({ instance, threadId: createdThreadId, model: createdModel }: any) => createPersistentAgentPiSessionJsonlThreadRuntime({
						agentId: instance.agentId,
						threadId: createdThreadId,
						model: createdModel,
						cwd: repoRoot,
					}),
				});
			}
		} else {
			threadId = String(input.target.threadId ?? "");
			targetKind = "resume-thread";
			const thread = getPersistentAgentThread(input.roomId, threadId);
			assert(thread, `${runId}: resume fake execution should find existing thread`);
			assert(thread.model.provider === model.provider && thread.model.model === model.model, `${runId}: resume fake execution must preserve model lock`);
		}

		let activeTurnId: string | undefined;
		try {
			const current = getPersistentAgentThread(input.roomId, threadId)!;
			writePersistentAgentThread(input.roomId, threadId, {
				state: current.state === "active" ? "active" : "standby",
				origin: current.origin,
				model: current.model,
				items: [...current.items, { kind: "user", id: scheduledPromptBackgroundUserItemId(runId), text: input.prompt }],
			});
			const turn = beginPersistentAgentTurn(input.roomId, threadId, { turnId: `fake_${runId}`, connectionId: `fake:${runId}` });
			activeTurnId = turn.turnId;
			const beforeAssistant = getPersistentAgentThread(input.roomId, threadId)!;
			const assistantText = `synthetic assistant output for ${runId}`;
			const write = writePersistentAgentThread(input.roomId, threadId, {
				state: "standby",
				origin: beforeAssistant.origin,
				model: beforeAssistant.model,
				items: [...beforeAssistant.items, { kind: "assistant", id: scheduledPromptBackgroundAssistantItemId(runId), text: assistantText, streaming: false }],
			});
			return {
				roomId: input.roomId,
				threadId,
				targetKind,
				model,
				assistantText,
				usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cost: 0.01 },
				items: { userItemId: scheduledPromptBackgroundUserItemId(runId), assistantItemId: scheduledPromptBackgroundAssistantItemId(runId) },
				thread: write.thread,
			};
		} finally {
			if (activeTurnId) finishPersistentAgentTurn(input.roomId, threadId, { turnId: activeTurnId, terminalReason: "completed" });
		}
	};

	async function processOne(label: string, options: Record<string, unknown> = {}) {
		const summary = await processScheduledPromptBackgroundRunExecutionOnce({
			workerId: `scheduler-execution:smoke:${label}`,
			now: dueNow,
			limit: 1,
			leaseMs: 1_000,
			heartbeatMs: 10,
			executePrompt: fakeExecute as any,
			...options,
		});
		assertRunNoPromptLeak(summary, `${label} summary`);
		return summary;
	}

	const freshRoom = createRoom("Execution Fresh Room");
	const freshJob = addSchedule(freshRoom, "fresh job");
	const freshRun = preflight(freshRoom, freshJob.id, String(freshJob.nextRunAt));
	const freshSummary = await processOne("fresh");
	assert(freshSummary.processed.some((item: any) => item.runId === freshRun.runId && item.finalStatus === "succeeded"), "fresh run should succeed");
	assert(fakeCalls.get(freshRun.runId) === 1, "fresh run should execute exactly once");
	const freshAfter = readBackgroundRun(freshRun.runId);
	assert(freshAfter.status === "succeeded" && freshAfter.reason === "completed", "fresh run record should be succeeded/completed");
	assert(freshAfter.target?.kind === "fresh-thread" && freshAfter.target.threadId === scheduledPromptBackgroundThreadId(freshRun.runId), "fresh run should persist deterministic thread id");
	assert(scheduledPromptBackgroundRunHasInputArtifact(freshAfter), "fresh run should write input artifact");
	assert(scheduledPromptBackgroundRunHasOutputArtifact(freshAfter), "fresh run should write output artifact");
	assert(readText(artifactFile(freshAfter.artifacts!.inputRelPath!)).includes(promptText), "private input artifact should contain prompt text");
	assert(readText(artifactFile(freshAfter.artifacts!.outputRelPath!)).includes("synthetic assistant output"), "private output artifact should contain assistant text");
	const freshThread = getPersistentAgentThread(freshRoom, freshAfter.target!.threadId!)!;
	assert(freshThread.runtime.kind === "pi-session-jsonl", "fresh fake execution should create Pi JSONL runtime thread");
	assert(freshThread.model.provider === "openai-compatible" && freshThread.model.model === "gpt-5.5", "fresh fake execution should use scheduledRoom model");
	assert(freshThread.items.filter((item: any) => item.id === scheduledPromptBackgroundUserItemId(freshRun.runId)).length === 1, "fresh thread should contain one deterministic scheduled user item");
	assert(freshThread.items.filter((item: any) => item.id === scheduledPromptBackgroundAssistantItemId(freshRun.runId)).length === 1, "fresh thread should contain one deterministic scheduled assistant item");
	assert(getPersistentAgentRuntimeState(freshRoom).state === "standby", "fresh room should end in standby");
	assert(foregroundBlockedChecked.has(freshRun.runId), "fresh fake execution should verify scheduler lock blocks foreground");

	const history = buildPersistentRoomBackgroundRunsResponse(freshRoom, listBackgroundRuns({ scope: { kind: "persistent-room", roomId: freshRoom }, limit: 10 }), { limit: 10 });
	const historyText = JSON.stringify(history);
	assert(!historyText.includes(promptText), "public history projection must not include prompt text");
	assert(!historyText.includes("synthetic assistant output"), "public history projection must not include output text");
	assert(!historyText.includes("inputRelPath") && !historyText.includes("outputRelPath"), "public history projection must not expose artifact path fields");
	assert(history.runs[0]?.artifacts?.hasInput === true && history.runs[0]?.artifacts?.hasOutput === true, "public history should expose artifact booleans only");

	const repeatSummary = await processOne("repeat-empty");
	assert(repeatSummary.counts.processed === 0, "succeeded fresh run should not be reprocessed by repeated tick");

	updateBackgroundRunStatus(freshRun.runId, "deferred", { reason: "lease_expired", artifacts: freshAfter.artifacts, target: freshAfter.target, now: new Date("2026-01-01T01:01:00.000Z") });
	const beforeIdempotentCalls = fakeCalls.get(freshRun.runId) ?? 0;
	const idempotentSummary = await processOne("idempotent-recovery", { now: new Date("2026-01-01T01:02:00.000Z") });
	assert(idempotentSummary.processed.some((item: any) => item.runId === freshRun.runId && item.finalStatus === "succeeded" && item.reason === "already_completed"), "idempotency evidence should mark recovered run succeeded without execution");
	assert(fakeCalls.get(freshRun.runId) === beforeIdempotentCalls, "idempotency evidence must avoid duplicate fake execution");
	assert(inspectScheduledPromptBackgroundRunIdempotency({ run: readBackgroundRun(freshRun.runId) }).alreadyCompleted, "idempotency helper should report completed evidence");
	const freshUsageRows = loadUsage().filter((row: any) => row.runId === freshRun.runId);
	assert(freshUsageRows.length === 1 && freshUsageRows[0].kind === "scheduled", "fresh run should bill exactly one scheduled usage row across recovery");

	// Double-billing crash window: a previous attempt that crashed after billing but before the
	// output artifact used to re-execute AND re-bill. The runId-keyed append must skip the
	// duplicate row even when the run genuinely executes again.
	const billedRoom = createRoom("Execution Billed Crash Room");
	const billedJob = addSchedule(billedRoom, "billed crash job");
	const billedRun = preflight(billedRoom, billedJob.id, String(billedJob.nextRunAt));
	appendUsage({ ts: Date.now(), agent: billedRoom, persona: "business", kind: "scheduled", input: 3, output: 2, cacheRead: 0, cacheWrite: 0, cost: 0.005, runId: billedRun.runId });
	const billedSummary = await processOne("billed-crash");
	assert(billedSummary.processed.some((item: any) => item.runId === billedRun.runId && item.finalStatus === "succeeded" && item.reason === "completed"), "billed-crash run should still execute to completion");
	assert(loadUsage().filter((row: any) => row.runId === billedRun.runId).length === 1, "re-executed run must not bill the same occurrence twice");

	const resumeRoom = createRoom("Execution Resume Room");
	const resumeThreadId = "exec_resume_0001";
	writePersistentAgentThread(resumeRoom, resumeThreadId, { state: "standby", origin: "home", model: modelA, items: [{ kind: "user", id: "prior-user", text: "prior message" }] }, {
		createRuntime: ({ instance, threadId, model }: any) => createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: instance.agentId, threadId, model, cwd: repoRoot }),
	});
	const resumeJob = addSchedule(resumeRoom, "resume job");
	const resumeRun = preflight(resumeRoom, resumeJob.id, String(resumeJob.nextRunAt));
	const resumeSummary = await processOne("resume");
	assert(resumeSummary.processed.some((item: any) => item.runId === resumeRun.runId && item.finalStatus === "succeeded"), "resume run should succeed");
	const resumeThread = getPersistentAgentThread(resumeRoom, resumeThreadId)!;
	assert(resumeThread.model.provider === modelA.provider && resumeThread.model.model === modelA.model, "resume run should keep immutable model lock");
	assert(resumeThread.items.some((item: any) => item.id === scheduledPromptBackgroundAssistantItemId(resumeRun.runId)), "resume thread should contain deterministic assistant item");

	const lockedRoom = createRoom("Execution Locked Room");
	const lockedJob = addSchedule(lockedRoom, "locked job");
	const lockFile = path.join(tempHome, ".exxperts", "app", ".room-locks", `${lockedRoom}.json`);
	writeJson(lockFile, { surface: "web", pid: process.pid, connectionId: "synthetic-lock", host: os.hostname(), label: "smoke", acquiredAt: Date.now(), lastSeen: Date.now() });
	const lockedRun = preflight(lockedRoom, lockedJob.id, String(lockedJob.nextRunAt));
	const lockedSummary = await processOne("locked");
	assert(lockedSummary.processed.some((item: any) => item.runId === lockedRun.runId && item.finalStatus === "deferred" && item.reason === "room_in_use"), "active room lock should defer execution");
	assert(!scheduledPromptBackgroundRunHasInputArtifact(readBackgroundRun(lockedRun.runId)), "locked run must not snapshot input before lock/readiness");
	fs.rmSync(lockFile, { force: true });
	cancelRun(lockedRun.runId);

	const activeTurnRoom = createRoom("Execution Active Turn Room");
	const activeThreadId = "exec_active_0001";
	writePersistentAgentThread(activeTurnRoom, activeThreadId, { state: "standby", origin: "home", model: modelA, items: [{ kind: "user", id: "prior", text: "prior" }] });
	const activeTurn = beginPersistentAgentTurn(activeTurnRoom, activeThreadId, { turnId: "smoke_active_turn", connectionId: "smoke" });
	const activeJob = addSchedule(activeTurnRoom, "active job");
	const activeRun = preflight(activeTurnRoom, activeJob.id, String(activeJob.nextRunAt));
	const activeSummary = await processOne("active-turn");
	assert(activeSummary.processed.some((item: any) => item.runId === activeRun.runId && item.finalStatus === "deferred" && item.reason === "active_turn_in_flight"), "active foreground turn should defer execution");
	finishPersistentAgentTurn(activeTurnRoom, activeThreadId, { turnId: activeTurn.turnId, terminalReason: "completed" });
	cancelRun(activeRun.runId);

	const checkpointRoom = createRoom("Execution Checkpoint Room");
	const checkpointJob = addSchedule(checkpointRoom, "checkpoint job");
	const checkpointRun = preflight(checkpointRoom, checkpointJob.id, String(checkpointJob.nextRunAt));
	const checkpointThreadId = "exec_checkpoint_0001";
	writePersistentAgentThread(checkpointRoom, checkpointThreadId, { state: "standby", origin: "checkpoint", model: modelA, items: [] });
	const checkpointSummary = await processOne("checkpoint");
	assert(checkpointSummary.processed.some((item: any) => item.runId === checkpointRun.runId && item.finalStatus === "blocked" && item.reason === "prepared_runtime_boundary"), "empty checkpoint boundary should block execution");
	assert(getPersistentAgentThread(checkpointRoom, checkpointThreadId), "checkpoint boundary must not be retired");
	assert(!scheduledPromptBackgroundRunHasInputArtifact(readBackgroundRun(checkpointRun.runId)), "blocked checkpoint run must not snapshot input");
	// The run waits for the conversation Remember prepared, as the pane says: rechecked while it is empty, run once the person has started it.
	const later = (minutes: number) => new Date(dueNow.getTime() + minutes * 60_000);
	await processOne("checkpoint-still-empty", { now: later(5) });
	assert(readBackgroundRun(checkpointRun.runId).status === "blocked" && fakeCalls.get(checkpointRun.runId) === undefined, "while the prepared conversation is empty, the run still waits and does not run");
	writePersistentAgentThread(checkpointRoom, checkpointThreadId, { state: "standby", origin: "checkpoint", model: modelA, items: [{ kind: "user", id: "first", text: "Good morning." }, { kind: "assistant", id: "first-answer", text: "Good morning.", streaming: false }] });
	const startedSummary = await processOne("checkpoint-started", { now: later(10) });
	const startedRun = readBackgroundRun(checkpointRun.runId);
	assert(startedRun.status === "succeeded" && fakeCalls.get(checkpointRun.runId) === 1 && startedRun.target?.kind === "resume-thread" && startedRun.target.threadId === checkpointThreadId, `once the person started the conversation, the run goes there, late, got ${startedRun.status}/${startedRun.reason} ${JSON.stringify(startedSummary.processed)}`);

	// Only the newest run of a task that met the conversation the room has now comes back: an interval task blocked
	// once per occurrence runs once, not once per occurrence, and a run blocked on an older conversation stays as it was.
	const pileRoom = createRoom("Execution Pile-up Room");
	const pileThreadId = "exec_pile_0001";
	writePersistentAgentThread(pileRoom, pileThreadId, { state: "standby", origin: "checkpoint", model: modelA, items: [] });
	const pileJob = addSchedule(pileRoom, "pile job");
	const pileRuns = ["2026-01-01T00:30:00.000Z", "2026-01-01T00:40:00.000Z", "2026-01-01T00:50:00.000Z"].map((dueAt) => preflight(pileRoom, pileJob.id, dueAt));
	assert(pileRuns.every((run) => readBackgroundRun(run.runId).status === "blocked"), "each occurrence meets the empty prepared conversation");
	const olderRoom = createRoom("Execution Older Conversation Room");
	writePersistentAgentThread(olderRoom, "exec_older_0001", { state: "standby", origin: "checkpoint", model: modelA, items: [] });
	const olderRun = preflight(olderRoom, addSchedule(olderRoom, "older job").id, "2026-01-01T00:30:00.000Z");
	assert(readBackgroundRun(olderRun.runId).status === "blocked", "the run meets the older prepared conversation");
	const started = [{ kind: "user", id: "first", text: "Good morning." }, { kind: "assistant", id: "first-answer", text: "Good morning.", streaming: false }];
	writePersistentAgentThread(pileRoom, pileThreadId, { state: "standby", origin: "checkpoint", model: modelA, items: started });
	writePersistentAgentThread(olderRoom, "exec_older_0002", { state: "standby", origin: "home", model: modelA, items: started });
	persistentAgents.writePersistentAgentRuntimeState(olderRoom, { state: "standby", activeThreadId: "exec_older_0002", model: modelA });
	for (let minute = 20; minute <= 60; minute += 5) await processOne(`pile-${minute}`, { now: later(minute) });
	const pileRan = pileRuns.filter((run) => fakeCalls.has(run.runId));
	assert(pileRan.length === 1 && pileRan[0].runId === pileRuns[2].runId, `the task runs once, its newest run, got ${pileRan.length} run(s): ${pileRuns.map((run) => readBackgroundRun(run.runId).status).join(",")}`);
	assert(pileRuns.slice(0, 2).every((run) => readBackgroundRun(run.runId).status === "blocked" && readBackgroundRun(run.runId).reason === "superseded_by_later_run"), `the older occurrences end, a later run having taken their place, got ${pileRuns.slice(0, 2).map((run) => readBackgroundRun(run.runId).reason).join(",")}`);
	assert(!fakeCalls.has(olderRun.runId) && readBackgroundRun(olderRun.runId).status === "blocked" && readBackgroundRun(olderRun.runId).reason === "prepared_conversation_ended", `a run blocked on an older conversation ends with that, got ${readBackgroundRun(olderRun.runId).status}/${readBackgroundRun(olderRun.runId).reason}`);

	// A second Remember or Forget before the person starts the prepared conversation prepares another: the
	// waiting run follows the room to it, and runs once that one has started.
	const movedRoom = createRoom("Execution Moved Conversation Room");
	writePersistentAgentThread(movedRoom, "exec_moved_0001", { state: "standby", origin: "checkpoint", model: modelA, items: [] });
	const movedRun = preflight(movedRoom, addSchedule(movedRoom, "moved job").id, "2026-01-01T00:30:00.000Z");
	assert(readBackgroundRun(movedRun.runId).status === "blocked" && readBackgroundRun(movedRun.runId).target?.threadId === "exec_moved_0001", "the run meets the first prepared conversation");
	writePersistentAgentThread(movedRoom, "exec_moved_0002", { state: "standby", origin: "checkpoint", model: modelA, items: [] });
	persistentAgents.writePersistentAgentRuntimeState(movedRoom, { state: "standby", activeThreadId: "exec_moved_0002", model: modelA });
	for (let minute = 70; minute <= 80; minute += 5) await processOne(`moved-${minute}`, { now: later(minute) });
	assert(readBackgroundRun(movedRun.runId).status === "blocked" && readBackgroundRun(movedRun.runId).reason === "prepared_runtime_boundary" && !fakeCalls.has(movedRun.runId), `the run waits for the newer prepared conversation, got ${readBackgroundRun(movedRun.runId).status}/${readBackgroundRun(movedRun.runId).reason}`);
	writePersistentAgentThread(movedRoom, "exec_moved_0002", { state: "standby", origin: "checkpoint", model: modelA, items: started });
	for (let minute = 85; minute <= 95; minute += 5) await processOne(`moved-started-${minute}`, { now: later(minute) });
	assert(fakeCalls.get(movedRun.runId) === 1 && readBackgroundRun(movedRun.runId).target?.threadId === "exec_moved_0002", `once it has started, the run goes there, got ${readBackgroundRun(movedRun.runId).status}/${readBackgroundRun(movedRun.runId).reason}`);

	// The person presses Remember again and writes in the newer conversation before the next scan: the conversation the
	// run waited for was closed by Remember, so the run goes to the one the person started, not "ended".
	const quickRoom = createRoom("Execution Quick Start Room");
	writePersistentAgentThread(quickRoom, "exec_quick_0001", { state: "standby", origin: "checkpoint", model: modelA, items: [] });
	const quickRun = preflight(quickRoom, addSchedule(quickRoom, "quick job").id, "2026-01-01T00:30:00.000Z");
	assert(readBackgroundRun(quickRun.runId).status === "blocked" && readBackgroundRun(quickRun.runId).target?.threadId === "exec_quick_0001", "the run meets the first prepared conversation");
	persistentAgents.closePersistentAgentThreadForCheckpoint(quickRoom, "exec_quick_0001", "checkpoint_quick_0001");
	writePersistentAgentThread(quickRoom, "exec_quick_0002", { state: "standby", origin: "checkpoint", model: modelA, items: started });
	persistentAgents.writePersistentAgentRuntimeState(quickRoom, { state: "standby", activeThreadId: "exec_quick_0002", model: modelA });
	assert(getPersistentAgentThread(quickRoom, "exec_quick_0001")?.closedReason === "checkpoint", "Remember closed the first prepared conversation");
	for (let minute = 100; minute <= 110; minute += 5) await processOne(`quick-${minute}`, { now: later(minute) });
	assert(fakeCalls.get(quickRun.runId) === 1 && readBackgroundRun(quickRun.runId).target?.threadId === "exec_quick_0002", `the run goes to the conversation the person started, got ${readBackgroundRun(quickRun.runId).status}/${readBackgroundRun(quickRun.runId).reason}`);

	// The conversations Remember and Memorize prepare carry a time stamp with a capital T and Z in their ids: a run that
	// waited for one runs there once the person has started it, never failing on the id.
	for (const prefix of ["postcp", "postmem"]) {
		const stampRoom = createRoom(`Execution Stamped ${prefix} Room`);
		const stampedThreadId = `${prefix}_20261011T150343Z_v5ngbi`;
		writePersistentAgentThread(stampRoom, stampedThreadId, { state: "standby", origin: prefix === "postcp" ? "checkpoint" : "memento", model: modelA, items: [] });
		persistentAgents.writePersistentAgentRuntimeState(stampRoom, { state: "standby", activeThreadId: stampedThreadId, model: modelA });
		const stampedRun = preflight(stampRoom, addSchedule(stampRoom, `${prefix} job`).id, "2026-01-01T00:30:00.000Z");
		assert(readBackgroundRun(stampedRun.runId).status === "blocked" && readBackgroundRun(stampedRun.runId).target?.threadId === stampedThreadId, `the run meets the ${prefix} conversation, got ${readBackgroundRun(stampedRun.runId).status}/${readBackgroundRun(stampedRun.runId).reason}`);
		writePersistentAgentThread(stampRoom, stampedThreadId, { state: "standby", origin: prefix === "postcp" ? "checkpoint" : "memento", model: modelA, items: started });
		for (let minute = 115; minute <= 125; minute += 5) await processOne(`${prefix}-${minute}`, { now: later(minute) });
		const stampedDone = readBackgroundRun(stampedRun.runId);
		assert(fakeCalls.get(stampedRun.runId) === 1 && stampedDone.status === "succeeded" && stampedDone.target?.threadId === stampedThreadId, `once the ${prefix} conversation has started, the run goes there, got ${stampedDone.status}/${stampedDone.reason} ${stampedDone.message ?? ""}`);
	}

	// A run blocked before the update kept no conversation: it ends plainly, never saying a conversation ended.
	const unrecordedRoom = createRoom("Execution Unrecorded Conversation Room");
	writePersistentAgentThread(unrecordedRoom, "exec_unrecorded_0001", { state: "standby", origin: "checkpoint", model: modelA, items: [] });
	const unrecordedRun = preflight(unrecordedRoom, addSchedule(unrecordedRoom, "unrecorded job").id, "2026-01-01T00:30:00.000Z");
	backgroundRuns.updateBackgroundRun(unrecordedRun.runId, { target: { kind: "none", roomId: unrecordedRoom } as any, now: later(0) });
	await processOne("unrecorded", { now: later(100) });
	assert(!fakeCalls.has(unrecordedRun.runId) && readBackgroundRun(unrecordedRun.runId).reason === "prepared_conversation_not_recorded", `a run with no conversation recorded ends plainly, got ${readBackgroundRun(unrecordedRun.runId).status}/${readBackgroundRun(unrecordedRun.runId).reason}`);

	const missingRoom = createRoom("Execution Missing Schedule Room");
	const missingJob = addSchedule(missingRoom, "missing job");
	const missingRun = preflight(missingRoom, missingJob.id, String(missingJob.nextRunAt));
	removePersistentRoomScheduleJob(missingRoom, { jobId: missingJob.id });
	const missingSummary = await processOne("missing-schedule");
	assert(missingSummary.processed.some((item: any) => item.runId === missingRun.runId && item.finalStatus === "cancelled" && item.reason === "schedule_missing"), "missing schedule should cancel before snapshot");
	assert(!scheduledPromptBackgroundRunHasInputArtifact(readBackgroundRun(missingRun.runId)), "missing schedule must not snapshot input");

	const disabledRoom = createRoom("Execution Disabled Schedule Room");
	const disabledJob = addSchedule(disabledRoom, "disabled job");
	const disabledRun = preflight(disabledRoom, disabledJob.id, String(disabledJob.nextRunAt));
	updatePersistentRoomScheduleJob(disabledRoom, { jobId: disabledJob.id }, { enabled: false, now: dueNow });
	const disabledSummary = await processOne("disabled-schedule");
	assert(disabledSummary.processed.some((item: any) => item.runId === disabledRun.runId && item.finalStatus === "cancelled" && item.reason === "schedule_disabled"), "disabled schedule should cancel before snapshot");
	assert(!scheduledPromptBackgroundRunHasInputArtifact(readBackgroundRun(disabledRun.runId)), "disabled schedule must not snapshot input");

	const failRoom = createRoom("Execution Failure Room");
	const failJob = addSchedule(failRoom, "failure job");
	const failRun = preflight(failRoom, failJob.id, String(failJob.nextRunAt));
	failRuns.add(failRun.runId);
	const failSummary = await processOne("fake-failure");
	assert(failSummary.processed.some((item: any) => item.runId === failRun.runId && item.finalStatus === "failed"), "fake execution error should mark run failed");
	const failAfter = readBackgroundRun(failRun.runId);
	assert(!failAfter.lease, "failed run should release lease");
	const failWebAcquire = roomLock.tryAcquire(failRoom, { surface: "web", connectionId: "after-failure", pid: process.pid, label: "after failure" });
	assert(failWebAcquire.ok, "failed run should release scheduler room lock");
	roomLock.release(failRoom, { surface: "web", connectionId: "after-failure", pid: process.pid, label: "after failure" });
	assert(scheduledPromptBackgroundRunHasInputArtifact(failAfter), "failed after execution start should keep private input snapshot");
	assert(!scheduledPromptBackgroundRunHasOutputArtifact(failAfter), "failed run should not write output artifact");

	const slowRoom = createRoom("Execution Slow Heartbeat Room");
	const slowJob = addSchedule(slowRoom, "slow job");
	const slowRun = preflight(slowRoom, slowJob.id, String(slowJob.nextRunAt));
	slowRuns.add(slowRun.runId);
	const slowSummary = await processOne("slow-heartbeat");
	assert(slowSummary.processed.some((item: any) => item.runId === slowRun.runId && item.finalStatus === "succeeded"), "slow fake execution should succeed");
	assert(slowHeartbeatChecked.has(slowRun.runId), "slow fake execution should verify heartbeat extension");

	// The time limit, given directly as a shared server's hook gives it: the turn is ended and the run fails with time_limit and
	// the sentence; without a limit (the desktop) a run longer than that limit still finishes.
	const limitRoom = createRoom("Execution Time Limit Room");
	const limitRun = preflight(limitRoom, addSchedule(limitRoom, "limit job").id, "2026-01-01T00:30:00.000Z");
	endlessRuns.add(limitRun.runId);
	const limitSummary = await processOne("time-limit", { runLimitMs: 100 });
	const limitAfter = readBackgroundRun(limitRun.runId);
	assert(limitSummary.processed.some((item: any) => item.runId === limitRun.runId && item.finalStatus === "failed" && item.reason === "time_limit"), `a run past the limit fails with time_limit, got ${JSON.stringify(limitSummary.processed)}`);
	assert(limitAfter.message === "exxperts stopped this scheduled task after 1 minute, this server's limit. Split it into smaller tasks, or ask your admin to raise the limit." && limitAfter.error?.code === "time_limit" && !limitAfter.lease, `the run says why it stopped, got ${limitAfter.message}`);
	const longRoom = createRoom("Execution No Limit Room");
	const longRun = preflight(longRoom, addSchedule(longRoom, "long job").id, "2026-01-01T00:30:00.000Z");
	longRuns.add(longRun.runId);
	await processOne("no-limit");
	// The desktop registers no hook, so the tick reads no limit and no ending for an interrupted run.
	const { serverHooks } = await import("../src/server-hooks.js");
	assert(serverHooks().scheduledRunLimitMs === undefined && serverHooks().retriesInterruptedScheduledRuns === undefined, "the desktop has neither rule");
	assert(signals.get(longRun.runId)?.aborted === false, "without a limit the turn's signal never ends it");
	assert(readBackgroundRun(longRun.runId).status === "succeeded", `without a limit a run longer than 100 ms finishes, got ${readBackgroundRun(longRun.runId).status}/${readBackgroundRun(longRun.runId).reason}`);
	const limitedLongRoom = createRoom("Execution Limited Long Room");
	const limitedLongRun = preflight(limitedLongRoom, addSchedule(limitedLongRoom, "limited long job").id, "2026-01-01T00:30:00.000Z");
	longRuns.add(limitedLongRun.runId);
	await processOne("limit-not-reached", { runLimitMs: 60_000 });
	assert(readBackgroundRun(limitedLongRun.runId).status === "succeeded", "a run inside its limit finishes");

	// A run whose lease ran out (the server ended while it ran). On a shared server it ends interrupted_by_restart and is not
	// run again, its next occurrence runs, and a run whose answer had landed still ends already_completed; on the desktop it
	// is run again, as before.
	const interruptedAt = later(200);
	function interrupt(roomId: string, label: string, dueAt: string) {
		const run = preflight(roomId, addSchedule(roomId, label).id, dueAt);
		assert(backgroundRuns.claimBackgroundRunLease({ runId: run.runId, workerId: "scheduler-execution:smoke:crashed", now: interruptedAt, leaseMs: 1_000 }), `${label}: claimed by the server that crashed`);
		return run;
	}
	const sharedRoom = createRoom("Execution Interrupted Shared Room");
	const sharedRun = interrupt(sharedRoom, "interrupted shared", "2026-01-01T00:30:00.000Z");
	const sharedSummary = await processOne("interrupted-shared", { now: later(210), retriesInterrupted: false });
	const sharedAfter = readBackgroundRun(sharedRun.runId);
	assert(sharedSummary.recovered.some((item: any) => item.runId === sharedRun.runId && item.finalStatus === "cancelled" && item.reason === "interrupted_by_restart"), `a shared server ends the interrupted run, got ${JSON.stringify(sharedSummary.recovered)}`);
	assert(sharedAfter.status === "cancelled" && sharedAfter.message === "exxperts stopped unexpectedly before this scheduled task finished, so it was not run again. Ask in this room if you still need it." && !sharedAfter.lease && !fakeCalls.has(sharedRun.runId), `it is not run again and says why, got ${sharedAfter.status}/${sharedAfter.reason}`);
	await processOne("interrupted-shared-again", { now: later(215), retriesInterrupted: false });
	assert(readBackgroundRun(sharedRun.runId).status === "cancelled" && !fakeCalls.has(sharedRun.runId), "a later tick leaves it ended");
	const nextRun = preflight(sharedRoom, String(sharedRun.source.schedulerJobId), "2026-01-01T00:45:00.000Z");
	await processOne("interrupted-shared-next", { now: later(220), retriesInterrupted: false });
	assert(readBackgroundRun(nextRun.runId).status === "succeeded" && fakeCalls.get(nextRun.runId) === 1, `its next occurrence runs, got ${readBackgroundRun(nextRun.runId).status}`);
	const landedRun = readBackgroundRun(nextRun.runId);
	updateBackgroundRunStatus(nextRun.runId, "deferred", { reason: "lease_expired", artifacts: landedRun.artifacts, target: landedRun.target, now: later(225) });
	assert(backgroundRuns.claimBackgroundRunLease({ runId: nextRun.runId, workerId: "scheduler-execution:smoke:crashed", now: later(225), leaseMs: 1_000 }), "the landed run is claimed again by the server that crashed");
	const landedSummary = await processOne("interrupted-landed", { now: later(230), retriesInterrupted: false });
	assert(landedSummary.processed.some((item: any) => item.runId === nextRun.runId && item.finalStatus === "succeeded" && item.reason === "already_completed") && fakeCalls.get(nextRun.runId) === 1, `a run whose answer had landed still ends already_completed, got ${JSON.stringify(landedSummary)}`);
	const desktopRoom = createRoom("Execution Interrupted Desktop Room");
	const desktopRun = interrupt(desktopRoom, "interrupted desktop", "2026-01-01T00:30:00.000Z");
	const desktopSummary = await processOne("interrupted-desktop", { now: later(210) });
	assert(desktopSummary.recovered.some((item: any) => item.runId === desktopRun.runId && item.finalStatus === "deferred" && item.reason === "lease_expired"), `the desktop defers the interrupted run, got ${JSON.stringify(desktopSummary.recovered)}`);
	assert(readBackgroundRun(desktopRun.runId).status === "succeeded" && fakeCalls.get(desktopRun.runId) === 1, `and runs it again, got ${readBackgroundRun(desktopRun.runId).status}`);

	const allRuns = listBackgroundRuns({ kind: "scheduled-prompt", limit: 1000 });
	for (const run of allRuns) assertRunNoPromptLeak(run, `stored run ${run.runId}`);
	assert(listFilesRecursive(tempHome).some((file) => file.endsWith(".jsonl")), "smoke should create Pi JSONL runtime session files for executed runs");
	assert(!fs.existsSync(path.join(tempHome, ".exxeta")), "scheduled execution smoke must not create legacy ~/.exxeta state");

	// -----------------------------------------------------------------------
	// A run's questions, in real runs: a gateway plays the model, a web connector counts what reaches it, a connector
	// program asks a form, and a page lies outside the room's sites. A run's question waits in the scheduled run's
	// store only once a smoke sets a wait; until then (a running app) each is declined at once, as before.
	// -----------------------------------------------------------------------
	{
		const { markedConnector } = await import("./smoke-marked-connector.js");
		const { waitEvery } = await import("./smoke-wait.js");
		const { declinedQuestionNoteText } = await import("../src/thread-items-by-id.js");
		const { ANSWER_FLOOR_MS, NOBODY_TO_OPEN_PAGE } = await import("../src/room-box/card-text.js");
		const { SAY_PAGE_CLOSED } = await import("../src/scheduled-closed-pages.js");
		const { scheduledPromptBackgroundDeclinedQuestionItemIdPrefix, scheduledPromptBackgroundFailureItemId } = executionAdapter;
		const { HELD_FOR_THE_PERSON, HELD_SAY_SO } = await import("../src/scheduled-run-question-declined.js");
		const { listRoomJobs } = await import("../src/room-jobs/jobs-store.js");
		const { grantPersistentRoomMcpConnector } = await import("../src/persistent-room-mcp-settings.js");
		const { readConnectorToolChoices, setConnectorToolChoices } = await import("../src/connector-tool-choices.js");
		const waitUntil = waitEvery(25, 30_000);
		const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

		// The gateway: each leg of the script makes its calls, then the model answers in words.
		type Call = { name: string; arguments: Record<string, unknown> };
		let script: Call[][] = [];
		let toolResults: string[] = [];
		let modelCalls = 0;
		const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
		const gateway = http.createServer((req, res) => {
			let body = "";
			req.on("data", (chunk) => { body += chunk; });
			req.on("end", () => {
				modelCalls += 1;
				const parsed = JSON.parse(body || "{}");
				const messages: any[] = Array.isArray(parsed.messages) ? parsed.messages : [];
				const userAt = messages.map((message) => message?.role).lastIndexOf("user");
				toolResults = messages.slice(userAt + 1).filter((message) => message?.role === "tool").map((message) => (typeof message.content === "string" ? message.content : message.content.map((part: any) => String(part?.text ?? "")).join("")));
				const leg = script[messages.slice(userAt + 1).filter((message) => message?.role === "assistant").length];
				res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
				const base = { id: "cmpl", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: String(parsed.model ?? "gpt-5.5") };
				if (leg && (parsed.tools ?? []).length > 0) {
					const tool_calls = leg.map((call, index) => ({ index, id: `call_${modelCalls}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }));
					res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls }, finish_reason: null }] }));
					res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
				} else {
					res.write(sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "That is as far as I got." }, finish_reason: null }] }));
					res.write(sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 12, total_tokens: 162 } }));
				}
				res.write("data: [DONE]\n\n");
				res.end();
			});
		});
		const connector = markedConnector();
		connector.tools = [{ name: "delete_project" }];
		const deletes = () => connector.called.filter((name) => name === "delete_project").length;
		const deleteProject = (project: string): Call => ({ name: "mcp", arguments: { tool: "asana_delete_project", args: JSON.stringify({ project }) } });
		const ASK_TITLE = "Use Delete project in Asana?";
		const standInLog = path.join(tmp, "stand-in.log");
		try {
			await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
			await new Promise<void>((resolve) => connector.server.listen(0, "127.0.0.1", resolve));
			await connector.proxyHere();
			writeJson(modelsJsonPath, { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "gpt-5.5", name: "GPT 5.5", contextWindow: 200000, maxTokens: 4096 }] } } });
			writeJson(path.join(tempAgentRuntimeRoot, "mcp.json"), { mcpServers: { asana: { url: connector.webUrl() }, toyspace: { command: process.execPath, args: [path.join(scriptDir, "connector-form-stand-in.mjs")], env: { STAND_IN_LOG: standInLog }, displayName: "Toy space" } } });
			// The rows below run every run the tick finds: none is left from the rows above.
			for (const run of listBackgroundRuns({ kind: "scheduled-prompt", limit: 1000 })) if (!["succeeded", "failed", "cancelled"].includes(run.status)) cancelRun(run.runId);

			const questionRoom = (name: string, connectors: string[]) => {
				const roomId = createRoom(name);
				for (const connectorName of connectors) assert(grantPersistentRoomMcpConnector(roomId, connectorName, ["asana", "toyspace"]).ok, `${name}: ${connectorName} is on in the room`);
				return roomId;
			};
			/** Starts a task's run in the room with the model's legs; `tick` settles when the tick ends, which sets the run aside while its card waits, and `done` when the run has ended. */
			const startRun = (roomId: string, taskName: string, legs: Call[][]) => {
				const job = addSchedule(roomId, taskName, { prompt: "Tidy up." });
				const run = preflight(roomId, job.id, String(job.nextRunAt));
				script = legs;
				const tick = processScheduledPromptBackgroundRunExecutionOnce({ workerId: `scheduler-execution:smoke:${taskName}`, now: dueNow, limit: 1, leaseMs: 60_000, heartbeatMs: 1_000 });
				const done = tick.then(async (summary) => {
					await Promise.all(summary.parked.map((parked) => parked.ended));
					return summary;
				});
				return { run, tick, done };
			};
			/** The tick's summary once it has ended, failing when it still runs after five seconds. */
			const tickEnded = async <T>(tick: Promise<T>, label: string): Promise<T> => {
				let ended: { summary: T } | undefined;
				void tick.then((summary) => { ended = { summary }; });
				await waitUntil(() => ended !== undefined, label, 5_000);
				return ended!.summary;
			};
			const threadItems = (roomId: string, runId: string): any[] => getPersistentAgentThread(roomId, scheduledPromptBackgroundThreadId(runId))?.items ?? [];
			const notesOf = (roomId: string, runId: string) => threadItems(roomId, runId).filter((item) => String(item?.id ?? "").startsWith(scheduledPromptBackgroundDeclinedQuestionItemIdPrefix(runId))).map((item) => item.text);
			const failureOf = (roomId: string, runId: string) => threadItems(roomId, runId).find((item) => item?.id === scheduledPromptBackgroundFailureItemId(runId))?.text;
			const roomFree = (roomId: string) => {
				const owner = { surface: "web", connectionId: `after-${roomId}`, pid: process.pid, label: "after the run" };
				const taken = roomLock.tryAcquire(roomId, owner).ok;
				if (taken) roomLock.release(roomId, owner);
				return taken;
			};
			const billedFor = (runId: string) => loadUsage().filter((row: any) => row.runId === runId);

			// --- Today's wait: a connector's form and a page outside the room's sites are each declined at once, with the same
			// notes in the landing, word for word, and the same refusal for the page. A connector action is kept for the person's
			// yes (scheduled-held-mail-smoke), so it leaves no note that it was declined.
			{
				const roomId = questionRoom("Questions Today Room", ["asana", "toyspace"]);
				const { run, done } = startRun(roomId, "today's questions", [[deleteProject("Q3")], [{ name: "mcp", arguments: { tool: "toyspace_ask", args: JSON.stringify({ label: "today", form: "one" }) } }], [{ name: "fetch_url", arguments: { url: "https://news.example.org/today" } }]]);
				await done;
				assert(readBackgroundRun(run.runId).status === "succeeded", `today's run completes, got ${readBackgroundRun(run.runId).status}/${readBackgroundRun(run.runId).reason} ${readBackgroundRun(run.runId).message}`);
				assert(deletes() === 0, `nothing reached the connector, got ${JSON.stringify(connector.called)}`);
				const notes = notesOf(roomId, run.runId);
				assert(JSON.stringify(notes) === JSON.stringify([declinedQuestionNoteText("MCP Input Request\nServer: toyspace\n\nWhich city?")]), `the landing's notes, word for word, got ${JSON.stringify(notes)}`);
				assert(toolResults[0]?.startsWith(`${HELD_FOR_THE_PERSON} ${HELD_SAY_SO} Nothing was sent to Asana.`) && toolResults[2] === `${NOBODY_TO_OPEN_PAGE} ${SAY_PAGE_CLOSED}`, `the model is told each was declined, got ${JSON.stringify(toolResults)}`);
				const [kept] = listRoomJobs(roomId);
				assert(kept?.state === "needs_you" && kept.name === "today's questions" && kept.held?.runId === run.runId && kept.held.card.title === ASK_TITLE, `the connector's action waits as a job of the room, got ${JSON.stringify(kept)}`);
				console.log("ok: with today's wait, a run's form and page questions are declined at once, with the same notes, and its connector's action is kept for the person");
			}

			const questions = await import("../src/scheduled-run-questions.js");
			const { answerScheduledQuestion, notNowScheduledQuestion, scheduledQuestionsOf, waitScheduledQuestionsForSmoke, NOT_NOW_STOPPED_RUN_SENTENCE, unansweredStoppedRunSentence } = questions;
			const { waitsForAnswerOf } = await import("../src/room-live-sessions.js");
			const desk = {} as any;
			const owner = { device: "computer", person: undefined, role: "owner" } as const;
			const cardIn = async (roomId: string, label: string, notId?: string) => {
				await waitUntil(() => scheduledQuestionsOf(roomId, owner).some((question) => question.card.id !== notId), label);
				return scheduledQuestionsOf(roomId, owner).find((question) => question.card.id !== notId)!;
			};

			// --- With a wait, the card is held: the room, the run, the task's name, when it was asked and the exact call.
			// Nothing reaches the connector before a yes, a yes runs that call alone, and the next call asks again.
			waitScheduledQuestionsForSmoke(10 * 60_000, { checkEveryMs: 50 });
			{
				const roomId = questionRoom("Questions Held Room", ["asana"]);
				const before = Date.now();
				const { run, done } = startRun(roomId, "weekly tidy", [[deleteProject("Q3")], [deleteProject("Q4")]]);
				const held = await cardIn(roomId, "the run's card is held");
				assert(held.runId === run.runId && held.taskName === "weekly tidy" && held.askedAt >= before && held.askedAt <= Date.now(), `the card's run, task and time, got ${JSON.stringify({ runId: held.runId, taskName: held.taskName, askedAt: held.askedAt - before })}`);
				assert(held.card.kind === "connector" && held.card.title === ASK_TITLE && held.card.sent === `{"project":"Q3"}` && held.card.lasting === true, `the exact call, got ${JSON.stringify(held.card)}`);
				assert(waitsForAnswerOf(roomId, desk) === true, "the rooms' status says a card waits for whoever opens the room");
				await pause(300);
				assert(deletes() === 0 && readBackgroundRun(run.runId).status === "running", `nothing ran while the card waited, got ${JSON.stringify(connector.called)}`);
				await pause(ANSWER_FLOOR_MS + 50);
				assert(answerScheduledQuestion(roomId, held.card.id, "once", owner) === "answered", "the yes is taken");
				const next = await cardIn(roomId, "the next call asks again", held.card.id);
				assert(deletes() === 1 && next.card.sent === `{"project":"Q4"}`, `the yes ran that call alone, got ${JSON.stringify(connector.called)}, then ${JSON.stringify(next.card.sent)}`);
				assert(answerScheduledQuestion(roomId, held.card.id, "once", owner) === "gone", "a second answer to the first card finds none");
				await pause(ANSWER_FLOOR_MS + 50);
				assert(answerScheduledQuestion(roomId, next.card.id, "once", owner) === "answered", "the second yes is taken");
				await done;
				assert(readBackgroundRun(run.runId).status === "succeeded" && deletes() === 2, `the run completes with both calls, got ${readBackgroundRun(run.runId).status}, ${JSON.stringify(connector.called)}`);
				assert(waitsForAnswerOf(roomId, desk) === false && scheduledQuestionsOf(roomId, owner).length === 0, "once the run ended, nothing waits");
				console.log("ok: with a wait, a run's card is held with its room, run, task, time and exact call; a yes runs that call alone");
			}

			// --- On the desktop a run's form card is the room's own person's to answer, and their answer reaches the connector.
			{
				const roomId = questionRoom("Questions Form Room", ["toyspace"]);
				const { run, done } = startRun(roomId, "desktop form", [[{ name: "mcp", arguments: { tool: "toyspace_ask", args: JSON.stringify({ label: "desktop form", form: "one" }) } }]]);
				const held = await cardIn(roomId, "the run's form card is held");
				assert(held.card.kind === "form" && held.mayAllow, `the form card is the desktop's own to answer, got ${JSON.stringify({ kind: held.card.kind, mayAllow: held.mayAllow })}`);
				await pause(ANSWER_FLOOR_MS + 50);
				assert(answerScheduledQuestion(roomId, held.card.id, { values: { city: "Lisbon" } }, owner) === "answered", "the desktop's answer to the form is taken");
				await done;
				const forms = readText(standInLog).split("\n").filter(Boolean).map((line) => JSON.parse(line) as { event?: string; label?: string; action?: string; content?: { city?: string } }).filter((entry) => entry.event === "form" && entry.label === "desktop form");
				assert(readBackgroundRun(run.runId).status === "succeeded" && forms.length === 1 && forms[0]!.action === "accept" && forms[0]!.content?.city === "Lisbon", `the form's answer reaches the connector once, got ${readBackgroundRun(run.runId).status}, ${JSON.stringify(forms)}`);
				console.log("ok: on the desktop a run's form card is the room's own person's to answer, and the answer reaches the connector");
			}

			// --- Not now declines the card and stops the run at once, billed for what it spent, the room released.
			{
				const roomId = questionRoom("Questions Not Now Room", ["asana"]);
				const { run, done } = startRun(roomId, "not now", [[deleteProject("Q3")], [deleteProject("Q4")]]);
				const held = await cardIn(roomId, "the not-now card is held");
				assert(notNowScheduledQuestion(roomId, held.card.id, { ...owner, role: "member" }) === "gone" && readBackgroundRun(run.runId).status === "running" && scheduledQuestionsOf(roomId, owner).length === 1, "a member's Not now finds no card, and the run goes on");
				const pressedAt = Date.now();
				assert(notNowScheduledQuestion(roomId, held.card.id, owner) === "answered", "Not now is taken");
				await done;
				const ended = readBackgroundRun(run.runId);
				assert(Date.now() - pressedAt < 5_000 && ended.status === "failed" && ended.reason === "question_not_now" && ended.message === NOT_NOW_STOPPED_RUN_SENTENCE, `the run stops at once with its line, got ${Date.now() - pressedAt} ms, ${ended.status}/${ended.reason}: ${ended.message}`);
				assert(failureOf(roomId, run.runId) === NOT_NOW_STOPPED_RUN_SENTENCE, `the room says so, got ${JSON.stringify(failureOf(roomId, run.runId))}`);
				assert(deletes() === 2 && scheduledQuestionsOf(roomId, owner).length === 0, `nothing ran, got ${JSON.stringify(connector.called)}`);
				assert(billedFor(run.runId).length === 1 && billedFor(run.runId)[0].input === 100, `what it spent is billed, got ${JSON.stringify(billedFor(run.runId))}`);
				assert(roomFree(roomId) && waitsForAnswerOf(roomId, desk) === false, "the room is released");
				assert(notNowScheduledQuestion(roomId, held.card.id, owner) === "gone", "a second Not now finds no card");
				console.log("ok: Not now declines the card and stops the run at once, billed, the room released, with its line");
			}

			// --- The ceiling declines the card once the wait has passed on the wall clock, and stops the run the same way.
			waitScheduledQuestionsForSmoke(400, { checkEveryMs: 50 });
			{
				const roomId = questionRoom("Questions Ceiling Room", ["asana"]);
				const { run, done } = startRun(roomId, "ceiling", [[deleteProject("Q3")]]);
				await cardIn(roomId, "the ceiling's card is held");
				await done;
				const ended = readBackgroundRun(run.runId);
				assert(ended.status === "failed" && ended.reason === "question_unanswered" && ended.message === unansweredStoppedRunSentence(400) && failureOf(roomId, run.runId) === ended.message, `the run stops with the ceiling's line, got ${ended.status}/${ended.reason}: ${ended.message}`);
				assert(deletes() === 2 && billedFor(run.runId)[0]?.input === 100 && roomFree(roomId), "nothing ran, what it spent is billed, and the room is released");
				console.log("ok: the ceiling declines the card and stops the run, billed, the room released, with its line");
			}
			// A computer that slept through the wait: the timers didn't count it, the wall clock did, and the first check stops the run.
			let slept = 0;
			waitScheduledQuestionsForSmoke(10 * 60_000, { checkEveryMs: 50, clock: () => Date.now() + slept });
			{
				const roomId = questionRoom("Questions Slept Room", ["asana"]);
				const { run, done } = startRun(roomId, "slept", [[deleteProject("Q3")]]);
				await cardIn(roomId, "the slept run's card is held");
				await pause(300);
				assert(readBackgroundRun(run.runId).status === "running", "inside the wait, the card still waits");
				slept = 11 * 60_000;
				await done;
				const ended = readBackgroundRun(run.runId);
				assert(ended.reason === "question_unanswered" && ended.message === unansweredStoppedRunSentence(10 * 60_000), `on waking the run stops, got ${ended.status}/${ended.reason}: ${ended.message}`);
				console.log("ok: a computer that slept through the wait stops the run on waking");
			}
			// A yes that comes after the wait ran out on the wall clock, before the next check, runs nothing: it stops the run as the check would.
			slept = 0;
			waitScheduledQuestionsForSmoke(10 * 60_000, { checkEveryMs: 60_000, clock: () => Date.now() + slept });
			{
				const roomId = questionRoom("Questions Late Yes Room", ["asana"]);
				const { run, done } = startRun(roomId, "late yes", [[deleteProject("Q3")]]);
				const held = await cardIn(roomId, "the late yes's card is held");
				await pause(ANSWER_FLOOR_MS + 50);
				slept = 11 * 60_000;
				const late = answerScheduledQuestion(roomId, held.card.id, "once", owner);
				await done;
				const ended = readBackgroundRun(run.runId);
				assert(late === "expired" && deletes() === 2 && ended.reason === "question_unanswered" && ended.message === unansweredStoppedRunSentence(10 * 60_000), `a late yes runs nothing and the run stops with the ceiling's line, got ${late}, ${JSON.stringify(connector.called)}, ${ended.status}/${ended.reason}: ${ended.message}`);
				console.log("ok: a yes after the wait ran out runs nothing, and the run stops with the ceiling's line");
			}
			slept = 0;
			{
				const roomId = questionRoom("Questions Late Not Now Room", ["asana"]);
				const { run, done } = startRun(roomId, "late not now", [[deleteProject("Q3")]]);
				const held = await cardIn(roomId, "the late Not now's card is held");
				slept = 11 * 60_000;
				const late = notNowScheduledQuestion(roomId, held.card.id, owner);
				await done;
				const ended = readBackgroundRun(run.runId);
				assert(late === "expired" && deletes() === 2 && ended.reason === "question_unanswered" && ended.message === unansweredStoppedRunSentence(10 * 60_000), `a late Not now stops the run with the ceiling's line, got ${late}, ${ended.status}/${ended.reason}: ${ended.message}`);
				console.log("ok: a Not now after the wait ran out stops the run with the ceiling's line");
			}

			// --- Only a computer's yes lasts: a phone's runs the call once, a member's finds no card, and the computer's Always allow stays.
			waitScheduledQuestionsForSmoke(10 * 60_000, { checkEveryMs: 50 });
			{
				const roomId = questionRoom("Questions Lasting Room", ["asana"]);
				const lasting = () => {
					const read = readConnectorToolChoices();
					return read.readable ? read.connectors.asana?.delete_project?.choice : "unreadable";
				};
				const { run, done } = startRun(roomId, "lasting", [[deleteProject("Q3")], [deleteProject("Q4")], [deleteProject("Q5")]]);
				const first = await cardIn(roomId, "the lasting card is held");
				assert(scheduledQuestionsOf(roomId, { ...owner, device: "phone" })[0]?.card.lasting === false && first.card.lasting === true, "a phone is offered no Always allow, the computer is");
				await pause(ANSWER_FLOOR_MS + 50);
				assert(answerScheduledQuestion(roomId, first.card.id, "room", { ...owner, role: "member" }) === "gone" && deletes() === 2 && scheduledQuestionsOf(roomId, owner).length === 1, "a member's answer finds no card, and the card waits");
				assert(answerScheduledQuestion(roomId, first.card.id, "room", { ...owner, device: "phone" }) === "answered", "the phone's yes is taken");
				const second = await cardIn(roomId, "the call after the phone's yes asks again", first.card.id);
				assert(deletes() === 3 && lasting() === undefined, `the phone's yes ran the call once and stored nothing, got ${JSON.stringify(connector.called)}, ${JSON.stringify(lasting())}`);
				await pause(ANSWER_FLOOR_MS + 50);
				assert(answerScheduledQuestion(roomId, second.card.id, "room", owner) === "answered", "the computer's yes is taken");
				await done;
				assert(readBackgroundRun(run.runId).status === "succeeded" && deletes() === 5 && lasting() === "allow", `the computer's Always allow lasts: the next call ran with no card, got ${readBackgroundRun(run.runId).status}, ${JSON.stringify(connector.called)}, ${JSON.stringify(lasting())}`);
				setConnectorToolChoices("asana", { delete_project: null });
				console.log("ok: only a computer's yes lasts; a phone's runs the call once and a member's finds no card");
			}

			// --- The two routes: the read gives the room's cards with the task's name, when each was asked and the card as
			// the device shows it; a yes runs that call alone, a phone's Allow for this room counts for this time only, a
			// second answer says it was already answered as an unknown id does, and Not now stops the run.
			{
				await import("../src/room-schedule-routes.js");
				const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
				// Stands in for phone mode's check (request-checks.ts), which marks a phone's request with its device.
				app.addHook("onRequest", async (req) => {
					if (req.headers["x-smoke-device"] === "phone") (req as { exxRemoteDevice?: unknown }).exxRemoteDevice = { id: "smoke-phone", capability: "full" };
				});
				const route = (roomId: string, options: { id?: string; payload?: unknown; phone?: boolean } = {}) => app.inject({
					method: options.id === undefined ? "GET" : "POST",
					url: `/api/persistent-agents/${roomId}/scheduled-questions${options.id === undefined ? "" : `/${options.id}`}`,
					headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, ...(options.phone ? { "x-smoke-device": "phone" } : {}) },
					...(options.payload === undefined ? {} : { payload: options.payload as Record<string, unknown> }),
				});
				const lasting = () => {
					const read = readConnectorToolChoices();
					return read.readable ? read.connectors.asana?.delete_project?.choice : "unreadable";
				};
				const roomId = questionRoom("Questions Routes Room", ["asana"]);
				const before = Date.now();
				const { run, done } = startRun(roomId, "routes", [[deleteProject("Q3")], [deleteProject("Q4")], [deleteProject("Q5")]]);
				const first = await cardIn(roomId, "the routes' card is held");
				const read = await route(roomId);
				const [shown] = read.json().questions ?? [];
				assert(read.statusCode === 200 && read.json().questions.length === 1 && shown.taskName === "routes" && shown.askedAt >= before && shown.askedAt <= Date.now() && shown.mayAllow === true, `the read gives the card with its task and time, got ${read.statusCode} ${read.body}`);
				assert(shown.card.id === first.card.id && shown.card.kind === "connector" && shown.card.title === ASK_TITLE && shown.card.sent === `{"project":"Q3"}` && shown.card.lasting === true, `the read gives the exact call as a computer shows it, got ${JSON.stringify(shown.card)}`);
				const onPhone = (await route(roomId, { phone: true })).json().questions?.[0];
				assert(onPhone?.card.id === first.card.id && onPhone.card.lasting === false, `a phone is shown the card with no Allow for this room, got ${JSON.stringify(onPhone)}`);
				await pause(ANSWER_FLOOR_MS + 50);
				const phoneYes = await route(roomId, { id: first.card.id, payload: { value: "room" }, phone: true });
				assert(phoneYes.statusCode === 200 && phoneYes.json().outcome === "answered", `the phone's Allow for this room is taken, got ${phoneYes.statusCode} ${phoneYes.body}`);
				const second = await cardIn(roomId, "the call after the phone's yes asks again", first.card.id);
				assert(deletes() === 6 && lasting() === undefined, `the phone's Allow for this room ran that call once and kept nothing, got ${JSON.stringify(connector.called)}, ${JSON.stringify(lasting())}`);
				const again = await route(roomId, { id: first.card.id, payload: { value: "once" } });
				const unknown = await route(roomId, { id: "ui_00000000-0000-4000-8000-000000000000", payload: { value: "once" } });
				assert(again.statusCode === 404 && again.json().code === "already_answered" && again.statusCode === unknown.statusCode && again.body === unknown.body, `a second answer says it was already answered, as an unknown id does, got ${again.statusCode} ${again.body} and ${unknown.statusCode} ${unknown.body}`);
				const both = await route(roomId, { id: second.card.id, payload: { value: "once", notNow: true } });
				assert(both.statusCode === 400 && deletes() === 6, `an answer that is both a value and Not now is refused and runs nothing, got ${both.statusCode} ${both.body}`);
				await pause(ANSWER_FLOOR_MS + 50);
				const yes = await route(roomId, { id: second.card.id, payload: { value: "once" } });
				const third = await cardIn(roomId, "the third call asks again", second.card.id);
				assert(yes.statusCode === 200 && yes.json().outcome === "answered" && deletes() === 7 && third.card.sent === `{"project":"Q5"}`, `the yes ran that call alone, got ${yes.statusCode} ${yes.body}, ${JSON.stringify(connector.called)}`);
				const notNow = await route(roomId, { id: third.card.id, payload: { notNow: true } });
				await done;
				const ended = readBackgroundRun(run.runId);
				assert(notNow.statusCode === 200 && notNow.json().outcome === "answered" && ended.reason === "question_not_now" && ended.message === NOT_NOW_STOPPED_RUN_SENTENCE && deletes() === 7, `Not now stops the run and runs nothing, got ${notNow.statusCode} ${notNow.body}, ${ended.status}/${ended.reason}, ${JSON.stringify(connector.called)}`);
				const after = await route(roomId);
				assert(after.statusCode === 200 && after.body === JSON.stringify({ questions: [] }), `once the run ended, the read gives no card, got ${after.body}`);
				console.log("ok: the two routes read the cards with their task, time and shape per device, and answer them: a yes runs that call alone, a phone's Allow for this room counts once, a second answer says it was already answered, Not now stops the run");
			}

			// --- Others go on: while one room's run waits on its card, the tick sets it aside. Another room's task runs and
			// finishes meanwhile; a task due in the waiting room is put off as room in use, and runs once the run has ended.
			{
				const waitingRoom = questionRoom("Questions Waiting Room", ["asana"]);
				const otherRoom = questionRoom("Questions Other Room", []);
				const { run, tick, done } = startRun(waitingRoom, "waits", [[deleteProject("Q3")]]);
				const held = await cardIn(waitingRoom, "the waiting run's card is held");
				const parkedTick = await tickEnded(tick, "the tick ends while the run's card waits");
				assert(parkedTick.parked.map((parked) => parked.runId).join() === run.runId && parkedTick.processed.length === 0 && readBackgroundRun(run.runId).status === "running", `the tick set the run aside, still running, got ${JSON.stringify(parkedTick.counts)}, ${readBackgroundRun(run.runId).status}`);
				const other = startRun(otherRoom, "goes on", []);
				await tickEnded(other.done, "the other room's task runs while the first room's card waits");
				assert(readBackgroundRun(other.run.runId).status === "succeeded" && scheduledQuestionsOf(waitingRoom, owner).length === 1, `the other room's task finished while the card still waits, got ${readBackgroundRun(other.run.runId).status}/${readBackgroundRun(other.run.runId).reason}`);
				const secondJob = addSchedule(waitingRoom, "second in the waiting room", { prompt: "Tidy up again." });
				const second = preflight(waitingRoom, secondJob.id, String(secondJob.nextRunAt));
				await tickEnded(processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:second", now: dueNow, limit: 1, leaseMs: 60_000, heartbeatMs: 1_000 }), "the waiting room's second task is tried");
				assert(readBackgroundRun(second.runId).status === "deferred" && readBackgroundRun(second.runId).reason === "room_in_use" && readBackgroundRun(run.runId).status === "running", `the waiting room's second task is put off as room in use, got ${readBackgroundRun(second.runId).status}/${readBackgroundRun(second.runId).reason}`);
				await pause(ANSWER_FLOOR_MS + 50);
				assert(answerScheduledQuestion(waitingRoom, held.card.id, "once", owner) === "answered", "the waiting run's yes is taken");
				await done;
				assert(readBackgroundRun(run.runId).status === "succeeded" && !readBackgroundRun(run.runId).lease && JSON.stringify(billedFor(run.runId).map((row: any) => row.step ?? false)) === "[true,false]", `the run set aside ends as before, its step and its answer billed once each, got ${readBackgroundRun(run.runId).status}, ${billedFor(run.runId).length} row(s)`);
				await processScheduledPromptBackgroundRunExecutionOnce({ workerId: "scheduler-execution:smoke:second", now: dueNow, limit: 1, leaseMs: 60_000, heartbeatMs: 1_000 });
				assert(readBackgroundRun(second.runId).status === "succeeded" && billedFor(run.runId).length === 2, `once the run ended, the waiting room's second task runs, got ${readBackgroundRun(second.runId).status}/${readBackgroundRun(second.runId).reason}`);
				console.log("ok: while one room's run waits on its card, another room's task runs; the waiting room's next task waits as room in use and runs after it");
			}

			// --- A server stop with a card waiting declines it; the run is cancelled, and nothing runs it again after the start.
			// The run is set aside by the scheduler's loop, which the stop waits for until the run has recorded its end.
			// Last but one, since the stop stays installed here and takes over process.exit.
			{
				const { installServerStop } = await import("../src/server-stop.js");
				const { startScheduledPromptBackgroundExecutionLoop } = await import("../src/scheduled-prompt-background-execution-loop.js");
				const roomId = questionRoom("Questions Stop Room", ["asana"]);
				const job = addSchedule(roomId, "stopped", { prompt: "Tidy up." });
				const run = preflight(roomId, job.id, String(job.nextRunAt));
				script = [[deleteProject("Q3")]];
				const loop = startScheduledPromptBackgroundExecutionLoop({ enabled: false, leaseMs: 60_000, heartbeatMs: 1_000, now: () => dueNow });
				const ticked = await tickEnded(loop.runOnce(), "the loop's tick ends while the stopped run's card waits");
				await cardIn(roomId, "the stopped run's card is held");
				assert(ticked.counts.parked === 1 && loop.isRunning(), `the loop still counts the run it set aside as running, got ${JSON.stringify(ticked.counts)}, ${loop.isRunning()}`);
				const realExit = process.exit;
				let exited = false;
				let statusAtExit = "";
				try {
					process.exit = (() => {
						exited = true;
						statusAtExit = readBackgroundRun(run.runId).status;
					}) as typeof process.exit;
					installServerStop({
						app: { close: async () => {}, server: { closeAllConnections: () => {} } } as unknown as Parameters<typeof installServerStop>[0]["app"],
						sharedServer: false,
						waitSeconds: () => 0,
						turnsRunning: () => 0,
						schedulerTickRunning: () => loop.isRunning(),
						stopLoops: () => loop.stop(),
					});
					process.emit("SIGTERM", "SIGTERM");
					await waitUntil(() => exited, "the stop ran to its end");
				} finally {
					process.exit = realExit;
				}
				const ended = readBackgroundRun(run.runId);
				assert(statusAtExit === "cancelled" && !loop.isRunning(), `the stop waited for the run to record its end, got ${statusAtExit} at the exit`);
				assert(ended.status === "cancelled" && ended.reason === "server_stopped" && !ended.lease, `the run is cancelled, its lease cleared, got ${ended.status}/${ended.reason}`);
				assert(deletes() === 8 && scheduledQuestionsOf(roomId, owner).length === 0 && waitsForAnswerOf(roomId, desk) === false, "the card was declined, nothing ran");
				assert(!backgroundRuns.claimableNewestScheduledPromptRuns({ now: new Date() }).some((candidate) => candidate.runId === run.runId), "nothing runs it again after the start");
				console.log("ok: a server stop declines the waiting card; the run is cancelled and not run again");
			}

			// --- The status flag on a shared server: true for the owner and editors while a run's card waits, false for a
			// member, false once it ends. Last: it makes this process a shared server.
			{
				const { registerServerHooks } = await import("../src/server-hooks.js");
				registerServerHooks({ roomSharing: (req: any) => ({ yourRole: req.role, ownerName: null, isNew: false, withOthers: true }) });
				const roomId = createRoom("Questions Flag Room");
				let opened = 0;
				const asked = questions.openScheduledRunQuestions({ roomId, runId: "flag-run", asks: { taskName: "flag", account: "nobody", stop: () => {}, cardOpened: () => { opened += 1; } }, onAutoDecline: () => {} });
				const confirm = asked.ui.confirm("Send the summary?", "To the team.").catch(() => undefined);
				const second = asked.ui.input("Which team?", "team").catch(() => undefined);
				await waitUntil(() => scheduledQuestionsOf(roomId, owner).length === 2, "the flag run's cards are held");
				assert(opened === 1, `the run's first card is signalled once, got ${opened}`);
				const flags = () => ["owner", "editor", "member"].map((role) => waitsForAnswerOf(roomId, { role } as any));
				assert(JSON.stringify(flags()) === JSON.stringify([true, true, false]), `while it waits: the owner and editors, not a member, got ${JSON.stringify(flags())}`);
				asked.endAll("The run ended.");
				await Promise.all([confirm, second]);
				assert(JSON.stringify(flags()) === JSON.stringify([false, false, false]), `once it ends, nobody, got ${JSON.stringify(flags())}`);
				asked.close();
				console.log("ok: the status flag is the owner's and editors' while a run's card waits, never a member's, and goes when it ends");
			}
		} finally {
			gateway.close();
			connector.server.close();
		}
	}

	console.log("scheduled-prompt background execution smoke passed");
} finally {
	fs.rmSync(tmp, { recursive: true, force: true });
}
