// A short question or word of the app's own, on the screen the person is at. The system's own message box picks a screen by
// itself, the one with the app's window: with two screens it came up where nobody looked, and the press seemed to do nothing.
import { BrowserWindow, screen } from "electron";
import { takesKeysAlone } from "./keys-back";
import type { Spot } from "./pointing";
import { doorHtml, PRESS_SCHEME, shellPage, shownHtml } from "./shell-page";
import { canvasColour, loadShellPage, shellFonts, shellIcon, shellTheme } from "./shell-window";
import { overOthers } from "./over-others";

const WIDTH = 420;

const CSS = `
body{height:auto;padding:24px 24px 20px;-webkit-app-region:drag}
header{display:flex;align-items:flex-start;gap:16px}
h1{font-size:17px;line-height:24px;font-weight:500}
p{margin-top:8px;color:var(--soft)}
footer{display:flex;justify-content:flex-end;gap:8px;margin-top:20px}
button{-webkit-app-region:no-drag}
`;
const SCRIPT = `
addEventListener("keydown", (event) => { if (event.key === "Escape") location.href = ${JSON.stringify(`${PRESS_SCHEME}no`)}; });
document.querySelector(".is-main").focus();
`;

export interface Question { message: string; /** Paragraphs. */ detail?: string[]; yes: string; /** None: a word that is only read. */ no?: string }

/** Whether the person said yes. Closed in any other way it is a no. */
export function askHere({ message, detail = [], yes, no }: Question, at: Spot): Promise<boolean> {
  const mac = process.platform === "darwin";
  const win = new BrowserWindow({
    width: WIDTH, height: 200, useContentSize: true, show: false, frame: false,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    title: message, backgroundColor: canvasColour(),
    // As the question's window: it takes the keys and leaves the program below in front.
    ...(mac ? { type: "panel" } : {}),
    webPreferences: { sandbox: true },
  });
  takesKeysAlone(win);
  if (mac) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  overOthers(win, true, "modal-panel");
  return new Promise((resolve) => {
    const say = (is: boolean) => { resolve(is); win.hide(); setImmediate(() => { if (!win.isDestroyed()) win.destroy(); }); };
    win.on("closed", () => resolve(false));
    win.webContents.once("did-finish-load", () => {
      void win.webContents.executeJavaScript("document.body.offsetHeight").catch(() => 200).then((tall: number) => {
        if (win.isDestroyed()) return;
        const { workArea } = screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) }), height = Math.min(tall, workArea.height);
        win.setBounds({ x: Math.round(workArea.x + (workArea.width - WIDTH) / 2), y: Math.round(workArea.y + (workArea.height - height) / 3), width: WIDTH, height });
        win.show();
        win.focus();
      });
    });
    loadShellPage(win, shellPage({
      title: message, theme: shellTheme(), fonts: shellFonts(), css: CSS, script: SCRIPT,
      body: `<header>${doorHtml("", shellIcon())}<div role="alert"><h1>${shownHtml(message)}</h1>${detail.map((each) => `<p>${shownHtml(each)}</p>`).join("")}</div></header>
<footer>${no ? `<button type="button" data-press="no">${shownHtml(no)}</button>` : ""}<button type="button" class="is-main" data-press="yes">${shownHtml(yes)}</button></footer>`,
    }), { yes: () => say(true), no: () => say(false) });
  });
}
