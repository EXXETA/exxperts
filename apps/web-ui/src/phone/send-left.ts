import { useEffect, useState } from "react";
import { myZone } from "../my-zone";
import { pagePersonProtocols } from "../remote-client-context";
import { quotesField } from "../reply-box";

/** What a person wrote in a room without a connection and left waiting there, oldest first. */
export interface LeftWords { conversation: string; /** Only to this AI: a chat that has moved to another one keeps them for the person. */ to?: { provider: string; model: string }; messages: ReadonlyArray<{ id: string; text: string; memoryOff: boolean; /** The room holds it as not sent, words, files and all: it goes as that one, never twice, and not at all once it is gone there. */ held?: true }> }

/** A room that doesn't take them within this waits for its next try, or for the person to open it. */
const TAKES_WITHIN_MS = 15_000;
const TRY_AGAIN_MS = 6_000, TRIES = 3;

/**
 * Hands a room the messages that wait for it, and goes again: its answer runs on without anyone there, as when a person
 * leaves. The first is its next message, and the rest join the answer to it, as messages queued in the room do. Each is
 * `taken` on the room's word alone, by the id it keeps, so one the room has already is never sent twice.
 * The room is told that nobody looks (`handover`): an answer that ends before this connection does is still new there.
 */
function handOver(room: string, left: LeftWords, taken: (id: string) => void): { ended: Promise<void>; stop: () => void } {
	const where = new URLSearchParams({ conversationId: left.conversation, persistentAgentId: room, reattach: "1", follow: "1", handover: "1" });
	const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?${where}`, pagePersonProtocols());
	let waiting = [...left.messages];
	let end = () => {}, first: string | null = null, ready = false;
	const ended = new Promise<void>((resolve) => { end = resolve; });
	const stop = () => { window.clearTimeout(timer); ws.onmessage = ws.onclose = null; try { ws.close(); } catch {} end(); };
	const timer = window.setTimeout(stop, TAKES_WITHIN_MS);
	const has = (id: string) => {
		const at = waiting.findIndex((message) => message.id === id);
		if (at < 0) return;
		waiting.splice(at, 1);
		taken(id);
	};
	const join = () => { for (const { id, text, memoryOff, held } of waiting) ws.send(JSON.stringify({ type: "steer", id, text, timeZone: myZone(), ...quotesField(id), shown: 0, ...(held ? { sendOn: true } : {}), ...(memoryOff ? { memoryOff: true } : {}) })); };
	ws.onclose = stop;
	ws.onmessage = ({ data }) => {
		const msg = JSON.parse(String(data)) as { type?: string; id?: unknown; conversationId?: unknown; taken?: unknown; takesMessages?: unknown; reattaching?: unknown; held?: unknown; model?: { provider?: unknown; model?: unknown } | null };
		if (msg.type === "ready" && !ready) {
			ready = true;
			// The room went on to another conversation, or takes nothing now: the messages wait for the person.
			if (msg.conversationId !== left.conversation || msg.takesMessages === false) return stop();
			if (left.to && (msg.model?.provider !== left.to.provider || msg.model.model !== left.to.model)) return stop();
			for (const id of Array.isArray(msg.taken) ? msg.taken : []) has(String(id));
			const holds = (Array.isArray(msg.held) ? msg.held : []) as Array<{ id?: unknown; text?: unknown }>;
			for (const { id } of waiting.filter((message) => message.held && !holds.some((entry) => entry.id === message.id))) has(id);
			waiting = waiting.map((message) => (message.held ? { ...message, text: String(holds.find((entry) => entry.id === message.id)?.text ?? "") } : message));
			if (waiting.length === 0) return stop();
			if (msg.reattaching === true) return join();
			const { id, text, memoryOff, held } = waiting[0]!;
			first = id;
			ws.send(JSON.stringify({ type: "prompt", id, text, timeZone: myZone(), ...quotesField(id), shown: { text, files: [] }, ...(held ? { sendOn: true } : {}), ...(memoryOff ? { memoryOff: true } : {}) }));
		} else if (first && msg.type === "event") {
			has(first);
			first = null;
			join();
		} else if (msg.type === "steer_waiting") has(String(msg.id));
		else if (msg.type === "error" || msg.type === "steer_refused" || msg.type === "frame_refused") return stop();
		if (ready && waiting.length === 0) stop();
	};
	return { ended, stop };
}

/**
 * Sends what waits for rooms nobody is in, once the connection is back: a person who wrote on the train and left the room
 * was told that it goes out then. `open`: the room on screen or on its way, which sends its own. A room that doesn't take
 * its messages holds up no other: the one tried least is next.
 */
export function useSendLeft({ may, left, open, taken }: { may: boolean; left: ReadonlyMap<string, LeftWords>; open: string | null; taken: (id: string) => void }): void {
	const [tried, setTried] = useState<ReadonlyMap<string, number>>(new Map());
	const keyOf = ([room, { messages }]: [string, LeftWords]) => `${room} ${messages.map((message) => message.id).join(" ")}`;
	const triesOf = (one: [string, LeftWords]) => tried.get(keyOf(one)) ?? 0;
	const next = [...left].filter(([room]) => room !== open).sort((one, other) => triesOf(one) - triesOf(other))[0];
	const key = next ? keyOf(next) : "", tries = next ? triesOf(next) : 0;
	useEffect(() => { setTried(new Map()); }, [may]);
	useEffect(() => {
		if (!may || !next || tries >= TRIES) return;
		let over = false, again = 0;
		const told: string[] = [];
		const { ended, stop } = handOver(next[0], next[1], (id) => told.push(id));
		void ended.then(() => {
			for (const id of told) taken(id);
			if (!over && told.length < next[1].messages.length) again = window.setTimeout(() => setTried((counts) => new Map(counts).set(key, tries + 1)), TRY_AGAIN_MS);
		});
		return () => { over = true; window.clearTimeout(again); stop(); };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [may, key, tries]);
}
