#!/usr/bin/env node
// End-to-end smoke of the PACKAGED app (macOS and Linux; a cross-built Windows
// app cannot launch here): boots dist-app/mac-arm64/exxperts.app, or the
// program in dist-app/linux-unpacked, with the same scratch-home smoke env the
// dev smoke uses, so the vendored node and bundled payload are what actually
// run. EXXPERTS_PACKAGED_APP names another copy of the program, such as an
// installed one or the AppImage.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startTestUpdateFeed } from "./test-update-feed.mjs";

if (process.platform !== "darwin" && process.platform !== "linux") {
  console.error("[smoke:packaged] only the macOS and the Linux app can be launched here.");
  process.exit(2);
}
const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const contents = path.join(desktopRoot, "dist-app", "mac-arm64", "exxperts.app", "Contents");
const [built, resources] = process.platform === "darwin"
  ? [path.join(contents, "MacOS", "exxperts"), path.join(contents, "Resources")]
  : [path.join(desktopRoot, "dist-app", "linux-unpacked", "exxperts"), path.join(desktopRoot, "dist-app", "linux-unpacked", "resources")];
const binary = process.env.EXXPERTS_PACKAGED_APP || built;
if (!fs.existsSync(binary)) {
  console.error(`[smoke:packaged] no packaged app at ${binary}; run npm run package first.`);
  process.exit(1);
}
// The bundled ripgrep must have survived packaging: present in Resources and
// actually runnable on this host (which also proves its signature/exec bit
// came through electron-builder intact).
const bundledRg = path.join(resources, "tools", "rg");
if (!fs.existsSync(bundledRg)) {
  console.error(`[smoke:packaged] bundled ripgrep missing at ${bundledRg}`);
  process.exit(1);
}
const rgProbe = spawnSync(bundledRg, ["--version"], { encoding: "utf8" });
if (rgProbe.status !== 0) {
  console.error(`[smoke:packaged] bundled ripgrep failed to run: ${(rgProbe.stderr || rgProbe.error?.message || `exit ${rgProbe.status}`).toString().trim()}`);
  process.exit(1);
}
console.log(`[smoke:packaged] bundled ripgrep runs: ${rgProbe.stdout.split("\n")[0]}`);
// The app's update checks go to a local feed that answers with this build's
// own version, so the run asks GitHub nothing and finds no update.
const desktopVersion = JSON.parse(fs.readFileSync(path.join(desktopRoot, "package.json"), "utf8")).version;
const feed = await startTestUpdateFeed({ version: desktopVersion, label: "smoke:packaged feed" });
const scratch = path.join(os.homedir(), ".exxperts.desktop-scratch");
fs.mkdirSync(scratch, { recursive: true });
const child = spawn(binary, process.argv.slice(2).includes("--hidden") ? ["--hidden"] : [], {
  stdio: "inherit",
  env: {
    ...process.env,
    EXXPERTS_DESKTOP_SMOKE: "1",
    EXXPERTS_DESKTOP_PORT: process.env.EXXPERTS_DESKTOP_PORT || "8790",
    EXXPERTS_DESKTOP_SCRATCH_HOME: scratch,
    EXXPERTS_DESKTOP_SMOKE_SHOT: path.join(desktopRoot, "dist-app", "packaged-smoke-shot.png"),
    EXXPERTS_DESKTOP_UPDATE_FEED: feed.url,
  },
});
child.on("exit", (code, signal) => {
  feed.close();
  // Driver-side leak check, mirroring dev.mjs: no listeners may remain on
  // the smoke port after the app exits.
  const port = process.env.EXXPERTS_DESKTOP_PORT || "8790";
  const leak = spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  if (leak.status === 0 && leak.stdout.trim()) {
    console.error(`[smoke:packaged] SMOKE FAIL: port ${port} still has listeners after exit: ${leak.stdout.trim().split("\n").join(", ")}`);
    process.exit(1);
  }
  console.log(`[smoke:packaged] port ${port} free after exit`);
  process.exit(code ?? (signal ? 1 : 0));
});
