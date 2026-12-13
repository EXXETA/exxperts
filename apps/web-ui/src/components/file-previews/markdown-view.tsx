import { useMemo, type ReactNode } from "react";
import { MarkdownRenderer } from "../Markdown";
import { type FileHeaders, FileViewLine, useShownFile } from "./file-view";
import { useFileZoom } from "./file-zoom";
import { TOO_BIG } from "./file-view-words";

// Past this a file is shown only as written: drawing it would hold up the page.
const MARKDOWN_DRAWN_CHARS = 1_000_000;

const readText = (response: Response) => response.text();

/**
 * A Markdown file drawn with the chat's renderer as a file: its HTML shows as
 * written, and no picture is fetched (its address shows). Raw shows the file
 * as written, in the locked text frame it had before. A link holds no address
 * and reaches the person only through `onLink`, which shows it first.
 */
export function MarkdownView({ url, fileKey, rawFrame, raw, onLink, headers }: { url: string; fileKey: string; rawFrame: ReactNode; /** Shown as written. */ raw: boolean; onLink: (address: string) => void; headers?: FileHeaders }) {
	const zoom = useFileZoom();
	const asFile = useMemo(() => ({ onLink }), [onLink]);
	const shown = useShownFile(url, fileKey, readText, headers);
	return (
		<div className="file-markdown">
			{raw ? rawFrame
				: shown.state === "loading" ? <div className="file-view-loading" aria-busy="true" />
				: shown.state === "failed" ? <FileViewLine line={shown.line} />
				: shown.data.length > MARKDOWN_DRAWN_CHARS ? <FileViewLine line={TOO_BIG} />
				: <div className="file-markdown-page md assistant-markdown" style={{ zoom }}><MarkdownRenderer images={false} asFile={asFile}>{shown.data}</MarkdownRenderer></div>}
		</div>
	);
}
