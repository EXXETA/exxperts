// Downloads the browser the app has of its own, for a computer without Chrome or Edge: the newest stable Chrome for
// Testing, from Google. Playwright's own Chromium stays at the version that Playwright was tested with, months behind,
// and rooms open strangers' pages in it.
//
// Run by `exxperts setup chromium` and by the Download button (browser-download.ts), as a process of its own that reads
// the computer's proxy. Plain .mjs, so that a bare node runs it the same in a checkout and in the shipped app.
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const playwright = path.dirname(createRequire(require.resolve("playwright/package.json")).resolve("playwright-core/package.json"));
/** Beside Playwright's browsers, which it tidies up by their names: this one it leaves alone. engine.ts reads the list. */
const folder = path.join(require(path.join(playwright, "lib", "coreBundle.js")).registry.registryDirectory, "exxperts");
const list = path.join(folder, "programs.json");

const SYSTEM = { "darwin-arm64": "mac-arm64", "darwin-x64": "mac-x64", "linux-x64": "linux64", "linux-arm64": "linux-arm64", "win32-x64": "win64", "win32-arm64": "win64" }[`${process.platform}-${process.arch}`];
const PROGRAM = { darwin: "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing", win32: "chrome.exe" }[process.platform] ?? "chrome";
const standIn = process.env.EXXPERTS_TEST_BROWSER_SITE;
const VERSIONS = standIn ? `${standIn}/versions.json` : "https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions.json";
const FILES = standIn ?? "https://storage.googleapis.com/chrome-for-testing-public";
const ANSWER_LIMIT_MS = 30_000;

const ask = async (address, method) => {
	const answer = await fetch(address, { method, signal: AbortSignal.timeout(ANSWER_LIMIT_MS) });
	if (!answer.ok) throw new Error(`${address} answered ${answer.status}`);
	return answer;
};

/** Playwright's own downloader: it checks the size, and unpacks with the links and rights a Mac app needs. */
const download = (url, zipPath, browserDirectory, executablePath) => new Promise((resolve, reject) => {
	const child = fork(path.join(playwright, "lib", "entry", "oopBrowserDownload.js"));
	let shown = -1;
	child.on("message", ({ method, params }) => {
		const percent = method === "progress" ? Math.floor((params.done / params.total) * 100) : -1;
		if (percent > shown) console.log(`${(shown = percent)}% of ${Math.round(params.total / 1e6)} MB`);
	});
	child.once("error", reject);
	child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error("the download broke off"))));
	child.send({ method: "download", params: { title: "browser", browserDirectory, url, zipPath, executablePath, socketTimeout: ANSWER_LIMIT_MS, userAgent: "exxperts" } });
});

async function get() {
	if (!SYSTEM) throw new Error("there is no Chrome for Testing for this computer");
	const version = String((await (await ask(VERSIONS)).json()).channels?.Stable?.version);
	// It becomes a folder's name and a part of an address.
	if (!/^\d+(\.\d+){3}$/.test(version)) throw new Error("the list of versions couldn't be read");
	const mine = path.join(folder, version), program = path.join(mine, `chrome-${SYSTEM}`, PROGRAM);
	let before = [];
	try { before = JSON.parse(fs.readFileSync(list, "utf-8")).filter((each) => fs.existsSync(each)); } catch { /* the first one */ }
	if (!before.includes(program)) {
		const address = `${FILES}/${version}/${SYSTEM}/chrome-${SYSTEM}.zip`;
		const sum = /md5=([\w+/]{22}==)/.exec((await ask(address, "HEAD")).headers.get("x-goog-hash") ?? "")?.[1];
		const place = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-browser-")), zip = path.join(place, "browser.zip");
		try {
			await download(address, zip, mine, program);
			if (!sum || createHash("md5").update(fs.readFileSync(zip)).digest("base64") !== sum) throw new Error("the file isn't the one Google names");
		} catch (error) {
			fs.rmSync(mine, { recursive: true, force: true });
			throw error;
		} finally {
			fs.rmSync(place, { recursive: true, force: true });
		}
	}
	// The one before stays: it may be running, and it is there if the new one doesn't start.
	const kept = [program, ...before.filter((each) => each !== program)].slice(0, 2);
	fs.writeFileSync(`${list}.new`, JSON.stringify(kept));
	fs.renameSync(`${list}.new`, list);
	for (const each of fs.readdirSync(folder, { withFileTypes: true })) {
		if (each.isDirectory() && !kept.some((one) => one.startsWith(path.join(folder, each.name) + path.sep))) fs.rmSync(path.join(folder, each.name), { recursive: true, force: true });
	}
	console.log(`The browser for exxperts is there: Chrome for Testing ${version}.`);
}

fs.mkdirSync(folder, { recursive: true });
get().catch((error) => {
	console.error(`The browser couldn't be downloaded: ${error.cause?.message ?? error.message}. Check your connection, or install Chrome or Edge.`);
	process.exitCode = 1;
});
