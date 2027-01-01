import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { clockTime, clockWhen } from "../../clock";
import { onOpenFiles, openFiles, type OpenState, saveOpenFile } from "../../files-first";
import { onFolderFilesChanged } from "../../folder-changes";
import { chordWords } from "../../platform";
import { CheckIcon, PencilIcon, SaveIcon } from "../icons";
import { draftKey, readFileDraft } from "./file-draft";

/** The head of a file that is open for writing: whether it is saved, under its name, and Save and Done beside it. */

const WORDS: Record<OpenState, string> = { saved: "Saved", unsaved: "Unsaved changes", writing: "Saving…", late: "Not saved yet, trying again", refused: "Not saved", asks: "Not saved" };

const useOpenState = (key: string): OpenState => useSyncExternalStore(onOpenFiles, openFiles).find((file) => file.key === key)?.state ?? "saved";

/** The tick stands only while every letter is in the file. Heard is only what needs the person. */
export function EditStands({ roomId, path }: { roomId: string; path: string }) {
	const state = useOpenState(draftKey(roomId, path)), before = useRef(state);
	const [at, setAt] = useState<string | null>(null);
	useEffect(() => {
		if (state === "saved" && before.current !== "saved" && before.current !== "unsaved") setAt(clockTime(new Date().toISOString()));
		before.current = state;
	}, [state]);
	const words = state === "saved" && at ? `Saved ${at}` : WORDS[state], fine = state === "saved" || state === "writing" || state === "unsaved";
	return (
		<div className="file-head-line">
			<span className={`file-edit-saved is-${state}${fine ? "" : " is-not"}`} aria-hidden="true">{state === "saved" && <CheckIcon size={13} />}{words}</span>
			<span className="sr-only" role="status">{fine ? "" : words}</span>
		</div>
	);
}

export function EditButtons({ fileKey, onDone }: { fileKey: string; onDone: () => void }) {
	const state = useOpenState(fileKey), idle = state === "saved" || state === "writing";
	// Wherever the keys are: a press on something beside the file takes them out of it.
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "s") return;
			event.preventDefault();
			saveOpenFile(fileKey);
		};
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, [fileKey]);
	return (
		<>
			{/* The keys stay in the file: a press takes them from nobody. */}
			<button type="button" className={`rs-btn ${idle ? "rs-btn-quiet" : "rs-btn-primary"} rs-btn-sm rs-btn-mark file-edit-save`} aria-label="Save" title={state === "saved" ? "Everything is saved" : `Save (${chordWords("S")})`} aria-disabled={idle || undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => { if (!idle) saveOpenFile(fileKey); }}><SaveIcon size={17} /></button>
			<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm file-edit-done" onClick={onDone}>Done</button>
		</>
	);
}

/** Changes of the person's own that were never saved wait in this browser, and the page shows the file without them: from when they are. */
export function useKeptChanges(file: { roomId: string; path: string } | undefined, writing: boolean): number | null {
	const key = file ? draftKey(file.roomId, file.path) : "";
	const [kept, setKept] = useState<{ key: string; at: number } | null>(null);
	useEffect(() => {
		if (!key || writing) return;
		const look = () => {
			const draft = readFileDraft(key);
			setKept(draft && { key, at: draft.at });
		};
		look();
		// A save that goes on behind the closed editor may bring them in after all.
		return onFolderFilesChanged(look);
	}, [key, writing]);
	return kept?.key === key && !writing ? kept.at : null;
}

/** What the button that opens a file for writing says. */
export const EditWord = () => <><PencilIcon size={16} /><span>Edit</span></>;

const KEPT = "Not saved yet. Press Edit.";
/** In place of how the file stands: what the person sees isn't all they did. */
export function KeptStands({ at }: { at: number }) {
	return <div className="file-head-line"><span className="file-edit-saved is-not" role="status" title={`${KEPT} Changed ${clockWhen(new Date(at).toISOString())}.`}><span>{KEPT}</span></span></div>;
}
