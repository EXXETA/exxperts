import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { fetchMemorySwitch } from "../persistent-room-management-api";
import { createPersistentRoomSchedule, deletePersistentRoomSchedule, fetchPersistentRoomSchedules, SCHEDULE_CREATED_THEN_GONE_CODE, updatePersistentRoomSchedule } from "../persistent-room-schedules-api";
import { useRemoteClientContext } from "../remote-client-context";
import type { PersistentAgentId, PersistentRoomScheduleCreateRequest, PersistentRoomScheduleJob, PersistentRoomScheduleManagementResponse, PersistentRoomSchedulesResponse, PersistentRoomScheduleUpdateRequest, SiteName } from "../types";
import { TaskNeeds } from "../everyday-apps/task-needs";
import { containTab } from "./contain-tab";
import { ChevronDownIcon, CloseIcon } from "./icons";
import { Pick } from "./pick";
import { ReminderDialog } from "./reminder-form";
import { RoomDoor, useRoomAccent } from "./room-door";
import { isReminder, myZone, nameFromWords, nameOf, firstRunOf, momentWords, timingHere, newWhen, type RoomTasks, TASK_CHANGED_MEANWHILE_LINE, TASK_CREATED_THEN_GONE_LINE, TASK_IN_BOTH_ROOMS_LINE, TASK_IN_BOTH_ROOMS_ON_LINE, TASK_LEARNING_LABEL, TASK_LEARNING_ROOM_OFF_LABEL, TASK_MAYBE_NOT_SAVED_LINE, TASK_MOVED_MAYBE_OFF_LINE, TASK_STILL_HERE_COPY_GONE_LINE, TASK_TOO_LATE_TO_RETRY_LINE, type Task, type Timing, timingOf, type When, whenOf } from "./scheduled-tasks";
import { useNeededFields } from "./settings-dialog";
import { TaskSites } from "./task-sites";
import { TaskWaits } from "./task-waits";
import { TimeElsewhere, WhenFields } from "./when-fields";
import { startJob } from "../room-jobs";
import { readFolderWait } from "../../../web-server/src/folder-waits/folder-wait-offer";
import { askOf, FolderWaitFields, newFolderFields } from "../folder-waits/folder-wait-fields";
import { makeFolderWait, troubleOf } from "../folder-waits/folder-wait-store";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import { saidTask } from "../../../web-server/src/room-jobs/said-task";
import { newRequestId } from "./room-memory-entries";
import { useEscapeKey } from "./use-escape-key";
import { FieldMicrophone } from "./voice-field";

/* ONE TASK, new or edited */

export const unsavedTaskLine = () => document.documentElement.classList.contains("phone-app") ? "Your changes aren't saved. Go back again to leave without saving." : "Your changes aren't saved. Press Esc again to leave without saving.";
// Trying again is offered for a day after a Create that got no answer, well inside the 30 days the room keeps its
// record of each Create (pi-package/extensions/schedule-prompt/index.ts).
const RETRY_FOR_MS = 24 * 60 * 60 * 1000;

/**
 * Takes a moved task out of the room it left, only as it was copied: "changed" when it was changed since. A delete
 * that failed is checked against that room's list: "unknown" when the task is still there, since a delete that got no
 * answer may still land later, or when the list can't be read either, so nothing is deleted on a guess.
 */
async function takeOut(roomId: PersistentAgentId, job: PersistentRoomScheduleJob): Promise<PersistentRoomSchedulesResponse | "changed" | "unknown"> {
	const jobId = job.id;
	try {
		return await deletePersistentRoomSchedule(roomId, jobId, job.updatedAt);
	} catch (error) {
		if ((error as { status?: unknown }).status === 409) return "changed";
		try {
			const list = await fetchPersistentRoomSchedules(roomId);
			return list.jobs.some((one) => one.id === jobId) ? "unknown" : list;
		} catch {
			return "unknown";
		}
	}
}

/**
 * Switches a moved task's copy on, once the room it left surely has it no more, only as the move made it: a copy
 * switched or changed in its new room meanwhile keeps what was done there. An answer that never came, or that refusal,
 * is checked against the new room's list: "off" when the copy may be off there, so the person is told.
 */
async function switchOn(roomId: PersistentAgentId, copy: PersistentRoomScheduleJob): Promise<PersistentRoomSchedulesResponse | "off"> {
	const jobId = copy.id;
	try {
		return await updatePersistentRoomSchedule(roomId, jobId, { enabled: true }, copy.updatedAt);
	} catch {
		try {
			const list = await fetchPersistentRoomSchedules(roomId);
			return list.jobs.some((one) => one.id === jobId && one.enabled) ? list : "off";
		} catch {
			return "off";
		}
	}
}

/** What a Create asks beyond one sent before: only what differs, a time whole. */
function changedSince(before: PersistentRoomScheduleCreateRequest, now: PersistentRoomScheduleCreateRequest): PersistentRoomScheduleUpdateRequest {
	const patch: PersistentRoomScheduleUpdateRequest = {};
	if (now.name !== before.name) patch.name = now.name;
	if (now.prompt !== before.prompt) patch.prompt = now.prompt;
	if (now.tellOnlyNew !== before.tellOnlyNew) patch.tellOnlyNew = now.tellOnlyNew;
	if (now.memoryOff !== before.memoryOff) patch.memoryOff = now.memoryOff;
	if (now.type !== before.type || now.schedule !== before.schedule) Object.assign(patch, { type: now.type, schedule: now.schedule, timeZone: now.timeZone });
	if (now.openSites?.length) patch.openSites = now.openSites;
	return patch;
}

/** The server answered and refused, so the request made nothing. */
function refused(error: unknown): boolean {
	const status = (error as { status?: unknown }).status;
	return typeof status === "number" && status >= 400 && status < 500;
}

export type TaskStart = { name: string; prompt: string; when: Partial<When>; tellOnlyNew?: boolean };

/**
 * A room's own Learning as the task window knows it: "waiting" until the page or the read says, "unknown" where the
 * read failed and the page didn't say, or no room is chosen yet.
 */
type RoomLearning = "waiting" | "on" | "off" | "unknown";

interface TaskDialogProps {
	task?: Task;
	/** An example to start from. */
	start?: TaskStart;
	/** The card of a chat `start` comes from, as its own Create names it: the server then knows that an AI wrote the words. */
	offer?: string;
	/** The name of its Create, where the same task may be opened again after one: it then makes no second. */
	createdAs?: string;
	/** The rooms this person may give a task. */
	rooms: readonly RoomTasks[];
	/** Opened in a room's settings: the task is that room's, with nothing to choose. */
	inRoom?: boolean;
	/** A room's Learning as the page already holds it, so the switch's first frame is right; read again as the check. */
	learningOf?: (roomId: string) => boolean | undefined;
	onChanged: (roomId: string, answer: { jobs: PersistentRoomScheduleJob[]; timeZone: string }) => void;
	/** It started as a long job instead. */
	onStarted?: (roomId: string) => void;
	onClose: () => void;
}

/** A task's window. A reminder has a smaller one of its own, and this behind it. */
export function TaskDialog(props: TaskDialogProps) {
	const { task, onChanged, onClose } = props;
	const [whole, setWhole] = useState(false);
	const accent = useRoomAccent(props.inRoom ? props.rooms[0]?.status.id : null);
	const shown = task && isReminder(task.job) && !whole ? <ReminderDialog task={task} onChanged={onChanged} onMore={() => setWhole(true)} onClose={onClose} /> : <TaskWindow {...props} />;
	return accent ? <div className="in-room" style={accent}>{shown}</div> : shown;
}

function TaskWindow({ task, start, offer, createdAs, rooms, inRoom, learningOf, onChanged, onStarted, onClose }: TaskDialogProps) {
	const { sharedServer, remote } = useRemoteClientContext();
	const job = task?.job;
	// A new task may also start at once, as a long job beside the chat.
	const mayStartNow = !job && !sharedServer;
	// Which folder is watched is chosen at the computer it is on.
	const mayWaitForFile = mayStartNow && !remote;
	const [first] = useState(() => ({ name: job?.name ?? start?.name ?? "", prompt: job?.prompt ?? start?.prompt ?? "", roomId: task?.room.status.id ?? (rooms.length === 1 ? rooms[0].status.id : ""), when: job ? whenOf(timingHere(job, task?.room.timeZone)) : newWhen(start?.when), tellOnlyNew: job ? job.tellOnlyNew === true : start?.tellOnlyNew === true, memoryOff: job?.memoryOff === true }));
	/** The zone its time is said and stays in, where this person's own has no such day (timingHere). */
	const [zone] = useState(() => (job ? timingHere(job, task?.room.timeZone).timeZone : undefined));
	const [name, setName] = useState(first.name);
	const [prompt, setPrompt] = useState(first.prompt);
	const [roomId, setRoomId] = useState<string>(first.roomId);
	const [when, setWhenNow] = useState(first.when);
	const [folder, setFolder] = useState(() => newFolderFields());
	const [folderNeeded, setFolderNeeded] = useState(false);
	const forFile = when.repeat === "file", timed = !forFile && when.repeat !== "now";
	// Sites the room opened before that this task may open from now on.
	const [openSites, setOpenSites] = useState<SiteName[]>([]);
	const pickRoom = (next: string) => { setRoomId(next); setOpenSites([]); };
	const [tellOnlyNew, setTellOnlyNew] = useState(first.tellOnlyNew), [memoryOff, setMemoryOff] = useState(first.memoryOff);
	// The chosen room's own Learning: off there, no task's run is learned from, whatever the task's switch says, and the
	// row says so in place of its label. Until it is known, the switch shows off and locked beside its own label, so
	// nothing shows that could turn out wrong. Unknown, the task's switch shows as it is. The switches show on the
	// desktop only.
	const [roomRead, setRoomRead] = useState<{ roomId: string; on: boolean | null } | null>(null);
	useEffect(() => {
		if (sharedServer || !roomId) return;
		let live = true;
		fetchMemorySwitch(roomId).then((read) => { if (live) setRoomRead({ roomId, on: read.on }); }, () => { if (live) setRoomRead({ roomId, on: null }); });
		return () => { live = false; };
	}, [roomId, sharedServer]);
	const roomLearning = ((): RoomLearning => {
		if (!roomId) return "unknown";
		const on = roomRead?.roomId === roomId && roomRead.on !== null ? roomRead.on : learningOf?.(roomId);
		if (on !== undefined) return on ? "on" : "off";
		return roomRead?.roomId === roomId ? "unknown" : "waiting";
	})();
	const roomLocks = roomLearning === "off" || roomLearning === "waiting";
	const roomOffId = useId();
	// The words an Escape kept: more of them take its line away.
	const [keptWords, setKeptWords] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [asking, setAsking] = useState(false);
	const wasAsking = useRef(false);
	// Kept after all: the keys go back to the Delete that asked, which was away meanwhile.
	useLayoutEffect(() => {
		if (wasAsking.current && !asking) form.current?.querySelector<HTMLElement>(".sched-delete")?.focus();
		wasAsking.current = asking;
	}, [asking]);
	// A move that didn't end as asked: the task this window holds may be gone, so only closing is left, by keyboard too.
	const [unclear, setUnclear] = useState(false);
	// Sent with every Create from this window: the server makes one task for it, however often it is sent.
	const [requestId] = useState(() => offer ?? createdAs ?? newRequestId());
	// A Create from this window that got no answer, and what it sent: the task may now be in that room, so the window
	// keeps it, and every Create from here on goes there alone, whatever answers. A move goes no further than that.
	const [sent, setSent] = useState<{ roomId: PersistentAgentId; body: PersistentRoomScheduleCreateRequest; at: number } | null>(null);
	const [late, setLate] = useState(false);
	useEffect(() => {
		if (!sent) return;
		const timer = window.setTimeout(() => setLate(true), Math.max(0, sent.at + RETRY_FOR_MS - Date.now()));
		return () => window.clearTimeout(timer);
	}, [sent]);
	const form = useRef<HTMLFormElement>(null), promptRef = useRef<HTMLTextAreaElement>(null), roomRef = useRef<HTMLButtonElement>(null);
	const needed = useNeededFields();
	const promptNeeded = needed.field("prompt", prompt, undefined, "Say what the room should do."), roomNeeded = needed.field("room", roomId);
	// What most tasks never need is folded, but for one that was changed there.
	const [more, setMore] = useState(job !== undefined || start?.tellOnlyNew === true);
	/** Left empty, a task is named by its own first words. */
	const called = name.trim() || nameFromWords(prompt);
	const title = job ? "Edit task" : "New task";
	// Until the person touches When, a time in a new task's own words sets it, where they see it: "every weekday at 8, tell me what is open".
	const whenTouched = useRef(job !== undefined || start !== undefined);
	const setWhen = (next: Partial<When>) => { whenTouched.current = true; setWhenNow((now) => ({ ...now, ...next })); setProblem(null); };
	const write = (next: string) => {
		setPrompt(next);
		if (whenTouched.current) return;
		const said = saidTask(next)?.when;
		setWhenNow(said?.repeat && said.repeat !== "now" ? newWhen(said) : first.when);
	};
	const comes = !timed ? null : timingOf(when), firstRun = comes && !("problem" in comes) ? firstRunOf(comes, zone) : null;
	const sameWhen = JSON.stringify(when) === JSON.stringify(first.when);
	const words = JSON.stringify({ name, prompt, roomId, when, tellOnlyNew, memoryOff }), touched = words !== JSON.stringify(first) || openSites.length > 0 || (forFile && folder.folder !== "");
	useEscapeKey(() => {
		if (busy) return;
		if (asking) setAsking(false);
		else if (touched && keptWords !== words) setKeptWords(words);
		else onClose();
	});
	// The focus starts in the dialog and goes back to what opened it.
	useEffect(() => {
		const from = document.activeElement as HTMLElement | null;
		promptRef.current?.focus();
		return () => from?.focus?.();
	}, []);

	// Not while a Create got no answer: its task may be in that room too, which this window can't delete.
	const mayDelete = !busy && !unclear && sent === null;
	const jobAsked = useRef<{ words: string; id: string } | null>(null);
	const save = async () => {
		// While Delete is asked, Ctrl+Enter answers nothing: a move started under it would leave the Delete to the copy's fate.
		if (asking || busy || unclear || late || !needed.filled([[prompt, promptRef.current], [roomId, roomRef.current]])) return;
		const id = sent?.roomId ?? roomId as PersistentAgentId;
		if (when.repeat === "now") {
			setBusy(true);
			setProblem(null);
			try {
				// Pressed again after an answer that got lost, the same job is found and no second one made.
				const words = JSON.stringify([id, called, prompt.trim()]);
				if (jobAsked.current?.words !== words) jobAsked.current = { words, id: newRequestId() };
				await startJob(id, called, prompt.trim(), start === undefined, jobAsked.current.id);
				onStarted?.(id);
				onClose();
			} catch (error) {
				setProblem((error as Error).message);
				setBusy(false);
			}
			return;
		}
		if (forFile) {
			const ask = readFolderWait({ name: called, instructions: prompt, ...askOf(folder) });
			if (!folder.folder) return setFolderNeeded(true);
			if ("problem" in ask) return setProblem(ask.problem);
			setBusy(true);
			setProblem(null);
			try {
				await makeFolderWait(id, ask, folder.start, requestId);
				window.dispatchEvent(new Event(ROOMS_CHANGED_EVENT));
				onClose();
			} catch (error) {
				setProblem(troubleOf(error));
				setBusy(false);
			}
			return;
		}
		const timing = timingOf(when);
		// A time left as it was stays as it is stored, in another room too.
		const retimed = !job || task?.room.status.id !== id || !sameWhen;
		if (retimed && "problem" in timing) return setProblem(timing.problem);
		// A shared server has neither choice.
		const saved = { name: called, prompt: prompt.trim(), ...(sharedServer ? {} : { tellOnlyNew, memoryOff }) };
		// One-time and switched off only because its time went by while its room was archived: a new time switches it on.
		// A new time clears that mark on the server, which switches it on only if it still has it, so an Off made since stays.
		const missed = job !== undefined && job.type === "once" && !job.enabled && job.lastStatus === "missed" && retimed;
		setBusy(true);
		setProblem(null);
		const stored = job?.type === "cron" && sameWhen ? { type: job.type, schedule: job.schedule, timeZone: job.timeZone ?? task?.room.timeZone } : null;
		const zoned = stored ?? ("type" in timing && timing.type === "cron" ? { ...timing, timeZone: zone ?? myZone() } : timing as Timing);
		const sites = openSites.length > 0 ? { openSites } : {};
		const asked = { ...saved, ...zoned, ...sites };
		let trying = null as typeof sent;
		// In the room a Create without an answer went to, that same Create again, which gets the task it made back as it
		// is now, then only what she changed since: a change saved to it elsewhere meanwhile stays.
		const createOnce = async (roomId: PersistentAgentId, body: PersistentRoomScheduleCreateRequest) => {
			if (sent?.roomId !== roomId) {
				trying = { roomId, body, at: Date.now() };
				return createPersistentRoomSchedule(roomId, body, requestId);
			}
			trying = sent;
			const made = await createPersistentRoomSchedule(roomId, sent.body, requestId);
			const patch = changedSince(sent.body, body);
			return made.job && Object.keys(patch).length ? updatePersistentRoomSchedule(roomId, made.job.id, patch) : made;
		};
		const from = task?.room.status.id, was = job;
		try {
			if (!was || !from) onChanged(id, await createOnce(id, { ...asked, enabled: true }));
			else if (from === id) {
				// Only what she changed is sent, so a change made elsewhere meanwhile stays.
				const stored = { name: was.name, prompt: was.prompt, tellOnlyNew: was.tellOnlyNew === true, memoryOff: was.memoryOff === true };
				const patch = Object.fromEntries(Object.entries(saved).filter(([key, value]) => stored[key as keyof typeof stored] !== value)) as PersistentRoomScheduleUpdateRequest;
				if (retimed) Object.assign(patch, zoned);
				Object.assign(patch, sites);
				if (missed) patch.switchOnIfMissed = true;
				if (Object.keys(patch).length) onChanged(id, await updatePersistentRoomSchedule(id, was.id, patch));
			} else {
				const stop = (line: string, done: boolean) => { setUnclear(done); setProblem(line); setBusy(false); };
				if (sent) {
					// The copy's Create got no answer: that same Create again makes sure the copy is there, and the move ends.
					// Whether the copy is still as that Create made it can't be told, so nothing is taken out or switched on.
					trying = sent;
					// Its copy was made, then moved or deleted elsewhere: nothing was taken out here, so the task is still here.
					const copy = await createPersistentRoomSchedule(id, sent.body, requestId).catch((error) => {
						if ((error as { code?: unknown }).code === SCHEDULE_CREATED_THEN_GONE_CODE) return null;
						throw error;
					});
					if (!copy) return stop(TASK_STILL_HERE_COPY_GONE_LINE, true);
					onChanged(id, copy);
					// The copy as it stands: switched on elsewhere, it is said so, and left so.
					return stop(copy.job?.enabled ? TASK_IN_BOTH_ROOMS_ON_LINE : TASK_IN_BOTH_ROOMS_LINE, true);
				}
				// Another room: made there first, so it is never lost, but switched off until it is surely gone here,
				// so a lost answer never leaves two that run.
				const made: PersistentRoomScheduleManagementResponse = await createOnce(id, { ...asked, enabled: false });
				onChanged(id, made);
				const left = await takeOut(from, was);
				if (typeof left !== "object") {
					// Changed in its first room since this window opened, so it stays there for sure: the copy goes again. Otherwise
					// both stay, the copy off, and she is told. The copy goes only as it was made: one changed meanwhile in its new
					// room stays, and both are said to be there. Either way what this window holds is old, so only closing is left.
					const undone = left === "changed" && made.job !== undefined && await deletePersistentRoomSchedule(id, made.job.id, made.job.updatedAt).then((answer) => { onChanged(id, answer); return true; }, () => false);
					return stop(undone ? TASK_CHANGED_MEANWHILE_LINE : TASK_IN_BOTH_ROOMS_LINE, true);
				}
				onChanged(from, left);
				if (was.enabled || missed) {
					const on = made.job === undefined ? "off" : await switchOn(id, made.job);
					if (on === "off") return stop(TASK_MOVED_MAYBE_OFF_LINE, true);
					onChanged(id, on);
				}
			}
			onClose();
		} catch (error) {
			// Its task was made, then moved or deleted elsewhere: nothing more is made, and only closing is left.
			if ((error as { code?: unknown }).code === SCHEDULE_CREATED_THEN_GONE_CODE) {
				setUnclear(true);
				setProblem(TASK_CREATED_THEN_GONE_LINE);
				setBusy(false);
				return;
			}
			// A Create refused before any went unanswered made nothing; after one, a refusal settles nothing.
			const lost = trying && !refused(error) ? trying : null;
			if (lost) setSent((before) => before ?? lost);
			// Once a Create got no answer, its own line says so.
			setProblem(sent ?? lost ? null : TASK_MAYBE_NOT_SAVED_LINE);
			setBusy(false);
		}
	};
	const remove = async () => {
		if (!task || !mayDelete) return;
		setBusy(true);
		try {
			onChanged(task.room.status.id, await deletePersistentRoomSchedule(task.room.status.id, task.job.id));
			onClose();
		} catch {
			setProblem("This task couldn't be deleted. Try again.");
			setAsking(false);
			setBusy(false);
		}
	};
	const onKeyDown = (event: ReactKeyboardEvent<HTMLFormElement>) => {
		if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); return; }
		containTab(event, form.current);
	};
	const newest = [...rooms].sort((a, b) => (b.status.lastUsedAt ?? "").localeCompare(a.status.lastUsedAt ?? "")).map(({ status }) => ({ value: status.id as string, label: nameOf(status), mark: <RoomDoor id={status.id} name={nameOf(status)} size={22} /> }));
	// Once a Create got no answer: beside the room it keeps, or above the buttons where no room shows.
	const keptLine = sent && !unclear ? <p className="sched-line is-bad" role="alert">{late ? TASK_TOO_LATE_TO_RETRY_LINE : TASK_MAYBE_NOT_SAVED_LINE}</p> : null;
	return (
		<div className="room-settings-overlay sched-overlay" onPointerDown={(event) => { if (event.target === event.currentTarget && !touched && !busy) onClose(); }}>
			<form ref={form} className="sched-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} noValidate onKeyDown={onKeyDown} onSubmit={(event: FormEvent) => { event.preventDefault(); void save(); }}>
				<header>
					<h2>{title}</h2>
					<button type="button" className="sched-close" aria-label="Close" disabled={busy} onClick={onClose}><CloseIcon size={16} /></button>
				</header>
				<div className="sched-fields">
					<label className="sched-field">
						<span className="composer sched-box"><span className="composer-box">
							<textarea ref={promptRef} rows={5} aria-label="Instructions" value={prompt} maxLength={20_000} placeholder="What should the room do?" onChange={(event) => write(event.target.value)} {...promptNeeded.props} />
						</span></span>
						{promptNeeded.line}
					</label>
					<FieldMicrophone of={promptRef} />
					{!sharedServer && timed && inRoom && <TaskSites roomId={roomId} prompt={prompt} chosen={openSites} onChange={setOpenSites} />}
					{!inRoom && <div className="sched-field is-line">
						<span>Room</span>
						<div>
							<div className="sched-row"><Pick label="Room" value={roomId} choices={newest} empty="Choose a room" onPick={pickRoom} buttonRef={roomRef} disabled={busy || sent !== null} /></div>
							{roomNeeded.line && <span className="settings-needed-line">Choose a room.</span>}
							{keptLine}
						</div>
					</div>}
					<div className="sched-field is-line">
						<span>When</span>
						<div>
							<WhenFields when={when} onChange={setWhen} may={mayStartNow ? "now" : undefined} file={mayWaitForFile} chosen={{ date: first.when.repeat === "once" || start?.when.date !== undefined, days: job !== undefined || start?.when.days !== undefined }} />
							<TimeElsewhere when={when} timeZone={zone} />
							{when.repeat === "now" ? <p className="sched-hint">It works beside the room's chat. You see each step there.</p> : !sharedServer && !forFile && <p className="sched-hint">{firstRun === null ? "Runs while your computer is awake and exxperts is open." : job && !job.enabled ? `Paused. Switched on, it next runs ${momentWords(firstRun, true)}.` : job ? `Next run: ${momentWords(firstRun, true)}. Your computer must be awake and exxperts open.` : `First run: ${momentWords(firstRun, true)}. Your computer must be awake and exxperts open.`}</p>}
						</div>
					</div>
					{forFile && <FolderWaitFields roomId={roomId} now={folder} onChange={(next) => { setFolder((now) => ({ ...now, ...next })); setProblem(null); }} made={false} needed={folderNeeded} />}
					{!sharedServer && when.repeat !== "now" && <TaskWaits prompt={prompt} />}
					<TaskNeeds prompt={prompt} roomId={roomId} roomName={newest.find((one) => one.value === roomId)?.label ?? "This room"} />
					{!sharedServer && timed && !inRoom && <TaskSites roomId={roomId} prompt={prompt} chosen={openSites} onChange={setOpenSites} />}
					<button type="button" className="sched-fold" aria-expanded={more} onClick={() => setMore(!more)}>More<ChevronDownIcon size={12} /></button>
					{more && <label className="sched-field is-line">
						<span>Name</span>
						<input className="sched-input" type="text" value={name} maxLength={160} placeholder={called || "Named from its instructions"} autoComplete="off" onChange={(event) => setName(event.target.value)} />
					</label>}
					{more && !sharedServer && timed && <div className="sched-switches">
						<label><span>Only tell me when there's something new</span><input type="checkbox" role="switch" className="workspaces-tool-switch" checked={tellOnlyNew} onChange={() => setTellOnlyNew(!tellOnlyNew)} /></label>
						{/* The switch's name says what it does in every state; with the room's Learning off, the words beside it say why it is locked. */}
						<label title="The room picks up facts and wishes from this task's answers">{roomLearning === "off" ? <span id={roomOffId}>{TASK_LEARNING_ROOM_OFF_LABEL}</span> : <span>{TASK_LEARNING_LABEL}</span>}{/* A new switch for each room and each state of its Learning: it takes that state as it is, with no slide. */}
							<input key={`${roomId}:${roomLearning}`} type="checkbox" role="switch" className="workspaces-tool-switch" aria-label={TASK_LEARNING_LABEL} checked={!memoryOff && !roomLocks} disabled={roomLocks} aria-describedby={roomLearning === "off" ? roomOffId : undefined} onChange={() => setMemoryOff(!memoryOff)} /></label>
					</div>}
					{inRoom && keptLine}
					{problem && <p className="sched-line is-bad" role="alert">{problem}</p>}
					{keptWords === words && <p className="sched-line" role="status">{unsavedTaskLine()}</p>}
				</div>
				<footer>
					{asking ? (
						<>
							{/* Buttons of their own, not Cancel and Save turned into these, so no colour fades from one into the other. */}
							<span className="sched-ask">Delete this task?</span>
							<button key="keep" type="button" className="rs-btn" disabled={busy} autoFocus onClick={() => setAsking(false)}>Keep</button>
							<button key="delete" type="button" className="rs-btn rs-btn-primary rs-btn-danger" disabled={!mayDelete} onClick={() => void remove()}>Delete</button>
						</>
					) : (
						<>
							{job && <button type="button" className="sched-delete" disabled={!mayDelete} onClick={() => setAsking(true)}>Delete</button>}
							<button type="button" className="rs-btn" disabled={busy} onClick={onClose}>Cancel</button>
							<button type="submit" className="rs-btn rs-btn-primary" disabled={busy || unclear || late}>{job ? "Save" : when.repeat === "now" ? "Start task" : "Create task"}</button>
						</>
					)}
				</footer>
			</form>
		</div>
	);
}
