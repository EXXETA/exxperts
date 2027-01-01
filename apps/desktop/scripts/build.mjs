#!/usr/bin/env node
// Typecheck + bundle for the desktop shell.
//
// The shell's runtime code ships as ONE bundled dist/main.js (esbuild, with
// only electron external): the builder config deliberately packs no
// node_modules into the asar (electron-builder once resolved the workspace
// root through the lock file and packed the repo's entire hoisted tree - a
// 1.3 GB app), so a runtime dependency like electron-updater must ride inside
// the bundle instead. tsc stays as the type gate; esbuild does the emitting.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { licenceText, packageFolder, readPackage, withWords } from "../../../scripts/licences.mjs";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(pkgRoot, "package.json"));

const tsc = spawnSync("npx", ["tsc", "--noEmit", "-p", "tsconfig.json"], {
  cwd: pkgRoot,
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (tsc.status !== 0) process.exit(tsc.status ?? 1);

// Clean emit: stale per-file tsc output (or a prior smoke screenshot) must
// never ride into the asar next to the bundle.
fs.rmSync(path.join(pkgRoot, "dist"), { recursive: true, force: true });

const esbuild = require("esbuild");
const { metafile } = await esbuild.build({
  absWorkingDir: pkgRoot,
  // The pages' few ways to the shell (preload.ts, pointing-preload.ts, desk-door-preload.ts) are files of their own: a window
  // loads them, main.js doesn't. So is the helper that reads what the person points at (sight-process.ts), a process of its own.
  entryPoints: Object.fromEntries(["main", "preload", "pointing-preload", "desk-door-preload", "sight-process"].map((each) => [path.basename(each), path.join(pkgRoot, "src", `${each}.ts`)])),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["electron"],
  outdir: path.join(pkgRoot, "dist"),
  sourcemap: true,
  metafile: true,
});

// The packages inlined into the shell travel with their licences, as the server's and the page's do.
const packages = [...new Set(Object.keys(metafile.inputs).map(packageFolder).filter(Boolean))].map((dir) => withWords(readPackage(path.resolve(pkgRoot, dir))));
const problems = packages.map(({ problem }) => problem).filter(Boolean);
if (problems.length > 0) {
  console.error(`[build] the shell's licences:\n  - ${problems.join("\n  - ")}`);
  process.exit(1);
}
fs.writeFileSync(path.join(pkgRoot, "dist", "licenses.txt"), licenceText(["Software of others inlined into main.js, with the licence and notice files each package ships."], packages.map(({ pkg }) => pkg)));
console.log("[build] dist/main.js, its preloads and its helper bundled");
