// The live line of a room's browser (GET …/browser/live): one answer that never
// ends, of parts that each start with a letter and a length. `V` is what the
// tab shows around the page, `P` the page's picture after its number. A line that breaks is
// begun again; a page nobody sees asks nothing.

import type { BrowserView } from "../../web-server/src/room-browser/room-browser";
import { apiFetch } from "./api";

const AGAIN_AFTER_MS = 1_000;
/** The server says something at least every ten seconds: longer silence is a dead line. */
const SILENCE_MS = 25_000;

/** A picture of the page with its number: a press says which one it was made on. */
export type PagePicture = Blob & { seq?: number };

export interface LiveBrowser {
	view(view: BrowserView): void;
	picture(jpeg: PagePicture): void;
	/** Whether the line stands. */
	connected(yes: boolean): void;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Follows a room's browser until the returned function is called. */
export function followRoomBrowser(base: string, to: LiveBrowser): () => void {
	let gone = false;
	let line: AbortController | null = null;
	// A tab in the background stops drawing on both ends; it starts again as it is looked at.
	const onVisibility = () => { if (document.hidden) line?.abort(); };
	document.addEventListener("visibilitychange", onVisibility);
	void (async () => {
		while (!gone) {
			if (document.hidden) {
				await pause(300);
				continue;
			}
			line = new AbortController();
			const { signal } = line;
			let silence = setTimeout(() => line?.abort(), SILENCE_MS);
			try {
				const answer = await apiFetch(`${base}/live`, { signal });
				if (!answer.ok || !answer.body) throw new Error("no line"); // not shown
				to.connected(true);
				const reader = answer.body.getReader();
				let held = new Uint8Array(0);
				for (;;) {
					const { done, value } = await reader.read();
					if (done || gone) break;
					clearTimeout(silence);
					silence = setTimeout(() => line?.abort(), SILENCE_MS);
					const joined = new Uint8Array(held.length + value.length);
					joined.set(held);
					joined.set(value, held.length);
					held = joined;
					while (held.length >= 5) {
						const length = new DataView(held.buffer, held.byteOffset + 1, 4).getUint32(0);
						if (held.length < 5 + length) break;
						const part = held.slice(5, 5 + length);
						if (held[0] === 86) to.view(JSON.parse(new TextDecoder().decode(part)) as BrowserView);
						else to.picture(Object.assign(new Blob([part.subarray(4)], { type: "image/jpeg" }), { seq: new DataView(part.buffer).getUint32(0) }));
						held = held.slice(5 + length);
					}
				}
			} catch {
				// Begun again below.
			} finally {
				clearTimeout(silence);
			}
			if (gone) return;
			if (!document.hidden) to.connected(false);
			await pause(AGAIN_AFTER_MS);
		}
	})();
	return () => {
		gone = true;
		document.removeEventListener("visibilitychange", onVisibility);
		line?.abort();
	};
}
