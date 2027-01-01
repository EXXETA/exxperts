#!/usr/bin/env node
// Smoke for what the app sends along when it asks for an update
// (src/updater.ts): the real updater runs in the app's Electron, against the
// local feed, for two installations, one of them with a number of its own from
// an older version. Both must send the same, and keep no number. `npm run
// smoke` runs it first (scripts/dev.mjs).
//
//   node scripts/update-sends-smoke.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { startTestUpdateFeed } from "./test-update-feed.mjs";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(pkgRoot, "package.json"));
const esbuild = require("esbuild");
const electron = require("electron");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-update-sends-"));
await esbuild.build({
  entryPoints: [path.join(pkgRoot, "src", "updater.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["electron"],
  outfile: path.join(tmpDir, "updater.js"),
  logLevel: "error",
});
fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({ name: "update-sends", version: "0.0.1", main: "main.js" }));
fs.writeFileSync(path.join(tmpDir, "main.js"), `
const { app } = require("electron");
app.setPath("userData", process.env.UPDATE_SENDS_DATA);
const { downloadUpdate } = require("./updater.js");
app.whenReady().then(async () => {
  const outcome = await downloadUpdate("0.0.1", { offered: "9.9.9", signal: new AbortController().signal, onProgress: () => {} });
  console.log("RESULT " + outcome.kind);
  app.exit(0);
});
`);

const requests = [];
const feed = await startTestUpdateFeed({ version: "9.9.9", onRequest: (req) => requests.push({ path: new URL(req.url, "http://localhost").pathname, headers: req.headers }) });

/** One installation presses "Install and restart": what the feed was sent, and what stays in its folder. */
async function update(name, before) {
  const data = path.join(tmpDir, name);
  fs.mkdirSync(data);
  if (before) fs.writeFileSync(path.join(data, ".updaterId"), before);
  requests.length = 0;
  const said = await new Promise((resolve, reject) => {
    // The library updates an AppImage alone on Linux, and only a packed one.
    const env = { ...process.env, EXXPERTS_DESKTOP_UPDATE_FEED: feed.url, UPDATE_SENDS_DATA: data, APPIMAGE: path.join(tmpDir, "exxperts.AppImage") };
    const child = spawn(electron, [tmpDir], { env, stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    child.stdout.on("data", (chunk) => { text += chunk; });
    child.stderr.on("data", (chunk) => { text += chunk; });
    const limit = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.on("error", reject);
    child.on("exit", () => { clearTimeout(limit); resolve(text); });
  });
  // The feed has no file to give, so the attempt ends at the download.
  assert.match(said, /RESULT download-failed/, said.slice(-2000));
  assert.ok(requests.length >= 1, "the check reached the feed");
  return { sent: [...requests], keeps: fs.existsSync(path.join(data, ".updaterId")) };
}

let failed = false;
try {
  const older = await update("older", "cdf8f497-6cdf-5622-954d-f69f0008bad5");
  const fresh = await update("fresh");
  assert.deepEqual(older.sent, fresh.sent, "two installations send the same");
  assert.ok(!JSON.stringify(older.sent).includes("cdf8f497"), "the number of an older version isn't sent");
  assert.equal(older.keeps, false, "the number of an older version is gone");
  assert.equal(fresh.keeps, false, "no new number is made");
  console.log("  ok   an update is asked for without a number of this installation");
} catch (error) {
  failed = true;
  console.log(`  FAIL ${error.message}`);
} finally {
  feed.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
