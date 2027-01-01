import { useState } from "react";
import { monthDayWords } from "../../../../pi-package/extensions/schedule-prompt/month-day";
import { type Choice, Pick } from "./pick";
import { dateValue, nextDate, type Repeat, timingOf, type Unit, WEEK, type When, whenWords } from "./scheduled-tasks";
import { TimeField } from "./time-field";
import { said } from "../words";
import { dayLocale } from "../person-locale";

/* HOW OFTEN, ON WHICH DAYS AND AT WHAT TIME: a task's window and a reminder's few fields choose it the same way. */

const ONCE: Choice<Repeat> = { value: "once", label: "Once" };
const DAYS: readonly Choice<Repeat>[] = [
	{ value: "day", label: "Every day" },
	{ value: "weekday", label: "Every weekday" },
	{ value: "week", label: "Every week" },
	{ value: "month", label: "Every month" },
];
const REST: readonly Choice<Repeat>[] = [{ value: "hour", label: "Every hour" }, ONCE, { value: "custom", label: "Custom", apart: true }];
const TASK_REPEATS: readonly Choice<Repeat>[] = [...DAYS, ...REST];
const NOW: Choice<Repeat> = { value: "now", label: "Now" };
const FILE: Choice<Repeat> = { value: "file", label: "When a file arrives", apart: true };
const UNITS: readonly Choice<Unit>[] = [{ value: "minutes", label: "minutes" }, { value: "hours", label: "hours" }, { value: "days", label: "days" }];

const DATES: readonly Choice<string>[] = Array.from({ length: 31 }, (_, index) => ({ value: String(index + 1), label: said(monthDayWords({ day: index + 1 })) }));
const WHICH: readonly Choice<string>[] = [{ value: "date", label: "date" }, { value: "1", label: "first", apart: true }, { value: "2", label: "second" }, { value: "3", label: "third" }, { value: "4", label: "fourth" }, { value: "5", label: "last" }];
const WEEKDAY_CHOICES: readonly Choice<string>[] = WEEK.map(([day, label]) => ({ value: String(day), label }));

/** "on the 15th", "on the first Sunday": one menu says which, the other of what. */
function MonthDayFields({ on, onChange }: { on: When["on"]; onChange: (on: When["on"]) => void }) {
	const dated = "day" in on;
	return (
		<>
			<span className="sched-word">on the</span>
			<Pick label="A date or a day of the week" value={dated ? "date" : String(on.nth)} choices={WHICH} onPick={(which) => onChange(which === "date" ? (dated ? on : { day: 1 }) : { nth: Number(which), weekday: dated ? 1 : on.weekday })} />
			{dated
				? <Pick label="Date" value={String(on.day)} choices={DATES} onPick={(day) => onChange({ day: Number(day) })} />
				: <Pick label="Day of the week" value={String(on.weekday)} choices={WEEKDAY_CHOICES} onPick={(weekday) => onChange({ nth: on.nth, weekday: Number(weekday) })} />}
		</>
	);
}

/** `chosen`: its time is one the person or a task already has, so nothing in it is a mere start. `may`: also at once, for a new task, and `file`: also when a file arrives; a reminder leaves out what none is for, unless it is set so. */
export function WhenFields({ when, onChange, chosen, may, file = false }: { when: When; onChange: (next: Partial<When>) => void; chosen: { date: boolean; days: boolean }; may?: "now" | "remind"; file?: boolean }) {
	// Until the person chooses a day, Once is the next time the clock shows this.
	const [dated, setDated] = useState(chosen.date);
	// Until the person chooses one, the first day they press takes the place of today, which only stands there as a start.
	const [dayed, setDayed] = useState(chosen.days);
	const pickDay = (day: number) => {
		setDayed(true);
		onChange({ days: !dayed && !when.days.includes(day) ? [day] : (when.days.includes(day) ? when.days.filter((one) => one !== day) : [...when.days, day]).sort((a, b) => a - b) });
	};
	const timedChoices = may === "now" ? [NOW, ...TASK_REPEATS.map((choice, index) => (index === 0 ? { ...choice, apart: true } : choice))]
		: may === "remind" ? [ONCE, ...DAYS.map((choice, index) => (index === 0 ? { ...choice, apart: true } : choice)), ...REST.filter(({ value }) => value !== "once" && value === when.repeat)] : TASK_REPEATS;
	const choices = file ? [...timedChoices, FILE] : timedChoices;
	const timed = when.repeat !== null && when.repeat !== "hour" && when.repeat !== "custom" && when.repeat !== "now" && when.repeat !== "file";
	return (
		<div className={`sched-row${when.repeat === "week" ? " is-week" : ""}`}>
			<Pick label="How often" value={when.repeat} choices={choices} empty="Choose" onPick={(repeat) => onChange({ repeat, ...(dated ? {} : { date: nextDate(when.time) }) })} />
			{when.repeat === "week" && (
				<div className="sched-days" role="group" aria-label="Days">
					{WEEK.map(([day, full]) => (
						<button key={day} type="button" aria-pressed={when.days.includes(day)} aria-label={full} title={full} onClick={() => pickDay(day)}>{new Date(2024, 0, day === 0 ? 7 : day).toLocaleDateString(dayLocale(), { weekday: "narrow" })}</button>
					))}
				</div>
			)}
			{when.repeat === "month" && <MonthDayFields on={when.on} onChange={(on) => onChange({ on })} />}
			{when.repeat === "custom" && (
				<>
					<span className="sched-word">every</span>
					<input className="sched-chip sched-number" type="number" min="1" step="1" inputMode="numeric" aria-label="How many" value={when.every} onChange={(event) => onChange({ every: event.target.value })} />
					<Pick label="Minutes, hours or days" value={when.unit} choices={UNITS} onPick={(unit) => onChange({ unit })} />
				</>
			)}
			{when.repeat === "once" && <input className="sched-chip" type="date" aria-label="Day" min={dateValue(new Date())} value={when.date} onChange={(event) => { setDated(true); onChange({ date: event.target.value }); }} />}
			{timed && <TimeField className="sched-chip" value={when.time} onChange={(time) => onChange({ time, ...(dated ? {} : { date: nextDate(time) }) })} />}
		</div>
	);
}

/** Under a time that is said in another zone than the person's own: which one, so that its hour isn't taken for theirs. */
export function TimeElsewhere({ when, timeZone }: { when: When; timeZone?: string }) {
	const timing = timingOf(when);
	return timeZone && "type" in timing && timing.type === "cron" ? <p className="sched-hint">{`${whenWords({ ...timing, timeZone })}.`}</p> : null;
}
