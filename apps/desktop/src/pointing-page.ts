// What lies over the screen while the person points at something: a clear page with the room's pointer and door, which puts a
// frame and a name on the part under it, or shows the frame they draw. It knows nothing of what stands below it, only where
// that part is and what it is called.
import { createHash } from "node:crypto";
import type { ShellFonts } from "./shell-page";

/** The door beside the pointer, in points. */
export const DOOR_AT_POINTER = 26;

const CSS = `
*{box-sizing:border-box}
:root{--colour:#5b5fc7;--ink:#fff}
html,body{margin:0;height:100%;overflow:hidden;background:transparent;cursor:none;user-select:none;-webkit-font-smoothing:antialiased}
body{font:500 13px/18px "Sen",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
#still{position:fixed;inset:0;pointer-events:none;width:100%;height:100%;object-fit:contain}
#still:not([src]){display:none}
.lit{position:fixed;left:0;top:0;border-radius:8px;opacity:0;pointer-events:none;background:linear-gradient(rgba(255,255,255,.07),rgba(255,255,255,.07)),color-mix(in srgb,var(--colour) 22%,transparent);box-shadow:inset 0 0 0 2px var(--colour),0 0 0 1.5px rgba(255,255,255,.8);transition:opacity .1s,transform .1s cubic-bezier(.2,.8,.2,1),width .1s cubic-bezier(.2,.8,.2,1),height .1s cubic-bezier(.2,.8,.2,1)}
.lit.is-on{opacity:1}
.is-bare .lit{background:none}
.lit.is-drawn{transition:none;border-radius:4px}
#tag{position:fixed;left:0;top:0;display:flex;align-items:center;gap:7px;max-width:min(420px,100vw - 16px);height:28px;padding:0 11px 0 7px;border-radius:9px;background:rgba(22,22,24,.94);color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.22);white-space:nowrap;opacity:0;pointer-events:none}
#tag.is-on{opacity:1}
#tag img{width:18px;height:18px}
#tag img:not([src]){display:none}
#tag img:not([src])+b{margin-left:4px}
#tag b{font-weight:700}
#tag span{overflow:hidden;text-overflow:ellipsis;color:#b9b9c2}
#pointer,#beside{position:fixed;left:0;top:0;pointer-events:none;will-change:transform}
#pointer svg{position:absolute;left:-3px;top:-3px;overflow:visible;filter:drop-shadow(0 1px 3px rgba(0,0,0,.35))}
#pointer path{fill:var(--colour);stroke:#fff;stroke-width:1.8;stroke-linejoin:round}
#beside{display:flex;align-items:center;gap:7px}
#beside img{width:${DOOR_AT_POINTER}px;height:${DOOR_AT_POINTER}px}
#beside img:not([src]){display:none}
#says{padding:4px 11px;border-radius:99px;background:var(--colour);color:var(--ink);white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.2);transition:opacity .25s}
#says.is-said{opacity:0}
#beside.is-left{flex-direction:row-reverse}
.is-away #pointer,.is-away #beside,.is-hidden .lit,.is-hidden #tag,.is-hidden #pointer,.is-hidden #beside{opacity:0;transition:none}
@keyframes grows-small{from{scale:2.54}to{scale:1}}
.from-desk #beside img{animation:grows-small .32s cubic-bezier(.3,.7,.2,1) both}
@media (prefers-reduced-motion:reduce){.lit{transition:none}.from-desk #beside img{animation:none}}
@media (forced-colors:active){.lit{border:2px solid Highlight}#tag,#says{border:1px solid CanvasText}}
`;

const SCRIPT = `
const by = (id) => document.getElementById(id), root = document.documentElement;
const lit = by("lit"), tag = by("tag"), says = by("says"), still = by("still"), me = by("pointer"), beside = by("beside"), calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
let from = null, held = false, at = null, behind = null, said = null, lights = false, soon = false, whole = false, toldTable = false;
const size = (of, rect) => { of.style.transform = "translate(" + rect.x + "px," + rect.y + "px)"; of.style.width = rect.width + "px"; of.style.height = rect.height + "px"; };
const put = (rect) => { if (rect) size(lit, rect); lit.classList.toggle("is-on", !!rect); };
const between = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
const spot = (event) => ({ x: event.clientX, y: event.clientY });
/** The name stands over the part, or in it where the screen ends. */
const name = (rect, is) => {
  const ofTable = "All of the table. ↓ takes less", table = !!rect && !!is && is.table;
  if (table && !toldTable) { toldTable = true; hint(ofTable); }
  if (!table && says.textContent === ofTable) says.classList.add("is-said");
  tag.classList.toggle("is-on", !!rect && !!is);
  if (!rect || !is) return;
  if (is.icon) { if (tag.firstElementChild.src !== is.icon) tag.firstElementChild.src = is.icon; } else tag.firstElementChild.removeAttribute("src");
  tag.children[1].textContent = is.app;
  tag.children[2].textContent = is.name;
  const above = rect.y - tag.offsetHeight - 6;
  tag.style.transform = "translate(" + Math.max(8, Math.min(rect.x, innerWidth - tag.offsetWidth - 8)) + "px," + Math.max(8, above >= 8 ? above : rect.y + 8) + "px)";
};
const hint = (words) => {
  says.textContent = words ? words : soon ? "Reading the page…" : whole ? "Press to take all of it, or draw a frame" : lights ? "Point at anything, press to ask" : "Draw a frame around what you mean";
  says.classList.remove("is-said");
  clearTimeout(said);
  if (lights && !soon) said = setTimeout(() => says.classList.add("is-said"), 3500);
};
const follow = () => {
  if (!at) return;
  const left = at.x > innerWidth - 60 - (says.classList.contains("is-said") ? 0 : says.offsetWidth), to = { x: left ? at.x - beside.offsetWidth - 4 : at.x + 16, y: Math.min(at.y + 14, innerHeight - 30) };
  beside.classList.toggle("is-left", left);
  // The door comes a little after the pointer.
  behind = !behind || calm ? to : { x: behind.x + (to.x - behind.x) * 0.38, y: behind.y + (to.y - behind.y) * 0.38 };
  beside.style.transform = "translate(" + behind.x + "px," + behind.y + "px)";
  if (Math.abs(behind.x - to.x) + Math.abs(behind.y - to.y) > 0.3) requestAnimationFrame(follow);
};
let going = false;
const move = (to) => {
  // Once picked, the pointer is the system's own again: on a Mac the page still hears it now and then.
  if (document.body.classList.contains("is-kept")) return;
  at = to;
  document.body.classList.remove("is-away");
  me.style.transform = "translate(" + to.x + "px," + to.y + "px)";
  if (!going) { going = true; requestAnimationFrame(() => { going = false; follow(); }); }
};
window.face = (is) => { root.style.setProperty("--colour", is.colour); root.style.setProperty("--ink", is.ink); if (is.solid) beside.firstElementChild.src = is.solid; else beside.firstElementChild.removeAttribute("src"); };
window.begin = (spot, desk, adding) => { held = adding; if (desk) document.body.classList.add("from-desk"); if (spot) move(spot); hint(); };
window.light = (rect, is) => { if (!from || !from.moved) { lit.classList.remove("is-drawn"); put(rect); name(rect, is); } };
window.words = (can, comes) => { if (can !== lights || comes !== soon) { lights = can; soon = comes; hint(); } };
window.hide = (on) => { document.body.classList.toggle("is-hidden", on !== false); if (on === false && !held) pointer.enough(); };
window.more = (rect) => { const one = lit.cloneNode(); one.id = ""; one.classList.add("is-on"); size(one, rect); lit.classList.remove("is-on"); name(null); document.body.insertBefore(one, lit); };
window.keep = (rect, is, bare) => {
  document.body.classList.toggle("is-bare", bare);
  document.body.classList.remove("is-hidden");
  document.body.classList.add("is-kept");
  document.body.style.cursor = "default";
  lit.classList.remove("is-drawn");
  put(rect);
  name(rect, is);
  document.body.classList.add("is-away");
};
window.still = (picture, rect, all) => {
  still.src = picture;
  Object.assign(still.style, { left: rect.x + "px", top: rect.y + "px", width: rect.width + "px", height: rect.height + "px" });
  whole = all;
  hint();
};
addEventListener("pointermove", (event) => {
  held = event.metaKey || event.ctrlKey;
  const now = spot(event);
  move(now);
  if (!from) return pointer.at(now);
  if (!from.moved && Math.hypot(now.x - from.x, now.y - from.y) < 6) return;
  from.moved = true;
  lit.classList.add("is-drawn");
  put(between(from, now));
  name(null);
});
document.addEventListener("pointerleave", () => { if (!from && !document.body.classList.contains("is-kept")) document.body.classList.add("is-away"); });
addEventListener("pointerdown", (event) => { if (event.button === 0) { from = spot(event); root.setPointerCapture(event.pointerId); } else pointer.stop(); });
addEventListener("pointerup", (event) => {
  if (!from) return;
  const start = from, end = spot(event), more = held = event.metaKey || event.ctrlKey;
  from = null;
  if (start.moved) pointer.frame(start, end, more); else pointer.press(end, more);
});
addEventListener("pointercancel", () => { from = null; put(null); });
addEventListener("contextmenu", (event) => event.preventDefault());
let rolled = 0;
addEventListener("wheel", (event) => {
  rolled += event.deltaY;
  if (Math.abs(rolled) < 40) return;
  pointer.more(rolled < 0 ? 1 : -1);
  rolled = 0;
}, { passive: true });
addEventListener("keydown", (event) => {
  held = event.metaKey || event.ctrlKey;
  if (event.key === "Escape") pointer.stop();
  else if (event.key === "Tab") { event.preventDefault(); if (!event.repeat) pointer.room(event.shiftKey ? -1 : 1); }
  else if (event.key === "ArrowUp") pointer.more(1);
  else if (event.key === "ArrowDown") pointer.more(-1);
  else if (event.key === "Enter" && !event.repeat) pointer.press(at, event.metaKey || event.ctrlKey);
});
addEventListener("keyup", (event) => { if (event.key !== "Meta" && event.key !== "Control") return; held = false; pointer.enough(); });
`;

export function pointingPage(fonts: ShellFonts): string {
  const policy = `default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'sha256-${createHash("sha256").update(SCRIPT).digest("base64")}'; base-uri 'none'; form-action 'none'`;
  const faces = ([400, 500, 700] as const).map((weight) => (fonts[weight] ? `@font-face{font-family:"Sen";font-weight:${weight};src:url("${fonts[weight]}")}` : "")).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>Point at something</title><style>${faces}${CSS}</style></head>
<body class="is-away"><img id="still" alt=""><div id="lit" class="lit"></div><div id="tag"><img alt=""><b></b><span></span></div><div id="beside"><img alt=""><div id="says" role="status"></div></div><div id="pointer"><svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><path d="M3 3l19 7.4-8.3 3.1L10.5 22z"/></svg></div><script>${SCRIPT}</script></body></html>`;
}
