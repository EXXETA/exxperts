import { type DragEvent, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type MutableRefObject } from "react";
import { usePageMark } from "../page-marks";
import { rowShelfFileName, type AssetRowView } from "../assets-panel";
import { showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { useSharedServer } from "./file-previews/file-view";
import type { RoomShelfFile } from "../room-files-api";
import { usePhoneWidth } from "../phone-width";
import { CHOOSE_FOLDER } from "../../../web-server/src/room-box/card-text";
import { ROOM_FILES_FOLDER } from "../../../web-server/src/shared-room-label";
import { SHELF_UNREADABLE_LINE } from "../../../web-server/src/shelf-file-unreadable";
import { fileDownloadUrl } from "./asset-viewer-footer";
import { FROM_THE_CHAT, type FolderFileShown, FolderPlaces, type FilesAsShown, type FolderWays, notOpenedLine, OPEN_WORDS, openChatFileInProgram, startPanelFileDrag, useFolderPlaces } from "./folder-files";
import { resolveRouteUrl } from "./ArtifactViewer";
import { SideButton } from "./side-button";
import { AsksInChat, PanelTabs, type RoomPanelTab } from "./room-panel";
import { RenameField } from "./file-acts";
import { CutName, FileLine, humanSize, shownFileName } from "./file-line";
import { FilePeek, FileSign, type PeekSource } from "./file-peek";
import { ArrowRightIcon, ChevronDownIcon, CloseIcon, DownloadIcon, FileIcon, FolderIcon, OpenInProgramIcon, PaperclipIcon, PlusIcon, RenameIcon, TrashIcon } from "./icons";
import { DOWNLOAD_FOR_WORD, downloadForWord, isMarkdown, NOT_MADE_FOR_WORD } from "../word-download";
import { UnreadLine } from "./unread-line";
import { isTouchScreen } from "../platform";
import { plural, said } from "../words";

/**
 * What a person may do to a file beyond reading it: everything, delete only (a
 * linked room's own files: room-additions.ts), or nothing (a shared room's files
 * this person can only read and add to).
 */
export type FileVerbs = "rename and delete" | "delete" | "none";

const NO_FILES_NO_FOLDER_LINE = "Attach a file, or choose a folder so this room can work with the files in it.";
const EMPTY_LINE = "Drop a file here to add it.";
const TOGETHER_MS = 1_500;
// A phone or a tablet has nowhere to drop a file from.
const PHONE_EMPTY_LINE = "Attach a file to add it to the room.";

const MORE_TITLE: Record<FileVerbs, string> = { "rename and delete": "Download, rename or delete", delete: "Download or delete", none: "Download" };

// The panel was closed by the person, or opened with the button in the top bar, which is gone while the panel shows: the
// keyboard goes back to that button once it is there again.
let openedHere = false;
export const giveFocusToSideButton = (): void => { openedHere = true; };

/** What opens the panel beside the chat, at the end of the room's top bar and at the same spot as in the open panel's head (PanelTabs). The focus goes into the panel and comes back here. */
export function PanelOpener({ working, onNear, onOpen }: { working?: string | undefined; /** The pointer or the keyboard is on it, and may press it next. */ onNear: () => void; onOpen: () => void }) {
	useEffect(() => {
		if (openedHere && document.activeElement === document.body) document.querySelector<HTMLElement>(".topbar .side-button")?.focus();
		openedHere = false;
	}, []);
	const open = () => {
		openedHere = true;
		onOpen();
		requestAnimationFrame(() => document.querySelector<HTMLElement>('.att-head .panel-tab[aria-selected="true"], .att-head .side-button')?.focus());
	};
	return <SideButton open={false} working={working} onPointerEnter={onNear} onFocus={onNear} onClick={open} />;
}

/** Room a row's menu keeps from the foot of the list, so it doesn't read as cut off. */
const MENU_SPARE = 12;

// The menu opens upward over its card, out of sight on a card at the top of the list: bring
// the whole card into view. A row's menu, or a note's topics in the Memory tab, drops under its
// button, or opens upward where it would pass the foot of the list and there is room above, so
// the list doesn't move under the finger. One function for every render, because a new ref
// callback would run again and undo the person's
// scrolling.
export function showOpenedMenu(menu: HTMLDivElement | null, scroller = ".att-grid"): void {
	if (!menu) return;
	const card = menu.closest(".att-card");
	if (card) {
		card.scrollIntoView({ block: "nearest" });
		return;
	}
	const list = menu.closest(scroller)?.getBoundingClientRect();
	const more = menu.parentElement?.getBoundingClientRect();
	if (list && more) {
		const needs = menu.getBoundingClientRect().height + 4 + MENU_SPARE;
		const [below, above] = [Math.min(list.bottom, window.innerHeight) - more.bottom, more.top - Math.max(list.top, 0)];
		if (below < needs && above >= needs) menu.dataset.side = "up";
	}
	menu.scrollIntoView({ block: "nearest" });
}

/**
 * A card's name, two lines at most: a longer one is cut in the middle, so its
 * end and its extension stay; the whole name shows on hover and is what a
 * screen reader reads. Measured on a hidden copy of the name at the card's
 * width, again whenever that width changes, unless the whole name already
 * shows within two lines.
 */
function CardName({ name: whole }: { name: string }) {
	const name = shownFileName(whole);
	const ref = useRef<HTMLSpanElement | null>(null);
	const [shown, setShown] = useState(name);
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const fit = () => {
			const width = element.clientWidth;
			if (width === 0) return;
			const style = getComputedStyle(element);
			const twoLines = parseFloat(style.lineHeight) * 2 + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + 1;
			// The name's own height counts the lines the clamp hides, so a whole name that fits needs no copy.
			if (element.firstElementChild?.textContent === name && element.scrollHeight <= twoLines) return;
			const probe = document.createElement("span");
			probe.className = element.className;
			probe.style.cssText = `position:absolute;visibility:hidden;display:block;-webkit-line-clamp:unset;width:${width}px`;
			element.parentElement?.appendChild(probe);
			const fits = (text: string) => { probe.textContent = text; return probe.offsetHeight <= twoLines; };
			let next = name;
			if (!fits(name)) {
				// The end kept whole: the extension and the few letters before it, which often tell two versions apart.
				const dot = name.lastIndexOf(".");
				const tail = Math.max(Math.ceil(name.length / 2), (dot > 0 ? dot : name.length) - 6);
				let [low, high] = [1, tail];
				while (low < high) {
					const middle = Math.ceil((low + high) / 2);
					if (fits(`${name.slice(0, middle).trimEnd()}…${name.slice(tail)}`)) low = middle;
					else high = middle - 1;
				}
				next = `${name.slice(0, low).trimEnd()}…${name.slice(tail)}`;
			}
			probe.remove();
			setShown(next);
		};
		fit();
		let lastWidth = element.clientWidth;
		const observer = new ResizeObserver(() => {
			if (element.clientWidth === lastWidth) return;
			lastWidth = element.clientWidth;
			fit();
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [name]);
	return (
		<span className="att-name" ref={ref} title={whole}>
			<span aria-hidden="true">{shown}</span>
			<span className="sr-only">{whole}</span>
		</span>
	);
}

/** Where a look inside one of the room's files is read. A task's own file has no first lines from the server: its mark stands alone, unless the page reads its kind by itself. */
function peekSource(url: string, artifact: { relativePath: string; bytes: number }, savedAt: string, offSharedServer: boolean): PeekSource {
	const name = artifact.relativePath.split("/").pop()!;
	return { name, url, save: `${savedAt}#${artifact.bytes}`, ...(offSharedServer && /^\/api\/persistent-agents\/[^/]+\/files\/[^/]+$/.test(url) ? { linesUrl: `${url}/peek` } : {}) };
}

interface FileCardProps {
	row: AssetRowView;
	roomId?: string;
	selected: boolean;
	/** Its menu is open, from ⋯ or by a right click. */
	menuOpen: boolean;
	onToggleMenu: () => void;
	/** A right-click on the card or the row: the whole menu. */
	onOpenMenu: () => void;
	onCloseMenu: () => void;
	onOpen: (row: AssetRowView) => void;
	onDeleteFile: (row: AssetRowView, fileName: string) => void;
	onRenameFile: (row: AssetRowView, fileName: string, newName: string) => void;
	/** Puts the file in another room; none where there is no other, or on a shared server. */
	onMoveFile?: ((fileName: string) => void) | undefined;
	onRemove: (row: AssetRowView) => void;
	verbs: FileVerbs;
	/** A card with its preview, or one row as a file in the room's folder is, beside that folder. */
	shape: "card" | "row";
	/** This room's own file as its listing has it: how a copy opens in its program. */
	listed?: RoomShelfFile;
}

function FileCard({ row, roomId, selected, menuOpen, onToggleMenu, onOpenMenu, onCloseMenu, onOpen, onDeleteFile, onRenameFile, onMoveFile, onRemove, verbs, shape, listed }: FileCardProps) {
	const [renaming, setRenaming] = useState(false);
	const [openFailed, setOpenFailed] = useState(false);
	const [wordFailed, setWordFailed] = useState(false);
	const computer = showsComputerOnlyControls(useRemoteClientContext());
	// A page whose ask of where it runs hasn't answered may be a shared server's: no drag there.
	const offSharedServer = useSharedServer() === false;
	const fileName = rowShelfFileName(row);
	// At the computer, this room's own chat file goes into the message box by a drag, as its chip.
	const drag = computer && offSharedServer && listed && fileName && roomId ? { draggable: true, onDragStart: (event: DragEvent) => startPanelFileDrag(event, { kind: "chat", name: fileName, room: roomId }) } : {};
	const opens = computer && listed?.opens && roomId && fileName ? listed.opens : null;
	const openInProgram = () => {
		onCloseMenu();
		setOpenFailed(false);
		if (roomId && fileName) openChatFileInProgram(roomId, fileName).catch(() => setOpenFailed(true));
	};
	const artifact = row.artifacts[0];
	const resolved = artifact ? resolveRouteUrl(row.taskId, artifact.relativePath, roomId) : null;
	// A run with several files has no one file to take: its viewer lists them.
	const downloadUrl = resolved && "url" in resolved && row.artifacts.length === 1 ? fileDownloadUrl(resolved.url) : null;
	// Someone who can only read the room's files gets Download alone.
	const renames = fileName !== null && verbs === "rename and delete";
	const deletes = fileName !== null && verbs !== "none";
	// Run rows that are not one shelf file keep today's list operation.
	const removable = fileName === null && !row.userFileName && verbs === "rename and delete";
	const renameInput = renaming && fileName && <RenameField name={fileName} onName={(name) => onRenameFile(row, fileName, name)} onLeave={() => setRenaming(false)} />;
	// The file's own name, with its extension: a run's one file by its file's name, a run with several by its title.
	const ownName = row.userFileName ?? (row.artifacts.length === 1 ? row.artifacts[0]!.relativePath.split("/").pop() || row.title : row.title);
	const kind = isMarkdown(ownName) ? "Text" : row.userFileName && artifact?.extension ? artifact.extension.slice(1).toUpperCase() : row.iconLabel;
	const reason = row.unreadable ? said(SHELF_UNREADABLE_LINE[row.unreadable]) : null;
	const status = (
		<>
			{row.unread && <span className="assets-dot assets-dot-ready" aria-hidden="true" />}
			{row.failed && <span className="assets-dot assets-dot-failed" aria-hidden="true" />}
			{row.subline}
		</>
	);
	const takeForWord = () => {
		onCloseMenu();
		setWordFailed(false);
		if (downloadUrl) downloadForWord(downloadUrl, ownName).catch(() => setWordFailed(true));
	};
	const menu = menuOpen && (
		<div className="att-menu" role="menu" ref={showOpenedMenu}>
			{opens && <button type="button" role="menuitem" onClick={openInProgram}><OpenInProgramIcon size={16} /><span>{OPEN_WORDS[opens]}</span></button>}
			{downloadUrl && <a role="menuitem" href={downloadUrl} download="" draggable={false} onClick={onCloseMenu}><DownloadIcon size={16} /><span>Download</span></a>}
			{downloadUrl && isMarkdown(ownName) && <button type="button" role="menuitem" onClick={takeForWord}><FileIcon /><span>{DOWNLOAD_FOR_WORD}</span></button>}
			{renames && <button type="button" role="menuitem" onClick={() => { onCloseMenu(); setRenaming(true); }}><RenameIcon /><span>Rename</span></button>}
			{renames && onMoveFile && <button type="button" role="menuitem" onClick={() => { onCloseMenu(); onMoveFile(fileName); }}><ArrowRightIcon size={16} /><span>Move to another room…</span></button>}
			{removable && <button type="button" role="menuitem" title="Remove from the list. Its files are kept." onClick={() => { onCloseMenu(); onRemove(row); }}><CloseIcon size={16} /><span>Remove from the list</span></button>}
			{deletes && <button type="button" role="menuitem" className="danger" onClick={() => { onCloseMenu(); onDeleteFile(row, fileName); }}><TrashIcon /><span>Delete</span></button>}
		</div>
	);
	const source = resolved && "url" in resolved && artifact && row.artifacts.length === 1 ? peekSource(resolved.url, artifact, row.generatedAt, offSharedServer) : undefined;
	const hasMenu = downloadUrl !== null || deletes || removable || opens !== null;
	const failedLine = (openFailed || wordFailed) && <span className="att-row-why" role="alert">{openFailed ? notOpenedLine("open", "Finder") : NOT_MADE_FOR_WORD}</span>;
	// A right-click anywhere on the card or the row opens its menu, but not in the name's field while renaming.
	const onContextMenu = (event: ReactMouseEvent) => {
		if (!hasMenu || renaming) return;
		event.preventDefault();
		onOpenMenu();
	};
	if (shape === "row") {
		const madeBy = row.unread ? "New, made by the room" : row.from === "mail" ? "From a mail" : row.from === "folder" ? "From a folder" : row.from === "app" ? "From an app" : row.userFileName && row.from !== "job" ? "" : "Made by the room";
		const words = (
			<>
				<FileSign name={ownName} {...(source ? { source } : {})} />
				<span className="att-row-words">
					{renameInput || <CutName className="att-row-name" title={ownName} name={ownName} />}
					{failedLine}
					{row.failed || row.orphan || row.artifacts.length === 0
						? <span className="file-line att-row-when">{status}</span>
						: <span className="att-row-when">{row.unread && <span className="assets-dot assets-dot-ready" aria-hidden="true" />}<FileLine short count={row.artifacts.length} bytes={row.artifacts.reduce((sum, each) => sum + each.bytes, 0)} {...(madeBy ? { did: madeBy } : {})} at={Date.parse(row.generatedAt)} timed /></span>}
					{reason && <span className="att-row-why">{reason}</span>}
				</span>
			</>
		);
		return (
			<div className={`ff-file att-row${selected ? " sel" : ""}${row.orphan ? " orphan" : ""}`} onContextMenu={onContextMenu}>
				{/* While a rename is open the row is the name's field, not a button around it. */}
				{renameInput ? <div className="ff-row att-row-open">{words}</div> : <button type="button" className="ff-row att-row-open" data-opens-file={row.taskId} title={`Open ${ownName}`} onClick={() => onOpen(row)} {...drag}>{words}</button>}
				{hasMenu && (
					<span className="ff-more-holder">
						<button type="button" className="rs-btn rs-btn-icon rs-btn-sm att-more" aria-label={`More for ${ownName}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onToggleMenu}>
							<span aria-hidden="true">⋯</span>
						</button>
						{menu}
					</span>
				)}
			</div>
		);
	}
	return (
		<article className={`att-card${selected ? " sel" : ""}${row.orphan ? " orphan" : ""}`} onContextMenu={onContextMenu}>
			<button type="button" className="att-open" data-opens-file={row.taskId} title={`Open ${ownName}`} onClick={() => onOpen(row)} {...drag}>
				<span className="att-preview">
					{source && <FilePeek source={source} />}
				</span>
			</button>
			{hasMenu && (
				<span className="att-more-holder">
					<button type="button" className="rs-btn rs-btn-icon rs-btn-sm att-more" aria-label={`More for ${ownName}`} aria-haspopup="menu" aria-expanded={menuOpen} title={MORE_TITLE[verbs]} onClick={onToggleMenu}>
						<span aria-hidden="true">⋯</span>
					</button>
				</span>
			)}
			<div className="att-foot">
				<div className="att-words">
					{/* The name, and why the room can't read the file, at the top; the kind and the time stay level at the foot. */}
					<div className="att-what">
					{renameInput || <CardName name={ownName} />}
					{reason && <span className="att-unreadable">{reason}</span>}
					{failedLine}
					</div>
					<span className="att-meta">{kind}{artifact ? ` · ${humanSize(artifact.bytes)}` : ""}</span>
					<span className="att-meta">{status}</span>
				</div>
				{menu}
			</div>
		</article>
	);
}

/** A room with more files than this shows the newest first, and the rest on a press: the room's folder stands under them. */
const ROWS_AT_FIRST = 12;
/** Fewer above an open folder: what the room made there is not to stand far below what was handed over. */
const ROWS_ABOVE_FOLDER = 4;
interface Props {
	rows: AssetRowView[];
	/** `rows` are the room's files: before that nothing is said of them. */
	filesRead?: boolean;
	roomId?: string;
	selectedTaskId: string | null;
	onOpen: (row: AssetRowView) => void;
	onClose: () => void;
	/** The room's files could not be read: reads them again. */
	onRetry?: () => void;
	onDeleteFile: (row: AssetRowView, fileName: string) => void;
	onRenameFile: (row: AssetRowView, fileName: string, newName: string) => void;
	onMoveFile?: ((fileName: string) => void) | undefined;
	onRemove: (row: AssetRowView) => void;
	onAddFiles: (files: File[]) => void;
	/** What the person may do to these files beyond reading them; everything when not given. */
	verbs?: FileVerbs;
	/**
	 * A linked room's Attachments (room-additions.ts): its own files under their
	 * heading, then its room's, read-only, under ROOM_FILES_FOLDER, each opened
	 * from that room.
	 */
	roomFiles?: {
		readonly ownHeading: string;
		readonly ownEmpty: string;
		readonly roomEmpty: string;
		readonly roomId: string;
		/** The room's files as last read: `rows` before any answer is no files; a failed read keeps the last rows and says so, with a retry. */
		readonly read: "reading" | "read" | { readonly sentence: string; readonly tryAgain: string; readonly onRetry: () => void };
		readonly rows: AssetRowView[];
		readonly selectedTaskId: string | null;
		readonly onOpen: (row: AssetRowView) => void;
	};
	/**
	 * At the computer: the room's folder under the
	 * files added in the chat (folder-files.tsx), read again when `version` changes;
	 * the open folders' files also when `answersEnded` does.
	 */
	folders?: { readonly roomId: string; readonly version: string; readonly answersEnded: number; readonly ways: FolderWays; readonly shown: MutableRefObject<FilesAsShown | null> };
	/** Where the cards were scrolled: they unmount while a file takes their place. */
	scrollTop: MutableRefObject<number>;
	/** This room's files as last listed, by name: how each opens in its program. */
	listed?: readonly RoomShelfFile[];
	/** A file of the room's folders clicked: it shows in the side panel. */
	onOpenFolderFile?: (file: FolderFileShown) => void;
	/** The panel's Memory tab, where the room has one: the head shows the strip (memory-tab.tsx). */
	onOtherTab?: (tab: RoomPanelTab) => void;
}

/** One room's Files: the chat's files as cards, each a preview, its name, size and when, or beside the room's folder as rows; the file verbs behind ⋯. */
export function AttachmentsBrowser({ rows, roomId, filesRead = true, selectedTaskId, onOpen, onClose, onRetry, onDeleteFile, onRenameFile, onMoveFile, onRemove, onAddFiles, scrollTop, verbs = "rename and delete", roomFiles, folders, listed, onOpenFolderFile, onOtherTab }: Props) { // not shown
	const phone = usePhoneWidth();
	const noFolders = useRef<FilesAsShown | null>(null);
	const [added, setAdded] = useState(0);
	const placesRead = useFolderPlaces(folders?.roomId ?? null, folders?.version ?? "", folders?.shown ?? noFolders);
	// The files from the chat and the room's folders come together, the first above the others: one that is slow holds nothing up for long.
	const [lateFor, setLateFor] = useState<string>(), late = lateFor === (roomId ?? ""), filesKnown = filesRead || onRetry !== undefined, waits = !late && (!filesKnown || (folders !== undefined && placesRead === null));
	useEffect(() => { const timer = window.setTimeout(() => setLateFor(roomId ?? ""), TOGETHER_MS); return () => window.clearTimeout(timer); }, [roomId]);
	const places = waits ? null : placesRead;
	// The folders' part shows once the places are read; the chat's files get their heading only beside a folder, since one place alone needs none.
	const folderPart = folders && places !== null ? <div className="ff-span"><FolderPlaces key={folders.roomId} roomId={folders.roomId} places={places} answersEnded={folders.answersEnded} besideFiles={rows.length > 0 || onRetry !== undefined} added={added} ways={folders.ways} shown={folders.shown} onOpenFile={(file) => onOpenFolderFile?.(file)} /></div> : null;
	const besideFolders = folderPart !== null && places !== "failed" && places?.room.state === "open";
	const [menuFor, setMenuFor] = useState<string | null>(null);
	const addInputRef = useRef<HTMLInputElement | null>(null);
	const markRef = usePageMark("place");
	const gridRef = useRef<HTMLDivElement | null>(null);
	useLayoutEffect(() => {
		if (gridRef.current) gridRef.current.scrollTop = scrollTop.current;
	}, [scrollTop]);
	useEffect(() => {
		if (!menuFor) return;
		const onPointerDown = (event: PointerEvent) => {
			if (!(event.target instanceof Element) || !event.target.closest(".att-menu, .att-more")) setMenuFor(null);
		};
		// Before the room's own Escape, which would close the whole pane: one Escape, one layer.
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			setMenuFor(null);
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown, true);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown, true);
		};
	}, [menuFor]);
	const addFiles = () => addInputRef.current?.click();
	const addButton = (
		<button type="button" className="rs-btn rs-btn-sm att-add" onClick={addFiles}>
			<PlusIcon size={16} /><span className="att-add-label">Add a file</span>
		</button>
	);
	// No folder and no file yet: one page with both ways on, in place of the folder's line above an empty list.
	const nothingYet = filesKnown && folders && places !== null && places !== "failed" && places.room.state === "none" && rows.length === 0 && !onRetry;
	// Most rooms have a folder: drawn as if while it is read, so the files don't step down as it comes.
	const asBesideFolders = besideFolders || (!!folders && places === null);
	const shownCount = asBesideFolders ? 0 : rows.length + (roomFiles?.rows.length ?? 0);
	const card = (row: AssetRowView, from: { roomId?: string; selected: string | null; open: (row: AssetRowView) => void; verbs: FileVerbs; key: string; listed?: RoomShelfFile }, shape: "card" | "row" = "card") => (
		<FileCard
			{...(from.listed ? { listed: from.listed } : {})}
			shape={shape}
			key={from.key}
			row={row}
			{...(from.roomId ? { roomId: from.roomId } : {})}
			selected={row.taskId === from.selected}
			menuOpen={menuFor === from.key}
			onToggleMenu={() => setMenuFor((open) => (open === from.key ? null : from.key))}
			onOpenMenu={() => setMenuFor(from.key)}
			onCloseMenu={() => setMenuFor(null)}
			onOpen={from.open}
			onDeleteFile={onDeleteFile}
			onRenameFile={onRenameFile}
			onMoveFile={onMoveFile}
			onRemove={onRemove}
			verbs={from.verbs}
		/>
	);
	const bothWays = nothingYet && (
		<div className="att-empty ff-span">
			<span className="att-empty-tile" aria-hidden="true"><FolderIcon size={24} /></span>
			<p className="att-empty-title">No files yet</p>
			<p className="att-empty-line">{folders.ways.chooseFailed ? <span role="alert">{folders.ways.chooseFailed}</span> : NO_FILES_NO_FOLDER_LINE}</p>
			{/* The same offer above the message box stands aside while this one shows (33-assets.css). */}
			<div ref={markRef} className="ff-line is-ways">
				<button type="button" className="rs-btn rs-btn-primary" onClick={() => addInputRef.current?.click()}>Attach a file</button>
				<button type="button" className="rs-btn" disabled={folders.ways.choosing} onClick={folders.ways.onChooseFolder}>{said(CHOOSE_FOLDER)}</button>
			</div>
		</div>
	);
	const emptyState = (span?: string) => onRetry ? <div className={span}><UnreadLine line="This room's files can't be shown right now." onAgain={onRetry} /></div> : (
		<div className={`att-empty${span ? ` ${span}` : ""}`}>
			<span className="att-empty-tile" aria-hidden="true"><PaperclipIcon size={24} /></span>
			<p className="att-empty-title">No files yet</p>
			<p className="att-empty-line">{phone || isTouchScreen() ? PHONE_EMPTY_LINE : EMPTY_LINE}</p>
			<button type="button" className="rs-btn rs-btn-primary" onClick={() => addInputRef.current?.click()}>Attach a file</button>
		</div>
	);
	const listedAs = (row: AssetRowView) => {
		const name = rowShelfFileName(row);
		return name ? listed?.find((file) => file.name === name) : undefined;
	};
	const ownCard = (row: AssetRowView, shape?: "card" | "row") => {
		const own = listedAs(row);
		return card(row, { ...(roomId ? { roomId } : {}), selected: selectedTaskId, open: onOpen, verbs, key: row.taskId, ...(own ? { listed: own } : {}) }, shape);
	};
	const [all, setAll] = useState(false);
	const [screenOpen, setScreenOpen] = useState(false);
	// What was pointed at on the screen (desktop/picked-words.ts) is one question's, and soon outnumbers the files the person looks for here: folded into one line under them.
	const fromScreen = rows.filter((row) => rowShelfFileName(row)?.startsWith("From the screen"));
	const folded = fromScreen.length > 1 && fromScreen.length < rows.length ? fromScreen : [], listedRows = folded.length > 0 ? rows.filter((row) => !folded.includes(row)) : rows;
	const atFirst = asBesideFolders ? ROWS_ABOVE_FOLDER : ROWS_AT_FIRST;
	const firstRows = all || listedRows.length <= atFirst + (asBesideFolders ? 1 : 3) ? listedRows : listedRows.slice(0, atFirst);
	const chatFiles = rows.length > 0 ? (folders ? (
		<div className="ff-span att-days">
			<div className="att-rows">{firstRows.map((row) => ownCard(row, "row"))}</div>
			{firstRows.length < listedRows.length && <button type="button" className="rs-btn rs-btn-sm att-all" onClick={() => setAll(true)}>{`Show ${listedRows.length - firstRows.length} more`}</button>}
			{folded.length > 0 && (
				<div className="att-rows">
					<button type="button" className="ff-deleted-head" aria-expanded={screenOpen} onClick={() => setScreenOpen((now) => !now)}>
						<span className="ff-chevron" aria-hidden="true"><ChevronDownIcon size={12} /></span>{plural(folded.length, "{n} file from the screen|{n} files from the screen")}
					</button>
					{screenOpen && folded.map((row) => ownCard(row, "row"))}
				</div>
			)}
		</div>
	) : rows.map((row) => ownCard(row))) : !filesKnown ? null : folders && (besideFolders || places === null) && !onRetry ? null : emptyState("ff-span");
	return (
		<>
			<div className="att-backdrop" onClick={onClose} aria-hidden="true" />
			{/* A file dropped on it goes to the chat's files too (App.tsx). */}
			<section className="attachments-browser attachments-panel" aria-label="Files" onDrop={(event) => { if (event.dataTransfer.types.includes("Files")) setAdded((now) => now + 1); }}>
				<header className="att-head">
					{onOtherTab ? <PanelTabs current="files" filesLabel="Files" onTab={onOtherTab} onClose={onClose} /> : <><h2 className="att-title">Files</h2>{shownCount > 0 && <span className="att-count">{shownCount}</span>}<span className="att-spacer" aria-hidden="true" /></>}
					{!onOtherTab && !waits && (rows.length > 0 || roomFiles || besideFolders) && addButton}
					{!onOtherTab && <SideButton open onClick={onClose} />}
				</header>
				<input
					ref={addInputRef}
					type="file"
					multiple
					className="composer-attach-input"
					onChange={(e) => {
						onAddFiles(Array.from(e.target.files ?? []));
						setAdded((now) => now + 1);
						e.target.value = "";
					}}
				/>
				{roomFiles ? (
					<div className="att-grid" ref={gridRef} onScroll={(e) => { scrollTop.current = e.currentTarget.scrollTop; }}>
						<h3 className="att-section-title">{roomFiles.ownHeading}</h3>
						{rows.length === 0 ? <p className="att-section-empty">{roomFiles.ownEmpty}</p> : rows.map((row) => ownCard(row))}
						<h3 className="att-section-title">{said(ROOM_FILES_FOLDER)}</h3>
						{typeof roomFiles.read === "object" && (
							<p className="att-section-empty" role="alert">
								{roomFiles.read.sentence}{" "}
								<button type="button" className="rs-btn" onClick={roomFiles.read.onRetry}>{roomFiles.read.tryAgain}</button>
							</p>
						)}
						{roomFiles.rows.length > 0
							? roomFiles.rows.map((row) => card(row, { roomId: roomFiles.roomId, selected: roomFiles.selectedTaskId, open: roomFiles.onOpen, verbs: "none", key: `room:${row.taskId}` }))
							: roomFiles.read === "read" && <p className="att-section-empty">{roomFiles.roomEmpty}</p>}
					</div>
				) : folders ? (
					// One layout from the first draw, so the cards stay put when the folders arrive.
					<div className="att-grid att-grid-rows" ref={gridRef} onScroll={(e) => { scrollTop.current = e.currentTarget.scrollTop; }}>
						{bothWays || (rows.length === 0 && !(onRetry && places === "failed") && folderPart)}
						{/* Beside the folders the chat's files are one more group, headed as a folder is, and the first one once it
						    holds something: what the room made last is what people look for here. The group is there
						    while the places are read too, so the rows aren't drawn again, and lose no focus, when they come. */}
						{!bothWays && !waits && chatFiles && <div className="ff-span att-chat">
							{asBesideFolders && rows.length > 0 && <h3 className="att-section-title">{FROM_THE_CHAT}</h3>}
							{chatFiles}
						</div>}
						{!bothWays && rows.length > 0 && folderPart}
					</div>
				) : rows.length === 0 ? (
					filesKnown && emptyState()
				) : (
					<div className="att-grid" ref={gridRef} onScroll={(e) => { scrollTop.current = e.currentTarget.scrollTop; }}>
						{rows.map((row) => ownCard(row))}
					</div>
				)}
				<AsksInChat onShow={onClose} />
				{onOtherTab && !waits && !bothWays && (rows.length > 0 || besideFolders) && <footer className="side-foot">{addButton}</footer>}
			</section>
		</>
	);
}
