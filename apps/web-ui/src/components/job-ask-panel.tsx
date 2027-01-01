import { useContext, useMemo, useState } from "react";
import { useNoConnection } from "../phone/connection";
import { doWithJob, JobNotReached, PRESS_AGAIN, type RoomJob } from "../room-jobs";
import type { JobPlanView } from "../../../web-server/src/room-jobs/job-plan-words";
import { finishWriting } from "../everyday-apps/mail-edit";
import type { ChatItem } from "../types";
import { AskPanel } from "./ask-panel";
import { roomAskFields, RoomAsksContext } from "./box-ask-rows";

/* A LONG JOB'S YES IN THE ROOM: the same card, in the same place and with the same keys, as a question of the room's own
   answer. The person learns where to press once. */

export type ApprovalItem = Extract<ChatItem, { kind: "approval" }>;

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** The step a job needs a yes for, as the room's own questions are kept. Every page the yes opens is in its address. */
export function askOfJob(job: RoomJob): ApprovalItem {
	const card = job.card as Record<string, unknown> & { id: string };
	const addresses = [text(card.address) ?? "", ...(job.alsoPages ?? [])].filter(Boolean);
	return {
		kind: "approval", id: card.id, requestId: card.id, uiKind: card.kind, title: card.kind === "plan" ? `Plan: ${job.name}` : text(card.title) ?? "", message: text(card.message), detail: text(card.detail), lasting: card.lasting === true,
		...(addresses.length > 0 ? { address: addresses.join("\n") } : {}), ...(card.kind === "plan" ? { plan: card.plan as JobPlanView } : {}), ...(typeof card.askedAt === "number" ? { askedAt: card.askedAt } : {}), ...roomAskFields(card as Parameters<typeof roomAskFields>[0]),
	} as ApprovalItem;
}

/** Said wherever a yes would go out from another account than the step was written for. */
export const newAccountLine = (connector: string): string => `${connector} was connected or changed again since then. A yes uses the account it is on now.`;

/** The answer to a job's card. It goes with the pages the card showed, and covers no other. */
export const answerJobCard = (job: RoomJob, answer: { value: unknown } | { notNow: true }) => ({ do: "card" as const, card: job.card!.id, answer, ...(job.alsoPages?.length ? { alsoPages: job.alsoPages } : {}) });

/** The no to a job's card, with what was still being written on it: a kept step takes both at once, a job at work one after the other. */
export async function leaveJobCard(job: RoomJob, send: (what: ReturnType<typeof answerJobCard>) => Promise<unknown>): Promise<void> {
	const words = finishWriting(askOfJob(job));
	if (words && (await send(answerJobCard(job, { value: { words, leaving: true } }))) === false) return;
	if (!words || !job.held) await send(answerJobCard(job, { notNow: true }));
}

/** The jobs' cards, the one that has waited longest first. */
export function JobAskPanel({ jobs, roomName, queued }: { jobs: readonly RoomJob[]; roomName: string; /** A message waits to be sent, so the keys are the box's. */ queued: boolean }) {
	const room = useContext(RoomAsksContext);
	const [sent, setSent] = useState<{ id: string; value: unknown } | null>(null);
	const [problem, setProblem] = useState<{ id: string; error: Error } | null>(null);
	const lost = useNoConnection();
	const send = (id: string, answer: { value: unknown } | { notNow: true }) => {
		const job = jobs.find((each) => each.card?.id === id);
		if (!job || sent) return;
		setSent({ id, value: "value" in answer ? answer.value : false });
		setProblem(null);
		void ("value" in answer ? doWithJob(job, answerJobCard(job, answer)) : leaveJobCard(job, (what) => doWithJob(job, what))).catch((error) => setProblem({ id, error: error as Error })).finally(() => setSent(null));
	};
	const asks = useMemo(() => jobs.map((job) => {
		const failed = problem?.id === job.card?.id ? problem?.error : undefined;
		const failure = failed ? (failed instanceof JobNotReached && failed.unsent && !lost ? PRESS_AGAIN : failed.message) : job.held?.newAccount && newAccountLine(job.held.connector);
		return { ...askOfJob(job), ...(failure ? { failure } : {}) };
	}), [jobs, problem, lost]);
	const value = room && { ...room, press: (id: string, value: unknown) => send(id, { value }), pressed: (id: string) => (sent?.id === id ? sent.value : undefined) };
	return <RoomAsksContext.Provider value={value}><AskPanel asks={asks} roomName={roomName} queued={queued} runningCommand={null} ofJob onResolve={(id) => send(id, { notNow: true })} /></RoomAsksContext.Provider>;
}
