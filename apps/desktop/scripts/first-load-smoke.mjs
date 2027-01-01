#!/usr/bin/env node
// Smoke for the window's first load at a start, in the real app: a page that goes
// elsewhere by itself before it has loaded, as one whose sign-in is stale does, is no
// failed start, and one that never comes still is.
//
//   npm run smoke:first-load   (in apps/desktop; the repository installed and built; on Linux without a screen under xvfb-run)
// It builds the shell first: another build of it in the same folder at the same time breaks the run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { steps, until } from "./shell-with-rooms.mjs";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { _electron } = createRequire(path.join(pkgRoot, "..", "..", "package.json"))("playwright");
const electron = createRequire(path.join(pkgRoot, "package.json"))("electron");
const build = spawnSync(process.execPath, [path.join(pkgRoot, "scripts", "build.mjs")], { cwd: pkgRoot, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const { step, done } = steps("first-load-smoke");
const FAILED = "exxperts could not start";

/**
 * Starts the app with a page that goes elsewhere by itself in its first load, or with a server that refuses its page.
 * How the start ended: the windows in sight, and how often the app asked for the page.
 */
async function start(refused) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-first-load-")), home = path.join(root, "home");
  fs.mkdirSync(home);
  const port = await new Promise((resolve) => { const probe = net.createServer().listen(0, "127.0.0.1", () => { const { port: free } = probe.address(); probe.close(() => resolve(free)); }); });
  const shell = await _electron.launch({
    executablePath: electron, args: [...(process.platform === "linux" ? ["--no-sandbox"] : []), pkgRoot], cwd: pkgRoot,
    env: { ...process.env, EXXPERTS_DESKTOP_SCRATCH_HOME: home, EXXPERTS_LOGIN_HOME: home, HOME: home, USERPROFILE: home, APPDATA: path.join(root, "appdata"), XDG_CONFIG_HOME: path.join(root, "config"), EXXPERTS_DESKTOP_PORT: String(port), EXXPERTS_DESKTOP_UPDATE_FEED: "http://127.0.0.1:9/feed" },
  });
  const child = shell.process(), ended = new Promise((resolve) => child.once("exit", resolve));
  try {
    await shell.evaluate(async ({ app, session }, [ours, refuse]) => {
      Object.assign(globalThis, { went: false, asked: 0 });
      app.on("web-contents-created", (_, contents) => {
        contents.on("did-start-navigation", ({ url }) => { if (url.startsWith(`${ours}/auth/`)) globalThis.asked++; });
        contents.on("did-navigate", (_event, url) => {
          if (!url.startsWith(ours) || globalThis.went) return;
          globalThis.went = true;
          // The frame's own way runs at once; that of the contents waits for the load to end.
          void contents.mainFrame.executeJavaScript('location.assign("/")').catch(() => {});
        });
      });
      await app.whenReady();
      // A page's scripts come late, so that it goes before it has loaded.
      session.defaultSession.webRequest.onBeforeRequest({ urls: [`${ours}/*`] }, ({ resourceType }, answer) => {
        if (refuse && resourceType === "mainFrame") answer({ cancel: true });
        else setTimeout(() => answer({}), resourceType === "script" ? 300 : 0);
      });
    }, [`http://localhost:${port}`, refused]);
    // The window for starting has neither the app's page nor this title.
    return await until("the end of the start", () => shell.evaluate(({ BrowserWindow }, [ours, failed]) => {
      const windows = BrowserWindow.getAllWindows().filter((win) => win.isVisible()).map((win) => ({ title: win.getTitle(), app: win.webContents.getURL().startsWith(ours) }));
      return windows.some(({ title, app }) => app || title === failed) && { windows, asked: globalThis.asked };
    }, [`http://localhost:${port}`, FAILED]), 60_000);
  } finally {
    await shell.evaluate(({ app }) => app.quit()).catch(() => {});
    await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    if (child.exitCode === null) child.kill("SIGKILL");
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

await Promise.all([
  step("a page that goes elsewhere by itself in its first load: the app asks for it again, and starts", async () => {
    const { windows, asked } = await start(false);
    assert.equal(asked, 2);
    assert.ok(windows.some(({ app }) => app) && !windows.some(({ title }) => title === FAILED), JSON.stringify(windows));
  }),
  step(`a server that refuses the page: "${FAILED}" at once`, async () => {
    const { windows, asked } = await start(true);
    assert.deepEqual({ windows, asked }, { windows: [{ title: FAILED, app: false }], asked: 1 });
  }),
]);
done();
