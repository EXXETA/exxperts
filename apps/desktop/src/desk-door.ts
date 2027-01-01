// A door that stands on the screen over every program, where the person puts it: a press on it starts the pointing
// (ask-screen.ts), and while they point it is the pointer. It is the door of the room asked last, and shows what that room does
// as the doors in the app do. Off until it is turned on.
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, ipcMain, screen, type Menu, type IpcMainEvent } from "electron";
import type { Face } from "./pointing";
import type { MenuRoom } from "./rooms-menu";
import { deskDoorPage } from "./desk-door-page";
import { tellPage } from "./shell-window";
import { overOthers } from "./over-others";

const SIDE = 84;
const file = () => path.join(app.getPath("userData"), "desk-door.json");
interface Kept { on: boolean; x?: number; y?: number; /** Whose door it was last. */ room?: string }
let kept: Kept | null = null;
function read(): Kept {
  if (kept) return kept;
  try {
    const { on, x, y, room } = JSON.parse(fs.readFileSync(file(), "utf8")) as Record<string, unknown>;
    kept = { on: on === true, ...(Number.isFinite(x) && Number.isFinite(y) ? { x: x as number, y: y as number } : {}), ...(typeof room === "string" ? { room } : {}) };
  } catch {
    kept = { on: false };
  }
  return kept;
}
function keep(next: Kept): void {
  kept = next;
  try { fs.writeFileSync(file(), JSON.stringify(next)); } catch { /* It stands so until exxperts is closed. */ }
}

let win: BrowserWindow | null = null, face: Face | null = null, away = false, drawn = false;
/** What its room does, once the page has said it, and what the door's own page was told last. */
let does: { id: string; says: string; picture: string } | null = null, told = "";

export const deskDoorOn = (): boolean => read().on;
export const deskDoorRoom = (): string | null => read().room ?? null;

/** Where it was put, moved onto a screen that is there. At first at the right edge, above the middle: lower down stand the Dock, notices and other programs' own signs. */
function place(): { x: number; y: number } {
  const { x, y } = read(), { workArea } = x === undefined ? screen.getPrimaryDisplay() : screen.getDisplayNearestPoint({ x: x + SIDE / 2, y: y! + SIDE / 2 });
  const inside = (at: number, from: number, length: number) => Math.round(Math.max(from, Math.min(at, from + length - SIDE)));
  return { x: inside(x ?? Infinity, workArea.x, workArea.width - (x === undefined ? 24 : 0)), y: inside(y ?? workArea.y + workArea.height * 0.36, workArea.y, workArea.height) };
}

function show(): void {
  if (!deskDoorOn() || !face || away) return void win?.hide();
  if (!win || win.isDestroyed()) {
    drawn = false;
    told = "";
    const made = win = new BrowserWindow({
      ...place(), width: SIDE, height: SIDE,
      show: false, frame: false, transparent: true, backgroundColor: "#00000000", hasShadow: false, roundedCorners: false,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false,
      title: "Door on the screen",
      ...(process.platform === "darwin" ? { type: "panel" } : {}),
      webPreferences: { sandbox: true, preload: path.join(__dirname, "desk-door-preload.js") },
    });
    overOthers(made, true, "floating");
    if (process.platform === "darwin") made.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    made.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    made.webContents.on("will-navigate", (event) => event.preventDefault());
    made.webContents.once("did-finish-load", () => { drawn = true; tell(); show(); });
    made.on("closed", () => { if (win === made) win = null; });
    void made.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(deskDoorPage())}`).catch(() => undefined);
    return;
  }
  if (drawn && !win.isVisible()) win.showInactive();
}

/** Told only what is new, or the light on it would begin again each time. */
function tell(): void {
  if (!face || !drawn || !win || win.isDestroyed()) return;
  const now = does?.id === face.id ? does : null;
  const words = JSON.stringify({ name: face.name, colour: face.colour, says: now?.says ?? "", picture: now?.picture || face.solid });
  if (words === told) return;
  told = words;
  tellPage(win, `window.face(${words})`);
}

/** Never what the room asks: the door stands there while a screen is shared too. */
const SAYS: Partial<Record<MenuRoom["door"], string>> = { works: "Working", news: "New answer", waits: "Waits for you" };

/** The rooms as the page last told them: one of them may be the door's. */
export function deskDoorSays(rooms: readonly MenuRoom[]): void {
  const room = rooms.find(({ id }) => id === face?.id);
  // Asked for while it was still another room's door, they come without this one's picture.
  if (room?.desk === undefined) return;
  does = { id: room.id, says: SAYS[room.door] ?? "", picture: /^data:image\/svg\+xml;charset=utf-8,[\w%.~!*'()-]+$/.test(room.desk) ? room.desk : "" };
  tell();
}

export function deskDoorFace(next: Face): void {
  face = next;
  if (deskDoorOn() && next.id !== deskDoorRoom()) keep({ ...read(), room: next.id });
  tell();
  show();
}

/** Where it stands on the screen, for what opens beside it. */
export const deskDoorArea = (): Electron.Rectangle | null => (win && !win.isDestroyed() ? win.getBounds() : null);

/** While the person points, the pointer is the door. */
export function deskDoorAway(on: boolean): void {
  away = on;
  show();
}

export function setDeskDoor(on: boolean): void {
  keep({ ...read(), on });
  if (on) show();
  else { win?.destroy(); win = null; }
}

export function startDeskDoor(ways: { press: () => void; menu: () => Promise<Menu> }): void {
  /** Only the door's own page is heard. */
  const mine = (event: IpcMainEvent): boolean => !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
  const hear = (name: string, does: (...words: unknown[]) => void) => ipcMain.on(name, (event: IpcMainEvent, ...words: unknown[]) => {
    if (mine(event)) does(...words);
  });
  // The person moves it themselves: the pointer's place on the screen counts, not the page's.
  let from: { x: number; y: number; at: { x: number; y: number } } | null = null;
  hear("door:grab", () => { const [x = 0, y = 0] = win!.getPosition(); from = { x, y, at: screen.getCursorScreenPoint() }; });
  hear("door:move", () => { if (!from) return; const now = screen.getCursorScreenPoint(); win!.setBounds({ x: from.x + now.x - from.at.x, y: from.y + now.y - from.at.y, width: SIDE, height: SIDE }); });
  hear("door:drop", () => {
    from = null;
    const [x = 0, y = 0] = win!.getPosition();
    keep({ ...read(), x, y });
    const at = place();
    win!.setPosition(at.x, at.y);
  });
  hear("door:press", () => { from = null; ways.press(); });
  hear("door:menu", () => { void ways.menu().then((menu) => { if (win && !win.isDestroyed()) menu.popup({ window: win }); }); });
  const back = () => { if (win && !win.isDestroyed()) { win.setBounds({ ...place(), width: SIDE, height: SIDE }); } };
  screen.on("display-removed", back);
  screen.on("display-metrics-changed", back);
}
