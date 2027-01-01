// A note forgotten in the panel, for the moment its row still stands: its words crossed out, with Undo. Forget keeps the
// note under Archived notes, in full, which someone who forgets a private one doesn't expect and would never see. So the
// way to have it gone stands right here too, with the same question the archive asks.

import { useEffect, useRef, useState } from "react";
import { apiErrorCode } from "../api";
import { deleteNotesForGood } from "../memory-entries-api";
import { FORGOTTEN_ROW, UNDO_LABEL } from "../memory-panel-words";
import { ARCHIVE_DELETE_WAITS_LINE, ARCHIVE_PRESS_FAILED_LINE, archiveDeleteCopy, oneLineWords } from "../memory-surface-copy";
import type { EntryCard } from "../types";

export function ForgottenNoteRow({ room, entry, height, sending, sharedServer, archived, onUndo, onAsking, onDeleted }: {
	room: string;
	entry: EntryCard;
	height?: number;
	sending: boolean;
	sharedServer: boolean;
	/** The Forget while it is on its way: whether it landed. */
	archived: () => Promise<boolean> | undefined;
	onUndo: () => void;
	/** The question stands: the row waits for its answer. */
	onAsking: (asking: boolean) => void;
	onDeleted: () => void;
}) {
	const [sure, setSure] = useState(false);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const box = useRef<HTMLLIElement>(null);
	const copy = archiveDeleteCopy(sharedServer);
	const ask = (asking: boolean) => {
		setSure(asking);
		setProblem(null);
		onAsking(asking);
		if (!asking) requestAnimationFrame(() => box.current?.querySelector("button")?.focus());
	};
	const done = useRef(onAsking);
	done.current = onAsking;
	useEffect(() => () => done.current(false), []);
	const remove = async () => {
		setBusy(true);
		setProblem(null);
		try {
			if (await archived() === false) return onAsking(false);
			await deleteNotesForGood(room, [entry]);
			onDeleted();
		} catch (error) {
			const code = apiErrorCode(error);
			setProblem(code === "memory_room_busy" ? ARCHIVE_DELETE_WAITS_LINE : code === "memory_delete_changed" ? (error as Error).message : ARCHIVE_PRESS_FAILED_LINE);
			setBusy(false);
		}
	};
	return (
		<li ref={box} data-note={entry.id} data-in-topic={entry.topic} className={`note is-gone${sure ? " is-asking" : ""}`} style={{ minHeight: height }}>
			{sure ? (
				<div className="note-sure" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); ask(false); } }}>
					<span role={problem ? "alert" : undefined}>{problem ?? copy.question([{ id: entry.id }])}</span>
					<button type="button" autoFocus className="rs-btn rs-btn-quiet rs-btn-sm" onClick={() => ask(false)}>Keep it</button>
					<button type="button" className="rs-btn rs-btn-danger rs-btn-sm" disabled={busy} onClick={() => void remove()}>{busy ? "Deleting…" : "Delete"}</button>
				</div>
			) : (
				<>
					<span>{sending ? "Saving…" : FORGOTTEN_ROW}<q>{oneLineWords(entry.text)}</q></span>
					{!sharedServer && <button type="button" onClick={() => ask(true)}>{copy.label}</button>}
					<button type="button" className="note-gone-undo" onClick={onUndo}>{UNDO_LABEL}</button>
				</>
			)}
		</li>
	);
}
