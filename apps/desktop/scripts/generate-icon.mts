// Generates build/icon.icns and build/icon.ico from the approved option-D
// composition: black squircle tile (#0d0d0f to #1c1c26, 135deg), white "xx"
// drawn as a shape (the letters of the word mark, so every size is crisp and
// no font is needed), Lila glow that tapers with size and drops out below 64px
// (at tray/list sizes the glow just smears).
//
// Run from the REPO ROOT (playwright resolves from the root node_modules):
//   npx tsx apps/desktop/scripts/generate-icon.mts
// The browser tab's and the tray's pictures are kept in the repository, so
// packaging leaves them alone; --pictures draws those again too, after a
// change of the design.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(desktopRoot, "..", "..");
const iconsetDir = path.join(desktopRoot, "build", "icon.iconset");
const icnsPath = path.join(desktopRoot, "build", "icon.icns");

// macOS supplies no masking: the rounded tile with transparent margins must
// be baked in. Proportions follow the Apple icon grid (tile ~81% of canvas,
// corner radius ~22.3% of the tile).
type RenderOpts = {
  // Force the glow off regardless of size (favicons: browsers scale one file
  // down to 16/32px where the glow only smears).
  noGlow?: boolean;
  // Glyph only, no tile: the macOS menu-bar template image (black + alpha,
  // the OS inverts it per appearance).
  flatGlyph?: boolean;
  // Unread/finished-task dot, top-right. Black on template images (the OS
  // inverts), Lila on the tile.
  badge?: boolean;
};

// The mark's "x", 1000 units to its em, y up from the baseline, and how far the
// next one stands from it.
const X_SHAPE = "M147 0 252 150H262L365 0H506L332 252V262L504 500H364L261 358H251L147 500H5L181 262V252L6 0Z";
const X_ADVANCE = 511;
/** "xx" in the middle of the canvas, `lift` px higher. The letters are a hair bolder than their shape, white ones on the
 *  tile more so, or they look thin at small sizes: the widths are those of the pictures the mark has always had. */
function markSvg(size: number, em: number, color: string, lift: number, onTile: boolean): string {
  const bolder = onTile ? Math.min(1.1, 0.43 + 0.0116 * em) : 0.4;
  const ascent = Math.round(em * 0.92);
  const baseline = (size - em) / 2 + Math.floor((em - ascent - Math.round(em * 0.28)) / 2) + ascent - lift - bolder / 4;
  const left = (size - (2 * X_ADVANCE * em) / 1000) / 2;
  return `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <g transform="translate(${left} ${baseline}) scale(${em / 1000} ${-em / 1000})" fill="${color}" stroke="${color}" stroke-width="${(bolder * 1000) / em}">
      <path d="${X_SHAPE}"/><path d="${X_SHAPE}" transform="translate(${X_ADVANCE} 0)"/></g></svg>`;
}

function iconHtml(size: number, opts: RenderOpts = {}): string {
  const tile = Math.round(size * 0.8125);
  const radius = Math.round(tile * 0.223);
  const glow = opts.noGlow || opts.flatGlyph ? ""
    : size >= 256 ? `filter: drop-shadow(0 0 ${Math.round(size * 0.045)}px rgba(140,165,255,.55));`
    : size >= 64 ? `filter: drop-shadow(0 0 ${Math.round(size * 0.03)}px rgba(140,165,255,.45));`
    : "";
  const tileBox = opts.flatGlyph ? "" : `.tile { width: ${tile}px; height: ${tile}px; border-radius: ${radius}px; background: linear-gradient(135deg, #0d0d0f, #1c1c26); }`;
  const mark = opts.flatGlyph
    ? markSvg(size, Math.round(size * 0.62), "#000000", 0, false)
    : markSvg(size, Math.round(tile * 0.56), "#ffffff", tile * 0.02, true);
  const dot = opts.badge
    ? `.dot { position: absolute; top: 0; right: 0; width: ${Math.round(size * 0.34)}px; height: ${Math.round(size * 0.34)}px;
             border-radius: 50%; background: ${opts.flatGlyph ? "#000000" : "#8CA5FF"}; }`
    : "";
  return `<!doctype html><html><head><style>
    html, body { margin: 0; background: transparent; }
    .canvas { width: ${size}px; height: ${size}px; display: flex; align-items: center; justify-content: center; position: relative; }
    ${tileBox}
    .mark { position: absolute; inset: 0; ${glow} }
    ${dot}
  </style></head><body><div class="canvas"><div class="tile"></div>${mark}${opts.badge ? '<div class="dot"></div>' : ""}</div></body></html>`;
}

// (iconset filename, pixel size) per Apple's naming; identical pixel sizes
// are rendered once and written to every name that needs them.
const ICONSET: Array<[string, number]> = [
  ["icon_16x16.png", 16],
  ["icon_16x16@2x.png", 32],
  ["icon_32x32.png", 32],
  ["icon_32x32@2x.png", 64],
  ["icon_128x128.png", 128],
  ["icon_128x128@2x.png", 256],
  ["icon_256x256.png", 256],
  ["icon_256x256@2x.png", 512],
  ["icon_512x512.png", 512],
  ["icon_512x512@2x.png", 1024],
];

fs.rmSync(iconsetDir, { recursive: true, force: true });
fs.mkdirSync(iconsetDir, { recursive: true });

// Windows .ico sizes (256 is the ICO maximum; entries are PNG-compressed,
// supported since Vista). 48 is Windows-specific (Explorer medium icons).
const ICO_SIZES = [16, 32, 48, 64, 128, 256];

const drawPictures = process.argv.includes("--pictures");
const browser = await chromium.launch();
async function render(size: number, opts: RenderOpts = {}): Promise<Buffer> {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(iconHtml(size, opts));
  const shot = await page.screenshot({ omitBackground: true });
  await page.close();
  return shot;
}
const rendered = new Map<number, Buffer>();
for (const size of [...new Set([...ICONSET.map(([, s]) => s), ...ICO_SIZES])]) {
  rendered.set(size, await render(size));
}

// The unified brand mark: browser tab = Dock = taskbar = tray, all the same
// tile. The favicon is the no-glow tile (its own background makes one file
// serve light and dark tabs; both filenames stay because index.html links
// both). The macOS menu bar alone keeps a flat template glyph, per platform
// convention.
if (drawPictures) {
  const webBrandDir = path.join(repoRoot, "apps", "web-ui", "public", "brand");
  const faviconTile = await render(128, { noGlow: true });
  fs.writeFileSync(path.join(webBrandDir, "favicon.png"), faviconTile);
  fs.writeFileSync(path.join(webBrandDir, "favicon-dark.png"), faviconTile);
  console.log(`[generate-icon] wrote ${path.join(webBrandDir, "favicon.png")} (+favicon-dark.png, same tile)`);

  const assetsDir = path.join(desktopRoot, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.writeFileSync(path.join(assetsDir, "tray-template.png"), await render(36, { flatGlyph: true }));
  fs.writeFileSync(path.join(assetsDir, "tray-template-badge.png"), await render(36, { flatGlyph: true, badge: true }));
  // Badged tile for the Windows/Linux tray (the unbadged base is the payload
  // favicon; same composition, same generator).
  fs.writeFileSync(path.join(assetsDir, "tray-tile-badge.png"), await render(32, { noGlow: true, badge: true }));
  console.log(`[generate-icon] wrote tray-template.png, tray-template-badge.png, tray-tile-badge.png in ${assetsDir}`);
}
await browser.close();

for (const [name, size] of ICONSET) {
  fs.writeFileSync(path.join(iconsetDir, name), rendered.get(size)!);
}
// Linux takes a folder of pictures, each named by its size.
const linuxIcons = path.join(desktopRoot, "build", "linux-icons");
fs.rmSync(linuxIcons, { recursive: true, force: true });
fs.mkdirSync(linuxIcons, { recursive: true });
for (const [size, png] of rendered) fs.writeFileSync(path.join(linuxIcons, `${size}x${size}.png`), png);
fs.writeFileSync(path.join(desktopRoot, "build", "icon-1024-preview.png"), rendered.get(1024)!);
// iconutil exists only on macOS; the icns is only consumed by the mac build,
// so on other hosts (the Windows runner needs just icon.ico) it is skipped.
if (process.platform === "darwin") {
  execFileSync("iconutil", ["-c", "icns", iconsetDir, "-o", icnsPath]);
  console.log(`[generate-icon] wrote ${icnsPath}`);
} else {
  console.log(`[generate-icon] skipped ${icnsPath} (iconutil is macOS-only; not needed off-mac)`);
}

// ICO container with PNG-compressed entries: 6-byte header, 16-byte directory
// entry per image, then the raw PNG payloads.
const icoEntries = ICO_SIZES.map((size) => ({ size, png: rendered.get(size)! }));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(icoEntries.length, 4);
let offset = 6 + 16 * icoEntries.length;
const directory: Buffer[] = [];
for (const { size, png } of icoEntries) {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size === 256 ? 0 : size, 0); // width; 0 encodes 256
  entry.writeUInt8(size === 256 ? 0 : size, 1); // height
  entry.writeUInt8(0, 2); // palette
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(offset, 12);
  directory.push(entry);
  offset += png.length;
}
const icoPath = path.join(desktopRoot, "build", "icon.ico");
fs.writeFileSync(icoPath, Buffer.concat([header, ...directory, ...icoEntries.map((e) => e.png)]));
console.log(`[generate-icon] wrote ${icoPath}`);
