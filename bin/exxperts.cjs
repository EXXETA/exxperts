#!/usr/bin/env node
// The one command: `exxperts` starts the local server and opens the app in
// the browser. Everything else a person does is in the app. The help
// (web-launcher.cjs) lists --version (installers and CI check an install with
// it), --port and --no-open, --container (for a person running it inside a
// Linux container) and `setup chromium` (the only repair for a missing
// headless Chromium), and, for a computer that stays on without a screen,
// `service` and `pair`. `web` keeps working unlisted, for start-up scripts
// written for it.
const argv = process.argv.slice(2);
if (argv[0] === "--version" || argv[0] === "-v" || argv[0] === "-V") {
  // The product version (from the packed root package.json), so "which
  // version am I on?" is answerable after an update.
  console.log(`exxperts ${require("../package.json").version}`);
  process.exit(0);
}
if (argv[0] === "doctor") {
  // Older guides name it. A start that fails runs those checks by itself now.
  console.error("exxperts doctor is gone. Run `exxperts`: if it can't start, it says what is wrong and how to fix it.");
  process.exit(1);
}
if (argv[0] === "setup" && argv[1] === "chromium") {
  const path = require("node:path");
  const { spawnSync } = require("node:child_process");
  if (argv[2] === "--help" || argv[2] === "-h") {
    console.log("Usage: exxperts setup chromium");
    console.log("Downloads a browser for your rooms, about 200 MB, for a computer without Chrome or Edge. exxperts renews it by itself.");
    process.exit(0);
  }
  if (argv.length > 2) {
    console.error(`exxperts setup chromium: unexpected argument "${argv[2]}" (this command takes none)`);
    process.exit(1);
  }
  console.log("Downloading a browser for your rooms, about 200 MB.");
  const env = { NODE_USE_SYSTEM_CA: "1", NODE_USE_ENV_PROXY: "1", ...process.env };
  const res = spawnSync(process.execPath, [path.join(__dirname, "..", "apps", "web-server", "src", "room-browser", "get-browser.mjs")], { stdio: "inherit", env });
  if (res.error) console.error(`exxperts setup chromium: ${res.error.message}`);
  process.exit(res.status ?? 1);
}
if (argv[0] === "service" || argv[0] === "pair") {
  require(`./lib/${argv[0]}.cjs`).main(argv.slice(1));
  return;
}
require("./lib/web-launcher.cjs").main(argv[0] === "web" ? argv.slice(1) : argv, "exxperts");
