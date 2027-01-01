import { type CSSProperties, type MouseEvent as ReactMouseEvent, useEffect, useMemo, useState } from "react";
import { clockOf, clockTime } from "../clock";
import { fetchPastTaskRuns } from "../persistent-room-schedules-api";
import type { PastTaskRun } from "../types";
import { Choices } from "./choices";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, PlusIcon } from "./icons";
import { ListRow } from "./list-row";
import { RoomDoor } from "./room-door";
import { cameDue, dateValue, isOver, isReminder, isRunning, lastWords, nameOf, runsUntil, type Task, taskName, timingHere, whenOf, whenWords } from "./scheduled-tasks";
import { small, t } from "../words";
import { dayLocale, numberLocale } from "../person-locale";

/** What became of a day's run: `comes` is still ahead, `no` was left out or stopped. */
type State = "comes" | "now" | "done" | "bad" | "ask" | "no";
type Entry = { task: Task; at: number; state: State; /** More runs that day. */ more: number };

const SAID: Record<State, string> = { comes: "", now: t("runs now"), done: t("done"), bad: t("didn't finish"), ask: t("waits for you"), no: t("didn't run") };
/** On this many days a week a task is a habit: one line across the days, not a thing on each. */
const OFTEN = 3;
const IN_A_CELL = 3;
/** So many doors of daily tasks stand in a day of the month, then "+2". */
const DOORS = 4;

const dayAt = (at: number | Date, plus = 0): Date => { const day = new Date(at); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() + plus); return day; };
const mondayOf = (at: Date): Date => dayAt(at, -((at.getDay() + 6) % 7));
const MONTH = new Intl.DateTimeFormat(dayLocale(), { month: "long", year: "numeric" }), SHORT = new Intl.DateTimeFormat(numberLocale(), { month: "short" }), WEEKDAY = new Intl.DateTimeFormat(dayLocale(), { weekday: "short" }), WHOLE = new Intl.DateTimeFormat(dayLocale(), { weekday: "long", day: "numeric", month: "long" });

/** The task runs on so many days a week that each of them alone says nothing. */
const isHabit = (task: Task): boolean => task.job.type !== "once" && new Set(runsUntil(task, Date.now() + 7 * 86_400_000).map((at) => dayAt(at).getTime())).size >= OFTEN;

/** Its time of the day, so that lines stand in the day's order. */
const minutesOf = (task: Task): number => { const next = new Date(runsUntil(task, Date.now() + 7 * 86_400_000)[0] ?? 0); return next.getHours() * 60 + next.getMinutes(); };

/** Each day's entries between two days, by the day's start: what ran, what waits, what comes. */
function entriesOf(tasks: readonly Task[], past: readonly PastTaskRun[], from: Date, to: Date): Map<number, Entry[]> {
	const days = new Map<number, Entry[]>();
	const add = (task: Task, at: number, state: State) => {
		if (at < from.getTime() || at >= to.getTime()) return;
		const key = dayAt(at).getTime(), day = days.get(key) ?? [], same = day.find((one) => one.task === task);
		if (!same) day.push({ task, at, state, more: 0 });
		// The day's last word counts, and what is still ahead before what is over.
		else if (state === "comes" && same.state === "comes") same.more += 1;
		else Object.assign(same, { at, state, more: same.more + 1 });
		days.set(key, day);
	};
	for (const task of tasks) {
		const last = lastWords(task), came = cameDue(task);
		for (const run of past) if (run.jobId === task.job.id && run.roomId === task.room.status.id && !isReminder(task.job)) add(task, Date.parse(run.at), run.as === "done" && run.runId === task.run?.runId && last?.tone === "ask" ? "ask" : run.as);
		if (came) add(task, Date.parse(came.dueAt), came.done ? "done" : "ask");
		if (isRunning(task)) add(task, Date.now(), last?.tone === "ask" ? "ask" : "now");
		else if (task.job.enabled && !isOver(task)) for (const at of runsUntil(task, to.getTime() - 1)) add(task, at, "comes");
	}
	for (const day of days.values()) day.sort((a, b) => a.at - b.at);
	return days;
}

const pastKept = new Map<string, PastTaskRun[]>();
/** What ran between two days, read anew when a task's newest run changes. */
function usePastRuns(from: Date, to: Date, newest: string): readonly PastTaskRun[] {
	const key = `${from.getTime()} ${to.getTime()}`;
	const [, setRead] = useState(0);
	useEffect(() => {
		if (from.getTime() > Date.now()) return;
		let open = true;
		fetchPastTaskRuns(from, to).then((runs) => { pastKept.set(key, runs); if (open) setRead((now) => now + 1); }).catch(() => { /* The days ahead stand all the same. */ });
		return () => { open = false; };
	}, [key, newest]);
	return pastKept.get(key) ?? [];
}

type Press = { /** Its window, or its room for one that ran. */ onPress: (task: Task, ran: boolean) => void };

function Chip({ entry: { task, at, state, more }, onPress }: { entry: Entry } & Press) {
	const name = taskName(task.job), time = more > 0 && task.job.type === "interval" ? whenWords(timingHere(task.job, task.room.timeZone)) : clockTime(at);
	return (
		<button type="button" className={`cal-chip is-${state}`} title={`${name}, ${nameOf(task.room.status)}`} aria-label={[name, time, nameOf(task.room.status), SAID[state]].filter(Boolean).join(", ")} onClick={() => onPress(task, state !== "comes")}>
			<RoomDoor id={task.room.status.id} name={nameOf(task.room.status)} size={20} light={state === "ask" ? "input-needed" : state === "now" ? "answering" : null} />
			<span className="cal-chip-name">{name}</span>
			<small>{state === "done" && <CheckIcon size={12} />}{time}</small>
		</button>
	);
}

/** The habits of a day in the month, each as its room's small door. The lines under the month name them. */
function Doors({ entries }: { entries: readonly Entry[] }) {
	if (entries.length === 0) return null;
	const names = entries.map((entry) => taskName(entry.task.job)).join(", "), shown = entries.length > DOORS ? entries.slice(0, DOORS - 1) : entries;
	return (
		<div className="cal-doors" role="img" aria-label={names} title={names}>
			{shown.map(({ task }) => <RoomDoor key={task.job.id} id={task.room.status.id} name={nameOf(task.room.status)} size={16} />)}
			{shown.length < entries.length && <small>+{entries.length - shown.length}</small>}
		</div>
	);
}

/** A habit's line in a week: one piece for each run of days, a gap where it didn't run. Its name stands in the longest piece and in every other with room for it. */
function Habit({ task, week, days, row, onPress }: { task: Task; week: readonly Date[]; days: Map<number, Entry[]>; row: number } & Press) {
	const each = week.map((day) => days.get(day.getTime())?.find((entry) => entry.task === task) ?? null);
	const pieces: Array<{ from: number; to: number }> = [];
	each.forEach((entry, day) => { if (!entry) return; const last = pieces.at(-1); if (last?.to === day) last.to += 1; else pieces.push({ from: day, to: day + 1 }); });
	if (pieces.length === 0) return null;
	const named = pieces.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a)), today = week.findIndex((day) => day.getTime() === dayAt(Date.now()).getTime());
	const timing = timingHere(task.job, task.room.timeZone), words = whenWords(timing), when = whenOf(timing), brief = when.repeat === "day" || when.repeat === "weekday" ? clockOf(when.time) : words;
	return pieces.map((piece) => {
		const over = (day: number) => { const state = each[day]?.state; return state !== undefined && state !== "comes"; };
		// A press goes where one on a single day's entry goes: on a day that ran to its room, on one that comes to the task. By keyboard the piece counts as a whole.
		const press = (event: ReactMouseEvent<HTMLButtonElement>) => {
			const box = event.currentTarget.getBoundingClientRect(), days = piece.to - piece.from;
			const on = event.detail === 0 ? piece.to - 1 : piece.from + Math.min(days - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * days)));
			onPress(task, over(on));
		};
		const ran = each.filter((entry, day) => entry && entry.state !== "comes" && day >= piece.from && day < piece.to).length;
		return (
			<button key={piece.from} type="button" className={`cal-habit${piece.to - piece.from === 1 ? " is-one-day" : ""}`} title={`${taskName(task.job)}, ${nameOf(task.room.status)}, ${small(words)}`} aria-label={`${taskName(task.job)}, ${words}`} {...(piece === named ? {} : { tabIndex: -1, "aria-hidden": true })}
				style={{ gridColumn: `${piece.from + 1} / ${piece.to + 1}`, gridRow: row, "--ran": `${(ran / (piece.to - piece.from)) * 100}%` } as CSSProperties} onClick={press}>
				<RoomDoor id={task.room.status.id} name={nameOf(task.room.status)} size={16} />
				{(piece === named || piece.to - piece.from > 1) && <><span>{taskName(task.job)}</span>{/* One day has room for the name alone; the time stands in the list. */}{piece.to - piece.from > 1 && <small>{piece.to - piece.from > 4 ? words : brief}</small>}</>}
				{each.map((entry, day) => entry && day >= piece.from && day < piece.to && ["bad", "ask", "now"].includes(entry.state) && <i key={day} className={`is-${entry.state}${day === today ? " is-today" : ""}${day === piece.from && piece.to - piece.from > 1 ? " is-after-name" : ""}`} style={{ left: `calc(${((day + 1 - piece.from) / (piece.to - piece.from)) * 100}% - 16px)` }} title={SAID[entry.state]} />)}
			</button>
		);
	});
}

type View = "week" | "month";
const VIEW = "exxperts.calendar";
const keptView = (): View => { try { return localStorage.getItem(VIEW) === "month" ? "month" : "week"; } catch { return "week"; } };

/** What ran and what comes, by day. A single thing stands in its day; what runs most days is one line across the week, and in a month a small door in each day. */
export function TaskCalendar({ tasks, onPress, onNew }: { tasks: readonly Task[]; /** A free day pressed, for a task on it. */ onNew?: (date: string) => void } & Press) {
	const [view, setView] = useState(keptView);
	const [moved, setMoved] = useState(0);
	// A phone has no room for names in a day: a press on it lists them below.
	const [picked, setPicked] = useState<number | null>(null);
	const now = new Date(), today = dayAt(now).getTime();
	// A week begins with today: the next seven days have every weekly task in them, on whatever day it is looked at.
	const first = view === "week" ? dayAt(now, moved * 7) : new Date(now.getFullYear(), now.getMonth() + moved, 1);
	const from = view === "week" ? first : mondayOf(first), last = view === "week" ? dayAt(first, 7) : new Date(first.getFullYear(), first.getMonth() + 1, 1);
	const count = view === "week" ? 1 : Math.round((mondayOf(dayAt(last, -1)).getTime() - from.getTime()) / 604_800_000) + 1, to = dayAt(from, count * 7);
	const past = usePastRuns(from, to, tasks.map((task) => `${task.run?.runId}${task.run?.status}`).join());
	const days = entriesOf(tasks, past, from, to);
	const habits = useMemo(() => tasks.filter(isHabit).sort((a, b) => minutesOf(a) - minutesOf(b)), [tasks]);
	const weeks = Array.from({ length: count }, (_, week) => Array.from({ length: 7 }, (_, day) => dayAt(from, week * 7 + day)));
	const [earlier, later] = view === "week" ? [t("Earlier week"), t("Later week")] : [t("Earlier month"), t("Later month")];
	const show = (next: View) => { if (next === view) return; setView(next); setMoved(0); try { localStorage.setItem(VIEW, next); } catch { /* It is a week again next time. */ } };
	const single = (day: Date) => (days.get(day.getTime()) ?? []).filter((entry) => !habits.includes(entry.task) || (view === "month" && ["bad", "ask", "now"].includes(entry.state)));
	const open = weeks.flat().find((day) => day.getTime() === picked && days.has(picked)) ?? null;
	const heading = (day: Date) => <time dateTime={dateValue(day)}><b>{day.getDate()}</b>{day.getDate() === 1 && <small>{SHORT.format(day)}</small>}</time>;
	return (
		<section className={`cal is-${view}`} aria-label="Calendar">
			<header>
				<h2>{MONTH.format(first)}</h2>
				{moved !== 0 && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={() => setMoved(0)}>Today</button>}
				<Choices className="settings-segments" role="group" aria-label="Show a week or a month">
					{(["week", "month"] as const).map((one) => <button key={one} type="button" className={`settings-segment${one === view ? " active" : ""}`} aria-pressed={one === view} onClick={() => show(one)}>{one === "week" ? "Week" : "Month"}</button>)}
				</Choices>
				<button type="button" className="rs-btn rs-btn-icon rs-btn-sm rs-btn-quiet" aria-label={earlier} title={earlier} onClick={() => setMoved(moved - 1)}><ChevronLeftIcon size={14} /></button>
				<button type="button" className="rs-btn rs-btn-icon rs-btn-sm rs-btn-quiet" aria-label={later} title={later} onClick={() => setMoved(moved + 1)}><ChevronRightIcon size={14} /></button>
			</header>
			<div className="cal-names" aria-hidden="true">{weeks[0]!.map((day) => <span key={day.getDay()}>{WEEKDAY.format(day)}</span>)}</div>
			{weeks.map((week) => (
				<div key={week[0]!.getTime()} className="cal-week">
					{week.map((day, column) => {
						const listed = single(day), at = day.getTime(), shown = view === "month" && listed.length > IN_A_CELL ? listed.slice(0, IN_A_CELL - 1) : listed;
						return (
							<div key={at} role="group" aria-label={WHOLE.format(day)} className={`cal-day${at === picked ? " is-picked" : ""}${at === today ? " is-today" : at < today ? " is-over" : ""}${view === "month" && day.getMonth() !== first.getMonth() ? " is-other" : ""}`} style={{ gridColumn: column + 1 }}>
								{heading(day)}
								{onNew && at >= today && <button type="button" className="cal-new" aria-label={`Add a task on ${WHOLE.format(day)}`} title="Add a task" onClick={() => onNew(dateValue(day))}><PlusIcon size={12} /></button>}
								{days.has(at) && <button type="button" className="cal-pick" aria-expanded={picked === at} aria-label={`Show ${WHOLE.format(day)}`} onClick={() => setPicked(picked === at ? null : at)} />}
								{shown.map((entry) => <Chip key={entry.task.job.id} entry={entry} onPress={onPress} />)}
								{shown.length < listed.length && <small className="cal-more">{listed.length - shown.length} more</small>}
								{view === "month" && <Doors entries={(days.get(at) ?? []).filter((entry) => !listed.includes(entry))} />}
							</div>
						);
					})}
					{view === "week" && habits.map((task, index) => <Habit key={task.job.id} task={task} week={week} days={days} row={index + 2} onPress={onPress} />)}
				</div>
			))}
			{open && (
				<div className="cal-picked">
					<h3>{WHOLE.format(open)}</h3>
					<ul className="list-rows">{(days.get(open.getTime()) ?? []).map((entry) => <ListRow key={entry.task.job.id} lead={<RoomDoor id={entry.task.room.status.id} name={nameOf(entry.task.room.status)} size={28} />} title={taskName(entry.task.job)} second={[nameOf(entry.task.room.status), SAID[entry.state]].filter(Boolean).join(" · ")} end={clockTime(entry.at)} onPress={() => onPress(entry.task, entry.state !== "comes")} />)}</ul>
				</div>
			)}
			{view === "month" && habits.some((task) => task.job.enabled) && (
				<ul className="cal-habits">{habits.filter((task) => task.job.enabled).map((task) => <li key={task.job.id}><button type="button" onClick={() => onPress(task, false)}><RoomDoor id={task.room.status.id} name={nameOf(task.room.status)} size={16} />{taskName(task.job)}<small>{whenWords(timingHere(task.job, task.room.timeZone))}</small></button></li>)}</ul>
			)}
		</section>
	);
}
