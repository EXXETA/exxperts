// Bringing in what another assistant knows about the person: the row under a room's notes and the one in Settings, and its window. Three steps:
// where it comes from, the review note by note, and what was saved, with Undo. The page reads the text or the export
// itself (memory-import-read.ts); a room only ever gets the notes that were ticked, and its server checks each again.

import { type Dispatch, type ReactNode, type SetStateAction, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { importedNoteFrom, type ImportSource } from "../../../web-server/src/memory-import-check";
import { type ImportRead, readImport } from "../../../web-server/src/memory-import-read";
import { failedUnsaid } from "../api";
import { undoMemorySave } from "../memory-entries-api";
import { fetchLastImport, type LastImport, readExport, saveImportNotes } from "../memory-import-api";
import { ImportFileError } from "../memory-import-files";
import * as words from "../memory-import-words";
import { askUntilAnswered } from "../memory-save-answer";
import { fmtMemoryDay } from "../memory-surface-copy";
import { useRemoteClientContext } from "../remote-client-context";
import { appRouteHash } from "../app-route";
import { Choices } from "./choices";
import { containTab, focusIntoWindow } from "./contain-tab";
import { useCopiedFlag } from "./CopyButton";
import { CheckIcon, ChevronDownIcon, CloseIcon, DownloadIcon } from "./icons";
import { FIRST_ROOM, ReviewStep, type ReviewNote, type SaveBody, type SavedPart } from "./memory-import-review";
import { RoomDoor } from "./room-door";
import { newRequestId, useMemoryViewOnly } from "./room-memory-entries";
import { useEscapeKey } from "./use-escape-key";
import { isTouchScreen } from "../platform";
import { roomControls } from "../../../web-server/src/shared-room-label";
import type { PersistentAgentStatus } from "../types";
import { PageRow } from "./pane-header";

type Room = { id: string; name: string };

/** An import on its way: where it comes from, its text, and the review with every tick, change and room in it. */
interface Draft {
	/** The room it was begun in. */
	here: string;
	source: ImportSource;
	paste: string;
	read: ImportRead | null;
	/** The pasted text the review was read from; null for a file. */
	readFrom: string | null;
	/** The assistant picked when it was read. */
	pick: ImportSource;
	notes: ReviewNote[];
	room: Room | null;
	reviewing: boolean;
	/** What was saved of it already, room by room. */
	saved: SavedPart[];
}
const newDraft = (here: string): Draft => ({ here, source: "chatgpt", paste: "", read: null, readFrom: null, pick: "chatgpt", notes: [], room: null, reviewing: false, saved: [] });

// The draft outlives a closed window, not the page: a slip of the hand never costs the person a paste, nor the ticks
// they made in it.
let kept: Draft | null = null;

/** Whether memory can be brought in here. Not where the person may only look, and not on a shared server. */
export function useImportHere(): boolean {
	const viewOnly = useMemoryViewOnly();
	const { sharedServer } = useRemoteClientContext();
	return !viewOnly && !sharedServer;
}

/* WHERE THE WINDOW STANDS OPEN: one for the whole app, over any screen. The side panel is built anew as the page gets as
   narrow as a phone, and the row that opened it goes with it: the window stays, with what is typed in it. */
let importing: { here: Room; from: HTMLElement; /** Why it opened by itself. */ failed?: string } | null = null;
/** The notes that wait for the first room, as it will be sent them. */
let along: SaveBody | null = null;
const heard = new Set<() => void>();
function importInto(next: typeof importing): void {
	importing = next;
	for (const tell of heard) tell();
}
const listen = (tell: () => void) => { heard.add(tell); return () => { heard.delete(tell); }; };

export function MemoryImportHost() {
	const open = useSyncExternalStore(listen, () => importing);
	// Another screen under it, such as with the browser's Back, is another matter: it closes, as every window does.
	useEffect(() => {
		if (!open) return;
		// Its own room opening under it is none.
		const close = () => { if (!open.failed || location.hash !== appRouteHash({ screen: "room", agentId: open.here.id })) importInto(null); };
		window.addEventListener("hashchange", close);
		return () => window.removeEventListener("hashchange", close);
	}, [open]);
	return open && createPortal(<MemoryImportWindow here={open.here} failed={open.failed} onClose={() => { importInto(null); open.from.focus(); }} />, document.body);
}

/** The row in the menu over the room's notes. `onOpened`: the menu closes, and the keyboard comes back to the button that opened it. */
export function MemoryImportItem({ id, name, onOpened }: Room & { onOpened: () => void }) {
	const here = useImportHere();
	if (!here) return null;
	return <button type="button" role="menuitem" onClick={(event) => { importInto({ here: { id, name }, from: event.currentTarget.closest(".note-more")?.querySelector("button") ?? event.currentTarget }); onOpened(); }}><DownloadIcon size={16} /><span>{words.IMPORT_ENTRY}</span></button>;
}

/** The room an import begins at where none is open: the one used last, and before there is any the first one to come. Another is picked in the window. */
export function roomForImport(statuses: readonly PersistentAgentStatus[]): Room | null {
	if (statuses.length === 0) return FIRST_ROOM;
	const room = statuses.filter((status) => status.exists && (status.status === "ready" || status.status === "needs_absorb") && roomControls(status.sharing).changes).sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""))[0];
	return room ? { id: room.id, name: room.displayName ?? room.id } : null;
}

/** The row in Settings, Privacy and data: there for good, for whoever looks for it later. */
export const MemoryImportRow = ({ room }: { room: Room }) => <PageRow opens="memory-import" label={words.IMPORT_ROW} sub={words.IMPORT_ROW_SUB} onOpen={(from) => importInto({ here: room, from })} />;

/** Under the first job (first-run.tsx): what another assistant knows comes along into the room the job makes, so its first answer knows it too. */
export function MemoryAlong({ disabled }: { disabled: boolean }) {
	const here = useImportHere(), waiting = useSyncExternalStore(listen, () => along);
	if (!here) return null;
	const open = (from: HTMLElement) => importInto({ here: FIRST_ROOM, from });
	if (!waiting) return (
		<button type="button" className="first-run-way first-run-memory" disabled={disabled} onClick={(event) => open(event.currentTarget)}>
			<DownloadIcon size={20} />
			<span className="first-run-way-words"><b>{words.FIRST_ASKS}</b><small>{words.IMPORT_ROW_SUB}</small></span>
			<ChevronDownIcon size={16} />
		</button>
	);
	return (
		<div className="first-run-way first-run-memory">
			<CheckIcon size={20} />
			<span className="first-run-way-words" role="status"><b>{words.alongTitle(waiting.notes.length)}</b><small>{words.alongLine(waiting.source)}</small></span>
			<button type="button" className="rs-btn rs-btn-sm" disabled={disabled} onClick={(event) => open(event.currentTarget)}>{words.ALONG_CHANGE}</button>
			<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label={words.ALONG_DROP} title={words.ALONG_DROP} disabled={disabled} onClick={() => { leaveAlong(null); toFirstJob(); }}><CloseIcon /></button>
		</div>
	);
}
function leaveAlong(next: typeof along): void {
	along = next;
	importInto(null);
}
/** The button that was pressed goes with what it did: the keys move on to the first job. */
const toFirstJob = () => window.setTimeout(() => document.querySelector<HTMLElement>(".first-run-box textarea")?.focus());

/** The first room is made: what waits for it is saved before its first message goes out. Refused, the window opens over the room with every tick as it was. */
export async function saveAlong(room: Room): Promise<void> {
	const body = along;
	if (!body) return;
	try {
		await askUntilAnswered(() => saveImportNotes(room.id, body));
		kept = null;
		leaveAlong(null);
	} catch {
		along = null;
		importInto({ here: room, from: document.body, failed: words.ALONG_FAILED });
	}
}

/** `here`: the room it begins at; another can be picked in it. */
function MemoryImportWindow({ here, failed, onClose }: { here: Room; failed?: string; onClose: () => void }) {
	const [draft, setDraft] = useState<Draft>(() => (kept === null ? newDraft(here.id) : kept.here === here.id ? kept : { ...kept, here: here.id, room: null }));
	const [saving, setSaving] = useState(false);
	/** Every room has its notes, and the last screen says so. */
	const [done, setDone] = useState(false);
	/** It was all taken back, so the draft is still the person's to go on with. */
	const [undone, setUndone] = useState(false);
	const sheet = useRef<HTMLElement>(null);
	const { read, paste, source, notes } = draft;
	const change = (next: Partial<Draft>) => setDraft((now) => ({ ...now, ...next }));
	const setNotes: Dispatch<SetStateAction<ReviewNote[]>> = (next) => setDraft((now) => ({ ...now, notes: typeof next === "function" ? next(now.notes) : next }));
	const step = done ? "done" : read && draft.reviewing ? "review" : "bring";
	const startReview = (next: ImportRead, from: string | null) => change({ read: next, readFrom: from, notes: next.notes.map((note, id) => ({ ...note, id, was: note.text })), room: null, reviewing: true, saved: [] });
	const goOn = () => {
		if (read && (!paste.trim() || (draft.readFrom === paste && (source === read.source || source === draft.pick)))) { change({ reviewing: true }); return null; }
		change({ pick: source });
		return readImport([{ name: "pasted.txt", text: paste }], source);
	};
	useEffect(() => { kept = done && !undone ? null : draft; }, [draft, done, undone]);
	// Each step starts at its top, with the keyboard in it.
	useEffect(() => { focusIntoWindow(sheet.current); }, [step]);
	// Escape goes one step back, so a review never closes with one key.
	useEscapeKey(() => { if (saving) return; if (step === "review") change({ reviewing: false }); else onClose(); });
	const backToNotes = () => { change({ saved: [], notes: notes.map(({ saved: _, ...note }) => note), reviewing: true }); setDone(false); setUndone(false); };
	return (
		<div className="memory-import-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && step !== "review" && !paste.trim() && !(read && !done)) onClose(); }}>
			<section ref={sheet} className="memory-import" role="dialog" aria-modal="true" aria-labelledby="memory-import-title" data-step={step} tabIndex={-1} onKeyDown={(event) => containTab(event, sheet.current)}>
				{done
					? <DoneStep parts={draft.saved} here={here} source={read?.source ?? source} onUndone={() => setUndone(true)} onBack={backToNotes} onClose={onClose} />
					: read && step === "review"
						? <ReviewStep head={<Head title={words.REVIEW_TITLE} sub={words.reviewSub(notes.length)} onClose={saving ? undefined : onClose} />} read={read} onSource={(next) => setDraft((now) => ({ ...now, read: now.read && { ...now.read, source: next }, source: next, pick: next, notes: now.notes.map((note) => ({ ...note, text: importedNoteFrom(next, note.text), was: importedNoteFrom(next, note.was) })) }))} notes={notes} setNotes={setNotes} here={here} room={draft.room ?? here} onRoom={(room) => change({ room })} saving={saving} onSaving={setSaving} onBack={() => change({ reviewing: false })} onPart={(part) => setDraft((now) => ({ ...now, saved: [...now.saved, part] }))} onAllSaved={() => setDone(true)} onAlong={(body) => { leaveAlong(body); toFirstJob(); }} failed={failed} />
						: <BringStep here={here} source={source} onSource={(next) => change({ source: next })} paste={paste} onPaste={(text) => change({ paste: text })} kept={read !== null} goOn={goOn} onRead={startReview} onClose={onClose} />}
			</section>
		</div>
	);
}

function Head({ title, sub, onClose }: { title: string; sub?: ReactNode; onClose?: () => void }) {
	return (
		<header className="memory-import-head">
			<div>
				<h2 id="memory-import-title">{title}</h2>
				{sub && <p>{sub}</p>}
			</div>
			{onClose && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label={words.CLOSE} title={words.CLOSE} onClick={onClose}><CloseIcon /></button>}
		</header>
	);
}

// --- Where it comes from ---------------------------------------------------------

function BringStep({ here, source, onSource, paste, onPaste, kept, goOn, onRead, onClose }: { here: Room; source: ImportSource; onSource: (source: ImportSource) => void; paste: string; onPaste: (text: string) => void; /** A review waits one step on. */ kept: boolean; /** Goes back to that review, or reads the paste. */ goOn: () => ImportRead | null; onRead: (read: ImportRead, from: string | null) => void; onClose: () => void }) {
	const [question, setQuestion] = useState(false);
	const [copied, markCopied] = useCopiedFlag();
	const [reading, setReading] = useState(false);
	const [seconds, setSeconds] = useState(0);
	useEffect(() => {
		if (!reading) return;
		setSeconds(0);
		const clock = window.setInterval(() => setSeconds((now) => now + 1), 1_000);
		return () => window.clearInterval(clock);
	}, [reading]);
	const [over, setOver] = useState(false);
	const [problem, setProblem] = useState<{ at: "paste" | "file"; text: string } | null>(null);
	const picker = useRef<HTMLInputElement>(null);
	const stop = useRef<(() => void) | null>(null);
	useEffect(() => () => stop.current?.(), []);

	const show = (read: ImportRead, at: "paste" | "file") => {
		if (read.notes.length + read.leftOut.filter((each) => each.why !== "talk").length === 0) setProblem({ at, text: words.nothingFound(source, at === "file") });
		else onRead(read, at === "paste" ? paste : null);
	};
	async function readFiles(files: File[]) {
		if (files.length === 0 || reading) return;
		setProblem(null);
		setReading(true);
		const going = readExport(files, source);
		let stopped = false;
		stop.current = () => { stopped = true; going.stop(); setReading(false); };
		try {
			const read = await going.read;
			if (!stopped) show(read, "file");
		} catch (error) {
			if (!stopped) setProblem({ at: "file", text: words.FILE_PROBLEMS[error instanceof ImportFileError ? error.problem : "damaged"] });
		} finally {
			if (!stopped) setReading(false);
			stop.current = null;
		}
	}
	async function copyQuestion() {
		try {
			await navigator.clipboard.writeText(words.IMPORT_QUESTION);
			markCopied();
		} catch {
			// No clipboard here (a page without a secure address): the question is shown, to be copied by hand.
			setQuestion(true);
		}
	}
	const said = (at: "paste" | "file") => problem?.at === at && <p className="memory-import-problem" role="alert">{problem.text}</p>;
	return (
		<>
			<Head title={words.IMPORT_TITLE} sub={words.IMPORT_SUB} onClose={onClose} />
			<div className="memory-import-body">
				<Choices className="memory-import-from" role="group" aria-label={words.IMPORT_FROM}>
					{words.IMPORT_PICKS.map((pick) => <button key={pick.source} type="button" aria-pressed={source === pick.source} onClick={() => { onSource(pick.source); setProblem(null); }}>{pick.label}</button>)}
				</Choices>
				<h3>{words.askHeading(source)}</h3>
				<ol className="memory-import-steps">
					<li>
						<p>{words.copyStep(source)}</p>
						<div className="memory-import-copy">
							<button type="button" className="rs-btn rs-btn-sm" onClick={() => void copyQuestion()}>{copied ? <CheckIcon /> : null}<span aria-live="polite">{copied ? words.QUESTION_COPIED : words.COPY_QUESTION}</span></button>
							<button type="button" className="rs-text-btn" aria-expanded={question} onClick={() => setQuestion(!question)}>{question ? words.HIDE_QUESTION : words.SHOW_QUESTION}</button>
						</div>
						{question && <pre className="memory-import-question" tabIndex={0}>{words.IMPORT_QUESTION}</pre>}
					</li>
					<li>
						<p>{words.PASTE_STEP}</p>
						<textarea className="memory-import-paste" aria-label={words.PASTE_LABEL} placeholder={words.PASTE_LABEL} value={paste} spellCheck={false} onChange={(event) => { onPaste(event.target.value); if (problem?.at === "paste") setProblem(null); }} />
						{said("paste")}
					</li>
				</ol>
				<h3>{words.FILE_HEADING}</h3>
				<div
					className={`memory-import-drop${over ? " is-over" : ""}`}
					onDragOver={(event) => { if (!event.dataTransfer.types.includes("Files")) return; event.preventDefault(); event.stopPropagation(); setOver(true); }}
					onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
					onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setOver(false); void readFiles([...event.dataTransfer.files]); }}
				>
					{reading
						? <><span className="memory-import-reading" role="status">{words.READING_FILE}{seconds >= 5 ? ` ${seconds} s` : ""}</span><button type="button" className="rs-text-btn" onClick={() => stop.current?.()}>{words.STOP_READING}</button></>
						: <><button type="button" className="rs-btn rs-btn-sm" onClick={() => picker.current?.click()}>{words.CHOOSE_FILE}</button>{!isTouchScreen() && <span className="memory-import-or">{words.DROP_FILE}</span>}</>}
					<input ref={picker} type="file" hidden multiple accept=".zip,.json,.md,.markdown,.txt" onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ""; void readFiles(files); }} />
				</div>
				<p className="memory-import-hint">{words.FILE_HINTS[source]}</p>
				{said("file")}
				{here !== FIRST_ROOM && <LastTime room={here} />}
			</div>
			<footer className="memory-import-foot">
				<span className="memory-import-promise">{words.NOTHING_SAVED_YET}</span>
				<button type="button" className="rs-btn rs-btn-primary" disabled={(!paste.trim() && !kept) || reading} onClick={() => { const read = goOn(); if (read) show(read, "paste"); }}>{words.CONTINUE}</button>
			</footer>
		</>
	);
}

const messageOf = (error: unknown, otherwise: string) => (error instanceof Error && error.message && !failedUnsaid(error) ? error.message : otherwise);

/** Takes an import back, from each room it went to. A lost answer is asked again with the same id, so it is never taken back twice. */
function useImportUndo(saves: ReadonlyArray<{ room: Room; saveId: string }>) {
	const [state, setState] = useState<"there" | "undoing" | { left: number }>("there");
	const [problem, setProblem] = useState<string | null>(null);
	/** The rooms it is taken back from already, with how many notes stayed: a second press asks only the others. */
	const back = useRef(new Map<string, { requestId: string; left?: number }>());
	const undo = async () => {
		if (saves.length === 0 || state !== "there") return;
		setState("undoing");
		setProblem(null);
		try {
			for (const { room, saveId } of saves) {
				const one = back.current.get(saveId) ?? { requestId: newRequestId() };
				back.current.set(saveId, one);
				if (one.left === undefined) one.left = (await askUntilAnswered(() => undoMemorySave(room.id, saveId, { requestId: one.requestId }))).left.length;
			}
			setState({ left: [...back.current.values()].reduce((sum, one) => sum + (one.left ?? 0), 0) });
		} catch (error) {
			setState("there");
			setProblem(messageOf(error, "It can't be taken back right now. Try again."));
		}
	};
	return { state, problem, undo };
}

/** The room's newest import, so Undo is still there when the window that saved it is long closed. */
function LastTime({ room }: { room: Room }) {
	const [last, setLast] = useState<LastImport | null>(null);
	useEffect(() => {
		let live = true;
		void fetchLastImport(room.id).then((found) => { if (live) setLast(found); }).catch(() => {});
		return () => { live = false; };
	}, [room.id]);
	return last && !last.undone ? <LastTimeLine room={room} last={last} /> : null;
}
function LastTimeLine({ room, last }: { room: Room; last: LastImport }) {
	const { state, problem, undo } = useImportUndo([{ room, saveId: last.saveId }]);
	return (
		<div className="memory-import-last">
			<span role="status">{typeof state === "object" ? (state.left ? words.undoneSub(room.name, state.left) : words.LAST_UNDONE) : words.lastLine(last.count, last.source, fmtMemoryDay(Date.parse(last.at)))}</span>
			{typeof state !== "object" && <button type="button" className="rs-text-btn" disabled={state === "undoing"} onClick={() => void undo()}>{state === "undoing" ? words.UNDOING : words.UNDO}</button>}
			{problem && <p className="memory-import-problem" role="alert">{problem}</p>}
		</div>
	);
}

// --- Saved -------------------------------------------------------------------------

function DoneStep({ parts, here, source, onUndone, onBack, onClose }: { parts: readonly SavedPart[]; here: Room; source: ImportSource; onUndone: () => void; /** Back to the notes, once they are taken back. */ onBack: () => void; onClose: () => void }) {
	const sum = (of: (answer: SavedPart["answer"]) => number) => parts.reduce((all, part) => all + of(part.answer), 0);
	const [saved, already, refused, replaced] = [sum((answer) => answer.saved), sum((answer) => answer.here), sum((answer) => answer.refused), sum((answer) => answer.replaced)];
	const { state, problem, undo } = useImportUndo(parts.flatMap(({ room, answer }) => (answer.saveId ? [{ room, saveId: answer.saveId }] : [])));
	const undone = typeof state === "object" ? state : null;
	useEffect(() => { if (undone) onUndone(); }, [undone !== null]);
	const [first] = parts;
	/** Each room once: one that took notes in two saves is still one. */
	const rooms = [...parts.reduce((map, { room, answer }) => map.set(room.id, { room, count: (map.get(room.id)?.count ?? 0) + answer.saved }), new Map<string, { room: Room; count: number }>()).values()];
	const where = rooms.length === 1 && first ? first.room.name : words.inRooms(rooms.length);
	const elsewhere = parts.some(({ room }) => room.id !== here.id);
	return (
		<div className="memory-import-done" role="status">
			{first && <span className="memory-import-door" aria-hidden="true"><RoomDoor id={first.room.id} name={first.room.name} size={64} />{!undone && saved > 0 && <i><CheckIcon size={14} /></i>}</span>}
			<h2 id="memory-import-title">{undone ? words.UNDONE_TITLE : words.savedTitle(saved, where, refused)}</h2>
			{undone ? <p>{words.undoneSub(where, undone.left)}</p> : saved + refused > 0 && <p>{words.savedSub(saved, source, already, refused, replaced)}</p>}
			{!undone && elsewhere && (
				<ul className="memory-import-rooms">
					{rooms.map(({ room, count }) => <li key={room.id}><RoomDoor id={room.id} name={room.name} size={22} /><span>{room.name}</span><small>{words.countNotes(count)}</small>{room.id !== here.id && <a className="rs-text-btn" href={appRouteHash({ screen: "room", agentId: room.id })} onClick={onClose}>{words.OPEN_ROOM}</a>}</li>)}
				</ul>
			)}
			{problem && <p className="memory-import-problem" role="alert">{problem}</p>}
			<div className="memory-import-done-acts">
				{undone
					? <button type="button" className="rs-btn" onClick={onBack}>{words.BACK_TO_NOTES}</button>
					: parts.some(({ answer }) => answer.saveId) && <button type="button" className="rs-btn" disabled={state === "undoing"} onClick={() => void undo()}>{state === "undoing" ? words.UNDOING : words.UNDO}</button>}
				<button type="button" className="rs-btn rs-btn-primary" onClick={onClose}>{words.DONE}</button>
			</div>
		</div>
	);
}
