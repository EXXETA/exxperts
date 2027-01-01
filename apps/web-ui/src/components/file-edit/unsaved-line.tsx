import { useSyncExternalStore } from "react";
import { onOpenFiles, openFiles, saveOpenFile } from "../../files-first";

/**
 * At the message box, while a file of this room is open with changes that aren't saved: the room reads the file as it was
 * saved last. It comes once the person writes to the room or talks with it, so that nothing moves while they write in the
 * file.
 */
export function UnsavedLine({ roomId }: { roomId: string }) {
	const files = useSyncExternalStore(onOpenFiles, openFiles).filter((file) => file.unsaved && file.key.startsWith(`${roomId}:`));
	return files.map(({ key, name }) => (
		<div key={key} className="composer-edit-line composer-goes composer-unsaved">
			<span role="status" title={name}>{name} has unsaved changes. The room reads the saved version.</span>
			<button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onMouseDown={(event) => event.preventDefault()} onClick={() => saveOpenFile(key)}>Save</button>
		</div>
	));
}
