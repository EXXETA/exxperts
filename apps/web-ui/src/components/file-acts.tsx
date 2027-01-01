import type { ReactNode } from "react";
import type { FolderEntry } from "../../../web-server/src/room-folder-shapes";
import { OPEN_WORDS } from "./folder-files";
import { DownloadIcon, FolderIcon, OpenInProgramIcon, RenameIcon, TrashIcon } from "./icons";

/** One thing a person does to a file with one press: `href` for a download, `onPick` for the rest. */
export interface FileAct { label: string; icon: ReactNode; onPick?: () => void; href?: string }

/** What can be done to a file, in one order everywhere: open it in its program, take a copy or see where it is, name it, delete it. */
export function fileActs({ opens, onOpen, downloadUrl, onDownload, showIn, onShow, onRename, onDelete }: { opens?: FolderEntry["opens"]; onOpen?: () => void; downloadUrl?: string | null; onDownload?: () => void; showIn?: string; onShow?: () => void; onRename?: () => void; onDelete?: () => void }): FileAct[] {
	return [
		...(opens && onOpen ? [{ label: OPEN_WORDS[opens], icon: <OpenInProgramIcon size={15} />, onPick: onOpen }] : []),
		...(downloadUrl ? [{ label: "Download", icon: <DownloadIcon size={15} />, href: downloadUrl }] : onDownload ? [{ label: "Download", icon: <DownloadIcon size={15} />, onPick: onDownload }] : []),
		...(showIn && onShow ? [{ label: `Show in ${showIn}`, icon: <FolderIcon size={15} />, onPick: onShow }] : []),
		...(onRename ? [{ label: "Rename", icon: <RenameIcon size={15} />, onPick: onRename }] : []),
		...(onDelete ? [{ label: "Delete", icon: <TrashIcon size={15} />, onPick: onDelete }] : []),
	];
}

/** The same as marks in a row, each with its word on hover. */
export function FileActs({ acts, name, className }: { acts: readonly FileAct[]; name: string; className?: string }) {
	if (acts.length === 0) return null;
	return (
		<span className={`file-acts${className ? ` ${className}` : ""}`} role="group" aria-label={`For ${name}`}>
			{acts.map(({ label, icon, href, onPick }) => (href
				? <a key={label} className="rs-btn rs-btn-icon rs-btn-sm" href={href} download="" draggable={false} aria-label={`${label}: ${name}`} title={label}>{icon}</a>
				: <button key={label} type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label={`${label}: ${name}`} title={label} onClick={onPick}>{icon}</button>))}
		</span>
	);
}

/** The field a file's name turns into. The name is chosen without its ending, which stays unless the person changes it too. */
export function RenameField({ name, onName, onLeave }: { name: string; onName: (name: string) => void; onLeave: () => void }) {
	const commit = (input: HTMLInputElement) => {
		const next = input.value.trim();
		onLeave();
		if (next && next !== name) onName(next);
	};
	return (
		<input
			autoFocus
			className="assets-rename-input"
			defaultValue={name}
			aria-label={`New name for ${name}`}
			onFocus={(event) => { const dot = name.lastIndexOf("."); event.target.setSelectionRange(0, dot > 0 ? dot : name.length); }}
			onKeyDown={(event) => {
				if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
				// Escape here ends the rename, not the panel around it.
				else if (event.key === "Escape") { event.stopPropagation(); event.currentTarget.value = name; onLeave(); }
			}}
			onBlur={(event) => commit(event.currentTarget)}
		/>
	);
}
