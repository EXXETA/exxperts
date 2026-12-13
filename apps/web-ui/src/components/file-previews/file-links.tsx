import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useEscapeKey } from "../use-escape-key";
import { LINK_QUESTION, LINK_REFUSED } from "./file-view-words";

/**
 * The one rule for a link inside a chat file shown in the side panel: its
 * address shows first, and it opens only on the person's click, by the
 * system, and only a web or mail address that is not the app's own. A
 * relative address, any other scheme and the app's own pages never open.
 */
export function linkThatOpens(address: string, appOrigin: string = window.location.origin): URL | null {
	let url: URL;
	try {
		url = new URL(address);
	} catch {
		return null;
	}
	if (url.protocol === "mailto:") return url;
	if (url.protocol !== "http:" && url.protocol !== "https:") return null;
	const app = new URL(appOrigin);
	if (url.origin === app.origin) return null;
	// The app answers on every loopback name for its port: one of them is the app's own page too.
	if (isLoopback(url.hostname) && isLoopback(app.hostname) && portOf(url) === portOf(app)) return null;
	return url;
}

const isLoopback = (host: string) => host === "localhost" || host === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(host);
const portOf = (url: URL) => url.port || (url.protocol === "https:" ? "443" : "80");

/**
 * A file's links held to the rule: `ask` shows an address and waits for the
 * person; `guard` catches a click on any link drawn inside, so no link a
 * file holds navigates by itself. A "#" link stays in the file.
 */
export function useFileLinks(fileKey: string): { ask: (address: string) => void; guard: { onClickCapture: (event: MouseEvent) => void; onAuxClickCapture: (event: MouseEvent) => void }; dialog: ReactNode } {
	const [address, setAddress] = useState<string | null>(null);
	const ask = useCallback((next: string) => setAddress(next), []);
	// Another file in the same panel drops the last file's question.
	useEffect(() => setAddress(null), [fileKey]);
	const onLink = useCallback((event: MouseEvent) => {
		const anchor = (event.target as Element | null)?.closest?.("a[href]");
		if (!anchor) return;
		const href = anchor.getAttribute("href") ?? "";
		if (href.startsWith("#")) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.type === "click") setAddress(href);
	}, []);
	const dialog = address === null ? null : <LinkQuestion address={address} onDone={() => setAddress(null)} />;
	return { ask, guard: { onClickCapture: onLink, onAuxClickCapture: onLink }, dialog };
}

function LinkQuestion({ address, onDone }: { address: string; onDone: () => void }) {
	const opens = linkThatOpens(address);
	const firstButton = useRef<HTMLButtonElement>(null);
	// The top layer takes Escape, so it answers the question and leaves the file open behind it.
	useEscapeKey(onDone);
	useEffect(() => {
		// Focus comes back to where it was when the question goes.
		const before = document.activeElement as HTMLElement | null;
		firstButton.current?.focus();
		return () => before?.focus?.();
	}, []);
	const open = () => {
		if (opens) window.open(opens.href, "_blank", "noopener,noreferrer");
		onDone();
	};
	return (
		<div className="file-link-question" role="dialog" aria-modal="true" aria-label={opens ? LINK_QUESTION : LINK_REFUSED}>
			<div className="file-link-question-card">
				<div className="file-link-question-title">{opens ? LINK_QUESTION : LINK_REFUSED}</div>
				{/* The address that opens, as the browser reads it: a lookalike name shows in the form it really has. */}
				<code className="file-link-question-address">{opens ? opens.href : address}</code>
				<div className="file-link-question-actions">
					{opens ? (
						<>
							<button ref={firstButton} type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={open}>Open</button>
							<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" onClick={onDone}>Cancel</button>
						</>
					) : (
						<button ref={firstButton} type="button" className="rs-btn rs-btn-quiet rs-btn-sm" onClick={onDone}>Close</button>
					)}
				</div>
			</div>
		</div>
	);
}
