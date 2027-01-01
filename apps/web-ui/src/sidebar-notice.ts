import { useSyncExternalStore } from "react";
import { noticeTimeout } from "./notice-timeout";

/** What the list of rooms just did, with the way back. The column is drawn anew by each screen, so it is kept here. */
export interface SidebarNotice {
	text: string;
	sub?: string;
	failed?: boolean;
	undo?:
		| { does: "rename"; roomId: string; name: string }
		| { does: "restore"; roomId: string; /** The room was open: Undo goes back into it. */ reopen: boolean; /** Puts back what archiving took from this page. */ putBack: () => void };
}

let shown: SidebarNotice | null = null;
let callOff: (() => void) | null = null;
const listeners = new Set<() => void>();

export function showSidebarNotice(next: SidebarNotice | null): void {
	callOff?.();
	callOff = next ? noticeTimeout(() => showSidebarNotice(null), next.failed ? 10_000 : 8_000) : null;
	shown = next;
	for (const listener of [...listeners]) listener();
}

export function useSidebarNotice(): SidebarNotice | null {
	return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => shown);
}
