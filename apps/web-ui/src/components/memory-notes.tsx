// The Memory panel's notes, worked on where they stand: the open items, then the
// notes under what they are about, all in sight (how they are set out: memory-notes-page.tsx). A note the room learned just now
// stands in its place, marked as new, with Undo under it once opened. A click on a note opens it
// for typing right there, and moves nothing below it; where it came from and what can be done with it are in
// its ⋯, for a finger under it. What is typed saves itself, also while the room answers, and an Undo stands beside
// it for a while; Ctrl+Z takes back the newest change. Only a delete for good
// waits for the answer to end, and says so when pressed.

import { EmptyPlace } from "./empty-place";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { apiErrorCode, failedUnsaid } from "../api";
import { noConnectionNow, useNoConnection } from "../phone/connection";
import { keepNotes, notesKept } from "../phone/kept-notes";
import { changedMeanwhile, createMemoryEntry, deleteMemoryEntry, deleteNotesForGood, fetchMemoryArchive, fetchMemoryEntries, fetchNoteMessage, restoreMemoryEntry, updateMemoryEntry } from "../memory-entries-api";
import { jumpTo } from "../finder-jump";
import { holdRoomNotes, roomNotesTurn } from "../room-notes-now";
import { askUntilAnswered, noteLimitLine, sameNoteWords, saveAnswerLost } from "../memory-save-answer";
import { isScaffoldText } from "../../../web-server/src/memory-shown-words";
import { MEMORY_NOTE_MAX_CHARS } from "../../../web-server/src/memory-typed-text";
import { archivedNoteTitle, archiveRunLine, fmtMemoryMoment, FORGET_NOTE_LABEL, memoryTopicName, noteOriginTitle, notesNoMatchSentence, NOTES_SEARCH_PLACEHOLDER, oneLineWords, moveProgressSentence, SAVED_SUMMARIES_HEAD, summarySavedLine, ARCHIVED_NOTES_LABEL, BRING_BACK_LABEL, archiveDeleteCopy, archiveRowMeta, ARCHIVE_DELETE_WAITS_LINE, ARCHIVE_PRESS_FAILED_LINE, ARCHIVE_READ_FAILED_LINE, DISAGREES_WITH_PINNED } from "../memory-surface-copy";
import { archivedEntryRestorable, MEMORY_EDIT_BLOCKED_SENTENCE } from "../memory-v2-copy";
import * as say from "../memory-panel-words";
import { earlierVersions, isLearn, learnedNotesOf, type LearnedNote, takeBack, takeBackNewest, recentAsItOpens, useRecentChanges, useSave } from "../memory-take-back";
import type { LearnedPlace } from "./learned-line";
import { onMemoryChanged, onMemoryWritten } from "../memory-entries-api";
import { dropKept, keepAhead, useKeptState } from "./kept-state";
import { learnedLineKey, memoryLineShown, onMemoryLines, revealMemoryLine } from "../memory-line-links";
import { addAnswered, addConfirmed, addRefused, addSent, type AddDraft, changeRefused, clearProblem, type DraftPlace, dropWords, keepWords, leaveAdd, memoryDrafts, type NoteDraft, noteSending, typeAdd, useMemoryDrafts, wordsConfirmed, wordsOver } from "../memory-drafts-store";
import type { ArchivedEntryCard, EntryCard, MemoryMoveProgress, PersistentAgentStatus } from "../types";
import { usePanelCounts } from "../room-panel-counts";
import { useRemoteClientContext } from "../remote-client-context";
import { showOpenedMenu } from "./attachments-panel";
import { ForgottenNoteRow } from "./forgotten-note-row";
import { CopiedNoteLine } from "./new-room-from-room";
import { NotFollowed, WaysLead } from "./ways-of-working";
import { saysMoreThan, useAllRoomsLines, useAllRoomsText } from "../all-rooms-text";
import { AllRoomsGroup } from "./memory-all-rooms";
import { SettingsPlace } from "./settings-words";
import { isWaysTopic } from "../../../web-server/src/ways-of-working";
import { BringBackIcon, CheckIcon, ChevronDownIcon, ClockIcon, NoteIcon, PencilIcon, PinIcon, PlusIcon, SearchIcon, TrashIcon, UndoIcon } from "./icons";
import { fieldWords, groupByTopic, keptWords, matchesQuery, memoryEditingBlocked, newRequestId, notePoint, type NotesRead, notesReadOf, NoteText, readFailed, typedByHand, undoRefusalWords, useArchiveWrites, useMemoryViewOnly } from "./room-memory-entries";
import { FieldMicrophone } from "./voice-field";
import { type NoteDo, NoteMore } from "./memory-more";
import { narrowMedia } from "../desktop/narrow-window";
import { isAboutTopic } from "../../../web-server/src/about-the-person";
import { UnreadLine } from "./unread-line";
import { asItCame, plural, t } from "../words";

const OPEN_ITEMS_TOPIC = say.ITEMS_TOPIC;
const isOpenItems = say.isItems;
const NOT_SAVED = "That wasn't saved. Try again.";
const CHANGED_MEANWHILE = "Your words weren't saved: this note changed meanwhile. Open it to use them.";
const GONE_MEANWHILE = "Your words weren't saved: this note is no longer here.";
/** How long the way back stands beside a change. Ctrl+Z and All changes hold it after that. */
const GONE_MS = 10_000;
/** Learns this close together are one answer's: they stand in the Just learned card together. */
const SAME_ANSWER_MS = 90_000;
/** The last answer's learn stands on top again for this long, also after a reload. */
const STILL_NEW_MS = 30 * 60_000;
/** With no visit kept in this browser, what the room learned in these last hours is new. */
const NEW_AT_FIRST_MS = 12 * 60 * 60_000;
/** Typed words are saved this long after the last key. Shorter, and every pause for a thought would be a change of its own in All changes. */
const SAVES_AFTER_MS = 1500;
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

/** Whether the person pressed a key or the pointer since this was called. */
function pressesSince(): () => boolean {
	let pressed = false;
	const press = () => { pressed = true; };
	for (const kind of ["pointerdown", "keydown"]) document.addEventListener(kind, press, { capture: true, once: true });
	return () => pressed;
}

/** A text field as tall as its words. */
export function WordsField({ value, onChange, at, ...rest }: { value: string; onChange: (value: string) => void; /** Where the cursor starts; its end without it. */ at?: number } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange">) {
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
const GENERAL = { name: say.NO_TOPIC, isNew: false };

/**
 * The line a note is typed into: at the top, or under one topic. Its words, the topic picked and whether they were
 * saved are kept outside the panel (memory-drafts-store.ts), so closing it loses none.
 */
function AddLine({ topic: fixed, topics, draft, onType, onAdd, onClear, onLeave, hidden, focus }: { /** Opened by a press on Add: it takes the keyboard. */ focus?: boolean; /** The topic it adds to; without it, the room's pick or the one chosen here. */ topic?: string; topics: string[]; draft: AddDraft | undefined; onType: (change: Partial<Pick<AddDraft, "words" | "topic">>) => void; /** `goesOn`: sent with Enter, not with Save. */ onAdd: (goesOn: boolean) => void; /** Cancel: her words go. */ onClear: () => void; /** The line closes. Escape does no more than that: her words are in it again when it opens. */ onLeave?: () => void; /** Out of view while a search runs, its words kept for when it ends. */ hidden?: boolean }) {
	const text = draft?.words ?? "";
	const topic = draft?.topic ?? GENERAL;
	const item = isOpenItems(fixed ?? topic.name);
	const busy = (draft?.sending ?? 0) > 0;
	const line = useRef<HTMLDivElement>(null);
	const limit = noteLimitLine(text, MEMORY_NOTE_MAX_CHARS);
	const ready = text.trim() !== "" && limit.canSave && !busy;
	const add = (goesOn: boolean) => { if (ready) onAdd(goesOn); };
	const leave = () => { onClear(); onLeave?.(); };
	return (
		<div ref={line} className={`note-add${text ? " has-words" : ""}`} hidden={hidden} onBlur={(event) => { if (!text.trim() && !event.currentTarget.contains(event.relatedTarget)) afterPress(() => { if (!line.current?.contains(document.activeElement)) onLeave?.(); }); }}>
			<label>
				{item && <i className="memory-note-tick" aria-hidden="true" />}
				<WordsField value={text} onChange={(words) => onType({ words })} autoFocus={focus} placeholder={item ? say.ITEM_PLACEHOLDER : say.NOTE_PLACEHOLDER} aria-label={fixed === undefined ? "Add a note or something to do" : item ? "Add something to do" : `Add a note to ${memoryTopicName(fixed)}`} onKeyDown={(event: KeyboardEvent) => {
					if (event.key === "Enter" && !event.nativeEvent.isComposing && (!event.shiftKey || !text.trim())) { event.preventDefault(); add(true); }
					if (event.key === "Escape") { event.stopPropagation(); onLeave?.(); }
				}} />
				<FieldMicrophone />
			</label>
			{(text.trim() || fixed === undefined) && (
				<div className="note-foot">
					{fixed === undefined && <TopicPick topic={topic.name} topics={topics} onPick={(name, isNew) => { if (name !== null) onType({ topic: { name, isNew } }); line.current?.querySelector("textarea")?.focus(); }} />}
					<span className="note-foot-said" role="status">{draft?.problem ?? (text.trim() ? limit.line : null)}</span>
					<span className="note-foot-ends">
						<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" onClick={leave}>Cancel</button>
						<button type="button" className="rs-btn rs-btn-primary rs-btn-sm" disabled={!ready} onClick={() => add(false)}>{busy ? "Saving…" : "Save"}</button>
					</span>
				</div>
			)}
		</div>
	);
}

/**
 * Runs once the press under way has landed. A line that closes as the pointer goes down moves what is below it, and
 * the press would land beside what she aimed at.
 */
let pressing = false;
/** Whether the last thing done was a key, not a press. */
let byKeys = false;
if (typeof document !== "undefined") {
	document.addEventListener("pointerdown", () => { pressing = true; byKeys = false; }, true);
	document.addEventListener("keydown", () => { byKeys = true; }, true);
	for (const end of ["pointerup", "pointercancel"]) document.addEventListener(end, () => { pressing = false; }, true);
}
function afterPress(work: () => void): void {
	if (!pressing) return work();
	const done = () => {
		document.removeEventListener("pointerup", done, true);
		document.removeEventListener("pointercancel", done, true);
		// The click follows the pointer's way up.
		window.setTimeout(work, 0);
	};
	document.addEventListener("pointerup", done, true);
	document.addEventListener("pointercancel", done, true);
}

/** The cursor's place in a note's words, for a click on them. */
function placeClicked(event: React.MouseEvent, kept: string): number | undefined {
	const range = (document as any).caretRangeFromPoint?.(event.clientX, event.clientY) as Range | undefined;
	const words = (event.target as Element).closest(".memory-entry-text");
	// Only where the words show as the field has them.
	return range && words && words.textContent === range.startContainer.textContent && words.textContent === kept ? range.startOffset : undefined;
}

// How far this browser has seen each room's learning, as the newest learn's moment: what came since is on top next time.
const SEEN = "exxperts.memory-seen.";
function readSeen(room: string): number | null {
	try {
		const kept = Number(localStorage.getItem(SEEN + room));
		return Number.isFinite(kept) && kept > 0 ? kept : null;
	} catch { return null; }
}
function keepSeen(room: string, at: number): void {
	try { if (at > (readSeen(room) ?? 0)) localStorage.setItem(SEEN + room, String(at)); } catch { /* it shows once more */ }
}

/**
 * What the room learned in its last answer, or since the person was last here, newest first; null until read. A learn
 * that comes while they are here is the new one, and what was new before is a note like the others.
 */
function useJustLearned(room: string, shown: boolean, events: ReturnType<typeof useRecentChanges>): LearnedNote[] | null {
	const visit = useRef<{ room: string; since: number; newest: number } | null>(null);
	const learns = events?.filter(isLearn) ?? [];
	const newest = learns[0]?.ts ?? 0;
	if (events !== undefined) {
		const now = visit.current;
		if (now?.room !== room) {
			const seen = readSeen(room) ?? Date.now() - NEW_AT_FIRST_MS;
			const last = newest > Date.now() - STILL_NEW_MS ? newest - SAME_ANSWER_MS : Infinity;
			visit.current = { room, since: Math.min(seen, last), newest };
		} else if (newest > now.newest) {
			visit.current = { room, since: newest - now.newest < SAME_ANSWER_MS ? now.since : now.newest, newest };
		}
	}
	useEffect(() => {
		if (!shown || newest === 0) return;
		// Seen once they leave, not while it still stands in front of them.
		const left = () => { if (document.visibilityState === "hidden") keepSeen(room, newest); };
		document.addEventListener("visibilitychange", left);
		return () => { document.removeEventListener("visibilitychange", left); keepSeen(room, newest); };
	}, [room, shown, newest]);
	const at = visit.current;
	if (events === undefined || at === null) return null;
	const notes = new Map<string, LearnedNote>();
	for (const learn of learns) if (learn.ts > at.since) for (const note of learnedNotesOf(learn).notes) if (!notes.has(note.note)) notes.set(note.note, note);
	return [...notes.values()];
}

const TO_MESSAGE = "Show the message in the chat";
/** Where notes came from and when, in words. They lead to the message the note came from, where the room asked is on screen; an older note's to the line of its learn, while the chat on this page has it. */
function SourceWords({ words, learned, room, note, onGo }: { words: ReactNode; learned: LearnedNote | null; /** The note's room, its chat on this page, and the note, where it can say its message. */ room?: string; note?: string; onGo: () => void }) {
	const [, heard] = useState(0);
	const [problem, setProblem] = useState("");
	useEffect(() => onMemoryLines(() => heard((n) => n + 1)), []);
	if (room && note) {
		const go = async () => {
			setProblem("");
			try {
				const message = await fetchNoteMessage(room, note);
				if (!message) return setProblem("The message isn't in this chat any more.");
				onGo();
				jumpTo({ roomId: room, message, keys: true });
			} catch (error) {
				setProblem((error as Error).message);
			}
		};
		return <><button type="button" className="note-from-link" title={TO_MESSAGE} onClick={() => void go()}>{words}</button>{problem && <span role="status">{` · ${problem}`}</span>}</>;
	}
	const key = learned && learnedLineKey(learned.saveId);
	return key && memoryLineShown(key) ? <button type="button" className="note-from-link" title={TO_MESSAGE} onClick={() => { onGo(); revealMemoryLine(key); }}>{words}</button> : <>{words}</>;
}

/** The learn a note's words lead to; words of the person's own lead nowhere. */
const leadsTo = (entry: EntryCard, learned: LearnedNote | undefined): LearnedNote | null => (learned && entry.origin !== "you" ? learned : null);
const sourceWords = ({ from, when }: { from: string; when: string }): string => (from === say.FROM_BEFORE ? `Saved ${when}` : `${from}, ${when}`);

/** A note's second line: where it came from and when, and what else there is to say of it: pinned, or copied from another room. */
function NoteFrom({ entry, learned, just, room, onGo, shared, done }: { entry: EntryCard; /** The room, where its chat is on this page. */ room?: string; learned?: LearnedNote; /** New: its time, not its day alone. */ just?: boolean; onGo: () => void; shared: boolean; /** What was just done to it, in place of where it came from. */ done?: ReactNode }) {
	const source = say.noteSourceLine(entry, shared, just ? learned?.ts : undefined);
	const parts = [
		<SourceWords key="from" words={source.from === say.FROM_BEFORE ? sourceWords(source) : <>{source.from}<span className="note-from-when">{`, ${source.when}`}</span></>} learned={leadsTo(entry, learned)} {...(room && entry.said ? { room, note: entry.id } : {})} onGo={onGo} />,
		source.kept,
		entry.copied && <CopiedNoteLine key="copied" copied={entry.copied} />,
	].filter(Boolean).flatMap((part, at) => (at === 0 ? [part] : [" · ", part]));
	return <span className={`note-from${entry.copied ? " is-copied" : ""}`} title={noteOriginTitle(entry)}>{done ?? parts}</span>;
}

/** Rows one after the other with the same words over them, so what they share is said once and not on each. */
function runsOf<Row>(rows: readonly Row[], wordsOver: (row: Row) => string): Array<{ words: string; rows: Row[] }> {
	const runs: Array<{ words: string; rows: Row[] }> = [];
	for (const row of rows) {
		const words = wordsOver(row);
		if (runs.at(-1)?.words === words) runs.at(-1)!.rows.push(row);
		else runs.push({ words, rows: [row] });
	}
	return runs;
}

/** The wordings a note had before, read when asked for; using one again is an edit like any other, with its own Undo. */
function EarlierVersions({ room, note, onUse, onClose }: { room: string; note: string; onUse?: (words: string) => void; onClose: () => void }) {
	const [found, setFound] = useState<Awaited<ReturnType<typeof earlierVersions>> | null>(null);
	const [failed, setFailed] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		let live = true;
		box.current?.focus();
		earlierVersions(room, note).then((read) => { if (live) setFound(read); }, () => { if (live) setFailed(true); });
		return () => { live = false; };
	}, [room, note]);
	return (
		<div className="note-earlier" ref={box} tabIndex={-1} role="group" aria-label={say.EARLIER_VERSIONS} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
			<div className="note-earlier-head"><span>{say.EARLIER_VERSIONS}</span><button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" onClick={onClose}>Close</button></div>
			{failed ? <p role="alert">{say.EARLIER_UNREAD}</p> : found?.length === 0 ? <p>{say.NO_EARLIER_VERSIONS}</p> : null}
			{found && found.length > 0 && (
				<ul>
					{found.map((version, at) => (
						<li key={at}>
							<NoteText text={version.words} />
							<div className="note-line"><span className="note-from">{`Until ${fmtMemoryMoment(version.until)}`}</span>{onUse && <button type="button" className="note-act" onClick={() => onUse(version.words)}>{say.USE_AGAIN}</button>}</div>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

/** A note archived or ticked off, still shown with its way back: where it stood, and how tall. */
interface LeftRow { entry: EntryCard; by: "archive" | "tick"; after: ReadonlySet<string>; topicsAfter: ReadonlySet<string>; height?: number }
/** The list with `one` back after the last of those that stood before it, unless the list still holds it. */
function inItsPlace<T>(list: T[], one: T, before: ReadonlySet<string>, keyOf: (each: T) => string): T[] {
	if (list.some((each) => keyOf(each) === keyOf(one))) return list;
	let at = list.length;
	while (at > 0 && !before.has(keyOf(list[at - 1]!))) at -= 1;
	return [...list.slice(0, at), one, ...list.slice(at)];
}

/** One subject of the panel with its notes. `rows`: they stand in rows, never as sentences. `back`: new notes taken back, kept with their way to return. */
interface Part { key: string; name: string; topic?: string; section?: string; entries: EntryCard[]; back: LearnedNote[]; rows?: boolean; before?: ReactNode }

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

/** What a room's archive showed last, for its panel to open with. A change of any memory takes it away: it may hold what is gone. */
const ARCHIVE_KEPT = "archived-notes ";
onMemoryChanged((roomId) => dropKept(`${ARCHIVE_KEPT}${roomId}`));
onMemoryWritten(() => dropKept(ARCHIVE_KEPT));
/** Every page of it, or null once `stopped`. */
async function wholeArchive(room: string, stopped: () => boolean, untilAnswered = false): Promise<ArchivedEntryCard[] | null> {
	const found: ArchivedEntryCard[] = [];
	for (let before: string | undefined, more = true; more;) {
		const ask = () => fetchMemoryArchive(room, before ? { before } : undefined);
		const page = untilAnswered ? await askUntilAnswered(ask, { stopped }) : await ask();
		if (stopped()) return null;
		found.push(...page.entries);
		before = page.next; more = before !== undefined;
	}
	return found;
}
/** For a room about to open (App.tsx, readRoomAhead), with its notes. */
export async function readArchiveAhead(room: string): Promise<void> {
	let changed = false;
	const stops = [onMemoryChanged((roomId) => { changed ||= roomId === room; }), onMemoryWritten(() => { changed = true; })];
	try {
		const found = await wholeArchive(room, () => changed);
		if (found) keepAhead(`${ARCHIVE_KEPT}${room}`, found);
	} catch { /* the panel reads it again and says so */ } finally { for (const stop of stops) stop(); }
}

/** The archive at the end of the notes: what was ticked off or archived, to bring back or delete for good, and the older values kept as history, which can only be deleted. */
function Archive({ room, viewOnly, query, done, stamp, still, onReopen, onRestored, onRead }: { room: string; still: boolean; viewOnly: boolean; query: string; done: EntryCard[]; /** Read again when this changes. */ stamp: number; onReopen: (entry: EntryCard) => void; onRestored: () => void; /** Each whole read: the notes it holds, and the list's change count when it started. */ onRead: (ids: Set<string>, startedAt: number) => void }) {
	const [rows, setRows] = useKeptState<ArchivedEntryCard[]>(`${ARCHIVE_KEPT}${room}`, []);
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
			const found = await wholeArchive(room, () => asked !== latest.current, untilAnswered);
			if (!found) return null;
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
	useEffect(() => { if (!still) void read(); return () => { latest.current += 1; }; }, [room, stamp, still]);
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
	const all: Array<EntryCard | ArchivedEntryCard> = [...done, ...rows.filter((entry) => !isDone.has(entry.id))].filter((entry) => !isScaffoldText(entry.text) && matchesQuery(entry, query));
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
					{runsOf(all, archiveRunLine).flatMap((run) => [<li key={`over-${run.rows[0]!.id}`} className="note-run">{run.words}</li>, ...run.rows.map((entry) => (
						<li key={entry.id} data-archived={entry.id} className="note" title={archivedNoteTitle(entry)}>
							<div className="note-said">
								<NoteText text={entry.text} query={query} typed={typedByHand(entry)} />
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
					))])}
				</ul>
			)}
		</section>
	);
}

/** What this page can show of a room's notes before it has read them: what it read last, or that there are none, as the room list says. */
const notesKnown = (room: PersistentAgentStatus): NotesRead | null => notesKept(room.id)?.notes ?? (room.notes === 0 ? notesReadOf({ topics: [] }) : null);

export function MemoryNotes({ status, answering: roomAnswering, learningOff = false, inView = true, still = false, onLineOnly, onOverLimit, onToChat, chatHere = false, toolsAt, at, onNoneThere }: { /** The notes a line in the chat led to (learned-line.tsx). */ at?: LearnedPlace & { n: number }; /** None of them is in memory any more. */ onNoneThere?: () => void; /** Only looked at while its room opens (still-picture.tsx): it shows what was read ahead and reads nothing itself. */ still?: boolean; /** The room's chat is on this page, beside or under the notes. */ chatHere?: boolean; toolsAt?: HTMLElement | null; status: PersistentAgentStatus; answering?: boolean; /** The room learns nothing by itself. */ learningOff?: boolean; /** Shown, not hidden behind All changes: read again each time it shows. */ inView?: boolean; /** Whether a line about the room's move shows in place of the notes. */ onLineOnly?: (only: boolean) => void; /** Whether the room holds more than its limit. */ onOverLimit?: (over: boolean) => void; /** Before a note leads to its message in the chat: a phone's panel, which covers the chat, closes. */ onToChat?: () => void }) {
	// What the page read of the room last (kept-notes.ts) stands at once, so going back to a room doesn't empty its panel; the read below takes its place.
	const [notes, setNotes] = useState<NotesRead | null>(() => notesKnown(status));
	const reads = inView && !still;
	const answeredFor = useRef<string | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	// Without a connection: when what stands here was read. It can be looked at, and changed once the connection is back.
	const [readAt, setReadAt] = useState<number | null>(null);
	const noConnection = useNoConnection();
	const [unavailable, setUnavailable] = useState(false);
	const [open, setOpen] = useState<{ id: string; text: string; at?: number; /** Opened, or walked into, with the keyboard: it shows where that is. */ byKeys?: boolean } | null>(null);
	const { person, sharedServer } = useRemoteClientContext();
	/** The new note shown last by the bar's "2 new". */
	const freshAt = useRef(-1);
	/** The open note as it was opened, for the Undo of everything typed since: as kept, and as its field had it. */
	const openedAs = useRef<{ id: string; text: string; words: string } | null>(null);
	const openNow = useRef(open);
	openNow.current = open;
	/** What the open note said when its words here were read or last saved: what is typed there is typed over this. */
	const typedOver = useRef<{ id: string; text: string } | null>(null);
	// The search over the notes: null while it's closed.
	const [searching, setSearching] = useState<string | null>(null);
	const query = searching ?? "";
	// Each note's words typed and not yet saved, kept until the server confirms exactly them, why its last change wasn't
	// saved, and what is on its way: a refused save or archive leaves her words on its own row, and the note opens with
	// them, whatever note is open meanwhile, also once the panel has closed and opened again.
	const place: DraftPlace = useMemo(() => ({ person: person?.id ?? "", room: status.id }), [person?.id, status.id]);
	const drafts = useMemoryDrafts(place);
	/** Her words on the note, kept until the server has them. */
	const keepDraft = (entry: EntryCard, typed: string) => keepWords(place, entry.id, typed, notePoint(entry.text) + typed.trim(), typedOver.current?.id === entry.id ? typedOver.current.text : entry.text, entry.topic);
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
	/** The long subjects whose older notes show too. */
	const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
	// Archived or ticked just now: its row stays for a moment, with the way back. An archived one says so on its row.
	const [gone, setGone] = useState<Record<string, LeftRow>>({});
	// Notes changed while a search is on, with its words: they stay until those change, also where their new words no longer match.
	const [changedInSearch, setChangedInSearch] = useState<{ query: string; ids: ReadonlySet<string> }>({ query: "", ids: new Set() });
	// What was just done to a note, said on its row with Undo beside it for a while; "back" once it was taken back.
	const [said, setSaid] = useState<Record<string, { what: say.Said; n: number }>>({});
	// Words typed over a note and left with Escape or Cancel: its row has the way back to them.
	const leftWords = useRef(new Map<string, string>());
	const saidCount = useRef(0);
	/** The pointer is over the panel: a line that went now would move the notes under it, and its press would meet another. In the archive the person looks for what went, so there it goes. */
	const handOver = () => window.matchMedia("(hover: hover)").matches && (listRef.current?.closest(".attachments-panel")?.matches(":hover:not(:has(.note-archive-fold:hover))") ?? false);
	const sayOn = (id: string, what: say.Said) => {
		const n = ++saidCount.current;
		setSaid((now) => ({ ...now, [id]: { what, n } }));
		const over = () => {
			if (handOver()) { window.setTimeout(over, 500); return; }
			setSaid((now) => (now[id]?.n === n ? Object.fromEntries(Object.entries(now).filter(([note]) => note !== id)) : now));
		};
		window.setTimeout(over, GONE_MS);
	};
	// Said for the whole panel: what Ctrl+Z took back, or why a change couldn't be.
	const [told, setTold] = useState<{ words: string; problem: boolean } | null>(null);
	const [undoing, setUndoing] = useState(false);
	const [earlierOf, setEarlierOf] = useState<string | null>(null);
	// Whether the open add line came from a press on Add, which gives it the keyboard; one opened for words kept does not take it.
	const addPressed = useRef(false);
	// Her words over a note gone meanwhile that she has tried to add as a note: the line says why that didn't work.
	const [triedAdding, setTriedAdding] = useState<ReadonlySet<string>>(new Set());
	const listRef = useRef<HTMLDivElement>(null);
	const mayOnlyLook = useMemoryViewOnly(), viewOnly = mayOnlyLook || readAt !== null;
	const everyRoomReads = useAllRoomsText(!viewOnly);
	const everyRoomKnows = useAllRoomsLines(!viewOnly);
	// This room's own notes given to all rooms stand in that group and not under their subject. One just forgotten stays there with its Undo.
	const [everywhere, setEverywhere] = useState<ReadonlySet<string>>(new Set());
	const goneNow = useRef(gone);
	goneNow.current = gone;
	useEffect(() => {
		if (!everyRoomKnows) return;
		const here = everyRoomKnows.flatMap((line) => (line.from?.room === status.id && line.text !== undefined && !line.since ? [line.from.note] : []));
		setEverywhere((was) => new Set([...here, ...[...was].filter((id) => goneNow.current[id])]));
	}, [everyRoomKnows, status.id]);
	const written = useArchiveWrites(status.id);
	const recent = useRecentChanges(status.id, reads);
	const opening = recent ? undefined : recentAsItOpens(status.id);
	const learnedNow = useJustLearned(status.id, reads, recent ?? opening);
	// What a line in the chat led to stands marked where it is, until an answer teaches more.
	const askedSave = useSave(status.id, at?.saves[0] ?? null, reads);
	const askedSince = useMemo(() => Date.now(), [at?.n]);
	const led = at !== undefined && !learnedNow?.some((learned) => learned.ts > askedSince);
	const askedNotes = led ? [askedSave, ...at.saves.slice(1).map((id) => recent?.find((event) => event.saveId === id))].flatMap((save) => (save ? learnedNotesOf(save).notes : [])) : [];
	const asked = new Set(led ? [...askedNotes.filter((learned) => !learned.undone).map((learned) => learned.note), ...(at.notes ?? [])] : []);
	// Until the room's own read is there only marks on notes that stand here: the words of one taken back wait for it.
	const lately = opening ? learnedNow?.filter((learned) => !learned.undone) ?? null : learnedNow;
	const justLearned = led ? askedNotes : lately;
	/** The learn that last wrote each note, of the room's newest changes: where the note's line leads. */
	const learnedFrom = useMemo(() => {
		const from = new Map<string, LearnedNote>();
		for (const event of recent ?? []) if (isLearn(event)) for (const note of learnedNotesOf(event).notes) if (!note.undone && !from.has(note.note)) from.set(note.note, note);
		return from;
	}, [recent]);
	/** What the last answer taught, or came since the person was last here, by note: each is marked New, first in its place. */
	const newNotes = useMemo(() => new Map((lately ?? []).filter((learned) => !learned.undone).map((learned) => [learned.note, learned])), [lately?.map((learned) => `${learned.note} ${learned.saveId} ${learned.undone}`).join()]);
	const stoodIn = useRef(new Map<string, { section: EntryCard["section"]; title: string }>());
	const entries = notes?.entries ?? [];
	// Pinning or changing a note leaves its row where it is until the panel opens again: the next click is on the same note.
	const places = useRef(new Map<string, { day: string; number: number }>());

	// A change is sent, and saved, also while the room answers; an Undo waits for the answer's end, as in All changes.
	const answering = roomAnswering ?? memoryEditingBlocked(status);
	const answeringNow = useRef(answering);
	answeringNow.current = answering;
	const undoOff = answering ? { disabled: true, title: MEMORY_EDIT_BLOCKED_SENTENCE } : undoing ? { disabled: true } : {};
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
				if (before === writes.current) { answeredFor.current = status.id; showRead(found); setReadAt(null); if (!answer.move) keepNotes(status.id, found); setMoving(answer.move ?? null); onOverLimit?.(answer.budget?.overBudget === true); break; }
				// A save landed while this read was on its way, so what it found is older than the page:
				// once the saves are done it reads again, since what asked for it may still be missing.
				await changesSettled();
			}
			setLoadError(null);
		} catch (error) {
			if (asked !== latestRead.current) return;
			if (/\(404\)/.test(asItCame((error as Error).message))) setUnavailable(true);
			else {
				setLoadError(readFailed(error));
				const kept = noConnectionNow() ? notesKept(status.id) : undefined;
				// Never read in this visit, what stands here is only what it was: the page says that it can't be read.
				if (!kept && answeredFor.current !== status.id) setNotes(null);
				if (kept) { setNotes((now) => now ?? kept.notes); setReadAt(kept.at); }
			}
		} finally {
			readsGoing.current -= 1;
		}
	}, [status.id]);
	useEffect(() => { places.current.clear(); stoodIn.current.clear(); answeredFor.current = null; setNotes(notesKnown(status)); setReadAt(null); setOpen(null); shownChanges.current.clear(); setGone({}); setSaid({}); setTold(null); setSearching(null); setEarlierOf(null); setUnavailable(false); setAddingTo(Object.keys(memoryDrafts(place).adds).find((line) => memoryDrafts(place).adds[line]?.words) ?? null); }, [status.id]);
	useEffect(() => { if (reads) void read(); }, [read, answering, written, reads]);
	const wasLost = useRef(noConnection);
	useEffect(() => {
		if (wasLost.current && !noConnection && reads) void read();
		wasLost.current = noConnection;
	}, [noConnection, reads, read]);
	// While the move is at work the notes are not shown, so nothing else here reads: the count goes on after a step
	// that saved nothing, and the notes come back also where the word that it ended was lost.
	const atWork = moving?.state === "at-work";
	useEffect(() => {
		if (!atWork || !reads) return;
		const timer = window.setInterval(() => { if (readsGoing.current === 0) void read(); }, MOVE_READ_MS);
		return () => window.clearInterval(timer);
	}, [atWork, reads, read]);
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
		if (query) setChangedInSearch((now) => ({ query, ids: new Set([...(now.query === query ? now.ids : []), id]) }));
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
			refused(saveAnswerLost(error) || failedUnsaid(error) ? NOT_SAVED : (error as Error).message);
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
		let clashed = false;
		const saved = await change(entry.id, async () => {
			try {
				// Read as it goes: an earlier save of hers, answered meanwhile, is what these words were typed over.
				show((await updateMemoryEntry(at.room, entry.id, { text, over: memoryDrafts(at).notes[entry.id]?.over ?? entry.text, ...(itemStatus === undefined ? {} : { status: itemStatus }) })).entry);
			} catch (error) {
				clashed = changedMeanwhile(error);
				throw error;
			}
		}, (list) => { const note = list.find((each) => each.id === entry.id); return sameNoteWords(note?.text, text) && (itemStatus === undefined || note?.status === itemStatus); }, { current: stillHers, words: itemStatus === undefined, confirmed: () => { if (typedOver.current?.id === entry.id) typedOver.current.text = text; wordsConfirmed(at, entry.id, text, revision); } });
		if (clashed) keepAside(entry);
		// Not saved: the words stay on its row and open again, unless another note is open by now, or a later change of
		// this note (an archive or a tick, which carry her words, or an Undo) owns its screen.
		if (!saved && !clashed && stillHers() && show.owns()) setOpen((now) => now ?? { id: entry.id, text: typed });
		if (saved && itemStatus === undefined && show.owns()) sayOn(entry.id, "saved");
		return { saved, owns: show.owns };
	}
	/** The note says something else by now: it closes and shows that, and her words, the newest too, wait under it (under). */
	const keepAside = (entry: EntryCard) => {
		const typing = openNow.current;
		if (typing?.id !== entry.id) return;
		if (typing.text.trim()) keepDraft(entry, keptWords(entry.text, typing.text, typedByHand(entry)));
		setOpen(null);
	};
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
		// A press on another note may have opened that one already (afterPress).
		setOpen((now) => (now?.id === open.id ? null : now));
		clearProblem(place, open.id);
		if (focus) keyboardGoesTo(() => wordsOf(open.id), document.activeElement);
		if (save && entry && !viewOnly) void saveWords(entry, keptWords(entry.text, open.text, typedByHand(entry)));
		if (!save && entry && !viewOnly && open.text.trim() && open.text !== (drafts.notes[entry.id]?.words ?? fieldWords(entry.text, typedByHand(entry)))) {
			leftWords.current.set(entry.id, open.text);
			sayOn(entry.id, "left");
		}
	};
	// The open note was changed elsewhere before a word was typed in it: the field takes what it says now.
	useEffect(() => {
		const entry = open && entries.find((note) => note.id === open.id), was = openedAs.current;
		if (!open || !entry || was?.id !== open.id || open.text !== was.words || typedOver.current?.text !== was.text || drafts.notes[entry.id] || sameNoteWords(entry.text, was.text)) return;
		openedAs.current = { id: entry.id, text: entry.text, words: fieldWords(entry.text, typedByHand(entry)) };
		typedOver.current = { id: entry.id, text: entry.text };
		setOpen({ ...open, text: openedAs.current.words });
	}, [entries, open, drafts]);
	// Typed words save themselves once the typing pauses, and as the note closes.
	useEffect(() => {
		if (!open || viewOnly) return;
		const entry = entries.find((note) => note.id === open.id);
		if (!entry || !open.text.trim() || open.text.trim() === fieldWords(entry.text, typedByHand(entry)).trim() || !noteLimitLine(open.text, MEMORY_NOTE_MAX_CHARS).canSave) return;
		const timer = window.setTimeout(() => void saveWords(entry, keptWords(entry.text, open.text, typedByHand(entry))), SAVES_AFTER_MS);
		return () => window.clearTimeout(timer);
	}, [open?.id, open?.text]);
	const openNote = (entry: EntryCard, at?: number) => {
		openedAs.current = { id: entry.id, text: entry.text, words: fieldWords(entry.text, typedByHand(entry)) };
		typedOver.current = { id: entry.id, text: entry.text };
		if (unsaved(entry).changedMeanwhile) wordsOver(place, entry.id, entry.text);
		if (!archiving.current.has(entry.id)) setOpen({ id: entry.id, text: drafts.notes[entry.id]?.words ?? fieldWords(entry.text, typedByHand(entry)), ...(at === undefined ? {} : { at }), byKeys });
	};
	const move = (entry: EntryCard, topic: string, isNew: boolean) => {
		close(true);
		if (topic === entry.topic) return;
		const show = showsAnswer(entry.id);
		void change(entry.id, async () => { show((await updateMemoryEntry(status.id, entry.id, { topic, newTopic: isNew })).entry); }, (list) => list.find((note) => note.id === entry.id)?.topic !== entry.topic).then((moved) => { if (moved) { setAdded(entry.id); sayOn(entry.id, "moved"); } });
	};
	const pin = (entry: EntryCard) => {
		put({ ...entry, pinned: !entry.pinned });
		const show = showsAnswer(entry.id);
		void change(entry.id, async () => show((await updateMemoryEntry(status.id, entry.id, { pinned: !entry.pinned })).entry), (list) => list.find((note) => note.id === entry.id)?.pinned === !entry.pinned);
	};
	/** Until when a forgotten row stays that asked whether to delete its note for good: for the answer, and its usual while after a no. */
	const askedOf = useRef(new Map<string, number>());
	const leaving = (entry: EntryCard, by: "archive" | "tick") => {
		const rowOf = () => listRef.current?.querySelector<HTMLElement>(`[data-note="${CSS.escape(entry.id)}"]`);
		const at = shownEntries.findIndex((note) => note.id === entry.id);
		const topicsNow = (notes?.order ?? []).map((topic) => topic.title);
		// As tall as the note was, so the next one doesn't slide under the pointer, where a second press would take it too.
		const left: LeftRow = { entry, by, after: new Set(shownEntries.slice(0, Math.max(at, 0)).map((note) => note.id)), topicsAfter: new Set(topicsNow.slice(0, Math.max(topicsNow.indexOf(entry.topic), 0))), ...(by === "archive" ? { height: rowOf()?.offsetHeight } : {}) };
		setGone((now) => ({ ...now, [entry.id]: left }));
		// While the pointer is over the panel it stays. A finger leaves nothing over it.
		const leave = () => {
			if ((askedOf.current.get(entry.id) ?? 0) > Date.now() || handOver()) { window.setTimeout(leave, 500); return; }
			setGone((now) => { if (now[entry.id] !== left) return now; const { [entry.id]: _left, ...rest } = now; return rest; });
		};
		window.setTimeout(leave, GONE_MS);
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
		const words = open?.id === entry.id && !viewOnly ? keptWords(entry.text, open.text, typedByHand(entry)) : kept;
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
		keyboardGoesTo(() => listRef.current?.querySelector<HTMLElement>(`[data-note="${CSS.escape(entry.id)}"] .note-gone-undo`));
		const show = showsAnswer(entry.id);
		let clashed = false;
		const sent = change(entry.id, async () => { await deleteMemoryEntry(at.room, entry.id, ...(typed === undefined ? [] : [archived.text, memoryDrafts(at).notes[entry.id]?.over ?? entry.text])).catch((error) => { clashed = changedMeanwhile(error); throw error; }); }, (list) => !list.some((note) => note.id === entry.id), { confirmed: () => { if (typed !== undefined) wordsConfirmed(at, entry.id, archived.text, revision); } });
		archiving.current.set(entry.id, sent);
		const done = await sent;
		archiving.current.delete(entry.id);
		// Brought back with Undo meanwhile, the note stays among the notes: the Undo goes after the archive and owns its row.
		if (done) { landedAt.current.set(entry.id, landChange()); if (show.owns()) drop(entry.id); return; }
		stay(entry.id);
		// Not archived: the words typed stay on its row and open again, unless another note is open by now or newer words took their place.
		if (typed !== undefined && !clashed && memoryDrafts(at).notes[entry.id]?.revision === revision && shown.current) setOpen((now) => now ?? { id: entry.id, text: typed });
	}
	async function tick(entry: EntryCard): Promise<void> {
		const next: "open" | "done" = entry.status === "done" ? "open" : "done";
		// Words changed on its row and not yet saved are saved first, since a ticked item leaves the notes: not saved, it
		// stays open, with her words and the reason on its row.
		const kept = drafts.notes[entry.id]?.words;
		const words = open?.id === entry.id && !viewOnly ? keptWords(entry.text, open.text, typedByHand(entry)) : kept;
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
		const left = gone[entry.id];
		stay(entry.id);
		put(entry);
		if (left) setNotes((now) => now && { ...now, entries: inItsPlace(now.entries.filter((note) => note.id !== entry.id), entry, left.after, (note) => note.id) });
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
		if (back) { keyboardGoesTo(() => wordsOf(entry.id)); sayOn(entry.id, "back"); void read(); }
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
		if (await done) { setAdded(id); if (id) sayOn(id, "added"); }
	}
	/** An add line's words, sent: the line empties once they are added, unless she has typed more meanwhile. */
	async function addFrom(line: string, goesOn: boolean): Promise<void> {
		const at = place;
		const draft = memoryDrafts(at).adds[line];
		if (!draft?.words.trim() || draft.sending > 0) return;
		const sent = draft.words.trim();
		const requestId = addSent(at, line, sent);
		const wentOn = pressesSince();
		await add(sent, line !== "" ? line : draft.topic.name, line === "" && draft.topic.isNew, requestId, () => {
			addConfirmed(at, line, sent);
			// Saved, the field closes: left open and empty it reads as one thing more to fill in. A list of things to do goes
			// on with the next one until Escape, and words typed meanwhile are a note of their own.
			if ((goesOn && isOpenItems(line)) || memoryDrafts(at).adds[line]?.words) return;
			setAddingTo((now) => (now === line ? null : now));
			// While it was saved Save had no keys to hold, and the page may have put them on another button meanwhile
			// (window-focus.ts): unless the person went on, they go to the + the field came from.
			const plus = () => (line === "" ? null : addButtonOf(line)) ?? restingPlace(false);
			// On a busy computer the + is drawn some frames after its field went.
			const toPlus = (frames: number) => requestAnimationFrame(() => {
				if (frames > 0 && line !== "" && !addButtonOf(line)) toPlus(frames - 1);
				else if (wentOn()) keyboardGoesTo(plus);
				else plus()?.focus();
			});
			if (wentOn()) keyboardGoesTo(plus);
			else toPlus(20);
		}, (problem) => addRefused(at, line, problem));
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
	/** The keyboard's place when what had it has gone: the section's Add, or the panel's heading. */
	const restingPlace = (item: boolean) => (item ? listRef.current?.querySelector<HTMLElement>('[data-section="items"] > h3 > button') : null) ?? inFoot(".memory-add") ?? listRef.current?.querySelector<HTMLElement>("h2");
	/** The + beside a subject's heading. */
	const addButtonOf = (topic: string) => listRef.current?.querySelector<HTMLElement>(`[data-topic="${CSS.escape(topic)}"] > h3 > .note-topic-add`);
	/** The notes' own buttons, which stand in the panel's foot. */
	const inFoot = (which: string) => toolsAt?.querySelector<HTMLElement>(which);
	/** After an undo: the note, or the row that says it was taken back, or its section. A place she went to meanwhile is hers. */
	const keyboardAfterUndo = (note: string, item: boolean, from: Element | null, hers: () => boolean) => {
		// The card's row for a note taken back comes with the history's read, a moment after the notes'.
		const until = performance.now() + (justLearned?.some((learned) => learned.note === note) ? 1500 : 0);
		// The button leaves before that, and the page then gives the keys to what had them last (window-focus.ts): only the person's own move ends the wait.
		const look = () => {
			const now = document.activeElement;
			if (now !== null && now !== document.body && now !== from && hers()) return;
			const place = wordsOf(note) ?? listRef.current?.querySelector<HTMLElement>(`[data-taken-back="${CSS.escape(note)}"] button:enabled`);
			if (!place && performance.now() < until) requestAnimationFrame(look);
			else (place ?? restingPlace(item))?.focus();
		};
		requestAnimationFrame(() => requestAnimationFrame(look));
	};
	/**
	 * Takes a change back: the newest of the note `id`, or with none the newest of all made since this page opened or
	 * marked New. The note says so, and the keyboard goes to it, or to where it stood.
	 */
	async function takeBackLast(id?: string, learned?: LearnedNote): Promise<void> {
		if (undoing) return;
		const requestId = newRequestId();
		const from = document.activeElement;
		const hers = pressesSince();
		setUndoing(true);
		setTold(null);
		try {
			// Changes still on their way are part of what is taken back.
			await changesSettled();
			const inCard = new Set(justLearned?.map((note) => note.saveId));
			const row = await takeBackNewest(status.id, (each) => (id !== undefined ? each.undo!.note === id : each.ts >= performance.timeOrigin || inCard.has(each.saveId ?? "")), requestId);
			if (!row && learned) await takeBack(status.id, learned, requestId);
			if (!shown.current) return;
			if (!row && !learned) { setTold({ words: say.NOTHING_TO_UNDO, problem: false }); return; }
			const note = id ?? row!.undo!.note;
			const item = entriesNow.current.find((each) => each.id === note)?.kind === "item";
			stay(note);
			sayOn(note, "back");
			setTold({ words: say.takenBackWords(row?.said?.act), problem: false });
			await read();
			setAdded(note);
			keyboardAfterUndo(note, item, from, hers);
		} catch (error) {
			const words = undoRefusalWords(error);
			if (id !== undefined && entriesNow.current.some((each) => each.id === id)) changeRefused(place, id, words);
			else setTold({ words, problem: true });
			keyboardAfterUndo(id ?? "", false, from, hers);
		} finally {
			setUndoing(false);
		}
	}
	/** Redo of a learned note taken back: it is among the notes again, as the room had it. */
	async function putBackLearned(learned: LearnedNote): Promise<void> {
		if (!learned.redo || undoing) return;
		const from = document.activeElement;
		const hers = pressesSince();
		setUndoing(true);
		setTold(null);
		try {
			await takeBack(status.id, learned.redo, newRequestId());
			await read();
			sayOn(learned.note, "back");
		} catch (error) {
			setTold({ words: undoRefusalWords(error), problem: true });
		} finally {
			setUndoing(false);
			keyboardAfterUndo(learned.note, false, from, hers);
		}
	}
	// Ctrl+Z (Cmd+Z), also with the keyboard in the chat: in a text field it is the field's own.
	const takeBackRef = useRef(takeBackLast);
	takeBackRef.current = takeBackLast;
	useEffect(() => {
		if (viewOnly) return;
		const press = (event: globalThis.KeyboardEvent) => {
			if (event.key.toLowerCase() !== "z" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.defaultPrevented) return;
			const at = event.target instanceof Element ? event.target : null;
			if (at?.closest("input:not([type=checkbox]), textarea, select, [contenteditable]:not([contenteditable=false])") || document.querySelector("[role=dialog], [role=alertdialog]")) return;
			event.preventDefault();
			if (answeringNow.current) { setTold({ words: MEMORY_EDIT_BLOCKED_SENTENCE, problem: true }); return; }
			void takeBackRef.current();
		};
		document.addEventListener("keydown", press);
		return () => document.removeEventListener("keydown", press);
	}, [viewOnly]);
	const addLine = (line: string) => ({ draft: drafts.adds[line], onType: (change: Partial<Pick<AddDraft, "words" | "topic">>) => typeAdd(place, line, change), onAdd: (goesOn: boolean) => void addFrom(line, goesOn), onClear: () => leaveAdd(place, line) });
	// A new note is shown where it went.
	useEffect(() => {
		if (!added) return;
		listRef.current?.querySelector(`[data-note="${CSS.escape(added)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
		keyboardGoesTo(() => wordsOf(added));
		const timer = window.setTimeout(() => setAdded(null), 2600);
		return () => window.clearTimeout(timer);
	}, [added]);

	const shownEntries = useMemo(() => Object.values(gone).reduce((list, left) => inItsPlace(list, left.entry, left.after, (note) => note.id), entries.filter((note) => note.status !== "done" || gone[note.id] || drafts.notes[note.id]?.sending)), [notes, gone, drafts]);
	// A topic whose only note was just archived keeps its place too, while the note's Undo stands in it.
	const order = useMemo(() => Object.values(gone).reduce((list, { entry, topicsAfter }) => inItsPlace(list, { section: entry.section, title: entry.topic }, topicsAfter, (topic) => topic.title), notes?.order ?? []), [notes, gone]);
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
		if (was?.id === open.id && open.text.trim() && notePoint(was.text) + keptWords(was.text, open.text, typedByHand(was)).trim() !== was.text) keepDraft(was, open.text);
	}, [shownEntries, open]);
	// Her words not saved over a note no longer among those shown: gone, or ticked off, in another window meanwhile.
	const refusedGone = notes === null ? [] : Object.entries(drafts.notes).filter(([id, draft]) => draft.words !== undefined && (draft.sending === 0 || triedAdding.has(id)) && !shownEntries.some((note) => note.id === id) && !archiving.current.has(id));
	const groups = useMemo(() => groupByTopic(shownEntries, order, () => false).sort((a, b) => Number(isOpenItems(b.title)) - Number(isOpenItems(a.title))), [shownEntries, notes]);
	// A topic whose last note has gone is offered no more. The one for ways of working always is: a note becomes one there.
	const topics = useMemo(() => say.placesToMove(entries), [notes]);
	const found = groups.map((group) => ({ ...group, entries: group.entries.filter((note) => matchesQuery(note, query) || (changedInSearch.query === query && changedInSearch.ids.has(note.id))) })).filter((group) => group.entries.length > 0);
	const summaries = (notes?.summaries ?? []).filter((summary) => summary.text.toLowerCase().includes(query.trim().toLowerCase()));

	// Its notes come into view once they are read; with none of them left All changes says what became of them.
	const cameTo = useRef(0);
	useEffect(() => {
		if (!led || !notes || cameTo.current === at.n || (at.saves.length > 0 && askedSave === undefined)) return;
		const first = listRef.current?.querySelector<HTMLElement>(".note.is-asked");
		if (first) {
			cameTo.current = at.n;
			first.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
			return;
		}
		const timer = window.setInterval(() => { if (readsGoing.current === 0 && answeredFor.current === status.id) { cameTo.current = at.n; onNoneThere?.(); } }, 300);
		return () => window.clearInterval(timer);
	});
	useEffect(() => { if (at) setSearching(null); }, [at?.n]);
	const live = shownEntries.filter((note) => note.status !== "done" && gone[note.id]?.by !== "archive");
	const counts = usePanelCounts();
	useEffect(() => { if (notes && !lineOnly) counts.sayNotes?.(live.length); }, [notes, lineOnly, live.length, counts.notes]);

	const undoButton = (entry: EntryCard, onPress: () => void) => <button type="button" className="note-act" {...undoOff} aria-label={`${say.UNDO_LABEL}: ${oneLineWords(entry.text)}`} onClick={onPress}>{say.UNDO_LABEL}</button>;
	const goToChat = () => onToChat?.();
	/** Whether this note's words were changed before, as far as the page knows; the whole history is read once asked for. */
	const hasEarlier = (entry: EntryCard) => entry.updated !== undefined || (recent ?? []).some((event) => event.changes?.some((change) => change.note === entry.id && change.change === "changed" && !change.undone));

	/** Her words on a note that the server doesn't have yet. Changed in another window since they were kept, its new words show, and hers under them. */
	const unsaved = (entry: EntryCard) => {
		const draft = drafts.notes[entry.id], sending = (draft?.sending ?? 0) > 0;
		const changedMeanwhile = draft?.words !== undefined && !sending && open?.id !== entry.id && draft.over !== undefined && entry.text !== draft.over && !sameNoteWords(entry.text, draft.text ?? "");
		return { draft, sending, changedMeanwhile, text: draft?.words === undefined || changedMeanwhile ? entry.text : notePoint(entry.text) + draft.words.trim() };
	};
	/** What a finger can't point at, and one who only reads has no ⋯ for, stands under the open note. */
	const allUnder = viewOnly || window.matchMedia(narrowMedia("(hover: none), (max-width: 760px)")).matches;
	const learnedOf = (entry: EntryCard) => (led ? askedNotes.find((note) => note.note === entry.id && !note.undone) : newNotes.get(entry.id));
	const fromOf = (entry: EntryCard, learned: LearnedNote | undefined, onGo = goToChat) => <NoteFrom entry={entry} learned={learned ?? learnedFrom.get(entry.id)} just={learned !== undefined} room={chatHere ? status.id : undefined} onGo={onGo} shared={sharedServer} />;
	const more = (entry: EntryCard) => {
		if (viewOnly) return null;
		const learned = learnedOf(entry);
		const acts: NoteDo[] = [
			...(learned && !allUnder ? [{ label: say.UNDO_LABEL, off: undoOff, icon: <UndoIcon size={16} />, run: () => { close(false, true); void takeBackLast(entry.id, learned); } }] : []),
			// A press on the words does the same, but nothing on the note says so.
			{ label: "Edit", icon: <PencilIcon size={16} />, run: () => { if (open?.id !== entry.id) openNote(entry); keyboardGoesTo(() => listRef.current?.querySelector<HTMLElement>(`[data-note="${CSS.escape(entry.id)}"] textarea`)); } },
			{ label: entry.pinned ? "Unpin" : "Pin", means: entry.pinned ? undefined : PIN_MEANS, icon: <PinIcon size={16} />, run: () => { close(true); pin(entry); keyboardGoesTo(() => wordsOf(entry.id)); } },
			...(hasEarlier(entry) ? [{ label: say.EARLIER_VERSIONS, icon: <ClockIcon size={16} />, run: () => { close(true); setEarlierOf(entry.id); } }] : []),
			{ label: FORGET_NOTE_LABEL, means: say.FORGET_MEANS, icon: <TrashIcon size={16} />, apart: true, run: () => void archive(entry) },
		];
		return <NoteMore name={oneLineWords(entry.text)} acts={acts} topic={entry.topic} topics={topics} onMove={(topic, isNew) => move(entry, topic, isNew)} about={allUnder ? undefined : (leave) => <>{fromOf(entry, learned, () => { leave(); goToChat(); })}{learned?.was && <span className="note-was">{`Before: ${oneLineWords(learned.was)}`}</span>}</>} />;
	};
	/** Under a note, one quiet line: where it came from, whether it is saved, and the way back. It tells for a while what was just done; a press on a note alone brings it only where there is no ⋯ at its end. */
	const line = (entry: EntryCard, learned: LearnedNote | undefined, stands: boolean) => {
		const isOpen = open?.id === entry.id, justSaid = said[entry.id], { sending } = unsaved(entry);
		const was = openedAs.current?.id === entry.id ? openedAs.current : null;
		const typing = isOpen && !viewOnly && open.text.trim() !== fieldWords(entry.text, typedByHand(entry)).trim() && open.text.trim() !== "";
		const changed = was !== null && !sameNoteWords(entry.text, was.text);
		const ticked = gone[entry.id]?.by === "tick" && entry.status === "done";
		const backAsOpened = () => { if (was === null) return; if (isOpen) setOpen({ id: entry.id, text: was.words }); void saveWords(entry, was.text.slice(notePoint(was.text).length)); };
		const state = viewOnly ? null
			: ticked ? <><CheckIcon size={14} />Done<button type="button" className="note-act" onClick={() => { void tick(entry); keyboardGoesTo(() => wordsOf(entry.id)); }}>{say.UNDO_LABEL}</button></>
			: typing || sending ? "Saving…"
			: changed && (isOpen || justSaid?.what === "saved") ? <><CheckIcon size={14} />{say.SAID.saved}{undoButton(entry, backAsOpened)}</>
			: justSaid && !isOpen ? <><CheckIcon size={14} />{say.SAID[justSaid.what]}{justSaid.what !== "back" && undoButton(entry, () => void takeBackLast(entry.id))}</>
			: isOpen && learned && allUnder ? undoButton(entry, () => { close(false, true); void takeBackLast(entry.id, learned); }) : null;
		if (!stands && !(isOpen && (allUnder || state))) return null;
		return (
			<div className="note-line" key="line" onMouseDown={(event) => { if (isOpen) event.preventDefault(); }}>
				{(isOpen || !(justSaid || ticked)) && fromOf(entry, learned)}
				<span className="note-state" role="status">{state}</span>
				{isOpen && allUnder && !viewOnly && <span className="note-line-ends">{more(entry)}</span>}
			</div>
		);
	};
	/** All that stands under a note's words; empty for most. */
	const under = (entry: EntryCard): ReactNode[] => {
		const learned = learnedOf(entry), isOpen = open?.id === entry.id, { draft, sending, changedMeanwhile } = unsaved(entry);
		// Where a new note came from stands there unasked only if that isn't the chat with this person, nor their own hand.
		const readSomewhere = learned !== undefined && entry.origin !== "chat" && entry.origin !== "you";
		const tooLong = isOpen && !viewOnly && open.text.trim() ? noteLimitLine(open.text, MEMORY_NOTE_MAX_CHARS) : null;
		return [
			line(entry, learned, readSomewhere || said[entry.id] !== undefined || gone[entry.id]?.by === "tick" || (sending && !viewOnly)),
			isOpen && allUnder && learned?.was && <p key="was" className="note-was">{`Before: ${oneLineWords(learned.was)}`}</p>,
			!(isOpen && allUnder) && !entry.pinned && entries.some((other) => other.pinned && entry.disagrees?.includes(other.id)) && <p key="disagrees" className="note-problem">{DISAGREES_WITH_PINNED}</p>,
			!(isOpen && allUnder) && isWaysTopic(entry.topic) && <NotFollowed key="not-followed" entry={entry} />,
			changedMeanwhile
				? <div key="meanwhile">
					<p className="note-problem note-refused"><q>{draft!.words!.trim()}</q></p>
					<p className="note-problem"><span role="alert">{CHANGED_MEANWHILE}</span> <button type="button" className="note-act" onClick={() => dropWords(place, entry.id)}>Discard</button></p>
				</div>
				: tooLong?.line && (!tooLong.canSave || draft?.problem === undefined) ? <p key="problem" className="note-problem" role="alert">{tooLong.line}</p>
				: draft?.problem !== undefined ? <p key="problem" className="note-problem" role="alert">{draft.problem}</p>
				: draft?.words !== undefined && !sending && !isOpen ? <p key="problem" className="note-problem" role="alert">{NOT_SAVED}</p> : null,
			earlierOf === entry.id && !isOpen && <EarlierVersions key="earlier" room={status.id} note={entry.id} onClose={() => { setEarlierOf(null); keyboardGoesTo(() => wordsOf(entry.id)); }} onUse={viewOnly ? undefined : (text) => { setEarlierOf(null); keyboardGoesTo(() => wordsOf(entry.id)); void saveWords(entry, text.slice(notePoint(text).length)); }} />,
		].filter(Boolean);
	};
	/** Whether the keyboard is still with the open note: in its words, or in what stands under them. */
	const staysWith = (id: string, next: EventTarget | null) => next instanceof Element && next.closest(`[data-note="${CSS.escape(id)}"]`) !== null;
	const leaves = (entry: EntryCard) => (event: React.FocusEvent) => { if (open?.id === entry.id && !staysWith(entry.id, event.relatedTarget) && document.hasFocus()) afterPress(() => close(true)); };
	const forgottenRow = (entry: EntryCard) => <ForgottenNoteRow key={entry.id} room={status.id} entry={entry} height={gone[entry.id]!.height} sending={unsaved(entry).sending} sharedServer={sharedServer} archived={() => archiving.current.get(entry.id)} onUndo={() => void undo(entry)} onAsking={(asking) => askedOf.current.set(entry.id, asking ? Infinity : Date.now() + GONE_MS)} onDeleted={() => { stay(entry.id); drop(entry.id); void read(); }} />;
	const isForgotten = (entry: EntryCard) => gone[entry.id]?.by === "archive";
	/** What a note's own element does and is called. */
	const shell = (entry: EntryCard, words: string) => {
		const isOpen = open?.id === entry.id;
		return {
			"data-note": entry.id,
			"data-in-topic": entry.topic,
			className: `note is-row${entry.kind === "item" ? " is-item" : ""}${led ? (asked.has(entry.id) ? " is-asked" : "") : newNotes.has(entry.id) ? " is-learned" : ""}${isOpen ? ` is-open${open.byKeys ? " by-keys" : ""}` : ""}${added === entry.id ? " is-new" : ""}${entry.status === "done" ? " is-done" : ""}`,
			onBlur: leaves(entry),
			onKeyDown: (event: KeyboardEvent) => { if (isOpen && event.key === "Escape") { event.stopPropagation(); close(true, true); } else if (isOpen && event.key === "Tab" && !open.byKeys) setOpen({ ...open, byKeys: true }); },
			onClick: (event: React.MouseEvent) => {
				if (isOpen || (event.target as Element).closest("button, a, .note-earlier, .note-more") || window.getSelection()?.toString()) return;
				openNote(entry, placeClicked(event, words));
			},
		};
	};
	const press = (entry: EntryCard) => (open?.id === entry.id ? {} : {
		role: "button", tabIndex: 0,
		title: `${sourceWords(say.noteSourceLine(entry, sharedServer, newNotes.get(entry.id)?.ts))}${viewOnly ? "" : `. ${t("Press to edit.")}`}`,
		onKeyDown: (event: KeyboardEvent) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openNote(entry); } },
	});
	const fieldKeys = (event: KeyboardEvent) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); close(true, true); } };
	const freshWord = (entry: EntryCard) => !led && newNotes.has(entry.id) && <span className="sr-only">{`${newNotes.get(entry.id)!.was ? say.CHANGED_NOTE : say.NEW_NOTE}: `}</span>;
	/** A note on a row of its own. */
	const row = (entry: EntryCard, waits = false): ReactNode => {
		if (isForgotten(entry)) return forgottenRow(entry);
		// Behind "older notes" only its place stands, which the finder looks for: drawn whole, a room of years drew
		// hundreds of notes nobody sees each time it opened.
		if (waits) return <li key={entry.id} hidden data-note={entry.id} data-in-topic={entry.topic} className="note is-row" />;
		const { text, changedMeanwhile } = unsaved(entry), typed = typedByHand(entry), isOpen = open?.id === entry.id;
		return (
			<li key={entry.id} {...shell(entry, fieldWords(entry.text, typed))}>
				{entry.kind === "item" && <button type="button" className={`memory-note-tick${entry.status === "done" ? " is-done" : ""}`} aria-label={entry.status === "done" ? "Not done" : "Done"} aria-describedby={isOpen ? undefined : `words-${entry.id}`} disabled={viewOnly} onClick={() => void tick(entry)} />}
				<div className="note-said">
					{isOpen && !viewOnly
						? <WordsField autoFocus at={open.at} value={open.text} onChange={(words) => setOpen({ ...open, text: words })} aria-label="Note" onKeyDown={fieldKeys} />
						: <div className="note-words" id={`words-${entry.id}`} {...press(entry)}>{freshWord(entry)}<NoteText text={text} query={query} typed={typed} /></div>}
					{under(entry)}
				</div>
				{entry.pinned && !isOpen && <span className="note-pinned" role="img" aria-label="Pinned" title={PIN_MEANS}><PinIcon size={13} /></span>}
				{!(isOpen && allUnder) && !changedMeanwhile && more(entry)}
			</li>
		);
	};

	const shared = status.sharing !== undefined && (status.sharing.withOthers || status.sharing.yourRole !== "owner");
	const lead = <><h2 className="sr-only" tabIndex={-1}>{say.PANEL_HEAD}</h2>{shared && <p className="memory-notes-line">{say.panelLine(true)}</p>}</>;

	if (unavailable) return null;
	if (loadError && !notes) return <div className="memory-notes">{lead}<UnreadLine line={loadError} onAgain={() => void read()} /></div>;
	if (!notes) return <div className="memory-notes">{lead}<div className="memory-notes-loading loads-late" role="status" aria-label="Loading notes">{[64, 82, 48, 74, 56].map((width) => <i key={width} style={{ width: `${width}%` }} />)}</div></div>;
	if (moving) return <div className="memory-notes">{lead}<p className="memory-notes-line">{moveProgressSentence(moving)}</p></div>;

	// A new note taken back keeps its row, with the way to put it back, where it stood while this panel showed it.
	for (const note of shownEntries) stoodIn.current.set(note.id, { section: note.section, title: note.topic });
	const takenBack = query ? [] : (justLearned ?? []).flatMap((learned) => {
		const place = learned.undone && learned.words !== undefined && !shownEntries.some((note) => note.id === learned.note) ? stoodIn.current.get(learned.note) : undefined;
		return place ? [{ learned, place }] : [];
	});
	/** The day a note stands by and its number, both kept while the panel is open: a note she changes doesn't run away from her. */
	const placeOf = (note: EntryCard) => {
		if (!places.current.has(note.id)) places.current.set(note.id, { day: say.noteDay(note), number: Number(/\d+$/.exec(note.id)?.[0] ?? 0) });
		return places.current.get(note.id)!;
	};
	const isNew = (note: { id: string }) => newNotes.has(note.id);
	const pinnedFirst = (a: EntryCard, b: EntryCard) => Number(b.pinned) - Number(a.pinned);
	/** What she pinned, then what is new, then day by day back. */
	const newestFirst = (a: EntryCard, b: EntryCard) => pinnedFirst(a, b) || Number(isNew(b)) - Number(isNew(a)) || placeOf(b).day.localeCompare(placeOf(a).day) || placeOf(b).number - placeOf(a).number;
	const given = found.flatMap((group) => group.entries.filter((note) => everywhere.has(note.id)));
	const givenElsewhere = (everyRoomKnows ?? []).filter((line) => line.words.toLowerCase().includes(query.trim().toLowerCase()) && !(line.from?.room === status.id && !line.since && line.text !== undefined));
	const listed = [...found.map((group) => ({ ...group, entries: group.entries.filter((note) => !everywhere.has(note.id)).sort(group.section === "Active Items" ? pinnedFirst : newestFirst), back: [] as LearnedNote[] })).filter((group) => group.entries.length > 0)];
	for (const { learned, place } of takenBack) {
		let group = listed.find((each) => each.title === place.title);
		if (!group) listed.push(group = { ...place, entries: [], back: [] });
		group.back.push(learned);
	}
	const itemGroups = listed.filter((group) => group.section === "Active Items");
	const items = itemGroups.flatMap((group) => group.entries);
	const noteGroups = listed.filter((group) => group.section !== "Active Items");
	const heads = say.headedTopics(noteGroups.map((group) => ({ title: group.title, entries: [...group.entries, ...group.back.map((learned) => ({ text: learned.words! }))] })));
	const backRow = (learned: LearnedNote) => (
		<li key={learned.note} data-taken-back={learned.note} className="note is-gone"><span>{say.TAKEN_BACK}{learned.inConfidence ? null : <q>{oneLineWords(learned.words!)}</q>}</span>{learned.redo && !viewOnly && <button type="button" {...undoOff} onClick={() => void putBackLearned(learned)}>{say.PUT_BACK_LABEL}</button>}</li>
	);
	const canAdd = !viewOnly;
	const knowsNothing = groups.length === 0 && summaries.length === 0 && takenBack.length === 0 && refusedGone.length === 0 && !query;
	const searchable = searching !== null || entries.length + summaries.length > say.SEARCH_FROM;
	const startAdding = (at: string) => { addPressed.current = true; setAddingTo(at); };
	const adder = (at: string, back: () => HTMLElement | null | undefined) => addingTo === at && <AddLine topic={at === "" ? undefined : at} topics={topics} {...addLine(at)} hidden={query !== ""} focus={addPressed.current} onLeave={() => { setAddingTo((now) => (now === at ? null : now)); keyboardGoesTo(back); }} />;

	const headed = noteGroups.filter((group) => heads.has(group.title)).sort((one, other) => say.byName(one.title, other.title));
	const partOf = (group: (typeof noteGroups)[number]): Part => ({ key: group.title, name: memoryTopicName(group.title), topic: group.title, entries: group.entries, back: group.back });
	const loners = noteGroups.filter((group) => !heads.has(group.title));
	const loose = loners.flatMap((group) => group.entries).sort(newestFirst);
	const looseBack = loners.flatMap((group) => group.back);
	const parts: Part[] = [
		...headed.filter((group) => isAboutTopic(group.title)).map(partOf),
		...(items.length + itemGroups.length > 0 || addingTo === OPEN_ITEMS_TOPIC ? [{ key: "items", section: "items", name: say.ITEMS_HEAD, topic: OPEN_ITEMS_TOPIC, entries: items, back: itemGroups.flatMap((group) => group.back), rows: true } as const] : []),
		...headed.filter((group) => !isAboutTopic(group.title) && !isWaysTopic(group.title)).map(partOf),
		...(loose.length + looseBack.length > 0 ? [{ key: "loose", section: "notes", name: say.NOTES_HEAD, entries: loose, back: looseBack } as const] : []),
		// Last, after everything the room knows: how it should work.
		...headed.filter((group) => isWaysTopic(group.title)).map((group) => ({ ...partOf(group), before: <WaysLead topic={group.title} learningOff={learningOff} /> })),
	];
	const body = (part: Part) => {
		// Held long, the older ones wait behind a button; what is new, open or has something to say never does. Nor does
		// anything still to do: the one put away may be the one that is due.
		const folds = !query && !part.rows && live.length >= say.FOLDS_FROM && !unfolded.has(part.key);
		const waits = folds ? part.entries.slice(say.FOLDED_SHOWS).filter((entry) => !entry.pinned && !isNew(entry) && !asked.has(entry.id) && open?.id !== entry.id && added !== entry.id && !gone[entry.id] && !said[entry.id] && !drafts.notes[entry.id]) : [];
		const older = new Set(waits.length >= say.FOLDS_AT_LEAST ? waits : []);
		return part.entries.length > 0 && <>
			<ul aria-label={part.name}>{part.entries.map((entry) => row(entry, older.has(entry)))}</ul>
			{older.size > 0 && <button type="button" className="note-older" onClick={() => { const next = waits[0]!.id; setUnfolded((now) => new Set([...now, part.key])); keyboardGoesTo(() => wordsOf(next)); }}>{say.olderNotes(older.size)}</button>}
		</>;
	};
	const partSection = (part: Part) => {
		const addName = part.topic === OPEN_ITEMS_TOPIC ? "Add something to do" : `Add a note to ${part.name}`;
		return (
			<section key={part.key} className="note-topic" data-topic={part.topic} data-section={part.section}>
				{/* Its own name alone, without the button inside it. */}
				<h3 aria-label={part.name}><span>{part.name}</span>{part.topic !== undefined && canAdd && !query && addingTo !== part.topic && <button type="button" className="note-act is-icon note-topic-add" aria-label={addName} title={addName} onClick={() => startAdding(part.topic!)}><PlusIcon size={16} /></button>}</h3>
				<div className="note-topic-body">
					{part.before}
					{part.back.length > 0 && <ul>{part.back.map(backRow)}</ul>}
					{/* A field stands where its note will: an open item at the end, a note at the top. */}
					{part.rows && body(part)}
					{part.topic !== undefined && adder(part.topic, () => addButtonOf(part.topic!) ?? restingPlace(false))}
					{!part.rows && body(part)}
				</div>
			</section>
		);
	};
	const fresh = led ? 0 : live.filter((note) => newNotes.has(note.id)).length;
	/** The next new note, from the one shown last. */
	const toNextNew = () => {
		const all = [...(listRef.current?.querySelectorAll<HTMLElement>(".note.is-learned") ?? [])];
		freshAt.current = (freshAt.current + 1) % Math.max(all.length, 1);
		const next = all[freshAt.current];
		if (next) setAdded(next.dataset.note!);
	};
	return (
		<div className="memory-notes" ref={listRef}>
			{toolsAt && inView && createPortal(<>
				{canAdd && <button type="button" className="rs-btn rs-btn-sm memory-add" title="Add a note" disabled={query !== ""} onClick={() => startAdding("")}><PlusIcon size={16} />Add a note</button>}
				<span className="att-spacer" aria-hidden="true" />
				{fresh > 0 && <button type="button" className="memory-new-count" title="Go to the next new note" onClick={toNextNew}>{plural(fresh, "{n} new|{n} new")}</button>}
				{searchable && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm memory-find" aria-label="Search" title={NOTES_SEARCH_PLACEHOLDER} aria-expanded={searching !== null} onMouseDown={(event) => event.preventDefault()} onClick={() => setSearching(searching === null ? "" : null)}><SearchIcon size={16} /></button>}
			</>, toolsAt)}
			{lead}
			{readAt !== null && <p className="memory-notes-line" role="status">{say.readWithoutConnection(readAt)}</p>}
			{searching !== null && <input autoFocus type="text" className="memory-search" value={query} placeholder={NOTES_SEARCH_PLACEHOLDER} aria-label={NOTES_SEARCH_PLACEHOLDER} onChange={(event) => setSearching(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setSearching(null); keyboardGoesTo(() => inFoot(".memory-find") ?? inFoot(".memory-add") ?? listRef.current?.querySelector("h2")); } }} onBlur={() => { if (!query) setSearching(null); }} />}
			<p className={told?.problem ? "note-problem memory-told" : "sr-only"} role={told?.problem ? "alert" : "status"}>{told?.words}</p>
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
			{knowsNothing && addingTo === null && <EmptyPlace icon={<NoteIcon size={22} />} title="No notes yet" line={say.emptyLine(!viewOnly, learningOff)} />}
			{query && found.length + summaries.length + givenElsewhere.length === 0 && <p className="memory-notes-line">{notesNoMatchSentence(query)}</p>}
			{adder("", () => restingPlace(false))}
			{parts.map(partSection)}
			<AllRoomsGroup own={given.map((entry) => row(entry))} lines={givenElsewhere} />
			{!viewOnly && !query && everyRoomKnows && saysMoreThan(everyRoomReads ?? "", everyRoomKnows) && <p className="memory-every-room">What you wrote in <SettingsPlace section="instructions">Settings, Instructions for all rooms</SettingsPlace> holds in this room too.</p>}
			{summaries.length > 0 && (
				<section className="note-topic">
					<h3><span>{SAVED_SUMMARIES_HEAD}</span></h3>
					<div className="note-topic-body"><ul>{runsOf(summaries, (summary) => (summary.saved ? summarySavedLine(summary.saved) : "")).flatMap((run) => [run.words && <li key={`over-${run.rows[0]!.id}`} className="note-run">{run.words}</li>, ...run.rows.map((summary) => <li className="note is-row" key={summary.id} data-note={summary.id}><div className="note-said"><NoteText text={summary.text} query={query} /></div></li>)])}</ul></div>
				</section>
			)}
			{readAt === null && <Archive room={status.id} viewOnly={viewOnly} query={query} done={entries.filter((note) => note.status === "done" && !gone[note.id])} stamp={entries.length + written} still={still} onReopen={(entry) => void tick(entry)} onRestored={() => void read()} onRead={archiveRead} />}
		</div>
	);
}
