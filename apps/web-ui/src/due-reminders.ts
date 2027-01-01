import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cameDue, isReminder, type RoomTasks, type Task } from "./components/scheduled-tasks";
import { fetchScheduledTasks } from "./persistent-room-schedules-api";
import { ROOMS_CHANGED_EVENT } from "./room-additions";
import { keepTasksToSee } from "./tasks-to-see";
import type { PersistentAgentStatus } from "./types";
import { pollWhileShown } from "./visible-poll";

/* THE REMINDERS THAT ARE DUE, as last read: the list of rooms marks theirs on every page, and each stands over the message box of its room. */

export interface CameDue { task: Task; dueAt: string; /** When its room had said it. */ saidAt?: string; done: boolean; /** Put off on this page to this time: it is done with until then. */ again?: string }

let all: readonly CameDue[] = [];
const hearers = new Set<() => void>();

const same = (one: CameDue, other: CameDue | undefined): boolean => other !== undefined && one.task.job.id === other.task.job.id && one.dueAt === other.dueAt && one.done === other.done && one.again === other.again && one.saidAt === other.saidAt && one.task.job.updatedAt === other.task.job.updatedAt && one.task.room.status.displayName === other.task.room.status.displayName;

/** Takes them from what the server says of every room, the longest due first. */
function keepDueReminders(rooms: readonly RoomTasks[]): void {
	const next = rooms.flatMap((room) => room.jobs.filter(isReminder).flatMap((job): CameDue[] => {
		const task = { room, job, run: null }, came = cameDue(task);
		if (came) return [{ task, dueAt: came.dueAt, saidAt: came.saidAt, done: came.done === true }];
		const was = all.find((one) => one.task.job.id === job.id && (!one.done || one.again));
		return was && job.type === "once" && job.enabled && job.nextRunAt ? [{ ...was, task, done: true, again: job.nextRunAt }] : [];
	})).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
	if (next.length === all.length && next.every((one, at) => same(one, all[at]))) return;
	all = next;
	for (const hear of hearers) hear();
}

/** Takes another word once a room began or ended something. */
const movedIn = (statuses: readonly PersistentAgentStatus[]): string => statuses.map((status) => `${status.id} ${status.activeLock?.surface ?? ""} ${status.unseenLandedAnswer?.turnId ?? ""}`).join();

const READ_EVERY_MS = 15_000;

/** Every room's tasks as last read, by the whole page here or by Scheduled: what Scheduled shows first. */
export const tasksRead: { rooms: RoomTasks[] | null } = { rooms: null };

/** Reads them, once for the whole page. `off`: on a shared server, which has none. */
export function useReadCameDue(statuses: readonly PersistentAgentStatus[], off: boolean): void {
	const none = !statuses.some((status) => status.scheduleSummary.totalCount > 0), moved = movedIn(statuses);
	useEffect(() => {
		if (off) return;
		const keep = (all: readonly RoomTasks[]) => { keepDueReminders(all); keepTasksToSee(all); };
		if (none) {
			if (tasksRead.rooms?.some((room) => room.jobs.length > 0)) tasksRead.rooms = null;
			keep([]);
		}
		// An older read that lands late doesn't bring back what was ticked meanwhile.
		let turn = 0;
		const read = () => { const mine = ++turn; void fetchScheduledTasks().then(({ timeZone, rooms }) => {
			if (mine !== turn) return;
			const first = tasksRead.rooms === null;
			keep(tasksRead.rooms = rooms.map(({ room, ...tasks }) => ({ ...tasks, status: room, timeZone })));
			if (first) for (const hear of hearers) hear();
		}, () => {}); };
		// A first task made here is read at once, before the list of rooms counts it.
		const stop = none ? () => {} : pollWhileShown(read, READ_EVERY_MS);
		window.addEventListener(ROOMS_CHANGED_EVENT, read);
		return () => { turn = -1; stop(); window.removeEventListener(ROOMS_CHANGED_EVENT, read); };
	}, [off, none, moved]);
}

/** Worth waiting so long for, before the rooms show without them. */
const WAITED_FOR_MS = 400;
/** Whether the page's first rooms can show: with the reminders that stand over them, which pushed them down a moment later. */
export function useRemindersKnown(statuses: readonly PersistentAgentStatus[], off: boolean): boolean {
	const read = useSyncExternalStore(hearDue, () => tasksRead.rooms !== null), [late, setLate] = useState(false), known = useRef(false);
	const waits = !off && !read && !late && !known.current && statuses.some((status) => status.scheduleSummary.totalCount > 0);
	if (statuses.length > 0 && !waits) known.current = true;
	useEffect(() => {
		if (!waits) return;
		const timer = window.setTimeout(() => setLate(true), WAITED_FOR_MS);
		return () => window.clearTimeout(timer);
	}, [waits]);
	return !waits;
}

const hearDue = (hear: () => void) => { hearers.add(hear); return () => { hearers.delete(hear); }; };
export const useCameDue = (): readonly CameDue[] => useSyncExternalStore(hearDue, () => all);
/** The rooms with a reminder that is due and not done. */
export const useRoomsWithDue = (): ReadonlySet<string> => new Set(useCameDue().filter((one) => !one.done).map((one) => one.task.room.status.id));

/** What a reminder said is kept before its run ends; this much later it is something else, as an answer the person asked for right after it. */
const SAME_MS = 5_000;

/** What a room says last is its reminder, or that the reminder's own run went wrong: the reminder is told by itself, so the room has no news. Also once its room was opened, where the reminder may have ended with a question. */
export function toldByReminder(status: PersistentAgentStatus, came: readonly CameDue[]): boolean {
	const said = status.unseenLandedAnswer?.reminder?.id;
	const last = status.lastMessage;
	return came.some(({ task: { room, job }, dueAt, saidAt }) => job.id === said || (room.status.id === status.id && ((last?.task === true && job.name === last.name) || (saidAt !== undefined && last?.from === "room" && Date.parse(last.at) >= Date.parse(dueAt) && Date.parse(last.at) - Date.parse(saidAt) < SAME_MS))));
}
