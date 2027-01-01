// The entry files a Linux desktop starts exxperts by (src/linux.ts): the path
// of the program comes from wherever the person put the AppImage.
//
//   node --test scripts/linux-entry.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(desktop, "package.json"));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-linux-entry-"));
after(() => fs.rmSync(folder, { recursive: true, force: true }));
const out = path.join(folder, "linux.cjs");
await require("esbuild").build({
  entryPoints: [path.join(desktop, "src", "linux.ts")], bundle: true, platform: "node", format: "cjs", outfile: out, logLevel: "error",
  plugins: [{ name: "no-electron", setup(build) {
    build.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "no-electron" }));
    build.onLoad({ filter: /.*/, namespace: "no-electron" }, () => ({ contents: "module.exports = globalThis.electron ?? {};", loader: "js" }));
  } }],
});
const { entryText, execWord, MENU_WORDS } = require(out);

test("an ordinary path is quoted and nothing more", () => {
  assert.equal(execWord("/home/ana/Apps/exxperts.AppImage"), '"/home/ana/Apps/exxperts.AppImage"');
});

test("signs with a meaning in an entry stay signs of the path", () => {
  assert.equal(execWord('/home/ana/100% "mine" $x `y`'), '"/home/ana/100%% \\\\"mine\\\\" \\\\$x \\\\`y\\\\`"');
  assert.equal(execWord("/a\\b"), '"/a\\\\\\\\b"');
});

test("the system's own check takes both entries", (t) => {
  if (spawnSync("desktop-file-validate", ["--help"]).error) return t.skip("no desktop-file-validate here");
  for (const [name, text] of [["login", entryText("/home/ana/My Apps/100% $x.AppImage", "--hidden")], ["menu", entryText("/home/ana/exxperts.AppImage", "%U", [...MENU_WORDS, "Categories=Office;", "MimeType=x-scheme-handler/exxperts;"])]]) {
    const file = path.join(folder, `${name}.desktop`);
    fs.writeFileSync(file, text);
    const { status, stdout } = spawnSync("desktop-file-validate", [file], { encoding: "utf8" });
    assert.equal(status, 0, stdout);
  }
});

/** An app that asks to be opened again and ends a moment later, as `file` or as an installed program. What came of it. */
async function openedAgain(name, file) {
  const said = path.join(folder, `${name}.said`), mounted = path.join(folder, `${name}.mounted`), appFile = path.join(folder, `${name}.cjs`);
  fs.writeFileSync(appFile, `
    const fs = require("node:fs"), { env } = process;
    globalThis.electron = { app: { isPackaged: true, relaunch: () => fs.writeFileSync(${JSON.stringify(said)}, "relaunch\\n") } };
    Object.defineProperty(process, "execPath", { value: ${JSON.stringify(path.join(mounted, "exxperts"))} });
    process.argv.splice(1, 1); // A packed app has no script there.
    env.SAID = ${JSON.stringify(said)}; env.OLD = String(process.pid);
    ${file ? `env.APPIMAGE = ${JSON.stringify(file)}; env.APPDIR = ${JSON.stringify(mounted)};` : "delete env.APPIMAGE; delete env.APPDIR;"}
    require(${JSON.stringify(out)}).startAgain();
    setTimeout(() => process.exit(0), 600);
  `);
  spawnSync(process.execPath, [appFile, "--hidden", "exxperts://a b"], { env: { ...process.env, HOME: folder } });
  for (let tries = 0; tries < 100 && !(fs.existsSync(said) && fs.readFileSync(said, "utf8").endsWith("\n")); tries++) await new Promise((resolve) => setTimeout(resolve, 50));
  return fs.existsSync(said) ? fs.readFileSync(said, "utf8") : "nothing";
}

test("an AppImage is opened again by its file, with its words, once the old one has ended", { skip: process.platform !== "linux" }, async () => {
  const file = path.join(folder, "my exxperts.AppImage");
  fs.writeFileSync(file, '#!/bin/sh\nkill -0 "$OLD" 2>/dev/null && was="still there" || was="ended"\necho "$was $# $1 $2" > "$SAID"\n', { mode: 0o755 });
  assert.equal(await openedAgain("image", file), "ended 2 --hidden exxperts://a b\n");
});

test("any other install is opened again by Electron", { skip: process.platform !== "linux" }, async () => {
  assert.equal(await openedAgain("installed", null), "relaunch\n");
});

test("the menu, the package and the software centre say the same", () => {
  const packing = fs.readFileSync(path.join(desktop, "electron-builder.yml"), "utf8");
  const about = fs.readFileSync(path.join(desktop, "installer", "com.exxeta.exxperts.metainfo.xml"), "utf8");
  for (const line of MENU_WORDS) {
    const at = line.indexOf("="), key = line.slice(0, at), words = line.slice(at + 1);
    assert.ok(packing.includes(key === "Comment" ? `\n  description: ${words}\n` : `      ${key}: ${words}\n`), line);
    const tongue = /^Comment(?:\[(..)\])?$/.exec(key);
    if (tongue) assert.ok(about.includes(`<summary${tongue[1] ? ` xml:lang="${tongue[1]}"` : ""}>${words}</summary>`), line);
  }
});

// Under Wayland that event never comes for a hidden window: the small windows of rooms once stayed away for good.
test("no window waits for ready-to-show by itself", () => {
  const src = path.join(desktop, "src");
  const waits = fs.readdirSync(src, { recursive: true }).filter((name) => name.endsWith(".ts") && /once\("ready-to-show"/.test(fs.readFileSync(path.join(src, name), "utf8")));
  assert.deepEqual(waits, ["shell-window.ts"]);
});
