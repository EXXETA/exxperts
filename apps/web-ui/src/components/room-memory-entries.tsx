// The room's memory, note by note. Everything here is a direct write: no
// model, no draft, no approval. Each action is one request and the answer
// carries the limit the server recomputed. While the room is answering, what
// would change its memory stays in its place, off, because the server refuses
// those writes too.
//
// Changes, in the Memory tab's History: every change to the memory, one row per
// note changed, newest first, each with its own Undo. The search runs on the
// server, so a match many pages down is found. The notes, and the archive at
// their end, are in memory-notes.tsx.

import { memoryLineShown, onMemoryLines, revealMemoryLine } from "../memory-line-links";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { EntryCard, MemoryEntriesTopicGroup, MemoryUndoResponse, PersistentAgentStatus, SavedSummary } from "../types";
import { fetchMemoryHistory, onMemoryChanged, undoMemorySave, type MemoryChangesFilter } from "../memory-entries-api";
import { MEMORY_EDIT_BLOCKED_SENTENCE, noteBlocks, OPEN_CONVERSATION_KEEPS_MEMORY_SENTENCE } from "../memory-v2-copy";
import { askUntilAnswered, SAVE_ANSWER_LOST_SENTENCE, saveAnswerLost } from "../memory-save-answer";
import { changedAgainSentence, laterChangeOf } from "../../../web-server/src/memory-undo-refusal";
import { ApiRequestError } from "../api";
import { useRoomReadOnly } from "../room-read-only";
import { useRemoteClientContext } from "../remote-client-context";
import {
	CHANGES_EMPTY_SENTENCE,
	CHANGES_LOADING_SENTENCE,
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

/** The topics first, then the open items, in one list: the order memory itself is written. */
export const SECTION_ORDER: MemoryEntriesTopicGroup["section"][] = ["Active Items", "Deep Memory"];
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
	return entry.text.toLowerCase().includes(needle) || memoryTopicName(entry.topic).toLowerCase().includes(needle);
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
	return { summaries: response.summaries ?? [], entries: response.topics.flatMap((topic) => topic.entries), order: response.topics.map((topic) => ({ section: topic.section, title: topic.title })) };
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
	return later ? changedAgainSentence(fmtMemoryMoment(Date.parse(later.laterAt)), later.laterDeletedForGood === true) : (error as Error).message;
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

export function RoomMemoryChangesSection({ status, answering, query, at, atCount, onToLine }: { /** Before a row brings its line in the chat into view: a phone closes the panel that covers the chat. */ onToLine?: () => void; status: PersistentAgentStatus; /** As Notes takes it. */ answering?: boolean; /** The words searched for, typed in the panel's head. */ query: string; /** A save to open Changes at (a learn's line's See): its rows in view, with Pin on each note it added. */ at?: string; /** Grows with each See, so one for the same save shows it alone again. */ atCount?: number }) {
	const filter: MemoryChangesFilter = "all";
	// The words the list was asked for: the box asks once typing pauses.
	const [asked, setAsked] = useState("");
	const [events, setEvents] = useState<MemorySaveEvent[] | null>(null);
	const landedRow = useRef<HTMLLIElement | null>(null);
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
	const [openConversationLine, setOpenConversationLine] = useState(false);
	// The notes a whole save's Undo left as they are, changed again since: "Undone" alone would not be true for them.
	const [undoLeft, setUndoLeft] = useState<MemoryUndoLeftNote[]>([]);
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

	const [seeAll, setSeeAll] = useState(false);
	const lastAt = useRef({ at, atCount });
	const lastWritten = useRef(written);
	useEffect(() => {
		let cancelled = false;
		// Another See while the list is up, of this save too: it changes in place, and is read again only when it doesn't
		// hold that save yet.
		const again = lastAt.current.at !== at || lastAt.current.atCount !== atCount;
		lastAt.current = { at, atCount };
		if (again) { setSeeAll(false); setAsked(""); }
		if (again && lastWritten.current === written && at && events?.some((event) => event.saveId === at)) return;
		listRead.current += 1;
		// A change made here reads the list again in place, so a note just pinned keeps saying so.
		if (!again && lastWritten.current === written) setEvents(null);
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

	const rows = useMemo(() => memoryChangeListRows(events ?? []), [events]);
	const landedKeys = at ? new Set(rows.filter((row) => row.saveId === at).map((row) => row.key)) : null;
	// See shows its save alone, as "what the room learned then"; Show all changes is the way to the rest.
	const alone = !seeAll && landedKeys !== null && landedKeys.size > 0 ? notesFirst(rows.filter((row) => landedKeys.has(row.key))) : null;
	const firstLanded = landedKeys ? rows.find((row) => landedKeys.has(row.key))?.key ?? null : null;
	// See lands on its save once the list holds it.
	useEffect(() => {
		if (firstLanded && seeAll) landedRow.current?.scrollIntoView({ block: "center" });
	}, [firstLanded, seeAll]);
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

	async function undo(target: UndoTarget): Promise<void> {
		if (undoingKey) return;
		// One id for this click: the same Undo sent again finds its first answer.
		const requestId = newRequestId();
		setUndoingKey(target.key);
		setUndoProblem(null);
		setOpenConversationLine(false);
		setUndoLeft([]);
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
			setUndoLeft(undone.left ?? []);
			await readAgain().catch((error) => setLoadError((error as Error).message));
		} catch (e) {
			setUndoProblem({ key: target.key, message: undoRefusalWords(e) });
		} finally {
			setUndoingKey(null);
		}
	}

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
		return row.undo && !viewOnly ? button({ key: row.key, ...row.undo }, HISTORY_UNDO_LABEL) : null;
	}

	if (unavailable) return null;

	const emptyWords = asked ? changesNoMatchSentence(asked) : CHANGES_EMPTY_SENTENCE;
	// A save shown alone is taken back whole from its head, as one click took back a learn in the chat.
	const allKey = `all ${at}`;
	const undoAll = alone && at && !viewOnly && alone.some((row) => row.undo && !row.undone) ? undoButton({ key: allKey, saveId: at }, HISTORY_UNDO_ALL_LABEL) : null;
	let day: string | null = null;
	return (
		<div className="memory-changes">
			{alone && <div className="memory-see-head"><span>{`${changesDayHead(alone[0]!.ts)}, ${fmtMemoryTime(alone[0]!.ts)}`}</span><span className="memory-see-acts">{undoAll}<button type="button" className="rs-text-btn" onClick={() => setSeeAll(true)}>Show all changes</button></span></div>}
			{alone && undoAnswer(allKey)}
			{alone && undoLeft.length > 0 && (
				<div className="memory-history-status" role="status">
					<p>{undoLeftSentence(undoLeft.length)}</p>
					<ul>{undoLeftLines(undoLeft).map((said, place) => <li key={place}>{said}</li>)}</ul>
				</div>
			)}
			{loadError && <div className="room-maintenance-error">{loadError}</div>}
			{events === null && !loadError && <p className="memory-tab-line">{CHANGES_LOADING_SENTENCE}</p>}
			{events !== null && rows.length === 0 && <p className="memory-tab-empty">{emptyWords}</p>}
			<ul className="memory-change-rows">
				{(alone ?? rows).map((row) => {
					const head = changesDayHead(row.ts);
					const newDay = head !== day;
					day = head;
					return (
						<li className={`memory-change${row.undone ? " memory-change-undone-row" : ""}`} key={row.key} ref={row.key === firstLanded ? landedRow : undefined}>
							{newDay && !alone && <p className="memory-change-day">{head}</p>}
							<div className="memory-change-line">
								<div className="memory-change-said">
									<ChangeWords words={row.said?.note ?? row.words} askedIn={row.askedIn} onToLine={onToLine} />
									{row.said?.was && <span className="memory-change-was">{row.said.was}</span>}
									<span className="memory-change-time">{[row.said?.act, alone ? "" : fmtMemoryTime(row.ts)].filter(Boolean).join(" · ")}</span>
								</div>
								<span className="memory-change-acts">{rowActions(row)}</span>
							</div>
							{undoAnswer(row.key)}
						</li>
					);
				})}
			</ul>
			{next && (
				<button className="rs-btn rs-btn-quiet rs-btn-sm" type="button" disabled={loadingOlder} onClick={() => void showOlder()}>
					{loadingOlder ? "Reading…" : HISTORY_OLDER_LABEL}
				</button>
			)}
			{openConversationLine && <p className="memory-history-status" role="status">{OPEN_CONVERSATION_KEEPS_MEMORY_SENTENCE}</p>}
		</div>
	);
}

/** A save's rows as See shows them: the notes, without a row for each conversation they came from. */
function notesFirst(rows: readonly MemoryChangeListRow[]): readonly MemoryChangeListRow[] {
	const notes = rows.filter((row) => row.said !== null);
	return notes.length > 0 ? notes : rows;
}

/** A one-point note's own dash: the list draws the note without it, so its editor does too. */
export const notePoint = (text: string): string => (text.includes("\n") ? "" : /^[-*]\s+/.exec(text)?.[0] ?? "");

/** Why a list could not be read. Where no answer came, the browser's own words say nothing to a person. */
export const readFailed = (error: unknown): string => (error instanceof TypeError ? "Memory can't be shown right now." : (error as Error).message);

/** A note: its lines as written, its points as a list, with the search's matches marked. */
export function NoteText({ text, query = "" }: { text: string; query?: string }) {
	return (
		<div className="memory-entry-text">
			{noteBlocks(text).map((block, index) => "points" in block
				? <ul key={index}>{block.points.map((line, point) => <li key={point}><Marked text={line} query={query} /></li>)}</ul>
				: "gap" in block ? <div key={index} className="memory-entry-gap" aria-hidden="true" /> : <p key={index}><Marked text={block.line} query={query} /></p>)}
		</div>
	);
}

/** An id for one note being added, sent with each Save of it; also the key of a send an edition adds to the room. */
export function newRequestId(): string {
	return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `add-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
