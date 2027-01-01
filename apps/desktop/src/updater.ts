// One-click install layer over electron-updater: nothing here downloads or
// installs anything until the user has chosen "Install and restart".
// autoDownload and autoInstallOnAppQuit stay off and no timers live here.
// What asks for updates unattended is the anonymous version check the shell
// runs at startup and every six hours after (update-check.ts). The attempt
// after the click (update-attempt.ts) may ask the release pages up to three
// times; nothing about this machine is sent (configure() sees to the number
// the library would send), and the record of a failed attempt stays in the
// app's own folder, so the no-telemetry story stays true.
//
// Trust boundary, same stance as update-check.ts: the feed is input, not
// authority. electron-updater verifies the download against the sha512 in the
// signed release's metadata; everything WE render in the dialogs and the
// panel is derived from a parsed numeric version triple, never from feed
// strings. The one exception is the warning's reason line, which shows
// the first line of the library's own message as plain text, for support. A
// feed whose version does not parse to a strictly newer triple is treated as
// an error, never installed.
//
// What can one-click update: the Windows NSIS install (updates via the setup
// exe) and both macOS installs (dmg and zip both land the same .app; updates
// arrive via the zip target, which is why Squirrel.Mac requires the build to
// be signed), and on Linux the AppImage, which is replaced as a file. What
// cannot: the Windows portable zip (no installer to re-run; detected by the
// NSIS uninstaller's absence next to the exe), the .deb and unpackaged dev
// runs - all keep the manual open-the-release-page path, which every failure
// warning also offers.
//
// The .deb never installs its own update, though the library could: that
// runs dpkg as administrator on a file in the person's cache folder, which
// isn't signed. Any program of theirs could swap the file at that moment and
// become administrator.
import fs from "node:fs";
import path from "node:path";
import { app, autoUpdater as macUpdater } from "electron";
import { AppImageUpdater, autoUpdater as updaterForThisApp, CancellationToken, type AppUpdater } from "electron-updater";
import { appImage } from "./linux";
import { runUpdateAttempt, writeUpdateProblem, type AttemptOutcome } from "./update-attempt";

const FEED_OVERRIDE = process.env.EXXPERTS_DESKTOP_UPDATE_FEED;

// The library makes every installation a lasting random number, keeps it in
// .updaterId and sends it with each check, to offer an update to a share of
// installations first. Our updates go to everyone at once, so all send this one.
const NOBODYS_NUMBER = "00000000-0000-0000-0000-000000000000";

// Named outright on Linux: the library's own pick reads a mark in the program
// folder, and with the .deb's mark it would take the one that runs dpkg.
const autoUpdater: AppUpdater = process.platform === "linux" ? new AppImageUpdater() : updaterForThisApp;

let configured = false;

function configure(): void {
  if (configured) return;
  configured = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.disableWebInstaller = true;
  // electron-updater's own log lines go to the shell's stdout and stderr,
  // where a terminal run sees them. The what's-wrong window shows the record of the
  // last failed attempt instead (update-problem.json).
  autoUpdater.logger = console;
  // The library has no setting for this; the smoke update-sends holds it.
  (autoUpdater as unknown as { stagingUserIdPromise: { value: Promise<string> } }).stagingUserIdPromise = { value: Promise.resolve(NOBODYS_NUMBER) };
  try {
    fs.rmSync(path.join(app.getPath("userData"), ".updaterId"), { force: true });
  } catch {
    // Nothing reads the old number any more.
  }
  if (FEED_OVERRIDE && FEED_OVERRIDE.trim()) {
    // The same test override the version check honors: a generic feed serving
    // latest.yml / latest-mac.yml plus the artifacts, so the full download +
    // install flow can be exercised against a locally hosted build.
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.setFeedURL({ provider: "generic", url: FEED_OVERRIDE.trim() });
  }
}

export type UpdaterAvailability = "ok" | "portable" | "dev";

export function updaterAvailability(): UpdaterAvailability {
  if (!app.isPackaged && !(FEED_OVERRIDE && FEED_OVERRIDE.trim())) return "dev";
  if (process.platform === "win32" && app.isPackaged) {
    // Only an NSIS-installed app can re-run an installer; a portable-zip
    // extraction has no uninstaller next to the exe.
    const dir = path.dirname(process.execPath);
    const hasUninstaller = fs.readdirSync(dir).some((f) => /^uninstall .*\.exe$/i.test(f));
    if (!hasUninstaller) return "portable";
  }
  if (process.platform === "linux" && app.isPackaged) {
    const file = appImage();
    if (!file || !writable(file) || !writable(path.dirname(file))) return "portable";
  }
  return "ok";
}

const writable = (file: string): boolean => {
  try {
    fs.accessSync(file, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

// The policy in one assertable place: anything but a supported install
// variant falls back to the manual browser download.
export function installPlan(availability: UpdaterAvailability): "one-click" | "manual" {
  return availability === "ok" ? "one-click" : "manual";
}

// The attempt after "Install and restart": electron-updater's own check of
// the release pages, tried quietly up to three times, then the download,
// checksum-verified by electron-updater against the feed metadata. onProgress
// reports honest numbers for the panel; aborting signal (closing the panel)
// cancels at any step, the running download included. A failed attempt
// leaves its record for the what's-wrong window; a cancelled one leaves none.
export async function downloadUpdate(
  currentVersion: string,
  options: { offered: string; signal: AbortSignal; onProgress: (percent: number, transferredBytes: number, totalBytes: number) => void },
): Promise<AttemptOutcome> {
  configure();
  const { offered, signal } = options;
  const outcome = await runUpdateAttempt({
    current: currentVersion,
    offered,
    signal,
    check: async () => (await autoUpdater.checkForUpdates())?.updateInfo?.version ?? "",
    download: async () => {
      const token = new CancellationToken();
      const cancel = () => token.cancel();
      signal.addEventListener("abort", cancel, { once: true });
      const onProgress = (p: { percent: number; transferred: number; total: number }) => {
        options.onProgress(p.percent, p.transferred, p.total);
      };
      autoUpdater.on("download-progress", onProgress);
      try {
        await autoUpdater.downloadUpdate(token);
      } finally {
        signal.removeEventListener("abort", cancel);
        autoUpdater.off("download-progress", onProgress);
      }
    },
  });
  if (outcome.kind === "check-failed" || outcome.kind === "download-failed") {
    try {
      writeUpdateProblem(app.getPath("userData"), { at: new Date().toISOString(), version: offered, ...outcome.problem });
    } catch {
      // The record only helps the what's-wrong window: the warning shows without it.
    }
  }
  return outcome;
}

// Smoke hook: how many downloads the updater was asked for from now on.
export function smokeCountDownloads(): () => number {
  let count = 0;
  const real = autoUpdater.downloadUpdate.bind(autoUpdater);
  autoUpdater.downloadUpdate = (token) => { count++; return real(token); };
  return () => count;
}

// Quits and installs the verified download; the caller stops the server child
// first and clears the way through the shell's quit interception. Answers what
// kept it from that, or null: the quit is under way.
export function quitAndInstallNow(): Promise<Error | null> {
  return process.platform === "darwin" ? whenMacQuits() : Promise.resolve(installsBeforeQuit());
}

// Windows and Linux: the library starts the installer, or puts the new file in
// place, and has said by its return what kept it from that. Only then does it
// ask for the quit, so nothing that comes later is waited for.
function installsBeforeQuit(): Error | null {
  let failed: Error | null = null;
  const heard = (error: Error) => { failed = error; };
  autoUpdater.on("error", heard);
  try {
    autoUpdater.quitAndInstall(false, true);
  } finally {
    autoUpdater.off("error", heard);
  }
  return failed;
}

// The Mac: only now is macOS' own updater given the download, and it says no
// after that (an app that runs from its disk image, a signature it doesn't
// take), or closes the windows and quits the app. One of the two comes, and
// the first one counts.
function whenMacQuits(): Promise<Error | null> {
  const before = macUpdater.listeners("update-downloaded");
  return new Promise((resolve) => {
    const end = (failed: Error | null) => {
      autoUpdater.off("error", end);
      app.off("before-quit", quits);
      // The library installs as soon as macOS has the update, and says so anew at each try. After a no, this try must
      // neither quit the app later on nor install twice with the next one.
      if (failed) for (const each of macUpdater.listeners("update-downloaded")) if (!before.includes(each)) macUpdater.removeListener("update-downloaded", each as () => void);
      resolve(failed);
    };
    const quits = () => end(null);
    autoUpdater.on("error", end);
    app.once("before-quit", quits);
    try {
      autoUpdater.quitAndInstall(false, true);
    } catch (error) {
      end(error as Error);
    }
  });
}
