import { useState } from "react";
import type { FolderEntry } from "../../../web-server/src/room-folder-shapes";
import { resolveRouteUrl, type ArtifactRef } from "./ArtifactViewer";
import { showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { type FolderFileShown, notOpenedLine, OPEN_WORDS, openChatFileInProgram, takeAction } from "./folder-files";
import { OpenInProgramIcon } from "./icons";
import { RoomMenu } from "./room-menu";
import { PLAIN_TEXT_PREVIEW_EXTENSIONS } from "../../../web-server/src/plain-text-preview";

interface Props {
	taskId: string;
	artifact: ArtifactRef;
	/** The room — needed to compose room-files URLs for user-added rows. */
	roomId?: string;
	/** The specialist's summary — the done-card's "Details" disclosure, relocated
	 * here when the card was retired. */
	summary?: string;
	/** Save: export a snapshot to a folder the user picks. Absent = not saveable (legacy store rows). */
	onSaveTo?: () => void;
	/** Orphan rows only (contract §4): manual per-task delete of the files. */
	onDelete?: () => void;
	/** A chat file that opens in its program at the computer, as a fresh copy: the program it opens in. */
	opens?: FolderEntry["opens"];
	/** A Markdown file drawn as a page: shows it as written, and back. */
	onAsWritten?: () => void;
}

const MORE_FOR_FILE = "More for this file";
const asWrittenItem = (onAsWritten?: () => void) => (onAsWritten ? [{ label: "Show formatting or plain text", onPick: onAsWritten }] : []);

/** What a browser shows by itself; any other kind would be an error page. */
const showsInATab = (extension: string) => [".pdf", ".html", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".md"].includes(extension) || PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension);

/** A file route's download form. */
export function fileDownloadUrl(routeUrl: string): string {
	return `${routeUrl}${routeUrl.includes("?") ? "&" : "?"}download=1`;
}

/** Open in its program, on the person's click; one line when it couldn't. */
function OpenInProgram({ opens, open, failedLine }: { opens: NonNullable<FolderEntry["opens"]>; open: () => Promise<void>; failedLine: string }) {
	const [failed, setFailed] = useState(false);
	return (
		<>
			{failed && <span className="asset-viewer-footer-note" role="alert">{failedLine}</span>}
			<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm artifact-viewer-quiet asset-viewer-open" onClick={() => { setFailed(false); open().catch(() => setFailed(true)); }}>
				<OpenInProgramIcon size={14} />{OPEN_WORDS[opens]}
			</button>
		</>
	);
}

/** A folder file's actions at the computer: open it in its program, or show it where it is. Nothing is copied. */
export function FolderFileFooter({ file, onAsWritten }: { file: FolderFileShown; onAsWritten?: () => void }) {
	const finder = file.system === "windows" ? "Explorer" : "Finder";
	const [shownFailed, setShownFailed] = useState(false);
	return (
		<>
			{shownFailed && <span className="asset-viewer-footer-note" role="alert">{notOpenedLine("show", finder)}</span>}
			{file.opens && <OpenInProgram opens={file.opens} open={() => takeAction(file.roomId, file.path, "open")} failedLine={notOpenedLine("open", finder)} />}
			<RoomMenu label={MORE_FOR_FILE} items={[
				...(file.system ? [{ label: `Show in ${finder}`, onPick: () => { setShownFailed(false); takeAction(file.roomId, file.path, "show").catch(() => setShownFailed(true)); } }] : []),
				...asWrittenItem(onAsWritten),
			]} />
		</>
	);
}

/**
 * What a person does with a file of the room's, in the viewer's head: open it
 * in its program, and the rest behind ⋯. Download and Save are snapshots:
 * nothing syncs back. Changes to a file are asked for in the chat.
 */
export function AssetViewerFooter({ taskId, artifact, roomId, summary, onSaveTo, onDelete, opens, onAsWritten }: Props) {
	// Save opens a native folder dialog on the computer; hidden for remote
	// devices (Download remains the take-away there).
	const remoteClient = useRemoteClientContext();
	const [detailsOpen, setDetailsOpen] = useState(false);
	const resolved = resolveRouteUrl(taskId, artifact.relativePath, roomId);
	const routeUrl = "url" in resolved ? resolved.url : null;
	const downloadUrl = routeUrl ? fileDownloadUrl(routeUrl) : null;
	// Only this room's own chat file, at the computer: a fresh copy of it opens, never the stored file.
	const shelfName = artifact.relativePath.startsWith("files/") ? artifact.relativePath.slice("files/".length) : null;
	const opensHere = opens && roomId && shelfName && showsComputerOnlyControls(remoteClient) ? opens : null;

	function downloadSnapshot() {
		if (!downloadUrl) return;
		const anchor = document.createElement("a");
		anchor.href = downloadUrl;
		anchor.rel = "noopener";
		document.body.appendChild(anchor);
		anchor.click();
		anchor.remove();
	}

	return (
		<>
			{opensHere && roomId && shelfName && <OpenInProgram opens={opensHere} open={() => openChatFileInProgram(roomId, shelfName)} failedLine={notOpenedLine("open", "Finder")} />}
			<RoomMenu label={MORE_FOR_FILE} items={[
				...(downloadUrl ? [{ label: "Download", onPick: downloadSnapshot }] : []),
				...(onSaveTo && showsComputerOnlyControls(remoteClient) ? [{ label: "Save to a folder…", onPick: onSaveTo }] : []),
				...asWrittenItem(onAsWritten),
				...(routeUrl && showsInATab(artifact.extension.toLowerCase()) ? [{ label: "Open in a new tab", onPick: () => void window.open(routeUrl, "_blank", "noopener,noreferrer") }] : []),
				...(summary ? [{ label: detailsOpen ? "Hide details" : "Details", onPick: () => setDetailsOpen((now) => !now) }] : []),
				...(onDelete ? [{ label: "Delete", danger: true, apart: true, onPick: onDelete }] : []),
			]} />
			{detailsOpen && summary && <div className="asset-viewer-summary">{summary}</div>}
		</>
	);
}
