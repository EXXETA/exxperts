// The two files a Forget on a shared server keeps in the room's runtime folder,
// ids only, never words:
//
// - who is still to be told that the forgotten conversation took words of
//   theirs: one file per person in forget-notices/, naming the person and the
//   Forgets they are told of, whether or not they may use the room now,
//   removed once a page of theirs says it showed the notice for the newest
//   one, or with their words in the room (room-held-words.ts deleteWordsOf);
// - what of that Forget is still to erase (forget-cleanup.json): the
//   conversations whose held and waiting files go; in a conversation that
//   also keeps words of people who may not use the room (removed or switched
//   off, theirs for now: room-held-words.ts), the ids of the held, waiting and
//   offered messages of the others that go; the ids of the notes and proposals
//   that go; and the people to tell, until each is done. The readers
//   that would bring those words back skip what it names, so they are out of
//   reach from the Forget on, even while a file can't be removed yet.
//
// Each write goes to a temporary file, then a rename. The desktop writes
// neither file.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import type { MessageAuthor } from "./thread-items-by-id.js";

const NOTICES_FOLDER = "forget-notices";
const NOTICE_SCHEMA = 1;
/** The Forgets one person's file remembers, newest last: only the newest is shown. */
const NOTICE_FORGETS_KEPT = 20;
const CLEANUP_FILE = "forget-cleanup.json";
const CLEANUP_SCHEMA = 1;

/** A person to tell of one Forget. */
export type ForgetTold = MessageAuthor & { readonly forget: string };

/** The messages a Forget erases from a conversation it keeps the rest of, by id: held, waiting, and offered back by a kept landing. */
export type ForgetWords = { conversation: string; held: string[]; line: string[]; offered: string[] };

/** What a Forget still has to erase; empty lists once done. */
export type ForgetCleanup = { conversations: string[]; words: ForgetWords[]; lines: string[]; tell: ForgetTold[] };

/** Whether the list has nothing left to erase or tell. */
export const cleanupDone = (cleanup: ForgetCleanup): boolean => cleanup.conversations.length === 0 && cleanup.words.length === 0 && cleanup.lines.length === 0 && cleanup.tell.length === 0;

const ID = /^[\x21-\x7e]{1,200}$/;
const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);
/** A message's id as a page may send it (held-messages-store.ts takes any up to 128 characters), kept as it is. */
const isMessageId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 1000;

const noticeFile = (roomDir: string, who: MessageAuthor): string =>
	path.join(roomDir, "runtime", NOTICES_FOLDER, `${createHash("sha256").update(`${who.space}\0${who.person}`).digest("hex").slice(0, 32)}.json`);

function readNotice(file: string, text?: string): { person: string; space: string; forgets: string[] } | undefined {
	try {
		const parsed = JSON.parse(text ?? fs.readFileSync(file, "utf8")) as { schemaVersion?: unknown; person?: unknown; space?: unknown; forgets?: unknown };
		if (parsed?.schemaVersion !== NOTICE_SCHEMA || !isId(parsed.person) || !isId(parsed.space) || !Array.isArray(parsed.forgets)) return undefined;
		const forgets = parsed.forgets.filter(isId);
		return forgets.length ? { person: parsed.person, space: parsed.space, forgets } : undefined;
	} catch {
		return undefined;
	}
}

/** Notes that this person is to be told of this Forget; one told of it already, or noted already, writes nothing. Throws what the disk throws. */
export function noteForgetNotice(roomDir: string, told: ForgetTold): void {
	const file = noticeFile(roomDir, told);
	const known = readNotice(file);
	if (known?.forgets.includes(told.forget)) return;
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: NOTICE_SCHEMA, person: told.person, space: told.space, forgets: [...(known?.forgets ?? []), told.forget].slice(-NOTICE_FORGETS_KEPT) }, null, 2)}\n`);
}

/** The Forget this person is still to be told of, the newest; none when they are told of every one. */
export function forgetNoticeOf(roomDir: string, who: MessageAuthor): string | undefined {
	const known = readNotice(noticeFile(roomDir, who));
	return known && known.person === who.person && known.space === who.space ? known.forgets[known.forgets.length - 1] : undefined;
}

/** A page of this person showed the notice of this Forget: their file goes, unless a newer Forget is noted since. Whether it went. */
export function forgetNoticeShown(roomDir: string, who: MessageAuthor, forget: string): boolean {
	if (forgetNoticeOf(roomDir, who) !== forget) return false;
	fs.rmSync(noticeFile(roomDir, who), { force: true });
	return true;
}

/**
 * Removes a temporary file a cut left mid-write in the notices' folder: its Forget's recovery wrote the notice again.
 * Runs inside a Forget, which no other notice write meets. A notice stays until a page of its person shows it, or
 * until their words in the room are deleted (dropForgetNoticeOf), whether or not they may use the room now.
 */
export function dropCutNotices(roomDir: string): void {
	const dir = path.join(roomDir, "runtime", NOTICES_FOLDER);
	let names: string[];
	try {
		names = fs.readdirSync(dir);
	} catch {
		return;
	}
	for (const name of names) if (!name.endsWith(".json")) fs.rmSync(path.join(dir, name), { force: true });
}

/** The people with a notice in the room, read without blocking the server; a folder that is there and can't be listed throws. */
export async function forgetNoticeHolders(roomDir: string): Promise<MessageAuthor[]> {
	const dir = path.join(roomDir, "runtime", NOTICES_FOLDER);
	let names: string[];
	try {
		names = await fs.promises.readdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw error;
	}
	const holders: MessageAuthor[] = [];
	for (const name of names.filter((each) => each.endsWith(".json"))) {
		const file = path.join(dir, name);
		const known = readNotice(file, await fs.promises.readFile(file, "utf8").catch(() => ""));
		if (known) holders.push({ person: known.person, space: known.space });
	}
	return holders;
}

/**
 * This person's notice goes with the rest of what they left in the room, and so do the notices for them a Forget has
 * still to write (the cleanup list's `tell`), so no retry writes one later. Whether either was there; throws what the
 * disk throws, a cleanup list that can't be read included.
 */
export function dropForgetNoticeOf(roomDir: string, who: MessageAuthor): boolean {
	const file = noticeFile(roomDir, who);
	const noted = fs.existsSync(file);
	fs.rmSync(file, { force: true });
	const listed = readForgetCleanup(roomDir);
	if (!listed) throw new Error("the room's forget cleanup list can't be read");
	const tell = listed.tell.filter((one) => one.person !== who.person || one.space !== who.space);
	if (tell.length !== listed.tell.length) writeForgetCleanup(roomDir, { ...listed, tell });
	return noted || tell.length !== listed.tell.length;
}

const cleanupFile = (roomDir: string): string => path.join(roomDir, "runtime", CLEANUP_FILE);

/** What is still to erase; none when there is no file. Undefined when it can't be read: a reader then treats everything it might name as named. */
export function readForgetCleanup(roomDir: string): ForgetCleanup | undefined {
	let raw: string;
	try {
		raw = fs.readFileSync(cleanupFile(roomDir), "utf8");
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? { conversations: [], words: [], lines: [], tell: [] } : undefined;
	}
	try {
		const parsed = JSON.parse(raw) as { schemaVersion?: unknown; conversations?: unknown; words?: unknown; lines?: unknown; tell?: unknown };
		if (parsed?.schemaVersion !== CLEANUP_SCHEMA) return undefined;
		const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isId) : []);
		const tell = (Array.isArray(parsed.tell) ? parsed.tell : []).flatMap((raw) => {
			const one = raw as { person?: unknown; space?: unknown; forget?: unknown } | null;
			return one && isId(one.person) && isId(one.space) && isId(one.forget) ? [{ person: one.person, space: one.space, forget: one.forget }] : [];
		});
		// An older list has no words; one whose conversation is no id names nothing.
		const words = (Array.isArray(parsed.words) ? parsed.words : []).flatMap((raw) => {
			const one = raw as { conversation?: unknown; held?: unknown; line?: unknown; offered?: unknown } | null;
			const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isMessageId) : []);
			return one && isId(one.conversation) ? [{ conversation: one.conversation, held: ids(one.held), line: ids(one.line), offered: ids(one.offered) }] : [];
		});
		return { conversations: list(parsed.conversations), words, lines: list(parsed.lines), tell };
	} catch {
		return undefined;
	}
}

/** Writes what is still to erase; an empty one removes the file. Throws what the disk throws. */
export function writeForgetCleanup(roomDir: string, cleanup: ForgetCleanup): void {
	if (cleanupDone(cleanup)) {
		fs.rmSync(cleanupFile(roomDir), { force: true });
		return;
	}
	fs.mkdirSync(path.dirname(cleanupFile(roomDir)), { recursive: true, mode: 0o700 });
	writeFileAtomic(cleanupFile(roomDir), `${JSON.stringify({ schemaVersion: CLEANUP_SCHEMA, ...cleanup }, null, 2)}\n`);
}

/** Adds a Forget's erase to what is still to erase, each id once. Throws what the disk throws, a file that can't be read included: nothing it held is lost. */
export function addForgetCleanup(roomDir: string, more: ForgetCleanup): void {
	const known = readForgetCleanup(roomDir);
	if (!known) throw new Error("the room's forget cleanup list can't be read");
	const told = (one: ForgetTold): string => JSON.stringify([one.space, one.person, one.forget]);
	const tell = [...known.tell];
	for (const one of more.tell) if (!tell.some((kept) => told(kept) === told(one))) tell.push(one);
	const words = [...known.words];
	for (const one of more.words) {
		const at = words.findIndex((kept) => kept.conversation === one.conversation);
		const kept = at < 0 ? undefined : words[at];
		const merged = kept ? { conversation: one.conversation, held: [...new Set([...kept.held, ...one.held])], line: [...new Set([...kept.line, ...one.line])], offered: [...new Set([...kept.offered, ...one.offered])] } : one;
		if (at < 0) words.push(merged);
		else words[at] = merged;
	}
	writeForgetCleanup(roomDir, {
		conversations: [...new Set([...known.conversations, ...more.conversations])],
		words,
		lines: [...new Set([...known.lines, ...more.lines])],
		tell,
	});
}

/** The note and proposal ids the cleanup list names, for a reader to leave out; undefined when it can't be read. */
export function forgottenLineIds(roomDir: string): ReadonlySet<string> | undefined {
	const known = readForgetCleanup(roomDir);
	return known ? new Set(known.lines) : undefined;
}
