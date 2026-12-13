import { useEffect, useRef, useState } from "react";
import pdfViewerCss from "pdfjs-dist/web/pdf_viewer.css?inline";
import { useFileZoom } from "./file-zoom";
import { type FileHeaders, FileViewLine, useShownFile } from "./file-view";
import { CANT_SHOW } from "./file-view-words";

// pdf.js's styles are written for a page of its own: some name the page's root and plain classes (".sidebar")
// that the app uses too. They are kept inside the PDF view, added once, when a PDF is first drawn. The one
// element pdf.js puts outside the view, its text layer's measuring canvas on the body, keeps its hiding rule.
// A browser without @scope would drop the whole block, so it gets the styles as pdf.js ships them.
let viewerStylesAdded = false;
function addViewerStyles(): void {
	if (viewerStylesAdded) return;
	viewerStylesAdded = true;
	const style = document.createElement("style");
	style.dataset.pdfViewer = "";
	style.textContent = "CSSScopeRule" in globalThis ? `@scope (.file-pdf) {\n${pdfViewerCss.replace(/:root\b/g, ":scope")}\n}\n.hiddenCanvasElement { display: none; }` : pdfViewerCss;
	document.head.append(style);
}

type Viewer = { currentScale: number; currentScaleValue: string };
type Find = (query: string, previous: boolean) => void;

const readBytes = (response: Response) => response.arrayBuffer();

/**
 * A PDF as its pages, drawn by pdf.js as the person scrolls, with text to
 * select, find and zoom. The bytes come from the file's download, read again
 * when the file is saved again, as the other previews are. pdf.js runs no
 * script from the file and no eval, and builds no live link: every link it
 * finds goes to `onLink`, which shows the address first.
 */
export default function PdfView({ url, fileKey, onLink, headers }: { url: string; fileKey: string; onLink: (address: string) => void; headers?: FileHeaders }) {
	const scroller = useRef<HTMLDivElement>(null);
	const pages = useRef<HTMLDivElement>(null);
	const linkRef = useRef(onLink);
	linkRef.current = onLink;
	const [failed, setFailed] = useState<string | null>(null);
	const [controls, setControls] = useState<{ viewer: Viewer; find: Find } | null>(null);
	const [query, setQuery] = useState("");
	const [matches, setMatches] = useState<{ current: number; total: number } | null>(null);
	const shown = useShownFile(url, fileKey, readBytes, headers);

	useEffect(() => {
		if (shown.state !== "shown") return;
		addViewerStyles();
		let current = true;
		let destroy: (() => void) | null = null;
		setFailed(null);
		setControls(null);
		setMatches(null);
		void (async () => {
			try {
				// A copy goes to pdf.js, which hands its buffer to its worker: the hook's bytes stay whole.
				const data = new Uint8Array(shown.data.slice(0));
				const pdfjs = await import("pdfjs-dist");
				pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?worker&url")).default;
				// The viewer components read the library from this global, so it is set before they load.
				(globalThis as { pdfjsLib?: unknown }).pdfjsLib = pdfjs;
				const components = await import("pdfjs-dist/web/pdf_viewer.mjs");
				if (!current || !scroller.current || !pages.current) return;
				const eventBus = new components.EventBus();
				// Every outside link the file holds, or pdf.js finds in its text, reaches the person only through onLink.
				class AskFirstLinks extends components.PDFLinkService {
					override addLinkAttributes(link: HTMLAnchorElement, address: string) {
						link.removeAttribute("href");
						link.title = address;
						link.tabIndex = 0;
						link.setAttribute("role", "link");
						link.onclick = (event) => {
							event.preventDefault();
							linkRef.current(address);
							return false;
						};
						link.onkeydown = (event) => {
							if (event.key === "Enter") linkRef.current(address);
						};
					}
				}
				const linkService = new AskFirstLinks({ eventBus });
				const findController = new components.PDFFindController({ eventBus, linkService });
				const viewer = new components.PDFViewer({
					container: scroller.current,
					viewer: pages.current,
					eventBus,
					linkService,
					findController,
					annotationMode: pdfjs.AnnotationMode.ENABLE,
					annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE,
					removePageBorders: false,
				});
				linkService.setViewer(viewer);
				// A link to a place in the file keeps pdf.js's own click, but loses the "#..." address pdf.js gives it,
				// which a middle click or "Open in new tab" would open as the app itself.
				eventBus.on("annotationlayerrendered", ({ source }: { source: { div: HTMLElement } }) => {
					for (const link of source.div.querySelectorAll<HTMLAnchorElement>(".annotationLayer a[href]")) {
						link.removeAttribute("href");
						link.tabIndex = 0;
						link.setAttribute("role", "link");
						link.addEventListener("keydown", (event) => {
							if (event.key === "Enter") link.click();
						});
					}
				});
				eventBus.on("pagesinit", () => {
					viewer.currentScaleValue = "page-width";
				});
				eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: { current: number; total: number } }) => {
					if (current) setMatches(matchesCount);
				});
				eventBus.on("updatefindcontrolstate", ({ matchesCount }: { matchesCount?: { current: number; total: number } }) => {
					if (current && matchesCount) setMatches(matchesCount);
				});
				const task = pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false });
				destroy = () => {
					viewer.setDocument(null as never);
					void task.destroy();
				};
				const document = await task.promise;
				if (!current) return;
				viewer.setDocument(document);
				linkService.setDocument(document, null);
				const find: Find = (text, previous) => eventBus.dispatch("find", { source: null, type: "again", query: text, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: previous, matchDiacritics: false });
				setControls({ viewer, find });
			} catch {
				if (current) setFailed(CANT_SHOW);
			}
		})();
		return () => {
			current = false;
			destroy?.();
		};
	}, [shown]);

	// Fit first, so every zoom is measured from the panel's width, as for the other kinds of file.
	const zoom = useFileZoom();
	useEffect(() => {
		if (!controls) return;
		controls.viewer.currentScaleValue = "page-width";
		if (zoom !== 1) controls.viewer.currentScale = controls.viewer.currentScale * zoom;
	}, [controls, zoom]);

	if (shown.state === "failed") return <FileViewLine line={shown.line} />;
	if (failed) return <FileViewLine line={failed} />;
	return (
		<div className="file-pdf">
			<div className="file-pdf-tools" role="toolbar" aria-label="Document">
				<div className="file-pdf-find" role="search">
					<input
						type="search"
						className="file-pdf-find-input"
						aria-label="Find in this document"
						placeholder="Find"
						value={query}
						disabled={!controls}
						onChange={(event) => {
							setQuery(event.target.value);
							setMatches(null);
						}}
						onKeyDown={(event) => {
							// Enter finds the next match, Shift and Enter the one before.
							if (event.key !== "Enter" || !query.trim()) return;
							event.preventDefault();
							controls?.find(query, event.shiftKey);
						}}
					/>
					{matches && query.trim() && <span className="file-pdf-find-count" aria-live="polite">{matches.total > 0 ? `${matches.current} of ${matches.total}` : "No matches"}</span>}
					{matches && matches.total > 1 && query.trim() && (
						<>
							<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Previous match" title="Previous match (Shift+Enter)" onClick={() => controls?.find(query, true)}>↑</button>
							<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label="Next match" title="Next match (Enter)" onClick={() => controls?.find(query, false)}>↓</button>
						</>
					)}
				</div>
			</div>
			<div className="file-pdf-stage">
				<div ref={scroller} className="file-pdf-scroll" tabIndex={0} aria-label="Pages">
					<div ref={pages} className="pdfViewer" />
				</div>
			</div>
		</div>
	);
}
