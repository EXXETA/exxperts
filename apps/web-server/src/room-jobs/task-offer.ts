/**
 * A scheduled task the chat's AI has filled in for the person, as its tool call holds it. Read the same way by the server,
 * which refuses one that can't run, and by the page, which draws it as a card. Nothing is scheduled by it: that takes the
 * person's own press.
 */
import { type MonthDay, readMonthDay } from "../../../../pi-package/extensions/schedule-prompt/month-day.js";

export const TASK_OFFER_TOOL = "suggest_task";
export const TASK_REPEATS = ["day", "weekday", "week", "month", "hour", "once", "custom"] as const;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const NAME_MAX = 160, WORDS_MAX = 20_000;

export interface TaskOffer {
	name: string;
	instructions: string;
	when: { repeat: (typeof TASK_REPEATS)[number]; time?: string; days?: number[]; /** For month. */ on?: MonthDay; date?: string; every?: string; unit?: "minutes" | "hours" | "days" };
	onlyNew: boolean;
}

const words = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** The task as offered, or what is wrong with it in words for the AI. */
export function readTaskOffer(args: unknown): TaskOffer | { problem: string } {
	const said = args && typeof args === "object" ? args as Record<string, unknown> : {};
	const name = words(said.name).replace(/\s+/g, " ").slice(0, NAME_MAX), instructions = words(said.instructions);
	if (!name || !instructions) return { problem: "Give it a name and instructions." };
	if (instructions.length > WORDS_MAX) return { problem: "The instructions are too long." };
	const repeat = TASK_REPEATS.find((each) => each === said.repeat);
	if (!repeat) return { problem: `repeat must be one of: ${TASK_REPEATS.join(", ")}.` };
	const when: TaskOffer["when"] = { repeat };
	if (repeat !== "hour" && repeat !== "custom") {
		const time = /^(\d{1,2}):(\d{2})$/.exec(words(said.time));
		if (!time || Number(time[1]) > 23 || Number(time[2]) > 59) return { problem: "time must be HH:MM, in 24 hours." };
		when.time = `${time[1]!.padStart(2, "0")}:${time[2]}`;
	}
	if (repeat === "week") {
		const days = (Array.isArray(said.days) ? said.days : []).map((day) => DAYS.indexOf(words(day).toLowerCase().slice(0, 3)));
		if (days.length === 0 || days.includes(-1)) return { problem: "days must name the days, such as [\"Mon\", \"Thu\"]." };
		when.days = [...new Set(days)].sort((a, b) => a - b);
	}
	if (repeat === "month") {
		const on = readMonthDay(said.on);
		if (!on) return { problem: "on must say which day of the month: \"15\", \"last day\", \"first Sunday\" or \"last Friday\"." };
		when.on = on;
	}
	if (repeat === "once") {
		const date = words(said.date);
		if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return { problem: "date must be YYYY-MM-DD." };
		when.date = date;
	}
	if (repeat === "custom") {
		const every = /^(\d{1,6}) *(minute|hour|day)s?$/.exec(words(said.every).toLowerCase());
		if (!every || Number(every[1]) < 1) return { problem: "every must be a number and minutes, hours or days, such as \"30 minutes\"." };
		when.every = String(Number(every[1]));
		when.unit = `${every[2] as "minute" | "hour" | "day"}s`;
	}
	return { name, instructions, when, onlyNew: said.only_new === true };
}
