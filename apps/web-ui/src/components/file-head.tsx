import type { ReactNode } from "react";
import type { KeptVersion } from "../../../web-server/src/room-folder-shapes";
import { clockTime } from "../clock";
import { dayLocale } from "../person-locale";
import { showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { fileActs } from "./file-acts";
import type { RoomMenuItem } from "./room-menu";

/**
 * An open file's head, one row for every kind: its name with how it stands under it, what is needed most beside it, and
 * all else in words behind ⋯.
 */

export interface FileAbout {
	name: string;
	/** What made it: a template's name. It goes before its size and time. */
	from?: string;
	/** Its size, whose it is and when, while nobody changed it. */
	facts?: ReactNode;
	versions?: { shown: boolean; onToggle: () => void; now: KeptVersion } | null;
	/** The picture this one was made from, and the way back to the one made from it. */
	others?: ReadonlyArray<{ label: string; name: string; onOpen: () => void }>;
	downloadUrl?: string | null;
	/** A folder file on a computer whose Finder or Explorer the app can't open. */
	onDownload?: () => void;
	showIn?: string;
	onShow?: () => void;
	onRename?: (newName: string) => void;
	onDelete?: () => void;
}

/** When it was saved: the minute for today's, the day for an older one. */
function when(at: number): string {
	const day = new Date(at);
	return day.toDateString() === new Date().toDateString() ? clockTime(day.toISOString()) : day.toLocaleDateString(dayLocale(), { day: "numeric", month: "short" });
}

/** Who changed it last. All of these are saved: what isn't is said by the editor. */
const CHANGED: Record<KeptVersion["by"], string> = { person: "Edited by you", back: "Earlier version", room: "Changed by the room" };

/** Under the name: how the file stands. */
export function FileStands({ from, facts, versions, others = [] }: FileAbout) {
	const last = versions && (versions.now.stayed ?? versions.now);
	return (
		<div className="file-head-line">
			{last ? <span className="file-line file-changed">{CHANGED[last.by]}<span>, {when(last.at)}</span></span> : from ? <span className="file-line">{from}</span> : facts}
			{versions && <button type="button" className="file-head-link" onClick={versions.onToggle}>{versions.shown ? "Back to the file" : "See changes"}</button>}
			{others.map((other) => <button key={other.label} type="button" className="file-head-link" title={other.name} onClick={other.onOpen}>{other.label}</button>)}
		</div>
	);
}

/** What is done to the file itself, for the ⋯ of its head. */
export function useFileMenu(): (file: FileAbout | null, rename: () => void) => RoomMenuItem[] {
	const computer = showsComputerOnlyControls(useRemoteClientContext());
	return (file, rename) => (file ? fileActs({ downloadUrl: file.downloadUrl, onDownload: file.onDownload, onDelete: file.onDelete, ...(computer ? { showIn: file.showIn, onShow: file.onShow } : {}), ...(file.onRename ? { onRename: rename } : {}) }).map(({ label, icon, href, onPick }) => ({
		label,
		icon,
		...(label === "Delete" ? { danger: true } : {}),
		onPick: () => { if (href) Object.assign(document.createElement("a"), { href, download: "" }).click(); else onPick?.(); },
	})) : []);
}

/** The menu's rows with Delete last, whoever it is from. */
export const menuRows = (file: readonly RoomMenuItem[], more: readonly RoomMenuItem[]): RoomMenuItem[] => [...file.filter((row) => !row.danger), ...more.filter((row) => !row.danger), ...more.filter((row) => row.danger), ...file.filter((row) => row.danger)];
