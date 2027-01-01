import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { isWaitRun } from "../../../web-server/src/folder-waits/wait-run";
import { appRouteHash } from "../app-route";
import { scheduleCanRun } from "../persistent-room-schedule-presets";
import { deletePersistentRoomSchedule, fetchScheduledTasks, runScheduledTaskNow, updatePersistentRoomSchedule } from "../persistent-room-schedules-api";
import { tasksRead } from "../due-reminders";
import { useRemoteClientContext } from "../remote-client-context";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import type { DueReminder, PersistentAgentId, PersistentRoomScheduleJob, ScheduledRoom } from "../types";
import { pollWhileShown } from "../visible-poll";
import { ChatIcon, ChevronDownIcon, PlayIcon, PlusIcon, ReloadIcon, TrashIcon } from "./icons";
import { List, ListRow, type RowMark } from "./list-row";
import { type ReportOffers, TaskReportOffer, useReportOffers } from "./report-offers";
import { doWithJob, useRoomJobs } from "../room-jobs";
import { TaskSteps, taskStepsRefused, taskStepsWaiting } from "./room-jobs";
import { AwakeLine } from "./keep-awake";
import { problemOf } from "./reminder-form";
import { RoomDoor } from "./room-door";
import { TaskDialog, type TaskStart } from "./room-task-window";
import { clockTime } from "../clock";
import { cameDue, cameWords, daysAhead, dueSince, isOver, isReminder, isRunning, lastWords, lateWords, nameOf, newWhen, nextAt, ranWords, type RoomTasks, runOf, sinceWords, type Task, taskName, type Timing, timingHere, timingOf, whenWords } from "./scheduled-tasks";
import { SettingsWords } from "./settings-words";
import { TaskWaysOn } from "./task-ways-on";
import { ReminderButtons, untick } from "./due-reminders";
import { TaskCalendar } from "./task-calendar";
import { TaskClosedPages } from "./task-closed-pages";
import { useWatchedPages, WatchedPages } from "./watched-pages";
import { MailWaits } from "../everyday-apps/mail-wait-list";
import { FolderWaits } from "../folder-waits/folder-wait-list";
import { SureLine } from "./sure-line";
import { usePageMark } from "../page-marks";
import { UnreadLine } from "./unread-line";
import { t } from "../words";

const tasksOf = ({ timeZone, rooms }: Awaited<ReturnType<typeof fetchScheduledTasks>>): RoomTasks[] => rooms.map(({ room, ...tasks }) => ({ ...tasks, status: room, timeZone }));
/** The pointer comes to the page's name in the sidebar: read before its first visit, so it opens whole. */
export function readScheduledAhead(): void {
	if (tasksRead.rooms === null) void fetchScheduledTasks().then((read) => { tasksRead.rooms ??= tasksOf(read); }, () => {});
}

/** Each with the line it is offered by. */
const EXAMPLES: ReadonlyArray<TaskStart & { says: string }> = [
	{ says: "News about what a room works on", name: t("Morning news"), prompt: "Search the web for news from the last 24 hours about what we work on in this room. Give me the five that matter most, one sentence each, with a link.", when: { repeat: "weekday", time: "08:00" } },
	{ says: "What to do this week, the most urgent first", name: t("Weekly review"), prompt: "Go through everything that is still open in this room and tell me what to do this week, the most urgent first.", when: { repeat: "week", days: [1], time: "08:30" } },
	{ says: "A reminder to send in my hours", name: t("Reminder"), prompt: "Remind me to send in my hours for this week.", when: { repeat: "week", days: [5], time: "15:00" } },
	{ says: "Dates that come up in the next two weeks", name: t("What comes up"), prompt: "Look through the dates in this room's notes and what is still to do. Tell me which come up in the next two weeks and what I should prepare for each.", when: { repeat: "week", days: [0], time: "18:00" } },
	{ says: "A word when a price drops", name: t("Price check"), prompt: "Look up today's price of what we want to buy in this room. Tell me when it is lower than the last time you looked, and where.", when: { repeat: "day", time: "09:00" }, tellOnlyNew: true },
	{ says: "What we did today and what is left", name: t("End of the day"), prompt: "Sum up what we did in this room today in five short lines, and say what is left for tomorrow.", when: { repeat: "weekday", time: "17:30" } },
];

/** Scheduled: what has a time. A calendar, then every room's tasks as one list, what waits for the person above it, the next one first. */
export function ScheduledPage({ sidebar, onOpenRoom, onRefresh, learningOf }: { /** The one sidebar (rooms-sidebar.tsx). */ sidebar: ReactNode; onOpenRoom: (roomId: PersistentAgentId) => void; /** The room list counts each room's tasks. */ onRefresh: () => void; /** A room's Learning, from the room list. */ learningOf: (roomId: string) => boolean | undefined }) {
	const markRef = usePageMark("page");
	const { remote, capability } = useRemoteClientContext();
	const [rooms, setRoomsNow] = useState<RoomTasks[] | null>(tasksRead.rooms);
	const [failed, setFailed] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [turning, setTurning] = useState<Readonly<Record<string, boolean>>>({});
	const [dialog, setDialog] = useState<{ task?: Task; start?: TaskStart } | null>(null);
	const [doneOpen, setDoneOpen] = useState(false);
	/** What was switched here keeps its place while the page is open, so a press on the wrong switch is taken back where it was made. */
	const [turnedHere, setTurnedHere] = useState<string[]>([]);
	// Started with "Now": it has no time, so it goes to its room.
	const [startedIn, setStartedIn] = useState<string | null>(null);
	const jobs = useRoomJobs()?.jobs ?? [];
	const watched = useWatchedPages();
	const offers = useReportOffers();
	// A read shows only what no later read or change has overtaken.
	const turn = useRef(0);
	const setRooms = useCallback((next: (now: RoomTasks[] | null) => RoomTasks[] | null) => setRoomsNow((now) => (tasksRead.rooms = next(now))), []);

	const readNow = useRef(() => {});
	useEffect(() => {
		let open = true;
		const read = async () => {
			const mine = ++turn.current;
			try {
				const read = await fetchScheduledTasks();
				if (!open || mine !== turn.current) return;
				setRooms(() => tasksOf(read));
				setFailed(false);
			} catch {
				if (open && mine === turn.current) setFailed(true);
			}
		};
		const stop = pollWhileShown(() => void read(), 10_000);
		const again = readNow.current = () => void read();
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
		if (!on) setTurnedHere((now) => [...now, job.id]);
		try {
			changed(room.status.id, await updatePersistentRoomSchedule(room.status.id, job.id, { enabled: on }));
		} catch {
			setProblem(on ? `"${job.name}" couldn't be switched on. Try again.` : `"${job.name}" couldn't be switched off. Try again.`);
		}
		setTurning(({ [job.id]: _done, ...rest }) => rest);
	};

	const runTask = async ({ room, job }: Task) => {
		setProblem(null);
		try {
			await runScheduledTaskNow(room.status.id, job.id);
		} catch {
			setProblem(`"${job.name}" couldn't be started. Try again.`);
		}
		readNow.current();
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
	const own = (rooms ?? []).filter((room) => mayChange(room.status) && !room.status.temporary);
	const tasks = (rooms ?? []).flatMap((room) => room.jobs.map((job): Task => ({ room, job, run: runOf(job, room.runs) })));
	// What a room does with a mail or a file it waited for stands on the wait's own line, unless it went wrong.
	const listed = tasks.filter((task) => !isWaitRun(task.job) || lastWords(task)?.tone === "bad");
	const byNext = (a: Task, b: Task) => nextAt(a) - nextAt(b);
	// The reminders that are due, the longest first, as on All rooms.
	const dueAt = (task: Task) => cameDue(task)?.dueAt ?? "";
	const isOff = (task: Task) => {
		const came = cameDue(task);
		return task.job.type === "once" && !task.job.enabled && !isRunning(task) && dueSince(task) === null && (!came || came.done === true) && !turnedHere.includes(task.job.id);
	};
	// One that went wrong or waits for the person stays in sight; the rest of the finished ones, and those that won't come, fold away.
	const done = listed.filter((task) => (isOver(task) || isOff(task)) && !["bad", "ask"].includes(lastWords(task)?.tone ?? "")).sort((a, b) => byNext(b, a));
	// A mail that waits for a yes stands among the jobs already, with its answer.
	const asking = listed.filter((task) => lastWords(task)?.tone === "ask" && task.run?.held !== "waits").sort((a, b) => dueAt(a).localeCompare(dueAt(b)) || byNext(a, b));
	const rest = listed.filter((task) => !asking.includes(task) && !done.includes(task));
	const going = rest.filter((task) => task.job.enabled && !isOver(task)).sort(byNext);
	const shown = [...going, ...rest.filter((task) => !going.includes(task)).sort(byNext)];
	const unread = (rooms ?? []).filter((room) => room.unread);
	const steps = taskStepsWaiting(jobs), refused = taskStepsRefused(jobs);
	const maySay = (roomId: string) => own.some((room) => room.status.id === roomId), openRoom = (roomId: string) => onOpenRoom(roomId as PersistentAgentId);
	const starter = startedIn === null ? undefined : rooms?.find((room) => room.status.id === startedIn);
	const row = (task: Task) => (
		<TaskRow key={task.job.id} task={task} offers={offers} on={turning[task.job.id] ?? task.job.enabled} turning={task.job.id in turning} may={mayChange(task.room.status)}
			onTurn={() => void turnTask(task)} onEdit={() => setDialog({ task })} onOpenRoom={() => onOpenRoom(task.room.status.id)} onRun={() => void runTask(task)} onRead={() => readNow.current()} onDelete={() => deleteTask(task)} />
	);

	return (
		<div ref={markRef} className="landing-shell with-product-sidebar">
			{sidebar}
			<div role="main" className="landing dashboard-page sched-page">
				<div className="sched-column">
					<header className="page-head">
						<h1>Scheduled</h1>
						{own.length > 0 && <button type="button" className="rs-btn rs-btn-primary" onClick={() => setDialog({})}><PlusIcon size={14} />New task</button>}
					</header>
					{problem && <p className="sched-line is-bad" role="alert">{problem}</p>}
					{starter && <p className="sched-started" role="status"><span><strong>{nameOf(starter.status)}</strong> has started. The answer comes into the room.</span><button type="button" className="rs-btn rs-btn-sm" onClick={() => onOpenRoom(starter.status.id)}>Open room</button></p>}
					{rooms === null && (failed
						? <UnreadLine line="Your tasks can't be shown right now." onAgain={() => readNow.current()} />
						: <p className="sched-none is-late" role="status">Reading your tasks</p>)}
					{rooms !== null && (
						<div className="sched-lists">
							{listed.length > 0 && <TaskCalendar tasks={listed} onPress={(task, ran) => (ran || !mayChange(task.room.status) ? onOpenRoom(task.room.status.id) : setDialog({ task }))} {...(own.length > 0 ? { onNew: (date: string) => setDialog({ start: { name: "", prompt: "", when: { repeat: "once", date } } }) } : {})} />}
							{steps.length + asking.length > 0 && (
								<div className="sched-waits">
									<TaskSteps title="Waiting for you" asks jobs={steps} may={maySay} onOpenRoom={openRoom} />
									{asking.length > 0 && <List label={steps.length > 0 ? "Tasks waiting for you" : "Waiting for you"} quietLabel={steps.length > 0} asks>{asking.map(row)}</List>}
								</div>
							)}
							{shown.length > 0 && <div><List label="Coming up">{shown.map(row)}</List>{shown.some(isRunning) && <AwakeLine />}</div>}
							{listed.length > 0 && shown.length + asking.length + steps.length + unread.length === 0 && <p className="sched-none">Nothing is coming up.</p>}
							<TaskSteps title="Not done" jobs={refused} may={maySay} onOpenRoom={openRoom} />
							{listed.length + steps.length + unread.length === 0 && (
								<>
									<p className="sched-none">{rooms.length > 0 ? "Give a room a task and a time. The answer waits for you in the room." : "Give a room a task and a time. The answer waits for you in the room. You have no room yet."}</p>
									{rooms.length === 0 && <a className="rs-btn sched-to-rooms" href={appRouteHash({ screen: "home" })}>Create a room</a>}
									{own.length > 0 && <List label="Start from one of these" className="sched-ideas">{EXAMPLES.map((example) => <ListRow key={example.name} lead={<PlusIcon size={16} />} title={example.says} end={whenWords(timingOf(newWhen(example.when)) as Timing)} onPress={() => setDialog({ start: example })} />)}</List>}
								</>
							)}
							<WatchedPages {...watched} may={maySay} onOpenRoom={onOpenRoom} />
							<MailWaits may={maySay} onOpenRoom={onOpenRoom} />
							<FolderWaits may={maySay} onOpenRoom={onOpenRoom} />
							{unread.length > 0 && <p className="sched-line">{`The tasks of ${unread.map((room) => nameOf(room.status)).join(", ")} can't be shown right now.`}</p>}
							{done.length > 0 && (
								<div>
									<button type="button" className="sched-fold" aria-expanded={doneOpen} onClick={() => setDoneOpen((now) => !now)}>One-time tasks that are over or off <span>{done.length}</span><ChevronDownIcon size={12} /></button>
									{doneOpen && <ul className="list-rows" aria-label="One-time tasks that are over or off">{done.map(row)}</ul>}
								</div>
							)}
						</div>
					)}
				</div>
			</div>
			{dialog && <TaskDialog task={dialog.task} start={dialog.start} rooms={own} learningOf={learningOf} onChanged={changed} onStarted={setStartedIn} onClose={() => setDialog(null)} />}
		</div>
	);
}

/** "Since 09:00" while it waits for its tick, "Came at 09:00" after. */
const sinceOf = ({ dueAt, done }: DueReminder): string => (done ? cameWords(dueAt) : sinceWords(dueAt));

/** At a row's end: what it does now. When it comes next stands under its name and in the calendar. */
function endWords(task: Task): string {
	const last = lastWords(task), came = cameDue(task);
	if (last?.tone === "now") return last.text;
	if (came) return came.done && isOver(task) ? cameWords(came.dueAt) : came.done ? "Done" : "";
	return isOver(task) ? ranWords(task) ?? "" : "";
}

/** "Ran at 15:17", where today's answer came and nothing else is to be said of it: the way to that answer. */
function ranToday(task: Task, on: boolean): string | null {
	const { run } = task, tone = lastWords(task)?.tone;
	if (!on || isReminder(task.job) || isOver(task) || run?.status !== "succeeded" || tone) return null;
	const ran = new Date(run.finishedAt ?? run.updatedAt).getTime();
	return daysAhead(ran) === 0 ? t("Ran at {time}", { time: clockTime(new Date(ran)) }) : null;
}

/** One task as a row: its name, when it runs and in which room. Under it only what went wrong, waits or asks. A press opens it. */
function TaskRow({ task, offers, on, turning, may, onTurn, onEdit, onOpenRoom, onRun, onRead, onDelete }: { onRun: () => void; /** Something it started changed the task: read it again. */ onRead: () => void; task: Task; offers: ReportOffers; on: boolean; turning: boolean; /** This person may change it. */ may: boolean; onTurn: () => void; onEdit: () => void; onOpenRoom: () => void; onDelete: () => Promise<void> }) {
	const { room, job, run } = task, over = isOver(task), last = lastWords(task), busy = isRunning(task) || dueSince(task) !== null, reminder = isReminder(job), came = cameDue(task);
	const said = last && last.tone !== "now" && !(reminder && came?.done) ? last : null, late = run?.status === "succeeded" && lateWords(run.source.dueAt, new Date(run.startedAt ?? run.createdAt).getTime()) !== "";
	// A reminder that comes once has its time under its name already.
	const oneTime = came && !came.done && job.type === "once" && Date.parse(came.dueAt) === Date.parse(job.schedule);
	const ran = came && !came.done ? sinceOf(came) : said || late ? (reminder ? null : ranWords(task)) : null;
	const when = scheduleCanRun(job) ? whenWords(timingHere(job, room.timeZone)) : "";
	const [sure, setSure] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const now = useRoomJobs()?.jobs.find((one) => one.scheduled && one.id === run?.runId);
	const stop = now && may && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" aria-label={`Stop “${taskName(job)}”`} onClick={() => { setProblem(null); void doWithJob(now, { do: "stop" }).then(onRead, (error: Error) => setProblem(error.message)); }}>Stop</button>;
	const answer = last?.tone === "ask" && may && !reminder && (room.status.waitsForYou || run?.held === "waits"), today = ranToday(task, on);
	const toAnswer = !answer && today && <button type="button" className="rs-btn rs-btn-sm task-ran" aria-label={`${today}. Open the answer`} title="Open the answer" onClick={onOpenRoom}>{today}</button>;
	// Always in view, on a phone as its sign alone: a task is tried before its time comes.
	const runs = may && !reminder && job.enabled && !busy && scheduleCanRun(job) ? { type: "button" as const, "aria-label": `Run now: “${taskName(job)}”`, title: "Run now", onClick: onRun } : null;
	const runNow = runs && <><span className="run-now-words"><button {...runs} className="rs-btn rs-btn-sm rs-btn-quiet">Run now</button></span><span className="run-now-sign"><button {...runs} className="rs-btn rs-btn-icon rs-btn-sm rs-btn-quiet"><PlayIcon size={14} /></button></span></>;
	const marks: RowMark[] = [
		...(may && came?.done ? [{ label: "Not done yet", icon: <ReloadIcon size={14} />, onPick: () => { setProblem(null); void untick(room.status.id, job.id, came.dueAt).catch((error) => setProblem(problemOf(error))); } }] : []),
		{ label: "Open room", icon: <ChatIcon size={14} />, onPick: onOpenRoom },
		// Not while it runs: Stop comes in at the row's end then, and would push this under a pointer that has just pressed Run now.
		...(may && !stop ? [{ label: "Delete", icon: <TrashIcon size={14} />, danger: true, onPick: () => setSure(true) }] : []),
	];
	const due = may && !sure && came && !came.done && <ReminderButtons roomId={room.status.id} job={job} dueAt={came.dueAt} onChoose={onEdit} onProblem={setProblem} />;
	const under: ReactNode[] = [
		(said || ran) && !oneTime && !sure && <p key="last" className={`task-last${said?.tone ? ` is-${said.tone}` : ""}`}>{said && <span><SettingsWords words={said.text} /></span>}{ran && <small>{ran}</small>}{answer && <button type="button" className="rs-btn rs-btn-sm" aria-label={`Answer ${nameOf(room.status)}`} onClick={onOpenRoom}>Answer</button>}</p>,
		sure && <SureLine key="sure" question={reminder ? "Delete this reminder?" : "Delete this task?"} onKeep={() => setSure(false)} onSure={onDelete} />,
		may && !sure && problem && <p key="problem" className="job-problem" role="alert">{problem}</p>,
		may && !reminder && job.enabled && run?.error?.ai && run.status === "failed" && !busy && !sure && <TaskWaysOn key="ways" roomId={room.status.id} jobId={job.id} run={run} onAgain={onRead} />,
		run?.closed && !reminder && !busy && !sure && <TaskClosedPages key="closed" roomId={room.status.id} jobId={job.id} runId={run.runId} closed={run.closed} may={may} onAgain={onRead} />,
		may && !reminder && !sure && offers.list.some((offer) => offer.jobId === job.id) && <TaskReportOffer key="offer" jobId={job.id} offers={offers} />,
	].filter(Boolean);
	return (
		<ListRow className={`task-row${on && !over ? "" : " is-quiet"}${last?.tone === "now" ? " is-now" : ""}`} pressLabel={taskName(job)} {...(may ? { onPress: onEdit } : {})}
			lead={<RoomDoor id={room.status.id} name={nameOf(room.status)} size={28} light={last?.tone === "ask" ? "input-needed" : last?.tone === "now" ? "answering" : null} />}
			title={taskName(job)} second={<>{!over && !on && <span className="task-paused is-under">Paused · </span>}{when && <span className="task-when">{when}</span>}{when && <span className="task-dot"> · </span>}<span className="task-room">{nameOf(room.status)}</span></>}
			end={endWords(task) || null} marks={marks}
			control={(due || stop || toAnswer || runNow || !over) && <>{due}{stop}{toAnswer}{!stop && runNow}{!over && !on && <small className="task-paused">Paused</small>}{!over && !(due && job.type === "once") && <input type="checkbox" role="switch" className="workspaces-tool-switch" aria-label={taskName(job)} title={on ? "On" : "Off"} checked={on} disabled={!may || turning} onChange={onTurn} />}</>}>
			{under.length > 0 ? under : null}
		</ListRow>
	);
}
