// The one frame of the shell's own pages: the start window, the text windows
// and the update panel. Its colours are the app's (apps/web-ui/src/styles/
// 01-base.css and 60-calm.css), its doors are the app's own (doors.ts), and its
// type is the app's too, with the system's as the fallback.
//
// The pages are sandboxed data: pages with no preload. A press on a button is
// a navigation to exxperts-window:<name>, which the shell cancels and answers
// (shell-window.ts); the content policy below lets nothing else out and runs
// only the page's own script. Pure and free of electron so a unit test runs it
// on its own (scripts/shell-page.test.mjs).
import { createHash } from "node:crypto";
import { BLUE_DOOR, DOOR_ROW } from "./doors";
import { maskTokens } from "./window-text";

type Colour = "canvas" | "card" | "text" | "soft" | "muted" | "line" | "hover" | "main" | "mainHover" | "mainText" | "focus"
  | "good" | "warn" | "bad" | "waits" | "waitsText";

export const COLOURS: Record<"light" | "dark", Record<Colour, string>> = {
  light: {
    canvas: "#ffffff", card: "#f4f4f4", text: "#171717", soft: "#333333", muted: "#636363", line: "#e2e2e2", hover: "#e8e8e8",
    main: "#111111", mainHover: "#333333", mainText: "#ffffff", focus: "#111111",
    good: "#357a42", warn: "#9a650f", bad: "#b42323", waits: "#b05500", waitsText: "#ffffff",
  },
  dark: {
    canvas: "#121212", card: "#1c1c1c", text: "#f0f0f0", soft: "#d1d1d1", muted: "#a4a4a4", line: "#2f2f2f", hover: "#292929",
    main: "#f1f1f1", mainHover: "#ffffff", mainText: "#0f0f0f", focus: "#d3d3d3",
    good: "#6bc77a", warn: "#e8a838", bad: "#ff8080", waits: "#f0923a", waitsText: "#1d1206",
  },
};

export type ShellTheme = keyof typeof COLOURS;

/** Text as a page may carry it, between tags or in a double-quoted attribute; a sign-in token never shows. */
export const shownHtml = (text: string): string =>
  maskTokens(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The address a press goes to. A data: page has no other way to tell the shell. */
export const PRESS_SCHEME = "exxperts-window:";

export type ShellFonts = Partial<Record<400 | 500 | 700, string>>;

export type ShellPage = {
  title: string;
  theme: ShellTheme;
  /** Data addresses of the app's font; a weight that is missing falls back to the system's. */
  fonts: ShellFonts;
  css: string;
  body: string;
  /** The page's own script, written in the shell: never built from outside text. */
  script?: string;
  bodyClass?: string;
};

const variables = (theme: ShellTheme) => Object.entries(COLOURS[theme]).map(([name, value]) => `--${name}:${value}`).join(";");

const FRAME_CSS = `
*{box-sizing:border-box}
html{height:100%}
body{margin:0;height:100%;overflow:hidden;background:var(--canvas);color:var(--text);font:400 14px/22px "Sen",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;cursor:default;user-select:none}
h1,h2,p,ol{margin:0}
button{display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 18px;border:0;border-radius:999px;background:var(--hover);color:var(--text);font-family:inherit;font-size:13px;font-weight:500;line-height:1;cursor:pointer;flex-shrink:0;transition:background-color .12s}
button:hover{background:color-mix(in srgb,var(--text) 14%,var(--canvas))}
button.is-main{background:var(--main);color:var(--mainText)}
button.is-main:hover{background:var(--mainHover)}
button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.door{position:relative;flex:none;width:40px;height:40px}
svg text{font-family:"Sen",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;font-weight:700}
.door>svg{display:block;overflow:visible}
.icon{flex:none;width:40px;height:40px;border-radius:9px;overflow:hidden;box-shadow:0 0 0 1px var(--line)}
.icon img{display:block;width:100%;height:100%}
/* What the app itself is doing, on the corner of its icon or door. */
.sign{position:absolute;left:91%;top:8%;display:none;border-radius:50%;background:var(--canvas);transform:translate(-50%,-50%)}
.sign svg{display:block;width:100%;height:100%}
.sign.waits{width:18px;height:18px;box-shadow:0 0 0 2px var(--canvas)}
.sign.works{width:21px;height:21px}
.is-waiting>.sign.waits,.is-working>.sign.works{display:block}
.sign.works svg{animation:turns 1.1s linear infinite}
@keyframes turns{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;

const SIGNS = `<span class="sign waits"><svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="var(--waits)"/><g fill="none" stroke="var(--waitsText)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M7.2 7.9C7.2 6.2 8.4 5.1 10.1 5.1C11.8 5.1 13 6.2 13 7.7C13 9.9 10.1 9.9 10.1 12.1"/></g><circle cx="10.1" cy="15" r="1.35" fill="var(--waitsText)"/></svg></span>`
  + `<span class="sign works"><svg viewBox="0 0 20 20" fill="none" stroke="var(--text)" stroke-width="3"><circle cx="10" cy="10" r="7" stroke-opacity=".22"/><path d="M10 3a7 7 0 0 1 7 7" stroke-linecap="round"/></svg></span>`;

/** The blue door, always shut, or the app's icon in its place, with a sign for what is going on: something needs the person, or the app is at work. */
export const doorHtml = (state: "" | "is-working" | "is-waiting" = "", icon = ""): string =>
  `<div class="door${state ? ` ${state}` : ""}" id="door" aria-hidden="true">${icon ? iconHtml(icon) : BLUE_DOOR}${SIGNS}</div>`;

/** `icon`: the app's picture as a data address. Its tile takes 104 of its 128 pixels, so it is drawn that much larger. */
export const iconHtml = (icon: string): string => `<div class="icon"><img src="${icon}" alt="" style="transform:scale(1.2308)" draggable="false"></div>`;

const PRESS_SCRIPT = `
addEventListener("click", (event) => {
  const button = event.target.closest("button[data-press]");
  if (button) location.href = ${JSON.stringify(PRESS_SCHEME)} + button.dataset.press;
});
`;

export function shellPage({ title, theme, fonts, css, body, script = "", bodyClass = "" }: ShellPage): string {
  const code = `${PRESS_SCRIPT}${script}`;
  // Default closed: no address, no frame, no form, and no script but this one,
  // so text that got past the escaping still could not run or call anywhere.
  const policy = [
    "default-src 'none'", "img-src data:", "font-src data:", "style-src 'unsafe-inline'",
    `script-src 'sha256-${createHash("sha256").update(code).digest("base64")}'`, "base-uri 'none'", "form-action 'none'",
  ].join("; ");
  const faces = ([400, 500, 700] as const)
    .map((weight) => (fonts[weight] ? `@font-face{font-family:"Sen";font-weight:${weight};src:url("${fonts[weight]}")}` : ""))
    .join("");
  return `<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${shownHtml(title)}</title>
<style>${faces}
:root{color-scheme:light;${variables("light")}}
:root[data-theme="dark"]{color-scheme:dark;${variables("dark")}}
${FRAME_CSS}${css}</style></head><body class="${bodyClass}">${body}<script>${code}</script></body></html>`;
}

export type ShellButton = { press: string; label: string; main?: boolean };

export type TextPage = {
  title: string;
  heading: string;
  lead?: string;
  steps?: readonly string[];
  details: string;
  detailsLabel: string;
  buttons: readonly ShellButton[];
  door?: "" | "is-working" | "is-waiting";
  /** The app's icon as a data address; without one the blue door stands there. */
  icon?: string;
  /** Its lines are not there yet, so there is nothing to copy. */
  busy?: boolean;
};

const TEXT_CSS = `
body{display:flex;flex-direction:column;gap:20px;padding:28px 28px 20px}
header{display:flex;align-items:flex-start;gap:16px}
.words{min-width:0}
h1{font-size:20px;line-height:26px;font-weight:500}
.lead{margin-top:2px;color:var(--soft);max-width:60ch}
.lead:empty{display:none}
.steps h2{font-size:13px;line-height:18px;font-weight:400;color:var(--muted)}
.steps ol{margin-top:4px;padding-left:20px}
.steps li{padding-left:4px}
.steps li+li{margin-top:3px}
.steps li::marker{color:var(--muted)}
.details{display:flex;flex-direction:column;flex:1;min-height:0;border-radius:14px;background:var(--card);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--text) 6%,transparent);overflow:hidden}
.details-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 8px 0 16px}
.details-head h2{font-size:13px;line-height:18px;font-weight:400;color:var(--muted)}
.details-head button{height:28px;padding:0 12px}
pre{flex:1;min-height:0;margin:0;padding:8px 16px 16px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono",monospace;color:var(--soft);scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--muted) 45%,transparent) transparent}
pre:focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
.words,.steps,pre{user-select:text;cursor:auto}
footer{display:flex;justify-content:flex-end;gap:8px}
/* The install check's lines: a mark in its colour, and a wrapped line keeps its indent. */
.line{display:block;padding-left:4ch;text-indent:-4ch}
/* What was checked is a list of sentences, so it is set like one; an error's own lines above stay as they were printed. */
pre.is-checks{padding:6px 18px 30px;-webkit-mask-image:linear-gradient(to top,transparent,#000 28px);mask-image:linear-gradient(to top,transparent,#000 28px);font:13.5px/1.5 "Sen",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;white-space:pre-line}
.is-checks .line{position:relative;padding:5px 0 5px 28px;text-indent:0}
.is-checks .line.is-title{padding:18px 0 4px;font-size:14px}
.is-checks .line.is-fix,.is-checks .line.is-more{padding-top:0}
.is-checks .line.is-fix{padding-left:28px;text-indent:0;font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,"Liberation Mono",monospace}
.is-checks .line.is-title:first-child{padding-top:8px}
/* An empty line, and the check's count, which the heading says. */
.is-checks .line.is-blank{height:0;padding:0;overflow:hidden}
.is-checks .mark{position:absolute;left:0;top:6px;display:grid;place-items:center;width:18px;height:18px;border-radius:50%;font-size:11px;line-height:1}
.is-checks .is-good .mark{background:color-mix(in srgb,var(--good) 16%,transparent)}
.is-checks .is-warn .mark{background:color-mix(in srgb,var(--warn) 18%,transparent)}
.is-checks .is-bad .mark{background:color-mix(in srgb,var(--bad) 18%,transparent)}
.is-checks .is-good{color:var(--text)}
.line.is-title{padding-left:0;text-indent:0;color:var(--text);font:500 13.5px/1.7 "Sen",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
.line.is-fix{padding-left:6ch;text-indent:-6ch;color:var(--text)}
.line.is-more{color:var(--muted)}
.mark{font-weight:500}
.is-good .mark{color:var(--good)}.is-warn .mark{color:var(--warn)}.is-bad .mark{color:var(--bad)}
.is-bad{color:var(--text)}
body.is-busy .details-head button{visibility:hidden}
`;

// render() takes the whole state as one object; every string lands as text,
// never as markup. The lines keep their own text, so what is read or copied
// from the block is the output as it was printed.
const TEXT_SCRIPT = `
const at = (id) => document.getElementById(id);
const kindOf = (line) => /^\\s+\\u2713 /.test(line) ? "is-good" : /^\\s+! /.test(line) ? "is-warn" : /^\\s+\\u2717 /.test(line) ? "is-bad"
  : /^\\s+fix: /.test(line) ? "is-fix" : /^\\d+ problem\\(s\\)/.test(line) ? "is-blank" : /^\\S/.test(line) ? "is-title" : line.trim() ? "is-more" : "is-blank";
window.render = (s) => {
  at("heading").textContent = s.heading;
  at("lead").textContent = s.lead;
  document.body.classList.toggle("is-busy", s.busy);
  at("door").className = "door" + (s.door ? " " + s.door : "");
  document.querySelector("pre").classList.toggle("is-checks", /^\\s+[\\u2713!\\u2717] /m.test(s.details));
  document.querySelector("pre").replaceChildren(...s.details.split("\\n").map((line, i, all) => {
    const row = document.createElement("span");
    row.className = "line " + kindOf(line);
    const whole = i < all.length - 1 ? line + "\\n" : line;
    const found = /^(\\s+)([\\u2713!\\u2717])(?= )/.exec(line);
    if (!found) { row.textContent = whole; return row; }
    const mark = document.createElement("span");
    mark.className = "mark";
    mark.textContent = found[2];
    row.append(found[1], mark, whole.slice(found[0].length));
    return row;
  }));
};
window.copied = (button) => {
  button.textContent = "Copied";
  setTimeout(() => { button.textContent = "Copy"; }, 1600);
};
`;

export function textPage(page: TextPage, theme: ShellTheme, fonts: ShellFonts): string {
  const steps = page.steps?.length
    ? `<section class="steps"><h2>What you can do</h2><ol>${page.steps.map((step) => `<li>${shownHtml(step)}</li>`).join("")}</ol></section>` : "";
  const buttons = page.buttons
    .map((button) => `<button type="button" data-press="${shownHtml(button.press)}"${button.main ? ' class="is-main"' : ""}>${shownHtml(button.label)}</button>`).join("");
  return shellPage({
    title: page.title, theme, fonts, css: TEXT_CSS, script: TEXT_SCRIPT, bodyClass: page.busy ? "is-busy" : "",
    body: `<header>${doorHtml(page.door, page.icon)}<div class="words" role="status"><h1 id="heading">${shownHtml(page.heading)}</h1><p class="lead" id="lead">${shownHtml(page.lead ?? "")}</p></div></header>
${steps}<section class="details" aria-labelledby="details-label"><div class="details-head"><h2 id="details-label">${shownHtml(page.detailsLabel)}</h2><button type="button" data-press="copy" id="copy">Copy</button></div><pre tabindex="0">${shownHtml(page.details)}</pre></section>
<footer>${buttons}</footer>`,
  });
}

const START_CSS = `
body{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0 40px 14px;text-align:center;-webkit-app-region:drag}
.doors{display:flex;align-items:flex-end;gap:11px}
.doors svg{display:block;overflow:visible;animation:door-comes .18s ease-out both}
${DOOR_ROW.map((_, i) => `.doors svg:nth-child(${i + 1}){animation-delay:${150 + i * 180}ms}`).join("\n")}
/* The doors come in one after the other, once. */
@keyframes door-comes{from{opacity:0;transform:translateY(4px)}}
.logo{display:block;height:30px;margin-top:36px}
:root[data-theme="dark"] .logo{filter:invert(1)}
.logo-words{margin-top:36px;font-size:22px;line-height:30px;font-weight:500}
#status{margin-top:10px;color:var(--muted)}
/* Out of the flow, so the doors stay where they are when the second line comes. */
.said{position:relative}
#detail{position:absolute;top:100%;left:50%;width:330px;margin:2px 0 0 -165px;font-size:13px;color:var(--muted);opacity:0;transition:opacity .18s}
#detail.is-shown{opacity:1}
`;

/** The start window. logo is the app's word mark as a data address; without one its name stands there in words. */
export function startPage(status: string, theme: ShellTheme, fonts: ShellFonts, logo: string): string {
  return shellPage({
    title: "exxperts", theme, fonts, css: START_CSS,
    body: `<div class="doors" aria-hidden="true">${DOOR_ROW.join("")}</div>
${logo ? `<img class="logo" src="${logo}" alt="exxperts" draggable="false">` : `<div class="logo-words">exxperts</div>`}
<div class="said" role="status"><p id="status">${shownHtml(status)}</p><p id="detail"></p></div>`,
    script: `
window.render = (s) => {
  document.getElementById("status").textContent = s.status;
  const detail = document.getElementById("detail");
  detail.textContent = s.detail;
  detail.classList.toggle("is-shown", s.detail !== "");
};
`,
  });
}
