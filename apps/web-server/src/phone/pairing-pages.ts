/**
 * The pages a phone sees before it may open the app: pairing it, putting the app on its home screen, and the page of a
 * phone that isn't paired. The app's own files need a paired phone, so these carry their look themselves: the app's
 * colours, light and dark (01-base.css), and its font.
 *
 * Their scripts are files of their own, since the pages' security policy allows no inline script.
 */

/** The pictures these pages and a phone's home screen show. A phone asks for an app's icon without its cookies, so they are open to any device on the tunnel; they are the public logo. */
export const PHONE_ICON_PATHS: readonly string[] = ["/brand/apple-touch-icon.png", "/brand/icon-192.png", "/brand/icon-512.png"];

/** The app's font, for these pages; the public Sen, nothing of the person's. */
const PHONE_FONT_PATHS: readonly string[] = ["/fonts/Sen-Regular.ttf", "/fonts/Sen-Bold.ttf"];

/** What a phone may ask for with no key: each answers for itself, and gives nothing without a pairing code or an install pass. */
export const PHONE_OPEN_PATHS: ReadonlySet<string> = new Set([
	"/remote/enroll", "/remote/enroll.js", "/remote/enroll/exchange", "/remote/enroll/status",
	"/remote/open", "/remote/open.js", "/remote/open/exchange", "/remote/open/app.webmanifest",
	...PHONE_ICON_PATHS, ...PHONE_FONT_PATHS,
]);

const STYLE = `
@font-face { font-family: Sen; font-weight: 400; font-display: swap; src: url(/fonts/Sen-Regular.ttf); }
@font-face { font-family: Sen; font-weight: 600 800; font-display: swap; src: url(/fonts/Sen-Bold.ttf); }
:root { color-scheme: light dark; --page: #fafafa; --card: #fff; --line: #dddddd; --ink: #171717; --soft: #636363; --act: #111111; --act-ink: #fff; --good: #357a42; --wash: #eeeeee; }
@media (prefers-color-scheme: dark) { :root { --page: #161616; --card: #292929; --line: #3b3b3b; --ink: #f0f0f0; --soft: #a4a4a4; --act: #f1f1f1; --act-ink: #0f0f0f; --good: #6bc77a; --wash: #292929; } .icon { box-shadow: 0 0 0 1px var(--line); } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; background: var(--page); color: var(--ink); font: 400 16px/1.5 Sen, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing: antialiased; }
main { flex: 1; width: 100%; max-width: 420px; margin: 0 auto; padding: calc(env(safe-area-inset-top) + 56px) 24px calc(env(safe-area-inset-bottom) + 24px); display: flex; flex-direction: column; }
.icon { width: 64px; height: 64px; border-radius: 15px; display: block; margin-bottom: 28px; }
h1 { margin: 0 0 8px; font-size: 26px; line-height: 32px; font-weight: 700; text-wrap: balance; }
p { margin: 0; color: var(--soft); text-wrap: pretty; }
p strong, li strong { color: var(--ink); font-weight: 600; }
p + p { margin-top: 12px; }
.steps { list-style: none; margin: 32px 0 0; padding: 0; }
.steps li { position: relative; display: grid; grid-template-columns: 28px 1fr; gap: 14px; padding-bottom: 24px; color: var(--soft); }
.steps li:not(:last-child)::before { content: ""; position: absolute; left: 13px; top: 32px; bottom: 4px; width: 2px; background: var(--line); border-radius: 1px; }
.steps b { display: block; color: inherit; font-weight: 600; line-height: 28px; }
.steps li > div > span { display: block; font-size: 15px; line-height: 1.45; }
.steps .is-now, .steps .is-done { color: var(--ink); }
.steps li > div > span { color: var(--soft); }
.dot { width: 28px; height: 28px; border-radius: 50%; background: var(--wash); display: grid; place-items: center; font-size: 14px; font-weight: 600; font-style: normal; }
.dot svg { display: none; }
.is-done .dot { background: var(--good); color: var(--page); }
.is-done .dot svg { display: block; }
.is-done .dot span, .is-now.is-waiting .dot span { display: none; }
.is-now.is-waiting .dot { background: none; border: 3px solid var(--line); border-top-color: var(--ink); animation: turn 0.9s linear infinite; }
@keyframes turn { to { transform: rotate(1turn); } }
@media (prefers-reduced-motion: reduce) { .is-now.is-waiting .dot { animation-duration: 3s; } }
.actions { margin-top: auto; padding-top: 28px; display: grid; gap: 10px; }
.button { display: block; width: 100%; min-height: 52px; padding: 13px 20px; border: 0; border-radius: 14px; background: var(--act); color: var(--act-ink); font: inherit; font-weight: 600; text-align: center; text-decoration: none; cursor: pointer; }
.button.is-quiet { background: none; color: var(--soft); font-weight: 500; }
.button:active { opacity: 0.8; }
.button:focus-visible { outline: 3px solid var(--soft); outline-offset: 2px; }
.lost { margin: 4px 0 0; padding: 12px 16px; border-radius: 12px; background: var(--wash); color: var(--ink); font-size: 15px; }
.key { display: inline-flex; align-items: center; justify-content: center; min-width: 30px; height: 26px; margin: 0 2px; padding: 0 6px; border-radius: 7px; background: var(--wash); color: var(--ink); vertical-align: -6px; }
@media (display-mode: standalone) { .in-browser { display: none; } }
@media not (display-mode: standalone) { .in-app { display: none; } }
@media (max-height: 640px) { main { padding-top: calc(env(safe-area-inset-top) + 28px); } .icon { width: 52px; height: 52px; margin-bottom: 20px; } }
`;

const CHECK = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5"/></svg>`;
const SHARE = `<span class="key"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Share"><path d="M10 12.5V2.5M6.8 5.4L10 2.3l3.2 3.1M6.5 8H5v9.5h10V8h-1.5"/></svg></span>`;
const DOTS = `<span class="key"><svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" role="img" aria-label="More"><circle cx="4.5" cy="10" r="1.6"/><circle cx="10" cy="10" r="1.6"/><circle cx="15.5" cy="10" r="1.6"/></svg></span>`;
const ADD = `<span class="key"><svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="4"/><path d="M10 6.8v6.4M6.8 10h6.4"/></svg></span>`;

const step = (n: number, id: string, title: string, line: string, state = ""): string =>
	`<li id="${id}" class="${state}"><i class="dot"><span>${n}</span>${CHECK}</i><div><b>${title}</b><span>${line}</span></div></li>`;

function page(input: { title: string; head?: string; body: string; script?: string }): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${input.title}</title>
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<link rel="icon" type="image/png" href="/brand/icon-192.png">
<meta name="theme-color" content="#fafafa" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#161616" media="(prefers-color-scheme: dark)">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="exxperts">
${input.head ?? ""}<style>${STYLE}</style>
</head>
<body>
<main>
<img class="icon" src="/brand/apple-touch-icon.png" alt="">
${input.body}
</main>
${input.script ? `<script src="${input.script}"></script>\n` : ""}</body>
</html>
`;
}

/** Pairing a phone: opened by the code it scanned. `paired`: this browser already is, so nothing is used up before the person says so. */
export function pairingPage({ paired }: { paired: boolean }): string {
	return page({
		title: "Pair with exxperts",
		script: "/remote/enroll.js",
		body: `<div id="again"${paired ? "" : " hidden"}>
<h1>This phone is already paired</h1>
<p>You can open exxperts right away.</p>
</div>
<div id="pairing"${paired ? " hidden" : ""}>
<h1>Pair this phone</h1>
<p>It takes one press at your computer.</p>
<ol class="steps">
${step(1, "step-code", "Code scanned", "", "is-now is-waiting")}
${step(2, "step-yes", "Press Approve at your computer", "It asks about <strong id=\"name\">this phone</strong>, in Settings, Phone access.")}
${step(3, "step-open", "Open exxperts", "This happens by itself.")}
</ol>
<p id="lost" class="lost" role="status" hidden>Your computer doesn't answer right now. Check that Tailscale is on here. This page keeps trying.</p>
</div>
<div id="ended" role="alert" hidden>
<h1 id="ended-title"></h1>
<p id="ended-line"></p>
</div>
<div class="actions">
<a id="open" class="button" href="/"${paired ? "" : " hidden"}>Open exxperts</a>
<button id="pair-again" class="button is-quiet" type="button"${paired ? "" : " hidden"}>Pair it again</button>
</div>`,
	});
}

/** The name the computer asks about, and which phone this is, for both scripts. */
const PHONE_SCRIPT_PARTS = `"use strict";
const $ = (id) => document.getElementById(id);
const ua = navigator.userAgent;
const iPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const iPhone = /iPhone|iPod/.test(ua);
const code = new URLSearchParams(location.search).get("code") || "";
const post = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
`;

export const PAIRING_SCRIPT = `${PHONE_SCRIPT_PARTS}
const name = (iPhone ? "iPhone" : iPad ? "iPad" : /Android/.test(ua) ? "Android phone" : /Macintosh/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows computer" : "Device")
	+ " (" + (/CriOS|Chrome/.test(ua) ? "Chrome" : /FxiOS|Firefox/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "browser") + ")";
// The code works once. A phone that put this page away may load it again, so the request it made is kept for the tab.
const KEPT = "exxperts.pairing";
const kept = () => { try { const one = JSON.parse(sessionStorage.getItem(KEPT)); return one && one.code === code ? one.requestId : ""; } catch { return ""; } };
const keep = (requestId) => { try { sessionStorage.setItem(KEPT, JSON.stringify({ code, requestId })); } catch {} };
const stand = (id, state) => { $(id).className = state; };
let over = false;
function end(title, line) {
	over = true;
	$("pairing").hidden = true;
	$("ended-title").textContent = title;
	$("ended-line").textContent = line;
	$("ended").hidden = false;
}
function paired() {
	over = true;
	try { sessionStorage.removeItem(KEPT); } catch {}
	$("lost").hidden = true;
	stand("step-yes", "is-done");
	stand("step-open", "is-now is-waiting");
	setTimeout(() => location.replace("/"), 700);
}
async function askToPair() {
	for (;;) {
		let res;
		try { res = await post("/remote/enroll/exchange", { code, name }); } catch { $("lost").hidden = false; await new Promise((r) => setTimeout(r, 2000)); continue; }
		$("lost").hidden = true;
		if (res.ok) return String((await res.json()).requestId || "");
		if (res.status === 429) end("Too many tries", "Wait a minute, then scan the code again.");
		else end("This code no longer works", "Each code works once, for ten minutes. Your computer shows a new one in Settings, Phone access. Scan that.");
		return "";
	}
}
let requestId = "";
let timer = 0;
let missed = 0;
let asking = false;
async function look() {
	clearTimeout(timer);
	if (over || asking || !requestId) return;
	asking = true;
	let wait = 1000;
	try {
		const res = await fetch("/remote/enroll/status?requestId=" + requestId, { signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined });
		missed = 0;
		$("lost").hidden = true;
		if (res.status === 429) wait = 10000;
		else if (res.ok) {
			const { state } = await res.json();
			if (state === "approved") paired();
			else if (state === "denied") end("Not paired", "Someone pressed Decline at your computer. To pair this phone after all, scan the new code there.");
			else if (state === "unknown") end("This took too long", "The code ran out before anyone pressed Approve. Scan the new code at your computer.");
		}
	} catch {
		missed += 1;
		if (missed > 2) $("lost").hidden = false;
	}
	asking = false;
	if (!over) timer = setTimeout(look, wait);
}
async function pair() {
	$("again").hidden = true;
	$("open").hidden = true;
	$("pair-again").hidden = true;
	$("pairing").hidden = false;
	$("name").textContent = "“" + name + "”";
	if (!code) return end("This link is not complete", "Scan the code at your computer again, in Settings, Phone access.");
	requestId = kept() || await askToPair();
	if (!requestId) return;
	keep(requestId);
	stand("step-code", "is-done");
	stand("step-yes", "is-now is-waiting");
	void look();
}
// A locked phone stops the timers: it looks at once when the page is back.
document.addEventListener("visibilitychange", () => { if (!document.hidden) { asking = false; void look(); } });
window.addEventListener("online", () => void look());
$("pair-again").addEventListener("click", () => void pair());
if ($("again").hidden) void pair();
`;

const PASS = /^[0-9a-f]{64}$/;
/** The pass as it may stand in a page or a manifest: what isn't one is left out. */
const passOf = (code: string): string => (PASS.test(code) ? code : "");

/**
 * The page a paired phone puts on its home screen, and the first one its app opens. An app on an iPhone's home screen
 * has cookies of its own, so it starts out unpaired: the pass in this page's address signs it in as the phone that made
 * the pass. Only a page's script spends it, by a POST, so a preview of the link never does. `paired`: this browser is.
 */
export function homeScreenPage({ code, paired }: { code: string; paired: boolean }): string {
	const pass = passOf(code);
	return page({
		title: "exxperts",
		head: `<link rel="manifest" href="/remote/open/app.webmanifest${pass ? `?code=${pass}` : ""}">\n`,
		script: "/remote/open.js",
		body: `<div id="opening" data-paired="${paired ? "yes" : "no"}" hidden>
<h1>Opening exxperts…</h1>
<p id="lost" class="lost" role="status" hidden>Your computer doesn't answer right now. Check that Tailscale is on here. This page keeps trying.</p>
</div>
<div id="guide" hidden>
<h1>Put exxperts on your Home Screen</h1>
<p>It opens like any other app, and stays signed in while you use it.</p>
<ol class="steps">
${step(1, "step-share", "Open Share", `<span id="share-safari">Tap ${DOTS} beside the address, then ${SHARE}. If ${SHARE} is in the bar already, tap it there.</span><span id="share-other" hidden>Tap ${SHARE} in your browser's bar or menu.</span>`, "is-now")}
${step(2, "step-add", "Choose Add to Home Screen", `${ADD} Further down the list. Leave “Open as Web App” on, then tap Add.`, "is-now")}
${step(3, "step-first", "Open it from there now", "The first opening signs it in. You have ten minutes, counted from this page.", "is-now")}
</ol>
</div>
<div id="stranger" hidden>
<h1>Open exxperts here?</h1>
<p>This link signs in one app, once, as the phone it was made on.</p>
</div>
<div id="ended" role="alert" hidden>
<h1 id="ended-title"></h1>
<p id="ended-line"></p>
</div>
<div class="actions">
<button id="sign-in" class="button" type="button" hidden>Open exxperts</button>
<a id="back" class="button is-quiet" href="/" hidden>Stay in the browser</a>
</div>`,
	});
}

export const HOME_SCREEN_SCRIPT = `${PHONE_SCRIPT_PARTS}
const show = (id) => { for (const each of ["opening", "guide", "stranger", "ended"]) $(each).hidden = each !== id; };
const isPaired = $("opening").dataset.paired === "yes";
const asApp = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
async function signIn() {
	$("sign-in").hidden = true;
	show("opening");
	for (;;) {
		let res;
		try { res = await post("/remote/open/exchange", { code }); } catch { $("lost").hidden = false; await new Promise((r) => setTimeout(r, 2000)); continue; }
		if (res.ok) return location.replace("/");
		show("ended");
		if (res.status === 429) {
			$("ended-title").textContent = "Too many tries";
			$("ended-line").textContent = "Wait a minute, then open exxperts again.";
		} else {
			$("ended-title").textContent = "This app isn't signed in yet";
			$("ended-line").textContent = asApp
				? "Its sign-in lasts ten minutes, and they began before you added it. Remove it from your Home Screen, open exxperts in your browser, add it again there and open it straight away."
				: "This link works once, for ten minutes. Open exxperts in the browser you paired, and choose Add to Home Screen again.";
		}
		return;
	}
}
if (asApp || new URLSearchParams(location.search).get("app") === "1") {
	if (isPaired) location.replace("/");
	else void signIn();
} else if (isPaired) {
	const safari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/.test(ua);
	$("share-safari").hidden = !safari;
	$("share-other").hidden = safari;
	$("back").hidden = false;
	show("guide");
	// The pass in this address runs out: a page left open takes a new one before the person comes back to it.
	const made = Date.now();
	const renew = async () => {
		if (document.hidden || Date.now() - made < 5 * 60 * 1000) return;
		try {
			const res = await post("/api/remote/install-pass", {});
			if (res.ok) location.replace((await res.json()).url);
		} catch {}
	};
	document.addEventListener("visibilitychange", () => void renew());
	setInterval(() => void renew(), 30000);
} else {
	$("sign-in").hidden = false;
	$("sign-in").addEventListener("click", () => void signIn());
	show("stranger");
}
`;

/**
 * The manifest of that page: the app's own (manifest.webmanifest in the web page's public folder), but started at the
 * pass. A phone takes either the manifest's start or the page's address, so both carry it.
 */
export function homeScreenManifest(code: string): Record<string, unknown> {
	const pass = passOf(code);
	return {
		id: "/",
		name: "exxperts",
		short_name: "exxperts",
		start_url: pass ? `/remote/open?app=1&code=${pass}` : "/",
		scope: "/",
		display: "standalone",
		background_color: "#161616",
		theme_color: "#161616",
		icons: [
			{ src: "/brand/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
			{ src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
			{ src: "/brand/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
		],
	};
}

/** For a phone that somebody removed at the computer. */
export const REMOVED_PAGE = page({
	title: "exxperts",
	body: `<h1>This phone was removed</h1>
<p>It was taken off the list in <strong>Settings, Phone access</strong> on your computer, so it can't open your rooms any more. Nothing in them was deleted.</p>
<p class="in-browser">To use it again, scan the code there with this phone's camera.</p>
<p class="in-app">To use it again, scan the code there. Your browser then offers to put exxperts on your Home Screen again. You can remove this one.</p>`,
});

/** For a phone without a key: never paired, removed before the last start, or unused for a month. */
export const NOT_PAIRED_PAGE = page({
	title: "exxperts",
	body: `<h1 class="in-browser">This phone isn't paired</h1>
<h1 class="in-app">This app isn't signed in yet</h1>
<p class="in-browser">On your computer, open exxperts, then <strong>Settings, Phone access</strong>. Scan the code there with this phone's camera.</p>
<p class="in-browser">Was it paired before? Open the exact address shown there. A phone you don't use for a month has to pair again.</p>
<p class="in-app">Your phone keeps this app apart from its browser, so it has to sign in once.</p>
<p class="in-app">Remove it, open exxperts in your browser, and add it again from there. Then open it straight away.</p>
<p class="in-app">If your browser doesn't open exxperts either, scan the code on your computer, in <strong>Settings, Phone access</strong>.</p>`,
});
