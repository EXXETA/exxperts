/**
 * "When an invoice lands in Downloads": what the person's own window sends, and what the chat's AI fills in for it. Read the
 * same way by the server and the page. Nothing waits by it: that takes the person's own press. Browser-safe.
 */

/** The value of suggest_task's `repeat` for it. */
export const WHEN_FILE_ARRIVES = "file";

/** Which files count, by what their names end in. The words are the page's; `one` is for a single file. */
export const FILE_KINDS = {
	any: { many: "Any file", ends: [] },
	pdf: { many: "PDFs", ends: ["pdf"] },
	picture: { many: "Pictures", ends: ["jpg", "jpeg", "png", "heic", "heif", "webp", "gif", "tif", "tiff", "bmp"] },
	document: { many: "Documents", ends: ["pdf", "doc", "docx", "odt", "rtf", "txt", "md", "pages", "ppt", "pptx", "odp"] },
	table: { many: "Spreadsheets", ends: ["xls", "xlsx", "xlsm", "csv", "tsv", "ods", "numbers"] },
} as const satisfies Record<string, { many: string; ends: readonly string[] }>;
export type FileKind = keyof typeof FILE_KINDS;
export const FILE_KIND_NAMES = Object.keys(FILE_KINDS) as FileKind[];

/** Which files: their kind, and words of which any one stands in the name. */
export interface FileWanted { kind: FileKind; words: string[] }
export interface FolderWaitAsk extends FileWanted {
	name: string;
	instructions: string;
	/** The folder's own path. Chosen by the person at the computer, never by an AI. */
	folder: string;
}
/** Filled in by the chat's AI: everything but the folder. */
export type FolderWaitOffer = Omit<FolderWaitAsk, "folder">;
export const FOLDER_WAIT_LIMITS = { name: 160, instructions: 20_000, words: 10, word: 100, folder: 4_096 } as const;

const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
const line = (value: unknown, most: number): string => (typeof value === "string" ? value.replace(UNSEEN, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");
/** As names are compared: one computer writes é in one letter, the next in two. */
const folded = (value: string): string => value.normalize("NFC").toLowerCase();

/** What stands between commas in the window's field. */
export const wordsIn = (said: string): string[] => said.split(/[,;\n]/);

function readWanted(given: Record<string, unknown>): FileWanted | { problem: string } {
	const words = [...new Set((Array.isArray(given.words) ? given.words : []).map((word) => line(word, FOLDER_WAIT_LIMITS.word)).filter(Boolean))];
	if (words.length > FOLDER_WAIT_LIMITS.words) return { problem: `Name ${FOLDER_WAIT_LIMITS.words} words at most.` };
	return { kind: FILE_KIND_NAMES.find((kind) => kind === given.kind) ?? "any", words };
}

function readOffer(given: Record<string, unknown>): FolderWaitOffer | { problem: string } {
	const name = line(given.name, FOLDER_WAIT_LIMITS.name), instructions = typeof given.instructions === "string" ? given.instructions.trim() : "";
	if (!name || !instructions) return { problem: "Give it a name and instructions." };
	if (instructions.length > FOLDER_WAIT_LIMITS.instructions) return { problem: "The instructions are too long." };
	const wanted = readWanted(given);
	return "problem" in wanted ? wanted : { name, instructions, ...wanted };
}

const asRecord = (raw: unknown): Record<string, unknown> => (raw && typeof raw === "object" ? raw as Record<string, unknown> : {});

/** The wait, or what is wrong with it, in words for whoever filled it in. Whether the folder may be watched is the server's to say. */
export function readFolderWait(raw: unknown): FolderWaitAsk | { problem: string } {
	const given = asRecord(raw), offer = readOffer(given);
	if ("problem" in offer) return offer;
	const folder = typeof given.folder === "string" ? given.folder : "";
	if (!folder || folder.length > FOLDER_WAIT_LIMITS.folder || /\p{Cc}/u.test(folder)) return { problem: "Choose a folder." };
	return { ...offer, folder };
}
/** Which files the window asks about while it is being filled in. */
export const readFileWanted = (raw: unknown): FileWanted | { problem: string } => readWanted(asRecord(raw));

/** suggest_task's call, where it is about a file that arrives; null for any other. */
export function readFolderOffer(args: unknown): FolderWaitOffer | { problem: string } | null {
	const said = asRecord(args);
	return said.repeat === WHEN_FILE_ARRIVES ? readOffer({ name: said.name, instructions: said.instructions, kind: said.file_kind, words: said.file_words }) : null;
}

/** Whether a file of this name is one of those. */
export function isWanted({ kind, words }: FileWanted, fileName: string): boolean {
	const name = folded(fileName), dot = name.lastIndexOf("."), ends: readonly string[] = FILE_KINDS[kind].ends;
	if (ends.length > 0 && !(dot > 0 && ends.includes(name.slice(dot + 1)))) return false;
	return words.length === 0 || words.some((word) => name.includes(folded(word)));
}

/**
 * One run of a room that waits for files. It is kept as a one-time task, but the person made the wait and not the task, so the
 * lists of tasks leave it out: the wait's own line says what it does.
 */
export const isFolderWaitRun = (job: { type: string; prompt: string }): boolean => job.type === "once" && /^(?:A file this room waits|\d+ files this room waits) for ha(?:s|ve) arrived\. /.test(job.prompt);

/** The folder's own name, as every list says it. */
export const folderName = (folder: string): string => folder.split(/[\\/]+/).filter(Boolean).at(-1) ?? folder;

/** "PDFs with “invoice” or “bill” in the name". */
export function wantedWords({ kind, words }: FileWanted): string {
	const said = words.map((word) => `“${word}”`), named = said.length > 1 ? `${said.slice(0, -1).join(", ")} or ${said.at(-1)}` : said[0];
	return `${FILE_KINDS[kind].many}${named ? ` with ${named} in the name` : ""}`;
}
