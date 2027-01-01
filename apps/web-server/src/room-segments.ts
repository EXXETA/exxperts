// A room's one long chat, read as a chain of segments: the reader only. The
// writer is room-segment-close.ts, in a room whose one-chat switch is on; a
// release before it reads what it wrote, so going back loses nothing. On a room
// with no segment, every reader here finds nothing.
//
// What the writer must write, and nothing else (the contract):
//
//   runtime/segments/<conversation id>/<seq>.json, seq six digits from
//   000001, in chat order, one file per closed segment:
//     {
//       "schemaVersion": 1,
//       "conversationId": "<conversation id>",
//       "seq": <the number in the file name>,
//       "closedAt": "<ISO time the segment closed>",
//       "reason": "shortening" | "items" | "size" | "forget" | "model", which the reader
//                 does not read and a finish of a half-done close does,
//       "items": [<the screen items of the closed stretch, as the conversation
//                  record holds them>],
//       "session": {
//         "sessionFileRelPath": "runtime/pi-sessions/<conversation id>.<name>.jsonl",
//         "sessionId": "<that file's session id>",
//         "bootPromptSnapshotRelPath": "runtime/pi-sessions/<conversation id>.<name>.boot-prompt.txt",
//         "stretchEndsAt": "<id of the last session entry of this stretch>"
//       }
//     }
//   Every item is an object with a string id and kind; a part whose items the
//   page can't draw is left out there (in-room-chat.tsx).
//
//   runtime/segments/<conversation id>/<seq>.ids.json, beside a part of the
//   conversation's own, written with it and whenever it is written again:
//     { "schemaVersion": 1, "size": <the part's file size in bytes>, "ids": ["<item id>", ...] }
//   the ids of its items, so the first save after a start need not read every
//   part. It holds only while its size is the part's; one missing or out of
//   step costs a read of the part. A release before it ignores it. Every session file and
//   start text of a conversation, a closed segment's and the live one's, is
//   named after the conversation as above, so Forget erases them by their name
//   without reading a segment file that may not read (forget-erase.ts).
//   The live conversation (runtime/threads/<id>.json and the session file its
//   record names) holds the rest: a closed segment's items are never in the
//   live record too, though a cut between the two writes may leave one in both,
//   which the screen shows once. The entries after stretchEndsAt in a closed
//   segment's session file are the kept tail, read from the next segment.
//   A session file seeded at a close opens with the entries that set its model
//   and thinking level, then its summary as a compaction entry where one is
//   kept, which the session reader skips (session-path-reader.ts), then the kept
//   tail with each entry's id.
//
//   An earlier conversation of the same room can be a closed part, read in
//   place: its record carries
//     "adopted": { "conversationId": "<that conversation's id>", "startedAt": "<ISO time it began>" }
//   with "items": [], and its session names that conversation's own session
//   file and start text, named after that conversation's id; stretchEndsAt is
//   the last entry on its path. Its items are read from that conversation's own
//   record (runtime/threads/<its id>.json). One that has closed parts itself, or
//   adopted others, keeps them in its own folder: they are read before it, and
//   its record's number leaves room for theirs. It gives nothing on a shared
//   server; nor when the id is not a conversation this room holds, a Forget
//   erased it whole, or a second record claims the same id.
//
//   <session file>.marks.json, beside every session file, live or closed,
//   written only when it has an id to name:
//     { "schemaVersion": 1, "learningOff": ["<entry id>", ...], "forgotten": ["<entry id>", ...] }
//   The ids are that session file's entry ids. Remember and the room's recall
//   never read a marked entry.
//
//   Nothing goes in the conversation record: an older release's save keeps
//   only the fields it knows.
//
// A segment file that can't be read, or carries a schemaVersion this release
// does not know, is skipped and counted, never fatal: the rest still shows.
// A marks file that is there and can't be read refuses the read of its session
// file instead, since reading it whole would send marked words on.
//
// Only node's own modules here, and the edition switch: Forget's erase works
// from the room folder alone and uses these names too (forget-erase.ts).

import fs from "node:fs";
import path from "node:path";
import { oneChatOn } from "./one-chat-switch.js";
import { isSharedServer } from "./server-hooks.js";

const SEGMENT_FILE = /^(\d{6})\.json$/;
const CONVERSATION_ID = /^[a-zA-Z0-9_-]{8,120}$/;

/** The session a closed segment names: its file, its start text and where its stretch ends. */
export interface ClosedSegmentSession {
	sessionFileRelPath: string;
	sessionId: string;
	bootPromptSnapshotRelPath: string;
	stretchEndsAt: string;
}

export interface ClosedSegment {
	seq: number;
	closedAt: string;
	items: unknown[];
	session: ClosedSegmentSession;
	/** An earlier conversation of the room, read in place: its items and files are its own. Absent on the conversation's own parts. */
	adopted?: { conversationId: string; startedAt: string };
}

/** A closed segment's file, by its conversation and number; not yet read. */
export interface ClosedSegmentFile {
	conversationId: string;
	seq: number;
	file: string;
}

/** The ids of a closed part's items, beside it (the contract above). */
export function closedItemIdsFileOf(segmentFile: string): string {
	return segmentFile.replace(/\.json$/, ".ids.json");
}

/** The item ids beside a closed part, while they are in step with it; null when they are missing, unreadable or out of step. */
export function readClosedItemIds(segmentFile: string, segmentSize: number): string[] | null {
	try {
		const parsed = JSON.parse(fs.readFileSync(closedItemIdsFileOf(segmentFile), "utf-8"));
		const ids: unknown = parsed?.ids;
		if (parsed?.schemaVersion !== 1 || parsed.size !== segmentSize || !Array.isArray(ids) || !ids.every(nonEmpty)) return null;
		return ids;
	} catch {
		return null;
	}
}

/** The folder of one conversation's closed segments; null for an id that is not a conversation id. */
export function segmentsDir(roomDir: string, conversationId: string): string | null {
	return CONVERSATION_ID.test(conversationId) ? path.join(roomDir, "runtime", "segments", conversationId) : null;
}

/** Every conversation that has a segment folder, by its id. */
export function conversationsWithSegments(roomDir: string): string[] {
	try {
		return fs.readdirSync(path.join(roomDir, "runtime", "segments")).filter((name) => CONVERSATION_ID.test(name)).sort();
	} catch {
		return [];
	}
}

/** One conversation's closed segment files, oldest first. */
export function closedSegmentFiles(roomDir: string, conversationId: string): ClosedSegmentFile[] {
	try {
		return listedSegmentFiles(roomDir, conversationId);
	} catch {
		return [];
	}
}

/** closedSegmentFiles for a delete, or for the next part's number: none only where the folder isn't there; one that can't be listed throws, as it may hold the words. */
export function closedSegmentFilesOrThrow(roomDir: string, conversationId: string): ClosedSegmentFile[] {
	try {
		return listedSegmentFiles(roomDir, conversationId);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw new Error("the parts of the chat could not be listed");
	}
}

function listedSegmentFiles(roomDir: string, conversationId: string): ClosedSegmentFile[] {
	const dir = segmentsDir(roomDir, conversationId);
	if (!dir) return [];
	const names = fs.readdirSync(dir);
	return names
		.map((name) => ({ name, match: SEGMENT_FILE.exec(name) }))
		.filter((entry): entry is { name: string; match: RegExpExecArray } => !!entry.match && Number(entry.match[1]) > 0)
		.map(({ name, match }) => ({ conversationId, seq: Number(match[1]), file: path.join(dir, name) }))
		.sort((a, b) => a.seq - b.seq);
}

/** The conversation's closed parts where they can exist: none on a shared server, which never writes one, so a file found there counts for nothing. */
export function ownClosedSegmentFiles(roomDir: string, conversationId: string): ClosedSegmentFile[] {
	return isSharedServer() ? [] : closedSegmentFiles(roomDir, conversationId);
}

/**
 * Whether a conversation has closed parts of its own words. Earlier conversations it reads in place leave it as fresh
 * as it was: they stay theirs, and the next chat takes them in again. Every part of its own comes after the adopted
 * ones (room-segment-close.ts adopterLocked), so the newest tells; one that can't be read counts as its own. Every
 * room status asks, and a part may be large: it is read again only when it changed.
 */
export function hasOwnClosedParts(roomDir: string, conversationId: string): boolean {
	const newest = ownClosedSegmentFiles(roomDir, conversationId).at(-1);
	if (!newest) return false;
	const stat = fs.statSync(newest.file, { throwIfNoEntry: false });
	if (!stat) return true;
	const known = NEWEST_OWN.get(path.dirname(newest.file));
	if (known?.file === newest.file && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.own;
	const own = adoptedIdIn(newest) === null;
	NEWEST_OWN.set(path.dirname(newest.file), { file: newest.file, size: stat.size, mtimeMs: stat.mtimeMs, own });
	return own;
}

/** Whether each conversation's newest closed part is its own, by its folder. */
const NEWEST_OWN = new Map<string, { file: string; size: number; mtimeMs: number; own: boolean }>();

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isItem = (item: unknown): boolean => typeof item === "object" && item !== null && nonEmpty((item as { id?: unknown }).id) && nonEmpty((item as { kind?: unknown }).kind);
/** A file of the conversation's own in runtime/pi-sessions, as the contract names them: no folder, no step out. */
const ownFile = (conversationId: string, relPath: unknown, ending: string): relPath is string => {
	const prefix = `runtime/pi-sessions/${conversationId}.`;
	return typeof relPath === "string" && relPath.startsWith(prefix) && relPath.endsWith(ending) && !relPath.slice(prefix.length).includes("/") && !relPath.includes("..");
};

/** The room folder a segment file sits in: <room>/runtime/segments/<conversation id>/<seq>.json. */
const roomOf = (segment: ClosedSegmentFile): string => path.resolve(path.dirname(segment.file), "..", "..", "..");

/** A conversation's record in a room, as stored; null when there is none or it can't be read. */
export function conversationRecord(roomDir: string, conversationId: string): any | null {
	try {
		return JSON.parse(fs.readFileSync(path.join(roomDir, "runtime", "threads", `${conversationId}.json`), "utf-8"));
	} catch {
		return null;
	}
}

/** Whether Forget erased a conversation whole: its record is closed for a Forget. */
export function forgottenWhole(record: any): boolean {
	return record?.state === "closed" && record.closedReason === "memento";
}

/** The conversation a closed segment's record names as adopted, its guards aside; null for a conversation's own part and for a record that can't be read. */
export function adoptedIdIn(segment: ClosedSegmentFile): string | null {
	try {
		const raw = fs.readFileSync(segment.file, "utf-8");
		if (!raw.includes('"adopted"')) return null;
		const adopted = JSON.parse(raw)?.adopted?.conversationId;
		return nonEmpty(adopted) ? adopted : null;
	} catch {
		return null;
	}
}

/** What each segment record of a room names as adopted, read again only when that record changed. */
const CLAIMS = new Map<string, ReadonlyMap<string, { size: number; mtimeMs: number; adopted: string | null }>>();

/** The room's records as one read found them: how many claim each adopted id, and what each record names, by its file. */
export interface RoomClaims {
	claims: ReadonlyMap<string, number>;
	adoptedIn: ReadonlyMap<string, { adopted: string | null }>;
}

/** A small file of the room's runtime folder; null when it is missing or can't be read. */
function runtimeFile(roomDir: string, file: string): any | null {
	try {
		return JSON.parse(fs.readFileSync(path.join(roomDir, "runtime", file), "utf-8"));
	} catch {
		return null;
	}
}

/**
 * Whether the room's update (memory-update-pass.ts) was done, and not for this chat: its earlier conversations may
 * still have to come before the first part of its own.
 */
export function updateWaits(roomDir: string, conversationId: string): boolean {
	const update = runtimeFile(roomDir, "memory-update.json");
	return nonEmpty(update?.doneAt) && update.chat !== conversationId;
}

/** Whether each conversation with parts was forgotten whole, its record read again only when it changed. */
const FORGOTTEN = new Map<string, { size: number; mtimeMs: number; forgotten: boolean }>();

/** Whether a conversation with parts is gone: forgotten whole, or its record thrown away. */
function goneIn(roomDir: string, conversationId: string): boolean {
	const file = path.join(roomDir, "runtime", "threads", `${conversationId}.json`);
	const stat = fs.statSync(file, { throwIfNoEntry: false });
	if (!stat) return true;
	const known = FORGOTTEN.get(file);
	if (known?.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.forgotten;
	const forgotten = forgottenWhole(conversationRecord(roomDir, conversationId));
	FORGOTTEN.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, forgotten });
	return forgotten;
}

/**
 * How many records of the room, across its conversations, claim each adopted id; one that is gone claims none, so a
 * release that removed it without knowing its parts leaves them free. Each record is told by its size and time, not the
 * folder's time alone, which moves once per clock tick on Linux and Windows.
 */
export function adoptionClaims(roomDir: string): ReadonlyMap<string, number> {
	return roomClaims(roomDir).claims;
}

/** adoptionClaims, with what each record it read names: a walk over a room's parts reads the room once, not once a part. */
export function roomClaims(roomDir: string): RoomClaims {
	const before = CLAIMS.get(roomDir);
	const now = new Map<string, { size: number; mtimeMs: number; adopted: string | null }>();
	const claims = new Map<string, number>();
	const open = runtimeFile(roomDir, "state.json")?.activeThreadId;
	for (const conversationId of conversationsWithSegments(roomDir)) {
		// The open chat is never gone, and its record is the largest.
		if (conversationId !== open && goneIn(roomDir, conversationId)) continue;
		for (const file of closedSegmentFiles(roomDir, conversationId)) {
			const stat = fs.statSync(file.file, { throwIfNoEntry: false });
			if (!stat) continue;
			const known = before?.get(file.file);
			const read = known?.size === stat.size && known.mtimeMs === stat.mtimeMs ? known : { size: stat.size, mtimeMs: stat.mtimeMs, adopted: adoptedIdIn(file) };
			now.set(file.file, read);
			if (read.adopted) claims.set(read.adopted, (claims.get(read.adopted) ?? 0) + 1);
		}
	}
	CLAIMS.set(roomDir, now);
	return { claims, adoptedIn: now };
}

/**
 * Every earlier part of a chat, oldest first: its own closed segments, and before each earlier conversation it adopted
 * that conversation's own earlier parts. Those take the free numbers below the record that adopted it, which
 * adoptConversationLocked leaves, so one count runs through the whole chat. Each entry keeps the conversation whose
 * folder holds it.
 */
export function chatPartFiles(roomDir: string, conversationId: string, seen: ReadonlySet<string> = new Set(), room?: RoomClaims): ClosedSegmentFile[] {
	const own = ownClosedSegmentFiles(roomDir, conversationId);
	const above = new Set([...seen, conversationId]);
	const others = new Set(conversationsWithSegments(roomDir).filter((id) => !above.has(id)));
	if (others.size === 0) return own;
	room ??= roomClaims(roomDir);
	return own.flatMap((file) => {
		const adopted = adoptedIdOf(file, room);
		if (!adopted || !others.has(adopted)) return [file];
		const inner = chatPartFiles(roomDir, adopted, above, room);
		return [...inner.map((part, at) => ({ ...part, seq: file.seq - inner.length + at })), file];
	});
}

/**
 * One closed segment; null when it can't be read, its schemaVersion is not 1, or it is not in the contract's shape.
 * `room` is the room's claims as a walk over many parts read them once (roomClaims); without it they are read here.
 */
export function readClosedSegment(segment: ClosedSegmentFile, room?: RoomClaims): ClosedSegment | null {
	let parsed: any;
	try {
		parsed = JSON.parse(fs.readFileSync(segment.file, "utf-8"));
	} catch {
		return null;
	}
	const session = parsed?.session;
	if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.items) || !(parsed.items as unknown[]).every(isItem)) return null;
	if (typeof parsed.closedAt !== "string" || !Number.isFinite(Date.parse(parsed.closedAt))) return null;
	const adopted = parsed.adopted === undefined ? null : readAdopted(segment, parsed, room);
	if (parsed.adopted !== undefined && !adopted) return null;
	const owner = adopted?.conversationId ?? segment.conversationId;
	if (!ownFile(owner, session?.sessionFileRelPath, ".jsonl") || !ownFile(owner, session.bootPromptSnapshotRelPath, ".boot-prompt.txt")) return null;
	if (!nonEmpty(session.sessionId) || !nonEmpty(session.stretchEndsAt)) return null;
	return {
		seq: segment.seq,
		closedAt: parsed.closedAt,
		items: adopted ? adopted.items : parsed.items,
		session: {
			sessionFileRelPath: session.sessionFileRelPath,
			sessionId: session.sessionId,
			bootPromptSnapshotRelPath: session.bootPromptSnapshotRelPath,
			stretchEndsAt: session.stretchEndsAt,
		},
		...(adopted ? { adopted: { conversationId: adopted.conversationId, startedAt: adopted.startedAt } } : {}),
	};
}

/**
 * The conversation a closed segment adopted, by the segment and the room's claims alone: Forget erases an earlier
 * part's words by its name even where its record can't be read, which readClosedSegment refuses. Null where the
 * segment adopted none, or one another chat claims too.
 */
export function adoptedIdOf(segment: ClosedSegmentFile, room: RoomClaims = roomClaims(roomOf(segment))): string | null {
	if (isSharedServer()) return null;
	try {
		// The room's read names what the record adopted; a record it did not read (a conversation gone) is read here.
		const known = room.adoptedIn.get(segment.file);
		const conversationId = known ? known.adopted : JSON.parse(fs.readFileSync(segment.file, "utf-8"))?.adopted?.conversationId;
		if (!nonEmpty(conversationId) || !CONVERSATION_ID.test(conversationId) || conversationId === segment.conversationId) return null;
		// One another chat claims too is never named: its words are that chat's as well.
		return (room.claims.get(conversationId) ?? 0) === 1 ? conversationId : null;
	} catch {
		return null;
	}
}

/**
 * The conversations a chat's earlier parts read in place, those an earlier part adopted itself included. None on a
 * shared server, and none while the room is not one chat yet: the page shows no earlier part, so Forget takes none.
 */
export function adoptedInChat(agentId: string, roomDir: string, conversationId: string): string[] {
	if (!oneChatOn(agentId)) return [];
	const room = roomClaims(roomDir);
	return chatPartFiles(roomDir, conversationId, new Set(), room).flatMap((file) => adoptedIdOf(file, room) ?? []);
}

/**
 * A part's items as the chat shows them, with the quiet lines saying the day a conversation began: above an earlier
 * conversation's first words, and below the last of them for the chat `openId` itself. The chat's own parts carry none.
 * `files` is the whole chat's (chatPartFiles), `at` the part's place in it.
 */
export function withDayLines(roomDir: string, openId: string, files: readonly ClosedSegmentFile[], at: number, items: readonly unknown[]): unknown[] {
	const ownerOf = (file: ClosedSegmentFile | undefined) => (file ? adoptedIdIn(file) ?? file.conversationId : null);
	const owner = ownerOf(files[at])!;
	if (owner === openId) return [...items];
	const line = (conversationId: string) => {
		const began = Number(conversationRecord(roomDir, conversationId)?.createdAt);
		if (!Number.isFinite(began) || began <= 0) return [];
		return [{ kind: "system", id: `day_${conversationId}`, level: "info", text: new Date(began).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) }];
	};
	const above = items.length > 0 && ownerOf(files[at - 1]) !== owner ? line(owner) : [];
	const below = (ownerOf(files[at + 1]) ?? openId) === openId ? line(openId) : [];
	return [...above, ...items, ...below];
}

/** An adopted record's guards, and the adopted conversation's items; null where any guard fails. */
function readAdopted(segment: ClosedSegmentFile, parsed: any, room?: RoomClaims): { conversationId: string; startedAt: string; items: unknown[] } | null {
	if (isSharedServer()) return null;
	const conversationId = parsed.adopted?.conversationId;
	const startedAt = parsed.adopted?.startedAt;
	if (!nonEmpty(conversationId) || !CONVERSATION_ID.test(conversationId) || conversationId === segment.conversationId) return null;
	if (typeof startedAt !== "string" || !Number.isFinite(Date.parse(startedAt)) || parsed.items.length !== 0) return null;
	const roomDir = roomOf(segment);
	// A chat thrown away with its folder left behind has no parts: another chat may hold them now.
	if (!fs.existsSync(path.join(roomDir, "runtime", "threads", `${segment.conversationId}.json`))) return null;
	const record = conversationRecord(roomDir, conversationId);
	if (!record || forgottenWhole(record) || ((room ?? roomClaims(roomDir)).claims.get(conversationId) ?? 0) !== 1) return null;
	return { conversationId, startedAt, items: Array.isArray(record.items) ? record.items.filter(isItem) : [] };
}

/** The marks file beside a session file. */
export function marksFileOf(sessionFile: string): string {
	return `${sessionFile}.marks.json`;
}

/** A turn sent while Memory was off whose marks are not written yet: the path's last entry before it, and when it was sent. */
export type OffTurn = { leafBefore: string | null; sentAt: number };

/** The off turn beside a session file, written before the turn is sent and removed once its marks are (memory-off-marks.ts). */
export function offTurnFileOf(sessionFile: string): string {
	return `${sessionFile}.off-turn.json`;
}

/**
 * The off turn whose marks are still to be written; null when there is none. One that can't be read reads as sent
 * before the path's first entry, so a cut write keeps every entry out rather than letting one through.
 */
export function readOffTurn(sessionFile: string): OffTurn | null {
	let raw: string;
	try {
		raw = fs.readFileSync(offTurnFileOf(sessionFile), "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		return { leafBefore: null, sentAt: 0 };
	}
	try {
		const parsed = JSON.parse(raw);
		const leafBefore = parsed?.leafBefore === null || (typeof parsed?.leafBefore === "string" && parsed.leafBefore) ? parsed.leafBefore : undefined;
		if (parsed?.schemaVersion !== 1 || leafBefore === undefined || !Number.isFinite(parsed?.sentAt)) return { leafBefore: null, sentAt: 0 };
		return { leafBefore, sentAt: parsed.sentAt };
	} catch {
		return { leafBefore: null, sentAt: 0 };
	}
}

/**
 * The ids on the path after `leafBefore`; the whole path for an empty session's first turn; and where that entry is
 * no longer on the path, those written since the turn was sent.
 */
export function entriesAfter(branch: readonly { id: string; timestamp?: string }[], sent: OffTurn): string[] {
	const at = sent.leafBefore ? branch.findIndex((entry) => entry.id === sent.leafBefore) : -1;
	if (!sent.leafBefore || at >= 0) return branch.slice(at + 1).map((entry) => entry.id);
	return branch.filter((entry) => Date.parse(entry.timestamp ?? "") >= sent.sentAt).map((entry) => entry.id);
}

/**
 * The entry ids the marks beside a session file name, Learning off and
 * forgotten together: none when there is no marks file. Throws when the file is
 * there and can't be read, or its schemaVersion is not 1.
 */
export function readMarkedEntries(sessionFile: string): ReadonlySet<string> {
	let raw: string;
	try {
		raw = fs.readFileSync(marksFileOf(sessionFile), "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return new Set();
		throw new Error("the marks beside a session file could not be read");
	}
	let parsed: any;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error("the marks beside a session file could not be read");
	}
	const ids = (list: unknown) => (Array.isArray(list) ? list.filter(nonEmpty) : null);
	const learningOff = ids(parsed?.learningOff ?? []);
	const forgotten = ids(parsed?.forgotten ?? []);
	if (parsed?.schemaVersion !== 1 || !learningOff || !forgotten) throw new Error("the marks beside a session file could not be read");
	return new Set([...learningOff, ...forgotten]);
}
