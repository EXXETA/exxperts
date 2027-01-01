/**
 * Answers that say where in a file something stands, found in the file itself.
 *
 * No AI is asked for a place, and none is told of it: it would get page numbers wrong, and some refuse such a wish. Once
 * its message is written, and before it is kept or shown whole, the app holds each sentence against the files the chat
 * has read, as they are on the disk now (place-finder.ts). Where the same figures, dates, names and words stand together
 * in one place alone, a link to it goes behind the sentence (file-place.ts); else the answer stands as it would without.
 *
 * The AI reads its earlier answers as it wrote them, so the start of a chat is sent the same each time.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type AssistantMessage, createAssistantMessageEventStream } from "@exxeta/exxperts-ai";
import type { AgentSession, ExtensionAPI } from "@exxeta/exxperts-runtime";
import { ATTACHED_WORDS_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { fold, type Folded, type FilePlace, type PlaceNow, findQuote, type Found, placeAddress, type PlaceKind, withoutPlaces, withoutWrittenPlaces } from "./file-place.js";
import { type ShelfFileSniff, decodeText, runShelfParseWorker, SHELF_READ_MAX_FILE_BYTES, sniffShelfFileBuffer, workbookRows } from "./persistent-room-shelf-reading.js";
import { resolveShelfFilePath, shelfFilePlace } from "./persistent-room-shelf.js";
import { FROM_THE_SCREEN } from "./persistent-room-shelf-tools.js";
import type { PersistentRoomCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { endFor, type Passage, passagesFor, type Searched, searched, sentencesOf, type Spot } from "./place-finder.js";
import { withPrivateCopy } from "./persistent-room-workspace-tools.js";
import { readRoomFolderFile } from "./room-folder-files.js";
import { likelyLanguage } from "./written-language.js";

/** A file the chat has read: its name among the room's files, or its path in one of the room's folders. */
export interface ReadFile {
	name: string;
	folder: boolean;
}

/** A file's own bytes now, through the same checks as when the panel opens it; throws where it wouldn't open. */
export type FileBytes = (file: ReadFile) => Promise<Buffer>;

/** A chat file's bytes from the room that keeps it, a folder file's where the room may open its folders. */
export async function bytesToPlaceIn(roomId: string, { policy, workspaceToolsEnabled }: { policy?: PersistentRoomCapabilityPolicy | null; workspaceToolsEnabled: boolean }, { name, folder }: ReadFile): Promise<Buffer> {
	if (folder) {
		if (!policy || !workspaceToolsEnabled) throw new Error("The room has no folder to open.");
		return (await readRoomFolderFile(policy, name)).bytes;
	}
	const place = shelfFilePlace(roomId, name);
	if (!place) throw new Error("The file's room can't be opened.");
	const { absolutePath, stat } = resolveShelfFilePath(place.roomId, place.name);
	if (stat.size > SHELF_READ_MAX_FILE_BYTES) throw new Error("The file is too large to read.");
	return fs.promises.readFile(absolutePath);
}

// ── What an AI read, and what it reads of itself ───────────────────────────

const FILE_READERS = new Set(["read", "grep", "read_file", "search_file"]);
/** A web page's place in its text is nothing its page shows, and a picture has no words. */
const NO_PLACES = new Set([".html", ".htm", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const extensionOf = (name: string) => path.extname(name).toLowerCase();

type SentMessage = { role?: string; toolName?: string; isError?: boolean; customType?: string; content?: unknown; details?: { created?: boolean; madeFiles?: Array<{ path: string; created?: boolean }>; versions?: Record<string, unknown>; folderVersions?: Record<string, unknown>; kind?: unknown; files?: unknown } };
type TextPart = { type: "text"; text: string };
const isText = (part: unknown): part is TextPart => (part as TextPart | null)?.type === "text" && typeof (part as TextPart).text === "string";

/** The files a message brought the words of. A picture's or a scan's pages have no words to find again, and what the person pointed at on their screen stands in their own message. */
function filesOf(message: SentMessage): string[] {
	const given = message.customType === ATTACHED_WORDS_CUSTOM_TYPE;
	if (!given && (message.role !== "toolResult" || message.isError || !FILE_READERS.has(String(message.toolName)))) return [];
	if (message.details?.kind === "image" || message.details?.kind === "scanned-pdf") return [];
	return Object.keys(message.details?.versions ?? {}).filter((name) => !NO_PLACES.has(extensionOf(name)) && !FROM_THE_SCREEN.test(name));
}

/** The conversation as it is sent: the AI's own answers without the places the app put behind them. */
export function withoutAppPlaces<T>(messages: readonly T[]): T[] {
	return messages.map((each) => {
		const message = each as SentMessage;
		if (message.role !== "assistant" || !Array.isArray(message.content)) return each;
		const content = message.content.map((part) => (isText(part) && withoutPlaces(part.text) !== part.text ? { ...part, text: withoutPlaces(part.text) } : part));
		return content.some((part, at) => part !== (message.content as unknown[])[at]) ? { ...each, content } : each;
	});
}

// ── A file's words, and what its places are called ──────────────────────────

interface FileWords {
	kind: "pages" | "slides" | "parts" | "lines" | "rows" | "workbook";
	text: string;
	/** Its letters alone, made when a quote is looked for. */
	folded: () => Folded;
	/** Where each page, slide or part starts, in order. */
	starts: Array<{ from: number; at: string }>;
	/** A workbook's cells, in the text's order; none in any other file. */
	cells: Array<{ from: number; to: number; sheet: string; at: string }>;
}

/** The markers the reader put before each page or slide, in their order; their own words are taken out of the text. */
function markedStarts(text: string, what: "page" | "slide"): { starts: FileWords["starts"]; text: string } {
	const starts: FileWords["starts"] = [];
	const without = text.replace(new RegExp(`^\\[${what} (\\d+)\\]`, "gm"), (marker, number: string, from: number) => {
		if (starts.length > 0 && Number(number) <= Number(starts.at(-1)!.at)) return marker;
		starts.push({ from, at: number });
		return " ".repeat(marker.length);
	});
	return { starts, text: without };
}

/** Where a text's lines that are headings start. */
function headingStarts(text: string, headings: readonly string[]): FileWords["starts"] {
	const starts: FileWords["starts"] = [];
	let from = 0;
	for (const heading of headings) {
		let at = text.indexOf(heading, from);
		while (at >= 0 && !((at === 0 || text[at - 1] === "\n") && (at + heading.length === text.length || text[at + heading.length] === "\n"))) at = text.indexOf(heading, at + 1);
		if (at < 0) continue;
		starts.push({ from: at, at: heading });
		from = at + heading.length;
	}
	return starts;
}

/** Where the headings of a Markdown file start, but for a "#" in its code. */
function markdownStarts(text: string): FileWords["starts"] {
	const starts: FileWords["starts"] = [];
	let fence = "";
	let from = 0;
	for (const line of text.split("\n")) {
		const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
		if (mark && (!fence || mark.startsWith(fence))) fence = fence ? "" : mark.slice(0, 3);
		const heading = fence || line.length > 1_000 ? null : /^ {0,3}#{1,6}[ \t](.*)$/.exec(line.trimEnd())?.[1]!.replace(/(?<!#)#+$/, "").trim();
		if (heading) starts.push({ from, at: heading.replace(/[*_`]|\[([^\]]*)\]\([^)]*\)/g, "$1") });
		from += line.length + 1;
	}
	return starts;
}

function wordsOf(kind: FileWords["kind"], text: string, starts: FileWords["starts"] = [], cells: FileWords["cells"] = []): FileWords {
	let folded: Folded | undefined;
	return { kind, text, folded: () => (folded ??= fold(text)), starts, cells };
}

/** A file's words as the room's readers give them; null for a kind without any, a scan among them. */
async function readWords(name: string, bytes: Buffer): Promise<FileWords | null> {
	if (bytes.length > SHELF_READ_MAX_FILE_BYTES || NO_PLACES.has(extensionOf(name))) return null;
	const sniff: ShelfFileSniff = sniffShelfFileBuffer(bytes.subarray(0, 8192), path.basename(name));
	if (sniff.kind === "xlsx") return workbookWords(name, bytes);
	if (sniff.kind === "pdf" || sniff.kind === "docx" || sniff.kind === "pptx") {
		const kind = sniff.kind;
		const parsed = await withPrivateCopy(path.basename(name), bytes, (copy) => runShelfParseWorker(copy, kind));
		if (kind === "docx") return wordsOf("parts", parsed.text, headingStarts(parsed.text, parsed.headings));
		const { starts, text } = markedStarts(parsed.text, kind === "pdf" ? "page" : "slide");
		return wordsOf(kind === "pdf" ? "pages" : "slides", text, starts);
	}
	if (sniff.kind !== "text") return null;
	const text = decodeText(bytes).replace(/\r\n?/g, "\n");
	const extension = extensionOf(name);
	if (extension === ".md") {
		const starts = markdownStarts(text);
		return wordsOf(starts.length > 0 ? "parts" : "lines", text, starts);
	}
	return extension === ".csv" || extension === ".tsv" ? wordsOf("rows", cellsApart(text, extension === ".tsv")) : wordsOf("lines", text);
}

/** A workbook as the text of its rows, sheet after sheet, a tab between two cells. */
async function workbookWords(name: string, bytes: Buffer): Promise<FileWords | null> {
	const sheets = await workbookRows(bytes, path.basename(name));
	if (!sheets) return null;
	const cells: FileWords["cells"] = [];
	const lines: string[] = [];
	let from = 0;
	for (const { sheet, rows } of sheets) for (const row of rows) {
		lines.push(row.map(([, text]) => text.replaceAll("\t", " ")).join("\t"));
		for (const [at, text] of row) {
			cells.push({ from, to: from + text.length, sheet, at });
			from += text.length + 1;
		}
	}
	return wordsOf("workbook", lines.join("\n"), [], cells);
}

/** A table's text with a tab between its cells, letter for letter as long as it was: the comma between two numbers is not theirs. */
function cellsApart(text: string, tab: boolean): string {
	const end = text.indexOf("\n");
	const first = text.slice(0, end < 0 ? undefined : end).replace(/"[^"]*"/g, "");
	const mark = tab ? "\t" : [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0]!;
	let quoted = false;
	return [...text.matchAll(/["]|[^"]+/g)].map(([piece]) => {
		if (piece === '"') quoted = !quoted;
		return quoted ? piece : piece.replaceAll(mark, "\t");
	}).join("");
}

const startAt = (words: FileWords, at: number) => words.starts.filter(({ from }) => from <= at).at(-1);

/** The line a letter stands in, counted from one; in a table a line end inside quotes ends no row. */
function lineAt(text: string, at: number, table: boolean): number {
	let line = 1;
	let quoted = false;
	for (let i = 0; i < at; i += 1) {
		if (table && text[i] === '"') quoted = !quoted;
		else if (text[i] === "\n" && !quoted) line += 1;
	}
	return line;
}

// ── Words of a file, and the place they stand at ───────────────────────────

const nameAlone = (name: string) => path.basename(name.replaceAll("\\", "/"), extensionOf(name));
const isTable = (words: FileWords) => words.kind === "rows" || words.kind === "workbook";
/** The cell a letter stands in. */
function cellAt({ cells }: FileWords, at: number): FileWords["cells"][number] | undefined {
	let low = 0, high = cells.length;
	while (high - low > 1) {
		const middle = (low + high) >> 1;
		if (cells[middle]!.from <= at) low = middle;
		else high = middle;
	}
	return cells[low];
}

type Spotted = Pick<FilePlace, "kind" | "at" | "sheet">;
/** What the place from one letter to another is called, or null where it can't be: a letter before the first page, say. A row is named by its last cell. */
function namePlace(name: string, words: FileWords, from: number, to: number): Spotted | null {
	const { text } = words;
	const start = startAt(words, from)?.at;
	switch (words.kind) {
		case "pages": return start ? { kind: "page", at: start } : null;
		case "slides": return start ? { kind: "slide", at: start } : null;
		// Above the first heading, and in a Word file without any, the file's name is all there is to say.
		case "parts": return { kind: "part", at: start ?? nameAlone(name) };
		case "rows": return { kind: "row", at: String(lineAt(text, from, true)) };
		case "workbook": {
			const cell = cellAt(words, to - 1);
			return cell ? { kind: "cell", at: cell.at, sheet: cell.sheet } : null;
		}
		default: return { kind: "line", at: String(lineAt(text, from, false)) };
	}
}

// ── Ready to be searched ────────────────────────────────────────────────────

/** What a sentence's passage never runs over: a page, a slide, a table's row, else a paragraph or an item of a list. */
function spotsOf(words: FileWords, name: string): Spot[] {
	const { text } = words;
	if (words.kind === "pages" || words.kind === "slides") {
		// The line every page begins with tells none of them apart.
		const heads = words.starts.map(({ from }) => /[^\S\n]*\n*([^\n]*)/.exec(text.slice(from, from + 300))!);
		return words.starts.map(({ from }, at) => {
			const head = heads[at]!;
			const running = !!head[1]!.trim() && [heads[at - 1], heads[at + 1]].some((other) => other?.[1]!.trim() === head[1]!.trim());
			return { from: running ? from + head[0].length : from, to: words.starts[at + 1]?.from ?? text.length };
		});
	}
	const spots: Spot[] = [];
	const apart = isTable(words) || extensionOf(name) === ".docx" ? /\n/g : /\n(?=[ \t]*(?:\n|[-*+•#|>]|\d{1,3}[.)] ))/g;
	let from = 0, looked = 0, quoted = false;
	for (const found of text.matchAll(apart)) {
		const to = found.index + 1;
		// A line end inside quotes ends no row.
		if (words.kind === "rows" && text.slice(looked, to).split('"').length % 2 === 0) quoted = !quoted;
		looked = to;
		if (quoted) continue;
		spots.push({ from, to });
		from = to;
	}
	if (from < text.length) spots.push({ from, to: text.length });
	return spots;
}

/** How far a passage is given beyond the words it was found by, for a sentence to be marked whole. */
const BEYOND = 140;
/** What a file's text holds and its drawn page doesn't: where a link leads, and the reader's own notes. Bars part the cells of a table. */
const NOT_DRAWN = /\]\([^)\n]*\)|<[^>\n]*>|https?:\/\/\S+|\[(?:comment|footnote|endnote)\b[^\]\n]*\]|[|\t]/g;

/** The file's own words a passage is marked by, and from where to where they stand. */
function wordsAt(words: FileWords, spot: Spot, { tokens }: Passage): { from: number; to: number; said: string[] } {
	const { text } = words;
	if (isTable(words)) {
		// The cells that hold what the sentence says, up to its last figure: a place in a workbook is named by that one.
		const lastFigure = tokens.filter((token) => token.figure).at(-1) ?? tokens.at(-1)!;
		const cells = new Map<number, number>();
		for (const token of tokens) {
			if (token.from > lastFigure.from) continue;
			const from = Math.max(spot.from, text.lastIndexOf("\t", token.from - 1) + 1);
			const end = text.indexOf("\t", token.from);
			cells.set(from, Math.min(end < 0 ? spot.to : end, spot.to));
		}
		const parts = [...cells].sort(([a], [b]) => a - b);
		return { from: parts[0]![0], to: parts.at(-1)![1], said: parts.map(([from, to]) => text.slice(from, to).trim()) };
	}
	let [from, to] = [tokens[0]!.from, tokens.at(-1)!.to];
	const before = text.slice(Math.max(spot.from, from - BEYOND), from);
	const start = [...before.matchAll(/(?<!(?:^|\n)[ \t]*\d{1,3})[.!?…]["'”“»)\]]*\s+(?!\p{Ll})|\n\s*\n/gu)].at(-1);
	const least = from - before.length + (start ? start.index + start[0].length : 0);
	// Back to where the sentence begins, but over no line much shorter than the next: that is a heading, or the page's head.
	let line = text.lastIndexOf("\n", from - 1) + 1;
	let length = (text.indexOf("\n", from) < 0 ? text.length : text.indexOf("\n", from)) - line;
	while (line > least) {
		const above = text.lastIndexOf("\n", line - 2) + 1;
		if (line - 1 - above < length * 0.7) break;
		length = Math.max(length, line - 1 - above);
		line = above;
	}
	from = Math.max(least, line);
	const behind = text.slice(to, Math.min(spot.to, to + BEYOND));
	const end = /[.!?…]["'”“»)\]]*(?=\s|$)|(?=\n\s*\n)/.exec(behind);
	const lineEnd = text.indexOf("\n", to);
	to = end ? to + end.index + end[0].length : Math.min(lineEnd < 0 ? spot.to : lineEnd, spot.to, to + BEYOND);
	const pieces = words.kind === "slides" ? text.slice(from, to).split("\n") : [text.slice(from, to)];
	const said = pieces.flatMap((piece) => piece.split(NOT_DRAWN)).map((piece) => piece.replace(/\s+/g, " ").trim()).filter((piece) => fold(piece).signs.length >= 3);
	return { from, to, said };
}

/** A file as the answers are held against it. */
interface Ready { file: ReadFile; words: FileWords; searched: Searched; /** Read for this very answer. */ now: boolean }

// ── What the answer shows ───────────────────────────────────────────────────

const NAMES: Readonly<Record<string, Partial<Record<PlaceKind, string>>>> = {
	German: { page: "Seite", slide: "Folie", line: "Zeile", row: "Zeile" },
	French: { page: "page", slide: "diapo", line: "ligne", row: "ligne" },
	Italian: { page: "pagina", slide: "diapositiva", line: "riga", row: "riga" },
	Spanish: { page: "página", slide: "diapositiva", line: "línea", row: "fila" },
	Portuguese: { page: "página", slide: "slide", line: "linha", row: "linha" },
	Dutch: { page: "pagina", slide: "dia", line: "regel", row: "rij" },
};
const SHORT = 40;
const short = (text: string) => (text.length > SHORT ? `${text.slice(0, SHORT - 1).trimEnd()}…` : text);
/** Words of a file as a link's text: nothing in them is read as Markdown. */
const plain = (text: string) => text.replace(/[[\]\r\n\t|]+/g, " ").replace(/[\\`*_<>~$&!#]/g, "\\$&").replace(/ {2,}/g, " ").trim();

function labelOf(place: FilePlace, language: string | null, severalFiles: boolean): string {
	const where = place.kind === "part" ? short(place.at) : place.kind === "cell" ? `${short(place.sheet ?? "")} ${place.at}` : `${NAMES[language ?? ""]?.[place.kind] ?? place.kind} ${place.at}`;
	const file = short(nameAlone(place.file));
	return plain(severalFiles && where !== file ? `${file}, ${where}` : where);
}

const linkTo = (place: FilePlace, language: string | null, severalFiles: boolean) => `[${labelOf(place, language, severalFiles)}](${placeAddress(place)})`;

interface Placed extends FilePlace { end: number; line: number; item: boolean; from: number }
const samePlace = (a: FilePlace, b: FilePlace) => a.file === b.file && a.folder === b.folder && a.kind === b.kind && a.at === b.at && a.sheet === b.sheet;
/** Passages one place marks at the most. */
const MOST_MARKED = 12;

/** One link for one place in a line, or in a list where item after item rests on it: the last one there takes along the words of those before it. */
function together(places: readonly Placed[]): Placed[] {
	const out: Placed[] = [];
	for (const place of places) {
		const line = (each: Placed) => each.line === place.line;
		const before = out.filter((each) => samePlace(each, place)).at(-1);
		const inLine = !!before && line(before);
		const inList = !!before && !inLine && before.item && place.item && before.line === place.line - 1 && out.filter((each) => each.line === before.line).length === 1 && !out.some(line);
		if (before && (inLine || inList)) {
			const all = [...new Set(before.from <= place.from ? [...before.words, ...place.words] : [...place.words, ...before.words])];
			const words = all.filter((each) => !all.some((other) => other !== each && other.includes(each))).slice(0, MOST_MARKED);
			out.splice(out.indexOf(before), 1);
			out.push({ ...place, words, from: Math.min(before.from, place.from) });
		} else out.push(place);
	}
	return out;
}

/** The answer with a link behind each sentence whose place in these files is found. Everything the AI wrote stays as it is. */
export async function withPlaces(text: string, files: readonly Ready[], question = "", stopped: () => boolean = () => false): Promise<string> {
	const found: Placed[] = [];
	// Where two files say the same, the one read for this answer is meant.
	const groups = [files, files.filter((file) => file.now)].filter((group, at) => at === 0 || (group.length > 0 && group.length < files.length));
	for (const [index, sentence] of sentencesOf(text).entries()) {
		if (stopped()) return text;
		await breath();
		let passages: Array<Passage & { of: Ready }> = [];
		for (const group of groups) {
			if (passages.length > 0) break;
			passages = passagesFor(sentence.text, group.map((file) => file.searched), (file) => isTable(group[file]!.words), index === 0 ? question : "").map((passage) => ({ ...passage, of: group[passage.file]! }));
		}
		const here = passages.flatMap((passage): Placed[] => {
			const { file, words, searched } = passage.of;
			const { from, to, said } = wordsAt(words, searched.spots[passage.spot]!, passage);
			const place = said.length > 0 ? namePlace(file.name, words, isTable(words) ? from : passage.tokens[0]!.from, to) : null;
			return place ? [{ ...place, words: said, file: file.name, folder: file.folder, end: endFor(sentence, passage), line: sentence.line, item: sentence.item, from }] : [];
		});
		found.push(...here.sort((a, b) => a.from - b.from));
	}
	const places = together(found);
	const several = new Set(places.map((place) => `${place.folder}:${place.file}`)).size > 1;
	const language = likelyLanguage(text);
	let out = "";
	let at = 0;
	for (const place of places.sort((a, b) => a.end - b.end)) {
		out += `${text.slice(at, place.end)}\u00a0${linkTo(place, language, several)}`;
		at = place.end;
	}
	return out + text.slice(at);
}

/** Lets the server's other work in between. */
const breath = () => new Promise<void>((resolve) => setImmediate(resolve));

// ── The same words again, when a place is opened ───────────────────────────

const numberIn = (at: string) => Number(/\d+/.exec(at)?.[0] ?? 0);
/** What a place's words must still hold of it, by their letters, to be the same passage. */
const ENOUGH = 0.6;

/** Every place where these words stand one after the other; in a table, in one row. */
function placesOf(name: string, words: FileWords, quote: string): Spotted[] {
	return findQuote(words.folded(), quote).flatMap(({ parts }: Found) => {
		const [from, to] = [parts[0]![0], parts.at(-1)![1]];
		if (words.kind === "workbook" ? words.text.slice(from, to).includes("\n") : words.kind === "rows" && /\n(?=[^"]*(?:"[^"]*"[^"]*)*$)/.test(words.text.slice(from, to))) return [];
		return namePlace(name, words, from, to) ?? [];
	});
}

export async function placeNow(place: Pick<FilePlace, "file" | "kind" | "at" | "sheet" | "words">, bytes: Buffer): Promise<PlaceNow> {
	const known = await readWords(place.file, bytes).catch(() => null);
	if (!known) return { state: "unread" };
	const lettersOf = (words: string) => fold(words).signs.length;
	const all = place.words.reduce((sum, words) => sum + lettersOf(words), 0);
	// A row's cells are one place, whichever of them the words stand in.
	const nameOf = (spot: Spotted) => (known.kind === "workbook" ? `${spot.sheet}\n${numberIn(spot.at)}` : spot.at);
	const spots = new Map<string, { spot: Spotted; letters: number }>();
	[place.words.join(" … "), ...place.words].forEach((quote, index) => {
		const seen = new Set<string>();
		for (const spot of placesOf(place.file, known, quote)) {
			const name = nameOf(spot);
			if (seen.has(name)) continue;
			seen.add(name);
			const letters = index === 0 ? all : (spots.get(name)?.letters ?? 0) + lettersOf(quote);
			const kept = spots.get(name);
			spots.set(name, { spot: kept && kept.spot.at === place.at ? kept.spot : spot, letters: Math.max(kept?.letters ?? 0, Math.min(all, letters)) });
		}
	});
	const best = [...spots.values()].filter(({ letters }) => letters >= all * ENOUGH).sort((a, b) =>
		b.letters - a.letters
		|| Number(b.spot.sheet === place.sheet) - Number(a.spot.sheet === place.sheet)
		|| Number(b.spot.at === place.at) - Number(a.spot.at === place.at)
		|| Math.abs(numberIn(a.spot.at) - numberIn(place.at)) - Math.abs(numberIn(b.spot.at) - numberIn(place.at)))[0]?.spot;
	return best ? { state: "there", at: best.at, ...(best.sheet ? { sheet: best.sheet } : {}) } : { state: "gone" };
}

// ── In a room's chat ────────────────────────────────────────────────────────

/** The files a chat has read or changed, the latest first, but for those the room made in it: what an answer says of its own file rests on nothing given. */
export function filesInChat(branch: readonly unknown[], roomFilesInFolder: boolean): ReadFile[] {
	const files = new Map<string, ReadFile>(), made = madeInChat(branch);
	for (let at = branch.length - 1; at >= 0 && files.size < MOST_FILES; at -= 1) {
		const entry = branch[at] as { type?: string; message?: SentMessage } & SentMessage;
		const message = entry.type === "message" ? entry.message : entry.type === "custom_message" ? { ...entry, role: "custom" } : undefined;
		if (!message) continue;
		const written = message.role === "toolResult" && !message.isError && (message.toolName === "write" || message.toolName === "edit");
		const add = (name: string, folder: boolean) => {
			const key = `${folder}:${name}`;
			if (!made.has(name) && !files.has(key)) files.set(key, { name, folder });
		};
		for (const name of written ? Object.keys(message.details?.versions ?? {}) : filesOf(message)) add(name, !roomFilesInFolder && message.role === "toolResult" && message.toolName !== "read_file" && message.toolName !== "search_file");
		// search_file looks through the room's folder too, and names the files it found there apart.
		if (message.toolName === "search_file") for (const name of filesOf({ ...message, details: { versions: message.details?.folderVersions } })) add(name, !roomFilesInFolder);
	}
	return [...files.values()];
}

const MOST_FILES = 12;

/** The names of the files the room made, by writing them or with a command. */
function madeInChat(branch: readonly unknown[]): Set<string> {
	const made = new Set<string>();
	for (const entry of branch) {
		const message = (entry as { message?: SentMessage }).message;
		if (message?.role !== "toolResult" || !message.details) continue;
		if (message.toolName === "write" && message.details.created) for (const name of Object.keys(message.details.versions ?? {})) made.add(name);
		for (const file of message.details.madeFiles ?? []) if (file.created) made.add(file.path);
	}
	return made;
}

/** What the person asked last, its beginning, and what was read since. */
function sinceQuestion(branch: readonly unknown[]): { question: string; entries: readonly unknown[] } {
	const entryAt = (at: number) => branch[at] as { type?: string; message?: SentMessage } | undefined;
	for (let at = branch.length - 1; at >= 0; at -= 1) {
		const entry = entryAt(at)!;
		if (entry.type !== "message" || entry.message?.role !== "user") continue;
		const { content } = entry.message;
		// The words of a file sent along stand beside the message.
		let from = at;
		while (entryAt(from - 1)?.type === "custom_message") from -= 1;
		return { question: (typeof content === "string" ? content : Array.isArray(content) ? content.filter(isText).map((part) => part.text).join("\n") : "").slice(0, 1_000), entries: branch.slice(from) };
	}
	return { question: "", entries: branch };
}

/** The answer never waits longer than this for its places: past it, it stands without them. */
const WAITS_MS = 8_000;

// A file is read once for all the answers and rooms that rest on it, and forgotten when nobody asked for a while.
const KEPT_MS = 10 * 60_000;
/** In letters, for all of them together: some thirty megabytes held. A longer file has no places. */
const LETTERS_KEPT = 1_000_000;
const kept = new Map<string, { words: Promise<{ words: FileWords; searched: Searched } | null>; letters: number; until: NodeJS.Timeout }>();

function forget(key: string): void {
	clearTimeout(kept.get(key)?.until);
	kept.delete(key);
}

function readyWords(name: string, bytes: Buffer): Promise<{ words: FileWords; searched: Searched } | null> {
	// The name says how a file's words are read.
	const key = `${crypto.createHash("sha256").update(bytes).digest("hex")}:${path.basename(name)}`;
	const known = kept.get(key);
	const words = known?.words ?? readWords(name, bytes).then(async (read) => {
		if (!read || read.text.length > LETTERS_KEPT) return null;
		const entry = kept.get(key);
		if (entry) entry.letters = read.text.length;
		for (const other of kept.keys()) {
			if ([...kept.values()].reduce((sum, { letters }) => sum + letters, 0) <= LETTERS_KEPT) break;
			if (other !== key) forget(other);
		}
		return { words: read, searched: await searched(read.text, spotsOf(read, name), breath) };
	});
	forget(key);
	const until = setTimeout(() => forget(key), KEPT_MS);
	until.unref();
	kept.set(key, { words, letters: known?.letters ?? 0, until });
	if (!known) words.catch(() => forget(key));
	return words;
}

/** The chat's files that can be searched now; the same file under two names is searched once. */
async function readyFiles(files: readonly ReadFile[], now: readonly ReadFile[], bytesOf: FileBytes): Promise<Ready[]> {
	const seen = new Set<string>();
	const ready = await Promise.all(files.map(async (file): Promise<Ready | null> => {
		const bytes = await bytesOf(file).catch(() => null);
		if (!bytes) return null;
		const same = crypto.createHash("sha256").update(bytes).digest("hex");
		if (seen.has(same)) return null;
		seen.add(same);
		const known = await readyWords(file.name, bytes).catch(() => null);
		return known && { file, ...known, now: now.some((each) => each.name === file.name && each.folder === file.folder) };
	}));
	return ready.filter((each) => each !== null);
}

/** The AI reads its own answers as it wrote them. */
export const appPlacesExtension = (pi: ExtensionAPI): void => {
	pi.on("context", (event) => ({ messages: withoutAppPlaces(event.messages) }));
};

/**
 * Every answer of this session gets its places before it ends: whoever waits for the answer has it with them, and what
 * comes behind an answer, a step or the turn's end, comes behind them too.
 */
export function findPlacesInAnswers(session: Pick<AgentSession, "agent" | "sessionManager">, { bytesOf, roomFilesInFolder, waitsMs = WAITS_MS }: { bytesOf: FileBytes; roomFilesInFolder: () => boolean; waitsMs?: number }): void {
	const placed = async (message: AssistantMessage, signal: AbortSignal | undefined): Promise<AssistantMessage> => {
		const written = message.content.map((part) => (isText(part) && withoutWrittenPlaces(part.text) !== part.text ? { ...part, text: withoutWrittenPlaces(part.text) } : part));
		const own = written.some((part, at) => part !== message.content[at]) ? { ...message, content: written } : message;
		if (!written.some((part) => isText(part) && part.text.trim())) return own;
		const branch = session.sessionManager.getBranch();
		const files = filesInChat(branch, roomFilesInFolder());
		if (files.length === 0) return own;
		const { question, entries } = sinceQuestion(branch);
		const now = filesInChat(entries, roomFilesInFolder());
		let over = false;
		let stop = () => {};
		// Too long, or stopped meanwhile: the answer stands without them.
		const late = new Promise<null>((resolve) => { stop = () => { over = true; resolve(null); }; });
		const timer = setTimeout(stop, waitsMs);
		signal?.addEventListener("abort", stop, { once: true });
		if (signal?.aborted) stop();
		try {
			const content = await Promise.race([late, (async () => {
				const ready = await readyFiles(files, now, bytesOf);
				if (ready.length === 0) return null;
				const parts: typeof written = [];
				for (const part of written) parts.push(isText(part) ? { ...part, text: await withPlaces(part.text, ready, question, () => over) } : part);
				return parts;
			})()]);
			return content ? { ...own, content } : own;
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener("abort", stop);
		}
	};
	const { agent } = session;
	const ask = agent.streamFn;
	agent.streamFn = async (model, context, options) => {
		const asked = await ask(model, context, options);
		const answer = createAssistantMessageEventStream();
		void (async () => {
			for await (const event of asked) {
				// A stopped or failed answer is cut where the person saw it end, counted in its letters: it stays as it came.
				if (event.type === "done") answer.push({ ...event, message: await placed(event.message, options?.signal).catch(() => event.message) });
				// Read one step later than before, and the call goes on writing into the same message: its start keeps how it began.
				else answer.push(event.type === "start" ? { ...event, partial: { ...event.partial, content: [...event.partial.content] } } : event);
			}
			answer.end(await asked.result());
		})();
		return answer;
	};
}
