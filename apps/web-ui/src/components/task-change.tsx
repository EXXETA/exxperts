import { useEffect, useRef, useState } from "react";
import { readTaskChange, type TaskChange, withWish, wishOf } from "../../../web-server/src/scheduled-task-change";
import { scheduleCanRun } from "../persistent-room-schedule-presets";
import { updatePersistentRoomSchedule } from "../persistent-room-schedules-api";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import { useRoomReadOnly } from "../room-read-only";
import type { PersistentRoomScheduleJob } from "../types";
import { t } from "../words";
import { named, TaskLine } from "./task-line";
import { useStaysAtTheEnd, useTasksOf, useTaskWindow } from "./task-offer";
import { isReminder, myZone, newWhen, sameTiming, type Timing, timingHere, timingOf, whenOf, whenWords } from "./scheduled-tasks";

/* A CHANGE TO A SCHEDULED TASK, asked for under one of its reports: "shorter", "only on Mondays", "stop that". The room fills
   it in and one press makes it. It is read against the task as it stands, so a card pressed on another screen says so here. */

type Patch = Partial<Pick<PersistentRoomScheduleJob, "type" | "schedule" | "prompt" | "tellOnlyNew" | "enabled" | "timeZone">>;
/** Where a reminder stood that was moved or switched off at once. */
export type Undoes = Partial<Pick<PersistentRoomScheduleJob, "type" | "schedule" | "enabled">>;
const comesOnce = (timing: { type?: string }): boolean => timing.type === "once";

/** What the press sends: only what differs from the task as it stands. Empty once it is so. */
function patchOf(change: TaskChange, job: PersistentRoomScheduleJob, zone: string | undefined): Patch | { problem: string } {
	if (change.stop) return job.enabled ? { enabled: false } : {};
	const patch: Patch = {};
	if (change.when) {
		const now = timingHere(job, zone), was = whenOf(now);
		// A time alone, for a task that has none of its own, is a time each day.
		const repeat = change.when.repeat ?? (was.repeat === "hour" || was.repeat === "custom" || was.repeat === null ? "day" : was.repeat);
		const timing = timingOf(newWhen({ ...was, ...change.when, repeat }));
		if ("problem" in timing) return timing;
		if (!sameTiming(timing, now) || now.timeZone) Object.assign(patch, timing, timing.type === "cron" ? { timeZone: myZone() } : {});
	}
	if (change.report && change.report !== wishOf(job.prompt)) patch.prompt = withWish(job.prompt, change.report);
	if (change.onlyNew !== undefined && change.onlyNew !== (job.tellOnlyNew === true)) patch.tellOnlyNew = change.onlyNew;
	return patch;
}

export function TaskChangeCard({ step, args, task, moves = false, was, roomId, roomName }: { roomName: string; step: string; args: unknown; /** Only its day and time are moved, as after "better on Thursday" (web-server task-offer-tool.ts). */ moves?: boolean; /** The task as the server found it when the change was filled in. */ task: { taskId?: unknown; name?: unknown; updatedAt?: unknown }; /** It is moved already, in the person's own words (web-server reminder-moved.ts): from here. */ was?: Undoes; roomId: string }) {
	const readOnly = useRoomReadOnly();
	const list = useTasksOf(roomId);
	const card = useStaysAtTheEnd(`${roomId} ${step}`);
	const [pressed, setBefore] = useState<Patch | null>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const change = readTaskChange(args, moves), read = list?.jobs.find(({ id }) => id === task.taskId);
	// Changed by the server just now, and the tasks as read before that: it is so already.
	const done = read && was && !("problem" in change) && read.updatedAt < String(task.updatedAt) ? patchOf(change, read, list?.timeZone) : null;
	const job = read && done && !("problem" in done) ? { ...read, ...done, updatedAt: String(task.updatedAt) } : read;
	const shown = useTaskWindow(roomId, roomName, job, list);
	// Moved by the server just now: the card it was set on, and Scheduled beside the chat, hear of it.
	const isNew = useRef(was !== undefined);
	useEffect(() => {
		if (!job || done || !isNew.current) return;
		isNew.current = false;
		if (Date.now() - Date.parse(job.updatedAt) < 30_000) window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
	}, [job]);
	if ("problem" in change) return null;
	// Moved again or edited since, it has nothing of this card left to undo.
	const before = pressed ?? (was && job?.updatedAt === task.updatedAt ? was : null);
	const patch = job ? patchOf(change, job, list?.timeZone) : null;
	const waits = patch !== null && ("problem" in patch || Object.keys(patch).length > 0);
	// Taken back or moved once more: this card is told, not offered again.
	const over = was !== undefined && waits && !before;
	// Switched off meanwhile, a new time or report would be told as changed, and it would never come.
	const isOff = job?.enabled === false && !change.stop && waits;
	const send = async (what: Patch, undo: Patch | null) => {
		if (!job || busy) return;
		setBusy(true);
		setProblem(null);
		try {
			await updatePersistentRoomSchedule(roomId, job.id, what, job.updatedAt, what.enabled === undefined);
			setBefore(undo);
		} catch (error) {
			const { status, code } = error as { status?: unknown; code?: unknown };
			setProblem(status === 409 && code !== "schedule_switched_off" ? "The task was changed somewhere else just now. Look at it again." : typeof status === "number" ? (error as Error).message : "That didn't go through. Try again.");
		}
		window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
		setBusy(false);
	};
	const press = () => {
		if (!job || !patch) return;
		if ("problem" in patch) return setProblem(patch.problem);
		const { type, schedule, prompt } = job;
		void send(patch, { ...(patch.schedule !== undefined ? { type, schedule, ...((job.timeZone ?? list?.timeZone) ? { timeZone: job.timeZone ?? list?.timeZone } : {}) } : {}), ...(patch.prompt !== undefined ? { prompt } : {}), ...(patch.tellOnlyNew !== undefined ? { tellOnlyNew: !patch.tellOnlyNew } : {}), ...(patch.enabled !== undefined ? { enabled: true } : {}) });
	};
	// Switched off, it has no time to come and nothing to tick.
	const off = change.stop && job?.enabled === false;
	const now = job && scheduleCanRun(job) ? whenWords(timingHere(job, list?.timeZone), !waits) : "";
	const timed = patch && !("problem" in patch) && patch.schedule !== undefined ? whenWords(patch as Timing, true) : null;
	const name = job?.name ?? String(task.name ?? "Scheduled task");
	const label = `Change to a scheduled task: ${name}`;
	const trouble = problem && <p className="job-problem" role="alert">{problem}</p>;
	if (job && waits && !over && !isOff) return (
		<section ref={card} className="task-offer task-change" aria-label={label}>
			<header>
				<h3>{name}</h3>
				<p>{now}</p>
			</header>
			<ul>
				{change.stop && <li>It is still on</li>}
				{timed && <li>{comesOnce(patch as Timing) ? "Then it comes" : "From then on:"} {timed}</li>}
				{change.report && <li>Its reports: “{change.report}”</li>}
				{change.onlyNew !== undefined && <li>{change.onlyNew ? "Only when there is something new" : "Every time, also when nothing is new"}</li>}
			</ul>
			{(!change.stop || (job.updatedAt !== task.updatedAt && !before)) && <p className="task-offer-note">{readOnly ? "Not changed yet." : job.updatedAt === task.updatedAt || before ? "Until then it stays as it is." : "The task was changed since you asked."}</p>}
			{!readOnly && <footer><button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={busy} onClick={press}>{change.stop ? "Switch off" : "Change it"}</button></footer>}
			{trouble}
		</section>
	);
	const line = named(name, now);
	const said = !list ? name : !job ? <>Not there any more: {named(name)}</> : isOff ? <>{isReminder(job) ? t("This reminder is switched off") : t("This task is switched off")}: {named(name)}</> : over ? <>Changed again since: {named(name)}</> : off ? <>Switched off: <s>{line}</s></> : <>Changed: {line}{change.onlyNew && `, ${t("only when there is something new")}`}{change.report && `. ${t("Its reports: “{report}”", { report: change.report })}`}</>;
	return (
		<TaskLine at={card} label={label} made={job !== undefined && !over && !off && !isOff} said={said} opens={shown.open} undo={before && !over && !isOff && !readOnly ? () => void send(before, null) : undefined} busy={busy}>
			{job && !isOff && trouble}
			{shown.window}
		</TaskLine>
	);
}
