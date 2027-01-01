/** Making and ending temporary chats (temporary-room.ts). At the computer and on a phone; never on a shared server. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPersistentAgentFromScaffoldInput, roomNameTaken } from "./persistent-agent-create.js";
import { purgePersistentAgent } from "./persistent-agent-archive.js";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { readPersistentRoomLastUsed } from "./persistent-room-last-used.js";
import { createPersistentAgentInstance, writeFileAtomic } from "./persistent-agent-store.js";
import type { PersistentAgentScaffoldInput, PersistentAgentScaffoldResult } from "./persistent-agent-types.js";
import { listRoomJobs, jobEnded } from "./room-jobs/jobs-store.js";
import { deleteRoomJob } from "./room-jobs/jobs-running.js";
import { forgetRoomBrowser } from "./room-browser/room-browser.js";
import { cutAnswerOf, detachedCookingRooms, persistentRoomLiveSessions } from "./room-live-sessions.js";
import { dropDeletedFolders, ownFolderToDelete } from "./room-own-folder.js";
import { isTemporaryRoom } from "./temporary-room.js";

const NAME = "Temporary chat";
/** One left open and forgotten goes a day after its last message. */
const UNUSED_MS = 24 * 60 * 60_000;
/** An answer or a job that is stopped lets go of the room in a moment; past this the ending fails, and can be asked again. */
const LETS_GO_MS = 15_000;

/** The name says nothing of what the chat is about. */
export function createTemporaryRoom(input: PersistentAgentScaffoldInput): PersistentAgentScaffoldResult {
	for (let nth = 1; ; nth += 1) {
		const displayName = nth === 1 ? NAME : `${NAME} ${nth}`;
		if (roomNameTaken(displayName)) continue;
		const made = createPersistentAgentFromScaffoldInput({ user: input.user, userName: input.userName, preferredUserAddress: input.preferredUserAddress, displayName }, { temporary: true });
		takeOn(made.agent.agentId);
		return made;
	}
}

/** Which running exxperts a chat goes with: started once more on another port, it uses the same rooms. */
const ownerFile = (roomId: string): string => path.join(createPersistentAgentInstance(roomId).runtimeDir(), "temporary-chat.json");
function takeOn(roomId: string): void {
	try {
		writeFileAtomic(ownerFile(roomId), JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now() }) + "\n");
	} catch (error) {
		console.warn(`Whose a temporary chat is could not be noted: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
	}
}

/** Whether another exxperts may still have the chat open. Where that can't be told it counts as yes: ended wrongly its files are lost, ended late they go a little later. */
function anotherHasIt(roomId: string, aDayUnused: boolean): boolean {
	let owner: { pid?: unknown; host?: unknown; at?: unknown };
	try {
		owner = JSON.parse(fs.readFileSync(ownerFile(roomId), "utf8")) ?? {};
	} catch {
		return false; // from before chats had one
	}
	const { pid, host, at } = owner;
	if (typeof pid !== "number") return false;
	// A data folder that two computers share: the other one's programs can't be seen from here.
	if (host !== os.hostname()) return !aDayUnused;
	// Before the computer last started, the number was another program's.
	if (pid === process.pid || Number(at) < Date.now() - os.uptime() * 1000) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

export class NotTemporary extends Error {}

/** `folderLeft`: the disk refused the chat's own folder, as for a file open on Windows, so its files are still there until the next start deletes them. */
export interface TemporaryRoomEnded { folderLeft: string | null }

const ending = new Map<string, Promise<TemporaryRoomEnded>>();
/** Stops what the chat still does, then deletes it for good with its files, as Delete forever does. */
export function endTemporaryRoom(roomId: string): Promise<TemporaryRoomEnded> {
	if (!isTemporaryRoom(roomId)) return Promise.reject(new NotTemporary("Only a temporary chat ends this way."));
	const under = ending.get(roomId);
	if (under) return under;
	const work = end(roomId).finally(() => ending.delete(roomId));
	ending.set(roomId, work);
	return work;
}

async function end(roomId: string): Promise<TemporaryRoomEnded> {
	const folder = ownFolderToDelete(roomId);
	const until = Date.now() + LETS_GO_MS;
	for (;;) {
		for (const job of listRoomJobs(roomId)) if (!jobEnded(job)) deleteRoomJob(roomId, job.id);
		cutAnswerOf(roomId);
		// Any page still on it is told that it is gone.
		await persistentRoomLiveSessions.get(roomId)?.roomGone();
		try {
			const { failed, ownFolder } = purgePersistentAgent(roomId, { confirmation: `DELETE ${roomId} FOREVER`, withOwnFolder: true, detachedCooking: detachedCookingRooms.has(roomId) });
			forgetRoomBrowser(roomId);
			const folderLeft = folder && ownFolder !== "deleted" && fs.existsSync(folder) ? folder : null;
			// What else the disk refused is deleted at the next start, by the purge's own sweep.
			if (failed.length > 0) console.warn("Parts of a temporary chat could not be deleted yet: the next start tries again.");
			await dropDeletedFolders();
			return { folderLeft };
		} catch (error) {
			if ((error as { purgeBusyReason?: unknown }).purgeBusyReason === undefined || Date.now() > until) throw error;
		}
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

/** At the start, all that a closed app left; while it runs, those a day unused. Never one that another running exxperts has. */
export async function endTemporaryRoomsLeft(which: "all" | "unused"): Promise<number> {
	let ended = 0;
	for (const roomId of listPersistentAgentIds()) {
		if (!isTemporaryRoom(roomId)) continue;
		const used = Date.parse(readPersistentRoomLastUsed(roomId)?.lastUsedAt ?? "") || createPersistentAgentInstance(roomId).readAgentJson()?.createdAt || 0;
		const aDayUnused = Date.now() - used >= UNUSED_MS;
		if (anotherHasIt(roomId, aDayUnused)) continue;
		if (which === "unused" && !aDayUnused) {
			// One that a crash of this app left open goes on here.
			takeOn(roomId);
			continue;
		}
		try {
			await endTemporaryRoom(roomId);
			ended += 1;
		} catch (error) {
			console.warn(`A temporary chat could not be deleted yet: ${(error as Error).message}`);
		}
	}
	return ended;
}
