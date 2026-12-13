import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { appRouteHash } from "../app-route";
import { scheduleCanRun } from "../persistent-room-schedule-presets";
import { deletePersistentRoomSchedule, fetchScheduledTasks, updatePersistentRoomSchedule } from "../persistent-room-schedules-api";
import { useRemoteClientContext } from "../remote-client-context";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import type { PersistentAgentId, PersistentRoomScheduleJob, ScheduledRoom } from "../types";
import { pollWhileShown } from "../visible-poll";
import { CheckIcon, ChevronDownIcon, PlusIcon } from "./icons";
import { RoomMenu } from "./room-menu";
import { TaskDialog, type TaskStart } from "./room-task-window";
import { daysAhead, isOver, isRunning, lastWords, nameOf, newWhen, nextAt, type RoomTasks, runOf, runsUntil, type Task, timeValue, type Timing, timingOf, weekdayName, whenWords } from "./scheduled-tasks";
import { useEscapeKey } from "./use-escape-key";

// What the page showed last, so coming back to it starts full.
let kept: RoomTasks[] | null = null;

const EXAMPLES: readonly TaskStart[] = [
	{ name: "Morning news", prompt: "Search the web for news from the last 24 hours about what we work on in this room. Give me the five that matter most, one sentence each, with a link.", when: { repeat: "weekday", time: "08:00" } },
	{ name: "Weekly review", prompt: "Go through everything that is still open in this room and tell me what to do this week, the most urgent first.", when: { repeat: "week", days: [1], time: "08:30" } },
	{ name: "Reminder", prompt: "Remind me to send in my hours for this week.", when: { repeat: "week", days: [5], time: "15:00" } },
];

/** Scheduled: the week ahead, and every room's tasks as lines, the next one first. */
export function ScheduledPage({ sidebar, onOpenRoom, onRefresh, learningOf }: { /** The one sidebar (rooms-sidebar.tsx). */ sidebar: ReactNode; onOpenRoom: (roomId: PersistentAgentId) => void; /** The room list counts each room's tasks. */ onRefresh: () => void; /** A room's Learning, from the room list. */ learningOf: (roomId: string) => boolean | undefined }) {
	const { remote, capability } = useRemoteClientContext();
	const [rooms, setRoomsNow] = useState<RoomTasks[] | null>(kept);
	const [failed, setFailed] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [turning, setTurning] = useState<Readonly<Record<string, boolean>>>({});
	const [dialog, setDialog] = useState<{ task?: Task; start?: TaskStart } | null>(null);
	const [doneOpen, setDoneOpen] = useState(false);
	// A read shows only what no later read or change has overtaken.
	const turn = useRef(0);
	const setRooms = useCallback((next: (now: RoomTasks[] | null) => RoomTasks[] | null) => setRoomsNow((now) => (kept = next(now))), []);

	useEffect(() => {
		let open = true;
		const read = async () => {
			const mine = ++turn.current;
			try {
				const { timeZone, rooms: all } = await fetchScheduledTasks();
				if (!open || mine !== turn.current) return;
				setRooms(() => all.map(({ room, ...tasks }) => ({ ...tasks, status: room, timeZone })));
				setFailed(false);
			} catch {
				if (open && mine === turn.current) setFailed(true);
			}
		};
		const stop = pollWhileShown(() => void read(), 10_000);
		const again = () => void read();
		window.addEventListener(ROOMS_CHANGED_EVENT, again);
		return () => { open = false; stop(); window.removeEventListener(ROOMS_CHANGED_EVENT, again); };
	}, [setRooms]);

	/** A change answers with its room's whole list. */
	const changed = (roomId: string, answer: { jobs: PersistentRoomScheduleJob[]; timeZone: string }) => {
		turn.current += 1;
		setRooms((now) => now?.map((room) => (room.status.id === roomId ? { ...room, jobs: answer.jobs, timeZone: answer.timeZone, unread: false } : room)) ?? now);
		onRefresh();
	};
	const turnTask = async ({ room, job }: Task) => {
		const on = !job.enabled;
		turn.current += 1;
		setProblem(null);
		setTurning((now) => ({ ...now, [job.id]: on }));
		try {
			changed(room.status.id, await updatePersistentRoomSchedule(room.status.id, job.id, { enabled: on }));
		} catch {
			setProblem(`"${job.name}" couldn't be switched ${on ? "on" : "off"}. Try again.`);
		}
		setTurning(({ [job.id]: _done, ...rest }) => rest);
	};

	const deleteTask = async ({ room, job }: Task) => {
		setProblem(null);
		try {
			changed(room.status.id, await deletePersistentRoomSchedule(room.status.id, job.id));
		} catch {
			setProblem(`"${job.name}" couldn't be deleted. Try again.`);
		}
	};

	const readOnly = remote && capability === "read-only";
	const mayChange = (status: ScheduledRoom) => !readOnly && status.sharing?.yourRole !== "member";
	const own = (rooms ?? []).filter((room) => mayChange(room.status));
	const tasks = (rooms ?? []).flatMap((room) => room.jobs.map((job): Task => ({ room, job, run: runOf(job, room.runs) })));
	const byNext = (a: Task, b: Task) => nextAt(a) - nextAt(b);
	// One that went wrong stays in sight; the rest of the finished ones fold away.
	const done = tasks.filter((task) => isOver(task) && lastWords(task)?.tone !== "bad").sort((a, b) => byNext(b, a));
	const going = tasks.filter((task) => task.job.enabled && !isOver(task)).sort(byNext);
	const shown = [...going, ...tasks.filter((task) => !going.includes(task) && !done.includes(task)).sort(byNext)];
	const unread = (rooms ?? []).filter((room) => room.unread);
	const row = (task: Task) => (
		<TaskRow key={task.job.id} task={task} on={turning[task.job.id] ?? task.job.enabled} turning={task.job.id in turning} may={mayChange(task.room.status)}
			onTurn={() => void turnTask(task)} onEdit={() => setDialog({ task })} onOpenRoom={() => onOpenRoom(task.room.status.id)} onDelete={() => deleteTask(task)} />
	);

	return (
		<div className="landing-shell with-product-sidebar">
			{sidebar}
			<div className="landing dashboard-page sched-page">
				<div className="usage-page">
					<header className="usage-head">
						<h1>Scheduled</h1>
						{own.length > 0 && <button type="button" className="rs-btn rs-btn-primary home-new-room" onClick={() => setDialog({})}><PlusIcon size={16} />New task</button>}
					</header>
					{problem && <p className="sched-line is-bad" role="alert">{problem}</p>}
					{rooms === null && failed && <p className="sched-line">Your tasks can't be shown right now.</p>}
					{rooms !== null && (
						<div className="usage-cards">
							{shown.length > 0 ? <Week tasks={tasks} onEdit={(task) => { if (mayChange(task.room.status)) setDialog({ task }); }} onOpenRoom={(task) => onOpenRoom(task.room.status.id)} />
								: unread.length === 0 && (
									<section className="usage-card is-wide sched-start">
										<h2>Nothing planned yet</h2>
										<p className="usage-figure">Let a room work on its own</p>
										<p className="usage-line">{rooms.length > 0 ? "Give it a task and a time. The answer waits for you in the room." : <><a href={appRouteHash({ screen: "home" })}>Make a room first</a>, then give it a task and a time.</>}</p>
										{own.length > 0 && (
											<ul>
												{EXAMPLES.map((example) => (
													<li key={example.name}>
														<button type="button" onClick={() => setDialog({ start: example })}>
															<strong>{example.name}</strong>
															<span>{example.prompt}</span>
															<em>{whenWords(timingOf(newWhen(example.when)) as Timing)}</em>
														</button>
													</li>
												))}
											</ul>
										)}
									</section>
								)}
							{shown.length > 0 && <ul className="usage-card is-wide task-list">{shown.map(row)}</ul>}
							{unread.length > 0 && <p className="sched-line">{`The tasks of ${unread.map((room) => nameOf(room.status)).join(", ")} can't be shown right now.`}</p>}
							{done.length > 0 && <button type="button" className="sched-fold" aria-expanded={doneOpen} onClick={() => setDoneOpen((now) => !now)}>Done <span>{done.length}</span><ChevronDownIcon size={12} /></button>}
							{doneOpen && <ul className="usage-card is-wide task-list">{done.map(row)}</ul>}
						</div>
					)}
				</div>
			</div>
			{dialog && <TaskDialog task={dialog.task} start={dialog.start} rooms={own} learningOf={learningOf} onChanged={changed} onClose={() => setDialog(null)} />}
		</div>
	);
}

type Chip = { key: string; task: Task; ts: number; more: number; state?: "done" | "now" };

/** The seven days ahead as a week: each day's tasks by time, today's finished ones too, the next one lit. */
function Week({ tasks, onEdit, onOpenRoom }: { tasks: readonly Task[]; onEdit: (task: Task) => void; onOpenRoom: (task: Task) => void }) {
	const today = new Date(new Date().toDateString());
	const week = Array.from({ length: 7 }, (_, day) => { const date = new Date(today); date.setDate(date.getDate() + day); return date; });
	const end = new Date(week[6]!).setHours(23, 59, 59, 999);
	const days: Chip[][] = week.map(() => []);
	for (const task of tasks) {
		const ran = task.run && ["succeeded", "failed", "queued", "running"].includes(task.run.status) ? new Date(task.run.createdAt).getTime() : null;
		if (ran && daysAhead(ran) === 0) days[0]!.push({ key: `${task.job.id} ran`, task, ts: ran, more: 0, state: isRunning(task) ? "now" : "done" });
		if (!task.job.enabled || isOver(task) || !scheduleCanRun(task.job)) continue;
		// More than one run on a day is one line.
		for (const ts of runsUntil(task, end)) {
			const day = days[daysAhead(ts)], same = day?.find((chip) => chip.task === task && !chip.state);
			if (same) same.more += 1; else day?.push({ key: `${task.job.id} ${ts}`, task, ts, more: 0 });
		}
	}
	for (const day of days) day.sort((a, b) => a.ts - b.ts);
	const next = days.flat().filter((chip) => !chip.state).sort((a, b) => a.ts - b.ts)[0];
	return (
		<section className="usage-card is-wide week" aria-label="The week ahead">
			{week.map((date, day) => (
				<div key={date.getTime()} className={`week-day${day === 0 ? " is-today" : ""}${days[day]!.length ? "" : " is-free"}`}>
					<h2><span>{day === 0 ? "Today" : weekdayName(date).slice(0, 3)}</span> {date.getDate()}</h2>
					{days[day]!.map((chip) => (
						<button key={chip.key} type="button" className={`week-run${chip === next ? " is-next" : ""}${chip.state ? ` is-${chip.state}` : ""}`} title={`${chip.task.job.name} in ${nameOf(chip.task.room.status)}`} onClick={() => (chip.state ? onOpenRoom(chip.task) : onEdit(chip.task))}>
							<small>{chip.state === "now" ? "Now" : chip.more > 0 && chip !== next ? whenWords(chip.task.job) : timeValue(new Date(chip.ts))}{chip.state === "done" && <CheckIcon size={11} />}</small>
							<span>{chip.task.job.name}</span>
						</button>
					))}
				</div>
			))}
		</section>
	);
}

/** One task as a line: its name and room, when it runs, what came of it last. A click on it opens it. */
function TaskRow({ task, on, turning, may, onTurn, onEdit, onOpenRoom, onDelete }: { task: Task; on: boolean; turning: boolean; /** This person may change it. */ may: boolean; onTurn: () => void; onEdit: () => void; onOpenRoom: () => void; onDelete: () => Promise<void> }) {
	const { room, job } = task, over = isOver(task), last = lastWords(task), answer = task.run?.answer;
	const [sure, setSure] = useState<"asking" | "deleting" | null>(null);
	useEscapeKey(() => setSure(null), sure === "asking");
	return (
		<li className={`task-row${on && !over ? "" : " is-quiet"}`}>
			<div className="task-name">
				<button type="button" className="sched-task" disabled={!may} onClick={onEdit}>{job.name}</button>
				<button type="button" className="task-room" title={`Open ${nameOf(room.status)}`} onClick={onOpenRoom}>{nameOf(room.status)}</button>
			</div>
			<div className="task-when">{scheduleCanRun(job) ? whenWords(job) : ""}</div>
			{sure ? (
				<div className="sched-sure" role="group" aria-label="Delete this task?">
					<span>Delete this task?</span>
					<button type="button" className="rs-btn rs-btn-sm" disabled={sure === "deleting"} autoFocus onClick={() => setSure(null)}>Keep</button>
					<button type="button" className="rs-btn rs-btn-sm rs-btn-primary rs-btn-danger" disabled={sure === "deleting"} onClick={() => { setSure("deleting"); void onDelete().then(() => setSure(null)); }}>Delete</button>
				</div>
			) : <div className={`task-last${last?.tone ? ` is-${last.tone}` : ""}`} title={last ? undefined : answer}>{last?.text ?? answer}</div>}
			<div className="task-side">
				{!over && <input type="checkbox" role="switch" className="workspaces-tool-switch" aria-label={job.name} title={on ? "On" : "Off"} checked={on} disabled={!may || turning} onChange={onTurn} />}
				<RoomMenu label="More" items={[...(may ? [{ label: "Edit", onPick: onEdit }] : []), { label: "Open room", onPick: onOpenRoom }, ...(may ? [{ label: "Delete", danger: true, apart: true, onPick: () => setSure("asking") }] : [])]} />
			</div>
		</li>
	);
}
