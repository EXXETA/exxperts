import { useEffect, useRef, useState } from "react";
import { apiFetch, ApiRequestError } from "../api";
import { confirmThenForget } from "../forget-clears";
import { CONVERSATION_DELETED_LINE, CONVERSATION_NOT_DELETED, DELETE_CONVERSATION, DELETE_CONVERSATION_ROW_LINE } from "../forget-clears-words";
import { useRemoteClientContext } from "../remote-client-context";
import type { PersistentAgentMementoBoundaryResponse, PersistentAgentStatus } from "../types";
import { modelDisplayName, modelTooltipName } from "../model-names";
import { RsInfo } from "./rs-info";
import { PaneHeader } from "./pane-header";
import { useSettingsLookNext } from "../settings-look";
import { useRoomReadOnly } from "../room-read-only";

/** Forget, with the key of what the person was shown it clears (`clears`, forget-clears.ts): on the desktop, Delete conversation with the saved summaries it counted. */
async function applyMemento(agentId: string, conversationId: string, clears: string | null | undefined, shared: boolean): Promise<PersistentAgentMementoBoundaryResponse> {
	const response = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/memento`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ conversationId, ...(clears !== undefined ? { clears } : {}) }),
	});
	const text = await response.text();
	let payload: unknown = null;
	try { payload = text.trim() ? JSON.parse(text) : null; } catch { payload = text; }
	if (!response.ok) {
		const { error, code, details } = payload && typeof payload === "object" ? (payload as { error?: unknown; code?: unknown; details?: unknown }) : {};
		throw new ApiRequestError(typeof error === "string" && error.trim() ? error.trim() : shared ? `Failed to forget this conversation (${response.status}).` : CONVERSATION_NOT_DELETED, response.status, typeof code === "string" ? code : undefined, details);
	}
	return payload as PersistentAgentMementoBoundaryResponse;
}

function sessionModelLabel(status: PersistentAgentStatus): { name: string; title: string } | null {
	const model = status.runtime.model;
	if (!model) return null;
	const input = { model: model.model, modelLabel: model.label, provider: model.provider };
	return { name: modelDisplayName(input) || model.model, title: modelTooltipName(input) || model.model };
}

export function RoomSessionSection({ status, answering, alone, onRefresh, onMementoApplied, onMementoForget }: { status: PersistentAgentStatus; answering: boolean; /** Nothing else stands on its page. */ alone: boolean; onRefresh: () => void; onMementoApplied?: () => void; onMementoForget?: () => void }) {
	const readOnly = useRoomReadOnly();
	// A shared server keeps Forget; the desktop deletes the conversation.
	const shared = useRemoteClientContext().sharedServer;
	const [submitting, setSubmitting] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const activeThread = status.activeThread;
	const modelLabel = sessionModelLabel(status);
	const busy = Boolean(activeThread?.inFlight || activeThread?.working || status.activeLock);
	// Whether the pane is still open on the conversation a Forget was chosen for: its count may come after Back closed it.
	const openRef = useRef(true);
	const threadNowRef = useRef(activeThread?.threadId);
	threadNowRef.current = activeThread?.threadId;
	useEffect(() => {
		openRef.current = true;
		return () => { openRef.current = false; };
	}, []);

	async function forgetConversation(): Promise<void> {
		if (!activeThread) return;
		setError(null);
		setMessage(null);
		try {
			const thread = activeThread;
			const stillHere = () => openRef.current && threadNowRef.current === thread.threadId;
			const forgot = await confirmThenForget(status.id, thread.threadId, answering, undefined, stillHere, (clears) => {
				setSubmitting(true);
				return applyMemento(status.id, thread.threadId, clears, shared);
			});
			if (forgot === null) return;
			// A memento is a forget flow wherever it is applied from: any parked
			// draft for this room dies with the conversation.
			onMementoForget?.();
			// From inside the open room the caller leaves the room instead: the
			// conversation this view is bound to no longer exists server-side, so
			// there is nothing here to keep showing a success note over.
			if (onMementoApplied) {
				onMementoApplied();
				return;
			}
			setMessage(shared ? "This conversation is forgotten. The room starts a fresh one on next open." : CONVERSATION_DELETED_LINE);
			onRefresh();
		} catch (e) {
			setError((e as Error).message || (shared ? "Failed to forget this conversation." : CONVERSATION_NOT_DELETED));
		} finally {
			setSubmitting(false);
		}
	}

	const lookNext = useSettingsLookNext();
	// Whoever can't forget is told only what is open, never of a Forget they don't have.
	const head = !lookNext && <PaneHeader title="Conversation" line="The conversation this room has open right now." />;

	if (!activeThread) {
		return (
			<div className="room-session-section">
				{head}
				{(!lookNext || alone) && <p className="settings-empty">{readOnly ? "No open conversation yet." : shared ? "No open conversation yet. Forget becomes available once the room has one." : "No open conversation yet."}</p>}
				{message && <div className="workspaces-success">{message}</div>}
			</div>
		);
	}

	return (
		<div className="room-session-section">
			{head}
			<div className="settings-rows">
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">
							{lookNext && !readOnly ? (shared ? "Forget the conversation" : DELETE_CONVERSATION) : <>Open conversation{modelLabel ? <> on <strong title={modelLabel.title}>{modelLabel.name}</strong></> : null}{busy ? " (in use)" : ""}</>}
						</span>
						{!readOnly && <span className="settings-row-sub">
							{!shared ? DELETE_CONVERSATION_ROW_LINE : lookNext ? "Deletes it for good and starts a new one" : "Forget ends this conversation and starts a fresh one. The room keeps everything already in its memory, and nothing new is saved from this conversation."}
							{!lookNext && <RsInfo text="Useful when the conversation is stuck on a model or provider you no longer have access to." />}
						</span>}
					</div>
					{!readOnly && <button className="rs-btn" disabled={submitting} onClick={() => void forgetConversation()}>{submitting ? (shared ? "Forgetting…" : "Deleting…") : shared ? "Forget" : DELETE_CONVERSATION}</button>}
				</div>
			</div>
			{message && <div className="workspaces-success">{message}</div>}
			{error && <div className="workspaces-error">{error}</div>}
		</div>
	);
}
