/**
 * Finding places by their words in a room's folders (grep's `words`): text files, and the PDF, Word, PowerPoint and
 * Excel files a search for a pattern can't look into. The caller walks and reads through the room's fence, or its box;
 * here is what is done with what it may open (word-places.ts ranks, kept-document-words.ts keeps the documents' texts).
 */
import path from "node:path";
import { type DocumentOnDisk, type DocumentWords, keepDocumentWords, keptDocumentWords, tidyDocumentWords } from "./kept-document-words.js";
import { decodeText, OFFICE_READER_VERSION, runShelfParseWorker, SHELF_READ_MAX_FILE_BYTES, shelfPdfExtractionIsBlank, sniffShelfFileBuffer, workbookWords } from "./persistent-room-shelf-reading.js";
import { withPrivateCopy } from "./private-copy.js";
import { type WordPlace, WordSearch } from "./word-places.js";

/** A file the room may open, by its real path, and how the tools show it. */
export interface FolderFile extends DocumentOnDisk {
	shown: string;
}

const DOCUMENTS = new Set([".pdf", ".docx", ".pptx", ".potx", ".xlsx"]);
/** What holds no words a search could find, so it is never opened for one. A scan's picture is read by looking at it. */
const NO_WORDS = new Set((
	".png .jpg .jpeg .gif .webp .heic .heif .bmp .tif .tiff .ico .icns .svg .psd .ai .raw .dng " +
	".mp3 .m4a .wav .flac .ogg .aac .mp4 .mov .avi .mkv .webm .m4v " +
	".zip .gz .tgz .bz2 .xz .7z .rar .tar .dmg .iso .pkg .msi .exe .dll .so .dylib .bin .dat .class .jar .wasm .o .a .pyc " +
	".doc .xls .ppt .key .pages .numbers .odt .ods .odp .sqlite .db .mdb .ttf .otf .woff .woff2 .map .lock"
).split(" "));
const TEXT_MAX_BYTES = 2 * 1024 * 1024;
/** How much is read at once, and how much one search looks through. */
const READ_AT_ONCE_BYTES = 24 * 1024 * 1024;
const READ_AT_ONCE_FILES = 400;
const SEARCH_MAX_CHARS = 30_000_000;
// Each document is read in a process of its own: two at once leave a small computer room for everything else.
const DOCUMENTS_AT_ONCE = 2;

export interface FolderWords {
	places: WordPlace[];
	holding: number;
	languages: string[];
	searched: number;
	/** Documents whose text wasn't there yet when the time was over: the next search goes on with them. */
	later: number;
	tooLarge: number;
	/** Files with the words in their name that hold no text to search, as shown. */
	namedOnly: string[];
	/** The search ended before it had looked at every text. */
	cut: boolean;
}

export interface FolderWordsInput {
	words: string;
	files: readonly FolderFile[];
	/** The files' bytes in the order asked for, null for one that can't be opened now. */
	read: (files: readonly FolderFile[]) => Promise<Array<Buffer | null>>;
	limit: number;
	/** When the search answers with what it has. */
	deadline: number;
	signal?: AbortSignal;
	/** Where the room keeps its documents' texts, and whether the text of a path that wasn't found goes. */
	keptIn: string;
	gone: (real: string) => boolean;
}

const extensionOf = (file: { real: string }): string => path.extname(file.real).toLowerCase();

/** A document's text from its bytes; what the reader makes of a broken one, or one it gives up on, is that it holds none. */
async function documentWords(name: string, bytes: Buffer): Promise<DocumentWords> {
	const sniff = sniffShelfFileBuffer(bytes, name);
	try {
		if (sniff.kind === "xlsx") return await workbookWords(bytes, name);
		if (sniff.kind !== "pdf" && sniff.kind !== "docx" && sniff.kind !== "pptx") return { why: "unreadable" };
		const { kind } = sniff;
		const parsed = await withPrivateCopy(name, bytes, (copy) => runShelfParseWorker(copy, kind));
		return shelfPdfExtractionIsBlank(kind, parsed.text) ? { why: "scan" } : { text: parsed.text, truncated: parsed.truncated };
	} catch {
		return { why: "unreadable" };
	}
}

/** The files in parts that are read at once. */
function* parts(files: readonly FolderFile[]): Generator<FolderFile[]> {
	let part: FolderFile[] = [];
	let bytes = 0;
	for (const file of files) {
		if (part.length > 0 && (bytes + file.size > READ_AT_ONCE_BYTES || part.length >= READ_AT_ONCE_FILES)) {
			yield part;
			part = [];
			bytes = 0;
		}
		part.push(file);
		bytes += file.size;
	}
	if (part.length > 0) yield part;
}

export async function searchFolderWords(input: FolderWordsInput): Promise<FolderWords> {
	const { files, keptIn, deadline, signal } = input;
	const search = new WordSearch(input.words);
	const over = () => signal?.aborted === true || Date.now() > deadline;
	const found: Omit<FolderWords, "places" | "holding" | "languages"> = { searched: 0, later: 0, tooLarge: 0, namedOnly: [], cut: false };
	let chars = 0;
	const add = async (file: FolderFile, text: string): Promise<void> => {
		if (chars + text.length > SEARCH_MAX_CHARS) {
			found.cut = true;
			return;
		}
		chars += text.length;
		found.searched += 1;
		await search.add(file.shown, text, () => signal?.aborted === true);
	};
	const without = (file: FolderFile) => {
		if (search.inName(path.basename(file.shown))) found.namedOnly.push(file.shown);
	};

	// The ones whose names say it come first, then the newest: what the time doesn't reach is what matters least.
	const named = new Map(files.map((file) => [file, search.inName(path.basename(file.shown))] as const));
	const inOrder = [...files].sort((one, other) => Number(named.get(other)) - Number(named.get(one)) || other.mtimeMs - one.mtimeMs);
	const texts: FolderFile[] = [];
	const documents: FolderFile[] = [];
	for (const file of inOrder) {
		const extension = extensionOf(file);
		if (NO_WORDS.has(extension)) without(file);
		else if (file.size > (DOCUMENTS.has(extension) ? SHELF_READ_MAX_FILE_BYTES : TEXT_MAX_BYTES)) found.tooLarge += 1;
		else if (file.size > 0) (DOCUMENTS.has(extension) ? documents : texts).push(file);
	}
	await tidyDocumentWords(keptIn, documents, input.gone);

	const looked = async (file: FolderFile, words: DocumentWords): Promise<void> => ("why" in words ? without(file) : add(file, words.text));
	const unread: FolderFile[] = [];
	for (const file of documents) {
		if (signal?.aborted) break;
		const kept = await keptDocumentWords(keptIn, file, OFFICE_READER_VERSION);
		if (kept) await looked(file, kept);
		else unread.push(file);
	}
	for (const part of parts(texts)) {
		if (over()) {
			found.cut = true;
			break;
		}
		const bytes = await input.read(part);
		for (const [at, file] of part.entries()) {
			const one = bytes[at];
			if (one && sniffShelfFileBuffer(one, path.basename(file.real)).kind === "text") await add(file, decodeText(one));
			if (over()) {
				found.cut = true;
				break;
			}
		}
	}

	// One that is being read when the time is over is kept once it is done, and the search answers without it.
	found.later = unread.length;
	const next = unread[Symbol.iterator]();
	let answered = false;
	const readOn = async (): Promise<void> => {
		for (const file of next) {
			if (over()) return;
			const [bytes] = await input.read([file]);
			const words: DocumentWords | null = bytes ? await documentWords(path.basename(file.real), bytes) : null;
			if (words) await keepDocumentWords(keptIn, file, OFFICE_READER_VERSION, words);
			if (answered) return;
			found.later -= 1;
			if (words) await looked(file, words);
		}
	};
	let timer: NodeJS.Timeout | undefined;
	let stop: (() => void) | undefined;
	try {
		await Promise.race([
			Promise.all(Array.from({ length: DOCUMENTS_AT_ONCE }, readOn)),
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
				stop = resolve;
				signal?.addEventListener("abort", resolve as () => void, { once: true });
			}),
		]);
	} finally {
		answered = true;
		clearTimeout(timer);
		if (stop) signal?.removeEventListener("abort", stop);
	}
	return { ...search.best(input.limit), languages: search.languages, ...found };
}
