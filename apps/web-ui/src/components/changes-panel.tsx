import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeWords, FileChanged, FileStep } from "../../../web-server/src/room-folder-shapes";
import { changesSaid, changeWords, undoChanges, useChanges } from "../answer-changes";
import { didSaid, fileNameOf, folderOf } from "./changes-line";
import { humanSize } from "./file-line";
import { FileMark } from "./file-peek";
import { ChangeLine, type ChangeRow, changeRows, changeSaid, MOST_ROWS, wordsShown } from "./file-versions";
import { BackArrowIcon, CloseIcon, FolderIcon } from "./icons";

/** Lines of a file that stand here before Show all. */
const FIRST_LINES = 8;
/** Past this an earlier version isn't kept (web-server room-file-versions.ts): what stood there goes to the deleted files. */
const VERSION_BYTES = 10 * 1024 * 1024;

type Rows = ChangeRow[] | "none";

/** What changed in one file, line by line: a new one's lines are those it has, a deleted one's those it had. */
function rowsOf(file: FileChanged, { before, after }: ChangeWords): Rows {
	const words = (lines: string[] | null) => (lines === null ? null : wordsShown(file.path, lines));
	const [was, is] = [words(before), words(after)];
	const lines = file.did === "new" ? is?.filter((line) => line.trim()).map((text): ChangeRow => ({ kind: "add", text }))
		: file.did === "deleted" ? was?.filter((line) => line.trim()).map((text): ChangeRow => ({ kind: "same", text }))
		: was && is ? changeRows(was, is) : undefined;
	return lines?.length ? lines : "none";
}

/** Reads a file's words once its place comes near: an answer may have changed hundreds. */
function useRows(roomId: string, steps: readonly FileStep[], file: FileChanged): { ref: (element: HTMLElement | null) => void; rows: Rows | null } {
	const [element, setElement] = useState<HTMLElement | null>(null);
	const [rows, setRows] = useState<Rows | null>(null);
	useEffect(() => {
		if (!file.compares || !element) return;
		let left = false;
		const observer = new IntersectionObserver((entries) => {
			if (!entries.some((entry) => entry.isIntersecting)) return;
			observer.disconnect();
			changeWords(roomId, steps, file.real).then((words) => { if (!left) setRows(rowsOf(file, words)); }, () => { if (!left) setRows("none"); });
		}, { rootMargin: "400px" });
		observer.observe(element);
		return () => { left = true; observer.disconnect(); };
	}, [element, file.real, file.compares]);
	return { ref: setElement, rows: file.compares ? rows : "none" };
}

const LOST: Record<NonNullable<FileChanged["lost"]>, string> = {
	large: "It was too large to keep, so this can't be undone.",
	past: "How it was isn't kept any more, so this can't be undone.",
	unseen: "How it was couldn't be kept, so this can't be undone.",
};

/** What stands under a file's name beside what was done to it: only where there is something to know. */
function noteOf(file: FileChanged): string | null {
	if (file.stands === "gone") return "Moved or deleted since";
	if (file.lost) return LOST[file.lost];
	if (file.stands === "taken") return "Another file has its name now. Undo puts this one beside it.";
	if (file.stands === "later") return file.keeps ? "Changed again since. Undo keeps that." : file.since === "room" ? "The room changed it again in a later answer." : "Changed again since.";
	return null;
}

/** What the person gives up by an undo that can't keep what was changed since, and where it stays. */
function lossOf(file: FileChanged): string {
	const who = file.since === "room" ? "The room changed this file again in a later answer." : "This file was changed again since.";
	const waits = file.did === "new" || (file.bytes ?? 0) > VERSION_BYTES;
	return `${who} Undo takes that away too. ${waits ? "The file as it is now stays under Deleted files in Files for 30 days." : "The file as it is now stays among its earlier versions."}`;
}

interface Acts {
	busy: boolean;
	/** Why an undo left this file as it is. */
	left?: string;
	beside?: string;
	onUndo: (to: "before" | "after", anyway?: string) => void;
	onOpen?: () => void;
}

function ChangedFile({ roomId, steps, file, asks, onAsks, busy, left, beside, onUndo, onOpen }: Acts & { roomId: string; steps: readonly FileStep[]; file: FileChanged; asks: boolean; onAsks: (asks: boolean) => void }) {
	const { ref, rows } = useRows(roomId, steps, file);
	const [all, setAll] = useState(false);
	const name = fileNameOf(file.path), folder = folderOf(file.path), undone = file.stands === "undone";
	const shown = rows && rows !== "none" ? (all ? rows.slice(0, MOST_ROWS) : rows.length > FIRST_LINES + 2 ? rows.slice(0, FIRST_LINES) : rows) : [];
	const counted = rows && rows !== "none" && (file.did === "changed" || file.changed) ? changeSaid(rows) : "";
	const did = file.did === "changed" ? counted || didSaid(file) : file.did === "new" && file.bytes !== undefined ? `New, ${humanSize(file.bytes)}` : didSaid(file);
	const what = undone ? "Undone" : file.stands === "same" ? "As it was before the answer" : did;
	const note = noteOf(file), question = asks && file.stands === "later" && !file.keeps && file.undo;
	return (
		<section className={`ch-file${undone ? " is-undone" : ""}`} aria-label={name} ref={ref}>
			<div className="ch-head">
				<button type="button" className="ch-name" disabled={!onOpen} title={onOpen ? `Open ${name}` : file.real} onClick={onOpen}>
					<span className="file-thumb">{file.files ? <FolderIcon size={20} /> : <FileMark name={name} />}</span>
					<span className="ch-words">
						<span className="ch-title">{name}</span>
						<span className="ch-what">{what}{folder && file.did !== "moved" ? ` · ${folder}` : ""}</span>
					</span>
				</button>
				{file.undo && !question && <button type="button" className="rs-btn rs-btn-sm" disabled={busy} aria-label={`Undo ${name}`} onClick={() => (file.stands === "later" && !file.keeps ? onAsks(true) : onUndo("before"))}>Undo</button>}
				{file.redo && <button type="button" className="rs-btn rs-btn-sm" disabled={busy} aria-label={`Redo ${name}`} onClick={() => onUndo("after")}>Redo</button>}
			</div>
			{question ? (
				<div className="ch-ask" role="group" aria-label={`Undo ${name} anyway?`}>
					<p>{lossOf(file)}</p>
					<div>
						<button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => onUndo("before", file.now)}>Undo anyway</button>
						<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" disabled={busy} onClick={() => onAsks(false)}>Leave it</button>
					</div>
				</div>
			) : (left ?? (beside ? `It came back as ${beside}, as another file has its name now.` : note)) && <p className="ch-note" role={left ? "alert" : undefined}>{left ?? (beside ? `It came back as ${beside}, as another file has its name now.` : note)}</p>}
			{rows === null && <div className="fv-lines ch-waits" aria-hidden="true" />}
			{shown.length > 0 && !undone && (
				<div className="fv-lines">
					{shown.map((row, at) => <ChangeLine key={at} row={row} />)}
					{!all && rows !== "none" && shown.length < rows!.length && <button type="button" className="ch-all" onClick={() => setAll(true)}>{`Show all ${Math.min(rows!.length, MOST_ROWS).toLocaleString("en-GB")} lines`}</button>}
					{all && rows !== "none" && rows!.length > MOST_ROWS && <p className="fv-note">There is more. Open the file to see all of it.</p>}
				</div>
			)}
		</section>
	);
}

const ORDER: Record<FileChanged["did"], number> = { changed: 0, new: 1, moved: 2, deleted: 3 };
const DIDNT_WORK = "That didn't work. The files are as they were.";

/** All files an answer or a job touched, beside the chat: what changed in each, and the way back for one or all. */
export function ChangesPanel({ roomId, steps, onOpenFile, backLabel, onBack, onClose }: { roomId: string; steps: readonly FileStep[]; onOpenFile: (path: string, showChanges: boolean) => Promise<void>; backLabel?: string; onBack?: () => void; onClose: () => void }) {
	const { now, failed, again } = useChanges(roomId, steps, true);
	const [busy, setBusy] = useState(false);
	const [said, setSaid] = useState<string | null>(null);
	const [left, setLeft] = useState<ReadonlyMap<string, string>>(new Map());
	const [beside, setBeside] = useState<ReadonlyMap<string, string>>(new Map());
	const [asks, setAsks] = useState<ReadonlySet<string>>(new Set());
	const body = useRef<HTMLDivElement>(null);
	useEffect(() => { body.current?.focus({ preventScroll: true }); }, []);
	// In the order the line under the answer tells them.
	const files = useMemo(() => [...now?.files ?? []].sort((a, b) => ORDER[a.did] - ORDER[b.did]), [now]);
	const back = files.filter((file) => file.undo), forth = files.filter((file) => file.redo);
	const ask = (real: string, yes: boolean) => setAsks((was) => { const next = new Set(was); if (yes) next.add(real); else next.delete(real); return next; });
	const undo = async (to: "before" | "after", file?: FileChanged, anyway?: string) => {
		setBusy(true);
		setSaid(null);
		try {
			const after = await undoChanges(roomId, steps, to, file ? { paths: [file.real], ...(anyway ? { anyway: { [file.real]: anyway } } : {}) } : {});
			const later = after.left.filter((each) => each.why === "later");
			setLeft((was) => new Map([...[...was].filter(([real]) => file && real !== file.real), ...after.left.filter((each) => each.why === "failed").map((each) => [each.real, each.words] as const)]));
			setBeside((was) => new Map([...[...was].filter(([real]) => file && real !== file.real), ...after.beside.map((each) => [each.real, each.name] as const)]));
			setAsks(new Set(later.map((each) => each.real)));
			if (!file && later.length) setSaid(later.length === 1 ? "One file is left as it is and asks you below." : `${later.length} files are left as they are and ask you below.`);
		} catch {
			setSaid(DIDNT_WORK);
		} finally {
			setBusy(false);
		}
	};
	const open = (file: FileChanged) => {
		if (file.files || file.stands === "gone" || (file.did === "deleted") !== (file.stands === "undone") && (file.did === "deleted" || file.did === "new")) return undefined;
		return () => { setSaid(null); onOpenFile(file.stands === "undone" && file.from ? file.from : file.real, file.did === "changed" && file.stands !== "undone").catch(() => setSaid("That file couldn't be opened.")); };
	};
	const title = useMemo(() => changesSaid(files, now?.more), [now]);
	return (
		<aside className="artifact-viewer changes-panel" aria-label="What changed">
			<header className="artifact-viewer-head">
				{onBack && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-back" onClick={onBack} aria-label={backLabel} title={backLabel}><BackArrowIcon /></button>}
				<div className="artifact-viewer-provenance"><div className="artifact-viewer-template">What changed</div></div>
				<div className="artifact-viewer-head-right"><button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-close" onClick={onClose} aria-label="Close" title="Close"><CloseIcon size={16} /></button></div>
			</header>
			<div className="ch-body" ref={body} tabIndex={-1} aria-busy={busy || !now}>
				{now && (
					<>
						<div className="fv-head">
							<div className="fv-title"><h3>{title}</h3></div>
							{files.length > 1 && (back.length > 0
								? <button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => void undo("before")}>Undo all</button>
								: forth.length > 0 && <button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => void undo("after")}>Redo all</button>)}
						</div>
						{said && <p className="ch-said" role="alert">{said}</p>}
						{files.map((file) => (
							<ChangedFile key={file.real} roomId={roomId} steps={steps} file={file} busy={busy} left={left.get(file.real)} beside={beside.get(file.real)} asks={asks.has(file.real)} onAsks={(yes) => ask(file.real, yes)} onUndo={(to, anyway) => void undo(to, file, anyway)} onOpen={open(file)} />
						))}
						{(now.more > 0 || now.past) && <p className="ch-note">{now.more > 0 ? `${now.more.toLocaleString("en-GB")} more were changed than can be listed here.` : "Some of these changes are older than 30 days, so they aren't kept any more."}</p>}
					</>
				)}
				{!now && failed && <p className="ch-said" role="alert">This list couldn't be read. <button type="button" className="rs-btn rs-btn-sm" onClick={again}>Try again</button></p>}
			</div>
		</aside>
	);
}
