import { useEffect, useState } from "react";
import { apiFetch } from "../api";
import { type FileAct, FileActs } from "./file-acts";
import type { PeekSource } from "./file-peek";
import { whenForgotten } from "./kept-state";

/* A PICTURE A COMMAND MADE, a chart say, under the answer that hands it over: it is what was asked for, so it stands there as
   a picture, as one made by a picture AI does (made-pictures.tsx). A press opens it beside the chat. Its height is the same
   for all and known before it is read (43-made-pictures.css), so nothing under it moves. */

/** The last few as they were read, by file and save: the chat drawn again, as when a room takes the place of its frame, has them at once. */
const kept = new Map<string, HTMLImageElement>();
const KEPT = 12;
const OUT_AFTER_MS = 10_000;
whenForgotten(() => { for (const { src } of kept.values()) URL.revokeObjectURL(src); kept.clear(); });
function keep(key: string, url: string): void {
	// Held as a picture, not as an address alone: then it is drawn in the same moment, not in the next.
	const picture = new Image();
	picture.src = url;
	kept.set(key, picture);
	if (kept.size <= KEPT) return;
	const [oldest, was] = kept.entries().next().value!;
	kept.delete(oldest);
	// It may be on its way to the screen just now, among many.
	window.setTimeout(() => URL.revokeObjectURL(was.src), OUT_AFTER_MS);
}

/** `source`: none while the file is looked for. `onUnseen`: it can't be drawn, and gets its card. */
export function PictureMade({ source, open, acts, onUnseen }: { source?: PeekSource; open?: () => void; acts: readonly FileAct[]; onUnseen: () => void }) {
	const key = source ? `${source.url}#${source.save}` : "";
	const [src, setSrc] = useState(() => kept.get(key)?.src ?? ""), [drawn, setDrawn] = useState(src !== "");
	useEffect(() => {
		if (!source) return;
		const known = kept.get(key)?.src;
		if (known) return setSrc(known);
		let left = false;
		// A file of the person's folder is given only to a request that says it comes from the app, which a picture's own can't.
		apiFetch(source.url, source.headers ? { headers: source.headers } : undefined)
			.then((response) => (response.ok ? response.blob() : Promise.reject(new Error(String(response.status)))))
			.then((bytes) => {
				if (left) return;
				const url = URL.createObjectURL(bytes);
				keep(key, url);
				setSrc(url);
			})
			.catch(() => { if (!left) onUnseen(); });
		return () => { left = true; };
		// The key names the file and its save, which is all that is read here.
	}, [key]);
	const name = source?.name ?? "";
	return (
		<span className="image-actions-host made-picture-held">
			<button type="button" className={`made-picture is-from-folder${drawn ? "" : " is-coming"}`} title={open ? `Open ${name}` : undefined} disabled={!open} onClick={open}>
				{src && <img src={src} alt={name} decoding="sync" onLoad={() => setDrawn(true)} onError={onUnseen} />}
			</button>
			{drawn && <span className="image-actions"><FileActs acts={acts} name={name} /></span>}
		</span>
	);
}
