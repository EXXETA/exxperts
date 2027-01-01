import { apiFetch, fetchJson } from "../api";
import { loadedThreadItems } from "../room-thread-items";
import type { ChatItem } from "../types";
import type { CallRoom } from "./call-away";
import { saidInCall } from "./call-fold";
import { type EndedCall, withCallLines, withCallTitle } from "./call-line";
import { titleOfCall } from "./call-title";

const chatOf = (room: CallRoom) => `/api/persistent-agents/${encodeURIComponent(room.roomId)}/threads/${encodeURIComponent(room.conversationId)}`;
const lineOf = (call: EndedCall, title?: string): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ since: call.since, seconds: call.seconds, ...(call.unheard ? { unheard: true } : {}), ...(title ? { title } : {}) }) });

/** The page is closed in the middle of such a call: its line is the last thing it can still say. */
export function cutCallLine(call: EndedCall, room: CallRoom): void {
	void apiFetch(`${chatOf(room)}/call-ended`, { ...lineOf(call), keepalive: true }).catch(() => {});
}

/**
 * A call that was hung up in another room than its own leaves its line there
 * all the same. The server writes it into the saved chat. `change` does so on
 * the page too, and does nothing unless that chat was opened meanwhile.
 */
export async function leaveCallLine(call: EndedCall, room: CallRoom, change: (update: (items: ChatItem[]) => ChatItem[]) => void): Promise<void> {
	const write = (title?: string) => fetchJson(`${chatOf(room)}/call-ended`, lineOf(call, title));
	const titled = (title: string) => {
		const update = (items: ChatItem[]) => withCallTitle(items, call.since, title);
		change(update);
		// The chat may be opening right now, from a copy read a moment ago.
		for (const later of [500, 2000]) window.setTimeout(() => change(update), later);
	};
	await write();
	change((items) => withCallLines(items, call));
	const { thread } = await fetchJson<{ thread: { items?: unknown } }>(chatOf(room), { cache: "no-store" });
	const said = saidInCall(loadedThreadItems(thread.items), call.since);
	const title = said.length > 0 ? await titleOfCall(room.roomId, said, { provider: room.provider, model: room.model }) : null;
	if (!title) return;
	await write(title);
	titled(title);
}
