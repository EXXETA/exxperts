// Fetches the ripgrep and uv binaries the desktop app bundles, for the
// packaging TARGET (not the build host), into build/tools: electron-builder
// picks that directory up as the "tools" extraResource and the app shell
// points the server at it via EXXETA_BUNDLED_TOOLS_DIR.
//
// The binaries are deliberately NOT in the repo. ripgrep comes through the
// runtime's own tools-manager download path, so the pinned version and
// per-asset SHA-256 in tools-manager.ts stay the single source of truth. uv,
// which sets up the app's own Python (apps/web-server/src/room-python/), comes
// from its release by the version and per-target SHA-256 in
// apps/web-server/src/room-python/pin.json, checked before it is unpacked.
// Either fails the build on any checksum mismatch.
//
// Run from the REPO ROOT (tsx resolves the runtime source imports):
//   npx tsx apps/desktop/scripts/fetch-bundled-tools.mts --target darwin-arm64|win-x64|linux-x64
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error -- a build script, without type declarations
import { licenceText } from "../../../scripts/licences.mjs";
import { downloadToolForTarget } from "../../../runtime/packages/coding-agent/src/utils/tools-manager.js";
import pin from "../../web-server/src/room-python/pin.json" with { type: "json" };

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const argv = process.argv.slice(2);
const targetIndex = argv.indexOf("--target");
const target = targetIndex !== -1 ? argv[targetIndex + 1] : null;

const TARGETS: Record<string, { platform: string; arch: string; binary: string; uv: keyof typeof pin.uv.targets }> = {
  "darwin-arm64": { platform: "darwin", arch: "arm64", binary: "rg", uv: "mac-arm64" },
  "win-x64": { platform: "win32", arch: "x64", binary: "rg.exe", uv: "win-x64" },
  "linux-x64": { platform: "linux", arch: "x64", binary: "rg", uv: "linux-x64" },
};

const spec = target ? TARGETS[target] : undefined;
if (!spec) {
  console.error(`[fetch-bundled-tools] usage: --target ${Object.keys(TARGETS).join("|")}`);
  process.exit(2);
}

// Rebuilt from scratch every run, mirroring the payload staging: a stale or
// wrong-target binary can never ride into the app.
const toolsDir = path.join(desktopRoot, "build", "tools");
fs.rmSync(toolsDir, { recursive: true, force: true });

console.log(`[fetch-bundled-tools] downloading ripgrep for ${target} (pinned + checksum-verified by the runtime tools-manager)...`);
const binaryPath = await downloadToolForTarget("rg", spec.platform, spec.arch, toolsDir);

const expected = path.join(toolsDir, spec.binary);
if (path.resolve(binaryPath) !== expected || !fs.existsSync(expected)) {
  console.error(`[fetch-bundled-tools] expected ${expected}, got ${binaryPath}`);
  process.exit(1);
}
console.log(`[fetch-bundled-tools] staged ${expected}`);

await fetchUv(pin.uv.targets[spec.uv]);

// uv: its release archive, checked against the pin before anything in it is
// unpacked; only its one binary is kept.
async function fetchUv(uv: (typeof pin.uv.targets)[keyof typeof pin.uv.targets]): Promise<void> {
  console.log(`[fetch-bundled-tools] downloading uv ${pin.uv.version} for ${target} (pinned + checksum-verified)...`);
  const response = await fetch(`${pin.uv.release}/${uv.asset}`, { redirect: "follow" });
  if (!response.ok) {
    console.error(`[fetch-bundled-tools] uv's archive: ${response.status}`);
    process.exit(1);
  }
  const archive = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(archive).digest("hex");
  if (digest !== uv.sha256) {
    console.error(`[fetch-bundled-tools] uv's archive has sha256 ${digest}; the pin says ${uv.sha256}`);
    process.exit(1);
  }
  const unpack = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-uv-"));
  try {
    const archivePath = path.join(unpack, uv.asset);
    fs.writeFileSync(archivePath, archive);
    // bsdtar, on macOS and Windows alike, reads both the .tar.gz and the .zip; Linux's tar gets a .tar.gz only.
    const unpacked = spawnSync("tar", ["-xf", archivePath, "-C", unpack], { stdio: "inherit" });
    if (unpacked.status !== 0) {
      console.error(`[fetch-bundled-tools] tar could not unpack ${uv.asset}`);
      process.exit(1);
    }
    const found = fs.readdirSync(unpack, { recursive: true, encoding: "utf8" }).find((name) => path.basename(name) === uv.binary);
    if (!found) {
      console.error(`[fetch-bundled-tools] ${uv.asset} holds no ${uv.binary}`);
      process.exit(1);
    }
    const uvPath = path.join(toolsDir, uv.binary);
    fs.copyFileSync(path.join(unpack, found), uvPath);
    fs.chmodSync(uvPath, 0o755);
    console.log(`[fetch-bundled-tools] staged ${uvPath}`);
  } finally {
    fs.rmSync(unpack, { recursive: true, force: true });
  }
}

// Both programs are free under the MIT licence, among others, and their
// words travel with them. uv's archive holds none, so both are kept here.
const licences = path.resolve(desktopRoot, "..", "..", "scripts", "licences");
fs.writeFileSync(path.join(toolsDir, "licenses.txt"), licenceText(["The programs in this folder, with their licences."], ["ripgrep", "uv"].map((name) => ({ name, texts: [{ name: "LICENSE-MIT", text: fs.readFileSync(path.join(licences, `${name}.txt`), "utf8") }] }))));
