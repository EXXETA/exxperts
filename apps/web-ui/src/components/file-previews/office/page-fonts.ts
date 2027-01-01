import { apiFetch } from "../../../api";
import type { FontAsked, FontGiven } from "./computer-font";

/** The page's answer to an engine in its sealed frame that asks for a font of the person's computer (computer-font.ts): the page alone decides where it is asked. */

/** How long a font of the computer may take before the file is drawn with the app's own. */
const FONT_MS = 6_000;
/** The most faces one open file may ask for: a deck with more families than this is not read any better for it. */
const MOST_FONTS = 120;

export class PageFonts {
	private asked = 0;

	constructor(private readonly port: MessagePort, private readonly stop: AbortSignal) {}

	/** Hands over a font of the person's computer. Without one, or without an answer in time, the engine goes on with the app's own. */
	async give({ font, family, bold, italic }: FontAsked): Promise<void> {
		const query = new URLSearchParams({ family, bold: bold ? "1" : "0", italic: italic ? "1" : "0" });
		const late = new AbortController();
		const timer = setTimeout(() => late.abort(), FONT_MS);
		this.stop.addEventListener("abort", () => late.abort(), { once: true, signal: late.signal });
		const bytes =
			++this.asked > MOST_FONTS
				? undefined
				: await apiFetch(`/api/computer-fonts/face?${query}`, { signal: late.signal })
						.then((response) => (response.status === 200 ? response.arrayBuffer() : undefined))
						.catch(() => undefined);
		clearTimeout(timer);
		if (this.stop.aborted) return;
		this.port.postMessage({ given: font, bytes } satisfies FontGiven, bytes ? [bytes] : []);
	}
}
