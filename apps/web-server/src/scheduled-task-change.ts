/**
 * A change to a scheduled task that the person asked for in the chat, as the AI's call holds it: "shorter", "only on
 * Mondays", "stop that". Read the same way by the server, which refuses one that can't be, and by the page, which draws it
 * as a card. Nothing changes by it: that takes the person's own press.
 */
import { readTaskOffer, TASK_REPEATS, type TaskOffer } from "./room-jobs/task-offer.js";

export const TASK_CHANGE_TOOL = "change_task";
/** A task that comes back can't be moved to one day here: that is a new task. */
export const CHANGE_REPEATS = TASK_REPEATS.filter((each) => each !== "once");
export const REPORT_WISH_MAX = 300;

export interface TaskChange {
	stop: boolean;
	/** What of its time changes; what is left out stays as it is. */
	when?: Partial<TaskOffer["when"]>;
	/** How its reports should be from now on. */
	report?: string;
	onlyNew?: boolean;
}

/** What to call the task by, and the change; or what is wrong with it in words for the AI. `mayMoveOnce`: to another day, for a task that comes once. */
export function readTaskChange(args: unknown, mayMoveOnce = false): TaskChange | { problem: string } {
	const given = args && typeof args === "object" ? args as Record<string, unknown> : {};
	// Days alone are every week on those days, and a day of the month alone is every month. Left out without a word, "Thursday at 18:30" changed the time only.
	const said = given.repeat === undefined && Array.isArray(given.days) && given.days.length > 0 ? { ...given, repeat: "week" } : given.repeat === undefined && typeof given.on === "string" && given.on.trim() ? { ...given, repeat: "month" } : given;
	if (said.stop === true) return { stop: true };
	const change: TaskChange = { stop: false };
	const report = typeof said.report === "string" ? said.report.replace(/\s+/g, " ").trim() : "";
	if (report.length > REPORT_WISH_MAX) return { problem: `report is too long: ${REPORT_WISH_MAX} characters at most.` };
	if (report) change.report = report;
	if (typeof said.only_new === "boolean") change.onlyNew = said.only_new;
	const timed = typeof said.time === "string" && said.time.trim() !== "";
	if (said.repeat !== undefined) {
		if (!CHANGE_REPEATS.some((each) => each === said.repeat) && !(mayMoveOnce && said.repeat === "once")) return { problem: `repeat must be one of: ${CHANGE_REPEATS.join(", ")}.` };
		const read = readTaskOffer({ name: "-", instructions: "-", repeat: said.repeat, time: timed ? said.time : "00:00", days: said.days, on: said.on, every: said.every, date: said.date });
		if ("problem" in read) return read;
		const { time, ...when } = read.when;
		change.when = { ...when, ...(timed && time ? { time } : {}) };
	} else if (timed) {
		const read = readTaskOffer({ name: "-", instructions: "-", repeat: "day", time: said.time });
		if ("problem" in read) return read;
		change.when = { time: read.when.time };
	}
	return change.when || change.report || change.onlyNew !== undefined ? change : { problem: "Say what should change: report, repeat, time, only_new or stop." };
}

const WISH = /\n+Report: [^\n]*\s*$/;
/** How the reports of a task are wanted, as its instructions say it last. */
export const wishOf = (prompt: string): string => (WISH.exec(prompt)?.[0] ?? "").trim().replace(/^Report: /, "");
/** The task's instructions with that wish in place of the one before. */
export const withWish = (prompt: string, wish: string): string => `${prompt.replace(WISH, "").trimEnd()}\n\nReport: ${wish}`;
