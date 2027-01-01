import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { LineDraft } from "./components/Message";
import { releaseStaged, type StagedAttachment } from "./composer-staging";
import { boxWithHandBack, bubbleIdOf, consultOf, heldFromPage, keptChanges, keptIds, lineRefusalWords, readLineMessages, readMessageIds, offWins, readMessageList, reduceOutgoing, type BoxDraft, type Consult, type LineMessage, type ListedMessage, type OutgoingAction, type OutgoingMessage } from "./outgoing-messages";
import { boxQuotes, joinQuotes, keepQuotes, quotesField, quotesGoWith, quotesOf } from "./reply-box";
import { nid, type PersistentChatConfig } from "./room-thread-items";
import type { KeptSend } from "./composer-drafts";
import { noConnectionNow, sendsWaitNow } from "./phone/connection";
import { mayBeOnSharedServer } from "./remote-client-context";
import type { LeftWords } from "./phone/send-left";
import type { ChatItem } from "./types";

/**
 * The one owner of a person's unsent words on the page: the messages sent while the room answers, the held and not-sent
 * ones, the room's waiting line as this page last heard it, and the sends and edits this page made until the server
 * names them. Words that left the box never go back into it by themselves: a message the server did not take is a
 * not-sent message, held by the server where it can be, and only the person's own Edit puts words in the box.
 * outgoing-messages.ts is its pure part. App.tsx calls it once and hands it what stays the page's (`host`).
 */
export interface UnsentWordsHost {
	/** The room's live connection. */
	readonly ws: MutableRefObject<WebSocket | null>;
	/** The room and conversation the page shows. */
	readonly chat: MutableRefObject<PersistentChatConfig>;
	/** The message box: what it holds now, and the person's Edit putting words in it. */
	readonly box: { readonly read: () => BoxDraft; readonly set: (box: BoxDraft) => void };
	/** The line above the box that says why a change could not be made. */
	readonly notice: Dispatch<SetStateAction<{ key: number; words: string } | null>>;
	/** The conversation's pending transfers a message took. */
	readonly takePendingTransfers: (pending: readonly string[]) => void;
	/** The rooms a consult may ask, by id, with their names. */
	readonly otherRooms: () => Map<string, string>;
	/**
	 * The conversation's items as the page shows them; one taken off the page (`drop`), and messages taken out of the
	 * conversation as not sent, named removed so no save brings them back (`handBack`).
	 */
	readonly items: { readonly read: () => ChatItem[]; readonly drop: (id: string) => void; readonly handBack: (ids: readonly string[]) => void };
	/** A conversation of the room, as the server holds it. */
	readonly fetchThread: (room: string, conversation: string) => Promise<{ items?: unknown[]; closedReason?: string }>;
	/** Whether the page shows Memory off now: words the person typed that never left go with it as it shows. */
	readonly memoryShownOff: { readonly current: boolean };
	/** The room's own task has it: this connection is about to end, and what waits stays on this page. */
	onTask: () => boolean;
}

// New words this page sent for its own waiting messages, by id, until the line shows them or the server refuses them.
// A line without the message confirms nothing: its answer may have started, and the refusal follows. Kept with their
// room and conversation, so a ready of that conversation alone settles them (an edit lost with the connection goes again).
// `settling`: the room moved on and the conversation the edit went to is being read (settleMovedLineEdits); it stays
// here meanwhile, so Forget's clear takes it as it takes the rest.
// `memoryOff`: the edit's words were sent with Memory off.
type LineEdit = { text: string; room: string; conversation: string; settling?: true; memoryOff: boolean };

/**
 * A message this page sent, by its id, until the server names it: a turn begun for it, the line holding it, a held list
 * or a ready's `taken` (a bubble the page saved proves nothing). One no list names is not sent: it stays here, shown in
 * its room, until a held list names it, the person removes it, or Forget takes its room; the server is asked to hold it
 * at each new connection. Kept with the room and conversation it went to, across room changes.
 * `staged`: its files' previews, let go once the server takes it or it is not sent (its files stay in the room's
 * Attachments, named in `files`). `transfers`: the conversation's pending transfers a line send carries, the line's once
 * it takes the message. `settling`: the room moved on and the conversation it went to is being read (settleMovedSends).
 * `memoryOff`: sent with Memory off, so its not-sent copy is too.
 * `queued`: it waited on this page for the answer as the person left the room. The room's next ready puts it back in the
 * queue, from where it goes by itself as it was promised to, unless the server has it by then.
 * `kept`: a page now gone sent it (sendsBack).
 * `inPlaceOf`: the held messages it was sent in place of. While the room still holds one, the room never took it, and
 * its words wait there.
 */
type PendingSend = { queued?: true; kept?: true; text: string; files: string[]; staged: StagedAttachment[]; transfers: string[]; room: string; conversation: string; state: "sending" | "notSent"; line?: true; settling?: true; early?: WebSocket; memoryOff: boolean; inPlaceOf?: readonly string[] };

/** A message the server did not take, as the page shows it: its words, the names of its files, and Memory off. */
export type NotSent = { id: string; text: string; files?: readonly string[]; memoryOff: boolean };

export function useUnsentWords(host: UnsentWordsHost) {
	const { ws: wsRef, chat: persistentChatRef, otherRooms, takePendingTransfers } = host;
	// Messages sent while the room answers, held and not sent, until the room has them (outgoing-messages.ts). The ref is what the send and frame paths read.
	const [outgoing, setOutgoing] = useState<OutgoingMessage[]>([]);
	const outgoingRef = useRef<OutgoingMessage[]>(outgoing);
	// Edits on a message the running answer holds, by id, with its text, until the server answers; a new connection's ready says which it took out.
	const editsAskedRef = useRef(new Map<string, string>());
	// The room's waiting line on a shared server, as the server last showed it to this page; the ref is what the send path reads.
	const [line, setLine] = useState<LineMessage[]>([]);
	const lineRef = useRef<LineMessage[]>(line);
	const lineEditsRef = useRef(new Map<string, LineEdit>());
	const pendingRef = useRef(new Map<string, PendingSend>());
	const [, drawLeft] = useState(0);
	// Messages the server has named in a held list: it keeps those, and what becomes of them is its word, not this page's.
	const heldThereRef = useRef(new Set<string>());
	// What waits here that this page asked the server to hold, and not to let go since. One it couldn't tell of without a
	// connection is not among them: sent on as if it stood for a held copy, the server, which has none, would take it for
	// sent from another window, and nobody would have it.
	const askedToHoldRef = useRef(new Set<string>());
	// Held messages this page sent on in place of (`sendsOn`): they stand in the conversation already, while the room lets
	// them go one by one and lists the rest each time. None of them is drawn a second time as waiting.
	const sentInPlaceRef = useRef(new Set<string>());
	const lastHeldRef = useRef<ListedMessage[]>([]);
	// Connections whose first ready came: a send that left on one before it was written after that ready, never before it.
	const readySocketsRef = useRef(new WeakSet<WebSocket>());
	// On a shared server, how many times each room was forgotten, as this page last heard it on a ready: a ready with
	// another count means a Forget ran while this page was away, and the room's lost sends died with it.
	const roomForgetsRef = useRef(new Map<string, number>());
	// This person's own messages the line has shown, until their turn starts: the view follows each as their send then,
	// though the line no longer holds it by the time its turn's first frame comes.
	const ownLineIdsRef = useRef(new Set<string>());
	// The words in the open editor of one of this page's own waiting messages: a not-sent message if its answer starts first.
	const lineDraftRef = useRef<LineDraft | null>(null);
	// The held message whose words the person's Edit put in the box, with its room and conversation: the box's Send
	// replaces it (`replacesHeld`), and it stays held until then. Clearing the box, or leaving, ends it.
	const [editingHeld, setEditingHeld] = useState<{ id: string; room: string; conversation: string } | null>(null);
	const editingHeldRef = useRef(editingHeld);

	function showLine(next: LineMessage[]): void {
		lineRef.current = next;
		setLine(next);
		const draft = lineDraftRef.current;
		const drafted = draft ? next.find((message) => message.id === draft.id) : undefined;
		if (draft && (!drafted || drafted.sender.is !== "you" || drafted.started)) {
			lineDraftRef.current = null;
			if (draft.text.trim() && draft.text.trim() !== draft.was.trim()) notSentWords(draft.text.trim(), drafted?.started === true, host.memoryShownOff.current);
		}
		for (const message of next) if (message.sender.is === "you") ownLineIdsRef.current.add(message.id);
		for (const [id, edit] of lineEditsRef.current) {
			const entry = next.find((message) => message.id === id);
			if (entry?.text === edit.text) lineEditsRef.current.delete(id);
		}
	}
	// `keptOnServer`: held messages this page sends on under their own ids, which the server takes off its list itself.
	function dispatchOutgoing(action: OutgoingAction, keptOnServer: readonly string[] = []): void {
		for (const id of keptOnServer) sentInPlaceRef.current.add(id);
		const before = outgoingRef.current;
		const next = reduceOutgoing(before, action);
		outgoingRef.current = next;
		setOutgoing(next);
		// A not-sent message sent on or removed is no longer this page's to show.
		// Nor is one that waited for the room, once the person took it back.
		if (action.type === "gone") for (const id of action.ids) if (pendingRef.current.get(id)?.state === "notSent" || pendingRef.current.get(id)?.queued) pendingRef.current.delete(id);
		// Taken into the answer, its held copy went with that.
		if (action.type === "waiting" && next.some((message) => message.id === action.id && message.state === "waiting")) askedToHoldRef.current.delete(action.id);
		// The server keeps what only this page has, so a reload or a closed window loses none; another conversation's stay with it.
		// The server's own held list is never sent back as this page's change: a list still on its way would undo it.
		const ws = wsRef.current;
		// Told without a connection it would arrive once that is back, and hold a message that goes out by then: the next ready says it.
		if (action.type === "clear" || action.type === "heldAre" || !ws || ws.readyState !== WebSocket.OPEN || noConnectionNow() || host.onTask()) return;
		const { hold, drop } = keptChanges(before, next);
		for (const message of hold) askedToHoldRef.current.add(message.id);
		for (const id of drop) askedToHoldRef.current.delete(id);
		// An edit of a held message is held in its place: the room keeps the new words and lets the old go in one write, so
		// a cut between the two never leaves neither.
		const inPlaceOf = action.type === "add" && action.replaces && hold.length === 1 && drop.includes(action.replaces) ? action.replaces : undefined;
		if (hold.length) ws.send(JSON.stringify({ type: "hold", messages: hold.map((message) => ({ ...message, ...quotesField(message.id) })), ...(inPlaceOf ? { replacesHeld: inPlaceOf } : {}) }));
		// One that goes to the answer now is not removed: named as sent under its own id, it still counts as this page's until the room has it.
		for (const id of drop) if (!keptOnServer.includes(id) && id !== inPlaceOf) ws.send(JSON.stringify({ type: "held_drop", id, ...(next.some((message) => message.id === id) ? { as: id } : {}) }));
	}

	/** Of these messages, the ones the server holds a copy of, which a message sent in their place names (`sendsOn`). */
	const heldCopiesOf = (list: readonly OutgoingMessage[], ids: readonly string[]): string[] => keptIds(list, ids).filter((id) => askedToHoldRef.current.has(id));

	/** Where the page is now: the room and conversation a send or a not-sent message belongs to. */
	function here(): { room: string; conversation: string } {
		return { room: persistentChatRef.current?.agentId ?? "", conversation: persistentChatRef.current?.conversationId ?? "" };
	}

	/** A message this page sends now, kept until the server names it (`sendTaken`, a ready) or refuses it (`notSent`). */
	function sending(id: string, send: { text: string; files?: readonly string[]; staged?: StagedAttachment[]; transfers?: readonly string[]; line?: true; memoryOff: boolean; inPlaceOf?: readonly string[] }): void {
		const ws = wsRef.current;
		pendingRef.current.set(id, { text: send.text, files: [...(send.files ?? [])], staged: send.staged ?? [], transfers: [...(send.transfers ?? [])], ...here(), state: "sending", ...(send.line ? { line: true as const } : {}), ...(ws && !readySocketsRef.current.has(ws) ? { early: ws } : {}), memoryOff: send.memoryOff, ...(send.inPlaceOf?.length ? { inPlaceOf: send.inPlaceOf } : {}) });
	}

	/** Whether this message was sent and the server has not named it yet: without a connection it may never have arrived. */
	const onItsWay = (id: string | null | undefined): boolean => !!id && pendingRef.current.get(id)?.state === "sending";

	/**
	 * The person leaves this conversation: what still waits on this page to go is kept until the room opens again. The
	 * server holds each such message once it is told of it, but a phone without a connection couldn't tell it.
	 */
	function keepQueued(room: string, conversation: string): void {
		for (const { id, text, files, state, unlisted, memoryOff } of outgoingRef.current) {
			if (pendingRef.current.has(id) || heldThereRef.current.has(id)) continue;
			// Held by this page alone, the room not saying that it has it: the next ready holds it there.
			if (state === "held" && unlisted) pendingRef.current.set(id, { text, files: [...(files ?? [])], staged: [], transfers: [], room, conversation, state: "notSent", memoryOff });
			if (state !== "routing" && state !== "later" && state !== "next") continue;
			pendingRef.current.set(id, { text, files: [], staged: [], transfers: [], room, conversation, state: "sending", queued: true, memoryOff });
		}
	}

	/** A message for a room whose task runs: it waits on this page alone, as no connection is there to keep it, and goes once the room opens again. */
	function waitForRoom(text: string, memoryOff: boolean, was?: string): void {
		const { room, conversation } = here();
		const id = nid();
		quotesGoWith(id, was === undefined ? { box: true } : { of: [was] });
		dispatchOutgoing({ type: "add", id, text, state: "later", memoryOff });
		keepQueued(room, conversation);
	}

	/** The room can't be opened yet: what waited for it as the person left shows again. */
	function showWaiting(): void {
		const { room, conversation } = here();
		for (const [id, sent] of pendingRef.current) if (sent.queued && sent.room === room && sent.conversation === conversation) dispatchOutgoing({ type: "add", id, text: sent.text, state: "later", memoryOff: sent.memoryOff });
	}

	/**
	 * Written in a room's frame without a connection: it waits as a message queued in the room itself does, and the room's
	 * next ready sends it on.
	 */
	function leaveFor(room: string, conversation: string, text: string, memoryOff: boolean): void {
		pendingRef.current.set(nid(), { text, files: [], staged: [], transfers: [], room, conversation, state: "sending", queued: true, memoryOff });
		drawLeft((count) => count + 1);
	}
	/** What waits on this page for the room to open again, oldest first. */
	const leftFor = (room: string): Array<{ id: string; text: string }> => [...pendingRef.current].flatMap(([id, sent]) => (sent.room === room && sent.queued ? [{ id, text: sent.text }] : []));
	/** The same by room, for the rooms nobody is in once the connection is back (phone/send-left.ts). */
	function leftWords(): Map<string, LeftWords> {
		const left = new Map<string, { conversation: string; messages: Array<{ id: string; text: string; memoryOff: boolean }> }>();
		for (const [id, sent] of pendingRef.current) {
			if (!sent.queued) continue;
			const there = left.get(sent.room) ?? { conversation: sent.conversation, messages: [] };
			if (there.conversation === sent.conversation) there.messages.push({ id, text: sent.text, memoryOff: sent.memoryOff });
			left.set(sent.room, there);
		}
		return left;
	}
	/**
	 * What waits here for a phone's connection and stands nowhere else. One the room has named in a held list comes back
	 * from there, or went from another window: back in the box too, it would be sent twice.
	 */
	const waitsOnlyHere = (): string[] => outgoingRef.current.filter((message) => message.state === "later" && !message.consult && !heldThereRef.current.has(message.id)).map((message) => message.text);
	/** The person takes one of those back, or its room took it: its words, or null when it is gone already. */
	function takeBackLeft(id: string): string | null {
		const sent = pendingRef.current.get(id);
		if (!sent?.queued) return null;
		pendingRef.current.delete(id);
		drawLeft((count) => count + 1);
		return sent.text;
	}

	/**
	 * What the server has not named yet of this page's sends and of what waits here, for the page that comes after it: sent
	 * just before a reload or a closed window, a message may reach no turn, and only this page knows of it. What waits for
	 * a phone's connection comes back in its box (keepUnsentWords). A shared server's computer may be anyone's: none there.
	 */
	function sendsToKeep(): KeptSend[] {
		if (mayBeOnSharedServer()) return [];
		const keep = new Map<string, KeptSend>();
		const { room, conversation } = here();
		const add = (id: string, send: Omit<KeptSend, "id" | "quotes">) => keep.set(id, { id, ...send, quotes: quotesOf(id) });
		for (const [id, sent] of pendingRef.current) if (!sent.queued && !sent.line) add(id, { text: sent.text, files: sent.files, room: sent.room, conversation: sent.conversation, memoryOff: sent.memoryOff, inPlaceOf: sent.inPlaceOf });
		for (const { id, text, files, state, consult, unlisted, memoryOff } of outgoingRef.current) {
			const onlyHere = state === "routing" || state === "next" || (state === "later" && !sendsWaitNow()) || unlisted;
			if (room && onlyHere && !consult && !keep.has(id) && !heldThereRef.current.has(id)) add(id, { text, files: [...(files ?? [])], room, conversation, memoryOff });
		}
		return [...keep.values()];
	}
	/** The sends a page now gone kept: each room's next ready settles its own, as sends lost with a connection. */
	function sendsBack(sends: readonly KeptSend[]): void {
		for (const { id, quotes, ...send } of sends) {
			if (pendingRef.current.has(id)) continue;
			keepQuotes(id, quotes);
			pendingRef.current.set(id, { ...send, staged: [], transfers: [], state: "sending", kept: true });
		}
	}

	/** The server took this message (its turn began, or it says so): the page keeps nothing of it here any more. */
	function sendTaken(id: string | null | undefined): void {
		const sent = id ? pendingRef.current.get(id) : undefined;
		if (!id || !sent || sent.state !== "sending") return;
		pendingRef.current.delete(id);
		releaseStaged(sent.staged);
	}

	/**
	 * Messages the server did not take: each shows as not sent, with Try again, Edit and Remove, and the server is asked to
	 * hold it under its id (a refusal of that leaves it on this page, still not sent). Never back in the box.
	 */
	function notSent(messages: readonly NotSent[]): void {
		// Sent with Memory off, by this page's word or its own send's: its copy is off too.
		const shown = messages.filter((message) => message.text.trim() || message.files?.length).map((message) => ({ ...message, memoryOff: offWins(message, pendingRef.current.get(message.id)) }));
		if (shown.length === 0) return;
		for (const message of shown) {
			const was = pendingRef.current.get(message.id);
			if (was) releaseStaged(was.staged);
			// It shows in the conversation the page shows: a refusal, or a ready of the room it went to.
			pendingRef.current.set(message.id, { text: message.text, files: [...(message.files ?? was?.files ?? [])], staged: [], transfers: [], ...here(), state: "notSent", memoryOff: message.memoryOff });
		}
		dispatchOutgoing({ type: "held", messages: shown.map((message) => ({ id: message.id, text: message.text, notSent: true, ...(message.files?.length ? { files: message.files } : {}), memoryOff: message.memoryOff })), unlisted: true });
	}

	/** Not sent: each bubble leaves the conversation, so no save keeps it as sent, and the server is asked to hold it. */
	function handBackNotSent(lost: readonly NotSent[]): void {
		if (lost.length === 0) return;
		const bubbles = new Set(host.items.read().filter((item) => item.kind === "user").map((item) => item.id));
		const shownHere = lost.filter((message) => bubbles.has(message.id)).map((message) => message.id);
		if (shownHere.length) host.items.handBack(shownHere);
		notSent(lost);
	}

	/**
	 * The room refused to open on this connection: what the page sent on it before its first ready reached no turn (the
	 * server reads a connection's messages only once the room is open), so it is not sent. Whether any was.
	 */
	function earlySendsRefused(ws: WebSocket): boolean {
		const lost: NotSent[] = [];
		for (const [id, sent] of pendingRef.current) if (sent.early === ws && sent.state === "sending") lost.push({ id, text: sent.text, files: sent.files, memoryOff: sent.memoryOff });
		handBackNotSent(lost);
		return lost.length > 0;
	}

	/** The same where the room's own task has it: words alone wait for its end like those written since; one with files is not sent. */
	function earlySendsWait(ws: WebSocket): void {
		const early = [...pendingRef.current].filter(([, sent]) => sent.early === ws && sent.state === "sending" && sent.files.length === 0);
		for (const [id] of early) pendingRef.current.delete(id);
		host.items.handBack(early.map(([id]) => id));
		for (const [id, sent] of early) waitForRoom(sent.text, sent.memoryOff, id);
		earlySendsRefused(ws);
	}

	/** New words for one of this page's own waiting messages that can no longer change it: a not-sent message of their own, with why. */
	function notSentWords(text: string, started: boolean, memoryOff: boolean): void {
		notSent([{ id: nid(), text, memoryOff }]);
		host.notice((was) => ({ key: (was?.key ?? 0) + 1, words: lineRefusalWords(started ? "started" : "gone") }));
	}

	/** The person's Edit on a queued message, or their Stop with the box empty: its words go in the box, above what is typed there, and it leaves the queue. */
	function editIntoBox(messages: ReadonlyArray<{ id: string; text: string; consult?: Consult | null; memoryOff: boolean }>): void {
		const rooms = otherRooms();
		const back = boxWithHandBack(messages.map((message) => ({ id: message.id, text: message.text, consult: consultOf(message, rooms) })), host.box.read());
		const held = messages.filter((message) => back.held.includes(message.id)).map(({ id, text, memoryOff }) => ({ id, text, memoryOff }));
		if (back.taken.length) dispatchOutgoing({ type: "gone", ids: back.taken });
		if (held.length) dispatchOutgoing({ type: "held", messages: held });
		if (back.taken.length) host.box.set({ ...back.box, quotes: joinQuotes(...back.taken.map(quotesOf), boxQuotes()) });
	}

	/** The person's Edit on a held or not-sent message: its words go in the box, above what is typed there, and it stays held until the box's Send replaces it. */
	function editHeld(message: OutgoingMessage): void {
		const back = boxWithHandBack([{ id: message.id, text: message.text, consult: consultOf(message, otherRooms()) }], host.box.read());
		if (!back.taken.length) return;
		const link = { id: message.id, ...here() };
		editingHeldRef.current = link;
		setEditingHeld(link);
		host.box.set({ ...back.box, quotes: joinQuotes(quotesOf(message.id), boxQuotes()) });
	}

	/** The held message the box's Send replaces, if the box still holds its Edit in this conversation. */
	function heldBeingEdited(): string | null {
		const link = editingHeldRef.current;
		const { room, conversation } = here();
		return link && link.room === room && link.conversation === conversation && outgoingRef.current.some((message) => message.id === link.id && message.state === "held") ? link.id : null;
	}

	/** The box was cleared or sent, or the page left the conversation: no held message is being edited any more. */
	function endHeldEdit(): void {
		if (!editingHeldRef.current) return;
		editingHeldRef.current = null;
		setEditingHeld(null);
	}

	/** Stop: what only this page had queued for the answer stays as held messages, which the server keeps; the server holds the ones it has. */
	function holdQueued(): void {
		const queued = outgoingRef.current.filter((message) => message.state === "later" || message.state === "consult" || message.state === "next").map(({ id, text, memoryOff }) => ({ id, text, memoryOff }));
		if (queued.length) dispatchOutgoing({ type: "held", messages: queued, unlisted: true });
	}

	/**
	 * Another window took the room: what only this one had queued waits as
	 * held messages, which the server keeps (dispatchOutgoing). The ones the
	 * running answer holds stay its own: it takes them in the other window.
	 * `unlisted` until the server lists them: told on a connection that closes
	 * at that moment, they would go as removed elsewhere at the next ready.
	 */
	function holdPageOnlyMessages(): void {
		const fromPage = outgoingRef.current.filter((message) => message.state !== "held" && message.state !== "line" && message.state !== "waiting").map(({ id, text, memoryOff }) => ({ id, text, memoryOff }));
		if (fromPage.length) dispatchOutgoing({ type: "held", messages: fromPage, unlisted: true });
	}

	/**
	 * Edit or Remove on a message queued for the answer. What only this page
	 * holds goes at once; one in the running answer's queue goes once the
	 * server took it out (steer_withdrawn), and stays if the room is taking it
	 * in already.
	 */
	function takeBackQueued(message: OutgoingMessage, edit: boolean): void {
		if (message.state === "later" || message.state === "consult") {
			if (edit) editIntoBox([message]);
			else dispatchOutgoing({ type: "gone", ids: [message.id] });
			return;
		}
		const ws = wsRef.current;
		if (message.state !== "waiting" || !ws || ws.readyState !== WebSocket.OPEN) return;
		ws.send(JSON.stringify({ type: "steer_withdraw", id: message.id, edit }));
		if (edit) editsAskedRef.current.set(message.id, message.text);
	}

	/**
	 * The server took a message out of the running answer's queue: it goes, also when a Send now since moved it on. A held
	 * message sent again and taken back to edit is held by the room again (heldChanged): its Edit is that held message's,
	 * so the box's Send replaces it.
	 */
	function steerWithdrawn(id: string, edit: boolean): void {
		const asked = editsAskedRef.current.delete(id);
		const heldAgain = edit && asked ? outgoingRef.current.find((candidate) => candidate.id === id && candidate.state === "held") : undefined;
		if (heldAgain) {
			editHeld(heldAgain);
			return;
		}
		const message = outgoingRef.current.find((candidate) => candidate.id === id && candidate.state !== "held");
		if (!message) return;
		if (edit) editIntoBox([message]);
		else dispatchOutgoing({ type: "gone", ids: [id] });
	}

	/** The room will no longer take in this queued message: no Edit is waiting on it any more. */
	function editNotAsked(id: string): void {
		editsAskedRef.current.delete(id);
	}

	/** New words this page sent for one of its own waiting messages, kept until the line shows them or refuses them. */
	function lineEditSent(id: string, edit: LineEdit): void {
		lineEditsRef.current.set(id, edit);
	}

	/** Whether a refusal that names this id is of a message this page sent to the line before the line took it. */
	function sentToLine(id: string): boolean {
		return pendingRef.current.get(id)?.line === true || outgoingRef.current.some((message) => message.id === id && message.state === "line");
	}

	/**
	 * The server refused this id: new words for one of this page's own waiting messages become a not-sent message of
	 * their own (the waiting one stays as it is); a send becomes a not-sent message, its words and files, else
	 * `shown` (the bubble the page drew for it). Says which it was, or null when the page knows nothing of it.
	 */
	function sendRefused(id: string, shown?: { text: string; files: readonly string[] }): "edit" | "send" | null {
		const edited = lineEditsRef.current.get(id);
		if (edited) {
			lineEditsRef.current.delete(id);
			notSent([{ id: nid(), text: edited.text, memoryOff: edited.memoryOff }]);
			return "edit";
		}
		// What it was sent in place of is the room's to list again, as it is asked to hold these words.
		sentInPlaceRef.current.clear();
		const sent = pendingRef.current.get(id);
		const queued = outgoingRef.current.find((message) => message.id === id && message.state === "line");
		const words = sent ?? shown ?? queued;
		if (!words) return null;
		notSent([{ id, text: words.text, files: sent?.files ?? shown?.files ?? [], memoryOff: offWins(sent, queued) }]);
		return "send";
	}

	/** The line holds this page's message now: the line draws it from here. */
	function lineJoined(id: string): void {
		// Its files and transfers are the line's now.
		const sent = pendingRef.current.get(id);
		pendingRef.current.delete(id);
		if (sent) {
			releaseStaged(sent.staged);
			takePendingTransfers(sent.transfers);
		}
		dispatchOutgoing({ type: "gone", ids: [id] });
		if (host.items.read().some((item) => item.kind === "user" && item.id === id)) host.items.drop(id);
	}

	/** The ids a held list names: its messages', and the messages whose words they hold (`from`). */
	function heldNames(held: unknown): string[] {
		if (!Array.isArray(held)) return [];
		return held.flatMap((message) => {
			const { id, from } = (message ?? {}) as { id?: unknown; from?: unknown };
			return [id, from].filter((name): name is string => typeof name === "string" && name.length > 0);
		});
	}

	/** The message sent in their place went nowhere: what the room still holds of them shows again. */
	function heldStayed(): void {
		if (sentInPlaceRef.current.size === 0) return;
		sentInPlaceRef.current.clear();
		dispatchOutgoing({ type: "heldAre", messages: lastHeldRef.current });
	}

	/**
	 * The room's held messages changed (this page's or another's change, a failure held, Stop): this page lists them.
	 * `unheld`: what the room could not keep of this page's, shown not sent on this page only.
	 */
	function heldChanged(held: unknown, unheld?: unknown): void {
		// The room holds these now: the page keeps nothing of them here any more.
		for (const id of heldNames(held)) {
			heldThereRef.current.add(id);
			const sent = pendingRef.current.get(id);
			if (!sent) continue;
			pendingRef.current.delete(id);
			releaseStaged(sent.staged);
		}
		const listed = readMessageList(held);
		// A queued message whose Edit is asked and that the room lists as held was a held message sent again: held again.
		const backHeld = listed.filter((message) => editsAskedRef.current.has(message.id) && outgoingRef.current.some((candidate) => candidate.id === message.id && candidate.state === "waiting"));
		if (backHeld.length) dispatchOutgoing({ type: "held", messages: backHeld });
		lastHeldRef.current = listed;
		dispatchOutgoing({ type: "heldAre", messages: listed.filter((message) => !sentInPlaceRef.current.has(message.id)) });
		const refused = readMessageList(unheld);
		if (refused.length) notSent(refused);
	}

	/** Whether the person's own message the line showed has its turn started now: the view follows it as their send. */
	function ownLineTurnStarted(id: string): boolean {
		return ownLineIdsRef.current.delete(id);
	}

	/**
	 * What a ready settles of this page's words: the Forget count, the line, the sends and line edits whose answer was
	 * lost with the old connection, the not-sent messages only this page has, and the reconcile of the messages sent
	 * while the room answered. `editAgain` sends an edit lost with the connection again; false when it could not go.
	 */
	function settleReady(ws: WebSocket, msg: any, readyChat: PersistentChatConfig, editAgain: (id: string, text: string) => boolean): { forgotten: boolean } {
		// A Forget ran while this page was away (the room's count moved on): its lost sends died with it.
		let forgotten = false;
		if (readyChat && typeof msg.forgets === "number") {
			const heard = roomForgetsRef.current.get(readyChat.agentId);
			roomForgetsRef.current.set(readyChat.agentId, msg.forgets);
			if (heard !== undefined && heard !== msg.forgets) forgotten = dropRoomWork(readyChat.agentId);
		}
		// A count the server could not read: whether a Forget took this room's lost work is unknown, so the work stays,
		// neither shown nor dropped, until a ready with a count settles it.
		const unknownForgets = msg.forgets === null;
		readySocketsRef.current.add(ws);
		const readyLine = readLineMessages(msg.line);
		if (readyChat && msg.conversationId === readyChat.conversationId) showLine(readyLine);
		// Named by the server: what the last turns took, the line, the conversation as the server holds it (a shared
		// server's ready brings it), and the held list, by its ids and the messages whose words it holds.
		const fromServer = Array.isArray(msg.items) ? (msg.items as unknown[]).flatMap((item) => { const { kind, id } = (item ?? {}) as { kind?: unknown; id?: unknown }; return kind === "user" && typeof id === "string" ? [id] : []; }) : [];
		const heldCopies = Array.isArray(msg.held) ? (msg.held as unknown[]).flatMap((message) => { const { from, text } = (message ?? {}) as { from?: unknown; text?: unknown }; return typeof from === "string" && from ? [{ from, text: typeof text === "string" ? text : undefined }] : []; }) : [];
		// What the room took: a held message's own id is not among them (it shows, held), the message whose words it holds is,
		// and neither is a message taken back out of the answer (`withdrawn`), which this page holds as the person left it.
		const withdrawn = readMessageIds(msg.withdrawn);
		const taken = [...readMessageIds(msg.taken).filter((id) => !withdrawn.includes(id)), ...readyLine.map((message) => message.id), ...fromServer, ...heldCopies.map((copy) => copy.from)];
		// A pending send the room holds or took back out is settled too: the held list shows it, or this page holds it.
		const settled = [...taken, ...withdrawn, ...heldNames(msg.held), ...readMessageList(msg.waiting).map((message) => message.id)];
		const heldHere = readMessageList(msg.held).map((message) => message.id);
		const lost: NotSent[] = [];
		const queued: NotSent[] = [];
		const shownIds = new Set(host.items.read().filter((item) => item.kind === "user").map((item) => item.id));
		const moved: string[] = [];
		if (readyChat && !unknownForgets) {
			for (const [id, sent] of [...pendingRef.current]) {
				if (sent.room !== readyChat.agentId || sent.settling) continue;
				// Sent on this connection before its first ready, which the server wrote before it read the send: its answer comes after.
				if (sent.early === ws) {
					delete sent.early;
					continue;
				}
				if (settled.includes(id)) {
					pendingRef.current.delete(id);
					releaseStaged(sent.staged);
					continue;
				}
				if (sent.inPlaceOf?.some((held) => heldHere.includes(held))) {
					pendingRef.current.delete(id);
					if (shownIds.has(id)) host.items.handBack([id]);
					continue;
				}
				if (sent.queued && sent.conversation === msg.conversationId) {
					pendingRef.current.delete(id);
					if (!shownIds.has(id)) queued.push({ id, text: sent.text, memoryOff: sent.memoryOff });
					continue;
				}
				// The page that sent it is gone, and the room may have taken it long since: its conversation says.
				if (sent.kept) {
					sent.settling = true;
					moved.push(id);
					continue;
				}
				// A not-sent message follows the room into the conversation it shows, as the server's held ones do.
				if (sent.state === "notSent" || sent.conversation === msg.conversationId) {
					lost.push({ id, text: sent.text, files: sent.files, memoryOff: sent.memoryOff });
					continue;
				}
				// Sent to a conversation the room has left (Remember, another conversation): that conversation says whether it took it.
				sent.settling = true;
				moved.push(id);
			}
		}
		if (moved.length) void settleMovedSends(readyChat!.agentId, moved);
		// What waited here for the room goes now: out of the list, or the reconcile below would hold it for the person instead.
		if (queued.length) dispatchOutgoing({ type: "gone", ids: queued.map((message) => message.id) });
		// An edit lost with the old connection goes again while its message still waits; else its words are not sent.
		// One whose conversation the room has left: its message waits no more, and the conversation it went to says
		// whether the room had it (settleMovedLineEdits).
		const movedEdits: string[] = [];
		for (const [id, edit] of [...lineEditsRef.current]) {
			if (edit.settling || (unknownForgets && readyChat && edit.room === readyChat.agentId)) continue;
			if (readyChat && edit.room === readyChat.agentId && edit.conversation !== msg.conversationId) {
				if (heldCopies.some((copy) => copy.from === id && copy.text === edit.text)) lineEditsRef.current.delete(id);
				else {
					edit.settling = true;
					movedEdits.push(id);
				}
				continue;
			}
			if (!readyChat || edit.room !== readyChat.agentId || edit.conversation !== msg.conversationId) continue;
			const entry = readyLine.find((message) => message.id === id);
			if (entry && entry.sender.is === "you" && !entry.started && editAgain(id, edit.text)) continue;
			lineEditsRef.current.delete(id);
			// The room had the edit, its answer to this page lost: its message, answered or held since, has the edit's words.
			const landed = !entry && (host.items.read().some((item) => item.kind === "user" && item.id === id && item.text === edit.text) || heldCopies.some((copy) => copy.from === id && copy.text === edit.text));
			if (!landed) notSentWords(edit.text, entry?.started === true, edit.memoryOff);
		}
		if (movedEdits.length) void settleMovedLineEdits(readyChat!.agentId, movedEdits);
		// Edits the server took out of the answer while their replies were lost with the old connection: held, as the person left them.
		const edited = outgoingRef.current.filter((message) => withdrawn.includes(message.id) && editsAskedRef.current.has(message.id) && message.state === "waiting").map(({ id, text, memoryOff }) => ({ id, text, memoryOff }));
		editsAskedRef.current.clear();
		// No server list has named them yet: the reconcile below keeps them, and the server is asked to hold them.
		if (edited.length) dispatchOutgoing({ type: "held", messages: edited, unlisted: true });
		const ready = { waiting: readMessageList(msg.waiting), held: readMessageList(msg.held), taken };
		// A send no list named is not sent (`lost`, below): the server keeps it so from its first hold, as a fresh page shows it.
		const lostById = new Map(lost.map((message) => [message.id, message]));
		const fromPage = heldFromPage(outgoingRef.current, ready).map((message) => {
			const gone = lostById.get(message.id);
			return gone ? { ...message, notSent: true as const, ...(gone.files?.length ? { files: gone.files } : {}) } : message;
		});
		if (fromPage.length && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "hold", messages: fromPage.map((message) => ({ ...message, ...quotesField(message.id) })) }));
		sentInPlaceRef.current.clear();
		askedToHoldRef.current.clear();
		dispatchOutgoing({ type: "reconcile", ...ready });
		// What no list named is not sent.
		handBackNotSent(lost);
		for (const message of queued) if (!outgoingRef.current.some((known) => known.id === message.id)) dispatchOutgoing({ type: "add", ...message, state: "later" });
		return { forgotten };
	}

	/**
	 * Sends whose answer was lost while the room moved on: one the conversation it went to holds, the room took; else it
	 * is not sent, in the conversation the room shows now. A conversation that can't be read says nothing: its sends stay
	 * as they are, for the next ready to read it again. Read once the room is open again, so a page now in another room
	 * keeps them for that room's next open.
	 */
	async function settleMovedSends(room: string, ids: readonly string[]): Promise<void> {
		const { messages: takenThere, unread, unsure, forgotten } = await messagesIn(room, ids.flatMap((id) => pendingRef.current.get(id)?.conversation ?? []));
		// Forget's clear took the ones gone from the map meanwhile: their words died with the conversation.
		const sends = ids.flatMap((id) => { const sent = pendingRef.current.get(id); return sent?.settling ? [[id, sent] as const] : []; });
		if (persistentChatRef.current?.agentId !== room) {
			for (const [, sent] of sends) delete sent.settling;
			return;
		}
		const lost: NotSent[] = [];
		for (const [id, sent] of sends) {
			delete sent.settling;
			if (unread.has(sent.conversation)) continue;
			// One an answer took in stands there under its bubble's id. What a page now gone saved as it left proves nothing
			// (`unsure`), and what a Forget closed stays gone.
			const there = [id, bubbleIdOf(id)].filter((name) => takenThere.has(name));
			if (sent.kept ? there.some((name) => !unsure.has(name)) || forgotten.has(sent.conversation) : there.length > 0) {
				pendingRef.current.delete(id);
				releaseStaged(sent.staged);
				continue;
			}
			lost.push({ id, text: sent.text, files: sent.files, memoryOff: sent.memoryOff });
		}
		handBackNotSent(lost);
	}

	/**
	 * The people's messages these conversations of the room hold, by id, with their words, the ones only a page saved there
	 * (`unsure`), the conversations a Forget closed (`forgotten`), and those that could not be read (`unread`): those say
	 * nothing of whether they hold a message.
	 */
	async function messagesIn(room: string, conversations: readonly string[]): Promise<{ messages: Map<string, string>; unread: Set<string>; unsure: Set<string>; forgotten: Set<string> }> {
		const messages = new Map<string, string>();
		const [unread, unsure, forgotten] = [new Set<string>(), new Set<string>(), new Set<string>()];
		for (const conversation of new Set(conversations)) {
			try {
				const thread = await host.fetchThread(room, conversation);
				if (thread.closedReason === "memento") forgotten.add(conversation);
				for (const item of thread.items ?? []) {
					const { kind, id, text, landed } = (item ?? {}) as { kind?: unknown; id?: unknown; text?: unknown; landed?: unknown };
					if (kind !== "user" || typeof id !== "string") continue;
					messages.set(id, typeof text === "string" ? text : "");
					if (landed !== true) unsure.add(id);
				}
			} catch {
				unread.add(conversation);
			}
		}
		return { messages, unread, unsure, forgotten };
	}

	/**
	 * Edits to the line whose answer was lost while the room moved on: one whose message the conversation it went to holds
	 * with the edit's words, the room had; else its words are not sent, as the message waits no more. Read once the room
	 * is open again, so a page now in another room keeps them for that room's next open.
	 */
	async function settleMovedLineEdits(room: string, ids: readonly string[]): Promise<void> {
		const { messages: there, unread } = await messagesIn(room, ids.flatMap((id) => lineEditsRef.current.get(id)?.conversation ?? []));
		// Forget's clear took the ones gone from the map meanwhile: their words died with the conversation.
		const edits = ids.flatMap((id) => { const edit = lineEditsRef.current.get(id); return edit?.settling ? [[id, edit] as const] : []; });
		if (persistentChatRef.current?.agentId !== room) {
			for (const [, edit] of edits) delete edit.settling;
			return;
		}
		for (const [id, edit] of edits) {
			// Unread, it says nothing of the edit: it stays for the next ready to read the conversation again.
			if (unread.has(edit.conversation)) {
				delete edit.settling;
				continue;
			}
			lineEditsRef.current.delete(id);
			if (there.get(id) !== edit.text) notSentWords(edit.text, true, edit.memoryOff);
		}
	}

	// Words sent to a forgotten room and lost with a connection go with it, as the box does. Whether any went.
	function dropRoomWork(agentId: string): boolean {
		let dropped = false;
		if (persistentChatRef.current?.agentId === agentId) {
			const pageOnly = outgoingRef.current.filter((message) => message.state === "held" && message.unlisted).map((message) => message.id);
			if (pageOnly.length) dispatchOutgoing({ type: "gone", ids: pageOnly });
			dropped = pageOnly.length > 0;
		}
		for (const [id, sent] of [...pendingRef.current]) if (sent.room === agentId) { pendingRef.current.delete(id); releaseStaged(sent.staged); dropped = true; }
		for (const [id, edit] of [...lineEditsRef.current]) if (edit.room === agentId) { lineEditsRef.current.delete(id); dropped = true; }
		return dropped;
	}

	/** Forget on this room: what it holds of the room's sends goes, and the next ready's count is this Forget's, not one more. Whether any went. */
	function forgetRoom(agentId: string): boolean {
		roomForgetsRef.current.delete(agentId);
		return dropRoomWork(agentId);
	}

	return {
		outgoing,
		outgoingRef: outgoingRef as { readonly current: readonly OutgoingMessage[] },
		line,
		lineRef: lineRef as { readonly current: readonly LineMessage[] },
		lineDraftRef,
		editingHeld: editingHeld?.id ?? null,
		showLine,
		dispatchOutgoing,
		heldCopiesOf,
		keepQueued, leaveFor, leftFor, leftWords, takeBackLeft, waitsOnlyHere, sendsToKeep, sendsBack,
		waitForRoom,
		showWaiting,
		onItsWay,
		sending,
		sendTaken,
		notSent,
		sendRefused,
		earlySendsRefused, earlySendsWait,
		editIntoBox,
		editHeld,
		heldBeingEdited,
		endHeldEdit,
		holdQueued,
		holdPageOnlyMessages,
		takeBackQueued,
		steerWithdrawn,
		editNotAsked,
		lineEditSent,
		sentToLine,
		lineJoined,
		heldChanged,
		heldStayed,
		ownLineTurnStarted,
		settleReady,
		notSentWords,
		forgetRoom,
	};
}
