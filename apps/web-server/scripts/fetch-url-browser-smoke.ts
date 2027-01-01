// A page that writes its text only while a browser shows it is read with the Chrome or Edge on the computer, before any
// browser the app has downloaded, and where there is none at all the room is told why words are missing.
//
// Run: node scripts/run-smokes.mjs fetch-url-browser
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
process.env.EXXPERTS_TEST_RENDER_LIMIT_MS = "12000";
delete process.env.EXXETA_FETCH_URL_BROWSER;
delete process.env.EXXPERTS_ROOM_BROWSER;
// The app has downloaded no browser, whatever lies on this computer.
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(os.tmpdir(), "exxperts-no-browsers-here");

const HOURS = "The pool is open from 9 to 21, and on Sundays from 10 to 18. ".repeat(8);
const byScript = (script: string) => `<!doctype html><html><head><title>Hours</title></head><body><div id="root"></div><script>${script}</script></body></html>`;
/** A notice over the page, with these buttons, that tells what was pressed. */
const notice = (buttons: readonly string[], after: number, then: string) => `setTimeout(() => { const box = document.createElement("div"); box.style = "position:fixed;bottom:0;padding:20px;background:#fff"; box.innerHTML = "<p>We use cookies for analytics and advertising. Privacy.</p>${buttons.map((name) => `<button>${name}</button>`).join("")}"; document.body.append(box); for (const button of box.querySelectorAll("button")) button.onclick = () => { const said = encodeURIComponent(button.textContent); box.remove(); ${then} }; }, ${after});`;
const asked: string[] = [];
const sockets: string[] = [];
let port = 0;
const site = http.createServer((request, response) => {
	asked.push(`${request.headers.host!.split(":")[0]}${request.url}`);
	// From here on this computer is closed to the page, as it is to every page outside this check.
	if (request.url === "/close") delete process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE;
	response.setHeader("content-type", "text/html");
	response.setHeader("access-control-allow-origin", "*");
	response.end(
		request.url === "/away" ? byScript(`location.href = "http://localhost:${port}/elsewhere"`)
		: request.url === "/reaches" ? byScript(`fetch("http://localhost:${port}/inside").then((r) => r.text(), () => "").then((t) => { root.innerHTML = "<p>${HOURS}" + (t ? "got it" : "kept out") + "</p>"; })`)
		: request.url === "/socket" ? byScript(`const dial = (s) => new Promise((done) => { const w = new WebSocket(s); w.onopen = () => done("got through"); w.onerror = () => done("kept out"); });
			fetch("/close").then(() => dial("ws://127.0.0.1:${port}/router")).then((page) => { const worker = new Worker(URL.createObjectURL(new Blob(['const w = new WebSocket("ws://127.0.0.1:${port}/worker"); w.onopen = () => postMessage("got through"); w.onerror = () => postMessage("kept out");']))); worker.onmessage = (e) => { root.innerHTML = "<p>${HOURS}page " + page + ", worker " + e.data + "</p>"; }; })`)
		: request.url === "/notice" ? byScript(notice(["Accept all", "Reject all"], 0, `fetch("/said?" + said).then(() => { root.innerHTML = "<p>${HOURS}</p>"; });`))
		: request.url === "/late-notice" ? byScript(notice(["Alle akzeptieren", "Nur notwendige Cookies"], 1500, `fetch("/said?" + said).then(() => { root.innerHTML = "<p>${HOURS}</p>"; });`))
		: request.url === "/only-yes" ? byScript(`root.innerHTML = "<p>${HOURS}</p>";${notice(["Accept all", "Settings"], 0, `fetch("/said?" + said);`)}`)
		: request.url === "/wall" ? byScript(notice(["Accept all", "Settings"], 0, `fetch("/said?" + said).then(() => { root.innerHTML = "<p>${HOURS}</p>"; });`))
		: request.url === "/busy" ? byScript(`setTimeout(() => { for (;;); }, 300)`)
		: byScript(`root.innerHTML = "<h1>Hours</h1><p>${HOURS}</p>"`),
	);
});
site.on("upgrade", (request, socket) => {
	sockets.push(request.url!);
	socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
port = (site.address() as AddressInfo).port;
const started: Array<string | undefined> = [];
// Today's Chrome keeps a page from the person's network by itself. An older one doesn't, and the guard must hold without it.
const { chromium } = await import("playwright");
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options) => {
	started.push(options?.executablePath);
	return launch({ ...options, args: [...(options?.args ?? []), "--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets"] });
};
const { default: factory } = await import("../../../pi-package/extensions/fetch_url/index.js");
const { roomBrowserRunsHere } = await import("../src/room-browser/engine.js");
let tool: any;
factory({ registerTool: (given: any) => { tool = given; } } as any);
const readUntil = async (name: string, signal: AbortSignal | undefined, atMost: number): Promise<string> => {
	let late: ReturnType<typeof setTimeout> | undefined;
	const text = await Promise.race([tool.execute("t", { url: `http://127.0.0.1:${port}${name}` }, signal).then((result: any) => result.content[0].text, (error: Error) => `threw ${error.message}`), new Promise<string>((done) => { late = setTimeout(() => done("never came back"), atMost); })]);
	clearTimeout(late);
	return text;
};
const read = async (name: string): Promise<string> => (await tool.execute("t", { url: `http://127.0.0.1:${port}${name}` })).content[0].text;

try {
	if (await roomBrowserRunsHere()) {
		const text = await read("/");
		assert.ok(text.includes("open from 9 to 21") && text.includes("rendered with a headless browser"), text);
		assert.match(started[0] ?? "", /chrome|edge/i, "the computer's Chrome or Edge, which keep themselves up to date, go first");
		// A notice about cookies gets the person's no, never a yes.
		for (const [page, said] of [["/notice", "Reject all"], ["/late-notice", "Nur notwendige Cookies"], ["/only-yes", undefined]] as const) {
			asked.length = 0;
			const behind = await read(page);
			assert.ok(behind.includes("open from 9 to 21"), `${page}: ${behind}`);
			assert.deepEqual(asked.filter((each) => each.includes("/said?")).map((each) => decodeURIComponent(each.split("?")[1]!)), said ? [said] : [], page);
		}
		// One that shows nothing before a yes is said as that.
		asked.length = 0;
		assert.ok((await read("/wall")).includes("only after a yes"));
		assert.ok(!asked.some((each) => each.includes("/said?")));
		// A page that keeps the browser busy for good is given up, and so is one the person stops. The next one is read as ever.
		const busy = await readUntil("/busy", undefined, 25_000);
		assert.ok(busy !== "never came back" && !busy.startsWith("threw"), `a page that never ends: ${busy}`);
		const stop = new AbortController(), asks = Date.now();
		setTimeout(() => stop.abort(), 3_000);
		assert.notEqual(await readUntil("/busy", stop.signal, 25_000), "never came back");
		assert.ok(Date.now() - asks < 8_000, `Stop is heard, after ${Date.now() - asks} ms`);
		assert.ok((await read("/")).includes("rendered with a headless browser"), "the next page has a browser again");
		// What a page may reach is judged in this browser as in the app's own.
		process.env.EXXETA_FETCH_URL_ALLOWLIST = "127.0.0.1";
		assert.ok((await read("/reaches")).includes("kept out"));
		const moved = await read("/away");
		assert.ok(moved.includes(`http://localhost:${port}/elsewhere`) && moved.includes("not opened"), moved);
		assert.deepEqual(asked.filter((each) => each.startsWith("localhost")), []);
		delete process.env.EXXETA_FETCH_URL_ALLOWLIST;
		// A web socket is no request the page's guard sees, so what holds it is the way out that every connection takes.
		const socket = await read("/socket");
		process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE = "1";
		assert.deepEqual(sockets, [], "no page reaches this computer or its network by a web socket");
		assert.ok(socket.includes("page kept out, worker kept out"), socket);
	} else console.log("SKIPPED: the words with a browser (this computer has no Chrome or Edge)");

	// The person's Chrome is left alone where rooms are to leave it alone, and the room hears why words are missing.
	const before = started.length;
	for (const setting of ["own", "off"]) {
		process.env.EXXPERTS_ROOM_BROWSER = setting;
		const text = await read("/");
		assert.ok(text.includes("none was found on this computer") && text.includes("Download in the room's Browser tab") && !text.includes("npx"), text);
	}
	assert.equal(started.length, before, "nothing was started");
	process.env.EXXETA_FETCH_URL_BROWSER = "off";
	assert.ok(!(await read("/")).includes("none was found"), "a reader without a browser by choice says nothing of one");
	console.log("fetch-url-browser-smoke: OK");
} finally {
	site.close();
	site.closeAllConnections();
}
process.exit(0);
