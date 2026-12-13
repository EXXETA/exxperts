import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { LineDraft } from "./components/Message";
import { releaseStaged, type StagedAttachment } from "./composer-staging";
import { boxWithHandBack, consultOf, heldFromPage, keptChanges, lineRefusalWords, readLineMessages, readMessageIds, offWins, readMessageList, reduceOutgoing, type BoxDraft, type Consult, type LineMessage, type OutgoingAction, type OutgoingMessage } from "./outgoing-messages";
import { nid, type PersistentChatConfig } from "./room-thread-items";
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
	readonly fetchThread: (room: string, conversation: string) => Promise<{ items?: unknown[] }>;
	/** Whether the page shows Memory off now: words the person typed that never left go with it as it shows. */
	readonly memoryShownOff: { readonly current: boolean };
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
 */
type PendingSend = { text: string; files: string[]; staged: StagedAttachment[]; transfers: string[]; room: string; conversation: string; state: "sending" | "notSent"; line?: true; settling?: true; early?: WebSocket; memoryOff: boolean };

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
		const before = outgoingRef.current;
		const next = reduceOutgoing(before, action);
		outgoingRef.current = next;
		setOutgoing(next);
		// A not-sent message sent on or removed is no longer this page's to show.
		if (action.type === "gone") for (const id of action.ids) if (pendingRef.current.get(id)?.state === "notSent") pendingRef.current.delete(id);
		// The server keeps what only this page has, so a reload or a closed window loses none; another conversation's stay with it.
		// The server's own held list is never sent back as this page's change: a list still on its way would undo it.
		const ws = wsRef.current;
		if (action.type === "clear" || action.type === "heldAre" || !ws || ws.readyState !== WebSocket.OPEN) return;
		const { hold, drop } = keptChanges(before, next);
		// An edit of a held message is held in its place: the room keeps the new words and lets the old go in one write, so
		// a cut between the two never leaves neither.
		const inPlaceOf = action.type === "add" && action.replaces && hold.length === 1 && drop.includes(action.replaces) ? action.replaces : undefined;
		if (hold.length) ws.send(JSON.stringify({ type: "hold", messages: hold, ...(inPlaceOf ? { replacesHeld: inPlaceOf } : {}) }));
		for (const id of drop) if (!keptOnServer.includes(id) && id !== inPlaceOf) ws.send(JSON.stringify({ type: "held_drop", id }));
	}

	/** Where the page is now: the room and conversation a send or a not-sent message belongs to. */
	function here(): { room: string; conversation: string } {
		return { room: persistentChatRef.current?.agentId ?? "", conversation: persistentChatRef.current?.conversationId ?? "" };
	}

	/** A message this page sends now, kept until the server names it (`sendTaken`, a ready) or refuses it (`notSent`). */
	function sending(id: string, send: { text: string; files?: readonly string[]; staged?: StagedAttachment[]; transfers?: readonly string[]; line?: true; memoryOff: boolean }): void {
		const ws = wsRef.current;
		pendingRef.current.set(id, { text: send.text, files: [...(send.files ?? [])], staged: send.staged ?? [], transfers: [...(send.transfers ?? [])], ...here(), state: "sending", ...(send.line ? { line: true as const } : {}), ...(ws && !readySocketsRef.current.has(ws) ? { early: ws } : {}), memoryOff: send.memoryOff });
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

	/** New words for one of this page's own waiting messages that can no longer change it: a not-sent message of their own, with why. */
	function notSentWords(text: string, started: boolean, memoryOff: boolean): void {
		notSent([{ id: nid(), text, memoryOff }]);
		host.notice((was) => ({ key: (was?.key ?? 0) + 1, words: lineRefusalWords(started ? "started" : "gone") }));
	}

	/** The person's Edit on a queued message: its words go in the box, above what is typed there, and it leaves the queue. */
	function editIntoBox(messages: ReadonlyArray<{ id: string; text: string; consult?: Consult | null; memoryOff: boolean }>): void {
		const rooms = otherRooms();
		const back = boxWithHandBack(messages.map((message) => ({ id: message.id, text: message.text, consult: consultOf(message, rooms) })), host.box.read());
		const held = messages.filter((message) => back.held.includes(message.id)).map(({ id, text, memoryOff }) => ({ id, text, memoryOff }));
		if (back.taken.length) dispatchOutgoing({ type: "gone", ids: back.taken });
		if (held.length) dispatchOutgoing({ type: "held", messages: held });
		if (back.taken.length) host.box.set(back.box);
	}

	/** The person's Edit on a held or not-sent message: its words go in the box, above what is typed there, and it stays held until the box's Send replaces it. */
	function editHeld(message: OutgoingMessage): void {
		const back = boxWithHandBack([{ id: message.id, text: message.text, consult: consultOf(message, otherRooms()) }], host.box.read());
		if (!back.taken.length) return;
		const link = { id: message.id, ...here() };
		editingHeldRef.current = link;
		setEditingHeld(link);
		host.box.set(back.box);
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
		if (queued.length) dispatchOutgoing({ type: "held", messages: queued });
	}

	/**
	 * Another window took the room: what only this one had queued waits as
	 * held messages, which the server keeps (dispatchOutgoing). The ones the
	 * running answer holds stay its own: it takes them in the other window.
	 */
	function holdPageOnlyMessages(): void {
		const fromPage = outgoingRef.current.filter((message) => message.state !== "held" && message.state !== "line" && message.state !== "waiting").map(({ id, text, memoryOff }) => ({ id, text, memoryOff }));
		if (fromPage.length) dispatchOutgoing({ type: "held", messages: fromPage });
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

	/**
	 * The room's held messages changed (this page's or another's change, a failure held, Stop): this page lists them.
	 * `unheld`: what the room could not keep of this page's, shown not sent on this page only.
	 */
	function heldChanged(held: unknown, unheld?: unknown): void {
		// The room holds these now: the page keeps nothing of them here any more.
		for (const id of heldNames(held)) {
			const sent = pendingRef.current.get(id);
			if (!sent) continue;
			pendingRef.current.delete(id);
			releaseStaged(sent.staged);
		}
		const listed = readMessageList(held);
		// A queued message whose Edit is asked and that the room lists as held was a held message sent again: held again.
		const backHeld = listed.filter((message) => editsAskedRef.current.has(message.id) && outgoingRef.current.some((candidate) => candidate.id === message.id && candidate.state === "waiting"));
		if (backHeld.length) dispatchOutgoing({ type: "held", messages: backHeld });
		dispatchOutgoing({ type: "heldAre", messages: listed });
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
		const settled = [...taken, ...withdrawn, ...heldNames(msg.held)];
		const lost: NotSent[] = [];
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
		if (fromPage.length && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "hold", messages: fromPage }));
		dispatchOutgoing({ type: "reconcile", ...ready });
		// What no list named is not sent.
		handBackNotSent(lost);
		return { forgotten };
	}

	/**
	 * Sends whose answer was lost while the room moved on: one the conversation it went to holds, the room took; else it
	 * is not sent, in the conversation the room shows now. A conversation that can't be read says nothing: its sends stay
	 * as they are, for the next ready to read it again. Read once the room is open again, so a page now in another room
	 * keeps them for that room's next open.
	 */
	async function settleMovedSends(room: string, ids: readonly string[]): Promise<void> {
		const { messages: takenThere, unread } = await messagesIn(room, ids.flatMap((id) => pendingRef.current.get(id)?.conversation ?? []));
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
			if (takenThere.has(id)) {
				pendingRef.current.delete(id);
				releaseStaged(sent.staged);
				continue;
			}
			lost.push({ id, text: sent.text, files: sent.files, memoryOff: sent.memoryOff });
		}
		if (lost.length) notSent(lost);
	}

	/**
	 * The people's messages these conversations of the room hold, by id, with their words, and the conversations that
	 * could not be read (`unread`): those say nothing of whether they hold a message.
	 */
	async function messagesIn(room: string, conversations: readonly string[]): Promise<{ messages: Map<string, string>; unread: Set<string> }> {
		const messages = new Map<string, string>();
		const unread = new Set<string>();
		for (const conversation of new Set(conversations)) {
			try {
				for (const item of (await host.fetchThread(room, conversation)).items ?? []) {
					const { kind, id, text } = (item ?? {}) as { kind?: unknown; id?: unknown; text?: unknown };
					if (kind === "user" && typeof id === "string") messages.set(id, typeof text === "string" ? text : "");
				}
			} catch {
				unread.add(conversation);
			}
		}
		return { messages, unread };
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
		sending,
		sendTaken,
		notSent,
		sendRefused,
		earlySendsRefused,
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
		ownLineTurnStarted,
		settleReady,
		notSentWords,
		forgetRoom,
	};
}
