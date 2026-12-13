import { useEffect, useState } from "react";
import type { PersistentAgentArchiveResponse, PersistentAgentId, PersistentAgentLifecycleCounts, PersistentAgentPurgeResponse, PersistentAgentStatus } from "../types";
import { fetchPersistentRoomLifecycleCounts } from "../persistent-room-management-api";
import { fetchPersistentRoomWorkspaceDefault } from "../persistent-room-workspace-api";
import { confirmDialog } from "./confirm-dialog";
import { PaneHeader } from "./pane-header";
import { shownRoomName } from "../../../web-server/src/room-name";
import { knownRemoteClientContext, mayBeOnSharedServer, showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { useSettingsLookNext } from "../settings-look";
import { linkedRoomDef } from "../room-additions";

function plural(count: number, noun: string, pluralNoun = `${noun}s`): string {
	return `${count} ${count === 1 ? noun : pluralNoun}`;
}

/** What a forever-delete takes with it, said only when there is something:
 * nothing with no files, the file count alone when none is a document. */
export function roomFilesSentence(counts: { files: number; documents: number }): string {
	if (counts.files === 0) return "";
	if (counts.documents === 0) return `It holds ${plural(counts.files, "file")}. `;
	return `Its ${plural(counts.files, "file")} include ${plural(counts.documents, "document")} the room created. `;
}

/** "6 notes, 3 conversations, 2 scheduled tasks and 4 files": what the room holds, and what a delete takes. */
function lifecycleCountsList(counts: PersistentAgentLifecycleCounts): string {
	return `${plural(counts.memories, "note")}, ${plural(counts.conversations, "conversation")}, ${plural(counts.scheduledTasks, "scheduled task")} and ${plural(counts.files, "file")}`;
}

// A delete never follows the room's folder policies into the folder the person
// linked, so a room with one says so. Said only once a read shows one: while it
// is read, or when it failed, the folder goes unnamed rather than misnamed.
// On a shared server the person has no folder or machine of their own to name.
const LINKED_FOLDER_STAYS = "The folder you linked is not touched.";
const NO_UNDO = "This cannot be undone.";

/**
 * What Delete takes and what it leaves, said the same in the pane and in its
 * question. Where rooms have linked rooms (room-additions.ts), that they go
 * too, the same whether or not the room has any, and never how many; left out
 * only where the page knows it is on this computer, so a page whose read of
 * its server failed never says less than Delete takes.
 */
function deleteSentence(counts: PersistentAgentLifecycleCounts | null, onThisComputer: boolean, folderLinked: boolean): string {
	const goes = counts ? `${lifecycleCountsList(counts)} are deleted.` : `Everything the room holds${onThisComputer ? " on this machine" : ""} is deleted.`;
	const knownHere = onThisComputer && knownRemoteClientContext() !== null && !mayBeOnSharedServer();
	const linkedGo = knownHere ? undefined : linkedRoomDef()?.words.roomDeleted;
	return [goes, ...(linkedGo ? [linkedGo] : []), ...(folderLinked ? [LINKED_FOLDER_STAYS] : []), NO_UNDO].join(" ");
}

// Deleting is the one action the room cannot come back from, so the red button
// asks first, in the app's own dialog, with what is at stake counted in real
// numbers (the old look's pane states them too). `visible` is the pane's own
// visibility (the modal keeps panes mounted): entering refetches the counts.
export function RoomDangerZone({ status, visible, onArchive, onPurge }: {
	status: PersistentAgentStatus;
	visible: boolean;
	onArchive: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentArchiveResponse>;
	onPurge: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentPurgeResponse>;
}) {
	const [counts, setCounts] = useState<PersistentAgentLifecycleCounts | null>(null);
	const [countsFailed, setCountsFailed] = useState(false);
	const [folderLinked, setFolderLinked] = useState(false);
	const [submitting, setSubmitting] = useState<"purge" | "archive" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const roomName = shownRoomName(status.displayName) || status.id;
	const onThisComputer = showsComputerOnlyControls(useRemoteClientContext());
	const onThisMachine = onThisComputer ? " on this machine" : "";
	// The new look gives Delete room the soft red box beside Archive's.
	const lookNext = useSettingsLookNext();
	const deleteClass = lookNext ? "rs-btn rs-btn-danger rs-btn-danger-soft" : "rs-btn rs-btn-danger";

	useEffect(() => {
		if (!visible) return;
		let cancelled = false;
		// Counts from an earlier visit may be stale (a task added since): until
		// fresh ones arrive, Delete says "everything" rather than an old number.
		setCounts(null);
		setCountsFailed(false);
		fetchPersistentRoomLifecycleCounts(status.id)
			.then((response) => {
				if (cancelled) return;
				// No counts: a part of the room could not be read, and Delete still removes it.
				if (response.counts) setCounts(response.counts);
				else setCountsFailed(true);
			})
			.catch(() => {
				// The pane keeps working without numbers — but says so, instead
				// of an eternal "checking…".
				if (!cancelled) setCountsFailed(true);
			});
		return () => { cancelled = true; };
	}, [visible, status.id]);

	// Read again on each visit: the Folder pane may have linked or cleared one since.
	useEffect(() => {
		if (!visible || !onThisComputer) return;
		let cancelled = false;
		setFolderLinked(false);
		fetchPersistentRoomWorkspaceDefault(status.id)
			// A linked folder is the policy's root, as the Folder pane shows it.
			.then((response) => { if (!cancelled) setFolderLinked((response.policy?.roots.length ?? 0) > 0); })
			.catch(() => {});
		return () => { cancelled = true; };
	}, [visible, status.id, onThisComputer]);

	async function submitPurge(): Promise<void> {
		setError(null);
		const ok = await confirmDialog({
			title: `Delete ${roomName}?`,
			body: deleteSentence(counts, onThisComputer, folderLinked),
			confirmLabel: "Delete room",
			cancelLabel: "Cancel",
			danger: true,
		});
		if (!ok) return;
		setSubmitting("purge");
		try {
			await onPurge(status.id, `DELETE ${status.id} FOREVER`);
		} catch (e) {
			setError((e as Error).message || "Failed to delete room.");
			setSubmitting(null);
		}
	}

	async function submitArchive(): Promise<void> {
		setSubmitting("archive");
		setError(null);
		try {
			await onArchive(status.id, `DELETE ${status.id}`);
		} catch (e) {
			setError((e as Error).message || "Failed to archive room.");
			setSubmitting(null);
		}
	}

	return (
		<div className="room-danger-zone">
			{!lookNext && <PaneHeader
				title="Archive or delete"
				line={counts
					? `This room holds ${lifecycleCountsList(counts)}${onThisMachine}.`
					: countsFailed
						? "The room's contents could not be counted right now."
						: `Checking what this room holds${onThisMachine}…`}
			/>}
			<div className="settings-rows">
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">{lookNext ? "Archive the room" : "Archive"}</span>
						<span className="settings-row-sub">{lookNext ? "Pauses its tasks. You can bring it back any time." : "Archive hides the room from Rooms and pauses its scheduled tasks. Everything stays; restore it from Archived rooms."}</span>
					</div>
					<button className="rs-btn" disabled={submitting !== null} onClick={() => void submitArchive()}>
						{submitting === "archive" ? "Archiving…" : "Archive"}
					</button>
				</div>
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">{lookNext ? "Delete the room" : "Delete"}</span>
						<span className="settings-row-sub">{lookNext ? "You can't undo this" : deleteSentence(counts, onThisComputer, folderLinked)}</span>
					</div>
					<button className={deleteClass} disabled={submitting !== null} onClick={() => void submitPurge()}>
						{submitting === "purge" ? "Deleting…" : lookNext ? "Delete" : "Delete room"}
					</button>
				</div>
			</div>
			{error && <div className="workspaces-error">{error}</div>}
		</div>
	);
}
