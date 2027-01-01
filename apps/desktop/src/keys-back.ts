// On a Mac a panel takes the keys while another program stays in front. If the app then comes to the front, by a press into one
// of its other windows, the system leaves it without a window that has the keys: letters arrive, but copy, paste, select all
// and close do nothing until another program was in front. A window that takes the keys in the very moment the app comes to
// the front keeps that from happening; a moment later it is too late. Only a Mac tells of that moment.
import { app, BrowserWindow, screen } from "electron";

const panels = new WeakSet<BrowserWindow>();
/** The app's windows, the one that had the keys last first. */
let used: BrowserWindow[] = [];
/** The person was in a window of the app's own, not only in a panel, since they last were in another program. */
let ours = false;

app.on("did-resign-active", () => { ours = false; });
// With another program in front the system names one of the app's windows too, as the app is hidden and shown again below: nobody was in it.
app.on("browser-window-focus", (_event, win) => { if (process.platform === "darwin" && !panels.has(win) && app.isActive()) ours = true; used = [win, ...used.filter((other) => other !== win && !other.isDestroyed())]; });
app.on("did-become-active", () => {
  const held = BrowserWindow.getFocusedWindow();
  if (held && !panels.has(held)) ours = true;
  if (!held || !panels.has(held)) return;
  const all = [...new Set([held, ...used, ...BrowserWindow.getAllWindows()])]
    .filter((win) => !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocusable());
  const windows = all.filter((win) => !panels.has(win));
  const at = screen.getCursorScreenPoint();
  // A panel lies over the app's other windows: a press into it brings none of them forward.
  const pressed = [...all.filter((win) => panels.has(win)), ...windows].find((win) => {
    const { x, y, width, height } = win.getBounds();
    return at.x >= x && at.x < x + width && at.y >= y && at.y < y + height;
  });
  (pressed ?? windows[0])?.focus();
});

/** Gone from the screen so long, the app lets the other program have the front. */
const AWAY_MS = 150;
/**
 * A panel that is closed over another program gives it its place back: a Mac would bring the app's next window over it,
 * as nobody asked for. In full screen that window has a screen of its own, and stays as it is.
 */
export function givesPlaceBack(panel: BrowserWindow): void {
  if (process.platform !== "darwin") return;
  panel.on("close", () => {
    if (ours) return;
    panel.once("closed", () => {
      if (!app.isActive() || BrowserWindow.getAllWindows().some((win) => win.isFullScreen())) return;
      app.hide();
      setTimeout(() => app.show(), AWAY_MS);
    });
  });
}

/** Said of every panel that may take the keys. */
export function takesKeysAlone(panel: BrowserWindow): void {
  panels.add(panel);
}
