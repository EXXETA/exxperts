import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { readTaskOffer, TASK_OFFER_TOOL } from "../../../web-server/src/room-jobs/task-offer";
import { TASK_CHANGE_TOOL } from "../../../web-server/src/scheduled-task-change";
import type { WrittenWhen } from "../../../web-server/src/room-jobs/task-from-words";
import { reminderWords, remindsOf } from "../../../web-server/src/room-jobs/reminder-words";
import { TaskNeeds } from "../everyday-apps/task-needs";
import { createPersistentRoomSchedule, fetchPersistentRoomSchedules, SCHEDULE_CREATED_THEN_GONE_CODE } from "../persistent-room-schedules-api";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import { useRoomReadOnly } from "../room-read-only";
import type { ChatItem, PersistentRoomScheduleJob, PersistentRoomSchedulesResponse } from "../types";
import { untick } from "./due-reminders";
import { whenForgotten } from "./kept-state";
import { LineAct } from "./memory-line";
import { named, TaskLine } from "./task-line";
import { offerCardId } from "../../../web-server/src/offer-card-id";
import { problemOf, type ReminderDraft, ReminderForm, saidAs, zoned } from "./reminder-form";
import { TaskWaits } from "./task-waits";
import type { TaskLeft } from "../../../web-server/src/room-jobs/left-unset";
import { TaskDialog, type TaskStart } from "./room-task-window";
import { isReminder, newWhen, runsUntil, sameTiming, taskName, timingHere, timingOf, whenWords } from "./scheduled-tasks";
import { t } from "../words";

/* A SCHEDULED TASK SAID IN THE CHAT. The room fills it in from what the person said, whole and in sight, and one press makes
   it. Nothing is scheduled before that, but for a plain reminder the person asked for: the server has set that one
   (web-server task-offer-tool.ts), and the card shows it with Undo. */

/**
 * The task a card made: by its own Create, or one like it at the very same time. The same words alone don't do: asked for
 * again in the same words, a new reminder would show the old one, due since a while, and have no Create.
 */
const madeBy = (jobs: readonly PersistentRoomScheduleJob[], step: string, start: TaskStart, zone: string | undefined): PersistentRoomScheduleJob | undefined => {
	const timing = timingOf(newWhen(start.when));
	return jobs.find((job) => job.offer === offerCardId(step)) ?? ("problem" in timing ? undefined : jobs.find((job) => job.name === start.name && job.prompt === start.prompt && sameTiming(timingHere(job, zone), timing)));
};

/** `setAs`: the id of the reminder that is set already. `replaced`: a later card holds a change to this one, or the person took it away: it can't be created any more. `wrote`: when the person wrote it should come, where the room filled in another moment. `left`: what the app filled in itself, as the room set nothing up. */
export function TaskOfferCard(props: { step: string; args: unknown; left?: TaskLeft; setAs?: string; /** What the task's `updatedAt` is while a later line of the chat holds how it stands. */ movedAt?: unknown; /** Whether a later line was asked to switch it off. */ offBelow?: boolean; /** It came since, further down. */ saidBelow?: boolean; replaced?: "changed" | "away"; wrote?: WrittenWhen; roomId: string; roomName: string }) {
	return props.setAs ? <ReminderSet {...props} setAs={props.setAs} /> : <OfferToCreate {...props} />;
}

/** Each room's tasks as last read: its cards stand from the first picture of the room on, and nothing under them moves. */
const lastRead = new Map<string, PersistentRoomSchedulesResponse>();
whenForgotten(() => lastRead.clear());
/** Whichever card asked, all of them hear the answer: none goes on with how a task was before. */
const readers = new Set<() => void>();
const onRead = (reader: () => void) => { readers.add(reader); return () => { readers.delete(reader); }; };
/** All cards of a chat ask at the same moment: one answer serves them. */
const asking = new Map<string, Promise<PersistentRoomSchedulesResponse>>();
let asks = 0;
const askOfLast = new Map<string, number>();
function readTasks(roomId: string): Promise<PersistentRoomSchedulesResponse> {
	const ask = ++asks;
	// An answer that was overtaken by a later one says how it was before: the later one stands.
	const asked = asking.get(roomId) ?? fetchPersistentRoomSchedules(roomId).then((answer) => {
		const last = lastRead.get(roomId);
		if (last && ask < (askOfLast.get(roomId) ?? 0)) return last;
		askOfLast.set(roomId, ask);
		lastRead.set(roomId, answer);
		for (const reader of readers) reader();
		return answer;
	});
	asking.set(roomId, asked);
	queueMicrotask(() => { if (asking.get(roomId) === asked) asking.delete(roomId); });
	return asked;
}

/** The tasks of a room that opens for the first time, where its chat has cards: they stand whole with it. */
export async function readTasksAhead(roomId: string, items: readonly ChatItem[]): Promise<void> {
	if (!lastRead.has(roomId) && items.some((item) => item.kind === "tool" && (item.name === TASK_OFFER_TOOL || item.name === TASK_CHANGE_TOOL))) await readTasks(roomId).catch(() => undefined);
}

/** The tasks of a room as last read, read again as the card opens and after each change made on this page. Null until the first answer. */
export function useTasksOf(roomId: string): Pick<PersistentRoomSchedulesResponse, "jobs" | "timeZone" | "reminders"> | null {
	useEffect(() => {
		const read = () => void readTasks(roomId).catch(() => {});
		read();
		window.addEventListener(ROOMS_CHANGED_EVENT, read);
		return () => window.removeEventListener(ROOMS_CHANGED_EVENT, read);
	}, [roomId]);
	return useSyncExternalStore(onRead, () => lastRead.get(roomId) ?? null);
}

/** Reminders that are set no more, as read: their lines say so from the first picture on. */
const setNoMore = new Set<string>();
/** A task's own window over the chat, as a press on its line opens it: there it is changed and deleted. */
export function useTaskWindow(roomId: string, roomName: string, job: PersistentRoomScheduleJob | null | undefined, list: ReturnType<typeof useTasksOf>): { open?: () => void; window: ReactNode } {
	const readOnly = useRoomReadOnly();
	const [shown, setShown] = useState(false);
	const room = { status: { id: roomId, displayName: roomName, lastUsedAt: null }, jobs: list?.jobs ?? [], runs: [], timeZone: list?.timeZone, reminders: list?.reminders };
	return {
		open: job && !readOnly ? () => setShown(true) : undefined,
		window: shown && job && createPortal(<TaskDialog inRoom task={{ job, room, run: null }} rooms={[room]} onClose={() => setShown(false)} onChanged={() => window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT))} />, document.body),
	};
}

/** A reminder that is set, by the server as the person asked or by their Create. What it says comes from the room's tasks as they are now: "set" only while it is there. */
export function ReminderSet({ args, left, setAs, movedAt, offBelow = false, saidBelow = false, roomId, roomName }: { args?: unknown; left?: TaskLeft; setAs: string; movedAt?: unknown; offBelow?: boolean; saidBelow?: boolean; roomId: string; roomName: string }) {
	const readOnly = useRoomReadOnly();
	const list = useTasksOf(roomId);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const card = useStaysAtTheEnd(`${roomId} ${setAs}`);
	// The rest of the page, such as Scheduled beside the chat, hears of one that was set just now.
	const isNew = useRef(true);
	const job = list?.jobs.find(({ id }) => id === setAs), came = list?.reminders?.[setAs];
	// The tasks as read before it was set don't hold it yet.
	const before = useRef(list).current;
	if (list && list !== before) setNoMore[job ? "delete" : "add"](setAs);
	const shown = useTaskWindow(roomId, roomName, job, list);
	useEffect(() => {
		if (!job || !isNew.current) return;
		isNew.current = false;
		if (Date.now() - Date.parse(job.createdAt) < 30_000) window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
	}, [job]);
	const next = job?.enabled ? runsUntil({ job, room: { status: { id: roomId, displayName: roomName, lastUsedAt: null }, jobs: [], runs: [], timeZone: list?.timeZone }, run: null }, Date.now() + 400 * 86_400_000)[0] : undefined;
	// Its time comes while the chat is open: then the card says so by itself.
	useEffect(() => {
		if (next === undefined || next - Date.now() > 86_400_000) return;
		const timer = window.setTimeout(() => window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT)), next - Date.now() + 500);
		return () => window.clearTimeout(timer);
	}, [next]);
	const offer = left ?? readTaskOffer(args);
	if (!job && "problem" in offer) return null;
	// Moved or switched off by a later message: this line says what was set then, and that message's line the rest.
	const told = saidBelow && came !== undefined;
	const past = job !== undefined && !("problem" in offer) && ((told && job.type === "once") || (came === undefined && ((movedAt !== undefined && job.updatedAt <= String(movedAt)) || (offBelow && !job.enabled))));
	const timing = job && (!past || came !== undefined) ? timingHere(job, list?.timeZone) : timingOf(newWhen((offer as TaskStart).when));
	const doing = async (what: () => Promise<unknown>) => {
		setBusy(true);
		setProblem(null);
		try {
			await what();
		} catch (error) {
			setProblem(problemOf(error));
		}
		window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
		setBusy(false);
	};
	// While it is due, Done and Later stand over the message box alone (due-reminders.tsx).
	const due = came !== undefined && !came.done && !past, waits = next !== undefined;
	const name = job ? taskName(job) : (offer as TaskStart).name;
	const when = "problem" in timing || (past && came !== undefined && job.type === "once") ? "" : whenWords(timing, true);
	const trouble = problem && <p className="job-problem" role="alert">{problem}</p>;
	const line = named(name, when), set = <>Reminder: {line}</>;
	// Its time comes and goes without another word here: its own message says it, and Done and Later stand there.
	const stands = !job && setNoMore.has(setAs) ? <>Not set any more: <s>{line}</s></> : job && !past && came?.done ? <>Done: {named(name)}{waits && `. It comes again ${when}.`}</> : job && !past && !job.enabled && !due ? <>Switched off: <s>{line}</s></> : set;
	return (
		<TaskLine at={card} label={`Reminder: ${name}`} made={waits || came !== undefined} said={stands} opens={shown.open}
			undo={job && !past && !readOnly && came && !due && !waits ? () => void doing(() => untick(roomId, job.id, came.dueAt)) : undefined} busy={busy}>
			{trouble}
			{shown.window}
		</TaskLine>
	);
}

/** When a card that came with the answer looks whether all of it is in sight: the message just sent glides to its place meanwhile. */
const LOOKS_AT_MS = [150, 600, 1_200, 2_000];
/** The words fade out above the message box. */
const FADES_PX = 28;

/**
 * What a card says comes in steps, after the chat has scrolled to its end: a reader at the end stays there, with its
 * buttons in sight. The chat holds the message just sent near its top, which on a phone leaves a card's buttons under
 * the message box: where the card begins in sight, the chat moves up by what is missing, unless the reader moved it.
 */
export function useStaysAtTheEnd(key: string) {
	// A line may become a card and back as its task is read: whichever stands there now is watched.
	const [drawn, setDrawn] = useState<HTMLElement | null>(null);
	useLayoutEffect(() => {
		const chat = drawn?.closest(".messages");
		if (!drawn || !chat) return;
		let height = 0;
		const watcher = new ResizeObserver(([entry]) => {
			const grown = entry!.target.getBoundingClientRect().height - height;
			height += grown;
			if (grown > 0 && chat.scrollHeight - chat.scrollTop - chat.clientHeight < grown + 40) chat.scrollTop = chat.scrollHeight;
		});
		watcher.observe(drawn);
		const look = () => {
			if (!drawn.closest(".transcript-turn.reserved")) return;
			const box = drawn.getBoundingClientRect(), view = chat.getBoundingClientRect();
			const under = box.bottom + FADES_PX - view.bottom;
			if (under > 1 && box.top < view.bottom + FADES_PX && box.top - under > view.top) chat.scrollTop += under;
		};
		const looks = LOOKS_AT_MS.map((ms) => window.setTimeout(look, ms));
		const theirs = () => { for (const timer of looks) window.clearTimeout(timer); };
		const moves = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
		for (const move of moves) chat.addEventListener(move, theirs, { passive: true });
		return () => {
			watcher.disconnect();
			theirs();
			for (const move of moves) chat.removeEventListener(move, theirs);
		};
	}, [key, drawn]);
	return setDrawn;
}

function OfferToCreate({ step, args, left, wrote, replaced, roomId, roomName }: { step: string; args: unknown; left?: TaskLeft; replaced?: "changed" | "away"; wrote?: WrittenWhen; roomId: string; roomName: string }) {
	const readOnly = useRoomReadOnly();
	const offer = readTaskOffer(args);
	const [problem, setProblem] = useState<string | null>(null);
	const [changing, setChanging] = useState(false);
	// Theirs stands on the card, and the room's own is a press away.
	const [asRoomSaid, setAsRoomSaid] = useState(false);
	const theirs = wrote && !asRoomSaid ? wrote : null;
	const start: TaskStart | null = left ?? ("problem" in offer ? null : { name: offer.name, prompt: offer.instructions, when: theirs ?? offer.when, tellOnlyNew: offer.onlyNew });
	const key = `${roomId} ${step}`;
	// The card that took this one's place has the same words: the task it made is not this one's.
	const mineIn = (list: PersistentRoomSchedulesResponse) => (replaced ? list.jobs.find((job) => job.offer === offerCardId(step)) : start && madeBy(list.jobs, step, start, list.timeZone)) ?? null;
	// As last read, it is a line from its first picture on, and no card first.
	const [before] = useState(() => lastRead.get(roomId));
	const [made, setMade] = useState<PersistentRoomScheduleJob | null>(() => (before ? mineIn(before) : null));
	const [state, setState] = useState<"reading" | "ready" | "busy" | "gone">(before ? "ready" : "reading");
	const [zone, setZone] = useState<string | undefined>(before?.timeZone);
	useEffect(() => {
		let open = true;
		const read = () => void readTasks(roomId).then((list) => {
			if (!open || !start) return;
			setZone(list.timeZone);
			const mine = mineIn(list);
			// Made on another screen, changed since, or deleted: the card says how it stands.
			setMade((now) => mine ?? (now && list.jobs.find((job) => job.id === now.id)) ?? null);
			setState((now) => (now === "reading" ? "ready" : now));
		}).catch(() => { if (open) setState((now) => (now === "reading" ? "ready" : now)); });
		read();
		window.addEventListener(ROOMS_CHANGED_EVENT, read);
		return () => { open = false; window.removeEventListener(ROOMS_CHANGED_EVENT, read); };
	}, [key, replaced]);
	const card = useStaysAtTheEnd(key);
	const shown = useTaskWindow(roomId, roomName, made, zone ? { jobs: made ? [made] : [], timeZone: zone } : null);
	if (!start) return null;
	const when = newWhen(start.when), timing = timingOf(when);
	const rooms = theirs && !("problem" in offer) ? timingOf(newWhen(offer.when)) : null;
	const roomSaid = rooms && !("problem" in rooms) ? whenWords(rooms, true) : null;
	const wroteSaid = "problem" in timing ? null : whenWords(timing, true);
	const reminder = isReminder(start);
	// Its day and time are over: there is nothing to create, only another time to choose.
	const passed = when.repeat === "once" && Boolean(when.date && when.time) && "problem" in timing;
	// What the room wrote is read before Create, unless the name has every word of it.
	const saysItAll = reminder && remindsOf(start.prompt)?.toLowerCase() === taskName(start).toLowerCase();
	const create = async (as?: ReminderDraft) => {
		const at = as ? timingOf(as.when) : timing;
		if ("problem" in at) return setProblem(at.problem);
		setState("busy");
		setProblem(null);
		try {
			const answer = await createPersistentRoomSchedule(roomId, { name: start.name, prompt: start.prompt, ...(as && as.words.trim() !== reminderWords(start.prompt) ? saidAs(as.words) : {}), tellOnlyNew: start.tellOnlyNew, memoryOff: false, ...zoned(at), enabled: true }, offerCardId(step));
			setZone(answer.timeZone);
			setMade(answer.job ?? madeBy(answer.jobs, step, start, answer.timeZone) ?? null);
			setState("ready");
			window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
		} catch (error) {
			if ((error as { code?: unknown }).code === SCHEDULE_CREATED_THEN_GONE_CODE) return setState("gone");
			setState("ready");
			// Its fields stay open with what was changed, and say it themselves.
			if (as) throw error;
			// Pressed too late, the card says that itself, in place of its time.
			if (!("problem" in timingOf(when))) setProblem(problemOf(error));
		}
	};
	if (made && isReminder(made)) return <ReminderSet args={args} left={left} setAs={made.id} roomId={roomId} roomName={roomName} />;
	const onlyNew = `, ${t("only when there is something new")}`;
	// What is done, or can't be done any more, is one line.
	const over = replaced === "away" ? "Taken away" : replaced ? "Changed below" : state === "gone" ? "Created, and deleted since" : null;
	if (over && !made) return <TaskLine at={card} label={`${over}: ${taskName(start)}`} said={<>{over}: {named(taskName(start))}</>} />;
	if (made) {
		const said = named(made.name, `${whenWords(timingHere(made, zone), true)}${made.tellOnlyNew ? onlyNew : ""}`);
		return (
			<TaskLine at={card} label={`Scheduled task: ${start.name}`} made said={made.enabled ? <>Created: {said}</> : <>Switched off: <s>{said}</s></>} opens={shown.open}>
				<TaskNeeds prompt={made.prompt} roomId={roomId} roomName={roomName} />
				{shown.window}
			</TaskLine>
		);
	}
	// Whether it is made is not known yet, as when the app opens into this room: a card that is a line a moment later would move all above it.
	if (state === "reading") return <TaskLine at={card} label={taskName(start)} said={<>{reminder && "Reminder: "}{named(taskName(start), "problem" in timing ? "" : wroteSaid!)}</>} />;
	return (
		<section ref={card} className="task-offer" aria-label={reminder ? `Reminder: ${taskName(start)}` : `Scheduled task: ${start.name}`}>
			<header>
				<h3>{taskName(start)}</h3>
				<p>{!("problem" in timing) ? whenWords(timing) : when.repeat !== null ? timing.problem : reminder ? "Choose when it should come" : "Choose when it should run"}{start.tellOnlyNew && !("problem" in timing) ? onlyNew : ""}</p>
			</header>
			{!saysItAll && <p className="task-offer-words">{start.prompt}</p>}
			{theirs && roomSaid !== wroteSaid && <p className="task-offer-wrote" role="note">That is what you wrote.{roomSaid && <> The room had filled in {roomSaid}. {!readOnly && <LineAct onClick={() => setAsRoomSaid(true)}>Take that instead</LineAct>}</>}</p>}
			<TaskWaits prompt={start.prompt} />
			<TaskNeeds prompt={start.prompt} roomId={roomId} roomName={roomName} />
			{changing && reminder ? <ReminderForm start={{ words: reminderWords(start.prompt), when }} save="Create" onClose={() => setChanging(false)} onSave={(draft) => create(draft)} /> : <>
				<p className="task-offer-note">{readOnly ? "Not created yet." : reminder ? "Comes while your computer is awake and exxperts is open." : "Runs while your computer is awake and exxperts is open."}</p>
				{!readOnly && <footer>
					{!passed && <button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={state !== "ready"} onClick={() => ("problem" in timing ? setChanging(true) : void create())}>Create</button>}
					<button type="button" className="rs-btn rs-btn-sm" disabled={state !== "ready"} onClick={() => setChanging(true)}>Change</button>
				</footer>}
			</>}
			{problem && <p className="job-problem" role="alert">{problem}</p>}
			{changing && !reminder && createPortal(
				<TaskDialog inRoom start={start} offer={offerCardId(step)} rooms={[{ status: { id: roomId, displayName: roomName, lastUsedAt: null }, jobs: [], runs: [] }]} onClose={() => setChanging(false)}
					onChanged={(_room, answer) => { setZone(answer.timeZone); setMade((answer as { job?: PersistentRoomScheduleJob }).job ?? madeBy(answer.jobs, step, start, answer.timeZone) ?? null); window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT)); }} />, document.body)}
		</section>
	);
}

