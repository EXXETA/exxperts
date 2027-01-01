import { useEffect, useRef } from "react";
import frameUrl from "./page-frame.html?url";
import { finderByKey } from "../finder";
import { scriptedPage } from "./scripted-page";

/**
 * A web page, its scripts running, in its sealed frame: no origin, no sign-in and no fetch, on terms the server sets
 * (PAGE_FRAME_SECURITY_HEADERS). When the file changes, the page comes back where the person was reading.
 */
export function PageFrame({ page, title }: { page: string; title: string }) {
	const frame = useRef<HTMLIFrameElement | null>(null);
	const at = useRef(0);
	useEffect(() => {
		const element = frame.current;
		if (!element) return;
		const heard = (event: MessageEvent) => {
			if (event.source !== element.contentWindow) return;
			// What a page says is taken as three things only: that its frame is ready for it, a place to scroll to, and that the
			// finder's key was pressed in it. A page can say the last by itself, so it counts only while the person is at work in that page.
			const said = event.data as { pageFrame?: unknown; pageAt?: unknown; pageKey?: unknown } | null;
			if (said?.pageFrame === "ready") element.contentWindow?.postMessage(scriptedPage(page, at.current), "*");
			else if (typeof said?.pageAt === "number" && Number.isFinite(said.pageAt)) at.current = said.pageAt;
			else if (said?.pageKey === "find" && document.activeElement === element && navigator.userActivation?.isActive === true) finderByKey();
		};
		window.addEventListener("message", heard);
		element.src = frameUrl;
		return () => window.removeEventListener("message", heard);
	}, [page]);
	return <iframe ref={frame} className="artifact-viewer-frame" sandbox="allow-scripts allow-forms" title={title} referrerPolicy="no-referrer" />;
}
