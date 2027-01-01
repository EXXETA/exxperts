// Files open for writing beside the chat (apps/web-ui/src/files-first.ts) change only when the person saves them. What isn't
// saved is kept in the page's own store a moment after a pause, so a word typed just before the app or a window closes may stand
// only on the page: it is given the time to keep it, and to end a save on its way.
import { BrowserWindow } from "electron";
import { pageKept } from "./page-kept";
import { SERVER_ORIGIN } from "./server";

export async function openFilesSaved(windows: BrowserWindow[] = BrowserWindow.getAllWindows()): Promise<void> {
  const pages = windows.filter((win) => !win.isDestroyed() && win.webContents.getURL().startsWith(`${SERVER_ORIGIN}/`));
  await Promise.all(pages.map((win) => pageKept(win.webContents)));
}

/** Closed, the window goes from sight at once, and ends once its files are kept. `now`: the app itself ends, and has waited. */
export function closesOnceSaved(win: BrowserWindow, now: () => boolean): void {
  win.on("close", (event) => {
    if (now()) return;
    event.preventDefault();
    win.hide();
    void openFilesSaved([win]).then(() => { if (!win.isDestroyed()) win.destroy(); });
  });
}
