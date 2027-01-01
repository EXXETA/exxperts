#!/usr/bin/env node
// Dev/test launcher for the desktop shell.
//
//   npm run dev             build + launch against a SCRATCH state dir
//   npm run dev -- --real-state   use the real ~/.exxperts (only once trusted)
//   npm run smoke           headless-ish end-to-end check: runs the update
//                           attempt's cases, boots the app, asserts the
//                           window landed signed-in, screenshots, quits (and
//                           stops the server it spawned)
//   npm run smoke:update    the same with an update on offer
//
// Every smoke runs against a local update feed (test-update-feed.mjs), so no
// test asks GitHub for updates.
//
// Scratch mode relocates HOME for the spawned server so dev runs never touch
// the real ~/.exxperts; the scratch dir survives runs for faster re-testing.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { startTestUpdateFeed } from "./test-update-feed.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(here, "..");
const require = createRequire(path.join(pkgRoot, "package.json"));
const argv = process.argv.slice(2);
const smoke = argv.includes("--smoke");
const realState = argv.includes("--real-state");

if (smoke) {
  for (const script of ["update-attempt-smoke.mjs", "update-sends-smoke.mjs", "update-install-smoke.mjs"]) {
    const cases = spawnSync("node", [path.join(here, script)], { cwd: pkgRoot, stdio: "inherit" });
    if (cases.status !== 0) process.exit(cases.status ?? 1);
  }
}

const build = spawnSync("node", [path.join(here, "build.mjs")], { cwd: pkgRoot, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const env = { ...process.env };
if (!realState && !env.EXXPERTS_DESKTOP_SCRATCH_HOME) {
  const scratch = path.join(os.homedir(), ".exxperts.desktop-scratch");
  fs.mkdirSync(scratch, { recursive: true });
  env.EXXPERTS_DESKTOP_SCRATCH_HOME = scratch;
  console.log(`[desktop dev] scratch state home: ${scratch}`);
}
if (smoke) {
  env.EXXPERTS_DESKTOP_SMOKE = "1";
  env.EXXPERTS_DESKTOP_PORT = env.EXXPERTS_DESKTOP_PORT || "8790";
  env.EXXPERTS_DESKTOP_SMOKE_SHOT = env.EXXPERTS_DESKTOP_SMOKE_SHOT || path.join(pkgRoot, "dist", "smoke-shot.png");
}

// The local feed: under every smoke, and on --fake-update-feed. With
// --fake-update-feed it offers v9.9.9 and the smoke must detect it (the
// update-notice positive path, scripted, and the one-click updater's
// attempt); otherwise it answers with this build's version, so there is no
// update. Its port is free unless EXXPERTS_DESKTOP_FAKE_FEED_PORT names one.
let fakeFeed = null;
const offerUpdate = argv.includes("--fake-update-feed");
if (smoke || offerUpdate) {
  const version = offerUpdate ? "9.9.9" : JSON.parse(fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8")).version;
  fakeFeed = await startTestUpdateFeed({ version, port: Number(env.EXXPERTS_DESKTOP_FAKE_FEED_PORT || 0) });
  env.EXXPERTS_DESKTOP_UPDATE_FEED = fakeFeed.url;
  if (offerUpdate) env.EXXPERTS_DESKTOP_EXPECT_UPDATE = "1";
}

const electronBinary = require("electron");
const child = spawn(electronBinary, ["."].concat(argv.includes("--hidden") ? ["--hidden"] : []), { cwd: pkgRoot, stdio: "inherit", env });
child.on("exit", (code, signal) => {
  if (fakeFeed) fakeFeed.close();
  if (smoke) console.log(`[desktop dev] app exited code=${code} signal=${signal}`);
  // Driver-side leak check: nothing may still be listening on the smoke port
  // after the app exits (the in-app watchdog proof cannot see an orphaned
  // grandchild; this can - it caught exactly that once).
  if (smoke && process.platform !== "win32") {
    const port = env.EXXPERTS_DESKTOP_PORT || "8790";
    const leak = spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
    if (leak.status === 0 && leak.stdout.trim()) {
      console.error(`[desktop dev] SMOKE FAIL: port ${port} still has listeners after exit: ${leak.stdout.trim().split("\n").join(", ")}`);
      process.exit(1);
    }
    console.log(`[desktop dev] port ${port} free after exit`);
  }
  process.exit(code ?? (signal ? 1 : 0));
});
