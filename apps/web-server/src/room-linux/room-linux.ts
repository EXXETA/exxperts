import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { closedForReading, isInside } from "../room-box/box-closed.js";
import type { SiteAnswer, SiteAsk } from "../room-box/box-process.js";
import type { BoxPolicy } from "../room-box/box-rules.js";
import { makeUpLooks, noteLook } from "../room-box/linux/linux-looked.js";
import { neverWritableIn } from "../room-box/linux/linux-rules.js";
import type { RoomComputer } from "../room-computer-shapes.js";
import { copyDisk, linuxComputerFor, linuxDownload, type MadeComputer, machineSize, removeUnusedLinux, roomDisksFolder, roomWantsLinux, takenBy } from "./linux-store.js";
import { canShare } from "./machine-starters.js";
import { RoomMachine } from "./room-machine.js";

/**
 * A room's own Linux computer: a small Ubuntu that only this room uses, with a
 * disk that keeps what the room installs. It is there while the room works. Its
 * time stands still between two commands, and a few minutes after the last one
 * it goes off, so an idle room takes no memory.
 *
 * What holds a command is the wall between two computers. Of this one it sees
 * the folders the room may change, live, and copies of what the room may only
 * read; it has no network but the door this server answers. Inside, a command
 * may do anything, so nothing here relies on what runs in there.
 */

/** Off after this long without a command while the answer goes on: what its commands left running is still wanted. */
const IDLE_MS = 5 * 60_000;
/** And after an answer. One that has worked holds some 650 MB of a Mac's memory until it is off, and the next command waits less than a second for it. */
const AFTER_ANSWER_MS = 60_000;
/** On at once, at most: another room's first command turns the longest idle one off. */
const ON_AT_ONCE = 3;
/** What is copied in for a command to read, and no more: a larger folder would hold up every start. */
const GIVEN_FILES = 5_000;
const GIVEN_BYTES = 500 * 1024 ** 2;

/** Who decides about sites for the command that runs now, as in the room's box. */
export interface LinuxSites {
	ask: (site: SiteAsk) => Promise<SiteAnswer>;
	refused: (site: SiteAsk, reason: string) => void;
	/** A yes reaches public addresses alone, as on Auto. */
	publicOnly: boolean;
}

/** What the room may reach on this computer, as its box has it. */
type RoomReach = Pick<BoxPolicy, "folder" | "canChangeFiles" | "alsoAllowed" | "skillFolders">;
/** A folder copied in, by where it is and where it is seen. */
type Given = { folder: string; places: { name: string; at: string; from: string }[] };

/** What one command gets of this computer: the folders in place, the ones among them it may change, and what is said of the rest. */
export interface OpenPlaces {
	places: { shares: string[]; given?: Given };
	roots: string[];
	left: string[];
}

const roomFolder = (roomId: string): string => path.join(roomDisksFolder(), roomId);
const NAMES_KEPT = "This room's folder holds a project that other programs run things from (such as a .git folder), so its commands run on this computer and not in its Linux computer.";

/** How much a folder holds, or null past what is copied in. */
function smallEnough(place: string): boolean {
	let files = 0;
	let bytes = 0;
	const places = [place];
	for (let next = places.pop(); next !== undefined; next = places.pop()) {
		const stat = fs.lstatSync(next, { throwIfNoEntry: false });
		if (!stat) continue;
		if (stat.isDirectory()) places.push(...fs.readdirSync(next).map((name) => path.join(next, name)));
		else bytes += stat.size;
		if ((files += 1) > GIVEN_FILES || bytes > GIVEN_BYTES) return false;
	}
	return true;
}

/**
 * The places a command gets. A folder it may change is the real one on both
 * sides, so none may hold something it must not change or read: no wall stands
 * inside a shared folder. Such a room keeps to the protection it has anyway.
 */
export function linuxPlaces(roomId: string, policy: RoomReach): OpenPlaces | { cannot: string } {
	const { always } = closedForReading();
	const given = [{ path: policy.folder, access: "write" as const }, ...policy.alsoAllowed];
	const live = policy.canChangeFiles ? given.filter((entry) => entry.access === "write").map((entry) => entry.path) : [];
	// One inside another is there already.
	const roots = live.filter((root) => !live.some((other) => other !== root && isInside(root, other)));
	for (const root of roots) {
		if (!canShare(root)) return { cannot: `The name of ${root} has a comma or a quote in it, which its Linux computer can't open, so the room's commands run on this computer.` };
		if (always.some((place) => isInside(place, root))) return { cannot: `${root} holds keys or the app's own data, so the room's commands run on this computer.` };
		const names = neverWritableIn(root);
		if (names === null || names.length > 0) return { cannot: NAMES_KEPT };
	}
	const left: string[] = [];
	const copies = [...given.map((entry) => entry.path), ...policy.skillFolders].filter((place) => !roots.some((root) => isInside(place, root)) && fs.existsSync(place));
	const read = [...new Set(copies)].filter((place) => {
		if (!always.some((closed) => isInside(closed, place)) && smallEnough(place)) return true;
		left.push(`${place} is too large to be read from this room's Linux computer. The file tools open it.`);
		return false;
	});
	if (!roots.some((root) => isInside(policy.folder, root)) && !read.includes(policy.folder)) return { cannot: `${policy.folder} is too large to be copied into its Linux computer, so the room's commands run on this computer.` };
	const folder = path.join(roomFolder(roomId), "given");
	return { places: { shares: roots, ...(read.length > 0 ? { given: { folder, places: read.map((place, index) => ({ name: String(index), at: place, from: place })) } } : {}) }, roots, left };
}

/** Copies what the room only reads, where it changed since. The copy is the room's to break: this side never reads it again. */
async function copyGiven(given: Given): Promise<void> {
	await fs.promises.rm(given.folder, { recursive: true, force: true });
	await fs.promises.mkdir(given.folder, { recursive: true, mode: 0o700 });
	for (const { name, from } of given.places) await fs.promises.cp(from, path.join(given.folder, name), { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE, preserveTimestamps: true });
}

/** When what is copied in last changed, so a new file in the chat or a changed skill reaches the next command. */
function stateOf(place: string): string {
	const stat = fs.lstatSync(place, { throwIfNoEntry: false });
	if (!stat) return "";
	const own = `${stat.mtimeMs}:${stat.size}`;
	return stat.isDirectory() ? `${own}(${fs.readdirSync(place).sort().map((name) => `${name}=${stateOf(path.join(place, name))}`).join()})` : own;
}

/** What a room's command may not leave in a folder the person's own programs use: renamed on this side, while the computer stands still. */
function setAside(roots: readonly string[]): string[] {
	return roots.flatMap((root) => {
		const found = neverWritableIn(root);
		if (found === null) return [`${root} now holds too many folders to look through. Tell the person: other programs on this computer may run things from it.`];
		return found.map((place) => {
			const plain = `${place}.blocked`;
			const aside = fs.lstatSync(plain, { throwIfNoEntry: false }) ? `${plain}-${randomBytes(4).toString("hex")}` : plain;
			try {
				fs.renameSync(place, aside);
				return `The room's protection renamed ${place} to ${path.basename(aside)}: other programs on this computer run things from that name.`;
			} catch {
				return `${place} could not be renamed. Tell the person: other programs on this computer run things from that name.`;
			}
		});
	});
}

/** A command's whole environment in there: nothing of the person's goes in. */
function environment(): Record<string, string> {
	const proxy = "http://127.0.0.1:3128";
	const local = "localhost,127.0.0.1";
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	return {
		PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", HOME: "/root", USER: "root", LANG: "C.UTF-8", TERM: "dumb", DEBIAN_FRONTEND: "noninteractive", TMPDIR: "/tmp",
		...(zone ? { TZ: zone } : {}),
		http_proxy: proxy, https_proxy: proxy, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, all_proxy: proxy, NO_PROXY: local, no_proxy: local, NODE_USE_ENV_PROXY: "1",
	};
}

const computers = new Map<string, RoomLinux>();

export class RoomLinux {
	private machine: RoomMachine | null = null;
	/** What the running one was started with: another folder, or a changed file to read, starts it again. */
	private shape = "";
	private running = 0;
	private still = false;
	private idle: NodeJS.Timeout | undefined;
	/** One thing at a time: starting, pausing and going off never cross. */
	private last: Promise<unknown> = Promise.resolve();
	private sites: LinuxSites | null = null;
	private lastUsed = 0;
	private answerEnded = false;
	/** Notes of commands whose folders have not been looked over yet: one look serves all that ran together. */
	private toLook: (() => void)[] = [];

	private constructor(private readonly roomId: string) {}

	static of(roomId: string): RoomLinux {
		let computer = computers.get(roomId);
		if (!computer) computers.set(roomId, (computer = new RoomLinux(roomId)));
		return computer;
	}

	/** The room's, if it had one since this server started. */
	static at(roomId: string): RoomLinux | undefined {
		return computers.get(roomId);
	}

	private inTurn<T>(step: () => Promise<T>): Promise<T> {
		const next = this.last.then(step, step);
		this.last = next.catch(() => {});
		return next;
	}

	private async start(made: MadeComputer, places: OpenPlaces["places"], signal?: AbortSignal): Promise<RoomMachine> {
		const shape = JSON.stringify([made.id, places, (places.given?.places ?? []).map((place) => stateOf(place.from))]);
		if (this.machine?.alive && (shape === this.shape || this.running > 0)) return this.machine;
		await this.goOff();
		const others = [...computers.values()].filter((each) => each !== this && each.machine?.alive);
		for (const other of others.sort((a, b) => a.lastUsed - b.lastUsed).slice(0, Math.max(0, others.length + 1 - ON_AT_ONCE))) if (other.running === 0) await other.off();
		const folder = roomFolder(this.roomId);
		fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
		const disk = path.join(folder, "disk");
		if (!fs.existsSync(disk)) {
			await copyDisk(made.disk, `${disk}.new`);
			fs.renameSync(`${disk}.new`, disk);
		}
		if (places.given) await copyGiven(places.given);
		this.machine = await RoomMachine.start({ kernel: made.kernel, starter: made.starter, disk, console: path.join(folder, "console"), ...machineSize() }, places, {
			ask: async (site) => {
				const { sites } = this;
				if (!sites) return { allow: false, reason: "no command of this room runs now" };
				const answer = await sites.ask(site);
				return answer.allow && sites.publicOnly ? { allow: true, publicOnly: true } : answer;
			},
			refused: (site, reason) => this.sites?.refused(site, reason),
		}, signal);
		this.shape = shape;
		this.still = false;
		return this.machine;
	}

	/** Runs one command. Gives its exit code, null when it was stopped, and lines for the command's result. */
	async run({ made, places, roots }: LinuxCommand, sites: LinuxSites, command: { command: string; cwd: string; onData: (chunk: Buffer) => void; signal?: AbortSignal }): Promise<{ exitCode: number | null; said: string[] }> {
		clearTimeout(this.idle);
		const notes = roomFolder(this.roomId);
		const said: string[] = [];
		const machine = await this.inTurn(async () => {
			fs.mkdirSync(notes, { recursive: true, mode: 0o700 });
			const started = await this.start(made, places, command.signal);
			if (this.still) await started.resume();
			this.still = false;
			// What an answer's commands leave running ends with that answer.
			if (this.answerEnded) await started.quiet();
			this.answerEnded = false;
			this.running += 1;
			this.sites = sites;
			return started;
		});
		this.toLook.push(noteLook(notes, { roots, had: [] }));
		let lost = true;
		try {
			const exitCode = await machine.run({ ...command, env: environment() });
			lost = exitCode === null && command.signal?.aborted !== true;
			return { exitCode, said };
		} finally {
			await this.inTurn(async () => {
				this.running -= 1;
				this.lastUsed = Date.now();
				if (this.running > 0) return;
				// Its time stops first: from here nothing in there can change a file while this side looks.
				// One that lost a command has lost the program that runs them too, or is about to.
				await (lost ? machine.pullPlug() : machine.pause().catch(() => machine.pullPlug()));
				this.still = machine.alive;
				this.sites = null;
				said.push(...setAside(roots));
				for (const looked of this.toLook.splice(0)) looked();
				this.goOffIn(this.answerEnded ? AFTER_ANSWER_MS : IDLE_MS);
			});
		}
	}

	/** The answer has ended: no site is asked for any more, and what its commands left running ends before another starts. */
	endAnswer(): void {
		this.answerEnded = true;
		if (this.running > 0) return;
		this.sites = null;
		if (this.machine) this.goOffIn(AFTER_ANSWER_MS);
	}

	private goOffIn(ms: number): void {
		clearTimeout(this.idle);
		this.idle = setTimeout(() => void this.off(), ms);
		this.idle.unref();
	}

	private async goOff(): Promise<void> {
		clearTimeout(this.idle);
		const { machine } = this;
		this.machine = null;
		if (!machine?.alive) return;
		// One that stands still wrote its disk out before it did. Let go on, it could change the folder with nobody looking after it.
		const { still } = this;
		this.still = false;
		await (still ? machine.pullPlug() : machine.off());
	}

	off(): Promise<void> {
		return this.inTurn(() => this.goOff());
	}

	/** For a server that ends: no time for a word. */
	cut(): void {
		void this.machine?.pullPlug();
	}
}

/** A room that is deleted: its computer goes off at once, and its disk goes with it. */
export function dropRoomLinux(roomId: string): void {
	computers.get(roomId)?.cut();
	computers.delete(roomId);
	fs.rmSync(roomFolder(roomId), { recursive: true, force: true });
	removeUnusedLinux();
}

/** Whether the room has a disk of its own, and what it takes. */
export const roomDiskTakes = (roomId: string): number => takenBy(roomFolder(roomId));

/** The room starts again from a fresh computer: what it installed goes, its folder's files stay. */
export async function forgetRoomLinux(roomId: string): Promise<void> {
	await computers.get(roomId)?.off();
	dropRoomLinux(roomId);
}

/** Every room's computer off. */
export async function endRoomLinux(): Promise<void> {
	await Promise.all([...computers.values()].map((computer) => computer.off()));
	computers.clear();
}

/** One command's way into the room's Linux computer. */
export interface LinuxCommand extends OpenPlaces {
	made: MadeComputer;
	computer: RoomLinux;
}

/** The room's Linux computer for this command; null while the person hasn't turned it on, and where this room can't use it, which `say` hears. */
export function linuxFor(roomId: string, policy: RoomReach, say: (line: string) => void): LinuxCommand | null {
	// First, whatever follows: a command cut off with an earlier server may have left a name that would keep the room out.
	if (!RoomLinux.at(roomId) && fs.existsSync(roomFolder(roomId))) makeUpLooks(roomFolder(roomId)).forEach(say);
	const made = linuxComputerFor(roomId);
	if (!made) return null;
	const places = linuxPlaces(roomId, policy);
	if ("cannot" in places) {
		say(places.cannot);
		return null;
	}
	places.left.forEach(say);
	return { ...places, made, computer: RoomLinux.of(roomId) };
}

/** The room's settings ask every second while a room works, and the answer takes a look through its folder. */
const LOOKED_FOR_MS = 10_000;
const looked = new Map<string, { of: string; at: number; cannot: string | null }>();
/** Why this room's folder can't be used there, or null. Judged as a command would be, but only looking: nothing is started, made up for or renamed. */
function linuxCannot(roomId: string, reach: RoomReach): string | null {
	const of = JSON.stringify(reach);
	let known = looked.get(roomId);
	if (known?.of !== of || Date.now() - known.at >= LOOKED_FOR_MS) {
		const places = linuxPlaces(roomId, reach);
		looked.set(roomId, known = { of, at: Date.now(), cannot: "cannot" in places ? places.cannot : null });
	}
	return known.cannot;
}

/** How this room and Linux stand. Undefined where this computer can't have one. */
export function linuxStands(roomId: string, reach: RoomReach): RoomComputer["linux"] {
	const download = linuxDownload();
	if (download.state === "none") return undefined;
	const cannot = linuxCannot(roomId, reach);
	const wants = roomWantsLinux(roomId);
	if (linuxComputerFor(roomId)) return cannot === null ? { is: "used" } : { is: "not-here", why: cannot };
	if (wants && download.state === "getting") return { is: "getting", have: download.have, downloadBytes: download.downloadBytes };
	if (wants && download.state === "setting-up") return { is: "setting-up" };
	if (wants && download.state === "absent" && download.failed) return { is: "failed", why: download.failed };
	return cannot === null ? { is: "offered", downloadBytes: "downloadBytes" in download ? download.downloadBytes : 0 } : { is: "cannot", why: cannot };
}

process.once("exit", () => {
	for (const computer of computers.values()) computer.cut();
});
