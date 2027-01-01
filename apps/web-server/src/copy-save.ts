import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { persistentRoomScheduleStorePath, readPersistentRoomScheduleStore } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { ASK_CHAT_FILENAME } from "./ask-chat-store.js";
import { comesBack, CONTENTS_FILE, COPY_FORM, type CopyContents, deckNamed, doorOf, inFolder, inRoom, ownPart, READ_ME_FILE, roomFolderGoes, roomPartGoes, SHARED_FILES, tasksOf } from "./copy-parts.js";
import { MOST_ENTRIES } from "./copy-read.js";
import { nameOnCard, NEEDED } from "./copy-room-whole.js";
import type { CopyWhat, DownloadEnd, LastCopy, Saving, StaysOut } from "./copy-shapes.js";
import { type ZipEntry, ZipWriter } from "./copy-zip.js";
import { readMailWaits } from "./everyday-apps/mail-waits.js";
import { readFolderWaits } from "./folder-waits/folder-waits.js";
import { refuseWhileForgetWaits, withRoomSaveLock } from "./memory-commit.js";
import { persistentAgentIdsIfReadable } from "./persistent-agent-status.js";
import { createPersistentAgentInstance, isPersistentAgentArchived, PERSISTENT_AGENTS_ROOT } from "./persistent-agent-store.js";
import { readPersistentRoomLastUsed } from "./persistent-room-last-used.js";
import { persistentRoomWorkspaceDefaultPath, readPersistentRoomDefaultCapabilityPolicy } from "./persistent-room-workspace-policy.js";
import { allRoomsNotesPath } from "./all-rooms-notes.js";
import { globalInstructionsPath } from "./persistent-room-instructions.js";
import { remoteRoomExposure } from "./request-checks.js";
import { isLinkedRoomId } from "./room-content-source.js";
import { keynoteDeck } from "./room-files.js";
import { OWN_FOLDER_FILE } from "./own-folder-names.js";
import { pictureFile } from "./room-look-picture.js";
import { lookOfRoom } from "./room-look-store.js";
import { isOwnFolder, ownFolderOf } from "./room-own-folder.js";
import { plainWords } from "./plain-words.js";
import { settleRoom } from "./room-settle.js";
import { savedPromptsPath } from "./saved-prompts.js";
import { readYourName, yourNamePath } from "./your-name.js";
import { readAppVersion } from "./whats-new.js";

/**
 * Saves a copy of the app: one zip a person can open and look into, with every room, sent as it is made. Which files go
 * along is copy-parts.ts's to say. A room at work is copied as it stands on the disk at that moment, which is what a
 * power cut would leave too, and what every room starts again from.
 */

export interface CopyPlan extends CopyWhat { entries: ZipEntry[] }

/** The other work of the server goes on between two folders read. */
const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export interface Found { place: string; file: string; bytes: number }

const isGone = (error: unknown): boolean => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException)?.code ?? "");

/** The files under a folder that go along, never through a link. `whole`: what the disk doesn't give is a fault; else `unread` hears of each file and folder of it, a folder with a slash behind. */
export async function walk(root: string, place: string, goes: (place: string, name: string, folder: boolean) => boolean, link: () => void, found: Found[], { whole = false, unread }: { whole?: boolean; unread?: (place: string) => void } = {}): Promise<void> {
	let entries: fs.Dirent[];
	try {
		entries = await fs.promises.readdir(path.join(root, place), { withFileTypes: true });
	} catch (error) {
		// Not there, or gone since. One the disk doesn't give would go missing in the copy without a word.
		if (isGone(error)) return;
		if (whole) throw error;
		return unread?.(`${place || path.basename(root)}/`);
	}
	for (const entry of entries) {
		const at = place ? `${place}/${entry.name}` : entry.name;
		const folder = entry.isDirectory();
		if (!folder && !entry.isFile()) {
			if (goes(at, entry.name, false)) link();
		} else if (!goes(at, entry.name, folder)) continue;
		else if (folder) await walk(root, at, goes, link, found, { whole, unread });
		else {
			const file = path.join(root, at);
			try {
				const stat = await fs.promises.lstat(file);
				if (stat.isFile()) found.push({ place: at, file, bytes: stat.size });
			} catch (error) {
				// Bytes that are no letters, as old Linux disks have them: the sign that stands for them leads to no file.
				if (isGone(error) && at.includes("\ufffd")) unread?.(at);
				else if (isGone(error)) continue;
				else if (whole) throw error;
				else unread?.(at);
			}
		}
	}
	await breathe();
}

const textOf = (file: string): Promise<string> => fs.promises.readFile(file, "utf8").catch(() => "");
/** Kept notes: what the room knows, without the conversations not yet turned into notes. */
export const notesIn = (memory: string): number => memory.split(/^## Recent Context/m)[0]!.match(/^<!-- e: (?=[^\n]*\bid=)/gm)?.length ?? 0;

export class CopyRefusal extends Error {
	constructor(readonly status: number, message: string) { super(message); }
}

/**
 * What a room's memory is made of, its notes, the archive and what it keeps beside them: read in one go while no save of
 * the room runs. Read one after the other as the copy goes out, a note moved between two of them meanwhile stood in neither.
 */
const readTogether = (place: string): boolean => /^(?:[^/]+|(?:L1b|runtime)\/[^/]+|L1b\/archive\/(?:entries\.md|forgotten-notes\.json))$/.test(place);

const notNow = (what: string): CopyRefusal => new CopyRefusal(409, `Not everything in ${what} can be read right now, so no copy was made. Try again in a moment.`);
/** What a file of the app's holds, null where there is none. One that is there and isn't given is no reason to leave it out: then there is no copy (`refusal`). */
async function heldIn(file: string, refusal: () => CopyRefusal): Promise<Buffer | null> {
	try {
		return await fs.promises.readFile(file);
	} catch (error) {
		if (isGone(error)) return null;
		throw refusal();
	}
}

/** How many of the files that stay out are named; the others are counted. */
const MOST_NAMED = 5;
const isJson = (words: Buffer): boolean => {
	try {
		JSON.parse(words.toString("utf8"));
		return true;
	} catch {
		return false;
	}
};

function leaveOut(out: StaysOut, room: string | null, place: string): void {
	// Its end says which file it is. No sign of a name may turn or break the line it is said in.
	const shown = [...plainWords(place).trim()];
	if (out.files.length < MOST_NAMED) out.files.push({ room, place: shown.length > 80 ? `…${shown.slice(-80).join("")}` : shown.join("") });
	else out.more += 1;
}

/** Everything a copy made now would hold. It reads folders, and of files each room's memory. */
export async function planCopy(): Promise<CopyPlan> {
	const plan: CopyPlan = { rooms: [], bytes: 0, files: 0, leftHere: { keys: 0, madeAgain: 0, links: 0, otherFolders: 0 }, staysOut: { rooms: [], files: [], more: 0 }, madeAt: Date.now(), entries: [] };
	const add = (name: string, { file, bytes }: Found): void => {
		plan.entries.push({ name, file });
		plan.bytes += bytes;
		plan.files += 1;
	};
	const ids = persistentAgentIdsIfReadable();
	// Without a folder there is no room yet; one that isn't given holds rooms that nobody would miss in the copy until they are needed.
	if (ids === null && !fs.statSync(PERSISTENT_AGENTS_ROOT, { throwIfNoEntry: false })) return plan;
	if (ids === null) throw new CopyRefusal(409, "Your rooms can't be read right now, so no copy was made. Try again in a moment.");
	for (const id of ids) {
		if (isLinkedRoomId(id)) continue;
		const instance = createPersistentAgentInstance(id), here = async (file: string) => await heldIn(file, () => notNow(id));
		const card = await here(path.join(instance.rootDir, "agent.json")), meta = card && isJson(card) ? instance.readAgentJson() : null;
		if (!meta) {
			// A folder with none of these is no room.
			for (const file of NEEDED) if (await here(path.join(instance.rootDir, file))) {
				plan.staysOut.rooms.push(id);
				break;
			}
			continue;
		}
		// A temporary chat goes for good, so no copy holds it.
		if (meta.temporary) continue;
		const name = String(meta.displayName || id), staysOut = (place: string): void => leaveOut(plan.staysOut, name, place), its = async (file: string) => await heldIn(file, () => notNow(name));
		const found: Found[] = [];
		const held = new Map<string, Buffer>();
		await withRoomSaveLock(id, async () => {
			try {
				settleRoom(id);
			} catch { /* a save that can't be finished now is finished when the room is next opened */ }
			try {
				refuseWhileForgetWaits(instance.rootDir);
			} catch {
				throw new CopyRefusal(409, `${meta.displayName} is still forgetting something. Try again in a moment.`);
			}
			try {
				await walk(instance.rootDir, "", (place, _name, folder) => (folder ? roomFolderGoes(place) : roomPartGoes(place)), () => { plan.leftHere.links += 1; }, found, { whole: true, unread: staysOut });
				for (const { place, file } of found) if (readTogether(place)) held.set(place, await fs.promises.readFile(file));
			} catch {
				throw notNow(name);
			}
		});
		if (nameOnCard(id, meta) === null || !NEEDED.every((file) => found.some(({ place }) => place === file))) {
			plan.staysOut.rooms.push(name);
			continue;
		}
		const taken = (files: Found[], at: (room: string, place: string) => string): Found[] => files.filter(({ place }) => comesBack(at(id, place)) || (staysOut(place), false));
		const ownRecord = await its(path.join(instance.rootDir, OWN_FOLDER_FILE));
		await its(persistentRoomWorkspaceDefaultPath(id));
		const own: Found[] = [], policy = readPersistentRoomDefaultCapabilityPolicy(id), root = policy?.roots[0]?.path;
		// The room's own folder also while it works in another: going back finds the files there.
		const folder = policy && isOwnFolder(policy) && root ? root : ownFolderOf(id);
		if (ownRecord && !folder) staysOut(OWN_FOLDER_FILE);
		if (policy && !isOwnFolder(policy)) plan.leftHere.otherFolders += 1;
		if (folder) await walk(folder, "", (place, name) => {
			const part = deckNamed(name) && keynoteDeck(path.join(folder, place)) ? "goes" : ownPart(name);
			if (part === "key") plan.leftHere.keys += 1;
			else if (part === "made again") plan.leftHere.madeAgain += 1;
			return part === "goes";
		}, () => { plan.leftHere.links += 1; }, own, { unread: staysOut });
		let tasks = 0;
		await its(persistentRoomScheduleStorePath(id));
		try {
			tasks = readPersistentRoomScheduleStore(id).jobs.length;
		} catch {
			staysOut(path.basename(persistentRoomScheduleStorePath(id)));
		}
		const places = new Set(own.map(({ place }) => place));
		for (const each of own) {
			// No copy holds a control sign in a name (copy-parts.ts), such as a line break.
			let place = each.place.replace(/[\u0000-\u001f\u007f]/g, "_");
			if (place !== each.place) while (places.has(place)) place += "_";
			places.add(place);
			each.place = place;
		}
		const before = plan.bytes, room = taken(found, inRoom), theirs = taken(own, inFolder);
		for (const each of room) {
			const words = held.get(each.place);
			if (!words) {
				add(inRoom(id, each.place), each);
				continue;
			}
			plan.entries.push({ name: inRoom(id, each.place), words });
			plan.bytes += words.length;
			plan.files += 1;
		}
		for (const each of theirs) add(inFolder(id, each.place), each);
		if (tasks) plan.entries.push({ name: tasksOf(id), file: persistentRoomScheduleStorePath(id) });
		const door = pictureFile(id), picture = door && await its(door);
		if (picture) plan.entries.push({ name: doorOf(id), words: picture });
		const used = readPersistentRoomLastUsed(id);
		const waits = readFolderWaits(id).length + readMailWaits(id).length;
		if (waits) plan.leftHere.waits = (plan.leftHere.waits ?? 0) + waits;
		plan.rooms.push({
			id, name: String(meta.displayName ?? ""), createdAt: Number(meta.createdAt) || 0, archived: isPersistentAgentArchived(meta), hidden: remoteRoomExposure.isHidden(id), look: lookOfRoom(id).look ?? null,
			notes: notesIn(await textOf(path.join(instance.rootDir, "L1b", "current.md"))), files: room.filter(({ place }) => place.startsWith("files/")).length, tasks, lastUsed: used ? Date.parse(used.lastUsedAt) : null,
			folderFiles: folder ? theirs.length : null, bytes: plan.bytes - before,
		});
	}
	// Without a room there is no copy.
	if (plan.rooms.length === 0) return plan;
	for (const [name, file] of [[SHARED_FILES[0], globalInstructionsPath()], [SHARED_FILES[1], yourNamePath()], [SHARED_FILES[2], path.join(productAppStatePath("ask-your-rooms"), ASK_CHAT_FILENAME)], [SHARED_FILES[3], allRoomsNotesPath()], [SHARED_FILES[4], savedPromptsPath()]] as const) {
		const words = await heldIn(file, () => new CopyRefusal(409, "What belongs to all rooms can't be read right now, so no copy was made. Try again in a moment."));
		// A name that was taken back leaves its file, with the names before it.
		if (!words || (name === SHARED_FILES[1] && isJson(words) && !readYourName())) continue;
		if (name.endsWith(".json") && !isJson(words)) leaveOut(plan.staysOut, null, path.basename(name));
		else add(name, { place: name, file, bytes: words.length });
	}
	// With its own list and the page to read first.
	if (plan.entries.length + 2 > MOST_ENTRIES) throw new CopyRefusal(409, "There are more files in your rooms' folders than a copy can hold.");
	return plan;
}

const README = `This is a copy of exxperts: your rooms with their memory, files, chats and scheduled tasks.

To bring it in, open exxperts on the other computer, go to Settings, Privacy and data, Copy and move, and choose this file.
To look inside without exxperts, give a copy of it the ending .zip and open that.

Not in here: sign-ins, keys, passwords and what the room browsers were signed in to.
Nor are earlier versions of files, and files you deleted: those stay on the computer this copy was made on.
Nor are tasks that start when a file or a mail comes: make them again on the other computer.
What you wrote in a chat is in here, so a password you typed there is too. Anyone who has this file can read it.

rooms/<a room>/own folder holds the files the room made. rooms/<a room>/room/files holds the files from its chat.
`;

// --- The one under way, and the last one ----------------------------------------------------------

let saving: (Saving & { plan: CopyPlan; asked: number }) | null = null;
/** How long a copy asked for waits for its download to start. */
const WAITS_MS = 2 * 60_000;

const lastFile = (): string => productAppStatePath("last-copy.json");
export function lastCopy(): LastCopy | null {
	try {
		const { at, size, rooms, kept } = JSON.parse(fs.readFileSync(lastFile(), "utf8")) as LastCopy;
		return typeof at === "string" && Number.isFinite(Date.parse(at)) && Number.isFinite(size) && Number.isInteger(rooms) ? { at, size, rooms, kept: kept === true } : null;
	} catch {
		return null;
	}
}
function keepLast(last: LastCopy): void {
	try {
		writeFileAtomic(lastFile(), `${JSON.stringify(last)}\n`);
	} catch { /* the copy is whole; only the line that says when is missing */ }
}
/** Copies handed to the desktop app whose save window may still be open: each until the app says how it ended. */
const handedOver = new Map<string, Pick<LastCopy, "size" | "rooms">>();

export function savingNow(): Saving | null {
	if (saving?.state === "waiting" && Date.now() - saving.asked > WAITS_MS) saving = null;
	if (!saving) return null;
	const { plan: _plan, asked: _asked, ...now } = saving;
	return now;
}

/** A copy to be fetched once, under a name only this page knows: a link on some website can't start one. `told`: its page is in a desktop app that says how the download ends. */
export async function askForCopy(told = false): Promise<Saving> {
	if (savingNow()?.state === "saving") throw new CopyRefusal(409, "A copy is being saved already.");
	const plan = await planCopy();
	if (plan.rooms.length === 0) throw new CopyRefusal(409, plan.staysOut.rooms.length ? "None of your rooms can be read, so no copy was made." : "There are no rooms to copy yet.");
	if (savingNow()?.state === "saving") throw new CopyRefusal(409, "A copy is being saved already.");
	saving = { id: crypto.randomUUID(), state: "waiting", told, room: null, roomNumber: 0, rooms: plan.rooms.length, read: 0, bytes: plan.bytes, size: 0, missed: 0, staysOut: plan.staysOut, plan, asked: Date.now() };
	return savingNow()!;
}

export const copyFileName = (now = new Date()): string => `Exxperts copy ${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}.exxperts`;

/** The copy's bytes, for the one that asked for it; null when it isn't waiting under this name. */
export function copyBytes(id: string): AsyncGenerator<Buffer> | null {
	if (savingNow()?.state !== "waiting" || saving!.id !== id) return null;
	const mine = saving!;
	mine.state = "saving";
	return bytesOfCopy(mine);
}

/** The one that fetched it is gone: what isn't saved by now won't be. */
export function copyLeft(id: string): void {
	if (saving?.id === id && saving.state === "saving") saving.state = "stopped";
}

/** How its download ended, from the desktop app, whose person may have pressed Cancel in the save window long after all of it was sent. False for one it knows nothing of. */
export function copyEnded(id: string, how: DownloadEnd): boolean {
	const its = handedOver.get(id), mine = saving?.id === id ? saving : null;
	handedOver.delete(id);
	if (how === "completed") {
		if (!its) return false;
		keepLast({ at: new Date().toISOString(), ...its, kept: true });
		if (mine) mine.state = "saved";
	} else if (mine) mine.state = how === "cancelled" ? "cancelled" : "failed";
	return its !== undefined || mine !== null;
}

/** A file that was there when the copy was asked for and isn't in it: one deleted since is missed by nobody, one of its person's is named, and without one of the app's, such as a chat, there is no copy. */
async function missing(name: string, file: string, room: string | null, out: StaysOut): Promise<void> {
	const now = await fs.promises.lstat(file).catch((error: unknown) => (isGone(error) ? null : "closed" as const));
	if (now === null) return;
	const theirs = /^rooms\/[^/]+\/(?:own folder|room\/files)\//.exec(name);
	if (!theirs && (now === "closed" || !now.isSymbolicLink())) throw new Error("a file of the app's can't be read");
	leaveOut(out, room, theirs ? name.slice(theirs[0].length) : path.basename(name));
}

async function* bytesOfCopy(mine: NonNullable<typeof saving>): AsyncGenerator<Buffer> {
	const zip = new ZipWriter(), { plan } = mine;
	// Everything of one room lies together, so its place in the file says how far the copy is.
	const numbers = new Map(plan.rooms.map(({ id }, index) => [id, index]));
	try {
		yield* zip.entry({ name: READ_ME_FILE, words: README });
		for (const entry of plan.entries) {
			const number = entry.name.startsWith("rooms/") ? numbers.get(entry.name.split("/")[1]!) : undefined, missed = zip.missed.length;
			if (number !== undefined) Object.assign(mine, { roomNumber: number + 1, room: plan.rooms[number]!.name });
			for await (const bytes of zip.entry(entry)) {
				Object.assign(mine, { read: zip.read, size: zip.size });
				yield bytes;
			}
			if (zip.missed.length > missed && "file" in entry) await missing(entry.name, entry.file, number === undefined ? null : plan.rooms[number]!.name, plan.staysOut);
		}
		mine.missed = zip.missed.length;
		const contents: CopyContents = { is: "exxperts copy", form: COPY_FORM, app: readAppVersion() ?? "", madeAt: new Date(plan.madeAt).toISOString(), entries: zip.entries + 1, rooms: plan.rooms };
		yield* zip.entry({ name: CONTENTS_FILE, words: JSON.stringify(contents, null, 1) });
		yield* zip.end();
		mine.size = zip.size;
		// Cancelled while its last bytes went out.
		if (mine.state !== "saving") return;
		mine.state = "sent";
		const its = { size: zip.size, rooms: plan.rooms.length };
		if (mine.told) handedOver.set(mine.id, its);
		else keepLast({ at: new Date().toISOString(), ...its, kept: false });
	} catch (error) {
		mine.state = "failed";
		console.error(`[copy] a copy could not be finished: ${(error as NodeJS.ErrnoException).code ?? (error as Error).name}`);
		throw error;
	} finally {
		// Left by its reader: a download cancelled, or a page closed.
		if (mine.state === "saving") mine.state = "stopped";
		mine.plan = { ...plan, entries: [] };
	}
}
