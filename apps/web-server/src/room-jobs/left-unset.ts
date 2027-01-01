// What a room left undone where the person asked for a reminder, or for something to be done at a time.
//
// A small AI says "Reminder set" after two calls that were refused, or without any. The words alone can't be taken back,
// so the chat shows the card itself, filled in with as much as the message says plainly, and the lists of rooms say that
// nothing is set yet. Read by the page and by the server from the same words, so both speak of the same card.

import { asksForATime, maySetUp } from "../asks-for-a-time.js";
import { type MonthDay, readMonthDay } from "../../../../pi-package/extensions/schedule-prompt/month-day.js";
import { nameOfWork, remindsOf } from "./reminder-words.js";
import { nameOf, saidTask } from "./said-task.js";
import { readTaskOffer } from "./task-offer.js";
import { momentWritten, oftenWritten, reminderFromWords, REPEATS } from "./task-from-words.js";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A task as its card starts with it. What the message leaves open is left open: no `repeat`, or an empty `date` or `time`. */
export interface TaskLeft {
	name: string;
	prompt: string;
	when: { repeat: "once" | "day" | "weekday" | "week" | "month" | "hour" | "custom" | null; time?: string; date?: string; days?: number[]; on?: MonthDay };
}

/** "Remind me next week to call Ann": the day in the middle isn't plain, so the person chooses it, and the work stands without it. */
const WHEN_BETWEEN = /(?<!\p{L})(remind (?:me|us)|erinnere? (?:mich|uns)) (?!to |about |of |that |an |ans |daran)[^,.;:!?]{2,40}? (to|about|an|ans|daran,?) (?!\d)(.+)$/iu;

/** The task a message asks for, from its words alone. */
export function taskLeft(words: string, now: Date): TaskLeft {
	const plain = readTaskOffer(reminderFromWords(words, now));
	if (!("problem" in plain)) return { name: plain.name, prompt: plain.instructions, when: { repeat: plain.when.repeat, time: plain.when.time, date: plain.when.date, days: plain.when.days, on: plain.when.on } };
	const said = words.trim(), often = oftenWritten(said);
	const moment = momentWritten(often?.rest ?? said, now, said), time = moment.time ?? moment.likely ?? "";
	const between = moment.date || often || REPEATS.test(said) || /\n/.test(said) ? null : WHEN_BETWEEN.exec(moment.rest);
	if (between && remindsOf(`${between[1]} ${between[2]} ${between[3]}`) !== null) moment.rest = `${between[1]} ${between[2]} ${between[3]}`;
	const work = remindsOf(moment.rest) ?? remindsOf(said);
	const job = work === null ? saidTask(said) : null;
	// A whole report is work for now, but this one was asked for at a time.
	const reminds = job && remindsOf(job.prompt);
	if (job) return { ...job, ...(reminds ? { name: nameOfWork(reminds) } : {}), when: { ...job.when, repeat: job.when.repeat && job.when.repeat !== "now" ? job.when.repeat : null } };
	const how = often?.often;
	const when: TaskLeft["when"] = how?.repeat === "week" ? { repeat: "week", days: how.days.map((day) => DAYS.indexOf(day)), time }
		: how?.repeat === "month" ? { repeat: "month", on: readMonthDay(how.on)!, time }
			: how ? { repeat: how.repeat, time }
				: moment.date ? { repeat: "once", date: moment.date, time } : REPEATS.test(said) ? { repeat: null, ...(time ? { time } : {}) } : { repeat: "once", date: "", time: time || "09:00" };
	// Without the day and the time, which the card holds: a run would read them as part of the work.
	const rest = moment.rest.replace(/^[\s,.;:–-]+/u, ""), whole = work !== null ? remindsOf(rest) !== null : (when.repeat === "once" ? when.date !== "" : when.repeat !== null) && /\p{L}{2}/u.test(rest);
	const prompt = whole ? `${rest.charAt(0).toUpperCase()}${rest.slice(1)}` : said;
	return { name: (work === null ? nameOf(prompt) : nameOfWork(work)) || "Task", prompt, when };
}

/** What stands in a chat, as far as this reads it. */
interface Item { kind?: unknown; id?: unknown; text?: unknown; ts?: unknown; task?: unknown; name?: unknown; status?: unknown }

const ASKS_BACK = /[?？]["'”»)*_\s]*$/u;
const NO_STEP: ReadonlySet<unknown> = new Set(["assistant", "system", "thinking", "approval"]);

/** Whether this message asks for something at a time. A task's own prompt doesn't: it is what runs then. */
export const asksForTask = ({ text, task }: Item): boolean => !task && typeof text === "string" && asksForATime(text);

/** The first and the last answer after a message that asks for something at a time, where nothing was set up. A step that failed, looked something up or kept a note sets nothing up. Null after an answer that asks something back. */
export function answersUnset<T extends Item>(after: readonly T[]): [T, T] | null {
	const answers = after.filter((item) => item.kind === "assistant" && typeof item.text === "string" && item.text.trim() !== "");
	const last = answers.at(-1);
	if (!last || ASKS_BACK.test(String(last.text))) return null;
	return after.some((item) => (item.kind === "tool" ? item.status !== "error" && maySetUp(String(item.name)) : !NO_STEP.has(item.kind))) ? null : [answers[0]!, last];
}

/** The step a card of the app's own goes by: the message it stands under. */
export const stepOfAsked = (ts: number): string => `asked-${ts}`;
