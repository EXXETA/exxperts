// What a Linux desktop leaves to the program itself: opening at login, the
// AppImage's entry among the apps, and not running without Chromium's sandbox.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, dialog, shell } from "electron";

/** The name of our entry files: desktopName in package.json, which the window and the .deb's own entry carry too. */
const ENTRY = "com.exxeta.exxperts.desktop";
const DOWNLOADS = "https://github.com/EXXETA/exxperts/releases/latest";

/**
 * The file of a running AppImage; what runs inside it stands in a folder that
 * is gone when it ends. A program started from another AppImage inherits that
 * one's name, and an update would write over it: so ours has to lie in it.
 */
export const appImage = (): string | null => {
  const { APPIMAGE: file, APPDIR: folder } = process.env;
  return process.platform === "linux" && app.isPackaged && file && folder && path.dirname(process.execPath) === path.resolve(folder) ? file : null;
};

/**
 * Opens the app again once it has ended. The folder an AppImage runs in goes with it, and Electron would start the
 * program from there: its file is started from outside instead, by a small shell that waits for the end.
 */
export function startAgain(): void {
  const file = appImage();
  if (!file) return app.relaunch();
  spawn("/bin/sh", ["-c", 'while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; exec "$@"', String(process.pid), file, ...process.argv.slice(1)], { cwd: os.homedir(), detached: true, stdio: "ignore" }).unref();
}

const underHome = (variable: string, otherwise: string): string => {
  const given = process.env[variable];
  return given && path.isAbsolute(given) ? given : path.join(os.homedir(), ...otherwise.split("/"));
};
const autostartFile = () => path.join(underHome("XDG_CONFIG_HOME", ".config"), "autostart", ENTRY);
const dataFolder = () => underHome("XDG_DATA_HOME", ".local/share");

/** A path as an entry's Exec wants it: quoted, its own signs escaped, and once more for the file's strings; % begins a field there. */
export const execWord = (file: string): string => `"${file.replace(/["`$\\]/g, "\\$&").replace(/\\/g, "\\\\").replace(/%/g, "%%")}"`;
/** The same for the keys that are plain strings. */
const plainWord = (file: string): string => file.replace(/\\/g, "\\\\");

/** What the menu says and finds exxperts by: the same words as the .deb's entry has in electron-builder.yml. */
export const MENU_WORDS = [
  "GenericName=AI assistant",
  "GenericName[de]=KI-Assistent",
  "GenericName[fr]=Assistant IA",
  "GenericName[es]=Asistente de IA",
  "GenericName[it]=Assistente IA",
  "Comment=Rooms that know your work",
  "Comment[de]=Räume, die deine Arbeit kennen",
  "Comment[fr]=Des salons qui connaissent votre travail",
  "Comment[es]=Salas que conocen tu trabajo",
  "Comment[it]=Stanze che conoscono il tuo lavoro",
  "Keywords=AI;KI;IA;assistant;chat;rooms;memory;notes;",
];

export function entryText(program: string, words: string, more: string[] = []): string {
  return ["[Desktop Entry]", "Type=Application", "Name=exxperts", `Exec=${execWord(program)} ${words}`, `TryExec=${plainWord(program)}`, "Icon=exxperts", "Terminal=false", ...more, ""].join("\n");
}

const program = () => appImage() ?? process.execPath;

/** Never through a link, and whole or not at all. */
function write(file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const aside = `${file}.${process.pid}.new`;
  fs.writeFileSync(aside, content);
  fs.renameSync(aside, file);
}

export const opensAtLogin = (): boolean => fs.existsSync(autostartFile());

export function setOpensAtLogin(on: boolean): void {
  if (on) write(autostartFile(), entryText(program(), "--hidden"));
  else fs.rmSync(autostartFile(), { force: true });
}

/**
 * An AppImage is one file that nothing installs, so it puts itself among the
 * apps, and an update may give it another name. TryExec takes the entry out of
 * the menu once the file is gone. A copy with a data folder of its own leaves
 * all of it to the one the person uses.
 */
export function keepLinuxEntries(): void {
  if (process.platform !== "linux" || !app.isPackaged || process.env.EXXPERTS_DATA_DIR || process.env.EXXPERTS_DESKTOP_SCRATCH_HOME) return;
  try {
    if (opensAtLogin()) setOpensAtLogin(true);
    if (!appImage()) return;
    write(path.join(dataFolder(), "applications", ENTRY), entryText(program(), "%U", [...MENU_WORDS, "Categories=Office;", "MimeType=x-scheme-handler/exxperts;", "StartupWMClass=com.exxeta.exxperts"]));
    for (const size of [48, 128, 256]) {
      const icon = path.join("icons", "hicolor", `${size}x${size}`, "apps", "exxperts.png");
      const from = path.join(process.env.APPDIR ?? "", "usr", "share", icon);
      if (fs.existsSync(from)) write(path.join(dataFolder(), icon), fs.readFileSync(from));
    }
  } catch (err) {
    // exxperts runs without them.
    console.error(`[linux] the entry among the apps: ${(err as Error).message}`);
  }
}

const PORTAL_LIMIT_MS = 3000;

const onWayland = (): boolean => process.platform === "linux" && process.env.XDG_SESSION_TYPE === "wayland";

/** Under Wayland no program keeps its own window in front: a person can, in the menu of its title bar. */
export const keepsWindowsInFront = (): boolean => !onWayland();

/**
 * Whether keys can work in every program. Under Wayland only the desktop hands
 * them out, and older ones don't; Electron says that it has them all the same,
 * so the desktop is asked itself.
 */
export async function keysReachEverywhere(): Promise<boolean> {
  if (!onWayland()) return true;
  return new Promise((resolve) => {
    execFile("dbus-send", ["--session", "--print-reply=literal", "--dest=org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop", "org.freedesktop.DBus.Properties.Get", "string:org.freedesktop.portal.GlobalShortcuts", "string:version"],
      { timeout: PORTAL_LIMIT_MS }, (error) => resolve(!error));
  });
}

/**
 * Newer Ubuntu lets only programs it knows make a sandbox. The .deb makes
 * itself known, an AppImage can't, and its start script then turns the sandbox
 * off without a word. The window shows pages and files from elsewhere, so
 * exxperts doesn't start that way. True when it said so.
 */
export async function refusedWithoutSandbox(): Promise<boolean> {
  if (process.platform !== "linux" || !app.isPackaged || !app.commandLine.hasSwitch("no-sandbox")) return false;
  if (!appImage()) {
    await dialog.showMessageBox({
      type: "warning",
      title: "exxperts",
      message: "exxperts doesn't start without its protection",
      detail: "It was started with --no-sandbox, which switches off what keeps web pages and files away from the rest of your computer. Start it without that, for example from the list of your programs.",
      buttons: ["Quit"],
    });
    return true;
  }
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: "exxperts",
    message: "This file can't run safely on your computer",
    detail: "Your Linux doesn't let it keep web pages and files away from the rest of your computer, so exxperts doesn't start.\n\nOn Ubuntu, Debian or Mint, take the package instead: open the download page, get the file that ends in .deb, open it and install it. Your rooms, conversations and settings stay as they are.\n\nOn another Linux, whoever looks after the computer has to allow user namespaces first.",
    buttons: ["Open download page", "Quit"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) await shell.openExternal(DOWNLOADS);
  return true;
}
