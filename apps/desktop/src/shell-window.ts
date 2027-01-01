// What the shell's windows share on the electron side: the theme they follow,
// the app's own font and word mark, and the answer to a press on their page.
import fs from "node:fs";
import path from "node:path";
import { app, nativeImage, nativeTheme, type BrowserWindow } from "electron";
import { serverRoot } from "./server";
import { COLOURS, PRESS_SCHEME, type ShellFonts, type ShellTheme } from "./shell-page";

// Settings, Appearance is the page's: light, dark, or as the computer is. The
// shell keeps a copy of a choice, so that the next start opens in the colours
// the app will have. No choice, or none read yet, follows the computer.
type Choice = ShellTheme | null;
const choiceFile = () => path.join(app.getPath("userData"), "appearance.json");
let choice: Choice | undefined;
const watchers = new Set<() => void>();

const asChoice = (value: unknown): Choice => (value === "light" || value === "dark" ? value : null);

function chosen(): Choice {
  if (choice === undefined) {
    try {
      choice = asChoice((JSON.parse(fs.readFileSync(choiceFile(), "utf8")) as { choice?: unknown }).choice);
    } catch {
      choice = null;
    }
  }
  return choice;
}

export function shellTheme(): ShellTheme {
  return chosen() ?? (nativeTheme.shouldUseDarkColors ? "dark" : "light");
}

/**
 * What the system draws of the app is in the person's choice too: the Mac's window buttons at rest, light dots on a dark
 * window and dark ones on a light one, and the menus and questions of every system. For the pages it is then the
 * computer's own colour, so a page that goes back to "as the computer is" has to say so (preload.ts): it can't see it.
 */
export function wearAppearance(): void {
  nativeTheme.themeSource = chosen() ?? "system";
}

export const canvasColour = (): string => COLOURS[shellTheme()].canvas;

/**
 * The window buttons on Windows, where the app's own window has no title bar of Windows' own: they stand in the page's
 * top row (57-desktop-windows.css in apps/web-ui), with nothing of their own behind them. The row is 50 of the page's
 * pixels tall, so zoomed they are as tall as it and stay on one line with what else stands there.
 */
export const windowsButtons = (zoom = 1) => ({ color: "rgba(0, 0, 0, 0)", symbolColor: COLOURS[shellTheme()].text, height: Math.round(Math.min(100, Math.max(30, 50 * zoom))) });

const READ_CHOICE = `(() => { try { return localStorage.getItem("exxperts.appearance") ?? localStorage.getItem("exxperts.theme"); } catch { return null; } })()`;

/** Reads the page's choice, and has every window follow it. */
export async function readAppearance(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return;
  const next = asChoice(await win.webContents.executeJavaScript(READ_CHOICE).catch(() => chosen()));
  if (next === chosen()) return;
  choice = next;
  wearAppearance();
  try {
    fs.writeFileSync(choiceFile(), JSON.stringify({ choice: next }));
  } catch {
    // the next start then follows the computer
  }
  for (const changed of watchers) changed();
}

/**
 * Reads the page's choice when it has loaded, when the page says that its colour is another, and whenever the person
 * leaves the window. The page also says it itself (main.ts).
 */
export function rememberAppearance(win: BrowserWindow): void {
  const read = () => readAppearance(win);
  win.webContents.on("did-finish-load", () => { void read(); });
  win.webContents.on("did-change-theme-color", () => { void read(); });
  win.on("blur", () => { void read(); });
  win.on("hide", () => { void read(); });
}

/** Keeps the window's own ground, what shows before its page paints and at its edges, in the theme. */
export function followTheme(win: BrowserWindow, changed?: (theme: ShellTheme) => void): void {
  const update = () => {
    if (win.isDestroyed()) return;
    win.setBackgroundColor(canvasColour());
    changed?.(shellTheme());
  };
  watchers.add(update);
  nativeTheme.on("updated", update);
  win.on("closed", () => {
    watchers.delete(update);
    nativeTheme.off("updated", update);
  });
}

// The app's own files, from the server's payload, which the tray's icon comes
// from too: dist in a packaged app, public in a tree that was never built.
function brandDataUrl(file: string, type: string): string {
  for (const folder of ["dist", "public"]) {
    try {
      return `data:${type};base64,${fs.readFileSync(path.join(serverRoot(), "apps", "web-ui", folder, file)).toString("base64")}`;
    } catch {
      // the next place, or the page's fallback
    }
  }
  return "";
}

let fonts: ShellFonts | null = null;

export function shellFonts(): ShellFonts {
  fonts ??= {
    400: brandDataUrl("fonts/Sen-Regular.ttf", "font/ttf"),
    500: brandDataUrl("fonts/Sen-Medium.ttf", "font/ttf"),
    700: brandDataUrl("fonts/Sen-Bold.ttf", "font/ttf"),
  };
  return fonts;
}

export const shellLogo = (): string => brandDataUrl("brand/exxperts-logo.png", "image/png");

// Packaging ships dist/ and assets/ only, and build/ (the icns, the ico, the
// iconset) is not in the app, so the shell's pages read a tracked copy:
// assets/update-icon.png is build/icon.iconset/icon_128x128.png.
export function shellIcon(): string {
  const icon = nativeImage.createFromPath(path.join(__dirname, "..", "assets", "update-icon.png"));
  return icon.isEmpty() ? "" : icon.toDataURL();
}

/**
 * Loads a page of the shell and keeps it that page: no navigation and no new
 * window ever leaves it, and a press runs the function of that name, if the
 * window has one. The page's colours follow the theme.
 */
export function loadShellPage(win: BrowserWindow, html: string, presses: Record<string, () => void> = {}): void {
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    const name = url.startsWith(PRESS_SCHEME) ? url.slice(PRESS_SCHEME.length) : "";
    if (Object.hasOwn(presses, name)) presses[name]?.();
  });
  followTheme(win, (theme) => tellPage(win, `document.documentElement.dataset.theme = ${JSON.stringify(theme)}`));
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

export function tellPage(win: BrowserWindow, script: string): void {
  if (win.isDestroyed()) return;
  void win.webContents.executeJavaScript(`${script}; true`).catch(() => undefined);
}

/**
 * Runs once a hidden window's page has drawn. On Linux under Wayland a hidden
 * window never draws, so "ready-to-show" never comes and the window would stay
 * away for good: there the loaded page is enough.
 */
export function onceDrawn(win: BrowserWindow, then: () => void): void {
  let ran = false;
  const run = () => {
    if (ran || win.isDestroyed()) return;
    ran = true;
    then();
  };
  win.once("ready-to-show", run);
  if (process.platform === "linux") win.webContents.once("did-finish-load", run);
}

/** Shows a window once its page has drawn, so it never opens empty. inactive leaves the front to the app in use. */
export function showWhenDrawn(win: BrowserWindow, inactive = false): void {
  onceDrawn(win, () => {
    if (inactive) win.showInactive();
    else win.show();
  });
}
