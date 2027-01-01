/**
 * What the finder knows of a room's files and finished reports: their names, and the words of those that are text.
 *
 * Files are the ones added in the chat or made for it, and the ones in the room's folder, which is looked through only
 * for a page at this computer, by the same fence and levels as the Files panel. A folder may hold a whole disk, so
 * looking and reading keep to a small fixed budget, the newest first: what lies beyond it is in the panel. A search never
 * waits long for it (readFindFiles); what isn't read yet is found on the next letter.
 */
import fs from "node:fs";
import path from "node:path";
import { onlyOnline } from "./command-loss.js";
import { FIND_SEARCHED_CHARS } from "./find-view.js";
import { persistentRoomShelfDirPath, listShelfFiles } from "./persistent-room-shelf.js";
import { type PersistentRoomCapabilityPolicy, readPersistentRoomDefaultCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { folderFileToRead, listRoomFolderLevel, readRoomFolderFile, roomFolderPlaces } from "./room-folder-files.js";
import type { FolderEntry } from "./room-folder-shapes.js";
import { listRoomJobs } from "./room-jobs/jobs-store.js";

export interface FindFile {
	is: "file" | "report";
	name: string;
	/** A file of the room's folder, by its path from there. */
	path?: string;
	jobId?: string;
	/** Its words, where they are text and within the budget. */
	words: string;
	at: number | null;
}

const LEVELS = 3;
const FOLDERS = 40;
const FILES = 400;
/** Files read for their words, and the most of one: a longer one is found by its name. */
const READ_FILES = 60;
const READ_BYTES = 200_000;
/** How long a room's folder counts as looked through. */
const FRESH_MS = 8_000;
/** The most a search waits for folders not looked through yet. */
const WAIT_MS = 250;
const TEXT = new Set([".md", ".markdown", ".txt", ".csv", ".tsv", ".log", ".json"]);
const PASSED_OVER = new Set(["node_modules", "__pycache__", "venv"]);

const isText = (name: string): boolean => TEXT.has(path.extname(name).toLowerCase());

interface Read { stamp: string; words: string }
interface Looked { at: number; files: FindFile[]; read: Map<string, Read> }
const folders = new Map<string, Looked>();
const shelves = new Map<string, Map<string, Read>>();
const looking = new Map<string, Promise<void>>();

function shelfFilesOf(roomId: string): FindFile[] {
	const before = shelves.get(roomId), read = new Map<string, Read>();
	let left = READ_FILES;
	const files = listShelfFiles(roomId).slice(0, FILES).map((file): FindFile => {
		let words = "";
		if (isText(file.name) && file.bytes <= READ_BYTES && left > 0) {
			left -= 1;
			const stamp = `${file.mtimeMs}:${file.bytes}`, known = before?.get(file.name);
			try {
				words = known?.stamp === stamp ? known.words : fs.readFileSync(path.join(persistentRoomShelfDirPath(roomId), file.name), "utf8").slice(0, FIND_SEARCHED_CHARS);
				read.set(file.name, { stamp, words });
			} catch { /* gone meanwhile: found by its name until the next look */ }
		}
		return { is: "file", name: file.name, words, at: file.mtimeMs };
	});
	shelves.set(roomId, read);
	return files;
}

const reportsOf = (roomId: string): FindFile[] => listRoomJobs(roomId).flatMap((job): FindFile[] => (job.result && !job.held ? [{ is: "report", name: job.name, jobId: job.id, words: job.result.slice(0, FIND_SEARCHED_CHARS), at: job.endedAt ?? job.createdAt }] : []));

/** A folder file's words. One a cloud drive keeps only online is found by its name: a search downloads nothing. */
async function wordsOf(policy: PersistentRoomCapabilityPolicy, file: string): Promise<string | null> {
	if (onlyOnline(folderFileToRead(policy, file).stat)) return null;
	return (await readRoomFolderFile(policy, file)).bytes.toString("utf8").slice(0, FIND_SEARCHED_CHARS);
}

async function look(roomId: string): Promise<void> {
	const before = folders.get(roomId)?.read;
	const read = new Map<string, Read>(), found: FolderEntry[] = [];
	const policy = readPersistentRoomDefaultCapabilityPolicy(roomId);
	const place = policy ? roomFolderPlaces(policy).room : undefined;
	if (policy && place?.state === "open") {
		let level = [place.path], looked = 0;
		for (let depth = 0; depth < LEVELS && level.length > 0 && found.length < FILES; depth += 1) {
			const below: string[] = [];
			for (const folder of level) {
				if (looked >= FOLDERS || found.length >= FILES) break;
				looked += 1;
				const { entries } = await listRoomFolderLevel(policy, folder).catch(() => ({ entries: [] as FolderEntry[] }));
				for (const entry of entries) {
					if (entry.name.startsWith(".") || PASSED_OVER.has(entry.name)) continue;
					if (entry.kind === "folder") below.push(entry.path);
					else if (found.length < FILES) found.push(entry);
				}
			}
			level = below;
		}
		const newest = found.filter((file) => isText(file.name) && (file.bytes ?? Infinity) <= READ_BYTES).sort((a, b) => (b.changedMs ?? 0) - (a.changedMs ?? 0)).slice(0, READ_FILES);
		for (const file of newest) {
			const stamp = `${file.changedMs}:${file.bytes}`, known = before?.get(file.path);
			const words = known?.stamp === stamp ? known.words : await wordsOf(policy, file.path).catch(() => null);
			if (words !== null) read.set(file.path, { stamp, words });
		}
	}
	const root = place?.state === "open" ? place.path : "";
	folders.set(roomId, { at: Date.now(), read, files: found.map((file) => ({ is: "file", name: file.name, path: path.relative(root, file.path).split(path.sep).join("/"), words: read.get(file.path)?.words ?? "", at: file.changedMs ?? null })) });
}

/** Looks through the rooms' folders where the last look is over, and waits for it only a moment: the rest goes on behind the answer. */
export async function readFindFiles(roomIds: readonly string[]): Promise<void> {
	const due = roomIds.filter((id) => Date.now() - (folders.get(id)?.at ?? 0) > FRESH_MS);
	const all = Promise.all(due.map((id) => {
		const going = looking.get(id) ?? look(id).catch(() => {}).finally(() => looking.delete(id));
		looking.set(id, going);
		return going;
	}));
	let timer: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([all, new Promise((resolve) => { timer = setTimeout(resolve, WAIT_MS); })]);
	clearTimeout(timer);
}

/** A room's reports and files, for a search. `folder`: the page is at this computer, where a folder's files open. */
export function findFilesOf(roomId: string, folder: boolean): FindFile[] {
	const shelf = shelfFilesOf(roomId), inFolder = folder ? folders.get(roomId)?.files ?? [] : [];
	return [...reportsOf(roomId), ...shelf, ...inFolder];
}
