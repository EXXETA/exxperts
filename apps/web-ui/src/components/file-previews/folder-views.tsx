import { lazy, Suspense, useEffect, useState } from "react";
import { type FileHeaders, FileViewLine, useShownFile } from "./file-view";
import { CANT_SHOW, RUN_PAGE, RUN_PAGE_ASKED, TOO_BIG } from "./file-view-words";
import { ScaledFrame, useFileZoom } from "./file-zoom";
import { readText } from "./text-letters";

// Loaded when a web page first shows, as the Office engine's frame is: its frame file is the page build's own.
const PageFrame = lazy(() => import("./page-frame").then((module) => ({ default: module.PageFrame })));

/**
 * A file of the room's folders drawn in the side panel from its bytes, which
 * its route answers only as a download: nothing of it is ever a page of the
 * app's own. A picture shows through <img> from a blob: address that is only
 * its source, so an SVG's scripts never run; text, as text, shows in a frame
 * with no rights at all, and a web page runs sealed in its own (page-frame.tsx).
 */

/** Past this a text file is not drawn: it would hold up the page. */
const TEXT_DRAWN_CHARS = 1_000_000;

/** The terms a chat file's text is served on (ARTIFACT_SECURITY_HEADERS), for a folder's text written into its frame. */
const PAGE_TERMS = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`;

const PICTURE_TYPES: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".svg": "image/svg+xml",
};

/** The picture kinds a folder file shows as. */
export const folderPictureKind = (extension: string): boolean => extension in PICTURE_TYPES;

export function FolderPicture({ url, fileKey, headers, extension, alt }: { url: string; fileKey: string; headers: FileHeaders; extension: string; alt: string }) {
	const shown = useShownFile(url, fileKey, async (response) => new Blob([await response.arrayBuffer()], { type: PICTURE_TYPES[extension] ?? "application/octet-stream" }), headers);
	const bytes = shown.state === "shown" ? shown.data : null;
	const [address, setAddress] = useState<string | null>(null);
	// The address is made where it is revoked, so it lives exactly as long as the picture shows: a read that ends after the file is closed makes none.
	useEffect(() => {
		if (!bytes) return;
		const made = URL.createObjectURL(bytes);
		setAddress(made);
		return () => {
			URL.revokeObjectURL(made);
			setAddress(null);
		};
	}, [bytes]);
	const zoom = useFileZoom();
	// The bytes that could not be drawn, by their address: the file saved again whole gets a new address and is drawn.
	const [brokenAt, setBrokenAt] = useState<string | null>(null);
	if (shown.state === "failed" || (address !== null && brokenAt === address)) return <FileViewLine line={shown.state === "failed" ? shown.line : CANT_SHOW} />;
	if (!address) return <div className="artifact-viewer-body" aria-busy="true" />;
	return (
		<div className="artifact-viewer-body artifact-viewer-body-image">
			<img className="artifact-viewer-image" src={address} alt={alt} draggable={false} onError={() => setBrokenAt(address)} style={zoom === 1 ? undefined : { width: `${zoom * 100}%`, maxWidth: "none", maxHeight: "none", flex: "none" }} />
		</div>
	);
}

// As the browser writes the page of a chat file's text/plain, so both read the same in either theme.
const textPage = (text: string) => `<meta name="color-scheme" content="light dark"><pre style="word-wrap: break-word; white-space: pre-wrap;">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`;

/** A text file as written, in the frame with no rights a chat file's text has: never read as markup. */
export function FolderText({ url, fileKey, headers, title }: { url: string; fileKey: string; headers: FileHeaders; title: string }) {
	const shown = useShownFile(url, fileKey, readText, headers);
	if (shown.state === "loading") return <div className="artifact-viewer-body" aria-busy="true" />;
	if (shown.state === "failed") return <FileViewLine line={shown.line} />;
	if (shown.data.length > TEXT_DRAWN_CHARS) return <FileViewLine line={TOO_BIG} />;
	return <ScaledFrame><iframe className="artifact-viewer-frame artifact-viewer-frame-text" sandbox="" srcDoc={`${PAGE_TERMS}${textPage(shown.data)}`} title={title} referrerPolicy="no-referrer" /></ScaledFrame>;
}

/**
 * Whether this browser holds a web page's frame to its list of addresses (connection-allowlist,
 * PAGE_FRAME_SECURITY_HEADERS): Chromium from 156 on does; Firefox and Safari don't, nor does any browser on an iPhone.
 * A page can't ask its browser, so this goes by the version.
 */
export const keepsList = () => Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0) >= 156;

/** The web pages the person ran in this window, so none asks twice. */
const ran = new Set<string>();

/** A web page in its sealed frame, its scripts running: at once where the browser keeps what is in it from going out, else once the person says so. */
export function FolderPage({ url, fileKey, headers, title }: { url: string; fileKey: string; headers?: FileHeaders; title: string }) {
	const shown = useShownFile(url, fileKey, readText, headers);
	const [runs, setRuns] = useState(() => keepsList() || ran.has(url));
	if (shown.state === "loading") return <div className="artifact-viewer-body" aria-busy="true" />;
	if (shown.state === "failed") return <FileViewLine line={shown.line} />;
	if (!runs) return (
		<div className="artifact-viewer-ask">
			<p>{RUN_PAGE_ASKED}</p>
			<button type="button" className="rs-btn rs-btn-sm" onClick={() => { ran.add(url); setRuns(true); }}>{RUN_PAGE}</button>
		</div>
	);
	return (
		<div className="artifact-viewer-body artifact-viewer-body-frame">
			<ScaledFrame page={shown.data}><Suspense fallback={<div className="file-view-loading" aria-busy="true" />}><PageFrame page={shown.data} title={title} /></Suspense></ScaledFrame>
		</div>
	);
}
