// One zoom for every open file, whatever its kind: 1 is the size that fits the panel.
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export const FileZoom = createContext(1);
export const useFileZoom = () => useContext(FileZoom);

const STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];
export const zoomStep = (zoom: number, by: 1 | -1) => (by > 0 ? STEPS.find((step) => step > zoom + 0.01) : [...STEPS].reverse().find((step) => step < zoom - 0.01)) ?? zoom;

export function ZoomButtons({ zoom, onZoom }: { zoom: number; onZoom: (zoom: number) => void }) {
	return (
		<div className="file-zoom" role="group" aria-label="Zoom">
			<button type="button" aria-label="Zoom out" title="Zoom out" disabled={zoomStep(zoom, -1) === zoom} onClick={() => onZoom(zoomStep(zoom, -1))}>−</button>
			{zoom !== 1 && <button type="button" className="file-zoom-fit" title="Fit to the panel" onClick={() => onZoom(1)}>Fit</button>}
			<button type="button" aria-label="Zoom in" title="Zoom in" disabled={zoomStep(zoom, 1) === zoom} onClick={() => onZoom(zoomStep(zoom, 1))}>+</button>
		</div>
	);
}

/** The panel's size, as it changes. */
function useSize() {
	const ref = useRef<HTMLDivElement | null>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	useEffect(() => {
		const box = ref.current;
		if (!box) return;
		const seen = new ResizeObserver(() => setSize({ width: box.clientWidth, height: box.clientHeight }));
		seen.observe(box);
		return () => seen.disconnect();
	}, []);
	return { ref, size };
}

/** A frame drawn at a scale as a browser's own zoom does it: laid out wider or narrower, then scaled to fill the panel. `page`: its HTML, when it may be made wider than the panel. */
export function ScaledFrame({ page, children }: { page?: string | null; children: ReactNode }) {
	const zoom = useFileZoom();
	const { ref, size } = useSize();
	const natural = useNaturalWidth(page ?? null, size.width);
	const scale = (natural > size.width && size.width ? size.width / natural : 1) * zoom;
	const style: CSSProperties = { width: size.width / scale, height: size.height / scale, transform: `scale(${scale})`, transformOrigin: "0 0" };
	return (
		<div className="scaled-frame" ref={ref}>
			{size.width > 0 && <div style={style}>{children}</div>}
		</div>
	);
}

/**
 * The page as its width is read: its own <link>, <meta> and <base> lines left out, read by the browser's parser
 * without loading anything. A hint to look up a name or open a connection reaches out before any policy applies, and
 * a page's own policy line could undo ours; none of them sets how wide it is drawn.
 */
function measured(page: string): string {
	const read = new DOMParser().parseFromString(page, "text/html");
	for (const line of read.querySelectorAll("link, meta, base")) line.remove();
	return read.documentElement.outerHTML;
}

/** How wide a page is made to be. It is read in a frame that runs no script, fetches nothing and looks up no name. */
function useNaturalWidth(page: string | null, width: number): number {
	const [natural, setNatural] = useState(0);
	useEffect(() => {
		setNatural(0);
		if (!page || !width) return;
		const frame = document.createElement("iframe");
		frame.setAttribute("sandbox", "allow-same-origin");
		frame.setAttribute("aria-hidden", "true");
		frame.tabIndex = -1;
		frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:800px;visibility:hidden;border:0`;
		frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><meta http-equiv="x-dns-prefetch-control" content="off">${measured(page)}`;
		frame.onload = () => {
			setNatural(Math.max(frame.contentDocument?.documentElement.scrollWidth ?? 0, frame.contentDocument?.body?.scrollWidth ?? 0));
			frame.remove();
		};
		document.body.append(frame);
		return () => frame.remove();
	}, [page, width > 0]);
	return natural;
}
