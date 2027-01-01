/**
 * What a scheduled task wanted to do with a connector while nobody was there to say yes: a mail to send, an event to move. The
 * call is kept whole, as a job of the room that waits for the person, and stands wherever jobs do: in the room, on All rooms and on
 * Scheduled. Their yes runs that very call, with no AI in between, so what they read is what is sent.
 *
 * It runs once at most. Before the connector is reached the record says so on disk, and one cut there is not tried again by
 * itself: it says that it may have gone through.
 */
import { connectorApprovalSubject, connectorApprovalTool } from "../room-approval-titles.js";
import { connectorAccountPinNow, connectorForHeldCall, heldCallShown, onlyReadsNow } from "../../../../pi-package/extensions/mcp/room-scope.js";
import { callConnectorOnce } from "../connector-call-once.js";
import type { PersistentAgentModelLock } from "../persistent-agents.js";
import { readyMailFiles, sameCallWords } from "../everyday-apps/mail-files.js";
import { cardWordsOf } from "../everyday-apps/card-words.js";
import { accountAway } from "../everyday-apps/everyday-tools.js";
import { tellMailSent } from "../everyday-apps/mail-sent.js";
import type { ConnectorCard } from "../web-ui-context.js";
import { lookAgainNote, wroteMeanwhile } from "./held-mail.js";
import { changeRoomJob, createRoomJob, type HeldStep, listRoomJobs, removeRoomJob, type RoomJob } from "./jobs-store.js";

/** More than these in one run are declined as before: a task that asks for one after another has gone wrong. */
const HELD_PER_RUN = 5;
const HELD_PER_ROOM = 20;
const RESULT_MAX = 600;


/** The calls under way now, so one that a stopped program left is told from one of ours. */
const running = new Set<string>();

/** Keeps what one run of a task may not do by itself. `keep` says whether it did. */
export function heldSteps(run: { roomId: string; conversationId: string; runId: string; taskName: string; model: PersistentAgentModelLock }): { keep(card: ConnectorCard): boolean; kept(): number } {
	const { roomId, conversationId, runId, taskName, model } = run;
	const mine = new Set<string>();
	return {
		kept: () => mine.size,
		keep: ({ call, title, connector, sent, parts, readOnly, destructive }) => {
			if (!call) return false;
			const what = sameCallWords(call);
			if (mine.has(what)) return true;
			const waiting = listRoomJobs(roomId).filter((job) => job.held && !job.held.from && job.state === "needs_you");
			// The same thing asked for again, by the next run or a second task: one question is enough, and the newest says when.
			const before = waiting.filter(({ held }) => sameCallWords(held!.call) === what);
			if (mine.size >= HELD_PER_RUN || waiting.length - before.length >= HELD_PER_ROOM) return false;
			const card = { title, connector, sent, ...(parts ? { parts } : {}), ...(readOnly ? { readOnly } : {}), ...(destructive === false ? { destructive } : {}) };
			// Asked for in every word as before, and from the same account, the question that waits stays: the person may be
			// writing in it, and what they write hangs on its card.
			const stays = before.find(({ name, held }) => name === taskName && held!.call.pin === call.pin && JSON.stringify(held!.call) === JSON.stringify(call) && JSON.stringify(held!.card) === JSON.stringify(card));
			if (!stays || !changeRoomJob(roomId, stays.id, (job) => (job.held && job.state === "needs_you" ? { ...job, held: { ...job.held, runId } } : null))) createRoomJob({ roomId, conversationId, name: taskName, instructions: "", model, held: { runId, askedAt: Date.now(), call, card } });
			for (const job of before) if (job !== stays) removeRoomJob(roomId, job.id);
			mine.add(what);
			return true;
		},
	};
}

export const heldCardId = ({ askedAt, version }: Pick<HeldStep, "askedAt" | "version">): string => `held_${askedAt}${version ? `_${version}` : ""}`;

/** The question as the page draws it. Its yes is for this once, from any of the person's devices, as a connector's question in the room is. */
export function heldCard(held: HeldStep): { id: string } & Record<string, unknown> {
	const words = cardWordsOf(held.call.tool, held.call.args, held.card.parts);
	return { ...held.card, ...(words ? { words } : {}), ...(held.changed ? { changed: held.changed } : {}), ...(held.since ? { since: held.since } : {}), id: heldCardId(held), kind: "connector", lasting: false, askedAt: held.askedAt };
}

const ended = (state: "done" | "failed" | "stopped", more: Partial<RoomJob>) => (job: RoomJob): RoomJob => ({ ...job, worker: undefined, state, endedAt: Date.now(), ...more });

/** The person's answer. Null when it no longer waits for this one; else the job as it stands, its call still running after a yes. */
export function answerHeldStep(roomId: string, jobId: string, card: string, yes: boolean): RoomJob | null {
	const asked = (job: RoomJob) => job.state === "needs_you" && job.held !== undefined && heldCardId(job.held) === card;
	if (!yes) return changeRoomJob(roomId, jobId, (job) => (asked(job) ? ended("stopped", { seenAt: Date.now() })(job) : null));
	const job = changeRoomJob(roomId, jobId, (now) => (asked(now) ? { ...now, state: "working", startedAt: Date.now(), problem: undefined, worker: { pid: process.pid, at: Date.now() } } : null));
	if (job?.held) void run(job, job.held);
	return job;
}

async function run(job: RoomJob, held: HeldStep): Promise<void> {
	running.add(job.id);
	const { connector } = held.card;
	let reached = false;
	let end: (job: RoomJob) => RoomJob;
	try {
		const now = await connectorForHeldCall(job.roomId, held.call, connector);
		if ("refused" in now) end = ended("failed", { problem: `${now.refused} Nothing was sent.` });
		else {
			const note = lookAgainNote(job, held, now.entry);
			const answer = await callConnectorOnce({ ...held.call, ...(note ? { meta: note } : {}) }, now, () => { reached = true; });
			const meanwhile = note && !answer.ok ? wroteMeanwhile(answer.meta) : null;
			if (answer.ok && note) tellMailSent(held.card.parts, answer.meta);
			end = meanwhile ? meanwhile : answer.ok ? ended("done", { result: doneWords(held, answer.text), seenAt: Date.now() }) : ended("failed", { problem: (answer.gone ? `${connector} no longer offers this. Nothing was sent.` : held.card.parts && answer.text ? sayNothingWent(answer.text) : `${connector} didn't do it: ${answer.text || "it gave no reason"}`).slice(0, RESULT_MAX) });
		}
	} catch (error) {
		console.warn(`[jobs] a kept step could not be finished (${job.id}): ${error instanceof Error ? error.name : "Error"}`);
		end = ended("failed", { problem: reached ? mayHaveGoneThrough(connector) : `${connector} can't be reached now. Nothing was sent.` });
	} finally {
		running.delete(job.id);
	}
	changeRoomJob(job.roomId, job.id, end);
}

/** A server that wasn't reached at all got nothing, which is what the person wants to know first of a mail that failed. */
const sayNothingWent = (text: string): string => (accountAway("mail", text) && !/nothing (?:was|more)|took too long/i.test(text) ? `${text.trim()} Nothing was sent.` : text);

const mayHaveGoneThrough = (connector: string): string => `It may have gone through: ${connector} didn't say. Look there before you say yes again.`;

/** Our own mail and calendar answer in words for the person; what another connector gives back is for a program. */
function doneWords(held: HeldStep, text: string): string {
	const said = held.card.parts ? text.split("\n")[0]!.trim() : "";
	return (said || `Done: ${connectorApprovalSubject(held.card.title) ?? connectorApprovalTool(held.card.title, held.card.connector) ?? held.card.title}.`).slice(0, RESULT_MAX);
}

/** One that exxperts was closed in the middle of. Not tried again: nobody knows whether it went through. */
export function endCutHeldStep(job: RoomJob): void {
	if (!job.held || job.state !== "working" || running.has(job.id)) return;
	const { connector } = job.held.card;
	changeRoomJob(job.roomId, job.id, (now) => (now.state === "working" ? ended("failed", { problem: mayHaveGoneThrough(connector) })(now) : null));
}

/**
 * Asks again, after it failed or got a no. Its connector may be on another account by now, or on the same one signed in
 * again, and nobody can tell which: the question then says so, and a yes to it is for the account of now.
 */
export async function askHeldStepAgain(roomId: string, { id, held }: RoomJob): Promise<RoomJob | null> {
	const pin = held ? await connectorAccountPinNow(roomId, held.call.server).catch(() => null) : null;
	// Its files are read again: the ones of now are what the person sees, and what would go.
	const args = held && Array.isArray(held.call.args.files) ? { ...held.call.args } : null;
	// A question whose yes can't do anything isn't put up again: the line stays, with what to change first.
	const reads = held ? await onlyReadsNow(roomId, held.call).catch(() => null) : null;
	const trouble = reads ? `${reads} Nothing was sent.` : args ? await readyMailFiles(roomId, held!.call.tool, args) : null;
	if (trouble) return changeRoomJob(roomId, id, (job) => (job.held && (job.state === "failed" || job.state === "stopped") ? { ...job, state: "failed", problem: trouble } : null));
	// The address a mail goes out from is on the card too, and is the one of now.
	const shown = held && (args || (pin !== null && pin !== held.call.pin)) ? await heldCallShown(roomId, { ...held.call, args: args ?? held.call.args }).catch(() => null) : null;
	if (args && !shown) return null;
	return changeRoomJob(roomId, id, (job) => {
		if (!job.held || (job.state !== "failed" && job.state !== "stopped")) return null;
		const moved = pin !== null && pin !== job.held.call.pin;
		return { ...job, state: "needs_you", problem: undefined, endedAt: undefined, seenAt: undefined, held: { ...job.held, askedAt: Date.now(), ...(args ? { call: { ...job.held.call, args } } : {}), ...(moved ? { newAccount: true as const, call: { ...job.held.call, ...(args ? { args } : {}), pin } } : {}), ...(shown ? { card: { ...job.held.card, ...shown } } : {}) } };
	});
}
