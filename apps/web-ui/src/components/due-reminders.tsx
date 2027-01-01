import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { appRouteHash } from "../app-route";
import { clockTime } from "../clock";
import { type CameDue, useCameDue } from "../due-reminders";
import { type StillRow, useGlide, useHeld, useStillRows } from "../still-rows";
import { wholeWork } from "../../../web-server/src/room-jobs/reminder-words";
import { answerReminder } from "../persistent-room-schedules-api";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import { onKeptChange } from "../room-kept";
import { useRoomReadOnly } from "../room-read-only";
import type { PersistentRoomScheduleJob } from "../types";
import { CheckIcon, ChevronDownIcon, ClockIcon } from "./icons";
import { draftOf, problemOf, ReminderForm, saveReminder } from "./reminder-form";
import { List, ListRow } from "./list-row";
import { LineAct } from "./memory-line";
import { RoomDoor } from "./room-door";
import { dateValue, nameOf, sinceWords, taskName, whenWords } from "./scheduled-tasks";
import { SidebarRowMenu } from "./sidebar-row-menu";
import { plural, small, t } from "../words";

/* A REMINDER THAT IS DUE: it stays until the person says that it is done, or when to come back. */

const HOUR_MS = 3_600_000;
/** So many stand over the message box at first. */
const SHOWN_HERE = 2;
/** So long one that is ticked or put off stays in its list, to take that back. */
const TICKED_MS = 15_000;

/** Its room says it within so long, and it is answered under its words there. */
const COMES_MS = 20_000;
const JUST_CAME_MS = 120_000;

/** The times Later offers by themselves: in an hour, this evening while that is further off, tomorrow morning. */
function laterTimes(): { label: string; at: Date }[] {
	const now = new Date(), evening = new Date(now), morning = new Date(now);
	evening.setHours(18, 0, 0, 0);
	morning.setDate(morning.getDate() + 1);
	morning.setHours(9, 0, 0, 0);
	return [{ label: "In an hour", at: new Date(now.getTime() + HOUR_MS) }, ...(evening.getTime() - now.getTime() > 1.5 * HOUR_MS ? [{ label: `This evening at ${clockTime(evening)}`, at: evening }] : []), { label: `Tomorrow at ${clockTime(morning)}`, at: morning }];
}

/** Done, and for one that comes once Later. `onChoose`: the person wants another time than those. */
export function ReminderButtons({ roomId, job, dueAt, onChoose, onProblem }: { roomId: string; job: PersistentRoomScheduleJob; dueAt: string; onChoose: () => void; onProblem: (problem: string | null) => void }) {
	const [busy, setBusy] = useState(false);
	const [menu, setMenu] = useState<{ x: number; y: number; over: number } | null>(null);
	const later = useRef<HTMLButtonElement>(null);
	const name = taskName(job);
	const answer = async (is: "done" | "later", at: string) => {
		setBusy(true);
		onProblem(null);
		try {
			await answerReminder(roomId, job.id, is, at);
		} catch (error) {
			onProblem(problemOf(error));
		}
		setBusy(false);
		window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
	};
	return (
		<span className="reminder-buttons">
			<button type="button" className="rs-btn rs-btn-sm" disabled={busy} aria-label={`Done: ${name}`} onClick={() => void answer("done", dueAt)}><CheckIcon size={14} />Done</button>
			{job.type === "once" && <button ref={later} type="button" className="rs-btn rs-btn-sm" disabled={busy} aria-haspopup="menu" aria-expanded={menu !== null} aria-label={`Later: ${name}`} onClick={() => { const box = later.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.left, y: box.bottom + 4, over: box.top }); }}>Later<ChevronDownIcon size={12} /></button>}
			{/* On the page itself: inside the row, the message box and the chat's edge would lie over it. */}
			{menu && createPortal(<SidebarRowMenu label="Remind me again" at={menu} onClose={(byKey) => { setMenu(null); if (byKey) later.current?.focus(); }}
				items={[...laterTimes().map(({ label, at }) => ({ label, onPick: () => void answer("later", at.toISOString()) })), { label: "Choose a time…", apart: true, onPick: onChoose }]} />, document.body)}
		</span>
	);
}

/** Takes a tick back, or the later time. */
export const untick = (roomId: string, jobId: string, dueAt: string): Promise<void> => answerReminder(roomId, jobId, "open", dueAt).finally(() => window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT)));

/** The rows of the reminders that are due, and for a while of the ones ticked or put off there. `roomId`: this room's alone, in its chat. */
export function useReminderRows(roomId?: string): StillRow[] {
	const all = useCameDue(), there = useSyncExternalStore(listen, () => inChat), [now, setNow] = useState(Date.now);
	const came = useMemo(() => (roomId ? all.filter(({ task, saidAt, dueAt }) => task.room.status.id === roomId && !there.has(task.job.id) && now - Date.parse(saidAt ?? dueAt) >= COMES_MS) : all), [all, roomId, there, now]);
	useEffect(() => {
		if (!roomId || !all.some(({ saidAt, dueAt }) => now - Date.parse(saidAt ?? dueAt) < COMES_MS)) return;
		const timer = window.setTimeout(() => setNow(Date.now()), COMES_MS / 4);
		return () => window.clearTimeout(timer);
	}, [all, roomId, now]);
	// Ticked or put off here, just now.
	const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
	const seen = useRef(new Map<string, string>());
	useEffect(() => {
		const now = came.filter((one) => one.done && seen.current.get(one.task.job.id) === one.dueAt).map((one) => one.task.job.id);
		seen.current = new Map(came.filter((one) => !one.done).map((one) => [one.task.job.id, one.dueAt]));
		if (now.length === 0) return;
		setTicked((before) => new Set([...before, ...now]));
		window.setTimeout(() => setTicked((before) => new Set([...before].filter((id) => !now.includes(id)))), TICKED_MS);
	}, [came]);
	return came.filter((one) => !one.done || ticked.has(one.task.job.id) || seen.current.has(one.task.job.id)).map((one) => ({ key: `due ${one.task.job.id}`, row: () => <ReminderRow key={`due ${one.task.job.id}`} {...one} here={roomId !== undefined} /> }));
}

/** On top of All rooms: the reminders that are due. What a room waits for its door says, but no door can carry Done and Later. Nothing moves under the person's hand, and what moves after that glides. `otherwise`: what may be offered while none is due. */
export function RemindersOnTop({ otherwise }: { otherwise?: ReactNode }) {
	const block = useRef<HTMLDivElement>(null), rows = useStillRows(useReminderRows(), useHeld(block));
	useGlide(block, true);
	// Done goes as it is pressed, and what comes in its place is the way into the room, or Undo: the second press of a double-click is for neither.
	return <div className="due-on-top" ref={block} onClickCapture={(event) => { if (event.detail > 1) { event.preventDefault(); event.stopPropagation(); } }}>{rows.length > 0 ? <List label="Reminders due" quietLabel asks>{rows.map(({ row }) => row(false))}</List> : otherwise}</div>;
}

/** Over the message box of its room: a reminder that is due waits there once the chat went on under its words, or where the room couldn't say it. */
export function RemindersHere({ roomId }: { roomId: string }) {
	const rows = useReminderRows(roomId), [all, setAll] = useState(false);
	// A single one more stands there itself, in place of a line that says so.
	const more = rows.length > SHOWN_HERE + 1 ? rows.length - SHOWN_HERE : 0;
	return rows.length > 0 && <div className="jobs-dock due-here">
		<List label="Reminders due" quietLabel asks>{(more > 0 && !all ? rows.slice(0, SHOWN_HERE) : rows).map(({ row }) => row(false))}</List>
		{more > 0 && <LineAct className="due-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : plural(more, "{n} more|{n} more")}</LineAct>}
	</div>;
}

/** The same in the frame of a room that opens, once its chat is there: what the room has said is answered under its words, and only the chat shows that. */
export function RemindersInFrame({ roomId, chatHere }: { roomId: string; chatHere: () => boolean }) {
	return useSyncExternalStore(onKeptChange, chatHere) && <RemindersHere roomId={roomId} />;
}

/** What a due reminder is answered with: Done and Later, or Undo once it is done or put off, and what opens or went wrong under them. */
function useAnswer({ task: { room, job }, dueAt, done, again }: CameDue) {
	const readOnly = useRoomReadOnly(), roomId = room.status.id, may = !readOnly && room.status.sharing?.yourRole !== "member";
	const [problem, setProblem] = useState<string | null>(null);
	const [choosing, setChoosing] = useState(false);
	// The button pressed here is gone: the keyboard goes on at the one that took its place. Done pressed in its room, or on another device, takes it nowhere.
	const control = useRef<HTMLSpanElement>(null), was = useRef(done), pressed = useRef(false);
	useEffect(() => {
		if (was.current === done) return;
		if (pressed.current && document.activeElement === document.body) control.current?.querySelector<HTMLElement>(".rs-btn")?.focus();
		was.current = done;
		pressed.current = false;
	}, [done]);
	return {
		control: may && !choosing && <span ref={control} onClickCapture={() => { pressed.current = true; }}>{done ? <button type="button" className="rs-btn rs-btn-sm" aria-label={`${again ? "Not later" : "Not done"}: ${taskName(job)}`} onClick={() => void untick(roomId, job.id, dueAt).catch((error) => setProblem(problemOf(error)))}>Undo</button>
			: <ReminderButtons roomId={roomId} job={job} dueAt={dueAt} onChoose={() => setChoosing(true)} onProblem={setProblem} />}</span>,
		under: ((choosing && !done) || problem) && <>
			{choosing && !done && <ReminderForm start={newTimeFor(job, room.timeZone)} save="Save" onClose={() => setChoosing(false)} onSave={(draft) => saveReminder(roomId, job, draftOf(job, room.timeZone), draft).finally(() => window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT)))} />}
			{problem && <p className="job-problem" role="alert">{problem}</p>}
		</>,
	};
}

/** The reminders whose words end the chat on screen: they are answered there, not over the message box as well. */
let inChat: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const stands = (id: string, there: boolean) => {
	inChat = new Set([...inChat].filter((other) => other !== id).concat(there ? [id] : []));
	for (const listener of listeners) listener();
};

/** For the arrow of who reads further up: the newest reminder that waits for its answer at the end of the chat. */
export function useWaitsAtEnd(roomId: string | null | undefined): string | undefined {
	const there = useSyncExternalStore(listen, () => inChat);
	const one = useCameDue().filter(({ task, done }) => !done && task.room.status.id === roomId && there.has(task.job.id)).at(-1);
	return one && t("Reminder: {name}", { name: taskName(one.task.job) });
}

/** Right under a reminder that ends the chat. */
export function ReminderSaid({ roomId, name, dueAt }: { roomId: string; name: string; dueAt: string | undefined }) {
	const one = useCameDue().find(({ task, dueAt: came }) => task.room.status.id === roomId && came === dueAt && task.job.name === name);
	if (one) return <SaidLast key={one.task.job.id} {...one} />;
	return dueAt && Date.now() - Date.parse(dueAt) < JUST_CAME_MS ? <JustCame /> : null;
}

/** It came a moment ago and is read now, not with the next look at all of them: the chat goes to its end with the place of its buttons. */
function JustCame() {
	useEffect(() => { window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT)); }, []);
	return <div className="bubble-row reminder-said" />;
}

function SaidLast(one: CameDue) {
	const id = one.task.job.id, { control, under } = useAnswer(one);
	useLayoutEffect(() => { stands(id, true); return () => stands(id, false); }, [id]);
	// The fields open at the end of the chat, half of them under the message box.
	const row = useRef<HTMLDivElement>(null), opened = !!under;
	useLayoutEffect(() => { if (opened) row.current?.scrollIntoView({ block: "nearest" }); }, [opened]);
	return (control || under) && <div ref={row} className="bubble-row reminder-said">{one.done && <span className="reminder-said-done">{one.again ? t("Comes back {when}", { when: whenWords({ type: "once", schedule: one.again }, true) }) : <><CheckIcon size={14} />Done</>}</span>}{control}{under}</div>;
}

function ReminderRow({ task, dueAt, done, again, here }: CameDue & { here: boolean }) {
	const { room, job } = task, roomId = room.status.id, roomName = nameOf(room.status);
	const { control, under } = useAnswer({ task, dueAt, done, again });
	const all = here ? wholeWork(job) : taskName(job), words = useRef<HTMLSpanElement>(null), [unfolds, setUnfolds] = useState(false), [open, setOpen] = useState(false);
	useLayoutEffect(() => {
		if (!here || open) return;
		const look = () => { const title = words.current?.parentElement; setUnfolds(!!title && title.scrollHeight > title.clientHeight + 1); };
		look();
		window.addEventListener("resize", look);
		return () => window.removeEventListener("resize", look);
	}, [here, open, all]);
	return (
		<ListRow className={`due-reminder${done && !again ? " is-done" : ""}${open ? " is-open" : ""}`} lead={here ? <ClockIcon size={18} /> : <RoomDoor id={roomId} name={roomName} size={28} />} title={<span ref={words}>{all}</span>} second={again ? t(here ? "Comes back {when}" : "{room}, comes back {when}", { room: roomName, when: whenWords({ type: "once", schedule: again }, true) }) : here ? (done ? "Done" : `Reminder, ${small(sinceWords(dueAt))}`) : done ? t("{room}, done", { room: roomName }) : `${roomName}, ${small(sinceWords(dueAt))}`} whole href={here ? undefined : appRouteHash({ screen: "room", agentId: roomId })} onPress={unfolds ? () => setOpen(!open) : undefined} expanded={unfolds ? open : undefined}
			control={control}>{under}</ListRow>
	);
}

/** A due reminder's fields with a time still to come, tomorrow at the same hour: its own is over and couldn't be saved. */
function newTimeFor(job: PersistentRoomScheduleJob, timeZone: string | undefined) {
	const draft = draftOf(job, timeZone);
	if (job.type !== "once") return draft;
	const tomorrow = new Date();
	tomorrow.setDate(tomorrow.getDate() + 1);
	return { ...draft, when: { ...draft.when, date: dateValue(tomorrow) } };
}
