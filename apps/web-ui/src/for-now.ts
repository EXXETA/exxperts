// A chat that went on with another AI because its own didn't answer: which one it left, and when that one can be asked again.
// The way back is offered then, in one line, and not before: until then it would only be in the way. Kept in this browser.

import { useEffect, useState } from "react";
import { AFTER_THE_LIMIT_MS } from "../../web-server/src/run-after-limit";
import type { FailureCause, QuotaWay } from "./turn-failure-line";
import type { RoomModelLock } from "./types";

export interface ForNow {
	readonly conversation: string;
	/** The AI the chat left, and its name. */
	readonly from: RoomModelLock;
	readonly name: string;
	/** The one that answers meanwhile. */
	readonly to: RoomModelLock;
	readonly toName: string;
	/** When the first may be asked again: known, as with a plan's limit, or a guess. Absent after a refused sign-in or key, which says so itself. */
	readonly at?: number;
	readonly sure?: true;
}

const KEPT = "exxperts.for-now";
/** An AI that was busy or away is worth another try by then; nothing says whether it is back. */
const MAY_BE_BACK_MS = 30 * 60_000;
/** Credit is the person's to add. */
const CREDIT_MAY_BE_BACK_MS = 24 * 60 * 60_000;
/** When an AI that failed so may be asked again. */
export function mayAskAgain(cause: FailureCause | "signed-out" | undefined, way?: QuotaWay): { at?: number; sure?: true } {
	if (cause === "signed-out") return {};
	if (way?.kind === "sign-in" && way.resetsAt) return { at: Date.parse(way.resetsAt) + AFTER_THE_LIMIT_MS, sure: true };
	return { at: Date.now() + (cause === "quota" ? CREDIT_MAY_BE_BACK_MS : MAY_BE_BACK_MS) };
}
const MOST = 50;
const same = (a: RoomModelLock, b: RoomModelLock) => a.provider === b.provider && a.model === b.model;

function kept(): ForNow[] {
	try {
		const read = JSON.parse(localStorage.getItem(KEPT) ?? "[]") as unknown;
		return Array.isArray(read) ? read.filter((entry): entry is ForNow => typeof entry?.conversation === "string" && typeof entry.name === "string" && typeof entry.from?.provider === "string" && typeof entry.to?.provider === "string") : [];
	} catch {
		return [];
	}
}

/** `ready`: whether the AI it left is signed in and taken. `switching`: the chat is on its way to another one. */
export function useForNow(chat: { readonly conversationId: string; readonly model: RoomModelLock } | null, switching: boolean, ready: (lock: RoomModelLock) => boolean) {
	const [list, setList] = useState<readonly ForNow[]>(kept);
	const [, look] = useState(0);
	const change = (next: readonly ForNow[]) => {
		setList(next);
		try { if (next.length) localStorage.setItem(KEPT, JSON.stringify(next)); else localStorage.removeItem(KEPT); } catch {}
	};
	const here = chat ? list.find((entry) => entry.conversation === chat.conversationId) : undefined;
	const drop = () => { if (here) change(list.filter((entry) => entry !== here)); };
	// Once it answered there, a chat on any other AI was moved by the person: there is no way back to offer.
	const [arrived, setArrived] = useState(false);
	const there = !!here && !!chat && same(chat.model, here.to);
	useEffect(() => { setArrived(there); }, [here?.conversation, here?.to.model]);
	useEffect(() => { if (there) setArrived(true); else if (here && arrived && !switching) drop(); }, [there, arrived, switching]);
	/** The way back of a chat on `model`, once there is one. */
	const backOf = (conversation: string, model: RoomModelLock): ForNow | null => list.find((entry) => entry.conversation === conversation && same(model, entry.to) && !(entry.at !== undefined && entry.at > Date.now()) && ready(entry.from)) ?? null;
	const waits = here?.at !== undefined && here.at > Date.now() ? here.at : null;
	useEffect(() => {
		if (waits === null) return;
		const timer = window.setInterval(() => look((count) => count + 1), 30_000);
		return () => window.clearInterval(timer);
	}, [waits]);
	return {
		wentOn: (entry: ForNow) => change([...list.filter((other) => other.conversation !== entry.conversation), entry].slice(-MOST)),
		drop,
		backOf,
		back: chat && !switching ? backOf(chat.conversationId, chat.model) : null,
	};
}
