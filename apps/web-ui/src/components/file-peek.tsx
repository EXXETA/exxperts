import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { PLAIN_TEXT_PREVIEW_EXTENSIONS } from "../../../web-server/src/plain-text-preview";
import { csvRows } from "./file-previews/text-view";
import type { FileHeaders } from "./file-previews/file-view";
import { pdfTools } from "./file-previews/pdf-tools";
import { lettersOf, readText } from "./file-previews/text-letters";

/**
 * A look inside a file without opening it: the picture, a PDF's first page, a sheet's first rows or a document's first
 * lines, on its card in the chat and in Files. A kind with nothing to show has its mark alone (FileMark).
 */

/** Where a file's bytes and, for a Word, Excel or PowerPoint file, its first lines are read. `save` tells one save of it from the next. */
export interface PeekSource {
	name: string;
	url: string;
	/** The server's reading of its first lines; none on a shared server. */
	linesUrl?: string;
	headers?: FileHeaders;
	save: string;
}

type PeekKind = "picture" | "pdf" | "sheet" | "words" | "text" | "table";
type Peek = { is: "drawn"; canvas: HTMLCanvasElement } | { is: "table"; rows: string[][] } | { is: "words" | "text"; text: string } | null;

/** A name's ending in small letters, with its dot; empty for a name without one. */
export const fileExtension = (name: string): string => /\.[^.]+$/.exec(name)?.[0].toLowerCase() ?? "";
const PICTURES = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const SLIDES = new Set([".pptx", ".potx"]);

function peekKind(source: PeekSource): PeekKind | null {
	const extension = fileExtension(source.name);
	if (PICTURES.has(extension)) return "picture";
	if (extension === ".pdf") return "pdf";
	if (extension === ".md") return "words";
	if (extension === ".csv" || extension === ".tsv") return "table";
	if (PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension)) return "text";
	if (!source.linesUrl) return null;
	return extension === ".xlsx" ? "sheet" : extension === ".docx" || SLIDES.has(extension) ? "words" : null;
}

// A look is taken once per save of a file and kept for the life of the page, so the cards can come and go without asking
// again. The cap bounds what a room full of pictures holds: what goes is only drawn again.
const PEEKS_KEPT = 120;
const FIRST_CHARS = 1_500;
const DRAWN_WIDTH = 480, THUMB_WIDTH = 34;
const ROWS = 12, COLUMNS = 6;
const peeks = new Map<string, Promise<Peek>>();
/** What those that are done hold: drawn again, a card or a row has its picture from the start. */
const looked = new WeakMap<Promise<Peek>, Peek>();

function keptPeek(source: PeekSource, kind: PeekKind): Promise<Peek> {
	const key = `${source.url}#${source.save}`;
	const known = peeks.get(key);
	if (known) return known;
	const made = take(source, kind).catch((error: unknown) => {
		peeks.delete(key);
		throw error;
	});
	peeks.set(key, made);
	made.then((peek) => looked.set(made, peek), () => undefined);
	if (peeks.size > PEEKS_KEPT) peeks.delete(peeks.keys().next().value as string);
	return made;
}

async function read(url: string, headers?: FileHeaders): Promise<Response> {
	const response = await apiFetch(url, headers ? { headers } : undefined);
	if (!response.ok) throw new Error(`the file's route answered ${response.status}`); // not shown
	return response;
}

/** Reads no further than the card shows: a file can be many megabytes. */
async function firstChars(source: PeekSource): Promise<string> {
	const response = await read(source.url, source.headers);
	const reader = response.body?.getReader();
	if (!reader) return (await readText(response)).slice(0, FIRST_CHARS);
	const parts: Uint8Array[] = [];
	// A letter is up to four bytes long.
	for (let size = 0; size < FIRST_CHARS * 4;) {
		const { done, value } = await reader.read();
		if (done) break;
		parts.push(value);
		size += value.length;
	}
	void reader.cancel();
	return lettersOf(new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer()), true).slice(0, FIRST_CHARS);
}

/** Where the words draw a heading; the sign never shows. */
const HEAD = "\u0001";

/** A Markdown file's first lines as words, without the signs the opened file doesn't show either. */
export const markdownWords = (text: string): string => text
	.replace(/^(?=[ \t:|-]*?---)[ \t:|-]+(?:\r?\n|$)/gm, "")
	.replace(/^\s{0,3}(?:#{1,6}|>)\s+/gm, "")
	.replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_row, cells: string) => cells.split("|").map((cell) => cell.trim()).join("  "))
	.replace(/^(\s*)[*+-]\s+/gm, "$1• ")
	.replace(/(\*\*|__|`)(.+?)\1/g, "$2")
	.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
	.replace(/\n{3,}/g, "\n\n");

/** A deck's first lines as a person sees them: each slide opens with its title, without the marks the room reads ("[slide 2]", what is not read, the speaker's notes). */
export function slideLines(lines: readonly string[]): string[] {
	const shown: string[] = [];
	let opens = false;
	for (const line of lines) {
		const slide = /^\[slide \d+\](.*)$/.exec(line);
		if (slide) {
			if (shown.length) shown.push("");
			opens = !slide[1]!.trim();
			if (!opens) shown.push(HEAD + slide[1]!.trim());
		} else if (!/^\[.+ not read\]$|^\[Pictures in slides|^Speaker notes: /.test(line)) {
			shown.push(opens ? HEAD + line : line);
			opens = false;
		}
	}
	return shown;
}

/** A drawn chart's lines as its title and its rows, as a table's are, and any other fenced block without its fence. The first characters may end inside one. */
const withoutFences = (text: string): string => text
	.replace(/^[ \t]*(`{3,}|~{3,})[ \t]*chart[ \t]*\r?\n([\s\S]*?)(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gim, (_block, _fence: string, lines: string) => lines
		.replace(/^[ \t]*type[ \t]*:.*(?:\r?\n|$)/gim, "")
		.replace(/^[ \t]*(?:title|note)[ \t]*:[ \t]*(.*)$|^(.*)$/gim, (_line, words: string | undefined, row: string | undefined) => words ?? (csvRows(row!, false)[0] ?? []).map((cell) => cell.trim()).join("  ")))
	.replace(/^[ \t]*(?:`{3,}|~{3,}).*(?:\r?\n|$)/gm, "");

// One PDF at a time: each takes a worker, and a room's cards ask together.
let pdfTurn: Promise<unknown> = Promise.resolve();

/**
 * The first page, drawn in the page by pdf.js, which loads with the first PDF on show. The bytes come from the viewer's own
 * route, through apiFetch, and pdf.js only draws them: no eval, and no scripting, which lives in its viewer layer that is
 * not used here. Null for one it cannot draw, a password say: asking again would change nothing.
 */
async function firstPage(source: PeekSource): Promise<Peek> {
	const data = new Uint8Array(await (await read(source.url, source.headers)).arrayBuffer());
	const pdfjs = await import("pdfjs-dist");
	pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?worker&url")).default;
	const task = pdfjs.getDocument({ data, isEvalSupported: false, ...pdfTools() });
	try {
		const page = await (await task.promise).getPage(1);
		const viewport = page.getViewport({ scale: DRAWN_WIDTH / page.getViewport({ scale: 1 }).width });
		const canvas = document.createElement("canvas");
		canvas.width = Math.ceil(viewport.width);
		canvas.height = Math.ceil(viewport.height);
		await page.render({ canvas, viewport }).promise;
		return { is: "drawn", canvas };
	} catch {
		return null;
	} finally {
		await task.destroy();
	}
}

/** The picture at the size a card needs: a photo of ten megabytes is held no larger than this. */
async function smallPicture(source: PeekSource): Promise<Peek> {
	const bytes = await (await read(source.url, source.headers)).blob();
	try {
		const whole = await createImageBitmap(bytes);
		const scale = Math.min(1, DRAWN_WIDTH / whole.width);
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(whole.width * scale));
		canvas.height = Math.max(1, Math.round(whole.height * scale));
		canvas.getContext("2d")!.drawImage(whole, 0, 0, canvas.width, canvas.height);
		whole.close();
		return { is: "drawn", canvas };
	} catch {
		return null;
	}
}

async function take(source: PeekSource, kind: PeekKind): Promise<Peek> {
	if (kind === "picture") return smallPicture(source);
	if (kind === "pdf") {
		const drawn = pdfTurn.then(() => firstPage(source));
		pdfTurn = drawn.catch(() => undefined);
		return drawn;
	}
	if (source.linesUrl && (kind === "sheet" || (kind === "words" && fileExtension(source.name) !== ".md"))) {
		const { lines } = (await (await read(source.linesUrl, source.headers)).json()) as { lines: string[] | null };
		if (!lines?.length) return null;
		return kind === "sheet" ? { is: "table", rows: lines.slice(0, ROWS).map((line) => line.split("\t").slice(0, COLUMNS)) } : { is: "words", text: (SLIDES.has(fileExtension(source.name)) ? slideLines(lines) : lines).join("\n") };
	}
	const text = await firstChars(source);
	if (!text.trim()) return null;
	if (kind !== "table") return kind === "words" ? { is: "words", text: markdownWords(withoutFences(text).replace(/^\s{0,3}#{1,6}\s+/gm, HEAD)) } : { is: "text", text };
	// The last row read may be cut short.
	const rows = csvRows(text.length < FIRST_CHARS ? text : text.slice(0, text.lastIndexOf("\n") + 1 || undefined), fileExtension(source.name) === ".tsv");
	return { is: "table", rows: rows.slice(0, ROWS).map((row) => row.slice(0, COLUMNS)) };
}

/** Each column as wide as its words, up to 150 px, and the last takes what is left: a column cut short inside a wider place left a white gap in the head. */
function columnsOf(rows: string[][]): string {
	const count = Math.max(...rows.map((row) => row.length));
	return `${"fit-content(150px) ".repeat(count - 1)}minmax(max-content, 1fr)`;
}

/** Two of these on a page draw the same kept picture, and a canvas stands in one place only. */
function copyOf(canvas: HTMLCanvasElement, small: boolean): HTMLCanvasElement {
	const copy = document.createElement("canvas");
	// A row's picture is drawn at its own size, or a page's lines turn into scratches as the browser shrinks them.
	const scale = small ? Math.min(1, (THUMB_WIDTH * window.devicePixelRatio) / canvas.width) : 1;
	copy.width = Math.max(1, Math.round(canvas.width * scale));
	copy.height = Math.max(1, Math.round(canvas.height * scale));
	const context = copy.getContext("2d")!;
	context.imageSmoothingQuality = "high";
	context.drawImage(canvas, 0, 0, copy.width, copy.height);
	return copy;
}

/** What is seen of the file; null while it is read, "none" where there is nothing to see. A card costs nothing until it is scrolled to. */
function usePeek(source: PeekSource | null): { peek: Peek | "none" | null; ref: (element: HTMLElement | null) => void } {
	const [element, setElement] = useState<HTMLElement | null>(null);
	const [onScreen, setOnScreen] = useState(false);
	const kind = source ? peekKind(source) : null;
	const key = source ? `${source.url}#${source.save}` : "";
	const [taken, setTaken] = useState<{ key: string; peek: Peek | "none" } | null>(() => {
		const before = peeks.get(key), peek = before && looked.get(before);
		return peek === undefined ? null : { key, peek: peek ?? "none" };
	});
	useEffect(() => {
		if (!kind || !element || onScreen) return;
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) setOnScreen(true);
		}, { rootMargin: "200px" });
		observer.observe(element);
		return () => observer.disconnect();
	}, [kind, element, onScreen]);
	useEffect(() => {
		if (!source || !kind || !onScreen) return;
		let gone = false;
		keptPeek(source, kind).catch(() => null).then((peek) => { if (!gone) setTaken({ key, peek: peek ?? "none" }); });
		return () => { gone = true; };
		// The key names the file and its save, which is all that is read here.
	}, [key, kind, onScreen]);
	// The last save's picture stays until the new one is drawn.
	return { peek: kind ? (taken?.peek ?? null) : "none", ref: setElement };
}

function Drawn({ canvas, small = false }: { canvas: HTMLCanvasElement; small?: boolean }) {
	const ref = useRef<HTMLSpanElement | null>(null);
	useLayoutEffect(() => { ref.current?.replaceChildren(copyOf(canvas, small)); }, [canvas, small]);
	return <span className="peek-drawn" ref={ref} />;
}

const isNumber = (value: string | undefined): boolean => /^[-+]?[€$£]?\s?[\d.,']+\s?[%€$£]?$/.test(value?.trim() ?? "");

/** The top of the file, for a card: decoration beside its name, so nothing of it is read out. */
export function FilePeek({ source }: { source: PeekSource }) {
	const { peek, ref } = usePeek(source);
	if (peek === "none") return <span className="peek is-mark" aria-hidden="true"><FileMark name={source.name} /></span>;
	return (
		<span className={`peek${peek === null ? " is-waiting" : ` is-${peek.is}`}${PICTURES.has(fileExtension(source.name)) ? " is-picture" : ""}`} ref={ref} aria-hidden="true">
			{peek?.is === "drawn" && <Drawn canvas={peek.canvas} />}
			{peek?.is === "table" && (
				<span className="peek-table" style={{ gridTemplateColumns: columnsOf(peek.rows) }}>
					{peek.rows.map((row, r) => row.map((cell, c) => <span key={`${r}:${c}`} className={`${r === 0 ? "is-head" : ""}${isNumber(cell) || (r === 0 && isNumber(peek.rows[1]?.[c])) ? " is-number" : ""}`} style={{ gridColumn: c + 1, gridRow: r + 1 }}>{cell}</span>))}
				</span>
			)}
			{peek?.is === "text" && <span className="peek-text is-plain">{peek.text}</span>}
			{peek?.is === "words" && <span className="peek-text">{peek.text.split("\n").map((line, at) => (line.startsWith(HEAD) ? <strong key={at}>{line.slice(1)}{"\n"}</strong> : `${line}\n`))}</span>}
		</span>
	);
}

/** What stands before a file's name in Files: a picture as it is, any other file as a small sheet in its kind's colour. Its letters couldn't be read that small, and the name beside it says them. */
export function FileSign({ source, name }: { source?: PeekSource; name: string }) {
	const { peek, ref } = usePeek(source && PICTURES.has(fileExtension(name)) ? source : null);
	const kind = kindOf(name);
	return (
		<span className={`file-sign${kind ? ` is-${kind}` : ""}`} ref={ref} aria-hidden="true">
			{peek && peek !== "none" && peek.is === "drawn" ? <Drawn canvas={peek.canvas} small /> : (
				<svg width="24" height="24" viewBox="0 0 24 24" focusable="false">
					<path className="file-sign-sheet" d="M6.5 3h7L19 8.5V19a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
					<path d="M13.5 3v4A1.5 1.5 0 0 0 15 8.5h4" />
					<path d={SIGN_LINES[kind ?? ""] ?? "M8 12h7.5M8 15h7.5M8 18h4"} />
				</svg>
			)}
		</span>
	);
}

/** A folder among them, as heavy as a sheet is. */
export const FolderSign = () => <span className="file-sign is-folder" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" focusable="false"><path className="file-sign-sheet" d="M3.25 7a2 2 0 0 1 2-2h4l2.3 2.5h7.2a2 2 0 0 1 2 2v7.25a2 2 0 0 1-2 2H5.25a2 2 0 0 1-2-2z" /><path d="M3.25 10.25h17.5" /></svg></span>;

/** The sheet of a file's kind, in a row. */
export const FileThumb = ({ name }: { name: string }) => <span className="file-thumb" aria-hidden="true"><FileMark name={name} /></span>;

const KINDS: readonly [string, RegExp][] = [["word", /^(docx?|odt|rtf|pages)$/], ["excel", /^(xlsx?|xlsm|csv|tsv|ods|numbers)$/], ["slides", /^(pptx?|potx|odp|key)$/], ["pdf", /^pdf$/], ["picture", /^(png|jpe?g|gif|webp|svg|heic|tiff?)$/], ["packed", /^(zip|7z|rar|gz|tar)$/]];

const kindOf = (name: string): string | undefined => KINDS.find(([, pattern]) => pattern.test(fileExtension(name).slice(1)))?.[0];
/** What a sheet of each kind has on it: a table, a chart, a view. Any other has lines of words. */
const SIGN_LINES: Record<string, string> = { excel: "M7.75 11.5h8v6.5h-8zM7.75 14.75h8M11.75 11.5V18", slides: "M8 17.75V15M11.75 17.75v-6M15.5 17.75v-4.5", pdf: "M7.75 11.5h8v3.5h-8zM8 18h5", picture: "M7.5 18l3-4 2.2 2.6 1.6-1.8 2 3.2z" };

/** A sheet of paper that says its kind in its own letters and colour, so a list of files can be told apart at a glance. */
export function FileMark({ name }: { name: string }) {
	const letters = fileExtension(name).slice(1);
	const kind = kindOf(name);
	return (
		<svg className={`file-mark${kind ? ` is-${kind}` : ""}`} viewBox="0 0 34 42" aria-hidden="true" focusable="false">
			<path className="file-mark-paper" d="M4.5 1h17L33 12.5V37a4 4 0 0 1-4 4H4.5a4 4 0 0 1-4-4V5a4 4 0 0 1 4-4z" />
			<path className="file-mark-fold" d="M21.5 1L33 12.5H25a3.5 3.5 0 0 1-3.5-3.5z" />
			{letters && letters.length <= 5
				? <text x="16.7" y="31" textAnchor="middle" textLength={letters.length > 4 ? 28 : undefined} lengthAdjust="spacingAndGlyphs">{letters.toUpperCase()}</text>
				: <path className="file-mark-lines" d="M8 21h17M8 26h17M8 31h10" />}
		</svg>
	);
}
