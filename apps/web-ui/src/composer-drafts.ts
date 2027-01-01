import { apiFetch, signOutPressed } from "./api";
import { type BoxDraft, NO_NOTE } from "./outgoing-messages";
import { joinQuotes } from "./reply-box";
import { readReplyQuotes, type ReplyQuote } from "./reply-quote";
import { fetchRemoteClientContext, knownRemoteClientContext, mayBeOnSharedServer, pageData, pagePersonId } from "./remote-client-context";

/** A draft parked when this page left a room, with the conversation it was typed in. */
export interface RoomDraft {
	box: BoxDraft;
	conversationId: string | null;
	/** From a window closed since: what became of its conversation meanwhile, this page doesn't know yet. */
	left?: true;
}

/** A message sent, or waiting to go, that the server had not named yet as its page went away. */
export interface KeptSend {
	id: string;
	text: string;
	files: string[];
	room: string;
	conversation: string;
	memoryOff: boolean;
	quotes?: readonly ReplyQuote[];
	/** The held messages it was sent in place of. */
	inPlaceOf?: readonly string[];
}

/** What a page leaves for the one that comes after it. */
export interface KeptWords {
	drafts: Array<[string, RoomDraft]>;
	sends: KeptSend[];
}

// All of it is kept under the mark of the data it was typed for: another profile, open at the same address after a switch,
// may have a room of the same id. What stands under no mark is from before there was one (theirs).
const underMark = (key: string): string => { const data = pageData(); return data === null ? key : `${key} ${data}`; };

// This tab's own storage: it outlives a reload and ends with the tab, and two windows never overwrite each other's words.
const STORAGE_KEY = "exxperts-unsent-words";

// On the person's own computer or phone a second copy outlives the window, one for each page: a window closed or an app
// quit loses nothing. A page takes over what a page now gone left, and never what another open window holds; which of
// them is open is told by a lock each page has for as long as it lives, or, over plain http, where a browser gives no
// locks, by asking. On a shared server the computer may be anyone's.
const LEFT_KEY = "exxperts-left-words";
const LEFT_FOR_MS = 30 * 86_400_000;
const PAGE = Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("");
/** How long the other pages have to say that they are open. */
const ANSWER_MS = 200;
let outlives = false;
const leftBy = (page: string): string => `${underMark(LEFT_KEY)} ${page}`;

type Left = { at: number; drafts: Array<[string, RoomDraft]>; sends?: KeptSend[] };

const isDraft = (entry: unknown): entry is [string, RoomDraft] => Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1]?.box?.text === "string";

const sendsIn = (kept: unknown): KeptSend[] => (Array.isArray(kept) ? kept : []).flatMap((send): KeptSend[] => {
	const { id, text, files, room, conversation, memoryOff, quotes, inPlaceOf } = (send ?? {}) as Partial<Record<keyof KeptSend, unknown>>;
	if (typeof id !== "string" || typeof text !== "string" || typeof room !== "string" || typeof conversation !== "string") return [];
	const strings = (list: unknown) => (Array.isArray(list) ? list.filter((name): name is string => typeof name === "string") : []);
	return [{ id, text, files: strings(files), room, conversation, memoryOff: memoryOff === true, quotes: readReplyQuotes(quotes), inPlaceOf: strings(inPlaceOf) }];
});

function keepLeft(drafts: ReadonlyMap<string, RoomDraft>, sends: readonly KeptSend[]): void {
	if (!outlives) return;
	try {
		if (drafts.size === 0 && sends.length === 0) localStorage.removeItem(leftBy(PAGE));
		else localStorage.setItem(leftBy(PAGE), JSON.stringify({ at: Date.now(), drafts: [...drafts], sends: [...sends] } satisfies Left));
	} catch {
		// The tab's own copy has them. An older one here would bring back words since sent.
		try { localStorage.removeItem(leftBy(PAGE)); } catch {}
	}
}

/**
 * The pages open now, by their keys. A phone that opens exxperts over plain http has no locks, so there the pages ask
 * each other; one the phone has put to sleep doesn't answer, and its words then stand in both.
 */
async function openPages(): Promise<ReadonlySet<string>> {
	if (navigator.locks) {
		void navigator.locks.request(leftBy(PAGE), () => new Promise<never>(() => {})).catch(() => {});
		return new Set((await navigator.locks.query()).held?.flatMap((lock) => lock.name ?? []));
	}
	const open = new Set<string>();
	const pages = new BroadcastChannel("exxperts-open-pages");
	pages.onmessage = ({ data }) => {
		if (data === "who?") pages.postMessage(leftBy(PAGE));
		else if (typeof data === "string") open.add(data);
	};
	pages.postMessage("who?");
	if (Object.keys(localStorage).some((key) => key.startsWith(LEFT_KEY))) await new Promise((resolve) => setTimeout(resolve, ANSWER_MS));
	return open;
}

/**
 * What was kept under no mark, as every version before it did: with one profile it is that one's. Among several, only what
 * was typed in a conversation that is here, and `back` gets the rest, for the profile it is from.
 */
async function theirs<T extends { drafts: Array<[string, RoomDraft]>; sends?: unknown }>(kept: T, back: (rest: T) => void): Promise<T> {
	if (mayBeOnSharedServer() || knownRemoteClientContext()?.onlyData) return kept;
	const drafts = Array.isArray(kept.drafts) ? kept.drafts.filter(isDraft) : [], sends = sendsIn(kept.sends);
	const isHere = async (room: string, conversation: string | null): Promise<boolean> => conversation !== null && (await apiFetch(`/api/persistent-agents/${encodeURIComponent(room)}/threads/${encodeURIComponent(conversation)}`).catch(() => null))?.ok === true;
	const [draftsHere, sendsHere] = await Promise.all([Promise.all(drafts.map(([room, { conversationId }]) => isHere(room, conversationId))), Promise.all(sends.map(({ room, conversation }) => isHere(room, conversation)))]);
	const some = (here: boolean): T => ({ ...kept, drafts: drafts.filter((_draft, at) => draftsHere[at] === here), sends: sends.filter((_send, at) => sendsHere[at] === here) });
	const rest = some(false);
	if (rest.drafts.length + (rest.sends as unknown[]).length > 0) back(rest);
	return some(true);
}

/** What pages now gone left, the newest first, taken over by this one. `before`: the page this tab held last, whose words the tab gave back itself. */
async function takeLeft(before: string | undefined): Promise<KeptWords> {
	if (mayBeOnSharedServer()) return { drafts: [], sends: [] };
	try {
		const open = await openPages();
		outlives = true;
		if (before) localStorage.removeItem(leftBy(before));
		const left: Left[] = [];
		for (const key of Object.keys(localStorage)) {
			if (!key.startsWith(`${LEFT_KEY} `) || key === leftBy(PAGE) || open.has(key)) continue;
			let kept: Left | null = null;
			try {
				kept = JSON.parse(localStorage.getItem(key) ?? "null") as Left | null;
			} catch {}
			const holds = kept !== null && Array.isArray(kept.drafts) && Date.now() - kept.at < LEFT_FOR_MS, unmarked = key.split(" ").length === 2;
			// Another profile's: it waits for that one, as long as any. A page that doesn't know its own mark can't tell whose it is.
			if (holds && !unmarked && (pageData() === null || !key.startsWith(`${underMark(LEFT_KEY)} `))) continue;
			let rest: Left | null = null;
			if (holds) left.push(unmarked ? await theirs(kept!, (others) => { rest = others; }) : kept!);
			if (rest) localStorage.setItem(key, JSON.stringify(rest)); else localStorage.removeItem(key);
		}
		left.sort((a, b) => b.at - a.at);
		return {
			drafts: left.flatMap(({ drafts }) => drafts.filter(isDraft).map(([room, draft]): [string, RoomDraft] => [room, { ...draft, left: true }])),
			sends: left.flatMap(({ sends }) => sendsIn(sends)),
		};
	} catch {
		return { drafts: [], sends: [] };
	}
}

// A page that may be on a shared server and does not know whose it is neither keeps words nor brings any back.
const personUnknown = () => mayBeOnSharedServer() && pagePersonId() === null;

// Until this page has read what the last one kept, that stays as it is, and this page's words can't be kept.
let read = false;

/** As the page goes away: what was typed and not sent, by room, and the sends no server list named yet, for the page
 *  that comes after it. False when they can't be kept (more than the tab's storage holds, or a page that doesn't know whose it is): they live only on this
 *  page then. `goesWithApp`: the room is a temporary chat. */
export function keepWords(drafts: ReadonlyMap<string, RoomDraft>, sends: readonly KeptSend[], goesWithApp: (room: string) => boolean = () => false): boolean {
	const none = drafts.size === 0 && sends.length === 0;
	if (!read) return none || signOutPressed();
	// A temporary chat is deleted as exxperts closes: its words stay with the tab, and never outlive the window.
	const lasting = new Map([...drafts].filter(([room]) => !goesWithApp(room))), lastingSends = sends.filter(({ room }) => !goesWithApp(room));
	keepLeft(lasting, lastingSends);
	const key = underMark(STORAGE_KEY);
	try {
		if (none || signOutPressed()) sessionStorage.removeItem(key);
		else sessionStorage.setItem(key, JSON.stringify({ person: pagePersonId(), page: PAGE, drafts: [...drafts], sends }));
		return true;
	} catch {
		// An older copy left in place would bring back words since sent or changed.
		try {
			sessionStorage.removeItem(key);
		} catch {}
		return false;
	}
}

/** What the page before this one kept, the newest first: a room written in in two windows, closed since, has two drafts. On a shared server only the person who typed it gets it: another may have signed in since. */
export async function keptWords(): Promise<KeptWords> {
	await fetchRemoteClientContext();
	if (personUnknown()) return { drafts: [], sends: [] };
	type Kept = { person: string | null; page?: string; drafts: Array<[string, RoomDraft]>; sends?: unknown };
	const take = (key: string): Kept | null => {
		try {
			const kept = JSON.parse(sessionStorage.getItem(key) ?? "null") as Kept | null;
			sessionStorage.removeItem(key);
			return kept;
		} catch {
			return null;
		}
	};
	const takeUnmarked = async (key: string): Promise<Kept | null> => {
		try {
			const kept = JSON.parse(sessionStorage.getItem(key) ?? "null") as Kept | null;
			let rest: Kept | null = null;
			const ours = kept && (await theirs(kept, (others) => { rest = others; }));
			if (rest) sessionStorage.setItem(key, JSON.stringify(rest)); else sessionStorage.removeItem(key);
			return ours;
		} catch {
			sessionStorage.removeItem(key);
			return null;
		}
	};
	const kept = take(underMark(STORAGE_KEY));
	const unmarked = pageData() === null ? null : await takeUnmarked(STORAGE_KEY);
	const own = [kept, unmarked].filter((each): each is Kept => each?.person === pagePersonId());
	const left = await takeLeft(kept?.page);
	read = true;
	return { drafts: [...own.flatMap(({ drafts }) => (Array.isArray(drafts) ? drafts.filter(isDraft) : [])), ...left.drafts], sends: [...own.flatMap(({ sends }) => sendsIn(sends)), ...left.sends] };
}

/**
 * One draft for each room, of all that were kept (keptWords): a box holds one, and none may be lost, so what was begun in
 * two windows stands in it one under the other, the older first. Words of a conversation since forgotten stay away.
 */
export async function oneDraftEach(kept: ReadonlyArray<[string, RoomDraft]>, forgotten: (room: string, conversation: string) => Promise<boolean>): Promise<Array<[string, RoomDraft]>> {
	const rooms = new Map<string, RoomDraft[]>();
	for (const [room, draft] of kept) rooms.set(room, [...(rooms.get(room) ?? []), draft]);
	return Promise.all([...rooms].map(async ([room, all]): Promise<[string, RoomDraft]> => {
		if (all.length === 1) return [room, all[0]!];
		const gone = await Promise.all(all.map(({ conversationId }) => (conversationId ? forgotten(room, conversationId) : false)));
		const stays = all.filter((_draft, at) => !gone[at]);
		return [room, stays.length > 0 ? stays.reduce(joined) : all[0]!];
	}));
}

/** Whether `text` has all of `words` and goes on from there: the same words, further written. "approve" inside "Do not approve" is another draft. */
function goesOn(text: string, words: string): boolean {
	const all = `\n\n${text.trim()}\n`;
	for (let at = all.indexOf(`\n\n${words}`); at !== -1; at = all.indexOf(`\n\n${words}`, at + 1)) if (/^\s/.test(all.slice(at + 2 + words.length)) || words === "") return true;
	return false;
}

/** Two drafts of one room in one box. */
export function joined(newer: RoomDraft, older: RoomDraft): RoomDraft {
	const [now, before] = [newer.box, older.box];
	// The same words, further written in one of the two.
	const text = goesOn(now.text, before.text.trim()) ? now.text : goesOn(before.text, now.text.trim()) ? before.text : `${before.text.trimEnd()}\n\n${now.text}`;
	return { ...newer, box: { ...now, text, quotes: joinQuotes(before.quotes, now.quotes), ...placeOfBoth(now, before) } };
}

/** Words for one place never go to the other's: where the two boxes differ, all of it is the room's until the person says otherwise. */
export function placeOfBoth(one: BoxDraft, other: BoxDraft): Partial<BoxDraft> {
	const same = one.asking === other.asking && JSON.stringify(one.note ?? NO_NOTE) === JSON.stringify(other.note ?? NO_NOTE) && JSON.stringify(one.answers ?? null) === JSON.stringify(other.answers ?? null);
	return same ? {} : { asking: null, note: NO_NOTE, answers: null };
}
