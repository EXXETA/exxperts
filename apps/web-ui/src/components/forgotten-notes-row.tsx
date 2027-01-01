// The line under an answer that took notes out of memory at the person's ask (persistent-room-forget-tool.ts on the
// server), one quiet line as every memory action is (memory-line.tsx): what was done.
// Opened, it shows each note's words, which Memory holds no more.
// On the desktop the step deleted them: the line shows what its result holds, with Undo at its end, which puts them back as they
// were (DeletedNotesRow). A step that moved them to the archive (a shared server, and older answers on the desktop)
// shows them with Undo and Delete (ArchivedNotesRow); on a shared server as the row was before that line: the notes'
// words, up to three and then "and N more", which opens the Memory tab's Changes at that save, with Undo and Delete shown.
// An archived line's notes are the archive rows its step took out, found by the key that step wrote with them (forgottenRowKey): they
// show while they are there, so the line can be used later, and an answer cut before its step's result still has its
// line. Undo puts them back, and Delete asks first, then takes them out of the archive for good; both name the line, so a
// note of that id taken out again since is not touched. A page that may not change the room's memory sees the words alone.

import { useEffect, useRef, useState } from "react";
import { forgottenRowKey, forgottenRowKeyOfSave } from "../../../web-server/src/persistent-room-tool-policy";
import { apiErrorCode } from "../api";
import { deleteArchivedMemoryEntry, fetchMemoryArchive, onMemoryChanged, restoreDeletedNotes, restoreMemoryEntry, type DeletedNote } from "../memory-entries-api";
import { useRemoteClientContext } from "../remote-client-context";
import { archivedDeleteBody, DELETED_ROW_CHAT_STAYS, deleteKeepsEarlierVersions, FORGOTTEN_BACK_LINE, FORGOTTEN_DELETE_LABEL, FORGOTTEN_DELETED_LINE, FORGOTTEN_KEEP_LABEL, FORGOTTEN_ROW_LEAD, FORGOTTEN_ROW_SHOWN, FORGET_LINE, forgottenDeletedSome, forgottenDeleteQuestion, forgottenRowMore, HISTORY_UNDO_LABEL, shortenedNowWords } from "../memory-surface-copy";
import { entryFirstLine } from "../memory-v2-copy";
import { LineUndo, MemoryLine } from "./memory-line";
import { showMemoryLine } from "../memory-line-links";
import { chatDeleteUndone, onRoomNotes, readRoomNotes } from "../room-notes-now";

/** A note the answer took out, as the archive holds it. */
export type ForgottenNote = { readonly id: string; readonly text: string; readonly idInUse?: true };

/** What the rows of a conversation need from the page around them; pass a stable object. */
export type ForgottenRows = {
	readonly roomId: string;
	readonly conversationId: string;
	/** false on a page that may not change the room's memory */
	readonly canChange: boolean;
	/** Counts the room's live connection being ready: a new count reads the archive again. */
	readonly connected: number;
	/** The Memory tab beside the chat, its Changes at that save (the learned line's See). */
	readonly onSee: (saveId: string) => void;
};

/** The notes a forget step's result says it deleted; null for a step that deleted none or has no result. */
export function deletedNotesOf(details: unknown): readonly DeletedNote[] | null {
	const shown = details as { outcome?: unknown; deleted?: unknown } | null | undefined;
	if (shown?.outcome !== "deleted" || !Array.isArray(shown.deleted)) return null;
	const notes = shown.deleted.filter((note): note is DeletedNote => typeof note?.text === "string" && typeof note.topic === "string" && typeof note.kind === "string");
	return notes.length > 0 ? notes : null;
}

export function ForgottenNotesRow({ callId, details, rows }: { callId: string; details: unknown; rows: ForgottenRows }) {
	const deleted = deletedNotesOf(details);
	if (deleted) return <DeletedNotesRow callId={callId} notes={deleted} rows={rows} />;
	const saveId = (details as { saveId?: unknown } | null | undefined)?.saveId;
	return <ArchivedNotesRow callId={callId} saveId={typeof saveId === "string" ? saveId : null} rows={rows} />;
}

/** Names the line for History's row while it shows (memory-line-links.ts): a press there brings it into view, opened. */
function useShownLine(key: string, showing: boolean, open: () => void, undo?: () => Promise<void>) {
	const at = useRef<HTMLDivElement>(null);
	const undoNow = useRef(undo);
	undoNow.current = undo;
	const canUndo = undo !== undefined;
	useEffect(() => {
		if (!showing) return;
		return showMemoryLine(key, () => {
			open();
			at.current?.scrollIntoView({ block: "center" });
			(at.current?.querySelector<HTMLButtonElement>("button.learned-line-head") ?? at.current?.querySelector("button"))?.focus();
		}, canUndo ? () => undoNow.current?.() ?? Promise.resolve() : undefined);
	}, [key, showing, canUndo]);
	return at;
}

/** A note's own words, without the dash a list item is kept with. */
const noteWords = (text: string) => text.replace(/^\s*[-*]\s+/gm, "");

/** Each note's full words, opened; a note kept shortened says what it says now. */
function NotesList({ notes }: { notes: ReadonlyArray<{ readonly text: string; readonly kept?: string }> }) {
	return <ul>{notes.map((note, at) => <li key={at}>{noteWords(note.text)}{note.kept !== undefined ? `\n${shortenedNowWords(note.kept)}` : ""}</li>)}</ul>;
}

/**
 * A step that deleted notes: their words from its result, with Undo, which puts them back as one save named by the
 * line's key. The server adds nothing on a second press, or for a note whose words are in memory again, so the line asks
 * nothing first. Whether it was undone comes from the room's notes as the page reads them (room-notes-now.ts), so a
 * reload reads back with no Undo; until that read lands, or where it fails, the line offers Undo, which is safe to press.
 * Once undone, a note kept shortened is whole again: the line no longer says what it said shortened.
 */
function DeletedNotesRow({ callId, notes, rows }: { callId: string; notes: readonly DeletedNote[]; rows: ForgottenRows }) {
	const key = forgottenRowKey(rows.conversationId, callId);
	const [open, setOpen] = useState(false);
	const [working, setWorking] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [pressedBack, setBack] = useState(false);
	const [, reread] = useState(0);
	useEffect(() => {
		if (chatDeleteUndone(rows.roomId, key) === undefined) readRoomNotes(rows.roomId);
		return onRoomNotes((changed) => {
			if (changed !== rows.roomId) return;
			reread((n) => n + 1);
			if (chatDeleteUndone(rows.roomId, key) === undefined) readRoomNotes(rows.roomId);
		});
	}, [rows.roomId, key]);
	const back = pressedBack || chatDeleteUndone(rows.roomId, key) === true;
	async function undo(): Promise<void> {
		setWorking(true);
		setProblem(null);
		try {
			await restoreDeletedNotes(rows.roomId, key, notes);
			setBack(true);
		} catch (error) {
			setProblem((error as Error).message);
		} finally {
			setWorking(false);
		}
	}
	const offersUndo = !back && rows.canChange;
	const at = useShownLine(key, true, () => setOpen(true), offersUndo ? undo : undefined);
	return (
		<div className="learned-lines"><MemoryLine at={at} words={FORGET_LINE[back ? "back" : "deleted"]} open={open} onToggle={() => setOpen(!open)} status
			after={problem && <p className="learned-line-problem" role="alert">{problem}</p>}
			notes={<NotesList notes={back ? notes.map(({ text }) => ({ text })) : notes} />}
			beside={offersUndo ? <LineUndo about={FORGET_LINE.deleted} busy={working} onUndo={() => void undo()} /> : null}>
			{offersUndo && <p>{DELETED_ROW_CHAT_STAYS}</p>}
		</MemoryLine></div>
	);
}

const ARCHIVE_PAGE = 200;

// The archive's notes the room took out at a person's ask, by the step that took them; one read in flight per room: the
// rows of a long conversation that mount together share it. Nothing is kept once it lands, so a room entered again
// reads the archive afresh.
type AskedNotes = ReadonlyMap<string, readonly ForgottenNote[]>;
const askedInArchive = new Map<string, Promise<AskedNotes>>();

async function readAskedInArchive(roomId: string): Promise<AskedNotes> {
	const byStep = new Map<string, ForgottenNote[]>();
	let before: string | undefined;
	do {
		const page = await fetchMemoryArchive(roomId, { limit: ARCHIVE_PAGE, ...(before ? { before } : {}) });
		for (const entry of page.entries) {
			if (entry.why !== "asked" || !entry.askedIn) continue;
			// By the key the line names itself by now, a row moved before long call ids were digested too.
			const step = forgottenRowKeyOfSave(entry.askedIn) ?? entry.askedIn;
			byStep.set(step, [...(byStep.get(step) ?? []), { id: entry.id, text: entry.text, ...(entry.idInUse ? { idInUse: true as const } : {}) }]);
		}
		before = page.next;
	} while (before);
	// The archive lists newest first; a step's notes read in the order it took them out.
	for (const notes of byStep.values()) notes.reverse();
	return byStep;
}

function askedNotesNow(roomId: string): Promise<AskedNotes> {
	let read = askedInArchive.get(roomId);
	if (!read) {
		const started = readAskedInArchive(roomId);
		askedInArchive.set(roomId, started);
		const done = () => { if (askedInArchive.get(roomId) === started) askedInArchive.delete(roomId); };
		started.then(done, done);
		read = started;
	}
	return read;
}

// A change while a read is in flight: the rows' reads after it start afresh (registered at load, so before any row's).
onMemoryChanged((roomId) => { askedInArchive.delete(roomId); });

function ArchivedNotesRow({ callId, saveId, rows }: { callId: string; saveId: string | null; rows: ForgottenRows }) {
	const key = forgottenRowKey(rows.conversationId, callId);
	// The archive's notes by the step that took them; null until read.
	const [still, setStill] = useState<AskedNotes | null>(null);
	// The Delete question open, with the notes as it was asked: a read since changes neither its words nor what its press
	// sends, and the server refuses a note that changed meanwhile (memory_delete_changed). Once a press ends, it asks anew
	// from the archive read again.
	const [asked, setAsked] = useState<readonly ForgottenNote[] | null>(null);
	const asking = asked !== null;
	const [working, setWorking] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [done, setDone] = useState<string | null>(null);
	const [open, setOpen] = useState(false);
	// A shared server's row: the rest shown in it, where a row recovered without its result has no save for "and N more".
	const [all, setAll] = useState(false);
	// What the Delete's question says stays (deleteKeepsEarlierVersions).
	const { sharedServer } = useRemoteClientContext();
	const room = useRef(rows.roomId);
	room.current = rows.roomId;
	const question = useRef<HTMLDivElement>(null);
	// The question opens at the end of the chat, where the chat fades out: it comes into view whole.
	useEffect(() => { if (asking) question.current?.scrollIntoView({ block: "nearest" }); }, [asking]);

	// Only the newest read lands: one that started earlier and came back later is older. Once a press ends, the first
	// read to land asks its question anew, whichever started it: a change heard meanwhile starts a newer read than the
	// press's own, and the question would keep notes already gone. A question she opens after the press is hers as asked.
	const newest = useRef(0);
	const askAnew = useRef(false);
	const land = (roomId: string, turn: number, ids: AskedNotes) => {
		if (room.current !== roomId || turn !== newest.current) return;
		setStill(ids);
		if (!askAnew.current) return;
		askAnew.current = false;
		setAsked((open) => (open && ids.get(key)?.length ? ids.get(key)! : null));
	};
	useEffect(() => {
		let live = true;
		const read = () => {
			const roomId = rows.roomId;
			const turn = ++newest.current;
			askedNotesNow(roomId).then((ids) => { if (live) land(roomId, turn, ids); }, () => {});
		};
		read();
		const stop = onMemoryChanged((changed) => { if (changed === rows.roomId) read(); });
		return () => { live = false; stop(); };
	}, [rows.roomId, rows.connected, key]);

	const waiting = still?.get(key) ?? [];
	const at = useShownLine(key, waiting.length > 0, () => setOpen(true));
	if (waiting.length === 0) return done ? (sharedServer ? <div className="system-line forgotten-row" role="status"><span className="system-line-text">{done}</span></div> : <div className="learned-lines"><MemoryLine words={done} status /></div>) : null;

	// One request per note, in order, each naming this row's step; a note gone since is skipped by the server's own
	// answer, and the row reads the archive again. A note refused as changed since the question says nothing was
	// deleted, which is untrue once notes before it went: the row says how many went instead.
	async function each(notes: readonly ForgottenNote[], act: (roomId: string, note: ForgottenNote, askedIn: string) => Promise<unknown>, after: string): Promise<void> {
		const roomId = rows.roomId;
		setWorking(true);
		setProblem(null);
		let went = 0;
		try {
			for (const note of notes) {
				await act(roomId, note, key);
				went += 1;
			}
			setDone(after);
			setAsked(null);
		} catch (error) {
			setProblem(went > 0 && apiErrorCode(error) === "memory_delete_changed" ? forgottenDeletedSome(went, notes.length) : (error as Error).message);
		} finally {
			// A read already in flight began before these presses: this one starts after them.
			askedInArchive.delete(roomId);
			setWorking(false);
			askAnew.current = true;
			const turn = ++newest.current;
			askedNotesNow(roomId).then((ids) => land(roomId, turn, ids), () => {});
		}
	}

	const deleteQuestion = rows.canChange && asked && (
		<div ref={question} className="forgotten-row-confirm" role="group" aria-label={forgottenDeleteQuestion(asked.length)}>
			<span>{forgottenDeleteQuestion(asked.length)} {archivedDeleteBody(asked.length, deleteKeepsEarlierVersions(sharedServer, asked))}</span>
			<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet" disabled={working} autoFocus onClick={() => setAsked(null)}>{FORGOTTEN_KEEP_LABEL}</button>
			<button type="button" className="rs-btn rs-btn-danger rs-btn-sm rs-quiet" disabled={working} onClick={() => void each(asked, deleteArchivedMemoryEntry, FORGOTTEN_DELETED_LINE)}>{FORGOTTEN_DELETE_LABEL}</button>
		</div>
	);
	const undo = (after: string) => void each(waiting, (roomId, note, askedIn) => restoreMemoryEntry(roomId, note.id, askedIn), after);
	const ask = () => { askAnew.current = false; setAsked(waiting); };

	if (sharedServer) {
		const shown = all ? waiting : waiting.slice(0, FORGOTTEN_ROW_SHOWN);
		const more = waiting.length - shown.length;
		return (
			<div ref={at} className="system-line forgotten-row">
				<span className="system-line-text">{FORGOTTEN_ROW_LEAD}</span>
				<ul className="forgotten-row-notes">
					{shown.map((note) => <li key={note.id}>{entryFirstLine(note.text)}</li>)}
				</ul>
				<div className="forgotten-row-actions">
					{more > 0 && <button type="button" className="learned-line-action" onClick={() => (saveId ? rows.onSee(saveId) : setAll(true))}>{forgottenRowMore(more)}</button>}
					{rows.canChange && !asking && (
						<>
							<button type="button" className="learned-line-action" disabled={working} onClick={() => undo(FORGOTTEN_BACK_LINE)}>{HISTORY_UNDO_LABEL}</button>
							<button type="button" className="learned-line-action" disabled={working} onClick={ask}>{FORGOTTEN_DELETE_LABEL}</button>
						</>
					)}
				</div>
				{deleteQuestion}
				{problem && <p className="learned-line-problem" role="alert">{problem}</p>}
			</div>
		);
	}

	return (
		<div className="learned-lines"><MemoryLine at={at} words={FORGET_LINE["taken-out"]} open={open} onToggle={() => setOpen(!open)} status after={problem && <p className="learned-line-problem" role="alert">{problem}</p>}
			notes={<NotesList notes={waiting} />}>
			{rows.canChange && !asking && (
				<div className="learned-notes-foot">
					<button type="button" disabled={working} onClick={() => undo(FORGET_LINE.back)}>{HISTORY_UNDO_LABEL}</button>
					<button type="button" disabled={working} onClick={ask}>{FORGOTTEN_DELETE_LABEL}</button>
				</div>
			)}
			{deleteQuestion}
		</MemoryLine></div>
	);
}
