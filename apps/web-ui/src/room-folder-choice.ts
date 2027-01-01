import { useSyncExternalStore } from "react";

/** What became of the last change to a room's folder: one line at the message box. */
export interface FolderNotice { text: string; sub?: string; failed?: boolean; action?: { label: string; run: () => void } }
let shown: FolderNotice | null = null;
const listeners = new Set<() => void>();
export function showFolderNotice(next: FolderNotice | null): void {
	shown = next;
	for (const listener of [...listeners]) listener();
}
export const useFolderNotice = (): FolderNotice | null => useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => shown);
