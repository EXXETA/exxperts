import { useEffect, useSyncExternalStore } from "react";
import type { RoomTasks } from "./components/scheduled-tasks";
import { heldBack } from "./scheduled-run-reason";

/*
 * TASKS THAT DIDN'T RUN, as this computer slept, exxperts was closed, the monthly limit is reached or their room's AI isn't there. Nothing came into their rooms, so no room says
 * it: Scheduled carries a dot in the list of pages until it is looked at. A task that failed is told by its room's row.
 */

const SEEN_KEY = "exxperts.tasks-seen";
const SEEN_KEPT = 200;
let missed: readonly string[] = [], seen: readonly string[] | null = null;
const hearers = new Set<() => void>();
const tell = () => { for (const hear of [...hearers]) hear(); };

function readSeen(): readonly string[] {
	if (seen) return seen;
	try {
		const kept: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
		seen = Array.isArray(kept) ? kept.filter((one): one is string => typeof one === "string") : [];
	} catch {
		seen = [];
	}
	return seen;
}

/** Takes them from what the server says of every room. */
export function keepTasksToSee(rooms: readonly RoomTasks[]): void {
	const next = rooms.flatMap(({ skipped = {}, jobs, runs }) => [
		...Object.entries(skipped).map(([id, { dueAt }]) => `${id} ${dueAt}`),
		...runs.filter((run) => heldBack(run) && jobs.some((job) => job.enabled && job.id === run.source.scheduleId)).map((run) => `${run.source.scheduleId} ${run.source.dueAt ?? run.createdAt}`),
	]);
	if (next.join() === missed.join()) return;
	missed = next;
	tell();
}

/** Whether one is there that this device hasn't shown. `looks`: Scheduled is on screen, which says it with the task. */
export function useTasksToSee(looks: boolean): boolean {
	const unseen = useSyncExternalStore((hear) => { hearers.add(hear); return () => { hearers.delete(hear); }; }, () => missed.some((one) => !readSeen().includes(one)));
	useEffect(() => {
		if (!looks || !unseen) return;
		seen = [...new Set([...missed, ...readSeen()])].slice(0, SEEN_KEPT);
		try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* it is told again next time */ }
		tell();
	}, [looks, unseen]);
	return unseen && !looks;
}
