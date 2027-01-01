import { useMemo, useRef, type ReactNode } from "react";
import { MarkdownRenderer } from "../Markdown";
import { type FileHeaders, FileViewLine, useShownFile } from "./file-view";
import { useFileZoom } from "./file-zoom";
import { TOO_BIG } from "./file-view-words";
import { readText } from "./text-letters";
import { type Near, nearElement, usePlaceInView } from "./place-in-file";
import type { FilePlace } from "../../../../web-server/src/file-place";
import { fold } from "../../../../web-server/src/file-place";

// Past this a file is shown only as written: drawing it would hold up the page.
const MARKDOWN_DRAWN_CHARS = 1_000_000;

/** The heading a place stands under. */
function nearHeading(page: HTMLElement, place: FilePlace): Near | null {
	const wanted = fold(place.at).signs;
	return nearElement([...page.querySelectorAll("h1, h2, h3, h4, h5, h6")].find((each) => fold(each.textContent ?? "").signs === wanted), true);
}

/**
 * A Markdown file drawn with the chat's renderer as a file: its HTML shows as
 * written, and no picture is fetched (its address shows). Raw shows the file
 * as written, in the locked text frame it had before. A link holds no address
 * and reaches the person only through `onLink`, which shows it first.
 */
export function MarkdownView({ url, fileKey, rawFrame, raw, onLink, headers, words }: { url: string; fileKey: string; rawFrame: ReactNode; /** Shown as written. */ raw: boolean; onLink: (address: string) => void; headers?: FileHeaders; /** What it holds, known already. */ words?: string }) {
	const zoom = useFileZoom();
	const asFile = useMemo(() => ({ onLink }), [onLink]);
	const shown = useShownFile(url, fileKey, readText, headers, words);
	const page = useRef<HTMLDivElement>(null);
	usePlaceInView(page, raw ? null : shown, nearHeading);
	return (
		<div className="file-markdown">
			{raw ? rawFrame
				: shown.state === "loading" ? <div className="file-view-loading" aria-busy="true" />
				: shown.state === "failed" ? <FileViewLine line={shown.line} />
				: shown.data.length > MARKDOWN_DRAWN_CHARS ? <FileViewLine line={TOO_BIG} />
				: <div ref={page} className="file-markdown-page md assistant-markdown" style={{ zoom }}><MarkdownRenderer images={false} asFile={asFile}>{shown.data}</MarkdownRenderer></div>}
		</div>
	);
}
