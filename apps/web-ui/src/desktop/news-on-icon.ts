import { useEffect } from "react";
import { roomActivityMark } from "../components/launcher-room-card";
import { showOnIcon } from "../phone/notifications";
import { failedUnseen } from "../room-row-words";
import type { PersistentAgentStatus } from "../types";
import { inSmallWindow, shell } from "./shell";

/** The number on the app's icon, in the Dock or the taskbar: the rooms that wait for the person or have something new, as the list of rooms marks them. `here`: the open room. */
export function useNewsOnIcon(statuses: readonly PersistentAgentStatus[], ready: ReadonlySet<string>, due: ReadonlySet<string>, here: string | null): void {
	const count = statuses.filter((status) => {
		const mark = roomActivityMark(status, ready.has(status.id), false);
		return status.exists && (mark === "input-needed" || mark === "answer-ready" || due.has(status.id) || (failedUnseen(status) && status.id !== here));
	}).length;
	useEffect(() => {
		if (!shell() || inSmallWindow()) return;
		const show = () => showOnIcon(count);
		show();
		// Windows makes a new place in the taskbar, without the number, for a window that comes back.
		document.addEventListener("visibilitychange", show);
		return () => document.removeEventListener("visibilitychange", show);
	}, [count]);
}
