// The thread that turns web pages into words (page-reader.ts). A bundle of its own beside the server (BUNDLE_ASSETS in
// scripts/bundle-server.mjs).
import { parentPort } from "node:worker_threads";

import { extractReadable } from "./page-words.ts";

parentPort.on("message", ({ html, url }) => {
	try {
		parentPort.postMessage({ page: extractReadable(html, url) });
	} catch (error) {
		parentPort.postMessage({ failed: String(error?.message ?? error) });
	}
});
parentPort.postMessage({ ready: true });
