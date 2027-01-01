import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { Type, type Static } from "typebox";
import { applyEditsToNormalizedContent, detectSupportedImageMimeTypeFromFile, ensureTool, formatDimensionNote, getToolPath, imageOmittedNote, MAX_SPREADSHEET_BYTES, resizeImage, SpreadsheetPreviewError, getAgentDir, type ToolDefinition, withFileMutationQueue, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { type FileVersion, withFileVersions } from "./changed-since-read.js";
import { editedText } from "./line-ends.js";
import { programStartsIn } from "./long-folders.js";
import { isPersistentRoomWorkspaceToolBundleEnabled, persistentRoomWorkspaceToolNamesForPolicy } from "./persistent-room-tool-policy.js";
import { PersistentRoomShelfError, persistentRoomReadingCacheDirPath } from "./persistent-room-shelf.js";
import { decodeText, NOT_READ_NOTICE, previewWorkbook, readBytesFor, readWindow, SHELF_READ_MAX_FILE_BYTES, runShelfParseWorker, shelfPdfExtractionIsBlank, type ShelfFileSniff, shelfUnreadableOf, sniffShelfFileBuffer, type WorkbookPreview } from "./persistent-room-shelf-reading.js";
import type { PersistentRoomCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { IN_FLIGHT_TEMPORARY_MARK, roomFilesAreTheFolder } from "./room-files-folder.js";
import { PERSISTENT_ROOM_APP_SIBLING_GLOBS, PERSISTENT_ROOM_APP_STATE_SEGMENTS, PERSISTENT_ROOM_SECRET_FILENAME_TEMPLATES, PERSISTENT_ROOM_ZIP_OPENS_FILENAME_GLOBS } from "./persistent-room-workspace-policy.js";
import { BeyondNotHeld, type ClosedKeys, closedRefusal, coveringRoot, type DataRead, type FenceAccess, type FencedPath, type FenceRoot, fencePath, foldPart, globToRegExp, linkRefused, matchesGlob, normalizeSlashes, RoomFilesError, roomFence as fenceWith, type RoomFence, roomFilesFence, showPath, under } from "./room-files.js";
import { noteChange, type Stood } from "./room-file-steps.js";
import { keepChange, keepsVersions, keepWhole } from "./room-file-versions.js";
import { refuseNoTextName, refuseUnseen, roomSawFile } from "./room-overwrites.js";
import { type FolderFile, searchFolderWords } from "./folder-words.js";
import { keptDocumentsDir } from "./kept-document-words.js";
import { withPrivateCopy } from "./private-copy.js";
import { renameMeant } from "./rename-meant.js";
import { renamedInstead } from "./renamed-instead.js";
import { ROOM_FILES_FOLDER } from "./shared-room-label.js";
import { placesNotices, placesText, SEARCH_WORDS_ARE, searchOnceMore } from "./word-places.js";
import { SHELF_UNREADABLE_LINE } from "./shelf-file-unreadable.js";
import { unlockedPdf } from "./unlocked-pdfs.js";
import { BoundedPattern, oneSearchAtATime, SearchTooSlow } from "./room-files-search.js";
import { BoxFiles, boxedCommandSinceStart, FILES_STOPPED_LINE, notEnoughSpace, READ_LIMIT_BYTES, type SearchMatch, tooLargeForTool } from "./room-box/box-files.js";
import { BoxFault } from "./room-box/box-process.js";
import type { RoomBox } from "./room-box/box-session.js";
import { readOnlyNextLine, type ReadOnlyNext } from "./room-box/card-text.js";
import { readAlsoAllowed } from "./room-box/also-allowed.js";
import type { AnswerFolders } from "./room-box/folder-question.js";
import type { FolderWait } from "./room-box/windows/folder-wait.js";
import { NOT_A_TEXT_FILE } from "./files-asked.js";
import { SheetProblem } from "./room-jobs/sheet-file.js";
import { workbookFrom } from "./table-as-workbook.js";
import { tableIn } from "./table-in-text.js";
import { roomSkillFolders } from "./skills-executable.js";
import { agentSkillsDir } from "./skills-store.js";

const DEFAULT_LS_LIMIT = 500;
const DEFAULT_FIND_LIMIT = 1000;
const MAX_FIND_LIMIT = 2000;
const MAX_FIND_VISITED = 10000;
const DEFAULT_GREP_LIMIT = 200;
const MAX_GREP_LIMIT = 1000;
const MAX_GREP_FILE_BYTES = 2 * 1024 * 1024;
const MAX_GREP_LINE_CHARS = 500;
const MAX_GREP_OUTPUT_CHARS = 50 * 1024;
// The ripgrep engine matches in linear time; the JavaScript walk fallback does
// not, so a pathological pattern can stall the whole server on one test() call.
// The pattern-length cap, the per-line scan window, and the wall-clock budget
// below bound that exposure for the fallback; they do not eliminate it.
const MAX_GREP_PATTERN_CHARS = 512;
const MAX_GREP_SCAN_LINE_CHARS = 2000;
const GREP_TIME_BUDGET_MS = 10_000;
// Waiting on a first-time ripgrep download is capped so a slow network degrades
// one call to the walk engine instead of hanging it.
const RIPGREP_ENSURE_WAIT_MS = 15_000;
// Test seam and operator escape hatch: forces the walk engine for bounded grep.
const DISABLE_RIPGREP_ENV = "EXXETA_BOUNDED_GREP_DISABLE_RIPGREP";
const MAX_GREP_CONTEXT = 20;
// A search in words answers with whole places, not lines: a few of them are what a question needs.
const DEFAULT_WORD_PLACES = 8;
export const MAX_WORD_PLACES = 25;
const MAX_WORDS_CHARS = 1_000;
const WORDS_TIME_BUDGET_MS = 20_000;
const WORDS_NAMED_SHOWN = 5;
// Large and rarely what a search is after: a walk goes into these only when it starts inside one.
const WALK_SKIPPED_FOLDERS = [".git", "node_modules"] as const;

/** The tools' inputs. They go to the AI with every message, so each says only what its name doesn't. */
function workspaceSchemas(where: string, how: string) {
	const workspaceReadSchema = Type.Object({
		path: Type.String({ description: how }),
		offset: Type.Optional(Type.Number({ description: "First line, or .xlsx row, from 1" })),
		limit: Type.Optional(Type.Number({ description: "Lines, or .xlsx rows (30, at most 100)" })),
		sheet: Type.Optional(Type.Union([Type.String(), Type.Number()], { description: ".xlsx: the sheet's name or number; else the first" })),
		columns: Type.Optional(Type.Number({ description: ".xlsx: 12, at most 30" })),
	});

	const workspaceLsSchema = Type.Object({
		path: Type.Optional(Type.String({ description: `Left out: ${where}` })),
		limit: Type.Optional(Type.Number({ description: "500 unless given" })),
	});

	const workspaceFindSchema = Type.Object({
		pattern: Type.String({ description: "Such as *.md or **/*.json" }),
		path: Type.Optional(Type.String({ description: `Where to look. Left out: ${where}` })),
		limit: Type.Optional(Type.Number({ description: "1000 unless given" })),
	});

	const workspaceGrepSchema = Type.Object({
		pattern: Type.String({ description: "A JavaScript regular expression, or plain words with literal" }),
		path: Type.Optional(Type.String({ description: `A file or folder. Left out: ${where}` })),
		glob: Type.Optional(Type.String({ description: "Only files that match, such as *.ts" })),
		ignoreCase: Type.Optional(Type.Boolean()),
		literal: Type.Optional(Type.Boolean()),
		context: Type.Optional(Type.Number({ description: `Lines around each match, at most ${MAX_GREP_CONTEXT}` })),
		limit: Type.Optional(Type.Number({ description: "200 unless given, at most 1000" })),
	});

	const workspaceWriteSchema = Type.Object({
		path: Type.String({ description: how }),
		content: Type.String(),
		overwrite: Type.Optional(Type.Boolean({ description: "Replace the file that is there" })),
	});

	const workspaceEditReplaceSchema = Type.Object({ oldText: Type.String(), newText: Type.String() }, { additionalProperties: false });

	const workspaceEditSchema = Type.Object({ path: Type.String({ description: how }), edits: Type.Array(workspaceEditReplaceSchema) }, { additionalProperties: false });
	return { read: workspaceReadSchema, ls: workspaceLsSchema, find: workspaceFindSchema, grep: workspaceGrepSchema, write: workspaceWriteSchema, edit: workspaceEditSchema };
}

const folderSchemas = workspaceSchemas("this room's folder", "From this room's folder, or a whole or ~ path");
/** In a folder a search takes words too (`grepWords`). On a shared server the room's files are search_file's to search so. */
const FOLDER_SCHEMAS = {
	...folderSchemas,
	grep: Type.Object({
		words: Type.Optional(Type.String({ description: `${SEARCH_WORDS_ARE}. Looks in PDF, Word, PowerPoint and Excel files too` })),
		...folderSchemas.grep.properties,
		pattern: Type.Optional(Type.String({ description: "Instead of words, for code, names and numbers: a JavaScript regular expression, or plain text with literal. Text files only" })),
		limit: Type.Optional(Type.Number({ description: `${DEFAULT_WORD_PLACES} places or 200 matches unless given, at most ${MAX_WORD_PLACES} or 1000` })),
	}),
};
const FILES_SCHEMAS = workspaceSchemas("this room's files", "Its name");
const workspaceReadSchema = FOLDER_SCHEMAS.read;
const workspaceLsSchema = FOLDER_SCHEMAS.ls;
const workspaceFindSchema = FOLDER_SCHEMAS.find;
const workspaceGrepSchema = FOLDER_SCHEMAS.grep;
const workspaceWriteSchema = FOLDER_SCHEMAS.write;
const workspaceEditSchema = FOLDER_SCHEMAS.edit;

/** `maxBytes`: how much one read may give the AI that asks. */
type WorkspaceReadInput = Static<typeof workspaceReadSchema> & { maxBytes?: number };
type WorkspaceLsInput = Static<typeof workspaceLsSchema>;
type WorkspaceFindInput = Static<typeof workspaceFindSchema>;
type WorkspaceGrepInput = Static<typeof workspaceGrepSchema>;
type WorkspaceWriteInput = Static<typeof workspaceWriteSchema>;
type WorkspaceEditInput = Static<typeof workspaceEditSchema>;

type WorkspaceToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type TextToolResult = { content: WorkspaceToolContent[]; details: Record<string, unknown> | undefined };

/** The tools' error: a code, and a line the model can pass on. */
export { RoomFilesError as PersistentRoomWorkspaceToolError };

type GuardPurpose = "read" | "list" | "find" | "write";

export { withPrivateCopy };

/** A path through the fence that is there now, with its stat. */
export interface PersistentRoomWorkspaceToolGuardResult extends FencedPath {
	stat: fs.Stats;
}

/** One call: the fence as it stands now, and what the call's listing left out. */
interface FenceCall {
	fence: RoomFence;
	leftOut: Set<string>;
}

function toolResult(text: string, details?: Record<string, unknown>): TextToolResult {
	return { content: [{ type: "text", text }], details: details && Object.keys(details).length > 0 ? details : undefined };
}

function normalizeLimit(value: number | undefined, fallback: number, max: number): number {
	if (value === undefined || Number.isNaN(value)) return fallback;
	if (!Number.isFinite(value) || value < 1) return fallback;
	return Math.min(Math.floor(value), max);
}

/**
 * The folders of the skills on in the room that it may open (`roomSkillFolders`), opened for reading only.
 * A shared-folder skill's opens at the real folder its walk found, never resolved again here.
 */
function onSkillFolders(roomId: string): DataRead[] {
	return roomSkillFolders(roomId).flatMap((skill) => {
		if (skill.shared) return [{ path: skill.skillDir, shared: true as const }];
		try {
			return [{ path: fs.realpathSync.native(skill.skillDir) }];
		} catch {
			return [];
		}
	});
}

/** The app's skills folder by its real path, so a refusal there can say what it is (`skillsFolderRefusal`); undefined when it isn't there. */
function skillsFolderReal(): string | undefined {
	try {
		return fs.realpathSync.native(agentSkillsDir());
	} catch {
		return undefined;
	}
}

/** Whether a folder is at or inside what a call that waited holds (`folderWait`). */
type Held = (folder: string) => boolean;

/** What one call may reach: with `held`, only what it holds; with `free`, as a room that asks nothing, beyond its folders too. */
interface Reach {
	held?: Held;
	free?: boolean;
	/** The free bytes on a folder's disk (`freeSpace`). */
	freeSpace?: (folder: string) => number;
	/** The running answer's temp for its commands, so a refusal there says what it is (`ownTempRefusal`). */
	temp?: string;
}

/**
 * The room's fence as the file tools see it: its folders and the running answer's own, its skills' folders for reading, and in the box this turn's long output.
 * With `held`, it opens only the folders the call holds: one given later waits for the next call.
 */
function roomFence(policy: PersistentRoomCapabilityPolicy, box?: RoomBox, answer?: AnswerFolders, { held, free = false, temp }: Reach = {}): RoomFence {
	// On a shared server the room's own files, found from the room: never a stored folder, list or skill.
	if (roomFilesAreTheFolder()) return roomFilesFence(policy.agentId);
	const opened = fenceWith(policy, (roomId) => [...onSkillFolders(roomId), ...(box?.spills() ?? []).map((spill) => ({ path: spill }))], answer, free, skillsFolderReal());
	const fence = temp ? { ...opened, ownTemp: temp } : opened;
	return held ? { ...fence, roots: () => fence.roots().filter((root) => held(root.path)), beyond: fence.beyond && { ...fence.beyond, held } } : fence;
}

/** Where a call reads and writes: the room's box, or null for the server's own reads behind the fence. */
type Files = BoxFiles | null;

/** One call's fence, and the box it reads and writes through when there is one. */
function callFence(policy: PersistentRoomCapabilityPolicy, box?: RoomBox, answer?: AnswerFolders, reach: Reach = {}): { fence: RoomFence; files: Files } {
	const fence = roomFence(policy, box, answer, reach);
	return { fence, files: box ? new BoxFiles(box, fence) : null };
}

/** The box opens only the room's folders: a path beyond them, in a room that asks nothing, is the server's to open. */
const filesFor = (fenced: FencedPath, files: Files): Files => (fenced.root.beyond ? null : files);

/**
 * Where a room that asks nothing would open a folder now, the fence's refusal
 * or a missing folder thrown as a file call's: ask_for_folder says only what a call would find.
 * A Keynote deck's name is judged here by the file's bytes, as the Mac's box judges it on a read.
 */
export function openedWithoutAsking(policy: PersistentRoomCapabilityPolicy, rawPath: string, access: FenceAccess, answer?: AnswerFolders): FencedPath {
	const fenced = fencePath(roomFence(policy, undefined, answer, { free: true }), rawPath, access);
	if (!fenced.exists) throw new RoomFilesError("path_not_found", `Path not found: ${String(rawPath).trim()}`);
	return fenced;
}

/**
 * Runs a call in the room's box. A box that doesn't start leaves the server's
 * own reads behind the fence only while no boxed command has run since the
 * computer started: after one, a job it left could race them, so file tools stop.
 */
async function inTheBox<T>(box: RoomBox | undefined, run: (box: RoomBox | undefined) => Promise<T>): Promise<T> {
	if (!box) return run(undefined);
	try {
		return await run(box);
	} catch (error) {
		if (!(error instanceof BoxFault)) throw error;
		if (boxedCommandSinceStart()) throw new RoomFilesError("box_failed", FILES_STOPPED_LINE);
		return run(undefined);
	}
}

// A missing path and a file already there start with sentences the step cards know (web-ui step-lines.ts), so the card says it plainly.
function guard(fence: RoomFence, rawPath: string, purpose: GuardPurpose, files: Files = null, decksInBox = files !== null): PersistentRoomWorkspaceToolGuardResult {
	const fenced = fencePath(fence, rawPath, purpose === "write" ? "write" : "read", { decksInBox });
	try {
		return { ...fenced, stat: fs.statSync(fenced.real) };
	} catch {
		throw new RoomFilesError(purpose === "read" ? "file_not_found" : "path_not_found", `Path not found: ${String(rawPath).trim()}`);
	}
}

/** A path as a tool would take it, checked against the room's fence as it stands now. */
export function resolvePersistentRoomWorkspacePath(policy: PersistentRoomCapabilityPolicy, rawPath: string, purpose: GuardPurpose): PersistentRoomWorkspaceToolGuardResult {
	return guard(roomFence(policy), rawPath, purpose);
}

function newCall(fence: RoomFence): FenceCall {
	return { fence, leftOut: new Set() };
}

/**
 * A folder as the person's Files panel lists it (room-folder-files.ts): the
 * path checked as a tool's is, and the ls tool's own test for an entry it
 * leaves out, on the same fence, with how many it left out so far.
 */
export function persistentRoomFolderLevel(policy: PersistentRoomCapabilityPolicy, rawPath: string): { guarded: PersistentRoomWorkspaceToolGuardResult; closed: (real: string) => boolean; leftOut: () => number } {
	const call = newCall(roomFence(policy));
	const guarded = guard(call.fence, rawPath, "list");
	return { guarded, closed: (real) => entryClosed(call, guarded.root, real), leftOut: () => call.leftOut.size };
}

/** Whether a walk leaves this entry out, and notes it when it does. `deck` is what the box found at a deck's name. */
function entryClosed(call: FenceCall, root: FenceRoot, real: string, deck?: boolean): boolean {
	const closed = call.fence.refusal(real, root, "read", deck) !== null;
	if (closed) call.leftOut.add(real);
	return closed;
}

/** The folders a walk from here skips: none once it starts inside one of them. */
function walkSkips(guarded: FencedPath): ReadonlySet<string> {
	const below = path.relative(guarded.root.path, guarded.real).split(path.sep).map(foldPart);
	return new Set(WALK_SKIPPED_FOLDERS.filter((name) => !below.includes(name)));
}

const WALK_SKIPPED_LINE = `Folders named ${WALK_SKIPPED_FOLDERS.join(" and ")} were not searched; give one as the path to search inside it.`;

// Never "(empty directory)" or "No matches found" alone when something was
// left out: asked whether a file is there, the room would wrongly say no.
function withLeftOutLine(result: TextToolResult, count: number, why: string): TextToolResult {
	if (count === 0) return result;
	const line = `${count} ${count === 1 ? "entry" : "entries"} left out: ${why}.`;
	const text = result.content.find((part) => part.type === "text");
	if (text) text.text = `${text.text}\n\n${line}`;
	else result.content.push({ type: "text", text: line });
	return result;
}

const LEFT_OUT = "secret files or the app's own data";

async function executeWorkspaceLs(policy: PersistentRoomCapabilityPolicy, input: WorkspaceLsInput, box?: RoomBox, signal?: AbortSignal, answer?: AnswerFolders, reach: Reach = {}): Promise<TextToolResult> {
	return inTheBox(box, async (box) => {
		const { fence, files } = callFence(policy, box, answer, reach);
		const call = newCall(fence);
		return withLeftOutLine(await listWorkspace(call, input, files, signal), call.leftOut.size, LEFT_OUT);
	});
}

type Listed = { name: string; kind: "file" | "dir" | "link" | "other"; deck?: boolean };

function kindOf(entry: fs.Dirent): Listed["kind"] {
	if (entry.isSymbolicLink()) return "link";
	if (entry.isDirectory()) return "dir";
	return entry.isFile() ? "file" : "other";
}

async function listWorkspace(call: FenceCall, input: WorkspaceLsInput, files: Files, signal: AbortSignal | undefined): Promise<TextToolResult> {
	const raw = input.path ?? ".";
	const guarded = guard(call.fence, raw, "list", files);
	files = filesFor(guarded, files);
	if (!guarded.stat.isDirectory()) {
		throw new RoomFilesError("not_directory", `${guarded.shown} is not a folder.`);
	}
	const limit = normalizeLimit(input.limit, DEFAULT_LS_LIMIT, 2000);
	let entries: Listed[];
	if (files) {
		entries = await files.list(guarded, raw, signal);
	} else {
		try {
			entries = (await fs.promises.readdir(guarded.real, { withFileTypes: true })).map((entry) => ({ name: entry.name, kind: kindOf(entry) }));
		} catch {
			throw new RoomFilesError("not_readable", `${guarded.shown} can't be read.`);
		}
	}
	// A linked room's own files list the room's files it reads as one folder, Room files, which only a Room files path opens.
	if (call.fence.roomFiles !== undefined && guarded.root.room && guarded.shown === ".") entries = [...entries.filter((entry) => entry.name !== ROOM_FILES_FOLDER), { name: ROOM_FILES_FOLDER, kind: "dir" }];
	entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
	const output: string[] = [];
	let limitReached = false;
	for (const entry of entries) {
		if (output.length >= limit) {
			limitReached = true;
			break;
		}
		if (entryClosed(call, guarded.root, path.join(guarded.real, entry.name), entry.deck)) continue;
		if (entry.kind === "link") {
			output.push(`${entry.name}@`);
			continue;
		}
		if (entry.kind === "dir") output.push(`${entry.name}/`);
		else if (entry.kind === "file") output.push(entry.name);
	}
	if (output.length === 0) return toolResult("(empty directory)");
	let text = output.join("\n");
	const details: Record<string, unknown> = {};
	if (limitReached) {
		text += `\n\n[${limit} entries limit reached. Refine the path or increase limit.]`;
		details.entryLimitReached = limit;
	}
	return toolResult(text, details);
}

function findPatternMatcher(pattern: string): (relativeFilePath: string) => boolean {
	const normalizedPattern = normalizeSlashes(String(pattern ?? "").trim());
	if (!normalizedPattern) throw new RoomFilesError("missing_pattern", "Find pattern is required.");
	const hasPathSeparator = normalizedPattern.includes("/");
	const regex = globToRegExp(normalizedPattern);
	return (relativeFilePath: string) => {
		const normalizedPath = normalizeSlashes(relativeFilePath);
		const value = hasPathSeparator ? normalizedPath : path.posix.basename(normalizedPath);
		return regex.test(value);
	};
}

async function executeWorkspaceFind(policy: PersistentRoomCapabilityPolicy, input: WorkspaceFindInput, box?: RoomBox, signal?: AbortSignal, answer?: AnswerFolders, reach: Reach = {}): Promise<TextToolResult> {
	return inTheBox(box, async (box) => {
		const { fence, files } = callFence(policy, box, answer, reach);
		const call = newCall(fence);
		const found = fence.kind === "files" ? await findInFiles(call, input, policy.agentId, signal) : await findWorkspace(call, input, files, signal);
		return withLeftOutLine(found, call.leftOut.size, LEFT_OUT);
	});
}

/** The path a find pattern is matched against: relative to the place that opened it, or beyond the room's folders to the folder searched. */
function matchedPath(real: string, guarded: PersistentRoomWorkspaceToolGuardResult): string {
	return normalizeSlashes(path.relative(guarded.root.beyond ? guarded.real : guarded.root.path, real));
}

interface Found {
	results: string[];
	resultLimitReached: boolean;
	traversalLimitReached: boolean;
	skippedFolders: boolean;
}

/** The same walk in the box: the program lists, the fence leaves out what it closes, and what a closed folder holds goes with it. */
async function findInBox(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult, raw: string, files: BoxFiles, matches: (relative: string) => boolean, limit: number, signal: AbortSignal | undefined): Promise<Found> {
	const walked = await files.walk(guarded, raw, { skips: [...walkSkips(guarded)], maxFolders: MAX_FIND_VISITED }, signal);
	const found: Found = { results: [], resultLimitReached: false, traversalLimitReached: walked.folderLimit || walked.entryLimit, skippedFolders: walked.skipped };
	const closedFolders: string[] = [];
	for (const entry of walked.entries) {
		if (found.results.length >= limit) {
			found.resultLimitReached = true;
			break;
		}
		if (closedFolders.some((folder) => entry.rel.startsWith(`${folder}/`))) continue;
		const entryPath = path.join(guarded.real, ...entry.rel.split("/"));
		if (entryClosed(call, guarded.root, entryPath, entry.deck)) {
			if (entry.kind === "dir") closedFolders.push(entry.rel);
			continue;
		}
		if (matches(matchedPath(entryPath, guarded))) found.results.push(entry.kind === "dir" ? `${showPath(entryPath, guarded.root)}/` : showPath(entryPath, guarded.root));
	}
	return found;
}

async function findWorkspace(call: FenceCall, input: WorkspaceFindInput, files: Files, signal: AbortSignal | undefined): Promise<TextToolResult> {
	const raw = input.path ?? ".";
	const guarded = guard(call.fence, raw, "find", files);
	files = filesFor(guarded, files);
	if (!guarded.stat.isDirectory()) {
		throw new RoomFilesError("not_directory", `${guarded.shown} is not a folder.`);
	}
	const matches = findPatternMatcher(input.pattern);
	const limit = normalizeLimit(input.limit, DEFAULT_FIND_LIMIT, MAX_FIND_LIMIT);
	const { results, resultLimitReached, traversalLimitReached, skippedFolders } = files ? await findInBox(call, guarded, raw, files, matches, limit, signal) : await findHere(call, guarded, matches, limit);
	const details: Record<string, unknown> = {};
	const notices: string[] = [];
	if (resultLimitReached) {
		details.resultLimitReached = limit;
		notices.push(`${limit} results limit reached. Refine pattern or path for more.`);
	}
	if (traversalLimitReached) {
		details.traversalLimitReached = MAX_FIND_VISITED;
		notices.push("Folder walk limit reached. Refine pattern or path for more.");
	}
	if (skippedFolders) notices.push(WALK_SKIPPED_LINE);
	const text = results.length === 0 ? "No files found matching pattern" : results.join("\n");
	return toolResult(notices.length > 0 ? `${text}\n\n[${notices.join(" ")}]` : text, details);
}

async function findHere(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult, matches: (relative: string) => boolean, limit: number): Promise<Found> {
	const skips = walkSkips(guarded);
	const results: string[] = [];
	let visited = 0;
	let resultLimitReached = false;
	let traversalLimitReached = false;
	let skippedFolders = false;

	const walk = async (directory: string): Promise<void> => {
		if (resultLimitReached || traversalLimitReached) return;
		visited += 1;
		if (visited > MAX_FIND_VISITED) {
			traversalLimitReached = true;
			return;
		}
		let entries: fs.Dirent[];
		try {
			entries = await fs.promises.readdir(directory, { withFileTypes: true });
		} catch {
			return;
		}
		entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
		for (const entry of entries) {
			if (results.length >= limit) {
				resultLimitReached = true;
				return;
			}
			const entryPath = path.join(directory, entry.name);
			if (entryClosed(call, guarded.root, entryPath)) continue;
			let lstat: fs.Stats;
			try {
				lstat = await fs.promises.lstat(entryPath);
			} catch {
				continue;
			}
			if (lstat.isSymbolicLink()) continue;
			if (lstat.isDirectory()) {
				// A folder that matches is a result too, as a Keynote deck saved as a folder is one file to the person.
				if (matches(matchedPath(entryPath, guarded))) results.push(`${showPath(entryPath, guarded.root)}/`);
				if (skips.has(foldPart(entry.name))) skippedFolders = true;
				else await walk(entryPath);
			} else if (lstat.isFile()) {
				if (matches(matchedPath(entryPath, guarded))) results.push(showPath(entryPath, guarded.root));
			}
		}
	};

	await walk(guarded.real);
	return { results, resultLimitReached, traversalLimitReached, skippedFolders };
}

interface BoundedGrepRequest {
	patternSource: string;
	ignoreCase: boolean;
	literal: boolean;
	/** Files to search, matched against the path below the folder searched. */
	glob: ((below: string) => boolean) | null;
	globText: string | null;
	context: number;
	limit: number;
	deadline: number;
	signal: AbortSignal | undefined;
}

interface GrepMatch {
	real: string;
	shown: string;
	line: number;
	text: string;
	/** The lines around it, as the box's program read them. */
	around?: SearchMatch["around"];
}

interface BoundedGrepCollected {
	matches: GrepMatch[];
	details: Record<string, unknown>;
	notices: string[];
}

let ripgrepEnsurePromise: Promise<string | undefined> | null = null;

function ripgrepDisabledByEnv(): boolean {
	const value = process.env[DISABLE_RIPGREP_ENV];
	if (!value) return false;
	return value === "1" || value.toLowerCase() === "true";
}

async function resolveRipgrepBinary(deadline: number): Promise<string | null> {
	if (ripgrepDisabledByEnv()) return null;
	try {
		const existing = getToolPath("rg");
		if (existing) return existing;
	} catch {
		return null;
	}
	if (!ripgrepEnsurePromise) ripgrepEnsurePromise = ensureTool("rg", true).catch(() => undefined);
	// Leave the walk engine a slice of the call budget even when the capped
	// download wait is exhausted.
	const waitMs = Math.min(RIPGREP_ENSURE_WAIT_MS, deadline - Date.now() - 2_000);
	if (waitMs <= 0) return null;
	const ensured = await Promise.race([
		ripgrepEnsurePromise,
		new Promise<undefined>((resolve) => {
			const timer = setTimeout(() => resolve(undefined), waitMs);
			timer.unref();
		}),
	]);
	return ensured ?? null;
}

function escapeRipgrepGlobLiteral(value: string): string {
	return value.replace(/[\\*?[\]{}!]/g, "\\$&");
}

function ripgrepDenyGlobArgs(skips: ReadonlySet<string>, keys: ClosedKeys): string[] {
	// These globs keep ripgrep from reading most closed content; the fence's
	// check on every result stays the guarantee.
	const args: string[] = [];
	for (const segment of [...PERSISTENT_ROOM_APP_STATE_SEGMENTS, ...skips]) {
		const literal = escapeRipgrepGlobLiteral(segment);
		for (const glob of [`!**/${literal}/**`, `!${literal}/**`, `!**/${literal}`]) args.push("--glob", glob);
	}
	for (const filenameGlob of keys.filenames) {
		// ripgrep cannot re-open a template its skip covers: a later positive glob
		// would turn into an include list. A Keynote deck shares its name with a
		// key and opens, so the fence alone tells them apart.
		if (PERSISTENT_ROOM_SECRET_FILENAME_TEMPLATES.some((template) => matchesGlob(template, filenameGlob))) continue;
		if ((PERSISTENT_ROOM_ZIP_OPENS_FILENAME_GLOBS as readonly string[]).includes(filenameGlob)) continue;
		for (const glob of [`!**/${filenameGlob}`, `!${filenameGlob}`]) args.push("--glob", glob);
	}
	for (const credentialPath of keys.credentials) {
		const literal = credentialPath.split("/").map((part) => (part === "**" ? part : escapeRipgrepGlobLiteral(part))).join("/");
		for (const glob of [`!**/${literal}/**`, `!**/${literal}`, `!${literal}`]) args.push("--glob", glob);
	}
	for (const siblingGlob of PERSISTENT_ROOM_APP_SIBLING_GLOBS) {
		for (const glob of [`!**/${siblingGlob}/**`, `!${siblingGlob}/**`, `!**/${siblingGlob}`]) args.push("--glob", glob);
	}
	return args;
}

function clippedLine(line: string): { text: string; clipped: boolean } {
	const text = line.replace(/\r$/, "");
	return text.length > MAX_GREP_LINE_CHARS ? { text: text.slice(0, MAX_GREP_LINE_CHARS), clipped: true } : { text, clipped: false };
}

/** The matches as lines, each with the lines around it when context was asked for. */
async function grepOutputLines(matches: readonly GrepMatch[], context: number): Promise<{ lines: string[]; clipped: boolean }> {
	if (context === 0) return { lines: matches.map((match) => `${match.shown}:${match.line}: ${match.text}`), clipped: false };
	const files = new Map<string, string[]>();
	const lines: string[] = [];
	let clipped = false;
	for (const match of matches) {
		let fileLines = files.get(match.real);
		if (match.around) {
			for (const [index, text] of match.around.lines.entries()) {
				const line = match.around.start + index;
				const shown = clippedLine(text);
				clipped ||= shown.clipped;
				lines.push(line === match.line ? `${match.shown}:${line}: ${shown.text}` : `${match.shown}-${line}- ${shown.text}`);
			}
			continue;
		}
		if (!fileLines) {
			try {
				fileLines = (await fs.promises.readFile(match.real, "utf-8")).split("\n");
			} catch {
				fileLines = [];
			}
			files.set(match.real, fileLines);
		}
		if (fileLines.length === 0) {
			lines.push(`${match.shown}:${match.line}: ${match.text}`);
			continue;
		}
		for (let line = Math.max(1, match.line - context); line <= Math.min(fileLines.length, match.line + context); line += 1) {
			const shown = clippedLine(fileLines[line - 1] ?? "");
			clipped ||= shown.clipped;
			lines.push(line === match.line ? `${match.shown}:${line}: ${shown.text}` : `${match.shown}-${line}- ${shown.text}`);
		}
	}
	return { lines, clipped };
}

async function buildGrepResult(engine: "ripgrep" | "walk" | "box", collected: BoundedGrepCollected, context: number): Promise<TextToolResult> {
	const { matches, details, notices } = collected;
	details.engine = engine;
	if (matches.length === 0) {
		const emptyText = notices.length > 0 ? `No matches found\n\n[${notices.join(" ")}]` : "No matches found";
		return toolResult(emptyText, details);
	}
	const output = await grepOutputLines(matches, context);
	if (output.clipped && !details.linesTruncated) {
		details.linesTruncated = true;
		notices.push(`Some lines truncated to ${MAX_GREP_LINE_CHARS} chars. Use read to see full lines.`);
	}
	let text = output.lines.join("\n");
	if (text.length > MAX_GREP_OUTPUT_CHARS) {
		details.outputTruncated = true;
		text = text.slice(0, MAX_GREP_OUTPUT_CHARS);
		notices.push(`Output truncated at ${MAX_GREP_OUTPUT_CHARS / 1024}KB. Refine pattern or path for more.`);
	}
	if (notices.length > 0) text += `\n\n[${notices.join(" ")}]`;
	return toolResult(text, details);
}

/** Whether a file found under the path searched is one to search: open, and matching the call's glob. One file is matched by its name. */
function grepWants(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult, request: BoundedGrepRequest, real: string): boolean {
	if (entryClosed(call, guarded.root, real)) return false;
	const below = guarded.stat.isFile() ? path.basename(real) : normalizeSlashes(path.relative(guarded.real, real));
	return !request.glob || request.glob(below);
}

function grepWithRipgrep(
	rgPath: string,
	call: FenceCall,
	guarded: PersistentRoomWorkspaceToolGuardResult,
	request: BoundedGrepRequest,
): Promise<TextToolResult | null> {
	// A null result means "run the walk engine instead": spawn failure, a
	// pattern the rust regex dialect rejects, or any other ripgrep error.
	return new Promise((resolve) => {
		const remainingMs = request.deadline - Date.now();
		if (remainingMs <= 0 || !programStartsIn(guarded.root.path)) {
			resolve(null);
			return;
		}
		const args = [
			"--json",
			"--no-config",
			"--no-ignore",
			"--hidden",
			"--sort",
			"path",
			"--max-filesize",
			String(MAX_GREP_FILE_BYTES),
		];
		if (request.ignoreCase) args.push("--ignore-case");
		if (request.literal) args.push("--fixed-strings");
		// A glob with no slash means a file's name for both engines; one with a slash is held by the check on each result alone.
		if (request.globText && !request.globText.includes("/")) args.push("--glob", request.globText);
		const skips = walkSkips(guarded);
		args.push(...ripgrepDenyGlobArgs(skips, call.fence.keys));
		const searched = path.relative(guarded.root.path, guarded.real) || ".";
		args.push("-e", request.patternSource, "--", searched);
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn(rgPath, args, { cwd: guarded.root.path, stdio: ["ignore", "pipe", "pipe"] });
		} catch {
			resolve(null);
			return;
		}
		const matches: GrepMatch[] = [];
		// Each file is judged once, however many of its lines match.
		const wanted = new Map<string, boolean>();
		let matchLimitReached = false;
		let linesTruncated = false;
		let timeBudgetReached = false;
		let settled = false;
		const timer = setTimeout(() => {
			timeBudgetReached = true;
			child.kill();
		}, remainingMs);
		timer.unref();
		// Stop ends the search; the caller then says it stopped.
		const stop = () => child.kill();
		request.signal?.addEventListener("abort", stop, { once: true });
		const settle = (result: TextToolResult | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			request.signal?.removeEventListener("abort", stop);
			resolve(result);
		};
		for (const pipe of [child.stdout, child.stderr]) pipe?.on("error", () => {});
		const rl = createInterface({ input: child.stdout! });
		rl.on("line", (line) => {
			if (matchLimitReached || timeBudgetReached || !line.trim()) return;
			let event: any;
			try {
				event = JSON.parse(line);
			} catch {
				return;
			}
			if (event?.type !== "match") return;
			const rawPath = event.data?.path?.text;
			const lineNumber = event.data?.line_number;
			const rawText = event.data?.lines?.text;
			if (typeof rawPath !== "string" || typeof lineNumber !== "number" || typeof rawText !== "string") return;
			const real = path.join(guarded.root.path, rawPath);
			let open = wanted.get(real);
			if (open === undefined) wanted.set(real, (open = grepWants(call, guarded, request, real)));
			if (!open) return;
			const shown = clippedLine(rawText.replace(/\r?\n$/, ""));
			linesTruncated ||= shown.clipped;
			matches.push({ real, shown: showPath(real, guarded.root), line: lineNumber, text: shown.text });
			if (matches.length >= request.limit) {
				matchLimitReached = true;
				child.kill();
			}
		});
		child.on("error", () => {
			rl.close();
			settle(null);
		});
		child.on("close", (code) => {
			rl.close();
			// Exit 0/1 is matches/no matches; a child stopped at the match limit
			// or the time budget still carries its collected results.
			if (request.signal?.aborted || (!timeBudgetReached && !matchLimitReached && code !== 0 && code !== 1)) {
				settle(null);
				return;
			}
			const details: Record<string, unknown> = {};
			const notices: string[] = [];
			if (matchLimitReached) {
				details.matchLimitReached = request.limit;
				notices.push(`${request.limit} matches limit reached. Use limit=${Math.min(request.limit * 2, MAX_GREP_LIMIT)} for more, or refine pattern.`);
			}
			if (linesTruncated) {
				details.linesTruncated = true;
				notices.push(`Some lines truncated to ${MAX_GREP_LINE_CHARS} chars. Use read to see full lines.`);
			}
			if (timeBudgetReached) {
				details.timeBudgetReached = GREP_TIME_BUDGET_MS;
				notices.push(`Search stopped after ${GREP_TIME_BUDGET_MS / 1000}s. Refine pattern or path and try again.`);
			}
			if (skips.size > 0) notices.push(WALK_SKIPPED_LINE);
			buildGrepResult("ripgrep", { matches, details, notices }, request.context).then(settle, () => settle(null));
		});
	});
}

async function grepWithWalk(
	call: FenceCall,
	guarded: PersistentRoomWorkspaceToolGuardResult,
	request: BoundedGrepRequest,
): Promise<TextToolResult> {
	let regex: RegExp;
	try {
		regex = new RegExp(request.literal ? request.patternSource.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : request.patternSource, request.ignoreCase ? "i" : "");
	} catch {
		throw new RoomFilesError("invalid_pattern", "Grep pattern is not a valid JavaScript regular expression.");
	}
	const limit = request.limit;
	const deadline = request.deadline;
	const skips = walkSkips(guarded);
	const matches: GrepMatch[] = [];
	let visited = 0;
	let matchLimitReached = false;
	let traversalLimitReached = false;
	let linesTruncated = false;
	let skippedLargeFiles = 0;
	let longLinesClipped = false;
	let timeBudgetReached = false;
	let skippedFolders = false;

	const scanFile = async (real: string, size: number): Promise<void> => {
		if (size > MAX_GREP_FILE_BYTES) {
			skippedLargeFiles += 1;
			return;
		}
		let content: string;
		try {
			// Beyond the room's folders the file is judged on what was opened, and its context comes from these same bytes.
			content = guarded.root.beyond ? (await readOpened({ real, shown: real })).toString("utf-8") : await fs.promises.readFile(real, "utf-8");
		} catch (error) {
			if (error instanceof RoomFilesError && error.code === "blocked_by_policy") call.leftOut.add(real);
			return;
		}
		const lines = content.split("\n");
		for (let index = 0; index < lines.length; index += 1) {
			if ((index & 255) === 0 && (Date.now() > deadline || request.signal?.aborted)) {
				timeBudgetReached = true;
				return;
			}
			const line = lines[index]!.replace(/\r$/, "");
			let probe = line;
			if (probe.length > MAX_GREP_SCAN_LINE_CHARS) {
				probe = probe.slice(0, MAX_GREP_SCAN_LINE_CHARS);
				longLinesClipped = true;
			}
			if (!regex.test(probe)) continue;
			const shown = clippedLine(line);
			linesTruncated ||= shown.clipped;
			const start = Math.max(0, index - request.context);
			matches.push({ real, shown: showPath(real, guarded.root), line: index + 1, text: shown.text, ...(guarded.root.beyond && request.context > 0 ? { around: { start: start + 1, lines: lines.slice(start, index + request.context + 1) } } : {}) });
			if (matches.length >= limit) {
				matchLimitReached = true;
				return;
			}
		}
	};

	const walk = async (directory: string): Promise<void> => {
		if (matchLimitReached || traversalLimitReached || timeBudgetReached || request.signal?.aborted) return;
		visited += 1;
		if (visited > MAX_FIND_VISITED) {
			traversalLimitReached = true;
			return;
		}
		if (Date.now() > deadline) {
			timeBudgetReached = true;
			return;
		}
		let entries: fs.Dirent[];
		try {
			entries = await fs.promises.readdir(directory, { withFileTypes: true });
		} catch {
			return;
		}
		entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
		for (const entry of entries) {
			if (matchLimitReached || traversalLimitReached || timeBudgetReached) return;
			const entryPath = path.join(directory, entry.name);
			if (entryClosed(call, guarded.root, entryPath)) continue;
			let lstat: fs.Stats;
			try {
				lstat = await fs.promises.lstat(entryPath);
			} catch {
				continue;
			}
			if (lstat.isSymbolicLink()) continue;
			if (lstat.isDirectory()) {
				if (skips.has(foldPart(entry.name))) skippedFolders = true;
				else await walk(entryPath);
			} else if (lstat.isFile() && grepWants(call, guarded, request, entryPath)) {
				await scanFile(entryPath, lstat.size);
			}
		}
	};

	if (!guarded.stat.isFile()) await walk(guarded.real);
	else if (grepWants(call, guarded, request, guarded.real)) await scanFile(guarded.real, guarded.stat.size);
	stopSearchIfAborted(request.signal);
	const details: Record<string, unknown> = {};
	const notices: string[] = [];
	if (matchLimitReached) {
		details.matchLimitReached = limit;
		notices.push(`${limit} matches limit reached. Use limit=${Math.min(limit * 2, MAX_GREP_LIMIT)} for more, or refine pattern.`);
	}
	if (traversalLimitReached) {
		details.traversalLimitReached = MAX_FIND_VISITED;
		notices.push("Folder walk limit reached. Refine pattern or path for more.");
	}
	if (skippedLargeFiles > 0) {
		details.skippedLargeFiles = skippedLargeFiles;
		notices.push(`${skippedLargeFiles} file(s) larger than ${MAX_GREP_FILE_BYTES / (1024 * 1024)} MiB were skipped.`);
	}
	if (linesTruncated) {
		details.linesTruncated = true;
		notices.push(`Some lines truncated to ${MAX_GREP_LINE_CHARS} chars. Use read to see full lines.`);
	}
	if (longLinesClipped) {
		details.longLinesClipped = true;
		notices.push(`Lines longer than ${MAX_GREP_SCAN_LINE_CHARS} chars were matched on their first ${MAX_GREP_SCAN_LINE_CHARS} chars only.`);
	}
	if (timeBudgetReached) {
		details.timeBudgetReached = GREP_TIME_BUDGET_MS;
		notices.push(`Search stopped after ${GREP_TIME_BUDGET_MS / 1000}s. Refine pattern or path and try again.`);
	}
	if (skippedFolders) notices.push(WALK_SKIPPED_LINE);
	return buildGrepResult("walk", { matches, details, notices }, request.context);
}

const SEARCH_STOPPED = "Stopped before the search finished.";

function stopSearchIfAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) throw new RoomFilesError("aborted", SEARCH_STOPPED);
}

async function executeWorkspaceGrep(policy: PersistentRoomCapabilityPolicy, input: WorkspaceGrepInput, box?: RoomBox, signal?: AbortSignal, answer?: AnswerFolders, reach: Reach = {}): Promise<TextToolResult> {
	stopSearchIfAborted(signal);
	return inTheBox(box, async (box) => {
		const { fence, files } = callFence(policy, box, answer, reach);
		const call = newCall(fence);
		const guarded = guard(call.fence, input.path ?? ".", "find", files);
		const inBox = filesFor(guarded, files);
		if (String(input.words ?? "").trim() && fence.kind === "folder") return withLeftOutLine(await grepWords(call, guarded, input, inBox, signal, policy.agentId), call.leftOut.size, LEFT_OUT);
		if (inBox) return withLeftOutLine(await grepInBox(call, guarded, input, inBox, signal), call.leftOut.size, LEFT_OUT);
		return grepHere(call, guarded, input, signal, policy.agentId);
	});
}

/** The files a search in words may look at, from the folder searched on, and what the walk didn't reach. */
interface WordFiles {
	files: FolderFile[];
	/** Every file the walk saw, those the glob leaves out too. */
	seen: Set<string>;
	skippedFolders: boolean;
	limited: boolean;
}

/** The walk of a search in words, by the server or in the box: what the fence closes is left out before anything is opened. */
async function wordFiles(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult, raw: string, files: Files, glob: ((below: string) => boolean) | null, over: () => boolean, signal: AbortSignal | undefined): Promise<WordFiles> {
	const found: WordFiles = { files: [], seen: new Set(), skippedFolders: false, limited: false };
	const take = (real: string, below: string, stat: { size: number; mtimeMs: number; ctimeMs: number }) => {
		found.seen.add(real);
		if (!glob || glob(below)) found.files.push({ real, shown: showPath(real, guarded.root), size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs });
	};
	if (guarded.stat.isFile()) {
		take(guarded.real, path.basename(guarded.real), guarded.stat);
		return found;
	}
	const skips = walkSkips(guarded);
	if (files) {
		const walked = await files.walk(guarded, raw, { skips: [...skips], maxFolders: MAX_FIND_VISITED, times: true }, signal);
		found.skippedFolders = walked.skipped;
		found.limited = walked.folderLimit || walked.entryLimit;
		const closedFolders: string[] = [];
		for (const entry of walked.entries) {
			if (closedFolders.some((folder) => entry.rel.startsWith(`${folder}/`))) continue;
			const real = path.join(guarded.real, ...entry.rel.split("/"));
			if (entryClosed(call, guarded.root, real, entry.deck)) {
				if (entry.kind === "dir") closedFolders.push(entry.rel);
			} else if (entry.kind === "file" && entry.size !== undefined) take(real, entry.rel, { size: entry.size, mtimeMs: entry.mtimeMs ?? 0, ctimeMs: entry.ctimeMs ?? 0 });
		}
		return found;
	}
	let visited = 0;
	const walk = async (directory: string, below: string): Promise<void> => {
		if (found.limited) return;
		if ((visited += 1) > MAX_FIND_VISITED || over()) {
			found.limited = true;
			return;
		}
		const entries = await fs.promises.readdir(directory, { withFileTypes: true }).catch(() => []);
		for (const entry of entries) {
			const real = path.join(directory, entry.name);
			const rel = below ? `${below}/${entry.name}` : entry.name;
			if (entryClosed(call, guarded.root, real)) continue;
			const stat = await fs.promises.lstat(real).catch(() => null);
			if (!stat || stat.isSymbolicLink()) continue;
			if (stat.isFile()) take(real, rel, stat);
			else if (!stat.isDirectory()) continue;
			else if (skips.has(foldPart(entry.name))) found.skippedFolders = true;
			else await walk(real, rel);
		}
	};
	await walk(guarded.real, "");
	return found;
}

/** grep's `words`: the places in the folder's text files and documents that say something, best first (folder-words.ts). */
async function grepWords(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult, input: WorkspaceGrepInput, files: Files, signal: AbortSignal | undefined, roomId: string): Promise<TextToolResult> {
	const words = String(input.words).trim().slice(0, MAX_WORDS_CHARS);
	const limit = normalizeLimit(input.limit, DEFAULT_WORD_PLACES, MAX_WORD_PLACES);
	const raw = input.path ?? ".";
	if (!guarded.stat.isDirectory() && !guarded.stat.isFile()) throw new RoomFilesError("not_file", `${guarded.shown} is not a file or a folder.`);
	const deadline = Date.now() + WORDS_TIME_BUDGET_MS;
	const globText = typeof input.glob === "string" && input.glob.trim() ? input.glob : null;
	const walked = await wordFiles(call, guarded, raw, files, globText ? findPatternMatcher(globText) : null, () => signal?.aborted === true || Date.now() > deadline, signal);
	stopSearchIfAborted(signal);
	const open = [...call.fence.roots(), guarded.root];
	const found = await searchFolderWords({
		words,
		files: walked.files,
		read: (part) => (files
			? files.readSeveral(guarded, raw, part.map((file) => file.real), signal)
			: Promise.all(part.map((file) => readOpened(file).catch(() => null)))),
		limit,
		deadline,
		signal,
		keptIn: keptDocumentsDir(persistentRoomReadingCacheDirPath(roomId)),
		gone: (real) => (under(real, guarded.real) ? !walked.limited && !walked.seen.has(real) : coveringRoot(real, "read", open) === undefined),
	});
	stopSearchIfAborted(signal);
	const notices: string[] = [];
	if (found.later > 0) notices.push(`${found.later} document${found.later === 1 ? " was" : "s were"} not read yet when the time was over: the same search again goes on with ${found.later === 1 ? "it" : "them"}.`);
	if (found.namedOnly.length > 0) notices.push(`These names hold the words, but the files have no text to search (pictures, scans, films, old formats): ${found.namedOnly.slice(0, WORDS_NAMED_SHOWN).join("; ")}${found.namedOnly.length > WORDS_NAMED_SHOWN ? ` and ${found.namedOnly.length - WORDS_NAMED_SHOWN} more` : ""}.`);
	if (found.tooLarge > 0) notices.push(`${found.tooLarge} file(s) are too large to search and were left out.`);
	if (found.cut) notices.push("There was more text than one search looks through: search a folder further down, or with glob, for the rest.");
	if (walked.limited) notices.push("Folder walk limit reached. Refine path for more.");
	if (walked.skippedFolders) notices.push(WALK_SKIPPED_LINE);
	const searched = `${found.searched} file${found.searched === 1 ? "" : "s"} searched`;
	const details = { engine: "words", places: found.places.length, filesSearched: found.searched, ...(found.later > 0 ? { later: found.later } : {}) };
	if (found.places.length === 0) return toolResult([`No matches found (${searched}).`, `[${[searchOnceMore(found.languages), ...notices].join(" ")}]`].join("\n\n"), details);
	const versions = new Map(walked.files.map((file) => [file.shown, { bytes: file.size, mtimeMs: file.mtimeMs }] as const));
	const result = toolResult(`${placesText(found.places)}\n\n[${[...placesNotices(found.places.length, found.holding, `limit up to ${MAX_WORD_PLACES}`, "read", found.languages), ...notices].join(" ")}]`, details);
	return withFileVersions(result, [...new Set(found.places.map((place) => place.file))].map((file) => [file, versions.get(file) ?? null]));
}

/**
 * The walk's search, run by the box's program: a pattern that takes too long
 * holds only the program, which is killed at the deadline. The fence leaves out
 * what it closes, and counts what the program couldn't open.
 */
async function grepInBox(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult, input: WorkspaceGrepInput, files: BoxFiles, signal: AbortSignal | undefined): Promise<TextToolResult> {
	const request = grepRequest(guarded, input, signal);
	const isFile = guarded.stat.isFile();
	const real = (rel: string) => (isFile ? guarded.real : path.join(guarded.real, ...rel.split("/")));
	let answer;
	try {
		answer = await files.search({ ...guarded, isFile }, input.path ?? ".", {
			pattern: request.patternSource,
			ignoreCase: request.ignoreCase,
			literal: request.literal,
			glob: request.globText ? { source: globToRegExp(request.globText).source, slash: request.globText.includes("/") } : null,
			context: request.context,
			limit: request.limit,
			deadline: request.deadline,
			skips: [...walkSkips(guarded)],
			maxFolders: MAX_FIND_VISITED,
			maxFileBytes: MAX_GREP_FILE_BYTES,
			maxScanLineChars: MAX_GREP_SCAN_LINE_CHARS,
			maxLineChars: MAX_GREP_LINE_CHARS,
		}, signal);
	} catch (error) {
		if (error instanceof RoomFilesError && error.code === "timeout") {
			return buildGrepResult("box", { matches: [], details: { timeBudgetReached: GREP_TIME_BUDGET_MS }, notices: [`Search stopped after ${GREP_TIME_BUDGET_MS / 1000}s. Refine pattern or path and try again.`] }, 0);
		}
		throw error;
	}
	const matches: GrepMatch[] = [];
	const open = new Map<string, boolean>();
	let linesTruncated = false;
	for (const match of answer.matches) {
		const place = real(match.rel);
		// The program searched a deck's name only where it found a deck.
		if (!open.has(place)) open.set(place, !entryClosed(call, guarded.root, place, true));
		if (!open.get(place)) continue;
		const shown = clippedLine(match.text);
		linesTruncated ||= shown.clipped;
		matches.push({ real: place, shown: showPath(place, guarded.root), line: match.line, text: shown.text, around: match.around });
	}
	// The box read none of these; a deck's name on one it couldn't open as a deck is a key's.
	for (const rel of answer.unreadable) entryClosed(call, guarded.root, real(rel), false);
	for (const entry of answer.top) entryClosed(call, guarded.root, path.join(guarded.real, entry.name), entry.deck);
	const details: Record<string, unknown> = {};
	const notices: string[] = [];
	if (answer.matchLimit) {
		details.matchLimitReached = request.limit;
		notices.push(`${request.limit} matches limit reached. Use limit=${Math.min(request.limit * 2, MAX_GREP_LIMIT)} for more, or refine pattern.`);
	}
	if (answer.folderLimit) {
		details.traversalLimitReached = MAX_FIND_VISITED;
		notices.push("Folder walk limit reached. Refine pattern or path for more.");
	}
	if (answer.largeFiles > 0) {
		details.skippedLargeFiles = answer.largeFiles;
		notices.push(`${answer.largeFiles} file(s) larger than ${MAX_GREP_FILE_BYTES / (1024 * 1024)} MiB were skipped.`);
	}
	if (linesTruncated) {
		details.linesTruncated = true;
		notices.push(`Some lines truncated to ${MAX_GREP_LINE_CHARS} chars. Use read to see full lines.`);
	}
	if (answer.longLines) {
		details.longLinesClipped = true;
		notices.push(`Lines longer than ${MAX_GREP_SCAN_LINE_CHARS} chars were matched on their first ${MAX_GREP_SCAN_LINE_CHARS} chars only.`);
	}
	if (answer.timeLimit) {
		details.timeBudgetReached = GREP_TIME_BUDGET_MS;
		notices.push(`Search stopped after ${GREP_TIME_BUDGET_MS / 1000}s. Refine pattern or path and try again.`);
	}
	if (answer.skipped) notices.push(WALK_SKIPPED_LINE);
	return buildGrepResult("box", { matches, details, notices }, request.context);
}

async function grepHere(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult, input: WorkspaceGrepInput, signal: AbortSignal | undefined, roomId: string): Promise<TextToolResult> {
	const result = call.fence.kind === "files" ? await grepInFiles(call, guarded, input, signal, roomId) : await grepWorkspace(call, guarded, input, signal);
	// ripgrep never walks into what its deny globs name, so the closed entries
	// right under the search folder are counted here.
	try {
		for (const entry of fs.readdirSync(guarded.real)) entryClosed(call, guarded.root, path.join(guarded.real, entry));
	} catch {}
	return withLeftOutLine(result, call.leftOut.size, LEFT_OUT);
}

async function grepWorkspace(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult, input: WorkspaceGrepInput, signal: AbortSignal | undefined): Promise<TextToolResult> {
	const request = grepRequest(guarded, input, signal);
	// Beyond the room's folders the walk reads each file itself, so it leaves out one that is a closed file under another name.
	const rgPath = guarded.root.beyond ? null : await resolveRipgrepBinary(request.deadline);
	if (rgPath) {
		try {
			const ripgrepResult = await grepWithRipgrep(rgPath, call, guarded, request);
			if (ripgrepResult) return ripgrepResult;
			stopSearchIfAborted(signal);
		} catch {
			// The fence must not depend on ripgrep working; the walk engine
			// answers whenever the ripgrep path fails for any reason.
		}
	}
	return grepWithWalk(call, guarded, request);
}

/** A search's inputs, checked once for both engines and the box. */
function grepRequest(guarded: PersistentRoomWorkspaceToolGuardResult, input: WorkspaceGrepInput, signal: AbortSignal | undefined): BoundedGrepRequest {
	if (!guarded.stat.isDirectory() && !guarded.stat.isFile()) {
		throw new RoomFilesError("not_file", `${guarded.shown} is not a file or a folder.`);
	}
	const patternSource = String(input.pattern ?? "");
	if (!patternSource) throw new RoomFilesError("missing_pattern", "Grep pattern is required.");
	if (patternSource.length > MAX_GREP_PATTERN_CHARS) {
		throw new RoomFilesError("invalid_pattern", `Grep pattern is too long (${MAX_GREP_PATTERN_CHARS} character limit).`);
	}
	const globText = typeof input.glob === "string" && input.glob.trim() ? normalizeSlashes(input.glob.trim()) : null;
	return {
		patternSource,
		ignoreCase: input.ignoreCase === true,
		literal: input.literal === true,
		glob: globText ? findPatternMatcher(globText) : null,
		globText,
		context: input.context === undefined ? 0 : normalizeLimit(input.context, 0, MAX_GREP_CONTEXT),
		limit: normalizeLimit(input.limit, DEFAULT_GREP_LIMIT, MAX_GREP_LIMIT),
		deadline: Date.now() + GREP_TIME_BUDGET_MS,
		signal,
	};
}

/** The lines a read gives (readWindow), an offset past the file refused. */
function linesRead(text: string, offset: number | undefined, limit: number | undefined, maxBytes?: number): { text: string; notices: string[] } {
	const window = readWindow(text, offset, limit, maxBytes);
	if (!window) throw new RoomFilesError("invalid_offset", "Offset is outside the selected file.");
	return window;
}

async function detectImageMimeTypeSafe(realpath: string): Promise<string | null> {
	try {
		return await detectSupportedImageMimeTypeFromFile(realpath);
	} catch {
		return null;
	}
}

/** What a read works on: a file, or in the box the private copy of its bytes, and how the tools show it. */
interface ReadTarget {
	real: string;
	shown: string;
	size: number;
}

async function executeWorkspaceReadXlsx(guarded: ReadTarget, input: WorkspaceReadInput, signal: AbortSignal | undefined): Promise<TextToolResult> {
	if (guarded.size > MAX_SPREADSHEET_BYTES) {
		throw new RoomFilesError("file_too_large", "Workbook is too large for this tool.");
	}
	let buffer: Buffer;
	try {
		buffer = await fs.promises.readFile(guarded.real);
	} catch {
		throw new RoomFilesError("not_readable", "Workbook cannot be read.");
	}
	let preview: WorkbookPreview;
	try {
		preview = await previewWorkbook(buffer, path.posix.basename(normalizeSlashes(guarded.shown)), {
			sheet: input.sheet,
			startRow: input.offset,
			maxRows: input.limit,
			maxColumns: input.columns,
		}, signal);
	} catch (error) {
		if (signal?.aborted) throw new RoomFilesError("aborted", TOOL_STOPPED);
		if (error instanceof SpreadsheetPreviewError) {
			if (error.code === "not_readable") {
				throw new RoomFilesError("not_readable", "Workbook cannot be read.");
			}
			throw new RoomFilesError(error.code, error.message);
		}
		// Too large says so in the chat files' own words; any other failure of the worker stays generic, as a document's does.
		if (shelfUnreadableOf(error) === "too_large") throw new RoomFilesError("file_too_large", SHELF_UNREADABLE_LINE.too_large);
		// Out of time says so: on a busy computer it may be any workbook, so it is neither too large nor unreadable.
		if (error instanceof PersistentRoomShelfError && (error.code === "busy" || error.code === "parse_timeout")) throw new RoomFilesError(error.code, error.message);
		if (error instanceof PersistentRoomShelfError) throw new RoomFilesError("not_readable", "Workbook cannot be read.");
		throw error;
	}
	return toolResult(`${preview.text}\n\n[${NOT_READ_NOTICE.xlsx}]`, { path: guarded.shown, ...preview.details });
}

async function executeWorkspaceReadImage(guarded: ReadTarget, mimeType: string): Promise<TextToolResult> {
	let buffer: Buffer;
	try {
		buffer = await fs.promises.readFile(guarded.real);
	} catch {
		throw new RoomFilesError("not_readable", "File cannot be read.");
	}
	const resized = await resizeImage({ type: "image", data: buffer.toString("base64"), mimeType });
	if ("failure" in resized) {
		return toolResult(`Read image file [${mimeType}]\n${imageOmittedNote(resized)}`, { path: guarded.shown });
	}
	const dimensionNote = formatDimensionNote(resized);
	let textNote = `Read image file [${resized.mimeType}]`;
	if (dimensionNote) textNote += `\n${dimensionNote}`;
	return {
		content: [
			{ type: "text", text: textNote },
			{ type: "image", data: resized.data, mimeType: resized.mimeType },
		],
		details: { path: guarded.shown },
	};
}

const DOCUMENT_SNIFF_BYTES = 8192;

/**
 * What a file is, for workspace reads: the SAME byte signatures the shelf
 * trusts (sniffShelfFileBuffer), read leniently: a file whose head cannot
 * be read is null here, and the caller's own read path gets to say why it
 * failed.
 */
function sniffWorkspaceDocumentKind(absolutePath: string, name: string): ShelfFileSniff | null {
	let head: Buffer;
	let fd: number | null = null;
	try {
		fd = fs.openSync(absolutePath, "r");
		head = Buffer.alloc(DOCUMENT_SNIFF_BYTES);
		const read = fs.readSync(fd, head, 0, DOCUMENT_SNIFF_BYTES, 0);
		head = head.subarray(0, read);
	} catch {
		return null;
	} finally {
		if (fd !== null) fs.closeSync(fd);
	}
	return sniffShelfFileBuffer(head, name);
}

const WORKSPACE_DOCUMENT_SCANNED_PDF_NOTE = "This PDF has no extractable text (likely a scanned document). Attach it in the chat to read its pages visually.";

/**
 * The shared pdf/docx/pptx read path: the shelf's isolated extraction worker, then
 * the read tool's own line windowing so offset/limit page documents exactly
 * like text files. No reading cache here: the shelf cache is keyed per room+name and
 * does not fit room folder paths, and extraction is fast enough for typical
 * documents — correctness over cleverness.
 *
 * Throws RoomFilesError (file_too_large, invalid_offset) and
 * lets the worker's PersistentRoomShelfError (timeout/crash/parse failure)
 * pass through — each caller maps that to its own surface's honest phrasing.
 */
async function executeWorkspaceDocumentRead(
	target: { absolutePath: string; sizeBytes: number; kind: "pdf" | "docx" | "pptx"; displayPath: string; /** The room's reading cache, where a PDF with a password is once it was typed. */ unlockedIn: string },
	offset: number | undefined,
	limit: number | undefined,
	maxBytes: number | undefined,
): Promise<TextToolResult> {
	if (target.sizeBytes > SHELF_READ_MAX_FILE_BYTES) {
		throw new RoomFilesError("file_too_large", "Document is too large for this tool.");
	}
	const parsed = await runShelfParseWorker(target.absolutePath, target.kind).catch((error: unknown) => {
		// The person may have typed its password in the open file.
		const opened = shelfUnreadableOf(error) === "locked" ? unlockedPdf(target.unlockedIn, createHash("sha256").update(fs.readFileSync(target.absolutePath)).digest("hex")) : null;
		if (!opened) throw error;
		return { ...opened, slides: null };
	});
	if (shelfPdfExtractionIsBlank(target.kind, parsed.text)) {
		return toolResult(WORKSPACE_DOCUMENT_SCANNED_PDF_NOTE, { path: target.displayPath, kind: target.kind, scanned: true });
	}
	const window = linesRead(parsed.text, offset, limit, maxBytes);
	const notices: string[] = [];
	if (target.kind === "pdf") {
		notices.push(parsed.pages !== null ? `PDF, ${parsed.pages} page${parsed.pages === 1 ? "" : "s"}; extracted text with [page N] markers.` : "PDF; extracted text.");
	} else if (target.kind === "pptx") {
		notices.push(`${parsed.slides}-slide deck; slide text with [slide N] markers, speaker notes after each slide's text.`);
	} else {
		notices.push("Word document; extracted text.");
	}
	if (NOT_READ_NOTICE[target.kind]) notices.push(NOT_READ_NOTICE[target.kind]!);
	if (parsed.truncated) notices.push("The extraction itself was capped; the tail of the document is not in the extracted text.");
	notices.push(...window.notices);
	return toolResult(`${window.text}\n\n[${notices.join(" ")}]`, {
		path: target.displayPath,
		kind: target.kind,
		...(parsed.pages !== null ? { pages: parsed.pages } : {}),
		truncated: window.notices.length > 0 || parsed.truncated,
	});
}

async function executeWorkspaceRead(policy: PersistentRoomCapabilityPolicy, input: WorkspaceReadInput, box?: RoomBox, signal?: AbortSignal, answer?: AnswerFolders, reach: Reach = {}): Promise<TextToolResult> {
	const unlockedIn = persistentRoomReadingCacheDirPath(policy.agentId);
	return inTheBox(box, async (box) => {
		const { fence, files } = callFence(policy, box, answer, reach);
		const guarded = guard(fence, input.path, "read", files);
		if (!guarded.stat.isFile()) {
			throw new RoomFilesError("not_file", "Path is not a file.");
		}
		roomSawFile(policy.agentId, guarded.real);
		if (fence.kind === "files") {
			// What the parsers read is what the open read, and that open follows no link.
			const { bytes } = await openNoFollow(guarded);
			return withPrivateCopy(path.basename(guarded.real), bytes, (copy) => readFile({ real: copy, shown: guarded.shown, size: bytes.length }, input, signal, unlockedIn));
		}
		const inBox = filesFor(guarded, files);
		if (!inBox && guarded.root.beyond) {
			const opened = await readOpened(guarded);
			return withPrivateCopy(path.basename(guarded.real), opened, (copy) => readFile({ real: copy, shown: guarded.shown, size: opened.length }, input, signal, unlockedIn));
		}
		if (!inBox) return readFile({ real: guarded.real, shown: guarded.shown, size: guarded.stat.size }, input, signal, unlockedIn);
		const bytes = await inBox.read(guarded, input.path, signal);
		return withPrivateCopy(path.basename(guarded.real), bytes, (copy) => readFile({ real: copy, shown: guarded.shown, size: bytes.length }, input, signal, unlockedIn));
	});
}

async function readFile(guarded: ReadTarget, input: WorkspaceReadInput, signal: AbortSignal | undefined, unlockedIn: string): Promise<TextToolResult> {
	if (extensionLowercase(guarded.real) === ".xlsx") {
		return executeWorkspaceReadXlsx(guarded, input, signal);
	}
	const imageMimeType = await detectImageMimeTypeSafe(guarded.real);
	if (imageMimeType) {
		return executeWorkspaceReadImage(guarded, imageMimeType);
	}
	const sniff = sniffWorkspaceDocumentKind(guarded.real, path.posix.basename(normalizeSlashes(guarded.shown)));
	if (sniff?.kind === "xlsx") return executeWorkspaceReadXlsx(guarded, input, signal);
	// An old Office file says how to get it read; its bytes would only fill the conversation.
	if (sniff?.kind === "unreadable" && (sniff.reason === "old_doc" || sniff.reason === "old_xls" || sniff.reason === "old_ppt")) throw new RoomFilesError("unsupported_format", SHELF_UNREADABLE_LINE[sniff.reason]);
	if (sniff?.kind === "pdf" || sniff?.kind === "docx" || sniff?.kind === "pptx") {
		try {
			return await executeWorkspaceDocumentRead({ absolutePath: guarded.real, sizeBytes: guarded.size, kind: sniff.kind, displayPath: guarded.shown, unlockedIn }, input.offset, input.limit, input.maxBytes);
		} catch (error) {
			// Worker failures (timeout, crash, hostile document) stay generic here:
			// the bounded surface never relays parser internals.
			if (shelfUnreadableOf(error) === "locked") throw new RoomFilesError("file_locked", (error as Error).message);
			if (error instanceof PersistentRoomShelfError) {
				throw new RoomFilesError("not_readable", "File cannot be read.");
			}
			throw error;
		}
	}
	let raw: string;
	try {
		raw = decodeText(await fs.promises.readFile(guarded.real));
	} catch {
		throw new RoomFilesError("not_readable", "File cannot be read.");
	}
	const window = linesRead(raw, input.offset, input.limit, input.maxBytes);
	const output = window.notices.length > 0 ? `${window.text}\n\n[${window.notices.join(" ")}]` : window.text;
	return toolResult(output, { path: guarded.shown, truncated: window.notices.length > 0 });
}

/** A call's result with its file's version, by the path the result shows. */
const withVersion = (result: TextToolResult, version: FileVersion | null): TextToolResult => withFileVersions(result, [[String(result.details?.path), version]]);

/**
 * What is at a path now, as far as the fence opens it for reading: its size and time, nothing of its contents.
 * Nothing for a deck's name either: only its bytes, which aren't read here, tell it from a key.
 */
function versionAt(fence: RoomFence, rawPath: string): FileVersion | null {
	try {
		const { stat, needsDeck } = guard(fence, rawPath, "read", null, true);
		return stat.isFile() && !needsDeck ? { bytes: stat.size, mtimeMs: stat.mtimeMs } : null;
	} catch {
		return null;
	}
}

/**
 * The same for the paths the room read, before its next message; null for a
 * path that doesn't open now. Null for them all where a boxed command holds the folders:
 * a file call waits for it, and a message never does.
 */
export async function workspaceFileVersions(policy: PersistentRoomCapabilityPolicy, paths: readonly string[], { asksNothing, folderWait }: { asksNothing: boolean; folderWait?: FolderWait }): Promise<Map<string, FileVersion | null> | null> {
	const look = async (held?: Held) => {
		const fence = roomFence(policy, undefined, undefined, { free: asksNothing, held });
		return new Map(paths.map((each) => [each, versionAt(fence, each)] as const));
	};
	if (!folderWait) return look();
	const holding = [...namedFolders(policy, undefined), ...paths.filter((each) => path.isAbsolute(each))];
	// Free, the look is done by the time hold returns; queued behind a command, this takes it back out.
	const queued = new AbortController();
	const looked = folderWait.hold("file", holding, queued.signal, () => look((folder) => holding.some((each) => folderWait.inside(folder, each)))).catch(() => null);
	queued.abort();
	return looked;
}

function extensionLowercase(displayPath: string): string {
	return path.posix.extname(normalizeSlashes(displayPath)).toLowerCase();
}

export const CHANGE_STOPPED = "Stopped before the file was changed.";
// The same words as the box's own for a file tool stopped (room-box/box-files.ts).
const TOOL_STOPPED = "Stopped before the file tool finished.";

/** A Stop that came before the file is touched leaves it as it was. */
function stopIfAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) throw new RoomFilesError("aborted", CHANGE_STOPPED);
}

/** The line for a file the program wrote. */
// `roomFile`: the name of the room's own file the call changed, so the page shows the new bytes in its Attachments.
function written(shown: string, bytes: number, existed: boolean, roomFile?: string): TextToolResult {
	return toolResult(existed ? `file overwritten at ${shown} (${bytes} bytes)` : `file generated to ${shown} (${bytes} bytes)`, {
		ok: true,
		path: shown,
		bytes,
		created: !existed,
		overwritten: existed,
		...(roomFile ? { roomFile } : {}),
	});
}

// The box's program keeps the same margin before it replaces a file (room-box/file-worker.mjs).
const SPACE_MARGIN_BYTES = 16 * 1024 * 1024;
// Windows has neither: there a link at the last part is refused by the fence's walk, and the open doesn't wait.
const NO_LINK_AT_END = fs.constants.O_NOFOLLOW ?? 0;
const NO_WAIT = fs.constants.O_NONBLOCK ?? 0;

function diskFreeBytes(folder: string): number {
	const disk = fs.statfsSync(folder);
	return disk.bavail * disk.bsize;
}

/**
 * Whether a file is the sign-in file or a connector settings file under another
 * name, by its device and inode: the server never opens them for a room. A
 * closed file that can't be looked up is one the server can't open either.
 */
function sameAsClosedFile(stat: fs.BigIntStats): boolean {
	return [path.join(getAgentDir(), "auth.json"), path.join(getAgentDir(), "mcp.json"), path.join(os.homedir(), ".config", "mcp", "mcp.json")].some((place) => {
		try {
			const closed = fs.statSync(place, { bigint: true, throwIfNoEntry: false });
			return closed !== undefined && closed.dev === stat.dev && closed.ino === stat.ino;
		} catch {
			return false;
		}
	});
}

/** A file the server opens itself: no link at the last part, a regular file, and judged on what it opened. */
async function openedFile(target: { real: string; shown: string }, flags: number, failed: RoomFilesError): Promise<fs.promises.FileHandle> {
	let handle: fs.promises.FileHandle;
	try {
		handle = await fs.promises.open(target.real, flags | NO_LINK_AT_END | NO_WAIT);
	} catch {
		throw failed;
	}
	try {
		const stat = await handle.stat({ bigint: true });
		if (!stat.isFile()) throw new RoomFilesError("not_file", `${target.shown} is not a file.`);
		if (sameAsClosedFile(stat)) throw new RoomFilesError("blocked_by_policy", closedRefusal(target.shown));
		return handle;
	} catch (error) {
		await handle.close();
		throw error;
	}
}

async function readOpened(target: { real: string; shown: string }): Promise<Buffer> {
	const handle = await openedFile(target, fs.constants.O_RDONLY, new RoomFilesError("not_readable", `${target.shown} can't be read.`));
	try {
		// The largest file a call takes, as in the box.
		if ((await handle.stat()).size > READ_LIMIT_BYTES) throw new RoomFilesError("file_too_large", tooLargeForTool(target.shown));
		return await handle.readFile();
	} finally {
		await handle.close();
	}
}

const bytesOf = (content: string | Buffer): Buffer => (typeof content === "string" ? Buffer.from(content, "utf-8") : content);

/**
 * The server's own write behind the fence, as the box's program writes: a new
 * file by an open that refuses one already there; one already there replaced
 * in place, and only when the new bytes fit on its disk, so a full disk leaves
 * it as it was; a write that fails all the same puts `before` back. Says whether a file was there.
 */
async function writeHere(target: { real: string; shown: string }, content: string | Buffer, overwrite: boolean, freeSpace: (folder: string) => number = diskFreeBytes, before?: Buffer): Promise<boolean> {
	const bytes = bytesOf(content);
	try {
		const created = await fs.promises.open(target.real, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NO_LINK_AT_END, 0o644);
		try {
			await created.writeFile(bytes);
		} finally {
			await created.close();
		}
		return false;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !overwrite) throw error;
	}
	const handle = await openedFile(target, fs.constants.O_WRONLY, new RoomFilesError("not_writable", `${target.shown} can't be written.`));
	try {
		if (freeSpace(path.dirname(target.real)) < bytes.length + SPACE_MARGIN_BYTES) throw new RoomFilesError("no_space", notEnoughSpace(target.shown));
		try {
			await fillFile(handle, bytes);
		} catch (error) {
			if (before) await fillFile(handle, before).catch(() => {});
			throw error;
		}
	} finally {
		await handle.close();
	}
	return true;
}

/** The end is cut only once the new bytes stand there, so at no moment the file is empty. */
async function fillFile(handle: fs.promises.FileHandle, bytes: Buffer): Promise<void> {
	for (let at = 0; at < bytes.length;) at += (await handle.write(bytes, at, bytes.length - at, at)).bytesWritten;
	await handle.truncate(bytes.length);
}

const savedWhen = (real: string): number => {
	try {
		return Math.round(fs.statSync(real).mtimeMs);
	} catch {
		return Date.now();
	}
};

/** What a file holds before it is written over, for its earlier version; null when there is none, or it is too large to read. Never stands in the write's way. */
async function bytesBefore(target: { real: string }, read: () => Promise<Buffer>): Promise<{ bytes: Buffer; at: number } | null> {
	try {
		const stat = fs.lstatSync(target.real);
		return stat.isFile() && stat.size <= READ_LIMIT_BYTES ? { bytes: await read(), at: Math.round(stat.mtimeMs) } : null;
	} catch {
		return null;
	}
}

/** Keeps a file that is too large to read, or couldn't be read just now, before a write replaces it. Without a way back it isn't written over. */
async function wholeBefore(policy: PersistentRoomCapabilityPolicy, target: Pick<FencedPath, "real" | "root" | "shown">): Promise<Stood | null> {
	const stat = fs.lstatSync(target.real, { throwIfNoEntry: false });
	if (!stat?.isFile() || target.root.beyond || !keepsVersions(policy.agentId)) return null;
	const kept = await keepWhole(policy.agentId, target.real);
	if (!kept && stat.size <= READ_LIMIT_BYTES) throw new RoomFilesError("not_readable", `What ${target.shown} holds can't be read, so no copy of it could be kept and it was not written over: it couldn't be brought back. Try again, or write a new file under another name.`);
	if (!kept) throw new RoomFilesError("file_too_large", `${target.shown} is too large to keep a copy of, so it was not written over: it couldn't be brought back. Write a new file under another name.`);
	return kept;
}

/** The result of a change, with the version kept of it, so the page can show what changed and go back. `unkept`: a file was there that wasn't read, and was kept whole. */
async function keepingVersion(policy: PersistentRoomCapabilityPolicy, target: Pick<FencedPath, "real" | "root" | "shown">, before: { bytes: Buffer; at: number } | null, content: string | Buffer, result: TextToolResult, unkept: Stood | false = false): Promise<TextToolResult> {
	// Beyond the room's folders, where a room that asks nothing may write, the page shows no file and no version either.
	if (target.root.beyond) return result;
	const kept = unkept ? null : keepChange(policy.agentId, target.real, before, bytesOf(content));
	const step = await noteChange(policy.agentId, target, { existed: unkept !== false || before !== null, before, kept, whole: unkept || null });
	return kept || step ? { ...result, details: { ...result.details, ...(kept ? { change: kept } : {}), ...(step ? { fileStep: step } : {}) } } : result;
}

async function executeWorkspaceWrite(policy: PersistentRoomCapabilityPolicy, input: WorkspaceWriteInput, box?: RoomBox, signal?: AbortSignal, answer?: AnswerFolders, reach: Reach = {}, renames?: string | null): Promise<TextToolResult> {
	stopIfAborted(signal);
	if (typeof input.content !== "string") {
		throw new RoomFilesError("invalid_content", "Content is required.");
	}
	const rawPath = String(input.path ?? "").trim();
	if (/[\\/]$/.test(rawPath)) throw new RoomFilesError("not_file", `${rawPath} is not a file.`);
	return inTheBox(box, (box) => writeFile(policy, input, rawPath, box, signal, answer, reach, renames));
}

/** The Excel files made here from a table alone, by what they were then: one nobody has touched since can be written again. */
const madeFromTable = new Map<string, string>();
const MADE_MAX = 200;
const printOf = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
function noteMade(file: string, bytes: Buffer): void {
	madeFromTable.delete(file);
	madeFromTable.set(file, printOf(bytes));
	if (madeFromTable.size > MADE_MAX) madeFromTable.delete(madeFromTable.keys().next().value!);
}
const onlyOurTable = (file: string, bytes: Buffer): boolean => madeFromTable.get(file) === printOf(bytes);

/** The Excel file a table is, under such a name; null where the text is saved as it is. */
async function asWorkbook(target: { real: string; shown: string; exists: boolean }, content: string, signal: AbortSignal | undefined): Promise<{ bytes: Buffer; note: string } | null> {
	const table = /\.xlsx$/i.test(target.shown) ? tableIn(content) : undefined;
	if (!table) return null;
	// The one there may hold formulas, more sheets and a look of its own, which a bare table would end.
	if (target.exists && !(madeFromTable.has(target.real) && onlyOurTable(target.real, await fs.promises.readFile(target.real).catch(() => Buffer.alloc(0))))) throw new RoomFilesError("file_exists", `${NOT_A_TEXT_FILE}${target.shown} is there already, and a table written over it would take its other sheets, formulas and look. Change it with a script in bash, or save this table under a new name and say so.`);
	try {
		return await workbookFrom(path.basename(target.shown), table, signal);
	} catch (error) {
		if (error instanceof SheetProblem) throw new RoomFilesError("invalid_content", `${NOT_A_TEXT_FILE}${error.message}`);
		throw error;
	}
}

async function writeFile(policy: PersistentRoomCapabilityPolicy, given: WorkspaceWriteInput & { content: string }, rawPath: string, box: RoomBox | undefined, signal: AbortSignal | undefined, answer: AnswerFolders | undefined, reach: Reach, renames?: string | null): Promise<TextToolResult> {
	const { fence, files: boxFiles } = callFence(policy, box, answer, reach);
	const target = fencePath(fence, rawPath, "write", { decksInBox: boxFiles !== null });
	const files = filesFor(target, boxFiles);
	if (target.root.room && target.shown === ".") throw new RoomFilesError("not_file", `${rawPath} is not a file.`);
	const words = given.content;
	const made = await asWorkbook(target, words, signal);
	if (!made) refuseNoTextName(target.real, target.shown, words);
	const input = { ...given, content: made?.bytes ?? given.content };
	const wrote = (shown: string, existed: boolean, roomFile?: string): TextToolResult => {
		const result = written(shown, bytesOf(input.content).length, existed, roomFile);
		if (made) noteMade(target.real, made.bytes);
		return made ? { ...result, content: [...result.content, { type: "text", text: made.note }] } : result;
	};
	if (fence.kind === "files") return writeInFiles(target, input, signal, wrote);
	// The old file is judged as a write to it is, since it goes.
	const renamed = renames && !target.exists && !target.root.beyond ? await renamedInstead(policy, fencePath(fence, renames, "write"), target, words) : null;
	if (renamed) return toolResult(renamed.text, renamed.details);
	if (target.exists && input.overwrite !== true) {
		throw new RoomFilesError("file_exists", `File already exists in selected workspace. Set overwrite=true to replace ${target.shown}.`);
	}
	// One change at a time to a file, as the edit tool does, so two calls at once never both decide on what was there before.
	return withFileMutationQueue(target.real, async () => {
		stopIfAborted(signal);
		if (files) {
			// The program makes the folders and opens the file in the box, which refuses a closed name on the way, whenever it came.
			const before = await bytesBefore(target, () => files.read(target, rawPath, signal));
			if (before && !(made && onlyOurTable(target.real, before.bytes))) refuseUnseen(policy.agentId, target.real, target.shown, before.bytes);
			const whole = before ? null : await wholeBefore(policy, target);
			const { existed } = await files.write(target, rawPath, input.content, input.overwrite === true, signal);
			return keepingVersion(policy, target, existed ? before : null, input.content, wrote(target.shown, existed), existed && !before && (whole ?? { size: 0, saved: 0 }));
		}
		try {
			await fs.promises.mkdir(path.dirname(target.real), { recursive: true });
		} catch {
			throw new RoomFilesError("not_writable", `${target.shown} can't be written.`);
		}
		// The folders just made are checked again: the fence decides on what is there now.
		const checked = fencePath(fence, rawPath, "write");
		try {
			let existing: fs.Stats | null = null;
			try {
				existing = await fs.promises.lstat(checked.real);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			}
			if (existing && !existing.isFile()) throw new RoomFilesError("not_file", `${checked.shown} is not a file.`);
			stopIfAborted(signal);
			// Without overwrite the open itself refuses a file that is there, whenever it came.
			const before = existing ? await bytesBefore(checked, () => readOpened(checked)) : null;
			if (before && !(made && onlyOurTable(checked.real, before.bytes))) refuseUnseen(policy.agentId, checked.real, checked.shown, before.bytes);
			const whole = existing && !before ? await wholeBefore(policy, checked) : null;
			const existed = await writeHere(checked, input.content, input.overwrite === true, reach.freeSpace, before?.bytes);
			return keepingVersion(policy, checked, existed ? before : null, input.content, wrote(checked.shown, existed), existed && !before && (whole ?? { size: 0, saved: 0 }));
		} catch (error) {
			if (error instanceof RoomFilesError) throw error;
			if ((error as NodeJS.ErrnoException).code === "EEXIST") {
				throw new RoomFilesError("file_exists", `File already exists in selected workspace. Set overwrite=true to replace ${checked.shown}.`);
			}
			throw new RoomFilesError("not_writable", `${checked.shown} can't be written.`);
		}
	});
}

async function executeWorkspaceEdit(policy: PersistentRoomCapabilityPolicy, input: WorkspaceEditInput, box?: RoomBox, signal?: AbortSignal, answer?: AnswerFolders, reach: Reach = {}): Promise<TextToolResult> {
	stopIfAborted(signal);
	return inTheBox(box, async (box) => {
		const { fence, files } = callFence(policy, box, answer, reach);
		const guarded = guard(fence, input.path, "write", files);
		if (!guarded.stat.isFile()) {
			throw new RoomFilesError("not_file", `${guarded.shown} is not a file.`);
		}
		if (!Array.isArray(input.edits) || input.edits.length === 0) {
			throw new RoomFilesError("invalid_edits", "edits must contain at least one replacement.");
		}
		const edits = input.edits.map((edit) => ({ oldText: String(edit?.oldText ?? ""), newText: String(edit?.newText ?? "") }));
		// Read, change and write back as one step per file, so an edit at the same time works from this one's result.
		if (fence.kind === "files") return editInFiles(guarded, edits, signal);
		return withFileMutationQueue(guarded.real, () => editFile(policy, guarded, input.path, edits, filesFor(guarded, files), signal, reach.freeSpace));
	});
}

async function editFile(policy: PersistentRoomCapabilityPolicy, guarded: PersistentRoomWorkspaceToolGuardResult, raw: string, edits: Array<{ oldText: string; newText: string }>, files: Files, signal: AbortSignal | undefined, freeSpace: Reach["freeSpace"]): Promise<TextToolResult> {
	const buffer = files ? await files.read(guarded, raw, signal) : await readOpened(guarded);
	const savedAt = savedWhen(guarded.real);
	const nextContent = editedContent(buffer, edits, guarded.shown);
	const content = Buffer.from(nextContent, "utf-8");
	stopIfAborted(signal);
	if (files) {
		await files.write(guarded, raw, content, true, signal);
	} else {
		try {
			await writeHere(guarded, nextContent, true, freeSpace, buffer);
		} catch (error) {
			if (error instanceof RoomFilesError) throw error;
			throw new RoomFilesError("not_writable", `${guarded.shown} can't be written.`);
		}
	}
	return keepingVersion(policy, guarded, { bytes: buffer, at: savedAt }, content, editedResult(guarded.shown, edits.length, content.length));
}

/** A file's text with the edits made, what marks its beginning and each line's own end kept. */
function editedContent(buffer: Buffer, edits: Array<{ oldText: string; newText: string }>, shown: string): string {
	const content = buffer.toString("utf-8");
	if (!Buffer.from(content, "utf-8").equals(buffer)) {
		throw new RoomFilesError("not_utf8", "File is not valid UTF-8 text and cannot be edited with this tool.");
	}
	const { text, back } = editedText(content);
	let newContent: string;
	try {
		newContent = applyEditsToNormalizedContent(text, edits, shown).newContent;
	} catch (error) {
		throw new RoomFilesError("edit_failed", error instanceof Error ? error.message : String(error));
	}
	return back(newContent);
}

function editedResult(shown: string, editCount: number, bytes: number, roomFile?: string): TextToolResult {
	return toolResult(`file edited at ${shown} (${editCount} ${editCount === 1 ? "edit" : "edits"}, ${bytes} bytes)`, {
		ok: true,
		path: shown,
		edits: editCount,
		bytes,
		...(roomFile ? { roomFile } : {}),
	});
}

// ── The room's own files on a shared server (room-files.ts, roomFilesFence) ──
// No box and no command there, so the server's own reads and writes are the
// only ones: each read opens with no link followed, each change lands by a
// rename, and each search's patterns run where a runaway one is cut.

/** The most the room's files hold, and the disk the server keeps free. */
const FILES_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const FILES_MAX_COUNT = 10_000;
const FILES_DISK_FLOOR_BYTES = 1024 * 1024 * 1024;
const FILES_FULL = "This room's files are full (2 GB or 10,000 files). Ask the person to delete files they no longer need.";
const FILES_DISK_SHORT = "The server is short of disk space, so this room can't save files now. Tell the person.";
const filesTooLarge = (shown: string): string => `${shown} would be over ${SHELF_READ_MAX_FILE_BYTES / (1024 * 1024)} MB, the most a file in this room's files can be.`;

/** A file's bytes through an open that follows no link, with what the open saw. */
async function openNoFollow(target: Pick<FencedPath, "real" | "shown">): Promise<{ bytes: Buffer; seen: fs.Stats }> {
	let handle: fs.promises.FileHandle;
	try {
		handle = await fs.promises.open(target.real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "ELOOP") throw new RoomFilesError("link", linkRefused(target.shown));
		if (code === "ENOENT") throw new RoomFilesError("file_not_found", `Path not found: ${target.shown}`);
		throw new RoomFilesError("not_readable", `${target.shown} can't be read.`);
	}
	try {
		const seen = await handle.stat();
		if (!seen.isFile()) throw new RoomFilesError("not_file", `${target.shown} is not a file.`);
		if (seen.size > SHELF_READ_MAX_FILE_BYTES) throw new RoomFilesError("file_too_large", `${target.shown} is over ${SHELF_READ_MAX_FILE_BYTES / (1024 * 1024)} MB, so it can't be read here.`);
		return { bytes: await handle.readFile(), seen };
	} finally {
		await handle.close();
	}
}

/** Refuses a change that would leave a file over 25 MB, the room's files over 2 GB or 10,000 files, or the disk under its floor. */
async function filesHaveRoom(target: FencedPath, bytes: number): Promise<void> {
	if (bytes > SHELF_READ_MAX_FILE_BYTES) throw new RoomFilesError("file_too_large", filesTooLarge(target.shown));
	let used = 0;
	let count = 0;
	let replaced: fs.Stats | null = null;
	for (const name of await fs.promises.readdir(target.root.path)) {
		const place = path.join(target.root.path, name);
		const entry = await fs.promises.lstat(place).catch(() => null);
		if (!entry) continue;
		count += 1;
		if (entry.isFile()) used += entry.size;
		if (place === target.real) replaced = entry;
	}
	if (used - (replaced?.size ?? 0) + bytes > FILES_MAX_BYTES || count + (replaced ? 0 : 1) > FILES_MAX_COUNT) throw new RoomFilesError("files_full", FILES_FULL);
	const disk = await fs.promises.statfs(target.root.path);
	if (disk.bavail * disk.bsize - bytes < FILES_DISK_FLOOR_BYTES) throw new RoomFilesError("disk_full", FILES_DISK_SHORT);
}

const filesExists = (shown: string): string => `${shown} already exists in this room's files. To replace it, write it again with overwrite set to true.`;

async function writeInFiles(target: FencedPath, input: Omit<WorkspaceWriteInput, "content"> & { content: string | Buffer }, signal: AbortSignal | undefined, wrote: (shown: string, existed: boolean, roomFile: string) => TextToolResult): Promise<TextToolResult> {
	if (target.exists && input.overwrite !== true) throw new RoomFilesError("file_exists", filesExists(target.shown));
	const bytes = bytesOf(input.content).length;
	// One change at a time in a room: the room-wide limits are checked and kept by the same change, never by two at once.
	return withFileMutationQueue(target.root.path, async () => {
		stopIfAborted(signal);
		await filesHaveRoom(target, bytes);
		stopIfAborted(signal);
		const existed = fs.existsSync(target.real);
		try {
			// A temporary dot file, then a rename: a link put at the name is replaced, never written through. Without overwrite it lands only on a free name.
			writeFileAtomic(target.real, input.content, { hiddenTemp: true, ...(input.overwrite === true ? {} : { exclusive: true }) });
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new RoomFilesError("file_exists", filesExists(target.shown));
			throw new RoomFilesError("not_writable", `${target.shown} can't be written.`);
		}
		return wrote(target.shown, existed, target.shown);
	});
}

/** The same file, by what an open saw: a delete, an upload under its name or a change since then reads as another. */
function sameFile(now: fs.Stats, seen: fs.Stats): boolean {
	return now.isFile() && now.dev === seen.dev && now.ino === seen.ino && now.size === seen.size && now.mtimeMs === seen.mtimeMs && now.ctimeMs === seen.ctimeMs;
}

/**
 * An edit is a change to the file it read: it takes the room's queue, but a
 * person's delete or upload under the same name doesn't wait in it, so the
 * rename lands only on the file the edit read, checked with nothing awaited
 * between.
 */
async function editInFiles(guarded: PersistentRoomWorkspaceToolGuardResult, edits: Array<{ oldText: string; newText: string }>, signal: AbortSignal | undefined): Promise<TextToolResult> {
	return withFileMutationQueue(guarded.root.path, async () => {
		const { bytes: buffer, seen } = await openNoFollow(guarded);
		const nextContent = editedContent(buffer, edits, guarded.shown);
		const bytes = Buffer.byteLength(nextContent, "utf-8");
		await filesHaveRoom(guarded, bytes);
		stopIfAborted(signal);
		// A short name of its own, so a long file name still has room under the disk's limit, with this server start's
		// mark: an upload's clean-up of temporary files leaves this one, which is in flight.
		const temporary = path.join(path.dirname(guarded.real), `.edit${IN_FLIGHT_TEMPORARY_MARK}${randomBytes(6).toString("hex")}`);
		try {
			await fs.promises.writeFile(temporary, nextContent, { encoding: "utf-8", flag: "wx", mode: 0o600, flush: true });
			// A Stop while the temporary file was written ends the edit here; from here to the rename nothing waits.
			stopIfAborted(signal);
			const now = fs.lstatSync(guarded.real, { throwIfNoEntry: false });
			if (!now || !sameFile(now, seen)) throw new RoomFilesError("file_changed", `${guarded.shown} changed while it was being edited. Read it again, then edit.`);
			fs.renameSync(temporary, guarded.real);
		} catch (error) {
			fs.rmSync(temporary, { force: true });
			if (error instanceof RoomFilesError) throw error;
			throw new RoomFilesError("not_writable", `${guarded.shown} can't be written.`);
		}
		return editedResult(guarded.shown, edits.length, bytes, guarded.shown);
	});
}

/** An entry a search in the room's files looks at: its plain name, where it is, and how the tools show it. */
interface FilesEntry {
	name: string;
	real: string;
	stat: fs.Stats;
	shown: string;
}

/** The entries right in one files folder a search looks at: open, and no link. */
async function filesEntries(call: FenceCall, root: FenceRoot): Promise<FilesEntry[]> {
	const entries: FilesEntry[] = [];
	for (const name of (await fs.promises.readdir(root.path)).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))) {
		const real = path.join(root.path, name);
		if (entryClosed(call, root, real)) continue;
		const stat = await fs.promises.lstat(real).catch(() => null);
		if (stat && !stat.isSymbolicLink()) entries.push({ name, real, stat, shown: showPath(real, root) });
	}
	return entries;
}

/** What a search from this folder looks at: its entries, and from a linked room's own files the room's files it reads too, by their Room files names. */
async function searchedEntries(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult): Promise<FilesEntry[]> {
	const own = await filesEntries(call, guarded.root);
	const roomFiles = call.fence.roomFiles;
	if (!guarded.root.room || guarded.shown !== "." || !roomFiles || roomFiles === "none") return own;
	return [...own, ...(await filesEntries(call, roomFiles))];
}

const GREP_TIME_LINE = `Search stopped after ${GREP_TIME_BUDGET_MS / 1000}s. Refine pattern or path and try again.`;

/** A pattern the model gave, compiled where a runaway one is cut. */
function boundedPattern(source: string, flags: string, invalid: string): BoundedPattern {
	try {
		return new BoundedPattern(source, flags);
	} catch (error) {
		if (error instanceof SearchTooSlow) throw new RoomFilesError("invalid_pattern", error.message);
		throw new RoomFilesError("invalid_pattern", invalid);
	}
}

/** The indexes of the names a glob matches, in order, or the line the search stopped with. */
async function namesMatching(glob: BoundedPattern, names: readonly string[], deadline: number, signal: AbortSignal | undefined): Promise<{ indexes: number[]; stoppedWith?: string }> {
	// No names would be one empty line to the matcher, which a glob like * matches.
	if (names.length === 0) return { indexes: [] };
	try {
		const { hits, ended } = await glob.matchLines(names.join("\n"), { maxHits: names.length, probeChars: Number.MAX_SAFE_INTEGER, deadline, stopped: () => signal?.aborted === true });
		stopSearchIfAborted(signal);
		return { indexes: hits, ...(ended === "deadline" ? { stoppedWith: GREP_TIME_LINE } : {}) };
	} catch (error) {
		if (error instanceof SearchTooSlow) return { indexes: [], stoppedWith: error.message };
		throw error;
	}
}

/** find in the room's files: the names right there, matched by the glob, within the search's time. */
async function findInFiles(call: FenceCall, input: WorkspaceFindInput, roomId: string, signal: AbortSignal | undefined): Promise<TextToolResult> {
	const deadline = Date.now() + GREP_TIME_BUDGET_MS;
	const guarded = guard(call.fence, input.path ?? ".", "find");
	if (!guarded.stat.isDirectory()) throw new RoomFilesError("not_directory", `${guarded.shown} is not a folder.`);
	const pattern = normalizeSlashes(String(input.pattern ?? "").trim());
	if (!pattern) throw new RoomFilesError("missing_pattern", "Find pattern is required.");
	const glob = boundedPattern(globToRegExp(pattern).source, "", "Find pattern is not a valid glob.");
	const limit = normalizeLimit(input.limit, DEFAULT_FIND_LIMIT, MAX_FIND_LIMIT);
	return oneSearchAtATime(roomId, async () => {
		const entries = (await searchedEntries(call, guarded)).filter((entry) => entry.stat.isFile() || entry.stat.isDirectory());
		const shown = entries.map((entry) => (entry.stat.isDirectory() ? `${entry.shown}/` : entry.shown));
		const matched = await namesMatching(glob, entries.map((entry) => entry.name), deadline, signal);
		const results = matched.indexes.map((index) => shown[index]);
		const notices: string[] = [];
		const details: Record<string, unknown> = {};
		if (results.length > limit) {
			results.length = limit;
			details.resultLimitReached = limit;
			notices.push(`${limit} results limit reached. Refine pattern or path for more.`);
		}
		if (matched.stoppedWith) notices.push(matched.stoppedWith);
		const text = results.length === 0 ? "No files found matching pattern" : results.join("\n");
		return toolResult(notices.length > 0 ? `${text}\n\n[${notices.join(" ")}]` : text, details);
	});
}

/** grep in the room's files: the files right there, or the one named, each searched within the search's time. */
async function grepInFiles(call: FenceCall, guarded: PersistentRoomWorkspaceToolGuardResult, input: WorkspaceGrepInput, signal: AbortSignal | undefined, roomId: string): Promise<TextToolResult> {
	const request = grepRequest(guarded, input, signal);
	const source = request.literal ? request.patternSource.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : request.patternSource;
	const pattern = boundedPattern(source, request.ignoreCase ? "i" : "", "Grep pattern is not a valid JavaScript regular expression.");
	const glob = request.globText ? boundedPattern(globToRegExp(request.globText).source, "", "Glob is not a valid glob.") : null;
	return oneSearchAtATime(roomId, async () => {
		const notices: string[] = [];
		const details: Record<string, unknown> = {};
		const matches: GrepMatch[] = [];
		let candidates = guarded.stat.isFile() ? [{ name: path.basename(guarded.real), real: guarded.real, stat: guarded.stat, shown: guarded.shown }] : (await searchedEntries(call, guarded)).filter((entry) => entry.stat.isFile());
		let stoppedWith: string | undefined;
		if (glob) {
			const matched = await namesMatching(glob, candidates.map((entry) => entry.name), request.deadline, signal);
			const kept = new Set(matched.indexes);
			candidates = candidates.filter((_, index) => kept.has(index));
			stoppedWith = matched.stoppedWith;
		}
		let skippedLargeFiles = 0;
		let longLinesClipped = false;
		for (const entry of stoppedWith ? [] : candidates) {
			if (entry.stat.size > MAX_GREP_FILE_BYTES) {
				skippedLargeFiles += 1;
				continue;
			}
			let content: string;
			try {
				content = (await openNoFollow(entry)).bytes.toString("utf-8");
			} catch {
				continue;
			}
			let found;
			try {
				found = await pattern.matchLines(content, { maxHits: request.limit - matches.length, probeChars: MAX_GREP_SCAN_LINE_CHARS, deadline: request.deadline, stopped: () => signal?.aborted === true });
			} catch (error) {
				if (!(error instanceof SearchTooSlow)) throw error;
				stoppedWith = error.message;
				break;
			}
			stopSearchIfAborted(signal);
			// Lines as the matcher saw them: a Windows line's \r is not part of it, as in the desktop's walk.
			const lines = content.split("\n").map((line) => line.replace(/\r$/, ""));
			longLinesClipped ||= lines.some((line) => line.length > MAX_GREP_SCAN_LINE_CHARS);
			for (const index of found.hits) {
				const shown = clippedLine(lines[index] ?? "");
				if (shown.clipped) details.linesTruncated = true;
				matches.push({ real: entry.real, shown: entry.shown, line: index + 1, text: shown.text });
			}
			if (found.ended === "limit") {
				details.matchLimitReached = request.limit;
				notices.push(`${request.limit} matches limit reached. Use limit=${Math.min(request.limit * 2, MAX_GREP_LIMIT)} for more, or refine pattern.`);
				break;
			}
			if (found.ended === "deadline") {
				details.timeBudgetReached = GREP_TIME_BUDGET_MS;
				stoppedWith = GREP_TIME_LINE;
				break;
			}
		}
		if (skippedLargeFiles > 0) {
			details.skippedLargeFiles = skippedLargeFiles;
			notices.push(`${skippedLargeFiles} file(s) larger than ${MAX_GREP_FILE_BYTES / (1024 * 1024)} MiB were skipped.`);
		}
		if (details.linesTruncated) notices.push(`Some lines truncated to ${MAX_GREP_LINE_CHARS} chars. Use read to see full lines.`);
		if (longLinesClipped) {
			details.longLinesClipped = true;
			notices.push(`Lines longer than ${MAX_GREP_SCAN_LINE_CHARS} chars were matched on their first ${MAX_GREP_SCAN_LINE_CHARS} chars only.`);
		}
		if (stoppedWith) notices.push(stoppedWith);
		return buildGrepResult("walk", { matches, details, notices }, request.context);
	});
}

/**
 * The folders a call's fence may open: the room's folder as it was chosen, its
 * list and the running answer's own, by the names stored for them, read before
 * anything on disk is, so nothing is resolved through a folder a command holds;
 * and the folders of its skills that are on, as `roomSkillFolders` judged them:
 * a shared-folder skill's may lie in another room's folder, where that room's
 * commands write.
 */
function namedFolders(policy: PersistentRoomCapabilityPolicy, answer: AnswerFolders | undefined): string[] {
	const room = policy.roots[0];
	const listed = readAlsoAllowed(policy.agentId).folders;
	return [...(room ? [room.realpath, room.path] : []), ...(answer?.over(listed) ?? listed).map((entry) => entry.path), ...roomSkillFolders(policy.agentId).map((skill) => skill.skillDir)];
}

/**
 * What a session passes. `box` is the turn's box on a person's Mac: each call
 * then reads and writes inside it. The live bind still passes `localFilesCwd`
 * and `terminalOn`; the fence reads the room's folder, its list and the folders
 * of its skills that are on itself, so neither is used.
 */
export interface PersistentRoomWorkspaceToolsOptions {
	box?: RoomBox;
	localFilesCwd?: string;
	terminalOn?: () => boolean;
	/** The running answer's own folders, read at each call. Only a live answer at the computer has any. */
	answer?: () => AnswerFolders;
	/** Whether the room's folder ask is offered with someone there to answer it, read at each refused write. */
	asks?: () => boolean;
	/** For a Windows room whose commands run in the box: each call waits for every boxed command on its folders, and holds them while it runs. */
	folderWait?: FolderWait;
	/** Whether the room asks nothing now (Auto with protection off), read at each call: its paths beyond its folders open too. */
	asksNothing?: () => boolean;
	/** The free bytes on a folder's disk, read before a file is replaced; the disk's own count unless a smoke sets it. */
	freeSpace?: (folder: string) => number;
	/** Where the file tools run without the box (Windows): the box's running answer's temp for its commands, read at each call. A Mac's comes from `box`. */
	commandsTemp?: () => string | undefined;
}

/** A write refused for a folder the room can only read says what the model does next. */
function sayingWhatNext<T>(change: () => Promise<T>, next: () => ReadOnlyNext): Promise<T> {
	return change().catch((error: unknown) => {
		if (error instanceof RoomFilesError && error.code === "read_only_folder") throw new RoomFilesError(error.code, `${error.message} ${readOnlyNextLine(next())}`);
		throw error;
	});
}

// Which folders open and what a refusal means stand in the room state and in each refusal, not in every tool.
const FILES_FENCE_LINE = " A path is a name in this room's Files, such as notes-plan.md: no folders, absolute paths or ~.";

/** What each tool tells the model, for a folder the person chose or for the room's own files on a shared server. */
function toolWords(inFiles: boolean) {
	const fence = inFiles ? FILES_FENCE_LINE : "";
	return {
		schemas: (inFiles ? FILES_SCHEMAS : FOLDER_SCHEMAS) as typeof FOLDER_SCHEMAS,
		// A shared server sends tool descriptions outside the messages, where no @ may stand.
		ls: `List a folder.${inFiles ? " Links end with an at sign" : " Links are marked @"} and not followed.${fence}`,
		find: `Find files${inFiles ? "" : " and folders"} by name.${inFiles ? "" : " .git and node_modules are searched only with a path inside them."}${fence}`,
		read: `Read a file: text, pictures, PDF, Word, PowerPoint and Excel. A long one comes in parts.${fence}`,
		grep: `${inFiles ? "Search inside text files; each match comes as path:line: text." : "Search inside files, by words for what they say (best places first) or by a pattern (the lines it meets); each comes as path:line: text."}${inFiles ? "" : " .git and node_modules are searched only with a path inside them."}${fence}`,
		write: `Make a text file, with the folders it needs. Rows saved as .xlsx, their cells split by commas and the head first, become a real Excel file. One that is there is replaced only with overwrite. Afterwards say where it is and don't repeat what it holds.${fence}${inFiles ? ` A file can be up to ${SHELF_READ_MAX_FILE_BYTES / (1024 * 1024)} MB, and the room's files hold at most 2 GB and 10,000 files.` : ""}`,
		edit: `Change a text file by replacing exact text. Each oldText stands once in the file as it is now; changes to the same or nearby lines go in one edit.${fence}`,
	};
}

/** How every file call of a room runs: with the folders it may open now, waiting for the boxed commands on them. */
function fileCalls(policy: PersistentRoomCapabilityPolicy, options: PersistentRoomWorkspaceToolsOptions | undefined) {
	const box = options?.box;
	// A call waits for every boxed command on the folders its fence may open, and holds them to its end.
	// A read of whether the room asks nothing that throws reads as no.
	const free = (): boolean => {
		try {
			return options?.asksNothing?.() === true;
		} catch {
			return false;
		}
	};
	// A room that asks nothing shows no card, and asking again there gives the same refusal.
	const readOnlyNext = (): ReadOnlyNext => (free() ? "tell" : options?.asks?.() === true ? "ask" : "ask-later");
	const waited = async <T>(signal: AbortSignal | undefined, stopped: string, call: (answer: AnswerFolders | undefined, reach: Reach) => Promise<T>): Promise<T> => {
		const answer = options?.answer?.();
		const wait = options?.folderWait;
		const temp = box?.ownTemp() ?? options?.commandsTemp?.();
		if (!wait) return call(answer, { free: free(), freeSpace: options?.freeSpace, temp });
		let folders = namedFolders(policy, answer);
		for (;;) {
			const holding = folders;
			const held: Held = (folder) => holding.some((each) => wait.inside(folder, each));
			const ran = await wait.hold<{ result: T } | { more: string[] }>("file", holding, signal, async () => {
				const now = namedFolders(policy, answer);
				// A folder given while it waited is held too before the fence looks.
				if (!now.every(held)) return { more: now };
				try {
					return { result: await call(answer, { held, free: free(), freeSpace: options?.freeSpace, temp }) };
				} catch (error) {
					// A path beyond the room's folders is held like any other before it opens.
					if (error instanceof BeyondNotHeld) return { more: [...now, error.real] };
					throw error;
				}
			}, () => new RoomFilesError("aborted", stopped));
			if ("result" in ran) return ran.result;
			folders = [...new Set([...holding, ...ran.more])];
		}
	};
	return { waited, readOnlyNext };
}

/**
 * Every room's six file tools, Full access and Bounded alike: each call stops
 * at the room's fence (room-files.ts) as it stands at that call. A room whose
 * folder moved still gets its tools, and each call says so.
 */
export function createPersistentRoomWorkspaceTools(policy: PersistentRoomCapabilityPolicy, options?: PersistentRoomWorkspaceToolsOptions): Array<ToolDefinition<any, any>> {
	const box = options?.box;
	const selectedToolNames = new Set(persistentRoomWorkspaceToolNamesForPolicy(policy));
	if (!isPersistentRoomWorkspaceToolBundleEnabled(policy) || policy.roots.length < 1) return [];
	box?.serveFiles();
	const words = toolWords(roomFilesAreTheFolder());
	const { waited, readOnlyNext } = fileCalls(policy, options);
	const lsTool: ToolDefinition<typeof workspaceLsSchema, Record<string, unknown> | undefined> = {
		name: "ls",
		label: "ls",
		description: words.ls,
		promptSnippet: "List the files and folders in a folder this room can open",
		parameters: words.schemas.ls,
		execute: async (_toolCallId, params, signal) => waited(signal, TOOL_STOPPED, (answer, reach) => executeWorkspaceLs(policy, params, box, signal, answer, reach)),
	};
	const findTool: ToolDefinition<typeof workspaceFindSchema, Record<string, unknown> | undefined> = {
		name: "find",
		label: "find",
		description: words.find,
		promptSnippet: "Find files by name in the folders this room can open",
		parameters: words.schemas.find,
		execute: async (_toolCallId, params, signal) => waited(signal, SEARCH_STOPPED, (answer, reach) => executeWorkspaceFind(policy, params, box, signal, answer, reach)),
	};
	const readTool: ToolDefinition<typeof workspaceReadSchema, Record<string, unknown> | undefined> = {
		name: "read",
		label: "read",
		description: words.read,
		promptSnippet: "Read files (text, images, pdf/docx/pptx extraction, .xlsx previews) in the folders this room can open",
		parameters: words.schemas.read,
		execute: async (_toolCallId, params, signal, _onUpdate, ctx) => waited(signal, TOOL_STOPPED, async (answer, reach) => {
			// Looked at before the read: a change while it runs counts as one after it.
			const version = versionAt(roomFence(policy, box, answer, reach), params.path);
			return withVersion(await executeWorkspaceRead(policy, { ...params, maxBytes: readBytesFor(ctx?.model) }, box, signal, answer, reach), version);
		}),
	};
	const grepTool: ToolDefinition<typeof workspaceGrepSchema, Record<string, unknown> | undefined> = {
		name: "grep",
		label: "grep",
		description: words.grep,
		promptSnippet: "Search file contents in the folders this room can open",
		parameters: words.schemas.grep,
		execute: async (_toolCallId, params, signal) => waited(signal, SEARCH_STOPPED, (answer, reach) => executeWorkspaceGrep(policy, params, box, signal, answer, reach)),
	};
	const writeTool: ToolDefinition<typeof workspaceWriteSchema, Record<string, unknown> | undefined> = {
		name: "write",
		label: "write",
		description: words.write,
		promptSnippet: "Create or explicitly overwrite files in the folders this room can change",
		parameters: words.schemas.write,
		// A read beside it would start before the file is there, so a message with a write runs its calls in the model's order.
		executionMode: "sequential",
		execute: async (_toolCallId, params, signal, _onUpdate, ctx) => sayingWhatNext(() => waited(signal, CHANGE_STOPPED, async (answer, reach) => withVersion(await executeWorkspaceWrite(policy, params, box, signal, answer, reach, renameMeant(ctx?.sessionManager?.getBranch?.() ?? [], String(params.path ?? ""))), versionAt(roomFence(policy, box, answer, reach), params.path))), readOnlyNext),
	};
	const editTool: ToolDefinition<typeof workspaceEditSchema, Record<string, unknown> | undefined> = {
		name: "edit",
		label: "edit",
		description: words.edit,
		promptSnippet: "Edit files by exact text replacement in the folders this room can change",
		parameters: words.schemas.edit,
		// As the write: a read beside it would see the file before the edit.
		executionMode: "sequential",
		execute: async (_toolCallId, params, signal) => sayingWhatNext(() => waited(signal, CHANGE_STOPPED, async (answer, reach) => withVersion(await executeWorkspaceEdit(policy, params, box, signal, answer, reach), versionAt(roomFence(policy, box, answer, reach), params.path))), readOnlyNext),
	};
	return [lsTool, findTool, grepTool, readTool, writeTool, editTool].filter((tool) => selectedToolNames.has(String(tool.name)));
}

/** search_file's look into the room's folder, by the room's own grep and so with its rights and waits; none where the room has no folder to search. */
export function folderSearchOf(tools: ReadonlyArray<ToolDefinition<any, any>>): ((words: string, limit: number, signal: AbortSignal | undefined) => Promise<TextToolResult>) | undefined {
	const grep = tools.find((tool) => tool.name === "grep");
	if (!grep || roomFilesAreTheFolder()) return undefined;
	return (words, limit, signal) => grep.execute("search-file", { words, limit }, signal, undefined, undefined as any) as Promise<TextToolResult>;
}
