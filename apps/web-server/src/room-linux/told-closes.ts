import net from "node:net";

/**
 * The way out to websites, for a carrier that doesn't pass on that a side has
 * closed: a Mac's vfkit keeps its half open until both sides are gone. So each
 * side says it, in pieces of one letter, a length in four bytes and that many
 * bytes: "d" is data, "e" that no more comes, "c" that all is over. The other
 * end is `pass_on` in guest/room-agent.py.
 */

/** At once from one computer: each holds three file handles here, and one more to the site. The program inside keeps the rest waiting. */
export const WEBSITES_AT_ONCE = 64;
/** The first piece comes with the connection: what sends none is no website's client. */
const FIRST_PIECE_LIMIT_MS = 5_000;
const PIECE_LIMIT = 64 * 1024;
/** How long the other side's own close is waited for. */
const LEAVE_LIMIT_MS = 2_000;
const HEAD = 5;

/** Closes ours once what was written is out, and lets go of it whatever the other side does. */
export function leave(socket: net.Socket, last: string | Buffer): void {
	if (socket.destroyed) return;
	if (socket.writable) socket.end(last);
	setTimeout(() => socket.destroy(), LEAVE_LIMIT_MS).unref();
}

function piece(kind: "d" | "e" | "c", data: Buffer = Buffer.alloc(0)): Buffer {
	const head = Buffer.alloc(HEAD);
	head.write(kind, "latin1");
	head.writeUInt32BE(data.length, 1);
	return data.length > 0 ? Buffer.concat([head, data]) : head;
}

/** Answers on `listen`, and passes each connection on to the plain one at `to`. */
export async function openToldDoor(listen: string, to: string): Promise<{ close: () => void }> {
	const sockets = new Set<net.Socket>();
	const keep = (socket: net.Socket) => {
		sockets.add(socket);
		socket.once("close", () => sockets.delete(socket));
		socket.on("error", () => socket.destroy());
	};
	const server = net.createServer((outer) => {
		keep(outer);
		const silent = setTimeout(() => outer.destroy(), FIRST_PIECE_LIMIT_MS);
		let inner: net.Socket | null = null;
		let over = false;
		const end = () => {
			if (over) return;
			over = true;
			clearTimeout(silent);
			inner?.destroy();
			leave(outer, piece("c"));
		};
		const start = (): net.Socket => {
			clearTimeout(silent);
			const socket = net.connect(to);
			keep(socket);
			socket.on("data", (chunk: Buffer) => {
				if (over) return;
				let more = true;
				for (let at = 0; at < chunk.length; at += PIECE_LIMIT) more = outer.write(piece("d", chunk.subarray(at, at + PIECE_LIMIT)));
				if (!more) socket.pause();
			});
			socket.on("drain", () => outer.resume());
			socket.once("end", () => { if (!over) outer.write(piece("e")); });
			socket.once("close", end);
			return socket;
		};
		outer.on("drain", () => inner?.resume());
		outer.once("close", end);
		let held: Buffer = Buffer.alloc(0);
		outer.on("data", (chunk: Buffer) => {
			held = held.length > 0 ? Buffer.concat([held, chunk]) : chunk;
			while (!over && held.length >= HEAD) {
				const [kind, size] = [String.fromCharCode(held[0]), held.readUInt32BE(1)];
				if (!"dec".includes(kind) || size > PIECE_LIMIT) return end();
				if (held.length < HEAD + size) return;
				const data = Buffer.from(held.subarray(HEAD, HEAD + size));
				held = held.subarray(HEAD + size);
				if (kind === "c") return end();
				inner ??= start();
				if (kind === "e") inner.end();
				else if (inner.writable && !inner.write(data)) outer.pause();
			}
		});
	});
	server.maxConnections = WEBSITES_AT_ONCE;
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(listen, resolve);
	});
	return {
		close: () => {
			server.close();
			for (const socket of sockets) socket.destroy();
		},
	};
}
