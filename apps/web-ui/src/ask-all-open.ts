import { useSyncExternalStore } from "react";
import { setDraft } from "./ask-your-rooms-store";

/** Whether the window that asks all rooms (ask-all-rooms.tsx) is open. Apart from it, so the search and any page open it with one call. */
let open = false, begins = "";
const listeners = new Set<() => void>();
const set = (next: boolean): void => {
	if (open === next) return;
	open = next;
	for (const listener of [...listeners]) listener();
};

/** `words`: a question already typed somewhere else, which is asked at once. Without any, what was left unsent there still stands in the box. */
export function openAskAll(words = ""): void {
	begins = words.trim();
	if (begins) setDraft(begins);
	set(true);
}
export const closeAskAll = (): void => set(false);
export const useAskAllOpen = (): boolean => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => open);
/** The question it opened with, given once. */
export function askAllBegins(): string {
	const words = begins;
	begins = "";
	return words;
}
