import { whenLate } from "../../../seen-time";
import { EngineFrame } from "./engine-frame";
import { OFFICE_PREVIEW_MAX_BYTES, type OfficeWorkerResult } from "./officePreviewProtocol";
import type { SlideMethods } from "./slide-protocol";
import { rasterize } from "./vector-pictures";
import { createWorkerClient } from "./worker-rpc";

// A deck's slides as pictures, drawn by the viewer's own engine out of sight for the room, which looks at the slides
// its script made.

/** How long one deck may take, its fonts and the engine included. */
const LONGEST_MS = 20_000;

/** The zip bounded, as before the viewer opens it. */
function bounded(bytes: ArrayBuffer, signal: AbortSignal): Promise<ArrayBuffer> {
	const worker = new EngineFrame("prepare");
	return new Promise<ArrayBuffer>((resolve, reject) => {
		const refuse = () => reject(new Error("the deck can't be drawn")); // not shown
		signal.addEventListener("abort", refuse, { once: true });
		worker.addEventListener("error", refuse);
		worker.addEventListener("message", (message) => {
			// SAFETY: the preparing engine posts only OfficeWorkerResult (officePreview.worker.ts).
			const { data } = message as MessageEvent<OfficeWorkerResult>;
			if (data.type === "error") refuse();
			else resolve(data.bytes);
		});
		worker.postMessage({ kind: "pptx", bytes }, [bytes]);
	}).finally(() => worker.terminate());
}

async function drawn(given: ArrayBuffer, width: number, most: number, signal: AbortSignal): Promise<{ pictures: (HTMLCanvasElement | null)[]; slides: number }> {
	if (given.byteLength > OFFICE_PREVIEW_MAX_BYTES) throw new Error("the deck is too big to draw"); // not shown
	const bytes = await bounded(given, signal);
	const worker = new EngineFrame("pptx"), engine = createWorkerClient<SlideMethods>(worker);
	const stopped = new Promise<never>((_, reject) => worker.addEventListener("error", () => reject(new Error("the slide engine stopped")))); // not shown
	const draw = async () => {
		const slides = await engine.call("open", { bytes }, { transfer: [bytes], signal });
		const pictures: (HTMLCanvasElement | null)[] = [];
		for (const [index, slide] of slides.slice(0, most).entries()) {
			const paint = () => engine.call("paint", { index, density: width / slide.width }, { signal });
			let painted = await paint();
			if (painted.kind === "painted" && painted.vectors.length > 0) {
				const bitmaps = await Promise.all(painted.vectors.map(rasterize));
				painted.bitmap.close();
				await engine.call("vectors", bitmaps, { transfer: bitmaps.flatMap(({ bitmap }) => (bitmap ? [bitmap] : [])), signal });
				painted = await paint();
			}
			if (painted.kind !== "painted") {
				pictures.push(null);
				continue;
			}
			const canvas = document.createElement("canvas");
			canvas.width = painted.bitmap.width;
			canvas.height = painted.bitmap.height;
			canvas.getContext("2d")!.drawImage(painted.bitmap, 0, 0);
			painted.bitmap.close();
			pictures.push(canvas);
		}
		return { pictures, slides: slides.length };
	};
	try {
		return await Promise.race([draw(), stopped]);
	} finally {
		engine.close();
	}
}

// One deck at a time: each takes an engine, and two rooms may ask together.
let turn: Promise<unknown> = Promise.resolve();

/** The first `most` slides at this width in pixels, null for one the engine can't draw, and how many the deck has. Throws for a deck that can't be drawn. */
export function slidePictures(bytes: ArrayBuffer, width: number, most: number): ReturnType<typeof drawn> {
	const mine = turn.then(async () => {
		const stop = new AbortController(), inTime = whenLate(LONGEST_MS, () => stop.abort());
		try {
			return await drawn(bytes, width, most, stop.signal);
		} finally {
			inTime();
		}
	});
	turn = mine.catch(() => undefined);
	return mine;
}
