import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import type { PersistentAgentArchiveResponse, PersistentAgentId, PersistentAgentPurgeResponse, PersistentAgentRenameResponse, PersistentAgentStatus } from "../types";
import { renamePersistentRoom } from "../persistent-room-management-api";
import { showSidebarNotice } from "../sidebar-notice";
import { RoomSessionSection } from "./RoomSessionSection";
import { RoomMaintenanceSection } from "./RoomMaintenanceSection";
import { RoomRightsToRead } from "./room-rights";
import { RoomModelSection } from "./RoomModelSection";
import { RoomInstructionsSection } from "./RoomInstructionsSection";
import { RoomSkillsSection } from "./RoomSkillsSection";
import { RoomConnectorsSection } from "./RoomConnectorsSection";
import { RoomDangerZone } from "./RoomDangerZone";
import { END_AND_DELETE } from "./temporary-chat";
import { confirmChoice } from "./confirm-dialog";
import { SettingsDialog } from "./settings-dialog";
import { SETTINGS_ICONS } from "./settings-icons";
import { ROOM_STATE_BADGE } from "./launcher-room-card";
import { NAME_AND_PICTURE, rememberGone, ROOM_SETTINGS_LABEL, ROOM_SETTINGS_MEMORY_PAGE_LABEL } from "../memory-surface-copy";
import { COPY_THIS_ROOM, COPY_THIS_ROOM_LINE } from "../new-room-from-room-copy";
import { useRemoteClientContext } from "../remote-client-context";
import { shownRoomName, trimHumanText } from "../../../web-server/src/room-name";
import { roomSettingsPanesFor, type AddedRoomPane } from "../room-additions";
import { MAY_DO } from "../../../web-server/src/room-box/card-text";
import { RoomTasksPane } from "./room-tasks";
import { RoomMayDoSection } from "./room-may-do-section";
import { roomControls } from "../../../web-server/src/shared-room-label";
import { RoomReadOnly } from "../room-read-only";
import { PaneHeader } from "./pane-header";
import { editDoor } from "./door-editor";
import { RoomDoor, useRoomAccent } from "./room-door";
import { mayLeaveForm } from "./unsaved-form";
import { whoseRoomLabel } from "../room-row-words";
import { said } from "../words";

export type SettingsPane = "general" | "may-do" | "model" | "memory" | "instructions" | "skills" | "connectors" | "schedules" | "session" | "danger" | AddedRoomPane;

const PANES: { id: SettingsPane; label: string; icon: ReactNode }[] = [
	{ id: "general", label: "General", icon: SETTINGS_ICONS.general },
	{ id: "may-do", label: said(MAY_DO), icon: SETTINGS_ICONS.privacy },
	{ id: "skills", label: "Skills", icon: SETTINGS_ICONS.skills },
	{ id: "connectors", label: "Connectors", icon: SETTINGS_ICONS.connectors },
	{ id: "memory", label: ROOM_SETTINGS_MEMORY_PAGE_LABEL, icon: SETTINGS_ICONS.memory },
	{ id: "schedules", label: "Scheduled", icon: SETTINGS_ICONS.scheduled },
];

/** The page a setting is on now: what callers name stays what it was. */
const PAGE_OF: Partial<Record<SettingsPane, SettingsPane>> = { instructions: "general", model: "general", session: "danger" };
const pageOf = (pane: SettingsPane): SettingsPane => PAGE_OF[pane] ?? pane;

export function RoomSettingsModal({ status, answering, onClose, onArchive, onPurge, onRefresh, onDeleteOpen, onMementoApplied, onMementoForget, onClearScreen, onNewRoom, onOpenRoom, onOpenAiSetup, mayDo, initialPane }: { status: PersistentAgentStatus; /** Whether the room is answering, from the open room's own turn; without it, the room's last read status says. */ answering?: boolean; onClose: () => void; onArchive: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentArchiveResponse>; onPurge: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentPurgeResponse>; onRefresh: () => void; onDeleteOpen?: () => Promise<void>; onMementoApplied?: () => void; onMementoForget?: () => void; /** The open room's screen, where there is something to clear. */ onClearScreen?: () => void; /** A new room that starts with things of this one. */ onNewRoom?: () => void; /** Goes to another room, from the page of a connector both use. */ onOpenRoom?: (roomId: PersistentAgentId) => void; /** Opens Settings, AI setup at a provider's row (a refused key's Replace key); without it the Model pane offers none. */ onOpenAiSetup?: (providerId: string) => void; /** Its folder and what it may do are set here, at the computer only: elsewhere the page says so. */ mayDo?: "at-computer" | { typesPath?: number; onChanged?: () => void }; initialPane?: SettingsPane }) {
	const roomAnswering = answering ?? status.activeThread?.inFlight === true;
	// Where Memorize is gone (the desktop), nothing waits for it: no badge says it is due, as the room's card says none.
	const context = useRemoteClientContext(), learns = rememberGone(context);
	// Elsewhere every room's tasks stand on one page, a press away at the foot of the list of rooms.
	const sharedServer = context.sharedServer === true;
	const instructionsDirtyRef = useRef(false);
	const handleInstructionsDirtyChange = useCallback((dirty: boolean) => { instructionsDirtyRef.current = dirty; }, []);
	const instructionsSaveRef = useRef<(() => Promise<boolean>) | null>(null);
	const registerInstructionsSave = useCallback((save: () => Promise<boolean>) => { instructionsSaveRef.current = save; }, []);
	// A reload or a closed tab asks before an unsaved draft goes. Not in the desktop app:
	// Electron cancels such an unload without asking, so its window would not close or quit.
	useEffect(() => {
		if (navigator.userAgent.includes("ExxpertsDesktop")) return;
		const askBeforeLeaving = (event: BeforeUnloadEvent): void => {
			if (!instructionsDirtyRef.current) return;
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", askBeforeLeaving);
		return () => window.removeEventListener("beforeunload", askBeforeLeaving);
	}, []);
	// The one question before closing over unsaved instructions. Save and
	// close runs the draft's save; if it fails the dialog stays open on its
	// pane, which shows the pane's error.
	const [editAgain, setEditAgain] = useState(0);
	async function confirmLeavingUnsaved(): Promise<boolean> {
		// A skill or a connector half written on its page in this window.
		if (!(await mayLeaveForm("Close"))) return false;
		if (!instructionsDirtyRef.current) return true;
		const choice = await confirmChoice({
			title: "Unsaved changes",
			body: "The instructions have unsaved changes.",
			confirmLabel: "Save and close",
			alternateLabel: "Close without saving",
			cancelLabel: "Keep editing",
		});
		if (choice === "cancel") {
			setPane("instructions");
			setEditAgain((count) => count + 1);
			return false;
		}
		if (choice === "alternate") return true;
		if (await instructionsSaveRef.current?.()) return true;
		setPane("instructions");
		return false;
	}
	// Callers that open the modal at a particular pane (the Memory tab's link
	// into this room's memory) say so once; the nav owns it from then on.
	const [chosenPane, setPane] = useState<SettingsPane>(initialPane ?? PANES[0].id);
	// An edition's panes (room-additions.ts), after the room's own; one that
	// stops showing while open hands its place back to the first pane.
	const addedPanes = roomSettingsPanesFor(status);
	// A control the asker's role refuses is left out (roomControls).
	const controls = roomControls(status.sharing);
	const paneGone = chosenPane.startsWith("added-") && !addedPanes.some((added) => added.id === chosenPane);
	const pane = paneGone ? PANES[0].id : pageOf(chosenPane);
	// A room named only with invisible characters reads "Unnamed room", and Rename starts empty for it.
	const currentName = shownRoomName(status.displayName) || status.id;
	const nameToEdit = trimHumanText(status.displayName || status.id);
	const [editingName, setEditingName] = useState(false);
	const [nameDraft, setNameDraft] = useState("");
	const [renaming, setRenaming] = useState(false);
	const [renameError, setRenameError] = useState<string | null>(null);
	const [renameNotes, setRenameNotes] = useState<string[]>([]);
	const trimmedDraft = trimHumanText(nameDraft);
	// Save is greyed only for an empty name, which the line under the title
	// explains; the name left as it is saves nothing and closes the field.
	const nameEmpty = trimmedDraft === "";
	const nameEmptyLineId = useId();
	const canSaveName = !nameEmpty && !renaming;
	function startNameEdit(): void {
		setNameDraft(nameToEdit);
		setRenameError(null);
		setRenameNotes([]);
		setEditingName(true);
	}
	function cancelNameEdit(): void {
		setEditingName(false);
		setRenameError(null);
	}
	function finishRename(response: PersistentAgentRenameResponse): void {
		setEditingName(false);
		const notes: string[] = [];
		if (!response.constitutionUpdated) notes.push("The room's constitution was customized, so its self-description keeps the old name until you update memory.");
		setRenameNotes(notes);
		onRefresh();
	}
	async function submitRename(): Promise<void> {
		if (!canSaveName) return;
		if (trimmedDraft === nameToEdit) {
			cancelNameEdit();
			return;
		}
		setRenaming(true);
		setRenameError(null);
		setRenameNotes([]);
		try {
			finishRename(await renamePersistentRoom(status.id, trimmedDraft));
			showSidebarNotice({ text: `Renamed to “${trimmedDraft}”.`, undo: { does: "rename", roomId: status.id, name: nameToEdit } });
		} catch (e) {
			setRenameError((e as Error).message || "Failed to rename room.");
		} finally {
			setRenaming(false);
		}
	}
	const renameRef = useRef<HTMLFormElement>(null);
	function endWhatShows(): boolean {
		if (!renameRef.current?.getClientRects().length) return false;
		cancelNameEdit();
		return true;
	}
	function requestClose(): void {
		// A rename ends first only while its field shows; from another page the window closes at once.
		if (editingName && renameRef.current?.getClientRects().length) return cancelNameEdit();
		void confirmLeavingUnsaved().then((ok) => { if (ok) onClose(); });
	}
	// What leads out of this window (AI models, another room) closes
	// it, so it passes the same unsaved-words gate as any other close: the modal owns the closing, the parent callback only navigates
	// afterwards.
	function closeThen(navigate: (() => void) | undefined): void {
		void confirmLeavingUnsaved().then((ok) => {
			if (!ok) return;
			onClose();
			navigate?.();
		});
	}
	async function archiveAndClose(agentId: PersistentAgentId, confirmation: string): Promise<PersistentAgentArchiveResponse> {
		const response = await onArchive(agentId, confirmation);
		onRefresh();
		onClose();
		return response;
	}
	async function purgeAndClose(agentId: PersistentAgentId, confirmation: string): Promise<PersistentAgentPurgeResponse> {
		const response = await onPurge(agentId, confirmation);
		onRefresh();
		onClose();
		return response;
	}
	// What the rename has to say (an error, the notes after it)
	// floats under the title, so the header keeps its height and nothing
	// below it moves. The reason Save is greyed is a plain line under the field
	// instead: a floating box over the panes read as a suggestion list.
	const nameEmptyShown = editingName && nameEmpty;
	const renameMessages = (renameError || renameNotes.length > 0) && (
		<div className="settings-dialog-head-note" role="status">
			{renameError && <div className="workspaces-error room-settings-rename-message" role="alert">{renameError}</div>}
			{renameNotes.map((note) => (
				<p key={note} className="room-settings-meta room-settings-rename-message">{note}</p>
			))}
			{renameNotes.length > 0 && !editingName && <button className="rs-btn" type="button" onClick={() => setRenameNotes([])}>OK</button>}
		</div>
	);
	const accent = useRoomAccent(status.id);
	const badge = status.status !== "ready" && !(learns && status.status === "needs_absorb") && (
		<span className={`room-settings-status ${status.status}`}>{ROOM_STATE_BADGE[status.status]}</span>
	);
	const renameForm = (
		<>
			<form ref={renameRef} className="room-settings-rename-form" onSubmit={(e) => { e.preventDefault(); void submitRename(); }}>
				<input
					className="room-settings-rename-input"
					type="text"
					value={nameDraft}
					autoFocus
					aria-label="Room name"
					readOnly={renaming}
					onFocus={(e) => e.currentTarget.select()}
					onChange={(e) => setNameDraft(e.target.value)}
				/>
				<button className="rs-btn rs-btn-primary" type="submit" disabled={!canSaveName} aria-describedby={nameEmptyShown ? nameEmptyLineId : undefined}>{renaming ? "Saving…" : "Save"}</button>
				<button className="rs-btn" type="button" disabled={renaming} onClick={cancelNameEdit}>Cancel</button>
			</form>
			{nameEmptyShown && <p id={nameEmptyLineId} className="room-settings-meta room-settings-rename-hint" role="status">Type a name to save.</p>}
		</>
	);
	const nameRow = (
		<div className="settings-rows">
			<div className="settings-row room-name-row">
				{/* Its name stands once, over the list of pages. The picture is pressed as its button is. */}
				{editingName ? renameForm : <>
					{controls.changes ? <button type="button" className="room-name-door" tabIndex={-1} aria-hidden="true" onClick={() => editDoor(status.id)}><RoomDoor id={status.id} name={currentName} size={40} /></button> : <RoomDoor id={status.id} name={currentName} size={40} />}
					<div className="settings-row-main"><span className="settings-row-label">{NAME_AND_PICTURE}</span></div>
					{controls.changes && <button type="button" className="rs-btn" onClick={() => editDoor(status.id)}>Change picture</button>}
					{controls.changes && <button type="button" className="rs-btn" aria-label="Rename room" onClick={startNameEdit}>Rename</button>}
				</>}
			</div>
		</div>
	);
	const last = { id: "danger" as const, label: status.temporary ? END_AND_DELETE : controls.ownerOnly ? "Archive or delete" : "Conversation", icon: SETTINGS_ICONS.end, danger: false };
	const part = (id: SettingsPane, content: ReactNode) => <section key={id} className="room-settings-section" hidden={pane !== id}>{content}</section>;
	return (
		<SettingsDialog
			className="rs-shell in-room"
			style={accent}
			labelledBy="room-settings-title"
			kicker={ROOM_SETTINGS_LABEL}
			title={<>
				<div className="settings-dialog-title-row">
					<RoomDoor id={status.id} name={currentName} size={24} />
					<h2 id="room-settings-title" className="settings-dialog-title" title={currentName}>{whoseRoomLabel(currentName, status.sharing)}</h2>
					{badge}
				</div>
				<p className="settings-side-line is-room">Room settings</p>
			</>}
			navLabel="Room settings sections"
			nav={[...PANES.filter(({ id }) => (id !== "may-do" || mayDo) && (id !== "schedules" || sharedServer) && !(id === "memory" && status.temporary)), ...addedPanes.map(({ id, label }) => ({ id, label, icon: SETTINGS_ICONS.more })), last]}
			active={pane}
			editAgain={editAgain}
			onSelect={setPane}
			onClose={requestClose}
			onEscape={endWhatShows}
			initialShowList={!initialPane}
		>
			{/* Every page stays mounted, so each reads once and keeps what is being changed in it. */}
			<RoomReadOnly.Provider value={!controls.changes}>
				{part("general", <>
					<PaneHeader title="General" />
					<div className="settings-joined">
						{nameRow}
						{renameMessages}
						<RoomModelSection status={status} onRefresh={onRefresh} onOpenAiSetup={onOpenAiSetup ? (providerId) => closeThen(() => onOpenAiSetup(providerId)) : undefined} />
					</div>
					<div className="settings-group"><RoomInstructionsSection status={status} onDirtyChange={handleInstructionsDirtyChange} registerSave={registerInstructionsSave} /></div>
					{controls.changes && onNewRoom && <div className="settings-group"><div className="settings-rows"><div className="settings-row">
						<div className="settings-row-main"><span className="settings-row-label">{COPY_THIS_ROOM}</span><span className="settings-row-sub">{COPY_THIS_ROOM_LINE}</span></div>
						<button type="button" className="rs-btn" aria-label={COPY_THIS_ROOM} onClick={() => closeThen(onNewRoom)}>Copy…</button>
					</div></div></div>}
				</>)}
				{mayDo && part("may-do", mayDo === "at-computer" ? <><PaneHeader title={said(MAY_DO)} />{pane === "may-do" && <RoomRightsToRead roomId={status.id} name={currentName} />}</> : <RoomMayDoSection roomId={status.id} name={currentName} answering={roomAnswering} visible={pane === "may-do"} typesPath={mayDo.typesPath} onChanged={() => { mayDo.onChanged?.(); onRefresh(); }} />)}
				{part("skills", <RoomSkillsSection status={status} visible={pane === "skills"} />)}
				{part("connectors", <RoomConnectorsSection status={status} onOpenRoom={onOpenRoom ? (roomId) => closeThen(() => onOpenRoom(roomId)) : undefined} />)}
				{part("memory", <RoomMaintenanceSection status={status} onRefresh={onRefresh} />)}
				{sharedServer && part("schedules", <RoomTasksPane status={status} onRefresh={onRefresh} />)}
			</RoomReadOnly.Provider>
			{/* The parts an edition adds say themselves who can change what they show, whatever the room around them is. */}
			<RoomReadOnly.Provider value={false}>
				{addedPanes.map(({ id, Content }) => part(id, <Content status={status} onRefresh={onRefresh} onClose={onClose} />))}
			</RoomReadOnly.Provider>
			{/* Its header too, so whoever can only read it is told so here, wherever the window opened from. */}
			{part("danger", <RoomReadOnly.Provider value={!controls.changes}>
				<PaneHeader title={last.label} />
				<div className="settings-joined">
					<RoomSessionSection status={status} answering={roomAnswering} alone={!controls.ownerOnly} onRefresh={onRefresh} onDeleteOpen={onDeleteOpen} onMementoApplied={onMementoApplied} onMementoForget={onMementoForget} onClearScreen={onClearScreen ? () => closeThen(onClearScreen) : undefined} />
					{controls.ownerOnly && <RoomDangerZone status={status} visible={pane === "danger"} onArchive={archiveAndClose} onPurge={purgeAndClose} />}
				</div>
			</RoomReadOnly.Provider>)}
		</SettingsDialog>
	);
}
