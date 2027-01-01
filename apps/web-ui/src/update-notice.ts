import { useEffect, useState } from "react";

/**
 * Update notice, page side. The desktop shell looks for a newer release at
 * startup and every six hours and writes what it knows into this page (a
 * property for a page that renders after the push, an event for one already on
 * screen). In a browser tab nothing ever writes it and the hook stays empty,
 * which is the honest answer there: a browser cannot install anything.
 *
 * The shell's string is treated as untrusted anyway and must look like a
 * version number before it reaches the page, so no global set by anything
 * else can put text in front of the user.
 */
export type UpdateSnapshot = { available: string | null; current: string; putOff?: boolean };

const UPDATE_EVENT = "exxperts:update";

export type UpdateNotice = {
	/** The version on offer, or null when there is nothing to offer. */
	available: string | null;
	/** "Later" was said to this version: nothing outside Settings speaks of it until the next start. */
	putOff: boolean;
};

const NOTHING: UpdateNotice = { available: null, putOff: false };

function noticeOf(snapshot: UpdateSnapshot | undefined): UpdateNotice {
	const version = snapshot?.available;
	return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) ? { available: version, putOff: snapshot?.putOff === true } : NOTHING;
}

const readPushed = (): UpdateNotice => noticeOf((window as unknown as { __exxpertsUpdate?: UpdateSnapshot }).__exxpertsUpdate);

export function useUpdateNotice(): UpdateNotice {
	const [notice, setNotice] = useState<UpdateNotice>(readPushed);
	useEffect(() => {
		const onUpdate = (event: Event) => setNotice(noticeOf((event as CustomEvent<UpdateSnapshot>).detail));
		window.addEventListener(UPDATE_EVENT, onUpdate);
		// A push that landed between the first render and this effect would
		// otherwise be missed entirely.
		setNotice(readPushed());
		return () => window.removeEventListener(UPDATE_EVENT, onUpdate);
	}, []);
	return notice;
}

/**
 * Asks the shell for its update window (the same navigation the focus and
 * task-done links use: the shell cancels it and the page stays).
 */
export function requestUpdate(): void {
	window.location.href = "exxperts://update";
}
