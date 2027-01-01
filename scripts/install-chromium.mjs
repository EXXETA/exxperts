// The Chromium that the checks of the pages run in, the one Playwright was tested with, fetched after `npm install`. The app
// itself never uses it: rooms have Chrome or Edge, or the browser that `exxperts setup chromium` gets.
//
// NON-FATAL on purpose: where the download can't run (offline, a company's proxy, `--ignore-scripts`, no Playwright), the
// install goes on.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { existsSync } from "node:fs";

function skip(reason) {
	console.warn(`[exxperts] ${reason} The checks of the pages are left out until: npx playwright install chromium`);
	process.exit(0);
}

// `npm install --ignore-scripts`, CI, or anyone who just wants a fast install can opt out.
if (process.env.EXXETA_SKIP_BROWSER_INSTALL === "1") {
	console.log("[exxperts] EXXETA_SKIP_BROWSER_INSTALL=1 — skipping Chromium download.");
	process.exit(0);
}

// Resolve Playwright's CLI by file path rather than relying on `playwright` being on PATH
// (it is only on PATH during npm lifecycle scripts, not when this file is run directly).
const require = createRequire(import.meta.url);
let cli;
for (const pkg of ["playwright", "playwright-core"]) {
	try {
		const candidate = join(dirname(require.resolve(`${pkg}/package.json`)), "cli.js");
		if (existsSync(candidate)) { cli = candidate; break; }
	} catch { /* not installed under this name — try the next */ }
}
if (!cli) skip("Playwright is not installed, so Chromium can't be fetched.");

console.log("[exxperts] Fetching the Chromium for the checks of the pages (one-time, ~150 MB)…");
const result = spawnSync(process.execPath, [cli, "install", "chromium"], { stdio: "inherit" });

if (result.error || result.status !== 0) {
	skip("Could not download Chromium right now, and that's OK.");
}

process.exit(0);
