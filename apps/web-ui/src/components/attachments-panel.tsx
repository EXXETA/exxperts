import { type DragEvent, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type MutableRefObject } from "react";
import { rowShelfFileName, type AssetRowView } from "../assets-panel";
import { apiFetch } from "../api";
import { STAGED_IMAGE_EXTENSIONS } from "../composer-staging";
import { showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { useSharedServer } from "./file-previews/file-view";
import type { RoomShelfFile } from "../room-files-api";
import { PanelIcon, usePhoneWidth } from "../sidebar-collapse";
import { PLAIN_TEXT_PREVIEW_EXTENSIONS } from "../../../web-server/src/plain-text-preview";
import { ROOM_FILES_FOLDER } from "../../../web-server/src/shared-room-label";
import { SHELF_UNREADABLE_LINE } from "../../../web-server/src/shelf-file-unreadable";
import { fileDownloadUrl } from "./asset-viewer-footer";
import { ADDED_IN_THE_CHAT, type FolderFileShown, FolderPlaces, type FoldersShown, type FolderWays, notOpenedLine, OPEN_WORDS, openChatFileInProgram, startPanelFileDrag, useFolderPlaces } from "./folder-files";
import { resolveRouteUrl } from "./ArtifactViewer";
import { PanelTabs } from "./memory-tab";
import { FileGlyph, PaperclipIcon } from "./icons";

/**
 * What a person may do to a file beyond reading it: everything, delete only (a
 * linked room's own files: room-additions.ts), or nothing (a shared room's files
 * this person can only read and add to).
 */
export type FileVerbs = "rename and delete" | "delete" | "none";

const EMPTY_LINE = "Drop a file here to add it.";
// A phone has nowhere to drop a file.
const PHONE_EMPTY_LINE = "Attach a file to add it to the room.";

const MORE_TITLE: Record<FileVerbs, string> = { "rename and delete": "Download, rename or delete", delete: "Download or delete", none: "Download" };

// The panel was opened with this button, which is gone while the panel shows.
let openedHere = false;

/** What opens the panel beside the chat, at the end of the room's top bar. The focus goes to the panel's close button and comes back when it closes. */
export function PanelButton({ label, onClick }: { label: string; onClick: () => void }) {
	const ref = useRef<HTMLButtonElement | null>(null);
	useEffect(() => {
		if (openedHere && document.activeElement === document.body) ref.current?.focus();
		openedHere = false;
	}, []);
	const open = () => {
		openedHere = true;
		onClick();
		requestAnimationFrame(() => document.querySelector<HTMLElement>(".att-head .artifact-viewer-close")?.focus());
	};
	return (
		<button ref={ref} type="button" className="rs-btn rs-btn-icon rs-btn-sm attachments-entry" aria-expanded={false} aria-label={label} title={label} onClick={open}>
			<PanelIcon />
		</button>
	);
}

type PreviewKind = "image" | "pdf" | "text" | "sheet" | "page";

function previewKind(extensionRaw: string): PreviewKind {
	const extension = extensionRaw.toLowerCase();
	if (STAGED_IMAGE_EXTENSIONS.has(extension)) return "image";
	if (extension === ".pdf") return "pdf";
	if (extension === ".xlsx") return "sheet";
	if (extension === ".md" || PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension)) return "text";
	return "page";
}

function humanSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Previews are fetched and drawn once per version of a file and kept for the
// life of the page, so the cards can come and go without asking again. The
// cap bounds what a room full of PDFs holds; files are the truth, so an
// evicted preview is only drawn again.
const PREVIEWS_KEPT = 60;
const TEXT_PREVIEW_CHARS = 500;
const PDF_PREVIEW_WIDTH = 480;

function kept<T>(store: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
	const known = store.get(key);
	if (known) return known;
	const made = make().catch((error: unknown) => {
		store.delete(key);
		throw error;
	});
	store.set(key, made);
	if (store.size > PREVIEWS_KEPT) store.delete(store.keys().next().value as string);
	return made;
}

async function okResponse(url: string): Promise<Response> {
	const response = await apiFetch(url);
	if (!response.ok) throw new Error(`the file's route answered ${response.status}`);
	return response;
}

const textPreviews = new Map<string, Promise<string>>();

/** Reads no further than the card shows: a file can be many megabytes. */
async function firstLines(url: string): Promise<string> {
	const response = await okResponse(url);
	const reader = response.body?.getReader();
	if (!reader) return (await response.text()).slice(0, TEXT_PREVIEW_CHARS);
	const decoder = new TextDecoder();
	let text = "";
	while (text.length < TEXT_PREVIEW_CHARS) {
		const { done, value } = await reader.read();
		if (done) break;
		text += decoder.decode(value, { stream: true });
	}
	void reader.cancel();
	return text.slice(0, TEXT_PREVIEW_CHARS);
}

const pdfPreviews = new Map<string, Promise<HTMLCanvasElement | null>>();
// One PDF at a time: each takes a worker, and a room's cards ask together.
let pdfTurn: Promise<unknown> = Promise.resolve();

/**
 * The first page, drawn in the page by pdf.js, which loads with the first PDF
 * on show. The bytes come from the viewer's own route, through apiFetch, and
 * pdf.js only draws them: no eval, and no scripting, which lives in its viewer
 * layer that is not used here.
 */
async function drawFirstPage(url: string): Promise<HTMLCanvasElement | null> {
	const data = new Uint8Array(await (await okResponse(url)).arrayBuffer());
	const pdfjs = await import("pdfjs-dist");
	pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?worker&url")).default;
	const task = pdfjs.getDocument({ data, isEvalSupported: false });
	try {
		const page = await (await task.promise).getPage(1);
		const viewport = page.getViewport({ scale: PDF_PREVIEW_WIDTH / page.getViewport({ scale: 1 }).width });
		const canvas = document.createElement("canvas");
		canvas.width = Math.ceil(viewport.width);
		canvas.height = Math.ceil(viewport.height);
		await page.render({ canvas, viewport }).promise;
		return canvas;
	} catch {
		// Its bytes came and pdf.js cannot draw them, a password say: asking again would change nothing.
		return null;
	} finally {
		await task.destroy();
	}
}

function firstPage(url: string): Promise<HTMLCanvasElement | null> {
	const drawn = pdfTurn.then(() => drawFirstPage(url));
	pdfTurn = drawn.catch(() => undefined);
	return drawn;
}

/** Room a row's menu keeps from the foot of the list, so it doesn't read as cut off. */
const MENU_SPARE = 12;

/** A plain drawn page for what the page cannot show yet: lines, or a grid for a spreadsheet. */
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
function CardName({ name }: { name: string }) {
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
		<span className="att-name" ref={ref} title={name}>
			<span aria-hidden="true">{shown}</span>
			<span className="sr-only">{name}</span>
		</span>
	);
}

function DrawnPage({ sheet }: { sheet: boolean }) {
	return (
		<span className={`att-drawn${sheet ? " att-drawn-sheet" : ""}`} aria-hidden="true">
			{Array.from({ length: sheet ? 16 : 7 }, (_, index) => <i key={index} />)}
		</span>
	);
}

type Loaded = { kind: "waiting" } | { kind: "text"; text: string } | { kind: "page"; canvas: HTMLCanvasElement } | { kind: "failed" };

function AttachmentPreview({ row, roomId }: { row: AssetRowView; roomId?: string }) {
	const artifact = row.artifacts[0];
	const previewedAs = previewKind(artifact?.extension ?? "");
	const resolved = artifact ? resolveRouteUrl(row.taskId, artifact.relativePath, roomId) : null;
	const url = resolved && "url" in resolved ? resolved.url : null;
	const version = `${url}#${artifact?.bytes}#${row.generatedAt}`;
	const fetched = url !== null && (previewedAs === "pdf" || previewedAs === "text");
	const paperRef = useRef<HTMLSpanElement | null>(null);
	const [onScreen, setOnScreen] = useState(false);
	const [loaded, setLoaded] = useState<Loaded>({ kind: "waiting" });
	// A card further down the list costs nothing until it is scrolled to.
	useEffect(() => {
		const paper = paperRef.current;
		if (!fetched || !paper) return;
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) setOnScreen(true);
		});
		observer.observe(paper);
		return () => observer.disconnect();
	}, [fetched]);
	useEffect(() => {
		if (!url || !fetched || !onScreen) return;
		let gone = false;
		setLoaded({ kind: "waiting" });
		const asked: Promise<Loaded> = previewedAs === "pdf"
			? kept(pdfPreviews, version, () => firstPage(url)).then((canvas) => (canvas ? { kind: "page", canvas } : { kind: "failed" }))
			: kept(textPreviews, version, () => firstLines(url)).then((text) => ({ kind: "text", text }));
		void asked.catch((): Loaded => ({ kind: "failed" })).then((next) => { if (!gone) setLoaded(next); });
		return () => { gone = true; };
	}, [url, version, previewedAs, fetched, onScreen]);
	useEffect(() => {
		if (loaded.kind === "page") paperRef.current?.replaceChildren(loaded.canvas);
	}, [loaded]);
	if (url && previewedAs === "image") return <img className="att-image" src={url} alt="" loading="lazy" draggable={false} />;
	if (!fetched || loaded.kind === "failed") return <DrawnPage sheet={previewedAs === "sheet"} />;
	if (loaded.kind === "text") return <span className="att-paper att-paper-text">{loaded.text}</span>;
	return <span className="att-paper" ref={paperRef} />;
}

interface FileCardProps {
	row: AssetRowView;
	roomId?: string;
	selected: boolean;
	menuOpen: boolean;
	onToggleMenu: () => void;
	/** A right-click on the card or the row: the same menu as ⋯. */
	onOpenMenu: () => void;
	onCloseMenu: () => void;
	onOpen: (row: AssetRowView) => void;
	onDeleteFile: (row: AssetRowView, fileName: string) => void;
	onRenameFile: (row: AssetRowView, fileName: string, newName: string) => void;
	onRemove: (row: AssetRowView) => void;
	verbs: FileVerbs;
	/** A card with its preview, or one row as a file in the room's folder is, beside that folder. */
	shape: "card" | "row";
	/** This room's own file as its listing has it: how a copy opens in its program. */
	listed?: RoomShelfFile;
}

function FileCard({ row, roomId, selected, menuOpen, onToggleMenu, onOpenMenu, onCloseMenu, onOpen, onDeleteFile, onRenameFile, onRemove, verbs, shape, listed }: FileCardProps) {
	const [draftName, setDraftName] = useState<string | null>(null);
	const [openFailed, setOpenFailed] = useState(false);
	const computer = showsComputerOnlyControls(useRemoteClientContext());
	// A page whose ask of where it runs hasn't answered may be a shared server's: no drag there.
	const offSharedServer = useSharedServer() === false;
	const fileName = rowShelfFileName(row);
	// At the computer, this room's own chat file goes into the message box by a drag, as its chip.
	const drag = computer && offSharedServer && listed && fileName ? { draggable: true, onDragStart: (event: DragEvent) => startPanelFileDrag(event, { kind: "chat", name: fileName }) } : {};
	const opens = computer && listed?.opens && roomId && fileName && !row.running ? listed.opens : null;
	const openInProgram = () => {
		onCloseMenu();
		setOpenFailed(false);
		if (roomId && fileName) openChatFileInProgram(roomId, fileName).catch(() => setOpenFailed(true));
	};
	const artifact = row.artifacts[0];
	const resolved = artifact ? resolveRouteUrl(row.taskId, artifact.relativePath, roomId) : null;
	// A run with several files has no one file to take: its viewer lists them.
	const downloadUrl = resolved && "url" in resolved && row.artifacts.length === 1 ? fileDownloadUrl(resolved.url) : null;
	// A file a run is rewriting keeps its name and its place until the run ends.
	// Someone who can only read the room's files gets Download alone.
	const renames = fileName !== null && !row.running && verbs === "rename and delete";
	const deletes = fileName !== null && !row.running && verbs !== "none";
	// Run rows that are not one shelf file keep today's list operation.
	const removable = fileName === null && !row.userFileName && !row.running && verbs === "rename and delete";
	const commitRename = () => {
		const draft = draftName?.trim() ?? "";
		setDraftName(null);
		if (fileName && draft && draft !== fileName) onRenameFile(row, fileName, draft);
	};
	const renameInput = draftName !== null && (
		<input
			autoFocus
			className="assets-rename-input"
			value={draftName}
			aria-label={`New name for ${fileName}`}
			onFocus={(e) => e.target.select()}
			onChange={(e) => setDraftName(e.target.value)}
			onKeyDown={(e) => {
				if (e.key === "Enter") { e.preventDefault(); commitRename(); }
				// Escape here ends the rename, not the panel around it.
				else if (e.key === "Escape") { e.stopPropagation(); setDraftName(null); }
			}}
			onBlur={commitRename}
		/>
	);
	// The file's own name, with its extension: a run's one file by its file's name, a run with several by its title.
	const ownName = row.userFileName ?? (row.artifacts.length === 1 ? row.artifacts[0]!.relativePath.split("/").pop() || row.title : row.title);
	const kind = row.userFileName && artifact?.extension ? artifact.extension.slice(1).toUpperCase() : row.iconLabel;
	const reason = row.unreadable ? SHELF_UNREADABLE_LINE[row.unreadable] : null;
	const status = (
		<>
			{row.unread && <span className="assets-dot assets-dot-ready" aria-hidden="true" />}
			{row.failed && <span className="assets-dot assets-dot-failed" aria-hidden="true" />}
			{row.subline}
		</>
	);
	const menu = menuOpen && (
		// Words alone, as the app's other menus have them; Delete last, set apart.
		<div className="att-menu" role="menu" ref={showOpenedMenu}>
			{opens && <button type="button" role="menuitem" onClick={openInProgram}>{OPEN_WORDS[opens]}</button>}
			{downloadUrl && <a role="menuitem" href={downloadUrl} draggable={false} onClick={onCloseMenu}>Download</a>}
			{renames && <button type="button" role="menuitem" onClick={() => { onCloseMenu(); setDraftName(fileName); }}>Rename</button>}
			{removable && <button type="button" role="menuitem" title="Remove from the list. Its files are kept." onClick={() => { onCloseMenu(); onRemove(row); }}>Remove from the list</button>}
			{deletes && (downloadUrl || renames || opens) && <div className="att-menu-rule" role="separator" />}
			{deletes && <button type="button" role="menuitem" className="att-menu-delete" onClick={() => { onCloseMenu(); onDeleteFile(row, fileName); }}>Delete</button>}
		</div>
	);
	const hasMenu = downloadUrl !== null || deletes || removable || opens !== null;
	const failedLine = openFailed && <span className="att-row-why" role="alert">{notOpenedLine("open", "Finder")}</span>;
	// A right-click anywhere on the card or the row opens its menu, but not in the name's field while renaming.
	const onContextMenu = (event: ReactMouseEvent) => {
		if (!hasMenu || draftName !== null) return;
		event.preventDefault();
		onOpenMenu();
	};
	if (shape === "row") {
		const words = (
			<>
				<FileGlyph name={ownName} />
				<span className="att-row-words">
					{renameInput || <span className="att-row-name">{ownName}</span>}
					{reason && <span className="att-row-why">{reason}</span>}
					{failedLine}
				</span>
				<span className="att-row-when">{row.running || row.failed || row.unread ? status : row.when || row.subline}</span>
			</>
		);
		return (
			<div className={`ff-file att-row${selected ? " sel" : ""}${row.orphan ? " orphan" : ""}`} onContextMenu={onContextMenu}>
				{/* While a rename is open the row is the name's field, not a button around it. */}
				{renameInput ? <div className="ff-row att-row-open">{words}</div> : <button type="button" className="ff-row att-row-open" title={`Open ${ownName}`} onClick={() => onOpen(row)} {...drag}>{words}</button>}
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
			<button type="button" className="att-open" title={`Open ${ownName}`} onClick={() => onOpen(row)} {...drag}>
				<span className="att-preview">
					<AttachmentPreview row={row} roomId={roomId} />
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

interface Props {
	rows: AssetRowView[];
	roomId?: string;
	selectedTaskId: string | null;
	onOpen: (row: AssetRowView) => void;
	onClose: () => void;
	/** The room's files could not be read: reads them again. */
	onRetry?: () => void;
	onDeleteFile: (row: AssetRowView, fileName: string) => void;
	onRenameFile: (row: AssetRowView, fileName: string, newName: string) => void;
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
	 * At the computer: the room's folder and its Also allowed folders above the
	 * files added in the chat (folder-files.tsx), read again when `version` changes;
	 * the open folders' files also when `answersEnded` does.
	 */
	folders?: { readonly roomId: string; readonly version: string; readonly answersEnded: number; readonly ways: FolderWays; readonly shown: MutableRefObject<FoldersShown | null> };
	/** Where the cards were scrolled: they unmount while a file takes their place. */
	scrollTop: MutableRefObject<number>;
	/** This room's files as last listed, by name: how each opens in its program. */
	listed?: readonly RoomShelfFile[];
	/** A file of the room's folders clicked: it shows in the side panel. */
	onOpenFolderFile?: (file: FolderFileShown) => void;
	/** The panel's Memory tab, where the room has one: the head shows the strip (memory-tab.tsx). */
	onMemoryTab?: () => void;
}

/** One room's Files: the chat's files as cards, each a preview, its name, size and when, or beside the room's folder as rows; the file verbs behind ⋯. */
export function AttachmentsBrowser({ rows, roomId, selectedTaskId, onOpen, onClose, onRetry, onDeleteFile, onRenameFile, onRemove, onAddFiles, scrollTop, verbs = "rename and delete", roomFiles, folders, listed, onOpenFolderFile, onMemoryTab }: Props) {
	const phone = usePhoneWidth();
	const noFolders = useRef<FoldersShown | null>(null);
	const places = useFolderPlaces(folders?.roomId ?? null, folders?.version ?? "", folders?.shown ?? noFolders);
	// The folders' part shows once the places are read; the chat's files get their heading only beside a folder, since one place alone needs none.
	const folderPart = folders && places !== null ? <div className="ff-span"><FolderPlaces key={folders.roomId} roomId={folders.roomId} places={places} answersEnded={folders.answersEnded} ways={folders.ways} shown={folders.shown} onOpenFile={(file) => onOpenFolderFile?.(file)} /></div> : null;
	const besideFolders = folderPart !== null && places !== "failed" && places?.room.state === "open";
	const [menuFor, setMenuFor] = useState<string | null>(null);
	const addInputRef = useRef<HTMLInputElement | null>(null);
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
	const addButton = (
		<button type="button" className="rs-btn rs-btn-sm att-add" onClick={() => addInputRef.current?.click()}>
			<PaperclipIcon size={14} />Attach a file
		</button>
	);
	const shownCount = besideFolders ? 0 : rows.length + (roomFiles?.rows.length ?? 0);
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
			onRemove={onRemove}
			verbs={from.verbs}
		/>
	);
	const emptyState = (span?: string) => (
		<div className={`att-empty${span ? ` ${span}` : ""}`}>
			<span className="att-empty-tile" aria-hidden="true"><PaperclipIcon size={22} /></span>
			<p className="att-empty-title">{onRetry ? "This room's files can't be shown right now" : "No files yet"}</p>
			{onRetry ? <button type="button" className="rs-btn rs-btn-sm" onClick={onRetry}>Try again</button> : <p className="att-empty-line">{phone ? PHONE_EMPTY_LINE : EMPTY_LINE}</p>}
			{!onRetry && addButton}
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
	const chatFiles = rows.length > 0 ? (folders ? <div className="ff-span att-rows">{rows.map((row) => ownCard(row, "row"))}</div> : rows.map((row) => ownCard(row))) : besideFolders && !onRetry ? <p className="att-section-empty">{phone ? PHONE_EMPTY_LINE : EMPTY_LINE}</p> : emptyState("ff-span");
	return (
		<>
			<div className="att-backdrop" onClick={onClose} aria-hidden="true" />
			<section className="attachments-browser attachments-panel" aria-label="Files">
				<header className="att-head">
					{onMemoryTab ? <PanelTabs current="files" filesLabel="Files" onTab={onMemoryTab} /> : <><h2 className="att-title">Files</h2>{shownCount > 0 && <span className="att-count">{shownCount}</span>}</>}
					<span className="att-spacer" aria-hidden="true" />
					{(rows.length > 0 || roomFiles || besideFolders) && addButton}
					<button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-close" onClick={onClose} aria-label="Close files" title="Close">
						<span className="panel-right"><PanelIcon /></span>
					</button>
				</header>
				<input
					ref={addInputRef}
					type="file"
					multiple
					className="composer-attach-input"
					onChange={(e) => {
						onAddFiles(Array.from(e.target.files ?? []));
						e.target.value = "";
					}}
				/>
				{roomFiles ? (
					<div className="att-grid" ref={gridRef} onScroll={(e) => { scrollTop.current = e.currentTarget.scrollTop; }}>
						<h3 className="att-section-title">{roomFiles.ownHeading}</h3>
						{rows.length === 0 ? <p className="att-section-empty">{roomFiles.ownEmpty}</p> : rows.map((row) => ownCard(row))}
						<h3 className="att-section-title">{ROOM_FILES_FOLDER}</h3>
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
						{folderPart}
						{/* Beside the folders the chat's files are one more group, headed as a folder is. The group is there
						    while the places are read too, so the rows aren't drawn again, and lose no focus, when they come. */}
						<div className="ff-span att-chat">
							{besideFolders && <h3 className="att-section-title">{ADDED_IN_THE_CHAT}</h3>}
							{chatFiles}
						</div>
					</div>
				) : rows.length === 0 ? (
					emptyState()
				) : (
					<div className="att-grid" ref={gridRef} onScroll={(e) => { scrollTop.current = e.currentTarget.scrollTop; }}>
						{rows.map((row) => ownCard(row))}
					</div>
				)}
			</section>
		</>
	);
}
