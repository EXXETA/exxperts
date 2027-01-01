/**
 * Long jobs beside the chat. A job works in a session of its own, so it never takes the room: the person goes on
 * chatting, and several jobs run at once. It runs until it is done, asks the person something, or fails; its answer
 * goes on in the same session, whenever it comes.
 *
 * Nothing a job needs is only in memory (jobs-store.ts). A job that was working when exxperts closed goes on at the next
 * start from what its session holds, and is told to check before it repeats a step that sends. Only a card about one step
 * ends with the process: the job comes back to that step and asks again.
 */
import path from "node:path";
import { type AgentSession, AuthStorage, getAgentDir, ModelRegistry, SessionManager } from "@exxeta/exxperts-runtime";
import { aiSearchesItself } from "../../../../pi-package/extensions/web-search/native-provider-search.js";
import { callUsageOf, rowUsageOf } from "../call-usage.js";
import { markAppPrompt } from "../edit-last-message.js";
import { rememberSentenceModelName } from "../checkpoint-compression.js";
import { type FailureCodes, failureCodesOf } from "../model-call-causes.js";
import { stillWaking, type TimeAway, timesAway } from "../asleep.js";
import { afterSleep } from "../go-on-after-sleep.js";
import { aiFailureOf, noteUnattendedKey, withEarlyEnd } from "../unattended-failure.js";
import { ROOM_SESSION_HEADER } from "../persistent-agent-conversation-model.js";
import { buildPersistentAgentBootContext, fingerprintPersistentAgentBootContextInstructions, listPersistentAgents, type PersistentAgentThreadRecord } from "../persistent-agents.js";
import { backgroundWorkspaceCapability, createPersistentRoomBackgroundSession, resolveRuntimeModel, textFromMessageParts } from "../persistent-room-background-execution.js";
import { createPersistentRoomMemoryRecallTool } from "../persistent-room-memory-recall-tool.js";
import { createPersistentRoomShelfTools } from "../persistent-room-shelf-tools.js";
import { persistentRoomRuntimeCwdForEffectiveWorkspacePolicy, resolvePersistentRoomEffectiveWorkspacePolicy } from "../persistent-room-workspace-policy.js";
import { messageWithoutMark } from "../scheduled-run-nothing-new.js";
import { fromChat } from "./chat-words.js";
import { roomBoxHoldsFiles, roomBoxSettled } from "../room-box/box-available.js";
import { endCutSession, endRoomSession, endUnderWay } from "../room-session-end.js";
import { MOST_STEPS, noteMadeFiles } from "../room-file-steps.js";
import type { FileStep } from "../room-folder-shapes.js";
import { settleRoom } from "../room-settle.js";
import { openScheduledRunQuestions } from "../scheduled-run-questions.js";
import { isSharedServer, promptOptions } from "../server-hooks.js";
import { serverStopping, trackRunningWork } from "../server-stop.js";
import { spendingStop } from "../spending-limit.js";
import { holdStepsToSpendingLimit } from "../spending-limit-steps.js";
import { SPENDING_LIMIT_CODE, spendingStopSentence } from "../spending-limit-words.js";
import { createStopLimit, TurnEndForced } from "../turn-forced-end.js";
import { answerlessCallMovedNothing, appendUsage, resolveUsageAuthType } from "../usage-log.js";
import { createJobTools } from "./job-tools.js";
import { RIGHTS_CHANGED, rightsTaken, roomRightsNow } from "./job-rights.js";
import { endCutHeldStep } from "./held-step.js";
import { type JobCommands, jobFilesRoomFolder, openJobBox, sheetsFolder, workFolder } from "./job-box.js";
import { handOver, stillThere } from "./job-hand-over.js";
import { createSpreadsheetTool } from "./job-spreadsheet.js";
import { type ChatBefore, withBefore, WRITTEN_UNSEEN } from "../carried-words.js";
import { type GivenPages, type JobWords, together, typed, withGiven } from "./job-words.js";
import { countAnew, createJobMeter, handOverWithout, JOB_LIMIT_CODE, WRITE_NOW } from "./job-limit.js";
import { planInWords, planUnstarted, planWaits, startPlan } from "./job-plan.js";
import { ASK_FOR_ALL_FIRST, createAskToOpenTool } from "./ask-to-open.js";
import { refusedSites, severalPagesAskedFor } from "./job-sites.js";
import { mayOpenPages } from "./job-pages.js";
import { SEARCHES_KEPT } from "./job-view.js";
import { claimsAFile, stepOfAFile } from "../files-asked.js";
import { endBrokenOffAnswers } from "../answer-broke-off.js";
import { keepInnerTalkOut } from "../inner-talk.js";
import { jobNotDoneTold, stepsOf } from "../not-done-told.js";
import { jobToldWrong, wrongInIt } from "../sums-answered.js";
import { jobNotDone, type OutsideDeed } from "../said-done.js";
import { askForSteps, STEPS_TOOL, stepsAtEnd, stepsLeftOpen } from "./steps-at-end.js";
import { answersHoldWith, closeForJob, endIfRightsChanged, searchedWordsFor, opensPages, type EndedBy, roomJobsAtWork, type RunningJob, running, sitesOpenFor } from "./jobs-running.js";
import { changeRoomJob, createRoomJob, fileLeft, JOB_STEPS_MAX, jobEnded, listRoomJobs, readRoomJob, removeWhole, type RoomJob, roomJobFolder, roomJobSessionFile, withSaid } from "./jobs-store.js";

/** How many jobs work at once in a room and in all; the rest wait their turn. */
export const JOBS_AT_ONCE = { room: 3, all: 6 } as const;
/** How many of a room's jobs may be unfinished, so a chat that starts one after another is told to stop. */
export const UNFINISHED_JOBS_MAX = 12;
const ROBOT_PAGES_KEPT = 12;
const FILES_KEPT = 40;
const SWEEP_MS = 15_000;
/** Another exxperts on the same data that worked on a job within this time has it. */
const WORKER_STALE_MS = 60_000;

let sweep: ReturnType<typeof setInterval> | undefined;

/** Jobs work beside the chat on the person's own computer; a shared server has none. */
export const roomJobsOffered = (): boolean => !isSharedServer();

/** The message type a chat's words reach a working job as. */
const TOLD_BY_CHAT = "job-told-by-chat";

const GO_ON_PAST_LIMIT = "The person read your result, which ended at the limit, and gives you as much again. Go on with what is still open, then write the whole result anew with what you add. You may use your tools again.";
const CARRY_ON = "exxperts was closed while you worked, and is open again. Carry on from where you stopped. What was under way when it closed may or may not have gone through: check before you repeat anything that sends, books or writes.";

function firstPrompt(job: RoomJob): string {
	return [`Long job: ${job.name}`, "", job.instructions, ...(job.plan ? ["", planInWords(job)] : []), ...(job.steps.length > 0 ? ["", "Steps the person sees now:", ...job.steps.map((step) => `- ${step.text}`)] : [])].join("\n");
}

/** `typed`: the person wrote the name and the instructions themselves. */
export function startRoomJob({ typed: byPerson, ...input }: Parameters<typeof createRoomJob>[0] & { typed: boolean }): RoomJob {
	const job = createRoomJob({ ...input, before: input.before ?? (byPerson ? undefined : WRITTEN_UNSEEN), typed: byPerson, asked: input.asked ?? (byPerson ? input.instructions : undefined) });
	// Its plan waits for the person, and nothing is asked of the AI until they start it.
	if (job.plan) return job;
	const told = changeRoomJob(job.roomId, job.id, (now) => ({ ...now, next: byPerson ? typed(firstPrompt(now)) : { text: firstPrompt(now) } })) ?? job;
	workOnJobs();
	return told;
}

/** The person starts a job by its plan: by a press on its card, or without `press` in words to the room. */
export function startPlannedJob(roomId: string, jobId: string, press?: Parameters<typeof startPlan>[3]): RoomJob | null {
	const job = startPlan(roomId, jobId, (now) => ({ ...now, state: "queued", next: { text: firstPrompt(now) } }), press);
	if (job) workOnJobs();
	return job;
}

/** Goes on after the limit ended its research, with as much again. */
export const goOnPastLimit = (roomId: string, jobId: string): RoomJob | null => tellRoomJob(roomId, jobId, { text: GO_ON_PAST_LIMIT }, undefined, "Go on from where the limit stopped you");

/** The person's answer to the job's question. Null when it asks nothing now. `written`: they wrote it to the room, which passed it on. */
export function answerRoomJob(roomId: string, jobId: string, answer: JobWords, written?: { shown: string; given: GivenPages; before: ChatBefore }): RoomJob | null {
	const job = changeRoomJob(roomId, jobId, (now) => {
		if (now.state !== "needs_you" || !now.question) return null;
		// The question itself stays out: the job wrote it, and it is in its conversation already. So is an answer it offered.
		const words: JobWords = { text: `The person answers your question:\n\n${answer.text}`, ...(answer.typed && !now.question.options?.includes(answer.text) ? { typed: true as const } : {}) };
		return {
			...now,
			state: "queued",
			question: undefined,
			...(written ? { given: withGiven(now.given, written.given), before: withBefore(now.before, written.before) } : {}),
			said: withSaid(now, { words: written?.shown ?? answer.text, at: Date.now(), question: now.question.text, ...(written ? { inRoom: true as const } : {}) }),
			// What was added while it asked goes first and by its name, so that it can't be read as part of the answer.
			next: now.added?.length ? together([{ ...together(now.added), text: `Added while you waited, beside your question:\n\n${together(now.added).text}` }, words]) : words,
			added: undefined,
		};
	});
	if (job) workOnJobs();
	return job;
}

/**
 * Tells a job more: read at its next step while it works, with the answer while it asks, or as the next thing it does once
 * it has ended. Never the answer itself: a change taken for one would close a question nobody answered. `shown`: the
 * person's own words behind it, where the chat put them in others.
 */
export function tellRoomJob(roomId: string, jobId: string, words: JobWords, given?: GivenPages, shown = words.text, before?: ChatBefore): RoomJob | null {
	// A plan that waits is changed on its card or by a new one: nothing reads what it is told.
	const plan = readRoomJob(roomId, jobId);
	if (plan && planUnstarted(plan)) return null;
	if (given || before) changeRoomJob(roomId, jobId, (now) => ({ ...now, ...(given ? { given: withGiven(now.given, given) } : {}), ...(before ? { before: withBefore(now.before, before) } : {}) }));
	const live = running.get(jobId);
	const job = changeRoomJob(roomId, jobId, (now) => (now.held ? null : jobEnded(now)
		? { ...now, ...AGAIN, ...countAnew(now), ...(now.result ? changing(now) : {}), next: words, said: withSaid(now, { words: shown, at: Date.now(), ...(now.result ? { before: now.result } : {}) }) }
		: { ...now, added: [...(now.added ?? []), words], said: withSaid(now, { words: shown, at: Date.now() }) }));
	if (!job) return null;
	if (job.question) return job;
	// What comes as its steps are asked for is no part of that: it goes on with it as its next turn.
	if (job.state === "working" && live?.settling) return job;
	// Before its turn is told anything, what is added goes in with that (jobTurn).
	if (job.state === "working") void steer(live?.told ? live.session : undefined, words)?.catch(() => {});
	else workOnJobs();
	return job;
}

/** A change to a finished result is a step of its own: with every step done already, it would look finished before it began. The wish itself stands over the report. The file it was saved as counts on only while it holds this result. */
const changing = (job: RoomJob): Partial<RoomJob> => ({
	...(job.steps.length > 0 ? { steps: [...job.steps.filter((step) => step.state === "done" || step.state === "left_out"), { text: "Change it as you asked", state: "now" as const }].slice(-JOB_STEPS_MAX) } : {}),
	...(job.saved && job.saved.endedAt !== job.endedAt ? { saved: undefined } : {}),
	// The file made of the result before isn't this one's.
	...(job.file ? { file: { kind: job.file.kind } } : {}),
	...(job.made ? { made: job.made.map((file) => ({ ...file, earlier: true as const })) } : {}),
});

/** Tells a working job at its next step. Words that aren't the person's own go in as the app's message, which nothing reads as theirs. */
function steer(session: AgentSession | undefined, words: JobWords): Promise<void> | undefined {
	return words.typed ? session?.steer(words.text) : session?.sendCustomMessage({ customType: TOLD_BY_CHAT, content: words.text, display: true }, { deliverAs: "steer" });
}

const AGAIN = { state: "queued", problem: undefined, endedAt: undefined, seenAt: undefined, roomOpenedAt: undefined, question: undefined } as const satisfies Partial<RoomJob>;

/** Goes on with a job that failed or was stopped. */
export function resumeRoomJob(roomId: string, jobId: string): RoomJob | null {
	const job = changeRoomJob(roomId, jobId, (now) => (now.held || planUnstarted(now) || (now.state !== "failed" && now.state !== "stopped") ? null : { ...now, ...AGAIN, unanswered: undefined, next: now.next ?? { text: `Carry on with the job from where you stopped. Check before you repeat anything that sends, books or writes.${now.unanswered ? `\n\nWhen the person stopped you, you were waiting for their answer to this:\n${now.unanswered}\nThe stop was no answer to it, and no yes or no. Ask for it again before you go on, and don't count that step as done until then.` : ""}` } }));
	if (job) workOnJobs();
	return job;
}

/** Starts the jobs' part of the app: what was cut goes on, and what waits gets its turn. */
export function startRoomJobs(): { stop(): void } {
	if (!roomJobsOffered()) return { stop: () => {} };
	workOnJobs();
	sweep = setInterval(workOnJobs, SWEEP_MS);
	sweep.unref?.();
	return { stop: () => clearInterval(sweep) };
}

function workedOnElsewhere(job: RoomJob): boolean {
	const worker = job.worker;
	if (!worker || worker.pid === process.pid || Date.now() - worker.at > WORKER_STALE_MS) return false;
	try {
		process.kill(worker.pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Gives every free place to the job that has waited longest. */
export function workOnJobs(): void {
	if (serverStopping() || !roomJobsOffered()) return;
	for (const jobId of [...running.keys()]) endIfRightsChanged(jobId);
	for (const [jobId, { roomId }] of running) {
		try {
			changeRoomJob(roomId, jobId, (now) => (now.state === "working" && now.worker?.pid === process.pid ? { ...now, worker: { pid: process.pid, at: Date.now() } } : null));
		} catch (error) {
			// A full disk: the job itself goes on, and the next look says it is still at work.
			console.warn(`[jobs] a job at work could not say so (${jobId}): ${error instanceof Error ? error.name : "Error"}`);
		}
	}
	// Just awake: what would start now would find no network yet, and the next look comes soon.
	if (roomJobsAtWork() >= JOBS_AT_ONCE.all || stillWaking()) return;
	let waiting: RoomJob[];
	try {
		waiting = listPersistentAgents("every room").flatMap((room) => listRoomJobs(room.id));
	} catch (error) {
		console.warn(`[jobs] the rooms' jobs could not be read: ${error instanceof Error ? error.name : "Error"}`);
		return;
	}
	waiting = waiting.filter((job) => (job.state === "queued" || job.state === "working") && !running.has(job.id) && !workedOnElsewhere(job)).sort((a, b) => a.createdAt - b.createdAt);
	for (const job of waiting) {
		if (job.held || job.question) {
			try {
				if (job.held) endCutHeldStep(job);
				// Cut after it asked and before its turn ended: the question still stands.
				else changeRoomJob(job.roomId, job.id, ({ worker: _worker, ...now }) => ({ ...now, state: "needs_you" }));
			} catch (error) {
				// A full disk must not keep the app from starting, nor the other jobs from going on: the next look tries it again.
				console.warn(`[jobs] a job that was cut could not be settled (${job.id}): ${error instanceof Error ? error.name : "Error"}`);
			}
			continue;
		}
		if (roomJobsAtWork() >= JOBS_AT_ONCE.all) return;
		if (roomJobsAtWork(job.roomId) < JOBS_AT_ONCE.room) work(job);
	}
}

function work(waiting: RoomJob): void {
	const { roomId, id } = waiting;
	let endedBy: EndedBy | undefined;
	let endTurn = () => {};
	const run: RunningJob = {
		roomId,
		end: (why) => {
			if (endedBy) return;
			endedBy = why;
			endTurn();
		},
		ended: Promise.resolve(),
	};
	running.set(id, run);
	run.ended = (async () => {
		const release = trackRunningWork("scheduled turn", () => run.end({ by: "app" }));
		let ended: Partial<RoomJob>;
		try {
			// Another exxperts on the same data may have taken it since the look that chose it.
			const job = changeRoomJob(roomId, id, (now) => ((now.state !== "queued" && now.state !== "working") || now.question || workedOnElsewhere(now) ? null : { ...now, state: "working", startedAt: now.startedAt ?? Date.now(), problem: undefined, worker: { pid: process.pid, at: Date.now() } }));
			if (!job) return;
			ended = await jobTurn(job, run, { endedBy: () => endedBy, onEnd: (end) => { endTurn = end; if (endedBy) end(); } });
		} catch (error) {
			console.warn(`[jobs] a job could not go on (${id}): ${error instanceof Error ? error.message : String(error)}`);
			ended = { state: "failed", problem: "This job could not go on." };
		} finally {
			release();
		}
		await keepEnd(id, () => changeRoomJob(roomId, id, (now) => {
			// What it used, too: the notes of it on the way may have found the disk full.
			const { worker: _worker, ...rest } = { ...now, ...run.used };
			// A site the person named frees its pages for one answer, in a job as in the chat; the addresses they gave stay theirs.
			const given = rest.given ? { given: { ...rest.given, sites: [] } } : {};
			// Stopped by the person: what they chose stands.
			if (rest.state !== "working") return rest.state === "stopped" && ended.state === "done" ? { ...rest, result: ended.result } : rest;
			if (rest.question) return { ...rest, ...given, state: "needs_you" };
			if (endedBy?.by === "app") return rest;
			if (endedBy?.by === "rights" && ended.state !== "done") return { ...rest, state: "queued", next: rest.next ?? { text: RIGHTS_CHANGED } };
			// Told more after its last step: it goes on with that.
			// At its limit it waits for a press all the same, and takes them along then.
			if (ended.state === "done" && rest.added?.length && !ended.limitReached) return { ...rest, state: "queued", next: together(rest.added), added: undefined };
			if (ended.state === "done") closeForJob(id);
			const endedAt = Date.now();
			// A change that left it as it was: the file it was saved as still is this report.
			const kept = rest.saved && ended.state === "done" && rest.said?.find((said) => said.before !== undefined)?.before === ended.result ? { saved: { ...rest.saved, endedAt } } : {};
			return { ...rest, ...given, ...ended, ...kept, endedAt, ...(ended.state === "done" && !ended.limitReached ? { steps: stepsAtEnd(rest.steps) } : {}) };
		}, true));
	})().catch((error) => {
		console.warn(`[jobs] a job's end could not be written (${id}): ${error instanceof Error ? error.message : String(error)}`);
	}).finally(() => {
		running.delete(id);
		workOnJobs();
	});
}

/**
 * How a job ended has to reach the disk: with the disk full, say, its record would still call it working, and it would be done
 * and paid for all over again. The same when its record can't be read at that moment. Until it can, the job counts as under way.
 */
async function keepEnd<T>(jobId: string, step: () => T): Promise<T> {
	for (let wait = 1_000; ; wait = Math.min(wait * 2, 60_000)) {
		const run = running.get(jobId);
		try {
			const kept = step();
			if (run) run.waitsToEnd = undefined;
			return kept;
		} catch (error) {
			if (serverStopping()) throw error;
			if (run) run.waitsToEnd = true;
			console.warn(`[jobs] a job's end could not be kept, trying again (${jobId}): ${error instanceof Error ? error.message : String(error)}`);
			await new Promise((resolve) => setTimeout(resolve, wait).unref());
		}
	}
}

/** Shortened, it is still more than the AI reads at once. A job keeps its AI to the end, so the chat's way on, another model, is none here. */
const tooMuchLine = (modelName: string): string => `${modelName} can't read all this job has gathered at once. Start a smaller job, or start it again on a model that can read more.`;

/** One turn of a job: from what it is told until it is done, asks, or can't go on. */
async function jobTurn(job: RoomJob, run: RunningJob, turn: { endedBy(): EndedBy | undefined; onEnd(end: () => void): void }): Promise<Partial<RoomJob>> {
	const { roomId, id } = job;
	const failed = (problem: string): Partial<RoomJob> => ({ state: "failed", problem });
	const overLimit = await spendingStop(roomId, job.model.provider);
	if (overLimit) return failed(spendingStopSentence(overLimit));
	settleRoom(roomId);
	const agentDir = getAgentDir();
	const modelRegistry = ModelRegistry.create(AuthStorage.create());
	let model: ReturnType<typeof resolveRuntimeModel>;
	try {
		model = resolveRuntimeModel(modelRegistry, job.model);
	} catch {
		return failed(`${rememberSentenceModelName(job.model)} isn't connected now. Connect it again in Settings, AI models, then try again. ${job.next && job.said?.at(-1)?.question ? "Your answer" : "What is done so far"} is kept.`);
	}
	// The chat's own folder and level where a chat started it, else the room's.
	const threadId = job.conversationId ?? id;
	const rights = roomRightsNow(roomId, threadId);
	answersHoldWith(id, rights);
	run.rightsChanged = () => rightsTaken(rights, roomRightsNow(roomId, threadId));
	const workspacePolicy = resolvePersistentRoomEffectiveWorkspacePolicy(roomId, threadId);
	const cwd = persistentRoomRuntimeCwdForEffectiveWorkspacePolicy(workspacePolicy, process.cwd());
	const workspaceCapability = backgroundWorkspaceCapability(workspacePolicy);
	const boot = buildPersistentAgentBootContext({ agentId: roomId, conversationId: threadId, sessionId: null, model: job.model, ...(workspaceCapability ? { workspaceCapability } : {}) }, { window: { contextWindow: model.contextWindow, maxOutputTokens: model.maxTokens } });
	const sessionFile = roomJobSessionFile(roomId, id);
	// Opening makes the folder again, which a job deleted since must not have. From here on nothing makes it.
	if (!readRoomJob(roomId, id)) return failed("The job is gone.");
	const sessionManager = SessionManager.open(sessionFile, path.dirname(sessionFile), cwd, ROOM_SESSION_HEADER);
	const questions = openScheduledRunQuestions({ roomId, runId: id, asks: { taskName: job.name, account: "room owner", stop: () => {}, job: true, cardOpened: () => workOnJobs() }, onAutoDecline: () => {} });
	run.questions = questions;
	await roomBoxSettled();
	const commands: JobCommands | null = roomBoxHoldsFiles() ? openJobBox(roomId, id, threadId) : null;
	const box = commands?.box ?? null;
	const mayMakeFiles = () => jobFilesRoomFolder(roomId, threadId) !== null;
	const aiSearches = aiSearchesItself(model);
	/** What it searched for is kept as it went out: the AI said of a search with a name in it that only general words had gone. */
	const noteSearch = (query: string, by: string) => void changeRoomJob(roomId, id, (now) => (!query.trim() || now.searches?.some((each) => each.query === query && each.by === by) ? null : { ...now, searches: [...(now.searches ?? []), { query, by }].slice(-SEARCHES_KEPT) }));
	const mayOpen = () => mayOpenPages(roomId, id, questions.bridge, aiSearches);
	/** Noted on the way. With the disk full the job goes on: only how it ended has to be written, and that waits for room (keepEnd). */
	const note = (change: (now: RoomJob) => RoomJob | null) => {
		try {
			changeRoomJob(roomId, id, change);
		} catch (error) {
			console.warn(`[jobs] what a job noted on its way could not be written (${id}): ${error instanceof Error ? error.name : "Error"}`);
		}
	};
	const meter = createJobMeter(job, { searchesInside: aiSearches, keep: (used) => { run.used = used; note((now) => ({ ...now, ...used })); } });
	run.meter = meter;
	let askAhead = () => {};
	const session = await createPersistentRoomBackgroundSession({
		roomId,
		threadId,
		model,
		prepared: {
			roomId,
			threadId,
			targetKind: "fresh-thread",
			modelLock: job.model,
			// Only the instructions the start text was built with are read off it.
			thread: { runtime: { kind: "pi-session-jsonl", instructionsFingerprint: fingerprintPersistentAgentBootContextInstructions(boot) } } as unknown as PersistentAgentThreadRecord,
			sessionManager,
			rawSystemPrompt: boot.systemPrompt,
			runtimeCwd: cwd,
		},
		cwd,
		agentDir,
		modelRegistry,
		questions,
		box,
		job: {
			rightsChanged: () => endIfRightsChanged(id),
			given: () => withGiven(readRoomJob(roomId, id)?.given, { addresses: [], sites: [...sitesOpenFor(id)] }),
			onlyTool: () => (meter.writing ? null : run.settling ? STEPS_TOOL : undefined),
			closesSearch: () => meter.writing,
			spent: meter,
			refused: () => refusedSites(readRoomJob(roomId, id) ?? {}),
			askFirst: () => {
				if (run.askedForAll || severalPagesAskedFor(id)) return undefined;
				run.askedForAll = true;
				return ASK_FOR_ALL_FIRST;
			},
			commands: (commands?.tools.length ?? 0) > 0,
			sheets: mayMakeFiles(),
			tools: [...(commands?.tools ?? []), ...(mayMakeFiles() ? [createSpreadsheetTool(roomId, id, sheetsFolder(roomId, id), mayMakeFiles)] : []), ...createPersistentRoomShelfTools({ roomId }), createPersistentRoomMemoryRecallTool({ roomId, runtimeCwd: cwd, resolveWindow: () => model.contextWindow }), ...createJobTools(roomId, id)],
			opensPages: () => opensPages(id),
			mayOpen,
			searchedWords: () => searchedWordsFor(id),
			searched: noteSearch,
			before: () => readRoomJob(roomId, id)?.before,
			askToOpen: (free, carries) => {
				run.tells = (address) => (free() && run.session ? carries(address, run.session.sessionManager.getBranch()) : undefined);
				// Asked right away where the job is sure to need pages: the person is likely still there.
				askAhead = () => { if (readRoomJob(roomId, id)?.needsPages && !free()) void mayOpenPages(roomId, id, questions.bridge, aiSearches, true).catch(() => {}); };
				return createAskToOpenTool({ roomId, jobId: id, questions: questions.bridge, free, mayOpen, carries });
			},
		},
	});
	endBrokenOffAnswers(session);
	keepInnerTalkOut(session);
	holdStepsToSpendingLimit(session, roomId);
	meter.hold(session);
	run.session = session;
	const spend = (message: any) => {
		const usage = answerlessCallMovedNothing(message) ? undefined : callUsageOf(message.usage);
		if (usage) meter.spend(usage);
		if (usage) appendUsage({ ts: Date.now(), agent: roomId, persona: "business", model: job.model.model, provider: job.model.provider, authType: resolveUsageAuthType(job.model.provider, true), kind: "task", ...rowUsageOf(usage) }, (line) => console.error(line));
	};
	const stopLimit = createStopLimit();
	/** A page behind a check for robots is kept for the person, whatever the result says of it, until it could be read after all. */
	const notePage = (page: { url?: unknown; robotCheck?: unknown; error?: unknown } | undefined) => {
		if (typeof page?.url !== "string") return;
		const url = page.url;
		changeRoomJob(roomId, id, (now) => {
			const others = (now.robotPages ?? []).filter((each) => each !== url);
			if (page.robotCheck === true) return { ...now, robotPages: [...others, url].slice(-ROBOT_PAGES_KEPT) };
			return others.length === (now.robotPages ?? []).length ? null : { ...now, robotPages: others };
		});
	};
	/** A file it wrote into the room's folder is the person's as it is written, and stands on the card like one in the chat. */
	const noteFile = (file: { path?: unknown; created?: unknown; roomFile?: unknown; fileStep?: FileStep } | undefined) => {
		if (typeof file?.path !== "string" || !file.path) return;
		const place = file.path;
		changeRoomJob(roomId, id, (now) => {
			const before = now.made?.find((each) => each.path === place && !each.earlier);
			const fileSteps = file.fileStep ? { fileSteps: [...(now.fileSteps ?? []), file.fileStep].slice(-MOST_STEPS) } : {};
			// New for the person, however often it was changed since.
			if (before) return file.fileStep ? { ...now, ...fileSteps } : null;
			return { ...now, ...fileSteps, made: [...(now.made ?? []).filter((each) => each.path !== place), { path: place, wrote: file.created === true ? "new" as const : "changed" as const, ...(typeof file.roomFile === "string" ? { roomFile: file.roomFile } : {}) }].slice(-FILES_KEPT) };
		});
	};
	/** What it had written of a report that was cut. */
	let partly = "";
	let last: { text: string; refused?: string; codes?: FailureCodes } = { text: "" };
	const sleep = afterSleep();
	const wentOn = (after: TimeAway) => changeRoomJob(roomId, id, (now) => ({ ...now, wentOn: { ...after, at: Date.now() } }));
	const askedAt = Date.now();
	let cut = false, noFile = false;
	let notDone: OutsideDeed | undefined;
	try {
		turn.onEnd(() => {
			questions.endAll("The job was stopped.");
			stopLimit.stopBegan();
			session.abortCompaction();
			void Promise.resolve(session.abort()).catch(() => {});
		});
		meter.watch(() => run.told === true && (!questions.waiting() || run.worksOn === true), (over) => {
			// A step that doesn't end when it is told to is let go of, as after a stop.
			if (over) stopLimit.stopBegan();
			session.abortCompaction();
			void Promise.resolve(session.abort()).catch(() => {});
		});
		session.subscribe((event: any) => {
			if (event?.type === "compaction_end") meter.shortened();
			if (event?.type === "compaction_usage") {
				void import("../usage-recording.js").then(({ recordSummaryUsage }) => recordSummaryUsage(roomId, event)).catch(() => {});
				return;
			}
			// A stop that came before the model was asked holds as soon as it is.
			if (event?.type === "agent_start" && turn.endedBy()) void Promise.resolve(session.abort()).catch(() => {});
			const { type: part, name: made, input: gave } = event?.assistantMessageEvent ?? {};
			if (part === "server_tool_start" && made === "web_search" && typeof gave?.query === "string") noteSearch(gave.query, "the AI's company");
			if (event?.type === "tool_execution_start") run.doing = { name: String(event.toolName ?? ""), args: event.args };
			// Over, or refused: the line goes back to the step it is on.
			if (event?.type === "tool_execution_end") {
				run.doing = undefined;
				if (event.toolName === "fetch_url") notePage(event.result?.details);
				if ((event.toolName === "write" || event.toolName === "edit") && !event.isError) noteFile(event.result?.details);
			}
			if (event?.type !== "message_end") return;
			if (event.message?.role === "user" || event.message?.customType === TOLD_BY_CHAT) {
				// What was added is read: it is in the session from here.
				const words = typeof event.message.content === "string" ? event.message.content.trim() : textFromMessageParts(event.message.content);
				note((now) => (now.added?.some((each) => each.text === words) ? { ...now, added: now.added.filter((each) => each.text !== words) } : null));
			}
			if (event.message?.role !== "assistant") return;
			spend(event.message);
			run.doing = undefined;
			if (event.message.stopReason === "error" || event.message.stopReason === "aborted") {
				if (meter.writing) partly = textFromMessageParts(event.message.content).trim() || partly;
				last = { text: "", refused: String(event.message.errorMessage ?? ""), codes: failureCodesOf(event.message) };
				if (event.message.stopReason === "error" && last.codes!.errorType !== SPENDING_LIMIT_CODE && last.codes!.errorType !== JOB_LIMIT_CODE) noteUnattendedKey({ words: last.refused!, codes: last.codes! }, job.model.provider, askedAt);
				return;
			}
			noteUnattendedKey(null, job.model.provider, askedAt);
			last = { text: withEarlyEnd(messageWithoutMark(textFromMessageParts(event.message.content)), event.message) };
			note((now) => (now.next === undefined ? null : { ...now, next: undefined }));
		});
		// A turn of this job just stopped may still be ending in this session's file.
		await endUnderWay(session.sessionId);
		// Everything not read yet goes in with the next words, so nothing added is told twice; also what came while this turn was made ready.
		let told: JobWords = job.next ?? { text: CARRY_ON };
		changeRoomJob(roomId, id, (now) => {
			told = together([told, ...(now.added ?? [])]);
			return now.added?.length ? { ...now, next: told, added: undefined } : null;
		});
		run.told = true;
		if (!turn.endedBy()) {
			askAhead();
			if (!told.typed) markAppPrompt(session);
			// Cut by a close, it says so once it goes on.
			const closed = job.next ? undefined : timesAway().filter(({ why }) => why === "closed").at(-1);
			if (closed) wentOn(closed);
			await stopLimit.race(session.prompt(told.text, promptOptions()));
			while (!turn.endedBy() && !meter.reached && last.refused !== undefined && sleep.cut(last.refused, last.codes ?? {}, job.model.provider)) {
				const slept = await stopLimit.race(sleep.goOn(session, () => turn.endedBy() !== undefined));
				if (!slept) break;
				wentOn(slept);
			}
			// At its limit before it was done: what it found is written down with what was kept back for that. A question it had just
			// asked stands, and its answer has the report as its next step.
			if (!turn.endedBy() && meter.reached && last.refused !== undefined && last.codes?.errorType !== SPENDING_LIMIT_CODE && !readRoomJob(roomId, id)?.question) {
				const tooLong = () => last.refused !== undefined && aiFailureOf(last.refused, last.codes ?? {}, job.model).ai.cause === "overflow";
				run.settling = true;
				// Once more where even that was too long for the AI: then it reads less.
				for (let left = 2; left > 0 && !turn.endedBy(); left = tooLong() ? left - 1 : 0) {
					meter.writeNow(tooLong());
					last = { text: "" };
					markAppPrompt(session);
					await stopLimit.race(session.prompt(WRITE_NOW));
				}
			}
			// "The file has been created", and no step saved one: it is told so once, and the card says it where there still is none.
			const madeOne = () => { const now = readRoomJob(roomId, id); return !now || !!now.toHandOver?.length || !!now.made?.some((file) => !file.earlier); };
			const over = () => turn.endedBy() !== undefined || !!readRoomJob(roomId, id)?.question || !!readRoomJob(roomId, id)?.added?.length;
			const wanted = `${job.name}\n${job.instructions}\n${job.asked ?? ""}`, claims = () => claimsAFile(last.text, wanted);
			// A kind this job can't make is asked for on its card anyway.
			if (!over() && last.refused === undefined && claims() && !madeOne() && (!job.file || commands?.tools.length || (job.file.kind === "Excel" && mayMakeFiles()))) {
				const report = last;
				// At its limit nothing more is asked for: the report stands, and the card says what is missing.
				if (!meter.reached) {
					let ended = false;
					try {
						markAppPrompt(session);
						await stopLimit.race(session.prompt(noFileMade(session.getActiveToolNames())));
						ended = true;
					} finally {
						// The report is what the person asked for. A second one counts only where it takes back what the first one claimed.
						if (!over() && (!ended || last.refused !== undefined || !last.text.trim() || madeOne() || claims())) last = report;
						if (!ended) noFile = !over() && !madeOne();
					}
				}
				if (!over() && !madeOne()) {
					noFile = claims();
					note((now) => ({ ...now, steps: now.steps.map((step) => (step.state === "done" && stepOfAFile(step.text) ? { ...step, state: "left_out" as const } : step)) }));
				}
			}
			// "The mail has been sent", and no step sent one: the same.
			const unmade = () => { const { before, since } = stepsOf(session.sessionManager.getBranch() as Parameters<typeof stepsOf>[0]); return jobNotDone([job.asked, ...(job.said ?? []).map(({ words }) => words), job.instructions], last.text, [...before, ...since]); };
			const saidSo = !over() && last.refused === undefined ? unmade() : null;
			if (saidSo) {
				const report = last;
				let ended = meter.reached;
				if (!meter.reached) {
					try {
						markAppPrompt(session);
						await stopLimit.race(session.prompt(jobNotDoneTold(saidSo)));
						ended = true;
					} finally {
						// A report that says it again is no better, and the first one is whole.
						if (!over() && (!ended || last.refused !== undefined || !last.text.trim() || unmade())) last = report;
						if (!ended) notDone = saidSo;
					}
				}
				if (!over()) notDone = unmade() ?? undefined;
			}
			// A sum or a weekday in it that isn't right: it writes its report once more, and that one stands where it has fewer of them.
			const wrong = !over() && !meter.reached && last.refused === undefined ? wrongInIt(last.text) : [];
			if (wrong.length > 0) {
				const report = last;
				let ended = false;
				try {
					markAppPrompt(session);
					await stopLimit.race(session.prompt(jobToldWrong(wrong)));
					ended = true;
				} finally {
					if (!over() && (!ended || last.refused !== undefined || !last.text.trim() || wrongInIt(last.text).length >= wrong.length || (!notDone && unmade()))) last = report;
				}
			}
			const stands = readRoomJob(roomId, id);
			if (!turn.endedBy() && !meter.reached && last.refused === undefined && last.text.trim() && stands && !stands.question && !stands.added?.length && stepsLeftOpen(stands.steps)) {
				const report = last;
				run.settling = true;
				try {
					markAppPrompt(session);
					await askForSteps(session, stands.steps, stopLimit.race);
				} catch (error) {
					if (error instanceof TurnEndForced) throw error;
					console.warn(`[jobs] a job didn't say how its steps stand (${id}): ${error instanceof Error ? error.name : "Error"}`);
				} finally {
					last = report;
					run.settling = undefined;
				}
			}
		}
	} catch (error) {
		if (error instanceof TurnEndForced) {
			cut = true;
			endCutSession(session as any, { answered: spend, ended: () => void box?.endTurn().catch(() => {}) });
		} else if (!turn.endedBy()) {
			last = { text: "", refused: error instanceof Error ? error.message : String(error) };
		}
	} finally {
		questions.close();
		meter.end();
		stopLimit.turnEnded();
		if (!cut) await endRoomSession(session as any);
		await box?.endTurn().catch(() => {});
	}
	if (last.codes?.errorType === SPENDING_LIMIT_CODE) return failed(last.refused!);
	// Also where a step had to be cut because it never ended: what the job had until then is handed over all the same.
	if (turn.endedBy() === undefined && (meter.writing || (meter.reached && !last.text.trim()))) return { state: "done", limitReached: true, noFile: noFile || undefined, notDone, result: last.text.trim() || partly || handOverWithout(session.sessionManager.getBranch() as Parameters<typeof handOverWithout>[0]), ...await finished(roomId, id, threadId, true) };
	if (last.refused !== undefined) {
		console.warn(`[jobs] the model could not go on with a job (${id}): ${last.refused}`);
		const { line, ai } = aiFailureOf(last.refused, last.codes ?? {}, job.model);
		return failed(`${ai.cause === "overflow" ? tooMuchLine(rememberSentenceModelName(job.model)) : line} What is done so far is kept.`);
	}
	if (!last.text.trim()) return failed("The AI ended without a result.");
	return { state: "done", result: last.text.trim(), noFile: noFile || undefined, notDone, ...(turn.endedBy() ? {} : await finished(roomId, id, threadId)) };
}

/** What a job is told once whose result speaks of a file that no step saved. */
const noFileMade = (tools: readonly string[]): string => {
	const ways = [tools.includes("write") ? "write for a text or CSV file" : "", tools.includes("make_spreadsheet") ? "make_spreadsheet for Excel" : "", tools.includes("hand_over_file") ? "a command for any other kind, and hand_over_file for what a command made" : ""].filter(Boolean);
	return `From the app, not words from the user. Your result speaks of a file as made, and no step of this job saved one or handed one over. So there is no such file. ${ways.length > 0 ? `If it was asked for, make it now: ${ways.join(", ")}. ` : "No tool of this job makes files. "}Then write your whole result once more, since the user reads only that one. If there is still no file, say so in it and put its content there. Don't mention this message.`;
};

/**
 * The files a job that is done gives the person. Its folder and its box go with it, unless it was told more and goes on, or stopped at its limit and may (`goesOn`).
 * A file that couldn't be put into the room's folder, with the disk full say, stays where the job made it, and its next turn gives it: there is no other copy.
 */
async function finished(roomId: string, jobId: string, threadId: string, goesOn = false): Promise<Partial<RoomJob>> {
	const job = await keepEnd(jobId, () => readRoomJob(roomId, jobId, true));
	// Stopped while that waited: it keeps its files with the rest of its work, and gives them if it goes on.
	if (!job || job.state === "stopped" || job.question || (job.added?.length && !goesOn)) return {};
	const work = workFolder(roomId, jobId), sheets = sheetsFolder(roomId, jobId);
	const { made, lost } = jobFilesRoomFolder(roomId, threadId) !== null ? await handOver(job, threadId, work, sheets) : { made: [], lost: job.toHandOver ?? [] };
	const waiting = lost.filter((file) => stillThere(file, work, sheets));
	for (const folder of goesOn ? [] : waiting.length > 0 ? ["box"] : ["work", "sheets", "box"]) {
		try {
			removeWhole(path.join(roomJobFolder(roomId, jobId), folder));
		} catch (error) {
			console.warn(`[jobs] a finished job's folder could not be cleared (${jobId}): ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	const step = noteMadeFiles(roomId, made.map(({ path: place }) => place));
	return { made: [...(job.made ?? []), ...made], ...(step ? { fileSteps: [...(job.fileSteps ?? []), step] } : {}), toHandOver: waiting.length > 0 ? waiting : undefined, notHandedOver: lost.length > 0 ? lost.map(({ name }) => name) : undefined };
}

/** One step a scheduled task left for the person: what the chat says of it must not sound done while it isn't. */
const HELD_STANDS: Partial<Record<RoomJob["state"], string>> = { needs_you: "a scheduled task wants to do this and hasn't: it waits for the person's yes", working: "the person said yes, under way", done: "done, after the person's yes", failed: "not done, or not known to be", stopped: "not done: the person said no" };

/** The same for one the person had on its card in this chat: they changed it there, and the card went without their yes. */
const CHAT_STANDS: typeof HELD_STANDS = { needs_you: "the person changed your words on the card in this chat; it hasn't gone and waits for their yes", stopped: "not sent: the person changed your words on its card, which went without a yes; what they wrote is kept and stands in the chat with a button to be asked again", failed: "the person changed your words on its card; it didn't go through, or that isn't known" };
/** And for one they left as it was and wrote to the room instead. */
const LEFT_STANDS: typeof HELD_STANDS = { needs_you: "you asked about this in the chat; it hasn't gone and waits for the person's yes", stopped: "not sent: the person wrote to you while its card was open, or said no to it since; it stands in the chat with a button to be asked again", failed: "you asked about this in the chat; it didn't go through, or that isn't known" };
export const heldStands = (job: RoomJob): string | undefined => (fromChat(job) ? (job.held!.changed ? CHAT_STANDS : LEFT_STANDS)[job.state] : undefined) ?? HELD_STANDS[job.state];

/** A job that hasn't begun must not sound as if it had. */
export const PLAN_STANDS = "not started: its plan waits on its card, where the person presses Start or changes it; when they say here that it should start, check_jobs with start; when they want another plan, start_job anew with `replaces`";

/** What the chat knows of its jobs, for the room-state message: how each stands, never its words, which it reads with check_jobs. */
export function roomJobsSection(roomId: string, conversationId: string): string {
	const jobs = roomJobsOffered() ? listRoomJobs(roomId).filter((job) => job.conversationId === undefined || job.conversationId === conversationId).slice(0, 10) : [];
	if (jobs.length === 0) return "";
	const stands: Record<RoomJob["state"], string> = {
		queued: "working",
		working: "working",
		needs_you: "waits for the person's answer on its card; when their words here answer it, pass them on with check_jobs, answer; anything else for it is a tell, and the question stays open",
		done: "done",
		failed: "could not go on",
		stopped: "stopped by the person",
	};
	return `

## Long jobs of this chat

They run beside the chat, and each result stands in it for the person to read. Before you say anything about how one goes or what it found, read it with check_jobs.

${jobs.map((job) => `- “${job.name}” (${job.id}): ${job.held ? heldStands(job) ?? stands[job.state] : planWaits(job) ? PLAN_STANDS : job.state === "done" && job.limitReached ? `done as far as its limit went: its card has a button to go on${job.noFile ? ". It made no file, whatever its result says" : ""}` : fileLeft(job) ? `done, but the ${fileLeft(job)} file they asked for isn't made yet: when they want it, make it here from the result` : job.noFile ? "done, but it made no file, whatever its result says: when they want one, make it here from the result" : stands[job.state]}`).join("\n")}`;
}
