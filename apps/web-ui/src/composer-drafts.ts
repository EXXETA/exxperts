import { signOutPressed } from "./api";
import type { BoxDraft } from "./outgoing-messages";
import { fetchRemoteClientContext, mayBeOnSharedServer, pagePersonId } from "./remote-client-context";

/** A draft parked when this page left a room, with the conversation it was typed in. */
export interface RoomDraft {
	box: BoxDraft;
	conversationId: string | null;
}

// This tab's own storage: it outlives a reload and ends with the tab, and two windows never overwrite each other's words.
const STORAGE_KEY = "exxperts-unsent-words";

// A page that may be on a shared server and does not know whose it is neither keeps words nor brings any back.
const personUnknown = () => mayBeOnSharedServer() && pagePersonId() === null;

// Until this page has read what the last one kept, that stays as it is, and this page's words can't be kept.
let read = false;

/** As the page goes away: what was typed and not sent, by room, for the page that comes after it. False when they
 *  can't be kept (more than the tab's storage holds, or a page that doesn't know whose it is): they live only on this
 *  page then. */
export function keepDrafts(drafts: ReadonlyMap<string, RoomDraft>): boolean {
	if (!read) return drafts.size === 0 || signOutPressed();
	try {
		if (drafts.size === 0 || signOutPressed()) sessionStorage.removeItem(STORAGE_KEY);
		else sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ person: pagePersonId(), drafts: [...drafts] }));
		return true;
	} catch {
		// An older copy left in place would bring back words since sent or changed.
		try {
			sessionStorage.removeItem(STORAGE_KEY);
		} catch {}
		return false;
	}
}

/** What the page before this one kept. On a shared server only the person who typed it gets it: another may have signed in since. */
export async function keptDrafts(): Promise<Array<[string, RoomDraft]>> {
	await fetchRemoteClientContext();
	if (personUnknown()) return [];
	read = true;
	try {
		const kept = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null") as { person: string | null; drafts: Array<[string, RoomDraft]> } | null;
		sessionStorage.removeItem(STORAGE_KEY);
		return kept?.person === pagePersonId() && Array.isArray(kept.drafts) ? kept.drafts.filter((entry) => Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1]?.box?.text === "string") : [];
	} catch {
		return [];
	}
}
