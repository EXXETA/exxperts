// One save protocol for a room's memory and its conversations.
//
// A save writes several files: a Remember writes the archive copy, the memory
// file, the fresh conversation, the old one closed, agent.json and an event
// record; a memory write its snapshot, the memory file, the archive, a raised
// limit and a record; a Forget closes the conversation and opens a fresh one.
// A crash between two of them used to leave the room half saved. Now every
// save has ONE commit point and an intent written before anything else, and
// each file goes through the runtime's writeFileAtomic, so it reaches the disk
// whole and in this order:
//
//   1. the intent, `<room>/runtime/commit/<kind>.json`: ids, times, counts and
//      the record the save will write, never a conversation's messages; a memory
//      write's also holds the archive rows it still owes, whole notes included, and an
//      erase's holds the scope it erases, the notes' words included: a note's
//      (forget-note.ts), and those a chat's Forget takes back (persistent-agent-forget.ts);
//   2. the writes before the commit point;
//   3. the commit point itself (the memory file for Remember and a memory
//      write, the old conversation closed for Forget);
//   4. the rest, each step safe to run twice;
//   5. the intent deleted.
//
// `settleCommits` runs before anything reads or changes the room: an intent
// whose commit point landed is finished (rolled forward), one whose commit
// point did not is dropped, and "nothing was saved" is then true. Each kind's
// settler is registered by the module that owns the save, so this module
// imports none of them.
//
// Saves on one room also take turns in this process (`withRoomSaveLock`), so
// a save that waits for something never interleaves with another. Two
// processes cannot hold a room together: the room lock keeps the CLI and the
// web app apart.
//
// The settle takes no lock: it runs from any status read. That is safe only
// because every save is synchronous from writing its intent to clearing it,
// so no request can run in between. A save that ever awaits inside that span
// (a background job, an erase after the record) must take the save lock in
// the settle first, or a status read will finish or drop it mid-flight.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { DELETE_WAITS_SENTENCE, FORGET_WAITS_SENTENCE } from "./forget-note-words.js";
import { LEFT_COPY, removeLeftCopies } from "./left-copies.js";

export type CommitKind = "remember" | "memory" | "forget" | "forget-note" | "forget-messages";

/**
 * The order a room's pending saves are finished in: memory first, since the others only add a page or close a
 * conversation; a note erase last, so the words of a save finished here are erased with the rest.
 * A delete of messages after it: it erases words wherever the others left them, and is never undone.
 */
const KINDS: readonly CommitKind[] = ["memory", "remember", "forget", "forget-note", "forget-messages"];

function commitDir(roomDir: string): string {
	return path.join(roomDir, "runtime", "commit");
}

export function commitIntentPath(roomDir: string, kind: CommitKind): string {
	return path.join(commitDir(roomDir), `${kind}.json`);
}

/**
 * Refuses a save while a note's Forget the settle could not finish still waits: that Forget erases with the words it
 * stored, so a save now could give the note words it would not find. Callers settle first, so a waiting one is stuck.
 */
export function refuseWhileForgetWaits(roomDir: string): void {
	if (!fs.existsSync(commitIntentPath(roomDir, "forget-note"))) return;
	// The archive's Delete erases through the same intent (forget-note.ts), and is named as the person did it.
	const deleted = readCommitIntent<{ archiveDelete?: unknown }>(roomDir, "forget-note")?.archiveDelete !== undefined;
	throw Object.assign(new Error(deleted ? DELETE_WAITS_SENTENCE : FORGET_WAITS_SENTENCE), { statusCode: 409, code: "forget_waits" });
}

/** A message or an @ question refused while a delete of messages still waits (deleteWaits). */
export const DELETE_MESSAGES_WAITS_SENTENCE = "Messages you deleted aren't fully gone yet, so this wasn't sent. Try again in a moment.";

/**
 * Whether a delete of messages the settle could not finish still waits (forget-messages.ts) while the open
 * conversation's file still holds the words: until its close, an open window's session holds them too, whatever its
 * file says, so nothing may send or read it to a model. One that owes only other files and copies shuts nothing; one
 * an earlier version wrote names nothing it owes, and waits. Callers settle first, so a waiting one is stuck.
 */
export function deleteWaits(roomDir: string): boolean {
	if (!fs.existsSync(commitIntentPath(roomDir, "forget-messages"))) return false;
	return readCommitIntent<{ owed?: { live?: unknown } }>(roomDir, "forget-messages")?.owed?.live !== false;
}

/** The session files, by their path in the room's folder, that a delete of messages could not rewrite yet: recall leaves them out. */
export function filesOwedByDelete(roomDir: string): ReadonlySet<string> {
	if (!fs.existsSync(commitIntentPath(roomDir, "forget-messages"))) return new Set();
	const files = readCommitIntent<{ owed?: { files?: unknown } }>(roomDir, "forget-messages")?.owed?.files;
	return new Set(Array.isArray(files) ? files.filter((file): file is string => typeof file === "string") : []);
}

/**
 * Written whole or not at all: a torn intent would be worse than none. `withinForget`: the save is the waiting Forget's
 * own last step (a note it keeps shortened, forget-note.ts), or a settled delete's own intent, ids only, noting what it
 * still owes (forget-messages.ts): that Forget's intent does not refuse it.
 */
export function writeCommitIntent(roomDir: string, kind: CommitKind, intent: object, options: { withinForget?: true } = {}): void {
	if (!options.withinForget) refuseWhileForgetWaits(roomDir);
	const file = commitIntentPath(roomDir, kind);
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, JSON.stringify({ version: 1, ...intent }, null, 2) + "\n");
}

/**
 * The save that waits, or null for none and for a file that holds none. One the disk doesn't give just now throws: read
 * as none it would be cleared, and with it what finishes the save, or a Forget.
 */
export function readCommitIntent<T>(roomDir: string, kind: CommitKind): T | null {
	let text: string;
	try {
		text = fs.readFileSync(commitIntentPath(roomDir, kind), "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		throw error;
	}
	try {
		const parsed = JSON.parse(text);
		return parsed && typeof parsed === "object" && parsed.version === 1 ? parsed as T : null;
	} catch {
		return null;
	}
}

export function clearCommitIntent(roomDir: string, kind: CommitKind): void {
	fs.rmSync(commitIntentPath(roomDir, kind), { force: true });
}

/**
 * Takes away an intent's temporary file a kill left before its rename: no save waits on it, and a Forget's holds the
 * note's words. Not one another process of the app is writing just then: its save failed for want of it.
 */
function clearStaleIntentTemps(roomDir: string): void {
	let left: boolean;
	try {
		left = fs.readdirSync(commitDir(roomDir)).some((name) => LEFT_COPY.test(name));
	} catch {
		return;
	}
	if (left) for (const kind of KINDS) removeLeftCopies(commitIntentPath(roomDir, kind));
}

/** Finishes or drops one pending save. It must be safe to run twice, and it clears the intent when it is done. */
export type CommitSettler = (agentId: string, roomDir: string, intent: any) => unknown;
/** What follows a settler that returned, with what it returned: no part of the save, such as telling the open windows. */
export type CommitSettled = (agentId: string, settled: any) => void;

const settlers = new Map<CommitKind, CommitSettler>();
const afterSettled = new Map<CommitKind, CommitSettled>();

export function registerCommitSettler(kind: CommitKind, settle: CommitSettler, after?: CommitSettled): void {
	settlers.set(kind, settle);
	if (after) afterSettled.set(kind, after);
}

const settling = new Set<string>();

/**
 * Finishes every save a crash left pending in this room. Cheap when there is
 * none (one existence check). A settler that fails leaves its intent for the
 * next request and logs one line without content; the room stays usable,
 * except that while a note's Forget waits no memory save is taken
 * (refuseWhileForgetWaits).
 * Re-entrant calls (a settler reading the room's status) return at once.
 */
export function settleCommits(agentId: string, roomDir: string): void {
	if (settling.has(agentId) || !fs.existsSync(commitDir(roomDir))) return;
	settling.add(agentId);
	try {
		clearStaleIntentTemps(roomDir);
		for (const kind of KINDS) {
			let intent: unknown;
			try {
				intent = readCommitIntent<unknown>(roomDir, kind);
			} catch (error) {
				console.error(`[memory-commit] a pending ${kind} save in ${agentId} can't be read yet: ${(error as NodeJS.ErrnoException)?.code ?? "Error"}`);
				continue;
			}
			if (!intent) {
				clearCommitIntent(roomDir, kind);
				continue;
			}
			const settle = settlers.get(kind);
			if (!settle) continue;
			let settled: unknown;
			try {
				settled = settle(agentId, roomDir, intent);
			} catch (error) {
				console.error(`[memory-commit] a pending ${kind} save in ${agentId} could not be finished yet: ${(error as Error)?.name ?? "Error"}`);
				continue;
			}
			try {
				afterSettled.get(kind)?.(agentId, settled);
			} catch (error) {
				console.error(`[memory-commit] what follows a settled ${kind} save in ${agentId} failed: ${(error as Error)?.name ?? "Error"}`);
			}
		}
	} finally {
		settling.delete(agentId);
	}
}

const chains = new Map<string, Promise<unknown>>();

/**
 * Runs one save on a room after the room's previous save has ended, failed or
 * not. Other rooms never wait. The save re-reads the memory file itself, so
 * two saves that arrive together both land, one after the other. The key is
 * the room id trimmed, as validatePersistentAgentId reads it, so a route that
 * passes the raw request id and one that passes the validated id share a lock.
 */
export function withRoomSaveLock<T>(agentIdRaw: string, save: () => T | Promise<T>): Promise<T> {
	const agentId = String(agentIdRaw ?? "").trim();
	const previous = chains.get(agentId) ?? Promise.resolve();
	const run = previous.then(() => save());
	const tail = run.then(() => undefined, () => undefined);
	chains.set(agentId, tail);
	void tail.then(() => {
		if (chains.get(agentId) === tail) chains.delete(agentId);
	});
	return run;
}
