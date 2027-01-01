import { useEffect, useMemo, useState } from "react";
import { onCameBack } from "../came-back";
import type { KeptVersion, KeptVersions } from "../../../web-server/src/room-folder-shapes";
import { fileVersions, goBackTo, isGone, onFolderFilesChanged, versionWords } from "../folder-changes";
import { type DiffLine, diffLines, diffWords } from "../memory-diff";
import { markdownWords } from "./file-peek";
import { clockTime } from "../clock";
import { dayLocale } from "../person-locale";
import { plural, t } from "../words";

/**
 * What the room changed in a file of its folder, one change at a time, and the way back: the panel's file view turns to
 * this and back. Words are compared line by line as the file shows them, never with the signs it is written with.
 */

/** The versions of a file on show, read again when the room or the person changed it, and when the person comes back to the app; none where nothing is kept, and "gone" once the file was moved or deleted. */
export function useFileVersions(file: { roomId: string; path: string } | undefined, again: string): KeptVersions | "gone" | null {
	const [read, setRead] = useState<{ key: string; versions: KeptVersions | "gone" } | null>(null);
	const key = file ? `${file.roomId}\n${file.path}` : "";
	const [changed, setChanged] = useState(0);
	useEffect(() => onFolderFilesChanged((roomId) => { if (roomId === file?.roomId) setChanged((n) => n + 1); }), [file?.roomId]);
	useEffect(() => onCameBack(() => setChanged((n) => n + 1)), []);
	useEffect(() => {
		if (!file) return;
		let left = false;
		fileVersions(file.roomId, file.path).catch((e: unknown) => (isGone(e) ? "gone" as const : null)).then((versions) => { if (!left && versions) setRead({ key, versions }); });
		return () => { left = true; };
	}, [key, again, changed]);
	return read?.key === key ? read.versions : null;
}

/** How often the file changed since the first version kept of it. */
interface Change<Version> { before: Version; now: Version }

/** The changes of a file, or of a skill, oldest first. Going back and forth in one go is one change, and none where it ended as it began. */
export function changesIn<Version extends { id: string; by: string }>(all: readonly Version[]): Change<Version>[] {
	const changes: Change<Version>[] = [];
	for (let at = 1; at < all.length; at++) {
		const before = all[at - 1]!;
		if (all[at]!.by === "back") while (all[at + 1]?.by === "back") at += 1;
		if (all[at]!.by !== "back" || all[at]!.id !== before.id) changes.push({ before, now: all[at]! });
	}
	return changes;
}

export const changesOf = (versions: KeptVersions | null): number => (versions ? changesIn(versions.versions).length : 0);

export const changedTimes = (changes: number): string => (changes === 1 ? "Changed once" : `Changed ${changes} times`);

export function moment(at: number): string {
	const day = new Date(at), now = new Date(), before = new Date(now);
	before.setDate(before.getDate() - 1);
	const time = clockTime(day.toISOString());
	return day.toDateString() === now.toDateString() ? `Today ${time}` : day.toDateString() === before.toDateString() ? `Yesterday ${time}` : `${day.toLocaleDateString(dayLocale(), { day: "numeric", month: "short" })}, ${time}`;
}

const DID: Record<KeptVersion["by"], string> = { room: "The room changed it", person: "You changed it", back: "You went back" };

/** One line of a change: the line now with its new words marked, or one that was added or taken away. */
export type ChangeRow = { kind: "same" | "add" | "del"; text: string } | { kind: "changed"; words: DiffLine[] } | { kind: "gap" };

const AROUND = 1;
/** Past this a change is shown in part: the file itself has the rest. */
export const MOST_ROWS = 400;

/** How alike two lines are, from 0 to 1, by the words they share: what came and what went in one place counts once. */
const alike = (words: readonly DiffLine[]): number => {
	const count = (type: DiffLine["type"]) => words.filter((word) => word.type === type).length;
	return words.length ? count("same") / (count("same") + Math.max(count("add"), count("del"))) : 0;
};
const ALIKE_ENOUGH = 0.4;
/** Past this many lines in one place each is told by itself: a passage written anew isn't lines changed. */
const MOST_PAIRED = 60;

/** The lines taken away and those added in one place, in the order they stand, each pair much alike as one changed line. */
function paired(gone: readonly string[], come: readonly string[]): ChangeRow[] {
	const rows: ChangeRow[] = [];
	const add = (text: string) => { if (text.trim()) rows.push({ kind: "add", text }); };
	let next = 0;
	for (const was of gone) {
		let best: { at: number; how: number; words: DiffLine[] } | null = null;
		if (gone.length + come.length <= MOST_PAIRED) for (let at = next; at < come.length; at += 1) {
			const words = diffWords(was, come[at]!), how = alike(words);
			if (how >= ALIKE_ENOUGH && how > (best?.how ?? 0)) best = { at, how, words };
		}
		if (!best) { if (was.trim()) rows.push({ kind: "del", text: was }); continue; }
		for (const line of come.slice(next, best.at)) add(line);
		rows.push({ kind: "changed", words: best.words });
		next = best.at + 1;
	}
	for (const line of come.slice(next)) add(line);
	return rows;
}

/** Words that came or went one after the other, as one. */
const joined = (words: readonly DiffLine[]): DiffLine[] => words.reduce<DiffLine[]>((all, word) => {
	const last = all.at(-1);
	if (last?.type === word.type) all[all.length - 1] = { ...last, text: `${last.text} ${word.text}` };
	else all.push(word);
	return all;
}, []);

/** What changed, counted for a person: "2 lines changed, 1 added". */
export function changeSaid(rows: readonly ChangeRow[]): string {
	const of = (kind: ChangeRow["kind"]) => rows.filter((row) => row.kind === kind).length;
	return linesSaid({ added: of("add"), removed: of("del"), changed: of("changed") });
}
export const linesSaid = ({ added, removed, changed }: { added: number; removed: number; changed: number }): string =>
	([["changed", changed], ["added", added], ["removed", removed]] as const).filter(([, count]) => count > 0)
		.map(([did, count], at) => did === "changed" ? plural(count, "{n} line changed|{n} lines changed")
			: did === "added" ? at === 0 ? plural(count, "{n} line added|{n} lines added") : plural(count, "{n} added|{n} added")
			: at === 0 ? plural(count, "{n} line removed|{n} lines removed") : plural(count, "{n} removed|{n} removed")).join(", ");

/** The lines that changed with one line around them; a line taken away beside one added that is much like it reads as that line changed. */
export function changeRows(before: readonly string[], after: readonly string[]): ChangeRow[] {
	const lines = diffLines(before.join("\n"), after.join("\n"));
	const rows: ChangeRow[] = [];
	for (let at = 0; at < lines.length;) {
		if (lines[at]!.type === "same") { rows.push({ kind: "same", text: lines[at]!.text }); at += 1; continue; }
		const gone: string[] = [], come: string[] = [];
		while (at < lines.length && lines[at]!.type !== "same") { (lines[at]!.type === "del" ? gone : come).push(lines[at]!.text); at += 1; }
		for (const row of paired(gone, come)) rows.push(row);
	}
	const near = rows.map((_, at) => rows.slice(Math.max(0, at - AROUND), at + AROUND + 1).some((row) => row.kind !== "same"));
	const shown: ChangeRow[] = [];
	rows.forEach((row, at) => {
		if (near[at]) { if (row.kind !== "same" || row.text.trim()) shown.push(row); } else if (shown.length && shown.at(-1)!.kind !== "gap") shown.push({ kind: "gap" });
	});
	if (shown.at(-1)?.kind === "gap") shown.pop();
	return shown;
}

/** A file's lines as they are compared. A slide goes without its number: one put in would otherwise read as every later slide changed. */
export const wordsShown = (name: string, lines: string[]): string[] => (/\.md$/i.test(name) ? lines.map((line) => markdownWords(line))
	: /\.pptx$/i.test(name) ? lines.map((line) => (/^\[slide \d+\]\s*$/.test(line) ? t("Slide without a title") : line.replace(/^\[slide \d+\] /, ""))) : lines);

const cellsApart = (text: string): string => text.replaceAll("\t", "  ·  ");

export function ChangeLine({ row }: { row: ChangeRow }) {
	if (row.kind === "gap") return <div className="fv-gap" aria-hidden="true">⋯</div>;
	if (row.kind === "changed") {
		return (
			<p className="fv-line is-changed">
				{joined(row.words).map((word, at) => (word.type === "same" ? `${word.text} ` : word.type === "add" ? <span key={at}><ins>{word.text}</ins> </span> : <span key={at}><del>{word.text}</del> </span>))}
			</p>
		);
	}
	const text = cellsApart(row.text);
	return <p className={`fv-line is-${row.kind}`}>{row.kind === "add" ? <ins>{text}</ins> : row.kind === "del" ? <del>{text}</del> : text}</p>;
}

/** The changes of one file, the newest on show, each with the way back to how the file was before it. */
export function FileVersionsView({ file, versions, onWentBack }: { file: { roomId: string; path: string; name: string }; versions: KeptVersions; /** The file is as an earlier version had it: the panel shows it. `from` takes it back again. */ onWentBack: (from: string) => void }) {
	const all = useMemo(() => changesIn(versions.versions), [versions]);
	const [picked, setPicked] = useState<number | null>(null);
	const at = picked !== null && picked < all.length ? picked : all.length - 1;
	const { now, before } = all[at] ?? {};
	const [words, setWords] = useState<ReadonlyMap<string, string[] | null>>(new Map());
	const [failed, setFailed] = useState<string | null>(null);
	const [going, setGoing] = useState(false);
	const wanted = [now?.id, before?.id].filter((id): id is string => id !== undefined && versions.compares);
	useEffect(() => {
		let gone = false;
		for (const id of new Set(wanted)) {
			if (words.has(id)) continue;
			versionWords(file.roomId, file.path, id).catch(() => null).then((lines) => { if (!gone) setWords((known) => new Map(known).set(id, lines)); });
		}
		return () => { gone = true; };
	}, [file.roomId, file.path, wanted.join()]);
	const [is, was] = [now && words.get(now.id), before && words.get(before.id)];
	const rows = useMemo(() => {
		if (!is || !was) return null;
		return changeRows(wordsShown(file.name, was), wordsShown(file.name, is));
	}, [is, was, file.name]);
	if (!now || !before) return null;
	const goBack = async () => {
		setGoing(true);
		setFailed(null);
		try {
			const { from } = await goBackTo(file.roomId, file.path, before.id, versions.versions.at(-1)!.id);
			onWentBack(from);
		} catch (error) {
			setFailed(error instanceof Error && error.message ? error.message : "That didn't work. The file is as it was.");
			setGoing(false);
		}
	};
	const newest = at === all.length - 1;
	return (
		<div className="artifact-viewer-body fv">
			{all.length > 1 && (
				<ol className="fv-list" aria-label={`Changes to ${file.name}`}>
					{all.map(({ now: version }, index) => ({ version, index })).reverse().map(({ version, index }) => (
						<li key={`${index}:${version.id}`}>
							<button type="button" className="fv-pick" aria-current={index === at} onClick={() => { setPicked(index); setFailed(null); }}>
								<span className="fv-when">{moment(version.at)}</span>
								<span className="fv-who">{DID[version.by]}</span>
							</button>
						</li>
					))}
				</ol>
			)}
			<div className="fv-change">
				<div className="fv-head">
					<div className="fv-title">
						<h3>{(rows && changeSaid(rows)) || DID[now.by]}</h3>
						{all.length === 1 && <p>{rows?.length ? `${DID[now.by]}, ${moment(now.at).replace(/^[TY]/, (letter) => letter.toLowerCase())}` : moment(now.at)}</p>}
					</div>
					<button type="button" className="rs-btn rs-btn-sm" disabled={going} onClick={() => void goBack()}>{newest ? "Undo this change" : "Go back to before this"}</button>
				</div>
				{failed && <p className="fv-note" role="alert">{failed}</p>}
				{!versions.compares ? <p className="fv-note">What changed inside this kind of file can't be told here. You can still go back to how it was.</p>
					: rows === null ? (is === undefined || was === undefined ? <p className="fv-note" aria-busy="true">Comparing…</p> : <p className="fv-note">These two versions can't be compared here. You can still go back to how the file was.</p>)
					: rows.length === 0 ? <p className="fv-note">The words are the same. Only how it looks changed.</p>
					: <div className="fv-lines">{rows.slice(0, MOST_ROWS).map((row, index) => <ChangeLine key={index} row={row} />)}{rows.length > MOST_ROWS && <p className="fv-note">There is more. Open the file to see all of it.</p>}</div>}
			</div>
		</div>
	);
}
