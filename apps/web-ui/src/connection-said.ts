import { useSyncExternalStore } from "react";

// Whether the page says, in its one line for it, that it has lost its server. The line stands in the chat or at the
// page's foot; what else is on screen then neither says it again nor claims to know what a room does now.

let said = false;
const watchers = new Set<() => void>();
export function setConnectionSaid(is: boolean): void {
	if (said === is) return;
	said = is;
	// For what only turns or shimmers to say that it works: 15-message-states.css lets it stand still.
	document.documentElement.toggleAttribute("data-connection-said", is);
	for (const watcher of watchers) watcher();
}
const watch = (watcher: () => void): (() => void) => {
	watchers.add(watcher);
	return () => { watchers.delete(watcher); };
};
export const useConnectionSaid = (): boolean => useSyncExternalStore(watch, () => said, () => false);

/** The page tries again after one second and after three: a loss that one of the two mends is not worth a word. */
export const LOSS_SAID_AFTER_MS = 3_500;

/** In place of "Thinking" or a step that runs: the server may still be at it, or may have stopped with it. */
export const CANT_SEE_WORK = "Can't see whether this is still running.";
