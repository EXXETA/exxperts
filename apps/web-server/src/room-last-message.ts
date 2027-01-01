import type { FastifyRequest } from "fastify";
import path from "node:path";
import { readClearedScreen } from "./cleared-screen.js";
import { readMailOffer } from "./everyday-apps/mail-wait-offer.js";
import { readFolderOffer } from "./folder-waits/folder-wait-offer.js";
import { closingQuestionOf, messageIn, newestMessageIn } from "./message-first-line.js";
import type { StoredLastMessage, StoredOffer } from "./persistent-agent-types.js";
import { oneChatOn } from "./one-chat-switch.js";
import { answersUnset, asksForTask, stepOfAsked, taskLeft } from "./room-jobs/left-unset.js";
import { readTaskOffer, TASK_OFFER_TOOL } from "./room-jobs/task-offer.js";
import { pagePerson, sendersFor } from "./room-live-sessions.js";
import { adoptedIdIn, chatPartFiles, type ClosedSegmentFile, readClosedSegment } from "./room-segments.js";
import { TASK_CHANGE_TOOL } from "./scheduled-task-change.js";
import { isSharedServer, roomSharingOf } from "./server-hooks.js";
import { type MessageAuthor, type MessageSender, readMessageAuthor } from "./thread-items-by-id.js";
import { deletedItemsFile, deletedItemsOf } from "./turn-pieces-store.js";

/**
 * The newest message a room's chat shows, as a list says it under the room's name: who said it, its first real line in
 * plain words, and when. Worked out as the room's row is built (persistent-agent-status.ts), from the conversation that
 * row has read already, and kept with it (persistent-agent-row-cache.ts), so a list read again reads no conversation.
 */
export interface RoomLastMessage {
	/** "someone": on a shared server, a person in the room other than the one who asks; anywhere, a scheduled task. */
	from: "you" | "someone" | "room";
	/** Who that someone is, where the server knows the name; or the scheduled task that sent the message. */
	name?: string;
	/** `name` is a scheduled task's: its words are what it was told, and stand last only while nothing came of it. */
	task?: true;
	words: string;
	at: string;
	/** What the person had said, where the room's answer is as short as "Got it": it tells more of what the room is at. */
	asked?: string;
	/** What the room's answer leaves to the person though nothing on the page stops for it: the question it ends with, or the task it filled in and nobody has created. */
	wants?: { is: "answer"; words: string } | {
		is: "create";
		name: string;
		/** More tasks of this chat that wait for Create, the newest first. */
		others?: string[];
		/** The newest answer filled it in, and its words may already say that it is set. */
		here?: true;
		/** The question that answer ends with. */
		asks?: string;
	};
	/** The task the person created from that answer: it still says to press Create. */
	created?: string;
}

/** An answer up to this long says little without its question. */
const SHORT_ANSWER = 40;

/** The earlier parts looked through for a message when the open one has none: the newest nearly always has it, and each is a file. */
const PARTS_READ = 3;

/** So long a task nobody created is still told: the same as a question (home-rooms.ts). */
const OFFERED_FOR_MS = 48 * 3_600_000;
const OFFERS_KEPT = 10;

type Step = { kind?: unknown; name?: unknown; status?: unknown; args?: unknown; callId?: unknown; id?: unknown; ts?: unknown; details?: { set?: unknown; /** What the person's own words put in place of the call's. */ filled?: object; /** The card a change took the place of one with, whole: that one had not been created (scheduled-task-change-tool.ts). */ offer?: object; /** The call whose card this one took the place of. */ replaces?: unknown } };

const fillsIn = (item: Step | null): boolean => item?.kind === "tool" && item.status === "done" && (item.name === TASK_OFFER_TOOL || (item.name === TASK_CHANGE_TOOL && item.details?.offer !== undefined));

/** The tasks the room filled in for the person, the newest first: scheduled ones, or ones that start when a mail or a file comes. One filled in again under the same name took the place of the one before, and so did one that was set at once. */
function offersIn(items: readonly unknown[], elseAt: number): NonNullable<StoredLastMessage["offers"]> {
	const found: NonNullable<StoredLastMessage["offers"]> = [], names = new Set<string>(), replaced = new Set<unknown>();
	let at = elseAt;
	for (let row = items.length - 1; row >= 0 && found.length < OFFERS_KEPT; row -= 1) {
		const item = items[row] as Step | null;
		// A step carries no time of its own: the message after it does.
		if (typeof item?.ts === "number" && item.ts > 0) at = item.ts;
		if (item?.kind === "tool" && item.status === "done" && item.details?.replaces) replaced.add(item.details.replaces);
		if (!item || !fillsIn(item)) continue;
		if (replaced.has(item.callId ?? item.id)) continue;
		const args = item.details?.offer ?? { ...(item.args as object | null), ...item.details?.filled }, mail = readMailOffer(args) ?? readFolderOffer(args), offer = mail ?? readTaskOffer(args);
		if ("problem" in offer || names.has(offer.name.toLowerCase())) continue;
		names.add(offer.name.toLowerCase());
		// A plain reminder is set already (task-offer-tool.ts): nothing of it waits for a press.
		if (item.details?.set) continue;
		const when = "when" in offer ? offer.when : undefined;
		found.push({ step: String(item.callId ?? item.id ?? ""), name: offer.name, instructions: offer.instructions, mail: mail !== null, at: new Date(at).toISOString(), ...(when?.repeat === "once" ? { once: `${when.date}T${when.time}` } : {}) });
	}
	return found;
}

/** The step of the task the newest answer filled in, or none. */
function offeredLast(items: readonly unknown[]): string | undefined {
	for (let at = items.length - 1; at >= 0 && messageIn(items[at])?.from !== "person"; at -= 1) {
		const item = items[at] as Step | null;
		if (item && fillsIn(item)) return String(item.callId ?? item.id ?? "");
	}
	return undefined;
}

/** The card the chat shows of its own under the newest answer, which set nothing up for what was asked at a time. Once more is said, it waits in the chat alone. */
function leftByNewest(items: readonly unknown[]): (StoredOffer & { at: string; once?: string }) | undefined {
	const at = items.map((item) => messageIn(item)?.from === "person").lastIndexOf(true);
	const asked = items[at] as { text?: unknown; ts?: unknown } | undefined;
	if (!asked || typeof asked.ts !== "number" || !asksForTask(asked) || !answersUnset(items.slice(at + 1).filter((item): item is object => typeof item === "object" && item !== null))) return undefined;
	const { name, prompt, when } = taskLeft(String(asked.text), new Date(asked.ts));
	return { step: stepOfAsked(asked.ts), name, instructions: prompt, mail: false, at: new Date(asked.ts).toISOString(), ...(when.repeat === "once" && when.date && when.time ? { once: `${when.date}T${when.time}` } : {}) };
}

const idOf = (item: unknown): unknown => (item as { id?: unknown } | null)?.id;

function newestOf(items: readonly unknown[], elseAt: number): StoredLastMessage | undefined {
	const newest = newestMessageIn(items);
	if (!newest) return undefined;
	const author = newest.from === "person" ? readMessageAuthor((newest.item as { author?: unknown }).author) : undefined;
	const before = newest.from === "room" && newest.words.length <= SHORT_ANSWER ? newestMessageIn(items.slice(0, items.indexOf(newest.item)).filter((item) => (item as { kind?: unknown } | null)?.kind === "user")) : undefined;
	const left = newest.from === "room" ? leftByNewest(items) : undefined;
	const offers = [...(left ? [left] : []), ...offersIn(items, elseAt)], last = newest.from === "room" ? offeredLast(items) : undefined;
	const offer = left ?? offers.find(({ step }) => step === last);
	const question = newest.from === "room" ? closingQuestionOf(messageIn(newest.item)?.text ?? "") : "";
	return { from: newest.from, words: newest.words, at: new Date(newest.ts ?? elseAt).toISOString(), ...(author ? { author } : {}), ...(newest.task ? { task: newest.task } : {}), ...(before && !before.task ? { asked: before.words } : {}), ...(question ? { question } : {}), ...(offer ? { offer: { step: offer.step, name: offer.name, instructions: offer.instructions, mail: offer.mail } } : {}), ...(offers.length > 0 ? { offers } : {}) };
}

/** The parts of the chat before the open one that are looked through, the newest first; none on a shared server, which shows none. */
const earlierPartsRead = (roomDir: string, conversationId: string): ClosedSegmentFile[] => chatPartFiles(roomDir, conversationId).slice(-PARTS_READ).reverse();

/** The files besides the open conversation's own that its last message can come from or be held back by, for the row's fingerprint. */
export function lastMessageFiles(agentId: string, roomDir: string, conversationId: string): string[] {
	const earlier = earlierPartsRead(roomDir, conversationId).flatMap((file) => {
		const holder = adoptedIdIn(file) ?? file.conversationId;
		return [file.file, path.join(roomDir, "runtime", "threads", `${holder}.json`), deletedItemsFile(agentId, holder)];
	});
	return [deletedItemsFile(agentId, conversationId), path.join(roomDir, "runtime", "segments"), ...earlier].filter((file): file is string => file !== null);
}

/**
 * The newest message the room's page would show: what Clear screen put away is not among them. A deleted message is in
 * neither the conversation nor its parts, and one a delete still owes a part's file is left out, as the open chat leaves
 * it out. Where the open part holds none, as right after a shortening, a part set aside just now has it.
 */
export function lastMessageOf(agentId: string, roomDir: string, thread: { threadId: string; items: readonly unknown[]; updatedAt: number }): StoredLastMessage | undefined {
	const oneChat = oneChatOn(agentId);
	const clearedUpTo = oneChat ? readClearedScreen(agentId) : undefined;
	const inView = (items: readonly unknown[], conversationId: string): { items: readonly unknown[]; cut: boolean } => {
		const at = clearedUpTo === undefined ? -1 : items.findIndex((item) => idOf(item) === clearedUpTo);
		const gone = new Set<unknown>(deletedItemsOf(agentId, conversationId));
		return { items: items.slice(at + 1).filter((item) => !gone.has(idOf(item))), cut: at !== -1 };
	};
	const open = inView(thread.items, thread.threadId);
	const here = newestOf(open.items, thread.updatedAt);
	if (here || open.cut) return here;
	for (const file of earlierPartsRead(roomDir, thread.threadId)) {
		const part = readClosedSegment(file);
		const holder = part?.adopted?.conversationId ?? file.conversationId;
		// An earlier conversation read in place shows only in a room that is one chat.
		if (!part || (holder !== thread.threadId && !oneChat)) continue;
		const shown = inView(part.items, holder);
		const found = newestOf(shown.items, Date.parse(part.closedAt));
		if (found || shown.cut) return found;
	}
	return undefined;
}

/** Who wrote a message of a room, as this request's person is told it. Without its writer's name it is their own only where nobody else is in the room. */
export function writersFor(req: FastifyRequest): (roomId: string, author: MessageAuthor | undefined) => MessageSender {
	const senderOf = sendersFor(pagePerson(req));
	return (roomId, author) => (author ? senderOf(author) : roomSharingOf(req, roomId).sharing?.withOthers === false ? { is: "you" } : { is: "unknown" });
}

/** What became of a task the room filled in: created, created and deleted since, or neither (room-offer-created.ts). */
export type OfferFate = (roomId: string, offer: StoredOffer) => "created" | "gone" | "waits";

/**
 * The row's last message as the person who asks is told it: their own words are theirs, someone else's carry that
 * person's name where they may see it. `writerOf` is writersFor's, `fateOf` offerFate. A task that waits for Create goes
 * on waiting, whatever is said in the chat after it.
 */
export function lastMessageFor(roomId: string, message: StoredLastMessage, writerOf: ReturnType<typeof writersFor>, fateOf: OfferFate, now = Date.now()): RoomLastMessage {
	const { author, task, from, asked, question, offer, offers = offer ? [{ ...offer, at: message.at }] : [], ...said } = message;
	// On a shared server it may be someone else's.
	const waiting = isSharedServer() ? [] : offers.filter((one) => now - Date.parse(one.at) < OFFERED_FOR_MS && !(one.once && Date.parse(one.once) <= now) && fateOf(roomId, one) === "waits");
	const here = offer !== undefined && waiting.some(({ step }) => step === offer.step);
	const [first, ...others] = here ? [offer, ...waiting.filter(({ step }) => step !== offer.step)] : waiting;
	const create = first ? { wants: { is: "create" as const, name: first.name, ...(others.length > 0 ? { others: others.map(({ name }) => name) } : {}), ...(here ? { here: true as const } : {}), ...(question ? { asks: question } : {}) } } : {};
	if (from === "room") {
		if (isSharedServer()) return { from, ...said };
		const created = offer && fateOf(roomId, offer) === "created";
		return { from, ...said, ...(asked ? { asked } : {}), ...(created ? { created: offer.name } : {}), ...(first ? create : question && !created ? { wants: { is: "answer", words: question } } : {}) };
	}
	// A task sent its own instructions: they are nobody's words.
	if (task) return { from: "someone", name: task, task: true, ...said, ...create };
	const writer: MessageSender = isSharedServer() ? writerOf(roomId, author) : { is: "you" };
	if (writer.is === "you") return { from: "you", ...said, ...create };
	return { from: "someone", ...(writer.is === "named" ? { name: writer.name } : {}), ...said };
}
