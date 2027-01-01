import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { ArrowDownIcon, ArrowUpIcon, CloseIcon, LockIcon, SearchIcon } from "../icons";
import { useFileZoom } from "./file-zoom";
import { type FileHeaders, FileViewLine, useShownFile } from "./file-view";
import { CANT_SHOW, LOCKED, LOCKED_LINE, LOCKED_WRONG, ROOM_COULD_NOT, type Unlock } from "./file-view-words";
import { openPdfPages, zoomPdfPages } from "./pdf-pages";
import { layStill, pdfStill } from "./pdf-still";
import { bringIntoView, markRanges, rangesOf, useShownPlace } from "./place-in-file";
import type { FilePlace } from "../../../../web-server/src/file-place";
import { t } from "../../words";

type Find = (query: string, previous: boolean) => void;

function same(a: ArrayBuffer, b: ArrayBuffer): boolean {
	if (a.byteLength !== b.byteLength) return false;
	const x = new Uint8Array(a), y = new Uint8Array(b);
	return x.every((byte, i) => byte === y[i]);
}

/**
 * A PDF as its pages, drawn by pdf.js as the person scrolls, with text to
 * select, find and zoom. The bytes come from the file's download, read again
 * when the file is saved again, as the other previews are. pdf.js runs no
 * script from the file and no eval, and builds no live link: every link it
 * finds goes to `onLink`, which shows the address first.
 *
 * One with a password asks for it in the pages' place. Once it opens here, `unlock` lets the room read it too; the password
 * is held only until then.
 */
export default function PdfView({ url, fileKey, onLink, headers, unlock }: { url: string; fileKey: string; onLink: (address: string) => void; headers?: FileHeaders; unlock?: Unlock }) {
	const scroller = useRef<HTMLDivElement>(null);
	const pages = useRef<HTMLDivElement>(null);
	const linkRef = useRef(onLink);
	linkRef.current = onLink;
	const unlockRef = useRef(unlock);
	unlockRef.current = unlock;
	/** Which bytes: those read next get their pages at once. */
	const [failedOn, setFailedOn] = useState<ArrayBuffer | null>(null);
	const [locked, setLocked] = useState<{ wrong: boolean; open: (password: string) => void } | null>(null);
	const [roomCouldNot, setRoomCouldNot] = useState(false);
	const [controls, setControls] = useState<{ viewer: PDFViewer; find: Find; /** Takes the marks off the pages. */ endFind: () => void; /** Goes to a place an answer rests on and marks its words, until what it gives is called. */ goTo: (place: FilePlace) => () => void } | null>(null);
	const [finding, setFinding] = useState(false);
	const opener = useRef<HTMLButtonElement>(null);
	const [query, setQuery] = useState("");
	const [matches, setMatches] = useState<{ current: number; total: number } | null>(null);
	// The bytes on show; read again and found the same, they stay, and nothing is drawn anew.
	const held = useRef<ArrayBuffer>(undefined);
	const readBytes = async (response: Response) => {
		const next = await response.arrayBuffer();
		return held.current && same(held.current, next) ? held.current : (held.current = next);
	};
	const shown = useShownFile(url, fileKey, readBytes, headers);
	const place = useRef<{ top: number; still: HTMLElement | null }>({ top: 0, still: null });
	const zoom = useFileZoom();
	const zoomed = useRef(zoom);

	const bytes = shown.state === "shown" ? shown.data : null;
	useEffect(() => {
		if (!bytes) return;
		const closing = new AbortController();
		const { signal } = closing;
		let typed: string | null = null;
		setLocked(null);
		setRoomCouldNot(false);
		setControls(null);
		setMatches(null);
		const { top, still } = place.current;
		const view = scroller.current!;
		zoomed.current = zoom;
		let hasPages: () => void = () => {};
		const pagesThere = new Promise<void>((resolve) => { hasPages = resolve; });
		void (async () => {
			try {
				// A copy goes to pdf.js, which hands its buffer to its worker: the hook's bytes stay whole.
				const parts = await openPdfPages({
					scroller: view,
					pages: pages.current!,
					data: new Uint8Array(bytes.slice(0)),
					onLink: (address) => linkRef.current(address),
					top,
					zoom,
					signal,
					onPassword: (give, wrong) => setLocked({ wrong, open: (password) => { typed = password; give(password); } }),
					before: ({ eventBus }) => {
						setLocked(null);
						if (typed !== null) unlockRef.current?.(typed).catch(() => { if (!signal.aborted) setRoomCouldNot(true); });
						typed = null;
						layStill(still, view.parentElement!, eventBus);
						eventBus.on("pagesinit", hasPages);
						eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: { current: number; total: number } }) => {
							if (!signal.aborted) setMatches(matchesCount);
						});
						eventBus.on("updatefindcontrolstate", ({ matchesCount }: { matchesCount?: { current: number; total: number } }) => {
							if (!signal.aborted && matchesCount) setMatches(matchesCount);
						});
					},
				});
				if (!parts) return;
				const { viewer, eventBus, document } = parts;
				const find: Find = (text, previous) => eventBus.dispatch("find", { source: null, type: "again", query: text, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: previous, matchDiacritics: false });
				const goTo = ({ at, words }: FilePlace) => {
					const page = Math.min(Math.max(Number(at) || 1, 1), document.numPages);
					let goes = true, ended = false, unmark = () => {};
					// A page has its words once it is drawn, and gets them anew with another zoom.
					const mark = () => {
						const layer = pages.current?.querySelector(`.page[data-page-number="${page}"] .textLayer`);
						if (ended || !layer) return;
						const ranges = rangesOf(layer, words, null);
						unmark();
						unmark = markRanges(ranges);
						if (goes && ranges[0]) bringIntoView(ranges[0]);
						if (ranges[0]) goes = false;
					};
					const drawn = ({ pageNumber }: { pageNumber: number }) => { if (pageNumber === page) mark(); };
					eventBus.on("textlayerrendered", drawn);
					void pagesThere.then(() => {
						if (ended) return;
						viewer.scrollPageIntoView({ pageNumber: page });
						mark();
					});
					return () => {
						ended = true;
						eventBus.off("textlayerrendered", drawn);
						unmark();
					};
				};
				setControls({ viewer, goTo, find, endFind: () => eventBus.dispatch("findbarclose", { source: null }) });
			} catch {
				if (!signal.aborted) setFailedOn(bytes);
			}
		})();
		return () => {
			// Saved again while it is open, the file stays at the place it is read at.
			place.current = { top: view.scrollTop, still: view.isConnected ? pdfStill(view.parentElement) : null };
			closing.abort();
		};
	}, [bytes]);

	// Fit first, so every zoom is measured from the panel's width, as for the other kinds of file.
	useEffect(() => {
		if (!controls || zoomed.current === zoom) return;
		zoomed.current = zoom;
		zoomPdfPages(controls.viewer, scroller.current, zoom);
	}, [controls, zoom]);

	const opened = useShownPlace();
	useEffect(() => (controls && opened ? controls.goTo(opened.place) : undefined), [controls, opened]);

	const endFind = () => {
		flushSync(() => { setFinding(false); setQuery(""); setMatches(null); });
		controls?.endFind();
		opener.current?.focus();
	};

	if (shown.state === "failed") return <FileViewLine line={shown.line} />;
	if (bytes && failedOn === bytes) return <FileViewLine line={CANT_SHOW} />;
	return (
		<div className="file-pdf">
			{roomCouldNot && <p className="file-pdf-note" role="status">{ROOM_COULD_NOT}</p>}
			<div className="file-pdf-stage">
				{locked && <PasswordForm wrong={locked.wrong} forRoom={unlock !== undefined} onOpen={locked.open} />}
				<div ref={scroller} className="file-pdf-scroll" tabIndex={0} aria-label="Pages">
					<div ref={pages} className="pdfViewer" />
				</div>
				{/* In the corner across from the zoom, so that the pages have the room a bar would take. */}
				<div className={`file-pdf-find${finding ? " is-open" : ""}`} role="search" hidden={locked !== null}>
					{finding ? <>
						<input
							type="search"
							autoFocus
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
								if (event.key === "Escape") {
									event.stopPropagation();
									endFind();
									return;
								}
								// Enter finds the next match, Shift and Enter the one before.
								if (event.key !== "Enter" || !query.trim()) return;
								event.preventDefault();
								controls?.find(query, event.shiftKey);
							}}
						/>
						{matches && query.trim() && <span className="file-pdf-find-count" aria-live="polite">{matches.total > 0 ? t("{current} of {total}", { current: String(matches.current), total: String(matches.total) }) : "No matches"}</span>}
						{matches && matches.total > 1 && query.trim() && (
							<>
								<button type="button" aria-label="Previous match" title="Previous match (Shift+Enter)" onClick={() => controls?.find(query, true)}><ArrowUpIcon /></button>
								<button type="button" aria-label="Next match" title="Next match (Enter)" onClick={() => controls?.find(query, false)}><ArrowDownIcon /></button>
							</>
						)}
						<button type="button" aria-label="Close find" title="Close (Esc)" onClick={endFind}><CloseIcon size={14} /></button>
					</> : <button ref={opener} type="button" aria-label="Find in this document" title="Find in this document" disabled={!controls} onClick={() => setFinding(true)}><SearchIcon size={14} /></button>}
				</div>
			</div>
		</div>
	);
}

/** In the pages' place until the file opens. A wrong password keeps the field, emptied. */
function PasswordForm({ wrong, forRoom, onOpen }: { wrong: boolean; forRoom: boolean; onOpen: (password: string) => void }) {
	const [password, setPassword] = useState("");
	return (
		<form className="file-pdf-locked" onSubmit={(event) => {
			event.preventDefault();
			if (!password) return;
			onOpen(password);
			setPassword("");
		}}>
			<LockIcon size={20} />
			<h3>{LOCKED}</h3>
			<div className="file-pdf-locked-row">
				<input type="password" autoFocus autoComplete="off" aria-label="Password" placeholder="Password" value={password} aria-invalid={wrong || undefined} aria-describedby="file-pdf-locked-line" onChange={(event) => setPassword(event.target.value)} />
				<button className="rs-btn rs-btn-primary" type="submit" disabled={!password}>Open</button>
			</div>
			{wrong && !password && <p role="alert">{LOCKED_WRONG}</p>}
			{forRoom && <p id="file-pdf-locked-line">{LOCKED_LINE}</p>}
		</form>
	);
}
