// A room's chat in a window of its own (apps/web-ui/src/desktop/room-window.tsx), beside the app's. Each room has one at
// most; asked for again it comes to the front. It opens where that room's window was last.
import fs from "node:fs";
import path from "node:path";
import { app, BrowserWindow, screen, type Rectangle } from "electron";
import { SERVER_ORIGIN } from "./server";
import { keepsWindowsInFront } from "./linux";
import { canvasColour, followTheme, onceDrawn, windowsButtons } from "./shell-window";
import { overOthers } from "./over-others";
import { exactly, toKeep } from "./window-state";

const SIZE = { width: 480, height: 720 };
const open = new Map<string, BrowserWindow>();
/** Messages begun in the app's window, for a room's window whose chat can't take them yet. */
const waiting = new Map<BrowserWindow, string[]>();

export const roomWindows = (): BrowserWindow[] => [...open.values()].filter((win) => !win.isDestroyed());

const placesFile = () => path.join(app.getPath("userData"), "room-windows.json");
/** More rooms than this have had a window: the oldest place is forgotten. */
const PLACES_KEPT = 40;

function readPlaces(): Record<string, Rectangle> {
  try {
    const kept: unknown = JSON.parse(fs.readFileSync(placesFile(), "utf8"));
    return kept && typeof kept === "object" ? kept as Record<string, Rectangle> : {};
  } catch {
    return {};
  }
}

function keepPlace(roomId: string, bounds: Rectangle): void {
  const { [roomId]: _old, ...others } = readPlaces();
  const all = Object.entries({ ...others, [roomId]: bounds }).slice(-PLACES_KEPT);
  try {
    fs.writeFileSync(placesFile(), JSON.stringify(Object.fromEntries(all)));
  } catch {
    // It opens at the usual place then.
  }
}

/** Whether enough of it is on a screen that is there now to take hold of it. */
const inSight = (at: Rectangle): boolean => [at.x, at.y, at.width, at.height].every(Number.isFinite) && screen.getAllDisplays().some(({ workArea: area }) => at.x < area.x + area.width - 80 && at.x + at.width > area.x + 80 && at.y >= area.y && at.y < area.y + area.height - 40);

/** Over the app's window at its right, each a step further than the one before, inside the screen. */
function firstPlace(from: BrowserWindow | null): Rectangle {
  const base = from && !from.isDestroyed() ? from.getBounds() : screen.getPrimaryDisplay().workArea;
  const { workArea } = screen.getDisplayMatching(base), step = 28 * (open.size % 6);
  const height = Math.min(SIZE.height, workArea.height - 48);
  const x = base.x + base.width - SIZE.width - 56 - step, y = base.y + 72 + step;
  return { width: SIZE.width, height, x: Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - SIZE.width)), y: Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - height)) };
}

/** What waits for this window, once: its chat takes it now. */
export function begunFor(win: BrowserWindow): string[] {
  const words = waiting.get(win) ?? [];
  waiting.delete(win);
  return words;
}

/** The chat in a window that is open takes it at once, or finds it here when it can. */
async function handOver(win: BrowserWindow, begun: string): Promise<void> {
  waiting.set(win, [...waiting.get(win) ?? [], begun]);
  const ready = await win.webContents.executeJavaScript("typeof window.exxpertsBegun === 'function'").catch(() => false);
  if (!ready || win.isDestroyed()) return;
  for (const words of begunFor(win)) void win.webContents.executeJavaScript(`window.exxpertsBegun(${JSON.stringify(words)})`).catch(() => undefined);
}

/** `begun`: the message begun in the app's window, which goes on in this one. `unused` gets it back if the window closes first. */
export function openRoomWindow(roomId: string, from: BrowserWindow | null, wire: (created: BrowserWindow) => void, begun: string | undefined, unused: (begun: string) => void): void {
  const there = open.get(roomId);
  if (there && !there.isDestroyed()) {
    if (begun) void handOver(there, begun);
    if (there.isMinimized()) there.restore();
    there.show();
    there.focus();
    return;
  }
  const kept = readPlaces()[roomId];
  const win = new BrowserWindow({
    ...(kept && inSight(kept) ? kept : firstPlace(from)),
    minWidth: 360,
    minHeight: 400,
    show: false,
    title: "exxperts",
    backgroundColor: canvasColour(),
    autoHideMenuBar: true,
    fullscreenable: false,
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 17 }, titleBarOverlay: { height: 48 } } : {}),
    ...(process.platform === "win32" ? { titleBarStyle: "hidden" as const, titleBarOverlay: { ...windowsButtons(), height: 48 } } : {}),
    webPreferences: { sandbox: true, spellcheck: true, preload: path.join(__dirname, "preload.js") },
  });
  if (kept && inSight(kept)) exactly(win, kept);
  open.set(roomId, win);
  if (begun) waiting.set(win, [begun]);
  followTheme(win, () => { if (process.platform === "win32") win.setTitleBarOverlay({ ...windowsButtons(), height: 48 }); });
  wire(win);
  onceDrawn(win, () => win.show());
  win.on("close", () => keepPlace(roomId, toKeep(win, win.getNormalBounds())));
  win.on("closed", () => {
    if (open.get(roomId) === win) open.delete(roomId);
    begunFor(win).forEach(unused);
  });
  void win.loadURL(`${SERVER_ORIGIN}/?small&own#/room/${encodeURIComponent(roomId)}`).catch(() => { if (!win.isDestroyed()) win.destroy(); });
}

/** Stays over all other windows, or no longer; null only asks. Answers null where the system doesn't let it. */
export function keepOnTop(win: BrowserWindow, on: unknown): boolean | null {
  if (!keepsWindowsInFront()) return null;
  if (typeof on === "boolean") overOthers(win, on, "floating");
  return win.isAlwaysOnTop();
}

/** The server went, or the app: no chat in them has anybody to talk to. */
export function closeRoomWindows(): void {
  for (const win of roomWindows()) win.close();
}
