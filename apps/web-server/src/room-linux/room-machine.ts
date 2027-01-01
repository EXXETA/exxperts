import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { type BoxProxy, type BoxProxyOptions, openBoxProxy } from "../room-box/box-proxy.js";
import { COMMANDS_SOCKET, type MachineSpec, SITES_SOCKET, type StartedMachine, startMachine } from "./machine-starters.js";
import { leave, openToldDoor } from "./told-closes.js";

/**
 * One running Linux computer, and the talk with the program inside that runs
 * its commands (guest/room-agent.py). What comes from inside is never trusted:
 * a command can be root there and speak in that program's place. It can print,
 * end its own commands and ask for websites, which is what any command can.
 */

/** Folders put in place: `shares` are live on both sides, `given` holds copies the computer only reads. */
export interface MachinePlaces {
	shares: string[];
	given?: { folder: string; places: { name: string; at: string }[] };
}

export interface MachineCommand {
	command: string;
	cwd: string;
	env: Record<string, string>;
	onData: (chunk: Buffer) => void;
	signal?: AbortSignal;
}

const HERE = fileURLToPath(new URL(".", import.meta.url));
/** One of the files that go into the computer: in guest/ beside this code, or beside the bundle. */
export const guestFile = (name: string): string => [path.join(HERE, "guest", name), path.join(HERE, name)].find((file) => fs.existsSync(file)) ?? path.join(HERE, "guest", name);

const START_LIMIT_MS = 60_000;
/** How long it may take to go off by itself before its plug is pulled. */
const OFF_LIMIT_MS = 4_000;
const QUIET_LIMIT_MS = 3_000;
/** How long a stopped command's end is waited for before the whole computer is turned off. */
const STOP_LIMIT_MS = 3_000;
const LINE_LIMIT = 4_096;
/** The largest piece of output the program inside sends at once. */
const PIECE_LIMIT = 64 * 1024;
const CONSOLE_KEPT = 4_000;
/** While a command runs, the program inside is asked whether it is there, and one that misses this many in a row is not: on a Mac nothing else tells. */
const THERE_EVERY_MS = 4_000;
const THERE_MISSED = 4;
/** Connections a command inside may hold open here at once, each of them one of this computer's file handles, and how long one may say nothing first. */
const CONNECTIONS_LIMIT = 40;
const FIRST_LINE_LIMIT_MS = 5_000;
/** How long the program inside may take to call back for a command. */
const CALL_BACK_LIMIT_MS = 15_000;

/** Why a computer didn't start, with the end of what it printed. */
export class MachineFault extends Error {}

/** The first line of a connection, and what came after it. One that doesn't send it in time is let go. */
function firstLine(socket: net.Socket): Promise<{ line: string; rest: Buffer }> {
	return new Promise((resolve, reject) => {
		let held = Buffer.alloc(0);
		const late = setTimeout(() => socket.destroy(), FIRST_LINE_LIMIT_MS);
		const read = (chunk: Buffer) => {
			held = Buffer.concat([held, chunk]);
			const end = held.indexOf(10);
			if (end < 0 && held.length < LINE_LIMIT) return;
			clearTimeout(late);
			socket.off("data", read);
			socket.pause();
			if (end < 0) reject(new Error("no line"));
			else resolve({ line: held.toString("utf8", 0, end), rest: held.subarray(end + 1) });
		};
		socket.on("data", read);
		socket.once("close", () => {
			clearTimeout(late);
			reject(new Error("closed"));
		});
	});
}

const endOf = (file: string): string => {
	try {
		return fs.readFileSync(file, "utf8").slice(-CONSOLE_KEPT).trim();
	} catch {
		return "";
	}
};

export class RoomMachine {
	private readonly waiting = new Map<string, (socket: net.Socket, rest: Buffer) => void>();
	private readonly answers: ((message: Record<string, unknown>) => void)[] = [];
	private readonly sockets = new Set<net.Socket>();
	private agent: net.Socket | null = null;
	private ended = false;
	private running = 0;
	private missed = 0;
	private asking: NodeJS.Timeout | undefined;
	private readonly gone: Promise<void>;

	private constructor(private readonly machine: StartedMachine, private readonly server: net.Server, private readonly proxy: BoxProxy, private readonly door: { close: () => void }, private readonly folder: string) {
		this.gone = new Promise((resolve) => {
			const end = () => {
				this.close();
				resolve();
			};
			machine.process.once("exit", end);
			machine.process.once("error", end);
		});
	}

	get alive(): boolean {
		return !this.ended;
	}

	/** Starts it, and gives it once it takes commands. `sites` decides about each website, as for the room's box. */
	static async start(spec: Omit<MachineSpec, "sockets" | "shares">, places: MachinePlaces, sites: Omit<BoxProxyOptions, "listen">, signal?: AbortSignal): Promise<RoomMachine> {
		const folder = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "exx-"));
		const tags = places.shares.map((share, index) => ({ tag: `s${index}`, folder: share }));
		if (places.given) tags.push({ tag: "given", folder: places.given.folder });
		const server = net.createServer();
		server.maxConnections = CONNECTIONS_LIMIT;
		let proxy: BoxProxy | null = null;
		let door: { close: () => void } | null = null;
		try {
			await new Promise<void>((resolve, reject) => {
				server.once("error", reject);
				server.listen(path.join(folder, COMMANDS_SOCKET), resolve);
			});
			const plain = path.join(folder, "plain.sock");
			proxy = await openBoxProxy({ ...sites, listen: plain });
			door = await openToldDoor(path.join(folder, SITES_SOCKET), plain);
			fs.rmSync(spec.console, { force: true });
			// A copy: the computer could change what it shares.
			const app = path.join(folder, "app");
			fs.mkdirSync(app);
			for (const name of ["start.sh", "room-agent.py"]) fs.copyFileSync(guestFile(name), path.join(app, name));
			const machine = startMachine({ ...spec, shares: [{ tag: "app", folder: app }, ...tags], sockets: folder });
			const started = new RoomMachine(machine, server, proxy, door, folder);
			let said = "";
			machine.process.stderr?.on("data", (chunk: Buffer) => {
				said = (said + chunk.toString("utf8")).slice(-CONSOLE_KEPT);
			});
			try {
				await started.ready(places, tags, signal);
				return started;
			} catch (error) {
				await started.pullPlug();
				throw signal?.aborted ? error : new MachineFault([(error as Error).message, said.trim(), endOf(spec.console)].filter(Boolean).join("\n"));
			}
		} catch (error) {
			server.close();
			door?.close();
			await proxy?.close();
			fs.rmSync(folder, { recursive: true, force: true });
			throw error;
		}
	}

	private async ready(places: MachinePlaces, tags: { tag: string; folder: string }[], signal?: AbortSignal): Promise<void> {
		let limit: NodeJS.Timeout | undefined;
		const late = new Promise<never>((_, reject) => {
			limit = setTimeout(() => reject(new Error("the Linux computer did not start in time")), START_LIMIT_MS);
			signal?.addEventListener("abort", () => reject(new Error("stopped")), { once: true });
		});
		const over = this.gone.then(() => Promise.reject(new Error("the Linux computer went off while it started")));
		over.catch(() => {});
		try {
			const hello = new Promise<void>((resolve) => {
				this.server.on("connection", (socket) => this.incoming(socket, resolve));
			});
			await Promise.race([hello, late, over]);
			const given = places.given ? "/run/exxperts/given" : undefined;
			const answer = this.ask({ do: "place", shares: tags.map(({ tag, folder }) => ({ tag, at: tag === "given" ? given : folder })), given, places: places.given?.places ?? [] });
			const placed = await Promise.race([answer, late, over]);
			if (placed.placed !== true) throw new Error(`a folder could not be put in place: ${String(placed.failed)}`);
		} finally {
			clearTimeout(limit);
		}
	}

	private incoming(socket: net.Socket, hello: () => void): void {
		this.sockets.add(socket);
		socket.on("error", () => socket.destroy());
		socket.once("close", () => this.sockets.delete(socket));
		if (this.ended) return void socket.destroy();
		void firstLine(socket).then(({ line, rest }) => {
			const message = JSON.parse(line) as { hello?: unknown; r?: unknown };
			if (message.hello && !this.agent) {
				this.agent = socket;
				this.listen(socket, rest);
				return hello();
			}
			const take = typeof message.r === "string" ? this.waiting.get(message.r) : undefined;
			if (!take) return void socket.destroy();
			this.waiting.delete(message.r as string);
			take(socket, rest);
		}).catch(() => socket.destroy());
	}

	/** Its answers on the first connection, a line each. */
	private listen(socket: net.Socket, rest: Buffer): void {
		let held = rest.toString("utf8");
		const read = () => {
			for (let end = held.indexOf("\n"); end >= 0; end = held.indexOf("\n")) {
				const line = held.slice(0, end);
				held = held.slice(end + 1);
				try {
					const message = JSON.parse(line) as Record<string, unknown>;
					// Its disk is written out: the plug can go.
					if (message.off === true) return this.machine.kill();
					if (message.there === true) {
						this.missed = 0;
						continue;
					}
					this.answers.shift()?.(message);
				} catch {
					socket.destroy();
				}
			}
			if (held.length > LINE_LIMIT) socket.destroy();
		};
		socket.on("data", (chunk) => {
			held += chunk.toString("utf8");
			read();
		});
		// Without it no command can run: the computer is of no more use.
		socket.once("close", () => this.machine.kill());
		read();
		socket.resume();
	}

	/** Asks while commands run, and turns off a computer whose program inside has gone: no command would ever end. */
	private watch(change: 1 | -1): void {
		this.running += change;
		if (this.running > 1 || (this.running === 1 && this.asking)) return;
		clearInterval(this.asking);
		this.asking = undefined;
		if (this.running === 0) return;
		this.missed = 0;
		this.asking = setInterval(() => {
			if ((this.missed += 1) > THERE_MISSED) return this.machine.kill();
			this.agent?.write('{"do":"there"}\n');
		}, THERE_EVERY_MS);
		this.asking.unref();
	}

	private ask(message: Record<string, unknown>): Promise<Record<string, unknown>> {
		return new Promise((resolve) => {
			this.answers.push(resolve);
			this.agent?.write(`${JSON.stringify(message)}\n`);
		});
	}

	/** Runs one command and gives its exit code, or null when it was stopped or the computer went off. */
	run({ command, cwd, env, onData, signal }: MachineCommand): Promise<number | null> {
		if (this.ended || signal?.aborted) return Promise.resolve(null);
		const id = randomBytes(16).toString("hex");
		this.watch(1);
		return new Promise((resolve) => {
			let settled = false;
			let connection: net.Socket | null = null;
			let stopping: NodeJS.Timeout | undefined;
			// A command inside may hold every connection it is allowed: then none comes for the next.
			const noCall = setTimeout(() => settle(null), CALL_BACK_LIMIT_MS);
			const settle = (code: number | null) => {
				if (settled) return;
				settled = true;
				this.watch(-1);
				this.waiting.delete(id);
				signal?.removeEventListener("abort", stop);
				clearTimeout(stopping);
				clearTimeout(noCall);
				// Stops a command that still runs, and lets go of one that has ended.
				if (connection) leave(connection, "k");
				resolve(stopping ? null : code);
			};
			// It is told to stop, and the command's end is waited for: stood still before that, the computer would let it go on with the next command.
			const stop = () => {
				stopping = setTimeout(() => {
					// It can't be stopped, so the computer is.
					this.machine.kill();
					settle(null);
				}, STOP_LIMIT_MS);
				connection?.write("s");
			};
			signal?.addEventListener("abort", stop, { once: true });
			void this.gone.then(() => settle(null));
			this.waiting.set(id, (socket, rest) => {
				connection = socket;
				clearTimeout(noCall);
				if (stopping) socket.write("s");
				let held = rest;
				const read = () => {
					while (held.length >= 5) {
						const size = held.readUInt32BE(1);
						if (size > PIECE_LIMIT) return settle(null);
						if (held.length < 5 + size) return;
						const [kind, data] = [held[0], held.subarray(5, 5 + size)];
						held = held.subarray(5 + size);
						if (kind === 0x6f) {
							if (!stopping) onData(Buffer.from(data));
						}
						else return settle(kind === 0x78 && size === 4 ? data.readInt32BE(0) & 0xff : null);
					}
				};
				socket.on("data", (chunk: Buffer) => {
					held = held.length > 0 ? Buffer.concat([held, chunk]) : chunk;
					if (!settled) read();
				});
				socket.once("close", () => settle(null));
				read();
				if (!settled) socket.resume();
			});
			this.agent?.write(`${JSON.stringify({ do: "run", id, command, cwd, env, now: Date.now() / 1000 })}\n`);
		});
	}

	pause(): Promise<void> {
		return this.ended ? Promise.resolve() : this.machine.pause();
	}

	resume(): Promise<void> {
		return this.ended ? Promise.resolve() : this.machine.resume();
	}

	/** Ends what commands left running, and writes the disk out. */
	async quiet(): Promise<void> {
		if (this.ended) return;
		let limit: NodeJS.Timeout | undefined;
		await Promise.race([this.ask({ do: "quiet" }), this.gone, new Promise<void>((resolve) => { limit = setTimeout(resolve, QUIET_LIMIT_MS); })]);
		clearTimeout(limit);
	}

	/** Turns it off: it writes its disk out and says so, which pulls its plug (`listen`), or it is pulled anyway. */
	async off(): Promise<void> {
		if (this.ended) return;
		this.agent?.write('{"do":"off"}\n');
		const limit = setTimeout(() => this.machine.kill(), OFF_LIMIT_MS);
		await this.gone;
		clearTimeout(limit);
	}

	/** Off at once, for a server that ends. */
	async pullPlug(): Promise<void> {
		this.machine.kill();
		await this.gone;
	}

	private close(): void {
		if (this.ended) return;
		this.ended = true;
		clearInterval(this.asking);
		// QEMU's helpers go with it.
		this.machine.kill();
		for (const socket of this.sockets) socket.destroy();
		this.server.close();
		this.door.close();
		void this.proxy.close();
		fs.rmSync(this.folder, { recursive: true, force: true });
	}
}
