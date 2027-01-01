// exxperts desktop shell, v1.
//
// Thin and additive by design: spawn the same local web server the CLI
// launcher runs, wait for /healthz, sign the window in through the existing
// /auth/session token handshake, and keep the server alive from the tray.
// Closing the window hides it (server and scheduled work keep running); only
// Quit stops the server.
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, screen, session, shell, Tray } from "electron";
import { keysFor, type KeysFor, lostKeys, setFreeKeys, setKeys, SUGGESTED_KEYS, takeKeptKeys } from "./ask-keys";
import { askBecomesChat, askListens, askWindow, callRoom, closeAsk, pastedIsNew, sizeAsk, toggleAsk, unpick, whatWasPicked, whomToCall } from "./ask-window";
import { doAct, doRole, menusFromPage, type MenuActs, reloadOnceKept, roomWindowDoes, zoomInEntries } from "./app-menu";
import { closesOnceSaved, openFilesSaved } from "./open-files";
import { begunFor, closeRoomWindows, keepOnTop, openRoomWindow, roomWindows } from "./room-windows";
import { tellDownloads } from "./download-told";
import { markDownloads } from "./downloaded-mark";
import { guardFrames } from "./frame-guard";
import { appImage, keepLinuxEntries, keepsWindowsInFront, keysReachEverywhere, opensAtLogin, refusedWithoutSandbox, setOpensAtLogin, startAgain } from "./linux";
import { guardPermissions } from "./permission-guard";
import { browserSignIn, payloadVersion, PORT, probePort, runningElsewhere, SERVER_ORIGIN, ServerHandle, serverRoot, stateHome, stateProfilesModule, takeOverPort, windowSignIn } from "./server";
import { askAboutScreen, askedFace, hearScreen, onFace, pointFromChat, readFace, readPicked, takeFace } from "./ask-screen";
import { isCovered, outlined } from "./pointing";
import { deskDoorArea, deskDoorAway, deskDoorFace, deskDoorOn, deskDoorRoom, deskDoorSays, setDeskDoor, startDeskDoor } from "./desk-door";
import { bootWindowOpen, bootWindowWasShown, closeBootWindow, setBootStatus, showBootWindow } from "./boot-window";
import { HEALTH_PROBLEM_WORDS, HEALTH_TITLE, showTextWindow, showWhatsWrong, updateReason } from "./health";
import { canvasColour, followTheme, readAppearance, rememberAppearance, wearAppearance, windowsButtons } from "./shell-window";
import { defaultWindowSize, exactly, loadWindowState, trackWindowState } from "./window-state";
import { checkForUpdate, getAvailableUpdate, getUpdateSnapshot, isNewerVersion, lastLookFor, onUpdateStateChanged, openUpdatePage } from "./update-check";
import { downloadUpdate, installPlan, quitAndInstallNow, smokeCountDownloads, updaterAvailability } from "./updater";
import { byHandView, checkingView, downloadingView, failedView, installingView, lookingView, newestView, offerView, type UpdateChoice, type UpdateFailure, type UpdateView } from "./update-page";
import { openUpdatePanel, type UpdatePanel } from "./update-panel";
import { readUpdateProblem, UPDATE_PROBLEM_FILE, updateProblemFrom, writeUpdateProblem, type AttemptOutcome, type UpdateProblem } from "./update-attempt";
import { timeLeftText } from "./update-time-left";
import { isOwnSign, loadPastTakeovers } from "./profile-switch-load";
import { faceOf, atWorkWords, doorImage, doorMenuTemplate, menuTemplate, readRooms, tellRooms, type MenuRoom } from "./rooms-menu";
import { maskTokens } from "./window-text";

// The program that started the app may close its end of the app's output, and
// the next line written there fails. Nobody reads it then, so it's no reason
// to stop: without these, Electron shows a raw box, "write EPIPE".
for (const output of [process.stdout, process.stderr]) output.on("error", () => {});

const SMOKE = process.env.EXXPERTS_DESKTOP_SMOKE === "1";

// Menu roles (About/Hide/Quit) read the app name, which otherwise falls back
// to the npm package name "@exxeta/exxperts-desktop". In dev, give userData
// its own dir so a dev run never shares state (or the single-instance lock)
// with an installed app.
app.setName("exxperts");
// Must match the NSIS shortcut's AppUserModelID (electron-builder uses the
// appId) or Windows silently drops toast notifications.
if (process.platform === "win32") app.setAppUserModelId("com.exxeta.exxperts");
// The web-ui gates its desktop-only CSS on this token. userAgentFallback is
// the reliable channel into navigator.userAgent (a per-webContents
// setUserAgent only changes request headers, not what the page sees).
app.userAgentFallback = `${app.userAgentFallback} ExxpertsDesktop/${app.getVersion()}`;
// About panel: the product version plus the bundled server payload's own
// version (they can drift between releases; showing both makes "which build
// is this" answerable without a terminal).
app.setAboutPanelOptions({
  applicationName: "exxperts",
  applicationVersion: app.getVersion(),
  version: `server ${payloadVersion()}`,
});
// A scratch folder holds the window's data too (cookies, window state, the
// keys for every program), and a smoke never shares them with a real install:
// it would clobber its window state and silently exit through its
// single-instance lock. HOME moves none of this on macOS.
const scratchHome = process.env.EXXPERTS_DESKTOP_SCRATCH_HOME?.trim();
if (SMOKE) {
  app.setPath("userData", path.join(scratchHome ? path.resolve(scratchHome) : os.tmpdir(), "smoke-user-data"));
} else if (scratchHome) {
  app.setPath("userData", path.join(path.resolve(scratchHome), "window-data"));
} else if (!app.isPackaged) {
  app.setPath("userData", path.join(app.getPath("appData"), "exxperts-dev"));
}

const server = new ServerHandle();
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let authToken = "";
let quitting = false;
// Set right before the updater's quitAndInstall: the shell's quit
// interception must step aside (windows really close, the quit event fires
// for the installer hook) once the server child has been stopped.
let updaterQuitting = false;
// The person opened the app again while it still quits. The lock is this one's
// until it ends, so theirs came to nothing: this one starts again instead.
let openAgain = false;

let smokeFailed = false;

function smokeFail(message: string): never {
  const shown = maskTokens(message);
  if (!smokeFailed) console.error(`DESKTOP_SMOKE_FAIL ${shown}`);
  smokeFailed = true;
  process.exitCode = 1;
  quitting = true;
  void server.stop().finally(() => app.exit(1));
  throw new Error(shown);
}

// Enough of the server's log to hold its stop's lines.
const LOG_TAIL_AT_QUIT = 20;

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// The smoke's quit must stop a live server: a stop with nothing running
// passes the driver's port-free check without proving anything. The server's
// own stop must have run on the stop message (its start line in the log),
// not on a signal: on Windows a signal skips it.
function reportSmokeQuit(livePid: number | null): void {
  const stopped = livePid !== null && !pidAlive(livePid);
  const byMessage = server.logTail(LOG_TAIL_AT_QUIT).includes("server stop: started by stop message;");
  const result = !stopped ? (livePid === null ? "fail(no live server at quit)" : `fail(server pid ${livePid} still alive)`)
    : byMessage ? `ok(stopped live server pid ${livePid} by the stop message)`
    : `fail(server pid ${livePid} stopped, but not by the stop message)`;
  console.log(`DESKTOP_SMOKE_QUIT ${result}`);
  if (!stopped || !byMessage) process.exitCode = 1;
}

function openedByPerson(): void {
  if (quitting) openAgain = true;
  else showMainWindow();
}

function showMainWindow(): void {
  // Its server is stopping: a window shown now would only say that the connection is lost.
  if (quitting) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    // The smoke runs on machines where someone is working: its window shows
    // without taking the front from them.
    if (SMOKE) {
      mainWindow.showInactive();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  }
  setTrayBadge(false);
}

// Electron ships NO context menu of its own: right-click does nothing until
// the app builds one. Editable fields get cut/copy/paste plus the OS
// spellchecker's suggestions; plain selections get copy.
let smokeContextMenuItems = -1;

function wireContextMenu(win: BrowserWindow): void {
  win.webContents.on("context-menu", (_event, params) => {
    const template: Electron.MenuItemConstructorOptions[] = [];
    for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
      template.push({ label: suggestion, click: () => win.webContents.replaceMisspelling(suggestion) });
    }
    if (params.misspelledWord) {
      template.push({
        label: "Add to Dictionary",
        click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
      });
      template.push({ type: "separator" });
    }
    if (params.mediaType === "image") {
      template.push({ label: "Copy Image", click: () => win.webContents.copyImageAt(params.x, params.y) });
      // Only a picture the shell can fetch on its own: a blob: or data: source
      // lives in the page and has no URL the download routine could open.
      // downloadURL goes through the session's download routine, and with no
      // will-download handler set that routine is the native save dialog —
      // the same path the viewer footer's download link takes.
      if (/^https?:/i.test(params.srcURL)) {
        template.push({ label: "Save Image As…", click: () => win.webContents.downloadURL(params.srcURL) });
      }
      if (params.isEditable || params.selectionText.trim()) template.push({ type: "separator" });
    }
    if (params.isEditable) {
      template.push(
        { role: "cut", enabled: params.editFlags.canCut },
        { role: "copy", enabled: params.editFlags.canCopy },
        { role: "paste", enabled: params.editFlags.canPaste },
        { type: "separator" },
        { role: "selectAll" },
      );
    } else if (params.selectionText.trim()) {
      template.push({ role: "copy" });
    }
    if (template.length === 0) return;
    // Built even in smoke mode so a crashing template cannot smoke green;
    // only the (blocking) popup is skipped there.
    const menu = Menu.buildFromTemplate(template);
    if (SMOKE) {
      smokeContextMenuItems = template.length;
      return;
    }
    menu.popup({ window: win });
  });
}

// exxperts:// deep links. Two producers: the OS (protocol handler, e.g. a
// notification clicked or a link from another app) and the web-ui itself,
// which navigates to exxperts://focus as its only channel to say "show the
// window" (sandboxed page, no preload IPC). A deep link carries no page
// address, so it shows the window on whatever screen the page is on;
// notifications are fired from the open room, which makes that the right room.
let smokeDeepLink = false;

function handleDeepLink(rawUrl: string): void {
  let route = "";
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "exxperts:") return;
    route = parsed.host || parsed.pathname.replace(/\//g, "");
  } catch {
    return;
  }
  // update is the page's update button. That button already names a
  // version, so it goes straight to the install offer for the version the
  // page was shown; only a page acting on state the shell no longer has
  // falls back to a fresh check. The window is already in front; do not
  // raise it.
  if (route === "update") {
    void startUpdateInstall();
    return;
  }
  // task-done is the page's badge signal (a notification just fired): mark
  // the tray, do NOT surface the window. Every other route (focus, OS-level
  // invocations) shows the window, which clears the badge.
  if (route === "task-done") {
    const win = mainWindow;
    if (!win || win.isDestroyed() || !win.isVisible() || !win.isFocused()) setTrayBadge(true);
    return;
  }
  smokeDeepLink = true;
  showMainWindow();
}

// Same-origin popups (artifact "Open in new tab") become app child windows,
// which carry the session cookie; anything external goes to the real browser.
// Origin comparison must go through URL parsing: a prefix check waves through
// userinfo tricks like http://localhost:8790@evil.com.
function isAppOrigin(url: string): boolean {
  try {
    return new URL(url).origin === SERVER_ORIGIN;
  } catch {
    return false;
  }
}

function wireNavigation(win: BrowserWindow): void {
  guardFrames(win.webContents, isAppOrigin);
  guardPermissions(win.webContents.session, isAppOrigin);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppOrigin(url)) return { action: "allow", overrideBrowserWindowOptions: { backgroundColor: canvasColour(), autoHideMenuBar: true } };
    if (url.startsWith("exxperts:")) {
      handleDeepLink(url);
      return { action: "deny" };
    }
    // A mail address goes to the system's mail app, as a web address goes to the browser.
    if (/^(?:https?|mailto):/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (!isAppOrigin(url)) {
      event.preventDefault();
      if (url.startsWith("exxperts:")) {
        handleDeepLink(url);
        return;
      }
      if (/^https?:/i.test(url)) void shell.openExternal(url);
    }
  });
  // Child windows inherit the same policy, else a popup could navigate
  // anywhere in-app.
  win.webContents.on("did-create-window", (child) => {
    wireNavigation(child);
    wireContextMenu(child);
  });
}

/**
 * The smoke's check of the frame guard as wireNavigation wires it. In a hidden
 * window wired as every window is, on a page with no header of its own, so
 * only the shell stands between a frame and the outside, a locked frame's
 * navigation out is cancelled and reaches nothing. In the app's own window the
 * frames the viewer draws load: a file route in sandbox="", a srcdoc frame,
 * and the sealed frames the page builds from
 * apps/web-ui/src/components/file-previews/office/engine-frame.html and
 * apps/web-ui/src/components/file-previews/page-frame.html, whose scripts run
 * and say they are ready. Both windows have the WebRTC policy. "ok", or what failed.
 */
async function smokeFrameGuard(appWin: BrowserWindow): Promise<string> {
  const heard: string[] = [];
  const listener = http.createServer((req, res) => {
    heard.push(req.url ?? "");
    res.end("outside");
  });
  listener.on("connection", () => heard.push("connection"));
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const out = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/left`;
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const addFrames = (target: BrowserWindow, frames: Array<Record<string, string>>) => target.webContents.executeJavaScript(`for (const attributes of ${JSON.stringify(frames)}) {
    const frame = document.createElement("iframe");
    for (const [name, value] of Object.entries(attributes)) frame.setAttribute(name, value);
    frame.dataset.frameGuardSmoke = "";
    document.body.append(frame);
  }`);
  // The viewer's frames' answers, as the app window's session saw them; nothing else in the app listens here.
  const answered: string[] = [];
  appWin.webContents.session.webRequest.onCompleted({ urls: [`${SERVER_ORIGIN}/*`] }, (details) => {
    if (details.webContentsId === appWin.webContents.id && details.resourceType === "subFrame") answered.push(`${details.url} ${details.statusCode}`);
  });
  try {
    wireNavigation(win);
    await win.loadURL("about:blank");
    await addFrames(win, [{ sandbox: "allow-scripts", srcdoc: `<script>location.href = ${JSON.stringify(out)};</script>` }]);
    const fileRoute = `${SERVER_ORIGIN}/api/persistent-agents/frame-guard-smoke/files/notes.txt`;
    const assets = fs.readdirSync(path.join(serverRoot(), "apps", "web-ui", "dist", "assets"));
    const sealed = [/^engine-frame-[\w-]+\.html$/, /^page-frame-[\w-]+\.html$/, /^chat-page-frame-[\w-]+\.html$/].map((built) => assets.find((name) => built.test(name)));
    if (sealed.some((name) => !name)) return `fail(the page's build has no sealed frames: ${sealed.join(", ")})`;
    const [engineFrame, pageFrame, chatPageFrame] = sealed.map((name) => `${SERVER_ORIGIN}/assets/${name}`) as [string, string, string];
    // Each sealed frame's script tells the page that framed it it is ready.
    await appWin.webContents.executeJavaScript(`window.frameGuardSmokeReady = []; window.frameGuardSmokeHears = (event) => { if ([...document.querySelectorAll("iframe[data-frame-guard-smoke]")].some((frame) => frame.contentWindow === event.source)) window.frameGuardSmokeReady.push(JSON.stringify(event.data)); }; addEventListener("message", window.frameGuardSmokeHears);`);
    await addFrames(appWin, [{ sandbox: "", src: fileRoute }, { sandbox: "", srcdoc: "<p>drawn in place</p>" }, { sandbox: "allow-scripts", src: engineFrame }, { sandbox: "allow-scripts", src: pageFrame }, { sandbox: "allow-scripts", src: chatPageFrame }]);
    // Long enough for the leaving frame's navigation to reach the listener, were it let through.
    await wait(2500);
    if (heard.length > 0) return `fail(the frame reached the outside: ${heard.join(", ")})`;
    const left = win.webContents.mainFrame.frames.map((frame) => frame.url);
    if (JSON.stringify(left) !== JSON.stringify(["about:srcdoc"])) return `fail(the leaving frame is at ${left.join(", ")})`;
    const viewerFrames = [fileRoute, "about:srcdoc", engineFrame, pageFrame, chatPageFrame];
    const drawn = appWin.webContents.mainFrame.frames.map((frame) => frame.url).filter((url) => viewerFrames.includes(url));
    if (JSON.stringify(drawn) !== JSON.stringify(viewerFrames)) return `fail(the viewer's frames: ${drawn.join(", ")})`;
    // The file route answers for a room that isn't there; the frame showing that answer is what counts.
    if (!answered.some((each) => each.startsWith(`${fileRoute} `)) || !answered.includes(`${engineFrame} 200`) || !answered.includes(`${pageFrame} 200`) || !answered.includes(`${chatPageFrame} 200`)) return `fail(answered: ${answered.join(", ") || "nothing"})`;
    const ready = (await appWin.webContents.executeJavaScript("window.frameGuardSmokeReady") as string[]).sort();
    if (JSON.stringify(ready) !== JSON.stringify(['{"engine":"ready"}', '{"pageFrame":"ready"}', '{"pageFrame":"ready"}'])) return `fail(the sealed frames' scripts said ${ready.join(", ") || "nothing"})`;
    const policies = [win, appWin].map((each) => each.webContents.getWebRTCIPHandlingPolicy());
    return policies.every((policy) => policy === "disable_non_proxied_udp") ? "ok" : `fail(webrtc policies ${policies.join(", ")})`;
  } catch (error) {
    return `fail(${(error as Error).message})`;
  } finally {
    appWin.webContents.session.webRequest.onCompleted(null);
    await appWin.webContents.executeJavaScript(`document.querySelectorAll("iframe[data-frame-guard-smoke]").forEach((frame) => frame.remove()); if (window.frameGuardSmokeHears) removeEventListener("message", window.frameGuardSmokeHears)`).catch(() => undefined);
    win.destroy();
    listener.closeAllConnections();
    listener.close();
  }
}

function createMainWindow(startHidden: boolean): BrowserWindow {
  const saved = loadWindowState();
  const size = saved.bounds ?? defaultWindowSize();
  const win = new BrowserWindow({
    width: size.width,
    height: size.height,
    x: saved.bounds?.x,
    y: saved.bounds?.y,
    // Half of a 1440-point screen, so the window fits beside another one; the
    // page puts its sidebar in a drawer there.
    minWidth: 720,
    minHeight: 540,
    title: "exxperts",
    // The page's own ground, so the moment before it paints, and an edge
    // drawn late while resizing, never flash another colour.
    backgroundColor: canvasColour(),
    // Linux: the menu bar shows on Alt. On Windows a window without a title
    // bar shows none; its keys work, and what the shell itself offers in it is
    // in the tray's menu too.
    autoHideMenuBar: true,
    // Always created hidden: boot() reveals it only after the page has
    // loaded (the boot window covers the gap), and an auto-started login
    // boot never reveals it at all - the page still loads (hidden), so the
    // server runs and notifications fire, and the window appears on tray or
    // Dock activation.
    show: false,
    // A page nobody sees yet knows it: it opens no room, whose new answer would count as read.
    paintWhenInitiallyHidden: !startHidden,
    // Real-app look on macOS: no title bar, traffic lights inset over the
    // sidebar; the web-ui provides the drag region (desktop-gated CSS).
    // Traffic lights pinned explicitly, so the page's first row stands on
    // their line (the hiddenInset default varies). The overlay gives the
    // page's CSS their row in its own pixels at any zoom.
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 14, y: 18 }, titleBarOverlay: true } : {}),
    // Windows: its three buttons stand on the page's own first line.
    ...(process.platform === "win32" ? { titleBarStyle: "hidden" as const, titleBarOverlay: windowsButtons() } : {}),
    webPreferences: { sandbox: true, spellcheck: true, preload: path.join(__dirname, "preload.js") },
  });
  exactly(win, saved.bounds);
  if (saved.maximized) {
    // The window is always created hidden now, so maximize is deferred to
    // the first reveal in every case (maximizing a hidden window would show
    // it on Windows, and an early save would write maximized=false).
    win.once("show", () => win.maximize());
  }
  trackWindowState(win);
  followTheme(win, () => fitWindowsButtons(win));
  win.on("enter-full-screen", () => sayFull(win));
  win.on("leave-full-screen", () => sayFull(win));
  rememberAppearance(win);
  wireNavigation(win);
  wireContextMenu(win);
  win.on("close", (event) => {
    if (!quitting && !updaterQuitting) {
      event.preventDefault();
      win.hide();
      sayStillRunning();
    }
  });
  win.on("show", () => setTrayBadge(false));
  win.on("focus", () => setTrayBadge(false));
  // What waits as the window goes is known: the icon tells what comes after.
  win.on("hide", () => { if (!quitting) void lookAtRooms(true); });
  return win;
}

/** In full screen Windows takes its three buttons away and still tells the page of their place: the page hears it from here. */
function sayFull(win: BrowserWindow): void {
  if (process.platform === "win32") win.webContents.send("shell:full", win.isFullScreen());
}

/** Windows' three buttons in the theme's colour and as tall as the page's top row, however far that is zoomed. */
function fitWindowsButtons(win: BrowserWindow): void {
  if (process.platform === "win32") win.setTitleBarOverlay(windowsButtons(win.webContents.getZoomFactor()));
}

// A page that has loaded has not drawn yet: the app puts its theme on it and
// its first view in it a moment later, and until then the ground is dark in
// either theme. The window waits for that, but not for long: a page that
// never draws must still show.
const FIRST_VIEW_MS = 3000;

async function firstViewDrawn(win: BrowserWindow): Promise<void> {
  for (const end = Date.now() + FIRST_VIEW_MS; Date.now() < end && !win.isDestroyed(); await new Promise((r) => setTimeout(r, 25))) {
    const drawn: unknown = await win.webContents
      .executeJavaScript(`!!document.documentElement.dataset.theme && !!document.getElementById("root")?.childElementCount`)
      .catch(() => false);
    if (drawn === true) break;
  }
  // One more frame, for what was just put there to reach the screen.
  await new Promise((r) => setTimeout(r, 50));
}

// On Windows a closed window means a closed program, and the tray hides new
// icons, so the first time it says that exxperts goes on, and how to end it.
// Some Linux desktops show no icons at all: the way back there is to open it again.
function sayStillRunning(): void {
  if (process.platform === "darwin" || SMOKE || !tray) return;
  const told = path.join(app.getPath("userData"), "told-still-running");
  if (fs.existsSync(told)) return;
  const title = "exxperts is still running";
  if (process.platform === "win32") {
    tray.displayBalloon({
      iconType: "info",
      title,
      content: "Jobs and scheduled tasks go on. Your rooms are under its icon by the clock, and Quit exxperts ends it.",
    });
  } else {
    const note = new Notification({ title, body: "Jobs and scheduled tasks go on. Open exxperts again to come back to your rooms, and press Ctrl+Q there to end it." });
    note.on("click", showMainWindow);
    note.show();
  }
  try {
    fs.writeFileSync(told, "");
  } catch {
    // Said once more next time, then.
  }
}

function openInBrowser(): void {
  if (!authToken) return;
  void browserSignIn(authToken).then((link) => shell.openExternal(link));
}

/** Sharp on a fine screen too. */
function doorIcon(picture: string, side: number): Electron.NativeImage {
  const whole = nativeImage.createFromDataURL(picture), icon = nativeImage.createEmpty();
  for (const scaleFactor of [1, 2]) icon.addRepresentation({ scaleFactor, width: side * scaleFactor, height: side * scaleFactor, buffer: whole.resize({ width: side * scaleFactor, height: side * scaleFactor, quality: "best" }).toPNG() });
  return icon;
}

let trayIconOk = false;

// Launch at login: auto-started means tray only, no window (the --hidden arg
// on Windows; wasOpenedAtLogin on macOS). Its switch is in the page's
// Settings and packaged-only: a dev toggle would register the bare electron
// binary as the login item.
function loginItemEnabled(): boolean {
  if (process.platform === "linux") return opensAtLogin();
  try {
    // Windows registers WITH args:["--hidden"]; the getter must pass the
    // same args or openAtLogin reads false and the checkbox can never show
    // (or one-click disable) an active registration.
    return app.getLoginItemSettings(process.platform === "win32" ? { args: ["--hidden"] } : {}).openAtLogin;
  } catch {
    return false;
  }
}

function setLaunchAtLogin(enabled: boolean): void {
  if (process.platform === "linux") return setOpensAtLogin(enabled);
  app.setLoginItemSettings(
    process.platform === "win32"
      ? { openAtLogin: enabled, args: ["--hidden"] }
      : { openAtLogin: enabled },
  );
}

let trayMenu: Electron.Menu | null = null;

// The rooms as the page last told them: what the menu shows where the page
// can't answer right now, and always on Linux, whose menu is set beforehand.
let rooms: MenuRoom[] = [];
/** The news there were as the window was last closed. */
let newsKnown: ReadonlySet<string> = new Set();
/** A menu opens at once or feels broken; a computer too busy for this shows the rooms as they were. */
const ROOMS_WITHIN_MS = 500;
/** The question before an update can wait longer than a menu, but comes in any case. */
const ROOMS_BEFORE_UPDATE_MS = 3000;
const LOOK_EVERY_MS = 60_000;

/** A Mac draws an entry's second line from 14.4 on. */
const twoLines = process.platform !== "darwin" || (([major = 0, minor = 0]) => major > 14 || (major === 14 && minor >= 4))(process.getSystemVersion().split(".").map(Number));

/** The pixels a door is drawn in: one picture for each kind of screen there is. */
const doorScales = (): number[] => (process.platform === "darwin" ? [1, 2] : [...new Set([1, ...screen.getAllDisplays().map(({ scaleFactor }) => scaleFactor)])]);

const newsOf = (all: readonly MenuRoom[]): string[] => all.filter(({ news }) => news).map(({ id, news }) => `${id} ${news}`);

/** Reads the rooms, and marks the icon where one of them wants the person since they last had the window. `known`: they have just seen it all. */
async function lookAtRooms(known = false): Promise<void> {
  const read = await readRooms(mainWindow, doorScales(), known ? 5000 : 10_000, deskDoorOn() ? askedFace()?.id : null);
  if (!read) return;
  rooms = read;
  deskDoorSays(read);
  const news = newsOf(read);
  if (known) newsKnown = new Set(news);
  else if (!windowInFront()) {
    newsCount = news.filter((each) => !newsKnown.has(each)).length;
    if (newsCount > 0) setTrayBadge(true, true);
  }
  refreshTrayMenu();
}

const windowInFront = (): boolean => !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused();

/** The page of a hidden window reads nothing by itself, so the shell asks what the rooms do as the server says they changed, and once a minute for what it doesn't tell, such as a reminder that is due. */
function keepLookingAtRooms(): void {
  const look = () => { if (!quitting && (deskDoorOn() || !windowInFront())) void lookAtRooms(); };
  server.onRoomsChanged(look);
  setInterval(look, LOOK_EVERY_MS).unref();
}

function openRoom(id: string | null, unsent?: string, files?: unknown[]): void {
  showMainWindow();
  if (id && mainWindow) tellRooms(mainWindow, "open", id, unsent, files);
}

function openSettings(): void {
  showMainWindow();
  if (mainWindow) tellRooms(mainWindow, "settings");
}

const wireAskWindow = (win: BrowserWindow): void => { wireNavigation(win); wireContextMenu(win); };
const askByKeys = (): void => { toggleAsk(wireAskWindow, true); };
const face = async (from: string | null, steps: number, asked = false) => readFace(await faceOf(mainWindow, from, steps, asked));
function point(ways: { desk?: boolean; adding?: boolean } = {}): void {
  deskDoorAway(true);
  void askAboutScreen(wireAskWindow, face, { ...ways, over: () => deskDoorAway(false), again: () => point() });
}
const pointAtScreen = (): void => point();
function keepDeskDoor(on: boolean): void {
  setDeskDoor(on);
  // The door of the room asked last, or of the first one.
  if (on) void (askedFace() ? lookAtRooms() : face(null, 0).then(takeFace));
  refreshTrayMenu();
}
/** The door's own menu: the same entries as the icon's, for its room. */
async function deskDoorMenu(): Promise<Electron.Menu> {
  rooms = await readRooms(mainWindow, doorScales(), ROOMS_WITHIN_MS) ?? rooms;
  const scales = doorScales(), room = askedFace()?.id ?? null;
  return Menu.buildFromTemplate(doorMenuTemplate({ rooms, room, pointKeys: keysFor("point"), mac: process.platform === "darwin", twoLines, image: (each) => doorImage(each, scales) }, {
    point: () => point({ desk: true }),
    call: () => { if (room) callRoom(wireAskWindow, room, deskDoorArea()); },
    beRoom: (id) => { void face(id, 0).then(takeFace); },
    settings: openSettings,
    openApp: showMainWindow,
    takeOff: () => keepDeskDoor(false),
  }));
}

function buildTrayMenu(): Electron.Menu {
  const scales = doorScales();
  return Menu.buildFromTemplate(menuTemplate({
    rooms,
    askKeys: keysFor("ask"),
    pointKeys: keysFor("point"),
    deskDoor: deskDoorOn(),
    update: getAvailableUpdate()?.version ?? null,
    mac: process.platform === "darwin",
    twoLines,
    image: (room) => doorImage(room, scales),
  }, {
    ask: () => { toggleAsk(wireAskWindow, false); },
    point: pointAtScreen,
    deskDoor: () => keepDeskDoor(!deskDoorOn()),
    openRoom,
    allRooms: () => {
      showMainWindow();
      if (mainWindow) tellRooms(mainWindow, "allRooms");
    },
    openApp: showMainWindow,
    openInBrowser,
    settings: openSettings,
    update: () => { void manualUpdateCheck(); },
    lookForUpdate: () => { void manualUpdateCheck(); },
  }));
}

// macOS and Windows pop a FRESH menu on every press, with the rooms as they
// are then. Linux has no hook before a menu opens, so there it keeps a set
// one, made again as a room does something else and once a minute.
function refreshTrayMenu(): void {
  if (!tray) return;
  trayMenu = buildTrayMenu();
  if (process.platform === "linux") tray.setContextMenu(trayMenu);
}

let menuComing = false;

async function popUpTrayMenu(): Promise<void> {
  if (menuComing) return;
  menuComing = true;
  try {
    rooms = await readRooms(mainWindow, doorScales(), ROOMS_WITHIN_MS) ?? rooms;
  } finally {
    menuComing = false;
  }
  refreshTrayMenu();
  if (trayMenu) tray?.popUpContextMenu(trayMenu);
}

/** What the shell keeps for the page's Settings. */
let keysEverywhere = true;
const shellSettings = () => ({
  mac: process.platform === "darwin",
  windows: process.platform === "win32",
  login: app.isPackaged ? loginItemEnabled() : null,
  askKeys: keysFor("ask"),
  lostAskKeys: lostKeys("ask"),
  suggestedKeys: SUGGESTED_KEYS.ask,
  pointKeys: keysFor("point"),
  lostPointKeys: lostKeys("point"),
  suggestedPointKeys: SUGGESTED_KEYS.point,
  deskDoor: deskDoorOn(),
  newest: lastLookFor() === "none",
  keysEverywhere,
});

/** What the page asks for: these keys, true for the first that are free, anything else for none. */
const keysWished = (what: KeysFor, keys: unknown, pressed: () => void): boolean => {
  if (typeof keys !== "string" && keys !== true) return setKeys(what, null, pressed);
  return keysEverywhere && (keys === true ? setFreeKeys(what, pressed) : setKeys(what, keys, pressed));
};

/** Whether a call came from the app's own page in that window: not from a frame in it, another site, or a page opened beside it. */
function from(win: BrowserWindow | null, event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  return !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame && isAppOrigin(event.senderFrame.url);
}

// Some lines of the menus follow the window in front. Told by its event: on Linux the window that was in front still says
// that it is while the next one comes, and the lines stayed at rest in the app's own window.
let lastInFront: BrowserWindow | null = null;
app.on("browser-window-focus", (_event, win) => {
  lastInFront = win;
  if (Array.isArray(toldMenus)) buildAppMenu();
});

const roomWindowOf = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): BrowserWindow | undefined => roomWindows().find((win) => from(win, event));

function answerThePage(): void {
  ipcMain.on("menu:tell", (event, menus: unknown) => {
    if (!from(mainWindow, event)) return;
    toldMenus = menus;
    buildAppMenu();
    // The page tells it as its rooms change: an answer was read, a question answered.
    if (deskDoorOn()) void lookAtRooms();
  });
  ipcMain.on("menu:role", (event, role: unknown) => { if (mainWindow && from(mainWindow, event)) doRole(mainWindow, role, () => app.quit()); });
  ipcMain.on("menu:act", (event, act: unknown) => { if (from(mainWindow, event)) doAct(menuActs, act); });
  ipcMain.on("shell:zoomed", (event) => {
    if (!mainWindow || !from(mainWindow, event)) return;
    fitWindowsButtons(mainWindow);
    sayFull(mainWindow);
  });
  ipcMain.on("shell:appearance", (event) => { if (mainWindow && from(mainWindow, event)) void readAppearance(mainWindow); });
  ipcMain.on("rooms:pop-out", (event, roomId: unknown, begun: unknown) => {
    if (!from(mainWindow, event) || typeof roomId !== "string" || !roomId) return;
    openRoomWindow(roomId, mainWindow, (win) => { wireAskWindow(win); closesOnceSaved(win, () => quitting || updaterQuitting); }, typeof begun === "string" ? begun : undefined, (words) => { if (mainWindow) tellRooms(mainWindow, "back", roomId, words); });
  });
  ipcMain.handle("rooms:begun", (event) => {
    const win = roomWindowOf(event);
    if (!win) throw new Error("not for this page");
    return begunFor(win);
  });
  ipcMain.on("rooms:back", (event, roomId: unknown, begun: unknown) => {
    const win = roomWindowOf(event);
    if (!win) return;
    win.close();
    showMainWindow();
    if (mainWindow && typeof roomId === "string" && roomId) tellRooms(mainWindow, "back", roomId, typeof begun === "string" ? begun : undefined);
  });
  ipcMain.handle("rooms:on-top", (event, on: unknown) => {
    const win = roomWindowOf(event);
    if (!win) throw new Error("not for this page");
    const stands = keepOnTop(win, on);
    buildAppMenu();
    return stands;
  });
  // What is picked goes to the chat that asked, and to no other window.
  ipcMain.handle("rooms:point", async (event, roomId: unknown) => {
    const win = [mainWindow, askWindow(), ...roomWindows()].find((each) => from(each, event));
    if (!win || typeof roomId !== "string") throw new Error("not for this page");
    const all = await pointFromChat(win, await face(roomId, 0), deskDoorAway);
    return all && all.map(({ area: _, ...each }) => each);
  });
  const answer = (name: string, reply: (word: unknown) => unknown) => ipcMain.handle(name, (event, word: unknown) => {
    if (!from(mainWindow, event) && !from(askWindow(), event)) throw new Error("not for this page");
    return reply(word);
  });
  answer("shell:settings", shellSettings);
  ipcMain.handle("shell:covered", (event) => {
    if (!mainWindow || !from(mainWindow, event)) throw new Error("not for this page");
    return isCovered(mainWindow);
  });
  answer("shell:login", (on) => {
    if (shellSettings().login !== null) setLaunchAtLogin(on === true);
    return shellSettings();
  });
  // Settings, General: the same look the menus do, answered on the page itself.
  answer("shell:look-for-update", () => checkForUpdate(app.getVersion()));
  answer("shell:ask-keys", (keys) => {
    const took = keysWished("ask", keys, askByKeys);
    refreshTrayMenu();
    return took;
  });
  answer("shell:point-keys", (keys) => {
    const took = keysWished("point", keys, pointAtScreen);
    refreshTrayMenu();
    return took;
  });
  answer("shell:desk-door", (on) => { keepDeskDoor(on === true); return shellSettings(); });
  // What was picked is the small window's alone: the app's own page asks for it in vain.
  const answerAsk = (name: string, reply: (word: unknown) => unknown) => ipcMain.handle(name, (event, word: unknown) => {
    if (!from(askWindow(), event)) throw new Error("not for this page");
    return reply(word);
  });
  answerAsk("ask:picked", () => { const about = whatWasPicked(); return about && { which: about.which, all: about.all.map(({ area: _, ...each }) => each), framed: outlined(), roomId: about.roomId }; });
  answerAsk("ask:read-picture", readPicked);
  answerAsk("ask:call-with", whomToCall);
  answerAsk("ask:pasted-is-new", pastedIsNew);
  hearScreen();
  onFace((next) => { deskDoorFace(next); showTrayIcon(); if (deskDoorOn()) void lookAtRooms(); });
  startDeskDoor({ press: () => point({ desk: true }), menu: deskDoorMenu });
  const hear = (name: string, does: (...words: unknown[]) => void) => ipcMain.on(name, (event, ...words: unknown[]) => { if (from(askWindow(), event)) does(...words); });
  hear("ask:size", sizeAsk);
  hear("ask:chat", askBecomesChat);
  hear("ask:close", closeAsk);
  hear("ask:point", (adding) => point({ adding: adding === true }));
  hear("ask:face", (said) => takeFace(readFace(said)));
  hear("ask:listens", askListens);
  hear("ask:unpick", unpick);
  hear("ask:open", (roomId, unsent, files) => {
    askWindow()?.destroy();
    let given: unknown;
    try { given = JSON.parse(String(files)); } catch { /* none */ }
    openRoom(typeof roomId === "string" ? roomId : null, typeof unsent === "string" ? unsent : undefined, Array.isArray(given) ? given : undefined);
  });
}

// The manual path, for install variants that cannot update in place
// (Windows portable zip, the .deb, unpackaged dev runs). Every failure of the
// one-click path offers the same download page: a broken updater must never
// strand a user.
async function offerManualUpdate(version: string, flow: UpdateFlow): Promise<void> {
  // On the page a person on Linux finds two files for it, and only one is theirs.
  const file = process.platform === "linux" && app.isPackaged ? (appImage() ? ".AppImage" : ".deb") : null;
  const offer = byHandView(version, file);
  if (await updateWindow(flow, offer).ask(offer) === "download-page") openUpdatePage();
  else putOff(version);
  flow.panel?.close();
}

// Under the smoke a question would block the run: it notes which failure
// would have shown and takes the next scripted answer, Later when none is.
const smokeWarnings: UpdateFailure[] = [];
const smokeWarningAnswers: UpdateChoice[] = [];

async function askAfterFailure(kind: UpdateFailure, version: string, flow: UpdateFlow, problem?: UpdateProblem): Promise<UpdateChoice> {
  // Closed by hand while the answer was out: nobody asks for the failure any more.
  if (flow.panel?.window.isDestroyed()) return "later";
  const view = failedView(kind, version, app.getVersion(), problem ? maskTokens(updateReason(problem)) : "");
  if (SMOKE) {
    smokeWarnings.push(kind);
    return smokeWarningAnswers.shift() ?? "later";
  }
  return updateWindow(flow, view).ask(view);
}

// The version the person said Later to. The button beside Settings then stays
// away until the next start or a newer version; Settings, General keeps the offer.
let putOffVersion: string | null = null;

function putOff(version: string): void {
  putOffVersion = version;
  pushUpdateStateToPage();
}

// One update flow at a time, in one window: Check for Updates, the install
// offer, the download, a failure and every Try again belong to it. A second
// request while it is open (a double click on the update button, the menu item
// during a check) does nothing but bring the window to the front, and the
// six-hour check stays away until it ends.
type UpdateFlow = { panel: UpdatePanel | null };
let updateFlow: UpdateFlow | null = null;

async function inUpdateFlow(run: (flow: UpdateFlow) => Promise<void>): Promise<void> {
  if (updateFlow) {
    const panel = updateFlow.panel?.window;
    if (panel && !panel.isDestroyed()) {
      panel.show();
      panel.focus();
    }
    return;
  }
  const flow: UpdateFlow = { panel: null };
  updateFlow = flow;
  try {
    await run(flow);
  } finally {
    updateFlow = null;
    if (!updaterQuitting) flow.panel?.close();
  }
}

/** The flow's window, opened with `first` when there is none yet. */
function updateWindow(flow: UpdateFlow, first: UpdateView): UpdatePanel {
  if (!flow.panel || flow.panel.window.isDestroyed()) flow.panel = openUpdatePanel(first, { parent: mainWindow ?? undefined, inactive: SMOKE });
  return flow.panel;
}

// The one-click path: verified download (electron-updater checks the sha512
// from the release metadata), then quit, install, relaunch. The whole of it
// shows in the update window (update-panel.ts): the offer, checking, then the
// download with its bytes and a time left computed from the transfer's own
// recent rate, then installing. Closing the window cancels at once, while
// checking or downloading; once the download is complete it can't be closed by
// hand, because the quit is under way (the quit itself still closes it, as it
// closes every window). The Dock and taskbar mirror the percent. A failure
// shows in the same window; Try again runs the attempt again. A cancel stays quiet.
async function offerOneClickUpdate(version: string, flow: UpdateFlow): Promise<void> {
  const atWork = atWorkWords(await readRooms(mainWindow, [], ROOMS_BEFORE_UPDATE_MS) ?? []);
  // Closed while the rooms were asked what they do.
  if (flow.panel?.window.isDestroyed()) return;
  // Under the smoke the offer would block the run: it is taken as "Install
  // and restart".
  const offer = offerView(version, { atWork, windows: process.platform === "win32" });
  let choice: UpdateChoice = SMOKE ? "install" : await updateWindow(flow, offer).ask(offer);
  // Reading what is new is no answer: the offer stays.
  while (choice === "news") {
    openUpdatePage();
    choice = await updateWindow(flow, offer).ask(offer);
  }
  if (choice !== "install") return putOff(version);
  for (;;) {
    const outcome = await attemptInPanel(version, flow);
    if (outcome.kind === "ready" || outcome.kind === "cancelled") return;
    const next = await askAfterFailure(outcome.kind, version, flow, outcome.problem);
    if (next === "download-page") openUpdatePage();
    if (next !== "try-again") return;
  }
}

async function attemptInPanel(version: string, flow: UpdateFlow): Promise<AttemptOutcome> {
  // It starts with checking: the check can take seconds behind a slow proxy
  // or while it is tried again, and a heading that claimed a download before
  // one ran made that look like a stalled transfer.
  const panel = updateWindow(flow, checkingView(version));
  panel.show(checkingView(version));
  const cancel = new AbortController();
  const onClosed = () => cancel.abort();
  panel.window.once("closed", onClosed);
  const setDockProgress = (value: number) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(value);
  };
  // The rate comes from the transfer itself over a sliding window of the
  // last few seconds of progress samples (moved = newest minus oldest sample,
  // over the seconds between them), so a slow line reads as slow, and a
  // stall lets the time slot go empty instead of trusting an old average.
  const RATE_WINDOW_MS = 5000;
  const samples: { at: number; transferred: number }[] = [];
  // The Dock bar rides the quit out only on the install path (indeterminate);
  // every other exit of this function clears it.
  let dockBarKept = false;
  try {
    const outcome = await downloadUpdate(app.getVersion(), {
      offered: version,
      signal: cancel.signal,
      onProgress: (percent, transferred, total) => {
        const now = Date.now();
        samples.push({ at: now, transferred });
        while (samples.length > 1 && now - (samples[0]?.at ?? now) > RATE_WINDOW_MS) samples.shift();
        const oldest = samples[0] ?? { at: now, transferred };
        const timeLeft = timeLeftText({
          movedBytes: transferred - oldest.transferred,
          seconds: (now - oldest.at) / 1000,
          remainingBytes: total - transferred,
        });
        panel.show(downloadingView(version, transferred, total, timeLeft));
        setDockProgress(Math.min(1, Math.max(0, percent / 100)));
      },
    });
    if (outcome.kind === "ready") {
      panel.hold();
      panel.show(installingView(version, process.platform === "win32"));
      setDockProgress(2); // indeterminate while the install and the reopen run
      dockBarKept = true;
      updaterQuitting = true;
      await openFilesSaved();
      await server.stop();
      const refused = await quitAndInstallNow();
      if (refused === null) return outcome;
      // Nothing was installed: this version goes on, and the window says so.
      updaterQuitting = false;
      dockBarKept = false;
      panel.hold(false);
      // macOS may close every window before it says no: the reason then opens one.
      if (panel.window.isDestroyed()) flow.panel = null;
      server.start();
      await server.waitReady();
      return { kind: "download-failed", problem: updateProblemFrom(refused, "download") };
    }
    return outcome;
  } finally {
    if (!panel.window.isDestroyed()) panel.window.off("closed", onClosed);
    if (!dockBarKept) setDockProgress(-1); // before any warning, not after it
  }
}

// Shell to page, the mirror of the exxperts:// deep links going the other
// way: the sandboxed page has no preload and no IPC, so the update state is
// written straight into it. Both channels are set, a property for a page that
// renders after the push and an event for one already on screen. Only the
// snapshot's own strings travel, JSON-encoded, and both of them are version
// numbers derived from parsed numeric triples.
function pushUpdateStateToPage(): void {
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  const detail = JSON.stringify({ ...getUpdateSnapshot(app.getVersion()), putOff: putOffVersion !== null && putOffVersion === getAvailableUpdate()?.version });
  void win.webContents.executeJavaScript(
    `{ const detail = ${detail};
       window.__exxpertsUpdate = detail;
       window.dispatchEvent(new CustomEvent("exxperts:update", { detail })); }
     true`,
  ).catch(() => undefined);
}

// The install offer, one place: which path a build can take is the updater's
// policy call, not the caller's.
async function offerUpdate(version: string, flow: UpdateFlow): Promise<void> {
  if (installPlan(updaterAvailability()) === "one-click") {
    await offerOneClickUpdate(version, flow);
  } else {
    await offerManualUpdate(version, flow);
  }
}

// The update button beside Settings and in Settings, General: the version it names is the version the
// shell already found, so offer that install directly. Rechecking first
// would cost a round trip and could answer a button reading "Update to
// v1.2.3" with a "you are on the latest version" dialog. Only a page whose
// state the shell no longer holds (a restart between render and click) takes
// the full check.
function startUpdateInstall(): Promise<void> {
  return inUpdateFlow(async (flow) => {
    const update = getAvailableUpdate();
    if (update) await offerUpdate(update.version, flow);
    else await checkForUpdatesInFlow(flow);
  });
}

// User-initiated check with visible feedback.
function manualUpdateCheck(): Promise<void> {
  return inUpdateFlow(checkForUpdatesInFlow);
}

async function checkForUpdatesInFlow(flow: UpdateFlow): Promise<void> {
  for (;;) {
    const panel = updateWindow(flow, lookingView());
    panel.show(lookingView());
    const result = await checkForUpdate(app.getVersion());
    refreshTrayMenu();
    // Closed while it looked: what it found stands in the menus and in Settings.
    if (panel.window.isDestroyed()) return;
    if (result === "update") {
      const update = getAvailableUpdate();
      if (update) await offerUpdate(update.version, flow);
      return;
    }
    if (result === "none") {
      if (!SMOKE) await panel.ask(newestView(app.getVersion()));
      return;
    }
    if (await askAfterFailure("check-for-updates-failed", app.getVersion(), flow) !== "try-again") return;
  }
}

// Apps that never restart must still learn about releases: after the launch
// check, the same anonymous version check repeats on this cadence.
const UPDATE_RECHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
// Small random spread per tick so long-running installs drift apart instead
// of hitting the feed in step.
const UPDATE_RECHECK_JITTER_MS = 5 * 60 * 1000;

let updateRecheckTimer: NodeJS.Timeout | null = null;

// The periodic re-check, same code path as the launch check (checkForUpdate
// -> onUpdateStateChanged -> tray entry + gear dot), so what it finds looks
// identical downstream. A self-rescheduling timeout instead of setInterval:
// the next wait is armed only after the current check settles, so ticks can
// never stack behind a slow feed. Not armed under smoke - the smoke asserts
// a deterministic check sequence and quits within seconds.
function scheduleUpdateRecheck(): void {
  if (SMOKE || quitting) return;
  const jitter = Math.round((Math.random() * 2 - 1) * UPDATE_RECHECK_JITTER_MS);
  updateRecheckTimer = setTimeout(() => {
    updateRecheckTimer = null;
    // An open update flow (a check, an offer, the panel or a warning) or a
    // pending quit-and-install owns the update state; re-arm and stay out of
    // its way.
    if (quitting || updaterQuitting || updateFlow) {
      scheduleUpdateRecheck();
      return;
    }
    void checkForUpdate(app.getVersion()).finally(scheduleUpdateRecheck);
  }, UPDATE_RECHECK_INTERVAL_MS + jitter);
  updateRecheckTimer.unref(); // a pending re-check must never keep the app alive
}

// Tray icon in both states. macOS: flat template glyph (OS inverts black +
// alpha), badge variant from the same generator. Windows/Linux: the brand
// tile (payload favicon, one mark everywhere), badged variant from the
// shell's assets (same composition, same generator).
function trayImage(badged: boolean): Electron.NativeImage {
  // Windows draws the picture it is given, so it gets one in the screen's own pixels: a 16 px one is blurred at 150 %.
  const side = process.platform === "win32" ? Math.round(16 * screen.getPrimaryDisplay().scaleFactor) : 16;
  // Once a room was asked from outside the app, the icon is that room's door.
  const door = askedFace(), picture = door && (badged && process.platform !== "darwin" ? door.news : door.door);
  if (picture) return doorIcon(picture, process.platform === "darwin" ? 18 : side);
  if (process.platform === "darwin") {
    const asset = badged ? "tray-template-badge.png" : "tray-template.png";
    let icon = nativeImage.createFromPath(path.join(__dirname, "..", "assets", asset));
    if (!icon.isEmpty()) {
      icon = icon.resize({ width: 18, height: 18 });
      icon.setTemplateImage(true);
    }
    return icon;
  }
  if (badged) {
    const icon = nativeImage.createFromPath(path.join(__dirname, "..", "assets", "tray-tile-badge.png"));
    return icon.isEmpty() ? icon : icon.resize({ width: side, height: side, quality: "best" });
  }
  const brandRoot = path.join(serverRoot(), "apps", "web-ui");
  let icon = nativeImage.createFromPath(path.join(brandRoot, "dist", "brand", "favicon.png"));
  if (icon.isEmpty()) icon = nativeImage.createFromPath(path.join(brandRoot, "public", "brand", "favicon.png"));
  return icon.isEmpty() ? icon : icon.resize({ width: side, height: side, quality: "best" });
}

// Unread/finished-task dot: set by the page's task-done signal while the
// window cannot be seen, cleared the moment the window is shown or focused.
let trayBadged = false;

/** How many rooms have something new: a Mac writes it beside the icon. */
let newsCount = 0;

function setTrayBadge(on: boolean, again = false): void {
  if (!tray || (on === trayBadged && !again)) return;
  trayBadged = on;
  if (!on) newsCount = 0;
  showTrayIcon();
}

function showTrayIcon(): void {
  const img = trayImage(trayBadged);
  if (!tray || img.isEmpty()) return; // never blank the tray for a missing asset
  tray.setImage(img);
  if (process.platform === "darwin") tray.setTitle(trayBadged && newsCount > 0 ? String(newsCount) : "");
}

function buildTray(): void {
  const icon = trayImage(false);
  trayIconOk = !icon.isEmpty();
  tray = new Tray(icon);
  tray.setToolTip("exxperts");
  refreshTrayMenu();
  // One press shows the rooms, with either button; on Windows two open the app, as people try there.
  tray.on("click", () => { void popUpTrayMenu(); });
  tray.on("right-click", () => { if (process.platform !== "linux") void popUpTrayMenu(); });
  if (process.platform === "win32") tray.on("double-click", showMainWindow);
}

// The menus are the page's to write (app-menu.ts): what it told last, and which window is in front.
let toldMenus: unknown = null;
const menuActs: MenuActs = {
  updates: () => { void manualUpdateCheck(); },
  browser: openInBrowser,
  wrong: () => { void showWhatsWrong(mainWindow ?? undefined, { inactive: SMOKE }); },
};

function buildAppMenu(): void {
  if (!Array.isArray(toldMenus)) return buildFirstMenu();
  const front = roomWindows().find((win) => win === lastInFront);
  Menu.setApplicationMenu(Menu.buildFromTemplate(menusFromPage(toldMenus, {
    mac: process.platform === "darwin",
    twoLines,
    acts: menuActs,
    image: (doors) => doorImage({ doors }, [1, 2]),
    pick: (id, byKey) => {
      const inFront = front && !front.isDestroyed() && !front.isMinimized() && roomWindowDoes(id) ? front : null, win = inFront ?? mainWindow;
      if (!win || win.isDestroyed()) return;
      // What a menu's line opens stands in the app's own window, so that comes first, or what is typed next would go to the
      // window before it. Also for `byKey`: the system says that of a line chosen with the arrows or read out, too.
      if (!inFront) showMainWindow();
      // As a press in the page: a file window opens for nothing less, and a press on the system's menu is none there.
      void win.webContents.executeJavaScript(`window.exxpertsMenu?.(${JSON.stringify(id)}, ${byKey}); true`, true).catch(() => undefined);
    },
    roomInFront: front !== undefined,
    onTop: front && keepsWindowsInFront() ? { on: front.isAlwaysOnTop(), set: (on) => {
      const stands = keepOnTop(front, on);
      void front.webContents.executeJavaScript(`window.exxpertsOnTop?.(${stands}); true`).catch(() => undefined);
      buildAppMenu();
    } } : null,
  })));
}

// Before the page has told its menus: what the shell can do by itself. macOS keeps the app's own items in the menu with
// its name; Windows and Linux in File and Help.
function buildFirstMenu(): void {
  const mac = process.platform === "darwin";
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(mac
      ? [{
          label: "exxperts",
          submenu: [
            { role: "about" as const },
            { label: "Check for Updates…", click: () => { void manualUpdateCheck(); } },
            { type: "separator" as const },
            { label: "Open in Browser", click: openInBrowser },
            { type: "separator" as const },
            { role: "services" as const },
            { type: "separator" as const },
            { role: "hide" as const },
            { role: "hideOthers" as const },
            { role: "unhide" as const },
            { type: "separator" as const },
            { role: "quit" as const },
          ],
        }]
      : [{
          label: "File",
          submenu: [
            { label: "Open in Browser", click: openInBrowser },
            { type: "separator" as const },
            { role: "close" as const },
            { label: "Quit exxperts", role: "quit" as const },
          ],
        }]),
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: (_item, window) => reloadOnceKept(window) },
        { type: "separator" },
        { role: "resetZoom" },
        ...zoomInEntries(mac),
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { type: "separator" },
        { label: "Developer Tools", role: "toggleDevTools" },
      ],
    },
    { role: "windowMenu" },
    ...(mac ? [] : [{
      label: "Help",
      submenu: [
        { label: "Check for Updates…", click: () => { void manualUpdateCheck(); } },
        { type: "separator" as const },
        { label: "About exxperts", role: "about" as const },
      ],
    }]),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function confirmTakeover(): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: "question",
    title: "exxperts",
    message: "exxperts is already running on this computer",
    detail: `It was started outside this app, for example from a terminal. To open here, the app closes that one and starts its own, with the same rooms.\n\nBrowser tabs that use it need a new sign-in link afterwards: choose Open in Browser from the exxperts ${process.platform === "darwin" ? "menu at the top of the screen" : "icon by the clock"}.`,
    buttons: ["Close it and continue", "Quit"],
    defaultId: 0,
    cancelId: 1,
  });
  return response === 0;
}

// Server-crash watchdog: an unexpected child death gets ONE quiet automatic
// restart (same state dir, same token file, the page's WebSocket reconnect
// picks the new server up seamlessly); a second crash within the window is a
// real problem and surfaces a window with what to do and the log instead of a
// crash loop.
const WATCHDOG_RESET_MS = 10 * 60_000;
let watchdogRestarts = 0;
let lastCrashAt = 0;
let smokeWatchdogRestarted = false;
let crashSurfacedAt = 0;

// A crash DURING the restart re-enters handleServerCrash (the new child's
// exit fires the watchdog while waitReady is still throwing) - without the
// cooldown the user gets the same window twice.
function surfaceCrash(message: string, tail: string): void {
  if (Date.now() - crashSurfacedAt < 5000) return;
  crashSurfacedAt = Date.now();
  showProblem(STOPPED_TITLE, {
    heading: "exxperts stopped working",
    lead: "It could not get going again by itself. Your rooms and conversations are kept. An answer that was being written may be cut off.",
    message, tail,
  });
}

const STOPPED_TITLE = "exxperts stopped";
const START_FAILED_TITLE = "exxperts could not start";

// The window for a stop the app could not mend: what happened in plain
// words, what to do about it with the buttons that do it, and the server's
// own words underneath for whoever helps.
function showProblem(title: string, words: { heading: string; lead: string; message: string; tail: string }): void {
  showTextWindow(title, words.heading, `${words.message}\n\n${words.tail || "(no server output)"}`, {
    lead: words.lead,
    steps: [
      "Restart exxperts. That is often enough.",
      "If it happens again, choose See what's wrong. It checks exxperts and says how to fix what it finds.",
    ],
    door: "is-waiting",
    detailsLabel: "Technical details, for whoever helps you",
    buttons: [
      { label: "See what's wrong", press: () => { void showWhatsWrong(mainWindow ?? undefined, { inactive: SMOKE }); } },
      { label: "Restart exxperts", main: true, press: restartApp },
    ],
    inactive: SMOKE,
  });
}

// The whole app, not the server alone: a start of its own checks the port,
// moves data that waits to be moved and signs in again.
function restartApp(): void {
  startAgain();
  app.quit();
}

// What went wrong with a start, in the person's words. The errors that say
// only that the server ended or stayed silent get a plain sentence; every
// other one names its own cause and is the sentence.
function startProblem(message: string): string {
  if (/exited during startup/.test(message)) return "Something stopped it while it was starting. Your rooms and conversations are kept.";
  if (/did not become ready/.test(message)) return "It was starting for several minutes and never got ready. Your rooms and conversations are kept.";
  return message;
}

// Data profiles: a switch exits the server with a sentinel code after
// updating the active-profile pointer. Nothing to swap: server.start()
// resolves the pointer through serverEnv() and lands on the new profile;
// this shell only restarts and signs the window back in.
function isProfileSwitchExit(code: number): boolean {
  try {
    return code === stateProfilesModule().SWITCH_EXIT_CODE;
  } catch {
    return false;
  }
}

const stoppedLoading = (win: BrowserWindow) => new Promise<void>((resolve) => {
  if (win.webContents.isLoading()) win.webContents.once("did-stop-loading", () => resolve());
  else resolve();
});

async function handleProfileSwitch(): Promise<void> {
  try {
    const target = stateProfilesModule().readActiveProfile(stateHome());
    console.error(`[profile] switching to ${target === null ? "the standard profile" : `"${target}"`}`);
  } catch {
    // Log-only lookup; the restart below is what matters.
  }
  try {
    server.start();
    await server.waitReady(60_000);
    // The auth token lives inside the profile, so the switch rotated it; the
    // window must sign in again rather than reconnect with the stale cookie.
    authToken = await server.authToken();
    const win = mainWindow;
    if (win && !win.isDestroyed()) {
      const signIn = windowSignIn(authToken);
      await loadPastTakeovers(() => win.loadURL(signIn), () => stoppedLoading(win));
      showMainWindow();
    }
  } catch (err) {
    surfaceCrash("The exxperts server did not come back after a profile switch.", `${err instanceof Error ? err.message : String(err)}\n\n${server.logTail()}`);
  }
}

async function handleServerCrash(code: number | null, signal: string | null): Promise<void> {
  if (quitting) return;
  // Its chat has no server any more; the room itself opens again in the app's window.
  askWindow()?.destroy();
  // A profile switch is not a crash: handle it before the watchdog counters
  // so it never consumes the single allowed automatic restart.
  if (code !== null && isProfileSwitchExit(code)) {
    // The rooms in them aren't the other profile's.
    closeRoomWindows();
    await handleProfileSwitch();
    return;
  }
  const now = Date.now();
  if (now - lastCrashAt > WATCHDOG_RESET_MS) watchdogRestarts = 0;
  lastCrashAt = now;
  watchdogRestarts += 1;
  const summary = `The exxperts server stopped unexpectedly (code ${code ?? "?"}${signal ? `, signal ${signal}` : ""}).`;
  console.error(`[watchdog] ${summary} restart attempt ${watchdogRestarts}`);
  // A room's own window stays with what is typed in it: its page finds the server again, as the app's own does.
  if (watchdogRestarts > 1) {
    closeRoomWindows();
    surfaceCrash(`${summary} It was restarted once already; not retrying.`, server.logTail());
    return;
  }
  try {
    server.start({ sameSitting: true });
    await server.waitReady(30_000);
    smokeWatchdogRestarted = true;
    console.error("[watchdog] server restarted");
  } catch (err) {
    closeRoomWindows();
    surfaceCrash(`${summary} The automatic restart failed.`, `${err instanceof Error ? err.message : String(err)}\n\n${server.logTail()}`);
  }
}

// After a failed startup there is no tray and no main window; once the user
// closes the error and what's-wrong windows nothing visible remains, so the app
// must exit instead of lingering as a Task Manager ghost.
let startupHasFailed = false;

async function startupFailed(err: unknown): Promise<void> {
  // A user-initiated quit mid-startup (closing the boot window) stops the
  // server, which makes the readiness wait throw; that is a cancellation,
  // not a failure, and must not flash error windows on the way out.
  if (quitting) return;
  const message = err instanceof Error ? err.message : String(err);
  const tail = server.logTail();
  if (SMOKE) smokeFail(`${message}\n${tail}`);
  startupHasFailed = true;
  closeBootWindow();
  showProblem(START_FAILED_TITLE, { heading: "exxperts could not start", lead: startProblem(message), message, tail });
}

// Startup readiness with patience: the plain 60s waitReady cap is right for
// the watchdog (a warm restart) but wrong for a cold first launch, where the
// TypeScript loader plus an antivirus sweep of a fresh install can genuinely
// exceed it. A timeout with the child still alive means "slow", not "dead":
// tell the user and keep waiting. A dead child means a real failure and
// throws immediately with its log. The outer ceiling exists only so a server
// that never answers cannot spin the boot window forever.
const BOOT_WAIT_ROUND_MS = 60_000;
const BOOT_WAIT_MAX_MS = 10 * 60_000;

async function waitReadyPatiently(): Promise<void> {
  const started = Date.now();
  let slowShown = false;
  for (;;) {
    try {
      await server.waitReady(BOOT_WAIT_ROUND_MS);
      return;
    } catch (err) {
      if (!server.running) throw err;
      if (Date.now() - started >= BOOT_WAIT_MAX_MS) {
        // The per-round error says "within 60s"; the give-up message must
        // report the true total wait.
        throw new Error(`The exxperts server did not become ready after ${Math.round((Date.now() - started) / 60_000)} minutes.`);
      }
      const waited = Math.round((Date.now() - started) / 1000);
      console.error(`[boot] server not ready after ${waited}s; still waiting`);
      // One plain line, set on the first timeout and left as it is: the
      // seconds go to the log, not the screen.
      if (!slowShown) {
        setBootStatus("Still starting", "This is taking longer than usual. exxperts opens as soon as it is ready.");
        slowShown = true;
      }
    }
  }
}

const PROFILES_OFFERED = 6;

// Which profile was open can't be told (its note is damaged, or its folder is
// gone): the person says which one, and nothing runs before that. The standard
// one opened in its place would show other rooms and run its own tasks. False:
// the person quit.
async function profileKnown(): Promise<boolean> {
  const profiles = stateProfilesModule();
  const unsure = profiles.profileProblem?.(stateHome());
  if (!unsure) return true;
  if (SMOKE) smokeFail(unsure.message);
  setBootStatus("Waiting for your answer");
  const named = unsure.profiles.slice(0, PROFILES_OFFERED);
  const buttons = ["Standard profile", ...named, "Quit"];
  const { response } = await dialog.showMessageBox({
    type: "question",
    title: "exxperts",
    message: "Which profile do you want to open?",
    detail: `${unsure.what}\n\nNothing is lost, and nothing runs until you choose.${named.length < unsure.profiles.length ? " Your other profiles are in Settings once exxperts is open." : ""}`,
    buttons,
    cancelId: buttons.length - 1,
    noLink: true,
  });
  if (response === buttons.length - 1) return false;
  profiles.writeActiveProfile(stateHome(), response === 0 ? null : named[response - 1]!);
  return true;
}

async function boot(): Promise<void> {
  if (await refusedWithoutSandbox()) {
    app.exit(1);
    return;
  }
  wearAppearance();
  keepLinuxEntries();
  const reach = keysReachEverywhere();
  markDownloads(session.defaultSession, (message) => console.warn(message));
  tellDownloads(session.defaultSession, { origin: SERVER_ORIGIN, token: () => authToken }, (message) => console.warn(message));
  // --hidden = explicit (Windows login item, smoke); wasOpenedAtLogin = the
  // macOS login-item signal.
  const startHidden = process.argv.includes("--hidden")
    || (!SMOKE && app.getLoginItemSettings().wasOpenedAtLogin);
  // Feedback before anything slow can happen. An auto-started (hidden) boot
  // stays invisible as before. Closing this window mid-startup is the user
  // aborting the launch: quit (which also stops the server child).
  if (!startHidden) {
    showBootWindow(() => {
      if (!quitting) app.quit();
    }, { inactive: SMOKE });
  }

  const state = await probePort();
  const elsewhere = state.kind === "free" && !SMOKE ? await runningElsewhere() : null;
  if (state.kind === "exxperts" || elsewhere !== null) {
    if (SMOKE) smokeFail(`port ${PORT} already has an exxperts server`);
    setBootStatus("Waiting for your answer");
    if (!(await confirmTakeover())) {
      app.exit(0);
      return;
    }
    setBootStatus("Closing the other exxperts");
    await takeOverPort(elsewhere ?? PORT);
  } else if (state.kind === "other") {
    if (SMOKE) smokeFail(`port ${PORT} occupied by ${state.detail}`);
    setBootStatus("Not started");
    await dialog.showMessageBox({
      type: "error",
      title: "exxperts",
      message: "Another program is in the way",
      detail: `exxperts needs port ${PORT} on this computer, and another program is using it (${state.detail}).\n\nClose that program and open exxperts again. Restarting the computer usually helps too.`,
      buttons: ["Quit"],
    });
    app.exit(1);
    return;
  }

  if (!(await profileKnown())) {
    app.exit(0);
    return;
  }
  setBootStatus();
  server.start();
  await waitReadyPatiently();
  setBootStatus("Opening your rooms");
  authToken = await server.authToken();

  buildTray();
  buildAppMenu();
  mainWindow = createMainWindow(startHidden);
  keysEverywhere = await reach;
  answerThePage();
  if (!SMOKE) {
    if (keysEverywhere) {
      takeKeptKeys("ask", askByKeys);
      takeKeptKeys("point", pointAtScreen);
    }
    void face(deskDoorOn() ? deskDoorRoom() : null, 0, !deskDoorOn()).then(takeFace);
  }
  onUpdateStateChanged(refreshTrayMenu);
  onUpdateStateChanged(pushUpdateStateToPage);
  // Every load gets the state, not just the first: a reload drops the page's
  // copy, and a check that landed while the app was on another page would
  // otherwise never reach the settings menu.
  mainWindow.webContents.on("did-finish-load", pushUpdateStateToPage);
  server.onUnexpectedExit((code, signal) => { void handleServerCrash(code, signal); });
  // Neither a notice the page raises while it loads is a failed start, nor a page that loads itself anew meanwhile.
  const first = mainWindow, signIn = windowSignIn(authToken);
  await loadPastTakeovers(() => first.loadURL(signIn).catch((error) => { if (!isOwnSign(error)) throw error; }), () => stoppedLoading(first));
  // Hand off: reveal the loaded app window first, then retire the boot
  // window, so there is never a moment with nothing on screen.
  await firstViewDrawn(mainWindow);
  if (!startHidden) showMainWindow();
  closeBootWindow();
  void lookAtRooms(true);
  keepLookingAtRooms();

  // One anonymous version check at launch, after the app is on screen so it
  // can never delay startup. It asks the release feed for the latest tag and
  // sends nothing about this machine; a failure stays silent (offline is a
  // normal state). Once it settles - not in parallel with it - the six-hour
  // re-check cadence starts, so an app that never restarts still hears about
  // releases.
  void checkForUpdate(app.getVersion()).finally(scheduleUpdateRecheck);

  if (SMOKE) await smokeReport();
  else if (!app.isPackaged && process.env.EXXPERTS_DESKTOP_PANEL_DEMO) void panelDemo();
}

// Screenshot hook for the update window, dev runs only (a packaged app never
// sets the variable and the gate above also requires an unpackaged app):
// EXXPERTS_DESKTOP_PANEL_DEMO=looking|newest|offer|checking|downloading|installing
// or check-failed|check-for-updates-failed|download-failed opens it in that
// state, EXXPERTS_DESKTOP_PANEL_THEME=dark|light pins the theme,
// EXXPERTS_DESKTOP_PANEL_SHOT=<file> captures it and quits. Its buttons do
// nothing but close it; the update flow itself is not run. The version shown
// is the one the launch check found (the test feed's), else the running one.
async function panelDemo(): Promise<void> {
  const state = process.env.EXXPERTS_DESKTOP_PANEL_DEMO;
  const theme = process.env.EXXPERTS_DESKTOP_PANEL_THEME;
  if (theme === "dark" || theme === "light") nativeTheme.themeSource = theme;
  await checkForUpdate(app.getVersion());
  const version = getAvailableUpdate()?.version ?? app.getVersion();
  const windows = process.platform === "win32", mb = 1024 * 1024;
  const view = state === "looking" ? lookingView()
    : state === "newest" ? newestView(app.getVersion())
      : state === "offer" ? offerView(version, { windows })
        : state === "downloading" ? downloadingView(version, 18 * mb, 59 * mb, "about 10 seconds left")
          : state === "installing" ? installingView(version, windows)
            : state === "check-failed" || state === "check-for-updates-failed" || state === "download-failed" ? failedView(state, version, app.getVersion(), "Reason: HTTP_ERROR_504, HTTP 504: 504 Gateway Timeout")
              : checkingView(version);
  const panel = openUpdatePanel(view, { parent: mainWindow ?? undefined });
  const shot = process.env.EXXPERTS_DESKTOP_PANEL_SHOT;
  if (!shot) {
    await panel.ask(view);
    panel.close();
    return;
  }
  await new Promise((r) => setTimeout(r, 1500)); // let the page load, render and show
  if (!panel.window.isDestroyed()) fs.writeFileSync(shot, (await panel.window.webContents.capturePage()).toPNG());
  app.quit();
}

// On a loaded machine capturePage can fail once (Chromium's compositor
// answers UnknownVizError) and succeed a moment later. A capture that keeps
// failing still fails the smoke, naming the error and the tries.
const SMOKE_CAPTURE_TRIES = 3;

async function captureForSmoke(contents: Electron.WebContents): Promise<Electron.NativeImage> {
  for (let tries = 1; ; tries++) {
    try {
      return await contents.capturePage();
    } catch (err) {
      if (tries === SMOKE_CAPTURE_TRIES) {
        throw new Error(`capturePage failed after ${tries} tries: ${err instanceof Error ? err.message : String(err)}`);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

// Automated end-to-end check: prints what the window actually landed on and
// captures a screenshot, then quits cleanly (which also stops the server).
async function smokeReport(): Promise<void> {
  const win = mainWindow;
  if (!win) smokeFail("no window");
  const url = win.webContents.getURL();
  const title = win.getTitle();
  // Boot visibility must be read BEFORE the deep-link exercise below, which
  // legitimately shows a hidden window.
  const hiddenExpected = process.argv.includes("--hidden");
  const bootVisibleOk = hiddenExpected ? !win.isVisible() : win.isVisible();
  const bootWindow = win.isVisible() ? "visible" : "hidden";
  // Boot feedback: a visible boot must have shown the loading window and
  // retired it by now; a hidden (login-item) boot must never have shown it.
  const bootFeedbackOk = hiddenExpected
    ? !bootWindowWasShown()
    : bootWindowWasShown() && !bootWindowOpen();
  const shot = process.env.EXXPERTS_DESKTOP_SMOKE_SHOT && !process.argv.includes("--hidden")
    ? process.env.EXXPERTS_DESKTOP_SMOKE_SHOT : undefined;
  await new Promise((r) => setTimeout(r, 3500)); // let the SPA render past the redirect
  if (shot) {
    const image = await captureForSmoke(win.webContents);
    fs.writeFileSync(shot, image.toPNG());
  }
  const landedUrl = win.webContents.getURL();
  // Exercise window-state persistence for real: remove any prior file, then
  // resize to bounds the restore path cannot have produced, and require the
  // fresh file to record them (existsSync alone passes vacuously on a stale
  // file, and resizing to the restored bounds fires no event at all).
  const stateFile = path.join(app.getPath("userData"), "window-state.json");
  fs.rmSync(stateFile, { force: true });
  // The target width must differ from the CURRENT width (a restored state
  // from a prior smoke run could equal a fixed target, firing no resize
  // event and leaving the assertion vacuously red).
  const smokeWidth = win.getBounds().width === 1234 ? 1286 : 1234;
  win.setBounds({ x: 80, y: 80, width: smokeWidth, height: 789 });
  await new Promise((r) => setTimeout(r, 1600)); // debounce is 500ms; leave slack for a loaded machine
  let stateOk = false;
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, "utf8")) as { bounds?: { width?: number } };
    stateOk = saved.bounds?.width === smokeWidth;
  } catch {
    stateOk = false;
  }
  // Exercise the what's-wrong window end to end too: the check runs, its output
  // lands in the rendered pre, and the window screenshots alongside the app.
  const healthWin = await showWhatsWrong(undefined, { inactive: SMOKE });
  const healthText: unknown = await healthWin.webContents
    .executeJavaScript(`document.querySelector("pre").textContent`)
    .catch(() => "");
  const healthOk = typeof healthText === "string" && healthText.includes("Node");
  if (shot && !healthWin.isDestroyed()) {
    await new Promise((r) => setTimeout(r, 600)); // let the updated DOM paint before capturing
    const healthImage = await captureForSmoke(healthWin.webContents);
    fs.writeFileSync(shot.replace(/\.png$/, "-health.png"), healthImage.toPNG());
  }
  healthWin.close();
  // On a Mac the sidebar's top row and the arrows are driven, and an app that
  // has no AI yet shows no sidebar: it gets one that is never called, and a
  // room. A scratch home only: these files would otherwise land in a real one.
  const arrowsDriven = process.platform === "darwin" && win.isVisible() && !!process.env.EXXPERTS_DESKTOP_SCRATCH_HOME;
  if (arrowsDriven) {
    const agentDir = path.join(stateHome(), ".exxperts", "agent");
    const appDir = path.join(stateHome(), ".exxperts", "app");
    fs.mkdirSync(agentDir, { recursive: true });
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-gpt": { name: "Fake GPT", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } } }), { mode: 0o600 });
    fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-gpt": { type: "api_key", key: "synthetic-gpt" } }), { mode: 0o600 });
    fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" }] }), { mode: 0o600 });
    fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-gpt" }), { mode: 0o600 });
    await win.webContents.executeJavaScript(`fetch("/api/persistent-agents").then((res) => res.json()).then((rooms) => JSON.stringify(rooms).includes("Arrows Room") || fetch("/api/persistent-agents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Arrows Room", userName: "Smoke" }) }).then((res) => res.ok))`).catch(() => false);
    // On All rooms, the arrows' first entry: from its own address the app would open in the room.
    await win.webContents.executeJavaScript(`location.replace("#/rooms")`).catch(() => {});
    win.webContents.reload();
    for (let tries = 0; tries < 100; tries += 1) {
      await new Promise((r) => setTimeout(r, 100));
      if (!win.webContents.isLoading() && await win.webContents.executeJavaScript(`(document.querySelector(".sidebar .logo")?.getBoundingClientRect().height ?? 0) > 0`).catch(() => false)) break;
    }
  }
  // The drag-region wiring is invisible in screenshots (native traffic
  // lights are window chrome); assert the computed styles instead.
  const dragRegion: string = process.platform !== "darwin" ? "n/a" : await win.webContents
    .executeJavaScript(`(() => {
      const h = document.querySelector(".sidebar-header");
      if (!h) return "no-header";
      const cs = getComputedStyle(h);
      const strip = document.querySelector(".desktop-drag-strip");
      const ss = strip ? getComputedStyle(strip) : null;
      // The strip is the window's first row, 50 window points tall, and zoomed in as tall as what stands on it.
      const stripOk = !!ss && ss.display === "block" && ss.position === "fixed" && ss.webkitAppRegion === "drag" && Math.abs(parseFloat(ss.height) * ${win.webContents.getZoomFactor()} - ${Math.max(50, 46 * win.webContents.getZoomFactor())}) <= 0.5;
      const cls = document.documentElement.className;
      // The drag strip is the window buttons' row; the logo has its own row
      // under it, and the list starts below the logo, never inside the strip,
      // where a click would drag the window.
      const stripBottom = strip ? strip.getBoundingClientRect().bottom : 0;
      const box = (el) => el ? el.getBoundingClientRect() : null;
      const lb = box(h.querySelector("img.logo"));
      const ib = box(h.parentElement.querySelector(".rooms-sidebar-scroll"));
      const rowOk = !!lb && !!ib && lb.height > 0 && lb.top >= stripBottom && ib.top >= lb.bottom;
      return cls.includes("desktop-app-mac") && cs.webkitAppRegion === "drag" && rowOk && stripOk
        ? "ok" : "fail(" + cls + "|" + cs.webkitAppRegion + "|logo=" + (lb ? [lb.left, lb.top, lb.right, lb.bottom].map(Math.round).join(",") : "none") + "|listTop=" + (ib ? Math.round(ib.top) : "none") + "|stripBottom=" + Math.round(stripBottom) + "|strip=" + (ss ? ss.display + "," + ss.webkitAppRegion : "missing") + ")";
    })()`)
    .catch(() => "error");
  const dragOk = dragRegion === "ok" || dragRegion === "n/a";
  // A fresh profile opens the first-run guide by itself, and a right-click on
  // its overlay finds no selection: close it as a click outside does.
  const guideClosed = `(() => { const overlay = document.querySelector(".help-overlay"); overlay?.click(); return !overlay; })()`;
  for (let tries = 0; tries < 10; tries += 1) {
    if (await win.webContents.executeJavaScript(guideClosed).catch(() => true)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  // Context menu: select the heading, then deliver a real right-click at the
  // centre of its own box; the handler must have produced at least a copy
  // item. A fixed point drifts off the heading when the page's look moves
  // it, and a right-click off the text builds nothing once the selection is
  // gone. No heading fails the check.
  const heading = await win.webContents.executeJavaScript(
    `(() => { const h = document.querySelector("h1"); if (!h) return null; getSelection().selectAllChildren(h); const r = h.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`,
  ).catch(() => null) as { x: number; y: number } | null;
  if (heading) {
    win.webContents.sendInputEvent({ type: "mouseDown", x: heading.x, y: heading.y, button: "right", clickCount: 1 });
    win.webContents.sendInputEvent({ type: "mouseUp", x: heading.x, y: heading.y, button: "right", clickCount: 1 });
    await new Promise((r) => setTimeout(r, 600));
  }
  const contextOk = heading !== null && smokeContextMenuItems >= 1;
  const spellOk = win.webContents.session.spellCheckerEnabled;
  // Deep-link plumbing: the page navigating to exxperts://focus must be
  // intercepted (handler fires, window URL untouched).
  await win.webContents.executeJavaScript(`window.location.href = "exxperts://focus"; "sent"`).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 400));
  // In a hidden boot the deep link must additionally REVEAL the window (the
  // notification-click path end to end).
  const deepLinkOk = smokeDeepLink && win.webContents.getURL().startsWith(SERVER_ORIGIN) && (!hiddenExpected || win.isVisible());
  const notifPerm: unknown = await win.webContents
    .executeJavaScript(`typeof Notification === "undefined" ? "missing" : Notification.permission`)
    .catch(() => "error");
  const notifOk = notifPerm === "granted";
  const payload = payloadVersion();
  // The page's own way to the shell answers: Settings reads launch at login there.
  const told = await win.webContents.executeJavaScript("window.exxpertsShell.settings()").catch(() => null) as ReturnType<typeof shellSettings> | null;
  const loginItemPresent = told !== null && (!app.isPackaged ? told.login === null : typeof told.login === "boolean");
  // A server asking the updater's requests for a client certificate gets
  // none; the same question from a page is left to Electron.
  const certificateAnswer = (from: Electron.WebContents | null) => {
    let prevented = false;
    let answer = "none given";
    app.emit("select-client-certificate", { preventDefault: () => { prevented = true; } }, from, "https://localhost/", [{}],
      (certificate?: Electron.Certificate) => { answer = certificate ? "certificate" : "no certificate"; });
    return `${prevented ? "ours" : "Electron's"}, ${answer}`;
  };
  const clientCertOk = certificateAnswer(null) === "ours, no certificate" && certificateAnswer(win.webContents) === "Electron's, none given";
  // App menu (macOS habit): Check for Updates… lives next to About.
  const appSubmenu = Menu.getApplicationMenu()?.items[0]?.submenu;
  const appMenuOk = process.platform !== "darwin"
    || (!!appSubmenu && appSubmenu.items.some((i) => i.label === "Check for Updates…"));
  // Update notice: the compare logic is asserted as a table (incl. the
  // 0.6.10-vs-0.6.8 numeric case); the live feed result is environmental
  // (none today, update after a newer release ships, error offline) so it is
  // asserted for tray-menu CONSISTENCY, not for a specific value.
  const updateLogicOk =
    isNewerVersion("0.6.8", "0.7.0")
    && isNewerVersion("0.6.8", "v0.6.10")
    && !isNewerVersion("0.6.8", "0.6.8")
    && !isNewerVersion("0.7.0", "0.6.9")
    && !isNewerVersion("0.6.8", "garbage")
    && !isNewerVersion("0.6.8", "0.6.8-rc.1");
  const updateCheck = await checkForUpdate(app.getVersion());
  refreshTrayMenu();
  const updateItemShown = trayMenu?.items.some((i) => i.label.startsWith("Update to ")) ?? false;
  let updateConsistent = updateCheck === "update" ? updateItemShown : !updateItemShown;
  // Under the fake-feed smoke mode the positive outcome is REQUIRED, not
  // environmental.
  if (process.env.EXXPERTS_DESKTOP_EXPECT_UPDATE === "1" && updateCheck !== "update") updateConsistent = false;
  // The one-click updater's install-variant policy, under the test feed
  // with an update on offer: an override feed makes even a dev build "ok",
  // and the policy table must hold. The real download and install cannot run
  // against a dev build (Squirrel.Mac needs a signed packaged app); that
  // stays a manual packaged-build test.
  let updaterFlow = "not-exercised";
  if (process.env.EXXPERTS_DESKTOP_EXPECT_UPDATE === "1") {
    const availability = updaterAvailability();
    const policyOk = installPlan("ok") === "one-click" && installPlan("portable") === "manual" && installPlan("dev") === "manual";
    updaterFlow = availability === "ok" && policyOk ? "ok" : `fail(availability=${availability},policy=${policyOk ? "ok" : "fail"})`;
  }
  const updaterFlowOk = updaterFlow === "ok" || updaterFlow === "not-exercised";
  // The notice in the app window, end to end under the fake feed: the state
  // the shell pushed into the page must have produced the button beside
  // Settings, and Settings, General must offer that version (a DOM read, so a
  // renderer that silently dropped the push cannot smoke green). Settings is
  // closed again so later assertions see the same page.
  let updateNoticeUi = "not-exercised";
  if (process.env.EXXPERTS_DESKTOP_EXPECT_UPDATE === "1") {
    const beside: unknown = await win.webContents
      .executeJavaScript(`(() => {
        const button = document.querySelector(".sidebar-update");
        document.querySelector(".sidebar-config-gear")?.click();
        return button ? button.getAttribute("aria-label") : "no-button";
      })()`)
      .catch(() => "error");
    await new Promise((r) => setTimeout(r, 400)); // let Settings draw
    const row: unknown = await win.webContents
      .executeJavaScript(`(() => {
        const row = document.querySelector(".update-row");
        const said = row ? row.querySelector(".settings-row-sub").textContent + "|" + row.querySelector("button").textContent : "no-row";
        document.querySelector('.settings-dialog button[aria-label^="Close"]')?.click();
        return said;
      })()`)
      .catch(() => "error");
    await new Promise((r) => setTimeout(r, 300));
    updateNoticeUi = beside === "Update exxperts to 9.9.9" && row === "exxperts 9.9.9 is here|Update"
      ? "ok"
      : `fail(beside=${String(beside)},row=${String(row)})`;
  }
  const updateNoticeUiOk = updateNoticeUi === "ok" || updateNoticeUi === "not-exercised";
  // The update attempt, end to end under the test feed, which the rows
  // steer by asking it (scripts/test-update-feed.mjs). A download cannot run
  // against a dev build, so an attempt that gets past the check ends on the
  // download warning. Warnings are skipped under the smoke and noted in
  // smokeWarnings; the record is the real file in this run's userData.
  let updatePanel = "not-exercised";
  let updateTryAgain = "not-exercised";
  let updateCancel = "not-exercised";
  let updateOneFlow = "not-exercised";
  let updateRecord = "not-exercised";
  const feedUrl = process.env.EXXPERTS_DESKTOP_UPDATE_FEED ?? "";
  if (process.env.EXXPERTS_DESKTOP_EXPECT_UPDATE === "1" && feedUrl) {
    const feed = async (step: "next" | "release" | "seen", plans?: unknown[]): Promise<{ requests?: string[] }> =>
      (await fetch(new URL(`__test/${step}`, feedUrl), plans || step === "release" ? { method: "POST", body: JSON.stringify(plans ?? []) } : {})).json() as Promise<{ requests?: string[] }>;
    const seen = async () => (await feed("seen")).requests ?? [];
    const channelFiles = (paths: string[]) => paths.filter((p) => p.endsWith(".yml")).length;
    const until = async (done: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => {
      for (const end = Date.now() + ms; Date.now() < end;) {
        if (await done()) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return done();
    };
    const settled = (work: Promise<void>) => {
      const state = { done: false };
      void work.then(() => { state.done = true; });
      return state;
    };
    // The read is raced against a short timer: a window closed before its
    // page has loaded leaves executeJavaScript pending for ever.
    const stateLineOf = async (panel: BrowserWindow): Promise<string> => {
      let line: unknown = "";
      for (let i = 0; i < 40 && !line && !panel.isDestroyed(); i++) {
        line = await Promise.race([
          panel.webContents
            .executeJavaScript(`document.getElementById("state")?.textContent ?? ""`)
            .catch(() => ""),
          new Promise<string>((r) => setTimeout(() => r(""), 500)),
        ]);
        if (!line) await new Promise((r) => setTimeout(r, 50));
      }
      return String(line);
    };
    const recordFile = path.join(app.getPath("userData"), UPDATE_PROBLEM_FILE);
    fs.rmSync(recordFile, { force: true });
    const downloads = smokeCountDownloads();

    // The quiet tries and the panel: the feed answers 504 twice, then the
    // release, so the third try finds it and the attempt reaches the
    // download step, whose dev-build failure is what the record keeps. The
    // install offer (skipped under the smoke) must open the window as a child
    // of the app window, as wide as it should be and as tall as its page,
    // reading "Checking for the update" (a DOM read) through the tries; then
    // it closes, and the Dock/taskbar bar ends cleared (-1), observed
    // by wrapping the app window's own setProgressBar for the duration. No
    // panel at all is a hard failure (the rest of the block has nothing to
    // read).
    const progressBars: number[] = [];
    const realSetProgressBar = win.setProgressBar.bind(win);
    const recordingSetProgressBar: typeof win.setProgressBar = (progress, options) => {
      progressBars.push(progress);
      realSetProgressBar(progress, options);
    };
    win.setProgressBar = recordingSetProgressBar;
    await feed("next", [{ status: 504 }, { status: 504 }]);
    let seenBefore = (await seen()).length;
    const flow = startUpdateInstall();
    const findPanel = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === "exxperts update" && w.getParentWindow() === win);
    let panel: BrowserWindow | undefined;
    for (let i = 0; i < 60 && !panel; i++) {
      panel = findPanel(); // first look before any wait: a window closed at once is still seen
      if (!panel) await new Promise((r) => setTimeout(r, 50));
    }
    if (!panel) smokeFail('update panel: no child window titled "exxperts update" appeared within 3 s of the install offer');
    const stateLine = await stateLineOf(panel);
    const contentSize = panel.isDestroyed() ? [] : panel.getContentSize();
    const pageHeight: unknown = panel.isDestroyed() ? 0 : await panel.webContents.executeJavaScript(`Math.ceil(document.querySelector("main").getBoundingClientRect().height)`).catch(() => 0);
    await flow;
    await new Promise((r) => setTimeout(r, 300)); // let the close land
    const closed = panel.isDestroyed() || !BrowserWindow.getAllWindows().includes(panel);
    win.setProgressBar = realSetProgressBar;
    const barCleared = progressBars.length > 0 && progressBars[progressBars.length - 1] === -1;
    const triesSeen = channelFiles((await seen()).slice(seenBefore));
    const afterTries = readUpdateProblem(app.getPath("userData"));
    const triesOk = triesSeen === 3 && downloads() === 1 && smokeWarnings.join(",") === "download-failed" && afterTries?.step === "download";
    // The installing panel must keep honouring a programmatic close: both
    // install paths quit the app by closing every window through the normal
    // close event, so a panel that refused that close would keep the app
    // open while it says that it opens again. A second panel goes to its installing
    // state; it must still be closable on every platform (setClosable(false)
    // makes the quit's close a no-op on macOS and cancels the quit on
    // Windows). Then it is closed the way the quit closes it: on macOS it
    // must be gone; on Windows and Linux a close before the app's own quit
    // is the user's and must be refused, and the quit's release is read from
    // Electron's source, not exercised here. The smoke's own quit below
    // cannot stand in for this: under the smoke before-quit ends in
    // app.exit, which closes no window.
    const installingPanel = openUpdatePanel(installingView("9.9.9", process.platform === "win32"), { parent: win, inactive: SMOKE });
    installingPanel.hold();
    await new Promise((r) => setTimeout(r, 600));
    const closableOff = installingPanel.window.isClosable();
    installingPanel.window.close();
    await new Promise((r) => setTimeout(r, 300));
    const installingClosed = process.platform === "darwin" ? installingPanel.window.isDestroyed() : !installingPanel.window.isDestroyed();
    if (!installingPanel.window.isDestroyed()) installingPanel.window.destroy();
    updatePanel = contentSize[0] === 440 && contentSize[1] === pageHeight && stateLine === "Checking for the update" && closed && barCleared && triesOk && closableOff && installingClosed
      ? "ok"
      : `fail(size=${contentSize.join("x")},page=${String(pageHeight)},state=${JSON.stringify(stateLine)},closed=${closed ? "yes" : "no"},dockBar=${progressBars.join(",") || "never-set"},tries=${triesSeen},downloads=${downloads()},warnings=${smokeWarnings.join("+") || "none"},record=${afterTries?.step ?? "none"}:${afterTries?.code ?? ""},installClosable=${closableOff ? "ok" : "wrong"},installClose=${installingClosed ? "ok" : "vetoed"})`;

    // A failed check and Try again: the feed answers 403 (no quiet try after
    // it), the warning's Try again runs a new attempt that asks the feed
    // again in the same window at "Checking for the update", and its 403 ends on
    // the same warning, answered Later. Both attempts reach the feed: a
    // failure kept and reused would leave the second request unseen.
    smokeWarnings.length = 0;
    smokeWarningAnswers.push("try-again", "later");
    await feed("next", [{ status: 403 }, { status: 403, hold: true }]);
    seenBefore = (await seen()).length;
    const tryAgainFlow = startUpdateInstall();
    const secondAsked = await until(async () => channelFiles((await seen()).slice(seenBefore)) >= 2, 5000);
    const againPanel = updateFlow?.panel?.window;
    const againLine = againPanel ? await stateLineOf(againPanel) : "no-panel";
    await feed("release");
    await tryAgainFlow;
    const afterCheck = readUpdateProblem(app.getPath("userData"));
    updateTryAgain = secondAsked && againLine === "Checking for the update" && smokeWarnings.join(",") === "check-failed,check-failed"
      && channelFiles((await seen()).slice(seenBefore)) === 2
      && afterCheck?.step === "check" && afterCheck.code === "HTTP_ERROR_403" && afterCheck.status === 403 && afterCheck.version === "9.9.9"
      ? "ok"
      : `fail(secondAsked=${secondAsked ? "yes" : "no"},state=${JSON.stringify(againLine)},warnings=${smokeWarnings.join("+") || "none"},record=${afterCheck?.step ?? "none"}:${afterCheck?.code ?? ""}:${String(afterCheck?.status)})`;

    // Cancel while the check is held: closing the panel ends the flow at
    // once, so a new offer opens while the answer is still out; that one is
    // closed too. After the release nothing is downloaded, no warning shows,
    // no record is written and the app keeps running. Nothing happening can
    // only be watched for a while: the late answers get a second to land.
    fs.rmSync(recordFile, { force: true });
    smokeWarnings.length = 0;
    const downloadsBefore = downloads();
    await feed("next", [{ hold: true }, { hold: true }]);
    seenBefore = (await seen()).length;
    const first = startUpdateInstall();
    const firstState = settled(first);
    const firstHeld = await until(async () => (await seen()).length > seenBefore && !!updateFlow?.panel, 5000);
    updateFlow?.panel?.window.close();
    const firstEnded = await until(() => firstState.done, 1000);
    const second = startUpdateInstall();
    const secondState = settled(second);
    const secondOpened = await until(() => !!updateFlow?.panel, 3000);
    updateFlow?.panel?.window.close();
    const secondEnded = await until(() => secondState.done, 1000);
    await feed("release");
    const downloadedLate = await until(() => downloads() > downloadsBefore || smokeWarnings.length > 0, 1000);
    updateCancel = firstHeld && firstEnded && secondOpened && secondEnded && !downloadedLate && downloads() === downloadsBefore
      && smokeWarnings.length === 0 && !fs.existsSync(recordFile) && !updaterQuitting && !updateFlow
      ? "ok"
      : `fail(held=${firstHeld ? "yes" : "no"},firstEnded=${firstEnded ? "yes" : "no"},secondOpened=${secondOpened ? "yes" : "no"},secondEnded=${secondEnded ? "yes" : "no"},downloads=${downloads() - downloadsBefore},warnings=${smokeWarnings.join("+") || "none"},record=${fs.existsSync(recordFile) ? "written" : "none"})`;

    // One flow: two Check for Updates during a held answer give one request
    // and one warning; the second call returns at once.
    smokeWarnings.length = 0;
    await feed("next", [{ status: 504, hold: true }]);
    seenBefore = (await seen()).length;
    const checkA = manualUpdateCheck();
    const checkBState = settled(manualUpdateCheck());
    const asked = await until(async () => (await seen()).length > seenBefore, 5000);
    const secondReturned = checkBState.done;
    await feed("release");
    await checkA;
    const checkRequests = (await seen()).slice(seenBefore);
    updateOneFlow = asked && secondReturned && checkRequests.length === 1 && smokeWarnings.join(",") === "check-for-updates-failed"
      ? "ok"
      : `fail(asked=${asked ? "yes" : "no"},secondReturned=${secondReturned ? "yes" : "no"},requests=${checkRequests.join("+") || "none"},warnings=${smokeWarnings.join("+") || "none"})`;

    // The record in the what's-wrong window: its two lines, with a sign-in token
    // masked, while the version is newer than this app; none once this app
    // is that version.
    const healthText = async () => {
      const health = await showWhatsWrong(undefined, { inactive: SMOKE });
      const text: unknown = await health.webContents.executeJavaScript(`document.querySelector("pre").textContent`).catch(() => "");
      health.close();
      return String(text);
    };
    const shown = { at: new Date().toISOString(), version: "9.9.9", step: "download" as const, code: "HTTP_ERROR_504", status: 504, detail: "504 Gateway Timeout http://127.0.0.1/x?token=smoke-secret" };
    writeUpdateProblem(app.getPath("userData"), shown);
    const withRecord = await healthText();
    writeUpdateProblem(app.getPath("userData"), { ...shown, version: app.getVersion() });
    const reached = await healthText();
    fs.rmSync(recordFile, { force: true });
    const problemLine = `${HEALTH_PROBLEM_WORDS.download}\nReason: HTTP_ERROR_504, HTTP 504: 504 Gateway Timeout http://127.0.0.1/x?token=[redacted]\n`;
    updateRecord = withRecord.startsWith("Last update problem (exxperts 9.9.9, ") && withRecord.includes(problemLine) && !withRecord.includes("smoke-secret")
      && !reached.includes("Last update problem")
      ? "ok"
      : `fail(shown=${JSON.stringify(withRecord.split("\n").slice(0, 2).join(" | "))},reached=${reached.includes("Last update problem") ? "shown" : "none"})`;
  }
  const updatePanelOk = updatePanel === "ok" || updatePanel === "not-exercised";
  const updateRowsOk = [updateTryAgain, updateCancel, updateOneFlow, updateRecord].every((row) => row === "ok" || row === "not-exercised");
  // S5 acceptance evidence: EXXPERTS_DESKTOP_SHOT_MATRIX=<dir> captures the
  // sidebar states at 80/100/125% zoom in REAL Electron (zoom via the real
  // webContents zoom factor, clicks via the real input pipeline).
  const matrixDir = process.env.EXXPERTS_DESKTOP_SHOT_MATRIX;
  let matrixFailure: string | null = null;
  if (matrixDir) {
    fs.mkdirSync(matrixDir, { recursive: true });
    // sendInputEvent takes DIP coordinates = CSS px x zoomFactor; the audit
    // proved unscaled clicks MISS the toggle at 80/125% and screenshot the
    // still-expanded page as "collapsed" - silent false evidence. Coords are
    // scaled and every flip is ASSERTED per zoom level; any miss fails the
    // run.
    const collapsedNow = () => win.webContents.executeJavaScript(`document.documentElement.classList.contains("sidebar-collapsed")`).catch(() => null) as Promise<boolean | null>;
    const clickToggleScaled = async (selector: string, zoom: number) => {
      // Faithful to a real mouse: move (sets the hover/dispatch target),
      // then press and release at the same DIP point.
      const rect = await win.webContents.executeJavaScript(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
      ).catch(() => null) as { x: number; y: number } | null;
      if (!rect) return false;
      const x = Math.round(rect.x * zoom);
      const y = Math.round(rect.y * zoom);
      win.webContents.sendInputEvent({ type: "mouseMove", x, y });
      await new Promise((r) => setTimeout(r, 80));
      win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      win.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
      await new Promise((r) => setTimeout(r, 500));
      return true;
    };
    // One retry absorbs input-synthesis flake; a second miss is a real
    // failure and fails the run.
    const clickToggleAsserted = async (selector: string, zoom: number, expectCollapsed: boolean) => {
      await clickToggleScaled(selector, zoom);
      if (await collapsedNow() === expectCollapsed) return true;
      await clickToggleScaled(selector, zoom);
      return (await collapsedNow()) === expectCollapsed;
    };
    const clearSelection = () => win.webContents.executeJavaScript(`getSelection()?.removeAllRanges(); true`).catch(() => undefined);
    const showList = `.product-sidebar-footer [aria-label="Show sidebar"]`;
    for (const zoom of [0.8, 1, 1.25]) {
      win.webContents.setZoomFactor(zoom);
      await new Promise((r) => setTimeout(r, 600));
      await clearSelection();
      const tag = String(Math.round(zoom * 100));
      fs.writeFileSync(path.join(matrixDir, `app-expanded-${tag}.png`), (await win.webContents.capturePage()).toPNG());
      const collapsedOk = await clickToggleAsserted(".sidebar-toggle:not(.sidebar-toggle-floating)", zoom, true);
      if (!collapsedOk) {
        const debug = await win.webContents.executeJavaScript(`(() => {
          const t = document.querySelector(".sidebar-toggle:not(.sidebar-toggle-floating)");
          const r = t ? t.getBoundingClientRect() : null;
          const at = r ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null;
          return JSON.stringify({ found: !!t, rect: r ? [r.x, r.y, r.width, r.height] : null, display: t ? getComputedStyle(t).display : null, atPoint: at ? at.className || at.tagName : null });
        })()`).catch(() => "debug-failed");
        matrixFailure = `collapse missed at ${tag}% ${debug}`;
        break;
      }
      fs.writeFileSync(path.join(matrixDir, `app-collapsed-${tag}.png`), (await win.webContents.capturePage()).toPNG());
      if (!(await clickToggleAsserted(showList, zoom, false))) { matrixFailure = `expand missed at ${tag}%`; break; }
    }
    win.webContents.setZoomFactor(1);
    await new Promise((r) => setTimeout(r, 400));
    console.log(matrixFailure ? `DESKTOP_SHOT_MATRIX FAILED: ${matrixFailure}` : `DESKTOP_SHOT_MATRIX written to ${matrixDir} (flips asserted at all zoom levels)`);
  }

  // Sidebar toggle through the real input pipeline: a synthetic DOM click
  // skips the hit test, so only sendInputEvent proves nothing paints over the
  // button. It reaches the page past the window's drag area, though: where a
  // bar drags over a button, a person's click moves the window and this one
  // still lands, so the drag area is read from the page (the drawer's row below).
  // Collapse via the in-header toggle, re-expand via the folded list's foot.
  const clickAt = async (selector: string) => {
    const rect = await win.webContents.executeJavaScript(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    ).catch(() => null) as { x: number; y: number } | null;
    if (!rect) return false;
    // Input events are in window points, the page's box in CSS pixels.
    const zoom = win.webContents.getZoomFactor();
    const [x, y] = [Math.round(rect.x * zoom), Math.round(rect.y * zoom)];
    win.webContents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    win.webContents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    await new Promise((r) => setTimeout(r, 500));
    return true;
  };
  const isCollapsedNow = () => win.webContents.executeJavaScript(`document.documentElement.classList.contains("sidebar-collapsed")`).catch(() => null) as Promise<boolean | null>;
  // The first start, with no AI connected yet, shows no sidebar at all.
  const firstStart = await win.webContents.executeJavaScript(`!!document.querySelector(".first-run-line")`).catch(() => false) as boolean;
  let sidebarToggleOk = firstStart;
  if (!firstStart && await clickAt(".sidebar-toggle:not(.sidebar-toggle-floating)")) {
    const collapsedAfterClick = await isCollapsedNow();
    if (collapsedAfterClick === true && await clickAt(`.product-sidebar-footer [aria-label="Show sidebar"]`)) {
      sidebarToggleOk = (await isCollapsedNow()) === false;
    }
  }

  const frameGuard = await smokeFrameGuard(win);

  // The top row in window points, measured against the shell's own zoom and
  // fullscreen state, through the window changes that animate: a maximize
  // used to leave the button off the row until the next zoom. Each change
  // waits for the row to come right, so a value that stays wrong fails.
  // Every wait here has a limit: a read sent during a load never answers.
  const rowFailures: string[] = [];
  const rowInPoints = (zoom: number) => Promise.race([win.webContents.executeJavaScript(`(() => {
    const button = document.querySelector(".sidebar-header .sidebar-toggle");
    const glyph = button?.querySelector("svg");
    const last = document.querySelector(".rooms-sidebar-new");
    if (!button || !glyph || !last) return null;
    const box = button.getBoundingClientRect(), end = document.querySelector(".rooms-sidebar").getBoundingClientRect().right - last.getBoundingClientRect().right;
    return { left: box.left * ${zoom}, end: end * ${zoom}, centre: (box.top + box.height / 2) * ${zoom}, size: box.width * ${zoom}, glyph: glyph.getBoundingClientRect().width * ${zoom} };
  })()`).catch(() => null) as Promise<{ left: number; end: number; centre: number; size: number; glyph: number } | null>, new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))]);
  const checkRow = async (label: string) => {
    const zoom = win.webContents.getZoomFactor();
    // The list's three buttons grow with the page and end 12 of its pixels before the list's edge. Zoomed out they stay
    // on the window buttons' line, zoomed in as low as they need (34-desktop-app.css), and never reach those, which end at 74.
    const centre = win.isFullScreen() ? 25 * zoom : Math.max(25, 23 * zoom);
    const right = (row: Awaited<ReturnType<typeof rowInPoints>>) => !!row && (win.isFullScreen() || row.left >= 82) && Math.abs(row.end - 12 * zoom) <= 1.5 && Math.abs(row.centre - centre) <= 1 && Math.abs(row.size - 36 * zoom) <= 0.5 && Math.abs(row.glyph - 16 * zoom) <= 0.5;
    let row = await rowInPoints(zoom);
    for (let tries = 0; tries < 30 && !right(row); tries += 1) {
      await new Promise((r) => setTimeout(r, 100));
      row = await rowInPoints(zoom);
    }
    if (!right(row)) rowFailures.push(`${label} at ${Math.round(zoom * 100)}%: ${JSON.stringify(row)}`);
  };
  // Waits for the window itself, not its events: a change started while the
  // last one still animates is dropped, and so is its event. The bounds holding
  // still for a second is the animation over.
  const reach = async (step: string, change: () => void, reached: () => boolean) => {
    change();
    let bounds = "";
    let stillSince = Date.now();
    for (const deadline = Date.now() + 8000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 100))) {
      const now = JSON.stringify(win.getBounds());
      if (now !== bounds) {
        bounds = now;
        stillSince = Date.now();
      }
      if (reached() && Date.now() - stillSince >= 1000) return;
    }
    rowFailures.push(`${step}: the window did not get there`);
  };
  const maximize = () => reach("maximize", () => win.maximize(), () => win.isMaximized());
  const restore = () => reach("restore", () => win.unmaximize(), () => !win.isMaximized());
  const enterFullscreen = () => reach("enter fullscreen", () => win.setFullScreen(true), () => win.isFullScreen());
  const leaveFullscreen = () => reach("leave fullscreen", () => win.setFullScreen(false), () => !win.isFullScreen());
  // Another app's window over this one makes the page hidden on a Mac, and a
  // hidden page never hears of a new width. Kept drawing until the arrows are
  // done; the notification check further down needs a page that can hide.
  win.webContents.setBackgroundThrottling(false);
  if (process.platform === "darwin" && win.isVisible()) {
    for (const zoom of [0.8, 1, 1.25]) {
      win.webContents.setZoomFactor(zoom);
      await checkRow("zoomed");
      await maximize();
      await checkRow("maximized");
      await restore();
      await checkRow("restored");
      await enterFullscreen();
      await checkRow("fullscreen");
      await leaveFullscreen();
      await checkRow("left fullscreen");
    }
    await reach("reload", () => win.webContents.reload(), () => !win.webContents.isLoading());
    await checkRow("reloaded");
    await enterFullscreen();
    win.webContents.setZoomFactor(1.25);
    await checkRow("zoomed in fullscreen");
    await reach("reload", () => win.webContents.reload(), () => !win.webContents.isLoading());
    await checkRow("reloaded in fullscreen");
    win.webContents.setZoomFactor(1);
    await checkRow("zoomed back in fullscreen");
    await leaveFullscreen();
    await checkRow("left fullscreen");
  }
  const macRow = process.platform !== "darwin" ? "n/a" : !win.isVisible() ? "hidden" : rowFailures.length === 0 ? "ok" : `fail(${rowFailures.join("; ")})`;
  const macRowOk = rowFailures.length === 0;

  // Back and Forward by the page's keys, the rest by clicks through the real input pipeline, at each zoom:
  // room to Scheduled to All rooms, Back twice, Forward twice, then Back to the
  // first entry (All rooms, where the page is sent first), nowhere to go at each end, which
  // holds navigation.canGoBack to this shell. The room opens from its row
  // in the sidebar. Every step waits for the page to come right.
  const arrowFailures: string[] = [];
  if (arrowsDriven) {
    const pageSays = (expression: string) => Promise.race([win.webContents.executeJavaScript(expression).catch(() => null) as Promise<unknown>, new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))]);
    const pageComes = async (expression: string) => {
      for (let tries = 0; tries < 100; tries += 1) {
        if (await pageSays(expression) === true) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    };
    const back = "[";
    const forward = "]";
    const arrows = (canBack: boolean, canForward: boolean) => `navigation.canGoBack === ${canBack} && navigation.canGoForward === ${canForward}`;
    const pressKey = async (key: string) => await pageSays(`document.body.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, metaKey: true, bubbles: true, cancelable: true })) === false`) === true;
    const roomRow = "#rooms-sidebar-own .rooms-sidebar-row";
    const scheduled = `location.hash === "#/scheduled" && !!document.querySelector(".sched-lists, .sched-page")`;
    const room = `location.hash.startsWith("#/room/") && !!document.querySelector(".sidebar-home-btn")`;
    const allRooms = `location.hash === "#/rooms" && !!document.querySelector(".home-page")`;
    const steps: [name: string, selector: string, lands: string][] = [
      ["into the room", roomRow, `${room} && ${arrows(true, false)}`],
      ["to Scheduled", ".sidebar-home-btn + .side-line", `${scheduled} && ${arrows(true, false)}`],
      ["to All rooms", ".sidebar-home-btn", `${allRooms} && ${arrows(true, false)}`],
      ["first Back", back, `${scheduled} && ${arrows(true, true)}`],
      ["second Back", back, `${room} && ${arrows(true, true)}`],
      ["first Forward", forward, `${scheduled} && ${arrows(true, true)}`],
      ["second Forward", forward, `${allRooms} && ${arrows(true, false)}`],
      ["Back again", back, `${scheduled} && ${arrows(true, true)}`],
      ["Back again", back, `${room} && ${arrows(true, true)}`],
      ["Back to the first entry", back, `${allRooms} && ${arrows(false, true)}`],
    ];
    const walk = async (route: typeof steps) => {
      for (const [name, selector, lands] of route) {
        const clicked = selector === back || selector === forward ? await pressKey(selector) : await pageComes(`!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`) && await clickAt(selector);
        if (clicked && await pageComes(lands)) continue;
        arrowFailures.push(`${name} at ${Math.round(win.webContents.getZoomFactor() * 100)}%: ${String(await pageSays(`location.hash + " back=" + navigation.canGoBack + " forward=" + navigation.canGoForward`))}`);
        return false;
      }
      return true;
    };
    let walked = true;
    for (const zoom of [0.8, 1, 1.25]) {
      win.webContents.setZoomFactor(zoom);
      walked = walked && await walk(steps);
    }
    // Zoomed in to phone width, 560 in the app (narrow-window.ts in the page),
    // the sidebar is a drawer over the room, and its button comes before the
    // room's bar in the page. The window takes a
    // no-drag box out of the drag area in page order, so a bar that drags and
    // comes later gives the button back to the drag area.
    if (walked && await walk([["into the room", roomRow, room]])) {
      win.webContents.setZoomFactor(win.getBounds().width / 540);
      const drawerButton = ".sidebar-toggle:not(.sidebar-toggle-floating)";
      const drawer = `!!document.querySelector(".sidebar-drawer-backdrop")`;
      const buttonClear = `(() => {
        const button = document.querySelector(${JSON.stringify(drawerButton)});
        const box = button.getBoundingClientRect();
        return ![...document.querySelectorAll("*")].some((el) => {
          const bar = el.getBoundingClientRect();
          return getComputedStyle(el).webkitAppRegion === "drag" && (button.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
            && bar.left < box.right && box.left < bar.right && bar.top < box.bottom && box.top < bar.bottom;
        });
      })()`;
      if (await pageComes("innerWidth <= 560")) await walk([
        ["the sidebar button opens the drawer, with no bar dragging over its button", ".sidebar-toggle-floating", `${drawer} && ${buttonClear}`],
        ["the sidebar button closes the drawer", drawerButton, `!${drawer}`],
      ]);
      else arrowFailures.push("phone width: the page stayed wide");
    }
    win.webContents.setZoomFactor(1);
  }
  win.webContents.setBackgroundThrottling(true);
  const macArrows = !arrowsDriven ? "not-driven" : arrowFailures.length === 0 ? "ok" : `fail(${arrowFailures.join("; ")})`;
  const macArrowsOk = arrowFailures.length === 0;

  // End-to-end notification path: hide the window, drive the page's REAL
  // notifyDesktop helper (its gate passes: hidden + granted), and require
  // the tray badge to appear via the exxperts://task-done signal, then
  // clear on reveal. A real OS notification appears briefly during smokes.
  win.hide();
  await new Promise((r) => setTimeout(r, 300));
  const notifyHook: unknown = await win.webContents
    .executeJavaScript(`window.__exxDesktopNotify ? (window.__exxDesktopNotify("Smoke test task", "Task finished."), "called") : "missing"`)
    .catch((err: unknown) => `error:${err instanceof Error ? err.message : String(err)}`);
  await new Promise((r) => setTimeout(r, 600));
  const badgeSet = trayBadged;
  win.showInactive();
  await new Promise((r) => setTimeout(r, 300));
  const badgeCleared = !trayBadged;
  const notifyE2EOk = notifyHook === "called" && badgeSet && badgeCleared;

  // Watchdog: SIGKILL the real server child and require the automatic
  // restart to bring /healthz back. Runs last so a dying server cannot
  // disturb the earlier assertions.
  let watchdogOk = false;
  const killedPid = server.pid;
  if (killedPid) {
    try {
      process.kill(killedPid, "SIGKILL");
    } catch {
      // leave watchdogOk false
    }
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline && !watchdogOk) {
      // Non-vacuous: the restart flag alone is not enough - the killed pid
      // must be genuinely gone, the handle must hold a NEW pid, and that
      // server must answer (the tsx-wrapper era produced a green from the
      // orphaned OLD server answering healthz).
      if (smokeWatchdogRestarted && !pidAlive(killedPid) && server.pid && server.pid !== killedPid) {
        try {
          const res = await fetch(`${SERVER_ORIGIN}/healthz`, { signal: AbortSignal.timeout(1000) });
          if (res.ok) watchdogOk = true;
        } catch {
          // not back yet
        }
      }
      if (!watchdogOk) await new Promise((r) => setTimeout(r, 300));
    }
  }

  // A second crash inside the watchdog window surfaces the window with the
  // server log instead of restarting, and that window's own button, pressed
  // on its page, opens the what's-wrong window; under the smoke both must open
  // without taking the front. A shown window that activates the app gets
  // focus, so any focus event on them from the kill on is the failure. The
  // check's output landing in that window is the state waited for:
  // by then both windows have long been shown.
  let crashWindows = "fail(no restarted server to crash again)";
  const crashTitles = [STOPPED_TITLE, HEALTH_TITLE];
  const restartedPid = watchdogOk ? server.pid : undefined;
  if (restartedPid) {
    const focusedTitles = new Set<string>();
    const onFocus = (_e: unknown, w: BrowserWindow) => {
      if (crashTitles.includes(w.getTitle())) focusedTitles.add(w.getTitle());
    };
    app.on("browser-window-focus", onFocus);
    try {
      process.kill(restartedPid, "SIGKILL");
    } catch {
      // the windows never appear and the check below reports it
    }
    const shown = () => BrowserWindow.getAllWindows()
      .filter((w) => !w.isDestroyed() && w.isVisible() && crashTitles.includes(w.getTitle()));
    const checkDone = async (w: BrowserWindow) => {
      const text: unknown = await w.webContents.executeJavaScript(`document.querySelector("pre")?.textContent ?? ""`).catch(() => "");
      return typeof text === "string" && text.includes("Node");
    };
    const deadline = Date.now() + 20_000;
    let found = shown();
    let pressed = false;
    for (;;) {
      const stopped = found.find((w) => w.getTitle() === STOPPED_TITLE);
      if (stopped && !pressed) {
        pressed = true;
        await stopped.webContents
          .executeJavaScript(`[...document.querySelectorAll("button")].find((b) => b.textContent === "See what's wrong").click(); true`)
          .catch(() => undefined);
      }
      const health = found.find((w) => w.getTitle() === HEALTH_TITLE);
      if (found.length === crashTitles.length && health && await checkDone(health)) break;
      if (Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, 300));
      found = shown();
    }
    for (const w of found) if (w.isFocused()) focusedTitles.add(w.getTitle());
    app.removeListener("browser-window-focus", onFocus);
    if (found.length < crashTitles.length) crashWindows = `fail(shown: ${found.map((w) => w.getTitle()).join(", ") || "none"})`;
    else if (focusedTitles.size) crashWindows = `fail(took the front: ${[...focusedTitles].join(", ")})`;
    else crashWindows = "ok";
    for (const w of found) w.close();
  }
  // The second crash left no server; start one again so the quit below
  // stops a live server, which reportSmokeQuit checks.
  try {
    server.start();
    await server.waitReady(30_000);
  } catch (err) {
    console.error(`[smoke] restart before quit failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const ok =landedUrl.startsWith(SERVER_ORIGIN) && !landedUrl.includes("token=") && healthOk && trayIconOk && stateOk && dragOk && macRowOk && macArrowsOk
    && contextOk && spellOk && deepLinkOk && notifOk && payload !== "unknown" && bootVisibleOk && bootFeedbackOk && loginItemPresent
    && updateLogicOk && updateConsistent && updaterFlowOk && updateNoticeUiOk && updatePanelOk && updateRowsOk && notifyE2EOk && watchdogOk && crashWindows === "ok" && appMenuOk && clientCertOk && sidebarToggleOk && frameGuard === "ok" && matrixFailure === null;
  console.log(`DESKTOP_SMOKE ${ok ? "OK" : "FAIL"} url=${landedUrl} initialUrl=${url} title=${title} tray=${tray ? "yes" : "no"} trayIcon=${trayIconOk ? "ok" : "empty"} health=${healthOk ? "ok" : "fail"} windowState=${stateOk ? "ok" : "missing"} dragRegion=${dragRegion} macRow=${macRow} macArrows=${macArrows} contextMenu=${contextOk ? `ok(${smokeContextMenuItems})` : "none"} spellcheck=${spellOk ? "on" : "off"} deepLink=${deepLinkOk ? "ok" : "fail"} notifications=${String(notifPerm)} payload=${payload} bootWindow=${bootWindow}${hiddenExpected ? "(hidden expected)" : ""} bootFeedback=${bootFeedbackOk ? "ok" : "fail"} loginItem=${loginItemPresent ? "present" : "missing"} appMenu=${appMenuOk ? "ok" : "fail"} clientCert=${clientCertOk ? "ok" : "fail"} updateLogic=${updateLogicOk ? "ok" : "fail"} updateCheck=${updateCheck}${updateConsistent ? "" : "(tray inconsistent)"} updaterFlow=${updaterFlow} updateNoticeUi=${updateNoticeUi} updatePanel=${updatePanel} updateTryAgain=${updateTryAgain} updateCancel=${updateCancel} updateOneFlow=${updateOneFlow} updateRecord=${updateRecord} sidebarToggle=${firstStart ? "none(first start)" : sidebarToggleOk ? "ok" : "fail"} frameGuard=${frameGuard}${matrixFailure ? ` matrix=fail(${matrixFailure})` : ""} notifyE2E=${notifyE2EOk ? "ok" : `fail(hook=${String(notifyHook)},badge=${badgeSet ? "set" : "unset"},cleared=${badgeCleared ? "yes" : "no"})`} watchdog=${watchdogOk ? "ok" : "fail"} crashWindows=${crashWindows}`);
  if (!ok) process.exitCode = 1;
  app.quit();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // OS-level protocol registration (macOS reads it from Info.plist in the
  // packaged app; this call covers Windows). Packaged only: a dev run would
  // hijack the OS registration with a bare electron binary path, and dev
  // deep links still work through the in-app navigation interception.
  // Nor does a copy started with a data folder of its own take the links from
  // the one the person uses.
  if (app.isPackaged && !process.env.EXXPERTS_DATA_DIR) app.setAsDefaultProtocolClient("exxperts");
  app.on("open-url", (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });
  app.on("second-instance", (_event, argv) => {
    const link = argv.find((a) => a.startsWith("exxperts://"));
    if (link) handleDeepLink(link);
    openedByPerson();
  });
  app.on("activate", openedByPerson);
  // The updater's requests come from no window. Left alone, Electron answers
  // a server that asks for a client certificate with the first one in the
  // person's store: they get none. Pages keep Electron's own answer.
  app.on("select-client-certificate", (event, webContents, _url, _certificates, callback) => {
    if (webContents) return;
    event.preventDefault();
    callback();
  });
  app.on("window-all-closed", () => {
    // Tray app: closing windows never quits; only Quit does. Exception: a
    // failed startup has no tray, so once its error/what's-wrong windows are
    // closed there is no surface left to quit from and the app must exit
    // itself instead of surviving as an invisible process.
    if (startupHasFailed) app.quit();
  });
  app.on("before-quit", (event) => {
    if (quitting) return;
    quitting = true;
    // The re-check timer is unref'd, but a quitting app should not leave a
    // scheduled network call behind either way.
    if (updateRecheckTimer) {
      clearTimeout(updateRecheckTimer);
      updateRecheckTimer = null;
    }
    // Updater-driven quit: the server child is already stopped, and the
    // installer's hook rides the NORMAL quit sequence (app.exit would skip
    // the quit event it needs), so this quit must proceed unintercepted.
    if (updaterQuitting) return;
    event.preventDefault();
    // The server takes a moment to stop, up to a few seconds with a room at
    // work. The person has quit: no window waits for it in sight, where its
    // page would say that the connection is lost.
    for (const win of BrowserWindow.getAllWindows()) win.hide();
    const livePid = server.running ? server.pid : null;
    void openFilesSaved().then(() => server.stop()).finally(() => {
      if (SMOKE) reportSmokeQuit(livePid);
      if (openAgain) startAgain();
      app.exit(typeof process.exitCode === "number" ? process.exitCode : 0);
    });
  });
  void app.whenReady().then(() => {
    // The region the computer is set to, for the page's days and times (person-locale.ts in apps/web-ui): the page itself
    // knows only the display language. Told in the page's user agent, before any window. The page's requests carry it to
    // this computer's own server, the only one the page may reach (its content security policy); the updater names itself.
    const region = app.getSystemLocale();
    if (/^[A-Za-z0-9-]+$/.test(region)) app.userAgentFallback = `${app.userAgentFallback} ExxpertsRegion/${region}`;
    // The languages the person set their computer to, best first, for the app's own words (words-load.ts there).
    const languages = app.getPreferredSystemLanguages().filter((tag) => /^[A-Za-z0-9-]+$/.test(tag)).slice(0, 5);
    if (languages.length > 0) app.userAgentFallback = `${app.userAgentFallback} ExxpertsLanguages/${languages.join(",")}`;
    return boot().catch(startupFailed);
  });
}
