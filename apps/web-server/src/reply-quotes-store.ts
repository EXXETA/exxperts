// What the messages of a room reply to, by message id: <room>/runtime/reply-quotes.json.
//
// Kept beside the conversation, never in it: a message waits in a queue, a held list or a line before it lands, goes
// back to the box, is sent again or edited, and every one of those names it by its id. So the words travel once, with
// the message as its page sends it, and are looked up wherever it is asked or shown. Whatever reads a message's text
// for the person's words finds only theirs.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { readReplyQuotes, type ReplyQuote } from "../../web-ui/src/reply-quote.js";
import { messageSentOff } from "./memory-off-marks.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import type { KeptQuote } from "./reply-quotes.js";
import { chatPartFiles, readClosedSegment } from "./room-segments.js";
import { chatHoldsKeptOut } from "./side-chat.js";
import { bubbleIdOf } from "./steer-route.js";
import { keyOfId, type ThreadItem } from "./thread-items-by-id.js";

interface KeptReply { in: string; quotes: KeptQuote[] }

const MESSAGE_ID = /^[A-Za-z0-9_-]{1,120}$/;
const fileOf = (roomId: string): string => path.join(createPersistentAgentInstance(roomId).runtimeDir(), "reply-quotes.json");

/** By file, until it changes. */
const READ = new Map<string, { size: number; mtimeMs: number; kept: Map<string, KeptReply> }>();

function readKept(raw: string): Map<string, KeptReply> {
	const parsed = JSON.parse(raw) as { schemaVersion?: unknown; messages?: Record<string, { in?: unknown; quotes?: unknown }> } | null;
	if (parsed?.schemaVersion !== 1 || !parsed.messages || typeof parsed.messages !== "object") throw new Error("reply-quotes.json has no messages");
	return new Map(Object.entries(parsed.messages).flatMap(([id, reply]): Array<[string, KeptReply]> => {
		const more = Array.isArray(reply?.quotes) ? reply.quotes : [];
		const quotes = more.flatMap((each) => readReplyQuotes([each]).map((quote): KeptQuote => ({ ...quote, ...(typeof each.at === "number" ? { at: each.at } : {}), ...(each.earlier === true ? { earlier: true } : {}), ...(each.off === true ? { off: true } : {}) })));
		return typeof reply?.in === "string" && quotes.length > 0 ? [[id, { in: reply.in, quotes }]] : [];
	}));
}

/** What the room's file holds; it throws where the file is there and can't be read, so a write never empties it. */
function keptOrThrow(roomId: string): Map<string, KeptReply> {
	const file = fileOf(roomId);
	const stat = fs.statSync(file, { throwIfNoEntry: false });
	if (!stat) return new Map();
	const known = READ.get(file);
	if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known.kept;
	const kept = readKept(fs.readFileSync(file, "utf-8"));
	READ.set(file, { size: stat.size, mtimeMs: stat.mtimeMs, kept });
	return kept;
}

function write(roomId: string, kept: ReadonlyMap<string, KeptReply>): void {
	const file = fileOf(roomId);
	READ.delete(file);
	if (kept.size === 0) return fs.rmSync(file, { force: true });
	// A room deleted meanwhile stays deleted: writing here would bring its folder back.
	if (!fs.existsSync(path.join(createPersistentAgentInstance(roomId).rootDir, "agent.json"))) return;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, messages: Object.fromEntries(kept) })}\n`);
}

function kept(roomId: string): ReadonlyMap<string, KeptReply> {
	try {
		return keptOrThrow(roomId);
	} catch {
		return new Map();
	}
}

/** The quoted messages as the chat holds them, by id, the open part first; `earlier` for one from a part before it. */
function quotedMessages(roomId: string, conversationId: string, ids: ReadonlySet<string>): Map<string, { item: ThreadItem; earlier: boolean }> {
	const found = new Map<string, { item: ThreadItem; earlier: boolean }>();
	const look = (items: readonly unknown[], earlier: boolean) => {
		for (const item of items as ThreadItem[]) if (ids.has(String(item?.id)) && !found.has(String(item.id))) found.set(String(item.id), { item, earlier });
	};
	look(getPersistentAgentThread(roomId, conversationId)?.items ?? [], false);
	if (found.size < ids.size) {
		for (const file of chatPartFiles(createPersistentAgentInstance(roomId).rootDir, conversationId).reverse()) {
			look(readClosedSegment(file)?.items ?? [], true);
			if (found.size === ids.size) break;
		}
	}
	return found;
}

/**
 * Keeps what a message replies to, as its page sent it. Who wrote a quoted message and when is the chat's to say, not
 * the page's; one the chat doesn't hold yet (an answer still being written) goes as the page has it. An id keeps its
 * first quotes: a message sent again brings the same ones.
 */
export function keepReplyQuotes(roomId: string, conversationId: string, messageId: unknown, raw: unknown): void {
	const quotes = readReplyQuotes(raw);
	if (quotes.length === 0 || typeof messageId !== "string" || !MESSAGE_ID.test(messageId)) return;
	const now = keptOrThrow(roomId);
	if (now.has(messageId)) return;
	const messages = quotedMessages(roomId, conversationId, new Set(quotes.map((quote) => quote.of)));
	const known = quotes.map((quote): KeptQuote => {
		if (quote.file) return quote;
		// It may repeat any of the chat it was asked beside.
		if (quote.side) return { ...quote, ...(chatHoldsKeptOut(roomId, conversationId) ? { off: true } : {}) };
		const message = messages.get(quote.of);
		const by = message ? (message.item.kind === "user" ? "person" : "room") : quote.by;
		const at = message?.item.ts;
		return { ...quote, by, ...(typeof at === "number" && Number.isFinite(at) ? { at } : {}), ...(message?.earlier ? { earlier: true } : {}), ...(messageSentOff(roomId, conversationId, keyOfId(quote.of) ?? quote.of.replace(/^out-/, "")) ? { off: true } : {}) };
	});
	write(roomId, new Map([...now, [messageId, { in: conversationId, quotes: known }]]));
}

/** What a message replies to, for the model. `ids`: the message's id, and the one it had before where it was held under another. */
export function replyQuotesOf(roomId: string, ...ids: ReadonlyArray<unknown>): readonly KeptQuote[] {
	const all = kept(roomId);
	for (const id of ids) {
		const reply = typeof id === "string" ? all.get(id) : undefined;
		if (reply) return reply.quotes;
	}
	return [];
}

const asShown = ({ of, by, text, part, cut, from, file, side }: KeptQuote): ReplyQuote => ({ of, by, text, ...(part ? { part } : {}), ...(cut ? { cut } : {}), ...(from ? { from } : {}), ...(file ? { file } : {}), ...(side ? { side } : {}) });

/** What a message replies to as a field of what a page is shown of it; nothing for one that replies to nothing. `ids` as for `replyQuotesOf`. */
export function quotesField(roomId: string, ...ids: ReadonlyArray<unknown>): { quotes?: ReplyQuote[] } {
	const quotes = replyQuotesOf(roomId, ...ids);
	return quotes.length > 0 ? { quotes: quotes.map(asShown) } : {};
}

/** The chat's items with what each message replies to. One the room took while it answered stands there under its bubble's id. */
export function withQuotesShown(roomId: string, items: unknown[]): unknown[] {
	const all = kept(roomId);
	if (all.size === 0) return items;
	return items.map((item) => {
		const { kind, id } = (item ?? {}) as ThreadItem;
		if (kind !== "user" || typeof id !== "string") return item;
		const reply = all.get(id) ?? (id.startsWith("out-") ? all.get(id.slice("out-".length)) : undefined);
		return reply ? { ...(item as ThreadItem), quotes: reply.quotes.map(asShown) } : item;
	});
}

/** The words of these deleted messages that later messages quote. */
export function quotedWordsOf(roomId: string, items: ReadonlySet<string>): Set<string> {
	return new Set([...keptOrThrow(roomId).values()].flatMap(({ quotes }) => quotes.filter((quote) => items.has(quote.of)).map((quote) => quote.text)));
}

/** Deleted messages: what they reply to goes, and every quote of them. */
export function dropReplyQuotes(roomId: string, items: ReadonlySet<string>): void {
	const now = keptOrThrow(roomId);
	const left = new Map([...now].flatMap(([id, reply]): Array<[string, KeptReply]> => {
		const quotes = items.has(id) || items.has(bubbleIdOf(id)) ? [] : reply.quotes.filter((quote) => !items.has(quote.of));
		return quotes.length > 0 ? [[id, { ...reply, quotes }]] : [];
	}));
	if (JSON.stringify([...left]) !== JSON.stringify([...now])) write(roomId, left);
}

/** A forgotten conversation: every message of it. A file that can't be read goes whole, as it may hold its words. */
export function forgetReplyQuotes(roomId: string, conversationId: string): boolean {
	let now: Map<string, KeptReply>;
	try {
		now = keptOrThrow(roomId);
	} catch {
		write(roomId, new Map());
		return true;
	}
	const left = new Map([...now].filter(([, reply]) => reply.in !== conversationId));
	if (left.size === now.size) return false;
	write(roomId, left);
	return true;
}
