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
import { app, BrowserWindow, dialog, Menu, nativeImage, nativeTheme, session, shell, Tray } from "electron";
import { markDownloads } from "./downloaded-mark";
import { guardFrames } from "./frame-guard";
import { payloadVersion, PORT, probePort, SERVER_ORIGIN, ServerHandle, serverRoot, stateHome, stateProfilesModule, takeOverPort } from "./server";
import { bootWindowOpen, bootWindowWasShown, closeBootWindow, setBootStatus, showBootWindow } from "./boot-window";
import { HEALTH_PROBLEM_WORDS, showHealthCheck, showTextWindow } from "./health";
import { loadWindowState, trackWindowState } from "./window-state";
import { checkForUpdate, getAvailableUpdate, getUpdateSnapshot, isNewerVersion, onUpdateStateChanged, openUpdatePage } from "./update-check";
import { downloadUpdate, installPlan, quitAndInstallNow, smokeCountDownloads, updaterAvailability } from "./updater";
import { openUpdatePanel, type UpdatePanel } from "./update-panel";
import { readUpdateProblem, UPDATE_PROBLEM_FILE, writeUpdateProblem, type AttemptOutcome } from "./update-attempt";
import { timeLeftText } from "./update-time-left";
import { loadPastTakeovers } from "./profile-switch-load";
import { maskTokens } from "./window-text";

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
if (SMOKE) {
  // Smoke runs must never share userData with a real install (packaged
  // smoke would otherwise clobber the installed app's window state, share
  // its cookie jar, and silently exit through its single-instance lock).
  const scratch = process.env.EXXPERTS_DESKTOP_SCRATCH_HOME;
  app.setPath("userData", path.join(scratch && scratch.trim() ? path.resolve(scratch.trim()) : os.tmpdir(), "smoke-user-data"));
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

function showMainWindow(): void {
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
  // update is the settings menu's update row. That row already names a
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
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppOrigin(url)) return { action: "allow" };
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
    const sealed = [/^engine-frame-[\w-]+\.html$/, /^page-frame-[\w-]+\.html$/].map((built) => assets.find((name) => built.test(name)));
    if (sealed.some((name) => !name)) return `fail(the page's build has no sealed frames: ${sealed.join(", ")})`;
    const [engineFrame, pageFrame] = sealed.map((name) => `${SERVER_ORIGIN}/assets/${name}`) as [string, string];
    // Each sealed frame's script tells the page that framed it it is ready.
    await appWin.webContents.executeJavaScript(`window.frameGuardSmokeReady = []; window.frameGuardSmokeHears = (event) => { if ([...document.querySelectorAll("iframe[data-frame-guard-smoke]")].some((frame) => frame.contentWindow === event.source)) window.frameGuardSmokeReady.push(JSON.stringify(event.data)); }; addEventListener("message", window.frameGuardSmokeHears);`);
    await addFrames(appWin, [{ sandbox: "", src: fileRoute }, { sandbox: "", srcdoc: "<p>drawn in place</p>" }, { sandbox: "allow-scripts", src: engineFrame }, { sandbox: "allow-scripts", src: pageFrame }]);
    // Long enough for the leaving frame's navigation to reach the listener, were it let through.
    await wait(2500);
    if (heard.length > 0) return `fail(the frame reached the outside: ${heard.join(", ")})`;
    const left = win.webContents.mainFrame.frames.map((frame) => frame.url);
    if (JSON.stringify(left) !== JSON.stringify(["about:srcdoc"])) return `fail(the leaving frame is at ${left.join(", ")})`;
    const viewerFrames = [fileRoute, "about:srcdoc", engineFrame, pageFrame];
    const drawn = appWin.webContents.mainFrame.frames.map((frame) => frame.url).filter((url) => viewerFrames.includes(url));
    if (JSON.stringify(drawn) !== JSON.stringify(viewerFrames)) return `fail(the viewer's frames: ${drawn.join(", ")})`;
    // The file route answers for a room that isn't there; the frame showing that answer is what counts.
    if (!answered.some((each) => each.startsWith(`${fileRoute} `)) || !answered.includes(`${engineFrame} 200`) || !answered.includes(`${pageFrame} 200`)) return `fail(answered: ${answered.join(", ") || "nothing"})`;
    const ready = (await appWin.webContents.executeJavaScript("window.frameGuardSmokeReady") as string[]).sort();
    if (JSON.stringify(ready) !== JSON.stringify(['{"engine":"ready"}', '{"pageFrame":"ready"}'])) return `fail(the sealed frames' scripts said ${ready.join(", ") || "nothing"})`;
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

function createMainWindow(): BrowserWindow {
  const saved = loadWindowState();
  const win = new BrowserWindow({
    width: saved.bounds?.width ?? 1440,
    height: saved.bounds?.height ?? 920,
    x: saved.bounds?.x,
    y: saved.bounds?.y,
    minWidth: 960,
    minHeight: 600,
    title: "exxperts",
    backgroundColor: "#0d0d0f",
    // Always created hidden: boot() reveals it only after the page has
    // loaded (the boot window covers the gap), and an auto-started login
    // boot never reveals it at all - the page still loads (hidden), so the
    // server runs and notifications fire, and the window appears on tray or
    // Dock activation.
    show: false,
    // Real-app look on macOS: no title bar, traffic lights inset over the
    // sidebar; the web-ui provides the drag region (desktop-gated CSS).
    // Traffic lights pinned explicitly so the in-chrome toggle's CSS offsets
    // align deterministically (the hiddenInset default varies). The overlay
    // gives the page's CSS the lights' row in its own pixels at any zoom.
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 18, y: 18 }, titleBarOverlay: true } : {}),
    webPreferences: { sandbox: true, spellcheck: true },
  });
  if (saved.maximized) {
    // The window is always created hidden now, so maximize is deferred to
    // the first reveal in every case (maximizing a hidden window would show
    // it on Windows, and an early save would write maximized=false).
    win.once("show", () => win.maximize());
  }
  trackWindowState(win);
  wireNavigation(win);
  wireContextMenu(win);
  win.on("close", (event) => {
    if (!quitting && !updaterQuitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on("show", () => setTrayBadge(false));
  win.on("focus", () => setTrayBadge(false));
  return win;
}

function openInBrowser(): void {
  if (!authToken) return;
  void shell.openExternal(`${SERVER_ORIGIN}/auth/session?token=${encodeURIComponent(authToken)}`);
}

let trayIconOk = false;

// Launch at login: auto-started means tray only, no window (the --hidden arg
// on Windows; wasOpenedAtLogin on macOS). Toggle lives in the tray menu and
// is packaged-only: a dev toggle would register the bare electron binary as
// the login item.
function loginItemEnabled(): boolean {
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
  app.setLoginItemSettings(
    process.platform === "win32"
      ? { openAtLogin: enabled, args: ["--hidden"] }
      : { openAtLogin: enabled },
  );
}

let trayMenu: Electron.Menu | null = null;

function buildTrayMenu(): Electron.Menu {
  const update = getAvailableUpdate();
  return Menu.buildFromTemplate([
    ...(update
      ? [
          { label: `Update available: v${update.version}`, click: () => { void manualUpdateCheck(); } },
          { type: "separator" as const },
        ]
      : []),
    { label: "Open exxperts", click: showMainWindow },
    { label: "Open in Browser", click: openInBrowser },
    { label: "Health Check", click: () => { void showHealthCheck(mainWindow ?? undefined); } },
    { label: "Check for Updates...", click: () => { void manualUpdateCheck(); } },
    { type: "separator" },
    {
      // Apple's own Dock-menu label for this setting.
      label: "Open at Login",
      type: "checkbox",
      checked: loginItemEnabled(),
      enabled: app.isPackaged,
      click: (item) => setLaunchAtLogin(item.checked),
    },
    { type: "separator" },
    { label: "Quit exxperts", role: "quit" },
  ]);
}

// macOS pops a FRESH menu on every tray click so the Open at Login checkbox
// always reads current OS truth (the Dock menu and System Settings can change
// it out-of-band; a static menu desyncs - field-confirmed). Windows/Linux
// keep a set context menu (no pre-open hook exists there) refreshed on every
// state change.
function refreshTrayMenu(): void {
  if (!tray) return;
  trayMenu = buildTrayMenu();
  if (process.platform !== "darwin") tray.setContextMenu(trayMenu);
}

// The manual path, for install variants that cannot update in place
// (Windows portable zip, unpackaged dev runs). Every failure warning of the
// one-click path offers the same download page: a broken updater must never
// strand a user.
async function offerManualUpdate(version: string): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: "exxperts",
    message: `exxperts ${version} is available`,
    detail: "The download opens in your browser; quit exxperts before installing over it.",
    buttons: ["Download", "Later"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) openUpdatePage();
}

// The update warnings, each sentence written once. Every button is a named
// choice; the first is the default and Escape picks Later (cancelId).
type UpdateWarning = "check-failed" | "check-for-updates-failed" | "download-failed";
type WarningChoice = "try-again" | "download-page" | "later";

const CHOICE_LABELS: Record<WarningChoice, string> = { "try-again": "Try again", "download-page": "Open download page", later: "Later" };
const TRY_LATER = "Check your internet connection, or try again later.";

function updateWarningWords(kind: UpdateWarning, version: string): { message: string; detail: string; choices: WarningChoice[] } {
  switch (kind) {
    case "check-failed":
      return { message: "exxperts couldn't get the update just now.", detail: TRY_LATER, choices: ["try-again", "download-page", "later"] };
    case "check-for-updates-failed":
      return { message: "exxperts couldn't check for updates just now.", detail: TRY_LATER, choices: ["try-again", "later"] };
    case "download-failed":
      return {
        message: "The update could not be installed automatically.",
        detail: `You can download exxperts v${version} from the releases page instead.`,
        choices: ["download-page", "later"],
      };
  }
}

// Under the smoke the dialog would block the run: it notes which warning
// would have shown and takes the next scripted answer, Later when none is.
const smokeWarnings: UpdateWarning[] = [];
const smokeWarningAnswers: WarningChoice[] = [];

async function showUpdateWarning(kind: UpdateWarning, version: string): Promise<WarningChoice> {
  const { message, detail, choices } = updateWarningWords(kind, version);
  if (SMOKE) {
    smokeWarnings.push(kind);
    return smokeWarningAnswers.shift() ?? "later";
  }
  const { response } = await dialog.showMessageBox({
    type: "warning",
    title: "exxperts",
    message,
    detail,
    buttons: choices.map((choice) => CHOICE_LABELS[choice]),
    defaultId: 0,
    cancelId: choices.indexOf("later"),
  });
  return choices[response] ?? "later";
}

// One update flow at a time: Check for Updates, the install offer, the
// panel, the warnings and every Try again belong to it. A second request
// while it is open (a double click on the update row, the menu item during
// a check) does nothing but bring an open panel to the front, and the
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
  }
}

// The one-click path: verified download (electron-updater checks the sha512
// from the release metadata), then quit, install, relaunch. The whole of it
// shows in the update panel (update-panel.ts): checking, then the download
// with its bytes and a time left computed from the transfer's own recent
// rate, then installing and reopening. Closing the panel cancels at once,
// while checking or downloading; once the download is complete the panel
// loses its close control, because the quit is under way (the quit itself
// still closes it, as it closes every window). The Dock and taskbar mirror
// the percent. A failure closes the panel and shows a warning; Try again
// runs the attempt again in a new panel. A cancel stays quiet.
async function offerOneClickUpdate(version: string, flow: UpdateFlow): Promise<void> {
  // Under the smoke the offer dialog would block the run: it is taken as
  // "Install and restart".
  const response = SMOKE ? 0 : (await dialog.showMessageBox({
    type: "info",
    title: "exxperts",
    message: `exxperts ${version} is available`,
    detail: "The update downloads, then exxperts closes and reopens by itself. "
      + (process.platform === "win32" ? "This can take a few minutes. " : "")
      + "Your rooms, conversations and settings stay as they are.",
    buttons: ["Install and restart", "Later"],
    defaultId: 0,
    cancelId: 1,
  })).response;
  if (response !== 0) return;
  for (;;) {
    const outcome = await attemptInPanel(version, flow);
    if (outcome.kind === "ready" || outcome.kind === "cancelled") return;
    const choice = await showUpdateWarning(outcome.kind, version);
    if (choice === "download-page") openUpdatePage();
    if (choice !== "try-again") return;
  }
}

async function attemptInPanel(version: string, flow: UpdateFlow): Promise<AttemptOutcome> {
  // The panel opens in its checking state: the check can take seconds behind
  // a slow proxy or while it is tried again, and a heading that claimed a
  // download before one ran made that look like a stalled transfer.
  const panel = openUpdatePanel({ version, parent: mainWindow ?? undefined, inactive: SMOKE });
  flow.panel = panel;
  const cancel = new AbortController();
  panel.window.on("closed", () => cancel.abort());
  const setDockProgress = (value: number) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(value);
  };
  // The rate comes from the transfer itself over a sliding window of the
  // last few seconds of progress samples (moved = newest minus oldest sample,
  // over the seconds between them), so a slow line reads as slow, and a
  // stall lets the time slot go empty instead of trusting an old average.
  const RATE_WINDOW_MS = 5000;
  const samples: { at: number; transferred: number }[] = [];
  let totalBytes = 0;
  // The Dock bar rides the quit out only on the install path (indeterminate);
  // every other exit of this function clears it.
  let dockBarKept = false;
  try {
    const outcome = await downloadUpdate(app.getVersion(), {
      offered: version,
      signal: cancel.signal,
      onProgress: (percent, transferred, total) => {
        const now = Date.now();
        totalBytes = total;
        samples.push({ at: now, transferred });
        while (samples.length > 1 && now - (samples[0]?.at ?? now) > RATE_WINDOW_MS) samples.shift();
        const oldest = samples[0] ?? { at: now, transferred };
        const timeLeft = timeLeftText({
          movedBytes: transferred - oldest.transferred,
          seconds: (now - oldest.at) / 1000,
          remainingBytes: total - transferred,
        });
        panel.setDownloading(transferred, total, timeLeft);
        setDockProgress(Math.min(1, Math.max(0, percent / 100)));
      },
    });
    if (outcome.kind === "ready") {
      panel.setInstalling(totalBytes);
      setDockProgress(2); // indeterminate while the install and the reopen run
      dockBarKept = true;
      updaterQuitting = true;
      await server.stop();
      quitAndInstallNow();
      return outcome;
    }
    panel.close();
    flow.panel = null;
    return outcome;
  } finally {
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
  const detail = JSON.stringify(getUpdateSnapshot(app.getVersion()));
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
    await offerManualUpdate(version);
  }
}

// The settings menu's update row: the version it names is the version the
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

// User-initiated check with visible feedback; the tray rebuild also
// re-reads the login-item state, curing a stale checkbox in passing.
function manualUpdateCheck(): Promise<void> {
  return inUpdateFlow(checkForUpdatesInFlow);
}

async function checkForUpdatesInFlow(flow: UpdateFlow): Promise<void> {
  for (;;) {
    const result = await checkForUpdate(app.getVersion());
    refreshTrayMenu();
    if (result === "update") {
      const update = getAvailableUpdate();
      if (update) await offerUpdate(update.version, flow);
      return;
    }
    if (result === "none") {
      await dialog.showMessageBox({
        type: "info",
        title: "exxperts",
        message: `You are on the latest version (v${app.getVersion()}).`,
        buttons: ["OK"],
      });
      return;
    }
    if (await showUpdateWarning("check-for-updates-failed", app.getVersion()) !== "try-again") return;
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
    return icon.isEmpty() ? icon : icon.resize({ width: 16, height: 16 });
  }
  const brandRoot = path.join(serverRoot(), "apps", "web-ui");
  let icon = nativeImage.createFromPath(path.join(brandRoot, "dist", "brand", "favicon.png"));
  if (icon.isEmpty()) icon = nativeImage.createFromPath(path.join(brandRoot, "public", "brand", "favicon.png"));
  return icon.isEmpty() ? icon : icon.resize({ width: 16, height: 16 });
}

// Unread/finished-task dot: set by the page's task-done signal while the
// window cannot be seen, cleared the moment the window is shown or focused.
let trayBadged = false;

function setTrayBadge(on: boolean): void {
  if (!tray || on === trayBadged) return;
  const img = trayImage(on);
  if (img.isEmpty()) return; // never blank the tray for a missing asset
  trayBadged = on;
  tray.setImage(img);
}

function buildTray(): void {
  const icon = trayImage(false);
  trayIconOk = !icon.isEmpty();
  tray = new Tray(icon);
  tray.setToolTip("exxperts");
  refreshTrayMenu();
  if (process.platform === "darwin") {
    const popupFresh = () => {
      trayMenu = buildTrayMenu();
      tray?.popUpContextMenu(trayMenu);
    };
    tray.on("click", popupFresh);
    tray.on("right-click", popupFresh);
  } else {
    tray.on("click", showMainWindow);
  }
}

function buildAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === "darwin"
      ? [{
          label: "exxperts",
          submenu: [
            { role: "about" as const },
            { label: "Check for Updates...", click: () => { void manualUpdateCheck(); } },
            { type: "separator" as const },
            { label: "Health Check", click: () => { void showHealthCheck(mainWindow ?? undefined); } },
            { label: "Open in Browser", click: openInBrowser },
            { type: "separator" as const },
            { role: "hide" as const },
            { role: "hideOthers" as const },
            { type: "separator" as const },
            { role: "quit" as const },
          ],
        }]
      : []),
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function confirmTakeover(): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: "question",
    title: "exxperts",
    message: `An exxperts server is already running on port ${PORT}.`,
    detail: "The desktop app runs its own server. Stop the running one and start the app's server? Browser tabs will need a new sign-in link; the app window signs in automatically.",
    buttons: ["Stop it and continue", "Quit"],
    defaultId: 0,
    cancelId: 1,
  });
  return response === 0;
}

// Server-crash watchdog: an unexpected child death gets ONE quiet automatic
// restart (same state dir, same token file, the page's WebSocket reconnect
// picks the new server up seamlessly); a second crash within the window is a
// real problem and surfaces the log plus the health window instead of a
// crash loop.
const WATCHDOG_RESET_MS = 10 * 60_000;
let watchdogRestarts = 0;
let lastCrashAt = 0;
let smokeWatchdogRestarted = false;
let crashSurfacedAt = 0;

// A crash DURING the restart re-enters handleServerCrash (the new child's
// exit fires the watchdog while waitReady is still throwing) - without the
// cooldown the user gets two log-tail windows and two health windows.
function surfaceCrash(message: string, tail: string): void {
  if (Date.now() - crashSurfacedAt < 5000) return;
  crashSurfacedAt = Date.now();
  showTextWindow("exxperts server stopped", message, tail || "(no server output)", { inactive: SMOKE });
  void showHealthCheck(mainWindow ?? undefined, { inactive: SMOKE });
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
      const signIn = `${SERVER_ORIGIN}/auth/session?token=${encodeURIComponent(authToken)}`;
      const settled = () => new Promise<void>((resolve) => {
        if (win.webContents.isLoading()) win.webContents.once("did-stop-loading", () => resolve());
        else resolve();
      });
      await loadPastTakeovers(() => win.loadURL(signIn), settled);
      showMainWindow();
    }
  } catch (err) {
    surfaceCrash("The exxperts server did not come back after a profile switch.", `${err instanceof Error ? err.message : String(err)}\n\n${server.logTail()}`);
  }
}

async function handleServerCrash(code: number | null, signal: string | null): Promise<void> {
  if (quitting) return;
  // A profile switch is not a crash: handle it before the watchdog counters
  // so it never consumes the single allowed automatic restart.
  if (code !== null && isProfileSwitchExit(code)) {
    await handleProfileSwitch();
    return;
  }
  const now = Date.now();
  if (now - lastCrashAt > WATCHDOG_RESET_MS) watchdogRestarts = 0;
  lastCrashAt = now;
  watchdogRestarts += 1;
  const summary = `The exxperts server stopped unexpectedly (code ${code ?? "?"}${signal ? `, signal ${signal}` : ""}).`;
  console.error(`[watchdog] ${summary} restart attempt ${watchdogRestarts}`);
  if (watchdogRestarts > 1) {
    surfaceCrash(`${summary} It was restarted once already; not retrying.`, server.logTail());
    return;
  }
  try {
    server.start();
    await server.waitReady(30_000);
    smokeWatchdogRestarted = true;
    console.error("[watchdog] server restarted");
  } catch (err) {
    surfaceCrash(`${summary} The automatic restart failed.`, `${err instanceof Error ? err.message : String(err)}\n\n${server.logTail()}`);
  }
}

// After a failed startup there is no tray and no main window; once the user
// closes the error and health windows nothing visible remains, so the app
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
  showTextWindow("exxperts could not start", message, tail || "(no server output)");
  void showHealthCheck();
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
        setBootStatus("Taking a little longer than usual. exxperts opens as soon as it is ready.");
        slowShown = true;
      }
    }
  }
}

async function boot(): Promise<void> {
  markDownloads(session.defaultSession, (message) => console.warn(message));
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
  if (state.kind === "exxperts") {
    if (SMOKE) smokeFail(`port ${PORT} already has an exxperts server`);
    if (!(await confirmTakeover())) {
      app.exit(0);
      return;
    }
    await takeOverPort();
  } else if (state.kind === "other") {
    if (SMOKE) smokeFail(`port ${PORT} occupied by ${state.detail}`);
    await dialog.showMessageBox({
      type: "error",
      title: "exxperts",
      message: `Port ${PORT} is in use by another program (${state.detail}).`,
      detail: "Free the port and start exxperts again.",
      buttons: ["Quit"],
    });
    app.exit(1);
    return;
  }

  server.start();
  await waitReadyPatiently();
  authToken = await server.authToken();

  buildTray();
  buildAppMenu();
  mainWindow = createMainWindow();
  onUpdateStateChanged(refreshTrayMenu);
  onUpdateStateChanged(pushUpdateStateToPage);
  // Every load gets the state, not just the first: a reload drops the page's
  // copy, and a check that landed while the app was on another page would
  // otherwise never reach the settings menu.
  mainWindow.webContents.on("did-finish-load", pushUpdateStateToPage);
  server.onUnexpectedExit((code, signal) => { void handleServerCrash(code, signal); });
  await mainWindow.loadURL(`${SERVER_ORIGIN}/auth/session?token=${encodeURIComponent(authToken)}`);
  // Hand off: reveal the loaded app window first, then retire the boot
  // window, so there is never a moment with nothing on screen.
  if (!startHidden) showMainWindow();
  closeBootWindow();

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

// Screenshot hook for the update panel and warnings, dev runs only (a
// packaged app never sets the variable and the gate above also requires an
// unpackaged app): EXXPERTS_DESKTOP_PANEL_DEMO=checking|downloading|installing
// opens the panel in that state through its own setters,
// EXXPERTS_DESKTOP_PANEL_THEME=dark|light pins the theme,
// EXXPERTS_DESKTOP_PANEL_SHOT=<file> captures it and quits.
// EXXPERTS_DESKTOP_PANEL_DEMO=check-failed|check-for-updates-failed|download-failed
// shows that warning through the real dialog, prints the button chosen and
// quits. The update flow itself is not run; the version shown is the one the
// launch check found (the test feed's), else the running one.
async function panelDemo(): Promise<void> {
  const state = process.env.EXXPERTS_DESKTOP_PANEL_DEMO;
  const theme = process.env.EXXPERTS_DESKTOP_PANEL_THEME;
  if (theme === "dark" || theme === "light") nativeTheme.themeSource = theme;
  await checkForUpdate(app.getVersion());
  const version = getAvailableUpdate()?.version ?? app.getVersion();
  if (state === "check-failed" || state === "check-for-updates-failed" || state === "download-failed") {
    const choice = await showUpdateWarning(state, version);
    console.log(`DESKTOP_PANEL_DEMO ${state} chose index=${updateWarningWords(state, version).choices.indexOf(choice)} (${choice})`);
    app.quit();
    return;
  }
  const panel = openUpdatePanel({ version, parent: mainWindow ?? undefined });
  const mb = 1024 * 1024;
  if (state === "downloading") panel.setDownloading(18 * mb, 59 * mb, "about 10 seconds left");
  else if (state === "installing") panel.setInstalling(59 * mb);
  else panel.setChecking();
  const shot = process.env.EXXPERTS_DESKTOP_PANEL_SHOT;
  if (!shot) return;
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
  // Exercise the Health Check window end to end too: doctor runs, its output
  // lands in the rendered pre, and the window screenshots alongside the app.
  const healthWin = await showHealthCheck(undefined, { inactive: SMOKE });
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
  // The drag-region wiring is invisible in screenshots (native traffic
  // lights are window chrome); assert the computed styles instead.
  const dragRegion: string = process.platform !== "darwin" ? "n/a" : await win.webContents
    .executeJavaScript(`(() => {
      const h = document.querySelector(".product-sidebar-header, .sidebar-header");
      if (!h) return "no-header";
      const cs = getComputedStyle(h);
      const strip = document.querySelector(".desktop-drag-strip");
      const ss = strip ? getComputedStyle(strip) : null;
      // The strip is the window buttons' row, 50 window points tall: its CSS height times the page's zoom.
      const stripOk = !!ss && ss.display === "block" && ss.position === "fixed" && ss.webkitAppRegion === "drag" && Math.abs(parseFloat(ss.height) * ${win.webContents.getZoomFactor()} - 50) <= 0.5;
      const cls = document.documentElement.className;
      // The drag strip is the window buttons' row; the logo has its own row
      // under it, and the list starts below the logo, never inside the strip,
      // where a click would drag the window.
      const stripBottom = strip ? strip.getBoundingClientRect().bottom : 0;
      const box = (el) => el ? el.getBoundingClientRect() : null;
      const lb = box(h.querySelector("img.logo"));
      const ib = box(h.parentElement.querySelector(".product-nav .list-btn, .sidebar-primary-nav .list-btn"));
      const rowOk = !!lb && !!ib && lb.height > 0 && lb.top >= stripBottom && ib.top >= lb.bottom;
      return cls.includes("desktop-app-mac") && cs.webkitAppRegion === "drag" && rowOk && stripOk
        ? "ok" : "fail(" + cls + "|" + cs.webkitAppRegion + "|logo=" + (lb ? [lb.left, lb.top, lb.right, lb.bottom].map(Math.round).join(",") : "none") + "|firstItemTop=" + (ib ? Math.round(ib.top) : "none") + "|stripBottom=" + Math.round(stripBottom) + "|strip=" + (ss ? ss.display + "," + ss.webkitAppRegion : "missing") + ")";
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
  const loginItemPresent = trayMenu?.items.some((i) => i.label === "Open at Login") ?? false;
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
  // App menu (macOS habit): Check for Updates... and Health Check live next
  // to About, not only in the tray.
  const appSubmenu = Menu.getApplicationMenu()?.items[0]?.submenu;
  const appMenuOk = process.platform !== "darwin"
    || (!!appSubmenu && appSubmenu.items.some((i) => i.label === "Check for Updates...") && appSubmenu.items.some((i) => i.label === "Health Check"));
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
  const updateItemShown = trayMenu?.items.some((i) => i.label.startsWith("Update available")) ?? false;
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
  // the shell pushed into the page must have produced the gear dot, and the
  // settings menu must offer the version in its update row WITHOUT hiding the
  // version in use (a DOM read, so a renderer that silently dropped the push
  // cannot smoke green). The gear is clicked and clicked shut again so later
  // assertions see the same page.
  let updateNoticeUi = "not-exercised";
  if (process.env.EXXPERTS_DESKTOP_EXPECT_UPDATE === "1") {
    const dotPresent: unknown = await win.webContents
      .executeJavaScript(`(() => {
        const gear = document.querySelector(".sidebar-config-gear");
        if (!gear) return "no-gear";
        const dot = gear.querySelector(".sidebar-config-dot") ? "dot" : "no-dot";
        gear.click();
        return dot;
      })()`)
      .catch(() => "error");
    await new Promise((r) => setTimeout(r, 400)); // let the menu render
    const rowLabel: unknown = await win.webContents
      .executeJavaScript(`(() => {
        const btn = document.querySelector(".sidebar-config-menu .menu-update");
        const version = document.querySelector(".sidebar-config-menu .menu-meta-version");
        const label = (btn ? btn.textContent : "no-button")
          + "|" + (version && version.textContent.trim() ? "version-shown" : "version-hidden");
        const gear = document.querySelector(".sidebar-config-gear");
        if (gear) gear.click();
        return label;
      })()`)
      .catch(() => "error");
    await new Promise((r) => setTimeout(r, 300));
    updateNoticeUi = dotPresent === "dot" && rowLabel === "Update to 9.9.9|version-shown"
      ? "ok"
      : `fail(gear=${String(dotPresent)},row=${String(rowLabel)})`;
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
            .executeJavaScript(`(() => { const s = document.getElementById("state"); return s ? s.textContent : ""; })()`)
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
    // install offer (its native dialog is skipped under the smoke) must open
    // the panel as a child of the app window with the spec's title and size,
    // reading "Checking for the update" (a DOM read) through the tries; then
    // the panel closes, and the Dock/taskbar bar ends cleared (-1), observed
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
    const contentSize = panel.getContentSize();
    const stateLine = await stateLineOf(panel);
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
    // open on "Reopening" for ever. A second panel goes to its installing
    // state; it must still be closable on every platform (setClosable(false)
    // makes the quit's close a no-op on macOS and cancels the quit on
    // Windows). Then it is closed the way the quit closes it: on macOS it
    // must be gone; on Windows and Linux a close before the app's own quit
    // is the user's and must be refused, and the quit's release is read from
    // Electron's source, not exercised here. The smoke's own quit below
    // cannot stand in for this: under the smoke before-quit ends in
    // app.exit, which closes no window.
    const installingPanel = openUpdatePanel({ version: "9.9.9", parent: win, inactive: SMOKE });
    installingPanel.setInstalling(59 * 1024 * 1024);
    await new Promise((r) => setTimeout(r, 600));
    const closableOff = installingPanel.window.isClosable();
    installingPanel.window.close();
    await new Promise((r) => setTimeout(r, 300));
    const installingClosed = process.platform === "darwin" ? installingPanel.window.isDestroyed() : !installingPanel.window.isDestroyed();
    if (!installingPanel.window.isDestroyed()) installingPanel.window.destroy();
    updatePanel = contentSize[0] === 440 && contentSize[1] === 184 && stateLine === "Checking for the update" && closed && barCleared && triesOk && closableOff && installingClosed
      ? "ok"
      : `fail(size=${contentSize.join("x")},state=${JSON.stringify(stateLine)},closed=${closed ? "yes" : "no"},dockBar=${progressBars.join(",") || "never-set"},tries=${triesSeen},downloads=${downloads()},warnings=${smokeWarnings.join("+") || "none"},record=${afterTries?.step ?? "none"}:${afterTries?.code ?? ""},installClosable=${closableOff ? "ok" : "wrong"},installClose=${installingClosed ? "ok" : "vetoed"})`;

    // A failed check and Try again: the feed answers 403 (no quiet try after
    // it), the warning's Try again runs a new attempt that asks the feed
    // again in a new panel at "Checking for the update", and its 403 ends on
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

    // The record in the Health Check: its two lines, with a sign-in token
    // masked, while the version is newer than this app; none once this app
    // is that version.
    const healthText = async () => {
      const health = await showHealthCheck(undefined, { inactive: SMOKE });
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
      if (!(await clickToggleAsserted(".sidebar-toggle-floating", zoom, false))) { matrixFailure = `expand missed at ${tag}%`; break; }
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
  // Collapse via the in-header toggle, re-expand via the floating affordance.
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
  let sidebarToggleOk = false;
  if (await clickAt(".sidebar-toggle:not(.sidebar-toggle-floating)")) {
    const collapsedAfterClick = await isCollapsedNow();
    if (collapsedAfterClick === true && await clickAt(".sidebar-toggle-floating")) {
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
    const button = document.querySelector(".sidebar-toggle");
    const glyph = button?.querySelector("svg");
    if (!button || !glyph) return null;
    const box = button.getBoundingClientRect();
    return { left: box.left * ${zoom}, centre: (box.top + box.height / 2) * ${zoom}, size: box.width * ${zoom}, glyph: glyph.getBoundingClientRect().width * ${zoom} };
  })()`).catch(() => null) as Promise<{ left: number; centre: number; size: number; glyph: number } | null>, new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))]);
  const checkRow = async (label: string) => {
    const zoom = win.webContents.getZoomFactor();
    // In fullscreen the button's glyph, 6 points inside its box, starts on the sidebar's text line, 24 CSS pixels in
    // (--sidebar-text-left in apps/web-ui/src/styles/02-sidebar.css).
    const left = win.isFullScreen() ? 24 * zoom - 6 : 87;
    const right = (row: Awaited<ReturnType<typeof rowInPoints>>) => !!row && Math.abs(row.left - left) <= 1 && Math.abs(row.centre - 25) <= 1 && Math.abs(row.size - 28) <= 0.5 && Math.abs(row.glyph - 16) <= 0.5;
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

  // The back and forward arrows through the real input pipeline, at each zoom:
  // room to Home to All rooms, Back twice, Forward twice, then Back to the
  // first entry (Home, where the app opens), each arrow grey at its end, which
  // also holds navigation.canGoBack to this shell. The room opens from its row
  // in the sidebar. Every step waits for the page to come right. The room needs
  // a model that could run; none is ever called. A scratch home only: the
  // setup files would otherwise land in a real one.
  const arrowFailures: string[] = [];
  const scratchHome = process.env.EXXPERTS_DESKTOP_SCRATCH_HOME;
  const arrowsDriven = process.platform === "darwin" && win.isVisible() && !!scratchHome;
  if (arrowsDriven) {
    const agentDir = path.join(stateHome(), ".exxperts", "agent");
    const appDir = path.join(stateHome(), ".exxperts", "app");
    fs.mkdirSync(agentDir, { recursive: true });
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "fake-gpt": { name: "Fake GPT", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } } }), { mode: 0o600 });
    fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-gpt": { type: "api_key", key: "synthetic-gpt" } }), { mode: 0o600 });
    fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" }] }), { mode: 0o600 });
    fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-gpt" }), { mode: 0o600 });
    const pageSays = (expression: string) => Promise.race([win.webContents.executeJavaScript(expression).catch(() => null) as Promise<unknown>, new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))]);
    const pageComes = async (expression: string) => {
      for (let tries = 0; tries < 100; tries += 1) {
        if (await pageSays(expression) === true) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    };
    await pageSays(`fetch("/api/persistent-agents").then((res) => res.json()).then((rooms) => JSON.stringify(rooms).includes("Arrows Room") || fetch("/api/persistent-agents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Arrows Room", userName: "Smoke" }) }).then((res) => res.ok))`);
    await reach("reload with the room", () => win.webContents.reload(), () => !win.webContents.isLoading());
    const back = '.history-arrow[aria-label="Back"]';
    const forward = '.history-arrow[aria-label="Forward"]';
    const arrows = (canBack: boolean, canForward: boolean) => `document.querySelector(${JSON.stringify(back)})?.disabled === ${!canBack} && document.querySelector(${JSON.stringify(forward)})?.disabled === ${!canForward}`;
    const roomRow = "#rooms-sidebar-own .rooms-sidebar-row";
    const home = `!!document.querySelector(".home-view") && !location.hash.startsWith("#/rooms")`;
    const room = `location.hash.startsWith("#/room/") && !!document.querySelector(".sidebar-home-btn")`;
    const allRooms = `location.hash === "#/rooms" && !!document.querySelector(".home-page")`;
    const steps: [name: string, selector: string, lands: string][] = [
      ["into the room", roomRow, `${room} && ${arrows(true, false)}`],
      ["to Home", '.product-nav .list-btn[title^="Ask your rooms"]', `${home} && ${arrows(true, false)}`],
      ["to All rooms", ".sidebar-home-btn", `${allRooms} && ${arrows(true, false)}`],
      ["first Back", back, `${home} && ${arrows(true, true)}`],
      ["second Back", back, `${room} && ${arrows(true, true)}`],
      ["first Forward", forward, `${home} && ${arrows(true, true)}`],
      ["second Forward", forward, `${allRooms} && ${arrows(true, false)}`],
      ["Back again", back, `${home} && ${arrows(true, true)}`],
      ["Back again", back, `${room} && ${arrows(true, true)}`],
      ["Back to the first entry", back, `${home} && ${arrows(false, true)}`],
    ];
    const walk = async (route: typeof steps) => {
      for (const [name, selector, lands] of route) {
        const clicked = await pageComes(`!!document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`) && await clickAt(selector);
        if (clicked && await pageComes(lands)) continue;
        arrowFailures.push(`${name} at ${Math.round(win.webContents.getZoomFactor() * 100)}%: ${String(await pageSays(`location.hash + " back=" + document.querySelector(${JSON.stringify(back)})?.disabled + " forward=" + document.querySelector(${JSON.stringify(forward)})?.disabled`))}`);
        return false;
      }
      return true;
    };
    let walked = true;
    for (const zoom of [0.8, 1, 1.25]) {
      win.webContents.setZoomFactor(zoom);
      walked = walked && await walk(steps);
    }
    // Zoomed in to phone width the sidebar is a drawer over the room, and its
    // button comes before the room's bar in the page. The window takes a
    // no-drag box out of the drag area in page order, so a bar that drags and
    // comes later gives the button back to the drag area.
    if (walked && await walk([["into the room", roomRow, room]])) {
      win.webContents.setZoomFactor(win.getBounds().width / 700);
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
      if (await pageComes("innerWidth <= 760")) await walk([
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

  // A second crash inside the watchdog window surfaces the server log and
  // the health check instead of restarting; under the smoke both must open
  // without taking the front. A shown window that activates the app gets
  // focus, so any focus event on them from the kill on is the failure. The
  // doctor's output landing in the health window is the state waited for:
  // by then both windows have long been shown.
  let crashWindows = "fail(no restarted server to crash again)";
  const crashTitles = ["exxperts server stopped", "exxperts health check"];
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
    const doctorDone = async (w: BrowserWindow) => {
      const text: unknown = await w.webContents.executeJavaScript(`document.querySelector("pre")?.textContent ?? ""`).catch(() => "");
      return typeof text === "string" && text.includes("Node");
    };
    const deadline = Date.now() + 20_000;
    let found = shown();
    for (;;) {
      const health = found.find((w) => w.getTitle() === "exxperts health check");
      if (found.length === crashTitles.length && health && await doctorDone(health)) break;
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
  console.log(`DESKTOP_SMOKE ${ok ? "OK" : "FAIL"} url=${landedUrl} initialUrl=${url} title=${title} tray=${tray ? "yes" : "no"} trayIcon=${trayIconOk ? "ok" : "empty"} health=${healthOk ? "ok" : "fail"} windowState=${stateOk ? "ok" : "missing"} dragRegion=${dragRegion} macRow=${macRow} macArrows=${macArrows} contextMenu=${contextOk ? `ok(${smokeContextMenuItems})` : "none"} spellcheck=${spellOk ? "on" : "off"} deepLink=${deepLinkOk ? "ok" : "fail"} notifications=${String(notifPerm)} payload=${payload} bootWindow=${bootWindow}${hiddenExpected ? "(hidden expected)" : ""} bootFeedback=${bootFeedbackOk ? "ok" : "fail"} loginItem=${loginItemPresent ? "present" : "missing"} appMenu=${appMenuOk ? "ok" : "fail"} clientCert=${clientCertOk ? "ok" : "fail"} updateLogic=${updateLogicOk ? "ok" : "fail"} updateCheck=${updateCheck}${updateConsistent ? "" : "(tray inconsistent)"} updaterFlow=${updaterFlow} updateNoticeUi=${updateNoticeUi} updatePanel=${updatePanel} updateTryAgain=${updateTryAgain} updateCancel=${updateCancel} updateOneFlow=${updateOneFlow} updateRecord=${updateRecord} sidebarToggle=${sidebarToggleOk ? "ok" : "fail"} frameGuard=${frameGuard}${matrixFailure ? ` matrix=fail(${matrixFailure})` : ""} notifyE2E=${notifyE2EOk ? "ok" : `fail(hook=${String(notifyHook)},badge=${badgeSet ? "set" : "unset"},cleared=${badgeCleared ? "yes" : "no"})`} watchdog=${watchdogOk ? "ok" : "fail"} crashWindows=${crashWindows}`);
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
  if (app.isPackaged) app.setAsDefaultProtocolClient("exxperts");
  app.on("open-url", (event, url) => {
    event.preventDefault();
    handleDeepLink(url);
  });
  app.on("second-instance", (_event, argv) => {
    const link = argv.find((a) => a.startsWith("exxperts://"));
    if (link) handleDeepLink(link);
    showMainWindow();
  });
  app.on("activate", showMainWindow);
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
    // failed startup has no tray, so once its error/health windows are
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
    const livePid = server.running ? server.pid : null;
    void server.stop().finally(() => {
      if (SMOKE) reportSmokeQuit(livePid);
      app.exit(typeof process.exitCode === "number" ? process.exitCode : 0);
    });
  });
  void app.whenReady().then(() => boot().catch(startupFailed));
}
