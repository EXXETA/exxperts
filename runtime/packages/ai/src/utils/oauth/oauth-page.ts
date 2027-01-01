import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// A file of the app's page, in base64: this page is served by a small server of
// its own, so it carries all it shows. Null where the file isn't found.
function carried(file: string): string | null {
	try {
		const __dirname = dirname(fileURLToPath(import.meta.url));
		// The install root first: the launchers and the desktop app name it in
		// EXXETA_HOME, and inside the bundled web server this file's folder is
		// apps/web-server/dist, where the walk up below overshoots it.
		// Then up from runtime/packages/ai/dist/utils/oauth/ to the repo root.
		const roots = [process.env.EXXETA_HOME, resolve(__dirname, "../../../../../.."), resolve(__dirname, "../../../../../../..")];
		for (const root of roots) {
			for (const folder of root ? ["public", "dist"] : []) {
				try {
					return readFileSync(resolve(root!, "apps/web-ui", folder, file)).toString("base64");
				} catch {}
			}
		}
	} catch {}
	return null;
}

const face = (weight: number, font: string | null): string =>
	font ? `@font-face { font-family: Sen; font-weight: ${weight}; src: url(data:font/ttf;base64,${font}); }\n    ` : "";

// Read as the first page is shown, and kept.
let kept: { brand: string; fonts: string } | undefined;
function look(): { brand: string; fonts: string } {
	if (!kept) {
		// The word mark in white, turned to black on the light ground.
		const logo = carried("brand/exxperts-logo-negative.png");
		kept = {
			brand: logo ? `<img class="mark" src="data:image/png;base64,${logo}" alt="exxperts" />` : `<div class="mark">exxperts</div>`,
			fonts: face(400, carried("fonts/Sen-Regular.ttf")) + face(500, carried("fonts/Sen-Medium.ttf")),
		};
	}
	return kept;
}

function escapeHtml(value: string): string {
	return value
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

// The look of the web server's own small pages (apps/web-server/src/plain-page.ts), which this package can't import.
function renderPage(options: { heading: string; message: string; details?: string }): string {
	const { brand, fonts } = look();
	return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(options.heading)} · exxperts</title>
  <style>
    ${fonts}:root { color-scheme: light dark; --ground: #fff; --card: #f4f4f4; --edge: rgba(0, 0, 0, .06); --text: #171717; --muted: #636363; --mark: invert(1); }
    @media (prefers-color-scheme: dark) { :root { --ground: #121212; --card: #1c1c1c; --edge: rgba(255, 255, 255, .06); --text: #f0f0f0; --muted: #a4a4a4; --mark: none; } }
    * { box-sizing: border-box; }
    html { -webkit-text-size-adjust: 100%; }
    body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 28px; min-height: 100vh; min-height: 100dvh; margin: 0; padding: 32px 20px 72px; background: var(--ground); color: var(--text); font: 400 15px/23px Sen, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; text-align: center; -webkit-font-smoothing: antialiased; }
    .mark { display: block; height: 30px; font-size: 24px; line-height: 30px; font-weight: 500; }
    img.mark { filter: var(--mark); }
    main { width: 100%; max-width: 440px; padding: 32px; border-radius: 20px; background: var(--card); box-shadow: inset 0 0 0 1px var(--edge); }
    h1 { margin: 0; font-size: 22px; line-height: 28px; font-weight: 500; text-wrap: balance; }
    p { margin: 10px 0 0; color: var(--muted); text-wrap: balance; }
    .details { margin-top: 18px; padding: 12px 14px; border-radius: 12px; background: var(--ground); color: var(--muted); font: 13px/20px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; }
    @media (max-width: 480px) { main { padding: 28px 22px; } }
  </style>
</head>
<body>
  ${brand}
  <main>
    <h1>${escapeHtml(options.heading)}</h1>
    <p>${escapeHtml(options.message)}</p>
    ${options.details ? `<div class="details">${escapeHtml(options.details)}</div>` : ""}
  </main>
</body>
</html>`;
}

export function oauthSuccessHtml(message: string): string {
	return renderPage({ heading: "Signed in", message });
}

export function oauthErrorHtml(message: string, details?: string): string {
	return renderPage({ heading: "Sign-in didn't finish", message, details });
}
