import { useEffect, useMemo, useSyncExternalStore } from "react";
import { codeLanguage, colourLines, highlightVersion, prepareHighlight, subscribeHighlight } from "../../code-highlight";
import { type FileHeaders, FileViewLine, useShownFile } from "./file-view";
import { TOO_BIG } from "./file-view-words";
import { useFileZoom } from "./file-zoom";

/** Past these a file would hold up the page. */
const TEXT_DRAWN_CHARS = 1_000_000, COLOURED_CHARS = 150_000, COLOURED_LINES = 3_000, ROWS_DRAWN = 1_000;

const readText = (response: Response) => response.text();

/** The rows of a CSV or TSV file, whichever of the usual marks separates its columns. */
export function csvRows(text: string, tab: boolean): string[][] {
	const first = text.slice(0, text.indexOf("\n") < 0 ? text.length : text.indexOf("\n")).replace(/"[^"]*"/g, "");
	const mark = tab ? "\t" : [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
	const rows: string[][] = [];
	let row: string[] = [], cell = "", quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!;
		if (quoted) {
			if (c !== '"') cell += c;
			else if (text[i + 1] === '"') { cell += '"'; i++; }
			else quoted = false;
		} else if (c === '"' && cell === "") quoted = true;
		else if (c === mark) { row.push(cell); cell = ""; }
		else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
		else cell += c;
	}
	if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
	return rows.filter((cells) => cells.some((value) => value !== ""));
}

const isNumber = (value: string) => /^[-+]?[€$£]?\s?[\d.,']+\s?[%€$£]?$/.test(value.trim());

function Table({ rows }: { rows: string[][] }) {
	const [head, ...body] = rows;
	const numbers = (head ?? []).map((_, column) => body.length > 0 && body.slice(0, 50).every((row) => !row[column] || isNumber(row[column]!)));
	return (
		<>
			<table className="file-table">
				<thead><tr>{head?.map((cell, i) => <th key={i} className={numbers[i] ? "is-number" : undefined}>{cell}</th>)}</tr></thead>
				<tbody>{body.slice(0, ROWS_DRAWN).map((row, r) => <tr key={r}>{row.map((cell, i) => <td key={i} className={numbers[i] ? "is-number" : undefined}>{cell}</td>)}</tr>)}</tbody>
			</table>
			{body.length > ROWS_DRAWN && <p className="file-table-more">{`The first ${ROWS_DRAWN.toLocaleString()} of ${body.length.toLocaleString()} rows.`}</p>}
		</>
	);
}

function Code({ text, name }: { text: string; name: string }) {
	const code = text.replace(/\r\n/g, "\n").replace(/\n$/, ""), lines = useMemo(() => code.split("\n"), [code]);
	const language = code.length <= COLOURED_CHARS && lines.length <= COLOURED_LINES ? codeLanguage(name) : undefined;
	const loaded = useSyncExternalStore(subscribeHighlight, highlightVersion, highlightVersion);
	useEffect(() => { if (language) prepareHighlight(language); }, [language]);
	const coloured = useMemo(() => (language ? colourLines(undefined, language, code) : undefined), [language, code, loaded]);
	return (
		<pre className="file-code" style={{ ["--digits" as string]: String(lines.length).length }}>
			{lines.map((line, i) => (
				<span className="file-code-line" key={i}>{coloured?.lines[i]?.map((token, t) => <span key={t} style={{ color: token.color, fontStyle: token.fontStyle === 1 ? "italic" : undefined }}>{token.content}</span>) ?? line}{"\n"}</span>
			))}
		</pre>
	);
}

/** A text file drawn as what it is: a table for CSV, coloured lines for code, a readable page for notes. Never read as markup. */
export function TextView({ url, fileKey, headers, extension }: { url: string; fileKey: string; headers?: FileHeaders; extension: string }) {
	const shown = useShownFile(url, fileKey, readText, headers), zoom = useFileZoom();
	if (shown.state === "loading") return <div className="file-view-loading" aria-busy="true" />;
	if (shown.state === "failed") return <FileViewLine line={shown.line} />;
	if (shown.data.length > TEXT_DRAWN_CHARS) return <FileViewLine line={TOO_BIG} />;
	const text = shown.data.replace(/^﻿/, "");
	if (extension === ".csv" || extension === ".tsv") return <div className="file-text" style={{ zoom }}><Table rows={csvRows(text, extension === ".tsv")} /></div>;
	if (extension !== ".txt") return <div className="file-text" style={{ zoom }}><Code text={text} name={extension.slice(1)} /></div>;
	// Columns lined up with spaces need letters of one width.
	return <div className="file-text" style={{ zoom }}><div className={`file-plain${/\S {3,}\S|\t/.test(text) ? " is-aligned" : ""}`}>{text}</div></div>;
}
