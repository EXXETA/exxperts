import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import type { PersistentAgentStatus, PersistentRoomInstructionsResponse } from "../types";
import { ROOM_INSTRUCTIONS_MAX_CHARS } from "../../../web-server/src/persistent-room-instructions-text";
import { instructionsQuietButton, EMPTY_INSTRUCTIONS_BOX, instructionsClearLink, measureInstructionsDraft, readInstructionsReply, reduceInstructionsBox, ROOM_INSTRUCTIONS_PLACEHOLDER, instructionsSaveFoot, useSavedAtLabel, type InstructionsBoxState } from "./instructions-pane-shared";
import { outcomeAfter, savedLineAfter, switchHint } from "../room-instructions-outcome";
import { PaneHeader } from "./pane-header";
import { useSettingsLookNext } from "../settings-look";
import { useRegisteredSave, type RegisterSave } from "./use-registered-save";
import { useRoomReadOnly } from "../room-read-only";
import { SHARED_SERVER_ADMIN_LINE, sharedServerRole, useRemoteClientContext } from "../remote-client-context";

/** The switch for the global instructions: on a shared server they are the organisation's. */
export const globalInstructionsSwitchLabel = (sharedServer: boolean): string => (sharedServer ? "Use the organisation's instructions in this room" : "Use the global instructions in this room");

/** What a reader who can't change the room's instructions sees when it has none. */
export const NO_ROOM_INSTRUCTIONS = "This room has no instructions yet.";

async function fetchInstructions(agentId: string): Promise<PersistentRoomInstructionsResponse> {
	const response = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/instructions`);
	return readInstructionsReply<PersistentRoomInstructionsResponse>(response, "Could not load this room's instructions");
}

async function saveInstructions(agentId: string, text: string): Promise<PersistentRoomInstructionsResponse> {
	const response = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/instructions`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ text }),
	});
	return readInstructionsReply<PersistentRoomInstructionsResponse>(response, "Could not save the instructions");
}

async function saveGlobalSwitch(agentId: string, enabled: boolean): Promise<PersistentRoomInstructionsResponse> {
	const response = await apiFetch(`/api/persistent-agents/${encodeURIComponent(agentId)}/instructions/global`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ enabled }),
	});
	return readInstructionsReply<PersistentRoomInstructionsResponse>(response, "Could not change the switch");
}

/**
 * Room settings → Instructions: the user's standing text for how this room
 * works. The draft lives here so it survives switching panes (the modal keeps
 * every pane mounted); the modal asks before closing over an unsaved draft
 * through onDirtyChange. The counter measures
 * the draft with the server's own normalization (one shared module), so Save
 * is disabled before the server would refuse, and a refusal from the server
 * (room held by a scheduled task) lands here verbatim with
 * the draft intact. Clear only empties the box; Save stores the draft, and
 * the server treats an empty text as no instructions. Above the room's
 * own text sits the one per-room control
 * for the global instructions: the switch, on by default, and under
 * it the global text folded to one line, read-only, edited in Settings.
 */
export function RoomInstructionsSection({ status, onDirtyChange, registerSave }: { status: PersistentAgentStatus; onDirtyChange?: (dirty: boolean) => void; registerSave?: RegisterSave }) {
	const readOnly = useRoomReadOnly();
	const remoteClient = useRemoteClientContext();
	const { sharedServer } = remoteClient;
	// On a shared server only the admin changes the instructions for every room.
	const globalReadOnly = sharedServerRole(remoteClient) === "member";
	const switchLabel = useSettingsLookNext() ? (sharedServer ? "Also follow the organisation's instructions" : "Also follow your instructions for every room") : globalInstructionsSwitchLabel(sharedServer);
	const [loaded, setLoaded] = useState<PersistentRoomInstructionsResponse | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [reloadToken, setReloadToken] = useState(0);
	// The box and what Clear took out of it; the rule is in reduceInstructionsBox.
	const [box, setBox] = useState<InstructionsBoxState>(EMPTY_INSTRUCTIONS_BOX);
	const draft = box.draft;
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [switching, setSwitching] = useState(false);
	const [globalOpen, setGlobalOpen] = useState(false);
	// The new look puts Clear on the line under the box, with Save and Discard.
	const lookNext = useSettingsLookNext();
	const quietInLook = instructionsQuietButton(lookNext);

	useEffect(() => {
		let cancelled = false;
		setLoaded(null);
		setLoadError(null);
		setMessage(null);
		setError(null);
		fetchInstructions(status.id)
			.then((response) => {
				if (cancelled) return;
				setLoaded(response);
				setBox((state) => reduceInstructionsBox(state, { type: "reload", value: response.instructions.text }));
			})
			.catch((e) => {
				if (!cancelled) setLoadError((e as Error).message);
			});
		return () => {
			cancelled = true;
		};
	}, [status.id, reloadToken]);

	const stored = loaded?.instructions.text ?? "";
	const unreadable = loaded?.instructions.unreadable ?? null;
	const maxChars = loaded?.maxChars ?? ROOM_INSTRUCTIONS_MAX_CHARS;
	const { measured, over, controls, counter, counterSpoken, controlsLine } = measureInstructionsDraft(draft, maxChars);
	const dirty = loaded !== null && measured !== stored;
	// A file that cannot be read shows as an empty box, and the empty draft
	// still differs from what is stored: Save replaces or removes it.
	const canSave = loaded !== null && (dirty || !!unreadable) && over === 0 && controls === 0 && !saving && !switching;
	const savedAt = useSavedAtLabel(loaded?.instructions.updatedAt);
	const foot = instructionsSaveFoot({ loaded: loaded !== null, dirty, unreadable: !!unreadable, savedAt });
	const clearLink = instructionsClearLink(box, saving);
	// The global text and this room's switch, as the server reports them.
	// An older server reports neither; then the row says so and offers nothing.
	const global = loaded?.global ?? null;
	const globalEnabled = global?.enabled ?? true;
	const globalText = global?.instructions.text ?? "";
	const globalUnreadable = global?.instructions.unreadable ?? null;
	const globalHint = switchHint(loaded);
	// On this computer the switch waits until there is something to follow.
	const nothingToFollow = !sharedServer && !!global && globalEnabled && !globalText && !globalUnreadable;
	const showGlobal = !!global && globalEnabled && !!globalText && !globalUnreadable;
	// Clear hangs in the box's corner: from the global link's row, or from a
	// row of its own while the global text is shown between that row and the box.
	const clearOwnRow = showGlobal && globalOpen;
	const clearButton = !readOnly && clearLink && (
		<button className={quietInLook} type="button" disabled={clearLink.disabled} onClick={() => { setBox((state) => reduceInstructionsBox(state, { type: "link" })); setMessage(null); setError(null); }}>{clearLink.label}</button>
	);

	const stateLine = foot.line && <span className="room-instructions-state">{foot.line}</span>;
	const discardButton = !readOnly && foot.discard && <button className={quietInLook} type="button" disabled={saving || switching} onClick={() => { setBox((state) => reduceInstructionsBox(state, { type: "reload", value: stored })); setMessage(null); setError(null); }}>Discard</button>;
	const saveButton = !readOnly && foot.save && <button className="rs-btn rs-btn-primary" type="button" disabled={!canSave} onClick={() => void submit(measured)}>{saving ? "Saving…" : "Save"}</button>;

	useEffect(() => {
		onDirtyChange?.(dirty);
	}, [dirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	// Save and close in the unsaved question: the Save button's save.
	useRegisteredSave(registerSave, async () => canSave && submit(measured));

	async function submit(text: string): Promise<boolean> {
		setSaving(true);
		setBox((state) => reduceInstructionsBox(state, { type: "save" }));
		setError(null);
		setMessage(null);
		try {
			const response = await saveInstructions(status.id, text);
			setLoaded(response);
			setBox((state) => reduceInstructionsBox(state, { type: "reload", value: response.instructions.text }));
			setMessage(savedLineAfter(response, response.instructions.text ? "save" : "saveEmpty"));
			return true;
		} catch (e) {
			// The server's sentence carries the remedy (wait for the scheduled
			// task, shorten the text); the draft stays.
			setError((e as Error).message || "Could not save the instructions.");
			return false;
		} finally {
			setSaving(false);
		}
	}

	// The switch saves on the flip and re-renders from the view the server
	// returns; the room's draft is not touched by it. A refusal (the room held
	// by a scheduled task) lands as the error line.
	async function flipGlobal(enabled: boolean): Promise<void> {
		setSwitching(true);
		setError(null);
		setMessage(null);
		try {
			const response = await saveGlobalSwitch(status.id, enabled);
			setLoaded(response);
			setMessage(outcomeAfter(response, enabled ? "on" : "off"));
		} catch (e) {
			setError((e as Error).message || "Could not change the switch.");
		} finally {
			setSwitching(false);
		}
	}

	const globalRow = (
		<div className="settings-rows">
				<label className="settings-row">
					<span className="settings-row-main">
						<span className="settings-row-label">{switchLabel}</span>
						{globalHint && !readOnly && <span className="settings-row-sub">{globalHint}</span>}
					</span>
					<input
						className="workspaces-tool-switch"
						type="checkbox"
						checked={globalEnabled}
						disabled={readOnly || loaded === null || !global || switching || saving}
						onChange={() => void flipGlobal(!globalEnabled)}
						aria-label={switchLabel}
					/>
				</label>
			</div>
	);
	const globalTextPart = (
		<>
			<div className="room-instructions-global">
				<div className="room-instructions-box-head">
					{showGlobal && (
						<button type="button" className="approval-details-toggle room-instructions-global-toggle" aria-expanded={globalOpen} aria-controls="room-instructions-global-text" onClick={() => setGlobalOpen((open) => !open)}>
							{globalOpen ? "Hide" : "Show"} {lookNext ? "them" : `the global instructions, ${globalText.length.toLocaleString()} characters`}
						</button>
					)}
					{!lookNext && !clearOwnRow && clearButton}
				</div>
				{clearOwnRow && (
					<>
						<pre id="room-instructions-global-text" className="room-instructions-global-text">{globalText}</pre>
						<p className="settings-help">{globalReadOnly ? SHARED_SERVER_ADMIN_LINE : lookNext ? "You can change them in Settings" : "Read-only here. Edit it in Settings, Instructions (the gear at the bottom of the sidebar)."}</p>
					</>
				)}
			</div>
			{!lookNext && clearOwnRow && <div className="room-instructions-box-head">{clearButton}</div>}
		</>
	);

	return (
		<div className="room-instructions-section">
			<PaneHeader
				title="Instructions"
				line={lookNext ? undefined : "Standing guidance this room follows in every conversation: how to answer, what to prefer, what to avoid. Changes apply from the next message."}
			/>
			{loadError && (
				<div className="workspaces-error">
					{loadError}{" "}
					<button className="rs-btn" type="button" onClick={() => setReloadToken((token) => token + 1)}>Try again</button>
				</div>
			)}
			{!lookNext && globalRow}
			{unreadable && (
				<div className="workspaces-error">This room's instructions cannot be read right now ({unreadable}). New conversations start without them; a conversation that is already open keeps the text it started with.</div>
			)}
			{!lookNext && globalTextPart}
			{readOnly ? (
				// Someone who can't change them reads the room's own text, or that there is none: no example, counter or handle.
				// Nothing until the text is read, and nothing when the file can't be read (the line above says so): neither says there is none.
				loaded === null || unreadable ? null : draft ? <pre className="room-instructions-global-text room-instructions-read">{draft}</pre> : <p className="settings-help room-instructions-read">{NO_ROOM_INSTRUCTIONS}</p>
			) : (
			<div className="instructions-box">
			<textarea
				className="launcher-path-input room-instructions-textarea"
				value={draft}
				rows={12}
				placeholder={ROOM_INSTRUCTIONS_PLACEHOLDER}
				aria-label="Room instructions"
				aria-describedby={controlsLine ? "room-instructions-count room-instructions-controls" : "room-instructions-count"}
				disabled={loaded === null || saving}
				onChange={(event) => { const value = event.target.value; setBox((state) => reduceInstructionsBox(state, { type: "type", value })); setMessage(null); setError(null); }}
			/>
			<div className="room-instructions-foot">
				<span id="room-instructions-count" className={`room-instructions-count${over > 0 ? " over" : measured.length < maxChars * 0.8 ? " is-far" : ""}`} aria-live="polite"><span aria-hidden="true">{counter}</span><span className="sr-only">{counterSpoken}</span></span>
				<div className="rs-pane-actions">
					{lookNext ? <>{stateLine}{clearButton}{discardButton}{saveButton}</> : <>{stateLine}{discardButton}{saveButton}</>}
				</div>
			</div>
			{controlsLine && <p id="room-instructions-controls" className="room-instructions-controls">{controlsLine}</p>}
			</div>
			)}
			{/* With none written there is nothing to follow, so the switch waits until there is. */}
			{lookNext && !nothingToFollow && globalRow}
			{lookNext && globalTextPart}
			{message && <div className="workspaces-success">{message}</div>}
			{error && <div className="workspaces-error">{error}</div>}
		</div>
	);
}
