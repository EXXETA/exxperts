import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { renameOver, writeFileAtomic } from "@exxeta/exxperts-runtime";
import { normalizeStoredJob, persistentRoomScheduleStorePath, writePersistentRoomScheduleStore } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import type { PersistentRoomScheduleJob } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { ASK_CHAT_FILENAME, askChatFromCopy } from "./ask-chat-store.js";
import { APP_NAME, type OfferedFile, type SharedFile } from "./copy-parts.js";
import { type CopyEntry, CopyFault, fault, openCopy, type OpenCopy } from "./copy-read.js";
import { nameOnCard, NEEDED, scaffoldOf } from "./copy-room-whole.js";
import { CopyRefusal, notesIn } from "./copy-save.js";
import type { CameRoom, ComingRoom, Incoming } from "./copy-shapes.js";
import { buildReservedRoom, reserveRoomBuild, type RoomBeingBuilt, roomNameTaken } from "./persistent-agent-create.js";
import { dropStartText } from "./persistent-agent-conversation-model.js";
import { constitutionWithNewName, withNewNameInAppLines } from "./persistent-agent-rename.js";
import { markFromOutside } from "./from-outside-mark.js";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { type AgentJson, createPersistentAgentInstance, isPersistentAgentArchived, MAX_PERSISTENT_AGENT_ID_LENGTH } from "./persistent-agent-store.js";
import { allRoomsNotesCame } from "./all-rooms-notes.js";
import { readGlobalInstructions, writeGlobalInstructions } from "./persistent-room-instructions.js";
import { remoteRoomExposure } from "./request-checks.js";
import { pictureIn } from "./room-look-picture.js";
import { lookFromPage, pickLook } from "./room-look-store.js";
import { dropFolderComingIn, dropFoldersComingIn, folderComingIn, ownFolderIfNone, ownFoldersHere, takeAsOwnFolder } from "./room-own-folder.js";
import { savedPromptsPath, takeSavedPrompts } from "./saved-prompts.js";
import { readYourName, saveYourName } from "./your-name.js";

/**
 * Brings a copy in. The file is looked through first, and the person sees what is in it. What they pick is then taken out
 * beside the rooms and held against the file's own sums, and only once all of it is whole does the first room appear, each
 * in one step. So a damaged file, a full disk or a stop in the middle leaves the rooms that are here as they were.
 *
 * A room that is here is never written over: one from the copy that has its name comes beside it under another. What a
 * room may do doesn't come along, and its scheduled tasks are off: they may still run on the computer they came from.
 */

/** `called`: its name as a room here may have it (nameHere). */
interface RoomIn { room: ComingRoom; called: string; meta: AgentJson; jobs: PersistentRoomScheduleJob[]; entries: CopyEntry[]; hidden: boolean }
interface Held { now: Incoming; copy: OpenCopy | null; rooms: RoomIn[]; shared: Map<SharedFile, CopyEntry>; since: number }
let incoming: Held | null = null;
/** A copy looked at and left lies on the disk this long at most. */
const LEFT_MS = 6 * 60 * 60_000;

const placeOf = (): string => productAppStatePath("copy-coming-in");
const folderOf = (id: string): string => path.join(placeOf(), id);
const fileOf = (id: string): string => path.join(folderOf(id), "copy.zip");

export function incomingNow(): Incoming | null {
	if (incoming && Date.now() - incoming.since > LEFT_MS && incoming.now.state !== "bringing" && incoming.now.state !== "receiving") void dropIncoming(incoming.now.id);
	return incoming?.now ?? null;
}

/** What a stop in the middle left: files half brought in. No room is among them. */
export async function dropLeftovers(): Promise<void> {
	const mine = incoming?.now.id;
	for (const name of await fs.promises.readdir(placeOf()).catch((): string[] => [])) {
		if (name !== mine) await fs.promises.rm(path.join(placeOf(), name), { recursive: true, force: true }).catch(() => {});
	}
	if (ownFoldersHere()) await dropFoldersComingIn();
}

/** Room left on the disk after what is needed: a full one stops more than this. */
const SPARE_BYTES = 200 * 1024 * 1024;
export async function refuseWithoutSpace(folder: string, needed: number): Promise<void> {
	const disk = await fs.promises.statfs(folder).catch(() => null);
	if (!disk) return;
	const free = disk.bavail * disk.bsize - SPARE_BYTES;
	if (needed > free) throw new CopyRefusal(507, `There isn't enough space on this computer. This needs ${sizeInWords(needed)}, and ${sizeInWords(Math.max(0, free))} is free.`);
}
const sizeInWords = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.ceil(bytes / 1e6))} MB`);

const words = (error: unknown): string => {
	if (error instanceof CopyFault || error instanceof CopyRefusal) return error.message;
	const code = (error as NodeJS.ErrnoException)?.code;
	return code === "ENOSPC" || code === "EDQUOT" ? "The disk is full, so nothing was brought in." : "This copy couldn't be brought in. Nothing here was changed.";
};

/** Takes the file as it is sent, onto the disk, and says what is in it. */
export async function receiveCopy(from: Readable, size: number | null): Promise<Incoming> {
	if (incoming?.now.state === "bringing") throw new CopyRefusal(409, "A copy is being brought in already.");
	if (incoming) await dropIncoming(incoming.now.id);
	const id = crypto.randomUUID();
	const mine: Held = {
		now: { id, state: "receiving", error: null, madeAt: null, app: "", rooms: [], shared: [], unknown: 0, room: null, done: 0, bytes: 0, came: [], withoutFolder: 0, damagedChats: [], notIn: [] },
		copy: null, rooms: [], shared: new Map(), since: Date.now(),
	};
	incoming = mine;
	try {
		await fs.promises.mkdir(folderOf(id), { recursive: true, mode: 0o700 });
		await refuseWithoutSpace(folderOf(id), size ?? 0);
		await pipeline(from, fs.createWriteStream(fileOf(id), { flags: "wx", mode: 0o600 }));
		if (size !== null && (await fs.promises.stat(fileOf(id))).size !== size) throw fault("not whole");
		mine.now.state = "looking";
		await lookThrough(mine);
		mine.now.state = "ready";
		return mine.now;
	} catch (error) {
		if (incoming === mine) incoming = null;
		await letGo(mine);
		if (error instanceof CopyFault || error instanceof CopyRefusal) throw error;
		console.error(`[copy] a copy could not be looked at: ${(error as NodeJS.ErrnoException)?.code ?? (error as Error)?.name}`);
		throw new CopyRefusal(500, words(error));
	}
}

async function letGo(held: Held): Promise<void> {
	held.copy?.close();
	held.copy = null;
	await fs.promises.rm(folderOf(held.now.id), { recursive: true, force: true }).catch(() => {});
}

/** Puts the file away, unless it is being brought in. */
export async function dropIncoming(id: string): Promise<boolean> {
	const mine = incoming;
	if (!mine || mine.now.id !== id || mine.now.state === "bringing") return false;
	incoming = null;
	await letGo(mine);
	return true;
}

const MOST_ROOMS = 2000;
const MOST_ROOM_JSON = 1024 * 1024, MOST_TASKS = 8 * 1024 * 1024, MOST_MEMORY = 16 * 1024 * 1024, MOST_PICTURE = 400_000;

async function jsonOf(copy: OpenCopy, entry: CopyEntry, most: number): Promise<unknown> {
	try {
		return JSON.parse((await copy.words(entry.entry, most)).toString("utf8"));
	} catch (error) {
		throw error instanceof CopyFault ? error : fault("damaged");
	}
}

/** Reads the file's list and each room's own card, so the page shows what the rooms are and not what the list claims. */
async function lookThrough(mine: Held): Promise<void> {
	const copy = await openCopy(fileOf(mine.now.id));
	mine.copy = copy;
	const byRoom = new Map<string, CopyEntry[]>();
	for (const each of copy.entries) {
		if (each.at.of === "all rooms") mine.shared.set(each.at.file, each);
		else if (byRoom.has(each.at.room)) byRoom.get(each.at.room)!.push(each);
		else byRoom.set(each.at.room, [each]);
	}
	if (byRoom.size > MOST_ROOMS) throw fault("too big");
	const here = new Map(listPersistentAgentIds().flatMap((id) => {
		const meta = createPersistentAgentInstance(id).readAgentJson();
		return meta ? [[id, meta] as const] : [];
	}));
	const names = new Set<string>();
	for (const [id, entries] of byRoom) {
		const place = (of: CopyEntry["at"]["of"], at?: string) => entries.find((each) => each.at.of === of && (at === undefined || ("place" in each.at && each.at.place === at)));
		const [card, role, memory] = NEEDED.map((file) => place("room", file)), said = copy.contents.rooms.find((room) => room?.id === id);
		if (!card || !memory || !role || !said) throw fault("damaged");
		const meta = (await jsonOf(copy, card, MOST_ROOM_JSON)) as AgentJson;
		const name = nameOnCard(id, meta);
		if (name === null) throw fault("damaged");
		const list = place("tasks"), picture = place("door");
		const jobs = list ? (((await jsonOf(copy, list, MOST_TASKS)) as { jobs?: unknown }).jobs ?? []) : [];
		const same = [...here].find(([there, its]) => its.createdAt === meta.createdAt && (there === id || there.startsWith(`${id}-`)));
		const archived = isPersistentAgentArchived(meta);
		const called = nameHere(name), free = archived ? called : freeName(called, names);
		names.add(free.toLowerCase());
		const png = picture ? `data:image/png;base64,${(await copy.words(picture.entry, MOST_PICTURE)).toString("base64")}` : null;
		mine.rooms.push({
			meta, called, entries, hidden: said.hidden === true,
			jobs: (Array.isArray(jobs) ? jobs : []).flatMap((job) => {
				try {
					return [normalizeStoredJob(job)];
				} catch {
					return [];
				}
			}),
			room: {
				id, name, archived, look: lookFromPage(said.look), picture: png && pictureIn(png) ? png : null,
				notes: notesIn((await copy.words(memory.entry, MOST_MEMORY)).toString("utf8")),
				files: entries.filter(({ at }) => at.of === "room" && at.place.startsWith("files/")).length,
				folderFiles: entries.filter(({ at }) => at.of === "folder").length,
				tasks: 0, lastUsed: Number.isFinite(said.lastUsed) ? said.lastUsed : null,
				bytes: entries.reduce((sum, { entry }) => sum + entry.uncompressedSize, 0),
				here: same ? String(same[1].displayName) : null, becomes: free === name ? null : free,
			},
		});
		const last = mine.rooms[mine.rooms.length - 1]!;
		last.room.tasks = last.jobs.length;
	}
	if (mine.rooms.length === 0) throw fault("not a copy");
	const order = new Map(copy.contents.rooms.map((room, index) => [room?.id, index]));
	mine.rooms.sort((a, b) => (order.get(a.room.id) ?? 0) - (order.get(b.room.id) ?? 0));
	Object.assign(mine.now, { madeAt: copy.contents.madeAt, app: copy.contents.app.slice(0, 40), rooms: mine.rooms.map(({ room }) => room), unknown: copy.unknown, shared: [...mine.shared.keys()].filter(missingHere) });
}

const askFolder = (): string => productAppStatePath("ask-your-rooms");
const missingHere = (file: SharedFile): file is OfferedFile => {
	// Not offered by itself: it comes with the instructions whose lines it names (placeShared).
	if (file === "all-rooms/notes.json") return false;
	if (file === "all-rooms/instructions.md") return readGlobalInstructions().text === "";
	if (file === "all-rooms/your-name.json") return readYourName() === null;
	if (file === "all-rooms/saved-prompts.json") return !fs.existsSync(savedPromptsPath());
	return !fs.existsSync(path.join(askFolder(), ASK_CHAT_FILENAME));
};

/** A new room may be called "#1 Sales", though no room is given such a name later, or one that starts a comment: it could be read as a heading of the room's own texts. One that comes in goes without that start. */
const nameHere = (name: string): string => name.replace(/^(?:#|<!--|\s)+/, "") || "Room";

/** A name no room here has, nor one that comes along: "Finance (2)" beside "Finance". */
export function freeName(name: string, taken: ReadonlySet<string>): string {
	for (let count = 1; ; count += 1) {
		const tried = count === 1 ? name : `${name} (${count})`;
		if (!taken.has(tried.toLowerCase()) && !roomNameTaken(tried)) return tried;
	}
}

// --- Bringing in ----------------------------------------------------------------------------------

/** Brings in these rooms, and what belongs to all rooms where it is wanted. It answers at once; incomingNow() says how far it is. */
export function bringIn(id: string, wanted: readonly string[], shared: boolean): Incoming {
	const mine = incoming;
	if (!mine || mine.now.id !== id) throw new CopyRefusal(410, "This copy isn't here any more. Choose the file again.");
	if (mine.now.state !== "ready") throw new CopyRefusal(409, "A copy is being brought in already.");
	const rooms = mine.rooms.filter(({ room }) => wanted.includes(room.id));
	if (rooms.length === 0 && !(shared && mine.now.shared.length)) throw new CopyRefusal(400, "Choose at least one room.");
	Object.assign(mine.now, { state: "bringing", done: 0, bytes: rooms.reduce((sum, { room }) => sum + room.bytes, 0), room: rooms[0]?.room.name ?? null });
	void bring(mine, rooms, shared).then(
		() => { mine.now.state = "done"; },
		(error: unknown) => {
			console.error(`[copy] a copy could not be brought in: ${error instanceof CopyFault ? error.why : (error as NodeJS.ErrnoException)?.code ?? (error as Error)?.message}`);
			// Rooms that are in place are whole, and stay: the page names them.
			Object.assign(mine.now, { state: "failed", error: mine.now.came.length ? "Not every room could be brought in. Those named here are complete." : words(error) });
		},
	).finally(() => letGo(mine));
	return mine.now;
}

async function bring(mine: Held, rooms: RoomIn[], shared: boolean): Promise<void> {
	const { now, copy } = mine, withFolders = ownFoldersHere() && rooms.some(({ room }) => room.folderFiles > 0);
	const staged = path.join(folderOf(now.id), "rooms"), folders = withFolders ? folderComingIn(now.id) : null;
	try {
		for (const place of folders ? [folderOf(now.id), folders] : [folderOf(now.id)]) await refuseWithoutSpace(place, now.bytes);
		const outside: string[] = [];
		for (const [index, each] of rooms.entries()) {
			now.room = each.room.name;
			const dir = path.join(staged, String(index)), folder = folders ? path.join(folders, String(index)) : null;
			await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
			for (const one of each.entries) {
				if (one.at.of === "room") await takeOut(copy!, { place: one.at.place, entry: one.entry }, dir, now, one.at.place.startsWith("files/") ? "theirs" : "the app's", outside);
				else if (one.at.of === "folder" && folder) await takeOut(copy!, { place: one.at.place, entry: one.entry }, folder, now, "theirs", outside);
			}
			const chats = await makeReady(dir, each);
			if (chats) now.damagedChats.push({ room: each.room.name, chats });
			if (!folder && each.room.folderFiles) now.withoutFolder += 1;
		}
		await markFromOutside(outside);
		const all = shared ? await sharedWords(mine) : new Map<SharedFile, string>();
		// From here on rooms appear.
		now.room = null;
		// Each is taken off once it is in: what stays, the page names.
		now.notIn = [...all.keys()].filter(missingHere);
		for (const [index, each] of rooms.entries()) {
			const folder = folders && each.room.folderFiles ? path.join(folders, String(index)) : null;
			now.came.push(placeRoom(each, path.join(staged, String(index)), folder));
			await new Promise((resolve) => setImmediate(resolve));
		}
		placeShared(all, new Map(rooms.map(({ room }, index) => [room.id, now.came[index]!.id])), now);
	} finally {
		if (folders) await dropFolderComingIn(now.id);
	}
}

/** What Windows refuses in a name, though a Mac or Linux takes it. */
export function nameOnThisDisk(name: string, windows = process.platform === "win32"): string {
	if (!windows) return name;
	const kept = name.replace(/[<>:"|?*]/g, "_").replace(/[. ]+$/, "") || "_";
	return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i.test(kept) ? `_${kept}` : kept;
}

/** Takes one file out of a copy, never over another and never through a link. */
export async function takeOut(copy: Pick<OpenCopy, "read">, { place, entry }: { place: string; entry: CopyEntry["entry"] }, root: string, now: { done: number }, whose: "theirs" | "the app's", outside: string[]): Promise<void> {
	const parts = place.split("/");
	if (whose === "the app's" && !parts.every((part) => APP_NAME.test(part))) throw fault("unsafe");
	const names = whose === "theirs" ? parts.map((part) => nameOnThisDisk(part)) : parts;
	const folder = path.join(root, ...names.slice(0, -1)), last = names[names.length - 1]!;
	await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
	const { name: stem, ext } = path.parse(last);
	for (let count = 1; ; count += 1) {
		const file = path.join(folder, count === 1 ? last : `${stem} (${count})${ext}`);
		// Two names that differ only by a capital are one on most Macs and on Windows. A folder in a file's place counts too.
		if (fs.existsSync(file)) {
			if (whose === "theirs" && count < 1000) continue;
			throw fault("unsafe");
		}
		const from = await copy.read(entry), before = now.done;
		from.on("data", (bytes: Buffer) => { now.done += bytes.length; });
		// A plain file for its owner, whatever it was: a program among them starts only once its person says so.
		await pipeline(from, fs.createWriteStream(file, { flags: "wx", mode: 0o600, flush: whose === "the app's" }));
		now.done = before + entry.uncompressedSize;
		if (whose === "theirs") {
			const changed = entry.getLastModDate();
			if (Number.isFinite(changed.getTime())) await fs.promises.utimes(file, changed, changed).catch(() => {});
			outside.push(file);
		}
		return;
	}
}

interface ChatFile { agentId?: unknown; pendingHandoffs?: unknown; runtime?: { kind?: unknown; bootPromptSnapshotRelPath?: unknown; bootPromptSha256?: unknown } }
/** Makes a room's files, taken out and whole, ones this app would have written: nothing waits to be sent, and what a chat starts on is made here, not taken from the file, where nobody would see it. A chat whose file is damaged, as it was where the copy was made, stays away, and the room comes without it. Answers how many did. */
async function makeReady(dir: string, { meta }: RoomIn): Promise<number> {
	let damaged = 0;
	await fs.promises.rm(path.join(dir, "agent.json"), { force: true });
	const threads = path.join(dir, "runtime", "threads");
	for (const name of await fs.promises.readdir(threads).catch((): string[] => [])) {
		const file = path.join(threads, name), text = await fs.promises.readFile(file, "utf8");
		let thread: ChatFile | null = null;
		try {
			thread = JSON.parse(text) as ChatFile | null;
		} catch { /* no chat */ }
		if (!thread || typeof thread !== "object" || (thread.agentId !== undefined && thread.agentId !== meta.id) || !dropStartText(dir, path.basename(name, ".json"), thread.runtime)) {
			await fs.promises.rm(file);
			await fs.promises.rm(path.join(dir, "runtime", "pi-sessions", `${path.basename(name, ".json")}.boot-prompt.txt`), { force: true });
			damaged += 1;
			continue;
		}
		delete thread.pendingHandoffs;
		writeFileAtomic(file, `${JSON.stringify(thread, null, 2)}\n`);
	}
	// Open on a chat that isn't there, the room would take no message: it keeps a new room's own start, with none open.
	const state = path.join(dir, "runtime", "state.json");
	const open = await fs.promises.readFile(state, "utf8").then((text) => (JSON.parse(text) as { activeThreadId?: unknown } | null)?.activeThreadId).catch(() => undefined);
	if (typeof open === "string" && !(await fs.promises.readdir(threads).catch((): string[] => [])).includes(`${open}.json`)) await fs.promises.rm(state, { force: true });
	return damaged;
}

/** The room under a new id in its own files: ids stand in fields of their own, and in one line of its two texts. */
function withNewId(dir: string, oldId: string, newId: string): void {
	const field = new RegExp(`("(?:agentId|roomId|id)"\\s*:\\s*)"${oldId}"`, "g");
	for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
		const folder = entry.parentPath ?? (entry as fs.Dirent & { path: string }).path, file = path.join(folder, entry.name);
		if (!entry.isFile() || !entry.name.endsWith(".json") || path.relative(dir, file).split(path.sep)[0] === "files") continue;
		const text = fs.readFileSync(file, "utf8"), next = text.replace(field, (_all, before: string) => `${before}"${newId}"`);
		if (next !== text) writeFileAtomic(file, next);
	}
	changeText(path.join(dir, "L1a.md"), (text) => text.replace(`Persistent agent id: \`${oldId}\``, `Persistent agent id: \`${newId}\``));
	changeText(path.join(dir, "L1b", "current.md"), (text) => text.replace(new RegExp(`^- Persistent agent id: ${oldId}$`, "m"), `- Persistent agent id: ${newId}`));
}

function changeText(file: string, change: (text: string) => string | null): void {
	const text = fs.readFileSync(file, "utf8"), next = change(text);
	if (next !== null && next !== text) writeFileAtomic(file, next);
}

/** Moves what came over a new room's own start, folder by folder; a folder the start left empty goes over whole. */
function moveOver(from: string, to: string): void {
	for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
		const source = path.join(from, entry.name), target = path.join(to, entry.name), there = fs.lstatSync(target, { throwIfNoEntry: false });
		if (entry.isDirectory() && there?.isDirectory()) {
			if (fs.readdirSync(target).length > 0) {
				moveOver(source, target);
				continue;
			}
			fs.rmdirSync(target);
		} else if (there) fs.rmSync(target, { recursive: true, force: true });
		renameOver(source, target);
	}
}

/** Builds the room aside, from a new room's start and what came, and puts it in place in one step. */
function placeRoom({ room, called, meta, jobs, hidden }: RoomIn, dir: string, folder: string | null): CameRoom {
	const name = room.archived ? called : freeName(called, new Set());
	let tried = 0;
	const nextId = (): string => {
		tried += 1;
		const end = tried === 1 ? "" : `-${tried}`;
		return `${room.id.slice(0, MAX_PERSISTENT_AGENT_ID_LENGTH - end.length)}${end}`;
	};
	// An archived room may share its name, and a room is archived only once it is there: it is reserved under a free one.
	const build = reserveRoomBuild({ ...scaffoldOf(meta), displayName: freeName(called, new Set()) }, { newId: nextId });
	const off = jobs.map(({ setUpBy: _by, requestId: _request, ...job }) => ({ ...job, enabled: false }));
	buildReservedRoom(build, {
		fill: (built: RoomBeingBuilt) => {
			const card = JSON.parse(fs.readFileSync(path.join(built.dir, "agent.json"), "utf8")) as AgentJson;
			if (built.agentId !== room.id) withNewId(dir, room.id, built.agentId);
			if (name !== room.name) {
				changeText(path.join(dir, "L1a.md"), (text) => constitutionWithNewName(text, room.name, name).l1a);
				changeText(path.join(dir, "L1b", "current.md"), (text) => withNewNameInAppLines(text, room.name, name));
			}
			moveOver(dir, built.dir);
			const kept: Partial<AgentJson> = {
				displayName: name, createdAt: meta.createdAt, updatedAt: Number.isFinite(meta.updatedAt) ? meta.updatedAt : meta.createdAt,
				...(typeof meta.lastCheckpointId === "string" ? { lastCheckpointId: meta.lastCheckpointId.slice(0, 200) } : {}),
				...(room.archived ? { archivedAt: Number(meta.archivedAt), ...(typeof meta.archivedChatId === "string" ? { archivedChatId: meta.archivedChatId.slice(0, 200) } : {}) } : {}),
			};
			writeFileAtomic(path.join(built.dir, "agent.json"), `${JSON.stringify({ ...card, ...kept }, null, 2)}\n`);
			const store = { persistentAgentsRoot: built.storageRoot };
			if (folder) takeAsOwnFolder(built.agentId, folder, store);
			else ownFolderIfNone(built.agentId, store);
		},
		beforeRename: (built) => {
			if (hidden) remoteRoomExposure.setExposed(built.agentId, false);
			// Before the room is there, and switched off: no look at what is due can find them on.
			fs.rmSync(path.dirname(persistentRoomScheduleStorePath(built.agentId)), { recursive: true, force: true });
			if (off.length) writePersistentRoomScheduleStore({ version: 1, roomId: built.agentId, jobs: off });
		},
	});
	const look = lookFromPage(room.look), picture = room.picture ? pictureIn(room.picture) ?? undefined : undefined;
	if (look && (look.sign.is !== "picture" || picture)) {
		try {
			pickLook(build.agentId, look, look.sign.is === "picture" ? picture : undefined);
		} catch { /* it then gets a door as every new room does */ }
	}
	return { id: build.agentId, name, archived: room.archived, tasks: off.map(({ id, name: called }) => ({ id, name: called })) };
}

const MOST_SHARED = 32 * 1024 * 1024;
async function sharedWords(mine: Held): Promise<Map<SharedFile, string>> {
	const found = new Map<SharedFile, string>();
	for (const file of [...mine.now.shared, ...(mine.now.shared.includes("all-rooms/instructions.md") && mine.shared.has("all-rooms/notes.json") ? ["all-rooms/notes.json" as const] : [])]) {
		const text = (await mine.copy!.words(mine.shared.get(file)!.entry, MOST_SHARED)).toString("utf8");
		if (file.endsWith(".json")) {
			try {
				JSON.parse(text);
			} catch {
				throw fault("damaged");
			}
		}
		found.set(file, text);
	}
	return found;
}

function placeShared(words: ReadonlyMap<SharedFile, string>, came: ReadonlyMap<string, string>, now: Incoming): void {
	for (const [file, text] of words) {
		if (!missingHere(file)) continue;
		try {
			if (file === "all-rooms/instructions.md") {
				writeGlobalInstructions(text);
				allRoomsNotesCame(words.get("all-rooms/notes.json") ?? "", came);
			}
			else if (file === "all-rooms/your-name.json") saveYourName((JSON.parse(text) as { name?: unknown }).name);
			else if (file === "all-rooms/saved-prompts.json") takeSavedPrompts(text);
			else {
				fs.mkdirSync(askFolder(), { recursive: true, mode: 0o700 });
				writeFileAtomic(path.join(askFolder(), ASK_CHAT_FILENAME), askChatFromCopy(text, came));
			}
		} catch (error) {
			// The rooms are in; one of these missing is as it was before.
			console.error(`[copy] ${file} could not be brought in: ${(error as NodeJS.ErrnoException)?.code ?? (error as Error)?.name}`);
			if (missingHere(file)) continue;
		}
		now.notIn = now.notIn.filter((each) => each !== file);
	}
}
