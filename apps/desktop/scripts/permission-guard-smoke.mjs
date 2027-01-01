#!/usr/bin/env node
// Smoke for what the shell lets the app's page ask of the computer
// (src/permission-guard.ts), in the app's Electron: copying, notifications,
// the microphone and keeping the screen on are the page's, as it uses them;
// where the person is, what is on the clipboard, the camera and the rest are
// nobody's; and a locked frame, which may run a file's script, gets none.
//
//   node apps/desktop/scripts/permission-guard-smoke.mjs
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(pkgRoot, "package.json"));
const esbuild = require("esbuild");
const electron = require("electron");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-permission-guard-"));
const { code } = await esbuild.transform(fs.readFileSync(path.join(pkgRoot, "src", "permission-guard.ts"), "utf8"), { loader: "ts", format: "cjs", target: "node20" });
fs.writeFileSync(path.join(tmpDir, "permission-guard.js"), code);

const ASKS = {
  "copy words": 'await navigator.clipboard.writeText("words"); return "yes"',
  "copy a picture": 'const c = new OffscreenCanvas(2, 2); c.getContext("2d").fillRect(0, 0, 2, 2); await navigator.clipboard.write([new ClipboardItem({ "image/png": c.convertToBlob() })]); return "yes"',
  "notifications": 'return (await Notification.requestPermission()) === "granted" ? "yes" : "no"',
  "microphone": 'const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); return "yes"',
  "screen on": 'const l = await navigator.wakeLock.request("screen"); await l.release(); return "yes"',
  "camera": 'const s = await navigator.mediaDevices.getUserMedia({ video: true }); s.getTracks().forEach((t) => t.stop()); return "yes"',
  "this computer's sound": 'const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }); s.getTracks().forEach((t) => t.stop()); return "yes"',
  "read the clipboard": 'await navigator.clipboard.readText(); return "yes"',
  // Electron has no service that knows a place, so a yes shows as a place it couldn't find (code 2), and a no as a refusal (code 1).
  "where the person is": 'return await new Promise((done) => navigator.geolocation.getCurrentPosition(() => done("yes"), (e) => done(e.code === 1 ? "no" : "yes"), { timeout: 3000 }))',
  "midi": 'await navigator.requestMIDIAccess({ sysex: true }); return "yes"',
  "idle": 'return (await IdleDetector.requestPermission()) === "granted" ? "yes" : "no"',
  "screens": 'await getScreenDetails(); return "yes"',
};
const PAGES = new Set(["copy words", "copy a picture", "notifications", "microphone", "screen on"]);

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html" });
  res.end(req.url === "/frame" ? "<!doctype html><body>frame</body>" : '<!doctype html><body>page<iframe sandbox="allow-scripts" allow="microphone; camera; geolocation; clipboard-read; clipboard-write" src="/frame"></iframe></body>');
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const appOrigin = `http://127.0.0.1:${server.address().port}`;

fs.writeFileSync(path.join(tmpDir, "main.js"), `
const { app, BrowserWindow } = require("electron");
const { guardPermissions } = require("./permission-guard.js");
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.setPath("userData", ${JSON.stringify(path.join(tmpDir, "user-data"))});
const asks = ${JSON.stringify(ASKS)};
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: true, webPreferences: { sandbox: true } });
  guardPermissions(win.webContents.session, (url) => { try { return new URL(url).origin === ${JSON.stringify(appOrigin)}; } catch { return false; } });
  await win.loadURL(${JSON.stringify(appOrigin)} + "/");
  win.focus();
  win.webContents.focus();
  const answers = {};
  for (const [who, frame] of [["page", win.webContents.mainFrame], ["frame", win.webContents.mainFrame.frames[0]]]) {
    if (who === "frame") await win.webContents.executeJavaScript('document.querySelector("iframe").focus()');
    for (const [name, ask] of Object.entries(asks)) {
      answers[who + ": " + name] = await frame.executeJavaScript("Promise.race([(async () => {" + ask + "})().catch((e) => 'no (' + e.name + ')'), new Promise((r) => setTimeout(() => r('no answer'), 5000))])", true);
    }
  }
  console.log("RESULT " + JSON.stringify(answers));
  app.quit();
});
`);

let failed = false;
console.log("permission guard smoke");
try {
  const answers = await new Promise((resolve, reject) => {
    const child = spawn(electron, [path.join(tmpDir, "main.js")], { stdio: ["ignore", "pipe", "pipe"] });
    let text = "", errors = "";
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.stderr.on("data", (chunk) => { errors += chunk; });
    const limit = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.on("exit", () => {
      clearTimeout(limit);
      const line = text.split("\n").find((each) => each.startsWith("RESULT "));
      if (line) resolve(JSON.parse(line.slice("RESULT ".length)));
      else reject(new Error(`the window gave no result: ${text.trim()} ${errors.trim().slice(-2000)}`));
    });
  });
  for (const [name, answer] of Object.entries(answers)) {
    const wanted = name.startsWith("page: ") && PAGES.has(name.slice(6));
    const ok = wanted ? answer === "yes" : answer !== "yes";
    console.log(`${ok ? "  ok  " : "  FAIL"} ${name}: ${answer}${ok ? "" : `, wanted ${wanted ? "yes" : "no"}`}`);
    if (!ok) failed = true;
  }
} catch (error) {
  console.log(`  FAIL the run ran: ${error.message}`);
  failed = true;
} finally {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
console.log(`permission guard smoke: ${failed ? "FAIL" : "PASS"}`);
process.exit(failed ? 1 : 0);
