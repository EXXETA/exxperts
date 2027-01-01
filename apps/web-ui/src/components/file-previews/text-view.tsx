import { useEffect, useMemo, useRef, useState } from "react";
import type { FilePlace } from "../../../../web-server/src/file-place";
import { codeLanguage, prepareHighlight } from "../../code-highlight";
import { useColoursLater } from "../../colours-later";
import { type FileHeaders, FileViewLine, useShownFile } from "./file-view";
import { TOO_BIG } from "./file-view-words";
import { useFileZoom } from "./file-zoom";
import { type Near, nearElement, usePlaceInView, useShownPlace } from "./place-in-file";
import { readText } from "./text-letters";
import { t } from "../../words";

/** Past these a file would hold up the page. */
const TEXT_DRAWN_CHARS = 1_000_000, COLOURED_CHARS = 150_000, COLOURED_LINES = 3_000;
/** A long table is drawn this many rows at a time, more as its end comes near. */
const ROWS_AT_A_TIME = 500;
/** A measurement's file can hold thousands of columns: fewer of its rows at a time, and no more columns than anybody scrolls through. */
const CELLS_AT_A_TIME = 20_000, COLUMNS_DRAWN = 500;

/** So much of a table file shows which mark stands between its columns. */
const MARKS_SEEN = 65_536, LINES_SEEN = 50;
/**
 * The mark between a table file's columns: the one that stands equally often in the most of its first lines, a title above
 * them aside. One in fewer than half of the lines, and not in the first, is part of what somebody wrote there. Beside
 * another mark a comma between digits counts for none, as in "Harbour;12,50".
 */
export function csvMark(text: string, tab: boolean): string {
	if (tab) return "\t";
	const lines = text.slice(0, MARKS_SEEN).replace(/"[^"]*"/g, '""').split("\n").filter((line) => line.trim() !== "").slice(0, LINES_SEEN);
	const marks = ["\t", ";"].filter((mark) => lines[0]?.includes(mark) || (lines.some((line) => line.includes(mark)) && lines.filter((line) => line.includes(mark)).length * 2 >= lines.length));
	if (marks.length === 0) return ",";
	const found = [...marks, ","].map((mark) => {
		const often = new Map<number, number>(), counts = lines.map((line) => line.split(mark === "," ? /(?<!\d),|,(?!\d)/ : mark).length - 1);
		for (const count of counts) if (count > 0) often.set(count, (often.get(count) ?? 0) + 1);
		return { mark, alike: Math.max(0, ...often.values()), all: counts.reduce((sum, count) => sum + count, 0) };
	});
	return found.sort((one, two) => two.alike - one.alike || two.all - one.all)[0]!.mark;
}

/** The rows of a CSV or TSV file, whichever of the usual marks separates its columns. */
export function csvRows(text: string, tab: boolean, /** Up to this many, those without a word counted too. */ until = Infinity): string[][] {
	const mark = csvMark(text, tab);
	const rows: string[][] = [];
	let row: string[] = [], cell = "", quoted = false, ended = 0;
	for (let i = 0; i < text.length && ended < until; i++) {
		const c = text[i]!;
		if (quoted) {
			if (c !== '"') cell += c;
			else if (text[i + 1] === '"') { cell += '"'; i++; }
			else quoted = false;
		} else if (c === '"' && cell === "") quoted = true;
		else if (c === mark) { row.push(cell); cell = ""; }
		else if (c === "\n") { ended++; row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
		else cell += c;
	}
	if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
	return rows.filter((cells) => cells.some((value) => value !== ""));
}

export const isNumber = (value: string) => /^[-+]?[€$£]?\s?[\d.,']+\s?[%€$£]?$/.test(value.trim());

/** `most`: no more rows than this, and the line under them says so; without it all of them, drawn as they are scrolled to. */
export function Table({ rows, most, shows }: { rows: string[][]; most?: number; /** The row, its head counted, that is gone to: drawn however far down. */ shows?: number }) {
	const [head, ...body] = useMemo(() => rows.map((row) => row.length > COLUMNS_DRAWN ? row.slice(0, COLUMNS_DRAWN) : row), [rows]);
	const columns = useMemo(() => rows.reduce((widest, row) => Math.max(widest, row.length), 1), [rows]);
	const step = Math.min(ROWS_AT_A_TIME, Math.ceil(CELLS_AT_A_TIME / Math.min(columns, COLUMNS_DRAWN)));
	const [reached, setReached] = useState(step);
	const [end, setEnd] = useState<HTMLElement | null>(null);
	const drawn = most ?? Math.max(reached, shows === undefined ? 0 : shows + BELOW);
	useEffect(() => {
		if (!end) return;
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) setReached((now) => now + step);
		}, { rootMargin: "1200px" });
		observer.observe(end);
		return () => observer.disconnect();
		// Watched anew after each part, or an end still near would not be told again.
	}, [end, reached]);
	const numbers = (head ?? []).map((_, column) => body.length > 0 && body.slice(0, 50).every((row) => !row[column] || isNumber(row[column]!)));
	return (
		<>
			{most === undefined && body.length > 20 && <p className="file-table-count">{t("{rows} rows, {columns} columns", { rows: body.length, columns: rows[0]?.length ?? 0 })}</p>}
			{columns > COLUMNS_DRAWN && <p className="file-table-count">{`The first ${COLUMNS_DRAWN.toLocaleString()} of ${columns.toLocaleString()} columns.`}</p>}
			<table className="file-table" data-shows={shows}>
				<thead><tr>{head?.map((cell, i) => <th key={i} className={numbers[i] ? "is-number" : undefined}>{cell}</th>)}</tr></thead>
				<tbody>{body.slice(0, drawn).map((row, r) => <tr key={r}>{row.map((cell, i) => <td key={i} className={numbers[i] ? "is-number" : undefined}>{cell}</td>)}</tr>)}</tbody>
			</table>
			{most === undefined && body.length > drawn && <span ref={setEnd} aria-hidden="true" />}
			{most !== undefined && body.length > most && <p className="file-table-more">{`The first ${most.toLocaleString()} of ${body.length.toLocaleString()} rows.`}</p>}
		</>
	);
}

function Code({ text, name }: { text: string; name: string }) {
	const code = text.replace(/\r\n/g, "\n").replace(/\n$/, ""), lines = useMemo(() => code.split("\n"), [code]);
	const language = code.length <= COLOURED_CHARS && lines.length <= COLOURED_LINES ? codeLanguage(name) : undefined;
	useEffect(() => { if (language) prepareHighlight(language); }, [language]);
	const coloured = useColoursLater(language, code, false);
	return (
		<pre className="file-code" style={{ ["--digits" as string]: String(lines.length).length }}>
			{lines.map((line, i) => (
				<span className="file-code-line" key={i}>{coloured?.lines[i]?.map((token, at) => <span key={at} style={{ color: token.color, fontStyle: token.fontStyle === 1 ? "italic" : undefined }}>{token.content}</span>) ?? line}{"\n"}</span>
			))}
		</pre>
	);
}

/** Words read from the screen (desktop/ask-page.tsx): lines with columns as the table they were, the others as they stand. */
function ScreenWords({ text }: { text: string }) {
	const parts: { rows: string[][]; words: string }[] = [];
	for (const line of text.split("\n")) {
		const cells = line.split("\t"), last = parts.at(-1), inTable = cells.length > 1;
		if (!last || inTable !== last.rows.length > 0) parts.push({ rows: inTable ? [cells] : [], words: line });
		else if (inTable) last.rows.push(cells);
		else last.words += `\n${line}`;
	}
	return <>{parts.map(({ rows, words }, at) => rows.length > 0 ? <Table key={at} rows={rows} /> : words.trim() && <p key={at} className="file-said">{words.trim()}</p>)}</>;
}
const FROM_THE_SCREEN = /\/From%20the%20screen[^/]*\.txt(?:\/|$|\?)/;

/** Rows drawn below one that is gone to, so it doesn't stand at the end. */
const BELOW = 60;

/** Where the line a place names is drawn: a row, a line of code, or its part of a note's text. */
function nearLine(view: HTMLElement, place: FilePlace): Near | null {
	const row = view.querySelector<HTMLElement>("table[data-shows]")?.dataset.shows;
	if (row !== undefined) return nearElement(view.querySelectorAll("tr")[Number(row)]);
	const line = Number(place.at) - 1;
	const code = view.querySelectorAll(".file-code-line")[line];
	if (code) return nearElement(code);
	const words = view.querySelector(".file-plain")?.firstChild;
	if (!(words instanceof Text)) return null;
	const lines = words.data.split("\n");
	if (!(line >= 0 && line < lines.length)) return null;
	const from = lines.slice(0, line).reduce((sum, each) => sum + each.length + 1, 0);
	const range = document.createRange();
	range.setStart(words, from);
	range.setEnd(words, from + lines[line]!.length);
	return { range };
}

/** A text file drawn as what it is: a table for CSV, coloured lines for code, a readable page for notes. Never read as markup. */
export function TextView({ url, fileKey, headers, extension, words }: { url: string; fileKey: string; headers?: FileHeaders; extension: string; /** What it holds, known already. */ words?: string }) {
	const shown = useShownFile(url, fileKey, readText, headers, words), zoom = useFileZoom();
	const view = useRef<HTMLDivElement>(null), opened = useShownPlace();
	const text = useMemo(() => (shown.state === "shown" ? shown.data.replace(/^\uFEFF/, "") : ""), [shown]);
	const table = extension === ".csv" || extension === ".tsv";
	// Lines without a word have no row here, but count in the file.
	const row = table && opened && Number(opened.place.at) > 0 ? csvRows(text, extension === ".tsv", Number(opened.place.at)).length - 1 : undefined;
	usePlaceInView(view, shown, nearLine);
	if (shown.state === "loading") return <div className="file-view-loading" aria-busy="true" />;
	if (shown.state === "failed") return <FileViewLine line={shown.line} />;
	if (shown.data.length > TEXT_DRAWN_CHARS) return <FileViewLine line={TOO_BIG} />;
	if (table) return <div ref={view} className="file-text" style={{ zoom }}><Table rows={csvRows(text, extension === ".tsv")} {...(row === undefined ? {} : { shows: row })} /></div>;
	if (extension !== ".txt") return <div ref={view} className="file-text" style={{ zoom }}><Code text={text} name={extension.slice(1)} /></div>;
	if (FROM_THE_SCREEN.test(url)) return <div ref={view} className="file-text" style={{ zoom }}><ScreenWords text={text} /></div>;
	// Columns lined up with spaces need letters of one width.
	return <div ref={view} className="file-text" style={{ zoom }}><div className={`file-plain${/\S {3,}\S|\t/.test(text) ? " is-aligned" : ""}`}>{text}</div></div>;
}
