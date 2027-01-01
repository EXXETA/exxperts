import { useEffect, useState } from "react";
import { apiFetch } from "../../api";
import { fetchRemoteClientContext, mayBeOnSharedServer, useRemoteClientContext } from "../../remote-client-context";
import { CANT_SHOW, failedLine } from "./file-view-words";

/** A file being drawn: still coming, drawn from its data, or one line saying why not. */
export type Shown<T> = { state: "loading" } | { state: "shown"; data: T } | { state: "failed"; line: string };

/** The headers a file's route asks of the page: a folder file's routes take the app's own page at the computer only. */
export type FileHeaders = Readonly<Record<string, string>>;

/** Between two asks when the server gives no version to wait with, or can't be reached. */
const ASK_AGAIN_MS = 3000;

/** Resolves once the page is the one on screen: a page behind another asks for nothing. */
const onScreen = () => new Promise<void>((resolve) => {
	const look = () => {
		if (document.visibilityState !== "visible") return;
		document.removeEventListener("visibilitychange", look);
		resolve();
	};
	document.addEventListener("visibilitychange", look);
	look();
});

/**
 * Reads what the panel draws from `url` once per `key`, through apiFetch, and
 * holds it only while the file is open: nothing is kept anywhere else. A
 * newer key, or closing the file, cancels the older request, so the server
 * stops the work for a file nobody is looking at. While the file is open the
 * server says when it was saved again (shown-file-changed.ts), and the new one
 * is drawn; one that can't be read leaves the file as it shows. `first` is what
 * the page knows the file to hold already: it shows from the start.
 */
export function useShownFile<T>(url: string, key: string, read: (response: Response) => Promise<T>, headers?: FileHeaders, first?: T): Shown<T> {
	const from: Shown<T> = first === undefined ? { state: "loading" } : { state: "shown", data: first };
	const [shown, setShown] = useState<{ key: string; value: Shown<T> }>({ key, value: from });
	useEffect(() => {
		const request = new AbortController();
		const { signal } = request;
		setShown({ key, value: from });
		void (async () => {
			let version: string | null = null;
			try {
				const response = await apiFetch(url, { headers, signal });
				version = response.headers.get("etag");
				const value: Shown<T> = response.ok ? { state: "shown", data: await read(response) } : { state: "failed", line: failedLine(response.status) };
				if (!signal.aborted) setShown({ key, value });
			} catch {
				if (!signal.aborted) setShown({ key, value: { state: "failed", line: CANT_SHOW } });
			}
			while (version && !signal.aborted) {
				await onScreen();
				try {
					const response: Response = await apiFetch(url, { headers: { ...headers, "If-None-Match": version, Prefer: "wait" }, signal });
					const next = response.headers.get("etag");
					if (response.ok) {
						const data = await read(response);
						if (!signal.aborted) setShown({ key, value: { state: "shown", data } });
					}
					if (next) version = next;
					else await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
				} catch {
					if (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
				}
			}
		})();
		return () => request.abort();
		// `read` and `headers` are fixed for a file, so the key alone says when to read again.
	}, [url, key]);
	return shown.key === key ? shown.value : { state: "loading" };
}

/** The view route for a chat file: a Word, Excel or PowerPoint file's own bytes, once the server's checks pass them. */
export function fileViewUrl(roomId: string, name: string): string {
	return `/api/persistent-agents/${encodeURIComponent(roomId)}/files/${encodeURIComponent(name)}/view`;
}

/** Where a place an answer rests on stands in a chat file now, beside its view route. */
export const filePlaceUrl = (viewUrl: string) => viewUrl.replace(/\/view$/, "/place");

/** One line in place of a file the panel can't draw. */
export function FileViewLine({ line }: { line: string }) {
	return <div className="artifact-viewer-error" role="alert">{line}</div>;
}

/**
 * Whether this page may be on a shared server, once its first ask of where it
 * runs has ended: null until then. A shared server shows every file as it did
 * before these views, and so does a page whose first ask was never answered,
 * since it can't rule one out; a later answer, on the page's next focus, draws
 * the views in a panel already open.
 */
let answered = false;
export function useSharedServer(): boolean | null {
	// Read for the redraw it brings when a later ask answers; the answer itself is mayBeOnSharedServer's.
	useRemoteClientContext();
	// A page asks once: what is drawn later knows it from its first picture on.
	const [asked, setAsked] = useState(answered);
	useEffect(() => {
		let alive = true;
		void fetchRemoteClientContext().then(() => {
			answered = true;
			if (alive) setAsked(true);
		});
		return () => {
			alive = false;
		};
	}, []);
	return asked ? mayBeOnSharedServer() : null;
}
