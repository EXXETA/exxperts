import { useSyncExternalStore } from "react";
import type { SetupProgress } from "../voice/setup";

/**
 * The one recording that is read right now, wherever in the app the person is: a room that is left goes on with it. What is
 * done is kept by the server (call-notes/store.ts there); this is only what goes on.
 */
export type NotesNow =
	| { is: "off" }
	/** What understands speech is fetched, just this once. */
	| { is: "setup"; roomId: string; roomName: string; progress: SetupProgress | null }
	/** A recording is read; `at` of its `length` in seconds is understood. */
	| { is: "reading"; roomId: string; roomName: string; file: string; at: number; length: number }
	/** Read to its end: the last words are still being understood, then the room's AI writes. */
	| { is: "ending"; roomId: string; roomName: string; seconds: number; id: string }
	/** Written while the person was elsewhere: they wait in their room. */
	| { is: "written"; roomId: string; roomName: string };

let now: NotesNow = { is: "off" };
const listeners = new Set<() => void>();

export const notesNow = (): NotesNow => now;
export function setNotesNow(next: NotesNow): void {
	now = next;
	for (const listener of listeners) listener();
}
export const useNotesNow = (): NotesNow => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, notesNow);
