import { roomAskFields } from "../components/box-ask-rows";
import { loadedThreadItems, nid } from "../room-thread-items";
import { ApiRequestError, fetchJson } from "../api";
import { filesFirst } from "../files-first";
import { myZone } from "../my-zone";
import { pagePersonProtocols } from "../remote-client-context";
import type { ChatItem } from "../types";
import type { ToolCall } from "./filler";
import { answerShown, roomAskOf } from "./room-ask";
import type { RoomAsk } from "./spoken-lines";

/**
 * A call goes on while the person looks into another room, or anywhere else in
 * the app. The page has one room open at a time, with one connection to it; for
 * a call that is left behind, this holds a connection of its own to the call's
 * room. It draws nothing: what is said goes to the room, what the room answers
 * goes to the voice, and the server writes both into the room's chat, as it does
 * for any answer nobody is there for. Back in the room, the page's own
 * connection takes over again (the server gives a room to the newest one).
 */

export type CallRoom = {
	roomId: string;
	roomName: string;
	conversationId: string;
	provider: string;
	model: string;
	/** The room is not to learn from what is said now. */
	memoryOff: boolean;
	/** The chat as it was when it was left, and whether an answer was being written. */
	items: ChatItem[];
	answering: boolean;
	/** Settles once the page's own connection to it is closed: a running answer is handed over only then. */
	left: Promise<void>;
};

/** What the voice is told, as the page's own connection tells it (use-voice.tsx). */
type Hears = {
	/** The number the server gives each frame of an answer: false for one that was heard already. */
	isNew(seq: number | undefined, replayed: boolean): boolean;
	text(delta: string): void;
	textEnd(): void;
	tools(content: unknown): void;
	toolBegins(call: ToolCall): void;
	toolEnds(): void;
	asks(ask: RoomAsk | null): void;
	/** The answer is over, however it ended. */
	ended(): void;
	/** The room can't be reached any more: it was deleted, its chat was closed, or another window has it now. */
	lost(): void;
};

export type AwayCall = {
	room: CallRoom;
	linked(): boolean;
	send(text: string, since: number, completes?: string): boolean;
	stopAnswer(): void;
	answering(): boolean;
	shown(): ReturnType<typeof answerShown>;
	texts(): string[];
	/** Settles once the connection is closed: until then the room counts its answer as another window's. */
	close(): Promise<void>;
};

/** Between the tries when the connection drops. */
const AGAIN_MS = [300, 1000, 2000, 4000];
const CLOSES_WITHIN_MS = 1000;
/** The server may still hold the answer for the connection just closed: so often it is asked for once more. */
const HANDED_OVER_TRIES = 4;
/** After so many it is asked whether the chat is still there: a refused connection doesn't say why. */
const ASKS_AFTER = 3;
/** So long after a connection stands, a question that wasn't asked again was answered elsewhere. */
const ASKED_AGAIN_WITHIN_MS = 1000;

/** The refusals a new try would only meet again. */
const FOR_GOOD = new Set(["room_displaced", "conversation_moved", "remote_read_only"]);

type Frame = Record<string, any>;

/** Not for ever: a connection that hangs never says that it is closed. */
export const onceClosed = (socket: WebSocket | null): Promise<void> => (!socket || socket.readyState === WebSocket.CLOSED ? Promise.resolve() : new Promise((closed) => {
	socket.addEventListener("close", () => closed());
	window.setTimeout(closed, CLOSES_WITHIN_MS);
}));

export function callAway(room: CallRoom, hears: Hears): AwayCall {
	let items = room.items;
	let answering = room.answering;
	let ready = false;
	let over = false;
	let tries = 0;
	let handing = 0;
	let again = 0;
	let askedAgain = 0;
	/** What comes now was sent before, for whoever comes late. */
	let replaying = false;
	let ws: WebSocket | null = null;
	/** The last message sent, until the room took it: a refused edit goes as a message of its own. */
	let last: { id: string; text: string; since: number } | null = null;
	const asks = new Map<string, Extract<ChatItem, { kind: "approval" }>>();

	const add = (item: Record<string, unknown>) => { items = [...items, item as unknown as ChatItem]; };
	const tell = (frame: Frame) => { ws?.send(JSON.stringify(frame)); };
	const askNow = () => hears.asks(roomAskOf([...asks.values()], new Set(asks.keys()), (id, value) => { asks.delete(id); tell({ type: "ui_response", id, value }); askNow(); }));

	function end(): void {
		if (!answering) return;
		answering = false;
		if (asks.size > 0) { asks.clear(); askNow(); }
		hears.ended();
	}

	function prompt(edit?: { replaces: string; text: string }): void {
		const { id, text, since } = last!;
		tell({ type: "prompt", text, id, timeZone: myZone(), shown: { text, files: [], call: since }, voice: true, ...(edit ? { edit } : {}), ...(room.memoryOff ? { memoryOff: true } : {}) });
	}

	const readChat = async () => loadedThreadItems((await fetchJson<{ thread: { items?: unknown } }>(`/api/persistent-agents/${encodeURIComponent(room.roomId)}/threads/${encodeURIComponent(room.conversationId)}`, { cache: "no-store" })).thread.items);

	/** The connection stands again, and nothing is being written: the answer ended meanwhile, or the message never arrived. */
	async function catchUp(): Promise<void> {
		const saved = await readChat().catch(() => null);
		if (over || !answering) return;
		if (saved && last && !saved.some((item) => item.id === last!.id)) { if (ready) prompt(); return; }
		// The rest of it is said from the chat.
		if (saved) items = saved;
		end();
	}

	function onEvent(event: Frame, seq: number | undefined): void {
		const update = event.type === "message_update" ? (event.assistantMessageEvent as Frame | undefined) : undefined;
		if (event.type === "agent_start") { answering = true; last = null; return; }
		if (!hears.isNew(seq, replaying)) return;
		if (update?.type === "text_delta") hears.text(String(update.delta ?? ""));
		else if (update?.type === "text_end") hears.textEnd();
		else if (update && /^toolcall_/.test(String(update.type)) && update.name && update.preview) hears.toolBegins({ name: String(update.name), args: update.preview });
		else if (update?.type === "server_tool_start" && update.name) hears.toolBegins({ name: String(update.name), args: update.query ? { query: update.query } : {} });
		else if (event.type === "message_end" && event.message?.role === "assistant") {
			const content: Frame[] = Array.isArray(event.message.content) ? event.message.content : [];
			const text = content.flatMap((part) => (part?.type === "text" ? [String(part.text ?? "")] : [])).join("");
			if (text) add({ kind: "assistant", id: nid(), text });
			if (content.some((part) => part?.type === "toolCall")) add({ kind: "tool", id: nid(), name: "", args: {}, status: "done" });
			if (event.message.stopReason === "error") add({ kind: "system", id: nid(), text: "", level: "error" });
			hears.tools(content);
		} else if (event.type === "auto_retry_start") items = items.filter((item) => !(item.kind === "system" && item.level === "error"));
		else if (event.type === "tool_execution_end") hears.toolEnds();
		if ((event.type === "agent_end" && event.retrying !== true) || event.type === "auto_retry_end") {
			end();
			// They heard it: the room is not to say that an answer waits.
			tell({ type: "conversation_seen" });
		}
	}

	function onFrame(msg: Frame): void {
		switch (msg.type) {
			case "ready":
				if (msg.conversationId !== room.conversationId) return lose();
				ready = true;
				tries = 0;
				asks.clear();
				window.clearTimeout(askedAgain);
				askedAgain = window.setTimeout(askNow, ASKED_AGAIN_WITHIN_MS);
				if (msg.reattaching === true) handing = 0;
				else if (answering && msg.beside && handing++ < HANDED_OVER_TRIES) { ready = false; ws?.close(); }
				else if (answering) void catchUp();
				return;
			case "turn_reattach": replaying = true; return;
			case "turn_reattach_replay_done": replaying = false; return;
			case "event": return onEvent(msg.event ?? {}, typeof msg.seq === "number" ? msg.seq : undefined);
			case "ui_request":
				if (msg.kind === "notify" || msg.kind === "status" || typeof msg.id !== "string") return;
				asks.set(msg.id, { kind: "approval", id: msg.id, requestId: msg.id, uiKind: msg.kind, title: String(msg.title ?? ""), message: msg.message, detail: msg.detail, options: msg.options, address: typeof msg.address === "string" ? msg.address : undefined, ...roomAskFields(msg as Parameters<typeof roomAskFields>[0]) } as Extract<ChatItem, { kind: "approval" }>);
				return askNow();
			case "ui_request_closed":
				if (asks.delete(String(msg.id))) askNow();
				return;
			case "edit_refused":
				if (last) prompt();
				return;
			case "room_access_ended": return lose();
			case "error":
				if (FOR_GOOD.has(String(msg.code))) return lose();
				// Before it began: said as any answer that failed.
				if (ready) { add({ kind: "system", id: nid(), text: "", level: "error" }); end(); }
		}
	}

	function connect(): void {
		if (over) return;
		const where = new URLSearchParams({ conversationId: room.conversationId, persistentAgentId: room.roomId, modelProvider: room.provider, model: room.model, reattach: "1", follow: "1" });
		const host = location.port === "5173" ? "localhost:8787" : location.host;
		const socket = filesFirst(new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${host}/ws?${where}`, pagePersonProtocols()));
		ws = socket;
		socket.onmessage = ({ data }) => { if (ws === socket && !over) onFrame(JSON.parse(String(data)) as Frame); };
		socket.onclose = () => {
			if (ws !== socket || over) return;
			ready = replaying = false;
			if (tries === ASKS_AFTER) void readChat().catch((error) => { if (!over && error instanceof ApiRequestError && error.status === 404) lose(); });
			again = window.setTimeout(connect, AGAIN_MS[Math.min(tries++, AGAIN_MS.length - 1)]);
		};
	}

	function close(): Promise<void> {
		over = true;
		ready = false;
		window.clearTimeout(again);
		window.clearTimeout(askedAgain);
		const socket = ws;
		ws = null;
		if (!socket || socket.readyState === WebSocket.CLOSED) return Promise.resolve();
		socket.close();
		return onceClosed(socket);
	}

	function lose(): void {
		void close();
		hears.lost();
	}

	void room.left.then(connect);
	return {
		room,
		linked: () => ready,
		send(text, since, completes) {
			if (!ready || answering) return false;
			const half = completes ? [...items].reverse().find((item) => item.kind === "user") : undefined;
			const replaces = half?.kind === "user" && half.text === completes ? half.id : undefined;
			// They had only paused: the whole takes the half's place.
			if (replaces) items = items.slice(0, items.findIndex((item) => item.id === replaces));
			last = { id: nid(), text, since };
			add({ kind: "user", id: last.id, text, ts: Date.now(), call: since });
			answering = true;
			prompt(replaces ? { replaces, text: completes! } : undefined);
			return true;
		},
		stopAnswer: () => { if (answering && ready) tell({ type: "abort" }); },
		answering: () => answering,
		shown: () => answerShown(items),
		texts: () => items.flatMap((item) => (item.kind === "user" || item.kind === "assistant" ? [item.text] : [])),
		close,
	};
}
