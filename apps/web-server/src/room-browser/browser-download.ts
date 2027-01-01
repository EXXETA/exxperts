import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * A browser for a computer that has neither Chrome nor Edge, downloaded when a person presses for it, and renewed from
 * then on: what `exxperts setup chromium` gets (get-browser.mjs). The desktop app has no such command, and on a Mac with
 * Safari alone its rooms had no browser at all.
 */

export type BrowserDownload = { state: "running"; percent: number } | { state: "failed"; said: string };

let now: BrowserDownload | null = null;
export const browserDownload = (): BrowserDownload | null => now;

// Only what the installer needs to find its folder and the network. Keys the app holds stay out. In the desktop app the
// program that runs it is the app itself, which would open its window a second time without ELECTRON_RUN_AS_NODE.
const PASSED_ON = /^(?:PATH|ELECTRON_RUN_AS_NODE|HOME|USER|TMPDIR|TEMP|TMP|XDG_CACHE_HOME|LOCALAPPDATA|APPDATA|USERPROFILE|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|HTTPS?_PROXY|NO_PROXY|ALL_PROXY|NODE_EXTRA_CA_CERTS|NODE_USE_SYSTEM_CA|PLAYWRIGHT_BROWSERS_PATH|EXXPERTS_TEST_BROWSER_SITE)$/i;
// One that says nothing for this long hangs.
const SILENT_LIMIT_MS = 120_000;

const FAILED = "The download didn't work. Check your connection and try again, or install Chrome or Edge.";

/** Starts it once; a second press while it runs changes nothing. */
export function downloadBrowser(): BrowserDownload | null {
	if (now?.state === "running") return now;
	now = { state: "running", percent: 0 };
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => PASSED_ON.test(name)));
	const child = spawn(process.execPath, [fileURLToPath(new URL("./get-browser.mjs", import.meta.url))], { env: { NODE_USE_SYSTEM_CA: "1", NODE_USE_ENV_PROXY: "1", ...env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
	let hangs: NodeJS.Timeout | undefined, said = "";
	const heard = (chunk: Buffer) => {
		clearTimeout(hangs);
		hangs = setTimeout(() => child.kill("SIGKILL"), SILENT_LIMIT_MS);
		const text = chunk.toString();
		said = (said + text).slice(-2_000);
		const percent = [...text.matchAll(/^(\d{1,3})% of /gm)].at(-1)?.[1];
		if (percent) now = { state: "running", percent: Math.min(99, Number(percent)) };
	};
	heard(Buffer.alloc(0));
	child.stdout.on("data", heard);
	child.stderr.on("data", heard);
	const ended = (worked: boolean) => {
		clearTimeout(hangs);
		if (now?.state !== "running") return;
		now = worked ? null : { state: "failed", said: FAILED };
		if (!worked) console.warn(`[room browser] the download failed: ${said.trim().split("\n").slice(0, 3).join(" ").slice(0, 400)}`);
	};
	child.once("error", (error) => { said = error.message; ended(false); });
	child.once("exit", (code) => ended(code === 0));
	return now;
}
