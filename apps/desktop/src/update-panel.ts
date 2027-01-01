// The update window: one small window for the whole of an update, from the
// offer through the download to the install and the reopen, and for what went
// wrong. What it says is in update-page.ts.
//
// Driven the way the shell's other windows are: a sandboxed data: page with no
// preload and no IPC. The shell pushes a view into it with executeJavaScript,
// and a press comes back as a navigation that the shell cancels and reads
// (shell-window.ts). Closing the window is the same as Later or Cancel. Once
// the download is complete the window keeps the user out but lets the quit
// through: both install paths quit the app by closing every window through
// the normal close event, and a window that refused that close would leave
// the app open on "opens again" for ever. setClosable(false) is such a refusal
// on macOS (the native close needs the closable style; verified: close()
// then leaves the window standing) and on Windows too (the native close
// checks the disabled close item and cancels the quit), so it is never
// called. On macOS the window buttons are hidden instead, the closable style
// stays and the native quitAndInstall's close lands. On Windows and Linux
// the window ignores a close while installing until the app's own quit begins
// (before-quit fires before the quit closes the windows), so the user's
// close is refused and the quit's is honoured; that branch is read from
// Electron's source and is not exercised by the desktop smoke.
import { app, BrowserWindow } from "electron";
import { UPDATE_WIDTH, updatePage, type UpdateChoice, type UpdateView } from "./update-page";
import { canvasColour, loadShellPage, shellFonts, shellIcon, shellTheme } from "./shell-window";

export type UpdatePanel = {
  window: BrowserWindow;
  show(view: UpdateView): void;
  /** Shows a question and waits for its answer. Closing the window is Later. */
  ask(view: UpdateView): Promise<UpdateChoice>;
  /** From here on the window can't be closed by hand: the quit is under way. False lets go, when no quit came. */
  hold(on?: boolean): void;
  close(): void;
};

const TITLE = "exxperts update";
/** Until the page has said how tall it is. */
const FIRST_HEIGHT = 160;

// inactive shows the window without taking the front from the app in use.
export function openUpdatePanel(first: UpdateView, options: { parent?: BrowserWindow; inactive?: boolean } = {}): UpdatePanel {
  const mac = process.platform === "darwin";
  // Over the app's window; on its own when that one is hidden or minimized (an
  // offer taken from the menu by the clock), so it neither hides with that
  // window nor brings it back.
  const over = options.parent && !options.parent.isDestroyed() && options.parent.isVisible() && !options.parent.isMinimized() ? options.parent : null;
  const win = new BrowserWindow({
    width: UPDATE_WIDTH,
    height: FIRST_HEIGHT,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: TITLE,
    parent: over ?? undefined,
    show: false,
    backgroundColor: canvasColour(),
    autoHideMenuBar: true,
    // All page, with no title that says again what the page says. The way out
    // is its Later or Cancel.
    ...(mac ? { titleBarStyle: "hidden" as const } : { frame: false }),
    webPreferences: { sandbox: true },
  });
  win.setMenuBarVisibility(false);
  if (mac) win.setWindowButtonVisibility(false);

  let current = first;
  let loaded = false;
  let shown = false;
  let height = FIRST_HEIGHT;
  const place = () => {
    if (over && !over.isDestroyed()) {
      const around = over.getBounds();
      win.setPosition(Math.round(around.x + (around.width - UPDATE_WIDTH) / 2), Math.round(around.y + (around.height - height) / 2));
    } else {
      win.center();
    }
  };
  const push = async () => {
    if (!loaded || win.isDestroyed()) return;
    const tall: unknown = await win.webContents.executeJavaScript(`window.render(${JSON.stringify(current)})`).catch(() => null);
    if (win.isDestroyed()) return;
    if (typeof tall === "number" && tall > 0 && tall !== height) {
      height = tall;
      win.setContentSize(UPDATE_WIDTH, height);
    }
    if (shown) return;
    // It never opens empty, nor in one size to jump to another.
    shown = true;
    place();
    if (options.inactive) win.showInactive();
    else win.show();
  };
  win.webContents.once("did-finish-load", () => {
    loaded = true;
    void push();
  });

  let answer: ((choice: UpdateChoice) => void) | null = null;
  const answered = (choice: UpdateChoice) => {
    const waiting = answer;
    answer = null;
    waiting?.(choice);
  };
  loadShellPage(win, updatePage(shellTheme(), shellFonts(), { icon: shellIcon(), edged: !mac }), {
    install: () => answered("install"),
    "download-page": () => answered("download-page"),
    "try-again": () => answered("try-again"),
    news: () => answered("news"),
    later: () => { if (!win.isDestroyed()) win.close(); },
  });

  let held = false;
  let quitting = false;
  const onBeforeQuit = () => { quitting = true; };
  app.on("before-quit", onBeforeQuit);
  win.on("close", (event) => { if (held && !quitting && !mac) event.preventDefault(); });
  win.on("closed", () => {
    app.off("before-quit", onBeforeQuit);
    answered("later");
  });

  const show = (view: UpdateView) => {
    current = view;
    void push();
  };
  return {
    window: win,
    show,
    ask(view) {
      if (win.isDestroyed()) return Promise.resolve("later");
      show(view);
      return new Promise((resolve) => { answer = resolve; });
    },
    hold(on = true) { held = on; },
    close() { if (!win.isDestroyed()) win.close(); },
  };
}
