// Packs a tiny app with this app's own settings for Electron, and tries every way to hand it a script from outside.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const require = createRequire(path.join(desktopRoot, "package.json"));
const { NODE_OPTIONS: _none, ...env } = process.env;
const mac = process.platform === "darwin";

/** The folder holds dist/main.js. Answers with the program to start, and on a Mac with the app around it. */
export function packTiny(folder, { name, id }) {
  const fuses = /electronFuses:\n(?: {2}.*\n)+/.exec(fs.readFileSync(path.join(desktopRoot, "electron-builder.yml"), "utf8"))?.[0];
  if (!fuses) throw new Error("electron-builder.yml says nothing about electronFuses");
  fs.writeFileSync(path.join(folder, "package.json"), JSON.stringify({ name: "tiny", version: "1.0.0", main: "dist/main.js", author: "tiny", description: "tiny" }));
  fs.writeFileSync(path.join(folder, "tiny.yml"), `appId: ${id}\nproductName: ${name}\nelectronVersion: ${require("electron/package.json").version}\nelectronDist: ${path.join(desktopRoot, "node_modules/electron/dist")}\ndirectories: { output: out }\nfiles: [dist/**, package.json]\nlinux: { target: dir, executableName: tiny }\nmac: { target: dir, identity: null }\n${fuses}`);
  const packed = spawnSync(process.execPath, [require.resolve("electron-builder/cli.js"), mac ? "--mac" : "--linux", "dir", "-c", "tiny.yml", "--publish", "never"], { cwd: folder, env, encoding: "utf8", timeout: 100_000 });
  const app = mac ? ["mac-arm64", "mac"].map((each) => path.join(folder, "out", each, `${name}.app`)).find((each) => fs.existsSync(each)) : path.join(folder, "out", "linux-unpacked");
  const program = app && path.join(app, mac ? `Contents/MacOS/${name}` : "tiny");
  if (!program || !fs.existsSync(program)) throw new Error(`it wasn't packed\n${packed.stdout}${packed.stderr}`);
  return { app, program };
}

/** `program` says "our own app" and ends. Each row: what was tried, and whether it went as it should. */
export function foreignScripts(folder, program) {
  const foreign = path.join(folder, "foreign.js");
  fs.writeFileSync(foreign, 'console.log("THE FOREIGN SCRIPT RAN")');
  const run = (args, more = {}) => {
    const [command, all] = mac ? [program, args] : ["xvfb-run", ["-a", program, "--no-sandbox", ...args]];
    return spawnSync(command, all, { env: { ...env, ...more }, encoding: "utf8", timeout: 15_000 }).stdout ?? "";
  };
  const row = (name, said, ran) => ({ name, good: said.includes("THE FOREIGN SCRIPT RAN") === ran && (ran || said.includes("our own app")) });
  return [
    // Without the settings the same call works: the check looks at something real.
    row("control: an Electron without the settings runs it", spawnSync(require("electron"), [foreign], { env: { ...env, ELECTRON_RUN_AS_NODE: "1" }, encoding: "utf8", timeout: 15_000 }).stdout ?? "", true),
    row("not as Node", run([foreign], { ELECTRON_RUN_AS_NODE: "1" }), false),
    row("not by NODE_OPTIONS", run([], { NODE_OPTIONS: `--require=${foreign}` }), false),
    row("not by its own arguments", run(["-r", foreign, foreign]), false),
    row("not by the inspector", run(["--inspect-brk=0"]), false),
  ];
}
