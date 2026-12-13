// The Memory panel's notes, worked on where they stand: one line adds a note, a
// click on a note opens it for typing, and what it can do stands under it. A
// change is saved at once, also while the room answers; only a delete for good
// waits for the answer to end, and says so when pressed.

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { apiErrorCode } from "../api";
import { createMemoryEntry, deleteMemoryEntry, deleteNotesForGood, fetchMemoryArchive, fetchMemoryEntries, restoreMemoryEntry, updateMemoryEntry } from "../memory-entries-api";
import { holdRoomNotes, roomNotesTurn } from "../room-notes-now";
import { askUntilAnswered, noteLimitLine, sameNoteWords, saveAnswerLost } from "../memory-save-answer";
import { MEMORY_NOTE_MAX_CHARS } from "../../../web-server/src/memory-typed-text";
import { archivedNoteTitle, memoryTopicName, noteOriginTitle, noteIsHers, noteRowMetaParts, notesEmptySentence, notesNoMatchSentence, moveProgressSentence, SAVED_SUMMARIES_HEAD, summarySavedLine, ADD_NOTE_LINE_LABEL, ARCHIVED_NOTES_LABEL, BRING_BACK_LABEL, archiveDeleteCopy, archiveRowMeta, ARCHIVE_DELETE_WAITS_LINE, ARCHIVE_PRESS_FAILED_LINE, ARCHIVE_READ_FAILED_LINE, DISAGREES_WITH_PINNED } from "../memory-surface-copy";
import { archivedEntryRestorable, entryKindLabel } from "../memory-v2-copy";
import { addAnswered, addConfirmed, addRefused, addSent, type AddDraft, changeRefused, clearProblem, type DraftPlace, dropWords, keepWords, leaveAdd, memoryDrafts, type NoteDraft, noteSending, typeAdd, useMemoryDrafts, wordsConfirmed } from "../memory-drafts-store";
import type { ArchivedEntryCard, EntryCard, MemoryMoveProgress, PersistentAgentStatus } from "../types";
import { useRemoteClientContext } from "../remote-client-context";
import { showOpenedMenu } from "./attachments-panel";
import { CopiedNoteLine } from "./new-room-from-room";
import { ArchiveIcon, BringBackIcon, ChevronDownIcon, PinIcon, PlusIcon, TrashIcon } from "./icons";
import { groupByTopic, matchesQuery, memoryEditingBlocked, notePoint, type NotesRead, notesReadOf, NoteText, readFailed, SECTION_ORDER, useArchiveWrites, useMemoryViewOnly } from "./room-memory-entries";

const OPEN_ITEMS = "active items";
const OPEN_ITEMS_TOPIC = "Active Items";
const isOpenItems = (topic: string) => topic.trim().toLowerCase() === OPEN_ITEMS;
const NOT_SAVED = "That wasn't saved. Try again.";
const CHANGED_MEANWHILE = "Your words weren't saved: this note changed meanwhile. Open it to use them.";
const GONE_MEANWHILE = "Your words weren't saved: this note is no longer here.";
const GONE_MS = 8000;
/** How often the notes are read while the room's move is at work. */
const MOVE_READ_MS = 5000;
/** Delete's refusals, each sent with its own sentence (forget-note-words.ts), which the archive shows as it is. */
const DELETE_REFUSALS = new Set(["memory_delete_changed", "forget_not_finished", "forget_waits", "forget_earlier_conversation"]);
// Counts this page's archives and ticks as they land, so a read can say whether it started after one.
let landedChanges = 0;
const landChange = () => ++landedChanges;
const changesLanded = () => landedChanges;
const PIN_MEANS = "Pin: the room always has it in view";

/**
 * When what had the keyboard has gone from the page, it goes on from here, so the next Escape doesn't close the panel.
 * With `from`, also while `from` still has it: moved on by her before the next frame, it stays where she put it.
 */
function keyboardGoesTo(find: () => HTMLElement | null | undefined, from?: Element | null): void {
	requestAnimationFrame(() => { if (document.activeElement === document.body || (from && document.activeElement === from)) find()?.focus(); });
}

/** A text field as tall as its words. */
function WordsField({ value, onChange, at, ...rest }: { value: string; onChange: (value: string) => void; /** Where the cursor starts; its end without it. */ at?: number } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange">) {
	const ref = useRef<HTMLTextAreaElement>(null);
	const fit = () => {
		const field = ref.current;
		if (!field) return;
		field.style.height = "0";
		field.style.height = `${field.scrollHeight}px`;
	};
	useLayoutEffect(fit, [value]);
	// Measured while out of view (History or a search showing), it measures nothing: it is measured again once shown.
	useEffect(() => {
		const field = ref.current;
		if (!field) return;
		let shown = field.getClientRects().length > 0;
		const seen = new ResizeObserver(() => {
			const now = field.getClientRects().length > 0;
			if (now && !shown) fit();
			shown = now;
		});
		seen.observe(field);
		return () => seen.disconnect();
	}, []);
	useEffect(() => {
		const place = at ?? value.length;
		if (rest.autoFocus) ref.current?.setSelectionRange(place, place);
	}, []);
	return <textarea ref={ref} rows={1} value={value} onChange={(event) => onChange(event.target.value)} {...rest} />;
}

/** The topic a note is in, or goes to: its name, and a menu of the others. */
function TopicPick({ topic, topics, onPick }: { topic: string; topics: string[]; onPick: (topic: string | null, isNew: boolean) => void }) {
	const [open, setOpen] = useState(false);
	const [naming, setNaming] = useState<string | null>(null);
	const box = useRef<HTMLSpanElement>(null);
	const close = () => { setOpen(false); setNaming(null); };
	useEffect(() => {
		if (!open) return;
		const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) close(); };
		document.addEventListener("pointerdown", away);
		const menu = box.current?.querySelector<HTMLDivElement>(".topic-pick-menu") ?? null;
		showOpenedMenu(menu, ".memory-panel-body");
		(menu?.querySelector<HTMLElement>("[aria-checked='true']") ?? menu?.querySelector("button"))?.focus({ preventScroll: true });
		return () => document.removeEventListener("pointerdown", away);
	}, [open]);
	const pick = (next: string | null, isNew = false) => { close(); onPick(next, isNew); };
	return (
		<span className="topic-pick" ref={box} onKeyDown={(event) => { if (event.key === "Escape" && open) { event.stopPropagation(); close(); box.current?.querySelector("button")?.focus(); } }}>
			<button type="button" className="note-act" aria-haspopup="menu" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
				<span>{memoryTopicName(topic)}</span><ChevronDownIcon size={12} />
			</button>
			{open && (
				<div className="topic-pick-menu" role="menu" aria-label="Topic">
					{topics.map((name) => <button key={name} type="button" role="menuitemradio" aria-checked={name === topic} title={memoryTopicName(name)} onClick={() => pick(name)}><span>{memoryTopicName(name)}</span></button>)}
					{naming === null
						? <button type="button" role="menuitem" className="topic-pick-new" onClick={() => setNaming("")}>New topic…</button>
						: <input autoFocus type="text" placeholder="Name the topic" aria-label="Name the topic" value={naming} onChange={(event) => setNaming(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && naming.trim()) { event.preventDefault(); const same = topics.find((name) => memoryTopicName(name).toLowerCase() === naming.trim().toLowerCase()); pick(same ?? naming.trim(), !same); } }} />}
				</div>
			)}
		</span>
	);
}

/** Where a note goes when no topic was picked. */
const GENERAL = { name: "General", isNew: false };

/**
 * The line a note is typed into: at the top, or under one topic. Its words, the topic picked and whether they were
 * saved are kept outside the panel (memory-drafts-store.ts), so closing it loses none.
 */
function AddLine({ topic: fixed, topics, draft, onType, onAdd, onClear, onLeave, hidden }: { /** The topic it adds to; without it, the room's pick or the one chosen here. */ topic?: string; topics: string[]; draft: AddDraft | undefined; onType: (change: Partial<Pick<AddDraft, "words" | "topic">>) => void; onAdd: () => void; /** Escape: her words go. */ onClear: () => void; /** The line under a topic closes. */ onLeave?: () => void; /** Out of view while a search runs, its words kept for when it ends. */ hidden?: boolean }) {
	const text = draft?.words ?? "";
	const topic = draft?.topic ?? GENERAL;
	const item = isOpenItems(fixed ?? topic.name);
	const busy = (draft?.sending ?? 0) > 0;
	const line = useRef<HTMLDivElement>(null);
	const limit = noteLimitLine(text, MEMORY_NOTE_MAX_CHARS);
	const ready = text.trim() !== "" && limit.canSave && !busy;
	const add = () => { if (ready) onAdd(); };
	const leave = () => { onClear(); onLeave?.(); };
	return (
		<div ref={line} className={`note-add${text ? " has-words" : ""}`} hidden={hidden} onBlur={(event) => { if (!text.trim() && !event.currentTarget.contains(event.relatedTarget)) onLeave?.(); }}>
			<label>
				{item && text ? <i className="memory-note-tick" aria-hidden="true" /> : <PlusIcon size={16} />}
				<WordsField value={text} onChange={(words) => onType({ words })} autoFocus={fixed !== undefined} placeholder={fixed === undefined ? ADD_NOTE_LINE_LABEL : item ? "Add an open item" : "Add a note"} aria-label={fixed === undefined ? ADD_NOTE_LINE_LABEL : item ? "Add an open item" : `Add a note to ${memoryTopicName(fixed)}`} onKeyDown={(event: KeyboardEvent) => {
					if (event.key === "Enter" && !event.nativeEvent.isComposing && (!event.shiftKey || !text.trim())) { event.preventDefault(); add(); }
					if (event.key === "Escape" && (text || fixed !== undefined)) { event.stopPropagation(); leave(); }
				}} />
			</label>
			{text.trim() && (
				<div className="note-foot">
					{fixed === undefined && <TopicPick topic={topic.name} topics={[...new Set([OPEN_ITEMS_TOPIC, GENERAL.name, ...topics.filter((name) => !isOpenItems(name))])]} onPick={(name, isNew) => { if (name !== null) onType({ topic: { name, isNew } }); line.current?.querySelector("textarea")?.focus(); }} />}
					<span className="note-foot-said" role="status">{draft?.problem ?? limit.line}</span>
					<button type="button" className="rs-btn rs-btn-primary rs-btn-sm" disabled={!ready} onClick={add}>{busy ? "Saving…" : "Save"}</button>
				</div>
			)}
		</div>
	);
}

/** The cursor's place in a note's words, for a click on them. */
function placeClicked(event: React.MouseEvent): number | undefined {
	const range = (document as any).caretRangeFromPoint?.(event.clientX, event.clientY) as Range | undefined;
	const words = (event.target as Element).closest(".memory-entry-text");
	return range && words && words.textContent === range.startContainer.textContent ? range.startOffset : undefined;
}

// Each topic the person opened (true) or folded (false), per room in this browser. A topic she never touched starts
// folded, but for Open items, a list she acts on. A browser from before kept only the folded ones: they stay folded.
const TOPICS_OPENED = "exxperts.memory-topics-opened.";
const FOLDS_BEFORE = "exxperts.memory-folds.";
type TopicsOpened = Readonly<Record<string, boolean>>;
function readTopicsOpened(room: string): TopicsOpened {
	try {
		const kept = localStorage.getItem(TOPICS_OPENED + room);
		if (kept !== null) {
			const read: unknown = JSON.parse(kept);
			return read && typeof read === "object" && !Array.isArray(read) ? Object.fromEntries(Object.entries(read).filter(([, opened]) => typeof opened === "boolean")) : {};
		}
		const before: unknown = JSON.parse(localStorage.getItem(FOLDS_BEFORE + room) ?? "[]");
		return Array.isArray(before) ? Object.fromEntries(before.filter((title) => typeof title === "string").map((title) => [title, false])) : {};
	} catch { return {}; }
}
function storeTopicsOpened(room: string, opened: TopicsOpened): void {
	try { localStorage.setItem(TOPICS_OPENED + room, JSON.stringify(opened)); } catch { /* as it starts, next time */ }
}
const isOpened = (opened: TopicsOpened, title: string) => opened[title] ?? isOpenItems(title);

/** Puts a change's answer on screen while the change owns its note's screen; `owns` says whether it still does. */
type ShownAnswer = ((entry: EntryCard) => void) & { owns: () => boolean };
/** A change waiting for the one before it, with every caller whose change it took the place of. `words`: a save of the note's words alone. */
interface WaitingChange { words: boolean; send: () => Promise<boolean>; settles: Array<(done: boolean) => void> }

// Each note's changes reach the server in the order she made them: one on its way at a time, the next sent once it has
// its answer, so an older change never lands over a newer one. Her words still waiting give way to newer words, so
// only her latest are sent; every other change goes, so Changes lists each tick, pin and move she made. The lines
// outlast the notes view, which closing the panel and opening it again makes again, by room and note.
const noteLines = new Map<string, { sending: boolean; waiting: WaitingChange[] }>();
function inOrder(room: string, id: string, words: boolean, send: () => Promise<boolean>): Promise<boolean> {
	const key = JSON.stringify([room, id]);
	return new Promise((settle) => {
		const line = noteLines.get(key) ?? { sending: false, waiting: [] };
		noteLines.set(key, line);
		const older = words ? line.waiting.findIndex((waiting) => waiting.words) : -1;
		const settles = older < 0 ? [settle] : [...line.waiting.splice(older, 1)[0]!.settles, settle];
		line.waiting.push({ words, send, settles });
		if (!line.sending) void sendNext(key);
	});
}
async function sendNext(key: string): Promise<void> {
	const line = noteLines.get(key);
	const next = line?.waiting.shift();
	if (!line || !next) { noteLines.delete(key); return; }
	line.sending = true;
	const done = await next.send().catch(() => false);
	for (const settle of next.settles) settle(done);
	line.sending = false;
	void sendNext(key);
}

/** The archive at the end of the notes: what was ticked off or archived, to bring back or delete for good, and the older values kept as history, which can only be deleted. */
function Archive({ room, viewOnly, query, done, stamp, onReopen, onRestored, onRead }: { room: string; viewOnly: boolean; query: string; done: EntryCard[]; /** Read again when this changes. */ stamp: number; onReopen: (entry: EntryCard) => void; onRestored: () => void; /** Each whole read: the notes it holds, and the list's change count when it started. */ onRead: (ids: Set<string>, startedAt: number) => void }) {
	const [rows, setRows] = useState<ArchivedEntryCard[]>([]);
	const deleteWords = archiveDeleteCopy(useRemoteClientContext().sharedServer);
	const [open, setOpen] = useState(false);
	// The Delete question open, as it was asked: a read since changes neither its words nor the rows its press sends,
	// and the server refuses a press whose rows changed meanwhile (memory_delete_changed), so she is asked anew.
	const [sure, setSure] = useState<{ id: string; words: string; rows: Array<EntryCard | ArchivedEntryCard> } | null>(null);
	const asking = (id: string, rows: Array<EntryCard | ArchivedEntryCard>) => setSure({ id, words: deleteWords.question(rows), rows });
	const [busy, setBusy] = useState(false);
	// Why the last press didn't work, said under the archive's head.
	const [failed, setFailed] = useState<string | null>(null);
	// The newest read failed: the rows held may hold a note deleted since, so none shows until a read lands.
	const [unread, setUnread] = useState(false);
	// Only the newest read is shown: an older one may still hold a note forgotten or deleted since. A read after a lost
	// answer asks until the server answers. Answers the ids it read, or null when it failed or a newer read took over.
	const latest = useRef(0);
	const read = async (untilAnswered = false): Promise<Set<string> | null> => {
		const asked = ++latest.current;
		const startedAt = changesLanded();
		try {
			const found: ArchivedEntryCard[] = [];
			for (let before: string | undefined, more = true; more;) {
				const ask = () => fetchMemoryArchive(room, before ? { before } : undefined);
				const page = untilAnswered ? await askUntilAnswered(ask, { stopped: () => asked !== latest.current }) : await ask();
				if (asked !== latest.current) return null;
				found.push(...page.entries);
				before = page.next; more = before !== undefined;
			}
			setRows(found);
			setUnread(false);
			const ids = new Set(found.map((entry) => entry.id));
			onRead(ids, startedAt);
			return ids;
		} catch {
			if (asked === latest.current) { setRows([]); setUnread(true); }
			return null;
		}
	};
	// Closed, its reads stop: a read waiting on a lost answer asks no more.
	useEffect(() => { void read(); return () => { latest.current += 1; }; }, [room, stamp]);
	/** Whether the notes still hold any of `ids`, as the server answers once it can be reached. */
	const notesHold = async (ids: readonly string[]): Promise<boolean> => {
		const asked = latest.current;
		const notes = await askUntilAnswered(() => fetchMemoryEntries(room), { stopped: () => asked !== latest.current }).catch(() => null);
		return notes !== null && notes.topics.some((topic) => topic.entries.some((entry) => ids.includes(entry.id)));
	};
	/** `pressed`: the rows the press would take away, archived ones and done items. */
	const act = async (work: () => Promise<unknown>, pressed: readonly string[], deleting = false) => {
		setSure(null);
		setBusy(true);
		setFailed(null);
		let lost = false;
		try {
			await work();
		} catch (error) {
			// A delete for good waits for the room's answer to end: the server refused it, and nothing was deleted. Its other
			// refusals say why in the server's own words; any other failure, whose words may name files, says only that it
			// didn't work. An answer lost on its way back says nothing yet: the press may have landed.
			const code = apiErrorCode(error) ?? "";
			if (saveAnswerLost(error)) lost = true;
			else setFailed(!deleting ? ARCHIVE_PRESS_FAILED_LINE : code === "memory_room_busy" ? ARCHIVE_DELETE_WAITS_LINE : DELETE_REFUSALS.has(code) ? (error as Error).message : ARCHIVE_PRESS_FAILED_LINE);
		}
		setBusy(false);
		const found = await read(lost);
		// The archive and the notes as the server has them now say whether a press whose answer was lost landed: a done
		// item lives among the notes.
		const doneIds = pressed.filter((id) => isDone.has(id));
		if (lost && found && (pressed.some((id) => !isDone.has(id) && found.has(id)) || (doneIds.length > 0 && await notesHold(doneIds)))) setFailed(ARCHIVE_PRESS_FAILED_LINE);
		onRestored();
		keyboardGoesTo(() => section.current?.querySelector<HTMLElement>(".note-topic-name"));
	};
	const isDone = new Set(done.map((entry) => entry.id));
	const section = useRef<HTMLElement>(null);
	const keep = (id: string) => {
		setSure(null);
		keyboardGoesTo(() => section.current?.querySelector<HTMLElement>(id === "all" ? "h3 > .note-act" : `[data-archived="${CSS.escape(id)}"] [aria-label="${deleteWords.label}"]`));
	};
	const remove = (rows: Array<EntryCard | ArchivedEntryCard>) => deleteNotesForGood(room, rows);
	const all: Array<EntryCard | ArchivedEntryCard> = [...done, ...rows.filter((entry) => !isDone.has(entry.id))].filter((entry) => matchesQuery(entry, query));
	if (all.length === 0 && !unread) return null;
	const shown = open || query !== "";
	const ask = ({ id, words, rows: asked }: NonNullable<typeof sure>, yes: string, no: string) => (
		<div className="note-sure" key={id} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); keep(id); } }}>
			<span>{words}</span>
			<button type="button" autoFocus className="rs-btn rs-btn-quiet rs-btn-sm" onClick={() => keep(id)}>{no}</button>
			<button type="button" className="rs-btn rs-btn-danger rs-btn-sm" onClick={() => void act(() => remove(asked), asked.map((row) => row.id), true)}>{yes}</button>
		</div>
	);
	return (
		<section className="note-topic note-archive-fold" ref={section}>
			<h3>
				<button type="button" className="note-topic-name" aria-expanded={shown} onClick={() => setOpen(!open)}>{ARCHIVED_NOTES_LABEL}{!shown && !unread && <small>{all.length}</small>}<ChevronDownIcon size={12} /></button>
				{open && !viewOnly && !query && all.length > 1 && <button type="button" className="note-act" disabled={busy} onClick={() => asking("all", all)}>{busy ? "Deleting…" : "Delete all"}</button>}
			</h3>
			{sure?.id === "all" && ask(sure, "Delete all", "Keep them")}
			{failed && <p className="note-problem" role="alert">{failed}</p>}
			{unread && <p className="note-problem" role="alert">{ARCHIVE_READ_FAILED_LINE} <button type="button" className="note-act" onClick={() => void read()}>Try again</button></p>}
			{shown && (
				<ul>
					{all.map((entry) => (
						<li key={entry.id} data-archived={entry.id} className="note" title={archivedNoteTitle(entry)}>
							<div className="note-said">
								<NoteText text={entry.text} query={query} />
								{"why" in entry && entry.why === "history" && <div className="note-foot"><span className="note-from">{archiveRowMeta(entry.archived, entry.why, entry)}</span></div>}
								{sure?.id === entry.id && ask(sure, "Delete", "Keep it")}
							</div>
							{!viewOnly && sure?.id !== entry.id && (
								<span className="note-acts">
									{(isDone.has(entry.id) || ("why" in entry && archivedEntryRestorable(entry))) && <button type="button" className="note-act is-icon" aria-label={BRING_BACK_LABEL} title={BRING_BACK_LABEL} disabled={busy} onClick={() => (isDone.has(entry.id) ? onReopen(entry) : void act(() => restoreMemoryEntry(room, entry.id), [entry.id]))}><BringBackIcon size={15} /></button>}
									<button type="button" className="note-act is-icon" aria-label={deleteWords.label} title={deleteWords.label} disabled={busy} onClick={() => asking(entry.id, [entry])}><TrashIcon size={15} /></button>
								</span>
							)}
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

export function MemoryNotes({ status, answering: roomAnswering, learningOff = false, inView = true, query, onCount, onLineOnly }: { status: PersistentAgentStatus; answering?: boolean; /** The room learns nothing by itself. */ learningOff?: boolean; /** Shown, not hidden behind History: read again each time it shows. */ inView?: boolean; query: string; /** How many notes there are to search, once read. */ onCount: (count: number) => void; /** Whether a line about the room's move shows in place of the notes. */ onLineOnly?: (only: boolean) => void }) {
	const [notes, setNotes] = useState<NotesRead | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [unavailable, setUnavailable] = useState(false);
	const [open, setOpen] = useState<{ id: string; text: string; at?: number } | null>(null);
	const { person } = useRemoteClientContext();
	// Each note's words typed and not yet saved, kept until the server confirms exactly them, why its last change wasn't
	// saved, and what is on its way: a refused save or archive leaves her words on its own row, and the note opens with
	// them, whatever note is open meanwhile, also once the panel has closed and opened again.
	const place: DraftPlace = useMemo(() => ({ person: person?.id ?? "", room: status.id }), [person?.id, status.id]);
	const drafts = useMemoryDrafts(place);
	/** Her words on the note, kept until the server has them. */
	const keepDraft = (entry: EntryCard, typed: string) => keepWords(place, entry.id, typed, notePoint(entry.text) + typed.trim(), entry.text, entry.topic);
	const saveCount = useRef(0);
	// Each note's latest change sent, of any kind: only its answer is put on screen, so an older change answered after a
	// newer one never shows the note as it was before the newer one (an item ticked twice quickly, words saved twice).
	const shownChanges = useRef(new Map<string, number>());
	const showsAnswer = (id: string): ShownAnswer => {
		saveCount.current += 1;
		const mine = saveCount.current;
		shownChanges.current.set(id, mine);
		const owns = () => shown.current && shownChanges.current.get(id) === mine;
		// A note gone meanwhile (forgotten in another window) stays gone: the answer changes only one still shown.
		return Object.assign((entry: EntryCard) => { if (owns()) putBack(entry); }, { owns });
	};
	// The topic whose add line is open; one holding words kept from before opens again with them.
	const [addingTo, setAddingTo] = useState<string | null>(null);
	const [added, setAdded] = useState<string | null>(null);
	// Archived or ticked just now: its row stays for a moment, with the way back. An archived one says so on its row.
	const [gone, setGone] = useState<Record<string, { entry: EntryCard; by: "archive" | "tick" }>>({});
	const [opened, setOpened] = useState(() => readTopicsOpened(status.id));
	// Her words over a note gone meanwhile that she has tried to add as a note: the line says why that didn't work.
	const [triedAdding, setTriedAdding] = useState<ReadonlySet<string>>(new Set());
	const listRef = useRef<HTMLDivElement>(null);
	const viewOnly = useMemoryViewOnly();
	const written = useArchiveWrites(status.id);
	const entries = notes?.entries ?? [];
	// Pinning or changing a note leaves its row where it is until the panel opens again: the next click is on the same note.
	const places = useRef(new Map<string, boolean>());

	// A change is sent, and saved, also while the room answers.
	const answering = roomAnswering ?? memoryEditingBlocked(status);
	const writes = useRef(0);
	// The changes still on their way or waiting for an earlier change of their note.
	const pending = useRef(new Set<Promise<unknown>>());
	const changesSettled = () => Promise.allSettled([...pending.current]);

	// Whether this view is still there: an answer that comes after the panel closed changes nothing here.
	const shown = useRef(true);
	useEffect(() => {
		shown.current = true;
		return () => {
			shown.current = false;
			latestRead.current += 1;
		};
	}, []);
	// Notes an Undo is bringing back, with how many of their restores are on their way or waiting behind the archive.
	const comingBack = useRef(new Map<string, number>());
	const bringingBack = (id: string, by: 1 | -1) => {
		const left = (comingBack.current.get(id) ?? 0) + by;
		if (left > 0) comingBack.current.set(id, left);
		else comingBack.current.delete(id);
	};
	/**
	 * What a read found, shown. A read meanwhile may be from before the server has a note an Undo is bringing back: that
	 * note stays as the page has it until its restore is answered.
	 */
	const showRead = (found: NotesRead) => {
		// Taken as the read lands: the restore's answer may come before the new state is worked out, and finds its note there.
		const back = new Set(comingBack.current.keys());
		setNotes((now) => {
			const kept = now?.entries.filter((note) => back.has(note.id) && !found.entries.some((each) => each.id === note.id)) ?? [];
			return kept.length === 0 ? found : { ...found, entries: [...found.entries, ...kept] };
		});
	};
	// Where the room's move of its older memory stands, as the newest read found it; null when none is owed or unfinished.
	const [moving, setMoving] = useState<MemoryMoveProgress | null>(null);
	// Only the newest read is shown: an older one may still hold a note forgotten or deleted since, in this window or another.
	const latestRead = useRef(0);
	// Reads on their way: the update's timed read waits for them, so a slow server's answer is never overtaken by the next.
	const readsGoing = useRef(0);
	const read = useCallback(async () => {
		const asked = ++latestRead.current;
		readsGoing.current += 1;
		try {
			for (;;) {
				const before = writes.current;
				const turn = roomNotesTurn(status.id);
				const answer = await fetchMemoryEntries(status.id);
				// The chat's learn lines say a note's words from this read, where no save of this page landed meanwhile.
				if (before === writes.current) holdRoomNotes(status.id, turn, answer);
				const found = notesReadOf(answer);
				// A read the view no longer waits for (a newer one, or the view closed) shows nothing and settles nothing.
				if (asked !== latestRead.current || !shown.current) return;
				if (before === writes.current) { showRead(found); setMoving(answer.move ?? null); break; }
				// A save landed while this read was on its way, so what it found is older than the page:
				// once the saves are done it reads again, since what asked for it may still be missing.
				await changesSettled();
			}
			setLoadError(null);
		} catch (error) {
			if (asked !== latestRead.current) return;
			if (/\(404\)/.test((error as Error).message)) setUnavailable(true);
			else setLoadError(readFailed(error));
		} finally {
			readsGoing.current -= 1;
		}
	}, [status.id]);
	useEffect(() => { places.current.clear(); setNotes(null); setOpen(null); shownChanges.current.clear(); setGone({}); setUnavailable(false); setOpened(readTopicsOpened(status.id)); setAddingTo(Object.keys(memoryDrafts(place).adds).find((line) => line !== "") ?? null); }, [status.id]);
	useEffect(() => { if (inView) void read(); }, [read, answering, written, inView]);
	// While the move is at work the notes are not shown, so nothing else here reads: the count goes on after a step
	// that saved nothing, and the notes come back also where the word that it ended was lost.
	const atWork = moving?.state === "at-work";
	useEffect(() => {
		if (!atWork || !inView) return;
		const timer = window.setInterval(() => { if (readsGoing.current === 0) void read(); }, MOVE_READ_MS);
		return () => window.clearInterval(timer);
	}, [atWork, inView, read]);
	// A room shows no notes from before until its move is done: nobody reads notes about to change, or a list half moved.
	const lineOnly = moving !== null;
	useEffect(() => { onLineOnly?.(lineOnly); }, [lineOnly]);
	// Changes an earlier view of these notes sent, still on their way when this one opened (the panel closed and opened
	// again): this view read before they landed, so it reads again once they are answered.
	const earlier = useRef(new Set<string>());
	useEffect(() => { earlier.current = new Set(Object.entries(memoryDrafts(place).notes).filter(([, draft]) => draft.sending > 0).map(([id]) => id)); }, [place]);
	useEffect(() => {
		const answered = [...earlier.current].filter((id) => !drafts.notes[id]?.sending);
		if (answered.length === 0) return;
		for (const id of answered) earlier.current.delete(id);
		void read();
	}, [drafts]);
	// Notes that are not shown are not searched: the tab offers its search by this count.
	useEffect(() => { onCount(lineOnly ? 0 : entries.length + (notes?.summaries.length ?? 0)); }, [notes, lineOnly]);

	const put = (entry: EntryCard) => setNotes((now) => now && { ...now, entries: now.entries.some((old) => old.id === entry.id) ? now.entries.map((old) => (old.id === entry.id ? entry : old)) : [...now.entries, entry] });
	/** As put, for a note still among the notes only: one gone meanwhile, as when it was forgotten, stays gone. */
	const putBack = (entry: EntryCard) => setNotes((now) => now && (now.entries.some((old) => old.id === entry.id) ? { ...now, entries: now.entries.map((old) => (old.id === entry.id ? entry : old)) } : now));
	const drop = (id: string) => setNotes((now) => now && { ...now, entries: now.entries.filter((old) => old.id !== id) });

	/**
	 * One change of a note, sent in her order. After a lost answer the notes say whether it took (`landed`). `words`: a
	 * save of the note's words alone, which takes the place of one still waiting. How it went is kept in the drafts
	 * store, which outlasts this view: `confirmed` once the server has it; why not, while `current` says it still owns
	 * the note's line.
	 */
	function change(id: string, work: () => Promise<unknown>, landed: (list: EntryCard[]) => boolean, { current = () => true, words = false, confirmed }: { current?: () => boolean; words?: boolean; confirmed?: () => void } = {}): Promise<boolean> {
		const at = place;
		clearProblem(at, id);
		const done = inOrder(at.room, id, words, () => write(work, landed, (problem) => { if (current()) changeRefused(at, id, problem); }, confirmed));
		pending.current.add(done);
		noteSending(at, id, 1);
		void done.finally(() => {
			pending.current.delete(done);
			noteSending(at, id, -1);
		});
		return done;
	}
	/** Sends one change; `confirmed` runs once the server has it, `refused` with why it hasn't. */
	async function write(work: () => Promise<unknown>, landed: (list: EntryCard[]) => boolean, refused: (problem: string) => void, confirmed?: () => void): Promise<boolean> {
		writes.current += 1;
		try {
			await work();
			confirmed?.();
			return true;
		} catch (error) {
			try {
				const asked = ++latestRead.current;
				const now = notesReadOf(await askUntilAnswered(() => fetchMemoryEntries(status.id)));
				if (asked === latestRead.current) showRead(now);
				if (saveAnswerLost(error) && landed(now.entries)) { confirmed?.(); return true; }
			} catch { /* said below */ }
			refused(saveAnswerLost(error) || /^Request failed/.test((error as Error).message) ? NOT_SAVED : (error as Error).message);
			return false;
		} finally {
			writes.current += 1;
		}
	}

	/** True once the typed words are saved, or when nothing changed. */
	async function saveWords(entry: EntryCard, typed: string): Promise<boolean> {
		return (await saveWordsOwned(entry, typed)).saved;
	}
	/**
	 * As saveWords. `itemStatus`: an item ticked with them, in the same change. `owns`: whether this save still owns the
	 * note's screen, which a later change of it takes.
	 */
	async function saveWordsOwned(entry: EntryCard, typed: string, itemStatus?: "open" | "done"): Promise<{ saved: boolean; owns: () => boolean }> {
		const at = place;
		const text = notePoint(entry.text) + typed.trim();
		const draft = memoryDrafts(at).notes[entry.id];
		const sending = Boolean(draft?.sending);
		// While her words are on their way, the note ends with those, not with the words read: only they are no change.
		const willHold = sending && draft?.text !== undefined ? draft.text : entry.text;
		if (!typed.trim() || (text === willHold && itemStatus === undefined)) {
			// The row's words may be a save still out: her words go only once it is answered.
			if (!sending) dropWords(at, entry.id);
			return { saved: true, owns: () => shown.current };
		}
		const revision = keepDraft(entry, typed);
		// Still hers: no newer words have taken their place, nor has the server confirmed them.
		const stillHers = () => memoryDrafts(at).notes[entry.id]?.revision === revision;
		put({ ...entry, text, ...(itemStatus === undefined ? {} : { status: itemStatus }) });
		const show = showsAnswer(entry.id);
		const saved = await change(entry.id, async () => show((await updateMemoryEntry(at.room, entry.id, itemStatus === undefined ? { text } : { text, status: itemStatus })).entry), (list) => { const note = list.find((each) => each.id === entry.id); return sameNoteWords(note?.text, text) && (itemStatus === undefined || note?.status === itemStatus); }, { current: stillHers, words: itemStatus === undefined, confirmed: () => wordsConfirmed(at, entry.id, text, revision) });
		// Not saved: the words stay on its row and open again, unless another note is open by now, or a later change of
		// this note (an archive or a tick, which carry her words, or an Undo) owns its screen.
		if (!saved && stillHers() && show.owns()) setOpen((now) => now ?? { id: entry.id, text: typed });
		return { saved, owns: show.owns };
	}
	const wordsOf = (id: string) => listRef.current?.querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"] .note-words`);
	/** The open note closes: its words saved, or left as they were. `focus`: closed from the keyboard, which goes back to the note. */
	const close = (save: boolean, focus = false) => {
		if (!open) return;
		const entry = entries.find((note) => note.id === open.id);
		const limit = noteLimitLine(open.text, MEMORY_NOTE_MAX_CHARS);
		// Too long to save: the words stay open, as typed, with the reason.
		if (save && entry && !viewOnly && open.text.trim() && !limit.canSave) {
			// Kept as its draft too, so another note opened now doesn't take their only copy.
			keepDraft(entry, open.text);
			changeRefused(place, entry.id, limit.line ?? NOT_SAVED);
			return;
		}
		setOpen(null);
		clearProblem(place, open.id);
		if (focus) keyboardGoesTo(() => wordsOf(open.id), document.activeElement);
		if (save && entry && !viewOnly) void saveWords(entry, open.text);
	};
	const openNote = (entry: EntryCard, at?: number) => {
		if (!archiving.current.has(entry.id)) setOpen({ id: entry.id, text: drafts.notes[entry.id]?.words ?? entry.text.slice(notePoint(entry.text).length), ...(at === undefined ? {} : { at }) });
	};
	const move = (entry: EntryCard, topic: string, isNew: boolean) => {
		close(true);
		if (topic === entry.topic) return;
		const show = showsAnswer(entry.id);
		void change(entry.id, async () => { show((await updateMemoryEntry(status.id, entry.id, { topic, newTopic: isNew })).entry); }, (list) => list.find((note) => note.id === entry.id)?.topic !== entry.topic).then((moved) => { if (moved) setAdded(entry.id); });
	};
	const pin = (entry: EntryCard) => {
		put({ ...entry, pinned: !entry.pinned });
		const show = showsAnswer(entry.id);
		void change(entry.id, async () => show((await updateMemoryEntry(status.id, entry.id, { pinned: !entry.pinned })).entry), (list) => list.find((note) => note.id === entry.id)?.pinned === !entry.pinned);
	};
	const leaving = (entry: EntryCard, by: "archive" | "tick") => {
		setGone((now) => ({ ...now, [entry.id]: { entry, by } }));
		window.setTimeout(() => setGone(({ [entry.id]: _left, ...rest }) => rest), GONE_MS);
	};
	const stay = (id: string) => setGone(({ [id]: _left, ...rest }) => rest);
	// When each archive or tick of a row still shown with its Undo landed, on the count `changesLanded` reads. An archive
	// read started after that which holds the note neither there nor among the notes means it was forgotten or deleted
	// for good, in another window: its row goes at once, words and all.
	const landedAt = useRef(new Map<string, number>());
	const entriesNow = useRef(entries);
	entriesNow.current = entries;
	const archiveRead = (archived: Set<string>, startedAt: number) => setGone((now) => {
		const left = Object.keys(now).filter((id) => (landedAt.current.get(id) ?? Infinity) <= startedAt && !archived.has(id) && !entriesNow.current.some((note) => note.id === id));
		if (left.length === 0) return now;
		return Object.fromEntries(Object.entries(now).filter(([id]) => !left.includes(id)));
	});
	// Notes whose archive is on its way, with whether it lands: one can't be opened again meanwhile, since it leaves the
	// notes when the archive lands.
	const archiving = useRef(new Map<string, Promise<boolean>>());
	async function archive(entry: EntryCard): Promise<void> {
		// A note's words, changed and not yet saved (open, or kept on its row), go with the archive, which saves them
		// first: the archive keeps what she wrote. Not saved, nothing is archived and the words stay on its row.
		const at = place;
		let archived = entry;
		let typed: string | undefined;
		let revision = 0;
		const kept = drafts.notes[entry.id]?.words;
		const words = open?.id === entry.id && !viewOnly ? open.text : kept;
		if (words !== undefined) {
			const limit = noteLimitLine(words, MEMORY_NOTE_MAX_CHARS);
			if (words.trim() && !limit.canSave) { changeRefused(at, entry.id, limit.line ?? NOT_SAVED); return; }
			const text = notePoint(entry.text) + words.trim();
			// Words kept as a draft go too when the row already shows them: their save may still be out, and refused it
			// leaves the archive as their only way to the server.
			if (words.trim() && (text !== entry.text || kept !== undefined)) {
				typed = words;
				revision = keepDraft(entry, words);
				// Its row, while the archive is on its way and for its moment on screen after, shows the words it is archived with.
				archived = { ...entry, text };
				put(archived);
			}
			if (open?.id === entry.id) setOpen(null);
		}
		leaving(archived, "archive");
		keyboardGoesTo(() => listRef.current?.querySelector<HTMLElement>(`[data-note="${CSS.escape(entry.id)}"] button`));
		const show = showsAnswer(entry.id);
		const sent = change(entry.id, async () => { await deleteMemoryEntry(at.room, entry.id, typed === undefined ? undefined : archived.text); }, (list) => !list.some((note) => note.id === entry.id), { confirmed: () => { if (typed !== undefined) wordsConfirmed(at, entry.id, archived.text, revision); } });
		archiving.current.set(entry.id, sent);
		const done = await sent;
		archiving.current.delete(entry.id);
		// Brought back with Undo meanwhile, the note stays among the notes: the Undo goes after the archive and owns its row.
		if (done) { landedAt.current.set(entry.id, landChange()); if (show.owns()) drop(entry.id); return; }
		stay(entry.id);
		// Not archived: the words typed stay on its row and open again, unless another note is open by now or newer words took their place.
		if (typed !== undefined && memoryDrafts(at).notes[entry.id]?.revision === revision && shown.current) setOpen((now) => now ?? { id: entry.id, text: typed });
	}
	async function tick(entry: EntryCard): Promise<void> {
		const next: "open" | "done" = entry.status === "done" ? "open" : "done";
		// Words changed on its row and not yet saved are saved first, since a ticked item leaves the notes: not saved, it
		// stays open, with her words and the reason on its row.
		const kept = drafts.notes[entry.id]?.words;
		const words = open?.id === entry.id && !viewOnly ? open.text : kept;
		// Words kept as a draft go too when the row already shows them: their save may still be out, and refused it
		// leaves the tick as their only way to the server.
		if (words !== undefined && words.trim() && (notePoint(entry.text) + words.trim() !== entry.text || kept !== undefined)) {
			const limit = noteLimitLine(words, MEMORY_NOTE_MAX_CHARS);
			if (!limit.canSave) { changeRefused(place, entry.id, limit.line ?? NOT_SAVED); return; }
			if (open?.id === entry.id) setOpen(null);
			// The words and the tick go as one change. The server's answer is on screen already, unless a later change of the note owns it by now.
			const { saved, owns } = await saveWordsOwned(entry, words, next);
			if (!owns()) return;
			// Not saved: the item is back as it was, open with her words and why, unless it has gone meanwhile (forgotten).
			if (!saved) { putBack(entry); return; }
			if (next === "done") { leaving({ ...entry, text: notePoint(entry.text) + words.trim(), status: next }, "tick"); landedAt.current.set(entry.id, landChange()); } else stay(entry.id);
			return;
		}
		if (next === "done") leaving(entry, "tick"); else stay(entry.id);
		put({ ...entry, status: next });
		const show = showsAnswer(entry.id);
		const done = await change(entry.id, async () => show((await updateMemoryEntry(place.room, entry.id, { status: next })).entry), (list) => list.find((note) => note.id === entry.id)?.status === next);
		if (!show.owns()) return;
		// Not saved: the item is back as it was, unless it has gone meanwhile (forgotten).
		if (!done) { putBack(entry); stay(entry.id); } else if (next === "done") landedAt.current.set(entry.id, landChange());
	}
	async function undo(entry: EntryCard): Promise<void> {
		stay(entry.id);
		put(entry);
		keyboardGoesTo(() => wordsOf(entry.id));
		const show = showsAnswer(entry.id);
		bringingBack(entry.id, 1);
		// Pressed while its archive is on its way: when that is refused nothing was archived, so nothing is brought back,
		// and its row keeps why the archive was refused.
		const archived = archiving.current.get(entry.id);
		const back = await change(entry.id, async () => { if (archived && !(await archived)) return; const restored = await restoreMemoryEntry(status.id, entry.id); if (restored.entry) show(restored.entry); else await read(); }, (list) => list.some((note) => note.id === entry.id)).finally(() => bringingBack(entry.id, -1));
		// The note brought back takes its place in the list again when the server answers, which moves its row: the keyboard stays on it.
		// A read while it was coming back kept its row as the page had it, so it is read again: one forgotten or deleted in
		// another window meanwhile leaves now.
		if (back) { keyboardGoesTo(() => wordsOf(entry.id)); void read(); }
		else drop(entry.id);
	}
	/** A new note with her words. The same `requestId` goes with every send of these words, so they are added once. */
	async function add(text: string, topic: string | null, isNew: boolean, requestId: string, confirmed: () => void, refused: (problem: string) => void): Promise<void> {
		const before = new Set(entries.map((note) => note.id));
		let id: string | null = null;
		const done = write(async () => {
			const answer = await createMemoryEntry(status.id, { kind: topic !== null && isOpenItems(topic) ? "item" : "fact", text, requestId, ...(topic === null ? {} : { topic, newTopic: isNew }) });
			if (answer.entry) { put(answer.entry); id = answer.entry.id; } else await read();
		}, (list) => list.some((note) => !before.has(note.id) && sameNoteWords(note.text, text)), refused, confirmed);
		pending.current.add(done);
		void done.finally(() => pending.current.delete(done));
		if (await done) setAdded(id);
	}
	/** An add line's words, sent: the line empties once they are added, unless she has typed more meanwhile. */
	async function addFrom(line: string): Promise<void> {
		const at = place;
		const draft = memoryDrafts(at).adds[line];
		if (!draft?.words.trim() || draft.sending > 0) return;
		const sent = draft.words.trim();
		const requestId = addSent(at, line, sent);
		await add(sent, line !== "" ? line : draft.topic.name, line === "" && draft.topic.isNew, requestId, () => addConfirmed(at, line, sent), (problem) => addRefused(at, line, problem));
		addAnswered(at, line);
	}
	/** Her words over a note gone meanwhile, added as a note of their own, in its topic while that is still there. */
	async function addAgain(id: string, draft: NoteDraft): Promise<void> {
		const at = place;
		if (draft.words === undefined || draft.requestId === undefined || draft.sending > 0) return;
		setTriedAdding((now) => new Set([...now, id]));
		clearProblem(at, id);
		noteSending(at, id, 1);
		await add(draft.words.trim(), draft.topic !== undefined && topics.includes(draft.topic) ? draft.topic : null, false, draft.requestId, () => dropWords(at, id), (problem) => changeRefused(at, id, problem));
		noteSending(at, id, -1);
	}
	const addLine = (line: string) => ({ draft: drafts.adds[line], onType: (change: Partial<Pick<AddDraft, "words" | "topic">>) => typeAdd(place, line, change), onAdd: () => void addFrom(line), onClear: () => leaveAdd(place, line) });
	// A new note is shown where it went, its topic opened.
	useEffect(() => {
		if (!added) return;
		const topic = entries.find((note) => note.id === added)?.topic;
		if (topic !== undefined) openTopic(topic, true);
		listRef.current?.querySelector(`[data-note="${CSS.escape(added)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
		keyboardGoesTo(() => wordsOf(added));
		const timer = window.setTimeout(() => setAdded(null), 2600);
		return () => window.clearTimeout(timer);
	}, [added]);

	const shownEntries = useMemo(() => [...entries.filter((note) => note.status !== "done" || gone[note.id] || drafts.notes[note.id]?.sending), ...Object.values(gone).map((left) => left.entry).filter((left) => !entries.some((note) => note.id === left.id))], [notes, gone, drafts]);
	// The open note no longer among those shown (archived, removed or ticked off elsewhere) takes its field with it, and
	// no blur closes it: words she typed there are kept, said not saved on a row of their own, and nothing stays open.
	const openWas = useRef<EntryCard | null>(null);
	useEffect(() => {
		if (!open) return;
		const entry = shownEntries.find((note) => note.id === open.id);
		if (entry) { openWas.current = entry; return; }
		const was = openWas.current;
		openWas.current = null;
		setOpen(null);
		if (was?.id === open.id && open.text.trim() && notePoint(was.text) + open.text.trim() !== was.text) keepDraft(was, open.text);
	}, [shownEntries, open]);
	// Her words not saved over a note no longer among those shown: gone, or ticked off, in another window meanwhile.
	const refusedGone = notes === null ? [] : Object.entries(drafts.notes).filter(([id, draft]) => draft.words !== undefined && (draft.sending === 0 || triedAdding.has(id)) && !shownEntries.some((note) => note.id === id) && !archiving.current.has(id));
	const groups = useMemo(() => groupByTopic(shownEntries, notes?.order ?? [], (note) => { if (!places.current.has(note.id)) places.current.set(note.id, noteIsHers(note)); return places.current.get(note.id)!; }).sort((a, b) => Number(isOpenItems(b.title)) - Number(isOpenItems(a.title))), [shownEntries, notes]);
	// A topic whose last note has gone is offered no more.
	const topics = useMemo(() => { const used = new Set(entries.map((note) => note.topic)); return [...new Set([...(notes?.order ?? []).map((topic) => topic.title).filter((title) => used.has(title)), ...used])]; }, [notes]);
	const found = groups.map((group) => ({ ...group, entries: group.entries.filter((note) => matchesQuery(note, query)) })).filter((group) => group.entries.length > 0);
	const summaries = (notes?.summaries ?? []).filter((summary) => summary.text.toLowerCase().includes(query.trim().toLowerCase()));

	function openTopic(title: string, open: boolean) {
		const room = status.id;
		setOpened((now) => {
			if (isOpened(now, title) === open) return now;
			const next = { ...now, [title]: open };
			storeTopicsOpened(room, next);
			return next;
		});
	}

	// The two stand at the same places on every row, open or not, so a pinned note's pin never moves.
	const archiveButton = (entry: EntryCard) => <button type="button" className="note-act is-icon" aria-label="Archive" title="Archive" onClick={() => void archive(entry)}><ArchiveIcon size={15} /></button>;
	const pinButton = (entry: EntryCard) => <button type="button" className={`note-act is-icon${entry.pinned ? " is-on" : ""}`} aria-pressed={entry.pinned} aria-label="Pin" title={entry.pinned ? "Unpin" : PIN_MEANS} onClick={() => pin(entry)}><PinIcon size={15} /></button>;

	function row(entry: EntryCard): ReactNode {
		const draft = drafts.notes[entry.id];
		const sending = draft?.sending ?? 0;
		const isOpen = open?.id === entry.id;
		// Changed in another window since her words were kept: its new words show, and hers beside them, not over them.
		const changedMeanwhile = draft?.words !== undefined && !sending && !isOpen && draft.over !== undefined && entry.text !== draft.over && !sameNoteWords(entry.text, draft.text ?? "");
		// The words shown: her own words not yet saved, over the server's.
		const words = draft?.words === undefined || changedMeanwhile ? entry.text : notePoint(entry.text) + draft.words.trim();
		if (gone[entry.id]?.by === "archive") return (
			<li key={entry.id} data-note={entry.id} className="note is-gone"><span>{sending ? "Saving…" : "Archived"}</span><button type="button" onClick={() => void undo(entry)}>Undo</button></li>
		);
		return (
			<li key={entry.id} data-note={entry.id} className={`note${isOpen ? " is-open" : ""}${added === entry.id ? " is-new" : ""}${entry.status === "done" ? " is-done" : ""}`}
				onKeyDown={(event) => { if (isOpen && event.key === "Escape") { event.stopPropagation(); close(false, true); } }}
				onBlur={(event) => { if (isOpen && !event.currentTarget.contains(event.relatedTarget) && document.hasFocus()) close(true); }}
				onClick={(event) => { if (!isOpen && !(event.target as Element).closest("button, a") && !window.getSelection()?.toString()) openNote(entry, placeClicked(event)); }}>
				{entry.kind === "item" && <button type="button" className={`memory-note-tick${entry.status === "done" ? " is-done" : ""}`} aria-label={entry.status === "done" ? "Not done" : "Done"} disabled={viewOnly} onClick={() => void tick(entry)} />}
				<div className="note-said">
					{isOpen && !viewOnly
						? <WordsField autoFocus at={open.at} value={open.text} onChange={(text) => setOpen({ ...open, text })} aria-label="Note" onKeyDown={(event: KeyboardEvent) => {
							if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); close(true, true); }
						}} />
						: <div className="note-words" {...(isOpen ? {} : { role: "button", tabIndex: 0, onKeyDown: (event: KeyboardEvent) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openNote(entry); } } })}><NoteText text={words} query={query} /></div>}
					{isOpen && (
						<div className="note-foot">
							<span className="note-from" title={noteOriginTitle(entry)}>
								{noteRowMetaParts({ ...entry, pinned: false, pinnedOn: undefined, kind: entryKindLabel(entry.kind) }).map((part, index) => <Fragment key={index}>{part.lead}{part.words}{part.tail}{part.at}</Fragment>)}
								{entry.copied && <>{" ·\u00a0"}<CopiedNoteLine copied={entry.copied} /></>}
							</span>
							{!viewOnly && <TopicPick topic={entry.topic} topics={topics} onPick={(topic, isNew) => { if (topic !== null) move(entry, topic, isNew); }} />}
							{!viewOnly && archiveButton(entry)}
							{!viewOnly && pinButton(entry)}
						</div>
					)}
					{!isOpen && !entry.pinned && entries.some((other) => other.pinned && entry.disagrees?.includes(other.id)) && <p className="note-problem">{DISAGREES_WITH_PINNED}</p>}
					{changedMeanwhile
						? <>
							<p className="note-problem note-refused"><q>{draft.words!.trim()}</q></p>
							<p className="note-problem"><span role="alert">{CHANGED_MEANWHILE}</span> <button type="button" className="note-act" onClick={() => dropWords(place, entry.id)}>Discard</button></p>
						</>
						: draft?.problem !== undefined ? <p className="note-problem" role="alert">{draft.problem}</p>
						: sending ? <p className="note-saving" role="status">Saving…</p>
						: draft?.words !== undefined && !isOpen ? <p className="note-problem" role="alert">{NOT_SAVED}</p> : null}
				</div>
				{!isOpen && (entry.pinned || !viewOnly) && (
					<span className="note-acts">
						{!viewOnly && entry.kind !== "item" && archiveButton(entry)}
						{viewOnly ? <span className="note-act is-icon is-on" title={PIN_MEANS}><PinIcon size={15} /></span> : pinButton(entry)}
					</span>
				)}
			</li>
		);
	}

	if (unavailable) return null;
	if (loadError && !notes) return <p className="memory-notes-line" role="alert">{/^Request failed/.test(loadError) ? "Memory can't be shown right now." : loadError}</p>;
	if (!notes) return <div className="memory-notes-loading loads-late" role="status" aria-label="Loading notes">{[64, 82, 48, 74, 56].map((width) => <i key={width} style={{ width: `${width}%` }} />)}</div>;
	if (moving) return <div className="memory-notes"><p className="memory-notes-line">{moveProgressSentence(moving)}</p></div>;
	return (
		<div className="memory-notes" ref={listRef}>
			{!viewOnly && <AddLine topics={topics} {...addLine("")} hidden={query !== ""} />}
			{refusedGone.length > 0 && (
				<section className="note-topic">
					<ul>
						{refusedGone.map(([id, draft]) => (
							<li key={id} className="note is-refused">
								<div className="note-said">
									<div className="note-words"><NoteText text={draft.words!.trim()} query="" /></div>
									<div className="note-foot">
										<span className="note-foot-said" role="alert" title={GONE_MEANWHILE}>{triedAdding.has(id) && draft.problem !== undefined ? draft.problem : GONE_MEANWHILE}</span>
										<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" disabled={draft.sending > 0} onClick={() => dropWords(place, id)}>Discard</button>
										<button type="button" className="rs-btn rs-btn-primary rs-btn-sm" disabled={draft.sending > 0} onClick={() => void addAgain(id, draft)}>{draft.sending > 0 ? "Saving…" : "Add as a note"}</button>
									</div>
								</div>
							</li>
						))}
					</ul>
				</section>
			)}
			{groups.length === 0 && summaries.length === 0 && !query && <p className="memory-notes-line">{notesEmptySentence(!viewOnly, learningOff)}</p>}
			{query && found.length + summaries.length === 0 && <p className="memory-notes-line">{notesNoMatchSentence(query)}</p>}
			{SECTION_ORDER.flatMap((section) => found.filter((group) => group.section === section)).map((group) => {
				// The topic a note was just added to shows it, as it opens.
				const folded = !isOpened(opened, group.title) && !query && !group.entries.some((note) => note.id === added);
				return (
					<section className="note-topic" data-topic={group.title} key={`${group.section}-${group.title}`}>
						<h3>
							<button type="button" className="note-topic-name" aria-expanded={!folded} onClick={() => openTopic(group.title, folded)}>{memoryTopicName(group.title)}{folded && <small>{group.entries.length}</small>}<ChevronDownIcon size={12} /></button>
							{!viewOnly && !query && <button type="button" className="note-act is-icon" aria-label={isOpenItems(group.title) ? "Add an open item" : `Add a note to ${memoryTopicName(group.title)}`} title={isOpenItems(group.title) ? "Add an open item" : "Add a note here"} onClick={() => { openTopic(group.title, true); setAddingTo(group.title); }}><PlusIcon size={15} /></button>}
						</h3>
						{!folded && <ul>{group.entries.map(row)}</ul>}
						{addingTo === group.title && !folded && <AddLine topic={group.title} topics={topics} {...addLine(group.title)} onLeave={() => { setAddingTo(null); keyboardGoesTo(() => listRef.current?.querySelector<HTMLElement>(`[data-topic="${CSS.escape(group.title)}"] > h3 > .note-act`)); }} />}
					</section>
				);
			})}
			{summaries.length > 0 && (
				<section className="note-topic">
					<h3><span className="note-topic-name">{SAVED_SUMMARIES_HEAD}</span></h3>
					<ul>{summaries.map((summary) => <li className="note" key={summary.id}><div className="note-said"><NoteText text={summary.text} query={query} />{summary.saved && <div className="note-foot"><span className="note-from">{summarySavedLine(summary.saved)}</span></div>}</div></li>)}</ul>
				</section>
			)}
			<Archive room={status.id} viewOnly={viewOnly} query={query} done={entries.filter((note) => note.status === "done" && !gone[note.id])} stamp={entries.length + written} onReopen={(entry) => void tick(entry)} onRestored={() => void read()} onRead={archiveRead} />
		</div>
	);
}
