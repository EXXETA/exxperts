import { type ComponentType, type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { textCanBeEdited } from "../../../../web-server/src/plain-text-preview";
import { type EditText, TEXT_EDITED_MAX_CHARS } from "../../../../web-server/src/room-folder-shapes";
import { ApiRequestError } from "../../api";
import { isGone } from "../../folder-changes";
import { EditButtons, EditWord } from "./edit-head";
import { filePlace } from "./edit-place";
import { type FileDraft, readFileDraft } from "./file-draft";
import type { FileEditorProps } from "./FileEditor";
import { useHeldPhase } from "./held-phase";

/**
 * The way from a file on show to the same file open for writing, and back. The file stays on screen until the editor
 * stands ready in its place, and is there again with the person's words the moment they are done.
 */

/** `text`: what the file holds now, where all of it was saved. */
export interface LeftFile { text: string | null; top: number }

const load = () => import("./FileEditor");
const SCROLLERS = ".file-markdown-page, .file-text";
const NOT_OPENED = "This file couldn't be opened for writing. Try again.";

type Phase = { at: "shown"; left?: LeftFile } | { at: "opening" } | { at: "open"; Editor: ComponentType<FileEditorProps>; now: EditText; draft: FileDraft | null; as: FileEditorProps["as"]; top: number } | { at: "failed"; line: string };

const SHOWN: Phase = { at: "shown" };

/** A file on show: `path` is a whole one in the room's folders, or `files/` and the name of a chat file. */
export interface ChangedFile { roomId: string; path: string; name: string; bytes?: number }

export interface FileEdit { /** In the head: Edit, or Done while it is open. */ button: ReactNode; /** In place of the line under the head and the file, while it is open. */ editor: ReactNode; /** The words to show at once after writing, until the file is read again. */ words?: string }

/** `may`: the file is on show by itself, and the person may change files in its folder. `byRoom`: the room saved it last. */
export function useFileEdit(file: ChangedFile | undefined, extension: string, viewer: RefObject<HTMLElement>, { may, byRoom, asWritten }: { may: boolean; byRoom: boolean; asWritten: boolean }): FileEdit | null {
	const key = file ? `${file.roomId}\n${file.path}` : "";
	const [phase, setHeld] = useHeldPhase<Phase>(key, may, SHOWN);
	const keyNow = useRef(key);
	keyNow.current = key;
	const end = useRef<() => void>(() => {});
	const left = phase.at === "shown" ? phase.left : undefined;
	// Where the person was in the file, before it is painted again.
	useLayoutEffect(() => {
		const scroller = left && viewer.current?.querySelector<HTMLElement>(SCROLLERS);
		if (scroller) scroller.scrollTop = left!.top;
		// The keys were in the editor, which is gone: they go to the button that opens it again, not to nowhere.
		if (left && document.activeElement === document.body) viewer.current?.querySelector<HTMLElement>(".file-edit-open")?.focus({ preventScroll: true });
	}, [left]);

	if (!file || !may || !textCanBeEdited(file.name) || (file.bytes ?? 0) > TEXT_EDITED_MAX_CHARS * 4) return null;

	const place = filePlace(file.roomId, file.path);
	const open = async () => {
		const to = (next: Phase) => { if (keyNow.current === key) setHeld({ key, phase: next }); };
		to({ at: "opening" });
		try {
			const [{ default: Editor }, now] = await Promise.all([load(), place.read()]);
			const as = extension === ".txt" ? "words" : asWritten ? "code" : "page";
			to({ at: "open", Editor, now, draft: readFileDraft(place.key), as, top: viewer.current?.querySelector<HTMLElement>(SCROLLERS)?.scrollTop ?? 0 });
		} catch (e) {
			// Moved or deleted: the head says so once it is looked for again.
			if (isGone(e)) {
				to(SHOWN);
				return place.changed();
			}
			to({ at: "failed", line: e instanceof ApiRequestError && e.code === "not_editable" ? e.message : NOT_OPENED });
		}
	};
	// Pressed, it keeps the keys until the editor takes them: a disabled button would lose them to the message box.
	if (phase.at !== "open") {
		return {
			words: left?.text ?? undefined,
			editor: null,
			button: (
				<>
					{phase.at === "failed" && <span className="asset-viewer-footer-note" role="alert">{phase.line}</span>}
					<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm artifact-viewer-quiet file-edit-open" title="Edit" aria-disabled={phase.at === "opening"} onPointerEnter={() => void load().catch(() => {})} onClick={() => { if (phase.at !== "opening") void open(); }}><EditWord /></button>
				</>
			),
		};
	}
	return {
		button: <EditButtons fileKey={place.key} onDone={() => end.current()} />,
		editor: <phase.Editor key={key} place={place} name={file.name} byRoom={byRoom} now={phase.now} draft={phase.draft} as={phase.as} top={phase.top} bindEnd={(does) => { end.current = does; }} onLeave={(next) => setHeld({ key, phase: { at: "shown", left: next } })} />,
	};
}
