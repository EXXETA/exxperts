import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { BackArrowIcon, CloseIcon, ExpandIcon } from "./icons";
import { PLAIN_TEXT_PREVIEW_EXTENSIONS } from "../../../web-server/src/plain-text-preview";
import { fileDownloadUrl } from "./asset-viewer-footer";
import { useFileLinks } from "./file-previews/file-links";
import { type FileHeaders, FileViewLine, fileViewUrl, useSharedServer } from "./file-previews/file-view";
import { CANT_SHOW, CANT_SHOW_KIND } from "./file-previews/file-view-words";
import { FileZoom, ScaledFrame, ZoomButtons } from "./file-previews/file-zoom";
import { FolderPage, FolderPicture, folderPictureKind, FolderText } from "./file-previews/folder-views";
import { folderFileUrl, type FolderFileShown, folderViewUrl, LOCAL_ACTION } from "./folder-files";
import { MarkdownView } from "./file-previews/markdown-view";
import { TextView } from "./file-previews/text-view";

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
	actions?: (onAsWritten?: () => void) => ReactNode;
	/**
	 * Bumped by the host when the bytes behind the CURRENT route change while
	 * the viewer is open (a revise rewrote files/<name> in place) — the route
	 * URL alone can't see that, so it folds into the frame key to force a
	 * refetch (the routes are no-store, so a remount always gets fresh bytes).
	 */
	reloadNonce?: number;
	/** Set when the file opened from the room's Attachments: a back arrow returns to them. */
	onBack?: () => void;
	/**
	 * A file of the room's folders at the computer, drawn from its bytes, which
	 * its route answers only as a download; `artifact` then names it for the
	 * header alone. It has no address a tab could open.
	 */
	folderFile?: FolderFileShown;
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

export function ArtifactViewer({ taskId, templateLabel, artifact, onClose, maximized, onToggleMaximize, roomId, assetTitle, originLine, files, onSelectFile, actions, reloadNonce, onBack, folderFile }: Props) {
	const extension = artifact.extension.toLowerCase();
	// Vocabulary: a user-added row is a "file" everywhere the chrome speaks —
	// "artifact" stays reserved for room-made task outputs.
	const isUserFile = taskId.startsWith("file:") || folderFile !== undefined;
	const noun = isUserFile ? "file" : "artifact";
	// The kicker is a template's short id or the noun, both lower case; in sentence
	// case it starts with a capital. The bare noun says nothing the file's own
	// name does not; the mac app hides it so the head fits its top row
	// (34-desktop-app.css).
	const kickerIsNoun = !(assetTitle && !isUserFile);
	const kickerWords = kickerIsNoun ? noun : templateLabel;
	const kicker = kickerWords.charAt(0).toUpperCase() + kickerWords.slice(1);
	// One file on show: the title is its full name, extension included, so a
	// file that cannot be previewed says what it is. Several files keep the
	// row's title; their tabs name each file.
	const shownFileName = artifact.relativePath.split("/").pop() ?? "";
	const title = assetTitle && shownFileName && (!files || files.length <= 1) ? shownFileName : (assetTitle ?? templateLabel);
	const resolved = useMemo(() => resolveRouteUrl(taskId, artifact.relativePath, roomId), [taskId, artifact.relativePath, roomId]);
	// A folder file has no route a frame or a tab could load.
	const routeUrl = !folderFile && "url" in resolved ? resolved.url : null;
	// A sheet or a deck is drawn from the room's view of the file by its name
	// among the room's files, whoever added it; a run's older file has none.
	const viewUrl = roomId && routeUrl && artifact.relativePath.startsWith("files/") && "segments" in resolved ? fileViewUrl(roomId, resolved.segments[0]!) : null;
	const sharedServer = useSharedServer();

	// Remount the sandboxed frame whenever the artifact identity changes so a
	// previous document can never linger in a reused iframe (Preview.tsx pattern).
	// reloadNonce covers the other direction: same identity, new bytes.
	const frameKey = `${folderFile ? `folder:${folderFile.path}` : (routeUrl ?? "no-artifact")}#${reloadNonce ?? 0}`;
	const links = useFileLinks(frameKey);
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

	const drawn = (body: ReactNode) => (
		<div className="artifact-viewer-body file-view-body" {...links.guard}>
			{body}
			{links.dialog}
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
		if (folderPictureKind(extension)) return <FolderPicture key={frameKey} {...at} extension={extension} alt={`${file.name} preview`} />;
		if (extension === ".html") return <FolderPage key={frameKey} {...at} title={`${file.name} page`} />;
		if (extension === ".md") return drawn(<MarkdownView key={frameKey} {...at} rawFrame={<FolderText {...at} title={`${file.name} text`} />} raw={asWritten === frameKey} onLink={links.ask} />);
		if (PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension)) return drawn(<TextView key={frameKey} {...at} extension={extension} />);
		if (extension === ".pdf") return drawn(<Suspense fallback={<div className="file-view-loading" aria-busy="true" />}><PdfView key={frameKey} {...at} onLink={links.ask} /></Suspense>);
		if (extension === ".docx" || extension === ".xlsx" || extension === ".pptx") return drawn(office(folderViewUrl(file.roomId, file.path), LOCAL_ACTION));
		return <FileViewLine line={CANT_SHOW_KIND} />;
	}

	function renderBody() {
		if (folderFile) return renderFolderBody(folderFile);
		if (!routeUrl) {
			return (
				<div className="artifact-viewer-error" role="alert">
					{"error" in resolved ? resolved.error : `This ${noun} could not be located for preview.`}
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
					<img key={frameKey} className="artifact-viewer-image" src={routeUrl} alt={`${templateLabel} preview`} onError={() => setBadPicture(frameKey)} style={zoomNow === 1 ? undefined : { width: `${zoomNow * 100}%`, maxWidth: "none", maxHeight: "none", flex: "none" }} />
				</div>
			);
		}
		// Every other kind waits until the page knows whether it is on a shared server.
		if (sharedServer === null) return <div className="artifact-viewer-body" aria-busy="true" />;
		if (PLAIN_TEXT_PREVIEW_EXTENSIONS.has(extension) && !sharedServer) return drawn(<TextView key={frameKey} url={routeUrl} fileKey={frameKey} extension={extension} />);
		if (extension === ".html" && !sharedServer) return <FolderPage key={frameKey} url={routeUrl} fileKey={frameKey} title={`${templateLabel} artifact`} />;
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
			return drawn(<Suspense fallback={<div className="file-view-loading" aria-busy="true" />}><PdfView key={frameKey} url={fileDownloadUrl(routeUrl)} fileKey={frameKey} onLink={links.ask} /></Suspense>);
		}
		if (!sharedServer && extension === ".md") {
			return drawn(<MarkdownView key={frameKey} url={routeUrl} fileKey={frameKey} rawFrame={textFrame(routeUrl, true)} raw={asWritten === frameKey} onLink={links.ask} />);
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
						title={`${templateLabel} document`}
						loading="eager"
						referrerPolicy="no-referrer"
					/>
				</div>
			);
		}
		// A shared server keeps its own line; here the kind is named.
		if (!sharedServer) return <FileViewLine line={CANT_SHOW_KIND} />;
		return (
			<div className="artifact-viewer-error" role="alert">
				This {noun} type cannot be previewed.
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
					title={`${templateLabel} artifact`}
					loading="eager"
					referrerPolicy="no-referrer"
				/>
			</ScaledFrame>
		);
	}

	return (
		<aside className={`artifact-viewer${maximized ? " artifact-viewer-maximized" : ""}`} aria-label={isUserFile ? "File viewer" : "Artifact viewer"}>
			{/* Provenance chrome: app-drawn header the artifact cannot forge. It names
			    the producing template and asserts the sandbox — deliberately NO task
			    ids appear here. */}
			<header className="artifact-viewer-head">
				{onBack && (
					<button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-back" onClick={onBack} aria-label="Back to Files" title="Back to Files">
						<BackArrowIcon />
					</button>
				)}
				<div className="artifact-viewer-provenance">
					{/* The sandbox assertion moved from a visible badge into this tooltip:
					    it is provenance for the curious, not action-relevant status. The
					    hidden span keeps it announced for assistive tech. */}
					<div className={`artifact-viewer-kicker${kickerIsNoun ? " artifact-viewer-kicker-noun" : ""}`} title={drawnInPage ? undefined : "Rendered inside a locked-down sandbox"}>
						{kicker}
						{!drawnInPage && <span className="artifact-viewer-sr-note">, rendered inside a locked-down sandbox</span>}
					</div>
					<div className="artifact-viewer-template" title={title}>{title}</div>
					{originLine && <div className="artifact-viewer-origin">{originLine}</div>}
				</div>
				<div className="artifact-viewer-head-right">
					<div className="artifact-viewer-actions">
						{actions?.(flipAsWritten)}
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
			<FileZoom.Provider value={zoomNow}>{renderBody()}</FileZoom.Provider>
			{zooms && <ZoomButtons zoom={zoomNow} onZoom={(next) => setZoom({ key: frameKey, zoom: next })} />}
		</aside>
	);
}
