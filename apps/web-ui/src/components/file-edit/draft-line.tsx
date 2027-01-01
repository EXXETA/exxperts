import { clockWhen } from "../../clock";

/** What the person changed the last time and didn't save stands in the editor (`at`: from when): said until they change something or save. */
export function DraftLine({ at, state, onDiscard }: { at: number | null; state: string; onDiscard: () => void }) {
	if (at === null || state !== "unsaved") return null;
	return (
		<div className="file-edit-line file-edit-draft">
			<span>You changed this {clockWhen(new Date(at).toISOString())} and didn't save it. Your changes are here again.</span>
			<button type="button" className="rs-btn rs-btn-sm" onClick={onDiscard}>Discard</button>
		</div>
	);
}
