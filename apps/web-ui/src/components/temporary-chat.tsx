import { useState } from "react";
import { fetchJson } from "../api";
import { knownUserName } from "../known-user-name";
import { fetchPersistentRoomLifecycleCounts } from "../persistent-room-management-api";
import type { PersistentAgentCreateRequest, PersistentAgentId } from "../types";
import { confirmChoice } from "./confirm-dialog";

/** A chat that notes nothing and goes for good, with its files, once it is ended or exxperts closes (web-server temporary-chats.ts). */
export const TEMPORARY_CHAT = "Temporary chat";
export const TEMPORARY_CHAT_LINE = "Nothing here is noted. The chat and its files are deleted when you end it or close exxperts.";
/** Beside its button in the New room window. */
export const TEMPORARY_CHAT_SHORT = "Notes nothing, and is deleted when you end it.";
export const END_AND_DELETE = "End and delete";

/** What makes one, where the person's name is known; else null, and the New room window asks for it. */
export async function temporaryChatRequest(): Promise<PersistentAgentCreateRequest | null> {
	const userName = await knownUserName();
	return userName ? { displayName: TEMPORARY_CHAT, userName, temporary: true } : null;
}

/** `folderLeft`: its files are still there, at this place where the page may know it. */
export const endTemporaryChat = (id: PersistentAgentId): Promise<{ folderLeft?: string | true }> =>
	fetchJson(`/api/persistent-agents/${encodeURIComponent(id)}/end-temporary`, { method: "POST" });

export function temporaryChatEnded(folderLeft: string | true | undefined): string {
	if (!folderLeft) return "The temporary chat is deleted.";
	return folderLeft === true ? "The temporary chat is deleted, but not its files: one may still be open. They are on the computer that runs exxperts. exxperts deletes them when it next starts, unless they have changed by then." : `The temporary chat is deleted, but not its files: one may still be open. They are in ${folderLeft}. exxperts deletes them when it next starts, unless they have changed by then.`;
}

/** Words go at one press, as the button says. Files may be work the person wants, so those are asked about first. */
export async function sureToEnd(id: PersistentAgentId): Promise<boolean> {
	const read = await fetchPersistentRoomLifecycleCounts(id).catch(() => null);
	const files = read?.counts && !read.filesUncounted ? read.counts.files + (read.ownFolder?.files ?? 0) : null;
	if (files === 0) return true;
	return await confirmChoice({
		title: "End this chat and delete its files?",
		body: files === null ? "Any files in it go too. This cannot be undone." : files === 1 ? "The 1 file in it goes too. This cannot be undone." : read?.ownFolder?.more ? `The more than ${files} files in it go too. This cannot be undone.` : `The ${files} files in it go too. This cannot be undone.`,
		confirmLabel: END_AND_DELETE,
		cancelLabel: "Keep it",
		danger: true,
	}) !== "cancel";
}

/** At the start of the chat: what it is, and its end. */
export function TemporaryChatStart({ onEnd }: { /** None on a device that may only look. */ onEnd?: () => Promise<void> }) {
	const [ending, setEnding] = useState(false);
	return (
		<div className="temporary-chat">
			<p>{TEMPORARY_CHAT_LINE}</p>
			{onEnd && <button type="button" className="rs-btn rs-btn-sm" disabled={ending} onClick={() => { setEnding(true); void onEnd().finally(() => setEnding(false)); }}>{ending ? "Deleting…" : END_AND_DELETE}</button>}
		</div>
	);
}
