import type { ChatItem, EarlierMessages, EarlierPart } from "./types";

/**
 * A part's items as the page shows them above the conversation: one a cut left in both is the conversation's. An earlier
 * conversation's are all shown, since an id of its own may be the same as one here.
 */
export function earlierItemsShown(part: EarlierPart, live: ReadonlySet<string>): ChatItem[] {
	return part.adopted ? part.items : part.items.filter((item) => !live.has(item.id));
}

/**
 * The chat's parts, oldest first, as a cleared screen shows them: what came after `upTo`, the last message cleared. The
 * same list back when nothing is cleared, or that message isn't loaded or has gone.
 */
export function afterCleared<Part extends { items: ChatItem[] }>(parts: Part[], upTo: string | undefined): Part[] {
	const at = upTo === undefined ? -1 : parts.findIndex((part) => part.items.some((item) => item.id === upTo));
	if (at === -1) return parts;
	const cut = parts[at]!;
	return [{ ...cut, items: cut.items.slice(cut.items.findIndex((item) => item.id === upTo) + 1) }, ...parts.slice(at + 1)];
}

/** Whether the parts the page holds run without a gap up to the newest closed part, numbered `newest`. */
export function heldUpToNewest(now: EarlierMessages, newest: number): boolean {
	const seqs = now.parts.map((each) => each.seq).sort((a, b) => a - b);
	return seqs.length > 0 && seqs.at(-1)! >= newest && seqs.every((seq, at) => at === 0 || seq === seqs[at - 1]! + 1);
}

/**
 * After a reconnect, given the newest closed part's number: the earlier messages to ask for again from the newest, as
 * when the conversation opens, or null to keep what the page holds. A part that closed while the page was away sent it
 * no word, so the page keeps what it holds only when that runs without a gap up to the newest.
 */
export function earlierAfterReconnect(now: EarlierMessages, newest: number): EarlierMessages | null {
	return heldUpToNewest(now, newest) ? null : freshEarlier(now.key);
}

/**
 * What the page holds once a part it holds is read again, after a reconnect: a delete made while the page was away may
 * have taken some of its items, and a part keeps its number, so nothing else tells the page. A part it no longer holds,
 * or a reply to an ask made before the page asked again from the newest, changes nothing.
 */
export function earlierWithPartAgain(now: EarlierMessages | null, asked: EarlierMessages, seq: number, items: ChatItem[]): EarlierMessages | null {
	if (!earlierReplyStillWanted(now, asked) || !now.parts.some((each) => each.seq === seq)) return now;
	return { ...now, parts: now.parts.map((each) => (each.seq === seq ? { ...each, items } : each)) };
}

let lastGeneration = 0;

/**
 * Nothing loaded yet for a conversation: the next ask is for the newest part. Each start gets a generation this page
 * never gave before, so a reply asked before the conversation was left and opened again, or before a reconnect asked
 * again from the newest, is never taken.
 */
export function freshEarlier(key: string): EarlierMessages {
	lastGeneration += 1;
	return { key, parts: [], oldest: null, more: true, generation: lastGeneration };
}

/**
 * Whether a reply to an ask for earlier messages, made when the page held `asked`, still belongs to what it holds now:
 * the same conversation, and no ask again from the newest since.
 */
export function earlierReplyStillWanted(now: EarlierMessages | null, asked: EarlierMessages): now is EarlierMessages {
	return now?.key === asked.key && now.generation === asked.generation;
}

/**
 * What the page holds once a reply comes in to an ask made when it held `asked`: the part the reply brings, with
 * whether an older one may follow it, or null for "none older than the part asked below". The scroll-back ask and the
 * ask for a part that just closed both land here, in either order: parts stay in number order, a part already held
 * changes nothing, and the next ask starts below the lowest held, with the `more` of the reply that brought it.
 */
export function earlierWithReply(now: EarlierMessages | null, asked: EarlierMessages, part: EarlierPart | null, more: boolean): EarlierMessages | null {
	if (!earlierReplyStillWanted(now, asked)) return now;
	if (!part) return now.oldest === asked.oldest ? { ...now, more: false } : now;
	if (now.parts.some((each) => each.seq === part.seq)) return now;
	const lowest = now.oldest === null || part.seq < now.oldest;
	return { ...now, parts: [...now.parts, part].sort((a, b) => a.seq - b.seq), oldest: lowest ? part.seq : now.oldest, more: lowest ? more : now.more };
}
