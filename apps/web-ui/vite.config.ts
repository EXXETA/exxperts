import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error -- a build script, without type declarations
import { pageLicences } from "../../scripts/page-licences.mjs";
import { preloadMain, words } from "./vite-words";

// The app version shown in the UI comes from the root package.json, so a
// release bump propagates without touching component code.
const rootPackage = JSON.parse(readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8"));

// The Office engines run as workers started from bytes inside a sealed frame (file-previews/office/engine-frame.ts),
// so each is one file, and whatever they would fetch resolves against an address that does not exist: the frame
// hands those files over as bytes. ENGINE_ORIGIN in file-previews/office/engine-port.ts is the same address.
const OFFICE_ENGINE_BASE = "https://office-engine.invalid/assets/engine.js";
const officeFolder = fileURLToPath(new URL("./src/components/file-previews/office/", import.meta.url));

/**
 * Whether a build's inputs are all Office engine workers, from `folder`, the engines' own folder on this computer.
 * Vite names an input with forward slashes, and Windows writes the folder with backslashes, so both are compared in one spelling.
 */
export function buildsOfficeEngine(inputs: string[], folder = officeFolder): boolean {
	const slashed = (file: string) => file.replaceAll("\\", "/");
	return inputs.length > 0 && inputs.every((input) => slashed(input).startsWith(slashed(folder)));
}

/** `folder`: where the engines' sources are, as this system writes it. */
export function officeEngineBase(folder = officeFolder): Plugin {
	let engine = false;
	return {
		name: "office-engine-base",
		options(options) {
			engine = buildsOfficeEngine(typeof options.input === "string" ? [options.input] : Object.values(options.input ?? {}), folder);
			return null;
		},
		resolveImportMeta(property) {
			return engine && property === "url" ? JSON.stringify(OFFICE_ENGINE_BASE) : null;
		},
	};
}

// The engine packages bring more WebAssembly and workers than the panel runs: their editing, querying and lean builds,
// and session workers of their own. The page hands each engine only the files engine-frame.ts names, so a WebAssembly
// file no page chunk names, or a worker script nothing names, can never run, and is left out of the build.
function dropUnhandedEngineFiles(): Plugin {
	return {
		name: "office-engine-files",
		apply: "build",
		generateBundle(_options, bundle) {
			const text = (file: (typeof bundle)[string]) => (file.type === "chunk" ? file.code : typeof file.source === "string" ? file.source : "");
			const named = (fileName: string, by: (typeof bundle)[string][]) => by.some((file) => file.fileName !== fileName && text(file).includes(fileName.slice(fileName.lastIndexOf("/") + 1)));
			const chunks = Object.values(bundle).filter((file) => file.type === "chunk");
			for (const file of Object.values(bundle)) {
				if (file.type === "asset" && file.fileName.endsWith(".wasm") && !named(file.fileName, chunks)) delete bundle[file.fileName];
			}
			for (let dropped = true; dropped; ) {
				dropped = false;
				for (const file of Object.values(bundle)) {
					if (file.type === "asset" && file.fileName.endsWith(".js") && !named(file.fileName, Object.values(bundle))) {
						delete bundle[file.fileName];
						dropped = true;
					}
				}
			}
		},
	};
}

// A web page's frame (file-previews/page-frame.html) runs the file's own scripts, and the Office engine's frame
// (file-previews/office/engine-frame.html) runs the script its parent hands it, each only on the terms the app's server
// sends with it (static-files.ts). This development and preview server has no such terms, so it sends both shut: no
// script runs in them, and a web page or an Office file opened here shows nothing rather than run unsealed. The name is
// read as the server reads it, its codes undone and in any case, since the disk may not mind case; an address that
// can't be read is sent shut too.
const SHUT_FRAMES = /(page|engine)-frame/;
function frameShut(url: string): boolean {
	let name = url.split("?")[0]!;
	try {
		for (let undone = decodeURIComponent(name); undone !== name; undone = decodeURIComponent(name)) name = undone;
	} catch {
		return true;
	}
	return SHUT_FRAMES.test(name.toLowerCase());
}
function framesShut(): Plugin {
	// Returns nothing: a function returned here would be taken as a step to run after Vite's own.
	const shut = (server: { middlewares: { use: (handle: (req: { url?: string }, res: { setHeader: (name: string, value: string) => void }, next: () => void) => void) => unknown } }): void => {
		server.middlewares.use((req, res, next) => {
			if (frameShut(req.url ?? "")) res.setHeader("content-security-policy", "sandbox; default-src 'none'");
			next();
		});
	};
	return { name: "frames-shut", configureServer: shut, configurePreviewServer: shut };
}

const licences = pageLicences();

export default defineConfig({
	plugins: [react(), words(), preloadMain(), dropUnhandedEngineFiles(), framesShut(), licences.inPage],
	resolve: {
		// The engines' WebAssembly and font decoder, which their packages don't export, for the page to hand over.
		alias: { "@betteroffice-files": fileURLToPath(new URL("../../node_modules/@betteroffice", import.meta.url)) },
	},
	worker: {
		format: "iife",
		plugins: () => [officeEngineBase(), licences.inWorker()],
		rollupOptions: { output: { inlineDynamicImports: true } },
	},
	define: {
		__APP_VERSION__: JSON.stringify(rootPackage.version ?? "unknown"),
	},
	build: {
		// Fonts stay files: the page's security header loads fonts only from
		// its own origin, so a small font inlined as data: would be refused. So
		// does the microphone's audio worklet, which the page loads by address
		// under the same header's script rule.
		assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$|(pcm-worklet|echo-gate|echo-canceller)\.js$/i.test(file) ? false : undefined),
		rollupOptions: {
			input: {
				app: fileURLToPath(new URL("./index.html", import.meta.url)),
				// The desktop app's small window for a question (src/desktop/ask-page.tsx).
				ask: fileURLToPath(new URL("./ask.html", import.meta.url)),
			},
		},
	},
	server: {
		port: 5173,
		proxy: {
			"/ws": { target: "ws://localhost:8787", ws: true },
			"/healthz": "http://localhost:8787",
			"/api": "http://localhost:8787",
			"/pdf-tools": "http://localhost:8787",
			// The auth cookie exchange must reach the server through the dev
			// origin so the cookie lands on localhost:5173.
			"/auth": "http://localhost:8787",
		},
	},
});
