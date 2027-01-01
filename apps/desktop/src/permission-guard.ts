import { type Session, systemPreferences } from "electron";

/**
 * What the app's own page asks for beside the microphone: its Copy buttons, its notifications and a screen that stays on in
 * a call.
 */
const FOR_THE_PAGE = new Set<string>(["clipboard-sanitized-write", "notifications", "screen-wake-lock"]);

/**
 * What a page may ask of the computer. Only the app's own page gets anything,
 * never a frame inside it, which may run a file's scripts, and only what it
 * uses: Electron's own answer to everything else, such as where the person is
 * or what is on the clipboard, would be yes. The microphone is for sound only,
 * never the camera. On macOS that request goes through the system's own
 * prompt, so the system keeps the choice (the usage words in
 * electron-builder.yml are what make that prompt legal).
 */
export function guardPermissions(session: Session, isAppOrigin: (url: string) => boolean): void {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    if (!details.isMainFrame || !isAppOrigin(details.requestingUrl)) {
      callback(false);
      return;
    }
    if (permission !== "media") {
      callback(FOR_THE_PAGE.has(permission));
      return;
    }
    const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    if (mediaTypes.length === 0 || !mediaTypes.every((type) => type === "audio")) {
      callback(false);
      return;
    }
    if (process.platform !== "darwin") {
      callback(true);
      return;
    }
    void systemPreferences.askForMediaAccess("microphone").then(callback, () => callback(false));
  });
}
