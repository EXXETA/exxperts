import { useEffect, useMemo, useState } from "react";
import type { FileStep, StepFile } from "../../../web-server/src/room-folder-shapes";
import { changedFiles, changesSaid, useChanges } from "../answer-changes";
import { showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { linesOf } from "./made-files";
import type { MessageAttachmentAccess } from "./Message";
import { plural, t } from "../words";
import { FileIcon, TrashIcon } from "./icons";

/** The folder a file is in, as far as a person needs it: from the room's folder, else the one it lies in. */
export const folderOf = (path: string): string => {
	const parts = path.split(/[\\/]/).slice(0, -1);
	return /^(?:[\\/]|[a-z]:)/i.test(path) ? parts.at(-1) ?? "" : parts.join("/");
};
export const fileNameOf = (path: string): string => path.split(/[\\/]/).at(-1) ?? path;

/** Where a file was before the room gave it another name or place. */
export function movedSaid({ path, from = "" }: StepFile): string {
	const renamed = fileNameOf(path) !== fileNameOf(from), elsewhere = from.slice(0, -fileNameOf(from).length) !== path.slice(0, -fileNameOf(path).length);
	if (!elsewhere) return `Renamed from ${fileNameOf(from)}`;
	const place = renamed ? from : folderOf(from);
	return place ? `Moved from ${place}` : "Moved from the room's folder";
}

/** What the answer did to one file, by what the chat itself knows. */
export function didSaid(file: StepFile): string {
	const lines = file.lines ? linesOf(file.lines) : "";
	if (file.did === "new") return "New";
	if (file.files) return plural(file.files, "{n} file deleted|{n} files deleted");
	if (file.did === "deleted") return "Deleted";
	if (file.did === "moved") return file.changed ? `${movedSaid(file)}, and changed` : movedSaid(file);
	return lines || "Changed";
}

const PHONE_LIST = 50;

/**
 * The one line under an answer that touched several files. A press opens the list of them beside the chat; on a phone the
 * names unfold here, for the files themselves and the way back are at the computer.
 */
export function ChangesLine({ steps, access }: { steps: readonly FileStep[]; access?: MessageAttachmentAccess }) {
	const atComputer = showsComputerOnlyControls(useRemoteClientContext()) && access?.onSeeChanges !== undefined;
	const files = useMemo(() => changedFiles(steps), [steps]);
	const more = steps.reduce((sum, step) => sum + (step.more ?? 0), 0);
	const [element, setElement] = useState<HTMLElement | null>(null);
	const [seen, setSeen] = useState(false);
	const [open, setOpen] = useState(false);
	useEffect(() => {
		if (!atComputer || !element || seen) return;
		const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setSeen(true); }, { rootMargin: "200px" });
		observer.observe(element);
		return () => observer.disconnect();
	}, [atComputer, element, seen]);
	const { now } = useChanges(access?.roomId, steps, atComputer && seen);
	const undone = now?.files.filter((file) => file.stands === "undone").length ?? 0;
	const did = changesSaid(files, more);
	const line = undone === 0 ? did : files.length === 1 && more === 0 ? t("{did}, undone", { did }) : now!.files.every((file) => file.stands === "undone" || file.stands === "same") ? t("{did}, all undone", { did }) : t("{did}, {n} undone", { did, n: undone });
	const words = <><span className="memory-line-sign" aria-hidden="true">{files.length > 0 && files.every((file) => file.did === "deleted") ? <TrashIcon /> : <FileIcon />}</span>{line}</>;
	return (
		<div className="changes-line" ref={setElement}>
			{atComputer
				? <button type="button" className="changes-line-open" title="See what changed" onClick={() => access!.onSeeChanges!(steps)}>{words}</button>
				: <button type="button" className="changes-line-open" aria-expanded={open} onClick={() => setOpen(!open)}>{words}</button>}
			{!atComputer && open && (
				<div className="changes-names">
					<ul>{files.slice(0, PHONE_LIST).map((file) => <li key={file.path}><span>{fileNameOf(file.path)}</span><span>{didSaid(file)}</span></li>)}</ul>
					<p>{files.length > PHONE_LIST ? `And ${files.length - PHONE_LIST} more. ` : ""}See what changed in them, or undo it, at the computer.</p>
				</div>
			)}
		</div>
	);
}
