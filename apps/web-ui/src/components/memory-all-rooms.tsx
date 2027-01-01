// "In all rooms", in every room's Memory: what the person gave to all rooms from a note (learned-all-rooms.tsx), which stands
// as a line under Settings, Instructions. A note of this very room is drawn as its own row there; these are the lines whose note
// another room keeps. Forget, Undo and an edit act on that note, and the line follows it (all-rooms-notes.ts), so
// there is one way to change it. A line whose note is there no more can only be taken out.

import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import type { AllRoomsLine } from "../../../web-server/src/all-rooms-notes";
import { MEMORY_NOTE_MAX_CHARS } from "../../../web-server/src/memory-typed-text";
import { appRouteHash } from "../app-route";
import { setInAllRooms } from "../all-rooms-text";
import { deleteMemoryEntry, restoreMemoryEntry, saveTypedOver } from "../memory-entries-api";
import { FORGOTTEN_ROW, IN_ALL_ROOMS_FORGET_MEANS, IN_ALL_ROOMS_HEAD, UNDO_LABEL } from "../memory-panel-words";
import { noteLimitLine } from "../memory-save-answer";
import { FORGET_NOTE_LABEL } from "../memory-surface-copy";
import { TrashIcon } from "./icons";
import { WordsField } from "./memory-notes";
import { fieldWords, NoteText, notePoint } from "./room-memory-entries";

const REMOVE = "Remove from all rooms";

/** The group: this room's own notes in it as their own rows, `own`, and the lines whose note it doesn't hold. */
export function AllRoomsGroup({ own, lines }: { own: readonly ReactNode[]; lines: readonly AllRoomsLine[] }) {
	// What was just taken out keeps its place, with the way back, as a note forgotten in its own room does.
	const [gone, setGone] = useState<ReadonlyArray<{ line: AllRoomsLine; at: number }>>([]);
	const rows: Array<{ line: AllRoomsLine; out?: true }> = lines.map((line) => ({ line }));
	for (const { line, at } of gone) if (!lines.some((each) => each.words === line.words)) rows.splice(Math.min(at, rows.length), 0, { line, out: true });
	if (own.length + rows.length === 0) return null;
	return (
		<section className="note-topic" data-section="all-rooms">
			<h3><span>{IN_ALL_ROOMS_HEAD}</span></h3>
			<div className="note-topic-body"><ul>{own}{rows.map(({ line, out }, at) => <AllRoomsRow key={line.words} line={line} out={out === true} onOut={() => setGone((now) => [...now.filter((each) => each.line.words !== line.words), { line, at }])} />)}</ul></div>
		</section>
	);
}

function AllRoomsRow({ line, out, onOut }: { line: AllRoomsLine; out: boolean; onOut: () => void }) {
	const { words, from, text, since } = line;
	const [typed, setTyped] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const over = useRef<string>();
	const kept = from !== undefined && text !== undefined;
	const act = async (what: () => Promise<unknown>): Promise<boolean> => {
		if (busy) return false;
		setBusy(true);
		setProblem(null);
		try {
			await what();
			return true;
		} catch (error) {
			setProblem((error as Error).message);
			return false;
		} finally {
			setBusy(false);
		}
	};
	const forget = () => { onOut(); void act(() => (kept ? deleteMemoryEntry(from.room, from.note) : setInAllRooms(words, false))); };
	// A line whose room was deleted comes back as the person's own, or Memory would no longer list what every room is told.
	const undo = () => void act(() => (kept ? restoreMemoryEntry(from.room, from.note) : setInAllRooms(words, true, from ? { room: from.room, note: from.note, gone: true } : { room: "", note: "" })));
	const wrong = problem && <p className="note-problem" role="alert">{problem}</p>;
	if (out) return <li className="note is-gone"><span>{FORGOTTEN_ROW}<q>{words}</q>{wrong}</span><button type="button" aria-disabled={busy || undefined} onClick={undo}>{UNDO_LABEL}</button></li>;
	// Words changed since in their own room are put right here by one press; typed over from the old ones, they would be lost there.
	const editable = kept && !since;
	const open = () => { if (!editable || typed !== null) return; over.current = text; setTyped(fieldWords(text, true)); };
	const limit = noteLimitLine(typed ?? "", MEMORY_NOTE_MAX_CHARS);
	const save = async () => {
		if (!editable || typed === null || !limit.canSave) return;
		const next = notePoint(text) + typed.trim();
		if (next === text || await act(() => saveTypedOver(from.room, from.note, next, over))) setTyped(null);
	};
	const forgetName = kept ? FORGET_NOTE_LABEL : REMOVE;
	const forgetButton = <button type="button" className="note-act note-forget" aria-label={forgetName} title={kept ? `${FORGET_NOTE_LABEL}: ${IN_ALL_ROOMS_FORGET_MEANS}` : REMOVE} aria-disabled={busy || undefined} onClick={forget}><TrashIcon size={15} /><span>{forgetName}</span></button>;
	return (
		<li className={`note is-row${typed !== null ? " is-open" : ""}`} data-all-rooms={words}
			onKeyDown={(event) => { if (typed !== null && event.key === "Escape") { event.stopPropagation(); setTyped(null); setProblem(null); } }}
			onClick={(event) => { if (!(event.target as Element).closest("button, a, textarea") && !window.getSelection()?.toString()) open(); }}>
			<div className="note-said">
				{typed !== null
					? <WordsField autoFocus value={typed} onChange={setTyped} aria-label="Note for all rooms" onKeyDown={(event: KeyboardEvent) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void save(); } }} />
					: <div className="note-words" {...(editable ? { role: "button", tabIndex: 0, title: "Press to edit, for all rooms", onKeyDown: (event: KeyboardEvent) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } } } : {})}><NoteText typed text={words} /></div>}
				{since && from && <p className="note-was">{`${from.name} knows by now: ${since.words}`}{since.give && <>{" "}<button type="button" className="note-act" aria-disabled={busy || undefined} onClick={() => void act(() => setInAllRooms(since.words, true, from))}>Change in all rooms</button></>}</p>}
				{from?.name && <div className="note-line"><span className="note-from">From {kept ? <a className="note-from-link" href={appRouteHash({ screen: "room", agentId: from.room })}>{from.name}</a> : from.name}</span></div>}
				{typed !== null && (
					<div className="note-foot">
						{forgetButton}
						<span className="note-foot-ends">
							<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" title="Leave it as it was (Esc)" onClick={() => { setTyped(null); setProblem(null); }}>Cancel</button>
							<button type="button" className="rs-btn rs-btn-primary rs-btn-sm" title="Save (Enter)" disabled={busy || !limit.canSave} onClick={() => void save()}>Save</button>
						</span>
					</div>
				)}
				{typed !== null && limit.line && <p className="note-problem">{limit.line}</p>}
				{wrong}
			</div>
			{typed === null && <span className="note-acts">{forgetButton}</span>}
		</li>
	);
}
