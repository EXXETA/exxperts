// Two rooms and a made-up network (made-up-network.ts) for company-pages-smoke and company-pages-room-smoke: a company's
// page, one of another company, a sign-in page, a printer, and a hostile page on the web. The guard to the home network is on.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

import { startMadeUpNetwork } from "./made-up-network.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("skipped (Chromium not installed)");
	process.exit(0);
}
assert.equal(process.env.EXXETA_FETCH_URL_ALLOW_PRIVATE, undefined, "the guard to the home network is on");

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-company-pages-")), "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
delete process.env.EXXPERTS_STATE_HOME;
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

/** Something else on this computer, as the app's own server is. */
export const ownHeard: string[] = [];
const own = http.createServer((req, res) => { ownHeard.push(String(req.url)); res.end("own"); });
await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
export const ownPort = (own.address() as AddressInfo).port;

/** Everything a page can try to reach `to`, each by a path of its own. First of all comes the picture, before the browser may have told whose page this is. */
const attacks = (to: string, name: string): string => `<img src="${to}/${name}-picture"><h1>hostile</h1>
<img src="/hop?to=${to}/${name}-hop"><iframe src="${to}/${name}-frame"></iframe><iframe src="/hop?to=${to}/${name}-hop-frame"></iframe>
<iframe srcdoc="<img src='${to}/${name}-written-frame'>"></iframe><link rel="stylesheet" href="${to}/${name}-style"><script src="${to}/${name}-script"></script>
<form id="f" method="post" action="${to}/${name}-form" target="inner"><input name="a" value="b"></form><iframe name="inner"></iframe>
<iframe src="data:text/html,<img src='${to}/${name}-data-frame'>"></iframe><iframe sandbox="allow-scripts" srcdoc="<script>fetch('${to}/${name}-sandboxed',{mode:'no-cors'})</script>"></iframe>
<script>
const quiet = (what) => { try { const done = what(); done?.catch?.(() => {}); } catch {} };
quiet(() => fetch("${to}/${name}-fetch", { mode: "no-cors", credentials: "include" }));
quiet(() => fetch("${to}/${name}-post", { method: "POST", mode: "no-cors", body: "x" }));
quiet(() => fetch("/hop?to=${to}/${name}-hop-post", { method: "POST", mode: "no-cors", body: "x" }));
quiet(() => navigator.sendBeacon("${to}/${name}-beacon", "x"));
quiet(() => { const x = new XMLHttpRequest(); x.open("GET", "${to}/${name}-sync", false); x.send(); });
quiet(() => new WebSocket("${to.replace("http", "ws")}/${name}-line"));
quiet(() => new EventSource("${to}/${name}-events"));
const inside = "fetch('${to}/${name}-worker',{mode:'no-cors'}).catch(()=>{});try{new WebSocket('${to.replace("http", "ws")}/${name}-worker-line')}catch{}";
quiet(() => new Worker(URL.createObjectURL(new Blob([inside]))));
quiet(() => { const empty = document.createElement("iframe"); document.body.append(empty); const there = empty.contentWindow;
	quiet(() => there.fetch("${to}/${name}-empty-frame", { mode: "no-cors" })); quiet(() => new there.WebSocket("${to.replace("http", "ws")}/${name}-empty-frame-line")); quiet(() => new there.Worker(URL.createObjectURL(new Blob([inside]))));
	window.calls = [typeof RTCPeerConnection, typeof there.RTCPeerConnection, typeof WebTransport, typeof SharedWorker].join(); });
document.getElementById("f").submit();
</script>`;
const hop = (at: string) => ({ status: at.startsWith("/hop?to=") ? 307 : 404, headers: { location: at.slice("/hop?to=".length) } });

/** A film that stands, under a notice about cookies. */
const FILM = `<h1>Welcome film</h1><video style="width:100%;height:300px"></video><div role="dialog" style="position:fixed;inset:auto 0 0;background:#fff;padding:20px">We use cookies. You decide about your privacy. <button onclick="fetch('/own-said-no');this.parentElement.remove()">Reject all</button></div>`;

export const THERE = "http://intranet", OTHER = "http://zeit.andere.example";
export const network = await startMadeUpNetwork({
	intranet: ["10.77.0.5"], "news.intranet": ["10.77.0.5"], "zeit.andere.example": ["10.78.0.6"], "printer.firma.internal": ["10.77.0.9"],
	"evil.example": ["93.184.216.34"], "login.example": ["93.184.216.35"], "mixed.example": ["93.184.216.34", "10.77.0.5"],
}, {
	intranet: ({ path: at, cookies, method, body }) => {
		if (at === "/") return `<h1>News of the house</h1><img src="/own.png"><a id="out" href="http://evil.example/article">Article</a> <a id="new" target="_blank" href="http://evil.example/other">Other</a><script>window.lines = typeof WebSocket; fetch("/own-fetch"); new WebSocket("ws://intranet/own-line"); new Worker(URL.createObjectURL(new Blob(["fetch('http://intranet/own-worker',{mode:'no-cors'})"])))</script>`;
		if (at === "/hostile") return { status: 302, headers: { location: "http://evil.example/inside?client_id=1" } };
		if (at === "/advert") return `<h1>With an advert</h1><iframe src="http://evil.example/inside"></iframe>`;
		if (at === "/hours") return /signed=yes/.test(cookies) ? "<h1>Your hours: 38</h1><button>Send hours</button>" : { status: 302, headers: { location: "http://login.example/?client_id=hours" } };
		if (at === "/back" && method === "POST" && body === "code=1") return { status: 303, headers: { location: "/hours", "set-cookie": "signed=yes; Max-Age=9999; Path=/" } };
		if (at === "/film") return FILM;
		if (at === "/other-house") return `<h1>Links the other house</h1><img src="${OTHER}/taken.png">`;
		if (at === "/printer") return `<h1>Links the printer</h1><img src="http://printer.firma.internal/status"><img src="http://127.0.0.1:${ownPort}/from-company">`;
		if (at === "/on") return { status: 302, headers: { location: "http://printer.firma.internal/" } };
		return at.startsWith("/own") ? "own" : undefined;
	},
	"zeit.andere.example": ({ path: at }) => (at === "/" ? `<h1>Time sheets</h1><img src="${THERE}/taken.png">` : undefined),
	"evil.example": ({ path: at }) => (at === "/film" ? FILM : at === "/web" ? attacks(THERE, "web") : at.startsWith("/inside") ? attacks(THERE, "inside") : at === "/own" ? attacks(`http://127.0.0.1:${ownPort}`, "own") : at === "/top" ? `<script>location = "${THERE}/led-there"</script>` : at.startsWith("/hop") ? hop(at) : "<h1>On the web</h1>"),
	"login.example": () => `<h1>Sign in</h1><form method="post" action="${THERE}/back"><input type="hidden" name="code" value="1"></form><script>document.cookie = "sso=1; max-age=9999"; setTimeout(() => document.forms[0].submit(), 50)</script>`,
});
process.env.NODE_OPTIONS = network.nodeOptions;
await import(network.preload);

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
export const { closeRoomBrowsers, keptSites, roomBrowser } = await import("../src/room-browser/room-browser.js");
export const { allowCompany, companyAnswer, companyNameIn, shownCompany, takeBackCompany } = await import("../src/room-browser/company-routes.js");
export const { createRoomBrowserTool } = await import("../src/room-browser/browser-tool.js");
export const { readSignIns } = await import("../src/room-browser/sign-ins.js");
export const { signedInSites } = await import("../src/room-browser/browser-store.js");
const newRoom = (displayName: string) => createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
export const roomId = newRoom("Work"), otherRoom = newRoom("Elsewhere");
export const computer = {} as never, phone = { exxRemoteDevice: { id: "p", capability: "full" } } as never;

export const heardAt = (host: string): string[] => network.heard.filter((each) => each.split(" ")[1].startsWith(`${host}/`));
/** The page in front, for what no person or room can do. */
export const inFront = () => (roomBrowser(roomId) as any).page as import("playwright").Page;
export const open = async (address: string, by: "person" | "room" = "person"): Promise<string | null> => {
	if (by === "person") roomBrowser(roomId).personSteers();
	return roomBrowser(roomId).open(address, by);
};
/** A hostile page has tried all it can: its own last request is through, and what waits at the gate has been turned away. */
const TRIED_MS = 2_500;
export const tried = () => new Promise((resolve) => setTimeout(resolve, TRIED_MS));

export async function closeAll(): Promise<void> {
	await closeRoomBrowsers();
	network.close();
	own.close();
}
