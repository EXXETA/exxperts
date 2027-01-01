import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { withFileMutationQueue } from "@exxeta/exxperts-runtime";
import { madeByTask } from "./folder-waits/folder-waits.js";
import { wordsOf } from "./file-words.js";
import { markFromOutside } from "./from-outside-mark.js";
import { mergeTexts } from "./merge-texts.js";
import { PersistentRoomShelfError } from "./persistent-room-shelf.js";
import type { PersistentRoomCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { finishCutSave, writeInPlace } from "./room-file-edits.js";
import { asTold, filesOfSteps, type KeptFile, type Stood } from "./room-file-steps.js";
import { comparesAsText, gaveBack, keepBeforeGoingBack, keepGoneBack, keptBytes, renameWithVersions, sameSave, VERSION_MAX_BYTES, versionsOf, waiting, waitingWith } from "./room-file-versions.js";
import { type JudgedAgainst, judgedAgainst } from "./room-box/folder-offer.js";
import { fencePath, roomFence, RoomFilesError } from "./room-files.js";
import { takeOut } from "./room-folder-changes.js";
import { folderFileToRead, readRoomFolderFile } from "./room-folder-files.js";
import { apart, copyTo, freeName, placeBack, putFolderBack } from "./room-folder-put-back.js";
import type { ChangeWords, FileChanged, FileStands, FilesChanged, FilesUndone } from "./room-folder-shapes.js";

/**
 * All files an answer changed, made, moved or deleted, as they stand now, and the person's way back from one or all, at
 * the computer. Every place goes through the room's fence as at the click. Nothing is ever lost by it: what was changed
 * since stays in the file where the two lie apart, and is asked about where they don't; even then the file as it was
 * waits among its earlier versions, and one taken away among the deleted files.
 */

const SPACE_MARGIN_BYTES = 16 * 1024 * 1024;
/** The most text that is put together line by line, and the most files that is tried for in one look. */
const MERGED_MAX_BYTES = 1024 * 1024;
const MOST_MERGED = 60;
const OFFICE = new Set([".docx", ".xlsx", ".pptx", ".pdf"]);

const idOf = (bytes: Buffer): string => crypto.createHash("sha256").update(bytes).digest("hex");

interface There { size: number; saved: number; stamp: string }

/** The plain file at a place, "other" for a folder or a link there. */
function lookFor(real: string): There | "other" | null {
	const stat = fs.lstatSync(real, { bigint: true, throwIfNoEntry: false });
	if (!stat) return null;
	return stat.isFile() ? { size: Number(stat.size), saved: Number(stat.mtimeNs) / 1e6, stamp: `${stat.mtimeNs}:${stat.size}` } : "other";
}

/**
 * One look at an answer's files: each file is read at most once in it. `sure`: something is about to be written, so a
 * size and a time are not enough where the bytes can be compared: a program may give a file its old time back, and some
 * disks keep times only roughly.
 */
class Look {
	private readonly read = new Map<string, Promise<Buffer | null>>();
	merged = 0;
	constructor(readonly policy: PersistentRoomCapabilityPolicy, readonly sure = false) {}

	bytes(real: string): Promise<Buffer | null> {
		let known = this.read.get(real);
		if (!known) this.read.set(real, known = readRoomFolderFile(this.policy, real).then(({ bytes }) => bytes, () => null));
		return known;
	}

	/** Whether what is there is this save of the file: by its size and time, else by its bytes. */
	async is(real: string, there: There, stood: Stood | undefined, sure = this.sure): Promise<boolean> {
		if (!stood || there.size !== stood.size) return false;
		const compares = stood.id !== undefined && there.size <= VERSION_MAX_BYTES;
		if (sameSave(there, stood) && !(sure && compares)) return true;
		if (!compares) return false;
		// One the room's tools never open, as of keys, is compared all the same: nothing of it is shown.
		const bytes = await this.bytes(real) ?? await fs.promises.readFile(real, { flag: fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) }).catch(() => null);
		return bytes !== null && idOf(bytes) === stood.id;
	}
}

export type Direction = "before" | "after";

type Source = { bytes: Buffer } | { token: string; place: string; size: number; saved: number; mode?: number; marked?: false };

/** Where a file's earlier or later self is kept; null where it isn't, or no longer. */
function sourceOf(roomId: string, file: string, stood: Stood | undefined): Source | null {
	if (!stood) return null;
	// The id tells the very bytes; by its size and time alone another file that had the name could be taken for it.
	const known = stood.id && !stood.token ? keptBytes(roomId, stood.id) : null;
	if (known) return { bytes: known };
	const kept = waiting(roomId, file, stood, stood.token);
	if (kept) return { token: kept.token, place: kept.place, size: kept.bytes, saved: kept.saved ?? stood.saved, ...(kept.mode === undefined ? {} : { mode: kept.mode }), ...(kept.marked === false ? { marked: false } : {}) };
	// One that waited among the deleted files is a version since it was taken from there and written over again.
	const id = stood.id ?? versionsOf(roomId, file).filter((each) => sameSave({ size: each.bytes, saved: each.at }, stood)).at(-1)?.id;
	const bytes = id ? keptBytes(roomId, id) : null;
	return bytes ? { bytes } : null;
}

/** For a file that isn't there: what took it away may have left it in the list of deleted files. It comes from there, or it would stand in both places, and deleting it for good there would take the versions of the one that is back. */
function sourceOfGone(roomId: string, file: string, stood: Stood): Source | null {
	const kept = stood.id && !stood.token ? waitingWith(roomId, file, stood.id) : null;
	return kept ? { token: kept.token, place: kept.place, size: kept.bytes, saved: stood.saved, ...(kept.mode === undefined ? {} : { mode: kept.mode }), ...(kept.marked === false ? { marked: false } : {}) } : sourceOf(roomId, file, stood);
}

const lostWhy = (stood: Stood | undefined): NonNullable<FileChanged["lost"]> => (stood?.id !== undefined || stood?.token ? "past" : (stood?.size ?? 0) > VERSION_MAX_BYTES ? "large" : "unseen");

/** Text only where its bytes come out the same again. */
function textIn(bytes: Buffer | null): string | null {
	if (!bytes || bytes.length > MERGED_MAX_BYTES || bytes.includes(0)) return null;
	const text = bytes.toString("utf-8");
	return Buffer.from(text, "utf-8").equals(bytes) ? text : null;
}

/** The file as it is, without this one change (`before`) or with it again: null where what was changed since stands in the same lines. */
async function putTogether(look: Look, file: KeptFile, to: Direction): Promise<Buffer | null> {
	if (!comparesAsText(file.path) || look.merged >= MOST_MERGED) return null;
	look.merged += 1;
	const inSource = (stood: Stood | undefined): Buffer | null => {
		const source = sourceOf(look.policy.agentId, file.path, stood);
		return source && "bytes" in source ? source.bytes : null;
	};
	const [left, before, is] = [textIn(inSource(file.now)), textIn(inSource(file.was)), textIn(await look.bytes(file.path))];
	if (left === null || before === null || is === null) return null;
	const merged = to === "before" ? mergeTexts(left, is, before) : mergeTexts(before, is, left);
	return "text" in merged ? Buffer.from(merged.text, "utf-8") : null;
}

/** A file changed again since: whether the answer's change is still in it, and whether one press takes it out or puts it in beside what came later. */
async function besideLater(look: Look, file: KeptFile): Promise<{ in: boolean; keeps: boolean }> {
	const without = await putTogether(look, file, "before");
	if (!without) return { in: true, keeps: false };
	if (!without.equals((await look.bytes(file.path))!)) return { in: true, keeps: true };
	return { in: false, keeps: await putTogether(look, file, "after") !== null };
}

const hasContent = (file: KeptFile): boolean => file.did === "changed" || file.changed === true;

async function standsNow(look: Look, file: KeptFile): Promise<{ stands: FileStands; there: There | null }> {
	const at = lookFor(file.path), there = at === "other" ? null : at;
	if (file.did === "deleted") return { stands: !at ? "done" : there && await look.is(file.path, there, file.was) ? "undone" : "taken", there };
	if (file.did === "new") return { stands: !at ? "undone" : there && await look.is(file.path, there, file.now) ? "done" : "later", there };
	if (file.did === "moved") {
		const before = lookFor(file.from!);
		if (!there) return { stands: before && before !== "other" && await look.is(file.from!, before, hasContent(file) ? file.was : file.now) ? "undone" : "gone", there: null };
		return { stands: await look.is(file.path, there, file.now) ? "done" : "later", there };
	}
	if (!there) return { stands: "gone", there: null };
	if (file.was?.id && file.was.id === file.now?.id) return { stands: "same", there };
	// Before and after may be of one size and one time, as where a file took the place of its like.
	const sure = look.sure || (file.was !== undefined && file.now !== undefined && sameSave(file.was, file.now));
	return { stands: await look.is(file.path, there, file.now, sure) ? "done" : await look.is(file.path, there, file.was, sure) ? "undone" : "later", there };
}

/** Who saved the file since: only a version the room left tells that it was the room. */
async function sinceWhom(look: Look, file: KeptFile, there: There): Promise<"room" | "other"> {
	const last = versionsOf(look.policy.agentId, file.path).at(-1);
	if (last?.by !== "room" || last.bytes !== there.size) return "other";
	const bytes = await look.bytes(file.path);
	return bytes && idOf(bytes) === last.id ? "room" : "other";
}

/** Whether the room may still change the file's folders: else there is nothing to press. */
function opensHere(policy: PersistentRoomCapabilityPolicy, file: KeptFile): boolean {
	try {
		for (const place of [file.path, ...(file.from ? [file.from] : [])]) judged(policy, place);
		return true;
	} catch {
		return false;
	}
}

/** A folder that went as a whole, or lost files by the hundred. Brought back, its files are the folder's own again: there is nothing to redo. */
function toldFolder(policy: PersistentRoomCapabilityPolicy, file: KeptFile, base: Omit<FileChanged, "stands">): FileChanged {
	const waits = waiting(policy.agentId, file.path, file.was!, file.was!.token), bytes = file.was!.size;
	if (!waits) return { ...base, bytes, stands: fs.existsSync(file.path) ? "undone" : "done", ...(fs.existsSync(file.path) ? {} : { lost: "past" as const }) };
	try {
		placeBack(policy, path.join(file.path, "x"));
		return { ...base, bytes, stands: "done", undo: true };
	} catch {
		return { ...base, bytes, stands: "gone" };
	}
}

async function told(look: Look, file: KeptFile): Promise<FileChanged> {
	const { policy } = look, roomId = policy.agentId;
	const base = { ...asTold(file), real: file.path };
	if (file.files) return toldFolder(policy, file, base);
	if (!opensHere(policy, file)) return { ...base, stands: "gone" };
	const { stands: found, there } = await standsNow(look, file);
	const beside = found === "later" && file.did === "changed" ? await besideLater(look, file) : null;
	const stands = beside && !beside.in ? "undone" : found;
	const needsWas = hasContent(file) || file.did === "deleted", needsNow = hasContent(file) || file.did === "new";
	const [was, now] = [needsWas ? sourceOf(roomId, file.path, file.was) ?? (file.from ? sourceOf(roomId, file.from, file.was) : null) : null, needsNow ? sourceOf(roomId, file.path, file.now) : null];
	const back = !needsWas || was !== null, keeps = beside?.keeps === true || (found === "later" && file.did === "moved" && !file.changed);
	const kind = path.extname(file.path).toLowerCase(), compares = !closed(policy, file.path) && (comparesAsText(file.path) || OFFICE.has(kind)) && file.did !== "moved" && (file.did === "new" ? now !== null || stands === "done" : was !== null && (file.did === "deleted" || now !== null));
	return {
		...base,
		stands,
		...(there ? { now: there.stamp, bytes: there.size } : file.did === "deleted" && file.was ? { bytes: file.was.size } : {}),
		...(found === "later" && there ? { since: await sinceWhom(look, file, there) } : {}),
		...(keeps ? { keeps } : {}),
		...((stands === "done" || stands === "later" || stands === "taken") && back ? { undo: true as const } : {}),
		...(stands === "undone" && (beside ? keeps : !needsNow || now !== null) ? { redo: true as const } : {}),
		...((stands === "done" || stands === "later" || stands === "taken") && !back ? { lost: lostWhy(file.was) } : {}),
		...(compares ? { compares } : {}),
	};
}

export async function filesChanged(policy: PersistentRoomCapabilityPolicy, steps: readonly string[], sure = false): Promise<FilesChanged> {
	finishCutSave(policy);
	const { files, more, past } = filesOfSteps(policy.agentId, steps), look = new Look(policy, sure), all: FileChanged[] = [];
	for (const file of files) all.push(await told(look, file));
	return { files: all, more, ...(past ? { past } : {}) };
}

/** The file of these steps that stands at this path. */
function fileOf(policy: PersistentRoomCapabilityPolicy, steps: readonly string[], real: string): KeptFile {
	const file = filesOfSteps(policy.agentId, steps).files.find((each) => each.path === real);
	if (!file) throw new RoomFilesError("path_not_found", "This change isn't kept any more.");
	judged(policy, file.path);
	return file;
}

/** A file's words before and after the answer: of a new one those it has, of a deleted one those it had. */
export async function changeWords(policy: PersistentRoomCapabilityPolicy, steps: readonly string[], real: string, signal?: AbortSignal): Promise<ChangeWords> {
	const file = fileOf(policy, steps, real), look = new Look(policy);
	const words = async (stood: Stood | undefined, orIs = false): Promise<string[] | null> => {
		const source = sourceOf(policy.agentId, real, stood) ?? (file.from ? sourceOf(policy.agentId, file.from, stood) : null);
		if (source && "place" in source && source.size > VERSION_MAX_BYTES) return null;
		const there = lookFor(real);
		const bytes = source ? ("bytes" in source ? source.bytes : await fs.promises.readFile(source.place)) : orIs && there && there !== "other" && await look.is(real, there, stood) ? await look.bytes(real) : null;
		return bytes ? wordsOf(bytes, real, signal) : null;
	};
	return { before: file.did === "new" ? null : await words(file.was), after: file.did === "deleted" ? null : await words(file.now, true) };
}

/**
 * What a folder is judged against, read once for the checks one file after the other needs without a pause: an undo of many
 * files read all of it a dozen times for each, and nothing else ran meanwhile. Gone before the server turns to anything else.
 */
let checks: JudgedAgainst | undefined;
function againstNow(): JudgedAgainst {
	if (!checks) {
		checks = judgedAgainst();
		setImmediate(() => { checks = undefined; });
	}
	return checks;
}

const fenceNow = (policy: PersistentRoomCapabilityPolicy) => roomFence(policy, () => [], undefined, false, undefined, againstNow());

/** A name the room's own tools never open, as of keys and of hidden settings: a command may have changed it all the same. */
function closed(policy: PersistentRoomCapabilityPolicy, place: string): boolean {
	try {
		fencePath(fenceNow(policy), place, "write");
		return false;
	} catch (error) {
		return error instanceof RoomFilesError && error.code !== "outside_workspace" && error.code !== "folder_moved";
	}
}

/** A place the room may write to now, whether something is there or not. */
function judged(policy: PersistentRoomCapabilityPolicy, place: string): { real: string; exists: boolean } {
	if (closed(policy, place)) return { real: placeBack(policy, place), exists: fs.lstatSync(place, { throwIfNoEntry: false }) !== undefined };
	const { real, root, exists } = fencePath(fenceNow(policy), place, "write");
	if (root.inData || root.beyond) throw new RoomFilesError("outside_workspace", "This folder isn't one of the room's any more.");
	return { real, exists };
}

/** The place itself, or one beside a file that has its name now; its folder is made again where it went. */
function freePlace(policy: PersistentRoomCapabilityPolicy, wanted: string, but?: string): string {
	judged(policy, wanted);
	const folder = path.dirname(wanted);
	fs.mkdirSync(folder, { recursive: true });
	// The folders just made are judged again: the fence decides on what is there now.
	const { real } = judged(policy, wanted);
	const taken = (name: string): boolean => {
		const there = fs.lstatSync(path.join(path.dirname(real), name), { throwIfNoEntry: false });
		// On a Mac or Windows a file answers to its own name in other capitals.
		const own = but === undefined ? undefined : fs.lstatSync(but, { throwIfNoEntry: false });
		return there !== undefined && !(own && own.dev === there.dev && own.ino === there.ino);
	};
	const name = freeName(path.basename(real), taken);
	return name === path.basename(real) ? real : judged(policy, path.join(path.dirname(real), name)).real;
}

/** Gives a file its place and never writes over one that came there meanwhile. */
function place(from: string, to: string): void {
	const [mine, there] = [fs.lstatSync(from), fs.lstatSync(to, { throwIfNoEntry: false })];
	if (there) {
		if (there.dev !== mine.dev || there.ino !== mine.ino) throw new RoomFilesError("file_exists", `There is already a file named ${path.basename(to)} here.`);
		fs.renameSync(from, to);
		return;
	}
	try {
		fs.linkSync(from, to);
		fs.unlinkSync(from);
		return;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "EEXIST") throw new RoomFilesError("file_exists", `There is already a file named ${path.basename(to)} here.`);
		if (code === "EXDEV") {
			fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
			fs.unlinkSync(from);
			return;
		}
	}
	// A disk without second names: the look just before is all there is.
	fs.renameSync(from, to);
}

/** Gives a kept file its place. One that is a file somewhere else too comes with bytes of its own. */
async function placeKept(from: string, to: string): Promise<void> {
	const kept = fs.lstatSync(from);
	if (!kept.isFile() || kept.nlink < 2 || fs.lstatSync(to, { throwIfNoEntry: false })) return place(from, to);
	const disk = fs.statfsSync(path.dirname(to));
	if (disk.bavail * disk.bsize < kept.size + SPACE_MARGIN_BYTES) throw new RoomFilesError("no_space", "There isn't enough space on this disk.");
	await copyTo(from, to, kept);
	fs.unlinkSync(from);
}

async function bringBack(policy: PersistentRoomCapabilityPolicy, wanted: string, source: Source, stood: Stood): Promise<string> {
	const to = freePlace(policy, wanted), disk = fs.statfsSync(path.dirname(to));
	if ("bytes" in source) {
		if (disk.bavail * disk.bsize < source.bytes.length + SPACE_MARGIN_BYTES) throw new RoomFilesError("no_space", "There isn't enough space on this disk.");
		const file = await fs.promises.open(to, "wx", 0o600);
		try {
			await markFromOutside([to]);
			await file.writeFile(source.bytes);
			await file.sync();
			await file.chmod(0o644);
			await file.utimes(stood.saved / 1000, stood.saved / 1000);
		} catch (error) {
			fs.rmSync(to, { force: true });
			throw error;
		} finally {
			await file.close();
		}
		return to;
	}
	await placeKept(source.place, to);
	// Where only its bytes were kept, the system's mark of files from elsewhere may have been lost with it: it is given one, so a program among them asks before it starts.
	if (source.marked === false) await markFromOutside([to]);
	if (source.mode !== undefined) fs.chmodSync(to, source.mode);
	fs.utimesSync(to, source.saved / 1000, source.saved / 1000);
	gaveBack(policy.agentId, source.token, to);
	return to;
}

const changedAgain = () => new RoomFilesError("file_changed", "This file was just saved again. Try once more.");

/** Puts other bytes into the file that stands there; what stood there waits among its versions, or whole beside them where it is large. */
async function putInto(policy: PersistentRoomCapabilityPolicy, real: string, source: Source, seen: string, stood: Stood, givenUp: boolean, joined = false): Promise<void> {
	await withFileMutationQueue(real, async () => {
		finishCutSave(policy);
		let there = lookFor(real);
		if (!there || there === "other" || there.stamp !== seen) throw changedAgain();
		if (joined) {
			await apart(real);
			there = lookFor(real);
			if (!there || there === "other") throw changedAgain();
			seen = there.stamp;
		}
		if ("bytes" in source && there.size <= VERSION_MAX_BYTES && !closed(policy, real)) {
			const now = await readRoomFolderFile(policy, real);
			const { checked } = folderFileToRead(policy, real, "write");
			if (`${now.stat.mtimeNs}:${now.stat.size}` !== seen) throw changedAgain();
			keepBeforeGoingBack(policy.agentId, real, { bytes: now.bytes, at: Number(now.stat.mtimeMs) });
			writeInPlace(policy.agentId, real, checked, now, source.bytes);
			keepGoneBack(policy.agentId, real, source.bytes);
			return;
		}
		const mode = fs.lstatSync(real).mode & 0o777;
		// Somebody's later change that was given up stands in the list of deleted files: nothing else leads back to it.
		const { token } = await takeOut(policy, real, { hidden: !givenUp, noted: closed(policy, real) });
		try {
			await bringBack(policy, real, source, stood);
			fs.chmodSync(real, mode);
		} catch (error) {
			const kept = waiting(policy.agentId, real, there, token);
			if (kept && !fs.existsSync(real)) {
				await placeKept(kept.place, real);
				gaveBack(policy.agentId, token);
			}
			throw error;
		}
	});
}

async function moveTo(policy: PersistentRoomCapabilityPolicy, from: string, wanted: string): Promise<string> {
	const { real } = folderFileToRead(policy, from, "write");
	return withFileMutationQueue(real, async () => {
		const to = freePlace(policy, wanted, real);
		renameWithVersions(policy.agentId, real, to, () => place(real, to));
		return to;
	});
}

/**
 * Takes the answer's changes back, or brings them again. `only`: these files alone. `anyway`: files changed again since,
 * whose later change the person gives up, each with what stood there as they said so: one saved once more is asked about again.
 */
export async function undoFiles(policy: PersistentRoomCapabilityPolicy, steps: readonly string[], to: Direction, only?: readonly string[], anyway: Readonly<Record<string, string>> = {}): Promise<FilesUndone> {
	finishCutSave(policy);
	const { files, folders } = filesOfSteps(policy.agentId, steps), look = new Look(policy, true), roomId = policy.agentId;
	const left: FilesUndone["left"] = [], beside: FilesUndone["beside"] = [];
	const todo: { file: KeptFile; now: FileChanged }[] = [];
	for (const file of files) {
		if (only && !only.includes(file.path)) continue;
		const now = await told(look, file);
		if (to === "before" ? !now.undo : !now.redo) {
			if (only) left.push({ real: file.path, why: "failed", words: now.stands === "gone" ? "This file isn't there any more." : "This file is as it was." });
		} else if (to === "before" && now.stands === "later" && !now.keeps && (anyway[file.path] === undefined || anyway[file.path] !== now.now)) left.push({ real: file.path, why: "later", words: LATER[now.since ?? "other"] });
		else todo.push({ file, now });
	}
	const attempt = async (file: KeptFile, act: () => Promise<string | void>, wanted?: string): Promise<void> => {
		try {
			const at = await act();
			// Back in a folder a task watches it is nothing new: undoing would start the task again.
			if (at) await madeByTask(at);
			if (at && wanted && path.basename(at) !== path.basename(wanted)) beside.push({ real: file.path, name: path.basename(at) });
		} catch (error) {
			left.push({ real: file.path, why: "failed", words: wordsFor(error) });
		}
	};
	const back = to === "before";
	const [goes, comes] = back ? ["new", "deleted"] as const : ["deleted", "new"] as const;
	// First what goes, which gives names free; then names, then contents, then what comes.
	for (const { file } of todo) if (file.did === goes) await attempt(file, async () => {
		await withFileMutationQueue(judged(policy, file.path).real, () => takeOut(policy, file.path, { noted: closed(policy, file.path) }));
	});
	let moves = todo.filter(({ file }) => file.did === "moved");
	/** Where each moved file with other contents stands now. */
	const stands = new Map<KeptFile, string>();
	while (moves.length > 0) {
		// One whose old name another file of the answer still has waits for that one.
		const free = moves.filter(({ file }) => lookFor(back ? file.from! : file.path) === null);
		for (const { file } of free.length ? free : moves) {
			const [from, wanted] = back ? [file.path, file.from!] : [file.from!, file.path];
			await attempt(file, async () => {
				const at = await moveTo(policy, from, wanted);
				stands.set(file, at);
				return at;
			}, wanted);
		}
		moves = free.length ? moves.filter((each) => !free.includes(each)) : [];
	}
	for (const { file, now } of todo) if (hasContent(file) && (file.did === "changed" || stands.has(file))) await attempt(file, async () => {
		const real = stands.get(file) ?? file.path, stood = (back ? file.was : file.now)!;
		const together = now.keeps && file.did === "changed" ? await putTogether(new Look(policy), file, to) : null;
		if (now.keeps && file.did === "changed" && !together) throw changedAgain();
		const source = together ? { bytes: together } : sourceOf(roomId, file.path, stood) ?? sourceOf(roomId, real, stood);
		const there = lookFor(real);
		if (!source || !there || there === "other") throw new RoomFilesError("path_not_found", "This version isn't kept any more.");
		await putInto(policy, real, source, file.did === "changed" ? now.now! : there.stamp, stood, now.stands === "later" && !now.keeps, file.now?.joined);
	});
	for (const { file } of todo) if (file.files) await attempt(file, async () => {
		const waits = waiting(roomId, file.path, file.was!, file.was!.token);
		if (!waits) throw new RoomFilesError("path_not_found", "This folder isn't kept any more.");
		await putFolderBack(policy, file.path, waits.place);
		gaveBack(roomId, waits.token, file.path);
	});
	for (const { file } of todo) if (file.did === comes && !file.files) await attempt(file, async () => {
		const stood = (back ? file.was : file.now)!, source = sourceOfGone(roomId, file.path, stood);
		if (!source) throw new RoomFilesError("path_not_found", "This version isn't kept any more.");
		return bringBack(policy, file.path, source, stood);
	}, file.path);
	if (!only) {
		// The folders as well: those that aren't to be there go once nothing is in them, the others come back.
		const [away, there] = back ? [folders.made, folders.gone] : [folders.gone, folders.made];
		for (const folder of [...away].sort((a, b) => b.length - a.length)) {
			try { fs.rmdirSync(judged(policy, folder).real); } catch { /* something is in it, or it is gone */ }
		}
		for (const folder of there) {
			try { fs.mkdirSync(judged(policy, folder).real, { recursive: true }); } catch { /* a file has its name now */ }
		}
	}
	return { ...(await filesChanged(policy, steps, true)), left, beside };
}

const LATER: Record<"room" | "other", string> = {
	room: "The room changed this file again in a later answer.",
	other: "This file was changed again since.",
};
const SAID = new Set(["file_exists", "file_changed", "no_space", "path_not_found", "outside_workspace"]);
const wordsFor = (error: unknown): string => (error instanceof RoomFilesError && SAID.has(error.code) && !error.message.includes(path.sep) ? error.message : error instanceof PersistentRoomShelfError && error.code === "file_too_large" ? "This file is too large for that." : "That didn't work. The file is as it was.");
