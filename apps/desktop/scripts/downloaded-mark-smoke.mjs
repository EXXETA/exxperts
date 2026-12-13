#!/usr/bin/env node
// Smoke for the downloaded mark (src/downloaded-mark.ts), on a Mac: a file
// downloaded through the shell's own session carries Gatekeeper's quarantine
// mark once markDownloads watches that session, and Electron alone leaves none
// (the control, run first). Each run is the app's Electron with a small main
// that serves one file on a loopback port and downloads it, choosing the save
// path as the person would in the save dialog. The module is compiled with
// esbuild's transform, as the other shell smokes do.
//
//   node apps/desktop/scripts/downloaded-mark-smoke.mjs
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  console.log("SKIPPED: the Mac's quarantine mark only; the Windows stream is not run here");
  process.exit(0);
}

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(pkgRoot, "package.json"));
const esbuild = require("esbuild");
const electron = require("electron");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-downloaded-mark-"));
const source = fs.readFileSync(path.join(pkgRoot, "src", "downloaded-mark.ts"), "utf8");
const { code } = await esbuild.transform(source, { loader: "ts", format: "cjs", target: "node20" });
fs.writeFileSync(path.join(tmpDir, "downloaded-mark.js"), code);

// The test's own main: argv after the script are the save folder and "mark" or "control".
fs.writeFileSync(path.join(tmpDir, "main.js"), `
const { app, BrowserWindow, session } = require("electron");
const http = require("node:http");
const path = require("node:path");
const [folder, how] = process.argv.slice(-2);
app.setPath("userData", path.join(folder, "user-data"));
app.whenReady().then(() => {
  if (how === "mark") require("./downloaded-mark.js").markDownloads(session.defaultSession, (message) => console.log("WARN " + message));
  // The person's choice in the save dialog, made here so no dialog blocks the run.
  session.defaultSession.on("will-download", (_event, item) => {
    item.setSavePath(path.join(folder, "run.sh"));
    item.once("done", (_done, state) => { console.log("DOWNLOAD " + state); setTimeout(() => app.quit(), 2000); });
  });
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="run.sh"' });
    res.end("#!/bin/sh\\necho downloaded\\n");
  }).listen(0, "127.0.0.1", () => {
    new BrowserWindow({ show: false }).webContents.downloadURL("http://127.0.0.1:" + server.address().port + "/run.sh");
  });
});
`);

/** Runs one download and answers the downloaded file's quarantine mark, or null. */
function download(how) {
  const folder = fs.mkdtempSync(path.join(tmpDir, `${how}-`));
  return new Promise((resolve, reject) => {
    const child = spawn(electron, [path.join(tmpDir, "main.js"), folder, how], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    const limit = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("exit", () => {
      clearTimeout(limit);
      if (!out.includes("DOWNLOAD completed")) return reject(new Error(`${how}: the download did not complete: ${out.trim()}`));
      const file = path.join(folder, "run.sh");
      try {
        resolve(execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", file], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
      } catch {
        resolve(null);
      }
    });
  });
}

let failed = false;
const check = (name, ok, detail) => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}${ok ? "" : `: ${detail}`}`);
  if (!ok) failed = true;
};
try {
  const control = await download("control");
  check("Electron alone leaves a download unmarked (why the shell marks it)", control === null, `it carries ${control}`);
  const marked = await download("mark");
  check("a download through the shell's session carries the Mac's downloaded mark", marked?.startsWith("0081;") === true, `it carries ${marked}`);
} catch (error) {
  check("the downloads ran", false, error.message);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
console.log(`downloaded-mark smoke: ${failed ? "FAIL" : "PASS"}`);
process.exit(failed ? 1 : 0);
