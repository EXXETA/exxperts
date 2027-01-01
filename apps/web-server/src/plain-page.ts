import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./server-install-root.js";

/**
 * The small pages the server itself shows in a browser: not signed in, back from a provider's sign-in, and an address
 * where nothing is. They have the app's calm look (60-calm.css) and follow the computer's light or dark.
 *
 * The app's own files need a sign-in, so such a page carries all it shows. runtime/packages/ai/src/utils/oauth/oauth-page.ts
 * and scripts/patch-mcp-adapter.mjs can't import this and repeat its look: a change here belongs there too.
 */

/** For a page that carries its own font: tighter than the app's policy (request-checks.ts), but for the font in the page. */
export const PLAIN_PAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** A file of the built page as a data address. In a tree that was never built the page does without. */
function carried(file: string, type: string): string {
	try {
		return `data:${type};base64,${fs.readFileSync(path.join(REPO_ROOT, "apps", "web-ui", "dist", file)).toString("base64")}`;
	} catch {
		return "";
	}
}

const face = (weight: number, from: string): string => (from ? `@font-face { font-family: Sen; font-weight: ${weight}; src: url(${from}); }\n` : "");
const once = <T>(make: () => T): (() => T) => { let made: { is: T } | undefined; return () => (made ??= { is: make() }).is; };

const mark = once(() => {
	// The word mark in white, turned to black on the light ground.
	const logo = carried("brand/exxperts-logo-negative.png", "image/png");
	return logo ? `<img class="mark" src="${logo}" alt="exxperts">` : `<div class="mark">exxperts</div>`;
});
const carriedFont = once(() => face(400, carried("fonts/Sen-Regular.ttf", "font/ttf")) + face(500, carried("fonts/Sen-Medium.ttf", "font/ttf")));
const servedFont = face(400, "/fonts/Sen-Regular.ttf") + face(500, "/fonts/Sen-Medium.ttf");

const STYLE = `:root { color-scheme: light dark; --ground: #fff; --card: #f4f4f4; --edge: rgba(0, 0, 0, .06); --text: #171717; --muted: #636363; --main: #111; --main-over: #333; --main-text: #fff; --mark: invert(1); }
@media (prefers-color-scheme: dark) { :root { --ground: #121212; --card: #1c1c1c; --edge: rgba(255, 255, 255, .06); --text: #f0f0f0; --muted: #a4a4a4; --main: #f1f1f1; --main-over: #fff; --main-text: #0f0f0f; --mark: none; } }
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; min-height: 100vh; min-height: 100dvh; margin: 0; padding: 32px 20px 72px; background: var(--ground); color: var(--text); font: 400 15px/23px Sen, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; text-align: center; -webkit-font-smoothing: antialiased; }
.mark { display: block; height: 30px; font-size: 24px; line-height: 30px; font-weight: 500; }
img.mark { filter: var(--mark); }
main { width: 100%; max-width: 440px; padding: 32px; border-radius: 20px; background: var(--card); box-shadow: inset 0 0 0 1px var(--edge); }
h1 { margin: 0; font-size: 22px; line-height: 28px; font-weight: 500; text-wrap: balance; }
p { margin: 10px 0 0; color: var(--muted); text-wrap: balance; }
.button { display: inline-flex; align-items: center; height: 36px; margin-top: 22px; padding: 0 18px; border-radius: 999px; background: var(--main); color: var(--main-text); font-weight: 500; text-decoration: none; }
.button:hover { background: var(--main-over); }
.button:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
@media (max-width: 480px) { main { padding: 28px 22px; } }`;

interface PlainPage {
	heading: string;
	lines?: readonly string[];
	button?: { label: string; href: string };
	/** "served" for a browser that is signed in and whose page may load the app's font: the page stays small. */
	font?: "carried" | "served";
}

/** The words are written here in the code, never taken from a request: nothing escapes them. */
export function plainPage({ heading, lines = [], button, font = "carried" }: PlainPage): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>exxperts</title>
<style>
${font === "served" ? servedFont : carriedFont()}${STYLE}
</style>
</head>
<body>
${mark()}
<main>
<h1>${heading}</h1>
${[...lines.map((line) => `<p>${line}</p>`), ...(button ? [`<a class="button" href="${button.href}">${button.label}</a>`] : [])].map((line) => `${line}\n`).join("")}</main>
</body>
</html>
`;
}

const HOW_TO_SIGN_IN = "In the desktop app, choose Open in Browser. If you started exxperts in a terminal, open the sign-in link it printed there.";

export const unauthenticatedPage = once(() => plainPage({ heading: "This browser isn't signed in to exxperts", lines: [HOW_TO_SIGN_IN, "After that, this browser stays signed in."] }));

/**
 * For a browser that still has its cookie. The page's key can't be given for that alone: every program on this computer
 * that the browser visits has the cookie too. The app writes this into its own page (page-key.ts in the web UI), whose
 * policy takes the app's font from the server and none that the page carries.
 */
export const pageKeyGonePage = once(() => plainPage({ heading: "Please sign in to exxperts again", lines: ["Your browser no longer has what it kept for exxperts. Safari clears it after about a week without a visit. Your rooms and chats are still there.", HOW_TO_SIGN_IN], font: "served" }));

/** An address where nothing is, for a browser that is signed in. */
export const nothingHerePage = once(() => plainPage({ heading: "There is nothing here", button: { label: "Open exxperts", href: "/" }, font: "served" }));
