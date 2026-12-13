// What a conversation of the old format keeps out of learning, and its one reader. Such a conversation (its runtime a
// transcript recap) runs on no session file, so it has no entries to mark (room-segment-marks.ts): Remember reads its
// items, and a keyed turn names each of its items from its key (thread-items-by-id.ts). These marks name those items:
//   `runtime/pi-sessions/<conversation>.items-off.json` =
//   { "schemaVersion": 1, "turns": [key...], "items": [id...], "from": [{ "key", "part", "step", "search" }], "transfers": [signature...], "after"?: id | null }
// - turns: every item of a keyed turn sent while Memory was off;
// - items: one item each, a message taken into an answer kept out, or another room's answer that joined by itself
//   while off;
// - from: what a keyed turn added after a message sent into it from a page that showed Memory off: its answer's parts,
//   steps and searches from these numbers on, and its own lines;
// - after: a turn with no key, whose items no id names, sent while off: every item after this one; every item when null,
//   or when this one is no longer in the conversation.
// - transfers: the task results a message sent while off carried, each by its template and when it ran. A task result
//   is its own item, with the page's own id, and its text rides in a block on whichever message is sent next from the box.
//   And another room's answer that joined by itself while off, by its block (`consult <transfer id>`): in a conversation
//   of the current format too, which keeps only these here, so the message that brings it is sent as while off.
// A consult brought in from another room is an item of its own too, its block on the next message from the box. No
// block names its item for sure (the page builds a block from times its item doesn't keep, and another window may
// save consults in between), so once a conversation has marks Remember reads none of its consults: a note lost, never
// one let in.
// The file is named after the conversation, beside where its session file would be, so Forget's sweep erases it with
// the conversation's other files (forget-erase.ts). It holds ids, template names and times only, never words.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { roomFilesUnreadableError } from "./persistent-agent-turns.js";
import { keyOfId } from "./thread-items-by-id.js";
import { transferId } from "./turn-pieces-store.js";

/** Where a keyed turn's answer was when a message was sent into it while off: its parts, steps and searches from these on. */
export type FromInTurn = { key: string; part: number; step: number; search: number };

interface OldConversationMarks {
	turns: string[];
	items: string[];
	from: FromInTurn[];
	transfers: string[];
	after?: string | null;
}

/** What could not be read: a message about to be sent, or Remember's read. */
type ReadFor = "message" | "remember";

function marksFileOf(agentId: string, conversationId: string): string {
	return createPersistentAgentInstance(agentId).runtimePiSessionPath(conversationId).replace(/\.jsonl$/, ".items-off.json");
}

const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1;
const isFrom = (value: any): value is FromInTurn => isId(value?.key) && isCount(value?.part) && isCount(value?.step) && isCount(value?.search);

/**
 * The marks; null when there is no file. Throws when the file is there and can't be read, nothing read past it: the
 * room's own words for files it can't read, so a message goes back to its box.
 */
function readMarks(file: string, readFor: ReadFor): OldConversationMarks | null {
	const unreadable = () => roomFilesUnreadableError(undefined, readFor);
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
		throw unreadable();
	}
	let parsed: any;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw unreadable();
	}
	const turns = parsed?.turns;
	const items = parsed?.items;
	const from = parsed?.from;
	const transfers = parsed?.transfers ?? [];
	const hasAfter = parsed !== null && typeof parsed === "object" && "after" in parsed;
	if (parsed?.schemaVersion !== 1 || !Array.isArray(turns) || !turns.every(isId) || !Array.isArray(items) || !items.every(isId) || !Array.isArray(from) || !from.every(isFrom) || !Array.isArray(transfers) || !transfers.every(isId) || (hasAfter && parsed.after !== null && !isId(parsed.after))) throw unreadable();
	return { turns, items, from, transfers, ...(hasAfter ? { after: parsed.after } : {}) };
}

/** A task result's name across its block and its item: its template and when it ran. */
function taskSignature(template: string, ranAt: string): string {
	return `task ${template} ${ranAt}`;
}

/** A task result brought into the conversation, named as its block names it; undefined for any other item. */
function taskSignatureOfItem(item: unknown): string | undefined {
	const task = item as { kind?: unknown; transferred?: unknown; template?: unknown; generatedAt?: unknown } | null;
	if (task?.kind !== "task" || task.transferred !== true || !isId(task.template) || typeof task.generatedAt !== "string" || !task.generatedAt.trim()) return undefined;
	return taskSignature(task.template, task.generatedAt.trim());
}

/**
 * The task results a message carries, by the blocks in its text (specialist-handoff.ts's grammar, whose content can't
 * hold a fence marker, and whose task title can't hold a line break), each by its template and when it ran.
 */
export function tasksCarriedBy(text: string): string[] {
	return [...text.matchAll(/^\[SPECIALIST RESULT: ([^\]\n]+)\]\n(?:Task: [^\n]*\n)?Template: [^\n]*? · ran (\S+) · /gm)].map((block) => taskSignature(block[1], block[2]));
}

/**
 * Adds marks, each once; a temporary file renamed over the old one, so a kill leaves either whole. Throws, writing
 * nothing, when the file is there and can't be read. No lock: one turn at a time writes a conversation's marks.
 */
export function addOldConversationMarks(agentId: string, conversationId: string, add: { turns?: string[]; items?: string[]; from?: FromInTurn; transfers?: string[]; after?: string | null }): void {
	const file = marksFileOf(agentId, conversationId);
	const now = readMarks(file, "message") ?? { turns: [], items: [], from: [], transfers: [] };
	const turns = [...new Set([...now.turns, ...(add.turns ?? [])])];
	const items = [...new Set([...now.items, ...(add.items ?? [])])];
	const from = add.from ? [...now.from, add.from] : now.from;
	const transfers = [...new Set([...now.transfers, ...(add.transfers ?? [])])];
	// The first turn with no key keeps out everything after it, so a later one adds nothing.
	const after = "after" in now ? now.after : add.after;
	const next = { schemaVersion: 1, turns, items, from, transfers, ...(after !== undefined ? { after } : {}) };
	if (turns.length === now.turns.length && items.length === now.items.length && from === now.from && transfers.length === now.transfers.length && after === now.after) return;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
	fs.writeFileSync(tmp, `${JSON.stringify(next)}\n`, { mode: 0o600 });
	fs.renameSync(tmp, file);
}

/** Another room's answer that joined while off, named by its block as the queue names it. */
export function joinedOffSignature(block: string): string {
	return `consult ${transferId(block)}`;
}

/** Whether a message brings an answer that joined while off, by the blocks put in front of it. Throws when the marks can't be read. */
export function bringsAnswerJoinedOff(agentId: string, conversationId: string, blocks: readonly string[]): boolean {
	if (!blocks.length) return false;
	const marks = readMarks(marksFileOf(agentId, conversationId), "message");
	return !!marks && blocks.some((block) => marks.transfers.includes(joinedOffSignature(block)));
}

/** Whether the conversation has marks at all. Throws when they can't be read. */
export function hasOldConversationMarks(agentId: string, conversationId: string): boolean {
	return readMarks(marksFileOf(agentId, conversationId), "message") !== null;
}

/** Whether the marks already keep out what keyed turn `key` adds from now on: it was sent while off, or a message was sent into it from a page that showed off. */
export function turnKeptOut(agentId: string, conversationId: string, key: string): boolean {
	const marks = readMarks(marksFileOf(agentId, conversationId), "message");
	return !!marks && (marks.turns.includes(key) || marks.from.some((from) => from.key === key));
}

/** Whether the marks keep out a message sent into an answer, by its bubble's id: marked by that id, or sent after a turn with no key sent while off, which keeps out everything after it. */
export function messageKeptOut(agentId: string, conversationId: string, id: string): boolean {
	const marks = readMarks(marksFileOf(agentId, conversationId), "message");
	return !!marks && (marks.items.includes(id) || "after" in marks);
}

/** A turn's own lines that name its key last: a connector line (thread-items-by-id.ts connectorLineId), and the line an edit leaves on what the answer it replaced did (edit-last-message.ts notUndoneLine). */
const TURN_LINE = /^(?:connector-\d+-|edit-ran-)([A-Za-z0-9_]{1,80})$/;
const NUMBERED = /-([atp])(\d+)$/;

/**
 * The items learning may read: none the marks keep out, and, once the conversation has marks, no consult; in their
 * order. Throws when the marks can't be read, so a reader that can't tell reads nothing. Remember reads a conversation
 * of the old format through this.
 */
export function withoutItemsKeptOut(agentId: string, conversationId: string, items: readonly unknown[]): unknown[] {
	const marks = readMarks(marksFileOf(agentId, conversationId), "remember");
	if (!marks) return [...items];
	const idOf = (item: unknown): string => {
		const id = (item as { id?: unknown } | null)?.id;
		return typeof id === "string" ? id : "";
	};
	const turns = new Set(marks.turns);
	const single = new Set(marks.items);
	const transfers = new Set(marks.transfers);
	const laterInTurn = (id: string, from: FromInTurn): boolean => {
		const numbered = NUMBERED.exec(id);
		// The turn's own lines (where it stopped, why it failed, what it declined) come after any message sent into it.
		if (!numbered) return true;
		const n = Number(numbered[2]);
		return n >= (numbered[1] === "a" ? from.part : numbered[1] === "t" ? from.step : from.search);
	};
	const keptOut = (id: string): boolean => {
		if (!id) return false;
		if (single.has(id)) return true;
		const named = keyOfId(id);
		if (turns.has(named ?? TURN_LINE.exec(id)?.[1] ?? id)) return true;
		return !!named && marks.from.some((from) => from.key === named && laterInTurn(id, from));
	};
	// With an anchor, only what comes up to it; one no longer there keeps every item out.
	const lastRead = marks.after === undefined ? items.length : marks.after === null ? -1 : items.findIndex((item) => idOf(item) === marks.after);
	return items.filter((item, index) => {
		const task = taskSignatureOfItem(item);
		const consult = (item as { kind?: unknown } | null)?.kind === "consult";
		return index <= lastRead && !keptOut(idOf(item)) && !(task && transfers.has(task)) && !consult;
	});
}
