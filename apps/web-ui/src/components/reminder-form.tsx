import { type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";
import { nameOfWork, reminderSaying, reminderWords, remindsOf } from "../../../web-server/src/room-jobs/reminder-words";
import { deletePersistentRoomSchedule, updatePersistentRoomSchedule } from "../persistent-room-schedules-api";
import type { PersistentRoomScheduleJob, PersistentRoomSchedulesResponse } from "../types";
import { containTab } from "./contain-tab";
import { CloseIcon } from "./icons";
import { myZone, type Task, type Timing, timingHere, timingOf, type When, whenOf } from "./scheduled-tasks";
import { useEscapeKey } from "./use-escape-key";
import { TimeElsewhere, WhenFields } from "./when-fields";

/* CHANGING A REMINDER: what it says and when it comes, wherever it is changed. Instructions, websites and Learning are a
   task's; a reminder has them too, one press away in Scheduled. */

export interface ReminderDraft { words: string; when: When; /** The zone its time is said in, where this person's own has no such day (timingHere). */ timeZone?: string }

export const draftOf = (job: PersistentRoomScheduleJob, timeZone: string | undefined): ReminderDraft => {
	const here = timingHere(job, timeZone);
	return { words: reminderWords(job.prompt), when: whenOf(here), ...(here.timeZone ? { timeZone: here.timeZone } : {}) };
};

/** A reminder's name and instructions from the words in its field. */
export function saidAs(words: string): { name: string; prompt: string } {
	const prompt = reminderSaying(words);
	return { name: nameOfWork(remindsOf(prompt) ?? words), prompt };
}

/** Its time as the server takes it: in the zone it was shown in, which is this person's unless another is named. */
export const zoned = (timing: Timing, timeZone = myZone()): Timing & { timeZone?: string } => (timing.type === "cron" ? { ...timing, timeZone } : timing);

/** What is missing in it, in a sentence; null when it can be saved. */
export function missingIn({ words, when }: ReminderDraft): string | null {
	const timing = timingOf(when);
	return !words.trim() ? "Say what it should remind you of." : "problem" in timing ? timing.problem : null;
}

/** Saves only what is different, so a change made elsewhere meanwhile stays, and refuses one to a reminder that was changed since. */
export async function saveReminder(roomId: string, job: PersistentRoomScheduleJob, was: ReminderDraft, now: ReminderDraft): Promise<PersistentRoomSchedulesResponse | null> {
	const said = now.words.trim() === was.words ? {} : saidAs(now.words), retimed = JSON.stringify(now.when) !== JSON.stringify(was.when);
	if (!retimed && !("prompt" in said)) return null;
	return updatePersistentRoomSchedule(roomId, job.id, { ...said, ...(retimed ? { ...zoned(timingOf(now.when) as Timing, was.timeZone), switchOnIfMissed: true } : {}) }, job.updatedAt);
}

/** What went wrong, as the server says it, or that nothing came back. */
export const problemOf = (error: unknown): string => (typeof (error as { status?: unknown }).status === "number" ? (error as Error).message : "That didn't go through. Try again.");

function ReminderFields({ draft, onChange, wordsRef }: { draft: ReminderDraft; onChange: (next: ReminderDraft) => void; wordsRef?: RefObject<HTMLInputElement> }) {
	const [first] = useState(draft);
	return (
		<>
			<input ref={wordsRef} className="sched-input" type="text" aria-label="What to remind you of" autoComplete="off" maxLength={280} value={draft.words} onChange={(event) => onChange({ ...draft, words: event.target.value })} />
			<WhenFields when={draft.when} onChange={(next) => onChange({ ...draft, when: { ...draft.when, ...next } })} may="remind" chosen={{ date: first.when.repeat === "once", days: first.when.repeat === "week" }} />
			<TimeElsewhere when={draft.when} timeZone={draft.timeZone} />
		</>
	);
}

/** The fields inside a card or a row, in place of its buttons. */
export function ReminderForm({ start, save, onSave, onClose }: { start: ReminderDraft; /** What its button says. */ save: string; /** Rejects with what went wrong. */ onSave: (draft: ReminderDraft) => Promise<unknown>; onClose: () => void }) {
	const [draft, setDraft] = useState(start);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const words = useRef<HTMLInputElement>(null);
	useEffect(() => { words.current?.focus(); }, []);
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (busy) return;
		const missing = missingIn(draft);
		if (missing) return setProblem(missing);
		setBusy(true);
		setProblem(null);
		try {
			await onSave(draft);
			onClose();
		} catch (error) {
			setProblem(problemOf(error));
			setBusy(false);
		}
	};
	return (
		<form className="reminder-form" noValidate onSubmit={(event) => void submit(event)} onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); onClose(); } }}>
			<ReminderFields draft={draft} wordsRef={words} onChange={(next) => { setDraft(next); setProblem(null); }} />
			<div className="reminder-form-end">
				<button type="submit" className="rs-btn rs-btn-sm rs-btn-primary" disabled={busy}>{save}</button>
				<button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={onClose}>Cancel</button>
			</div>
			{problem && <p className="job-problem" role="alert">{problem}</p>}
		</form>
	);
}

/** A person counts on a reminder: it comes late rather than never. */
export const REMINDER_LATE_LINE = "If your computer sleeps then, or exxperts is closed, it comes as soon as both are back.";

/** The same fields as a window, for a reminder in a list of tasks or its line in the chat. */
export function ReminderDialog({ task, onChanged, onMore, onClose }: { task: Task; onChanged: (roomId: string, answer: PersistentRoomSchedulesResponse) => void; /** Everything a task has: its room, Learning and the rest. */ onMore: () => void; onClose: () => void }) {
	const { job, room } = task, roomId = room.status.id;
	const [start] = useState(() => draftOf(job, room.timeZone));
	const [draft, setDraft] = useState(start);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [asking, setAsking] = useState(false);
	const [warned, setWarned] = useState(false);
	const form = useRef<HTMLFormElement>(null), words = useRef<HTMLInputElement>(null);
	const touched = JSON.stringify(draft) !== JSON.stringify(start);
	useEffect(() => {
		const from = document.activeElement as HTMLElement | null;
		words.current?.focus();
		return () => from?.focus?.();
	}, []);
	useEscapeKey(() => {
		if (busy) return;
		if (asking) setAsking(false);
		else if (touched && !warned) setWarned(true);
		else onClose();
	});
	const doing = async (what: () => Promise<PersistentRoomSchedulesResponse | null>) => {
		setBusy(true);
		setProblem(null);
		try {
			const answer = await what();
			if (answer) onChanged(roomId, answer);
			onClose();
		} catch (error) {
			setProblem(problemOf(error));
			setAsking(false);
			setBusy(false);
		}
	};
	const save = () => {
		if (busy || asking) return;
		const missing = missingIn(draft);
		if (missing) setProblem(missing);
		else void doing(() => saveReminder(roomId, job, start, draft));
	};
	return (
		<div className="room-settings-overlay sched-overlay" onPointerDown={(event) => { if (event.target === event.currentTarget && !touched && !busy) onClose(); }}>
			<form ref={form} className="sched-dialog reminder-dialog" role="dialog" aria-modal="true" aria-label="Change reminder" tabIndex={-1} noValidate onSubmit={(event) => { event.preventDefault(); save(); }} onKeyDown={(event: ReactKeyboardEvent<HTMLFormElement>) => containTab(event, form.current)}>
				<header>
					<h2>Change reminder</h2>
					<button type="button" className="sched-close" aria-label="Close" disabled={busy} onClick={onClose}><CloseIcon size={16} /></button>
				</header>
				<div className="sched-fields reminder-form">
					<ReminderFields draft={draft} wordsRef={words} onChange={(next) => { setDraft(next); setProblem(null); setWarned(false); }} />
					<p className="sched-line">{REMINDER_LATE_LINE}</p>
					<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet reminder-more" disabled={busy || touched} title={touched ? "Save this first" : undefined} onClick={onMore}>Room and more choices</button>
					{problem && <p className="sched-line is-bad" role="alert">{problem}</p>}
					{warned && <p className="sched-line" role="status">Your changes aren't saved. {document.documentElement.classList.contains("phone-app") ? "Go back" : "Press Esc"} again to leave without saving.</p>}
				</div>
				<footer>
					{asking ? (
						<>
							<span className="sched-ask">Delete this reminder?</span>
							<button key="keep" type="button" className="rs-btn" disabled={busy} autoFocus onClick={() => setAsking(false)}>Keep</button>
							<button key="delete" type="button" className="rs-btn rs-btn-primary rs-btn-danger" disabled={busy} onClick={() => void doing(() => deletePersistentRoomSchedule(roomId, job.id))}>Delete</button>
						</>
					) : (
						<>
							<button type="button" className="sched-delete" disabled={busy} onClick={() => setAsking(true)}>Delete</button>
							<button type="button" className="rs-btn" disabled={busy} onClick={onClose}>Cancel</button>
							<button type="submit" className="rs-btn rs-btn-primary" disabled={busy}>Save</button>
						</>
					)}
				</footer>
			</form>
		</div>
	);
}
