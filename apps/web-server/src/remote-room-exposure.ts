import type { FastifyReply } from "fastify";
import fs from "node:fs";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { isValidPersistentAgentId, PERSISTENT_AGENTS_ROOT } from "./persistent-agent-store.js";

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
	/** The list on disk could not be read, so every room there was at the start is hidden until the person chooses again. */
	listLost(): boolean;
	setExposed(roomId: string, exposed: boolean): void;
}

let made: RemoteRoomExposureStore | undefined;

/**
 * A room deleted for good keeps its hide, so its use stays out of what a phone reads. The hide goes as a new room
 * takes the id: that one starts as every new room does. Refused by the disk, it throws and the room isn't made.
 */
export function dropHideOfDeletedRoom(roomId: string): void {
	if (made?.isHidden(roomId)) made.setExposed(roomId, true);
}

export function createRemoteRoomExposureStore(log: RemoteRoomExposureLogger): RemoteRoomExposureStore {
	let lost = false;
	const hidden = load();

	function load(): Set<string> {
		try {
			const parsed = JSON.parse(fs.readFileSync(EXPOSURE_FILE(), "utf8")) as { hidden?: unknown } | null;
			if (!Array.isArray(parsed?.hidden)) throw new Error("it holds no list");
			return new Set(parsed.hidden.filter((id): id is string => typeof id === "string" && id !== ""));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
			// Which rooms were hidden is not known, so none is shown: a room shown by mistake can't be taken back.
			lost = true;
			log.warn(`the list of rooms hidden from phones could not be read (${(error as Error).message}); every room is hidden from them until the list is chosen again`);
			return everyRoom();
		}
	}

	function everyRoom(): Set<string> {
		try {
			return new Set(fs.readdirSync(PERSISTENT_AGENTS_ROOT, { withFileTypes: true }).filter((entry) => entry.isDirectory() && isValidPersistentAgentId(entry.name)).map((entry) => entry.name));
		} catch {
			// With no folder to read there is no room to show either.
			return new Set();
		}
	}

	// Written beside the file, flushed, then renamed over it: a cut mid-write leaves the old list whole.
	function save(rooms: ReadonlySet<string>): void {
		ensureProductAppStateRoot();
		const file = EXPOSURE_FILE();
		const temp = `${file}.tmp-${process.pid}`;
		const fd = fs.openSync(temp, "w", 0o600);
		try {
			fs.writeFileSync(fd, `${JSON.stringify({ hidden: [...rooms].sort() }, null, "\t")}\n`);
			fs.fsyncSync(fd);
		} finally {
			fs.closeSync(fd);
		}
		fs.renameSync(temp, file);
		lost = false;
	}

	made = {
		hiddenRooms(): ReadonlySet<string> {
			return hidden;
		},
		isHidden(roomId: string): boolean {
			return hidden.has(roomId);
		},
		listLost(): boolean {
			return lost;
		},
		// A write the disk refuses leaves the room hidden, whichever way it was to go.
		setExposed(roomId: string, exposed: boolean): void {
			if (!exposed) hidden.add(roomId);
			const next = new Set(hidden);
			if (exposed) next.delete(roomId);
			save(next);
			if (exposed) hidden.delete(roomId);
		},
	};
	return made;
}
