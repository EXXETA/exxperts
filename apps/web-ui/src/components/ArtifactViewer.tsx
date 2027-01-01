import { lazy, Suspense, useMemo, useRef, useState, type ReactNode } from "react";
import { MarkedInFile } from "./reply-quote";
import { BackArrowIcon, CloseIcon, ExpandIcon } from "./icons";
import type { KeptVersion } from "../../../web-server/src/room-folder-shapes";
import { PLAIN_TEXT_PREVIEW_EXTENSIONS } from "../../../web-server/src/plain-text-preview";
import { fileDownloadUrl } from "./asset-viewer-footer";
import { shownFileName } from "./file-line";
import { useFileLinks } from "./file-previews/file-links";
import { type FileHeaders, FileViewLine, filePlaceUrl, fileViewUrl, useSharedServer } from "./file-previews/file-view";
import { CANT_SHOW, CANT_SHOW_KIND } from "./file-previews/file-view-words";
import { isWebPage } from "./file-previews/web-page-name";
import { useFileKeys } from "../file-keys";
import { FileZoom, ScaledFrame, ZoomButtons } from "./file-previews/file-zoom";
import { FolderPage, FolderPicture, folderPictureKind, FolderText } from "./file-previews/folder-views";
import { folderFileUrl, folderPlaceUrl, type FolderFileShown, folderViewUrl, LOCAL_ACTION } from "./folder-files";
import { MarkdownView } from "./file-previews/markdown-view";
import { TextView } from "./file-previews/text-view";
import { RenameField } from "./file-acts";
import { type FileAbout, FileStands, useFileMenu } from "./file-head";
import type { RoomMenuItem } from "./room-menu";
import { EditStands, KeptStands, useKeptChanges } from "./file-edit/edit-head";
import { useFileEdit } from "./file-edit/use-file-edit";
import { changesOf, FileVersionsView, useFileVersions } from "./file-versions";
import { CantShow } from "./file-previews/cant-show";
import { usePageMark } from "../page-marks";
import { unlockFolderFile } from "../folder-changes";
import { unlockRoomFile } from "../room-files-api";
import { type OpenedPlace, PlaceInFile } from "./file-previews/place-in-file";
import { said, t } from "../words";

// pdf.js and its viewer load with the first PDF opened.
const PdfView = lazy(() => import("./file-previews/pdf-view"));
// The Office viewer loads with the first Word, Excel or PowerPoint file opened; its engines load per file, in a frame.
const OfficeView = lazy(() => import("./file-previews/office/OfficeView"));

export interface ArtifactRef {
	relativePath: string;
	extension: string;
}

interface Props {
	taskId: string;
	templateLabel: string;
	artifact: ArtifactRef;
	onClose: () => void;
	maximized: boolean;
	onToggleMaximize: () => void;
	/** The room: routes user-added rows (`file:<name>`) through the room-files endpoint. */
	roomId?: string;
	/** Asset-panel mode (contract §2 rung 3): the asset's display title leads the header. */
	assetTitle?: string;
	/**
	 * Origin line: "From an earlier thread · Jul 12" for
	 * rows born in another conversation. One muted header line — the whole
	 * disclosure; attaching stays gate-free.
	 */
	originLine?: string;
	/** Multi-artifact tasks: sibling files, switchable from the header. */
	files?: ArtifactRef[];
	onSelectFile?: (file: ArtifactRef) => void;
	/** What a person does with the file, in the head: `onAsWritten` switches a Markdown file between its page and its text. */
	actions?: (onAsWritten: (() => void) | undefined, file: RoomMenuItem[]) => ReactNode;
	/**
	 * Bumped by the host when the bytes behind the CURRENT route change while
	 * the viewer is open (a revise rewrote files/<name> in place) — the route
	 * URL alone can't see that, so it folds into the frame key to force a
	 * refetch (the routes are no-store, so a remount always gets fresh bytes).
	 */
	reloadNonce?: number;
	/** Set when the file opened from the room's Attachments: a back arrow returns to them. */
	onBack?: () => void;
	/** Where Back leads, for its name. Files by itself. */
	backLabel?: string;
	/**
	 * A file of the room's folders at the computer, drawn from its bytes, which
	 * its route answers only as a download; `artifact` then names it for the
	 * header alone. It has no address a tab could open.
	 */
	folderFile?: FolderFileShown;
	/** What the head says under the file's name and holds in its ⋯ (file-head.tsx). */
	about?: (versions: { shown: boolean; onToggle: () => void; now: KeptVersion } | null) => FileAbout;
	/** The person may change this chat file: it opens for writing, and keeps its earlier versions. */
	mayChange?: boolean;
	/** Changes when the room's answers may have changed the file: its versions are read again. */
	versionsAt?: number;
	/** Opens on what changed: the person pressed the change under the answer. */
	showChanges?: boolean;
	/** The place in the file it is opened at: one an answer rests on. */
	place?: OpenedPlace;
	/** An earlier version of a folder file took its place; `from` is the version it had. */
	onWentBack?: (from: string) => void;
}

type RouteResolution = { url: string; segments: string[] } | { error: string };

// Turn a store-relative artifact path (tasks/<taskId>/<rest>) into the served
// route (/api/artifacts/<taskId>/<rest>). If the path is not owned by this
// taskId we return an error rather than guessing a URL — a mismatched prefix
// means the caller handed us something we cannot vouch for, and the viewer must
// never point its sandbox at an unverified path. Exported for the asset-panel
// footer, whose "Open in new tab" lives outside this component.
export function resolveRouteUrl(taskId: string, relativePath: string, roomId?: string): RouteResolution {
	// User-added rows (files UI slice) carry the synthetic `file:<name>` task id
	// and are served by the room-files endpoint — no task record exists for them.
	if (taskId.startsWith("file:") && roomId && relativePath.startsWith("files/")) {
		const name = relativePath.slice("files/".length);
		if (!name || name.includes("/") || name === "." || name === ".." || name.startsWith(".")) {
			return { error: "This file could not be located for preview." };
		}
		return { url: `/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}`, segments: [name] };
	}
	// Shelf-canonical rows (files core slice) carry `files/<name>` paths but
	// keep the task-scoped route: the server resolves the name from the owning
	// room's shelf, authorized by this task's ledger record.
	if (taskId && !taskId.startsWith("file:") && relativePath.startsWith("files/")) {
		const name = relativePath.slice("files/".length);
		if (!name || name.includes("/") || name === "." || name === ".." || name.startsWith(".")) {
			return { error: "This artifact could not be located for preview." };
		}
		return { url: `/api/artifacts/${encodeURIComponent(taskId)}/${encodeURIComponent(name)}`, segments: [name] };
	}
	const prefix = `tasks/${taskId}/`;
	if (!taskId || !relativePath.startsWith(prefix)) {
		return { error: "This artifact could not be located for preview." };
	}
	const rest = relativePath.slice(prefix.length);
	const segments = rest.split("/").filter(Boolean);
	if (segments.length === 0 || segments.some((segment) => segment === "." || segment === ".." || segment.startsWith("."))) {
		return { error: "This artifact could not be located for preview." };
	}
	// Encode per segment so a name with spaces/unicode still resolves, while the
	// slashes that separate segments stay literal for the route's wildcard match.
	const url = `/api/artifacts/${encodeURIComponent(taskId)}/${segments.map(encodeURIComponent).join("/")}`;
	return { url, segments };
}

export function ArtifactViewer({ taskId, templateLabel, artifact, onClose, maximized, onToggleMaximize, roomId, assetTitle, originLine, files, onSelectFile, actions, reloadNonce, onBack, backLabel = "Back to Files", folderFile, about, showChanges = false, versionsAt = 0, place, onWentBack, mayChange = false }: Props) {
	const sharedServer = useSharedServer();
	// The two endings of a web page are one kind; a shared server hands the shorter one over only as a download. A PowerPoint template is drawn as a deck.
	const extension = sharedServer === false && isWebPage(artifact.extension.toLowerCase()) ? ".html" : artifact.extension.toLowerCase().replace(/^\.potx$/, ".pptx");
	// Vocabulary: a user-added row is a "file" everywhere the chrome speaks —
	// "artifact" stays reserved for room-made task outputs.
	const isUserFile = taskId.startsWith("file:") || folderFile !== undefined;
	// The kicker is a template's short id or the noun, both lower case; in sentence
	// case it starts with a capital. The bare noun says nothing the file's own
	// name does not; the mac app hides it so the head fits its top row
	// (34-desktop-app.css).
	const kickerIsNoun = !(assetTitle && !isUserFile);
	const kicker = kickerIsNoun ? (isUserFile ? t("File") : t("Artifact")) : said(templateLabel.charAt(0).toUpperCase() + templateLabel.slice(1));
	// One file on show: the title is its full name, extension included, so a
	// file that cannot be previewed says what it is. Several files keep the
	// row's title; their tabs name each file.
	const fileName = artifact.relativePath.split("/").pop() ?? "";
	const title = assetTitle && fileName && (!files || files.length <= 1) ? fileName : (assetTitle ?? templateLabel);
	const shownTitle = isUserFile && !folderFile ? shownFileName(title) : title;
	const resolved = useMemo(() => resolveRouteUrl(taskId, artifact.relativePath, roomId), [taskId, artifact.relativePath, roomId]);
	// A folder file has no route a frame or a tab could load.
	const routeUrl = !folderFile && "url" in resolved ? resolved.url : null;
	// A sheet or a deck is drawn from the room's view of the file by its name
	// among the room's files, whoever added it; a run's older file has none.
	const viewUrl = roomId && routeUrl && artifact.relativePath.startsWith("files/") && "segments" in resolved ? fileViewUrl(roomId, resolved.segments[0]!) : null;

	// Remount the sandboxed frame whenever the artifact identity changes so a
	// previous document can never linger in a reused iframe (Preview.tsx pattern).
	// reloadNonce covers the other direction: same identity, new bytes.
	const frameKey = `${folderFile ? `folder:${folderFile.path}` : (routeUrl ?? "no-artifact")}#${reloadNonce ?? 0}`;
	const links = useFileLinks(frameKey);
	const viewer = useRef<HTMLElement | null>(null);
	const markRef = usePageMark("file", viewer);
	useFileKeys(viewer, folderFile?.path ?? taskId, title);
	const [zoom, setZoom] = useState<{ key: string; zoom: number }>({ key: frameKey, zoom: 1 });
	const zoomNow = zoom.key === frameKey ? zoom.zoom : 1;
	// A picture whose file is broken or gone says so, as every other kind does.
	const [badPicture, setBadPicture] = useState<string | null>(null);
	// A shared server's PDF is the browser's own viewer, with its own zoom, and it shows no Office file: no zoom of the panel's there.
	const zooms = (/^\.(html|md|pdf|docx|xlsx|pptx|svg|png|jpe?g|gif|webp)$/.test(extension) || PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension)) && (!!folderFile || sharedServer === false || !/^\.(pdf|docx|xlsx|pptx)$/.test(extension));
	// A PDF, Markdown, Office files, text and code are drawn in this page, not in the locked-down frame: the header doesn't claim it.
	const drawnInPage = sharedServer === false && (extension === ".pdf" || extension === ".md" || extension === ".xlsx" || extension === ".pptx" || extension === ".docx" || PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension));

	// A Markdown file opens as a page; its ⋯ menu shows it as written, and back.
	const [asWritten, setAsWritten] = useState<string | null>(null);
	const flipAsWritten = extension === ".md" && sharedServer === false ? () => setAsWritten((now) => (now === frameKey ? null : frameKey)) : undefined;

	// What the room changed in a file of its folder: the count stands in the line under the head, and opens the changes in the file's place.
	const chatFile = mayChange && roomId && !folderFile && sharedServer === false && artifact.relativePath.startsWith("files/") ? { roomId, path: artifact.relativePath, name: fileName } : undefined;
	const changed = folderFile ?? chatFile;
	const read = useFileVersions(changed, `${frameKey}:${versionsAt}`), versions = read === "gone" ? null : read;
	const changes = changesOf(versions);
	const [changesFor, setChangesFor] = useState<string | null>(showChanges && folderFile ? folderFile.path : null);
	// A place is in the file, not in the list of what changed in it, and a Markdown file has it on its page.
	const [placedAt, setPlacedAt] = useState(place);
	if (place !== placedAt) {
		setPlacedAt(place);
		if (place) { setChangesFor(null); setAsWritten(null); }
	}
	// Opened once more, from its card: the file itself again, or what changed where that was asked for.
	const [openedAs, setOpenedAs] = useState(folderFile);
	if (folderFile !== openedAs) {
		setOpenedAs(folderFile);
		setChangesFor(showChanges && folderFile ? folderFile.path : null);
	}
	const changesShown = changes > 0 && versions !== null && changed !== undefined && changesFor === changed.path;

	const mayEdit = (chatFile !== undefined || folderFile?.changes === true) && sharedServer === false && !changesShown;
	const last = versions?.versions.at(-1), byRoom = (last?.stayed ?? last)?.by === "room";
	const edit = useFileEdit(changed, extension, viewer, { may: mayEdit, byRoom, asWritten: asWritten === frameKey });
	const words = edit?.words;
	// Written in since it was opened at a place, the file stays where the person left it.
	const writing = Boolean(edit?.editor);
	const [written, setWritten] = useState<{ writing: boolean; from?: OpenedPlace }>({ writing: false });
	if (written.writing !== writing) setWritten({ writing, from: writing ? place : written.from });

	const kept = useKeptChanges(edit ? changed : undefined, writing);
	// Moved or deleted while it is on show: nothing can be done to it until it is back. One that is written in stays open, with every word.
	const gone = read === "gone" && !writing;
	const head = writing || gone ? null : about?.(changes > 0 && changed ? { shown: changesShown, now: versions!.versions.at(-1)!, onToggle: () => setChangesFor(changesShown ? null : changed.path) } : null) ?? null;
	const fileMenu = useFileMenu();
	const [renaming, setRenaming] = useState<string | null>(null);
	const renames = head?.onRename !== undefined && renaming === frameKey;

	const drawn = (body: ReactNode) => (
		<div className={`artifact-viewer-body file-view-body${extension === ".xlsx" ? " is-workbook" : extension === ".pdf" || extension === ".docx" || extension === ".pptx" ? " is-paper" : ""}`} {...links.guard}>
			{body}
			{links.dialog}
			<MarkedInFile roomId={roomId ?? folderFile?.roomId ?? null} name={folderFile?.path ?? fileName} />
		</div>
	);

	/** A Word, Excel or PowerPoint file drawn from its view route, a chat file's and a folder file's alike. */
	const office = (url: string, headers?: FileHeaders) => (
		<Suspense fallback={<div className="file-view-loading" aria-busy="true" />}><OfficeView key={frameKey} url={url} fileKey={frameKey} kind={extension.slice(1) as "docx" | "xlsx" | "pptx"} onLink={links.ask} headers={headers} /></Suspense>
	);

	/** A folder file, kind by kind as a chat file shows, from its bytes. */
	function renderFolderBody(file: FolderFileShown) {
		const url = folderFileUrl(file.roomId, file.path);
		const at = { url, fileKey: frameKey, headers: LOCAL_ACTION };
		if (folderPictureKind(extension)) return <FolderPicture key={frameKey} {...at} extension={extension} alt={t("{name} preview", { name: file.name })} />;
		if (extension === ".html") return <FolderPage key={frameKey} {...at} title={t("{name} page", { name: file.name })} />;
		if (extension === ".md") return drawn(<MarkdownView key={frameKey} {...at} rawFrame={<FolderText {...at} title={t("{name} text", { name: file.name })} />} raw={asWritten === frameKey} onLink={links.ask} words={words} />);
		if (PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension)) return drawn(<TextView key={frameKey} {...at} extension={extension} words={words} />);
		if (extension === ".pdf") return drawn(<Suspense fallback={<div className="file-view-loading" aria-busy="true" />}><PdfView key={frameKey} {...at} onLink={links.ask} unlock={(password) => unlockFolderFile(file.roomId, file.path, password)} /></Suspense>);
		if (extension === ".docx" || extension === ".xlsx" || extension === ".pptx") return drawn(office(folderViewUrl(file.roomId, file.path), LOCAL_ACTION));
		return <CantShow name={file.name} url={url} headers={LOCAL_ACTION} fileKey={frameKey} />;
	}

	function renderBody() {
		if (changed && changesShown) return <FileVersionsView key={changed.path} file={changed} versions={versions} onWentBack={(from) => { setChangesFor(null); onWentBack?.(from); }} />;
		if (folderFile) return renderFolderBody(folderFile);
		if (!routeUrl) {
			return (
				<div className="artifact-viewer-error" role="alert">
					{"error" in resolved ? resolved.error : (isUserFile ? t("This file could not be located for preview.") : t("This artifact could not be located for preview."))}
				</div>
			);
		}
		if (extension === ".svg" || extension === ".png" || extension === ".jpg" || extension === ".jpeg" || extension === ".gif" || extension === ".webp") {
			// SVG is served as image/svg+xml but rendered here through <img>, which is
			// non-scriptable: script/foreignObject/event handlers in the SVG never run.
			// Raster images (user-added files) share the same non-scriptable path.
			if (badPicture === frameKey) return <FileViewLine line={CANT_SHOW} />;
			return (
				<div className="artifact-viewer-body artifact-viewer-body-image">
					<img key={frameKey} className="artifact-viewer-image" src={routeUrl} alt={t("{name} preview", { name: templateLabel })} onError={() => setBadPicture(frameKey)} style={zoomNow === 1 ? undefined : { width: `${zoomNow * 100}%`, maxWidth: "none", maxHeight: "none", flex: "none" }} />
				</div>
			);
		}
		// Every other kind waits until the page knows whether it is on a shared server.
		if (sharedServer === null) return <div className="artifact-viewer-body" aria-busy="true" />;
		if (PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension) && !sharedServer) return drawn(<TextView key={frameKey} url={routeUrl} fileKey={frameKey} extension={extension} words={words} />);
		if (extension === ".html" && !sharedServer) return <FolderPage key={frameKey} url={routeUrl} fileKey={frameKey} title={t("{name} artifact", { name: templateLabel })} />;
		if (sharedServer && (extension === ".html" || extension === ".md" || PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension))) {
			// sandbox="" is DELIBERATE and intentionally stricter than the route's CSP
			// (which allows scripts): every v1 template's HTML is static by construction
			// (deterministic decks are script-free; charts/documents are declared no-JS),
			// so no capability needs granting here. NEVER add allow-same-origin — that
			// would hand the frame this origin's cookies/storage and same-origin fetch.
			// The plain-text user-file types (.txt, .csv, .py and the rest of the
			// server's plain-text-preview.ts), and .md on a shared server, are served
			// as text/plain, so they render as inert source in the frame. A text/plain
			// page draws in the browser's own ink for the theme, so it sits on the
			// panel's paper, not on the white HTML gets.
			return <div className="artifact-viewer-body artifact-viewer-body-frame">{textFrame(routeUrl, extension !== ".html")}</div>;
		}
		if (!sharedServer && extension === ".pdf") {
			return drawn(<Suspense fallback={<div className="file-view-loading" aria-busy="true" />}><PdfView key={frameKey} url={fileDownloadUrl(routeUrl)} fileKey={frameKey} onLink={links.ask} unlock={roomId && viewUrl && "segments" in resolved ? (password) => unlockRoomFile(roomId, resolved.segments[0]!, password) : undefined} /></Suspense>);
		}
		if (!sharedServer && extension === ".md") {
			return drawn(<MarkdownView key={frameKey} url={routeUrl} fileKey={frameKey} rawFrame={textFrame(routeUrl, true)} raw={asWritten === frameKey} onLink={links.ask} words={words} />);
		}
		if (!sharedServer && (extension === ".docx" || extension === ".xlsx" || extension === ".pptx")) {
			if (!viewUrl) return <FileViewLine line={CANT_SHOW_KIND} />;
			return drawn(office(viewUrl));
		}
		if (extension === ".pdf") {
			// A shared server's PDF: the browser's own PDF viewer. The
			// frame is deliberately UNsandboxed — the sandbox attribute blocks the
			// PDF viewer plugin — which is safe because the route serves .pdf only
			// after sniffing %PDF- magic, as application/pdf with nosniff: the
			// response can never become a scriptable HTML document.
			return (
				<div className="artifact-viewer-body artifact-viewer-body-frame">
					<iframe
						key={frameKey}
						className="artifact-viewer-frame"
						src={routeUrl}
						title={t("{name} document", { name: templateLabel })}
						loading="eager"
						referrerPolicy="no-referrer"
					/>
				</div>
			);
		}
		// A shared server keeps its own line; here the kind is named.
		if (!sharedServer) return <CantShow name={fileName ?? title} url={fileDownloadUrl(routeUrl)} fileKey={frameKey} />;
		return (
			<div className="artifact-viewer-error" role="alert">
				{isUserFile ? t("This file type cannot be previewed.") : t("This artifact type cannot be previewed.")}
			</div>
		);
	}

	function textFrame(url: string, plainText: boolean) {
		return (
			<ScaledFrame>
				<iframe
					key={frameKey}
					className={`artifact-viewer-frame${plainText ? " artifact-viewer-frame-text" : ""}`}
					sandbox=""
					src={url}
					title={t("{name} artifact", { name: templateLabel })}
					loading="eager"
					referrerPolicy="no-referrer"
				/>
			</ScaledFrame>
		);
	}

	return (
		<aside ref={markRef} className={`artifact-viewer${maximized ? " artifact-viewer-maximized" : ""}`} aria-label={isUserFile ? "File viewer" : "Artifact viewer"}>
			{/* Provenance chrome: app-drawn header the artifact cannot forge. It names
			    the producing template and asserts the sandbox — deliberately NO task
			    ids appear here. */}
			<header className="artifact-viewer-head">
				{onBack && (
					<button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-back" onClick={onBack} aria-label={backLabel} title={backLabel}>
						<BackArrowIcon />
					</button>
				)}
				<div className="artifact-viewer-provenance">
					{/* The sandbox assertion moved from a visible badge into this tooltip:
					    it is provenance for the curious, not action-relevant status. The
					    hidden span keeps it announced for assistive tech. */}
					<div className={`artifact-viewer-kicker${kickerIsNoun || head || writing || gone ? " artifact-viewer-kicker-noun" : ""}`} title={drawnInPage ? undefined : "Rendered inside a locked-down sandbox"}>
						{kicker}
						{!drawnInPage && <span className="artifact-viewer-sr-note">Rendered inside a locked-down sandbox</span>}
					</div>
					{renames ? <RenameField name={head.name} onName={head.onRename!} onLeave={() => setRenaming(null)} /> : <>
					<div className="artifact-viewer-template" title={title}>{shownTitle}</div>
					{edit?.editor && changed ? <EditStands key={changed.path} roomId={changed.roomId} path={changed.path} /> : gone ? <div className="file-head-line"><span className="file-line" role="status">Moved or deleted since</span></div> : kept !== null ? <KeptStands at={kept} /> : head && <FileStands {...head} from={kickerIsNoun ? undefined : kicker} />}
					</>}
					{originLine && <div className="artifact-viewer-origin">{originLine}</div>}
				</div>
				<div className="artifact-viewer-head-right">
					<div className="artifact-viewer-actions">
						{!gone && edit?.button}
						{!edit?.editor && !gone && actions?.(flipAsWritten, fileMenu(head, () => setRenaming(frameKey)))}
						<button
							type="button"
							className="artifact-viewer-icon"
							onClick={onToggleMaximize}
							aria-pressed={maximized}
							aria-label={maximized ? "Restore panel size" : "Maximize panel"}
							title={maximized ? "Restore panel size" : "Maximize panel"}
						>
							<ExpandIcon back={maximized} />
						</button>
						<button
							type="button"
							className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-close"
							onClick={onClose}
							aria-label={isUserFile ? "Close file viewer" : "Close artifact viewer"}
						>
							<CloseIcon size={16} />
						</button>
					</div>
				</div>
			</header>
			{files && files.length > 1 && (
				<div className="artifact-viewer-files" role="tablist" aria-label="Files in this task">
					{files.map((file) => {
						const name = file.relativePath.split("/").pop() ?? file.relativePath;
						const active = file.relativePath === artifact.relativePath;
						return (
							<button
								key={file.relativePath}
								type="button"
								role="tab"
								aria-selected={active}
								className={`artifact-viewer-file${active ? " active" : ""}`}
								onClick={() => !active && onSelectFile?.(file)}
								title={file.relativePath}
							>
								{name}
							</button>
						);
					})}
				</div>
			)}
			<PlaceInFile opened={changesShown || (place && place === written.from) ? undefined : place} ask={folderFile ? folderPlaceUrl(folderFile.roomId, folderFile.path) : viewUrl && filePlaceUrl(viewUrl)} headers={folderFile ? LOCAL_ACTION : undefined}>
				<FileZoom.Provider value={zoomNow}>
					{edit?.editor ?? renderBody()}
				</FileZoom.Provider>
			</PlaceInFile>
			{zooms && !changesShown && <ZoomButtons zoom={zoomNow} onZoom={(next) => setZoom({ key: frameKey, zoom: next })} />}
		</aside>
	);
}
