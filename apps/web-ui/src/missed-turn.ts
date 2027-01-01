import type { ChatItem } from "./types";
import { caughtUpThread } from "./room-thread-items";

/** Whether the conversation as `items` holds it has no answer to message `key`: without the message, or with nothing said after its steps. */
function lacksAnswerTo(items: readonly ChatItem[], key: string): boolean {
	const at = items.findIndex((item) => item.kind === "user" && item.id === key);
	if (at < 0) return true;
	const next = items.findIndex((item, index) => index > at && item.kind === "user");
	const last = items.slice(at + 1, next < 0 ? undefined : next).filter((item) => item.kind !== "consult").at(-1);
	return last?.kind !== "assistant" && last?.kind !== "system";
}

/** A question still open stays as this page holds it: the saved copy names neither its folder nor its fields (itemsToSave), so its answers would change under the person's hand. */
function withOpenAsks(items: ChatItem[], shown: readonly ChatItem[]): ChatItem[] {
	const asks = new Map(shown.flatMap((item) => (item.kind === "approval" ? [[item.id, item] as const] : [])));
	return items.map((item) => (item.kind === "approval" && !item.done && !item.stopped && !item.unanswered ? asks.get(item.id) ?? item : item));
}

/**
 * A message written without a connection reaches the room as the connection returns, in the same moment the page opens
 * the room again. Its answer can end between the page's read of the conversation and the room's `ready`: the read has
 * neither, and no replay follows. So the newest message the room took is looked for on this page, and the conversation is
 * read again when it isn't there. The answer is written just after its turn ends, so a read may still come before it.
 */
export async function readMissedTurn(page: {
	/** The messages the room took, oldest first, and those of them the person took back. */
	taken: unknown;
	withdrawn: unknown;
	shown: () => readonly ChatItem[];
	read: () => Promise<{ items: ChatItem[]; deleted: readonly string[] } | null>;
	still: () => boolean;
	/** Puts the chat together again from what it shows by then: a question or a message can have come since `shown` last said so. */
	change: (update: (shown: ChatItem[]) => ChatItem[]) => void;
}): Promise<void> {
	const withdrawn = new Set(Array.isArray(page.withdrawn) ? page.withdrawn : []);
	const key = Array.isArray(page.taken) ? page.taken.filter((id): id is string => typeof id === "string" && !withdrawn.has(id)).at(-1) : undefined;
	if (!key || !lacksAnswerTo(page.shown(), key)) return;
	const atReady = new Set(page.shown().map((item) => item.id));
	for (const pause of [0, 400, 1200]) {
		if (pause) await new Promise((resolve) => window.setTimeout(resolve, pause));
		if (!page.still()) return;
		const saved = await page.read().catch(() => null);
		if (!page.still()) return;
		if (!saved || !saved.items.some((item) => item.id === key)) continue;
		page.change((shown) => {
			// What this page sent meanwhile stays after it.
			const sent = shown.find((item) => item.kind === "user" && item.id !== key && !atReady.has(item.id))?.id;
			return withOpenAsks(caughtUpThread(saved.items, shown, new Set(saved.deleted), sent), shown);
		});
		if (!lacksAnswerTo(saved.items, key)) return;
	}
}

/**
 * The same while the next answer already runs: a window opened between the two shows the running one, which its replay
 * brings, and lacks the one that ended just before. The room says which item it began after (`anchor`); where this page
 * has none such, the conversation is read again up to it, and what was missed goes above the running answer's message.
 */
export async function readMissedBefore(page: {
	anchor: string;
	/** The running answer's own message. */
	prompt: string;
	shown: () => readonly ChatItem[];
	read: () => Promise<{ items: ChatItem[]; deleted: readonly string[] } | null>;
	still: () => boolean;
	change: (update: (shown: ChatItem[]) => ChatItem[]) => void;
}): Promise<void> {
	if (page.shown().some((item) => item.id === page.anchor)) return;
	for (const pause of [0, 400, 1200]) {
		if (pause) await new Promise((resolve) => window.setTimeout(resolve, pause));
		if (!page.still()) return;
		const saved = await page.read().catch(() => null);
		if (!page.still()) return;
		const end = saved?.items.findIndex((item) => item.id === page.anchor) ?? -1;
		if (!saved || end < 0) continue;
		// Past the anchor the saved copy holds only what another window kept of the answer that runs.
		const earlier = saved.items.slice(0, end + 1);
		page.change((shown) => (shown.some((item) => item.id === page.prompt) ? withOpenAsks(caughtUpThread(earlier, shown, new Set(saved.deleted), page.prompt), shown) : shown));
		return;
	}
}
