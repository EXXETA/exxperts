import type { FastifyReply } from "fastify";
import fs from "node:fs";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";

// Per-room remote exposure. Every room is reachable remotely by default
// (full remote power is the point of remote mode); the user can hide any
// room from remote devices, so this store keeps the HIDDEN set, not the
// exposed one. Writes happen only through loopback-only admin routes: a
// phone must never be able to change what it can see.
//
// A hidden room must be indistinguishable from a nonexistent one to a remote
// device: absent from listings, refused on direct access with the same
// not-found shape as an unknown id, filtered out of memory aggregations, and
// its task artifacts unreachable. Every check goes through the one store
// request-checks.ts creates (remoteRoomExposure): remote-routes.ts refuses
// direct access by id, taking a room only exactly as the page spells it, and
// the listings, the memory routes, the room socket and a consult a remote
// device sends, as its asking or consulted room, leave hidden rooms out. This
// module is the stored set, and the config a room route names its own
// missing-room answer with.

declare module "fastify" {
	interface FastifyContextConfig {
		/**
		 * How the route answers a room that isn't there, when that is not the
		 * room routes' usual 404 "persistent agent not found". The handler sends
		 * the same function, and remote-routes.ts sends it to a paired device
		 * for a room hidden from it or missing.
		 */
		missingRoom?: (reply: FastifyReply) => FastifyReply;
	}
}

const EXPOSURE_FILE = () => productAppStatePath("remote-room-exposure.json");

interface RemoteRoomExposureLogger {
	warn: (msg: string) => void;
}

export interface RemoteRoomExposureStore {
	hiddenRooms(): ReadonlySet<string>;
	isHidden(roomId: string): boolean;
	setExposed(roomId: string, exposed: boolean): void;
}

export function createRemoteRoomExposureStore(log: RemoteRoomExposureLogger): RemoteRoomExposureStore {
	let hidden = load();

	function load(): Set<string> {
		try {
			const parsed = JSON.parse(fs.readFileSync(EXPOSURE_FILE(), "utf8")) as { hidden?: unknown };
			if (!Array.isArray(parsed?.hidden)) return new Set();
			return new Set(parsed.hidden.map((id) => String(id)).filter(Boolean));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
				// Fail toward exposure DEFAULTS, which is the documented default
				// state; hiding is a user preference, not a security boundary
				// against the user's own enrolled devices. Still say so loudly.
				log.warn(`remote room exposure file unreadable (${(error as Error).message}); treating all rooms as exposed`);
			}
			return new Set();
		}
	}

	// Written beside the file, flushed, then renamed over it: a cut mid-write leaves the old list whole, never an
	// unreadable file that the next start reads as no hidden rooms.
	function save(): void {
		ensureProductAppStateRoot();
		const file = EXPOSURE_FILE();
		const temp = `${file}.tmp-${process.pid}`;
		const fd = fs.openSync(temp, "w", 0o600);
		try {
			fs.writeSync(fd, `${JSON.stringify({ hidden: [...hidden].sort() }, null, "\t")}\n`);
			fs.fsyncSync(fd);
		} finally {
			fs.closeSync(fd);
		}
		fs.renameSync(temp, file);
	}

	return {
		hiddenRooms(): ReadonlySet<string> {
			return hidden;
		},
		isHidden(roomId: string): boolean {
			return hidden.has(roomId);
		},
		setExposed(roomId: string, exposed: boolean): void {
			if (exposed) hidden.delete(roomId);
			else hidden.add(roomId);
			save();
		},
	};
}
