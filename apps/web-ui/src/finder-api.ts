import type { FindView } from "../../web-server/src/find-view";
import { fetchJson } from "./api";
import { LOCAL_ACTION } from "./components/folder-files";
import type { FinderDays } from "./finder-days";

export type { FindView, FoundFile, FoundMessage, FoundNote, FoundWords } from "../../web-server/src/find-view";

/** How many of each to list, where more than the first few are wanted. */
export type FindShown = { notes?: number; messages?: number; files?: number; ofDays?: number };

export function findEverywhere(words: string, days: FinderDays | null, shown: FindShown, signal: AbortSignal): Promise<FindView> {
	const asked = new URLSearchParams({ q: words });
	if (shown.notes) asked.set("notes", String(shown.notes));
	if (shown.messages) asked.set("messages", String(shown.messages));
	if (shown.files) asked.set("files", String(shown.files));
	if (days) {
		asked.set("days", days.spans.map((span) => span.join("-")).join(","));
		asked.set("rest", days.rest);
		if (shown.ofDays) asked.set("dayed", String(shown.ofDays));
	}
	return fetchJson<FindView>(`/api/find?${asked}`, { signal, headers: LOCAL_ACTION });
}

/** The server reads the rooms' words before the first letter is typed. Nothing waits for it, and a failure shows with the first search. */
export function warmFinder(): void {
	void fetchJson("/api/find?q=", { headers: LOCAL_ACTION }).catch(() => {});
}
