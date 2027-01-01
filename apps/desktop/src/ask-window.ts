// The small window for a question: the page with the words and the rooms
// (apps/web-ui/src/desktop/ask-page.tsx), then the asked room's chat in the
// same window. It stands over the program the person is in and goes when they
// are done, so a question costs no change of place.
import path from "node:path";
import { BrowserWindow, screen } from "electron";
import { givesPlaceBack, takesKeysAlone } from "./keys-back";
import { besideOf, type Rect, type Side } from "./picked";
import { copiedSoFar, letGoOutline, outlined, picturesAreTheirs, pointing, type Picked, type Spot } from "./pointing";
import { SERVER_ORIGIN } from "./server";
import { canvasColour, followTheme, onceDrawn } from "./shell-window";
import { overOthers } from "./over-others";

const ASK = { width: 560, height: 64, highest: 640 };
/** About something pointed at: one line right there, and then a small chat in the same place. */
const BAR = { width: 420, height: 50 };
/** To the edge of the screen, at the least. */
const GAP = 12;
const CHAT = { width: 560, height: 640, least: 320 }, SMALL_CHAT = { width: 420, height: 480 };
/** Kept so long after it was last looked at, words and all; then its memory is given back. */
const KEPT_MS = 5 * 60_000;

let win: BrowserWindow | null = null;
let chatting = false;
let letGo: NodeJS.Timeout | null = null;
/** What the question is about, until it has gone, is let go of or the window is. */
let picked: { /** Its number: shown again it is the same, and the page keeps what the person did with it. */ which: number; all: Picked[]; spot: Spot; roomId: string | null; /** On a Mac: how often something had been copied when it was picked. */ copied: Promise<number | null> } | null = null;
let picks = 0;
/** Which side of it the window stands on. */
let side: Side | null = null;
/** A call begins with this room as soon as the page is there. */
let callWith: string | null = null;
/** Opened for a call, it is as large as the chat from the start, beside the door it was called from. */
let callFrom: Rect | null = null;
/** Moved by the person, it stays where they put it. */
let moved = false;
/** It listens, or the system asks for the microphone: then it stays though the person goes elsewhere. */
let listens = false;

export const askWindow = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null);

/** In points of the screen: made smaller or larger, the app's pages are so here too, and the window goes with its page. */
const zoomed = (size: number): number => Math.ceil(size * (askWindow()?.webContents.getZoomFactor() ?? 1));
const wide = (): number => Math.min(zoomed(picked && outlined() ? BAR.width : ASK.width), screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea.width - 2 * GAP);

const screenOf = (rect: Rect): Rect => screen.getDisplayMatching(rect).workArea;
/** As high as it may be there. */
const high = (height: number, { height: most }: Rect): number => Math.round(Math.min(height, most - 2 * GAP));

/** Beside what was picked, or in the middle of the screen the pointer is on, a little above its centre. Whole on the screen, wherever it is. */
function place(target: BrowserWindow, height: number): void {
  if (callFrom) {
    const { workArea } = screen.getDisplayMatching(callFrom), size = { width: SMALL_CHAT.width, height: high(SMALL_CHAT.height, workArea) };
    const { x, y } = besideOf([callFrom], { x: callFrom.x, y: callFrom.y }, size, workArea);
    return target.setBounds({ x, y, ...size });
  }
  const width = wide();
  if (picked) {
    const { workArea } = screen.getDisplayNearestPoint({ x: Math.round(picked.spot.x), y: Math.round(picked.spot.y) }), { side: stands, ...at } = besideOf(picked.all.map(({ area }) => area), picked.spot, { width, height }, workArea, side);
    side = stands;
    return target.setBounds({ ...at, width, height: high(height, workArea) });
  }
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), tall = high(height, workArea);
  target.setBounds({ x: Math.round(workArea.x + (workArea.width - width) / 2), y: Math.round(workArea.y + Math.max(24, Math.min(workArea.height * 0.2, workArea.height - tall - 24))), width, height: tall });
}

/** Where it is, moved only as far as it would reach over the edge. */
function keepWhole(target: BrowserWindow, width: number, height: number, animate = false): void {
  const at = target.getBounds(), workArea = screenOf(at), tall = high(height, workArea);
  const inside = (from: number, start: number, length: number, size: number) => Math.round(Math.max(start + GAP, Math.min(from, start + length - GAP - size)));
  target.setBounds({ x: inside(at.x, workArea.x, workArea.width, width), y: inside(at.y, workArea.y, workArea.height, tall), width, height: tall }, animate);
}

/** Over the frame on the screen. */
const onTop = (target: BrowserWindow): void => overOthers(target, true, "modal-panel");

function create(wire: (created: BrowserWindow) => void): BrowserWindow {
  const created = new BrowserWindow({
    width: wide(),
    height: picked ? BAR.height : ASK.height,
    useContentSize: true,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: "Ask a room",
    backgroundColor: canvasColour(),
    // A panel takes the keys without bringing the app's other window forward, also over a program in full screen.
    ...(process.platform === "darwin" ? { type: "panel" } : {}),
    webPreferences: { sandbox: true, spellcheck: true, preload: path.join(__dirname, "preload.js") },
  });
  if (process.platform === "darwin") created.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  takesKeysAlone(created);
  givesPlaceBack(created);
  followTheme(created);
  wire(created);
  onTop(created);
  // A question not sent waits; a chat stays until it is closed.
  // Opened right after it was closed, it can lose the keys for a moment and have them back: only one that stays without them goes.
  created.on("blur", () => setTimeout(() => { if (!created.isDestroyed() && !created.isFocused() && !chatting && !listens) hideAsk(); }, 60));
  created.on("will-move", () => { moved = true; });
  created.on("closed", () => {
    if (win !== created) return;
    win = null;
    chatting = listens = moved = false;
    picked = side = callFrom = null;
    letGoOutline();
  });
  onceDrawn(created, () => show(created));
  // The page says so from its first picture on; whom to call it asks here (whomToCall).
  void created.loadURL(`${SERVER_ORIGIN}/ask.html${callFrom ? "#call" : ""}`).catch(() => created.destroy());
  return created;
}

function show(target: BrowserWindow): void {
  if (target.isDestroyed()) return;
  if (letGo) clearTimeout(letGo);
  letGo = null;
  // Its frames went with it: what goes stands in the window itself now.
  if (picked && !outlined()) target.webContents.send("ask:picked-new");
  const { width, height } = target.getBounds();
  // Brought back, it is whole again wherever it was, with its words.
  if (!chatting && !moved) place(target, height);
  else keepWhole(target, width, height);
  target.show();
  target.focus();
}

/** A display went, or shows more or less: what stood on it comes where the person can reach it. */
export function askStaysInReach(): void {
  const back = () => { const open = askWindow(); if (open?.isVisible()) { const { width, height } = open.getBounds(); keepWhole(open, width, height); } };
  screen.on("display-removed", back);
  screen.on("display-metrics-changed", back);
}

/** The keys, or the menu: brings the window, and the keys once more send it away. */
export function toggleAsk(wire: (created: BrowserWindow) => void, byKeys: boolean): void {
  const open = askWindow();
  if (!open) win = create(wire);
  else if (byKeys && open.isVisible() && open.isFocused()) closeAsk();
  else show(open);
}

/** A question about what was picked: a chat still open in the window makes place for it, and goes on in its room. */
export function askAbout(wire: (created: BrowserWindow) => void, about: Omit<NonNullable<typeof picked>, "which" | "copied">): void {
  if (chatting) askWindow()?.destroy();
  picked = { ...about, which: ++picks, copied: copiedSoFar() };
  side = null;
  moved = false;
  const open = askWindow();
  if (!open) win = create(wire);
  else {
    open.setContentSize(wide(), zoomed(BAR.height));
    open.webContents.send("ask:picked-new");
    show(open);
  }
}

/** The small window opens for a call with the room, from the menu of the door that stands at `door`. */
export function callRoom(wire: (created: BrowserWindow) => void, roomId: string, door: Rect | null): void {
  askWindow()?.destroy();
  unpick();
  callWith = roomId;
  callFrom = door;
  win = create(wire);
}
/** Told once. */
export function whomToCall(): string | null { const id = callWith; callWith = null; return id; }

export const whatWasPicked = () => picked;
/** A Mac's picture of it is the person's own to take and paste: one that lay in the clipboard already is something else. "unknown": the system didn't say. */
export async function pastedIsNew(): Promise<"yes" | "no" | "unknown"> {
  if (!picked || !picturesAreTheirs()) return "yes";
  const [before, now] = await Promise.all([picked.copied, copiedSoFar()]);
  return before === null || now === null ? "unknown" : now === before ? "no" : "yes";
}
/** One of it, or all. */
export function unpick(at?: unknown): void {
  // The page counts the person's own picture too, which isn't known here.
  const all = typeof at === "number" ? picked?.all.filter((_, index) => index !== at) ?? [] : [];
  picked = picked && all.length > 0 ? { ...picked, all } : null;
  letGoOutline();
}
export function askListens(on: unknown): void { listens = on === true; }

/** Out of sight while the person points at something; its words stay. */
export function hideAsk(): void {
  if (!pointing()) letGoOutline();
  const open = askWindow();
  if (!open || !open.isVisible()) return;
  open.hide();
  if (letGo) clearTimeout(letGo);
  letGo = setTimeout(() => open.destroy(), KEPT_MS);
  letGo.unref();
}

/** A chat's window goes for good: the room is free for the app's own, where an answer on its way goes on. */
export function closeAsk(): void {
  const open = askWindow();
  if (chatting) return open?.close();
  if (process.platform !== "win32" || !open?.isFocused()) return hideAsk();
  // A window that only hides keeps the keys on Windows. They go to the next one below: that is the program the person was
  // in once this one lies among the others, not over them beside the taskbar.
  open.setAlwaysOnTop(false);
  open.blur();
  hideAsk();
  onTop(open);
}

/** As tall as what the page shows. */
export function sizeAsk(height: unknown): void {
  const open = askWindow();
  if (!open || chatting || typeof height !== "number" || !Number.isFinite(height)) return;
  // The call couldn't begin, and the page is a question after all.
  callFrom = null;
  const tall = zoomed(Math.max(BAR.height, Math.min(ASK.highest, height)));
  if (picked && !moved) place(open, tall);
  else keepWhole(open, wide(), tall);
}

/** The question is on its way: the window grows into the room's chat, beside what was picked where there is room, and can be sized like any other. */
export function askBecomesChat(): void {
  const open = askWindow();
  if (!open || chatting) return;
  chatting = true;
  const about = picked, size = about ? SMALL_CHAT : CHAT, now = open.getBounds(), workArea = screenOf(now), height = Math.min(size.height, workArea.height - 48), animate = process.platform === "darwin";
  const at = about && !moved ? besideOf(about.all.map(({ area }) => area), about.spot, { width: size.width, height }, workArea, side) : null;
  unpick();
  open.setResizable(true);
  open.setMinimumSize(360, CHAT.least);
  // For a call it stands there already.
  if (callFrom) { callFrom = null; return; }
  if (at?.side) open.setBounds({ x: at.x, y: at.y, width: size.width, height }, animate);
  else keepWhole(open, size.width, height, animate);
}
