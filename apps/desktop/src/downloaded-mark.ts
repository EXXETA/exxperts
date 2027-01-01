import { execFile } from "node:child_process";
import fs from "node:fs";
import type { Session } from "electron";

// Electron writes a download with no "downloaded" mark, unlike a browser, so
// a program saved from the app would open on a Mac or Windows without the
// system's warning. This marks each finished download as a browser does. The
// server marks the copies it writes itself the same way (markDownloaded in
// apps/web-server/src/room-files-routes.ts): the two change together.

const MAC_XATTR = "/usr/bin/xattr";

/** Gatekeeper's quarantine mark on a Mac, the Internet zone's stream on Windows; Linux has no such mark. */
function markDownloaded(file: string, warn: (message: string) => void): void {
  try {
    if (process.platform === "darwin") {
      const mark = `0081;${Math.floor(Date.now() / 1000).toString(16)};exxperts;`;
      execFile(MAC_XATTR, ["-s", "-w", "com.apple.quarantine", mark, file], { timeout: 5_000, env: {} }, (error) => {
        if (error) warn(`a download's mark could not be set: ${error.message}`);
      });
    } else if (process.platform === "win32") {
      fs.writeFileSync(`${file}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n");
    }
  } catch (error) {
    warn(`a download's mark could not be set: ${(error as Error).message}`);
  }
}

/**
 * Marks every download of this session once it lands. It sets no save path,
 * so the person still picks where it goes in the system's own save dialog.
 */
export function markDownloads(session: Session, warn: (message: string) => void): void {
  session.on("will-download", (_event, item) => {
    // Without a title the dialog carries the address the page made the file at.
    item.setSaveDialogOptions({ title: `Save ${item.getFilename()}` });
    item.once("done", (_done, state) => {
      if (state === "completed" && item.getSavePath()) markDownloaded(item.getSavePath(), warn);
    });
  });
}
