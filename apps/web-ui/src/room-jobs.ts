import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { RoomJobView } from "../../web-server/src/room-jobs/job-view";
import { apiFetch, COMES_LAST, ServiceUnreachableError, serverSentence } from "./api";
import { noConnectionNow, sendOnceBack, useNoConnection } from "./phone/connection";

/**
 * The long jobs of every room, read once for whatever shows them: the room, All rooms, and Scheduled for what its tasks left. Read often while one
 * works or asks (the answer may be given on another screen), seldom while none does, and not at all with nothing on screen that shows them.
 */
export type RoomJob = RoomJobView;
export interface RoomJobs { jobs: readonly RoomJob[]; roomNames: ReadonlyMap<string, string> }

const WORKS_EVERY_MS = 1_500;
const RESTS_EVERY_MS = 10_000;

let shown: RoomJobs | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let offered = true;
// A read shows only what no later read or change has overtaken.
let turn = 0;
const listeners = new Set<() => void>();

function show(next: RoomJobs): void {
	if (JSON.stringify([next.jobs, [...next.roomNames]]) === JSON.stringify(shown && [shown.jobs, [...shown.roomNames]])) return;
	shown = next;
	for (const listener of listeners) listener();
}

export const jobActive = (job: RoomJob): boolean => job.state === "waiting" || job.state === "working" || job.state === "needs_you";

export async function readRoomJobs(): Promise<void> {
	clearTimeout(timer);
	const mine = ++turn;
	try {
		const response = await apiFetch("/api/room-jobs", COMES_LAST);
		if (!response.ok) throw new Error(String(response.status));
		const read = await response.json() as { jobs: RoomJob[]; rooms?: Array<{ id: string; displayName: string }> };
		offered = read.rooms !== undefined;
		if (mine === turn) show({ jobs: read.jobs, roomNames: new Map((read.rooms ?? []).map((room) => [room.id, room.displayName])) });
	} catch {
		// What was shown stays: the next read says how it stands.
	}
	if (mine === turn && listeners.size > 0 && offered) timer = setTimeout(() => void readRoomJobs(), !document.hidden && shown?.jobs.some(jobActive) ? WORKS_EVERY_MS : RESTS_EVERY_MS);
}

/** A step of the room ended: it may have written to somebody a mail still waits for, and its card has to say so before a yes. */
export function readRoomJobsIfOneWaits(): void {
	if (shown?.jobs.some((job) => job.held && job.state === "needs_you")) void readRoomJobs();
}

// Back in front of the person, as from a notification that a job is done: what stands here may be long over.
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (!document.hidden && listeners.size > 0 && offered) void readRoomJobs(); });

function watch(listener: () => void): () => void {
	listeners.add(listener);
	if (listeners.size === 1) void readRoomJobs();
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0) clearTimeout(timer);
	};
}

/** For what isn't drawn, as a voice conversation: told now and whenever they change, until the function it returns is called. */
export function watchRoomJobs(onJobs: (jobs: readonly RoomJob[]) => void): () => void {
	const tell = () => { if (shown) onJobs(shown.jobs); };
	const stop = watch(tell);
	tell();
	return stop;
}

export const useRoomJobs = (): RoomJobs | null => useSyncExternalStore(watch, () => shown);

/** Whether a job of this room waits for the person: the room then says so at its top and in the list, whatever its chat does. */
export const useJobAsksIn = (roomId: string | null | undefined): boolean => useSyncExternalStore(watch, () => shown?.jobs.some((job) => job.roomId === roomId && job.state === "needs_you") ?? false);

/** The mails and other changes that wait for a yes right over this room's message box, by their ids in one line; "" for none. */
export const useHeldAsksIn = (roomId: string | null | undefined): string => useSyncExternalStore(watch, () => shown?.jobs.filter((job) => job.roomId === roomId && job.state === "needs_you" && job.held?.parts !== undefined).map((job) => job.id).join(" ") ?? "");
/** Whether the person has pressed the button of one of them since. */
export const oneOfThemWent = (heldAsks: string): boolean => shown?.jobs.some((job) => heldAsks.split(" ").includes(job.id) && (job.state === "working" || job.state === "done")) ?? false;

/** Where every job stands, what it asks and whether its end was read, as one word: it moves only when a room's row may have. */
const standing = (): string | null => shown && shown.jobs.map((job) => `${job.id} ${job.state} ${job.card?.id ?? job.question?.askedAt ?? ""}${!jobActive(job) && !job.seen ? " new" : ""}`).join("\n");

/**
 * Runs `reread` whenever a job begins, asks, goes on, ends or was read. The list of rooms says which room waits for the
 * person or has a report for them, and nothing else tells the page that a job has changed that.
 */
export function useRereadAsJobsMove(reread: () => void): void {
	const now = useSyncExternalStore(watch, standing);
	const [last, latest] = [useRef<string | null>(null), useRef(reread)];
	latest.current = reread;
	useEffect(() => {
		if (now === null) return;
		// The page's first list of rooms was read about when the jobs were: only what moves after it counts, and what asks already.
		if (last.current !== null || / (?:needs_you|working|waiting) | new$/m.test(now)) latest.current();
		last.current = now;
	}, [now]);
}

const JOB_FAILED = "That didn't go through. Try again.";
/** A yes, a Stop or a new job isn't kept for later: by then the person may think otherwise. */
const NO_CONNECTION = "Not sent: there is no connection. This one never goes out later by itself, so press again once it's back.";
/** The same once it is back. */
export const PRESS_AGAIN = "The connection is back. Press again if you still want this.";
/** No answer came, in words for the person. */
export class JobNotReached extends ServiceUnreachableError {
	/** For want of a connection. */
	readonly unsent: boolean;
	constructor() {
		super();
		this.unsent = noConnectionNow();
		this.message = this.unsent ? NO_CONNECTION : JOB_FAILED;
	}
}

async function send(url: string, method: "POST" | "DELETE", body?: unknown): Promise<{ job?: RoomJob }> {
	turn += 1;
	try {
		const response = await apiFetch(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => null);
		if (!response) throw new JobNotReached();
		const answer = await response.json().catch(() => null) as { job?: RoomJob; error?: string } | null;
		if (answer?.job && shown) show({ ...shown, jobs: shown.jobs.some((job) => job.id === answer.job!.id) ? shown.jobs.map((job) => (job.id === answer.job!.id ? answer.job! : job)) : [answer.job, ...shown.jobs] });
		if (!response.ok) throw new Error(serverSentence(answer) ?? JOB_FAILED);
		return answer ?? {};
	} finally {
		void readRoomJobs();
	}
}

const jobUrl = (job: Pick<RoomJob, "roomId" | "id">) => `/api/persistent-agents/${encodeURIComponent(job.roomId)}/jobs/${encodeURIComponent(job.id)}`;

/** `spoken`: heard by the microphone, which may have misheard an address or heard somebody else. */
export type JobDo = { do: "answer" | "tell"; words: string; /** The question the words answer, so that they answer no later one. */ askedAt?: number; spoken?: true } | { do: "again" | "more" | "stop" | "seen" | "file" | "ask-for-pages" } | { do: "open"; sites: string[] } | { do: "saved"; name: string } | { do: "card"; card: string; answer: { value: unknown } | { notNow: true }; alsoPages?: string[] };

/** What the person does with a job. Rejects with a line to show. */
export const doWithJob = (job: Pick<RoomJob, "roomId" | "id"> & { scheduled?: RoomJob["scheduled"] }, what: JobDo): Promise<unknown> => (job.scheduled
	? send(`/api/persistent-agents/${encodeURIComponent(job.roomId)}/background-runs/${encodeURIComponent(job.id)}/stop`, "POST", {})
	: send(jobUrl(job), "POST", what));

/** The answers on their way, by the question's job: each shows with its question until the computer has it. */
let answersSent: ReadonlyMap<string, { askedAt: number; words: string }> = new Map();
function setAnswerSent(jobId: string, sent: { askedAt: number; words: string } | null): void {
	const next = new Map(answersSent);
	if (sent) next.set(jobId, sent); else next.delete(jobId);
	answersSent = next;
	for (const listener of [...listeners]) listener();
}
export function useAnswersSent(): (job: Pick<RoomJob, "id" | "question">) => string | null {
	const all = useSyncExternalStore(watch, () => answersSent);
	return (job) => {
		const sent = all.get(job.id);
		return sent && sent.askedAt === job.question?.askedAt ? sent.words : null;
	};
}

/** What a list says of a question answered without a connection. */
export const ANSWER_WAITS = "Your answer waits for the connection";
const NONE: ReadonlySet<string> = new Set();
/** The jobs whose question was answered here and whose answer waits for the connection. */
export function useAnswersWaiting(): ReadonlySet<string> {
	const all = useSyncExternalStore(watch, () => answersSent), jobs = useSyncExternalStore(watch, () => shown), lost = useNoConnection();
	return useMemo(() => (lost && all.size > 0 ? new Set((jobs?.jobs ?? []).filter((job) => all.get(job.id)?.askedAt === job.question?.askedAt).map((job) => job.id)) : NONE), [all, jobs, lost]);
}

/** The rooms as the lists show them: one whose only question was answered here waits for the connection, not for the person. */
export function useAnsweredRooms<T extends { id: string; waitsInJob?: true; waitsForYou?: boolean; asks?: string }>(statuses: T[]): T[] {
	const waiting = useAnswersWaiting(), jobs = useSyncExternalStore(watch, () => shown);
	return useMemo(() => (waiting.size === 0 ? statuses : statuses.map((status) => {
		const asking = status.waitsInJob ? (jobs?.jobs ?? []).filter((job) => job.roomId === status.id && job.state === "needs_you") : [];
		return asking.length > 0 && asking.every((job) => waiting.has(job.id)) ? { ...status, waitsInJob: undefined, waitsForYou: false, asks: undefined } : status;
	})), [statuses, waiting, jobs]);
}

/** Answers a job's question, once: without a connection the answer waits for it. Rejects with a line to show. */
export async function answerJob(question: { roomId: string; jobId: string; askedAt: number }, words: string): Promise<void> {
	const { roomId, jobId, askedAt } = question;
	const mine = { askedAt, words };
	let tries = 0;
	setAnswerSent(jobId, mine);
	try {
		await sendOnceBack(() => { tries += 1; return doWithJob({ roomId, id: jobId }, { do: "answer", words, askedAt }); });
	} catch (error) {
		// Sent again, it may be refused because the first one had arrived and only its receipt was lost.
		const arrived = () => shown?.jobs.find((job) => job.id === jobId)?.said?.some((said) => said.words === words && said.at >= askedAt) === true;
		if (tries < 2 || !arrived()) throw error;
	} finally {
		if (answersSent.get(jobId) === mine) setAnswerSent(jobId, null);
	}
}
export const deleteJob = (job: RoomJob): Promise<unknown> => send(jobUrl(job), "DELETE");
/** `typed`: the person wrote the words themselves, so the addresses in them open without asking. Never for words an AI suggested. */
export const startJob = (roomId: string, name: string, instructions: string, typed: boolean, requestId?: string): Promise<unknown> => send(`/api/persistent-agents/${encodeURIComponent(roomId)}/jobs`, "POST", { name, instructions, typed, requestId });
