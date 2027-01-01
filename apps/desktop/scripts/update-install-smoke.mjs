#!/usr/bin/env node
// Smoke for the last step of an update (src/updater.ts, quitAndInstallNow): the
// real updater and its real library in plain Node, once as each system. The
// app, macOS' own updater and the release pages are stand-ins. It must say why
// nothing was installed, or that the app quits, once, and never leave the
// caller waiting. `npm run smoke` runs it first (scripts/dev.mjs).
//
//   node scripts/update-install-smoke.mjs
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(pkgRoot, "package.json"));

const NO = "Cannot update while running on a read-only volume.";
const CASES = {
  "Mac: macOS says no, then takes it at the next try": { platform: "darwin", mac: ["no", "yes"], expect: [NO, "quits"], quits: 1 },
  "Mac: macOS says no once the windows are closed": { platform: "darwin", mac: ["late-no"], expect: [NO], quits: 0 },
  "Mac: a no that comes with the update still on its way quits nothing later": { platform: "darwin", mac: ["no-then-late-yes"], expect: [NO], quits: 0 },
  "Mac: macOS takes it": { platform: "darwin", mac: ["yes"], expect: ["quits"], quits: 1 },
  "Windows: an installer that starts late, or not at all, after the quit was asked for": { platform: "win32", expect: ["quits"], quits: 1 },
  "Windows: no download there": { platform: "win32", without: true, expect: ["No update filepath provided, can't quit and install"], quits: 0 },
  "Linux: the old file is gone, then there again": { platform: "linux", gone: true, expect: ["ENOENT", "quits"], quits: 1 },
  "Linux: the new file takes the old one's place": { platform: "linux", expect: ["quits"], quits: 1 },
};

if (process.argv[2] === undefined) await all();
else await one(CASES[process.argv[2]], process.argv[3]);

async function all() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-update-install-"));
  const bundle = path.join(tmpDir, "updater.cjs");
  await require("esbuild").build({ entryPoints: [path.join(pkgRoot, "src", "updater.ts")], bundle: true, platform: "node", format: "cjs", target: "node20", external: ["electron"], outfile: bundle, logLevel: "error" });
  let failed = 0;
  for (const name of Object.keys(CASES)) {
    // A Windows computer has no "mv" for the AppImage's file.
    if (process.platform === "win32" && CASES[name].platform === "linux") continue;
    const { code, text } = await new Promise((resolve) => {
      let text = "";
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), name, bundle], { stdio: ["ignore", "pipe", "pipe"] });
      for (const pipe of [child.stdout, child.stderr]) pipe.on("data", (chunk) => { text += chunk; });
      child.on("exit", (code) => resolve({ code, text }));
    });
    console.log(`${code === 0 ? "ok" : "FAIL"}  ${name}`);
    if (code !== 0) { failed++; console.log(text.trimEnd().split("\n").slice(-12).join("\n")); }
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  if (failed) process.exit(1);
  console.log("update install smoke: ok");
}

/** One case, in a process of its own that takes itself for one of that system. */
async function one({ platform, mac = [], without = false, gone = false, expect, quits }, bundle) {
  const { EventEmitter } = await import("node:events");
  const Module = (await import("node:module")).default;
  const work = fs.mkdtempSync(path.join(path.dirname(bundle), "one-"));
  process.on("exit", () => fs.rmSync(work, { recursive: true, force: true }));
  Object.assign(process.env, { HOME: work, USERPROFILE: work, LOCALAPPDATA: work, XDG_CACHE_HOME: work });

  // Nothing on this computer runs it: as an AppImage it is a script that ends at once.
  const file = Buffer.from("#!/bin/sh\nexit 0\n"), sha512 = crypto.createHash("sha512").update(file).digest("base64");
  const name = { darwin: "a-arm64.zip", win32: "a.exe", linux: "a.AppImage" }[platform];
  const feed = http.createServer((req, res) => {
    if (req.url.includes(".yml")) return res.end(`version: 9.9.9\nfiles:\n  - url: ${name}\n    sha512: ${sha512}\n    size: ${file.length}\npath: ${name}\nsha512: ${sha512}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`);
    if (req.url.startsWith(`/${name}`) && !req.url.includes("blockmap")) return res.end(file);
    res.statusCode = 404;
    res.end();
  });
  await new Promise((resolve) => feed.listen(0, "127.0.0.1", resolve));

  let asked = 0;
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true, getVersion: () => "0.0.1", getName: () => "exxperts", getPath: () => work, getAppPath: () => work, whenReady: () => Promise.resolve(), relaunch() {},
    quit() { asked++; app.emit("before-quit", { preventDefault() {} }); },
  });
  // As Electron's on the Mac: the windows close first, and the quit comes from macOS after that.
  const macs = Object.assign(new EventEmitter(), {
    setFeedURL() {},
    checkForUpdates() {
      const answer = mac.shift();
      setTimeout(() => {
        if (answer.startsWith("no")) macs.emit("error", new Error(NO));
        if (answer === "no-then-late-yes") setTimeout(() => macs.emit("update-downloaded"), 50);
        if (answer === "yes" || answer === "late-no") { macs.late = answer === "late-no"; macs.emit("update-downloaded"); }
      }, 100);
    },
    quitAndInstall() { setTimeout(() => (macs.late ? macs.emit("error", new Error(NO)) : app.quit()), 50); },
  });
  const net = { request(options) {
    const outer = new EventEmitter();
    const inner = http.request({ ...options, protocol: "http:" }, (res) => outer.emit("response", res));
    inner.on("error", (error) => outer.emit("error", error));
    return Object.assign(outer, { setHeader: (key, value) => inner.setHeader(key, value), getHeader: (key) => inner.getHeader(key), removeHeader: (key) => inner.removeHeader(key), write: (chunk) => inner.write(chunk), end: () => inner.end(), abort: () => inner.destroy(), followRedirect() {} });
  } };
  const electron = { app, net, autoUpdater: macs, session: { fromPartition: () => ({}) }, shell: { openPath: async () => "" } };
  const load = Module._load;
  Module._load = (id, ...rest) => (id === "electron" ? electron : load(id, ...rest));
  fs.writeFileSync(path.join(work, "app-update.yml"), "provider: generic\nurl: x\nupdaterCacheDirName: exxperts\n");
  process.resourcesPath = work;
  process.getSystemVersion = () => "15.1";
  if (platform === "linux") process.env.APPIMAGE = path.join(work, "exxperts.AppImage");
  process.env.EXXPERTS_DESKTOP_UPDATE_FEED = `http://127.0.0.1:${feed.address().port}/`;
  Object.defineProperty(process, "platform", { value: platform });
  Object.defineProperty(process, "arch", { value: "arm64" });

  const { downloadUpdate, quitAndInstallNow } = createRequire(bundle)(bundle);
  const got = [];
  for (const wanted of expect) {
    if (platform === "linux" && !(gone && wanted === "ENOENT")) fs.writeFileSync(process.env.APPIMAGE, "old");
    if (!without) {
      const outcome = await downloadUpdate("0.0.1", { offered: "9.9.9", signal: new AbortController().signal, onProgress() {} });
      if (outcome.kind !== "ready") throw new Error(`the download: ${JSON.stringify(outcome)}`);
    }
    const answer = await Promise.race([quitAndInstallNow(), new Promise((resolve) => setTimeout(resolve, 3_000, "waits"))]);
    got.push(answer === null ? "quits" : answer?.code ?? answer?.message ?? answer);
  }
  await new Promise((resolve) => setTimeout(resolve, 400));
  const said = JSON.stringify({ got, quits: asked }), wanted = JSON.stringify({ got: expect, quits });
  if (said !== wanted) console.error(`got ${said}, wanted ${wanted}`);
  process.exit(said === wanted ? 0 : 1);
}
