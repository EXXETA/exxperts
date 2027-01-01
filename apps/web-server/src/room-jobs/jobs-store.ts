/**
 * A room's long jobs on disk: one folder per job in the room's own folder, `jobs/<id>`, with `job.json` (what the card
 * shows and what the next start needs) beside `session.jsonl` (what the job read and did). A deleted room takes them
 * along. Everything a restart needs is written before it is acted on, so a job is never only in memory.
 *
 * Writes go to a job that is still there and nowhere else: a job deleted while its answer ran is not brought back.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import type { TimeAway } from "../asleep.js";
import { createPersistentAgentInstance } from "../persistent-agent-store.js";
import type { PersistentAgentModelLock } from "../persistent-agents.js";
import type { AlsoAllowedSite } from "../room-box/also-allowed.js";
import type { WrittenSince } from "../everyday-apps/mail-on-card.js";
import type { ConnectorCard, HeldConnectorCall } from "../web-ui-context.js";
import type { FileStep } from "../room-folder-shapes.js";
import type { OutsideDeed } from "../said-done.js";
import type { JobFileMade, JobSearch, RoomJobQuestion, RoomJobSaid, RoomJobStep } from "./job-view.js";
import { fileAskedFor, isFileKind, type JobFileKind, kindOfFile } from "./job-file.js";
import type { HandedOver } from "./job-hand-over.js";
import type { ChatBefore } from "../carried-words.js";
import type { GivenPages, JobWords } from "./job-words.js";
import type { JobPlan } from "./job-plan.js";
import type { JobLimit } from "./job-plan-words.js";

/** `needs_you` waits for an answer to the job's own question; a card about one step waits while the job is `working`. */
export type RoomJobState = "queued" | "working" | "needs_you" | "done" | "failed" | "stopped";

/** A step the person said no to: a site, or a connector's action by its words. */
export type RoomJobRefused = AlsoAllowedSite | { what: string };

/** What a scheduled task may not do without the person (held-step.ts): the call whole, and its question as the room would ask it. */
export interface HeldStep {
	runId: string;
	/** The person changed it on its card in the chat and didn't send it (chat-words.ts): no task left it. */
	from?: "chat";
	askedAt: number;
	call: HeldConnectorCall;
	/** Its connector was connected or signed in again since the task wrote it, and the person is asked with that said. */
	newAccount?: true;
	/** The person changed its words since the task wrote it; `call` holds theirs. */
	changed?: true;
	/** What went to the same people since it was asked, the newest last. */
	since?: WrittenSince[];
	/** Until when Sent was looked through for such mails, by its own clock. */
	lookedAt?: number;
	/** Counts what changed on the card, so a yes to it as it was before counts for nothing. */
	version?: number;
	card: Pick<ConnectorCard, "title" | "connector" | "sent" | "parts" | "readOnly" | "destructive">;
}

export interface RoomJob {
	version: 1;
	id: string;
	roomId: string;
	/** The chat that started it, which hears how it went; none for one started on the Scheduled page. */
	conversationId?: string;
	name: string;
	instructions: string;
	model: PersistentAgentModelLock;
	steps: RoomJobStep[];
	state: RoomJobState;
	question?: RoomJobQuestion;
	result?: string;
	/** Why it failed or waits, in words for the person. */
	problem?: string;
	/** What the job is told when it next runs. Kept until the model has answered it, so a cut never loses an answer. */
	next?: JobWords;
	/** What the person or the chat added while it worked, until the job has read it. */
	added?: JobWords[];
	/** What the person wrote that this job came of, so two jobs with one name can be told apart. */
	asked?: string;
	/** The person wrote the instructions themselves, so the sites they name are given. */
	typedByPerson?: true;
	/** What it was told since: a change to its result, more while it worked, an answer. The newest last. */
	said?: RoomJobSaid[];
	/** What it was asking when the person stopped it, so it asks that again once carried on: a stop is no answer. */
	unanswered?: string;
	/** What the person said no to, and the job went on without. */
	refused?: RoomJobRefused[];
	/** Pages it couldn't read because the site checks for robots, which only the person can pass. */
	robotPages?: string[];
	/** The last time it went on by itself after this computer slept, or after exxperts was closed. */
	wentOn?: TimeAway & { at: number };
	/** The pages the person gave the chat that started it. */
	given?: GivenPages;
	/** What the chat that gave it its words had read and heard, for what it may tell a new site (carried-words.ts). */
	before?: ChatBefore;
	/** What it searched the web for, as it was sent, each once: the app's own record, whatever the AI says of it. */
	searches?: JobSearch[];
	/** It was started for work on the web, so it asks for its pages right away. */
	needsPages?: true;
	/** The person wants to be asked for its pages: they said so in place of letting it open all. */
	asksForPages?: true;
	/** It is one step that a scheduled task left for the person, and no AI works on it. */
	held?: HeldStep;
	/** Its result as a file of the room's, for the result it ended with at `endedAt`: a later one can be saved again. */
	saved?: { name: string; endedAt: number };
	/** What its commands made for the person, copied into the room's folder once it is done (job-hand-over.ts). */
	toHandOver?: HandedOver[];
	/** The files the person has of it, by their place, and the names of those that couldn't be put there. */
	made?: JobFileMade[];
	/** What each of its steps did to the room's files (room-file-steps.ts), with those before the change last asked for: undoing all means all of it. */
	fileSteps?: FileStep[];
	notHandedOver?: string[];
	/** Its result still says that a file was made, after it was told that there is none (jobs.ts). */
	noFile?: true;
	/** Its result still says that this was done, after it was told that no step did it. */
	notDone?: OutsideDeed;
	/** The file they want of it (job-file.ts), which a job without commands can't make: `asked` once the person had it made from the result. */
	file?: { kind: JobFileKind; asked?: true };
	/** What it answers and where it looks, as the person reads it before they start it (job-plan.ts). */
	plan?: JobPlan;
	/** The most it may use (job-limit.ts). */
	limit?: JobLimit;
	/** What its calls cost in all, where they are paid per use, and how long it worked, in milliseconds. */
	cost?: number;
	worked?: number;
	/** What it had used when the limit last began to count. */
	limitFrom?: { cost: number; worked: number };
	/** Its research ended at the limit, and its result is what it had by then. */
	limitReached?: true;
	/** The page's own id for the press that started it, so one sent again after a lost answer starts no second job. */
	requestId?: string;
	createdAt: number;
	startedAt?: number;
	endedAt?: number;
	/** When the person read how it ended. */
	seenAt?: number;
	/** When the person opened its room after it ended: the room's row then has nothing new to call them for, read or not. */
	roomOpenedAt?: number;
	/** The program working on it now. One whose program is gone goes on by itself. */
	worker?: { pid: number; at: number };
}

export const JOB_NAME_MAX = 80;
export const JOB_INSTRUCTIONS_MAX = 20_000;
export const JOB_STEP_MAX = 160;
export const JOB_STEPS_MAX = 20;
export const JOB_ANSWER_MAX = 20_000;
export const JOB_ASKED_MAX = 300;
const SAID_KEPT = 20;
const JOB_ID = /^job_[a-z0-9]{20}$/;

/** Jobs no list has for now: what the person writes on a card that is still open in the chat (chat-words.ts). */
const aside = new Set<string>();
export const setRoomJobAside = (jobId: string, on: boolean): void => void (on ? aside.add(jobId) : aside.delete(jobId));

export const isRoomJobId = (id: string): boolean => JOB_ID.test(id);
export const jobEnded = (job: Pick<RoomJob, "state">): boolean => job.state === "done" || job.state === "failed" || job.state === "stopped";

const jobsDir = (roomId: string): string => path.join(createPersistentAgentInstance(roomId).rootDir, "jobs");
const jobDir = (roomId: string, jobId: string): string => {
	if (!isRoomJobId(jobId)) throw new Error("not a job");
	return path.join(jobsDir(roomId), jobId);
};
const recordFile = (roomId: string, jobId: string): string => path.join(jobDir(roomId, jobId), "job.json");
export const roomJobSessionFile = (roomId: string, jobId: string): string => path.join(jobDir(roomId, jobId), "session.jsonl");
/** Where a job keeps all it has. */
export const roomJobFolder = jobDir;

/** One line of plain words, cut to `max`. */
export function jobLine(value: unknown, max: number): string {
	const line = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
	return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** Null when there is none. `mustRead`: throws where it is there and can't be read right now, for what must not take that for a job that is gone. */
export function readRoomJob(roomId: string, jobId: string, mustRead = false): RoomJob | null {
	try {
		const job = JSON.parse(fs.readFileSync(recordFile(roomId, jobId), "utf-8")) as RoomJob;
		return job?.version === 1 && job.id === jobId && Array.isArray(job.steps) ? { ...job, roomId } : null;
	} catch (error) {
		// Damaged, which has no code, it stays so: waiting for it would never end.
		const { code } = error as NodeJS.ErrnoException;
		if (mustRead && code && code !== "ENOENT" && code !== "ENOTDIR") throw error;
		return null;
	}
}

/** How many of the room's jobs an AI still has to finish. */
export const unfinishedRoomJobs = (roomId: string): number => listRoomJobs(roomId).filter((job) => !job.held && !jobEnded(job)).length;

/** The room's jobs, newest first. */
export function listRoomJobs(roomId: string): RoomJob[] {
	let names: string[];
	try {
		names = fs.readdirSync(jobsDir(roomId));
	} catch {
		return [];
	}
	return names.filter((name) => isRoomJobId(name) && !aside.has(name)).flatMap((name) => readRoomJob(roomId, name) ?? []).sort((a, b) => b.createdAt - a.createdAt);
}

export function createRoomJob(input: { roomId: string; conversationId?: string; name: string; instructions: string; steps?: readonly string[]; model: PersistentAgentModelLock; given?: GivenPages; before?: ChatBefore; needsPages?: boolean; asked?: string; typed?: boolean; requestId?: string; /** Null where the chat asked for none. */ file?: JobFileKind | null; held?: HeldStep; /** It waits with this until the person starts it. */ plan?: JobPlan; limit?: JobLimit; /** It is over already, and why in words for the person. */ ended?: string }): RoomJob {
	// A step a task left makes no result. Of a job begun elsewhere than in the chat, its words say it.
	const kind = input.held || input.file === null ? undefined : isFileKind(input.file) ? input.file : fileAskedFor(input.name, input.instructions, input.asked);
	const job: RoomJob = {
		version: 1,
		id: `job_${randomBytes(10).toString("hex")}`,
		roomId: input.roomId,
		...(input.conversationId ? { conversationId: input.conversationId } : {}),
		name: jobLine(input.name, JOB_NAME_MAX) || "Long job",
		instructions: input.instructions.trim().slice(0, JOB_INSTRUCTIONS_MAX),
		model: { provider: input.model.provider, model: input.model.model, ...(input.model.label ? { label: input.model.label } : {}) },
		steps: (input.steps ?? []).map((step) => jobLine(step, JOB_STEP_MAX)).filter(Boolean).slice(0, JOB_STEPS_MAX).map((text) => ({ text, state: "next" })),
		state: input.ended !== undefined ? "stopped" : input.held || input.plan ? "needs_you" : "queued",
		...(input.ended !== undefined ? { problem: input.ended, endedAt: Date.now(), seenAt: Date.now() } : {}),
		...(input.held ? { held: input.held } : {}),
		...(input.plan ? { plan: input.plan } : {}),
		...(input.limit ? { limit: input.limit } : {}),
		...(input.requestId ? { requestId: input.requestId } : {}),
		...(input.given ? { given: input.given } : {}),
		...(input.before ? { before: input.before } : {}),
		...(input.needsPages ? { needsPages: true as const } : {}),
		...(input.asked ? { asked: jobLine(input.asked, JOB_ASKED_MAX) } : {}),
		...(input.typed ? { typedByPerson: true as const } : {}),
		...(kind ? { file: { kind } } : {}),
		createdAt: Date.now(),
	};
	fs.mkdirSync(jobDir(job.roomId, job.id), { recursive: true, mode: 0o700 });
	writeFileAtomic(recordFile(job.roomId, job.id), `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 });
	return job;
}

/** The file a finished job was asked for and nobody has made of its result yet. */
export const fileLeft = (job: RoomJob): JobFileKind | undefined => (job.state === "done" && job.result && !job.file?.asked && !job.made?.some((file) => !file.earlier && kindOfFile(file.path) === job.file?.kind) ? job.file?.kind : undefined);

/** Changes a job as it is on disk now. Null when it is gone, or when `change` says there is nothing to change. `mustRead` as for readRoomJob. */
export function changeRoomJob(roomId: string, jobId: string, change: (job: RoomJob) => RoomJob | null, mustRead = false): RoomJob | null {
	return whileAlone(roomId, jobId, () => {
		const now = readRoomJob(roomId, jobId, mustRead);
		const next = now ? change(now) : null;
		if (!next) return null;
		writeFileAtomic(recordFile(roomId, jobId), `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
		return next;
	});
}

/** A change takes milliseconds: a lock older than this was left by a program that ended in the middle of one. */
const LOCK_LEFT_MS = 5_000;
const locked = new Set<string>();
/**
 * One change at a time, also where a second exxperts runs on the same data: both could read a kept mail as still waiting for
 * its yes, and both send it.
 */
function whileAlone<T>(roomId: string, jobId: string, change: () => T | null): T | null {
	const lock = path.join(jobDir(roomId, jobId), "changing");
	// A change made inside another one of the same job is already alone.
	if (locked.has(lock)) return change();
	for (const giveUpAt = Date.now() + 2 * LOCK_LEFT_MS; ;) {
		try {
			fs.mkdirSync(lock, { mode: 0o700 });
			break;
		} catch (error) {
			const { code } = error as NodeJS.ErrnoException;
			// The job is gone, and nothing makes its folder again.
			if (code === "ENOENT") return null;
			// Windows says these of a folder that is just being deleted.
			const going = process.platform === "win32" && (code === "EPERM" || code === "EACCES" || code === "EBUSY");
			if ((code !== "EEXIST" && !going) || Date.now() > giveUpAt) throw error;
			try {
				if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_LEFT_MS) fs.rmSync(lock, { recursive: true, force: true });
			} catch { /* The other one was done just now. */ }
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
		}
	}
	locked.add(lock);
	try {
		return change();
	} finally {
		locked.delete(lock);
		fs.rmSync(lock, { recursive: true, force: true });
	}
}

/** Keeps what a job was told. The result as it was before stays with the newest change alone: one step back is what a person looks for. */
export function withSaid(job: RoomJob, said: RoomJobSaid): RoomJobSaid[] {
	return [...(job.said ?? []).map(({ before, ...each }) => (said.before === undefined && before !== undefined ? { ...each, before } : each)), said].slice(-SAID_KEPT);
}

export function removeRoomJob(roomId: string, jobId: string): void {
	removeWhole(jobDir(roomId, jobId));
}

/** Removes a folder a command had its hands on: one it closed to its owner is opened again first. */
export function removeWhole(folder: string): void {
	try {
		fs.rmSync(folder, { recursive: true, force: true });
	} catch {
		const open = (at: string) => {
			fs.chmodSync(at, 0o700);
			for (const entry of fs.readdirSync(at, { withFileTypes: true })) if (entry.isDirectory()) open(path.join(at, entry.name));
		};
		open(folder);
		fs.rmSync(folder, { recursive: true, force: true });
	}
}
