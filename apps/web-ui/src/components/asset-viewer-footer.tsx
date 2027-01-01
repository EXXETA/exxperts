import { useState } from "react";
import type { FolderEntry } from "../../../web-server/src/room-folder-shapes";
import { resolveRouteUrl, type ArtifactRef } from "./ArtifactViewer";
import { showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { type FolderFileShown, folderFileUrl, LOCAL_ACTION, notOpenedLine, OPEN_WORDS, openChatFileInProgram, takeAction } from "./folder-files";
import { COULDNT_MAKE_WORD, DOWNLOAD_FOR_WORD, downloadForWord, isMarkdown, NOT_MADE_FOR_WORD } from "../word-download";
import { BookIcon, DownloadIcon, FolderIcon, InfoIcon, OpenInProgramIcon, TrashIcon } from "./icons";
import { menuRows } from "./file-head";
import { RoomMenu, type RoomMenuItem } from "./room-menu";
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
	/** What is done to the file itself, first in the ⋯. */
	menu: readonly RoomMenuItem[];
}

const MORE_FOR_FILE = "More for this file";
const asWrittenItem = (onAsWritten?: () => void) => (onAsWritten ? [{ label: "Show formatting or plain text", icon: <BookIcon />, onPick: onAsWritten }] : []);

/** What a browser shows by itself; any other kind would be an error page. */
const showsInATab = (extension: string) => [".pdf", ".html", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".md"].includes(extension) || PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension);

/** A file route's download form; one in that form already stays as it is: the route refuses two of them. */
export function fileDownloadUrl(routeUrl: string): string {
	if (/[?&]download=1(&|$)/.test(routeUrl)) return routeUrl;
	return `${routeUrl}${routeUrl.includes("?") ? "&" : "?"}download=1`;
}

/** Open in its program, on the person's click; one line when it couldn't. */
function OpenInProgram({ opens, open, failedLine }: { opens: NonNullable<FolderEntry["opens"]>; open: () => Promise<void>; failedLine: string }) {
	const [failed, setFailed] = useState(false);
	return (
		<>
			{failed && <span className="asset-viewer-footer-note" role="alert">{failedLine}</span>}
			<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm artifact-viewer-quiet asset-viewer-open" title={OPEN_WORDS[opens]} onClick={() => { setFailed(false); open().catch(() => setFailed(true)); }}>
				<OpenInProgramIcon size={14} /><span>{OPEN_WORDS[opens]}</span>
			</button>
		</>
	);
}

/** A folder file's program at the computer, a paper of its as a Word file, and the rest behind ⋯. */
export function FolderFileFooter({ file, onAsWritten, menu }: { file: FolderFileShown } & Pick<Props, "onAsWritten" | "menu">) {
	const finder = file.system === "windows" ? "Explorer" : "Finder";
	const [wordFailed, setWordFailed] = useState(false);
	const items = menuRows(menu, [
		...(isMarkdown(file.name) ? [{ label: DOWNLOAD_FOR_WORD, icon: <DownloadIcon size={16} />, onPick: () => { setWordFailed(false); downloadForWord(folderFileUrl(file.roomId, file.path), file.name, { headers: LOCAL_ACTION }).catch(() => setWordFailed(true)); } }] : []),
		...asWrittenItem(onAsWritten),
	]);
	return (
		<>
			{file.opens && <OpenInProgram opens={file.opens} open={() => takeAction(file.roomId, file.path, "open")} failedLine={notOpenedLine("open", finder)} />}
			{wordFailed && <span className="asset-viewer-footer-note" role="alert">{COULDNT_MAKE_WORD}</span>}
			{items.length > 0 && <RoomMenu label={MORE_FOR_FILE} items={items} />}
		</>
	);
}

/**
 * What a person does with a file of the room's, in the viewer's head: open it
 * in its program, and the rest behind ⋯. Save is a snapshot: nothing syncs back. Changes to a file are asked for in the chat.
 */
export function AssetViewerFooter({ taskId, artifact, roomId, summary, onSaveTo, onDelete, opens, onAsWritten, menu }: Props) {
	// Save opens a native folder dialog on the computer; hidden for remote
	// devices (Download remains the take-away there).
	const remoteClient = useRemoteClientContext();
	const [detailsOpen, setDetailsOpen] = useState(false);
	const [wordFailed, setWordFailed] = useState(false);
	const resolved = resolveRouteUrl(taskId, artifact.relativePath, roomId);
	const routeUrl = "url" in resolved ? resolved.url : null;
	const downloadUrl = routeUrl ? fileDownloadUrl(routeUrl) : null;
	// Only this room's own chat file, at the computer: a fresh copy of it opens, never the stored file.
	const shelfName = artifact.relativePath.startsWith("files/") ? artifact.relativePath.slice("files/".length) : null;
	const opensHere = opens && roomId && shelfName && showsComputerOnlyControls(remoteClient) ? opens : null;

	return (
		<>
			{opensHere && roomId && shelfName && <OpenInProgram opens={opensHere} open={() => openChatFileInProgram(roomId, shelfName)} failedLine={notOpenedLine("open", "Finder")} />}
			{wordFailed && <span className="asset-viewer-footer-note" role="alert">{NOT_MADE_FOR_WORD}</span>}
			<RoomMenu label={MORE_FOR_FILE} items={menuRows(menu, [
				...(downloadUrl && isMarkdown(artifact.relativePath) ? [{ label: DOWNLOAD_FOR_WORD, icon: <DownloadIcon size={16} />, onPick: () => { setWordFailed(false); downloadForWord(downloadUrl, artifact.relativePath.split("/").pop()!).catch(() => setWordFailed(true)); } }] : []),
				...(onSaveTo && showsComputerOnlyControls(remoteClient) ? [{ label: "Save to a folder…", icon: <FolderIcon />, onPick: onSaveTo }] : []),
				...asWrittenItem(onAsWritten),
				...(routeUrl && showsInATab(artifact.extension.toLowerCase()) ? [{ label: "Open in a new tab", icon: <OpenInProgramIcon size={16} />, onPick: () => void window.open(routeUrl, "_blank", "noopener,noreferrer") }] : []),
				...(summary ? [{ label: detailsOpen ? "Hide details" : "Details", icon: <InfoIcon />, onPick: () => setDetailsOpen((now) => !now) }] : []),
				...(onDelete ? [{ label: "Delete", icon: <TrashIcon />, danger: true, onPick: onDelete }] : []),
			])} />
			{detailsOpen && summary && <div className="asset-viewer-summary">{summary}</div>}
		</>
	);
}
