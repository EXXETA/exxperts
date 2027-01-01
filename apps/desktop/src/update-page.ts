// What the update window says and how it is drawn, from "there is a new
// version" to "opening again": one page for all of it, so that a person sees one
// window that changes and not a box, then a window, then another box. Pure and
// free of electron so a unit test runs it on its own (scripts/update-page.test.mjs).
//
// Every string is built here from the parsed version numbers, the numbers the
// download reports and our own sentences. The one exception is the reason of a
// failure, which is the library's own first line, shown as plain text.
import { iconHtml, shellPage, type ShellButton, type ShellFonts, type ShellTheme } from "./shell-page";

export type UpdateChoice = "install" | "download-page" | "try-again" | "later" | "news";

export type UpdateView = {
  state: "looking" | "newest" | "offer" | "checking" | "downloading" | "installing" | "failed";
  title: string;
  line: string;
  /** A second, quieter line: what is interrupted, or the reason of a failure. */
  note?: string;
  /** How far the download is, 0 to 100; null draws a bar that only shows that something happens; none draws no bar. */
  percent?: number | null;
  amount?: string;
  time?: string;
  /** The last one is the one the window is for. */
  buttons: readonly ShellButton[];
  /** Stands apart from the buttons, at the left: something to read, no answer. */
  aside?: ShellButton;
};

const LATER: ShellButton = { press: "later", label: "Later" };
const KEPT = "Your rooms stay as they are.";
const TRY_LATER = "Check your internet connection, or try again later.";

const MB = 1024 * 1024;
const megabytes = (n: number) => Math.max(1, Math.round(n / MB));

export const lookingView = (): UpdateView => ({
  state: "looking", title: "Looking for a new version", line: "This takes a moment.", percent: null, buttons: [{ press: "later", label: "Cancel" }],
});

export const newestView = (current: string): UpdateView => ({
  state: "newest", title: "You have the newest version", line: `This is exxperts ${current}.`, buttons: [{ press: "later", label: "OK", main: true }],
});

/** `windows`: the installer runs by itself there, which takes longer. */
export const offerView = (version: string, { atWork = "", windows = false } = {}): UpdateView => ({
  state: "offer",
  title: `exxperts ${version} is here`,
  line: `exxperts downloads it, closes and opens again by itself.${windows ? " This can take a few minutes." : ""} ${KEPT}`,
  ...(atWork ? { note: atWork } : {}),
  buttons: [LATER, { press: "install", label: "Install and restart", main: true }],
  aside: { press: "news", label: "What's new" },
});

/**
 * For a copy that can't replace itself: the zip for Windows, the packages for
 * Linux and a build of one's own. `file` is how the right file's name ends
 * where the page holds more than one for that system.
 */
export const byHandView = (version: string, file: ".deb" | ".AppImage" | null = null): UpdateView => ({
  state: "offer",
  title: `exxperts ${version} is here`,
  line: `${file === ".deb" ? "The download page opens in your browser. Take the file that ends in .deb, quit exxperts and install it like the first time."
    : file === ".AppImage" ? "The download page opens in your browser. Take the file that ends in .AppImage, quit exxperts and put it in place of the old one."
      : "The download opens in your browser. Quit exxperts before you install it."} ${KEPT}`,
  buttons: [LATER, { press: "download-page", label: file ? "Open download page" : "Download", main: true }],
});

const CANCEL: ShellButton = { press: "later", label: "Cancel" };

export const checkingView = (version: string): UpdateView => ({
  state: "checking", title: `Updating to ${version}`, line: "Checking for the update", percent: null, buttons: [CANCEL],
});

export const downloadingView = (version: string, transferredBytes: number, totalBytes: number, timeLeft: string | null): UpdateView => ({
  state: "downloading",
  title: `Updating to ${version}`,
  line: "Downloading the update",
  percent: totalBytes > 0 ? Math.min(100, Math.max(0, (transferredBytes / totalBytes) * 100)) : 0,
  amount: `${megabytes(transferredBytes)} of ${megabytes(totalBytes)} MB`,
  time: timeLeft ?? "",
  buttons: [CANCEL],
});

export const installingView = (version: string, windows: boolean): UpdateView => ({
  state: "installing",
  title: `Updating to ${version}`,
  line: windows ? "exxperts closes now and opens again by itself in a few minutes." : "exxperts closes now and opens again by itself in a few seconds.",
  percent: null,
  buttons: [],
});

/** The reason's first words. Checksums and the signature's raw data follow them, and whoever helps finds all of it under What's wrong (health.ts). */
const shortReason = (reason: string): string => {
  const words = reason.replace(/(?:, expected |: publisherNames: ).*$/s, "");
  return words.length > 140 ? `${words.slice(0, 139).trimEnd()}…` : words;
};

export type UpdateFailure = "check-failed" | "check-for-updates-failed" | "download-failed";

/** `current` is the version that goes on running and `reason` says why in the library's own words. */
export function failedView(kind: UpdateFailure, version: string, current: string, reason = ""): UpdateView {
  const tryAgain: ShellButton = { press: "try-again", label: "Try again", main: true };
  const page = (main: boolean): ShellButton => ({ press: "download-page", label: "Open download page", ...(main ? { main } : {}) });
  const words = kind === "check-for-updates-failed" ? { title: "exxperts couldn't look for a new version", line: TRY_LATER, buttons: [LATER, tryAgain] }
    : kind === "check-failed" ? { title: "exxperts couldn't get the update", line: `${TRY_LATER} Until then you keep ${current}.`, buttons: [LATER, page(false), tryAgain] }
      : { title: "The update could not be installed", line: `You keep ${current}. You can download ${version} and install it yourself.`, buttons: [LATER, page(true)] };
  return { state: "failed", ...words, ...(reason ? { note: shortReason(reason) } : {}) };
}

export const UPDATE_WIDTH = 440;

const CSS = `
body{height:auto;overflow:hidden;-webkit-app-region:drag}
/* A window without a frame of its own, on the systems that draw none round it. The edge would take over the body's
   drag, and coming after the buttons it would take every press from them. */
body.is-edged::after{content:"";position:fixed;inset:0;border:1px solid var(--line);pointer-events:none;-webkit-app-region:none}
main{width:${UPDATE_WIDTH}px;padding:26px 24px 20px}
.head{display:flex;gap:16px}
.icon{width:44px;height:44px;border-radius:10px}
.words{min-width:0;flex:1;user-select:text;cursor:auto}
h1{font-size:16px;line-height:22px;font-weight:500;overflow-wrap:anywhere}
#state{margin-top:3px;font-size:13px;line-height:19px;color:var(--soft)}
#note{margin-top:8px;font-size:13px;line-height:19px;color:var(--muted);overflow-wrap:anywhere}
.failed #note{font-size:12px}
#note:empty,.numbers:not(:has(span:not(:empty))){display:none}
.progress{margin-top:16px}
.track{height:4px;border-radius:2px;background:var(--line);overflow:hidden}
.fill{width:0;height:4px;border-radius:2px;background:var(--main);transition:width .18s linear}
.is-open .fill{width:26%;animation:sweep 1.6s ease-in-out infinite;transition:none}
@keyframes sweep{from{transform:translateX(-100%)}to{transform:translateX(385%)}}
@media (prefers-reduced-motion:reduce){.is-open .fill{width:100%;opacity:.35}}
.numbers{display:flex;justify-content:space-between;margin-top:8px;font-size:12px;line-height:16px;color:var(--muted);font-variant-numeric:tabular-nums}
footer{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:20px}
footer:empty,[hidden]{display:none}
button{-webkit-app-region:no-drag}
.aside{margin-right:auto;margin-left:-10px;padding:0 10px;background:none;color:var(--muted);font-weight:400}
.aside:hover{background:var(--hover);color:var(--text)}
`;

// render() takes the whole view and answers how tall the page is, which the
// window then is too. Buttons are made anew only when others are wanted: a
// press must not fall between two reports of the same download.
const SCRIPT = `
const at = (id) => document.getElementById(id);
let made = "";
window.render = (v) => {
  document.body.classList.remove(...["looking", "newest", "offer", "checking", "downloading", "installing", "failed"]);
  document.body.classList.add(v.state);
  at("title").textContent = v.title;
  at("state").textContent = v.line;
  at("note").textContent = v.note || "";
  const bar = v.percent !== undefined;
  at("progress").hidden = !bar;
  at("progress").classList.toggle("is-open", v.percent === null);
  at("fill").style.width = typeof v.percent === "number" ? v.percent + "%" : "";
  at("amount").textContent = v.amount || "";
  at("time").textContent = v.time || "";
  const wanted = JSON.stringify([v.aside, v.buttons]);
  if (wanted !== made) {
    made = wanted;
    const button = (b, kind) => {
      const made = document.createElement("button");
      made.type = "button";
      made.dataset.press = b.press;
      made.textContent = b.label;
      if (kind) made.className = kind;
      return made;
    };
    at("foot").replaceChildren(...(v.aside ? [button(v.aside, "aside")] : []), ...v.buttons.map((b) => button(b, b.main ? "is-main" : "")));
  }
  return Math.ceil(document.querySelector("main").getBoundingClientRect().height);
};
addEventListener("keydown", (event) => {
  const press = event.key === "Escape" ? document.querySelector('[data-press="later"]')
    : event.key === "Enter" && document.activeElement === document.body ? document.querySelector(".is-main") : null;
  if (press) { event.preventDefault(); press.click(); }
});
`;

/** `icon`: the app's picture as a data address, or none. */
export function updatePage(theme: ShellTheme, fonts: ShellFonts, { icon, edged }: { icon: string; edged: boolean }): string {
  return shellPage({
    title: "exxperts update", theme, fonts, css: CSS, script: SCRIPT, bodyClass: edged ? "is-edged" : "",
    body: `<main>
<div class="head">${icon && iconHtml(icon)}
<div class="words" role="status"><h1 id="title"></h1><p id="state"></p><p id="note"></p></div></div>
<div class="progress" id="progress" hidden><div class="track"><div class="fill" id="fill"></div></div><div class="numbers"><span id="amount"></span><span id="time"></span></div></div>
<footer id="foot"></footer>
</main>`,
  });
}
