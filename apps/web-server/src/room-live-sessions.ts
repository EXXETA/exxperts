import type { FastifyRequest } from "fastify";

import { type QuestionAuthority, questionAskedIn } from "./web-ui-context.js";
import type { PersistentAgentModelLock } from "./persistent-agent-ai-profiles.js";
import type { AimedModel } from "./room-session-settings.js";
import type { ReplyQuote } from "../../web-ui/src/reply-quote.js";
import { quotesField, withQuotesShown } from "./reply-quotes-store.js";
import type { SteerRequest, SteerRouted } from "./steer-route.js";
import { CONSULT_MAX_STACK_EXCHANGES } from "./consult.js";
import { getPersistentAgentRuntimeState } from "./persistent-agent-store.js";
import { isLinkedRoomId } from "./room-content-source.js";
import { roomLinesReaderFor } from "./room-from-room.js";
import { credentialRenewed } from "./model-call-causes.js";
import { heldAsShown, type HeldMessage, holdWaitingOfThoseAway, type LineEntry, sendersMayUseRoom, stillWaiting } from "./room-held-words.js";
import { itemsAsShown, withoutFailureDetails, type MessageAuthor, type RoomChange, sameAuthor, type MessageSender, type ShownPrompt, type ThreadItem } from "./thread-items-by-id.js";
import { askedRoomsOf, type RoundTable } from "./round-table.js";
import type { PersistentRoomBackgroundExecutionResult } from "./persistent-room-background-execution.js";
import { NOT_YOURS_TO_ALLOW, type RunAccount, type ScheduledCardStand, scheduledCardStand } from "./scheduled-run-questions.js";
import type { StepNow } from "./step-now-words.js";
import { isSharedServer, roomRoleOf, roomSharingOf, serverHooks } from "./server-hooks.js";

// In-process registry of live web (WS) room sessions, keyed by agent id. The
// room lock guarantees at most one live web session per room on the desktop,
// and on a shared server the room's host is its one session (roomHosts), so a
// plain map is enough. Lifecycle endpoints (Memento) use this to quiesce an in-flight
// turn and to tell the connected client its thread just closed, instead of
// refusing with a 409 the user cannot act on.
/**
 * A pick in a one-chat room that the chat may not fit: read once the switch holds the conversation, so a message sent
 * meanwhile waits for it. When the chat doesn't fit, the part the picked model's tail leaves out is cut: as the room's
 * own cut, with no model call, once it is learned (learned first where a learn can run), else summarised in one call on
 * the model being left. Each refusal leaves the room on its model, the chat whole or shortened.
 */
type PickShortening = {
	/** The picked model: its window gives the kept tail. */
	target: AimedModel;
	/** Whether the chat as it stands now fits the pick. */
	fits: () => boolean;
	/** After the pick's cut: whether the chat fits as in a new conversation on the pick, its start text as built for it (or `systemPrompt`, the one it would build). */
	fitsCut: (systemPrompt?: string) => boolean;
	/** The room the pick leaves the chat on this start text, in the runtime's estimate. */
	chatRoom: (systemPrompt: string) => number;
	/** The refusal when the chat, cut as far as the pick's tail allows, still doesn't fit. */
	stillTooLong: () => Error;
	/** The refusal when the shortening failed. */
	notShortened: () => Error;
	/** The refusal when a Stop ended it. */
	stopped: () => Error;
	/** The refusal when its session ended meanwhile (a reload, a Forget). */
	gone: () => Error;
};

type PersistentRoomLiveSession = {
	connectionId: string;
	conversationId: string;
	/** Desktop: this connection only hands over messages that waited, and goes: nobody looks at the room through it. */
	handsOver: boolean;
	/** Abort any in-flight turn and dispose the session (same machinery as the WS "abort" frame + disconnect cleanup). */
	quiesceForBoundary: () => Promise<void>;
	/** The messages its running answer holds from someone who may no longer write here become held messages, not sent. */
	holdSteersAway: () => Promise<void>;
	/** Best-effort info line to the connected client. */
	notify: (message: string) => void;
	/** Close the socket; its close handler releases the room lock. */
	closeSocket: () => void;
	/** The room is being deleted under this page (temporary-chats.ts): it is told so, its answer ends and it leaves. */
	roomGone: () => Promise<void>;
	/**
	 * Lets another window in front of the person take this one's running answer: its question waits here, or the two are
	 * the computer and a phone. This page is told the room is open elsewhere, and the answer goes on detached. Resolves
	 * once it can be claimed; undefined when it stays. `onPhone`: the other window is a remote device's.
	 */
	handOver: (onPhone: boolean) => Promise<void> | undefined;
	/** Desktop: since when nobody wrote here and nothing answered (epoch ms); null while the room is busy or not open yet (room-gives-way.ts). */
	quietSince: () => number | null;
	/** Desktop: leaves the room to its own task that came due, which this page is told as if it had opened the room during the run. Resolves once the lock is free. */
	giveWay: (task: { name: string; runId: string }) => Promise<void>;
	/**
	 * Moves this connection's conversation to another model between turns:
	 * the session is disposed, the conversation switched on disk, and a new
	 * session bound on the new model through the single rebind gate.
	 */
	/** Resolves with the id of the "Continued on" line the switch wrote, and of the one it replaced (a switch right after another), else null. */
	/** `change`: on a shared server, who switched, for the line every page reads in its own words. */
	/** `shortenFirst`: in a one-chat room, a chat the pick does not fit is shortened for it first, under the same gate (PickShortening). */
	switchModel: (lock: PersistentAgentModelLock, notice: string, change?: RoomChange, shortenFirst?: PickShortening) => Promise<{ noticeId: string; replaces: string | null }>;
	/** Shortens the conversation on the model its session is bound to, as the runtime does near the end of a model's window: the older part becomes a summary. Throws when it can't. */
	shorten: () => Promise<void>;
	/** Whether this page's close at a turn's end, or its shortening before a message, is under way; a summary any session still writes is conversationStillWriting's (room-session-end.ts). */
	stillWriting: () => boolean;
	/** The context the provider last reported for this conversation, or null when it has not answered since the last compaction. */
	measuredContextTokens: () => number | null;
	/** The bound session's tool definitions by the one estimator, or null with no session. */
	toolDefinitionTokens: () => number | null;
	/** Shows this connection's page lines about changes to the room written into its conversation, right after the item `after` names, or at the end without it. */
	roomChangeLines: (lines: readonly ThreadItem[], after?: string) => void;
};

const persistentRoomLiveSessions = new Map<string, PersistentRoomLiveSession>();

// Rooms whose web client disconnected while a turn was in flight and whose
// turn keeps cooking detached. The room lock stays held until
// the finished answer lands in the thread file; this set only makes the
// refusal message honest for a connection attempt that bounces off that lock
// ("finishing a response" rather than "open in another browser session").
const detachedCookingRooms = new Set<string>();

// Stepping back into a room: the handle a NEW connection uses to
// adopt a room's detached cooking turn instead of bouncing off it. Registered
// by the detaching connection's close handler, removed the moment the turn
// settles, and implemented entirely inside the detaching connection's closure
// so adoption never reaches into that closure's internals directly. The claim
// happens synchronously at connect time; the adopt (sink attach + buffered
// replay) happens after the new session is bound, in one synchronous block, so
// no frame can slip between the replay snapshot and the live sink.
/** A message the running answer still holds for its next step or its end, as a window that comes back lists it. */
type WaitingMessage = { id: string; text: string; author?: MessageAuthor; memoryOff: boolean };

type DetachedCookingTurnHandle = {
	readonly conversationId: string;
	readonly turnId: string;
	/** The user-authored text of the cooking turn's prompt, so the adopting client can restore the bubble when its persisted transcript lacks it. */
	readonly userText: string;
	/** A keyed turn's question (thread-items-by-id.ts): its id and its file chips, so the page puts back a question by id, words or none; absent for an old-style turn and a Try again. `userText` is then the bubble's words. */
	readonly promptId?: string;
	readonly promptFiles?: ShownPrompt["files"];
	/** When the call began that the message was said in. */
	readonly promptCall?: number;
	settled: boolean;
	/** Who answers the turn's questions, when a page's message started it on a shared server. */
	readonly asker?: Asker;
	/** Whose account a scheduled run's turn acts under (ScheduledAsk). */
	readonly account?: RunAccount;
	/** How the turn's open card stands for this page (scheduledCardStand), for a scheduled run's turn; undefined for no such card or another turn. */
	cardStand: (page: RoomPage, id: string) => ScheduledCardStand | undefined;
	/** The connection that took over the room lock for this cooking turn (set at claim, before the adopt). */
	claimantConnectionId: string | null;
	/** The connection currently receiving the live stream (null while nobody is inside). */
	adopterConnectionId: string | null;
	/** Snapshot of the turn's record: its frames so far, each serialised once as it was first sent; past the limit, from a message on (`record`). */
	bufferedTurnFrames: () => string[];
	/** What the record holds now (TurnRecord). Only a page that can follow a record past the limit steps in once it is past it. */
	record: () => TurnRecord;
	/** Free the replay buffer once the last possible replay has happened (the mid-bind claimant's settled replay). */
	releaseReplayBuffer: () => void;
	/** The last persisted thread item at TURN START, as stored: a reattach moves it past any earlier answer the page saved after it (earlierTurnsAnchorItemId in room-socket.ts) before handing it to the client as the supersede anchor, so completed prior turns can never be mistaken for this turn's debris. `null` means the thread was empty at turn start; `undefined` means unknown (the read failed), which clients treat conservatively. */
	readonly anchorItemId: string | null | undefined;
	/** How many prompts of earlier turns the file still lacked when this turn's message arrived (they are saved after the anchor); null for a continued turn, which has no prompt of its own. */
	readonly earlierPromptsAfterAnchor: number | null;
	/** When the turn began (epoch ms), so a restored prompt bubble carries the time it was sent rather than the time it was repaired. */
	readonly startedAt?: number;
	/** Record who now owns the room-lock record (an ordinary web-over-web takeover) and how to release it; a previous claimant's release is invoked owner-checked, which only stops its now-pointless heartbeat, and the previous holder, ADOPTER or still-binding CLAIMANT, is told it was displaced through the hook it registered here (an adopter upgrades the hook at adopt time), so no window is ever left silently lock-less. */
	claim: (connectionId: string, releaseLock: () => void, onDisplaced: (onPhone: boolean) => void, onPhone: boolean) => void;
	/** Route future turn frames to `sink`; a question for the asker alone comes with each page's own copy. Returns false for a stale claimant or a settled turn. */
	adopt: (connectionId: string, sink: (frame: string, perPage?: PageFrame) => void, hooks: { onSettled: () => void; onDisplaced: (onPhone: boolean) => void }) => boolean;
	/** The adopter left (or died) mid-cook: back to detached cooking with the away limits re-armed, unless they still run, and frames buffer-only. No-op for a stale claimant. */
	redetach: (connectionId: string) => void;
	/** The adopter is ready for live frames (its replay is done): the away limits stand down, and the turn's questions reach it again, and any still open are asked again there. An adopter that cannot answer (a viewing-only device) is shown them and leaves them waiting for the person, and in a room on Auto without protection keeps the away limits running, or starts them again, since it can't stop the turn. No-op for a stale claimant. */
	attachQuestions: (connectionId: string, canAnswer: boolean, authority: QuestionAuthority) => void;
	/** The turn's open questions, and the answers taken, for a page joining the adopter's room, as that page's person is shown them. No-op for a stale claimant. */
	catchUpQuestions: (connectionId: string, page: RoomPage, sendTo: (frame: string) => void) => void;
	/** The adopter's answer to one of the turn's questions. Ignored from any other connection, so only the window that holds the turn answers. */
	answerQuestion: (connectionId: string, id: string, value: unknown, answeredBy: QuestionAuthority, lasting: boolean) => void;
	/** Stop the cooking turn through the same cancelling machinery the abort frame uses. Claimant-checked like adopt/redetach: a displaced connection's Stop must never abort the stream the current adopter is watching. `shown`: how much of the answer being written the page had shown; `forNext`: the person's waiting messages stopped it, not their Stop. */
	stop: (connectionId: string, shown?: number, forNext?: boolean, stopper?: MessageAuthor) => Promise<void>;
	/** Stop the cooking turn as a Stop does, whoever holds it: the server's own stop for the room's people (cutAnswerOf). */
	cut: () => Promise<void>;
	/** Stop after the answer ended, naming the part the page still revealed (`shown`: its characters kept), claimant-checked like stop. `stopper`, on both: who stopped it, on a shared server, for the line saying so. */
	stopRevealPart: (connectionId: string, partId: string, shown: number, stopper?: MessageAuthor) => void;
	/** A message sent while the cooking turn answers, routed as the steer frame is, claimant-checked like stop; resolves to the frame the page gets. `who`: the sending page's person, as roomPerson names them; `page`: that page, which alone acts on it, so it is held for its person once that page has left. */
	steerTurn: (connectionId: string, request: SteerRequest, who: RoomPerson | undefined, page?: RoomPage) => Promise<SteerRouted>;
	/** Who sent the turn's question and the messages it took, by the conversation's id of each: a page stepping in is told. */
	authors: () => ReadonlyArray<readonly [string, MessageAuthor | undefined]>;
	/** The turn's question and the messages it took as the server holds them, over a copy a page saved under their ids: a page stepping in is handed these. */
	messages: () => ThreadItem[];
	/** On the desktop, the rooms' answers the cooking turn's own message and the messages sent into it carry: on their way, so none is taken out of the chat; none once it settled. */
	claimedTransfers: () => string[];
	/** Edit or Remove on a message the cooking turn holds, claimant-checked like stop; resolves true once it is out of the runtime's queue. */
	withdrawSteer: (connectionId: string, id: string) => Promise<boolean>;
	/** The messages the cooking turn holds from people who may not use the room now become their held messages, whoever holds the turn: the server's own move. */
	holdSteersAway: () => Promise<void>;
	/** Resolves when the cooking turn, whose answer has ended, records its finish; undefined while it still answers. A prompt from the adopter waits for it rather than being refused as a running turn. */
	windingDown: () => Promise<void> | undefined;
	/** The id of the last item the cooking turn's landing wrote; undefined until it lands, or when it wrote nothing of its own. The adopter's next message starts after it, whatever the page saved meanwhile. */
	landedItemId: () => string | undefined;
	/** The messages the cooking turn still holds for its next step or its answer's end, [{ id, text, memoryOff }], so the window that steps back in shows them waiting, Memory off kept. Empty for any connection but the claimant, and once settled. */
	waiting: (connectionId: string) => WaitingMessage[];
};

const detachedCookingTurnHandles = new Map<string, DetachedCookingTurnHandle>();

/**
 * What a running turn's record holds (REATTACH_REPLAY_CAP_BYTES): "whole", every frame since the turn began, under
 * the limit; "past-limit", still every frame, past the limit, so it restarts at the next assistant message;
 * "from-message", the turn's opening frames, up to its first assistant message, then the newest assistant message's.
 */
type TurnRecord = "whole" | "past-limit" | "from-message";

// The limits of a turn that runs while nobody is in the room (none while
// someone watches: Stop is theirs). Unwatched, a hung provider stream would
// hold the room lock, bounce the connections detachedCookingRooms bounces and
// block archive, purge and a model switch until the person steps back in and
// stops it; a tool loop would spend money nobody sees. Past either limit the
// turn is aborted as a user stop aborts it, and the landing says which limit
// ended it, under the steps it finished.
// Silence: any runtime event of the turn is progress, and the clock waits
// while a local tool runs, since a quiet command is not a hung stream. 10
// minutes is as long as the Claude SDK itself waits for a first answer, and
// above the quiet stretches of a working turn (a long context's first token, a
// long thinking block). The Memory workers stop on silence too, sooner,
// because their calls are short; a room's turn writes code and runs long tool
// chains.
// Total: 60 minutes of working on its own, counted from the person's last
// leave, lets a long refactor of many steps finish while bounding a loop that
// never ends. Env overrides are for tests only.
const DETACHED_TURN_SILENCE_MS = Number(process.env.EXXETA_DETACHED_TURN_SILENCE_MS ?? "") || 10 * 60_000;
const DETACHED_TURN_LIMIT_MS = Number(process.env.EXXETA_DETACHED_TURN_DEADLINE_MS ?? "") || 60 * 60_000;


// The limit on a running turn's record, the frames a page stepping back in is
// replayed. Past it the record keeps the turn's opening frames and the frames
// since the newest assistant message, and restarts at each new one, so a long
// answer of many steps holds one step, never the whole stream. A page that
// can't follow such a record would save its partial view over the landing,
// which carries the whole answer, so it is turned away with room_cooking
// instead. 8MB covers any turn a room can realistically stream. A single
// message larger than this is kept whole: then that one step bounds it. Env
// override for tests only.
const REATTACH_REPLAY_CAP_BYTES = Number(process.env.EXXETA_REATTACH_REPLAY_CAP_BYTES ?? "") || 8 * 1024 * 1024;

// Test-only introspection (EXXPERTS_TEST_INTROSPECTION=1): per-room record
// stats, so tests can pin the record's lifecycle (released at settle; past the
// limit, `overflowed`, it restarts at each assistant message) from the outside.
// Never populated in normal operation.
const TEST_INTROSPECTION_ENABLED = process.env.EXXPERTS_TEST_INTROSPECTION === "1";

const reattachBufferProbe = new Map<string, { frames: number; bytes: number; overflowed: boolean }>();

/** The sentence a switch gets while the room answers. */
const SWITCH_WHILE_ANSWERING_MESSAGE = "The room is answering. Switch the model when the answer has finished.";

// --- One session per room on a shared server ---------------------------------

/** A page's own live connection, as a room socket uses it. */
type PageConnection = {
	readonly readyState: number;
	readonly OPEN: number;
	send(data: string): void;
	close(code?: number, reason?: string): void;
	on(event: "message", listener: (raw: Buffer) => void): unknown;
	on(event: "close", listener: () => void): unknown;
	off(event: "message", listener: (raw: Buffer) => void): unknown;
	off(event: "close", listener: () => void): unknown;
};

/** A page on a room's one session: its own connection, and the request that opened it. */
type RoomPage = { readonly socket: PageConnection; readonly req: FastifyRequest };

type RoomMessageListener = (raw: Buffer, from: RoomPage) => void;

/** A frame as one page is shown it, serialised; undefined when that page is shown nothing. */
type PageFrame = (page: RoomPage) => string | undefined;

/** A page's person, as the edition's roomPerson slot names them: opaque ids, and the name others see ("" when unknown). */
type RoomPerson = { readonly person: string; readonly space: string; readonly name: string };

/** The person of the page that sent this request, or undefined where the edition names nobody or the slot throws. */
function pagePerson(req: FastifyRequest): RoomPerson | undefined {
	try {
		return serverHooks().roomPerson?.(req);
	} catch {
		return undefined;
	}
}

/**
 * Who answers the questions of an answer a page's message started on a shared
 * server: that page's person, from any of their pages; or, where that person
 * can't be read, the page itself and no other.
 */
type Asker = { readonly kind: "person"; readonly who: RoomPerson } | { readonly kind: "page"; readonly page: RoomPage };

/** The asker of an answer this page's message starts on a shared server. */
function askerOf(page: RoomPage): Asker {
	const who = pagePerson(page.req);
	return who ? { kind: "person", who } : { kind: "page", page };
}

/** Whether this page may answer a question of the asker's answer: a page of the same person, or the asking page itself; a page with no person answers only its own. */
function answersFor(page: RoomPage, asker: Asker): boolean {
	if (asker.kind === "page") return page === asker.page;
	const person = pagePerson(page.req);
	return person !== undefined && person.person === asker.who.person && person.space === asker.who.space;
}

/** The asker as every page is shown them: their name, null when nobody knows it. */
const askedByOf = (asker: Asker) => ({ name: asker.kind === "person" && asker.who.name ? asker.who.name : null });

/** A page's person as the server stamps them on a message they send: their ids alone; nothing where the edition names nobody. */
const authorOfPerson = (who: RoomPerson | undefined): MessageAuthor | undefined => (who ? { person: who.person, space: who.space } : undefined);

/**
 * Who sent a message, as the page of this reader is shown it: the reader
 * themselves, or the sender by the name they have now (the edition's personName
 * slot). A sender the slot no longer knows has left; a slot that throws, or none,
 * names nobody, as an unread record says nothing of whether they left.
 */
function senderFor(reader: RoomPerson | undefined, author: MessageAuthor): MessageSender {
	if (reader && reader.person === author.person && reader.space === author.space) return { is: "you" };
	let name: string | undefined;
	try {
		const slot = serverHooks().personName;
		if (!slot) return { is: "unnamed" };
		name = slot(author);
	} catch {
		return { is: "unnamed" };
	}
	if (name === undefined) return { is: "left" };
	return name ? { is: "named", name } : { is: "unnamed" };
}

/** A sender per reader, each author's name asked once: one page's frame or one conversation read. */
export function sendersFor(reader: RoomPerson | undefined): (author: MessageAuthor) => MessageSender {
	const known = new Map<string, MessageSender>();
	return (author) => {
		const key = JSON.stringify([author.space, author.person]);
		const sender = known.get(key) ?? senderFor(reader, author);
		known.set(key, sender);
		return sender;
	};
}

/** The room's conversation items as the person of this request is shown them: who sent each message, no stored author, and on a shared server no failure line's Details. */
function itemsShownTo(req: FastifyRequest, roomId: string, items: readonly unknown[]): unknown[] {
	return withQuotesShown(roomId, itemsAsShown(isSharedServer() ? (withoutFailureDetails(items) as unknown[]) : items, sendersFor(pagePerson(req)), roomSharingOf(req, roomId).sharing?.withOthers === true, roomLinesReaderFor(roomId, Boolean((req as { exxRemoteDevice?: unknown }).exxRemoteDevice))));
}

/**
 * Whether a held message is this request's person's to see, send on, edit or remove: an unsent message is its
 * writer's alone. One held with no writer (from before the server kept it) is the room owner's (roomRoleOf: anyone's
 * where the edition shares no rooms, as on the desktop; nobody's where the role can't be read).
 */
function heldIsTheirs(req: FastifyRequest, roomId: string): (message: HeldMessage) => boolean {
	const who = pagePerson(req);
	const owner = roomRoleOf(req, roomId) === "owner";
	return (message) => (message.author ? !!who && who.person === message.author.person && who.space === message.author.space : owner);
}

/** A waiting message as a page is shown it: its words and files, when it joined, who sent it in the reader's words, and whether its answer has begun. */
type ShownLineEntry = { id: string; text: string; files: ShownPrompt["files"]; quotes?: ReplyQuote[]; at: number; sender: MessageSender; started?: true };

/**
 * The waiting line as this request's person is shown it: everyone's messages, as the conversation shows a sent one, never
 * the sender's box; never one whose sender may not use the room now, whatever became of its move to their held list.
 */
function lineShownTo(req: FastifyRequest, roomId: string, entries: readonly LineEntry[]): ShownLineEntry[] {
	const senderOf = sendersFor(pagePerson(req));
	const may = sendersMayUseRoom(roomId);
	return stillWaiting(entries).filter((entry) => may(entry.author)).map((entry) => ({ id: entry.id, text: entry.shown?.text ?? entry.text, files: entry.shown?.files ?? [], ...quotesField(roomId, entry.id), at: entry.at, sender: senderOf(entry.author), ...(entry.claimed ? { started: true as const } : {}) }));
}

/**
 * This request's person's own line messages whose answer began, which the line keeps while their held list can't take
 * them back: taken, though the line no longer shows them, so a page whose send of one lost its acknowledgement puts
 * nothing back in its box.
 */
function begunInLineOf(req: FastifyRequest, entries: readonly LineEntry[]): string[] {
	const who = authorOfPerson(pagePerson(req));
	return entries.filter((entry) => entry.began && sameAuthor(entry.author, who)).map((entry) => entry.id);
}

/** The held messages this request's person is shown: their own, by heldIsTheirs. One that failed on a key or a sign-in replaced since stays not sent and says no more that it is refused. */
function heldShownTo(req: FastifyRequest, roomId: string, messages: readonly HeldMessage[]): Array<HeldMessage & { quotes?: ReplyQuote[] }> {
	return heldAsShown(messages.filter(heldIsTheirs(req, roomId))).map((message) => ({ ...message, ...(message.cause?.notice && credentialRenewed(message.cause.model?.provider ?? "") ? { cause: undefined } : {}), ...quotesField(roomId, message.id, message.from) }));
}

/**
 * The frame that tells a page who sent these messages in the room, by id, as the person of its request is shown them:
 * one with no author (a schedule's run) is nobody's where the room has someone besides its owner, as itemsShownTo
 * shows it. Nothing when none has an author, unless the server is shared.
 */
function sendersFrame(roomId: string, authors: ReadonlyArray<readonly [string, MessageAuthor | undefined]>): ((req: FastifyRequest) => { type: "message_senders"; senders: Record<string, MessageSender> }) | undefined {
	if (authors.length === 0 || (!isSharedServer() && authors.every(([, author]) => author === undefined))) return undefined;
	return (req) => {
		const senderOf = sendersFor(pagePerson(req));
		const withOthers = roomSharingOf(req, roomId).sharing?.withOthers === true;
		const shown = authors.flatMap(([id, author]): Array<[string, MessageSender]> => (author ? [[id, senderOf(author)]] : withOthers ? [[id, { is: "unknown" }]] : []));
		return { type: "message_senders", senders: Object.fromEntries(shown) };
	};
}

/** Whether a frame asks the person something: a card that takes an answer, not a notice or a status. */
function asksAnswer(frame: unknown): boolean {
	const shown = frame as { type?: unknown; id?: unknown; kind?: unknown } | null;
	return shown?.type === "ui_request" && typeof shown.id === "string" && shown.kind !== "notify" && shown.kind !== "status";
}

/** Whether this page's person may give an answer that lasts for the room: anyone but a member, who can only chat (roomRoleOf). */
function answersLast(page: RoomPage, roomId: string): boolean {
	return roomRoleOf(page.req, roomId) !== "member";
}

/** What a schedule's run's question waits for on a member's page: the room's owner and editors, as its Stop does. */
const OWNER_AND_EDITORS = Object.freeze({ editors: true as const });

/** This page's person and role, as a scheduled run's card is judged for them (scheduledCardStand). */
function cardReaderOf(page: RoomPage, roomId: string): Parameters<typeof scheduledCardStand>[3] {
	const who = pagePerson(page.req);
	return { person: who && { person: who.person, space: who.space }, role: roomRoleOf(page.req, roomId) };
}

/** The person a scheduled run's account card waits for, as every page is shown them: their name, null when nobody knows it. */
function holderShown(account: RunAccount): { name: string | null } {
	if (account === "nobody" || account === "room owner") return { name: null };
	const sender = sendersFor(undefined)(account);
	return { name: sender.is === "named" ? sender.name : null };
}

/** How a scheduled run's card stands for this page's person (scheduledCardStand). */
function cardStandFor(page: RoomPage, roomId: string, account: RunAccount, payload: Record<string, unknown>): ScheduledCardStand {
	return scheduledCardStand(roomId, account, payload, cardReaderOf(page, roomId));
}

/** What a page's answer to a run's card that acts under another person's account is refused with: the closed room's code, and whom the card waits for. */
function notYoursFrame(id: unknown, account: RunAccount): Record<string, unknown> {
	return { type: "ui_request_refused", id, code: NOT_YOURS_TO_ALLOW, waitingFor: holderShown(account) };
}

/**
 * A frame as this page is shown it while an answer runs: a card that asks
 * names the asker on every page, so a saved card says who answered it, and
 * waits for them on any page that can't answer; any other frame as it is. A
 * member's page is offered no yes that lasts for the room. A schedule's run is
 * no one's answer (no asker): a card that acts under its account (`account`)
 * waits for that person on every other page, with no yes that lasts; any other
 * card is the owner's and editors', so on a member's page it waits for those.
 */
function questionFor(page: RoomPage, frame: unknown, asker: Asker | undefined, roomId: string, account?: RunAccount): string {
	if (!asksAnswer(frame)) return JSON.stringify(frame);
	const member = roomRoleOf(page.req, roomId) === "member";
	const lasts = (frame as { lasting?: unknown }).lasting === true;
	const once = lasts && member ? { lasting: false } : {};
	if (!asker && account !== undefined) {
		const stand = cardStandFor(page, roomId, account, frame as Record<string, unknown>);
		if (stand === "yes") return JSON.stringify(frame);
		if (stand !== "owner and editors'") return JSON.stringify({ ...(frame as object), ...(lasts ? { lasting: false } : {}), waitingFor: holderShown(account) });
	}
	if (!asker) return JSON.stringify({ ...(frame as object), ...once, ...(member ? { waitingFor: OWNER_AND_EDITORS } : {}) });
	const askedBy = askedByOf(asker);
	return JSON.stringify({ ...(frame as object), ...once, askedBy, ...(answersFor(page, asker) ? {} : { waitingFor: askedBy }) });
}

/**
 * One socket-shaped object over every page on a room, so the session that
 * opened it serves them all: a frame goes to every page whose connection is
 * open, a message comes with the page it came from, and "close" fires once,
 * when the last page has left and no page is still joining, or once it was
 * closed and its pages have left; "pages" fires as a page joins, or leaves
 * without ending it. Its readyState is open while any page's is.
 */
type RoomSocket = {
	readonly OPEN: number;
	readonly readyState: number;
	send(data: string): void;
	/** Sends to every open page but this one; to every open page when it is none. */
	sendToOthers(data: string, except: RoomPage | undefined): void;
	/** Sends every open page its own copy. */
	sendEach(build: PageFrame): void;
	close(code?: number, reason?: string): void;
	on(event: "message", listener: RoomMessageListener): RoomSocket;
	on(event: "close" | "pages", listener: () => void): RoomSocket;
	off(event: "message", listener: RoomMessageListener): RoomSocket;
	off(event: "close" | "pages", listener: () => void): RoomSocket;
	/** Adds a page; false once it was closed or the last page has left, when the socket takes no more. */
	add(page: RoomPage): boolean;
	/**
	 * A page begins joining: until the returned call (or the page's close) the last page leaving doesn't end the
	 * socket, so the join and the room's end are decided in one order. A close still ends it once its pages have left.
	 */
	holdFor(page: RoomPage): () => void;
	/** Whether a page is joining it and it was not closed: the host lives on for that page though none is on it yet. */
	joining(): boolean;
	/** Whether this page is on it now and still open: a page whose close has begun is gone already. */
	has(page: RoomPage): boolean;
	/** Whether any open page passes the test. */
	someOpen(test: (page: RoomPage) => boolean): boolean;
};

const SOCKET_OPEN = 1;
const SOCKET_CLOSING = 2;
const SOCKET_CLOSED = 3;

function createRoomSocket(first: RoomPage): RoomSocket {
	const pages = new Set<RoomPage>();
	const messageListeners = new Set<RoomMessageListener>();
	const closeListeners = new Set<() => void>();
	const pageListeners = new Set<() => void>();
	let ended = false;
	// Set by close: a page still joining no longer keeps the socket, and none is added.
	let closing = false;
	// Pages still joining (holdFor), each of which keeps the socket from ending when the last page leaves.
	let joining = 0;
	const isOpen = (page: RoomPage) => page.socket.readyState === page.socket.OPEN;
	const endIfLeft = () => {
		if (ended || pages.size > 0 || (joining > 0 && !closing)) return;
		ended = true;
		for (const listener of [...closeListeners]) listener();
	};
	const room: RoomSocket = {
		OPEN: SOCKET_OPEN,
		get readyState() {
			if (ended) return SOCKET_CLOSED;
			return [...pages].some(isOpen) ? SOCKET_OPEN : SOCKET_CLOSING;
		},
		send(data) {
			room.sendToOthers(data, undefined);
		},
		sendToOthers(data, except) {
			for (const page of pages) {
				if (page === except || !isOpen(page)) continue;
				try { page.socket.send(data); } catch {}
			}
		},
		sendEach(build) {
			for (const page of pages) {
				if (!isOpen(page)) continue;
				try { const frame = build(page); if (frame !== undefined) page.socket.send(frame); } catch {}
			}
		},
		close(code, reason) {
			closing = true;
			for (const page of [...pages]) {
				try { page.socket.close(code, reason); } catch {}
			}
			// With no page left, only joining pages held it: it ends now, as a page's close would end it.
			if (pages.size === 0) setImmediate(endIfLeft);
		},
		on(event: "message" | "close" | "pages", listener: any) {
			(event === "message" ? messageListeners : event === "close" ? closeListeners : pageListeners).add(listener);
			return room;
		},
		off(event: "message" | "close" | "pages", listener: any) {
			(event === "message" ? messageListeners : event === "close" ? closeListeners : pageListeners).delete(listener);
			return room;
		},
		add(page) {
			if (ended || closing) return false;
			pages.add(page);
			const onMessage = (raw: Buffer) => {
				for (const listener of [...messageListeners]) listener(raw, page);
			};
			page.socket.on("message", onMessage);
			page.socket.on("close", () => {
				page.socket.off("message", onMessage);
				pages.delete(page);
				endIfLeft();
				if (!ended) for (const listener of [...pageListeners]) listener();
			});
			for (const listener of [...pageListeners]) listener();
			return true;
		},
		holdFor(page) {
			if (ended) return () => {};
			joining++;
			let held = true;
			const letGo = () => {
				if (!held) return;
				held = false;
				page.socket.off("close", letGo);
				joining--;
				endIfLeft();
			};
			page.socket.on("close", letGo);
			return letGo;
		},
		joining: () => !ended && !closing && joining > 0,
		has: (page) => pages.has(page) && isOpen(page),
		someOpen: (test) => [...pages].some((page) => isOpen(page) && test(page)),
	};
	room.add(first);
	return room;
}

// How long a room's open conversation must be quiet (no answer running, nothing
// sent) before a due schedule runs into it, and how long a question that
// scheduled answer asks waits for a page before it is declined: a person who
// stepped away gets the same grace either way. Only a smoke's own entry file
// shortens it.
let roomQuietSpellMs = 5 * 60_000;
const roomQuietSpell = (): number => roomQuietSpellMs;
function shortenRoomQuietSpellForSmoke(ms: number): void {
	roomQuietSpellMs = ms;
}

/** The code a scheduled answer through the host is refused with when the host ended before it could begin. */
const ROOM_HOST_ENDED = "room_host_ended";

/** A due schedule's prompt, run through the room's host as an answer of the room's own conversation. */
type ScheduledAsk = {
	readonly runId: string;
	readonly prompt: string;
	/** An AI wrote the task's words (memory-off-marks.ts). */
	readonly byAi?: boolean;
	readonly signal?: AbortSignal;
	/** Whose account the run's connector steps act under, recorded as the run starts (scheduled-run-questions.ts): whose connectors it may use, and who alone says yes to them. */
	readonly account: RunAccount;
	/** Called once when the signal or a server stop cut the answer, with what it spent until then. */
	readonly onCut?: (spent: Pick<ScheduledAnswer, "model" | "usage">) => void;
};
/** What a scheduled answer through the host gives back: the conversation, the model it ran on, its text and what it spent. */
type ScheduledAnswer = Pick<PersistentRoomBackgroundExecutionResult, "threadId" | "model" | "assistantText" | "usage" | "declinedQuestions" | "keptSteps" | "away">;

/** A room's one live session on a shared server: the conversation it holds, and how a page joins it. */
type RoomHost = {
	readonly conversationId: string;
	/** When a page last sent something or an answer last ended, in ms; the host's start until then. */
	lastActivityAt(): number;
	/** lastActivityAt, or null while the room prepares or runs an answer, a consult or a summary (server-hooks.ts, connectionOpened). */
	quietSince(): number | null;
	/** Runs a due schedule as the conversation's next answer; rejects with code `turn_running` when an answer took the room first, ROOM_HOST_ENDED when the host ended. */
	runScheduled(ask: ScheduledAsk): Promise<ScheduledAnswer>;
	/**
	 * A page asks to join; its own held frames, those it sent before the room opened, are handled after the catch-up, and whether
	 * they overflowed is read then, as more may come meanwhile. `admitted` runs once the host lets the page's person in.
	 * Until it settles, the host's last page leaving doesn't end the host: the page is let in or refused by the host it joined.
	 */
	join(page: RoomPage, held: { frames: Buffer[]; overflowed: () => boolean; stopHolding: () => void }, admitted: () => void): Promise<void>;
	/** The room's conversation is another one now (its one writer, persistent-agent-threads.ts): every page follows it, and the host ends. */
	pointerMoved(conversationId: string): void;
	/** The room's running answer stops as a Stop stops it, whoever's page started it; the host and its pages stay (cutAnswerOf). */
	cutAnswer(): void;
	/** The room was archived or deleted for good: every page is told, the room lock is given up at once, and the host ends. */
	roomGone(how: "archived" | "deleted"): void;
	/** A delete is about to take the room: the lock is given up at once and the host ends; the pages are told the room was deleted only when the delete says it landed. */
	deleteBegins(): (landed: boolean) => void;
	/** The stored pending transfers of the host's conversation changed (its writers, persistent-agent-threads.ts): every page takes this queue as its own. */
	pendingTransfersChanged(blocks: readonly string[]): void;
	/** Lines about changes to the room were written into the host's conversation (room-change-line.ts): every page shows them, in its reader's words, right after the item `after` names, or at the end without it. */
	roomChangeLines(lines: readonly ThreadItem[], after?: string): void;
	/** The room's memory changed (memory-changed-frame.ts): every page that may read it is told to read it again. */
	memoryChanged(): void;
	/**
	 * Someone may no longer use the room: the waiting messages of everyone who may not become their held messages, and
	 * every page is shown the line without them, before it returns; their messages to the running answer follow. Throws
	 * when the line's hold failed: the line hides them, and the next settle tries again.
	 */
	holdWordsAway(): void;
	/** Whether an open page on the room passes the test. */
	hasPage(test: (page: RoomPage) => boolean): boolean;
};

// The rooms' hosts, by room id, on a shared server only: a page that opens a
// room with a host joins it. Registered in the same tick as the room lock is
// taken, removed in the same tick as its room socket ends (its last page left
// with no page joining, or it was closed and its pages left).
const roomHosts = new Map<string, RoomHost>();

/** The room's host when this lock is the host's own: a web lock this process took for a room with a host, on a shared server. */
function hostHoldingRoom(roomId: string, lock: { surface?: string; pid?: number } | null | undefined): RoomHost | undefined {
	if (!lock || !isSharedServer() || lock.surface !== "web" || lock.pid !== process.pid) return undefined;
	return roomHosts.get(roomId);
}

// --- Consults kept for their asker -------------------------------------------

/** Why a consult ended before its answer, with the words and the code its card is shown. */
type ConsultRefusal = { readonly code: string; readonly message: string };

/** One earlier exchange of a stacked consult, as its card holds it. */
type ConsultCardExchange = {
	readonly question: string;
	readonly answer: string;
	readonly l1bFingerprint: { readonly algorithm: string; readonly value: string } | null;
	readonly generatedAt: string | null;
	readonly asOfCheckpointAt: string | null;
	readonly requestedAt: string | null;
};

/** What the asker's card shows besides the answer (readConsultCard): shown again when they come back. */
type ConsultCard = { readonly requestedAt: string | null; readonly asOfCheckpointAt: string | null; readonly exchanges: readonly ConsultCardExchange[] };

/** Where a consult is: answering, or ended with what its card shows (`end`: the consult_end frame's fields). */
type ConsultOutcome =
	| { readonly phase: "streaming" }
	| { readonly phase: "done"; readonly end: Readonly<Record<string, unknown>> }
	| { readonly phase: "stopped" | "failed"; readonly message: string; readonly code?: string };

/**
 * A consult room A's person asked another room, kept on the server from its
 * start until they dismiss or add it, so it runs on when they leave and its
 * card is there when they open the same conversation again. Room B's words
 * stay in this record, in memory only, and reach only the asker's pages.
 */
type HeldConsult = {
	readonly roomId: string;
	readonly conversationId: string;
	/** Whose it is on a shared server, as askerOf names them; none where one person uses the server. */
	readonly asker: Asker | undefined;
	readonly consultId: string;
	readonly targetRoomId: string;
	readonly question: string;
	readonly card: ConsultCard;
	/** The consulted room's name and the model, once it started. */
	started: { readonly targetDisplayName: string; readonly model: PersistentAgentModelLock } | null;
	/** The answer so far, while it streams. */
	text: string;
	/** Several rooms asked at once: their answers so far, and how they compare (round-table.ts). */
	table?: RoundTable;
	outcome: ConsultOutcome;
	readonly abort: AbortController;
	/** Why it ended before its answer: its asker's Stop, or a refusal (their access ended, its time limit, the record dropped). */
	stoppedBy: "you" | ConsultRefusal | null;
	/** Set when the chat sent along held what learning keeps out (chatHeldKeptOut): its answer is to join kept out too. */
	readKeptOut?: true;
	/** Asked with Memory off: a page coming back is told, so its Ask again goes so too. */
	readonly askedOff?: true;
};

// A date as a page sends it.
const CONSULT_CARD_FIELD_MAX_CHARS = 128;

/**
 * The card a consult is held with: its times as the page sent them, and its earlier exchanges from the consult its
 * asker held here before (`before`), never from the page. A follow-up is asked only from a card the server holds (the
 * page drops one it no longer holds), so the answers come whole from what the server sent, and a page can put no text
 * here. One that finished adds its own exchange to its earlier ones; one that failed or was stopped, asked again,
 * keeps its earlier ones; a new question (the page sent none), another room or nothing held: none.
 */
function readConsultCard(raw: unknown, before: HeldConsult | undefined, targetRoomId: string): ConsultCard {
	const text = (value: unknown): string | null => (typeof value === "string" && value ? value.slice(0, CONSULT_CARD_FIELD_MAX_CHARS) : null);
	const card = (raw ?? {}) as { requestedAt?: unknown; asOfCheckpointAt?: unknown; exchanges?: unknown };
	return { requestedAt: text(card.requestedAt), asOfCheckpointAt: text(card.asOfCheckpointAt), exchanges: Array.isArray(card.exchanges) && card.exchanges.length > 0 ? earlierExchanges(before, targetRoomId) : [] };
}

function earlierExchanges(before: HeldConsult | undefined, targetRoomId: string): readonly ConsultCardExchange[] {
	if (!before || before.targetRoomId !== targetRoomId || before.outcome.phase === "streaming") return [];
	if (before.outcome.phase !== "done") return before.card.exchanges;
	const { end } = before.outcome;
	const fingerprint = end.l1bFingerprint as { algorithm?: unknown; value?: unknown } | undefined;
	// No more than a stack takes, whatever the page says it re-feeds.
	return [
		...before.card.exchanges.slice(-(CONSULT_MAX_STACK_EXCHANGES - 1)),
		{
			question: before.question,
			answer: String(end.text ?? ""),
			l1bFingerprint: typeof fingerprint?.algorithm === "string" && typeof fingerprint.value === "string" ? { algorithm: fingerprint.algorithm, value: fingerprint.value } : null,
			generatedAt: typeof end.generatedAt === "string" ? end.generatedAt : null,
			asOfCheckpointAt: before.card.asOfCheckpointAt,
			requestedAt: before.card.requestedAt,
		},
	];
}

/** The card as a page coming back is shown it, in its ready frame. */
function consultSnapshot(consult: HeldConsult): Record<string, unknown> {
	const { outcome } = consult;
	return {
		consultId: consult.consultId,
		targetRoomId: consult.targetRoomId,
		question: consult.question,
		...(consult.askedOff ? { askedOff: true } : {}),
		...consult.card,
		...(consult.started ? { targetDisplayName: consult.started.targetDisplayName, model: consult.started.model } : {}),
		text: consult.text,
		...(consult.table ? { table: consult.table } : {}),
		phase: outcome.phase,
		...(outcome.phase === "done" ? { end: outcome.end } : outcome.phase === "streaming" ? {} : { error: { message: outcome.message, ...(outcome.code ? { code: outcome.code } : {}) } }),
	};
}

// The consults this process holds, each until its asker dismisses or adds it,
// or until what it belongs to ends (dropConsult). A restart forgets them.
const heldConsults = new Set<HeldConsult>();

/** Who sees a held consult's frames on a room's live connection: whose consult each is. */
type ConsultWatcher = { readonly roomId: string; readonly conversationId: string; readonly send: (consult: HeldConsult, frame: string) => void };
const consultWatchers = new Set<ConsultWatcher>();

const sameAsker = (a: Asker | undefined, b: Asker | undefined): boolean =>
	a === undefined || b === undefined ? a === b : a.kind === "person" && b.kind === "person" ? a.who.person === b.who.person && a.who.space === b.who.space : a.kind === "page" && b.kind === "page" && a.page === b.page;

/** Whether this page is shown the consult: any page where one person uses the server, else a page of its asker (answersFor). */
function consultShownTo(consult: HeldConsult, page: RoomPage | undefined): boolean {
	if (consult.asker === undefined) return page === undefined;
	return page !== undefined && answersFor(page, consult.asker);
}

/** The consult this asker holds in the room's conversation, running or ended. */
function heldConsultOf(roomId: string, conversationId: string, asker: Asker | undefined): HeldConsult | undefined {
	return [...heldConsults].find((consult) => consult.roomId === roomId && consult.conversationId === conversationId && sameAsker(consult.asker, asker));
}

/** The consult this page is shown in the room's conversation, for its ready frame. */
function consultShownOn(roomId: string, conversationId: string, page: RoomPage | undefined): HeldConsult | undefined {
	return [...heldConsults].find((consult) => consult.roomId === roomId && consult.conversationId === conversationId && consultShownTo(consult, page));
}

/** Whether a consult asked from this room is still answering: a due schedule waits for it. */
function consultRunningIn(roomId: string): boolean {
	return [...heldConsults].some((consult) => consult.roomId === roomId && consult.outcome.phase === "streaming");
}

/** Keeps a consult for its asker; one they held there before, ended, goes. */
function holdConsult(consult: HeldConsult): void {
	const before = heldConsultOf(consult.roomId, consult.conversationId, consult.asker);
	if (before) heldConsults.delete(before);
	heldConsults.add(consult);
}

/** Sends a consult's frame to its asker's pages on the room's live connection, if one is open. */
function sendConsultFrame(consult: HeldConsult, frame: Record<string, unknown>): void {
	const text = JSON.stringify(frame);
	for (const watcher of consultWatchers) {
		if (watcher.roomId === consult.roomId && watcher.conversationId === consult.conversationId) watcher.send(consult, text);
	}
}

/** A room's live connection takes its conversation's consult frames until the returned call; `send` filters them by consultShownTo. */
function watchConsults(roomId: string, conversationId: string, send: (consult: HeldConsult, frame: string) => void): () => void {
	const watcher: ConsultWatcher = { roomId, conversationId, send };
	consultWatchers.add(watcher);
	return () => consultWatchers.delete(watcher);
}

interface LandingWatcher { readonly roomId: string; readonly conversationId: string; readonly connectionId: string; readonly landed: () => void; readonly takesMessages: (now: boolean) => void; readonly answeringBeside: (answer: RunningBeside | null) => void; readonly deleted: (removedFrom: Readonly<Record<string, readonly string[]>>) => void; readonly filesChanged: () => void; readonly renamed: () => void; readonly heldChanged: () => void }
const landingWatchers = new Set<LandingWatcher>();

/** A window's connection hears, until the returned call, of its conversation: another connection's answer landed, when a message can't go (a shortening runs), and what a delete took. */
function watchLandings(watcher: LandingWatcher): () => void {
	landingWatchers.add(watcher);
	return () => landingWatchers.delete(watcher);
}

/** An answer that runs on one of the person's screens: its connection, whether that is a paired device's, and the way to take it over (PersistentRoomLiveSession). */
export interface RunningBeside {
	readonly connectionId: string;
	/** Where it shows now: another window may have taken it over since it began. */
	readonly onPhone: () => boolean;
	readonly session: PersistentRoomLiveSession;
	/** The person's messages that wait in it. */
	readonly queued: () => Array<{ id: string; text: string }>;
	/** It was stopped and only winds down: no window waits for it as for a running one. */
	readonly stopping: () => boolean;
	/** The person's Stop, pressed on another of their windows. */
	readonly stop: () => void;
}
const runningBeside = new Map<string, RunningBeside>();

/** An answer began on this connection, or (null) ended: the conversation's other windows go along with it and keep what is written there. */
export function tellAnswering(roomId: string, conversationId: string, connectionId: string, answer: Omit<RunningBeside, "connectionId"> | null): void {
	const key = `${roomId}\n${conversationId}`;
	const running = answer && { connectionId, ...answer };
	if (running) runningBeside.set(key, running);
	else if (runningBeside.get(key)?.connectionId === connectionId) runningBeside.delete(key);
	else return;
	for (const watcher of landingWatchers) if (watcher.roomId === roomId && watcher.conversationId === conversationId && watcher.connectionId !== connectionId) watcher.answeringBeside(running);
}

/** The ids of the messages that wait in the conversation's running answer, whichever connection it began on: one that came back sees them too. */
export function waitingInAnswer(roomId: string, conversationId: string): string[] {
	return runningBeside.get(`${roomId}\n${conversationId}`)?.queued().map(({ id }) => id) ?? [];
}

/** What waits in this connection's running answer changed: the conversation's other windows list it as it is now. */
export function tellQueuedBeside(roomId: string, conversationId: string, connectionId: string): void {
	const running = runningBeside.get(`${roomId}\n${conversationId}`);
	if (running?.connectionId !== connectionId) return;
	for (const watcher of landingWatchers) if (watcher.roomId === roomId && watcher.conversationId === conversationId && watcher.connectionId !== connectionId) watcher.answeringBeside(running);
}

/** A message of the conversation is held, sent on or removed on this connection: the other windows list what is held now. */
export function tellHeldBeside(roomId: string, conversationId: string, connectionId: string): void {
	for (const watcher of landingWatchers) if (watcher.roomId === roomId && watcher.conversationId === conversationId && watcher.connectionId !== connectionId) watcher.heldChanged();
}

/** The answer on another window, as a page is told of it: named where it is plain which of the person's screens it is. */
export function besideShown(answer: RunningBeside | null, readerOnPhone: boolean): { screen: "window" | "phone" | "computer"; queued: Array<{ id: string; text: string }> } | null {
	if (!answer || answer.stopping()) return null;
	const onPhone = answer.onPhone();
	return { screen: onPhone === readerOnPhone ? "window" : onPhone ? "phone" : "computer", queued: answer.queued() };
}

/** What a page is told as another one takes its room (`onPhone`: a paired device's), named where it is plain which of the person's screens that is. */
export function displacedFrame(onPhone: boolean, readerOnPhone: boolean): Record<string, unknown> {
	const to = isSharedServer() || onPhone === readerOnPhone ? undefined : onPhone ? "phone" : "computer";
	return { type: "error", code: "room_displaced", ...(to ? { to } : {}), message: `This room is now open ${to ? `on your ${to}` : "in another window"}.` };
}

/** The answer that runs on another of the conversation's windows as this one opens. */
export function answeringBeside(roomId: string, conversationId: string): RunningBeside | null {
	return runningBeside.get(`${roomId}\n${conversationId}`) ?? null;
}

/** An answer has landed: the windows of its conversation that did not show it as it ran (`shownOn`) show it now. */
function tellLanded(roomId: string, conversationId: string, shownOn: readonly string[]): void {
	for (const watcher of landingWatchers) if (watcher.roomId === roomId && watcher.conversationId === conversationId && !shownOn.includes(watcher.connectionId)) watcher.landed();
}

/** What a delete took, by the conversation that held it: each window of the conversation, the one that asked too, takes it off its screen. */
function tellDeleted(roomId: string, conversationId: string, removedFrom: Readonly<Record<string, readonly string[]>>): void {
	for (const watcher of landingWatchers) if (watcher.roomId === roomId && watcher.conversationId === conversationId) watcher.deleted(removedFrom);
}

/** The room's Files changed by a page's own press: every window of the room lists them again, whichever screen the press was on. */
export function tellFilesChanged(roomId: string): void {
	for (const watcher of landingWatchers) if (watcher.roomId === roomId) watcher.filesChanged();
}

/** The room's AI gave it another name: every window of the room reads its name and door again, and its Files, whose folder went along. */
export function tellRoomRenamed(roomId: string): void {
	for (const watcher of landingWatchers) if (watcher.roomId === roomId) watcher.renamed();
}

/** Whether the conversation takes messages now: each of its windows hears. */
function tellTakesMessages(roomId: string, conversationId: string, now: boolean): void {
	for (const watcher of landingWatchers) if (watcher.roomId === roomId && watcher.conversationId === conversationId) watcher.takesMessages(now);
}

/** The consult is no longer kept: one still answering stops, with the refusal its open card is shown; a late answer is ignored. */
function dropConsult(consult: HeldConsult, refusal: ConsultRefusal | "you" = CONSULT_DROPPED): void {
	heldConsults.delete(consult);
	if (consult.outcome.phase !== "streaming") return;
	consult.stoppedBy ??= refusal;
	consult.abort.abort();
}

/** The line an open card shows when what the consult belonged to ended under it: its conversation, or one of its rooms. */
const CONSULT_DROPPED: ConsultRefusal = Object.freeze({ code: "consult_dropped", message: "The consult was cancelled." });

/** The line a consult cut by an unwatched answer's limits ends with (DETACHED_TURN_SILENCE_MS, DETACHED_TURN_LIMIT_MS). */
const CONSULT_TOO_LONG: ConsultRefusal = Object.freeze({ code: "consult_time_limit", message: "This answer took too long and was stopped. Ask again." });

/** Drops every consult held in the room on a conversation other than this one (none: every one), as the room's conversation moves on. */
function dropConsultsLeftBehind(roomId: string, conversationId: string | null): void {
	for (const consult of [...heldConsults]) if (consult.roomId === roomId && consult.conversationId !== conversationId) dropConsult(consult);
}

/** Drops every consult held in this conversation: it was forgotten. */
function dropConsultsOfConversation(roomId: string, conversationId: string): void {
	for (const consult of [...heldConsults]) if (consult.roomId === roomId && consult.conversationId === conversationId) dropConsult(consult);
}

/** Drops every consult asked from this room or of it: it was archived or deleted. */
function dropConsultsOfRoom(roomId: string): void {
	for (const consult of [...heldConsults]) if (consultTouches(consult, roomId)) dropConsult(consult);
}

const consultTouches = (consult: HeldConsult, roomId: string): boolean => consult.roomId === roomId || askedRoomsOf(consult.targetRoomId).includes(roomId);

type ConsultHolder = { readonly person: string; readonly space: string };

function heldBy(consult: HeldConsult, by: ConsultHolder): boolean {
	return consult.asker?.kind === "person" && consult.asker.who.person === by.person && consult.asker.who.space === by.space;
}

/** Ends and drops every consult this person asked from this room or of it, each with the refusal: their access to it has ended. */
function endConsultsOf(roomId: string, by: ConsultHolder, refusal: ConsultRefusal): void {
	for (const consult of [...heldConsults]) if (consultTouches(consult, roomId) && heldBy(consult, by)) dropConsult(consult, refusal);
}

/** Ends and drops every consult this person holds, in every room, running or ended: they were switched off. */
function endConsultsOfPerson(by: ConsultHolder, refusal: ConsultRefusal): void {
	for (const consult of [...heldConsults]) if (heldBy(consult, by)) dropConsult(consult, refusal);
}

/** The people who hold a consult, running or ended, once each: a check of who was switched off reads them with no page open. */
function consultHolders(): ConsultHolder[] {
	const holders = new Map<string, ConsultHolder>();
	for (const consult of heldConsults) if (consult.asker?.kind === "person") holders.set(JSON.stringify([consult.asker.who.space, consult.asker.who.person]), { person: consult.asker.who.person, space: consult.asker.who.space });
	return [...holders.values()];
}

/**
 * Someone's access to the room ended (removed, left, or switched off): the waiting messages of everyone who may not use
 * it now become their held messages, through its host, or on disk in the room's conversation when it has none, a
 * message claimed for a start a cut left included; their messages to a running answer too, whoever holds it. The line's
 * part is done when this returns. A hold that fails leaves them where no page is shown them, and the next settle holds
 * them (room-held-words.ts); it then throws.
 */
function holdWordsAwayIn(roomId: string): void {
	// A private conversation is its one person's: nothing there is held away from them; their losing the room ends it.
	if (isLinkedRoomId(roomId)) return;
	runningQuestions.get(roomId)?.accountLooked?.();
	void detachedCookingTurnHandles.get(roomId)?.holdSteersAway();
	const host = roomHosts.get(roomId);
	if (host) return host.holdWordsAway();
	const conversationId = getPersistentAgentRuntimeState(roomId).activeThreadId;
	if (conversationId) holdWaitingOfThoseAway(roomId, conversationId, true);
}

/** holdWordsAwayIn for every room with a host or a cooking turn in this process: a switch-off reaches every room at once. */
function holdWordsAwayEverywhere(): void {
	for (const roomId of new Set([...roomHosts.keys(), ...detachedCookingTurnHandles.keys()])) {
		try { holdWordsAwayIn(roomId); } catch {}
	}
}

/** Desktop: a phone was unpaired, set to viewing only, or a room hidden from phones: what it sent into a running answer, and no answer took yet, goes nowhere. */
function holdPhoneWordsAway(): void {
	for (const answering of [...persistentRoomLiveSessions.values(), ...detachedCookingTurnHandles.values()]) void answering.holdSteersAway().catch(() => {});
}

/**
 * Stops the room's running answer, with its pages open or after they all
 * left, as a Stop does: for a private conversation whose person lost the
 * room, or whose room was archived or deleted. Nothing for a room with none.
 */
function cutAnswerOf(roomId: string): void {
	roomHosts.get(roomId)?.cutAnswer();
	const cooking = detachedCookingTurnHandles.get(roomId);
	if (cooking && !cooking.settled) void cooking.cut().catch(() => undefined);
}

/**
 * A room's running answer's questions, as its connection holds them: who asked the answer, whether a card waits, the way
 * to end them all once nobody can answer, what it does when a page joins or leaves the room (roomPagesChanged), and,
 * for a scheduled run's answer, the look that declines its account's cards once that person may no longer use the room.
 */
type RoomQuestions = { readonly asker: Asker | undefined; readonly waiting: () => boolean; readonly nobodyCanAnswer: (sentence: string) => void; readonly pagesChanged: () => void; /** The cards that wait, and whether someone who can answer has them on a screen. */ readonly cards?: () => { cards: Array<{ id: string; payload: Record<string, unknown> }>; watched: boolean }; /** What the oldest card asks, for a scheduled run, whose cards are held by their own list (scheduled-run-questions.ts). */ readonly asks?: () => string | undefined; /** The step the answer is at. */ readonly stepNow?: () => StepNow | undefined; readonly accountLooked?: () => void };

// One running answer per room (the room lock, or the room's host), each held from its start to its settle.
const runningQuestions = new Map<string, RoomQuestions>();

// Each page's messages on their way to their turn, by room: a message may have read the chat already, in a session's
// bind, and the room's live handle is only the newest page's. A page that closes stays here while one of its messages
// is still on its way, and goes once none is.
type OnItsWay = { readonly onItsWay: () => boolean; closed: boolean };
const messagesOnTheirWay = new Map<string, Set<OnItsWay>>();

/** Counts a page's messages on their way in its room; the returned call says the page has closed. */
function watchMessagesOnTheirWay(roomId: string, onItsWay: () => boolean): () => void {
	const page: OnItsWay = { onItsWay, closed: false };
	const pages = messagesOnTheirWay.get(roomId) ?? new Set<OnItsWay>();
	messagesOnTheirWay.set(roomId, pages.add(page));
	return () => {
		page.closed = true;
		messageOnItsWayIn(roomId);
	};
}

/** Whether a message of any page of the room, open or closed, is on its way to its turn. */
function messageOnItsWayIn(roomId: string): boolean {
	const pages = messagesOnTheirWay.get(roomId);
	if (!pages) return false;
	let any = false;
	for (const page of pages) {
		if (page.onItsWay()) any = true;
		else if (page.closed) pages.delete(page);
	}
	if (pages.size === 0) messagesOnTheirWay.delete(roomId);
	return any;
}

/** Holds a room's running answer's questions until the returned call lets go of them. */
function trackRoomQuestions(roomId: string, questions: RoomQuestions): () => void {
	runningQuestions.set(roomId, questions);
	return () => {
		if (runningQuestions.get(roomId) === questions) runningQuestions.delete(roomId);
	};
}

/** A page joined the room's host, or left it without ending it: its running answer looks again at who is in. */
function roomPagesChanged(roomId: string): void {
	runningQuestions.get(roomId)?.pagesChanged();
}

/** Whether a page that may answer the asker's questions is open on the room now, the room's host being one of this conversation. */
function askerInRoom(roomId: string, conversationId: string, asker: Asker): boolean {
	const host = roomHosts.get(roomId);
	return host !== undefined && host.conversationId === conversationId && host.hasPage((page) => answersFor(page, asker));
}

/**
 * Whether a card of the room's running answer waits for this request's person
 * now: the person whose message started it; for a schedule's run, anyone but a
 * member, as its Stop; on the desktop, whoever opens the room. Never a member
 * beside the asker, and never anyone for an answer only a page could answer.
 */
function waitsForAnswerOf(roomId: string, req: FastifyRequest): boolean {
	const running = runningQuestions.get(roomId);
	if (!running?.waiting()) return false;
	const { asker } = running;
	if (asker?.kind === "page") return false;
	if (!asker) return roomRoleOf(req, roomId) !== "member";
	const who = pagePerson(req);
	return who !== undefined && who.person === asker.who.person && who.space === asker.who.space;
}

/** What the oldest open card of the room's running answer asks, in the card's own title, a mail's with who it goes to: only for a person `waitsForAnswerOf` says it waits for. */
function questionAskedOf(roomId: string): string | undefined {
	return runningQuestions.get(roomId)?.asks?.() ?? questionAskedIn(openCardsOf(roomId).cards[0]?.payload);
}

/** The step the room's running answer is at, none while it writes. */
const stepNowOf = (roomId: string): StepNow | undefined => runningQuestions.get(roomId)?.stepNow?.();

/** Whether a card of the room's running answer waits now, whoever may answer it: a scheduled run through the room's host is set aside while one does. */
function cardWaitsIn(roomId: string): boolean {
	return runningQuestions.get(roomId)?.waiting() === true;
}

/** The cards of the room's running answer that wait now, for the person's phone (phone/phone-notices.ts). */
function openCardsOf(roomId: string): ReturnType<NonNullable<RoomQuestions["cards"]>> {
	return runningQuestions.get(roomId)?.cards?.() ?? { cards: [], watched: false };
}

/** What the model is told of its questions once the person who asked for the answer lost the room. */
const ASKER_LOST_ROOM_SENTENCE = "The person who asked for this answer can no longer use this room, so nobody can answer its questions. Finish without them; leave undone anything that needs approval, and say so in your answer.";

/** Declines every question of the room's running answer when this person asked for it: they lost the room, and nobody else may answer them. */
function endQuestionsOf(roomId: string, by: { readonly person: string; readonly space: string }): void {
	const running = runningQuestions.get(roomId);
	if (running?.asker?.kind !== "person" || running.asker.who.person !== by.person || running.asker.who.space !== by.space) return;
	running.nobodyCanAnswer(ASKER_LOST_ROOM_SENTENCE);
}

/** On the desktop, every open page of a room, an older window's too, though only the newest is the room's live session. */
const openPagesOfRooms = new Map<string, Set<PersistentRoomLiveSession>>();

/** A page hears every delete of its room's conversations until the returned stop. */
function hearConversationDeleted(roomId: string, page: PersistentRoomLiveSession): () => void {
	const pages = openPagesOfRooms.get(roomId) ?? new Set();
	openPagesOfRooms.set(roomId, pages.add(page));
	return () => {
		pages.delete(page);
		if (pages.size === 0 && openPagesOfRooms.get(roomId) === pages) openPagesOfRooms.delete(roomId);
	};
}

/**
 * The pages a delete of the conversation, or a line put into it, reaches: the room's live session while it is still the
 * room's, and every other page open on that conversation, an older window's that may be the one answering included, each once.
 */
function pagesOnConversation(roomId: string, conversationId: string, live: PersistentRoomLiveSession | undefined): PersistentRoomLiveSession[] {
	const pages = new Set([...(openPagesOfRooms.get(roomId) ?? [])].filter((page) => page.conversationId === conversationId));
	if (live && persistentRoomLiveSessions.get(roomId) === live) pages.add(live);
	return [...pages];
}

/** The rooms live in this process now: with a host, or an answer cooking with nobody there. */
function liveRoomIds(): string[] {
	return [...new Set([...roomHosts.keys(), ...[...detachedCookingTurnHandles].filter(([, handle]) => !handle.settled).map(([roomId]) => roomId)])];
}

export { messageOnItsWayIn, watchMessagesOnTheirWay, askerInRoom, sameAsker, cardStandFor, cardWaitsIn, openCardsOf, cutAnswerOf, notYoursFrame, endQuestionsOf, roomPagesChanged, trackRoomQuestions, waitsForAnswerOf, questionAskedOf, stepNowOf, liveRoomIds, answersFor, answersLast, askedByOf, askerOf, authorOfPerson, CONSULT_TOO_LONG, consultRunningIn, consultShownOn, consultShownTo, consultHolders, consultSnapshot, dropConsult, dropConsultsLeftBehind, dropConsultsOfConversation, dropConsultsOfRoom, endConsultsOf, endConsultsOfPerson, heldConsultOf, heldIsTheirs, heldShownTo, holdConsult, itemsShownTo, OWNER_AND_EDITORS, pagePerson, questionFor, readConsultCard, sendConsultFrame, sendersFrame, watchConsults, watchLandings, tellDeleted, tellLanded, tellTakesMessages, ROOM_HOST_ENDED, DETACHED_TURN_LIMIT_MS, DETACHED_TURN_SILENCE_MS, REATTACH_REPLAY_CAP_BYTES, SWITCH_WHILE_ANSWERING_MESSAGE, TEST_INTROSPECTION_ENABLED, createRoomSocket, detachedCookingRooms, detachedCookingTurnHandles, hostHoldingRoom, persistentRoomLiveSessions, reattachBufferProbe, roomHosts, roomQuietSpell, shortenRoomQuietSpellForSmoke, begunInLineOf, holdPhoneWordsAway, holdWordsAwayEverywhere, holdWordsAwayIn, lineShownTo, hearConversationDeleted, pagesOnConversation };
export type { Asker, ConsultRefusal, HeldConsult, RoomPerson, DetachedCookingTurnHandle, PageFrame, PersistentRoomLiveSession, PickShortening, RoomHost, RoomPage, RoomSocket, ScheduledAnswer, ScheduledAsk, ShownLineEntry, TurnRecord, WaitingMessage };
