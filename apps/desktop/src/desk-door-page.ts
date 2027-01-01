// The page of the door on the screen (desk-door.ts): the door alone, on nothing. It is moved by dragging and pressed to point.
import { createHash } from "node:crypto";

const CSS = `
html,body{margin:0;height:100%;overflow:hidden;background:transparent;user-select:none;cursor:pointer}
button{display:grid;place-items:center;width:100%;height:100%;margin:0;padding:0;border:0;background:none;cursor:inherit}
img,svg{grid-area:1/1;width:66px;height:66px;transition:transform .16s cubic-bezier(.2,.8,.2,1);pointer-events:none}
button:not(.is-drawn) img,.is-drawn svg,.is-new svg{visibility:hidden}
.is-whole img{width:84px;height:84px}
button:hover :is(img,svg){transform:scale(1.05)}
.is-held{cursor:grabbing}
.is-held :is(img,svg){transform:scale(1.02)}
@media (prefers-reduced-motion:reduce){img,svg{transition:none}}
`;

const SCRIPT = `
const button = document.querySelector("button"), picture = button.firstElementChild;
let from = null;
// One that shows what its room does has space round it, for what comes out of its frame. A plain door in the room's
// colour stands there where its picture is missing or doesn't load.
picture.addEventListener("load", () => { button.className = picture.src.startsWith("data:image/svg") ? "is-drawn is-whole" : "is-drawn"; });
picture.addEventListener("error", () => { button.className = ""; });
window.face = (is) => {
  if (is.picture) picture.src = is.picture; else { picture.removeAttribute("src"); button.className = ""; }
  button.style.color = is.colour;
  const asks = "Ask " + is.name + " about your screen";
  button.title = is.says ? is.name + ": " + is.says + "\\n" + asks : asks;
  button.setAttribute("aria-label", button.title);
};
button.addEventListener("pointerdown", (event) => { if (event.button !== 0) return; from = { x: event.screenX, y: event.screenY }; button.setPointerCapture(event.pointerId); door.grab(); });
button.addEventListener("pointermove", (event) => {
  if (!from) return;
  if (!from.moved && Math.hypot(event.screenX - from.x, event.screenY - from.y) < 5) return;
  from.moved = true;
  document.body.classList.add("is-held");
  door.move();
});
button.addEventListener("pointerup", () => {
  if (!from) return;
  const { moved } = from;
  from = null;
  document.body.classList.remove("is-held");
  if (moved) door.drop(); else door.press();
});
button.addEventListener("pointercancel", () => { if (from) door.drop(); from = null; document.body.classList.remove("is-held"); });
addEventListener("contextmenu", (event) => { event.preventDefault(); door.menu(); });
`;

export function deskDoorPage(): string {
  const policy = `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${createHash("sha256").update(SCRIPT).digest("base64")}'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>Door on the screen</title><style>${CSS}</style></head><body><button type="button" class="is-new"><img alt="" draggable="false"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="M20 100V18a14 14 0 0 1 14-14h32a14 14 0 0 1 14 14v82z" fill="#17171a" stroke="currentColor" stroke-width="5.5"/><circle cx="67" cy="73" r="3.5" fill="currentColor"/></svg></button><script>${SCRIPT}</script></body></html>`;
}
