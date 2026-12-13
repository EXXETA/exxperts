import { type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type Ref, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { fetchMemorySwitch } from "../persistent-room-management-api";
import { createPersistentRoomSchedule, deletePersistentRoomSchedule, fetchPersistentRoomSchedules, SCHEDULE_CREATED_THEN_GONE_CODE, updatePersistentRoomSchedule } from "../persistent-room-schedules-api";
import { useRemoteClientContext } from "../remote-client-context";
import type { PersistentAgentId, PersistentRoomScheduleCreateRequest, PersistentRoomScheduleJob, PersistentRoomScheduleManagementResponse, PersistentRoomSchedulesResponse, PersistentRoomScheduleUpdateRequest } from "../types";
import { containTab } from "./contain-tab";
import { CheckIcon, ChevronDownIcon, CloseIcon } from "./icons";
import { dateValue, nameOf, newWhen, nextDate, type Repeat, type RoomTasks, TASK_CHANGED_MEANWHILE_LINE, TASK_CREATED_THEN_GONE_LINE, TASK_IN_BOTH_ROOMS_LINE, TASK_IN_BOTH_ROOMS_ON_LINE, TASK_LEARNING_LABEL, TASK_LEARNING_ROOM_OFF_LABEL, TASK_MAYBE_NOT_SAVED_LINE, TASK_MOVED_MAYBE_OFF_LINE, TASK_STILL_HERE_COPY_GONE_LINE, TASK_TOO_LATE_TO_RETRY_LINE, type Task, type Timing, timingOf, type Unit, WEEK, type When, whenOf } from "./scheduled-tasks";
import { useNeededFields } from "./settings-dialog";
import { newRequestId } from "./room-memory-entries";
import { useEscapeKey } from "./use-escape-key";

/* ONE TASK, new or edited */

const UNSAVED_TASK_LINE = "Your changes aren't saved. Press Esc again to leave without saving.";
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
	if (now.type !== before.type || now.schedule !== before.schedule) Object.assign(patch, { type: now.type, schedule: now.schedule });
	return patch;
}

/** The server answered and refused, so the request made nothing. */
function refused(error: unknown): boolean {
	const status = (error as { status?: unknown }).status;
	return typeof status === "number" && status >= 400 && status < 500;
}

const REPEATS: readonly Choice<Repeat>[] = [
	{ value: "day", label: "Every day" },
	{ value: "weekday", label: "Every weekday" },
	{ value: "week", label: "Every week" },
	{ value: "hour", label: "Every hour" },
	{ value: "once", label: "Once" },
	{ value: "custom", label: "Custom", apart: true },
];
const UNITS: readonly Choice<Unit>[] = [{ value: "minutes", label: "minutes" }, { value: "hours", label: "hours" }, { value: "days", label: "days" }];

export type TaskStart = { name: string; prompt: string; when: Partial<When> };

/**
 * A room's own Learning as the task window knows it: "waiting" until the page or the read says, "unknown" where the
 * read failed and the page didn't say, or no room is chosen yet.
 */
type RoomLearning = "waiting" | "on" | "off" | "unknown";

export function TaskDialog({ task, start, rooms, inRoom, learningOf, onChanged, onClose }: {
	task?: Task;
	/** An example to start from. */
	start?: TaskStart;
	/** The rooms this person may give a task. */
	rooms: readonly RoomTasks[];
	/** Opened in a room's settings: the task is that room's, with nothing to choose. */
	inRoom?: boolean;
	/** A room's Learning as the page already holds it, so the switch's first frame is right; read again as the check. */
	learningOf?: (roomId: string) => boolean | undefined;
	onChanged: (roomId: string, answer: { jobs: PersistentRoomScheduleJob[]; timeZone: string }) => void;
	onClose: () => void;
}) {
	const { sharedServer } = useRemoteClientContext();
	const job = task?.job;
	const title = job ? "Edit scheduled task" : "New scheduled task";
	const [first] = useState(() => ({ name: job?.name ?? start?.name ?? "", prompt: job?.prompt ?? start?.prompt ?? "", roomId: task?.room.status.id ?? (rooms.length === 1 ? rooms[0].status.id : ""), when: job ? whenOf(job) : newWhen(start?.when), tellOnlyNew: job?.tellOnlyNew === true, memoryOff: job?.memoryOff === true }));
	const [name, setName] = useState(first.name);
	const [prompt, setPrompt] = useState(first.prompt);
	const [roomId, setRoomId] = useState<string>(first.roomId);
	const [when, setWhenNow] = useState(first.when);
	// Until the person chooses a day, Once is the next time the clock shows this.
	const [dated, setDated] = useState(first.when.repeat === "once");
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
	// A move that didn't end as asked: the task this window holds may be gone, so only closing is left, by keyboard too.
	const [unclear, setUnclear] = useState(false);
	// Sent with every Create from this window: the server makes one task for it, however often it is sent.
	const [requestId] = useState(newRequestId);
	// A Create from this window that got no answer, and what it sent: the task may now be in that room, so the window
	// keeps it, and every Create from here on goes there alone, whatever answers. A move goes no further than that.
	const [sent, setSent] = useState<{ roomId: PersistentAgentId; body: PersistentRoomScheduleCreateRequest; at: number } | null>(null);
	const [late, setLate] = useState(false);
	useEffect(() => {
		if (!sent) return;
		const timer = window.setTimeout(() => setLate(true), Math.max(0, sent.at + RETRY_FOR_MS - Date.now()));
		return () => window.clearTimeout(timer);
	}, [sent]);
	const form = useRef<HTMLFormElement>(null), nameRef = useRef<HTMLInputElement>(null), promptRef = useRef<HTMLTextAreaElement>(null), roomRef = useRef<HTMLButtonElement>(null);
	const needed = useNeededFields();
	const nameNeeded = needed.field("name", name), promptNeeded = needed.field("prompt", prompt), roomNeeded = needed.field("room", roomId);
	const setWhen = (next: Partial<When>) => { setWhenNow((now) => ({ ...now, ...next })); setProblem(null); };
	const sameWhen = JSON.stringify(when) === JSON.stringify(first.when);
	const words = JSON.stringify({ name, prompt, roomId, when, tellOnlyNew, memoryOff }), touched = words !== JSON.stringify(first);
	useEscapeKey(() => {
		if (busy) return;
		if (asking) setAsking(false);
		else if (touched && keptWords !== words) setKeptWords(words);
		else onClose();
	});
	// The focus starts in the dialog and goes back to what opened it.
	useEffect(() => {
		const from = document.activeElement as HTMLElement | null;
		(first.name ? promptRef.current : nameRef.current)?.focus();
		return () => from?.focus?.();
	}, []);

	// Not while a Create got no answer: its task may be in that room too, which this window can't delete.
	const mayDelete = !busy && !unclear && sent === null;
	const save = async () => {
		// While Delete is asked, Ctrl+Enter answers nothing: a move started under it would leave the Delete to the copy's fate.
		if (asking || busy || unclear || late || !needed.filled([[name, nameRef.current], [prompt, promptRef.current], [roomId, roomRef.current]])) return;
		const id = sent?.roomId ?? roomId as PersistentAgentId;
		const timing = timingOf(when);
		// A time left as it was stays as it is stored.
		const retimed = !job || task?.room.status.id !== id || !sameWhen;
		if (retimed && "problem" in timing) return setProblem(timing.problem);
		// A shared server has neither choice.
		const saved = { name: name.trim(), prompt: prompt.trim(), ...(sharedServer ? {} : { tellOnlyNew, memoryOff }) };
		// One-time and switched off only because its time went by while its room was archived: a new time switches it on.
		// A new time clears that mark on the server, which switches it on only if it still has it, so an Off made since stays.
		const missed = job !== undefined && job.type === "once" && !job.enabled && job.lastStatus === "missed" && retimed;
		setBusy(true);
		setProblem(null);
		const asked = { ...saved, ...(timing as Timing) };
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
				if (retimed) Object.assign(patch, timing);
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
	const newest = [...rooms].sort((a, b) => (b.status.lastUsedAt ?? "").localeCompare(a.status.lastUsedAt ?? "")).map(({ status }) => ({ value: status.id as string, label: nameOf(status) }));
	// Once a Create got no answer: beside the room it keeps, or above the buttons where no room shows.
	const keptLine = sent && !unclear ? <p className="sched-line is-bad" role="alert">{late ? TASK_TOO_LATE_TO_RETRY_LINE : TASK_MAYBE_NOT_SAVED_LINE}</p> : null;
	const timed = when.repeat !== null && when.repeat !== "hour" && when.repeat !== "custom";
	const zone = rooms.find((room) => room.timeZone)?.timeZone;
	const elsewhere = timed && when.repeat !== "once" && zone && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone ? zone : null;
	return (
		<div className="room-settings-overlay sched-overlay" onPointerDown={(event) => { if (event.target === event.currentTarget && !touched && !busy) onClose(); }}>
			<form ref={form} className="sched-dialog" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} noValidate onKeyDown={onKeyDown} onSubmit={(event: FormEvent) => { event.preventDefault(); void save(); }}>
				<header>
					<h2>{title}</h2>
					<button type="button" className="sched-close" aria-label="Close" disabled={busy} onClick={onClose}><CloseIcon size={16} /></button>
				</header>
				<div className="sched-fields">
					<label className="sched-field">
						<span>Name</span>
						<input ref={nameRef} className="sched-input" type="text" value={name} maxLength={160} placeholder="Morning news" autoComplete="off" onChange={(event) => setName(event.target.value)} {...nameNeeded.props} />
						{nameNeeded.line}
					</label>
					<label className="sched-field">
						<span>Instructions</span>
						<span className="composer sched-box"><span className="composer-box">
							<textarea ref={promptRef} rows={6} value={prompt} maxLength={20_000} placeholder="What should the room do? Write it as you would in a message." onChange={(event) => setPrompt(event.target.value)} {...promptNeeded.props} />
						</span></span>
						{promptNeeded.line}
					</label>
					{!inRoom && <div className="sched-field">
						<span>Room</span>
						<div className="sched-row"><Pick label="Room" value={roomId} choices={newest} empty="Choose a room" onPick={setRoomId} buttonRef={roomRef} disabled={busy || sent !== null} /></div>
						{roomNeeded.line && <span className="settings-needed-line">Choose a room.</span>}
						{keptLine}
					</div>}
					<div className="sched-field">
						<span>When</span>
						<div className="sched-row">
							<Pick label="How often" value={when.repeat} choices={REPEATS} empty="Choose" onPick={(repeat) => setWhen({ repeat, ...(dated ? {} : { date: nextDate(when.time) }) })} />
							{when.repeat === "week" && (
								<div className="sched-days" role="group" aria-label="Days">
									{WEEK.map(([day, full]) => (
										<button key={day} type="button" aria-pressed={when.days.includes(day)} aria-label={full} title={full} onClick={() => setWhen({ days: (when.days.includes(day) ? when.days.filter((one) => one !== day) : [...when.days, day]).sort((a, b) => a - b) })}>{full[0]}</button>
									))}
								</div>
							)}
							{when.repeat === "custom" && (
								<>
									<span className="sched-word">every</span>
									<input className="sched-chip sched-number" type="number" min="1" step="1" inputMode="numeric" aria-label="How many" value={when.every} onChange={(event) => setWhen({ every: event.target.value })} />
									<Pick label="Minutes, hours or days" value={when.unit} choices={UNITS} onPick={(unit) => setWhen({ unit })} />
								</>
							)}
							{when.repeat === "once" && <input className="sched-chip" type="date" aria-label="Day" min={dateValue(new Date())} value={when.date} onChange={(event) => { setDated(true); setWhen({ date: event.target.value }); }} />}
							{timed && <input className="sched-chip" type="time" aria-label="Time" value={when.time} onChange={(event) => setWhen({ time: event.target.value, ...(dated ? {} : { date: nextDate(event.target.value) }) })} />}
						</div>
						{elsewhere && <p className="sched-hint">{`Times are in ${elsewhere.replace(/_/g, " ")} time.`}</p>}
						{!sharedServer && <p className="sched-hint">Runs only while your computer is awake and exxperts is open.</p>}
					</div>
					{!sharedServer && <div className="sched-switches">
						<label><span>Only tell me when there's something new</span><input type="checkbox" role="switch" className="workspaces-tool-switch" checked={tellOnlyNew} onChange={() => setTellOnlyNew(!tellOnlyNew)} /></label>
						{/* The switch's name says what it does in every state; with the room's Learning off, the words beside it say why it is locked. */}
						<label>{roomLearning === "off" ? <span id={roomOffId}>{TASK_LEARNING_ROOM_OFF_LABEL}</span> : <span>{TASK_LEARNING_LABEL}</span>}{/* A new switch for each room and each state of its Learning: it takes that state as it is, with no slide. */}
							<input key={`${roomId}:${roomLearning}`} type="checkbox" role="switch" className="workspaces-tool-switch" aria-label={TASK_LEARNING_LABEL} checked={!memoryOff && !roomLocks} disabled={roomLocks} aria-describedby={roomLearning === "off" ? roomOffId : undefined} onChange={() => setMemoryOff(!memoryOff)} /></label>
					</div>}
					{inRoom && keptLine}
					{problem && <p className="sched-line is-bad" role="alert">{problem}</p>}
					{keptWords === words && <p className="sched-line" role="status">{UNSAVED_TASK_LINE}</p>}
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
							<button type="submit" className="rs-btn rs-btn-primary" disabled={busy || unclear || late}>{job ? "Save" : "Create"}</button>
						</>
					)}
				</footer>
			</form>
		</div>
	);
}

export type Choice<Value extends string> = { value: Value; label: string; /** Stands under a line, apart from the others. */ apart?: boolean };

/** A small control that opens a menu: arrows move, letters jump to a name, Escape closes it. */
export function Pick<Value extends string>({ label, value, choices, empty, onPick, buttonRef, disabled }: { label: string; value: Value | null; choices: readonly Choice<Value>[]; /** Shown while nothing is chosen. */ empty?: string; onPick: (value: Value) => void; buttonRef?: Ref<HTMLButtonElement>; /** Shown, but can't be changed. */ disabled?: boolean }) {
	const root = useRef<HTMLDivElement>(null), menu = useRef<HTMLDivElement>(null);
	const [place, setPlace] = useState<CSSProperties | null>(null);
	const typed = useRef({ text: "", at: 0 });
	const open = place !== null;
	const button = () => root.current?.querySelector<HTMLButtonElement>(".sched-pick");
	// An open menu closes once its choice can't be changed, as while what it chose is being saved.
	useEffect(() => { if (disabled) setPlace(null); }, [disabled]);
	const close = (back: boolean) => { setPlace(null); if (back) button()?.focus(); };
	useEscapeKey(() => close(true), open);
	const toggle = () => {
		if (open) return close(false);
		const box = button()!.getBoundingClientRect(), below = window.innerHeight - box.bottom - 18, above = box.top - 18, up = below < 220 && above > below;
		setPlace({ left: Math.min(box.left, window.innerWidth - 252), right: "auto", minWidth: Math.max(box.width, 180), maxHeight: Math.min(320, up ? above : below), ...(up ? { top: "auto", bottom: window.innerHeight - box.top + 6 } : { top: box.bottom + 6, bottom: "auto" }) });
	};
	useLayoutEffect(() => {
		if (!open) return;
		const chosen = menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menu.current?.querySelector("button");
		chosen?.focus({ preventScroll: true });
		chosen?.scrollIntoView({ block: "nearest" });
		const away = (event: Event) => { if (!root.current?.contains(event.target as Node)) setPlace(null); };
		const gone = () => setPlace(null);
		document.addEventListener("pointerdown", away);
		document.addEventListener("scroll", away, true);
		window.addEventListener("resize", gone);
		return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("scroll", away, true); window.removeEventListener("resize", gone); };
	}, [open]);
	const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		const all = [...(menu.current?.querySelectorAll("button") ?? [])], at = all.indexOf(document.activeElement as HTMLButtonElement);
		const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[event.key];
		if (to !== undefined) { event.preventDefault(); all[to]?.focus(); return; }
		if (event.key === "Tab") { event.preventDefault(); event.stopPropagation(); close(true); return; }
		if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) return;
		const now = Date.now(), so = now - typed.current.at < 800 ? typed.current.text : "";
		// A space inside a name is part of it; alone, it chooses, as Enter does.
		if (event.key === " " && !so) return;
		event.preventDefault();
		typed.current = { text: so + event.key.toLowerCase(), at: now };
		all.find((one) => one.textContent?.toLowerCase().startsWith(typed.current.text))?.focus();
	};
	const chosen = choices.find((one) => one.value === value);
	return (
		<div className="sched-pick-root" ref={root}>
			<button type="button" ref={buttonRef} className={`sched-chip sched-pick${chosen ? "" : " is-empty"}`} aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${chosen?.label ?? "not chosen"}`} disabled={disabled} onClick={toggle} onKeyDown={(event) => { if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) { event.preventDefault(); toggle(); } }}>
				<span>{chosen?.label ?? empty}</span><ChevronDownIcon size={12} />
			</button>
			{open && (
				<div className="room-menu sched-menu" role="menu" aria-label={label} ref={menu} style={place} onKeyDown={onKeyDown}>
					{choices.map((one) => (
						<button key={one.value} type="button" role="menuitemradio" aria-checked={one.value === value} className={one.apart ? "room-menu-apart" : undefined} tabIndex={-1} onClick={() => { if (!disabled) onPick(one.value); close(true); }}>
							<span>{one.label}</span>{one.value === value && <CheckIcon size={14} />}
						</button>
					))}
				</div>
			)}
		</div>
	);
}
