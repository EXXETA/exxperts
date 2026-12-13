import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import type { PersistentAgentArchiveResponse, PersistentAgentId, PersistentAgentPurgeResponse, PersistentAgentRenameMemoryMention, PersistentAgentRenameResponse, PersistentAgentStatus } from "../types";
import { renamePersistentRoom } from "../persistent-room-management-api";
import { RoomSessionSection } from "./RoomSessionSection";
import { RoomWorkspaceSection } from "./RoomWorkspaceSection";
import { RoomMaintenanceSection } from "./RoomMaintenanceSection";
import { RoomModelSection } from "./RoomModelSection";
import { RoomInstructionsSection } from "./RoomInstructionsSection";
import { RoomSkillsSection } from "./RoomSkillsSection";
import { RoomConnectorsSection } from "./RoomConnectorsSection";
import { RoomTasksPane } from "./room-tasks";
import { RoomDangerZone } from "./RoomDangerZone";
import { confirmChoice } from "./confirm-dialog";
import { SettingsDialog } from "./settings-dialog";
import { SETTINGS_ICONS } from "./settings-icons";
import { settingsLookOn } from "../settings-look";
import { ROOM_STATE_BADGE } from "./launcher-room-card";
import { rememberGone, ROOM_SETTINGS_LABEL, ROOM_SETTINGS_MEMORY_PAGE_LABEL } from "../memory-surface-copy";
import { useRemoteClientContext } from "../remote-client-context";
import { shownRoomName, trimHumanText } from "../../../web-server/src/room-name";
import { roomSettingsPanesFor, type AddedRoomPane } from "../room-additions";
import { roomControls, sharedRoomLabel } from "../../../web-server/src/shared-room-label";
import { RoomReadOnly } from "../room-read-only";
import { PaneHeader } from "./pane-header";

export type SettingsPane = "general" | "workspace" | "model" | "memory" | "instructions" | "skills" | "connectors" | "schedules" | "session" | "danger" | AddedRoomPane;

const PANES: { id: SettingsPane; label: string; icon: ReactNode }[] = [
	{ id: "general", label: "General", icon: SETTINGS_ICONS.general },
	{ id: "workspace", label: "Files and folders", icon: SETTINGS_ICONS.files },
	{ id: "skills", label: "Skills", icon: SETTINGS_ICONS.skills },
	{ id: "connectors", label: "Connectors", icon: SETTINGS_ICONS.connectors },
	{ id: "memory", label: ROOM_SETTINGS_MEMORY_PAGE_LABEL, icon: SETTINGS_ICONS.memory },
	{ id: "schedules", label: "Scheduled", icon: SETTINGS_ICONS.scheduled },
];

/** The page a setting is on now: what callers name stays what it was. */
const PAGE_OF: Partial<Record<SettingsPane, SettingsPane>> = { instructions: "general", model: "general", session: "danger" };
const pageOf = (pane: SettingsPane): SettingsPane => PAGE_OF[pane] ?? pane;

// Bold the occurrences the rename will actually replace: the server matches the
// old name case-sensitively at word boundaries, so the preview must do the same.
function isNameMentionBoundary(char: string | undefined): boolean {
	if (char === undefined) return true;
	return !/[\p{L}\p{N}]/u.test(char);
}

function highlightMention(text: string, name: string): ReactNode {
	if (!name) return text;
	const parts: ReactNode[] = [];
	let from = 0;
	for (let hit = text.indexOf(name, from); hit !== -1; hit = text.indexOf(name, from)) {
		const isMention = isNameMentionBoundary(text[hit - 1]) && isNameMentionBoundary(text[hit + name.length]);
		if (isMention) {
			if (hit > from) parts.push(text.slice(from, hit));
			parts.push(<b key={parts.length}>{text.slice(hit, hit + name.length)}</b>);
			from = hit + name.length;
		} else {
			// Not a whole-name mention: leave this occurrence unhighlighted.
			parts.push(text.slice(from, hit + name.length));
			from = hit + name.length;
		}
	}
	if (from < text.length) parts.push(text.slice(from));
	return parts.length > 0 ? parts : text;
}

/** The old look's room name and its Rename; the new look renames on General's name row. Without `onEdit`, the name alone: the asker's role can't rename the room. */
function RoomTitle({ name, onEdit, children }: { name: string; onEdit?: () => void; children?: ReactNode }) {
	return (
		<div className="settings-dialog-title-row">
			<h2 id="room-settings-title" className="settings-dialog-title">{name}</h2>
			{onEdit && <button className="rs-btn rs-btn-quiet rs-btn-sm settings-dialog-title-action" type="button" aria-label="Rename room" title="Rename this room" onClick={onEdit}>Rename</button>}
			{children}
		</div>
	);
}

export function RoomSettingsModal({ status, answering, onClose, onArchive, onPurge, onRefresh, onMementoApplied, onMementoForget, onOpenSkillsLibrary, onOpenConnectors, onOpenAiSetup, initialPane }: { status: PersistentAgentStatus; /** Whether the room is answering, from the open room's own turn; without it, the room's last read status says. */ answering?: boolean; onClose: () => void; onArchive: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentArchiveResponse>; onPurge: (agentId: PersistentAgentId, confirmation: string) => Promise<PersistentAgentPurgeResponse>; onRefresh: () => void; onMementoApplied?: () => void; onMementoForget?: () => void; /** Opens Settings, Skills, at a skill's page when given its name. */ onOpenSkillsLibrary?: (skillName?: string) => void; onOpenConnectors?: () => void; /** Opens Settings, AI setup at a provider's row (a refused key's Replace key); without it the Model pane offers none. */ onOpenAiSetup?: (providerId: string) => void; initialPane?: SettingsPane }) {
	const roomAnswering = answering ?? status.activeThread?.inFlight === true;
	// Where Memorize is gone (the desktop), nothing waits for it: no badge says it is due, as the room's card says none.
	const learns = rememberGone(useRemoteClientContext());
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
	// The one question before closing over unsaved instructions. The Folder
	// pane saves each change on its click, so it never has a draft. Save and
	// close runs the draft's save; if it fails the dialog stays open on its
	// pane, which shows the pane's error.
	async function confirmLeavingUnsaved(): Promise<boolean> {
		if (!instructionsDirtyRef.current) return true;
		const choice = await confirmChoice({
			title: "Unsaved changes",
			body: "The instructions have unsaved changes.",
			confirmLabel: "Save and close",
			alternateLabel: "Close without saving",
			cancelLabel: "Keep editing",
		});
		if (choice === "cancel") return false;
		if (choice === "alternate") return true;
		if (await instructionsSaveRef.current?.()) return true;
		setPane("instructions");
		return false;
	}
	// Callers that open the modal at a particular pane (the Memory tab's link
	// into this room's memory) say so once; the nav owns it from then on.
	const [chosenPane, setPane] = useState<SettingsPane>(initialPane ?? PANES[0].id);
	const [lookNext] = useState(settingsLookOn);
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
	const [renamePreview, setRenamePreview] = useState<{ name: string; mentions: PersistentAgentRenameMemoryMention[] } | null>(null);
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
		setRenamePreview(null);
		setEditingName(true);
	}
	function cancelNameEdit(): void {
		setEditingName(false);
		setRenamePreview(null);
		setRenameError(null);
	}
	function cancelRenamePreview(): void {
		setRenamePreview(null);
		setRenameError(null);
	}
	function finishRename(response: PersistentAgentRenameResponse): void {
		setEditingName(false);
		setRenamePreview(null);
		const notes: string[] = [];
		if (response.memoryMentions.count === 0) notes.push("Memory does not mention the old name.");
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
			// Preview first: show exactly which memory lines would change before touching anything.
			const preview = await renamePersistentRoom(status.id, trimmedDraft, { dryRun: true });
			if (preview.memoryMentions.count === 0) {
				finishRename(await renamePersistentRoom(status.id, trimmedDraft));
			} else {
				setRenamePreview({ name: trimmedDraft, mentions: preview.memoryMentions.lines });
			}
		} catch (e) {
			setRenameError((e as Error).message || "Failed to rename room.");
		} finally {
			setRenaming(false);
		}
	}
	async function applyRename(): Promise<void> {
		if (!renamePreview || renaming) return;
		setRenaming(true);
		setRenameError(null);
		try {
			finishRename(await renamePersistentRoom(status.id, renamePreview.name));
		} catch (e) {
			setRenameError((e as Error).message || "Failed to rename room.");
		} finally {
			setRenaming(false);
		}
	}
	function endRename(): void {
		if (renamePreview) cancelRenamePreview();
		else cancelNameEdit();
	}
	const renameRef = useRef<HTMLFormElement>(null);
	function endWhatShows(): boolean {
		if (!renameRef.current?.getClientRects().length) return false;
		endRename();
		return true;
	}
	function requestClose(): void {
		// A rename ends first only while its field shows; from another page the window closes at once.
		if (editingName && renameRef.current?.getClientRects().length) return endRename();
		void confirmLeavingUnsaved().then((ok) => { if (ok) onClose(); });
	}
	// The jumps to the skills library, the connectors page and AI setup close this
	// modal too, so they pass the same unsaved-workspace gate as any other
	// close: the modal owns the closing, the parent callback only navigates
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
	// What the rename has to say (the preview, an error, the notes after it)
	// floats under the title, so the header keeps its height and nothing
	// below it moves. The reason Save is greyed is a plain line under the field
	// instead: a floating box over the panes read as a suggestion list.
	const nameEmptyShown = editingName && nameEmpty && renamePreview === null;
	const renameMessages = (renamePreview !== null || renameError || renameNotes.length > 0) && (
		<div className="settings-dialog-head-note" role="status">
			{renamePreview !== null && (
				<div className="room-settings-rename-preview">
					<p className="room-settings-rename-preview-lead">
						Rename <b>{currentName}</b> to <b>{renamePreview.name}</b>. This also updates {renamePreview.mentions.length} {renamePreview.mentions.length === 1 ? "mention" : "mentions"} in the room's memory:
					</p>
					<ul className="room-settings-rename-preview-lines">
						{renamePreview.mentions.map((mention, index) => (
							<li key={`${mention.line}-${index}`}>{highlightMention(lookNext ? mention.text.replace(/^\s*[-*]\s+/, "") : mention.text, currentName)}</li>
						))}
					</ul>
					<div className="room-settings-rename-preview-actions">
						<button className="rs-btn" type="button" disabled={renaming} onClick={() => void applyRename()}>{renaming ? "Applying…" : "Apply"}</button>
						<button className="rs-btn" type="button" disabled={renaming} onClick={cancelRenamePreview}>Cancel</button>
					</div>
				</div>
			)}
			{renameError && <div className="workspaces-error room-settings-rename-message">{renameError}</div>}
			{renameNotes.map((note) => (
				<p key={note} className="room-settings-meta room-settings-rename-message">{note}</p>
			))}
			{renameNotes.length > 0 && !editingName && <button className="rs-btn" type="button" onClick={() => setRenameNotes([])}>OK</button>}
		</div>
	);
	const badge = status.status !== "ready" && !(learns && status.status === "needs_absorb") && (
		<span className={`room-settings-status ${status.status}`}>{ROOM_STATE_BADGE[status.status]}</span>
	);
	const title = editingName ? (
		<>
			<form ref={renameRef} className="room-settings-rename-form" onSubmit={(e) => { e.preventDefault(); void submitRename(); }}>
				<input
					className="room-settings-rename-input"
					type="text"
					value={nameDraft}
					autoFocus
					aria-label="Room name"
					disabled={renaming || renamePreview !== null}
					onChange={(e) => setNameDraft(e.target.value)}
				/>
				{renamePreview === null && (
					<>
						<button className="rs-btn rs-btn-primary" type="submit" disabled={!canSaveName} aria-describedby={nameEmptyShown ? nameEmptyLineId : undefined}>{renaming ? "Checking…" : "Save"}</button>
						<button className="rs-btn" type="button" disabled={renaming} onClick={cancelNameEdit}>Cancel</button>
					</>
				)}
			</form>
			{nameEmptyShown && <p id={nameEmptyLineId} className="room-settings-meta room-settings-rename-hint" role="status">Type a name to save.</p>}
		</>
	) : (
		<RoomTitle name={sharedRoomLabel(currentName, status.sharing)} onEdit={controls.changes ? startNameEdit : undefined}>
			{badge}
		</RoomTitle>
	);
	const nameRow = (
		<div className="settings-rows">
			<div className="settings-row room-name-row">
				<div className="settings-row-main"><span className="settings-row-label">Name</span></div>
				{editingName ? title : <div className="settings-row-value">
					<span className="room-name">{currentName}</span>
					{controls.changes && <button type="button" className="rs-btn" aria-label="Rename room" onClick={startNameEdit}>Rename</button>}
				</div>}
			</div>
		</div>
	);
	// The old look keeps Archive or delete in red; the new look marks no page.
	const last = { id: "danger" as const, label: controls.ownerOnly ? "Archive or delete" : "Conversation", icon: SETTINGS_ICONS.end, danger: !lookNext && controls.ownerOnly };
	const part = (id: SettingsPane, content: ReactNode) => <section key={id} className="room-settings-section" hidden={pane !== id}>{content}</section>;
	return (
		<SettingsDialog
			className="rs-shell"
			labelledBy={editingName && !lookNext ? undefined : "room-settings-title"}
			label={editingName && !lookNext ? ROOM_SETTINGS_LABEL : undefined}
			kicker={ROOM_SETTINGS_LABEL}
			title={lookNext ? <>
				<p className="settings-side-line">Room settings</p>
				<div className="settings-dialog-title-row">
					<h2 id="room-settings-title" className="settings-dialog-title" title={currentName}>{sharedRoomLabel(currentName, status.sharing)}</h2>
					{badge}
				</div>
			</> : title}
			headNote={lookNext ? undefined : renameMessages}
			navLabel="Room settings sections"
			nav={[...PANES, ...addedPanes.map(({ id, label }) => ({ id, label, icon: SETTINGS_ICONS.more })), last]}
			active={pane}
			onSelect={setPane}
			onClose={requestClose}
			onEscape={endWhatShows}
			initialShowList={!initialPane}
		>
			{/* Every page stays mounted, so each reads once and keeps what is being changed in it. */}
			<RoomReadOnly.Provider value={!controls.changes}>
				{part("general", <>
					{lookNext && <PaneHeader title="General" />}
					<div className="settings-joined">
						{lookNext && nameRow}
						{lookNext && renameMessages}
						<RoomModelSection status={status} onRefresh={onRefresh} onOpenAiSetup={onOpenAiSetup ? (providerId) => closeThen(() => onOpenAiSetup(providerId)) : undefined} />
					</div>
					<div className="settings-part"><RoomInstructionsSection status={status} onDirtyChange={handleInstructionsDirtyChange} registerSave={registerInstructionsSave} /></div>
				</>)}
				{part("workspace", <RoomWorkspaceSection status={status} answering={roomAnswering} onRefresh={onRefresh} />)}
				{part("skills", <RoomSkillsSection status={status} visible={pane === "skills"} onOpenSkillsLibrary={onOpenSkillsLibrary ? (skillName) => closeThen(() => onOpenSkillsLibrary(skillName)) : undefined} />)}
				{part("connectors", <RoomConnectorsSection status={status} onOpenConnectors={onOpenConnectors ? () => closeThen(onOpenConnectors) : undefined} />)}
				{part("memory", <RoomMaintenanceSection status={status} onRefresh={onRefresh} />)}
				{part("schedules", <RoomTasksPane status={status} onRefresh={onRefresh} />)}
			</RoomReadOnly.Provider>
			{/* The parts an edition adds say themselves who can change what they show, whatever the room around them is. */}
			<RoomReadOnly.Provider value={false}>
				{addedPanes.map(({ id, Content }) => part(id, <Content status={status} onRefresh={onRefresh} onClose={onClose} />))}
			</RoomReadOnly.Provider>
			{/* Its header too, so whoever can only read it is told so here, wherever the window opened from. */}
			{part("danger", <RoomReadOnly.Provider value={!controls.changes}>
				{lookNext && <PaneHeader title={last.label} />}
				<div className="settings-joined">
					<RoomSessionSection status={status} answering={roomAnswering} alone={!controls.ownerOnly} onRefresh={onRefresh} onMementoApplied={onMementoApplied} onMementoForget={onMementoForget} />
					{controls.ownerOnly && <RoomDangerZone status={status} visible={pane === "danger"} onArchive={archiveAndClose} onPurge={purgeAndClose} />}
				</div>
			</RoomReadOnly.Provider>)}
		</SettingsDialog>
	);
}
