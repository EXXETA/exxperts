import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import type { EventBus, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import pdfViewerCss from "pdfjs-dist/web/pdf_viewer.css?inline";
import { pdfTools } from "./pdf-tools";

/** pdf.js and its viewer, as the panel uses them to read a PDF (pdf-view.tsx). */

// pdf.js's styles are written for a page of its own: some name the page's root and plain classes (".sidebar")
// that the app uses too. They are kept inside the PDF view, added once, when a PDF is first drawn. The one
// element pdf.js puts outside the view, its text layer's measuring canvas on the body, keeps its hiding rule. Two of its
// measures it reads from the page's root itself, and puts every note in the corner where they are missing.
// A browser without @scope would drop the whole block, so it gets the styles as pdf.js ships them.
let viewerStylesAdded = false;
function addViewerStyles(): void {
	if (viewerStylesAdded) return;
	viewerStylesAdded = true;
	const style = document.createElement("style");
	style.dataset.pdfViewer = "";
	style.textContent = "CSSScopeRule" in globalThis ? `@scope (.file-pdf) {\n${pdfViewerCss.replace(/:root\b/g, ":scope")}\n}\n.hiddenCanvasElement { display: none; }\n:root { --freetext-padding: 2px; --outline-width: 2px; }` : pdfViewerCss;
	document.head.append(style);
}

async function loadPdfjs() {
	const pdfjs = await import("pdfjs-dist");
	pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?worker&url")).default;
	// The viewer components read the library from this global, so it is set before they load.
	(globalThis as { pdfjsLib?: unknown }).pdfjsLib = pdfjs;
	return { pdfjs, components: await import("pdfjs-dist/web/pdf_viewer.mjs") };
}

export type Pdfjs = Awaited<ReturnType<typeof loadPdfjs>>["pdfjs"];

export interface PdfPages { pdfjs: Pdfjs; document: PDFDocumentProxy; viewer: PDFViewer; eventBus: EventBus }

export interface PdfPagesOptions {
	/** What scrolls, and the pages in it. */
	scroller: HTMLElement;
	pages: HTMLElement;
	/** pdf.js hands this buffer to its worker: it is given a copy. */
	data: Uint8Array;
	/** Every outside link the file holds, or pdf.js finds in its text, reaches the person only through this. */
	onLink: (address: string) => void;
	/** Asked for the password of a file that has one; without it such a file fails to open. `wrong`: the last one given doesn't open it. */
	onPassword?: (give: (password: string) => void, wrong: boolean) => void;
	/** Before the pages stand on screen: listeners, and what the file says of itself. False ends it here. */
	before?: (parts: PdfPages) => Promise<boolean> | boolean | void;
	/** How far down the file opens, at this zoom. */
	top?: number;
	zoom?: number;
	/** Closes the file, also while it still opens. */
	signal: AbortSignal;
}

/**
 * Draws a PDF's pages as the person scrolls. pdf.js runs no script from the file and no eval, and builds no live link.
 * Null where it was closed before it stood.
 */
export async function openPdfPages({ scroller, pages, data, onLink, onPassword, before, top = 0, zoom = 1, signal }: PdfPagesOptions): Promise<PdfPages | null> {
	addViewerStyles();
	const { pdfjs, components } = await loadPdfjs();
	if (signal.aborted) return null;
	const eventBus = new components.EventBus();
	class AskFirstLinks extends components.PDFLinkService {
		override addLinkAttributes(link: HTMLAnchorElement, address: string) {
			link.removeAttribute("href");
			link.title = address;
			link.tabIndex = 0;
			link.setAttribute("role", "link");
			link.onclick = (event) => {
				event.preventDefault();
				onLink(address);
				return false;
			};
			link.onkeydown = (event) => {
				if (event.key === "Enter") onLink(address);
			};
		}
	}
	const linkService = new AskFirstLinks({ eventBus });
	const findController = new components.PDFFindController({ eventBus, linkService });
	const viewer = new components.PDFViewer({
		container: scroller as HTMLDivElement,
		viewer: pages as HTMLDivElement,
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
		if (signal.aborted) return;
		zoomPdfPages(viewer, null, zoom);
		keepsWidth(viewer, scroller, signal);
		// pdf.js puts the first page's edge against the panel's: it opens with the mat showing over it, as at its sides.
		scroller.scrollTo(0, top);
	});
	const task: PDFDocumentLoadingTask = pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false, ...pdfTools() });
	if (onPassword) task.onPassword = (give: (password: string) => void, reason: number) => {
		if (!signal.aborted) onPassword(give, reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
	};
	let opened: PDFDocumentProxy | null = null;
	signal.addEventListener("abort", () => {
		viewer.setDocument(null as never);
		// Closed as it opens, the viewer still waits for the first page, and pdf.js leaves that promise's end to nobody:
		// ended before the page is there, it throws into the window. The page is there or has failed first.
		if (opened) void opened.getPage(1).catch(() => {}).then(() => task.destroy());
		else void task.destroy();
	});
	opened = await task.promise;
	if (signal.aborted) return null;
	const parts: PdfPages = { pdfjs, document: opened, viewer, eventBus };
	if ((await before?.(parts)) === false || signal.aborted) return null;
	viewer.setDocument(opened);
	linkService.setDocument(opened, null);
	return parts;
}

/** How far each viewer's pages are zoomed. */
const zooms = new WeakMap<object, number>();
const WIDTH_RESTS_MS = 80;

/** The panel is as wide as the window and its divider leave it: the pages follow, once it rests. */
function keepsWidth(viewer: PDFViewer, scroller: HTMLElement, signal: AbortSignal): void {
	// With its scrollbar, which comes and goes with the pages' height.
	let fitted = scroller.offsetWidth, rests: number | undefined;
	const widths = new ResizeObserver(() => {
		window.clearTimeout(rests);
		// A panel that is hidden for a while has no width.
		if (scroller.offsetWidth === 0 || scroller.offsetWidth === fitted) return;
		rests = window.setTimeout(() => {
			fitted = scroller.offsetWidth;
			zoomPdfPages(viewer, scroller, zooms.get(viewer) ?? 1);
		}, WIDTH_RESTS_MS);
	});
	widths.observe(scroller);
	signal.addEventListener("abort", () => {
		window.clearTimeout(rests);
		widths.disconnect();
	});
}

/** The pages take the panel's width, times the zoom, and stay at the place they are read at. */
export function zoomPdfPages(viewer: Pick<PDFViewer, "currentScale" | "currentScaleValue">, scroller: HTMLElement | null, zoom: number): void {
	const fromTop = scroller?.scrollTop === 0;
	zooms.set(viewer, zoom);
	viewer.currentScaleValue = "page-width";
	if (zoom !== 1) viewer.currentScale = viewer.currentScale * zoom;
	if (fromTop) scroller?.scrollTo(0, 0);
}
