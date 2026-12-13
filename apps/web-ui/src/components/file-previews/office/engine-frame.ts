// The page's end of an Office engine. Each engine runs as a worker inside a hidden frame of its own: the frame has an
// opaque origin, its own policy (WebAssembly allowed, no network at all) and no sign-in, so the engine and the file it
// reads can reach nothing. The page fetches everything the engine reads (its script, its WebAssembly and the fonts)
// from the app's own files and hands it over as bytes; the frame fetches nothing. What comes back over the port is
// data: layouts, text, links and painted bitmaps.
import { apiFetch } from "../../../api";
import frameUrl from "./engine-frame.html?url";
import documentWorkerUrl from "./document.worker.ts?worker&url";
import presentationWorkerUrl from "./presentation.worker.ts?worker&url";
import spreadsheetWorkerUrl from "./spreadsheet.worker.ts?worker&url";
import preparingWorkerUrl from "./officePreview.worker.ts?worker&url";
import docxWasmUrl from "@betteroffice-files/docx/dist/generated/edit/docx_edit_bg.wasm?url";
import pptxWasmUrl from "@betteroffice-files/pptx/dist/generated/pptx_wasm_bg.wasm?url";
import xlsxWasmUrl from "@betteroffice-files/xlsx/dist/generated/xlsx_wasm_bg.wasm?url";
import fontDecoderUrl from "@betteroffice-files/fonts/dist/decoder/fontpack.wasm?url";
import { LATIN_FONT_ASSET_URLS } from "@betteroffice/fonts-latin";

/** What runs in a frame: the zip check that bounds a file first, or one of the three engines. */
export type EngineKind = "prepare" | "docx" | "xlsx" | "pptx";

const fonts = () => [fontDecoderUrl, ...Object.values(LATIN_FONT_ASSET_URLS).map((url) => url().href)];

const ENGINE_FILES: Record<EngineKind, { script: string; files: () => string[] }> = {
	prepare: { script: preparingWorkerUrl, files: () => [] },
	docx: { script: documentWorkerUrl, files: () => [docxWasmUrl, ...fonts()] },
	xlsx: { script: spreadsheetWorkerUrl, files: () => [xlsxWasmUrl, ...fonts()] },
	pptx: { script: presentationWorkerUrl, files: () => [pptxWasmUrl, ...fonts()] },
};

/** How long a frame may take to load before the engine counts as stopped. */
const FRAME_LOAD_MS = 15_000;

async function bytesOf(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
	const response = await apiFetch(url, { signal });
	if (!response.ok) throw new Error(`An engine file could not be read: ${response.status}`);
	return response.arrayBuffer();
}

/** A message from the frame: it is ready for its engine, or its engine stopped. */
function frameSays(data: unknown): "ready" | "stopped" | undefined {
	const said = typeof data === "object" && data !== null ? (data as { engine?: unknown }).engine : undefined;
	return said === "ready" || said === "stopped" ? said : undefined;
}

/**
 * An engine in its sealed frame, shaped as the worker the viewers talk to: `postMessage` waits until the engine has
 * its port, replies arrive as `message` events, and an engine that stops, or a frame that never loads, fires `error`.
 * `terminate` removes the frame, which ends the worker and frees its memory.
 */
export class EngineFrame extends EventTarget {
	private readonly frame = document.createElement("iframe");
	private readonly channel = new MessageChannel();
	private readonly stop = new AbortController();
	private readonly queued: { message: unknown; transfer: Transferable[] }[] = [];
	private started = false;

	constructor(kind: EngineKind) {
		super();
		const { signal } = this.stop;
		this.frame.sandbox.value = "allow-scripts";
		this.frame.hidden = true;
		this.frame.title = "Office engine";
		this.frame.setAttribute("aria-hidden", "true");
		this.frame.tabIndex = -1;
		const engine = ENGINE_FILES[kind];
		const files = Promise.all([bytesOf(engine.script, signal), ...engine.files().map(async (url) => [new URL(url, location.href).pathname, await bytesOf(url, signal)] as const)]);
		const loaded = new Promise<void>((resolve, reject) => {
			const timer = setTimeout(() => reject(new Error("The engine's frame did not load")), FRAME_LOAD_MS);
			window.addEventListener(
				"message",
				(event) => {
					if (event.source !== this.frame.contentWindow) return;
					const said = frameSays(event.data);
					if (said === "ready") {
						clearTimeout(timer);
						resolve();
					} else if (said === "stopped") this.fail();
				},
				{ signal },
			);
			signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
		});
		this.channel.port1.addEventListener("message", (event) => this.dispatchEvent(new MessageEvent("message", { data: event.data })), { signal });
		this.channel.port1.addEventListener("messageerror", () => this.dispatchEvent(new Event("messageerror")), { signal });
		this.channel.port1.start();
		Promise.all([files, loaded])
			.then(([[script, ...named]]) => {
				if (signal.aborted) return;
				const buffers = named.map(([, bytes]) => bytes);
				this.frame.contentWindow?.postMessage({ script, files: Object.fromEntries(named), transfer: buffers }, "*", [this.channel.port2, script, ...buffers]);
				this.started = true;
				for (const { message, transfer } of this.queued.splice(0)) this.channel.port1.postMessage(message, transfer);
			})
			.catch(() => this.fail());
		this.frame.src = frameUrl;
		document.body.append(this.frame);
	}

	postMessage(message: unknown, transfer: Transferable[] = []) {
		if (this.stop.signal.aborted) return;
		if (this.started) this.channel.port1.postMessage(message, transfer);
		else this.queued.push({ message, transfer });
	}

	terminate() {
		if (this.stop.signal.aborted) return;
		this.stop.abort();
		this.channel.port1.close();
		this.frame.remove();
	}

	private fail() {
		if (this.stop.signal.aborted) return;
		this.dispatchEvent(new ErrorEvent("error"));
		this.terminate();
	}
}
