/**
 * What became of the reminders and tasks this chat offered, for the room-state message. The room fills in a card and its
 * part ends there: Create is pressed on the page. It then said "still waiting for you, press Create" of a reminder that was
 * set, and took one that had come already for the new one it was asked for.
 */
import { listPersistentRoomScheduleJobs, type PersistentRoomScheduleJob, readPersistentRoomScheduleStore } from "../../../../pi-package/extensions/schedule-prompt/index.js";
import { type BackgroundRunRecord, listBackgroundRunsWithNewestPerSchedule } from "../background-runs.js";
import { type DueReminder, dueRemindersNow } from "../due-reminders.js";
import { isoDay } from "../room-browser/when-written.js";
import { offerCardId } from "../offer-card-id.js";
import { TASK_CHANGE_TOOL } from "../scheduled-task-change.js";
import { TASK_OFFER_TOOL } from "./task-offer.js";

type Entry = { type?: string; message?: { role?: string; content?: unknown; toolName?: string; toolCallId?: string; isError?: boolean; details?: any } };

/** How many are told, the newest: an old one says itself on its card how it stands. */
const TOLD_MAX = 6;

const moment = (iso: string): string => { const at = new Date(iso); return `${isoDay(at)} ${at.toTimeString().slice(0, 5)}`; };

function standsNow(job: PersistentRoomScheduleJob, due: DueReminder | undefined, run: BackgroundRunRecord | undefined): string {
	if (due) return `came ${moment(due.dueAt)}, ${due.done ? "and they ticked it off" : "not ticked off yet"}${job.type === "once" ? "" : "; it comes again"}`;
	if (job.type === "once" && Date.parse(job.schedule) <= Date.now()) {
		const was = moment(job.schedule);
		if (run?.status === "succeeded") return `ran ${was}`;
		if (run?.status === "failed" || run?.status === "cancelled") return `was to run ${was} and didn't finish`;
		return job.enabled ? `is due since ${was} and hasn't finished yet` : `was to run ${was} and never did`;
	}
	if (!job.enabled) return "switched off";
	return job.type === "once" ? `set for ${moment(job.schedule)}` : "set, it repeats";
}

export function taskCardsSection(roomId: string, chat: readonly unknown[]): string {
	const calls = new Map<string, any>(), cards: Array<{ id: string; tool: string; details: any }> = [];
	for (const entry of chat as readonly Entry[]) {
		const said = entry.type === "message" ? entry.message : undefined;
		if (said?.role === "assistant" && Array.isArray(said.content)) for (const part of said.content) if (part?.type === "toolCall" && part.name === TASK_OFFER_TOOL) calls.set(part.id, part.arguments);
		if (said?.role === "toolResult" && said.isError !== true && said.toolCallId && (said.toolName === TASK_OFFER_TOOL || said.toolName === TASK_CHANGE_TOOL)) cards.push({ id: said.toolCallId, tool: said.toolName, details: said.details ?? {} });
	}
	if (cards.length === 0) return "";
	const { jobs, creates = [] } = readPersistentRoomScheduleStore(roomId), due = dueRemindersNow(roomId, listPersistentRoomScheduleJobs(roomId));
	const runs = listBackgroundRunsWithNewestPerSchedule({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, limit: 1 }).newestPerSchedule;
	const replaced = new Set(cards.filter(({ details }) => details.away === undefined).map(({ details }) => details.replaces)), away = new Set(cards.filter(({ details }) => details.away !== undefined).map(({ details }) => details.replaces));
	const lines = new Map<string, string>();
	for (const { id, tool, details } of cards) {
		if (details.away !== undefined) continue;
		const changed = details.change ?? (tool === TASK_CHANGE_TOOL && !details.offer ? details : undefined);
		const made = changed?.taskId ?? details.set?.id ?? jobs.find(({ requestId }) => requestId === offerCardId(id))?.id ?? creates.find(({ requestId }) => requestId === offerCardId(id))?.jobId;
		if (!made && replaced.has(id)) continue;
		const job = jobs.find((one) => one.id === made);
		const name = String(job?.name ?? changed?.name ?? details.set?.name ?? details.offer?.name ?? calls.get(id)?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
		const stands = !made ? away.has(id) ? "not set, and they took its card away" : "not set: its card still waits for Create" : !job ? "they took it away again" : standsNow(job, due[job.id], runs.find((run) => run.source.schedulerJobId === job.id));
		// Told once, where it was spoken of last.
		lines.delete(made ?? id);
		lines.set(made ?? id, `- “${name}”: ${stands}`);
	}
	return `

## Reminders and tasks from this chat

How each stands as of this message, also where an earlier message says something else:

${[...lines.values()].slice(-TOLD_MAX).join("\n")}

When they ask again for one that is set or has come, that is a new one: fill it in with ${TASK_OFFER_TOOL}, also in the same words. When they no longer want one, call ${TASK_CHANGE_TOOL} with stop, also for a card that still waits.`;
}
