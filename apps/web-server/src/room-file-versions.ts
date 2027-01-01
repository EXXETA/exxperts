import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { countLines } from "./line-changes.js";
import { whereItIsNow } from "./own-folder-names.js";
import { persistentAgentRootPath } from "./persistent-room-workspace-policy.js";
import { PLAIN_TEXT_PREVIEW_EXTENSIONS } from "./plain-text-preview.js";
import type { ChangedLines, KeptVersion } from "./room-folder-shapes.js";
import { isSharedServer } from "./server-hooks.js";

/**
 * The earlier versions of the files a room changed in its folders, so the person can see what changed and go back. A
 * version is kept when the room writes a file, with the one that was there before: never for a file only the person
 * touched. They lie in the room's own data, which its commands and file tools can't open, and go with the room.
 *
 * Kept by the file's real path. A file moved outside the app starts again; one renamed in it takes its versions along.
 * What is kept under a name the room's own folder had before is read as under the one it has (own-folder-names.ts).
 */

/** A larger file is changed as before, without a version. */
export const VERSION_MAX_BYTES = 10 * 1024 * 1024;
const VERSIONS_PER_FILE = 100;
const ROOM_MAX_BYTES = 1024 * 1024 * 1024;
const KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/** What a room deleted has its 30 days whatever its size: only on a disk with less free than this the oldest goes sooner. */
const DISK_FULL_BYTES = 512 * 1024 * 1024;

/**
 * A deleted file, for the way back: `at` is when it went. `by`: a command of the room's deleted it. `hidden`: kept for
 * undo alone and in no list, as a large file's version from before a change, or what the room made itself a moment ago.
 * `saved`: when it was last saved. `mode`, `marked`: what only its bytes don't tell, where those were all that was kept.
 * `files`: it is a folder, with this many files that went, as they lay in it.
 */
interface Deleted { token: string; path: string; bytes: number; at: number; by?: "room"; hidden?: true; saved?: number; mode?: number; marked?: false; files?: number }
interface Index { schemaVersion: 1; files: Record<string, KeptVersion[]>; deleted: Deleted[] }

/**
 * An earlier file by the same name has its versions beside those of the file that has the name now: under the path, this and a
 * number of its own. No list shows them, but the way back of the answer that took it away leads to them, for as long as versions stay.
 */
const EARLIER = "\0";
const pathOf = (key: string): string => key.split(EARLIER, 1)[0]!;

/** Another file gets this name: what is kept under it was the one's before. Gives what it is kept under now. */
function setAside({ files }: Index, file: string): string | undefined {
	const aside = files[file] && `${file}${EARLIER}${crypto.randomBytes(6).toString("hex")}`;
	if (aside) files[aside] = files[file]!;
	delete files[file];
	return aside;
}

const roomDir = (roomId: string): string => persistentAgentRootPath(roomId);
const versionsDir = (roomId: string): string => path.join(roomDir(roomId), "runtime", "file-versions");
const bytesOf = (roomId: string, id: string): string => path.join(versionsDir(roomId), "bytes", id);
const idOf = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex");
const VERSION_ID = /^[0-9a-f]{64}$/;
/** What deletedPlace names a deleted file by. Anything else is no name of ours, and as a part of a path it could lead out of this room's folder. */
const DELETED_TOKEN = /^[0-9a-f]{24}$/;
export const namesDeleted = (token: string): boolean => DELETED_TOKEN.test(token);

/** A damaged index is put aside under this start of a name, so the versions it named stay on the disk for their 30 days. */
const DAMAGED = "index.damaged-";
const indexFile = (roomId: string): string => path.join(versionsDir(roomId), "index.json");

/**
 * What is kept in this room. None yet is an answer; an index that can't be read just now is not: it throws, because the
 * next save clears away every version its index doesn't name, and a list read as empty would cost them all.
 */
function readIndex(roomId: string): Index {
	const index = readList(roomId), known = new Set(index.deleted.map(({ token }) => token)), found: Deleted[] = [];
	for (const token of tokensIn(roomId)) if (!known.has(token)) found.push(...notedIn(roomId, token));
	if (found.length > 0) index.deleted = [...index.deleted, ...found].sort((a, b) => a.at - b.at);
	return inItsFolder(roomId, index);
}

function inItsFolder(roomId: string, index: Index): Index {
	const isNow = whereItIsNow(roomId);
	index.deleted = index.deleted.map((each) => ({ ...each, path: isNow(each.path, each.at) }));
	for (const [file, versions] of Object.entries(index.files)) {
		const last = versions.at(-1), place = last ? isNow(file, since(last)) : file;
		if (place === file) continue;
		delete index.files[file];
		// Noted under the old name while the folder got the new one: both are of one file.
		index.files[place] = [...(index.files[place] ?? []), ...versions].sort((a, b) => since(a) - since(b)).filter(({ id }, at, all) => id !== all[at - 1]?.id);
	}
	return index;
}

const deletedDir = (roomId: string, ...at: string[]): string => path.join(versionsDir(roomId), "deleted", ...at);
/** Beside each deleted file lies what the index says of it: one that never got into the index, or whose index was damaged, is still found. */
const NOTE = "note.json";
const missing = (error: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

function tokensIn(roomId: string): string[] {
	try {
		return fs.readdirSync(deletedDir(roomId));
	} catch (error) {
		if (missing(error)) return [];
		throw error;
	}
}

function notedIn(roomId: string, token: string): Deleted[] {
	let text: string;
	try {
		text = fs.readFileSync(deletedDir(roomId, token, NOTE), "utf-8");
	} catch (error) {
		if (missing(error)) return [];
		throw error;
	}
	try {
		const noted = JSON.parse(text) as Deleted;
		return noted?.token === token && typeof noted.path === "string" && typeof noted.at === "number" && typeof noted.bytes === "number" && waits(roomId, noted) ? [noted] : [];
	} catch {
		return [];
	}
}

/** The deleted file itself; one put back a moment ago may still be in the index. */
const waits = (roomId: string, { token }: { token: string }): boolean => fs.existsSync(deletedDir(roomId, token, "file"));

function readList(roomId: string): Index {
	const none: Index = { schemaVersion: 1, files: Object.create(null), deleted: [] };
	let text: string;
	try {
		text = fs.readFileSync(indexFile(roomId), "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return none;
		throw error;
	}
	try {
		const read = JSON.parse(text) as Index;
		// A list by path from disk: no path of it may be read as a property every object has, and no name in it may lead out of the folder.
		if (read?.schemaVersion === 1 && read.files && typeof read.files === "object") {
			const files: Index["files"] = Object.create(null);
			for (const [file, versions] of Object.entries(read.files)) files[file] = versions.filter((each) => VERSION_ID.test(each.id));
			return { schemaVersion: 1, files, deleted: Array.isArray(read.deleted) ? read.deleted.filter((each) => namesDeleted(each?.token)) : [] };
		}
	} catch { /* damaged */ }
	fs.renameSync(indexFile(roomId), path.join(versionsDir(roomId), `${DAMAGED}${Date.now()}.json`));
	return none;
}

const damagedAside = (roomId: string): string[] => fs.readdirSync(versionsDir(roomId)).filter((name) => name.startsWith(DAMAGED));
const pastDays = (damaged: string, now: number): boolean => !(now - Number.parseInt(damaged.slice(DAMAGED.length), 10) < KEPT_MS);
/** Whether a damaged index lies aside whose versions may still be wanted; one older than they are kept goes. */
function damagedLiesAside(roomId: string, now: number): boolean {
	const aside = damagedAside(roomId), old = aside.filter((name) => pastDays(name, now));
	for (const name of old) fs.rmSync(path.join(versionsDir(roomId), name), { force: true });
	return aside.length > old.length;
}

/** From when a version's days count: not from when the file was saved so, or the first change of a file from last year would drop the very version it replaced. */
const since = (version: KeptVersion): number => version.keptAt ?? version.at;

/** Drops the oldest versions until the room's take no more than their limit: first those the room left, then what the person had saved, and the last one of a file that has its name still only once no file has more than one. */
function dropPastLimit(index: Index): void {
	const users = new Map<string, number>();
	let used = 0;
	for (const { id, bytes } of Object.values(index.files).flat()) {
		if (!users.has(id)) used += bytes;
		users.set(id, (users.get(id) ?? 0) + 1);
	}
	const drop = ({ id, bytes }: KeptVersion): void => {
		users.set(id, users.get(id)! - 1);
		if (users.get(id) === 0) used -= bytes;
	};
	for (const which of ["room's", "older", "last"] as const) {
		if (used <= ROOM_MAX_BYTES) return;
		const oldest = Object.entries(index.files).flatMap(([file, versions]) => (which === "last" || pathOf(file) !== file ? versions : versions.slice(0, -1)).filter(({ by }) => which !== "room's" || by !== "person").map((version) => ({ file, version }))).sort((a, b) => since(a.version) - since(b.version));
		for (const { file, version } of oldest) {
			if (used <= ROOM_MAX_BYTES) return;
			const versions = index.files[file]!;
			versions.splice(versions.indexOf(version), 1);
			if (versions.length === 0) delete index.files[file];
			drop(version);
		}
	}
}

/** Takes out of the index what is past its days. */
function dropPastDays(index: Index, now: number): void {
	for (const [file, versions] of Object.entries(index.files)) {
		// The newest stays while the file is still changed now and then, so its next change has something to go back to.
		const kept = newestOf(versions).filter((version, at, all) => at === all.length - 1 || now - since(version) < KEPT_MS);
		if (kept.length === 0 || now - since(kept.at(-1)!) >= KEPT_MS) delete index.files[file];
		else index.files[file] = kept;
	}
	index.deleted = index.deleted.filter((each) => now - each.at < KEPT_MS);
}

/** When the last look found something past its days. */
const SEEN_PAST = "past-days";
/** Between two looks at the same room: a clock that was wrong is mostly set right by then. */
const LOOK_AGAIN_MS = 20 * 60 * 60 * 1000;

/** How much an index names. */
const namedIn = ({ files, deleted }: Index): number => deleted.length + Object.values(files).flat().length;
/** The index without what was past its days at this time. */
function asOf(index: Index, time: number): Index {
	const left: Index = { ...index, files: Object.assign(Object.create(null), index.files) };
	dropPastDays(left, time);
	return left;
}

/**
 * As of when what is past its days may go. A clock that jumped ahead would make everything look old, so nothing goes the first
 * time it does: only what was past its days at a look the day before already. -Infinity where nothing may go yet.
 */
function surelyPast(roomId: string, index: Index, now: number): number {
	const mark = path.join(versionsDir(roomId), SEEN_PAST);
	// What goes for being one too many is no matter of days.
	if (namedIn(asOf(index, now)) === namedIn(asOf(index, -Infinity)) && !damagedAside(roomId).some((name) => pastDays(name, now))) {
		fs.rmSync(mark, { force: true });
		return -Infinity;
	}
	const seen = fs.existsSync(mark) ? Number.parseInt(fs.readFileSync(mark, "utf-8"), 10) : Number.NaN;
	if (now >= seen && now - seen < LOOK_AGAIN_MS) return -Infinity;
	writeFileAtomic(mark, String(now), { mode: 0o600 });
	return now >= seen ? seen : -Infinity;
}

/** Drops what is too old or too much, the oldest first, then the bytes nothing names any more. */
function writeIndex(roomId: string, index: Index, now: number): void {
	const deleted = index.deleted, past = surelyPast(roomId, index, now);
	dropPastDays(index, past);
	let short = index.deleted.some((each) => each.by === "room") ? DISK_FULL_BYTES - freeOn(versionsDir(roomId)) : 0;
	if (short > 0) index.deleted = index.deleted.filter((each) => short <= 0 || each.by !== "room" || now - each.at < JUST_NOW_MS || (short -= each.bytes, false));
	dropPastLimit(index);
	writeFileAtomic(indexFile(roomId), `${JSON.stringify(index)}\n`, { mode: 0o600 });
	const held = new Set(index.deleted.map((each) => each.token));
	for (const { token } of deleted) if (!held.has(token)) fs.rmSync(deletedDir(roomId, token), { recursive: true, force: true });
	if (damagedLiesAside(roomId, past)) return;
	const still = new Set(Object.values(index.files).flat().map((version) => version.id));
	const folder = path.join(versionsDir(roomId), "bytes");
	for (const name of fs.readdirSync(folder)) if (!still.has(name)) fs.rmSync(path.join(folder, name), { force: true });
	for (const token of tokensIn(roomId)) if (!held.has(token)) fs.rmSync(deletedDir(roomId, token), { recursive: true, force: true });
}

/**
 * The same for a room nothing changes any more, where no save would ever do it. It takes away only what the index names and is
 * past its days (surelyPast). Not while a command holds files here. Throws where the list can't be read. True where a deleted file went.
 */
export async function clearPastDays(roomId: string, now: number = Date.now()): Promise<boolean> {
	if (!keepsVersions(roomId) || !fs.existsSync(indexFile(roomId)) || heldIn(roomId).some(({ by }) => by === "now")) return false;
	const index = readIndex(roomId), named = ({ files, deleted }: Index) => ({ tokens: deleted.map(({ token }) => token), ids: new Set(Object.values(files).flat().map(({ id }) => id)) });
	const left = asOf(index, surelyPast(roomId, index, now)), before = named(index), still = named(left);
	if (namedIn(left) === namedIn(index)) return false;
	writeFileAtomic(indexFile(roomId), `${JSON.stringify(left)}\n`, { mode: 0o600 });
	// A list that was damaged may name the same bytes.
	if (!fs.readdirSync(versionsDir(roomId)).some((name) => name.startsWith(DAMAGED))) for (const id of before.ids) if (!still.ids.has(id)) fs.rmSync(bytesOf(roomId, id), { force: true });
	// A deleted folder may hold very many files: they go beside the server's other work.
	const gone = before.tokens.filter((token) => !still.tokens.includes(token));
	for (const token of gone) await fs.promises.rm(deletedDir(roomId, token), { recursive: true, force: true });
	return gone.length > 0;
}

/** Past the most a file has, what the person had saved stays before what the room left between. */
function newestOf(versions: KeptVersion[]): KeptVersion[] {
	let over = versions.length - VERSIONS_PER_FILE;
	const kept = over > 0 ? versions.filter(({ by }, at) => over <= 0 || by === "person" || at === versions.length - 1 || (over -= 1, false)) : versions;
	return kept.slice(-VERSIONS_PER_FILE);
}

/** What the last answers took away stays even then. */
const JUST_NOW_MS = 24 * 60 * 60 * 1000;
function freeOn(folder: string): number {
	try {
		const disk = fs.statfsSync(folder);
		return disk.bavail * disk.bsize;
	} catch {
		return Infinity;
	}
}

/** Whether this room keeps versions: not on a shared server, nor for a room that is gone. */
export const keepsVersions = (roomId: string): boolean => !isSharedServer() && fs.existsSync(roomDir(roomId));

function addTo(roomId: string, index: Index, file: string, bytes: Buffer, by: KeptVersion["by"], at: number, now: number): string {
	const id = idOf(bytes);
	const versions = (index.files[file] ??= []);
	const last = versions.at(-1);
	if (last?.id === id) {
		// What the room left months ago is only now replaced.
		last.keptAt = now;
		return id;
	}
	const place = bytesOf(roomId, id);
	fs.mkdirSync(path.dirname(place), { recursive: true, mode: 0o700 });
	if (!fs.existsSync(place)) writeFileAtomic(place, bytes, { mode: 0o600 });
	versions.push({ id, at, keptAt: now, bytes: bytes.length, by });
	return id;
}

/** Whether the file's text can be compared line by line as it is. */
export const comparesAsText = (file: string): boolean => {
	const kind = path.extname(file).toLowerCase();
	return kind === ".md" || kind === ".html" || kind === ".htm" || PLAIN_TEXT_PREVIEW_EXTENSIONS.has(kind);
};

/** What the page is told of a change the room made: the version it left, and how many lines it changed. */
export interface KeptChange { version: string; /** The one it replaced. */ was?: string; lines?: ChangedLines }

/** One file a room changed. `before`: the bytes that were there with when they were last saved; null for a file the change made. `joined`: see KeptVersion. */
export interface FileChange {
	path: string;
	joined?: boolean;
	before: { bytes: Buffer; at: number } | null;
	after: Buffer;
}

const tooLarge = ({ before, after }: FileChange): boolean => after.length > VERSION_MAX_BYTES || (before !== null && before.bytes.length > VERSION_MAX_BYTES);

/** Notes the changes of one step in one save. Never fails the change: without room on the disk there is no version. */
function noteChanges(roomId: string, changes: readonly FileChange[], now: number): (KeptChange | null)[] {
	try {
		if (!keepsVersions(roomId) || changes.every(tooLarge)) return changes.map(() => null);
		const index = readIndex(roomId);
		const versions = changes.map((change) => {
			if (tooLarge(change)) return null;
			const { path: file, before, after, joined } = change;
			try {
				// What stands before a file the room makes anew was another file by that name.
				if (!before) setAside(index, file);
				// Changed by the person since the room last left it, or found there: either way it is theirs.
				else addTo(roomId, index, file, before.bytes, "person", Math.min(before.at, now - 1), now);
				const id = addTo(roomId, index, file, after, "room", now, now);
				if (joined) index.files[file]!.at(-1)!.joined = true;
				return id;
			} catch {
				return null;
			}
		});
		writeIndex(roomId, index, now);
		return changes.map(({ path: file, before, after }, at) => versions[at] === null ? null : { version: versions[at]!, ...(before ? { was: idOf(before.bytes) } : {}), ...(before && comparesAsText(file) ? { lines: countLines(before.bytes.toString("utf-8"), after.toString("utf-8")) } : {}) });
	} catch {
		return changes.map(() => null);
	}
}

/** Keeps what a room's change to one file replaced and what it left. */
export function keepChange(roomId: string, file: string, before: { bytes: Buffer; at: number } | null, after: Buffer, now: number = Date.now()): KeptChange | null {
	return noteChanges(roomId, [{ path: file, before, after }], now)[0]!;
}

/** The same for all the files one command changed. Their bytes go to the disk first, beside the server's other work: flushing a hundred files one after the other would hold up everything else. */
export async function keepChanges(roomId: string, changes: readonly FileChange[]): Promise<(KeptChange | null)[]> {
	if (changes.length === 0 || !keepsVersions(roomId)) return changes.map(() => null);
	const all = new Map(changes.filter((change) => !tooLarge(change)).flatMap(({ before, after }) => [...(before ? [before.bytes] : []), after]).map((bytes) => [idOf(bytes), bytes]));
	const folder = path.join(versionsDir(roomId), "bytes");
	fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
	const next = all.entries();
	// One that doesn't land here, as when another save cleared it away, is written as the changes are noted.
	await Promise.all(Array.from({ length: 4 }, async () => {
		for (const [id, bytes] of next) await putDown(bytesOf(roomId, id), bytes).catch(() => {});
	}));
	return noteChanges(roomId, changes, Date.now());
}

/** Writes a version's bytes whole or not at all. */
async function putDown(place: string, bytes: Buffer): Promise<void> {
	if (fs.existsSync(place)) return;
	const coming = `${place}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
	try {
		const file = await fs.promises.open(coming, "wx", 0o600);
		try {
			await file.writeFile(bytes);
			await file.sync();
		} finally {
			await file.close();
		}
		await fs.promises.rename(coming, place);
	} catch (error) {
		await fs.promises.rm(coming, { force: true });
		throw error;
	}
}

/** The versions kept of a file, oldest first; none for a file the room never changed. */
export function versionsOf(roomId: string, file: string): KeptVersion[] {
	return keepsVersions(roomId) ? (readIndex(roomId).files[file] ?? []) : [];
}

/** Whether a command gave this file's name to another file after it was as in this version. */
export function joinedSince(roomId: string, file: string, id: string): boolean {
	const versions = versionsOf(roomId, file);
	return versions.slice(versions.findIndex((each) => each.id === id) + 1).some(({ joined }) => joined);
}

/** A version's bytes, only when it is one of this file's; null once it is gone. */
export function versionBytes(roomId: string, file: string, id: string): Buffer | null {
	if (!VERSION_ID.test(id) || !versionsOf(roomId, file).some((version) => version.id === id)) return null;
	try {
		const bytes = fs.readFileSync(bytesOf(roomId, id));
		return idOf(bytes) === id ? bytes : null;
	} catch {
		return null;
	}
}

/** The person went back: what stood there is kept too, so going back can be undone. Throws when it can't be kept, before anything is changed. */
export function keepBeforeGoingBack(roomId: string, file: string, now: { bytes: Buffer; at: number }): void {
	const index = readIndex(roomId), aside = Date.now();
	addTo(roomId, index, file, now.bytes, "person", now.at, aside);
	writeIndex(roomId, index, aside);
}

/** The file is back by now, so nothing here may say that it isn't: at worst its list lacks this step. */
export function keepGoneBack(roomId: string, file: string, bytes: Buffer): void {
	try {
		const index = readIndex(roomId), now = Date.now();
		addTo(roomId, index, file, bytes, "back", now, now);
		writeIndex(roomId, index, now);
	} catch { /* what stood there before is kept */ }
}

/** Between two saves of one go at a file: after a longer pause the next is a change of its own. */
const SAME_GO_MS = 10 * 60 * 1000;

/** The person's own save of a file beside the chat, with what stood there before. Never fails the save: false where there is no version, as for a large file or without room on the disk. */
export function keepPersonsEdit(roomId: string, file: string, before: { bytes: Buffer; at: number }, after: Buffer, editing: string, now: number = Date.now()): boolean {
	try {
		if (!keepsVersions(roomId) || tooLarge({ path: file, before, after })) return false;
		const index = readIndex(roomId);
		const last = index.files[file]?.at(-1);
		if (last?.editing === editing && last.id === idOf(before.bytes) && now - last.at < SAME_GO_MS) index.files[file]!.pop();
		else addTo(roomId, index, file, before.bytes, "person", Math.min(before.at, now - 1), now);
		// Back where this go began: nothing changed.
		if (index.files[file]!.at(-1)?.id !== idOf(after)) {
			addTo(roomId, index, file, after, "person", now, now);
			index.files[file]!.at(-1)!.editing = editing;
		}
		writeIndex(roomId, index, now);
		return true;
	} catch {
		return false;
	}
}

/** A file's list as it stands now, to be put back where a change that was noted already couldn't be made. `inFile`: what the file holds still, whose bytes may have gone with the note. */
export function versionsAsTheyAre(roomId: string, file: string, inFile: Buffer): () => void {
	let were: KeptVersion[];
	try {
		were = versionsOf(roomId, file);
	} catch {
		// A list that can't be read takes no note either.
		return () => {};
	}
	return () => {
		try {
			const index = readIndex(roomId), place = bytesOf(roomId, idOf(inFile));
			if (were.some(({ id }) => id === idOf(inFile)) && !fs.existsSync(place)) writeFileAtomic(place, inFile, { mode: 0o600 });
			const there = were.filter(({ id }) => fs.existsSync(bytesOf(roomId, id)));
			if (there.length > 0) index.files[file] = there;
			else delete index.files[file];
			writeIndex(roomId, index, Date.now());
		} catch { /* the list says one change too many */ }
	};
}

/** What the person wrote and let go for what is in the file: it stands before it among the versions. False where the file is too large for one. */
export function keepSetAside(roomId: string, file: string, inFile: { bytes: Buffer; at: number }, theirs: Buffer, now: number = Date.now()): boolean {
	if (!keepsVersions(roomId) || tooLarge({ path: file, before: inFile, after: theirs })) return false;
	const index = readIndex(roomId), last = index.files[file]?.at(-1);
	// Not among the versions, it is from another program, and by the person as every such one.
	const stayed = last?.id === idOf(inFile.bytes) ? last.stayed ?? { by: last.by, at: last.at } : { by: "person" as const, at: inFile.at };
	addTo(roomId, index, file, theirs, "person", now, now);
	addTo(roomId, index, file, inFile.bytes, "back", now, now);
	if (index.files[file]!.at(-1)!.by === "back") index.files[file]!.at(-1)!.stayed = stayed;
	writeIndex(roomId, index, now);
	return true;
}

/** A file renamed in the app takes its versions along. `rename` does it, once they are listed under the new name: with no room for that the file keeps its old one. */
export function renameWithVersions(roomId: string, from: string, to: string, rename: () => void): void {
	// Under one and the same name they would be set aside and let go.
	if (from === to) return rename();
	const { [from]: versions, [to]: others } = readIndex(roomId).files;
	if (!versions && !others) return rename();
	const list = (change: (index: Index) => void): void => {
		const index = readIndex(roomId);
		change(index);
		writeIndex(roomId, index, Date.now());
	};
	let aside: string | undefined;
	list((index) => {
		// What is kept under the new name is of a file that was there before.
		aside = setAside(index, to);
		if (versions) index.files[to] = [...versions];
	});
	try {
		rename();
	} catch (error) {
		try {
			list(({ files }) => {
				delete files[to];
				if (!aside || !files[aside]) return;
				files[to] = files[aside]!;
				delete files[aside];
			});
		} catch { /* listed for a name no file has */ }
		throw error;
	}
	if (versions) try { list(({ files }) => { delete files[from]; }); } catch { /* the same */ }
}

/** A file that is deleted for good takes its versions along. Never fails: the file is gone by now, and they end with their 30 days. */
export function forgetVersions(roomId: string, file: string): void {
	try {
		const index = readIndex(roomId), its = Object.keys(index.files).filter((key) => pathOf(key) === file);
		if (its.length === 0) return;
		for (const key of its) delete index.files[key];
		writeIndex(roomId, index, Date.now());
	} catch { /* the next one clears them away */ }
}

/** Files a command moved take theirs along too, all in one save. `justNow`: what is kept under a new name is of a file that was there before, and is set aside; else the move may have been noted already. Never fails: what else the command did is still to be kept. */
export function moveVersions(roomId: string, moved: readonly { from: string; to: string }[], justNow = false): void {
	try {
		if (!keepsVersions(roomId)) return;
		const index = readIndex(roomId);
		const known = moved.flatMap(({ from, to }) => (index.files[from] || (justNow && index.files[to]) ? [{ to, versions: index.files[from], from }] : []));
		if (known.length === 0) return;
		for (const { from, versions } of known) if (versions) delete index.files[from];
		for (const { to, versions } of known) {
			setAside(index, to);
			if (versions) index.files[to] = versions;
		}
		writeIndex(roomId, index, Date.now());
	} catch { /* they stay under the old name */ }
}

/** A kept version's bytes by its id alone, for the record of a step (room-file-steps.ts); null once it is gone. */
export function keptBytes(roomId: string, id: string): Buffer | null {
	if (!VERSION_ID.test(id)) return null;
	try {
		const bytes = fs.readFileSync(bytesOf(roomId, id));
		return idOf(bytes) === id ? bytes : null;
	} catch {
		return null;
	}
}

/** What a command deleted, as it was: its bytes, or a file of this room's data that holds it. */
export interface Removed { path: string; size: number; saved: number; mode?: number; hidden?: true; bytes?: Buffer; held?: string; /** A folder is held, with so many files. */ files?: number }

/** Puts what a command deleted where deleted files wait; null for one there was no room for. The file itself is gone by now, so an index that can't be read or written costs nothing here: the next read finds each by its note. */
export async function keepRemoved(roomId: string, removed: readonly Removed[]): Promise<(string | null)[]> {
	if (removed.length === 0 || !keepsVersions(roomId)) return removed.map(() => null);
	const beside = heldFolder(roomId)!;
	try {
		// The bytes go to the disk beside the server's other work; then all is put in its place and noted in one go, so no other save of this room's clears away what isn't noted yet.
		const ready = await Promise.all(removed.map(async ({ bytes, held }, at) => {
			if (held !== undefined) return held;
			const place = path.join(beside, String(at));
			return fs.promises.writeFile(place, bytes!, { mode: 0o600, flag: "wx" }).then(() => place, () => null);
		}));
		const now = Date.now(), added: Deleted[] = [];
		const kept = removed.map(({ path: file, size, saved, mode, hidden, held, files }, at) => {
			if (ready[at] === null) return null;
			try {
				const { token, place } = deletedPlace(roomId);
				const one: Deleted = { token, path: file, bytes: size, at: now, by: "room", saved, ...(hidden ? { hidden } : {}), ...(files ? { files } : {}), ...(held === undefined ? { marked: false as const, ...(mode === undefined ? {} : { mode }) } : {}) };
				note(roomId, one);
				fs.renameSync(ready[at]!, place);
				added.push(one);
				return token;
			} catch {
				return null;
			}
		});
		try {
			const index = readIndex(roomId), known = new Set(index.deleted.map(({ token }) => token));
			index.deleted.push(...added.filter(({ token }) => !known.has(token)));
			writeIndex(roomId, index, now);
		} catch { /* the next read finds them */ }
		return kept;
	} catch {
		return removed.map(() => null);
	} finally {
		await letGo(beside);
	}
}

/** Keeps a file whole that is about to be written over and is too large to read: a clone where the disk can, else a copy. Null where it can't be kept. */
export async function keepWhole(roomId: string, file: string): Promise<{ size: number; saved: number; token: string } | null> {
	const beside = heldFolder(roomId);
	if (!beside) return null;
	try {
		const stat = fs.lstatSync(file), held = path.join(beside, "0");
		if (!stat.isFile() || freeOn(beside) < stat.size + DISK_FULL_BYTES) return null;
		await fs.promises.copyFile(file, held, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
		await fs.promises.utimes(held, stat.atime, stat.mtime);
		const was = { size: stat.size, saved: stat.mtimeMs }, [token] = await keepRemoved(roomId, [{ path: file, ...was, hidden: true, held }]);
		return token ? { ...was, token } : null;
	} catch {
		return null;
	} finally {
		await letGo(beside);
	}
}

/** Two looks at one save of a file: a copy keeps its time only to the millisecond. */
export const sameSave = (a: { size: number; saved: number }, b: { size: number; saved: number }): boolean => a.size === b.size && Math.abs(a.saved - b.saved) < 2;

/** A file that waits here for its way back: the one `token` names, or the newest of that path with this size and time. */
export function waiting(roomId: string, file: string, was: { size: number; saved: number }, token?: string): (Deleted & { place: string }) | null {
	const all = readIndex(roomId).deleted;
	const found = all.find((each) => token !== undefined && each.token === token) ?? all.filter((each) => each.path === file && each.saved !== undefined && sameSave({ size: each.bytes, saved: each.saved }, was)).at(-1);
	if (!found) return null;
	const place = deletedDir(roomId, found.token, "file"), stat = fs.lstatSync(place, { throwIfNoEntry: false });
	// One too large for a copy may still be the same file as one somewhere else: written into there, it isn't what was kept any more.
	if (!stat || (stat.isFile() && stat.nlink > 1 && found.saved !== undefined && found.marked !== false && !sameSave({ size: stat.size, saved: stat.mtimeMs }, { size: found.bytes, saved: found.saved }))) return null;
	return { ...found, place };
}

/** A place of the room's data for what is held while a command runs. */
export function heldFolder(roomId: string): string | null {
	if (!keepsVersions(roomId)) return null;
	const folder = path.join(versionsDir(roomId), "held"), name = `${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
	HELD_NOW.add(name);
	fs.mkdirSync(path.join(folder, name), { recursive: true, mode: 0o700 });
	return path.join(folder, name);
}

/** What is held for commands: for one that runs now, or left by one that was cut off. */
function heldIn(roomId: string): { name: string; place: string; by: "now" | "left" }[] {
	const folder = path.join(versionsDir(roomId), "held");
	if (!keepsVersions(roomId) || !fs.existsSync(folder)) return [];
	const started = Date.now() - os.uptime() * 1000;
	return fs.readdirSync(folder).map((name) => {
		const pid = Number(name.split("-")[0]), place = path.join(folder, name), at = fs.statSync(place, { throwIfNoEntry: false })?.mtimeMs ?? 0;
		// After a restart of the computer another program may have the number.
		return { name, place, by: HELD_NOW.has(name) || (pid !== process.pid && at > started && running(pid)) ? "now" as const : "left" as const };
	});
}

/** What was held for commands that were cut off, as when the server stopped, each taken on by the caller until it lets it go or leaves it again. */
export function leftHeld(roomId: string): string[] {
	const left = heldIn(roomId).filter(({ by }) => by === "left");
	for (const { name } of left) HELD_NOW.add(name);
	return left.map(({ place }) => place);
}

/** Leaves what is held where it lies, for `leftHeld`: it couldn't be put among the deleted files. */
export const leaveHeld = (held: string): void => void HELD_NOW.delete(path.basename(held));
const HELD_NOW = new Set<string>();
const running = (pid: number): boolean => {
	try { return process.kill(pid, 0); } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
};

export async function letGo(held: string): Promise<void> {
	await fs.promises.rm(held, { recursive: true, force: true }).catch(() => {});
	HELD_NOW.delete(path.basename(held));
}

/** Where a room's record of each step's files lies; null where nothing is kept. */
export const stepsFolder = (roomId: string): string | null => (keepsVersions(roomId) ? path.join(versionsDir(roomId), "steps") : null);

/** Where a deleted file waits for its way back, 30 days. */
export function deletedPlace(roomId: string): { token: string; place: string } {
	const token = crypto.randomBytes(12).toString("hex");
	const folder = deletedDir(roomId, token);
	fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
	fs.mkdirSync(path.join(versionsDir(roomId), "bytes"), { recursive: true, mode: 0o700 });
	return { token, place: path.join(folder, "file") };
}

const note = (roomId: string, one: Deleted): void => fs.writeFileSync(deletedDir(roomId, one.token, NOTE), JSON.stringify(one), { mode: 0o600 });

export function noteDeleted(roomId: string, deleted: { token: string; path: string; bytes: number; saved?: number; hidden?: true }): void {
	const index = readIndex(roomId), one: Deleted = { ...deleted, at: Date.now() };
	note(roomId, one);
	index.deleted.push(one);
	writeIndex(roomId, index, one.at);
}

/** The newest file of this name in the list of deleted files that holds these very bytes. */
export function waitingWith(roomId: string, file: string, id: string): (Deleted & { place: string }) | null {
	for (const each of readIndex(roomId).deleted.filter((each) => each.path === file && !each.hidden && !each.files && each.bytes <= VERSION_MAX_BYTES).reverse()) {
		const place = deletedDir(roomId, each.token, "file");
		try {
			if (fs.lstatSync(place).isFile() && idOf(fs.readFileSync(place)) === id) return { ...each, place };
		} catch { /* gone, or not to be read: the next one */ }
	}
	return null;
}

/** The deleted file this token names, and where it waits; null once it is gone. */
export function deletedFile(roomId: string, token: string): { path: string; place: string; files?: number; by?: "room" } | null {
	const found = readIndex(roomId).deleted.find((each) => each.token === token);
	if (!found) return null;
	return waits(roomId, found) ? { path: found.path, place: deletedDir(roomId, token, "file"), ...(found.files ? { files: found.files } : {}), ...(found.by ? { by: found.by } : {}) } : null;
}

/**
 * `versions`: the ones kept of the file go too, with what waits hidden for an undo of it. Of a folder those of every file that
 * was below it, but for one that was deleted before by itself and has a Put back of its own. Another file may have had the name
 * before it, or has it since: what was kept in that one's time is that one's. Tells whose went, and which versions no file
 * has any more: another one that once had the same words keeps its way back.
 */
export function forgetDeleted(roomId: string, token: string, versions = false): { files: string[]; versions: string[] } {
	if (!namesDeleted(token)) return { files: [], versions: [] };
	const index = readIndex(roomId), its = versions ? index.deleted.find((each) => each.token === token) : undefined;
	const alone = new Set(index.deleted.filter((each) => each.token !== token && !each.hidden).map((each) => each.path));
	const below = (file: string): boolean => its !== undefined && (file === its.path || (!!its.files && file.startsWith(its.path + path.sep) && !alone.has(file)));
	const goes = (file: string): boolean => below(file) && !fs.existsSync(file);
	const files: string[] = [], gone: string[] = [];
	for (const key of Object.keys(index.files).filter((key) => below(pathOf(key)))) {
		const file = pathOf(key);
		const others = index.deleted.filter((each) => each !== its && !each.hidden && each.path === file).map((each) => each.at);
		const from = Math.max(-Infinity, ...others.filter((at) => at < its!.at)), until = !goes(file) || others.some((at) => at >= its!.at) ? its!.at : Infinity;
		const mine = (version: KeptVersion): boolean => since(version) > from && since(version) <= until;
		gone.push(...index.files[key]!.filter(mine).map(({ id }) => id));
		index.files[key] = index.files[key]!.filter((version) => !mine(version));
		if (index.files[key]!.length > 0) continue;
		delete index.files[key];
		if (!Object.keys(index.files).some((other) => pathOf(other) === file)) files.push(file);
	}
	const tokens = [token, ...index.deleted.filter((each) => each.hidden && each.token !== token && goes(each.path)).map((each) => each.token)];
	index.deleted = index.deleted.filter((each) => !tokens.includes(each.token));
	writeIndex(roomId, index, Date.now());
	// Gone for good means now, also while a damaged index keeps the rest from being cleared away.
	for (const each of tokens) fs.rmSync(deletedDir(roomId, each), { recursive: true, force: true });
	const still = new Set(Object.values(index.files).flat().map(({ id }) => id));
	for (const id of gone) if (!still.has(id)) fs.rmSync(bytesOf(roomId, id), { force: true });
	return { files: [...new Set([...(its ? [its.path] : []), ...files])], versions: gone.filter((id) => !still.has(id)) };
}

/**
 * A deleted file is back at `to`, or never left it. At the place it had it finds its versions again, also where another file
 * had the name meanwhile. Nothing may say by now that it isn't there: at worst the index still names it, which no list shows.
 */
export function gaveBack(roomId: string, token: string, to?: string): void {
	try {
		const index = readIndex(roomId), its = index.deleted.find((each) => each.token === token);
		if (its && its.path === to && takeBackVersions(index, its)) writeIndex(roomId, index, Date.now());
		forgetDeleted(roomId, token);
	} catch { /* the next save clears it away */ }
}

/** The versions kept of what was deleted, a file or all below a folder, are under their names again where they were set aside since. True where any were. */
function takeBackVersions(index: Index, its: Deleted): boolean {
	let any = false;
	for (const file of new Set(Object.keys(index.files).map(pathOf))) {
		if (file !== its.path && !(its.files && file.startsWith(its.path + path.sep))) continue;
		// What was kept before an earlier deletion under this name is of the file that went then.
		const from = Math.max(-Infinity, ...index.deleted.filter((each) => each !== its && !each.hidden && each.path === file && each.at < its.at).map((each) => each.at));
		const mine = (version: KeptVersion | undefined): boolean => version !== undefined && since(version) > from && since(version) <= its.at;
		if (index.files[file]?.some(mine) || !fs.existsSync(file)) continue;
		const [key] = Object.keys(index.files).filter((each) => each !== file && pathOf(each) === file && mine(index.files[each]!.at(-1))).sort((a, b) => since(index.files[b]!.at(-1)!) - since(index.files[a]!.at(-1)!));
		if (key === undefined) continue;
		const versions = index.files[key]!;
		delete index.files[key];
		setAside(index, file);
		index.files[file] = versions;
		any = true;
	}
	return any;
}

/** What was deleted from the room's folders in the last 30 days, the newest first. */
export function deletedFiles(roomId: string): Deleted[] {
	if (!keepsVersions(roomId)) return [];
	try {
		return readIndex(roomId).deleted.filter((each) => !each.hidden && Date.now() - each.at < KEPT_MS && waits(roomId, each)).reverse();
	} catch {
		// The room's files are listed all the same.
		return [];
	}
}
