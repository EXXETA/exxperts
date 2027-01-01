// Immediate launch feedback. The main window cannot exist until the server
// answers /healthz, which on a cold first start (fresh install, cold
// TypeScript loader, antivirus scanning every file it touches) can take a
// minute or more. Without this window that whole stretch is dead air: no
// window, no tray, nothing in the taskbar, and the launch reads as a hang.
// This small window appears before the server is spawned and is swapped for
// the real app window once the page has loaded.
import { BrowserWindow } from "electron";
import { startPage } from "./shell-page";
import { canvasColour, loadShellPage, shellFonts, shellLogo, shellTheme, showWhenDrawn, tellPage } from "./shell-window";

let bootWin: BrowserWindow | null = null;
let shown = false;
let finished = false;
const STARTING = "Starting";
let words = { status: STARTING, detail: "" };
let patience: NodeJS.Timeout | null = null;

// A start is mostly over in a few seconds, and then one word is enough. Only
// a start that takes longer than this says why.
const PATIENCE_MS = 8000;
const FIRST_START = "The first start after installing can take a minute.";

// onDismissed fires only when the USER closes the window while startup is
// still in flight (closing the only visible surface of a not-yet-started app
// means "abort the launch"), never when the shell retires it itself.
// inactive shows it without taking the front from the app in use.
export function showBootWindow(onDismissed: () => void, options: { inactive?: boolean } = {}): void {
  const win = new BrowserWindow({
    width: 440,
    height: 360,
    title: "exxperts",
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: canvasColour(),
    show: false,
    autoHideMenuBar: true,
    // On macOS the window is all page, with the window buttons on it, as the
    // app's own window is; the page is its drag region.
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const } : {}),
    webPreferences: { sandbox: true },
  });
  win.setMenuBarVisibility(false);
  showWhenDrawn(win, options.inactive);
  loadShellPage(win, startPage(words.status, shellTheme(), shellFonts(), shellLogo()));
  win.on("closed", () => {
    if (patience) clearTimeout(patience);
    bootWin = null;
    if (!finished) onDismissed();
  });
  bootWin = win;
  setBootStatus();
  shown = true;
}

// What the start is doing, in one short line, and under it, for a start that
// takes long, a calmer second one. Only the starting itself is worth that
// line: a question that waits for its answer is not a slow start.
export function setBootStatus(status = STARTING, detail = ""): void {
  words = { status, detail };
  if (patience) clearTimeout(patience);
  patience = bootWin && status === STARTING && !detail ? setTimeout(() => setBootStatus(STARTING, FIRST_START), PATIENCE_MS) : null;
  if (bootWin) tellPage(bootWin, `window.render(${JSON.stringify(words)})`);
}

// Retire the window without triggering the dismissed-by-user path. Called
// both on success (the real window took over) and on startup failure (the
// error window took over).
export function closeBootWindow(): void {
  finished = true;
  if (bootWin && !bootWin.isDestroyed()) bootWin.close();
  bootWin = null;
}

export function bootWindowWasShown(): boolean {
  return shown;
}

export function bootWindowOpen(): boolean {
  return bootWin !== null && !bootWin.isDestroyed();
}
