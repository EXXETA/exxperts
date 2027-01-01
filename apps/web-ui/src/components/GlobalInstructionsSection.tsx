import { useKeptState } from "./kept-state";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../api";
import { allRoomsTextIs } from "../all-rooms-text";
import type { GlobalInstructionsResponse } from "../types";
import { ROOM_INSTRUCTIONS_MAX_CHARS } from "../../../web-server/src/persistent-room-instructions-text";
import { EMPTY_INSTRUCTIONS_BOX, GLOBAL_INSTRUCTIONS_PLACEHOLDER, instructionsClearLink, measureInstructionsDraft, readInstructionsReply, reduceInstructionsBox, instructionsSaveFoot, useSavedAtLabel, type InstructionsBoxState } from "./instructions-pane-shared";
import { globalSavedLineAfter } from "../room-instructions-outcome";
import { PaneFoot, PaneHeader } from "./pane-header";
import { BoxMicrophone } from "./voice-field";
import { useRegisteredSave, type RegisterSave } from "./use-registered-save";
import { SHARED_SERVER_ADMIN_LINE, sharedServerRole, useRemoteClientContext } from "../remote-client-context";
import { said } from "../words";

export async function fetchGlobalInstructions(): Promise<GlobalInstructionsResponse> {
	const response = await apiFetch("/api/settings/instructions");
	return readInstructionsReply<GlobalInstructionsResponse>(response, "Could not load the global instructions");
}

/** `over`: the saved text that was changed. Where another is saved by now, `changed` gets it, nothing is written and the answer says so. */
async function saveGlobalInstructions(text: string, over: GlobalInstructionsResponse, changed: (now: GlobalInstructionsResponse) => void): Promise<GlobalInstructionsResponse> {
	const response = await apiFetch("/api/settings/instructions", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ text, over: over.instructions.fingerprint }),
	});
	if (response.status === 409) changed((await response.clone().json() as { now: GlobalInstructionsResponse }).now);
	return readInstructionsReply<GlobalInstructionsResponse>(response, "Could not save the instructions");
}

/**
 * Settings → General → Instructions for all rooms: the one text every room follows before its own.
 * The same pane as a room's, one level up: the same counter on the same
 * shared normalization, the same refusals landing verbatim with the draft
 * intact, the same Clear that only empties the box. Which rooms follow it
 * is each room's own switch, in that room's
 * Instructions pane; this pane says so and offers no per-room control. An
 * unsaved draft is reported through onDirtyChange, the way the room's pane
 * does, so leaving Settings → General → Instructions for all rooms asks first.
 */
export function GlobalInstructionsSection({ onDirtyChange, registerSave }: { onDirtyChange?: (dirty: boolean) => void; registerSave?: RegisterSave }) {
	const boxRef = useRef<HTMLTextAreaElement>(null);
	const [loaded, setLoaded] = useKeptState<GlobalInstructionsResponse | null>("global-instructions", null);
	const openedWith = useRef(loaded);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [reloadToken, setReloadToken] = useState(0);
	// The box and what Clear took out of it; the rule is in reduceInstructionsBox.
	const [box, setBox] = useState<InstructionsBoxState>(() => (loaded ? reduceInstructionsBox(EMPTY_INSTRUCTIONS_BOX, { type: "reload", value: loaded.instructions.text }) : EMPTY_INSTRUCTIONS_BOX));
	const draft = box.draft;
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	// On a shared server the text reaches every room in the company, so only its
	// admin changes it, told so in the pane's line: anyone else sees it
	// read-only, with one line.
	const role = sharedServerRole(useRemoteClientContext());
	const readOnly = role === "member";

	useEffect(() => {
		let cancelled = false;
		const shown = openedWith.current;
		openedWith.current = null;
		if (!shown) setLoaded(null);
		setLoadError(null);
		setMessage(null);
		setError(null);
		fetchGlobalInstructions()
			.then((response) => {
				if (cancelled) return;
				setLoaded(response);
				// The words the page opened with still hold: what was typed meanwhile stays.
				if (shown?.instructions.text !== response.instructions.text) setBox((state) => reduceInstructionsBox(state, { type: "reload", value: response.instructions.text }));
			})
			.catch((e) => {
				if (!cancelled) setLoaded(null);
				if (!cancelled) setLoadError((e as Error).message);
			});
		return () => {
			cancelled = true;
		};
	}, [reloadToken]);

	const stored = loaded?.instructions.text ?? "";
	const unreadable = loaded?.instructions.unreadable ?? null;
	const maxChars = loaded?.maxChars ?? ROOM_INSTRUCTIONS_MAX_CHARS;
	const { measured, over, controls, counter, counterSpoken, controlsLine } = measureInstructionsDraft(draft, maxChars);
	const dirty = loaded !== null && measured !== stored;
	// A file that cannot be read shows as an empty box, and the empty draft
	// still differs from what is stored: Save replaces or removes it.
	const canSave = !readOnly && loaded !== null && (dirty || !!unreadable) && over === 0 && controls === 0 && !saving;
	const savedAt = useSavedAtLabel(loaded?.instructions.updatedAt);
	const foot = instructionsSaveFoot({ loaded: loaded !== null, dirty, unreadable: !!unreadable, savedAt });
	const clearLink = instructionsClearLink(box, saving);
	const clearButton = clearLink && (
		<button className="rs-btn rs-btn-quiet" type="button" disabled={clearLink.disabled} onClick={() => { setBox((state) => reduceInstructionsBox(state, { type: "link" })); setMessage(null); setError(null); }}>{clearLink.label}</button>
	);
	const stateLine = foot.line && <span className="room-instructions-state">{foot.line}</span>;
	const discardButton = foot.discard && <button className="rs-btn rs-btn-quiet" type="button" disabled={saving} onClick={() => { setBox((state) => reduceInstructionsBox(state, { type: "reload", value: stored })); setMessage(null); setError(null); }}>Discard</button>;
	const saveButton = foot.save && <button className="rs-btn rs-btn-primary" type="button" disabled={!canSave} onClick={() => void submit(measured)}>{saving ? "Saving…" : "Save"}</button>;

	// A read that takes the admin's role away puts the box back to what is saved:
	// a draft there could no longer be saved, nor asked about on leaving.
	useEffect(() => {
		if (readOnly) setBox((state) => reduceInstructionsBox(state, { type: "reload", value: stored }));
	}, [readOnly]);

	useEffect(() => {
		onDirtyChange?.(dirty);
	}, [dirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

	// Save and close in the unsaved question: the Save button's save.
	useRegisteredSave(registerSave, async () => canSave && submit(measured));

	async function submit(text: string): Promise<boolean> {
		if (!loaded) return false;
		setSaving(true);
		setBox((state) => reduceInstructionsBox(state, { type: "save" }));
		setError(null);
		setMessage(null);
		try {
			const response = await saveGlobalInstructions(text, loaded, setLoaded);
			allRoomsTextIs(response.instructions.text);
			setLoaded(response);
			setBox((state) => reduceInstructionsBox(state, { type: "reload", value: response.instructions.text }));
			setMessage(globalSavedLineAfter(response.instructions.text));
			return true;
		} catch (e) {
			setError((e as Error).message || "Could not save the instructions.");
			return false;
		} finally {
			setSaving(false);
		}
	}

	return (
		<section className="ai-setup-section room-instructions-section" aria-label="Global instructions">
			<PaneHeader
				title="Instructions"
			/>
			{loadError && (
				<div className="workspaces-error">
					{loadError}{" "}
					<button className="rs-btn" type="button" onClick={() => setReloadToken((token) => token + 1)}>Try again</button>
				</div>
			)}
			{unreadable && (
				<div className="workspaces-error">The global instructions cannot be read right now ({said(unreadable)}). New conversations start without them; a conversation that is already open keeps the text it started with.</div>
			)}
			{/* Clear hangs in the box's top right corner from a row with no height, so the box never moves. */}
			<div className="instructions-box">
			<textarea
				ref={boxRef}
				className="launcher-path-input room-instructions-textarea"
				value={draft}
				rows={12}
				placeholder={GLOBAL_INSTRUCTIONS_PLACEHOLDER}
				aria-label="Global instructions"
				aria-describedby={controlsLine ? "global-instructions-count global-instructions-controls" : "global-instructions-count"}
				disabled={loaded === null || saving}
				readOnly={readOnly}
				onChange={(event) => { const value = event.target.value; setBox((state) => reduceInstructionsBox(state, { type: "type", value })); setMessage(null); setError(null); }}
			/>
			<div className="room-instructions-foot">
				<span id="global-instructions-count" className={`room-instructions-count${over > 0 ? " over" : measured.length < maxChars * 0.8 ? " is-far" : ""}`} aria-live="polite"><span aria-hidden="true">{counter}</span><span className="sr-only">{counterSpoken}</span></span>
				{readOnly ? <p className="cli-note">{SHARED_SERVER_ADMIN_LINE}{foot.line ? ` ${foot.line}.` : ""}</p> : <div className="rs-pane-actions">
					<>{stateLine}<BoxMicrophone of={boxRef} />{clearButton}{discardButton}{saveButton}</>
				</div>}
			</div>
			{controlsLine && <p id="global-instructions-controls" className="room-instructions-controls">{controlsLine}</p>}
			</div>
			<PaneFoot>{role ? "How the AI should answer in your company's rooms. Each room can switch them off." : "How the AI should answer in all your rooms. Each room can switch them off."}</PaneFoot>
			{message && <div className="workspaces-success">{message}</div>}
			{error && <div className="workspaces-error">{error}</div>}
		</section>
	);
}
