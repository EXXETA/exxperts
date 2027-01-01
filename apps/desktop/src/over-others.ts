import type { BrowserWindow } from "electron";

type Level = "floating" | "modal-panel";
/**
 * Keeps a window over other programs' windows, or no longer. On a Mac `level` says where among them.
 * On Windows those levels put a window right behind the taskbar (Electron), and Windows takes the taskbar itself from the
 * top while any window fills the screen: a film, a presentation, a browser after F11. The window then fell behind
 * everything, for good, instead of standing over it. "pop-up-menu" is the first level that leaves the taskbar out of it.
 */
export function overOthers(win: BrowserWindow, on: boolean, level: Level): void {
  win.setAlwaysOnTop(on, process.platform === "win32" ? "pop-up-menu" : level);
}
