import type { EventBus } from "pdfjs-dist/web/pdf_viewer.mjs";

// Apart from pdf-pages.ts, which brings pdf.js along: the panel needs these before a PDF is opened.

/**
 * The pages as they stand on screen, as a picture to lay over them while the same place is opened in another way: the
 * file never leaves the screen.
 */
export function pdfStill(stage: Element | null | undefined): HTMLElement | null {
	const scroller = stage?.querySelector<HTMLElement>(".file-pdf-scroll");
	if (!scroller) return null;
	const frame = scroller.getBoundingClientRect();
	const still = document.createElement("div");
	still.className = "file-pdf-still";
	still.setAttribute("aria-hidden", "true");
	for (const page of scroller.querySelectorAll<HTMLElement>(".page")) {
		const box = page.getBoundingClientRect();
		if (box.bottom < frame.top || box.top > frame.bottom) continue;
		const paper = document.createElement("div");
		Object.assign(paper.style, { left: `${box.left - frame.left + 9}px`, top: `${box.top - frame.top + 9}px`, width: `${box.width - 18}px`, height: `${box.height - 18}px` });
		const drawn = page.querySelector("canvas");
		if (drawn?.width) {
			const copy = document.createElement("canvas");
			copy.width = drawn.width;
			copy.height = drawn.height;
			copy.getContext("2d")?.drawImage(drawn, 0, 0);
			paper.append(copy);
		}
		still.append(paper);
	}
	return still.childElementCount ? still : null;
}

/** Lays the picture over the pages until the first of them is drawn, or has failed. */
export function layStill(still: HTMLElement | null | undefined, stage: Element, eventBus: EventBus): void {
	if (!still) return;
	stage.append(still);
	const lift = () => requestAnimationFrame(() => still.remove());
	eventBus.on("pagerendered", lift, { once: true });
	window.setTimeout(lift, 4_000);
}
