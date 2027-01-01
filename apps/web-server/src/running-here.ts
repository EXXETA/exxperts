import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { PORT } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";

/**
 * Notes where this server answers, its process and which folder it works on, for a second one that is about to start on
 * the same folder (runningOn in bin/lib/sign-in-link.cjs). It is no lock: that one asks here, and starts where nobody answers.
 */
export function noteRunningHere(): void {
	if (isSharedServer()) return;
	const file = productAppStatePath("running.json");
	try {
		writeFileAtomic(file, `${JSON.stringify({ port: PORT, pid: process.pid, folder: fs.realpathSync.native(path.dirname(file)) })}\n`, { mode: 0o600 });
	} catch { /* a second one starts then, as before */ }
}
