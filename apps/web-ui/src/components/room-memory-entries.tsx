// The room's memory, note by note. Everything here is a direct write: no
// model, no draft, no approval. Each action is one request and the answer
// carries the limit the server recomputed. While the room is answering, what
// would change its memory stays in its place, off, because the server refuses
// those writes too.
//
// All changes, behind its button at the Memory tab's foot: every change to the memory, one row per
// note changed, newest first, each with its own Undo. The search runs on the
// server, so a match many pages down is found. The notes, and the archive at
// their end, are in memory-notes.tsx.

import { memoryLineShown, memoryLineUndo, onMemoryLines, revealMemoryLine } from "../memory-line-links";
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { EntryCard, MemoryEntriesTopicGroup, MemoryUndoResponse, PersistentAgentStatus, SavedSummary } from "../types";
import { fetchMemoryHistory, memoryChangedElsewhere, onMemoryChanged, undoMemorySave, type MemoryChangesFilter } from "../memory-entries-api";
import { MEMORY_EDIT_BLOCKED_SENTENCE, noteBlocks, OPEN_CONVERSATION_KEEPS_MEMORY_SENTENCE } from "../memory-v2-copy";
import { askUntilAnswered, SAVE_ANSWER_LOST_SENTENCE, saveAnswerLost } from "../memory-save-answer";
import { changedAgainSentence, laterChangeOf } from "../../../web-server/src/memory-undo-refusal";
import { ApiRequestError, failedUnsaid } from "../api";
import { isScaffoldText, noteInWords, withoutMarks } from "../../../web-server/src/memory-shown-words";
import { forYou, fromYou } from "../notes-to-you-here";
import { useNamesInNotes } from "../use-names-in-notes";
import { useRoomReadOnly } from "../room-read-only";
import { useRemoteClientContext } from "../remote-client-context";
import {
	CHANGES_EMPTY_SENTENCE,
	CHANGES_LOADING_SENTENCE,
	changeCameFrom,
	changesDayHead,
	changesNoMatchSentence,
	fmtMemoryMoment,
	fmtMemoryTime,
	HISTORY_OLDER_LABEL,
	HISTORY_UNDO_ALL_LABEL,
	HISTORY_UNDO_LABEL,
	HISTORY_UNDONE_MARK,
	memoryChangeListRows,
	memoryTopicName,
	noteIsHers,
	REDO_LABEL,
	type MemoryChangeListRow,
	type MemorySaveEvent,
	type MemoryUndoLeftNote,
	undoLeftLines,
	undoLeftSentence,
} from "../memory-surface-copy";
import { said, t } from "../words";

/** How long Changes waits after the last key before it asks the server. */
const CHANGES_SEARCH_WAIT_MS = 250;

/**
 * A room that is mid-conversation cannot be edited: the server refuses the
 * write, so the pane says so first. Only a running turn counts, the same rule
 * the server applies (memoryRoomBusy): a room merely open in a chat tab holds
 * its lock but is not busy, and its memory can be edited.
 */
export function memoryEditingBlocked(status: PersistentAgentStatus): boolean {
	const thread = status.activeThread;
	// The turn state is an object even at rest ({ state: "idle" }): only a turn
	// that is running or being cancelled counts.
	const turn = thread?.activeTurn?.state;
	return turn === "running" || turn === "cancelling" || thread?.inFlight === true || thread?.working === true;
}

/** What Undo wears while the room answers, as the server refuses it then: it stays in its place, off, and says why. */
const OFF_WHILE_ANSWERING = { disabled: true, title: MEMORY_EDIT_BLOCKED_SENTENCE } as const;

// Each room's memory changes heard on this page (the live `memory_changed` frame), counted: Notes and Changes read the
// room again on each, so neither offers an Undo it no longer holds.
const archiveWrites = new Map<string, number>();
const archiveWriteListeners = new Set<() => void>();

function archiveWritten(roomId: string): void {
	archiveWrites.set(roomId, (archiveWrites.get(roomId) ?? 0) + 1);
	for (const listener of archiveWriteListeners) listener();
}

function onArchiveWrite(listener: () => void): () => void {
	archiveWriteListeners.add(listener);
	return () => { archiveWriteListeners.delete(listener); };
}

export function useArchiveWrites(roomId: string): number {
	return useSyncExternalStore(onArchiveWrite, () => archiveWrites.get(roomId) ?? 0);
}

onMemoryChanged(archiveWritten);

/** No change offered at all: the person may only read this room, or reads it from a device let in to look only. */
export function useMemoryViewOnly(): boolean {
	const roomReadOnly = useRoomReadOnly();
	const remoteClient = useRemoteClientContext();
	return roomReadOnly || (remoteClient.remote && remoteClient.capability !== "full");
}

type TopicGroup = { section: MemoryEntriesTopicGroup["section"]; title: string; entries: EntryCard[] };

export function groupByTopic(entries: EntryCard[], order: { section: MemoryEntriesTopicGroup["section"]; title: string }[], first: (entry: EntryCard) => boolean = noteIsHers): TopicGroup[] {
	const groups = new Map<string, TopicGroup>();
	for (const topic of order) {
		if (!groups.has(topic.title)) groups.set(topic.title, { section: topic.section, title: topic.title, entries: [] });
	}
	for (const entry of entries) {
		let group = groups.get(entry.topic);
		if (!group) {
			group = { section: entry.section, title: entry.topic, entries: [] };
			groups.set(entry.topic, group);
		}
		group.entries.push(entry);
	}
	// Hers first, each part in the memory's order (the sort keeps equal notes where they were).
	for (const group of groups.values()) group.entries.sort((a, b) => Number(first(b)) - Number(first(a)));
	return [...groups.values()].filter((group) => group.entries.length > 0);
}

/** The search box reads what a person can see: the note's words and its topic. */
export function matchesQuery(entry: EntryCard, query: string): boolean {
	const needle = query.trim().toLowerCase();
	if (!needle) return true;
	return forYou(noteInWords(entry.text), typedByHand(entry)).toLowerCase().includes(needle) || noteInWords(entry.text).toLowerCase().includes(needle) || memoryTopicName(entry.topic).toLowerCase().includes(needle);
}

/** Words with each match of the search marked, ignoring case. */
function Marked({ text, query }: { text: string; query: string }) {
	const needle = query.trim();
	if (!needle) return <>{text}</>;
	const lower = text.toLowerCase();
	const find = needle.toLowerCase();
	const parts: ReactNode[] = [];
	let from = 0;
	for (let at = lower.indexOf(find); at !== -1; at = lower.indexOf(find, from)) {
		if (at > from) parts.push(text.slice(from, at));
		parts.push(<mark key={at}>{text.slice(at, at + needle.length)}</mark>);
		from = at + needle.length;
	}
	if (from < text.length) parts.push(text.slice(from));
	return <>{parts}</>;
}

/** The notes as the server has them, kept together: read once and after each lost answer. */
export interface NotesRead {
	entries: EntryCard[];
	order: { section: MemoryEntriesTopicGroup["section"]; title: string }[];
	summaries: SavedSummary[];
}

export function notesReadOf(response: { topics: MemoryEntriesTopicGroup[]; summaries?: SavedSummary[] }): NotesRead {
	return { summaries: response.summaries ?? [], entries: response.topics.flatMap((topic) => topic.entries).filter((entry) => !isScaffoldText(entry.text)), order: response.topics.map((topic) => ({ section: topic.section, title: topic.title })) };
}

/** What one Undo or Redo click names: one note's change in one save, or with no note the whole save; `key` is the row its answer is shown under. */
interface UndoTarget {
	key: string;
	saveId: string;
	note?: string;
}

/**
 * An Undo's refusal in words. A note changed since names the later change at the moment History shows for it, on
 * this screen's clock; every other refusal is shown as the server wrote it.
 */
export function undoRefusalWords(error: unknown): string {
	const later = error instanceof ApiRequestError && error.code === "memory_undo_changed_since" ? laterChangeOf(error.details) : null;
	return later ? said(changedAgainSentence(fmtMemoryMoment(Date.parse(later.laterAt)), later.laterDeletedForGood === true)) : (error as Error).message;
}

/**
 * The Memory tab's Changes: every change to this room's memory, one row per
 * note changed, newest first under day heads, a page at a time. Each row has
 * its own Undo; an undone one reads "Undone", with Redo through the same undo
 * route. All or Removed, and the search, are asked of the server. A refused
 * Undo is shown under its row, in the words undoRefusalWords gives it.
 */
/**
 * A row's words. A delete or a kept part asked in the chat leads to its line under that answer while the chat shows it
 * (memory-line-links.ts): a press brings the line into view, opened. Elsewhere, its words alone.
 */
function ChangeWords({ words, askedIn, onToLine }: { words: string; askedIn?: string; onToLine?: () => void }) {
	const [, heard] = useState(0);
	useEffect(() => onMemoryLines(() => heard((n) => n + 1)), []);
	if (!askedIn || !memoryLineShown(askedIn)) return <span className="memory-change-words">{words}</span>;
	return <button type="button" className="memory-change-words memory-change-to-line" onClick={() => { onToLine?.(); revealMemoryLine(askedIn); }}>{words}</button>;
}

/** Undo of a delete asked in the chat, as its line there does it: a refusal shows on that line. */
function LineUndo({ askedIn, about, onToLine }: { askedIn: string; about: string; onToLine?: () => void }) {
	const [, heard] = useState(0);
	const [working, setWorking] = useState(false);
	useEffect(() => onMemoryLines(() => heard((n) => n + 1)), []);
	const undo = memoryLineUndo(askedIn);
	if (!undo) return null;
	return <button className="rs-text-btn" type="button" disabled={working} aria-label={`${HISTORY_UNDO_LABEL}: ${about}`} onClick={(event) => {
		const row = event.currentTarget.closest("li");
		setWorking(true);
		void undo().finally(() => {
			setWorking(false);
			if (memoryLineUndo(askedIn)) { onToLine?.(); revealMemoryLine(askedIn); }
			// The button goes with the Undo: the keyboard stays on its row.
			else requestAnimationFrame(() => { if (document.activeElement === document.body) row?.querySelector<HTMLElement>("button")?.focus(); });
		});
	}}>{HISTORY_UNDO_LABEL}</button>;
}

export function RoomMemoryChangesSection({ status, answering, query, at, atCount, onToLine }: { /** Before a row brings its line in the chat into view: a phone closes the panel that covers the chat. */ onToLine?: () => void; status: PersistentAgentStatus; /** As Notes takes it. */ answering?: boolean; /** The words searched for, typed in the panel's head. */ query: string; /** A save to open Changes at (a learn's line's See): its rows in view, with Pin on each note it added. */ at?: string; /** Grows with each See, so one for the same save shows it alone again. */ atCount?: number }) {
	const filter: MemoryChangesFilter = "all";
	// The words the list was asked for: the box asks once typing pauses.
	const [asked, setAsked] = useState("");
	const [events, setEvents] = useState<MemorySaveEvent[] | null>(null);
	const landedGroup = useRef<HTMLElement | null>(null);
	const [next, setNext] = useState<string | null>(null);
	const [loadingOlder, setLoadingOlder] = useState(false);
	const [unavailable, setUnavailable] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	// The answer to the last Undo, shown under the row it was clicked on.
	const [undoProblem, setUndoProblem] = useState<{ key: string; message: string } | null>(null);
	// A refused Undo's line comes into view: under a change low in the list, a phone's screen ends above it.
	const problemRef = useRef<HTMLParagraphElement>(null);
	useEffect(() => {
		problemRef.current?.scrollIntoView({ block: "nearest" });
	}, [undoProblem]);
	const listBox = useRef<HTMLDivElement>(null);
	const [openConversationLine, setOpenConversationLine] = useState(false);
	// The notes a whole save's Undo left as they are, changed again since: "Undone" alone would not be true for them.
	const [undoLeft, setUndoLeft] = useState<{ key: string; notes: MemoryUndoLeftNote[] } | null>(null);
	const [undoingKey, setUndoingKey] = useState<string | null>(null);
	const written = useArchiveWrites(status.id);

	// Which reading of the list is current, and how many saves it shows: a page asked for before the list was read
	// again belongs to the old list and is dropped, and a list read again after an Undo shows every save it showed.
	const listRead = useRef(0);
	const savesShown = useRef(0);
	// Whether this section is still open on this room: a lost Undo is sent again only while it is.
	const openOn = useRef<string | null>(status.id);
	useEffect(() => {
		openOn.current = status.id;
		return () => { openOn.current = null; };
	}, [status.id]);

	useEffect(() => {
		const timer = window.setTimeout(() => setAsked(query.trim()), CHANGES_SEARCH_WAIT_MS);
		return () => window.clearTimeout(timer);
	}, [query]);

	// The filter and the words of the list shown now: a list read again after an Undo asks for them, even when the
	// person moved to another filter or search while the Undo was on its way.
	const ask = useRef({ filter, q: asked });
	ask.current = { filter, q: asked };
	const page = (before?: string) => fetchMemoryHistory(status.id, before, ask.current);

	function showPages(history: MemorySaveEvent[], after: string | null): void {
		listRead.current += 1;
		savesShown.current = history.length;
		setEvents(history);
		setNext(after);
	}

	/**
	 * The list read again from its newest change, down to every save it showed: saves only join at the top, so it
	 * reads on until it holds more than it showed. Dropped when the list was read again meanwhile.
	 */
	async function readAgain(): Promise<void> {
		const reading = listRead.current;
		const shown = savesShown.current;
		const first = await askUntilAnswered(() => page());
		const history = [...(first.history ?? [])];
		let after = first.next ?? null;
		while (after && history.length <= shown && reading === listRead.current) {
			const cursor = after;
			const more = await askUntilAnswered(() => page(cursor));
			history.push(...(more.history ?? []));
			after = more.next ?? null;
		}
		if (reading === listRead.current) showPages(history, after);
	}

	const lastAt = useRef({ at, atCount });
	const lastWritten = useRef(written);
	// An Undo here has read the list again itself: the word it then gives the page's other screens asks for no second read.
	const ownWrite = useRef(false);
	useEffect(() => {
		let cancelled = false;
		// Another See while the list is up, of this save too: it changes in place, and is read again only when it doesn't
		// hold that save yet.
		const again = lastAt.current.at !== at || lastAt.current.atCount !== atCount;
		lastAt.current = { at, atCount };
		if (again) setAsked("");
		if (again && lastWritten.current === written && at && events?.some((event) => event.saveId === at)) return;
		if (ownWrite.current && lastWritten.current !== written) {
			ownWrite.current = false;
			lastWritten.current = written;
			return;
		}
		listRead.current += 1;
		// A change made here reads the list again in place, so a note just pinned keeps saying so.
		if (!again && lastWritten.current === written) setEvents(null);
		// Read again in place it goes down as far as it showed: the older changes she opened stay.
		const keeps = !again && lastWritten.current !== written ? savesShown.current : 0;
		lastWritten.current = written;
		setNext(null);
		setUnavailable(false);
		setLoadError(null);
		setUndoProblem(null);
		page()
			.then(async (response) => {
				if (cancelled) return;
				const history = [...(response.history ?? [])];
				let after = response.next ?? null;
				// See names a save newer changes pushed further back: read on until the list holds it or the changes end. Only
				// the whole list, unsearched, is sure to hold it. A later page that can't be read leaves the list as far as it got.
				try {
					while (after && history.length < keeps) {
						const more = await page(after);
						if (cancelled) return;
						history.push(...(more.history ?? []));
						after = more.next ?? null;
					}
					while (at && after && ask.current.filter === "all" && !ask.current.q && !history.some((event) => event.saveId === at)) {
						const more = await page(after);
						if (cancelled) return;
						history.push(...(more.history ?? []));
						after = more.next ?? null;
					}
				} catch { /* shown as far as it got */ }
				if (!cancelled) showPages(history, after);
			})
			.catch((e) => {
				if (cancelled) return;
				const message = (e as Error).message;
				if (/\(404\)/.test(message)) setUnavailable(true);
				else setLoadError(readFailed(e));
			});
		return () => { cancelled = true; };
		// `page` reads the filter and the words asked, both listed here; a write in the archive is a change of its own.
	}, [status.id, filter, asked, written, at, atCount]);

	const groups = useMemo(() => changeGroups(events ?? []), [events]);
	// A line in the chat leads to its save: its group comes into view, marked for a moment, once the list holds it.
	const landed = at !== undefined && groups.some((group) => group.saveIds.has(at)) ? `${at} ${atCount}` : null;
	useEffect(() => {
		if (landed) landedGroup.current?.scrollIntoView({ block: "center" });
	}, [landed]);
	// A device let in to look only is refused every Undo, so it is offered none, nor is a reader of the room.
	const viewOnly = useMemoryViewOnly();
	const off = answering ?? memoryEditingBlocked(status) ? OFF_WHILE_ANSWERING : undefined;

	async function showOlder(): Promise<void> {
		if (!next || loadingOlder) return;
		const reading = listRead.current;
		setLoadingOlder(true);
		try {
			const response = await page(next);
			if (reading !== listRead.current) return;
			savesShown.current += (response.history ?? []).length;
			setEvents((current) => [...(current ?? []), ...(response.history ?? [])]);
			setNext(response.next ?? null);
		} catch (e) {
			if (reading === listRead.current) setLoadError(readFailed(e));
		} finally {
			setLoadingOlder(false);
		}
	}

	const keyboardAfter = useRef<{ key: string; pressed: Element | null; theirs: boolean } | null>(null);

	async function undo(target: UndoTarget): Promise<void> {
		if (undoingKey) return;
		const after = { key: target.key, pressed: document.activeElement, theirs: false };
		// While a slow Undo is on its way window-focus.ts gives the keyboard a place: only a press or a key makes it the person's own.
		const moved = () => { after.theirs = true; };
		document.addEventListener("pointerdown", moved, true);
		document.addEventListener("keydown", moved, true);
		// One id for this click: the same Undo sent again finds its first answer.
		const requestId = newRequestId();
		setUndoingKey(target.key);
		setUndoProblem(null);
		setOpenConversationLine(false);
		setUndoLeft(null);
		const send = () => undoMemorySave(status.id, target.saveId, { ...(target.note ? { note: target.note } : {}), requestId });
		try {
			let undone: MemoryUndoResponse;
			try {
				undone = await send();
			} catch (e) {
				const room = status.id;
				// Lost after the section closed: nothing is sent again from a window that is gone.
				if (!saveAnswerLost(e) || openOn.current !== room) throw e;
				// The answer was lost: the line says so, and the same Undo, sent again with this click's id until the
				// server answers, gives the first answer if it landed and undoes nothing twice.
				setUndoProblem({ key: target.key, message: SAVE_ANSWER_LOST_SENTENCE });
				undone = await askUntilAnswered(send, { stopped: () => openOn.current !== room });
				setUndoProblem(null);
			}
			setOpenConversationLine(undone.openConversationKeepsMemory === true);
			setUndoLeft(undone.left?.length ? { key: target.key, notes: undone.left } : null);
			ownWrite.current = await readAgain().then(() => true, (error) => { setLoadError((error as Error).message); return false; });
			// The panel's notes and the chat's learned lines say what it left at once, also where this page's live connection is down.
			memoryChangedElsewhere(status.id);
		} catch (e) {
			setUndoProblem({ key: target.key, message: undoRefusalWords(e) });
		} finally {
			document.removeEventListener("pointerdown", moved, true);
			document.removeEventListener("keydown", moved, true);
			keyboardAfter.current = after;
			setUndoingKey(null);
		}
	}

	/**
	 * Undo becomes Redo under the keyboard, or goes with its row: the keyboard goes to what the row offers now, else to the
	 * next row's, else to the list, never to nothing. A place she went to meanwhile is hers.
	 */
	useEffect(() => {
		const after = keyboardAfter.current;
		// Only once the row's buttons can be pressed again: on a slow computer a frame comes before that, and the keyboard then left the row.
		if (undoingKey !== null || !after) return;
		keyboardAfter.current = null;
		const now = document.activeElement;
		if (after.theirs && now !== null && now !== document.body && now !== after.pressed) return;
		const box = listBox.current;
		const row = box?.querySelector(`[data-change="${CSS.escape(after.key)}"]`);
		(row?.querySelector<HTMLElement>("button:enabled") ?? row?.nextElementSibling?.querySelector<HTMLElement>("button:enabled") ?? box?.querySelector<HTMLElement>(`[data-group="${CSS.escape(after.key)}"] button:enabled`) ?? box)?.focus();
	}, [undoingKey]);

	function undoAnswer(key: string) {
		return undoProblem?.key === key ? <p className="memory-history-line-problem" role="alert" ref={problemRef}>{undoProblem.message}</p> : null;
	}

	const undoButton = (target: UndoTarget, label: string, about?: string) => (
		<button className="rs-text-btn" type="button" disabled={undoingKey !== null} {...off} {...(about ? { "aria-label": `${label}: ${about}` } : {})} onClick={() => void undo(target)}>
			{undoingKey === target.key ? `${label}…` : label}
		</button>
	);

	function rowActions(row: MemoryChangeListRow) {
		const button = (target: UndoTarget, label: string) => undoButton(target, label, row.words);
		if (row.undone) {
			return (
				<>
					<span className="memory-change-undone">{HISTORY_UNDONE_MARK}</span>
					{row.redo && !viewOnly && button({ key: row.key, ...row.redo }, REDO_LABEL)}
				</>
			);
		}
		if (row.undo && !viewOnly) return button({ key: row.key, ...row.undo }, HISTORY_UNDO_LABEL);
		return row.askedIn && !viewOnly ? <LineUndo askedIn={row.askedIn} about={row.words} onToLine={onToLine} /> : null;
	}

	if (unavailable) return null;

	const emptyWords = asked ? changesNoMatchSentence(asked) : CHANGES_EMPTY_SENTENCE;
	let day: string | null = null;
	return (
		<div className="memory-changes" ref={listBox} tabIndex={-1}>
			{loadError && <div className="room-maintenance-error">{loadError}</div>}
			{events === null && !loadError && <p className="memory-tab-line">{CHANGES_LOADING_SENTENCE}</p>}
			{events !== null && groups.length === 0 && <p className="memory-tab-empty">{emptyWords}</p>}
			{groups.map((group) => {
				const head = changesDayHead(group.ts);
				const newDay = head !== day;
				day = head;
				const isLanded = at !== undefined && group.saveIds.has(at);
				// What one answer taught goes back in one press; each note alone has its own.
				const whole = !viewOnly && group.saveIds.size === 1 && group.rows.filter((row) => row.undo && !row.undone).length > 1 ? { key: group.key, saveId: [...group.saveIds][0]! } : null;
				return (
					<Fragment key={group.key}>
						{newDay && <h3 className="memory-change-day">{head}</h3>}
						<section className={`memory-change-group${isLanded ? " is-landed" : ""}`} data-group={group.key} aria-label={`${group.from}, ${head}, ${fmtMemoryTime(group.ts)}`} ref={isLanded ? landedGroup : undefined}>
							<header>
								<span>{group.from}</span><time>{fmtMemoryTime(group.ts)}</time>
								{whole && undoButton(whole, HISTORY_UNDO_ALL_LABEL)}
							</header>
							{undoAnswer(group.key)}
							{undoLeft?.key === group.key && (
								<div className="memory-history-status" role="status">
									<p>{undoLeftSentence(undoLeft.notes.length)}</p>
									<ul>{undoLeftLines(undoLeft.notes).map((words, place) => <li key={place}>{words}</li>)}</ul>
								</div>
							)}
							<ul className="memory-change-rows">
								{group.rows.map((row) => {
									// Nearly every change is a new note: only what is something else says so.
									const act = row.said && row.said.act !== t("Added") ? row.said.act : null;
									return (
										<li className={`memory-change${row.undone ? " memory-change-undone-row" : ""}`} key={row.key} data-change={row.key}>
											<div className="memory-change-line">
												<div className="memory-change-said">
													<ChangeWords words={row.said?.note ?? row.words} askedIn={row.askedIn} onToLine={onToLine} />
													{row.said?.was && <span className="memory-change-was">{row.said.was}</span>}
													{act && <span className="memory-change-act">{act}</span>}
												</div>
												<span className="memory-change-acts">{rowActions(row)}</span>
											</div>
											{undoAnswer(row.key)}
										</li>
									);
								})}
							</ul>
						</section>
					</Fragment>
				);
			})}
			{next && (
				<button className="rs-btn rs-btn-quiet rs-btn-sm" type="button" disabled={loadingOlder} onClick={() => void showOlder()}>
					{loadingOlder ? "Reading…" : HISTORY_OLDER_LABEL}
				</button>
			)}
			{openConversationLine && <p className="memory-history-status" role="status">{OPEN_CONVERSATION_KEEPS_MEMORY_SENTENCE}</p>}
		</div>
	);
}

/** Changes that belong together: what one answer taught, or what the person changed in one go. */
interface ChangeGroup { key: string; ts: number; from: string; saveIds: Set<string>; rows: MemoryChangeListRow[] }

/** Changes made by hand this close together stand as one: each is a save of its own. */
const ONE_GO_MS = 10 * 60_000;

function changeGroups(events: readonly MemorySaveEvent[]): ChangeGroup[] {
	const groups: Array<ChangeGroup & { byHand: boolean; last: number }> = [];
	const saves = new Map(events.flatMap((event) => (event.saveId ? [[event.saveId, event] as const] : [])));
	for (const row of memoryChangeListRows(events)) {
		const event = row.saveId ? saves.get(row.saveId) : undefined;
		const byHand = event?.kind === "user_edit" && event.operation !== "import" && event.operation !== "put_right" && event.operation !== "nothing_said";
		const before = groups.at(-1);
		const same = before && ((row.saveId !== null && before.saveIds.has(row.saveId)) || (byHand && before.byHand && before.last - row.ts < ONE_GO_MS && changesDayHead(before.ts) === changesDayHead(row.ts)));
		if (same) {
			before.rows.push(row);
			before.last = row.ts;
			if (row.saveId) before.saveIds.add(row.saveId);
		} else groups.push({ key: `group ${row.key}`, ts: row.ts, last: row.ts, byHand, from: changeCameFrom(event), saveIds: new Set(row.saveId ? [row.saveId] : []), rows: [row] });
	}
	return groups;
}

/** A one-point note's own dash: the list draws the note without it, so its editor does too. */
export const notePoint = (text: string): string => (text.includes("\n") ? "" : /^[-*]\s+/.exec(text)?.[0] ?? "");

/** Whether the person wrote these words into the list themselves: they stand as typed. A note they changed reads like the others. */
export const typedByHand = (note: Pick<EntryCard, "origin" | "edited">): boolean => note.origin === "you" && note.edited !== true;
/** A note's words as its field opens with them: without its dash and Markdown's marks, as the row shows them. */
export const fieldWords = (text: string, typed = false): string => forYou(text.slice(notePoint(text).length).split("\n").map(withoutMarks).join("\n"), typed);
/** The field's words as they are kept: left as they opened, the note keeps its own, marks, name, days and all. */
export const keptWords = (text: string, words: string, typed = false): string => (words.trim() === fieldWords(text, typed).trim() ? text.slice(notePoint(text).length) : fromYou(text.slice(notePoint(text).length), words, typed));

/** Why a list could not be read. Where no answer came, or none that says why, the panel says it in its own words. */
export const readFailed = (error: unknown): string => (failedUnsaid(error) ? "Memory can't be shown right now." : (error as Error).message);

/** A note: its lines as the person reads them (notes-to-you.ts), its points as a list, with the search's matches marked. `typed`: exactly as written. */
export function NoteText({ text, query = "", typed = false }: { text: string; query?: string; typed?: boolean }) {
	useNamesInNotes();
	return (
		<div className="memory-entry-text">
			{noteBlocks(forYou(text, typed)).map((block, index) => "points" in block
				? <ul key={index}>{block.points.map((line, point) => <li key={point}><Marked text={line} query={query} /></li>)}</ul>
				: "gap" in block ? <div key={index} className="memory-entry-gap" aria-hidden="true" /> : <p key={index}><Marked text={block.line} query={query} /></p>)}
		</div>
	);
}

/** An id for one note being added, sent with each Save of it; also the key of a send an edition adds to the room. */
export function newRequestId(): string {
	return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `add-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
