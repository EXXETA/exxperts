// Messages the person queued while a room answered that no answer took and
// no window received: the window was gone, or the server stopped. They wait
// here, one file per conversation, until the person sends, edits or removes
// them; nothing sends them by itself. The running answer's own waiting
// messages stay in its memory (room-socket.ts `pendingSteers`); only the ones
// it gives up come here.
//
// Each write reads the file, changes it and puts it back through a temporary
// file and a rename, so a write cut halfway leaves the last whole list, and
// holding a message twice keeps it once (by id). A page's new message meets
// held-message-limits.ts as it enters (room-held-words.ts newMessageRefusal,
// and a page's `hold`); the server's own moves of words it already has
// (holdMoved) are never refused for them, and none held already is ever
// pushed out. The limits are each person's.
//
// The same file keeps the ids of the copies a send or a Remove took off the list
// (`taken`), with each one's length, never its words or who wrote them: a page that
// still lists one may send it again in place of others (`sendsOn`), and those
// words are left out (room-held-words.ts wordsWithout). They go with the file.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { syncFolder } from "@exxeta/exxperts-runtime";
import type { GatewayFind, QuotaWay } from "../../web-ui/src/turn-failure-line.js";
import { fitsHeldLimits, MAX_LINE_ENTRIES, MAX_LINE_ENTRIES_EACH, MAX_QUEUED_MESSAGE_CHARS } from "./held-message-limits.js";
import type { CredentialKey } from "./model-not-offered.js";
import { DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, persistentAgentRootPath } from "./persistent-room-workspace-policy.js";
import { isSharedServer } from "./server-hooks.js";
import { type MessageAuthor, readMessageAuthor, readShownPrompt, sameAuthor, type ShownPrompt } from "./thread-items-by-id.js";

export interface HeldMessage {
	id: string;
	text: string;
	/** On a shared server, who wrote it: only the server writes it, and a page is never shown it. */
	author?: MessageAuthor;
	/**
	 * The message whose words it holds, one that failed or was cut (a waiting message's id, or a page's), by the id its
	 * sender's page gave it: a page that never heard that message was taken knows it from this that its words are held.
	 * Only the server writes it.
	 */
	from?: string;
	/**
	 * Held while the answer to this message ran (its id as its page gave it), so sent after it: that message's not-sent
	 * copy goes above it, in the order the two were sent. Only the server writes it.
	 */
	sentAfter?: string;
	/** Its message was not sent: its answer failed, or the room refused it. Its page offers Try again. */
	notSent?: true;
	/** The files it named, by their names in the room's Attachments: sent again with it. */
	files?: string[];
	/**
	 * It was sent with Memory off, or a copy it was made from was: sent on, it goes with Memory off, after a reload too.
	 * Off is sticky: a later copy of the same message never turns it on.
	 */
	memoryOff: boolean;
	/** Why its answer failed, for its page to say once where no line says it yet (it failed while nobody was in the room). Only the server writes it. */
	cause?: HeldCause;
	/**
	 * Its line went into a closed part of a one-chat room (room-segment-close.ts), where a page opening the room does not
	 * look: no page says its cause again. Only the server writes it.
	 */
	saidEarlier?: true;
	/**
	 * On a shared server, where the conversation's record still keeps its words: the step back of each failed try. The
	 * held copy's ending erases them there (room-held-words.ts endHeldCopies). Only the server writes it, and a page is
	 * never shown it.
	 */
	record?: RecordLink[];
	/** The ids it was held under before (a resend that came back under another id, an edit): a deletion notes each. Only the server writes it. */
	was?: string[];
	/**
	 * Sent again, and not yet known to have landed: hidden from the pages and kept with its links until the resend's own
	 * mark is on the conversation's path, or it comes back. Only the server writes it.
	 */
	resending?: true;
}

/**
 * A held copy a send or a Remove took off the list: its id and its words' length, so a message sent in place of it and
 * others can leave its words out. Nothing names who wrote it: a person's words go with them, and so does every trace.
 * A copy held again under its id is no longer taken. `as`: the message its words were sent in, or that is held in
 * its place; its own id when it was sent on under it; a Remove has none.
 */
export interface TakenCopy { id: string; size: number; as?: string }

/** How many taken copies a conversation's list remembers, the newest kept. */
const MAX_TAKEN = 500;

/** A held copy's link to the record's copy of its words: the conversation, and the server's own id of the step back there. */
export interface RecordLink { conversation: string; stepBack: string }

/** Links and earlier ids one held message carries: far more than any message is tried. */
const MAX_LINKS = 100;
const CONVERSATION_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** A held message's links as the file keeps them, read leniently: one of the wrong shape is left out. */
export function readRecordLinks(raw: unknown): RecordLink[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((link: any) => (typeof link?.conversation === "string" && CONVERSATION_ID.test(link.conversation) && typeof link?.stepBack === "string" && link.stepBack && link.stepBack.length <= 128 ? [{ conversation: link.conversation, stepBack: link.stepBack }] : [])).slice(0, MAX_LINKS);
}

/** Both lists of links, each once, in their order. */
export const joinLinks = (a: readonly RecordLink[] | undefined, b: readonly RecordLink[] | undefined): RecordLink[] => {
	const all: RecordLink[] = [];
	for (const link of [...(a ?? []), ...(b ?? [])]) if (!all.some((each) => each.conversation === link.conversation && each.stepBack === link.stepBack)) all.push(link);
	return all.slice(0, MAX_LINKS);
};

const readIds = (raw: unknown): string[] => (Array.isArray(raw) ? [...new Set(raw.filter((id): id is string => typeof id === "string" && !!id && id.length <= 128))].slice(0, MAX_LINKS) : []);

/**
 * Why a failed message was not sent, in kinds and ids only, never a provider's or a model's words: the failure's kind,
 * the model it ran on, who can lift a spent limit, what a gateway's model list said, and whether the key or sign-in
 * notice says it instead. Its page words the line from our own sentences for that kind.
 */
export interface HeldCause {
	failure?: string;
	model?: { provider: string; model: string };
	quotaWay?: QuotaWay;
	gatewayFind?: GatewayFind;
	notice?: true;
	key?: CredentialKey;
	stopped?: true;
}

const CAUSE_KINDS = /^[a-z][a-z-]{0,39}$/;
const CAUSE_IDS = /^[\x21-\x7e]{1,200}$/;
const GATEWAY_FINDS: ReadonlySet<string> = new Set(["model-gone", "address", "model-listed", "unread"]);
const CREDENTIAL_KEYS: ReadonlySet<string> = new Set(["missing", "refused", "no-workspace"]);

/** A held message's cause as the file keeps it, read leniently: a field of the wrong shape is left out. */
export function readHeldCause(raw: unknown): HeldCause | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const value = raw as Record<string, unknown>;
	const id = (field: unknown): field is string => typeof field === "string" && CAUSE_IDS.test(field);
	const model = value.model as Record<string, unknown> | null | undefined;
	const way = value.quotaWay as Record<string, unknown> | null | undefined;
	const noCredit = way?.noCredit === true ? { noCredit: true as const } : {};
	const quotaWay: QuotaWay | undefined = !way || typeof way !== "object" ? undefined
		: (way.kind === "claude-key" || way.kind === "free-day" || way.kind === "shared") ? { kind: way.kind, ...noCredit }
		: (way.kind === "key" || way.kind === "gateway") && id(way.provider) ? { kind: way.kind, provider: way.provider, ...noCredit, ...(way.limitOnly === true ? { limitOnly: true as const } : {}) }
		: way.kind === "sign-in" && id(way.provider) ? { kind: "sign-in", provider: way.provider, ...(id(way.resetsAt) ? { resetsAt: way.resetsAt } : {}), ...(way.byKey === true ? { byKey: true as const } : {}) }
		: undefined;
	const cause: HeldCause = {
		...(typeof value.failure === "string" && CAUSE_KINDS.test(value.failure) ? { failure: value.failure } : {}),
		...(model && typeof model === "object" && id(model.provider) && id(model.model) ? { model: { provider: model.provider, model: model.model } } : {}),
		...(quotaWay ? { quotaWay } : {}),
		...(typeof value.gatewayFind === "string" && GATEWAY_FINDS.has(value.gatewayFind) ? { gatewayFind: value.gatewayFind as GatewayFind } : {}),
		...(value.notice === true ? { notice: true as const } : {}),
		...(typeof value.key === "string" && CREDENTIAL_KEYS.has(value.key) ? { key: value.key as CredentialKey } : {}),
		...(value.stopped === true ? { stopped: true as const } : {}),
	};
	return Object.keys(cause).length ? cause : undefined;
}

const HELD_MESSAGES_DIR = "held-messages";
const LINE_FOLDER = "waiting-line";
const HELD_SCHEMA_VERSION = 1;

function heldMessagesPath(agentId: string, conversationId: string, root: string): string | null {
	// A conversation id names a file: anything that could leave the folder is no conversation.
	if (!/^[A-Za-z0-9_-]{1,128}$/.test(conversationId)) return null;
	return path.join(persistentAgentRootPath(agentId, root), "runtime", HELD_MESSAGES_DIR, `${conversationId}.json`);
}

/**
 * The files that hold a conversation's held messages and its waiting line in a
 * room's folder: the lists and any leftover of a write a crash cut short.
 * Forget erases them. `strict`: only a folder that is not there holds none; a folder that can't be listed throws, for a
 * caller that must not take "unknown" for "none".
 */
export function heldMessageFiles(roomDir: string, conversationId: string, strict = false): string[] {
	return [HELD_MESSAGES_DIR, LINE_FOLDER].flatMap((folder) => {
		const dir = path.join(roomDir, "runtime", folder);
		let names: string[] = [];
		try {
			names = fs.readdirSync(dir);
		} catch (error) {
			if (strict && (error as NodeJS.ErrnoException)?.code !== "ENOENT") throw new Error("the held words could not be listed", { cause: error });
			return [];
		}
		return names.filter((name) => name === `${conversationId}.json` || (name.startsWith(`${conversationId}.json.`) && name.endsWith(".tmp"))).map((name) => path.join(dir, name));
	});
}

/**
 * The conversations with a held list or a waiting line in a room's folder, a leftover of a write a crash cut short
 * included: what a Forget on a shared server erases besides its own conversation. A folder that can't be listed throws.
 */
export function conversationsWithWords(roomDir: string): string[] {
	const ids = [HELD_MESSAGES_DIR, LINE_FOLDER].flatMap((folder) => {
		try {
			return fs.readdirSync(path.join(roomDir, "runtime", folder));
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
			throw error;
		}
	}).map((name) => /^([A-Za-z0-9_-]{1,128})\.json(\..*\.tmp)?$/.exec(name)?.[1]).filter((id): id is string => !!id);
	return [...new Set(ids)];
}

/**
 * The conversations whose held list or waiting line has a file in the room's folder, and the paths of the temporary
 * files cut writes left in either folder, which no reader opens. Listed without blocking the server; a folder that is
 * there and can't be listed throws.
 */
export async function heldWordsFiles(agentId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): Promise<{ held: string[]; lines: string[]; leftovers: string[] }> {
	const found = { held: [] as string[], lines: [] as string[], leftovers: [] as string[] };
	for (const [folder, into] of [[HELD_MESSAGES_DIR, found.held], [LINE_FOLDER, found.lines]] as const) {
		const dir = path.join(persistentAgentRootPath(agentId, root), "runtime", folder);
		let names: string[];
		try {
			names = await fs.promises.readdir(dir);
		} catch (error) {
			if ((error as NodeJS.ErrnoException)?.code === "ENOENT") continue;
			throw error;
		}
		for (const name of names) {
			const conversation = name.endsWith(".json") ? name.slice(0, -".json".length) : "";
			if (/^[A-Za-z0-9_-]{1,128}$/.test(conversation)) into.push(conversation);
			else if (/\.json\.\d+\.\d+\.tmp$/.test(name)) found.leftovers.push(path.join(dir, name));
		}
	}
	return found;
}

/** Files one held message names: as many as one message carries, each a name of the room's Attachments. */
const MAX_HELD_FILES = 50;

function readFileNames(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	return raw.filter((name): name is string => typeof name === "string" && name.length > 0 && name.length <= 255 && !/[\\/]/.test(name)).slice(0, MAX_HELD_FILES);
}

/**
 * The messages a page sends, read leniently: an id and some words or files each, no words longer than a queued message
 * may be (`maxChars`). `notSent`, `files` and `memoryOff` as the message carries them. A page marks every message it
 * sent with Memory off, so one of its messages with no mark went with Memory on; a stored one with no mark (`stored`:
 * held before the mark was always written) reads as off, since nothing shows it was not.
 */
export function readHeldMessageList(raw: unknown, maxChars = MAX_QUEUED_MESSAGE_CHARS, stored = false): HeldMessage[] {
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((entry: any) => {
		if (typeof entry?.id !== "string" || !entry.id || entry.id.length > 128 || typeof entry?.text !== "string" || entry.text.length > maxChars) return [];
		const files = readFileNames(entry.files);
		if (!entry.text.trim() && files.length === 0) return [];
		return [{ id: entry.id, text: entry.text, ...(entry.notSent === true ? { notSent: true as const } : {}), ...(files.length ? { files } : {}), memoryOff: stored ? entry.memoryOff !== false : entry.memoryOff === true }];
	});
}

/** A held message as its writer's page is shown it: its id, its words and files, whether it was sent and why not, Memory off, and the message they came from. One sent again is shown nowhere. */
export const heldAsShown = (messages: readonly HeldMessage[]): HeldMessage[] => messages.filter((message) => !message.resending).map(({ id, text, from, notSent, files, memoryOff, cause, saidEarlier }) => ({ id, text, ...(from ? { from } : {}), ...(notSent ? { notSent } : {}), ...(files?.length ? { files } : {}), memoryOff, ...(cause ? { cause } : {}), ...(saidEarlier ? { saidEarlier } : {}) }));

/** Messages the room could not keep, as their writer's page is told of them: their words and files, and Memory off. */
export const unheldAsShown = (messages: readonly HeldMessage[]): Array<Pick<HeldMessage, "id" | "text" | "files" | "memoryOff">> => messages.map(({ id, text, files, memoryOff }) => ({ id, text, ...(files?.length ? { files } : {}), memoryOff }));

/**
 * The held messages, none when the file is absent. A file that is there and can't be read or parsed holds messages
 * nobody can name: it throws, so no write replaces it (a change reads it this way). Pages are shown it through
 * readHeldMessages, which reads such a file as holding none.
 */
function readKnownFile(file: string): HeldMessage[] {
	return readKnownList(file).messages;
}

/** The list and its taken copies; throws, as readKnownFile does, when the file is there and can't be read. */
function readKnownList(file: string): { messages: HeldMessage[]; taken: TakenCopy[] } {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { messages: [], taken: [] };
		throw new Error("the held messages could not be read", { cause: error });
	}
	return { messages: parseKnownFile(text), taken: parseTaken(text) };
}

// Read leniently: an entry that is not whole is no taken copy.
function parseTaken(text: string): TakenCopy[] {
	let raw: unknown;
	try { raw = (JSON.parse(text) as { taken?: unknown } | null)?.taken; } catch { return []; }
	if (!Array.isArray(raw)) return [];
	return raw.flatMap((entry: any): TakenCopy[] => {
		if (typeof entry?.id !== "string" || !entry.id || entry.id.length > 128 || !Number.isSafeInteger(entry.size) || entry.size < 0) return [];
		return [{ id: entry.id, size: entry.size, ...(typeof entry.as === "string" && entry.as && entry.as.length <= 128 ? { as: entry.as } : {}) }];
	}).slice(-MAX_TAKEN);
}

function parseKnownFile(text: string): HeldMessage[] {
	let parsed: { schemaVersion?: unknown; messages?: unknown } | null;
	try {
		parsed = JSON.parse(text) as { schemaVersion?: unknown; messages?: unknown } | null;
	} catch (error) {
		throw new Error("the held messages could not be read", { cause: error });
	}
	if (parsed?.schemaVersion !== HELD_SCHEMA_VERSION || !Array.isArray(parsed.messages)) throw new Error("the held messages could not be read");
	const authors = new Map(parsed.messages.map((entry: any) => [entry?.id, readMessageAuthor(entry?.author)] as const));
	const idIn = (raw: unknown): string | undefined => (typeof raw === "string" && raw && raw.length <= 128 ? raw : undefined);
	const sources = new Map(parsed.messages.map((entry: any) => [entry?.id, idIn(entry?.from)] as const));
	const sentAfter = new Map(parsed.messages.map((entry: any) => [entry?.id, idIn(entry?.sentAfter)] as const));
	const causes = new Map(parsed.messages.map((entry: any) => [entry?.id, readHeldCause(entry?.cause)] as const));
	const records = new Map(parsed.messages.map((entry: any) => [entry?.id, readRecordLinks(entry?.record)] as const));
	const was = new Map(parsed.messages.map((entry: any) => [entry?.id, readIds(entry?.was)] as const));
	const resending = new Set(parsed.messages.filter((entry: any) => entry?.resending === true).map((entry: any) => entry?.id));
	const saidEarlier = new Set(parsed.messages.filter((entry: any) => entry?.saidEarlier === true).map((entry: any) => entry?.id));
	// The desktop holds a failed message of any length (its disk is its person's own), so its file is read whole, as it
	// was written; a shared server's entries never pass the cap its intake keeps.
	return readHeldMessageList(parsed.messages, isSharedServer() ? MAX_QUEUED_MESSAGE_CHARS : Number.POSITIVE_INFINITY, true).map((message) => {
		const author = authors.get(message.id);
		const from = sources.get(message.id);
		const cause = causes.get(message.id);
		const after = sentAfter.get(message.id);
		const record = records.get(message.id) ?? [];
		const earlier = was.get(message.id) ?? [];
		return { ...message, ...(author ? { author } : {}), ...(from ? { from } : {}), ...(after ? { sentAfter: after } : {}), ...(cause ? { cause } : {}), ...(record.length ? { record } : {}), ...(earlier.length ? { was: earlier } : {}), ...(resending.has(message.id) ? { resending: true as const } : {}), ...(saidEarlier.has(message.id) ? { saidEarlier: true as const } : {}) };
	});
}

function readFile(file: string): HeldMessage[] {
	try {
		return readKnownFile(file);
	} catch {
		return [];
	}
}

/**
 * The list written whole, with its taken copies (`taken`, those on file when not given): one held again under its id,
 * and not sent again (`resending`), is taken no more. Nothing left in either, the file goes.
 */
function writeFile(file: string, messages: HeldMessage[], taken?: readonly TakenCopy[]): void {
	const all = taken ?? readKnownList(file).taken;
	const kept = all.filter((copy, n) => !all.slice(n + 1).some((later) => later.id === copy.id) && !messages.some((message) => message.id === copy.id && !message.resending)).slice(-MAX_TAKEN);
	if (messages.length === 0 && kept.length === 0) {
		fs.rmSync(file, { force: true });
		return;
	}
	writeListFile(file, JSON.stringify({ schemaVersion: HELD_SCHEMA_VERSION, messages, ...(kept.length ? { taken: kept } : {}) }));
}

const takenOf = (copy: HeldMessage, as?: string): TakenCopy => ({ id: copy.id, size: copy.text.length, ...(as ? { as } : {}) });

/**
 * Whether one of heldMessageFiles' files keeps words: a held list that reads whole and holds no message (only the ids it
 * gave up) keeps none; any other file, or one that can't be read, may.
 */
export function heldFileKeepsWords(file: string): boolean {
	if (path.basename(path.dirname(file)) !== HELD_MESSAGES_DIR || !file.endsWith(".json")) return true;
	try { return readKnownList(file).messages.length > 0; } catch { return true; }
}

/** The copies a send or a Remove took off the conversation's list, oldest first. Never throws: an unreadable list took none. */
export function readTakenCopies(agentId: string, conversationId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): TakenCopy[] {
	const file = heldMessagesPath(agentId, conversationId, root);
	try { return file ? readKnownList(file).taken : []; } catch { return []; }
}

/**
 * A held list or a line, written whole and flushed: the temporary copy, the rename, its folder, and the parent of each
 * folder made now, so what the room confirms as held survives a power cut. A failed flush throws, as a failed write does.
 */
function writeListFile(file: string, content: string): void {
	const folder = path.dirname(file);
	// The folders missing now, read before they are made: Node 24 on Windows names the first one it made as a \\?\ path, which going up from the folder never meets.
	const missing: string[] = [];
	for (let at = folder; at !== path.dirname(at) && !fs.existsSync(at); at = path.dirname(at)) missing.push(at);
	fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
	const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
	try {
		const fd = fs.openSync(temporary, "w", 0o600);
		try {
			fs.writeFileSync(fd, content);
			fs.fsyncSync(fd);
		} finally {
			fs.closeSync(fd);
		}
		fs.renameSync(temporary, file);
	} catch (error) {
		fs.rmSync(temporary, { force: true });
		throw error;
	}
	syncFolder(folder);
	for (const made of missing) syncFolder(path.dirname(made));
}

/**
 * A list a hold or a keep found as it should be, flushed as its write would have been: an earlier write's flush may have
 * failed after its rename. The file, its folder and the folder's parent.
 */
function flushListFile(file: string): void {
	// Opened to write: Windows flushes no file opened only to read.
	const fd = fs.openSync(file, "r+");
	try {
		fs.fsyncSync(fd);
	} finally {
		fs.closeSync(fd);
	}
	syncFolder(path.dirname(file));
	syncFolder(path.dirname(path.dirname(file)));
}

/** The conversation's held messages, oldest first. Never throws: an absent or damaged file holds none. */
export function readHeldMessages(agentId: string, conversationId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): HeldMessage[] {
	const file = heldMessagesPath(agentId, conversationId, root);
	return file ? readFile(file) : [];
}

/** The conversation's held messages, oldest first; throws when the list is there and can't be read (readKnownFile). */
export function readKnownHeld(agentId: string, conversationId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): HeldMessage[] {
	const file = heldMessagesPath(agentId, conversationId, root);
	return file ? readKnownFile(file) : [];
}

/** One held message, by its id: the one a page sends on. */
export function heldMessageOf(agentId: string, conversationId: string, id: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): HeldMessage | undefined {
	return readHeldMessages(agentId, conversationId, root).find((message) => message.id === id);
}

/**
 * The id a message's words are held under once its turn has used its own id as that turn's key: one no turn has used, so
 * sending it on starts a turn of its own, and the same for the same message each time, so a repeat after a cut holds it once.
 */
export const heldIdFor = (id: string): string => `h_${createHash("sha256").update(id).digest("hex").slice(0, 24)}`;

/**
 * Adds these after the ones held already, but a message's not-sent copy above
 * those held while its answer ran (`sentAfter`); an id held already keeps its
 * place, its words and who wrote it.
 * Returns the ids it could not keep: past the limits, or an id held already
 * with other words or another writer (the same message held twice counts as
 * held), or all of them once the room's folder is gone: a hold that comes
 * after a wait never makes a deleted room again. Those stay with whoever has
 * them, and none held already goes. Throws
 * when the list is there and can't be read: nothing is written over it.
 */
// One writer's messages: a person's on a shared server, everyone's on the desktop, where no message names one.
const sameWriter = (a: MessageAuthor | undefined, b: MessageAuthor | undefined): boolean => (a || b ? sameAuthor(a, b) : true);

export function holdMessages(agentId: string, conversationId: string, messages: readonly HeldMessage[], root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): string[] {
	return hold(agentId, conversationId, messages, root, true);
}

/**
 * The server's own holds of words that are already its (a failed or stopped message, a begun waiting message, a list
 * left behind): a move, never refused for the limits, which a page's new message meets as it enters. Returns, as
 * holdMessages does, an id held already with other words or another writer.
 */
export function holdMoved(agentId: string, conversationId: string, messages: readonly HeldMessage[], root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): string[] {
	return hold(agentId, conversationId, messages, root, false);
}

/**
 * holdMoved for one message that a copy sent again came back as (`replacing`, its id in the same list): in the same
 * write the new copy takes that copy's links and its ids, and that copy goes. Returns what holdMoved returns.
 */
export function holdInPlaceOf(agentId: string, conversationId: string, message: HeldMessage, replacing: HeldMessage, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): string[] {
	return hold(agentId, conversationId, [withLinksOf(message, replacing)], root, false, [replacing.id]);
}

/**
 * holdMoved for a page's message the room refused that was sent in place of held messages (`replacing`): in the same
 * write it is held under its own id, with their links and ids and their Memory off, and they go, so a cut between the
 * two never leaves neither. Returns what holdMoved returns; refused, they stay as they were.
 */
export function holdRefusedInPlaceOf(agentId: string, conversationId: string, message: HeldMessage, replacing: readonly HeldMessage[], root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): string[] {
	return hold(agentId, conversationId, [replacing.reduce(withLinksOf, message)], root, false, replacing.map((copy) => copy.id));
}

/**
 * holdMessages for a page's edit of a held message (`replacing`): in the same write the edit is held, with that one's
 * links and ids, and that one goes, so a cut between the two never leaves neither; that one never counts against the
 * limits the edit meets. Returns what holdMessages returns; refused, that one stays as it was.
 */
export function holdEditOf(agentId: string, conversationId: string, message: HeldMessage, replacing: HeldMessage, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): string[] {
	return hold(agentId, conversationId, [withLinksOf(message, replacing)], root, true, [replacing.id]);
}

/**
 * Copies of one message meet (the page's and the room's, a returned one and the queued one, a join): sent with Memory
 * off in any of them, it stays off. Only the person's own new send decides afresh, with the switch as it is then.
 */
export const offWins = (...copies: ReadonlyArray<{ memoryOff: boolean } | undefined>): boolean => copies.some((copy) => copy?.memoryOff === true);

/** A copy that takes another's links and ids, that one's own id among them, and its Memory off (offWins). */
export const withLinksOf = (message: HeldMessage, from: HeldMessage): HeldMessage => {
	const record = joinLinks(from.record, message.record);
	const was = [...new Set([...(from.was ?? []), ...(message.was ?? []), ...(from.id !== message.id ? [from.id] : [])])].slice(0, MAX_LINKS);
	return { ...message, ...(record.length ? { record } : {}), ...(was.length ? { was } : {}), memoryOff: offWins(message, from) };
};

function hold(agentId: string, conversationId: string, messages: readonly HeldMessage[], root: string, limited: boolean, replacing: readonly string[] = []): string[] {
	const file = heldMessagesPath(agentId, conversationId, root);
	if (!file || messages.length === 0) return [];
	if (!fs.existsSync(persistentAgentRootPath(agentId, root))) return messages.map((message) => message.id);
	const held = readKnownFile(file);
	const known = new Map(held.map((message) => [message.id, message] as const));
	const refused: string[] = [];
	let list = [...held];
	let changed = false;
	for (const message of messages) {
		if (!message.id || (!message.text.trim() && !message.files?.length)) continue;
		const there = known.get(message.id);
		// The same words of the same writer are held already (a repeat); anything else under that id is not this message.
		// One sent again that comes back under its own id is held again: its mark goes, and it keeps its links. A repeat
		// with Memory off marks the copy off, and none takes the mark away.
		if (there) {
			if (there.text !== message.text || !sameWriter(there.author, message.author)) refused.push(message.id);
			else if (there.resending || offWins(message, there) !== there.memoryOff || (message.record ?? []).some((link) => !(there.record ?? []).some((each) => each.stepBack === link.stepBack && each.conversation === link.conversation))) {
				const { resending: _resending, ...again } = withLinksOf(there, message);
				list = list.map((other) => (other === there ? again : other));
				known.set(message.id, again);
				changed = true;
			}
			continue;
		}
		// A copy sent again is not counted: it is hidden from its writer, and leaves as it lands or comes back.
		if (limited && !fitsHeldLimits(list.filter((other) => !replacing.includes(other.id) && !other.resending && sameWriter(other.author, message.author)), message.text)) { refused.push(message.id); continue; }
		known.set(message.id, message);
		changed = true;
		// A message's not-sent copy goes above those held while its answer ran: the order they were sent in.
		const above = message.from ? list.findIndex((other) => other.sentAfter === message.from) : -1;
		if (above >= 0) list.splice(above, 0, message);
		else list.push(message);
	}
	const goes = (message: HeldMessage): boolean => replacing.includes(message.id) && !messages.some((kept) => kept.id === message.id);
	// The replaced ones are taken by the message that holds their words now: a window that still lists one holds it no more.
	const replaced = refused.length ? [] : list.filter(goes);
	if (replaced.length) {
		list = list.filter((message) => !goes(message));
		changed = true;
	}
	if (changed) writeFile(file, list, replaced.length ? [...readKnownList(file).taken, ...replaced.map((copy) => takenOf(copy, messages.length === 1 ? messages[0]!.id : undefined))] : undefined);
	else if (messages.some((message) => known.has(message.id) && !refused.includes(message.id))) flushListFile(file);
	return refused;
}

/**
 * A held message sent again: kept, marked and hidden, with its links, until it is known to have landed or comes back
 * (`edit`: an edit of it was sent, whose id, words and files it takes, its former id kept). One write. Whether it was there.
 */
export function markResending(agentId: string, conversationId: string, id: string, edit?: Pick<HeldMessage, "id" | "text" | "files">, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): boolean {
	const file = heldMessagesPath(agentId, conversationId, root);
	if (!file) return false;
	const held = readKnownFile(file);
	const copy = held.find((message) => message.id === id);
	if (!copy) return false;
	const { files: _files, ...rest } = copy;
	const marked: HeldMessage = edit ? { ...withLinksOf({ ...rest, id: edit.id, text: edit.text, ...(edit.files?.length ? { files: edit.files } : {}) }, copy), resending: true } : { ...copy, resending: true };
	// Taken as it is sent again: a message sent in place of it later leaves its words out, until it comes back.
	writeFile(file, held.filter((message) => !edit || message === copy || message.id !== edit.id).map((message) => (message === copy ? marked : message)), [...readKnownList(file).taken, takenOf(copy)]);
	return true;
}

/**
 * These held messages' lines went into a closed part of the chat: marked said, so no page says their causes again. A line
 * names its message by the held id or by the failed message's own (`from`). One write, none when all are marked.
 */
export function markSaidEarlier(agentId: string, conversationId: string, ids: readonly string[], root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): void {
	const file = heldMessagesPath(agentId, conversationId, root);
	if (!file || ids.length === 0) return;
	const held = readKnownFile(file);
	const named = (message: HeldMessage) => ids.includes(message.id) || (message.from !== undefined && ids.includes(message.from));
	if (!held.some((message) => !message.saidEarlier && named(message))) return;
	writeFile(file, held.map((message) => (named(message) ? { ...message, saidEarlier: true as const } : message)));
}

/** Held again as they are: these copies sent again came back, or nothing shows they landed. One write. */
export function clearResending(agentId: string, conversationId: string, ids: readonly string[], root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): void {
	const file = heldMessagesPath(agentId, conversationId, root);
	if (!file || ids.length === 0) return;
	const held = readKnownFile(file);
	if (!held.some((message) => message.resending && ids.includes(message.id))) return;
	writeFile(file, held.map((message) => (message.resending && ids.includes(message.id) ? (({ resending: _resending, ...rest }) => rest)(message) : message)));
}

/** The held messages whose key or sign-in notice no longer holds (`past`) say it no more; they stay not sent. One write, only when one did. */
export function dropCredentialCauses(agentId: string, conversationId: string, past: (cause: HeldCause) => boolean, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): void {
	const file = heldMessagesPath(agentId, conversationId, root);
	if (!file) return;
	const held = readKnownFile(file);
	const saidPast = (message: HeldMessage): boolean => message.cause?.notice === true && past(message.cause);
	if (!held.some(saidPast)) return;
	writeFile(file, held.map((message) => (saidPast(message) ? (({ cause: _cause, ...rest }) => rest)(message) : message)));
}

/**
 * The waiting line of a shared room's conversation: messages sent while the
 * room answered someone else, each answered in its own turn, first come, first
 * served, as its sender (room-socket.ts runs them). Unlike held messages every
 * page is shown them, and the server sends them by itself. One file per
 * conversation beside the held ones, written the same way (temporary file,
 * then rename). An entry is claimed as its turn is about to start, marked
 * begun right before its answer begins, and leaves the line once that turn's
 * keyed record is written or the turn ends. The host that resumes the line
 * after a cut drops a claimed entry the conversation or the kept running turn
 * holds, starts a claimed one that never began again, and gives a begun one
 * nothing holds back to its sender as a held message: it never runs twice.
 */
export interface LineEntry {
	id: string;
	/** What the model is sent, as the prompt frame carried it. */
	text: string;
	shown?: ShownPrompt;
	/** The pending transfers the prompt listed, taken when its turn starts. */
	transfers?: string[];
	author: MessageAuthor;
	at: number;
	claimed?: true;
	/** Its answer began: it never runs again. A cut before its turn's record held it gives it back to its sender instead. */
	began?: true;
	/** A message to a running answer kept here when its hold failed: the answer it went to, as its held copy names it. */
	sentAfter?: string;
	/** A begun one kept here because its sender's held list could not take it: its held copy's links and earlier ids (HeldMessage). Only the server writes them. */
	record?: RecordLink[];
	was?: string[];
	/** Sent with Memory off; an entry written before the mark was kept reads as off, since nothing shows it was not. */
	memoryOff: boolean;
}

/**
 * The words a waiting message goes back to its sender with, whichever way it goes: what their page showed, else what it
 * sent. A file sent alone showed none, and goes back with none: its file's note is sent again with the file.
 */
export const lineWordsOf = (entry: LineEntry): string => (entry.shown && (entry.shown.text.trim() || entry.shown.files.length) ? entry.shown.text : entry.text);

const LINE_SCHEMA_VERSION = 1;

export type LineJoin = "joined" | "full" | "yours-full" | "too-long";
export type LineChange = "done" | "gone" | "not-yours" | "started" | "too-long";

function linePath(agentId: string, conversationId: string, root: string): string | null {
	if (!/^[A-Za-z0-9_-]{1,128}$/.test(conversationId)) return null;
	return path.join(persistentAgentRootPath(agentId, root), "runtime", LINE_FOLDER, `${conversationId}.json`);
}

function readLineEntry(raw: any): LineEntry | undefined {
	const author = readMessageAuthor(raw?.author);
	if (!author || typeof raw?.id !== "string" || !raw.id || raw.id.length > 128 || typeof raw.text !== "string" || !raw.text.trim() || raw.text.length > MAX_QUEUED_MESSAGE_CHARS || !Number.isFinite(raw.at)) return undefined;
	const shown = readShownPrompt(raw.shown);
	const transfers = Array.isArray(raw.transfers) ? raw.transfers.filter((id: unknown): id is string => typeof id === "string" && !!id) : [];
	return { id: raw.id, text: raw.text, ...(shown ? { shown } : {}), ...(transfers.length ? { transfers } : {}), author, at: raw.at, ...(raw.claimed === true ? { claimed: true as const } : {}), ...(raw.claimed === true && raw.began === true ? { began: true as const } : {}), ...(typeof raw.sentAfter === "string" && raw.sentAfter && raw.sentAfter.length <= 128 ? { sentAfter: raw.sentAfter } : {}), ...linksOf(raw), memoryOff: raw.memoryOff !== false };
}

const linksOf = (raw: any): Pick<LineEntry, "record" | "was"> => {
	const record = readRecordLinks(raw?.record);
	const was = readIds(raw?.was);
	return { ...(record.length ? { record } : {}), ...(was.length ? { was } : {}) };
};

/**
 * The line's entries, none when the file is absent. A file that is there and can't be read or parsed holds messages
 * nobody can name: it throws, so no write replaces it and no guard reads it as empty. One damaged entry is dropped alone.
 */
function readLineFile(file: string): LineEntry[] {
	let text: string;
	try {
		text = fs.readFileSync(file, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw new Error("the waiting line could not be read", { cause: error });
	}
	return parseLine(text);
}

function parseLine(text: string): LineEntry[] {
	let parsed: { schemaVersion?: unknown; entries?: unknown } | null;
	try {
		parsed = JSON.parse(text) as { schemaVersion?: unknown; entries?: unknown } | null;
	} catch (error) {
		throw new Error("the waiting line could not be read", { cause: error });
	}
	if (parsed?.schemaVersion !== LINE_SCHEMA_VERSION || !Array.isArray(parsed.entries)) throw new Error("the waiting line could not be read");
	return parsed.entries.flatMap((raw) => readLineEntry(raw) ?? []);
}

/**
 * The words in one held list or waiting line file, or in a copy a cut left of one (heldMessageFiles), by id and writer:
 * what a Forget that erases them clears and whom it tells, a held message with no writer counting as `owner`'s. A file
 * gone holds none; one that is there and can't be read throws, so the Forget is refused; one that reads as nothing
 * whole (a copy the cut tore) holds none.
 */
export function wordsInWordFile(file: string, owner: () => MessageAuthor | undefined): { kind: "held" | "line"; words: Array<{ id: string; writer: MessageAuthor | undefined }> } {
	const kind = path.basename(path.dirname(file)) === LINE_FOLDER ? "line" : "held";
	let text: string;
	try {
		text = fs.readFileSync(file, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return { kind, words: [] };
		throw new Error("the held words could not be read", { cause: error });
	}
	try {
		return { kind, words: kind === "line" ? parseLine(text).map((entry) => ({ id: entry.id, writer: entry.author })) : parseKnownFile(text).map((message) => ({ id: message.id, writer: message.author ?? owner() })) };
	} catch {
		return { kind, words: [] };
	}
}

function writeLineFile(file: string, entries: readonly LineEntry[]): void {
	if (entries.length === 0) {
		fs.rmSync(file, { force: true });
		return;
	}
	writeListFile(file, JSON.stringify({ schemaVersion: LINE_SCHEMA_VERSION, entries }));
}

/** The conversation's waiting line, oldest first, as pages are shown it. Never throws: a line that can't be read shows none. */
export function readLine(agentId: string, conversationId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): LineEntry[] {
	try {
		return readKnownLine(agentId, conversationId, root);
	} catch {
		return [];
	}
}

/** The conversation's waiting line, oldest first; throws when it is there and can't be read (readLineFile). */
export function readKnownLine(agentId: string, conversationId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): LineEntry[] {
	const file = linePath(agentId, conversationId, root);
	return file ? readLineFile(file) : [];
}

/**
 * The entries still waiting for their answer. One whose answer began stays in the line only while its sender's held
 * list can't take it back, and never counts as waiting: it can't block the conversation or its sender's share.
 */
export const stillWaiting = (line: readonly LineEntry[]): LineEntry[] => line.filter((entry) => !entry.began);

/** Whether messages may wait in the line, for a guard: a line that can't be read may hold some. */
export function lineMayHoldMessages(agentId: string, conversationId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): boolean {
	try {
		return stillWaiting(readKnownLine(agentId, conversationId, root)).length > 0;
	} catch {
		return true;
	}
}

/** Puts a message at the line's end, within the limits; an id the line holds already is kept as it is. */
export function joinLine(agentId: string, conversationId: string, entry: LineEntry, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): LineJoin {
	const file = linePath(agentId, conversationId, root);
	if (!file) return "full";
	const line = readLineFile(file);
	if (line.some((held) => held.id === entry.id)) return "joined";
	if (entry.text.length > MAX_QUEUED_MESSAGE_CHARS) return "too-long";
	const waiting = stillWaiting(line);
	if (waiting.length >= MAX_LINE_ENTRIES) return "full";
	if (waiting.filter((held) => sameAuthor(held.author, entry.author)).length >= MAX_LINE_ENTRIES_EACH) return "yours-full";
	writeLineFile(file, [...line, entry]);
	return "joined";
}

/**
 * Changes a waiting entry, only for its sender and only before its turn starts: new words in place, or out of the line
 * (`null`). New words keep the transfers it listed: a page is never shown them, so an edit can't name them again.
 */
/** New words for a waiting message the line refuses: blank, or longer than a queued message may be. */
export const lineChangeRefused = (change: Pick<LineEntry, "text">): boolean => !change.text.trim() || change.text.length > MAX_QUEUED_MESSAGE_CHARS;

export function changeLineEntry(agentId: string, conversationId: string, id: string, who: MessageAuthor | undefined, change: Pick<LineEntry, "text" | "shown"> | null, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): LineChange {
	const file = linePath(agentId, conversationId, root);
	const line = file ? readLineFile(file) : [];
	const entry = line.find((held) => held.id === id);
	if (!file || !entry) return "gone";
	if (!sameAuthor(entry.author, who)) return "not-yours";
	if (entry.claimed) return "started";
	if (change && lineChangeRefused(change)) return "too-long";
	const { shown: _shown, ...kept } = entry;
	writeLineFile(file, change ? line.map((held) => (held === entry ? { ...kept, text: change.text, ...(change.shown ? { shown: change.shown } : {}) } : held)) : line.filter((held) => held !== entry));
	return "done";
}

/** Marks the line's head as starting its turn, and returns it; none when the line is empty. One whose answer began is never the head again. */
export function claimLineHead(agentId: string, conversationId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): LineEntry | undefined {
	const file = linePath(agentId, conversationId, root);
	const line = file ? readLineFile(file) : [];
	const head = stillWaiting(line)[0];
	if (!file || !head) return undefined;
	if (!head.claimed) writeLineFile(file, line.map((entry) => (entry === head ? { ...head, claimed: true as const } : entry)));
	return { ...head, claimed: true };
}

/** Marks the claimed head as begun, right before its answer starts: from here it never runs again. Throws when it can't be written. */
export function markLineEntryBegun(agentId: string, conversationId: string, id: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): void {
	const file = linePath(agentId, conversationId, root);
	if (!file) throw new Error("the waiting line has no file");
	const line = readLineFile(file);
	if (!line.some((entry) => entry.id === id && entry.claimed)) throw new Error("the waiting message is no longer claimed");
	writeLineFile(file, line.map((entry) => (entry.id === id ? { ...entry, began: true as const } : entry)));
}

/**
 * Puts a begun entry back in the line: its answer failed and its sender's held list can't take it. It never runs again
 * and never counts as waiting (stillWaiting), and goes back to its sender at a resume once that list has room.
 */
export function keepBegunEntry(agentId: string, conversationId: string, entry: LineEntry, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): void {
	keepBegunEntries(agentId, conversationId, [entry], root);
}

/** keepBegunEntry for several, in one write, in their order. */
export function keepBegunEntries(agentId: string, conversationId: string, entries: readonly LineEntry[], root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): void {
	const file = linePath(agentId, conversationId, root);
	if (!file) return;
	const line = readLineFile(file);
	const fresh = entries.filter((entry) => !line.some((held) => held.id === entry.id));
	// One there already takes the links it is given: its held copy's ending erases them too.
	const linked = line.map((held) => {
		const given = entries.find((entry) => entry.id === held.id && entry !== held);
		const record = joinLinks(held.record, given?.record);
		const was = [...new Set([...(held.was ?? []), ...(given?.was ?? [])])];
		return given && (record.length !== (held.record ?? []).length || was.length !== (held.was ?? []).length) ? { ...held, ...(record.length ? { record } : {}), ...(was.length ? { was } : {}) } : held;
	});
	if (fresh.length || linked.some((held, at) => held !== line[at])) writeLineFile(file, [...fresh.map((entry) => ({ ...entry, claimed: true as const, began: true as const })), ...linked]);
	else if (entries.length) flushListFile(file);
}

/**
 * The begun entries of the lines the room left behind when it moved on (Remember, another conversation) while a begun
 * message stayed in one because its sender's held list was full: each other conversation that still has a line file,
 * with those entries, or the error that kept them unread (its file stays, and the next host reads it again). A folder
 * that can't be listed throws. Read without blocking the server, since a room host starts on a page's request.
 */
export async function beganInLinesLeftBehind(agentId: string, conversationId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): Promise<Array<{ conversationId: string; began: LineEntry[] } | { conversationId: string; unread: unknown }>> {
	const dir = path.join(persistentAgentRootPath(agentId, root), "runtime", LINE_FOLDER);
	let names: string[];
	try {
		names = await fs.promises.readdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw error;
	}
	const others = names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length)).filter((other) => other !== conversationId && linePath(agentId, other, root) !== null);
	const left: Array<{ conversationId: string; began: LineEntry[] } | { conversationId: string; unread: unknown }> = [];
	for (const other of others) {
		try {
			const began = parseLine(await fs.promises.readFile(path.join(dir, `${other}.json`), "utf-8")).filter((entry) => entry.began);
			if (began.length) left.push({ conversationId: other, began });
		} catch (error) {
			left.push({ conversationId: other, unread: error });
		}
	}
	return left;
}

/**
 * The held lists of the room's other conversations, each with its messages, or the error that kept it unread (its file
 * stays). On a shared server a page opens only the room's conversation, so a list left in one the room moved on from
 * (Remember) is shown nowhere. A folder that can't be listed throws. Read without blocking the server, as the lines are.
 */
export async function heldInListsLeftBehind(agentId: string, conversationId: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): Promise<Array<{ conversationId: string; held: HeldMessage[] } | { conversationId: string; unread: unknown }>> {
	const dir = path.join(persistentAgentRootPath(agentId, root), "runtime", HELD_MESSAGES_DIR);
	let names: string[];
	try {
		names = await fs.promises.readdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
		throw error;
	}
	const others = names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length)).filter((other) => other !== conversationId && heldMessagesPath(agentId, other, root) !== null);
	const left: Array<{ conversationId: string; held: HeldMessage[] } | { conversationId: string; unread: unknown }> = [];
	for (const other of others) {
		try {
			const held = parseKnownFile(await fs.promises.readFile(path.join(dir, `${other}.json`), "utf-8"));
			if (held.length) left.push({ conversationId: other, held });
		} catch (error) {
			left.push({ conversationId: other, unread: error });
		}
	}
	return left;
}

/** Takes the entries of these ids out of the line: their turn took them, or they may no longer run. */
export function dropLineEntries(agentId: string, conversationId: string, ids: readonly string[], root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): void {
	const file = linePath(agentId, conversationId, root);
	if (!file || ids.length === 0) return;
	const line = readLineFile(file);
	const kept = line.filter((entry) => !ids.includes(entry.id));
	if (kept.length !== line.length) writeLineFile(file, kept);
}

/** Puts the claimed head back as waiting: its start was refused before any turn took it. */
export function unclaimLineEntry(agentId: string, conversationId: string, id: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): void {
	const file = linePath(agentId, conversationId, root);
	if (!file) return;
	const line = readLineFile(file);
	if (!line.some((entry) => entry.id === id && entry.claimed)) return;
	writeLineFile(file, line.map((entry) => (entry.id === id ? (({ claimed: _claimed, began: _began, ...rest }) => rest)(entry) : entry)));
}

/**
 * Takes these ids off the list. `take`: a send or the person's Remove took them, and in the same write they are kept as
 * taken (TakenCopy); otherwise (a Forget, a move, a copy known to have landed) the taken ones stay as they are.
 */
export function dropHeldMessages(agentId: string, conversationId: string, ids: readonly string[], root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT, take = false, as?: string): void {
	const file = heldMessagesPath(agentId, conversationId, root);
	if (!file || ids.length === 0) return;
	const { messages: held, taken } = readKnownList(file);
	const kept = held.filter((message) => !ids.includes(message.id));
	if (kept.length !== held.length) writeFile(file, kept, take ? [...taken, ...held.filter((message) => ids.includes(message.id)).map((message) => takenOf(message, as))] : taken);
}

/** dropHeldMessages for copies a send or the person's Remove took: kept as taken in the same write. `as`: the message a send took them in (TakenCopy). */
export function takeHeldMessages(agentId: string, conversationId: string, ids: readonly string[], as?: string, root = DEFAULT_PERSISTENT_ROOM_AGENTS_ROOT): void {
	dropHeldMessages(agentId, conversationId, ids, root, true, as);
}
