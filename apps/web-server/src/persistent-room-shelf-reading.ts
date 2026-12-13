import { isUtf8 } from "node:buffer";
import { type ChildProcess, fork } from "node:child_process";
import crypto from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { MAX_SPREADSHEET_BYTES, SpreadsheetPreviewError, type SpreadsheetPreviewErrorCode } from "@exxeta/exxperts-runtime";
import {
	PersistentRoomShelfError,
	persistentRoomReadingCacheDirPath,
	resolveShelfFilePath,
	type PersistentRoomShelfStorageOptions,
	type ShelfFileEntry,
} from "./persistent-room-shelf.js";
import { SHELF_UNREADABLE_LINE, type ShelfUnreadable } from "./shelf-file-unreadable.js";

/**
 * Shelf reading layer (files core slice): how bytes on the shelf become text a
 * room can read and search.
 *
 * - Content is SNIFFED, never trusted by extension: `%PDF-` is a pdf whatever
 *   it is called; a zip is only a docx if it carries word/document.xml.
 * - pdf, docx, pptx and xlsx are read in an isolated child process with a
 *   hard timeout: a hostile document's worst case is a failed parse. A process,
 *   not a worker thread: pdfjs loads a native addon, and a native crash in a
 *   worker thread takes the whole server with it (on Windows even a CLEAN
 *   worker exit does, nodejs/node#43122 — the addon unloads when the last
 *   thread that loaded it exits).
 * - Extractions land in a reading cache under runtime/reading-cache/, keyed by
 *   filename + content hash, so re-reads and manifest page counts are free.
 *   The cache is regenerable: deleting it just means the next read re-parses.
 * - Every file is kept, whatever its kind. A kind the reader can't read, or a
 *   file over a cap, is marked unreadable with its reason (shelf-file-unreadable.ts),
 *   and read_file answers with that reason instead of pretending.
 */

export const SHELF_READ_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const SHELF_PARSE_MAX_PDF_PAGES = 200;
export const SHELF_PARSE_TIMEOUT_MS = 30_000;
export const SHELF_PARSE_MAX_EXTRACT_CHARS = 2_000_000;

// Caps on an Office zip in the worker (shelf-parse-worker.mjs): its entries,
// what one entry inflates to, what the entries read inflate to together, and a
// deck's slides. A file over any of them is kept and marked too large to read.
export const SHELF_ZIP_MAX_ENTRIES = 10_000;
export const SHELF_ZIP_MAX_ENTRY_BYTES = 32 * 1024 * 1024;
export const SHELF_ZIP_MAX_TOTAL_BYTES = 128 * 1024 * 1024;
export const SHELF_PPTX_MAX_SLIDES = 500;
const SHELF_ZIP_CAPS = { maxEntries: SHELF_ZIP_MAX_ENTRIES, maxEntryBytes: SHELF_ZIP_MAX_ENTRY_BYTES, maxTotalBytes: SHELF_ZIP_MAX_TOTAL_BYTES };

// Vision caps (vision slice). Image dimension tracks the provider sweet spot
// (~1.5k px); the pass-through byte cap keeps a raw original safely under
// provider per-image limits, anything larger is downscaled to JPEG in the
// worker. Rasterized scanned-PDF reads are paged: a bounded page window per
// read call, each page bounded in pixels, with a longer timeout because
// rendering costs more than text extraction.
export const SHELF_VISION_IMAGE_MAX_DIMENSION = 1568;
// Deliberately modest: an image is passed through VERBATIM under this cap, and
// a file can carry far more bytes than its pixels justify (trailing garbage
// after the image data decodes fine and rides along). Above the cap the worker
// re-encodes, which drops everything that is not picture — so the cap is what
// bounds what padding can cost the room's context, not just what a provider
// accepts.
export const SHELF_VISION_IMAGE_PASSTHROUGH_MAX_BYTES = 1_500_000;
export const SHELF_RASTER_PAGES_PER_READ = 8;
export const SHELF_RASTER_TARGET_WIDTH = 1400;
export const SHELF_RASTER_MAX_PIXELS = 4_000_000;
export const SHELF_VISION_TIMEOUT_MS = 60_000;

const READING_CACHE_SCHEMA_VERSION = 1;
// Which reader a cached Word file's or deck's text came from: raised when a
// file reads differently, so the text kept from before is not given again.
const OFFICE_READER_VERSION = 2;
const SNIFF_BYTES = 8192;

/** The kinds the reader reads. */
export type ShelfReadableKind = "text" | "pdf" | "docx" | "xlsx" | "pptx" | "image";
export type ShelfFileKind = ShelfReadableKind | "unreadable";

/** What a file's leading bytes say it is: a kind the reader reads, or why it can't. */
export type ShelfFileSniff =
	| { kind: Exclude<ShelfReadableKind, "image"> }
	/** The mime the magic bytes identify (vision pass-through labels). */
	| { kind: "image"; imageMimeType: string }
	| { kind: "unreadable"; reason: ShelfUnreadable };

/** Old Office files share one container; the extension says which format it is. */
const OLD_OFFICE: Readonly<Record<string, ShelfUnreadable>> = { ".doc": "old_doc", ".xls": "old_xls", ".ppt": "old_ppt" };
/**
 * Vision slice: images and scanned PDFs are READ VISUALLY now — these two
 * lines are what the TEXT paths say about them. read_file branches to the
 * vision path before ever seeing them; search_file (text-only by nature)
 * relays them as its honest skip reason.
 */
export const NOTE_IMAGE_IS_VISUAL = "This is an image — read_file shows it to the room visually; it has no text to search.";
export const NOTE_PDF_NO_TEXT_LAYER = "This PDF has no extractable text (likely a scanned document) — read_file shows its pages to the room visually; there is no text to search.";

/** True when a PDF extraction produced only page markers — a scanned/image-only document. */
export function shelfPdfExtractionIsBlank(kind: ShelfFileKind, text: string): boolean {
	if (kind !== "pdf") return false;
	return text.replace(/\[page \d+\]/g, "").trim().length === 0;
}

function startsWithBytes(buffer: Buffer, signature: number[]): boolean {
	if (buffer.length < signature.length) return false;
	return signature.every((byte, index) => buffer[index] === byte);
}

function zipContainsLocalEntry(buffer: Buffer, entryName: string): boolean {
	// Cheap containment probe over local-file-header names — enough to tell a
	// docx from any other zip without inflating anything.
	return buffer.includes(Buffer.from(entryName, "utf-8"));
}

/** Sniff a shelf file's kind from its leading bytes (plus, for zips, entry names). */
export function sniffShelfFileBuffer(head: Buffer, name: string): ShelfFileSniff {
	const extension = path.posix.extname(name).toLowerCase();
	if (startsWithBytes(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { kind: "pdf" }; // %PDF-
	if (startsWithBytes(head, [0x50, 0x4b, 0x03, 0x04]) || startsWithBytes(head, [0x50, 0x4b, 0x05, 0x06])) {
		if (zipContainsLocalEntry(head, "word/document.xml") || (extension === ".docx" && zipContainsLocalEntry(head, "[Content_Types].xml"))) return { kind: "docx" };
		// Some writers (SheetJS among them) place every entry name beyond the
		// sniff window, so the extension fallback mirrors docx's: the preview
		// engine itself refuses a mislabeled zip honestly.
		if (zipContainsLocalEntry(head, "xl/workbook.xml") || extension === ".xlsx") return { kind: "xlsx" };
		if (zipContainsLocalEntry(head, "ppt/presentation.xml") || extension === ".pptx") return { kind: "pptx" };
		if (extension === ".docx") return { kind: "docx" };
		// Any other zip is kept and never opened; one named as a zip says how to get at what is inside.
		return { kind: "unreadable", reason: extension === ".zip" ? "archive" : "kind" };
	}
	if (startsWithBytes(head, [0xd0, 0xcf, 0x11, 0xe0])) return { kind: "unreadable", reason: OLD_OFFICE[extension] ?? "kind" }; // OLE compound file
	if (startsWithBytes(head, [0x89, 0x50, 0x4e, 0x47])) return { kind: "image", imageMimeType: "image/png" };
	if (startsWithBytes(head, [0xff, 0xd8, 0xff])) return { kind: "image", imageMimeType: "image/jpeg" };
	if (startsWithBytes(head, [0x47, 0x49, 0x46, 0x38])) return { kind: "image", imageMimeType: "image/gif" };
	if (startsWithBytes(head, [0x52, 0x49, 0x46, 0x46]) && head.subarray(8, 12).toString("latin1") === "WEBP") return { kind: "image", imageMimeType: "image/webp" };
	if ([".mp3", ".mp4", ".mov", ".wav", ".m4a", ".avi", ".mkv", ".webm"].includes(extension)) return { kind: "unreadable", reason: "kind" };
	const utf16 = utf16Mark(head);
	if (utf16 && !new TextDecoder(utf16).decode(head).includes("\0")) return { kind: "text" };
	if (head.subarray(0, SNIFF_BYTES).includes(0)) return { kind: "unreadable", reason: "kind" };
	return { kind: "text" };
}

/** The UTF-16 a file's first two bytes say it is written in, as Windows programs mark it. */
function utf16Mark(bytes: Buffer): "utf-16le" | "utf-16be" | null {
	if (startsWithBytes(bytes, [0xff, 0xfe])) return "utf-16le";
	return startsWithBytes(bytes, [0xfe, 0xff]) ? "utf-16be" : null;
}

// Windows-1252's letters at 0x80 to 0x9f, where it differs from Latin-1. Some Node versions decode it as Latin-1.
const WINDOWS_1252 = "€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–\u2014˜™š›œ\x9džŸ";

/** A text file's letters: UTF-16 where it is marked so, UTF-8, or else Windows-1252, which older Windows programs save. */
export function decodeText(bytes: Buffer): string {
	const utf16 = utf16Mark(bytes);
	if (utf16) return new TextDecoder(utf16).decode(bytes);
	const text = bytes.toString("utf-8");
	if (isUtf8(bytes)) return text;
	// A UTF-8 file with a broken letter or two still has more that read well; in Windows-1252 text hardly any do.
	let broken = 0;
	let whole = 0;
	for (let at = 0; at < text.length; at += 1) {
		const code = text.charCodeAt(at);
		if (code === 0xfffd) broken += 1;
		else if (code > 0x7f) whole += 1;
	}
	if (whole >= broken) return text;
	return bytes.toString("latin1").replace(/[\x80-\x9f]/g, (letter) => WINDOWS_1252[letter.charCodeAt(0) - 0x80]!);
}

const READ_WINDOW_MAX_BYTES = 50 * 1024;
const READ_WINDOW_MAX_LINES = 2000;

/**
 * The lines one read gives, from the 1-based `offset` on, within the read's
 * limits, and the notices that say what is left out and where to go on. Null
 * when the offset is past the text. Lines are never cut, so the next read
 * starts where this one ended; a line longer than a whole read gives its start.
 */
export function readWindow(text: string, offset: number | undefined, limit: number | undefined): { text: string; notices: string[] } | null {
	const lines = text.split("\n");
	const start = offset === undefined ? 1 : Math.max(1, Math.floor(offset));
	if (!Number.isFinite(start) || start > lines.length) return null;
	const most = limit === undefined || !Number.isFinite(limit) || limit < 1 ? READ_WINDOW_MAX_LINES : Math.min(Math.floor(limit), READ_WINDOW_MAX_LINES);
	const asked = lines.slice(start - 1, start - 1 + most);
	let bytes = 0;
	let fits = 0;
	while (fits < asked.length && (bytes += Buffer.byteLength(asked[fits]!, "utf-8") + 1) <= READ_WINDOW_MAX_BYTES + 1) fits += 1;
	const notices: string[] = [];
	const cut = fits === 0;
	const end = start - 1 + Math.max(fits, 1);
	if (cut) notices.push(`Line ${start} is longer than ${READ_WINDOW_MAX_BYTES / 1024}KB: only its start is shown.`);
	else if (fits < asked.length) notices.push(`${READ_WINDOW_MAX_BYTES / 1024}KB limit reached.`);
	if (end < lines.length) notices.push(`Showing lines ${start}-${end} of ${lines.length}. Use offset=${end + 1} to continue.`);
	return { text: cut ? new StringDecoder("utf8").write(Buffer.from(asked[0]!, "utf-8").subarray(0, READ_WINDOW_MAX_BYTES)) : asked.slice(0, fits).join("\n"), notices };
}

/** What no read of a kind gives, beyond what its text names where it stands. */
export const NOT_READ_NOTICE: Partial<Record<ShelfReadableKind, string>> = {
	pdf: "Pictures and comments in a PDF are not read.",
	pptx: "Comments on slides are not read.",
	xlsx: "Comments on cells, charts and pictures are not read.",
};

export function sniffShelfFile(absolutePath: string, name: string): ShelfFileSniff {
	let head: Buffer;
	let fd: number | null = null;
	try {
		fd = fs.openSync(absolutePath, "r");
		head = Buffer.alloc(SNIFF_BYTES);
		const read = fs.readSync(fd, head, 0, SNIFF_BYTES, 0);
		head = head.subarray(0, read);
	} catch {
		throw new PersistentRoomShelfError("not_readable", "File cannot be read in this room's Files.");
	} finally {
		if (fd !== null) fs.closeSync(fd);
	}
	return sniffShelfFileBuffer(head, name);
}

interface ReadingCacheMeta {
	schemaVersion: number;
	name: string;
	contentHash: string;
	sizeBytes: number;
	mtimeMs: number;
	kind: ShelfFileKind;
	pages: number | null;
	truncated: boolean;
	parsedAt: string;
	/** A deck's slide count. */
	slides?: number;
	/** OFFICE_READER_VERSION as it was when this was read; nothing in records from before it. */
	reader?: number;
	/**
	 * Set when the read stopped at a cap, or the reader found the file broken:
	 * it is kept as too large or damaged, with no text, and is not parsed again
	 * until its bytes change.
	 */
	unreadable?: ReadUnreadable;
}

/** Why a read, rather than a file's kind or size, found the room can't read it. */
type ReadUnreadable = Extract<ShelfUnreadable, "too_large" | "damaged">;

function readingCacheKey(name: string): string {
	return crypto.createHash("sha256").update(name).digest("hex").slice(0, 16);
}

function readingCachePaths(roomId: string, name: string, options: PersistentRoomShelfStorageOptions): { metaPath: string; textPath: string } {
	const dir = persistentRoomReadingCacheDirPath(options.readingCacheRoomId ?? roomId, options);
	const key = readingCacheKey(name);
	return { metaPath: path.join(dir, `${key}.json`), textPath: path.join(dir, `${key}.txt`) };
}

function readCachedMeta(metaPath: string): ReadingCacheMeta | null {
	try {
		const raw = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
		if (!raw || typeof raw !== "object" || raw.schemaVersion !== READING_CACHE_SCHEMA_VERSION) return null;
		if (typeof raw.name !== "string" || typeof raw.contentHash !== "string") return null;
		return raw as ReadingCacheMeta;
	} catch {
		return null;
	}
}

function freshCachedMeta(roomId: string, name: string, entry: ShelfFileEntry, options: PersistentRoomShelfStorageOptions): ReadingCacheMeta | null {
	const meta = readCachedMeta(readingCachePaths(roomId, name, options).metaPath);
	return meta && meta.name === name && meta.sizeBytes === entry.bytes && meta.mtimeMs === entry.mtimeMs ? meta : null;
}

/**
 * A file's page count from the reading cache, and why the room can't read it,
 * or null when it can or doesn't know yet: its kind, its size, or what an
 * earlier read found. Never parses: a file not read yet shows as readable
 * until a read says otherwise. A file whose head can't be read is left to
 * read_file to say so.
 */
export function shelfFileReading(roomId: string, entry: ShelfFileEntry, options: PersistentRoomShelfStorageOptions = {}): { pages: number | null; unreadable: ShelfUnreadable | null } {
	// A linked room keeps its own reads of the room's files; until it has one,
	// what the room itself found stands, so its list says what the room's cards say.
	const meta = freshCachedMeta(roomId, entry.name, entry, options)
		?? (options.readingCacheRoomId ? freshCachedMeta(roomId, entry.name, entry, { ...options, readingCacheRoomId: undefined }) : null);
	const pages = meta?.pages ?? null;
	let sniff: ShelfFileSniff;
	try {
		sniff = sniffShelfFile(resolveShelfFilePath(roomId, entry.name, options).absolutePath, entry.name);
	} catch {
		return { pages, unreadable: null };
	}
	if (sniff.kind === "unreadable") return { pages, unreadable: sniff.reason };
	if (entry.bytes > (sniff.kind === "xlsx" ? MAX_SPREADSHEET_BYTES : SHELF_READ_MAX_FILE_BYTES)) return { pages, unreadable: "too_large" };
	return { pages, unreadable: meta?.unreadable ?? null };
}

interface ShelfWorkerMessage {
	ok: boolean;
	/** "too_large" when a read stopped at one of the worker's caps, "damaged" when its reader found the file broken. */
	code?: string;
	text?: string;
	pages?: number | null;
	slides?: number;
	truncated?: boolean;
	image?: { imageBase64: string; mimeType: string; width: number; height: number; downscaled: boolean };
	raster?: { pages: Array<{ page: number; imageBase64: string; mimeType: string }>; totalPages: number };
	/** A zip check passed the bytes it was sent. */
	checked?: boolean;
	/** A workbook's preview. */
	preview?: WorkbookPreview;
	/** The engine read the workbook, but the sheet or window asked for can't be shown. */
	previewRefused?: { code: SpreadsheetPreviewErrorCode; message: string };
	error?: string;
}

const SHELF_PARSE_WORKER_MAX_HEAP_MB = 512;
const TOO_COMPLEX_MESSAGE = "This document is too complex to process — it was given up on rather than allowed to exhaust memory. If it is a scanned document, exporting a smaller page range usually works.";

interface ShelfWorkerInput {
	/** Sent as the worker's first message, for a job that reads bytes rather than a path. */
	bytes?: Buffer;
	/** A job that dies on the worker's heap cap is too large to read, rather than too complex. */
	tooLargePastHeap?: boolean;
	/** Told the worker's process as it starts. */
	started?: (child: ChildProcess) => void;
	/** A Stop: the job ends at once, its worker with it. */
	signal?: AbortSignal;
}

function runShelfWorker(request: Record<string, unknown>, timeoutMs: number, input: ShelfWorkerInput = {}): Promise<ShelfWorkerMessage> {
	return new Promise((resolve, reject) => {
		const child = fork(fileURLToPath(new URL("./shelf-parse-worker.mjs", import.meta.url)), [JSON.stringify(request)], {
			// Bare node, no inherited loaders: the worker is plain .mjs and must
			// start the same way under tsx dev and in the shipped payload.
			execArgv: [`--max-old-space-size=${SHELF_PARSE_WORKER_MAX_HEAP_MB}`],
			stdio: ["ignore", "ignore", "pipe", "ipc"],
		});
		input.started?.(child);
		if (input.bytes) {
			// Over the IPC channel, the one way in a shared server lets a worker start with. A worker
			// that is gone before it reads them fails the send: its exit says why.
			try {
				child.send({ bytes: input.bytes.toString("base64") }, () => {});
			} catch {
				// Its exit says why.
			}
		}
		// V8's OOM abort reports on stderr; keep a bounded tail so a heap-capped
		// death maps to the honest too_complex refusal below.
		let stderrTail = "";
		child.stderr?.on("data", (chunk: Buffer) => {
			stderrTail = (stderrTail + chunk.toString()).slice(-8192);
		});
		let settled = false;
		const stop = () => settle(() => reject(workbookStopped()));
		const settle = (fn: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			input.signal?.removeEventListener("abort", stop);
			try {
				child.kill("SIGKILL");
			} catch {
				// Already gone.
			}
			fn();
		};
		const timer = setTimeout(() => {
			settle(() => reject(new PersistentRoomShelfError("parse_timeout", `The document could not be processed within ${timeoutMs / 1000}s and was given up on.`)));
		}, timeoutMs);
		if (input.signal?.aborted) stop();
		else input.signal?.addEventListener("abort", stop, { once: true });
		child.once("message", (message: ShelfWorkerMessage) => {
			settle(() => {
				if (message?.ok) resolve(message);
				else if (message?.code === "too_large") reject(tooLarge());
				else if (message?.code === "damaged") reject(damaged());
				else reject(new PersistentRoomShelfError("parse_failed", `The document could not be processed: ${String(message?.error ?? "unknown parser error")}`));
			});
		});
		child.once("error", (error) => {
			// fork/spawn failure — nothing document-specific reaches this path.
			settle(() => reject(new PersistentRoomShelfError("parse_failed", `The document could not be processed: ${error.message}`)));
		});
		// 'close', not 'exit': it comes only once the result message and all of
		// stderr have reached this process, however busy the computer is, so a
		// message that lands settles first and makes this a no-op.
		child.once("close", (code, signal) => {
			// A document that exhausts the worker's heap cap (a compression bomb
			// inflating to hundreds of MB of drawing operations is the real case)
			// dies here with V8's OOM abort on stderr. The fence held, so say so in
			// the room's language instead of relaying heap internals. Any other
			// death without a message (including a native crash in pdfjs's canvas
			// addon) is an honest failed parse; the server never feels it.
			const outOfMemory = /heap out of memory|Reached heap limit|memory limit/i.test(stderrTail);
			if (outOfMemory && input.tooLargePastHeap) {
				settle(() => reject(tooLarge()));
				return;
			}
			settle(() => reject(new PersistentRoomShelfError(
				outOfMemory ? "too_complex" : "parse_failed",
				outOfMemory ? TOO_COMPLEX_MESSAGE : `The document parser exited unexpectedly (code ${code ?? signal}).`,
			)));
		});
	});
}

export async function runShelfParseWorker(absolutePath: string, kind: "pdf" | "docx" | "pptx"): Promise<{ text: string; pages: number | null; truncated: boolean; slides: number | null }> {
	const message = await runShelfWorker({ absolutePath, kind, maxPages: SHELF_PARSE_MAX_PDF_PAGES, maxChars: SHELF_PARSE_MAX_EXTRACT_CHARS, zip: SHELF_ZIP_CAPS, maxSlides: SHELF_PPTX_MAX_SLIDES }, SHELF_PARSE_TIMEOUT_MS);
	if (typeof message.text !== "string") throw new PersistentRoomShelfError("parse_failed", "The document could not be parsed: the parser returned no text.");
	return { text: message.text, pages: typeof message.pages === "number" ? message.pages : null, truncated: message.truncated === true, slides: typeof message.slides === "number" ? message.slides : null };
}

/** A read's window on a workbook; without one, the first sheet's opening rows. */
export interface WorkbookPreviewOptions {
	sheet?: string | number;
	startRow?: number;
	maxRows?: number;
	maxColumns?: number;
}

/** A workbook's sheet as a markdown table, and the details the read tool returns beside it. */
export interface WorkbookPreview {
	text: string;
	details: Record<string, unknown>;
}

// The worker's heap cap holds per job, so workbook jobs side by side would add
// up in the computer's memory: one runs at a time, the next waits until the
// last one's process is gone, each held to the worker's timeout. A read gives
// up after waiting a minute, and a Stop ends it at once, waiting or running; a
// read that gave up lets go of its bytes and never starts the worker when its
// turn comes. Past a number of reads waiting, a new one is refused at once.
let workbookTurn: Promise<unknown> = Promise.resolve();
const WORKBOOK_WAIT_MS = 60_000;
export const WORKBOOK_READS_WAITING_MAX = 16;
let workbookReadsWaiting = 0;
// Workbooks found too large or unreadable, by the sha256 of their bytes alone,
// so the same bytes never start the worker again, under any name or path. The
// oldest is forgotten past the bound; a restart forgets them all.
const WORKBOOK_REFUSALS_KEPT = 256;
const workbookRefusals = new Map<string, ReadUnreadable>();

/**
 * The one way the server reads a workbook: these bytes, opened and rendered
 * inside the worker under its heap and time limits, after the zip check. Only
 * the preview comes back. Throws `file_too_large` or `file_damaged` (each
 * kept for these bytes), a SpreadsheetPreviewError when the sheet or window
 * asked for can't be shown, `aborted` on a Stop, `busy` past the reads
 * waiting, or another PersistentRoomShelfError when the worker fails or the
 * wait is too long.
 */
export function previewWorkbook(bytes: Buffer, name: string, options: WorkbookPreviewOptions = {}, signal?: AbortSignal): Promise<WorkbookPreview> {
	if (workbookReadsWaiting >= WORKBOOK_READS_WAITING_MAX) return Promise.reject(new PersistentRoomShelfError("busy", "Too many spreadsheets are being read right now. Try again in a minute."));
	const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
	let held: Buffer | null = bytes;
	return new Promise((resolve, reject) => {
		let waiting = true;
		workbookReadsWaiting += 1;
		const doneWaiting = () => {
			if (!waiting) return;
			waiting = false;
			workbookReadsWaiting -= 1;
		};
		let running = false;
		let answered = false;
		const answer = (fn: () => void) => {
			if (answered) return;
			answered = true;
			held = null;
			doneWaiting();
			clearTimeout(waitLimit);
			signal?.removeEventListener("abort", stop);
			fn();
		};
		const stop = () => answer(() => reject(workbookStopped()));
		const waitLimit = setTimeout(() => {
			if (!running) answer(() => reject(new PersistentRoomShelfError("parse_timeout", `The document could not be processed within ${WORKBOOK_WAIT_MS / 1000}s and was given up on.`)));
		}, WORKBOOK_WAIT_MS);
		if (signal?.aborted) stop();
		else signal?.addEventListener("abort", stop, { once: true });
		let gone: Promise<unknown> = Promise.resolve();
		const turn = workbookTurn.then(async () => {
			if (answered || !held) return;
			running = true;
			doneWaiting();
			try {
				const preview = await previewWorkbookNow(held, contentHash, name, options, { signal, started: (child) => { gone = once(child, "exit"); } });
				answer(() => resolve(preview));
			} catch (error) {
				answer(() => reject(error));
			}
		});
		workbookTurn = turn.then(() => gone).catch(() => undefined);
	});
}

const workbookStopped = () => new PersistentRoomShelfError("aborted", "Stopped before the workbook was read.");

async function previewWorkbookNow(bytes: Buffer, contentHash: string, name: string, options: WorkbookPreviewOptions, job: Pick<ShelfWorkerInput, "signal" | "started">): Promise<WorkbookPreview> {
	// Looked at once its turn came: the same bytes may have been refused while it waited.
	const refused = workbookRefusals.get(contentHash);
	if (refused) throw unreadableError(refused);
	let message: ShelfWorkerMessage;
	try {
		message = await runShelfWorker({ kind: "workbook", name, preview: options, zip: SHELF_ZIP_CAPS }, SHELF_PARSE_TIMEOUT_MS, { bytes, tooLargePastHeap: true, ...job });
	} catch (error) {
		const unreadable = shelfUnreadableOf(error);
		if (unreadable) {
			workbookRefusals.set(contentHash, unreadable);
			if (workbookRefusals.size > WORKBOOK_REFUSALS_KEPT) workbookRefusals.delete(workbookRefusals.keys().next().value!);
		}
		throw error;
	}
	if (message.previewRefused) throw new SpreadsheetPreviewError(message.previewRefused.code, message.previewRefused.message);
	if (typeof message.preview?.text !== "string") throw new PersistentRoomShelfError("parse_failed", "The workbook could not be previewed.");
	return message.preview;
}

export interface ShelfFileText {
	name: string;
	kind: Exclude<ShelfReadableKind, "image">;
	text: string;
	pages: number | null;
	truncated: boolean;
	/** A deck's slide count, when this read parsed it. */
	slides: number | null;
}

const tooLarge = () => new PersistentRoomShelfError("file_too_large", SHELF_UNREADABLE_LINE.too_large);
const damaged = () => new PersistentRoomShelfError("file_damaged", SHELF_UNREADABLE_LINE.damaged);
const unreadableError = (reason: ReadUnreadable) => (reason === "too_large" ? tooLarge() : damaged());

/** Why a read found the room can't read a file, kept with the file until its bytes change; null for any other failure. */
export function shelfUnreadableOf(error: unknown): ReadUnreadable | null {
	if (!(error instanceof PersistentRoomShelfError)) return null;
	return error.code === "file_too_large" ? "too_large" : error.code === "file_damaged" ? "damaged" : null;
}

/**
 * Keeps what a read found in the reading cache: the text, or that the file is
 * too large to read or damaged. Kept only while
 * the file is the one that was read: the document, or its whole room, may be
 * gone by now, and another of its name in its place. The cache is an
 * optimization; a failed write never fails the read.
 */
function keepReading(resolved: ReturnType<typeof resolveShelfFilePath>, paths: { metaPath: string; textPath: string }, found: Omit<ReadingCacheMeta, "schemaVersion" | "name" | "sizeBytes" | "mtimeMs" | "parsedAt" | "reader">, text: string | null): void {
	const now = fs.statSync(resolved.absolutePath, { throwIfNoEntry: false });
	if (!now || now.ino !== resolved.stat.ino || now.mtimeMs !== resolved.stat.mtimeMs) return;
	try {
		fs.mkdirSync(path.dirname(paths.metaPath), { recursive: true, mode: 0o700 });
		const meta: ReadingCacheMeta = {
			schemaVersion: READING_CACHE_SCHEMA_VERSION,
			name: resolved.name,
			sizeBytes: resolved.stat.size,
			mtimeMs: resolved.stat.mtimeMs,
			parsedAt: new Date().toISOString(),
			reader: OFFICE_READER_VERSION,
			...found,
		};
		if (text !== null) fs.writeFileSync(paths.textPath, text, { encoding: "utf-8", mode: 0o600 });
		fs.writeFileSync(paths.metaPath, `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o600 });
	} catch {
		// Read again next time.
	}
}


/**
 * The readable text of one shelf file. Text formats decode directly; pdf,
 * docx, pptx and xlsx go through cache-or-worker. A kind the reader can't
 * read, or a file over a cap, throws with the line its card shows.
 */
export async function readShelfFileText(roomIdRaw: string, rawName: string, options: PersistentRoomShelfStorageOptions = {}, signal?: AbortSignal, workbookWindow: WorkbookPreviewOptions = {}): Promise<ShelfFileText> {
	const resolved = resolveShelfFilePath(roomIdRaw, rawName, options);
	if (resolved.stat.size > SHELF_READ_MAX_FILE_BYTES) throw tooLarge();
	const sniff = sniffShelfFile(resolved.absolutePath, resolved.name);
	if (sniff.kind === "unreadable") throw new PersistentRoomShelfError("unsupported_format", SHELF_UNREADABLE_LINE[sniff.reason]);
	if (sniff.kind === "image") throw new PersistentRoomShelfError("image_not_text", NOTE_IMAGE_IS_VISUAL);
	if (sniff.kind === "text") {
		let text: string;
		try {
			text = decodeText(fs.readFileSync(resolved.absolutePath));
		} catch {
			throw new PersistentRoomShelfError("not_readable", "File cannot be read in this room's Files.");
		}
		return { name: resolved.name, kind: "text", text, pages: null, truncated: false, slides: null };
	}
	if (sniff.kind === "xlsx" && resolved.stat.size > MAX_SPREADSHEET_BYTES) throw tooLarge();

	// pdf / docx / pptx / xlsx: reading cache keyed by filename + content hash,
	// and kind: a read as one kind never stands for another kind's caps, as
	// when a .docx is renamed .xlsx.
	let bytes: Buffer;
	try {
		bytes = fs.readFileSync(resolved.absolutePath);
	} catch {
		throw new PersistentRoomShelfError("not_readable", "File cannot be read in this room's Files.");
	}
	const contentHash = crypto.createHash("sha256").update(bytes).digest("hex");
	const paths = readingCachePaths(String(roomIdRaw), resolved.name, options);
	const cachedMeta = readCachedMeta(paths.metaPath);
	const cached = cachedMeta && cachedMeta.name === resolved.name && cachedMeta.contentHash === contentHash && cachedMeta.kind === sniff.kind && (sniff.kind === "pdf" || cachedMeta.reader === OFFICE_READER_VERSION) ? cachedMeta : null;
	if (cached?.unreadable) throw unreadableError(cached.unreadable);
	const kept = (found: { pages: number | null; truncated: boolean; slides?: number; unreadable?: ReadUnreadable }, text: string | null) => keepReading(resolved, paths, { contentHash, kind: sniff.kind, ...found }, text);

	if (cached) {
		let text: string | null = null;
		try {
			text = fs.readFileSync(paths.textPath, "utf-8");
		} catch {
			// Stale/torn cache: fall through to a fresh parse.
		}
		if (text !== null) {
			// The scanned-PDF refusal applies to cached extractions too — the
			// cache remembers the (empty) parse so the refusal stays cheap.
			if (shelfPdfExtractionIsBlank(sniff.kind, text)) throw new PersistentRoomShelfError("no_text_layer", NOTE_PDF_NO_TEXT_LAYER);
			return { name: resolved.name, kind: sniff.kind, text, pages: cached.pages, truncated: cached.truncated, slides: cached.slides ?? null };
		}
	}
	let parsed: Awaited<ReturnType<typeof runShelfParseWorker>>;
	try {
		// A workbook is read from the bytes just hashed, so what is kept is what was read.
		parsed = sniff.kind === "xlsx" ? await shelfWorkbookText(bytes, resolved.name, workbookWindow, signal) : await runShelfParseWorker(resolved.absolutePath, sniff.kind);
	} catch (error) {
		const unreadable = shelfUnreadableOf(error);
		if (unreadable) kept({ pages: null, truncated: false, unreadable }, null);
		throw error;
	}
	// A workbook's preview names the file, so its text is not kept: a rename would show the old name.
	if (sniff.kind !== "xlsx") kept({ pages: parsed.pages, truncated: parsed.truncated, ...(parsed.slides !== null ? { slides: parsed.slides } : {}) }, parsed.text);
	// Extraction succeeded but produced no text: the honest scanned-PDF note,
	// AFTER the cache write so the next attempt branches without re-parsing.
	if (shelfPdfExtractionIsBlank(sniff.kind, parsed.text)) throw new PersistentRoomShelfError("no_text_layer", NOTE_PDF_NO_TEXT_LAYER);
	return { name: resolved.name, kind: sniff.kind, text: parsed.text, pages: parsed.pages, truncated: parsed.truncated, slides: parsed.slides };
}

/** A workbook's preview as the chat files read it, under the file's name: the window asked for, or its first sheet's opening rows. */
async function shelfWorkbookText(bytes: Buffer, name: string, window: WorkbookPreviewOptions, signal: AbortSignal | undefined): Promise<Awaited<ReturnType<typeof runShelfParseWorker>>> {
	try {
		return { text: (await previewWorkbook(bytes, name, window, signal)).text, pages: null, truncated: false, slides: null };
	} catch (error) {
		if (error instanceof SpreadsheetPreviewError) throw new PersistentRoomShelfError("parse_failed", error.message);
		throw error;
	}
}

// ── Vision reads (vision slice) ─────────────────────────────────────────────

export interface ShelfImageForVision {
	name: string;
	mimeType: string;
	/** base64 of the pass-through original, or of the worker's downscaled JPEG. */
	dataBase64: string;
	width: number;
	height: number;
	/** Bytes of the ORIGINAL file on disk (what the room should cite). */
	bytes: number;
	downscaled: boolean;
}

/**
 * An image shelf file prepared for the provider's vision: decoded (and, when
 * over the caps, downscaled) inside the isolated worker — hostile image bytes
 * get the same blast fence as hostile documents.
 */
export async function readShelfImageForVision(roomIdRaw: string, rawName: string, options: PersistentRoomShelfStorageOptions = {}): Promise<ShelfImageForVision> {
	const resolved = resolveShelfFilePath(roomIdRaw, rawName, options);
	if (resolved.stat.size > SHELF_READ_MAX_FILE_BYTES) {
		throw tooLarge();
	}
	const sniff = sniffShelfFile(resolved.absolutePath, resolved.name);
	if (sniff.kind !== "image" || !sniff.imageMimeType) throw new PersistentRoomShelfError("not_image", "This file is not an image.");
	const message = await runShelfWorker({
		absolutePath: resolved.absolutePath,
		kind: "image",
		image: { maxDimension: SHELF_VISION_IMAGE_MAX_DIMENSION, maxPassthroughBytes: SHELF_VISION_IMAGE_PASSTHROUGH_MAX_BYTES, mimeType: sniff.imageMimeType },
	}, SHELF_VISION_TIMEOUT_MS);
	const image = message.image;
	if (!image || typeof image.imageBase64 !== "string" || !image.imageBase64) throw new PersistentRoomShelfError("parse_failed", "The image could not be prepared for visual reading.");
	return {
		name: resolved.name,
		mimeType: image.mimeType,
		dataBase64: image.imageBase64,
		width: image.width,
		height: image.height,
		bytes: resolved.stat.size,
		downscaled: image.downscaled === true,
	};
}

export interface ShelfPdfRasterForVision {
	name: string;
	pages: Array<{ page: number; mimeType: string; dataBase64: string }>;
	totalPages: number;
	firstPage: number;
	lastPage: number;
}

/**
 * A window of PDF pages rendered to images for the provider's vision — the
 * scanned-document path (extraction came back blank, so the text layer cannot
 * carry the content). Bounded per read: at most SHELF_RASTER_PAGES_PER_READ
 * pages from `firstPage`, each within the pixel budget, all inside the worker.
 */
export async function rasterizeShelfPdfForVision(roomIdRaw: string, rawName: string, firstPage: number, options: PersistentRoomShelfStorageOptions = {}): Promise<ShelfPdfRasterForVision> {
	const resolved = resolveShelfFilePath(roomIdRaw, rawName, options);
	if (resolved.stat.size > SHELF_READ_MAX_FILE_BYTES) {
		throw tooLarge();
	}
	const sniff = sniffShelfFile(resolved.absolutePath, resolved.name);
	if (sniff.kind !== "pdf") throw new PersistentRoomShelfError("not_pdf", "This file is not a PDF.");
	const start = Number.isFinite(firstPage) && firstPage >= 1 ? Math.floor(firstPage) : 1;
	const message = await runShelfWorker({
		absolutePath: resolved.absolutePath,
		kind: "pdf-raster",
		raster: { firstPage: start, pageCount: SHELF_RASTER_PAGES_PER_READ, targetWidth: SHELF_RASTER_TARGET_WIDTH, maxPixels: SHELF_RASTER_MAX_PIXELS },
	}, SHELF_VISION_TIMEOUT_MS);
	const raster = message.raster;
	if (!raster || !Array.isArray(raster.pages) || raster.pages.length === 0) throw new PersistentRoomShelfError("parse_failed", "The document's pages could not be rendered for visual reading.");
	const pages = raster.pages
		.filter((page) => typeof page?.imageBase64 === "string" && page.imageBase64 && typeof page?.page === "number")
		.map((page) => ({ page: page.page, mimeType: String(page.mimeType || "image/jpeg"), dataBase64: page.imageBase64 }));
	if (pages.length === 0) throw new PersistentRoomShelfError("parse_failed", "The document's pages could not be rendered for visual reading.");
	return {
		name: resolved.name,
		pages,
		totalPages: raster.totalPages,
		firstPage: pages[0]!.page,
		lastPage: pages[pages.length - 1]!.page,
	};
}

/** The Office kinds the side panel draws, by their extension; null for any other file. */
export function shelfOfficeKind(name: string): "docx" | "xlsx" | "pptx" | null {
	const extension = path.posix.extname(name).toLowerCase().slice(1);
	return extension === "docx" || extension === "xlsx" || extension === "pptx" ? extension : null;
}

const officeCap = (kind: "docx" | "xlsx" | "pptx") => (kind === "xlsx" ? MAX_SPREADSHEET_BYTES : SHELF_READ_MAX_FILE_BYTES);

/**
 * How the side panel's view route refuses a file readShelfOfficeFile threw on:
 * too large past the worker's caps, out of time on a busy computer, or damaged.
 */
export function shelfViewRefusal(error: unknown): { status: 413 | 503 | 422; body: { error: string; code: "too_large" | "timeout" | "damaged" } } {
	if (shelfUnreadableOf(error) === "too_large") return { status: 413, body: { error: "The file is too large to show.", code: "too_large" } };
	if (error instanceof PersistentRoomShelfError && error.code === "parse_timeout") return { status: 503, body: { error: "The file took too long to open.", code: "timeout" } };
	return { status: 422, body: { error: "The file could not be shown.", code: "damaged" } };
}

/**
 * A Word, Excel or PowerPoint file's own bytes, for the side panel's engines
 * to draw in their sealed frame, sent only once the server's checks pass them:
 * the size cap (the room's spreadsheet size for a workbook), and in the
 * document worker, on those very bytes: the package's main part of the kind
 * the name says, at most SHELF_PPTX_MAX_SLIDES slides in a deck, and every zip
 * entry inflated under the zip caps. Nothing is kept. Throws too large,
 * damaged, or `parse_timeout` when the check ran out of time.
 */
export async function readShelfOfficeFile(resolved: ReturnType<typeof resolveShelfFilePath>, signal?: AbortSignal): Promise<Buffer> {
	const kind = shelfOfficeKind(resolved.name);
	if (!kind) throw damaged();
	if (resolved.stat.size > officeCap(kind)) throw tooLarge();
	let bytes: Buffer;
	try {
		bytes = fs.readFileSync(resolved.absolutePath);
	} catch {
		throw new PersistentRoomShelfError("not_readable", "File cannot be read in this room's Files.");
	}
	return checkOfficeBytes(bytes, resolved.name, signal);
}

/** The same checks on bytes already read (a file of the room's folders, read through the file checked): those bytes come back once they pass. */
export async function checkOfficeBytes(bytes: Buffer, name: string, signal?: AbortSignal): Promise<Buffer> {
	const kind = shelfOfficeKind(name);
	if (!kind) throw damaged();
	if (bytes.length > officeCap(kind)) throw tooLarge();
	// Only a zip goes on; what kind of package it is, the worker reads from its own parts.
	if (!startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) throw damaged();
	let checked: ShelfWorkerMessage;
	try {
		checked = await runShelfWorker({ kind: "zip-check", office: kind, zip: SHELF_ZIP_CAPS, maxSlides: SHELF_PPTX_MAX_SLIDES }, SHELF_PARSE_TIMEOUT_MS, { bytes, signal });
	} catch (error) {
		// Past the worker's heap the file is too large; out of time it may be any file on a busy computer, so the route's plain refusal says it.
		if (error instanceof PersistentRoomShelfError && error.code === "too_complex") throw tooLarge();
		throw error;
	}
	if (checked.checked !== true) throw damaged();
	return bytes;
}
