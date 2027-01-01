import { useEffect, useSyncExternalStore } from "react";
import { type AppRoute, appRouteHash, parseAppRouteHash } from "./app-route";
import type { RoomJob } from "./room-jobs";

/**
 * From a finished job to its report beside the chat of its room, wherever it was pressed: the room opens first when
 * another page or room is on screen, and the report knows the page it was opened from, for the way back.
 */
export interface OpenReport { roomId: string; jobId: string; from?: AppRoute; /** Words found in it, to be marked where they stand. */ words?: string }

let wanted: OpenReport | null = null;
const listeners = new Set<() => void>();
const set = (next: OpenReport | null): void => {
	wanted = next;
	for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
};

/** What had the keys as the report was asked for: once it shows, a narrow window has hidden that with the rest of the chat. */
let opener: Element | null = null;
export const reportOpener = (): Element | null => opener;

/** Where in the history that page stands, for the way back to be the browser's own Back. */
let pageAt: number | null = null;
const placeInHistory = (): number | null => (typeof window.history.state?.appIndex === "number" ? window.history.state.appIndex : null);

export function openReport(job: Pick<RoomJob, "roomId" | "id">, words?: string): void {
	opener = document.activeElement;
	pageAt = placeInHistory();
	const here = parseAppRouteHash(window.location.hash);
	const inRoom = here?.screen === "room" && here.agentId === job.roomId && !here.linked;
	set({ roomId: job.roomId, jobId: job.id, ...(inRoom || !here ? {} : { from: here }), ...(words ? { words } : {}) });
	if (!inRoom) window.location.hash = appRouteHash({ screen: "room", agentId: job.roomId });
}

/** Hands the wanted report to the page once its room's chat is on screen. Going anywhere else first lets it go. */
export function useWantedReport(roomId: string | null, show: (report: OpenReport) => void): void {
	const report = useSyncExternalStore(subscribe, () => wanted);
	useEffect(() => {
		if (!report) return;
		if (roomId === report.roomId) {
			set(null);
			return show(report);
		}
		const left = () => {
			const here = parseAppRouteHash(window.location.hash);
			if (here?.screen !== "room" || here.agentId !== report.roomId) set(null);
		};
		window.addEventListener("hashchange", left);
		return () => window.removeEventListener("hashchange", left);
	}, [report, roomId]);
}

/** How long the page the report was opened from may take to show its button again. */
const BUTTON_COMES_WITHIN_MS = 3_000;

/** Back to the page the report was opened from, with the keys on the button that opened it, as from any window. A key or a press meanwhile keeps them where the person put them. */
export function leaveReport(from: AppRoute, jobId: string): void {
	// Not that page once more on top: the next Back would open the room again.
	if (pageAt !== null && placeInHistory() === pageAt + 1) window.history.back();
	else window.location.hash = appRouteHash(from);
	const until = Date.now() + BUTTON_COMES_WITHIN_MS;
	let taken = false;
	const take = () => { taken = true; };
	const look = () => {
		// The room, whose list has such a button too, stays on screen until the other page is there.
		const button = document.querySelector(".report-pane") ? undefined : [...document.querySelectorAll<HTMLElement>(`[data-opens-report="${CSS.escape(jobId)}"]`)].find((each) => each.getClientRects().length > 0);
		if (!button && !taken && Date.now() < until) return void window.setTimeout(look, 60);
		document.removeEventListener("keydown", take, true);
		document.removeEventListener("pointerdown", take, true);
		if (!taken) button?.focus();
	};
	// Once the key that led here has been heard by all.
	window.setTimeout(() => {
		document.addEventListener("keydown", take, true);
		document.addEventListener("pointerdown", take, true);
		look();
	});
}

/** What the way back is called. */
export const backFromReport = (from: AppRoute | undefined): string => (from?.screen === "scheduled" ? "Back to Scheduled" : from ? "Back to where you were" : "Back to the chat");
