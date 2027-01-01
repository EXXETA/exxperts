import { useEffect, useRef, useState } from "react";
import type { PersistentAgentArchiveResponse, PersistentAgentId, PersistentAgentLifecycleCounts, PersistentAgentLifecycleCountsResponse, PersistentAgentPurgeResponse, PersistentAgentStatus } from "../types";
import { fetchPersistentRoomLifecycleCounts } from "../persistent-room-management-api";
import { fetchPersistentRoomWorkspaceDefault } from "../persistent-room-workspace-api";
import { askToDelete, lifecycleCountsList, readRoomsToDelete } from "../delete-rooms";
import { RoomDoor } from "./room-door";
import { END_AND_DELETE, sureToEnd } from "./temporary-chat";
import { shownRoomName } from "../../../web-server/src/room-name";
import { showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";

/** The Delete row's line . */
function deleteRowLine(counts: PersistentAgentLifecycleCounts | null): string {
	const held = counts && lifecycleCountsList(counts, true);
	return held === "" ? "It is empty. You can't undo this." : `Deletes ${held ? `its ${held}` : "everything in it"}. You can't undo this.`;
}

// Deleting is the one action the room cannot come back from, so the red button
// asks first, in the app's own dialog, with what is at stake counted in real
// numbers. `visible` is the pane's own
// visibility (the modal keeps panes mounted): entering refetches the counts.
export function RoomDangerZone({ status, visible, onArchive, onPurge }: {
	status: PersistentAgentStatus;
	visible: boolean;
	onArchive: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentArchiveResponse>;
	onPurge: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentPurgeResponse>;
}) {
	const [read, setRead] = useState<PersistentAgentLifecycleCountsResponse | null>(null);
	const counts = read?.counts ?? null;
	/** Whether the person chose a folder for it: still on its way when the question is asked at once, so it waits for this too. */
	const chosen = useRef<Promise<"linked" | "maybe" | null>>(Promise.resolve(null));
	const [submitting, setSubmitting] = useState<"purge" | "archive" | null>(null);
	const [error, setError] = useState<string | null>(null);
	const roomName = shownRoomName(status.displayName) || status.id;
	const client = useRemoteClientContext();
	const onThisComputer = showsComputerOnlyControls(client);

	useEffect(() => {
		if (!visible) return;
		let cancelled = false;
		// Counts from an earlier visit may be stale (a task added since): until
		// fresh ones arrive, Delete says "everything" rather than an old number.
		setRead(null);
		fetchPersistentRoomLifecycleCounts(status.id)
			.then((response) => {
				// Without counts a part of the room could not be read, and Delete still removes it.
				if (!cancelled) setRead(response);
			})
			// The pane keeps working without numbers.
			.catch(() => {});
		return () => { cancelled = true; };
	}, [visible, status.id]);

	// Read again on each visit: the Folder pane may have linked or cleared one since.
	useEffect(() => {
		if (!visible || !onThisComputer) return;
		// A linked folder is the policy's root, as the Folder pane shows it; the room's own is one too, and no choice of theirs.
		chosen.current = fetchPersistentRoomWorkspaceDefault(status.id).then(({ policy }) => (policy?.roots.some((root) => root.source !== "own") ? "linked" : null), () => "maybe");
	}, [visible, status.id, onThisComputer]);

	async function submitPurge(): Promise<void> {
		setError(null);
		// Pressed before they are known, the question waits for them: it says in numbers what goes.
		const room = { id: status.id, name: roomName }, [known, folder] = await Promise.all([read ? [read] : readRoomsToDelete([room]), chosen.current]);
		const sure = await askToDelete([room], known, {
			mark: <RoomDoor id={status.id} name={roomName} size={40} />,
			title: `Delete ${roomName}?`,
			confirmLabel: "Delete room",
			cancelLabel: "Cancel",
			onThisComputer,
			folder,
		});
		if (!sure) return;
		setSubmitting("purge");
		try {
			await onPurge(status.id, `DELETE ${status.id} FOREVER`);
		} catch (e) {
			setError((e as Error).message || "Failed to delete room.");
			setSubmitting(null);
		}
	}

	/** A temporary chat's way out. */
	async function submitEnd(): Promise<void> {
		setError(null);
		if (!(await sureToEnd(status.id))) return;
		setSubmitting("purge");
		try {
			await onPurge(status.id, "");
		} catch (e) {
			setError((e as Error).message);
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

	if (status.temporary) return (
		<div className="room-danger-zone">
			<div className="settings-rows">
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">End this chat</span>
						<span className="settings-row-sub">Deletes the chat and its files. You can't undo this.</span>
					</div>
					<button className="rs-btn rs-btn-danger rs-btn-danger-soft" disabled={submitting !== null} onClick={() => void submitEnd()}>{submitting === "purge" ? "Deleting…" : END_AND_DELETE}</button>
				</div>
			</div>
			{error && <div className="workspaces-error">{error}</div>}
		</div>
	);
	return (
		<div className="room-danger-zone">
			<div className="settings-rows">
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">Archive the room</span>
						<span className="settings-row-sub">Pauses its tasks. You can restore it any time.</span>
					</div>
					<button className="rs-btn" disabled={submitting !== null} onClick={() => void submitArchive()}>
						{submitting === "archive" ? "Archiving…" : "Archive"}
					</button>
				</div>
				<div className="settings-row">
					<div className="settings-row-main">
						<span className="settings-row-label">Delete the room</span>
						<span className="settings-row-sub">{client.remote ? "Only on the computer that runs exxperts." : deleteRowLine(read && counts && { ...counts, files: counts.files + (read.ownFolder?.files ?? 0) })}</span>
					</div>
					{!client.remote && <button className="rs-btn rs-btn-danger rs-btn-danger-soft" disabled={submitting !== null} onClick={() => void submitPurge()}>
						{submitting === "purge" ? "Deleting…" : "Delete"}
					</button>}
				</div>
			</div>
			{error && <div className="workspaces-error">{error}</div>}
		</div>
	);
}
