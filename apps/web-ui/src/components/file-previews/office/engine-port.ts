// The engine's end of its sealed frame. The worker starts from bytes, at no address of its own, so its bundle resolves
// the files it would fetch (its WebAssembly, the fonts and their decoder) against ENGINE_ORIGIN, an address that does
// not exist (vite.config.ts sets it). Those files arrive as bytes with the port the page talks on, and the worker's
// `fetch` answers from them alone: any other address fails here, and the frame's policy refuses every connection anyway.
import { askFontsOn } from "./computer-font";

/** The made-up origin the engine bundles resolve their own files against; vite.config.ts uses the same. */
export const ENGINE_ORIGIN = "https://office-engine.invalid";

type Handover = { readonly files: Readonly<Record<string, ArrayBuffer>>; readonly port: MessagePort };

function isHandover(data: unknown): data is Handover {
	if (typeof data !== "object" || data === null) return false;
	const { files, port } = data as Partial<Handover>;
	return port instanceof MessagePort && typeof files === "object" && files !== null && Object.values(files).every((bytes) => bytes instanceof ArrayBuffer);
}

function contentType(path: string): string {
	return path.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
}

/** Waits for the frame's handover, serves its files to the engine's own fetches, and gives the port to the page. */
export function enginePort(): Promise<MessagePort> {
	return new Promise((resolve) => {
		self.addEventListener("message", function take(event: MessageEvent<unknown>) {
			if (!isHandover(event.data)) return;
			self.removeEventListener("message", take);
			const files = new Map(Object.entries(event.data.files));
			globalThis.fetch = async (input: RequestInfo | URL) => {
				const url = new URL(input instanceof Request ? input.url : String(input));
				const bytes = url.origin === ENGINE_ORIGIN ? files.get(url.pathname) : undefined;
				if (!bytes) throw new TypeError(`The engine has no file at ${url.pathname}`);
				return new Response(bytes, { headers: { "content-type": contentType(url.pathname) } });
			};
			askFontsOn(event.data.port);
			resolve(event.data.port);
		});
	});
}
