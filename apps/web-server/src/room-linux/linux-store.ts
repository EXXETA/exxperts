import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { productAppStatePath } from "../../../../pi-package/product-state-paths.js";
import { isValidPersistentAgentId } from "../persistent-agent-store.js";
import { DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, persistentAgentRootPath } from "../persistent-room-workspace-policy.js";
import { writeRoomJson } from "../room-box/also-allowed.js";
import { savedJsonOrThrow, savedTextOrThrow } from "../saved-text.js";
import { isSharedServer } from "../server-hooks.js";
import { fetchParts, firstDisk, PARTS_ID, PartsError, partsFor, sizeOf } from "./linux-parts.js";
import type { LinuxDownload, LinuxMiss } from "./linux-shapes.js";
import { startMachine } from "./machine-starters.js";
import { guestFile, RoomMachine } from "./room-machine.js";

/**
 * The rooms' Linux computers as this computer has them. The person gives a room
 * one in its settings, which is kept in the room's own data. The first one
 * fetches the parts and makes one disk from them; every room's computer starts as
 * a copy of that disk (room-linux.ts), and all of it goes with the last room that
 * has one. It lies in `<app data>/linux-computer`: `choice.json`, the parts while
 * they come in, `made-<id>` with the disk, the kernel and, on a Mac, the program
 * that starts it, and the rooms' own disks in `rooms`.
 */

/** Room for what a room installs and makes. The file takes only what is used. */
const DISK_BYTES = 16 * 1024 ** 3;
/** What the finished disk and the parts take while it is made. */
const SPACE_NEEDED = 1.5 * 1024 ** 3;
const SETUP_LIMIT_MS = 15 * 60_000;
/** What the built vfkit asks for: macOS 14.5. */
const OLDEST_DARWIN = [23, 5];
export interface MadeComputer {
	id: string;
	kernel: string;
	disk: string;
	starter?: string;
}

type Choice = { made?: string; /** From before rooms had a choice of their own: one switch gave one to them all. The next start writes it down for the rooms there are (`settleOldSwitch`). */ on: boolean };

const storeFolder = (): string => productAppStatePath("linux-computer");
/** Each room's own disk, by the room's id. Not in the room's data: what a room installs is no part of what it knows, and a copy of the room leaves it out. */
export const roomDisksFolder = (): string => path.join(storeFolder(), "rooms");
const madeFolder = (id: string): string => path.join(storeFolder(), `made-${id}`);

function readChoice(): Choice {
	try {
		const { on, made } = JSON.parse(fs.readFileSync(path.join(storeFolder(), "choice.json"), "utf8")) as { on?: unknown; made?: unknown };
		return { on: on === true, ...(typeof made === "string" && /^[0-9a-f]+$/.test(made) ? { made } : {}) };
	} catch {
		return { on: false };
	}
}

function saveChoice(choice: Choice): void {
	fs.mkdirSync(storeFolder(), { recursive: true, mode: 0o700 });
	writeRoomJson(path.join(storeFolder(), "choice.json"), choice);
}

/** Whether this computer can have it: a person's own Mac with macOS 14.5 or newer. `EXXPERTS_LINUX_COMPUTER=qemu` lets a Linux computer try it. */
export function linuxComputerOffered(): boolean {
	if (isSharedServer() || partsFor().length === 0) return false;
	if (process.platform !== "darwin") return process.platform === "linux" && process.env.EXXPERTS_LINUX_COMPUTER === "qemu";
	const [major, minor] = os.release().split(".").map(Number);
	return major > OLDEST_DARWIN[0] || (major === OLDEST_DARWIN[0] && minor >= OLDEST_DARWIN[1]);
}

/** The finished one, when its files are all there. */
function madeOne({ made } = readChoice()): MadeComputer | null {
	if (!made) return null;
	const folder = madeFolder(made);
	const place = (name: string) => path.join(folder, name);
	const wanted = ["disk", "kernel", ...(process.platform === "darwin" ? ["vfkit"] : [])];
	if (!wanted.every((name) => fs.existsSync(place(name)))) return null;
	return { id: made, kernel: place("kernel"), disk: place("disk"), ...(process.platform === "darwin" ? { starter: place("vfkit") } : {}) };
}

const roomChoiceFile = (roomId: string): string => path.join(persistentAgentRootPath(roomId), "runtime", "linux-computer.json");

/** What the person chose for this room: a Linux computer of its own or not. Null where they never did. */
function roomChoice(roomId: string): boolean | null {
	try {
		const { on } = JSON.parse(fs.readFileSync(roomChoiceFile(roomId), "utf8")) as { on?: unknown };
		return typeof on === "boolean" ? on : null;
	} catch {
		return null;
	}
}

/** Whether this room is to have one, made already or not. */
export const roomWantsLinux = (roomId: string): boolean => linuxComputerOffered() && (roomChoice(roomId) ?? readChoice().on);

/** The computer this room's commands run in, or null while they run on this one. */
export const linuxComputerFor = (roomId: string): MadeComputer | null => (roomWantsLinux(roomId) ? madeOne() : null);

/** What a file or a folder really takes on the disk: these files are mostly holes. */
export function takenBy(place: string): number {
	const stat = fs.lstatSync(place, { throwIfNoEntry: false });
	if (!stat) return 0;
	if (!stat.isDirectory()) return stat.blocks * 512;
	return fs.readdirSync(place).reduce((sum, name) => sum + takenBy(path.join(place, name)), 0);
}

type Making = { step: "getting" | "setting-up"; have: number; stop: AbortController };
let making: Making | null = null;
let failed: LinuxMiss | undefined;

const namesIn = (folder: string): string[] => (fs.existsSync(folder) ? fs.readdirSync(folder) : []);

/** How far this computer is with it, for the rooms that want one. */
export function linuxDownload(): LinuxDownload {
	if (!linuxComputerOffered()) return { state: "none" };
	const downloadBytes = sizeOf(partsFor());
	if (making) return making.step === "getting" ? { state: "getting", have: Math.max(0, making.have), downloadBytes } : { state: "setting-up" };
	return madeOne() ? { state: "here" } : { state: "absent", downloadBytes, ...(failed ? { failed } : {}) };
}

/** A computer's share of this one: never so much that the person's own programs notice. */
export function machineSize(): { memoryMb: number; processors: number } {
	const gigabytes = Math.round(os.totalmem() / 1024 ** 3);
	return { memoryMb: gigabytes >= 32 ? 4096 : gigabytes >= 16 ? 2048 : 1024, processors: Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2))) };
}

/** Starts the memory disk once, which puts the system on the empty one, and waits until it has said so. */
async function setUp(folder: string, first: string, starter: string | undefined, stop: AbortSignal): Promise<void> {
	const sockets = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "exx-"));
	const console = path.join(folder, "console");
	const disk = path.join(folder, "disk");
	fs.rmSync(disk, { force: true });
	fs.closeSync(fs.openSync(disk, "w", 0o600));
	fs.truncateSync(disk, DISK_BYTES);
	// An external disk in another format can't leave out what is empty: every room would take all of it.
	if (takenBy(disk) > SPACE_NEEDED) throw Object.assign(new Error("this disk's format writes empty space out"), { code: "ENOSPC" });
	const printed = () => (fs.existsSync(console) ? fs.readFileSync(console, "utf8") : "");
	try {
		const machine = startMachine({ kernel: path.join(folder, "kernel"), disk, firstDisk: first, memoryMb: 1024, processors: machineSize().processors, shares: [], sockets, console, starter });
		let said = "";
		machine.process.stderr?.on("data", (chunk: Buffer) => { said = (said + chunk.toString("utf8")).slice(-2_000); });
		stop.addEventListener("abort", machine.kill, { once: true });
		const limit = setTimeout(machine.kill, SETUP_LIMIT_MS);
		// It says when it is done, the disk written out: not every computer can turn itself off.
		const listen = setInterval(() => {
			if (/^EXXPERTS-(READY|FAILED)/m.test(printed())) machine.kill();
		}, 250);
		await new Promise<void>((resolve) => {
			machine.process.once("exit", () => resolve());
			machine.process.once("error", (error) => { said += error.message; resolve(); });
		});
		clearTimeout(limit);
		clearInterval(listen);
		stop.removeEventListener("abort", machine.kill);
		stop.throwIfAborted();
		if (!printed().includes("EXXPERTS-READY")) throw new Error(`the first start did not finish: ${said}\n${printed().slice(-2_000)}`);
	} finally {
		fs.rmSync(sockets, { recursive: true, force: true });
	}
}

/** A start as a room's would be, before anyone is told it works. */
async function tryOut(folder: string, starter: string | undefined, stop: AbortSignal): Promise<void> {
	const disk = path.join(folder, "try-disk");
	await copyDisk(path.join(folder, "disk"), disk);
	try {
		const machine = await RoomMachine.start({ kernel: path.join(folder, "kernel"), disk, starter, console: path.join(folder, "console"), ...machineSize() }, { shares: [] }, { ask: async () => ({ allow: false, reason: "nothing is asked for here" }), refused: () => {} }, stop);
		const code = await machine.run({ command: "python3 -c 'import openpyxl, sys; sys.exit(7)'", cwd: "/", env: { PATH: "/usr/bin:/bin" }, onData: () => {}, signal: stop });
		await machine.off();
		if (code !== 7) throw new Error(`the first command ended with ${code}`);
	} finally {
		fs.rmSync(disk, { force: true });
	}
}

/** A copy of a disk that takes nothing until it changes: a Mac's own disk shares what is the same. */
export async function copyDisk(from: string, to: string): Promise<void> {
	// Not Node's own copy: its version for a Mac either refuses to share or copies all of it.
	await new Promise<void>((resolve, reject) => {
		const child = spawn("/bin/cp", [...(process.platform === "darwin" ? ["-c"] : ["--sparse=always", "--reflink=auto"]), from, to], { stdio: "ignore" });
		child.once("error", reject);
		child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`the disk was not copied (${code})`))));
	});
}

async function make(now: Making): Promise<void> {
	const stop = now.stop.signal;
	const parts = partsFor();
	const work = path.join(storeFolder(), "parts");
	const folder = path.join(storeFolder(), "making");
	fs.mkdirSync(storeFolder(), { recursive: true, mode: 0o700 });
	fs.rmSync(folder, { recursive: true, force: true });
	fs.mkdirSync(folder, { mode: 0o700 });
	const space = fs.statfsSync(storeFolder());
	if (space.bavail * space.bsize < SPACE_NEEDED) throw Object.assign(new Error("not enough space"), { code: "ENOSPC" });
	await fetchParts(parts, work, (have) => { now.have = have; }, stop);
	now.step = "setting-up";
	const part = (kind: string) => parts.filter((each) => each.kind === kind).map((each) => path.join(work, each.name));
	fs.copyFileSync(part("kernel")[0], path.join(folder, "kernel"));
	const [starter] = part("starter");
	if (starter) {
		fs.copyFileSync(starter, path.join(folder, "vfkit"));
		fs.chmodSync(path.join(folder, "vfkit"), 0o700);
	}
	const first = path.join(folder, "first");
	const packages = part("package").map((file) => ({ name: `exxperts/packages/${path.basename(file)}`, mode: 0o644, data: fs.readFileSync(file) }));
	fs.writeFileSync(first, firstDisk(fs.readFileSync(part("system")[0]), [{ name: "exxperts/first-setup.sh", mode: 0o755, data: fs.readFileSync(guestFile("first-setup.sh")) }, ...packages]), { mode: 0o600 });
	const own = starter ? path.join(folder, "vfkit") : undefined;
	await setUp(folder, first, own, stop);
	fs.rmSync(first);
	await tryOut(folder, own, stop);
	fs.rmSync(madeFolder(PARTS_ID), { recursive: true, force: true });
	fs.renameSync(folder, madeFolder(PARTS_ID));
}

const missOf = (error: unknown): LinuxMiss => (error instanceof PartsError ? error.why : (error as NodeJS.ErrnoException).code === "ENOSPC" ? "space" : "start");

type Warn = (detail: Record<string, unknown>, message: string) => void;

/** Gives this room one of its own, fetching and making it first where it isn't here yet, or where the app knows a newer one. Answers at once: until it is made, the room's commands run on this computer. */
export function giveRoomLinux(roomId: string, warn: Warn): void {
	if (!linuxComputerOffered()) return;
	writeRoomJson(roomChoiceFile(roomId), { on: true });
	if (madeOne()?.id !== PARTS_ID) get(warn);
}

/** This room's commands run on this computer from now on. Its Linux computer goes with forgetRoomLinux. */
export function takeRoomLinux(roomId: string): void {
	writeRoomJson(roomChoiceFile(roomId), { on: false });
}

/** The one switch of before counts for the rooms that were there with it, each by a choice of its own from now on. A room made later works on this computer until something is chosen for it. */
function settleOldSwitch(): void {
	const choice = readChoice();
	if (!choice.on) return;
	for (const roomId of namesIn(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT)) {
		// Throws where a room's own can't be read: the old switch stays for the next start, and no room's no becomes a yes.
		if (isValidPersistentAgentId(roomId) && typeof (savedJsonOrThrow(roomChoiceFile(roomId)) as { on?: unknown } | null)?.on !== "boolean") writeRoomJson(roomChoiceFile(roomId), { on: true });
	}
	saveChoice({ ...choice, on: false });
}

const roomThatWantsOne = (): boolean => namesIn(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT).some(roomWantsLinux);

/** What a closed app cut off, or a moved data folder left behind, comes in again for the rooms that are to have one. */
export function goOnGettingLinux(warn: Warn): void {
	if (!linuxComputerOffered()) return;
	try {
		settleOldSwitch();
	} catch (error) {
		warn({ err: (error as Error).message }, "the rooms' Linux computer: the old switch could not be settled");
	}
	if (!madeOne() && roomThatWantsOne()) get(warn);
}

/** What a choice says, null for none. Throws where it can't be read or says nothing: it may be a yes. */
function choiceOrThrow(file: string): boolean | null {
	const text = savedTextOrThrow(file);
	if (text === null) return null;
	const on = (JSON.parse(text) as { on?: unknown } | null)?.on;
	if (typeof on !== "boolean") throw new Error("the choice says nothing");
	return on;
}

/** Before the rooms' disks are deleted, which nothing brings back: whether it is sure that no room wants one. Each choice is read once: a second look could say what the first couldn't. */
function surelyUnused(): boolean {
	try {
		const all = choiceOrThrow(path.join(storeFolder(), "choice.json")) ?? false;
		return fs.readdirSync(DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, { withFileTypes: true })
			.filter((entry) => !entry.isFile() && isValidPersistentAgentId(entry.name))
			.every(({ name }) => !(choiceOrThrow(roomChoiceFile(name)) ?? all));
	} catch {
		return false;
	}
}

/** With the last room that had one, what was fetched for it goes too, or stops coming in. */
export function removeUnusedLinux(): void {
	if (!fs.existsSync(storeFolder()) || !surelyUnused()) return;
	making?.stop.abort();
	making = null;
	failed = undefined;
	fs.rmSync(storeFolder(), { recursive: true, force: true });
}

function get(warn: Warn): void {
	if (making) return;
	failed = undefined;
	const old = madeOne();
	const now: Making = { step: "getting", have: 0, stop: new AbortController() };
	making = now;
	void make(now).then(() => {
		if (now.stop.signal.aborted) return;
		saveChoice({ ...readChoice(), made: PARTS_ID });
		fs.rmSync(path.join(storeFolder(), "parts"), { recursive: true, force: true });
		if (old && old.id !== PARTS_ID) fs.rmSync(madeFolder(old.id), { recursive: true, force: true });
	}).catch((error: Error) => {
		// Stopped: another try may be at work in the same places by now.
		if (now.stop.signal.aborted) return;
		fs.rmSync(path.join(storeFolder(), "making"), { recursive: true, force: true });
		failed = missOf(error);
		warn({ err: error.message }, "the rooms' Linux computer could not be made ready");
	}).finally(() => {
		if (making === now) making = null;
	});
}
