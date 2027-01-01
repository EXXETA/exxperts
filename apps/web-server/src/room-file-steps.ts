import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { foldFiles } from "./folded-files.js";
import { whereItIsNow } from "./own-folder-names.js";
import { type KeptChange, keepRemoved, stepsFolder } from "./room-file-versions.js";
import type { FileDid, FileStep, StepFile } from "./room-folder-shapes.js";

/**
 * What each step of a room did to the files of its folders, for the list of all changes of an answer and the way back
 * (room-file-undo.ts). The step's result carries the record's id and the names; where the files' earlier bytes lie, and
 * what tells a later change, stays here. Kept beside the versions (room-file-versions.ts), as long as they are.
 */

const KEPT_MS = 30 * 24 * 60 * 60 * 1000;
/** Files one step's record holds, and how many of them its result names: a result is sent and kept with the chat. */
const MOST_FILES = 500;
const MOST_NAMED = 100;
/** Steps of one answer that are read together. */
export const MOST_STEPS = 400;

/** A file as it stood: its size and time, the id of a version kept of it, or the name of the deleted file that holds it. An empty id: there was one, and it is gone. `joined`: by then the name led to a file that has another name too, as after `cp --link`. */
export interface Stood { size: number; saved: number; id?: string; token?: string; joined?: true }

/** `path` and `from` are real paths; `shown` and `fromShown` what the page is told. */
export interface KeptFile extends StepFile {
	shown: string;
	fromShown?: string;
	was?: Stood;
	now?: Stood;
}

/** Folders a step made and took away, by their paths. */
export interface FoldersTouched { made: string[]; gone: string[] }

interface Record { schemaVersion: 1; at: number; files: KeptFile[]; folders?: FoldersTouched; more?: number }

const STEP_ID = /^[0-9a-z]{8,9}-[0-9a-f]{12}$/;

/** Rooms whose old records were cleared away since the start. */
const cleared = new Map<string, number>();
const CLEARED_FOR_MS = 60 * 60 * 1000;

function clearOld(folder: string, now: number): void {
	if (now - (cleared.get(folder) ?? -Infinity) < CLEARED_FOR_MS) return;
	cleared.set(folder, now);
	for (const name of fs.readdirSync(folder)) if (now - Number.parseInt(name, 36) >= KEPT_MS) fs.rmSync(path.join(folder, name), { force: true });
}

/** The files as the page is told them. */
export const asTold = ({ path: _path, from: _from, shown, fromShown, was: _was, now: _now, ...file }: KeptFile): StepFile => ({ ...file, path: shown, ...(fromShown === undefined ? {} : { from: fromShown }) });

/** Notes a step. Never fails the step: without a record there is no way back from the list. */
export function noteStep(roomId: string, files: readonly KeptFile[], folders: FoldersTouched = { made: [], gone: [] }, now: number = Date.now()): FileStep | null {
	try {
		const place = stepsFolder(roomId);
		if (!place || files.length === 0) return null;
		fs.mkdirSync(place, { recursive: true, mode: 0o700 });
		clearOld(place, now);
		const id = `${now.toString(36)}-${crypto.randomBytes(6).toString("hex")}`, more = files.length - MOST_FILES;
		const record: Record = { schemaVersion: 1, at: now, files: files.slice(0, MOST_FILES), ...(folders.made.length + folders.gone.length ? { folders: { made: folders.made.slice(0, MOST_FILES), gone: folders.gone.slice(0, MOST_FILES) } } : {}), ...(more > 0 ? { more } : {}) };
		writeFileAtomic(path.join(place, `${id}.json`), JSON.stringify(record), { mode: 0o600 });
		return { id, files: files.slice(0, MOST_NAMED).map(asTold), ...(files.length > MOST_NAMED ? { more: files.length - MOST_NAMED } : {}) };
	} catch {
		return null;
	}
}

/** Files a room made lately, by their real paths: thrown away again they are its own drafts, so no list of deleted files names them. */
const DRAFT_MS = 60 * 60 * 1000;
const MOST_DRAFTS = 5_000;
const madeLately = new Map<string, number>();
export function noteMade(file: string, now: number): void {
	madeLately.delete(file);
	madeLately.set(file, now);
	if (madeLately.size > MOST_DRAFTS) madeLately.delete(madeLately.keys().next().value!);
}
export const isDraft = (file: string, now: number): boolean => now - (madeLately.get(file) ?? -Infinity) < DRAFT_MS;

/** Notes one file a tool of the room's wrote, as it stands now. What it replaced waits among the deleted files where it is too large for a version. */
export async function noteChange(roomId: string, file: { real: string; shown: string }, { existed, before, kept, whole = null }: { existed: boolean; before: { bytes: Buffer; at: number } | null; kept: KeptChange | null; whole?: Stood | null }): Promise<FileStep | null> {
	try {
		const now = fs.lstatSync(file.real), was = before ? { size: before.bytes.length, saved: before.at } : whole;
		const [token] = before && !kept ? await keepRemoved(roomId, [{ path: file.real, size: before.bytes.length, saved: before.at, bytes: before.bytes, hidden: true }]) : [null];
		const did: FileDid = existed ? "changed" : "new";
		if (did === "new") noteMade(file.real, Date.now());
		return noteStep(roomId, [{
			path: file.real, shown: file.shown, did, ...(kept?.lines ? { lines: kept.lines } : {}),
			...(existed ? { was: { ...(was ?? { size: 0, saved: 0 }), ...(kept?.was ? { id: kept.was } : {}), ...(token ? { token } : {}) } } : {}),
			now: { size: now.size, saved: now.mtimeMs, ...(kept ? { id: kept.version } : {}) },
		}]);
	} catch {
		return null;
	}
}

/** Notes files the app put into the room's folder, by their real paths. */
export function noteMadeFiles(roomId: string, places: readonly string[]): FileStep | null {
	return noteStep(roomId, places.flatMap((place): KeptFile[] => {
		const now = fs.lstatSync(place, { throwIfNoEntry: false });
		return now?.isFile() ? [{ path: place, shown: place, did: "new", now: { size: now.size, saved: now.mtimeMs } }] : [];
	}));
}

/** A step's record, with its files where they are now: the room's own folder may have another name since. */
function readRecord(roomId: string, file: string): Record {
	const record = JSON.parse(fs.readFileSync(file, "utf-8")) as Record;
	if (record?.schemaVersion !== 1 || !Array.isArray(record.files)) throw new Error("no record of a step");
	const isNow = whereItIsNow(roomId), now = (place: string) => isNow(place, record.at);
	const files = record.files.map((each): KeptFile => ({ ...each, path: now(each.path), shown: now(each.shown), ...(each.from === undefined ? {} : { from: now(each.from) }), ...(each.fromShown === undefined ? {} : { fromShown: now(each.fromShown) }) }));
	return { ...record, files, ...(record.folders ? { folders: { made: record.folders.made.map(now), gone: record.folders.gone.map(now) } } : {}) };
}

/** The steps' files told as one change each. `past`: a step isn't kept any more. */
export function filesOfSteps(roomId: string, ids: readonly string[]): { files: KeptFile[]; folders: FoldersTouched; more: number; past: boolean } {
	const place = stepsFolder(roomId), records: Record[] = [];
	const asked = [...new Set(ids)].slice(0, MOST_STEPS);
	for (const id of asked) {
		if (!place || !STEP_ID.test(id)) continue;
		try {
			records.push(readRecord(roomId, path.join(place, `${id}.json`)));
		} catch { /* gone, or never one of this room's */ }
	}
	// A folder made and taken away again was never there, one taken away and made again always was.
	const made = new Set<string>(), gone = new Set<string>();
	for (const { folders } of records) {
		for (const place of folders?.made ?? []) if (!gone.delete(place)) made.add(place);
		for (const place of folders?.gone ?? []) if (!made.delete(place)) gone.add(place);
	}
	return { files: foldFiles(records.map((record) => record.files)), folders: { made: [...made], gone: [...gone] }, more: records.reduce((sum, record) => sum + (record.more ?? 0), 0), past: records.length < asked.length };
}

/** The person deleted these files for good, with these versions of them: what the steps say of one keeps its name, and nothing that tells its words. */
export function forgetInSteps(roomId: string, files: ReadonlySet<string>, versions: ReadonlySet<string>): void {
	const place = stepsFolder(roomId);
	if (!place || !fs.existsSync(place)) return;
	for (const name of fs.readdirSync(place)) {
		try {
			const record = readRecord(roomId, path.join(place, name));
			let found = false;
			for (const each of record.files) for (const stood of [each.was, each.now]) if (stood && (files.has(each.path) || files.has(each.from ?? "") || versions.has(stood.id ?? ""))) {
				found = true;
				Object.assign(stood, { id: "", token: undefined });
			}
			if (found) writeFileAtomic(path.join(place, name), JSON.stringify(record), { mode: 0o600 });
		} catch { /* one that can't be read tells nothing either */ }
	}
}

/** What a command that failed did before it did, for its result: the error alone can't carry it. */
const ofFailed = new Map<string, FileStep>();
export function noteFailedStep(toolCallId: string, step: FileStep): void {
	ofFailed.set(toolCallId, step);
	if (ofFailed.size > 100) ofFailed.delete(ofFailed.keys().next().value!);
}
export function failedStep(toolCallId: string): { fileStep?: FileStep } {
	const step = ofFailed.get(toolCallId);
	ofFailed.delete(toolCallId);
	return step ? { fileStep: step } : {};
}
